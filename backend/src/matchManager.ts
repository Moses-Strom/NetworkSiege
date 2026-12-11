import { createHash, randomUUID } from 'node:crypto';
import { Server as SocketIOServer, Socket } from 'socket.io';
import { z } from 'zod';
import { HistoricalPlayer, LobbyPlayerSnapshot, MatchConfig, MatchConfigSchema, MatchPhase, MatchPhaseSchema, RematchSettings, Role, RoleSchema, RoomSnapshot, SimulationAction } from '../../shared';
import { archivedView, captureArchive, historicalPlayer, MatchArchive, matchIdSchema } from './matchArchive';
import type { Persistence } from './persistence';
import { address, listen, logRequestFailure, RequestError, RequestLimits } from './requestSecurity';
import { Session, SessionManager } from './sessionManager';
import { SimulationMatch } from './simulation/match';
import { projectSimulation } from './simulation/projection';
import { operationEvidence } from './simulation/teamOperations';
import { checkedMap, playerId as playerIdSchema } from './simulation/snapshotValidation';

const nonblank = z.string().refine((value) => value.trim().length > 0);
const reconnectPayloadSchema = z.object({ credential: z.string().max(256).pipe(nonblank) });
const joinPayloadSchema = reconnectPayloadSchema.extend({
  roomId: z.string().max(256).pipe(nonblank),
  playerName: z.string().trim().min(1).max(64).optional()
});

type LobbyPlayer = Omit<LobbyPlayerSnapshot, 'connected' | 'seatAuthorization'>;
const storedRound = z.object({
  id: matchIdSchema, requiresMatchId: z.boolean(),
  rosterSource: z.enum(['start', 'legacy-room']),
  participants: z.array(historicalPlayer),
}).strict();
const storedRoom = z.object({
  version: z.union([z.literal(1), z.literal(2)]),
  config: MatchConfigSchema,
  phase: MatchPhaseSchema,
  players: z.array(z.object({
    id: playerIdSchema, name: z.string().trim().min(1).max(64), role: RoleSchema.nullable(), isReady: z.boolean(),
  }).strict()),
  simulation: z.unknown(),
  round: storedRound.optional(),
}).strict();

export interface MatchRoom {
  players: Map<string, LobbyPlayer>;
  ownerPlayerId: string;
  phase: MatchPhase;
  config: Readonly<MatchConfig>;
  simulation?: SimulationMatch;
  round?: z.infer<typeof storedRound>;
  archive?: MatchArchive;
}

function historicalRoster(players: Iterable<LobbyPlayer>): HistoricalPlayer[] {
  return [...players].flatMap(({ id, name, role }) => role ? [{ id, name, role }] : []);
}

function withDefaultAccessRules(config: MatchConfig): MatchConfig {
  if (config.accessRules === 1 || config.ruleset === 'classic' || config.maintenanceProfile ||
      config.scenario === 'portal-access-v1' || config.difficulty === 'normal' || config.difficulty === 'hard') return config;
  return MatchConfigSchema.parse({ ...config, accessRules: 2, trafficRules: 1, sshTrustRules: 1, identityRules: 1, objectiveRules: 2 });
}

const matchRooms = new Map<string, MatchRoom>();
const simulationTimers = new Map<MatchRoom, ReturnType<typeof setTimeout>>();

export function clearAllMatchRooms(): void {
  for (const timer of simulationTimers.values()) clearTimeout(timer);
  simulationTimers.clear();
  matchRooms.clear();
}

export function getActiveMatches(): Map<string, MatchRoom> {
  return new Map(matchRooms);
}

// Socket.IO also assigns private rooms named by socket ID. Keep lobby IDs in a
// separate namespace so a client-chosen lobby ID cannot overlap a private room.
export function lobbyChannel(roomId: string): string {
  return 'lobby:' + roomId;
}

export function validatePlayerAuthorization(
  session: Session | null, roomId: string, playerId: string
): { isValid: true; room: MatchRoom; player: LobbyPlayer } | null {
  const room = matchRooms.get(roomId);
  const player = room?.players.get(playerId);
  if (!room || !player || !session || session.isRevoked || session.playerId !== playerId) return null;
  return { isValid: true, room, player };
}

export function checkActionAuthorization(
  room: MatchRoom, player: { id: string }, action: string | null, allowedRoles: readonly string[]
): boolean {
  if (action === 'joinRoom') return room.phase === 'lobby' || room.players.has(player.id);

  const member = room.players.get(player.id);
  if (!member) return false;
  switch (action) {
    case null:
      return true;
    case 'startMatch':
      return room.phase === 'lobby' && room.ownerPlayerId === member.id;
    case 'setPlayerRole':
    case 'setPlayerReady':
      return room.phase === 'lobby';
    case 'red':
    case 'blue':
      return member.role === action && allowedRoles.includes(action);
    default:
      return false;
  }
}

export class MatchManager {
  private readonly connections = new WeakMap<LobbyPlayer, { socket: Socket; credential: string }>();
  private readonly memberships = new WeakMap<Socket, { roomId: string; room: MatchRoom; player: LobbyPlayer }>();
  private readonly gameplayBudgets = new WeakMap<LobbyPlayer, { remaining: number; at: number }>();
  private readonly durableState = new WeakMap<MatchRoom, string>();

  constructor(io: SocketIOServer, private readonly sessionManager: SessionManager,
    private readonly now = Date.now, private readonly storage?: Persistence,
    private readonly roomGranted = (_playerId: string, _roomId: string) => true,
    private readonly limits = new RequestLimits()) {
    if (storage) {
      storage.validateArchives(this.roomGranted);
      this.restoreRooms(storage);
    }
    io.on('connection', (socket: Socket) => {
      const join = (data: unknown) => {
        const payload = joinPayloadSchema.safeParse(data);
        if (!payload.success) {
          socket.emit('error', { message: 'Invalid room join payload' });
          return;
        }
        const { roomId, credential, playerName } = payload.data;
        this.joinRoom(socket, roomId, credential, playerName);
      };
      listen(socket, 'joinRoom', join);
      listen(socket, 'join-room', join);

      listen(socket, 'reconnectPlayer', (data) => {
        const payload = reconnectPayloadSchema.safeParse(data);
        if (!payload.success) {
          socket.emit('error', { message: 'Invalid reconnect payload' });
          return;
        }
        const result = this.handleReconnect(socket, payload.data.credential);
        if (!result.success) socket.emit('error', { message: result.message });
      });

      socket.on('disconnect', () => {
        const membership = this.memberships.get(socket);
        if (!membership) return;
        this.memberships.delete(socket);
        this.connections.delete(membership.player);
        if (matchRooms.get(membership.roomId) === membership.room) {
          try {
            this.syncSimulation(membership.roomId, membership.room);
            this.publishSnapshot(membership.roomId, membership.room);
          } catch { logRequestFailure('disconnect'); }
        }
      });
    });
  }

  public createRoom(roomId: string, config: MatchConfig, ownerPlayerId: string): void {
    if (matchRooms.has(roomId)) throw new RequestError('Room ' + roomId + ' already exists');
    const room: MatchRoom = {
      players: new Map(),
      ownerPlayerId,
      phase: 'lobby',
      config: Object.freeze(withDefaultAccessRules(MatchConfigSchema.parse(config)))
    };
    this.persist(roomId, room);
    matchRooms.set(roomId, room);
  }

  public joinRoom(socket: Socket, roomId: string, credential: string, playerName?: string): void {
    const session = this.sessionManager.validateSession(credential);
    if (!session) {
      this.limits.take('auth', address(socket));
      throw new RequestError('Invalid or revoked session');
    }
    const { playerId } = session;
    if (!this.roomGranted(playerId, roomId)) throw new RequestError('Room is unavailable');
    this.limits.take('lobby', playerId);
    const room = this.requireRoom(roomId);
    if (!checkActionAuthorization(room, { id: playerId }, 'joinRoom', [])) {
      throw new RequestError('Cannot join room - match has already started or ended');
    }
    this.requireAvailableSocket(socket, room, playerId);

    let player = room.players.get(playerId);
    if (!player) {
      if (this.findMembership(playerId)) throw new RequestError('Leave your current room before joining another');
      const { maxRedPlayers, maxBluePlayers, maxSpectators } = room.config;
      const reservedForOwner = playerId !== room.ownerPlayerId && !room.players.has(room.ownerPlayerId) ? 1 : 0;
      if (room.players.size + reservedForOwner >= maxRedPlayers + maxBluePlayers + maxSpectators) {
        throw new RequestError('The room is full');
      }
      player = { id: playerId, name: playerName ?? 'Guest ' + playerId.slice(0, 8), role: null, isReady: false };
      room.players.set(playerId, player);
      this.persist(roomId, room);
    }
    this.attach(socket, roomId, room, player, credential);
  }

  public isConnectedMember(socket: Socket, room: MatchRoom, player: LobbyPlayer): boolean {
    return this.memberships.get(socket)?.room === room && this.connections.get(player)?.socket === socket;
  }

  public releaseInactiveSeat(socket: Socket, roomId: string, matchId: string | undefined, targetId: string) {
    const { room, player } = this.requireMembership(socket, roomId);
    if (room.phase !== 'lobby' || room.ownerPlayerId !== player.id || room.round?.id !== matchId) {
      throw new RequestError('Only the current lobby owner may release inactive seats');
    }
    const target = room.players.get(targetId);
    if (!target || target.id === player.id || !this.sessionManager.inactiveAuthorization(target.id)) {
      throw new RequestError('This seat is not eligible for release');
    }
    const connection = this.connections.get(target);
    if (connection) {
      this.detach(connection.socket, roomId, target);
      connection.socket.emit('error', { message: 'Invalid or expired session' });
    }
    room.players.delete(target.id);
    this.persist(roomId, room);
    this.publishSnapshot(roomId, room);
  }

  public recoverPrivateHost(socket: Socket, roomId: string, matchId: string | undefined,
    hasHostGrant: (id: string) => boolean) {
    const { room, player } = this.requireMembership(socket, roomId);
    if ((room.phase !== 'lobby' && room.phase !== 'ended') || room.round?.id !== matchId ||
        player.id === room.ownerPlayerId || !hasHostGrant(player.id) ||
        !this.sessionManager.inactiveAuthorization(room.ownerPlayerId)) {
      throw new RequestError('Host recovery requires an approved standby host and an expired or revoked owner');
    }
    room.ownerPlayerId = player.id;
    this.persist(roomId, room);
    this.publishSnapshot(roomId, room);
  }

  public leaveRoom(socket: Socket, roomId: string): void {
    const { room, player } = this.requireMembership(socket, roomId);
    this.syncSimulation(roomId, room);
    this.detach(socket, roomId, player);
    room.players.delete(player.id);
    room.simulation?.forgetPlayer(player.id);
    if (room.players.size === 0) {
      this.storage?.removeRoom(roomId);
      this.clearSimulationTimer(room);
      matchRooms.delete(roomId);
    } else {
      if (room.ownerPlayerId === player.id) {
        room.ownerPlayerId = room.players.keys().next().value!;
      }
      this.persist(roomId, room);
      this.publishSnapshot(roomId, room);
    }
    socket.emit('room-left', { roomId });
  }

  public prepareRematch(socket: Socket, roomId: string, previousMatchId: string, settings: RematchSettings): void {
    const { room, player } = this.requireMembership(socket, roomId);
    if (room.ownerPlayerId !== player.id || room.phase !== 'ended' || room.round?.id !== previousMatchId) {
      throw new RequestError('Only the current room owner can set up a rematch for the completed round');
    }
    if (!room.archive) throw new RequestError('A rematch requires a durably archived result');
    const config = MatchConfigSchema.safeParse({ ...room.config, preparationSeconds: undefined, ...settings });
    if (!config.success) throw new RequestError(config.error.issues[0].message);
    this.clearSimulationTimer(room);
    room.config = Object.freeze(withDefaultAccessRules(config.data));
    room.round = { id: randomUUID(), requiresMatchId: true, rosterSource: 'start', participants: [] };
    room.simulation = undefined;
    room.archive = undefined;
    room.phase = 'lobby';
    for (const member of room.players.values()) {
      member.isReady = false;
      this.gameplayBudgets.delete(member);
    }
    this.persist(roomId, room);
    this.publishSnapshot(roomId, room);
  }

  public startMatch(socket: Socket, roomId: string, matchId?: string): void {
    const { room, player } = this.requireMembership(socket, roomId);
    if (!checkActionAuthorization(room, player, 'startMatch', [])) {
      throw new RequestError('You are not authorized to start the match');
    }
    this.requireRound(room, matchId);
    const players = [...room.players.values()];
    if (!players.some(({ role }) => role === 'red') || !players.some(({ role }) => role === 'blue')) {
      throw new RequestError('At least one red and one blue player are required');
    }
    if (players.some((member) => member.role !== 'spectator' &&
        (member.role === null || !member.isReady || !this.authorizedConnection(member)))) {
      throw new RequestError('All players must select a team, be connected and be ready');
    }
    room.config = Object.freeze(withDefaultAccessRules(room.config));
    const { durationMinutes, difficulty, ruleset, seed, preparationSeconds, maintenanceProfile, scenario,
      accessRules, trafficRules, sshTrustRules, identityRules, objectiveRules } = room.config;
    const operational = ruleset !== 'classic';
    const dualHomed = (!scenario || scenario === 'portal-access-v1') && operational &&
      (difficulty === 'beginner' || difficulty === 'intermediate');
    room.simulation = new SimulationMatch(this.now(), durationMinutes, difficulty, operational, seed, preparationSeconds,
      true, dualHomed, operational, maintenanceProfile === 'kernel', scenario === 'corporate-enterprise', scenario === 'e-commerce',
      scenario === 'portal-access-v1', accessRules === 2, trafficRules === 1, sshTrustRules === 1, identityRules === 1, objectiveRules);
    room.round = { id: room.round?.id ?? randomUUID(), requiresMatchId: room.round?.requiresMatchId ?? false,
      rosterSource: 'start', participants: historicalRoster(players) };
    room.phase = room.simulation.phase;
    this.persist(roomId, room);
    this.publishSnapshot(roomId, room);
    this.scheduleSimulation(roomId, room);
  }

  public simulationAction(socket: Socket, roomId: string, action: SimulationAction, matchId?: string): void {
    const { room, player } = this.requireMembership(socket, roomId);
    const sessionAction = action.kind === 'terminal-open' || action.kind === 'terminal-close' ||
      (action.kind === 'terminal' && action.sessionId !== undefined);
    if (sessionAction && matchId === undefined) throw new RequestError('A match ID is required for terminal sessions');
    if (action.kind === 'team-operation' && matchId === undefined) throw new RequestError('A match ID is required for Team Operations');
    this.requireRound(room, matchId);
    const simulation = room.simulation;
    if (!simulation) throw new RequestError('The simulation starts after the lobby');
    if (this.syncSimulation(roomId, room)) this.publishSnapshot(roomId, room);

    // Reconnecting does not reset a player's action budget.
    const now = simulation.now;
    const budget = this.gameplayBudgets.get(player) ?? { remaining: 30, at: now };
    budget.remaining = Math.min(30, budget.remaining + (now - budget.at) / 250);
    budget.at = now;
    this.gameplayBudgets.set(player, budget);
    if (budget.remaining < 1) throw new RequestError('Too many simulation requests. Wait before trying again.');
    budget.remaining -= 1;

    if (action.kind === 'note' || action.kind === 'team-operation') {
      let teamOperation;
      let changed;
      if (action.kind === 'note') changed = simulation.addNote(player, action);
      else {
        const { id, name, role } = player;
        if (!simulation.competition || (role !== 'red' && role !== 'blue')) throw new RequestError('Team Operations is unavailable');
        if (room.phase === 'ended') throw new RequestError('The match has ended');
        const saved = simulation.operations.save({ id, name, role }, action, now, (id) => {
          const target = room.players.get(id);
          if (target?.role === role && this.roomGranted(id, roomId) && !this.sessionManager.inactiveAuthorization(id)) return target.name;
          return undefined;
        }, (device) => simulation.knows(id, role, device), () => operationEvidence(simulation, id, role));
        ({ changed, reply: teamOperation } = saved);
      }
      if (changed) {
        this.persist(roomId, room);
        for (const teammate of room.players.values()) {
          if (teammate.role !== player.role) continue;
          const connection = this.authorizedConnection(teammate);
          if (connection) this.sendSimulation(connection, roomId, room, teammate);
        }
      } else this.sendSimulation(socket, roomId, room, player);
      socket.emit('simulation-reply', { roomId, matchId, ...(teamOperation && { teamOperation }) });
      return;
    }

    const priorEvent = simulation.eventVersion;
    const priorGuidance = simulation.guidanceRecoveryVerified;
    const priorCwd = action.kind === 'terminal' ? simulation.cwd(player.id, action.deviceId) : undefined;
    const result = simulation.act(player.role, player.id, action);
    this.persist(roomId, room);
    if (simulation.eventVersion !== priorEvent) {
      this.publishSimulation(roomId, room);
      if (action.kind === 'incident' || simulation.operational) this.scheduleSimulation(roomId, room);
    } else if (simulation.guidanceRecoveryVerified !== priorGuidance) {
      this.publishSimulation(roomId, room);
    } else if (sessionAction || (result && (simulation.operational || result.cwd !== priorCwd))) {
      this.sendSimulation(socket, roomId, room, player);
    }
    socket.emit('simulation-reply', { roomId, result, matchId });
  }

  public setPlayerReady(socket: Socket, roomId: string, playerId: string, isReady: boolean, matchId?: string): void {
    const { room, player } = this.requireMembership(socket, roomId);
    if (player.id !== playerId || !checkActionAuthorization(room, player, 'setPlayerReady', [])) {
      throw new RequestError('You are not authorized to set ready status');
    }
    this.requireRound(room, matchId);
    if (player.role !== 'red' && player.role !== 'blue') throw new RequestError('Select a team before setting ready status');
    if (player.isReady !== isReady) {
      player.isReady = isReady;
      this.persist(roomId, room);
    }
    this.publishSnapshot(roomId, room);
  }

  public setPlayerRole(socket: Socket, roomId: string, playerId: string, role: Role, matchId?: string): void {
    const { room, player } = this.requireMembership(socket, roomId);
    if (player.id !== playerId || !checkActionAuthorization(room, player, 'setPlayerRole', [])) {
      throw new RequestError('You are not authorized to set player roles');
    }
    this.requireRound(room, matchId);
    if (role !== player.role) {
      const limits = { red: room.config.maxRedPlayers, blue: room.config.maxBluePlayers, spectator: room.config.maxSpectators };
      const assigned = [...room.players.values()].filter((member) => member.role === role).length;
      if (assigned >= limits[role]) throw new RequestError('The ' + role + ' team is full');
      player.role = role;
      player.isReady = false;
      this.persist(roomId, room);
    }
    this.publishSnapshot(roomId, room);
  }

  public getMatchInfo(socket: Socket, roomId: string): void {
    const { room, player } = this.requireMembership(socket, roomId);
    const changed = this.syncSimulation(roomId, room);
    socket.emit('room-info', this.roomInfo(roomId, room));
    if (changed) this.publishSnapshot(roomId, room);
    else {
      socket.emit('room-snapshot', this.roomSnapshot(roomId, room));
      this.sendSimulation(socket, roomId, room, player);
    }
  }

  public getMatchRoom(roomId: string): MatchRoom | undefined {
    return matchRooms.get(roomId);
  }

  private persist(roomId: string, room: MatchRoom) {
    if (!this.storage) return;
    const simulation = room.simulation?.snapshot() ?? null;
    const traffic = room.simulation?.network.traffic?.snapshot();
    const snapshot = {
      version: 2, config: room.config, phase: room.phase, players: [...room.players.values()],
      simulation, round: room.round,
    };
    // With identical topology, objectives and phase, a later clock/uptime sample
    // and deterministic background flows can be replayed from the prior checkpoint.
    const state = JSON.stringify(snapshot, function (key, value: unknown) {
      if (this === simulation) {
        if (key === 'now' || key === 'availability') return undefined;
        if (key === 'traffic' && traffic) {
          const { playerFlows, metrics: { redCaptures, blueCaptures } } = traffic;
          return { playerFlows, redCaptures, blueCaptures };
        }
      }
      return value;
    });
    const fingerprint = createHash('sha256').update(room.ownerPlayerId).update(state).digest('hex');
    if (this.durableState.get(room) === fingerprint) return;
    const round = room.round;
    const final = room.phase === 'ended' && !room.archive && room.simulation;
    let archive: MatchArchive | undefined;
    this.storage.putRoom(roomId, room.ownerPlayerId, snapshot, final ? () => {
      if (!round) throw new Error('Completed room is missing a match identifier');
      return archive = captureArchive(roomId, round.id, room.config, round.participants, round.rosterSource, final);
    } : undefined);
    if (archive) room.archive = archive;
    this.durableState.set(room, fingerprint);
  }

  private restoreRooms(storage: Persistence) {
    const joined = new Set<string>();
    const restored = new Map<string, MatchRoom>();
    for (const { roomId, ownerPlayerId, value } of storage.loadRooms()) {
      try {
        const { version, config, players: roster, phase, simulation, round: stored } = storedRoom.parse(value);
        const players = checkedMap(roster.map((player) => [player.id, player]));
        const { maxRedPlayers, maxBluePlayers, maxSpectators } = config;
        if (!this.sessionManager.hasPlayer(ownerPlayerId) || !this.roomGranted(ownerPlayerId, roomId) ||
            roster.length + Number(!players.has(ownerPlayerId)) > maxRedPlayers + maxBluePlayers + maxSpectators ||
            roster.filter(({ role }) => role === 'red').length > maxRedPlayers ||
            roster.filter(({ role }) => role === 'blue').length > maxBluePlayers ||
            roster.filter(({ role }) => role === 'spectator').length > maxSpectators ||
            (phase !== 'lobby' && (!players.has(ownerPlayerId) || !roster.length)) ||
            roster.some(({ id, role, isReady }) => joined.has(id) ||
              !this.sessionManager.hasPlayer(id) || !this.roomGranted(id, roomId) ||
              (isReady && (role === null || role === 'spectator')) || (phase !== 'lobby' && role === null))) {
          throw new Error('Invalid roster, identity, ownership, or room grant');
        }
        const recovered = simulation === null ? undefined : SimulationMatch.restore(simulation, config, players);
        if ((recovered?.phase ?? 'lobby') !== phase) throw new Error('Room and simulation phases disagree');
        if ((version === 1 && stored) || (version === 2 && phase !== 'lobby' && !stored)) {
          throw new Error('Invalid room round format');
        }
        const round = stored ?? (recovered && {
          id: randomUUID(), requiresMatchId: false, rosterSource: 'legacy-room' as const,
          participants: historicalRoster(players.values()),
        });
        const archive = stored && storage.getArchive(stored.id);
        if (stored && ((phase === 'ended') !== !!archive ||
            (phase === 'lobby' && (stored.participants.length || !stored.requiresMatchId)) ||
            (phase !== 'lobby' && (new Set(stored.participants.map(({ id }) => id)).size !== stored.participants.length ||
              stored.participants.some(({ id }) => !this.sessionManager.hasPlayer(id) || !this.roomGranted(id, roomId)) ||
              roster.some(({ id, name, role }) => !stored.participants.some((member) =>
                member.id === id && member.name === name && member.role === role)))))) {
          throw new Error('Invalid round state or archive association');
        }
        if (archive && (archive.roomId !== roomId || archive.completedAt !== recovered?.endsAt ||
            archive.startedAt !== recovered.startedAt || archive.rosterSource !== round?.rosterSource ||
            JSON.stringify(archive.settings) !== JSON.stringify(MatchConfigSchema.parse({
              ...config, ruleset: config.ruleset ?? 'operational',
            })) ||
            JSON.stringify(archive.participants) !== JSON.stringify(round?.participants))) {
          throw new Error('Completed room does not match its archive');
        }
        for (const { id } of roster) joined.add(id);
        restored.set(roomId, { ownerPlayerId, config: Object.freeze(config), phase, players, simulation: recovered,
          round, archive });
      } catch (error) {
        throw new Error(`Cannot restore room ${JSON.stringify(roomId)}: ${(error as Error).message}`);
      }
    }
    const startupTime = this.now();
    for (const [roomId, room] of restored) {
      matchRooms.set(roomId, room);
      if (!this.syncSimulation(roomId, room, startupTime)) {
        this.persist(roomId, room);
        this.scheduleSimulation(roomId, room);
      }
    }
  }

  private findMembership(playerId: string): [string, MatchRoom] | undefined {
    for (const entry of matchRooms) {
      if (entry[1].players.has(playerId)) return entry;
    }
    return undefined;
  }

  private requireRoom(roomId: string): MatchRoom {
    const room = matchRooms.get(roomId);
    if (!room) throw new RequestError('Room ' + roomId + ' does not exist');
    return room;
  }

  private requireMembership(socket: Socket, roomId: string) {
    const membership = this.memberships.get(socket);
    if (!membership || membership.roomId !== roomId || matchRooms.get(roomId) !== membership.room) {
      throw new RequestError('Authentication required for room action');
    }
    return membership;
  }

  private requireRound(room: MatchRoom, matchId: string | undefined) {
    if ((matchId !== undefined || room.round?.requiresMatchId) && matchId !== room.round?.id) {
      throw new RequestError('This request belongs to a different match');
    }
  }

  private requireAvailableSocket(socket: Socket, room: MatchRoom, playerId: string): void {
    const membership = this.memberships.get(socket);
    if (membership && (membership.room !== room || membership.player.id !== playerId)) {
      throw new RequestError('Leave your current room before joining another');
    }
  }

  private attach(socket: Socket, roomId: string, room: MatchRoom, player: LobbyPlayer, credential: string): void {
    const previous = this.connections.get(player)?.socket;
    if (previous && previous !== socket) {
      this.detach(previous, roomId, player);
      previous.emit('session-replaced', { roomId });
    }
    this.memberships.set(socket, { roomId, room, player });
    this.connections.set(player, { socket, credential });
    socket.join(lobbyChannel(roomId));
    this.syncSimulation(roomId, room);
    this.publishSnapshot(roomId, room);
  }

  private detach(socket: Socket, roomId: string, player: LobbyPlayer): void {
    this.memberships.delete(socket);
    this.connections.delete(player);
    socket.leave(lobbyChannel(roomId));
  }

  private handleReconnect(socket: Socket, credential: string) {
    const session = this.sessionManager.validateSession(credential);
    if (!session) {
      this.limits.take('auth', address(socket));
      return { success: false, message: 'Invalid or revoked session' } as const;
    }
    this.limits.take('reattach', session.playerId);
    const membership = this.findMembership(session.playerId);
    if (!membership) return { success: false, message: 'Player was not found in any active match' } as const;

    const [roomId, room] = membership;
    const player = room.players.get(session.playerId)!;
    this.requireAvailableSocket(socket, room, player.id);
    this.attach(socket, roomId, room, player, credential);
    socket.emit('reconnect-success', { ...this.roomInfo(roomId, room), playerId: player.id });
    return { success: true, roomId, playerId: player.id } as const;
  }

  private authorizedConnection(player: LobbyPlayer): Socket | undefined {
    const connection = this.connections.get(player);
    if (connection && this.sessionManager.validateSession(connection.credential)?.playerId === player.id) {
      return connection.socket;
    }
    return undefined;
  }

  private roomInfo(roomId: string, room: MatchRoom) {
    return { roomId, players: [...room.players.keys()], phase: room.phase };
  }

  private roomSnapshot(roomId: string, room: MatchRoom): RoomSnapshot {
    const { maxRedPlayers, maxBluePlayers, maxSpectators, difficulty, durationMinutes, ruleset, preparationSeconds,
      maintenanceProfile, scenario } = room.config;
    const ownerAuthorization = (room.phase === 'lobby' || room.phase === 'ended')
      ? this.sessionManager.inactiveAuthorization(room.ownerPlayerId) : undefined;
    return {
      roomId,
      ...(room.round && { matchId: room.round.id }),
      ownerPlayerId: room.ownerPlayerId,
      ...(ownerAuthorization && { ownerAuthorization }),
      phase: room.phase,
      settings: { maxRedPlayers, maxBluePlayers, maxSpectators, difficulty, durationMinutes,
        ...(ruleset && { ruleset }), ...(maintenanceProfile && { maintenanceProfile }), ...(scenario && { scenario }),
        ...(preparationSeconds !== undefined && { preparationSeconds }) },
      players: [...room.players.values()].map((player) => {
        const connected = this.authorizedConnection(player) !== undefined;
        const seatAuthorization = !connected && room.phase === 'lobby'
          ? this.sessionManager.inactiveAuthorization(player.id) : undefined;
        return { ...player, connected, ...(seatAuthorization && { seatAuthorization }) };
      })
    };
  }

  private publishSnapshot(roomId: string, room: MatchRoom): void {
    const snapshot = this.roomSnapshot(roomId, room);
    for (const player of room.players.values()) {
      const socket = this.authorizedConnection(player);
      if (!socket) continue;
      socket.emit('room-snapshot', snapshot);
      this.sendSimulation(socket, roomId, room, player);
    }
  }

  private sendSimulation(socket: Socket, roomId: string, room: MatchRoom, player: LobbyPlayer) {
    if (room.simulation && player.role) {
      const view = room.archive ? archivedView(room.archive, player.role) :
        projectSimulation(room.simulation, roomId, player.id, player.role);
      socket.emit('simulation-snapshot', { ...view, matchId: room.round?.id });
    }
  }

  private publishSimulation(roomId: string, room: MatchRoom) {
    for (const player of room.players.values()) {
      const socket = this.authorizedConnection(player);
      if (socket) this.sendSimulation(socket, roomId, room, player);
    }
  }

  private syncSimulation(roomId: string, room: MatchRoom, wallTime = this.now()): boolean {
    if (!room.simulation?.advance(wallTime)) return false;
    room.phase = room.simulation.phase;
    this.persist(roomId, room);
    this.scheduleSimulation(roomId, room);
    return true;
  }

  private clearSimulationTimer(room: MatchRoom) {
    const timer = simulationTimers.get(room);
    if (timer) clearTimeout(timer);
    simulationTimers.delete(room);
  }

  private scheduleSimulation(roomId: string, room: MatchRoom) {
    this.clearSimulationTimer(room);
    const deadline = room.simulation?.nextDeadline;
    if (deadline === undefined) return;
    const timer = setTimeout(() => {
      if (matchRooms.get(roomId) !== room) return;
      if (this.syncSimulation(roomId, room)) this.publishSnapshot(roomId, room);
      else {
        this.publishSimulation(roomId, room);
        this.scheduleSimulation(roomId, room);
      }
    }, Math.max(1, Math.min(5000, deadline - this.now())));
    timer.unref();
    simulationTimers.set(room, timer);
  }
}

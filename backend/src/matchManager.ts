import { createHash, randomUUID } from 'node:crypto';
import { Server as SocketIOServer, Socket } from 'socket.io';
import { z } from 'zod';
import { HistoricalPlayer, LobbyPlayerSnapshot, MatchConfig, MatchConfigSchema, MatchPhase, MatchPhaseSchema, RematchSettings, Role, RoleSchema, RoomSnapshot, SimulationAction } from '../../shared';
import { archivedView, captureArchive, historicalPlayer, MatchArchive, matchIdSchema } from './matchArchive';
import type { Persistence } from './persistence';
import { Session, SessionManager } from './sessionManager';
import { SimulationMatch } from './simulation/match';
import { projectSimulation } from './simulation/projection';
import { checkedMap, playerId as playerIdSchema } from './simulation/snapshotValidation';

const nonblank = z.string().refine((value) => value.trim().length > 0);
const reconnectPayloadSchema = z.object({ credential: nonblank });
const joinPayloadSchema = reconnectPayloadSchema.extend({
  roomId: z.string().max(256).pipe(nonblank),
  playerName: z.string().trim().min(1).max(64).optional()
});

type LobbyPlayer = Omit<LobbyPlayerSnapshot, 'connected'>;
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
    private readonly roomGranted = (_playerId: string, _roomId: string) => true) {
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
        try {
          this.joinRoom(socket, roomId, credential, playerName);
        } catch (error) {
          socket.emit('error', { message: error instanceof Error ? error.message : 'Could not join room' });
        }
      };
      socket.on('joinRoom', join);
      socket.on('join-room', join);

      socket.on('reconnectPlayer', (data: unknown) => {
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
          this.syncSimulation(membership.roomId, membership.room);
          this.publishSnapshot(membership.roomId, membership.room);
        }
      });
    });
  }

  public createRoom(roomId: string, config: MatchConfig, ownerPlayerId: string): void {
    if (matchRooms.has(roomId)) throw new Error('Room ' + roomId + ' already exists');
    const room: MatchRoom = {
      players: new Map(),
      ownerPlayerId,
      phase: 'lobby',
      config: Object.freeze(MatchConfigSchema.parse(config))
    };
    this.persist(roomId, room);
    matchRooms.set(roomId, room);
  }

  public joinRoom(socket: Socket, roomId: string, credential: string, playerName?: string): void {
    const session = this.sessionManager.validateSession(credential);
    if (!session) throw new Error('Invalid or revoked session');
    const { playerId } = session;
    const room = this.requireRoom(roomId);
    if (!checkActionAuthorization(room, { id: playerId }, 'joinRoom', [])) {
      throw new Error('Cannot join room - match has already started or ended');
    }
    this.requireAvailableSocket(socket, room, playerId);

    let player = room.players.get(playerId);
    if (!player) {
      if (this.findMembership(playerId)) throw new Error('Leave your current room before joining another');
      const { maxRedPlayers, maxBluePlayers, maxSpectators } = room.config;
      const reservedForOwner = playerId !== room.ownerPlayerId && !room.players.has(room.ownerPlayerId) ? 1 : 0;
      if (room.players.size + reservedForOwner >= maxRedPlayers + maxBluePlayers + maxSpectators) {
        throw new Error('The room is full');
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
      throw new Error('Only the current room owner can set up a rematch for the completed round');
    }
    if (!room.archive) throw new Error('A rematch requires a durably archived result');
    const config = MatchConfigSchema.parse({ ...room.config, preparationSeconds: undefined, ...settings });
    this.clearSimulationTimer(room);
    room.config = Object.freeze(config);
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
      throw new Error('You are not authorized to start the match');
    }
    this.requireRound(room, matchId);
    const players = [...room.players.values()];
    if (!players.some(({ role }) => role === 'red') || !players.some(({ role }) => role === 'blue')) {
      throw new Error('At least one red and one blue player are required');
    }
    if (players.some((member) => member.role !== 'spectator' &&
        (member.role === null || !member.isReady || !this.authorizedConnection(member)))) {
      throw new Error('All players must select a team, be connected and be ready');
    }
    const { durationMinutes, difficulty, ruleset, seed, preparationSeconds } = room.config;
    room.simulation = new SimulationMatch(this.now(), durationMinutes, difficulty, ruleset !== 'classic', seed, preparationSeconds, true);
    room.round = { id: room.round?.id ?? randomUUID(), requiresMatchId: room.round?.requiresMatchId ?? false,
      rosterSource: 'start', participants: historicalRoster(players) };
    room.phase = room.simulation.phase;
    this.persist(roomId, room);
    this.publishSnapshot(roomId, room);
    this.scheduleSimulation(roomId, room);
  }

  public simulationAction(socket: Socket, roomId: string, action: SimulationAction, matchId?: string): void {
    const { room, player } = this.requireMembership(socket, roomId);
    this.requireRound(room, matchId);
    const simulation = room.simulation;
    if (!simulation) throw new Error('The simulation starts after the lobby');
    if (this.syncSimulation(roomId, room)) this.publishSnapshot(roomId, room);

    // Reconnecting does not reset a player's action budget.
    const now = simulation.now;
    const budget = this.gameplayBudgets.get(player) ?? { remaining: 30, at: now };
    budget.remaining = Math.min(30, budget.remaining + (now - budget.at) / 250);
    budget.at = now;
    this.gameplayBudgets.set(player, budget);
    if (budget.remaining < 1) throw new Error('Too many simulation requests. Wait before trying again.');
    budget.remaining -= 1;

    if (action.kind === 'note') {
      if (simulation.addNote(player, action)) {
        this.persist(roomId, room);
        for (const teammate of room.players.values()) {
          if (teammate.role !== player.role) continue;
          const connection = this.authorizedConnection(teammate);
          if (connection) this.sendSimulation(connection, roomId, room, teammate);
        }
      } else this.sendSimulation(socket, roomId, room, player);
      socket.emit('simulation-reply', { roomId, matchId });
      return;
    }

    const priorEvent = simulation.eventVersion;
    const priorCwd = action.kind === 'terminal' ? simulation.cwd(player.id, action.deviceId) : undefined;
    const result = simulation.act(player.role, player.id, action);
    this.persist(roomId, room);
    if (simulation.eventVersion !== priorEvent) {
      this.publishSimulation(roomId, room);
      if (action.kind === 'incident' || simulation.operational) this.scheduleSimulation(roomId, room);
    } else if (result && (simulation.operational || result.cwd !== priorCwd)) {
      this.sendSimulation(socket, roomId, room, player);
    }
    socket.emit('simulation-reply', { roomId, result, matchId });
  }

  public setPlayerReady(socket: Socket, roomId: string, playerId: string, isReady: boolean, matchId?: string): void {
    const { room, player } = this.requireMembership(socket, roomId);
    if (player.id !== playerId || !checkActionAuthorization(room, player, 'setPlayerReady', [])) {
      throw new Error('You are not authorized to set ready status');
    }
    this.requireRound(room, matchId);
    if (player.role !== 'red' && player.role !== 'blue') throw new Error('Select a team before setting ready status');
    if (player.isReady !== isReady) {
      player.isReady = isReady;
      this.persist(roomId, room);
    }
    this.publishSnapshot(roomId, room);
  }

  public setPlayerRole(socket: Socket, roomId: string, playerId: string, role: Role, matchId?: string): void {
    const { room, player } = this.requireMembership(socket, roomId);
    if (player.id !== playerId || !checkActionAuthorization(room, player, 'setPlayerRole', [])) {
      throw new Error('You are not authorized to set player roles');
    }
    this.requireRound(room, matchId);
    if (role !== player.role) {
      const limits = { red: room.config.maxRedPlayers, blue: room.config.maxBluePlayers, spectator: room.config.maxSpectators };
      const assigned = [...room.players.values()].filter((member) => member.role === role).length;
      if (assigned >= limits[role]) throw new Error('The ' + role + ' team is full');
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
    const snapshot = {
      version: 2, config: room.config, phase: room.phase, players: [...room.players.values()],
      simulation, round: room.round,
    };
    // With identical topology, objectives and phase, a later clock/uptime sample
    // can be replayed from the prior checkpoint. Serialize once for no-op reads.
    const state = JSON.stringify(snapshot, function (key, value: unknown) {
      if (this === simulation && (key === 'now' || key === 'availability')) return undefined;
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
    if (!room) throw new Error('Room ' + roomId + ' does not exist');
    return room;
  }

  private requireMembership(socket: Socket, roomId: string) {
    const membership = this.memberships.get(socket);
    if (!membership || membership.roomId !== roomId || matchRooms.get(roomId) !== membership.room) {
      throw new Error('Authentication required for room action');
    }
    return membership;
  }

  private requireRound(room: MatchRoom, matchId: string | undefined) {
    if ((matchId !== undefined || room.round?.requiresMatchId) && matchId !== room.round?.id) {
      throw new Error('This request belongs to a different match');
    }
  }

  private requireAvailableSocket(socket: Socket, room: MatchRoom, playerId: string): void {
    const membership = this.memberships.get(socket);
    if (membership && (membership.room !== room || membership.player.id !== playerId)) {
      throw new Error('Leave your current room before joining another');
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
    if (!session) return { success: false, message: 'Invalid or revoked session' } as const;
    const membership = this.findMembership(session.playerId);
    if (!membership) return { success: false, message: 'Player was not found in any active match' } as const;

    const [roomId, room] = membership;
    const player = room.players.get(session.playerId)!;
    try {
      this.requireAvailableSocket(socket, room, player.id);
    } catch (error) {
      return { success: false, message: (error as Error).message } as const;
    }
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
    const { maxRedPlayers, maxBluePlayers, maxSpectators, difficulty, durationMinutes, ruleset, preparationSeconds } = room.config;
    return {
      roomId,
      ...(room.round && { matchId: room.round.id }),
      ownerPlayerId: room.ownerPlayerId,
      phase: room.phase,
      settings: { maxRedPlayers, maxBluePlayers, maxSpectators, difficulty, durationMinutes,
        ...(ruleset && { ruleset }), ...(preparationSeconds !== undefined && { preparationSeconds }) },
      players: [...room.players.values()].map((player) => ({
        id: player.id,
        name: player.name,
        role: player.role,
        isReady: player.isReady,
        connected: this.authorizedConnection(player) !== undefined
      }))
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
      socket.emit('simulation-snapshot', view);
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

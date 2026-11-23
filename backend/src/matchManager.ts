import { Server as SocketIOServer, Socket } from 'socket.io';
import { z } from 'zod';
import { LobbyPlayerSnapshot, MatchConfig, MatchConfigSchema, MatchPhase, Role, RoomSnapshot } from '../../shared';
import { Session, SessionManager } from './sessionManager';

const nonblank = z.string().refine((value) => value.trim().length > 0);
const reconnectPayloadSchema = z.object({ credential: nonblank });
const joinPayloadSchema = reconnectPayloadSchema.extend({
  roomId: nonblank,
  playerName: z.string().trim().min(1).max(64).optional()
});

type LobbyPlayer = Omit<LobbyPlayerSnapshot, 'connected'>;

export interface MatchRoom {
  players: Map<string, LobbyPlayer>;
  ownerPlayerId: string;
  phase: MatchPhase;
  readonly config: Readonly<MatchConfig>;
}

const matchRooms = new Map<string, MatchRoom>();

export function clearAllMatchRooms(): void {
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

  constructor(io: SocketIOServer, private readonly sessionManager: SessionManager) {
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
          this.publishSnapshot(membership.roomId, membership.room);
        }
      });
    });
  }

  public createRoom(roomId: string, config: MatchConfig, ownerPlayerId: string): void {
    if (matchRooms.has(roomId)) throw new Error('Room ' + roomId + ' already exists');
    matchRooms.set(roomId, {
      players: new Map(),
      ownerPlayerId,
      phase: 'lobby',
      config: Object.freeze(MatchConfigSchema.parse(config))
    });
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
    }
    this.attach(socket, roomId, room, player, credential);
  }

  public isConnectedMember(socket: Socket, room: MatchRoom, player: LobbyPlayer): boolean {
    return this.memberships.get(socket)?.room === room && this.connections.get(player)?.socket === socket;
  }

  public leaveRoom(socket: Socket, roomId: string): void {
    const { room, player } = this.requireMembership(socket, roomId);
    this.detach(socket, roomId, player);
    room.players.delete(player.id);
    if (room.players.size === 0) {
      matchRooms.delete(roomId);
    } else {
      if (room.ownerPlayerId === player.id) {
        room.ownerPlayerId = room.players.keys().next().value!;
      }
      this.publishSnapshot(roomId, room);
    }
    socket.emit('room-left', { roomId });
  }

  public startMatch(socket: Socket, roomId: string): void {
    const { room, player } = this.requireMembership(socket, roomId);
    if (!checkActionAuthorization(room, player, 'startMatch', [])) {
      throw new Error('You are not authorized to start the match');
    }
    const players = [...room.players.values()];
    if (!players.some(({ role }) => role === 'red') || !players.some(({ role }) => role === 'blue')) {
      throw new Error('At least one red and one blue player are required');
    }
    if (players.some((member) => member.role !== 'spectator' &&
        (member.role === null || !member.isReady || !this.authorizedConnection(member)))) {
      throw new Error('All players must select a team, be connected and be ready');
    }
    room.phase = 'preparation';
    this.publishSnapshot(roomId, room);
  }

  public setPlayerReady(socket: Socket, roomId: string, playerId: string, isReady: boolean): void {
    const { room, player } = this.requireMembership(socket, roomId);
    if (player.id !== playerId || !checkActionAuthorization(room, player, 'setPlayerReady', [])) {
      throw new Error('You are not authorized to set ready status');
    }
    if (player.role !== 'red' && player.role !== 'blue') throw new Error('Select a team before setting ready status');
    player.isReady = isReady;
    this.publishSnapshot(roomId, room);
  }

  public setPlayerRole(socket: Socket, roomId: string, playerId: string, role: Role): void {
    const { room, player } = this.requireMembership(socket, roomId);
    if (player.id !== playerId || !checkActionAuthorization(room, player, 'setPlayerRole', [])) {
      throw new Error('You are not authorized to set player roles');
    }
    if (role !== player.role) {
      const limits = { red: room.config.maxRedPlayers, blue: room.config.maxBluePlayers, spectator: room.config.maxSpectators };
      const assigned = [...room.players.values()].filter((member) => member.role === role).length;
      if (assigned >= limits[role]) throw new Error('The ' + role + ' team is full');
      player.role = role;
      player.isReady = false;
    }
    this.publishSnapshot(roomId, room);
  }

  public getMatchInfo(socket: Socket, roomId: string): void {
    const { room } = this.requireMembership(socket, roomId);
    socket.emit('room-info', this.roomInfo(roomId, room));
    socket.emit('room-snapshot', this.roomSnapshot(roomId, room));
  }

  public getMatchRoom(roomId: string): MatchRoom | undefined {
    return matchRooms.get(roomId);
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

  private requireAvailableSocket(socket: Socket, room: MatchRoom, playerId: string): void {
    const membership = this.memberships.get(socket);
    if (membership && (membership.room !== room || membership.player.id !== playerId)) {
      throw new Error('Leave your current room before joining another');
    }
  }

  private attach(socket: Socket, roomId: string, room: MatchRoom, player: LobbyPlayer, credential: string): void {
    const previous = this.connections.get(player)?.socket;
    if (previous && previous !== socket) this.detach(previous, roomId, player);
    this.memberships.set(socket, { roomId, room, player });
    this.connections.set(player, { socket, credential });
    socket.join(lobbyChannel(roomId));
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
    const { maxRedPlayers, maxBluePlayers, maxSpectators, difficulty, durationMinutes } = room.config;
    return {
      roomId,
      ownerPlayerId: room.ownerPlayerId,
      phase: room.phase,
      settings: { maxRedPlayers, maxBluePlayers, maxSpectators, difficulty, durationMinutes },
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
      this.authorizedConnection(player)?.emit('room-snapshot', snapshot);
    }
  }
}

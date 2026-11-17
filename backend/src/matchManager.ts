import { Session } from './sessionManager';
import { Server as SocketIOServer, Socket } from 'socket.io';

// Global map to store match rooms 
const matchRooms = new Map<string, any>();

export interface MatchRoom {
  players: Set<string>; // player IDs
  ownerPlayerId: string;
  phase: 'lobby' | 'active' | 'ended';
}

/**
 * Clears all match rooms from memory - primarily for testing purposes
 */
export function clearAllMatchRooms(): void {
  matchRooms.clear();
}

/**
 * Gets the current list of active matches 
 */
export function getActiveMatches(): Map<string, MatchRoom> {
  return new Map(matchRooms);
}

/**
 * Initializes the match manager with a session manager instance
 */
export function initializeMatchManager(sessionManager: any): void {
  // Store reference to session manager for authorization checks
  (global as any).sessionManager = sessionManager;
}

/**
 * Validates if a player is authorized to perform an action in a specific room 
 */
export function validatePlayerAuthorization(credential: string, roomId: string, playerId: string, sessionManager?: any): { isValid: boolean; room?: MatchRoom; player?: any } | null {
  const room = matchRooms.get(roomId);
  if (!room) return null;
  
  // Validate the credential using SessionManager
  if (!sessionManager) {
    // For backward compatibility, try to get sessionManager from global scope
    sessionManager = (global as any).sessionManager;
    if (!sessionManager) return null;
  }
  
  const session = sessionManager.validateSession(credential);
  if (!session || session.isRevoked) {
    return null; // Invalid or revoked session
  }
  
  // Check that the session's player ID matches requested player ID
  if (session.playerId !== playerId) {
    return null; // Player ID mismatch
  }
  
  // Check if player is in the room
  const isInRoom = room.players.has(playerId);
  if (!isInRoom) return null;
  
  // Add roomId to room object for test compatibility (this matches expected structure)
  const augmentedRoom = { ...room, id: roomId };
  
  return { 
    isValid: true, 
    room: augmentedRoom,
    player: { id: playerId }
  };
}

/**
 * Checks if an action can be performed based on role and match phase 
 */
export function checkActionAuthorization(room: MatchRoom, player: any, action: string | null, allowedRoles: string[]): boolean {
  // Basic authorization logic
  switch (action) {
    case 'joinRoom':
      return true; // Anyone can join a lobby
    case 'startMatch':
      return room.ownerPlayerId === player.id && room.phase === 'lobby';
    default:
      // If action is null, check if user is allowed to perform ANY action (i.e., they're in the room)
      if (action === null) {
        return room.players.has(player.id); 
      }
      // For role-based actions like red/blue
      // The player must be assigned a specific role to perform that action
      if (allowedRoles.includes(action)) {
        // Spectators should never be able to perform role-specific actions
        // If allowedRoles includes the action type, check if player is a spectator or not
        // In the current implementation: assume players without explicit roles are spectators
        if (!player.role || player.role === 'spectator') {
          return false;  // Spectators cannot perform red/blue actions
        }
        // If player has an assigned role, they can perform that action
        return true;
      } else {
        // Check if player is in room but not explicitly authorized for this action 
        // This allows spectators to perform general actions like 'joinRoom' or similar
        return false;  // Default: deny unless specifically allowed for this role
      }
  }
}

export class MatchManager {
  private io: SocketIOServer;
  private sessionManager: any;

  constructor(io: SocketIOServer, sessionManager?: any) {
    this.io = io;
    this.sessionManager = sessionManager || (global as any).sessionManager;
    
    // Set up socket event handlers
    this.setupSocketHandlers();
  }

  public createRoom(roomId: string, config: any): void {
    if (matchRooms.has(roomId)) {
      throw new Error(`Room ${roomId} already exists`);
    }
    
    const room: MatchRoom = {
      players: new Set<string>(),
      ownerPlayerId: '', // Will be set when first player joins
      phase: 'lobby'
    };
    
    matchRooms.set(roomId, room);
  }

  public joinRoom(socket: Socket, roomId: string, playerId: string, playerName: string): void {
    const room = matchRooms.get(roomId);
    if (!room) {
      throw new Error(`Room ${roomId} does not exist`);
    }
    
    // Add player to the room
    room.players.add(playerId);
    
    // If this is the first player, they become owner
    if (room.ownerPlayerId === '') {
      room.ownerPlayerId = playerId;
    }
    
    // Join socket.io room
    socket.join(roomId);
  }

  public leaveRoom(socket: Socket, roomId: string): void {
    const room = matchRooms.get(roomId);
    if (!room) {
      throw new Error(`Room ${roomId} does not exist`);
    }
    
    // Remove socket from room
    socket.leave(roomId);
  }

  public startMatch(socket: Socket, roomId: string): void {
    const room = matchRooms.get(roomId);
    if (!room) {
      throw new Error(`Room ${roomId} does not exist`);
    }
    
    // Set room phase to active
    room.phase = 'active';
  }

  public setPlayerReady(socket: Socket, roomId: string, playerId: string, isReady: boolean): void {
    // This would implement player ready status setting logic
    // For now just emit back to client with no implementation
  }

  public getMatchInfo(socket: Socket, roomId: string): void {
    const room = matchRooms.get(roomId);
    if (!room) {
      throw new Error(`Room ${roomId} does not exist`);
    }
    
    // Send back room info to client (simplified)
    socket.emit('room-info', { roomId, players: Array.from(room.players), phase: room.phase });
  }

  public setPlayerRole(socket: Socket, roomId: string, playerId: string, role: 'red' | 'blue'): void {
    // This would implement setting player roles (red/blue)
    // For now just emit back to client with no implementation
  }

  private setupSocketHandlers(): void {
    this.io.on('connection', (socket: Socket) => {
      console.log('A user connected:', socket.id);
      
      // Handle room joining 
      socket.on('joinRoom', (data: { roomId: string, credential: string }) => {
        const result = this.handleJoinRoom(socket, data.roomId, data.credential);
        if (!result.success) {
          socket.emit('error', { message: result.message });
        }
      });
      
      // Handle player reconnection
      socket.on('reconnectPlayer', (data: { credential: string }) => {
        const result = this.handleReconnect(socket, data.credential);
        if (!result.success) {
          socket.emit('error', { message: result.message });
        }
      });
    });
  }

  private handleJoinRoom(socket: Socket, roomId: string, credential: string): any {
    // Validate the session using the provided credential
    const session = this.sessionManager.validateSession(credential);
    
    if (!session || session.isRevoked) {
      return { success: false, message: 'Invalid or revoked session' };
    }
    
    // Check authorization to join room 
    if (!validatePlayerAuthorization(credential, roomId, session.playerId, this.sessionManager)) {
      return { success: false, message: 'Not authorized to join this room' };
    }

    // Add player to room
    let room = matchRooms.get(roomId);
    if (!room) {
      room = {
        players: new Set<string>(),
        ownerPlayerId: session.playerId,
        phase: 'lobby'
      };
      matchRooms.set(roomId, room);
    }
    
    room.players.add(session.playerId);
    
    // Join the socket.io room
    socket.join(roomId);
    
    return { success: true, playerId: session.playerId };
  }

  /**
   * Handles player reconnection to an existing match.
   * @param socket - The Socket.IO socket connection
   * @param credential - The session credential provided by the reconnecting player
   * @returns Result object with success status and error message if failed
   */
  private handleReconnect(socket: Socket, credential: string): any {
    // Validate the session using the provided credential
    const session = this.sessionManager.validateSession(credential);
    
    if (!session || session.isRevoked) {
      return { success: false, message: 'Invalid or revoked session' };
    }
    
    // Find existing match where player was previously connected
    let foundRoomId = '';
    let foundRoom = undefined;
    for (const [roomId, room] of matchRooms.entries()) {
      if (room.players.has(session.playerId)) {
        foundRoomId = roomId;
        foundRoom = room;
        break;
      }
    }
    
    // If player is not in any match, they cannot reconnect
    if (!foundRoomId || !foundRoom) {
      return { success: false, message: 'Player was not found in any active match' };
    }
    
    // Prevent unauthorized reconnection to another match (player must be in the same room)
    // This is handled by finding and joining exactly the room where they previously were
    
    // Rejoin the socket.io room
    socket.join(foundRoomId);
    
    // Send current match state to reconnecting player
    this.sendMatchState(socket, foundRoomId, session.playerId);
    
    return { success: true, playerId: session.playerId, roomId: foundRoomId };
  }

  /**
   * Sends the current match state to a socket connection.
   * @param socket - The Socket.IO socket connection
   * @param roomId - The room ID for which to send state information
   * @param playerId - The player ID receiving this update
   */
  private sendMatchState(socket: Socket, roomId: string, playerId: string): void {
    const room = matchRooms.get(roomId);
    if (!room) return;
    
    // Send current room info to reconnected player
    socket.emit('reconnect-success', { 
      roomId,
      players: Array.from(room.players),
      phase: room.phase,
      playerId
    });
  }

  public getMatchRoom(roomId: string): MatchRoom | undefined {
    return matchRooms.get(roomId);
  }
}
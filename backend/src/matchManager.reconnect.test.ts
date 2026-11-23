import type { MatchConfig } from '../../shared';
import { MatchManager } from './matchManager';
import { SessionManager } from './sessionManager';

const fixtureConfig: MatchConfig = {
  maxRedPlayers: 2,
  maxBluePlayers: 3,
  maxSpectators: 0,
  difficulty: 'normal',
  durationMinutes: 30,
  seed: 'match-manager-reconnect-test'
};

// Mock Socket.IO server for testing
const mockSocket = {
  emit: jest.fn(),
  on: jest.fn(),
  join: jest.fn()
};

// Create a proper mock io object that mimics Socket.IO Server behavior
const createMockIo = () => {
  const events: { [key: string]: ((...args: any[]) => void)[] } = {};
  
  return {
    to: jest.fn().mockReturnThis(),
    emit: jest.fn(),
    on: (event: string, callback: (...args: any[]) => void) => {
      if (!events[event]) events[event] = [];
      events[event].push(callback);
      return this;
    },
    listeners: (event: string) => {
      return events[event] || [];
    }
  };
};

describe('MatchManager - Reconnection', () => {
  let matchManager: MatchManager;
  let sessionManager: SessionManager;

  beforeEach(() => {
    // Clear all rooms before each test to prevent state pollution
    const { clearAllMatchRooms } = require('./matchManager');
    clearAllMatchRooms();
    
    // Create fresh instances for each test 
    sessionManager = new SessionManager();
    const mockIo = createMockIo();
    matchManager = new MatchManager(mockIo, sessionManager);
  });

  afterEach(() => {
    // Clear all sessions after each test 
    sessionManager.clearAllSessions();
  });

  it('should allow a player to reconnect if they were in an existing match', () => {
    // Create a session
    const { playerId, credential } = sessionManager.createSession();
    
    // Create and join a room first
    const roomId = 'test-room-1';
    matchManager.createRoom(roomId, fixtureConfig, playerId);
    
    // Join the room with our session to establish player's membership 
    matchManager.joinRoom(mockSocket as any, roomId, credential, 'Test Player');
    
    // Verify that player is in room  
    const room = matchManager.getMatchRoom(roomId);
    expect(room).toBeDefined();
    if (room) {
      expect(room.players.has(playerId)).toBe(true);
    }
    
    // Simulate reconnection with valid credential
    // This would typically be called by the Socket.IO connection handler
    const result = (matchManager as any).handleReconnect(mockSocket, credential);
    
    expect(result.success).toBe(true);
    expect(result.playerId).toBe(playerId);
    expect(result.roomId).toBe(roomId);
  });

  it('should reject reconnection attempts for players not in a match', () => {
    // Create a session
    const { playerId, credential } = sessionManager.createSession();
    
    // Don't join any room - player is not in a match
    
    // Simulate reconnection attempt with valid credential
    const result = (matchManager as any).handleReconnect(mockSocket, credential);
    
    expect(result.success).toBe(false);
    expect(result.message).toBe('Player was not found in any active match');
  });

  it('should reject expired sessions during reconnection', () => {
    // Create a session
    const { playerId, credential } = sessionManager.createSession();
    
    // Create and join a room first
    const roomId = 'test-room-2';
    matchManager.createRoom(roomId, fixtureConfig, playerId);
    matchManager.joinRoom(mockSocket as any, roomId, credential, 'Test Player');
    
    // Manually expire the session by manipulating its expiration time  
    const session = sessionManager.validateSession(credential);
    if (session) {
      session.expiresAt = new Date(Date.now() - 1000); // Expired one second ago
      
      // Simulate reconnection attempt with expired credential
      const result = (matchManager as any).handleReconnect(mockSocket, credential);
      
      expect(result.success).toBe(false);
      expect(result.message).toBe('Invalid or revoked session');
    }
  });

  it('should reject revoked sessions during reconnection', () => {
    // Create a session
    const { playerId, credential } = sessionManager.createSession();
    
    // Create and join a room first
    const roomId = 'test-room-3';
    matchManager.createRoom(roomId, fixtureConfig, playerId);
    matchManager.joinRoom(mockSocket as any, roomId, credential, 'Test Player');
    
    // Revoke the session 
    sessionManager.revokeSession(credential);
    
    // Simulate reconnection attempt with revoked credential
    const result = (matchManager as any).handleReconnect(mockSocket, credential);
    
    expect(result.success).toBe(false);
    expect(result.message).toBe('Invalid or revoked session');
  });

  it('should allow authorized reconnection to correct match', () => {
    // Create two sessions and rooms
    const { playerId: player1Id, credential: player1Credential } = sessionManager.createSession();
    const { playerId: player2Id, credential: player2Credential } = sessionManager.createSession();
    
    // Create and join two different rooms
    const roomId1 = 'test-room-1';
    const roomId2 = 'test-room-2';
    matchManager.createRoom(roomId1, fixtureConfig, player1Id);
    matchManager.createRoom(roomId2, fixtureConfig, player2Id);
    
    // Player 1 joins room 1
    matchManager.joinRoom(mockSocket as any, roomId1, player1Credential, 'Test Player 1');
    
    // Player 2 joins room 2 
    matchManager.joinRoom({ join: jest.fn(), emit: jest.fn() } as any, roomId2, player2Credential, 'Test Player 2');
    
    // Verify they are in separate rooms
    const room1 = matchManager.getMatchRoom(roomId1);
    const room2 = matchManager.getMatchRoom(roomId2);
    expect(room1).toBeDefined();
    expect(room2).toBeDefined();
    if (room1 && room2) {
      expect(room1.players.has(player1Id)).toBe(true);
      expect(room2.players.has(player2Id)).toBe(true);
      expect(room1.players.has(player2Id)).toBe(false); // Player 2 is not in room 1
      expect(room2.players.has(player1Id)).toBe(false); // Player 1 is not in room 2
    }
    
    // Player 1 reconnects using their own credential - should succeed and reconnect to Room 1
    const result = (matchManager as any).handleReconnect(mockSocket, player1Credential);
    
    expect(result.success).toBe(true);
    expect(result.playerId).toBe(player1Id);
    expect(result.roomId).toBe(roomId1);
    
    // Verify Player 2 is still in Room 2 and unchanged
    const room2After = matchManager.getMatchRoom(roomId2);
    if (room2After) {
      expect(room2After.players.has(player2Id)).toBe(true);
    }
  });

  it('should successfully restore player to correct room and send current state', () => {
    // Create a session
    const { playerId, credential } = sessionManager.createSession();
    
    // Create and join a room first
    const roomId = 'test-room-4';
    matchManager.createRoom(roomId, fixtureConfig, playerId);
    matchManager.joinRoom(mockSocket as any, roomId, credential, 'Test Player');
    
    // Model a room already in progress for this reconnect unit test.
    matchManager.getMatchRoom(roomId)!.phase = 'preparation';
    
    // Mock emit function to capture what gets sent
    mockSocket.emit.mockClear();
    
    // Simulate reconnection with valid credential 
    const result = (matchManager as any).handleReconnect(mockSocket, credential);
    
    expect(result.success).toBe(true);
    expect(result.playerId).toBe(playerId);
    expect(result.roomId).toBe(roomId);
    
    // Verify that emit was called with reconnect-success
    expect(mockSocket.emit).toHaveBeenCalledWith('reconnect-success', {
      roomId,
      players: [playerId],
      phase: 'preparation',
      playerId
    });
  });

  it('should not create duplicate player entries when reconnecting', () => {
    // Create a session
    const { playerId, credential } = sessionManager.createSession();
    
    // Create and join a room first  
    const roomId = 'test-room-5';
    matchManager.createRoom(roomId, fixtureConfig, playerId);
    matchManager.joinRoom(mockSocket as any, roomId, credential, 'Test Player');
    
    // Verify player is in the room
    let room = matchManager.getMatchRoom(roomId);
    expect(room).toBeDefined();
    if (room) {
      expect(room.players.size).toBe(1);
      expect(room.players.has(playerId)).toBe(true);
    }
    
    // Reconnect the same player multiple times 
    const result1 = (matchManager as any).handleReconnect(mockSocket, credential);
    const result2 = (matchManager as any).handleReconnect(mockSocket, credential);
    
    expect(result1.success).toBe(true);
    expect(result2.success).toBe(true);
    
    // Verify room still only has one player
    room = matchManager.getMatchRoom(roomId);
    if (room) {
      expect(room.players.size).toBe(1); // No duplicates
      expect(room.players.has(playerId)).toBe(true);
    }
  });
});

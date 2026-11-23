import type { MatchConfig } from '../../shared';
import { lobbyChannel, MatchManager, validatePlayerAuthorization, checkActionAuthorization } from './matchManager';
import { SessionManager } from './sessionManager';

// Mock Socket.IO server for testing
const mockSocket = {
  emit: jest.fn(),
  on: jest.fn(),
  join: jest.fn()
};

const fixtureOwner = 'fixture-owner';
const fixtureConfig: MatchConfig = {
  maxRedPlayers: 2,
  maxBluePlayers: 3,
  maxSpectators: 0,
  difficulty: 'normal',
  durationMinutes: 30,
  seed: 'match-manager-test'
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

describe('MatchManager', () => {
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

  it('should initialize correctly', () => {
    expect(matchManager).toBeDefined();
  });

  describe('Room Creation', () => {
    it('should create a new room successfully', () => {
      const roomId = 'test-room-1';
      matchManager.createRoom(roomId, fixtureConfig, fixtureOwner);
      const room = matchManager.getMatchRoom(roomId);
      expect(room).toBeDefined();
      expect(room!.players.size).toBe(0);
      expect(room!.ownerPlayerId).toBe(fixtureOwner);
    });

    it('should reject creation of duplicate rooms', () => {
      const roomId = 'test-room-dup';
      matchManager.createRoom(roomId, fixtureConfig, fixtureOwner);
      expect(() => matchManager.createRoom(roomId, fixtureConfig, fixtureOwner)).toThrow(`Room ${roomId} already exists`);
    });

    it('rejects a malformed configuration passed directly to the manager', () => {
      const roomId = 'invalid-config-room';
      const invalidConfig = { ...fixtureConfig, maxBluePlayers: 0 };
      expect(() => matchManager.createRoom(roomId, invalidConfig, fixtureOwner)).toThrow();
      expect(matchManager.getMatchRoom(roomId)).toBeUndefined();
    });
  });

  describe('Joining Rooms', () => {
    it('should allow a player to join an existing room', () => {
      const roomId = 'join-test-room';
      matchManager.createRoom(roomId, fixtureConfig, fixtureOwner);
      
      // Create session for the player
      const { playerId, credential } = sessionManager.createSession();
      
      // Mock socket to simulate joinRoom event
      const mockSocket: any = {
        join: jest.fn(),
        emit: jest.fn()
      };
      
      matchManager.joinRoom(mockSocket, roomId, credential, 'Test Player');
      
      const room = matchManager.getMatchRoom(roomId);
      expect(room!.players.has(playerId)).toBe(true);
    });

    it('should reject joining a nonexistent room', () => {
      const mockSocket: any = {
        join: jest.fn(),
        emit: jest.fn()
      };
      
      const { credential } = sessionManager.createSession();
      expect(() => matchManager.joinRoom(mockSocket, 'nonexistent-room', credential, 'Test Player')).toThrow('Room nonexistent-room does not exist');
    });
  });

  describe('Socket.IO Room Joining Flow', () => {
    it('should successfully join a room on first attempt via socket event', () => {
      const roomId = 'socket-join-test';
      
      // Create an existing empty room
      matchManager.createRoom(roomId, fixtureConfig, fixtureOwner);
      
      // Create session for the player
      const { playerId, credential } = sessionManager.createSession();
      
      // Simulate socket connection and event handling flow
      const ioMock = createMockIo();
      
      // Initialize a MatchManager with the new ioMock
      const matchManagerWithIoMock = new MatchManager(ioMock, sessionManager);
      
      // Get the registered 'connection' handler from the server
      const connectionListeners = ioMock.listeners('connection');
      expect(connectionListeners.length).toBe(1);
      
      // Create a mock socket with proper methods to capture event handlers
      const mockSocket: any = {
        on: jest.fn(),
        join: jest.fn(),
        emit: jest.fn()
      };
      
      // Invoke the server's connection handler with our mock socket
      // This is where listeners get registered on the socket
      connectionListeners[0](mockSocket);
      
      // Now retrieve the 'joinRoom' handler that was registered on this specific socket
      const joinRoomListeners = mockSocket.on.mock.calls.filter(call => call[0] === 'joinRoom');
      expect(joinRoomListeners.length).toBe(1);
      
      // Call the actual socket event handler (this is what we're testing)
      const mockData = { roomId, credential };
      joinRoomListeners[0][1](mockData);
      
      // Verify the player successfully joined the room on their first attempt
      const room = matchManagerWithIoMock.getMatchRoom(roomId);
      expect(room).toBeDefined();
      expect(room!.players.has(playerId)).toBe(true);
      
      // Verify socket joined correct Socket.IO room
      expect(mockSocket.join).toHaveBeenCalledWith(lobbyChannel(roomId));
      
      // Ensure no error event was emitted (this verifies proper handling)
      expect(mockSocket.emit.mock.calls.some(([event]: any[]) => event === 'error')).toBe(false);
    });
  });

  describe('Player Authorization', () => {
    it('should validate valid player authorization', () => {
      const roomId = 'auth-test-room';
      matchManager.createRoom(roomId, fixtureConfig, fixtureOwner);
      
      // Create session for the player
      const { playerId, credential } = sessionManager.createSession();
      
      // Mock socket to simulate joinRoom event
      const mockSocket: any = {
        join: jest.fn(),
        emit: jest.fn()
      };
      
      matchManager.joinRoom(mockSocket, roomId, credential, 'Test Player');
      
      // Test authorization with valid session
      const authResult = validatePlayerAuthorization(sessionManager.validateSession(credential), roomId, playerId);
      expect(authResult).not.toBeNull();
      expect(authResult!.isValid).toBe(true);
    });

    it('should reject invalid session', () => {
      const roomId = 'auth-test-room';
      matchManager.createRoom(roomId, fixtureConfig, fixtureOwner);
      
      // Test authorization with invalid credential
      const authResult = validatePlayerAuthorization(sessionManager.validateSession('invalid-credential'), roomId, 'player123');
      expect(authResult).toBeNull();
    });

    it('should reject player identity mismatch', () => {
      const roomId = 'auth-test-room';
      matchManager.createRoom(roomId, fixtureConfig, fixtureOwner);
      
      // Create session for one player
      const { playerId, credential } = sessionManager.createSession();
      
      // Try to validate with a different player ID
      const authResult = validatePlayerAuthorization(sessionManager.validateSession(credential), roomId, 'different-player-id');
      expect(authResult).toBeNull();
    });
  });

  describe('Authorization Logic', () => {
    it('should validate valid player authorization', () => {
      const roomId = 'auth-test-room';
      matchManager.createRoom(roomId, fixtureConfig, fixtureOwner);
      
      // Create session for the player
      const { playerId, credential } = sessionManager.createSession();
      
      // Mock socket to simulate joinRoom event
      const mockSocket: any = {
        join: jest.fn(),
        emit: jest.fn()
      };
      
      matchManager.joinRoom(mockSocket, roomId, credential, 'Test Player');
      
      // Test authorization with valid session
      const authResult = validatePlayerAuthorization(sessionManager.validateSession(credential), roomId, playerId);
      expect(authResult).not.toBeNull();
      expect(authResult!.isValid).toBe(true);
    });

    it('should reject invalid session', () => {
      const roomId = 'auth-test-room';
      matchManager.createRoom(roomId, fixtureConfig, fixtureOwner);
      
      // Test authorization with invalid credential
      const authResult = validatePlayerAuthorization(sessionManager.validateSession('invalid-credential'), roomId, 'player123');
      expect(authResult).toBeNull();
    });

    it('should reject player identity mismatch', () => {
      const roomId = 'auth-test-room';
      matchManager.createRoom(roomId, fixtureConfig, fixtureOwner);
      
      // Create session for one player
      const { playerId, credential } = sessionManager.createSession();
      
      // Try to validate with a different player ID
      const authResult = validatePlayerAuthorization(sessionManager.validateSession(credential), roomId, 'different-player-id');
      expect(authResult).toBeNull();
    });

    it('should reject players not belonging to a room', () => {
      const roomId = 'auth-test-room';
      matchManager.createRoom(roomId, fixtureConfig, fixtureOwner);
      
      // Create session for one player
      const { playerId, credential } = sessionManager.createSession();
      
      // Try to validate with player who is not in room
      const authResult = validatePlayerAuthorization(sessionManager.validateSession(credential), roomId, playerId);
      expect(authResult).toBeNull(); // Should be rejected since player hasn't joined the room yet
    });

    it('should reject valid player in room with invalid credential', () => {
      const roomId = 'auth-test-room';
      matchManager.createRoom(roomId, fixtureConfig, fixtureOwner);
      
      // Create session for the player
      const { playerId, credential } = sessionManager.createSession();
      
      // Mock socket to simulate joinRoom event
      const mockSocket: any = {
        join: jest.fn(),
        emit: jest.fn()
      };
      
      matchManager.joinRoom(mockSocket, roomId, credential, 'Test Player');
      
      // Test authorization with valid player ID but INVALID credential (should fail)
      const authResult = validatePlayerAuthorization(sessionManager.validateSession('invalid-credential'), roomId, playerId);
      expect(authResult).toBeNull(); // Should be rejected because of invalid credential
    });
  });

  describe('Action Authorization', () => {
    it('should allow permitted actions for room owner starting match', () => {
      const roomId = 'action-test-room';
      
      // Create session for the player who will be owner
      const { playerId, credential } = sessionManager.createSession();
      matchManager.createRoom(roomId, fixtureConfig, playerId);
      
      // Mock socket to simulate joinRoom event
      const mockSocket: any = {
        join: jest.fn(),
        emit: jest.fn()
      };
      
      matchManager.joinRoom(mockSocket, roomId, credential, 'Test Player');
      
      // Test that owner can start match
      const room = matchManager.getMatchRoom(roomId)!;
      const player = { id: playerId };
      const isAuthorized = checkActionAuthorization(room, player, 'startMatch', ['red', 'blue']);
      expect(isAuthorized).toBe(true);
    });

    it('should reject non-owner from starting match', () => {
      const roomId = 'action-test-room';
      
      // Create sessions for two players
      const { playerId: ownerPlayerId, credential: ownerCredential } = sessionManager.createSession();
      const { playerId: nonOwnerPlayerId, credential: nonOwnerCredential } = sessionManager.createSession();
      matchManager.createRoom(roomId, fixtureConfig, ownerPlayerId);
      
      // Mock socket to simulate joinRoom event
      const mockSocket: any = {
        join: jest.fn(),
        emit: jest.fn()
      };
      
      matchManager.joinRoom(mockSocket, roomId, ownerCredential, 'Owner Player');
      matchManager.joinRoom({ join: jest.fn(), emit: jest.fn() } as any, roomId, nonOwnerCredential, 'Non-Owner Player');
      
      // Test that non-owner cannot start match
      const room = matchManager.getMatchRoom(roomId)!;
      const player = { id: nonOwnerPlayerId };
      const isAuthorized = checkActionAuthorization(room, player, 'startMatch', ['red', 'blue']);
      expect(isAuthorized).toBe(false);
    });

    it('should handle spectator actions correctly', () => {
      // Test authorization of spectator (no specific role) for general actions
      const roomId = 'spectator-test-room';
      matchManager.createRoom(roomId, fixtureConfig, fixtureOwner);
      
      // Create session for the player
      const { playerId, credential } = sessionManager.createSession();
      
      // Mock socket to simulate joinRoom event
      const mockSocket: any = {
        join: jest.fn(),
        emit: jest.fn()
      };
      
      matchManager.joinRoom(mockSocket, roomId, credential, 'Test Player');
      
      const room = matchManager.getMatchRoom(roomId)!;
      const player = { id: playerId };
      
      // Test general actions that spectators can perform (like joining)
      const joinAuthorized = checkActionAuthorization(room, player, 'joinRoom', []);
      expect(joinAuthorized).toBe(true);
    });
  });

  describe('Cross-team Role Separation', () => {
    it.each([
      ['red', true, false],
      ['blue', false, true],
      ['spectator', false, false]
    ] as const)('uses the stored %s role for team action authorization', (role, redAllowed, blueAllowed) => {
      const roomId = 'exact-role';
      const { playerId, credential } = sessionManager.createSession();
      matchManager.createRoom(roomId, { ...fixtureConfig, maxSpectators: 1 }, playerId);
      const socket: any = { join: jest.fn(), emit: jest.fn() };
      matchManager.joinRoom(socket, roomId, credential);
      matchManager.setPlayerRole(socket, roomId, playerId, role);

      const room = matchManager.getMatchRoom(roomId)!;
      const claimedPlayer = { id: playerId, role: role === 'red' ? 'blue' : 'red' };
      expect(checkActionAuthorization(room, claimedPlayer, 'red', ['red', 'blue'])).toBe(redAllowed);
      expect(checkActionAuthorization(room, claimedPlayer, 'blue', ['red', 'blue'])).toBe(blueAllowed);
    });

    it('should enforce cross-team role separation for red/blue actions', () => {
      // Test that players without assigned roles cannot perform team-specific actions
      const roomId = 'role-separation-room';
      matchManager.createRoom(roomId, fixtureConfig, fixtureOwner);
      
      // Create session for the player
      const { playerId, credential } = sessionManager.createSession();
      
      // Mock socket to simulate joinRoom event
      const mockSocket: any = {
        join: jest.fn(),
        emit: jest.fn()
      };
      
      matchManager.joinRoom(mockSocket, roomId, credential, 'Test Player');
      
      const room = matchManager.getMatchRoom(roomId)!;
      const player = { id: playerId };
      
      // Test that a spectator (without role) cannot perform red/blue actions
      const redActionAuthorized = checkActionAuthorization(room, player, 'red', ['red', 'blue']);
      expect(redActionAuthorized).toBe(false);
      
      const blueActionAuthorized = checkActionAuthorization(room, player, 'blue', ['red', 'blue']);
      expect(blueActionAuthorized).toBe(false);
    });
  });
});

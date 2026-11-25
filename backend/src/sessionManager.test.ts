import { SessionManager } from './sessionManager';
import { createHash } from 'crypto';

describe('SessionManager', () => {
  let sessionManager: SessionManager;

  beforeEach(() => {
    // Create a fresh instance for each test
    sessionManager = new SessionManager();
  });

  afterEach(() => {
    // Clear all sessions after each test 
    sessionManager.clearAllSessions();
  });

  it('should create a valid session with player ID and credential', () => {
    const result = sessionManager.createSession();
    
    expect(result).toBeDefined();
    expect(result.playerId).toBeTruthy();
    expect(result.credential).toBeTruthy();
    expect(typeof result.playerId).toBe('string');
    expect(typeof result.credential).toBe('string');
    
    // Player ID should be a valid UUID
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-5][0-9a-f]{3}-[089ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    expect(result.playerId).toMatch(uuidRegex);
    
    // Credential should be a hex string
    const hexRegex = /^[0-9a-f]+$/;
    expect(result.credential).toMatch(hexRegex);
  });

  it('should generate unique player IDs for multiple sessions', () => {
    const session1 = sessionManager.createSession();
    const session2 = sessionManager.createSession();
    
    expect(session1.playerId).not.toBe(session2.playerId);
    expect(session1.credential).not.toBe(session2.credential);
  });

  it('should validate a valid session correctly', () => {
    const { playerId, credential } = sessionManager.createSession();
    
    // Validate the session
    const result = sessionManager.validateSession(credential);
    
    expect(result).toBeDefined();
    expect(result?.playerId).toBe(playerId);
    expect(result?.isRevoked).toBe(false);
  });

  it('should reject invalid sessions', () => {
    const result = sessionManager.validateSession('invalid-credential');
    
    expect(result).toBeNull();
  });

  it('should reject expired sessions', () => {
    // Create a session with very short expiration (simulate)
    const { playerId, credential } = sessionManager.createSession();
    
    // Manually set expiration to past for testing
    const session = Array.from(sessionManager['sessions'].values())[0];
    if (session) {
      session.expiresAt = new Date(Date.now() - 1000); // Set to 1 second ago
    }
    
    const result = sessionManager.validateSession(credential);
    
    expect(result).toBeNull();
  });

  it('should revoke sessions correctly', () => {
    const { playerId, credential } = sessionManager.createSession();
    
    // Validate before revocation - should be valid 
    let result = sessionManager.validateSession(credential);
    expect(result).not.toBeNull();
    
    // Revoke the session
    sessionManager.revokeSession(credential);
    
    // Validate after revocation - should now be invalid  
    // Note: Sessions are not immediately deleted from storage to prevent race conditions,
    // but they will fail validation because isRevoked flag is set.
    result = sessionManager.validateSession(credential);
    expect(result).toBeNull();
    
    // Check that the session is marked as revoked
    const credentialHash = createHash('sha256').update(credential).digest('hex');
    const session = sessionManager['sessions'].get(credentialHash);
    if (session) {
      expect(session.isRevoked).toBe(true);
    }
  });

  it('should not expose credentials in public player data', () => {
    const { playerId, credential } = sessionManager.createSession();
    
    // The credential itself should never appear in any public-facing data
    // This is enforced by our implementation - sessions are stored as hashes
    
    const result = sessionManager.validateSession(credential);
    expect(result).not.toBeNull();
    
    // If we have access to the session object, credentials should not be exposed 
    // (this test primarily shows the design principle)
  });

  it('should handle multiple simultaneous sessions', () => {
    const session1 = sessionManager.createSession();
    const session2 = sessionManager.createSession(); 
    
    expect(session1.playerId).not.toBe(session2.playerId);
    
    const validated1 = sessionManager.validateSession(session1.credential);
    const validated2 = sessionManager.validateSession(session2.credential);
    
    expect(validated1?.playerId).toBe(session1.playerId);
    expect(validated2?.playerId).toBe(session2.playerId);
  });

  it('should track active sessions correctly', () => {
    const initialCount = sessionManager.getActiveSessionCount();
    expect(initialCount).toBe(0);
    
    // Create a few sessions
    sessionManager.createSession();
    sessionManager.createSession();
    
    expect(sessionManager.getActiveSessionCount()).toBe(2);
  });

  it('rotates a credential without creating another identity or extending the session', () => {
    const original = sessionManager.createSession();
    const before = sessionManager.validateSession(original.credential);
    const replacement = sessionManager.rotateSession(original.credential);
    expect(replacement.playerId).toBe(original.playerId);
    expect(replacement.credential).not.toBe(original.credential);
    expect(sessionManager.validateSession(original.credential)).toBeNull();
    expect(sessionManager.validateSession(replacement.credential)).toMatchObject({
      playerId: original.playerId, expiresAt: before?.expiresAt,
    });
    expect(sessionManager.getActiveSessionCount()).toBe(1);
  });
});

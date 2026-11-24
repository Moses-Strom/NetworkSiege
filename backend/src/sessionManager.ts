import { randomUUID, randomBytes, createHash } from 'crypto';

// Define a custom error for session-related issues
export class SessionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SessionError';
  }
}

// Session interface for type safety
export interface Session {
  // Server-generated unique player ID 
  playerId: string;
  
  // Cryptographically secure session credential (stored as hash)
  credentialHash: string;
  
  // Session creation timestamp
  createdAt: Date;
  
  // Session expiration timestamp (24 hours from creation by default) 
  expiresAt: Date;
  
  // Revocation status - true if session has been revoked
  isRevoked: boolean;
}

// In-memory session store with interface for future SQLite persistence
export class SessionManager {
  private sessions: Map<string, Session> = new Map();
  
  constructor(private readonly approved = (_playerId: string) => true) {
    // Initialize with a clean state 
    this.sessions = new Map();
  }
  
  /**
   * Creates a new guest session with server-issued player ID and secure credential
   * @returns Object containing the player ID and raw session credential for client storage
   */
  createSession(): { playerId: string; credential: string } {
    // Generate unique, server-issued player ID using crypto.randomUUID()
    const playerId = randomUUID();
    
    // Generate cryptographically unpredictable session credential 
    const credentialBuffer = randomBytes(32); // 256 bits
    const credential = credentialBuffer.toString('hex');
    
    // Create hash of the credential for secure storage (SHA-256)
    const credentialHash = createHash('sha256').update(credential).digest('hex');
    
    // Set session expiration to 24 hours from creation
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    
    // Create and store the session 
    const session: Session = {
      playerId,
      credentialHash,
      createdAt: new Date(),
      expiresAt,
      isRevoked: false
    };
    
    this.sessions.set(credentialHash, session);
    
    return { 
      playerId, 
      credential 
    };
  }
  
  /**
   * Validates a session using the provided credential
   * @param credential - The session credential to validate
   * @returns Session data if valid, null if invalid/expired/revoked
   */
  validateSession(credential: string): Session | null {
    // Hash the credential to look it up
    const credentialHash = createHash('sha256').update(credential).digest('hex');
    // Check if credential exists in our store
    const session = this.sessions.get(credentialHash);
    
    // If no session found or it's already revoked, reject 
    if (!session || session.isRevoked || !this.approved(session.playerId)) {
      return null;
    }
    
    // Check if session has expired
    if (new Date() > session.expiresAt) {
      // Mark as revoked and remove from store to prevent reuse
      session.isRevoked = true;
      this.sessions.delete(credentialHash);
      return null;
    }
    
    // Session is valid 
    return session;
  }
  
  /**
   * Revokes a session immediately by marking it as revoked
   * @param credential - The session credential to revoke
   */
  revokeSession(credential: string): void {
    const credentialHash = createHash('sha256').update(credential).digest('hex');
    const session = this.sessions.get(credentialHash);
    if (session) {
      session.isRevoked = true;
      // Note: We don't delete immediately to prevent race conditions, 
      // but validation will reject revoked sessions
    }
  }
  
  /**
   * Removes expired sessions from the store
   */
  cleanupExpiredSessions(): void {
    const now = new Date();
    for (const [credential, session] of this.sessions.entries()) {
      if (now > session.expiresAt || session.isRevoked) {
        this.sessions.delete(credential);
      }
    }
  }
  
  /**
   * Gets the current number of active sessions
   */
  getActiveSessionCount(): number {
    return this.sessions.size;
  }

  /**
   * Clears all sessions from memory - primarily for testing purposes
   */
  clearAllSessions(): void {
    this.sessions.clear();
  }
  
  /**
   * Rotate a session credential to a new one. This invalidates the old credential.
   * @param oldCredential - The current session credential to be rotated
   * @returns Object containing the new player ID and raw session credential for client storage
   */
  rotateSession(oldCredential: string): { playerId: string; credential: string } {
    // First validate the existing credential
    const session = this.validateSession(oldCredential);
    if (!session) {
      throw new SessionError('Invalid or expired session cannot be rotated');
    }
    
    const playerId = session.playerId;
    
    // Revoke the old credential immediately (will be marked as revoked)
    this.revokeSession(oldCredential);
    
    // Create a new session for the same player
    const { playerId: newPlayerId, credential } = this.createSession();
    if (newPlayerId !== playerId) {
      throw new SessionError('New session does not match existing player ID');
    }
    
    return { playerId, credential };
  }
}

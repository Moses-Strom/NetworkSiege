import { randomUUID, randomBytes, createHash } from 'crypto';
import type { Persistence, StoredGrant } from './persistence';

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

export class SessionManager {
  private readonly sessions = new Map<string, Session>();
  private readonly players = new Map<string, Session>();
  
  constructor(private readonly approved = (_playerId: string) => true, private readonly storage?: Persistence) {
    for (const session of storage?.loadSessions() ?? []) this.remember(session);
  }

  private remember(session: Session) {
    this.sessions.set(session.credentialHash, session);
    this.players.set(session.playerId, session);
  }

  hasPlayer(playerId: string) {
    return this.players.has(playerId);
  }

  revokePlayer(playerId: string) {
    const session = this.players.get(playerId);
    if (!session || session.isRevoked) return;
    this.storage?.revoke(playerId);
    session.isRevoked = true;
  }

  validateGrantRecords(grants: ReadonlyMap<string, StoredGrant>) {
    if (grants.size !== this.players.size || [...this.players].some(([id, session]) =>
      (grants.get(id)?.inviteExpiresAt ?? 0) <= session.createdAt.getTime())) {
      throw new Error('Invalid or incomplete private session grants');
    }
  }
  
  /**
   * Creates a new guest session with server-issued player ID and secure credential
   * @returns Object containing the player ID and raw session credential for client storage
   */
  createSession(grant?: StoredGrant, now = Date.now()): { playerId: string; credential: string } {
    // Generate unique, server-issued player ID using crypto.randomUUID()
    const playerId = randomUUID();
    
    // Generate cryptographically unpredictable session credential 
    const credentialBuffer = randomBytes(32); // 256 bits
    const credential = credentialBuffer.toString('hex');
    
    // Create hash of the credential for secure storage (SHA-256)
    const credentialHash = createHash('sha256').update(credential).digest('hex');
    
    // Set session expiration to 24 hours from creation
    const expiresAt = new Date(now + 24 * 60 * 60 * 1000);
    
    // Create and store the session 
    const session: Session = {
      playerId,
      credentialHash,
      createdAt: new Date(now),
      expiresAt,
      isRevoked: false
    };
    
    this.storage?.createSession(session, grant);
    this.remember(session);
    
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
    if (Date.now() >= session.expiresAt.getTime()) {
      // Mark as revoked and remove from store to prevent reuse
      this.revokePlayer(session.playerId);
      if (!this.storage) this.sessions.delete(credentialHash);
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
    if (session) this.revokePlayer(session.playerId);
  }
  
  /**
   * Removes expired sessions from the store
   */
  cleanupExpiredSessions(): void {
    const now = new Date();
    for (const [credential, session] of this.sessions.entries()) {
      if (now >= session.expiresAt || session.isRevoked) {
        this.revokePlayer(session.playerId);
        this.sessions.delete(credential);
        if (!this.storage) this.players.delete(session.playerId);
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
    if (this.storage) throw new SessionError('Cannot clear durable sessions');
    this.sessions.clear();
    this.players.clear();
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
    
    const credential = randomBytes(32).toString('hex');
    const replacement = { ...session, credentialHash: createHash('sha256').update(credential).digest('hex') };
    this.storage?.rotate(replacement);
    this.sessions.delete(session.credentialHash);
    this.remember(replacement);
    return { playerId: session.playerId, credential };
  }
}

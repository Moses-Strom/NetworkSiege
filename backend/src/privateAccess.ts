import { createHash } from 'node:crypto';
import { closeSync, fsyncSync, lstatSync, openSync, readFileSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { Server, Socket } from 'socket.io';
import { z } from 'zod';
import { SessionManager } from './sessionManager';
import { inviteHash as token, Persistence, privateRoomId, StoredGrant } from './persistence';

const invitations = z.array(z.object({
  hash: token,
  roomId: privateRoomId,
  expiresAt: z.string().datetime(),
  host: z.boolean()
}).strict()).min(1).max(1000);

type Invite = z.infer<typeof invitations>[number];
type Credential = ReturnType<SessionManager['createSession']>;

export function readInvitations(file: string, origin: string) {
  const parsed = new URL(origin);
  if (parsed.origin !== origin || parsed.protocol !== 'https:') {
    throw new Error('Private access requires an HTTPS origin without a path');
  }
  const records = invitations.parse(JSON.parse(readFileSync(file, 'utf8')));
  if (new Set(records.map(({ hash }) => hash)).size !== records.length) throw new Error('Duplicate invitation hash');
  return records;
}

export class PrivateAccess {
  readonly origin: string;
  private readonly invites: Map<string, Invite>;
  private readonly grants: Map<string, StoredGrant>;
  private readonly consumed: Set<string>;

  constructor(private readonly file: string, origin: string, records: Invite[],
    private readonly sessions: SessionManager, storage?: Persistence) {
    this.origin = origin;
    this.invites = new Map(records.map((invite) => [invite.hash, invite]));
    this.grants = new Map(storage?.loadGrants());
    this.consumed = new Set([...this.grants.values()].map(({ hash }) => hash));
    if (storage) {
      sessions.validateGrantRecords(this.grants);
      for (const id of this.grants.keys()) this.approved(id);
    }
  }

  install(io: Server) {
    io.use((socket, next) => {
      const origin = socket.handshake.headers.origin;
      if (origin && origin !== this.origin) return next(new Error('Access denied for this origin'));
      const auth = socket.handshake.auth;
      const credential = token.safeParse(auth.credential);
      const session = credential.success ? this.sessions.validateSession(credential.data) : null;
      const granted = session && credential.success && this.grants.get(session.playerId)
        ? { credential: credential.data, playerId: session.playerId } : undefined;
      const redeemed = granted ?? this.redeem(auth.invitation);
      delete auth.invitation;
      delete auth.credential;
      if (!redeemed) return next(new Error('An approved invitation is required'));
      socket.data.privateCredential = redeemed;
      socket.data.issueCredential = !granted;

      socket.use(([event, payload], accept) => {
        if (!this.sessions.validateSession(redeemed.credential)) {
          socket.emit('error', { message: 'Invalid or expired session' });
          socket.disconnect(true);
          return;
        }
        if (event === 'create-session') return accept();
        const grant = this.grants.get(redeemed.playerId);
        if (!grant || payload?.credential !== redeemed.credential ||
            (event !== 'reconnectPlayer' && payload?.roomId !== grant.roomId)) {
          socket.emit('error', { message: 'Access denied for this room or session' });
          return;
        }
        return accept();
      });
      return next();
    });
  }

  session(socket: Socket) {
    if (!socket.data.issueCredential) return undefined;
    socket.data.issueCredential = false;
    const credential: Credential = socket.data.privateCredential;
    return credential;
  }

  describe(socket: Socket) {
    const grant = this.grants.get(socket.data.privateCredential?.playerId);
    if (grant) return { roomId: grant.roomId, host: grant.host };
    return undefined;
  }

  approved(playerId: string) {
    const grant = this.grants.get(playerId);
    if (!grant) return false;
    try {
      if (!this.revoked(grant.hash)) return true;
    } catch {
      // Deny access while the revocation directory cannot be read.
      return false;
    }
    this.sessions.revokePlayer(playerId);
    return false;
  }

  roomGranted(playerId: string, roomId: string) {
    return this.grants.get(playerId)?.roomId === roomId;
  }

  canCreateRoom(playerId: string, roomId: string) {
    const grant = this.grants.get(playerId);
    return grant?.host === true && grant.roomId === roomId;
  }

  private redeem(value: unknown) {
    const input = token.safeParse(value);
    if (!input.success) return undefined;
    const hash = createHash('sha256').update(input.data).digest('hex');
    const invite = this.invites.get(hash);
    if (!invite || this.consumed.has(hash) || Date.parse(invite.expiresAt) <= Date.now()) return undefined;
    try {
      if (this.revoked(hash)) return undefined;
      // Honor legacy markers. A crash after this point can burn an invite, but cannot issue it twice.
      const marker = openSync(this.file + '.' + hash + '.used', 'wx', 0o600);
      try { fsyncSync(marker); } finally { closeSync(marker); }
      if (process.platform !== 'win32') {
        const directory = openSync(dirname(this.file), 'r');
        try { fsyncSync(directory); } finally { closeSync(directory); }
      }
      if (this.revoked(hash)) return undefined;
    } catch { return undefined; }
    const now = Date.now();
    const grant = { roomId: invite.roomId, host: invite.host, hash, inviteExpiresAt: Date.parse(invite.expiresAt) };
    if (grant.inviteExpiresAt <= now) return undefined;
    const credential = this.sessions.createSession(grant, now);
    this.consumed.add(hash);
    this.grants.set(credential.playerId, grant);
    return credential;
  }

  private revoked(hash: string) {
    try {
      lstatSync(this.file + '.' + hash + '.revoked', { throwIfNoEntry: true });
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      // An inaccessible or removed manifest directory cannot establish absence.
      statSync(dirname(this.file));
      return false;
    }
  }
}

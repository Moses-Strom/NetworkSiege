import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync } from 'node:fs';
import { Server, Socket } from 'socket.io';
import { z } from 'zod';
import { SessionManager } from './sessionManager';

const token = z.string().regex(/^[0-9a-f]{64}$/);
const invitations = z.array(z.object({
  hash: token,
  roomId: z.string().regex(/^[a-z0-9-]{1,64}$/),
  expiresAt: z.string().datetime(),
  host: z.boolean()
}).strict()).min(1).max(1000);

type Invite = z.infer<typeof invitations>[number];
type Grant = Pick<Invite, 'roomId' | 'host'>;
type Credential = ReturnType<SessionManager['createSession']>;

export class PrivateAccess {
  readonly origin: string;
  private readonly invites: Map<string, Invite>;
  private readonly grants = new Map<string, Grant & { hash: string }>();

  constructor(private readonly file: string, origin: string, private readonly sessions: SessionManager) {
    const parsed = new URL(origin);
    if (parsed.origin !== origin || parsed.protocol !== 'https:') {
      throw new Error('Private access requires an HTTPS origin without a path');
    }
    this.origin = origin;
    const records = invitations.parse(JSON.parse(readFileSync(file, 'utf8')));
    if (new Set(records.map(({ hash }) => hash)).size !== records.length) throw new Error('Duplicate invitation hash');
    this.invites = new Map(records.map((invite) => [invite.hash, invite]));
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
    return !!grant && !this.revoked(grant.hash);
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
    if (!invite || this.revoked(hash) || Date.parse(invite.expiresAt) <= Date.now()) return undefined;
    // An exclusive marker in the invitation directory makes redemption single-use across restarts.
    try { closeSync(openSync(this.file + '.' + hash + '.used', 'wx', 0o600)); }
    catch { return undefined; }
    this.invites.delete(hash);
    const credential = this.sessions.createSession();
    this.grants.set(credential.playerId, { roomId: invite.roomId, host: invite.host, hash });
    return credential;
  }

  private revoked(hash: string) {
    return existsSync(this.file + '.' + hash + '.revoked');
  }
}

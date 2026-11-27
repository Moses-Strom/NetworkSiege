import express, { ErrorRequestHandler } from 'express';
import http from 'http';
import { Server, Socket } from 'socket.io';
import path from 'path';
import { z } from 'zod';
import { MatchConfigSchema, RoleSchema, SimulationActionSchema } from '../../shared';
import { clearAllMatchRooms, MatchManager, validatePlayerAuthorization } from './matchManager';
import { matchIdSchema } from './matchArchive';
import { SessionManager } from './sessionManager';
import { PrivateAccess, readInvitations } from './privateAccess';
import { historyCursor, inviteHash, Persistence, roomId as roomIdSchema } from './persistence';
import { recoverHandshake } from './recovery';
import { address, handshakeError, listen, logRequestFailure, RateLimitError, RequestError, RequestLimits, respondToError } from './requestSecurity';

const nonblank = z.string().refine((value) => value.trim().length > 0);
const roomRequest = z.object({ roomId: z.string().max(256).pipe(nonblank), credential: z.string().max(256).pipe(nonblank) });

const createRoomPayloadSchema = roomRequest.extend({
  credential: z.string().regex(/^[0-9a-f]{64}$/),
  config: MatchConfigSchema
});
const matchRequest = roomRequest.extend({ matchId: matchIdSchema.optional() });
const readyRequest = matchRequest.extend({ playerId: nonblank, isReady: z.boolean() });
const releaseSeatRequest = matchRequest.extend({ credential: inviteHash, targetId: z.string().uuid() }).strict();
const roleRequest = matchRequest.extend({ playerId: nonblank, role: RoleSchema });
const historyRequest = z.object({
  credential: z.string().regex(/^[0-9a-f]{64}$/), roomId: roomIdSchema.optional(),
}).strict();
const rematchRequest = historyRequest.extend({
  roomId: roomIdSchema, matchId: matchIdSchema,
  settings: z.object({
    difficulty: z.enum(['normal', 'hard', 'beginner', 'intermediate', 'advanced']),
    durationMinutes: z.number().int().min(1).max(1440),
    preparationSeconds: z.number().int().min(5).max(3600).optional(),
    seed: z.string().min(1).max(128),
  }).strict(),
});

const mode = process.env.SIEGE_MODE ?? 'development';
const host = process.env.SIEGE_HOST || '127.0.0.1';
const configuredInviteFile = process.env.SIEGE_INVITES_FILE;
const privateOrigin = process.env.SIEGE_PRIVATE_ORIGIN;
if (mode !== 'development' && mode !== 'lan' && mode !== 'private') {
  throw new Error('SIEGE_MODE must be development, lan, or private');
}
if (mode !== 'private' && (configuredInviteFile !== undefined || privateOrigin !== undefined)) {
  throw new Error('Invitation settings require SIEGE_MODE=private');
}
if (mode === 'development' && host !== '127.0.0.1' && host !== '::1') {
  throw new Error('Development mode requires a loopback bind address');
}

function privateDeployment() {
  if (mode !== 'private') return undefined;
  if (!configuredInviteFile || !privateOrigin) throw new Error('Private access requires an invite file and HTTPS origin');
  if (host !== '127.0.0.1') throw new Error('Private HTTPS proxy mode requires 127.0.0.1');
  const file = path.resolve(configuredInviteFile);
  return { file, origin: privateOrigin, invitations: readInvitations(file, privateOrigin) };
}

const privateSettings = privateDeployment();
const limits = new RequestLimits();
const serving = require.main === module;
const configuredDbPath = process.env.SIEGE_DB_PATH;
if (serving && configuredDbPath !== undefined && !configuredDbPath.trim()) {
  throw new Error('SIEGE_DB_PATH must point to a database file');
}
const dbFile = path.resolve(configuredDbPath ?? path.join(__dirname, '../../data/network-siege.sqlite'));
const storage = serving ? new Persistence(dbFile, JSON.stringify([mode, privateSettings?.file, privateSettings?.origin])) : undefined;

const app = express();
app.disable('x-powered-by');
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: privateSettings?.origin ?? '*', methods: ['GET', 'POST'] },
  maxHttpBufferSize: 64 * 1024,
  connectTimeout: 10_000,
});

let privateAccess: PrivateAccess | undefined;
let sessionManager: SessionManager;
let matchManager: MatchManager;
try {
  sessionManager = new SessionManager((id) => mode !== 'private' || privateAccess?.approved(id) === true, storage);
  if (privateSettings) {
    privateAccess = new PrivateAccess(privateSettings.file, privateSettings.origin, privateSettings.invitations,
      sessionManager, storage);
  }
  if (storage && !privateAccess && storage.loadGrants().length) throw new Error('Unexpected grants in a public database');
  io.use((socket, next) => {
    socket.use((_, accept) => {
      try { limits.take('packets', socket.id); }
      catch (error) { respondToError(socket, 'packet', error); return; }
      accept();
    });
    next();
  });
  privateAccess?.install(io, limits);
  if (!privateAccess) io.use((socket, next) => {
    const auth = socket.handshake.auth;
    try {
      if (auth.recovery === undefined) {
        const credential = inviteHash.safeParse(auth.credential);
        if (!credential.success || !sessionManager.validateSession(credential.data)) {
          limits.take('admission', address(socket));
        }
        return next();
      }
      limits.take('recovery', address(socket));
      const identity = recoverHandshake(sessionManager, auth);
      if (!identity) throw new RequestError('Recovery code was rejected');
      socket.data.recoveredIdentity = identity;
    } catch (error) {
      return next(handshakeError('admission', error));
    } finally {
      delete auth.recovery;
      delete auth.nonce;
    }
    return next();
  });
  matchManager = new MatchManager(io, sessionManager, Date.now, storage,
    (id, room) => mode !== 'private' || privateAccess?.roomGranted(id, room) === true, limits);
} catch (error) {
  if (!storage) throw error;
  storage.close();
  throw new Error(`Cannot recover Network Siege state at ${dbFile}: ${(error as Error).message}`);
}

const health = { message: 'Network Siege Backend is running', status: 'healthy' };
app.use((req, _res, next) => {
  try { limits.take('http', req.socket.remoteAddress ?? 'unknown'); }
  catch (error) { next(error); return; }
  next();
});
app.get('/', (req, res, next) => {
  res.vary('Accept');
  if (req.accepts(['json', 'html']) === 'html') {
    next();
    return;
  }
  res.json(health);
});
app.use(express.static(path.join(__dirname, '../../frontend/build')));
app.get('/', (_req, res) => res.json(health));
const httpError: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
  if (error instanceof RateLimitError) {
    res.set('Retry-After', String(error.retryAfter)).status(429).json({ code: 'rate_limited', message: error.message });
    return;
  }
  logRequestFailure('http');
  if (res.headersSent) { res.destroy(); return; }
  res.status(500).json({ code: 'internal_error', message: 'Could not process request' });
};
app.use(httpError);

function authenticate(socket: Socket, credential: string) {
  const session = sessionManager.validateSession(credential);
  if (session) return session;
  limits.take('auth', address(socket));
  throw new RequestError('Invalid or expired session');
}

const adminEvents = new Set(['release-inactive-seat', 'recover-private-host', 'start-match', 'prepare-rematch']);

function handleRoomAction<T extends { roomId: string; credential: string; playerId?: string }>(
  socket: Socket,
  event: string,
  schema: z.ZodType<T>,
  invalidPayload: string,
  membershipRequired: string,
  action: (data: T) => void
): void {
  listen(socket, event, (data) => {
    const payload = schema.safeParse(data);
    if (!payload.success) {
      socket.emit('error', { message: invalidPayload });
      return;
    }
    const { roomId, credential, playerId } = payload.data;
    const session = authenticate(socket, credential);
    const membership = validatePlayerAuthorization(session, roomId, playerId ?? session.playerId);
    if (!membership || !matchManager.isConnectedMember(socket, membership.room, membership.player)) {
      socket.emit('error', { message: membershipRequired });
      return;
    }
    if (event !== 'simulation-action') {
      limits.take(adminEvents.has(event) ? 'admin' : 'lobby', session.playerId);
    }
    action(payload.data);
  });
}

function handleHistory<T extends { credential: string; roomId?: string }>(socket: Socket, event: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>, read: (playerId: string, data: T, database: Persistence) => void) {
  listen(socket, event, (data) => {
    const payload = schema.safeParse(data);
    if (!payload.success) {
      socket.emit('error', { message: 'Invalid match history request' });
      return;
    }
    const session = authenticate(socket, payload.data.credential);
    const { roomId } = payload.data;
    if (!storage || (privateAccess && (!roomId || !privateAccess.roomGranted(session.playerId, roomId)))) {
      socket.emit('error', { message: 'Match history is unavailable' });
      return;
    }
    limits.take('archive', session.playerId);
    read(session.playerId, payload.data, storage);
  });
}

io.on('connection', (socket) => {
  if (privateAccess) socket.emit('private-access', privateAccess.describe(socket));
  if (socket.data.recoveredIdentity) {
    socket.emit('identity-recovered', socket.data.recoveredIdentity);
    delete socket.data.recoveredIdentity;
  }
  listen(socket, 'issue-recovery-code', (data) => {
    const request = z.object({ credential: inviteHash }).strict().safeParse(data);
    if (!request.success) {
      socket.emit('error', { message: 'Invalid recovery code request' });
      return;
    }
    const session = authenticate(socket, request.data.credential);
    limits.take('admin', session.playerId);
    socket.emit('recovery-code', { recovery: sessionManager.issueRecoveryCode(request.data.credential) });
  });
  listen(socket, 'create-session', () => {
    if (!privateAccess) limits.take('guest', address(socket));
    const session = privateAccess ? privateAccess.session(socket) : sessionManager.createSession();
    if (!session) throw new RequestError('Reconnect using your approved session');
    socket.emit('session-created', session);
  });

  listen(socket, 'create-room', (data) => {
    const payload = createRoomPayloadSchema.safeParse(data);
    if (!payload.success) {
      socket.emit('error', { message: 'Invalid room creation payload' });
      return;
    }

    const { roomId, config, credential } = payload.data;
    const session = authenticate(socket, credential);
    if (privateAccess) {
      if (config.ruleset === 'classic') throw new RequestError('Private testing uses the operational exercise');
      if (!privateAccess.canCreateRoom(session.playerId, roomId)) {
        throw new RequestError('Room creation is unavailable for this invitation');
      }
    }
    limits.take('room', session.playerId);
    matchManager.createRoom(roomId, config, session.playerId);
    socket.emit('room-created', { roomId });
  });

  handleRoomAction(socket, 'leave-room', roomRequest,
    'Invalid room leave payload', 'Authentication required to leave room',
    ({ roomId }) => matchManager.leaveRoom(socket, roomId));

  handleRoomAction(socket, 'release-inactive-seat', releaseSeatRequest,
    'Invalid seat release payload', 'Authentication required to release an inactive seat',
    ({ roomId, matchId, targetId }) => matchManager.releaseInactiveSeat(socket, roomId, matchId, targetId));

  handleRoomAction(socket, 'recover-private-host', historyRequest.extend({ roomId: roomIdSchema, matchId: matchIdSchema.optional() }),
    'Invalid host recovery payload', 'Authentication required to recover room ownership',
    ({ roomId, matchId }) => matchManager.recoverPrivateHost(socket, roomId, matchId,
      (id) => privateAccess?.canCreateRoom(id, roomId) === true));

  handleRoomAction(socket, 'start-match', matchRequest,
    'Invalid start match payload', 'Authentication required to start match',
    ({ roomId, matchId }) => matchManager.startMatch(socket, roomId, matchId));

  handleRoomAction(socket, 'prepare-rematch', rematchRequest,
    'Invalid rematch payload', 'Authentication required to set up a rematch',
    ({ roomId, matchId, settings }) => matchManager.prepareRematch(socket, roomId, matchId, settings));

  handleRoomAction(socket, 'set-ready', readyRequest,
    'Invalid set ready payload', 'Authentication required to set ready status',
    ({ roomId, playerId, isReady, matchId }) => matchManager.setPlayerReady(socket, roomId, playerId, isReady, matchId));

  handleRoomAction(socket, 'get-room-info', roomRequest,
    'Invalid room info payload', 'Authentication required to get room info',
    ({ roomId }) => matchManager.getMatchInfo(socket, roomId));

  handleRoomAction(socket, 'set-player-role', roleRequest,
    'Invalid set player role payload', 'Authentication required to set player role',
    ({ roomId, playerId, role, matchId }) => matchManager.setPlayerRole(socket, roomId, playerId, role, matchId));

  handleRoomAction(socket, 'simulation-action', SimulationActionSchema,
    'Invalid simulation action payload', 'Authentication required for simulation action',
    ({ roomId, action, matchId }) => matchManager.simulationAction(socket, roomId, action, matchId));

  handleHistory(socket, 'list-match-history', historyRequest.extend({ cursor: historyCursor.optional() }),
    (playerId, { roomId, cursor }, database) =>
      socket.emit('match-history', database.listHistory(playerId, roomId, cursor)));
  handleHistory(socket, 'get-historical-match', historyRequest.extend({ roomId: roomIdSchema, matchId: matchIdSchema }),
    (playerId, { matchId, roomId }, database) => {
      const match = database.readHistory(playerId, matchId, roomId);
      if (match) socket.emit('historical-match', match);
      else socket.emit('error', { message: 'Historical match is unavailable' });
    });
});

if (serving) {
  storage?.failOnWriteError(() => {
    // Abort before a failed update can be acknowledged or uncommitted state can be projected.
    logRequestFailure('database-write');
    process.exit(1);
  });
  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearAllMatchRooms();
    void io.close().then(() => storage?.close()).catch(() => {
      logRequestFailure('shutdown');
      process.exitCode = 1;
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  if (process.platform === 'win32') process.on('SIGBREAK', shutdown);
  const port = Number(process.env.PORT || 3001);
  server.listen(port, host, () => {
    const address = server.address();
    if (address && typeof address === 'object') {
      console.log('Network Siege backend server running at http://' + host + ':' + address.port);
    }
  });
}

export { app, server, io };

import express from 'express';
import http from 'http';
import { Server, Socket } from 'socket.io';
import path from 'path';
import { z } from 'zod';
import { MatchConfigSchema, RoleSchema, SimulationActionSchema } from '../../shared';
import { clearAllMatchRooms, MatchManager, validatePlayerAuthorization } from './matchManager';
import { matchIdSchema } from './matchArchive';
import { SessionManager } from './sessionManager';
import { PrivateAccess, readInvitations } from './privateAccess';
import { historyCursor, Persistence, roomId as roomIdSchema } from './persistence';

const nonblank = z.string().refine((value) => value.trim().length > 0);
const roomRequest = z.object({ roomId: z.string().max(256).pipe(nonblank), credential: nonblank });

const createRoomPayloadSchema = roomRequest.extend({
  credential: z.string().regex(/^[0-9a-f]{64}$/),
  config: MatchConfigSchema
});
const matchRequest = roomRequest.extend({ matchId: matchIdSchema.optional() });
const readyRequest = matchRequest.extend({ playerId: nonblank, isReady: z.boolean() });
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
const serving = require.main === module;
const configuredDbPath = process.env.SIEGE_DB_PATH;
if (serving && configuredDbPath !== undefined && !configuredDbPath.trim()) {
  throw new Error('SIEGE_DB_PATH must point to a database file');
}
const dbFile = path.resolve(configuredDbPath ?? path.join(__dirname, '../../data/network-siege.sqlite'));
const storage = serving ? new Persistence(dbFile, JSON.stringify([mode, privateSettings?.file, privateSettings?.origin])) : undefined;

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: privateSettings?.origin ?? '*', methods: ['GET', 'POST'] }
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
  privateAccess?.install(io);
  matchManager = new MatchManager(io, sessionManager, Date.now, storage,
    (id, room) => mode !== 'private' || privateAccess?.roomGranted(id, room) === true);
} catch (error) {
  if (!storage) throw error;
  storage.close();
  throw new Error(`Cannot recover Network Siege state at ${dbFile}: ${(error as Error).message}`);
}

const health = { message: 'Network Siege Backend is running', status: 'healthy' };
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

function emitError(socket: Socket, error: unknown): void {
  socket.emit('error', { message: error instanceof Error ? error.message : 'Could not process request' });
}

function handleRoomAction<T extends { roomId: string; credential: string; playerId?: string }>(
  socket: Socket,
  event: string,
  schema: z.ZodType<T>,
  invalidPayload: string,
  membershipRequired: string,
  action: (data: T) => void
): void {
  socket.on(event, (data: unknown): void => {
    const payload = schema.safeParse(data);
    if (!payload.success) {
      socket.emit('error', { message: invalidPayload });
      return;
    }
    const { roomId, credential, playerId } = payload.data;
    const session = sessionManager.validateSession(credential);
    if (!session) {
      socket.emit('error', { message: 'Invalid or expired session' });
      return;
    }
    const membership = validatePlayerAuthorization(session, roomId, playerId ?? session.playerId);
    if (!membership || !matchManager.isConnectedMember(socket, membership.room, membership.player)) {
      socket.emit('error', { message: membershipRequired });
      return;
    }
    try {
      action(payload.data);
    } catch (error) {
      emitError(socket, error);
    }
  });
}

function handleHistory<T extends { credential: string; roomId?: string }>(socket: Socket, event: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>, read: (playerId: string, data: T, database: Persistence) => void) {
  socket.on(event, (data: unknown): void => {
    const payload = schema.safeParse(data);
    if (!payload.success) {
      socket.emit('error', { message: 'Invalid match history request' });
      return;
    }
    const session = sessionManager.validateSession(payload.data.credential);
    if (!session) {
      socket.emit('error', { message: 'Invalid or expired session' });
      return;
    }
    const { roomId } = payload.data;
    if (!storage || (privateAccess && (!roomId || !privateAccess.roomGranted(session.playerId, roomId)))) {
      socket.emit('error', { message: 'Match history is unavailable' });
      return;
    }
    try {
      read(session.playerId, payload.data, storage);
    } catch (error) {
      console.error('Cannot read Network Siege match history: ' + (error as Error).message);
      socket.emit('error', { message: 'Match history is unavailable' });
    }
  });
}

io.on('connection', (socket) => {
  if (privateAccess) socket.emit('private-access', privateAccess.describe(socket));
  socket.on('create-session', () => {
    try {
      const session = mode === 'private' ? privateAccess?.session(socket) : sessionManager.createSession();
      if (!session) throw new Error('Reconnect using your approved session');
      socket.emit('session-created', session);
    } catch (error) {
      emitError(socket, error);
    }
  });

  socket.on('create-room', (data: unknown) => {
    const payload = createRoomPayloadSchema.safeParse(data);
    if (!payload.success) {
      socket.emit('error', { message: 'Invalid room creation payload' });
      return;
    }

    const { roomId, config, credential } = payload.data;
    const session = sessionManager.validateSession(credential);
    if (!session) {
      socket.emit('error', { message: 'Invalid or expired session' });
      return;
    }

    try {
      if (mode === 'private') {
        if (config.ruleset === 'classic') throw new Error('Private testing uses the operational exercise');
        if (!privateAccess?.canCreateRoom(session.playerId, roomId)) {
          throw new Error('Room creation is unavailable for this invitation');
        }
      }
      matchManager.createRoom(roomId, config, session.playerId);
      socket.emit('room-created', { roomId });
    } catch (error) {
      emitError(socket, error);
    }
  });

  handleRoomAction(socket, 'leave-room', roomRequest,
    'Invalid room leave payload', 'Authentication required to leave room',
    ({ roomId }) => matchManager.leaveRoom(socket, roomId));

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
  storage?.failOnWriteError((error) => {
    // Abort before a failed update can be acknowledged or uncommitted state can be projected.
    console.error(`Network Siege database write failed at ${dbFile}: ${(error as Error).message}`);
    process.exit(1);
  });
  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearAllMatchRooms();
    void io.close().then(() => storage?.close()).catch((error: Error) => {
      console.error('Network Siege shutdown failed: ' + error.message);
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

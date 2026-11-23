import express from 'express';
import http from 'http';
import { Server, Socket } from 'socket.io';
import path from 'path';
import { z } from 'zod';
import { MatchConfigSchema, RoleSchema } from '../../shared';
import { MatchManager, validatePlayerAuthorization } from './matchManager';
import { SessionManager } from './sessionManager';

const nonblank = z.string().refine((value) => value.trim().length > 0);
const roomRequest = z.object({ roomId: nonblank, credential: nonblank });

const createRoomPayloadSchema = roomRequest.extend({
  credential: z.string().regex(/^[0-9a-f]{64}$/),
  config: MatchConfigSchema
});
const readyRequest = roomRequest.extend({ playerId: nonblank, isReady: z.boolean() });
const roleRequest = roomRequest.extend({ playerId: nonblank, role: RoleSchema });

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

const sessionManager = new SessionManager();
const matchManager = new MatchManager(io, sessionManager);

app.use(express.static(path.join(__dirname, '../../frontend/build')));

app.get('/', (req, res) => {
  res.json({ message: 'Network Siege Backend is running', status: 'healthy' });
});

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
  socket.on(event, (data: unknown) => {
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

io.on('connection', (socket) => {
  socket.on('create-session', () => {
    try {
      socket.emit('session-created', sessionManager.createSession());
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
      matchManager.createRoom(roomId, config, session.playerId);
      socket.emit('room-created', { roomId });
    } catch (error) {
      emitError(socket, error);
    }
  });

  handleRoomAction(socket, 'leave-room', roomRequest,
    'Invalid room leave payload', 'Authentication required to leave room',
    ({ roomId }) => matchManager.leaveRoom(socket, roomId));

  handleRoomAction(socket, 'start-match', roomRequest,
    'Invalid start match payload', 'Authentication required to start match',
    ({ roomId }) => matchManager.startMatch(socket, roomId));

  handleRoomAction(socket, 'set-ready', readyRequest,
    'Invalid set ready payload', 'Authentication required to set ready status',
    ({ roomId, playerId, isReady }) => matchManager.setPlayerReady(socket, roomId, playerId, isReady));

  handleRoomAction(socket, 'get-room-info', roomRequest,
    'Invalid room info payload', 'Authentication required to get room info',
    ({ roomId }) => matchManager.getMatchInfo(socket, roomId));

  handleRoomAction(socket, 'set-player-role', roleRequest,
    'Invalid set player role payload', 'Authentication required to set player role',
    ({ roomId, playerId, role }) => matchManager.setPlayerRole(socket, roomId, playerId, role));
});

if (require.main === module) {
  const port = Number(process.env.PORT || 3001);
  const host = '127.0.0.1';
  server.listen(port, host, () => {
    const address = server.address();
    if (address && typeof address === 'object') {
      console.log('Network Siege backend server running at http://' + host + ':' + address.port);
    }
  });
}

export { app, server, io };

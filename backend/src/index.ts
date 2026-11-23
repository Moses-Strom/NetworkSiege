import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import path from 'path';
import { z } from 'zod';
import { MatchConfigSchema } from '../../shared';

// Import match manager and session manager
import { MatchManager } from './matchManager';
import { SessionManager } from './sessionManager';
import { validatePlayerAuthorization, checkActionAuthorization } from './matchManager';

const createRoomPayloadSchema = z.object({
  roomId: z.string().refine((roomId) => roomId.trim().length > 0),
  credential: z.string().regex(/^[0-9a-f]{64}$/),
  config: MatchConfigSchema
});

const leaveRoomPayloadSchema = z.object({
  roomId: z.string().refine((roomId) => roomId.trim().length > 0),
  credential: z.string().refine((credential) => credential.trim().length > 0)
});

const startMatchPayloadSchema = z.object({
  roomId: z.string().refine((roomId) => roomId.trim().length > 0),
  credential: z.string().refine((credential) => credential.trim().length > 0)
});

const setReadyPayloadSchema = z.object({
  roomId: z.string().refine((roomId) => roomId.trim().length > 0),
  playerId: z.string().refine((playerId) => playerId.trim().length > 0),
  isReady: z.boolean(),
  credential: z.string().refine((credential) => credential.trim().length > 0)
});

const setPlayerRolePayloadSchema = z.object({
  roomId: z.string().refine((roomId) => roomId.trim().length > 0),
  playerId: z.string().refine((playerId) => playerId.trim().length > 0),
  role: z.enum(['red', 'blue']),
  credential: z.string().refine((credential) => credential.trim().length > 0)
});

const getRoomInfoPayloadSchema = z.object({
  roomId: z.string().refine((roomId) => roomId.trim().length > 0),
  credential: z.string().refine((credential) => credential.trim().length > 0)
});

// Create Express app and HTTP server
const app = express();
const server = http.createServer(app);

// Configure Socket.IO
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

// Initialize match manager and session manager
const sessionManager = new SessionManager();
const matchManager = new MatchManager(io, sessionManager);

// Serve static files from frontend build (we'll add this later)
app.use(express.static(path.join(__dirname, '../../frontend/build')));

// Basic route for testing
app.get('/', (req, res) => {
  res.json({ 
    message: 'Network Siege Backend is running',
    status: 'healthy'
  });
});

// Socket.IO connection handling
io.on('connection', (socket) => {
  console.log('A user connected:', socket.id);
  
  // Handle session creation for guest players
  socket.on('create-session', () => {
    try {
      const { playerId, credential } = sessionManager.createSession();
      socket.emit('session-created', { playerId, credential });
    } catch (error: any) {
      socket.emit('error', { message: error.message });
    }
  });

  // Handle room creation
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
      socket.emit('error', { message: error instanceof Error ? error.message : 'Could not create room' });
    }
  });

  // Handle leaving a room
  socket.on('leave-room', (data: unknown) => {
    const payload = leaveRoomPayloadSchema.safeParse(data);
    if (!payload.success) {
      socket.emit('error', { message: 'Invalid room leave payload' });
      return;
    }

    const { roomId, credential } = payload.data;
    const session = sessionManager.validateSession(credential);
    if (!session) {
      socket.emit('error', { message: 'Invalid or expired session' });
      return;
    }

    const room = matchManager.getMatchRoom(roomId);
    if (!room?.players.has(session.playerId)) {
      socket.emit('error', { message: 'Authentication required to leave room' });
      return;
    }

    matchManager.leaveRoom(socket, roomId);
  });

  // Handle starting a match
  socket.on('start-match', (data: unknown) => {
    const payload = startMatchPayloadSchema.safeParse(data);
    if (!payload.success) {
      socket.emit('error', { message: 'Invalid start match payload' });
      return;
    }

    const { roomId, credential } = payload.data;
    try {
      // Validate session first
      const session = sessionManager.validateSession(credential);
      if (!session) {
        socket.emit('error', { message: 'Invalid or expired session' });
        return;
      }
      
      const authResult = validatePlayerAuthorization(credential, roomId, session.playerId, sessionManager);
      if (!authResult || !authResult.isValid) {
        socket.emit('error', { message: 'Authentication required to start match' });
        return;
      }
      
      // Check that player is authorized to perform this action
      const room = authResult.room!;
      const player = authResult.player!;
      if (!checkActionAuthorization(room, player, 'startMatch', ['red', 'blue'])) {
        socket.emit('error', { message: 'You are not authorized to start the match' });
        return;
      }
      
      matchManager.startMatch(socket, roomId);
    } catch (error: any) {
      socket.emit('error', { message: error.message });
    }
  });

  // Handle setting player ready status
  socket.on('set-ready', (data: unknown) => {
    const payload = setReadyPayloadSchema.safeParse(data);
    if (!payload.success) {
      socket.emit('error', { message: 'Invalid set ready payload' });
      return;
    }

    const { roomId, playerId, isReady, credential } = payload.data;
    try {
      // Validate session first
      const session = sessionManager.validateSession(credential);
      if (!session) {
        socket.emit('error', { message: 'Invalid or expired session' });
        return;
      }
      
      const authResult = validatePlayerAuthorization(credential, roomId, playerId, sessionManager);
      if (!authResult || !authResult.isValid) {
        socket.emit('error', { message: 'Authentication required to set ready status' });
        return;
      }
      
      matchManager.setPlayerReady(socket, roomId, playerId, isReady);
    } catch (error: any) {
      socket.emit('error', { message: error.message });
    }
  });

  // Handle getting room info
  socket.on('get-room-info', (data: unknown) => {
    const payload = getRoomInfoPayloadSchema.safeParse(data);
    if (!payload.success) {
      socket.emit('error', { message: 'Invalid room info payload' });
      return;
    }

    const { roomId, credential } = payload.data;
    try {
      // Validate session first
      const session = sessionManager.validateSession(credential);
      if (!session) {
        socket.emit('error', { message: 'Invalid or expired session' });
        return;
      }
      
      const authResult = validatePlayerAuthorization(credential, roomId, session.playerId, sessionManager);
      if (!authResult || !authResult.isValid) {
        socket.emit('error', { message: 'Authentication required to get room info' });
        return;
      }
      
      matchManager.getMatchInfo(socket, roomId);
    } catch (error: any) {
      socket.emit('error', { message: error.message });
    }
  });

  // Handle setting player role
  socket.on('set-player-role', (data: unknown) => {
    const payload = setPlayerRolePayloadSchema.safeParse(data);
    if (!payload.success) {
      socket.emit('error', { message: 'Invalid set player role payload' });
      return;
    }

    const { roomId, playerId, role, credential } = payload.data;
    try {
      // Validate session first
      const session = sessionManager.validateSession(credential);
      if (!session) {
        socket.emit('error', { message: 'Invalid or expired session' });
        return;
      }
      
      const authResult = validatePlayerAuthorization(credential, roomId, playerId, sessionManager);
      if (!authResult || !authResult.isValid) {
        socket.emit('error', { message: 'Authentication required to set player role' });
        return;
      }
      
      // Check that player is authorized to perform this action
      const room = authResult.room!;
      const player = authResult.player!;
      if (!checkActionAuthorization(room, player, 'setPlayerRole', ['red', 'blue'])) {
        socket.emit('error', { message: 'You are not authorized to set player roles' });
        return;
      }
      
      matchManager.setPlayerRole(socket, roomId, session.playerId, role);
    } catch (error: any) {
      socket.emit('error', { message: error.message });
    }
  });

  // Handle disconnecting
  socket.on('disconnect', () => {
    console.log('User disconnected:', socket.id);
  });
});

if (require.main === module) {
  const port = Number(process.env.PORT || 3001);
  const host = '127.0.0.1';
  server.listen(port, host, () => {
    const address = server.address();
    if (address && typeof address === 'object') {
      console.log(`Network Siege backend server running at http://${host}:${address.port}`);
    }
  });
}

export { app, server, io };

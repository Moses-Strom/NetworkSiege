import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import path from 'path';

// Import match manager and session manager
import { MatchManager } from './matchManager';
import { SessionManager } from './sessionManager';
import { validatePlayerAuthorization, checkActionAuthorization } from './matchManager';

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
  socket.on('create-room', (data: { roomId: string, config: any }) => {
    try {
      matchManager.createRoom(data.roomId, data.config);
      socket.emit('room-created', { roomId: data.roomId });
    } catch (error: any) {
      socket.emit('error', { message: error.message });
    }
  });

  // Handle joining a room with session validation
  socket.on('join-room', (data: { roomId: string, credential: string, playerName: string }) => {
    // Validate the session before allowing player to join
    if (!sessionManager) {
      socket.emit('error', { message: 'Authentication system not initialized' });
      return;
    }
    
    const session = sessionManager.validateSession(data.credential);
    if (!session) {
      socket.emit('error', { message: 'Invalid or expired session' });
      return;
    }
    
    matchManager.joinRoom(socket, data.roomId, session.playerId, data.playerName);
  });

  // Handle leaving a room
  socket.on('leave-room', (data: { roomId: string, credential: string }) => {
    try {
      // Validate session first
      const session = sessionManager.validateSession(data.credential);
      if (!session) {
        socket.emit('error', { message: 'Invalid or expired session' });
        return;
      }
      
      const authResult = validatePlayerAuthorization(data.credential, data.roomId, session.playerId, sessionManager);
      if (!authResult || !authResult.isValid) {
        socket.emit('error', { message: 'Authentication required to leave room' });
        return;
      }
      
      matchManager.leaveRoom(socket, data.roomId);
    } catch (error: any) {
      socket.emit('error', { message: error.message });
    }
  });

  // Handle starting a match
  socket.on('start-match', (data: { roomId: string, credential: string }) => {
    try {
      // Validate session first
      const session = sessionManager.validateSession(data.credential);
      if (!session) {
        socket.emit('error', { message: 'Invalid or expired session' });
        return;
      }
      
      const authResult = validatePlayerAuthorization(data.credential, data.roomId, session.playerId, sessionManager);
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
      
      matchManager.startMatch(socket, data.roomId);
    } catch (error: any) {
      socket.emit('error', { message: error.message });
    }
  });

  // Handle setting player ready status
  socket.on('set-ready', (data: { roomId: string, playerId: string, isReady: boolean, credential: string }) => {
    try {
      // Validate session first
      const session = sessionManager.validateSession(data.credential);
      if (!session) {
        socket.emit('error', { message: 'Invalid or expired session' });
        return;
      }
      
      const authResult = validatePlayerAuthorization(data.credential, data.roomId, session.playerId, sessionManager);
      if (!authResult || !authResult.isValid) {
        socket.emit('error', { message: 'Authentication required to set ready status' });
        return;
      }
      
      matchManager.setPlayerReady(socket, data.roomId, data.playerId, data.isReady);
    } catch (error: any) {
      socket.emit('error', { message: error.message });
    }
  });

  // Handle getting room info
  socket.on('get-room-info', (data: { roomId: string, credential: string }) => {
    try {
      // Validate session first
      const session = sessionManager.validateSession(data.credential);
      if (!session) {
        socket.emit('error', { message: 'Invalid or expired session' });
        return;
      }
      
      const authResult = validatePlayerAuthorization(data.credential, data.roomId, session.playerId, sessionManager);
      if (!authResult || !authResult.isValid) {
        socket.emit('error', { message: 'Authentication required to get room info' });
        return;
      }
      
      matchManager.getMatchInfo(socket, data.roomId);
    } catch (error: any) {
      socket.emit('error', { message: error.message });
    }
  });

  // Handle setting player role
  socket.on('set-player-role', (data: { roomId: string, playerId: string, role: 'red' | 'blue', credential: string }) => {
    try {
      // Validate session first
      const session = sessionManager.validateSession(data.credential);
      if (!session) {
        socket.emit('error', { message: 'Invalid or expired session' });
        return;
      }
      
      const authResult = validatePlayerAuthorization(data.credential, data.roomId, session.playerId, sessionManager);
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
      
      matchManager.setPlayerRole(socket, data.roomId, data.playerId, data.role);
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
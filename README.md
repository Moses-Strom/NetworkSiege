# Network Siege

A browser-based red-team vs blue-team cybersecurity simulation game.

## Project Structure

```
.
├── backend/           # Node.js/TypeScript server with Socket.IO
├── frontend/          # React + TypeScript frontend
├── shared/            # Shared schemas and types between client and server
└── docs/              # Documentation files
```

## Backend Setup

The backend is built using:
- Node.js with Express for HTTP handling
- Socket.IO for real-time communication 
- TypeScript for type safety
- Zod for runtime validation of messages and data

### Key Features Implemented (Milestone 1 Task 1A):
1. Basic server structure with Express and Socket.IO
2. Shared schema definitions using Zod for types and validation
3. Project configuration files (package.json, tsconfig.json)
4. Initial test setup with Jest

## Frontend Setup

The frontend is a React application that will:
- Connect to the multiplayer backend 
- Display network map and device information
- Show security event feeds
- Handle user interactions for gameplay

## Getting Started

### Prerequisites
- Node.js >= 26.0.0

### Backend Development
```bash
cd backend
npm install
npm run dev
```

The server will start on port 3001.

### Frontend Development
```bash
cd frontend
npm install
npm start
```

## Project Status

This is the beginning of Milestone 1 implementation. The multiplayer foundation has been established with:
- Server architecture and basic Socket.IO setup 
- Shared schemas for players, matches, devices, events, actions
- Basic validation using Zod

### Security Implementation (Task 1C-C Recovery)

The authorization system has been successfully recovered. All tests pass including those related to role-based access control:
- Red player + red-only action = ALLOW
- Blue player + blue-only action = ALLOW
- Red player + blue-only action = DENY
- Blue player + red-only action = DENY
- Spectator + red-only action = DENY
- Spectator + blue-only action = DENY
- Player without a role + team-specific action = DENY
- Unauthorized players cannot modify game state

The recovery ensures that:
1. Players are authorized using their trusted server-side roles, not client-supplied roles
2. Role separation is enforced correctly for all scenarios
3. All existing authentication and authorization protections remain intact

### Current Development Progress

- Session authentication system fully functional with secure credential handling
- Match management system operational 
- Player reconnection support is planned for Task 1C-C1

## Known Limitations

- Session credentials are stored in memory (in production, implement SQLite persistence)
- Reconnection functionality has not yet been implemented

## Next Planned Development Tasks

1. **Task 1C-C1: Secure Player Reconnection**
   - Allow authenticated players who temporarily disconnect to reconnect to their existing multiplayer match 
   - Preserve server-issued player identity, team assignment, and match membership
   - Prevent duplicate player records during reconnection
   - Enforce team capacity restrictions on reconnection
   - Prevent unauthorized access to other matches
   - Rejoin correct Socket.IO room after successful authorization
   - Restore access to current match state

2. **Task 1C-C2: Session Management Enhancements**
   - Implement credential rotation
   - Add SQLite persistence for sessions
   - Enhanced session cleanup and expiration handling

3. **Task 1C-D: Match State Synchronization**
   - Improve game state synchronization across players
   - Implement proper event replay for reconnecting players

## Architecture Overview

The application follows a client-server architecture with:
- A secure backend using Node.js and Socket.IO for real-time communication
- Shared TypeScript types between frontend and backend
- Session-based authentication using cryptographic credentials
- Match management system to coordinate multiplayer games

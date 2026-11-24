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

## Getting Started

Use Node.js 26 or later. From the repository root, install dependencies, build the lobby, and start the local server.

```bash
npm --prefix shared ci
npm --prefix backend ci
npm --prefix frontend ci
npm --prefix frontend run build
npm --prefix backend run build
npm --prefix backend start
```

Open the [local lobby](http://127.0.0.1:3001). Create a room and use its code to join from a separate browser profile or private window. After every player selects a role and both teams have connected, ready members, the owner can start Preparation.

For development, run `npm --prefix backend run dev` and `npm --prefix frontend start` in separate terminals. The React development server connects to `http://127.0.0.1:3001` by default. Set `REACT_APP_BACKEND_URL` before starting or building the frontend to use another backend URL.

## Project Status

The lobby uses server-issued guest identities and authoritative room snapshots. Refreshing the page restores a valid guest's room, role, and readiness. The server stores sessions and rooms in memory, so restarting it clears them. The match currently reaches Preparation. See [TASKS.md](TASKS.md) for implementation status and remaining milestones.

## Architecture Overview

The application follows a client-server architecture with:
- A secure backend using Node.js and Socket.IO for real-time communication
- Shared TypeScript types between frontend and backend
- Session-based authentication using cryptographic credentials
- Match management system to coordinate multiplayer games

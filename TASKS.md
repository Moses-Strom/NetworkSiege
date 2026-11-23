# Implementation tasks

The multiplayer lobby backend milestone was verified on 22 November 2026. Unchecked items cover the browser lobby and subsequent milestones. See [development direction](docs/DEVELOPMENT_DIRECTION.md) for ordering and [GAME_DESIGN.md](docs/GAME_DESIGN.md) for detailed gameplay requirements.

## Verified existing pieces

- [x] Express/Socket.IO server construction, a basic HTTP route, and explicit loopback startup exist (backend/src/index.ts).
- [x] Guest credential creation, hash storage, validation, expiry, and revocation exist (backend/src/sessionManager.ts); rotation is broken.
- [x] Authenticated room creation, ownership, and a lobby member lifecycle exist (backend/src/matchManager.ts).
- [x] Shared domain schemas and lobby snapshot types exist (shared/src/types.ts). Lobby handlers consume the role and configuration schemas.
- [x] React scaffold and local map/device/event prototypes exist (frontend/src/App.tsx and components); the active App.js is the starter screen.
- [x] Backend and shared builds and the backend no-emit check passed. The complete backend suite passed 205 tests across 13 suites, including real Socket.IO clients and direct HTTP startup.

## Runnable foundation and protocol

- [x] Verify explicit backend startup, importing without a listener, and direct HTTP startup on the configured port.
- [ ] Repair the frontend build and select the React lobby entry. The current build fails with TS7016 because React declarations are missing. The existing prototype also passes incomplete or null device data to EnhancedDevicePanel.
- [x] Route `join-room` and `joinRoom` through the same handler. Real clients verify lobby restrictions and rejection of nonexistent rooms.
- [x] Validate join, reconnect, creation, leave, room reads, role changes, readiness, and start payloads. Tests cover malformed input and unchanged state on rejection.
- [x] Authenticate room creation. Real Socket.IO tests verify that only a valid session can create a room, authentication failures preserve room and socket state, and ownership stays with the authenticated creator when another player joins first.
- [x] Centralize lobby authorization using validated sessions, current socket membership, and stored player records. Tests reject forged action targets and verify exact red/blue team authorization for stored roles.

## Authoritative state and early browser lobby

- [x] Store typed room records with the validated match configuration. Real Socket.IO tests verify that simultaneous rooms retain their own settings, including both team capacity limits, and that public room info and reconnect replies omit the configuration.
- [x] Store typed server-owned player records with validated display names or a guest fallback. A player enters the lobby unassigned.
- [x] Allow players to choose red, blue, or spectator in the lobby and enforce the room's configured limits. The roster is bounded by total seats, with a seat reserved for the creator until they join.
- [x] Allow assigned team members to ready and unready. Changing roles clears readiness. Only the owner can start, and start requires at least one player on each team plus a connected and ready roster of team players. Unassigned players must choose a role and spectators are exempt from readiness.
- [x] Share the canonical Lobby → Preparation → Attack → Ended phase names and enter Preparation on a successful start.
- [ ] Drive Preparation → Attack → Ended with authoritative timing and gameplay outcomes.
- [x] Publish the shared `room-snapshot` to authorized members after join, reconnect, assignment, readiness, start, leave, and disconnect. The snapshot includes the roster, owner, phase, and public settings. The existing `get-room-info` and `reconnectPlayer` replies retain their shapes and also deliver a snapshot. `room-left` acknowledges an explicit leave.
- [ ] Add browser session/socket lifecycle and minimal lobby UI for joining, team selection, readying, and starting. Consume `room-snapshot` as the source of roster and phase state, then verify with two browser sessions. **Next milestone.**
- [x] Verify synchronized snapshots and isolation with real clients in two concurrent rooms, including different team limits and exclusion of unauthorized sockets from broadcasts (`backend/src/lobby.test.ts`).

## Identity, reconnection, and persistence

- [x] Enforce one joined match per player with explicit leave before switching.
- [x] Remove membership on leave, transfer ownership to the longest-standing remaining member when the owner leaves, and close the room when its last member leaves.
- [x] Track disconnects and let an authenticated reconnect replace the socket while preserving role and readiness.
- [x] Exercise actual disconnect/reconnect, stale-room avoidance after leaving, duplicate sockets, revoked/expired credentials, and restored role/readiness with real Socket.IO clients.
- [ ] Repair credential rotation while preserving identity; current method revokes the old token then creates a different player and throws.
- [ ] Implement role-filtered gameplay views and spectator permissions before publishing private simulation state. The lobby shares only public roster and settings data with authorized room members.
- [ ] Add private-room invite enforcement before exposing the lobby beyond local development.
- [ ] Add session/room cleanup and SQLite persistence/restart recovery after the live multiplayer flow works.

## Simulation and gameplay — not implemented

- [ ] Build the bounded virtual network/OS MVP described in GAME_DESIGN.md.
- [ ] Add stateful objectives, verified path exhaustion/reassignment, and server-owned timing.
- [ ] Add detection, incident response, required-service availability, and scoring.
- [ ] Add replay/debrief, seeded scenarios, and difficulty behavior.

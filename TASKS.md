# Implementation tasks

Status audited against source on 22 November 2026. Checked items are narrowly implemented artifacts; unchecked items include partial work. The multiplayer milestone is not complete. See [development direction](docs/DEVELOPMENT_DIRECTION.md) for ordering and [GAME_DESIGN.md](docs/GAME_DESIGN.md) for detailed gameplay requirements.

## Verified existing pieces

- [x] Express/Socket.IO server construction and basic HTTP route exist (backend/src/index.ts); listening is disabled.
- [x] Guest credential creation, hash storage, validation, expiry, and revocation exist (backend/src/sessionManager.ts); rotation is broken.
- [x] Basic room creation, ID membership, owner assignment, and direct room-info replies exist (backend/src/matchManager.ts); lifecycle is incomplete.
- [x] Shared Zod domain schemas exist (shared/src/types.ts); handlers do not consume them.
- [x] React scaffold and local map/device/event prototypes exist (frontend/src/App.tsx and components); the active App.js is the starter screen.
- [x] Backend no-emit type check and 35 tests across 4 suites passed in the review; real-client integration is not established.

## Runnable foundation and protocol

- [ ] Restore explicit backend startup and test import-without-listen plus direct HTTP startup. **Next task.**
- [ ] Activate the intended frontend entry and reconcile App.tsx device data with EnhancedDevicePanel's contract.
- [ ] Consolidate join-room/joinRoom behavior; test lobby restriction and nonexistent rooms through actual handlers.
- [ ] Validate join/reconnect payloads, then remaining socket requests; malformed input must not crash or mutate state.
- [ ] Authenticate room creation after Socket.IO input validation. Require a valid session before creating a room and derive the creator identity from the server-validated session. Reject missing, invalid, expired, or revoked credentials without changing room or socket state. Add regression tests with real Socket.IO clients for valid creation, credential rejection with unchanged state, and resistance to forged creator identity.
- [ ] Centralize authorization with trusted player records and exact red/blue/spectator tests; reject forged action targets.

## Authoritative state and early browser lobby

- [ ] Store typed player and room records. Retain player names and the validated match configuration in server-owned room state, and verify that each room retains its own settings, including both team capacity limits.
- [ ] Implement team assignment and enforce the red and blue capacity limits from the stored room configuration. Verify that an assignment within capacity succeeds and an assignment to a full team is rejected without changing team membership. setPlayerRole is a stub and its handler currently denies the action.
- [ ] Implement readiness and start prerequisites; setPlayerReady is a stub.
- [ ] Align runtime/shared phases with Lobby → Preparation → Attack → Ended; current start only assigns active.
- [ ] Add canonical room snapshots and broadcasts after mutations; currently only direct replies exist.
- [ ] Add browser session/socket lifecycle and minimal lobby UI for joining, team selection, readying, and starting.
- [ ] Verify two real clients and two isolated rooms; existing index.test.ts checks only an import.

## Identity, reconnection, and persistence

- [ ] Enforce one active match per player with explicit leave before switching.
- [ ] Remove membership on leave; define ownership transfer and empty-room cleanup.
- [ ] Track disconnects and implement verified reconnect replacing the old socket.
- [ ] Test actual disconnect/reconnect, stale-room avoidance, duplicate sockets, revoked/expired credentials, and preserved role/state. Existing reconnect tests call a private method with mocks; basic separate-room coverage already exists.
- [ ] Repair credential rotation while preserving identity; current method revokes the old token then creates a different player and throws.
- [ ] Implement spectator permissions and role-filtered state; prevent cross-role/room data leakage.
- [ ] Add session/room cleanup and SQLite persistence/restart recovery after the live multiplayer flow works.

## Simulation and gameplay — not implemented

- [ ] Build the bounded virtual network/OS MVP described in GAME_DESIGN.md.
- [ ] Add stateful objectives, verified path exhaustion/reassignment, and server-owned timing.
- [ ] Add detection, incident response, required-service availability, and scoring.
- [ ] Add replay/debrief, seeded scenarios, and difficulty behavior.

Historical claims of completed lobby UI, full action authorization, match flow, spectators, synchronization, and secure reconnection were removed because the source contains stubs or missing flows. Backend test success is retained as a limited verification result, not a feature-completion claim.

# Implementation tasks

The multiplayer lobby backend was verified on 22 November 2026 and the React lobby on 23 November 2026. See [development direction](docs/DEVELOPMENT_DIRECTION.md) for ordering and [GAME_DESIGN.md](docs/GAME_DESIGN.md) for detailed gameplay requirements.

Alpha 0.2 extends the Small Business Portal exercise. The [README](README.md#alpha-02--small-business-portal) documents its terminal, phase timing, and scoring.

## Verified existing pieces

- [x] Express/Socket.IO server construction, a basic HTTP route, and explicit loopback startup exist (backend/src/index.ts).
- [x] Guest credential creation, hash storage, validation, expiry, revocation, and identity-preserving rotation exist (backend/src/sessionManager.ts).
- [x] Authenticated room creation, ownership, and a lobby member lifecycle exist (backend/src/matchManager.ts).
- [x] Shared domain schemas and lobby snapshot types exist (shared/src/types.ts). Lobby handlers consume the role and configuration schemas.
- [x] React uses the TypeScript lobby entry at frontend/src/App.tsx. The local map, device, and event prototypes remain in frontend/src/components.
- [x] Frontend, backend, and shared builds passed, as did the frontend and backend no-emit checks. The frontend passed three lobby tests, including rejection of a connected room member's credential. The complete backend suite passed 205 tests across 13 suites, including real Socket.IO clients and direct HTTP startup.

## Runnable foundation and protocol

- [x] Verify explicit backend startup, importing without a listener, and direct HTTP startup on the configured port.
- [x] Repair the frontend build and select the React lobby entry. React declarations and the compatible TypeScript toolchain are recorded in the frontend lockfile. The starter App.js was removed.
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
- [x] Drive Preparation → Attack → Ended with server-owned deadlines and freeze gameplay at the result. Controlled-clock tests cover boundary ordering and actions at the deadline.
- [x] Publish the shared `room-snapshot` to authorized members after join, reconnect, assignment, readiness, start, leave, and disconnect. The snapshot includes the roster, owner, phase, and public settings. The existing `get-room-info` and `reconnectPlayer` replies retain their shapes and also deliver a snapshot. `room-left` acknowledges an explicit leave.
- [x] Add browser guest sessions and a lobby for creating, joining, team selection, readying, starting, and leaving. The UI consumes `room-snapshot` as the source of roster, settings, and phase. Automated headless Chrome checks against the production build and real backend verified distinct guests, role capacities, synchronized readiness, owner start, concurrent room isolation, refresh and reconnect, stale socket replacement, invalid credential recovery, and a narrow viewport.
- [x] Verify synchronized snapshots and isolation with real clients in two concurrent rooms, including different team limits and exclusion of unauthorized sockets from broadcasts (`backend/src/lobby.test.ts`).

## Identity, reconnection, and persistence

- [x] Enforce one joined match per player with explicit leave before switching.
- [x] Remove membership on leave, transfer ownership to the longest-standing remaining member when the owner leaves, and close the room when its last member leaves.
- [x] Track disconnects and let an authenticated reconnect replace the socket while preserving role and readiness.
- [x] Exercise actual disconnect/reconnect, stale-room avoidance after leaving, duplicate sockets, revoked/expired credentials, and restored role/readiness with real Socket.IO clients.
- [x] Rotate credentials while preserving identity and the original expiration. Restart tests reject the old credential and accept the replacement until the deadline.
- [x] Publish role-filtered gameplay views through authenticated room sockets. Real client tests cover isolated concurrent rooms, spectator read-only access, payload verification, replacement sockets, and reconnection with the current gameplay state.
- [x] Require expiring, single-use invitations in private HTTPS mode. Real Socket.IO and browser checks cover room scope, host-only creation, reconnect, invitation reuse, socket replacement, and revoked access.
- [ ] Define retention and administrative cleanup for expired identities and rooms whose players never return.

## Alpha 0.1 baseline

- [x] Implement the bounded virtual Linux and network alpha with three hosts, accounts, file permissions, a stateful CLI, local and central journals, service dependencies, and virtual reachability policy. Domain tests cover the filesystem, supported commands, and virtual DNS and HTTP failure behavior.
- [x] Implement three deterministic exercise incidents with server-checked prerequisites, response windows, telemetry, and Blue recovery through the virtual terminal.
- [x] Score attack-phase uptime, recovered incidents, and completed objectives. Show the final scores, service availability, objective outcomes, and retained timeline in the debrief.
- [x] Provide an interactive React workspace with device selection, terminal history, service status, monitoring, reconnect, and debrief. Normal-mode Blue receives operational guidance and a generic incident alert. Hard-mode Blue receives ordinary telemetry.
- [x] Verify the production alpha in four separate headless Chrome browser contexts across two simultaneous rooms. The run covered timed phases, terminal DNS and journal queries, a portal interruption and recovery, gameplay reload, stale-session replacement, denied wrong-role and cross-room actions, the final debrief, and a 390-pixel viewport.
- [x] Pass all 216 backend tests and five React tests. Build and type-check shared, backend, and frontend. The backend startup test confirms that a browser navigation loads the built frontend while the default health request still returns JSON.

## Alpha 0.2 operational exercise

- [x] Provide a dark, responsive workspace with separate navigation, per-console keyboard history and completion, local clear and cancel-draft controls, and restored server-owned remote context.
- [x] Match discovery to role, player knowledge, virtual segment policy, UFW rule order, process state, and service dependencies. Allow authorized virtual SSH and Linux audits with staged config validation, account locks, permissions, and Blue console recovery.
- [x] Verify multiple paths to the portal objectives, limited seeded address and cron variation, and access-objective reassignment after both attempted routes remain blocked through the review interval. Keep the original match deadline and defensive changes.
- [x] Distinguish local journals, forwarded events, sensor alerts, and service health. Verify that blocked or disabled collection leaves local evidence and skips missed entries.
- [x] Measure required service availability during Attack, score sustained Red objectives and verified route exhaustion, and show outcomes in the final debrief.
- [x] Keep loopback as the default, support explicit host and port configuration, and serve the frontend and Socket.IO from the same origin. Document [Windows LAN setup](README.md#windows-trusted-lan-testing) and [Tailscale Serve deployment](README.md#invite-only-private-testing-over-tailscale-serve).
- [x] Pass 228 backend tests and six frontend tests. Build and type-check shared, backend, and frontend. The backend suite includes real Socket.IO tests for private access, stale replacement sockets, remote-context reconnection, and room isolation.
- [x] Verify the production build with Red and Blue Chrome sessions at 1280 and 390 pixels plus a separate lobby. The test covered hidden topology, discovery, virtual SSH, a dependency outage, investigation, recovery, firewall denial, and the debrief. A separate browser run verified invite-only access and WebSocket upgrades over local HTTPS.
- [ ] Verify deployment from a second LAN device and through Tailscale Serve on a configured private tailnet.
- [ ] Add wider scenario variation and extend verified exhaustion beyond the remote-access objective.
- [ ] Add full replay and long-term event history beyond the existing retained timeline.

## Alpha 0.3 operational batch

- [x] Use virtual resolver settings and ordered transport-specific firewall rules for DNS queries, discovery, firewall telemetry, and the required DNS availability check.
- [x] Add virtual listener inspection and permission-checked group ownership changes.
- [x] Add deterministic Beginner, Intermediate, and Advanced profiles for Small Business Portal. Verify seed reproduction, coverage variation, Advanced segmentation, and different starting access conditions.
- [x] Validate and apply staged forwarding settings and show per-host forwarding status to authorized Blue players. Verify local evidence, separate collector and feed health, and collection recovery without backfill.
- [x] Exercise role filtering and isolation with real Socket.IO clients. Verify the production browser workflow at 1280 and 390 pixels, including seeded room setup, monitoring, and reload.
- [ ] Extend the networking model with multi-interface address selection, editable routes, and additional service dependencies.
- [ ] Add a second business environment and broader objective progression. The three profiles use the existing Small Business Portal objectives.
- [ ] Extend competition history and team coordination after Alpha 0.4A.

## Alpha 0.4A durable match recovery

- [x] Persist validated sessions, grants, ordered rosters, and versioned simulation snapshots with SQLite. Check database identity, integrity, and deployment settings before serving.
- [x] Recover multiple rooms across forced backend process exits with real Socket.IO clients. Cover preparation, attack, completed debriefs, deadlines elapsed during downtime, original roles and readiness, forwarding, firewall rules, virtual SSH, retained events, and score idempotence.
- [x] Verify expiration and revocation on restart, legacy invitation markers, and atomic SQLite recovery when invitation redemption is interrupted before commit.
- [x] Verify browser reconnection without refresh using two separate Chrome sessions at 1280 and 390 pixels. Both regained their original identities and roles. Red recovered its SSH context and Blue recovered its forwarding state.
- [x] Document deployment binding, durability, backup and recovery, and known limits. See [persistence operations and recovery](docs/PERSISTENCE.md).

## Alpha 0.4B competition depth

- [x] Score required-service reachability at deterministic Attack checkpoints, apply time-weighted self-disruption penalties, and issue once-per-objective awards. Domain tests distinguish a blocked running service from a reachable service and compare clock advances in one step versus many steps.
- [x] Restore score history, note state, and final results across forced process exits. Load version 1 simulations under their original scoring policy. The new simulation snapshot format uses the existing SQLite tables.
- [x] Show role-filtered live score history and a completed-match debrief with score and uptime charts, timeline filters, and event collection status. The debrief uses the retained journal and score samples.
- [x] Persist author, time, and optional device on team notes. Real Socket.IO tests cover teammate delivery, opposing-team and cross-room isolation, size validation, retry deduplication, process restoration, and post-match write rejection.
- [x] Verify the production build in three isolated headless Chrome sessions at desktop and 390-pixel mobile widths. Exercise virtual discovery, Blue preparation, note delivery, the objective response window, and restored scoring and debrief across two backend restarts.
- [ ] Expand objectives and seeded balance coverage beyond the existing Small Business Portal routes.
- [x] Add an authorized completed-match archive and allow another round in the same room without overwriting earlier results.
- [ ] Improve discovery-based service observations and inventory visualization.
- [ ] Extend event retention and build a faithful replay engine.

## Alpha 0.4C match archive and rematch lifecycle

- [x] Commit the final room checkpoint, immutable historical result, and participant index atomically in SQLite. Verify migration of retained Alpha 0.4A and 0.4B snapshots, crash rollback, restart completion without duplication, archive checksum diagnostics, and history after room deletion.
- [x] Enforce historical participation, room scope in private mode, and original-team note visibility. Verify unknown and cross-room requests, departed participant access, session expiry, invitation revocation, same-time cursor pagination, and the 200-event retention gap with real Socket.IO clients.
- [x] Let the current owner open a rematch lobby with validated settings. Verify readiness reset, fresh match IDs and service state, stale request rejection, ownership transfer, restart between rounds, and unchanged earlier results.
- [x] Verify the production Match History and rematch workflow with Chrome at 1280 and 390 pixels. Complete two rounds in the same room, open history while the second match runs, inspect historical charts, event filters, and note visibility, restart the backend, and reopen both archives from the existing sessions.
- [x] Pass 258 backend tests and 11 frontend tests. Build and type-check shared, backend, and frontend.
- [ ] Define archive retention, durable identity recovery, and handling of expired players' seats.

# Implementation tasks

## Competition v10 dependency security

- [x] Update the backend Socket.IO transport and migrate shared and backend validation to Zod 4.6.7. Full and production lockfile audits for both packages report zero findings.
- [x] Replace the affected CRA build and test toolchain with Vite and Vitest. The frontend audit dropped from 36 findings to three entries under the Node Socket.IO client transport.
- [x] Pass all 24 frontend tests and production Chrome smoke tests for Portal Beginner, Enterprise Intermediate and E-commerce Advanced at 390, 820, 1280 and 1920 pixels.
- [x] Pass all 43 SQLite persistence and real-client cases in isolation with Jest open-handle diagnostics. The suite finished in about 217 seconds. The private E-commerce recovery test took 5.825 seconds across three backend launches.
- [x] Pass 396 backend tests across 28 suites, including two additional schema compatibility tests. Pass shared, backend and frontend builds, no-emit TypeScript checks and the Git whitespace check.
- [x] Verify the 62-file release inventory and digests. Install the shared and backend production locks in a fresh Windows extraction, then verify the HTTP health response, HTML, all five built assets and two authenticated WebSocket players joining the same room.
- [ ] Adopt a supported Engine.IO client release that resolves patched `ws`. Recheck the browser bundle and rerun the Node client integration suite.
- [ ] Verify Debian SSH-tunneled operation, private two-device HTTPS and WebSocket behavior, and the operator restore drill before widening deployment. [Dependency review and deployment decisions](docs/BETA_RC3_SECURITY.md#dependency-review-for-competition-v10)

## Alpha 0.14B Competition v10

- [x] Reproduce the v9 outage incentive in Portal, Enterprise and E-commerce. Check v10 Red and Blue adjudication across all nine scenario and difficulty combinations, including Red completion before later containment.
- [x] Verify that an inactive service can still be inspected from an authorized restricted session. Verify tested service, directory, legitimate traffic and service permission interruptions, credential revocation versus explicit disconnect, recovery, and contested deadlines.
- [x] Restore a saved v9 round through SQLite, confirm its historical verdict, and start a v10 rematch with the old archive intact.
- [x] Verify production Red and Blue debriefs in independent Chrome contexts for Portal Beginner, Enterprise Intermediate and E-commerce Advanced at 390, 820, 1280 and 1920 pixels.
- [x] Verify three concurrent E-commerce rooms and 12 real clients through SQLite restart and one rematch per room. The run completed six archives, reconnected all 12 clients, and reported zero rejected requests or timeouts.
- [x] Verify the 62-file runtime archive and import the extracted backend with the existing runtime dependencies.
- [x] Pass 394 backend tests across 28 suites and 24 frontend tests across two suites. Build shared, backend and the production frontend. Pass all three no-emit TypeScript checks and the Git whitespace check.
- [ ] Run the nine human matches, record fixed-seed incentive comparisons, and assess the strict Attack availability condition, workflow clarity, and Advanced completion. [Playtest guide](docs/BETA_RC2_VALIDATION.md#human-playtesting)

## Alpha 0.14 gameplay and Beta readiness

- [x] Reproduce and record the Competition v9 uptime incentive with a healthy and an interrupted Portal workflow in `backend/src/simulation/identityReview.test.ts`.
- [x] Verify virtual nano preserves pending text and makes the editor read-only when its console is unavailable. Frontend tests cover drafts and discard. Backend integration verifies stale and foreign editor handles.
- [x] Correct the runtime archive allowlist and verify the extracted server serves HTML and assets and admits two real clients to the same loopback room.
- [x] Pass 382 backend and 24 frontend tests, shared/backend/frontend builds and TypeScript checks. Pass the three-scenario production Chrome smoke at four viewport widths.
- [x] Complete the four-room E-commerce restart and rematch load run. All 16 clients reconnect and eight archives complete without rejected requests or timeouts.
- [x] Repeat the original three-room benchmark on its own. All 12 clients reconnect, six archives complete, and terminal and Monitoring p95 remain close to the prior baseline.
- [ ] Run and debrief human playtests across all nine combinations. Compare healthy prevention, workflow interruption, and post-completion containment on fixed seeds.
- [ ] Perform target-host private access, backup restoration, and physical keyboard, clipboard, and touch checks. Record current results in the [Alpha 0.14 assessment](docs/BETA_1_0.md#alpha-014-readiness-assessment).

Use the [playtest protocol](docs/BETA_RC2_VALIDATION.md#human-playtesting) to record player decisions and distinguish outcomes from proposed rule changes.

## Alpha 0.13B advanced investigation

- [x] Verify virtual DNS and HTTP metadata, matching checkout references, scoped Red capture, policy denial patterns, forwarding outages and retention migration. Coverage lives in `backend/src/simulation/traffic.test.ts` and `backend/src/simulation/identityReview.test.ts`.
- [x] Verify Blue Monitoring filters and explicit nano draft recovery. React tests cover confirmation and revision conflicts. Virtual filesystem tests cover same-tick replacement. Real Socket.IO tests cover authorized reopening after process restart.
- [x] Run the production Chrome smoke in isolated Red and Blue contexts for Small Business Portal on Beginner, Corporate Enterprise on Intermediate and E-commerce Infrastructure on Advanced. The smoke checks draft recovery after page reload, capture visibility, Monitoring references, session transitions, archived replay and rematch at 390, 820, 1280 and 1920 pixels.
- [x] Run sustained local Socket.IO coverage with 12 clients in three concurrent E-commerce rooms. The harness exercises background activity, captures, monitoring, maintenance, nano saves, SQLite restart, reconnection, archives and rematches.
- [x] Pass 381 backend tests across 28 suites and 23 frontend tests across two suites. Shared, backend and frontend builds and no-emit TypeScript checks passed. Git whitespace checks passed.
- [ ] Add HTTPS/TLS coverage if a scenario gains a simulated HTTPS listener.
- [ ] Measure longer sessions on the target deployment and run human playtests across scenarios and difficulties.

The local load run used `node backend/scripts/team-operations-load.cjs --matches=3 --perTeam=2 --seconds=135 --interval=850 --rematches=1`. It ran for 241.30 seconds with 135.72 seconds of primary workload, 2,442 terminal commands, 132 captures, 42 nano saves, and six completed archives. All 12 clients reconnected in 62.97 ms after the restarted backend reached its listening state in 353.15 ms. The run reported zero rejections, connection failures or timeouts. Peak backend RSS was 185.77 MiB. The SQLite file grew from 1,175,552 bytes at the first sample to 2,043,904 bytes after archiving.

| Local latency | p50 | p95 |
| --- | ---: | ---: |
| Terminal round trip | 64.98 ms | 125.02 ms |
| Blue projection requested via room info | 93.48 ms | 125.07 ms |
| SQLite room checkpoint | 6.38 ms | 9.45 ms |

The workload used the traffic build before the final filesystem revision fix. A separate process-restart test verifies that fix with SQLite and real Socket.IO clients.

## Alpha 0.13 investigation and editing

- [x] Verify dispatcher-derived `help ALL` pagination, case variants, permissions and package families. Domain tests cover all nine scenario and difficulty combinations. The real-client staged objectives test covers workstation, Blue administration and restricted remote contexts.
- [x] Verify retained capture filtering, Red private evidence, Blue sensor health, and the collected-refusal pattern in `backend/src/simulation/traffic.test.ts`. Real clients match collected SSH authentication references to journal entries and restore the retained records after a backend restart.
- [x] Verify virtual nano authorization, stale writes, SSH reload and SQLite restoration with real clients. Domain tests verify that validated checkout edits change E-commerce order acceptance. Frontend tests verify editor shortcuts and discard confirmation.
- [x] Verify isolated production Red and Blue browser contexts for Small Business Portal on Beginner, Corporate Enterprise on Intermediate, and E-commerce Infrastructure on Advanced. The smoke covers `help ALL`, capture, private evidence, Monitoring, nano save and discard, page reload, debrief and rematch. Layout checks use 390, 820, 1280 and 1920 pixels.
- [x] Recover same-tab Blue base-console drafts after reopening an authorized writable file. See the Alpha 0.13B verification above.
- [x] Add DNS and HTTP metadata and extend correlation to checkout and service recovery. HTTPS/TLS depends on future virtual listener support.
- [x] Extend scenario-specific baselines and bound configurable retention. See the Alpha 0.13B load check above.

## Alpha 0.12 staged objectives

- [x] Verify session continuity and workflow verification in all three scenarios with real Socket.IO clients, including route switching, interruption, restart and rematch. The staged-round test also verifies single credit and immutable archives.
- [x] Verify production projection, evidence, debrief and role isolation in independent Chrome contexts. Run Small Business Portal on Beginner, Corporate Enterprise on Intermediate and E-commerce Infrastructure on Advanced. Check workspace widths of 390, 820, 1280 and 1920 pixels.
- [x] Verify saved Competition v8 outcomes and archive readability, both workflow seed variants, deadline expiration, complete defense with healthy services, and identical terminal command access across difficulties.
- [x] Pass 370 backend tests across 28 suites and 20 frontend tests. Build and type-check shared, backend and frontend and pass the Git whitespace check.
- [ ] Run the [human playtest matrix](docs/OPERATIONAL_SCENARIO.md#human-playtest-plan) and record timing, confusion and balance data.
- [ ] Expand business workflow objectives with independent game-record actions and evidence-based recovery reporting.

## Alpha 0.11B identity progression

- [x] Extend virtual filesystem and SSH authorization to use service identities, supplementary groups, and scoped synthetic trust.
- [x] Verify restricted handover admission, participant-private discovery, saved checkpoints, permission containment, and Competition v8 wins in all three scenarios at every difficulty in `identityReview.test.ts`.
- [x] Verify simulated certificate expiration and independent E-commerce database and inventory authorization in the same domain suite.
- [x] Exercise all three handovers with real Socket.IO clients in `persistence.test.ts`. Verify proactive hardening, service authorization failure and recovery, routing denial, trust revocation and continuity, explicit disconnect, collector visibility, room isolation, restart, archives, and rematch reset.
- [x] Exercise all three handovers in isolated production Chrome Red and Blue contexts. Verify the alternate review document after restricting the original, trust revocation with session continuity, explicit disconnect, monitoring, debrief, and rematch. Check widths of 390, 820, 1280, and 1920 pixels.
- [x] Pass 359 backend tests in 28 suites and all 20 frontend tests. Build and type-check shared, backend, and frontend and pass Git whitespace checks.
- [ ] Measure handover usage, containment, and service recovery with human teams before changing Competition v8 balance.

## Alpha 0.11 managed SSH checkpoint

- [x] Verify synthetic key account binding and safe file modes, certificate issuer and principal decisions, revocation, and simulated expiry and account lock in the SSH domain tests.
- [x] Verify room-scoped Blue SSH administration, local and forwarded authentication evidence, SQLite restart recovery, Competition v8 archives, and fresh trust state on rematch with real Socket.IO clients in all three normal scenarios.
- [x] Verify managed SSH revocation, existing-session continuity and rejected new login in separate production Chrome contexts in all three normal scenarios. The same runs cover existing review containment, debrief, rematch lobby, and workspace widths from 390 to 1920 pixels.
- [x] Pass 351 backend tests across 27 suites and 20 frontend tests. Build and type-check shared, backend, and frontend and pass the Git whitespace check.
- [ ] Expand the shared model with service identities, supplementary group membership, and resource permissions.
- [ ] Expand scenario-specific review objectives, permission-scoped observations, and identity and recovery metrics. Measure Competition v8 outcomes before changing balance.

## Alpha 0.10 virtual traffic and learning

- [x] Add categorized terminal help, manuals, search, syntax hints, and server-projected command names for autocomplete.
- [x] Run 344 backend tests and 20 frontend tests. Build and type-check shared, backend, and frontend.
- [x] Verify deterministic activity, difficulty guidance, virtual capture permissions and interface filtering, sensor and collector outages, and E-commerce dependency failure and recovery.
- [x] Verify captures, SQLite restart recovery, room isolation, Competition v8 archives, and rematch cleanup with real Socket.IO clients.
- [x] Exercise Red and Blue workflows in separate production Chrome contexts in all three normal scenarios. Check Monitoring and Network at 390, 820, 1280, and 1920 pixels.
- [x] Run three concurrent E-commerce rooms with 12 WebSocket clients for 120.88 seconds. Restore all clients after a backend restart and verify three archives with 153 flows, including 24 forwarded observations. The backend peaked at 174.04 MiB RSS. SQLite measured 831,488 bytes before restart and 1,372,160 bytes after archiving. The workload included 936 terminal commands and 912 collaboration changes, with zero rejections or timeouts.
- [ ] Measure deployment-scale SQLite retention and capacity over longer concurrent sessions.
- [ ] Evaluate richer passive Red observations and additional anomaly types with human playtests. [Scenario behavior](docs/OPERATIONAL_SCENARIO.md#alpha-010-traffic-and-guidance)

## Alpha 0.9B Integrated Red Team gameplay

- [x] Enable shared stateful access by default in normal Portal, Enterprise and E-commerce rooms. Retain earlier versioned scenarios and Kernel Maintenance.
- [x] Verify both opportunities per scenario, proactive policy hardening, scoped access, collector filtering, trust revocation, restart, rematch, and Competition v8 archives with domain and real Socket.IO tests.
- [x] Verify production Chrome playthroughs in all three normal scenarios, including archived debrief, replay, and layout checks at 390, 820, 1280 and 1920 pixels.
- [ ] Run human balance and discovery playtests, compare round metrics across seeds, and evaluate additional review objectives. [Integrated review objectives](docs/OPERATIONAL_SCENARIO.md#integrated-review-objectives)

## Alpha 0.9 Stateful Access

- [x] Add a versioned Small Business Portal profile with per-player observations, two fictional grant routes, restricted virtual sessions, Blue countermeasures, forwarding-aware evidence, and a state-based objective. [Scenario rules](docs/OPERATIONAL_SCENARIO.md#stateful-access-profile)
- [x] Verify real Socket.IO reconnect, process restart, containment, a Competition v7 archive, and a clean rematch. Exercise Red discovery and access, Blue monitoring and revocation, and historical debrief in the production Chrome workspace.
- [ ] Playtest route discovery, response windows, scoring, and difficulty balance with human teams under the integrated rules.

## Beta 1.0 release verification

- [ ] Validate the deployed build from two physical devices on a trusted LAN and over private HTTPS using the [operator checklist](docs/PERSISTENCE.md#two-device-private-access-checklist).
- [ ] Record human Red and Blue playtests across all scenarios and difficulties, including fairness, objective clarity, and terminal usability.
- [x] Verify 10- and 30-minute loopback load with 12 clients, SQLite restart recovery, and two rematches per room in the longer run.
- [ ] Measure sustained capacity and repeated reconnect churn on the intended private deployment.
- [ ] Finish keyboard, clipboard, touch, and additional-browser coverage using the [RC2 usability checklist](docs/BETA_RC2_VALIDATION.md#keyboard-clipboard-and-touchscreen-checklist).
- [ ] Run the [private backup operator drill](docs/PERSISTENCE.md#private-restore-acceptance-drill) with current invitation markers.
- [x] Verify RC3 request budgets and sanitized error handling with HTTP and real Socket.IO tests, including reconnect and recovery retries. [Request limits and verification](docs/BETA_RC3_SECURITY.md#request-limits)
- [x] Verify the local SQLite restore drill preserves consumed and revoked invites, retired credentials, recovery restrictions, and archive authorization with current markers.
- [x] Assemble and inspect the local RC3 runtime archive for local data, credentials, and test artifacts. Repeat the inspection for any rebuilt archive. [Release package procedure](docs/BETA_RC3_SECURITY.md#build-and-inspect-the-runtime-package)

The [release gates](docs/BETA_1_0.md#release-gates) track current results and outstanding checks. Older milestones below describe the evidence recorded at those checkpoints.

The multiplayer lobby backend was verified on 22 November 2026 and the React lobby on 23 November 2026. See [development direction](docs/DEVELOPMENT_DIRECTION.md) for ordering and [GAME_DESIGN.md](docs/GAME_DESIGN.md) for detailed gameplay requirements.

Alpha 0.2 extends the Small Business Portal exercise. The [development archive](docs/archive/README_DEVELOPMENT_HISTORY.md#alpha-02--small-business-portal) documents its terminal, phase timing, and scoring.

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
- [x] Keep loopback as the default, support explicit host and port configuration, and serve the frontend and Socket.IO from the same origin. Document [Windows LAN setup](docs/PRIVATE_DEPLOYMENT.md#windows-trusted-lan-testing) and [Tailscale Serve deployment](docs/PRIVATE_DEPLOYMENT.md#invite-only-private-testing-over-tailscale-serve).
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
- [x] Verify multi-interface address selection and editable routes in the Small Business Portal Alpha 0.5 checkpoint.
- [x] Add Corporate Enterprise dependencies for DNS, directory authentication, management SSH, and journal collection.
- [x] Add a second business environment with dedicated service, account, and change-control exercises. Small Business Portal retains its existing objectives.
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
- [x] Improve discovery-based service observations and inventory visualization with a selectable, zoomable topology and timestamped server observations.
- [ ] Extend event retention and build a faithful replay engine.

## Alpha 0.4C match archive and rematch lifecycle

- [x] Commit the final room checkpoint, immutable historical result, and participant index atomically in SQLite. Verify migration of retained Alpha 0.4A and 0.4B snapshots, crash rollback, restart completion without duplication, archive checksum diagnostics, and history after room deletion.
- [x] Enforce historical participation, room scope in private mode, and original-team note visibility. Verify unknown and cross-room requests, departed participant access, session expiry, invitation revocation, same-time cursor pagination, and the 200-event retention gap with real Socket.IO clients.
- [x] Let the current owner open a rematch lobby with validated settings. Verify readiness reset, fresh match IDs and service state, stale request rejection, ownership transfer, restart between rounds, and unchanged earlier results.
- [x] Verify the production Match History and rematch workflow with Chrome at 1280 and 390 pixels. Complete two rounds in the same room, open history while the second match runs, inspect historical charts, event filters, and note visibility, restart the backend, and reopen both archives from the existing sessions.
- [x] Pass 258 backend tests and 11 frontend tests. Build and type-check shared, backend, and frontend.
- [x] Add guest recovery with one stored code hash, private-grant revocation checks, and preservation of historical participant access.
- [x] Let owners release expired or revoked non-owner lobby seats and provide same-room private standby host succession.
- [x] Add offline archive inventory, verified backup, and confirmed retention with a dry run.
- [x] Verify SQLite schema 3 recovery, revoked-grant rejection, private host succession, protected lobby seats, existing archive migration, and offline retention with real Socket.IO clients and temporary backend processes.
- [x] Compare two authorized archives by final score, scoring version, objective outcomes, and required-service uptime.
- [x] Filter Blue's authorized event stream by device, source, severity, category, and date/time.
- [x] Verify two Small Business Portal rounds in separate headless Edge contexts at 1280, 820, and 390 pixels, including guest recovery, stale connection replacement, Monitoring, historical debrief, rematch, and archive comparison.
- [ ] Define a lifecycle for abandoned rooms and identities that will never return.

## Operations workspace and guidance

- [x] Add responsive workspace navigation, an inline terminal, and a compact guest recovery action. React tests cover keyboard shortcuts, independent console drafts, role-scoped device selection, and guest recovery.
- [x] Project per-player ICMP, HTTP, and service exposure observations. Real Socket.IO clients verify discovery, console authorization, and restoration of observations and console contexts after backend restart.
- [x] Add bounded, permission-checked virtual file and journal pipelines into grep. Domain tests cover explicit files, quoted patterns, case folding, empty results, and rejected pipeline stages.
- [x] Persist Beginner and Intermediate guidance in the room checkpoint. Tests verify successful observations, filtered journal evidence, Advanced visibility, shared Blue recovery verification, and a fresh checklist after rematch.
- [x] Exercise the production workspace in separate headless Chrome contexts at 1280, 820, and 390 pixels. Verify guest recovery, graph zoom and pan, opposing-team discovery, keyboard shortcuts, and reconnect after a backend restart with multiple active console contexts.

## Beta 1.0 implementation checklist

| Milestone | Current state | Next work |
| --- | --- | --- |
| 1. Identity and multiplayer lifecycle | Guest recovery, inactive seat release, private standby hosts, and offline archive maintenance implemented | Define abandoned-room and durable identity retention policy |
| 2. Enterprise simulation | Three operational environments. Corporate Enterprise models directory dependencies and E-commerce models routed order and notification workflows | Extend routing beyond one connected edge and expand dependency diversity |
| 3. Virtual administration | Debian kernel and OpenSSH, Ubuntu 22.04 and 24.04 APT, and Rocky Linux 9 RPM/DNF maintenance | Expand release-specific package and advisory coverage |
| 4. Red-versus-Blue gameplay | Small Business Portal objectives, Corporate Enterprise exercises, and E-commerce continuity drills with preparation and recovery | Broaden progression and assess balance across seeds and teams |
| 5. Business scenarios | Small Business Portal, Corporate Enterprise, and E-commerce Infrastructure with Beginner, Intermediate, and Advanced | Run human scenario and difficulty playtests |
| 6. Monitoring | Local and central journals, plus persistent E-commerce detection rules and links to team investigations | Add more event sources and investigate evidence retention under longer matches |
| 7. Collaboration | Persistent team tasks, investigations, notes, discoveries and revision conflicts | Assess workflow usability with human teams |
| 8. Competition and balance | Server-authoritative phases, scoring, rematches, and archives through E-commerce Competition v6 | Measure scoring and difficulty balance with more seeds and human playtests |
| 9. Infrastructure visualization | Role-scoped graph shows a device in each attached segment and renders timestamped checks at observed addresses | Verify dense layouts and touch interaction as scenario size increases |
| 10. Terminal and workspace | Continuous inline prompt, keyboard tab navigation, independent operational contexts, and 32 retained entries per tab. Four extra tabs can be opened and closed. Drafts stay in the open page | Add optional naming and workspace preferences |
| 11. Replay and analytics | Read-only event playback and seeking from authorized debriefs. Playback shows retained events, score and cumulative uptime samples where recorded | Add longer retention and historical state reconstruction |
| 12. Spectators, practice, and onboarding | Existing read-only spectator view and durable difficulty guidance. Optional role-aware introduction in Overview | Add solo practice and guidance for additional scenarios |
| 13. Performance and reliability | Durable restart recovery and measured concurrent loopback matches with Socket.IO and SQLite | Measure longer sessions, archive growth and reconnect behavior on the target deployment |
| 14. Security hardening | RC3 automation passed for request budgets, denied requests, injected errors, and marker-preserving restoration | Run the operator restore drill and validate proxy behavior on the target deployment |
| 15. Self-hosting | Existing loopback, LAN and private deployment, with new offline operations | Verify two-device LAN and a real private tailnet |
| 16. Beta release | Regression and integration tests cover the implemented flows | Verify every shipped scenario at supported widths and clear release blockers |

## Workspace, topology, and replay verification

- [x] Verify two tabs on the same base console can retain different directories and shell contexts. The real Socket.IO and SQLite restart test in `backend/src/persistence.test.ts` verifies private transcripts, opposing-team and teammate denial, wrong-round rejection, session closure, and tab limits.
- [x] Verify the collector's two addresses follow different SSH segment decisions, preserve separate ICMP observations, and survive a backend restart. Verify the authorized secondary address appears as a selectable graph endpoint.
- [x] Verify event replay seeks within retained evidence, follows recorded score and uptime samples, filters by device, and issues no simulation actions.
- [x] Exercise the production build in headless Chrome at 1280, 820, and 390 pixels. Verify the focused terminal input visually and by computed style. Run a Small Business Portal round using separate Red, Blue, and spectator contexts, restore Blue's tabs after a backend restart and page reload, inspect the collector's two endpoints, and reopen the archived replay.

## Alpha 0.5 stateful networking and package maintenance checkpoint

- [x] Verify link and address changes, connected and static routing, next-hop rejection, return paths, ordered address and interface firewall rules, DNS availability, and journal delivery in `backend/src/simulation/routing.test.ts`.
- [x] Verify Debian version ordering, package holds, repository failure, privilege enforcement, and the OpenSSH install, restart, and verification lifecycle. See the [vendor-backed catalog](docs/CVE_CATALOG.md).
- [x] Complete a Small Business Portal round with real Socket.IO clients. Restore a static route and pending SSH restart after a backend process kill. Verify topology privacy, local evidence during a collector outage, resumed collection, one remediation award, and the archive's scoring version in `backend/src/persistence.test.ts`.
- [x] Verify the production workspace in independent headless Chrome contexts at 1280, 820, and 390 pixels. Exercise the collector link outage and recovery, Blue maintenance, Red portal reachability, automatic browser reconnection after process restart, and final scoring.
- [x] Pass 277 backend tests across 19 suites and all 17 frontend tests. Build and type-check shared, backend, and frontend.
- [x] Add the opt-in Debian 12 kernel maintenance profile for CVE-2024-26585. Domain checks cover staged versus running kernels, authorization, reboot-related SSH disconnects, startup failures, service recovery, guidance, and scoring.
- [x] Verify the absolute boot deadline, room isolation, and archived remediation award with real Socket.IO clients across a backend restart. Retain the existing OpenSSH archive and scoring regression coverage.
- [x] Verify the production browser workflow in separate headless Chrome contexts at 1280 and 390 pixels. Stage the kernel with APT, observe the portal host go offline, verify the fixed running kernel and recovered service, then inspect the remediation award in the debrief.
- [ ] Add more vendor-verified Debian advisories.

## Alpha 0.6 Corporate Enterprise

- [x] Verify Ubuntu Jammy curl and Noble sudo APT transactions, Rocky DNF transactions, and vendor build ordering in `backend/src/simulation/enterprise.test.ts`. Preserve the Debian OpenSSH and kernel exercises.
- [x] Verify routed return paths, secondary addresses, interface-bound listeners, DNS failure, directory forwarding, and deployment-specific package exposure in the same domain suite.
- [x] Play a complete Corporate Enterprise round with real Red and Blue Socket.IO clients in `backend/src/persistence.test.ts`. Verify unauthorized and cross-room rejection, maintenance and objective scoring, collector reboot, process-kill recovery, archive capture, and a fresh rematch.
- [x] Exercise the production browser workspace in isolated Chrome contexts at 1280 and 390 pixels. Select the scenario, discover both exercise hosts, apply Ubuntu and Rocky updates, investigate the intranet interruption, reconnect after backend restart, and open the archived debrief.
- [ ] Expand enterprise balance testing, monitoring rules, and package coverage before Beta 1.0.
- [x] Build the E-commerce Infrastructure lifecycle slice and verify it with real clients. See the Alpha 0.7 checks below.

## Alpha 0.7 E-commerce Infrastructure

- [x] Verify routed storefront, application, database, inventory, checkout, DNS, mail, and monitoring dependencies. Domain tests cover database and firewall outages, shared service checks, order commits, stock deductions, and separate notification outcomes.
- [x] Verify bounded durable orders, forwarded evidence, detection deduplication and acknowledgment, and Beginner/Advanced guidance.
- [x] Complete an E-commerce round with five real Socket.IO clients across two rooms. Verify role and room isolation, teammate notes, protected and recoverable drills, Debian OpenSSH activation and verification, notification delivery, scoring, process-kill recovery, archived debrief, and fresh Advanced rematch.
- [x] Exercise the production build in isolated Chrome contexts at 1280, 820, and 390 pixels. Verify role-scoped topology, checkout inspection, a notification continuity drill, alert evidence and acknowledgment, reconnect and recovery, and archive access.
- [x] Add assigned team tasks, conflict-safe updates, pinned notes, shared discoveries, and structured investigation records.
- [ ] Add more detection sources and broaden continuity exercise depth across the existing scenarios.
- [ ] Assess further vendor advisories and gameplay tradeoffs for coordinated maintenance.
- [ ] Exercise repeated rematches and longer retained histories under load. Run human balance and usability sessions across difficulties before Beta 1.0.
- [ ] Verify private deployment on two physical devices.

## Alpha 0.8 Team Operations

| Milestone | Verification |
| --- | --- |
| 0. Audit and contract | Authoritative data and authorization rules in [development direction](docs/DEVELOPMENT_DIRECTION.md#alpha-08-team-operations-contract). |
| 1. Tasks | Real Socket.IO tests cover assignment, edits, preserved assignments on leave, and clean rematches in all three scenarios. |
| 2. Investigations | Real clients create, assign, resolve and link evidence. Retention tests cover referenced evidence after its live source is absent. |
| 3. Notes and discoveries | Real clients persist a pinned device note and an authorized discovery in every scenario. Earlier notes remain visible. |
| 4. Conflicts and synchronization | Concurrent writes resolve to one success and one conflict. Tests check retry deduplication, reconnect, backend restart and client rejection of older snapshots. |
| 5. Team Operations workspace | All three production scenarios in isolated Chrome sessions at 1280, 820 and 390 pixels, including teammate updates, keyboard focus, viewport fit and reload. E-commerce also covers pinned-note filters, shared discoveries and a multi-row task list. |
| 6. Monitoring | E-commerce tests link server-generated detection evidence after a virtual outage and reject the same reference for Red. Browser checks create an investigation and assign follow-up work. |
| 7. Persistence and replay | SQLite restores records across a process kill. Completed records are read-only, scoped to the original team and displayed with bounded workflow playback. |
| 8. Authorization | Real clients exercise same-team delivery, opposing-team and spectator denial, cross-room rejection, and stale round and revoked-session rejection. |
| 9. Load | Local production Socket.IO and SQLite harness measures concurrent workloads, one restart, reconnect and completed archives. Longer deployment runs remain open. |
| 10. Private access | Local E-commerce tests cover invitations, an expired and recovered identity, active revocation and archive isolation. [Two-device checklist](docs/PERSISTENCE.md#two-device-private-access-checklist). |
| 11. Gameplay | All scenarios pass deterministic real-client collaboration checks, including unchanged scoring during workflow changes. Human balance and usability sessions remain open. |
| 12. Regression | 304 backend tests across 23 suites and 19 frontend tests passed. Shared, backend and frontend builds and type checks passed, along with the Git whitespace check. |

The local production harness measured six concurrent E-commerce matches and 24 WebSocket clients over 121.01 seconds, including 65.16 seconds of active load. It completed 2,220 virtual terminal commands and 2,208 collaboration mutations, observed six alerts, and checked six archives. Active terminal throughput was 33.89 commands per second. The run recorded zero conflicts, rejections or timeouts. Separate concurrent-edit tests exercised expected conflicts.

| Measure | p50 | p95 |
| --- | ---: | ---: |
| Virtual terminal round trip | 74.09 ms | 165.91 ms |
| Collaboration reply | 165.63 ms | 220.66 ms |
| Teammate delivery | 165.21 ms | 220.31 ms |
| SQLite room checkpoint | 5.41 ms | 7.42 ms |

The restarted backend took 372.36 ms to listen, and parallel client reattachment took 80.60 ms. Combined backend CPU time was 22.01 seconds, or 18.19% of one logical core averaged over the wall-clock run. Backend peak RSS was 193.98 MiB. Most of the measured collaboration round trip lay outside the individual checkpoint write, so total request and delivery latency should be measured together with storage latency in longer runs. These results describe one local networked workload.

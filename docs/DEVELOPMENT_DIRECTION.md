# Development direction

## Product and architecture

Network Siege is a multiplayer-first, server-authoritative cybersecurity simulation. Red and blue teams share a fictional enterprise network. Reward technical reasoning, operational discipline, and realistic incident response.

Continue incrementally with Node.js, TypeScript, Express, Socket.IO, React, and SQLite. See [architecture](../ARCHITECTURE.md) for the current components and [GAME_DESIGN.md](GAME_DESIGN.md) for detailed gameplay requirements.

## Interface direction

Use believable virtual desktops, Linux shells, file managers, service/configuration consoles, log viewers, and network diagrams. Favor restrained colors, readable typography, practical tables, clear status indicators, and efficient layouts with useful information density.

Commands, logs, timestamps, users, files, processes, interfaces, and service state must stay internally consistent and respond to actions against the shared simulation. Objectives, time, service health, and team status are secondary to these tools. Avoid neon/cyberpunk styling, giant health bars, damage numbers, flashy rewards, and unnecessary animation. All operations remain fictional; no player input reaches a host shell or real network.

## Settled decisions

These user-approved refinements take precedence where the older design document differs; they are not yet implemented.

- One active match per player; switching requires explicit leave.
- A verified reconnect replaces the previous socket without duplicating the player.
- Canonical phases: Lobby → Preparation → Attack → Ended. Breach handling is match event/state, not a required separate phase; debrief is a post-match view.
- The server owns match data and sends each role only its permitted information.
- Defense may block every attack path. Replace an objective only after the server verifies exhaustion under GAME_DESIGN.md's attempt rules; never reset the match timer or undo defenses.
- Prefer understated, accessible status/warning presentation over the older design's optional flashing/animated warning examples.

## Ordered delivery

1. Runnable foundation: explicit backend startup with no listener on import; correct frontend entry selection.
2. Consistent protocol: consolidate join handlers, validate Socket.IO payloads, and centralize authorization.
3. Authoritative match records: typed players/configuration, team limits, exact role permissions, readiness, and start rules.
4. Browser lobby early: two real clients authenticate, join, choose teams, ready, start, and receive synchronized state.
5. Reliable identity/state: enforce membership and socket policies; repair leave, reconnect, rotation, and role-filtered updates. Add SQLite after the live flow works. Apply access controls before exposing hidden gameplay state.
6. Simulation MVP: a small fictional business network, virtual Linux terminals/files/users/services, coherent logs, and stateful offensive/defensive objectives.
7. Full gameplay: detection, incident response, service availability, scoring, replay/debrief, randomized scenarios, and difficulty settings, following GAME_DESIGN.md.

Each stage is a sequence of small tasks, not a single model assignment. [TASKS.md](../TASKS.md) tracks implementation; [CURRENT_HANDOFF.md](../CURRENT_HANDOFF.md) identifies the immediate task.

## Alpha 0.3 implementation direction

Use the operational network's reachability decisions for virtual commands, required availability checks, and journal transport. Keep process state, configured endpoints, and remotely observed availability distinct. Add new Small Business Portal profiles as deterministic starting configurations within the same simulation.

## Alpha 0.4A implementation direction

Maintain one authoritative writer and one durable snapshot per room. Commit gameplay changes before publishing replies and restore the absolute deadlines before listening. Preserve the existing role projections and invitation marker checks. Add migration and process-restart coverage when changing durable schemas or simulation semantics. Use [persistence operations and recovery](PERSISTENCE.md) for deployment and recovery procedures. Competition history, full replay, and team coordination remain separate work.

## Alpha 0.4B implementation direction

New operational matches record a bounded score history inside the room snapshot. Integrate reachability counters over simulated Attack time and calculate sample timestamps from the original deadlines. Use the state of the network immediately before a command for elapsed time up to that command. Award objective points only from verified server transitions and keep Blue defense awards out of live projections. Publish notes only to their author's team after persistence.

Use the end-of-match view to inspect the retained journal and score samples. Journal forwarding at event time describes collection, while the debrief can show retained local or private events. Match history across rounds needs an immutable archive and a participant authorization model that does not depend on a reusable room code. Wider objective progression, profile-specific balance tuning, and discovery-based inventory enhancements remain separate from the score policy.

## Beta implementation direction

Keep player IDs stable across expired ordinary sessions. Use hashed recovery codes and preserve original private invitation grants and historical participation. Keep archive administration offline and retain archives associated with rooms that are still open. See [persistence operations](PERSISTENCE.md) for the recovery, succession, and retention policies.

Use the authoritative Small Business Portal model for address-specific reachability. The Alpha 0.5 checkpoint adds explicit link, prefix, route, and policy state to new operational rounds. DNS, HTTP, SSH, dependencies, forwarding, package repositories, and scoring share this path evaluator. Saved rounds without the routing marker retain the earlier path rules. Authorize topology data on the server and keep historical observations distinct from the live inventory.

Keep package catalog data release-specific and anchored to security advisories and archived distribution builds. The first maintenance exercise tracks one Debian OpenSSH update and records package, runtime, and verification state independently. Extend maintenance to a second advisory with a reboot lifecycle before expanding to another business environment. Track verified slices in the [beta checklist](../TASKS.md#beta-10-implementation-checklist).

## Alpha 0.6 implementation direction

Give Corporate Enterprise its own scenario marker and scoring version. Use the shared terminal, reachability, monitoring, and snapshot engines for both business environments. Pin maintenance data to distribution releases and vendor advisories. Keep package installation, runtime activation, and verification as distinct state transitions. Express Red's enterprise objectives as in-game exercise requests with explicit service and phase prerequisites. [Corporate Enterprise scenario](OPERATIONAL_SCENARIO.md#corporate-enterprise)

## Alpha 0.7 implementation direction

Keep the E-commerce fixture and its Competition v6 results versioned independently. Compose the order workflow from the existing routed reachability, unit state, and required-service checks. Model order records, inventory deductions, and notification outcomes under the server clock. Run detection on events received by the collector and retain evidence in the round checkpoint. Use the visibility rules, match deadlines, persistence transactions, and archive authorization shared by the existing scenarios. Next, extend team coordination and test balance with human players. [E-commerce Infrastructure](OPERATIONAL_SCENARIO.md#e-commerce-infrastructure)

## Alpha 0.8 Team Operations contract

Store tasks, investigations, editable notes and shared discoveries under the simulation checkpoint, with separate Red and Blue collections. Keep previous notes readable. Record creators and assignees using stable guest identities, preserve assignments across disconnect and leave, and use the current authorized roster when setting a new assignee. Each editable record has a revision. Compare it before applying a change, persist the change and its retry receipt together, then send the team's projection. Conflicts return the current team record.

Resolve evidence against the author's authorized virtual observations, monitored events, alerts and existing team records. Capture server-owned evidence at link time so it survives journal retention. Sharing an observation never changes device access. Keep workflow transitions out of scoring and detection. Store finalized records and bounded workflow history in the archive under the starting roster's team authorization.

Implement and check the shared schema and backend mutation path first. Verify invalid evidence, stale edits, retry deduplication and role isolation with simultaneous Socket.IO clients. Then wire the operations workspace, monitoring and archive views and verify reconnect, restart and rematch.

## Development workflow

Follow [AGENTS.md](../AGENTS.md). Give each task bounded target files, expected behavior, negative cases, and acceptance tests. Keep architecture/security/integration decisions with Codex; use the local model for narrow implementations. Verify source, tests, and builds before marking work complete, and exercise real-client flows at milestones. Defer gameplay expansion until the multiplayer foundation works.

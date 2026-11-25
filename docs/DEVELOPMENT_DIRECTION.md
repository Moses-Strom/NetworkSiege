# Development direction

## Product and architecture

Network Siege is a multiplayer-first, server-authoritative cybersecurity simulation. Red and blue teams share a fictional enterprise network. Reward technical reasoning, operational discipline, and realistic incident response.

Continue incrementally with Node.js, TypeScript, Express, Socket.IO, React, and SQLite. Detailed gameplay requirements remain in [GAME_DESIGN.md](GAME_DESIGN.md); this document records current implementation direction, not completion. The root ARCHITECTURE.md still describes an obsolete FastAPI/PostgreSQL/JWT stack and must not drive implementation.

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

## Development workflow

Follow [AGENTS.md](../AGENTS.md). Give each task bounded target files, expected behavior, negative cases, and acceptance tests. Keep architecture/security/integration decisions with Codex; use the local model for narrow implementations. Verify source, tests, and builds before marking work complete, and exercise real-client flows at milestones. Defer gameplay expansion until the multiplayer foundation works.

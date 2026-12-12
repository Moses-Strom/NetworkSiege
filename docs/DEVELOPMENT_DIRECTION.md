# Development direction

## Product and architecture

Network Siege is a multiplayer-first, server-authoritative cybersecurity simulation. Red and blue teams share a fictional enterprise network. Reward technical reasoning, operational discipline, and realistic incident response.

Continue incrementally with Node.js, TypeScript, Express, Socket.IO, React, and SQLite. See [architecture](../ARCHITECTURE.md) for the current components and [GAME_DESIGN.md](GAME_DESIGN.md) for detailed gameplay requirements.

## Interface direction

Use believable virtual desktops, Linux shells, file managers, service/configuration consoles, log viewers, and network diagrams. Favor restrained colors, readable typography, practical tables, clear status indicators, and efficient layouts with useful information density.

Commands, logs, timestamps, users, files, processes, interfaces, and service state must stay internally consistent and respond to actions against the shared simulation. Objectives, time, service health, and team status are secondary to these tools. Avoid neon/cyberpunk styling, giant health bars, damage numbers, flashy rewards, and unnecessary animation. All operations remain fictional; no player input reaches a host shell or real network.

## Settled decisions

These user-approved refinements take precedence where the older design document differs. See [TASKS.md](../TASKS.md) for implementation status.

- One active match per player; switching requires explicit leave.
- A verified reconnect replaces the previous socket without duplicating the player.
- Canonical phases: Lobby → Preparation → Attack → Ended. Breach handling is match event/state, not a required separate phase; debrief is a post-match view.
- The server owns match data and sends each role only its permitted information.
- Defense may block every attack path. Replace an objective only after the server verifies exhaustion under GAME_DESIGN.md's attempt rules; never reset the match timer or undo defenses.
- Prefer understated, accessible status/warning presentation over the older design's optional flashing/animated warning examples.

## Original delivery sequence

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

## Alpha 0.9B integrated access

Reuse the restricted session lifecycle, per-player observations, virtual permission checks, and forwarding rules. Define publications, account trust, required services, review data, and timing per scenario. Keep host and route details server-owned. Version the new rules in the room configuration before starting a round. Preserve the scenario and scoring versions already recorded by active or archived rounds.

Use the review hold to decide the round. Track uptime, prevention, maintenance, detection, and containment independently for playtesting. Check access and review permission against current virtual state, and recognize stabilized protection without requiring a Red attempt. [Integrated review objectives](OPERATIONAL_SCENARIO.md#integrated-review-objectives)

## Alpha 0.10 traffic and guidance

Use the terminal dispatch definitions for syntax and autocomplete. Build contextual help from the existing player guidance state. Trace only operations that execute, including customer visits, DNS and service dependencies, terminal connections, and forwarding. Keep projection and uptime evaluation free of traffic side effects. Use virtual routing and firewall decisions to locate observations on each path. Keep captures finite and scoped to the current virtual console.

Use active audit services and their collector paths to qualify central observations. Enable traffic failure alerts through the existing detection console. Keep the captured flow window independent from the collected records and scoring evidence. Version the traffic checkpoint independently of Competition v8. [Scenario behavior](OPERATIONAL_SCENARIO.md#alpha-010-traffic-and-guidance)

## Alpha 0.11 managed SSH checkpoint

Use an independent rules marker for managed SSH. Restore rounds using their saved configuration and the original policy. Keep the simulation clock authoritative for certificate validity and session expiry. Treat admission, account state, transport availability, and explicit termination as separate decisions. Use the ordinary SSH journal for policy and session evidence, with the same forwarding path as other host events. [Managed SSH administration](OPERATIONAL_SCENARIO.md#managed-ssh-administration)

## Alpha 0.11B identity progression

The Alpha 0.11 command dispatcher limits managed credentials to Blue and the SSH evaluator binds them to the local operator. Restricted Red sessions use publication grants and can verify the Competition v8 review, but cannot authenticate onward. Filesystem checks use the effective virtual user and primary group. The room owns console access and packet visibility, while the network owns service reachability, directory dependencies and journal forwarding. Room checkpoints restore accounts, access evidence and shells before projecting state to players.

Version new rounds independently of scoring. Extend filesystem group checks and managed SSH admission for scenario-defined virtual accounts. A restricted session can read a handover through normal filesystem checks. The server checks that session's evidence, current resource access, service dependencies, transport and target trust before admitting the next identity. Retain the original connection in the session state for ongoing reachability checks. Trust changes gate new logins. Account lock, transport loss and explicit disconnect close existing sessions.

Implement the fixtures and authorization in the simulation modules, rule selection in the room configuration, and terminal help in the command reference. Verify that guessed handovers, stale permissions, revoked trust and blocked routes deny admission. Verify that correct hardening preserves required service access and that the new restricted identity can verify the existing objective. Exercise durable sessions and privacy through real room clients.

## Alpha 0.12 staged objectives

In the previous integrated rules, direct admission needed a public service report and a matching SSH endpoint observation. The optional handover used the current session's file evidence and target trust. Both approaches led to the same review read, and the review hold alone decided the round. The v9 evaluator keeps those admission checks and reuses the existing shell, service, and transaction state to verify other outcomes.

Preserve saved Competition v8 semantics through the absence of the staged objective marker. Competition v9 used marker 1. Reuse existing publication access, SSH, service observations, customer transactions and required-service checks. Keep objective definitions on the server and preserve ordinary unit and SSH evidence through the existing collection policy. Evaluate role-filtered state and archived results from the same absolute match clock.

Initial balance uses two of three objectives on Beginner and Intermediate and all three on Advanced. Both new objectives use a 20-second verification window. Use human playtests to measure route choice, difficulty and service tradeoffs before changing those rules. [Scenario rules and playtest plan](OPERATIONAL_SCENARIO.md#alpha-012-staged-objectives)

## Alpha 0.14B outcome integrity

Use marker 2 for new standard rounds. Keep v8 and v9 checkpoints and archive adjudication versioned. Evaluate verified Red objectives independently from Blue admission prevention, session containment and essential service health. Record active access before deadline cleanup, track service transitions from Attack start and expose the new evidence after the match. [Competition v10 rules](OPERATIONAL_SCENARIO.md#competition-v10)

## Development workflow

Follow [AGENTS.md](../AGENTS.md). Give each task bounded target files, expected behavior, negative cases, and acceptance tests. Keep architecture/security/integration decisions with Codex; use the local model for narrow implementations. Verify source, tests, and builds before marking work complete, and exercise real-client flows at milestones. Defer gameplay expansion until the multiplayer foundation works.

### Persistence integration tests

Run the [persistence suite](../backend/src/persistence.test.ts) from the repository root. The npm pretest step rebuilds the shared package. A direct Jest invocation requires a current shared build.

```sh
npm --prefix backend test -- --runInBand --runTestsByPath src/persistence.test.ts --verbose --detectOpenHandles --json --outputFile=persistence-results.tmp
```

The suite compiles the current backend source once into a new `backend/.persistence-build-*` directory. Every child runs the emitted entry in that directory. Existing output in `backend/dist` and earlier test directories is outside that launch path. Each test uses its own temporary database and real loopback clients. Restarts, lock contention, recovery, and injected process kills still run against separate backend processes.

On Windows with Node.js 26.13.1 and npm 11.20.0, one serial run per version measured **228.54 s before and 173.22 s after**, a 24.2% wall-time reduction including npm and the shared build. Jest reported 221.15 s and 164.27 s. All 43 tests passed, both commands exited 0, and Jest reported no open handles. A separate four-case instrumented sample measured nine successful child startups per version. Median time to the first SQLite open fell from 2.46 s to 0.90 s. SQLite integrity checks took at most 5.5 ms in the sample. The local shared and backend builds passed. The full serial backend run passed 396 tests across 28 suites.

Windows fault injection confirmed that Jest removes the compilation directory after a failed compiler run with partial output and after a backend startup failure. A forced stop of Jest immediately after compilation bypassed teardown and left that run's build directory. Once the interrupted run has stopped, its specific generated directory can be removed. A test with an older generated directory present verified that a subsequent run launches its own fresh output and removes it at teardown. Linux compatibility was reviewed in source. The harness uses Node's native path and filesystem APIs, invokes executables with argument arrays, and retains the existing process and IPC controls. Execution was verified on Windows only.

#### Strict TypeScript diagnostics in the persistence suite

The production backend config excludes test files. A test-file-only strict check used the backend compiler options and in-memory imports of the installed Jest globals for both the baseline and the current file. It found the same 20 diagnostics in each version. The locations below are in the current file.

| Count and code | Lines | Root cause and impact |
| --- | --- | --- |
| 5 × TS2345 | 988, 1153, 1332, 1411, 1552 | `it.each` infers a union of readonly fixture tuples from `as const`. The callback's positional parameters are checked as a mutable tuple. These diagnostics prevent strict compilation of the parameterized test declarations. Jest executes the scenario rows. |
| 14 × TS2345 | 1202, 1204, 1206, 1207, 1208, 1210, 1216, 1223, 1224, 1232, 1234, 1236, 1259, 1260 | In the identity-progression test, the helpers infer their default device parameter from `source` as `web-01 \| internal-01`. Callers also use scenario targets `orders-01` and `directory-01`. The inferred signature rejects valid fixture devices at compile time, and the real-client cases exercise those devices at runtime. |
| 1 × TS2339 | 1704 | `runArchiveMaintenance` has an inferred return union covering several archive commands. Passing a prune argument array does not narrow the return type to the preview result, so TypeScript cannot establish that `preview.confirmation` exists. The test verifies the preview and uses its confirmation in the real prune flow. |

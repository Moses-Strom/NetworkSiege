# NETWORK SIEGE
## Multiplayer-First Game Design & Implementation Plan

**Document status:** Development specification / proposed design, not implemented software  
**Version:** 0.1 — 16 November 2026  
**Primary goal:** A browser-first, competitive **red team versus blue team** cybersecurity defense game that teaches transferable defensive reasoning without running real operating systems, virtual machines, containers, or arbitrary user commands on the host.  
**Intended recipient:** Human developers and an AI coding agent (such as Bionic + Qwen3-Coder).  
**Initial scope:** A usable **multiplayer system from the first architecture milestone**, initially focused on simulated Linux systems. No single-player mode is required.

---

# 1. Nonnegotiable product requirements

1. **Multiplayer-first**: Support multiple concurrent rooms, variable team sizes, red and blue roles, spectators/administrators as separate permissions, and reconnection from the beginning. A first acceptance test may use just two people, but the architecture must not be hard-coded to one player per team.
2. **No VMs or real lab hosts required**: Every in-game device, terminal, file, account, process, service, configuration, firewall rule, log, attack state, and network path is a *fictional simulation* managed by a game engine. User-entered in-game commands never execute on the game server's actual operating system.
3. **Realistic defensive principles**: Defenses and red-team objectives are based on documented security concepts and consistent technical prerequisites, not arbitrary success percentages, invented magic vulnerabilities, or guaranteed backdoors.
4. **Server-authoritative**: Clients never decide whether commands succeed, whether a breach happened, what hidden state exists, or who wins. All authoritative transitions occur server-side.
5. **Randomized but valid networks**: Generate different networks, filesystems, identities, services, configurations, and objective layouts from reproducible seeds while preserving internally coherent configurations and solvable evaluations.
6. **Authentic-looking, bounded command interfaces**: Support a defined subset of Linux-like terminal behavior using a virtual parser, not a real shell. Unsupported commands must fail clearly and never fall through to host execution.
7. **Red objectives with multiple avenues**: A red-team objective may contain several logically distinct routes. A route only works if its factual prerequisites hold in the current simulated state. Blue can block all avenues to that objective.
8. **Objective reassignment when exhausted**: If red has **actually tried all eligible paths** for its current objective and the server verifies that they are blocked, red receives a new preset objective/attack without resetting the match clock or undoing blue's defenses. On Hard difficulty, this switch is explicitly announced to red without leaking blue's private configuration; Normal may also display objective guidance.
9. **Breach is not immediate victory**: After access or another breach condition occurs, red must finish/maintain an objective through its defined validation period. Blue can investigate, contain, correct the root cause, remove lingering unauthorized access, and recover services.
10. **Two difficulty modes**: Normal offers broad, non-spoiler role guidance with checklist markers and a prominent generic breach warning. Hard removes those checklist markers and the automatic breach warning, but continues to provide ordinary in-world logs, player-configured detections, and the mandatory verified objective-exhausted notification for red.
11. **Minimal infrastructure**: Host a lightweight web/API/game server and persistent store on one ordinary PC for private testing. Avoid per-match VMs, per-player databases, dedicated message brokers, and infrastructure that is unnecessary at initial scale.
12. **Strong real-world security**: Simulated flaws belong only in virtual state; the actual website, authentication, WebSocket actions, database, and server must be defensively designed. Start private/invite-only; do not treat this document as a production security certification.
13. **Correct state, not superficial checkboxes**: Every interface (terminal, network map, status, logs, scoring, objectives) reads from the same authoritative match state. Checklist completion is computed from verified in-game outcomes, not from the client ticking boxes.

## Out of scope for initial release

- Real exploitation, unrestricted remote terminals, arbitrary Bash/PowerShell, or raw OS command execution.
- Full Linux kernel emulation or accurate implementation of every UNIX utility.
- Hosting Windows or Linux virtual machines, operating a real vulnerable network, or running a real SIEM per match.
- An AI model running per game room or autonomous real-network offensive agents.
- Ranked matchmaking, public open registration, distributed server clusters, and extensive content packs.

---

# 2. Core match experience

## 2.1 Entry and lobby

1. Player opens the Network Siege website; no client installation is required.
2. Player signs in or uses an approved invite-based test account. Their identity is separate from any virtual Linux user.
3. Player creates a private lobby or enters an invite code.
4. Lobby host selects difficulty, topology complexity, match duration, scenario pool, and optionally team capacities. Prefer initial defaults; expose advanced knobs later.
5. Players join **Red** or **Blue**, with server-side capacity and role checks. Teams may have multiple players concurrently, including different people on different virtual devices.
6. All players mark ready; server generates the match once and locks configuration. One participant cannot silently swap the scenario after others ready up.
7. Server assigns a random seed, builds a valid network, deals an objective from the permitted scenario deck, and sends **different information views to each team**.

**Initial test configuration:** 2–8 participants per match configurable, at least one red and one blue, plus a separate controlled spectator permission. Do not hard-code these capacities in the simulation engine. Start with one or two rooms for load testing and increase based on measurement.

## 2.2 Match phases

| Phase | Player experience | Authoritative logic |
|---|---|---|
| Lobby | Invite/join, team selection, ready state | Membership, roles, settings, seed |
| Preparation | Blue audits and hardens; red sees its objective and allowed intel | Fixed preparation duration; red actions may be restricted until active phase |
| Attack | Red chooses scenario-defined operations and investigates outcomes; blue monitors, configures, and investigates | Prerequisites, virtual network, telemetry, outcome evaluation |
| Breach response | Red pursues and maintains the objective; blue identifies the path, contains access, patches cause | Separate compromise, persistence, root-cause and objective states |
| Match end | Countdown reaches zero or configured terminal condition occurs | Stable, server-determined score and results |
| Debrief | Both teams inspect a full timeline and explanations | Reveal formerly hidden state only after match has ended |

**Clock design:** The server owns `matchStartedAt`, `matchEndsAt`, and any phase deadlines. Attack/objective switching **never resets, pauses, or extends** the global timer. Only explicitly documented match-wide policies (such as an administrator cancellation) can interrupt it.

## 2.3 Core red and blue experience

**Blue:** Receives a randomized inventory of hosts and required services, audits virtual Linux configurations and logs, reviews identity permissions, adjusts virtual firewall rules, and keeps business services operational. Players can discover threats through logs, correlations, and monitoring rules. In a breach, players investigate how access was obtained, remediate the underlying weakness, revoke unauthorized sessions/changes, and verify recovery. Disabling everything is not an effective defense because it breaks scored services.

**Red:** Receives a *preset objective* (optionally selected from a server-offered set, as a future mode), partial knowledge, and a collection of permitted, simulated adversarial actions. Red can try different avenues that depend on the same underlying network state. Actions produce observable results and a consistent evidence trail. Red never chooses a real external target or sends network packets from the host to a player-supplied address.

---

# 3. Difficulty modes and guidance

Difficulty primarily controls **information assistance**, not whether imaginary defenses mysteriously stop working. Keep the underlying security model consistent between Normal and Hard so learned skills transfer.

| Behavior | Normal | Hard |
|---|---|---|
| General team objective | Visible | Visible (necessary to play) |
| Guidance checklist | Broad items with verified checkmarks | Hidden |
| Automatic breach banner | Generic flashing warning after confirmed breach | None |
| In-world log/events | Based on configured sources and visibility | Same |
| Player-authored detections | Work normally | Work normally |
| Red objective exhaustion | Notify and assign next objective | Notify and assign next objective |
| Hidden vulnerabilities, paths, and evidence | Never disclosed by guidance | Never disclosed by guidance |
| Post-match detailed explanation | Available | Available |

## 3.1 Normal-mode guidance, not hand-holding

Show checklists with **broad outcomes** only, not exact commands, file paths, vulnerability identities, or working attack sequences. For example:

**Blue general guidance**

- [ ] Review the assigned devices and required services.
- [ ] Audit accounts and elevated permissions.
- [ ] Review exposed services and access rules.
- [ ] Establish useful log visibility.
- [ ] Maintain required application availability.
- [ ] Investigate suspicious activity if evidence emerges.
- [ ] If breached, contain access and verify underlying remediation.

**Red general guidance**

- [ ] Understand the assigned objective and permitted scope.
- [ ] Review the intelligence available to your team.
- [ ] Evaluate possible avenues against the current defenses.
- [ ] Verify the outcome of attempted operations.
- [ ] Complete the objective and preserve required conditions until evaluation.

**Critical checklist rule:** Do not mark a checkbox just because someone clicked a UI item or issued a command. Use evaluated criteria. Some broad items (e.g. 'investigate') require a verified milestone such as opening and correlating a relevant event or filing an evidence-linked investigation, not merely viewing any log. Do not show a hidden attack route count to red or reveal specific vulnerabilities to blue.

## 3.2 Normal breach warning

On a confirmed compromise state, show a generic, prominent, possibly animated warning such as **"Unauthorized activity detected — investigate the network"**. Do not reveal the machine, specific entry point, or exact red move unless available via normal evidence. Accessibility: support reduced-motion settings and a static warning alternative.

## 3.3 Hard mode

Remove the guidance checklist and automatic breach notification. The player still sees the briefing, required services, objective, normal terminal/error feedback, and whatever alerts their virtual monitoring actually generates. The special *objective exhausted* notice to red remains, because it is required for the match flow, but should not expose a hidden vulnerability map or remediation details.

---

# 4. Red objectives, multiple paths, and reassignment

This is a central system; implement it as reusable game logic, not special-case UI.

## 4.1 Model an objective as a goal and bounded approaches

- **Goal:** A game-state predicate, e.g., maintain unauthorized access to a specified in-game service long enough to complete a fictional objective, or leave a scenario-defined unauthorized change in place through the response phase.
- **Paths:** Distinct, documented classes of modeled conditions that could permit reaching the same goal. Each has prerequisites, permitted actions, observability/evidence rules, blockers, and postconditions.
- **Attempt records:** Server-maintained per-team/per-objective records of valid attempts and their current outcomes.
- **Realistic constraints:** Paths may depend on reachable services, identities/permissions, or simulated configuration state. Do not introduce magical unlocks, unconditional successful attacks, or hidden bypasses simply to ensure red wins.
- **Fictional actions only:** The game presents action abstractions and results, not runnable intrusion procedures against real systems.

### Illustrative objective definition (conceptual, not executable exploit code)

```yaml
objective_id: customer_portal_access
label: Access the fictional customer portal's restricted information
completion:
  type: server_checked_game_state
  requires_unauthorized_access: true
  hold_seconds: 90
routes:
  - id: valid_account_route
    prerequisite_categories: [identity_authorization, network_reachability]
    blocker_categories: [session_revocation, access_policy]
  - id: permission_misconfiguration_route
    prerequisite_categories: [permission_model, service_reachability]
    blocker_categories: [least_privilege, service_policy]
reassignment:
  only_after: all_eligible_routes_attempted_and_verified_blocked
  preserve_match_deadline: true
```

The categories above represent predicates evaluated on **fictional data**, not real exploit implementations. Scenario authors must define exactly what a route means and verify it in automated tests.

## 4.2 Verified exhaustion and automatic switch

**Requested rule:** If blue has blocked every way to achieve the current red goal, *and red tries all of those ways and finds them blocked*, red is reassigned a different preset attack/goal. The clock keeps running. This applies to Normal and Hard.

Precise implementation:

1. At objective assignment, the scenario engine selects a valid set of *eligible routes* for that network and objective. It stores this hidden set server-side.
2. Each permitted red operation is validated against the current match state. An attempt is recorded only when it is a meaningful, server-recognized attempt on an eligible route; typing nonsense, repeating an unrelated action, or submitting invalid packets does not count.
3. A route may produce states such as `untried`, `in_progress`, `blocked_by_defense`, `temporarily_unavailable`, or `completed`. Do not classify temporary delays, rate limits, lack of sufficient intelligence, or server errors as 'definitively blocked.'
4. After each meaningful route attempt and after defense changes, the authoritative server re-evaluates route outcomes against the current network state.
5. Trigger reassignment **only when every eligible route has been meaningfully attempted and all are currently verified blocked**, no route is in progress or completed, and a defined stabilization period has elapsed so a racing update cannot incorrectly trigger switching.
6. Award blue credit for successfully defending the objective. Preserve blue's corrections and the game's full event timeline.
7. If another eligible scenario objective remains, assign one from a prevalidated objective deck without resetting the global timer or quietly introducing a newly exploitable weakness. If an objective has multiple paths, red can choose between them again.
8. Notify red: **"Current objective exhausted: all attempted avenues are blocked. New objective assigned. Remaining match time unchanged."** Hard mode gets the same generic confirmation. Blue need not receive the details of the new objective, only world-consistent observations.
9. If there are no eligible remaining objectives, apply an explicit match-ending or points rule (recommend: blue wins by complete defense if no unresolved red objective remains), not an infinite reassignment loop.

**Anti-abuse/fairness:** Red cannot force rerolls by intentionally issuing invalid attempts, repeating an already-blocked attempt, disconnecting, or abandoning a path. Red does not get a guaranteed winning route in the next objective. Blue should receive defensive recognition instead of being punished for securing the network. To prevent excessive assignment churn, set a finite curated objective deck and optionally a short non-resetting reassignment cooldown.

**Important subtlety:** An objective must be completable *in the originally generated scenario* (or plausibly attempted from initial state), but it may become completely infeasible after effective blue hardening. Do not restore vulnerabilities when switching objectives. Before assigning the next objective, check that its scenario definition is coherent with the world; if already blocked, allow blue's defenses to matter rather than silently overriding them.

## 4.3 Breach and recovery state machine

Use separate states, e.g.:

`not_breached` → `access_established` → `objective_in_progress` → (`objective_confirmed` OR `contained`) → `recovered`.

Store independent fields for:

- Initial entry class and affected virtual identity/device (secret until properly discovered).
- Current simulated unauthorized sessions/permissions/changes.
- Root-cause weakness state (open or corrected).
- Virtual telemetry generated and telemetry visible to each team.
- Red objective progress and any hold/verification deadline.
- Blue containment and service recovery state.

Merely patching the entry path does **not** revoke an already-established session unless the modeled system makes that consequence explicit. Likewise, revoking a session without fixing the underlying misconfiguration leaves the weakness in place. Both should be checked during blue remediation.

## 4.4 Victory and scoring

- **Global match timer:** Persists across objectives. Server owns it.
- **Red win condition:** Objective success is validated by server-side predicates and, when specified, remains true for a response/hold interval; achieving momentary access alone is not immediate victory.
- **Blue win condition:** Prevent or contain red's goals through the match deadline, or reach a documented terminal full-defense condition; retain required services. If red completes a final objective, game rules may award a red win immediately after the objective's response period. Decide this before implementing scoring.
- **Scoring:** Track required service uptime, successful objective prevention, incident detection, containment, root-cause remediation, and evidence-backed reporting. Award blue points for defending objectives that are exhausted and reassigned. Avoid awarding points for closing the whole network indiscriminately.
- **Ties:** Define deterministic handling for deadline races, disconnections, and simultaneous defensive and offensive state changes. Recommendation: serialize game actions per room and judge by committed event sequence plus server timestamps.

**Open balancing decision for playtesting:** Decide whether the end result is strictly winner-takes-all or uses team points with a visible winner; implement a scoring-policy interface so balance changes do not rewrite core simulation.

---

# 5. Virtual Linux systems: technical state and interfaces

## 5.1 State model

A host has an immutable identity plus mutable state:

- Unique in-game host ID, hostname, virtual IP, network membership, service inventory, required-scoring services.
- A **virtual filesystem tree**: directories, virtual files, content, metadata, owner, group, permissions, and modification timestamps.
- Virtual users/groups and role/permission relationships.
- Virtual processes/services, enabled/running state, dependencies, configuration, startup behavior.
- Virtual socket listeners and service availability.
- Virtual firewall policy objects with ordered rules, default policies, protocol/source/destination/port semantics.
- Telemetry streams, sources, retention settings, synthetic or derived event records.
- Virtual sessions (authorized or scenario-defined unauthorized) and investigation artifacts.

Prefer **canonical internal state** over making every command parse duplicated text. A virtual configuration file can be authoritative *if deliberately modeled as such*, but then its parser, service reload semantics, and checks must be consistent. Other files may be generated views. Be explicit about which file edits are applied immediately versus on a simulated reload/restart.

## 5.2 Terminal emulator versus command implementation

Use **xterm.js** for the display and a server-side, explicit Linux-like command interpreter for behavior. The interpreter must **never invoke the host shell**. Parsing a supported command yields typed game actions, which are validated and applied by the engine.

Initial **defensive** command families (incremental, limited supported options):

- Navigation/inspection: `pwd`, `ls`, `cd`, `cat`, `stat`, `find`, `grep` over virtual paths and files.
- System status: `hostname`, `id`, `whoami`, virtual `ps`, `ss`, `systemctl status`, `journalctl` views.
- Account and permissions: purpose-built virtual user/group/permission administration commands (do not mirror an entire OS immediately).
- Service controls: a bounded virtual `systemctl` subset to inspect, start, stop, enable, or restart modeled services.
- Firewall: a bounded simulated `ufw` or firewall-policy syntax; validate source/destination and required service consequences.
- Inspection: virtual logs and configuration files with realistic-looking but explicitly fictitious values.

Implementation constraints:

1. Never interpolate terminal input into `child_process`, `exec`, PowerShell, Bash, SQL, host path APIs, or arbitrary code evaluation.
2. Use tokenization and a command registry with defined grammar, accepted arguments, authorization checks, and predictable errors.
3. Reject unknown commands/options; show 'not supported in this simulated environment,' not fabricated results.
4. Implement virtual paths with normalized in-game nodes; do not permit host traversal through `..`, symlinks, or crafted filenames.
5. Define permission checks on read/write/configuration operations.
6. Support realistic command output **only where behavior is actually implemented**. Avoid pretending to support all Linux behavior.
7. Keep secret adversary state separate from visible virtual filesystem and logs until in-game evidence legitimately exposes it.

### 5.2.1 CLI fidelity contract (explicit requirement)

**Use genuine Linux command names and standard syntax for each supported command.** The goal is to let players transfer the *documented subset* of learned commands to a real Linux terminal. xterm.js only renders the interface: the server parses input as *data* and applies typed changes to fictional match state. **Under no circumstances may a player's in-game terminal input be passed to an operating-system shell, subprocess, host filesystem, external command, real firewall, or live target.**

- Define command-by-command contracts for supported flags, arguments, stdout/stderr, exit status, permission checks, and error cases. If a Linux feature is not implemented, reject it explicitly; never silently fake success.
- Initial examples to model faithfully: `pwd`, `ls -la`, `cd /etc`, `cat /etc/hostname`, `whoami`, `id`, `ss -tuln`, `systemctl status nginx`, `journalctl -u nginx`, and the supported subset of `ufw status`/`ufw allow`/`ufw deny`. These are *examples of virtual commands*, not instructions to run against actual machines.
- Treat `sudo` as an in-game permission request based on virtual identities/groups; it must not invoke the host `sudo` or elevate host privileges.
- All paths and files, including `/etc`, `/var/log`, and `/home`, are nodes in the **virtual filesystem only**. Config changes should have appropriate simulated save, service reload/restart, and connectivity effects; commands must not edit real configuration files.
- Couple terminal output, UI panels, simulated service state, logging, network reachability, and scoring to **the same canonical state**. If a virtual firewall policy changes, every relevant view/check must reflect it.
- Add tests comparing supported command syntax and behavior to documented Linux semantics, including unsupported flags, missing files, permission-denied results, and consistent state after multiple players act.
- Explain in player onboarding that this is an educational CLI simulation with partial command coverage, not a full Linux environment.

## 5.3 Networking and defenses

- Model subnets, hosts, interfaces, ports, listeners, service dependencies, source/destination rules, and protocol compatibility.
- Determine reachability through a **single** network-policy evaluator used by virtual service checks, red objectives, terminal status displays, and scoring.
- Model application-level availability separately from open-port reachability.
- Implement ordinary network events and service failures in addition to suspicious activity so players must reason about evidence.
- Document simplifications: do not claim a complete IP/TCP stack if you only evaluate logical connections.

## 5.4 Windows later, without VMs

**Windows does not inherently require a real VM in a simulation-only game.** Add a virtual Windows adapter later with analogous abstractions for Windows-style files, services, identities, event logs, and firewall policy. It would remain an educational model rather than authentic Windows execution. Avoid implementing Windows-specific content until the Linux engine is stable, but create OS-neutral interfaces now (`Host`, `Identity`, `Service`, `LogSource`, `Policy`, `CommandAdapter`) so Windows does not require a rewrite.

---

# 6. Content generation and realism validation

## 6.1 Seeded generator

Input: `seed`, scenario-pack version, difficulty, size profile, objective pool, and validated content catalog.

Output: A consistent topology, host definitions, fictional filesystem contents, users/groups, service configs, access policies, normal event baseline, candidate attack-goal routes, and privately stored reference answers.

Generation steps:

1. Choose a compatible topology template.
2. Instantiate hosts, interfaces, subnets, and services with internally valid references.
3. Generate users, groups, permissions, and configured business dependencies.
4. Choose zero or more documented **weakness categories** from a curated and tested catalog, with preconditions satisfied.
5. Assign goal candidates with at least one originally meaningful avenue, unless this is an explicit impossible-defense challenge.
6. Validate every route predicate, reachable dependency, file reference, service check, and expected visible artifact.
7. Save seed and scenario-pack version so QA can reproduce the exact match.
8. Create separate role-filtered briefings and public/private observations.

## 6.2 Content catalogs (data-driven)

Use versioned JSON or YAML assets for **static authored content**, such as:

- Topology templates and service inventories.
- Virtual command grammar fixtures and output templates.
- Safe scenario definitions and prerequisite predicates.
- Normal operational telemetry patterns.
- Generic UI guidance and narrative briefings.
- Success/failure test cases for scenario validators.

Do **not** encode game-specific routes as arbitrary user-supplied JavaScript and do **not** allow scenario files to execute host programs. Content should be declarative and validated.

## 6.3 Genuine transferable skills

Prioritize accurate modeled cause and effect: account privileges, least privilege, logging gaps, application/service dependencies, firewall ordering, alert fatigue, unauthorized sessions, and recovery. A purely simulated game can practice investigation and decisions well; it **cannot replace** hands-on administration of genuine Linux/Windows systems. Be honest about that distinction in the game documentation.

---

# 7. Multiplayer-first architecture

## 7.1 Suggested lightweight stack

| Layer | Initial choice | Reason |
|---|---|---|
| Browser | React + TypeScript | Reusable game UI |
| Topology | React Flow or equivalent | Interactive graph |
| Terminal | xterm.js | Browser terminal rendering, no OS shell |
| Backend | Node.js + TypeScript | Share schemas/types with browser and simulator |
| Real-time channel | Socket.IO | Room broadcasts, reconnection support |
| Validation | Runtime schemas such as Zod | Validate untrusted messages |
| Persistence | SQLite in WAL mode | Small single-host transactional database |
| Simulation | Pure TypeScript domain modules | Deterministic, testable transitions |
| Content | Versioned JSON/YAML | Editable, reproducible scenarios |
| Deployment | Single production web server on one host | Keep first prototype cheap |

No PostgreSQL, Redis, Kubernetes, container orchestration, Guacamole, VMs, or public AI inference is required initially. A second server instance or Redis adapter is **not** needed for one-process hosting, but keep persistence and room transport behind clear interfaces if scaling is later necessary.

## 7.2 Logical modules

```text
Browser UI
  - lobby, team assignment, topology, terminal, logs, warnings,
    objective panel, checklists, scoreboard, reconnect, debrief
         |
         | typed HTTP / Socket.IO requests
         v
Server auth & authorization
         |
         v
Room manager  ----> deadline scheduler, disconnect/rejoin handling
         |
         v
Game-action validator / command parser
         |
         v
Deterministic simulation reducer
  - virtual host/files/identities/services
  - network reachability / policy
  - objective & path evaluator
  - compromise / recovery state
  - telemetry generation / visibility
  - scoring, guidance, win checks
         |
         v
SQLite snapshots + event log
         |
         v
Role-filtered state projections -> targeted websocket updates
```

## 7.3 Server authority and information security

- Only authenticated, authorized actions can change a match.
- Each action includes a `matchId`, unique `actionId`, actor identity from the server-side session (not client-supplied role), command type, and validated bounded payload.
- Before applying: verify current match phase, team membership, actor capability, target visibility if applicable, virtual permissions, resource limits, and action-specific prerequisites.
- Apply actions **serially per match**, preferably via a per-room queue or transaction. Two simultaneous updates cannot independently spend the same resource or both win a race.
- Persist event and new state atomically, then notify clients.
- Every broadcast is a **role-filtered projection**. Never send complete match state to clients and hide red/blue secrets only with CSS.
- A spectator sees only a deliberately approved view; administrators have separate privileged interfaces, never an automatic superuser hidden in ordinary game requests.
- Clients may optimistically animate pending actions, but must replace them with authoritative results.

## 7.4 Sample action envelope

```json
{
  "matchId": "match_example",
  "actionId": "unique_client_generated_id",
  "expectedVersion": 51,
  "type": "virtual_command",
  "payload": {
    "hostId": "web-01",
    "command": "systemctl status web"
  }
}
```

Use the authenticated session for identity/team. `expectedVersion` helps detect conflicting state; the server can retry, reject, or return a fresh state depending on action semantics. An `actionId` is an idempotency key, not proof of authorization.

## 7.5 Multiple matches and players

- Room manager holds independent match controllers keyed by `matchId`.
- Socket.IO rooms are message-routing aids, **not an authorization boundary** by themselves.
- Team capacities and membership are stored per match and can change without editing simulation logic.
- Reconnection resumes from server-held state; disconnection does not turn a user into a new participant or reset their team's progress.
- Separate seat/role identity from socket identity; one user can reconnect with a different socket.
- Multiple players may administer the same virtual host: define conflict handling by serialized server actions and a visible change log.
- Multiple red participants may share one objective deck and progress, avoiding duplicated reroll rewards.
- An inactive room expires and releases memory; active match state persists for recovery. A server restart reloads open matches or cleanly ends them according to an explicit policy.

---

# 8. State storage: small, but not a bunch of mutable text files

The proposed server can indeed be implemented primarily as **state + rule checks + events**, but game state integrity is more complex than a bag of independent Boolean flags. Firewall rules, permissions, sessions, service dependencies, route states, and victory conditions influence one another. Model those relationships once in a cohesive engine.

## 8.1 Recommended persistence: SQLite + JSON content

- **SQLite** stores users, lobbies, team memberships, matches, state versions, scheduled deadlines, append-only action/event records, and periodic state snapshots.
- **JSON/YAML** stores static topology templates, safe scenario definitions, command templates, and authored content packs. These are version-controlled source assets, not the multi-user authoritative database.
- **In-memory state** holds currently active matches for speed; SQLite is the recovery source.
- **Per-role projections** are computed on demand or cached short-term; never stored as the sole source of truth.

Why not one `.txt` per host? Simultaneous updates, crashes during writes, partial edits, stale status, cross-file inconsistency, migration, and abuse handling become harder to reason about. SQLite is already embedded and has transactions; it does not require operating a separate DB server.

## 8.2 Suggested SQLite tables

| Table | Purpose |
|---|---|
| `users` | Player identities and account status |
| `sessions` | Session management and revocation metadata |
| `rooms` | Lobby state, capacity, invite policy |
| `memberships` | Player-to-room, team, and role assignment |
| `matches` | Configuration, seed, start/end, state version, result |
| `match_snapshots` | Serialized authoritative state at known versions |
| `match_events` | Append-only ordered actions and outcomes |
| `player_findings` | Evidence-linked investigation reports |
| `audit_events` | Real app security events, separate from fictional game logs |

Indices should support ordered read per match, user lookup, and active-room lookup. Set retention/cleanup policies, avoid storing secrets or excessive raw socket traffic, and back up the database for multi-session usage.

## 8.3 Core types (conceptual)

```ts
type Team = "red" | "blue";
type Difficulty = "normal" | "hard";

type MatchState = {
  id: string;
  version: number;
  seed: string;
  difficulty: Difficulty;
  phase: "lobby" | "preparation" | "active" | "finished";
  startedAt?: number;
  endsAt?: number;
  hosts: Record<string, VirtualHost>;
  virtualNetwork: VirtualNetwork;
  players: Record<string, MatchMembership>;
  objectives: ObjectiveState[];
  compromise: CompromiseState[];
  telemetry: GameEvent[];
  score: TeamScore;
};
```

Use more precise type definitions within modules; do not depend on one enormous mutable object. Favor pure reducers `nextState = applyAction(prevState, action, deterministicContext)` and integration tests for resulting state transitions.

## 8.4 Scheduling and time

Persist deadlines in server time, not in browser countdowns. The authoritative scheduler evaluates pending operations, hold windows, objective exhaustion, and match timeout when relevant actions arrive and on a modest periodic tick. Avoid continuously running full-world simulations at high frequency; an event-driven model drastically reduces CPU costs.

---

# 9. Security threat model and nonnegotiable controls

Real-world app security matters more than fictional attack authenticity. Users may intentionally enter odd strings or try malformed API calls. Treat all remote users as untrusted.

## 9.1 Trust boundaries

1. Browser → web/API/WebSocket server (untrusted).
2. Authentication/session → room membership/team permission (verified on every action).
3. In-game virtual terminal → simulation command grammar (never host shell).
4. Match state → role-filtered projections (no cross-team leaks).
5. Match data → persistent storage (parameterized queries, bounded payloads).
6. Public ingress → home PC hosting environment (limited blast radius).

## 9.2 Required controls

- HTTPS/WSS for remote users; verify WebSocket origin allowlist and session validity.
- Real login/session protections; do not rely on invite codes as the only security boundary for a public deployment.
- Runtime schema validation, command allowlist, strict size limits, rate limits and quotas per account/room/IP as appropriate.
- Per-message authorization; check phase, room, team, target and permitted action.
- No host OS shell, no player supplied external URLs/hostnames contacted by game simulation, no filesystem escape, no dynamic execution/eval of scenarios.
- HTML escaping/safe rendering of chat, filenames, log fields, and terminal output to prevent cross-site scripting.
- Separate fictional logs from real server audit logs.
- Idempotent actions and serialized match updates to prevent races, double-spend, and duplicate objective rewards.
- Server-authoritative deadlines, scoring, RNG seed generation, and outcome evaluation.
- Periodic integrity checks for valid host references and logical consistency.
- Socket heartbeat, reconnect handling, idle timeout, and backpressure against flooding.
- Public admin/debug routes disabled; development endpoints never exposed to remote players.
- Dependency updates, least-privilege server account, firewall, resource limits, monitoring, and backups.

**Testing references:** OWASP WebSocket Security Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html ; Socket.IO Rooms: https://socket.io/docs/v4/rooms/ .

## 9.3 Hosting from your own PC

**Private alpha only at first.** Run production build under a dedicated non-admin OS account; isolate project and DB directories; bind to `127.0.0.1`; use an authenticated HTTPS ingress such as a configured Cloudflare Tunnel *if* access is deliberately permitted; restrict player invitations and active rooms. A tunnel avoids inbound router port-forwarding, but **does not make the published app invulnerable**. Protect your personal files and machine: a separate device or managed host is safer for a public release.

Cloudflare Tunnel docs: https://developers.cloudflare.com/tunnel/get-started/ . A published custom hostname generally requires a domain under Cloudflare; verify account/plan applicability and cost before deployment.

## 9.4 Isolation and cheating tests

Test at minimum: unauthenticated actions; forged team/role; guessed match ID; cross-room joins; stale/replayed action IDs; oversized/invalid messages; malicious terminal strings; virtual path traversal; scripting injection in in-game file names; timestamp manipulation; concurrent conflicting commands; reroll farming; reading hidden objectives; socket reconnect; simultaneous victory and remediation actions; DB crash/restart recovery.

---

# 10. User interface map

**Pages/views**

1. Landing/login/invite access.
2. Lobby (create/join, team slots, capacity, difficulty, ready, game rules).
3. Main match layout: left network topology; center selected terminal/files/services; right events, team objective, service health, clock, score.
4. Blue administration tabs: devices, virtual terminals, file browser, identities, firewall/policy, services, logs, investigation report.
5. Red operations tabs: assigned objective, authorized knowledge, selectable simulated approaches, attempt history/results, objective progress. Do not expose blue's hidden checks or exhaustive path set.
6. Normal-mode guidance panel with verified team-specific checkmarks; unavailable in Hard.
7. Normal-mode generic breach alert; Hard hides it unless an in-world monitoring rule legitimately fires.
8. Match-end results and after-action timeline (attacks, changed configs, observations, false assumptions, recovery).
9. Settings/accessibility (reduced motion, font scale, sound, color-independent alert status).

**Recommended UI principles**: Show partial truth rather than an all-knowing topology; mark virtual components clearly as simulated; support many teammates on one device; display who last changed a virtual config without disclosing prohibited hidden information; ensure a network status panel cannot reveal unauthorized states merely because it is visually convenient.

---

# 11. Implementation repository structure

```text
network-siege/
├── apps/
│   ├── web/                 # React + TypeScript game client
│   └── server/              # HTTP + Socket.IO, auth, lobbies, persistence
├── packages/
│   ├── shared/              # Action schemas, public enums, common types
│   ├── simulation/          # Pure authoritative game-state reducer
│   │   ├── network/
│   │   ├── virtual-os/
│   │   ├── command-parser/
│   │   ├── services/
│   │   ├── telemetry/
│   │   ├── scenario-engine/
│   │   ├── objectives/
│   │   ├── scoring/
│   │   └── projections/
│   └── content/             # Versioned scenario packs, topology templates
├── database/                # Schemas and migrations
├── tests/
│   ├── simulation/
│   ├── scenario-validation/
│   ├── multiplayer/
│   ├── authorization/
│   └── e2e/
├── docs/
│   ├── ARCHITECTURE.md
│   ├── SCENARIOS.md
│   ├── SECURITY.md
│   ├── GAME_RULES.md
│   └── TASKS.md
├── .env.example            # Never commit secrets
└── README.md
```

Use a monorepo/workspace to share type definitions but enforce server-only imports for sensitive simulation code. **Never bundle complete scenario definitions, hidden seeds, authoritative objective predicates, or secret state into the browser build.** Shared packages may expose only safe protocol types and public constants.

---

# 12. Milestones: build multiplayer infrastructure first

**Avoid the mistake of building a single-player simulator and bolting networking onto it later.** Every milestone should be implemented within the client/server architecture; the engine never relies on local browser state as the source of truth.

## Milestone 0 — Planning and specification

**Deliverables:** Architectural decision records; documented state types; written game rules and objective-switching semantics; security threat model; testing matrix; annotated wire protocol; seeded sample scenarios.

**Acceptance:** Another developer can explain exactly who owns the state, how a red objective is exhausted, and why fake commands cannot touch the host OS.

## Milestone 1 — Multiplayer core (before content depth)

**Deliverables:** React shell; backend; authentication or restricted test accounts; private lobby/invite; red/blue memberships with variable capacities; multiple simultaneous match rooms; ready/start; authoritative global clock; typed Socket.IO actions; room event broadcasts; basic SQLite persistence; reconnect; role-filtered state views; a harmless test network with a minimal simulated command.

**Acceptance:** Several clients across at least two separate rooms see only their own updates. Multiple members of one team can act. Refresh/reconnect does not reset a match. Forged team actions are rejected. The architecture does not assume exactly one red/one blue.

## Milestone 2 — Virtual Linux and network domain

**Deliverables:** Seeded host/network generator, virtual filesystem, users/groups/permissions, services and listeners, firewall policy engine, bounded command parser, event emitter, topology and terminal UI.

**Acceptance:** A virtual security change consistently alters the network view, terminal output, service connectivity, and scoring checks; never runs a host command. Same seed/content version produces same initial network.

## Milestone 3 — Objectives, pathways, and random scenarios

**Deliverables:** Validated scenario catalog; goal predicates; route-prerequisite engine; server-recognized red attempts; hidden route state; objective deck; reassign-on-verified-exhaustion; monotonic remaining-match clock; normal/hard role guidance.

**Acceptance:** Blocking all eligible routes and attempting each leads to a new objective with unchanged `endsAt`. An untried eligible path, temporary failure, invalid action, or in-progress route does **not** trigger a switch. Blue's existing defenses remain intact. No objective has an artificial unavoidable bypass.

## Milestone 4 — Breach, telemetry, investigation, and recovery

**Deliverables:** Compromise states, synthetic/derived logs, visibility configuration, normal breach banner, hard no-banner behavior, blue investigations, containment/session revocation, root-cause remediation, hold window, role-filtered debrief.

**Acceptance:** Initial access does not immediately produce victory. Fixing the root cause without addressing an existing unauthorized session can still fail containment. Correct full remediation can prevent the red outcome. Hard mode never leaks an automatic breach alert, but player-configured detection can fire.

## Milestone 5 — Multiuser gameplay polish and scoring

**Deliverables:** Role guidance/checklist evaluation, service uptime metrics, evidence-linked investigation, scores and tie rules, concurrent-action handling, audit logs, match replay, readable error messages, accessibility, match cancellation/expiry.

**Acceptance:** Normal checklist ticks only when state predicates succeed; scores are reproducible from the event history; the same event cannot award duplicate points; game remains correct with concurrent teammates.

## Milestone 6 — Secure private-alpha deployment

**Deliverables:** Production build, runtime configuration, backup/restore plan, performance instrumentation, ingress/auth controls, load tests, security tests, invite-only launch documentation, emergency shutdown procedure.

**Acceptance:** No dev APIs exposed; predictable memory/CPU for measured concurrent rooms; no unauthenticated reads or state changes; cross-room/team leaks denied; safe restart/recovery; admin can stop service without losing all history.

## Milestone 7 — Content expansion, not architectural rewrite

Expand to larger Linux topologies, varied service profiles, more scenario categories, deeper investigation, different team roles, optional Windows-*simulation*, private tournaments, and eventually alternative hosting adapters. **Do not add unrestricted real attacks or remote execution as a shortcut to realism.**

---

# 13. Test plan (required before calling features complete)

## Simulation correctness

- Determinism: same seed + same ordered actions → same outcome.
- One shared state: editing a virtual rule changes every relevant view/check.
- Virtual file authorization: correct users can read/write only what the modeled permission system allows.
- Network policies obey ordered rules, reachability, and service requirements.
- Required services fail when a modeled dependency is disabled and recover when correctly restored.
- Unknown commands give predictable errors and cannot touch the host OS.

## Objective-switching correctness

- All routes blocked **and** validly attempted → new objective.
- All routes blocked but one untried → no switch yet.
- One viable path remains → no switch.
- Transient service issue → no automatic exhaustion classification.
- Repeated/invalid attempts → no farmed switches or points.
- New objective does not undo blue changes or reset the match timer.
- No eligible objectives left → clean documented result.
- Simultaneous defense change and red final attempt → one deterministic result.

## Difficulty correctness

- Normal shows broad guidance and only verified checks.
- Hard suppresses guidance and omniscient breach warning.
- Hard still displays normal game telemetry and user-created alerts.
- Red receives the required objective-exhausted notice in **both** modes.
- Neither mode reveals hidden objectives/paths/secret state via generic API fields.

## Multiplayer/security correctness

- Separate rooms do not share state, broadcasts, or hidden data.
- Two teammates' simultaneous edits are serialized and recoverable.
- Reconnect preserves membership and action history.
- Client cannot edit scores, `endsAt`, role, or generated network seed.
- Forged or oversized Socket.IO actions are rejected and logged safely.
- Cross-team state reads, stale session replay, and unauthorized spectator views are denied.
- Virtual terminal strings cannot trigger real filesystem, network, shell, or script execution.
- A server restart recovers the last committed match version and does not duplicate events.

## Load/performance targets (planning, not guaranteed benchmarks)

- Initial target: a few concurrent rooms on a normal home PC, without dedicated GPU inference.
- Start with a provisional budget of **1–2 CPU cores and ~1–2 GB of RAM** for a small private alpha; measure rather than treating it as a promised minimum.
- Avoid per-second full-world recomputation. Make simulation mostly event-driven and use bounded log/history sizes, snapshots, cleanup, and indexed database queries.
- Instrument CPU use, memory per active match, active socket count, per-action latency, and SQLite write time.

---

# 14. Product decisions already made vs. still open

## Confirmed directions

- Multiplayer red versus blue only; infrastructure supports multiple players per side and multiple concurrent rooms from the outset.
- Fictional network/OS simulation, no VMs or real OS shells required.
- Browser-first with possible downloadable/self-hosted build later.
- Linux content first; possible Windows simulation later.
- Randomized defensible networks, files, accounts, services, firewall configs and events.
- Red receives preset objectives with multiple realistic possible avenues.
- If all objective paths are verified blocked and red has meaningfully attempted them, a new objective is assigned **without resetting the clock**.
- Breach is not an immediate win; there is investigation, remediation, and a hold/response period.
- Normal has checkmark guidance and generic breach warning; Hard has neither, but objective exhaustion still triggers reassignment notice.
- Hosting should be feasible on one PC with minimal infrastructure and strong security.

## Choices to settle during implementation / playtesting

- Default total match duration and preparation window.
- Team capacity and role specialization per mode.
- Whether players may select a scenario from multiple preset choices or receive only a random assignment.
- How many objectives are included per match and how objective exhaustion affects scores.
- Exactly how hold windows work and whether the objective automatically wins the match at their expiry.
- Concrete rule for win/tie at global deadline.
- Whether the lobby uses permanent accounts, invite-only guest identities, or both.
- Whether a team is shown a broad path list for learning or only the objective and its allowed actions. Recommended: don't show exhaustive hidden paths or defender secrets.
- Whether a dedicated downloadable local multiplayer server is published at launch or later.

**Do not silently invent firm product decisions for these.** Implement configurable settings and document defaults as provisional when appropriate.

---

# 15. First playable scenario, scoped for correctness

**Scenario name:** Small Business Portal (virtual Linux only)

**Network:** 3–5 simulated hosts arranged using one valid template, plus a fictional external client; variable users/groups; required web and authentication services; firewall policies; log collection; normal background activity. Hosts have meaningful virtual directories, permissions, and configuration files.

**Blue:** Examine virtual Linux state, maintain required web/auth availability, audit privileges, review logs, adjust access, and handle a scenario-defined incident.

**Red:** Receive one of a small curated deck of goals, use bounded operations that test known classes of modeled exposure or authorization, and observe server-evaluated results. Multiple routes may lead to the same goal, but success is never guaranteed.

**Key tests:** Blue can block all assigned routes; red tries each eligible route; engine verifies exhaustion; red is moved to a different objective; remaining time continues; previous blue hardening persists. In a separate run, red gains simulated access; blue must find supporting evidence, correct root cause, revoke remaining unauthorized access, and preserve service availability before red completes its hold window.

---

# 16. Instructions for the AI coding agent (Bionic / Qwen3-Coder)

> You are implementing **Network Siege** from this design specification. Treat it as the product source of truth unless the user explicitly changes a requirement. The priority is a secure, low-resource, multiplayer-first browser game featuring simulated but technically coherent red-vs-blue cybersecurity defense.
>
> **Do not start by building a single-player game** or embedding an entire virtual machine. Establish server-authoritative multiplayer rooms, variable team membership, typed actions, role-filtered state, SQLite persistence, reconnection, and tests early. The simulation engine must not trust browser state.
>
> Never run in-game terminal input on the real host OS. Implement an explicit virtual command grammar and in-memory/SQLite-backed fictional systems. Simulated red-team actions must not reach real hosts, external domains, or operating system tools.
>
> Use TypeScript for the shared server/simulation types and React client; use a small Node.js server, Socket.IO, SQLite, xterm.js, and versioned JSON/YAML scenario fixtures unless a concrete technical constraint requires another choice.
>
> Before writing application code: inspect existing repository files, create or update `docs/ARCHITECTURE.md`, `docs/GAME_RULES.md`, `docs/SCENARIOS.md`, `docs/SECURITY.md`, and `docs/TASKS.md`; produce a short implementation plan identifying any decisions not specified here. Do not overwrite existing work blindly.
>
> Implement only **Milestone 1** initially, with meaningful tests for authorization, room isolation, reconnect, and authoritative state. Demonstrate two independent rooms and multiple players per team before adding complex terminal or scenario content.
>
> Work in small commits/patches, run appropriate tests, explain failures honestly, and update `TASKS.md` after each completed feature. Ask before destructive project operations, dependency installation requiring privilege, exposing services to the public internet, or modifying anything outside the game directory. Never claim a security guarantee that has not been tested.

---

# 17. Definition of done for initial multiplayer-first game

- [ ] Two separate rooms can run concurrently without seeing each other's state.
- [ ] Red and blue accept variable team sizes; multiplayer is not grafted on later.
- [ ] All relevant state is server-authoritative and can survive a server restart.
- [ ] The virtual Linux terminal behaves consistently for supported defensive commands without shell execution.
- [ ] The virtual network has coherent accounts, files, services, policies, and service dependencies.
- [ ] Generated scenarios are reproducible and validated against their own prerequisites.
- [ ] A real blue defensive change in the simulation can prevent an eligible red route.
- [ ] Red can attempt multiple routes and trigger objective reassignment only after verified exhaustion.
- [ ] Reassignment never restarts the match clock or quietly undoes blue defenses.
- [ ] Red access alone does not guarantee a win; blue can investigate and recover.
- [ ] Normal guidance marks verified milestones; Hard removes the checklist and automatic warning.
- [ ] Both difficulties still inform red when a goal is verified exhausted and reassigned.
- [ ] Match scores and the debrief are explainable from authoritative action/event history.
- [ ] Real-world security review covers authorization, data isolation, injection, replay, rate limiting, restart recovery, and hosting boundaries.
- [ ] Private alpha can run on a single ordinary PC without VM or GPU inference requirements.

**Design ethos:** Realistic *defensive reasoning*, technically consistent simulated consequences, an engaging red-versus-blue competition, and minimal real-world risk.

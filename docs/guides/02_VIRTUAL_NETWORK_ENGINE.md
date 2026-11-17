# Network Siege — Bionic Session 02: Virtual Network Engine

**Goal:** Implement reproducible fictional hosts, topology, networking, service dependencies, and one authoritative policy/availability evaluator that can be used throughout the game.
**When to use:** Open this in a new Bionic session after the prior session's deliverables are verified; **Session 01 may be used to continue or audit work already in progress.**
**Scope:** Multiplayer-first fictional red-vs-blue browser game; no VM, real attacker runtime, or actual player shell.


> **Project authority:** `NETWORK_SIEGE_GAME_DESIGN_AND_IMPLEMENTATION_PLAN.md` is the product source of truth. These session guides divide its implementation into focused jobs; they do not supersede it. Explicit later user decisions take precedence. Treat uncertain design choices as open, record provisional defaults, and do not silently convert them to permanent requirements.
>
> **Safety boundary:** Everything players type into an in-game Linux terminal is **data**, never a host command. All hosts, accounts, files, firewalls, attack routes, and telemetry are simulated. No real exploitation, external target access, arbitrary shell execution, or public deployment is part of these tasks.
>
> **Workflow:** One Bionic project, one shared Git repository, one working session at a time (unless separate worktrees/branches are intentionally used). The agent may use its own development tools to install approved dependencies, run tests, and edit repository files; *player-supplied game commands must never execute those tools.*


## Start-of-session procedure — required

1. Inspect the existing repository and `git status`; do **not** assume prior sessions are complete.
2. Read the **master design plan**, then `AGENTS.md` (if present), `docs/ARCHITECTURE.md`, `docs/GAME_RULES.md`, `docs/SECURITY.md`, `docs/SCENARIOS.md`, and `docs/TASKS.md` where available. Read only feature-specific docs needed for this session after that.
3. Determine actual implementation and tests; compare them against the prerequisites listed below. If a prerequisite is missing, document the blocker and implement the smallest safe dependency rather than inventing a parallel architecture.
4. Present a short work plan and list any new dependencies/commands before installing them. Keep work incremental, with one testable unit at a time.
5. Do not overwrite unrelated changes. Request approval before destructive commands, elevated system changes, changes outside the repository, or external/public exposure.

## Prerequisites and expected starting state

- Session 01 must have server-authoritative match rooms, typed actions, state versions, persistence, team-filtered projections, and basic tests.
- Read the master plan's Sections 5–8 and Milestone 2; do not assume the virtual Linux terminal is fully implemented yet.
- Confirm simulation mutations happen server-side and do not contact external addresses.

## Implementation tasks

### A. Define canonical simulation domain

- Define typed immutable identifiers for virtual hosts, subnets, interfaces, addresses, connections, services, network policies and versioned match seeds.
- Separate **topology** (hosts, links, subnets), **service state** (listeners and dependencies), **policy state** (ordered allow/deny rules and defaults), and **observed state** (what a player sees).
- Provide pure or nearly pure functions such as `evaluateReachability(state, source, destination, protocol, port)` and `evaluateServiceHealth(state, serviceId)`; these should be the **only** source of network/service truth.
- Model deterministic source/destination rules, ordered precedence, port/protocol matching, network membership, listener state, and service dependencies. Explicitly document omissions (not a full TCP/IP implementation).

### B. Seeded generation and validation

- Store versioned **static** topology templates and service catalogs in JSON/YAML. Use a seeded generator to create coherent 3–5-host networks as a first fixture, while allowing more hosts later.
- Check unique names/addresses, valid references, reachable required service paths at initial baseline, legal role assignments, and dependency cycles.
- Produce the same initial match for identical `(seed, contentVersion, settings)`; record generation metadata in match state.
- Include ordinary background events and non-vulnerable baseline configurations. Do not attach automatic hidden exploitable paths yet; Session 04 adds validated routes.

### C. Authoritative actions and events

- Add typed defensive policy/service actions to the multiplayer action pipeline with permission/phase checks and ordered commit events.
- Recalculate reachability/health from new canonical state and send **role-filtered** changes to clients. All teams in the same room see consistent consequences allowed by their role.
- When a defense blocks a *required* connection, mark the associated business service unhealthy instead of giving an automatic security bonus.
- Store state changes and service-check outcomes for scoring later. Avoid duplicating status flags that can become stale.

### D. Minimal inspection UI/API

- Add a simple network map or structured host list that reads server projections, not hard-coded UI data.
- Expose inspection views only for in-game knowledge and permissions. Never allow a URL/host field in the game to initiate real outbound requests.
- Include diagnostics for development, but don't ship hidden full-state debug endpoints to clients.

## Acceptance tests — do not mark complete without evidence

- [ ] Same seed + same content version produces identical initial topology and service rules.
- [ ] No duplicate IPs, broken references, impossible service dependencies, or invalid firewall rule targets.
- [ ] Authorized defense change alters connectivity, virtual service health, state version, and all relevant permitted views consistently.
- [ ] Disabling or misconfiguring a required service causes the correct availability failure and correcting it restores health.
- [ ] Two players editing rules concurrently produce one deterministic order and no cross-room effects.
- [ ] Network input can reference only modeled fictional IDs/IPs; it makes **no real network requests**.
- [ ] Tests include rule priority, default policy, subnet boundary, open port vs application health, and role-filtered projections.

## Scope limits and common failure modes

- Do not implement actual sockets between player-specified targets, OS firewalls, packet sniffing, or real connectivity scans.
- Avoid scattering independent `isBlocked` booleans throughout command handlers. The **single evaluator** decides outcomes.
- Keep host definitions OS-neutral so a Windows *simulation adapter* can be added later without rewriting multiplayer.


## End-of-session handoff — required

Before starting the next session, complete this checklist and write the handoff into `docs/TASKS.md` (or a separate `docs/HANDOFFS/SESSION_##.md` linked from it):

- [ ] List completed tasks and the actual files created/changed.
- [ ] Record exact commands used for build/test/lint, and **actual** pass/fail results. Never claim a test ran when it didn't.
- [ ] Record changed data models, action contracts, migrations, and any new dependencies.
- [ ] Describe known bugs, security risks, architectural decisions, and remaining work.
- [ ] Document how to start/run the feature locally; no invented steps.
- [ ] Capture a stable Git checkpoint once changes are reviewed (or explain why no commit was made).
- [ ] Name the next **specific** task; do not automatically start another session's milestone.

### End-of-session message to Bionic

> Stop after verifying this session's acceptance criteria. Update `docs/TASKS.md` with a precise handoff, include the tested commands and outcomes, and tell me whether the next session's prerequisites are met. Do not begin the next session.

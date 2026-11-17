# Network Siege — Bionic Session 01: Multiplayer Foundation

**Goal:** Establish a reusable, server-authoritative multiplayer core with multiple concurrent rooms, variable team sizes, reconnect, role-based projections, and persistent match state.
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

- This is **the session already started** based on the earlier Bionic instruction. Inspect its output before writing anything new; this guide is an audit/continuation checklist, not permission to scaffold the same app twice.
- The design plan's **Milestone 0** documentation and **Milestone 1** multiplayer core belong here. If the repository already has documents, update rather than replace them.
- Do **not** implement a temporary one-player game and promise multiplayer later; create the scalable room/team abstraction now.

## Implementation tasks

### A. Document architecture before changing code

- Inspect the repo, identify package manager and existing code, and write/update `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, `docs/GAME_RULES.md`, `docs/SCENARIOS.md`, and `docs/TASKS.md` without overwriting established choices.
- Use a TypeScript monorepo (or existing equivalent), organized as `apps/web`, `apps/server`, `packages/shared`, `packages/simulation`, `packages/content`, `database`, `tests`. Keep privileged simulation internals **server-only**.
- Record client/server trust boundaries and draft the action-envelope/projection contract; distinguish real website accounts from fictional Linux users.

### B. Implement multiplayer primitives

- Build a minimal React page with lobby creation/joining, role selection, room capacity, ready/start state, and a neutral placeholder network view.
- Build a Node.js HTTP + Socket.IO server with per-room state and **configurable** red/blue seat counts (not a hard-coded 1v1). Represent spectators/admins with separate, initially conservative permissions.
- Define typed, schema-validated action envelopes: request ID, room, action kind, validated payload; **derive user identity/team/role from authenticated server session, never from client-supplied claims**.
- Apply a single authoritative action processor per room. Serialize simultaneous changes and attach monotonically increasing state versions to accepted outcomes.
- Make server own match seed, phase, deadline and outcomes. For now use a harmless dummy command that mutates only fictional state.
- Send team-specific **projection** events, not the whole match state; avoid emitting hidden objectives or secret seeds to browsers.

### C. Persistence, reconnect and cleanup

- Store users/sessions (or restricted test identities), rooms, membership, match metadata, snapshots, and ordered action/event records with **SQLite**. Use migrations; keep connection and database operations bounded and parameterized.
- Recover a reconnecting player's team and room from their authenticated identity, not their old socket ID. Handle stale/disconnected connections and room expiration.
- A server restart must restore a committed match deterministically or end it explicitly under a documented policy—never silently invent new state.
- Add invite-only local dev access. Bind the server to localhost during development; do not configure a public tunnel yet.

### D. Developer ergonomics

- Add `README.md`, `.env.example` (no actual credentials), package scripts, basic integration test helpers, logging, and a local run procedure.
- Document which module is allowed to mutate match state, how it persists state, and how to test with multiple browser sessions.

## Acceptance tests — do not mark complete without evidence

- [ ] Create **two rooms simultaneously**; neither receives the other room's events or state.
- [ ] At least two blue participants and one red participant can join one test room; capacity remains configurable.
- [ ] A participant cannot impersonate another team or modify scores, clock, seed, or role via forged socket payloads.
- [ ] Reconnection preserves room membership and state without duplicating actions.
- [ ] Two concurrent edits to the same dummy state resolve in a documented order, with stable versions.
- [ ] The server restarts and correctly restores/terminates an unfinished room according to its documented policy.
- [ ] No real shell commands are run from in-game inputs; no privileged state is bundled into the browser.
- [ ] Tests, build, and type-check results are recorded in the handoff.

## Scope limits and common failure modes

- Don't add advanced virtual Linux, attack routes, or detailed UI polish in this session. A placeholder virtual network is enough.
- Don't treat Socket.IO room membership alone as authorization: check identity and permission **on each action**.
- Don't store active shared game truth in browser local storage or independent mutable text files.
- If parts of Milestone 1 exist already, **test and finish gaps**, don't recreate them.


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

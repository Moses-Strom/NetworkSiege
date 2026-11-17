# Network Siege — Bionic Session 07: Security Testing, Performance & Private Alpha

**Goal:** Verify server security, match integrity, restart recovery, resource usage, and invite-only deployment safety without exposing the developer’s personal computer unnecessarily.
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

- Sessions 01–06 have produced a working multiplayer-only game and recorded handoffs. Review every open risk in `docs/SECURITY.md` and `docs/TASKS.md`.
- Read the master plan's Sections 7–9, 12–14 and Definition of Done; test actual code, not architectural intentions.
- Public launch is **out of scope without separate user approval**. Prefer local testing and an isolated staging environment first.

## Implementation tasks

### A. Threat model and trust-boundary review

- Review every API and Socket.IO event for authentication, room membership, team/role permissions, phase restrictions, object references, schema/size validation, and action rate limits.
- Test malicious game input as untrusted data: terminal injection strings, crafted virtual filenames, oversized payloads, malformed IDs, forged timestamps, repeated/replayed actions, cross-match guesses, and attempts to read secret objectives.
- Confirm terminal input cannot reach host shell, process execution, real filesystem paths, or real network requests. Document a negative test verifying that the host remains unaffected.
- Confirm server secrets, full scenario route lists, authoritative scoring predicates, and hidden state are not bundled into browser JavaScript or exposed by debug APIs.
- Prevent HTML/script injection in log content, virtual file names, player display names and chat if present.

### B. Consistency, reliability and persistence

- Verify serialized per-room action commit, action deduplication, event order, proper replay/snapshot recovery, and timer survival across restart/reconnect.
- Test disconnects during attacks, service edits, objective reassignment, hold evaluation and match expiry.
- Include deterministic tests for race conditions: simultaneous route exhaustion, blue remediation at objective deadline, two teammate policy edits, and duplicate Socket.IO retries.
- Run schema migrations against temporary DBs, verify backups/restores, set event retention and inactive-room cleanup limits.

### C. Measure resources on an ordinary PC

- Add metrics for active players/sockets/rooms, memory usage, CPU use, action-processing latency, SQLite write duration, and room teardown.
- Load-test a **small private alpha** with multiple rooms and varied team sizes; avoid external attack traffic or stress against systems you don't own.
- Compare measurements to the provisional 1–2 core / 1–2 GB planning budget; report observed limits rather than promising capacity.
- Improve event-driven scheduling, snapshot intervals, indexing and bounded event history if measurement reveals bottlenecks.

### D. Secure deployment plan (do not deploy automatically)

- Document a production build and local-only binding (`127.0.0.1`) as the safe default. Run the game under a dedicated non-admin OS account with restricted project/database paths.
- Prepare an **optional** invite-only HTTPS/WSS gateway such as Cloudflare Tunnel, but do not enable it without the user's approval and review of account/domain requirements.
- Require real session authentication (not just an invite code), private room visibility, administrative shutdown controls, secret management, logging, backup/restore, and a documented incident/rollback plan.
- Check dependencies for known vulnerabilities, update lockfile, verify no dev endpoints/admin consoles are public, and implement safe shutdown of rooms.
- A separate machine or managed host remains preferable for any wider public beta. A tunnel reduces port-forwarding exposure but is not a security guarantee.

### E. Private-alpha validation and release notes

- Create `docs/PRIVATE_ALPHA_CHECKLIST.md`, `docs/OPERATIONS.md`, `docs/SECURITY_REVIEW.md` and `docs/PERFORMANCE_RESULTS.md` based on actual results.
- Run a private test end-to-end with Normal and Hard difficulty and multiple participants on both teams, including red objective exhaustion/reassignment, breach, detection, and blue recovery.
- Record a clearly scoped 'ready for invitation-only testing' decision or a blocker list—no blanket claim of absolute security.

## Acceptance tests — do not mark complete without evidence

- [ ] Cross-room and cross-team reads/writes fail authorization checks, including after reconnect and on spectators.
- [ ] Forged scores/clocks/objective states, replayed action IDs and invalid command strings cannot alter trusted state.
- [ ] No player input triggers real host shell execution, filesystem escape, external traffic, or arbitrary code evaluation.
- [ ] Database restart/recovery does not lose committed match state or duplicate victory/score events.
- [ ] Normal and Hard scenarios play end-to-end across variable team sizes and multiple rooms.
- [ ] Performance/resource results are **measured** and recorded for at least a modest concurrent-room test.
- [ ] Production build can run locally with no unauthorized public port exposure; safe shutdown and backups documented.
- [ ] Private-alpha readiness report explicitly lists unresolved findings and required mitigations; actual public deployment only with approval.

## Scope limits and common failure modes

- Do not run a public penetration test or expose intentionally insecure real services from the developer's home PC.
- Do not interpret passing unit tests as proof of absolute security. Use careful invite-only release gates and independent review when feasible.
- Keep the game free of per-room VMs, arbitrary shell access, and real attack execution unless the user explicitly redesigns the product and separately evaluates security impact.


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

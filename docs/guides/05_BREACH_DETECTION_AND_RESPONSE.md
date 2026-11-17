# Network Siege — Bionic Session 05: Breach Detection, Investigation & Recovery

**Goal:** Implement the non-instant-win compromise lifecycle, believable in-world evidence, Normal/Hard warning behavior, and independently verified blue containment and recovery.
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

- Objectives/routes and their authoritative attempt history are implemented (Session 04).
- Simulated Linux identities, services, files, logs and network policies are implemented (Sessions 02–03).
- Review plan Sections 2–4, 5.1, 5.3, 9, 13 and 15; especially separation of *initial entry*, *live unauthorized access*, *root cause*, and *objective completion*.

## Implementation tasks

### A. Breach state machine

- Model explicit states/transitions equivalent to `not_breached` → `access_established` → `objective_in_progress` → `contained`/`objective_confirmed` → `recovered` as appropriate; define legal transitions and timestamps.
- Track separately: entry method/affected fictional identity, unauthorized sessions, any unauthorized configuration changes, weakness still open/closed, objective progress, hold deadline, and related evidence.
- **Initial access never grants an immediate win.** Red success requires the objective's server-checked completion and any required hold/response period.
- Correcting an entry weakness does **not** automatically revoke established fictional unauthorized sessions; revoking sessions does **not** automatically fix the weakness. Full containment/recovery checks both.

### B. Event and telemetry pipeline

- Add ordinary activity, benign anomalies, and controlled scenario-derived events. A trusted append-only event history records *what happened*; virtual log sources expose only what configured collection/visibility supports.
- Model log retention, missing sources, delayed visibility where justified, and player-configured detection rules. Don't let game UI automatically expose hidden adversary state.
- Store evidence with fictional timestamps, host ID, actor context, source type, severity and references while keeping secret adjudication data server-only.
- Keep real application security logs and simulated game telemetry **strictly separate**.

### C. Investigation workflows and response

- Let blue search/filter supported virtual log views, correlate events, submit evidence-linked findings, and take bounded virtual containment actions: adjust access policy, revoke fictional sessions, correct virtual permissions, restore service health.
- Make investigation progress depend on verifiable milestones (relevant evidence and effective actions), not merely clicking 'Investigate' or 'Patch'.
- Update health and scoring components through existing domain evaluators; blue can lose availability if remediation breaks required service dependencies.

### D. Difficulty and reveal rules

- **Normal:** show a generic prominent breach warning on server-confirmed unauthorized activity; it does *not* name the affected host, route, or root cause. Respect reduced-motion preferences.
- **Hard:** do **not** send/render an omniscient breach notification. Ordinary in-game telemetry and player-authored detections still work.
- **Both:** red objective exhaustion and reassignment notifications remain. Formerly hidden root-cause detail may be revealed in **post-match debrief**, not during live play.
- Persist event order and timestamps for a faithful after-action timeline.

## Acceptance tests — do not mark complete without evidence

- [ ] Red initial access does not instantly end the match; hold/deadline conditions are server-validated.
- [ ] Blue can stop a red objective by correcting the weakness **and** revoking remaining unauthorized access while preserving required services.
- [ ] Weakness corrected but an existing unauthorized session remains: server does not claim full containment.
- [ ] Session revoked but root cause open: game does not report permanent remediation.
- [ ] Normal displays a generic breach banner only on verified breach; Hard suppresses it even when server knows of a breach.
- [ ] Player-configured detections work in Hard mode; an absent log source produces no omniscient substitute.
- [ ] Evidence and hidden state are properly scoped to team; post-match timeline is complete and ordered.
- [ ] Timers and concurrent defense/attack events yield one deterministic result.

## Scope limits and common failure modes

- Don't treat every unusual event as proof of compromise; include benign traffic and false positives in curated scenarios.
- Don't inject 'unbeatable malware' or fabricate surprise access after blue secures all prerequisites.
- Preserve unbiased server-side evidence for scoring/debrief without letting clients retrieve it early.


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

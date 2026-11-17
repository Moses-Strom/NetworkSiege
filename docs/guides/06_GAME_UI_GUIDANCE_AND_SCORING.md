# Network Siege — Bionic Session 06: Game Interface, Guidance & Scoring

**Goal:** Turn the working multiplayer simulation into a coherent competitive experience, with role-limited UI, Normal-mode guidance checkmarks, service availability and incident scoring, and usable match debriefs.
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

- All previous gameplay domains should exist: multiplayer rooms, virtual Linux/network actions, red objective transitions, compromise/recovery and evidence.
- Read the master plan's Sections 2–5, 10, 12 (Milestone 5), 13 and 14. Do not redesign server contracts for visual convenience.
- Team views must be computed from server-authoritative state; the browser never invents scores or checkmarks.

## Implementation tasks

### A. Browser interface and interaction design

- Build a responsive match shell: topology/inventory, selected host, simulated terminal via xterm.js, service health, log search, objective panel, team members, global clock and scoreboard.
- Provide blue panels for virtual files, users, policies, service control, events and evidence-linked investigations; red panels for assigned objective, permitted high-level actions, attempts and progress.
- Add lobby/room team management, reconnect/refresh flow, clear server error/permission messages, and match-end debrief. Design for 2–8 total initial test users but keep capacities configurable.
- Render useful distinctions between **true state** (server-held), **player knowledge** (projections), and **hypothesis** (investigation notes). No all-knowing map revealing hidden routes.

### B. Difficulty-specific guidance

- **Normal blue checklist:** inspect assets/required services, review identities/privileges, review exposed services and firewall, establish visibility, preserve uptime, investigate meaningful evidence, verify containment/root-cause remediation when relevant.
- **Normal red checklist:** understand goal and scope, review available intelligence, attempt meaningful routes, verify results, reach/maintain assigned objective.
- Checkmarks must be computed **server-side from verified predicates** (e.g. evidence-linked finding or reviewed account state), not by clicking a checkbox. They should guide outcomes broadly, without disclosing exact paths, commands or hidden flaws.
- **Hard:** no checklist or automatic breach banner; retain normal tool results, required business briefing, objective, in-world player-created detections, and mandatory red objective-exhaustion notice.
- Provide accessible alternatives to flashing warning, keyboard navigation, legible terminal text, and feedback not dependent solely on color.

### C. Deterministic scoring and match results

- Use a scoring policy interface rather than fixed UI arithmetic. Start with categories: service availability, verified blocked objectives, incident handling, containment, root-cause remediation, and evidence quality.
- Decide win/tie policy explicitly with the user's approval if not specified. Store provisional values in documented scenario settings rather than silently fixing defaults.
- Maintain availability from authoritative service health evaluations over time. Disabling all services must lose meaningful points.
- Deduplicate objective awards, record exact reasons for score changes, and ensure a single server-owned timer throughout objective reassignment.
- Debrief only after match end: chronological event timeline, supported evidence, protected/compromised states, important decisions and follow-up training suggestions. Do not reveal red secrets to blue while match is active.

### D. Concurrency and polish

- Present who changed a virtual policy only when permitted by the team's visibility; resolve concurrent edits using server ordering/version.
- Add basic localization readiness, typography/contrast/reduced motion, loading/error states, and informative guidance for unsupported virtual Linux commands.
- Test with multiple browser windows/users and different viewport sizes.

## Acceptance tests — do not mark complete without evidence

- [ ] A complete match can be played **through the browser** by multiple members on both teams; views remain scoped to roles.
- [ ] Normal checklist checkmarks appear only after verified corresponding actions; they do not reveal hidden vulnerabilities.
- [ ] Hard mode has no checklist/automatic breach warning; mandatory red objective-switch notification still works.
- [ ] Clock, objective, health and score are synchronized for teammates and persist after reconnect.
- [ ] Wrong firewall changes cause visible, correctly scored business service outages.
- [ ] The same in-game event cannot award points twice; scores can be explained from server event history.
- [ ] Debrief is available after the match, not as a hidden-state leak during play.
- [ ] Terminal and major flows are keyboard accessible, warnings support reduced motion.

## Scope limits and common failure modes

- Do not make the game 'realistic' by adding a genuine OS shell, embedded SSH gateway, or actual vulnerable servers.
- Cosmetic progress is never evidence of a successful security change: the canonical match engine decides.
- Avoid introducing arbitrary pay-to-win upgrades or hidden bonuses that undermine technical reasoning.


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

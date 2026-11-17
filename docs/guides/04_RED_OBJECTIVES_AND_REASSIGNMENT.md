# Network Siege — Bionic Session 04: Red Objectives, Routes & Reassignment

**Goal:** Build a data-driven, multiplayer-safe red objective engine whose fictional routes have testable technical prerequisites, and switch objectives only when every eligible route was tried and is verified blocked.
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

- Virtual hosts, service reachability, identities/permissions, virtual command results, and persistent match state work.
- Read the master plan's Sections 3–4, 6, and 13; the **objective-switching rule is nonnegotiable**.
- Keep red actions conceptual and inside the game. No runnable real-world intrusion code or real targeting.

## Implementation tasks

### A. Scenario catalog and objective definitions

- Create a versioned, curated JSON/YAML objective catalog. Each goal defines **server-evaluated success predicates**, hold window if applicable, eligible routes, prerequisites, blocker conditions, possible evidence, red-visible operation choices, and safety constraints.
- Use documented high-level classes such as exposed access paths, overly broad authorization, and previously compromised fictional accounts. Model fictional prerequisites that blue can genuinely correct; do not add invisible 'guaranteed success' paths.
- Each objective should support **multiple legitimate pathways** when the chosen network supports them, but do not invent vulnerabilities purely to force a path.
- Validate scenario references against actual generated hosts, identities, listeners and policies. Test initial plausibility and balanced objective deck composition.

### B. Shared red-team action flow

- Red selects allowed *simulated operations*, each validated by room membership, red role, match phase, current intelligence, objective, and current fictional state.
- Maintain shared **team** objective progress across multiple red participants; serialize changes to avoid duplicated credit or concurrent reroll abuse.
- Record a meaningful attempt only if it addresses an eligible route with the required prerequisites to count as an attempt. Invalid spam, duplicates and unrelated input do not count.
- Maintain hidden route states: `untried`, `in_progress`, `blocked_by_defense`, `temporarily_unavailable`, `completed` (or a documented equivalent). Keep route identities private unless legitimately learned.
- Do not show route enumeration, blocker secrets, or blue-only configurations to the red client merely to implement progress.

### C. Exhaustion and automatic objective switch

- After relevant events, re-evaluate all eligible routes against **current** canonical state. Distinguish truly blocked routes from temporary failure, lack of intelligence, cooldown, or internal error.
- **Switch only if:** (1) every eligible route was meaningfully tried, (2) every route is *currently* verified blocked by defensive state, (3) none is in-progress/successful, and (4) the stabilization period has elapsed.
- Award verified defense credit to blue and assign another coherent objective from a finite prevalidated deck. **Keep global `endsAt`, current time, existing defenses, existing files, service state, and event history unchanged.**
- Notify red in **Normal and Hard**: 'Current objective exhausted; new objective assigned; remaining time unchanged.' Do not reveal why/how each route was blocked.
- If the deck is exhausted, resolve under a documented match rule rather than looping endlessly. Repeated invalid attempts cannot trigger objective cycling.

### D. Normal/Hard objective UI contracts

- Both modes present their basic objective and valid operation controls. In Normal, provide **broad, non-spoiler, server-verified guidance milestones** for red and blue. Hard omits checkmarks and tutorial guidance, but retains objective and normal tool feedback.
- Implement team-scoped objective change events and tests that no hidden path data is transmitted.
- Document red objective and route schemas in `docs/SCENARIOS.md` with a non-operational example.

## Acceptance tests — do not mark complete without evidence

- [ ] At least one supported scenario offers multiple distinct fictional routes to the same objective.
- [ ] If blue blocks **all** eligible routes and red meaningfully tries **each**, the server reassigns exactly once and `endsAt` remains unchanged.
- [ ] One untried route prevents the switch even when all blocked; one viable, in-progress, or temporarily unavailable route also prevents switching.
- [ ] Replayed/invalid attempts and multi-red concurrency cannot farm reassignments or blue credit.
- [ ] Switched objective never undoes prior blue hardening or creates a magical new weakness.
- [ ] Red receives the objective-exhausted notice on both difficulties; neither client receives secret route predicates.
- [ ] No objectives require real network access, host shell, or external target traffic.

## Scope limits and common failure modes

- Avoid predetermined success/failure RNG for technical prerequisites: actual fictional state should determine outcomes.
- A newly generated objective need not be guaranteed exploitable; rewarding blue's strong defense is a feature, not a bug.
- Don't hard-code scenario logic into UI components or per-room singleton globals.
- No real exploit payloads, credential theft, or executable intrusion scripts; keep red activities bounded game operations.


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

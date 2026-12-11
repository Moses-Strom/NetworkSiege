# Network Siege — Bionic Session 03: Virtual Linux Filesystem & CLI

**Goal:** Give multiple blue teammates a realistic but explicitly bounded Linux-style CLI backed only by the fictional network, accounts, files, processes, logs, services, and permissions.
**When to use:** Open this in a new Bionic session after the prior session's deliverables are verified; **Session 01 may be used to continue or audit work already in progress.**
**Scope:** Multiplayer-first fictional red-vs-blue browser game; no VM, real attacker runtime, or actual player shell.


> **Project authority:** `NETWORK_SIEGE_GAME_DESIGN_AND_IMPLEMENTATION_PLAN.md` is the product source of truth. These session guides divide its implementation into focused jobs; they do not supersede it. Explicit later user decisions take precedence. Treat uncertain design choices as open, record provisional defaults, and do not silently convert them to permanent requirements.
>
> **Safety boundary:** Everything players type into an in-game Linux terminal is **data**, never a host command. All hosts, accounts, files, firewalls, attack routes, and telemetry are simulated. No real exploitation, external target access, arbitrary shell execution, or public deployment is part of these tasks.
>
> **Workflow:** One Bionic project, one shared Git repository, one working session at a time (unless separate worktrees/branches are intentionally used). The agent may use its own development tools to install approved dependencies, run tests, and edit repository files; *player-supplied game commands must never execute those tools.*


## Alpha 0.14 nano availability

If the console becomes unavailable while nano is open, the editor shows its pending text in read-only mode. When the console returns, editing resumes if the file is writable. If a restart expired the editor handle, reopen the same file and use the explicit draft restore when offered.

Save writes the virtual file. Follow the terminal reply and the unit's help to apply changes that require reload or restart. Confirm the effective service state after applying the change.

## Alpha 0.13 command reference

- `help` and `help topics` show the concise reference. `help ALL` lists the commands supported in the current console. Use `help ALL 2` when prompted to continue. The spelling of `help ALL` is case-insensitive. `help COMMAND`, `man COMMAND`, `help --search KEYWORD`, and `help next` remain available.
- `tcpdump -i eth0 icmp dst host 192.0.2.60` selects an interface and filters by destination address. `tcpdump -i eth0 udp dst port 53 --since 30 -c 5 --summary` summarizes up to five matching records from the last 30 simulated seconds. `src` and `dst` qualify `host` or `port`. An unqualified filter matches either endpoint. Use `help tcpdump` for bounds and permissions.
- `nano /tmp/notes` opens or prepares a virtual text file. Ctrl+O saves, Ctrl+X exits, Ctrl+K cuts a line, Ctrl+U pastes it, Ctrl+W searches, and Ctrl+G opens editor help. The editor also has touch controls and confirms discard of unsaved changes. Saves are limited to 4,096 bytes and fail if a newer write changed the file. Reopen it to compare your draft with the current version.
- On a supported Blue console, `sudo nano /etc/ssh/sshd_config` edits the fictional SSH configuration. `sudo sshd -t` validates the saved file and `sudo systemctl reload sshd` applies it to subsequent virtual connections. The forwarder configuration follows the same save-and-reload pattern. Managed journal, account and resolver files are read-only in nano.

### Alpha 0.13B additions

- `tcpdump` displays visible DNS answers or response errors, HTTP request metadata, service operations and simulated timing when those fields are available. On Red's workstation it reads the requesting player's own observations. An authorized review account can inspect eligible background flows on its current virtual interface. In Blue Monitoring, a collected `SSH-n` or `SHOP-n` reference can narrow the traffic, alert and journal views together.
- To recover an unsaved draft, reopen the same writable file with `nano` on the same Blue base console and browser tab. Choose **Restore unsaved draft** when offered. If the saved revision changed, the editor shows a conflict and lets you discard the draft. Use the ordinary save and service commands when ready to apply the edit. Drafts expire after 15 minutes and are cleared when the client leaves the round or opens a rematch.

## Start-of-session procedure — required

1. Inspect the existing repository and `git status`; do **not** assume prior sessions are complete.
2. Read the **master design plan**, then `AGENTS.md` (if present), `docs/ARCHITECTURE.md`, `docs/GAME_RULES.md`, `docs/SECURITY.md`, `docs/SCENARIOS.md`, and `docs/TASKS.md` where available. Read only feature-specific docs needed for this session after that.
3. Determine actual implementation and tests; compare them against the prerequisites listed below. If a prerequisite is missing, document the blocker and implement the smallest safe dependency rather than inventing a parallel architecture.
4. Present a short work plan and list any new dependencies/commands before installing them. Keep work incremental, with one testable unit at a time.
5. Do not overwrite unrelated changes. Request approval before destructive commands, elevated system changes, changes outside the repository, or external/public exposure.

## Prerequisites and expected starting state

- The multiplayer core and virtual network/service/policy engine must be operational.
- Read Sections 5.1–5.4 of the master plan, especially **Section 5.2.1, CLI Fidelity Contract**.
- The terminal UI is xterm.js; it is a display/input component, not an OS shell.

## Implementation tasks

### A. Virtual filesystem and identity

- Implement a **virtual tree** of directories and files containing content and metadata: owner, group, permissions, modified time, and virtual path.
- Model a few meaningful Linux directories such as `/etc`, `/var/log`, and `/home` with a coherent subset of files. All are stored in the fictional match state.
- Implement virtual users/groups, effective identity, ordinary/elevated permissions, and simulated authorization checks; `sudo` must use virtual authorization only.
- Specify which config files are canonical inputs and when a simulated service reload/restart applies their changes. Treat other files as generated views if appropriate.

### B. Command parser that cannot touch the host

- Define an explicit tokenizer and **allowlisted command registry** returning typed actions/results. Never forward arbitrary strings to `exec`, `spawn`, PowerShell, Bash, shell pipelines, `eval`, native filesystem paths, or external URLs.
- Support authentic Linux syntax for a documented subset, e.g. `pwd`, `cd`, `ls -la`, `cat`, `stat`, `find`, `grep`, `hostname`, `whoami`, `id`, `ss -tuln`, `systemctl status nginx`, `journalctl -u nginx`, and a bounded `ufw status/allow/deny` subset.
- Support service controls (`start`, `stop`, `restart`, `enable`) and bounded account/permission changes **only after** adding corresponding virtual-state rules and permissions.
- Return structured stdout/stderr, exit code, state events, and explicit errors for bad options, missing paths, inaccessible files, and unsupported features. Don't fake success.
- Decide whether command chaining, pipes, redirection, and editors are unsupported initially; reject rather than sending them to a real shell. Avoid promising full Bash fidelity.

### C. Multiplayer terminal integration

- Connect xterm.js to session-scoped virtual cwd and identity; execute each command via the authenticated room action handler.
- Ensure two players can inspect one host and make conflicting changes with serialization and a clear actor/time history.
- Keep unauthorized virtual files, secret scenario state, and red-only details out of any blue-side output unless permitted by in-world visibility.
- Couple `ufw`, `systemctl`, and displayed service/listener state to the same canonical evaluation engine built in Session 02.

### D. Fidelity documentation

- Create `docs/CLI_SPECIFICATION.md`: commands, supported arguments/flags, outputs, permission model, known deviations from actual Linux, and command-to-state mapping.
- Add tests for realistic command behavior, missing/unsupported options, no host side effects, and responses after configuration changes.
- Label player onboarding as **educational Linux CLI simulation** (limited command coverage).

## Acceptance tests — do not mark complete without evidence

- [ ] `ls`, `cd`, `cat`, `id`, `systemctl status`, `journalctl`, and `ufw status` read canonical fictional data, with consistent results.
- [ ] A permitted firewall policy change updates `ss`/network connectivity/health as appropriate; different views do not contradict one another.
- [ ] A non-privileged virtual user cannot edit restricted virtual configuration; an authorized admin can.
- [ ] An unsupported or malformed command returns a useful error without any real OS/network/process action.
- [ ] `../` and crafted virtual paths cannot escape the match's virtual filesystem or read real host files.
- [ ] Two concurrent players cannot duplicate or corrupt virtual actions; per-session `cwd` does not leak between users.
- [ ] Tests demonstrate actual syntax fidelity for the supported subset and clearly document limitations.

## Scope limits and common failure modes

- **Never** launch real CLI tools for a player's virtual command. Developer shell/test access is separate from in-game terminal input.
- Do not claim the simulation supports arbitrary Bash, sudo, shell pipes, file editors, or real Linux semantics beyond the tested subset.
- Keep data structures modular enough that a simulated Windows filesystem/PowerShell adapter could be added later; Windows does **not** inherently require VMs when it is simulated.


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

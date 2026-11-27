# Network Siege Beta 1.0 release candidate

**Release decision — HOLD as of 26 November 2026.** Trusted LAN and private HTTPS verification on two physical devices, the private restore operator drill, human playtesting, and keyboard, clipboard, and touchscreen checks remain mandatory. [Operator and playtest guide](BETA_RC2_VALIDATION.md) · [RC3 security and release packaging](BETA_RC3_SECURITY.md)

## Release notes

Network Siege runs server-authoritative Red-versus-Blue matches in three fictional networks. The core release includes rooms, roles, preparation, timed play, scoring, match history, rematches, and SQLite recovery. Small Business Portal covers a web service and its dependencies. Corporate Enterprise adds directory and management workflows. E-commerce Infrastructure adds checkout, inventory, and notifications. Beginner provides a step-by-step operations checklist, Intermediate uses shorter guidance, and Advanced removes that checklist.

The terminal interprets a bounded command set against fictional hosts. Virtual networking, logs, and the historical Debian, Ubuntu, and Rocky Linux package exercises share that simulation. Package installation, activation, and verification are separate actions. Team Operations supports tasks, investigations, notes, and shared discoveries. The server scopes these records to the appropriate team during play and to original teammates in the archive. [Scenario reference](OPERATIONAL_SCENARIO.md) · [Maintenance catalog](CVE_CATALOG.md)

The release candidate treats the kernel maintenance profile, E-commerce detection rules, and retained event replay as experimental playtest areas. Replay presents captured observations and score and uptime samples. Full past device state, terminal transcripts, and discarded journal entries are outside the replay format. Quantitative game balance and deployment capacity are still under evaluation.

## Install, host, and play

1. Install Node.js 26 and use the checked-in package locks to set up the shared, backend, and frontend packages. Build the backend and frontend, then start the backend and visit `http://127.0.0.1:3001` in a browser. For authorized remote guests, use the invite-only HTTPS procedure and a dedicated playtest database. [Installation and launch](../README.md#getting-started) · [Private hosting and invitations](../README.md#invite-only-private-testing-over-tailscale-serve)
2. The host creates a room, selects a scenario, difficulty, preparation time, and match duration. Guests redeem individual private invitations and join the assigned room. Players select Red or Blue, mark themselves ready, and wait for the host to start. Spectators can observe with restricted visibility. Generate a guest recovery code while the session is valid and store it privately. [Guest recovery and lobby seats](../README.md#guest-recovery-lobby-seats-and-archives)
3. Use Overview for the brief and Network to inspect authorized devices. Run `help` in an available terminal and use `pwd` to confirm its location. Blue uses Services and Monitoring to verify service health and investigate evidence. Save team assignments and evidence in Team Operations. Check Scoring for the match record and Match History for authorized debriefs after play. [Workspace and team operations](../README.md#alpha-08--team-operations) · [Archives and rematches](../README.md#alpha-04c--match-history-and-rematches)
4. If a connection drops, return in the same browser tab and let the client reconnect. Use the guest recovery form in a fresh tab if the normal credential is unavailable. Contact the host for a replacement invite if the original was consumed without delivery or was revoked. For startup failures, check the bound address, port, mode, database path, and private HTTPS origin. Keep database files and invitation markers private. [Backup, restore, and startup diagnostics](PERSISTENCE.md#back-up-and-restore)

## Acceptance matrix

Statuses are **Passed**, **Failed**, **Partially verified**, **Not tested**, and **Blocked**. Scope is stated per row. A loopback test can pass while its deployment gate remains blocked.

RC3 verification date is 26 November 2026. **Prior baseline** identifies inherited browser, workload, and simulation results where applicable.

| Requirement | Status | Evidence and environment | Date | Remaining work | Blocks release now |
| --- | --- | --- | --- | --- | --- |
| Builds and automated regression | Passed | Windows/Node 26.13.1. Shared, backend and frontend builds and TypeScript checks passed. Backend 318 tests across 24 suites. Frontend 20 tests. Git whitespace check passed. | 26 Nov 2026 | Rerun against any subsequent changes. | No |
| Complete matches across all scenarios and difficulties | Passed | Nine loopback real-client pairings reached debrief and archive in the persistence suite. | Prior baseline | Human acceptance has its own gate below. | No |
| Hidden objectives and room/team isolation | Passed | Loopback real clients and domain tests cover role projections, opposing team writes, archive membership and stale round IDs. | Prior baseline | Check opposing-team visibility on the deployed build. | No |
| Authentication, recovery, revocation and host succession | Passed | Local private Socket.IO and SQLite coverage includes one-time invitations and recovery codes, invalid or revoked sessions, socket replacement and authorized standby takeover. | 25 Nov 2026 | Verify the same behavior over private Serve. | No |
| Non-gameplay request budgets | Passed | Loopback HTTP and real Socket.IO tests cover limits, malformed requests, failed auth, shared-peer players, reconnect, private invitations, recovery retries, room creation, archives, and admin operations. | 26 Nov 2026 | Observe effects of shared proxy peer addresses during private deployment verification. | No |
| Error and denial behavior | Passed | Isolated HTTP, Socket.IO event and handshake failures return `internal_error` with sanitized operation logs. Durable write failures still terminate without acknowledging success. | 26 Nov 2026 | Exercise operator-visible failure behavior on the deployed build. | No |
| Terminal confinement | Passed | Source routes supported input through virtual state. Local domain and routing coverage checks unsupported syntax and unauthorized destinations. | Prior baseline | None for this scope. | No |
| SQLite recovery, authorized archives and older formats | Passed | Local process and real Socket.IO tests exercise failed writes, rollback, restart, archive completion and permissions, pagination, retention and legacy migration. | 25 Nov 2026 | Check the physical deployment restart and archive workflow separately. | No |
| Offline private backup and restore | Partially verified | The local process drill restores using newer markers and verifies consumed and revoked invites, old and rotated credentials, recovery-code restrictions, historical membership, and cross-room denial. | 26 Nov 2026 | Run the operator drill on the private deployment and reconcile identity changes before opening ingress. | Yes |
| Team Operations recovery | Passed | Loopback scenario suites cover team delivery, concurrent edits, retries, evidence, restart, archive access and rematches. | Prior baseline | Check teammate delivery between physical devices. | No |
| Monitoring and retained replay | Partially verified | Local automation covers evidence, forwarding and detection. Chrome and Edge smoke covered the workspace and Edge exercised archived seeking. | Prior baseline | Exercise filters and replay controls during usability checks. Full state replay is outside this release. | No |
| Vendor-versioned maintenance | Passed | Domain and local real-client coverage includes Debian OpenSSH/kernel, Ubuntu curl and sudo, and Rocky OpenSSH. | Prior baseline | Observe player understanding during playtesting. | No |
| Desktop production browser smoke | Passed | Headless Chrome and Edge completed three production scenario tests. Layout checks covered four emulated widths. | Prior baseline | Run keyboard and clipboard checks in an interactive browser. | No |
| Keyboard, clipboard and visible focus | Partially verified | Source and earlier production smoke cover inline input styling, history and tabs. Physical interaction checks are pending. | 25 Nov 2026 | Run the keyboard and clipboard checklist, including terminal focus and reconnect. | Yes |
| Physical touchscreen and mobile keyboard | Not tested | Production viewport emulation is the only mobile-sized evidence. | 25 Nov 2026 | Test on a physical touch device. | Yes |
| Sustained loopback multiplayer load | Passed | Prior Windows runs completed 10- and 30-minute workloads with 12 clients, restart and rematches. | Prior baseline | Keep as a loopback baseline. | No |
| Target private capacity and reconnect churn | Not tested | The 12-client loopback run supplies a starting point. There is no target-host result. | 25 Nov 2026 | Observe reconnect churn at planned tester counts and set a deployment capacity before widening access. Capacity above the initial tester group is nonblocking. | No |
| Two physical devices on trusted LAN | Blocked | LAN mode and build routing were checked in source. No second physical device was available during RC2. | 25 Nov 2026 | Run the Windows trusted-LAN checklist and record WebSocket, sync, restart, recovery and archive evidence. | Yes |
| Two physical devices over private HTTPS | Not tested | RC3 verified private access and origin handling with disposable loopback clients. | 26 Nov 2026 | Developer-managed deployment check for approved access, HTTPS, WebSocket, invitations, revocation, reconnect, and archive permissions. | Yes |
| Deterministic competition and balance | Partially verified | Local baseline verifies availability scoring, objective/recovery transitions and bounded awards. | Prior baseline | Use human sessions to assess fairness and decide whether multi-seed comparison is needed. | No |
| Human playtesting | Not tested | The nine-cell session grid and feedback form are ready. There are no human results in this report. | 25 Nov 2026 | Complete and review the nine human scenario/difficulty sessions. | Yes |
| Clean release package | Passed | Local RC3 tar inventory and content hashes matched 56 allowlisted files, including the inventory itself. An extracted candidate served the health response, HTML, and every manifest asset. Two real Socket.IO clients created and joined a room using disposable SQLite. | 26 Nov 2026 | Repeat verification for any rebuilt archive. Verify installation and play on the target host. | No |
| Release notes and known limitations | Passed | This report, operator guide, README and persistence guide document scope, workflows and evidence gaps. | 25 Nov 2026 | Update the release decision when the required results are recorded. | No |

## Security and data integrity findings

- Invitation redemption and guest recovery are Socket.IO handshake operations. Recovery-code issue, guest/session creation, room creation, archive reads, seat release, host succession, and rematch are Socket.IO events. The archive maintenance CLI is offline. There are no separate Express endpoints for these operations.
- The server derives role from the authenticated room roster and matches live actions to the active socket. Private packet handling also binds the credential and room to the invitation grant. Before projection, outbound updates revalidate the recipient's credential. Historical reads use original participant membership and private room scope.
- Request budgets now cover HTTP, namespace admission, malformed event packets, failed authentication, invitation redemption, guest creation and recovery, room creation, archive retrieval, lobby reads and writes, and administrative actions. Verified guests have independent action budgets across sockets. Fresh admission and HTTP use the actual transport peer address, which may be shared behind a private reverse proxy. [Request limits and tuning](BETA_RC3_SECURITY.md#request-limits)
- Unexpected HTTP and Socket.IO errors use a generic message and stable category. Server request logs identify the operation without exception messages, credentials, paths, topology, or team records. Expected authorization and gameplay denials retain their public messages.
- SQLite snapshot rollback cannot reconcile credential changes on its own. Retain current invite markers and revoke original grants for retired credentials or recovery codes before reopening ingress. [Restore procedure](PERSISTENCE.md#back-up-and-restore)
- SQLite deliberately uses a rollback journal in `DELETE` mode with an exclusive writer and `synchronous=FULL`. A zero-sized or absent WAL is expected. The historical membership index supports paged reads. Archives grow until an operator chooses to prune, and an open room protects all its associated archives from pruning. [Storage and retention](PERSISTENCE.md)

## Fixed defect

A transient transport failure cleared the invitation before Socket.IO's retry. The frontend now keeps the pending invitation in memory while the transport retries, drops it on rejection or handoff to guest recovery, and displays retry status. A regression test reproduced the missing invitation before the fix and verifies both retry and rejection after it.

## Gameplay observations

Across 27 offline idle rounds with 55 seconds of Attack time, the three scenarios and three difficulty levels all ended 60–0 in Blue's favor with 100% required-service uptime. Each pairing used the same three fixed seeds, `baseline-a`, `baseline-b`, and `baseline-c`. This is the expected service-availability baseline. Separate scenario tests exercise successful fictional objectives, response-window recovery, maintenance verification and scoring; they provide no estimate of human win rates. Score differences by clock time, recovery delay, and maintenance awards are suitable inputs for the human sessions below. No historical rules or score constants were changed.

With seed `baseline-a`, a 10-second Blue-initiated service outage starting five seconds into Attack produced the same result at each difficulty. Stopping and restarting the portal affected one required service, yielding 56 availability points and a 1-point self-disruption penalty. The equivalent intranet outage affected one required service, yielding 58 points and a penalty that rounded to zero. The catalog database outage affected four required services, yielding 55 points and a 1-point penalty. Every affected service finished at 81.8% uptime and returned to available on restart. The comparison shows how the dependency graph, the number of scored checks, and rounding change the score impact of a maintenance window. Use that difference in the human fairness review.

The automated baselines are repeatable in `backend/src/simulation/operational.test.ts`. The real-client lifecycle matrix and backup restore drill are in `backend/src/persistence.test.ts`.

## Production browser verification

Headless Chrome and Edge used separate Red and Blue browser contexts against a compiled backend with a temporary SQLite database. Both completed Small Business Portal at Beginner, Corporate Enterprise at Intermediate, and E-commerce at Advanced. The smoke tested joining, ready state, phase transitions, the inline terminal with no bottom border, command history, additional terminal tabs, Monitoring, Team Operations, the archived debrief and rematch creation. The Network view fit 390, 820, 1280 and 1920 px with reduced-motion emulation. The final Edge run also asserted WebSocket upgrades, persisted a team task, and sought in archived replay. The nine-pairing Socket.IO suite supplies the remaining difficulty coverage.

For the remaining manual review, use both players' workspaces at each test width. Navigate from the lobby to an active terminal with Tab and Shift+Tab. Verify a visible focus indicator, character navigation and selection, clipboard round trips with sample text, unique and multiple completions, history recall, and independent scrollback after switching tabs. Open and close an authorized virtual SSH session. Zoom and pan the densest diagram with keyboard, mouse, and touch, then select a device. Exercise Monitoring filters, alert acknowledgment, evidence linking, task assignment, and the replay timeline using both pointer and keyboard. Record whether focus returns to a sensible control on navigation and whether anything overflows or overlaps.

## Sustained multiplayer load

The 10-minute benchmark used the initial workload, three E-commerce matches, 12 WebSocket clients, and a 1,500 ms batch interval. It ran 602.92 seconds under active load and 660.84 seconds overall, including the final deadline and archive reads. It completed 4,806 commands, 4,800 collaboration writes, three alert observations, and three authorized archive checks. All 12 clients restored their latest Team Operations records after one backend restart. There were zero connection failures, rejected operations, conflicts, or timeouts.

| Measurement | Samples | p50 | p95 | p99 |
| --- | ---: | ---: | ---: | ---: |
| Virtual terminal Socket.IO round trip | 4,806 | 52.83 ms | 99.69 ms | 115.39 ms |
| Collaboration reply | 4,800 | 95.68 ms | 122.71 ms | 133.81 ms |
| Teammate delivery | 4,800 | 95.33 ms | 122.18 ms | 133.32 ms |
| SQLite room checkpoint | 7,583 | 6.18 ms | 9.90 ms | 19.82 ms |

Backend CPU time was 55.97 seconds, or 8.47% of one logical core averaged over the run. Peak RSS was 166.42 MiB. Sampled end-of-process RSS was 157.30 MiB before restart and 155.49 MiB after archive completion. The database grew from 1,191,936 bytes at midpoint to 1,486,848 bytes after archival. No WAL was present. Event-loop delay p50/p95/p99 was 31.52/39.45/105.84 ms before restart and 31.54/33.47/107.61 ms during the restarted process. The server resumed listening in 532.64 ms. Parallel client reconnection then took 74.44 ms.

Terminal p95 rose from 95.89 ms to 104.37 ms between the two processes. Collaboration reply p95 rose from 121.40 ms to 123.48 ms, and checkpoint p95 rose from 9.54 ms to 10.95 ms. Two samples across a restart cannot establish a memory-growth trend. One local run provides a baseline and leaves the target host's capacity unqualified.

The extended harness separately passed a four-client test with two rematches. It ran for 181.27 seconds overall, with 12.08 seconds in the initial active workload and 15 seconds of activity in each rematch. It verified three maintenance exercises, three network recoveries, and three accumulated archives. All four clients reconnected after restart. The database grew from 282,624 bytes after the initial archive to 368,640 bytes after the second rematch. The run recorded zero rejected operations, timeouts, or connection failures.

The 30-minute mixed run used the same three rooms, 12 WebSocket clients, and 1,500 ms batch interval. It ran for 1,808.89 seconds under the main workload and 1,981.59 seconds overall, including six rematches. Across all rounds, it completed 14,712 virtual commands, 14,640 collaboration writes, nine network recoveries, nine package verifications, and nine archives. All 12 clients restored their records after restart. It recorded zero conflicts, rejections, timeouts, or connection failures.

| Measurement | Samples | p50 | p95 | p99 |
| --- | ---: | ---: | ---: | ---: |
| Virtual terminal Socket.IO round trip | 14,424 | 63.11 ms | 106.34 ms | 119.74 ms |
| Room info Socket.IO round trip | 720 | 60.29 ms | 109.79 ms | 119.09 ms |
| Collaboration reply | 14,400 | 99.26 ms | 120.75 ms | 130.04 ms |
| Teammate delivery | 14,400 | 98.90 ms | 120.32 ms | 129.83 ms |
| SQLite room checkpoint | 22,176 | 6.16 ms | 14.30 ms | 20.90 ms |

Backend CPU time was 188.31 seconds, or 9.50% of one logical core averaged over the run. Peak RSS was 168.93 MiB. Sampled RSS ranged from 116.12 to 159.00 MiB in the first process and from 146.43 to 162.62 MiB in the restarted process. It ended at 146.43 MiB after the final rematch. The samples show no sustained RSS growth during this run. Active-window database size plateaued at 1,224,704 bytes before archival, and the database occupied 1,519,616 bytes after all nine archives. No WAL was present.

Event-loop samples used a 20 ms monitor. Across both processes, sampled window p50 ranged from 31.51 to 31.67 ms, p95 from 32.98 to 56.98 ms, and p99 from 69.66 to 116.39 ms. Terminal p95 moved from 106.13 to 106.47 ms between the two processes. Collaboration reply p95 moved from 120.33 to 121.15 ms. Checkpoint p95 rose from 11.63 to 14.92 ms, while p99 moved from 20.97 to 20.72 ms. The backend resumed listening in 501.03 ms, then all clients reattached in 75.92 ms. These are measurements for this workload. Capacity on the target private deployment remains open.

## Reproducing the runs

On 26 November 2026 the complete automated suites passed on Windows with Node.js 26.13.1. The backend run used local loopback access for real Socket.IO and disposable SQLite. It covered the new request controls and error injection along with restored credential revocation, authorized archives, and room and team isolation. All three builds and no-emit checks passed. The production browser and sustained load measurements above are prior baseline runs.

The focused RC3 security, admission, and backup checks run from `backend` after building `shared`.

```powershell
node node_modules/jest/bin/jest.js --runInBand --ci --runTestsByPath src/requestSecurity.test.ts src/privateAccess.test.ts src/persistence.test.ts
```

Run these PowerShell commands from the repository root with the dependencies installed. Verification used Node.js 26.13.1 on Windows. The browser and benchmark create separate disposable databases on loopback.

```powershell
npm.cmd --prefix shared run build
npm.cmd --prefix backend run build
npm.cmd --prefix frontend run build
node shared/node_modules/typescript/bin/tsc --project shared/tsconfig.json --noEmit
node frontend/node_modules/typescript/bin/tsc --project frontend/tsconfig.json --noEmit
node backend/node_modules/typescript/bin/tsc --project backend/tsconfig.json --noEmit --incremental false
npm.cmd --prefix backend test -- --runInBand --ci
npm.cmd --prefix frontend test -- --runInBand --watchAll=false
git diff --check
node backend/scripts/beta-browser-smoke.cjs 'C:/Program Files/Google/Chrome/Application/chrome.exe'
node backend/scripts/beta-browser-smoke.cjs 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
node backend/scripts/team-operations-load.cjs --matches=3 --seconds=600 --interval=1500
node backend/scripts/team-operations-load.cjs --matches=3 --seconds=1800 --interval=1500 --rematches=2
```

Start with a smaller run such as `--matches=1 --seconds=28`. Run one load test at a time, on the intended host and local disk. Record workload settings, request counts, p50/p95/p99, CPU and RSS, database size, and reconnection and archive counts. A run must exit successfully after checking every archive, with all clients restored and zero unexpected rejections or timeouts. Set latency and resource limits for the target hardware before treating a throughput result as a deployment budget. Checkpoint timing measures the application-level room write, including SQLite commit. Event-loop samples and database sizes are taken for each backend process. Command turnaround includes the application and Socket.IO transport.

## Physical deployment and human playtesting

### Checks requiring user participation

1. Run the trusted LAN checklist with a second physical device. Record access, WebSocket upgrade, synchronization, reconnect, recovery, restart, and archive results.
2. On the developer-managed private HTTPS deployment, run the same drill with approved testers, including invite redemption, revocation, and archive isolation.
3. Run the private backup acceptance drill in a disposable deployment, keeping current markers and reconciling credential changes before reopening ingress.
4. Run keyboard-only, visible-focus, and clipboard checks in an interactive desktop browser. Run the topology and mobile keyboard checklist on a physical touchscreen.
5. Complete the nine human matches and capture feedback from both teams. Review repeatable findings before changing scoring or guidance. [Operator and playtest guide](BETA_RC2_VALIDATION.md) · [Private restore acceptance drill](PERSISTENCE.md#private-restore-acceptance-drill)

## Release package inspection

- The packager assembled a fresh staging directory from the current working-tree builds with frontend source maps disabled. It checked the tar file's names, regular-file types, and SHA-256 digests. The explicit allowlist excluded local databases and sidecars, manifests and markers, recovery credentials, backups, logs, temporary tests, environment files, historical handoffs, stale compiled files, and dependency directories. A negative check confirmed the verifier rejects a copy containing a synthetic `.env` file.
- The extracted candidate ran on loopback using already installed runtime dependencies and a disposable external SQLite database. The smoke verified health, HTML, the browser asset manifest, guest creation, and a two-client room join. Target-host dependency installation and deployment verification remain open. [Package and inspection procedure](BETA_RC3_SECURITY.md#build-and-inspect-the-runtime-package)

## Release priorities

| Priority | Outstanding work |
| --- | --- |
| Critical release gates | Complete two-device LAN and private HTTPS, the private restore operator drill, human acceptance, and keyboard, clipboard, focus, and touchscreen checks. |
| Deployment characterization | Measure repeat reconnect churn and sustained capacity at planned tester counts. |
| Nonblocking Beta limitations | Bounded transcripts and evidence, event-only replay, pinned historical maintenance fixtures, and manual archive retention. |
| Post-Beta | Define an abandoned-room and guest identity lifecycle, expand replay coverage in versioned formats, and use playtest evidence to tune scenarios and guidance. |

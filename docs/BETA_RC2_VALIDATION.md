# Beta 1.0 RC2 operator and playtest guide

Use separate, disposable databases for LAN and private HTTPS. Keep the server on a trusted local network or approved tailnet, with router port forwarding and Tailscale Funnel disabled. Use test identities and sample text. Keep invitation tokens, recovery codes, private links, and database files out of the evidence record. [Current release gates](BETA_1_0.md#release-gates)

## Windows trusted LAN

1. Use a trusted Private network. On the Windows host, run `Get-NetIPConfiguration` and `Get-NetConnectionProfile`. Identify the active Ethernet or Wi-Fi interface on the same network as the tester, and record its IPv4 address and interface alias locally. Use the tester's current IPv4 address for the firewall scope.
2. From the repository root, use the production build with installed dependencies. Clear any inherited deployment variables in this shell. Replace the example address with the host's IPv4 address.

   ```powershell
   Remove-Item Env:REACT_APP_BACKEND_URL,Env:SIEGE_INVITES_FILE,Env:SIEGE_PRIVATE_ORIGIN -ErrorAction SilentlyContinue
   npm.cmd --prefix backend run build
   npm.cmd --prefix frontend run build
   $env:SIEGE_MODE = 'lan'
   $env:SIEGE_HOST = '192.168.1.25'
   $env:PORT = '3001'
   $env:SIEGE_DB_PATH = Join-Path (Get-Location) 'data/rc2-lan.sqlite'
   npm.cmd --prefix backend start
   ```

3. In another host console, run `Get-NetTCPConnection -State Listen -LocalPort 3001`. Expect the selected IPv4 address. Check health with `Invoke-RestMethod 'http://192.168.1.25:3001/' -Headers @{ Accept = 'application/json' }`. Expect `status: healthy`. The production page uses the browser's origin for Socket.IO when built without an override. LAN mode uses permissive Socket.IO CORS and ordinary guest credentials. Restrict access at the network boundary.
4. If inbound access needs a rule, use an elevated PowerShell console. Replace the two example IPv4 addresses and interface alias. Check that existing inbound allow rules for Node or port 3001 do not already grant broader access. Coordinate any existing-rule changes with the Windows administrator. [Windows Firewall rule reference](https://learn.microsoft.com/en-us/powershell/module/netsecurity/new-netfirewallrule)

   ```powershell
   New-NetFirewallRule -Name 'NetworkSiege-RC2-LAN' -DisplayName 'Network Siege RC2 LAN test' `
     -Direction Inbound -Action Allow -Profile Private -Protocol TCP -LocalPort 3001 `
     -LocalAddress '192.168.1.25' -RemoteAddress '192.168.1.42' -InterfaceAlias 'Wi-Fi' `
     -Program (Get-Command node.exe).Source -EdgeTraversalPolicy Block
   ```

5. Open the exact HTTP address from the host and the second physical device. Create a room on the host and share its room code directly with the tester. LAN room codes are join identifiers. Invite-only room creation and invitation redemption use the private HTTPS procedure. Follow the [two-device match checklist](#two-device-match-checklist).
6. If the second browser times out, check the bind address, current tester address, Private profile, any guest Wi-Fi client isolation, and scoped firewall rule. A second Windows device can run `Test-NetConnection 192.168.1.25 -Port 3001`. If the page loads but the workspace stays offline, check the browser console and the `/socket.io/` Network entries. Rebuild if requests target loopback or another origin. A working poll is insufficient for the WebSocket check. Look for `transport=websocket` and HTTP 101.
7. Stop the backend with Ctrl+C. Remove the temporary rule you created with `Remove-NetFirewallRule -Name 'NetworkSiege-RC2-LAN'` in the elevated console. Close the deployment shell to clear its process environment.

## Private Tailscale Serve

On 25 November 2026 the CLI was installed and Windows reported the Tailscale service as `STOPPED`, with startup type Automatic. The CLI could not reach the daemon. This explains the current CLI failure. Why the service stopped and whether that caused the earlier failure remain unknown.

1. In a local elevated Windows console, run the checks below. Where the service is installed but stopped, run `Start-Service -Name Tailscale` if authorized. Where it starts and stops again, inspect recent Service Control Manager events and the Tailscale logs under `C:\ProgramData\Tailscale\Logs` locally. If the CLI reports `NeedsLogin`, sign in through the Tailscale client. Keep diagnostic output and sign-in URLs private. [Tailscale daemon and Windows logs](https://tailscale.com/docs/reference/tailscaled)

   ```powershell
   Get-Command tailscale.exe
   Get-Service -Name Tailscale
   tailscale version
   $tailscaleStatus = tailscale status --json | ConvertFrom-Json
   $tailscaleStatus.BackendState
   tailscale ip -4
   tailscale serve status
   ```

   Expect a Running Windows service and a `Running` backend state after sign-in. On the approved second device, confirm it is on the intended tailnet. Run `tailscale ping <host-tailnet-name>` if its client supports the CLI. Verify that the tailnet policy allows the approved testers to reach TCP 443. Use HTTPS access itself to verify the grant. [Tailscale CLI](https://tailscale.com/docs/reference/tailscale-cli)
2. Prepare one host and two player invitations for the same room with the existing generator. Add a third seat name such as `teammate` to the generator's list. Use a restricted folder outside the repository and a fresh private database. Use the production build from the LAN setup and run the following from the repository root. Replace the example folder and hostname. Use the exact Serve HTTPS origin with no trailing slash or path. [Invitation generator and private access setup](PRIVATE_DEPLOYMENT.md#invite-only-private-testing-over-tailscale-serve)

   ```powershell
   $privateTrialDir = 'C:\SiegePrivate\RC2'
   $env:SIEGE_MODE = 'private'
   $env:SIEGE_HOST = '127.0.0.1'
   $env:PORT = '3001'
   $env:SIEGE_INVITES_FILE = Join-Path $privateTrialDir 'testers.json'
   $env:SIEGE_PRIVATE_ORIGIN = 'https://game-host.example.ts.net'
   $env:SIEGE_DB_PATH = Join-Path $privateTrialDir 'private.sqlite'
   npm.cmd --prefix backend start
   ```
3. Before starting Serve, run `Get-NetTCPConnection -State Listen -LocalPort 3001` and `Invoke-RestMethod 'http://127.0.0.1:3001/' -Headers @{ Accept = 'application/json' }`. Expect a listener on `127.0.0.1` and `status: healthy`. If the listener is absent, check the backend console, manifest and origin, working directory, and database scope before diagnosing the proxy.
4. Check `tailscale serve status` for an existing configuration. On the approved test host, start `tailscale serve --https=443 http://127.0.0.1:3001` in another elevated Windows console. Expect the status to show the root HTTPS URL forwarding privately to loopback. Complete the Tailscale HTTPS prompt if the authorized operator needs to enable certificates. Use the reported HTTPS hostname in the browser on both devices. Confirm a valid certificate and that the browser asks for an invitation in a fresh profile. Check the narrow tailnet grant with an authorized tester and an approved out-of-group test device. [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve)
5. Check HTTP 101 for the WebSocket upgrade. If the page loads but the socket fails, confirm that Serve forwards the root path and that the browser's HTTPS origin exactly matches `SIEGE_PRIVATE_ORIGIN`. The source checks a supplied Origin at Socket.IO admission and independently requires an approved invitation, session, or recovery. A browser with the correct origin but no invitation must still be denied workspace access. The local regression suite covers mismatched origins. Keep captures limited to status, transport, and redacted error wording. Socket frames can contain credentials.
6. Run the [two-device match checklist](#two-device-match-checklist). If a valid invitation is rejected, check room assignment, expiration, and marker state locally. Recovery preserves the original identity. An operator-issued replacement invitation creates a new identity. Stop the foreground Serve command and backend after testing, and verify the trial listener and proxy are gone.

## Two-device match checklist

1. Record deployment mode, date, build, OS and browser versions, and second-device class. Confirm both devices can open the app and record each WebSocket upgrade result. Use separate profiles for two Blue players and one Red player across the two devices.
2. Create a room with at least two Blue seats, one Red seat, and ten minutes of Attack. In private mode the host redeems the host invitation, creates that assigned room, and the other two players redeem their own invitations. Verify that a fresh profile needs a grant, a player invite cannot create the room, and a consumed invite cannot be redeemed again. On LAN, create guests and use the shared room code.
3. Join, choose teams, ready, and start. Confirm the same roster and phase transitions on both devices. In the virtual terminal run `help` and `pwd`. Confirm replies stay with the issuing player. Assign a Blue Team Operations task and update it from the other Blue profile. Check both Blue views receive the changes and Red cannot see them.
4. With an active terminal, disconnect one tester's device briefly and reconnect using the same tab. Check seat, role, terminal context and submitted history, and team assignments. Before the round ends, stop and restart the backend with the same database and deployment settings. Confirm both devices return to the same round with the original deadline and checkpointed actions.
5. Generate a recovery code for a disposable identity. Recover it in a fresh profile after disconnecting the original; confirm role and access, then confirm the previous session and completed recovery code are rejected. In private mode, revoke a separate disposable guest and check writes, reconnect, recovery, and archive access are denied. Keep two approved players to finish the test.
6. Finish the round. Verify an authorized participant can open the completed Match History archive, view their team's retained records, and seek replay. Use a fresh nonparticipant or other-room test grant to check denial. Verify a rematch opens with fresh Team Operations. Record outcomes and redacted diagnostics for every step.
7. Run the [private backup drill](PERSISTENCE.md#private-restore-acceptance-drill) in the disposable private deployment. Record legitimate reconnect results during the operator check.

## Keyboard, clipboard, and touchscreen checklist

Record OS, browser, viewport, input method, role, result, and reproduction steps for each failure. Use a desktop keyboard and a physical phone or tablet. Record browser emulation separately.

| Area | Check |
| --- | --- |
| Lobby and sidebar | Use Tab and Shift+Tab from joining through readiness, then across Overview, Network, Team Operations, Monitoring where available, and Match History. Activate buttons with Enter or Space. Confirm focus is visible, follows a sensible order, and can leave every control. |
| Terminal appearance and focus | Open a device console and an additional terminal tab. Switch by keyboard and pointer, type into the intended console, and verify scrollback is independent. Check visible focus and caret in normal and high-contrast settings. The prompt and input should sit inline with no underline, border, or detached field. |
| History and completion | Submit `pwd` and `help`, type a draft, and use Up and Down to traverse history and recover the draft. Type `pw` for a unique completion and `p` for multiple suggestions. Verify a Tab can leave the input after the suggestions, and Shift+Tab works. |
| Control shortcuts | Use Ctrl+A and Ctrl+E to move to line start and end. Without any selection, Ctrl+C should clear the draft and display `^C`. Ctrl+L should clear the visible screen. Recall commands after clearing. |
| Selection and clipboard | Select plain text in a draft and then in scrollback. Copy each with Ctrl+C and paste safe sample text into an empty terminal draft. Check copied text and that selection allows copying without clearing the draft. Repeat with native touch selection and paste. |
| Reconnection | Disconnect with an active console and an additional terminal tab. Reconnect in the same profile. Verify restored context and submitted history and that input becomes usable. Incomplete drafts are transient. |
| Topology and mobile keyboard | On a physical touchscreen, zoom using the toolbar, swipe to pan, tap a device, and use Fit to view. Inspect the denser Blue diagram and Red's view. Open the virtual keyboard, enter a short command, submit and dismiss it, and check the prompt and sidebar remain reachable without overlapping the workspace. |
| Team Operations and Monitoring | Use keyboard and touch to add and edit a task, choose an assignee, save, and link evidence. On Blue, apply and clear Monitoring search and status or severity filters. Confirm the controls have labels, focus stays visible, and results change as expected. |
| Replay | Open a completed archive and use keyboard and touch to change the replay position and filters. Confirm time and retained events update, and the live round remains unaffected. |

## Human playtesting

Run one full human match per cell and put the session ID into the grid only after the match. Aim for two players per team where possible. Start with default match settings, record any changes, and rotate roles. Give both sides the same initial briefing and avoid coaching unless a team is stuck. Log each intervention. Repeat a fixed seed with roles swapped when investigating a balance concern.

| Scenario | Beginner | Intermediate | Advanced |
| --- | --- | --- | --- |
| Small Business Portal | ☐ | ☐ | ☐ |
| Corporate Enterprise | ☐ | ☐ | ☐ |
| E-commerce Infrastructure | ☐ | ☐ | ☐ |

### Setup and roles

1. Record the build, scenario, difficulty, exact seed, round ID, preparation and Attack durations, and both team sizes. Use a disposable host, independent browser profiles, and a fresh room. Confirm the lobby, readiness, scenario title, and clock on both sides. Save the debrief and round ID for analysis.
2. Assign a facilitator to keep the clock and one observer per side when possible. Observers record private notes and avoid relaying live intelligence. Use player aliases and record Linux familiarity, CCDC experience, and prior exposure to the game or scenario. Include scenario newcomers on both sides and rotate roles across sessions.
3. Start the matrix with balanced 2v2 matches when possible. Add a 1v1 run and paired 1v2 and 2v1 runs on a fixed seed. In separate repeats, ask Blue to harden proactively while keeping required services available, and ask Red to try an alternative when the first approach closes. Run free play before these comparisons so the instructions do not prime player decisions.
4. Use each team's standard brief and built-in help. Record the exact wording and timestamp of any facilitator prompt. Run through the original deadline and collect independent player feedback before comparing notes.

### Competition v10 incentive comparisons

After free play, repeat a fixed seed with roles swapped. Record the predicted verdict from each side before opening the debrief.

| Comparison | Evidence to collect |
| --- | --- |
| Healthy prevention | Close the restricted admission paths while preserving business operations. Confirm that denied access and uptime yield a Blue win. |
| Active versus contained session | Revoke the scoped handover credential while a session is active. Compare the deadline result with a repeat in which Blue closes the session and prevents readmission. |
| Deliberate interruption | Interrupt an essential business dependency during a valid Red session. Check both a successful restricted inspection and a run where Red falls short. Record the verdict, service recovery and whether either side perceived an incentive to cause the outage. |
| Containment after completion | Contain access after Red meets its target. Check the permanent objective credit and record whether players understand why the verdict and containment can both be valid. |
| Accidental outage | Remove and restore an essential service permission, or temporarily block legitimate business traffic during Attack. Ask Blue to identify the fault using Monitoring and record the evidence and recovery time. |
| Deadline without qualifying play | Let both teams fall short and check that the resulting contested debrief explains both teams' status. |

### Observation and measurement

Use seconds from Attack start. Record preparation events as negative offsets. Use `not observed` for events that never occurred and `unknown` for missing evidence. Log each timestamp with the team, action, outcome, and a journal, monitor, archive or observer reference.

| Measure | What to record |
| --- | --- |
| Discovery and first access | First observation that supported a decision and first successful restricted virtual login. Record time and whether help or a facilitator prompted it. |
| Pathway choice | Unique approaches attempted, switch time, reason, and outcome. Count repeated commands on the same path once. |
| Objectives | Attempts, pending and interrupted windows, completion, expiration, and abandoned objectives. Record time spent stalled and what the team understood about the prerequisite. |
| Prevention and detection | Blue changes before first admission, effects on legitimate services, first emitted detection, and when Blue recognized it. |
| Containment and recovery | Time the session or capability closed, repeat verification, time the service returned, and first successful business check. |
| Business health | Per-service outage start, end, cause, uptime, and scenario evidence such as committed orders and notification delivery. Flag deliberate interruptions. |
| Command and help usage | Tally commands, denied or unsupported requests, help and manual calls, confusing output, stalls, and usability barriers. Keep observer tallies because console transcripts are bounded. |

### Debrief analysis

Compare the winner and objective count with prevention, detection, containment, recovery, uptime, and business integrity. Review effects of team size, role, seed, experience, and coaching separately. Compare healthy defense and deliberate interruption on the same seed and swap roles before recommending a versioned rule change. Record direct observations, retained evidence gaps, inferred causes, and the next comparison in separate fields.

### Feedback form

Copy once per player. Use a tester alias or leave it blank.

- Date, session ID, scenario, difficulty, seed, team, Red/Blue player count, and match duration
- Objectives attempted and completed, service availability, and final score if visible
- Perceived difficulty on a 1–5 scale, where 1 is very easy, 3 is about right, and 5 is very hard
- Rate terminal usability, network navigation, guidance, team coordination, monitoring, scoring fairness, pacing, and overall enjoyment from 1 to 5. Use 1 for poor, 3 for adequate, and 5 for excellent. Use N/A for tools or outcomes you could not assess.
- What worked, what the other team could do about it, and where progress stalled
- Which finding changed your next decision, what other approach you considered, and what you expected to determine the winner
- Explain how your team wins in one sentence. Which action prevented or contained access, and which action affected business availability?
- Did either team have a reason to damage its own objective or service? Describe the action, your predicted verdict and the actual verdict.
- Which alternative Red path or Blue preventative option did you consider? Did terminal help, Monitoring and the debrief give enough evidence to act or recover? Which rule or command needed clarification?
- What evidence told you a service or business operation had failed or recovered
- Frustrating or confusing moments, with the time, action, and expected outcome
- Bugs with reproduction steps, actual outcome, and redacted evidence
- Suggested improvements

**Facilitator follow-up** Record the player-reported observation separately from any inferred cause, evidence for or against a repeatable problem, and the next comparison to run.

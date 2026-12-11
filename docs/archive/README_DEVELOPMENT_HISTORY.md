> Historical documentation. The milestones and implementation notes below describe earlier development stages. Some instructions and implementation details are outdated. See the [current README](../../README.md) and [architecture](../../ARCHITECTURE.md) for current behavior.

# Network Siege

The Beta 1.0 candidate includes three multiplayer scenarios, persistent Team Operations, guest recovery, and authorized match archives. The current release decision, reproducible checks, playtesting requirements, and known limitations are in the [Beta 1.0 release notes and acceptance matrix](../BETA_1_0.md).

A browser-based red-team vs blue-team cybersecurity simulation game.

## Project Structure

```
.
├── backend/           # Node.js/TypeScript server with Socket.IO
├── frontend/          # React + TypeScript frontend
├── shared/            # Shared schemas and types between client and server
└── docs/              # Documentation files
```

## Backend Setup

The backend is built using:
- Node.js with Express for HTTP handling
- Socket.IO for real-time communication
- TypeScript for type safety
- Zod for runtime validation of messages and data

### Key Features Implemented (Milestone 1 Task 1A):
1. Basic server structure with Express and Socket.IO
2. Shared schema definitions using Zod for types and validation
3. Project configuration files (package.json, tsconfig.json)
4. Initial test setup with Jest

## Getting Started

Use Node.js 26 or later. From the repository root, install dependencies, build the lobby, and start the local server.

```bash
npm --prefix shared ci
npm --prefix backend ci
npm --prefix frontend ci
npm --prefix frontend run build
npm --prefix backend run build
npm --prefix backend start
```

Open the [local lobby](http://127.0.0.1:3001) in two separate browser profiles. Create a room and share its displayed code. Once both teams have connected, chosen roles, and marked ready, the owner can start the match.

Choose Small Business Portal, Corporate Enterprise, or E-commerce Infrastructure when creating the room. E-commerce exercises storefront operations, order processing, and notification recovery across a routed virtual network. [Scenario rules](../OPERATIONAL_SCENARIO.md#e-commerce-infrastructure)

For local development, run `npm --prefix backend run dev` and `npm --prefix frontend start` in separate terminals. The React development server connects to `http://127.0.0.1:3001` by default. Leave `REACT_APP_BACKEND_URL` unset for the production build so the browser uses the origin that served the frontend.

## Guest recovery, lobby seats, and archives

Open **Recover guest** at the bottom right of the lobby while signed in and generate a code. Store it somewhere private. If the ordinary 24-hour session expires or the browser loses it, enter the code in the same panel. This restores the same guest, room membership if retained, and access to eligible historical results. A new code replaces the previous one. After using a code, generate another while the recovered session is active.

A lobby owner can release a non-owner's seat after that player's authorization expires or is revoked. A player who temporarily disconnects keeps the seat. Reconnect to refresh the roster if authorization has changed. Releasing a seat leaves the player's archived results intact.

An operator can issue a same-room host invitation to a designated standby host. The standby must join the room before a round starts. If the owner later expires or is revoked, the standby can recover room ownership from the lobby or completed match. In development and trusted-LAN mode, the original owner's recovery code restores the existing owner identity. See [persistence operations](../PERSISTENCE.md) for recovery policy and the offline archive inventory, backup, verification, and retention commands.

Blue can combine event search with device, source, severity, category, and local date/time filters in Monitoring. The debrief uses the same filters against its retained timeline.

In **Match History**, select two completed rounds to compare final scores, scoring versions, required-service uptime, and objective outcomes. Selections carry across history pages.

## Alpha 0.8 · Team Operations

Open **Team Operations** in an operational match. Create and assign tasks, record investigations, pin device-linked notes, or share an observation your player has access to. Tasks and investigations can be filtered by status and assignee. Notes can be filtered by device or pinned status. Offline teammates remain assignable while their room seat and session are authorized. Existing assignments remain visible after a player leaves.

In E-commerce, expand a Blue detection alert in **Monitoring** to draft an investigation or link the alert to an existing investigation. Review linked evidence in the investigation, assign a follow-up task, and record what the team verified. Investigation status describes the team's workflow. The simulation continues to determine service health and scoring.

If a teammate saves first, the editor shows the latest revision. Load its values or reapply your changed fields and review them before saving. Completed results show read-only Team Operations and retained workflow activity in **Replay**. [Persistence and archive behavior](../PERSISTENCE.md#team-operations)

Run the real-client loopback load harness after building the backend.

```powershell
node backend/scripts/team-operations-load.cjs --matches=3 --perTeam=2 --seconds=28 --interval=650
```

The harness starts a temporary loopback backend and SQLite database, runs concurrent clients, restarts the backend, and checks completed archives. [Alpha 0.8 verification](../../TASKS.md#alpha-08-team-operations)

## Alpha 0.6 · Corporate Enterprise

Choose **Corporate Enterprise** when creating an operational room. Blue manages eight enterprise devices across employee, application, internal-service, management, and telemetry segments. Red starts on a ninth device with access to the fictional portal and intranet exercises. Beginner, Intermediate, and Advanced change starting controls and guidance.

Use `patchctl status` on the Ubuntu 22.04 portal, Ubuntu 24.04 admin workstation, and Rocky Linux 9 intranet server. Ubuntu uses APT. Rocky uses DNF and requires an SSH service restart after the tracked update. Use `patchctl verify` to check the resulting state. Debian 12 runs central monitoring and supports virtual reboot. The round uses Competition v5 and supports restart recovery, Match History, and rematches. The existing Small Business Portal choices keep their original scoring and maintenance profiles.

See the [Corporate Enterprise scenario](../OPERATIONAL_SCENARIO.md#corporate-enterprise) and [vendor-backed advisory catalog](../CVE_CATALOG.md#corporate-enterprise-exercises).

## Alpha 0.5 · Virtual routing and security maintenance

New operational rounds support editable virtual IPv4 interfaces and routes. Inspect them with `ip addr show`, `ip link show` and `ip route show`. Authorized Blue administrators can change link state, replace addresses, add or remove routes, and scope UFW rules to a virtual interface and packet addresses. DNS, service checks, SSH, journal forwarding, and availability scoring use the same network decisions.

In new Beginner and Intermediate Small Business Portal rounds, Blue can assess and apply a historical Debian 12 OpenSSH update. Use `dpkg-query -W openssh-server` and `patchctl status` on an authorized console to begin. Validation, service restart, and a separate reachable-service check complete the exercise. The [scenario guide](../OPERATIONAL_SCENARIO.md#security-maintenance-exercise) describes the workflow. The [advisory catalog](../CVE_CATALOG.md) records the exact builds and vendor sources.

Existing rooms retain their saved routing and scoring behavior. All terminal commands operate on fictional state, including repository access and package updates.

## Alpha 0.5B · Kernel maintenance

Select **Small Business Portal · Kernel Maintenance** when creating a room. Blue can install the historical Debian 12 kernel update for CVE-2024-26585, schedule a five-second virtual reboot with the terminal, and verify the running kernel and portal recovery. The profile retains the OpenSSH maintenance exercise. See the [kernel maintenance walkthrough](../OPERATIONAL_SCENARIO.md#kernel-maintenance-profile) and [advisory catalog](../CVE_CATALOG.md).

## Alpha 0.4C · Match History and rematches

Open **Match History** to browse your completed rounds, compare final scores, or open a debrief. Choose **Replay** in a completed round to seek or play its retained events at 1×, 2×, or 4×. Where recorded, score and cumulative reachable uptime follow the replay time. Filter the timeline by device or activity type to investigate a specific change. Replay starts at the first retained event and shows the final device configurations throughout. Completed matches survive a backend restart and remain in history after the room closes.

After the debrief, the current room owner can choose **Set up rematch**, select the difficulty, duration, preparation time, and seed, then open the rematch lobby. The room code, team roles, seat limits, and private invitation scope carry forward. Players mark ready again before the owner starts. Each round gets a new match ID, deadlines, virtual environment, objectives, score, and team notes.

Your existing guest session grants access to rounds you participated in. Everyone in the recorded roster can see the shared debrief and final scores. Only teammates from that round can see its team notes. Guest sessions still expire after 24 hours. Keep the original browser tab and use **Match History** while that session is valid. A legacy room can only provide the roster and history it still has at migration. See [persistence operations and recovery](../PERSISTENCE.md).

## Alpha 0.4B · Competition scoring and team notes

New operational matches have a **Scoring** tab. Blue's live total includes reachability points and any penalty for Blue-caused outages. Red sees its own completed objective awards. At the deadline the debrief adds both teams' awards, score progression, and a chart of cumulative reachable uptime for each required service.

- Reachability is measured throughout Attack and scored at 60 evenly spaced checkpoints. Blue earns up to 60 points from the share of required service-time reachable. A running process can still be unreachable.
- A Blue action that takes a required check offline starts a Blue-attributed outage for that check. The outage ends once the check passes again. Only Attack time counts, including an outage carried over from Preparation. The total penalty is up to 15 points, proportional to the share of scheduled required service-time affected.
- A completed objective awards Red 30 points. Verified access-route prevention and verified Blue remediation each award 10 points. The server records each award at most once per objective and category. Blue's prevention and remediation awards appear at match end.

Use **Team notes** during Preparation or Attack to share a timestamped observation with teammates. A note can reference a device known to its author. Each team has 48 notes per match, with up to 400 characters per note. Notes survive restarts and remain visible to their own team in the read-only debrief.

The debrief filters the retained timeline by match period, device, acting team, activity type, and links to objective awards. Events identify whether they were match announcements, reached central monitoring, stayed in a local journal, or were revealed in the debrief. The timeline retains the most recent 200 events and historical debriefs report how many earlier events fell outside that limit. Full simulation replay remains future work.

Classic exercises and previously saved Alpha 0.4A matches retain their original scoring rules. Score history begins with new operational matches.

## Alpha 0.4A · Durable match recovery

The backend stores sessions, room grants, lobbies, and match state in SQLite. Open browser tabs automatically reconnect with the same valid credentials when the server returns. Players regain their assigned roles and virtual terminal context. The original clock keeps running during downtime, so a match may advance or finish before the players reconnect.

The default database is `data/network-siege.sqlite` under the repository root. Set `SIEGE_DB_PATH` to use a different file. Use one backend process per database and a separate path for each deployment mode. Keep this file on a local disk in a directory writable only by the server account. See [persistence operations and recovery](../PERSISTENCE.md) for details on guarantees, backups, and startup diagnostics.

## Alpha 0.2 · Small Business Portal

Blue starts with virtual consoles for the portal and security operations hosts. Red starts with a workstation, public hostname, and fictional identity cards. Successful probes add devices to that player's **Network** view. Zoom and pan the topology, then use **Fit to view** to reset it. Select a device to see its interfaces, timestamped observations, and available team notes. Blue also sees authorized service health and dependencies. Spectators can watch the public service status during play and see the shared debrief when the match ends.

Use **Terminal** to select an authorized console, or open an available context directly from a device in **Network**. Devices without an authorized local console require an existing virtual shell before **Open in Terminal** is available. In operational rounds, **New tab** opens another local shell on the active tab's base device. You can open up to four extra tabs and close them with **Close active tab**. The base consoles stay available. Focus a tab button and use Left, Right, Home, or End to switch tabs. Firewall administration uses the virtual terminal. On narrow screens, use **Workspace view** to move between sections.

Type after the active prompt. Enter submits, Up and Down recall commands, Tab completes supported command and path prefixes, Ctrl+C clears draft input when no text is selected, and Ctrl+L clears the visible transcript. Ctrl+A and Ctrl+E move to the start and end of the draft. Each operational tab has an independent working directory, authorized virtual SSH context, and the latest 32 submitted commands and results. These survive reconnect, reload, and backend restart for the same guest and round. Unsubmitted drafts stay in the open page and are independent per tab. Long retained output is shortened at 4,096 characters.

**Overview** includes a collapsed **How to play** introduction. Beginner also gets a checklist and Intermediate gets a shorter one. The server records progress from successful observations and verified actions. Blue shares the completed recovery milestone after an authorized correction and a separate service health check. Guidance carries through reconnects and backend restarts and starts fresh with each round. Advanced keeps ordinary objectives and match information.

| Activity | Commands |
|---|---|
| Inspect state | `help`, `ls -la`, `cat`, `grep [-i] TEXT FILE`, `find PATH -name NAME`, `stat`, `id`, `groups` |
| Check the network | `ping HOST`, `dig HOSTNAME`, `nmap HOST`, `nmap -sn VIRTUAL-SUBNET/24`, `curl http://HOST/` |
| Inspect interfaces | `ip addr show` |
| Use a virtual SSH card | `ssh [-p PORT] -i CARD USER@HOST`, `exit` |
| Administer Linux | `sudo`, `chmod`, `chown`, `usermod`, `passwd`, `edit FILE LINE "TEXT"` |
| Validate and apply SSH settings | `sudo sshd -t`, `systemctl status ssh`, `sudo systemctl reload ssh`, `sudo sshctl list` |
| Investigate | `journalctl -u UNIT`, `sudo cat /var/log/auth.log`, focused queries in **Monitoring** |
| Manage the virtual firewall | `sudo ufw status verbose`, `sudo ufw allow 80`, `sudo ufw deny out 53`, `sudo ufw delete deny out 53` |

Use `help COMMAND` for the bounded syntax. The fictional `edit` command replaces one line, appends when given line `0`, and removes a selected line with an empty quoted value. The authorized local Blue console supports `recovery sudo` if an audit change removes the operator's sudo grant. Configuration edits affect SSH after validation and successful reload or restart. Firewall changes affect virtual service connections, including DNS, SSH, and journal forwarding.

Use `cat FILE | grep "TEXT"` or `journalctl -u UNIT | grep -i "TEXT"` to filter permitted virtual output. Patterns match literal text and `-i` ignores case. With no match, grep returns exit status 1 and empty output. The virtual pipeline accepts one read-only source and one grep filter.

Port availability, systemd process status, local journals, and central collection answer different questions. When a host cannot forward to `soc-01`, use its local journal to investigate. Central collection keeps previously received events without backfilling missed entries. A configured sensor can generate separate security events.

### Timing and scoring

The match duration defaults to 30 minutes. Set Preparation explicitly in seconds, or leave it automatic for one quarter of the total duration capped at 60 seconds. Attack uses the remaining time. The server owns the deadlines and keeps time through disconnects.

- Blue earns up to 60 points from measured Attack availability across the public portal, portal authentication, and internal DNS. Each check is weighted equally. A firewall rule can lower the score while the application process stays running.
- Red earns 30 points for each objective that actually holds for 20 seconds. The server contains an objective if the condition clears before the window closes.
- Blue earns 10 points if both modeled access routes are meaningfully attempted and remain verifiably closed through a three-second review window. The portal exercise continues on the same deadline. Restarts and routine configuration changes earn no direct points.
- The debrief shows service uptime, objective outcomes, scores, and the retained timeline. Equal scores produce a tie.

The direct local API accepts `ruleset: 'classic'` for the Alpha 0.1 exercise. Browser-created rooms and private testing use the operational rules. See [verified tasks](../../TASKS.md) and the [developer scenario rules](../OPERATIONAL_SCENARIO.md).

### Alpha 0.3 operational changes

- Choose Beginner, Intermediate, or Advanced when creating a room. Enter the same seed and difficulty to reproduce the starting exercise, or leave the seed blank to generate one. Intermediate is the default. Difficulty and seed affect monitoring coverage, virtual configuration, or segmentation. The lobby shares the selected difficulty.
- Newly started Beginner and Intermediate rounds give the monitoring host an additional interface on the application segment. Network shows the same host at each of its authorized interfaces. Virtual checks use the address you enter. Device names and DNS names select the primary address. Existing saved rounds keep their original layout.
- Use `ss -lntu` to see active virtual listeners and `chgrp GROUP PATH` to update group ownership with the required permissions.
- `sudo resolverctl set ADDRESS` changes the selected virtual host's resolver immediately. Read `/etc/resolv.conf` to check it. `dig HOSTNAME` uses UDP and `dig +tcp HOSTNAME` uses TCP. Rules such as `sudo ufw deny out 53/udp` can block one transport. A rule for port `53` applies to both. The internal DNS score measures the portal host's configured resolver over UDP.
- The Blue Monitoring view lists the connection state of each known host's journal forwarder. On a host, inspect `/etc/journal-forwarding.conf`, stage a `Collector=ADDRESS` change with `sudo edit`, and apply it with `sudo systemctl reload journal-forwarding`. The active collector survives a failed validation. If a feed is stopped or unreachable, investigate its local journal.

## Windows trusted-LAN testing

Use this mode only on a trusted private network. Build the production frontend and backend as above. In PowerShell, use `Get-NetIPConfiguration` to find the host's active private IPv4 address and replace the sample value below with that address.

```powershell
$env:SIEGE_MODE = 'lan'
$env:SIEGE_HOST = '192.168.1.25'
$env:PORT = '3001'
$env:SIEGE_DB_PATH = Join-Path (Get-Location) 'data/lan.sqlite'
npm --prefix backend start
```

From another device on the same LAN, open `http://192.168.1.25:3001` using the corresponding host address. If Windows Firewall blocks it, an administrator can add an inbound TCP rule for the selected port on the **Private** profile, scoped to known tester IP addresses or the trusted subnet. Remove the test rule afterward and clear `SIEGE_MODE`, `SIEGE_HOST`, and `SIEGE_DB_PATH` to return to the default loopback deployment. Keep the server off public interfaces and avoid router port forwarding. [Windows Firewall rule reference](https://learn.microsoft.com/en-us/powershell/module/netsecurity/new-netfirewallrule?view=windowsdefender)

LAN mode uses the local guest workflow over HTTP. Use the private HTTPS setup below for testing beyond a trusted LAN. Public deployment would need a separate security review, HTTPS, durable access controls, and abuse protection.

## Invite-only private testing over Tailscale Serve

Use Tailscale Serve with the backend bound to `127.0.0.1` and `SIEGE_MODE=private`. Private mode refuses startup if the invitation manifest or HTTPS origin is missing or invalid. Socket.IO connections require an approved invitation, valid session credential, or recovery code tied to an approved grant, including for loopback connections. Issue host invitations only to the designated owner and trusted standby hosts. A host grantee can create another match for the assigned room after the last player leaves and the previous room closes. [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)

1. Enable MFA through the tailnet's identity provider and enable device approval. Approve the host and trusted tester devices only. Use a dedicated tester group and restrict TCP 443 on the game host to that group. For a tagged host, the grant entry is `{"src":["group:siege-testers"],"dst":["tag:siege"],"ip":["tcp:443"]}`. Remove broader matching grants because Tailscale permissions are additive. Check that a tester can reach the host and an unrelated tailnet identity cannot. [MFA](https://tailscale.com/docs/multifactor-auth) · [Device approval](https://tailscale.com/docs/features/access-control/device-management/device-approval) · [Grants](https://tailscale.com/docs/features/access-control/grants/grants-explained)
2. Prepare the invitation manifest outside the repository in a folder accessible only to the Windows host account. The example makes two cryptographically random invitations that expire in two hours. Keep the order of manifest entries to identify each tester when revoking access.

   ```powershell
   $inviteDir = Join-Path $env:LOCALAPPDATA 'NetworkSiege-PrivateTest'
   New-Item -ItemType Directory -Path $inviteDir -Force | Out-Null
   $env:SIEGE_INVITES_FILE = Join-Path $inviteDir 'testers.json'
   if (Test-Path -LiteralPath $env:SIEGE_INVITES_FILE) { throw 'Choose a new trial directory' }
   $roomId = 'portal-trial'
   $expiry = [DateTime]::UtcNow.AddHours(2).ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
   $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
   $sha = [Security.Cryptography.SHA256]::Create()
   try {
     $invites = foreach ($seat in @('host', 'tester')) {
       $bytes = New-Object byte[] 32
       $rng.GetBytes($bytes)
       $invite = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
       $hash = [BitConverter]::ToString(
         $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($invite))
       ).Replace('-', '').ToLowerInvariant()
       [IO.File]::WriteAllText((Join-Path $inviteDir "$seat.txt"), $invite)
       @{ hash = $hash; roomId = $roomId; expiresAt = $expiry; host = ($seat -eq 'host') }
     }
     [IO.File]::WriteAllText($env:SIEGE_INVITES_FILE, (ConvertTo-Json -InputObject @($invites)))
   } finally {
     $rng.Dispose()
     $sha.Dispose()
     Remove-Variable invite -ErrorAction SilentlyContinue
   }
   ```

3. Set the precise HTTPS origin for your device, build as above, and start the backend in private mode. Then run `tailscale serve --https=443 3001` from a separate Windows Administrator console. Confirm its output says the service is available within the tailnet, and open the HTTPS site in a fresh browser profile to confirm it asks for an invitation. Keep Funnel and router port forwarding disabled. [Serve CLI](https://tailscale.com/docs/reference/tailscale-cli/serve)

   ```powershell
   $env:SIEGE_MODE = 'private'
   $env:SIEGE_HOST = '127.0.0.1'
   $env:PORT = '3001'
   $env:SIEGE_PRIVATE_ORIGIN = 'https://game-host.example.ts.net'
   $env:SIEGE_DB_PATH = Join-Path $inviteDir 'private.sqlite'
   npm --prefix backend start
   ```

4. Send the HTTPS address and each tester's individual invitation through an approved private channel. Use the password field in the site to redeem it. Keep raw tokens out of URLs, screenshots, logs, and source control. Remove the delivery copies after distribution. The server writes a `.used` marker alongside the manifest on redemption. Issued credentials survive restarts and remain valid until revoked or until their original 24-hour expiration.
5. To revoke a tester's app invitation or active session, create an empty file next to the manifest named `testers.json.<invitation-hash>.revoked` using the hash from that tester's manifest entry. Subsequent requests, reconnection, and state broadcasts check it. Also remove or suspend the device or tester as appropriate in Tailscale. Stop the foreground Serve process and the app after the session. [Tailnet offboarding](https://tailscale.com/docs/features/sharing/how-to/offboard)

### Replacement invitations

Issue replacements for expired, revoked, lost, or interrupted redemptions when the player cannot use guest recovery. Stop the backend and use the generator in step 2 in a separate restricted directory. Add the new hash records to the deployed manifest and retain the existing `.used` and `.revoked` markers. Set `SIEGE_INVITES_FILE` back to the deployed path before starting the backend. Use a lobby room or a fresh room code for replacement players, and grant creation privilege only to designated hosts. Each replacement invitation creates a new identity. An approved guest recovery code restores the original identity.

## Architecture Overview

The application follows a client-server architecture with:
- A secure backend using Node.js and Socket.IO for real-time communication
- Shared TypeScript types between frontend and backend
- Session-based authentication using cryptographic credentials
- Match management system to coordinate multiplayer games

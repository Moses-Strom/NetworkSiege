# Network Siege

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

For local development, run `npm --prefix backend run dev` and `npm --prefix frontend start` in separate terminals. The React development server connects to `http://127.0.0.1:3001` by default. Leave `REACT_APP_BACKEND_URL` unset for the production build so the browser uses the origin that served the frontend.

## Alpha 0.4C · Match History and rematches

Open **Match History** to browse your completed rounds, compare final scores, or open a debrief. You can inspect objective outcomes, score progression, service uptime, and the retained event timeline. Return to the room at any time. The match continues while you browse. Your completed matches survive a backend restart and remain in history after the room closes.

After the debrief, the current room owner can choose **Set up rematch**, select the difficulty, duration, preparation time, and seed, then open the rematch lobby. The room code, team roles, seat limits, and private invitation scope carry forward. Players mark ready again before the owner starts. Each round gets a new match ID, deadlines, virtual environment, objectives, score, and team notes.

Your existing guest session grants access to rounds you participated in. Everyone in the recorded roster can see the shared debrief and final scores. Only teammates from that round can see its team notes. Guest sessions still expire after 24 hours. Keep the original browser tab and use **Match History** while that session is valid. A legacy room can only provide the roster and history it still has at migration. See [persistence operations and recovery](docs/PERSISTENCE.md).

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

The default database is `data/network-siege.sqlite` under the repository root. Set `SIEGE_DB_PATH` to use a different file. Use one backend process per database and a separate path for each deployment mode. Keep this file on a local disk in a directory writable only by the server account. See [persistence operations and recovery](docs/PERSISTENCE.md) for details on guarantees, backups, and startup diagnostics.

## Alpha 0.2 · Small Business Portal

Blue starts with virtual consoles for the portal and security operations hosts. Red starts with a workstation, public hostname, and fictional identity cards. Successful probes add devices to that player's Network view. The dark workspace gives each role its authorized views. Spectators can watch the public service status during play and see the shared debrief when the match ends.

Use **Terminal** to select a console. Enter submits, Up and Down recall commands, Tab completes commands and common paths, Ctrl+C clears draft input, and Ctrl+L clears the visible transcript. Commands complete atomically on the server. Scrollback and draft input are stored in the page. Reconnecting with the same guest identity restores each authorized console's working directory and any live virtual SSH session.

| Activity | Commands |
|---|---|
| Inspect state | `help`, `ls -la`, `cat`, `grep TEXT FILE`, `find PATH -name NAME`, `stat`, `id`, `groups` |
| Check the network | `ping HOST`, `dig HOSTNAME`, `nmap HOST`, `nmap -sn VIRTUAL-SUBNET/24`, `curl http://HOST/` |
| Use a virtual SSH card | `ssh [-p PORT] -i CARD USER@HOST`, `exit` |
| Administer Linux | `sudo`, `chmod`, `chown`, `usermod`, `passwd`, `edit FILE LINE "TEXT"` |
| Validate and apply SSH settings | `sudo sshd -t`, `systemctl status ssh`, `sudo systemctl reload ssh`, `sudo sshctl list` |
| Investigate | `journalctl -u UNIT`, `sudo cat /var/log/auth.log`, focused queries in **Monitoring** |
| Manage the virtual firewall | `sudo ufw status verbose`, `sudo ufw allow 80`, `sudo ufw deny out 53`, `sudo ufw delete deny out 53` |

Use `help COMMAND` for the bounded syntax. The fictional `edit` command replaces one line, appends when given line `0`, and removes a selected line with an empty quoted value. The authorized local Blue console supports `recovery sudo` if an audit change removes the operator's sudo grant. Configuration edits affect SSH after validation and successful reload or restart. Firewall changes affect virtual service connections, including DNS, SSH, and journal forwarding.

Port availability, systemd process status, local journals, and central collection answer different questions. When a host cannot forward to `soc-01`, use its local journal to investigate. Central collection keeps previously received events without backfilling missed entries. A configured sensor can generate separate security events.

### Timing and scoring

The match duration defaults to 30 minutes. Set Preparation explicitly in seconds, or leave it automatic for one quarter of the total duration capped at 60 seconds. Attack uses the remaining time. The server owns the deadlines and keeps time through disconnects.

- Blue earns up to 60 points from measured Attack availability across the public portal, portal authentication, and internal DNS. Each check is weighted equally. A firewall rule can lower the score while the application process stays running.
- Red earns 30 points for each objective that actually holds for 20 seconds. The server contains an objective if the condition clears before the window closes.
- Blue earns 10 points if both modeled access routes are meaningfully attempted and remain verifiably closed through a three-second review window. The portal exercise continues on the same deadline. Restarts and routine configuration changes earn no direct points.
- The debrief shows service uptime, objective outcomes, scores, and the retained timeline. Equal scores produce a tie.

The direct local API accepts `ruleset: 'classic'` for the Alpha 0.1 exercise. Browser-created rooms and private testing use the operational rules. See [verified tasks](TASKS.md) and the [developer scenario rules](docs/OPERATIONAL_SCENARIO.md).

### Alpha 0.3 operational changes

- Choose Beginner, Intermediate, or Advanced when creating a room. Enter the same seed and difficulty to reproduce the starting exercise, or leave the seed blank to generate one. Intermediate is the default. Difficulty and seed affect monitoring coverage, virtual configuration, or segmentation. The lobby shares the selected difficulty.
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

Use Tailscale Serve with the backend bound to `127.0.0.1` and `SIEGE_MODE=private`. Private mode refuses startup if the invitation manifest or HTTPS origin is missing or invalid. The application requires a fresh invitation or its valid session credential at Socket.IO connection time, including for loopback connections. Use one host invitation per room. That host can create another match for the assigned room after the last player leaves and the previous room closes. [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)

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

Issue replacements for expired, revoked, lost, or interrupted redemptions. Stop the backend and use the generator in step 2 in a separate restricted directory. Add the new hash records to the deployed manifest and retain the existing `.used` and `.revoked` markers. Set `SIEGE_INVITES_FILE` back to the deployed path before starting the backend. Use a lobby room or a fresh room code for replacement players, and grant creation privilege only to the designated host. Each replacement gets a new identity, so an invitation cannot reclaim an expired or revoked player's seat in a match that already started.

## Architecture Overview

The application follows a client-server architecture with:
- A secure backend using Node.js and Socket.IO for real-time communication
- Shared TypeScript types between frontend and backend
- Session-based authentication using cryptographic credentials
- Match management system to coordinate multiplayer games

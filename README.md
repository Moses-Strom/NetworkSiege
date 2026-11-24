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

The direct local API accepts `ruleset: 'classic'` for the Alpha 0.1 exercise. Browser-created rooms and private testing use Alpha 0.2. Rooms, browser sessions, virtual systems, and events are in memory. See [verified tasks](TASKS.md) and the [developer scenario rules](docs/OPERATIONAL_SCENARIO.md).

## Windows trusted-LAN testing

Use this mode only on a trusted private network. Build the production frontend and backend as above. In PowerShell, use `Get-NetIPConfiguration` to find the host's active private IPv4 address and replace the sample value below with that address.

```powershell
$env:SIEGE_MODE = 'lan'
$env:SIEGE_HOST = '192.168.1.25'
$env:PORT = '3001'
npm --prefix backend start
```

From another device on the same LAN, open `http://192.168.1.25:3001` using the corresponding host address. If Windows Firewall blocks it, an administrator can add an inbound TCP rule for the selected port on the **Private** profile, scoped to known tester IP addresses or the trusted subnet. Remove the test rule afterward and clear `SIEGE_MODE` and `SIEGE_HOST` to return to loopback development. Keep the server off public interfaces and avoid router port forwarding. [Windows Firewall rule reference](https://learn.microsoft.com/en-us/powershell/module/netsecurity/new-netfirewallrule?view=windowsdefender)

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
   npm --prefix backend start
   ```

4. Send the HTTPS address and each tester's individual invitation through an approved private channel. Use the password field in the site to redeem it. Keep raw tokens out of URLs, screenshots, logs, and source control. Remove the delivery copies after distribution. The server writes a `.used` marker alongside the manifest on redemption. Active browser credentials are valid for up to 24 hours and end on revocation or server restart.
5. To revoke a tester's app invitation or active session, create an empty file next to the manifest named `testers.json.<invitation-hash>.revoked` using the hash from that tester's manifest entry. Subsequent requests, reconnection, and state broadcasts check it. Also remove or suspend the device or tester as appropriate in Tailscale. Stop the foreground Serve process and the app after the session. [Tailnet offboarding](https://tailscale.com/docs/features/sharing/how-to/offboard)

### Replacement invitations after a restart

Restarting the backend discards sessions, room grants, and matches. Durable recovery is deferred to the planned SQLite milestone. Unexpired, unused, unrevoked invitations from the manifest can still be redeemed.

Stop the backend and save the deployed manifest path. Use the generator in step 2 in a separate restricted directory to produce fresh tokens and hashes for affected testers. Use the original room ID and grant host access only to the designated host. Add the new hash records to the deployed manifest and keep its existing `.used` and `.revoked` files. Retain only the invitation records you intend to continue accepting, and record which hash belongs to each replacement. Set `SIEGE_INVITES_FILE` back to the deployed manifest path before starting the backend in private mode. Distribute the replacement tokens through the private channel. Testers reload the site and redeem their new invitations. The host can then create a new match.

## Architecture Overview

The application follows a client-server architecture with:
- A secure backend using Node.js and Socket.IO for real-time communication
- Shared TypeScript types between frontend and backend
- Session-based authentication using cryptographic credentials
- Match management system to coordinate multiplayer games

# Private playtest deployment

Build from source using the [root setup guide](../README.md#getting-started). Use a separate SQLite database for each deployment. Review the [security controls](BETA_RC3_SECURITY.md), [two-device checklist](BETA_RC2_VALIDATION.md), and [restore procedure](PERSISTENCE.md#private-restore-acceptance-drill) before inviting testers.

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

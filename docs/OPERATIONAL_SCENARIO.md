# Small Business Portal developer rules

The Alpha 0.2 rules run on the server. The room seed selects the portal's virtual address and the mode of its scheduled-task file. Blue starts with console access to `web-01` and `soc-01`. Inspecting the hosts' resolver configuration and probing the DNS address can add `dns-01` to a Blue player's inventory. Red starts on `red-01` and can learn the portal through the public DNS record or an in-memory ICMP sweep. Each player has a separate discovery set and console context.

## Objective conditions

| Objective | Paths | Containment |
|---|---|---|
| Maintain a remote session | Authenticate to the portal using the scenario's support password card or release key card | Disconnect the session, stop the listener, or block its virtual route. Changing a new-login policy leaves a live shell until it is disconnected. |
| Interrupt the portal | Use the support account's seeded group grant to stop either the portal entry point or its authentication dependency | Restore the affected unit. The second path leaves nginx running with its dependency unavailable. |
| Maintain profile drift | Apply maintenance mode from an authorized remote portal shell, or use the workstation's seeded application grant against a discovered, reachable portal | Restore the approved profile. Restricting the grant prevents further profile changes. |

Each objective scores once after a 20-second hold. Only Red-caused unit stops count toward the service objective. A Blue outage still affects uptime. After both correctly addressed SSH card routes have been attempted against a running listener, the server verifies that both are blocked by current policy for three seconds. Incorrect card/account combinations, requests to the wrong port, and an offline listener do not qualify. Stable exhaustion awards a prevention bonus and assigns the available profile objective while leaving the clock, defenses, and existing world state in place.

## Linux and network behavior

- `/etc/passwd`, `/etc/group`, and `/etc/shadow` are generated from the virtual account model. `/etc/sudoers` recognizes literal user grants and primary-group grants, with syntax `operator ALL` or `%ops ALL`. An account lock blocks new SSH sessions. A group change immediately changes its virtual sudo permission. The local Blue console can recover its sudo grant.
- SSH supports `PermitRootLogin`, `PasswordAuthentication`, `PubkeyAuthentication`, `AllowUsers`, `AllowGroups`, and `Port`. It validates disk configuration before changing the effective settings. Authorized-key ownership and write permissions are checked against the account and root. Card names are scenario identifiers. Root login starts disabled and Blue's `ops-card` can test authorized administration.
- UFW uses the first matching ordered rule for the destination port and direction. If none matches, the direction's default applies. Use `icmp` for the virtual ping rule. Local connections bypass the host firewall. Segment policy continues to apply. The command layer logs firewall decisions for explicit probes when virtual logging is enabled.
- The server walks dependencies through the same reachability checks used by probes and scoring. Process status and application availability can differ. The virtual `cron` service recognizes the seeded report entry at five-minute simulation boundaries and verifies execution permission within the virtual filesystem.
- The local journal and `/var/log/auth.log` expose host observations. Central collection requires a running host forwarder, a reachable collector, and allowed traffic on its virtual port. `auditd` can emit a separate security event for a refused SSH authentication. Skipped events remain local. The events and transcripts are bounded and discarded when their in-memory room closes or the server restarts.

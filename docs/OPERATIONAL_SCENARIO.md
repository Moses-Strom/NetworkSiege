# Small Business Portal developer rules

The operational rules run on the server. Blue starts with console access to `web-01` and `soc-01`. Inspecting the hosts' resolver configuration and probing the DNS address can add `dns-01` to a Blue player's inventory. Red starts on `red-01` and can learn the portal through the public DNS record or an in-memory ICMP sweep. Each player has a separate discovery set and console context.

## Deterministic starting profiles

| Difficulty | Starting conditions |
|---|---|
| Beginner | The portal authentication sensor and all server journal forwarders start enabled. |
| Intermediate | The seed determines whether the portal authentication sensor and DNS server forwarder start enabled. |
| Advanced | The collector starts on its own telemetry subnet and the application subnet cannot initiate SSH to it. The portal SSH service starts with password authentication disabled, and the seed determines whether the DNS forwarder starts enabled. |

All three profiles also use the seed to determine the portal address and its scheduled-task file mode. Reuse the profile and seed to reproduce the starting configuration. The legacy `normal` and `hard` settings keep their Alpha 0.2 starting configurations. The server omits the seed from lobby snapshots and applies discovery and role filtering to simulation snapshots.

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
- UFW uses the first matching ordered rule for the destination port, direction, and optional transport. A bare port matches TCP and UDP. If no rule matches, the direction's default applies. Use `icmp` for the virtual ping rule. Local connections bypass the host firewall. Segment policy continues to apply. Firewall events for explicit connection attempts identify transport.
- The fictional resolver uses `/etc/resolv.conf` for hostname queries. Its administrator command accepts host addresses in the simulation's documentation subnets. A valid address without a DNS listener leaves queries unavailable. Direct virtual IP probes still use the network reachability rules, and the scored internal DNS check uses the portal host's configured resolver over UDP.
- The server walks dependencies through the same reachability checks used by probes and scoring. Process status and application availability can differ. The virtual `cron` service recognizes the seeded report entry at five-minute simulation boundaries and verifies execution permission within the virtual filesystem.
- The local journal and `/var/log/auth.log` expose host observations. Central collection requires a running host forwarder, a reachable collector, and allowed traffic on its virtual port. `auditd` can emit a separate security event for a refused SSH authentication. Skipped events remain local. Bounded journal state and the retained event timeline survive backend restarts until the last member leaves and the room closes. Terminal scrollback and drafts live in the browser. See [persistence operations and recovery](PERSISTENCE.md).
- Journal forwarding uses the active destination loaded from `/etc/journal-forwarding.conf`. Starting, restarting, or reloading the forwarder validates the staged `Collector=ADDRESS` setting before replacing its active destination. Blue sees each known host's forwarding state independently of the collector process.

# Small Business Portal developer rules

The operational rules run on the server. Blue starts with console access to `web-01` and `soc-01`. Inspecting the hosts' resolver configuration and probing the DNS address can add `dns-01` to a Blue player's inventory. Red starts on `red-01` and can learn the portal through the public DNS record or an in-memory ICMP sweep. Each player has a separate discovery set and can keep separate shell contexts on the same authorized base console.

## Deterministic starting profiles

| Difficulty | Starting conditions |
|---|---|
| Beginner | The portal authentication sensor and all server journal forwarders start enabled. |
| Intermediate | The seed determines whether the portal authentication sensor and DNS server forwarder start enabled. |
| Advanced | The collector starts on its own telemetry subnet and the application subnet cannot initiate SSH to it. The portal SSH service starts with password authentication disabled, and the seed determines whether the DNS forwarder starts enabled. |

All three profiles also use the seed to determine the portal address and its scheduled-task file mode. Reuse the profile and seed to reproduce the starting configuration. The legacy `normal` and `hard` settings keep their Alpha 0.2 starting configurations. The server omits the seed from lobby snapshots and applies discovery and role filtering to simulation snapshots.

## Topology observations and guidance

During a live operational round, topology points come from each player's authorized inventory. The graph shows the latest explicit ICMP or HTTP observation for each known source and destination address pair. In new rounds, Blue can view live interface state and routing tables on known devices. Red sees observed endpoint addresses for other devices. Observations retain their timestamps and addresses after configuration changes. Blue also receives the live public portal health check, and the debrief can show the completed round's wider topology.

Beginner and Intermediate use different role-specific checklists. The server records each milestone once and writes it in the existing SQLite room checkpoint. Discoveries and evidence stay scoped to the player who observed them. An authorized Blue response and a separate healthy service check can complete a shared recovery milestone. Scores still follow the competition rules below. Advanced has no checklist. Older checkpoints without observations load with empty observation fields, and rematches start with fresh observations.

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
- The collector in new Beginner and Intermediate rounds has an operations interface at `198.51.100.60` and an application interface at `192.0.2.60`. A numeric destination selects its interface. A name selects the primary address. An unaddressed or down interface cannot receive connections. New operational rounds contain one IPv4 address per interface and use editable routing. Existing rounds retain their saved layout and route selection.
- Connected routes use each link's configured prefix. Static routes use the scenario gateway on the selected interface, typically the first usable address in its segment. The longest eligible prefix wins, with connected routes winning ties. Routed requests require a usable return path. The virtual firewall treats replies to permitted flows as established traffic. Segment policy continues to apply to the initiating flow. Gateways abstract a shared routed fabric.
- Blue can use `sudo ip addr add|del|replace ADDRESS/PREFIX dev INTERFACE`, `sudo ip link set dev INTERFACE up|down`, and `sudo ip route add|del DESTINATION via GATEWAY dev INTERFACE`. The supported interface prefixes run from /24 through /32 within the assigned segment. Route destinations can use `default`. For an address-specific TCP or UDP rule, use `sudo ufw allow in on eth0 from ADDRESS to ADDRESS port PORT proto tcp`. Either address may be `any`, and the same form supports `deny`, `out`, `udp`, and `delete`.
- The server walks dependencies through the same reachability checks used by probes and scoring. Process status and application availability can differ. The virtual `cron` service recognizes the seeded report entry at five-minute simulation boundaries and verifies execution permission within the virtual filesystem.
- The local journal and `/var/log/auth.log` expose host observations. Central collection requires a running host forwarder, a reachable collector address, and allowed traffic on its virtual port. `auditd` can emit a separate security event for a refused SSH authentication. Skipped events remain local. Bounded journal state, the retained event timeline, and submitted terminal history survive backend restarts while the room is retained. Unsubmitted drafts stay in the open browser page. See [persistence operations and recovery](PERSISTENCE.md).
- Journal forwarding uses the active destination loaded from `/etc/journal-forwarding.conf`. Starting, restarting, or reloading the forwarder validates the staged `Collector=ADDRESS` setting before replacing its active destination. Blue sees each known host's forwarding state independently of the collector process.

## Security maintenance exercise

New Beginner and Intermediate rounds model Debian 12 security maintenance on `web-01` and `soc-01`. The portal has a pending OpenSSH security update, while the collector runs the fixed build at the start. `dns-01` hosts the fictional security repository. Its hostname must resolve and its virtual TCP port 443 must be reachable for refresh or download. See the [vendor-backed package catalog](CVE_CATALOG.md).

1. Read `/etc/os-release`, run `dpkg-query -W openssh-server`, and inspect `patchctl status` on `web-01`.
2. Refresh the virtual index with `sudo apt update` and use `apt list --upgradable`. Package holds on any of the three tracked OpenSSH packages block the atomic update. Inspect holds with `apt-mark showhold`.
3. Apply `sudo apt install --only-upgrade openssh-server` or `sudo apt upgrade`. `patchctl status` shows both the installed and runtime builds. Install and reload leave the prior SSH runtime in place.
4. Validate with `sudo sshd -t` and restart with `sudo systemctl restart sshd`. Review configuration if validation fails. Run `patchctl verify` to check the package, runtime, DNS, and SSH reachability from `dns-01`.
5. Review the local journal and the Monitoring view. If the collector was unreachable, missed evidence stays local. A successful portal verification completes the Blue guidance step and can earn one 10-point remediation award in the final result. Verification during Preparation is eligible for credit when Attack begins if checks still pass.

To practice network recovery, bring down the collector's `eth0` from its local console. Portal forwarding to the operations address fails while the application address remains available. Restore `eth0`, or stage the reachable application address in the portal's forwarder configuration and reload it.

## Kernel maintenance profile

Select **Small Business Portal · Kernel Maintenance** in the create-room form. All three difficulties support this profile. Beginner and Intermediate include maintenance guidance. Rematches inherit the profile and start with fresh package and service state.

1. Open Blue's `web-01` console. Compare `uname -r`, `dpkg -l`, and `patchctl status kernel`.
2. Run `sudo apt update`, then use `apt list --upgradable` and `apt-cache policy linux-image-amd64` to inspect the candidate. Run `sudo apt install linux-image-amd64` to update the kernel independently of OpenSSH. `sudo apt upgrade` can stage both updates. The installed list retains the old kernel, and the assessment reports that a reboot is pending.
3. Choose a maintenance window. `sudo reboot` or `sudo shutdown -r now` starts a five-second virtual outage. The portal, authentication, and DNS reachability checks from the portal host can fail during the outage. Virtual SSH sessions to or from the rebooting device close. A reboot on the collector interrupts central forwarding and missed records stay local.
4. After the host returns, use `uname -r`, `systemctl status nginx`, and `curl http://portal.siege.test` to check recovery. Startup honors `sudo systemctl enable UNIT` and `sudo systemctl disable UNIT`. Invalid SSH or forwarding configuration may prevent its service from starting. Use the local console and journal to correct the configuration and start the unit.
5. Run `patchctl verify kernel`. Verification requires the fixed running kernel, reachable SSH from `dns-01`, and working required-service checks on the portal. The final result can award 10 points once for kernel remediation. If OpenSSH was updated before boot, starting its daemon loads the updated OpenSSH build. Its verification remains separate.

Attack-phase uptime reflects every outage. A reboot required to activate an installed fix waives the extra Blue self-disruption penalty during the boot window. An unnecessary reboot or a service that stays down after maintenance can incur that additional penalty. The deadline, startup configuration, findings, journal, and score history use the room checkpoint. A backend restart uses the original virtual boot deadline. The match deadline still ends the round, including when maintenance is in progress.
# Corporate Enterprise

Select **Corporate Enterprise** in the room creation form. This operational round uses a historical package exercise dated July 1, 2025.

| Device | Distribution or role | Workload |
| --- | --- | --- |
| `web-01` | Ubuntu 22.04 | Portal, application authentication adapter, and curl maintenance |
| `admin-01` | Ubuntu 24.04 | Management workstation and sudo maintenance |
| `soc-01` | Debian 12 | Central journal collection and virtual reboot |
| `internal-01` | Rocky Linux 9 | Employee intranet, SSH maintenance, and two addresses on `eth0` |
| `directory-01` | Virtual directory | Shared authentication dependency and exercise account review |
| `dns-01` | Virtual DNS | Internal name resolution and release-specific fictional package mirrors |
| `employee-01` | Employee workstation | Source of required portal and intranet checks |
| `edge-01` | Virtual router | Interface state, forwarding service, router firewall, and transit logging |
| `red-01` | Exercise workstation | Red's local console and authorized exercise channel |

### Availability and monitoring

- The portal and intranet depend on DNS and directory reachability. The Rocky SSH service also depends on the directory. Management SSH requires an authorized virtual identity, an active SSH service, and a viable path from the management segment.
- Cross-segment traffic needs a working forward and return path through `edge-01`. Its interfaces, `routing` service, and UFW rules affect virtual traffic. The existing `ip` commands manage addresses, links, and host routes. Host and router UFW rules can match interfaces or addresses. The simulator models one connected router with static segment policy.
- Blue can inspect authentication decisions, package transactions, service changes, forwarding health, and configuration events. Required service failures that occur together generate a correlation warning. A forwarding outage keeps new events local until service returns. Old local events stay in the retained local journal and debrief.
- Beginner enables all forwarding feeds initially. Intermediate starts with a stopped directory forwarder. Advanced also restricts the portal exercise channel, starts the portal with a direct proxy profile, and omits the guidance checklist.

### Play a round

Red can observe the portal and intranet from the exercise workstation. During Attack, `help exercisectl` lists three preset exercise requests. The associated service must be known and reachable before a request can take effect. Each request starts the standard response window if its state prerequisites pass. Blue can restore the intranet unit, review and clear the synthetic directory session, or restore the portal profile. Restricting the portal change channel before an eligible request can earn prevention credit.

Blue can use `patchctl status` and `patchctl verify` on the tracked systems. For APT, refresh the release's index and upgrade the relevant package or its tracked dependency group. For Rocky, `rpm -q`, `rpm -qa`, `dnf list installed`, `dnf check-update`, and `dnf updateinfo list|info` inspect the fixture. `sudo dnf update --security` or `sudo dnf upgrade PACKAGE` installs the tracked BaseOS update. Validate and restart `sshd`, then verify the updated service. `dnf check-update` returns status 100 when an update exists. Use repository reachability and the advisory status to investigate failures.

Competition v5 measures portal, portal authentication, DNS, directory, intranet, and collector uptime. It awards each maintenance, objective, or prevention outcome once per category. The room's scenario, package state, notes, observations, configuration, and deadlines survive a backend restart. A rematch preserves scenario selection and starts from the new difficulty and seed. See the [advisory catalog](CVE_CATALOG.md#corporate-enterprise-exercises).

# E-commerce Infrastructure

Choose **E-commerce Infrastructure** in the create-room form. Beginner and Intermediate offer different operations checklists. Advanced omits the checklist.

| Virtual device | Segment | Operational responsibility |
| --- | --- | --- |
| `web-01` | Public storefront | Serves the storefront and controls checkout intake. Hosts the Debian OpenSSH maintenance exercise. |
| `orders-01` | Order processing | Uses the catalog database and inventory service. Sends order notifications. |
| `db-01` | Business data | Stores synthetic order records and models catalog read and order append permissions. |
| `inventory-01` | Business data | Supplies the training catalog and deducts stock on committed orders. |
| `mail-01` | Management | Delivers notifications to fictional inboxes. |
| `dns-01` | Management | Resolves the storefront and hosts the fictional package mirror. |
| `admin-01` | Management | Inspects business service health and reaches managed devices over authorized SSH. |
| `employee-01` | Management | Inspects business health and writes the synthetic customer check journal. |
| `soc-01` | Telemetry | Receives forwarded journals and runs detection rules. |
| `edge-01` | All six segments | Routes traffic through the virtual interface and firewall model. |
| `red-01` | External test client | Observes the public storefront and requests predefined continuity drills. |

### Customer activity and scoring

A synthetic customer attempts checkout every 30 seconds of Attack before the match deadline. An Attack phase of 30 seconds or less gets one attempt at its midpoint. The seed picks the starting product in a repeatable rotation. The workflow checks DNS, storefront HTTP, the order application, catalog database access, inventory, and checkout configuration. A successful checkout appends an order and deducts one item. A delivery failure leaves the committed order intact and records failed notification delivery. The state keeps cumulative counts and the latest 32 committed orders. All records represent fictional products and transactions.

Competition v6 integrates eight required checks over Attack. The terminal and scoring use the same dependency evaluator. A running application can be unavailable when its database or inventory dependency fails. A checkout failure can leave the storefront reachable. Notification health has its own score line. The final timeline includes checkout and notification totals. The replay shows retained observations and score samples.

### Operations and continuity drills

- Blue can use `shopctl status` on an operations workstation and `shopctl check SERVICE` on the console that owns the service. The accepted service names are `storefront`, `application`, `database`, `inventory`, `checkout`, and `notifications`.
- On `db-01`, `shopctl databases` lists the fictional database, and `sudo shopctl orders` and `sudo shopctl grants` inspect recent orders and the configured service account. On `inventory-01`, `shopctl inventory` lists stock. `sudo shopctl restore SERVICE` restores the managed configuration on its owning host. The administrator can use `systemctl` to restore a paused unit and `shopctl check SERVICE` to verify recovery.
- Red must successfully observe the storefront's HTTP response before requesting an Attack-phase continuity drill. The drills pause checkout or notifications or place the storefront in maintenance. Each starts a response window and can be scored once. Blue can close individual drill paths from the relevant service console with `sudo shopctl protect DRILL`. Closing a path keeps the corresponding business service active.
- The Debian OpenSSH exercise reuses the existing release-specific package inventory. Refresh the fictional APT mirror, install the tracked update, validate and restart SSH, then run `patchctl verify` while checkout is healthy. The archived round can award maintenance credit once. [Advisory catalog](CVE_CATALOG.md)

### Detection and recovery

The collector can alert on a forwarded synthetic customer failure or correlate at least two different forwarded required-service failures within 15 seconds. An alert references the observed device and event number. Each rule suppresses repeats within that window. Missed events stay local and are excluded from correlation.

Blue can filter alerts by severity and acknowledgment in Monitoring, inspect retained evidence, and open its source device or the collector in Terminal. On `soc-01`, `detectctl rules`, `detectctl alerts open`, `detectctl show ID`, and `detectctl ack ID` inspect and acknowledge alerts. Rule changes require virtual administrator permission. Team notes can reference evidence and an authorized device.

SQLite checkpoints retain orders, drill state, rule settings, evidence, acknowledgments, guidance, and the normal round state. The next customer attempt is derived from the original Attack deadline and processed-attempt count on restart. A rematch creates a fresh scenario and preserves the archived Competition v6 result. [Persistence operations](PERSISTENCE.md)

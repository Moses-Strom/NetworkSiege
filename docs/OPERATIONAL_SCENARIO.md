# Small Business Portal developer rules

The operational rules run on the server. Blue starts with console access to `web-01` and `soc-01`. Inspecting the hosts' resolver configuration and probing the DNS address can add `dns-01` to a Blue player's inventory. Red starts on `red-01` and can learn the portal through the public DNS record or an in-memory ICMP sweep. Each player has a separate discovery set and can keep separate shell contexts on the same authorized base console.

## Integrated review objectives

New Beginner, Intermediate, and Advanced rooms use the shared review objective in all three normal scenarios. The selected scenario controls the virtual accounts, required services, published clues, review data, and timing. Existing in-progress rounds keep their checkpointed rules. Kernel Maintenance and historical exercise versions keep their original objectives.

| Scenario | Support handover | Release handover | Review data | Session / hold |
|---|---|---|---|---|
| Small Business Portal | Visitor publishing policy and local portal authentication | Separate release status and virtual key trust | Portal operations review | 90 s / 20 s |
| Corporate Enterprise | Ubuntu portal support with directory-backed authentication | Rocky Linux intranet publication and separate directory-backed SSH trust | Employee directory access summary | 120 s / 25 s |
| E-commerce Infrastructure | Storefront support with checkout, order API, database and inventory dependencies | Storefront release status and virtual key trust | Order and inventory review updated from synthetic customer activity | 105 s / 25 s |

Red starts with a seed-specific public bookmark in the workstation files. DNS, service observations, and separate publications lead to the routes. A grant requires observations from that player at the selected endpoint. An established session has one account and one host. Account locks, revoked trust, stopped dependencies or a blocked virtual connection can close it. File and group changes can remove verification while leaving the shell open. Blue can close the publishing policy, restrict the portal channel, withdraw account or key trust, change group and file permissions, disconnect sessions, or filter virtual traffic. Red can retry through a remaining route after containment.

Competition v8 awards the round to Red if the authorized simulation confirms the review hold by the deadline, and to Blue otherwise. The debrief reports service uptime, objective points, verified recovery and maintenance awards, and the number of routes hardened. Blue earns prevention credit when both routes are closed by current policy for at least three seconds and required services remain healthy through the deadline. This check needs no Red attempt. Detection requires the audit sensor, forwarding, and the collector rule. Detection timing remains a debrief measurement.

## Alpha 0.10 traffic and guidance

The three normal scenarios enable traffic in new Beginner, Intermediate, and Advanced rounds. `help` lists topics, `help COMMAND` and `man COMMAND` describe virtual syntax, and `help --search KEYWORD` searches the reference. `help next` reports a verified investigation milestone on Beginner, a broader direction on Intermediate, and a neutral message on Advanced.

| Normal scenario | Scheduled activity | Conditional dependency traffic |
| --- | --- | --- |
| Small Business Portal | Portal HTTP, resolver activity, administrative SSH checks, journal forwarding | Portal availability uses the existing application configuration and authentication checks |
| Corporate Enterprise | Employee portal and intranet HTTP, DNS, administrative SSH checks, journal forwarding | Directory authentication and its resolver along the routed application paths |
| E-commerce Infrastructure | Existing scheduled customer visits, administrative SSH checks, journal forwarding | Storefront and order API HTTP, catalog database, stock service and notifications, when reached by the actual order attempt |

The seeded background jobs run every 30, 20, or 12 simulated seconds at Beginner, Intermediate, and Advanced. E-commerce retains its existing customer order schedule. Traffic rows carry virtual IPv4 addresses, transport, ports, direction, outcome, and approximate packet and byte counts. The modeled transports are ICMP, TCP, and UDP. SSH rows identify encryption and carry connection metadata.

Use `tcpdump -i eth0` on the Red workstation to review your own observations. For example, `tcpdump -i eth0 udp port 53 -c 5` displays recent DNS exchanges. Use virtual sudo from an authorized Blue console to inspect an active local interface. Available filters are one protocol (`tcp` or `udp`), one fictional IPv4 host, and one port, combined with spaces. Restricted remote access does not grant capture privileges.

Blue's Monitoring workspace shows observations received from active `auditd` sensors with a reachable, configured journal forwarder. A stopped sensor or disconnected forwarder suppresses new central records while local captures continue where the network path allows them. A service stop, a firewall block, or a denied SSH session can yield connection failure evidence. `detectctl rules` at the collector lists the traffic failure rule. Restore the relevant service, firewall or forwarding path and compare subsequent observations to verify recovery. Existing SSH trust changes and revocation still control remote access and Competition v8 still scores the review objective.

| Observed condition | Available evidence | Blue response and verification |
| --- | --- | --- |
| Virtual SSH policy denies a connection | Encrypted connection metadata and, when authentication is reached, an SSH journal entry | Restrict network access or trust, revoke a session when present, and verify the effective policy and journal |
| Service or dependency becomes unavailable | Failed connection metadata on the observed path. E-commerce checkout stops when a required dependency fails | Restore the service, route or firewall policy. Verify a later connection succeeds and check the resulting service or order state |
| Sensor or forwarding path becomes unavailable | A gap in new central records. Local captures remain available on active, authorized interfaces | Restore the audit service, forwarding configuration, route or collector and confirm new observations arrive |

## Managed SSH administration

New Small Business Portal, Corporate Enterprise, and E-commerce Infrastructure rounds include managed SSH alongside the existing fictional access cards. Blue administrators inspect local policy with `sudo sshctl trust` and use a reachable management console to verify login. The terminal manual describes the commands without publishing credential or policy fixtures to Red.

| Scenario | Example verification path | Managed credential |
| --- | --- | --- |
| Small Business Portal | `soc-01` to `web-01` | Account-bound public-key record with virtual file permission checks |
| Corporate Enterprise | `admin-01` to `internal-01` | User certificate with separate issuer trust and principal authorization, subject to the existing directory dependency |
| E-commerce Infrastructure | `admin-01` to `web-01` | Account-bound public-key record across the management-to-storefront route |

An accepted credential is bound to the existing `operator` account. The login evaluates the account lock, effective SSH account and public-key settings, and the address, listener, routes and firewalls for the connection. Public-key login also requires the virtual account's authorized-key record with safe ownership and file modes. A certificate has a 30-minute validity interval from round start and requires a trusted issuer and an authorized principal for that account. Credential IDs refer to server-owned fictional records. [OpenSSH server configuration](https://man.openbsd.org/sshd_config) · [OpenSSH certificate validity](https://man.openbsd.org/ssh-keygen#CERTIFICATES)

Blue can revoke or reinstate a managed credential and, on the certificate host, change issuer trust and principal authorization. These changes govern new logins. To contain an established session, Blue can use `sudo sshctl disconnect USER` on the target. Managed sessions also end on account lock, a broken virtual SSH path, 15 minutes of simulated session time, or round end. The existing local Blue console, account recovery, and operations card give Blue ways to repair configuration and verify recovery.

Login decisions, managed trust changes and session transitions enter the target's SSH journal. Monitoring receives those events when the configured forwarding path is available. SSH packet observations continue to show encrypted connection metadata. Competition v8 still decides the round through the integrated review objective.

### Alpha 0.11B identity handovers

New rounds in the three standard scenarios have an additional in-game step after a restricted release session. A readable file in that session points to a service's handover. `identityctl follow` checks that the current player read the handover in that session, still has permission to read it, and can reach its required services and destination. The destination evaluates the bound virtual account, account restrictions and synthetic SSH trust. The successful handover replaces the active shell with another restricted shell. That identity can verify a separate review document for the existing Competition v8 objective, even when direct access to the publication route's review file has been removed.

| Scenario | Identity relationship | Blue remediation and verification |
| --- | --- | --- |
| Small Business Portal | A local service owns its handover configuration. Excessive group access exposes it to the release identity. A different local account uses a host-bound synthetic key for restricted document review. | Remove group read access while preserving the service owner's access. Audit the key, terminate an open review session if needed, and verify portal authentication. |
| Corporate Enterprise | An unnecessary supplementary group lets the release identity see the intranet's directory handover. A directory-backed reviewer uses a certificate with its own issuer and principal across the internal-to-management path. | Remove the supplementary membership or narrow SSH trust. Verify directory and intranet health, and confirm that the review session is closed. |
| E-commerce Infrastructure | A storefront configuration grants broader read access than required. The handover depends on the reachable order workflow. The order service uses authorized database and inventory resources under its own identity. | Remove broad storefront read access and retain service-group access. Review the order host's key trust and confirm that storefront, checkout, database and inventory checks still pass. |

Blue can use account and filesystem inspection, service status, and the local SSH trust and session controls. Revocation, CA changes and principal changes block new handovers. Resource changes take effect on the next access check. Account lock, transport loss, expiry or an explicit disconnect can end the session. Local authorization evidence follows the existing forwarding and collector rules. Debriefs retain aggregate identity and service recovery counts. Active rounds from earlier rulesets retain their saved configuration.

## Deterministic starting profiles

| Difficulty | Starting conditions |
|---|---|
| Beginner | The portal authentication sensor and all server journal forwarders start enabled. |
| Intermediate | The seed determines whether the portal authentication sensor and DNS server forwarder start enabled. |
| Advanced | The collector starts on its own telemetry subnet and the application subnet cannot initiate SSH to it. On pre-0.9B Portal rules, the portal SSH service starts with password authentication disabled. The seed determines whether the DNS forwarder starts enabled. |

All three profiles also use the seed to determine the portal address and its scheduled-task file mode. Reuse the profile and seed to reproduce the starting configuration. The legacy `normal` and `hard` settings keep their Alpha 0.2 starting configurations. The server omits the seed from lobby snapshots and applies discovery and role filtering to simulation snapshots.

## Topology observations and guidance

During a live operational round, topology points come from each player's authorized inventory. The graph shows the latest explicit ICMP or HTTP observation for each known source and destination address pair. In new rounds, Blue can view live interface state and routing tables on known devices. Red sees observed endpoint addresses for other devices. Observations retain their timestamps and addresses after configuration changes. Blue also receives the live public portal health check, and the debrief can show the completed round's wider topology.

Beginner and Intermediate use different role-specific checklists. The server records each milestone once and writes it in the existing SQLite room checkpoint. Discoveries and evidence stay scoped to the player who observed them. An authorized Blue response and a separate healthy service check can complete a shared recovery milestone. Scores still follow the competition rules below. Advanced has no checklist. Older checkpoints without observations load with empty observation fields, and rematches start with fresh observations.

## Objective conditions for earlier Portal rounds

| Objective | Paths | Containment |
|---|---|---|
| Maintain a remote session | Authenticate to the portal using the scenario's support password card or release key card | Disconnect the session, stop the listener, or block its virtual route. Changing a new-login policy leaves a live shell until it is disconnected. |
| Interrupt the portal | Use the support account's seeded group grant to stop either the portal entry point or its authentication dependency | Restore the affected unit. The second path leaves nginx running with its dependency unavailable. |
| Maintain profile drift | Apply maintenance mode from an authorized remote portal shell, or use the workstation's seeded application grant against a discovered, reachable portal | Restore the approved profile. Restricting the grant prevents further profile changes. |

Each objective scores once after a 20-second hold. Only Red-caused unit stops count toward the service objective. A Blue outage still affects uptime. After both correctly addressed SSH card routes have been attempted against a running listener, the server verifies that both are blocked by current policy for three seconds. Incorrect card/account combinations, requests to the wrong port, and an offline listener do not qualify. Stable exhaustion awards a prevention bonus and assigns the available profile objective while leaving the clock, defenses, and existing world state in place.

## Stateful Access profile

The Alpha 0.9 prototype remains supported for existing rooms and archives. New rooms select the normal Small Business Portal scenario for integrated access.

- Red starts with a workstation brief. Its bookmark varies by seed. The public service publishes fictional grant information in a virtual notice. The server requires observations of the notice and SSH service at the same endpoint from the player requesting access.
- The support route requires the visitor desk to remain open, the local portal authentication service to be available, and the virtual support identity to pass password policy. The release route uses a separate virtual key policy. Both routes require the review file to be readable by the corresponding account.
- A grant belongs to one terminal session and expires after 45 seconds. Its scope excludes elevation. Account locks and connection loss close the session. Group or file permission changes can remove review access while the session remains open. Withdrawing a grant policy blocks new sessions. Operations can also disconnect a live session.
- A successful read of the internal review starts a 20-second response window. The server checks whether a verified session retains access through that window. Red can use either route. Both valid routes must be tried and denied under current policy before Blue earns prevention credit, and required services must remain healthy through the three-second review. A confirmed completion awards points once. A hold unfinished at the round deadline expires.
- System events follow the existing journal and forwarding rules. The restricted-session collector alert additionally requires the virtual audit sensor and detection rule to be enabled. The debrief retains first discovery, access, verification, collector detection, containment, prevention, completion, and total verified access time. Required-service uptime remains in the existing availability history.

Historical Competition v7 results compare team point totals. At full uptime, Blue earns 60 availability points and a completed Red objective earns 30 points.

## Linux and network behavior

- `/etc/passwd`, `/etc/group`, and `/etc/shadow` are generated from the virtual account model. `/etc/sudoers` recognizes literal user grants and primary-group grants, with syntax `operator ALL` or `%ops ALL`. An account lock blocks new SSH sessions. A group change immediately changes its virtual sudo permission. The local Blue console can recover its sudo grant.
- SSH supports `PermitRootLogin`, `PasswordAuthentication`, `PubkeyAuthentication`, `AllowUsers`, `AllowGroups`, and `Port`. It validates disk configuration before changing the effective settings. Authorized-key ownership and write permissions are checked against the account and root. Card names are scenario identifiers. Root login starts disabled and Blue's `ops-card` can test authorized administration.
- UFW uses the first matching ordered rule for the destination port, direction, and optional transport. A bare port matches TCP and UDP. If no rule matches, the direction's default applies. Use `icmp` for the virtual ping rule. Local connections bypass the host firewall. Segment policy continues to apply. Firewall events for explicit connection attempts identify transport.
- The fictional resolver uses `/etc/resolv.conf` for hostname queries. Its administrator command accepts host addresses in the simulation's documentation subnets. A valid address without a DNS listener leaves queries unavailable. Direct virtual IP probes still use the network reachability rules, and the scored internal DNS check uses the portal host's configured resolver over UDP.
- The collector in new Beginner and Intermediate rounds has an operations interface at `198.51.100.60` and an application interface at `192.0.2.60`. A numeric destination selects its interface. A name selects the primary address. An unaddressed or down interface cannot receive connections. New operational rounds contain one IPv4 address per interface and use editable routing. Existing rounds retain their saved layout and route selection.
- Connected routes use each link's configured prefix. Static routes use the scenario gateway on the selected interface, typically the first usable address in its segment. The longest eligible prefix wins, with connected routes winning ties. Routed requests require a usable return path. The virtual firewall treats replies to permitted flows as established traffic. Segment policy continues to apply to the initiating flow. Gateways abstract a shared routed fabric.
- Blue can use `sudo ip addr add|del|replace ADDRESS/PREFIX dev INTERFACE`, `sudo ip link set dev INTERFACE up|down`, and `sudo ip route add|del DESTINATION via GATEWAY dev INTERFACE`. The supported interface prefixes run from /24 through /32 within the assigned segment. Route destinations can use `default`. For an address-specific TCP or UDP rule, use `sudo ufw allow in on eth0 from ADDRESS to ADDRESS port PORT proto tcp`. Either address may be `any`, and the same form supports `deny`, `out`, `udp`, and `delete`.
- The server walks dependencies through the same reachability checks used by probes and scoring. Process status and application availability can differ. The virtual `cron` service recognizes the seeded report entry at five-minute simulation boundaries and verifies execution permission within the virtual filesystem.
- The local journal and `/var/log/auth.log` expose host observations. Central collection requires a running host forwarder, a reachable collector address, and allowed traffic on its virtual port. `auditd` can emit a separate security event for a refused SSH authentication. Skipped events remain local. Bounded journal state, the retained event timeline, and submitted terminal history survive backend restarts while the room is retained. Unsubmitted terminal commands stay in the open browser page. See [persistence operations and recovery](PERSISTENCE.md).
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

### Play a round under the earlier exercise rules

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

### Operations and earlier continuity drills

- Blue can use `shopctl status` on an operations workstation and `shopctl check SERVICE` on the console that owns the service. The accepted service names are `storefront`, `application`, `database`, `inventory`, `checkout`, and `notifications`.
- On `db-01`, `shopctl databases` lists the fictional database, and `sudo shopctl orders` and `sudo shopctl grants` inspect recent orders and the configured service account. On `inventory-01`, `shopctl inventory` lists stock. `sudo shopctl restore SERVICE` restores the managed configuration on its owning host. The administrator can use `systemctl` to restore a paused unit and `shopctl check SERVICE` to verify recovery.
- Red must successfully observe the storefront's HTTP response before requesting an Attack-phase continuity drill. The drills pause checkout or notifications or place the storefront in maintenance. Each starts a response window and can be scored once. Blue can close individual drill paths from the relevant service console with `sudo shopctl protect DRILL`. Closing a path keeps the corresponding business service active.
- The Debian OpenSSH exercise reuses the existing release-specific package inventory. Refresh the fictional APT mirror, install the tracked update, validate and restart SSH, then run `patchctl verify` while checkout is healthy. The archived round can award maintenance credit once. [Advisory catalog](CVE_CATALOG.md)

### Detection and recovery

The collector can alert on a forwarded synthetic customer failure or correlate at least two different forwarded required-service failures within 15 seconds. An alert references the observed device and event number. Each rule suppresses repeats within that window. Missed events stay local and are excluded from correlation.

Blue can filter alerts by severity and acknowledgment in Monitoring, inspect retained evidence, and open its source device or the collector in Terminal. On `soc-01`, `detectctl rules`, `detectctl alerts open`, `detectctl show ID`, and `detectctl ack ID` inspect and acknowledge alerts. Rule changes require virtual administrator permission. Team notes can reference evidence and an authorized device.

SQLite checkpoints retain orders, drill state, rule settings, evidence, acknowledgments, guidance, and the normal round state. The next customer attempt is derived from the original Attack deadline and processed-attempt count on restart. A rematch creates a fresh scenario and preserves the archived Competition v6 result. [Persistence operations](PERSISTENCE.md)

## Alpha 0.12 staged objectives

Competition v9 adds session continuity and business workflow verification alongside the existing restricted review in the three standard scenarios. Either direct publication route can sustain session continuity. A valid onward handover session also qualifies. To verify a workflow, inspect an eligible unit from an authorized restricted session. The server checks the local observation, live session, and required business services throughout the window.

| Scenario | Local evidence | Live business conditions |
| --- | --- | --- |
| Small Business Portal | Portal web unit or portal authentication status | Public portal and service-account authorization. One seed variant also checks internal DNS. |
| Corporate Enterprise | Portal, employee intranet, or directory unit status | Directory and employee intranet reachability from their legitimate clients. One variant also requires the employee portal. |
| E-commerce Infrastructure | Checkout or order application status | Checkout, database and inventory access, and the most recent scheduled customer transaction. One variant also requires successful notification delivery and a reachable notification service. |

The seed selects a workflow dependency variant reproducibly. The local status check describes its business scope. Beginner and Intermediate briefings identify dependencies. Advanced uses a higher completion target and lets players discover dependencies through the terminal. The command list is identical across the three difficulties. Existing handover and trust rules apply to `identityctl follow`.

Blue can restrict publication access, lock virtual accounts, narrow SSH trust, close sessions, change routing or firewall policy, and correct resource permissions. Review permission changes protect the review independently of SSH admission. Contain active access with session teardown or loss of its authorization or network path. Service corrections affect legitimate traffic and workflow verification. Inspect service status, SSH journals, captured traffic and the collector to verify results. Local unit and SSH observations follow existing forwarding policy, and hidden objectives stay private during live play.

### Deadline and scoring

- Red wins after the deadline with any two verified objectives on Beginner or Intermediate. Advanced requires all three. Blue wins if Red falls short. The clock continues even if every route is closed.
- Session continuity and workflow verification each require 20 uninterrupted seconds. Losing the qualifying condition before verification records an interruption and clears the pending window. A newly valid condition starts a full window. A finished verification is permanent for the round. A window that would finish after the deadline expires.
- When no viable restricted admission or active session remains at the deadline and all required services are healthy, unfinished staged objectives record defended outcomes. Prior window interruptions are retained separately.
- The legacy review keeps its original hold and single 30-point award. Staged outcomes decide the result without new point awards. Availability, prevention, remediation and disruption continue to use the existing score ledger. A high uptime score and the round winner can differ.
- Checkpoints preserve the original seed, rules, windows, observations and timestamps on restart. Rematches reset temporary state. Archived Competition v8 rounds retain their original review-only decision rule.

### Human playtest plan

Run each scenario on Beginner, Intermediate and Advanced with two people in independent authenticated browser contexts. Use seed `a` for repeat trials and seed `e` for the other workflow variant. Record the seed and elapsed Attack time rather than wall time. Swap sides in the second trial to account for prior map knowledge.

1. Let both players investigate without coaching. Record time to first meaningful discovery, distinct paths checked, time to first authorized virtual session, and any unclear output or navigation.
2. In separate rounds, have Blue proactively close one admission route and then close both while keeping required services healthy. Record time to mitigation, Red's route changes, denied approaches and observed downtime.
3. Let a verification window start before Blue intervenes. Record the first evidence visible to Blue, detection and containment time, and time to restore legitimate service health. Note which journal or traffic observation led to the decision.
4. Record objective outcomes, interruptions, service uptime, final winner, and grant or service changes that caused confusion. Include an Advanced run with two completed objectives and a late pending third window to verify how players interpret the deadline.
5. Archive the result and compare debrief findings to the playtest log. Record mismatches and usability issues separately from balance observations.

No human sessions have been recorded for these rules. The target counts and response windows are provisional.
## Alpha 0.13 investigation and editing

| Scenario | Console-specific inventory | Background traffic and editable configuration |
| --- | --- | --- |
| Small Business Portal | APT on the supported Debian maintenance consoles | Portal HTTP, DNS, SSH administration and journal forwarding. The virtual SSH and journal-forwarder configurations support validated edits and reloads. |
| Corporate Enterprise | APT on the Ubuntu maintenance hosts, RPM and DNF on the Rocky intranet host | Portal and intranet HTTP, directory authentication, DNS, SSH and forwarding. The portal proxy setting affects the package exposure assessment. |
| E-commerce Infrastructure | `shopctl` on authorized shop consoles | Storefront visits, scheduled checkout, order database, inventory, notifications and forwarding. `AcceptOrders=yes` or `AcceptOrders=no` in the virtual checkout configuration affects order acceptance immediately. |

Red can capture its own workstation traffic and review selected records in Overview. Blue administrators can inspect the retained history on an active local interface. The monitor labels the third or later observed SSH authentication refusal from the same endpoint pair and destination port within 30 seconds.

The capture shows TCP, UDP and ICMP metadata with the simulated application, endpoints, outcome and estimated packet and byte counts. Application labels include DNS, HTTP, encrypted SSH, directory authentication, journal forwarding, repository, database, inventory and mail. SSH authentication decisions can be matched by their connection reference in the collected traffic and journal. Payloads and TLS handshakes are outside this model.

The Kernel Maintenance profile retains its existing Linux and maintenance commands. The investigation and editor features use the same terminal entry points on Beginner, Intermediate and Advanced. New Advanced Small Business Portal rounds include the Debian package inventory while keeping their single-interface collector. Saved rounds restore their recorded inventory. Competition v9 uses its existing thresholds and verification windows, and archives retain their recorded scoring versions. [Terminal reference](guides/03_VIRTUAL_LINUX_AND_CLI.md#alpha-013-command-reference)

## Alpha 0.13B investigation and correlation

- Small Business Portal resolves the virtual portal name before scheduled visits. Portal health and administrative SSH connections use the current virtual service and routing state.
- Corporate Enterprise alternates employee portal and intranet visits. Directory dependencies, DNS, administrative SSH, and forwarding run through the virtual segment rules.
- E-commerce Infrastructure runs separate storefront browsing and scheduled checkout attempts. The order API, database authorization, inventory and notification delivery depend on the corresponding virtual routes and services. The employee journal records the result of each attempt with a `SHOP-n` reference. The same reference is present on related flows when sensors collect them.

Beginner schedules background activity every 30 seconds, Intermediate every 20 seconds, and Advanced every 12 seconds, starting at a seed-derived offset. Higher difficulties sample more forwarding paths. E-commerce Intermediate and Advanced schedule additional storefront lookups and visits. A collector or sensor outage limits central evidence at the time of observation. Previously retained rows remain available after the outage starts.

Red can also inspect background application traffic from an active, authorized review session on its current device. This requires the scenario's review identity, its current review group, and a matching interface observation. The evidence stays private to the player. It can show endpoints, application metadata and availability outcomes. The observation window excludes other players' flows and provides no objective credit.

Blue can filter by time window, endpoint device, transport, application, service, sensor and failures. A correlation reference filters network rows, matching timeline entries and alert evidence. Collected traffic labels repeated network policy denials as well as repeated SSH refusals. The enabled traffic failure rule uses forwarded evidence. A collected status transition back to success can produce a traffic recovery event. Configuration changes and sensor outages can be investigated through the separate timeline and sensor-health display.

The virtual listeners model HTTP and encrypted SSH. HTTPS listeners, TLS negotiation and certificate metadata are outside the current scenario fixtures. DNS shows supported A queries and their simulated result. The HTTP flow describes the visible method, virtual host, modeled path and response when available. Application bodies and credentials are outside capture evidence.

## Alpha 0.14 balance checks

Small Business Portal concentrates access, permissions, and service administration on the portal and its DNS and authentication dependencies. Corporate Enterprise makes Blue balance directory and employee service health against identity and segmentation changes. E-commerce adds distinct checkout, inventory, and notification outcomes. A committed order and a delivered notification are separate results, and one seeded workflow variant requires both.

Every difficulty retains the same virtual command registry. Beginner has more explicit guidance and less background activity. Intermediate retains guidance while providing fewer specific prompts. Advanced adds the third required objective and more frequent activity. Enterprise also changes starting conditions for forwarding and proxy configuration. The [human playtest matrix](BETA_RC2_VALIDATION.md#human-playtesting) measures whether these differences lead to distinct decisions and how much of the added difficulty comes from the victory threshold.

Competition v9 counts completed objectives at the original deadline. In a controlled Portal comparison, a healthy workflow let Red meet the two-objective target without completing Restricted Review. Interrupting the workflow left Red's session intact but changed the winner to Blue while reducing uptime. The test preserves this result as evidence for the [balance assessment](BETA_1_0.md#competition-v9-balance).

## Competition v10

The server selects v10 for new rounds in the three standard scenarios. Existing v8 and v9 saves and archives retain their recorded rules. Kernel Maintenance keeps its existing profile and rules.

- **Red win.** Complete Session Continuity and at least one other objective on Beginner or Intermediate. Advanced requires all three. Continuity requires an authorized restricted session through its 20-second window. Restricted Review requires the existing allowed read and scenario response window. Restricted Workflow Inspection credits an actual local unit status inspection from an authorized restricted shell, including a status report showing an inactive unit. Public availability, successful customer transactions and workstation probes confer no offensive credit.
- **Blue win.** Red falls short, both direct admission paths remain closed by effective account or access policy at the deadline, active restricted sessions are clear, and every essential service remains available throughout Attack. Closing the direct paths also denies fresh handovers that require those paths. An already connected handover can survive credential revocation and requires a valid closure or expiration. Verified operator closure is reported separately from prevention.
- **Contested.** Red falls short and Blue misses at least one security or operational requirement. The final debrief identifies which requirements were missed. Red's earned objectives take priority even when Blue subsequently contains access. There is no point-based tiebreak in v10.

The pre-existing match deadline governs all three results. Completed objectives are permanent and earn credit once. Containment before the continuity or review window completes can interrupt that window. Workflow inspection records the authorized observation immediately. Service failures can still prevent Red from reaching an endpoint or opening a session. The server credits only observed objectives and records the operational failure separately.

| Scenario | Essential services evaluated from the existing business vantage points |
| --- | --- |
| Small Business Portal | Customer portal, portal authentication and internal DNS |
| Corporate Enterprise | Employee portal, portal authentication, internal DNS, directory authentication and employee intranet |
| E-commerce Infrastructure | Storefront and its DNS, order application, checkout, database, stock and order notifications |

Checks use service reachability, dependencies, configured application state and service-account permissions. The E-commerce checkout check uses the order admission model, including dependency and permission checks. Synthetic orders and notifications continue to supply evidence for playtest review. Central journal collection remains visible as a monitoring dependency. Blue business success uses the essential services in the table.

Plan disruptive maintenance during Preparation and verify recovery before Attack. Any essential-service interruption during Attack, including one recovered before the deadline, fails the v10 availability condition. The round reports cumulative downtime, first failure and latest recovery. Even a stop and start in the same clock tick records an interruption. This strict threshold is provisional for human playtests. A brief outage and a long outage both fail the condition and have different recorded durations. Blocking legitimate traffic or removing service-account access can fail the same checks as stopping a process. Security remediation that keeps business operations healthy preserves eligibility.

Beginner retains guided discovery. Intermediate gives fewer prompts and preserves the existing scenario variation. Advanced adds Restricted Review to the required combination and keeps the denser activity and scenario-specific starting conditions. The selected deadline and command registry are shared across difficulties. [Human playtest protocol](BETA_RC2_VALIDATION.md#human-playtesting)

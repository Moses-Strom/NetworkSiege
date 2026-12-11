# Network Siege architecture

See the [Alpha 0.14B readiness assessment](docs/BETA_1_0.md#alpha-014b-readiness-assessment) for the release decision and remaining deployment checks.

Network Siege serves a React and TypeScript workspace from an Express backend. Socket.IO carries validated requests, private terminal replies, and role-filtered projections. The backend is the authoritative writer for each match. Shared Zod schemas validate socket payloads and settings.

## Match state and persistence

The server binds live requests to an authenticated connection and validates room membership, round identity, role, phase, and gameplay action limits. SQLite uses a single exclusive writer and a rollback journal. Each accepted gameplay change is checkpointed before acknowledgment. Absolute deadlines advance preparation, attack, objective response windows, and virtual reboots. Startup validates each snapshot and advances elapsed deadlines before accepting traffic. Completion writes the room checkpoint, immutable archive, and participant index in one transaction. Offline maintenance verifies stored hashes and prepares a backup for a recovery boot. [Persistence operations](docs/PERSISTENCE.md)

Older rounds retain their original simulation markers and scoring version. The Corporate Enterprise scenario and its historical package fixture date have their own snapshot markers. Competition v5 records the expanded availability and maintenance awards. Rematches share the room and seat assignments and create a new round ID and simulation. [Development direction](docs/DEVELOPMENT_DIRECTION.md)

Earlier E-commerce Infrastructure rounds use Competition v6. Saved integrated rounds without the staged objective marker retain Competition v8. The simulation clock schedules synthetic customer activity, and the same virtual dependency checks drive transaction admission, terminal health, and uptime. The round checkpoint stores bounded orders and detection evidence alongside the existing events and score history. [E-commerce scenario](docs/OPERATIONAL_SCENARIO.md#e-commerce-infrastructure)

## Alpha 0.12 objectives

Saved Competition v9 rounds use `objectiveRules=1` in the server's round settings. The staged evaluator uses authorized shells and the service model to verify continuity and workflow health alongside Restricted Review. Fixing review file permissions protects the review while admission continues to follow separate SSH and service policies.

The match scheduler evaluates staged conditions after terminal changes and at absolute deadlines, including customer transactions and session expiry. It persists window deadlines, interruptions and per-shell evidence in the existing room checkpoint. Blue sees ordinary evidence in the local journal and through configured forwarding and traffic collection. Objective transitions are Red-only during play. The final archive stores all outcomes and the required completion count. Service uptime and Competition v8 point categories remain available independently of the v9 win rule. [Scenario objectives](docs/OPERATIONAL_SCENARIO.md#alpha-012-staged-objectives)

In v9 the binary winner depends on completed objectives at the original deadline. Required-service interruptions can prevent workflow completion and still yield a Blue victory. [Competition v9 balance findings](docs/BETA_1_0.md#competition-v9-balance)

## Competition v10

New standard operational rounds and rematches select `objectiveRules=2`. The simulation checkpoints bounded evidence for restricted inspection, continuity, durable admission prevention, verified session closure, and service transitions. It captures active restricted access at the original deadline before routine session teardown. The ended projection and the archive validator use the same adjudicator. The archive preserves the verdict and checks that it agrees with stored objectives, service counters, and evidence.

The live protocol discloses the version and each team's rules. Blue receives the existing authorized journal, traffic, and monitoring evidence. Opponent objectives and aggregate v10 evidence are available in the ended view. Existing point history remains available for diagnosis, and the new verdict uses security and business predicates. [Competition v10 rules](docs/OPERATIONAL_SCENARIO.md#competition-v10)

## Team Operations

- Each operational round owns private Red and Blue task, investigation, note and discovery collections. Records carry a stable ID, creator identity, timestamps and revision. Task and investigation assignments refer to a same-team guest in the current roster. Existing records retain identity and display name through disconnects and departures.
- The normal simulation action endpoint verifies the current socket, guest session, room, round, phase and team. Edits compare the expected revision before writing. Accepted requests store a per-author retry receipt and workflow entry in the same SQLite checkpoint. Conflicts return the latest authorized record. Private changes are sent individually to authenticated teammates.
- Evidence links resolve through the author's authorized server-side view. Inputs contain reference keys. The server stores the corresponding source and observed details so evidence can remain available after the live feed rotates. Being shown a shared reference grants no topology, console or command access.
- Completed results expose finalized records and retained workflow entries only to the historical team. Workflow changes are separate from the journal used by detection and from the rules used by scoring. [Storage, retention and recovery](docs/PERSISTENCE.md#team-operations)

## Virtual simulation

- The terminal resolves allowlisted commands against fictional accounts, files, installed packages, service units, and network state. Player input stays inside the interpreter.
- The reachability evaluator selects the egress and validates the return path. Corporate Enterprise adds a stateful single router, secondary IPv4 addresses, interface-bound listeners, transit firewall checks, and DNS and directory dependencies. Service checks, SSH, package mirror access, journal forwarding, and uptime all use the virtual path model.
- Package inventories track historical release-specific advisories and installation, activation, and verification separately. APT and DNF use their native version ordering. The Debian kernel inventory retains the running and next-boot build lifecycle. [Advisory catalog](docs/CVE_CATALOG.md)
- Required service availability is integrated over Attack time. The server records objective, prevention, and remediation awards by round and outcome. Journal entries record collection at event time. Corporate Enterprise adds required-service transition alerts and a correlation warning for simultaneous losses.
- Blue receives authorized device and monitoring data. Red receives its own successful observations and bounded exercise objectives. Live spectators receive the public projection. Archive reads require historical participation and preserve team-note visibility. [Scenario rules](docs/OPERATIONAL_SCENARIO.md)

## Alpha 0.10 traffic and terminal

The terminal dispatch table owns supported syntax and supplies command names to the React console. Categorized help, manuals, and search use the same table. Contextual guidance uses server-verified player observations. Difficulty changes guidance and scheduled activity without restricting tools.

New integrated rounds carry a `trafficRules: 1` marker. The round clock schedules seeded scenario activity. Service and resolver checks record connection metadata where operations run, including dependencies reached during a real simulated checkout. The traffic ledger reuses route selection, interface and firewall decisions, service health, and forwarding state. Captures use saved interface observations and the effective virtual identity on the current console. The collector receives a traffic record only if an active sensor observes the path and its own configured forwarder reaches the collector. Detection consumes evidence received through that path.

The versioned room checkpoint retains up to 128 flows and 64 independently collected observations. A capture returns at most 24 rows. Background work checkpoints with the normal round scheduler. Restart restores retained records and derives the next background deadline from the seed, original start, and saved clock. Archives retain aggregate traffic and capture counts and any ordinary journal or detection evidence retained by existing rules. [Scenario behavior](docs/OPERATIONAL_SCENARIO.md#alpha-010-traffic-and-guidance)

## Alpha 0.11 managed SSH checkpoint

The room configuration records `sshTrustRules: 1` for new integrated rounds. Each eligible host stores its managed trust state alongside effective SSH configuration and virtual accounts. The network snapshot validates the trust marker and revocation timestamp against the round. Credential fixtures are determined by the scenario and host, while local trust changes and authenticated shell context are restored from SQLite.

The terminal routes managed SSH requests through the existing Blue role check, virtual network and SSH listener, then through account and trust evaluation. Session records bind the authenticated account and method to the server-owned player and terminal context. Account locking, loss of the virtual path, the session deadline, and explicit disconnection close managed sessions. Trust edits affect subsequent authentication. SSH events use the existing local journal and forwarding pipeline. See the [scenario contract](docs/OPERATIONAL_SCENARIO.md#managed-ssh-administration).

## Alpha 0.13 investigation and editing

The dispatcher owns `help ALL` eligibility and help text supplies generic descriptions. The request's authorized console and virtual account supply host, session, feature and permission context. The inventory uses numbered pages within the 4,096-character terminal transcript limit. [Terminal reference](docs/guides/03_VIRTUAL_LINUX_AND_CLI.md#alpha-013-command-reference)

Capture filters read the existing traffic ledger through the selected interface and current virtual account. The room checkpoint retains up to 128 recent flows, 64 independently forwarded records and 12 traffic evidence rows per Red player. Capture limits remain 24 rows per request. Blue sensor health uses the same audit-unit and forwarding checks that qualify records for collection. Correlated SSH rows identify an authentication result and can be matched against an available journal entry. Red traffic evidence is private and supplies no objective credit.

Virtual nano uses the existing terminal action and returns editor contents in the private reply. The server binds each open handle to its player, match, tab and current shell. Every save rechecks the session, elevation, virtual filesystem permissions and the open file revision. The file and resulting journal entries are checkpointed through the existing match action. Handles live in memory and expire after 15 simulated minutes of inactivity, on tab or shell closure, or on backend restart. Saved files restore from the virtual filesystem snapshot. [Scenario behavior](docs/OPERATIONAL_SCENARIO.md#alpha-013-investigation-and-editing)

## Alpha 0.13B traffic investigation

Resolver responses, observable HTTP requests, service operations, and virtual timing are optional metadata on the existing flow. The routed observation point and live forwarding path still determine collection. Blue receives the authorized service identity, simulated endpoint devices, and any collected `SSH-n` or `SHOP-n` reference. The checkout scheduler writes the matching business result to the employee host journal. Blue can select a reference to filter traffic, forwarded journal events and alert evidence. Passive captures omit internal references and user ownership. A restricted review account can view background service records only on its own active interface when its current session and review group permit it.

Deployment limits are read from the environment. A blank or malformed value uses the default and integer values are clamped to the listed range.

| Environment variable | Default | Range |
| --- | ---: | ---: |
| `SIEGE_TRAFFIC_FLOWS` | 128 | 16–512 |
| `SIEGE_TRAFFIC_COLLECTED` | 64 | 8–256 |
| `SIEGE_TRAFFIC_CAPTURE_ROWS` | 24 | 1–48 |
| `SIEGE_TRAFFIC_RED_EVIDENCE` | 12 | 1–48 |

The traffic snapshot accepts previous records with optional metadata absent. Restoring with smaller limits keeps the newest entries. Larger limits fill as observations arrive. Archive metrics count activity across the round and stay separate from live row limits. Traffic-only scheduled updates can be regenerated from the last durable checkpoint and the match clock. Terminal actions and durable game transitions still checkpoint through the existing room writer.

Draft recovery is local to one browser tab on writable Blue base consoles. After a reload or backend restart, reopening the file rechecks authorization and issues a new editor handle. The browser links drafts to the round and a server-provided scope for the player, console, file and elevation. It retains at most eight drafts of 4,096 bytes for 15 real minutes after the last edit. An explicit restore loads text into the editor. Saving and applying configuration use the ordinary virtual commands. The saved filesystem stores revision information independently of the draft.

An open editor makes its text read-only while its console is unavailable and retains pending edits while the editor remains open. Reconnection enables editing when the console and file permit it. A stale server handle requires reopening the file. [Terminal reference](docs/guides/03_VIRTUAL_LINUX_AND_CLI.md#alpha-014-nano-availability)

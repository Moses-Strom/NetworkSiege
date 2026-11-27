# Network Siege architecture

See the [Beta 1.0 acceptance matrix](docs/BETA_1_0.md#acceptance-matrix) for the tested release scope and remaining deployment checks.

Network Siege serves a React and TypeScript workspace from an Express backend. Socket.IO carries validated requests, private terminal replies, and role-filtered projections. The backend is the authoritative writer for each match. Shared Zod schemas validate socket payloads and settings.

## Match state and persistence

The server binds live requests to an authenticated connection and validates room membership, round identity, role, phase, and gameplay action limits. SQLite uses a single exclusive writer and a rollback journal. Each accepted gameplay change is checkpointed before acknowledgment. Absolute deadlines advance preparation, attack, objective response windows, and virtual reboots. Startup validates each snapshot and advances elapsed deadlines before accepting traffic. Completion writes the room checkpoint, immutable archive, and participant index in one transaction. Offline maintenance verifies stored hashes and prepares a backup for a recovery boot. [Persistence operations](docs/PERSISTENCE.md)

Older rounds retain their original simulation markers and scoring version. The Corporate Enterprise scenario and its historical package fixture date have their own snapshot markers. Competition v5 records the expanded availability and maintenance awards. Rematches share the room and seat assignments and create a new round ID and simulation. [Development direction](docs/DEVELOPMENT_DIRECTION.md)

E-commerce Infrastructure uses Competition v6. The simulation clock schedules synthetic customer activity, and the same virtual dependency checks drive transaction admission, terminal health, and uptime. The round checkpoint stores bounded orders and detection evidence alongside the existing events and score history. [E-commerce scenario](docs/OPERATIONAL_SCENARIO.md#e-commerce-infrastructure)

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

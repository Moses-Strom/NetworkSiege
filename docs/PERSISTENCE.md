# Persistence operations and recovery

## Configure the database

Run one backend process per database on a local disk. Start it with the usual `npm --prefix backend start` or development command. The default file is `data/network-siege.sqlite` under the repository root. Set `SIEGE_DB_PATH` to override it. Relative paths resolve from the backend process's working directory, so use an absolute path for service deployments. The server creates a missing parent directory and initializes a new database. Set filesystem permissions or Windows ACLs so only the service account and administrators can read or modify it and the invitation directory.

Use a separate database for each deployment mode. Private databases are also bound to their resolved `SIEGE_INVITES_FILE` path and exact `SIEGE_PRIVATE_ORIGIN`. This keeps a stored grant tied to the same marker directory and access policy. Start a database from a deployment with its original settings. Alpha 0.3 ran gameplay and credentials in memory, so it has no match database to import. Existing invitation manifests and their markers are still honored.

## What SQLite stores

The database has an application ID and a schema version in SQLite's `user_version`. Migration 1 creates the deployment, session, grant, and room tables. Migration 2 adds the archive and membership tables plus an index for paged history. Migration 3 adds an optional recovery code hash to each identity's session row and indexes issued hashes uniquely. Existing rows start without codes and retain their identity, ordinary credentials, and revocation status. Pending schema migrations run in an exclusive transaction. Back up the database before upgrading because older backends cannot open schema 3. Room snapshots, simulation snapshots, and archives retain their existing format versions. [Node.js 26 SQLite documentation](https://nodejs.org/api/sqlite.html)

| Table | Stored data |
| --- | --- |
| `deployment` | Deployment mode, private manifest path, and HTTPS origin |
| `sessions` | Stable player ID, SHA-256 hashes for the ordinary credential and an optional recovery code, identity creation time, current session expiry, and revocation status |
| `invite_grants` | Unique consumed invitation hash, session identity, invitation expiry, room scope, and permission to create that room |
| `rooms` | Room ID, owner reference, checksummed snapshot, seed and match settings, ordered roster, and phase |
| `match_archives` | Match UUID, room association, completion time, immutable versioned debrief payload, and SHA-256 checksum |
| `archive_members` | Historical participant and match references plus completion time for indexed history queries |

The simulation snapshot contains absolute deadlines, hosts and interfaces, virtual filesystem entries and permissions, account state, applied SSH configuration, services and dependencies, routing policy, DNS records, firewall rule order and defaults, effective journal forwarder destinations, local and collected log state, terminal working directories and virtual SSH sessions, visibility discoveries, objectives, and uptime counters. The server validates shapes and cross-references and reattaches shell state to restored hosts and accounts. The scenario constructor provides the known topology and behavior for the format version. The snapshot supplies the actual modified state, including staged configuration files that can differ from the settings currently in effect.

Operational matches from Alpha 0.4B onward use simulation snapshot version 2. This format adds 60 deterministic availability checkpoints, outage attribution, objective awards linked to event IDs, and bounded per-team notes. The reader still loads version 1 with its original scoring policy. Alpha 0.4C writes room snapshot version 2 to associate a stable round ID and starting roster with a room. It reads both earlier simulation formats and upgrades retained room snapshots before serving. Previously ended rooms are archived using their retained roster. Older in-progress rounds keep their original deadlines and use the roster retained at migration. Results from rooms already deleted and participant identities previously lost from those rosters cannot be recovered. Older backends reject database schema 2. Take a backup before upgrading.

Operational room checkpoints can include player-scoped terminal tabs and transcripts, a fixed interface-layout marker, and destination addresses for remote shells. These fields use the existing SQLite schema. A checkpoint without the layout marker keeps the original network, and missing tab or transcript fields load as empty. Older backends with strict snapshot readers can reject checkpoints containing the new fields. Use a pre-upgrade backup if reverting the server.

Alpha 0.5 adds optional versioned routing and package sections inside simulation snapshots. The server validates configured interfaces against scenario segment membership and restores routes, firewall selectors, package index state, holds, install time, the running package state, verification, and score credit. The absence of a feature marker selects the earlier behavior. The SQLite tables and schema version stay the same. New rounds with the maintenance exercise use `competition-v3` in their archived scoring records. Existing archive records retain their original scoring version.

## Historical results and access

Archive format 1 captures the scenario, seed, difficulty, ruleset, room association, server start and finish times, Attack start, historical roster, final scores and their breakdown, objective outcomes, final topology and service status, retained journal, and team notes. Competition v2 rounds include their original score entries and 60 cumulative availability samples. Legacy v1 rounds retain final uptime counters and scores. Charts for those rounds require samples that were never recorded. Reading an archive uses its stored final scores and historical entries.

The server lists up to 20 matches per page, ordered by completion time and match UUID. A current, valid guest credential and verified historical participation are required. Private mode also requires the original room grant and the existing invitation approval checks. Invitation expiry limits initial redemption. Closing a room, transferring ownership, leaving, expiring, or revoking a session preserves existing archives. Guest recovery restores the history permissions of the original identity.

Anyone on the historical roster, including spectators, can inspect the shared final topology, scores, objectives, availability, and debrief journal. Team notes remain scoped to the team recorded for that round. Current room ownership and subsequent team selections grant no additional history rights. Archive results contain no credentials, credential hashes, or invitation secrets.

Match comparisons use the same authorized history summaries as the archive list. Required-service uptime, objective outcomes, and scoring versions come from the stored final result. Raw scores can differ in meaning across scoring versions. Comparisons use existing archives without rewriting them.

The debrief retains a rolling window of the latest 200 match journal events. Match announcements were shared, central events reached central monitoring, local events remained on the device, and debrief events were withheld during play. The archive records the number of events that fell outside the retained window. A score award can still describe an event whose journal entry fell outside that window. Event replay uses this same authorized view and advances only the visible event list, score, and cumulative uptime samples. The archive stays immutable. Historical device configurations and gaps outside the retained event window cannot be reconstructed from these records.

Sockets, presence, pending browser requests, unsubmitted terminal drafts, and in-memory request budgets are transient. An operational tab retains 32 submitted commands and their results in the room, with a 4,096-character output limit per result. Only the owning guest receives this transcript during the round. The completed archive excludes it. Avoid entering real secrets in the fictional terminal because submitted text is stored in the private room database. Every restored player initially appears disconnected. Valid sessions restore existing membership and role. The original browser credential remains in the browser's session storage. A closed tab or a different profile may lack that credential.

## Commit and recovery guarantees

- SQLite uses prepared statements, foreign-key checks, exclusive locking, and a rollback journal with `synchronous=FULL`. A room change and its associated timers, objective outcomes, counters, and retained events commit in the same row update before a successful reply or broadcast. A storage write failure stops the process before it can acknowledge or project the failed change. When a process dies after commit and before a reply arrives, the browser sees the committed result after reconnecting. The client does not resend an interrupted command automatically.
- Completion commits the final room checkpoint, immutable archive and historical membership index in one transaction. A process death before commit rolls all three back. At restart the durable checkpoint advances to the same absolute deadline, and the same match ID is archived once. A completed room must refer to its validated archive. The backend checks archive format, metadata, checksum, and membership index before serving.
- At startup, the backend checks the database and validates recovered records before listening. It then advances each room through elapsed transitions using the server wall clock, from the stored clocks to the original deadline at most. Uptime during downtime is computed against the evolving virtual state. Synchronize the host clock for accurate deadlines and session expiry. Scoring is derived from durable incident outcomes and accumulated availability. Monotonic event IDs and persisted outcomes keep completed objectives and phase events from being awarded or emitted twice.
- Invitation redemption first creates and flushes an exclusive `.used` marker. Where directory flushing is supported, the backend also flushes the directory entry. SQLite commits consumption, the session and its grant together. If a process dies after creating the marker and before the commit, the token remains spent and no partial grant is usable. A restart or lost network reply after the commit may require a replacement invitation if the browser never received the credential. Keep legacy markers. A recorded SQLite consumption independently rejects reuse.
- Private access still requires the configured HTTPS origin policy and a stored room grant established through an approved invitation. Once the backend observes a `.revoked` marker for a redeemed invitation, it records the session revocation in SQLite. Keep all revocation markers, including those for invitations that have never been redeemed. Normal restarts preserve expiration and revocation. Only credential hashes are kept in SQLite. Room state still passes through each role's existing projection.

## Guest and host recovery

Create a recovery code while the original session is valid and store it privately. Each identity has one outstanding code. The code survives ordinary session expiry and process restarts. Recovery atomically replaces the ordinary credential, sets its expiry to 24 hours from recovery, and consumes the code. Retrying the same browser request after a lost reply resumes the already-issued session. Refreshing or closing that browser tab before it receives the reply can lose the pending recovery request. Generate a fresh code after successful recovery.

A current private grant is required for private recovery. An operator revocation clears the recovery code when observed and blocks both ordinary access and recovery. Identity rows previously marked revoked before the upgrade stay revoked, including older rows where the backend recorded expiry as revocation. Restoring an older backup can restore earlier credential and recovery-code state. Retain newer private revocation markers, and rotate recovery codes on identities you keep using after a restore.

Room owners can release expired or revoked non-owner seats from the lobby. The released guest keeps their identity and historical team permissions. During preparation and attack the original roster stays in place. Hosts can recover as the same owner with their own guest code. In private deployments an operator can preauthorize a standby using a host invitation for the same room. Once joined, the standby can take ownership in a lobby or completed round after the current owner's session expires or is revoked. Ordinary room members, guests in other rooms, and valid disconnected owners are excluded from that process. The normal authenticated leave policy still applies.

## Size and retention

E-commerce Infrastructure uses the existing SQLite tables and a scenario-specific simulation payload. The snapshot retains cumulative activity, the latest 32 committed orders, and up to 48 detection alerts with evidence. Startup validates the processed customer count against the saved match clock. The archive retains Competition v6 availability, scores, and event observations. Rematches reset order records, detection state, and drill protection.

Existing command-rate, filesystem, firewall, timeline, and note limits bound simulation snapshot growth. An explicit final leave removes the room. Archives have no foreign key to the room and remain available independently. An open ended room shows its saved debrief after restart. A rematch preserves the room and its owner and roles, resets readiness, and starts a fresh simulation with a new match ID. A rematch request must identify the completed round. Readiness, role, start, and gameplay actions for the rematch must identify the new round.

Archives and identity records have no automatic purge. Startup validation reads each archive, so recovery startup time and database size grow with retention. Abandoned rooms still need an operator lifecycle policy. Archive pruning leaves SQLite pages available for reuse. It does not immediately shrink the source file.

## Team Operations

Team Operations adds optional Red and Blue collections to the existing simulation checkpoint and archive payloads. The SQLite schema stays at version 3. Earlier checkpoints without the field begin with empty collections and retain their prior notes. Earlier archives are read in their original form. Use a pre-upgrade backup if rolling back to a backend whose strict reader predates the new fields.

Each team retains up to 96 records, 192 workflow entries and 256 accepted mutation receipts per round. Investigations retain up to 16 linked evidence items each. Record revisions continue increasing after old workflow entries or receipts rotate. Retrying an accepted request while its receipt is retained returns an authorized result without another write. After a receipt rotates, an old update produces a revision conflict and an old create cannot recreate an existing record ID. Browser reload restores committed records, while incomplete drafts belong to the open page.

Live writes verify that the authenticated socket still controls the player's active seat. The server compares revisions and commits records, timeline entries and retry receipts in the same room checkpoint before broadcasting. Invited guests who reconnect or recover retain their original identity and room scope. Revocation blocks future reads and writes. An assignee who leaves or loses authorization stays in the record until a teammate changes the assignment.

Archives retain team records and bounded workflow entries using the starting roster's historical authorization. Retry receipts are confined to live checkpoints. Captured evidence includes the recorded source details and survives aging out of the live feed. Replay displays the retained workflow events at recorded times. It does not reconstruct historical task fields, console state, or evidence outside the retained window. Rematches begin with empty Team Operations.

### Two-device private access checklist

Use the RC2 guide to run the [trusted LAN setup](BETA_RC2_VALIDATION.md#windows-trusted-lan), [private Serve setup](BETA_RC2_VALIDATION.md#private-tailscale-serve), and [two-device match checklist](BETA_RC2_VALIDATION.md#two-device-match-checklist). The checklist covers synchronized play, reconnect, backend restart, guest recovery, revocation, and archive authorization.

## Offline archive maintenance

Build the backend and stop it before running these commands from the repository root. Run maintenance under the operating-system account authorized to manage the database. The database must already be at the current schema version.

```powershell
node backend/dist/archiveMaintenance.js inventory C:\SiegeData\match.sqlite
node backend/dist/archiveMaintenance.js backup C:\SiegeData\match.sqlite C:\SiegeBackups\before-retention
node backend/dist/archiveMaintenance.js verify C:\SiegeBackups\before-retention\network-siege.sqlite
node backend/dist/archiveMaintenance.js prune C:\SiegeData\match.sqlite 2026-10-01T00:00:00Z
node backend/dist/archiveMaintenance.js prune C:\SiegeData\match.sqlite 2026-10-01T00:00:00Z --confirm 'HASH_FROM_DRY_RUN'
```

Inventory lists archive IDs, timestamps, and snapshot sizes, plus the database file size. Backup creates a new directory and verifies the copied database. Preserve private invitation manifests and markers separately using the procedure below. Verify checks SQLite integrity, foreign keys, archive metadata and checksums, historical membership, and retained room checksums. A launch against the recovery copy still verifies full simulation compatibility.

The dry run lists precisely the archived matches completed strictly before the supplied UTC timestamp. It skips every archive whose room code is still in use, including old rounds in an open rematch room. Confirm the same selection with the reported hash after verifying your backup. Archive and index deletion occur together in one transaction. Use a protected directory for inventory output since it contains room and match IDs.

## Back up and restore

The active database uses rollback journaling in `DELETE` mode. A `-wal` file is outside this deployment design. Keep a hot `-journal` beside its original database until SQLite has recovered it. The application backup command expects the backend stopped. For a recovery drill, verify the offline backup, boot a separate copy with the same deployment settings, then check an authorized participant's room or history and confirm a nonparticipant cannot read it.

1. Stop the backend cleanly and confirm the process exited. Use Ctrl+C for an interactive server. If the previous process was killed and a hot rollback journal remains, start the backend against the original file and stop it cleanly before taking an offline copy. Keep the journal with the original database until SQLite recovers it.
2. Create a new restricted, timestamped backup directory. Copy the closed database file into it along with the private manifest and all sibling `.used` and `.revoked` markers if applicable. Use a fresh directory for each backup. Record the deployment mode, absolute private manifest path, HTTPS origin, and backend version.
3. For restoration, leave the source files and backup intact. Copy the database from the backup to a new path and set `SIEGE_DB_PATH` to that copy. Private startup requires the same resolved manifest path and HTTPS origin. Keep the current manifest unless a verified recovery requires restoring it. Preserve the union of the backup and current `.used` and `.revoked` markers at the deployed manifest path, including markers for unused invitations. Close off private ingress during restoration.
4. Reconcile identity changes since the backup before reopening access. The restored database rolls back later session and recovery changes, including rotations. Retained revocation markers block grants that were revoked by marker. If a credential or recovery code valid at backup time must stay invalid, revoke its original invitation grant using a marker before startup and use a new invitation if access is needed. Earlier credentials for still-approved identities can become valid after restoration. If the operator cannot establish the current revocation and consumption state, keep the restored deployment closed until access can be safely re-established.
5. Start one backend against the recovery copy and verify startup and an authorized reconnect. A restored backup replays deadlines using the current time. Changes after capture are absent in the copy. Keep the original database until recovered rooms and access policy are verified.

If startup fails, record the diagnostic and check the configured path, file and directory permissions, deployment settings, other backend processes, and database version. A checksum failure, incompatible version, invalid cross-reference, or failed SQLite check stops startup. Preserve the database and any journal, then recover from a verified copy or use the compatible backend version. Database contents include hidden match information and authorization records. Treat database files, rollback journals, and backups as private operational data.

### Private restore acceptance drill

1. Use a disposable private deployment. Redeem a host and guest invitation, issue the guest a test recovery code, and complete a short match. Stop the backend and create an offline backup using the procedure above. Include the private manifest and markers. Keep four unused invitations, including one for a different room.
2. Restart the original trial database. Redeem one unused invite, recover the original guest's identity to rotate its credential, then revoke that guest's original grant and a separate unused invite using markers. Keep the two remaining invitations for archive authorization checks. Record marker presence without copying filenames into shared notes. Stop the backend and verify the backup before copying it to a new recovery path.
3. Start the recovered database with the original manifest path and origin and the current marker set. Verify the revoked guest's original and rotated credentials and recovery code are rejected. Confirm both the invite redeemed after capture and the separately revoked unused invite are rejected.
4. Verify the approved host reconnects and opens the original completed archive. Compare its scenario, score and retained records with the original debrief. Verify a same-room guest outside the original roster and a guest granted a different room both lack access to the archive. Record the result and retain the original trial data until review.

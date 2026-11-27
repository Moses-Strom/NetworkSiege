# Beta RC3 security and release packaging

## Request limits

Express serves the health response and built browser assets. Guest sessions, invitations, recovery, room operations, and history use Socket.IO. Archive maintenance stays offline. The server limits requests in memory with separate token buckets. Each starts at its burst capacity and refills continuously at the configured rate. Requests over budget stop before the relevant operation, and rejected requests do not reset the waiting period. SQLite archive pages are still capped at 20 results.

| `SIEGE_LIMIT_` suffix | Burst | Refill per minute | Scope |
| --- | ---: | ---: | --- |
| `HTTP` | 240 | 240 | Express requests per transport peer, including health and assets |
| `PACKETS` | 180 | 600 | Inbound event envelope per socket, including malformed packets |
| `ADMISSION` | 120 | 120 | Development and LAN namespace admission without a valid ordinary credential or recovery request |
| `AUTH` | 30 | 30 | Failed authentication per transport peer, with a generic denial when the budget is available |
| `INVITATION` | 40 | 40 | Private invitation attempts per transport peer, before lookup or marker writes |
| `RECOVERY` | 30 | 30 | Guest recovery attempts per transport peer, before code validation or rotation |
| `GUEST` | 40 | 20 | Development and LAN guest creation per transport peer |
| `ROOM` | 6 | 3 | Room creation per verified guest, after any private host grant check |
| `ARCHIVE` | 30 | 30 | History pages and individual archives per verified guest, with private room and historical participation checks |
| `ADMIN` | 15 | 15 | Start, rematch, seat release, host succession, and recovery-code issue per verified guest |
| `LOBBY` | 40 | 60 | Join and lobby requests, including live room views, per verified guest |
| `REATTACH` | 20 | 30 | Reconnect to an active room per verified guest |

Set each option as `burst,refill-per-minute` using integers from 1 to 99999. For example, `$env:SIEGE_LIMIT_INVITATION='60,60'` permits 60 initial attempts and refills one per second. Unset options use the defaults. Invalid values stop startup. Buckets use monotonic time, retain up to 4,096 keys per policy, and share an overflow bucket when full. Fully replenished inactive keys are reclaimed periodically. A backend restart resets the budgets.

Peer address comes from the transport. Forwarding headers are ignored. A loopback HTTPS proxy can put all browsers in one address bucket, so size shared buckets for the number of expected joins and browser asset requests. Established guests get separate player budgets and private credential-based namespace reconnects bypass invitation, guest creation, and failed-auth limits. Recovery retries use the same recovery budget and preserve the same-nonce behavior within it. With the default limits, one depleted operation budget leaves other operations available. A shared admission limit can delay fresh guests on the same peer. The per-socket envelope and 64 KiB inbound message limit bound work at application ingress. Engine.IO allows 10 seconds to join a namespace. The existing per-player gameplay budget remains in force.

Express sends HTTP 429 with `Retry-After`. Socket.IO sends `rate_limited` and a `retryAfter` estimate in seconds on event denials and in handshake `connect_error` data. Unexpected request failures use `internal_error` and a generic message. The server records the handler name and category without exception text, input, or identifiers. Known gameplay and authorization denials retain their user-facing messages. A durable write failure stops the process before it can acknowledge the write. Startup and offline maintenance diagnostics are for the operator's local console.

The limits cover this single process and do not provide transport-level connection quotas or deployment capacity guarantees. Verify shared-proxy behavior and reconnect churn with the planned tester group before widening access. [Private deployment checks](BETA_1_0.md#physical-deployment-and-human-playtesting)

## Private SQLite restoration

Restore to a fresh database path and retain the current manifest and union of `.used` and `.revoked` markers at the deployed manifest path. SQLite credentials and recovery-code state roll back with the database. Reconcile rotations and revocations before restoring access. To keep any pre-backup credential or recovery code invalid, revoke its original invite grant with a marker and issue a new invitation if access is still required. The RC3 process test rotates an identity after backup, then restores using the current markers. It checks old and replacement credentials, recovery with the original and an alternate nonce, invite reuse, unused invite revocation, historical participant access, and same-room and cross-room denials. The operator drill remains a release gate. [Private restore acceptance drill](PERSISTENCE.md#private-restore-acceptance-drill)

## Build and inspect the runtime package

Run from the reviewed candidate source with Node.js 26, the existing locked build dependencies, and `tar` on `PATH`. Build in a clean checkout for the distribution candidate. Use a new output directory for each run.

```powershell
npm.cmd --prefix shared run build
npm.cmd --prefix backend run build
$env:GENERATE_SOURCEMAP='false'
npm.cmd --prefix frontend run build
Remove-Item Env:GENERATE_SOURCEMAP
New-Item -ItemType Directory -Path .release -Force
node backend/scripts/release-package.cjs create .release/rc3
node backend/scripts/release-package.cjs verify .release/rc3/network-siege-beta-rc3.tar
tar -tf .release/rc3/network-siege-beta-rc3.tar
Get-FileHash .release/rc3/network-siege-beta-rc3.tar -Algorithm SHA256
```

The script selects an explicit list of compiled backend and shared JavaScript modules, browser assets declared by the build manifest, reviewed public files, runtime package manifests and locks, licenses, and selected documentation. Review the list when runtime modules change. The script rejects unexpected frontend assets and linked inputs. It compares the archive's actual regular-file entries and SHA-256 digests with those inputs and writes a file inventory in `RELEASE-MANIFEST.sha256`. SQLite data, rollback journals, WAL/SHM sidecars, manifests and markers, recovery credentials, environment files, private backups, logs, handoffs, tests, dependencies, source maps, and unlisted output fall outside the allowlist. The content check looks for SQLite headers and common credential formats. Review any changes to the allowlisted inputs for secrets before distribution, including text that the format checks cannot recognize. Archive timestamps can differ across rebuilds.

On the target host, extract the verified archive to a fresh directory. Install runtime dependencies using `npm ci --omit=dev` in `shared` and `backend`, then start `node backend/dist/index.js` from the extraction root. Supply deployment settings and the SQLite path from the host environment. Keep the database and private invitation files outside the extracted release directory. Verify the health response, built workspace, and Socket.IO connection on the extracted build, then run the manual deployment checks. [Persistence and deployment](PERSISTENCE.md)

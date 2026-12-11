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
npm.cmd --prefix frontend run build
New-Item -ItemType Directory -Path .release -Force
node backend/scripts/release-package.cjs create .release/rc3
node backend/scripts/release-package.cjs verify .release/rc3/network-siege-beta-rc3.tar
tar -tf .release/rc3/network-siege-beta-rc3.tar
Get-FileHash .release/rc3/network-siege-beta-rc3.tar -Algorithm SHA256
```

The script selects an explicit list of compiled backend and shared JavaScript modules, browser assets declared by the build manifest, reviewed public files, runtime package manifests and locks, licenses, and selected documentation. Review the list when runtime modules change. The script rejects unexpected frontend assets and linked inputs. It compares the archive's actual regular-file entries and SHA-256 digests with those inputs and writes a file inventory in `RELEASE-MANIFEST.sha256`. SQLite data, rollback journals, WAL/SHM sidecars, manifests and markers, recovery credentials, environment files, private backups, logs, handoffs, tests, dependencies, source maps, and unlisted output fall outside the allowlist. The content check looks for SQLite headers and common credential formats. Review any changes to the allowlisted inputs for secrets before distribution, including text that the format checks cannot recognize. Archive timestamps can differ across rebuilds.

On the target host, extract the verified archive to a fresh directory. Install runtime dependencies using `npm ci --omit=dev` in `shared` and `backend`, then start `node backend/dist/index.js` from the extraction root. Supply deployment settings and the SQLite path from the host environment. Keep the database and private invitation files outside the extracted release directory. Verify the health response, built workspace, and Socket.IO connection on the extracted build, then run the manual deployment checks. [Persistence and deployment](PERSISTENCE.md)

## Dependency review for Competition v10

The December 2, 2026 checkpoint used Node.js 26.13.1 and npm 11.20.0. Run `npm audit --package-lock-only` and `npm audit --package-lock-only --omit=dev` in each package. The lockfile flag matters when a complete development tree is installed. Counts include packages that inherit a finding from a vulnerable dependency.

| Package | Initial full / production | Remediated full / production |
| --- | --- | --- |
| Shared | 1 / 1 | 0 / 0 |
| Backend | 7 / 4 | 0 / 0 |
| Frontend | 36 / 36 | 3 / 3 |

### Runtime and validation

- Backend production transport now uses Engine.IO 6.6.13, Socket.IO adapter 2.5.9 and `ws` 8.23.1, up from 6.6.11, 2.5.8 and 8.21.3. The Engine.IO upgrade error is fixed from 6.6.12 and the `ws` memory-exhaustion issue from 8.23.0. The adapter update brings its dependency onto the patched `ws` range. [Engine.IO advisory](https://github.com/advisories/GHSA-v775-f652-7rv6) · [ws advisory](https://github.com/advisories/GHSA-37g9-w4hg-h9qr)
- Shared and backend use Zod 4.6.7, up from 3.25.76. Zod 4.6.6 patches memory exhaustion during validation of oversized constrained collections. Shared action and envelope schemas retain their explicit bounds and strict object checks where previously enforced. GUID validation retains the legacy hexadecimal shape for existing checkpoints and archive identifiers. [Zod advisory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) · [Zod migration guide](https://zod.dev/v4/changelog)
- The three remaining frontend audit entries describe one Node transport dependency chain: `socket.io-client` 4.8.1 → `engine.io-client` 6.6.8 → `ws` 8.21.3. The current 4.8.4 client also resolves Engine.IO client 6.6.8, whose `~8.21.0` pin excludes the patch. The browser build uses Engine.IO's browser WebSocket transport and the browser's native WebSocket API. The deployed archive serves that bundle and installs only the shared and backend runtime packages. The Node transport is used by backend integration and load tests. Keep those clients on trusted loopback endpoints until a supported patched Engine.IO client is available. [ws advisory](https://github.com/advisories/GHSA-37g9-w4hg-h9qr)

### Development, build and test tooling

- Backend Jest's `cross-spawn` went from 7.0.6 to 7.1.2 for the Windows command injection finding fixed in 7.1.0. The development watcher resolved from nodemon 3.1.14 to 3.1.11 within the existing manifest range, replacing minimatch 10.2.6 with 3.1.5. The affected minimatch branches had denial-of-service and escaping issues. These paths are excluded from production installation. [cross-spawn advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) · [minimatch amplification advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249) · [minimatch escaping advisory](https://github.com/advisories/GHSA-c859-jr93-m5j4)
- The compatible CRA pass updated `cross-spawn` 7.0.6 → 7.1.2, `node-forge` 1.4.3 → 1.4.4 and Terser 5.51.2 → 5.51.4. It selected BFJ 7.0.2 in the existing range, removing the affected JSONPath/Underscore dependency. The frontend initially reported 36 entries because CRA placed its build and test runner under production dependencies.
- Vite 8.4.1, Vitest 5.1.2 and TypeScript 5.9.3 replace CRA 5.0.1, its bundled Jest 27 frontend runner and TypeScript 4.9.5. TypeScript 4.9 could not parse Zod 4 declarations. The migration removes the old dev-server chain, including `webpack-dev-server`, `webpack-dev-middleware`, SockJS, UUID and critical `websocket-driver`; the old asset-processing chain, including SVGR, SVGO, `nth-check`, PostCSS, `serialize-javascript`, and Workbox; and the old Jest/jsdom/`http-proxy-agent` chain. Their findings concerned developer endpoints, processing untrusted assets or local test tooling. The frontend still builds to `frontend/build`, uses `REACT_APP_BACKEND_URL` for explicit endpoint selection, and uses same-origin Socket.IO in production by default. [React’s CRA deprecation notice](https://react.dev/blog/2025/02/14/sunsetting-create-react-app)

### Deployment decisions

| Environment | Decision |
| --- | --- |
| Windows loopback | Suitable for local verification with a temporary SQLite database and trusted loopback clients. |
| SSH-tunneled Debian | Suitable for a controlled target-host trial after verifying the extracted release, runtime install and SSH loopback bind on Debian. Keep the listener private. |
| Private Tailscale multiplayer | Hold until the target-host two-device checklist verifies authenticated HTTPS and WebSocket upgrades, original invite and role boundaries, reconnection, and backup restoration with current markers. |
| Broader Beta | Hold pending private deployment evidence, the operator restore drill, and the existing Beta acceptance gates. Continue tracking the Node client advisory for the local integration and load tooling. |

Use the [physical deployment checks](BETA_1_0.md#physical-deployment-and-human-playtesting) and [private access checklist](PERSISTENCE.md#two-device-private-access-checklist) before extending access.

> Historical handoff from the initial scaffold. See the [current handoff](../../CURRENT_HANDOFF.md) and [architecture](../../ARCHITECTURE.md) for current implementation and verification.

# Current handoff

## Verified state — 22 November 2026

Documentation direction and workflow have been updated; no application behavior was changed. See [development direction](../DEVELOPMENT_DIRECTION.md) for settled policies and [TASKS.md](../../TASKS.md) for the backlog.

- Backend: Express/Socket.IO scaffold and in-memory guest sessions with hashed random credentials, expiry, and revocation. Backend no-emit type check passes; 4 Jest suites / 35 tests passed during the source review. These are mainly mocked/unit checks, not proof of working multiplayer.
- Startup listener is commented out. Two join events enforce different phase rules; handlers lack runtime schemas. Rooms retain IDs only; role/readiness methods are stubs and cross-team authorization is incorrect.
- Leave retains membership; disconnect only logs; reconnect picks the first matching room. In-memory probes reproduced stale-room reconnect, cross-team allowance, and rotation revoking the old credential then throwing.
- Frontend resolves the starter App.js before App.tsx. Game components are local prototypes, with no browser lobby/socket integration or server broadcasts.
- Shared schemas are disconnected from runtime state. SQLite, authoritative simulation, full phase flow, and role-filtered synchronization remain unimplemented.
- Root ARCHITECTURE.md and older completion/session summaries are historical, not reliable current-status evidence. GAME_DESIGN.md remains unchanged as detailed design intent.

## One next task: explicit backend startup

Target backend/src/index.ts and a focused startup smoke test (extend backend/src/index.test.ts or add backend/src/startup.test.ts). Touch backend/package.json only if startup wiring requires it.

Direct execution must bind the configured port (default 3001) and serve the existing HTTP endpoint. Importing the module must not bind a port. Preserve current socket event behavior; no protocol, gameplay, frontend, or dependency changes in this task.

Acceptance: test import without listening, direct startup with HTTP response, configured port handling, and clean shutdown of the test child process. Use an isolated/available port to avoid collisions. Retain existing tests. Production-code implementation still awaits authorization.

## Verification instructions

From the repository root, read-only baseline checks using installed dependencies:

~~~powershell
Set-Location backend
node node_modules/typescript/bin/tsc --noEmit --incremental false
node node_modules/jest/bin/jest.js --runInBand --no-cache
~~~

After the startup change, run those checks plus the new startup smoke test, then npm run build and npm start from backend. In another PowerShell window, Invoke-RestMethod http://localhost:3001/ should return the existing healthy response; stop the server afterward. Build emits dist files and belongs to the authorized implementation task. Browser/two-client verification comes at the lobby milestone.

Before reporting completion, inspect git diff and report actual commands/results. No frontend build or live multiplayer milestone has been verified in this review.

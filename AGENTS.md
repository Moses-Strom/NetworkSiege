# Coding-agent instructions

- Read this file, docs/DEVELOPMENT_DIRECTION.md, CURRENT_HANDOFF.md, and TASKS.md before coding. Consult docs/GAME_DESIGN.md for detailed gameplay intent. Verify implementation against source and tests; historical summaries and checked boxes are not proof.
- Preserve the existing Node.js, TypeScript, Express, Socket.IO, and React architecture and SQLite persistence. Do not rewrite, change the stack, silently refactor, or install dependencies without authorization.
- Prioritize multiplayer correctness, security, and server-authoritative simulation. Derive identity and permissions from trusted server state; validate incoming actions and filter outgoing state by role. Preserve historical round and archive compatibility when changing simulation rules or storage.
- Never execute player commands on the host OS or send player-directed traffic to real networks. Terminals operate only on bounded fictional state; unsupported commands fail explicitly.
- Keep the UI realistic, minimalist, professional, and functional. Favor authentic administration tools and meaningful workflows; avoid arcade styling, neon effects, exaggerated graphics, unnecessary animation, and excessive gamification.
- Make small, independently testable changes. Define target files, expected behavior, negative cases, and acceptance checks before implementation. Add a regression test for a confirmed bug before changing behavior whenever practical.
- Use Codex for architecture, integration, complex bugs, and security review; give the local model narrow tasks with explicit contracts. This does not authorize automatic delegation.
- Run relevant tests and build/type checks after each change. Use real Socket.IO clients at multiplayer milestones; passing mocked unit tests alone is insufficient. Report exact checks and limitations before claiming completion. For documentation-only changes, inspect the diff and verify links/factual claims; application builds are unnecessary.
- Inspect git diff, preserve unrelated work, and commit only verified changes when requested. Never mark stubs or untested flows complete.
- Keep TASKS.md evidence-based. Update CURRENT_HANDOFF.md only when authorized, retaining current verified state, one next task, affected files, and verification instructions. Do not create redundant session summaries.
- Preserve docs/GAME_DESIGN.md unless explicitly asked to edit it. Keep detailed gameplay requirements there; use DEVELOPMENT_DIRECTION.md for current decisions and sequencing.

> Historical planning material from the initial scaffold. See [development direction](../DEVELOPMENT_DIRECTION.md) and [current tasks](../../TASKS.md) for active work.

# Network Siege — Compact Project Brief

Network Siege is a browser-first, multiplayer-first competitive red-versus-blue cyber-defense **simulation**. A lightweight authoritative Node.js/TypeScript game server maintains per-match virtual state and team-scoped information; React/TypeScript clients render topology, terminal, events, objectives, guidance, and score. Socket.IO provides match updates; SQLite is the preferred local database for authoritative persistence. The engine does not launch separate Linux/Windows VMs or execute player-supplied commands on the host.

Players encounter authentic-looking Linux commands and file layouts within a documented subset, but input is parsed into fictional operations on virtual hosts: users/groups, permissions, services, logs, firewall rules, traffic/reachability, credentials and sessions. `ls`, `cat`, `ss`, `systemctl`, `journalctl`, `ufw`, etc. must behave coherently in the modeled subset and never run on the real machine.

A valid randomized match has technically consistent host/network state. Red pursues grounded scenario objectives through one or more qualifying approaches; the simulation checks prerequisites and effects. If red meaningfully attempts every eligible approach and the server verifies all are blocked, it may offer/assign a different compatible objective while the same timer and blue changes persist. A breach is not instant red victory: blue can discover evidence, identify entry point and impact, revoke access, fix the root cause, preserve availability and verify recovery.

Normal: broad goal-oriented checklist items determined by verified state plus a generic breach warning. Hard: no automatic checklist or omniscient breach indicator; genuine in-world alerts remain, and red still receives verified route-exhaustion notification. Hide opponent secrets during the match. The server validates identity, match membership, team, permissions, input, event order, and score.

**The source of truth** is `NETWORK_SIEGE_GAME_DESIGN_AND_IMPLEMENTATION_PLAN.md` (or its known project location). Read only targeted sections as required; keep this short brief in context for routine work. Existing seven session guides under `docs/bionic-sessions/` (or their actual location) define domain-level implementation milestones. Do not silently invent new product decisions.

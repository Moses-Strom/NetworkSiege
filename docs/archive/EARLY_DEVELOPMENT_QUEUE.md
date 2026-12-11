> Historical planning material from the initial scaffold. See [development direction](../DEVELOPMENT_DIRECTION.md) and [current tasks](../../TASKS.md) for active work.

# Network Siege — Development Queue

**Instructions:** These are area-level targets, not proof of work completed. First inspect existing code and tests. Split the first unblocked area into small work items in `docs/TASKS.md` and put exactly one item `IN_PROGRESS` at a time. Update this table only from verified evidence.

| Area | Guide | Status | Evidence / blocker |
|---|---|---|---|
| 01 Multiplayer foundation | `01_MULTIPLAYER_FOUNDATION.md` | VERIFY_EXISTING | Prior Bionic session started; inspect code and tests first |
| 02 Virtual network engine | `02_VIRTUAL_NETWORK_ENGINE.md` | NOT_STARTED | Requires tested match core |
| 03 Virtual Linux & CLI | `03_VIRTUAL_LINUX_AND_CLI.md` | NOT_STARTED | Requires tested virtual network objects |
| 04 Red objectives & reassignment | `04_RED_OBJECTIVES_AND_REASSIGNMENT.md` | NOT_STARTED | Requires network + action/evaluation rules |
| 05 Breach detection & response | `05_BREACH_DETECTION_AND_RESPONSE.md` | NOT_STARTED | Requires evidence and compromise lifecycle |
| 06 UI, guidance & scoring | `06_GAME_UI_GUIDANCE_AND_SCORING.md` | NOT_STARTED | Integrates existing systems; may build minimal shell earlier |
| 07 Security testing & private alpha | `07_SECURITY_TESTING_AND_PRIVATE_ALPHA.md` | NOT_STARTED | Requires integration, authorization and performance tests |

Allowed states: `NOT_STARTED`, `READY`, `IN_PROGRESS`, `BLOCKED`, `VERIFIED_DONE`, `VERIFY_EXISTING`.

## Next specific work item

- **ID:** DETERMINE_FROM_CODE
- **Goal:** Audit the existing multiplayer foundation before doing more implementation.
- **Expected outcome:** A short list of implemented vs missing requirements and one testable next action.
- **Verification:** Actual file inspection, targeted tests, and `git status`.
- **Approval needed:** Ask before installing packages or changing system/network configuration.

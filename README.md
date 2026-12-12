<p align="center">
  <img src="frontend/public/network-siege.svg"
       alt="Network Siege Logo"
       width="120">
</p>

<h1 align="center">Network Siege</h1>

<p align="center">
  A multiplayer red vs. blue team cybersecurity simulation.
</p>

Network Siege is a multiplayer, browser-based Red Team versus Blue Team cybersecurity simulation. Players investigate security events, administer virtual Linux infrastructure, and make attacker and defender decisions while tracking service availability. The exercises teach networking, identity, security monitoring, and incident response in a fictional environment.

## Project status

Network Siege is in active development and available for supervised local playtesting. **Beta 1.0 is on HOLD** pending human gameplay and balance testing, private deployment validation, and an operator-led restore drill. See the [Beta readiness assessment](docs/BETA_1_0.md).

## Features

- Red and Blue players share a server-authoritative simulation with role-scoped views, reconnect support, and guest recovery.
- Virtual Linux terminals support file inspection, nano editing, Linux-style commands, and the `help ALL` command reference.
- Virtual networks model routes, firewalls, service dependencies, SSH sessions, trust, and account permissions.
- Synthetic packet captures, security event logs, and Blue Monitoring provide evidence for investigation and response.
- Red investigation uses staged objectives and evidence gathered through virtual consoles.
- SQLite checkpoints support restart recovery, authorized match history, debriefs, and bounded event playback.

## Gameplay

**Red Team** investigates the environment and works through scenario objectives using information and virtual access it earns. **Blue Team** monitors evidence, administers services, contains unauthorized activity, and verifies that business workflows remain available. Both teams act on the same virtual infrastructure, so changes to permissions, network policy, and service health affect both sides.

New standard rounds use Competition v10, which evaluates Red objectives, Blue containment and prevention, and essential service availability. The result is contested if neither team meets its win conditions. The debrief shows the outcome and recorded evidence.

## Scenarios

| Scenario | Exercise |
| --- | --- |
| Small Business Portal | Maintain a small web environment and investigate activity around its customer portal. |
| Corporate Enterprise | Work across routed segments with intranet, DNS, directory, and Linux service dependencies. |
| E-commerce Infrastructure | Keep the storefront, inventory, checkout, and notifications working across a routed network. |

The standard scenarios offer Beginner, Intermediate, and Advanced difficulties. The lobby also offers **Small Business Portal · Kernel Maintenance**, a legacy Debian 12 update and virtual reboot exercise that retains its earlier rules. [Scenario documentation](docs/OPERATIONAL_SCENARIO.md)

## Technology stack

- React 19 and TypeScript 5, built with Vite 8.
- Node.js 26+, Express 4, and Socket.IO 4.
- Zod 4 shared schemas and SQLite persistence through Node's built-in `node:sqlite` module.

## Getting started

Install Node.js 26 or newer with npm. Run these commands from the repository root. In Windows PowerShell, use `npm.cmd` if script execution policy blocks `npm`.

~~~sh
npm --prefix shared ci
npm --prefix backend ci
npm --prefix frontend ci
npm --prefix shared run build
npm --prefix backend run build
npm --prefix frontend run build
npm --prefix backend start
~~~

Open the [local lobby](http://127.0.0.1:3001). For multiplayer, use two independent browser profiles so each has its own guest session. Create a room in one profile, join using its room code in the other, choose opposing teams, and mark both players ready. Start the round from the host profile. The default server binds to loopback and serves the built frontend and Socket.IO on the same port.

## Development and testing

Run the full test suites from the repository root.

~~~sh
npm --prefix backend test -- --runInBand
npm --prefix frontend test
~~~

The build commands above type-check all three packages. For standalone TypeScript checks, run `npx --no-install tsc --noEmit` in each package after building `shared`. See the [frontend development guide](frontend/README.md) for running Vite alongside the backend.

## Security and deployment

Player commands run inside a bounded interpreter. They cannot execute arbitrary host commands. Synthetic network activity uses simulated interfaces and does not send player-directed traffic to real networks. Keep development mode on loopback. Private deployment requires invite-based access, a verified HTTPS origin, and deployment and recovery checks. [Security policy](SECURITY.md) · [Security controls](docs/BETA_RC3_SECURITY.md) · [Private deployment](docs/PRIVATE_DEPLOYMENT.md)

## Documentation

- [Architecture](ARCHITECTURE.md)
- [Gameplay design](docs/GAME_DESIGN.md)
- [Scenario documentation](docs/OPERATIONAL_SCENARIO.md)
- [Virtual Linux and CLI guide](docs/guides/03_VIRTUAL_LINUX_AND_CLI.md)
- [Persistence and recovery](docs/PERSISTENCE.md)
- [Beta readiness](docs/BETA_1_0.md)
- [Archived development history](docs/archive/README_DEVELOPMENT_HISTORY.md)

## Screenshots

<img width="1483" height="1274" alt="image" src="https://github.com/user-attachments/assets/74ca25c2-0c16-4054-b3a5-da2aab0ad797" />
<img width="1492" height="1113" alt="image" src="https://github.com/user-attachments/assets/9f74f44e-6fde-466f-a15b-521e1b706521" />
<img width="1250" height="690" alt="image" src="https://github.com/user-attachments/assets/2498086c-91ae-4f0a-be20-76456c55fbce" />
<img width="1254" height="682" alt="image" src="https://github.com/user-attachments/assets/110ca7f1-2edb-4a15-b435-ff3aa7028ed6" />

## License

Original Network Siege code is available under the [MIT License](LICENSE). Bundled Inter and JetBrains Mono fonts retain their SIL Open Font Licenses. See the [frontend third-party notices](frontend/THIRD_PARTY_NOTICES.md).

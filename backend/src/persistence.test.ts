import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { Socket } from '../../frontend/node_modules/socket.io-client';
import type { HistoricalMatch, MatchConfig, MatchHistoryPage, Role, RoomSnapshot, SimulationAction, SimulationReply, SimulationSnapshot, TeamOperationsAction, TeamRecordFields } from '../../shared';
import { Persistence } from './persistence';
import { SessionManager } from './sessionManager';
import { runArchiveMaintenance } from './archiveMaintenance';

const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');
const { io }: typeof import('../../frontend/node_modules/socket.io-client') = require('../../frontend/node_modules/socket.io-client');
const config: MatchConfig = { maxRedPlayers: 1, maxBluePlayers: 1, maxSpectators: 0, difficulty: 'beginner',
  durationMinutes: 1, preparationSeconds: 5, seed: 'durable-exercise', ruleset: 'operational', accessRules: 1 };
const origin = 'https://exercise.example.ts.net';
const epoch = 1_800_000_000_000;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
type Credentials = { credential: string; playerId: string };
type Player = Credentials & { socket: Socket };
const clients = new Set<Socket>();
let buildDirectory: string | undefined;
let directory: string;
let database: string;
let clock: string;
let preload: string;
let failWrite: string;
let running: ReturnType<typeof launch> | undefined;

beforeAll(() => {
  const backendDirectory = path.resolve(__dirname, '..');
  // Keep the output next to src so relative imports resolve as they do in dist.
  buildDirectory = mkdtempSync(path.join(backendDirectory, '.persistence-build-'));
  execFileSync(process.execPath, [
    require.resolve('typescript/bin/tsc'), '--project', path.join(backendDirectory, 'tsconfig.json'),
    '--outDir', buildDirectory, '--noCheck', '--declaration', 'false', '--declarationMap', 'false',
  ], { stdio: 'inherit', timeout: 30_000 });
}, 35_000);

afterAll(() => {
  if (buildDirectory) rmSync(buildDirectory, { recursive: true, force: true });
});

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'siege-recovery-'));
  database = path.join(directory, 'match.sqlite');
  clock = path.join(directory, 'clock');
  preload = path.join(directory, 'controlled-runtime.cjs');
  failWrite = path.join(directory, 'fail-write');
  time(0);
  writeFileSync(preload, `
    const fs = require('node:fs');
    const { StatementSync } = require('node:sqlite');
    let observed = Number(fs.readFileSync(process.env.TEST_CLOCK, 'utf8'));
    Date.now = () => {
      const value = Number(fs.readFileSync(process.env.TEST_CLOCK, 'utf8'));
      if (value > observed) observed = value;
      return observed;
    };
    process.once('message', (message) => {
      if (message !== 'shutdown') return;
      process.disconnect();
      process.emit('SIGTERM');
    });
    const run = StatementSync.prototype.run;
    StatementSync.prototype.run = function (...parameters) {
      if (this.sourceSQL.includes('INSERT INTO rooms') && fs.existsSync(process.env.TEST_FAIL_WRITE)) {
        throw new Error('Test disk write failed');
      }
      const result = run.apply(this, parameters);
      if (this.sourceSQL.startsWith('INSERT INTO invite_grants') && process.env.TEST_CRASH_REDEMPTION) {
        fs.writeFileSync(process.env.TEST_CRASH_REDEMPTION, 'before commit');
        process.kill(process.pid, 'SIGKILL');
      }
      if (this.sourceSQL.startsWith('INSERT INTO archive_members') && process.env.TEST_CRASH_ARCHIVE) {
        fs.writeFileSync(process.env.TEST_CRASH_ARCHIVE, 'before archive commit');
        process.kill(process.pid, 'SIGKILL');
      }
      if (this.sourceSQL.includes('UPDATE sessions SET credential_hash = ?, expires_at = ?') && process.env.TEST_CRASH_RECOVERY) {
        fs.writeFileSync(process.env.TEST_CRASH_RECOVERY, 'after recovery commit');
        process.kill(process.pid, 'SIGKILL');
      }
      return result;
    };
  `);
});

afterEach(async () => {
  await kill();
  if (directory) rmSync(directory, { recursive: true, force: true });
});

function time(elapsed: number) {
  writeFileSync(clock, String(epoch + elapsed));
}

function launch(overrides: NodeJS.ProcessEnv = {}) {
  if (!buildDirectory) throw new Error('Persistence test backend was not built');
  const child = spawn(process.execPath, [
    '--enable-source-maps', '-r', preload, path.join(buildDirectory, 'index.js'),
  ], {
    env: { ...process.env, SIEGE_HOST: '127.0.0.1', SIEGE_MODE: 'development',
      SIEGE_INVITES_FILE: undefined, SIEGE_PRIVATE_ORIGIN: undefined, PORT: '0', SIEGE_DB_PATH: database,
      TEST_CLOCK: clock, TEST_FAIL_WRITE: failWrite, TEST_CRASH_REDEMPTION: undefined,
      TEST_CRASH_ARCHIVE: undefined, TEST_CRASH_RECOVERY: undefined, ...overrides },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    timeout: 20000,
  });
  let errors = '';
  let stdout = '';
  child.stderr!.on('data', (chunk) => { errors += chunk; });
  const output = createInterface({ input: child.stdout! });
  output.on('line', (line) => { stdout += line + '\n'; });
  const ended = once(child, 'close').then(([code, signal]) => ({ code, signal, errors, stdout }));
  const listening = once(output, 'line').then(([line]) =>
    /^Network Siege backend server running at (http:\/\/127\.0\.0\.1:\d+)$/.exec(line)?.[1]);
  return { child, ended, listening };
}

async function start(overrides?: NodeJS.ProcessEnv) {
  const backend = running = launch(overrides);
  return Promise.race([
    backend.listening.then((url) => {
      if (!url) throw new Error('Unexpected backend startup output');
      return url;
    }),
    backend.ended.then(({ errors }) => { throw new Error('Backend exited before listening: ' + errors); }),
  ]);
}

async function kill() {
  if (running) {
    running.child.kill('SIGKILL');
    await running.ended;
    running = undefined;
  }
  for (const socket of clients) socket.disconnect();
  clients.clear();
}

function next<T>(socket: Socket, event: string, accept: (value: T) => boolean = () => true): Promise<T> {
  const timeout = new Error('Timed out waiting for ' + event);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, finish);
      reject(timeout);
    }, 5000);
    function finish(value: T) {
      if (!accept(value)) return;
      clearTimeout(timer);
      socket.off(event, finish);
      resolve(value);
    }
    socket.on(event, finish);
  });
}

function open(url: string, auth: object = {}) {
  const socket = io(url, { auth, autoConnect: false, reconnection: false, transports: ['websocket'] });
  clients.add(socket);
  return socket;
}

async function connected(url: string, auth: object = {}) {
  const socket = open(url, auth);
  const connected = next(socket, 'connect');
  socket.connect();
  await connected;
  return socket;
}

function call<T>(socket: Socket, event: string, payload: object, reply: string, accept?: (value: T) => boolean): Promise<T> {
  const result = next<T>(socket, reply, accept);
  socket.emit(event, payload);
  return result;
}

async function authenticate(url: string, invitation?: string): Promise<Player> {
  const socket = await connected(url, invitation ? { invitation } : {});
  const credentials = await call<Credentials>(socket, 'create-session', {}, 'session-created');
  return { socket, ...credentials };
}

function request(player: Player, roomId: string) {
  return { roomId, credential: player.credential };
}

async function room(red: Player, blue: Player, roomId: string, settings = config, additionalBlue?: Player, observer?: Player) {
  await call(red.socket, 'create-room', { ...request(red, roomId), config: settings }, 'room-created');
  const roster: [Player, Role, string][] = [[red, 'red', 'Red Operator'], [blue, 'blue', 'Blue Operator']];
  if (additionalBlue) roster.push([additionalBlue, 'blue', 'Blue Teammate']);
  if (observer) roster.push([observer, 'spectator', 'Observer']);
  for (const [player, role, playerName] of roster) {
    const payload = request(player, roomId);
    await call(player.socket, 'join-room', { ...payload, playerName }, 'room-snapshot');
    await call(player.socket, 'set-player-role', { ...payload, playerId: player.playerId, role }, 'room-snapshot');
    if (role !== 'spectator') await call(player.socket, 'set-ready', { ...payload, playerId: player.playerId, isReady: true }, 'room-snapshot');
  }
  const view = next<SimulationSnapshot>(red.socket, 'simulation-snapshot');
  await call(red.socket, 'start-match', request(red, roomId), 'room-snapshot');
  return view;
}

async function restore(url: string, credentials: Credentials, role: Role) {
  const socket = await connected(url, { credential: credentials.credential });
  const views = Promise.all([next<RoomSnapshot>(socket, 'room-snapshot'), next<SimulationSnapshot>(socket, 'simulation-snapshot')]);
  await expect(call(socket, 'reconnectPlayer', { credential: credentials.credential }, 'reconnect-success'))
    .resolves.toMatchObject({ playerId: credentials.playerId });
  const [snapshot, view] = await views;
  expect(view.role).toBe(role);
  return { player: { ...credentials, socket }, snapshot, view };
}

async function readView(player: Player, roomId: string) {
  // Ignore periodic broadcasts queued before the reply to this specific read.
  const view = new Promise<SimulationSnapshot>((resolve) => {
    player.socket.once('room-info', () => resolve(next<SimulationSnapshot>(player.socket, 'simulation-snapshot')));
  });
  await call(player.socket, 'get-room-info', request(player, roomId), 'room-info');
  return view;
}

async function terminal(player: Player, roomId: string, deviceId: string, command: string) {
  const { result } = await call<SimulationReply>(player.socket, 'simulation-action', {
    ...request(player, roomId), action: { kind: 'terminal', deviceId, command },
  }, 'simulation-reply');
  expect(result?.exitCode).toBe(0);
  return result!;
}

const teamAction = (fields: TeamRecordFields, edit?: TeamOperationsAction['edit']): TeamOperationsAction =>
  ({ kind: 'team-operation', requestId: randomBytes(16).toString('hex'), fields, edit });

function saveOperation(player: Player, roomId: string, matchId: string, action: TeamOperationsAction, event = 'simulation-reply') {
  return call<SimulationReply & { message?: string }>(player.socket, 'simulation-action',
    { ...request(player, roomId), matchId, action }, event);
}

it.each([undefined, 'corporate-enterprise', 'e-commerce'] as const)(
  'coordinates real teammates with durable, conflict-safe records in %s', async (scenario) => {
    let url = await start();
    let red = await authenticate(url);
    let blue = await authenticate(url);
    let teammate = await authenticate(url);
    const outsider = await authenticate(url);
    const outsideBlue = await authenticate(url);
    const observer = await authenticate(url);
    const roomId = 'operations';
    const { matchId } = await room(red, blue, roomId, { ...config, scenario, maxBluePlayers: 2, maxSpectators: 1 }, teammate, observer);
    const outside = await room(outsider, outsideBlue, 'separate');
    const save = (player: Player, action: TeamOperationsAction, reply?: string) =>
      saveOperation(player, roomId, matchId!, action, reply);
    const viewBefore = await readView(blue, roomId);
    const fields = { kind: 'task', title: 'Verify service reachability', description: 'Use the virtual health view.',
      status: 'Not started', priority: 'High', deviceId: 'web-01', assignee: teammate.playerId } as const;
    const create = teamAction(fields);
    await expect(save(red, teamAction(fields), 'error')).resolves.toHaveProperty('message');
    await expect(save(red, teamAction({ ...fields, assignee: red.playerId }), 'error')).resolves.toHaveProperty('message');
    await expect(save(outsideBlue, create, 'error')).resolves.toHaveProperty('message');
    const received = next<SimulationSnapshot>(teammate.socket, 'simulation-snapshot');
    const created = await save(blue, create);
    expect(created.teamOperation).toMatchObject({ status: 'saved', record: { id: create.requestId, revision: 1, assignee: teammate.playerId } });
    expect((await received).teamOperations?.records).toContainEqual(created.teamOperation?.record);
    expect((await save(blue, create)).teamOperation).toEqual(created.teamOperation);
    const id = create.requestId;
    const update = { id, expectedRevision: 1 };
    const editOne = teamAction({ ...fields, status: 'Completed' }, update);
    const editTwo = teamAction({ ...fields, description: 'Independent edit' }, update);
    const replies = await Promise.all([save(blue, editOne), save(teammate, editTwo)]);
    expect(replies.map(({ teamOperation }) => teamOperation?.status).sort()).toEqual(['conflict', 'saved']);
    expect(replies[0].teamOperation?.record).toEqual(replies[1].teamOperation?.record);
    await expect(save(red, editOne, 'error')).resolves.toMatchObject({ message: 'Team record is unavailable' });
    await expect(save(observer, create, 'error')).resolves.toMatchObject({ message: 'Team Operations is unavailable' });
    expect((await readView(observer, roomId)).teamOperations).toBeUndefined();
    await expect(saveOperation(outsideBlue, 'separate', outside.matchId!, editOne, 'error'))
      .resolves.toMatchObject({ message: 'Team record is unavailable' });

    const evidence = ['device/web-01', 'task/' + id];
    if (scenario === 'e-commerce') {
      await terminal(blue, roomId, 'db-01', 'sudo systemctl stop catalog-db');
      const alert = (await readView(blue, roomId)).detectionAlerts?.find(({ rule }) => rule === 'service-outages');
      expect(alert).toBeDefined();
      evidence.push('alert/' + alert!.id);
      await expect(save(red, teamAction({ kind: 'investigation', title: 'Unauthorized alert', description: '', status: 'Open',
        severity: 'High', notes: '', resolution: '', evidenceKeys: ['alert/' + alert!.id] }), 'error'))
        .resolves.toMatchObject({ message: 'Evidence is unavailable' });
    }
    const incident = { kind: 'investigation', title: 'Review service health', description: 'Check the monitoring timeline',
      status: 'Open', severity: 'High', notes: '', resolution: '', evidenceKeys: evidence } as const;
    await expect(save(blue, teamAction({ ...incident, evidenceKeys: ['device/nonexistent'] }), 'error'))
      .resolves.toMatchObject({ message: 'Evidence is unavailable' });
    const investigation = teamAction({ ...incident, evidenceKeys: evidence });
    expect((await save(blue, investigation)).teamOperation?.record).toMatchObject({
      evidence: expect.arrayContaining(evidence.map((key) => expect.objectContaining({ key }))),
    });
    const resolve = teamAction({ ...incident, status: 'Resolved', assignee: blue.playerId, notes: 'Reviewed virtual health',
      resolution: 'Recorded our verification', evidenceKeys: evidence }, { id: investigation.requestId, expectedRevision: 1 });
    expect((await save(teammate, resolve)).teamOperation?.record).toMatchObject({ status: 'Resolved', revision: 2, resolvedAt: epoch });
    const note = teamAction({ kind: 'note', title: 'Preparation', description: 'Check the recorded observations', pinned: true, deviceId: 'web-01' });
    await save(teammate, note);
    const discovery = teamAction({ kind: 'discovery', title: 'Known portal', description: 'Team observation', targetKey: 'device/web-01' });
    await save(blue, discovery);
    const redTask = teamAction({ kind: 'task', title: 'Review exercise assignment', description: '', status: 'In progress', priority: 'Normal',
      assignee: red.playerId, deviceId: 'red-01' });
    await save(red, redTask);
    expect((await readView(red, roomId)).teamOperations?.records.map(({ id }) => id)).toEqual([redTask.requestId]);
    const live = await readView(blue, roomId);
    expect(live.score).toEqual(viewBefore.score);
    expect(live.teamOperations?.records).toHaveLength(4);
    teammate.socket.disconnect();
    teammate = (await restore(url, teammate, 'blue')).player;
    expect((await readView(teammate, roomId)).teamOperations).toEqual(live.teamOperations);
    await call(teammate.socket, 'leave-room', request(teammate, roomId), 'room-left');
    expect((await readView(blue, roomId)).teamOperations).toEqual(live.teamOperations);
    await kill();
    url = await start();
    blue = (await restore(url, blue, 'blue')).player;
    red = (await restore(url, red, 'red')).player;
    const spectator = (await restore(url, observer, 'spectator')).player;
    expect((await readView(blue, roomId)).teamOperations).toEqual(live.teamOperations);
    expect((await save(blue, create)).teamOperation).toMatchObject({ status: 'saved', record: { revision: 2 } });

    time(61_000);
    expect((await readView(blue, roomId)).phase).toBe('ended');
    await expect(save(blue, note, 'error')).resolves.toMatchObject({ message: 'The match has ended' });
    expect((await historicalMatch(blue, roomId, matchId!)).view.teamOperations).toEqual(live.teamOperations);
    expect((await historicalMatch(red, roomId, matchId!)).view.teamOperations?.records).toHaveLength(1);
    expect((await historicalMatch(spectator, roomId, matchId!)).view.teamOperations).toBeUndefined();
    const lobby = await call<RoomSnapshot>(red.socket, 'prepare-rematch',
      { ...request(red, roomId), matchId, settings: { difficulty: 'beginner', durationMinutes: 1, seed: 'operations-repeat' } }, 'room-snapshot',
      (snapshot) => snapshot.phase === 'lobby' && snapshot.matchId !== matchId);
    for (const player of [red, blue]) await call<RoomSnapshot>(player.socket, 'set-ready', {
      ...request(player, roomId), matchId: lobby.matchId, playerId: player.playerId, isReady: true,
    }, 'room-snapshot', ({ players }) => players.some(({ id, isReady }) => id === player.playerId && isReady));
    const restarted = next<SimulationSnapshot>(red.socket, 'simulation-snapshot');
    red.socket.emit('start-match', { ...request(red, roomId), matchId: lobby.matchId });
    await expect(restarted).resolves.toMatchObject({ matchId: lobby.matchId, phase: 'preparation' });
    expect((await readView(blue, roomId)).teamOperations).toEqual({ records: [], history: [] });
    await expect(save(blue, editOne, 'error')).resolves.toMatchObject({ message: 'This request belongs to a different match' });
  }, 30000);

it('plays, restores, archives and rematches Corporate Enterprise with real clients', async () => {
  let url = await start();
  let red = await authenticate(url);
  let blue = await authenticate(url);
  const outsiderRed = await authenticate(url);
  const outsiderBlue = await authenticate(url);
  const roomId = 'corporate-round';
  const redStart = await room(red, blue, roomId, { ...config, scenario: 'corporate-enterprise' });
  await room(outsiderRed, outsiderBlue, 'separate-round', { ...config, scenario: 'corporate-enterprise' });
  const run = (deviceId: string, command: string) => terminal(blue, roomId, deviceId, command);
  const observe = (command: string) => terminal(red, roomId, 'red-01', command);
  const action = (player: Player, deviceId: string, command: string, reply = 'simulation-reply') =>
    call<SimulationReply>(player.socket, 'simulation-action', {
      ...request(player, roomId), action: { kind: 'terminal', deviceId, command },
    }, reply);
  expect(redStart.scenario).toBe('Corporate Enterprise');
  expect(redStart.devices.map(({ id }) => id)).toEqual(['red-01']);
  expect((await readView(blue, roomId)).devices).toHaveLength(8);
  await action(outsiderBlue, 'admin-01', 'sudo apt update', 'error');
  await action(red, 'admin-01', 'sudo apt update', 'error');
  expect((await action(red, 'red-01', 'sudo dnf update --security')).result?.exitCode).toBe(1);
  expect((await action(red, 'red-01', 'exercisectl request intranet-check')).result?.exitCode).toBe(1);
  await observe('ping portal.siege.test');
  await observe('curl http://intranet.siege.test');
  expect((await readView(red, roomId)).devices.map(({ id }) => id)).toEqual(['web-01', 'red-01', 'internal-01']);
  expect(JSON.stringify(await readView(red, roomId))).not.toMatch(/directory-01|routeTable|baseos|noble-security/);
  await run('admin-01', 'ssh -i ops-card operator@internal-01.siege.test');
  expect((await run('admin-01', 'hostname')).output).toBe('internal-01');
  await run('admin-01', 'exit');
  expect((await action(blue, 'employee-01', 'ssh -i ops-card operator@internal-01.siege.test')).result?.exitCode).toBe(1);
  await run('web-01', 'sudo apt update');
  await run('web-01', 'sudo apt install --only-upgrade curl');
  await run('web-01', 'patchctl verify');
  await run('admin-01', 'sudo apt update');
  await run('admin-01', 'sudo apt upgrade');
  await run('admin-01', 'patchctl verify');
  expect((await action(blue, 'internal-01', 'dnf check-update')).result).toMatchObject({
    exitCode: 100, output: expect.stringContaining('8.7p1-38.el9_4.1'),
  });
  expect((await run('internal-01', 'dnf updateinfo list')).output).toContain('CVE-2024-6387');
  await run('internal-01', 'sudo dnf update --security');
  expect((await action(blue, 'internal-01', 'patchctl verify')).result?.exitCode).toBe(1);
  await run('internal-01', 'sudo ip addr add 192.0.2.152/25 dev eth0');
  await run('web-01', 'sudo portalctl restrict');
  time(5_500);
  expect((await action(red, 'red-01', 'exercisectl request portal-check')).result?.output).toContain('restricted');
  await observe('exercisectl request account-check');
  await run('directory-01', 'sudo portalctl clear-session');
  await observe('exercisectl request intranet-check');
  const active = await readView(blue, roomId);
  expect(active.requiredServices.find(({ id }) => id === 'internal-01/intranet')?.available).toBe(false);
  expect(active.events).toEqual(expect.arrayContaining([
    expect.objectContaining({ deviceId: 'internal-01', message: expect.stringContaining('Continuity exercise') }),
  ]));
  await call(blue.socket, 'simulation-action', {
    ...request(blue, roomId), action: { kind: 'note', requestId: randomBytes(16).toString('hex'), text: 'Intranet exercise under review' },
  }, 'simulation-reply');
  expect((await readView(red, roomId)).teamNotes).toEqual([]);
  await run('soc-01', 'sudo reboot');
  expect((await readView(blue, roomId)).monitoringOnline).toBe(false);
  await kill();

  time(27_000);
  url = await start();
  const redRecovered = await restore(url, red, 'red');
  red = redRecovered.player;
  const blueRecovered = await restore(url, blue, 'blue');
  blue = blueRecovered.player;
  expect(redRecovered.view.objectives?.map(({ outcome }) => outcome)).toEqual(['completed', 'contained', 'exhausted']);
  expect(blueRecovered.view.teamNotes?.[0].text).toBe('Intranet exercise under review');
  expect(blueRecovered.view.monitoringOnline).toBe(true);
  expect((await run('internal-01', 'patchctl status')).output).toContain('sshd restart pending');
  expect(blueRecovered.view.devices.find(({ id }) => id === 'internal-01')?.interfaces)
    .toContainEqual(expect.objectContaining({ name: 'eth0', address: '192.0.2.152', prefix: 25 }));
  await run('internal-01', 'sudo systemctl restart sshd');
  await run('internal-01', 'sudo systemctl start intranet');
  await run('internal-01', 'patchctl verify');
  await run('internal-01', 'patchctl verify');
  time(60_000);
  const finished = await readView(blue, roomId);
  expect(finished.phase).toBe('ended');
  expect(finished.score?.red).toBe(30);
  expect(finished.requiredServices.find(({ id }) => id === 'internal-01/intranet')?.availableMs).toBe(33_500);
  expect(finished.scoreHistory?.filter(({ description }) => /maintenance/.test(description))).toHaveLength(3);
  const [saved] = (await listHistory(blue, roomId)).entries;
  const archive = await historicalMatch(blue, roomId, saved.matchId);
  expect(archive.scoringVersion).toBe('competition-v5');
  expect(archive.view.scoreHistory).toEqual(finished.scoreHistory);

  const lobby = await call<RoomSnapshot>(red.socket, 'prepare-rematch', {
    ...request(red, roomId), matchId: saved.matchId,
    settings: { difficulty: 'advanced', durationMinutes: 1, preparationSeconds: 5, seed: 'enterprise-rematch' },
  }, 'room-snapshot');
  expect(lobby.settings.scenario).toBe('corporate-enterprise');
  for (const player of [red, blue]) await call(player.socket, 'set-ready', {
    ...request(player, roomId), matchId: lobby.matchId, playerId: player.playerId, isReady: true,
  }, 'room-snapshot');
  await call(red.socket, 'start-match', { ...request(red, roomId), matchId: lobby.matchId }, 'room-snapshot');
  const rematch = await readView(blue, roomId);
  expect(rematch).toMatchObject({ phase: 'preparation', scenario: 'Corporate Enterprise' });
  expect(rematch.guidance).toBeUndefined();
  expect(rematch.teamNotes).toEqual([]);
  expect((await historicalMatch(blue, roomId, saved.matchId)).view.scoreHistory).toEqual(archive.view.scoreHistory);
}, 30000);

it('operates, recovers, archives and rematches E-commerce Infrastructure with real clients', async () => {
  let url = await start();
  let red = await authenticate(url);
  let blue = await authenticate(url);
  const teammate = await authenticate(url);
  const outsider = await authenticate(url);
  const otherBlue = await authenticate(url);
  const roomId = 'shop-round';
  const settings = { ...config, scenario: 'e-commerce' as const, durationMinutes: 2, maxBluePlayers: 2 };
  const redStart = await room(red, blue, roomId, settings, teammate);
  await room(outsider, otherBlue, 'parallel-shop', settings);
  const run = (device: string, command: string) => terminal(blue, roomId, device, command);
  const observe = (command: string) => terminal(red, roomId, 'red-01', command);
  const action = (player: Player, deviceId: string, command: string, reply = 'simulation-reply') =>
    call<SimulationReply>(player.socket, 'simulation-action', {
      ...request(player, roomId), action: { kind: 'terminal', deviceId, command },
    }, reply);
  expect(redStart).toMatchObject({ scenario: 'E-commerce Infrastructure', phase: 'preparation' });
  expect(redStart.devices.map(({ id }) => id)).toEqual(['red-01']);
  expect((await readView(blue, roomId)).devices).toHaveLength(10);
  expect((await run('admin-01', 'shopctl status')).output).not.toContain('unavailable');
  await action(otherBlue, 'db-01', 'sudo shopctl orders', 'error');
  await action(red, 'db-01', 'sudo shopctl orders', 'error');
  expect((await action(blue, 'db-01', 'shopctl orders')).result?.exitCode).toBe(1);
  expect((await action(red, 'red-01', 'exercisectl request checkout')).result?.exitCode).toBe(1);
  expect((await observe('curl http://store.siege.test')).output).toContain('status OK');
  expect(JSON.stringify(await readView(red, roomId))).not.toMatch(/inventory-01|db-01|routeTable|order-service/);
  await run('web-01', 'sudo shopctl protect storefront');
  await run('web-01', 'sudo apt update');
  await run('web-01', 'sudo apt install --only-upgrade openssh-server');
  expect((await action(blue, 'web-01', 'patchctl verify')).result?.exitCode).toBe(1);
  await run('web-01', 'sudo systemctl restart sshd');
  await run('web-01', 'patchctl verify');
  time(25_000);
  expect((await action(red, 'red-01', 'exercisectl request storefront')).result?.output).toContain('closed');
  await observe('exercisectl request notifications');
  await observe('exercisectl request checkout');
  expect((await observe('curl http://store.siege.test')).output).toContain('status OK');
  expect((await run('admin-01', 'shopctl status')).output).toContain('Checkout transactions: unavailable');
  await run('web-01', 'sudo systemctl start checkout');
  await run('web-01', 'shopctl check checkout');
  const teamUpdate = next<SimulationSnapshot>(teammate.socket, 'simulation-snapshot', (snapshot) =>
    snapshot.teamNotes?.some(({ text }) => text === 'Check checkout and notification health') ?? false);
  await call(blue.socket, 'simulation-action', {
    ...request(blue, roomId),
    action: { kind: 'note', requestId: randomBytes(16).toString('hex'), text: 'Check checkout and notification health' },
  }, 'simulation-reply');
  expect((await teamUpdate).teamNotes?.[0].text).toContain('notification health');
  expect((await readView(red, roomId)).teamNotes).toEqual([]);
  time(36_000);
  expect((await run('db-01', 'sudo shopctl orders')).output).toMatch(/SHOP-1\s+\S+\s+failed/);
  expect((await readView(blue, roomId)).events).toContainEqual(expect.objectContaining({
    unit: 'shop-probe', message: expect.stringContaining('notification delivery failed'),
  }));
  await kill();
  time(48_000);
  url = await start();
  red = (await restore(url, red, 'red')).player;
  blue = (await restore(url, blue, 'blue')).player;
  expect((await readView(red, roomId)).objectives?.map(({ outcome }) => outcome)).toEqual(['contained', 'completed', 'exhausted']);
  expect((await run('db-01', 'sudo shopctl orders')).output).toContain('SHOP-1');
  await run('mail-01', 'sudo systemctl start order-notify');
  time(66_000);
  expect((await run('db-01', 'sudo shopctl orders')).output).toMatch(/SHOP-2\s+\S+\s+delivered/);
  time(120_000);
  const finished = await readView(blue, roomId);
  expect(finished).toMatchObject({ phase: 'ended', score: { red: 30 } });
  expect(finished.requiredServices.find(({ id }) => id === 'mail-01/order-notify')?.availableMs).toBe(92_000);
  expect(finished.scoreHistory?.filter(({ description }) => /OpenSSH/.test(description))).toHaveLength(1);
  const [saved] = (await listHistory(blue, roomId)).entries;
  const archive = await historicalMatch(blue, roomId, saved.matchId);
  expect(archive.scoringVersion).toBe('competition-v6');
  expect(archive.view.events.some(({ message }) => message.includes('Committed orders: 3'))).toBe(true);
  const anotherBlue = (await restore(url, teammate, 'blue')).player;
  const lobby = await call<RoomSnapshot>(red.socket, 'prepare-rematch', {
    ...request(red, roomId), matchId: saved.matchId,
    settings: { difficulty: 'advanced', durationMinutes: 1, preparationSeconds: 5, seed: 'shop-rematch' },
  }, 'room-snapshot');
  expect(lobby.settings.scenario).toBe('e-commerce');
  for (const player of [red, blue, anotherBlue]) await call(player.socket, 'set-ready', {
    ...request(player, roomId), matchId: lobby.matchId, playerId: player.playerId, isReady: true,
  }, 'room-snapshot');
  await call(red.socket, 'start-match', { ...request(red, roomId), matchId: lobby.matchId }, 'room-snapshot');
  expect(await readView(blue, roomId)).toMatchObject({ phase: 'preparation', teamNotes: [] });
  expect((await readView(blue, roomId)).guidance).toBeUndefined();
  expect((await historicalMatch(blue, roomId, saved.matchId)).view.events).toEqual(archive.view.events);
}, 30000);

it('restores routes and a pending SSH update, then credits Blue once in the archived round', async () => {
  let url = await start();
  const red = await authenticate(url);
  let blue = await authenticate(url);
  const roomId = 'network-maintenance';
  await room(red, blue, roomId);
  const run = (deviceId: string, command: string) => terminal(blue, roomId, deviceId, command);
  expect((await run('web-01', 'dpkg-query -W openssh-server')).output).toContain('1:9.2p1-2+deb12u2');
  expect((await run('web-01', 'patchctl status')).output).toContain('CVE-2024-6387');
  await run('soc-01', 'sudo ip link set dev eth0 down');
  await run('web-01', 'sudo apt update');
  await run('web-01', 'sudo apt install --only-upgrade openssh-server');
  await run('web-01', 'sudo ip route add 198.51.100.53/32 via 192.0.2.1 dev eth0');
  expect((await readView(blue, roomId)).devices.find(({ id }) => id === 'web-01')?.forwarding).toBe('unreachable');
  expect(JSON.stringify(await readView(red, roomId))).not.toMatch(/routeTable|deb12u3|192\.0\.2\.60/);
  await kill();

  url = await start();
  blue = (await restore(url, blue, 'blue')).player;
  const redAgain = (await restore(url, red, 'red')).player;
  expect((await run('web-01', 'ip route show')).output).toContain('198.51.100.53/32 via 192.0.2.1 dev eth0');
  expect((await run('web-01', 'patchctl status')).output).toContain('sshd restart pending');
  await run('soc-01', 'sudo ip link set dev eth0 up');
  await run('web-01', 'sudo sshd -t');
  await run('web-01', 'sudo systemctl restart sshd');
  await run('web-01', 'patchctl verify');
  await run('web-01', 'patchctl verify');
  expect((await readView(blue, roomId)).events).toEqual(expect.arrayContaining([
    expect.objectContaining({ message: 'CVE-2024-6387 remediation verified' }),
  ]));
  time(60_000);
  const finished = await readView(redAgain, roomId);
  expect(finished.phase).toBe('ended');
  expect(finished.events).toEqual(expect.arrayContaining([
    expect.objectContaining({ message: 'CVE-2024-6387 remediation verified', observation: 'central' }),
    expect.objectContaining({ message: expect.stringContaining('Index refreshed'), observation: 'local' }),
  ]));
  expect(finished.scoreHistory?.filter(({ category }) => category === 'remediation')).toEqual([
    expect.objectContaining({ description: expect.stringContaining('OpenSSH maintenance'), points: 10 }),
  ]);
  const [saved] = (await listHistory(blue, roomId)).entries;
  const archive = await historicalMatch(blue, roomId, saved.matchId);
  expect(archive.scoringVersion).toBe('competition-v3');
  expect(archive.view.scoreHistory).toEqual(finished.scoreHistory);
}, 25000);

it('resumes kernel reboot at its original deadline and archives verified maintenance once', async () => {
  let url = await start();
  const red = await authenticate(url);
  let blue = await authenticate(url);
  const otherRed = await authenticate(url);
  const otherBlue = await authenticate(url);
  const roomId = 'kernel-maintenance';
  const otherRoom = 'standard-maintenance';
  await room(red, blue, roomId, { ...config, maintenanceProfile: 'kernel' });
  await room(otherRed, otherBlue, otherRoom);
  const run = (command: string, deviceId = 'web-01') => terminal(blue, roomId, deviceId, command);
  time(5_500);
  await run('sudo reboot', 'soc-01');
  await run('sudo apt update');
  await run('sudo apt install linux-image-amd64');
  expect((await run('uname -r')).output).toBe('6.1.0-18-amd64');
  const requestReboot = (player: Player, target: string, reply: string) => call<SimulationReply>(player.socket,
    'simulation-action', { ...request(player, target),
      action: { kind: 'terminal', deviceId: 'web-01', command: 'sudo reboot' } }, reply);
  await requestReboot(otherBlue, roomId, 'error');
  await requestReboot(red, roomId, 'error');
  expect((await readView(blue, roomId)).requiredServices[0].available).toBe(true);
  await run('sudo reboot');
  expect((await readView(otherBlue, otherRoom)).requiredServices[0].available).toBe(true);
  expect((await readView(red, roomId)).requiredServices[0].available).toBe(false);
  await kill();

  time(8_000);
  url = await start();
  const recovered = await restore(url, blue, 'blue');
  blue = recovered.player;
  expect(recovered.view.requiredServices[0].available).toBe(false);
  time(10_499);
  expect((await readView(blue, roomId)).requiredServices[0].available).toBe(false);
  time(10_500);
  expect((await readView(blue, roomId)).requiredServices[0]).toMatchObject({ available: true, availableMs: 500 });
  expect((await run('uname -r')).output).toBe('6.1.0-20-amd64');
  await run('patchctl verify kernel');
  await run('patchctl verify kernel');
  expect((await readView(blue, roomId)).guidance?.at(-1)?.done).toBe(true);
  time(60_000);
  const finished = await readView(blue, roomId);
  expect(finished.requiredServices[0].availableMs).toBe(50_000);
  expect(finished.events).toEqual(expect.arrayContaining([
    expect.objectContaining({ observation: 'local', message: 'Required kernel maintenance: virtual reboot started' }),
    expect.objectContaining({ at: epoch + 10_500, message: 'Customer portal recovered after reboot' }),
  ]));
  const [saved] = (await listHistory(blue, roomId)).entries;
  const archive = await historicalMatch(blue, roomId, saved.matchId);
  expect(archive.scoringVersion).toBe('competition-v4');
  expect(archive.view.scoreHistory?.filter(({ category }) => category === 'remediation')).toEqual([
    expect.objectContaining({ description: 'Kernel maintenance · Recovery verified', points: 10 }),
  ]);
}, 25_000);

it('authorizes terminal tabs per player and round and restores their independent shells and transcripts', async () => {
  let url = await start();
  const red = await authenticate(url);
  let blue = await authenticate(url);
  const teammate = await authenticate(url);
  const roomId = 'terminal-tabs';
  await room(red, blue, roomId, { ...config, maxBluePlayers: 2 }, teammate);
  const redCurrent = await restore(url, red, 'red');
  const matchId = redCurrent.snapshot.matchId!;
  const sessionId = randomUUID();
  const openTab = { kind: 'terminal-open', deviceId: 'soc-01', sessionId } as const;
  const closeTab = { kind: 'terminal-close', sessionId } as const;
  const command = (value: string) => ({ kind: 'terminal', deviceId: 'soc-01', sessionId, command: value } as const);
  const act = (player: Player, action: SimulationAction, reply = 'simulation-reply', round = matchId) =>
    call<SimulationReply>(player.socket, 'simulation-action', { ...request(player, roomId), action, matchId: round }, reply);
  await expect(act(redCurrent.player, openTab, 'error')).resolves.toMatchObject({ message: 'Virtual console access denied' });
  await expect(act(blue, openTab, 'error', randomUUID())).resolves.toMatchObject({ message: /different match/ });
  await act(blue, openTab);
  await act(blue, openTab);
  await expect(act(teammate, command('pwd'), 'error')).resolves.toMatchObject({ message: 'Terminal session is unavailable' });
  await expect(act(teammate, closeTab, 'error')).resolves.toMatchObject({ message: 'Terminal session is unavailable' });
  await expect(act(blue, { ...command('pwd'), deviceId: 'web-01' }, 'error'))
    .resolves.toMatchObject({ message: 'Terminal session is unavailable' });
  await terminal(blue, roomId, 'soc-01', 'cd /etc');
  for (const value of ['cd /tmp', 'ssh -i ops-card operator@web-01', 'cd /var/log', 'pwd']) {
    await expect(act(blue, command(value))).resolves.toMatchObject({ result: { exitCode: 0 } });
  }
  expect(await terminal(blue, roomId, 'soc-01', 'pwd')).toMatchObject({ output: '/etc' });
  expect(await terminal(blue, roomId, 'soc-01', 'ip addr show')).toMatchObject({ output: expect.stringContaining('eth1  192.0.2.60  application') });
  const onPortal = (command: string, player = blue) => act(player, { kind: 'terminal', deviceId: 'web-01', command });
  expect((await onPortal('ping 192.0.2.60')).result?.output).toContain('Reply from 192.0.2.60');
  expect((await onPortal('ping soc-01')).result?.output).toContain('Reply from 198.51.100.60');
  expect((await onPortal('ssh -i ops-card operator@soc-01')).result?.exitCode).toBe(1);
  expect((await onPortal('ssh -i ops-card operator@192.0.2.60')).result?.exitCode).toBe(0);
  expect((await readView(teammate, roomId)).terminalSessions).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: sessionId })]));
  expect(JSON.stringify(await readView(redCurrent.player, roomId))).not.toContain(sessionId);
  await kill();

  url = await start();
  const restored = await restore(url, blue, 'blue');
  blue = restored.player;
  const tabs = restored.view.terminalSessions!;
  expect(restored.view.devices.find(({ id }) => id === 'soc-01')?.interfaces).toHaveLength(2);
  expect(restored.view.links).toEqual(expect.arrayContaining(['192.0.2.60', '198.51.100.60'].map((targetAddress) =>
    expect.objectContaining({ from: 'web-01', to: 'soc-01', targetAddress, probe: 'ICMP', reachable: true }))));
  expect(tabs.find(({ id }) => id === 'web-01')).toMatchObject({ host: 'soc-01' });
  expect((await onPortal('exit', blue)).result?.exitCode).toBe(0);
  expect(tabs.find(({ id }) => id === 'soc-01')).toMatchObject({ cwd: '/etc', entries: expect.any(Array) });
  expect(tabs.find(({ id }) => id === sessionId)).toMatchObject({
    deviceId: 'soc-01', host: 'web-01', user: 'operator', cwd: '/var/log',
    entries: expect.arrayContaining([expect.objectContaining({ command: 'pwd', result: expect.objectContaining({ output: '/var/log' }) })]),
  });
  await expect(act(blue, command('exit'))).resolves.toMatchObject({ result: { exitCode: 0 } });
  expect((await readView(blue, roomId)).terminalSessions!.find(({ id }) => id === sessionId)?.cwd).toBe('/tmp');
  await act(blue, closeTab);
  await expect(act(blue, command('pwd'), 'error')).resolves.toMatchObject({ message: 'Terminal session is unavailable' });
  for (let index = 0; index < 4; index++) await act(blue, { ...openTab, sessionId: randomUUID() });
  await expect(act(blue, { ...openTab, sessionId: randomUUID() }, 'error')).resolves.toMatchObject({ message: /Close a terminal tab/ });
  time(60_000);
  expect(await readView(blue, roomId)).toMatchObject({ phase: 'ended' });
  expect((await readView(blue, roomId)).terminalSessions).toBeUndefined();
}, 20000);

it('persists private observations, console contexts and distinct guidance across restart and resets them on rematch', async () => {
  let url = await start();
  let red = await authenticate(url);
  let blue = await authenticate(url);
  const teammate = await authenticate(url);
  const roomId = 'guided-exercise';
  const progress = (view: SimulationSnapshot) => view.guidance?.map(({ done }) => done);
  const initial = await room(red, blue, roomId, { ...config, maxBluePlayers: 2 }, teammate);
  expect(progress(initial)).toEqual([false, false, false, false]);
  expect(initial.links).toEqual([]);
  expect(JSON.stringify(initial)).not.toMatch(/web-01|dns-01|198\.51\.100\./);
  const redCommand = (deviceId: string, command: string, reply = 'simulation-reply') =>
    call<SimulationReply>(red.socket, 'simulation-action', {
      ...request(red, roomId), action: { kind: 'terminal', deviceId, command },
    }, reply);
  expect((await redCommand('red-01', 'nmap -x unknown')).result?.exitCode).toBe(1);
  expect(progress(await readView(red, roomId))).toEqual(progress(initial));
  await terminal(red, roomId, 'red-01', 'whoami');
  await terminal(red, roomId, 'red-01', 'nmap portal.siege.test');
  await terminal(red, roomId, 'red-01', 'curl http://portal.siege.test');
  expect(await readView(red, roomId)).toMatchObject({
    devices: [expect.objectContaining({ id: 'web-01', status: 'unknown', exposure: expect.objectContaining({
      from: 'red-01', endpoints: expect.arrayContaining([expect.objectContaining({ port: 80, protocol: 'http' })]),
    }) }), expect.objectContaining({ id: 'red-01' })],
    links: expect.arrayContaining([expect.objectContaining({ from: 'red-01', to: 'web-01', probe: 'HTTP', reachable: true })]),
  });
  await expect(redCommand('web-01', 'pwd', 'error')).resolves.toMatchObject({ message: 'Virtual console access denied' });
  await terminal(blue, roomId, 'web-01', 'cd /tmp');
  await terminal(blue, roomId, 'soc-01', 'cd /etc');
  await terminal(blue, roomId, 'web-01', 'systemctl status nginx');
  expect(progress(await readView(blue, roomId))).toEqual([false, true, false, false, false]);
  expect(progress(await readView(teammate, roomId))).toEqual([false, false, false, false, false]);
  time(5000);
  await terminal(red, roomId, 'red-01', 'ssh -i support-card support@portal.siege.test');
  await terminal(red, roomId, 'red-01', 'cd /tmp');
  await terminal(red, roomId, 'red-01', 'sudo systemctl stop nginx');
  await terminal(blue, roomId, 'web-01', 'sudo systemctl start nginx');
  expect(progress(await readView(blue, roomId))?.at(-2)).toBe(false);
  await kill();

  url = await start();
  const redRestored = await restore(url, red, 'red');
  red = redRestored.player;
  const blueRestored = await restore(url, blue, 'blue');
  blue = blueRestored.player;
  const teammateRestored = await restore(url, teammate, 'blue');
  expect(progress(redRestored.view)).toEqual([true, true, true, true]);
  expect(redRestored.view.devices.find(({ id }) => id === 'red-01')?.terminal).toEqual({
    user: 'support', host: 'web-01', cwd: '/tmp',
  });
  expect(redRestored.view.devices.find(({ id }) => id === 'web-01')?.exposure?.endpoints.length).toBeGreaterThan(0);
  expect(blueRestored.view.devices.filter(({ terminal }) => terminal).map(({ id, terminal }) => [id, terminal?.cwd]))
    .toEqual(expect.arrayContaining([['web-01', '/tmp'], ['soc-01', '/etc']]));
  expect(progress(blueRestored.view)).toEqual([false, true, false, false, false]);
  const verified = next<SimulationSnapshot>(teammateRestored.player.socket, 'simulation-snapshot');
  await terminal(blue, roomId, 'web-01', 'systemctl status nginx');
  expect(progress(await verified)).toEqual([false, false, false, true, false]);

  time(60_000);
  expect((await readView(red, roomId)).phase).toBe('ended');
  const lobby = await call<RoomSnapshot>(red.socket, 'prepare-rematch', {
    ...request(red, roomId), matchId: redRestored.snapshot.matchId,
    settings: { durationMinutes: 1, preparationSeconds: 5, difficulty: 'intermediate', seed: 'new-guidance' },
  }, 'room-snapshot');
  for (const player of [red, blue, teammateRestored.player]) await call(player.socket, 'set-ready', {
    ...request(player, roomId), matchId: lobby.matchId, playerId: player.playerId, isReady: true,
  }, 'room-snapshot');
  await call(red.socket, 'start-match', { ...request(red, roomId), matchId: lobby.matchId }, 'room-snapshot');
  const fresh = await readView(red, roomId);
  expect(progress(fresh)).toEqual([false, false, false]);
  expect(fresh.devices.map(({ id }) => id)).toEqual(['red-01']);
}, 20000);

it('recovers preparation, attack, scores and completed matches across process kills with two active rooms', async () => {
  let url = await start();
  let red = await authenticate(url);
  let blue = await authenticate(url);
  const teammate = await authenticate(url);
  const secondRed = await authenticate(url);
  const secondBlue = await authenticate(url);
  const first = 'first-room';
  const second = 'second-room';
  const initial = await room(red, blue, first, { ...config, maxBluePlayers: 2 }, teammate);
  expect(initial).toMatchObject({ phase: 'preparation', phaseEndsAt: epoch + 5000, matchEndsAt: epoch + 60000 });
  time(2000);
  await room(secondRed, secondBlue, second, { ...config, preparationSeconds: 45 });
  const post = (player: Player, target: string, reply = 'simulation-reply', action = {}) =>
    call(player.socket, 'simulation-action', { ...request(player, target), action: {
      kind: 'note', requestId: 'a'.repeat(32), text: 'Check portal reachability', deviceId: 'web-01', ...action,
    } }, reply);
  await readView(teammate, first);
  const teammateUpdate = next<SimulationSnapshot>(teammate.socket, 'simulation-snapshot');
  const note = { text: 'Check portal reachability', deviceId: 'web-01', at: epoch + 2000,
    authorId: blue.playerId, authorName: 'Blue Operator' };
  await post(blue, first);
  expect((await teammateUpdate).teamNotes).toEqual([expect.objectContaining(note)]);
  await post(blue, first);
  expect((await readView(blue, first)).teamNotes).toHaveLength(1);
  await expect(post(blue, first, 'error', { text: 'Different text with the same request ID' }))
    .resolves.toMatchObject({ message: 'This note request was already used' });
  expect((await readView(red, first)).teamNotes).toEqual([]);
  await expect(post(secondBlue, first, 'error')).resolves.toMatchObject({ message: 'Authentication required for simulation action' });
  await expect(post(red, first, 'error')).resolves.toMatchObject({ message: 'Choose a device known to your player' });
  await expect(post(blue, first, 'error', { text: 'x'.repeat(401) }))
    .resolves.toMatchObject({ message: 'Invalid simulation action payload' });
  await terminal(blue, first, 'web-01', 'sudo ufw default allow incoming');
  await terminal(blue, first, 'web-01', 'sudo ufw deny out 19532/tcp');
  await terminal(blue, first, 'web-01', 'sudo ufw enable');
  await terminal(blue, first, 'web-01', 'sudo edit /etc/journal-forwarding.conf 1 "Collector=198.51.100.99"');
  await terminal(blue, first, 'web-01', 'sudo systemctl reload journal-forwarding');
  await terminal(blue, first, 'web-01', 'sudo edit /etc/journal-forwarding.conf 1 "Collector=198.51.100.60"');
  blue.socket.disconnect();
  await kill();

  time(3000);
  url = await start();
  const duringPrep = await restore(url, red, 'red');
  red = duringPrep.player;
  expect(duringPrep.snapshot).toMatchObject({ phase: 'preparation', ownerPlayerId: red.playerId, players: [
    { id: red.playerId, name: 'Red Operator', role: 'red', isReady: true, connected: true },
    { id: blue.playerId, name: 'Blue Operator', role: 'blue', isReady: true, connected: false },
    { id: teammate.playerId, name: 'Blue Teammate', role: 'blue', isReady: true, connected: false },
  ] });
  expect(duringPrep.view.phaseEndsAt).toBe(initial.phaseEndsAt);
  expect(duringPrep.view.devices.map(({ id }) => id)).toEqual(['red-01']);
  const blueDuringPrep = await restore(url, blue, 'blue');
  blue = blueDuringPrep.player;
  expect(blueDuringPrep.view.teamNotes).toEqual([expect.objectContaining(note)]);
  expect((await restore(url, teammate, 'blue')).view.teamNotes).toEqual([expect.objectContaining(note)]);
  expect(duringPrep.view.teamNotes).toEqual([]);
  const isolated = await restore(url, secondRed, 'red');
  expect(isolated.snapshot.roomId).toBe(second);
  expect(isolated.view.phaseEndsAt).toBe(epoch + 47000);
  await expect(call(isolated.player.socket, 'get-room-info', request(isolated.player, first), 'error'))
    .resolves.toMatchObject({ message: 'Authentication required to get room info' });

  time(5000);
  expect((await readView(red, first)).phase).toBe('attack');
  await terminal(red, first, 'red-01', 'ssh -i support-card support@portal.siege.test');
  await terminal(red, first, 'red-01', 'cd /tmp');
  await terminal(red, first, 'red-01', 'sudo systemctl stop nginx');
  await terminal(blue, first, 'web-01', 'sudo usermod -g users support');
  await terminal(blue, first, 'web-01', 'sudo edit /etc/ssh/sshd_config 2 "PubkeyAuthentication no"');
  await kill();

  time(24999);
  url = await start();
  const active = await restore(url, red, 'red');
  red = active.player;
  expect(active.view).toMatchObject({ phase: 'attack', matchEndsAt: epoch + 60000, score: { red: 0 } });
  expect(active.view.objectives?.slice(0, 2)).toEqual([
    expect.objectContaining({ outcome: 'pending', resolvesAt: epoch + 25000 }),
    expect.objectContaining({ outcome: 'pending', resolvesAt: epoch + 25000 }),
  ]);
  expect(active.view.devices.find(({ id }) => id === 'red-01')?.terminal)
    .toEqual({ user: 'support', cwd: '/tmp', host: 'web-01' });
  expect(active.view.devices.every(({ firewall, forwarding }) => firewall === undefined && forwarding === undefined)).toBe(true);
  const blueActive = await restore(url, blue, 'blue');
  blue = blueActive.player;
  expect(blueActive.view.objectives).toBeUndefined();
  expect(blueActive.view.devices.find(({ id }) => id === 'web-01')).toMatchObject({
    firewall: expect.stringContaining('19532/tcp DENY OUT'), forwarding: 'unreachable',
    services: expect.arrayContaining([expect.objectContaining({ unit: 'nginx', running: false })]),
  });
  expect((await terminal(red, first, 'red-01', 'pwd')).output).toBe('/tmp');
  expect((await terminal(red, first, 'red-01', 'id')).output).toContain('gid=1003(users)');
  const localLog = (await terminal(blue, first, 'web-01', 'journalctl -u nginx')).output;
  expect(localLog).toContain('nginx stopped');
  expect(blueActive.view.events.some(({ message }) => message.includes('nginx stopped'))).toBe(false);
  time(25000);
  expect((await readView(red, first)).score).toEqual({ red: 60 });
  await kill();

  time(25001);
  url = await start();
  const scored = await restore(url, red, 'red');
  red = scored.player;
  expect(scored.view.score).toEqual({ red: 60 });
  expect(scored.view.scoreHistory).toEqual([
    expect.objectContaining({ category: 'objective', at: epoch + 25000, points: 30 }),
    expect.objectContaining({ category: 'objective', at: epoch + 25000, points: 30 }),
  ]);
  expect(scored.view.scoreHistory?.every((entry) => entry.eventId === undefined)).toBe(true);
  expect(scored.view.objectives?.slice(0, 2).every(({ outcome }) => outcome === 'completed')).toBe(true);
  blue = (await restore(url, blue, 'blue')).player;
  expect((await terminal(blue, first, 'web-01', 'sudo cat /etc/ssh/sshd_config')).output).toContain('PubkeyAuthentication no');
  await terminal(blue, first, 'web-01', 'sudo ufw delete deny out 19532/tcp');
  expect((await readView(blue, first)).devices.find(({ id }) => id === 'web-01')?.forwarding).toBe('unreachable');
  await terminal(blue, first, 'web-01', 'sudo systemctl reload journal-forwarding');
  await terminal(blue, first, 'web-01', 'sudo systemctl start nginx');
  const continued = await readView(blue, first);
  expect(continued.scoreHistory?.every(({ category }) => category === 'availability' || category === 'disruption')).toBe(true);
  expect(continued.devices.find(({ id }) => id === 'web-01')?.forwarding).toBe('connected');
  expect(continued.events.some(({ message }) => message.includes('nginx started'))).toBe(true);
  time(60000);
  const finished = await readView(red, first);
  expect(finished.teamNotes).toEqual([]);
  expect(finished.phase).toBe('ended');
  expect(finished.debrief?.objectivePoints).toBe(60);
  expect(finished.debrief?.recoveryPoints).toBe(10);
  const remediation = finished.scoreHistory?.find(({ category }) => category === 'remediation');
  expect(finished.events.find(({ id }) => id === remediation?.eventId)).toMatchObject({
    message: expect.stringContaining('Recovery verified'), observation: 'debrief', team: 'blue',
  });
  expect(finished.availabilityHistory).toHaveLength(60);
  expect(finished.requiredServices.find(({ id }) => id === 'web-01/nginx')).toMatchObject({
    observedMs: 55000, availableMs: 34999,
  });
  expect(finished.events.filter(({ message }) => message === 'Match ended')).toHaveLength(1);
  await kill();

  time(63000);
  url = await start();
  const recoveredBlue = await restore(url, blue, 'blue');
  await expect(post(recoveredBlue.player, first, 'error')).resolves.toMatchObject({ message: 'The match has ended' });
  expect(recoveredBlue.view.teamNotes).toEqual([expect.objectContaining(note)]);
  expect(recoveredBlue.view).toMatchObject({
    phase: 'ended', score: finished.score, events: finished.events, debrief: finished.debrief,
    scoreHistory: finished.scoreHistory, availabilityHistory: finished.availabilityHistory,
  });
  const recoveredRed = (await restore(url, red, 'red')).player;
  await call(recoveredRed.socket, 'leave-room', request(recoveredRed, first), 'room-left');
  expect((await readView(recoveredBlue.player, first)).events).toEqual(finished.events);
  const offlineCompletion = (await restore(url, secondRed, 'red')).view;
  expect(offlineCompletion.matchEndsAt).toBe(epoch + 62000);
  expect(offlineCompletion.events.filter(({ kind }) => kind === 'phase').map(({ at, message }) => [at, message]))
    .toEqual([[epoch + 2000, 'Preparation started'], [epoch + 47000, 'Attack phase started'], [epoch + 62000, 'Match ended']]);
}, 40000);

function listHistory(player: Player, roomId?: string, cursor?: string) {
  return call<MatchHistoryPage>(player.socket, 'list-match-history', { credential: player.credential, roomId, cursor },
    'match-history');
}

function historicalMatch(player: Player, roomId: string, matchId: string) {
  return call<HistoricalMatch>(player.socket, 'get-historical-match', { ...request(player, roomId), matchId },
    'historical-match');
}

it('persists authorized virtual nano saves and rejects stale or foreign editor handles', async () => {
  let url = await start();
  let red = await authenticate(url);
  let blue = await authenticate(url);
  const roomId = 'virtual-nano';
  await room(red, blue, roomId, { ...config, accessRules: undefined });
  const run = async (player: Player, deviceId: string, command: string, editorSave?: { id: string; text: string }) =>
    (await call<SimulationReply>(player.socket, 'simulation-action', {
      ...request(player, roomId), action: { kind: 'terminal', deviceId, command, ...(editorSave && { editorSave }) },
    }, 'simulation-reply')).result!;
  const docs = await run(red, 'red-01', 'nano /tmp/notes');
  expect(docs.editor).toMatchObject({ path: '/tmp/notes', text: '', writable: true });
  const save = { id: docs.editor!.id, text: 'private editor test text' };
  expect((await run(blue, 'web-01', 'nano', save)).output).toContain('session expired');
  expect((await run(red, 'red-01', 'nano', save)).exitCode).toBe(0);
  await run(red, 'red-01', 'edit /tmp/notes 1 "newer write"');
  expect((await run(red, 'red-01', 'nano', save)).output).toContain('File changed');
  expect((await run(red, 'red-01', 'sudo nano /etc/ssh/sshd_config')).exitCode).toBe(1);
  const configFile = (await run(blue, 'web-01', 'sudo nano /etc/ssh/sshd_config')).editor!;
  expect((await run(blue, 'web-01', 'nano', { id: configFile.id, text: 'Unsupported yes' })).exitCode).toBe(1);
  expect((await run(blue, 'web-01', 'nano', { id: configFile.id, text: configFile.text.replace(/^Port \d+$/m, 'Port 2222') })).exitCode).toBe(0);
  const port = async () => (await readView(blue, roomId)).devices.find(({ id }) => id === 'web-01')?.services?.find(({ unit }) => unit === 'sshd')?.port;
  expect(await port()).toBe(22);
  expect((await run(blue, 'web-01', 'sudo systemctl reload sshd')).exitCode).toBe(0);
  expect(await port()).toBe(2222);
  const draftFile = (await run(blue, 'web-01', 'nano /tmp/draft-test')).editor!;
  expect(draftFile.draftScope).toMatch(/^[a-f0-9]{64}$/);
  const draftSave = (await run(blue, 'web-01', 'nano', { id: draftFile.id, text: 'saved starting text' })).editor!;
  expect(docs.editor?.draftScope).toBeUndefined();
  await kill();
  url = await start();
  red = (await restore(url, red, 'red')).player;
  blue = (await restore(url, blue, 'blue')).player;
  const reopened = (await run(blue, 'web-01', 'nano /tmp/draft-test')).editor!;
  expect(reopened).toMatchObject({ draftScope: draftSave.draftScope, draftRevision: draftSave.draftRevision, text: 'saved starting text' });
  expect(reopened.id).not.toBe(draftFile.id);
  expect((await run(blue, 'web-01', 'nano', { id: reopened.id, text: 'saved revision' })).editor?.draftRevision)
    .not.toBe(draftSave.draftRevision);
  expect(await port()).toBe(2222);
  expect((await run(red, 'red-01', 'nano /tmp/notes')).editor?.text).toBe('newer write');
  expect(JSON.stringify(await readView(red, roomId))).not.toContain('private editor test text');
}, 40_000);

it.each([
  [undefined, 'web-01', 'nginx', 'web-01', 'nginx', 'nginx'],
  ['corporate-enterprise', 'internal-01', 'intranet', 'internal-01', 'intranet', 'nginx'],
  ['e-commerce', 'web-01', 'checkout', 'inventory-01', 'stock', 'checkout'],
] as const)('verifies staged objectives and recovery with real clients in %s',
  async (scenario, releaseHost, firstCheck, dependencyHost, dependency, secondCheck) => {
    let url = await start();
    let red = await authenticate(url);
    let blue = await authenticate(url);
    const roomId = 'staged-objectives';
    const initial = await room(red, blue, roomId, { ...config, accessRules: undefined, scenario, durationMinutes: 2 });
    const objectives = async () => (await readView(red, roomId)).objectives!;
    const run = async (command: string) => (await call<SimulationReply>(red.socket, 'simulation-action', {
      ...request(red, roomId), action: { kind: 'terminal', deviceId: 'red-01', command },
    }, 'simulation-reply')).result!;
    const admin = (command: string, device = 'web-01') => terminal(blue, roomId, device, command);
    const workstationHelp = await run('HELP ALL');
    expect(workstationHelp).toEqual(await run('Help All'));
    expect(workstationHelp.output).toMatch(/^  ssh +—/m);
    expect(workstationHelp.output).toMatch(/^  tcpdump +—/m);
    expect(workstationHelp.output).not.toMatch(/^  (usermod|exit|shopctl|detectctl) +—/m);
    const adminHelp = await admin('help ALL');
    expect(adminHelp.output + (adminHelp.output.includes('help ALL 2') ? (await admin('help ALL 2')).output : ''))
      .toMatch(/^  usermod +—.*administrator/m);
    expect(initial.objectiveTarget).toBe(2);
    expect(initial.objectives?.map(({ outcome }) => outcome)).toEqual(['available', 'available', 'available']);
    expect((await readView(blue, roomId)).objectiveTarget).toBeUndefined();
    expect((await admin('sudo usermod -L support')).exitCode).toBe(0);
    time(35_000);
    expect((await run('systemctl status ' + firstCheck)).exitCode).not.toBe(0);
    expect((await run('curl http://web-01')).output).toContain('support-card');
    expect((await run('nmap web-01')).output).toContain('open  ssh');
    expect((await run('ssh -i support-card support@web-01')).exitCode).toBe(1);
    expect((await objectives()).every(({ outcome }) => outcome === 'available')).toBe(true);
    expect((await run('curl http://' + releaseHost + '/status')).output).toContain('release-card');
    expect((await run('nmap ' + releaseHost)).output).toContain('open  ssh');
    expect((await run('ssh -i release-card release@' + releaseHost)).exitCode).toBe(0);
    const restrictedHelp = await run('help all');
    expect(restrictedHelp.output).toMatch(/^  exit +—/m);
    expect(restrictedHelp.output).not.toMatch(/^  (ssh|sudo|tcpdump|usermod) +—/m);
    expect(restrictedHelp.output).not.toMatch(/release-card|support-card|\.siege\.test|192\.0\.2\./);
    expect((await objectives())[2].outcome).toBe('available');
    const status = (await run('systemctl status ' + firstCheck)).output;
    expect(status).toContain('Application check: available');
    expect(status).toContain('Workflow check covers');
    const pending = (await objectives()).slice(1);
    expect(pending.map(({ outcome, resolvesAt }) => [outcome, resolvesAt])).toEqual([
      ['pending', epoch + 55_000], ['completed', undefined],
    ]);
    const blueLive = await readView(blue, roomId);
    expect(blueLive.objectives).toBeUndefined();
    expect(blueLive.debrief?.competition10).toBeUndefined();
    expect(blueLive.events.some(({ message }) => message === 'Unit status inspected by release')).toBe(true);
    expect(blueLive.events.some(({ unit }) => unit === 'objectives')).toBe(false);
    await kill();
    url = await start();
    red = (await restore(url, red, 'red')).player;
    blue = (await restore(url, blue, 'blue')).player;
    expect((await objectives()).slice(1)).toEqual(pending);
    time(36_000);
    expect((await admin('sudo systemctl stop ' + dependency, dependencyHost)).exitCode).toBe(0);
    expect((await objectives())[2]).toMatchObject({ outcome: 'completed', interruptions: 0 });
    expect((await objectives())[1].outcome).toBe('pending');
    expect((await admin('sudo systemctl start ' + dependency, dependencyHost)).exitCode).toBe(0);
    expect((await objectives())[2]).toMatchObject({ outcome: 'completed', interruptions: 0 });
    expect((await admin('sudo usermod -L release', releaseHost)).exitCode).toBe(0);
    expect((await run('hostname')).output).toBe('red-01');
    expect((await objectives()).slice(1).map(({ outcome }) => outcome)).toEqual(['contained', 'completed']);
    expect((await admin('sudo chmod 600 /opt/portal/internal-review.txt')).exitCode).toBe(0);
    expect((await admin('sudo usermod -U support')).exitCode).toBe(0);
    expect((await run('curl http://web-01')).output).toContain('support-card');
    expect(await run('ssh -i support-card support@web-01')).toMatchObject({ exitCode: 0, output: 'Connected to web-01 as support' });
    expect((await run('cat /opt/portal/internal-review.txt')).exitCode).toBe(1);
    for (let attempt = 0; attempt < 2; attempt++) {
      expect((await run('systemctl status ' + secondCheck)).output).toContain('Application check: available');
    }
    expect((await objectives()).slice(1).map(({ resolvesAt }) => resolvesAt)).toEqual([epoch + 56_000, undefined]);
    time(56_000);
    expect((await objectives()).slice(1).map(({ outcome }) => outcome)).toEqual(['completed', 'completed']);
    expect((await run('exit')).exitCode).toBe(0);
    time(120_000);
    const ended = await readView(red, roomId);
    expect(ended.debrief).toMatchObject({ winner: 'red', objectivePoints: 0, competition10: {
      redSucceeded: true, operationsSucceeded: false, containmentSucceeded: true,
      inspectionAt: epoch + 35_000, continuityAt: epoch + 56_000,
      routesUsed: ['release-card', 'support-card'],
      outages: expect.arrayContaining([expect.objectContaining({ firstFailureAt: epoch + 36_000, lastRecoveryAt: epoch + 36_000 })]),
    } });
    const archive = await historicalMatch(blue, roomId, ended.matchId!);
    expect(archive).toMatchObject({ scoringVersion: 'competition-v10', view: {
      objectiveTarget: 2, objectives: ended.objectives, debrief: ended.debrief,
    } });
    expect(archive.view.scoreHistory?.filter(({ category }) => category === 'objective')).toHaveLength(0);
    const lobby = await call<RoomSnapshot>(red.socket, 'prepare-rematch', {
      ...request(red, roomId), matchId: ended.matchId,
      settings: { difficulty: 'advanced', durationMinutes: 1, preparationSeconds: 5, seed: 'staged-rematch' },
    }, 'room-snapshot', ({ phase }) => phase === 'lobby');
    for (const player of [red, blue]) await call(player.socket, 'set-ready', {
      ...request(player, roomId), matchId: lobby.matchId, playerId: player.playerId, isReady: true,
    }, 'room-snapshot');
    await call(red.socket, 'start-match', { ...request(red, roomId), matchId: lobby.matchId }, 'room-snapshot');
    const rematch = await readView(red, roomId);
    expect(rematch.objectiveTarget).toBe(3);
    expect(rematch.objectives?.map(({ outcome, interruptions }) => [outcome, interruptions])).toEqual([
      ['available', undefined], ['available', 0], ['available', 0],
    ]);
    expect(await historicalMatch(blue, roomId, ended.matchId!)).toEqual(archive);
  }, 35_000);

it('restores a saved v9 round, archives its original verdict, and starts a v10 rematch', async () => {
  let url = await start();
  let red = await authenticate(url);
  let blue = await authenticate(url);
  const roomId = 'saved-v9';
  await room(red, blue, roomId, { ...config, accessRules: undefined });
  await kill();

  // In preparation the two versions share the same objectives and neither has recorded progression.
  const db = new DatabaseSync(database);
  try {
    const saved = db.prepare('SELECT owner_id, snapshot FROM rooms WHERE room_id = ?').get(roomId)!;
    const state = JSON.parse(String(saved.snapshot));
    expect(state.config.objectiveRules).toBe(2);
    state.config.objectiveRules = 1;
    delete state.simulation.competition10;
    const json = JSON.stringify(state);
    db.prepare('UPDATE rooms SET snapshot = ?, checksum = ? WHERE room_id = ?')
      .run(json, digest(JSON.stringify([roomId, saved.owner_id, json])), roomId);
  } finally {
    db.close();
  }

  url = await start();
  red = (await restore(url, red, 'red')).player;
  blue = (await restore(url, blue, 'blue')).player;
  expect((await readView(red, roomId)).competitionVersion).toBeUndefined();
  time(6000);
  for (const command of ['curl http://web-01/status', 'nmap web-01', 'ssh -i release-card release@web-01']) {
    await terminal(red, roomId, 'red-01', command);
  }
  time(26_000);
  await terminal(red, roomId, 'red-01', 'systemctl status nginx');
  expect((await readView(red, roomId)).objectives?.map(({ outcome }) => outcome)).toEqual(['available', 'completed', 'pending']);
  await terminal(blue, roomId, 'web-01', 'sudo systemctl stop nginx');
  expect((await terminal(red, roomId, 'red-01', 'whoami')).output).toBe('release');
  time(60_000);
  const ended = await readView(red, roomId);
  const archive = await historicalMatch(blue, roomId, ended.matchId!);
  expect(archive).toMatchObject({ scoringVersion: 'competition-v9', view: { debrief: { winner: 'blue' } } });
  expect(archive.view.debrief?.competition10).toBeUndefined();
  const lobby = await call<RoomSnapshot>(red.socket, 'prepare-rematch', {
    ...request(red, roomId), matchId: ended.matchId,
    settings: { difficulty: 'beginner', durationMinutes: 1, preparationSeconds: 5, seed: 'first-v10' },
  }, 'room-snapshot', ({ phase }) => phase === 'lobby');
  for (const player of [red, blue]) await call(player.socket, 'set-ready', {
    ...request(player, roomId), matchId: lobby.matchId, playerId: player.playerId, isReady: true,
  }, 'room-snapshot');
  await call(red.socket, 'start-match', { ...request(red, roomId), matchId: lobby.matchId }, 'room-snapshot');
  expect((await readView(red, roomId)).competitionVersion).toBe(10);
  expect(await historicalMatch(blue, roomId, ended.matchId!)).toEqual(archive);
}, 35_000);

it.each([
  [undefined, 'web-01', 'web-01', 'portal-reviewer', 'portal-review', '/etc/portal-review.conf',
    'sudo chmod 400 /etc/portal-review.conf', 'sudo chmod 440 /etc/portal-review.conf'],
  ['corporate-enterprise', 'internal-01', 'directory-01', 'directory-reviewer', 'directory-review', '/etc/directory-review.conf',
    'sudo usermod -G none release', 'sudo usermod -G directory-data release'],
  ['e-commerce', 'web-01', 'orders-01', 'order-reviewer', 'order-review', '/etc/order-review.conf',
    'sudo chmod 440 /etc/order-review.conf', 'sudo chmod 444 /etc/order-review.conf'],
] as const)('plays and restores identity progression in %s with real clients',
  async (scenario, source, target, reviewer, credential, file, harden, restoreAccess) => {
    let url = await start();
    let red = await authenticate(url);
    let blue = await authenticate(url);
    const roomId = 'identity-review';
    const initial = await room(red, blue, roomId, { ...config, accessRules: undefined, scenario });
    let matchId = initial.matchId;
    const isolated = await authenticate(url);
    const isolatedBlue = await authenticate(url);
    await room(isolated, isolatedBlue, 'separate-identity-room', { ...config, accessRules: undefined, scenario });
    const command = (player: Player, deviceId: string, command: string) => call<SimulationReply>(
      player.socket, 'simulation-action', { ...request(player, roomId), matchId, action: { kind: 'terminal', deviceId, command } },
      'simulation-reply').then(({ result }) => result!);
    const redCommand = (line: string) => command(red, 'red-01', line);
    const admin = async (line: string, host = source) => {
      const result = await command(blue, host, line);
      expect(result).toMatchObject({ exitCode: 0 });
      return result.output;
    };
    const review = scenario === 'corporate-enterprise' ? '/opt/portal/directory-review.txt' :
      scenario === 'e-commerce' ? '/opt/portal/order-review.txt' : '/opt/portal/operations-review.txt';
    time(5_000);
    const enterSource = async () => {
      expect((await redCommand('nmap ' + source)).output).toContain('open  ssh');
      expect((await redCommand('curl http://' + source + '/status')).output).toContain('release-card');
      expect((await redCommand('ssh -i release-card release@' + source)).output).toContain('Connected');
      expect((await redCommand('cat handover.txt')).output).toContain(file);
    };
    expect(JSON.stringify(initial)).not.toContain(credential);
    expect((await redCommand('identityctl follow')).exitCode).toBe(1);
    await admin(harden);
    await enterSource();
    expect((await redCommand('identityctl follow')).exitCode).toBe(1);
    expect((await redCommand('cat ' + file)).exitCode).toBe(1);
    await admin(restoreAccess);
    expect((await redCommand('cat ' + file)).output).toContain(credential);
    await call(isolated.socket, 'simulation-action', {
      ...request(isolated, roomId), matchId, action: { kind: 'terminal', deviceId: 'red-01', command: 'identityctl follow' },
    }, 'error');
    red = (await restore(url, red, 'red')).player;
    await kill();
    url = await start();
    red = (await restore(url, red, 'red')).player;
    blue = (await restore(url, blue, 'blue')).player;

    const denyTrust = scenario === 'corporate-enterprise'
      ? 'deny-principal directory-auditor' : 'revoke ' + credential;
    const restoreTrust = scenario === 'corporate-enterprise'
      ? 'allow-principal directory-auditor' : 'reinstate ' + credential;
    await admin('sudo sshctl trust ' + denyTrust, target);
    expect((await redCommand('identityctl follow')).output).toContain('authentication denied');
    await admin('sudo sshctl trust ' + restoreTrust, target);
    if (target !== source) {
      if (scenario === 'corporate-enterprise') await admin('sudo ufw allow in 389/tcp', target);
      await admin('sudo ufw enable', target);
      await admin('sudo ufw default deny incoming', target);
      expect((await redCommand('identityctl follow')).output).toContain('connection unavailable');
      await admin('sudo ufw disable', target);
    }
    expect((await redCommand('identityctl follow')).output).toBe(`Connected to ${target} as ${reviewer}`);
    expect((await redCommand('cat /etc/shadow')).exitCode).toBe(1);
    expect((await redCommand('cat ' + review)).output).toContain('Internal review');
    expect((await readView(red, roomId)).objectives?.[0].outcome).toBe('pending');
    await admin('sudo sshctl trust revoke ' + credential, target);
    expect((await redCommand('whoami')).output).toBe(reviewer);
    await kill();
    url = await start();
    red = (await restore(url, red, 'red')).player;
    blue = (await restore(url, blue, 'blue')).player;
    expect((await redCommand('whoami')).output).toBe(reviewer);
    expect(await admin('sudo sshctl list', target)).toContain(reviewer);
    await admin('sudo sshctl disconnect ' + reviewer, target);
    expect((await redCommand('hostname')).output).toBe('red-01');
    expect((await readView(red, roomId)).objectives?.[0].outcome).toBe('contained');
    await enterSource();
    expect((await redCommand('cat ' + file)).exitCode).toBe(0);
    const collectedDenials = async () => (await readView(blue, roomId)).events.filter(
      ({ message }) => message.includes('credential revoked')).length;
    const priorDenials = await collectedDenials();
    await admin('sudo systemctl stop journal-forwarding', target);
    expect((await redCommand('identityctl follow')).output).toContain('authentication denied');
    expect(await admin('journalctl -u sshd', target)).toContain('credential revoked');
    expect(await collectedDenials()).toBe(priorDenials);
    await admin('sudo systemctl start journal-forwarding', target);
    expect((await redCommand('identityctl follow')).exitCode).toBe(1);
    expect(await collectedDenials()).toBe(priorDenials + 1);
    const unit = scenario === 'corporate-enterprise' ? 'internal-01/intranet' : 'web-01/nginx';
    await admin('sudo chmod 000 ' + file);
    expect((await readView(blue, roomId)).requiredServices.find(({ id }) => id === unit)?.available).toBe(false);
    const fix = scenario === 'corporate-enterprise' ? 'sudo chmod 440 ' + file : harden;
    await admin(fix);
    expect((await readView(blue, roomId)).requiredServices.find(({ id }) => id === unit)?.available).toBe(true);
    time(60_000);
    const finished = await readView(blue, roomId);
    const archive = await historicalMatch(blue, roomId, finished.matchId!);
    expect(archive).toMatchObject({ scoringVersion: 'competition-v10', settings: { identityRules: 1 },
      view: { portalMetrics: { identity: { sessions: 1, reviews: 1, closures: 1, serviceDenials: 1, serviceRecoveries: 1 } } } });
    const lobby = await call<RoomSnapshot>(red.socket, 'prepare-rematch', {
      ...request(red, roomId), matchId, settings: { difficulty: 'beginner', durationMinutes: 1, preparationSeconds: 5, seed: 'fresh-identity' },
    }, 'room-snapshot', ({ phase }) => phase === 'lobby');
    matchId = lobby.matchId;
    for (const player of [red, blue]) await call(player.socket, 'set-ready', {
      ...request(player, roomId), matchId, playerId: player.playerId, isReady: true,
    }, 'room-snapshot');
    await call(red.socket, 'start-match', { ...request(red, roomId), matchId }, 'room-snapshot');
    expect((await readView(red, roomId)).devices.map(({ id }) => id)).toEqual(['red-01']);
    expect(await admin('sudo sshctl trust', target)).toContain(credential);
    expect(await admin('sudo sshctl list', target)).toBe('');
  }, 40_000);

it('plays, restarts, contains, archives and rematches the stateful portal with real clients', async () => {
  let url = await start();
  let red = await authenticate(url);
  let blue = await authenticate(url);
  const roomId = 'portal-access-round';
  const initial = await room(red, blue, roomId, { ...config, scenario: 'portal-access-v1' });
  expect(initial.devices.map(({ id }) => id)).toEqual(['red-01']);
  const command = 'ssh -i release-card release@web-01';
  const review = '/opt/portal/internal-review.txt';
  const run = async (line: string) => (await call<SimulationReply>(red.socket, 'simulation-action', {
    ...request(red, roomId), action: { kind: 'terminal', deviceId: 'red-01', command: line },
  }, 'simulation-reply')).result!;
  const brief = await run('cat brief');
  const hostname = /portal-[a-f0-9]+\.siege\.test/.exec(brief.output)![0];
  time(5000);
  expect((await run(command)).exitCode).toBe(1);
  expect((await run('dig ' + hostname)).exitCode).toBe(0);
  expect((await run('nmap ' + hostname)).output).toContain('open  ssh');
  expect((await run('curl http://' + hostname)).output).toContain('release-card');
  expect((await run(command)).exitCode).toBe(0);
  expect((await run('cat ' + review)).output).toContain('Internal review');
  expect((await readView(red, roomId)).objectives).toEqual([expect.objectContaining({ outcome: 'pending' })]);
  expect((await readView(blue, roomId)).detectionAlerts).toEqual([expect.objectContaining({ rule: 'restricted-session' })]);

  time(7000);
  red = (await restore(url, red, 'red')).player;
  expect((await run('sudo cat /etc/shadow')).exitCode).toBe(1);
  await kill();
  url = await start();
  red = (await restore(url, red, 'red')).player;
  blue = (await restore(url, blue, 'blue')).player;
  expect((await run('whoami')).output).toBe('release');
  expect((await run('cat /etc/shadow')).exitCode).toBe(1);
  time(25_000);
  expect((await readView(red, roomId)).objectives?.[0].outcome).toBe('completed');
  time(26_000);
  await terminal(blue, roomId, 'web-01', 'sudo sshctl disconnect release');
  await terminal(blue, roomId, 'web-01', 'sudo usermod -L release');
  expect((await run('hostname')).output).toBe('red-01');
  expect((await run(command)).exitCode).toBe(1);
  time(60_000);
  const ended = await readView(red, roomId);
  expect(ended).toMatchObject({ phase: 'ended', score: { red: 30 }, portalMetrics: {
    firstDiscoveryAt: epoch + 5000, firstAccessAt: epoch + 5000, firstDetectionAt: epoch + 5000,
    completedAt: epoch + 25_000, firstContainmentAt: epoch + 26_000, impactMs: 21_000,
  } });
  const archive = await historicalMatch(blue, roomId, ended.matchId!);
  expect(archive.scoringVersion).toBe('competition-v7');
  expect(archive.view.portalMetrics).toEqual(ended.portalMetrics);
  expect(archive.view.scoreHistory?.filter(({ category }) => category === 'objective')).toHaveLength(1);
  const lobby = await call<RoomSnapshot>(red.socket, 'prepare-rematch', {
    ...request(red, roomId), matchId: ended.matchId,
    settings: { difficulty: 'beginner', durationMinutes: 1, preparationSeconds: 5, seed: 'new-review' },
  }, 'room-snapshot');
  expect(lobby.settings.scenario).toBe('portal-access-v1');
  for (const player of [red, blue]) await call(player.socket, 'set-ready', {
    ...request(player, roomId), matchId: lobby.matchId, playerId: player.playerId, isReady: true,
  }, 'room-snapshot');
  await call(red.socket, 'start-match', { ...request(red, roomId), matchId: lobby.matchId }, 'room-snapshot');
  const fresh = await readView(red, roomId);
  expect(fresh.portalProgress).toEqual({ discovered: false, investigated: false, accessed: false, verified: false });
  expect(fresh.devices.map(({ id }) => id)).toEqual(['red-01']);
  expect((await historicalMatch(blue, roomId, ended.matchId!)).view.portalMetrics).toEqual(ended.portalMetrics);
}, 30000);

it.each([
  [undefined, 'soc-01', 'web-01', 'operations-key'],
  ['corporate-enterprise', 'admin-01', 'internal-01', 'operations-cert'],
  ['e-commerce', 'admin-01', 'web-01', 'operations-key'],
] as const)('restores managed SSH trust and sessions for %s with real clients', async (scenario, source, target, credential) => {
  let url = await start();
  const originalRed = await authenticate(url);
  let blue = await authenticate(url);
  const roomId = 'managed-ssh';
  const initial = await room(originalRed, blue, roomId, { ...config, accessRules: undefined, scenario });
  let matchId = initial.matchId;
  const attempt = async (player: Player, deviceId: string, command: string) =>
    (await call<SimulationReply>(player.socket, 'simulation-action', {
      ...request(player, roomId), matchId, action: { kind: 'terminal', deviceId, command },
    }, 'simulation-reply')).result!;
  const ops = async (device: string, command: string) => {
    const result = await attempt(blue, device, command);
    expect(result).toMatchObject({ exitCode: 0 });
    return result;
  };
  const command = `ssh -i ${credential} operator@${target}`;
  time(5000);
  expect((await attempt(originalRed, 'red-01', command)).output).toBe('No such virtual identity card');
  expect((await attempt(originalRed, 'red-01', 'sudo sshctl trust')).exitCode).toBe(1);
  expect((await attempt(blue, target, 'sshctl trust')).exitCode).toBe(1);
  expect((await ops(target, 'sudo sshctl trust')).output).toContain(credential);
  await ops(source, command);
  await ops(source, 'cd /var/log');
  await ops(target, 'sudo sshctl trust revoke ' + credential);
  expect((await ops(source, 'hostname')).output).toBe(target);
  await kill();

  url = await start();
  const restored = await restore(url, blue, 'blue');
  blue = restored.player;
  const red = (await restore(url, originalRed, 'red')).player;
  expect((await ops(source, 'pwd')).output).toBe('/var/log');
  expect((await ops(target, 'sudo sshctl list')).output).toContain(credential + ' · expires');
  expect((await ops(target, 'sudo sshctl trust')).output).toContain('revoked at');
  await ops(target, 'sudo sshctl disconnect operator');
  expect((await ops(source, 'hostname')).output).toBe(source);
  await ops(target, 'sudo systemctl stop journal-forwarding');
  expect((await attempt(blue, source, command)).output).toBe('ssh: Permission denied');
  expect((await ops(target, 'journalctl -u sshd')).output).toContain('credential revoked');
  expect((await readView(blue, roomId)).events.some(({ message }) => message.includes('credential revoked'))).toBe(false);
  await ops(target, 'sudo systemctl start journal-forwarding');
  expect((await attempt(blue, source, command)).exitCode).toBe(1);
  expect((await readView(blue, roomId)).events.some(({ message }) => message.includes('credential revoked'))).toBe(true);
  expect(JSON.stringify((await readView(red, roomId)).events)).not.toContain(credential);
  await ops(source, `ssh -i ops-card operator@${target}`);
  await ops(source, 'exit');
  await ops(target, 'sudo sshctl trust reinstate ' + credential);
  await ops(source, command);
  await ops(target, 'sudo systemctl stop ssh');
  expect((await ops(source, 'hostname')).output).toBe(source);
  await ops(target, 'sudo systemctl start ssh');
  expect((await readView(red, roomId)).score).toEqual(initial.score);
  await ops(target, 'sudo sshctl trust revoke ' + credential);
  time(60_000);
  const ended = await readView(blue, roomId);
  expect(ended.phase).toBe('ended');
  expect(await historicalMatch(blue, roomId, ended.matchId!)).toMatchObject({
    scoringVersion: 'competition-v10', settings: { sshTrustRules: 1 },
  });
  const lobby = await call<RoomSnapshot>(red.socket, 'prepare-rematch', {
    ...request(red, roomId), matchId: ended.matchId,
    settings: { difficulty: 'beginner', durationMinutes: 1, preparationSeconds: 5, seed: 'fresh-trust' },
  }, 'room-snapshot', ({ phase, matchId }) => phase === 'lobby' && !!matchId && matchId !== ended.matchId);
  for (const player of [red, blue]) await call(player.socket, 'set-ready', {
    ...request(player, roomId), matchId: lobby.matchId, playerId: player.playerId, isReady: true,
  }, 'room-snapshot');
  await call<RoomSnapshot>(red.socket, 'start-match', { ...request(red, roomId), matchId: lobby.matchId }, 'room-snapshot',
    ({ phase, matchId }) => phase === 'preparation' && matchId === lobby.matchId);
  matchId = lobby.matchId;
  expect((await ops(target, 'sudo sshctl trust')).output).toContain('not revoked');
  expect((await ops(target, 'sudo sshctl list')).output).toBe('');
  await ops(source, command);
}, 30000);

it.each([
  [undefined, 'Small Business Portal', 'web-01'],
  ['corporate-enterprise', 'Corporate Enterprise', 'internal-01'],
  ['e-commerce', 'E-commerce Infrastructure', 'web-01'],
] as const)('integrates stateful access into normal %s rooms with real clients', async (scenario, title, releaseHost) => {
  let url = await start();
  let red = await authenticate(url);
  let blue = await authenticate(url);
  const roomId = 'integrated-access';
  const initial = await room(red, blue, roomId, { ...config, accessRules: undefined, scenario, durationMinutes: 2 });
  expect(initial).toMatchObject({ scenario: title, objectives: [
    expect.objectContaining({ id: 'account-activity', outcome: 'available' }),
    expect.objectContaining({ id: 'session-continuity', outcome: 'available' }),
    expect.objectContaining({ id: 'workflow-verification', outcome: 'available' }),
  ] });
  expect(initial.terminalCommands).toEqual(expect.arrayContaining(['help', 'man', 'tcpdump']));
  expect(initial.monitoredTraffic).toBeUndefined();
  expect(initial.devices.map(({ id }) => id)).toEqual(['red-01']);
  expect(JSON.stringify(initial)).not.toMatch(/web-01|internal-01|orders-01|directory-01|card|siege\.test/);
  const run = async (command: string) => (await call<SimulationReply>(red.socket, 'simulation-action', {
    ...request(red, roomId), action: { kind: 'terminal', deviceId: 'red-01', command },
  }, 'simulation-reply')).result!;
  const ops = (device: string, command: string) => terminal(blue, roomId, device, command);
  const bookmark = /[a-z]+-[a-f0-9]+\.siege\.test/.exec((await run('cat brief')).output)![0];
  const support = 'ssh -i support-card support@' + bookmark;
  await ops('web-01', 'sudo portalctl restrict');
  await ops(releaseHost, 'sudo systemctl stop journal-forwarding');
  time(5000);
  expect((await run(support)).exitCode).toBe(1);
  expect((await run('exercisectl request checkout')).exitCode).toBe(1);
  expect((await run('dig ' + bookmark)).exitCode).toBe(0);
  expect((await run('tcpdump -i eth0 udp port 53 -c 1')).output).toContain('DNS completed');
  expect((await run('nmap ' + bookmark)).output).toContain('open  ssh');
  const visitor = (await run('curl http://' + bookmark)).output;
  expect(visitor).toContain('support-card');
  expect(visitor).not.toContain('release-card');
  expect((await run(support)).output).toContain('under current service or access policy');
  const publication = /http:\/\/([^/\s]+)\/status/.exec(visitor)?.[1] ?? bookmark;
  const release = 'ssh -i release-card release@' + publication;
  expect((await run(release)).exitCode).toBe(1);
  expect((await run('curl http://' + publication + '/status')).output).toContain('release-card');
  expect((await run('nmap ' + publication)).output).toContain('open  ssh');
  expect((await run(release)).exitCode).toBe(0);
  expect((await run('tcpdump -i eth0')).output).toContain('capture permission denied');
  const encrypted = (await ops(releaseHost, 'sudo tcpdump -i eth0 tcp port 22 -c 1')).output;
  expect(encrypted).toContain('SSH completed (encrypted)');
  expect(encrypted).not.toMatch(/release-card|support-card/);
  expect((await run('ssh -i release-card release@soc-01')).exitCode).toBe(1);
  expect((await run('cat /etc/shadow')).exitCode).toBe(1);
  expect((await run('sudo cat /etc/shadow')).exitCode).toBe(1);
  expect((await readView(blue, roomId)).detectionAlerts?.filter(({ rule }) => rule === 'restricted-session')).toEqual([]);
  expect((await ops(releaseHost, 'sudo journalctl -u session-audit')).output).toContain('Restricted session observed');
  expect((await run('exit')).exitCode).toBe(0);
  await ops(releaseHost, 'sudo systemctl start journal-forwarding');
  expect((await run(release)).exitCode).toBe(0);
  const monitored = await readView(blue, roomId);
  expect(monitored.detectionAlerts).toEqual(expect.arrayContaining([expect.objectContaining({ rule: 'restricted-session' })]));
  expect(monitored.monitoredTraffic).toEqual(expect.arrayContaining([
    expect.objectContaining({ sensor: releaseHost, application: 'ssh', encrypted: true, status: 'completed' }),
  ]));
  const accepted = monitored.monitoredTraffic?.find(({ sensor, sshAuthentication }) => sensor === releaseHost && sshAuthentication === 'accepted');
  expect(accepted?.correlation).toMatch(/^SSH-\d+$/);
  expect(monitored.events.some(({ unit, message }) => unit === 'sshd' && message.includes(`[${accepted?.correlation}]`))).toBe(true);
  const review = 'cat /opt/portal/internal-review.txt';
  expect((await run(review)).output).toContain('Internal review');
  expect((await readView(red, roomId)).objectives?.[0].outcome).toBe('pending');
  red = (await restore(url, red, 'red')).player;
  expect((await run('whoami')).output).toBe('release');
  await kill();
  url = await start();
  red = (await restore(url, red, 'red')).player;
  blue = (await restore(url, blue, 'blue')).player;
  expect((await readView(blue, roomId)).monitoredTraffic).toEqual(monitored.monitoredTraffic);
  expect((await ops(releaseHost, 'sudo tcpdump -i eth0 tcp port 22 -c 1')).output).toBe(encrypted);
  expect((await run('cat /etc/shadow')).exitCode).toBe(1);
  time(7500);
  const keys = '/home/release/.ssh/authorized_keys';
  await ops(releaseHost, 'sudo edit ' + keys + ' 1 ""');
  expect((await run('hostname')).output).toBe('red-01');
  expect((await readView(red, roomId)).objectives?.[0].outcome).toBe('contained');
  await ops(releaseHost, 'sudo edit ' + keys + ' 0 "virtual-key release-card"');
  expect((await run(release)).exitCode).toBe(0);
  expect((await run(review)).output).toContain('Internal review');
  time(40_000);
  expect((await readView(red, roomId)).objectives?.[0].outcome).toBe('completed');
  if (scenario === 'e-commerce') expect((await run(review)).output).toContain('Committed orders: 1');
  time(120_000);
  const ended = await readView(red, roomId);
  expect(ended.debrief).toMatchObject({ winner: 'red', objectivePoints: 30, availabilityPoints: 60,
    competition10: { redSucceeded: true, operationsSucceeded: true } });
  expect(ended.portalMetrics).toMatchObject({ routesHardened: 1, firstContainmentAt: epoch + 7500 });
  const archive = await historicalMatch(blue, roomId, ended.matchId!);
  expect(archive).toMatchObject({ scoringVersion: 'competition-v10', view: { portalMetrics: ended.portalMetrics } });
  expect(archive.view.trafficMetrics).toMatchObject({ redCaptures: 1, blueCaptures: 2, flows: expect.any(Number) });
  expect(archive.view.scoreHistory?.filter(({ category }) => category === 'objective')).toHaveLength(1);
  const lobby = await call<RoomSnapshot>(red.socket, 'prepare-rematch', {
    ...request(red, roomId), matchId: ended.matchId,
    settings: { difficulty: 'advanced', durationMinutes: 1, preparationSeconds: 5, seed: 'next-review' },
  }, 'room-snapshot');
  for (const player of [red, blue]) await call(player.socket, 'set-ready', {
    ...request(player, roomId), matchId: lobby.matchId, playerId: player.playerId, isReady: true,
  }, 'room-snapshot');
  await call(red.socket, 'start-match', { ...request(red, roomId), matchId: lobby.matchId }, 'room-snapshot');
  const fresh = await readView(red, roomId);
  expect(fresh).toMatchObject({ scenario: title,
    portalProgress: { discovered: false, investigated: false, accessed: false, verified: false } });
  expect(fresh.guidance).toBeUndefined();
  expect((await readView(blue, roomId)).monitoredTraffic).toEqual([]);
  expect(archive.view.monitoredTraffic).toBeUndefined();
  expect((await historicalMatch(blue, roomId, ended.matchId!)).view.portalMetrics).toEqual(ended.portalMetrics);
}, 30000);

it('keeps simultaneous capture snapshots private to their room and requesting terminal', async () => {
  const url = await start();
  const [red, blue, otherRed, otherBlue, spectator] = await Promise.all(
    Array.from({ length: 5 }, () => authenticate(url)));
  const [first, second] = await Promise.all([
    room(red, blue, 'traffic-a', { ...config, maxSpectators: 1, accessRules: undefined, scenario: 'e-commerce' }, undefined, spectator),
    room(otherRed, otherBlue, 'traffic-b', { ...config, accessRules: undefined, scenario: 'corporate-enterprise' }),
  ]);
  const name = /[a-z]+-[a-f0-9]+\.siege\.test/.exec((await terminal(red, first.roomId, 'red-01', 'cat brief')).output)![0];
  await terminal(red, first.roomId, 'red-01', 'dig ' + name);
  const sessionId = randomUUID();
  await call<SimulationReply>(red.socket, 'simulation-action', {
    ...request(red, first.roomId), matchId: first.matchId, action: { kind: 'terminal-open', deviceId: 'red-01', sessionId },
  }, 'simulation-reply');
  const [extraCapture, separateCapture] = await Promise.all([
    call<SimulationReply>(red.socket, 'simulation-action', {
      ...request(red, first.roomId), matchId: first.matchId, action: { kind: 'terminal', deviceId: 'red-01',
        sessionId, command: 'tcpdump -i eth0 udp port 53' },
    }, 'simulation-reply'),
    terminal(otherRed, second.roomId, 'red-01', 'tcpdump -i eth0 udp port 53'),
  ]);
  expect(extraCapture.result?.output).toContain('DNS completed');
  expect(separateCapture.output).toBe('No matching virtual traffic observed.');
  const view = await readView(red, first.roomId);
  expect(view.terminalSessions?.find(({ id }) => id === sessionId)?.entries.at(-1)?.result).toEqual(extraCapture.result);
  expect(view.terminalSessions?.find(({ id }) => id === 'red-01')?.entries.at(-1)?.command).toBe('dig ' + name);
  expect((await readView(spectator, first.roomId)).monitoredTraffic).toBeUndefined();
}, 30000);

it.each([
  [undefined, 'Small Business Portal'],
  ['corporate-enterprise', 'Corporate Enterprise'],
  ['e-commerce', 'E-commerce Infrastructure'],
] as const)('completes and archives all three difficulty levels in %s', async (scenario, title) => {
  const url = await start();
  for (const [round, difficulty] of (['beginner', 'intermediate', 'advanced'] as const).entries()) {
    const elapsed = round * 60_000;
    const roomId = 'difficulty-' + difficulty;
    time(elapsed);
    const [red, blue] = await Promise.all([authenticate(url), authenticate(url)]);
    const opening = await room(red, blue, roomId, { ...config, scenario, difficulty });
    expect(opening).toMatchObject({ scenario: title, phase: 'preparation', role: 'red' });
    expect(opening.guidance?.length).toBe({ beginner: 4, intermediate: 3, advanced: undefined }[difficulty]);
    const defense = await readView(blue, roomId);
    expect(defense.assignedObjective).toBeUndefined();
    expect(defense.objectives).toBeUndefined();
    expect(defense.guidance === undefined).toBe(difficulty === 'advanced');

    time(elapsed + 5_000);
    expect((await readView(red, roomId)).phase).toBe('attack');
    await terminal(red, roomId, 'red-01', 'pwd');
    await terminal(blue, roomId, 'web-01', 'pwd');

    time(elapsed + 60_000);
    const ended = await readView(blue, roomId);
    expect(ended).toMatchObject({ phase: 'ended', score: { red: 0, blue: expect.any(Number) } });
    expect(ended.requiredServices.every(({ observedMs }) => observedMs === 55_000)).toBe(true);
    const archived = await historicalMatch(red, roomId, opening.matchId!);
    expect(archived.summary).toMatchObject({ scenario: title, difficulty, score: ended.score });
    expect(archived.view.events.filter(({ kind }) => kind === 'phase').map(({ at }) => at)).toEqual([
      epoch + elapsed, epoch + elapsed + 5_000, epoch + elapsed + 60_000,
    ]);
  }
}, 30000);

it('archives three same-room rounds with isolated, immutable debriefs and a starting roster', async () => {
  let url = await start();
  let red = await authenticate(url);
  let blue = await authenticate(url);
  const retired = await authenticate(url);
  const outsider = await authenticate(url);
  const roomId = 'rounds';
  await room(red, blue, roomId, { ...config, maxBluePlayers: 2 }, retired);
  const note = { kind: 'note', requestId: 'a'.repeat(32), text: 'Private first-round note' };
  await call(blue.socket, 'simulation-action', { ...request(blue, roomId), action: note }, 'simulation-reply');
  await terminal(blue, roomId, 'web-01', 'sudo systemctl stop nginx');
  await call(retired.socket, 'leave-room', request(retired, roomId), 'room-left');
  time(60_000);
  const finished = await readView(red, roomId);
  expect(finished.phase).toBe('ended');
  expect(finished.requiredServices).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'web-01/nginx', available: false, uptimePercent: 0 }),
  ]));
  const first = (await listHistory(red)).entries[0];
  expect(first).toMatchObject({
    scoringVersion: 'competition-v3',
    serviceUptime: expect.arrayContaining([expect.objectContaining({ id: 'web-01/nginx', uptimePercent: 0 })]),
    objectiveOutcomes: expect.arrayContaining([expect.objectContaining({ id: 'web-disruption', outcome: expect.any(String) })]),
  });
  const saved = await historicalMatch(blue, roomId, first.matchId);
  expect(saved).toMatchObject({ summary: { score: finished.score }, scoringVersion: 'competition-v3', rosterSource: 'start',
    view: { teamNotes: [expect.objectContaining({ text: note.text, requestId: note.requestId })], scoreHistory: finished.scoreHistory,
      availabilityHistory: finished.availabilityHistory } });
  expect(saved.summary.participants.map(({ name }) => name)).toContain('Blue Teammate');
  expect((await historicalMatch(retired, roomId, first.matchId)).view.teamNotes).toEqual(saved.view.teamNotes);
  expect((await historicalMatch(red, roomId, first.matchId)).view.teamNotes).toEqual([]);
  expect((await listHistory(outsider)).entries).toEqual([]);
  for (const [player, requestedRoom] of [[outsider, roomId], [red, 'other-room']] as const) {
    await expect(call(player.socket, 'get-historical-match',
      { ...request(player, requestedRoom), matchId: first.matchId }, 'error')).resolves.toEqual({
      message: 'Historical match is unavailable',
    });
  }

  let previous = first.matchId;
  for (let round = 2; round <= 3; round++) {
    const settings = { durationMinutes: 1, preparationSeconds: 5, seed: 'rematch-' + round, difficulty: 'advanced' };
    const prepare = { ...request(red, roomId), matchId: previous, settings };
    await expect(call(blue.socket, 'prepare-rematch', { ...prepare, credential: blue.credential }, 'error'))
      .resolves.toMatchObject({ message: expect.stringContaining('owner') });
    await expect(call(red.socket, 'prepare-rematch', { ...prepare, settings: { ...settings, preparationSeconds: 60 } }, 'error'))
      .resolves.toMatchObject({ message: expect.stringContaining('Preparation') });
    const lobby = await call<RoomSnapshot>(red.socket, 'prepare-rematch', prepare, 'room-snapshot');
    expect(lobby).toMatchObject({ roomId, phase: 'lobby', settings: { difficulty: 'advanced' },
      players: [expect.objectContaining({ role: 'red', isReady: false }),
        expect.objectContaining({ role: 'blue', isReady: false })] });
    expect(lobby.matchId).not.toBe(previous);
    await expect(call(red.socket, 'prepare-rematch', prepare, 'error'))
      .resolves.toMatchObject({ message: expect.stringContaining('completed round') });
    if (round === 2) {
      await kill();
      url = await start();
      const rejoin = async (player: Player) => {
        const socket = await connected(url);
        const restored = next<RoomSnapshot>(socket, 'room-snapshot');
        await call(socket, 'reconnectPlayer', { credential: player.credential }, 'reconnect-success');
        expect(await restored).toMatchObject({ phase: 'lobby', matchId: lobby.matchId });
        return { ...player, socket };
      };
      red = await rejoin(red);
      blue = await rejoin(blue);
    }
    for (const player of [red, blue]) await call(player.socket, 'set-ready', {
      ...request(player, roomId), matchId: lobby.matchId, playerId: player.playerId, isReady: true,
    }, 'room-snapshot');
    await call(red.socket, 'start-match', { ...request(red, roomId), matchId: lobby.matchId }, 'room-snapshot');
    for (const matchId of [undefined, previous]) {
      await expect(call(blue.socket, 'simulation-action', { ...request(blue, roomId), matchId, action: note }, 'error'))
        .resolves.toMatchObject({ message: 'This request belongs to a different match' });
    }
    expect(await readView(blue, roomId)).toMatchObject({
      phase: 'preparation', matchEndsAt: epoch + 60_000 * round, teamNotes: [], scoreHistory: [],
      requiredServices: expect.arrayContaining([
        expect.objectContaining({ id: 'web-01/nginx', observedMs: 0, available: true }),
      ]),
    });
    expect((await readView(red, roomId)).objectives?.every(({ outcome }) => outcome === 'available')).toBe(true);
    time(round * 60_000);
    expect((await readView(red, roomId)).phase).toBe('ended');
    previous = lobby.matchId!;
  }
  const ids = (await listHistory(red)).entries.map(({ matchId }) => matchId);
  expect(ids).toHaveLength(3);
  expect(new Set(ids).size).toBe(3);
  expect(await historicalMatch(blue, roomId, first.matchId)).toEqual(saved);
  const ownership = next<RoomSnapshot>(blue.socket, 'room-snapshot');
  await call(red.socket, 'leave-room', request(red, roomId), 'room-left');
  expect(await ownership).toMatchObject({ ownerPlayerId: blue.playerId, phase: 'ended' });
  await expect(call(blue.socket, 'prepare-rematch', { ...request(blue, roomId), matchId: previous,
    settings: { durationMinutes: 1, difficulty: 'beginner', seed: 'transferred-owner' } }, 'room-snapshot'))
    .resolves.toMatchObject({ ownerPlayerId: blue.playerId, phase: 'lobby' });
  await call(blue.socket, 'leave-room', request(blue, roomId), 'room-left');
  await kill();
  url = await start();
  blue = { ...blue, socket: await connected(url) };
  await expect(call(blue.socket, 'reconnectPlayer', { credential: blue.credential }, 'error'))
    .resolves.toMatchObject({ message: 'Player was not found in any active match' });
  expect((await listHistory(blue)).entries.map(({ matchId }) => matchId)).toEqual(ids);
  expect(await historicalMatch(blue, roomId, first.matchId)).toEqual(saved);
  time(24 * 60 * 60 * 1000);
  await expect(call(blue.socket, 'get-historical-match', { ...request(blue, roomId), matchId: first.matchId }, 'error'))
    .resolves.toMatchObject({ message: 'Invalid or expired session' });
  await kill();
  const cutoff = new Date(epoch + 180_000).toISOString();
  expect(runArchiveMaintenance(['inventory', database])).toMatchObject({
    archiveSnapshotBytes: expect.any(Number), archives: [expect.any(Object), expect.any(Object), expect.any(Object)],
  });
  const backupDirectory = path.join(directory, 'verified-backup');
  const copied = path.join(backupDirectory, 'network-siege.sqlite');
  expect(runArchiveMaintenance(['backup', database, backupDirectory])).toMatchObject({ verifiedBackup: copied });
  expect(() => runArchiveMaintenance(['backup', database, backupDirectory])).toThrow();
  const preview = runArchiveMaintenance(['prune', database, cutoff]);
  expect(preview).toMatchObject({ candidates: [{ matchId: ids[2] }, { matchId: ids[1] }], deleted: 0 });
  expect(() => runArchiveMaintenance(['prune', database, cutoff, '--confirm', '0'.repeat(64)])).toThrow('confirmation');
  expect(runArchiveMaintenance(['verify', database])).toMatchObject({ archives: 3 });
  expect(runArchiveMaintenance(['prune', database, cutoff, '--confirm', preview.confirmation!]))
    .toMatchObject({ deleted: 2 });
  expect(runArchiveMaintenance(['verify', database])).toMatchObject({ archives: 1 });
  const backupBytes = readFileSync(copied);
  expect(runArchiveMaintenance(['verify', copied])).toMatchObject({ archives: 3 });
  const restoredDatabase = path.join(directory, 'restored.sqlite');
  writeFileSync(restoredDatabase, backupBytes, { flag: 'wx' });
  time(181_000);
  url = await start({ SIEGE_DB_PATH: restoredDatabase });
  blue = { ...blue, socket: await connected(url) };
  expect((await listHistory(blue)).entries.map(({ matchId }) => matchId)).toEqual(ids);
  expect(await historicalMatch(blue, roomId, first.matchId)).toEqual(saved);
  expect(readFileSync(copied).equals(backupBytes)).toBe(true);
}, 35000);

it('reports the event retention gap and paginates matches that finished at the same time', async () => {
  let url = await start();
  const red = await authenticate(url);
  const blue = await authenticate(url);
  const roomId = 'retained-events';
  const durationMinutes = 1100;
  await room(red, blue, roomId, { ...config, durationMinutes });
  time(durationMinutes * 60_000);
  expect((await readView(red, roomId)).phase).toBe('ended');
  const entry = (await listHistory(red)).entries[0];
  const archive = await historicalMatch(red, roomId, entry.matchId);
  expect(archive.view.events).toHaveLength(200);
  expect(archive.omittedEvents).toBeGreaterThan(0);
  expect(archive.view.events[0].id).toBe(archive.omittedEvents + 1);
  await kill();

  // Populate equal-date archives directly to exercise tie-breaking without 20 simulated rounds.
  const db = new DatabaseSync(database);
  const original = db.prepare('SELECT snapshot FROM match_archives WHERE match_id = ?').get(entry.matchId);
  const insert = db.prepare('INSERT INTO match_archives VALUES (?, ?, ?, ?, ?)');
  const member = db.prepare('INSERT INTO archive_members VALUES (?, ?, ?)');
  for (let index = 0; index < 20; index++) {
    const matchId = randomUUID();
    const json = JSON.stringify({ ...JSON.parse(String(original?.snapshot)), matchId });
    insert.run(matchId, roomId, entry.completedAt, json, digest(JSON.stringify([matchId, roomId, json])));
    for (const player of [red, blue]) member.run(matchId, player.playerId, entry.completedAt);
  }
  db.close();
  url = await start();
  const player = { ...red, socket: await connected(url) };
  const first = await listHistory(player, roomId);
  expect(first.entries).toHaveLength(20);
  expect(first.nextCursor).toBeDefined();
  const last = await listHistory(player, roomId, first.nextCursor);
  expect(last.entries).toHaveLength(1);
  expect(last.nextCursor).toBeUndefined();
  const ids = [...first.entries, ...last.entries].map(({ matchId }) => matchId);
  expect(new Set(ids).size).toBe(21);
  expect(ids).toEqual([...ids].sort().reverse());
}, 25000);

it('migrates retained Alpha 0.4A and 0.4B rooms and detects archive corruption', async () => {
  let url = await start();
  const a = await authenticate(url);
  const b = await authenticate(url);
  const c = await authenticate(url);
  const d = await authenticate(url);
  await room(a, b, 'alpha-a');
  await room(c, d, 'alpha-b');
  const note = { kind: 'note', requestId: 'c'.repeat(32), text: 'Retained Alpha B note' };
  await call(d.socket, 'simulation-action', { ...request(d, 'alpha-b'), action: note }, 'simulation-reply');
  time(60_000);
  expect((await readView(a, 'alpha-a')).phase).toBe('ended');
  const before = await readView(d, 'alpha-b');
  await kill();

  const db = new DatabaseSync(database);
  db.exec(`
    DROP TABLE archive_members; DROP TABLE match_archives; DROP INDEX session_recovery_hash;
    ALTER TABLE sessions DROP COLUMN recovery_hash; PRAGMA user_version = 1;
  `);
  for (const { room_id: id, owner_id: owner, snapshot } of db.prepare('SELECT * FROM rooms').all()) {
    const state = JSON.parse(String(snapshot));
    state.version = 1;
    delete state.round;
    const network = state.simulation.network;
    delete network.packageVersion;
    delete network.routingVersion;
    network.records = network.records.filter(([name]: [string, string]) => name !== 'security.siege.test');
    network.services = network.services.filter(({ id }: { id: string }) => id !== 'dns-01/package-repository');
    for (const host of network.hosts) {
      delete host.packages;
      delete host.routes;
      host.interfaces = host.interfaces.map(({ name, address, segment }: { name: string; address: string; segment: string }) =>
        ({ name, address, segment }));
    }
    if (id === 'alpha-a') {
      state.simulation.version = 1;
      delete state.simulation.competition;
    }
    const json = JSON.stringify(state);
    db.prepare('UPDATE rooms SET snapshot = ?, checksum = ? WHERE room_id = ?')
      .run(json, digest(JSON.stringify([id, owner, json])), id);
  }
  db.close();
  url = await start();
  const oldA = { ...a, socket: await connected(url) };
  const oldB = { ...d, socket: await connected(url) };
  const legacy = (await listHistory(oldA)).entries[0];
  const updated = (await listHistory(oldB)).entries[0];
  expect(await historicalMatch(oldA, 'alpha-a', legacy.matchId)).toMatchObject({
    scoringVersion: 'legacy-v1', rosterSource: 'legacy-room', view: { score: { red: 0, blue: 60 } },
  });
  expect(await historicalMatch(oldB, 'alpha-b', updated.matchId)).toMatchObject({
    scoringVersion: 'competition-v2', rosterSource: 'legacy-room',
    view: { score: before.score, teamNotes: before.teamNotes, events: before.events, scoreHistory: before.scoreHistory },
  });
  await kill();
  const migrated = new DatabaseSync(database);
  expect(migrated.prepare('PRAGMA user_version').get()?.user_version).toBe(3);
  migrated.prepare("UPDATE match_archives SET snapshot = '{}' WHERE match_id = ?").run(legacy.matchId);
  migrated.close();
  expect(await launch().ended).toMatchObject({ code: 1, stdout: '',
    errors: expect.stringContaining(`Invalid match archive ${legacy.matchId}: checksum mismatch`) });
}, 25000);

it('rolls back a killed archive transaction and completes exactly once on restart', async () => {
  const marker = path.join(directory, 'archive-interrupted');
  let url = await start({ TEST_CRASH_ARCHIVE: marker });
  const red = await authenticate(url);
  const blue = await authenticate(url);
  const roomId = 'interrupted';
  await room(red, blue, roomId);
  const snapshot = await call<RoomSnapshot>(red.socket, 'get-room-info', request(red, roomId), 'room-snapshot');
  const published: string[] = [];
  red.socket.on('room-snapshot', ({ phase }) => published.push(phase));
  time(60_000);
  red.socket.emit('get-room-info', request(red, roomId));
  await running!.ended;
  expect(readFileSync(marker, 'utf8')).toBe('before archive commit');
  expect(published).not.toContain('ended');
  await kill();
  const db = new DatabaseSync(database);
  expect(db.prepare('SELECT COUNT(*) AS count FROM match_archives').get()?.count).toBe(0);
  expect(db.prepare('SELECT COUNT(*) AS count FROM archive_members').get()?.count).toBe(0);
  db.close();
  url = await start();
  const recovered = await restore(url, red, 'red');
  expect(recovered.snapshot).toMatchObject({ phase: 'ended', matchId: snapshot.matchId });
  const first = await listHistory(recovered.player);
  expect(first.entries).toEqual([expect.objectContaining({ matchId: snapshot.matchId, score: { red: 0, blue: 60 } })]);
  await kill();
  url = await start();
  expect(await listHistory({ ...red, socket: await connected(url) })).toEqual(first);
}, 25000);

it('recovers the original private E-commerce identity and its archived tasks after restart', async () => {
  const invitation = randomBytes(32).toString('hex');
  const teammateInvite = randomBytes(32).toString('hex');
  const roomId = 'recovery-room';
  const file = path.join(directory, 'recovery-invites.json');
  writeFileSync(file, JSON.stringify([invitation, teammateInvite].map((token) => ({
    hash: digest(token), expiresAt: new Date(epoch + 1000).toISOString(), roomId, host: token === invitation,
  }))));
  const settings = { SIEGE_MODE: 'private', SIEGE_INVITES_FILE: file, SIEGE_PRIVATE_ORIGIN: origin };
  let url = await start(settings);
  const original = await authenticate(url, invitation);
  const teammate = await authenticate(url, teammateInvite);
  const { matchId: liveId } = await room(original, teammate, roomId, { ...config, scenario: 'e-commerce' });
  const redTask = teamAction({ kind: 'task', title: 'Review exercise coordination', description: '', status: 'In progress',
    priority: 'Normal', assignee: original.playerId });
  const blueTask = teamAction({ kind: 'task', title: 'Verify storefront health', description: '', status: 'Not started',
    priority: 'Normal', assignee: teammate.playerId });
  await saveOperation(original, roomId, liveId!, redTask);
  await saveOperation(teammate, roomId, liveId!, blueTask);
  writeFileSync(file + '.' + digest(teammateInvite) + '.revoked', '');
  await expect(saveOperation(teammate, roomId, liveId!, blueTask, 'error'))
    .resolves.toMatchObject({ message: 'Invalid or expired session' });
  time(65_000);
  expect((await readView(original, roomId)).phase).toBe('ended');
  const { matchId } = (await listHistory(original, roomId)).entries[0];
  const { recovery } = await call<{ recovery: string }>(original.socket, 'issue-recovery-code',
    { credential: original.credential }, 'recovery-code');
  await kill();
  time(86_400_000);
  const interruptedAt = path.join(directory, 'interrupted-recovery');
  url = await start({ ...settings, TEST_CRASH_RECOVERY: interruptedAt });
  await denied(url, { credential: original.credential });
  const nonce = randomBytes(32).toString('hex');
  const replacement = digest('Network Siege session recovery\0' + recovery + nonce);
  open(url, { recovery, nonce }).connect();
  await running!.ended;
  expect(readFileSync(interruptedAt, 'utf8')).toBe('after recovery commit');
  await kill();
  url = await start(settings);
  const socket = open(url, { recovery, nonce });
  const recovered = next<Credentials>(socket, 'identity-recovered');
  const grant = next(socket, 'private-access');
  socket.connect();
  await expect(recovered).resolves.toEqual({ playerId: original.playerId, credential: replacement });
  await expect(grant).resolves.toEqual({ roomId, host: true });
  await expect(call(socket, 'reconnectPlayer', { credential: replacement }, 'reconnect-success'))
    .resolves.toMatchObject({ roomId, playerId: original.playerId });
  await expect(call<HistoricalMatch>(socket, 'get-historical-match',
    { credential: replacement, roomId, matchId }, 'historical-match'))
    .resolves.toMatchObject({ summary: { matchId }, view: { role: 'red', teamOperations: { records: [
      expect.objectContaining({ id: redTask.requestId, assignee: original.playerId }),
    ] } } });
  await denied(url, { recovery, nonce: randomBytes(32).toString('hex') }, 'Recovery code was rejected');
  await denied(url, { credential: original.credential });
  const retry = open(url, { recovery, nonce });
  const retried = next<Credentials>(retry, 'identity-recovered');
  retry.connect();
  await expect(retried).resolves.toEqual({ playerId: original.playerId, credential: replacement });
  const second = await call<{ recovery: string }>(socket, 'issue-recovery-code',
    { credential: replacement }, 'recovery-code');
  writeFileSync(file + '.' + digest(invitation) + '.revoked', '');
  await denied(url, { recovery: second.recovery, nonce: randomBytes(32).toString('hex') }, 'Recovery code was rejected');
  await denied(url, { recovery, nonce }, 'Recovery code was rejected');
  await kill();
  expect(runArchiveMaintenance(['prune', database, new Date(epoch + 86_400_000).toISOString()]))
    .toMatchObject({ candidates: [], deleted: 0 });
}, 25_000); // Three backend launches, including recovery interrupted after commit.

it('lets only the lobby owner release expired seats without revoking the guest identity', async () => {
  const url = await start();
  const roomId = 'seat-management';
  const guest = await authenticate(url);
  const { recovery } = await call<{ recovery: string }>(guest.socket, 'issue-recovery-code',
    { credential: guest.credential }, 'recovery-code');
  time(1000);
  const owner = await authenticate(url);
  const ownerRequest = request(owner, roomId);
  const release = { ...ownerRequest, targetId: guest.playerId };
  await call(owner.socket, 'create-room', { ...ownerRequest, config }, 'room-created');
  await call(owner.socket, 'join-room', ownerRequest, 'room-snapshot');
  await call(guest.socket, 'join-room', request(guest, roomId), 'room-snapshot');
  await expect(call(guest.socket, 'release-inactive-seat', { ...release, credential: guest.credential }, 'error'))
    .resolves.toMatchObject({ message: 'Only the current lobby owner may release inactive seats' });
  const disconnected = next(owner.socket, 'room-snapshot');
  guest.socket.disconnect();
  await disconnected;
  await expect(call(owner.socket, 'release-inactive-seat', release, 'error'))
    .resolves.toMatchObject({ message: 'This seat is not eligible for release' });
  time(86_400_000);
  await expect(call<RoomSnapshot>(owner.socket, 'release-inactive-seat', release, 'room-snapshot'))
    .resolves.toMatchObject({ players: [{ id: owner.playerId }] });
  const socket = open(url, { recovery, nonce: randomBytes(32).toString('hex') });
  const identity = next<Credentials>(socket, 'identity-recovered');
  socket.connect();
  const restored = await identity;
  expect(restored.playerId).toBe(guest.playerId);
  await expect(call(socket, 'reconnectPlayer', { credential: restored.credential }, 'error'))
    .resolves.toMatchObject({ message: 'Player was not found in any active match' });
  await expect(call<RoomSnapshot>(socket, 'join-room', { roomId, credential: restored.credential }, 'room-snapshot'))
    .resolves.toMatchObject({ players: [{ id: owner.playerId }, { id: guest.playerId }] });
});

it('persists private host succession and denies temporary-disconnect and ordinary-player claims', async () => {
  const roomId = 'private-standby';
  const file = path.join(directory, 'standby-invites.json');
  const tokens = Array.from({ length: 3 }, () => randomBytes(32).toString('hex'));
  writeFileSync(file, JSON.stringify(tokens.map((token, index) => ({
    hash: digest(token), expiresAt: new Date(epoch + 60_000).toISOString(), roomId, host: index !== 2,
  }))));
  const settings = { SIEGE_MODE: 'private', SIEGE_INVITES_FILE: file, SIEGE_PRIVATE_ORIGIN: origin };
  let url = await start(settings);
  const original = await authenticate(url, tokens[0]);
  const replacement = await authenticate(url, tokens[1]);
  const member = await authenticate(url, tokens[2]);
  await call(original.socket, 'create-room', { ...request(original, roomId), config: { ...config, maxSpectators: 1 } }, 'room-created');
  for (const player of [original, replacement, member]) {
    await call(player.socket, 'join-room', request(player, roomId), 'room-snapshot');
  }
  const disconnected = next<RoomSnapshot>(replacement.socket, 'room-snapshot');
  original.socket.disconnect();
  expect((await disconnected).ownerAuthorization).toBeUndefined();
  const rejection = { message: 'Host recovery requires an approved standby host and an expired or revoked owner' };
  await expect(call(replacement.socket, 'recover-private-host', request(replacement, roomId), 'error'))
    .resolves.toEqual(rejection);
  writeFileSync(file + '.' + digest(tokens[0]) + '.revoked', '');
  await expect(call(member.socket, 'recover-private-host', request(member, roomId), 'error')).resolves.toEqual(rejection);
  await expect(call<RoomSnapshot>(replacement.socket, 'recover-private-host', request(replacement, roomId), 'room-snapshot'))
    .resolves.toMatchObject({ ownerPlayerId: replacement.playerId,
      players: [{ id: original.playerId, seatAuthorization: 'revoked' }, { id: replacement.playerId }, { id: member.playerId }] });
  await kill();
  url = await start(settings);
  const socket = await connected(url, { credential: replacement.credential });
  const snapshot = next<RoomSnapshot>(socket, 'room-snapshot');
  await call(socket, 'reconnectPlayer', { credential: replacement.credential }, 'reconnect-success');
  await expect(snapshot).resolves.toMatchObject({ ownerPlayerId: replacement.playerId });
});

it('restores revocation, preserves rotated identity, and rejects expiration at the original deadline', async () => {
  let url = await start();
  const revoked = await authenticate(url);
  const rotated = await authenticate(url);
  const expired = await authenticate(url);
  await kill();
  const db = new Persistence(database, '["development",null,null]');
  let replacement: Credentials;
  const date = jest.spyOn(Date, 'now').mockReturnValue(epoch + 100);
  try {
    const sessions = new SessionManager(undefined, db);
    sessions.revokeSession(revoked.credential);
    replacement = sessions.rotateSession(rotated.credential);
  } finally {
    date.mockRestore();
    db.close();
  }
  url = await start();
  const socket = await connected(url);
  for (const { credential } of [revoked, rotated]) {
    await expect(call(socket, 'reconnectPlayer', { credential }, 'error'))
      .resolves.toMatchObject({ message: 'Invalid or revoked session' });
  }
  expect(replacement.playerId).toBe(rotated.playerId);
  await expect(call(socket, 'reconnectPlayer', replacement, 'error'))
    .resolves.toMatchObject({ message: 'Player was not found in any active match' });
  await kill();
  time(24 * 60 * 60 * 1000);
  url = await start();
  const afterExpiry = await connected(url);
  for (const identity of [expired, replacement]) {
    await expect(call(afterExpiry, 'reconnectPlayer', { credential: identity.credential }, 'error'))
      .resolves.toMatchObject({ message: 'Invalid or revoked session' });
  }
}, 25000);

async function denied(url: string, auth: object, message = 'An approved invitation is required') {
  const socket = open(url, auth);
  const rejected = next<Error>(socket, 'connect_error');
  socket.connect();
  await expect(rejected).resolves.toMatchObject({ message });
}

it('limits invitation and recovery admission separately while preserving reconnection and a recovery retry', async () => {
  const file = path.join(directory, 'limited-invites.json');
  const invitation = randomBytes(32).toString('hex');
  const nonce = randomBytes(32).toString('hex');
  writeFileSync(file, JSON.stringify([{ hash: digest(invitation), expiresAt: new Date(epoch + 1000).toISOString(),
    roomId: 'limited-room', host: true }]));
  const url = await start({ SIEGE_MODE: 'private', SIEGE_INVITES_FILE: file, SIEGE_PRIVATE_ORIGIN: origin,
    SIEGE_LIMIT_INVITATION: '2,1', SIEGE_LIMIT_RECOVERY: '3,1' });
  await denied(url, { invitation: 'invalid' });
  const original = await authenticate(url, invitation);
  const { recovery } = await call<{ recovery: string }>(original.socket, 'issue-recovery-code',
    { credential: original.credential }, 'recovery-code');

  async function limited(auth: object) {
    const socket = open(url, auth);
    const failure = next(socket, 'connect_error');
    socket.connect();
    await expect(failure).resolves.toMatchObject({
      data: { code: 'rate_limited', retryAfter: expect.any(Number) },
    });
  }
  await limited({ invitation: 'invalid' });
  await denied(url, { recovery: 'invalid', nonce }, 'Recovery code was rejected');
  let replacement: Credentials | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    const socket = open(url, { recovery, nonce });
    const received = next<Credentials>(socket, 'identity-recovered');
    socket.connect();
    const identity = await received;
    expect(identity.playerId).toBe(original.playerId);
    if (replacement) expect(identity).toEqual(replacement);
    replacement = identity;
  }
  await limited({ recovery: 'invalid', nonce });
  const reattached = await connected(url, { credential: replacement!.credential });
  expect(reattached.connected).toBe(true);
}, 20000);

it('rolls back an interrupted redemption, honors legacy markers, and latches private session revocation', async () => {
  const file = path.join(directory, 'invites.json');
  const tokens = Array.from({ length: 6 }, () => randomBytes(32).toString('hex'));
  const [interrupted, hostInvite, playerInvite, outsideInvite, legacy, expired] = tokens;
  writeFileSync(file, JSON.stringify(tokens.map((token) => ({
    hash: digest(token), expiresAt: new Date(epoch + (token === expired ? -1 : 1000)).toISOString(),
    roomId: token === outsideInvite ? 'outside' : 'private-room', host: token === hostInvite,
  }))));
  writeFileSync(file + '.' + digest(legacy) + '.used', '');
  const env = { SIEGE_MODE: 'private', SIEGE_INVITES_FILE: file, SIEGE_PRIVATE_ORIGIN: origin };
  const crashed = path.join(directory, 'crashed-before-commit');
  let url = await start({ ...env, TEST_CRASH_REDEMPTION: crashed });
  open(url, { invitation: interrupted }).connect();
  const exit = await running!.ended;
  expect(exit.code === 0 || exit.signal === 'SIGTERM').toBe(false);
  expect(readFileSync(crashed, 'utf8')).toBe('before commit');
  await kill();
  expect(existsSync(file + '.' + digest(interrupted) + '.used')).toBe(true);
  url = await start(env);
  await denied(url, { invitation: interrupted });
  await kill();
  const db = new DatabaseSync(database);
  expect(db.prepare('SELECT count(*) AS count FROM sessions').get()?.count).toBe(0);
  expect(db.prepare('SELECT count(*) AS count FROM invite_grants').get()?.count).toBe(0);
  db.close();

  url = await start(env);
  await denied(url, { invitation: legacy });
  await denied(url, { invitation: expired });
  const host = await authenticate(url, hostInvite);
  const player = await authenticate(url, playerInvite);
  const outside = await authenticate(url, outsideInvite);
  await room(host, player, 'private-room', { ...config, scenario: 'e-commerce' });
  time(60_000);
  expect((await readView(host, 'private-room')).phase).toBe('ended');
  const privateMatch = (await listHistory(player, 'private-room')).entries[0];
  expect(privateMatch.roomId).toBe('private-room');
  expect((await listHistory(outside, 'outside')).entries).toEqual([]);
  await expect(call(outside.socket, 'get-historical-match',
    { ...request(outside, 'private-room'), matchId: privateMatch.matchId }, 'error'))
    .resolves.toMatchObject({ message: 'Access denied for this room or session' });
  const interruptedRead = next<{ message: string }>(player.socket, 'error');
  writeFileSync(file + '.' + digest(playerInvite) + '.revoked', '');
  player.socket.emit('get-historical-match', { ...request(player, 'private-room'), matchId: privateMatch.matchId });
  expect(await interruptedRead).toMatchObject({ message: 'Invalid or expired session' });
  await kill();
  expect(readFileSync(database).includes(Buffer.from(host.credential))).toBe(false);
  expect(readFileSync(database).includes(Buffer.from(hostInvite))).toBe(false);
  // A committed consumption remains single-use even if its marker is missing.
  unlinkSync(file + '.' + digest(hostInvite) + '.used');
  const revocation = file + '.' + digest(playerInvite) + '.revoked';
  writeFileSync(revocation, '');
  time(1001);
  url = await start(env);
  await denied(url, { credential: player.credential });
  const restored = await restore(url, host, 'red');
  expect((await historicalMatch(restored.player, 'private-room', privateMatch.matchId)).summary).toEqual(privateMatch);
  expect(restored.snapshot.players.find(({ id }) => id === player.playerId)?.connected).toBe(false);
  const scoped = await connected(url, { credential: outside.credential });
  await expect(call(scoped, 'join-room', { roomId: 'private-room', credential: outside.credential }, 'error'))
    .resolves.toMatchObject({ message: 'Access denied for this room or session' });
  await kill();
  unlinkSync(revocation);
  time(0);
  url = await start(env);
  await denied(url, { credential: player.credential });
  await denied(url, { invitation: hostInvite });
}, 30000);

it('restores a private backup without undoing newer invitation markers', async () => {
  const roomId = 'private-backup';
  const file = path.join(directory, 'private-invites.json');
  const invitations = Array.from({ length: 6 }, () => randomBytes(32).toString('hex'));
  const [hostInvite, playerInvite, laterInvite, revokedInvite, nonparticipantInvite, otherRoomInvite] = invitations;
  writeFileSync(file, JSON.stringify(invitations.map((value) => ({
    hash: digest(value), roomId: value === otherRoomInvite ? 'other-backup-room' : roomId,
    expiresAt: new Date(epoch + 3600_000).toISOString(), host: value === hostInvite,
  }))));
  const env = { SIEGE_MODE: 'private', SIEGE_INVITES_FILE: file, SIEGE_PRIVATE_ORIGIN: origin };
  let url = await start(env);
  const host = await authenticate(url, hostInvite);
  const player = await authenticate(url, playerInvite);
  const { recovery } = await call<{ recovery: string }>(player.socket, 'issue-recovery-code',
    { credential: player.credential }, 'recovery-code');
  await room(host, player, roomId);
  time(65_000);
  expect((await readView(host, roomId)).phase).toBe('ended');
  const [summary] = (await listHistory(host, roomId)).entries;
  running!.child.send('shutdown');
  expect(await running!.ended).toMatchObject({ code: 0 });
  await kill();

  const backupDir = path.join(directory, 'private-backup');
  const backup = path.join(backupDir, 'network-siege.sqlite');
  expect(runArchiveMaintenance(['backup', database, backupDir])).toMatchObject({ verifiedBackup: backup });
  expect(runArchiveMaintenance(['verify', backup])).toMatchObject({ archives: 1 });

  url = await start(env);
  await authenticate(url, laterInvite);
  const nonce = randomBytes(32).toString('hex');
  const recoveryConnection = open(url, { recovery, nonce });
  const identity = next<Credentials>(recoveryConnection, 'identity-recovered');
  recoveryConnection.connect();
  const replacement = await identity;
  expect(replacement.playerId).toBe(player.playerId);
  await denied(url, { credential: player.credential });
  await denied(url, { recovery, nonce: randomBytes(32).toString('hex') }, 'Recovery code was rejected');
  // Preserve the deployed marker for the retired grant when rolling back its SQLite state.
  for (const invitation of [playerInvite, revokedInvite]) {
    writeFileSync(`${file}.${digest(invitation)}.revoked`, '');
  }
  await kill();

  const restoredDatabase = path.join(directory, 'restored.sqlite');
  writeFileSync(restoredDatabase, readFileSync(backup), { flag: 'wx' });
  url = await start({ ...env, SIEGE_DB_PATH: restoredDatabase, SIEGE_LIMIT_ARCHIVE: '2,1' });
  await denied(url, { credential: player.credential });
  await denied(url, { credential: replacement.credential });
  await denied(url, { recovery, nonce }, 'Recovery code was rejected');
  await denied(url, { recovery, nonce: randomBytes(32).toString('hex') }, 'Recovery code was rejected');
  await denied(url, { invitation: laterInvite });
  await denied(url, { invitation: revokedInvite });
  await denied(url, { invitation: hostInvite });
  const outsider = await authenticate(url, otherRoomInvite);
  await expect(call(outsider.socket, 'get-historical-match', { ...request(outsider, roomId), matchId: summary.matchId }, 'error'))
    .resolves.toEqual({ message: 'Access denied for this room or session' });
  const nonparticipant = await authenticate(url, nonparticipantInvite);
  await expect(listHistory(nonparticipant, roomId)).resolves.toEqual({ entries: [] });
  await expect(call(nonparticipant.socket, 'get-historical-match', { ...request(nonparticipant, roomId), matchId: summary.matchId }, 'error'))
    .resolves.toEqual({ message: 'Historical match is unavailable' });
  await expect(call(nonparticipant.socket, 'list-match-history', request(nonparticipant, roomId), 'error'))
    .resolves.toMatchObject({ code: 'rate_limited', retryAfter: expect.any(Number) });
  const restored = await restore(url, host, 'red');
  expect((await historicalMatch(restored.player, roomId, summary.matchId)).summary).toEqual(summary);
}, 30000);

it('does not acknowledge a failed room write and restarts from the last committed state', async () => {
  let url = await start();
  const player = await authenticate(url);
  const acknowledged = jest.fn();
  player.socket.on('room-created', acknowledged);
  writeFileSync(failWrite, '');
  player.socket.emit('create-room', { ...request(player, 'failed'), config });
  const failed = await running!.ended;
  expect(failed).toMatchObject({ code: 1, errors: expect.stringContaining("operation: 'database-write'") });
  expect(failed.errors).not.toContain('Test disk write failed');
  expect(acknowledged).not.toHaveBeenCalled();
  await kill();
  unlinkSync(failWrite);
  url = await start();
  const socket = await connected(url);
  await expect(call(socket, 'create-room', { ...request(player, 'failed'), config }, 'room-created'))
    .resolves.toEqual({ roomId: 'failed' });
}, 20000);

it('blocks concurrent database opens and releases the database during graceful shutdown', async () => {
  const url = await start();
  const owner = await authenticate(url);
  const created = request(owner, 'graceful');
  await call(owner.socket, 'create-room', { ...created, config }, 'room-created');
  expect(await launch().ended).toMatchObject({ code: 1, errors: expect.stringContaining('database is locked'), stdout: '' });
  running!.child.send('shutdown');
  expect(await running!.ended).toMatchObject({ code: 0 });
  await kill();
  const restarted = await start();
  const socket = await connected(restarted);
  await expect(call(socket, 'join-room', created, 'room-snapshot'))
    .resolves.toMatchObject({ ownerPlayerId: owner.playerId, phase: 'lobby' });
}, 15000);

it('fails startup for an incompatible schema, corruption, incomplete snapshots, or an unavailable path', async () => {
  const url = await start();
  const player = await authenticate(url);
  await call(player.socket, 'create-room', { ...request(player, 'damaged'), config }, 'room-created');
  await kill();
  const change = (sql: string) => {
    const db = new DatabaseSync(database);
    db.exec(sql);
    db.close();
  };
  const expectFailure = async (message: string, overrides?: NodeJS.ProcessEnv) => {
    const result = await launch(overrides).ended;
    expect(result).toMatchObject({ code: 1, errors: expect.stringContaining(message), stdout: '' });
  };
  change('PRAGMA user_version = 999');
  await expectFailure('Incompatible database schema');
  change('PRAGMA user_version = 3');
  await expectFailure('Database deployment settings differ', { SIEGE_MODE: 'lan' });
  await expectFailure('Cannot open Network Siege database', { SIEGE_DB_PATH: path.join(database, 'unavailable.sqlite') });
  const garbage = path.join(directory, 'garbage.sqlite');
  writeFileSync(garbage, 'this file is not SQLite');
  await expectFailure('file is not a database', { SIEGE_DB_PATH: garbage });
  change("UPDATE rooms SET snapshot = '{}'");
  await expectFailure('checksum mismatch');
  const db = new DatabaseSync(database);
  db.prepare('UPDATE rooms SET checksum = ?').run(digest(JSON.stringify(['damaged', player.playerId, '{}'])));
  db.close();
  await expectFailure('Cannot restore room "damaged"');
}, 40000);

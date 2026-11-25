import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { Socket } from '../../frontend/node_modules/socket.io-client';
import type { MatchConfig, Role, RoomSnapshot, SimulationReply, SimulationSnapshot } from '../../shared';
import { Persistence } from './persistence';
import { SessionManager } from './sessionManager';

const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');
const { io }: typeof import('../../frontend/node_modules/socket.io-client') = require('../../frontend/node_modules/socket.io-client');
const config: MatchConfig = { maxRedPlayers: 1, maxBluePlayers: 1, maxSpectators: 0, difficulty: 'beginner',
  durationMinutes: 1, preparationSeconds: 5, seed: 'durable-exercise', ruleset: 'operational' };
const origin = 'https://exercise.example.ts.net';
const epoch = 1_800_000_000_000;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
type Credentials = { credential: string; playerId: string };
type Player = Credentials & { socket: Socket };
const clients = new Set<Socket>();
let directory: string;
let database: string;
let clock: string;
let preload: string;
let failWrite: string;
let running: ReturnType<typeof launch> | undefined;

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
      return result;
    };
  `);
});

afterEach(async () => {
  await kill();
  rmSync(directory, { recursive: true, force: true });
});

function time(elapsed: number) {
  writeFileSync(clock, String(epoch + elapsed));
}

function launch(overrides: NodeJS.ProcessEnv = {}) {
  const child = spawn(process.execPath, [
    '-r', preload, '-r', require.resolve('ts-node/register/transpile-only'), path.join(__dirname, 'index.ts'),
  ], {
    env: { ...process.env, SIEGE_HOST: '127.0.0.1', SIEGE_MODE: 'development',
      SIEGE_INVITES_FILE: undefined, SIEGE_PRIVATE_ORIGIN: undefined, PORT: '0', SIEGE_DB_PATH: database,
      TEST_CLOCK: clock, TEST_FAIL_WRITE: failWrite, TEST_CRASH_REDEMPTION: undefined, ...overrides },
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

function next<T>(socket: Socket, event: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, finish);
      reject(new Error('Timed out waiting for ' + event));
    }, 5000);
    function finish(value: T) {
      clearTimeout(timer);
      resolve(value);
    }
    socket.once(event, finish);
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

function call<T>(socket: Socket, event: string, payload: object, reply: string): Promise<T> {
  const result = next<T>(socket, reply);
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

async function room(red: Player, blue: Player, roomId: string, settings = config, additionalBlue?: Player) {
  await call(red.socket, 'create-room', { ...request(red, roomId), config: settings }, 'room-created');
  const roster: [Player, Role, string][] = [[red, 'red', 'Red Operator'], [blue, 'blue', 'Blue Operator']];
  if (additionalBlue) roster.push([additionalBlue, 'blue', 'Blue Teammate']);
  for (const [player, role, playerName] of roster) {
    const payload = request(player, roomId);
    await call(player.socket, 'join-room', { ...payload, playerName }, 'room-snapshot');
    await call(player.socket, 'set-player-role', { ...payload, playerId: player.playerId, role }, 'room-snapshot');
    await call(player.socket, 'set-ready', { ...payload, playerId: player.playerId, isReady: true }, 'room-snapshot');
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

async function denied(url: string, auth: object) {
  const socket = open(url, auth);
  const rejected = next<Error>(socket, 'connect_error');
  socket.connect();
  await expect(rejected).resolves.toMatchObject({ message: 'An approved invitation is required' });
}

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
  await room(host, player, 'private-room');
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

it('does not acknowledge a failed room write and restarts from the last committed state', async () => {
  let url = await start();
  const player = await authenticate(url);
  const acknowledged = jest.fn();
  player.socket.on('room-created', acknowledged);
  writeFileSync(failWrite, '');
  player.socket.emit('create-room', { ...request(player, 'failed'), config });
  const failed = await running!.ended;
  expect(failed).toMatchObject({ code: 1, errors: expect.stringContaining('Test disk write failed') });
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
  change('PRAGMA user_version = 1');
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

import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { Socket } from '../../frontend/node_modules/socket.io-client';

const connect: typeof import('../../frontend/node_modules/socket.io-client').io =
  require('../../frontend/node_modules/socket.io-client');
const clients: Socket[] = [];
const origin = 'https://exercise.example.ts.net';
const directory = mkdtempSync(path.join(tmpdir(), 'network-siege-test-'));
const file = path.join(directory, 'testers.json');
const tokens = Array.from({ length: 7 }, () => randomBytes(32).toString('hex'));
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const config = { maxRedPlayers: 1, maxBluePlayers: 1, maxSpectators: 0,
  difficulty: 'hard', durationMinutes: 1, preparationSeconds: 5, ruleset: 'operational', seed: 'test' };
let backend: typeof import('./index');
let url: string;

function next(socket: Socket, event: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, finish);
      reject(new Error(`Timed out waiting for ${event}`));
    }, 2500);
    function finish(value: unknown) {
      clearTimeout(timer);
      resolve(value);
    }
    socket.once(event, finish);
  });
}

function open(auth: object = {}, requestOrigin: string | null = origin) {
  const socket = connect(url, { auth, extraHeaders: requestOrigin ? { Origin: requestOrigin } : undefined,
    transports: ['websocket'], reconnection: false, autoConnect: false, forceNew: true });
  clients.push(socket);
  return socket;
}

async function denied(auth: object, message: string, requestOrigin?: string | null) {
  const socket = open(auth, requestOrigin);
  const failure = next(socket, 'connect_error');
  socket.connect();
  const error = await failure;
  if (error.message === 'websocket error') throw error.description?.error ?? error;
  expect(error).toMatchObject({ message });
}

async function redeem(invitation: string, requestOrigin?: string | null) {
  const socket = open({ invitation }, requestOrigin);
  const connected = next(socket, 'connect');
  const grant = next(socket, 'private-access');
  socket.connect();
  const [, scope] = await Promise.all([connected, grant]);
  const session = next(socket, 'session-created');
  socket.emit('create-session');
  return { socket, ...(await session) as { playerId: string; credential: string }, grant: scope };
}

function call(socket: Socket, event: string, data: object, reply: string) {
  const result = next(socket, reply);
  socket.emit(event, data);
  return result;
}

function privateEnv(overrides: Record<string, string | undefined>) {
  return { ...process.env, SIEGE_MODE: 'private', SIEGE_INVITES_FILE: file,
    SIEGE_PRIVATE_ORIGIN: origin, SIEGE_HOST: '127.0.0.1', ...overrides };
}

function loadBackend(overrides: Record<string, string | undefined> = {}) {
  const previous = process.env;
  process.env = privateEnv(overrides);
  try {
    let instance!: typeof import('./index');
    jest.isolateModules(() => { instance = require('./index'); });
    return instance;
  } finally {
    process.env = previous;
  }
}

function launchPrivateProcess(inviteFile: string | undefined, privateOrigin: string | undefined) {
  return spawn(process.execPath, [
    '-r', require.resolve('ts-node/register/transpile-only'), path.join(__dirname, 'index.ts')
  ], {
    env: privateEnv({ PORT: '0', SIEGE_INVITES_FILE: inviteFile, SIEGE_PRIVATE_ORIGIN: privateOrigin,
      SIEGE_DB_PATH: path.join(directory, 'private-process.sqlite') }),
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 10000
  });
}

async function withPrivateProcess(inviteFile: string, verify: () => Promise<void>) {
  const child = launchPrivateProcess(inviteFile, origin);
  const closed = once(child, 'close');
  let errors = '';
  child.stderr.on('data', (chunk) => { errors += chunk; });
  const output = createInterface({ input: child.stdout });
  const clientStart = clients.length;
  try {
    const [line] = await Promise.race([
      once(output, 'line'),
      closed.then(() => { throw new Error('Private backend exited before listening: ' + errors); })
    ]);
    const address = /^Network Siege backend server running at (http:\/\/127\.0\.0\.1:\d+)$/.exec(line);
    if (!address) throw new Error('Unexpected backend startup output');
    url = address[1];
    await verify();
  } finally {
    for (const socket of clients.splice(clientStart)) socket.disconnect();
    output.close();
    child.kill();
    await closed;
  }
}

function manifestEntry(value: string, roomId: string, host: boolean, expired = false) {
  return { hash: digest(value), roomId, host,
    expiresAt: new Date(Date.now() + (expired ? -60_000 : 60_000)).toISOString() };
}

beforeAll(async () => {
  writeFileSync(file, JSON.stringify([
    manifestEntry(tokens[0], 'reserved', true),
    manifestEntry(tokens[1], 'reserved', false),
    manifestEntry(tokens[2], 'other', false),
    manifestEntry(tokens[3], 'reserved', false, true),
    manifestEntry(tokens[4], 'sequential', true),
    manifestEntry(tokens[5], 'sequential', false),
    manifestEntry(tokens[6], 'bounded-requests', true)
  ]));
  writeFileSync(file + '.invalid', '{}');
  backend = loadBackend();
  backend.server.listen(0, '127.0.0.1');
  await once(backend.server, 'listening');
  url = 'http://127.0.0.1:' + (backend.server.address() as AddressInfo).port;
});

afterAll(async () => {
  for (const socket of clients) socket.disconnect();
  if (backend) await backend.io.close();
  for (const name of readdirSync(directory)) unlinkSync(path.join(directory, name));
  rmdirSync(directory);
});

it.each([
  ['both settings missing', { SIEGE_INVITES_FILE: undefined, SIEGE_PRIVATE_ORIGIN: undefined }, /requires an invite file and HTTPS origin/],
  ['manifest missing', { SIEGE_INVITES_FILE: undefined }, /requires an invite file and HTTPS origin/],
  ['origin missing', { SIEGE_PRIVATE_ORIGIN: undefined }, /requires an invite file and HTTPS origin/],
  ['origin invalid', { SIEGE_PRIVATE_ORIGIN: 'http://exercise.example.ts.net' }, /requires an HTTPS origin/],
  ['manifest unreadable', { SIEGE_INVITES_FILE: file + '.missing' }, /ENOENT/],
  ['manifest invalid', { SIEGE_INVITES_FILE: file + '.invalid' }, /expected array/i],
  ['nonloopback private binding', { SIEGE_HOST: '0.0.0.0' }, /requires 127.0.0.1/],
  ['invalid mode', { SIEGE_MODE: 'privte' }, /SIEGE_MODE/],
  ['private settings without mode', { SIEGE_MODE: undefined }, /SIEGE_MODE/],
  ['nonloopback development binding', { SIEGE_MODE: 'development', SIEGE_HOST: '0.0.0.0',
    SIEGE_INVITES_FILE: undefined, SIEGE_PRIVATE_ORIGIN: undefined }, /loopback/]
] as const)('refuses startup with %s', (_case, overrides, error) => {
  expect(() => loadBackend(overrides)).toThrow(error);
});

it('exits before listening when private mode starts without either required setting', async () => {
  const child = launchPrivateProcess(undefined, undefined);
  let output = '';
  let errors = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { errors += chunk; });
  await expect(once(child, 'close')).resolves.toEqual([1, null]);
  expect(output).toBe('');
  expect(errors).toContain('Private access requires an invite file and HTTPS origin');
}, 12000);

it('requires expiring one-time invitations, binds packets to the authenticated socket and limits room access', async () => {
  const required = 'An approved invitation is required';
  await denied({}, required);
  await denied({}, required, null);
  await denied({ invitation: tokens[0] }, 'Access denied for this origin', 'https://unapproved.example');
  await denied({ invitation: tokens[3] }, required);
  const host = await redeem(tokens[0]);
  const participant = await redeem(tokens[1]);
  const outsider = await redeem(tokens[2]);
  await denied({ invitation: tokens[0] }, required);
  expect(host.grant).toEqual({ roomId: 'reserved', host: true });
  expect(participant.grant).toEqual({ roomId: 'reserved', host: false });
  await expect(call(participant.socket, 'create-room', { roomId: 'reserved', config, credential: participant.credential }, 'error'))
    .resolves.toMatchObject({ message: 'Room creation is unavailable for this invitation' });
  await expect(call(host.socket, 'create-room', { roomId: 'free-form', config, credential: host.credential }, 'error'))
    .resolves.toMatchObject({ message: 'Access denied for this room or session' });
  await expect(call(host.socket, 'create-room', { roomId: 'reserved', config, credential: host.credential }, 'room-created'))
    .resolves.toEqual({ roomId: 'reserved' });
  for (const event of ['join-room', 'joinRoom']) {
    await expect(call(outsider.socket, event, { roomId: 'reserved', credential: outsider.credential }, 'error'))
      .resolves.toMatchObject({ message: 'Access denied for this room or session' });
  }
  for (const event of ['get-room-info', 'start-match', 'leave-room', 'set-ready', 'set-player-role', 'simulation-action']) {
    await expect(call(outsider.socket, event, { roomId: 'reserved', credential: outsider.credential }, 'error'))
      .resolves.toMatchObject({ message: 'Access denied for this room or session' });
  }
  await expect(call(outsider.socket, 'get-room-info', { roomId: 'other', credential: host.credential }, 'error'))
    .resolves.toMatchObject({ message: 'Access denied for this room or session' });
  await expect(call(outsider.socket, 'reconnectPlayer', { credential: participant.credential }, 'error'))
    .resolves.toMatchObject({ message: 'Access denied for this room or session' });
  await expect(call(participant.socket, 'join-room', { roomId: 'reserved', credential: participant.credential }, 'room-snapshot'))
    .resolves.toMatchObject({ roomId: 'reserved' });
  const replacement = open({ credential: participant.credential });
  const connected = next(replacement, 'connect');
  replacement.connect();
  await connected;
  await expect(call(replacement, 'reconnectPlayer', { credential: participant.credential }, 'reconnect-success'))
    .resolves.toMatchObject({ roomId: 'reserved', playerId: participant.playerId });
  await expect(call(replacement, 'create-session', {}, 'error'))
    .resolves.toMatchObject({ message: 'Reconnect using your approved session' });
  writeFileSync(file + '.' + digest(tokens[1]) + '.revoked', '');
  await expect(call(replacement, 'get-room-info', { roomId: 'reserved', credential: participant.credential }, 'error'))
    .resolves.toMatchObject({ message: 'Invalid or expired session' });
  await denied({ credential: participant.credential }, required);
});

it('keeps authorized admission and reconnect available after a bounded set of invalid requests', async () => {
  for (let attempt = 0; attempt < 3; attempt++) {
    await denied({ invitation: 'invalid' }, 'An approved invitation is required');
    await denied({ recovery: 'invalid' }, 'Recovery code was rejected');
  }
  const host = await redeem(tokens[6]);
  const room = { roomId: 'bounded-requests', credential: host.credential };
  for (let attempt = 0; attempt < 3; attempt++) {
    await expect(call(host.socket, 'create-room', room, 'error'))
      .resolves.toEqual({ message: 'Invalid room creation payload' });
    await expect(call(host.socket, 'issue-recovery-code', { ...room, extra: true }, 'error'))
      .resolves.toEqual({ message: 'Invalid recovery code request' });
  }
  await expect(call(host.socket, 'create-room', { ...room, config }, 'room-created'))
    .resolves.toEqual({ roomId: room.roomId });
  await call(host.socket, 'join-room', room, 'room-snapshot');
  const returning = open({ credential: host.credential });
  const connected = next(returning, 'connect');
  returning.connect();
  await connected;
  await expect(call(returning, 'reconnectPlayer', { credential: host.credential }, 'reconnect-success'))
    .resolves.toMatchObject({ roomId: room.roomId });
});

it('allows a host to start three sequential matches and rejects duplicates until the last member leaves', async () => {
  const host = await redeem(tokens[4]);
  const tester = await redeem(tokens[5], null);
  const roomId = 'sequential';
  const request = { roomId, credential: host.credential };
  const testerRequest = { roomId, credential: tester.credential };
  for (let match = 0; match < 3; match++) {
    await expect(call(host.socket, 'create-room', { ...request, config }, 'room-created'))
      .resolves.toEqual({ roomId });
    await expect(call(host.socket, 'joinRoom', request, 'room-snapshot'))
      .resolves.toMatchObject({ roomId, phase: 'lobby' });
    const [, joined] = await Promise.all([
      next(host.socket, 'room-snapshot'),
      call(tester.socket, 'join-room', testerRequest, 'room-snapshot')
    ]);
    expect(joined).toMatchObject({ roomId, phase: 'lobby' });
    for (const [player, role] of [[host, 'red'], [tester, 'blue']] as const) {
      const target = { roomId, playerId: player.playerId, credential: player.credential };
      const other = player === host ? tester : host;
      await Promise.all([
        next(other.socket, 'room-snapshot'),
        call(player.socket, 'set-player-role', { ...target, role }, 'room-snapshot')
      ]);
      await Promise.all([
        next(other.socket, 'room-snapshot'),
        call(player.socket, 'set-ready', { ...target, isReady: true }, 'room-snapshot')
      ]);
    }
    await expect(call(host.socket, 'start-match', request, 'room-snapshot'))
      .resolves.toMatchObject({ roomId, phase: 'preparation' });
    await expect(call(host.socket, 'leave-room', request, 'room-left')).resolves.toEqual({ roomId });
    await expect(call(host.socket, 'create-room', { ...request, config }, 'error'))
      .resolves.toMatchObject({ message: 'Room sequential already exists' });
    await expect(call(tester.socket, 'leave-room', testerRequest, 'room-left')).resolves.toEqual({ roomId });
  }
});

it('restores host credentials and room scope, retains invitation markers, and accepts a replacement', async () => {
  const used = randomBytes(32).toString('hex');
  const revoked = randomBytes(32).toString('hex');
  const replacement = randomBytes(32).toString('hex');
  const restartFile = file + '.restart';
  const priorInvites = [manifestEntry(used, 'restart', true), manifestEntry(revoked, 'restart', false)];
  const required = 'An approved invitation is required';
  let previous!: Awaited<ReturnType<typeof redeem>>;
  writeFileSync(restartFile, JSON.stringify(priorInvites));
  await withPrivateProcess(restartFile, async () => {
    previous = await redeem(used);
    await expect(call(previous.socket, 'create-room', { roomId: 'restart', config, credential: previous.credential },
      'room-created')).resolves.toEqual({ roomId: 'restart' });
    writeFileSync(restartFile + '.' + digest(revoked) + '.revoked', '');
    await denied({ invitation: revoked }, required);
  });
  writeFileSync(restartFile, JSON.stringify([...priorInvites, manifestEntry(replacement, 'restart', true)]));
  await withPrivateProcess(restartFile, async () => {
    await denied({ invitation: used }, required);
    await denied({ invitation: revoked }, required);
    const restored = open({ credential: previous.credential });
    const connected = next(restored, 'connect');
    const grant = next(restored, 'private-access');
    restored.connect();
    await connected;
    await expect(grant).resolves.toEqual({ roomId: 'restart', host: true });
    const request = { roomId: 'restart', credential: previous.credential };
    await expect(call(restored, 'create-room', { ...request, config }, 'error'))
      .resolves.toMatchObject({ message: 'Room restart already exists' });
    await expect(call(restored, 'join-room', request, 'room-snapshot'))
      .resolves.toMatchObject({ ownerPlayerId: previous.playerId });
    await call(restored, 'leave-room', request, 'room-left');
    const host = await redeem(replacement);
    expect(host.playerId).not.toBe(previous.playerId);
    expect(host.grant).toEqual({ roomId: 'restart', host: true });
    await expect(call(host.socket, 'create-room', { roomId: 'restart', config, credential: host.credential },
      'room-created')).resolves.toEqual({ roomId: 'restart' });
    await denied({ invitation: replacement }, required);
  });
}, 25000);

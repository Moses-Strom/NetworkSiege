import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { io as connect, Socket as Client } from '../../frontend/node_modules/socket.io-client';
import { MatchManager, clearAllMatchRooms } from './matchManager';
import { RequestLimits, RateLimitError } from './requestSecurity';
import { SessionManager } from './sessionManager';

const config = { maxRedPlayers: 1, maxBluePlayers: 1, maxSpectators: 0,
  difficulty: 'beginner', durationMinutes: 1, preparationSeconds: 5, ruleset: 'operational', seed: 'limits' };
const limited = { code: 'rate_limited', retryAfter: expect.any(Number) };
const internal = { code: 'internal_error', message: 'Could not process request' };
const privateDetail = 'test internal path, SQLite parameter, recovery credential and private record';
const clients = new Set<Client>();
let backend: typeof import('./index');
let url: string;

function next<T>(client: Client, event: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.off(event, receive);
      reject(new Error(`Timed out waiting for ${event}`));
    }, 2500);
    function receive(value: T) {
      clearTimeout(timer);
      resolve(value);
    }
    client.once(event, receive);
  });
}

function client(auth: object = {}) {
  const socket = connect(url, { auth, autoConnect: false, reconnection: false, transports: ['websocket'] });
  clients.add(socket);
  return socket;
}

async function open(auth: object = {}) {
  const socket = client(auth);
  const connected = next(socket, 'connect');
  socket.connect();
  await connected;
  return socket;
}

function call<T>(socket: Client, event: string, input: object, reply: string) {
  const response = next<T>(socket, reply);
  socket.emit(event, input);
  return response;
}

function guest(socket: Client) {
  return call<{ playerId: string; credential: string }>(socket, 'create-session', {}, 'session-created');
}

beforeAll(async () => {
  const original = process.env;
  process.env = { ...original, SIEGE_MODE: 'development', SIEGE_HOST: '127.0.0.1',
    SIEGE_INVITES_FILE: undefined, SIEGE_PRIVATE_ORIGIN: undefined,
    SIEGE_LIMIT_HTTP: '2,1', SIEGE_LIMIT_GUEST: '2,1', SIEGE_LIMIT_ROOM: '1,1',
    SIEGE_LIMIT_AUTH: '1,1', SIEGE_LIMIT_ADMIN: '1,1', SIEGE_LIMIT_PACKETS: '20,1' };
  try { backend = require('./index'); }
  finally { process.env = original; }
  backend.server.listen(0, '127.0.0.1');
  await once(backend.server, 'listening');
  url = `http://127.0.0.1:${(backend.server.address() as AddressInfo).port}`;
});

afterEach(() => {
  jest.restoreAllMocks();
  for (const socket of clients) socket.disconnect();
  clients.clear();
  clearAllMatchRooms();
});

afterAll(async () => { await backend?.io.close(); });

it('refills operation budgets and bounds the number of tracked keys', () => {
  let elapsed = 0;
  const limits = new RequestLimits({ SIEGE_LIMIT_ROOM: '1,60' }, () => elapsed);
  for (let id = 0; id <= 4096; id++) limits.take('room', String(id));
  expect(() => limits.take('room', 'new-key')).toThrow(RateLimitError);
  expect(() => limits.take('room', '1')).toThrow(RateLimitError);
  limits.take('archive', '1');
  elapsed = 1000;
  expect(() => limits.take('room', '1')).not.toThrow();
  expect(() => new RequestLimits({ SIEGE_LIMIT_ROOM: '0,60' })).toThrow('SIEGE_LIMIT_ROOM');
});

it('bounds guest, room, admin and failed auth independently while a second player and reconnect succeed', async () => {
  const first = await open();
  const second = await open();
  const owner = await guest(first);
  const other = await guest(second);
  await expect(call(second, 'create-session', {}, 'error')).resolves.toMatchObject(limited);
  const input = { roomId: 'rc3-owner', credential: owner.credential };
  await call(first, 'create-room', { ...input, config }, 'room-created');
  await expect(call(first, 'create-room', { ...input, config, roomId: 'uncreated' }, 'error')).resolves.toMatchObject(limited);
  await call(second, 'create-room', { roomId: 'rc3-other', credential: other.credential, config }, 'room-created');
  await call(first, 'join-room', input, 'room-snapshot');
  await expect(call(first, 'start-match', input, 'error')).resolves.toEqual({ message: 'At least one red and one blue player are required' });
  await expect(call(first, 'start-match', input, 'error')).resolves.toMatchObject(limited);
  const bad = { ...input, credential: 'f'.repeat(64) };
  await expect(call(second, 'get-room-info', bad, 'error')).resolves.toEqual({ message: 'Invalid or expired session' });
  await expect(call(second, 'get-room-info', bad, 'error')).resolves.toMatchObject(limited);
  const reattached = await open({ credential: owner.credential });
  await expect(call(reattached, 'reconnectPlayer', input, 'reconnect-success')).resolves.toMatchObject({ playerId: owner.playerId });
  await expect(call(reattached, 'start-match', input, 'error')).resolves.toMatchObject(limited);
  await expect(call(reattached, 'get-room-info', input, 'room-info')).resolves.toMatchObject({ roomId: input.roomId });
});

it('bounds malformed socket packets before they dispatch', async () => {
  const socket = await open();
  for (let attempt = 0; attempt < 20; attempt++) {
    await expect(call(socket, 'get-room-info', {}, 'error')).resolves.toEqual({ message: 'Invalid room info payload' });
  }
  await expect(call(socket, 'get-room-info', {}, 'error')).resolves.toMatchObject(limited);
});

it('wraps synchronous HTTP failures and returns a rate-limit status and retry time', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(RequestLimits.prototype, 'take').mockImplementationOnce(() => { throw new Error(privateDetail); });
  const failure = await fetch(url);
  expect(failure.status).toBe(500);
  expect(await failure.json()).toEqual(internal);
  expect(log.mock.calls).toEqual([['Network Siege request failed', { code: 'internal_error', operation: 'http' }]]);
  expect((await fetch(url)).status).toBe(200);
  expect((await fetch(url)).status).toBe(200);
  const limit = await fetch(url, { headers: { 'X-Forwarded-For': '192.0.2.10' } });
  expect(limit.status).toBe(429);
  expect(Number(limit.headers.get('retry-after'))).toBeGreaterThan(0);
  expect(await limit.json()).toMatchObject({ code: 'rate_limited' });
});

it('returns sanitized event and handshake failures without acknowledging success', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  const socket = await open();
  const issued = jest.fn();
  socket.on('room-created', issued);
  jest.spyOn(SessionManager.prototype, 'validateSession').mockReturnValueOnce({ playerId: 'fixture' } as never);
  jest.spyOn(MatchManager.prototype, 'createRoom').mockImplementationOnce(() => { throw new Error(privateDetail); });
  const input = { config, roomId: 'rc3-failed', credential: 'f'.repeat(64) };
  await expect(call(socket, 'create-room', input, 'error')).resolves.toEqual(internal);
  expect(issued).not.toHaveBeenCalled();

  const recovery = client({ recovery: 'a'.repeat(64), nonce: 'b'.repeat(64) });
  jest.spyOn(SessionManager.prototype, 'recoverIdentity').mockImplementationOnce(() => { throw new Error(privateDetail); });
  const failure = next(recovery, 'connect_error');
  recovery.connect();
  await expect(failure).resolves.toMatchObject({ message: internal.message, data: { code: internal.code } });
  expect(recovery.connected).toBe(false);
  expect(log.mock.calls).toEqual(['create-room', 'admission'].map(operation =>
    ['Network Siege request failed', { code: 'internal_error', operation }]));
});

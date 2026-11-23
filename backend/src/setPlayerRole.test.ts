import { EventEmitter, once } from 'events';
import { AddressInfo } from 'net';
import path from 'path';
import { io, server } from './index';
import { clearAllMatchRooms, getActiveMatches, MatchManager } from './matchManager';
import { SessionManager } from './sessionManager';

type TestClient = EventEmitter & { disconnect: () => void };
type GuestSession = ReturnType<SessionManager['createSession']>;

const connectClient: (url: string, options: { transports: string[] }) => TestClient =
  require(path.join(path.dirname(require.resolve('socket.io/package.json')), 'client-dist/socket.io.js')).io;

const roomId = 'set-player-role-room';
const invalidPayload = 'Invalid set player role payload';
const invalidSession = 'Invalid or expired session';
const authenticationRequired = 'Authentication required to set player role';
const clients: TestClient[] = [];
let owner: TestClient;
let guest: TestClient;
let ownerSession: GuestSession;
let guestSession: GuestSession;
let sessionManager: SessionManager;
let setPlayerRole: jest.SpiedFunction<MatchManager['setPlayerRole']>;

function nextEvent(socket: TestClient, event: string): Promise<unknown> {
  return once(socket, event, { signal: AbortSignal.timeout(2000) }).then(([data]) => data);
}

async function connect(): Promise<TestClient> {
  const { port } = server.address() as AddressInfo;
  const socket = connectClient(`http://127.0.0.1:${port}`, { transports: ['websocket'] });
  clients.push(socket);
  await nextEvent(socket, 'connect');
  return socket;
}

async function createSession(socket: TestClient): Promise<GuestSession> {
  const created = nextEvent(socket, 'session-created');
  socket.emit('create-session');
  return await created as GuestSession;
}

function rolePayload(session: GuestSession) {
  return { roomId, ...session, role: 'red' };
}

async function joinRoom(socket: TestClient, session: GuestSession): Promise<void> {
  const request = { roomId, credential: session.credential };
  const info = nextEvent(socket, 'room-info');
  socket.emit('join-room', request);
  socket.emit('get-room-info', request);
  await info;
}

async function expectRejected(socket: TestClient, args: unknown[], message: string): Promise<void> {
  const before = structuredClone(getActiveMatches());
  const error = nextEvent(socket, 'error');
  socket.emit('set-player-role', ...args);
  await expect(error).resolves.toEqual({ message });
  expect(setPlayerRole).not.toHaveBeenCalled();
  expect(structuredClone(getActiveMatches())).toEqual(before);
}

beforeAll(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
});

afterAll(async () => {
  await io.close();
});

beforeEach(async () => {
  setPlayerRole = jest.spyOn(MatchManager.prototype, 'setPlayerRole');
  owner = await connect();
  guest = await connect();
  const create = jest.spyOn(SessionManager.prototype, 'createSession');
  ownerSession = await createSession(owner);
  sessionManager = create.mock.contexts[0];
  guestSession = await createSession(guest);
  create.mockRestore();

  const created = nextEvent(owner, 'room-created');
  owner.emit('create-room', {
    roomId,
    credential: ownerSession.credential,
    config: {
      maxRedPlayers: 1,
      maxBluePlayers: 1,
      maxSpectators: 0,
      difficulty: 'normal',
      durationMinutes: 30,
      seed: 'set-player-role-test'
    }
  });
  await expect(created).resolves.toEqual({ roomId });
  await joinRoom(owner, ownerSession);
});

afterEach(() => {
  jest.restoreAllMocks();
  for (const socket of clients.splice(0)) {
    socket.disconnect();
  }
  sessionManager?.clearAllSessions();
  clearAllMatchRooms();
});

it.each([
  { name: 'omitted', args: [] },
  { name: 'null', args: [null] },
  { name: 'an array', args: [[]] },
  { name: 'a string', args: ['red'] }
])('rejects a payload that is $name', async ({ args }) => {
  await expectRejected(owner, args, invalidPayload);
});

it.each(['roomId', 'playerId', 'credential'] as const)('requires a nonblank string for %s', async (field) => {
  for (const value of [undefined, null, 123, false, {}, [], '', ' \t ', Buffer.from('red')]) {
    await expectRejected(owner, [{ ...rolePayload(ownerSession), [field]: value }], invalidPayload);
  }
});

it('rejects unsupported roles', async () => {
  for (const role of [undefined, null, 123, true, {}, [], '', 'observer', 'Red', Buffer.from('red')]) {
    await expectRejected(owner, [{ ...rolePayload(ownerSession), role }], invalidPayload);
  }
});

it.each(['unknown', 'expired', 'revoked'])('rejects an %s credential', async (status) => {
  const request = rolePayload(ownerSession);
  if (status === 'unknown') {
    request.credential = 'f'.repeat(64);
  } else if (status === 'expired') {
    sessionManager.validateSession(request.credential)!.expiresAt.setTime(Date.now() - 1);
  } else {
    sessionManager.revokeSession(request.credential);
  }
  await expectRejected(owner, [request], invalidSession);
});

it('rejects a valid session without membership in the requested room', async () => {
  await expectRejected(guest, [rolePayload(guestSession)], authenticationRequired);
});

it('rejects a room member targeting another member', async () => {
  await joinRoom(guest, guestSession);
  await expectRejected(guest, [{ ...rolePayload(guestSession), playerId: ownerSession.playerId }], authenticationRequired);
});

it('lets both the owner and a guest choose their own team', async () => {
  await joinRoom(guest, guestSession);
  await createSession(owner);
  const red = nextEvent(owner, 'room-snapshot');
  owner.emit('set-player-role', rolePayload(ownerSession));
  await expect(red).resolves.toMatchObject({
    players: [expect.objectContaining({ id: ownerSession.playerId, role: 'red' }), expect.objectContaining({ id: guestSession.playerId, role: null })]
  });

  const blue = nextEvent(owner, 'room-snapshot');
  guest.emit('set-player-role', { ...rolePayload(guestSession), role: 'blue' });
  await expect(blue).resolves.toMatchObject({
    players: [expect.objectContaining({ id: ownerSession.playerId, role: 'red' }), expect.objectContaining({ id: guestSession.playerId, role: 'blue' })]
  });
});

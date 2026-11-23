import { EventEmitter, once } from 'events';
import { AddressInfo } from 'net';
import path from 'path';
import { io, server } from './index';
import { clearAllMatchRooms, getActiveMatches, MatchManager } from './matchManager';
import { SessionManager } from './sessionManager';

type TestClient = EventEmitter & { id: string; disconnect: () => void };
type GuestSession = ReturnType<SessionManager['createSession']>;

// Use the real client bundled with Socket.IO and Node's built-in WebSocket.
const connectClient: (url: string, options: { transports: string[] }) => TestClient =
  require(path.join(path.dirname(require.resolve('socket.io/package.json')), 'client-dist/socket.io.js')).io;

const roomId = ' set-ready-room ';
const invalidPayload = 'Invalid set ready payload';
const invalidSession = 'Invalid or expired session';
const authorizationRequired = 'Authentication required to set ready status';
const clients = new Set<TestClient>();
let owner: TestClient;
let guest: TestClient;
let ownerSession: GuestSession;
let guestSession: GuestSession;
let sessionManager: SessionManager;
let setPlayerReady: jest.SpiedFunction<MatchManager['setPlayerReady']>;

function nextEvent(socket: TestClient, event: string): Promise<unknown> {
  return once(socket, event, { signal: AbortSignal.timeout(2000) }).then(([data]) => data);
}

async function connect(): Promise<TestClient> {
  const { port } = server.address() as AddressInfo;
  const socket = connectClient(`http://127.0.0.1:${port}`, { transports: ['websocket'] });
  clients.add(socket);
  await nextEvent(socket, 'connect');
  return socket;
}

async function createSession(socket: TestClient): Promise<GuestSession> {
  const created = nextEvent(socket, 'session-created');
  socket.emit('create-session');
  return await created as GuestSession;
}

function readyPayload(session: GuestSession) {
  return { roomId, ...session, isReady: true };
}

async function joinRoom(socket: TestClient, session: GuestSession): Promise<void> {
  const request = { roomId, credential: session.credential };
  socket.emit('join-room', request);
  const info = nextEvent(socket, 'room-info');
  socket.emit('get-room-info', request);
  await info;
}

function snapshotState() {
  return structuredClone({
    rooms: getActiveMatches(),
    adapterRooms: io.sockets.adapter.rooms,
    socketRooms: new Map([...io.sockets.sockets].map(([id, socket]) => [id, socket.rooms]))
  });
}

async function expectRejected(socket: TestClient, args: unknown[], message: string): Promise<void> {
  const before = snapshotState();
  const error = nextEvent(socket, 'error');
  socket.emit('set-ready', ...args);
  await expect(error).resolves.toEqual({ message });
  expect(setPlayerReady).not.toHaveBeenCalled();
  expect(snapshotState()).toEqual(before);
}

beforeAll(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
});

afterAll(async () => {
  await io.close();
});

beforeEach(async () => {
  setPlayerReady = jest.spyOn(MatchManager.prototype, 'setPlayerReady');
  owner = await connect();
  guest = await connect();
  const create = jest.spyOn(SessionManager.prototype, 'createSession');
  try {
    ownerSession = await createSession(owner);
    sessionManager = create.mock.contexts[0];
    guestSession = await createSession(guest);
  } finally {
    create.mockRestore();
  }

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
      seed: 'set-ready-test'
    }
  });
  await expect(created).resolves.toEqual({ roomId });
  await joinRoom(owner, ownerSession);
});

afterEach(async () => {
  jest.restoreAllMocks();
  await Promise.all([...clients].map(async (socket) => {
    const serverSocket = io.sockets.sockets.get(socket.id);
    const disconnected = serverSocket && once(serverSocket, 'disconnect', { signal: AbortSignal.timeout(2000) });
    socket.disconnect();
    await disconnected;
  }));
  clients.clear();
  sessionManager?.clearAllSessions();
  clearAllMatchRooms();
});

it('passes both booleans from a non-owner member to the existing placeholder', async () => {
  await joinRoom(guest, guestSession);
  const before = snapshotState();
  const serverSocket = io.sockets.sockets.get(guest.id);
  guest.emit('set-ready', readyPayload(guestSession));
  guest.emit('set-ready', { ...readyPayload(guestSession), isReady: false });
  // A later reply confirms both preceding events were processed.
  await createSession(guest);

  expect(setPlayerReady).toHaveBeenCalledTimes(2);
  expect(setPlayerReady).toHaveBeenNthCalledWith(1, serverSocket, roomId, guestSession.playerId, true);
  expect(setPlayerReady).toHaveBeenNthCalledWith(2, serverSocket, roomId, guestSession.playerId, false);
  expect(snapshotState()).toEqual(before);
});

it.each([
  { name: 'omitted', args: [] },
  { name: 'null', args: [null] },
  { name: 'array', args: [[]] },
  { name: 'string', args: ['ready'] }
])('rejects a payload that is $name', async ({ args }) => {
  await expectRejected(owner, args, invalidPayload);
});

it.each(['roomId', 'playerId', 'credential'] as const)('requires a nonblank string for %s', async (field) => {
  for (const value of [undefined, null, 123, true, {}, [], '', ' \t ', Buffer.from('ready')]) {
    await expectRejected(owner, [{ ...readyPayload(ownerSession), [field]: value }], invalidPayload);
  }
});

it('requires isReady to be a boolean', async () => {
  for (const value of [undefined, null, 'true', 'false', 0, 1, {}, [], Buffer.from('true')]) {
    await expectRejected(owner, [{ ...readyPayload(ownerSession), isReady: value }], invalidPayload);
  }
});

it.each(['unknown', 'expired', 'revoked'])('rejects an %s credential', async (status) => {
  const request = readyPayload(ownerSession);
  if (status === 'unknown') {
    request.credential = 'unknown-credential';
  } else if (status === 'expired') {
    sessionManager.validateSession(request.credential)!.expiresAt.setTime(Date.now() - 1);
  } else {
    sessionManager.revokeSession(request.credential);
  }
  await expectRejected(owner, [request], invalidSession);
});

it('rejects a valid session without membership in the requested room', async () => {
  await expectRejected(guest, [readyPayload(guestSession)], authorizationRequired);
});

it('rejects a room member targeting another member', async () => {
  await joinRoom(guest, guestSession);
  await expectRejected(guest, [{ ...readyPayload(guestSession), playerId: ownerSession.playerId }], authorizationRequired);
});

it('rejects a nonexistent room with a valid credential', async () => {
  await expectRejected(owner, [{ ...readyPayload(ownerSession), roomId: 'missing-room' }], authorizationRequired);
});

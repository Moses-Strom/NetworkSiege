import { once, EventEmitter } from 'events';
import { AddressInfo } from 'net';
import path from 'path';
import { io, server } from './index';
import { clearAllMatchRooms, getActiveMatches, lobbyChannel } from './matchManager';
import { SessionManager } from './sessionManager';

type TestClient = EventEmitter & { id: string; disconnect: () => void };
type GuestSession = ReturnType<SessionManager['createSession']>;

// Use the real client bundled with Socket.IO, using Node's built-in WebSocket.
const connectClient: (url: string, options: { transports: string[] }) => TestClient =
  require(path.join(path.dirname(require.resolve('socket.io/package.json')), 'client-dist/socket.io.js')).io;

const roomId = 'leave-test-room';
let client: TestClient;
let session: GuestSession;
let sessionManager: SessionManager;

function nextEvent(event: string): Promise<unknown> {
  return once(client, event, { signal: AbortSignal.timeout(2000) }).then(([data]) => data);
}

async function createSession(): Promise<GuestSession> {
  const created = nextEvent('session-created');
  client.emit('create-session');
  return await created as GuestSession;
}

function matchMembership() {
  return [...getActiveMatches()].map(([id, room]) => ({
    id,
    players: [...room.players],
    ownerPlayerId: room.ownerPlayerId
  }));
}

async function expectRejected(args: unknown[], message: string): Promise<void> {
  const matchesBefore = matchMembership();
  const socketRooms = () => [...io.sockets.adapter.rooms].map(([id, members]) => [id, [...members]]);
  const roomsBefore = socketRooms();

  const error = nextEvent('error');
  client.emit('leave-room', ...args);
  await expect(error).resolves.toEqual({ message });
  await createSession();
  expect(matchMembership()).toEqual(matchesBefore);
  expect(socketRooms()).toEqual(roomsBefore);
}

beforeAll(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
});

afterAll(async () => {
  await io.close();
});

beforeEach(async () => {
  const { port } = server.address() as AddressInfo;
  client = connectClient(`http://127.0.0.1:${port}`, { transports: ['websocket'] });
  await nextEvent('connect');

  const create = jest.spyOn(SessionManager.prototype, 'createSession');
  try {
    session = await createSession();
    sessionManager = create.mock.contexts[0];
  } finally {
    create.mockRestore();
  }

  const created = nextEvent('room-created');
  client.emit('create-room', {
    roomId,
    credential: session.credential,
    config: {
      maxRedPlayers: 1,
      maxBluePlayers: 1,
      maxSpectators: 0,
      difficulty: 'normal',
      durationMinutes: 30,
      seed: 'leave-test'
    }
  });
  await created;

  const request = { roomId, credential: session.credential };
  const info = nextEvent('room-info');
  client.emit('join-room', request);
  client.emit('get-room-info', request);
  await expect(info).resolves.toMatchObject({ players: [session.playerId] });
  expect(io.sockets.adapter.rooms.get(lobbyChannel(roomId))).toEqual(new Set([client.id]));
  expect(getActiveMatches().get(roomId)?.ownerPlayerId).toBe(session.playerId);
});

afterEach(async () => {
  const serverSocket = io.sockets.sockets.get(client?.id);
  const disconnected = serverSocket && once(serverSocket, 'disconnect', { signal: AbortSignal.timeout(2000) });
  client?.disconnect();
  await disconnected;
  sessionManager?.clearAllSessions();
  clearAllMatchRooms();
});

it('removes the last member and closes the room', async () => {
  const request = { roomId, credential: session.credential };
  const left = nextEvent('room-left');
  client.emit('leave-room', request);
  await expect(left).resolves.toEqual({ roomId });

  const error = nextEvent('error');
  client.emit('get-room-info', request);
  await expect(error).resolves.toEqual({ message: 'Authentication required to get room info' });
  expect(io.sockets.sockets.get(client.id)?.rooms).toEqual(new Set([client.id]));
  expect(io.sockets.adapter.rooms.has(lobbyChannel(roomId))).toBe(false);
  expect(getActiveMatches().has(roomId)).toBe(false);
});

it.each([
  { name: 'no payload', args: [] },
  { name: 'a null payload', args: [null] },
  { name: 'an array payload', args: [[]] },
  { name: 'a string payload', args: ['leave'] }
])('rejects $name', async ({ args }) => {
  await expectRejected(args, 'Invalid room leave payload');
});

it.each([
  { name: 'missing', value: undefined },
  { name: 'null', value: null },
  { name: 'numeric', value: 123 },
  { name: 'object', value: { value: 'test' } },
  { name: 'empty', value: '' },
  { name: 'whitespace-only', value: '   ' }
])('rejects a $name room ID or credential', async ({ value }) => {
  await expectRejected([{ roomId: value, credential: session.credential }], 'Invalid room leave payload');
  await expectRejected([{ roomId, credential: value }], 'Invalid room leave payload');
});

it('rejects a credential sent as binary data', async () => {
  await expectRejected([{ roomId, credential: Buffer.from(session.credential) }], 'Invalid room leave payload');
});

it('rejects an unknown credential', async () => {
  await expectRejected([{ roomId, credential: '0'.repeat(64) }], 'Invalid or expired session');
});

it('rejects an expired member credential', async () => {
  sessionManager.validateSession(session.credential)!.expiresAt.setTime(Date.now() - 1);
  await expectRejected([{ roomId, credential: session.credential }], 'Invalid or expired session');
});

it('rejects a revoked member credential', async () => {
  sessionManager.revokeSession(session.credential);
  await expectRejected([{ roomId, credential: session.credential }], 'Invalid or expired session');
});

it('rejects a valid session without room membership, even with a claimed member ID', async () => {
  const guest = await createSession();
  await expectRejected(
    [{ roomId, credential: guest.credential, playerId: session.playerId }],
    'Authentication required to leave room'
  );
});

it('rejects a nonexistent room', async () => {
  await expectRejected(
    [{ roomId: 'missing-room', credential: session.credential }],
    'Authentication required to leave room'
  );
});

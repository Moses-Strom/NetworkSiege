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

const roomId = 'reconnect-test-room';
const otherRoomId = 'other-test-room';
const clients = new Set<TestClient>();
let originalClient: TestClient;
let client: TestClient;
let session: GuestSession;
let otherSession: GuestSession;
let sessionManager: SessionManager;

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

async function createActiveMatch(socket: TestClient, id: string, guest: GuestSession): Promise<void> {
  const created = nextEvent(socket, 'room-created');
  socket.emit('create-room', {
    roomId: id,
    credential: guest.credential,
    config: {
      maxRedPlayers: 1,
      maxBluePlayers: 1,
      maxSpectators: 0,
      difficulty: 'normal',
      durationMinutes: 30,
      seed: 'integration-test'
    }
  });
  await created;

  const request = { roomId: id, credential: guest.credential };
  socket.emit('joinRoom', request);
  socket.emit('set-player-role', { roomId: id, ...guest, role: 'red' });
  const partner = await connect();
  const blue = sessionManager.createSession();
  const joined = nextEvent(partner, 'room-snapshot');
  partner.emit('join-room', { roomId: id, credential: blue.credential });
  await joined;
  for (const [client, player, role] of [[socket, guest, 'red'], [partner, blue, 'blue']] as const) {
    client.emit('set-player-role', { roomId: id, ...player, role });
    client.emit('set-ready', { roomId: id, ...player, isReady: true });
    const info = nextEvent(client, 'room-info');
    client.emit('get-room-info', { roomId: id, credential: player.credential });
    await info;
  }
  const started = nextEvent(socket, 'room-info');
  socket.emit('start-match', request);
  socket.emit('get-room-info', request);
  await expect(started).resolves.toEqual({ roomId: id, players: [guest.playerId, blue.playerId], phase: 'preparation' });
}

function matchMembership() {
  return [...getActiveMatches()].map(([id, match]) => ({
    id,
    players: [...match.players],
    ownerPlayerId: match.ownerPlayerId
  }));
}

function socketMembership() {
  return [...io.sockets.adapter.rooms].map(([room, members]) => [room, [...members]]);
}

async function expectRejected(args: unknown[], message: string): Promise<void> {
  const matchesBefore = matchMembership();
  const roomsBefore = socketMembership();
  const receivedMatchState = jest.fn();
  client.on('reconnect-success', receivedMatchState);
  client.on('room-info', receivedMatchState);

  const error = nextEvent(client, 'error');
  client.emit('reconnectPlayer', ...args);
  await expect(error).resolves.toEqual({ message });

  // Drain replies without using the guest-creation budget as a transport fence.
  const drained = nextEvent(client, 'test-pong');
  client.emit('test-ping');
  await drained;
  expect(receivedMatchState).not.toHaveBeenCalled();
  expect(matchMembership()).toEqual(matchesBefore);
  expect(socketMembership()).toEqual(roomsBefore);
}

beforeAll(async () => {
  io.on('connection', socket => socket.on('test-ping', () => socket.emit('test-pong')));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
});

afterAll(async () => {
  await io.close();
});

beforeEach(async () => {
  originalClient = await connect();
  const create = jest.spyOn(SessionManager.prototype, 'createSession');
  try {
    session = await createSession(originalClient);
    sessionManager = create.mock.contexts[0];
  } finally {
    create.mockRestore();
  }

  const otherClient = await connect();
  otherSession = sessionManager.createSession();
  await createActiveMatch(otherClient, otherRoomId, otherSession);
  await createActiveMatch(originalClient, roomId, session);
  client = await connect();
});

afterEach(async () => {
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

it('reconnects a disconnected player to their own match without duplicating membership', async () => {
  const originalSocket = io.sockets.sockets.get(originalClient.id)!;
  const disconnected = once(originalSocket, 'disconnect', { signal: AbortSignal.timeout(2000) });
  originalClient.disconnect();
  await disconnected;
  const matchesBefore = matchMembership();

  for (const payload of [
    { credential: session.credential },
    { credential: session.credential, roomId: otherRoomId, playerId: otherSession.playerId }
  ]) {
    const success = nextEvent(client, 'reconnect-success');
    client.emit('reconnectPlayer', payload);
    await expect(success).resolves.toEqual({
      roomId,
      players: [...getActiveMatches().get(roomId)!.players.keys()],
      phase: 'preparation',
      playerId: session.playerId
    });
    expect([...io.sockets.sockets.get(client.id)!.rooms]).toEqual([client.id, lobbyChannel(roomId)]);
    expect(matchMembership()).toEqual(matchesBefore);
  }
});

it.each([
  { name: 'no payload', args: [] },
  { name: 'a null payload', args: [null] },
  { name: 'a string payload', args: ['credential'] },
  { name: 'an array payload', args: [[{ credential: 'credential' }]] },
  { name: 'a missing credential', args: [{}] },
  { name: 'a null credential', args: [{ credential: null }] },
  { name: 'a numeric credential', args: [{ credential: 123 }] },
  { name: 'an object credential', args: [{ credential: { value: 'credential' } }] },
  { name: 'an empty credential', args: [{ credential: '' }] },
  { name: 'a whitespace-only credential', args: [{ credential: '   ' }] }
])('rejects $name', async ({ args }) => {
  await expectRejected(args, 'Invalid reconnect payload');
});

it('rejects a valid credential sent as binary data', async () => {
  await expectRejected([{ credential: Buffer.from(session.credential) }], 'Invalid reconnect payload');
});

it('rejects an unknown credential', async () => {
  await expectRejected([{ credential: '0'.repeat(64) }], 'Invalid or revoked session');
});

it('rejects an expired credential for a match member', async () => {
  sessionManager.validateSession(session.credential)!.expiresAt.setTime(Date.now() - 1);
  await expectRejected([{ credential: session.credential }], 'Invalid or revoked session');
});

it('rejects a revoked credential for a match member', async () => {
  sessionManager.revokeSession(session.credential);
  await expectRejected([{ credential: session.credential }], 'Invalid or revoked session');
});

it('rejects a valid session with no match membership even when it claims another match', async () => {
  const guest = await createSession(client);
  await expectRejected(
    [{ credential: guest.credential, roomId, playerId: session.playerId }],
    'Player was not found in any active match'
  );
});

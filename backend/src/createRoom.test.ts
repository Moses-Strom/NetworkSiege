import { EventEmitter, once } from 'events';
import { AddressInfo } from 'net';
import path from 'path';
import type { MatchConfig } from '../../shared';
import { io, server } from './index';
import { clearAllMatchRooms, getActiveMatches, lobbyChannel } from './matchManager';
import { SessionManager } from './sessionManager';

type TestClient = EventEmitter & { id: string; disconnect: () => void };
type GuestSession = ReturnType<SessionManager['createSession']>;

// Use the bundled Socket.IO client with Node's WebSocket transport.
const connectClient: (url: string, options: { transports: string[] }) => TestClient =
  require(path.join(path.dirname(require.resolve('socket.io/package.json')), 'client-dist/socket.io.js')).io;

const roomId = 'create-test-room';
const existingRoomId = 'existing-room';
const config: MatchConfig = {
  maxRedPlayers: 2,
  maxBluePlayers: 2,
  maxSpectators: 0,
  difficulty: 'normal',
  durationMinutes: 30,
  seed: 'create-room-test'
};

let client: TestClient;
let session: GuestSession;
let sessionManager: SessionManager;

function nextEvent(event: string, socket = client): Promise<unknown> {
  return once(socket, event, { signal: AbortSignal.timeout(2000) }).then(([data]) => data);
}

function createRoom(id: string, roomConfig = config): Promise<unknown> {
  const created = nextEvent('room-created');
  client.emit('create-room', { roomId: id, config: roomConfig, credential: session.credential });
  return created;
}

async function expectRejected(args: unknown[], message: string): Promise<void> {
  await createRoom(existingRoomId);

  const snapshot = () => structuredClone({
    rooms: getActiveMatches(),
    adapterRooms: io.sockets.adapter.rooms,
    socketRooms: io.sockets.sockets.get(client.id)!.rooms
  });
  const before = snapshot();
  const created = jest.fn();
  client.on('room-created', created);

  const error = nextEvent('error');
  client.emit('create-room', ...args);
  await expect(error).resolves.toEqual({ message });
  expect(snapshot()).toEqual(before);

  // A successful retry also confirms the socket still responds after the rejection.
  await expect(createRoom(roomId)).resolves.toEqual({ roomId });
  expect(created.mock.calls).toEqual([[{ roomId }]]);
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
    const created = nextEvent('session-created');
    client.emit('create-session');
    session = await created as GuestSession;
    sessionManager = create.mock.contexts[0];
  } finally {
    create.mockRestore();
  }
});

afterEach(() => {
  client?.disconnect();
  sessionManager?.clearAllSessions();
  clearAllMatchRooms();
});

it('creates an empty lobby owned by the authenticated creator and returns the requested room ID', async () => {
  await expect(createRoom(roomId)).resolves.toEqual({ roomId });
  expect([...getActiveMatches()]).toEqual([[roomId, {
    phase: 'lobby',
    ownerPlayerId: session.playerId,
    players: new Map(),
    config
  }]]);
  expect(io.sockets.sockets.get(client.id)?.rooms.has(lobbyChannel(roomId))).toBe(false);
});

it.each([
  { name: 'an omitted payload', args: [] },
  { name: 'a null payload', args: [null] },
  { name: 'a string payload', args: ['room'] },
  { name: 'an array payload', args: [[{ roomId, config }]] },
  { name: 'a missing room ID', args: [{ config }] },
  { name: 'a numeric room ID', args: [{ roomId: 123, config }] },
  { name: 'an empty room ID', args: [{ roomId: '', config }] },
  { name: 'a blank room ID', args: [{ roomId: '   ', config }] },
  { name: 'a missing configuration', args: [{ roomId }] },
  { name: 'a null configuration', args: [{ roomId, config: null }] },
  { name: 'an array configuration', args: [{ roomId, config: [] }] },
  { name: 'an incomplete configuration', args: [{ roomId, config: {} }] },
  { name: 'a numeric string capacity', args: [{ roomId, config: { ...config, maxRedPlayers: '2' } }] },
  { name: 'a zero team capacity', args: [{ roomId, config: { ...config, maxBluePlayers: 0 } }] },
  { name: 'a negative spectator capacity', args: [{ roomId, config: { ...config, maxSpectators: -1 } }] },
  { name: 'an invalid difficulty', args: [{ roomId, config: { ...config, difficulty: 'easy' } }] },
  { name: 'a fractional duration', args: [{ roomId, config: { ...config, durationMinutes: 1.5 } }] },
  { name: 'an empty seed', args: [{ roomId, config: { ...config, seed: '' } }] },
  { name: 'an invalid configuration for an existing room', args: [{ roomId: existingRoomId, config: {} }] }
])('rejects $name without changing rooms', async ({ args }) => {
  const authenticatedArgs = args.map((arg) =>
    typeof arg === 'object' && arg !== null && !Array.isArray(arg)
      ? { ...arg, credential: session.credential }
      : arg
  );
  await expectRejected(authenticatedArgs, 'Invalid room creation payload');
});

it('rejects a duplicate room ID without changing the existing room', async () => {
  await expectRejected(
    [{ roomId: existingRoomId, config, credential: session.credential }],
    `Room ${existingRoomId} already exists`
  );
});

it.each([
  undefined, null, 123, true, {}, [], '', '   ', 'not-a-session-token', Buffer.from('credential')
])('rejects a missing or malformed credential (%p) without changing rooms', async (credential) => {
  await expectRejected([{ roomId, config, credential }], 'Invalid room creation payload');
});

it.each(['unknown', 'expired', 'revoked'])('rejects a credential that is %s without changing rooms', async (status) => {
  const credential = status === 'unknown' ? '0'.repeat(64) : sessionManager.createSession().credential;
  if (status === 'expired') {
    sessionManager.validateSession(credential)!.expiresAt.setTime(Date.now() - 1);
  } else if (status === 'revoked') {
    sessionManager.revokeSession(credential);
  }

  await expectRejected([{ roomId, config, credential }], 'Invalid or expired session');
});

it('ignores forged ownership fields and preserves the creator as owner when a guest joins first', async () => {
  const { port } = server.address() as AddressInfo;
  const guest = connectClient(`http://127.0.0.1:${port}`, { transports: ['websocket'] });
  try {
    await nextEvent('connect', guest);
    const guestCreated = nextEvent('session-created', guest);
    guest.emit('create-session');
    const guestSession = await guestCreated as GuestSession;

    const created = nextEvent('room-created');
    client.emit('create-room', {
      roomId,
      config,
      credential: session.credential,
      playerId: guestSession.playerId,
      creatorPlayerId: guestSession.playerId,
      ownerPlayerId: guestSession.playerId
    });
    await expect(created).resolves.toEqual({ roomId });
    expect(getActiveMatches().get(roomId)?.ownerPlayerId).toBe(session.playerId);

    const guestRequest = { roomId, credential: guestSession.credential };
    const guestInfo = nextEvent('room-info', guest);
    guest.emit('join-room', guestRequest);
    guest.emit('get-room-info', guestRequest);
    await expect(guestInfo).resolves.toEqual({ roomId, players: [guestSession.playerId], phase: 'lobby' });

    const error = nextEvent('error', guest);
    guest.emit('start-match', guestRequest);
    await expect(error).resolves.toEqual({ message: 'You are not authorized to start the match' });
    expect(getActiveMatches().get(roomId)?.ownerPlayerId).toBe(session.playerId);

    const ownerRequest = { roomId, credential: session.credential };
    client.emit('join-room', ownerRequest);
    for (const [socket, teamSession, role] of [[client, session, 'red'], [guest, guestSession, 'blue']] as const) {
      socket.emit('set-player-role', { roomId, ...teamSession, role });
      socket.emit('set-ready', { roomId, ...teamSession, isReady: true });
      const info = nextEvent('room-info', socket);
      socket.emit('get-room-info', { roomId, credential: teamSession.credential });
      await info;
    }
    const ownerInfo = nextEvent('room-info');
    client.emit('start-match', ownerRequest);
    client.emit('get-room-info', ownerRequest);
    await expect(ownerInfo).resolves.toEqual({
      roomId,
      players: [guestSession.playerId, session.playerId],
      phase: 'preparation'
    });
  } finally {
    guest.disconnect();
  }
});

it('retains the exact validated configuration for each simultaneous room', async () => {
  const otherConfig: MatchConfig = {
    maxRedPlayers: 4,
    maxBluePlayers: 3,
    maxSpectators: 5,
    difficulty: 'hard',
    durationMinutes: 47,
    seed: '  second-room-seed  '
  };
  await expect(createRoom(roomId)).resolves.toEqual({ roomId });
  await expect(createRoom(existingRoomId, otherConfig)).resolves.toEqual({ roomId: existingRoomId });

  const rooms = getActiveMatches();
  expect(rooms.size).toBe(2);
  expect(rooms.get(roomId)?.config).toEqual(config);
  expect(rooms.get(existingRoomId)?.config).toEqual(otherConfig);
});

it('keeps the stored configuration out of room info and reconnect replies', async () => {
  await expect(createRoom(roomId)).resolves.toEqual({ roomId });
  const request = { roomId, credential: session.credential };
  const info = nextEvent('room-info');
  client.emit('join-room', request);
  client.emit('get-room-info', request);
  const publicRoom = { roomId, players: [session.playerId], phase: 'lobby' };
  await expect(info).resolves.toEqual(publicRoom);

  const reconnected = nextEvent('reconnect-success');
  client.emit('reconnectPlayer', { credential: session.credential });
  await expect(reconnected).resolves.toEqual({ ...publicRoom, playerId: session.playerId });
});

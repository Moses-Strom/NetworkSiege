import { EventEmitter, once } from 'events';
import { AddressInfo } from 'net';
import path from 'path';
import { io, server } from './index';
import { clearAllMatchRooms, getActiveMatches } from './matchManager';

type TestClient = EventEmitter & { disconnect: () => void };

// Use the bundled Socket.IO client with Node's WebSocket transport.
const connectClient: (url: string, options: { transports: string[] }) => TestClient =
  require(path.join(path.dirname(require.resolve('socket.io/package.json')), 'client-dist/socket.io.js')).io;

const roomId = 'create-test-room';
const existingRoomId = 'existing-room';
const config = {
  maxRedPlayers: 2,
  maxBluePlayers: 2,
  maxSpectators: 0,
  difficulty: 'normal',
  durationMinutes: 30,
  seed: 'create-room-test'
};

let client: TestClient;

function nextEvent(event: string): Promise<unknown> {
  return once(client, event, { signal: AbortSignal.timeout(2000) }).then(([data]) => data);
}

function createRoom(id: string): Promise<unknown> {
  const created = nextEvent('room-created');
  client.emit('create-room', { roomId: id, config });
  return created;
}

async function expectRejected(args: unknown[], message: string): Promise<void> {
  await createRoom(existingRoomId);

  // Copy room state because getActiveMatches returns references to the live records.
  const snapshot = () => [...getActiveMatches()].map(([id, room]) => ({
    id,
    ...room,
    players: [...room.players]
  }));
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
});

afterEach(() => {
  client?.disconnect();
  clearAllMatchRooms();
});

it('creates one empty lobby and returns the requested room ID', async () => {
  await expect(createRoom(roomId)).resolves.toEqual({ roomId });
  expect([...getActiveMatches()]).toEqual([[roomId, {
    phase: 'lobby',
    ownerPlayerId: '',
    players: new Set()
  }]]);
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
  await expectRejected(args, 'Invalid room creation payload');
});

it('rejects a duplicate room ID without changing the existing room', async () => {
  await expectRejected(
    [{ roomId: existingRoomId, config }],
    `Room ${existingRoomId} already exists`
  );
});

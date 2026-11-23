import { EventEmitter, once } from 'events';
import { AddressInfo } from 'net';
import path from 'path';
import type { Role, RoomSnapshot } from '../../shared';
import { io, server } from './index';
import { clearAllMatchRooms } from './matchManager';
import { SessionManager } from './sessionManager';

type Client = EventEmitter & { id: string; disconnect: () => void };
const connect: (url: string, options: { transports: string[] }) => Client =
  require(path.join(path.dirname(require.resolve('socket.io/package.json')), 'client-dist/socket.io.js')).io;
const clients: Client[] = [];

function next(client: Client, event: string) {
  return once(client, event, { signal: AbortSignal.timeout(2000) }).then(([value]) => value);
}

async function guest() {
  const client = await openClient();
  const created = next(client, 'session-created');
  client.emit('create-session');
  const session: { playerId: string; credential: string } = await created;
  return { client, ...session };
}

async function openClient() {
  const { port } = server.address() as AddressInfo;
  const client = connect(`http://127.0.0.1:${port}`, { transports: ['websocket'] });
  clients.push(client);
  await next(client, 'connect');
  return client;
}

type Guest = Awaited<ReturnType<typeof guest>>;

async function createRoom(owner: Guest, roomId: string, maxBluePlayers = 1) {
  const created = next(owner.client, 'room-created');
  owner.client.emit('create-room', {
    roomId,
    credential: owner.credential,
    config: { maxRedPlayers: 1, maxBluePlayers, maxSpectators: 1, difficulty: 'normal', durationMinutes: 30, seed: 'private-seed' }
  });
  await created;
}

function roomRequest(player: Guest, roomId: string) {
  return { roomId, credential: player.credential };
}

function playerRequest(player: Guest, roomId: string) {
  return { ...roomRequest(player, roomId), playerId: player.playerId };
}

async function update(actor: Guest, audience: Guest[], event: string, payload: object): Promise<RoomSnapshot> {
  const replies = audience.map(({ client }) => next(client, 'room-snapshot'));
  actor.client.emit(event, payload);
  const [snapshot, ...others] = await Promise.all(replies);
  for (const other of others) expect(other).toEqual(snapshot);
  return snapshot;
}

async function reject(actor: Guest, event: string, payload: object, message: string): Promise<void> {
  const error = next(actor.client, 'error');
  actor.client.emit(event, payload);
  await expect(error).resolves.toEqual({ message });
}

function assign(actor: Guest, audience: Guest[], roomId: string, role: Role) {
  return update(actor, audience, 'set-player-role', { ...playerRequest(actor, roomId), role });
}

function ready(actor: Guest, audience: Guest[], roomId: string, isReady = true) {
  return update(actor, audience, 'set-ready', { ...playerRequest(actor, roomId), isReady });
}

beforeAll(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
});

afterEach(() => {
  for (const client of clients.splice(0)) client.disconnect();
  clearAllMatchRooms();
});

afterAll(async () => {
  await io.close();
});

it('rejects starting a lobby without a red and a blue player', async () => {
  const owner = await guest();
  const roomId = 'empty-sides';
  await createRoom(owner, roomId);
  const request = { roomId, credential: owner.credential };
  const joined = next(owner.client, 'room-info');
  owner.client.emit('join-room', request);
  owner.client.emit('get-room-info', request);
  await joined;

  const result = Promise.race([
    next(owner.client, 'error').then((data) => ({ error: data.message })),
    next(owner.client, 'room-info').then((data) => ({ phase: data.phase }))
  ]);
  owner.client.emit('start-match', request);
  owner.client.emit('get-room-info', request);
  await expect(result).resolves.toEqual({ error: 'At least one red and one blue player are required' });
});

it('synchronizes the roster, capacities, readiness and start across room members only', async () => {
  const [owner, blue, viewer, other, otherBlue] = await Promise.all(Array.from({ length: 5 }, guest));
  const roomId = 'lobby-one';
  const otherRoom = 'lobby-two';
  const audience = [owner, blue, viewer];
  await createRoom(owner, roomId);
  await createRoom(other, otherRoom, 2);

  await update(owner, [owner], 'join-room', { ...roomRequest(owner, roomId), playerName: '  Riley  ' });
  await update(blue, [owner, blue], 'joinRoom', { ...roomRequest(blue, roomId), playerName: 'Morgan' });
  await update(viewer, audience, 'join-room', { ...roomRequest(viewer, roomId), playerName: 'Taylor' });
  await update(other, [other], 'join-room', roomRequest(other, otherRoom));
  await update(otherBlue, [other, otherBlue], 'join-room', roomRequest(otherBlue, otherRoom));
  await assign(other, [other, otherBlue], otherRoom, 'blue');
  const independent = await assign(otherBlue, [other, otherBlue], otherRoom, 'blue');
  expect(independent.settings.maxBluePlayers).toBe(2);
  expect(independent.players.map(({ role }) => role)).toEqual(['blue', 'blue']);
  const unrelatedSnapshots = jest.fn();
  other.client.on('room-snapshot', unrelatedSnapshots);

  await reject(owner, 'set-ready', { ...playerRequest(owner, roomId), isReady: true }, 'Select a team before setting ready status');
  await assign(owner, audience, roomId, 'red');
  await assign(blue, audience, roomId, 'blue');
  await reject(blue, 'set-player-role', { ...playerRequest(blue, roomId), role: 'red' }, 'The red team is full');
  await reject(owner, 'set-player-role', { ...playerRequest(owner, roomId), role: 'blue' }, 'The blue team is full');
  await ready(owner, audience, roomId);
  await ready(blue, audience, roomId);
  await reject(owner, 'start-match', roomRequest(owner, roomId), 'All players must select a team, be connected and be ready');
  const moved = await assign(blue, audience, roomId, 'spectator');
  expect(moved.players[1]).toMatchObject({ role: 'spectator', isReady: false });
  await assign(blue, audience, roomId, 'blue');
  await ready(blue, audience, roomId);
  await assign(viewer, audience, roomId, 'spectator');
  await reject(owner, 'set-player-role', { ...playerRequest(owner, roomId), role: 'spectator' }, 'The spectator team is full');
  await reject(viewer, 'set-ready', { ...playerRequest(viewer, roomId), isReady: true }, 'Select a team before setting ready status');
  await reject(viewer, 'start-match', roomRequest(viewer, roomId), 'You are not authorized to start the match');

  const unchanged = await assign(blue, audience, roomId, 'blue');
  expect(unchanged.players[1]).toMatchObject({ role: 'blue', isReady: true });
  await ready(blue, audience, roomId, false);
  await reject(owner, 'start-match', roomRequest(owner, roomId), 'All players must select a team, be connected and be ready');
  await ready(blue, audience, roomId);

  const started = await update(owner, audience, 'start-match', roomRequest(owner, roomId));
  expect(started).toEqual({
    roomId,
    ownerPlayerId: owner.playerId,
    phase: 'preparation',
    settings: { maxRedPlayers: 1, maxBluePlayers: 1, maxSpectators: 1, difficulty: 'normal', durationMinutes: 30 },
    players: [
      { id: owner.playerId, name: 'Riley', role: 'red', isReady: true, connected: true },
      { id: blue.playerId, name: 'Morgan', role: 'blue', isReady: true, connected: true },
      { id: viewer.playerId, name: 'Taylor', role: 'spectator', isReady: false, connected: true }
    ]
  });
  await reject(owner, 'start-match', roomRequest(owner, roomId), 'You are not authorized to start the match');
  await reject(viewer, 'set-player-role', { ...playerRequest(viewer, roomId), role: 'red' }, 'You are not authorized to set player roles');
  await reject(blue, 'set-ready', { ...playerRequest(blue, roomId), isReady: false }, 'You are not authorized to set ready status');
  const barrier = next(other.client, 'session-created');
  other.client.emit('create-session');
  await barrier;
  expect(unrelatedSnapshots).not.toHaveBeenCalled();
});

it('keeps a single active socket for each player and removes room access on explicit leave', async () => {
  const owner = await guest();
  const teammate = await guest();
  const roomId = 'replacement';
  const otherRoom = 'switch-destination';
  await createRoom(owner, roomId);
  await createRoom(owner, otherRoom);
  await update(owner, [owner], 'join-room', roomRequest(owner, roomId));
  await update(teammate, [owner, teammate], 'join-room', roomRequest(teammate, roomId));
  await assign(owner, [owner, teammate], roomId, 'red');
  await assign(teammate, [owner, teammate], roomId, 'blue');
  await ready(owner, [owner, teammate], roomId);
  await ready(teammate, [owner, teammate], roomId);

  const teammateOffline = next(owner.client, 'room-snapshot');
  teammate.client.disconnect();
  await teammateOffline;
  await reject(owner, 'start-match', roomRequest(owner, roomId), 'All players must select a team, be connected and be ready');
  teammate.client = await openClient();
  await update(teammate, [owner, teammate], 'reconnectPlayer', { credential: teammate.credential });

  const offline = next(teammate.client, 'room-snapshot');
  owner.client.disconnect();
  await expect(offline).resolves.toMatchObject({ players: [expect.objectContaining({ connected: false }), expect.anything()] });
  const reconnected = { ...owner, client: await openClient() };
  await reject(reconnected, 'join-room', roomRequest(reconnected, otherRoom), 'Leave your current room before joining another');
  const restored = await update(reconnected, [reconnected, teammate], 'reconnectPlayer', { credential: owner.credential });
  expect(restored.players[0]).toMatchObject({ role: 'red', isReady: true, connected: true });

  const replacement = { ...owner, client: await openClient() };
  const leaked = jest.fn();
  reconnected.client.on('room-snapshot', leaked);
  await update(replacement, [replacement, teammate], 'reconnectPlayer', { credential: owner.credential });
  await reject(reconnected, 'get-room-info', roomRequest(owner, roomId), 'Authentication required to get room info');
  expect(leaked).not.toHaveBeenCalled();

  const left = next(replacement.client, 'room-left');
  const afterLeave = await update(replacement, [teammate], 'leave-room', roomRequest(owner, roomId));
  await expect(left).resolves.toEqual({ roomId });
  expect(afterLeave.ownerPlayerId).toBe(teammate.playerId);
  expect(afterLeave.players.map(({ id }) => id)).toEqual([teammate.playerId]);
  await reject(replacement, 'reconnectPlayer', { credential: owner.credential }, 'Player was not found in any active match');
  await update(replacement, [replacement], 'join-room', roomRequest(owner, otherRoom));
});

it('keeps the owner seat available and excludes unauthorized sockets from updates', async () => {
  const createSession = jest.spyOn(SessionManager.prototype, 'createSession');
  let owner: Guest;
  let sessions: SessionManager;
  try {
    owner = await guest();
    sessions = createSession.mock.contexts[0];
  } finally {
    createSession.mockRestore();
  }
  const [red, blue, overflow] = await Promise.all([guest(), guest(), guest()]);
  const roomId = overflow.client.id;
  await createRoom(owner, roomId);
  await update(red, [red], 'join-room', roomRequest(red, roomId));
  await update(blue, [red, blue], 'join-room', roomRequest(blue, roomId));
  await reject(overflow, 'join-room', roomRequest(overflow, roomId), 'The room is full');
  const unauthorized = jest.fn();
  overflow.client.on('room-snapshot', unauthorized);
  await reject(owner, 'join-room', { ...roomRequest(owner, roomId), playerName: ' '.repeat(65) }, 'Invalid room join payload');
  await update(owner, [owner, red, blue], 'join-room', roomRequest(owner, roomId));
  await assign(red, [owner, red, blue], roomId, 'red');
  await assign(blue, [owner, red, blue], roomId, 'blue');

  const revoked = jest.fn();
  blue.client.on('room-snapshot', revoked);
  sessions.revokeSession(blue.credential);
  const snapshot = await ready(red, [owner, red], roomId);
  expect(snapshot.players.find(({ id }) => id === blue.playerId)?.connected).toBe(false);
  for (const { client } of [blue, overflow]) {
    const barrier = next(client, 'session-created');
    client.emit('create-session');
    await barrier;
  }
  expect(unauthorized).not.toHaveBeenCalled();
  expect(revoked).not.toHaveBeenCalled();
});

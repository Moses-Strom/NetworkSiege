import { EventEmitter, once } from 'events';
import { AddressInfo } from 'net';
import path from 'path';
import type { Role, RoomSnapshot, SimulationAction, SimulationReply, SimulationSnapshot } from '../../shared';
import { io, server } from './index';
import { clearAllMatchRooms } from './matchManager';
import { SessionManager } from './sessionManager';
import { SimulationMatch } from './simulation/match';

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

async function createRoom(owner: Guest, roomId: string, maxBluePlayers = 1, classic = false) {
  const created = next(owner.client, 'room-created');
  owner.client.emit('create-room', {
    roomId,
    credential: owner.credential,
    config: { maxRedPlayers: 1, maxBluePlayers, maxSpectators: 1, difficulty: 'normal', durationMinutes: 30,
      seed: 'private-seed', ...(classic && { ruleset: 'classic' }) }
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

it('restores the Alpha 0.2 remote shell on a new socket and keeps its private state out of a second room', async () => {
  let time: number | undefined;
  const advance = SimulationMatch.prototype.advance;
  const clock = jest.spyOn(SimulationMatch.prototype, 'advance').mockImplementation(function (this: SimulationMatch, now) {
    return advance.call(this, time ?? now);
  });
  try {
    const [red, blue, outsider] = await Promise.all([guest(), guest(), guest()]);
    const room = 'operational-smoke';
    const audience = [red, blue];
    await createRoom(red, room);
    await update(red, [red], 'join-room', roomRequest(red, room));
    await update(blue, audience, 'join-room', roomRequest(blue, room));
    await createRoom(outsider, 'isolated');
    await update(outsider, [outsider], 'join-room', roomRequest(outsider, 'isolated'));
    await assign(red, audience, room, 'red');
    await assign(blue, audience, room, 'blue');
    await ready(red, audience, room);
    await ready(blue, audience, room);
    const initial = next(red.client, 'simulation-snapshot') as Promise<SimulationSnapshot>;
    await update(red, audience, 'start-match', roomRequest(red, room));
    const prep = await initial;
    expect(prep.operational).toBe(true);
    expect(prep.devices.map(({ id }) => id)).toEqual(['red-01']);

    const outsiderSnapshots = jest.fn();
    outsider.client.on('simulation-snapshot', outsiderSnapshots);
    const send = (actor: Guest, deviceId: string, command: string) => {
      const reply = next(actor.client, 'simulation-reply') as Promise<SimulationReply>;
      actor.client.emit('simulation-action', { ...roomRequest(actor, room), action: { kind: 'terminal', deviceId, command } });
      return reply;
    };
    await expect(send(red, 'red-01', 'sudo resolverctl set 198.51.100.99'))
      .resolves.toMatchObject({ result: { exitCode: 1 } });
    const blueHealth = next(blue.client, 'simulation-snapshot') as Promise<SimulationSnapshot>;
    const redHealth = next(red.client, 'simulation-snapshot') as Promise<SimulationSnapshot>;
    await expect(send(blue, 'web-01', 'sudo systemctl stop journal-forwarding'))
      .resolves.toMatchObject({ result: { exitCode: 0 } });
    expect((await blueHealth).devices.find(({ id }) => id === 'web-01')?.forwarding).toBe('stopped');
    expect((await redHealth).devices.every(({ forwarding }) => forwarding === undefined)).toBe(true);
    time = prep.phaseEndsAt + 1;
    await expect(send(red, 'red-01', 'dig portal.siege.test')).resolves.toMatchObject({ result: { exitCode: 0 } });
    await expect(send(red, 'red-01', 'ssh -i support-card support@portal.siege.test'))
      .resolves.toMatchObject({ result: { output: 'Connected to web-01 as support' } });
    await expect(send(red, 'red-01', 'cd /tmp')).resolves.toMatchObject({ result: { cwd: '/tmp' } });

    const replacement = { ...red, client: await openClient() };
    const restored = next(replacement.client, 'simulation-snapshot') as Promise<SimulationSnapshot>;
    replacement.client.emit('reconnectPlayer', { credential: red.credential });
    expect((await restored).devices.find(({ id }) => id === 'red-01')?.terminal)
      .toEqual({ user: 'support', cwd: '/tmp', host: 'web-01' });
    await reject(red, 'simulation-action', { ...roomRequest(red, room),
      action: { kind: 'terminal', deviceId: 'red-01', command: 'pwd' } }, 'Authentication required for simulation action');
    await expect(send(replacement, 'red-01', 'pwd')).resolves.toMatchObject({ result: { output: '/tmp' } });
    expect(outsiderSnapshots).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});

afterEach(() => {
  for (const client of clients.splice(0)) client.disconnect();
  clearAllMatchRooms();
});

afterAll(async () => {
  await io.close();
});

it('authorizes and synchronizes an isolated exercise across real clients and a replacement connection', async () => {
  let time: number | undefined;
  const advance = SimulationMatch.prototype.advance;
  const clock = jest.spyOn(SimulationMatch.prototype, 'advance').mockImplementation(function (this: SimulationMatch, now) {
    return advance.call(this, time ?? now);
  });
  try {
    const [red, blue, viewer, otherRed, otherBlue] = await Promise.all(Array.from({ length: 5 }, guest));
    const first = 'live-exercise';
    const second = 'other-exercise';
    const start = async (roomId: string, attacker: Guest, defender: Guest, observer?: Guest) => {
      const audience = [attacker, defender, ...(observer ? [observer] : [])];
      await createRoom(attacker, roomId, 1, true);
      await update(attacker, [attacker], 'join-room', roomRequest(attacker, roomId));
      await update(defender, [attacker, defender], 'join-room', roomRequest(defender, roomId));
      if (observer) {
        await update(observer, audience, 'join-room', roomRequest(observer, roomId));
        await assign(observer, audience, roomId, 'spectator');
      }
      await assign(attacker, audience, roomId, 'red');
      await assign(defender, audience, roomId, 'blue');
      await ready(attacker, audience, roomId);
      await ready(defender, audience, roomId);
      const views = audience.map(({ client }) => next(client, 'simulation-snapshot') as Promise<SimulationSnapshot>);
      await update(attacker, audience, 'start-match', roomRequest(attacker, roomId));
      return Promise.all(views);
    };
    const [redPrep, bluePrep, spectatorPrep] = await start(first, red, blue, viewer);
    await start(second, otherRed, otherBlue);
    expect(redPrep).toMatchObject({ phase: 'preparation', role: 'red' });
    expect(redPrep.devices).toHaveLength(1);
    expect(bluePrep.devices).toHaveLength(3);
    expect(bluePrep.objectives).toBeUndefined();
    expect(JSON.stringify(bluePrep)).not.toContain('private-seed');
    expect(spectatorPrep.score).toBeUndefined();
    expect(spectatorPrep.objectives).toBeUndefined();

    const incident = { kind: 'incident', incidentId: 'web-disruption' } as const;
    const terminal = (command: string): SimulationAction => ({ kind: 'terminal', deviceId: 'web-01', command });
    const sendAction = async (player: Guest, roomId: string, action: SimulationAction) => {
      const reply = next(player.client, 'simulation-reply') as Promise<SimulationReply>;
      player.client.emit('simulation-action', { ...roomRequest(player, roomId), action });
      return reply;
    };
    await reject(red, 'simulation-action', { ...roomRequest(red, first), action: incident }, 'Exercise events open in Attack');
    await reject(viewer, 'simulation-action', { ...roomRequest(viewer, first), action: terminal('pwd') },
      'Virtual terminals are reserved for the blue team');
    await reject(blue, 'simulation-action', { ...roomRequest(blue, second), action: terminal('pwd') },
      'Authentication required for simulation action');
    await reject(blue, 'simulation-action', { ...roomRequest(blue, first), action: { ...terminal('pwd'), playerId: red.playerId } },
      'Invalid simulation action payload');
    await reject(blue, 'simulation-action', { ...roomRequest(blue, first), action: terminal('a'.repeat(513)) },
      'Invalid simulation action payload');
    expect((await sendAction(blue, first, terminal('cd /etc'))).result?.cwd).toBe('/etc');

    time = bluePrep.phaseEndsAt;
    const attack = next(blue.client, 'simulation-snapshot') as Promise<SimulationSnapshot>;
    blue.client.emit('get-room-info', roomRequest(blue, first));
    expect((await attack).phase).toBe('attack');
    const outsiderSnapshots = jest.fn();
    otherBlue.client.on('simulation-snapshot', outsiderSnapshots);
    const impact = next(blue.client, 'simulation-snapshot') as Promise<SimulationSnapshot>;
    await sendAction(red, first, incident);
    expect((await impact).requiredServices[0].available).toBe(false);
    expect(outsiderSnapshots).not.toHaveBeenCalled();
    const other = next(otherBlue.client, 'simulation-snapshot') as Promise<SimulationSnapshot>;
    otherBlue.client.emit('get-room-info', roomRequest(otherBlue, second));
    expect((await other).requiredServices[0].available).toBe(true);
    otherBlue.client.off('simulation-snapshot', outsiderSnapshots);

    const replacement = { ...blue, client: await openClient() };
    const restored = next(replacement.client, 'simulation-snapshot') as Promise<SimulationSnapshot>;
    const replaced = next(blue.client, 'session-replaced');
    replacement.client.emit('reconnectPlayer', { credential: blue.credential });
    expect(await replaced).toEqual({ roomId: first });
    expect(await restored).toMatchObject({
      phase: 'attack',
      devices: expect.arrayContaining([expect.objectContaining({ id: 'web-01', terminal: { user: 'operator', cwd: '/etc' } })]),
    });
    await reject(blue, 'simulation-action', { ...roomRequest(blue, first), action: terminal('systemctl start nginx') },
      'Authentication required for simulation action');
    time += 5_000;
    const redUpdate = next(red.client, 'simulation-snapshot') as Promise<SimulationSnapshot>;
    const viewerUpdate = next(viewer.client, 'simulation-snapshot');
    await sendAction(replacement, first, terminal('systemctl start nginx'));
    expect((await redUpdate).objectives?.[0].outcome).toBe('contained');
    await viewerUpdate;
    time = bluePrep.matchEndsAt;
    const final = next(viewer.client, 'simulation-snapshot') as Promise<SimulationSnapshot>;
    await reject(red, 'simulation-action', { ...roomRequest(red, first), action: incident }, 'The match has ended');
    const debrief = await final;
    expect(debrief.phase).toBe('ended');
    expect(debrief.debrief).toMatchObject({ winner: 'blue', recoveryPoints: 10 });
    expect(debrief.events.some(({ message }) => message === 'Recovery verified: Portal interruption')).toBe(true);
  } finally {
    clock.mockRestore();
  }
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
    matchId: expect.stringMatching(/^[0-9a-f-]{36}$/),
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

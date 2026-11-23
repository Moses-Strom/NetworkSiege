import { once, EventEmitter } from 'events';
import { AddressInfo } from 'net';
import path from 'path';
import { io, server } from './index';
import { clearAllMatchRooms, getActiveMatches, lobbyChannel } from './matchManager';
import { SessionManager } from './sessionManager';

type TestClient = EventEmitter & { id: string; disconnect: () => void };

// Use the real client bundled with Socket.IO, using Node's built-in WebSocket.
const connectClient: (url: string, options: { transports: string[] }) => TestClient =
  require(path.join(path.dirname(require.resolve('socket.io/package.json')), 'client-dist/socket.io.js')).io;

const roomId = 'join-test-room';

beforeAll(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
});

afterAll(async () => {
  await io.close();
});

describe.each(['joinRoom', 'join-room'])('%s', (joinEvent) => {
  let client: TestClient;
  let session: ReturnType<SessionManager['createSession']>;
  let sessionManager: SessionManager;

  function nextEvent(event: string): Promise<unknown> {
    return once(client, event, { signal: AbortSignal.timeout(2000) }).then(([data]) => data);
  }

  beforeEach(async () => {
    const { port } = server.address() as AddressInfo;
    client = connectClient(`http://127.0.0.1:${port}`, { transports: ['websocket'] });
    await nextEvent('connect');

    const createSession = jest.spyOn(SessionManager.prototype, 'createSession');
    try {
      const created = nextEvent('session-created');
      client.emit('create-session');
      session = await created as typeof session;
      sessionManager = createSession.mock.contexts[0] as SessionManager;
    } finally {
      createSession.mockRestore();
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
        seed: 'integration-test'
      }
    });
    await created;
  });

  afterEach(() => {
    client?.disconnect();
    sessionManager?.clearAllSessions();
    clearAllMatchRooms();
  });

  async function expectJoined(): Promise<void> {
    const info = nextEvent('room-info');
    client.emit(joinEvent, {
      roomId,
      credential: session.credential,
      playerId: 'client-supplied-id',
      playerName: 'Client supplied name'
    });
    client.emit('get-room-info', { roomId, credential: session.credential });
    await expect(info).resolves.toMatchObject({ roomId, players: [session.playerId] });
    expect(io.sockets.sockets.get(client.id)?.rooms.has(lobbyChannel(roomId))).toBe(true);
    expect(getActiveMatches().get(roomId)?.ownerPlayerId).toBe(session.playerId);
  }

  async function expectRejected(payload: unknown, message: RegExp): Promise<void> {
    const error = nextEvent('error');
    client.emit(joinEvent, payload);
    await expect(error).resolves.toEqual({ message: expect.stringMatching(message) });
    expect([...io.sockets.sockets.get(client.id)!.rooms]).toEqual([client.id]);
    expect([...getActiveMatches().keys()]).toEqual([roomId]);
    expect(getActiveMatches().get(roomId)).toMatchObject({
      players: new Map(),
      ownerPlayerId: session.playerId
    });
  }

  it('joins a lobby using the session identity and preserves the creator as owner', async () => {
    await expectJoined();
  });

  it.each(['invalid', 'expired', 'revoked'])('rejects %s credentials', async (status) => {
    let { credential } = session;
    if (status === 'invalid') {
      credential = 'unknown-credential';
    } else if (status === 'expired') {
      sessionManager.validateSession(credential)!.expiresAt.setTime(Date.now() - 1);
    } else {
      sessionManager.revokeSession(credential);
    }

    await expectRejected({ roomId, credential }, /session/i);
  });

  it('rejects a nonexistent room', async () => {
    await expectRejected({ roomId: 'missing-room', credential: session.credential }, /does not exist/i);
  });

  it.each(['preparation', 'attack', 'ended'] as const)('rejects a first-time join in an %s room', async (phase) => {
    getActiveMatches().get(roomId)!.phase = phase;
    await expectRejected({ roomId, credential: session.credential }, /started or ended/i);
  });

  it('allows an existing member to rejoin after the lobby phase', async () => {
    await expectJoined();
    getActiveMatches().get(roomId)!.phase = 'preparation';
    await io.sockets.sockets.get(client.id)!.leave(lobbyChannel(roomId));
    await expectJoined();
  });

  it.each([null, { roomId, credential: 123 }])('rejects malformed join data (%p)', async (payload) => {
    await expectRejected(payload, /invalid/i);
  });
});

import { spawn } from 'child_process';
import { once } from 'events';
import { Server } from 'http';
import { existsSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { createInterface } from 'readline';
import { ActionEnvelopeSchema, SimulationActionSchema } from '../../shared';
import { MatchManager } from './matchManager';

describe('Backend Server', () => {
  it('should import match manager without errors', () => {
    // This test ensures the module can be imported properly
    expect(MatchManager).toBeDefined();
  });
});

describe('Shared request validation', () => {
  it('accepts the legacy GUID shape and keeps request and action validation strict', () => {
    const request = {
      roomId: 'test',
      credential: 'a'.repeat(64),
      matchId: 'aaaaaaaa-bbbb-ffff-ffff-cccccccccccc',
      action: { kind: 'note', requestId: 'b'.repeat(32), text: '  Keep this note  ' },
    };
    expect(SimulationActionSchema.parse(request)).toEqual({
      ...request, action: { ...request.action, text: 'Keep this note' },
    });
    expect(SimulationActionSchema.safeParse({ ...request, matchId: 'invalid' }).success).toBe(false);
    expect(SimulationActionSchema.safeParse({ ...request, playerId: 'other' }).success).toBe(false);
    expect(SimulationActionSchema.safeParse({ ...request, action: { ...request.action, team: 'blue' } }).success).toBe(false);
  });

  it('preserves string-keyed envelope payloads and rejects non-record payloads', () => {
    const envelope = {
      requestId: 'request', roomId: 'room', actionType: 'action',
      timestamp: new Date(0), payload: { count: 1, flags: [true] },
    };
    expect(ActionEnvelopeSchema.parse(envelope)).toEqual(envelope);
    expect(ActionEnvelopeSchema.safeParse({ ...envelope, payload: [] }).success).toBe(false);
  });
});

describe('Backend startup', () => {
  it('imports the backend without listening', () => {
    const listen = jest.spyOn(Server.prototype, 'listen').mockImplementation(() => {
      throw new Error('Import attempted to start the HTTP listener');
    });

    try {
      const { server } = require('./index') as typeof import('./index');
      expect(server.listening).toBe(false);
    } finally {
      listen.mockRestore();
    }
  });

  it('serves the health route when run directly with a configured port', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'siege-startup-'));
    const child = spawn(process.execPath, [
      '-r', require.resolve('ts-node/register'), path.join(__dirname, 'index.ts')
    ], {
      env: { ...process.env, PORT: '0', SIEGE_DB_PATH: path.join(directory, 'startup.sqlite') },
      stdio: ['ignore', 'pipe', 'inherit'],
      timeout: 10000
    });
    const closed = once(child, 'close');
    const output = createInterface({ input: child.stdout });

    try {
      const [line] = await Promise.race([
        once(output, 'line'),
        closed.then(([code, signal]) => {
          throw new Error(`Backend exited before listening (code: ${code}, signal: ${signal})`);
        })
      ]);
      const match = /^Network Siege backend server running at http:\/\/127\.0\.0\.1:(\d+)$/.exec(line);
      expect(match).not.toBeNull();
      const port = Number(match?.[1]);
      expect(port).toBeGreaterThan(0);
      expect(port).not.toBe(3001);

      const response = await fetch(`http://127.0.0.1:${port}/`, {
        signal: AbortSignal.timeout(5000)
      });
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        message: 'Network Siege Backend is running',
        status: 'healthy'
      });
      expect(response.headers.get('vary')).toContain('Accept');
      if (existsSync(path.join(__dirname, '../../frontend/build/index.html'))) {
        const frontend = await fetch(`http://127.0.0.1:${port}/`, {
          headers: { Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
          signal: AbortSignal.timeout(5000)
        });
        expect(frontend.status).toBe(200);
        expect(frontend.headers.get('content-type')).toContain('text/html');
        await expect(frontend.text()).resolves.toContain('<div id="root">');
      }
    } finally {
      output.close();
      child.kill();
      await closed;
      rmSync(directory, { recursive: true, force: true });
    }
  }, 16000);
});

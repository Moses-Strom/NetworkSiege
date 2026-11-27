import { performance } from 'node:perf_hooks';
import type { Socket } from 'socket.io';
import { CommandError } from './simulation/filesystem';

const defaults = {
  http: [240, 240], packets: [180, 600], admission: [120, 120],
  auth: [30, 30], invitation: [40, 40], recovery: [30, 30], guest: [40, 20],
  room: [6, 3], archive: [30, 30], admin: [15, 15],
  lobby: [40, 60], reattach: [20, 30],
} as const;
type Budget = keyof typeof defaults;
type Bucket = { balance: number; at: number };
const maxKeys = 4096;

export class RequestError extends Error {}

export class RateLimitError extends RequestError {
  constructor(readonly retryAfter: number) {
    super('Too many requests. Wait before trying again.');
  }
}

export function logRequestFailure(operation: string) {
  // Operation names are server constants. Exceptions may contain credentials,
  // SQL parameters, state or host paths and are deliberately excluded.
  console.error('Network Siege request failed', { code: 'internal_error', operation });
}

export function respondToError(socket: Socket, operation: string, error: unknown) {
  if (error instanceof RateLimitError) {
    socket.emit('error', { message: error.message, code: 'rate_limited', retryAfter: error.retryAfter });
  } else if (error instanceof RequestError || error instanceof CommandError) {
    socket.emit('error', { message: error.message });
  } else {
    logRequestFailure(operation);
    socket.emit('error', { message: 'Could not process request', code: 'internal_error' });
  }
}

export function handshakeError(operation: string, error: unknown) {
  if (error instanceof RateLimitError) {
    return Object.assign(new Error(error.message), { data: { code: 'rate_limited', retryAfter: error.retryAfter } });
  }
  if (error instanceof RequestError) return new Error(error.message);
  logRequestFailure(operation);
  return Object.assign(new Error('Could not process request'), { data: { code: 'internal_error' } });
}

export function listen(socket: Socket, event: string, handle: (data: unknown) => void) {
  socket.on(event, (data: unknown) => {
    try { handle(data); }
    catch (error) { respondToError(socket, event, error); }
  });
}

export function address(socket: Socket) {
  return socket.conn?.remoteAddress ?? 'unknown';
}

export class RequestLimits {
  private readonly policies = new Map<Budget, { burst: number; refill: number; keys: Map<string, Bucket>;
    overflow?: Bucket; sweptAt: number }>();

  constructor(env: NodeJS.ProcessEnv = process.env, private readonly now = () => performance.now()) {
    for (const name of Object.keys(defaults) as Budget[]) {
      const variable = `SIEGE_LIMIT_${name.toUpperCase()}`;
      const override = env[variable];
      const [burst, perMinute] = override === undefined ? defaults[name] :
        (/^[1-9]\d{0,4},[1-9]\d{0,4}$/.test(override) ? override.split(',').map(Number) : []);
      if (!burst || !perMinute) throw new Error(`${variable} must be burst,refill-per-minute (1–99999 each)`);
      this.policies.set(name, { burst, refill: perMinute / 60_000, keys: new Map(), sweptAt: 0 });
    }
  }

  take(name: Budget, key: string) {
    const policy = this.policies.get(name)!;
    const { burst, refill, keys } = policy;
    const now = this.now();
    if (now - policy.sweptAt >= 60_000) {
      for (const [id, bucket] of keys) {
        if (bucket.balance + (now - bucket.at) * refill >= burst) keys.delete(id);
      }
      policy.sweptAt = now;
    }
    let bucket = keys.get(key);
    if (!bucket) {
      bucket = { balance: burst, at: now };
      if (keys.size < maxKeys) keys.set(key, bucket);
      else bucket = policy.overflow ??= bucket;
    }
    bucket.balance = Math.min(burst, bucket.balance + (now - bucket.at) * refill);
    bucket.at = now;
    if (bucket.balance < 1) throw new RateLimitError(Math.ceil((1 - bucket.balance) / refill / 1000));
    bucket.balance -= 1;
  }
}

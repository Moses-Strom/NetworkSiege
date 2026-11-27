import { z } from 'zod';
import { inviteHash as token } from './persistence';
import { SessionManager } from './sessionManager';

const recoveryRequest = z.object({ recovery: token, nonce: token });

export function recoverHandshake(sessions: SessionManager, auth: unknown) {
  const parsed = recoveryRequest.safeParse(auth);
  return parsed.success ? sessions.recoverIdentity(parsed.data.recovery, parsed.data.nonce) : undefined;
}

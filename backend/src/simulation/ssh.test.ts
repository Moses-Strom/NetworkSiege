import { root, VirtualFilesystem } from './filesystem';
import { SimulationMatch } from './match';
import { VirtualSsh } from './ssh';

const startedAt = 1_800_000_000_000;

it('requires a recognized synthetic key bound to the right account and a safe authorization file', () => {
  const fs = new VirtualFilesystem('web-01', startedAt);
  const ssh = new VirtualSsh(fs, startedAt, true, false, true, 'key');
  const keyPath = '/home/operator/.ssh/authorized_keys';
  const login = (user = 'operator') => ssh.evaluateManaged(user, 'operations-key', startedAt);
  expect(login().user?.name).toBe('operator');
  expect(login('support').reason).toBe('account or SSH policy denied');
  expect(ssh.evaluateManaged('operator', 'operations-cert', startedAt).reason).toBe('credential unknown on this host');
  fs.chmod('/', keyPath, root, 0o622, startedAt);
  expect(login().reason).toBe('key authorization missing or unsafe');
  fs.chmod('/', keyPath, root, 0o600, startedAt);
  fs.write('/', keyPath, 'virtual-key ops-card', root, startedAt);
  expect(login().reason).toBe('key authorization missing or unsafe');
  expect(ssh.authenticate('operator', 'ops-card')?.name).toBe('operator');
});

it('checks issuer, principal, simulated time, revocation, and active SSH policy independently', () => {
  const fs = new VirtualFilesystem('internal-01', startedAt);
  const ssh = new VirtualSsh(fs, startedAt, false, false, false, 'certificate');
  const login = (now = startedAt) => ssh.evaluateManaged('operator', 'operations-cert', now);
  expect(login().user?.name).toBe('operator');
  expect(login(startedAt - 1).reason).toBe('certificate outside its validity interval');
  expect(login(startedAt + 30 * 60_000 - 1).user?.name).toBe('operator');
  expect(login(startedAt + 30 * 60_000).reason).toBe('certificate outside its validity interval');
  expect(() => ssh.changeTrust('untrust-ca', 'unknown-ca', startedAt)).toThrow('Unsupported');
  ssh.changeTrust('untrust-ca', 'directory-operations-ca', startedAt);
  expect(login().reason).toBe('certificate issuer untrusted');
  ssh.changeTrust('trust-ca', 'directory-operations-ca', startedAt);
  ssh.changeTrust('deny-principal', 'operations-admin', startedAt);
  expect(login().reason).toBe('certificate principal unauthorized');
  ssh.changeTrust('allow-principal', 'operations-admin', startedAt);
  expect(ssh.changeTrust('revoke', 'operations-cert', startedAt)).toBe(true);
  expect(ssh.changeTrust('revoke', 'operations-cert', startedAt + 1)).toBe(false);
  expect(login().reason).toBe('credential revoked');
  ssh.changeTrust('reinstate', 'operations-cert', startedAt);
  ssh.change('operator', '-L', '', startedAt);
  expect(login().reason).toBe('account or SSH policy denied');
  ssh.change('operator', '-U', '', startedAt);
  expect(login().user?.name).toBe('operator');
  fs.write('/', '/etc/ssh/sshd_config', 'PubkeyAuthentication no', root, startedAt);
  expect(login().user?.name).toBe('operator');
  ssh.reload();
  expect(login().reason).toBe('account or SSH policy denied');
});

it('requires the host trust profile on restore and rejects future revocation timestamps', () => {
  const ssh = new VirtualSsh(new VirtualFilesystem('web-01', startedAt), startedAt, true, false, true, 'key');
  const old = new VirtualSsh(new VirtualFilesystem('web-01', startedAt), startedAt, true, false);
  expect(() => old.restore(ssh.snapshot())).toThrow('Invalid managed SSH trust state');
  expect(() => ssh.restore(old.snapshot())).toThrow('Invalid managed SSH trust state');
  ssh.changeTrust('revoke', 'operations-key', startedAt + 1000);
  expect(() => ssh.restore(ssh.snapshot(), startedAt)).toThrow('Invalid managed SSH trust state');
  expect(() => ssh.restore(ssh.snapshot(), startedAt + 1000)).not.toThrow();
});

it('ends managed sessions at the simulated deadline and on account lock', () => {
  const match = new SimulationMatch(startedAt, 35, 'beginner', true, 'managed-ssh', 5, true, true,
    true, false, false, false, false, true, true, true);
  const run = (deviceId: string, command: string) =>
    match.act('blue', 'operator-player', { kind: 'terminal', deviceId, command })!;
  const connect = () => run('soc-01', 'ssh -i operations-key operator@web-01');
  expect(connect().exitCode).toBe(0);
  match.advance(startedAt + 15 * 60_000 - 1);
  expect(run('soc-01', 'hostname').output).toBe('web-01');
  match.advance(startedAt + 15 * 60_000);
  expect(run('soc-01', 'hostname').output).toBe('soc-01');
  expect(run('web-01', 'journalctl -u sshd').output).toContain('session expired');
  expect(connect().exitCode).toBe(0);
  expect(run('web-01', 'sudo usermod -L operator').exitCode).toBe(0);
  expect(run('soc-01', 'hostname').output).toBe('soc-01');
  expect(connect().exitCode).toBe(1);
  expect(run('web-01', 'sudo usermod -U operator').exitCode).toBe(0);
  expect(connect().exitCode).toBe(0);
});

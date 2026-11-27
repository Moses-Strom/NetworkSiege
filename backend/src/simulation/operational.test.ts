import type { Role } from '../../../shared';
import { SimulationMatch, responseWindowMs } from './match';
import { projectSimulation } from './projection';

const start = (seed = 'beta', duration = 1) => new SimulationMatch(1000, duration, 'hard', true, seed, 5);
const view = (match: SimulationMatch, role: Role, id: string = role) => projectSimulation(match, 'test', id, role);
const run = (match: SimulationMatch, command: string, role: 'red' | 'blue' = 'blue',
  deviceId = role === 'red' ? 'red-01' : 'web-01', id: string = role) =>
  match.act(role, id, { kind: 'terminal', deviceId, command })!;
const support = 'ssh -i support-card support@portal.siege.test';
const release = 'ssh -i release-card release@portal.siege.test';

it.each([
  { scenario: 'portal', device: 'web-01', unit: 'nginx', availability: 56, penalty: 1, affected: 1 },
  { scenario: 'enterprise', device: 'internal-01', unit: 'intranet', availability: 58, penalty: 0, affected: 1 },
  { scenario: 'commerce', device: 'db-01', unit: 'catalog-db', availability: 55, penalty: 1, affected: 4 },
])('scores a deterministic idle round and a ten-second service outage in $scenario',
  ({ scenario, device, unit, availability, penalty, affected }) => {
    for (const difficulty of ['beginner', 'intermediate', 'advanced'] as const) {
      const fixture = (seed: string) => new SimulationMatch(1000, 1, difficulty, true, seed, 5, true,
        scenario === 'portal' && difficulty !== 'advanced', true, false, scenario === 'enterprise', scenario === 'commerce');
      for (const seed of ['baseline-a', 'baseline-b', 'baseline-c']) {
        const idle = fixture(seed);
        idle.advance(idle.endsAt);
        const completed = view(idle, 'blue');
        expect(completed.score).toEqual({ blue: 60, red: 0 });
        expect(completed.requiredServices.every(({ uptimePercent }) => uptimePercent === 100)).toBe(true);
      }

      const match = fixture('baseline-a');
      match.advance(match.preparationEndsAt + 5000);
      expect(run(match, `sudo systemctl stop ${unit}`, 'blue', device).exitCode).toBe(0);
      expect(view(match, 'blue').requiredServices.filter(({ available }) => !available)).toHaveLength(affected);
      match.advance(match.preparationEndsAt + 15000);
      expect(run(match, `sudo systemctl start ${unit}`, 'blue', device).exitCode).toBe(0);
      expect(view(match, 'blue').requiredServices.every(({ available }) => available)).toBe(true);
      match.advance(match.endsAt);
      const result = view(match, 'blue');
      expect(result.debrief).toMatchObject({ availabilityPoints: availability, disruptionPoints: penalty });
      expect(result.score).toEqual({ blue: availability - penalty, red: 0 });
      expect(result.requiredServices.filter(({ uptimePercent }) => uptimePercent < 100)
        .map(({ uptimePercent }) => uptimePercent)).toEqual(Array(affected).fill(81.8));
    }
  });

it('scores reachable uptime and charges Blue once for the duration of its own outage', () => {
  const match = new SimulationMatch(1000, 1, 'hard', true, 'beta', 5, true);
  for (const command of ['ufw deny 80', 'ufw allow 80', 'ufw allow 22', 'ufw enable']) {
    expect(run(match, 'sudo ' + command).exitCode).toBe(0);
  }
  expect(view(match, 'blue').devices[0].services).toEqual(expect.arrayContaining([
    expect.objectContaining({ unit: 'nginx', running: true, available: false }),
  ]));
  expect(view(match, 'blue').scoreHistory).toEqual([]);
  match.advance(match.preparationEndsAt + 5000);
  expect(run(match, 'pwd').exitCode).toBe(0);
  match.advance(match.preparationEndsAt + 10000);
  expect(run(match, 'sudo ufw delete deny 80').exitCode).toBe(0);
  expect(view(match, 'red').scoreHistory).toEqual([]);
  expect(view(match, 'spectator').scoreHistory).toBeUndefined();
  match.advance(match.endsAt);
  const result = view(match, 'blue');
  expect(result.debrief).toMatchObject({ availabilityPoints: 56, disruptionPoints: 1, recoveryPoints: 0 });
  expect(result.scoreHistory?.filter(({ category }) => category === 'disruption')).toEqual([
    expect.objectContaining({ points: -1, team: 'blue' }),
  ]);
  expect(result.scoreHistory?.reduce((total, entry) => total + entry.points, 0)).toBe(result.score?.blue);
  expect(result.availabilityHistory).toHaveLength(60);
  expect(result.availabilityHistory?.at(-1)).toMatchObject({ at: match.endsAt, uptime: [81.8, 100, 100] });
  match.advance(match.endsAt + 1000);
  expect(view(match, 'blue')).toEqual(result);
});

it('uses deterministic score checkpoints and restores legacy scoring without rewriting results', () => {
  const config = {
    maxRedPlayers: 1, maxBluePlayers: 1, maxSpectators: 0, durationMinutes: 1,
    difficulty: 'hard', ruleset: 'operational', seed: 'beta', preparationSeconds: 5,
  } as const;
  const fast = new SimulationMatch(1000, 1, 'hard', true, 'beta', 5, true);
  const stepwise = new SimulationMatch(1000, 1, 'hard', true, 'beta', 5, true);
  fast.advance(fast.endsAt);
  for (let time = stepwise.startedAt; time < stepwise.endsAt; time += 1333) stepwise.advance(time);
  stepwise.advance(stepwise.endsAt);
  expect(view(stepwise, 'blue')).toEqual(view(fast, 'blue'));
  const persisted = (match: SimulationMatch) => JSON.parse(JSON.stringify(match.snapshot()));
  expect(view(SimulationMatch.restore(persisted(fast), config, new Map()), 'blue')).toEqual(view(fast, 'blue'));
  const legacy = start();
  legacy.advance(legacy.endsAt);
  expect(persisted(legacy).version).toBe(1);
  const restored = view(SimulationMatch.restore(persisted(legacy), config, new Map()), 'blue');
  expect(restored).toEqual(view(legacy, 'blue'));
  expect(restored.scoreHistory).toBeUndefined();
});

it('keeps discovery and console access per player, with deterministic seeded addresses', () => {
  const match = start();
  expect(view(match, 'red').devices.map(({ id }) => id)).toEqual(['red-01']);
  expect(JSON.stringify(view(match, 'red'))).not.toMatch(/web-01|192\.0\.2\./);
  expect(view(match, 'spectator').devices).toEqual([]);
  expect(view(match, 'blue').devices.map(({ id }) => id)).toEqual(['web-01', 'soc-01']);
  expect(() => run(match, 'pwd', 'red', 'web-01')).toThrow('access denied');
  expect(() => run(match, 'pwd', 'blue', 'dns-01')).toThrow('access denied');
  expect(() => match.act('spectator', 'spectator', { kind: 'terminal', deviceId: 'red-01', command: 'pwd' })).toThrow('access denied');
  expect(run(match, 'dig soc.siege.test', 'red').output).toBe('NXDOMAIN');
  expect(run(match, 'ping 198.51.100.53').output).toContain('1 received');
  expect(view(match, 'blue').devices.map(({ id }) => id)).toContain('dns-01');
  expect(view(match, 'blue', 'teammate').devices.map(({ id }) => id)).not.toContain('dns-01');
  expect(run(match, 'nmap -sn 192.0.2.0/24', 'red').output).toContain('192.0.2.24');
  expect(run(match, 'nmap portal.siege.test', 'red').output).toMatch(/22  open  ssh/);
  expect(view(match, 'red').devices.map(({ id }) => id)).toContain('web-01');
  expect(view(match, 'red', 'teammate').devices.map(({ id }) => id)).toEqual(['red-01']);
  expect(run(start('beta1'), 'dig portal.siege.test', 'red').output).toContain('192.0.2.20');
  expect(run(match, support, 'red').output).toContain('opens in Attack');
});

it('projects intermediate milestones and evaluates only authorized, surfaced evidence for guided Blue', () => {
  const match = new SimulationMatch(1000, 1, 'intermediate', true, 'beta', 5);
  const progress = (role: Role, id: string = role) => view(match, role, id).guidance?.map(({ done }) => done);
  expect(progress('red')).toEqual([false, false, false]);
  expect(progress('spectator')).toBeUndefined();
  expect(run(match, 'nmap -sn invalid-subnet', 'red').exitCode).toBe(1);
  expect(progress('red')).toEqual([false, false, false]);
  expect(run(match, 'nmap portal.siege.test', 'red').exitCode).toBe(0);
  expect(progress('red')).toEqual([true, true, false]);
  for (const command of ['ufw deny 80', 'ufw allow 22', 'ufw logging on', 'ufw enable']) {
    expect(run(match, 'sudo ' + command).exitCode).toBe(0);
  }
  expect(run(match, 'curl http://portal.siege.test', 'red').exitCode).toBe(1);
  expect(progress('red')).toEqual([true, true, false]);
  expect(run(match, 'journalctl -u ufw | grep unrelated').exitCode).toBe(1);
  expect(progress('blue')).toEqual([false, false, false]);
  expect(run(match, 'journalctl -u ufw | grep "UFW BLOCK"').output).toContain('UFW BLOCK');
  expect(progress('blue')).toEqual([false, true, false]);
  expect(progress('blue', 'other-blue')).toEqual([false, false, false]);
  const advanced = new SimulationMatch(1000, 1, 'advanced', true, 'beta', 5);
  expect(run(advanced, 'whoami', 'red').exitCode).toBe(0);
  expect(view(advanced, 'red').guidance).toBeUndefined();
  expect(view(advanced, 'blue').guidance).toBeUndefined();
});

it('uses ordered UFW ingress and egress policy for probes, logs, collection and scoring', () => {
  const match = start();
  for (const command of ['ufw deny 80', 'ufw allow 80', 'ufw allow 22', 'ufw logging on', 'ufw enable']) {
    expect(run(match, 'sudo ' + command).exitCode).toBe(0);
  }
  expect(run(match, 'ufw disable').exitCode).toBe(1);
  expect(view(match, 'blue').requiredServices[0].available).toBe(false);
  expect(run(match, 'curl http://portal.siege.test', 'red').exitCode).toBe(1);
  expect(run(match, 'journalctl -u ufw').output).toContain('[UFW BLOCK]');
  expect(view(match, 'blue').events.some(({ message }) => message.includes('[UFW BLOCK]'))).toBe(true);
  match.advance(match.preparationEndsAt + 10_000);
  expect(run(match, 'sudo ufw delete deny 80').exitCode).toBe(0);
  expect(view(match, 'blue').requiredServices[0].available).toBe(true);
  expect(run(match, 'sudo ufw deny out 53').exitCode).toBe(0);
  expect(run(match, 'dig portal.siege.test').output).toContain('DNS server unavailable');
  expect(view(match, 'blue').requiredServices[2].available).toBe(false);
  expect(run(match, 'sudo ufw delete deny out 53').exitCode).toBe(0);
  match.advance(match.endsAt);
  expect(view(match, 'blue').requiredServices[0]).toMatchObject({ availableMs: 45_000, observedMs: 55_000 });
  expect(view(match, 'blue').debrief).toMatchObject({ availabilityPoints: 56, recoveryPoints: 0, objectivePoints: 0 });
});

it('validates pending SSH settings, enforces effective authentication and key permissions', () => {
  const match = start();
  match.advance(match.preparationEndsAt);
  const rootLogin = () => run(match, 'ssh -i ops-card root@web-01', 'blue', 'soc-01');
  expect(rootLogin().output).toBe('ssh: Permission denied');
  run(match, 'sudo edit /etc/ssh/sshd_config 1 "PermitRootLogin yes"');
  run(match, 'sudo systemctl reload ssh');
  expect(rootLogin().output).toContain('Connected to web-01 as root');
  run(match, 'exit', 'blue', 'soc-01');
  run(match, 'sudo edit /etc/ssh/sshd_config 1 "PermitRootLogin no"');
  run(match, 'sudo systemctl reload ssh');
  expect(run(match, 'ssh -i support-card root@portal.siege.test', 'red').output).toBe('ssh: Permission denied');
  expect(run(match, 'sudo edit /etc/ssh/sshd_config 3 "PasswordAuthentication no"').exitCode).toBe(0);
  expect(run(match, support, 'red').exitCode).toBe(0);
  expect(run(match, 'exit', 'red').exitCode).toBe(0);
  expect(run(match, 'sudo edit /etc/ssh/sshd_config 4 "Port nonsense"').exitCode).toBe(0);
  expect(run(match, 'sudo sshd -t').output).toContain('line 4');
  expect(run(match, 'sudo systemctl reload ssh').exitCode).toBe(1);
  expect(run(match, support, 'red').exitCode).toBe(0);
  run(match, 'exit', 'red');
  run(match, 'sudo edit /etc/ssh/sshd_config 4 "Port 2222"');
  expect(run(match, 'sudo sshd -t').exitCode).toBe(0);
  expect(run(match, 'sudo systemctl restart ssh').exitCode).toBe(0);
  expect(run(match, release, 'red').output).toContain('connection unavailable');
  const onPort = (command: string) => command.replace('ssh ', 'ssh -p 2222 ');
  expect(run(match, onPort(support), 'red').output).toBe('ssh: Permission denied');
  run(match, 'sudo chmod 666 /home/release/.ssh/authorized_keys');
  expect(run(match, onPort(release), 'red').exitCode).toBe(1);
  run(match, 'sudo chmod 600 /home/release/.ssh/authorized_keys');
  run(match, 'sudo chown support /home/release/.ssh/authorized_keys');
  expect(run(match, onPort(release), 'red').exitCode).toBe(1);
  run(match, 'sudo chown release /home/release/.ssh/authorized_keys');
  expect(run(match, onPort(release), 'red').exitCode).toBe(0);
  expect(run(match, 'whoami', 'red').output).toBe('release');
  expect(run(match, 'cat /etc/shadow', 'red').output).toContain('Permission denied');
  expect(run(match, 'ping 198.51.100.53', 'red').exitCode).toBe(1);
  expect(run(match, 'chmod 777 /etc/ssh/sshd_config', 'red').exitCode).toBe(1);
});

it('applies user and group allowlists only after reload, and rejects host command syntax', () => {
  const match = start();
  match.advance(match.preparationEndsAt);
  run(match, 'sudo edit /etc/ssh/sshd_config 0 "AllowUsers support release"');
  run(match, 'sudo edit /etc/ssh/sshd_config 0 "AllowGroups ops"');
  expect(run(match, release, 'red').exitCode).toBe(0);
  run(match, 'exit', 'red');
  run(match, 'sudo systemctl reload ssh');
  expect(run(match, release, 'red').exitCode).toBe(1);
  expect(run(match, support, 'red').exitCode).toBe(0);
  for (const command of ['powershell Get-LocalUser', 'bash -c id', 'pwd; id', 'ping 127.0.0.1', 'curl https://example.org']) {
    expect(run(match, command, 'red').exitCode).toBe(1);
  }
});

it('reassigns a verified exhausted access objective without resetting time or undoing defenses', () => {
  const match = start();
  match.advance(match.preparationEndsAt);
  const deadline = match.endsAt;
  run(match, 'dig portal.siege.test', 'red');
  run(match, 'sudo passwd -l support');
  run(match, 'sudo passwd -l release');
  // Mismatched identities, wrong ports, and a temporary service outage do not qualify.
  run(match, 'ssh -i support-card release@portal.siege.test', 'red');
  run(match, 'ssh -p 2222 -i support-card support@portal.siege.test', 'red');
  run(match, 'sudo systemctl stop ssh');
  run(match, release, 'red');
  run(match, 'sudo systemctl start ssh');
  run(match, support, 'red');
  match.advance(match.now + 3500);
  expect(view(match, 'red').assignedObjective).toBe('account-activity');
  run(match, release, 'red');
  match.advance(match.now + 1000);
  run(match, 'sudo passwd -u release');
  match.advance(match.now + 2500);
  expect(view(match, 'red').objectives?.[1].outcome).toBe('available');
  run(match, 'sudo passwd -l release');
  match.advance(match.now + 3000);
  expect(view(match, 'red')).toMatchObject({ assignedObjective: 'config-drift', matchEndsAt: deadline,
    objectiveNotice: expect.stringContaining('Remaining match time is unchanged') });
  expect(view(match, 'blue').objectiveNotice).toBeUndefined();
  expect(view(match, 'red').objectives?.[1].outcome).toBe('exhausted');
  expect(run(match, release, 'red').exitCode).toBe(1);
  expect(run(match, 'portalctl request-maintenance portal.siege.test', 'red').exitCode).toBe(0);
  expect(view(match, 'blue').requiredServices[0].available).toBe(false);
  run(match, 'sudo portalctl restore');
  match.advance(match.endsAt);
  expect(view(match, 'blue').debrief).toMatchObject({ preventionPoints: 10, availabilityPoints: 60 });
});

it('applies live group changes, account lockout and authorized local recovery', () => {
  const match = start();
  match.advance(match.preparationEndsAt);
  expect(run(match, support, 'red').exitCode).toBe(0);
  expect(run(match, 'cd /tmp', 'red').cwd).toBe('/tmp');
  expect(view(match, 'red').devices.find(({ id }) => id === 'red-01')?.terminal)
    .toMatchObject({ cwd: '/tmp', user: 'support', host: 'web-01' });
  expect(run(match, 'sudo usermod -g users support').exitCode).toBe(0);
  expect(run(match, 'id', 'red').output).toContain('gid=1003(users)');
  expect(run(match, 'sudo systemctl stop nginx', 'red').output).toContain('Permission denied');
  expect(run(match, 'sudo passwd -l support').exitCode).toBe(0);
  expect(run(match, 'sudo sshctl disconnect support').exitCode).toBe(0);
  expect(run(match, support, 'red').output).toBe('ssh: Permission denied');
  expect(run(match, release, 'red').exitCode).toBe(0);
  const legit = 'ssh -i ops-card operator@web-01';
  expect(run(match, legit, 'blue', 'soc-01').exitCode).toBe(0);
  run(match, 'exit', 'blue', 'soc-01');
  run(match, 'sudo edit /etc/ssh/sshd_config 2 "PubkeyAuthentication no"');
  run(match, 'sudo systemctl reload ssh');
  expect(run(match, legit, 'blue', 'soc-01').exitCode).toBe(1);
  run(match, 'sudo edit /etc/sudoers 1 ""');
  expect(run(match, 'sudo systemctl restart ssh').exitCode).toBe(1);
  expect(run(match, 'recovery sudo', 'red').exitCode).toBe(1);
  expect(run(match, 'recovery sudo').exitCode).toBe(0);
  run(match, 'sudo edit /etc/ssh/sshd_config 2 "PubkeyAuthentication yes"');
  run(match, 'sudo systemctl reload ssh');
  expect(run(match, legit, 'blue', 'soc-01').exitCode).toBe(0);
});

it('preserves journal and sensor observations locally when forwarding is interrupted', () => {
  const match = start();
  match.advance(match.preparationEndsAt);
  run(match, 'sudo systemctl start auditd');
  run(match, 'sudo ufw deny out 19532');
  run(match, 'sudo ufw default allow incoming');
  run(match, 'sudo ufw enable');
  run(match, 'ssh -i support-card root@portal.siege.test', 'red');
  expect(run(match, 'sudo cat /var/log/auth.log').output).toContain('Authentication refused for root');
  expect(run(match, 'journalctl -u auditd').output).toContain('authentication policy denied');
  expect(view(match, 'blue').events.some(({ kind }) => kind === 'incident')).toBe(false);
  run(match, 'sudo ufw delete deny out 19532');
  run(match, 'ssh -i support-card root@portal.siege.test', 'red');
  expect(view(match, 'blue').events.filter(({ unit, kind }) => unit === 'auditd' && kind === 'incident')).toHaveLength(1);
  expect(view(match, 'blue').alert).toBeUndefined();
  expect(view(match, 'red').events.some(({ unit }) => unit === 'auditd')).toBe(false);
});

it.each(['nginx', 'portal-auth'])('contains a red %s outage when the affected unit is restored', (unit) => {
  const match = start();
  match.advance(match.preparationEndsAt);
  expect(run(match, support, 'red').exitCode).toBe(0);
  expect(run(match, 'sudo systemctl stop ' + unit, 'red').exitCode).toBe(0);
  expect(view(match, 'red').objectives?.[0].outcome).toBe('pending');
  expect(view(match, 'blue').requiredServices[0].available).toBe(false);
  expect(run(match, 'sudo systemctl start ' + unit).exitCode).toBe(0);
  expect(view(match, 'red').objectives?.[0].outcome).toBe('contained');
  expect(view(match, 'blue').requiredServices[0].available).toBe(true);
  match.advance(match.preparationEndsAt + responseWindowMs);
  expect(view(match, 'red').score?.red).toBe(30); // Only the session remained active.
  run(match, 'sudo ufw deny 22');
  run(match, 'sudo ufw enable');
  expect(view(match, 'red').devices.find(({ id }) => id === 'red-01')?.terminal?.host).toBeUndefined();
  expect(run(match, support, 'red').output).toContain('connection unavailable');
});

it('uses the configured resolver and distinguishes DNS transports in terminal, telemetry and scoring', () => {
  const match = start();
  match.advance(match.preparationEndsAt);
  expect(run(match, 'dig portal.siege.test').exitCode).toBe(0);
  expect(run(match, 'ping 198.51.100.53').exitCode).toBe(0);
  expect(run(match, 'sudo resolverctl set 127.0.0.1').exitCode).toBe(1);
  expect(run(match, 'sudo resolverctl set 198.51.100.99').exitCode).toBe(0);
  expect(run(match, 'cat /etc/resolv.conf').output).toContain('nameserver 198.51.100.99');
  expect(run(match, 'dig portal.siege.test').output).toContain('Virtual DNS server unavailable');
  expect(view(match, 'blue').requiredServices.find(({ id }) => id === 'dns-01/named')?.available).toBe(false);
  expect(run(match, 'ping 198.51.100.53').exitCode).toBe(0);
  expect(run(match, 'sudo resolverctl set 198.51.100.53').exitCode).toBe(0);
  for (const command of ['sudo ufw deny out 53/udp', 'sudo ufw allow out 53',
    'sudo ufw default allow incoming', 'sudo ufw logging on', 'sudo ufw enable']) {
    expect(run(match, command).exitCode).toBe(0);
  }
  expect(run(match, 'dig portal.siege.test').exitCode).toBe(1);
  expect(run(match, 'dig +tcp portal.siege.test').exitCode).toBe(0);
  const dnsScan = run(match, 'nmap 198.51.100.53').output;
  expect(dnsScan).toContain('53  open  dns (tcp)');
  expect(dnsScan).not.toContain('53  open  dns (udp)');
  expect(run(match, 'journalctl -u ufw').output).toContain('[UFW BLOCK] OUT SRC=192.0.2.24 DST=198.51.100.53 PORT=53 PROTO=UDP');
  match.advance(match.now + 1000);
  expect(run(match, 'sudo ufw delete deny out 53/udp').exitCode).toBe(0);
  match.advance(match.now + 1000);
  expect(view(match, 'blue').requiredServices.find(({ id }) => id === 'dns-01/named'))
    .toMatchObject({ available: true, uptimePercent: 50 });
});

it('models profile drift, scheduled reports and isolated match state', () => {
  const match = start('beta', 10);
  const other = start('beta', 10);
  match.advance(match.preparationEndsAt);
  expect(run(match, release, 'red').exitCode).toBe(0);
  expect(run(match, 'portalctl maintenance', 'red').exitCode).toBe(0);
  expect(view(match, 'blue').requiredServices[0].available).toBe(false);
  expect(view(other, 'blue').requiredServices[0].available).toBe(true);
  expect(run(match, 'sudo systemctl restart nginx').exitCode).toBe(0);
  expect(view(match, 'blue').requiredServices[0].available).toBe(false);
  run(match, 'sudo portalctl restore');
  run(match, 'sudo portalctl restrict');
  expect(run(match, 'portalctl maintenance', 'red').exitCode).toBe(1);
  match.advance(300_000);
  expect(run(match, 'journalctl -u cron').output).toContain('Portal report completed');
  run(match, 'sudo edit /etc/crontab 1 ""');
  match.advance(600_000);
  expect(run(match, 'journalctl -u cron').output.split('\n').filter(Boolean)).toHaveLength(1);
});

it('validates staged forwarder changes and exposes missing feeds only to Blue', () => {
  const match = start();
  const state = () => view(match, 'blue').devices.find(({ id }) => id === 'web-01')?.forwarding;
  expect(state()).toBe('connected');
  expect(run(match, 'sudo edit /etc/journal-forwarding.conf 1 "Collector=invalid"').exitCode).toBe(0);
  expect(run(match, 'sudo systemctl reload journal-forwarding').exitCode).toBe(1);
  expect(state()).toBe('connected');
  expect(run(match, 'sudo edit /etc/journal-forwarding.conf 1 "Collector=198.51.100.99"').exitCode).toBe(0);
  expect(run(match, 'sudo systemctl reload journal-forwarding').exitCode).toBe(0);
  expect(state()).toBe('unreachable');
  expect(view(match, 'blue').monitoringOnline).toBe(true);
  expect(run(match, 'sudo systemctl stop nginx').exitCode).toBe(0);
  expect(run(match, 'journalctl -u nginx').output).toContain('nginx stopped by root');
  expect(view(match, 'blue').events.some(({ message }) => message.includes('nginx stopped'))).toBe(false);
  expect(run(match, 'sudo edit /etc/journal-forwarding.conf 1 "Collector=198.51.100.60"').exitCode).toBe(0);
  expect(run(match, 'sudo systemctl reload journal-forwarding').exitCode).toBe(0);
  expect(state()).toBe('connected');
  expect(run(match, 'sudo systemctl start nginx').exitCode).toBe(0);
  expect(view(match, 'blue').events.some(({ message }) => message.includes('nginx started'))).toBe(true);
  expect(view(match, 'blue').events.some(({ message }) => message.includes('nginx stopped'))).toBe(false);
  expect(view(match, 'red').devices.every(({ forwarding }) => forwarding === undefined)).toBe(true);
  expect(view(match, 'spectator').devices.every(({ forwarding }) => forwarding === undefined)).toBe(true);
});

it('inspects actual listeners and changes group access under virtual permissions', () => {
  const match = start();
  expect(run(match, 'touch notes').exitCode).toBe(0);
  expect(run(match, 'chgrp deploy notes').exitCode).toBe(1);
  expect(run(match, 'sudo chgrp nonexistent notes').exitCode).toBe(1);
  expect(run(match, 'sudo chgrp deploy notes').exitCode).toBe(0);
  expect(run(match, 'stat notes').output).toContain('operator:deploy');
  expect(run(match, 'ping 198.51.100.53').exitCode).toBe(0);
  const listeners = () => run(match, 'ss -lntu', 'blue', 'dns-01').output;
  expect(listeners()).toContain('udp   UNCONN *:53');
  expect(listeners()).toContain('tcp   LISTEN *:53');
  expect(run(match, 'sudo systemctl stop named', 'blue', 'dns-01').exitCode).toBe(0);
  expect(listeners()).not.toContain('*:53');
});

it('recreates seeded profiles and varies topology, monitoring, and account policy', () => {
  const generate = (seed: string, profile: 'beginner' | 'intermediate' | 'advanced') =>
    new SimulationMatch(1000, 1, profile, true, seed, 5);
  const conditions = (match: SimulationMatch) => ({
    segments: match.network.segments,
    addresses: [...match.network.hosts.values()].map(({ interfaces }) => interfaces),
    webSensor: match.network.available('web-01', 'web-01/auditd'),
    dnsFeed: match.network.forwardingStatus('dns-01')
  });
  const first = generate('beta', 'intermediate');
  expect(conditions(generate('beta', 'intermediate'))).toEqual(conditions(first));
  const other = generate('alpha', 'intermediate');
  expect([conditions(first).webSensor, conditions(first).dnsFeed])
    .not.toEqual([conditions(other).webSensor, conditions(other).dnsFeed]);
  const beginner = generate('beta', 'beginner');
  const advanced = generate('beta', 'advanced');
  expect(conditions(beginner)).toMatchObject({ dnsFeed: 'connected', webSensor: true });
  expect(conditions(advanced)).toMatchObject({ segments: expect.arrayContaining([expect.objectContaining({ id: 'telemetry' })]) });
  expect(advanced.network.forwardingStatus('web-01')).toBe('connected');
  expect(advanced.network.available('web-01', 'soc-01/sshd')).toBe(false);
  expect(JSON.stringify(view(advanced, 'red'))).not.toContain('telemetry');
  advanced.advance(advanced.preparationEndsAt);
  expect(run(advanced, support, 'red').exitCode).toBe(1);
  expect(run(advanced, release, 'red').exitCode).toBe(0);
});

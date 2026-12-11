import { randomUUID } from 'node:crypto';
import type { MatchConfig, Role } from '../../../shared';
import { SimulationMatch, responseWindowMs } from './match';
import { projectSimulation } from './projection';
import { accessLifetimeMs, reviewPath } from './portalAccess';

const config: MatchConfig = {
  maxRedPlayers: 2, maxBluePlayers: 1, maxSpectators: 1, durationMinutes: 2,
  seed: 'review', preparationSeconds: 5, difficulty: 'beginner', scenario: 'portal-access-v1',
};
const red = randomUUID();
const teammate = randomUUID();
const blue = randomUUID();
const players = new Map<string, { role: Role }>([[red, { role: 'red' }], [teammate, { role: 'red' }], [blue, { role: 'blue' }]]);
const newMatch = () => new SimulationMatch(1000, config.durationMinutes, config.difficulty, true, config.seed, 5,
  true, true, true, false, false, false, true);
const run = (match: SimulationMatch, command: string, who = red, deviceId = who === blue ? 'web-01' : 'red-01') =>
  match.act(who === blue ? 'blue' : 'red', who, { kind: 'terminal', deviceId, command })!;
const login = (match: SimulationMatch, identity = 'release', who = red) =>
  run(match, `ssh -i ${identity}-card ${identity}@web-01`, who);

function investigate(match: SimulationMatch, who = red) {
  const brief = run(match, 'cat brief', who);
  const name = /portal-[a-f0-9]+\.siege\.test/.exec(brief.output)![0];
  expect(run(match, 'dig ' + name, who).exitCode).toBe(0);
  expect(run(match, 'nmap ' + name, who).output).toContain('22  open  ssh (tcp)');
  expect(run(match, 'curl http://' + name, who).output).toContain('Review service 0.9');
}

it('requires player-specific discovery and evidence and grants one tab a restricted identity', () => {
  const match = newMatch();
  expect(projectSimulation(match, 'room', red, 'red').devices.map(({ id }) => id)).toEqual(['red-01']);
  match.advance(6000);
  expect(login(match).exitCode).toBe(1);
  expect(run(match, 'ping web-01').exitCode).toBe(0);
  expect(login(match).exitCode).toBe(1);
  expect(() => run(match, 'whoami', red, 'web-01')).toThrow('Virtual console access denied');
  investigate(match);
  expect(login(match, 'release', teammate).exitCode).toBe(1);
  expect(login(match).exitCode).toBe(0);
  expect(match.incidents[0].outcome).toBe('available');
  const tab = randomUUID();
  match.act('red', red, { kind: 'terminal-open', deviceId: 'red-01', sessionId: tab });
  expect(match.console(red, tab)).toMatchObject({ user: 'operator' });
  expect(match.console(red, tab).host).toBeUndefined();
  expect(run(match, 'cat /etc/shadow').output).toContain('Permission denied');
  expect(run(match, 'sudo systemctl stop nginx').output).toContain('Permission denied');
  expect(run(match, 'portalctl request-maintenance web-01').exitCode).toBe(1);
  expect(run(match, 'cat ../release/../../' + reviewPath.slice(1)).output).toContain('Internal review');
  expect(match.incidents[0].outcome).toBe('pending');
});

it('checks the support route independently and prevents both paths through verified policy', () => {
  const match = newMatch();
  investigate(match);
  run(match, 'sudo portalctl restrict', blue);
  match.advance(6000);
  expect(login(match, 'support').exitCode).toBe(1);
  expect(login(match).exitCode).toBe(0);
  run(match, 'exit');
  expect(run(match, 'sudo chmod 600 ' + reviewPath, blue).exitCode).toBe(0);
  expect(login(match).exitCode).toBe(1);
  match.advance(8999);
  expect(match.incidents[0].outcome).toBe('available');
  match.advance(9000);
  expect(match.incidents[0].outcome).toBe('exhausted');
  expect(match.portalMetrics?.preventionAt).toBe(9000);
  expect(login(match).exitCode).toBe(1);
  match.advance(match.endsAt);
  expect(match.competition?.getScore(true).preventionPoints).toBe(10);
});

it('keeps separate local and central evidence and revokes or removes access on live policy changes', () => {
  const match = newMatch();
  investigate(match);
  match.advance(6000);
  expect(run(match, 'sudo systemctl stop journal-forwarding', blue).exitCode).toBe(0);
  expect(login(match, 'support').exitCode).toBe(0);
  expect(match.events.find(({ unit }) => unit === 'session-audit')).toMatchObject({ collected: false });
  expect(match.detectionAlerts()).toEqual([]);
  expect(run(match, 'sudo systemctl start journal-forwarding', blue).exitCode).toBe(0);
  expect(run(match, 'cat ' + reviewPath).exitCode).toBe(0);
  match.advance(8000);
  expect(run(match, 'sudo usermod -g users support', blue).exitCode).toBe(0);
  expect(run(match, 'cat ' + reviewPath).output).toContain('Permission denied');
  expect(match.incidents[0].outcome).toBe('contained');
  expect(match.portalMetrics).toMatchObject({ firstContainmentAt: 8000, impactMs: 2000 });
  expect(run(match, 'sudo usermod -L support', blue).exitCode).toBe(0);
  expect(match.console(red, 'red-01').host).toBeUndefined();
  expect(login(match).exitCode).toBe(0);
  expect(match.detectionAlerts()).toEqual([expect.objectContaining({ rule: 'restricted-session' })]);
  expect(run(match, 'sudo ip link set dev eth0 down', blue).exitCode).toBe(0);
  expect(match.console(red, 'red-01').host).toBeUndefined();
  expect(login(match).exitCode).toBe(1);
});

it('restores the objective and expiration, and credits completion once', () => {
  const match = newMatch();
  investigate(match);
  match.advance(6000);
  expect(login(match).exitCode).toBe(0);
  expect(run(match, 'cat ' + reviewPath).exitCode).toBe(0);
  const restored = SimulationMatch.restore(JSON.parse(JSON.stringify(match.snapshot())), config, players);
  expect(run(restored, 'sudo cat /etc/shadow').exitCode).toBe(1);
  restored.advance(6000 + responseWindowMs);
  expect(restored.incidents[0].outcome).toBe('completed');
  restored.advance(6000 + accessLifetimeMs);
  expect(restored.console(red, 'red-01').host).toBeUndefined();
  expect(login(restored).exitCode).toBe(0);
  run(restored, 'cat ' + reviewPath);
  restored.advance(restored.endsAt);
  expect(restored.competition?.getScore(true).objectivePoints).toBe(30);
  expect(restored.portalMetrics?.impactMs).toBe(accessLifetimeMs);
});

it('expires an unfinished hold at the original round deadline', () => {
  const match = newMatch();
  investigate(match);
  match.advance(match.endsAt - 1000);
  expect(login(match).exitCode).toBe(0);
  expect(run(match, 'tail -n 1 ' + reviewPath).exitCode).toBe(0);
  match.advance(match.endsAt + 100_000);
  expect(match.incidents[0].outcome).toBe('expired');
  expect(match.portalMetrics?.impactMs).toBe(1000);
  expect(match.competition?.getScore(true).objectivePoints).toBe(0);
});

it('distinguishes a lost support dependency from a disabled sensor', () => {
  const match = newMatch();
  investigate(match);
  expect(login(match, 'support').exitCode).toBe(1);
  match.advance(6000);
  expect(run(match, 'sudo systemctl stop portal-auth', blue).exitCode).toBe(0);
  expect(login(match, 'support').exitCode).toBe(1);
  expect(run(match, 'sudo systemctl stop auditd', blue).exitCode).toBe(0);
  expect(login(match).exitCode).toBe(0);
  expect(match.events.some(({ unit }) => unit === 'session-audit')).toBe(false);
  expect(match.detectionAlerts()).toEqual([]);
  expect(run(match, 'sudo systemctl start portal-auth', blue).exitCode).toBe(0);
  expect(match.events.some(({ message }) => message.includes('Portal authentication recovered'))).toBe(true);
});

it.each([
  [false, false, 'web-01'],
  [true, false, 'internal-01'],
  [false, true, 'web-01'],
] as const)('credits proactive hardening without Red attempts (%s, %s)', (enterprise, commerce, releaseHost) => {
  const match = new SimulationMatch(1000, 1, 'beginner', true, 'default-access', 5,
    true, !enterprise && !commerce, true, false, enterprise, commerce, false, true);
  expect(run(match, 'sudo portalctl restrict', blue).exitCode).toBe(0);
  expect(run(match, 'sudo chmod 600 ' + reviewPath, blue, releaseHost).exitCode).toBe(0);
  match.advance(9000);
  expect(match.portalMetrics?.firstAccessAt).toBeUndefined();
  expect(match.incidents[0].outcome).toBe('available');
  match.advance(match.endsAt);
  expect(match.incidents[0].outcome).toBe('exhausted');
  expect(match.portalMetrics).toMatchObject({ routesHardened: 2, preventionAt: match.endsAt });
  expect(match.competition?.getScore(true).preventionPoints).toBe(10);
});

it('withdraws proactive recognition if Blue reopens access before the deadline', () => {
  const match = new SimulationMatch(1000, 1, 'advanced', true, 'default-access', 5,
    true, false, true, false, false, false, false, true);
  expect(run(match, 'sudo chmod 600 ' + reviewPath, blue).exitCode).toBe(0);
  match.advance(9000);
  expect(run(match, 'sudo chmod 640 ' + reviewPath, blue).exitCode).toBe(0);
  match.advance(match.endsAt);
  expect(match.portalMetrics?.preventionAt).toBeUndefined();
  expect(match.competition?.getScore(true).preventionPoints).toBe(0);
});

it.each([
  [false, false, 'portal-auth'],
  [true, false, 'portal-auth'],
  [false, true, 'checkout'],
] as const)('validates the integrated support route against its service dependency (%s, %s)', (enterprise, commerce, unit) => {
  const match = new SimulationMatch(1000, 1, 'beginner', true, 'default-access', 5,
    true, !enterprise && !commerce, true, false, enterprise, commerce, false, true);
  const hostname = /[a-z]+-[a-f0-9]+\.siege\.test/.exec(run(match, 'cat brief').output)![0];
  expect(run(match, 'curl http://' + hostname).output).toContain('support-card');
  expect(run(match, 'nmap ' + hostname).output).toContain('open  ssh');
  match.advance(6000);
  expect(login(match, 'support').exitCode).toBe(0);
  expect(run(match, 'cat ' + reviewPath).exitCode).toBe(0);
  expect(match.incidents[0].outcome).toBe('pending');
  expect(run(match, 'sudo systemctl stop ' + unit, blue).exitCode).toBe(0);
  expect(match.console(red, 'red-01').host).toBeUndefined();
  expect(match.incidents[0].outcome).toBe('contained');
  expect(login(match, 'support').exitCode).toBe(1);
});

import { SimulationMatch, responseWindowMs } from './match';
import { projectSimulation } from './projection';
import { portal, collector } from './network';

const make = (difficulty: 'normal' | 'hard' = 'normal') => new SimulationMatch(1000, 1, difficulty);
const run = (match: SimulationMatch, command: string, deviceId = 'web-01', id = 'blue') =>
  match.act('blue', id, { kind: 'terminal', deviceId, command })!;
const view = (match: SimulationMatch, role: 'red' | 'blue' | 'spectator') =>
  projectSimulation(match, 'room', role, role);

it('uses exact phase deadlines and measures required availability only in Attack', () => {
  const match = make();
  expect(() => match.act('red', 'red', { kind: 'incident', incidentId: 'web-disruption' })).toThrow('open in Attack');
  expect(run(match, 'systemctl stop portal-auth').exitCode).toBe(0);
  expect(view(match, 'blue').requiredServices.map(({ available }) => available)).toEqual([false, false, true]);
  expect(run(match, 'systemctl status nginx').output).toContain('Application check: unavailable');
  expect(run(match, 'systemctl status portal-auth')).toMatchObject({ exitCode: 3, output: expect.stringContaining('inactive') });
  expect(match.advance(match.preparationEndsAt - 1)).toBe(false);
  expect(match.advance(match.preparationEndsAt + 10_000)).toBe(true);
  expect(match.phase).toBe('attack');
  expect(run(match, 'systemctl start portal-auth').exitCode).toBe(0);
  expect(match.advance(match.endsAt + 10_000)).toBe(true);
  expect(match.now).toBe(match.endsAt);
  expect(view(match, 'blue').requiredServices.map(({ availableMs, observedMs }) => [availableMs, observedMs]))
    .toEqual([[35_000, 45_000], [35_000, 45_000], [45_000, 45_000]]);
  expect(view(match, 'blue').score).toEqual({ blue: 51, red: 0 });
  expect(() => run(match, 'pwd')).toThrow('The match has ended');
  expect(match.advance(match.preparationEndsAt)).toBe(false);
});

it('records actual incidents, contains them during the response window, and prevents repeated credit', () => {
  const match = make();
  const start = match.preparationEndsAt;
  match.advance(start);
  match.act('red', 'red', { kind: 'incident', incidentId: 'web-disruption' });
  expect(view(match, 'blue').alert).toBeDefined();
  expect(view(match, 'blue').events.some(({ message }) => message.includes('stopped unexpectedly'))).toBe(true);
  expect(view(match, 'red').requiredServices[0].available).toBe(false);
  expect(run(match, 'tail /var/log/syslog', 'soc-01').output).toContain('stopped unexpectedly');
  match.advance(start + 5_000);
  expect(run(match, 'systemctl restart nginx').exitCode).toBe(0);
  expect(view(match, 'red').objectives?.[0].outcome).toBe('contained');
  expect(view(match, 'red').requiredServices[0].available).toBe(true);
  expect(view(match, 'blue').alert).toBeUndefined();
  expect(() => match.act('red', 'red', { kind: 'incident', incidentId: 'web-disruption' })).toThrow('already been used');
  run(match, 'systemctl restart nginx');
  match.advance(match.endsAt);
  const debrief = view(match, 'spectator');
  expect(debrief.score).toEqual({ blue: 68, red: 0 });
  expect(debrief.debrief).toMatchObject({ winner: 'blue', availabilityPoints: 58, recoveryPoints: 10, objectivePoints: 0 });
  expect(debrief.events.filter(({ message }) => message.startsWith('Recovery verified'))).toHaveLength(1);
  expect(debrief.devices.every(({ terminal }) => !terminal)).toBe(true);
});

it('applies preconditions, distinguishes hard mode, and separates private objective state from telemetry', () => {
  const match = make('hard');
  expect(run(match, 'portalctl restrict').exitCode).toBe(0);
  expect(run(match, 'cat /etc/portal.conf').output).toContain('access_profile=restricted');
  match.advance(match.preparationEndsAt);
  expect(() => match.act('red', 'red', { kind: 'incident', incidentId: 'config-drift' })).toThrow('prerequisites');
  expect(() => match.act('red', 'red', { kind: 'incident', incidentId: 'web-disruption' })).toThrow('prerequisites');
  expect(view(match, 'red').requiredServices[0].available).toBe(true);
  expect(() => match.act('blue', 'blue', { kind: 'incident', incidentId: 'web-disruption' })).toThrow('red team');
  expect(() => match.act('red', 'red', { kind: 'terminal', deviceId: 'web-01', command: 'pwd' })).toThrow('blue team');
  expect(() => match.act('spectator', 'viewer', { kind: 'terminal', deviceId: 'web-01', command: 'pwd' })).toThrow('blue team');
  match.act('red', 'red', { kind: 'incident', incidentId: 'account-activity' });
  match.advance(match.preparationEndsAt + responseWindowMs);
  expect(view(match, 'red').objectives?.[1].outcome).toBe('completed');
  expect(view(match, 'red').score).toEqual({ red: 30 });
  expect(view(match, 'red').devices.map(({ id }) => id)).toEqual(['web-01']);
  expect(view(match, 'spectator').objectives).toBeUndefined();
  const blue = view(match, 'blue');
  expect(blue.alert).toBeUndefined();
  expect(blue.guidance).toBeUndefined();
  expect(blue.objectives).toBeUndefined();
  expect(blue.score?.red).toBeUndefined();
  expect(blue.events.some(({ kind }) => kind === 'objective')).toBe(false);
  expect(blue.events.some(({ message }) => message.includes('Unexpected session'))).toBe(true);
  expect(run(match, 'portalctl clear-session').exitCode).toBe(0);
  expect(view(match, 'red').objectives?.[1].outcome).toBe('completed');
});

it('models configuration drift and collection gaps without losing the local journal', () => {
  const match = make();
  run(match, 'systemctl stop systemd-journal-remote', 'soc-01');
  expect(match.network.service(collector).startedAt).toBeNull();
  expect(view(match, 'blue').monitoringOnline).toBe(false);
  expect(view(match, 'blue').events.some(({ deviceId }) => deviceId === 'web-01')).toBe(true);
  match.advance(match.preparationEndsAt);
  match.act('red', 'red', { kind: 'incident', incidentId: 'config-drift' });
  expect(match.network.service(portal).startedAt).not.toBeNull();
  expect(view(match, 'red').requiredServices[0].available).toBe(false);
  expect(run(match, 'journalctl -u nginx').output).toContain('profile applied');
  expect(run(match, 'cat /etc/portal.conf').output).toContain('application_profile=maintenance');
  expect(run(match, 'journalctl -u nginx', 'soc-01').output).toBe('');
  run(match, 'systemctl start systemd-journal-remote', 'soc-01');
  expect(view(match, 'blue').monitoringOnline).toBe(true);
  run(match, 'portalctl restore');
  expect(run(match, 'journalctl -u nginx', 'soc-01').output).toContain('profile restored');
  expect(view(match, 'blue').events.some(({ message }) => message.includes('profile applied'))).toBe(false);
  expect(view(match, 'red').requiredServices[0].available).toBe(true);
});

it('preserves teammate and device terminal contexts independently and resolves deadline ties', () => {
  const match = make();
  expect(run(match, 'cd /etc').cwd).toBe('/etc');
  expect(run(match, 'pwd', 'dns-01').cwd).toBe('/home/operator');
  expect(run(match, 'pwd', 'web-01', 'teammate').cwd).toBe('/home/operator');
  match.advance(match.endsAt - responseWindowMs);
  match.act('red', 'red', { kind: 'incident', incidentId: 'account-activity' });
  match.advance(match.endsAt - 1);
  match.act('red', 'red', { kind: 'incident', incidentId: 'config-drift' });
  match.advance(match.endsAt);
  expect(view(match, 'red').objectives?.map(({ outcome }) => outcome)).toEqual(['available', 'completed', 'expired']);
});

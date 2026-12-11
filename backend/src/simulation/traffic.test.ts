import { terminalOutputLimit } from '../../../shared';
import type { MatchConfig } from '../../../shared';
import { SimulationMatch } from './match';
import { projectSimulation } from './projection';
import { TrafficLedger, trafficLimits, trafficRetention, trafficSnapshot } from './traffic';

const start = 1_800_000_000_000;
const red = '0f490a07-bc4a-485e-b95a-881e32fd6ba9';
const otherRed = '0f490a07-bc4a-485e-b95a-881e32fd6ba8';
const blue = '3c3d5bb1-3df5-48b6-90c0-16daf67b8727';
const config: MatchConfig = {
  difficulty: 'beginner', durationMinutes: 2, preparationSeconds: 5, seed: 'traffic-test',
  maxRedPlayers: 2, maxBluePlayers: 1, maxSpectators: 1, accessRules: 2, trafficRules: 1,
};
const make = (scenario?: MatchConfig['scenario'], difficulty = config.difficulty, duration = config.durationMinutes) =>
  new SimulationMatch(start, duration, difficulty, true, config.seed, 5, true, !scenario && difficulty !== 'advanced', true,
    false, scenario === 'corporate-enterprise', scenario === 'e-commerce', false, true, true);
const run = (match: SimulationMatch, command: string, who = red, deviceId = who === blue ? 'web-01' : 'red-01') =>
  match.act(who === blue ? 'blue' : 'red', who, { kind: 'terminal', command, deviceId })!;

it.each([undefined, 'corporate-enterprise', 'e-commerce'] as const)('produces deterministic traffic from %s business operations', (scenario) => {
  const opening = make(scenario);
  const partitioned = make(scenario);
  opening.advance(start + 41_000);
  for (const elapsed of [2500, 7500, 20_000, 40_000, 41_000]) partitioned.advance(start + elapsed);
  const state = opening.network.traffic!.snapshot();
  expect(partitioned.network.traffic!.snapshot()).toEqual(state);
  const apps = state.flows.map(({ application }) => application);
  expect(apps).toEqual(expect.arrayContaining(['dns', 'http', 'ssh', 'journal']));
  if (scenario === 'corporate-enterprise') expect(apps).toContain('auth');
  if (scenario === 'e-commerce') {
    expect(opening.network.commerce!.snapshot().committed).toBe(1);
    expect(state.flows.filter(({ transaction }) => transaction === 1).map(({ application }) => application).sort())
      .toEqual(['database', 'dns', 'http', 'http', 'inventory', 'mail']);
  }
});

it('correlates collected SSH refusals and derives a pattern only from retained sensor coverage', () => {
  const match = make();
  const network = match.network;
  const web = network.getHost('web-01');
  const record = () => network.observeTraffic({ at: match.now, sshAuthentication: 'refused' },
    'dns-01', web, 'ssh', 22, 'tcp', 'denied');
  expect(record()).toMatch(/^SSH-\d+$/);
  const second = record();
  expect(match.monitoredTraffic()!.find(({ correlation }) => correlation === second)?.pattern).toBeUndefined();
  const third = record();
  expect(match.monitoredTraffic()!.find(({ correlation }) => correlation === third)).toMatchObject({
    sshAuthentication: 'refused', encrypted: true, pattern: 'Repeated SSH refusals',
    service: 'web-01/sshd', details: { kind: 'service', operation: 'authentication' },
  });
  expect(run(match, 'sudo systemctl stop auditd', blue).exitCode).toBe(0);
  expect(record()).toBeUndefined();
  expect(match.monitoredTraffic()!.filter(({ pattern }) => pattern).length).toBe(1);
});

it('records DNS answers and negative responses from the virtual resolver and observable HTTP request details', () => {
  const match = make();
  const name = /[a-z]+-[a-f0-9]+\.siege\.test/.exec(run(match, 'cat brief').output)![0];
  expect(run(match, 'dig +tcp ' + name.toUpperCase() + '.').exitCode).toBe(0);
  expect(run(match, 'dig missing.siege.test').output).toContain('NXDOMAIN');
  expect(run(match, 'curl http://' + name).exitCode).toBe(0);
  let history = match.network.traffic!.snapshot().flows;
  expect(history).toEqual(expect.arrayContaining([
    expect.objectContaining({ transport: 'tcp', status: 'completed', elapsedMs: expect.any(Number),
      details: { kind: 'dns', name, type: 'A', response: 'NOERROR', answer: expect.any(String), ttl: 60 } }),
    expect.objectContaining({ transport: 'udp', details: { kind: 'dns', name: 'missing.siege.test', type: 'A', response: 'NXDOMAIN' } }),
    expect.objectContaining({ application: 'http', service: 'web-01/nginx', details: {
      kind: 'http', method: 'GET', host: name, path: '/', response: 200,
    } }),
  ]));
  match.network.service('dns-01/named').startedAt = null;
  expect(run(match, 'dig ' + name).output).toContain('server unavailable');
  history = match.network.traffic!.snapshot().flows;
  expect(history).toEqual(expect.arrayContaining([expect.objectContaining({ status: 'unavailable',
    details: { kind: 'dns', name, type: 'A', response: 'NO_RESPONSE' } })]));
  expect(run(match, 'curl https://' + name).exitCode).toBe(1);
  expect(history.some(({ destination }) => destination.port === 443)).toBe(false);
});

it('labels repeated routed policy denials only when an available sensor actually collected them', () => {
  const match = make();
  const name = /[a-z]+-[a-f0-9]+\.siege\.test/.exec(run(match, 'cat brief').output)![0];
  run(match, 'dig ' + name);
  expect(run(match, 'sudo ufw deny in 80/tcp', blue).exitCode).toBe(0);
  expect(run(match, 'sudo ufw enable', blue).exitCode).toBe(0);
  for (let attempt = 0; attempt < 3; attempt++) expect(run(match, 'curl http://' + name).exitCode).toBe(1);
  expect(match.monitoredTraffic()!.at(-1)).toMatchObject({ pattern: 'Repeated policy denials', policyDenied: true });
  const observations = match.monitoredTraffic()!.filter((flow) => flow.policyDenied).length;
  expect(run(match, 'sudo systemctl stop auditd', blue).exitCode).toBe(0);
  expect(run(match, 'curl http://' + name).exitCode).toBe(1);
  expect(match.monitoredTraffic()!.filter((flow) => flow.policyDenied)).toHaveLength(observations);
});

it('scopes finite captures to the authorized console, active interface and originating player', () => {
  const match = make();
  match.advance(start + 7_500);
  const name = /[a-z]+-[a-f0-9]+\.siege\.test/.exec(run(match, 'cat brief').output)![0];
  expect(run(match, 'dig ' + name).exitCode).toBe(0);
  expect(run(match, 'curl http://' + name).exitCode).toBe(0);
  expect(run(match, 'tcpdump -i eth0 udp port 53 -c 1').output).toMatch(/out UDP .* DNS completed/);
  expect(run(match, 'tcpdump -i eth0 tcp').output).toMatch(/out TCP .* HTTP completed/);
  expect(run(match, 'tcpdump -i eth0 tcp', otherRed).output).toBe('No matching virtual traffic observed.');
  expect(run(match, 'tcpdump -i eth9').exitCode).toBe(1);
  expect(run(match, 'tcpdump -i eth0 -c 25').output).toContain('See help tcpdump');
  expect(run(match, 'tcpdump -i eth0 tcp udp').exitCode).toBe(1);
  expect(run(match, 'tcpdump -i eth0 udp dst port 53 --since 1 -c 1 --summary').output)
    .toMatch(/Virtual capture summary: 1 flow/);
  expect(run(match, 'tcpdump -i eth0 udp src port 53').output).toBe('No matching virtual traffic observed.');
  expect(run(match, 'tcpdump -i eth0 udp dst port 53 dst port 80').exitCode).toBe(1);
  match.advance(start + 9_000);
  expect(run(match, 'tcpdump -i eth0 udp dst port 53 --since 1').output).toBe('No matching virtual traffic observed.');
  expect(run(match, 'tcpdump -i eth0', blue).output).toContain('permission denied');
  expect(run(match, 'sudo tcpdump -i eth0 port 80 tcp', blue).output).toMatch(/in TCP .* HTTP completed/);
  expect(run(match, 'ping 192.0.2.60', blue).exitCode).toBe(0);
  expect(run(match, 'sudo tcpdump -i eth1 host 192.0.2.60', blue, 'soc-01').output).toContain('in ICMP');
  expect(run(match, 'sudo tcpdump -i eth1 icmp dst host 192.0.2.60', blue, 'soc-01').output).toContain('in ICMP');
  expect(run(match, 'sudo tcpdump -i eth0 host 192.0.2.60', blue, 'soc-01').output).toBe('No matching virtual traffic observed.');
  expect(projectSimulation(match, 'room', red, 'red').monitoredTraffic).toBeUndefined();
  expect(projectSimulation(match, 'room', red, 'red').observedTraffic).toEqual(expect.arrayContaining([
    expect.objectContaining({ application: 'dns', destinationPort: 53, status: 'completed' }),
    expect.objectContaining({ application: 'http', destinationPort: 80, status: 'completed' }),
  ]));
  expect(projectSimulation(match, 'room', otherRed, 'red').observedTraffic).toBeUndefined();
  expect(projectSimulation(match, 'room', blue, 'blue').observedTraffic).toBeUndefined();
  expect(projectSimulation(match, 'room', otherRed, 'spectator').terminalCommands).toBeUndefined();
});

it('forwards only live sensor observations and retains a local view during a collector outage', () => {
  const match = make();
  match.advance(start + 7_500);
  const name = /[a-z]+-[a-f0-9]+\.siege\.test/.exec(run(match, 'cat brief').output)![0];
  expect(run(match, 'curl http://' + name).exitCode).toBe(0);
  const baseline = match.monitoredTraffic()!.length;
  expect(baseline).toBeGreaterThan(0);
  expect(run(match, 'sudo systemctl stop auditd', blue).exitCode).toBe(0);
  expect(projectSimulation(match, 'room', blue, 'blue').devices.find(({ id }) => id === 'web-01')?.trafficSensor).toBe('offline');
  expect(run(match, 'curl http://' + name).exitCode).toBe(0);
  expect(match.monitoredTraffic()).toHaveLength(baseline);
  expect(run(match, 'sudo systemctl start auditd', blue).exitCode).toBe(0);
  expect(run(match, 'sudo systemctl stop systemd-journal-remote', blue, 'soc-01').exitCode).toBe(0);
  expect(projectSimulation(match, 'room', blue, 'blue').devices.find(({ id }) => id === 'web-01')?.trafficSensor)
    .toBe('forwarding unavailable');
  expect(run(match, 'curl http://' + name).exitCode).toBe(0);
  expect(match.monitoredTraffic()).toHaveLength(baseline);
  expect(run(match, 'sudo tcpdump -i eth0 port 80 tcp -c 1', blue).output).toContain('HTTP completed');
  expect(run(match, 'sudo systemctl start systemd-journal-remote', blue, 'soc-01').exitCode).toBe(0);
  expect(run(match, 'sudo detectctl disable traffic-failure', blue, 'soc-01').exitCode).toBe(0);
  expect(run(match, 'sudo systemctl stop nginx', blue).exitCode).toBe(0);
  expect(run(match, 'curl http://' + name).exitCode).toBe(1);
  expect(match.monitoredTraffic()!.at(-1)).toMatchObject({ application: 'http', status: 'unavailable' });
  expect(match.detectionAlerts()?.some(({ rule }) => rule === 'traffic-failure')).toBe(false);
  expect(run(match, 'sudo systemctl start nginx', blue).exitCode).toBe(0);
  expect(run(match, 'curl http://' + name).exitCode).toBe(0);
  expect(run(match, 'sudo detectctl enable traffic-failure', blue, 'soc-01').exitCode).toBe(0);
  expect(run(match, 'sudo systemctl stop nginx', blue).exitCode).toBe(0);
  expect(run(match, 'curl http://' + name).exitCode).toBe(1);
  expect(match.detectionAlerts()).toEqual(expect.arrayContaining([expect.objectContaining({ rule: 'traffic-failure' })]));
  expect(run(match, 'sudo systemctl start nginx', blue).exitCode).toBe(0);
  expect(run(match, 'curl http://' + name).exitCode).toBe(0);
  expect(match.monitoredTraffic()!.at(-1)).toMatchObject({ application: 'http', status: 'completed' });
});

it('applies firewall and link changes to traffic and commerce outcomes', () => {
  const match = make('e-commerce');
  expect(run(match, 'sudo ufw allow in 8080/tcp', blue, 'orders-01').exitCode).toBe(0);
  expect(run(match, 'sudo ufw deny out 5432/tcp', blue, 'orders-01').exitCode).toBe(0);
  expect(run(match, 'sudo ufw enable', blue, 'orders-01').exitCode).toBe(0);
  match.advance(start + 36_000);
  expect(match.network.commerce!.snapshot().committed).toBe(0);
  expect(match.monitoredTraffic()).toEqual(expect.arrayContaining([
    expect.objectContaining({ correlation: 'SHOP-1', service: 'web-01/nginx', status: 'unavailable',
      details: expect.objectContaining({ method: 'POST', path: '/checkout' }) }),
  ]));
  expect(match.events.some(({ message }) => message.includes('could not complete checkout · SHOP-1'))).toBe(true);
  expect(run(match, 'sudo tcpdump -i eth0 tcp port 80', blue).output).not.toContain('SHOP-1');
  const related = match.network.traffic!.snapshot().flows.filter(({ transaction }) => transaction === 1);
  expect(related.find(({ application }) => application === 'database')).toMatchObject({ status: 'unavailable', path: [] });
  expect(related.some(({ application }) => application === 'mail')).toBe(false);
  expect(run(match, 'sudo ufw delete deny out 5432/tcp', blue, 'orders-01').exitCode).toBe(0);
  match.advance(start + 66_000);
  expect(match.network.commerce!.snapshot().committed).toBe(1);
  expect(run(match, 'sudo ip link set dev eth0 down', blue, 'db-01').exitCode).toBe(0);
  match.advance(start + 96_000);
  expect(match.network.commerce!.snapshot().committed).toBe(1);
  expect(run(match, 'sudo tcpdump -i eth0', blue, 'db-01').exitCode).toBe(1);
});

it('applies validated virtual checkout configuration to traffic and commerce outcomes', () => {
  const match = make('e-commerce');
  const editor = run(match, 'sudo nano /etc/checkout.conf', blue).editor!;
  const save = (text: string) => match.act('blue', blue, { kind: 'terminal', deviceId: 'web-01', command: 'nano',
    editorSave: { id: editor.id, text } })!;
  expect(editor.text).toBe('AcceptOrders=yes');
  expect(save('AcceptOrders=maybe').exitCode).toBe(1);
  expect(save('AcceptOrders=no').exitCode).toBe(0);
  match.advance(start + 36_000);
  expect(match.network.commerce!.snapshot().committed).toBe(0);
  const refused = match.network.traffic!.snapshot().flows.filter(({ transaction }) => transaction === 1);
  expect(refused.map(({ application }) => application)).toEqual(['dns', 'http']);
  expect(refused.at(-1)?.details).toMatchObject({ method: 'POST', path: '/checkout', response: 503 });
  expect(save('AcceptOrders=yes').exitCode).toBe(0);
  match.advance(start + 66_000);
  expect(match.network.commerce!.snapshot().committed).toBe(1);
  expect(match.monitoredTraffic()).toEqual(expect.arrayContaining([
    expect.objectContaining({ correlation: 'SHOP-2', service: 'web-01/nginx', status: 'completed',
      details: expect.objectContaining({ path: '/checkout', response: 201 }) }),
  ]));
  expect(match.events.some(({ message }) => message.includes('notification delivered · SHOP-2'))).toBe(true);
});

it('bounds deployment retention and restores across both smaller and larger windows', () => {
  const match = make('corporate-enterprise', 'advanced', 5);
  expect(run(match, 'sudo systemctl start auditd', blue).exitCode).toBe(0);
  match.advance(match.endsAt);
  const original = match.network.traffic!.snapshot();
  const small = trafficRetention({ SIEGE_TRAFFIC_FLOWS: '0', SIEGE_TRAFFIC_COLLECTED: '8',
    SIEGE_TRAFFIC_CAPTURE_ROWS: 'invalid', SIEGE_TRAFFIC_RED_EVIDENCE: '999' });
  expect(small).toEqual({ capture: 16, monitoring: 8, command: 24, evidence: 48 });
  const smaller = new TrafficLedger(small);
  const restored = trafficSnapshot.parse(original);
  smaller.restore(restored, match.network.hosts, start, match.now);
  expect(smaller.snapshot().flows).toEqual(original.flows.slice(-16));
  expect(smaller.snapshot().central).toEqual(original.central.slice(-8));
  const larger = new TrafficLedger(trafficLimits);
  larger.restore(trafficSnapshot.parse(smaller.snapshot()), match.network.hosts, start, match.now);
  const network = match.network;
  network.traffic = larger;
  network.observeTraffic({ at: match.now }, 'web-01', network.getHost('dns-01'), 'journal', 19532, 'tcp', 'completed');
  expect(larger.snapshot().flows).toHaveLength(17);
  const again = new TrafficLedger(trafficLimits);
  expect(() => again.restore(trafficSnapshot.parse(larger.snapshot()), network.hosts, start, match.now)).not.toThrow();
});

it('keeps tools available at every difficulty while advancing only verified player guidance', () => {
  for (const difficulty of ['beginner', 'intermediate', 'advanced'] as const) {
    const match = make(undefined, difficulty);
    expect(run(match, 'help traffic').output).toContain('tcpdump');
    expect(run(match, 'help next').output).toContain({
      beginner: 'Inspect your virtual workstation', intermediate: 'Establish what is visible', advanced: 'disabled',
    }[difficulty]);
    expect(run(match, 'help next').output).not.toMatch(/\.siege\.test|card|192\.0\.2/);
    if (difficulty === 'beginner') {
      run(match, 'whoami');
      expect(run(match, 'help next').output).toContain('Identify another virtual device');
      expect(run(match, 'help next', otherRed).output).toContain('Inspect your virtual workstation');
    }
  }
});

it.each([undefined, 'corporate-enterprise', 'e-commerce'] as const)('lists supported commands across difficulties in %s', (scenario) => {
  function names(match: SimulationMatch, who: string, host?: string) {
    const first = run(match, 'HELP ALL', who, host).output;
    const pages = Number(first.match(/page 1 of (\d+)/)?.[1]);
    expect(pages).toBeGreaterThan(0);
    const output = [first];
    for (let page = 2; page <= pages; page++) output.push(run(match, `help All ${page}`, who, host).output);
    expect(output.every((page) => page.length <= terminalOutputLimit)).toBe(true);
    const commands = [...output.join('\n').matchAll(/^  ([\w-]+) +—/gm)].map(([, command]) => command);
    expect(new Set(commands).size).toBe(commands.length);
    for (const command of commands) expect(run(match, 'man ' + command, who, host).exitCode).toBe(0);
    return commands.sort();
  }
  const beginner = make(scenario);
  const redCommands = names(beginner, red);
  const blueCommands = names(beginner, blue);
  for (const difficulty of ['intermediate', 'advanced'] as const) {
    expect(names(make(scenario, difficulty), red)).toEqual(redCommands);
    expect(names(make(scenario, difficulty), blue)).toEqual(blueCommands);
  }
  expect(redCommands).toEqual(expect.arrayContaining(['nano', 'ssh', 'tcpdump', 'help', 'man']));
  expect(blueCommands).toEqual(expect.arrayContaining(['apt', 'nano', 'usermod', 'sshctl']));
  expect(blueCommands.includes('shopctl')).toBe(scenario === 'e-commerce');
  expect(blueCommands).not.toContain('rpm');
  if (scenario === 'corporate-enterprise') {
    const rpm = names(beginner, blue, 'internal-01');
    expect(rpm).toEqual(expect.arrayContaining(['rpm', 'dnf']));
    expect(rpm).not.toContain('apt');
    expect(run(beginner, 'rpm -qa', blue, 'internal-01').exitCode).toBe(0);
    expect(run(beginner, 'apt list --installed', blue, 'internal-01').exitCode).toBe(1);
  }
  expect(names(beginner, blue, 'soc-01')).toContain('detectctl');
});

it('bounds independently retained capture and central records and excludes history from the debrief', () => {
  const match = make('corporate-enterprise', 'advanced', 30);
  expect(run(match, 'sudo systemctl start auditd', blue).exitCode).toBe(0);
  match.advance(start + 1_800_000);
  const state = match.network.traffic!.snapshot();
  expect(state.flows).toHaveLength(trafficLimits.capture);
  expect(state.central).toHaveLength(trafficLimits.monitoring);
  expect(state.central[0].id).toBeLessThan(state.flows[0].id);
  expect(projectSimulation(match, 'room', blue, 'blue').monitoredTraffic).toBeUndefined();
});

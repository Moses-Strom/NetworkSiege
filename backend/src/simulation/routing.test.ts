import { collector, VirtualNetwork } from './network';
import { SimulationMatch } from './match';
import { projectSimulation } from './projection';
import { compareDebianVersions } from './packages';

test('collector link state controls forwarding, survives restore, and can be recovered', () => {
  const network = new VirtualNetwork(1000, true, 'beta', 'beginner');
  network.enableDualHomedCollector();
  network.enableRouting();
  const soc = network.getHost('soc-01');
  expect(network.forwardingStatus('web-01')).toBe('connected');
  network.configureInterface(soc, ['link', 'set', 'dev', 'eth0', 'down']);
  expect(network.forwardingStatus('web-01')).toBe('unreachable');
  expect(network.available('web-01', collector, '192.0.2.60')).toBe(true);

  const restored = new VirtualNetwork(1000, true, 'beta', 'beginner');
  restored.restore(JSON.parse(JSON.stringify(network.snapshot())), 1000);
  expect(restored.forwardingStatus('web-01')).toBe('unreachable');
  restored.configureInterface(restored.getHost('soc-01'), ['link', 'set', 'dev', 'eth0', 'up']);
  expect(restored.forwardingStatus('web-01')).toBe('connected');
});

test('chooses a more specific route and requires a valid return path', () => {
  const network = new VirtualNetwork(1000, true, 'beta', 'beginner');
  network.enableDualHomedCollector();
  network.enableRouting();
  const soc = network.getHost('soc-01');
  const web = network.getHost('web-01');
  const address = web.interfaces[0].address;
  const route = [address + '/32', 'via', '198.51.100.1', 'dev', 'eth0'];
  expect(network.sourceAddress(soc.id, web, address)).toBe('192.0.2.60');
  network.configureInterface(soc, ['route', 'add', ...route]);
  expect(network.sourceAddress(soc.id, web, address)).toBe('198.51.100.60');
  network.configureInterface(web, ['route', 'del', 'default', 'via', '192.0.2.1', 'dev', 'eth0']);
  expect(network.reachable(soc.id, web)).toBe(false);
  network.configureInterface(soc, ['route', 'del', ...route]);
  expect(network.reachable(soc.id, web)).toBe(true);
  expect(() => network.configureInterface(soc, ['route', 'add', 'default', 'via', '192.0.2.2', 'dev', 'eth1']))
    .toThrow('Gateway does not belong');
});

test('shares address and interface filtering across service and forwarding checks', () => {
  const network = new VirtualNetwork(1000, true, 'beta', 'beginner');
  network.enableDualHomedCollector();
  network.enableRouting();
  const soc = network.getHost('soc-01');
  const web = network.getHost('web-01');
  const rule = ['deny', 'in', 'on', 'eth0', 'from', web.interfaces[0].address, 'to', '198.51.100.60', 'port', '19532', 'proto', 'tcp'];
  soc.firewall.configure(['default', 'allow', 'incoming']);
  soc.firewall.configure(rule, ['eth0', 'eth1']);
  soc.firewall.configure(['enable']);
  expect(network.forwardingStatus(web.id)).toBe('unreachable');
  expect(network.available(web.id, collector, '192.0.2.60')).toBe(true);
  soc.firewall.configure(['delete', ...rule], ['eth0', 'eth1']);
  expect(network.forwardingStatus(web.id)).toBe('connected');
  expect(() => network.configureInterface(soc, ['addr', 'replace', web.interfaces[0].address + '/24', 'dev', 'eth1'])).toThrow('already assigned');
  network.configureInterface(soc, ['addr', 'del', '192.0.2.60/24', 'dev', 'eth1']);
  expect(network.available(web.id, collector, '192.0.2.60')).toBe(false);
  network.configureInterface(soc, ['addr', 'add', '192.0.2.61/24', 'dev', 'eth1']);
  expect(network.available(web.id, collector, '192.0.2.61')).toBe(true);
});

test.each([
  ['1:9.2p1-2+deb12u2', '1:9.2p1-2+deb12u3', -1],
  ['1:1.0-1', '2.0-1', 1],
  ['1.0~rc1-1', '1.0-1', -1],
  ['1.0-1ubuntu0.10', '1.0-1ubuntu0.9', 1],
  ['1.002', '1.2-0', 0],
])('compares Debian versions %s and %s', (left, right, expected) => {
  expect(compareDebianVersions(left, right)).toBe(expected);
});

test('patching requires authorization, repository access, restart and successful verification', () => {
  const match = new SimulationMatch(1000, 1, 'beginner', true, 'beta', 5, true, true, true);
  const blue = (command: string, deviceId = 'web-01') =>
    match.act('blue', 'blue', { kind: 'terminal', deviceId, command })!;
  const checked = (command: string, deviceId?: string) => expect(blue(command, deviceId).exitCode).toBe(0);
  const red = (command: string) => match.act('red', 'red', { kind: 'terminal', deviceId: 'red-01', command })!;
  expect(red('sudo ip link set dev eth0 down').exitCode).toBe(1);
  expect(red('patchctl status').exitCode).toBe(1);
  expect(blue('apt update').output).toMatch(/administrator/);
  expect(blue('patchctl status', 'soc-01').output).toMatch(/Remediated/);
  checked('ping 198.51.100.53');
  checked('sudo ip link set dev eth0 down', 'dns-01');
  expect(blue('sudo apt update').output).toMatch(/repository is unreachable/);
  expect(blue('curl http://portal.siege.test').exitCode).toBe(1);
  checked('curl http://' + match.network.getHost('web-01').interfaces[0].address);
  checked('sudo ip link set dev eth0 up', 'dns-01');
  checked('sudo apt update');
  checked('sudo apt-mark hold openssh-client');
  expect(blue('sudo apt upgrade').output).toMatch(/Held package/);
  checked('sudo apt-mark unhold openssh-client');
  checked('sudo apt upgrade');
  expect(blue('patchctl verify').exitCode).toBe(1);
  checked('sudo systemctl reload sshd');
  expect(blue('patchctl status').output).toMatch(/restart pending/);
  checked('sudo systemctl restart sshd');
  checked('patchctl verify');
  checked('patchctl verify');
  const guidance = projectSimulation(match, 'test', 'blue', 'blue').guidance;
  expect(guidance?.at(-1)).toMatchObject({ done: true });
  match.advance(match.endsAt);
  expect(projectSimulation(match, 'test', 'blue', 'blue').debrief?.recoveryPoints).toBe(10);
});

test('denied Red probes cannot reveal an address changed by Blue', () => {
  const match = new SimulationMatch(1000, 1, 'beginner', true, 'beta', 5, true, true, true);
  const probe = () => match.act('red', 'red', { kind: 'terminal', deviceId: 'red-01', command: 'curl http://web-01' })!;
  expect(probe().exitCode).toBe(0);
  for (const command of ['sudo ip addr replace 192.0.2.77/24 dev eth0', 'sudo systemctl stop nginx']) {
    expect(match.act('blue', 'blue', { kind: 'terminal', deviceId: 'web-01', command })?.exitCode).toBe(0);
  }
  expect(probe().exitCode).toBe(1);
  expect(JSON.stringify(projectSimulation(match, 'test', 'red', 'red'))).not.toContain('192.0.2.77');
});

import type { MatchConfig } from '../../../shared';
import { compareRpmVersions, jammyCurl, nobleSudo, rockyOpenSsh } from './advisories';
import { SimulationMatch } from './match';
import { compareDebianVersions, PackageInventory } from './packages';
import { projectSimulation } from './projection';

const config: MatchConfig = {
  scenario: 'corporate-enterprise', ruleset: 'operational', difficulty: 'beginner',
  durationMinutes: 1, preparationSeconds: 5, seed: 'enterprise',
  maxRedPlayers: 1, maxBluePlayers: 1, maxSpectators: 0,
};

function exercise(difficulty: MatchConfig['difficulty'] = 'beginner') {
  return new SimulationMatch(1000, 1, difficulty, true, config.seed, 5, true, false, true, false, true);
}

it('uses release-specific Debian and RPM version ordering, including Rocky vendor builds', () => {
  for (const advisory of [jammyCurl, nobleSudo]) {
    expect(compareDebianVersions(advisory.previous, advisory.fixed)).toBeLessThan(0);
    expect(new PackageInventory(false, advisory).fixedBuild(advisory.fixed)).toBe(true);
  }
  expect(compareRpmVersions('1:1.0-1', '0:9.9-9')).toBeGreaterThan(0);
  expect(compareRpmVersions('1.0~rc1-1', '1.0-1')).toBeLessThan(0);
  expect(compareRpmVersions('1.0^git1-1', '1.0-1')).toBeGreaterThan(0);
  expect(compareRpmVersions('1.0^git1-1', '1.0.1-1')).toBeLessThan(0);
  expect(compareRpmVersions('1.001-10', '1.1-9')).toBeGreaterThan(0);
  const inventory = new PackageInventory(false, rockyOpenSsh);
  expect(inventory.fixedBuild(rockyOpenSsh.previous)).toBe(false);
  expect(inventory.fixedBuild(rockyOpenSsh.alternateFixes![0])).toBe(true);
  expect(inventory.fixedBuild(rockyOpenSsh.fixed)).toBe(true);
  expect(compareRpmVersions(rockyOpenSsh.alternateFixes![0], rockyOpenSsh.fixed)).toBeLessThan(0);
});

it('stages package transactions by release and keeps RPM activation distinct from installation', () => {
  const connected = () => true;
  const unreachable = () => false;
  for (const advisory of [jammyCurl, nobleSudo]) {
    const inventory = new PackageInventory(false, advisory);
    expect(() => inventory.run('apt', ['update'], false, 1000, connected)).toThrow('virtual administrator');
    expect(() => inventory.run('apt', ['update'], true, 1000, unreachable)).toThrow('unreachable');
    expect(inventory.run('apt', ['update'], true, 1000, connected)).toContain(advisory.suite);
    expect(() => inventory.run('apt', ['install', '--only-upgrade', 'unknown'], true, 1000, connected)).toThrow('Unsupported');
    expect(inventory.run('apt', ['install', '--only-upgrade', advisory.package], true, 1001, connected)).toContain(advisory.fixed);
    expect(inventory.verify(1002)).toBe(true);
    expect(inventory.claimCredit()).toBe(true);
    expect(inventory.claimCredit()).toBe(false);
  }
  for (const args of [['update', '--security'], ['upgrade', 'openssh-server']]) {
    const inventory = new PackageInventory(false, rockyOpenSsh);
    expect(inventory.run('rpm', ['-qa'], false, 1000, unreachable)).toContain('openssh-clients');
    expect(inventory.run('dnf', ['list', 'installed'], false, 1000, unreachable)).toContain(rockyOpenSsh.previous);
    expect(inventory.run('dnf', ['check-update'], false, 1000, connected)).toContain(rockyOpenSsh.fixed);
    expect(inventory.run('dnf', ['updateinfo', 'list'], false, 1000, connected)).toContain('Security');
    expect(inventory.run('dnf', ['updateinfo', 'info'], false, 1000, connected)).toContain(rockyOpenSsh.url);
    expect(() => inventory.run('dnf', args, false, 1000, connected)).toThrow('virtual administrator');
    expect(() => inventory.run('dnf', args, true, 1000, unreachable)).toThrow('unreachable');
    expect(inventory.run('dnf', args, true, 1001, connected)).toContain('sshd restart required');
    expect(inventory.runtimeVersion).toBe(rockyOpenSsh.previous);
    expect(inventory.verify(1001)).toBe(false);
    inventory.serviceStarted(1002);
    expect(inventory.runtimeVersion).toBe(rockyOpenSsh.fixed);
    expect(inventory.verify(1002)).toBe(true);
  }
});

it('shares routed return paths, listener bindings, DNS dependencies, and monitoring paths', () => {
  const match = exercise();
  const blue = '00000000-0000-4000-8000-000000000001';
  const run = (deviceId: string, command: string) => match.act('blue', blue, { kind: 'terminal', deviceId, command })!;
  const { network } = match;
  const intranet = 'internal-01/intranet';
  expect(match.availability.status(network).every(({ available }) => available)).toBe(true);
  expect(run('internal-01', 'ss -lntu').output).toContain('192.0.2.151:80');
  expect(run('internal-01', 'sudo ip addr add 192.0.2.152/25 dev eth0').exitCode).toBe(0);
  expect(run('internal-01', 'sudo ip addr add 192.0.2.152/25 dev eth0').exitCode).toBe(1);
  expect(network.available('employee-01', intranet, '192.0.2.152')).toBe(true);
  expect(network.available('employee-01', 'internal-01/sshd')).toBe(false);
  expect(network.available('admin-01', 'internal-01/sshd')).toBe(true);
  expect(run('internal-01', 'sudo ip route del default via 192.0.2.129 dev eth0').exitCode).toBe(0);
  expect(network.available('employee-01', intranet, '192.0.2.152')).toBe(false);
  expect(run('internal-01', 'sudo ip route add default via 192.0.2.129 dev eth0').exitCode).toBe(0);
  expect(run('edge-01', 'sudo systemctl stop routing').exitCode).toBe(0);
  expect(network.forwardingStatus('web-01')).toBe('unreachable');
  expect(network.available('employee-01', intranet)).toBe(false);
  expect(run('edge-01', 'sudo systemctl start routing').exitCode).toBe(0);
  expect(network.forwardingStatus('web-01')).toBe('connected');
  expect(run('web-01', 'sudo resolverctl set 198.51.100.54').exitCode).toBe(0);
  expect(network.available('employee-01', 'web-01/nginx')).toBe(false);
  expect(network.available('employee-01', intranet)).toBe(true);
  const recovered = SimulationMatch.restore(match.snapshot(), config, new Map([[blue, { role: 'blue' as const }]]));
  expect(recovered.network.available('employee-01', intranet, '192.0.2.152')).toBe(true);
  expect(recovered.network.available('employee-01', 'web-01/nginx')).toBe(false);
  expect(() => SimulationMatch.restore(match.snapshot(), { ...config, scenario: undefined }, new Map())).toThrow();
});

it('uses different difficulty conditions and keeps live topology and package data role-scoped', () => {
  const beginner = exercise('beginner');
  const intermediate = exercise('intermediate');
  const advanced = exercise('advanced');
  expect(beginner.network.forwardingStatus('directory-01')).toBe('connected');
  expect(intermediate.network.forwardingStatus('directory-01')).toBe('stopped');
  expect(advanced.network.portalAccess).toBe('restricted');
  expect(beginner.network.packageExposure('web-01')).toContain('SOCKS5');
  expect(advanced.network.packageExposure('web-01')).toContain('direct connection');
  expect(projectSimulation(advanced, 'test', 'blue', 'blue').guidance).toBeUndefined();
  const red = projectSimulation(beginner, 'test', 'red', 'red');
  expect(red.devices.map(({ id }) => id)).toEqual(['red-01']);
  expect(red.events.every(({ kind }) => kind === 'phase')).toBe(true);
  expect(projectSimulation(beginner, 'test', 'observer', 'spectator').devices).toEqual([]);
});

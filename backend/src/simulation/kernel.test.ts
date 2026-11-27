import { assessKernel, virtualRebootMs } from './kernel';
import { SimulationMatch } from './match';
import { projectSimulation } from './projection';

function exercise(kernel = true, difficulty: 'beginner' | 'intermediate' | 'advanced' = 'beginner') {
  const match = new SimulationMatch(1000, 1, difficulty, true, 'beta', 5, true, difficulty !== 'advanced', true, kernel);
  const blue = (command: string, deviceId = 'web-01') =>
    match.act('blue', 'blue', { kind: 'terminal', deviceId, command })!;
  const view = () => projectSimulation(match, 'kernel', 'blue', 'blue');
  return { match, blue, view };
}

test.each([
  ['bookworm', 'amd64', '6.1.76-1', 'Vulnerable'],
  ['bookworm', 'amd64', '6.1.85-1', 'Fixed'],
  ['bookworm', 'arm64', '6.1.85-1', 'Unknown'],
  ['bullseye', 'amd64', '6.1.76-1', 'Unknown'],
  ['bookworm', 'amd64', '6.1.70-1', 'Unknown'],
  ['bookworm', 'amd64', '6.1.85-1~bpo11+1', 'Unknown'],
])('assesses %s %s %s as %s', (release, arch, version, expected) => {
  expect(assessKernel(release, arch, version)).toBe(expected);
});

test('stages the metapackage and verifies only after an authorized reboot and service recovery', () => {
  const { match, blue, view } = exercise();
  expect(blue('uname -r').output).toBe('6.1.0-18-amd64');
  expect(blue('reboot').exitCode).toBe(1);
  expect(blue('sudo shutdown now').exitCode).toBe(1);
  expect(blue('sudo apt install linux-image-amd64').exitCode).toBe(1);
  expect(blue('sudo apt update').exitCode).toBe(0);
  expect(blue('apt list --upgradable').output).toContain('linux-image-amd64/bookworm-security 6.1.85-1');
  expect(blue('apt-cache policy linux-image-6.1.0-20-amd64').output).toContain('Installed: (none)\n  Candidate: 6.1.85-1');
  expect(blue('sudo apt install linux-image-amd64').output).toContain('Reboot required');
  expect(blue('dpkg -l').output).toMatch(/linux-image-6.1.0-18-amd64.*6.1.76-1[\s\S]*linux-image-6.1.0-20-amd64.*6.1.85-1/);
  expect(blue('uname -r').output).toBe('6.1.0-18-amd64');
  expect(blue('patchctl status kernel').output).toContain('Fixed image installed; reboot pending');
  expect(blue('patchctl status').output).toContain('Vulnerable and unpatched');
  expect(blue('patchctl verify kernel').exitCode).toBe(1);
  expect(view().guidance?.slice(-2).map(({ done }) => done)).toEqual([true, false]);

  match.advance(match.preparationEndsAt);
  const red = (command: string) => match.act('red', 'red', { kind: 'terminal', deviceId: 'red-01', command })!;
  expect(red('ssh -i support-card support@portal.siege.test').exitCode).toBe(0);
  expect(red('reboot').exitCode).toBe(1);
  const deadline = match.now + virtualRebootMs;
  expect(blue('sudo shutdown -r now').exitCode).toBe(0);
  expect(match.nextDeadline).toBe(deadline);
  expect(red('hostname').output).toBe('red-01');
  expect(view().requiredServices.every(({ available }) => !available)).toBe(true);
  match.advance(deadline - 1);
  expect(match.network.getHost('web-01').online).toBe(false);
  match.advance(deadline);
  expect(blue('uname -a').output).toContain('6.1.0-20-amd64 Debian 6.1.85-1');
  expect(view().requiredServices.every(({ available }) => available)).toBe(true);
  expect(blue('patchctl verify kernel').exitCode).toBe(0);
  expect(blue('patchctl verify kernel').exitCode).toBe(0);
  expect(view().guidance?.at(-1)?.done).toBe(true);
  expect(view().events).toEqual(expect.arrayContaining([
    expect.objectContaining({ at: deadline, message: 'Customer portal recovered after reboot' }),
  ]));
  match.advance(match.endsAt);
  expect(view().requiredServices[0]).toMatchObject({ observedMs: 55_000, availableMs: 50_000 });
  expect(view().debrief?.disruptionPoints).toBe(0);
  expect(view().scoreHistory?.filter(({ description }) => description.includes('Kernel maintenance'))).toEqual([
    expect.objectContaining({ points: 10 }),
  ]);
});

test('honors disabled startup units and leaves the console available to recover invalid configuration', () => {
  const { match, blue, view } = exercise();
  expect(blue('sudo apt update').exitCode).toBe(0);
  expect(blue('sudo apt upgrade').output).toMatch(/sshd restart required[\s\S]*Reboot required/);
  expect(blue('sudo systemctl disable nginx').exitCode).toBe(0);
  expect(blue('sudo edit /etc/journal-forwarding.conf 1 Invalid').exitCode).toBe(0);
  expect(blue('sudo reboot').exitCode).toBe(0);
  match.advance(match.now + virtualRebootMs);
  expect(blue('patchctl status').output).toContain('Remediated');
  expect(blue('patchctl status kernel').output).toContain('startup failures in journal-forwarding');
  expect(blue('patchctl verify kernel').exitCode).toBe(1);
  expect(view().requiredServices[0].available).toBe(false);
  expect(blue('sudo systemctl enable nginx').exitCode).toBe(0);
  expect(blue('sudo systemctl start nginx').exitCode).toBe(0);
  expect(blue('patchctl verify kernel').exitCode).toBe(0);
  expect(match.events.find(({ message }) => message.includes('Startup failed'))).toMatchObject({ collected: false });
});

test('manual reboots retain the self-disruption penalty and old snapshots have no kernel finding', () => {
  const { match, blue, view } = exercise();
  match.advance(match.preparationEndsAt);
  expect(blue('sudo reboot').exitCode).toBe(0);
  match.advance(match.endsAt);
  expect(view().debrief?.disruptionPoints).toBeGreaterThan(0);
  expect(view().debrief?.recoveryPoints).toBe(0);
  const legacy = exercise(false);
  const config = { durationMinutes: 1, preparationSeconds: 5, difficulty: 'beginner' as const,
    maxRedPlayers: 1, maxBluePlayers: 1, maxSpectators: 0, seed: 'beta' };
  const restored = SimulationMatch.restore(legacy.match.snapshot(), config, new Map());
  expect(restored.network.kernels.size).toBe(0);
  expect(() => SimulationMatch.restore(legacy.match.snapshot(), { ...config, maintenanceProfile: 'kernel' }, new Map()))
    .toThrow('Invalid maintenance profile');
  expect(legacy.blue('patchctl status kernel').output).toContain('unknown');
});

test.each(['intermediate', 'advanced'] as const)('supports kernel maintenance at %s difficulty', (difficulty) => {
  const { match, blue, view } = exercise(true, difficulty);
  expect(blue('sudo apt update').exitCode).toBe(0);
  expect(blue('sudo apt install linux-image-amd64').exitCode).toBe(0);
  expect(blue('sudo reboot').exitCode).toBe(0);
  match.advance(match.now + virtualRebootMs);
  expect(blue('patchctl verify kernel').exitCode).toBe(0);
  if (difficulty === 'intermediate') expect(view().guidance?.at(-1)?.done).toBe(true);
  else expect(view().guidance).toBeUndefined();
});

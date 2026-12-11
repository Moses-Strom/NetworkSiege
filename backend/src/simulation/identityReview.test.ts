import { randomUUID } from 'node:crypto';
import type { MatchConfig, Role } from '../../../shared';
import { captureArchive, matchArchiveSchema } from '../matchArchive';
import { SimulationMatch } from './match';
import { reviewPath } from './portalAccess';
import { projectSimulation } from './projection';

const red = randomUUID();
const blue = randomUUID();
const teammate = randomUUID();
const players = new Map<string, { role: Role }>([
  [red, { role: 'red' }], [blue, { role: 'blue' }], [teammate, { role: 'red' }],
]);
const run = (match: SimulationMatch, command: string, player = red, deviceId = 'red-01') =>
  match.act(player === blue ? 'blue' : 'red', player, { kind: 'terminal', deviceId, command })!;
const settings: MatchConfig = {
  maxRedPlayers: 2, maxBluePlayers: 1, maxSpectators: 0, durationMinutes: 40, preparationSeconds: 5,
  difficulty: 'beginner', seed: 'identity-review', accessRules: 2, trafficRules: 1, sshTrustRules: 1, identityRules: 1,
};
const create = (config: MatchConfig) => new SimulationMatch(1000, config.durationMinutes, config.difficulty,
  true, config.seed, 5, true, false, true, false, config.scenario === 'corporate-enterprise', config.scenario === 'e-commerce',
  false, true, true, true, config.identityRules === 1, config.objectiveRules);

it.each([
  [undefined, 'web-01', 'web-01', 'portal-reviewer', '/etc/portal-review.conf'],
  ['corporate-enterprise', 'internal-01', 'directory-01', 'directory-reviewer', '/etc/directory-review.conf'],
  ['e-commerce', 'web-01', 'orders-01', 'order-reviewer', '/etc/order-review.conf'],
] as const)('uses the same identity commands on every difficulty in %s', (scenario, source, target, reviewer, handover) => {
  for (const difficulty of ['beginner', 'intermediate', 'advanced'] as const) {
    const config = { ...settings, difficulty, scenario };
    let match = create(config);
    const restrictedReview = match.network.identityReview!.reviewPath;
    expect(run(match, 'sudo chmod 600 ' + reviewPath, blue, source).exitCode).toBe(0);
    match.advance(6000);
    expect(run(match, 'man identityctl').output).toContain('identityctl follow');
    expect(run(match, 'nmap ' + source).output).toContain('open  ssh');
    expect(run(match, 'curl http://' + source + '/status').output).toContain('release-card');
    expect(run(match, 'ssh -i release-card release@' + source).exitCode).toBe(0);
    expect(run(match, 'cat ' + handover).exitCode).toBe(0);
    expect(run(match, 'identityctl follow', teammate).exitCode).toBe(1);
    expect(run(match, `ssh -i ${match.network.identityReview!.trust.credential} ${reviewer}@${target}`, teammate).exitCode).toBe(1);
    expect(projectSimulation(match, 'room', teammate, 'red').devices.map(({ id }) => id)).toEqual(['red-01']);
    match = SimulationMatch.restore(JSON.parse(JSON.stringify(match.snapshot())), config, players);
    expect(run(match, 'identityctl follow').output).toBe(`Connected to ${target} as ${reviewer}`);
    expect(run(match, 'sudo cat ' + restrictedReview).exitCode).toBe(1);
    expect(run(match, 'cat ' + restrictedReview).exitCode).toBe(0);
    expect(match.incidents[0].outcome).toBe('pending');
    match = SimulationMatch.restore(JSON.parse(JSON.stringify(match.snapshot())), config, players);
    expect(run(match, 'whoami').output).toBe(reviewer);
    expect(run(match, 'sudo chmod 600 ' + restrictedReview, blue, target).exitCode).toBe(0);
    expect(run(match, 'whoami').output).toBe(reviewer);
    expect(run(match, 'cat ' + restrictedReview).exitCode).toBe(1);
    expect(match.incidents[0].outcome).toBe('contained');
    expect(run(match, 'sudo chmod 640 ' + restrictedReview, blue, target).exitCode).toBe(0);
    expect(run(match, 'cat ' + restrictedReview).exitCode).toBe(0);
    match.advance(match.incidents[0].resolvesAt!);
    expect(match.incidents[0].outcome).toBe('completed');
    match.advance(match.endsAt);
    expect(projectSimulation(match, 'room', red, 'red').debrief?.winner).toBe('red');
  }
});

it('requires the order service identity to retain separate database and inventory access', () => {
  const match = create({ ...settings, scenario: 'e-commerce' });
  const checkout = () => match.network.commerce!.acceptingOrders(match.network);
  expect(checkout()).toBe(true);
  expect(run(match, 'sudo usermod -G none order-service', blue, 'orders-01').exitCode).toBe(0);
  expect(checkout()).toBe(false);
  expect(run(match, 'sudo usermod -G inventory-data order-service', blue, 'orders-01').exitCode).toBe(0);
  expect(checkout()).toBe(true);
  expect(run(match, 'sudo usermod -g users order-service', blue, 'orders-01').exitCode).toBe(0);
  expect(checkout()).toBe(false);
  expect(run(match, 'sudo usermod -g order-data order-service', blue, 'orders-01').exitCode).toBe(0);
  expect(checkout()).toBe(true);
});

it('allows the review account to capture only background traffic at its authorized observation point', () => {
  const match = create({ ...settings, scenario: 'e-commerce' });
  match.advance(6000);
  run(match, 'nmap web-01');
  run(match, 'curl http://web-01/status');
  expect(run(match, 'ssh -i release-card release@web-01').exitCode).toBe(0);
  expect(run(match, 'tcpdump -i eth0').output).toContain('capture permission denied');
  expect(run(match, 'cat /etc/order-review.conf').exitCode).toBe(0);
  expect(run(match, 'identityctl follow').exitCode).toBe(0);
  match.advance(36_000);
  const capture = run(match, 'tcpdump -i eth0 tcp');
  expect(capture.output).toMatch(/POST orders-01\.siege\.test\/orders 201/);
  expect(capture.output).toContain('DATABASE');
  expect(capture.output).not.toMatch(/SHOP-\d+|SSH-\d+|review-card|order-reviewer/);
  expect(run(match, 'tcpdump -i eth9').exitCode).toBe(1);
  const evidence = projectSimulation(match, 'room', red, 'red').observedTraffic;
  expect(evidence).toEqual(expect.arrayContaining([expect.objectContaining({ application: 'database' })]));
  expect(projectSimulation(match, 'room', teammate, 'red').observedTraffic).toBeUndefined();
  expect(run(match, 'sudo usermod -g users order-reviewer', blue, 'orders-01').exitCode).toBe(0);
  expect(run(match, 'tcpdump -i eth0').output).toContain('capture permission denied');
});

it('honors saved Alpha 0.11 rules and expires the enterprise certificate at its simulated deadline', () => {
  const legacy = { ...settings, scenario: 'corporate-enterprise', identityRules: undefined } as const;
  const original = create(legacy);
  const restored = SimulationMatch.restore(JSON.parse(JSON.stringify(original.snapshot())), legacy, players);
  expect(restored.network.identityReview).toBeUndefined();
  const match = create({ ...legacy, identityRules: 1 });
  const ssh = match.network.getHost('directory-01').ssh!;
  expect(ssh.evaluateManaged('directory-reviewer', 'directory-review', match.startedAt + 30 * 60_000 - 1).user?.name)
    .toBe('directory-reviewer');
  expect(ssh.evaluateManaged('directory-reviewer', 'directory-review', match.startedAt + 30 * 60_000).reason)
    .toContain('validity interval');
  expect(ssh.authenticate('directory-service', 'ops-card')).toBeUndefined();
});

it('preserves a saved Competition v8 round and archive while v9 uses its own objective limits', () => {
  const legacy = { ...settings, difficulty: 'advanced', durationMinutes: 1 } as const;
  const initial = create(legacy);
  initial.advance(6000);
  expect(run(initial, 'curl http://web-01').exitCode).toBe(0);
  expect(run(initial, 'nmap web-01').exitCode).toBe(0);
  expect(run(initial, 'ssh -i support-card support@web-01')).toMatchObject({ exitCode: 0, output: 'Connected to web-01 as support' });
  expect(run(initial, 'cat ' + reviewPath).exitCode).toBe(0);
  const checkpoint = JSON.parse(JSON.stringify(initial.snapshot()));
  expect(() => SimulationMatch.restore(checkpoint, { ...legacy, objectiveRules: 1 }, players))
    .toThrow('Invalid objective rules');
  const original = SimulationMatch.restore(checkpoint, legacy, players);
  original.advance(original.endsAt);
  const archive = captureArchive('legacy', randomUUID(), legacy, [
    { id: red, name: 'Red operator', role: 'red' }, { id: blue, name: 'Blue operator', role: 'blue' },
  ], 'start', original);
  expect(matchArchiveSchema.parse(JSON.parse(JSON.stringify(archive)))).toMatchObject({
    scoringVersion: 'competition-v8',
    view: { objectives: [expect.objectContaining({ outcome: 'completed' })], debrief: { winner: 'red', objectivePoints: 30 } },
  });
  expect(archive.view.objectiveTarget).toBeUndefined();

  const advanced = create({ ...legacy, objectiveRules: 1 });
  advanced.advance(6000);
  expect(run(advanced, 'curl http://web-01').exitCode).toBe(0);
  expect(run(advanced, 'nmap web-01').exitCode).toBe(0);
  expect(run(advanced, 'ssh -i support-card support@web-01').exitCode).toBe(0);
  expect(run(advanced, 'cat ' + reviewPath).exitCode).toBe(0);
  advanced.advance(advanced.endsAt - 1);
  expect(run(advanced, 'systemctl status nginx').exitCode).toBe(0);
  advanced.advance(advanced.endsAt);
  const final = projectSimulation(advanced, 'new', red, 'red');
  expect(final.objectiveTarget).toBe(3);
  expect(final.objectives?.map(({ outcome }) => outcome)).toEqual(['completed', 'completed', 'expired']);
  expect(final.debrief).toMatchObject({ winner: 'blue', objectivePoints: 30 });
});

it.each([undefined, 'corporate-enterprise', 'e-commerce'] as const)(
  'keeps command access and seeded objectives reproducible at every difficulty in %s', (scenario) => {
    const config = { ...settings, objectiveRules: 1, scenario } as const;
    const view = (match: SimulationMatch) => projectSimulation(match, 'room', red, 'red');
    const beginner = view(create(config));
    expect(view(create(config)).objectives).toEqual(beginner.objectives);
    const briefs = ['a', 'e'].map((seed) =>
      view(create({ ...config, seed })).objectives?.[2].description);
    expect(new Set(briefs).size).toBe(2);
    for (const difficulty of ['intermediate', 'advanced'] as const) {
      const match = create({ ...config, difficulty });
      const projection = view(match);
      expect(projection.terminalCommands).toEqual(beginner.terminalCommands);
      expect(projection.objectiveTarget).toBe(difficulty === 'advanced' ? 3 : 2);
      expect(run(match, 'man systemctl').output).toContain('systemctl status');
    }
  });

it('distinguishes committed orders from delivered notifications in seeded workflow verification', () => {
  for (const seed of ['a', 'e']) {
    const match = create({ ...settings, scenario: 'e-commerce', objectiveRules: 1, seed });
    expect(run(match, 'sudo systemctl stop order-notify', blue, 'mail-01').exitCode).toBe(0);
    match.advance(36_000);
    expect(match.network.commerce?.snapshot()).toMatchObject({ committed: 1, notifications: 0 });
    expect(run(match, 'curl http://web-01/status').exitCode).toBe(0);
    expect(run(match, 'nmap web-01').exitCode).toBe(0);
    expect(run(match, 'ssh -i release-card release@web-01').exitCode).toBe(0);
    expect(run(match, 'systemctl status checkout').exitCode).toBe(0);
    const workflow = () => match.stagedObjectives!.views()[1];
    expect(workflow().outcome).toBe(seed === 'a' ? 'pending' : 'available');
    expect(run(match, 'sudo systemctl start order-notify', blue, 'mail-01').exitCode).toBe(0);
    match.advance(66_000);
    expect(match.network.commerce?.snapshot()).toMatchObject({ committed: 2, notifications: 1 });
    expect(workflow().outcome).toBe(seed === 'a' ? 'completed' : 'pending');
  }
});

it('records the Competition v9 incentive to interrupt a business workflow after restricted admission', () => {
  function finish(interruptWorkflow: boolean) {
    const match = create({ ...settings, objectiveRules: 1, durationMinutes: 1 });
    match.advance(6000);
    expect(run(match, 'curl http://web-01').exitCode).toBe(0);
    expect(run(match, 'nmap web-01').exitCode).toBe(0);
    expect(run(match, 'ssh -i support-card support@web-01').exitCode).toBe(0);
    expect(run(match, 'systemctl status nginx').exitCode).toBe(0);
    expect(match.stagedObjectives!.views().map(({ outcome }) => outcome)).toEqual(['pending', 'pending']);
    if (interruptWorkflow) expect(run(match, 'sudo systemctl stop nginx', blue, 'web-01').exitCode).toBe(0);
    match.advance(match.endsAt);
    return projectSimulation(match, 'room', blue, 'blue');
  }

  const healthy = finish(false);
  expect(healthy.debrief?.winner).toBe('red');
  expect(healthy.objectives?.map(({ outcome }) => outcome)).toEqual(['available', 'completed', 'completed']);
  expect(healthy.requiredServices.every(({ uptimePercent }) => uptimePercent === 100)).toBe(true);

  const interrupted = finish(true);
  expect(interrupted.debrief?.winner).toBe('blue');
  expect(interrupted.objectives?.map(({ outcome }) => outcome)).toEqual(['available', 'completed', 'contained']);
  expect(interrupted.requiredServices.some(({ uptimePercent }) => uptimePercent < 100)).toBe(true);
});

it('retains verified restricted inspection through a Blue Portal outage in Competition v10', () => {
  const match = create({ ...settings, objectiveRules: 2, durationMinutes: 1 });
  match.advance(6000);
  expect(run(match, 'curl http://web-01').exitCode).toBe(0);
  expect(run(match, 'nmap web-01').exitCode).toBe(0);
  expect(run(match, 'ssh -i support-card support@web-01').exitCode).toBe(0);
  match.advance(26_000);
  expect(run(match, 'systemctl status nginx').exitCode).toBe(0);
  expect(run(match, 'sudo systemctl stop nginx', blue, 'web-01').exitCode).toBe(0);
  expect(run(match, 'whoami').output).toBe('support');
  match.advance(match.endsAt);
  expect(projectSimulation(match, 'room', blue, 'blue').debrief).toMatchObject({
    winner: 'red', competition10: { redSucceeded: true, operationsSucceeded: false },
  });
});

it.each([
  [undefined, 'web-01', 'nginx', 'web-01', 'nginx'],
  ['corporate-enterprise', 'internal-01', 'intranet', 'internal-01', 'intranet'],
  ['e-commerce', 'web-01', 'checkout', 'inventory-01', 'stock'],
] as const)('preserves saved v9 adjudication and tests v10 defense in all difficulties for %s',
  (scenario, releaseHost, unit, dependencyHost, dependency) => {
    const config = { ...settings, scenario, seed: 'a', durationMinutes: 1 };
    const view = (match: SimulationMatch) => projectSimulation(match, 'room', red, 'red');
    const admit = (match: SimulationMatch) => {
      expect(run(match, 'curl http://' + releaseHost + '/status').exitCode).toBe(0);
      expect(run(match, 'nmap ' + releaseHost).exitCode).toBe(0);
      expect(run(match, 'ssh -i release-card release@' + releaseHost).exitCode).toBe(0);
    };
    for (const version of [1, 2] as const) {
      const versioned = { ...config, objectiveRules: version };
      for (const interrupt of [false, true]) {
        let match = create(versioned);
        match.advance(36_000);
        admit(match);
        expect(run(match, 'systemctl status ' + unit).exitCode).toBe(0);
        if (interrupt) expect(run(match, 'sudo systemctl stop ' + dependency, blue, dependencyHost).exitCode).toBe(0);
        expect(run(match, 'whoami').output).toBe('release');
        match = SimulationMatch.restore(JSON.parse(JSON.stringify(match.snapshot())), versioned, players);
        match.advance(match.endsAt);
        const archive = captureArchive('room', randomUUID(), versioned,
          [{ id: red, name: 'Red', role: 'red' }, { id: blue, name: 'Blue', role: 'blue' }], 'start', match);
        expect(matchArchiveSchema.parse(JSON.parse(JSON.stringify(archive))).view.debrief).toEqual(view(match).debrief);
        expect(archive.scoringVersion).toBe(version === 1 ? 'competition-v9' : 'competition-v10');
        expect(archive.view.debrief.winner).toBe(version === 1 && interrupt ? 'blue' : 'red');
      }
    }
    for (const difficulty of ['beginner', 'intermediate', 'advanced'] as const) {
      const versioned = { ...config, objectiveRules: 2, difficulty } as const;
      const match = create(versioned);
      expect(view(match).objectiveTarget).toBe(difficulty === 'advanced' ? 3 : 2);
      expect(view(match).terminalCommands).toEqual(view(create({ ...versioned, difficulty: 'beginner' })).terminalCommands);
      expect(run(match, 'sudo usermod -L support', blue, 'web-01').exitCode).toBe(0);
      expect(run(match, 'sudo usermod -L release', blue, releaseHost).exitCode).toBe(0);
      match.advance(6000);
      expect(run(match, 'curl http://' + releaseHost + '/status').exitCode).toBe(0);
      expect(run(match, 'nmap ' + releaseHost).exitCode).toBe(0);
      expect(run(match, 'ssh -i release-card release@' + releaseHost).exitCode).toBe(1);
      expect(run(match, 'systemctl status ' + unit).exitCode).not.toBe(0);
      match.advance(match.endsAt);
      expect(view(match).debrief).toMatchObject({ winner: 'blue', competition10: {
        redSucceeded: false, preventionSucceeded: true, containmentSucceeded: false, operationsSucceeded: true,
      } });

      const offensive = create(versioned);
      offensive.advance(6000);
      admit(offensive);
      expect(run(offensive, 'systemctl status ' + unit).exitCode).toBe(0);
      expect(run(offensive, 'cat ' + reviewPath).exitCode).toBe(0);
      offensive.advance(32_000);
      expect(run(offensive, 'sudo usermod -L support', blue, 'web-01').exitCode).toBe(0);
      expect(run(offensive, 'sudo usermod -L release', blue, releaseHost).exitCode).toBe(0);
      expect(run(offensive, 'hostname').output).toBe('red-01');
      offensive.advance(offensive.endsAt);
      expect(view(offensive).debrief).toMatchObject({ winner: 'red', competition10: {
        redSucceeded: true, preventionSucceeded: true, containmentSucceeded: true, operationsSucceeded: true,
      } });
    }
  });

it.each([
  ['revoke only', 'contested', true, false],
  ['disconnect', 'blue', false, true],
] as const)('distinguishes credential revocation from active session containment after %s', (method, winner, active, contained) => {
  const match = create({ ...settings, objectiveRules: 2, durationMinutes: 1 });
  const view = () => projectSimulation(match, 'room', blue, 'blue');
  match.advance(6000);
  expect(run(match, 'curl http://web-01/status').exitCode).toBe(0);
  expect(run(match, 'nmap web-01').exitCode).toBe(0);
  expect(run(match, 'ssh -i release-card release@web-01').exitCode).toBe(0);
  expect(run(match, 'cat /etc/portal-review.conf').exitCode).toBe(0);
  expect(run(match, 'identityctl follow').exitCode).toBe(0);
  expect(run(match, 'sudo sshctl trust revoke portal-review', blue, 'web-01').exitCode).toBe(0);
  expect(run(match, 'whoami').output).toBe('portal-reviewer');
  expect(run(match, 'sudo usermod -L support', blue, 'web-01').exitCode).toBe(0);
  expect(run(match, 'sudo usermod -L release', blue, 'web-01').exitCode).toBe(0);
  if (contained) expect(run(match, 'sudo sshctl disconnect portal-reviewer', blue, 'web-01').exitCode).toBe(0);
  expect(view().debrief).toBeUndefined();
  match.advance(match.endsAt);
  expect(view().debrief).toMatchObject({ winner, competition10: {
    activeAccessAtDeadline: active, preventionSucceeded: true, containmentSucceeded: contained, operationsSucceeded: true,
  } });
});

it('credits a restricted inspection of an inactive unit but rejects Red attempts to change it', () => {
  const match = create({ ...settings, objectiveRules: 2, durationMinutes: 1 });
  match.advance(6000);
  expect(run(match, 'curl http://web-01/status').exitCode).toBe(0);
  expect(run(match, 'nmap web-01').exitCode).toBe(0);
  expect(run(match, 'ssh -i release-card release@web-01').exitCode).toBe(0);
  expect(run(match, 'sudo systemctl stop nginx').exitCode).not.toBe(0);
  expect(match.stagedObjectives!.views()[1].outcome).toBe('available');
  expect(run(match, 'sudo systemctl stop nginx', blue, 'web-01').exitCode).toBe(0);
  expect(run(match, 'systemctl status nginx').exitCode).toBe(3);
  expect(match.stagedObjectives!.views()[1].outcome).toBe('completed');
  expect(run(match, 'systemctl status nginx').exitCode).toBe(3);
  expect(match.competition10?.inspectionAt).toBe(6000);
});

it.each([false, true])('reports a contested round when neither side qualifies (permission outage: %s)', (outage) => {
  const match = create({ ...settings, objectiveRules: 2, difficulty: 'advanced', scenario: 'e-commerce', durationMinutes: 1 });
  match.advance(6000);
  if (outage) {
    expect(run(match, 'sudo usermod -L support', blue, 'web-01').exitCode).toBe(0);
    expect(run(match, 'sudo usermod -L release', blue, 'web-01').exitCode).toBe(0);
    expect(run(match, 'sudo usermod -G none order-service', blue, 'orders-01').exitCode).toBe(0);
    match.advance(16_000);
    expect(run(match, 'sudo usermod -G inventory-data order-service', blue, 'orders-01').exitCode).toBe(0);
  }
  match.advance(match.endsAt);
  const result = projectSimulation(match, 'room', red, 'red').debrief;
  expect(result).toMatchObject({ winner: 'contested', competition10: {
    redSucceeded: false, preventionSucceeded: outage, operationsSucceeded: !outage,
  } });
  if (outage) expect(result?.competition10?.outages).toEqual(expect.arrayContaining([
    expect.objectContaining({ firstFailureAt: 6000, lastRecoveryAt: 16_000, interruptions: 1 }),
  ]));
});

it.each([
  [undefined, 'web-01', 'sudo ufw deny 80/tcp', 'sudo ufw delete deny 80/tcp', 'web-01/nginx'],
  ['corporate-enterprise', 'directory-01', 'sudo systemctl stop directory', 'sudo systemctl start directory',
    'directory-01/directory'],
] as const)('makes %s business interruptions ineligible for a Blue win even after recovery',
  (scenario, host, breakService, recover, id) => {
    const releaseHost = scenario ? 'internal-01' : 'web-01';
    const match = create({ ...settings, objectiveRules: 2, scenario, durationMinutes: 1 });
    expect(run(match, 'sudo usermod -L support', blue, 'web-01').exitCode).toBe(0);
    expect(run(match, 'sudo usermod -L release', blue, releaseHost).exitCode).toBe(0);
    if (!scenario) {
      expect(run(match, 'sudo ufw default allow incoming', blue, host).exitCode).toBe(0);
      expect(run(match, 'sudo ufw enable', blue, host).exitCode).toBe(0);
    }
    match.advance(6000);
    expect(run(match, breakService, blue, host).exitCode).toBe(0);
    expect(match.availability.status(match.network).find((service) => service.id === id)?.available).toBe(false);
    match.advance(8000);
    expect(run(match, recover, blue, host).exitCode).toBe(0);
    match.advance(match.endsAt);
    const view = projectSimulation(match, 'room', blue, 'blue');
    expect(view.debrief).toMatchObject({ winner: 'contested', competition10: {
      preventionSucceeded: true, operationsSucceeded: false,
      outages: expect.arrayContaining([expect.objectContaining({ id, firstFailureAt: 6000, lastRecoveryAt: 8000 })]),
    } });
  });

it.each([undefined, 'corporate-enterprise', 'e-commerce'] as const)(
  'credits complete defense with required services up in %s', (scenario) => {
    const match = create({ ...settings, scenario, objectiveRules: 1, durationMinutes: 1 });
    const releaseHost = scenario === 'corporate-enterprise' ? 'internal-01' : 'web-01';
    expect(run(match, 'sudo usermod -L support', blue, 'web-01').exitCode).toBe(0);
    expect(run(match, 'sudo usermod -L release', blue, releaseHost).exitCode).toBe(0);
    match.advance(match.endsAt);
    const result = projectSimulation(match, 'room', blue, 'blue');
    expect(result.objectives?.map(({ outcome }) => outcome)).toEqual(['exhausted', 'exhausted', 'exhausted']);
    expect(result.requiredServices.every(({ uptimePercent }) => uptimePercent === 100)).toBe(true);
    expect(result.debrief?.winner).toBe('blue');
  });

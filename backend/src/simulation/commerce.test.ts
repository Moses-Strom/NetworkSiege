import type { MatchConfig } from '../../../shared';
import { shopServices } from './commerce';
import { SimulationMatch } from './match';
import { projectSimulation } from './projection';

const config = {
  scenario: 'e-commerce', ruleset: 'operational', difficulty: 'beginner', seed: 'shop-test',
  durationMinutes: 2, preparationSeconds: 5, maxRedPlayers: 1, maxBluePlayers: 1, maxSpectators: 1,
} satisfies MatchConfig;
const ids = { red: '00000000-0000-4000-8000-000000000001', blue: '00000000-0000-4000-8000-000000000002' };
const players = new Map([[ids.red, { role: 'red' as const }], [ids.blue, { role: 'blue' as const }]]);

function create(difficulty: MatchConfig['difficulty'] = config.difficulty) {
  return new SimulationMatch(1_000, 2, difficulty, true, config.seed, 5, true, false, true, false, false, true);
}

function terminal(match: SimulationMatch, role: 'red' | 'blue', deviceId: string, command: string) {
  return match.act(role, ids[role], { kind: 'terminal', deviceId, command })!;
}

it('uses the same checks for transaction processing, terminal health, and scored availability', () => {
  const match = create();
  const run = (id: string, command: string) => terminal(match, 'blue', id, command);
  expect(run('admin-01', 'shopctl status').output).not.toContain('unavailable');
  expect(run('db-01', 'sudo systemctl stop catalog-db').exitCode).toBe(0);
  expect(match.availability.status(match.network).filter(({ available }) => !available).map(({ id }) => id))
    .toEqual([shopServices.storefront, shopServices.application, shopServices.database, shopServices.checkout]);
  expect(run('web-01', 'systemctl status nginx').output).toMatch(/active \(running\)[\s\S]*Application check: unavailable/);
  expect(terminal(match, 'red', 'red-01', 'curl http://store.siege.test').exitCode).toBe(1);
  match.advance(36_000);
  expect(match.network.commerce!.snapshot()).toMatchObject({ attempts: 1, committed: 0 });
  expect(run('db-01', 'sudo systemctl start catalog-db').exitCode).toBe(0);
  expect(run('mail-01', 'sudo systemctl stop order-notify').exitCode).toBe(0);
  match.advance(66_000);
  expect(run('db-01', 'sudo shopctl orders').output).toMatch(/SHOP-2\s+\S+\s+failed/);
  expect(run('inventory-01', 'shopctl inventory').output).toContain('999');
  expect(run('mail-01', 'sudo systemctl start order-notify').exitCode).toBe(0);
  match.advance(96_000);
  expect(run('db-01', 'sudo shopctl orders').output).toMatch(/SHOP-3\s+\S+\s+delivered/);
});

it('requires application traffic to traverse the routed firewall and honors forwarding loss', () => {
  const match = create();
  const run = (id: string, command: string) => terminal(match, 'blue', id, command);
  expect(run('soc-01', 'sudo systemctl stop systemd-journal-remote').exitCode).toBe(0);
  expect(run('orders-01', 'sudo ufw allow in 8080/tcp').exitCode).toBe(0);
  expect(run('orders-01', 'sudo ufw deny out 5432/tcp').exitCode).toBe(0);
  expect(run('orders-01', 'sudo ufw enable').exitCode).toBe(0);
  expect(run('orders-01', 'shopctl check application').output).toContain('unavailable');
  match.advance(36_000);
  expect(run('employee-01', 'sudo journalctl -u shop-probe').output).toContain('could not complete checkout');
  expect(projectSimulation(match, 'room', ids.blue, 'blue').events.some(({ unit }) => unit === 'shop-probe')).toBe(false);
  expect(run('orders-01', 'sudo ufw delete deny out 5432/tcp').exitCode).toBe(0);
  expect(run('soc-01', 'sudo systemctl start systemd-journal-remote').exitCode).toBe(0);
  match.advance(66_000);
  const central = projectSimulation(match, 'room', ids.blue, 'blue').events.filter(({ unit }) => unit === 'shop-probe');
  expect(central.map(({ message }) => message)).toEqual(['Synthetic order committed and notification delivered']);
});

it('restores seeded orders and guidance checkpoints and rejects incorrect business counters', () => {
  const original = create();
  terminal(original, 'blue', 'admin-01', 'shopctl status');
  original.advance(66_000);
  const snapshot = JSON.parse(JSON.stringify(original.snapshot()));
  const resumed = SimulationMatch.restore(snapshot, config, players);
  expect(projectSimulation(resumed, 'room', ids.blue, 'blue').guidance).toEqual(
    expect.arrayContaining([expect.objectContaining({ text: expect.stringContaining('checkout'), done: true })]));
  resumed.advance(121_000);
  const uninterrupted = create();
  uninterrupted.advance(121_000);
  expect(resumed.network.commerce!.snapshot()).toEqual(uninterrupted.network.commerce!.snapshot());
  snapshot.commerce.attempts++;
  expect(() => SimulationMatch.restore(snapshot, config, players)).toThrow('Invalid commerce activity');
  expect(projectSimulation(create('advanced'), 'room', ids.blue, 'blue').guidance).toBeUndefined();
});

it('correlates only forwarded warnings, deduplicates rules, and restores alert acknowledgments', () => {
  const match = create();
  const run = (host: string, command: string) => terminal(match, 'blue', host, command);
  expect(run('db-01', 'sudo systemctl stop catalog-db').exitCode).toBe(0);
  expect(run('soc-01', 'detectctl alerts').output.match(/service-outages/g)).toHaveLength(1);
  match.advance(36_000);
  const alerts = run('soc-01', 'detectctl alerts').output;
  const id = /^#(\d+) · customer-failure/m.exec(alerts)?.[1];
  expect(id).toBeDefined();
  expect(run('soc-01', 'detectctl show ' + id).output).toContain('employee-01');
  expect(run('soc-01', 'detectctl ack ' + id).exitCode).toBe(0);
  expect(run('soc-01', 'detectctl disable customer-failure').exitCode).toBe(1);
  expect(run('soc-01', 'sudo detectctl disable customer-failure').exitCode).toBe(0);
  const resumed = SimulationMatch.restore(JSON.parse(JSON.stringify(match.snapshot())), config, players);
  expect(terminal(resumed, 'blue', 'soc-01', 'detectctl alerts acknowledged').output).toContain('#' + id);
  expect(terminal(resumed, 'blue', 'soc-01', 'detectctl rules').output).toMatch(/customer-failure.*disabled/);
  expect(terminal(resumed, 'red', 'red-01', 'detectctl alerts').exitCode).toBe(1);
  expect(projectSimulation(resumed, 'room', ids.blue, 'blue').detectionAlerts).toContainEqual(expect.objectContaining({
    id: Number(id), acknowledged: true, rule: 'customer-failure',
  }));
  expect(projectSimulation(resumed, 'room', ids.red, 'red').detectionAlerts).toBeUndefined();
  expect(projectSimulation(resumed, 'room', 'observer', 'spectator').detectionAlerts).toBeUndefined();
});

it('processes a single visit in a short Attack phase', () => {
  const match = new SimulationMatch(1_000, 1, 'beginner', true, config.seed, 59, true, false, true, false, false, true);
  match.advance(60_499);
  expect(match.network.commerce!.snapshot().attempts).toBe(0);
  match.advance(match.endsAt);
  expect(match.network.commerce!.snapshot().orders).toEqual([expect.objectContaining({ id: 1, at: 60_500 })]);
  expect(SimulationMatch.restore(match.snapshot(), { ...config, durationMinutes: 1, preparationSeconds: 59 }, players).phase)
    .toBe('ended');
});

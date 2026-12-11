import { z } from 'zod';
import type { DetectionAlertView, SimulationEvent } from '../../../shared';
import { timestamp } from './snapshotValidation';

export const ruleIds = z.enum(['customer-failure', 'service-outages', 'restricted-session', 'traffic-failure']);
export type RuleId = z.infer<typeof ruleIds>;
const windowMs = 15_000;
const alertLimit = 48;
const rules = {
  'customer-failure': { source: 'shop-probe', minimum: 1, severity: 'warning' },
  'service-outages': { source: 'availability-check', minimum: 2, severity: 'critical' },
  'restricted-session': { source: 'session-audit', minimum: 1, severity: 'warning' },
  'traffic-failure': { source: 'traffic-sensor', minimum: 1, severity: 'warning' },
} as const;
const evidence = z.object({
  id: z.number().int().positive().safe(), at: timestamp,
  deviceId: z.string(), message: z.string().max(512),
}).strict();
const alert = z.object({
  rule: ruleIds, at: timestamp, evidence: z.array(evidence).min(1).max(2), acknowledgedBy: z.guid().optional(),
}).strict();
const snapshot = z.object({
  disabled: z.array(ruleIds).max(ruleIds.options.length), alerts: z.array(alert).max(alertLimit),
  pending: z.array(evidence).max(1),
}).strict();
type Alert = z.infer<typeof alert>;
type State = z.infer<typeof snapshot>;

export class Detection {
  private state: State = { disabled: [], alerts: [], pending: [] };

  constructor(private readonly activeRules: readonly RuleId[] = ['customer-failure', 'service-outages']) {}

  supports(rule: RuleId) { return this.activeRules.includes(rule); }
  isEnabled(rule: RuleId) { return this.supports(rule) && !this.state.disabled.includes(rule); }

  snapshot() { return this.state; }

  views(): DetectionAlertView[] {
    return this.state.alerts.map((item) => ({
      id: this.id(item), rule: item.rule, at: item.at, severity: rules[item.rule].severity,
      acknowledged: !!item.acknowledgedBy, evidence: item.evidence.map((entry) => ({ ...entry })),
    }));
  }

  restore(value: unknown, now: number, lastEventId: number, hosts: ReadonlyMap<string, unknown>) {
    const state = snapshot.parse(value);
    const validEvidence = (entry: z.infer<typeof evidence>) =>
      entry.at <= now && entry.id <= lastEventId && hosts.has(entry.deviceId);
    if (new Set(state.disabled).size !== state.disabled.length || state.disabled.some((rule) => !this.supports(rule)) ||
        (state.pending.length > 0 && !this.supports('service-outages')) ||
        !state.pending.every(validEvidence) || (state.pending.length && state.disabled.includes('service-outages')) ||
        state.alerts.some((item, index) => !this.supports(item.rule) || item.evidence.length !== rules[item.rule].minimum ||
          !item.evidence.every(validEvidence) || item.at !== item.evidence[item.evidence.length - 1].at ||
          item.at - item.evidence[0].at > windowMs ||
          (index > 0 && item.evidence[item.evidence.length - 1].id <= this.id(state.alerts[index - 1])))) {
      throw new Error('Invalid detection state');
    }
    this.state = state;
  }

  observe(event: SimulationEvent & { collected: boolean }) {
    if (!event.collected || !event.deviceId || event.severity !== 'warning') return;
    const rule = this.activeRules.find((id) => rules[id].source === event.unit);
    if (!rule || this.state.disabled.includes(rule)) return;
    const { id, at, deviceId, message } = event;
    const last = [...this.state.alerts].reverse().find((item) => item.rule === rule);
    if (last && at - last.at < windowMs) return;
    const entry = { id, at, deviceId, message };
    let entries = [entry];
    if (rule === 'service-outages') {
      const [previous] = this.state.pending;
      if (!previous || at - previous.at > windowMs || previous.message === message) {
        this.state.pending = [entry];
        return;
      }
      entries = [previous, entry];
      this.state.pending = [];
    }
    const next = { rule, at, evidence: entries };
    this.state.alerts.push(next);
    if (this.state.alerts.length > alertLimit) this.state.alerts.shift();
    return { id, rule, severity: rules[rule].severity };
  }

  private id(item: Alert) { return item.evidence[item.evidence.length - 1].id; }

  setEnabled(rule: RuleId, enabled: boolean) {
    this.state.disabled = this.state.disabled.filter((id) => id !== rule);
    if (!enabled) {
      this.state.disabled.push(rule);
      if (rule === 'service-outages') this.state.pending = [];
    }
  }

  acknowledge(id: number, playerId: string) {
    const item = this.state.alerts.find((alert) => this.id(alert) === id);
    if (!item) return false;
    item.acknowledgedBy ??= playerId;
    return true;
  }

  listRules() {
    return this.activeRules.map((id) =>
      `${id} · ${rules[id].source} · ${rules[id].severity} · ${this.state.disabled.includes(id) ? 'disabled' : 'enabled'}`).join('\n');
  }

  listAlerts(only?: 'open' | 'acknowledged') {
    return this.state.alerts.filter(({ acknowledgedBy }) => !only || (only === 'acknowledged') === !!acknowledgedBy)
      .slice(-16).reverse().map((item) => this.header(item)).join('\n') || 'No matching alerts';
  }

  show(id: number) {
    const item = this.state.alerts.find((alert) => this.id(alert) === id);
    return item && [this.header(item), ...item.evidence.map(({ id, at, deviceId, message }) =>
      `Event #${id} · ${new Date(at).toISOString()} · ${deviceId} · ${message}`)].join('\n');
  }

  private header(item: Alert) {
    return `#${this.id(item)} · ${item.rule} · ${rules[item.rule].severity} · ${item.acknowledgedBy ? 'acknowledged' : 'open'}`;
  }
}

import { z } from 'zod';
import type { AvailabilitySample, IncidentId, RequiredServiceStatus, ScoreEntry } from '../../../shared';
import { VirtualNetwork } from './network';
import { checkedMap, timestamp } from './snapshotValidation';

const snapshot = z.object({
  observedMs: timestamp,
  availableMs: z.array(z.tuple([z.string(), timestamp])),
}).strict();

export class Availability {
  private readonly availableMs = new Map<string, number>();
  private observedMs = 0;

  snapshot() {
    return { observedMs: this.observedMs, availableMs: [...this.availableMs] };
  }

  restore(value: unknown, network: VirtualNetwork, expectedMs: number) {
    const state = snapshot.parse(value);
    const available = checkedMap(state.availableMs);
    if (state.observedMs !== expectedMs || [...available].some(([id, ms]) =>
      ms > expectedMs || !network.required.some((service) => service.id === id))) {
      throw new Error('Invalid service availability counters');
    }
    this.observedMs = state.observedMs;
    this.availableMs.clear();
    for (const [id, ms] of available) this.availableMs.set(id, ms);
  }

  advance(network: VirtualNetwork, elapsedMs: number) {
    if (elapsedMs <= 0) return;
    this.observedMs += elapsedMs;
    for (const { id, from } of network.required) {
      if (network.requiredAvailable(from, id)) this.availableMs.set(id, (this.availableMs.get(id) ?? 0) + elapsedMs);
    }
  }

  status(network: VirtualNetwork): RequiredServiceStatus[] {
    return network.required.map(({ id, from, name }) => {
      const available = network.requiredAvailable(from, id);
      const availableMs = this.availableMs.get(id) ?? 0;
      return {
        id, name, available, availableMs, observedMs: this.observedMs,
        uptimePercent: this.observedMs ? Math.round(1000 * availableMs / this.observedMs) / 10 : (available ? 100 : 0)
      };
    });
  }
}

export function calculateScore(services: RequiredServiceStatus[], recoveries: number, completed: number, defended = 0) {
  const observed = services.reduce((total, service) => total + service.observedMs, 0);
  const available = services.reduce((total, service) => total + service.availableMs, 0);
  const availabilityPoints = observed ? Math.round(60 * available / observed) : 0;
  const recoveryPoints = 10 * recoveries;
  const objectivePoints = 30 * completed;
  const preventionPoints = 10 * defended;
  const blue = availabilityPoints + recoveryPoints + preventionPoints;
  const red = objectivePoints;
  const winner = blue === red ? 'tie' : blue > red ? 'blue' : 'red';
  return { score: { blue, red }, availabilityPoints, recoveryPoints, objectivePoints, preventionPoints, winner } as const;
}

const sampleCount = 60;
const disruptionMaximum = 15;
const categorySchema = z.enum(['objective', 'prevention', 'remediation']);
type AwardCategory = z.infer<typeof categorySchema>;
const awardPoints = { objective: 30, prevention: 10, remediation: 10 };
export const enterpriseMaintenance = {
  'web-01': { award: 'curl-maintenance', title: 'Ubuntu curl maintenance' },
  'admin-01': { award: 'sudo-maintenance', title: 'Ubuntu sudo maintenance' },
  'internal-01': { award: 'rocky-ssh-maintenance', title: 'Rocky OpenSSH maintenance' },
} as const;
type EnterpriseAward = typeof enterpriseMaintenance[keyof typeof enterpriseMaintenance]['award'];
const competitionSnapshot = z.object({
  disrupted: z.array(z.string()),
  disruptedMs: timestamp,
  samples: z.array(z.object({
    at: timestamp,
    availabilityPoints: z.number().int().min(0).max(60),
    disruptionPoints: z.number().int().min(0).max(disruptionMaximum),
    uptime: z.array(z.number().min(0).max(100)),
  }).strict()).max(sampleCount),
  awards: z.array(z.object({
    objective: z.enum(['web-disruption', 'account-activity', 'config-drift', 'openssh-maintenance', 'kernel-maintenance',
      'curl-maintenance', 'sudo-maintenance', 'rocky-ssh-maintenance']),
    category: categorySchema,
    eventId: z.number().int().positive().safe(),
    at: timestamp,
}).strict()).max(12),
}).strict();
type AwardObjective = z.infer<typeof competitionSnapshot>['awards'][number]['objective'];

export class CompetitionScoring {
  private readonly disrupted = new Set<string>();
  private disruptedMs = 0;
  private readonly samples: AvailabilitySample[] = [];
  private readonly awards = new Map<string, z.infer<typeof competitionSnapshot>['awards'][number]>();

  constructor(private readonly startsAt: number, private readonly endsAt: number) {}

  private checkpoint(index: number) {
    return this.startsAt + Math.ceil((index + 1) * (this.endsAt - this.startsAt) / sampleCount);
  }

  trackOutages(before: RequiredServiceStatus[], after: RequiredServiceStatus[], blueAction: boolean) {
    for (const [index, service] of after.entries()) {
      if (service.available) this.disrupted.delete(service.id);
      else if (before[index].available && blueAction) this.disrupted.add(service.id);
    }
  }

  advance(network: VirtualNetwork, availability: Availability, from: number, to: number) {
    let checkpoint = this.checkpoint(this.samples.length);
    while (this.samples.length < sampleCount && checkpoint <= to) {
      availability.advance(network, checkpoint - from);
      this.disruptedMs += (checkpoint - from) * this.disrupted.size;
      const services = availability.status(network);
      this.samples.push({
        at: checkpoint,
        availabilityPoints: calculateScore(services, 0, 0).availabilityPoints,
        disruptionPoints: Math.round(disruptionMaximum * this.disruptedMs /
          ((this.endsAt - this.startsAt) * services.length)),
        uptime: services.map(({ uptimePercent }) => uptimePercent),
      });
      from = checkpoint;
      checkpoint = this.checkpoint(this.samples.length);
    }
    availability.advance(network, to - from);
    this.disruptedMs += (to - from) * this.disrupted.size;
  }

  award(objective: AwardObjective, category: AwardCategory, event: { id: number; at: number }) {
    const key = objective + '/' + category;
    if (!this.awards.has(key)) this.awards.set(key, { objective, category, eventId: event.id, at: event.at });
  }

  getScore(ended: boolean) {
    const lastSample = this.samples.at(-1);
    const availabilityPoints = lastSample?.availabilityPoints ?? 0;
    const disruptionPoints = lastSample?.disruptionPoints ?? 0;
    let recoveryPoints = 0;
    let objectivePoints = 0;
    let preventionPoints = 0;
    for (const { category } of this.awards.values()) {
      if (category === 'objective') objectivePoints += awardPoints.objective;
      if (ended && category === 'remediation') recoveryPoints += awardPoints.remediation;
      if (ended && category === 'prevention') preventionPoints += awardPoints.prevention;
    }
    const blue = availabilityPoints - disruptionPoints + recoveryPoints + preventionPoints;
    const red = objectivePoints;
    const winner = blue === red ? 'tie' : blue > red ? 'blue' : 'red';
    return { score: { blue, red }, availabilityPoints, disruptionPoints, recoveryPoints, objectivePoints, preventionPoints, winner } as const;
  }

  history(ended: boolean, role: 'blue' | 'red' | 'spectator', title: (id: IncidentId) => string) {
    const entries: ScoreEntry[] = [];
    if (ended || role === 'blue') {
      let availability = 0;
      let disruption = 0;
      for (const sample of this.samples) {
        if (sample.availabilityPoints !== availability) entries.push({
          at: sample.at, category: 'availability', team: 'blue',
          points: sample.availabilityPoints - availability, description: 'Required-service reachability',
        });
        if (sample.disruptionPoints !== disruption) entries.push({
          at: sample.at, category: 'disruption', team: 'blue',
          points: disruption - sample.disruptionPoints, description: 'Blue-caused service downtime',
        });
        availability = sample.availabilityPoints;
        disruption = sample.disruptionPoints;
      }
    }
    for (const { category, objective, eventId, at } of this.awards.values()) {
      if (!ended && !(role === 'red' && category === 'objective')) continue;
      const description = category === 'objective' ? 'Objective completed' :
        category === 'prevention' ? 'Access routes blocked' : 'Recovery verified';
      const maintenanceTitle = Object.values(enterpriseMaintenance).find(({ award }) => award === objective)?.title;
      entries.push({
        at, category, points: awardPoints[category], team: category === 'objective' ? 'red' : 'blue',
        description: (objective === 'openssh-maintenance' ? 'OpenSSH maintenance' :
          objective === 'kernel-maintenance' ? 'Kernel maintenance' : maintenanceTitle ?? title(objective as IncidentId)) + ' · ' + description,
        ...(ended && { eventId }),
      });
    }
    return entries.sort((left, right) => left.at - right.at);
  }

  availabilityHistory() {
    return this.samples.map((sample) => ({ ...sample, uptime: [...sample.uptime] }));
  }

  snapshot() {
    return { disrupted: [...this.disrupted], disruptedMs: this.disruptedMs, samples: this.samples, awards: [...this.awards.values()] };
  }

  restore(value: unknown, services: RequiredServiceStatus[], now: number, eventVersion: number,
    patchCredited = false, kernelCredited = false, enterpriseCredits: readonly EnterpriseAward[] = []) {
    const { disrupted, disruptedMs, samples, awards } = competitionSnapshot.parse(value);
    const expectedSamples = Array.from({ length: sampleCount }, (_, index) => this.checkpoint(index)).filter((at) => at <= now);
    if (new Set(disrupted).size !== disrupted.length || disrupted.some((id) =>
      !services.some((service) => service.id === id && !service.available)) ||
      disruptedMs > Math.max(0, now - this.startsAt) * services.length ||
      awards.some(({ objective, category }) => objective.endsWith('-maintenance') && category !== 'remediation') ||
      patchCredited !== awards.some(({ objective }) => objective === 'openssh-maintenance') ||
      kernelCredited !== awards.some(({ objective }) => objective === 'kernel-maintenance') ||
      Object.values(enterpriseMaintenance).some(({ award }) =>
        enterpriseCredits.includes(award) !== awards.some(({ objective }) => objective === award)) ||
      samples.length !== expectedSamples.length || samples.some((sample, index) =>
        sample.at !== expectedSamples[index] || sample.uptime.length !== services.length ||
        sample.disruptionPoints < (samples[index - 1]?.disruptionPoints ?? 0))) {
      throw new Error('Invalid competition availability history');
    }
    for (const [index, award] of awards.entries()) {
      const previous = awards[index - 1];
      const key = award.objective + '/' + award.category;
      if (award.at < this.startsAt || award.at > now || award.eventId > eventVersion ||
          (previous && (award.eventId <= previous.eventId || award.at < previous.at)) || this.awards.has(key)) {
        throw new Error('Invalid competition score award');
      }
      this.awards.set(key, award);
    }
    disrupted.forEach((id) => this.disrupted.add(id));
    this.disruptedMs = disruptedMs;
    this.samples.push(...samples);
  }
}

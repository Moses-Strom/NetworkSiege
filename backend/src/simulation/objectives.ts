import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { MatchConfig, ObjectiveView } from '../../../shared';
import { shopServices } from './commerce';
import { authentication, directory, dns, internalApp, portal, VirtualNetwork } from './network';
import { timestamp } from './snapshotValidation';

const windowMs = 20_000;
const progress = z.object({
  outcome: z.enum(['available', 'pending', 'contained', 'completed', 'expired', 'exhausted']),
  resolvesAt: timestamp.optional(),
  interruptions: z.number().int().nonnegative().safe(),
}).strict();
export const objectiveSnapshot = z.object({
  'session-continuity': progress,
  'workflow-verification': progress,
}).strict();
type State = z.infer<typeof objectiveSnapshot>;
type Id = keyof State;
type Definition = Pick<ObjectiveView, 'title' | 'description'>;
type Candidate = { check?: string };

const fixtures = {
  portal: {
    label: 'Portal authorization',
    checks: [portal, authentication],
    dependencies: [[portal, authentication], [portal, authentication, dns]],
    hints: ['portal and authentication', 'portal, authentication and internal DNS'],
  },
  enterprise: {
    label: 'Employee authorization',
    checks: [portal, internalApp, directory],
    dependencies: [[directory, internalApp], [directory, internalApp, portal]],
    hints: ['employee intranet and directory', 'employee intranet, directory and employee portal'],
  },
  shop: {
    label: 'Order processing',
    checks: [shopServices.checkout, shopServices.application],
    dependencies: [
      [shopServices.checkout, shopServices.database, shopServices.inventory],
      [shopServices.checkout, shopServices.database, shopServices.inventory, shopServices.notifications],
    ],
    hints: ['checkout, database and stock', 'checkout, database, stock and notification delivery'],
  },
};

export function objectiveTarget(difficulty: MatchConfig['difficulty']): 2 | 3 {
  return difficulty === 'advanced' ? 3 : 2;
}

export class StagedObjectives {
  private readonly definitions: Record<Id, Definition>;
  private readonly state: State = {
    'session-continuity': { outcome: 'available', interruptions: 0 },
    'workflow-verification': { outcome: 'available', interruptions: 0 },
  };
  private readonly fixture;
  private readonly variant;

  constructor(private readonly network: VirtualNetwork, seed: string, difficulty: MatchConfig['difficulty'],
    private readonly competition10 = false) {
    this.fixture = fixtures[network.enterprise ? 'enterprise' : network.commerce ? 'shop' : 'portal'];
    this.variant = createHash('sha256').update(seed).digest()[0] % 2;
    const { label, hints } = this.fixture;
    this.definitions = {
      'session-continuity': {
        title: 'Restricted session continuity',
        description: 'Keep at least one authorized restricted session connected through its verification window.',
      },
      'workflow-verification': {
        title: label + (competition10 ? ' inspection' : ' verification'),
        description: competition10 ? (difficulty === 'advanced'
          ? 'Inspect a local unit involved in the business workflow from a restricted session.'
          : 'Use systemctl status on a local business unit from a restricted session. An inactive unit can still be inspected.')
          : difficulty === 'advanced'
          ? 'Verify a local unit from a restricted session while the associated business workflow remains healthy.'
          : 'From a restricted session, inspect a running local business unit with systemctl status. ' +
            'The check requires ' + hints[this.variant] + ' to remain available.' +
            (network.commerce ? ' A scheduled customer transaction must succeed.' : ''),
      },
    };
  }

  acceptsCheck(id: string) {
    return this.fixture.checks.some((check) => check === id);
  }

  get workflowScope() {
    return this.competition10 ? this.fixture.label : this.fixture.hints[this.variant];
  }

  private workflowHealthy() {
    if (this.network.commerce) {
      const { lastResult } = this.network.commerce.snapshot();
      if (!lastResult || lastResult === 'checkout-unavailable' ||
          (this.variant === 1 && lastResult !== 'delivered')) return false;
    }
    return this.fixture.dependencies[this.variant].every((id) => {
      const required = this.network.required.find((service) => service.id === id);
      return !!required && this.network.requiredAvailable(required.from, id);
    });
  }

  private conditions(candidates: Candidate[]): Record<Id, boolean> {
    return {
      'session-continuity': candidates.length > 0,
      'workflow-verification': this.competition10 ? candidates.some(({ check }) => check !== undefined) :
        candidates.some(({ check }) => check !== undefined &&
          this.network.available(this.network.service(check).deviceId, check)) && this.workflowHealthy(),
    };
  }

  get deadline() {
    return Math.min(...Object.values(this.state).map(({ resolvesAt }) => resolvesAt ?? Infinity));
  }

  update(candidates: Candidate[], now: number, ended: boolean, prevented: boolean) {
    const conditions = this.conditions(candidates);
    const changed: ObjectiveView[] = [];
    for (const id of Object.keys(this.state) as Id[]) {
      const state = this.state[id];
      const before = state.outcome;
      if (before === 'pending') {
        if (!conditions[id]) {
          state.outcome = 'contained';
          state.interruptions++;
        } else if (state.resolvesAt! <= now) state.outcome = 'completed';
        else if (ended) state.outcome = 'expired';
        if (state.outcome !== 'pending') delete state.resolvesAt;
      } else if (before === 'available' || before === 'contained') {
        if (!ended && conditions[id]) {
          if (this.competition10 && id === 'workflow-verification') state.outcome = 'completed';
          else {
            state.outcome = 'pending';
            state.resolvesAt = now + windowMs;
          }
        }
      }
      if (ended && prevented && (state.outcome === 'available' || state.outcome === 'contained')) state.outcome = 'exhausted';
      if (state.outcome !== before) changed.push(this.view(id));
    }
    return changed;
  }

  private view(id: Id): ObjectiveView {
    return { id, ...this.definitions[id], ...this.state[id] };
  }

  views() {
    return (Object.keys(this.state) as Id[]).map((id) => this.view(id));
  }

  snapshot() { return this.state; }

  restore(state: State, candidates: Candidate[], attackAt: number, now: number, phase: string) {
    const conditions = this.conditions(candidates);
    for (const id of Object.keys(state) as Id[]) {
      const { outcome, resolvesAt, interruptions } = state[id];
      if ((outcome === 'pending') !== (resolvesAt !== undefined) ||
          (this.competition10 && id === 'workflow-verification' && !['available', 'completed', 'exhausted'].includes(outcome)) ||
          (resolvesAt !== undefined && (phase !== 'attack' || !conditions[id] || resolvesAt <= now ||
            resolvesAt > now + windowMs || resolvesAt < attackAt + windowMs)) ||
          (phase === 'preparation' && (outcome !== 'available' || interruptions !== 0)) ||
          (phase === 'attack' && conditions[id] && (outcome === 'available' || outcome === 'contained')) ||
          (phase !== 'ended' && (outcome === 'expired' || outcome === 'exhausted')) ||
          (outcome === 'contained' && !interruptions)) throw new Error('Invalid staged objective state');
      this.state[id] = state[id];
    }
  }
}

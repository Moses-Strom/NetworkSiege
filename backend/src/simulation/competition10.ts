import { z } from 'zod';
import type { Competition10Debrief, MatchWinner, ObjectiveView, RequiredServiceStatus } from '../../../shared';
import { collector } from './network';
import { timestamp } from './snapshotValidation';

const count = z.number().int().nonnegative().safe();
const state = z.object({
  preventionAt: timestamp.optional(),
  containmentAt: timestamp.optional(),
  continuityAt: timestamp.optional(),
  inspectionAt: timestamp.optional(),
  routesUsed: z.array(z.enum(['support-card', 'release-card', 'identity-review'])).max(3),
  helpUses: z.object({ red: count, blue: count }).strict(),
  outages: z.array(z.object({
    id: z.string(), firstFailureAt: timestamp, lastRecoveryAt: timestamp.optional(), interruptions: count.positive(),
  }).strict()).max(8),
}).strict();
export const competition10Snapshot = state.extend({ activeAccessAtDeadline: z.boolean().optional() });
export const competition10DebriefSchema = state.extend({
  activeAccessAtDeadline: z.boolean(), redSucceeded: z.boolean(), preventionSucceeded: z.boolean(),
  containmentSucceeded: z.boolean(), operationsSucceeded: z.boolean(),
});
export type Competition10State = z.infer<typeof competition10Snapshot>;

export function trackServiceTransitions(state: Competition10State, services: RequiredServiceStatus[], at: number,
  before?: RequiredServiceStatus[]) {
  for (const [index, { id, available }] of services.entries()) {
    if (available === (before?.[index].available ?? true)) continue;
    const entry = state.outages.find((outage) => outage.id === id);
    if (available) {
      if (entry) entry.lastRecoveryAt = at;
    } else if (entry) {
      entry.interruptions++;
    } else {
      state.outages.push({ id, firstFailureAt: at, interruptions: 1 });
    }
  }
}

export function adjudicateCompetition10(state: Competition10State & { activeAccessAtDeadline: boolean },
  objectives: Pick<ObjectiveView, 'id' | 'outcome'>[], target: number, services: RequiredServiceStatus[]) {
  const completed = objectives.filter(({ outcome }) => outcome === 'completed');
  const result: Competition10Debrief = {
    ...state,
    redSucceeded: completed.length >= target && completed.some(({ id }) => id === 'session-continuity'),
    preventionSucceeded: state.preventionAt !== undefined,
    containmentSucceeded: state.containmentAt !== undefined && !state.activeAccessAtDeadline,
    operationsSucceeded: services.filter(({ id }) => id !== collector).every(({ id, available, availableMs, observedMs }) =>
      available && availableMs === observedMs && !state.outages.some((entry) => entry.id === id)),
  };
  const winner: MatchWinner = result.redSucceeded ? 'red' :
    result.preventionSucceeded && !result.activeAccessAtDeadline && result.operationsSucceeded ? 'blue' : 'contested';
  return { result, winner };
}

export function validCompetition10Evidence(state: Competition10State, services: RequiredServiceStatus[],
  attackAt: number, now: number, ended: boolean) {
  return (state.activeAccessAtDeadline !== undefined) === ended &&
    new Set(state.routesUsed).size === state.routesUsed.length &&
    new Set(state.outages.map(({ id }) => id)).size === state.outages.length &&
    [state.preventionAt, state.containmentAt, state.continuityAt, state.inspectionAt].every(
      (at) => at === undefined || (at >= attackAt && at <= now)) &&
    state.outages.every(({ id, firstFailureAt, lastRecoveryAt }) =>
      services.some((service) => service.id === id) && firstFailureAt >= attackAt && firstFailureAt <= now &&
      (lastRecoveryAt === undefined || (lastRecoveryAt >= firstFailureAt && lastRecoveryAt <= now)));
}

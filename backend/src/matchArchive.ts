import { z } from 'zod';
import {
  EventSeveritySchema, HistoricalMatch, HistoricalPlayer, MatchConfig, MatchConfigSchema, MatchHistoryEntry,
  RoleSchema, teamNoteActionSchema, teamNoteLimit,
} from '../../shared';
import { debriefEventLimit, SimulationMatch } from './simulation/match';
import { projectSimulation } from './simulation/projection';
import { objectiveTarget } from './simulation/objectives';
import { adjudicateCompetition10, competition10DebriefSchema, validCompetition10Evidence } from './simulation/competition10';
import { portalMetricsSchema } from './simulation/portalAccess';
import { playerId, timestamp } from './simulation/snapshotValidation';
import { operationsArchive } from './simulation/teamOperations';
import { trafficMetricsSchema } from './simulation/traffic';

export const matchIdSchema = z.guid();
export const historicalPlayer = z.object({
  id: playerId, name: z.string().trim().min(1).max(64), role: RoleSchema,
}).strict();
const integer = z.number().int().safe();
const count = integer.nonnegative();
const percent = z.number().min(0).max(100);
const noteList = z.array(teamNoteActionSchema.omit({ kind: true }).extend({
  authorId: playerId, authorName: historicalPlayer.shape.name, at: timestamp,
})).max(teamNoteLimit);
const winner = z.enum(['red', 'blue', 'tie', 'contested']);
const eventId = count.positive();
const team = z.enum(['red', 'blue']);

const debrief = z.object({
  winner, availabilityPoints: count, recoveryPoints: count, objectivePoints: count,
  preventionPoints: count.optional(), disruptionPoints: count.optional(), timelineTruncated: z.boolean(),
  competition10: competition10DebriefSchema.optional(),
}).strict();
const view = z.object({
  scenario: z.string().min(1),
  score: z.object({ red: integer, blue: integer }).strict(),
  debrief,
  operational: z.literal(true).optional(),
  segments: z.array(z.object({ id: z.string(), name: z.string(), cidr: z.string() }).strict()),
  devices: z.array(z.object({
    id: z.string(), name: z.string(), os: z.string().optional(),
    status: z.enum(['operational', 'degraded', 'offline', 'unknown']),
    category: z.enum(['workstation', 'linux-server', 'windows-server', 'dns', 'monitoring', 'router', 'firewall']).optional(),
    interfaces: z.array(z.object({ name: z.string(), address: z.string(), segment: z.string(),
      prefix: z.number().int().min(24).max(32).optional(), up: z.boolean().optional() }).strict()),
    services: z.array(z.object({
      unit: z.string(), port: count, running: z.boolean(), available: z.boolean(),
      dependencies: z.array(z.object({ deviceId: z.string(), unit: z.string() }).strict()).optional(),
    }).strict()).optional(),
  }).strict()),
  links: z.array(z.object({
    from: z.string(), to: z.string(), probe: z.enum(['ICMP', 'HTTP']), reachable: z.boolean(),
  }).strict()),
  objectives: z.array(z.object({
    id: z.enum(['web-disruption', 'account-activity', 'config-drift', 'session-continuity', 'workflow-verification']),
    title: z.string(), description: z.string(),
    outcome: z.enum(['available', 'completed', 'contained', 'expired', 'exhausted']),
    interruptions: count.optional(),
  }).strict()).min(1).max(3),
  objectiveTarget: z.union([z.literal(2), z.literal(3)]).optional(),
  competitionVersion: z.literal(10).optional(),
  portalMetrics: portalMetricsSchema.optional(),
  trafficMetrics: trafficMetricsSchema.optional(),
  requiredServices: z.array(z.object({
    id: z.string(), name: z.string(), available: z.boolean(), uptimePercent: percent,
    availableMs: count, observedMs: count,
  }).strict()),
  events: z.array(z.object({
    id: eventId, at: timestamp, deviceId: z.string().nullable(), unit: z.string(),
    kind: z.enum(['phase', 'service', 'incident', 'defense', 'objective']),
    severity: EventSeveritySchema, message: z.string(), team: team.optional(),
    observation: z.enum(['match', 'central', 'local', 'debrief']),
  }).strict()).min(1).max(debriefEventLimit),
  scoreHistory: z.array(z.object({
    at: timestamp, team, category: z.enum(['availability', 'disruption', 'objective', 'prevention', 'remediation']),
    points: integer, description: z.string(), eventId: eventId.optional(),
  }).strict()).max(256).optional(),
  availabilityHistory: z.array(z.object({
    at: timestamp, availabilityPoints: count, disruptionPoints: count, uptime: z.array(percent),
  }).strict()).max(60).optional(),
}).strict();

export const matchArchiveSchema = z.object({
  version: z.literal(1),
  matchId: matchIdSchema,
  roomId: z.string().min(1).max(256),
  settings: MatchConfigSchema,
  startedAt: timestamp,
  attackAt: timestamp,
  completedAt: timestamp,
  scoringVersion: z.enum(['legacy-v1', 'competition-v2', 'competition-v3', 'competition-v4', 'competition-v5', 'competition-v6', 'competition-v7', 'competition-v8', 'competition-v9', 'competition-v10']),
  rosterSource: z.enum(['start', 'legacy-room']),
  participants: z.array(historicalPlayer).min(1),
  omittedEvents: count,
  view,
  notes: z.object({ red: noteList, blue: noteList }).strict(),
  teamOperations: operationsArchive.optional(),
}).strict().superRefine((record, context) => {
  const { startedAt, attackAt, completedAt, participants, settings, scoringVersion, notes, omittedEvents, view } = record;
  const { debrief, score, scoreHistory, availabilityHistory, events, requiredServices } = view;
  const duration = settings.durationMinutes * 60_000;
  const prep = settings.preparationSeconds === undefined ? Math.min(60_000, duration / 4) : settings.preparationSeconds * 1000;
  const competitive = scoringVersion !== 'legacy-v1';
  const integrated = settings.accessRules === 2;
  const staged = settings.objectiveRules !== undefined;
  const v10 = settings.objectiveRules === 2;
  const target = staged ? objectiveTarget(settings.difficulty) : undefined;
  const evidence = debrief.competition10;
  const adjudication = evidence && target && adjudicateCompetition10(evidence, view.objectives, target, requiredServices);
  const roster = new Map(participants.map(({ id, role }) => [id, role]));
  const totals = { red: 0, blue: 0 };
  for (const entry of scoreHistory ?? []) totals[entry.team] += entry.points;
  if (completedAt !== startedAt + duration || attackAt !== startedAt + prep || roster.size !== participants.length ||
      (scoringVersion === 'competition-v4') !== (settings.maintenanceProfile === 'kernel') ||
      (scoringVersion === 'competition-v5') !== (!integrated && settings.scenario === 'corporate-enterprise') ||
      (scoringVersion === 'competition-v6') !== (!integrated && settings.scenario === 'e-commerce') ||
      (scoringVersion === 'competition-v7') !== (settings.scenario === 'portal-access-v1') ||
      (scoringVersion === 'competition-v8') !== (integrated && !staged) ||
      (scoringVersion === 'competition-v9') !== (staged && !v10) ||
      (scoringVersion === 'competition-v10') !== v10 ||
      (view.competitionVersion === 10) !== v10 || !!evidence !== v10 ||
      (evidence && (!validCompetition10Evidence(evidence, requiredServices, attackAt, completedAt, true) ||
        (evidence.continuityAt !== undefined) !== (view.objectives[1]?.outcome === 'completed') ||
        (evidence.inspectionAt !== undefined) !== (view.objectives[2]?.outcome === 'completed') ||
        evidence.redSucceeded !== adjudication?.result.redSucceeded ||
        evidence.operationsSucceeded !== adjudication?.result.operationsSucceeded ||
        evidence.preventionSucceeded !== adjudication?.result.preventionSucceeded ||
        evidence.containmentSucceeded !== adjudication?.result.containmentSucceeded)) ||
      view.objectiveTarget !== target ||
      (staged ? view.objectives[1]?.id !== 'session-continuity' || view.objectives[2]?.id !== 'workflow-verification' ||
        view.objectives[0].interruptions !== undefined || view.objectives.slice(1).some(({ outcome, interruptions }) =>
          interruptions === undefined || (outcome === 'contained' && !interruptions))
        : view.objectives.some(({ id, interruptions }) => id === 'session-continuity' ||
          id === 'workflow-verification' || interruptions !== undefined)) ||
      (settings.trafficRules === 1) !== !!view.trafficMetrics ||
      (settings.identityRules === 1) !== !!view.portalMetrics?.identity ||
      (view.trafficMetrics && view.trafficMetrics.forwarded > view.trafficMetrics.flows) ||
      (integrated || settings.scenario === 'portal-access-v1'
        ? (!view.portalMetrics || view.objectives.length !== (staged ? 3 : 1) || view.objectives[0].id !== 'account-activity' ||
          view.portalMetrics.impactMs > completedAt - attackAt)
        : view.portalMetrics !== undefined || view.objectives.length !== 3) ||
      competitive !== Boolean(scoreHistory) || competitive !== Boolean(availabilityHistory) ||
      Boolean(view.operational) !== (settings.ruleset !== 'classic') || (competitive && !view.operational) ||
      score.red !== debrief.objectivePoints || score.blue !== debrief.availabilityPoints + debrief.recoveryPoints +
        (debrief.preventionPoints ?? 0) - (debrief.disruptionPoints ?? 0) ||
      debrief.winner !== (adjudication ? adjudication.winner : target ? (view.objectives.filter(({ outcome }) => outcome === 'completed').length >= target ? 'red' : 'blue') :
        integrated ? (view.objectives[0].outcome === 'completed' ? 'red' : 'blue') :
        score.red === score.blue ? 'tie' : score.red > score.blue ? 'red' : 'blue') ||
      (competitive && (totals.red !== score.red || totals.blue !== score.blue || availabilityHistory?.length !== 60)) ||
      debrief.timelineTruncated !== (omittedEvents > 0) ||
      events.some(({ id, at }, i) => id !== omittedEvents + i + 1 || at < (events[i - 1]?.at ?? startedAt) || at > completedAt) ||
      events.at(-1)?.at !== completedAt ||
      requiredServices.some(({ observedMs, availableMs }) => observedMs !== completedAt - attackAt || availableMs > observedMs) ||
      availabilityHistory?.some((sample, i) => sample.at <= (availabilityHistory[i - 1]?.at ?? attackAt) ||
        sample.at > completedAt || sample.uptime.length !== requiredServices.length) ||
      scoreHistory?.some((entry, i) => entry.at < (scoreHistory[i - 1]?.at ?? attackAt) || entry.at > completedAt ||
        (entry.eventId !== undefined && entry.eventId > omittedEvents + events.length)) ||
      (['red', 'blue'] as const).some((side) => notes[side].some(({ authorId, at }) =>
        at < startedAt || at >= completedAt || (roster.has(authorId) ? roster.get(authorId) !== side : record.rosterSource === 'start'))) ||
      (['red', 'blue'] as const).some((side) => record.teamOperations?.[side].records.some((item) =>
        item.team !== side || item.createdAt < startedAt || item.updatedAt < item.createdAt || item.updatedAt >= completedAt ||
        [item.creatorId, ...(('assignee' in item && item.assignee) ? [item.assignee] : [])].some((id) =>
          roster.has(id) ? roster.get(id) !== side : record.rosterSource === 'start')))) {
    context.addIssue({ code: 'custom', message: 'Invalid archived timeline, roster, or result' });
  }
});

export type MatchArchive = z.infer<typeof matchArchiveSchema>;

export function captureArchive(roomId: string, matchId: string, settings: MatchConfig, participants: HistoricalPlayer[],
  rosterSource: MatchArchive['rosterSource'], match: SimulationMatch): MatchArchive {
  const { scenario, score, debrief, operational, segments, devices, links, objectives, objectiveTarget, requiredServices,
    events, scoreHistory, availabilityHistory, portalMetrics, trafficMetrics, competitionVersion } = projectSimulation(match, roomId, '', 'spectator');
  return matchArchiveSchema.parse({
    version: 1, matchId, roomId, settings: { ...settings, ruleset: settings.ruleset ?? 'operational' }, participants, rosterSource,
    startedAt: match.startedAt, attackAt: match.preparationEndsAt, completedAt: match.endsAt,
    scoringVersion: competitionVersion === 10 ? 'competition-v10' : match.stagedObjectives ? 'competition-v9' : match.integratedAccessRules ? 'competition-v8' : match.statefulPortal ? 'competition-v7' :
      match.network.commerce ? 'competition-v6' : match.network.enterprise ? 'competition-v5' : match.network.kernels.size ? 'competition-v4' :
      match.network.inventory('web-01') ? 'competition-v3' : match.competition ? 'competition-v2' : 'legacy-v1',
    omittedEvents: match.eventVersion - events.length,
    view: { scenario, score, debrief, operational, segments, devices, links, objectives, objectiveTarget, requiredServices,
      ...(competitionVersion && { competitionVersion }),
      events, scoreHistory, availabilityHistory, ...(portalMetrics && { portalMetrics }), ...(trafficMetrics && { trafficMetrics }) },
    notes: { red: match.getNotes('red'), blue: match.getNotes('blue') },
    ...(match.operations.snapshot() && { teamOperations: { red: match.operations.view('red'), blue: match.operations.view('blue') } }),
  });
}

export function summarizeArchive(archive: MatchArchive): MatchHistoryEntry {
  const { matchId, roomId, startedAt, completedAt, participants, view, settings } = archive;
  return { matchId, roomId, startedAt, completedAt, difficulty: settings.difficulty, scenario: view.scenario,
    participants: participants.map(({ name, role }) => ({ name, role })), score: view.score, winner: view.debrief.winner,
    scoringVersion: archive.scoringVersion,
    serviceUptime: view.requiredServices.map(({ id, name, uptimePercent }) => ({ id, name, uptimePercent })),
    objectiveOutcomes: view.objectives.map(({ id, title, outcome }) => ({ id, title, outcome })),
  };
}

export function archivedView(archive: MatchArchive, role: HistoricalPlayer['role']): HistoricalMatch['view'] {
  const { roomId, completedAt, view, notes } = archive;
  return {
    ...view, roomId, phase: 'ended', role, serverNow: completedAt, phaseEndsAt: completedAt, matchEndsAt: completedAt,
    ...(role !== 'spectator' && { teamNotes: notes[role], ...(archive.teamOperations && { teamOperations: archive.teamOperations[role] }) }),
  };
}

export function projectArchive(archive: MatchArchive, role: HistoricalPlayer['role']): HistoricalMatch {
  const { settings, scoringVersion, rosterSource, omittedEvents } = archive;
  return { summary: summarizeArchive(archive), settings, scoringVersion, rosterSource, omittedEvents,
    view: archivedView(archive, role) };
}

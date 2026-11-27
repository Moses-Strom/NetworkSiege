import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  operationId, teamChangeLimit, teamOperationsViewSchema, teamRecordLimit,
  TeamEvidence, TeamOperationReply, TeamOperationsAction, TeamOperationsView, TeamRecord,
} from '../../../shared';
import type { SimulationMatch } from './match';
import { CommandError } from './filesystem';

type Side = TeamRecord['team'];
const receiptLimit = 256;
const receipt = z.object({
  requestId: operationId, recordId: operationId, actor: z.string().uuid(), digest: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();
const teamState = teamOperationsViewSchema.extend({ receipts: z.array(receipt).max(receiptLimit) }).strict();
export const operationsSnapshot = z.object({ red: teamState, blue: teamState }).strict();
export const operationsArchive = z.object({ red: teamOperationsViewSchema, blue: teamOperationsViewSchema }).strict();
const emptyTeam = (): z.infer<typeof teamState> => ({ records: [], history: [], receipts: [] });

export class TeamOperations {
  private state: z.infer<typeof operationsSnapshot> = { red: emptyTeam(), blue: emptyTeam() };

  snapshot() {
    if (this.state.red.records.length || this.state.blue.records.length) return this.state;
    return undefined;
  }

  restore(value: z.infer<typeof operationsSnapshot>, match: SimulationMatch, players: ReadonlyMap<string, { role: string | null }>) {
    for (const team of ['red', 'blue'] as const) {
      const { records, history, receipts } = value[team];
      const byId = new Map(records.map((record) => [record.id, record]));
      const validTime = (at: number) => at >= match.startedAt && at < match.endsAt && at <= match.now;
      if (byId.size !== records.length || records.some((record) =>
        record.team !== team || !validTime(record.createdAt) || !validTime(record.updatedAt) ||
        record.updatedAt < record.createdAt ||
        (players.has(record.creatorId) && players.get(record.creatorId)?.role !== team) ||
        ('assignee' in record && record.assignee && players.has(record.assignee) && players.get(record.assignee)?.role !== team) ||
        ('deviceId' in record && record.deviceId && !match.network.hosts.has(record.deviceId)) ||
        (record.kind === 'task' && record.investigationId && byId.get(record.investigationId)?.kind !== 'investigation')) ||
        history.some((event, index) => !validTime(event.at) || event.at < (history[index - 1]?.at ?? 0) ||
          event.kind !== byId.get(event.recordId)?.kind || event.revision > byId.get(event.recordId)!.revision) ||
        new Set(receipts.map(({ actor, requestId }) => actor + '/' + requestId)).size !== receipts.length ||
        receipts.some(({ recordId }) => !byId.has(recordId))) {
        throw new Error('Invalid Team Operations state');
      }
    }
    this.state = value;
  }

  view(team: Side): TeamOperationsView {
    const { records, history } = this.state[team];
    return { records, history };
  }

  save(author: { id: string; name: string; role: Side }, action: TeamOperationsAction, now: number,
    assign: (id: string) => string | undefined, knows: (id: string) => boolean,
    evidence: () => TeamEvidence[]): { reply: TeamOperationReply; changed: boolean } {
    const { records, history, receipts } = this.state[author.role];
    const { fields, requestId, edit } = action;
    const digest = createHash('sha256').update(JSON.stringify(action)).digest('hex');
    const prior = receipts.find((item) => item.actor === author.id && item.requestId === requestId);
    const result = (record: TeamRecord, status: TeamOperationReply['status'], changed = false) =>
      ({ reply: { requestId, record, status }, changed });
    if (prior) {
      if (prior.digest !== digest) throw new CommandError('This operation request was already used');
      return result(records.find(({ id }) => id === prior.recordId)!, 'saved');
    }
    const index = records.findIndex(({ id }) => id === (edit?.id ?? requestId));
    const previous = records[index];
    if (edit) {
      if (!previous || previous.kind !== fields.kind) throw new CommandError('Team record is unavailable');
      if (previous.revision !== edit.expectedRevision) return result(previous, 'conflict');
    } else {
      if (previous) throw new CommandError('This operation request was already used');
      if (records.length >= teamRecordLimit) throw new CommandError('This team has reached the match record limit');
    }

    const metadata = {
      id: previous?.id ?? requestId, team: author.role, creatorId: previous?.creatorId ?? author.id,
      creatorName: previous?.creatorName ?? author.name, createdAt: previous?.createdAt ?? now, updatedAt: now,
      revision: (previous?.revision ?? 0) + 1,
    };
    const beforeDevice = previous && 'deviceId' in previous ? previous.deviceId : undefined;
    if ('deviceId' in fields && fields.deviceId && fields.deviceId !== beforeDevice && !knows(fields.deviceId)) {
      throw new CommandError('Choose a device known to your player');
    }
    const beforeAssignee = previous && 'assignee' in previous ? previous.assignee : undefined;
    const assignee = 'assignee' in fields ? fields.assignee : undefined;
    const assigneeName = assignee === beforeAssignee && previous && 'assigneeName' in previous
      ? previous.assigneeName : assignee ? assign(assignee) : undefined;
    if (assignee && !assigneeName) throw new CommandError('Choose an authorized teammate in this match');

    let catalog: Map<string, TeamEvidence> | undefined;
    function resolve(key: string, retained: TeamEvidence[], allowed?: TeamEvidence['kind'][]): TeamEvidence {
      const cached = retained.find((item) => item.key === key);
      if (!cached) catalog ??= new Map(evidence().map((item) => [item.key, item]));
      const item = cached ?? catalog?.get(key);
      if (!item || (allowed && !allowed.includes(item.kind))) throw new CommandError('Evidence is unavailable');
      return item;
    }

    let record: TeamRecord;
    switch (fields.kind) {
      case 'task': {
        const before = previous?.kind === 'task' ? previous : undefined;
        if (fields.investigationId && !records.some(({ id, kind }) => id === fields.investigationId && kind === 'investigation')) {
          throw new CommandError('Investigation is unavailable');
        }
        record = { ...fields, ...metadata, assigneeName,
          target: fields.targetKey ? resolve(fields.targetKey, before?.target ? [before.target] : [], ['service', 'objective']) : undefined,
          completedAt: fields.status === 'Completed' ? before?.completedAt ?? now : undefined };
        break;
      }
      case 'investigation': {
        const before = previous?.kind === 'investigation' ? previous : undefined;
        const { evidenceKeys, ...body } = fields;
        record = { ...body, ...metadata, assigneeName,
          resolvedAt: fields.status === 'Resolved' || fields.status === 'Closed' ? before?.resolvedAt ?? now : undefined,
          evidence: [...new Set(evidenceKeys)].map((key) => resolve(key, before?.evidence ?? [])) };
        break;
      }
      case 'note':
        record = { ...fields, ...metadata };
        break;
      case 'discovery':
        record = { ...fields, ...metadata,
          target: resolve(fields.targetKey, previous?.kind === 'discovery' ? [previous.target] : [], ['observation', 'device', 'service', 'advisory']) };
        break;
    }

    if (index < 0) records.push(record);
    else records[index] = record;
    const status = 'status' in record ? record.status : undefined;
    const statusChanged = previous && 'status' in previous && previous.status !== status;
    if (!previous) {
      history.push({ recordId: record.id, kind: record.kind, title: record.title, revision: record.revision,
        actorName: author.name, at: now, action: 'Created' });
    }
    if (beforeAssignee !== assignee || statusChanged || previous) {
      const event = { recordId: record.id, kind: record.kind, title: record.title, revision: record.revision, actorName: author.name, at: now };
      if (beforeAssignee !== assignee) history.push({ ...event, action: 'Assigned', detail: assigneeName ?? 'Unassigned' });
      if (statusChanged) history.push({ ...event, action: 'Status changed', detail: status });
      if (previous && beforeAssignee === assignee && !statusChanged) history.push({ ...event, action: 'Updated' });
    }
    if (history.length > teamChangeLimit) history.splice(0, history.length - teamChangeLimit);
    receipts.push({ requestId, recordId: record.id, actor: author.id, digest });
    if (receipts.length > receiptLimit) receipts.shift();
    return result(record, 'saved', true);
  }
}

export function operationEvidence(match: SimulationMatch, player: string, team: Side): TeamEvidence[] {
  if (match.phase === 'ended') return [];
  const options: TeamEvidence[] = match.operations.view(team).records.flatMap((record) =>
    record.kind === 'task' ? [{ key: 'task/' + record.id, kind: 'task', label: record.title }] : []);
  const knows = (id: string) => match.knows(player, team, id);
  for (const host of match.network.hosts.values()) {
    if (!knows(host.id)) continue;
    options.push({ key: 'device/' + host.id, kind: 'device', deviceId: host.id, label: host.id });
    if (team !== 'blue') continue;
    const inventory = match.network.inventory(host.id);
    if (inventory) options.push({ key: 'advisory/' + host.id, kind: 'advisory', label: inventory.advisory.id,
      deviceId: host.id, at: match.now, details: [inventory.finding, 'Installed build ' + inventory.version] });
  }
  if (team === 'blue') {
    for (const unit of match.network.services.values()) {
      if (!knows(unit.deviceId)) continue;
      options.push({ key: 'service/' + unit.id, kind: 'service', label: unit.deviceId + ' · ' + unit.unit,
        deviceId: unit.deviceId, at: match.now, details: [unit.startedAt === null ? 'Stopped' : 'Running'] });
    }
    for (const alert of match.detectionAlerts() ?? []) {
      if (!alert.evidence.every(({ deviceId }) => knows(deviceId))) continue;
      options.push({ key: 'alert/' + alert.id, kind: 'alert', label: 'Alert #' + alert.id + ' · ' + alert.rule,
        alertId: alert.id, at: alert.at, deviceId: alert.evidence[0]?.deviceId,
        details: alert.evidence.map(({ deviceId, message }) => (deviceId + ' · ' + message).slice(0, 512)) });
    }
    for (const event of match.events) {
      if (event.private || (event.deviceId && (!event.collected || !knows(event.deviceId)))) continue;
      const token = createHash('sha256').update(JSON.stringify(event)).digest('hex').slice(0, 32);
      options.push({ key: 'event/' + token, kind: 'event', label: (event.unit + ' · ' + event.message).slice(0, 240),
        deviceId: event.deviceId ?? undefined, at: event.at, details: [event.message.slice(0, 512)] });
    }
  }
  if (team === 'red') {
    for (const { definition } of match.incidents) {
      if (match.network.routedScenario || definition.id === match.assignedObjective) {
        options.push({ key: 'objective/' + definition.id, kind: 'objective', label: definition.title });
      }
    }
  }
  const observations = match.playerObservations(player);
  for (const item of observations?.exposures ?? []) {
    if (!knows(item.deviceId)) continue;
    options.push({ key: 'observation/exposure/' + item.deviceId, kind: 'observation', label: item.deviceId + ' · observed services',
      deviceId: item.deviceId, at: item.at, details: [
        item.targetAddress ?? 'Observed endpoint',
        item.endpoints.map(({ port, transport, protocol }) => port + '/' + transport + ' ' + protocol).join(', ').slice(0, 512),
      ] });
  }
  for (const [index, probe] of (observations?.probes ?? []).entries()) {
    if (!knows(probe.from) || !knows(probe.to)) continue;
    const token = createHash('sha256').update(JSON.stringify([index, probe])).digest('hex').slice(0, 32);
    options.push({ key: 'observation/probe/' + token, kind: 'observation', label: probe.to + ' · ' + probe.probe,
      deviceId: probe.to, at: probe.at, details: [(probe.targetAddress ?? probe.to) + ' · ' + (probe.reachable ? 'Reachable' : 'Unreachable')] });
  }
  return options;
}

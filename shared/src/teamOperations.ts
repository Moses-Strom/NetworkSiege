import { z } from 'zod';

export const operationId = z.string().regex(/^[0-9a-f]{32}$/);
export const operationTeam = z.enum(['red', 'blue']);
const person = z.string().uuid();
const device = z.string().min(1).max(32);
const time = z.number().int().nonnegative().max(8.64e15);
const revision = z.number().int().positive().safe();
const title = z.string().trim().min(1).max(100);
const description = z.string().trim().max(1200);
const evidenceKey = z.string().min(1).max(160);
const status = z.enum(['Not started', 'In progress', 'Blocked', 'Completed', 'Canceled']);
const investigationStatus = z.enum(['Open', 'Investigating', 'Contained', 'Resolved', 'Closed']);
const priority = z.enum(['Low', 'Normal', 'High', 'Critical']);
const severity = z.enum(['Low', 'Medium', 'High', 'Critical']);
const task = z.object({
  kind: z.literal('task'), title, description, status, priority, assignee: person.optional(),
  deviceId: device.optional(), investigationId: operationId.optional(), targetKey: evidenceKey.optional(),
}).strict();
const investigation = z.object({
  kind: z.literal('investigation'), title, description, status: investigationStatus, severity,
  assignee: person.optional(), notes: description, resolution: description,
}).strict();
const note = z.object({
  kind: z.literal('note'), title, description: description.min(1).max(400), pinned: z.boolean(), deviceId: device.optional(),
}).strict();
const discovery = z.object({
  kind: z.literal('discovery'), title, description, targetKey: evidenceKey,
}).strict();
const fields = z.discriminatedUnion('kind', [
  task, investigation.extend({ evidenceKeys: z.array(evidenceKey).max(16) }), note, discovery,
]);
const evidence = z.object({
  key: evidenceKey,
  kind: z.enum(['alert', 'event', 'device', 'service', 'advisory', 'observation', 'task', 'objective']),
  label: z.string().min(1).max(240),
  deviceId: device.optional(),
  alertId: z.number().int().positive().safe().optional(),
  at: time.optional(),
  details: z.array(z.string().max(512)).max(2).optional(),
}).strict();
const metadata = {
  id: operationId, team: operationTeam, creatorId: person, creatorName: z.string().min(1).max(64),
  createdAt: time, updatedAt: time, revision,
};
export const teamRecordSchema = z.discriminatedUnion('kind', [
  task.extend({ ...metadata, completedAt: time.optional(), target: evidence.optional(), assigneeName: z.string().min(1).max(64).optional() }),
  investigation.extend({ ...metadata, evidence: z.array(evidence).max(16), resolvedAt: time.optional(),
    assigneeName: z.string().min(1).max(64).optional() }),
  note.extend(metadata),
  discovery.extend({ ...metadata, target: evidence }),
]);

const change = z.object({
  recordId: operationId, kind: z.enum(['task', 'investigation', 'note', 'discovery']),
  at: time, actorName: z.string().min(1).max(64), revision, title,
  action: z.enum(['Created', 'Updated', 'Assigned', 'Status changed']),
  detail: z.string().max(100).optional(),
}).strict();
export const teamRecordLimit = 96;
export const teamChangeLimit = 192;
export const teamOperationsViewSchema = z.object({
  records: z.array(teamRecordSchema).max(teamRecordLimit), history: z.array(change).max(teamChangeLimit),
}).strict();
export const teamOperationsActionSchema = z.object({
  kind: z.literal('team-operation'), requestId: operationId,
  edit: z.object({ id: operationId, expectedRevision: revision }).strict().optional(),
  fields,
}).strict();

export type TeamOperationsAction = z.infer<typeof teamOperationsActionSchema>;
export type TeamRecordFields = z.infer<typeof fields>;
export type TeamRecord = z.infer<typeof teamRecordSchema>;
export type TeamEvidence = z.infer<typeof evidence>;
export type TeamOperationsView = z.infer<typeof teamOperationsViewSchema>;
export type TeamOperationReply = { requestId: string; status: 'saved' | 'conflict'; record: TeamRecord };

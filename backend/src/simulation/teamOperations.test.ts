import { randomBytes, randomUUID } from 'node:crypto';
import type { TeamEvidence, TeamOperationsAction } from '../../../shared';
import { SimulationMatch } from './match';
import { operationsSnapshot } from './teamOperations';

const id = () => randomBytes(16).toString('hex');
const actor = { id: randomUUID(), name: 'Blue operator', role: 'blue' } as const;
const room = () => new SimulationMatch(1000, 5, 'beginner', true, 'retention', 5, true);
const access = { key: 'device/web-01', kind: 'device', label: 'web-01', deviceId: 'web-01' } as const;

it('bounds history and retry receipts while retaining revisions and previously linked evidence', () => {
  const match = room();
  const records = match.operations;
  const initial: TeamOperationsAction = { kind: 'team-operation', requestId: id(), fields: {
    kind: 'investigation', title: 'Track availability', description: '', notes: '', resolution: '', severity: 'High',
    status: 'Open', evidenceKeys: [access.key],
  } };
  const mutate = (action: TeamOperationsAction, evidence: TeamEvidence[] = []) =>
    records.save(actor, action, match.now, () => undefined, () => false, () => evidence);
  mutate(initial, [access]);
  const firstEdit = { ...initial, requestId: id(), edit: { id: initial.requestId, expectedRevision: 1 } };
  mutate(firstEdit);
  for (let revision = 2; revision <= 270; revision++) {
    const action = { ...initial, requestId: id(), edit: { id: initial.requestId, expectedRevision: revision } };
    expect(mutate(action).reply.record.revision).toBe(revision + 1);
  }
  expect(records.view('blue').history).toHaveLength(192);
  expect(records.snapshot()!.blue.receipts).toHaveLength(256);
  expect(mutate(firstEdit).reply).toMatchObject({ status: 'conflict', record: { revision: 271, evidence: [access] } });
  expect(() => mutate(initial)).toThrow('This operation request was already used');
  expect(records.view('red').records).toEqual([]);

  const restart = room();
  const snapshot = operationsSnapshot.parse(JSON.parse(JSON.stringify(records.snapshot())));
  restart.operations.restore(snapshot, restart, new Map([[actor.id, actor]]));
  expect(restart.operations.view('blue')).toEqual(records.view('blue'));
  expect(restart.operations.view('blue')).not.toHaveProperty('receipts');
});

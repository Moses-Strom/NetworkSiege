import { useEffect, useId, useState } from 'react';
import type {
  SimulationSnapshot, TeamEvidence, TeamOperationsAction, TeamOperationsView, TeamRecord, TeamRecordFields,
} from '../../../shared/src/types';
import type { useLobby } from '../useLobby';

type Kind = TeamRecord['kind'];
const labels: Record<Kind, string> = { task: 'Tasks', investigation: 'Investigations', note: 'Notes', discovery: 'Shared discoveries' };
const taskStatuses = ['Not started', 'In progress', 'Blocked', 'Completed', 'Canceled'] as const;
const investigationStatuses = ['Open', 'Investigating', 'Contained', 'Resolved', 'Closed'] as const;
const priorities = ['Low', 'Normal', 'High', 'Critical'] as const;
const severities = ['Low', 'Medium', 'High', 'Critical'] as const;
const newId = () => Array.from(window.crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
const timestamp = (at: number) => new Date(at).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
const newLabels: Record<Kind, string> = { task: 'New task', investigation: 'New investigation', note: 'New note', discovery: 'New discovery' };

export type InvestigationLink = { alertKey?: string; id?: string; choose?: boolean };
type Editor = { fields: TeamRecordFields; base?: TeamRecord; request?: TeamOperationsAction };
type Props = {
  view: SimulationSnapshot;
  lobby: ReturnType<typeof useLobby>;
  available: boolean;
  operations: TeamOperationsView;
  link?: InvestigationLink;
  openEvidence: (item: TeamEvidence) => void;
  legacyNotes?: React.ReactNode;
};

function defaultFields(kind: Kind): TeamRecordFields {
  const common = { title: '', description: '' };
  switch (kind) {
    case 'task': return { kind, ...common, status: 'Not started', priority: 'Normal' };
    case 'investigation': return { kind, ...common, status: 'Open', severity: 'Medium', evidenceKeys: [], notes: '', resolution: '' };
    case 'note': return { kind, ...common, pinned: false };
    case 'discovery': return { kind, ...common, targetKey: '' };
  }
}

function editable(record: TeamRecord): TeamRecordFields {
  const { title, description, kind } = record;
  switch (kind) {
    case 'task': {
      const { status, priority, assignee, deviceId, investigationId, targetKey } = record;
      return { kind, title, description, status, priority, assignee, deviceId, investigationId, targetKey };
    }
    case 'investigation': {
      const { assignee, severity, status, notes, resolution, evidence } = record;
      return { kind, title, description, assignee, severity, status, notes, resolution, evidenceKeys: evidence.map(({ key }) => key) };
    }
    case 'note': return { kind, title, description, pinned: record.pinned, deviceId: record.deviceId };
    case 'discovery': return { kind, title, description, targetKey: record.targetKey };
  }
}

export function OperationsTimeline({ history, recordId, through }: {
  history: TeamOperationsView['history']; recordId?: string; through?: number;
}) {
  const events = history.filter((item) => (!recordId || item.recordId === recordId) && (through === undefined || item.at <= through));
  if (!events.length) return <p className="hint">No retained changes for this view.</p>;
  return <ol className="timeline" aria-label="Team workflow timeline">
    {events.slice().reverse().map(({ recordId: id, revision, action, title, actorName, at, detail }) =>
      <li key={id + '/' + revision + '/' + action}>
        <div><time dateTime={new Date(at).toISOString()}>{timestamp(at)}</time><strong>{actorName}</strong></div>
        <p>{action}{recordId ? '' : ' · ' + title}{detail && ' · ' + detail}</p>
      </li>)}
  </ol>;
}

export function TeamOperations({ view, lobby, available, operations, link, openEvidence, legacyNotes }: Props) {
  const heading = useId();
  const [kind, setKind] = useState<Kind>('task');
  const [selected, setSelected] = useState<string>();
  const [editor, setEditor] = useState<Editor>();
  const [attach, setAttach] = useState<string>();
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [owner, setOwner] = useState('');
  const [deviceFilter, setDeviceFilter] = useState('');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [response, setResponse] = useState('');
  const [evidenceSelection, setEvidenceSelection] = useState('');
  const readOnly = view.phase === 'ended';
  const active = operations.records.find(({ id }) => id === selected);
  const investigations = operations.records.filter((record): record is Extract<TeamRecord, { kind: 'investigation' }> => record.kind === 'investigation');
  const teammates = readOnly ? [] : (lobby.snapshot?.players ?? []).filter((player) => player.role === view.role);
  const catalog = new Map((view.teamEvidence ?? []).map((item) => [item.key, item]));

  useEffect(() => {
    if (!link) return;
    setKind('investigation');
    setQuery('');
    setStatus('');
    setOwner('');
    setResponse('');
    setEvidenceSelection('');
    setSelected(link.id);
    setAttach(link.choose ? link.alertKey : undefined);
    setEditor(!link.id && !link.choose && link.alertKey ? { fields: {
      kind: 'investigation', title: 'Investigate alert #' + link.alertKey.slice(6), description: '',
      notes: '', resolution: '', severity: 'Medium', status: 'Open', evidenceKeys: [link.alertKey],
    } } : undefined);
  }, [link]);

  useEffect(() => {
    const result = lobby.teamOperation;
    if (!result || !editor?.request || result.requestId !== editor.request.requestId) return;
    if (result.status === 'saved') {
      setSelected(result.record.id);
      setEditor(undefined);
      setResponse('Saved revision ' + result.record.revision + '.');
    }
  }, [editor, lobby.teamOperation]);

  const draft = editor?.fields;
  const latest = editor?.base && operations.records.find(({ id }) => id === editor.base?.id);
  const rejected = editor?.request?.requestId === lobby.teamOperation?.requestId && lobby.teamOperation?.status === 'conflict'
    ? lobby.teamOperation.record : undefined;
  const conflict = latest && editor?.base && latest.revision > editor.base.revision && (!lobby.busy || !editor.request)
    ? latest : rejected;
  const editorEvidence = editor?.base?.kind === 'investigation' ? editor.base.evidence : [];
  if (editor?.base && 'target' in editor.base && editor.base.target && !catalog.has(editor.base.target.key)) {
    catalog.set(editor.base.target.key, editor.base.target);
  }
  const options = Array.from(catalog.values());
  const noteDevices = new Set<string>();
  for (const record of operations.records) {
    if (record.kind === 'note' && record.deviceId) noteDevices.add(record.deviceId);
  }
  const selectedEvidence = draft?.kind === 'investigation' ? draft.evidenceKeys.map((key) =>
    editorEvidence.find((item) => item.key === key) ?? catalog.get(key)).filter((item): item is TeamEvidence => !!item) : [];
  const visible = operations.records.filter((record) => record.kind === kind &&
    (!query || (record.title + ' ' + record.description).toLowerCase().includes(query.toLowerCase())) &&
    (!status || ('status' in record && record.status === status)) &&
    (!owner || ('assignee' in record && (record.assignee ?? '-') === owner)) &&
    (record.kind !== 'note' || ((!deviceFilter || record.deviceId === deviceFilter) && (!pinnedOnly || record.pinned))))
    .sort((left, right) => Number(right.kind === 'note' && right.pinned) - Number(left.kind === 'note' && left.pinned) ||
      right.updatedAt - left.updatedAt);
  const owners = new Map(teammates.map(({ id, name }) => [id, name]));
  for (const record of operations.records) {
    if ('assignee' in record && record.assignee && record.assigneeName) owners.set(record.assignee, record.assigneeName);
  }
  function switchTo(next: Kind) {
    setKind(next);
    setQuery('');
    setStatus('');
    setOwner('');
    setDeviceFilter('');
    setPinnedOnly(false);
    setAttach(undefined);
    setSelected(undefined);
    setEditor(undefined);
    setEvidenceSelection('');
    setResponse('');
  }
  function patch(values: Partial<TeamRecordFields> & { kind?: never }) {
    setEditor((current) => current && { ...current, fields: Object.assign({ ...current.fields }, values), request: undefined });
  }
  function select(record: TeamRecord) {
    setSelected(record.id);
    setResponse('');
    setEvidenceSelection('');
    if (attach && record.kind === 'investigation') {
      const fields = editable(record);
      if (fields.kind === 'investigation' && !fields.evidenceKeys.includes(attach)) {
        if (fields.evidenceKeys.length === 16) {
          setResponse('Remove an evidence link before attaching another.');
          setEditor({ base: record, fields });
          return;
        }
        fields.evidenceKeys.push(attach);
      }
      setEditor({ base: record, fields });
      setAttach(undefined);
    } else setEditor(undefined);
  }
  function reconcile(latest: TeamRecord, keepChanges: boolean) {
    if (!editor?.base) return;
    const fields = editable(latest);
    if (keepChanges) {
      const base = editable(editor.base);
      for (const [key, value] of Object.entries(editor.fields)) {
        if (JSON.stringify(value) !== JSON.stringify(base[key as keyof TeamRecordFields])) Object.assign(fields, { [key]: value });
      }
    }
    setEditor({ base: latest, fields });
    setResponse('');
  }
  const evidenceList = (items: TeamEvidence[]) => <ul className="ops-evidence">
    {items.map((item) => <li key={item.key}>
      <strong>{item.label}</strong> <span className="hint">· {item.kind}</span>
      {item.at !== undefined && <div><time dateTime={new Date(item.at).toISOString()}>{timestamp(item.at)}</time></div>}
      {item.details?.map((detail, index) => <div key={index}>{detail}</div>)}
      {!readOnly && (view.devices.some(({ id }) => id === item.deviceId) || item.kind === 'alert' || item.kind === 'event' || item.kind === 'task') &&
        <button type="button" className="secondary" onClick={() => {
          if (item.kind === 'task') {
            switchTo('task');
            setSelected(item.key.slice(5));
          } else openEvidence(item);
        }}>{item.kind === 'alert' || item.kind === 'event' ? 'Open Monitoring' : item.kind === 'task' ? 'Open task' : 'Open virtual system'}</button>}
    </li>)}
  </ul>;
  const disabled = !available || lobby.busy;

  return <section className="panel operations" aria-labelledby={heading}>
    <div className="monitoring-header"><h2 id={heading}>Team Operations</h2>
      {!readOnly && <button type="button" className="secondary" disabled={disabled} onClick={() => {
        setSelected(undefined);
        setResponse('');
        setEditor({ fields: defaultFields(kind) });
      }}>{newLabels[kind]}</button>}
    </div>
    <nav className="ops-tabs" aria-label="Team Operations sections">
      {(Object.keys(labels) as Kind[]).map((key) => <button type="button" className="secondary" key={key}
        aria-pressed={kind === key} onClick={() => switchTo(key)}>{labels[key]}</button>)}
    </nav>
    <div className="score-filters">
      <label>Search <input value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      {(kind === 'task' || kind === 'investigation') && <>
        <label>Filter status<select value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">All statuses</option>
          {(kind === 'task' ? taskStatuses : investigationStatuses).map((value) => <option key={value}>{value}</option>)}
        </select></label>
        <label>Filter assignee<select value={owner} onChange={(event) => setOwner(event.target.value)}>
          <option value="">Anyone</option><option value="-">Unassigned</option>
          {Array.from(owners).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>
      </>}
      {kind === 'note' && <>
        <label>Filter device<select value={deviceFilter} onChange={(event) => setDeviceFilter(event.target.value)}>
          <option value="">All devices</option>
          {Array.from(noteDevices).sort().map((id) => <option key={id}>{id}</option>)}
        </select></label>
        <label className="ops-check"><input type="checkbox" checked={pinnedOnly}
          onChange={(event) => setPinnedOnly(event.target.checked)} /> Pinned only</label>
      </>}
    </div>
    {attach && <p role="status">Choose an investigation to link alert #{attach.slice(6)}.</p>}
    {response && <p role="status">{response}</p>}
    {!visible.length && <p className="hint">No {labels[kind].toLowerCase()} match this view.</p>}
    {!!visible.length && <div className="ops-table" tabIndex={0} role="region" aria-label={labels[kind] + ' results'}><table>
      <thead><tr><th scope="col">Title</th>{(kind === 'task' || kind === 'investigation') && <>
        <th scope="col">Assignee</th><th scope="col">{kind === 'task' ? 'Priority' : 'Severity'}</th><th scope="col">Status</th>
      </>}{kind === 'task' && <th scope="col">Related device</th>}<th scope="col">Updated</th></tr></thead>
      <tbody>{visible.map((record) => <tr key={record.id}>
        <th scope="row"><button type="button" className="event-device" aria-pressed={selected === record.id}
          onClick={() => select(record)}>{record.title}</button>{record.kind === 'note' && record.pinned && ' · Pinned'}</th>
        {(record.kind === 'task' || record.kind === 'investigation') && <>
          <td>{record.assigneeName ?? 'Unassigned'}{!readOnly && record.assignee &&
            (!teammates.some(({ id }) => id === record.assignee) ? ' · Left' :
              !teammates.some(({ id, connected }) => id === record.assignee && connected) ? ' · Offline' : '')}</td>
          <td>{record.kind === 'task' ? record.priority : record.severity}</td><td>{record.status}</td>
        </>}
        {record.kind === 'task' && <td>{record.deviceId ?? record.target?.deviceId ?? '—'}</td>}
        <td><time dateTime={new Date(record.updatedAt).toISOString()}>{timestamp(record.updatedAt)}</time></td>
      </tr>)}</tbody>
    </table></div>}
    {active && !editor && <section className="ops-detail" aria-label="Selected record">
      <div className="monitoring-header"><h3>{active.title}</h3>{!readOnly && <button type="button" className="secondary"
        disabled={disabled} onClick={() => setEditor({ base: active, fields: editable(active) })}>Edit</button>}</div>
      <p className="hint">{active.creatorName} · Created {timestamp(active.createdAt)} · Revision {active.revision}</p>
      <p className="note-text">{active.description}</p>
      {'deviceId' in active && active.deviceId && <p>Virtual device · {active.deviceId}</p>}
      {'target' in active && active.target && <><h4>Server observation</h4>{evidenceList([active.target])}</>}
      {active.kind === 'task' && <>
        {active.completedAt !== undefined && <p>Completed {timestamp(active.completedAt)}</p>}
        {active.investigationId && <button type="button" className="secondary" onClick={() => {
          switchTo('investigation');
          setSelected(active.investigationId);
        }}>Open linked investigation</button>}
      </>}
      {active.kind === 'investigation' && <>
        <h4>Linked evidence</h4>{active.evidence.length ? evidenceList(active.evidence) : <p className="hint">No evidence linked.</p>}
        {active.notes && <><h4>Investigation notes</h4><p className="note-text">{active.notes}</p></>}
        {active.resolution && <><h4>Resolution</h4><p className="note-text">{active.resolution}</p></>}
        {active.resolvedAt !== undefined && <p>Resolution recorded {timestamp(active.resolvedAt)}</p>}
        <h4>Follow-up tasks</h4>
        {operations.records.filter((record) => record.kind === 'task' && record.investigationId === active.id).map((task) =>
          <button type="button" key={task.id} className="secondary" onClick={() => {
            switchTo('task');
            setSelected(task.id);
          }}>{task.title}</button>)}
        {!readOnly && <button type="button" className="secondary" disabled={disabled} onClick={() => {
          switchTo('task');
          const fields = defaultFields('task');
          if (fields.kind === 'task') setEditor({ fields: { ...fields, investigationId: active.id } });
        }}>Create follow-up task</button>}
      </>}
      <h4>Timeline</h4><OperationsTimeline history={operations.history} recordId={active.id} />
    </section>}
    {editor && draft && !readOnly && <form className="ops-editor" aria-label="Edit team record" onSubmit={(event) => {
      event.preventDefault();
      if (disabled || conflict || !draft.title.trim()) return;
      const request: TeamOperationsAction = editor.request ?? {
        kind: 'team-operation', requestId: newId(), fields: draft,
        ...(editor.base && { edit: { id: editor.base.id, expectedRevision: editor.base.revision } }),
      };
      setEditor({ ...editor, request });
      lobby.simulate(request);
    }}>
      {conflict && <div className="ops-conflict" role="status">
        <p>{conflict.creatorName}'s record now has revision {conflict.revision}. Review the latest values before saving your draft.</p>
        <dl>{Object.entries(editable(conflict)).filter(([key, value]) => key !== 'kind' && value !== undefined)
          .map(([key, value]) => <div key={key}><dt>{({
            title: 'Title', description: 'Description', status: 'Status', priority: 'Priority', assignee: 'Assignee',
            deviceId: 'Device', investigationId: 'Investigation', targetKey: 'Reference', severity: 'Severity',
            notes: 'Notes', resolution: 'Resolution', evidenceKeys: 'Evidence', pinned: 'Pinned',
          } as Record<string, string>)[key]}</dt><dd>{key === 'assignee' && 'assigneeName' in conflict
            ? conflict.assigneeName : Array.isArray(value) ? value.join(', ') || 'None' : String(value) || '—'}</dd></div>)}</dl>
        {editor.request && !rejected && <button type="button" className="secondary" disabled={disabled}
          onClick={() => { if (editor.request) lobby.simulate(editor.request); }}>Retry previous save</button>}
        <button type="button" className="secondary" onClick={() => reconcile(conflict, false)}>Load latest values</button>
        <button type="button" className="secondary" onClick={() => reconcile(conflict, true)}>Reapply my field changes</button>
      </div>}
      <fieldset disabled={disabled}>
        <legend>{editor.base ? 'Edit ' + kind : newLabels[kind]}</legend>
        <label>Title<input required maxLength={100} value={draft.title} onChange={(event) => patch({ title: event.target.value })} /></label>
        <label>{draft.kind === 'note' || draft.kind === 'discovery' ? 'Player observation' : 'Description'}
          <textarea rows={3} required={draft.kind === 'note'} maxLength={draft.kind === 'note' ? 400 : 1200}
            value={draft.description} onChange={(event) => patch({ description: event.target.value })} /></label>
        <div className="ops-fields">
          {(draft.kind === 'task' || draft.kind === 'investigation') && <>
            <label>Assignee<select value={draft.assignee ?? ''} onChange={(event) => patch({ assignee: event.target.value || undefined })}>
              <option value="">Unassigned</option>
              {draft.assignee && !teammates.some(({ id }) => id === draft.assignee) &&
                <option value={draft.assignee}>{owners.get(draft.assignee)} · Left</option>}
              {teammates.map(({ id, name, connected }) => <option key={id} value={id}>{name}{!connected && ' · Offline'}</option>)}
            </select></label>
            <label>Status<select value={draft.status} onChange={(event) => patch({ status: event.target.value as typeof draft.status })}>
              {(draft.kind === 'task' ? taskStatuses : investigationStatuses).map((value) => <option key={value}>{value}</option>)}
            </select></label>
          </>}
          {(draft.kind === 'task' || draft.kind === 'note') && <label>Virtual device<select value={draft.deviceId ?? ''}
            onChange={(event) => patch({ deviceId: event.target.value || undefined })}>
            <option value="">No device</option>
            {draft.deviceId && !view.devices.some(({ id }) => id === draft.deviceId) && <option>{draft.deviceId}</option>}
            {view.devices.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select></label>}
          {draft.kind === 'task' && <>
            <label>Priority<select value={draft.priority} onChange={(event) => patch({ priority: event.target.value as typeof draft.priority })}>
              {priorities.map((value) => <option key={value}>{value}</option>)}
            </select></label>
            <label>Investigation<select value={draft.investigationId ?? ''} onChange={(event) => patch({ investigationId: event.target.value || undefined })}>
              <option value="">None</option>{investigations.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
            </select></label>
          </>}
          {(draft.kind === 'task' || draft.kind === 'discovery') && <label>{draft.kind === 'task' ? 'Service or objective' : 'Server observation'}
            <select required={draft.kind === 'discovery'} value={draft.targetKey ?? ''}
              onChange={(event) => patch({ targetKey: event.target.value || undefined })}>
              <option value="">{draft.kind === 'task' ? 'None' : 'Choose an observation'}</option>
              {options.filter((item) => (draft.kind === 'task' ? ['service', 'objective'] : ['device', 'service', 'advisory', 'observation'])
                .includes(item.kind)).map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
            </select></label>}
          {draft.kind === 'note' && <label className="ops-check"><input type="checkbox" checked={draft.pinned}
            onChange={(event) => patch({ pinned: event.target.checked })} /> Pin note</label>}
          {draft.kind === 'investigation' && <label>Severity<select value={draft.severity}
            onChange={(event) => patch({ severity: event.target.value as typeof draft.severity })}>
            {severities.map((value) => <option key={value}>{value}</option>)}
          </select></label>}
        </div>
        {draft.kind === 'investigation' && <>
          <label>Investigation notes<textarea rows={3} maxLength={1200} value={draft.notes}
            onChange={(event) => patch({ notes: event.target.value })} /></label>
          <label>Resolution summary<textarea rows={2} maxLength={1200} value={draft.resolution}
            onChange={(event) => patch({ resolution: event.target.value })} /></label>
          <div className="ops-fields"><label>Server evidence<select value={evidenceSelection}
            onChange={(event) => setEvidenceSelection(event.target.value)}>
            <option value="">Choose a record</option>
            {options.filter(({ key }) => !draft.evidenceKeys.includes(key)).map(({ key, label, kind }) =>
              <option key={key} value={key}>{kind} · {label}</option>)}
          </select></label><button type="button" className="secondary" disabled={!evidenceSelection || draft.evidenceKeys.length >= 16}
            onClick={() => {
              if (catalog.has(evidenceSelection)) patch({ evidenceKeys: [...draft.evidenceKeys, evidenceSelection] });
              setEvidenceSelection('');
            }}>Link evidence</button></div>
          {draft.evidenceKeys.map((key) => <div className="ops-linked" key={key}>
            <span>{selectedEvidence.find((item) => item.key === key)?.label ?? key}</span>
            <button type="button" className="secondary" onClick={() => patch({ evidenceKeys: draft.evidenceKeys.filter((item) => item !== key) })}>
              Remove evidence
            </button>
          </div>)}
        </>}
        <div className="ops-actions">
          <button type="submit" disabled={!!conflict}>Save {kind}</button>
          <button type="button" className="secondary" onClick={() => setEditor(undefined)}>Cancel</button>
        </div>
      </fieldset>
    </form>}
    {kind === 'note' && legacyNotes}
  </section>;
}

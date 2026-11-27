import { KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import type { AvailabilitySample, SimulationAction, SimulationSnapshot, TerminalContextView, TerminalEntry, TerminalSessionView } from '../../../shared/src/types';
import type { useLobby } from '../useLobby';
import { Topology } from './Topology';
import { InvestigationLink, OperationsTimeline, TeamOperations } from './TeamOperations';
import './GameWorkspace.css';

const phaseNames = { preparation: 'Preparation', attack: 'Attack', ended: 'Ended' };
const roleNames = { blue: 'Blue team', red: 'Red team', spectator: 'Spectator' };
const outcomeNames = {
  available: 'Available', pending: 'Response window', completed: 'Completed', contained: 'Contained', expired: 'Expired',
  exhausted: 'Defended',
};
const emptyHistory: TerminalEntry[] = [];
function terminalTone({ command, result }: TerminalEntry) {
  if (result.exitCode === 3 || (result.exitCode === 1 && !result.output)) return 'warning';
  if (result.exitCode !== 0) return 'error';
  if (/^(ssh|exit|recovery)\b/.test(command)) return 'success';
  return 'output';
}

const formatCountdown = (ms: number) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

function useElapsed(serverNow: number, active: boolean) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const receivedAt = performance.now();
    setElapsed(0);
    if (!active) return;
    const timer = window.setInterval(() => setElapsed(performance.now() - receivedAt), 1000);
    return () => window.clearInterval(timer);
  }, [serverNow, active]);
  return elapsed;
}

function Terminal({ id, hostName, terminal, entries, durable, available, offline, busy, visible, focusCommand, run }: {
  id: string; hostName: string; terminal: TerminalContextView; entries: TerminalEntry[]; durable: boolean;
  available: boolean; offline: boolean; busy: boolean; visible: boolean; focusCommand: boolean; run: (command: string) => void;
}) {
  const [command, setCommand] = useState('');
  const historyIndex = useRef<number | null>(null);
  const draft = useRef('');
  const output = useRef<HTMLDivElement>(null);
  const [clearAfter, setClearAfter] = useState<TerminalEntry | null>();
  const [hint, setHint] = useState('');
  const [interrupted, setInterrupted] = useState(false);
  const [submitted, setSubmitted] = useState<{ command: string; prompt: string }>();
  const input = useRef<HTMLInputElement>(null);
  const wasAtBottom = useRef(true);
  const lastClear = entries.reduce((latest, entry, index) => entry.result.clear ? index : latest, -1);
  const localClear = clearAfter ? entries.indexOf(clearAfter) : -1;
  useEffect(() => {
    if (visible && wasAtBottom.current && output.current) output.current.scrollTop = output.current.scrollHeight;
  }, [entries, visible, interrupted, hint, submitted]);
  useEffect(() => {
    if (visible && available && focusCommand) input.current?.focus({ preventScroll: true });
  }, [visible, available, focusCommand]);
  useEffect(() => { if (!busy) setSubmitted(undefined); }, [busy]);
  useEffect(() => {
    setCommand('');
    setHint('');
    setInterrupted(false);
    historyIndex.current = null;
  }, [terminal.host, terminal.user]);
  const prompt = `${terminal.user}@${terminal.host ?? hostName}:${terminal.cwd}${terminal.user === 'root' ? '#' : '$'}`;

  function submit() {
    if (!available || busy || !command.trim()) return;
    wasAtBottom.current = true;
    setSubmitted({ command: command.trim(), prompt });
    run(command.trim());
    setCommand('');
    setInterrupted(false);
    setHint('');
    historyIndex.current = null;
  }

  function navigate(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    const key = event.key.toLowerCase();
    if (event.ctrlKey && !event.altKey && (key === 'l' || (key === 'c' && !window.getSelection()?.toString() &&
      event.currentTarget.selectionStart === event.currentTarget.selectionEnd))) {
      event.preventDefault();
      wasAtBottom.current = true;
      if (key === 'l') {
        if (durable) { if (available && !busy) run('clear'); }
        else setClearAfter(entries[entries.length - 1] ?? null);
        setInterrupted(false);
      }
      else { setCommand(''); setInterrupted(true); historyIndex.current = null; }
      setHint('');
      return;
    }
    if (event.ctrlKey && !event.altKey && (key === 'a' || key === 'e')) {
      event.preventDefault();
      const offset = key === 'a' ? 0 : command.length;
      event.currentTarget.setSelectionRange(offset, offset);
      return;
    }
    if (event.key === 'Enter') { event.preventDefault(); submit(); return; }
    if (event.key === 'Tab' && !event.shiftKey && command.trim() && !hint && !busy) {
      const prefix = command.replace(/^\s+/, '');
      const options = prefix.startsWith('cd ') || prefix.startsWith('cat ')
        ? ['/etc', '/tmp', '/var/log', '/etc/passwd', '/etc/ssh/sshd_config'].map((path) => prefix.split(' ')[0] + ' ' + path)
        : ['apt', 'apt-cache', 'apt-mark', 'cat', 'cd', 'chgrp', 'chmod', 'chown', 'clear', 'curl', 'dig', 'dpkg', 'dpkg-query',
          'detectctl', 'dnf', 'edit', 'exercisectl', 'exit', 'find', 'grep', 'groups', 'help', 'hostname', 'id', 'ip', 'journalctl', 'ls', 'nmap', 'passwd',
          'patchctl', 'ping', 'portalctl', 'pwd', 'reboot', 'recovery', 'rpm', 'shopctl', 'shutdown', 'ssh', 'uname',
          'resolverctl', 'ss', 'sshd', 'sshctl', 'stat', 'sudo', 'systemctl', 'ufw', 'usermod', 'whoami'];
      const matches = options.filter((option) => option.startsWith(prefix) && option !== prefix);
      if (matches.length) {
        event.preventDefault();
        if (matches.length === 1) setCommand(matches[0] + ' ');
        else setHint(matches.join('   '));
      }
      return;
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    if (!entries.length || busy) return;
    event.preventDefault();
    if (historyIndex.current === null) {
      if (event.key === 'ArrowDown') return;
      draft.current = command;
      historyIndex.current = entries.length;
    }
    const index = Math.max(0, historyIndex.current + (event.key === 'ArrowUp' ? -1 : 1));
    historyIndex.current = index < entries.length ? index : null;
    setCommand(entries[index]?.command ?? draft.current);
  }

  return (
    <section aria-label="Virtual terminal" className="terminal">
      <div className="terminal-header"><h3>Virtual terminal</h3><span>{terminal.user}@{terminal.host ?? hostName}</span></div>
      {offline && <p className="terminal-offline" role="status">This virtual device is offline.</p>}
      <div ref={output} className="terminal-scroll" tabIndex={0} aria-label="Terminal scrollback" onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        wasAtBottom.current = scrollHeight - scrollTop - clientHeight < 24;
      }}>
        <div className="terminal-output" role="log" aria-label="Terminal output">
          {entries.length === 0 && clearAfter === undefined && !submitted && <p>Type help for supported commands.</p>}
          {entries.slice(Math.max(lastClear, localClear) + 1).map((entry, index) => {
            const { command: previous, result } = entry;
            return <div className="terminal-entry" data-tone={terminalTone(entry)} key={index}>
              <p><span className="terminal-path">{result.prompt}</span> {previous}</p>
              {result.output && <pre>{result.output}</pre>}
              {result.exitCode !== 0 && <span className="terminal-exit">Exit status {result.exitCode}</span>}
            </div>;
          })}
          {interrupted && <p>^C</p>}
          {hint && <p>{hint}</p>}
          {busy && submitted && <p><span className="terminal-path">{submitted.prompt}</span> {submitted.command}</p>}
        </div>
        <div className="terminal-prompt" aria-busy={busy && Boolean(submitted)}>
          <label htmlFor={`virtual-command-${id}`} className="sr-only">Virtual command</label>
          <span className="terminal-path" title={terminal.cwd}>{busy && submitted ? '…' : prompt}</span>
          <input ref={input} id={`virtual-command-${id}`} value={command} disabled={!available} readOnly={busy}
            onChange={(event) => { setHint(''); setCommand(event.target.value); }} onKeyDown={navigate} autoComplete="off"
            autoCapitalize="none" enterKeyHint="send" spellCheck={false} maxLength={512} />
        </div>
      </div>
    </section>
  );
}

function DeviceConsole({ host, view, openTerminal, consoleHost }: {
  host: SimulationSnapshot['devices'][number]; view: SimulationSnapshot; openTerminal?: () => void; consoleHost?: string;
}) {
  const heading = useId();
  const { services, exposure } = host;
  const links = view.links.filter(({ from, to }) => from === host.id || to === host.id);
  const notes = view.teamNotes?.filter(({ deviceId }) => deviceId === host.id) ?? [];
  for (const record of view.teamOperations?.records ?? []) {
    if (record.kind === 'note' && record.deviceId === host.id) notes.push({
      authorId: record.creatorId, requestId: record.id, authorName: record.creatorName, text: record.description, at: record.updatedAt,
    });
  }
  const category = host.category && ({
    workstation: 'Workstation', 'linux-server': 'Linux server', 'windows-server': 'Windows server',
    dns: 'DNS server', monitoring: 'Monitoring server', router: 'Router', firewall: 'Firewall',
  })[host.category];
  return (
    <section className="panel device-console" aria-labelledby={heading}>
      <div className="device-heading">
        <div><h2 id={heading}>{host.name}</h2>{(category || host.os) && <p className="hint">{[category, host.os].filter(Boolean).join(' · ')}</p>}</div>
        <span className="health" data-healthy={host.status === 'operational'}>{host.status === 'unknown' ? 'Health unknown' : host.status}</span>
      </div>
      <dl className="interfaces">
        {host.interfaces.map(({ name, address, prefix, up }) => <div key={name + address}><dt>{name}</dt>
          <dd>{address || 'Unaddressed'}{address && prefix !== undefined && `/${prefix}`}{up === false && ' · Down'}</dd></div>)}
      </dl>
      {host.routeTable !== undefined && <details className="device-detail">
        <summary>Routing table</summary>
        <pre className="route-table">{host.routeTable || 'No active routes'}</pre>
      </details>}
      {!!services?.length && (
        <div className="service-table">
          <table aria-label="Device services">
            <thead><tr><th scope="col">Unit</th><th scope="col">Port</th><th scope="col">Process</th><th scope="col">Check</th></tr></thead>
            <tbody>{services.map(({ unit, port, running, available: healthy }) => (
              <tr key={unit}>
                <th scope="row" className="mono">{unit}</th><td>{port}</td><td>{running ? 'Running' : 'Stopped'}</td>
                <td><span className="health" data-healthy={healthy}>{healthy ? 'Available' : 'Unavailable'}</span></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {services?.some(({ dependencies }) => dependencies?.length) && <details className="device-detail">
        <summary>Service dependencies</summary>
        <ul className="connections">{services.filter(({ dependencies }) => dependencies?.length)
          .map(({ unit, dependencies }) => <li key={unit}><strong className="mono">{unit}</strong>
            <span>{dependencies?.map(({ deviceId, unit }) => `${deviceId}/${unit}`).join(', ')}</span></li>)}</ul>
      </details>}
      {exposure && <div className="device-detail"><h3>Observed service exposure</h3>
        <p className="hint">Last checked from {exposure.from}{exposure.targetAddress && ` to ${exposure.targetAddress}`} at {new Date(exposure.at).toISOString().slice(11, 19)} UTC</p>
        {exposure.endpoints.length ? <ul className="connections">{exposure.endpoints.map(({ port, protocol, transport }) =>
          <li key={`${port}/${transport}`}><span className="mono">{port}/{transport}</span><span>{protocol}</span></li>)}</ul> :
          <p className="hint">No exposed services observed in this check.</p>}
      </div>}
      <div className="device-detail"><h3>Connectivity</h3>
        {links.length ? <ul className="connections">{links.map(({ from, to, sourceAddress, targetAddress, probe, reachable, at }) => {
          const peer = from === host.id ? to : from;
          const name = view.devices.find(({ id }) => id === peer)?.name ?? view.segments.find(({ id }) => id === peer)?.name ?? peer;
          return <li key={`${from}/${sourceAddress}/${to}/${targetAddress}/${probe}`}><span>{name} <small>{at !== undefined && (from === host.id ? 'To · ' : 'From · ')}{probe}
            {(sourceAddress || targetAddress) && ` · ${sourceAddress ?? from} → ${targetAddress ?? to}`}{at !== undefined &&
            ` · ${new Date(at).toISOString().slice(11, 19)} UTC`}</small></span>
            <span className="health" data-healthy={reachable}>{reachable ? 'Reachable' : 'Unavailable'}</span></li>;
        })}</ul> : <p className="hint">No connectivity checks available.</p>}
      </div>
      {!!notes.length && <details className="device-detail"><summary>Related team notes ({notes.length})</summary>
        <ul className="connections">{notes.map((note) => <li key={note.authorId + note.requestId}>
          <strong>{note.authorName}</strong><span className="note-text">{note.text}</span>
        </li>)}</ul>
      </details>}
      {openTerminal ? <button type="button" className="secondary device-terminal" onClick={openTerminal}>Open in Terminal</button>
        : view.phase !== 'ended' && <p className="hint device-detail">No console access. Use the virtual Terminal to connect when authorized.</p>}
      {consoleHost && consoleHost !== host.id && <p className="hint device-context">
        This console is connected to <code>{consoleHost}</code>. Use <code>exit</code> to return to {host.name}.
      </p>}
    </section>
  );
}

function Availability({ view }: { view: SimulationSnapshot }) {
  const heading = useId();
  return (
    <section className="panel" aria-labelledby={heading}>
      <h2 id={heading}>Required services</h2>
      <ul className="service-summary">
        {view.requiredServices.map(({ id, name, available, uptimePercent, observedMs }) => (
          <li key={id}><span>{name}</span><span className="health" data-healthy={available}>{available ? 'Available' : 'Unavailable'}</span>
            <small>{observedMs ? `${uptimePercent}% uptime in Attack` : 'Awaiting Attack measurements'}</small></li>
        ))}
      </ul>
    </section>
  );
}

function Timeline({ view, inspect, throughMoment = Infinity }: {
  view: SimulationSnapshot; inspect?: (id: string) => void; throughMoment?: number;
}) {
  const heading = useId();
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [scoringOnly, setScoringOnly] = useState(false);
  const [team, setTeam] = useState('all');
  const [device, setDevice] = useState('all');
  const [period, setPeriod] = useState('all');
  const [unit, setUnit] = useState('all');
  const [severity, setSeverity] = useState('all');
  const [from, setFrom] = useState('');
  const [through, setThrough] = useState('');
  const scoreByEvent = new Map<number, NonNullable<SimulationSnapshot['scoreHistory']>[number]>();
  for (const entry of view.scoreHistory ?? []) {
    if (entry.eventId !== undefined) scoreByEvent.set(entry.eventId, entry);
  }
  const title = view.phase === 'ended' ? 'Event timeline' : view.role === 'blue' ? 'Monitoring' : 'Match activity';
  const attackStartedAt = view.matchEndsAt - (view.requiredServices[0]?.observedMs ?? 0);
  const eventDevices = Array.from(new Set(view.events.map(({ deviceId }) => deviceId ?? 'match'))).sort();
  const eventUnits = Array.from(new Set(view.events.map((event) => event.unit))).sort();
  const showFilters = view.role === 'blue' || Boolean(view.debrief);
  const earliest = from ? Date.parse(from) : -Infinity;
  const latest = through ? Date.parse(through) + 59_999 : Infinity;
  const invalidRange = earliest > latest;
  const events = view.events.filter(({ id, at, kind, deviceId, unit: source, message, severity: level, team: actor }) =>
    (filter === 'all' || filter === kind) && (!scoringOnly || scoreByEvent.has(id)) &&
    (team === 'all' || team === (actor ?? 'system')) && (device === 'all' || device === (deviceId ?? 'match')) &&
    (unit === 'all' || unit === source) && (severity === 'all' || severity === level) &&
    at >= earliest && at <= latest && at <= throughMoment &&
    (period === 'all' || (period === 'preparation' ? at < attackStartedAt : at >= attackStartedAt)) &&
    [deviceId, source, message, level].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const feeds = view.devices.filter(({ forwarding }) => forwarding !== undefined);
  return (
    <section className="panel monitoring" aria-labelledby={heading}>
      <div className="monitoring-header"><h2 id={heading}>{title}</h2>
        {(view.role === 'blue' || view.phase === 'ended') &&
          <label className="event-filter">Activity type<select value={filter} onChange={(event) => setFilter(event.target.value)}>
            <option value="all">All activity</option><option value="incident">{view.operational ? 'Security alerts' : 'Incidents'}</option>
            <option value="defense">Defensive responses</option><option value="service">Services</option>
            <option value="phase">Match phases</option>
            {view.phase === 'ended' && <option value="objective">Objectives</option>}
          </select></label>}
      </div>
      <label className="monitoring-search">Search events
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {showFilters && <div className="score-filters">
        {view.debrief && <label>Period<select value={period} onChange={(event) => setPeriod(event.target.value)}>
          <option value="all">Entire match</option><option value="preparation">Preparation</option><option value="attack">Attack and finish</option>
        </select></label>}
        <label>Event device<select value={device} onChange={(event) => setDevice(event.target.value)}>
          <option value="all">All devices</option>
          {eventDevices.map((id) => <option key={id} value={id}>{id === 'match' ? 'Match' : id}</option>)}
        </select></label>
        <label>Event source<select value={unit} onChange={(event) => setUnit(event.target.value)}>
          <option value="all">All sources</option>
          {eventUnits.map((source) => <option key={source} value={source}>{source}</option>)}
        </select></label>
        <label>Severity<select value={severity} onChange={(event) => setSeverity(event.target.value)}>
          <option value="all">All levels</option><option value="info">Info</option>
          <option value="warning">Warning</option><option value="error">Error</option><option value="critical">Critical</option>
        </select></label>
        <label>From (local time)<input type="datetime-local" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
        <label>Through (local time)<input type="datetime-local" value={through} onChange={(event) => setThrough(event.target.value)} /></label>
        {view.debrief && view.events.some((event) => event.team) && <label>Acting team<select value={team} onChange={(event) => setTeam(event.target.value)}>
          <option value="all">Any actor</option><option value="blue">Blue</option><option value="red">Red</option>
          <option value="system">System or unknown</option>
        </select></label>}
      </div>}
      {view.debrief && view.scoreHistory && <label className="score-toggle">
        <input type="checkbox" checked={scoringOnly} onChange={(event) => setScoringOnly(event.target.checked)} />
        Show only events linked to points
      </label>}
      {view.monitoringOnline === false && <p className="hint">Central collection is offline. Previously collected events are shown.</p>}
      {feeds.length > 0 && <ul className="forwarding-status" aria-label="Journal forwarders">
        {feeds.map(({ id, name, forwarding }) => <li key={id}>{name} · {forwarding}</li>)}
      </ul>}
      {view.debrief?.timelineTruncated && <p className="hint">Showing the most recent retained events.</p>}
      {invalidRange ? <p className="hint" role="status">Choose an end time at or after the start time.</p> :
        !events.length && <p className="hint">No events match this view.</p>}
      <ol className="timeline" aria-label={title}>
        {[...events].reverse().map(({ id, at, severity, deviceId, unit, message, observation, team: actor }) => {
          const date = new Date(at).toISOString();
          const scoring = scoreByEvent.get(id);
          return (
            <li key={id} data-severity={severity}>
              <div><time dateTime={date}>{date.slice(11, 19)} UTC</time><span className="event-level">{severity}</span>
                {inspect && deviceId && view.devices.some(({ id }) => id === deviceId) ?
                  <button type="button" className="event-device" onClick={() => inspect(deviceId)}>{deviceId}</button> :
                  <span>{deviceId ?? 'Match'}</span>}<span>{unit}</span></div>
              <p>{message}</p>
              {observation && <div className="event-observation">
                <span>{{ match: 'Match announcement', central: 'Reached central monitoring',
                  local: 'Local journal only', debrief: 'Revealed in debrief' }[observation]}</span>
                {actor && <span>{roleNames[actor]}</span>}
                {scoring && <span>{roleNames[scoring.team]} +{scoring.points} pts</span>}
              </div>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function DetectionAlerts({ alerts, openConsole, operations, focusAlert, investigate }: {
  alerts: NonNullable<SimulationSnapshot['detectionAlerts']>;
  openConsole: (deviceId: string) => void;
  operations?: SimulationSnapshot['teamOperations'];
  focusAlert?: number;
  investigate: (link: InvestigationLink) => void;
}) {
  const heading = useId();
  const [status, setStatus] = useState('all');
  const [severity, setSeverity] = useState('all');
  const entries = useRef(new Map<number, HTMLDetailsElement>());
  useEffect(() => {
    if (focusAlert === undefined) return;
    setStatus('all');
    setSeverity('all');
  }, [focusAlert]);
  useEffect(() => {
    const focused = focusAlert === undefined ? undefined : entries.current.get(focusAlert);
    if (!focused) return;
    focused.open = true;
    focused.querySelector('summary')?.focus();
  }, [focusAlert, status, severity]);
  const visible = alerts.filter((alert) =>
    (status === 'all' || alert.acknowledged === (status === 'acknowledged')) &&
    (severity === 'all' || alert.severity === severity));
  const names = { 'customer-failure': 'Customer workflow failure', 'service-outages': 'Correlated service outages' };
  return <section className="panel" aria-labelledby={heading}>
    <div className="monitoring-header"><h2 id={heading}>Detection alerts</h2>
      <button type="button" className="secondary" onClick={() => openConsole('soc-01')}>Open collector console</button>
    </div>
    <div className="score-filters">
      <label>Alert status<select value={status} onChange={(event) => setStatus(event.target.value)}>
        <option value="all">All statuses</option><option value="open">Open</option><option value="acknowledged">Acknowledged</option>
      </select></label>
      <label>Alert severity<select value={severity} onChange={(event) => setSeverity(event.target.value)}>
        <option value="all">All levels</option><option value="warning">Warning</option><option value="critical">Critical</option>
      </select></label>
    </div>
    {visible.length === 0 && <p className="hint">No alerts match these filters.</p>}
    <ul className="timeline">
      {[...visible].reverse().map((alert) => <li key={alert.id} data-severity={alert.severity}>
        <details ref={(node) => {
          if (node) entries.current.set(alert.id, node);
          else entries.current.delete(alert.id);
        }}>
          <summary>#{alert.id} · {names[alert.rule]} · {alert.severity} · {alert.acknowledged ? 'Acknowledged' : 'Open'}</summary>
          {alert.evidence.map(({ id, at, deviceId, message }) => <div key={id}>
            <time dateTime={new Date(at).toISOString()}>{new Date(at).toISOString().slice(11, 19)} UTC</time>
            {' '}· Event #{id} · <button type="button" className="event-device" onClick={() => openConsole(deviceId)}>{deviceId}</button>
            <p>{message}</p>
          </div>)}
          {operations && <div className="ops-actions">
            <button type="button" className="secondary" onClick={() => investigate({ alertKey: 'alert/' + alert.id })}>Create investigation</button>
            {operations.records.some(({ kind }) => kind === 'investigation') &&
              <button type="button" className="secondary" onClick={() => investigate({ alertKey: 'alert/' + alert.id, choose: true })}>Link to investigation</button>}
            {operations.records.map((record) => record.kind === 'investigation' && record.evidence.some(({ alertId }) => alertId === alert.id)
              ? <button type="button" className="secondary" key={record.id} onClick={() => investigate({ id: record.id })}>{record.title}</button>
              : null)}
          </div>}
        </details>
      </li>)}
    </ul>
  </section>;
}

const scoreCategories = {
  availability: 'Availability', disruption: 'Disruption penalty', objective: 'Objective',
  prevention: 'Prevention', remediation: 'Remediation',
};

function Scoring({ view, historical }: { view: SimulationSnapshot; historical: boolean }) {
  const heading = useId();
  const [category, setCategory] = useState('all');
  const [team, setTeam] = useState('all');
  const entries = view.scoreHistory ?? [];
  const categories = Object.entries(scoreCategories).filter(([value]) => entries.some((entry) => entry.category === value));
  const filtered = entries.filter((entry) => (category === 'all' || category === entry.category) &&
    (team === 'all' || team === entry.team));
  return <section className="panel" aria-labelledby={heading}>
    <h2 id={heading}>Score history</h2>
    {!historical && (view.role === 'blue' || view.debrief) && <p className="hint">
      Availability is worth up to 60 points based on cumulative reachability during Attack. Blue-caused downtime can subtract up to 15 points.
      Verified prevention and recovery awards are disclosed at match end.
    </p>}
    {!historical && (view.role === 'red' || view.debrief) && <p className="hint">Each completed objective earns 30 points once.</p>}
    <div className="score-filters">
      <label>Category<select value={category} onChange={(event) => setCategory(event.target.value)}>
        <option value="all">All categories</option>
        {categories.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select></label>
      {view.debrief && <label>Team<select value={team} onChange={(event) => setTeam(event.target.value)}>
        <option value="all">Both teams</option><option value="blue">Blue</option><option value="red">Red</option>
      </select></label>}
    </div>
    {!filtered.length && <p className="hint">No score changes match this view.</p>}
    <ol className="timeline" aria-label="Score changes">
      {[...filtered].reverse().map(({ at, team: side, category: kind, points, description, eventId }, index) => {
        const date = new Date(at).toISOString();
        return <li key={eventId ?? `${at}-${kind}-${index}`}>
          <div><time dateTime={date}>{date.slice(11, 19)} UTC</time><span>{roleNames[side]} · {scoreCategories[kind]}</span></div>
          <p><strong>{points > 0 ? '+' : ''}{points} pts</strong> · {description}</p>
        </li>;
      })}
    </ol>
  </section>;
}

function HistoryChart({ title, unit, data, minimum, maximum, startAt, endAt }: {
  title: string; unit: string; data: { at: number; value: number }[];
  minimum: number; maximum: number; startAt: number; endAt: number;
}) {
  const range = maximum - minimum;
  const duration = Math.max(1, endAt - startAt);
  return <figure className="history-chart">
    <figcaption>{title} · {data[data.length - 1]?.value ?? 0}{unit} at finish</figcaption>
    <div className="history-plot" aria-hidden="true">
      {data.map(({ at, value }) => <span key={at} style={{
        left: `${100 * (at - startAt) / duration}%`, bottom: `${100 * (value - minimum) / range}%`,
      }} />)}
    </div>
    <div className="history-axis" aria-hidden="true"><span>Attack start</span><span>Match end</span></div>
    <details>
      <summary>View data</summary>
      <div className="history-data">
        <table aria-label={title}><thead><tr><th scope="col">Time in Attack</th><th scope="col">Value</th></tr></thead>
          <tbody>{data.map(({ at, value }) => <tr key={at}>
            <td>{formatCountdown(at - startAt)}</td><td>{value}{unit}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>
  </figure>;
}

function DebriefCharts({ view }: { view: SimulationSnapshot }) {
  const heading = useId();
  const [service, setService] = useState(0);
  const samples = view.availabilityHistory ?? [];
  const first = samples[0];
  if (!first) return null;
  const endsAt = view.matchEndsAt;
  const startAt = endsAt - (view.requiredServices[0]?.observedMs ?? 0);
  const scoreAt = new Map<number, { blue: number; red: number }>();
  let score = { blue: 0, red: 0 };
  scoreAt.set(startAt, score);
  for (const { at, team, points } of view.scoreHistory ?? []) {
    score = { ...score, [team]: score[team] + points };
    scoreAt.set(at, score);
  }
  scoreAt.set(endsAt, score);
  const progression = Array.from(scoreAt.entries());
  const minimum = Math.min(0, ...progression.map(([, point]) => point.blue));
  const maximum = Math.max(60, ...progression.map(([, point]) => Math.max(point.blue, point.red)));
  return <section className="panel" aria-labelledby={heading}>
    <h2 id={heading}>Match progression</h2>
    <label className="chart-service">Required service<select value={service} onChange={(event) => setService(Number(event.target.value))}>
      {view.requiredServices.map(({ id, name }, index) => <option key={id} value={index}>{name}</option>)}
    </select></label>
    <HistoryChart title="Cumulative reachable uptime" unit="%" minimum={0} maximum={100} startAt={startAt} endAt={endsAt}
      data={samples.map(({ at, uptime }) => ({ at, value: uptime[service] }))} />
    <div className="score-charts">
      {(['blue', 'red'] as const).map((team) => <HistoryChart key={team}
        title={`${roleNames[team]} score progression`} unit=" pts" minimum={minimum} maximum={maximum} startAt={startAt} endAt={endsAt}
        data={progression.map(([at, point]) => ({ at, value: point[team] }))} />)}
    </div>
  </section>;
}

function EventReplay({ view }: { view: SimulationSnapshot }) {
  const heading = useId();
  const position = useId();
  const start = Math.min(view.events[0].at, view.teamOperations?.history[0]?.at ?? Infinity);
  const end = view.matchEndsAt;
  const [moment, setMoment] = useState(start);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const atEnd = moment >= end;
  useEffect(() => {
    if (!playing || atEnd) return;
    let previous = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const elapsed = now - previous;
      previous = now;
      setMoment((at) => Math.min(end, at + elapsed * speed));
    }, 250);
    return () => window.clearInterval(timer);
  }, [playing, speed, end, atEnd]);
  const replayScore = view.scoreHistory?.reduce((score, { at, points, team }) => {
    if (at <= moment) score[team] += points;
    return score;
  }, { blue: 0, red: 0 });
  const uptime = view.availabilityHistory?.reduce<AvailabilitySample | undefined>(
    (latest, sample) => sample.at <= moment ? sample : latest, undefined);
  const clock = new Date(moment).toISOString().slice(11, 19) + ' UTC';
  return <div className="workspace-stack">
    <section className="panel replay" aria-labelledby={heading}>
      <h2 id={heading}>Event replay</h2>
      <p className="hint">Play the retained timeline and recorded score and uptime samples. Device configurations are shown as of match end.</p>
      <div className="replay-controls">
        <button type="button" className="secondary" disabled={start === end} onClick={() => {
          if (atEnd) setMoment(start);
          setPlaying(atEnd || !playing);
        }}>{playing && !atEnd ? 'Pause replay' : 'Play replay'}</button>
        <label>Playback speed<select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>
          <option value={1}>1×</option><option value={2}>2×</option><option value={4}>4×</option>
        </select></label>
        <div className="replay-position">
          <label htmlFor={position}>Replay time</label> <time>{clock}</time>
          <input id={position} type="range" min={0} max={Math.ceil((end - start) / 1000)}
            value={atEnd ? Math.ceil((end - start) / 1000) : Math.floor((moment - start) / 1000)} disabled={start === end}
            aria-valuetext={clock} onChange={(event) => {
              setPlaying(false);
              setMoment(Math.min(end, start + Number(event.target.value) * 1000));
            }} />
        </div>
      </div>
      {replayScore && <p>Recorded score · Blue {replayScore.blue} · Red {replayScore.red}</p>}
      {uptime && <ul className="forwarding-status" aria-label="Recorded cumulative reachable uptime">
        {view.requiredServices.map(({ id, name }, index) => <li key={id}>{name} · {uptime.uptime[index]}%</li>)}
      </ul>}
    </section>
    <Timeline view={view} throughMoment={moment} />
    {!!view.teamOperations?.history.length && <section className="panel">
      <h2>Team workflow</h2><OperationsTimeline history={view.teamOperations.history} through={moment} />
    </section>}
  </div>;
}

function TeamNotes({ view, lobby, available, legacy = false }: {
  view: SimulationSnapshot; lobby: ReturnType<typeof useLobby>; available: boolean; legacy?: boolean;
}) {
  const heading = useId();
  const [text, setText] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [submitted, setSubmitted] = useState<Extract<SimulationAction, { kind: 'note' }>>();
  const notes = view.teamNotes;
  useEffect(() => {
    if (submitted && notes?.some((note) => note.requestId === submitted.requestId && note.authorId === lobby.playerId)) {
      setText('');
      setSubmitted(undefined);
    }
  }, [submitted, notes, lobby.playerId]);
  return <section className="panel" aria-labelledby={heading}>
    <h2 id={heading}>{legacy ? 'Earlier team notes' : 'Team notes'}</h2>
    {!legacy && <p className="hint">Shared with {roleNames[view.role]} in this match.</p>}
    {!legacy && view.phase !== 'ended' && <form className="team-note-form" onSubmit={(event) => {
      event.preventDefault();
      if (lobby.busy || !available || !text.trim()) return;
      const requestId = submitted?.requestId ??
        Array.from(window.crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
      const request = { kind: 'note', requestId, text: text.trim(), ...(deviceId && { deviceId }) } as const;
      setSubmitted(request);
      lobby.simulate(request);
    }}>
      <label>Observation<textarea required rows={3} maxLength={400} value={text} disabled={!available || lobby.busy}
        onChange={(event) => { setText(event.target.value); setSubmitted(undefined); }} /></label>
      <label>Virtual device<select value={deviceId} disabled={!available || lobby.busy}
        onChange={(event) => { setDeviceId(event.target.value); setSubmitted(undefined); }}>
        <option value="">No device</option>
        {view.devices.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      <button type="submit" className="secondary" disabled={!available || lobby.busy || !text.trim()}>Post note</button>
    </form>}
    {!notes?.length && <p className="hint">No team notes yet.</p>}
    <ol className="timeline" aria-label="Team observations">
      {notes?.slice().reverse().map(({ authorId, authorName, requestId, deviceId: device, at, text: observation }) => {
        const date = new Date(at).toISOString();
        return <li key={authorId + '/' + requestId}>
          <div><time dateTime={date}>{date.slice(11, 19)} UTC</time><strong>{authorName}</strong>{device && <span>{device}</span>}</div>
          <p className="note-text">{observation}</p>
        </li>;
      })}
    </ol>
  </section>;
}

function MatchIntroduction({ role }: { role: SimulationSnapshot['role'] }) {
  return <details className="panel">
    <summary>How to play</summary>
    <p>Red investigates the exercise network and earns points by sustaining objectives. Blue earns points by keeping required services reachable and verifying recovery.</p>
    {role === 'spectator' ? <p>Follow public service status during the round and open the debrief when it ends.</p> : <ul>
      <li>Use Network to inspect known devices and the results of your virtual checks.</li>
      <li>Open an authorized console in Terminal. Type <code>help</code> to see the supported commands.</li>
      {role === 'blue' && <li>Check service status in Services. Use Monitoring and local journals to investigate changes and verify recovery.</li>}
      {role === 'red' && <li>Review your objectives in Overview and use the workstation to build your view of the exercise network.</li>}
      <li>Use Team Operations to coordinate work and share observations. Review points and service trends in Scoring and the debrief.</li>
    </ul>}
  </details>;
}

function Objectives({ view, elapsed, busy, available, act }: {
  view: SimulationSnapshot; elapsed: number; busy: boolean; available: boolean;
  act: ReturnType<typeof useLobby>['simulate'];
}) {
  const heading = useId();
  const ended = view.phase === 'ended';
  return (
    <section className="panel" aria-labelledby={heading}>
      <h2 id={heading}>{ended ? 'Objective outcomes' : 'Exercise objectives'}</h2>
      {view.objectiveNotice && <p className="message" role="status">{view.objectiveNotice}</p>}
      {view.phase === 'preparation' && <p className="hint">{view.operational && view.scenario.startsWith('Small Business Portal')
        ? 'Virtual remote access opens in Attack.' : 'Exercise events unlock in Attack.'}</p>}
      <ul className="objectives">
        {view.objectives?.map(({ id, title, description, outcome, resolvesAt }) => (
          <li key={id}>
            <h3>{title}</h3>
            {!ended && <p>{description}</p>}
            {!ended && view.assignedObjective === id && outcome === 'available' && <strong className="objective-state">Assigned objective</strong>}
            <span className="objective-state">{ended && outcome === 'available' ? 'Unused' : outcomeNames[outcome]}
              {resolvesAt !== undefined && ' · ' + formatCountdown(resolvesAt - view.serverNow - elapsed)}</span>
            {!view.operational && !ended && outcome === 'available' && (
              <button type="button" className="secondary" disabled={!available || busy || view.phase !== 'attack'}
                onClick={() => act({ kind: 'incident', incidentId: id })}>Simulate {title.toLowerCase()}</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function GameWorkspace({ view, lobby, connected, historical = false, openHistory }: {
  view: SimulationSnapshot; lobby: ReturnType<typeof useLobby>; connected: boolean;
  historical?: boolean; openHistory?: () => void;
}) {
  const [selected, setSelected] = useState(view.devices[0]?.id);
  const [section, setSection] = useState('Overview');
  const [investigationLink, setInvestigationLink] = useState<InvestigationLink>();
  const [focusAlert, setFocusAlert] = useState<number>();
  const [consoleId, setConsoleId] = useState<string>();
  const [newConsoleId, setNewConsoleId] = useState<string>();
  const [focusCommand, setFocusCommand] = useState(true);
  const sessions = view.terminalSessions ?? view.devices.reduce<TerminalSessionView[]>((tabs, { id, terminal }) => {
    if (terminal) tabs.push({ ...terminal, id, deviceId: id, entries: lobby.terminalHistory[id] ?? emptyHistory });
    return tabs;
  }, []);
  const consoles = sessions.map(({ id, deviceId, entries, ...terminal }, index) => {
    const name = view.devices.find((device) => device.id === deviceId)?.name ?? deviceId;
    return { id, deviceId, name, terminal, entries, tabName: id === deviceId ? name : `${name} · Tab ${index + 1}` };
  });
  const activeConsole = consoles.find(({ id }) => id === newConsoleId) ??
    consoles.find(({ id }) => id === consoleId) ?? consoles[0];
  const device = view.devices.find(({ id }) => id === selected) ?? view.devices[0];
  const consoleFor = (deviceId: string) => consoles.find((tab) => tab === activeConsole && (tab.terminal.host ?? tab.deviceId) === deviceId) ??
    consoles.find(({ deviceId: base, terminal }) => (terminal.host ?? base) === deviceId) ??
    consoles.find(({ deviceId: base }) => base === deviceId);
  const deviceConsole = device && consoleFor(device.id);
  const available = lobby.connection === 'online' && connected;
  const elapsed = useElapsed(view.serverNow, available && view.phase !== 'ended');
  const remaining = formatCountdown(view.phaseEndsAt - view.serverNow - elapsed);
  const debrief = view.debrief;
  const sections = [
    debrief ? 'Match Results' : 'Overview', 'Network', ...(!debrief && activeConsole ? ['Terminal'] : []),
    ...(debrief && view.events.length ? ['Replay'] : []),
    ...(debrief || view.role === 'blue' || view.devices.some(({ exposure }) => exposure) ? ['Services'] : []),
    ...(!debrief && view.role === 'blue' ? ['Monitoring'] : []),
    ...(view.teamOperations ? ['Team Operations'] : view.teamNotes ? ['Team notes'] : []), ...(view.scoreHistory ? ['Scoring'] : []),
  ];
  const activeSection = sections.includes(section) ? section : sections[0];
  function inspect(id: string) {
    setSelected(id);
    setSection('Network');
  }
  function openTerminal(id: string) {
    setFocusCommand(true);
    setNewConsoleId(undefined);
    setConsoleId(id);
    setSection('Terminal');
  }
  function createTerminal(deviceId: string) {
    if (!lobby.snapshot?.matchId || !available || lobby.busy) return;
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    const sessionId = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
    lobby.simulate({ kind: 'terminal-open', deviceId, sessionId });
    setConsoleId(activeConsole?.id);
    setNewConsoleId(sessionId);
    setFocusCommand(true);
    setSection('Terminal');
  }
  function openDeviceTerminal(tab: NonNullable<typeof activeConsole>, deviceId: string) {
    if (tab.terminal.host && tab.terminal.host !== deviceId && view.terminalSessions &&
        lobby.snapshot?.matchId && available && !lobby.busy) createTerminal(tab.deviceId);
    else openTerminal(tab.id);
  }
  function navigateConsoles(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: consoles.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setFocusCommand(false);
    setNewConsoleId(undefined);
    const position = (next + consoles.length) % consoles.length;
    setConsoleId(consoles[position].id);
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[data-console]')[position]?.focus();
  }
  return (
    <div className="workspace">
      <div className="room-heading workspace-heading">
        <div className="page-heading">
          <h1>{debrief ? 'Match debrief' : view.scenario}</h1>
          <p>{debrief ? view.scenario + ' · ' : ''}{roleNames[view.role]} · Room <code>{view.roomId}</code>
            {!historical && lobby.snapshot?.matchId && <> · Match <code>{lobby.snapshot.matchId.slice(0, 8)}</code></>}</p>
        </div>
        <div className="workspace-phase">
          <span>{phaseNames[view.phase]}</span>
          {!debrief && <strong className="mono" role="timer" aria-label="Phase remaining">{remaining}</strong>}
        </div>
        {!historical && <button className="secondary" disabled={!available || lobby.busy} onClick={lobby.leaveRoom}>Leave room</button>}
      </div>
      <nav className="workspace-mobile-nav" aria-label="Compact match workspace">
        <label>Workspace view<select value={activeSection} onChange={(event) => {
          if (event.target.value === 'Match History') openHistory?.();
          else setSection(event.target.value);
        }}>
          {sections.map((label) => <option key={label}>{label}</option>)}
          {openHistory && <option disabled={lobby.busy}>Match History</option>}
        </select></label>
      </nav>
      <div className="workspace-layout">
        <nav className="workspace-nav" aria-label="Match workspace">
          {sections.map((label) => <button type="button" className="secondary" key={label}
            aria-current={activeSection === label ? 'page' : undefined} onClick={() => setSection(label)}>{label}</button>)}
          {openHistory && <button type="button" className="secondary workspace-history" disabled={lobby.busy}
            onClick={openHistory}>Match History</button>}
        </nav>
        <div className="workspace-content">
          {(view.score || debrief) && <div className="match-strip">
            {view.score?.blue !== undefined && <div><span>Blue score</span><strong>{view.score.blue}</strong></div>}
            {view.score?.red !== undefined && <div><span>Red score</span><strong>{view.score.red}</strong></div>}
            {debrief && <div><span>Outcome</span><strong>{debrief.winner === 'tie' ? 'Tie' : `${roleNames[debrief.winner]} wins`}</strong></div>}
          </div>}
          {view.alert && <p className="message" role="status">{view.alert}</p>}
          {debrief && <p className="score-detail">
            Blue earned {debrief.availabilityPoints} availability points and {debrief.recoveryPoints} recovery points.
            {view.operational && ` Blue earned ${debrief.preventionPoints} prevention points.`}
            {!!debrief.disruptionPoints && ` Blue lost ${debrief.disruptionPoints} points to self-inflicted downtime.`}
            {' '}Red earned {debrief.objectivePoints} objective points.
          </p>}
          {activeSection === 'Scoring' && view.scoreHistory && <Scoring view={view} historical={historical} />}
          {view.teamOperations ? <div hidden={activeSection !== 'Team Operations'}>
            <TeamOperations view={view} lobby={lobby} available={available} operations={view.teamOperations} link={investigationLink}
              legacyNotes={!!view.teamNotes?.length && <TeamNotes view={view} lobby={lobby} available={available} legacy />}
              openEvidence={(item) => {
                if (view.role === 'blue' && (item.kind === 'event' || item.kind === 'alert')) {
                  setFocusAlert(item.alertId);
                  setSection('Monitoring');
                } else if (item.deviceId && view.devices.some(({ id }) => id === item.deviceId)) {
                  const tab = consoleFor(item.deviceId);
                  if (tab) openDeviceTerminal(tab, item.deviceId);
                  else inspect(item.deviceId);
                }
              }} />
          </div> : view.teamNotes && <div hidden={activeSection !== 'Team notes'}><TeamNotes view={view} lobby={lobby} available={available} /></div>}
          {!debrief && (
            <div className="workspace-stack" hidden={activeSection !== 'Overview'}>
              <Availability view={view} />
              {view.operational && <MatchIntroduction role={view.role} />}
              {view.operational && view.role === 'red' && <section className="panel">
                <h2>Workstation brief</h2>
                {view.scenario === 'Corporate Enterprise' ? <>
                  <p>Exercise services: <code>portal.siege.test</code> and <code>intranet.siege.test</code>.</p>
                  <p>Observe a service from the workstation before requesting an exercise. See <code>help exercisectl</code>.</p>
                </> : view.scenario === 'E-commerce Infrastructure' ? <>
                  <p>Public storefront <code>store.siege.test</code></p>
                  <p>Verify the storefront responds before requesting a continuity drill. See <code>help exercisectl</code>.</p>
                </> : <>
                  <p>Public hostname: <code>portal.siege.test</code></p>
                  <p>Virtual identity cards: <code>release-card</code> (release), <code>support-card</code> (support).</p>
                  <p>The workstation also has an application maintenance grant.</p>
                </>}
              </section>}
              {view.objectives && <Objectives view={view} elapsed={elapsed} busy={lobby.busy} available={available} act={lobby.simulate} />}
              {view.guidance && <details className="panel guidance-panel" open>
                <summary>Operations checklist <span>{view.guidance.filter(({ done }) => done).length} / {view.guidance.length}</span></summary>
                <ul className="guidance">{view.guidance.map(({ text, done }) => <li key={text} data-complete={done}>
                  <span className="guidance-check" aria-hidden="true">{done ? '✓' : '○'}</span>
                  <span>{text}</span><span className="sr-only">{done ? 'Verified' : 'Open'}</span>
                </li>)}</ul>
              </details>}
            </div>
          )}
          {activeSection === 'Network' && <div className="operations-grid">
            <Topology view={view} selected={device?.id} select={setSelected} />
            {device && <DeviceConsole host={device} view={view} consoleHost={deviceConsole?.terminal?.host}
              openTerminal={deviceConsole && !debrief ? () => openDeviceTerminal(deviceConsole, device.id) : undefined} />}
          </div>}
          {!debrief && consoles.length > 0 && <div hidden={activeSection !== 'Terminal'}>
            <nav className="console-tabs" aria-label="Virtual consoles">
              {consoles.map(({ id, tabName, terminal }, index) => <button type="button" key={id} className="secondary" aria-label={tabName}
                data-console aria-pressed={activeConsole?.id === id} onClick={() => openTerminal(id)} onKeyDown={(event) => navigateConsoles(event, index)}>{tabName}
                {terminal?.host && <small> → {terminal.host}</small>}</button>)}
              {view.terminalSessions && lobby.snapshot?.matchId && <>
                <button type="button" className="secondary" onClick={() => activeConsole && createTerminal(activeConsole.deviceId)}
                  disabled={!activeConsole || !available || lobby.busy}>New tab</button>
                {activeConsole && activeConsole.id !== activeConsole.deviceId &&
                  <button type="button" className="secondary" disabled={!available || lobby.busy} onClick={() => {
                    setFocusCommand(true);
                    lobby.simulate({ kind: 'terminal-close', sessionId: activeConsole.id });
                  }}>Close active tab</button>}
              </>}
            </nav>
            {view.devices.some(({ id }) => !consoleFor(id)) &&
              <div className="inspect-devices"><span>Inspect only</span>
                {view.devices.filter(({ id }) => !consoleFor(id))
                  .map(({ id, name }) => <button type="button" className="event-device" key={id} onClick={() => inspect(id)}>{name}</button>)}
              </div>}
            {consoles.map((host) => {
              const contextDevice = view.devices.find(({ id }) => id === (host.terminal.host ?? host.deviceId));
              const offline = contextDevice?.status === 'offline';
              return <div key={host.id} hidden={activeConsole?.id !== host.id}>
                <Terminal id={host.id} hostName={host.name} terminal={host.terminal} entries={host.entries}
                  durable={!!view.terminalSessions} available={available && !offline}
                  offline={offline} busy={lobby.busy} visible={activeSection === 'Terminal' && activeConsole?.id === host.id}
                  focusCommand={focusCommand} run={(command) => lobby.simulate({
                    kind: 'terminal', deviceId: host.deviceId, command,
                    ...(host.id !== host.deviceId && { sessionId: host.id }),
                  })} />
              </div>;
            })}
          </div>}
          {activeSection === 'Services' && <div className="workspace-stack">
            <Availability view={view} />
            <div className="service-inventory">{view.devices.filter(({ services, exposure }) => services?.length || exposure)
              .map((host) => {
                const base = consoleFor(host.id);
                return <DeviceConsole key={host.id} view={view} host={host} consoleHost={base?.terminal?.host}
                  openTerminal={base && !debrief ? () => openDeviceTerminal(base, host.id) : undefined} />;
              })}</div>
          </div>}
          {!debrief && view.role === 'blue' && <div hidden={activeSection !== 'Monitoring'}>
            <div className="workspace-stack">
              {view.detectionAlerts && <DetectionAlerts alerts={view.detectionAlerts} operations={view.teamOperations} focusAlert={activeSection === 'Monitoring' ? focusAlert : undefined}
                investigate={(link) => { setInvestigationLink(link); setSection('Team Operations'); }} openConsole={(deviceId) => {
                const console = consoleFor(deviceId);
                if (console) openDeviceTerminal(console, deviceId);
              }} />}
              <Timeline view={view} inspect={inspect} />
            </div>
          </div>}
          {debrief && activeSection === 'Replay' && <EventReplay view={view} />}
          {debrief && activeSection === 'Match Results' && <div className="workspace-stack">
            <Availability view={view} />
            {view.availabilityHistory && <DebriefCharts view={view} />}
            {view.objectives && <Objectives view={view} elapsed={elapsed} busy={lobby.busy} available={available} act={lobby.simulate} />}
            <Timeline view={view} />
          </div>}
        </div>
      </div>
    </div>
  );
}

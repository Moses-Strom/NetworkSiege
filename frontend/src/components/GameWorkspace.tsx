import { KeyboardEvent, useEffect, useRef, useState } from 'react';
import type { SimulationSnapshot } from '../../../shared/src/types';
import type { TerminalEntry, useLobby } from '../useLobby';
import './GameWorkspace.css';

const phaseNames = { preparation: 'Preparation', attack: 'Attack', ended: 'Ended' };
const roleNames = { blue: 'Blue team', red: 'Red team', spectator: 'Spectator' };
const outcomeNames = {
  available: 'Available', pending: 'Response window', completed: 'Completed', contained: 'Contained', expired: 'Expired',
  exhausted: 'Defended',
};
const emptyHistory: TerminalEntry[] = [];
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

function Topology({ view, selected, select }: {
  view: SimulationSnapshot; selected: string; select: (id: string) => void;
}) {
  const segmentName = (id: string) => view.segments.find((segment) => segment.id === id)?.name ?? id;
  const links = view.links.filter(({ from, to }) => from === selected || to === selected);
  return (
    <section className="panel topology" aria-labelledby="topology-heading">
      <h2 id="topology-heading">Network topology</h2>
      <div className="segments">
        {view.segments.map((segment) => {
          const hosts = view.devices.filter(({ interfaces }) => interfaces.some((iface) => iface.segment === segment.id));
          return (
            <div className="segment" key={segment.id}>
              <div className="segment-head"><h3>{segment.name}</h3><span className="mono">{segment.cidr}</span></div>
              {hosts.map((host) => (
                <button type="button" className="network-host" key={host.id} aria-pressed={host.id === selected}
                  onClick={() => select(host.id)}>
                  <span className="mono">{host.name}</span>
                  <span className="health" data-healthy={host.status === 'operational'}>{host.status}</span>
                </button>
              ))}
              {hosts.length === 0 && <p className="hint">External HTTP probe</p>}
            </div>
          );
        })}
      </div>
      <h3>Connections for {selected}</h3>
      <ul className="connections">
        {links.map(({ from, to, probe, reachable }) => {
          const peer = selected === from ? to : from;
          return (
            <li key={from + '/' + to}>
              <span>{segmentName(peer)} <small>{probe}</small></span>
              <span className="health" data-healthy={reachable}>{reachable ? 'Reachable' : 'Unavailable'}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Terminal({ host, entries, available, busy, visible, run }: {
  host: SimulationSnapshot['devices'][number]; entries: TerminalEntry[]; available: boolean;
  busy: boolean; visible: boolean; run: (command: string) => void;
}) {
  const [command, setCommand] = useState('');
  const historyIndex = useRef<number | null>(null);
  const draft = useRef('');
  const output = useRef<HTMLDivElement>(null);
  const terminal = host.terminal!;
  const [clearAfter, setClearAfter] = useState<TerminalEntry>();
  const [hint, setHint] = useState('');
  const [interrupted, setInterrupted] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const lastClear = entries.reduce((latest, entry, index) => entry.result.clear ? index : latest, -1);
  const localClear = clearAfter ? entries.indexOf(clearAfter) : -1;
  useEffect(() => {
    if (visible && output.current) output.current.scrollTop = output.current.scrollHeight;
  }, [entries, visible, interrupted, hint]);
  useEffect(() => {
    if (visible && available) input.current?.focus();
  }, [visible, available]);

  function submit() {
    if (!available || busy || !command.trim()) return;
    run(command.trim());
    setCommand('');
    setInterrupted(false);
    setHint('');
    historyIndex.current = null;
  }

  function navigate(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    const key = event.key.toLowerCase();
    if (event.ctrlKey && (key === 'l' || (key === 'c' && !window.getSelection()?.toString() &&
      event.currentTarget.selectionStart === event.currentTarget.selectionEnd))) {
      event.preventDefault();
      if (key === 'l') { setClearAfter(entries[entries.length - 1]); setInterrupted(false); }
      else { setCommand(''); setInterrupted(true); historyIndex.current = null; }
      setHint('');
      return;
    }
    if (event.key === 'Enter') { event.preventDefault(); submit(); return; }
    if (event.key === 'Tab' && !event.shiftKey && command.trim() && !busy) {
      const prefix = command.replace(/^\s+/, '');
      const options = prefix.startsWith('cd ') || prefix.startsWith('cat ')
        ? ['/etc', '/tmp', '/var/log', '/etc/passwd', '/etc/ssh/sshd_config'].map((path) => prefix.split(' ')[0] + ' ' + path)
        : ['cat', 'cd', 'chgrp', 'chmod', 'chown', 'clear', 'curl', 'dig', 'edit', 'exit', 'find', 'grep', 'groups',
          'help', 'hostname', 'id', 'journalctl', 'ls', 'nmap', 'passwd', 'ping', 'portalctl', 'pwd', 'recovery', 'ssh',
          'resolverctl', 'ss', 'sshd', 'sshctl', 'stat', 'sudo', 'systemctl', 'ufw', 'usermod', 'whoami'];
      const matches = options.filter((option) => option.startsWith(prefix));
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
      <div className="terminal-header"><h3>Virtual terminal</h3><span>{terminal.user}@{terminal.host ?? host.name}</span></div>
      <div ref={output} className="terminal-output" role="log" aria-label="Terminal output" tabIndex={0}>
        {entries.length === 0 && <p>Type help for supported commands.</p>}
        {entries.slice(Math.max(lastClear, localClear) + 1).map(({ command: previous, result }, index) => (
          <div className="terminal-entry" key={index}>
            <p>{result.prompt} {previous}</p>
            {result.output && <pre>{result.output}</pre>}
            {result.exitCode !== 0 && <span className="terminal-error">Exit status {result.exitCode}</span>}
          </div>
        ))}
        {interrupted && <p>^C</p>}
        {hint && <p>{hint}</p>}
      </div>
      <div className="terminal-prompt" onClick={() => input.current?.focus()}>
        <label htmlFor={`virtual-command-${host.id}`} className="sr-only">Virtual command</label>
        <span className="terminal-path" title={terminal.cwd}>{terminal.user}@{terminal.host ?? host.name}:{terminal.cwd}$</span>
        <input ref={input} id={`virtual-command-${host.id}`} value={command} disabled={!available} readOnly={busy}
          onChange={(event) => { setHint(''); setCommand(event.target.value); }} onKeyDown={navigate} autoComplete="off"
          spellCheck={false} maxLength={512} />
      </div>
    </section>
  );
}

function DeviceConsole({ host }: { host: SimulationSnapshot['devices'][number] }) {
  const { services } = host;
  return (
    <section className="panel device-console" aria-labelledby="device-heading">
      <div className="device-heading">
        <div><h2 id="device-heading">{host.name}</h2>{host.os && <p className="hint">{host.os}</p>}</div>
        <span className="health" data-healthy={host.status === 'operational'}>{host.status}</span>
      </div>
      <dl className="interfaces">
        {host.interfaces.map(({ name, address }) => <div key={name}><dt>{name}</dt><dd>{address}</dd></div>)}
      </dl>
      {services && (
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
    </section>
  );
}

function Availability({ view }: { view: SimulationSnapshot }) {
  return (
    <section className="panel" aria-labelledby="availability-heading">
      <h2 id="availability-heading">Required services</h2>
      <ul className="service-summary">
        {view.requiredServices.map(({ id, name, available, uptimePercent, observedMs }) => (
          <li key={id}><span>{name}</span><span className="health" data-healthy={available}>{available ? 'Available' : 'Unavailable'}</span>
            <small>{observedMs ? `${uptimePercent}% uptime in Attack` : 'Awaiting Attack measurements'}</small></li>
        ))}
      </ul>
    </section>
  );
}

function Timeline({ view }: { view: SimulationSnapshot }) {
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const title = view.phase === 'ended' ? 'Event timeline' : view.role === 'blue' ? 'Monitoring' : 'Match activity';
  const events = view.events.filter(({ kind, deviceId, unit, message, severity }) =>
    (filter === 'all' || filter === kind) && [deviceId, unit, message, severity].join(' ').toLowerCase().includes(query.toLowerCase()));
  const feeds = view.devices.filter(({ forwarding }) => forwarding !== undefined);
  return (
    <section className="panel monitoring" aria-labelledby="monitoring-heading">
      <div className="monitoring-header"><h2 id="monitoring-heading">{title}</h2>
        {(view.role === 'blue' || view.phase === 'ended') &&
          <label className="event-filter">Activity type<select value={filter} onChange={(event) => setFilter(event.target.value)}>
            <option value="all">All activity</option><option value="incident">{view.operational ? 'Security alerts' : 'Incidents'}</option>
            <option value="defense">Defensive responses</option><option value="service">Services</option>
            {view.phase === 'ended' && <option value="objective">Objectives</option>}
          </select></label>}
      </div>
      <label className="monitoring-search">Search events
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {view.monitoringOnline === false && <p className="hint">Central collection is offline. Previously collected events are shown.</p>}
      {feeds.length > 0 && <ul className="forwarding-status" aria-label="Journal forwarders">
        {feeds.map(({ id, name, forwarding }) => <li key={id}>{name} · {forwarding}</li>)}
      </ul>}
      {view.debrief?.timelineTruncated && <p className="hint">Showing the most recent retained events.</p>}
      {!events.length && <p className="hint">No events match this view.</p>}
      <ol className="timeline" aria-label={title}>
        {[...events].reverse().map(({ id, at, severity, deviceId, unit, message }) => {
          const date = new Date(at).toISOString();
          return (
            <li key={id} data-severity={severity}>
              <div><time dateTime={date}>{date.slice(11, 19)} UTC</time><span>{deviceId ?? 'Match'} / {unit}</span></div>
              <p>{message}</p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Objectives({ view, elapsed, busy, available, act }: {
  view: SimulationSnapshot; elapsed: number; busy: boolean; available: boolean;
  act: ReturnType<typeof useLobby>['simulate'];
}) {
  const ended = view.phase === 'ended';
  return (
    <section className="panel" aria-labelledby="objectives-heading">
      <h2 id="objectives-heading">{ended ? 'Objective outcomes' : 'Exercise objectives'}</h2>
      {view.objectiveNotice && <p className="message" role="status">{view.objectiveNotice}</p>}
      {view.phase === 'preparation' && <p className="hint">{view.operational ? 'Virtual remote access opens in Attack.' : 'Exercise events unlock in Attack.'}</p>}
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

export function GameWorkspace({ view, lobby, connected }: {
  view: SimulationSnapshot; lobby: ReturnType<typeof useLobby>; connected: boolean;
}) {
  const [selected, setSelected] = useState(view.devices[0]?.id);
  const [section, setSection] = useState('Overview');
  const [consoleId, setConsoleId] = useState<string>();
  const consoles = view.devices.filter(({ terminal }) => terminal);
  const activeConsole = consoles.find(({ id }) => id === consoleId) ?? consoles[0];
  const device = view.devices.find(({ id }) => id === selected) ?? view.devices[0];
  const available = lobby.connection === 'online' && connected;
  const elapsed = useElapsed(view.serverNow, available && view.phase !== 'ended');
  const remaining = formatCountdown(view.phaseEndsAt - view.serverNow - elapsed);
  const debrief = view.debrief;
  return (
    <div className="workspace">
      <div className="room-heading workspace-heading">
        <div className="page-heading">
          <h1>{debrief ? 'Match debrief' : view.scenario}</h1>
          <p>{debrief ? view.scenario + ' · ' : ''}{roleNames[view.role]} · Room <code>{view.roomId}</code></p>
        </div>
        <button className="secondary" disabled={!available || lobby.busy} onClick={lobby.leaveRoom}>Leave room</button>
      </div>
      <div className="match-strip panel">
        <div><span>Phase</span><strong>{phaseNames[view.phase]}</strong></div>
        {!debrief && <div><span>Phase remaining</span><strong className="mono" role="timer">{remaining}</strong></div>}
        {view.score?.blue !== undefined && <div><span>Blue score</span><strong>{view.score.blue}</strong></div>}
        {view.score?.red !== undefined && <div><span>Red score</span><strong>{view.score.red}</strong></div>}
        {debrief && <div><span>Outcome</span><strong>{debrief.winner === 'tie' ? 'Tie' : `${roleNames[debrief.winner]} wins`}</strong></div>}
      </div>
      {view.alert && <p className="message" role="status">{view.alert}</p>}
      {debrief && <p className="score-detail">
        Blue earned {debrief.availabilityPoints} availability points and {view.operational
          ? debrief.preventionPoints + ' objective prevention points' : debrief.recoveryPoints + ' recovery points'}.
        {' '}Red earned {debrief.objectivePoints} objective points.
      </p>}
      <nav className="workspace-nav" aria-label="Match workspace">
        {(debrief ? ['Match Results', 'Network', 'Services / Administration'] : [
          'Overview', ...(device ? ['Network'] : []), ...(activeConsole ? ['Terminal'] : []),
          ...(view.role === 'blue' ? ['Services / Administration', 'Monitoring', ...(view.operational ? ['Firewall'] : [])] : []),
        ]).map((label) => (
          <button type="button" className="secondary" key={label}
            aria-current={(debrief && !['Network', 'Services / Administration'].includes(section) ? 'Match Results' : section) === label ? 'page' : undefined}
            onClick={() => setSection(label)}>{label}</button>
        ))}
      </nav>
      {(!debrief && section === 'Overview') && (
        <div className="workspace-stack">
          <Availability view={view} />
          {view.operational && view.role === 'red' && <section className="panel">
            <h2>Workstation brief</h2>
            <p>Public hostname: <code>portal.siege.test</code></p>
            <p>Virtual identity cards: <code>release-card</code> (release), <code>support-card</code> (support).</p>
            <p>The workstation also has an application maintenance grant.</p>
          </section>}
          {view.objectives && <Objectives view={view} elapsed={elapsed} busy={lobby.busy} available={available} act={lobby.simulate} />}
          {view.guidance && <section className="panel">
            <h2>Operations checklist</h2>
            <ul className="guidance">{view.guidance.map(({ text, done }) => (
              <li key={text}><span>{text}</span><strong>{done ? 'Verified' : 'Open'}</strong></li>
            ))}</ul>
          </section>}
        </div>
      )}
      {section === 'Network' && device && <div className="operations-grid">
        <Topology view={view} selected={device.id} select={setSelected} />
        <DeviceConsole host={{ ...device, services: undefined }} />
      </div>}
      {!debrief && consoles.length > 0 && <div hidden={section !== 'Terminal'}>
        <nav className="console-tabs" aria-label="Virtual consoles">
          {consoles.map(({ id, name }) => <button type="button" key={id} className="secondary"
            aria-pressed={activeConsole?.id === id} onClick={() => setConsoleId(id)}>{name}</button>)}
        </nav>
        {consoles.map((host) => <div key={host.id} hidden={activeConsole?.id !== host.id}>
          <Terminal host={host} entries={lobby.terminalHistory[host.id] ?? emptyHistory} available={available}
            busy={lobby.busy} visible={section === 'Terminal' && activeConsole?.id === host.id}
            run={(command) => lobby.simulate({ kind: 'terminal', deviceId: host.id, command })} />
        </div>)}
      </div>}
      {section === 'Services / Administration' && device &&
        <div className="operations-grid"><Topology view={view} selected={device.id} select={setSelected} /><DeviceConsole host={device} /></div>}
      {!debrief && view.role === 'blue' && <div hidden={section !== 'Monitoring'}><Timeline view={view} /></div>}
      {!debrief && section === 'Firewall' && device && <div className="operations-grid">
        <Topology view={view} selected={device.id} select={setSelected} />
        <section className="panel"><h2>Firewall on {device.name}</h2>
          <pre className="firewall-state">{device.firewall}</pre>
        </section>
      </div>}
      {debrief && !['Network', 'Services / Administration'].includes(section) && <div className="workspace-stack">
        <Availability view={view} />
        {view.objectives && <Objectives view={view} elapsed={elapsed} busy={lobby.busy} available={available} act={lobby.simulate} />}
        <Timeline view={view} />
      </div>}
    </div>
  );
}

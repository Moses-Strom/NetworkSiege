import { FormEvent, useState } from 'react';
import type { MatchConfig, MatchHistoryEntry, Role, RoomSnapshot } from '../../shared/src/types';
import { useLobby } from './useLobby';
import { GameWorkspace } from './components/GameWorkspace';
import './App.css';

const roles: Role[] = ['red', 'blue', 'spectator'];
const roleLabels = { red: 'Red team', blue: 'Blue team', spectator: 'Spectator' };
const phaseLabels = { lobby: 'Lobby', preparation: 'Preparation', attack: 'Attack', ended: 'Ended' };
const difficultyLabels = {
  beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced', normal: 'Normal', hard: 'Hard'
};
const defaultSettings: RoomSnapshot['settings'] = {
  maxRedPlayers: 2,
  maxBluePlayers: 2,
  maxSpectators: 2,
  difficulty: 'intermediate',
  durationMinutes: 30,
};

const scoringLabels = {
  'legacy-v1': 'Legacy v1',
  'competition-v2': 'Competition v2',
  'competition-v3': 'Competition v3',
  'competition-v4': 'Competition v4',
  'competition-v5': 'Competition v5',
  'competition-v6': 'Competition v6',
  'competition-v7': 'Competition v7',
  'competition-v8': 'Competition v8',
  'competition-v9': 'Competition v9',
  'competition-v10': 'Competition v10',
};

function randomHex(bytes: number) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}

function RoomEntry({ lobby }: { lobby: ReturnType<typeof useLobby> }) {
  const [name, setName] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const codeToJoin = lobby.privateGrant?.roomId ?? roomCode;
  const disabled = lobby.connection !== 'online' || lobby.busy;

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const difficulty = fields.get('difficulty');
    const seed = String(fields.get('seed') ?? '').trim();
    const config: MatchConfig = {
      maxRedPlayers: Number(fields.get('red')),
      maxBluePlayers: Number(fields.get('blue')),
      maxSpectators: Number(fields.get('spectators')),
      difficulty: difficulty === 'beginner' || difficulty === 'advanced' ? difficulty : 'intermediate',
      durationMinutes: Number(fields.get('duration')),
      seed: seed || randomHex(16),
      ruleset: 'operational',
      ...(fields.get('maintenance') === 'kernel' && { maintenanceProfile: 'kernel' }),
      ...(fields.get('maintenance') === 'enterprise' && { scenario: 'corporate-enterprise' }),
      ...(fields.get('maintenance') === 'commerce' && { scenario: 'e-commerce' }),
      ...(fields.get('preparation') && { preparationSeconds: Number(fields.get('preparation')) }),
    };
    const code = lobby.privateGrant?.roomId ?? randomHex(6);
    setRoomCode(code);
    lobby.createRoom(code, name.trim(), config);
  }

  function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (codeToJoin.trim()) lobby.joinRoom(codeToJoin.trim(), name.trim());
  }

  return (
    <>
      <div className="page-heading">
        <h1>Multiplayer lobby</h1>
        <p>{lobby.privateGrant
          ? lobby.privateGrant.host ? 'Create or join your assigned private room.' : 'Join your assigned private room.'
          : 'Create a room or join with a room code.'}</p>
      </div>
      <div className="identity-field">
        <label htmlFor="display-name">Display name <span>(optional)</span></label>
        <input id="display-name" value={name} maxLength={64} placeholder="Guest"
          onChange={(event) => setName(event.target.value)} />
      </div>
      <div className="entry-grid">
        {(!lobby.privateGrant || lobby.privateGrant.host) && <section className="panel" aria-labelledby="create-heading">
          <h2 id="create-heading">Create a room</h2>
          <form onSubmit={create}>
            <fieldset disabled={disabled}>
              <legend className="sr-only">Room settings</legend>
              <div className="settings-grid">
                <label>Red team seats<input name="red" type="number" min="1" required defaultValue={defaultSettings.maxRedPlayers} /></label>
                <label>Blue team seats<input name="blue" type="number" min="1" required defaultValue={defaultSettings.maxBluePlayers} /></label>
                <label>Spectator seats<input name="spectators" type="number" min="0" required defaultValue={defaultSettings.maxSpectators} /></label>
                <label>Duration (minutes)<input name="duration" type="number" min="1" max="1440" required defaultValue={defaultSettings.durationMinutes} /></label>
                <label>Preparation (seconds)<input name="preparation" type="number" min="5" max="3600" placeholder="Automatic" /></label>
                <label>Difficulty
                  <select name="difficulty" defaultValue={defaultSettings.difficulty}>
                    <option value="beginner">Beginner</option>
                    <option value="intermediate">Intermediate</option>
                    <option value="advanced">Advanced</option>
                  </select>
                </label>
                <label>Scenario seed (optional)<input name="seed" maxLength={128} autoComplete="off" /></label>
                <label>Scenario
                  <select name="maintenance" defaultValue="standard">
                    <option value="standard">Small Business Portal</option>
                    <option value="kernel">Small Business Portal · Kernel Maintenance</option>
                    <option value="enterprise">Corporate Enterprise</option>
                    <option value="commerce">E-commerce Infrastructure</option>
                  </select>
                </label>
              </div>
              <button className="primary" type="submit">Create room</button>
            </fieldset>
          </form>
        </section>}
        <section className="panel" aria-labelledby="join-heading">
          <h2 id="join-heading">Join a room</h2>
          <form onSubmit={join}>
            <fieldset disabled={disabled}>
              <label>Room code
                <input value={codeToJoin} readOnly={Boolean(lobby.privateGrant)} onChange={(event) => setRoomCode(event.target.value)}
                  autoComplete="off" spellCheck={false} required />
              </label>
              <button className="primary" type="submit" disabled={!codeToJoin.trim()}>Join room</button>
            </fieldset>
          </form>
        </section>
      </div>
    </>
  );
}

function RematchForm({ lobby, settings, available }: {
  lobby: ReturnType<typeof useLobby>; settings: RoomSnapshot['settings']; available: boolean;
}) {
  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const preparation = fields.get('preparation');
    lobby.prepareRematch({
      difficulty: fields.get('difficulty') as MatchConfig['difficulty'],
      durationMinutes: Number(fields.get('duration')),
      seed: String(fields.get('seed') ?? '').trim() || randomHex(16),
      ...(preparation && { preparationSeconds: Number(preparation) }),
    });
  }
  return <details className="panel rematch-settings">
    <summary>Set up rematch</summary>
    <form onSubmit={prepare}>
      <fieldset disabled={!available}>
        <div className="settings-grid">
          <label>Duration (minutes)<input name="duration" type="number" min="1" max="1440" required
            defaultValue={settings.durationMinutes} /></label>
          <label>Preparation (seconds)<input name="preparation" type="number" min="5" max="3600" placeholder="Automatic"
            defaultValue={settings.preparationSeconds} /></label>
          <label>Difficulty<select name="difficulty" defaultValue={settings.difficulty}>
            {Object.entries(difficultyLabels).filter(([value]) => !settings.scenario ||
              ['beginner', 'intermediate', 'advanced'].includes(value))
              .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label>Scenario seed (optional)<input name="seed" maxLength={128} autoComplete="off" /></label>
        </div>
        <p className="hint">Players keep their current roles and mark themselves ready again before the owner starts.</p>
        <button type="submit" className="primary">Open rematch lobby</button>
      </fieldset>
    </form>
  </details>;
}

function Room({ lobby, snapshot, openHistory }: {
  lobby: ReturnType<typeof useLobby>; snapshot: RoomSnapshot; openHistory?: () => void;
}) {
  const { roomId, ownerPlayerId, players, phase, settings } = snapshot;
  const self = players.find(({ id }) => id === lobby.playerId);
  const owner = players.find(({ id }) => id === ownerPlayerId);
  const isOwner = self?.id === ownerPlayerId;
  const inLobby = phase === 'lobby';
  const available = lobby.connection === 'online' && !lobby.busy && self?.connected;
  const canRecoverHost = !isOwner && snapshot.ownerAuthorization && lobby.privateGrant?.host;
  const recoverHostButton = canRecoverHost && <button className="secondary" disabled={!available}
    onClick={lobby.recoverPrivateHost}>Recover room ownership</button>;
  if (!inLobby && lobby.simulation?.roomId === roomId) {
    return <>
      {phase === 'ended' && recoverHostButton}
      {phase === 'ended' && isOwner && snapshot.matchId &&
        <RematchForm lobby={lobby} settings={settings} available={Boolean(available)} />}
      <GameWorkspace key={snapshot.matchId ?? roomId} view={lobby.simulation} lobby={lobby}
        openHistory={openHistory} connected={Boolean(self?.connected && lobby.simulation.phase === phase)} />
    </>;
  }
  if (!inLobby) {
    return (
      <section className="panel" aria-label="Match workspace">
        <div className="room-heading">
          <div className="page-heading">
            <h1>Match room</h1>
            <p>{phaseLabels[phase]}</p>
          </div>
          <button className="secondary" disabled={!available} onClick={lobby.leaveRoom}>Leave room</button>
        </div>
        <p role="status">{lobby.connection === 'offline' ? 'Reconnect to load the simulation.' : 'Loading simulation…'}</p>
      </section>
    );
  }
  const canPick = inLobby && available;
  const limits = { red: settings.maxRedPlayers, blue: settings.maxBluePlayers, spectator: settings.maxSpectators };
  const counts = { red: 0, blue: 0, spectator: 0 };
  for (const { role } of players) {
    if (role) counts[role] += 1;
  }
  const startBlocker = !counts.red || !counts.blue
    ? 'Assign at least one player to each team.'
    : players.some(({ role }) => role === null)
      ? 'Every player must select a role.'
      : players.some(({ role, connected, isReady }) => role !== 'spectator' && (!connected || !isReady))
        ? 'All team members must be connected and ready.'
        : null;

  return (
    <>
      <div className="room-heading">
        <div className="page-heading">
          <h1>Match room</h1>
          <p>Room code <code>{roomId}</code></p>
        </div>
        <button className="secondary" disabled={!available} onClick={lobby.leaveRoom}>Leave room</button>
      </div>
      <dl className="room-summary panel">
        <div><dt>Phase</dt><dd>{phaseLabels[phase]}</dd></div>
        <div><dt>Owner</dt><dd>{owner?.name ?? 'Guest ' + ownerPlayerId.slice(0, 8)}</dd></div>
        <div><dt>Difficulty</dt><dd>{difficultyLabels[settings.difficulty]}</dd></div>
        {settings.maintenanceProfile === 'kernel' && <div><dt>Scenario</dt><dd>Small Business Portal · Kernel Maintenance</dd></div>}
        {settings.scenario === 'portal-access-v1' && <div><dt>Scenario</dt><dd>Small Business Portal · Stateful Access</dd></div>}
        {settings.scenario === 'corporate-enterprise' && <div><dt>Scenario</dt><dd>Corporate Enterprise</dd></div>}
        {settings.scenario === 'e-commerce' && <div><dt>Scenario</dt><dd>E-commerce Infrastructure</dd></div>}
        <div><dt>Duration</dt><dd>{settings.durationMinutes} min</dd></div>
        {settings.preparationSeconds !== undefined && <div><dt>Preparation</dt><dd>{settings.preparationSeconds} s</dd></div>}
      </dl>
      <div className="room-grid">
        <section className="panel roster" aria-labelledby="roster-heading">
          <h2 id="roster-heading">Roster <span className="count">{players.length}</span></h2>
          <table>
            <thead><tr><th scope="col">Player</th><th scope="col">Role</th><th scope="col">Connection</th><th scope="col">Readiness</th></tr></thead>
            <tbody>
              {players.map((player) => (
                <tr key={player.id}>
                  <th scope="row">
                    {player.name}
                    <span className="player-labels">
                      {player.id === lobby.playerId && <span>You</span>}
                      {player.id === ownerPlayerId && <span>Owner</span>}
                    </span>
                  </th>
                  <td className={player.role ?? undefined}>{player.role ? roleLabels[player.role] : 'Unassigned'}</td>
                  <td><span className="status" data-online={player.connected}>
                    {player.connected ? 'Connected' : player.seatAuthorization === 'expired' ? 'Session expired' :
                      player.seatAuthorization === 'revoked' ? 'Access revoked' : 'Disconnected'}
                  </span>
                    {isOwner && player.id !== ownerPlayerId && player.seatAuthorization &&
                      <button className="secondary" disabled={!available} aria-label={'Release seat for ' + player.name}
                        onClick={() => lobby.releaseInactiveSeat(player.id)}>Release seat</button>}
                  </td>
                  <td>{player.role === 'red' || player.role === 'blue' ? player.isReady ? 'Ready' : 'Not ready' : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="panel controls" aria-labelledby="controls-heading">
          <h2 id="controls-heading">Team selection</h2>
          <div className="team-options">
            {roles.map((role) => {
              const selected = self?.role === role;
              const full = counts[role] >= limits[role];
              return (
                <button key={role} className={'team-option ' + role} aria-pressed={selected}
                  disabled={!canPick || selected || full} onClick={() => lobby.setRole(role)}>
                  <span>{roleLabels[role]}</span>
                  <span className="seats">{counts[role]} / {limits[role]}{full && !selected ? ' · Full' : ''}</span>
                </button>
              );
            })}
          </div>
          {inLobby && (
            <div className="match-actions">
              <button className="secondary" disabled={!canPick || (self?.role !== 'red' && self?.role !== 'blue')}
                onClick={() => lobby.setReady(!self?.isReady)}>{self?.isReady ? 'Mark not ready' : 'Mark ready'}</button>
              {isOwner ? (
                <>
                  <button className="primary" disabled={!available || Boolean(startBlocker)}
                    onClick={lobby.startMatch}>Start match</button>
                  {startBlocker && <p className="hint">{startBlocker}</p>}
                </>
              ) : <p className="hint">The room owner starts the match.</p>}
              {recoverHostButton}
            </div>
          )}
        </section>
      </div>
    </>
  );
}

const connectionLabels = {
  connecting: 'Connecting',
  restoring: 'Checking guest session',
  online: 'Connected',
  offline: 'Disconnected',
};

function Invitation({ redeem, connecting }: { redeem: (value: string) => void; connecting: boolean }) {
  return <section className="panel invitation">
    <h1>Private test lobby</h1>
    <form onSubmit={(event) => {
      event.preventDefault();
      const form = event.currentTarget;
      redeem(String(new FormData(form).get('invitation')).trim());
      form.reset();
    }}>
      <fieldset disabled={connecting}>
        <label>Invitation<input name="invitation" type="password" autoComplete="off"
          spellCheck={false} required minLength={64} maxLength={64} pattern="[0-9a-f]{64}" /></label>
        <button className="primary" type="submit">Redeem invitation</button>
      </fieldset>
    </form>
  </section>;
}

function GuestRecovery({ lobby }: { lobby: ReturnType<typeof useLobby> }) {
  return <details className="guest-recovery">
    <summary>Recover guest</summary>
    <div className="panel recovery-content">
      {lobby.connection === 'online' && <>
        <p>Generate a single-use code to keep access to this guest identity. A new code replaces the previous one.</p>
        <button className="secondary" disabled={lobby.busy} onClick={lobby.issueRecoveryCode}>Generate recovery code</button>
        {lobby.recoveryCode && <label>Save this code somewhere private
          <input readOnly value={lobby.recoveryCode} onFocus={(event) => event.target.select()} />
        </label>}
      </>}
      <form onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        lobby.recover(String(new FormData(form).get('recovery')).trim());
        form.reset();
      }}>
        <fieldset disabled={lobby.busy || lobby.connection === 'connecting' || lobby.connection === 'restoring'}>
          <label>Saved recovery code<input name="recovery" type="password" autoComplete="off"
            spellCheck={false} required minLength={64} maxLength={64} pattern="[0-9a-f]{64}" /></label>
          <button className="secondary" type="submit">Recover guest identity</button>
        </fieldset>
      </form>
    </div>
  </details>;
}

function MatchComparison({ matches }: { matches: MatchHistoryEntry[] }) {
  const [first, second] = matches;
  const commonScenario = first.scenario === second.scenario;
  const rows = new Map<string, { label: string; values: [string, string] }>();
  matches.forEach((match, index) => {
    function add(id: string, label: string, value: string) {
      const key = commonScenario ? id : match.scenario + '/' + id;
      const row = rows.get(key) ?? {
        label: commonScenario ? label : match.scenario + ' · ' + label, values: ['—', '—'] as [string, string],
      };
      row.values[index] = value;
      rows.set(key, row);
    }
    for (const service of match.serviceUptime ?? []) {
      add('service/' + service.id, service.name + ' uptime', service.uptimePercent.toFixed(1) + '%');
    }
    for (const objective of match.objectiveOutcomes ?? []) {
      add('objective/' + objective.id, objective.title, objective.outcome);
    }
  });
  const metrics: { label: string; values: string[] }[] = [
    { label: 'Scenario', values: matches.map(({ scenario }) => scenario) },
    { label: 'Difficulty', values: matches.map(({ difficulty }) => difficultyLabels[difficulty]) },
    { label: 'Scoring', values: matches.map(({ scoringVersion }) =>
      scoringVersion ? scoringLabels[scoringVersion] : '—') },
    { label: 'Outcome', values: matches.map(({ winner }) =>
      winner === 'contested' ? 'Contested' : winner === 'tie' ? 'Tie' : `${roleLabels[winner]} wins`) },
    { label: 'Red score', values: matches.map(({ score }) => String(score.red)) },
    { label: 'Blue score', values: matches.map(({ score }) => String(score.blue)) },
    ...Array.from(rows.values()),
  ];
  return <div className="panel match-comparison">
    <table aria-label="Match comparison">
      <thead><tr><th scope="col">Metric</th>{matches.map(({ matchId, completedAt, roomId }) =>
        <th scope="col" key={matchId}>{new Date(completedAt).toLocaleString()}<br /><code>{roomId}</code></th>)}</tr></thead>
      <tbody>{metrics.map(({ label, values }, index) => <tr key={index}>
        <th scope="row">{label}</th><td>{values[0]}</td><td>{values[1]}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

function MatchHistory({ lobby, returnToRoom }: { lobby: ReturnType<typeof useLobby>; returnToRoom: () => void }) {
  const [selected, setSelected] = useState<MatchHistoryEntry[]>([]);
  const online = lobby.connection === 'online';
  const room = lobby.privateGrant?.roomId;
  const match = lobby.historicalMatch;
  const page = lobby.historyPage;
  return <section aria-label="Match History">
    <div className="room-heading">
      <div className="page-heading"><h1>Match History</h1></div>
      <button className="secondary" onClick={returnToRoom}>{lobby.snapshot ? 'Return to room' : 'Return to lobby'}</button>
    </div>
    {!online ? <p role="status">Reconnect to access your match history.</p> : match ? <>
      <button className="secondary" disabled={lobby.busy} onClick={() => lobby.listHistory(room)}>Back to history</button>
      <p className="hint">
        Finished {new Date(match.summary.completedAt).toLocaleString()} · {difficultyLabels[match.summary.difficulty]} ·
        {' '}Seed <code className="archive-seed">{match.settings.seed}</code> ·
        {' '}Scoring {scoringLabels[match.scoringVersion]}
      </p>
      <p className="hint">Started {new Date(match.summary.startedAt).toLocaleString()} ·
        {' '}{match.settings.ruleset === 'classic' ? 'Classic' : 'Operational'} ruleset</p>
      <p className="hint">Up to 200 events are retained per match. {match.omittedEvents > 0 &&
        `${match.omittedEvents} earlier events fell outside that limit.`}</p>
      {match.rosterSource === 'legacy-room' && <p className="hint">Participant list reflects the retained room at migration.</p>}
      <GameWorkspace key={match.summary.matchId} view={match.view} lobby={lobby} connected={false} historical />
    </> : <>
      <div className="match-actions">
        <button className="secondary" disabled={lobby.busy} onClick={() => lobby.listHistory(room)}>Latest matches</button>
        {page?.nextCursor && <button className="secondary" disabled={lobby.busy}
          onClick={() => lobby.listHistory(room, page.nextCursor)}>Older matches</button>}
      </div>
      {!page && lobby.busy && <p role="status">Loading match history…</p>}
      {page?.entries.length === 0 && <p>No completed matches yet.</p>}
      {(selected.length > 0 || (page?.entries.length ?? 0) > 0) && <div className="match-actions">
        <p className="hint">Select two matches to compare.{selected.length > 0 && ' Selected ' + selected.length + ' of 2.'}</p>
        {selected.length > 0 && <button className="secondary" onClick={() => setSelected([])}>Clear comparison</button>}
      </div>}
      {selected.length === 2 && <MatchComparison matches={selected} />}
      <ul className="archive-list">
        {page?.entries.map((entry) => {
          const { matchId, roomId, scenario, difficulty, completedAt, participants, score, winner } = entry;
          const checked = selected.some((item) => item.matchId === matchId);
          return <li className="panel archive-entry" key={matchId}>
            <div>
              <h2>{scenario}</h2>
              <p>{new Date(completedAt).toLocaleString()} · {difficultyLabels[difficulty]} · Room <code>{roomId}</code></p>
              <p>{participants.map(({ name, role }) => `${name} (${roleLabels[role]})`).join(', ')}</p>
            </div>
            <div>
              <p>Red {score.red} · Blue {score.blue} · {winner === 'contested' ? 'Contested' : winner === 'tie' ? 'Tie' : `${roleLabels[winner]} wins`}</p>
              <button className="secondary" disabled={lobby.busy} onClick={() => lobby.readHistory(roomId, matchId)}>Open debrief</button>
              <label className="archive-compare"><input type="checkbox" checked={checked} disabled={!checked && selected.length === 2}
                onChange={(event) => {
                  const compare = event.currentTarget.checked;
                  setSelected((current) => {
                    if (!compare) return current.filter((item) => item.matchId !== matchId);
                    if (current.length === 2 || current.some((item) => item.matchId === matchId)) return current;
                    return [...current, entry];
                  });
                }} />
                Compare match</label>
            </div>
          </li>;
        })}
      </ul>
    </>}
  </section>;
}

export default function App() {
  const lobby = useLobby();
  const [showHistory, setShowHistory] = useState(false);
  const workspaceVisible = Boolean(lobby.snapshot && lobby.simulation?.roomId === lobby.snapshot.roomId);
  const historyAvailable = !showHistory && lobby.connection === 'online';
  function openHistory() {
    if (lobby.busy || !historyAvailable) return;
    setShowHistory(true);
    lobby.listHistory(lobby.privateGrant?.roomId);
  }
  return (
    <>
      <header className="site-header">
        <div className="header-inner">
          <span className="brand"><img src="/network-siege.svg" alt="" />Network Siege</span>
          <div className="connection">
            {historyAvailable && !workspaceVisible && <button className="secondary" disabled={lobby.busy}
              onClick={openHistory}>Match History</button>}
            <span className="status" role="status" data-online={lobby.connection === 'online'}>{connectionLabels[lobby.connection]}</span>
            {lobby.connection === 'offline' && !lobby.inviteRequired && <button className="secondary" onClick={lobby.reconnect}>Reconnect</button>}
          </div>
        </div>
      </header>
      <main className={workspaceVisible || showHistory ? 'wide-main' : 'entry-main'}>
        {lobby.error && <p className="message error" role="alert">{lobby.error}</p>}
        {lobby.notice && <p className="message" role="status">{lobby.notice}</p>}
        {lobby.inviteRequired ? <Invitation redeem={lobby.redeem} connecting={lobby.connection === 'connecting'} /> : <>
          <div hidden={showHistory}>
            {lobby.snapshot ? <Room lobby={lobby} snapshot={lobby.snapshot} openHistory={historyAvailable ? openHistory : undefined} />
              : <RoomEntry lobby={lobby} />}
          </div>
          {showHistory && <MatchHistory key={lobby.playerId} lobby={lobby} returnToRoom={() => setShowHistory(false)} />}
        </>}
        <GuestRecovery lobby={lobby} />
      </main>
    </>
  );
}

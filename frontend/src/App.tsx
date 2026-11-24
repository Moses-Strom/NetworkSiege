import { FormEvent, useState } from 'react';
import type { MatchConfig, Role, RoomSnapshot } from '../../shared/src/types';
import { useLobby } from './useLobby';
import './App.css';

const roles: Role[] = ['red', 'blue', 'spectator'];
const roleLabels = { red: 'Red team', blue: 'Blue team', spectator: 'Spectator' };
const phaseLabels = { lobby: 'Lobby', preparation: 'Preparation', attack: 'Attack', ended: 'Ended' };
const defaultSettings: RoomSnapshot['settings'] = {
  maxRedPlayers: 2,
  maxBluePlayers: 2,
  maxSpectators: 2,
  difficulty: 'normal',
  durationMinutes: 30,
};

function randomHex(bytes: number) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}

function RoomEntry({ lobby }: { lobby: ReturnType<typeof useLobby> }) {
  const [name, setName] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const disabled = lobby.connection !== 'online' || lobby.busy;

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const config: MatchConfig = {
      maxRedPlayers: Number(fields.get('red')),
      maxBluePlayers: Number(fields.get('blue')),
      maxSpectators: Number(fields.get('spectators')),
      difficulty: fields.get('difficulty') === 'hard' ? 'hard' : 'normal',
      durationMinutes: Number(fields.get('duration')),
      seed: randomHex(16),
    };
    const code = randomHex(6);
    setRoomCode(code);
    lobby.createRoom(code, name.trim(), config);
  }

  function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (roomCode.trim()) lobby.joinRoom(roomCode.trim(), name.trim());
  }

  return (
    <>
      <div className="page-heading">
        <h1>Multiplayer lobby</h1>
        <p>Create a room or join with a room code.</p>
      </div>
      <div className="identity-field">
        <label htmlFor="display-name">Display name <span>(optional)</span></label>
        <input id="display-name" value={name} maxLength={64} placeholder="Guest"
          onChange={(event) => setName(event.target.value)} />
      </div>
      <div className="entry-grid">
        <section className="panel" aria-labelledby="create-heading">
          <h2 id="create-heading">Create a room</h2>
          <form onSubmit={create}>
            <fieldset disabled={disabled}>
              <legend className="sr-only">Room settings</legend>
              <div className="settings-grid">
                <label>Red team seats<input name="red" type="number" min="1" required defaultValue={defaultSettings.maxRedPlayers} /></label>
                <label>Blue team seats<input name="blue" type="number" min="1" required defaultValue={defaultSettings.maxBluePlayers} /></label>
                <label>Spectator seats<input name="spectators" type="number" min="0" required defaultValue={defaultSettings.maxSpectators} /></label>
                <label>Duration (minutes)<input name="duration" type="number" min="1" required defaultValue={defaultSettings.durationMinutes} /></label>
                <label>Difficulty
                  <select name="difficulty" defaultValue={defaultSettings.difficulty}>
                    <option value="normal">Normal</option>
                    <option value="hard">Hard</option>
                  </select>
                </label>
              </div>
              <button className="primary" type="submit">Create room</button>
            </fieldset>
          </form>
        </section>
        <section className="panel" aria-labelledby="join-heading">
          <h2 id="join-heading">Join a room</h2>
          <form onSubmit={join}>
            <fieldset disabled={disabled}>
              <label>Room code
                <input value={roomCode} onChange={(event) => setRoomCode(event.target.value)}
                  autoComplete="off" spellCheck={false} required />
              </label>
              <button className="primary" type="submit" disabled={!roomCode.trim()}>Join room</button>
            </fieldset>
          </form>
        </section>
      </div>
    </>
  );
}

function Room({ lobby, snapshot }: { lobby: ReturnType<typeof useLobby>; snapshot: RoomSnapshot }) {
  const { roomId, ownerPlayerId, players, phase, settings } = snapshot;
  const self = players.find(({ id }) => id === lobby.playerId);
  const owner = players.find(({ id }) => id === ownerPlayerId);
  const isOwner = self?.id === ownerPlayerId;
  const inLobby = phase === 'lobby';
  const available = lobby.connection === 'online' && !lobby.busy && self?.connected;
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
        <div><dt>Difficulty</dt><dd>{settings.difficulty === 'hard' ? 'Hard' : 'Normal'}</dd></div>
        <div><dt>Duration</dt><dd>{settings.durationMinutes} min</dd></div>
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
                  <td><span className="status" data-online={player.connected}>{player.connected ? 'Connected' : 'Disconnected'}</span></td>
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

export default function App() {
  const lobby = useLobby();
  return (
    <>
      <header className="site-header">
        <div className="header-inner">
          <span className="brand">Network Siege</span>
          <div className="connection">
            <span className="status" role="status" data-online={lobby.connection === 'online'}>{connectionLabels[lobby.connection]}</span>
            {lobby.connection === 'offline' && <button className="secondary" onClick={lobby.reconnect}>Reconnect</button>}
          </div>
        </div>
      </header>
      <main>
        {lobby.error && <p className="message error" role="alert">{lobby.error}</p>}
        {lobby.notice && <p className="message" role="status">{lobby.notice}</p>}
        {lobby.snapshot ? <Room lobby={lobby} snapshot={lobby.snapshot} /> : <RoomEntry lobby={lobby} />}
      </main>
    </>
  );
}

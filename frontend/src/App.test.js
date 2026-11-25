import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { webcrypto } from 'crypto';
import { io } from 'socket.io-client';
import App from './App';

jest.mock('socket.io-client', () => ({ io: jest.fn() }));

const guest = { playerId: 'a'.repeat(36), credential: 'b'.repeat(64) };
const owner = { id: guest.playerId, name: 'Riley', role: 'red', connected: true, isReady: false };
const teammate = { id: 'second-player', name: 'Morgan', role: 'blue', connected: true, isReady: true };
const room = {
  roomId: 'test-room',
  ownerPlayerId: owner.id,
  phase: 'lobby',
  settings: { difficulty: 'normal', durationMinutes: 30, maxRedPlayers: 1, maxBluePlayers: 1, maxSpectators: 0 },
  players: [owner, teammate],
};

function mockSocket() {
  const listeners = new Map();
  const socket = {
    connected: false,
    connect: jest.fn(),
    disconnect: jest.fn(() => {
      if (!socket.connected) return;
      socket.connected = false;
      listeners.get('disconnect')?.();
    }),
    emit: jest.fn(),
    on: (event, handler) => listeners.set(event, handler),
    removeAllListeners: () => listeners.clear(),
  };
  io.mockReturnValue(socket);
  return {
    socket,
    receive: (event, payload) => act(() => {
      if (event === 'connect') socket.connected = true;
      if (event === 'disconnect') socket.connected = false;
      listeners.get(event)(payload);
    }),
  };
}

beforeAll(() => { Object.defineProperty(window, 'crypto', { configurable: true, value: webcrypto }); });
beforeEach(() => sessionStorage.clear());

const stamp = 1_800_000_000_000;
const blueRoom = {
  ...room, phase: 'preparation',
  players: [{ ...owner, role: 'blue', isReady: true }, { ...teammate, role: 'red' }],
};
const exercise = {
  roomId: room.roomId, phase: 'preparation', role: 'blue', scenario: 'Small Business Portal',
  serverNow: stamp, phaseEndsAt: stamp + 15000, matchEndsAt: stamp + 60000,
  segments: [
    { id: 'application', name: 'Application', cidr: '192.0.2.0/24' },
    { id: 'operations', name: 'Operations', cidr: '198.51.100.0/24' },
  ],
  devices: [
    {
      id: 'web-01', name: 'web-01', os: 'Debian GNU/Linux', status: 'operational',
      interfaces: [{ name: 'eth0', address: '192.0.2.20', segment: 'application' }],
      services: [{ unit: 'nginx', port: 80, running: true, available: true }],
      terminal: { user: 'operator', cwd: '/home/operator' },
    },
    {
      id: 'dns-01', name: 'dns-01', status: 'operational',
      interfaces: [{ name: 'eth0', address: '198.51.100.53', segment: 'operations' }],
      terminal: { user: 'operator', cwd: '/home/operator' },
    },
  ],
  links: [{ from: 'web-01', to: 'dns-01', probe: 'ICMP', reachable: true }],
  events: [],
  requiredServices: [{ id: 'web-01/nginx', name: 'Customer portal', available: true, uptimePercent: 100, observedMs: 0 }],
  score: { blue: 0 },
};

function enterExercise(receive, snapshot, view) {
  render(<App />);
  receive('connect');
  receive('session-created', guest);
  fireEvent.change(screen.getByLabelText('Room code'), { target: { value: room.roomId } });
  fireEvent.click(screen.getByRole('button', { name: 'Join room' }));
  receive('room-snapshot', snapshot);
  expect(screen.getByText('Loading simulation…')).toBeInTheDocument();
  receive('simulation-snapshot', view);
}

test('opens historical results without leaving the room and prepares a round with a new identity', () => {
  const { socket, receive } = mockSocket();
  const matchId = 'afe863ad-0191-45fa-a60a-4289ce6a67db';
  const nextId = 'd2f18c8a-bbae-481c-ace3-27475615c138';
  const ended = { ...exercise, phase: 'ended', score: { blue: 60, red: 0 }, teamNotes: [],
    debrief: { winner: 'blue', availabilityPoints: 60, recoveryPoints: 0, objectivePoints: 0 } };
  enterExercise(receive, { ...blueRoom, matchId, phase: 'ended' }, ended);
  fireEvent.click(screen.getByRole('button', { name: 'Match History' }));
  expect(socket.emit).toHaveBeenLastCalledWith('list-match-history', { credential: guest.credential });
  const summary = { roomId: room.roomId, matchId, startedAt: stamp - 60000, completedAt: stamp,
    scenario: ended.scenario, difficulty: 'normal',
    participants: [{ name: 'Riley', role: 'blue' }], score: ended.score, winner: 'blue' };
  receive('match-history', { entries: [summary], nextCursor: 'older' });
  fireEvent.click(screen.getByRole('button', { name: 'Open debrief' }));
  expect(socket.emit).toHaveBeenLastCalledWith('get-historical-match', { roomId: room.roomId, matchId,
    credential: guest.credential });
  receive('historical-match', { summary, settings: { seed: 'first' }, omittedEvents: 12, view: ended,
    scoringVersion: 'competition-v2', rosterSource: 'start' });
  expect(screen.getByText(/12 earlier events/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Leave room' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Back to history' }));
  receive('match-history', { entries: [summary], nextCursor: 'older' });
  fireEvent.click(screen.getByRole('button', { name: 'Older matches' }));
  expect(socket.emit).toHaveBeenLastCalledWith('list-match-history', { credential: guest.credential, cursor: 'older' });
  receive('match-history', { entries: [] });
  fireEvent.click(screen.getByRole('button', { name: 'Return to room' }));
  expect(screen.getByRole('heading', { name: 'Match debrief' })).toBeVisible();
  const rematch = screen.getByText('Set up rematch').closest('details');
  rematch.open = true;
  fireEvent.change(within(rematch).getByLabelText('Scenario seed (optional)'), { target: { value: 'next' } });
  fireEvent.click(within(rematch).getByRole('button', { name: 'Open rematch lobby' }));
  expect(socket.emit).toHaveBeenLastCalledWith('prepare-rematch', {
    roomId: room.roomId, credential: guest.credential, matchId,
    settings: expect.objectContaining({ seed: 'next' }),
  });
  receive('room-snapshot', { ...blueRoom, phase: 'lobby', matchId: nextId,
    players: blueRoom.players.map((player) => ({ ...player, isReady: false })) });
  expect(screen.queryByRole('heading', { name: 'Match debrief' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Mark ready' }));
  expect(socket.emit).toHaveBeenLastCalledWith('set-ready', expect.objectContaining({ matchId: nextId }));
});

test('posts a device note through the simulation and clears the draft after authoritative delivery', () => {
  const { socket, receive } = mockSocket();
  const view = { ...exercise, teamNotes: [] };
  enterExercise(receive, blueRoom, view);
  fireEvent.click(screen.getByRole('button', { name: 'Team notes' }));
  const observation = screen.getByRole('textbox', { name: 'Observation' });
  fireEvent.change(observation, { target: { value: ' Verify availability after reload. ' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Virtual device' }), { target: { value: 'web-01' } });
  fireEvent.click(screen.getByRole('button', { name: 'Post note' }));
  const [event, { action, credential }] = socket.emit.mock.calls.at(-1);
  expect(event).toBe('simulation-action');
  expect(credential).toBe(guest.credential);
  expect(action).toEqual({ kind: 'note', text: 'Verify availability after reload.', deviceId: 'web-01',
    requestId: expect.stringMatching(/^[0-9a-f]{32}$/) });
  expect(observation).toHaveValue(' Verify availability after reload. ');
  receive('simulation-snapshot', { ...view, teamNotes: [{ ...action, authorId: guest.playerId, authorName: owner.name, at: stamp }] });
  receive('simulation-reply', { roomId: room.roomId });
  expect(observation).toHaveValue('');
  expect(screen.getByText('Verify availability after reload.')).toBeVisible();
});

test('filters debrief scoring and shows the retained event’s collection status', () => {
  const { receive } = mockSocket();
  const ended = {
    ...exercise, phase: 'ended', debrief: { winner: 'blue', availabilityPoints: 60, recoveryPoints: 0, objectivePoints: 30 },
    score: { blue: 60, red: 30 },
    scoreHistory: [
      { at: stamp, category: 'availability', team: 'blue', points: 60, description: 'Required-service reachability' },
      { at: stamp, category: 'objective', team: 'red', points: 30, description: 'Objective completed', eventId: 1 },
    ],
    events: [
      { id: 1, at: stamp, kind: 'objective', team: 'red', observation: 'debrief', message: 'Response window completed' },
      { id: 2, at: stamp, kind: 'service', team: 'blue', observation: 'central', message: 'Service restored' },
    ],
  };
  enterExercise(receive, { ...blueRoom, phase: 'ended' }, ended);
  fireEvent.click(screen.getByRole('button', { name: 'Scoring' }));
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'objective' } });
  expect(screen.getByText('· Objective completed', { exact: false })).toBeVisible();
  expect(screen.queryByText('· Required-service reachability', { exact: false })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Match Results' }));
  expect(screen.getByText('Reached central monitoring')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Show only events linked to points' }));
  expect(screen.getByText('Revealed in debrief')).toBeVisible();
  expect(screen.queryByText('Service restored')).not.toBeInTheDocument();
});

test('redeems private invitations through socket authentication and restricts room entry to the grant', () => {
  const { socket, receive } = mockSocket();
  render(<App />);
  receive('connect_error', { message: 'An approved invitation is required' });
  expect(screen.queryByRole('button', { name: 'Create room' })).not.toBeInTheDocument();
  const invitation = 'e'.repeat(64);
  fireEvent.change(screen.getByLabelText('Invitation'), { target: { value: invitation } });
  fireEvent.click(screen.getByRole('button', { name: 'Redeem invitation' }));
  const { auth } = io.mock.calls.at(-1)[1];
  const handshake = jest.fn();
  auth(handshake);
  expect(handshake).toHaveBeenCalledWith({ invitation });
  receive('connect');
  receive('private-access', { roomId: room.roomId, host: false });
  receive('session-created', guest);
  expect(screen.queryByRole('button', { name: 'Create room' })).not.toBeInTheDocument();
  expect(screen.getByLabelText('Room code')).toHaveValue(room.roomId);
  expect(screen.getByLabelText('Room code')).toHaveAttribute('readonly');
  fireEvent.click(screen.getByRole('button', { name: 'Join room' }));
  expect(socket.emit).toHaveBeenLastCalledWith('join-room', { roomId: room.roomId, credential: guest.credential });
  auth(handshake);
  expect(handshake).toHaveBeenLastCalledWith({ credential: guest.credential });
});

test('operates the selected virtual machine, preserves command history and renders a server debrief', () => {
  const { socket, receive } = mockSocket();
  enterExercise(receive, blueRoom, exercise);
  fireEvent.click(screen.getByRole('button', { name: 'Network' }));
  expect(screen.getByRole('heading', { name: 'Network topology' })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Exercise objectives' })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: /dns-01/ }));
  expect(screen.getByRole('heading', { name: 'dns-01' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Terminal' }));
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Virtual consoles' })).getByRole('button', { name: 'dns-01' }));
  const input = screen.getByRole('textbox', { name: 'Virtual command' });
  const output = screen.getByRole('log', { name: 'Terminal output' });
  fireEvent.change(input, { target: { value: 'hostn' } });
  fireEvent.keyDown(input, { key: 'Tab' });
  expect(input).toHaveValue('hostname ');
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(socket.emit).toHaveBeenLastCalledWith('simulation-action', {
    roomId: room.roomId, credential: guest.credential, action: { kind: 'terminal', deviceId: 'dns-01', command: 'hostname' },
  });
  expect(input).toHaveAttribute('readonly');
  receive('simulation-reply', { roomId: 'another-room', result: { output: 'Unrelated', exitCode: 0, cwd: '/home/operator' } });
  expect(output).not.toHaveTextContent('Unrelated');
  receive('simulation-reply', { roomId: room.roomId, result: { output: 'dns-01', exitCode: 0, cwd: '/home/operator' } });
  expect(output).toHaveTextContent('dns-01');
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  expect(input).toHaveValue('hostname');
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  expect(input).toHaveValue('');
  fireEvent.change(input, { target: { value: 'incomplete' } });
  fireEvent.keyDown(input, { key: 'c', ctrlKey: true });
  expect(input).toHaveValue('');
  expect(output).toHaveTextContent('^C');
  fireEvent.keyDown(input, { key: 'l', ctrlKey: true });
  expect(output).not.toHaveTextContent('dns-01');

  receive('room-snapshot', { ...blueRoom, phase: 'attack' });
  const incident = { id: 4, at: stamp + 16000, deviceId: 'web-01', unit: 'nginx', severity: 'warning', kind: 'incident',
    message: 'nginx stopped unexpectedly' };
  const attack = {
    ...exercise, phase: 'attack', phaseEndsAt: exercise.matchEndsAt, serverNow: stamp + 16000, events: [incident],
    requiredServices: [{ ...exercise.requiredServices[0], available: false, uptimePercent: 90, observedMs: 1000 }],
  };
  receive('simulation-snapshot', attack);
  fireEvent.click(screen.getByRole('button', { name: 'Network' }));
  expect(screen.getByRole('heading', { name: 'dns-01' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Monitoring' }));
  expect(within(screen.getByRole('region', { name: 'Monitoring' })).getByText(incident.message)).toBeInTheDocument();
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search events' }), { target: { value: 'missing' } });
  expect(screen.queryByText(incident.message)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Overview' }));
  expect(within(screen.getByRole('region', { name: 'Required services' })).getByText('Unavailable')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Terminal' }));
  expect(input).toBeVisible();
  fireEvent.change(input, { target: { value: 'invalid' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  receive('simulation-reply', { roomId: room.roomId, result: { output: 'Command not supported', exitCode: 1, cwd: '/home/operator' } });
  expect(output).toHaveTextContent('Exit status 1');
  fireEvent.change(input, { target: { value: 'clear' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  receive('simulation-reply', { roomId: room.roomId, result: { output: '', exitCode: 0, cwd: '/home/operator', clear: true } });
  expect(output).not.toHaveTextContent('Command not supported');
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  expect(input).toHaveValue('clear');

  receive('room-snapshot', { ...blueRoom, phase: 'ended' });
  receive('simulation-snapshot', {
    ...attack, phase: 'ended', devices: exercise.devices.map((device) => ({ ...device, terminal: undefined })),
    score: { blue: 61, red: 30 },
    debrief: { winner: 'blue', availabilityPoints: 51, recoveryPoints: 10, objectivePoints: 30 },
  });
  expect(screen.getByRole('heading', { name: 'Match debrief' })).toBeInTheDocument();
  expect(screen.getByText('Blue team wins')).toBeInTheDocument();
  expect(screen.getByText(/51 availability points and 10 recovery points/)).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Event timeline' })).toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Virtual command' })).not.toBeInTheDocument();
});

test('uses phase- and role-filtered operations with server rejection and connection recovery', () => {
  const { socket, receive } = mockSocket();
  const prep = { ...blueRoom, players: [{ ...owner, isReady: true }, teammate] };
  const terminalFree = { ...exercise.devices[0], terminal: undefined };
  const objective = { id: 'web-disruption', title: 'Portal interruption', description: 'Simulated exercise', outcome: 'available' };
  const redView = { ...exercise, role: 'red', devices: [terminalFree], objectives: [objective], score: { red: 0 } };
  enterExercise(receive, prep, redView);
  const button = screen.getByRole('button', { name: 'Simulate portal interruption' });
  expect(button).toBeDisabled();
  expect(screen.queryByRole('textbox', { name: 'Virtual command' })).not.toBeInTheDocument();
  const attack = { ...redView, phase: 'attack' };
  receive('room-snapshot', { ...prep, phase: 'attack' });
  receive('simulation-snapshot', attack);
  expect(button).toBeEnabled();
  fireEvent.click(button);
  expect(socket.emit).toHaveBeenLastCalledWith('simulation-action', {
    roomId: room.roomId, credential: guest.credential, action: { kind: 'incident', incidentId: 'web-disruption' },
  });
  receive('error', { message: 'Exercise prerequisites are currently unmet' });
  expect(screen.getByRole('alert')).toHaveTextContent('Exercise prerequisites are currently unmet');
  expect(button).toBeEnabled();
  receive('session-replaced', { roomId: room.roomId });
  expect(screen.getByRole('alert')).toHaveTextContent('This guest session connected elsewhere');
  expect(screen.queryByRole('button', { name: 'Simulate portal interruption' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
  receive('connect');
  expect(socket.emit).toHaveBeenLastCalledWith('reconnectPlayer', { credential: guest.credential });
  receive('room-snapshot', { ...prep, phase: 'attack' });
  receive('simulation-snapshot', { ...attack, objectives: [{ ...objective, outcome: 'contained' }] });
  receive('reconnect-success', { roomId: room.roomId, playerId: guest.playerId });
  expect(screen.getByText('Contained')).toBeInTheDocument();
});

test('waits for authoritative room updates and only enables start once the roster is ready', () => {
  const { socket, receive } = mockSocket();
  render(<App />);
  expect(screen.getByRole('button', { name: 'Create room' })).toBeDisabled();
  receive('connect');
  expect(socket.emit).toHaveBeenLastCalledWith('create-session');
  receive('session-created', guest);

  fireEvent.change(screen.getByLabelText('Room code'), { target: { value: room.roomId } });
  fireEvent.click(screen.getByRole('button', { name: 'Join room' }));
  expect(socket.emit).toHaveBeenLastCalledWith('join-room', { roomId: room.roomId, credential: guest.credential });
  receive('room-snapshot', room);

  expect(screen.getByRole('button', { name: /blue team.*full/i })).toBeDisabled();
  expect(screen.getByRole('button', { name: /spectator.*full/i })).toBeDisabled();
  const start = screen.getByRole('button', { name: 'Start match' });
  expect(start).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Mark ready' }));
  expect(socket.emit).toHaveBeenLastCalledWith('set-ready', {
    roomId: room.roomId, credential: guest.credential, playerId: guest.playerId, isReady: true,
  });
  receive('room-snapshot', { ...room, players: [owner, { ...teammate, isReady: false }] });
  expect(screen.getByRole('button', { name: 'Mark ready' })).toBeDisabled();
  expect(within(screen.getByRole('row', { name: /Riley/ })).getByText('Not ready')).toBeInTheDocument();
  receive('room-snapshot', { ...room, players: [{ ...owner, isReady: true }, teammate] });
  expect(start).toBeEnabled();
  fireEvent.click(start);
  expect(socket.emit).toHaveBeenLastCalledWith('start-match', { roomId: room.roomId, credential: guest.credential });
  receive('room-snapshot', { ...room, phase: 'preparation' });
  expect(screen.getByText('Preparation')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Leave room' }));
  receive('room-left', { roomId: room.roomId });
  expect(screen.getByRole('heading', { name: 'Multiplayer lobby' })).toBeInTheDocument();
});

test('restores membership on remount with the same guest credential', () => {
  const first = mockSocket();
  const view = render(<App />);
  first.receive('connect');
  first.receive('session-created', guest);
  view.unmount();

  const second = mockSocket();
  render(<App />);
  second.receive('connect');
  expect(second.socket.emit).toHaveBeenLastCalledWith('reconnectPlayer', { credential: guest.credential });
  second.receive('room-snapshot', { ...room, ownerPlayerId: teammate.id, players: [{ ...owner, isReady: true }, teammate] });
  expect(screen.getByRole('button', { name: 'Mark not ready' })).toBeDisabled();
  second.receive('reconnect-success', { playerId: guest.playerId, roomId: room.roomId });
  expect(screen.getByRole('button', { name: 'Mark not ready' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Start match' })).not.toBeInTheDocument();
  expect(second.socket.disconnect).not.toHaveBeenCalled();
});

test('automatically resumes the same workspace and terminal after a transport disconnect', () => {
  const { socket, receive } = mockSocket();
  enterExercise(receive, blueRoom, exercise);
  fireEvent.click(screen.getByRole('button', { name: 'Terminal' }));
  expect(screen.getByRole('textbox', { name: 'Virtual command' })).toBeEnabled();
  receive('disconnect');
  expect(screen.getByRole('textbox', { name: 'Virtual command' })).toBeDisabled();
  socket.active = true;
  receive('connect_error', { message: 'websocket error' });
  expect(screen.getByRole('alert')).toHaveTextContent('Reconnecting with your existing session');
  receive('connect');
  expect(socket.emit).toHaveBeenLastCalledWith('reconnectPlayer', { credential: guest.credential });
  receive('room-snapshot', { ...blueRoom, phase: 'attack' });
  const [console, ...devices] = exercise.devices;
  receive('simulation-snapshot', { ...exercise, phase: 'attack', devices: [
    { ...console, terminal: { user: 'operator', host: 'dns-01', cwd: '/tmp' } }, ...devices,
  ] });
  expect(screen.getByRole('textbox', { name: 'Virtual command' })).toBeDisabled();
  receive('reconnect-success', { playerId: guest.playerId, roomId: room.roomId });
  expect(screen.getByRole('textbox', { name: 'Virtual command' })).toBeEnabled();
  expect(screen.getByText('operator@dns-01:/tmp$')).toBeVisible();
  expect(socket.connect).toHaveBeenCalledTimes(1);
});

test('requests a new invitation when a returning private session is refused', () => {
  const { receive } = mockSocket();
  enterExercise(receive, blueRoom, exercise);
  receive('private-access', { roomId: room.roomId, host: true });
  receive('disconnect');
  receive('connect_error', { message: 'An approved invitation is required' });
  expect(screen.getByRole('alert')).toHaveTextContent('Your private session expired or was revoked');
  expect(screen.getByLabelText('Invitation')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Small Business Portal' })).not.toBeInTheDocument();
  expect(sessionStorage.length).toBe(0);
});

test('disconnects a room member with a rejected credential before creating a replacement guest', () => {
  const { socket, receive } = mockSocket();
  render(<App />);
  receive('connect');
  receive('session-created', guest);
  fireEvent.change(screen.getByLabelText('Room code'), { target: { value: room.roomId } });
  fireEvent.click(screen.getByRole('button', { name: 'Join room' }));
  receive('room-snapshot', room);
  fireEvent.click(screen.getByRole('button', { name: 'Mark ready' }));
  const emissionsBeforeRejection = socket.emit.mock.calls.length;

  receive('error', { message: 'Invalid or expired session' });
  expect(socket.disconnect).toHaveBeenCalledTimes(1);
  expect(socket.connect).toHaveBeenCalledTimes(2);
  expect(socket.disconnect.mock.invocationCallOrder[0]).toBeLessThan(socket.connect.mock.invocationCallOrder[1]);
  expect(socket.emit).toHaveBeenCalledTimes(emissionsBeforeRejection);
  expect(screen.getByText(/guest session expired/i)).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Match room' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Create room' })).toBeDisabled();
  expect(sessionStorage.length).toBe(0);

  receive('connect');
  expect(socket.emit).toHaveBeenLastCalledWith('create-session');
  const replacement = { playerId: 'c'.repeat(36), credential: 'd'.repeat(64) };
  receive('session-created', replacement);
  fireEvent.change(screen.getByLabelText('Room code'), { target: { value: 'another-room' } });
  fireEvent.click(screen.getByRole('button', { name: 'Join room' }));
  expect(socket.emit).toHaveBeenLastCalledWith('join-room', {
    roomId: 'another-room', credential: replacement.credential,
  });
  receive('room-snapshot', {
    ...room, roomId: 'another-room', ownerPlayerId: teammate.id,
    players: [teammate, { ...owner, id: replacement.playerId, name: 'New guest', role: null }],
  });
  expect(within(screen.getByRole('row', { name: /New guest/ })).getByText('You')).toBeInTheDocument();
});

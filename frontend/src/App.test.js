import { act, fireEvent, render, screen, within } from '@testing-library/react';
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
      listeners.get(event)(payload);
    }),
  };
}

beforeEach(() => sessionStorage.clear());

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

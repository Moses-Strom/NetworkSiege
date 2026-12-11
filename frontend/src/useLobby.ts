import { useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { clearNanoDrafts, clearRoundDrafts } from './components/nanoDrafts';
import type {
  HistoricalMatch, MatchConfig, MatchHistoryPage, RematchSettings, Role, RoomSnapshot,
  SimulationAction, SimulationReply, SimulationRequest, SimulationSnapshot, TeamOperationReply, TerminalEntry, TerminalResult,
} from '../../shared/src/types';

type PrivateGrant = { roomId: string; host: boolean };
type GuestSession = { playerId: string; credential: string };
type Connection = 'connecting' | 'restoring' | 'online' | 'offline';
type RoomRequest = { roomId: string; credential: string; matchId?: string };
type PlayerRequest = RoomRequest & { playerId: string };
type JoinDetails = { roomId: string; playerName?: string };

interface ServerEvents {
  'private-access': (grant: PrivateGrant) => void;
  'session-created': (session: GuestSession) => void;
  'identity-recovered': (session: GuestSession) => void;
  'recovery-code': (result: { recovery: string }) => void;
  'room-created': (result: { roomId: string }) => void;
  'room-left': (result: { roomId: string }) => void;
  'room-snapshot': (snapshot: RoomSnapshot) => void;
  'reconnect-success': (result: { roomId: string; playerId: string }) => void;
  'session-replaced': (result: { roomId: string }) => void;
  'simulation-snapshot': (snapshot: SimulationSnapshot) => void;
  'simulation-reply': (reply: SimulationReply) => void;
  'match-history': (page: MatchHistoryPage) => void;
  'historical-match': (match: HistoricalMatch) => void;
  error: (result: { message: string }) => void;
}

interface ClientEvents {
  'create-session': () => void;
  'issue-recovery-code': (request: { credential: string }) => void;
  reconnectPlayer: (request: { credential: string }) => void;
  'create-room': (request: RoomRequest & { config: MatchConfig }) => void;
  'join-room': (request: RoomRequest & JoinDetails) => void;
  'leave-room': (request: RoomRequest) => void;
  'release-inactive-seat': (request: RoomRequest & { targetId: string }) => void;
  'recover-private-host': (request: RoomRequest) => void;
  'start-match': (request: RoomRequest) => void;
  'prepare-rematch': (request: RoomRequest & { matchId: string; settings: RematchSettings }) => void;
  'set-player-role': (request: PlayerRequest & { role: Role }) => void;
  'set-ready': (request: PlayerRequest & { isReady: boolean }) => void;
  'simulation-action': (request: SimulationRequest) => void;
  'list-match-history': (request: { credential: string; roomId?: string; cursor?: string }) => void;
  'get-historical-match': (request: RoomRequest & { matchId: string }) => void;
}

type Pending =
  | { kind: 'session' | 'restore' | 'issue-recovery' | 'recover' }
  | ({ kind: 'create' } & JoinDetails)
  | { kind: 'join' | 'leave'; roomId: string }
  | { kind: 'update'; matches: (snapshot: RoomSnapshot) => boolean }
  | { kind: 'simulation'; roomId: string; matchId?: string; action: SimulationAction }
  | { kind: 'history-list' }
  | { kind: 'history-detail'; roomId: string; matchId: string };

interface LobbyActions {
  createRoom: (roomId: string, name: string, config: MatchConfig) => void;
  joinRoom: (roomId: string, name: string) => void;
  leaveRoom: () => void;
  releaseInactiveSeat: (targetId: string) => void;
  recoverPrivateHost: () => void;
  startMatch: () => void;
  prepareRematch: (settings: RematchSettings) => void;
  listHistory: (roomId?: string, cursor?: string) => void;
  readHistory: (roomId: string, matchId: string) => void;
  setRole: (role: Role) => void;
  setReady: (isReady: boolean) => void;
  simulate: (action: SimulationAction) => void;
  reconnect: () => void;
  redeem: (invitation: string) => void;
  issueRecoveryCode: () => void;
  recover: (recovery: string) => void;
}

const backendUrl = import.meta.env.REACT_APP_BACKEND_URL ||
  (import.meta.env.DEV ? 'http://127.0.0.1:3001' : window.location.origin);
const sessionKey = 'network-siege.guest:' + backendUrl;

function readSession(): GuestSession | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(sessionKey) ?? 'null');
    return value && typeof value.playerId === 'string' && /^[0-9a-f-]{36}$/.test(value.playerId) &&
      typeof value.credential === 'string' && /^[0-9a-f]{64}$/.test(value.credential) ? value : null;
  } catch {
    return null;
  }
}

function storeSession(session: GuestSession | null) {
  if (!session) clearNanoDrafts();
  try {
    if (session) sessionStorage.setItem(sessionKey, JSON.stringify(session));
    else sessionStorage.removeItem(sessionKey);
  } catch {
    // The current connection can still use the guest session in memory.
  }
}

export function useLobby() {
  const [connection, setConnection] = useState<Connection>('connecting');
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [simulation, setSimulation] = useState<SimulationSnapshot | null>(null);
  const [teamOperation, setTeamOperation] = useState<TeamOperationReply>();
  const [terminalHistory, setTerminalHistory] = useState<Record<string, TerminalEntry[]>>({});
  const [editorReply, setEditorReply] = useState<{ tab: string; result: TerminalResult }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [inviteRequired, setInviteRequired] = useState(false);
  const [privateGrant, setPrivateGrant] = useState<PrivateGrant>();
  const [recoveryCode, setRecoveryCode] = useState('');
  const [historyPage, setHistoryPage] = useState<MatchHistoryPage>();
  const [historicalMatch, setHistoricalMatch] = useState<HistoricalMatch>();
  const actions = useRef<LobbyActions | null>(null);

  useEffect(() => {
    let session = readSession();
    let invitation = '';
    let recoveryRequest: { recovery: string; nonce: string } | undefined;
    const socket: Socket<ServerEvents, ClientEvents> = io(backendUrl, {
      autoConnect: false,
      auth: (callback) => callback(recoveryRequest ??
        (invitation ? { invitation } : session ? { credential: session.credential } : {})),
    });
    let activeRoom: RoomSnapshot | null = null;
    let durableTerminals = false;
    let pending: Pending | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let online = false;

    function showRoom(room: RoomSnapshot | null) {
      if (room?.roomId !== activeRoom?.roomId || room?.matchId !== activeRoom?.matchId) {
        if (activeRoom?.matchId) clearRoundDrafts(activeRoom.matchId);
        setSimulation(null);
        setTerminalHistory({});
        setEditorReply(undefined);
      }
      activeRoom = room;
      setSnapshot(room);
    }

    function finish() {
      clearTimeout(timer);
      pending = null;
      setBusy(false);
    }

    function goOffline(message: string) {
      online = false;
      finish();
      socket.disconnect();
      setConnection('offline');
      setError(message);
    }

    // The protocol has no request IDs. Keep one outstanding request and
    // reconnect after a timeout so a late reply cannot settle a later request.
    function begin(request: Pending) {
      clearTimeout(timer);
      pending = request;
      setBusy(true);
      timer = setTimeout(() => {
        goOffline('The server did not respond. Reconnect to check the latest room state.');
      }, 8000);
    }

    function readyToUse() {
      finish();
      online = true;
      setConnection('online');
    }

    function createSession() {
      setConnection('restoring');
      begin({ kind: 'session' });
      socket.emit('create-session');
    }

    function reconnect() {
      setError('');
      setConnection('connecting');
      socket.connect();
    }

    function canAct() {
      if (!socket.connected || !online || pending || !session) return false;
      setError('');
      setNotice('');
      return true;
    }

    function roomRequest(): PlayerRequest | undefined {
      if (!session || !activeRoom || !canAct()) return;
      return { roomId: activeRoom.roomId, matchId: activeRoom.matchId, playerId: session.playerId, credential: session.credential };
    }

    function join(details: JoinDetails, credential: string) {
      begin({ kind: 'join', roomId: details.roomId });
      socket.emit('join-room', { ...details, credential });
    }

    function clearHistory() {
      setHistoryPage(undefined);
      setHistoricalMatch(undefined);
    }

    function restoreIdentity(identity: GuestSession) {
      setPlayerId(identity.playerId);
      setConnection('restoring');
      begin({ kind: 'restore' });
      socket.emit('reconnectPlayer', { credential: identity.credential });
    }

    socket.on('private-access', setPrivateGrant);
    socket.on('connect', () => {
      invitation = '';
      setInviteRequired(false);
      setError('');
      if (pending?.kind === 'restore') return;
      if (recoveryRequest) {
        setConnection('restoring');
        begin({ kind: 'recover' });
      } else if (session) {
        restoreIdentity(session);
      } else {
        createSession();
      }
    });

    socket.on('connect_error', (failure) => {
      // Retry transient transport failures with the same pending invitation.
      const code = (failure as Error & { data?: { code?: string } }).data?.code;
      if (code === 'rate_limited' || code === 'internal_error') {
        goOffline(failure.message);
        return;
      }
      if (!socket.active) invitation = '';
      if (failure?.message === 'Recovery code was rejected') {
        recoveryRequest = undefined;
        goOffline(failure.message);
        return;
      }
      if (failure?.message === 'An approved invitation is required') {
        invitation = '';
        const hadSession = session !== null;
        session = null;
        storeSession(null);
        setPlayerId(null);
        setRecoveryCode('');
        setPrivateGrant(undefined);
        clearHistory();
        showRoom(null);
        setInviteRequired(true);
        goOffline(hadSession
          ? 'Your private session expired or was revoked. Use a saved recovery code or an approved invitation.'
          : failure.message);
        return;
      }
      setConnection('offline');
      setError(failure?.message === 'Access denied for this origin' ? failure.message :
        invitation && socket.active ? 'Server unavailable. Retrying your invitation…' :
        session && socket.active ? 'Server unavailable. Reconnecting with your existing session…' :
          'Could not connect to the Network Siege server.');
    });

    socket.on('disconnect', () => {
      online = false;
      finish();
      setConnection('offline');
      setError('Connection lost. Room controls are paused until the session reconnects.');
    });

    socket.on('session-created', (result) => {
      if (pending?.kind !== 'session') return;
      session = result;
      storeSession(session);
      setPlayerId(result.playerId);
      setRecoveryCode('');
      readyToUse();
    });

    socket.on('identity-recovered', (result) => {
      if (!recoveryRequest) return;
      recoveryRequest = undefined;
      session = result;
      storeSession(result);
      setRecoveryCode('');
      setNotice('Guest identity recovered. Generate a new code for next time.');
      restoreIdentity(result);
    });

    socket.on('recovery-code', ({ recovery }) => {
      if (pending?.kind !== 'issue-recovery') return;
      setRecoveryCode(recovery);
      finish();
    });

    socket.on('room-created', ({ roomId }) => {
      if (pending?.kind !== 'create' || pending.roomId !== roomId || !session) return;
      join({ roomId, playerName: pending.playerName }, session.credential);
    });

    socket.on('room-snapshot', (room) => {
      if (!session || !room.players.some(({ id }) => id === session?.playerId)) return;
      const joining = pending?.kind === 'join' && pending.roomId === room.roomId;
      if (!joining && pending?.kind !== 'restore' && activeRoom?.roomId !== room.roomId) return;
      showRoom(room);
      if (joining || (pending?.kind === 'update' && pending.matches(room))) finish();
    });

    socket.on('reconnect-success', (result) => {
      if (pending?.kind === 'restore' && result.playerId === session?.playerId &&
          result.roomId === activeRoom?.roomId) readyToUse();
    });

    socket.on('session-replaced', ({ roomId }) => {
      if (activeRoom?.roomId !== roomId) return;
      setSimulation(null);
      setTerminalHistory({});
      goOffline('This guest session connected elsewhere. Reconnect to regain access.');
    });

    socket.on('simulation-snapshot', (view) => {
      if (view.roomId !== activeRoom?.roomId || view.phase !== activeRoom.phase) return;
      if (view.matchId && view.matchId !== activeRoom.matchId) return;
      if (activeRoom.players.find(({ id }) => id === session?.playerId)?.role !== view.role) return;
      durableTerminals = view.terminalSessions !== undefined;
      setSimulation((current) => {
        if (current?.matchId === view.matchId && current?.roomId === view.roomId && current?.phase === view.phase &&
            current.teamOperations && view.teamOperations) {
          const revisions = new Map(view.teamOperations.records.map(({ id, revision }) => [id, revision]));
          if (current.teamOperations.records.some(({ id, revision }) => (revisions.get(id) ?? 0) < revision)) return current;
        }
        return view;
      });
    });

    socket.on('simulation-reply', ({ roomId, result, matchId, teamOperation }) => {
      if (pending?.kind !== 'simulation' || pending.roomId !== roomId || pending.matchId !== matchId) return;
      if (matchId !== activeRoom?.matchId) {
        finish();
        return;
      }
      if (pending.action.kind === 'team-operation') {
        if (teamOperation?.requestId !== pending.action.requestId) return;
        setTeamOperation(teamOperation);
      } else if (teamOperation) return;
      if (pending.action.kind === 'terminal' && result && (result.editor || pending.action.editorSave)) {
        setEditorReply({ tab: pending.action.sessionId ?? pending.action.deviceId, result });
      }
      if (pending.action.kind === 'terminal' && result && !durableTerminals) {
        const { deviceId, command } = pending.action;
        setTerminalHistory((history) => ({
          ...history,
          [deviceId]: [...(history[deviceId] ?? []), { command, result }].slice(-100),
        }));
      }
      finish();
    });

    socket.on('match-history', (page) => {
      if (pending?.kind !== 'history-list') return;
      setHistoryPage(page);
      finish();
    });

    socket.on('historical-match', (match) => {
      if (pending?.kind !== 'history-detail' || pending.matchId !== match.summary.matchId ||
          pending.roomId !== match.summary.roomId) return;
      setHistoricalMatch(match);
      finish();
    });

    socket.on('room-left', ({ roomId }) => {
      if (pending?.kind !== 'leave' || pending.roomId !== roomId) return;
      showRoom(null);
      finish();
    });

    socket.on('error', ({ message }) => {
      const request = pending;
      const previousRoom = activeRoom;
      finish();
      if (message === 'Invalid or expired session' || message === 'Invalid or revoked session') {
        online = false;
        session = null;
        storeSession(null);
        setPlayerId(null);
        clearHistory();
        showRoom(null);
        setRecoveryCode('');
        setNotice('Your guest session expired or was rejected. Use Guest recovery to restore your previous identity.');
        // MatchManager clears the previous player's socket membership on disconnect.
        socket.disconnect();
        reconnect();
      } else if (request?.kind === 'restore' && message === 'Player was not found in any active match') {
        showRoom(null);
        if (previousRoom) setNotice('Your previous room is no longer available for this session.');
        readyToUse();
      } else if (request?.kind === 'restore' || request?.kind === 'session') {
        goOffline(message);
      } else if (message.startsWith('Authentication required') && previousRoom) {
        goOffline('This connection no longer controls the room. Reconnect to regain access.');
      } else {
        setError(message);
      }
    });

    actions.current = {
      createRoom(roomId, name, config) {
        if (!session || activeRoom || !canAct()) return;
        begin({ kind: 'create', roomId, playerName: name || undefined });
        socket.emit('create-room', { roomId, config, credential: session.credential });
      },
      joinRoom(roomId, name) {
        if (!session || activeRoom || !canAct()) return;
        join({ roomId, playerName: name || undefined }, session.credential);
      },
      leaveRoom() {
        const request = roomRequest();
        if (!request) return;
        begin({ kind: 'leave', roomId: request.roomId });
        socket.emit('leave-room', { roomId: request.roomId, credential: request.credential });
      },
      releaseInactiveSeat(targetId) {
        const request = roomRequest();
        if (!request) return;
        const { roomId, credential, matchId } = request;
        begin({ kind: 'update', matches: (room) => room.players.every((member) => member.id !== targetId) });
        socket.emit('release-inactive-seat', { roomId, credential, matchId, targetId });
      },
      recoverPrivateHost() {
        const request = roomRequest();
        if (!request) return;
        const { roomId, credential, matchId, playerId } = request;
        begin({ kind: 'update', matches: (room) => room.ownerPlayerId === playerId });
        socket.emit('recover-private-host', { roomId, credential, matchId });
      },
      startMatch() {
        const request = roomRequest();
        if (!request) return;
        begin({ kind: 'update', matches: (room) => room.phase !== 'lobby' });
        const { roomId, credential, matchId } = request;
        socket.emit('start-match', { roomId, credential, matchId });
      },
      prepareRematch(settings) {
        const request = roomRequest();
        if (!request?.matchId || activeRoom?.phase !== 'ended') return;
        const { roomId, credential, matchId } = request;
        begin({ kind: 'update', matches: (room) => room.phase === 'lobby' && room.matchId !== matchId });
        socket.emit('prepare-rematch', { roomId, credential, matchId, settings });
      },
      listHistory(roomId, cursor) {
        if (!session || !canAct()) return;
        setHistoricalMatch(undefined);
        begin({ kind: 'history-list' });
        socket.emit('list-match-history', { credential: session.credential, roomId, cursor });
      },
      readHistory(roomId, matchId) {
        if (!session || !canAct()) return;
        setHistoricalMatch(undefined);
        begin({ kind: 'history-detail', roomId, matchId });
        socket.emit('get-historical-match', { credential: session.credential, roomId, matchId });
      },
      setRole(role) {
        const request = roomRequest();
        if (!request) return;
        begin({ kind: 'update', matches: (room) => room.players.some((player) =>
          player.id === request.playerId && player.role === role) });
        socket.emit('set-player-role', { ...request, role });
      },
      setReady(isReady) {
        const request = roomRequest();
        if (!request) return;
        begin({ kind: 'update', matches: (room) => room.players.some((player) =>
          player.id === request.playerId && player.isReady === isReady) });
        socket.emit('set-ready', { ...request, isReady });
      },
      simulate(action) {
        const request = roomRequest();
        if (!request) return;
        const { roomId, credential, matchId } = request;
        begin({ kind: 'simulation', roomId, matchId, action });
        socket.emit('simulation-action', { roomId, credential, matchId, action });
      },
      reconnect,
      redeem(value) {
        if (!/^[0-9a-f]{64}$/.test(value)) return;
        recoveryRequest = undefined;
        invitation = value;
        reconnect();
      },
      issueRecoveryCode() {
        if (!session || !canAct()) return;
        begin({ kind: 'issue-recovery' });
        socket.emit('issue-recovery-code', { credential: session.credential });
      },
      recover(recovery) {
        if (!/^[0-9a-f]{64}$/.test(recovery) || pending) return;
        invitation = '';
        const bytes = window.crypto.getRandomValues(new Uint8Array(32));
        const nonce = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
        if (recoveryRequest?.recovery !== recovery) recoveryRequest = { recovery, nonce };
        clearHistory();
        showRoom(null);
        socket.disconnect();
        reconnect();
      },
    };

    socket.connect();
    return () => {
      actions.current = null;
      clearTimeout(timer);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, []);

  return {
    connection, playerId, snapshot, simulation, terminalHistory, busy, error, notice, inviteRequired, privateGrant,
    historyPage, historicalMatch, recoveryCode, teamOperation, editorReply, clearEditorReply: setEditorReply,
    createRoom: (...args: Parameters<LobbyActions['createRoom']>) => actions.current?.createRoom(...args),
    joinRoom: (...args: Parameters<LobbyActions['joinRoom']>) => actions.current?.joinRoom(...args),
    leaveRoom: () => actions.current?.leaveRoom(),
    releaseInactiveSeat: (targetId: string) => actions.current?.releaseInactiveSeat(targetId),
    recoverPrivateHost: () => actions.current?.recoverPrivateHost(),
    startMatch: () => actions.current?.startMatch(),
    prepareRematch: (settings: RematchSettings) => actions.current?.prepareRematch(settings),
    listHistory: (roomId?: string, cursor?: string) => actions.current?.listHistory(roomId, cursor),
    readHistory: (roomId: string, matchId: string) => actions.current?.readHistory(roomId, matchId),
    setRole: (role: Role) => actions.current?.setRole(role),
    setReady: (isReady: boolean) => actions.current?.setReady(isReady),
    simulate: (action: SimulationAction) => actions.current?.simulate(action),
    reconnect: () => actions.current?.reconnect(),
    redeem: (value: string) => actions.current?.redeem(value),
    issueRecoveryCode: () => actions.current?.issueRecoveryCode(),
    recover: (value: string) => actions.current?.recover(value),
  };
}

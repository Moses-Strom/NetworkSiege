import { z } from 'zod';

// Player roles in the game
export const RoleSchema = z.enum(['red', 'blue', 'spectator']);
export type Role = z.infer<typeof RoleSchema>;

// Player status in a match
export const PlayerStatusSchema = z.enum(['ready', 'not-ready', 'disconnected']);
export type PlayerStatus = z.infer<typeof PlayerStatusSchema>;

// Match phase 
export const MatchPhaseSchema = z.enum(['lobby', 'preparation', 'attack', 'ended']);
export type MatchPhase = z.infer<typeof MatchPhaseSchema>;

// Device types in the network
export const DeviceTypeSchema = z.enum([
  'firewall',
  'webserver', 
  'logserver',
  'dnsserver',
  'databaseserver',
  'mailserver',
  'ids',
  'proxyserver',
  'router'
]);
export type DeviceType = z.infer<typeof DeviceTypeSchema>;

// Device status
export const DeviceStatusSchema = z.enum([
  'online', 
  'offline', 
  'degraded', 
  'compromised',
  'partial-compromise'
]);
export type DeviceStatus = z.infer<typeof DeviceStatusSchema>;

// Event severity levels
export const EventSeveritySchema = z.enum(['info', 'warning', 'error', 'critical']);
export type EventSeverity = z.infer<typeof EventSeveritySchema>;

// Basic player schema
export const PlayerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  role: RoleSchema,
  status: PlayerStatusSchema,
  joinedAt: z.date(),
});

export type Player = z.infer<typeof PlayerSchema>;

// Match configuration schema
export const MatchConfigSchema = z.object({
  maxRedPlayers: z.number().int().positive(),
  maxBluePlayers: z.number().int().positive(),
  maxSpectators: z.number().int().nonnegative(),
  difficulty: z.enum(['normal', 'hard', 'beginner', 'intermediate', 'advanced']),
  durationMinutes: z.number().int().min(1).max(1440),
  seed: z.string().min(1).max(128),
  ruleset: z.enum(['operational', 'classic']).optional(),
  preparationSeconds: z.number().int().min(5).max(3600).optional(),
}).refine(({ durationMinutes, preparationSeconds }) => preparationSeconds === undefined ||
  preparationSeconds < durationMinutes * 60, { path: ['preparationSeconds'], message: 'Preparation must end before the match deadline' });

export type MatchConfig = z.infer<typeof MatchConfigSchema>;

export interface LobbyPlayerSnapshot {
  id: string;
  name: string;
  role: Role | null;
  isReady: boolean;
  connected: boolean;
}

export interface RoomSnapshot {
  roomId: string;
  matchId?: string;
  ownerPlayerId: string;
  phase: MatchPhase;
  settings: Omit<MatchConfig, 'seed'>;
  players: LobbyPlayerSnapshot[];
}

export const teamNoteLimit = 48;
export const teamNoteTextLimit = 400;
export const teamNoteActionSchema = z.object({
  kind: z.literal('note'),
  requestId: z.string().regex(/^[0-9a-f]{32}$/),
  text: z.string().trim().min(1).max(teamNoteTextLimit),
  deviceId: z.string().min(1).max(32).optional(),
}).strict();

export const SimulationActionSchema = z.object({
  roomId: z.string().min(1).max(256),
  credential: z.string().regex(/^[0-9a-f]{64}$/),
  matchId: z.string().uuid().optional(),
  action: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('terminal'), deviceId: z.string().min(1).max(32), command: z.string().min(1).max(512) }).strict(),
    z.object({ kind: z.literal('incident'), incidentId: z.enum(['web-disruption', 'account-activity', 'config-drift']) }).strict(),
    teamNoteActionSchema,
  ])
}).strict();

export type SimulationRequest = z.infer<typeof SimulationActionSchema>;
export type SimulationAction = SimulationRequest['action'];
export type IncidentId = Extract<SimulationAction, { kind: 'incident' }>['incidentId'];
export type GameplayPhase = Exclude<MatchPhase, 'lobby'>;

export interface SimulationEvent {
  id: number;
  at: number;
  deviceId: string | null;
  unit: string;
  kind: 'phase' | 'service' | 'incident' | 'defense' | 'objective';
  severity: EventSeverity;
  message: string;
  team?: 'red' | 'blue';
  observation?: 'match' | 'central' | 'local' | 'debrief';
}

export interface TerminalResult {
  prompt: string;
  cwd: string;
  output: string;
  exitCode: number;
  clear?: true;
}

export interface RequiredServiceStatus {
  id: string;
  name: string;
  available: boolean;
  uptimePercent: number;
  availableMs: number;
  observedMs: number;
}

export type ScoreCategory = 'availability' | 'disruption' | 'objective' | 'prevention' | 'remediation';

export interface ScoreEntry {
  at: number;
  team: 'blue' | 'red';
  category: ScoreCategory;
  points: number;
  description: string;
  eventId?: number;
}

export interface AvailabilitySample {
  at: number;
  availabilityPoints: number;
  disruptionPoints: number;
  uptime: number[];
}

export interface TeamNote {
  requestId: string;
  authorId: string;
  authorName: string;
  at: number;
  text: string;
  deviceId?: string;
}

export interface ObjectiveView {
  id: IncidentId;
  title: string;
  description: string;
  outcome: 'available' | 'pending' | 'completed' | 'contained' | 'expired' | 'exhausted';
  resolvesAt?: number;
}

export interface SimulationSnapshot {
  roomId: string;
  scenario: string;
  phase: GameplayPhase;
  role: Role;
  serverNow: number;
  phaseEndsAt: number;
  matchEndsAt: number;
  segments: { id: string; name: string; cidr: string }[];
  devices: {
    id: string;
    name: string;
    os?: string;
    status: 'operational' | 'degraded' | 'offline';
    interfaces: { name: string; address: string; segment: string }[];
    services?: { unit: string; port: number; running: boolean; available: boolean }[];
    terminal?: { user: string; cwd: string; host?: string };
    firewall?: string;
    forwarding?: 'connected' | 'stopped' | 'unreachable';
  }[];
  links: { from: string; to: string; probe: 'ICMP' | 'HTTP'; reachable: boolean }[];
  events: SimulationEvent[];
  requiredServices: RequiredServiceStatus[];
  score?: { blue?: number; red?: number };
  scoreHistory?: ScoreEntry[];
  availabilityHistory?: AvailabilitySample[];
  teamNotes?: TeamNote[];
  objectives?: ObjectiveView[];
  monitoringOnline?: boolean;
  alert?: string;
  guidance?: { text: string; done: boolean }[];
  operational?: true;
  assignedObjective?: IncidentId;
  objectiveNotice?: string;
  debrief?: {
    winner: 'blue' | 'red' | 'tie';
    availabilityPoints: number;
    recoveryPoints: number;
    objectivePoints: number;
    preventionPoints?: number;
    disruptionPoints?: number;
    timelineTruncated: boolean;
  };
}

export interface SimulationReply {
  roomId: string;
  matchId?: string;
  result?: TerminalResult;
}

export type RematchSettings = Pick<MatchConfig, 'difficulty' | 'durationMinutes' | 'preparationSeconds' | 'seed'>;
export type HistoricalPlayer = { id: string; name: string; role: Role };
export interface MatchHistoryEntry {
  matchId: string;
  roomId: string;
  scenario: string;
  startedAt: number;
  completedAt: number;
  difficulty: MatchConfig['difficulty'];
  participants: Pick<HistoricalPlayer, 'name' | 'role'>[];
  score: { blue: number; red: number };
  winner: 'blue' | 'red' | 'tie';
}
export interface MatchHistoryPage {
  entries: MatchHistoryEntry[];
  nextCursor?: string;
}
export interface HistoricalMatch {
  summary: MatchHistoryEntry;
  settings: MatchConfig;
  scoringVersion: 'legacy-v1' | 'competition-v2';
  rosterSource: 'start' | 'legacy-room';
  omittedEvents: number;
  view: SimulationSnapshot;
}

// Basic match schema
export const MatchSchema = z.object({
  id: z.string().min(1),
  config: MatchConfigSchema,
  phase: MatchPhaseSchema,
  players: z.array(PlayerSchema),
  createdAt: z.date(),
  startedAt: z.date().nullable(),
  endedAt: z.date().nullable(),
});

export type Match = z.infer<typeof MatchSchema>;

// Network device schema
export const DeviceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: DeviceTypeSchema,
  x: z.number(),
  y: z.number(),
  status: DeviceStatusSchema,
  connectedDevices: z.array(z.string()),
});

export type Device = z.infer<typeof DeviceSchema>;

// Security event schema
export const SecurityEventSchema = z.object({
  id: z.string().min(1),
  timestamp: z.date(),
  severity: EventSeveritySchema,
  message: z.string().min(1),
  sourceDeviceId: z.string().nullable(),
  targetDeviceId: z.string().nullable(),
});

export type SecurityEvent = z.infer<typeof SecurityEventSchema>;

// Action envelope schema
export const ActionEnvelopeSchema = z.object({
  requestId: z.string().min(1),
  roomId: z.string().min(1),
  actionType: z.string().min(1),
  payload: z.record(z.any()),
  timestamp: z.date(),
});

export type ActionEnvelope = z.infer<typeof ActionEnvelopeSchema>;

// Response envelope schema
export const ResponseEnvelopeSchema = z.object({
  requestId: z.string().min(1),
  success: z.boolean(),
  message: z.string().optional(),
  data: z.record(z.any()).optional(),
  timestamp: z.date(),
});

export type ResponseEnvelope = z.infer<typeof ResponseEnvelopeSchema>;

// Player projection for different roles
export const RoleProjectionSchema = z.object({
  playerId: z.string().min(1),
  role: RoleSchema,
  team: z.union([z.literal('red'), z.literal('blue')]).nullable(),
  isSpectator: z.boolean(),
});

export type RoleProjection = z.infer<typeof RoleProjectionSchema>;

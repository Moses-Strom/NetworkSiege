import { z } from 'zod';
import { teamOperationsActionSchema } from './teamOperations';
import type { TeamEvidence, TeamOperationReply, TeamOperationsView } from './teamOperations';
export * from './teamOperations';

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
  maintenanceProfile: z.literal('kernel').optional(),
  scenario: z.enum(['portal-access-v1', 'corporate-enterprise', 'e-commerce']).optional(),
  accessRules: z.union([z.literal(1), z.literal(2)]).optional(),
  trafficRules: z.literal(1).optional(),
  sshTrustRules: z.literal(1).optional(),
  identityRules: z.literal(1).optional(),
  objectiveRules: z.union([z.literal(1), z.literal(2)]).optional(),
  preparationSeconds: z.number().int().min(5).max(3600).optional(),
}).refine(({ durationMinutes, preparationSeconds }) => preparationSeconds === undefined ||
  preparationSeconds < durationMinutes * 60, { path: ['preparationSeconds'], message: 'Preparation must end before the match deadline' })
  .refine(({ ruleset, maintenanceProfile }) => ruleset !== 'classic' || maintenanceProfile === undefined,
    { path: ['maintenanceProfile'], message: 'Kernel maintenance requires the operational ruleset' })
  .refine(({ scenario, ruleset, maintenanceProfile, difficulty }) => !scenario ||
    (ruleset !== 'classic' && !maintenanceProfile && ['beginner', 'intermediate', 'advanced'].includes(difficulty)),
    { path: ['scenario'], message: 'The scenario requires an operational difficulty and its own configuration' })
  .refine(({ accessRules, scenario, ruleset, maintenanceProfile }) => accessRules !== 2 ||
    (scenario !== 'portal-access-v1' && ruleset !== 'classic' && !maintenanceProfile),
    { path: ['accessRules'], message: 'Integrated access requires a standard operational scenario' })
  .refine(({ trafficRules, accessRules, difficulty }) => trafficRules === undefined ||
    (accessRules === 2 && ['beginner', 'intermediate', 'advanced'].includes(difficulty)),
    { path: ['trafficRules'], message: 'Traffic requires an integrated operational round' })
  .refine(({ sshTrustRules, trafficRules }) => sshTrustRules === undefined || trafficRules === 1,
    { path: ['sshTrustRules'], message: 'Managed SSH trust requires a traffic-enabled operational round' })
  .refine(({ identityRules, sshTrustRules }) => identityRules === undefined || sshTrustRules === 1,
    { path: ['identityRules'], message: 'Identity progression requires managed SSH trust' })
  .refine(({ objectiveRules, identityRules }) => objectiveRules === undefined || identityRules === 1,
    { path: ['objectiveRules'], message: 'Staged objectives require identity progression' });

export type MatchConfig = z.infer<typeof MatchConfigSchema>;

export interface LobbyPlayerSnapshot {
  id: string;
  name: string;
  role: Role | null;
  isReady: boolean;
  connected: boolean;
  seatAuthorization?: 'expired' | 'revoked';
}

export interface RoomSnapshot {
  roomId: string;
  matchId?: string;
  ownerPlayerId: string;
  ownerAuthorization?: 'expired' | 'revoked';
  phase: MatchPhase;
  settings: Omit<MatchConfig, 'seed'>;
  players: LobbyPlayerSnapshot[];
}

export const teamNoteLimit = 48;
export const teamNoteTextLimit = 400;
export const extraTerminalLimit = 4;
export const terminalHistoryLimit = 32;
export const terminalOutputLimit = 4096;
export const virtualEditorLimit = 4096;
export const terminalSessionIdSchema = z.guid();
const terminalDeviceIdSchema = z.string().min(1).max(32);
export const teamNoteActionSchema = z.object({
  kind: z.literal('note'),
  requestId: z.string().regex(/^[0-9a-f]{32}$/),
  text: z.string().trim().min(1).max(teamNoteTextLimit),
  deviceId: z.string().min(1).max(32).optional(),
}).strict();

export const SimulationActionSchema = z.object({
  roomId: z.string().min(1).max(256),
  credential: z.string().regex(/^[0-9a-f]{64}$/),
  matchId: z.guid().optional(),
  action: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('terminal'), deviceId: terminalDeviceIdSchema,
      sessionId: terminalSessionIdSchema.optional(), command: z.string().min(1).max(512),
      editorSave: z.object({ id: z.guid(), text: z.string().max(virtualEditorLimit) }).strict().optional(),
    }).strict(),
    z.object({ kind: z.literal('terminal-open'), deviceId: terminalDeviceIdSchema, sessionId: terminalSessionIdSchema }).strict(),
    z.object({ kind: z.literal('terminal-close'), sessionId: terminalSessionIdSchema }).strict(),
    z.object({ kind: z.literal('incident'), incidentId: z.enum(['web-disruption', 'account-activity', 'config-drift']) }).strict(),
    teamNoteActionSchema,
    teamOperationsActionSchema,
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
  editor?: VirtualEditor;
}

export interface VirtualEditor {
  id: string;
  path: string;
  text: string;
  writable: boolean;
  draftScope?: string;
  draftRevision?: string;
}

export type TerminalEntry = { command: string; result: TerminalResult };
export type TerminalContextView = { user: string; cwd: string; host?: string };
export type TerminalSessionView = TerminalContextView & {
  id: string;
  deviceId: string;
  entries: TerminalEntry[];
};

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

export interface DetectionAlertView {
  id: number;
  rule: 'customer-failure' | 'service-outages' | 'restricted-session' | 'traffic-failure';
  severity: 'warning' | 'critical';
  at: number;
  acknowledged: boolean;
  evidence: { id: number; at: number; deviceId: string; message: string }[];
}

export interface ObjectiveView {
  id: IncidentId | 'session-continuity' | 'workflow-verification';
  title: string;
  description: string;
  outcome: 'available' | 'pending' | 'completed' | 'contained' | 'expired' | 'exhausted';
  resolvesAt?: number;
  interruptions?: number;
}

export type TrafficDetails =
  | { kind: 'dns'; name: string; type: 'A'; response: 'NOERROR' | 'NXDOMAIN' | 'NO_RESPONSE'; answer?: string; ttl?: 60 }
  | { kind: 'http'; method: 'GET' | 'POST'; host: string; path: '/' | '/status' | '/checkout' | '/orders'; response?: 200 | 201 | 404 | 503 }
  | { kind: 'service'; operation: 'health-check' | 'authentication' | 'connect' | 'delivery' | 'forward' };

export interface TrafficObservation {
  at: number;
  source: string;
  destination: string;
  sourcePort: number;
  destinationPort: number;
  transport: 'tcp' | 'udp' | 'icmp';
  application: string;
  status: 'completed' | 'unavailable' | 'denied';
  packets: number;
  bytes: number;
  encrypted: boolean;
  direction: 'in' | 'out';
  interface: string;
  sshAuthentication?: 'accepted' | 'refused';
  correlation?: string;
  service?: string;
  details?: TrafficDetails;
  elapsedMs?: number;
  sourceDevice?: string;
  destinationDevice?: string;
  policyDenied?: true;
}

export type TrafficEvidence = Pick<TrafficObservation, 'at' | 'source' | 'destination' | 'destinationPort' | 'transport' | 'status' | 'details'> & {
  application: 'dns' | 'http' | 'ssh' | 'journal' | 'auth' | 'repository' | 'database' | 'inventory' | 'mail' | 'icmp';
};

export interface SimulationSnapshot {
  terminalCommands?: string[];
  monitoredTraffic?: (TrafficObservation & { sensor: string; pattern?: 'Repeated SSH refusals' | 'Repeated policy denials' })[];
  observedTraffic?: TrafficEvidence[];
  trafficMetrics?: { flows: number; forwarded: number; redCaptures: number; blueCaptures: number };
  roomId: string;
  matchId?: string;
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
    status: 'operational' | 'degraded' | 'offline' | 'unknown';
    category?: 'workstation' | 'linux-server' | 'windows-server' | 'dns' | 'monitoring' | 'router' | 'firewall';
    interfaces: { name: string; address: string; segment: string; prefix?: number; up?: boolean }[];
    routeTable?: string;
    services?: {
      unit: string; port: number; running: boolean; available: boolean;
      dependencies?: { deviceId: string; unit: string }[];
    }[];
    exposure?: { at: number; from: string; targetAddress?: string; endpoints: { port: number; protocol: string; transport: 'tcp' | 'udp' }[] };
    terminal?: TerminalContextView;
    firewall?: string;
    forwarding?: 'connected' | 'stopped' | 'unreachable';
    trafficSensor?: 'collecting' | 'offline' | 'forwarding unavailable';
  }[];
  links: { from: string; to: string; sourceAddress?: string; targetAddress?: string; probe: 'ICMP' | 'HTTP'; reachable: boolean; at?: number }[];
  terminalSessions?: TerminalSessionView[];
  events: SimulationEvent[];
  requiredServices: RequiredServiceStatus[];
  score?: { blue?: number; red?: number };
  scoreHistory?: ScoreEntry[];
  availabilityHistory?: AvailabilitySample[];
  teamNotes?: TeamNote[];
  teamOperations?: TeamOperationsView;
  teamEvidence?: TeamEvidence[];
  objectives?: ObjectiveView[];
  objectiveTarget?: 2 | 3;
  competitionVersion?: 10;
  monitoringOnline?: boolean;
  detectionAlerts?: DetectionAlertView[];
  alert?: string;
  guidance?: { text: string; done: boolean }[];
  operational?: true;
  assignedObjective?: IncidentId;
  objectiveNotice?: string;
  portalProgress?: { discovered: boolean; investigated: boolean; accessed: boolean; verified: boolean };
  portalMetrics?: PortalMetrics;
  debrief?: {
    winner: MatchWinner;
    competition10?: Competition10Debrief;
    availabilityPoints: number;
    recoveryPoints: number;
    objectivePoints: number;
    preventionPoints?: number;
    disruptionPoints?: number;
    timelineTruncated: boolean;
  };
}

export type MatchWinner = 'blue' | 'red' | 'tie' | 'contested';

export interface Competition10Debrief {
  redSucceeded: boolean;
  preventionSucceeded: boolean;
  containmentSucceeded: boolean;
  operationsSucceeded: boolean;
  activeAccessAtDeadline: boolean;
  preventionAt?: number;
  containmentAt?: number;
  continuityAt?: number;
  inspectionAt?: number;
  routesUsed: ('support-card' | 'release-card' | 'identity-review')[];
  helpUses: { red: number; blue: number };
  outages: { id: string; firstFailureAt: number; lastRecoveryAt?: number; interruptions: number }[];
}

export interface PortalMetrics {
  firstDiscoveryAt?: number;
  firstAccessAt?: number;
  firstVerificationAt?: number;
  firstDetectionAt?: number;
  firstContainmentAt?: number;
  preventionAt?: number;
  completedAt?: number;
  impactMs: number;
  routesHardened?: number;
  identity?: {
    observations: number; attempts: number; denials: number; sessions: number; closures: number; reviews: number;
    trustChanges: number; groupChanges: number; serviceDenials: number; serviceRecoveries: number;
  };
}

export interface SimulationReply {
  roomId: string;
  matchId?: string;
  result?: TerminalResult;
  teamOperation?: TeamOperationReply;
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
  winner: MatchWinner;
  scoringVersion?: 'legacy-v1' | 'competition-v2' | 'competition-v3' | 'competition-v4' | 'competition-v5' | 'competition-v6' | 'competition-v7' | 'competition-v8' | 'competition-v9' | 'competition-v10';
  serviceUptime?: Pick<RequiredServiceStatus, 'id' | 'name' | 'uptimePercent'>[];
  objectiveOutcomes?: Pick<NonNullable<SimulationSnapshot['objectives']>[number], 'id' | 'title' | 'outcome'>[];
}
export interface MatchHistoryPage {
  entries: MatchHistoryEntry[];
  nextCursor?: string;
}
export interface HistoricalMatch {
  summary: MatchHistoryEntry;
  settings: MatchConfig;
  scoringVersion: NonNullable<MatchHistoryEntry['scoringVersion']>;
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
  payload: z.record(z.string(), z.any()),
  timestamp: z.date(),
});

export type ActionEnvelope = z.infer<typeof ActionEnvelopeSchema>;

// Response envelope schema
export const ResponseEnvelopeSchema = z.object({
  requestId: z.string().min(1),
  success: z.boolean(),
  message: z.string().optional(),
  data: z.record(z.string(), z.any()).optional(),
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

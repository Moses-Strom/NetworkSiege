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
  difficulty: z.enum(['normal', 'hard']),
  durationMinutes: z.number().int().positive(),
  seed: z.string().min(1),
});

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
  ownerPlayerId: string;
  phase: MatchPhase;
  settings: Omit<MatchConfig, 'seed'>;
  players: LobbyPlayerSnapshot[];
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

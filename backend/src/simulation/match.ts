import type { GameplayPhase, IncidentId, MatchConfig, Role, SimulationAction, SimulationEvent, TeamNote, TerminalEntry, TerminalResult, TerminalSessionView } from '../../../shared';
import { createHash, randomUUID } from 'node:crypto';
import { EventSeveritySchema, extraTerminalLimit, teamNoteActionSchema, teamNoteLimit, terminalHistoryLimit, terminalOutputLimit, terminalSessionIdSchema } from '../../../shared';
import { z } from 'zod';
import { enterpriseScenarioDate } from './advisories';
import { competition10Snapshot, Competition10State, trackServiceTransitions, validCompetition10Evidence } from './competition10';
import { Account, CommandError, FileEditor, inGroup, operator, root } from './filesystem';
import { Transport } from './firewall';
import { commerceIncidents, enterpriseIncidents, incidentCatalog, IncidentState, portalAccessObjective } from './incidents';
import { shopApp, shopAttemptAt, shopDatabase, shopDrillSchema, shopHost, shopInventory, shopServices } from './commerce';
import { Detection, RuleId, ruleIds } from './detection';
import { collector, dns, enterpriseAdmin, enterpriseEmployee, external, forwardingConfig, Host, internalApp, isFictionalAddress, portal, ProbeProtocol, VirtualNetwork, workstation } from './network';
import { KernelInventory, kernelAdvisory } from './kernel';
import { handoverText, seedIdentityReview, serviceAccessAllowed } from './identityReview';
import { emptyObservations, guidanceFor, GuidanceStep, PlayerObservations, playerObservationSchema, trafficGuidance } from './observations';
import { objectiveSnapshot, StagedObjectives } from './objectives';
import { Availability, CompetitionScoring, enterpriseMaintenance } from './scoring';
import { accessRouteIds, AccessRules, dependenciesAvailable, integratedAccess, legacyAccess, portalAccessSnapshot,
  PortalCapability, portalCapabilitySchema, portalHost, portalRoute, publicationPath, readableText, routeAvailable,
  routeRemediated, seedAccess } from './portalAccess';
import { checkedMap, checkKeys, playerId, portNumber, timestamp, virtualPath } from './snapshotValidation';
import { managedCredentialSchema } from './ssh';
import { interpret, TerminalContext } from './terminal';
import { operationsSnapshot, TeamOperations } from './teamOperations';
import { formatTraffic, shopCorrelation, TrafficContext, TrafficLedger, trafficSnapshot } from './traffic';

export const responseWindowMs = 20_000;
export const debriefEventLimit = 200;
type JournalEntry = SimulationEvent & { collected: boolean; private?: true };
type GameplayAction = Exclude<SimulationAction, { kind: 'note' | 'team-operation' }>;
type OpenEditor = { id: string; file: FileEditor; elevated: boolean; shell?: RemoteShell; expiresAt: number };
const editorLifetime = 15 * 60_000;
const managedEditorFiles = new Set(['/etc/passwd', '/etc/group', '/etc/shadow', '/etc/portal.conf', '/etc/sudoers',
  '/var/log/auth.log', '/var/log/syslog', '/etc/resolv.conf', '/etc/hostname', '/etc/catalog-db.conf',
  '/etc/stock.conf', '/etc/order-api.conf', '/etc/order-notify.conf']);
const managedSessionLifetime = 15 * 60_000;
const managedSessionSchema = z.object({
  credential: managedCredentialSchema, createdAt: timestamp,
}).strict();
const handoverConnectionSchema = z.object({ port: portNumber, address: z.string().max(15) }).strict();
type RemoteShell = { base: Host; host: Host; user: Account; cwd: string; role: Role; port: number; address?: string;
  capability?: PortalCapability; managed?: z.infer<typeof managedSessionSchema>;
  handoverObservedAt?: number; handoverConnection?: z.infer<typeof handoverConnectionSchema>; workflowCheck?: string };
type PortalState = z.infer<typeof portalAccessSnapshot>;
const cronIntervalMs = 5 * 60_000;
const defenseStabilizationMs = 3_000;
const accessRoutes = [
  { user: 'support', card: 'support-card' },
  { user: 'release', card: 'release-card' }
];
const incidentId = z.enum(['web-disruption', 'account-activity', 'config-drift']);
const outcome = z.enum(['available', 'pending', 'completed', 'contained', 'expired', 'exhausted']);
const keyed = <T extends z.ZodTypeAny>(key: z.ZodType<string>, value: T) => z.array(z.tuple([key, value]));
const deviceId = z.string().min(1).max(32);
const contextId = z.union([deviceId, terminalSessionIdSchema]);
const storedTerminalEntry = z.object({
  command: z.string().min(1).max(512),
  result: z.object({
    prompt: z.string().max(1024), cwd: virtualPath, output: z.string().max(terminalOutputLimit),
    exitCode: z.number().int().nonnegative(), clear: z.literal(true).optional(),
  }).strict(),
}).strict();
const truncationMarker = '\n[Output truncated]';
const storedNote = teamNoteActionSchema.omit({ kind: true }).extend({
  authorId: playerId, authorName: z.string().trim().min(1).max(64), at: timestamp,
});
const noteList = z.array(storedNote).max(teamNoteLimit);
const snapshotSchema = z.object({
  version: z.union([z.literal(1), z.literal(2)]),
  startedAt: timestamp, preparationEndsAt: timestamp, endsAt: timestamp, now: timestamp,
  phase: z.enum(['preparation', 'attack', 'ended']),
  nextEventId: z.number().int().positive().safe(), nextCronAt: timestamp,
  network: z.unknown(), availability: z.unknown(), commerce: z.unknown().optional(), detection: z.unknown().optional(),
  competition: z.unknown().optional(),
  traffic: trafficSnapshot.optional(),
  portalAccess: portalAccessSnapshot.optional(),
  stagedObjectives: objectiveSnapshot.optional(),
  competition10: competition10Snapshot.optional(),
  teamNotes: z.object({ blue: noteList, red: noteList }).strict().optional(),
  teamOperations: operationsSnapshot.optional(),
  incidents: keyed(incidentId, z.object({ outcome, recovered: z.boolean(), resolvesAt: timestamp.optional() }).strict()),
  events: z.array(z.object({
    id: z.number().int().positive().safe(), at: timestamp, deviceId: deviceId.nullable(),
    unit: z.string(), kind: z.enum(['phase', 'service', 'incident', 'defense', 'objective']),
    severity: EventSeveritySchema, message: z.string(), collected: z.boolean(), private: z.literal(true).optional(),
    team: z.enum(['red', 'blue']).optional(),
  }).strict()).min(1).max(debriefEventLimit),
  directories: keyed(playerId, keyed(contextId, virtualPath)),
  discovered: keyed(playerId, z.array(deviceId)),
  playerObservations: keyed(playerId, playerObservationSchema).optional(),
  blueRecovery: z.enum(['pending', 'verified']).optional(),
  shells: keyed(playerId, keyed(contextId, z.object({
    host: deviceId, user: z.string(), cwd: virtualPath, role: z.enum(['red', 'blue']), port: portNumber,
    address: z.string().max(15).optional(), capability: portalCapabilitySchema.optional(),
    managed: managedSessionSchema.optional(),
    handoverObservedAt: timestamp.optional(), handoverConnection: handoverConnectionSchema.optional(),
    workflowCheck: z.string().max(64).optional(),
  }).strict())),
  terminalSessions: keyed(playerId, keyed(terminalSessionIdSchema, deviceId).max(extraTerminalLimit)).optional(),
  terminalHistory: keyed(playerId, keyed(contextId, z.array(storedTerminalEntry).min(1).max(terminalHistoryLimit))).optional(),
  attemptedAccessRoutes: z.array(z.enum(['support-card', 'release-card'])).max(2),
  accessExhaustionAt: timestamp.optional(),
  assignedObjective: incidentId.optional(), objectiveNotice: z.string().optional(),
  redStoppedUnits: z.array(z.string()),
}).strict();

export class SimulationMatch {
  readonly network: VirtualNetwork;
  readonly availability = new Availability();
  readonly competition?: CompetitionScoring;
  readonly incidents: IncidentState[];
  readonly stagedObjectives?: StagedObjectives;
  readonly competition10?: Competition10State;
  private readonly detection?: Detection;
  private readonly portalState?: Omit<PortalState, 'reports'>;
  private readonly accessRules?: AccessRules;
  private readonly portalReports = new Map<string, Map<string, PortalState['reports'][number][1]>>();
  readonly events: JournalEntry[] = [];
  readonly preparationEndsAt: number;
  readonly endsAt: number;
  phase: GameplayPhase = 'preparation';
  now: number;
  private nextEventId = 1;
  private nextCronAt: number;
  private readonly directories = new Map<string, Map<string, string>>();
  private readonly discovered = new Map<string, Set<string>>();
  private readonly observations = new Map<string, PlayerObservations>();
  private blueRecovery?: 'pending' | 'verified';
  private readonly shells = new Map<string, Map<string, RemoteShell>>();
  private readonly terminalSessions = new Map<string, Map<string, string>>();
  private readonly terminalHistory = new Map<string, Map<string, TerminalEntry[]>>();
  private readonly editors = new Map<string, Map<string, OpenEditor>>();
  private readonly attemptedAccessRoutes = new Set<string>();
  private readonly notes: Record<'red' | 'blue', TeamNote[]> = { red: [], blue: [] };
  readonly operations = new TeamOperations();
  private actingTeam?: 'blue' | 'red';
  private readonly backgroundTraffic?: { interval: number; offset: number; variety: number };
  private accessExhaustionAt?: number;
  assignedObjective?: IncidentId;
  objectiveNotice?: string;

  constructor(readonly startedAt: number, durationMinutes: number, readonly difficulty: MatchConfig['difficulty'],
    readonly operational = false, seed = '', preparationSeconds?: number, competitive = false, dualHomed = false,
    editableRouting = false, kernelMaintenance = false, enterprise = false, commerce = false, readonly statefulPortal = false,
    readonly integratedAccessRules = false, readonly trafficEnabled = false, readonly managedSsh = false,
    readonly identityRules = false, objectiveRules?: MatchConfig['objectiveRules']) {
    this.now = startedAt;
    this.nextCronAt = (Math.floor(startedAt / cronIntervalMs) + 1) * cronIntervalMs;
    // A quarter of the configured match, with a one-minute preparation cap.
    const duration = durationMinutes * 60_000;
    this.preparationEndsAt = startedAt + (preparationSeconds === undefined ? Math.min(60_000, duration / 4) : preparationSeconds * 1000);
    this.endsAt = startedAt + duration;
    if (competitive && operational) this.competition = new CompetitionScoring(this.preparationEndsAt, this.endsAt);
    this.network = new VirtualNetwork(startedAt, operational, seed, difficulty, enterprise, commerce, statefulPortal,
      integratedAccessRules, managedSsh);
    this.accessRules = integratedAccessRules ? integratedAccess(enterprise ? 'enterprise' : commerce ? 'shop' : 'portal') :
      statefulPortal ? legacyAccess : undefined;
    const detectionRules: RuleId[] = [];
    if (commerce) detectionRules.push('customer-failure', 'service-outages');
    if (this.accessRules) detectionRules.push('restricted-session');
    if (trafficEnabled) detectionRules.push('traffic-failure');
    if (detectionRules.length) this.detection = new Detection(detectionRules);
    if (this.accessRules) {
      this.portalState = { version: this.accessRules.version, metrics: { impactMs: 0 }, routes: { 'support-card': {}, 'release-card': {} } };
      seedAccess(this.network, this.accessRules, startedAt, this.network.accessReleaseName);
      if (identityRules) {
        seedIdentityReview(this.network, startedAt, this.accessRules.review.text);
        this.portalState.metrics.identity = { observations: 0, attempts: 0, denials: 0, sessions: 0, closures: 0,
          reviews: 0, trustChanges: 0, groupChanges: 0, serviceDenials: 0, serviceRecoveries: 0 };
      }
      for (const route of accessRouteIds) {
        if (routeRemediated(this.network, this.accessRules, route)) this.portalState.routes[route].remediatedAt = startedAt;
      }
    }
    this.incidents = (this.accessRules ? [{ ...portalAccessObjective, title: this.accessRules.review.title,
      description: this.accessRules.review.description }] : commerce ? commerceIncidents : enterprise ? enterpriseIncidents : incidentCatalog)
      .map((definition) => ({ definition, outcome: 'available', recovered: false }));
    if (dualHomed) this.network.enableDualHomedCollector();
    if (editableRouting) this.network.enableRouting();
    if (objectiveRules === 2) this.competition10 = { routesUsed: [], helpUses: { red: 0, blue: 0 }, outages: [] };
    if (objectiveRules) this.stagedObjectives = new StagedObjectives(this.network, seed, difficulty, !!this.competition10);
    if (editableRouting && competitive && (dualHomed || kernelMaintenance || this.network.routedScenario || statefulPortal || integratedAccessRules)) {
      this.network.enablePackages(kernelMaintenance);
    }
    if (trafficEnabled) {
      const profile = difficulty === 'beginner' ? [30_000, 2] : difficulty === 'intermediate' ? [20_000, 3] : [12_000, 4];
      this.backgroundTraffic = { interval: profile[0], variety: profile[1], offset: createHash('sha256').update(seed).digest()[0] };
      this.network.traffic = new TrafficLedger();
      this.network.onCollectedTraffic = ({ observation, sensor, changed, recovered }) => {
        if (changed && observation.status !== 'completed' && this.detection?.isEnabled('traffic-failure')) {
          this.record(sensor, 'traffic-sensor', 'service', 'warning', formatTraffic(observation));
        } else if (recovered) {
          this.record(sensor, 'traffic-recovery', 'service', 'info', formatTraffic(observation));
        }
      };
    }
    if (this.accessRules || (operational && !this.network.routedScenario)) this.assignedObjective = 'account-activity';
    this.record(null, 'match', 'phase', 'info', 'Preparation started');
    for (const host of this.network.hosts.values()) {
      this.record(host.id, 'systemd', 'service', 'info', 'Virtual system started and initial units loaded');
    }
  }

  get usesAccessRules() { return !!this.accessRules; }

  snapshot(): unknown {
    const teamOperations = this.operations.snapshot();
    return {
      version: this.competition ? 2 : 1, startedAt: this.startedAt, preparationEndsAt: this.preparationEndsAt,
      endsAt: this.endsAt, now: this.now, phase: this.phase,
      nextEventId: this.nextEventId, nextCronAt: this.nextCronAt,
      network: this.network.snapshot(), availability: this.availability.snapshot(),
      ...(this.network.commerce && { commerce: this.network.commerce.snapshot() }),
      ...(this.detection && { detection: this.detection.snapshot() }),
      ...(this.network.traffic && { traffic: this.network.traffic.snapshot() }),
      ...(this.stagedObjectives && { stagedObjectives: this.stagedObjectives.snapshot() }),
      ...(this.competition10 && { competition10: this.competition10 }),
      ...(this.competition && { competition: this.competition.snapshot() }),
      ...(this.portalState && { portalAccess: { ...this.portalState, reports: [...this.portalReports].flatMap(([id, reports]) =>
        [...reports.values()].map((report) => [id, report])) } }),
      ...((this.notes.blue.length || this.notes.red.length) > 0 && { teamNotes: this.notes }),
      ...(teamOperations && { teamOperations }),
      incidents: this.incidents.map(({ definition, ...state }) => [definition.id, state]),
      events: this.events,
      directories: [...this.directories].map(([id, tabs]) => [id, [...tabs]]),
      discovered: [...this.discovered].map(([id, hosts]) => [id, [...hosts]]),
      ...(this.observations.size > 0 && { playerObservations: [...this.observations] }),
      ...(this.blueRecovery && { blueRecovery: this.blueRecovery }),
      shells: [...this.shells].map(([id, tabs]) => [id, [...tabs].map(([base, shell]) => [
        base, { host: shell.host.id, user: shell.user.name, cwd: shell.cwd, role: shell.role, port: shell.port,
          address: shell.address, capability: shell.capability, managed: shell.managed,
          handoverObservedAt: shell.handoverObservedAt, handoverConnection: shell.handoverConnection, workflowCheck: shell.workflowCheck },
      ])]),
      ...(this.terminalSessions.size > 0 && { terminalSessions: [...this.terminalSessions].map(([id, tabs]) => [id, [...tabs]]) }),
      ...(this.terminalHistory.size > 0 && { terminalHistory: [...this.terminalHistory].map(([id, tabs]) => [id, [...tabs]]) }),
      attemptedAccessRoutes: [...this.attemptedAccessRoutes],
      accessExhaustionAt: this.accessExhaustionAt,
      assignedObjective: this.assignedObjective, objectiveNotice: this.objectiveNotice,
      redStoppedUnits: [...this.redStoppedUnits],
    };
  }

  static restore(value: unknown, config: MatchConfig, players: ReadonlyMap<string, { role: Role | null }>) {
    const state = snapshotSchema.parse(value);
    const match = new SimulationMatch(state.startedAt, config.durationMinutes, config.difficulty,
      config.ruleset !== 'classic', config.seed, config.preparationSeconds, state.version === 2,
      false, false, false, config.scenario === 'corporate-enterprise', config.scenario === 'e-commerce',
      config.scenario === 'portal-access-v1', config.accessRules === 2, config.trafficRules === 1, config.sshTrustRules === 1,
      config.identityRules === 1, config.objectiveRules);
    if ((state.competition !== undefined) !== !!match.competition ||
        (state.version === 2 && !match.competition) || ((state.teamNotes || state.teamOperations) && !match.competition)) {
      throw new Error('Invalid competition scoring version');
    }
    const expectedPhase = state.now < match.preparationEndsAt ? 'preparation' :
      state.now < match.endsAt ? 'attack' : 'ended';
    if (state.now < state.startedAt || state.now > state.endsAt || state.phase !== expectedPhase ||
        state.preparationEndsAt !== match.preparationEndsAt || state.endsAt !== match.endsAt ||
        (match.operational && state.nextCronAt !== (Math.floor(state.now / cronIntervalMs) + 1) * cronIntervalMs)) {
      throw new Error('Invalid simulation clock or phase');
    }
    match.now = state.now;
    match.phase = state.phase;
    match.nextCronAt = state.nextCronAt;
    match.nextEventId = state.nextEventId;
    match.network.restore(state.network, state.now);
    if (!!match.network.traffic !== !!state.traffic) throw new Error('Invalid traffic rules version');
    if (state.traffic) match.network.traffic!.restore(state.traffic, match.network.hosts, state.startedAt, state.now);
    if (match.usesAccessRules && (!match.competition || !match.network.editableRouting)) {
      throw new Error('Stateful portal requires competition and editable routing');
    }
    if (!!match.network.commerce !== (state.commerce !== undefined) ||
        !!match.detection !== (state.detection !== undefined) || (match.network.commerce && !match.competition)) {
      throw new Error('Invalid commerce snapshot');
    }
    match.network.commerce?.restore(state.commerce, match.preparationEndsAt, match.endsAt, state.now);
    match.detection?.restore(state.detection, state.now, state.nextEventId - 1, match.network.hosts);
    if ((match.network.inventory('web-01') && !match.competition) ||
        match.network.kernels.has('web-01') !== (config.maintenanceProfile === 'kernel')) {
      throw new Error('Invalid maintenance profile or scoring version');
    }
    match.availability.restore(state.availability, match.network, Math.max(0, state.now - match.preparationEndsAt));
    const credits = match.network.enterprise ? Object.entries(enterpriseMaintenance).flatMap(([id, { award }]) =>
      match.network.inventory(id)?.credited ? [award] : []) : [];
    match.competition?.restore(state.competition, match.availability.status(match.network), state.now, match.eventVersion,
      !match.network.enterprise && match.network.inventory('web-01')?.credited, match.network.kernels.get('web-01')?.credited, credits);
    if (state.teamNotes) {
      for (const team of ['red', 'blue'] as const) {
        const notes = state.teamNotes[team];
        if (new Set(notes.map(({ authorId, requestId }) => authorId + '/' + requestId)).size !== notes.length ||
            notes.some((note, index) => note.at < (notes[index - 1]?.at ?? state.startedAt) ||
              note.at >= state.endsAt || note.at > state.now || (note.deviceId && !match.network.hosts.has(note.deviceId)) ||
              (players.has(note.authorId) && players.get(note.authorId)?.role !== team))) {
          throw new Error('Invalid team notes');
        }
        match.notes[team].push(...notes);
      }
    }
    if (state.teamOperations) match.operations.restore(state.teamOperations, match, players);
    const incidents = checkedMap(state.incidents);
    checkKeys(incidents, new Map(match.incidents.map(({ definition }) => [definition.id, definition])));
    for (const incident of match.incidents) Object.assign(incident, incidents.get(incident.definition.id));
    if (state.events.some((event, index) =>
      event.id !== state.nextEventId - state.events.length + index ||
      event.at < state.startedAt || event.at > state.now || event.at < (state.events[index - 1]?.at ?? state.startedAt) ||
      (event.deviceId !== null && !match.network.hosts.has(event.deviceId)))) {
      throw new Error('Invalid simulation event history');
    }
    match.events.splice(0, match.events.length, ...state.events);
    for (const [id, devices] of checkedMap(state.discovered)) {
      if (!players.has(id)) throw new Error('Invalid discovery owner');
      for (const device of devices) {
        match.network.getHost(device);
        if (match.network.routedScenario && players.get(id)?.role === 'red' && !match.network.publicExerciseHost(device) &&
            device !== match.network.identityReview?.target) {
          throw new Error('Invalid virtual host discovery');
        }
      }
      match.discovered.set(id, new Set(devices));
    }
    for (const [id, tabs] of checkedMap(state.terminalSessions ?? [])) {
      const role = players.get(id)?.role ?? null;
      if (!match.operational || !tabs.length) throw new Error('Invalid terminal sessions');
      for (const [, base] of tabs) match.authorizedConsole(role, id, base);
      match.terminalSessions.set(id, checkedMap(tabs));
    }
    for (const [id, tabs] of checkedMap(state.directories)) {
      if (!players.has(id)) throw new Error('Invalid directory owner');
      for (const [context] of tabs) match.network.getHost(match.baseDeviceId(id, context));
      match.directories.set(id, checkedMap(tabs));
    }
    for (const [id, tabs] of checkedMap(state.terminalHistory ?? [])) {
      const role = players.get(id)?.role ?? null;
      if (!match.operational || !tabs.length) throw new Error('Invalid terminal history');
      for (const [context] of tabs) match.authorizedConsole(role, id, match.baseDeviceId(id, context));
      match.terminalHistory.set(id, checkedMap(tabs));
    }
    for (const [id, observations] of checkedMap(state.playerObservations ?? [])) {
      const role = players.get(id)?.role;
      if (!match.operational || (role !== 'blue' && role !== 'red')) throw new Error('Invalid observation owner');
      const validDevice = (device: string) => match.network.hosts.has(device) && match.knows(id, role, device);
      const validAt = (at: number) => at >= state.startedAt && at <= state.now;
      const validAddress = (device: string, address?: string) => address === undefined || (match.network.editableRouting
        ? isFictionalAddress(address) : match.network.getHost(device).interfaces.some((iface) => iface.address === address));
      if (new Set(observations.steps).size !== observations.steps.length ||
          new Set(observations.exposures.map(({ deviceId }) => deviceId)).size !== observations.exposures.length ||
          new Set(observations.probes.map(probeKey)).size !== observations.probes.length ||
          (observations.traffic !== undefined && (role !== 'red' || !match.trafficEnabled ||
            observations.traffic.some(({ at }) => !validAt(at)))) ||
          observations.exposures.some(({ from, deviceId, at, targetAddress }) =>
            !validDevice(from) || !validDevice(deviceId) || !validAt(at) || !validAddress(deviceId, targetAddress)) ||
          observations.probes.some(({ from, to, at, sourceAddress, targetAddress }) =>
            !validDevice(from) || !validDevice(to) || from === to || !validAt(at) ||
            !validAddress(from, sourceAddress) || !validAddress(to, targetAddress))) {
        throw new Error('Invalid player observations');
      }
      if (observations.traffic) observations.traffic = observations.traffic.slice(-match.network.traffic!.limits.evidence);
      match.observations.set(id, observations);
    }
    if (state.blueRecovery && !match.guided) throw new Error('Invalid guided recovery');
    match.blueRecovery = state.blueRecovery;
    if (state.portalAccess?.version !== match.accessRules?.version) throw new Error('Invalid access rules');
    if (state.portalAccess) match.restorePortal(state.portalAccess, players);
    for (const [id, tabs] of checkedMap(state.shells)) {
      const restored = new Map<string, RemoteShell>();
      if (!players.has(id) || (!match.operational && tabs.length)) throw new Error('Invalid virtual shell owner');
      for (const [context, shell] of checkedMap(tabs)) {
        const base = match.baseDeviceId(id, context);
        const host = match.network.getHost(shell.host);
        if (!host.ssh || players.get(id)?.role !== shell.role ||
            (shell.role === 'red' && ((!match.integratedAccessRules && (match.network.routedScenario || host.id !== portalHost)) ||
              base !== workstation || state.phase === 'preparation')) ||
            (shell.role === 'blue' && (base === workstation || !match.knows(id, 'blue', base))) ||
            (!shell.handoverConnection && !match.network.sshSessionAvailable(base, host, shell.port, shell.address))) {
          throw new Error('Invalid virtual shell context');
        }
        const user = host.ssh.account(shell.user);
        if (shell.managed && (!match.managedSsh || shell.role !== 'blue' || user.name !== operator.name || user.locked ||
            state.phase === 'ended' || !shell.address || !isFictionalAddress(shell.address) ||
            shell.managed.credential !== host.ssh.managedCredential || shell.managed.createdAt < state.startedAt ||
            shell.managed.createdAt > state.now || shell.managed.createdAt + managedSessionLifetime <= state.now)) {
          throw new Error('Invalid managed SSH session');
        }
        const restoredShell = { base: match.authorizedConsole(shell.role, id, base), host, user,
          cwd: shell.cwd, role: shell.role, port: shell.port, address: shell.address, capability: shell.capability,
          managed: shell.managed, handoverObservedAt: shell.handoverObservedAt, handoverConnection: shell.handoverConnection,
          workflowCheck: shell.workflowCheck };
        const capability = shell.capability;
        const fixture = match.network.identityReview;
        const onward = capability?.route === 'identity-review';
        if (onward !== !!shell.handoverConnection || (onward &&
            (!fixture || shell.managed || host.id !== fixture.target || user.name !== fixture.trust.user ||
              !isFictionalAddress(shell.handoverConnection!.address))) ||
            (shell.handoverObservedAt !== undefined && (!fixture || capability?.route !== 'release-card' ||
              host.id !== fixture.source || shell.handoverObservedAt < capability.createdAt ||
              shell.handoverObservedAt > state.now))) throw new Error('Invalid virtual identity handover');
        if (shell.workflowCheck !== undefined && (!capability || !shell.workflowCheck.startsWith(host.id + '/') ||
            !match.stagedObjectives?.acceptsCheck(shell.workflowCheck))) throw new Error('Invalid virtual workflow check');
        if (!!capability !== (match.usesAccessRules && shell.role === 'red') || (capability &&
            (state.phase !== 'attack' || (!onward && portalRoute(match.accessRules!, capability.route, shell.user, host.id) !== capability.route) ||
              !match.knows(id, 'red', host.id) || !shell.address || !isFictionalAddress(shell.address) ||
              capability.createdAt < match.preparationEndsAt || capability.createdAt > state.now ||
              capability.expiresAt !== capability.createdAt + match.accessRules!.lifetime ||
              (capability.verifiedAt !== undefined && (capability.verifiedAt < capability.createdAt || capability.verifiedAt > state.now)) ||
              !match.portalSessionAvailable(restoredShell)))) throw new Error('Invalid restricted session capability');
        restored.set(context, restoredShell);
      }
      match.shells.set(id, restored);
    }
    for (const route of state.attemptedAccessRoutes) match.attemptedAccessRoutes.add(route);
    for (const unit of state.redStoppedUnits) {
      match.network.service(unit);
      match.redStoppedUnits.add(unit);
    }
    match.accessExhaustionAt = state.accessExhaustionAt;
    match.assignedObjective = state.assignedObjective;
    match.objectiveNotice = state.objectiveNotice;
    if (!!match.stagedObjectives !== !!state.stagedObjectives) throw new Error('Invalid objective rules');
    if (state.stagedObjectives) match.stagedObjectives!.restore(state.stagedObjectives, match.objectiveCandidates(),
      match.preparationEndsAt, match.now, match.phase);
    if (!!state.competition10 !== !!match.competition10 ||
        (state.competition10 && (!validCompetition10Evidence(state.competition10, match.availability.status(match.network),
          match.preparationEndsAt, match.now, match.phase === 'ended') ||
          (state.competition10.continuityAt !== undefined) !==
            (state.stagedObjectives?.['session-continuity'].outcome === 'completed') ||
          (state.competition10.inspectionAt !== undefined) !==
            (state.stagedObjectives?.['workflow-verification'].outcome === 'completed')))) {
      throw new Error('Invalid Competition v10 evidence');
    }
    if (state.competition10) Object.assign(match.competition10!, state.competition10);
    if (match.usesAccessRules && match.incidents[0].outcome === 'pending' && !match.hasVerifiedPortalAccess()) {
      throw new Error('Invalid pending portal objective');
    }
    if (match.incidents.some((incident) => incident.outcome === 'pending' &&
        (incident.resolvesAt === undefined || incident.resolvesAt <= state.now || state.phase !== 'attack')) ||
        (match.nextDeadline !== undefined && match.nextDeadline <= state.now)) {
      throw new Error('Invalid pending simulation deadline');
    }
    return match;
  }

  get nextDeadline() {
    if (this.phase === 'ended') return undefined;
    const cron = this.operational ? this.nextCronAt : Infinity;
    const boot = Math.min(...[...this.network.kernels.values()].map(({ deadline }) => deadline ?? Infinity));
    const managedExpiry = this.managedSsh ? Math.min(...[...this.shells.values()].flatMap((tabs) =>
      [...tabs.values()].flatMap(({ managed }) => managed ? [managed.createdAt + managedSessionLifetime] : []))) : Infinity;
    if (this.phase === 'preparation') return Math.min(this.preparationEndsAt, cron, boot, managedExpiry, this.nextBackgroundTraffic);
    const sessionExpiry = this.usesAccessRules ? Math.min(...this.portalSessions().map(({ capability }) => capability.expiresAt)) : Infinity;
    return Math.min(this.endsAt, cron, boot, sessionExpiry, managedExpiry, this.nextShopVisit, this.nextBackgroundTraffic,
      this.accessExhaustionAt ?? Infinity, this.stagedObjectives?.deadline ?? Infinity, ...this.incidents.flatMap((incident) =>
      incident.outcome === 'pending' ? [incident.resolvesAt!] : []));
  }

  private get nextShopVisit() {
    const shop = this.network.commerce;
    if (!shop) return Infinity;
    const due = shopAttemptAt(this.preparationEndsAt, this.endsAt, shop.snapshot().attempts + 1);
    return due < this.endsAt ? due : Infinity;
  }

  private get nextBackgroundTraffic() {
    if (!this.backgroundTraffic) return Infinity;
    const { interval, offset } = this.backgroundTraffic;
    const first = this.startedAt + 2_000 + (offset % 6) * 1_000;
    const due = this.now < first ? first : first + (1 + Math.floor((this.now - first) / interval)) * interval;
    return due < this.endsAt ? due : Infinity;
  }

  private runBackgroundTraffic() {
    const { interval, offset, variety } = this.backgroundTraffic!;
    const cycle = Math.floor((this.now - this.startedAt) / interval) + offset;
    const trace = { at: this.now };
    const { enterprise, commerce } = this.network;
    if (!commerce) {
      const customer = enterprise ? enterpriseEmployee : external;
      const application = enterprise && cycle % 2 === 0 ? internalApp : portal;
      const resolverClient = enterprise ? customer : 'web-01';
      if (this.network.observeLookup(resolverClient, this.network.simulatedName(this.network.service(application).deviceId), trace)) {
        this.network.observeService(customer, application, trace);
      }
    } else if (cycle % (variety === 2 ? 2 : 1) === 0 &&
        this.network.observeLookup(external, this.network.simulatedName('web-01'), trace)) {
      this.network.observeService(external, shopServices.storefront, trace);
    }
    const admin = this.network.routedScenario ? enterpriseAdmin : 'dns-01';
    const managed = enterprise && cycle % 2 === 0 ? 'internal-01' : 'web-01';
    if (cycle % variety !== 0 || !commerce) this.network.observeService(admin, managed + '/sshd', trace);
    if (commerce && variety > 2) this.network.observeLookup(admin, this.network.simulatedName(shopApp), trace);
    const forwarders = [...this.network.hosts.keys()].filter((id) => id !== workstation && id !== 'soc-01');
    for (let index = 0; index < Math.min(variety - 1, forwarders.length); index++) {
      this.network.observeForwarding(forwarders[(cycle + index) % forwarders.length], this.now);
    }
  }

  get timelineTruncated() {
    return this.nextEventId > this.events.length + 1;
  }

  get eventVersion() {
    return this.nextEventId - 1;
  }

  advance(observedAt: number): boolean {
    const target = Math.max(this.now, Math.min(observedAt, this.endsAt));
    let changed = false;
    let deadline = this.nextDeadline;
    while (deadline !== undefined && deadline <= target) {
      const trafficDue = deadline === this.nextBackgroundTraffic;
      this.measure(deadline);
      changed = true;
      for (const [id, kernel] of this.network.kernels) {
        if (kernel.deadline === deadline) this.finishReboot(this.network.getHost(id), kernel);
      }
      if (this.phase === 'attack' && deadline === this.nextShopVisit) this.runShopVisit();
      if (trafficDue) this.runBackgroundTraffic();
      if (this.operational && deadline === this.nextCronAt) {
        this.nextCronAt += cronIntervalMs;
        if (deadline !== this.endsAt) this.runScheduledReport();
      }
      if (this.managedSsh && this.phase === 'preparation') this.closeUnreachableShells();
      if (this.phase === 'preparation' && deadline === this.preparationEndsAt) {
        this.phase = 'attack';
        this.record(null, 'match', 'phase', 'info', 'Attack phase started');
        if (this.competition10) trackServiceTransitions(this.competition10, this.availability.status(this.network), this.now);
        this.creditVerifiedPatch();
        this.creditVerifiedKernel();
        if (this.integratedAccessRules) this.reviewAccess();
      } else {
        if (this.usesAccessRules) {
          this.closeUnreachableShells();
          this.updatePortalObjective();
        }
        this.updateStagedObjectives(deadline === this.endsAt);
        if (deadline === this.accessExhaustionAt) this.finishAccessReview(deadline);
        for (const incident of this.incidents) {
          if (incident.outcome === 'pending' && incident.resolvesAt! <= deadline) {
            incident.outcome = 'completed';
            if (this.portalState) this.portalState.metrics.completedAt = this.now;
            const event = this.recordObjective(incident, 'Objective completed after the response window', 'red');
            this.competition?.award(incident.definition.id, 'objective', event);
          }
        }
        if (deadline === this.endsAt) {
          if (this.competition10) {
            this.updateCompetition10Prevention();
            this.competition10.activeAccessAtDeadline = this.portalSessions().length > 0;
          }
          for (const incident of this.incidents) {
            if (incident.outcome === 'pending') {
              incident.outcome = 'expired';
              this.recordObjective(incident, 'Match ended before the response window elapsed');
            }
          }
          if (this.network.commerce) this.record('employee-01', 'shop-probe', 'service', 'info',
            this.network.commerce.orderSummary().replace(/\n/g, ' · '));
          if (this.integratedAccessRules) this.portalState!.metrics.routesHardened = accessRouteIds.filter((route) =>
            routeRemediated(this.network, this.accessRules!, route)).length;
          if (this.integratedAccessRules && this.portalState?.defenseVerifiedAt !== undefined &&
              this.incidents[0].outcome !== 'completed' && this.portalDefenseVerified()) this.creditAccessPrevention();
          if (this.usesAccessRules) {
            for (const [id, tabs] of this.shells) {
              for (const [tab, shell] of tabs) if (shell.capability || shell.managed) this.logout(id, tab, 'match ended');
            }
          }
          this.phase = 'ended';
          this.record(null, 'match', 'phase', 'info', 'Match ended');
        }
      }
      deadline = this.nextDeadline;
    }
    this.measure(target);
    return changed;
  }

  private measure(time: number) {
    if (this.phase === 'attack') {
      if (this.portalState && this.hasVerifiedPortalAccess()) this.portalState.metrics.impactMs += time - this.now;
      if (this.competition) this.competition.advance(this.network, this.availability, this.now, time);
      else this.availability.advance(this.network, time - this.now);
    }
    this.now = time;
  }

  private runScheduledReport() {
    if (this.network.routedScenario) return;
    const host = this.network.getHost('web-01');
    if (!this.network.available(host.id, 'web-01/cron')) return;
    try {
      const user = host.ssh!.account('release');
      const schedule = host.fs.read('/', '/etc/crontab', user);
      if (!schedule.split('\n').includes('*/5 * * * * release /opt/portal/report')) return;
      host.fs.executable('/opt/portal/report', user);
      const available = this.network.available(host.id, 'web-01/nginx');
      this.record(host.id, 'cron', 'service', 'info', `Portal report completed for release: ${available ? 'available' : 'unavailable'}`);
    } catch (error) {
      if (!(error instanceof CommandError)) throw error;
      this.record(host.id, 'cron', 'service', 'warning', 'Portal report could not run');
    }
  }

  private runShopVisit() {
    const shop = this.network.commerce!;
    const changed = shop.run(this.network, this.now);
    const { attempts, lastResult: result } = shop.snapshot();
    if (changed && this.integratedAccessRules) {
      const { path, text } = this.accessRules!.review;
      try {
        this.network.getHost(portalHost).fs.write('/', path, text + '\n' + this.network.commerce!.orderSummary(), root, this.now);
      } catch (error) {
        if (!(error instanceof CommandError)) throw error;
      }
    }
    const messages = {
      'checkout-unavailable': 'Synthetic customer could not complete checkout',
      'notification-unavailable': 'Synthetic order committed; notification delivery failed',
      delivered: 'Synthetic order committed and notification delivered',
    };
    if (result && (changed || this.trafficEnabled)) {
      const reference = this.trafficEnabled ? ` · ${shopCorrelation(attempts)}` : '';
      this.record('employee-01', changed ? 'shop-probe' : 'shop-transaction', 'service',
        result === 'delivered' ? 'info' : 'warning', messages[result] + reference);
    }
  }

  cwd(playerId: string, deviceId: string) {
    return this.shells.get(playerId)?.get(deviceId)?.cwd ?? this.directories.get(playerId)?.get(deviceId) ?? operator.home;
  }

  knows(playerId: string, role: Role, id: string) {
    if (role === 'red' && id === workstation) return true;
    if (this.network.routedScenario && role === 'blue') return id !== workstation && this.network.hosts.has(id);
    if (role === 'blue' && ['web-01', 'soc-01'].includes(id)) return true;
    return this.discovered.get(playerId)?.has(id) ?? false;
  }

  console(playerId: string, deviceId: string) {
    const shell = this.shells.get(playerId)?.get(deviceId);
    return { user: shell?.user.name ?? operator.name, cwd: this.cwd(playerId, deviceId),
      ...(shell && { host: shell.host.id }) };
  }

  terminalViews(playerId: string, devices: string[]): TerminalSessionView[] {
    const tabs = [
      ...devices.map((id) => [id, id] as const),
      ...(this.terminalSessions.get(playerId) ?? []),
    ];
    return tabs.map(([id, deviceId]) => ({
      id, deviceId, ...this.console(playerId, id), entries: this.terminalHistory.get(playerId)?.get(id) ?? [],
    }));
  }

  private baseDeviceId(playerId: string, context: string) {
    return this.terminalSessions.get(playerId)?.get(context) ?? context;
  }

  private authorizedConsole(role: Role | null, playerId: string, deviceId: string) {
    if (this.operational) {
      if ((role !== 'blue' && role !== 'red') || (role === 'red' && deviceId !== workstation) ||
          (role === 'blue' && (deviceId === workstation || !this.knows(playerId, role, deviceId)))) {
        throw new CommandError('Virtual console access denied');
      }
    } else if (role !== 'blue') throw new CommandError('Virtual terminals are reserved for the blue team');
    return this.network.getHost(deviceId);
  }

  private changeTerminal(role: Role | null, playerId: string,
    action: Extract<GameplayAction, { kind: 'terminal-open' | 'terminal-close' }>) {
    if (!this.operational) throw new CommandError('Additional terminal sessions are unavailable');
    const { sessionId } = action;
    const tabs = this.terminalSessions.get(playerId) ?? new Map<string, string>();
    if (action.kind === 'terminal-open') {
      this.authorizedConsole(role, playerId, action.deviceId);
      if (tabs.get(sessionId) === action.deviceId) return;
      if (tabs.has(sessionId)) throw new CommandError('Terminal session is already open on another console');
      if (tabs.size >= extraTerminalLimit) throw new CommandError('Close a terminal tab before opening another');
      tabs.set(sessionId, action.deviceId);
      this.terminalSessions.set(playerId, tabs);
      return;
    }
    const deviceId = tabs.get(sessionId);
    if (!deviceId) throw new CommandError('Terminal session is unavailable');
    this.authorizedConsole(role, playerId, deviceId);
    if (this.shells.get(playerId)?.has(sessionId)) {
      this.logout(playerId, sessionId);
      this.updateOperationalObjectives();
      this.reviewAccess();
    }
    tabs.delete(sessionId);
    this.editors.get(playerId)?.delete(sessionId);
    if (!tabs.size) this.terminalSessions.delete(playerId);
    this.directories.get(playerId)?.delete(sessionId);
    const history = this.terminalHistory.get(playerId);
    history?.delete(sessionId);
    if (!history?.size) this.terminalHistory.delete(playerId);
  }

  private rememberCommand(playerId: string, context: string, command: string, result: TerminalResult) {
    let history = this.terminalHistory.get(playerId);
    if (!history) this.terminalHistory.set(playerId, history = new Map());
    let entries = history.get(context);
    if (!entries) history.set(context, entries = []);
    const output = result.output.length <= terminalOutputLimit ? result.output
      : result.output.slice(0, terminalOutputLimit - truncationMarker.length) + truncationMarker;
    const { editor: _editor, ...transcript } = result;
    entries.push({ command, result: { ...transcript, output } });
    if (entries.length > terminalHistoryLimit) entries.shift();
  }

  get guided() {
    return this.operational && (this.difficulty === 'beginner' || this.difficulty === 'intermediate');
  }

  get guidanceRecoveryVerified() { return this.blueRecovery === 'verified'; }

  detectionAlerts() { return this.detection?.views(); }
  monitoredTraffic() { return this.network.traffic?.monitoring(); }
  trafficMetrics() { return this.network.traffic?.metrics(); }

  playerObservations(playerId: string): Readonly<PlayerObservations> | undefined {
    return this.observations.get(playerId);
  }

  private observationsFor(playerId: string) {
    let observations = this.observations.get(playerId);
    if (!observations) this.observations.set(playerId, observations = emptyObservations());
    return observations;
  }

  private completeStep(playerId: string, step: GuidanceStep) {
    if (!this.guided) return;
    const { steps } = this.observationsFor(playerId);
    if (!steps.includes(step)) steps.push(step);
  }

  forgetPlayer(playerId: string) {
    this.directories.delete(playerId);
    this.discovered.delete(playerId);
    this.observations.delete(playerId);
    if (this.usesAccessRules && this.phase !== 'ended') {
      for (const [tab, shell] of this.shells.get(playerId) ?? []) {
        if (shell.capability) this.logout(playerId, tab, 'player left');
      }
    }
    this.shells.delete(playerId);
    this.portalReports.delete(playerId);
    this.terminalSessions.delete(playerId);
    this.terminalHistory.delete(playerId);
    this.editors.delete(playerId);
    if (this.operational && this.phase !== 'ended') this.updateOperationalObjectives();
  }

  getNotes(role: 'red' | 'blue') {
    return this.notes[role].map((note) => ({ ...note }));
  }

  addNote(author: { id: string; name: string; role: Role | null }, action: Extract<SimulationAction, { kind: 'note' }>) {
    const { id, name, role } = author;
    if (!this.competition || (role !== 'red' && role !== 'blue')) throw new CommandError('Team notes are unavailable');
    if (this.phase === 'ended') throw new CommandError('The match has ended');
    const { requestId, text, deviceId } = action;
    const notes = this.notes[role];
    const same = notes.find((note) => note.authorId === id && note.requestId === requestId);
    if (same) {
      if (same.text !== text || same.deviceId !== deviceId) throw new CommandError('This note request was already used');
      return false;
    }
    if (notes.length >= teamNoteLimit) throw new CommandError('This team has reached the match note limit');
    if (deviceId && !this.knows(id, role, deviceId)) throw new CommandError('Choose a device known to your player');
    notes.push({ requestId, text, deviceId, authorId: id, authorName: name, at: this.now });
    return true;
  }

  act(role: Role | null, playerId: string, action: GameplayAction): TerminalResult | undefined {
    this.actingTeam = role === 'red' || role === 'blue' ? role : undefined;
    try {
      return this.performAction(role, playerId, action);
    } finally {
      this.actingTeam = undefined;
    }
  }

  private performAction(role: Role | null, playerId: string, action: GameplayAction): TerminalResult | undefined {
    if (this.phase === 'ended') throw new CommandError('The match has ended');
    if (action.kind === 'terminal-open' || action.kind === 'terminal-close') {
      this.changeTerminal(role, playerId, action);
      return;
    }
    if (action.kind === 'incident') {
      if (this.operational) throw new CommandError('Operational objectives require a virtual terminal');
      if (role !== 'red') throw new CommandError('Exercise events are reserved for the red team');
      if (this.phase !== 'attack') throw new CommandError('Exercise events open in Attack');
      this.applyIncident(action.incidentId);
      return;
    }
    const base = this.authorizedConsole(role, playerId, action.deviceId);
    const session = action.sessionId ?? base.id;
    if (action.sessionId && this.terminalSessions.get(playerId)?.get(session) !== base.id) {
      throw new CommandError('Terminal session is unavailable');
    }
    const shell = this.shells.get(playerId)?.get(session);
    const host = shell?.host ?? base;
    if (!host.online) throw new CommandError('Virtual device is offline');
    if (action.editorSave && action.command !== 'nano') throw new CommandError('Expected a virtual nano save');
    const journalEvidence = new Set<string>();
    let readReview = false;
    const identity = this.network.identityReview;
    const remoteCapture = role === 'red' && shell?.capability?.route === 'identity-review' && identity &&
      host.id === identity.target && shell.user.name === identity.trust.user &&
      inGroup(host.ssh!.account(shell.user.name), identity.group) && this.portalSessionAvailable(shell);
    const handoverSource = role === 'red' && identity && shell?.host.id === identity.source && shell.capability?.route === 'release-card';
    const beforeAuthorization = identity?.services.map(({ unit }) => serviceAccessAllowed(this.network, unit));
    const context: TerminalContext = {
      cwd: this.cwd(playerId, session), host, network: this.network, now: this.now, user: shell?.user,
      ...(this.operational && {
        editorSave: !!action.editorSave,
        nano: (user: Account, path?: string) => this.editFile(playerId, session, role!, host, shell, user, path, action.editorSave),
      }),
      ...((role === 'red' || role === 'blue') && { console: {
        role, remote: !!shell, reviewRules: this.usesAccessRules, stagedAccess: this.integratedAccessRules,
        detection: !!this.detection, hasCapture: role === 'blue' || (!shell && host.id === workstation) || !!remoteCapture,
      } }),
      restrictedIdentity: !!(identity && shell?.capability),
      ...(handoverSource && { identityFollow: () => this.followIdentity(playerId, session, shell) }),
      ...(this.network.traffic && { capture: (user: Account, args: string[]) => {
        const capture = role === 'blue' && user.uid === 0 ? this.network.traffic!.capture(host, this.now, args)
          : role === 'red' && !shell && host.id === workstation && user.uid === operator.uid
            ? this.network.traffic!.capture(host, this.now, args, { playerId }, ({ application, destination }) =>
              application === 'dns' || this.knows(playerId, role, destination.host))
            : remoteCapture
              ? this.network.traffic!.capture(host, this.now, args, { playerId, passive: true }, ({ owner, application, source, destination }) =>
                !owner && application !== 'ssh' && application !== 'journal' && (source.host === host.id || destination.host === host.id))
            : undefined;
        if (!capture) throw new CommandError('Virtual packet capture permission denied');
        if (capture.observed) this.completeStep(playerId, 'traffic');
        if (role === 'red' && capture.records?.length) {
          const observations = this.observationsFor(playerId);
          const distinct = new Map([...(observations.traffic ?? []), ...capture.records].map((entry) => [JSON.stringify(entry), entry]));
          observations.traffic = [...distinct.values()].sort((a, b) => a.at - b.at).slice(-this.network.traffic!.limits.evidence);
        }
        return capture.output;
      } }),
      nextHelp: () => {
        if (!this.guided || !role) return 'Guided next steps are disabled for this round. Use help topics for the command reference.';
        const steps = this.observations.get(playerId)?.steps ?? [];
        const milestones = guidanceFor(this.difficulty, role, steps, role === 'blue' && this.guidanceRecoveryVerified);
        if (milestones && this.trafficEnabled) milestones.push(trafficGuidance(role, this.difficulty, steps));
        const next = milestones?.find(({ done }) => !done);
        const reference = this.difficulty !== 'beginner' ? '' : role === 'red'
          ? ' Use help discovery to review reachability, the ability of a virtual connection to reach its destination.'
          : ' Use help services and help monitoring to review service health and journal evidence.';
        if (identity && shell?.capability && this.difficulty !== 'advanced') return this.difficulty === 'beginner'
          ? 'Check your current identity with id. Use ls -l to compare ownership and permissions, and investigate readable handover files.'
          : 'Investigate the current session’s service and identity relationships.';
        return next ? next.text + '.' + reference : 'Review your authorized evidence and compare it with your current team objectives.';
      },
      log: (unit, user) => {
        if (this.operational && host.id !== workstation) {
          if (!identity && role !== 'blue') throw new CommandError('Journal access denied');
          if (identity && !(role === 'blue' && inGroup(user, 'ops'))) {
            host.fs.read('/', unit === 'sshd' ? '/var/log/auth.log' : '/var/log/syslog', user);
          }
        }
        const events = this.journalEvents(host.id, unit);
        if (this.guided && role === 'blue') {
          for (const event of events.filter(({ severity }) => severity !== 'info')) journalEvidence.add(formatJournalEntry(event));
        }
        return events.map(formatJournalEntry).join('\n');
      },
      service: (operation, unit) => this.manageService(host.id, operation, unit),
      portalConfig: ([operation]) => this.managePortal(host.id, operation),
      ...(this.accessRules && (this.integratedAccessRules || (role === 'red' && !shell)) && {
        httpPublications: this.integratedAccessRules,
        observeHttp: (target: Host, address: string, path: '/' | '/status') =>
          this.observePortalReport(role === 'red' && !shell ? playerId : undefined, target, address, path),
      }),
      ...(shell?.capability && {
        observeRead: (path: string) => {
          if (path === this.reviewPathFor(shell.capability!)) readReview = true;
          if (handoverSource && path === identity.handover.path && this.readableHandover(shell)) {
            if (shell.handoverObservedAt === undefined) this.countIdentity('observations');
            shell.handoverObservedAt ??= this.now;
            this.record(host.id, 'identity-access', 'service', 'info', `Service handover read by ${shell.user.name}`);
          }
        },
        observePrivilege: () => this.record(host.id, 'sudo', 'service', 'warning', 'Restricted session denied administrator access'),
      }),
      ...(this.operational && {
        observeEnvironment: () => this.completeStep(playerId, 'environment'),
        observeServiceCheck: (unit) => {
          const id = host.id + '/' + unit;
          if (role === 'red' && shell?.capability && this.stagedObjectives?.acceptsCheck(id) && this.portalSessionAvailable(shell)) {
            const available = this.network.observeService(host.id, id, { at: this.now, owner: playerId });
            if (!available && !this.competition10) return;
            if (shell.workflowCheck !== id) this.record(host.id, unit, 'service', 'info', `Unit status inspected by ${shell.user.name}`);
            shell.workflowCheck = id;
            return 'Workflow check covers ' + this.stagedObjectives.workflowScope + '.';
          }
          const required = this.network.required.find(({ id }) => id === host.id + '/' + unit);
          if (!this.guided || role !== 'blue' || !required) return undefined;
          this.completeStep(playerId, 'service');
          if (this.blueRecovery === 'pending' && this.network.requiredAvailable(required.from, required.id) &&
              this.incidents.some(({ recovered, definition }) => recovered && definition.deviceId === host.id)) {
            this.blueRecovery = 'verified';
          }
          return undefined;
        },
        access: {
          login: (target, identity, port) => this.login(playerId, role!, base, session, target, identity, port),
          logout: () => this.logout(playerId, session),
          probe: (target, protocol, allowed, address, metadata) => {
            if (allowed) this.discover(playerId, role!, target);
            if (host.id !== target.id && this.knows(playerId, role!, host.id) && this.knows(playerId, role!, target.id)) {
              const { probes, exposures } = this.observationsFor(playerId);
              const label = protocol === 'icmp' ? 'ICMP' : 'HTTP';
              const knownAddress = allowed || role === 'blue' || !this.network.editableRouting ||
                probes.some((probe) => probe.to === target.id && probe.targetAddress === address) ||
                exposures.some((exposure) => exposure.deviceId === target.id && exposure.targetAddress === address);
              const observation = {
                from: host.id, to: target.id, probe: label, reachable: allowed, at: this.now,
                ...((host.interfaces.length > 1 || this.network.editableRouting) && { sourceAddress: this.network.sourceAddress(host.id, target, address) }),
                ...(address && knownAddress && (target.interfaces.length > 1 || this.network.editableRouting) && { targetAddress: address }),
              } as const;
              const key = probeKey(observation);
              const existing = probes.findIndex((probe) => probeKey(probe) === key);
              if (existing < 0) {
                if (probes.length === 32) probes.shift();
                probes.push(observation);
              }
              else probes[existing] = observation;
            }
            if (allowed && protocol === 'http' && role === 'red') this.completeStep(playerId, 'service');
            const port = protocol === 'icmp' ? 0 : 80;
            this.logConnection(host, target, protocol, port, undefined, address);
            this.network.observeTraffic({ at: this.now, owner: playerId, ...metadata }, host.id, target, protocol, port,
              protocol === 'icmp' ? 'icmp' : 'tcp', allowed ? 'completed' : 'unavailable', address);
          },
          dnsProbe: (target, transport, address, available, details) => this.logDnsProbe(host, target, transport, address, available, playerId, details),
          discover: (target) => this.discover(playerId, role!, target),
          observeExposure: (target, endpoints, address) => {
            const { exposures } = this.observationsFor(playerId);
            const existing = exposures.findIndex(({ deviceId }) => deviceId === target.id);
            const observation = { deviceId: target.id, from: host.id, at: this.now, endpoints,
              ...((target.interfaces.length > 1 || this.network.editableRouting) && { targetAddress: address }) };
            if (existing < 0) exposures.push(observation);
            else exposures[existing] = observation;
            if (endpoints.length) this.completeStep(playerId, 'exposure');
          },
          admin: (operation, args, user) => this.admin(host, role!, playerId, user, operation, args),
          canElevate: (name) => role === 'blue' || (!!shell && !shell.capability && ['systemctl', 'portalctl'].includes(name)),
          canProbe: (target) => role === 'blue' ? target.id !== workstation : this.integratedAccessRules && shell?.capability
            ? target.id === host.id : target.id === workstation || this.network.publicExerciseHost(target.id),
          fileEdited: (path) => {
            if (role === 'blue' && ['/etc/ssh/sshd_config', '/etc/sudoers', '/etc/portal-proxy.conf', forwardingConfig].includes(path)) {
              const unit = path === forwardingConfig ? 'journal-forwarding' : path === '/etc/portal-proxy.conf' ? 'nginx' : 'sshd';
              this.record(host.id, unit,
                'service', 'info', `Configuration file edited: ${path}`);
            }
          },
          recover: () => {
            if (role !== 'blue' || shell) throw new CommandError('Recovery requires an authorized local console');
            host.fs.systemFile('/etc/sudoers', 'operator ALL', this.now, 0o440);
            this.record(host.id, 'sshd', 'service', 'info', 'Local recovery restored administrator access');
            return 'Local operator authorization restored';
          }
        }
      })
    };
    const before = this.competition && this.availability.status(this.network);
    const kernel = this.network.kernels.get(host.id);
    const requiredReboot = kernel?.pending;
    const result = interpret(context, action.command);
    if (this.competition10 && (role === 'red' || role === 'blue') && result.exitCode === 0 && /^\s*help(?:\s|$)/i.test(action.command)) {
      this.competition10.helpUses[role]++;
    }
    if (identity && shell?.capability && result.exitCode !== 0 && /permission denied/i.test(result.output) &&
        !action.command.trim().startsWith('identityctl ')) {
      this.countIdentity('denials');
      this.record(host.id, 'identity-access', 'service', 'warning', `Virtual permission denied for ${shell.user.name}`);
    }
    if (identity && beforeAuthorization) identity.services.forEach(({ unit, device, account }, index) => {
      const allowed = serviceAccessAllowed(this.network, unit);
      if (allowed !== beforeAuthorization[index]) {
        this.countIdentity(allowed ? 'serviceRecoveries' : 'serviceDenials');
        this.record(device, 'identity-access', 'service', allowed ? 'info' : 'warning',
          `${unit}: resource authorization ${allowed ? 'restored' : 'failed'} for ${account.name}`);
      }
    });
    if (result.exitCode === 0 && readReview && shell?.capability) this.verifyPortalReview(shell, shell.capability);
    if (result.exitCode === 0 && journalEvidence.size && result.output.split('\n').some((line) => journalEvidence.has(line))) {
      this.completeStep(playerId, 'evidence');
    }
    if (before) this.competition?.trackOutages(before, this.availability.status(this.network),
      role === 'blue' && !(requiredReboot && kernel?.deadline !== undefined));
    if (before && (this.network.routedScenario || this.usesAccessRules)) this.recordServiceChanges(before);
    if (result.exitCode === 0 && context.cwd !== this.cwd(playerId, session) &&
        this.shells.get(playerId)?.get(session) === shell) {
      if (shell) shell.cwd = context.cwd;
      else {
        let directories = this.directories.get(playerId);
        if (!directories) this.directories.set(playerId, directories = new Map());
        directories.set(session, context.cwd);
      }
    }
    if (this.operational) {
      this.rememberCommand(playerId, session, action.command, result);
      this.closeUnreachableShells();
      this.updateOperationalObjectives(role === 'blue' && result.exitCode === 0);
      this.reviewAccess();
    } else this.evaluateRecovery();
    return result;
  }

  private editFile(player: string, tab: string, role: Role, host: Host, shell: RemoteShell | undefined,
    user: Account, path?: string, save?: { id: string; text: string }) {
    const describe = (id: string, file: FileEditor, elevated: boolean) => {
      const writable = file.writable && !managedEditorFiles.has(file.path);
      const canRecover = writable && this.trafficEnabled && role === 'blue' && !shell && tab === host.id;
      return { id, path: file.path, text: file.text, writable, ...(canRecover && {
        draftScope: createHash('sha256').update(JSON.stringify([player, tab, elevated, file.path])).digest('hex'),
        draftRevision: file.revision,
      }) };
    };
    let tabs = this.editors.get(player);
    if (!tabs) this.editors.set(player, tabs = new Map());
    const prior = tabs.get(tab);
    if (!save) {
      const file = host.fs.openEditor(this.cwd(player, tab), path!, user);
      const id = randomUUID();
      tabs.set(tab, { id, file, shell, elevated: user.uid === 0, expiresAt: this.now + editorLifetime });
      return describe(id, file, user.uid === 0);
    }
    if (!prior || prior.id !== save.id || prior.shell !== shell || prior.expiresAt <= this.now) {
      throw new CommandError('Virtual editor session expired. Reopen the file.');
    }
    const file = prior.file;
    try {
      if (managedEditorFiles.has(file.path) || (prior.elevated && (role !== 'blue' || !host.ssh?.sudo(user)))) {
        throw new CommandError('Virtual file save permission denied');
      }
      const ssh = file.path === '/etc/ssh/sshd_config' && host.ssh;
      const forwarder = file.path === forwardingConfig && this.network.services.has(host.id + '/journal-forwarding');
      const checkout = file.path === '/etc/checkout.conf' && !!this.network.commerce && host.id === shopHost;
      const proxy = file.path === '/etc/portal-proxy.conf' && this.network.enterprise && host.id === portalHost;
      prior.file = file.save(prior.elevated ? root : user, save.text, this.now, () => {
        try {
          if (ssh) ssh.validate(save.text);
          if (forwarder) this.network.validateForwarder(save.text);
          if (checkout && !/^AcceptOrders=(yes|no)$/.test(save.text.trim())) throw new CommandError('Expected AcceptOrders=yes or AcceptOrders=no');
          if (proxy && !/^Proxy=(direct|socks5)$/.test(save.text.trim())) throw new CommandError('Expected Proxy=direct or Proxy=socks5');
        } catch (error) {
          if (error instanceof CommandError) this.record(host.id, 'nano', 'service', 'warning', `Configuration validation failed: ${file.path}`);
          throw error;
        }
      });
      const unit = ssh ? 'sshd' : forwarder ? 'journal-forwarding' : checkout ? 'checkout' : proxy ? 'nginx' : 'nano';
      this.record(host.id, unit, 'service', 'info', `${unit === 'nano' ? 'Virtual file' : 'Configuration file'} edited: ${file.path}`);
      prior.expiresAt = this.now + editorLifetime;
      return describe(prior.id, prior.file, prior.elevated);
    } catch (error) {
      if (error instanceof CommandError && /permission denied/i.test(error.message)) {
        this.record(host.id, 'nano', 'service', 'warning', `Virtual file save denied for ${user.name}`);
      }
      throw error;
    }
  }

  private readableHandover(shell: RemoteShell) {
    const fixture = this.network.identityReview!;
    return handoverText(fixture, readableText(this.network, fixture.source, fixture.handover.path, shell.user));
  }

  private identityPathOpen() {
    const fixture = this.network.identityReview;
    if (!fixture) return false;
    const source = this.network.getHost(fixture.source);
    const release = source.ssh!.authenticate('release', 'release-card');
    const reviewer = this.network.getHost(fixture.target).ssh!.evaluateManaged(
      fixture.trust.user, fixture.trust.credential, this.now).user;
    return !!release && !!reviewer &&
      !!handoverText(fixture, readableText(this.network, source.id, fixture.handover.path, release)) &&
      readableText(this.network, fixture.target, fixture.reviewPath, reviewer) !== undefined;
  }

  private followIdentity(playerId: string, session: string, shell: RemoteShell) {
    const fixture = this.network.identityReview!;
    const source = shell.host;
    this.countIdentity('attempts');
    if (shell.handoverObservedAt === undefined || !this.portalSessionAvailable(shell) || !this.readableHandover(shell)) {
      this.countIdentity('denials');
      this.record(source.id, 'identity-access', 'service', 'warning', `Handover authorization denied for ${shell.user.name}`);
      throw new CommandError('Current session requires readable handover evidence');
    }
    const target = this.network.getHost(fixture.target);
    const unit = this.network.service(target.id + '/sshd');
    const address = target.interfaces[0].address;
    const { port } = unit;
    const trace = { at: this.now, owner: playerId };
    this.logConnection(source, target, 'ssh', port, 'tcp', address);
    const dependencies = fixture.dependencies.every((id) =>
      this.network.observeService(source.id, id, trace));
    if (!dependencies || !this.network.available(source.id, unit.id, address)) {
      this.countIdentity('denials');
      this.network.observeTraffic(trace, source.id, target, 'ssh', port, 'tcp', 'unavailable', address);
      throw new CommandError('Virtual handover service or connection unavailable');
    }
    const { credential, user: name } = fixture.trust;
    const decision = target.ssh!.evaluateManaged(name, credential, this.now);
    const user = decision.user;
    const correlation = this.network.observeTraffic({ ...trace, sshAuthentication: user ? 'accepted' : 'refused' },
      source.id, target, 'ssh', port, 'tcp', user ? 'completed' : 'denied', address);
    if (!user) {
      this.countIdentity('denials');
      this.logLoginDenied(source, target, name, address, decision.reason, correlation);
      throw new CommandError('Virtual handover authentication denied');
    }
    const capability: PortalCapability = { route: 'identity-review', scope: 'restricted-review', createdAt: this.now,
      expiresAt: this.now + this.accessRules!.lifetime };
    this.discover(playerId, 'red', target, true);
    this.logout(playerId, session, 'continued through virtual handover');
    this.shells.get(playerId)!.set(session, { base: shell.base, host: target, user, role: 'red', cwd: user.home, port, address,
      capability, handoverConnection: { port: shell.port, address: shell.address! } });
    this.countIdentity('sessions');
    this.recordCompetition10Route(capability.route);
    const reference = correlation ? ` [${correlation}]` : '';
    this.record(target.id, 'sshd', 'service', 'info', `Session opened for ${name} using ${credential}${reference}`);
    if (this.network.available(source.id, source.id + '/auditd')) {
      this.record(source.id, 'session-audit', 'incident', 'warning', `Restricted session observed for ${name} via virtual handover${reference}`);
    }
    return `Connected to ${target.id} as ${name}`;
  }

  private discover(playerId: string, role: Role, host: Host, handover = false) {
    if (host.id === workstation || (role === 'red' && !this.network.publicExerciseHost(host.id) &&
        !(handover && this.network.identityReview?.target === host.id))) return;
    let known = this.discovered.get(playerId);
    if (!known) this.discovered.set(playerId, known = new Set());
    if (!known.has(host.id) && role === 'red' && this.portalState) {
      this.portalState.metrics.firstDiscoveryAt ??= this.now;
      this.record(workstation, 'discovery', 'service', 'info', handover ? 'Observed a virtual handover endpoint' : 'Observed a public virtual host');
    }
    known.add(host.id);
    if (role === 'red') this.completeStep(playerId, 'discovery');
  }

  private login(playerId: string, role: Role, base: Host, session: string, target: string, identity: string, port: number) {
    if (this.network.routedScenario && role === 'red' && !this.integratedAccessRules) {
      throw new CommandError(this.network.enterprise ? 'SSH access is reserved for Enterprise Operations' : 'SSH access is reserved for Shop Operations');
    }
    if (this.shells.get(playerId)?.has(session)) throw new CommandError('Exit the current virtual SSH session first');
    if (role === 'red' && this.phase !== 'attack') throw new CommandError('Virtual remote access opens in Attack');
    const managed = this.managedSsh && role === 'blue' ? managedCredentialSchema.safeParse(identity) : undefined;
    const credential = managed?.success ? managed.data : undefined;
    if (!credential && (!['release-card', 'support-card', 'ops-card'].includes(identity) || (role === 'red' && identity === 'ops-card'))) {
      throw new CommandError('No such virtual identity card');
    }
    const [name, address] = target.split('@');
    let endpoint: ReturnType<VirtualNetwork['resolveEndpoint']>;
    try {
      endpoint = this.network.resolveEndpoint(base.id, address,
        (server, transport, destination, available, details) => this.logDnsProbe(base, server, transport, destination, available, playerId, details));
    }
    catch (error) {
      if (!(error instanceof CommandError)) throw error;
      throw new CommandError('ssh: Virtual connection unavailable');
    }
    const { host: remote, address: destination } = endpoint;
    const unit = this.network.services.get(remote.id + '/sshd');
    if (remote.id === workstation || (role === 'red' &&
        (this.integratedAccessRules ? !this.network.publicExerciseHost(remote.id) : remote.id !== portalHost))) {
      throw new CommandError('ssh: Virtual connection unavailable');
    }
    let capability: PortalCapability | undefined;
    if (this.accessRules && role === 'red') {
      const route = portalRoute(this.accessRules, identity, name, remote.id);
      const report = this.portalReports.get(playerId)?.get(remote.id + '/' + destination);
      const exposure = this.observations.get(playerId)?.exposures.find(({ deviceId, targetAddress }) =>
        deviceId === remote.id && targetAddress === destination);
      if (!route || !this.knows(playerId, role, remote.id) || report?.address !== destination ||
          !report.routes.includes(route) || !exposure?.endpoints.some((item) => item.protocol === 'ssh' && item.port === port)) {
        throw new CommandError('Virtual access requires observed service evidence for this endpoint');
      }
      const remediated = this.stagedObjectives ? !remote.ssh!.authenticate(name, route) :
        routeRemediated(this.network, this.accessRules, route) && !(route === 'release-card' && this.identityPathOpen());
      if (unit?.port === port && this.network.available(base.id, unit.id, destination)) {
        const history = this.portalState!.routes[route];
        history.attemptedAt ??= this.now;
        if (remediated) history.blockedAt = this.now;
      }
      if (!routeAvailable(this.network, this.accessRules.routes[route], port, destination) || remediated) {
        this.logConnection(base, remote, 'ssh', port, 'tcp', destination);
        if (unit?.port === port && this.network.available(base.id, unit.id, destination)) {
          const correlation = this.network.observeTraffic({ at: this.now, owner: playerId, sshAuthentication: 'refused' },
            base.id, remote, 'ssh', port, 'tcp', 'denied', destination);
          this.logLoginDenied(base, remote, name, destination, undefined, correlation);
        } else this.network.observeTraffic({ at: this.now, owner: playerId }, base.id, remote, 'ssh', port, 'tcp', 'unavailable', destination);
        throw new CommandError('Virtual grant unavailable under current service or access policy');
      }
      capability = { route, scope: this.accessRules.routes[route].outcome, createdAt: this.now, expiresAt: this.now + this.accessRules.lifetime };
    } else if (this.usesAccessRules && identity !== 'ops-card' && !credential) {
      throw new CommandError('Use an authorized operations identity');
    }
    this.logConnection(base, remote, 'ssh', port, 'tcp', destination);
    if (!this.usesAccessRules && role === 'red' && unit?.port === port && this.isAccessEndpointOnline(remote) &&
        accessRoutes.some(({ user, card }) => user === name && card === identity)) {
      this.attemptedAccessRoutes.add(identity);
    }
    if (!unit || unit.port !== port || !this.network.available(base.id, unit.id, destination)) {
      this.network.observeTraffic({ at: this.now, owner: playerId }, base.id, remote, 'ssh', port, 'tcp', 'unavailable', destination);
      throw new CommandError('ssh: Virtual connection unavailable');
    }
    this.discover(playerId, role, remote);
    const decision = credential ? remote.ssh!.evaluateManaged(name, credential, this.now) : undefined;
    const user = decision ? decision.user : remote.ssh?.authenticate(name, identity);
    const correlation = this.network.observeTraffic({ at: this.now, owner: playerId, sshAuthentication: user ? 'accepted' : 'refused' }, base.id, remote, 'ssh', port, 'tcp',
      user ? 'completed' : 'denied', destination);
    const source = this.network.sourceAddress(base.id, remote, destination) ?? base.interfaces[0].address;
    if (!user) {
      this.logLoginDenied(base, remote, name, destination, decision?.reason, correlation);
      throw new CommandError('ssh: Permission denied');
    }
    let tabs = this.shells.get(playerId);
    if (!tabs) this.shells.set(playerId, tabs = new Map());
    tabs.set(session, { base, host: remote, user, cwd: user.home, role, port,
      ...((capability || credential || this.network.editableRouting || destination !== remote.interfaces[0].address) && { address: destination }),
      ...(capability && { capability }), ...(credential && { managed: { credential, createdAt: this.now } }) });
    const reference = correlation ? ` [${correlation}]` : '';
    this.record(remote.id, 'sshd', 'service', 'info', `Session opened for ${user.name} from ${source}` +
      (credential ? ` using ${credential}` : '') + reference);
    if (capability && capability.route !== 'identity-review') {
      this.recordCompetition10Route(capability.route);
      this.portalState!.metrics.firstAccessAt ??= this.now;
      this.portalState!.routes[capability.route].grantedAt ??= this.now;
      if (this.network.available(remote.id, remote.id + '/auditd')) {
        this.record(remote.id, 'session-audit', 'incident', 'warning', `Restricted session observed for ${user.name} from ${source}${reference}`);
      }
    }
    return `Connected to ${remote.id} as ${user.name}`;
  }

  private logLoginDenied(base: Host, remote: Host, name: string, destination: string, reason?: string, correlation?: string) {
    const source = this.network.sourceAddress(base.id, remote, destination) ?? base.interfaces[0].address;
    this.record(remote.id, 'sshd', 'service', 'warning', `Authentication refused for ${name} from ${source}` +
      (reason ? ` (${reason})` : '') + (correlation ? ` [${correlation}]` : ''));
    const audit = remote.id + '/auditd';
    if (this.network.services.has(audit) && this.network.available(remote.id, audit)) {
      this.record(remote.id, 'auditd', 'incident', 'warning', `sshd authentication policy denied a login from ${source}`);
    }
  }

  private logout(playerId: string, baseId: string, reason?: string) {
    const tabs = this.shells.get(playerId);
    const session = tabs?.get(baseId);
    if (!session) throw new CommandError('No virtual SSH session');
    tabs!.delete(baseId);
    this.editors.get(playerId)?.delete(baseId);
    if (session.handoverConnection) this.countIdentity('closures');
    if (this.competition10 && this.actingTeam === 'blue' && session.capability &&
        (reason === 'revoked by operator' || session.host.ssh!.account(session.user.name).locked)) {
      this.competition10.containmentAt ??= this.now;
    }
    this.record(session.host.id, 'sshd', 'service', 'info',
      `Session closed for ${session.user.name}` + (reason ? ' (' + reason + ')' : ''));
    return 'Virtual SSH session closed';
  }

  private closeUnreachableShells() {
    for (const [id, tabs] of this.shells) {
      for (const [base, session] of tabs) {
        if (session.capability) {
          if (!this.portalSessionAvailable(session)) this.logout(id, base,
            session.capability.expiresAt <= this.now ? 'grant expired' : 'account or connection unavailable');
        } else if (session.managed && session.managed.createdAt + managedSessionLifetime <= this.now) {
          this.logout(id, base, 'session expired');
        } else if (session.managed && session.host.ssh!.account(session.user.name).locked) {
          this.logout(id, base, 'account locked');
        } else if (!this.network.sshSessionAvailable(session.base.id, session.host, session.port, session.address)) {
          this.logout(id, base, session.managed ? 'connection unavailable' : undefined);
        }
      }
    }
  }

  private restorePortal(state: PortalState, players: ReadonlyMap<string, { role: Role | null }>) {
    const { metrics, routes, reports, defenseVerifiedAt } = state;
    const incident = this.incidents[0];
    const history = Object.values(routes);
    const times = [
      metrics.firstDiscoveryAt, metrics.firstAccessAt, metrics.firstVerificationAt, metrics.firstDetectionAt,
      metrics.firstContainmentAt, metrics.preventionAt, metrics.completedAt,
      defenseVerifiedAt,
      ...history.flatMap((route) => [route.attemptedAt, route.blockedAt, route.grantedAt, route.remediatedAt]),
    ];
    if (this.identityRules !== !!metrics.identity || (metrics.identity &&
        (metrics.identity.sessions > metrics.identity.attempts || metrics.identity.closures > metrics.identity.sessions)) ||
        times.some((time) => time !== undefined && (time < this.startedAt || time > this.now)) ||
        metrics.impactMs > Math.max(0, this.now - this.preparationEndsAt) ||
        history.some(({ attemptedAt, blockedAt, grantedAt }) =>
          (attemptedAt !== undefined && attemptedAt < this.preparationEndsAt) ||
          [blockedAt, grantedAt].some((at) => at !== undefined && (attemptedAt === undefined || at < attemptedAt))) ||
        (metrics.completedAt !== undefined) !== (incident.outcome === 'completed') ||
        (metrics.preventionAt !== undefined) !== (incident.outcome === 'exhausted') ||
        (metrics.firstAccessAt !== undefined && (metrics.firstDiscoveryAt === undefined ||
          metrics.firstAccessAt < Math.max(metrics.firstDiscoveryAt, this.preparationEndsAt))) ||
        (metrics.firstVerificationAt !== undefined && (metrics.firstAccessAt === undefined ||
          metrics.firstVerificationAt < metrics.firstAccessAt))) {
      throw new Error('Invalid portal progression');
    }
    for (const [id, report] of reports) {
      const device = report.device ?? portalHost;
      const key = device + '/' + report.address;
      const saved = this.portalReports.get(id) ?? new Map();
      if (players.get(id)?.role !== 'red' || !this.knows(id, 'red', device) || !isFictionalAddress(report.address) ||
          !!report.device !== this.integratedAccessRules || saved.size >= (this.integratedAccessRules ? 8 : 1) ||
          saved.has(key) || report.at < this.startedAt || report.at > this.now ||
          report.routes.some((route) => this.accessRules!.routes[route].device !== device) ||
          new Set(report.routes).size !== report.routes.length) {
        throw new Error('Invalid portal service evidence');
      }
      saved.set(key, report);
      this.portalReports.set(id, saved);
    }
    Object.assign(this.portalState!, { metrics, routes, defenseVerifiedAt });
  }

  portalProgress(id: string) {
    return this.accessRules ? {
      discovered: accessRouteIds.some((route) => this.knows(id, 'red', this.accessRules!.routes[route].device)),
      investigated: this.portalReports.has(id),
      accessed: [...(this.shells.get(id)?.values() ?? [])].some((shell) => !!shell.capability),
      verified: this.hasVerifiedPortalAccess(),
    } : undefined;
  }

  get portalMetrics() {
    const metrics = this.portalState?.metrics;
    return metrics && { ...metrics, ...(metrics.identity && { identity: { ...metrics.identity } }) };
  }

  private countIdentity(key: keyof NonNullable<PortalState['metrics']['identity']>) {
    const metrics = this.portalState?.metrics.identity;
    if (metrics) metrics[key]++;
  }

  private observePortalReport(id: string | undefined, target: Host, address: string, path: '/' | '/status') {
    const candidates = accessRouteIds.filter((route) => {
      const definition = this.accessRules!.routes[route];
      return definition.device === target.id && (definition.publication ?? '/') === path;
    });
    if (!candidates.length) return;
    const text = readableText(this.network, target.id, publicationPath(path), operator);
    if (text === undefined) return;
    if (!id) return text;
    const reports = this.portalReports.get(id) ?? new Map();
    const key = target.id + '/' + address;
    const routes = candidates.filter((route) => text.includes(this.accessRules!.routes[route].evidence));
    if (!reports.has(key)) this.record(workstation, 'discovery', 'service', 'info', 'Reviewed public service information');
    const previous = this.integratedAccessRules ? reports.get(key)?.routes ?? [] : [];
    if (!this.integratedAccessRules) reports.clear();
    if (reports.size >= 8 && !reports.has(key)) reports.delete(reports.keys().next().value!);
    reports.set(key, { address, routes: [...new Set([...previous, ...routes])], at: this.now,
      ...(this.integratedAccessRules && { device: target.id }) });
    this.portalReports.set(id, reports);
    return text;
  }

  private portalSessions() {
    return [...this.shells.values()].flatMap((tabs) => [...tabs.values()]).filter(
      (shell): shell is RemoteShell & { capability: PortalCapability } => !!shell.capability);
  }

  private portalSessionAvailable(shell: RemoteShell) {
    const { capability, host, port, address, base, user } = shell;
    if (!capability || capability.expiresAt <= this.now || host.ssh!.account(user.name).locked ||
        this.network.service(host.id + '/sshd').port !== port) return false;
    if (capability.route === 'identity-review') {
      const via = shell.handoverConnection;
      const source = this.network.getHost(this.network.identityReview!.source);
      return !!via && this.network.service(source.id + '/sshd').port === via.port &&
        this.network.sshSessionAvailable(base.id, source, via.port, via.address) &&
        this.network.sshSessionAvailable(source.id, host, port, address);
    }
    if (!this.network.sshSessionAvailable(base.id, host, port, address)) return false;
    const route = this.accessRules!.routes[capability.route];
    return dependenciesAvailable(this.network, route) && (!this.integratedAccessRules ||
      (route.policy(this.network) && !!host.ssh!.authenticate(user.name, capability.route)));
  }

  private hasVerifiedPortalAccess() {
    return this.portalSessions().some((shell) => shell.capability.verifiedAt !== undefined &&
      this.portalSessionAvailable(shell) &&
      readableText(this.network, shell.host.id, this.reviewPathFor(shell.capability), shell.user) !== undefined);
  }

  private reviewPathFor(capability: PortalCapability) {
    return capability.route === 'identity-review' ? this.network.identityReview!.reviewPath : this.accessRules!.review.path;
  }

  private objectiveCandidates() {
    return this.portalSessions().filter((shell) => this.portalSessionAvailable(shell))
      .map(({ workflowCheck }) => ({ check: workflowCheck }));
  }

  private recordCompetition10Route(route: PortalCapability['route']) {
    const routes = this.competition10?.routesUsed;
    if (routes && !routes.includes(route)) routes.push(route);
  }

  private updateCompetition10Prevention() {
    if (!this.competition10 || this.phase !== 'attack') return;
    const closed = accessRouteIds.every((id) => {
      const route = this.accessRules!.routes[id];
      return !route.policy(this.network) || !this.network.getHost(route.device).ssh!.authenticate(route.identity, id);
    });
    if (closed) this.competition10.preventionAt ??= this.now;
    else delete this.competition10.preventionAt;
  }

  private updateStagedObjectives(ended = false) {
    if (!this.stagedObjectives || this.phase !== 'attack') return;
    const candidates = this.objectiveCandidates();
    const prevented = ended && !candidates.length && (this.competition10
      ? this.competition10.preventionAt !== undefined
      : this.network.required.every(({ from, id }) =>
      this.network.requiredAvailable(from, id)) && accessRouteIds.every((id) => {
      const route = this.accessRules!.routes[id];
      const host = this.network.getHost(route.device);
      const unit = this.network.service(route.entryService);
      return !host.interfaces.some(({ address }) => address && routeAvailable(this.network, route, unit.port, address)) ||
        !host.ssh!.authenticate(route.identity, id);
    }));
    for (const { id, title, outcome } of this.stagedObjectives.update(candidates, this.now, ended, prevented)) {
      if (this.competition10 && outcome === 'completed') {
        if (id === 'session-continuity') this.competition10.continuityAt = this.now;
        else this.competition10.inspectionAt = this.now;
      }
      this.record(null, 'objectives', 'objective', 'info', title + ' · ' + outcome, true, 'red');
    }
  }

  private verifyPortalReview(shell: RemoteShell, capability: PortalCapability) {
    const incident = this.incidents[0];
    if (incident.outcome !== 'available' && incident.outcome !== 'pending' &&
        !(this.integratedAccessRules && incident.outcome === 'contained')) return;
    if (capability.verifiedAt !== undefined || !this.portalSessionAvailable(shell)) return;
    capability.verifiedAt = this.now;
    if (capability.route === 'identity-review') {
      this.countIdentity('reviews');
      this.record(shell.host.id, 'identity-access', 'service', 'info', `Restricted review read by ${shell.user.name}`);
    }
    this.portalState!.metrics.firstVerificationAt ??= this.now;
    const audit = shell.host.id + '/auditd';
    if (this.network.services.has(audit) && this.network.available(shell.host.id, audit)) {
      this.record(shell.host.id, 'auditd', 'service', 'info', 'Internal review read by ' + shell.user.name);
    }
  }

  private updatePortalObjective(blueResponse = false) {
    const incident = this.incidents[0];
    if (this.phase !== 'attack') return;
    const verified = this.hasVerifiedPortalAccess();
    if (verified && (incident.outcome === 'available' || (this.integratedAccessRules && incident.outcome === 'contained'))) {
      incident.outcome = 'pending';
      incident.recovered = false;
      incident.resolvesAt = this.now + this.accessRules!.hold;
      this.recordObjective(incident, 'Verified review access started the response window');
    } else if (!verified && !incident.recovered && (incident.outcome === 'pending' || incident.outcome === 'completed')) {
      incident.recovered = true;
      if (incident.outcome === 'pending') incident.outcome = 'contained';
      this.portalState!.metrics.firstContainmentAt ??= this.now;
      // Discard old proofs so restored permissions alone cannot resume verified access.
      for (const { capability } of this.portalSessions()) delete capability.verifiedAt;
      const event = this.recordObjective(incident, 'Loss of verified review access confirmed', blueResponse ? 'blue' : undefined);
      if (blueResponse) {
        this.competition?.award(incident.definition.id, 'remediation', event);
        if (this.guided) this.blueRecovery = 'pending';
      }
    }
  }

  private portalDefenseVerified() {
    return this.phase === 'attack' && (this.incidents[0].outcome === 'available' ||
      (this.integratedAccessRules && this.incidents[0].outcome === 'contained')) &&
      accessRouteIds.every((route) => {
        const { blockedAt, remediatedAt } = this.portalState!.routes[route];
        return (this.integratedAccessRules || (blockedAt !== undefined && remediatedAt !== undefined && blockedAt >= remediatedAt)) &&
          routeRemediated(this.network, this.accessRules!, route);
      }) &&
      !this.identityPathOpen() && !this.portalSessions().some((shell) => shell.capability.route === 'identity-review' &&
        readableText(this.network, shell.host.id, this.reviewPathFor(shell.capability), shell.user) !== undefined) &&
      this.network.required.every(({ from, id }) => this.network.requiredAvailable(from, id));
  }

  private reviewPortalDefense() {
    for (const route of accessRouteIds) {
      const history = this.portalState!.routes[route];
      const { device, identity } = this.accessRules!.routes[route];
      const remediated = routeRemediated(this.network, this.accessRules!, route);
      if (remediated && history.remediatedAt === undefined) {
        history.remediatedAt = this.now;
        this.record(device, 'access-review', 'defense', 'info', `Access policy for ${identity} restricts review access`);
      } else if (!remediated && history.remediatedAt !== undefined) {
        delete history.remediatedAt;
        this.record(device, 'access-review', 'service', 'info', `Access policy for ${identity} allows review access`);
      }
    }
    if (!this.portalDefenseVerified()) {
      this.accessExhaustionAt = undefined;
      delete this.portalState!.defenseVerifiedAt;
    } else if (this.portalState!.defenseVerifiedAt === undefined) this.accessExhaustionAt ??= this.now + defenseStabilizationMs;
  }

  private isAccessEndpointOnline(host: Host) {
    return host.online && this.network.service(host.id + '/sshd').startedAt !== null;
  }

  private allAccessRoutesBlocked() {
    const incident = this.incidents[1];
    if (this.phase !== 'attack' || incident.outcome !== 'available') return false;
    const host = this.network.getHost('web-01');
    if (!this.isAccessEndpointOnline(host)) return false;
    return accessRoutes.every(({ user, card }) => this.attemptedAccessRoutes.has(card) &&
      (!this.network.available(workstation, 'web-01/sshd') || !host.ssh!.authenticate(user, card)));
  }

  private reviewAccess() {
    if (this.usesAccessRules) {
      this.updateCompetition10Prevention();
      this.reviewPortalDefense();
      return;
    }
    if (this.network.routedScenario) return;
    if (!this.allAccessRoutesBlocked()) {
      this.accessExhaustionAt = undefined;
    } else if (this.accessExhaustionAt === undefined) {
      this.accessExhaustionAt = this.now + defenseStabilizationMs;
      this.recordObjective(this.incidents[1], 'Access route review started');
    }
  }

  private finishAccessReview(deadline: number) {
    this.accessExhaustionAt = undefined;
    if (this.portalState) {
      if (!this.portalDefenseVerified()) return;
      if (this.integratedAccessRules) this.portalState.defenseVerifiedAt = this.now;
      else this.creditAccessPrevention();
      return;
    }
    if (!this.allAccessRoutesBlocked()) return;
    this.incidents[1].outcome = 'exhausted';
    this.assignedObjective = deadline < this.endsAt && this.incidents[2].outcome === 'available' ? 'config-drift' : undefined;
    this.objectiveNotice = this.assignedObjective
      ? 'Current objective exhausted. A new objective was assigned. Remaining match time is unchanged.'
      : 'Current objective exhausted. No further objective was assigned.';
    const event = this.recordObjective(this.incidents[1], 'All attempted access routes were blocked by verified defenses', 'blue');
    this.competition?.award('account-activity', 'prevention', event);
  }

  private creditAccessPrevention() {
    const incident = this.incidents[0];
    incident.outcome = 'exhausted';
    this.portalState!.metrics.preventionAt = this.now;
    const event = this.recordObjective(incident, 'All routes closed by verified access controls', 'blue');
    this.competition?.award(incident.definition.id, 'prevention', event);
  }

  private logConnection(source: Host, target: Host, protocol: ProbeProtocol, port: number,
    transport: Transport = protocol === 'icmp' ? 'icmp' : 'tcp', address = target.interfaces[0].address) {
    const origin = this.network.sourceAddress(source.id, target, address) ?? source.interfaces[0].address;
    for (const { host, direction, allowed } of this.network.firewallDecision(source.id, target, protocol, port, transport, address)) {
      if (host !== workstation) this.record(host, 'ufw', 'service', allowed ? 'info' : 'warning',
        `[UFW ${allowed ? 'ALLOW' : 'BLOCK'}] ${direction} SRC=${origin} DST=${address} PORT=${port || 'ICMP'} PROTO=${transport.toUpperCase()}`);
    }
  }

  private logDnsProbe(source: Host, target: Host, transport: 'tcp' | 'udp', address: string, available: boolean, playerId: string,
    details?: TrafficContext['details']) {
    this.logConnection(source, target, 'dns', 53, transport, address);
    this.network.observeTraffic({ at: this.now, owner: playerId, service: dns, details }, source.id, target, 'dns', 53,
      transport, available ? 'completed' : 'unavailable', address);
  }

  private admin(host: Host, role: Role, playerId: string, user: Account, operation: string, args: string[]) {
    const [action, value, extra] = args;
    const root = user.uid === 0;
    const kernel = role === 'blue' ? this.network.kernels.get(host.id) : undefined;
    if (operation === 'exercisectl') {
      if (this.integratedAccessRules) throw new CommandError('Review objectives use observed service and account state');
      return this.network.commerce ? this.requestShopDrill(host, role, playerId, args) : this.requestEnterpriseExercise(host, role, playerId, args);
    }
    if (operation === 'shopctl') return this.manageShop(host, role, playerId, root, args);
    if (operation === 'detectctl') return this.manageDetection(host, role, playerId, root, args);
    if (operation === 'uname' || operation === 'reboot' || operation === 'shutdown') {
      if (!kernel) throw new CommandError('Virtual kernel administration is unavailable in this console');
      if (operation === 'uname' && args.length === 1) {
        if (action === '-r') return kernel.running.release;
        if (action === '-a') return `Linux ${host.id} ${kernel.running.release} Debian ${kernel.running.version} x86_64 GNU/Linux`;
      }
      if ((operation === 'reboot' && !args.length) || (operation === 'shutdown' && args.join(' ') === '-r now')) {
        if (!root) throw new CommandError('Operation requires a virtual administrator');
        return this.startReboot(host, kernel);
      }
      throw new CommandError('Unsupported virtual kernel command');
    }
    if (['apt', 'apt-cache', 'apt-mark', 'dpkg', 'dpkg-query', 'rpm', 'dnf', 'patchctl'].includes(operation)) {
      const inventory = role === 'blue' ? this.network.inventory(host.id) : undefined;
      if (!inventory) throw new CommandError('Virtual package maintenance is unavailable in this console');
      try {
        const refreshed = inventory.refreshedAt !== null;
        const { advisory } = inventory;
        const syntax = args.join(' ');
        const repository = () => this.network.repositoryAvailable(host.id);
        if (operation === 'patchctl' && (syntax === 'status kernel' || syntax === 'verify kernel')) {
          if (!kernel) throw new CommandError('Kernel assessment is unknown in this configuration');
          if (action === 'status') return kernel.status(refreshed);
          if (!this.kernelCheckAvailable(host.id)) {
            throw new CommandError('Verification requires the fixed running kernel and healthy services');
          }
          if (kernel.verify(this.now)) this.record(host.id, 'patchctl', 'defense', 'info', kernelAdvisory.id + ' remediation verified');
          this.creditVerifiedKernel();
          return kernelAdvisory.id + ' · Remediated; active kernel and service recovery verified';
        }
        if (operation === 'patchctl' && args.length === 1) {
          if (action === 'status') {
            this.record(host.id, 'patchctl', 'service', 'info', 'Inspected ' + advisory.id + ' assessment');
            return [
              advisory.id + ' · ' + inventory.finding,
              `Installed: ${inventory.version}\nRuntime build: ${inventory.runtimeVersion}\nFixed: ${advisory.fixed}`,
              `Advisory: ${advisory.url}`,
              ...(this.network.enterprise ? [
                `Distribution: ${advisory.distribution} ${advisory.release}\nAdvisory published: ${advisory.date}\nExercise date: ${enterpriseScenarioDate}`,
                `Repository: ${advisory.suite} (${repository() ? 'reachable' : 'unreachable'})`,
                `Operational exposure: ${this.network.packageExposure(host.id)}`,
                ...(host.id === 'web-01' ? ['CVE-2025-32463: Ubuntu 22.04 vendor status is not affected'] : []),
              ] : []),
              inventory.verified ? (this.network.enterprise ? 'Verification completed' : 'Verified from the internal DNS server') : 'Verification pending',
              ...(kernel ? ['Kernel assessment: patchctl status kernel'] : []),
            ].join('\n');
          }
          if (action === 'verify') {
            if (!this.patchCheckAvailable(host.id)) {
              throw new CommandError(this.network.enterprise ? 'Verification requires the fixed package and healthy dependent services' :
                'Verification requires the fixed package, a running updated SSH service, and working network checks');
            }
            if (inventory.verify(this.now)) {
              this.record(host.id, 'patchctl', 'defense', 'info', advisory.id + ' remediation verified');
            }
            this.creditVerifiedPatch();
            return advisory.id + ' · Remediated; ' + (this.network.enterprise ? 'enterprise service checks passed' : 'service reachable from dns-01');
          }
        }
        let output: string | undefined;
        if (kernel && operation === 'apt-cache' && action === 'policy' && args.length === 2) {
          output = kernel.policy(value, refreshed);
        }
        if (kernel && operation === 'apt' && syntax === 'install ' + kernelAdvisory.metapackage) {
          output = kernel.install(this.now, root, refreshed, repository) || 'Kernel metapackage is current';
        }
        if (output === undefined) {
          output = inventory.run(operation, args, root, this.now, repository);
          const installed = operation === 'dpkg' && syntax === '-l' || operation === 'apt' && syntax === 'list --installed';
          const upgradable = operation === 'apt' && syntax === 'list --upgradable';
          const upgrade = operation === 'apt' && syntax === 'upgrade';
          const extra = kernel && (installed || upgradable ? kernel.list(installed, operation === 'dpkg') :
            upgrade ? kernel.install(this.now, root, refreshed, repository) : '');
          if (extra) output = output === 'All tracked packages are current' ? extra : output + '\n' + extra;
          if (upgrade && extra) this.record(host.id, 'apt', 'service', 'info', extra.split('\n')[0]);
        }
        this.record(host.id, operation, 'service', 'info', `Virtual ${operation} ${args.join(' ')}: ${output.split('\n')[0]}`);
        if (operation === 'dnf' && syntax === 'check-update' && !inventory.fixedBuild(inventory.version)) {
          throw new CommandError(output, 100);
        }
        return output;
      } catch (error) {
        if (!(error instanceof CommandError)) throw error;
        if (error.exitCode !== 100) this.record(host.id, operation, 'service', 'warning', `Virtual ${operation} failed: ${error.message}`);
        throw error;
      }
    }
    if (operation === 'systemctl') {
      const unit = value === 'ssh' ? 'sshd' : value;
      if (action === 'status') return this.manageService(host.id, action, unit);
      if (!root || (role === 'red' && (host.id !== 'web-01' || !['nginx', 'portal-auth'].includes(unit) || action !== 'stop'))) {
        throw new CommandError('Service administration denied');
      }
      if (kernel && (action === 'enable' || action === 'disable')) {
        this.network.service(host.id + '/' + unit);
        kernel.setEnabled(unit, action === 'enable');
        this.record(host.id, unit, 'service', 'info', `${unit} ${action}d for automatic startup`);
        return '';
      }
      if (unit === 'sshd' && ['start', 'restart', 'reload'].includes(action)) {
        const service = this.network.service(host.id + '/sshd');
        if (action === 'reload' && service.startedAt === null) throw new CommandError('ssh.service is inactive');
        if (action === 'start' && service.startedAt !== null) return '';
        try {
          service.port = host.ssh!.reload();
        } catch (error) {
          if (error instanceof CommandError && this.network.inventory(host.id)) {
            this.record(host.id, 'sshd', 'service', 'warning', 'SSH configuration validation failed: ' + error.message);
          }
          throw error;
        }
        if (action === 'reload') {
          this.record(host.id, 'sshd', 'service', 'info', 'Server configuration reloaded');
          return '';
        }
      }
      if (unit === 'journal-forwarding' && ['start', 'restart', 'reload'].includes(action)) {
        const service = this.network.service(host.id + '/' + unit);
        if (action === 'reload' && service.startedAt === null) throw new CommandError(unit + '.service is inactive');
        if (action === 'start' && service.startedAt !== null) return '';
        this.network.reloadForwarder(host);
        if (action === 'reload') {
          this.record(host.id, unit, 'service', 'info', 'Forwarder configuration reloaded');
          return '';
        }
      }
      if (role === 'red' && this.network.service(host.id + '/' + unit).startedAt !== null) {
        this.redStoppedUnits.add(host.id + '/' + unit);
      }
      const output = this.manageService(host.id, action, unit, user.name);
      if (unit === 'sshd' && ['start', 'restart'].includes(action)) this.network.inventory(host.id)?.serviceStarted(this.now);
      return output;
    }
    if (operation === 'portalctl') {
      if (role === 'red') {
        if (this.usesAccessRules) throw new CommandError('Portal configuration requires an authorized operations identity');
        if (this.network.routedScenario) {
          throw new CommandError(this.network.enterprise ? 'Use the authorized Enterprise exercise channel' : 'Use the authorized continuity drill channel');
        }
        if (this.phase !== 'attack' || this.network.portalAccess !== 'standard') throw new CommandError('Portal change denied');
        const local = host.id === 'web-01' && action === 'maintenance' && (user.name === 'release' || root) && args.length === 1;
        const remote = host.id === workstation && action === 'request-maintenance' && args.length === 2 &&
          this.knows(playerId, role, 'web-01') && this.network.resolveTarget(host.id, value,
            (server, transport, address) => this.logConnection(host, server, 'dns', 53, transport, address)).id === 'web-01' &&
          this.network.available(workstation, portal);
        if (!local && !remote) throw new CommandError('Portal change denied');
        this.network.portalProfile = 'maintenance';
        this.network.writePortalConfig(this.now);
        this.record('web-01', 'nginx', 'service', 'warning', 'Application entered maintenance mode');
        return '';
      }
      if (args.length !== 1) throw new CommandError('Unsupported portalctl operation');
      if (action !== 'status' && !root) throw new CommandError('Portal administration requires sudo');
      return this.managePortal(host.id, action);
    }
    if (!root || role !== 'blue') throw new CommandError('Operation requires a virtual administrator');
    if (operation === 'ip') {
      this.network.configureInterface(host, args);
      this.record(host.id, 'ip', 'service', 'info', `Network configuration updated: ${args.join(' ')}`);
      return '';
    }
    if (operation === 'resolverctl' && action === 'set' && args.length === 2) {
      this.network.setResolver(host.id, value, this.now);
      this.record(host.id, 'resolver', 'service', 'info', `Resolver updated to ${value}`);
      return '';
    }
    if (operation === 'ufw') {
      if (action === 'status' && (args.length === 1 || (args.length === 2 && value === 'verbose'))) {
        return host.firewall.status(value === 'verbose');
      }
      host.firewall.configure(args, this.network.editableRouting ? host.interfaces.map(({ name }) => name) : []);
      this.record(host.id, 'ufw', 'service', 'info', `Firewall updated: ${args.join(' ')}`);
      return '';
    }
    if (operation === 'sshd' && action === '-t' && args.length === 1) {
      try {
        host.ssh!.validate();
      } catch (error) {
        if (error instanceof CommandError && this.network.inventory(host.id)) {
          this.record(host.id, 'sshd', 'service', 'warning', 'SSH configuration validation failed: ' + error.message);
        }
        throw error;
      }
      return '';
    }
    if (operation === 'sshctl') {
      if (this.managedSsh && action === 'trust' && args.length === 1) return host.ssh!.inspectTrust();
      if (this.managedSsh && action === 'trust' && args.length === 3) {
        if (host.ssh!.changeTrust(value, extra, this.now)) {
          this.countIdentity('trustChanges');
          this.record(host.id, 'sshd', 'service', 'info', `Managed SSH trust changed: ${value} ${extra}`);
        }
        return '';
      }
      const active = [...this.shells.values()].flatMap((tabs) =>
        [...tabs.values()].filter((session) => session.host === host));
      if (action === 'list' && args.length === 1) return active.map(({ user, managed }) => managed
        ? `${user.name} · ${managed.credential} · expires ${new Date(managed.createdAt + managedSessionLifetime).toISOString()}`
        : user.name).join('\n');
      if (action === 'disconnect' && args.length === 2) {
        for (const [id, tabs] of this.shells) {
          for (const [base, session] of tabs) if (session.host === host && session.user.name === value) {
            this.logout(id, base, session.managed ? 'terminated by operator' : session.capability ? 'revoked by operator' : undefined);
          }
        }
        return '';
      }
    }
    if (operation === 'passwd' && action === '-S' && args.length === 2) {
      const account = host.ssh!.account(value);
      return `${value} ${account.locked ? 'L' : account.password ? 'P' : 'NP'}`;
    }
    if ((operation === 'usermod' && ['-L', '-U'].includes(action) && args.length === 2) ||
        (operation === 'passwd' && ['-l', '-u'].includes(action) && args.length === 2) ||
        (operation === 'usermod' && ['-g', '-G'].includes(action) && args.length === 3)) {
      const name = extra ?? value;
      const membership = action === '-g' || action === '-G';
      host.ssh!.change(name, membership ? action : action.toUpperCase(), value, this.now);
      if (membership) this.countIdentity('groupChanges');
      this.record(host.id, 'sshd', 'service', 'info', membership && this.identityRules ?
        `Account group membership updated for ${name}` : `Account policy updated for ${name}`);
      return '';
    }
    throw new CommandError('Unsupported administrative syntax');
  }

  private creditVerifiedPatch() {
    if (this.network.enterprise && this.phase === 'attack' && this.competition) {
      for (const [id, { award, title }] of Object.entries(enterpriseMaintenance)) {
        if (!this.patchCheckAvailable(id) || !this.network.inventory(id)?.claimCredit()) continue;
        const event = this.record(id, 'patchctl', 'defense', 'info', title + ' verified', true, 'blue');
        this.competition.award(award, 'remediation', event);
      }
      return;
    }
    if (this.phase !== 'attack' || !this.competition || !this.patchCheckAvailable('web-01') ||
        !this.network.inventory('web-01')?.claimCredit()) return;
    const event = this.record('web-01', 'patchctl', 'defense', 'info', 'Verified OpenSSH maintenance credited', true, 'blue');
    this.competition.award('openssh-maintenance', 'remediation', event);
  }

  private startReboot(host: Host, kernel: KernelInventory) {
    const reason = kernel.pending ? 'Required kernel maintenance' : 'Manual restart';
    this.record(host.id, 'systemd', 'service', 'warning', reason + ': virtual reboot started');
    const before = kernel.pending ? this.availability.status(this.network) : [];
    // Stop forwarding last so shutdown records can reach an available collector.
    const units = this.network.units(host.id).sort((left, right) =>
      Number(left.unit === 'journal-forwarding') - Number(right.unit === 'journal-forwarding'));
    for (const service of units) {
      if (service.startedAt === null) continue;
      this.record(host.id, service.unit, 'service', 'info', service.unit + ' stopped for reboot');
      service.startedAt = null;
    }
    host.online = false;
    const maintenanceServices = before.filter(({ available, id }, index) =>
      available && !this.network.requiredAvailable(this.network.required[index].from, id)).map(({ id }) => id);
    kernel.startReboot(this.now, maintenanceServices);
    return 'Virtual system is rebooting';
  }

  private finishReboot(host: Host, kernel: KernelInventory) {
    const before = this.availability.status(this.network);
    const maintenanceServices = kernel.maintenanceServices;
    const failed: { unit: string; message: string }[] = [];
    const started: string[] = [];
    host.online = true;
    for (const service of this.network.units(host.id)) {
      if (!kernel.enabled(service.unit)) continue;
      try {
        if (service.unit === 'sshd') {
          service.port = host.ssh!.reload();
          this.network.inventory(host.id)?.serviceStarted(this.now);
        }
        if (service.unit === 'journal-forwarding') this.network.reloadForwarder(host);
        service.startedAt = this.now;
        started.push(service.unit);
      } catch (error) {
        if (!(error instanceof CommandError)) throw error;
        failed.push({ unit: service.unit, message: error.message });
      }
    }
    kernel.finishBoot(this.now, failed.map(({ unit }) => unit));
    this.record(host.id, 'systemd', 'service', failed.length ? 'warning' : 'info',
      `Virtual boot completed with kernel ${kernel.running.release}`);
    for (const unit of started) this.record(host.id, unit, 'service', 'info', unit + ' started after reboot');
    for (const { unit, message } of failed) this.record(host.id, unit, 'service', 'warning', 'Startup failed: ' + message);
    const after = this.availability.status(this.network);
    // A required reboot waives the extra penalty only while the host is booting.
    this.competition?.trackOutages(before.map((service) =>
      maintenanceServices.includes(service.id) ? { ...service, available: true } : service),
    after, maintenanceServices.length > 0);
    for (const [index, service] of after.entries()) {
      if (service.available && !before[index].available) {
        this.record(host.id, 'systemd', 'service', 'info', service.name + ' recovered after reboot');
      }
    }
    this.updateOperationalObjectives();
    this.reviewAccess();
  }

  private kernelCheckAvailable(deviceId: string) {
    const kernel = this.network.kernels.get(deviceId);
    return kernel?.running === kernelAdvisory.fixed && kernel.deadline === undefined &&
      this.network.available('dns-01', deviceId + '/sshd') &&
      (deviceId !== 'web-01' || this.network.required.every(({ from, id }) => this.network.requiredAvailable(from, id)));
  }

  private creditVerifiedKernel() {
    if (this.phase !== 'attack' || !this.competition || !this.kernelCheckAvailable('web-01') ||
        !this.network.kernels.get('web-01')?.claimCredit()) return;
    const event = this.record('web-01', 'patchctl', 'defense', 'info', 'Verified kernel maintenance credited', true, 'blue');
    this.competition.award('kernel-maintenance', 'remediation', event);
  }

  private patchCheckAvailable(deviceId: string) {
    if (this.network.enterprise) {
      if (this.network.inventory(deviceId)?.finding !== 'Remediated' || !this.network.requiredAvailable(deviceId, 'dns-01/named')) return false;
      if (deviceId === 'web-01') return this.network.available(deviceId, portal);
      return this.network.available(enterpriseAdmin, deviceId + '/sshd') &&
        (deviceId !== 'internal-01' || this.network.available(deviceId, internalApp));
    }
    return this.network.inventory(deviceId)?.finding === 'Remediated' &&
      this.network.requiredAvailable(deviceId, 'dns-01/named') &&
      this.network.available('dns-01', deviceId + '/sshd') &&
      (!this.network.commerce || this.network.commerce.acceptingOrders(this.network));
  }

  private updateOperationalObjectives(blueResponse = false) {
    if (this.usesAccessRules) {
      this.updatePortalObjective(blueResponse);
      this.updateStagedObjectives();
      return;
    }
    if (this.network.routedScenario) {
      for (const incident of this.incidents) {
        if (incident.recovered || !['pending', 'completed'].includes(incident.outcome) ||
            !('recovered' in incident.definition) || !incident.definition.recovered(this.network)) continue;
        incident.recovered = true;
        if (incident.outcome === 'pending') incident.outcome = 'contained';
        const event = this.recordObjective(incident, 'Recovery verified');
        if (blueResponse) {
          this.competition?.award(incident.definition.id, 'remediation', event);
          if (this.guided) this.blueRecovery = 'pending';
        }
      }
      return;
    }
    for (const id of this.redStoppedUnits) {
      if (this.network.service(id).startedAt !== null) this.redStoppedUnits.delete(id);
    }
    const active = [
      this.redStoppedUnits.size > 0,
      [...this.shells.values()].some((tabs) => [...tabs.values()].some(({ role }) => role === 'red')),
      this.network.portalProfile === 'maintenance'
    ];
    for (const [index, incident] of this.incidents.entries()) {
      if (incident.outcome === 'available' && active[index] && this.phase === 'attack') {
        incident.outcome = 'pending';
        incident.resolvesAt = this.now + responseWindowMs;
        this.recordObjective(incident, 'Response window started');
      }
      if (!active[index] && !incident.recovered && ['pending', 'completed'].includes(incident.outcome)) {
        incident.recovered = true;
        if (incident.outcome === 'pending') incident.outcome = 'contained';
        const event = this.recordObjective(incident, 'Recovery verified');
        if (blueResponse) {
          this.competition?.award(incident.definition.id, 'remediation', event);
          if (this.guided && !this.blueRecovery) this.blueRecovery = 'pending';
        }
      }
    }
  }

  private readonly redStoppedUnits = new Set<string>();

  private requestShopDrill(host: Host, role: Role, playerId: string, args: string[]) {
    if (role !== 'red' || host.id !== workstation || this.phase !== 'attack') {
      throw new CommandError('Continuity drills are available to Red during Attack');
    }
    const drill = shopDrillSchema.safeParse(args[1]);
    if (args.length !== 2 || args[0] !== 'request' || !drill.success) throw new CommandError('Unsupported continuity drill');
    if (!this.playerObservations(playerId)?.probes.some(({ from, to, probe, reachable }) =>
      from === workstation && to === 'web-01' && probe === 'HTTP' && reachable) ||
      !this.network.available(workstation, portal)) throw new CommandError('Verify the storefront responds first');
    const incident = this.incidents[(['checkout', 'notifications', 'storefront'] as const).indexOf(drill.data)];
    if (this.network.commerce!.isProtected(drill.data) && incident.outcome === 'available') {
      incident.outcome = 'exhausted';
      const event = this.recordObjective(incident, 'Continuity drill denied by verified preparation', 'blue');
      this.competition?.award(incident.definition.id, 'prevention', event);
      throw new CommandError('This continuity drill is closed');
    }
    this.applyIncident(incident.definition.id);
    return 'Fictional continuity drill requested';
  }

  private manageShop(host: Host, role: Role, playerId: string, elevated: boolean, args: string[]) {
    const shop = this.network.commerce;
    if (!shop || role !== 'blue') throw new CommandError('Shop administration is unavailable in this console');
    const [action, target] = args;
    if (args.length === 1 && action === 'status' && ['employee-01', 'admin-01'].includes(host.id)) {
      const status = this.availability.status(this.network);
      this.completeStep(playerId, 'service');
      this.completeStep(playerId, 'commerce');
      return status.map(({ name, available }) => `${name}: ${available ? 'available' : 'unavailable'}`).join('\n') +
        '\n' + shop.orderSummary();
    }
    if (host.id === shopDatabase) {
      if (args.length === 1 && action === 'databases') return 'shop';
      if (args.length === 1 && action === 'orders' && elevated &&
          this.network.available(shopDatabase, shopServices.database)) return shop.orderTable();
      if (args.length === 1 && action === 'grants' && elevated) return host.fs.read('/', '/etc/catalog-db.conf', root);
    }
    if (host.id === shopInventory && args.length === 1 && action === 'inventory' &&
        this.network.available(shopInventory, shopServices.inventory)) return shop.inventoryTable();
    if (args.length !== 2 || !Object.prototype.hasOwnProperty.call(shopServices, target)) {
      throw new CommandError('Unsupported shopctl operation for this console');
    }
    const id = shopServices[target as keyof typeof shopServices];
    if (this.network.service(id).deviceId !== host.id) throw new CommandError('Use the console that owns this service');
    if (action === 'check') {
      const required = this.network.required.find((service) => service.id === id)!;
      const available = this.network.requiredAvailable(required.from, id);
      this.completeStep(playerId, 'service');
      if (available && this.blueRecovery === 'pending' &&
          this.incidents.some(({ recovered, definition }) => recovered && definition.deviceId === host.id)) this.blueRecovery = 'verified';
      return required.name + ': ' + (available ? 'available' : 'unavailable');
    }
    if (!elevated) throw new CommandError('Shop configuration requires sudo');
    if (action === 'restore') {
      if (id === portal) return this.managePortal(host.id, 'restore');
      shop.installConfig(this.network, id, this.now);
      this.record(host.id, 'shopctl', 'defense', 'info', 'Known-good ' + target + ' configuration applied');
      return 'Configuration applied';
    }
    const drill = shopDrillSchema.safeParse(target);
    if (action !== 'protect' || !drill.success) throw new CommandError('Unsupported shopctl operation');
    if (shop.protect(drill.data)) this.record(host.id, 'shopctl', 'defense', 'info', 'Continuity drill closed for ' + target);
    return 'Continuity drill closed';
  }

  private requestEnterpriseExercise(host: Host, role: Role, playerId: string, args: string[]) {
    const [verb, request] = args;
    if (!this.network.enterprise || role !== 'red' || host.id !== workstation || this.phase !== 'attack') {
      throw new CommandError('Enterprise exercise requests are available to Red during Attack');
    }
    const index = ['intranet-check', 'account-check', 'portal-check'].indexOf(request);
    if (verb !== 'request' || args.length !== 2 || index === -1) throw new CommandError('Unsupported Enterprise exercise request');
    const target = index === 0 ? 'internal-01' : 'web-01';
    if (!this.knows(playerId, role, target)) throw new CommandError('Observe the associated service first');
    const incident = this.incidents[index];
    if (index === 2 && incident.outcome === 'available' && this.network.portalAccess === 'restricted' &&
        this.network.available(workstation, portal)) {
      incident.outcome = 'exhausted';
      const event = this.recordObjective(incident, 'Exercise channel restriction verified', 'blue');
      this.competition?.award(incident.definition.id, 'prevention', event);
      throw new CommandError('Exercise change channel is restricted');
    }
    this.applyIncident(incident.definition.id);
    return 'Fictional exercise requested';
  }

  private manageDetection(host: Host, role: Role, playerId: string, elevated: boolean, args: string[]) {
    const detection = this.detection;
    if (!detection || role !== 'blue' || host.id !== 'soc-01') throw new CommandError('Detection console unavailable');
    if (!this.network.available(host.id, collector)) throw new CommandError('Central collector unavailable');
    const [verb, value] = args;
    if (verb === 'rules' && args.length === 1) return detection.listRules();
    if (verb === 'alerts' && (args.length === 1 || (args.length === 2 && (value === 'open' || value === 'acknowledged')))) {
      return detection.listAlerts(value as 'open' | 'acknowledged' | undefined);
    }
    if (args.length === 2 && /^\d{1,12}$/.test(value)) {
      if (verb === 'show') {
        const description = detection.show(Number(value));
        if (description) {
          this.completeStep(playerId, 'evidence');
          return description;
        }
      }
      if (verb === 'ack' && detection.acknowledge(Number(value), playerId)) return 'Alert acknowledged';
    }
    if (args.length === 2 && (verb === 'enable' || verb === 'disable')) {
      if (!elevated) throw new CommandError('Detection configuration requires sudo');
      const rule = ruleIds.safeParse(value);
      if (!rule.success || !detection.supports(rule.data)) throw new CommandError('Unknown detection rule');
      detection.setEnabled(rule.data, verb === 'enable');
      this.record(host.id, 'detectctl', 'defense', 'info', 'Detection rule ' + rule.data + ' set to ' + verb);
      return 'Detection rule updated';
    }
    throw new CommandError('Unsupported detection operation or alert unavailable');
  }

  private recordServiceChanges(before: ReturnType<Availability['status']>) {
    if (this.competition10 && this.phase === 'attack') {
      trackServiceTransitions(this.competition10, this.availability.status(this.network), this.now, before);
    }
    const outages: string[] = [];
    for (const { id, name, from } of this.network.required) {
      const available = this.network.requiredAvailable(from, id);
      if (before.find((entry) => entry.id === id)?.available === available) continue;
      const { deviceId, unit } = this.network.service(id);
      const source = this.network.commerce ? (from === 'client' ? 'employee-01' : from) : deviceId;
      this.record(source, this.network.commerce ? 'availability-check' : unit, 'service', available ? 'info' : 'warning',
        `Required-service check from ${from}: ${name} ${available ? 'recovered' : 'unavailable'}`);
      if (!available) outages.push(name);
    }
    if (this.network.enterprise && outages.length > 1) {
      this.record(enterpriseAdmin, 'availability-monitor', 'incident', 'warning',
        'Correlated availability failures: ' + outages.join(', '));
    }
  }

  private applyIncident(id: IncidentId) {
    const incident = this.incidents.find(({ definition }) => definition.id === id);
    if (!incident || incident.outcome !== 'available') throw new CommandError('This exercise event has already been used');
    const { definition } = incident;
    if (!('canApply' in definition) || !definition.canApply(this.network)) {
      throw new CommandError('Exercise prerequisites are currently unmet');
    }
    definition.apply(this.network, this.now);
    incident.outcome = 'pending';
    incident.resolvesAt = this.now + responseWindowMs;
    this.record(definition.deviceId, definition.unit, 'incident', 'warning', definition.observation);
  }

  private manageService(device: string, operation: string, unit: string, actor = 'operator') {
    const service = this.network.service(device + '/' + unit);
    const active = service.startedAt !== null;
    if (operation === 'status') {
      const required = this.network.commerce && this.network.required.find(({ id }) => id === service.id);
      const available = required ? this.network.requiredAvailable(required.from, service.id) : this.network.available(device, service.id);
      const status = `${unit}.service\nActive: ${active ? 'active (running) since ' + new Date(service.startedAt!).toISOString() : 'inactive (dead)'}\nApplication check: ${available ? 'available' : 'unavailable'}`;
      if (!active) throw new CommandError(status, 3);
      return status;
    }
    if (!['start', 'stop', 'restart'].includes(operation)) throw new CommandError('Unsupported systemctl operation');
    if ((operation === 'start' && active) || (operation === 'stop' && !active)) return '';
    service.startedAt = operation === 'stop' ? null : this.now;
    const change = operation === 'stop' ? 'stopped' : operation === 'start' ? 'started' : 'restarted';
    this.record(device, unit, 'service', 'info', `${unit} ${change} by ${actor}`);
    return '';
  }

  private managePortal(device: string, operation: string) {
    if (this.network.enterprise && device === 'directory-01' && (operation === 'status' || operation === 'clear-session')) {
      if (operation === 'status') return 'Directory exercise session: ' + (this.network.unexpectedActivity ? 'pending review' : 'clear');
      if (this.network.unexpectedActivity) {
        this.network.unexpectedActivity = false;
        this.record(device, 'directory', 'defense', 'info', 'Synthetic directory session cleared after review');
      }
      return '';
    }
    if (device !== 'web-01') throw new CommandError('Portal administration is available on web-01');
    if (operation === 'status') {
      return this.network.getHost(device).fs.read('/', '/etc/portal.conf', operator) +
        '\noperator_session=' + (this.network.unexpectedActivity ? 'unexpected' : 'normal');
    }
    let message: string;
    switch (operation) {
      case 'restrict':
        if (this.network.portalAccess === 'restricted') return '';
        this.network.portalAccess = 'restricted';
        this.network.writePortalConfig(this.now);
        message = 'Exercise change channel restricted by operator';
        break;
      case 'restore':
        if (this.network.portalProfile === 'approved') return '';
        this.network.portalProfile = 'approved';
        this.network.writePortalConfig(this.now);
        message = 'Approved portal profile restored by operator';
        break;
      case 'clear-session':
        if (this.network.enterprise) throw new CommandError('Enterprise session review is available on directory-01');
        if (!this.network.unexpectedActivity) return '';
        this.network.unexpectedActivity = false;
        message = 'Unexpected virtual session cleared by operator';
        break;
      default:
        throw new CommandError('Unsupported portalctl operation');
    }
    this.record(device, operation === 'clear-session' ? 'sshd' : 'nginx', 'defense', 'info', message);
    return '';
  }

  private evaluateRecovery() {
    for (const incident of this.incidents) {
      if ((incident.outcome !== 'pending' && incident.outcome !== 'completed') ||
          incident.recovered || !('recovered' in incident.definition) || !incident.definition.recovered(this.network)) continue;
      incident.recovered = true;
      if (incident.outcome === 'pending') incident.outcome = 'contained';
      this.record(incident.definition.deviceId, incident.definition.unit, 'defense', 'info',
        `Recovery verified: ${incident.definition.title}`);
    }
  }

  private recordObjective({ definition }: IncidentState, message: string, team?: 'blue' | 'red') {
    return this.record(definition.deviceId, definition.unit, 'objective', 'info', `${definition.title}: ${message}`, true, team);
  }

  private record(deviceId: string | null, unit: string, kind: SimulationEvent['kind'],
    severity: SimulationEvent['severity'], message: string, privateEvent?: true, team = this.actingTeam) {
    const forwarding = deviceId && !privateEvent && this.operational ? this.network.forwardingStatus(deviceId) : undefined;
    const collected = deviceId !== null && !privateEvent && (this.operational
      ? forwarding === 'connected'
      : this.network.available(deviceId, collector));
    if (deviceId && forwarding) this.network.observeForwarding(deviceId, this.now, forwarding);
    const event: JournalEntry = { id: this.nextEventId++, at: this.now, deviceId, unit, kind, severity,
      message, collected, ...(privateEvent && { private: true }), ...(team && this.competition && { team }) };
    this.events.push(event);
    if (this.events.length > debriefEventLimit) this.events.shift();
    if (deviceId && !privateEvent) {
      this.updateSyslog(deviceId);
      if (collected && deviceId !== 'soc-01') this.updateSyslog('soc-01');
    }
    const alert = this.detection?.observe(event);
    if (alert) {
      if (this.portalState && alert.rule === 'restricted-session') this.portalState.metrics.firstDetectionAt ??= this.now;
      this.record('soc-01', 'detection', 'incident', alert.severity, `Alert #${alert.id} · ${alert.rule}`);
    }
    return event;
  }

  private updateSyslog(host: string) {
    const fs = this.network.getHost(host).fs;
    fs.systemFile('/var/log/syslog', this.journal(host), this.now, this.operational ? 0o640 : 0o644);
    if (this.operational) fs.systemFile('/var/log/auth.log', this.journal(host, 'sshd'), this.now, 0o640);
  }

  private journal(host: string, unit?: string) {
    return this.journalEvents(host, unit).map(formatJournalEntry).join('\n');
  }

  private journalEvents(host: string, unit?: string) {
    return this.events.filter((event) => !event.private && (!unit || event.unit === unit) &&
      (event.deviceId === host || (host === 'soc-01' && event.collected))).slice(-35);
  }
}

function formatJournalEntry(event: JournalEntry) {
  return `${new Date(event.at).toISOString()} ${event.deviceId} ${event.unit}: ${event.message}`;
}

function probeKey({ from, to, probe, sourceAddress = '', targetAddress = '' }: PlayerObservations['probes'][number]) {
  return `${from}/${sourceAddress}/${to}/${targetAddress}/${probe}`;
}

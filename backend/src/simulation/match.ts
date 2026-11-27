import type { GameplayPhase, IncidentId, MatchConfig, Role, SimulationAction, SimulationEvent, TeamNote, TerminalEntry, TerminalResult, TerminalSessionView } from '../../../shared';
import { EventSeveritySchema, extraTerminalLimit, teamNoteActionSchema, teamNoteLimit, terminalHistoryLimit, terminalOutputLimit, terminalSessionIdSchema } from '../../../shared';
import { z } from 'zod';
import { enterpriseScenarioDate } from './advisories';
import { Account, CommandError, operator, root } from './filesystem';
import { Transport } from './firewall';
import { commerceIncidents, enterpriseIncidents, incidentCatalog, IncidentState } from './incidents';
import { shopAttemptAt, shopDatabase, shopDrillSchema, shopInventory, shopServices } from './commerce';
import { Detection, ruleIds } from './detection';
import { collector, enterpriseAdmin, forwardingConfig, Host, internalApp, isFictionalAddress, portal, ProbeProtocol, VirtualNetwork, workstation } from './network';
import { KernelInventory, kernelAdvisory } from './kernel';
import { emptyObservations, GuidanceStep, PlayerObservations, playerObservationSchema } from './observations';
import { Availability, CompetitionScoring, enterpriseMaintenance } from './scoring';
import { checkedMap, checkKeys, playerId, portNumber, timestamp, virtualPath } from './snapshotValidation';
import { interpret, TerminalContext } from './terminal';
import { operationsSnapshot, TeamOperations } from './teamOperations';

export const responseWindowMs = 20_000;
export const debriefEventLimit = 200;
type JournalEntry = SimulationEvent & { collected: boolean; private?: true };
type GameplayAction = Exclude<SimulationAction, { kind: 'note' | 'team-operation' }>;
type RemoteShell = { base: Host; host: Host; user: Account; cwd: string; role: Role; port: number; address?: string };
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
    address: z.string().max(15).optional(),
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
  private readonly detection?: Detection;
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
  private readonly attemptedAccessRoutes = new Set<string>();
  private readonly notes: Record<'red' | 'blue', TeamNote[]> = { red: [], blue: [] };
  readonly operations = new TeamOperations();
  private actingTeam?: 'blue' | 'red';
  private accessExhaustionAt?: number;
  assignedObjective?: IncidentId;
  objectiveNotice?: string;

  constructor(readonly startedAt: number, durationMinutes: number, readonly difficulty: MatchConfig['difficulty'],
    readonly operational = false, seed = '', preparationSeconds?: number, competitive = false, dualHomed = false,
    editableRouting = false, kernelMaintenance = false, enterprise = false, commerce = false) {
    this.now = startedAt;
    this.nextCronAt = (Math.floor(startedAt / cronIntervalMs) + 1) * cronIntervalMs;
    // A quarter of the configured match, with a one-minute preparation cap.
    const duration = durationMinutes * 60_000;
    this.preparationEndsAt = startedAt + (preparationSeconds === undefined ? Math.min(60_000, duration / 4) : preparationSeconds * 1000);
    this.endsAt = startedAt + duration;
    if (competitive && operational) this.competition = new CompetitionScoring(this.preparationEndsAt, this.endsAt);
    this.network = new VirtualNetwork(startedAt, operational, seed, difficulty, enterprise, commerce);
    if (commerce) this.detection = new Detection();
    this.incidents = (commerce ? commerceIncidents : enterprise ? enterpriseIncidents : incidentCatalog)
      .map((definition) => ({ definition, outcome: 'available', recovered: false }));
    if (dualHomed) this.network.enableDualHomedCollector();
    if (editableRouting) this.network.enableRouting();
    if (editableRouting && competitive && (dualHomed || kernelMaintenance || this.network.routedScenario)) this.network.enablePackages(kernelMaintenance);
    if (operational && !this.network.routedScenario) this.assignedObjective = 'account-activity';
    this.record(null, 'match', 'phase', 'info', 'Preparation started');
    for (const host of this.network.hosts.values()) {
      this.record(host.id, 'systemd', 'service', 'info', 'Virtual system started and initial units loaded');
    }
  }

  snapshot(): unknown {
    const teamOperations = this.operations.snapshot();
    return {
      version: this.competition ? 2 : 1, startedAt: this.startedAt, preparationEndsAt: this.preparationEndsAt,
      endsAt: this.endsAt, now: this.now, phase: this.phase,
      nextEventId: this.nextEventId, nextCronAt: this.nextCronAt,
      network: this.network.snapshot(), availability: this.availability.snapshot(),
      ...(this.network.commerce && { commerce: this.network.commerce.snapshot() }),
      ...(this.detection && { detection: this.detection.snapshot() }),
      ...(this.competition && { competition: this.competition.snapshot() }),
      ...((this.notes.blue.length || this.notes.red.length) > 0 && { teamNotes: this.notes }),
      ...(teamOperations && { teamOperations }),
      incidents: this.incidents.map(({ definition, ...state }) => [definition.id, state]),
      events: this.events,
      directories: [...this.directories].map(([id, tabs]) => [id, [...tabs]]),
      discovered: [...this.discovered].map(([id, hosts]) => [id, [...hosts]]),
      ...(this.observations.size > 0 && { playerObservations: [...this.observations] }),
      ...(this.blueRecovery && { blueRecovery: this.blueRecovery }),
      shells: [...this.shells].map(([id, tabs]) => [id, [...tabs].map(([base, shell]) => [
        base, { host: shell.host.id, user: shell.user.name, cwd: shell.cwd, role: shell.role, port: shell.port, address: shell.address },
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
      false, false, false, config.scenario === 'corporate-enterprise', config.scenario === 'e-commerce');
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
        if (match.network.routedScenario && players.get(id)?.role === 'red' && !match.network.publicExerciseHost(device)) {
          throw new Error('Invalid Enterprise discovery');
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
          observations.exposures.some(({ from, deviceId, at, targetAddress }) =>
            !validDevice(from) || !validDevice(deviceId) || !validAt(at) || !validAddress(deviceId, targetAddress)) ||
          observations.probes.some(({ from, to, at, sourceAddress, targetAddress }) =>
            !validDevice(from) || !validDevice(to) || from === to || !validAt(at) ||
            !validAddress(from, sourceAddress) || !validAddress(to, targetAddress))) {
        throw new Error('Invalid player observations');
      }
      match.observations.set(id, observations);
    }
    if (state.blueRecovery && !match.guided) throw new Error('Invalid guided recovery');
    match.blueRecovery = state.blueRecovery;
    for (const [id, tabs] of checkedMap(state.shells)) {
      const restored = new Map<string, RemoteShell>();
      if (!players.has(id) || (!match.operational && tabs.length)) throw new Error('Invalid virtual shell owner');
      for (const [context, shell] of checkedMap(tabs)) {
        const base = match.baseDeviceId(id, context);
        const host = match.network.getHost(shell.host);
        if (!host.ssh || players.get(id)?.role !== shell.role ||
            (shell.role === 'red' && (match.network.routedScenario || base !== workstation || host.id !== 'web-01' || state.phase === 'preparation')) ||
            (shell.role === 'blue' && (base === workstation || !match.knows(id, 'blue', base))) ||
            !match.network.sshSessionAvailable(base, host, shell.port, shell.address)) {
          throw new Error('Invalid virtual shell context');
        }
        restored.set(context, { base: match.network.getHost(base), host, user: host.ssh.account(shell.user),
          cwd: shell.cwd, role: shell.role, port: shell.port, address: shell.address });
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
    if (this.phase === 'preparation') return Math.min(this.preparationEndsAt, cron, boot);
    return Math.min(this.endsAt, cron, boot, this.nextShopVisit, this.accessExhaustionAt ?? Infinity, ...this.incidents.flatMap((incident) =>
      incident.outcome === 'pending' ? [incident.resolvesAt!] : []));
  }

  private get nextShopVisit() {
    const shop = this.network.commerce;
    if (!shop) return Infinity;
    const due = shopAttemptAt(this.preparationEndsAt, this.endsAt, shop.snapshot().attempts + 1);
    return due < this.endsAt ? due : Infinity;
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
      this.measure(deadline);
      changed = true;
      for (const [id, kernel] of this.network.kernels) {
        if (kernel.deadline === deadline) this.finishReboot(this.network.getHost(id), kernel);
      }
      if (this.phase === 'attack' && deadline === this.nextShopVisit) this.runShopVisit();
      if (this.operational && deadline === this.nextCronAt) {
        this.nextCronAt += cronIntervalMs;
        if (deadline !== this.endsAt) this.runScheduledReport();
      }
      if (this.phase === 'preparation' && deadline === this.preparationEndsAt) {
        this.phase = 'attack';
        this.record(null, 'match', 'phase', 'info', 'Attack phase started');
        this.creditVerifiedPatch();
        this.creditVerifiedKernel();
      } else {
        if (deadline === this.accessExhaustionAt) this.finishAccessReview(deadline);
        for (const incident of this.incidents) {
          if (incident.outcome === 'pending' && incident.resolvesAt! <= deadline) {
            incident.outcome = 'completed';
            const event = this.recordObjective(incident, 'Objective completed after the response window', 'red');
            this.competition?.award(incident.definition.id, 'objective', event);
          }
        }
        if (deadline === this.endsAt) {
          for (const incident of this.incidents) {
            if (incident.outcome === 'pending') {
              incident.outcome = 'expired';
              this.recordObjective(incident, 'Match ended before the response window elapsed');
            }
          }
          if (this.network.commerce) this.record('employee-01', 'shop-probe', 'service', 'info',
            this.network.commerce.orderSummary().replace(/\n/g, ' · '));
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
    const result = this.network.commerce!.run(this.network, this.now);
    if (!result) return;
    const messages = {
      'checkout-unavailable': 'Synthetic customer could not complete checkout',
      'notification-unavailable': 'Synthetic order committed; notification delivery failed',
      delivered: 'Synthetic order committed and notification delivered',
    };
    this.record('employee-01', 'shop-probe', 'service', result === 'delivered' ? 'info' : 'warning', messages[result]);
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
    entries.push({ command, result: { ...result, output } });
    if (entries.length > terminalHistoryLimit) entries.shift();
  }

  get guided() {
    return this.operational && (this.difficulty === 'beginner' || this.difficulty === 'intermediate');
  }

  get guidanceRecoveryVerified() { return this.blueRecovery === 'verified'; }

  detectionAlerts() { return this.detection?.views(); }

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
    this.shells.delete(playerId);
    this.terminalSessions.delete(playerId);
    this.terminalHistory.delete(playerId);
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
    const journalEvidence = new Set<string>();
    const context: TerminalContext = {
      cwd: this.cwd(playerId, session), host, network: this.network, now: this.now, user: shell?.user,
      log: (unit) => {
        if (this.operational && role !== 'blue' && host.id !== workstation) throw new CommandError('Journal access denied');
        const events = this.journalEvents(host.id, unit);
        if (this.guided && role === 'blue') {
          for (const event of events.filter(({ severity }) => severity !== 'info')) journalEvidence.add(formatJournalEntry(event));
        }
        return events.map(formatJournalEntry).join('\n');
      },
      service: (operation, unit) => this.manageService(host.id, operation, unit),
      portalConfig: ([operation]) => this.managePortal(host.id, operation),
      ...(this.operational && {
        observeEnvironment: () => this.completeStep(playerId, 'environment'),
        observeServiceCheck: (unit) => {
          const required = this.network.required.find(({ id }) => id === host.id + '/' + unit);
          if (!this.guided || role !== 'blue' || !required) return;
          this.completeStep(playerId, 'service');
          if (this.blueRecovery === 'pending' && this.network.requiredAvailable(required.from, required.id) &&
              this.incidents.some(({ recovered, definition }) => recovered && definition.deviceId === host.id)) {
            this.blueRecovery = 'verified';
          }
        },
        access: {
          login: (target, identity, port) => this.login(playerId, role!, base, session, target, identity, port),
          logout: () => this.logout(playerId, session),
          probe: (target, protocol, allowed, address) => {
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
            this.logConnection(host, target, protocol, protocol === 'icmp' ? 0 : 80, undefined, address);
          },
          dnsProbe: (target, transport, address) => this.logConnection(host, target, 'dns', 53, transport, address),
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
          canElevate: (name) => role === 'blue' || (!!shell && ['systemctl', 'portalctl'].includes(name)),
          canProbe: (target) => role === 'blue' ? target.id !== workstation : target.id === workstation || this.network.publicExerciseHost(target.id),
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
    if (result.exitCode === 0 && journalEvidence.size && result.output.split('\n').some((line) => journalEvidence.has(line))) {
      this.completeStep(playerId, 'evidence');
    }
    if (before) this.competition?.trackOutages(before, this.availability.status(this.network),
      role === 'blue' && !(requiredReboot && kernel?.deadline !== undefined));
    if (before && this.network.routedScenario) this.recordServiceChanges(before);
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

  private discover(playerId: string, role: Role, host: Host) {
    if (host.id === workstation || (role === 'red' && !this.network.publicExerciseHost(host.id))) return;
    let known = this.discovered.get(playerId);
    if (!known) this.discovered.set(playerId, known = new Set());
    known.add(host.id);
    if (role === 'red') this.completeStep(playerId, 'discovery');
  }

  private login(playerId: string, role: Role, base: Host, session: string, target: string, identity: string, port: number) {
    if (this.network.routedScenario && role === 'red') {
      throw new CommandError(this.network.enterprise ? 'SSH access is reserved for Enterprise Operations' : 'SSH access is reserved for Shop Operations');
    }
    if (this.shells.get(playerId)?.has(session)) throw new CommandError('Exit the current virtual SSH session first');
    if (role === 'red' && this.phase !== 'attack') throw new CommandError('Virtual remote access opens in Attack');
    if (!['release-card', 'support-card', 'ops-card'].includes(identity) || (role === 'red' && identity === 'ops-card')) {
      throw new CommandError('No such virtual identity card');
    }
    const [name, address] = target.split('@');
    let endpoint: ReturnType<VirtualNetwork['resolveEndpoint']>;
    try {
      endpoint = this.network.resolveEndpoint(base.id, address,
        (server, transport, destination) => this.logConnection(base, server, 'dns', 53, transport, destination));
    }
    catch (error) {
      if (!(error instanceof CommandError)) throw error;
      throw new CommandError('ssh: Virtual connection unavailable');
    }
    const { host: remote, address: destination } = endpoint;
    const unit = this.network.services.get(remote.id + '/sshd');
    if (remote.id === workstation || (role === 'red' && remote.id !== 'web-01')) {
      throw new CommandError('ssh: Virtual connection unavailable');
    }
    this.logConnection(base, remote, 'ssh', port, 'tcp', destination);
    if (role === 'red' && unit?.port === port && this.isAccessEndpointOnline(remote) &&
        accessRoutes.some(({ user, card }) => user === name && card === identity)) {
      this.attemptedAccessRoutes.add(identity);
    }
    if (!unit || unit.port !== port || !this.network.available(base.id, unit.id, destination)) {
      throw new CommandError('ssh: Virtual connection unavailable');
    }
    this.discover(playerId, role, remote);
    const user = remote.ssh?.authenticate(name, identity);
    const source = this.network.sourceAddress(base.id, remote, destination) ?? base.interfaces[0].address;
    if (!user) {
      this.record(remote.id, 'sshd', 'service', 'warning', `Authentication refused for ${name} from ${source}`);
      if (this.network.available(remote.id, remote.id + '/auditd')) {
        this.record(remote.id, 'auditd', 'incident', 'warning', `sshd authentication policy denied a login from ${source}`);
      }
      throw new CommandError('ssh: Permission denied');
    }
    let tabs = this.shells.get(playerId);
    if (!tabs) this.shells.set(playerId, tabs = new Map());
    tabs.set(session, { base, host: remote, user, cwd: user.home, role, port,
      ...((this.network.editableRouting || destination !== remote.interfaces[0].address) && { address: destination }) });
    this.record(remote.id, 'sshd', 'service', 'info', `Session opened for ${user.name} from ${source}`);
    return `Connected to ${remote.id} as ${user.name}`;
  }

  private logout(playerId: string, baseId: string) {
    const tabs = this.shells.get(playerId);
    const session = tabs?.get(baseId);
    if (!session) throw new CommandError('No virtual SSH session');
    tabs!.delete(baseId);
    this.record(session.host.id, 'sshd', 'service', 'info', `Session closed for ${session.user.name}`);
    return 'Virtual SSH session closed';
  }

  private closeUnreachableShells() {
    for (const [id, tabs] of this.shells) {
      for (const [base, session] of tabs) {
        if (!this.network.sshSessionAvailable(session.base.id, session.host, session.port, session.address)) this.logout(id, base);
      }
    }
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
    if (!this.allAccessRoutesBlocked()) return;
    this.incidents[1].outcome = 'exhausted';
    this.assignedObjective = deadline < this.endsAt && this.incidents[2].outcome === 'available' ? 'config-drift' : undefined;
    this.objectiveNotice = this.assignedObjective
      ? 'Current objective exhausted. A new objective was assigned. Remaining match time is unchanged.'
      : 'Current objective exhausted. No further objective was assigned.';
    const event = this.recordObjective(this.incidents[1], 'All attempted access routes were blocked by verified defenses', 'blue');
    this.competition?.award('account-activity', 'prevention', event);
  }

  private logConnection(source: Host, target: Host, protocol: ProbeProtocol, port: number,
    transport: Transport = protocol === 'icmp' ? 'icmp' : 'tcp', address = target.interfaces[0].address) {
    const origin = this.network.sourceAddress(source.id, target, address) ?? source.interfaces[0].address;
    for (const { host, direction, allowed } of this.network.firewallDecision(source.id, target, protocol, port, transport, address)) {
      if (host !== workstation) this.record(host, 'ufw', 'service', allowed ? 'info' : 'warning',
        `[UFW ${allowed ? 'ALLOW' : 'BLOCK'}] ${direction} SRC=${origin} DST=${address} PORT=${port || 'ICMP'} PROTO=${transport.toUpperCase()}`);
    }
  }

  private admin(host: Host, role: Role, playerId: string, user: Account, operation: string, args: string[]) {
    const [action, value, extra] = args;
    const root = user.uid === 0;
    const kernel = role === 'blue' ? this.network.kernels.get(host.id) : undefined;
    if (operation === 'exercisectl') return this.network.commerce
      ? this.requestShopDrill(host, role, playerId, args) : this.requestEnterpriseExercise(host, role, playerId, args);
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
      const active = [...this.shells.values()].flatMap((tabs) =>
        [...tabs.values()].filter((session) => session.host === host));
      if (action === 'list' && args.length === 1) return active.map(({ user }) => user.name).join('\n');
      if (action === 'disconnect' && args.length === 2) {
        for (const [id, tabs] of this.shells) {
          for (const [base, session] of tabs) if (session.host === host && session.user.name === value) this.logout(id, base);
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
        (operation === 'usermod' && action === '-g' && args.length === 3)) {
      const name = extra ?? value;
      host.ssh!.change(name, action === '-g' ? action : action.toUpperCase(), value, this.now);
      this.record(host.id, 'sshd', 'service', 'info', `Account policy updated for ${name}`);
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
    if (this.network.routedScenario) {
      for (const incident of this.incidents) {
        if (incident.recovered || !['pending', 'completed'].includes(incident.outcome) || !incident.definition.recovered(this.network)) continue;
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
      if (!rule.success) throw new CommandError('Unknown detection rule');
      detection.setEnabled(rule.data, verb === 'enable');
      this.record(host.id, 'detectctl', 'defense', 'info', 'Detection rule ' + rule.data + ' set to ' + verb);
      return 'Detection rule updated';
    }
    throw new CommandError('Unsupported detection operation or alert unavailable');
  }

  private recordServiceChanges(before: ReturnType<Availability['status']>) {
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
    if (!definition.canApply(this.network)) throw new CommandError('Exercise prerequisites are currently unmet');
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
          incident.recovered || !incident.definition.recovered(this.network)) continue;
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
    const collected = deviceId !== null && !privateEvent && (this.operational
      ? this.network.forwardingStatus(deviceId) === 'connected'
      : this.network.available(deviceId, collector));
    const event: JournalEntry = { id: this.nextEventId++, at: this.now, deviceId, unit, kind, severity,
      message, collected, ...(privateEvent && { private: true }), ...(team && this.competition && { team }) };
    this.events.push(event);
    if (this.events.length > debriefEventLimit) this.events.shift();
    if (deviceId && !privateEvent) {
      this.updateSyslog(deviceId);
      if (collected && deviceId !== 'soc-01') this.updateSyslog('soc-01');
    }
    const alert = this.detection?.observe(event);
    if (alert) this.record('soc-01', 'detection', 'incident', alert.severity, `Alert #${alert.id} · ${alert.rule}`);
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

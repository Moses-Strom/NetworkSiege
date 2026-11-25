import type { GameplayPhase, IncidentId, MatchConfig, Role, SimulationAction, SimulationEvent, TeamNote, TerminalResult } from '../../../shared';
import { EventSeveritySchema, teamNoteActionSchema, teamNoteLimit } from '../../../shared';
import { z } from 'zod';
import { Account, CommandError, operator } from './filesystem';
import { Transport } from './firewall';
import { incidentCatalog, IncidentState } from './incidents';
import { collector, forwardingConfig, Host, portal, ProbeProtocol, VirtualNetwork, workstation } from './network';
import { Availability, CompetitionScoring } from './scoring';
import { checkedMap, checkKeys, playerId, portNumber, timestamp, virtualPath } from './snapshotValidation';
import { interpret, TerminalContext } from './terminal';

export const responseWindowMs = 20_000;
export const debriefEventLimit = 200;
type JournalEntry = SimulationEvent & { collected: boolean; private?: true };
type GameplayAction = Exclude<SimulationAction, { kind: 'note' }>;
type RemoteShell = { base: Host; host: Host; user: Account; cwd: string; role: Role; port: number };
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
const storedNote = teamNoteActionSchema.omit({ kind: true }).extend({
  authorId: playerId, authorName: z.string().trim().min(1).max(64), at: timestamp,
});
const noteList = z.array(storedNote).max(teamNoteLimit);
const snapshotSchema = z.object({
  version: z.union([z.literal(1), z.literal(2)]),
  startedAt: timestamp, preparationEndsAt: timestamp, endsAt: timestamp, now: timestamp,
  phase: z.enum(['preparation', 'attack', 'ended']),
  nextEventId: z.number().int().positive().safe(), nextCronAt: timestamp,
  network: z.unknown(), availability: z.unknown(),
  competition: z.unknown().optional(),
  teamNotes: z.object({ blue: noteList, red: noteList }).strict().optional(),
  incidents: keyed(incidentId, z.object({ outcome, recovered: z.boolean(), resolvesAt: timestamp.optional() }).strict()),
  events: z.array(z.object({
    id: z.number().int().positive().safe(), at: timestamp, deviceId: deviceId.nullable(),
    unit: z.string(), kind: z.enum(['phase', 'service', 'incident', 'defense', 'objective']),
    severity: EventSeveritySchema, message: z.string(), collected: z.boolean(), private: z.literal(true).optional(),
    team: z.enum(['red', 'blue']).optional(),
  }).strict()).min(1).max(debriefEventLimit),
  directories: keyed(playerId, keyed(deviceId, virtualPath)),
  discovered: keyed(playerId, z.array(deviceId)),
  shells: keyed(playerId, keyed(deviceId, z.object({
    host: deviceId, user: z.string(), cwd: virtualPath, role: z.enum(['red', 'blue']), port: portNumber,
  }).strict())),
  attemptedAccessRoutes: z.array(z.enum(['support-card', 'release-card'])).max(2),
  accessExhaustionAt: timestamp.optional(),
  assignedObjective: incidentId.optional(), objectiveNotice: z.string().optional(),
  redStoppedUnits: z.array(z.string()),
}).strict();

export class SimulationMatch {
  readonly network: VirtualNetwork;
  readonly availability = new Availability();
  readonly competition?: CompetitionScoring;
  readonly incidents: IncidentState[] = incidentCatalog.map((definition) => ({
    definition, outcome: 'available', recovered: false
  }));
  readonly events: JournalEntry[] = [];
  readonly preparationEndsAt: number;
  readonly endsAt: number;
  phase: GameplayPhase = 'preparation';
  now: number;
  private nextEventId = 1;
  private nextCronAt: number;
  private readonly directories = new Map<string, Map<string, string>>();
  private readonly discovered = new Map<string, Set<string>>();
  private readonly shells = new Map<string, Map<string, RemoteShell>>();
  private readonly attemptedAccessRoutes = new Set<string>();
  private readonly notes: Record<'red' | 'blue', TeamNote[]> = { red: [], blue: [] };
  private actingTeam?: 'blue' | 'red';
  private accessExhaustionAt?: number;
  assignedObjective?: IncidentId;
  objectiveNotice?: string;

  constructor(readonly startedAt: number, durationMinutes: number, readonly difficulty: MatchConfig['difficulty'],
    readonly operational = false, seed = '', preparationSeconds?: number, competitive = false) {
    this.now = startedAt;
    this.nextCronAt = (Math.floor(startedAt / cronIntervalMs) + 1) * cronIntervalMs;
    // A quarter of the configured match, with a one-minute preparation cap.
    const duration = durationMinutes * 60_000;
    this.preparationEndsAt = startedAt + (preparationSeconds === undefined ? Math.min(60_000, duration / 4) : preparationSeconds * 1000);
    this.endsAt = startedAt + duration;
    if (competitive && operational) this.competition = new CompetitionScoring(this.preparationEndsAt, this.endsAt);
    this.network = new VirtualNetwork(startedAt, operational, seed, difficulty);
    if (operational) this.assignedObjective = 'account-activity';
    this.record(null, 'match', 'phase', 'info', 'Preparation started');
    for (const host of this.network.hosts.values()) {
      this.record(host.id, 'systemd', 'service', 'info', 'Virtual system started and initial units loaded');
    }
  }

  snapshot(): unknown {
    return {
      version: this.competition ? 2 : 1, startedAt: this.startedAt, preparationEndsAt: this.preparationEndsAt,
      endsAt: this.endsAt, now: this.now, phase: this.phase,
      nextEventId: this.nextEventId, nextCronAt: this.nextCronAt,
      network: this.network.snapshot(), availability: this.availability.snapshot(),
      ...(this.competition && { competition: this.competition.snapshot() }),
      ...((this.notes.blue.length || this.notes.red.length) > 0 && { teamNotes: this.notes }),
      incidents: this.incidents.map(({ definition, ...state }) => [definition.id, state]),
      events: this.events,
      directories: [...this.directories].map(([id, tabs]) => [id, [...tabs]]),
      discovered: [...this.discovered].map(([id, hosts]) => [id, [...hosts]]),
      shells: [...this.shells].map(([id, tabs]) => [id, [...tabs].map(([base, shell]) => [
        base, { host: shell.host.id, user: shell.user.name, cwd: shell.cwd, role: shell.role, port: shell.port },
      ])]),
      attemptedAccessRoutes: [...this.attemptedAccessRoutes],
      accessExhaustionAt: this.accessExhaustionAt,
      assignedObjective: this.assignedObjective, objectiveNotice: this.objectiveNotice,
      redStoppedUnits: [...this.redStoppedUnits],
    };
  }

  static restore(value: unknown, config: MatchConfig, players: ReadonlyMap<string, { role: Role | null }>) {
    const state = snapshotSchema.parse(value);
    const match = new SimulationMatch(state.startedAt, config.durationMinutes, config.difficulty,
      config.ruleset !== 'classic', config.seed, config.preparationSeconds, state.version === 2);
    if ((state.competition !== undefined) !== !!match.competition ||
        (state.version === 2 && !match.competition) || (state.teamNotes && !match.competition)) {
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
    match.availability.restore(state.availability, match.network, Math.max(0, state.now - match.preparationEndsAt));
    match.competition?.restore(state.competition, match.availability.status(match.network), state.now, match.eventVersion);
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
    for (const [id, tabs] of checkedMap(state.directories)) {
      if (!players.has(id)) throw new Error('Invalid directory owner');
      for (const [base] of tabs) match.network.getHost(base);
      match.directories.set(id, checkedMap(tabs));
    }
    for (const [id, devices] of checkedMap(state.discovered)) {
      if (!players.has(id)) throw new Error('Invalid discovery owner');
      for (const device of devices) match.network.getHost(device);
      match.discovered.set(id, new Set(devices));
    }
    for (const [id, tabs] of checkedMap(state.shells)) {
      const restored = new Map<string, RemoteShell>();
      if (!players.has(id) || (!match.operational && tabs.length)) throw new Error('Invalid virtual shell owner');
      for (const [base, shell] of checkedMap(tabs)) {
        const host = match.network.getHost(shell.host);
        if (!host.ssh || players.get(id)?.role !== shell.role ||
            (shell.role === 'red' && (base !== workstation || host.id !== 'web-01' || state.phase === 'preparation')) ||
            (shell.role === 'blue' && (base === workstation || !match.knows(id, 'blue', base))) ||
            !match.network.sshSessionAvailable(base, host, shell.port)) {
          throw new Error('Invalid virtual shell context');
        }
        restored.set(base, { base: match.network.getHost(base), host, user: host.ssh.account(shell.user),
          cwd: shell.cwd, role: shell.role, port: shell.port });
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
    if (this.phase === 'preparation') return Math.min(this.preparationEndsAt, cron);
    return Math.min(this.endsAt, cron, this.accessExhaustionAt ?? Infinity, ...this.incidents.flatMap((incident) =>
      incident.outcome === 'pending' ? [incident.resolvesAt!] : []));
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
      if (this.operational && deadline === this.nextCronAt) {
        this.nextCronAt += cronIntervalMs;
        if (deadline !== this.endsAt) this.runScheduledReport();
      }
      if (this.phase === 'preparation' && deadline === this.preparationEndsAt) {
        this.phase = 'attack';
        this.record(null, 'match', 'phase', 'info', 'Attack phase started');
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

  cwd(playerId: string, deviceId: string) {
    return this.shells.get(playerId)?.get(deviceId)?.cwd ?? this.directories.get(playerId)?.get(deviceId) ?? operator.home;
  }

  knows(playerId: string, role: Role, id: string) {
    if (role === 'red' && id === workstation) return true;
    if (role === 'blue' && ['web-01', 'soc-01'].includes(id)) return true;
    return this.discovered.get(playerId)?.has(id) ?? false;
  }

  console(playerId: string, deviceId: string) {
    const shell = this.shells.get(playerId)?.get(deviceId);
    return { user: shell?.user.name ?? operator.name, cwd: this.cwd(playerId, deviceId),
      ...(shell && { host: shell.host.id }) };
  }

  forgetPlayer(playerId: string) {
    this.directories.delete(playerId);
    this.discovered.delete(playerId);
    this.shells.delete(playerId);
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
    if (action.kind === 'incident') {
      if (this.operational) throw new CommandError('Operational objectives require a virtual terminal');
      if (role !== 'red') throw new CommandError('Exercise events are reserved for the red team');
      if (this.phase !== 'attack') throw new CommandError('Exercise events open in Attack');
      this.applyIncident(action.incidentId);
      return;
    }
    if (this.operational) {
      if ((role !== 'blue' && role !== 'red') || (role === 'red' && action.deviceId !== workstation) ||
          (role === 'blue' && (action.deviceId === workstation || !this.knows(playerId, role, action.deviceId)))) {
        throw new CommandError('Virtual console access denied');
      }
    } else if (role !== 'blue') throw new CommandError('Virtual terminals are reserved for the blue team');
    const base = this.network.getHost(action.deviceId);
    const shell = this.shells.get(playerId)?.get(base.id);
    const host = shell?.host ?? base;
    if (!host.online) throw new CommandError('Virtual device is offline');
    const context: TerminalContext = {
      cwd: this.cwd(playerId, base.id), host, network: this.network, now: this.now, user: shell?.user,
      log: (unit) => {
        if (this.operational && role !== 'blue' && host.id !== workstation) throw new CommandError('Journal access denied');
        return this.journal(host.id, unit);
      },
      service: (operation, unit) => this.manageService(host.id, operation, unit),
      portalConfig: ([operation]) => this.managePortal(host.id, operation),
      ...(this.operational && {
        access: {
          login: (target, identity, port) => this.login(playerId, role!, base, target, identity, port),
          logout: () => this.logout(playerId, base.id),
          probe: (target, protocol, allowed) => {
            if (allowed) this.discover(playerId, role!, target);
            this.logConnection(host, target, protocol, protocol === 'icmp' ? 0 : 80);
          },
          dnsProbe: (target, transport) => this.logConnection(host, target, 'dns', 53, transport),
          discover: (target) => this.discover(playerId, role!, target),
          admin: (operation, args, user) => this.admin(host, role!, playerId, user, operation, args),
          canElevate: (name) => role === 'blue' || (!!shell && ['systemctl', 'portalctl'].includes(name)),
          canProbe: (target) => role === 'blue' ? target.id !== workstation : [workstation, 'web-01'].includes(target.id),
          fileEdited: (path) => {
            if (role === 'blue' && ['/etc/ssh/sshd_config', '/etc/sudoers', forwardingConfig].includes(path)) {
              this.record(host.id, path === forwardingConfig ? 'journal-forwarding' : 'sshd',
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
    const result = interpret(context, action.command);
    if (before) this.competition?.trackOutages(before, this.availability.status(this.network), role === 'blue');
    if (result.exitCode === 0 && context.cwd !== this.cwd(playerId, base.id) &&
        this.shells.get(playerId)?.get(base.id) === shell) {
      if (shell) shell.cwd = context.cwd;
      else {
        let directories = this.directories.get(playerId);
        if (!directories) this.directories.set(playerId, directories = new Map());
        directories.set(base.id, context.cwd);
      }
    }
    if (this.operational) {
      this.closeUnreachableShells();
      this.updateOperationalObjectives(role === 'blue' && result.exitCode === 0);
      this.reviewAccess();
    } else this.evaluateRecovery();
    return result;
  }

  private discover(playerId: string, role: Role, host: Host) {
    if (host.id === workstation || (role === 'red' && host.id !== 'web-01')) return;
    let known = this.discovered.get(playerId);
    if (!known) this.discovered.set(playerId, known = new Set());
    known.add(host.id);
  }

  private login(playerId: string, role: Role, base: Host, target: string, identity: string, port: number) {
    if (this.shells.get(playerId)?.has(base.id)) throw new CommandError('Exit the current virtual SSH session first');
    if (role === 'red' && this.phase !== 'attack') throw new CommandError('Virtual remote access opens in Attack');
    if (!['release-card', 'support-card', 'ops-card'].includes(identity) || (role === 'red' && identity === 'ops-card')) {
      throw new CommandError('No such virtual identity card');
    }
    const [name, address] = target.split('@');
    let remote: Host;
    try {
      remote = this.network.resolveTarget(base.id, address,
        (server, transport) => this.logConnection(base, server, 'dns', 53, transport));
    }
    catch (error) {
      if (!(error instanceof CommandError)) throw error;
      throw new CommandError('ssh: Virtual connection unavailable');
    }
    const unit = this.network.services.get(remote.id + '/sshd');
    if (remote.id === workstation || (role === 'red' && remote.id !== 'web-01')) {
      throw new CommandError('ssh: Virtual connection unavailable');
    }
    this.logConnection(base, remote, 'ssh', port);
    if (role === 'red' && unit?.port === port && this.isAccessEndpointOnline(remote) &&
        accessRoutes.some(({ user, card }) => user === name && card === identity)) {
      this.attemptedAccessRoutes.add(identity);
    }
    if (!unit || unit.port !== port || !this.network.available(base.id, unit.id)) {
      throw new CommandError('ssh: Virtual connection unavailable');
    }
    this.discover(playerId, role, remote);
    const user = remote.ssh?.authenticate(name, identity);
    const source = base.interfaces[0].address;
    if (!user) {
      this.record(remote.id, 'sshd', 'service', 'warning', `Authentication refused for ${name} from ${source}`);
      if (this.network.available(remote.id, remote.id + '/auditd')) {
        this.record(remote.id, 'auditd', 'incident', 'warning', `sshd authentication policy denied a login from ${source}`);
      }
      throw new CommandError('ssh: Permission denied');
    }
    let tabs = this.shells.get(playerId);
    if (!tabs) this.shells.set(playerId, tabs = new Map());
    tabs.set(base.id, { base, host: remote, user, cwd: user.home, role, port });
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
        if (!this.network.sshSessionAvailable(session.base.id, session.host, session.port)) this.logout(id, base);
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
    transport: Transport = protocol === 'icmp' ? 'icmp' : 'tcp') {
    for (const { host, direction, allowed } of this.network.firewallDecision(source.id, target, protocol, port, transport)) {
      if (host !== workstation) this.record(host, 'ufw', 'service', allowed ? 'info' : 'warning',
        `[UFW ${allowed ? 'ALLOW' : 'BLOCK'}] ${direction} SRC=${source.interfaces[0].address} DST=${target.interfaces[0].address} PORT=${port || 'ICMP'} PROTO=${transport.toUpperCase()}`);
    }
  }

  private admin(host: Host, role: Role, playerId: string, user: Account, operation: string, args: string[]) {
    const [action, value, extra] = args;
    const root = user.uid === 0;
    if (operation === 'systemctl') {
      const unit = value === 'ssh' ? 'sshd' : value;
      if (action === 'status') return this.manageService(host.id, action, unit);
      if (!root || (role === 'red' && (host.id !== 'web-01' || !['nginx', 'portal-auth'].includes(unit) || action !== 'stop'))) {
        throw new CommandError('Service administration denied');
      }
      if (unit === 'sshd' && ['start', 'restart', 'reload'].includes(action)) {
        const service = this.network.service(host.id + '/sshd');
        if (action === 'reload' && service.startedAt === null) throw new CommandError('ssh.service is inactive');
        if (action === 'start' && service.startedAt !== null) return '';
        service.port = host.ssh!.reload();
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
      return this.manageService(host.id, action, unit, user.name);
    }
    if (operation === 'portalctl') {
      if (role === 'red') {
        if (this.phase !== 'attack' || this.network.portalAccess !== 'standard') throw new CommandError('Portal change denied');
        const local = host.id === 'web-01' && action === 'maintenance' && (user.name === 'release' || root) && args.length === 1;
        const remote = host.id === workstation && action === 'request-maintenance' && args.length === 2 &&
          this.knows(playerId, role, 'web-01') && this.network.resolveTarget(host.id, value,
            (server, transport) => this.logConnection(host, server, 'dns', 53, transport)).id === 'web-01' &&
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
    if (operation === 'resolverctl' && action === 'set' && args.length === 2) {
      this.network.setResolver(host.id, value, this.now);
      this.record(host.id, 'resolver', 'service', 'info', `Resolver updated to ${value}`);
      return '';
    }
    if (operation === 'ufw') {
      if (action === 'status' && (args.length === 1 || (args.length === 2 && value === 'verbose'))) {
        return host.firewall.status(value === 'verbose');
      }
      host.firewall.configure(args);
      this.record(host.id, 'ufw', 'service', 'info', `Firewall updated: ${args.join(' ')}`);
      return '';
    }
    if (operation === 'sshd' && action === '-t' && args.length === 1) {
      host.ssh!.validate();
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

  private updateOperationalObjectives(blueResponse = false) {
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
        if (blueResponse) this.competition?.award(incident.definition.id, 'remediation', event);
      }
    }
  }

  private readonly redStoppedUnits = new Set<string>();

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
      const available = this.network.available(device, service.id);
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
    return event;
  }

  private updateSyslog(host: string) {
    const fs = this.network.getHost(host).fs;
    fs.systemFile('/var/log/syslog', this.journal(host), this.now, this.operational ? 0o640 : 0o644);
    if (this.operational) fs.systemFile('/var/log/auth.log', this.journal(host, 'sshd'), this.now, 0o640);
  }

  private journal(host: string, unit?: string) {
    return this.events.filter((event) => !event.private && (!unit || event.unit === unit) &&
      (event.deviceId === host || (host === 'soc-01' && event.collected)))
      .slice(-35).map((event) =>
        `${new Date(event.at).toISOString()} ${event.deviceId} ${event.unit}: ${event.message}`)
      .join('\n');
  }
}

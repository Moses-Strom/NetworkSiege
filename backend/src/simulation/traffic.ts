import { z } from 'zod';
import { terminalOutputLimit } from '../../../shared';
import type { TrafficEvidence, TrafficObservation } from '../../../shared';
import { CommandError } from './filesystem';
import type { Host } from './network';
import { ipv4 } from './routing';
import { playerId, timestamp } from './snapshotValidation';

const positiveId = z.number().int().positive().safe();
const address = z.string().refine((value) => ipv4(value) !== undefined &&
  /^(192\.0\.2|198\.51\.100|203\.0\.113)\./.test(value));
const port = z.number().int().min(0).max(65535);
const host = z.string().min(1).max(32);
const endpoint = z.object({ host, address, port, iface: host }).strict();
const vantage = z.object({ host, iface: host, segment: host, direction: z.enum(['in', 'out']) }).strict();
export const virtualName = /^[a-z0-9](?:[a-z0-9.-]{0,126}[a-z0-9])?$/i;
const trafficDetails = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('dns'), name: z.string().regex(virtualName), type: z.literal('A'),
    response: z.enum(['NOERROR', 'NXDOMAIN', 'NO_RESPONSE']), answer: address.optional(), ttl: z.literal(60).optional() }).strict(),
  z.object({ kind: z.literal('http'), method: z.enum(['GET', 'POST']), host: z.string().regex(virtualName),
    path: z.enum(['/', '/status', '/checkout', '/orders']), response: z.union([z.literal(200), z.literal(201), z.literal(404), z.literal(503)]).optional() }).strict(),
  z.object({ kind: z.literal('service'), operation: z.enum(['health-check', 'authentication', 'connect', 'delivery', 'forward']) }).strict(),
]);
const flowMetadata = z.object({
  id: positiveId, at: timestamp, source: endpoint, destination: endpoint,
  transport: z.enum(['tcp', 'udp', 'icmp']),
  application: z.enum(['dns', 'http', 'ssh', 'journal', 'auth', 'repository', 'database', 'inventory', 'mail', 'icmp']),
  status: z.enum(['completed', 'unavailable', 'denied']),
  owner: playerId.optional(), transaction: positiveId.optional(),
  sshAuthentication: z.enum(['accepted', 'refused']).optional(),
  service: z.string().max(64).regex(/^[\w-]+\/[\w-]+$/).optional(),
  details: trafficDetails.optional(),
  elapsedMs: z.number().int().min(1).max(1000).optional(),
  policyDenied: z.literal(true).optional(),
  packets: z.number().int().min(1).max(10), bytes: z.number().int().min(1).max(8192),
}).strict();
export const captureEvidenceSchema = flowMetadata.pick({ at: true, transport: true, application: true, status: true, details: true }).extend({
  source: address, destination: address, destinationPort: port,
}).strict();
const flowSchema = flowMetadata.extend({ path: z.array(vantage).max(4) });
const centralSchema = flowMetadata.omit({ owner: true }).extend({ sensor: vantage });
type Flow = z.infer<typeof flowSchema>;
type Central = z.infer<typeof centralSchema>;
export type TrafficApplication = Flow['application'];
export type TrafficStatus = Flow['status'];
export type TrafficContext = Pick<Flow, 'at' | 'owner' | 'transaction' | 'sshAuthentication' | 'details' | 'service'>;
export type TrafficPath = Flow['path'];
export type CollectedTraffic = { observation: TrafficObservation; sensor: string; changed: boolean; recovered: boolean };

export const trafficLimits = { capture: 128, monitoring: 64, command: 24, evidence: 12 };
const bounds = { capture: [16, 512], monitoring: [8, 256], command: [1, 48], evidence: [1, 48] } as const;
const retentionSchema = z.object({
  capture: z.number().int().min(bounds.capture[0]).max(bounds.capture[1]),
  monitoring: z.number().int().min(bounds.monitoring[0]).max(bounds.monitoring[1]),
}).strict();
export const maxTrafficEvidence = bounds.evidence[1];

export function trafficRetention(env: NodeJS.ProcessEnv = process.env) {
  function clamp(name: keyof typeof bounds, raw: string | undefined) {
    if (!raw || !/^\d+$/.test(raw)) return trafficLimits[name];
    const [minimum, maximum] = bounds[name];
    return Math.max(minimum, Math.min(maximum, Number(raw)));
  }
  return {
    capture: clamp('capture', env.SIEGE_TRAFFIC_FLOWS),
    monitoring: clamp('monitoring', env.SIEGE_TRAFFIC_COLLECTED),
    command: clamp('command', env.SIEGE_TRAFFIC_CAPTURE_ROWS),
    evidence: clamp('evidence', env.SIEGE_TRAFFIC_RED_EVIDENCE),
  };
}
export const captureUsage = 'tcpdump -i INTERFACE [-c COUNT] [tcp|udp|icmp] [[src|dst] host ADDRESS] [[src|dst] port PORT] [--since SECONDS] [--summary]';
export const trafficMetricsSchema = z.object({
  flows: z.number().int().nonnegative().safe(),
  forwarded: z.number().int().nonnegative().safe(),
  redCaptures: z.number().int().nonnegative().safe(),
  blueCaptures: z.number().int().nonnegative().safe(),
}).strict();
export const trafficSnapshot = z.object({
  version: z.literal(1), nextId: positiveId,
  flows: z.array(flowSchema).max(bounds.capture[1]), central: z.array(centralSchema).max(bounds.monitoring[1]),
  retention: retentionSchema.optional(),
  playerFlows: z.number().int().positive().safe().optional(),
  metrics: trafficMetricsSchema,
}).strict();
type TrafficSnapshot = z.infer<typeof trafficSnapshot>;

export const shopCorrelation = (id: number) => `SHOP-${id}`;

function view(flow: Omit<Flow, 'path'>, observer: z.infer<typeof vantage>, collected: boolean): TrafficObservation & { application: TrafficApplication } {
  const { at, source, destination, transport, application, status, packets, bytes } = flow;
  return { at, source: source.address, destination: destination.address, sourcePort: source.port,
    destinationPort: destination.port, transport, application, status, packets, bytes,
    encrypted: application === 'ssh', direction: observer.direction, interface: observer.iface,
    ...(flow.details && { details: flow.details }),
    ...(flow.elapsedMs && { elapsedMs: flow.elapsedMs }),
    ...(flow.sshAuthentication && { sshAuthentication: flow.sshAuthentication }),
    ...(collected && {
      sourceDevice: source.host, destinationDevice: destination.host, service: flow.service,
      ...(flow.policyDenied && { policyDenied: true as const }),
      correlation: flow.sshAuthentication ? `SSH-${flow.id}` : flow.transaction ? shopCorrelation(flow.transaction) : undefined,
    }) };
}

export class TrafficLedger {
  private state: TrafficSnapshot;

  constructor(readonly limits = trafficRetention()) {
    this.state = {
      version: 1, nextId: 1, flows: [], central: [], metrics: { flows: 0, forwarded: 0, redCaptures: 0, blueCaptures: 0 },
    };
    this.setRetention(limits.capture, limits.monitoring);
  }

  private setRetention(capture: number, monitoring: number) {
    if (capture !== trafficLimits.capture || monitoring !== trafficLimits.monitoring) {
      this.state.retention = { capture, monitoring };
    } else delete this.state.retention;
  }

  snapshot() { return this.state; }
  metrics() { return { ...this.state.metrics }; }

  restore(state: TrafficSnapshot, hosts: ReadonlyMap<string, Host>, startedAt: number, now: number) {
    const configured = ({ host: id, iface, segment }: { host: string; iface: string; segment?: string }) =>
      hosts.get(id)?.interfaces.some((item) => item.name === iface && (segment === undefined || item.segment === segment));
    const valid = (items: readonly (Flow | Central)[]) => items.every((flow, index) =>
      flow.id < state.nextId && flow.at >= startedAt && flow.at <= now &&
      (!index || (flow.id > items[index - 1].id && flow.at >= items[index - 1].at)) &&
      (flow.source.host === 'client' ? flow.source.iface === 'client' && flow.source.address === '203.0.113.254'
        : configured(flow.source)) && configured(flow.destination) &&
      ('path' in flow
        ? flow.path.every((hop) => configured(hop))
        : configured(flow.sensor)));
    const retained = state.retention ?? trafficLimits;
    if (!valid(state.flows) || !valid(state.central) || state.metrics.flows !== state.nextId - 1 ||
        (state.playerFlows ?? 0) > state.metrics.flows ||
        state.metrics.forwarded > state.metrics.flows ||
        state.central.length !== Math.min(retained.monitoring, state.metrics.forwarded) ||
        state.flows.length !== Math.min(retained.capture, state.metrics.flows) ||
        (state.flows.at(-1)?.id ?? 0) + 1 !== state.nextId) throw new Error('Invalid virtual traffic history');
    this.state = state;
    const capture = Math.min(retained.capture, this.limits.capture);
    const monitoring = Math.min(retained.monitoring, this.limits.monitoring);
    this.state.flows = state.flows.slice(-capture);
    this.state.central = state.central.slice(-monitoring);
    this.setRetention(capture, monitoring);
  }

  record(input: Omit<Flow, 'id' | 'packets' | 'bytes'>, sensor?: z.infer<typeof vantage>): CollectedTraffic | undefined {
    const id = this.state.nextId++;
    this.state.metrics.flows++;
    if (input.owner) this.state.playerFlows = (this.state.playerFlows ?? 0) + 1;
    const packets = input.status === 'unavailable' ? 1 : input.transport === 'tcp' ? 6 : 2;
    const elapsedMs = input.status === 'unavailable' ? 250 : 3 + input.path.length * 4 + (input.at % 7);
    const flow: Flow = { ...input, id, packets, bytes: packets * (input.transport === 'tcp' ? 96 : 64), elapsedMs };
    this.state.flows.push(flow);
    if (this.state.flows.length > this.limits.capture) this.state.flows.shift();
    const retainedFlows = this.state.metrics.flows > this.state.flows.length ? this.state.flows.length : this.limits.capture;
    if (!sensor) {
      this.setRetention(retainedFlows, this.state.retention?.monitoring ?? trafficLimits.monitoring);
      return;
    }
    const { path, owner, ...metadata } = flow;
    const previous = [...this.state.central].reverse().find((item) => item.sensor.host === sensor.host &&
      item.application === flow.application && item.source.address === flow.source.address &&
      item.destination.address === flow.destination.address && item.destination.port === flow.destination.port);
    this.state.central.push({ ...metadata, sensor });
    this.state.metrics.forwarded++;
    if (this.state.central.length > this.limits.monitoring) this.state.central.shift();
    this.setRetention(retainedFlows,
      this.state.metrics.forwarded > this.state.central.length ? this.state.central.length : this.limits.monitoring);
    return { observation: view(flow, sensor, true), sensor: sensor.host, changed: previous?.status !== flow.status,
      recovered: !!previous && previous.status !== 'completed' && flow.status === 'completed' };
  }

  monitoring() {
    return this.state.central.map((item, index, history) => {
      const refusal = item.sshAuthentication === 'refused';
      const pattern = (refusal || item.policyDenied) && history.slice(0, index).filter((previous) =>
        previous.at >= item.at - 30_000 && previous.application === item.application &&
        previous.source.address === item.source.address && previous.destination.address === item.destination.address &&
        previous.destination.port === item.destination.port &&
        (refusal ? previous.sshAuthentication === 'refused' : previous.policyDenied)).length >= 2
        ? refusal ? 'Repeated SSH refusals' as const : 'Repeated policy denials' as const
        : undefined;
      return { ...view(item, item.sensor, true), sensor: item.sensor.host,
        ...(pattern && { pattern }) };
    });
  }

  capture(current: Host, now: number, args: string[], red?: { playerId: string; passive?: boolean }, permitted?: (observation: Flow) => boolean):
    { output: string; observed: boolean; records?: TrafficEvidence[] } {
    const filter = captureFilter(args, this.limits.command);
    if (!current.interfaces.some(({ name, up, address }) => name === filter.iface && up !== false && address)) {
      throw new CommandError('Virtual interface unavailable on this console');
    }
    const matches: (TrafficObservation & { application: TrafficApplication })[] = [];
    for (let index = this.state.flows.length - 1; index >= 0 && matches.length < filter.count; index--) {
      const flow = this.state.flows[index];
      if (filter.seconds !== undefined && flow.at < now - filter.seconds * 1000) break;
      if ((red && !red.passive && flow.owner !== red.playerId) || (permitted && !permitted(flow))) continue;
      if ((filter.transport && filter.transport !== flow.transport) ||
          !filter.predicates.every((predicate) => predicate(flow))) continue;
      const observer = flow.path.find(({ host, iface, segment }) => host === current.id && iface === filter.iface &&
        current.interfaces.some((item) => item.name === iface && item.segment === segment && item.up !== false && !!item.address));
      if (observer) {
        matches.push(view(flow, observer, false));
      }
    }
    if (!matches.length) return { output: 'No matching virtual traffic observed.', observed: false };
    if (red) this.state.metrics.redCaptures++;
    else this.state.metrics.blueCaptures++;
    if (filter.summary) {
      const packets = matches.reduce((sum, flow) => sum + flow.packets, 0);
      const bytes = matches.reduce((sum, flow) => sum + flow.bytes, 0);
      const failures = matches.filter(({ status }) => status !== 'completed').length;
      return { output: `Virtual capture summary: ${matches.length} flow(s), ${packets} packets, ${bytes} bytes, ${failures} unsuccessful.`, observed: true };
    }
    let remaining = terminalOutputLimit;
    const records = matches.filter((row) => {
      remaining -= formatTraffic(row).length + 1;
      return remaining >= 0;
    }).reverse();
    return { output: records.map(formatTraffic).join('\n'), observed: true,
      records: records.map(({ at, source, destination, destinationPort, transport, application, status, details }) =>
        ({ at, source, destination, destinationPort, transport, application, status, ...(details && { details }) })) };
  }
}

function captureFilter(args: string[], limit: number) {
  const invalid = () => new CommandError(`Expected ${captureUsage}`);
  if (args[0] !== '-i' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,31}$/.test(args[1] ?? '')) throw invalid();
  const filter: { iface: string; count: number; transport?: Flow['transport']; seconds?: number; summary?: boolean;
    predicates: ((flow: Flow) => boolean)[] } = { iface: args[1], count: Math.min(10, limit), predicates: [] };
  const used = new Set<string>();
  for (let index = 2; index < args.length; index++) {
    const direction = args[index] === 'src' || args[index] === 'dst' ? args[index++] : undefined;
    const key = args[index];
    if (direction && key !== 'host' && key !== 'port') throw invalid();
    const protocol = key === 'tcp' || key === 'udp' || key === 'icmp';
    const option = protocol ? 'transport' : direction ? `${direction} ${key}` : key;
    if (used.has(option)) throw invalid();
    used.add(option);
    if (protocol) filter.transport = key as Flow['transport'];
    else if (key === '--summary') filter.summary = true;
    else if (key === 'host' || key === 'port') {
      const input = args[++index];
      if (key === 'host' ? !address.safeParse(input).success : !/^[1-9][0-9]{0,4}$/.test(input ?? '') || Number(input) > 65535) throw invalid();
      const matches = (item: Flow['source']) => key === 'host' ? item.address === input : item.port === Number(input);
      filter.predicates.push(({ source, destination }) => (direction !== 'dst' && matches(source)) || (direction !== 'src' && matches(destination)));
    } else if ((key === '-c' || key === '--since') && /^[1-9][0-9]{0,4}$/.test(args[index + 1] ?? '')) {
      const value = Number(args[++index]);
      if (key === '-c' && value <= limit) filter.count = value;
      else if (key === '--since' && value <= 3600) filter.seconds = value;
      else throw invalid();
    } else throw invalid();
  }
  return filter;
}

export function formatTraffic(flow: TrafficObservation) {
  const source = flow.sourcePort ? `${flow.source}:${flow.sourcePort}` : flow.source;
  const destination = flow.destinationPort ? `${flow.destination}:${flow.destinationPort}` : flow.destination;
  return `${new Date(flow.at).toISOString()} ${flow.direction} ${flow.transport.toUpperCase()} ${source} > ${destination} ` +
    `${flow.application.toUpperCase()} ${flow.status}${flow.encrypted ? ' (encrypted)' : ''} ${flow.packets} pkt ${flow.bytes} B` +
    (flow.correlation ? ` · ${flow.correlation}` : '') +
    (flow.sshAuthentication ? ` · ${flow.sshAuthentication}` : '') +
    (flow.elapsedMs ? ` · ${flow.elapsedMs} ms` : '') +
    (flow.details ? ` · ${formatTrafficDetails(flow.details)}` : '');
}

function formatTrafficDetails(details: NonNullable<TrafficObservation['details']>) {
  if (details.kind === 'dns') return `${details.type} ${details.name} ${details.response}` +
    (details.answer ? ` ${details.answer} TTL ${details.ttl}` : '');
  if (details.kind === 'http') return `${details.method} ${details.host}${details.path}` +
    (details.response ? ` ${details.response}` : '');
  return details.operation;
}

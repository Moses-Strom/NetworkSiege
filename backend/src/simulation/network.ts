import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { MatchConfig } from '../../../shared';
import { Account, CommandError, operator, root, VirtualFilesystem } from './filesystem';
import { Firewall, Transport } from './firewall';
import { VirtualSsh } from './ssh';
import { checkedMap, checkKeys, timestamp } from './snapshotValidation';

export interface Host {
  id: string;
  os: { family: string; name: string };
  online: boolean;
  interfaces: { name: string; address: string; segment: string }[];
  accounts: readonly Account[];
  fs: VirtualFilesystem;
  firewall: Firewall;
  ssh?: VirtualSsh;
}

export type ProbeProtocol = 'icmp' | 'http' | 'dns' | 'ssh';
type Protocol = ProbeProtocol | 'journal' | 'auth' | 'scenario-change' | 'local';
type PortTransport = Exclude<Transport, 'icmp'>;
type DnsProbe = (server: Host, transport: PortTransport) => void;
interface Service {
  id: string;
  deviceId: string;
  unit: string;
  protocol: Exclude<Protocol, 'icmp'>;
  port: number;
  startedAt: number | null;
  dependencies: string[];
}

export function serviceTransports(protocol: Service['protocol']): readonly PortTransport[] {
  if (protocol === 'local') return [];
  return protocol === 'dns' ? ['udp', 'tcp'] : ['tcp'];
}

interface Rule {
  from?: string;
  to?: string;
  protocol?: Protocol;
  allow: boolean;
}

export const portal = 'web-01/nginx';
export const authentication = 'web-01/portal-auth';
export const dns = 'dns-01/named';
export const collector = 'soc-01/systemd-journal-remote';
export const external = 'client';
export const workstation = 'red-01';
const resolverPath = '/etc/resolv.conf';
const defaultResolver = '198.51.100.53';
export const forwardingConfig = '/etc/journal-forwarding.conf';
const defaultCollector = '198.51.100.60';

function isFictionalAddress(address: string) {
  const match = /^(192\.0\.2|198\.51\.100|203\.0\.113)\.([1-9]\d{0,2})$/.exec(address);
  return !!match && Number(match[2]) <= 254;
}

const address = z.string().refine(isFictionalAddress);
const protocol = z.enum(['icmp', 'http', 'dns', 'ssh', 'journal', 'auth', 'scenario-change', 'local']);
const networkSnapshot = z.object({
  segments: z.array(z.object({ id: z.string(), name: z.string(), cidr: z.string() }).strict()),
  rules: z.array(z.object({ from: z.string().optional(), to: z.string().optional(),
    protocol: protocol.optional(), allow: z.boolean() }).strict()),
  records: z.array(z.tuple([z.string(), z.string()])),
  forwarders: z.array(z.tuple([z.string(), address])),
  hosts: z.array(z.object({
    id: z.string(), online: z.boolean(),
    interfaces: z.array(z.object({ name: z.string(), address, segment: z.string() }).strict()).min(1),
    fs: z.unknown(), firewall: z.unknown(), ssh: z.unknown(),
  }).strict()),
  services: z.array(z.object({
    id: z.string(), deviceId: z.string(), unit: z.string(),
    protocol: z.enum(['http', 'dns', 'ssh', 'journal', 'auth', 'scenario-change', 'local']),
    port: z.number().int().min(0).max(65535), startedAt: timestamp.nullable(), dependencies: z.array(z.string()),
  }).strict()),
  portalAccess: z.enum(['standard', 'restricted']),
  portalProfile: z.enum(['approved', 'maintenance']),
  unexpectedActivity: z.boolean(),
}).strict();

export class VirtualNetwork {
  readonly segments = [
    { id: 'application', name: 'Application', cidr: '192.0.2.0/24' },
    { id: 'operations', name: 'Operations', cidr: '198.51.100.0/24' },
    { id: external, name: 'External test client', cidr: '203.0.113.0/24' }
  ];
  readonly hosts = new Map<string, Host>();
  readonly services = new Map<string, Service>();
  readonly required = [
    { id: portal, name: 'Customer portal', from: external },
    { id: authentication, name: 'Portal authentication', from: 'web-01' },
    { id: dns, name: 'Internal DNS', from: 'web-01' }
  ];
  private readonly rules: Rule[] = [
    { from: external, to: 'application', protocol: 'http', allow: true },
    { from: external, allow: false },
    { from: 'application', to: 'operations', protocol: 'ssh', allow: false },
    { allow: true }
  ];
  private readonly records = new Map([
    ['portal.siege.test', 'web-01'], ['dns.siege.test', 'dns-01'], ['soc.siege.test', 'soc-01']
  ]);
  private readonly forwarderTargets = new Map<string, string>();
  portalAccess: 'standard' | 'restricted' = 'standard';
  portalProfile: 'approved' | 'maintenance' = 'approved';
  unexpectedActivity = false;

  snapshot() {
    return {
      segments: this.segments, rules: this.rules, records: [...this.records], forwarders: [...this.forwarderTargets],
      hosts: [...this.hosts.values()].map(({ id, online, interfaces, fs, firewall, ssh }) => ({
        id, online, interfaces, fs: fs.snapshot(), firewall: firewall.snapshot(), ssh: ssh?.snapshot() ?? null,
      })),
      services: [...this.services.values()],
      portalAccess: this.portalAccess, portalProfile: this.portalProfile, unexpectedActivity: this.unexpectedActivity,
    };
  }

  restore(value: unknown, now: number) {
    const state = networkSnapshot.parse(value);
    const hosts = checkedMap(state.hosts.map((host) => [host.id, host]));
    const services = checkedMap(state.services.map((service) => [service.id, service]));
    const records = checkedMap(state.records);
    const forwarders = checkedMap(state.forwarders);
    checkKeys(hosts, this.hosts);
    checkKeys(services, this.services);
    checkKeys(records, this.records);
    checkKeys(forwarders, this.forwarderTargets);
    // Routing, interfaces and DNS records are fixed by this snapshot version's scenario.
    if (JSON.stringify(state.segments) !== JSON.stringify(this.segments) ||
        JSON.stringify(state.rules) !== JSON.stringify(this.rules) ||
        [...records].some(([name, id]) => this.records.get(name) !== id)) {
      throw new Error('Invalid virtual routing or DNS topology');
    }
    for (const [id, saved] of hosts) {
      const host = this.getHost(id);
      if (JSON.stringify(saved.interfaces) !== JSON.stringify(host.interfaces) ||
          (saved.ssh === null) !== (host.ssh === undefined)) {
        throw new Error('Invalid virtual host configuration');
      }
      host.online = saved.online;
      host.fs.restore(saved.fs);
      host.firewall.restore(saved.firewall);
      host.ssh?.restore(saved.ssh);
    }
    for (const [id, service] of services) {
      const original = this.service(id);
      if (service.deviceId !== original.deviceId || service.unit !== original.unit ||
          service.protocol !== original.protocol || (service.protocol === 'ssh' ? service.port === 0 : service.port !== original.port) ||
          JSON.stringify(service.dependencies) !== JSON.stringify(original.dependencies) ||
          (service.startedAt !== null && (service.startedAt < this.startedAt || service.startedAt > now))) {
        throw new Error('Invalid virtual service state');
      }
      this.services.set(id, service);
    }
    for (const [id, target] of forwarders) this.forwarderTargets.set(id, target);
    this.portalAccess = state.portalAccess;
    this.portalProfile = state.portalProfile;
    this.unexpectedActivity = state.unexpectedActivity;
  }

  constructor(readonly startedAt: number, readonly operational = false, seed = '', difficulty: MatchConfig['difficulty'] = 'normal') {
    const profile = operational ? difficulty : 'normal';
    const beginner = profile === 'beginner';
    const intermediate = profile === 'intermediate';
    const advanced = profile === 'advanced';
    const digest = createHash('sha256').update(seed).digest();
    const variant = beginner || intermediate || advanced ? (digest[0] & 1) === 0
      : [...seed].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 2 === 0;
    const collectorAddress = advanced ? '198.51.100.160' : defaultCollector;
    if (advanced) {
      this.segments[1].cidr = '198.51.100.0/25';
      this.segments.push({ id: 'telemetry', name: 'Telemetry', cidr: '198.51.100.128/25' });
      this.rules.unshift({ from: 'application', to: 'telemetry', protocol: 'ssh', allow: false });
    }
    for (const [id, address, segment] of [
      ['web-01', operational && variant ? '192.0.2.24' : '192.0.2.20', 'application'],
      ['dns-01', '198.51.100.53', 'operations'],
      ['soc-01', collectorAddress, advanced ? 'telemetry' : 'operations'],
      ...(operational ? [[workstation, '203.0.113.10', external]] : [])
    ]) {
      const fs = new VirtualFilesystem(id, startedAt);
      this.hosts.set(id, {
        id, os: { family: 'linux', name: 'Debian GNU/Linux' }, online: true,
        interfaces: [{ name: 'eth0', address, segment }], accounts: [root, operator], fs, firewall: new Firewall(),
        ...(operational && id !== workstation && { ssh: new VirtualSsh(fs, startedAt, id === 'web-01', variant, !advanced) })
      });
      if (id !== workstation) this.addService(id, 'sshd', 'ssh', 22);
      if (operational && id !== workstation) {
        fs.systemFile(forwardingConfig, 'Collector=' + collectorAddress, startedAt);
        this.forwarderTargets.set(id, collectorAddress);
        const forwarding = this.addService(id, 'journal-forwarding', 'local', 0);
        const dnsForwarding = beginner || ((intermediate || advanced) && (digest[1] & 1) === 0);
        if (id === 'dns-01' && !dnsForwarding) forwarding.startedAt = null;
        const sensor = this.addService(id, 'auditd', 'local', 0);
        if (id !== 'web-01' || !(beginner || (intermediate && (digest[2] & 1) === 0))) sensor.startedAt = null;
      }
      if (operational) this.setResolver(id, defaultResolver, startedAt);
      if (operational && id === 'web-01') this.addService(id, 'cron', 'local', 0);
      if (id === workstation) {
        fs.systemFile('/home/operator/brief',
          'Public hostname: portal.siege.test\nVirtual identity cards: release-card (release), support-card (support)\nApplication maintenance grant: active', startedAt);
      }
    }
    this.addService('web-01', 'portal-auth', 'auth', 8080);
    this.addService('web-01', 'nginx', 'http', 80, [authentication]);
    this.addService('dns-01', 'named', 'dns', 53);
    this.addService('soc-01', 'systemd-journal-remote', 'journal', 19532);
    this.writePortalConfig(startedAt);
  }

  private addService(deviceId: string, unit: string, protocol: Service['protocol'], port: number, dependencies: string[] = []) {
    const id = deviceId + '/' + unit;
    const service = { id, deviceId, unit, protocol, port, startedAt: this.startedAt, dependencies };
    this.services.set(id, service);
    return this.service(id);
  }

  getHost(id: string) {
    const host = this.hosts.get(id);
    if (!host) throw new CommandError('Unknown virtual device');
    return host;
  }

  service(id: string) {
    const service = this.services.get(id);
    if (!service) throw new CommandError('Unit not found');
    return service;
  }

  private segmentAllows(from: string, to: Host, protocol: Protocol) {
    const source = this.hosts.get(from);
    const legacyRules: Rule[] = !this.operational && this.portalAccess === 'standard'
      ? [{ from: external, to: 'application', protocol: 'scenario-change', allow: true }, ...this.rules]
      : this.rules;
    const rules: Rule[] = from === workstation
      ? [
        { from: external, to: 'application', protocol: 'icmp', allow: true },
        { from: external, to: 'application', protocol: 'ssh', allow: true },
        { from: external, to: 'operations', protocol: 'dns', allow: true },
        ...legacyRules
      ] : legacyRules;
    return (source?.interfaces.map(({ segment }) => segment) ?? [external]).some((segment) =>
      to.interfaces.some((iface) => rules.find((rule) =>
        (!rule.from || rule.from === segment) && (!rule.to || rule.to === iface.segment) &&
        (!rule.protocol || rule.protocol === protocol))?.allow));
  }

  private permitted(from: string, to: Host, protocol: Protocol, port = 0,
    transport: Transport = protocol === 'icmp' ? 'icmp' : protocol === 'dns' ? 'udp' : 'tcp') {
    const source = this.hosts.get(from);
    if (!to.online || (from !== external && !source?.online)) return false;
    if (from === to.id) return true;
    return (!source || source.firewall.permits('out', port, transport)) &&
      this.segmentAllows(from, to, protocol) && to.firewall.permits('in', port, transport);
  }

  reachable(from: string, target: Host) {
    return this.permitted(from, target, 'icmp');
  }

  sshSessionAvailable(from: string, target: Host, port: number) {
    const ssh = this.services.get(target.id + '/sshd');
    return !!ssh && ssh.startedAt !== null && this.permitted(from, target, 'ssh', port);
  }

  firewallDecision(from: string, to: Host, protocol: ProbeProtocol, port: number, transport: Transport) {
    if (from === to.id) return [];
    const source = this.hosts.get(from);
    if (from !== external && !source?.online) return [];
    return [
      ...(source?.firewall.enabled && source.firewall.logging
        ? [{ host: source.id, direction: 'OUT', allowed: source.firewall.permits('out', port, transport) }] : []),
      ...(to.online && to.firewall.enabled && to.firewall.logging && this.segmentAllows(from, to, protocol) &&
        (!source || source.firewall.permits('out', port, transport))
        ? [{ host: to.id, direction: 'IN', allowed: to.firewall.permits('in', port, transport) }] : [])
    ];
  }

  allowsScenarioChange() {
    return this.permitted(external, this.getHost('web-01'), 'scenario-change');
  }

  available(from: string, id: string): boolean {
    return this.serviceAvailable(from, id, []);
  }

  private serviceAvailable(from: string, id: string, chain: readonly string[], transport?: Transport): boolean {
    const service = this.service(id);
    if (service.protocol === 'local' && from !== service.deviceId) return false;
    if (service.startedAt === null ||
        !this.permitted(from, this.getHost(service.deviceId), service.protocol, service.port, transport)) return false;
    if (id === portal && this.portalProfile === 'maintenance') return false;
    return !chain.includes(id) && service.dependencies.every((dependency) =>
      this.serviceAvailable(service.deviceId, dependency, [...chain, id]));
  }

  setResolver(hostId: string, address: string, now: number) {
    if (!isFictionalAddress(address)) throw new CommandError('Expected a fictional IPv4 host address');
    this.getHost(hostId).fs.systemFile(resolverPath, `nameserver ${address}\nsearch siege.test`, now);
  }

  private hostAt(address: string) {
    return [...this.hosts.values()].find(({ interfaces }) => interfaces.some((iface) => iface.address === address));
  }

  reloadForwarder(host: Host) {
    const text = host.fs.read('/', forwardingConfig, root).trim();
    const address = /^Collector=(\S+)$/.exec(text)?.[1];
    if (!address || !isFictionalAddress(address)) throw new CommandError('Expected Collector=FICTIONAL_IPV4');
    this.forwarderTargets.set(host.id, address);
  }

  forwardingStatus(from: string) {
    const unit = this.services.get(from + '/journal-forwarding');
    if (!unit || unit.startedAt === null) return 'stopped';
    const address = this.forwarderTargets.get(from);
    if (!address || this.hostAt(address)?.id !== this.service(collector).deviceId ||
        !this.available(from, collector)) return 'unreachable';
    if (!this.available(from, unit.id)) return 'unreachable';
    return 'connected';
  }

  private resolverAvailable(from: string, transport: PortTransport, probe?: DnsProbe) {
    const host = this.hosts.get(from);
    let address = defaultResolver;
    if (host && this.operational) {
      try {
        address = /^nameserver (\S+)$/m.exec(host.fs.read('/', resolverPath, root))?.[1] ?? '';
      } catch (error) {
        if (!(error instanceof CommandError)) throw error;
        return false;
      }
    }
    const server = this.hostAt(address);
    if (!server) return false;
    probe?.(server, transport);
    return server.id === this.service(dns).deviceId && this.serviceAvailable(from, dns, [], transport);
  }

  requiredAvailable(from: string, id: string) {
    return id === dns ? this.resolverAvailable(from, 'udp') : this.available(from, id);
  }

  resolveDns(from: string, hostname: string, transport: PortTransport = 'udp', probe?: DnsProbe) {
    if (!this.resolverAvailable(from, transport, probe)) throw new CommandError('Virtual DNS server unavailable');
    const id = this.records.get(hostname.toLowerCase().replace(/\.$/, ''));
    if (!id || (from === workstation && id !== 'web-01')) throw new CommandError('NXDOMAIN');
    return this.getHost(id);
  }

  resolveTarget(from: string, target: string, probe?: DnsProbe) {
    const direct = this.hosts.get(target) ?? this.hostAt(target);
    if (direct) return direct;
    if (/^[a-z][\w-]*(\.[a-z0-9-]+)+\.?$/i.test(target)) return this.resolveDns(from, target, 'udp', probe);
    throw new CommandError(this.operational ? 'Virtual destination unavailable' : 'Unknown virtual target');
  }

  scan(from: string, target: Host) {
    return [...this.services.values()].filter((unit) => unit.deviceId === target.id && unit.port > 0)
      .flatMap(({ id, port, protocol }) => serviceTransports(protocol)
        .filter((transport) => this.serviceAvailable(from, id, [], transport))
        .map((transport) => ({ port, protocol, transport })));
  }

  subnet(cidr: string): Host[] {
    const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(2[4-9]|3[0-2])$/.exec(cidr);
    if (!parts || parts.slice(1, 5).some((octet) => Number(octet) > 255)) {
      throw new CommandError('Expected a virtual IPv4 subnet between /24 and /32');
    }
    const network = parts.slice(1, 4).map(Number).join('.') + '.';
    const size = 2 ** (32 - Number(parts[5]));
    const start = Math.floor(Number(parts[4]) / size) * size;
    return [...this.hosts.values()].filter(({ interfaces }) => interfaces.some(({ address }) => {
      const last = Number(address.slice(network.length));
      return address.startsWith(network) && last >= start && last < start + size;
    }));
  }

  writePortalConfig(now: number) {
    this.getHost('web-01').fs.systemFile('/etc/portal.conf',
      `access_profile=${this.portalAccess}\napplication_profile=${this.portalProfile}`, now);
  }
}

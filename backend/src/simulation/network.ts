import { Account, CommandError, operator, root, VirtualFilesystem } from './filesystem';
import { Firewall } from './firewall';
import { VirtualSsh } from './ssh';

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

type Protocol = 'icmp' | 'http' | 'dns' | 'ssh' | 'journal' | 'auth' | 'scenario-change' | 'local';
interface Service {
  id: string;
  deviceId: string;
  unit: string;
  protocol: Exclude<Protocol, 'icmp'>;
  port: number;
  startedAt: number | null;
  dependencies: string[];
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
  portalAccess: 'standard' | 'restricted' = 'standard';
  portalProfile: 'approved' | 'maintenance' = 'approved';
  unexpectedActivity = false;

  constructor(readonly startedAt: number, readonly operational = false, seed = '') {
    const variant = [...seed].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 2 === 0;
    for (const [id, address, segment] of [
      ['web-01', operational && variant ? '192.0.2.24' : '192.0.2.20', 'application'],
      ['dns-01', '198.51.100.53', 'operations'],
      ['soc-01', '198.51.100.60', 'operations'],
      ...(operational ? [[workstation, '203.0.113.10', external]] : [])
    ]) {
      const fs = new VirtualFilesystem(id, startedAt);
      this.hosts.set(id, {
        id, os: { family: 'linux', name: 'Debian GNU/Linux' }, online: true,
        interfaces: [{ name: 'eth0', address, segment }], accounts: [root, operator], fs, firewall: new Firewall(),
        ...(operational && id !== workstation && { ssh: new VirtualSsh(fs, startedAt, id === 'web-01', variant) })
      });
      if (id !== workstation) this.addService(id, 'sshd', 'ssh', 22);
      if (operational && id !== workstation) {
        fs.systemFile('/etc/resolv.conf', 'nameserver 198.51.100.53\nsearch siege.test', startedAt);
        const forwarding = this.addService(id, 'journal-forwarding', 'local', 0);
        if (id === 'dns-01') forwarding.startedAt = null;
        this.addService(id, 'auditd', 'local', 0).startedAt = null;
      }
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

  private permitted(from: string, to: Host, protocol: Protocol, port = 0) {
    if (!to.online) return false;
    const source = this.hosts.get(from);
    if (from !== external && !source?.online) return false;
    if (from === to.id) return true;
    if (!to.firewall.permits('in', port) || (source && !source.firewall.permits('out', port))) return false;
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

  reachable(from: string, target: Host) {
    return this.permitted(from, target, 'icmp');
  }

  sshSessionAvailable(from: string, target: Host, port: number) {
    const ssh = this.services.get(target.id + '/sshd');
    return !!ssh && ssh.startedAt !== null && this.permitted(from, target, 'ssh', port);
  }

  firewallDecision(from: string, to: Host, port: number) {
    if (from === to.id) return [];
    const source = this.hosts.get(from);
    return [
      ...(source?.firewall.enabled && source.firewall.logging
        ? [{ host: source.id, direction: 'OUT', allowed: source.firewall.permits('out', port) }] : []),
      ...(to.firewall.enabled && to.firewall.logging && (!source || source.firewall.permits('out', port))
        ? [{ host: to.id, direction: 'IN', allowed: to.firewall.permits('in', port) }] : [])
    ];
  }

  allowsScenarioChange() {
    return this.permitted(external, this.getHost('web-01'), 'scenario-change');
  }

  available(from: string, id: string, chain: readonly string[] = []): boolean {
    const service = this.service(id);
    if (service.protocol === 'local' && from !== service.deviceId) return false;
    if (service.startedAt === null || !this.permitted(from, this.getHost(service.deviceId), service.protocol, service.port)) return false;
    if (id === portal && this.portalProfile === 'maintenance') return false;
    return !chain.includes(id) && service.dependencies.every((dependency) =>
      this.available(service.deviceId, dependency, [...chain, id]));
  }

  resolveDns(from: string, hostname: string, probe?: (allowed: boolean) => void) {
    const available = this.available(from, dns);
    probe?.(available);
    if (!available) throw new CommandError('Virtual DNS server unavailable');
    const id = this.records.get(hostname.toLowerCase().replace(/\.$/, ''));
    if (!id || (from === workstation && id !== 'web-01')) throw new CommandError('NXDOMAIN');
    return this.getHost(id);
  }

  resolveTarget(from: string, target: string) {
    const direct = this.hosts.get(target) ?? [...this.hosts.values()].find(({ interfaces }) =>
      interfaces.some(({ address }) => address === target));
    if (direct) return direct;
    if (/^[a-z][\w-]*(\.[a-z0-9-]+)+\.?$/i.test(target)) return this.resolveDns(from, target);
    throw new CommandError(this.operational ? 'Virtual destination unavailable' : 'Unknown virtual target');
  }

  scan(from: string, target: Host) {
    return [...this.services.values()].filter((unit) =>
      unit.deviceId === target.id && unit.port > 0 && this.available(from, unit.id));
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

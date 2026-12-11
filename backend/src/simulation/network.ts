import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { MatchConfig } from '../../../shared';
import { Account, CommandError, operator, root, VirtualFilesystem } from './filesystem';
import { Firewall, Transport } from './firewall';
import { VirtualSsh } from './ssh';
import { checkedMap, checkKeys, timestamp } from './snapshotValidation';
import { contains, formatIpv4, gateway, parseCidr, parseRoute, routeSchema, StaticRoute } from './routing';
import { PackageInventory } from './packages';
import { enterpriseScenarioDate, jammyCurl, nobleSudo, rockyOpenSsh } from './advisories';
import { KernelInventory } from './kernel';
import { Commerce, shopApp, shopCustomer, shopDatabase, shopDomain, shopInventory, shopMail, shopServices } from './commerce';
import { IdentityReview, serviceAccessAllowed } from './identityReview';
import { TrafficApplication, TrafficContext, TrafficLedger, TrafficPath, TrafficStatus, virtualName } from './traffic';

export interface Host {
  id: string;
  os: { family: string; name: string };
  online: boolean;
  interfaces: { name: string; address: string; segment: string; prefix?: number; up?: boolean; secondary?: true }[];
  accounts: readonly Account[];
  fs: VirtualFilesystem;
  firewall: Firewall;
  ssh?: VirtualSsh;
}

export type ProbeProtocol = 'icmp' | 'http' | 'dns' | 'ssh';
type Interface = Host['interfaces'][number];
type Endpoint = { host: Host; address: string };
type Protocol = ProbeProtocol | 'journal' | 'auth' | 'repository' | 'scenario-change' | 'local' | 'database' | 'inventory' | 'mail';
type PortTransport = Exclude<Transport, 'icmp'>;
type DnsDetails = Extract<TrafficContext['details'], { kind: 'dns' }>;
type DnsProbe = (server: Host, transport: PortTransport, address: string, available: boolean, details?: DnsDetails) => void;
export interface Service {
  id: string;
  deviceId: string;
  unit: string;
  protocol: Exclude<Protocol, 'icmp'>;
  port: number;
  startedAt: number | null;
  dependencies: string[];
  bind?: string;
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
export const enterpriseAdmin = 'admin-01';
export const enterpriseEmployee = 'employee-01';
const enterpriseRouter = 'edge-01';
export const directory = 'directory-01/directory';
export const internalApp = 'internal-01/intranet';
const resolverPath = '/etc/resolv.conf';
const defaultResolver = '198.51.100.53';
export const forwardingConfig = '/etc/journal-forwarding.conf';
const defaultCollector = '198.51.100.60';
const externalAddress = '203.0.113.254';
const repositoryName = 'security.siege.test';
const repositoryService = 'dns-01/package-repository';

export function isFictionalAddress(address: string) {
  const match = /^(192\.0\.2|198\.51\.100|203\.0\.113)\.([1-9]\d{0,2})$/.exec(address);
  return !!match && Number(match[2]) <= 254;
}

const address = z.string().refine(isFictionalAddress);
const protocol = z.enum(['icmp', 'http', 'dns', 'ssh', 'journal', 'auth', 'repository', 'scenario-change', 'local', 'database', 'inventory', 'mail']);
const networkSnapshot = z.object({
  scenario: z.enum(['corporate-enterprise', 'e-commerce']).optional(),
  scenarioDate: z.literal(enterpriseScenarioDate).optional(),
  routingVersion: z.literal(1).optional(),
  packageVersion: z.literal(1).optional(),
  kernelVersion: z.literal(1).optional(),
  interfaceLayout: z.literal('dual-homed').optional(),
  segments: z.array(z.object({ id: z.string(), name: z.string(), cidr: z.string() }).strict()),
  rules: z.array(z.object({ from: z.string().optional(), to: z.string().optional(),
    protocol: protocol.optional(), allow: z.boolean() }).strict()),
  records: z.array(z.tuple([z.string(), z.string()])),
  forwarders: z.array(z.tuple([z.string(), address])),
  hosts: z.array(z.object({
    id: z.string(), online: z.boolean(),
    interfaces: z.array(z.object({ name: z.string(), address: address.or(z.literal('')), segment: z.string(),
      prefix: z.number().int().min(24).max(32).optional(), up: z.boolean().optional(),
      secondary: z.literal(true).optional() }).strict()).min(1).max(32),
    routes: z.array(routeSchema).max(32).optional(),
    packages: z.unknown().optional(),
    kernel: z.unknown().optional(),
    fs: z.unknown(), firewall: z.unknown(), ssh: z.unknown(),
  }).strict()),
  services: z.array(z.object({
    id: z.string(), deviceId: z.string(), unit: z.string(),
    protocol: z.enum(['http', 'dns', 'ssh', 'journal', 'auth', 'repository', 'scenario-change', 'local', 'database', 'inventory', 'mail']),
    port: z.number().int().min(0).max(65535), startedAt: timestamp.nullable(), dependencies: z.array(z.string()),
    bind: z.string().optional(),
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
  private interfaceLayout?: 'dual-homed';
  private readonly tables = new Map<string, StaticRoute[]>();
  private readonly inventories = new Map<string, PackageInventory>();
  readonly kernels = new Map<string, KernelInventory>();
  readonly commerce?: Commerce;
  readonly accessReleaseName?: string;
  get routedScenario() { return this.enterprise || !!this.commerce; }
  get editableRouting() { return this.tables.size > 0; }
  portalAccess: 'standard' | 'restricted' = 'standard';
  portalProfile: 'approved' | 'maintenance' = 'approved';
  unexpectedActivity = false;

  snapshot() {
    return {
      ...(this.enterprise && { scenario: 'corporate-enterprise' as const, scenarioDate: enterpriseScenarioDate }),
      ...(this.commerce && { scenario: 'e-commerce' as const }),
      ...(this.interfaceLayout && { interfaceLayout: this.interfaceLayout }),
      ...(this.editableRouting && { routingVersion: 1 }),
      ...(this.inventories.size > 0 && { packageVersion: 1 }),
      ...(this.kernels.size > 0 && { kernelVersion: 1 }),
      segments: this.segments, rules: this.rules, records: [...this.records], forwarders: [...this.forwarderTargets],
      hosts: [...this.hosts.values()].map(({ id, online, interfaces, fs, firewall, ssh }) => ({
        id, online, interfaces, fs: fs.snapshot(), firewall: firewall.snapshot(), ssh: ssh?.snapshot() ?? null,
        ...(this.editableRouting && { routes: this.routes(id) }),
        ...(this.inventory(id) && { packages: this.inventory(id)!.snapshot() }),
        ...(this.kernels.has(id) && { kernel: this.kernels.get(id)!.snapshot() }),
      })),
      services: [...this.services.values()],
      portalAccess: this.portalAccess, portalProfile: this.portalProfile, unexpectedActivity: this.unexpectedActivity,
    };
  }

  restore(value: unknown, now: number) {
    const state = networkSnapshot.parse(value);
    if (this.enterprise !== (state.scenario === 'corporate-enterprise') || this.enterprise !== !!state.scenarioDate ||
        !!this.commerce !== (state.scenario === 'e-commerce') ||
        (this.commerce && (!state.routingVersion || !state.packageVersion || state.kernelVersion || state.interfaceLayout)) ||
        (this.enterprise && (!state.packageVersion || !state.routingVersion || state.interfaceLayout || !state.kernelVersion))) {
      throw new Error('Invalid virtual scenario');
    }
    if (state.interfaceLayout) this.enableDualHomedCollector();
    if (state.routingVersion) this.enableRouting();
    if (state.kernelVersion && !state.packageVersion) throw new Error('Missing maintenance inventory');
    if (state.packageVersion) this.enablePackages(!!state.kernelVersion);
    const hosts = checkedMap(state.hosts.map((host) => [host.id, host]));
    const services = checkedMap(state.services.map((service) => [service.id, service]));
    const records = checkedMap(state.records);
    const forwarders = checkedMap(state.forwarders);
    checkKeys(hosts, this.hosts);
    checkKeys(services, this.services);
    checkKeys(records, this.records);
    checkKeys(forwarders, this.forwarderTargets);
    // The scenario owns physical segment membership and DNS record identities.
    if (JSON.stringify(state.segments) !== JSON.stringify(this.segments) ||
        JSON.stringify(state.rules) !== JSON.stringify(this.rules) ||
        [...records].some(([name, id]) => this.records.get(name) !== id)) {
      throw new Error('Invalid virtual routing or DNS topology');
    }
    const assigned = new Set<string>();
    for (const [id, saved] of hosts) {
      const host = this.getHost(id);
      const inventory = this.inventory(id);
      const kernel = this.kernels.get(id);
      const validInterfaces = this.editableRouting
        ? this.validateInterfaces(host, saved.interfaces, assigned)
        : JSON.stringify(saved.interfaces) === JSON.stringify(host.interfaces);
      if (!validInterfaces || (saved.routes !== undefined) !== this.editableRouting ||
          (saved.packages !== undefined) !== !!inventory ||
          (saved.kernel !== undefined) !== !!kernel ||
          (saved.ssh === null) !== (host.ssh === undefined)) {
        throw new Error('Invalid virtual host configuration');
      }
      inventory?.restore(saved.packages, this.startedAt, now);
      if (kernel) {
        kernel.restore(saved.kernel, this.startedAt, now, inventory!.refreshedAt,
          this.units(id).map(({ unit }) => unit), this.required.map(({ id }) => id));
        if (saved.online === (kernel.deadline !== undefined)) throw new Error('Invalid virtual reboot status');
      }
      if (saved.routes) {
        if (new Set(saved.routes.map(({ destination }) => destination)).size !== saved.routes.length ||
            saved.routes.some((route) => !this.routeInterfaces(host, route).length)) throw new Error('Invalid virtual route table');
        host.interfaces = saved.interfaces;
        this.tables.set(id, saved.routes);
      }
      host.online = saved.online;
      host.fs.restore(saved.fs);
      host.firewall.restore(saved.firewall, this.editableRouting ? host.interfaces.map(({ name }) => name) : []);
      host.ssh?.restore(saved.ssh, now);
    }
    for (const [id, service] of services) {
      const original = this.service(id);
      if (service.deviceId !== original.deviceId || service.unit !== original.unit ||
          service.protocol !== original.protocol || (service.protocol === 'ssh' ? service.port === 0 : service.port !== original.port) ||
          JSON.stringify(service.dependencies) !== JSON.stringify(original.dependencies) || service.bind !== original.bind ||
          (this.kernels.get(service.deviceId)?.deadline !== undefined && service.startedAt !== null) ||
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

  private validateInterfaces(host: Host, saved: Interface[], assigned: Set<string>) {
    const primary = saved.filter((iface) => !iface.secondary);
    const original = host.interfaces.filter((iface) => !iface.secondary);
    if (primary.length !== original.length || original.some((iface, index) =>
      saved[index] !== primary[index] || iface.name !== primary[index].name || iface.segment !== primary[index].segment)) return false;
    for (const iface of saved) {
      const physical = primary.find(({ name }) => name === iface.name);
      if (!physical || physical.segment !== iface.segment || physical.up !== iface.up ||
          iface.up === undefined || iface.prefix === undefined ||
          (iface.secondary && (!this.routedScenario || host.id === enterpriseRouter || !iface.address)) ||
          (iface.address && (!this.validInterfaceAddress(iface, iface.address, iface.prefix, host.id === enterpriseRouter) ||
            assigned.has(iface.address)))) return false;
      if (iface.address) assigned.add(iface.address);
    }
    return true;
  }

  constructor(readonly startedAt: number, readonly operational = false, seed = '', difficulty: MatchConfig['difficulty'] = 'normal',
    readonly enterprise = false, commerce = false, portalAccessProfile = false, private readonly integratedReview = false,
    private readonly managedSsh = false) {
    if (commerce) this.commerce = new Commerce(seed);
    const profile = operational ? difficulty : 'normal';
    const beginner = profile === 'beginner';
    const intermediate = profile === 'intermediate';
    const advanced = profile === 'advanced';
    const digest = createHash('sha256').update(seed).digest();
    const variant = beginner || intermediate || advanced ? (digest[0] & 1) === 0
      : [...seed].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 2 === 0;
    const collectorAddress = advanced || this.routedScenario ? '198.51.100.160' : defaultCollector;
    if (advanced || this.routedScenario) {
      this.segments[1].cidr = '198.51.100.0/25';
      this.segments.push({ id: 'telemetry', name: 'Telemetry', cidr: '198.51.100.128/25' });
      if (!enterprise) this.rules.unshift({ from: 'application', to: 'telemetry', protocol: 'ssh', allow: false });
    }
    for (const [id, address, segment] of [
      ['web-01', operational && variant ? '192.0.2.24' : '192.0.2.20', 'application'],
      ['dns-01', '198.51.100.53', 'operations'],
      ['soc-01', collectorAddress, advanced || this.routedScenario ? 'telemetry' : 'operations'],
      ...(operational ? [[workstation, '203.0.113.10', external]] : [])
    ]) {
      const fs = new VirtualFilesystem(id, startedAt);
      this.hosts.set(id, {
        id, os: { family: 'linux', name: 'Debian GNU/Linux' }, online: true,
        interfaces: [{ name: 'eth0', address, segment }], accounts: [root, operator], fs, firewall: new Firewall(),
        ...(operational && id !== workstation && {
          ssh: new VirtualSsh(fs, startedAt, id === 'web-01' && (!this.routedScenario || integratedReview),
            variant, !advanced || integratedReview, this.managedSsh ? 'key' : undefined)
        })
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
    this.addService('web-01', 'nginx', 'http', 80, enterprise ? [authentication, dns] : [authentication]);
    this.addService('dns-01', 'named', 'dns', 53);
    this.addService('soc-01', 'systemd-journal-remote', 'journal', 19532);
    this.writePortalConfig(startedAt);
    if (enterprise) this.configureEnterprise(difficulty, collectorAddress);
    if (this.commerce) this.configureCommerce(collectorAddress);
    if (portalAccessProfile || integratedReview) {
      const suffix = digest.toString('hex').slice(0, 6) + '.siege.test';
      const hostname = (commerce ? 'store-' : 'portal-') + suffix;
      if (!integratedReview) this.records.delete('portal.siege.test');
      this.records.set(hostname, 'web-01');
      this.getHost(workstation).fs.systemFile('/home/operator/brief',
        'Customer bookmark: ' + hostname + '\nCompare the public service response with the services visible from this workstation.', startedAt);
      if (integratedReview && enterprise) {
        this.accessReleaseName = 'employee-' + suffix;
        this.records.set(this.accessReleaseName, 'internal-01');
      }
      if (integratedReview && commerce) {
        const sensor = this.addService('web-01', 'auditd', 'local', 0);
        if (!(beginner || (intermediate && (digest[2] & 1) === 0))) sensor.startedAt = null;
      }
    }
  }

  private configureCommerce(collectorAddress: string) {
    this.segments[0] = { id: 'storefront', name: 'Public storefront', cidr: '192.0.2.0/26' };
    this.segments.push({ id: 'application', name: 'Order processing', cidr: '192.0.2.64/26' },
      { id: 'data', name: 'Business data', cidr: '192.0.2.128/25' });
    this.segments[1].name = 'Management';
    this.getHost('web-01').interfaces[0].segment = 'storefront';
    this.rules.splice(0, this.rules.length,
      { from: external, to: 'storefront', protocol: 'http', allow: true },
      { from: external, to: 'storefront', protocol: 'icmp', allow: true },
      { from: external, to: 'operations', protocol: 'dns', allow: true },
      { from: external, allow: false },
      { from: 'operations', protocol: 'ssh', allow: true },
      { protocol: 'ssh', allow: false },
      { from: 'storefront', to: 'application', protocol: 'http', allow: true },
      { to: 'operations', protocol: 'repository', allow: true },
      { from: 'application', to: 'data', protocol: 'database', allow: true },
      { from: 'application', to: 'data', protocol: 'inventory', allow: true },
      { from: 'application', to: 'operations', protocol: 'mail', allow: true },
      { to: 'operations', protocol: 'dns', allow: true },
      { to: 'telemetry', protocol: 'journal', allow: true },
    );
    for (const [id, address, segment] of [
      [enterpriseAdmin, '198.51.100.22', 'operations'],
      [enterpriseEmployee, '198.51.100.23', 'operations'],
      [shopApp, '192.0.2.70', 'application'],
      [shopDatabase, '192.0.2.140', 'data'],
      [shopInventory, '192.0.2.141', 'data'],
      [shopMail, '198.51.100.35', 'operations'],
      [enterpriseRouter, '198.51.100.1', 'operations'],
    ]) this.addRoutedHost(id, address, segment, collectorAddress);
    this.enableScenarioRouter();
    this.services.delete(authentication);
    this.services.delete('web-01/cron');
    this.services.delete('web-01/auditd');
    this.records.delete('portal.siege.test');
    this.records.set(shopDomain, 'web-01');
    this.addService('web-01', 'nginx', 'http', 80, [shopServices.application], 'eth0');
    this.addService(shopApp, 'order-api', 'http', 8080, [shopServices.database, shopServices.inventory], 'eth0');
    this.addService(shopDatabase, 'catalog-db', 'database', 5432, [], 'eth0');
    this.addService(shopInventory, 'stock', 'inventory', 8082, [], 'eth0');
    this.addService('web-01', 'checkout', 'local', 0, [shopServices.application]);
    this.addService(shopMail, 'order-notify', 'mail', 2525, [], 'eth0');
    for (const id of [dns, collector, 'web-01/sshd', 'dns-01/sshd', 'soc-01/sshd']) this.service(id).bind = 'eth0';
    for (const id of Object.values(shopServices).filter((id) => id !== portal)) this.commerce!.installConfig(this, id, this.startedAt);
    this.required.splice(0, this.required.length,
      { id: portal, name: 'Customer storefront', from: shopCustomer },
      { id: shopServices.application, name: 'Order application', from: 'web-01' },
      { id: shopServices.database, name: 'Database access', from: shopApp },
      { id: shopServices.inventory, name: 'Inventory availability', from: shopApp },
      { id: shopServices.checkout, name: 'Checkout transactions', from: shopCustomer },
      { id: shopServices.notifications, name: 'Order notifications', from: shopApp },
      { id: dns, name: 'Storefront DNS', from: shopCustomer },
      { id: collector, name: 'Central journal collection', from: enterpriseAdmin },
    );
    this.getHost(workstation).fs.systemFile('/home/operator/brief',
      'Public storefront: ' + shopDomain + '\nObserve its HTTP response and consult help exercisectl for fictional continuity drills.', this.startedAt);
  }

  private addRoutedHost(id: string, address: string, segment: string, collectorAddress: string) {
    const fs = new VirtualFilesystem(id, this.startedAt);
    this.hosts.set(id, {
      id, os: { family: 'linux', name: 'Debian GNU/Linux 12' }, online: true,
      interfaces: [{ name: 'eth0', address, segment }], accounts: [root, operator], fs,
      firewall: new Firewall(), ssh: new VirtualSsh(fs, this.startedAt, this.integratedReview && id === 'internal-01',
        false, false, this.managedSsh ? (id === 'internal-01' ? 'certificate' : 'key') : undefined),
    });
    this.setResolver(id, defaultResolver, this.startedAt);
    this.setForwarder(id, collectorAddress);
    this.addService(id, 'journal-forwarding', 'local', 0);
    this.addService(id, 'sshd', 'ssh', 22, [], 'eth0');
    if (id !== enterpriseEmployee && id !== enterpriseRouter) this.records.set(id + '.siege.test', id);
  }

  private enableScenarioRouter() {
    const router = this.getHost(enterpriseRouter);
    router.firewall.logging = true;
    router.interfaces.push(...this.segments.filter(({ id }) => id !== 'operations').map(({ id, cidr }, index) =>
      ({ name: 'eth' + (index + 1), address: gateway(cidr), segment: id })));
    this.addService(enterpriseRouter, 'routing', 'local', 0);
  }

  private configureEnterprise(difficulty: MatchConfig['difficulty'], collectorAddress: string) {
    this.segments[0].cidr = '192.0.2.0/25';
    this.segments.push({ id: 'internal', name: 'Internal services', cidr: '192.0.2.128/25' });
    this.segments[1].name = 'Management';
    this.segments[2].name = 'Employee and test clients';
    this.rules.splice(0, this.rules.length,
      { from: external, to: 'application', protocol: 'http', allow: true },
      { from: external, to: 'internal', protocol: 'http', allow: true },
      { from: external, to: 'operations', protocol: 'dns', allow: true },
      ...['application', 'internal'].map((to) => ({ from: external, to, protocol: 'icmp' as const, allow: true })),
      { from: external, allow: false },
      { from: 'operations', protocol: 'ssh', allow: true },
      { protocol: 'ssh', allow: false },
      { allow: true });
    for (const [id, address, segment] of [
      [enterpriseAdmin, '198.51.100.22', 'operations'],
      [enterpriseEmployee, '203.0.113.22', external],
      ['directory-01', '198.51.100.34', 'operations'],
      ['internal-01', '192.0.2.150', 'internal'],
      [enterpriseRouter, '198.51.100.1', 'operations'],
    ]) {
      this.addRoutedHost(id, address, segment, collectorAddress);
    }
    this.enableScenarioRouter();
    this.addService('directory-01', 'directory', 'auth', 389, [dns]);
    this.service(authentication).dependencies.push(directory);
    this.service('internal-01/sshd').dependencies.push(directory);
    this.addService('internal-01', 'auditd', 'local', 0);
    this.addService('internal-01', 'intranet', 'http', 80, [directory, dns], 'eth0');
    this.getHost('internal-01').interfaces.push({ name: 'eth0', address: '192.0.2.151', segment: 'internal', secondary: true });
    this.records.set('intranet.siege.test', 'internal-01');
    this.required[0].name = 'Enterprise portal';
    this.required[0].from = enterpriseEmployee;
    this.required.push(
      { id: directory, name: 'Directory authentication', from: 'internal-01' },
      { id: internalApp, name: 'Employee intranet', from: enterpriseEmployee },
      { id: collector, name: 'Central journal collection', from: enterpriseAdmin },
    );
    this.getHost(workstation).fs.systemFile('/home/operator/brief',
      'Enterprise exercise services: portal.siege.test and intranet.siege.test\nUse help exercisectl for authorized fictional exercise events.', this.startedAt);
    this.getHost('web-01').fs.systemFile('/etc/portal-proxy.conf',
      difficulty === 'advanced' ? 'Proxy=direct' : 'Proxy=socks5', this.startedAt);
    this.service('web-01/cron').startedAt = null;
    if (difficulty !== 'beginner') this.service('directory-01/journal-forwarding').startedAt = null;
    if (difficulty === 'advanced') this.portalAccess = 'restricted';
    this.writePortalConfig(this.startedAt);
  }

  private setForwarder(id: string, address: string) {
    this.getHost(id).fs.systemFile(forwardingConfig, 'Collector=' + address, this.startedAt);
    this.forwarderTargets.set(id, address);
  }

  private addService(deviceId: string, unit: string, protocol: Service['protocol'], port: number,
    dependencies: string[] = [], bind?: string) {
    const id = deviceId + '/' + unit;
    const service = { id, deviceId, unit, protocol, port, startedAt: this.startedAt, dependencies, ...(bind && { bind }) };
    this.services.set(id, service);
    return this.service(id);
  }

  enableDualHomedCollector() {
    if (this.interfaceLayout) return;
    if (!this.operational || this.getHost('soc-01').interfaces[0].segment !== 'operations') {
      throw new Error('Dual-homed collector is unavailable in this profile');
    }
    this.getHost('soc-01').interfaces.push({ name: 'eth1', address: '192.0.2.60', segment: 'application' });
    this.interfaceLayout = 'dual-homed';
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

  enablePackages(kernelMaintenance = false) {
    if (this.inventories.size) return;
    if (!this.editableRouting || (!this.routedScenario && !kernelMaintenance && !this.interfaceLayout && !this.integratedReview)) {
      throw new Error('Package maintenance requires the operational routing layout');
    }
    this.addService('dns-01', 'package-repository', 'repository', 443);
    this.records.set(repositoryName, 'dns-01');
    if (this.enterprise) {
      for (const [id, advisory] of [['web-01', jammyCurl], [enterpriseAdmin, nobleSudo], ['internal-01', rockyOpenSsh]] as const) {
        this.records.set(advisory.repository, 'dns-01');
        this.inventories.set(id, new PackageInventory(false, advisory));
        const name = advisory.distribution + ' ' + advisory.release;
        this.getHost(id).os.name = name;
        this.getHost(id).fs.systemFile('/etc/os-release',
          `PRETTY_NAME="${name}"\nID=${advisory.format === 'rpm' ? 'rocky' : 'ubuntu'}\nVERSION_ID="${advisory.release.split(' ')[0]}"`, this.startedAt);
      }
      this.inventories.set('soc-01', new PackageInventory(true));
      const collector = this.getHost('soc-01');
      collector.os.name = 'Debian GNU/Linux 12 (bookworm)';
      collector.fs.systemFile('/etc/os-release',
        'PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"\nID=debian\nVERSION_ID="12"\nVERSION_CODENAME=bookworm', this.startedAt);
      this.kernels.set(collector.id, new KernelInventory(true,
        this.units(collector.id).filter(({ startedAt }) => startedAt === null).map(({ unit }) => unit)));
      return;
    }
    for (const id of ['web-01', 'soc-01']) {
      this.inventories.set(id, new PackageInventory(id !== 'web-01'));
      if (kernelMaintenance) {
        const disabled = this.units(id).filter(({ startedAt }) => startedAt === null).map(({ unit }) => unit);
        this.kernels.set(id, new KernelInventory(id !== 'web-01', disabled));
      }
      this.getHost(id).fs.systemFile('/etc/os-release',
        'PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"\nID=debian\nVERSION_ID="12"\nVERSION_CODENAME=bookworm', this.startedAt);
    }
  }

  inventory(id: string) {
    return this.inventories.get(id);
  }

  packageExposure(id: string) {
    const inventory = this.inventory(id);
    if (inventory?.advisory !== jammyCurl) return 'See the vendor advisory and installed build';
    const profile = this.getHost(id).fs.read('/', '/etc/portal-proxy.conf', root).trim();
    if (inventory.fixedBuild(inventory.version)) return 'Fixed package installed';
    if (profile === 'Proxy=socks5') return 'The fictional application uses a SOCKS5 proxy';
    if (profile === 'Proxy=direct') return 'The fictional application uses a direct connection';
    return 'Unknown virtual proxy configuration';
  }

  units(deviceId: string) {
    return [...this.services.values()].filter((service) => service.deviceId === deviceId);
  }

  repositoryAvailable(from: string) {
    try {
      const host = this.resolveDns(from, this.inventory(from)?.advisory.repository ?? repositoryName);
      return this.available(from, repositoryService, host.interfaces[0].address);
    } catch (error) {
      if (!(error instanceof CommandError)) throw error;
      return false;
    }
  }

  enableRouting() {
    if (this.editableRouting) return;
    if (!this.operational) throw new Error('Editable routing requires an operational match');
    for (const host of this.hosts.values()) {
      for (const iface of host.interfaces) {
        iface.prefix = parseCidr(this.segmentCidr(iface))!.prefix;
        iface.up = true;
      }
      const primary = host.interfaces[0];
      this.tables.set(host.id, host.id === enterpriseRouter ? [] :
        [{ destination: '0.0.0.0/0', via: gateway(this.segmentCidr(primary)), dev: primary.name }]);
    }
  }

  routes(id: string): readonly StaticRoute[] {
    return this.tables.get(id) ?? [];
  }

  private segmentCidr(iface: Interface) {
    return this.segments.find(({ id }) => id === iface.segment)!.cidr;
  }

  private validInterfaceAddress(iface: Interface, address: string, prefix: number, router = false) {
    const segment = this.segmentCidr(iface);
    const range = parseCidr(segment)!;
    const configured = parseCidr(address + '/' + prefix);
    return isFictionalAddress(address) && contains(segment, address) && (router || address !== gateway(segment)) && address !== externalAddress &&
      configured !== undefined && prefix >= range.prefix &&
      configured.value !== range.start && configured.value !== range.start + range.size - 1 &&
      (prefix >= 31 || (configured.value !== configured.start && configured.value !== configured.start + configured.size - 1));
  }

  private routeInterfaces(host: Host, route: StaticRoute) {
    if (host.id === enterpriseRouter) return [];
    return host.interfaces.filter((iface) => iface.name === route.dev && gateway(this.segmentCidr(iface)) === route.via);
  }

  private onLink(iface: Interface, address: string) {
    return !!iface.address && iface.up !== false && contains(iface.address + '/' + iface.prefix, address);
  }

  routeStatus(host: Host) {
    return [
      ...host.interfaces.filter(({ up, address }) => up && address)
        .map(({ name, address, prefix }) =>
          formatIpv4(parseCidr(address + '/' + prefix)!.start) + '/' + prefix + ' dev ' + name + ' scope link src ' + address),
      ...this.routes(host.id).map((route) => {
        return (route.destination === '0.0.0.0/0' ? 'default' : route.destination) + ' via ' + route.via +
          ' dev ' + route.dev + (this.routeInterfaces(host, route).some((iface) => this.onLink(iface, route.via)) ? '' : ' linkdown');
      }),
    ].join('\n');
  }

  configureInterface(host: Host, args: string[]) {
    if (!this.editableRouting) throw new CommandError('Editable routing is unavailable in this round');
    const [kind, action, value, dev, name] = args;
    if (kind === 'route' && (action === 'add' || action === 'del')) {
      const route = parseRoute(args.slice(2));
      const candidates = this.routeInterfaces(host, route);
      if (!candidates.length) throw new CommandError('Gateway does not belong to the selected interface segment');
      const routes = this.tables.get(host.id)!;
      const index = routes.findIndex(({ destination }) => destination === route.destination);
      if (action === 'del') {
        if (index < 0 || routes[index].dev !== route.dev || routes[index].via !== route.via) throw new CommandError('Route does not exist');
        routes.splice(index, 1);
      } else {
        if (!candidates.some((iface) => this.onLink(iface, route.via))) throw new CommandError('Gateway is unreachable on the selected interface');
        if (index >= 0) throw new CommandError('A route already exists for this destination');
        if (routes.length >= 32) throw new CommandError('Virtual route limit reached');
        routes.push(route);
      }
      return;
    }
    if (kind === 'link' && action === 'set' && args.length === 5 && value === 'dev' && (name === 'up' || name === 'down')) {
      const interfaces = host.interfaces.filter(({ name }) => name === dev);
      if (!interfaces.length) throw new CommandError('Unknown virtual interface');
      for (const iface of interfaces) iface.up = name === 'up';
      return;
    }
    if (kind === 'addr' && ['add', 'del', 'replace'].includes(action) && args.length === 5 && dev === 'dev') {
      const iface = host.interfaces.find((iface) => iface.name === name);
      const cidr = parseCidr(value);
      const [address] = value.split('/');
      if (!iface || !cidr || !this.validInterfaceAddress(iface, address, cidr.prefix, host.id === enterpriseRouter)) {
        throw new CommandError('Expected a usable IPv4 address/prefix on the selected interface segment');
      }
      if (action === 'del') {
        const index = host.interfaces.findIndex((entry) => entry.name === name && entry.address === address && entry.prefix === cidr.prefix);
        if (index < 0) throw new CommandError('Address is not configured');
        if (host.interfaces[index].secondary) host.interfaces.splice(index, 1);
        else iface.address = '';
      } else {
        const secondary = host.interfaces.find((entry) => entry.name === name && entry.address === address && entry.secondary);
        if (secondary && action === 'replace') {
          secondary.prefix = cidr.prefix;
          return;
        }
        if (this.hostAt(address) && iface.address !== address) throw new CommandError('Address is already assigned');
        if (action === 'add' && iface.address) {
          if (!this.routedScenario || host.id === enterpriseRouter) throw new CommandError('Interface already has an IPv4 address');
          if (iface.address === address) throw new CommandError('Address is already assigned');
          if (host.interfaces.length >= 32) throw new CommandError('Virtual address limit reached');
          host.interfaces.push({ ...iface, address, prefix: cidr.prefix, secondary: true });
          return;
        }
        iface.address = address;
        iface.prefix = cidr.prefix;
      }
      return;
    }
    throw new CommandError('Unsupported ip syntax. See help ip.');
  }

  private egress(host: Host, target: Interface) {
    const connected = host.interfaces.flatMap((iface) => this.onLink(iface, target.address)
      ? [{ iface, prefix: iface.prefix!, connected: true }] : []);
    const configured = this.routes(host.id).flatMap((route) => {
      const iface = this.routeInterfaces(host, route).find((candidate) => this.onLink(candidate, route.via));
      return iface && this.onLink(iface, route.via) && contains(route.destination, target.address)
        ? [{ iface, prefix: parseCidr(route.destination)!.prefix, connected: false }] : [];
    });
    const best = [...connected, ...configured].sort((left, right) => right.prefix - left.prefix)[0];
    if (!best || (best.connected && best.iface.segment !== target.segment)) return;
    if (this.routedScenario && !best.connected) {
      const router = this.getHost(enterpriseRouter);
      const entry = router.interfaces.find((iface) => iface.segment === best.iface.segment);
      const exit = router.interfaces.find((iface) => iface.segment === target.segment);
      if (!router.online || this.service(enterpriseRouter + '/routing').startedAt === null ||
          !entry || entry.address !== gateway(this.segmentCidr(best.iface)) || !this.onLink(entry, best.iface.address) ||
          !exit || !this.onLink(exit, target.address)) return;
    }
    return best.iface;
  }

  private route(from: string, to: Host, address?: string) {
    const target = address === undefined ? to.interfaces[0] : to.interfaces.find((iface) => iface.address === address);
    if (!target) return;
    if (this.editableRouting) {
      if (!target.address || target.up === false) return;
      if (from === to.id) return { source: target, target };
      const origin = this.hosts.get(from);
      if (origin) {
        const source = this.egress(origin, target);
        if (source && this.egress(to, source)) return { source, target };
      } else if (from === external && this.egress(to, {
        name: external, address: externalAddress, segment: external,
      })) return { source: undefined, target };
      return;
    }
    const interfaces = this.hosts.get(from)?.interfaces;
    const source = interfaces?.find(({ segment }) => segment === target.segment) ?? interfaces?.[0];
    return { source, target };
  }

  sourceAddress(from: string, to: Host, address: string) {
    return this.route(from, to, address)?.source?.address;
  }

  private segmentAllows(from: string, to: Host, target: Interface, source: Interface | undefined, protocol: Protocol) {
    if (protocol === 'ssh' && this.identityReview?.source === from && this.identityReview.target === to.id) return true;
    if (this.integratedReview && from === workstation && source?.segment === external &&
        protocol === 'ssh' && this.publicExerciseHost(to.id)) return true;
    const legacyRules: Rule[] = !this.operational && this.portalAccess === 'standard'
      ? [{ from: external, to: 'application', protocol: 'scenario-change', allow: true }, ...this.rules]
      : this.rules;
    const rules: Rule[] = from === workstation && !this.routedScenario
      ? [
        { from: external, to: 'application', protocol: 'icmp', allow: true },
        { from: external, to: 'application', protocol: 'ssh', allow: true },
        { from: external, to: 'operations', protocol: 'dns', allow: true },
        ...legacyRules
      ] : legacyRules;
    return rules.find((rule) => (!rule.from || rule.from === (source?.segment ?? external)) &&
      (!rule.to || rule.to === target.segment) && (!rule.protocol || rule.protocol === protocol))?.allow ?? false;
  }

  private permitted(from: string, to: Host, protocol: Protocol, port = 0,
    transport: Transport = protocol === 'icmp' ? 'icmp' : protocol === 'dns' ? 'udp' : 'tcp', address?: string) {
    const source = this.hosts.get(from);
    if (!to.online || (from !== external && !source?.online)) return false;
    if (from === to.id && address === undefined && protocol === 'local') return true;
    const route = this.route(from, to, address);
    if (!route) return false;
    if (from === to.id) return true;
    const policy = this.flowPolicy(from, to, route, protocol, port, transport);
    return policy.egress && policy.segment && policy.ingress;
  }

  private flowPolicy(from: string, to: Host, route: { source?: Interface; target: Interface },
    protocol: Protocol, port: number, transport: Transport) {
    const source = this.hosts.get(from);
    const packet = { source: route.source?.address ?? externalAddress, destination: route.target.address };
    const router = this.routedScenario ? this.getHost(enterpriseRouter) : undefined;
    const originSegment = route.source?.segment ?? external;
    const routed = router && from !== router.id && to.id !== router.id && originSegment !== route.target.segment;
    const transit = !routed || (
      router.firewall.permits('in', port, transport, { ...packet, iface: router.interfaces.find(({ segment }) => segment === originSegment)?.name }) &&
      router.firewall.permits('out', port, transport, { ...packet, iface: router.interfaces.find(({ segment }) => segment === route.target.segment)?.name }));
    return {
      egress: source?.firewall.permits('out', port, transport, { ...packet, iface: route.source?.name }) ?? true,
      segment: transit && this.segmentAllows(from, to, route.target, route.source, protocol),
      routed,
      ingress: to.firewall.permits('in', port, transport, { ...packet, iface: route.target.name }),
    };
  }

  reachable(from: string, target: Host, address?: string) {
    return this.permitted(from, target, 'icmp', 0, 'icmp', address);
  }

  sshSessionAvailable(from: string, target: Host, port: number, address?: string) {
    const ssh = this.services.get(target.id + '/sshd');
    if (this.routedScenario && ssh?.port === port) return this.available(from, ssh.id, address);
    if (this.routedScenario) return false;
    return !!ssh && ssh.startedAt !== null && this.permitted(from, target, 'ssh', port, 'tcp', address);
  }

  firewallDecision(from: string, to: Host, protocol: ProbeProtocol, port: number, transport: Transport, address?: string) {
    if (from === to.id) return [];
    const source = this.hosts.get(from);
    if (from !== external && !source?.online) return [];
    const route = this.route(from, to, address);
    if (!route) return [];
    const policy = this.flowPolicy(from, to, route, protocol, port, transport);
    return [
      ...(policy.routed && !policy.segment && this.getHost(enterpriseRouter).firewall.logging
        ? [{ host: enterpriseRouter, direction: 'FORWARD', allowed: false }] : []),
      ...(source?.firewall.enabled && source.firewall.logging
        ? [{ host: source.id, direction: 'OUT', allowed: policy.egress }] : []),
      ...(to.online && to.firewall.enabled && to.firewall.logging && policy.segment && policy.egress
        ? [{ host: to.id, direction: 'IN', allowed: policy.ingress }] : [])
    ];
  }

  allowsScenarioChange() {
    return this.permitted(external, this.getHost('web-01'), 'scenario-change');
  }

  available(from: string, id: string, address?: string): boolean {
    return this.serviceAvailable(from, id, [], undefined, address);
  }

  observeService(from: string, id: string, trace?: TrafficContext, address?: string, operationReady = true): boolean {
    return this.serviceAvailable(from, id, [], undefined, address, trace, operationReady);
  }

  localServiceReady(id: string) {
    const service = this.service(id);
    return this.inspectListener(service.deviceId, service).ready;
  }

  private inspectListener(from: string, service: Service, transport?: Transport, address?: string) {
    const { id } = service;
    const host = this.getHost(service.deviceId);
    const binding = service.bind && this.listenerAddresses(service);
    const destination = address ?? (binding ? binding[0] : undefined);
    const ready = (service.protocol !== 'local' || from === service.deviceId) &&
      !(binding && (!binding.length || (address !== undefined && !binding.includes(address)))) &&
      service.startedAt !== null && this.permitted(from, host, service.protocol, service.port, transport, destination) &&
      (id !== portal || this.portalProfile !== 'maintenance') &&
      (!this.commerce || this.commerce.configHealthy(this, id)) && serviceAccessAllowed(this, id);
    return { host, destination, ready };
  }

  private serviceAvailable(from: string, id: string, chain: readonly string[], transport?: Transport, address?: string,
    trace?: TrafficContext, operationReady = true): boolean {
    const service = this.service(id);
    const { host, destination, ready } = this.inspectListener(from, service, transport, address);
    const available = ready && operationReady &&
      !chain.includes(id) && service.dependencies.every((dependency) =>
        this.enterprise && dependency === dns ? this.resolverAvailable(service.deviceId, 'udp', undefined, trace, this.simulatedName('dns-01')) :
          this.serviceAvailable(service.deviceId, dependency, [...chain, id], undefined, undefined, trace));
    if (trace && service.protocol !== 'local' && service.protocol !== 'scenario-change') {
      const details = service.protocol === 'http' ? {
        kind: 'http', method: trace.transaction ? 'POST' : 'GET',
        host: this.simulatedName(host.id),
        path: trace.transaction ? (id === shopServices.application ? '/orders' : '/checkout') : '/',
      } as const : {
        kind: 'service', operation: service.protocol === 'auth' ? 'authentication' : service.protocol === 'mail' ? 'delivery' :
          service.protocol === 'database' ? 'connect' : 'health-check',
      } as const;
      this.observeTraffic({ ...trace, service: id, details }, from, host, service.protocol, service.port, transport ?? serviceTransports(service.protocol)[0],
        available ? 'completed' : 'unavailable', destination);
    }
    return available;
  }

  identityReview?: IdentityReview;
  traffic?: TrafficLedger;
  onCollectedTraffic?: (result: NonNullable<ReturnType<TrafficLedger['record']>>) => void;

  observeTraffic(trace: TrafficContext, from: string, to: Host, application: TrafficApplication, port: number,
    transport: Transport, status: TrafficStatus, address?: string) {
    if (!this.traffic || from === to.id) return;
    const route = this.route(from, to, address);
    const source = this.hosts.get(from);
    const origin = route?.source ?? source?.interfaces[0];
    const target = address === undefined ? to.interfaces[0] : to.interfaces.find((iface) => iface.address === address);
    if (!target?.address || (source && !origin?.address) || (!source && from !== external)) return;
    const path: TrafficPath = [];
    let reached = false;
    let policyDenied = false;
    if (route && (!source || source.online)) {
      const policy = this.flowPolicy(from, to, route, application, port, transport);
      policyDenied = !policy.egress || !policy.segment || !policy.ingress;
      const add = (host: string, iface: Interface, direction: 'in' | 'out') =>
        path.push({ host, iface: iface.name, segment: iface.segment, direction });
      if (policy.egress) {
        if (source && route.source) add(source.id, route.source, 'out');
        if (policy.routed) {
          const router = this.getHost(enterpriseRouter);
          const entry = router.interfaces.find(({ segment }) => segment === (route.source?.segment ?? external));
          const exit = router.interfaces.find(({ segment }) => segment === route.target.segment);
          if (entry) add(router.id, entry, 'in');
          if (exit && policy.segment) add(router.id, exit, 'out');
        }
        if (policy.segment && to.online) add(to.id, route.target, 'in');
        reached = policy.segment && policy.ingress && to.online;
      }
    }
    const sensor = application !== 'journal' ? path.find(({ host }) => this.trafficSensorStatus(host) === 'collecting') : undefined;
    const ssh = application === 'ssh' ? this.services.get(to.id + '/sshd') : undefined;
    const service = trace.service ?? (ssh?.port === port ? ssh.id : undefined);
    const details = trace.details?.kind === 'http' && reached && this.services.get(trace.service ?? '')?.startedAt != null
      ? { ...trace.details, response: trace.details.response ?? (status === 'completed' ?
        (trace.details.method === 'POST' ? 201 : 200) : 503) } as const
      : trace.details ?? (trace.sshAuthentication ? { kind: 'service', operation: 'authentication' } as const : undefined);
    const collected = this.traffic.record({ ...trace,
      service, details,
      ...(policyDenied && { policyDenied: true as const }),
      source: { host: from, address: origin?.address ?? externalAddress, iface: origin?.name ?? external,
        port: port ? 49152 + ((trace.at + port) % 16384) : 0 },
      destination: { host: to.id, address: target.address, iface: target.name, port },
      path, status, application, transport,
    }, sensor);
    if (collected) this.onCollectedTraffic?.(collected);
    return collected?.observation.correlation;
  }

  listenerAddresses(service: Service) {
    if (!service.bind) return ['*'];
    return this.getHost(service.deviceId).interfaces.filter(({ name, up, address }) =>
      name === service.bind && up !== false && !!address).map(({ address }) => address);
  }

  setResolver(hostId: string, address: string, now: number) {
    if (!isFictionalAddress(address)) throw new CommandError('Expected a fictional IPv4 host address');
    this.getHost(hostId).fs.systemFile(resolverPath, `nameserver ${address}\nsearch siege.test`, now);
  }

  private hostAt(address: string) {
    if (!address) return undefined;
    return [...this.hosts.values()].find(({ interfaces }) => interfaces.some((iface) => iface.address === address));
  }

  reloadForwarder(host: Host) {
    this.forwarderTargets.set(host.id, this.validateForwarder(host.fs.read('/', forwardingConfig, root)));
  }

  validateForwarder(contents: string) {
    const text = contents.trim();
    const address = /^Collector=(\S+)$/.exec(text)?.[1];
    if (!address || !isFictionalAddress(address)) throw new CommandError('Expected Collector=FICTIONAL_IPV4');
    return address;
  }

  forwardingStatus(from: string) {
    const unit = this.services.get(from + '/journal-forwarding');
    if (!unit || unit.startedAt === null) return 'stopped';
    const address = this.forwarderTargets.get(from);
    if (!address || this.hostAt(address)?.id !== this.service(collector).deviceId ||
        !this.available(from, collector, address)) return 'unreachable';
    if (!this.available(from, unit.id)) return 'unreachable';
    return 'connected';
  }

  trafficSensorStatus(host: string) {
    const unit = host + '/auditd';
    if (!this.services.has(unit)) return undefined;
    if (!this.available(host, unit)) return 'offline' as const;
    return this.forwardingStatus(host) === 'connected' ? 'collecting' as const : 'forwarding unavailable' as const;
  }

  observeForwarding(from: string, at: number, status = this.forwardingStatus(from)) {
    if (!this.traffic || status === 'stopped') return;
    const address = this.forwarderTargets.get(from);
    const target = address && this.hostAt(address);
    if (target) this.observeTraffic({ at, service: collector, details: { kind: 'service', operation: 'forward' } },
      from, target, 'journal', this.service(collector).port,
      'tcp', status === 'connected' ? 'completed' : 'unavailable', address);
  }

  private resolver(from: string, transport: PortTransport) {
    const host = this.hosts.get(from);
    let address = defaultResolver;
    if (host && this.operational) {
      try {
        address = /^nameserver (\S+)$/m.exec(host.fs.read('/', resolverPath, root))?.[1] ?? '';
      } catch (error) {
        if (!(error instanceof CommandError)) throw error;
        return;
      }
    }
    const server = this.hostAt(address);
    if (!server) return;
    const available = server.id === this.service(dns).deviceId && this.serviceAvailable(from, dns, [], transport, address);
    return { server, address, available };
  }

  private resolverAvailable(from: string, transport: PortTransport, probe?: DnsProbe, trace?: TrafficContext, name?: string) {
    if (name && trace) return this.dnsQuery(from, name, transport, probe, trace).available;
    const resolver = this.resolver(from, transport);
    if (!resolver) return false;
    const { server, address, available } = resolver;
    probe?.(server, transport, address, available);
    if (trace) this.observeTraffic({ ...trace, service: dns }, from, server, 'dns', 53, transport,
      available ? 'completed' : 'unavailable', address);
    return available;
  }

  requiredAvailable(from: string, id: string, trace?: TrafficContext, operationReady = true): boolean {
    if (this.commerce) {
      if (id === shopServices.checkout) return this.commerce.acceptingOrders(this);
      if (id === portal && !this.resolverAvailable(from, 'udp', undefined, trace, trace && shopDomain)) return false;
    }
    return id === dns ? this.resolverAvailable(from, 'udp', undefined, trace) :
      this.observeService(from, id, trace, undefined, operationReady);
  }

  observeLookup(from: string, hostname: string, trace: TrafficContext) {
    return !!this.dnsQuery(from, hostname, 'udp', undefined, trace).host;
  }

  resolveDns(from: string, hostname: string, transport: PortTransport = 'udp', probe?: DnsProbe, trace?: TrafficContext) {
    const result = this.dnsQuery(from, hostname, transport, probe, trace);
    if (!result.available) throw new CommandError('Virtual DNS server unavailable');
    if (!result.host) throw new CommandError('NXDOMAIN');
    return result.host;
  }

  private dnsQuery(from: string, hostname: string, transport: PortTransport, probe?: DnsProbe, trace?: TrafficContext) {
    const resolver = this.resolver(from, transport);
    if (!resolver) return { available: false };
    const { server, address, available } = resolver;
    const name = hostname.toLowerCase().replace(/\.$/, '');
    const id = available ? this.records.get(name) : undefined;
    const host = id && (from !== workstation || this.publicExerciseHost(id)) ? this.getHost(id) : undefined;
    const answer = host?.interfaces[0].address;
    const details: DnsDetails | undefined = virtualName.test(name) ? {
      kind: 'dns', name, type: 'A', response: answer ? 'NOERROR' : available ? 'NXDOMAIN' : 'NO_RESPONSE',
      ...(answer && { answer, ttl: 60 as const }),
    } : undefined;
    probe?.(server, transport, address, available, details);
    if (trace) this.observeTraffic({ ...trace, service: dns, details }, from, server, 'dns', 53, transport,
      available ? 'completed' : 'unavailable', address);
    return { available, host: answer ? host : undefined };
  }

  simulatedName(id: string) {
    if (id === 'web-01' && this.commerce) return shopDomain;
    if (id === 'internal-01') return 'intranet.siege.test';
    return [...this.records].find(([, host]) => host === id)?.[0] ?? id + '.siege.test';
  }

  publicExerciseHost(id: string) {
    return id === 'web-01' || (this.enterprise && id === 'internal-01');
  }

  resolveTarget(from: string, target: string, probe?: DnsProbe) {
    return this.resolveEndpoint(from, target, probe).host;
  }

  resolveEndpoint(from: string, target: string, probe?: DnsProbe): Endpoint {
    const numeric = this.hostAt(target);
    if (numeric) return { host: numeric, address: target };
    const host = this.hosts.get(target) ?? (/^[a-z][\w-]*(\.[a-z0-9-]+)+\.?$/i.test(target) ?
      this.resolveDns(from, target, 'udp', probe) : undefined);
    if (host) return { host, address: host.interfaces[0].address };
    throw new CommandError(this.operational ? 'Virtual destination unavailable' : 'Unknown virtual target');
  }

  scan(from: string, target: Host, address?: string) {
    return [...this.services.values()].filter((unit) => unit.deviceId === target.id && unit.port > 0)
      .flatMap(({ id, port, protocol }) => serviceTransports(protocol)
        .filter((transport) => this.serviceAvailable(from, id, [], transport, address))
        .map((transport) => ({ port, protocol, transport })));
  }

  subnet(cidr: string): Endpoint[] {
    const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(2[4-9]|3[0-2])$/.exec(cidr);
    if (!parts || parts.slice(1, 5).some((octet) => Number(octet) > 255)) {
      throw new CommandError('Expected a virtual IPv4 subnet between /24 and /32');
    }
    const network = parts.slice(1, 4).map(Number).join('.') + '.';
    const size = 2 ** (32 - Number(parts[5]));
    const start = Math.floor(Number(parts[4]) / size) * size;
    return [...this.hosts.values()].flatMap((host) => host.interfaces.filter(({ address }) => {
      const last = Number(address.slice(network.length));
      return address.startsWith(network) && last >= start && last < start + size;
    }).map(({ address }) => ({ host, address })));
  }

  writePortalConfig(now: number) {
    this.getHost('web-01').fs.systemFile('/etc/portal.conf',
      `access_profile=${this.portalAccess}\napplication_profile=${this.portalProfile}`, now);
  }
}

import { z } from 'zod';
import { CommandError } from './filesystem';
import { timestamp } from './snapshotValidation';
import { compareRpmVersions, PackageAdvisory } from './advisories';

// DSA-5724-1 and Debian's archive acceptance for the previous Bookworm build.
export const opensshAdvisory = {
  id: 'CVE-2024-6387',
  package: 'openssh-server',
  previous: '1:9.2p1-2+deb12u2',
  fixed: '1:9.2p1-2+deb12u3',
  url: 'https://security-tracker.debian.org/tracker/DSA-5724-1',
  suite: 'bookworm-security',
  date: '2024-07-01',
  restart: 'sshd',
  dependencies: ['openssh-client', 'openssh-sftp-server'],
  distribution: 'Debian', release: '12 (bookworm)', format: 'deb', repository: 'security.siege.test',
} as const;

function versionParts(version: string) {
  const delimiter = version.indexOf(':');
  const epoch = delimiter === -1 ? '0' : version.slice(0, delimiter);
  const rest = version.slice(delimiter + 1);
  const separator = rest.lastIndexOf('-');
  return { epoch: BigInt(epoch), upstream: separator === -1 ? rest : rest.slice(0, separator),
    revision: separator === -1 ? '0' : rest.slice(separator + 1) };
}

function comparePart(left: string, right: string): number {
  const digit = (value: string) => /^[0-9]$/.test(value);
  const order = (value: string) => value === '~' ? -1 : !value || digit(value) ? 0 :
    value.charCodeAt(0) + (/^[A-Za-z]$/.test(value) ? 0 : 256);
  let l = 0;
  let r = 0;
  while (l < left.length || r < right.length) {
    while ((l < left.length && !digit(left[l])) || (r < right.length && !digit(right[r]))) {
      const difference = order(left[l] ?? '') - order(right[r] ?? '');
      if (difference) return Math.sign(difference);
      if (l < left.length) l++;
      if (r < right.length) r++;
    }
    const leftNumber = /^[0-9]+/.exec(left.slice(l))?.[0] ?? '';
    const rightNumber = /^[0-9]+/.exec(right.slice(r))?.[0] ?? '';
    const a = BigInt(leftNumber || '0');
    const b = BigInt(rightNumber || '0');
    if (a !== b) return a < b ? -1 : 1;
    l += leftNumber.length;
    r += rightNumber.length;
  }
  return 0;
}

export function compareDebianVersions(left: string, right: string): number {
  const a = versionParts(left);
  const b = versionParts(right);
  if (a.epoch !== b.epoch) return a.epoch < b.epoch ? -1 : 1;
  return comparePart(a.upstream, b.upstream) || comparePart(a.revision, b.revision);
}

const stateSchema = z.object({
  refreshed: timestamp.nullable(),
  updated: timestamp.nullable(),
  restarted: timestamp.nullable(),
  held: z.array(z.string()).max(8),
  verified: timestamp.nullable(),
  credited: z.boolean(),
}).strict();

export class PackageInventory {
  private state: z.infer<typeof stateSchema> = {
    refreshed: null, updated: null, restarted: null, held: [], verified: null, credited: false,
  };

  private readonly inventory: readonly string[];

  constructor(private readonly initiallyFixed: boolean, readonly advisory: PackageAdvisory = opensshAdvisory) {
    this.inventory = [advisory.package, ...advisory.dependencies];
  }

  snapshot() { return this.state; }

  restore(value: unknown, started: number, now: number) {
    const state = stateSchema.parse(value);
    const { refreshed, updated, restarted, verified, credited, held } = state;
    if ([refreshed, updated, restarted, verified].some((at) => at !== null && (at < started || at > now)) ||
        (updated !== null && (this.initiallyFixed || refreshed === null)) ||
        (restarted !== null && (!this.advisory.restart || updated === null || restarted < updated)) ||
        (verified !== null && !this.initiallyFixed &&
          (updated === null || verified < updated || (!!this.advisory.restart && (restarted === null || verified < restarted)))) ||
        (credited && (verified === null || this.initiallyFixed)) ||
        new Set(held).size !== held.length || held.some((pkg) => !this.inventory.includes(pkg))) {
      throw new Error('Invalid virtual package state');
    }
    this.state = state;
  }

  get version() {
    return this.initiallyFixed || this.state.updated !== null ? this.advisory.fixed : this.advisory.previous;
  }

  fixedBuild(version: string) {
    const { format, fixed, alternateFixes } = this.advisory;
    return !!alternateFixes?.includes(version) ||
      (format === 'rpm' ? compareRpmVersions : compareDebianVersions)(version, fixed) >= 0;
  }

  private get pendingRestart() {
    return !!this.advisory.restart && this.state.updated !== null && this.state.restarted === null;
  }

  get finding() {
    if (!this.fixedBuild(this.version)) return 'Vulnerable and unpatched';
    if (this.pendingRestart) return `Patched; ${this.advisory.restart} restart pending`;
    return 'Remediated';
  }

  get runtimeVersion() {
    return this.pendingRestart ? this.advisory.previous : this.version;
  }

  get verified() { return this.state.verified !== null; }
  get credited() { return this.state.credited; }
  get refreshedAt() { return this.state.refreshed; }

  verify(now: number) {
    if (this.finding !== 'Remediated' || this.verified) return false;
    this.state.verified = now;
    return true;
  }

  claimCredit() {
    if (this.initiallyFixed || !this.verified || this.state.credited) return false;
    this.state.credited = true;
    return true;
  }

  serviceStarted(now: number, unit = 'sshd') {
    if (this.advisory.restart === unit && this.pendingRestart) this.state.restarted = now;
  }

  run(command: string, args: string[], privileged: boolean, now: number, repository: () => boolean): string {
    if (this.advisory.format === 'rpm') return this.runRpm(command, args, privileged, now, repository);
    const { inventory, advisory } = this;
    const [action, option, name] = args;
    const grammar = args.join(' ');
    const listing = (version: string) => inventory.map((pkg) => `${pkg}/${advisory.suite} ${version} amd64`).join('\n');
    if (command === 'apt' && grammar === 'list --installed') return listing(this.version);
    if (command === 'apt' && grammar === 'list --upgradable') {
      if (this.state.refreshed === null) throw new CommandError('Refresh the virtual package index first');
      return this.fixedBuild(this.version) ? 'All tracked packages are current' : listing(advisory.fixed);
    }
    if (command === 'dpkg' && grammar === '-l') return inventory.map((pkg) => `ii  ${pkg}  ${this.version}  amd64`).join('\n');
    if (command === 'apt-mark' && grammar === 'showhold') return this.state.held.join('\n');
    if (args.length === 2 && inventory.some((pkg) => pkg === option)) {
      if (command === 'dpkg-query' && action === '-W') return option + '\t' + this.version;
      if (command === 'apt' && action === 'show') return `Package: ${option}\nVersion: ${this.version}\nArchitecture: amd64\nDistribution: ${advisory.distribution} ${advisory.release}`;
      if (command === 'apt-cache' && action === 'policy') return `${option}:\n  Installed: ${this.version}\n  Candidate: ${this.state.refreshed === null ? this.version : advisory.fixed}`;
      if (command === 'apt-mark' && (action === 'hold' || action === 'unhold')) {
        this.requireRoot(privileged);
        const pkg = option;
        this.state.held = this.state.held.filter((held) => held !== pkg);
        if (action === 'hold') this.state.held.push(pkg);
        return `${pkg}: ${action}`;
      }
    }
    const refresh = command === 'apt' && grammar === 'update';
    const upgrade = command === 'apt' && (grammar === 'upgrade' ||
      (args.length === 3 && action === 'install' && option === '--only-upgrade' &&
        (name === advisory.package || (advisory !== opensshAdvisory && inventory.includes(name)))));
    if (!refresh && !upgrade) throw new CommandError('Unsupported virtual package command');
    this.requireRoot(privileged);
    if (upgrade) {
      if (this.state.refreshed === null) throw new CommandError('Refresh the virtual package index first');
      if (this.fixedBuild(this.version)) return 'All tracked packages are current';
      if (this.state.held.length) throw new CommandError('Held package blocks the ' +
        (advisory === opensshAdvisory ? 'OpenSSH' : advisory.package) + ' update: ' + this.state.held.join(', '));
    }
    if (!repository()) throw new CommandError('Virtual security repository is unreachable');
    if (refresh) {
      this.state.refreshed = now;
      return `Index refreshed from ${advisory.suite}`;
    }
    return this.install(now);
  }

  private install(now: number) {
    this.state.updated = now;
    const restart = this.advisory.restart ? `\n${this.advisory.restart} restart required` : '';
    return `Updated ${this.inventory.join(', ')} to ${this.version}${restart}`;
  }

  private runRpm(command: string, args: string[], privileged: boolean, now: number, repository: () => boolean) {
    const { inventory, advisory } = this;
    const [action, option] = args;
    const syntax = args.join(' ');
    const rpm = (pkg: string) => `${pkg}-${this.version}.x86_64`;
    const listing = (version: string) => inventory.map((pkg) => `${pkg}.x86_64  ${version}  ${advisory.suite}`).join('\n');
    if (command === 'rpm' && syntax === '-qa') return inventory.map(rpm).join('\n');
    if (command === 'rpm' && args.length === 2 && action === '-q') {
      if (!inventory.includes(option)) throw new CommandError(`package ${option} is not installed`);
      return rpm(option);
    }
    if (command !== 'dnf') throw new CommandError('Unsupported virtual package command');
    if (syntax === 'list installed') return listing(this.version);
    const upgrade = syntax === 'update --security' || (args.length === 2 && action === 'upgrade' && inventory.includes(option));
    const advisoryQuery = syntax === 'updateinfo list' || syntax === 'updateinfo info';
    if (!upgrade && !advisoryQuery && syntax !== 'check-update') throw new CommandError('Unsupported virtual package command');
    if (upgrade) this.requireRoot(privileged);
    if (!repository()) throw new CommandError('Virtual security repository is unreachable');
    const current = this.fixedBuild(this.version);
    if (syntax === 'updateinfo info') return [
      `${advisory.id}  ${advisory.package}  ${advisory.fixed}`,
      ...(advisory.alternateFixes ?? []).map((build) => 'Historical security build: ' + build),
      advisory.url,
    ].join('\n');
    if (current) return 'All tracked packages are current';
    if (syntax === 'updateinfo list') return `${advisory.id}  Security  ${advisory.package}-${advisory.fixed}`;
    if (!upgrade) return listing(advisory.fixed);
    this.state.refreshed = now;
    return this.install(now);
  }

  private requireRoot(privileged: boolean) {
    if (!privileged) throw new CommandError('Operation requires a virtual administrator');
  }
}

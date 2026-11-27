import { z } from 'zod';
import { CommandError } from './filesystem';
import { timestamp } from './snapshotValidation';

export const kernelAdvisory = {
  id: 'CVE-2024-26585',
  url: 'https://security-tracker.debian.org/tracker/DSA-5658-1',
  date: '2024-04-13',
  source: 'linux',
  metapackage: 'linux-image-amd64',
  previous: { release: '6.1.0-18-amd64', version: '6.1.76-1' },
  fixed: { release: '6.1.0-20-amd64', version: '6.1.85-1' },
} as const;

const { previous, fixed, metapackage } = kernelAdvisory;
const image = (release: string) => 'linux-image-' + release;
export const virtualRebootMs = 5_000;
const bootSchema = z.object({
  at: timestamp, endsAt: timestamp,
  maintenanceServices: z.array(z.string()).max(16),
}).strict();
const stateSchema = z.object({
  installedAt: timestamp.nullable(),
  fixedBootedAt: timestamp.nullable(),
  reboot: bootSchema.nullable(),
  lastBoot: z.object({ at: timestamp, failedUnits: z.array(z.string()).max(16) }).strict().nullable(),
  disabledUnits: z.array(z.string()).max(16),
  verifiedAt: timestamp.nullable(),
  credited: z.boolean(),
}).strict();

export function assessKernel(distribution: string, architecture: string, version: string) {
  if (distribution !== 'bookworm' || architecture !== 'amd64') return 'Unknown';
  if (version === previous.version) return 'Vulnerable';
  if (version === fixed.version) return 'Fixed';
  return 'Unknown';
}

export class KernelInventory {
  private state: z.infer<typeof stateSchema> = {
    installedAt: null, fixedBootedAt: null, reboot: null, lastBoot: null,
    disabledUnits: [], verifiedAt: null, credited: false,
  };

  constructor(private readonly initiallyFixed: boolean, disabledUnits: string[]) {
    this.state.disabledUnits = disabledUnits;
  }

  snapshot() { return this.state; }

  restore(value: unknown, startedAt: number, now: number, refreshed: number | null, units: string[], required: string[]) {
    const state = stateSchema.parse(value);
    const { installedAt, fixedBootedAt, reboot, lastBoot, disabledUnits, verifiedAt, credited } = state;
    const invalidUnits = (list: string[]) =>
      new Set(list).size !== list.length || list.some((unit) => !units.includes(unit));
    if ([installedAt, fixedBootedAt, lastBoot?.at, reboot?.at, verifiedAt].some((at) =>
        at != null && (at < startedAt || at > now)) ||
        (installedAt !== null && (this.initiallyFixed || refreshed === null)) ||
        (fixedBootedAt !== null && (installedAt === null || fixedBootedAt < installedAt + virtualRebootMs ||
          !lastBoot || fixedBootedAt > lastBoot.at)) ||
        (lastBoot && (lastBoot.at < startedAt + virtualRebootMs || invalidUnits(lastBoot.failedUnits))) ||
        (reboot && (reboot.endsAt !== reboot.at + virtualRebootMs || reboot.endsAt <= now ||
          new Set(reboot.maintenanceServices).size !== reboot.maintenanceServices.length ||
          reboot.maintenanceServices.some((id) => !required.includes(id)) ||
          (reboot.maintenanceServices.length > 0 && (installedAt === null || fixedBootedAt !== null)) ||
          (lastBoot && lastBoot.at > reboot.at))) ||
        invalidUnits(disabledUnits) ||
        (verifiedAt !== null && !this.initiallyFixed && (fixedBootedAt === null || verifiedAt < fixedBootedAt)) ||
        (credited && (verifiedAt === null || this.initiallyFixed))) {
      throw new Error('Invalid virtual kernel state');
    }
    this.state = state;
  }

  get defaultKernel() { return this.initiallyFixed || this.state.installedAt !== null ? fixed : previous; }
  get running() { return this.initiallyFixed || this.state.fixedBootedAt !== null ? fixed : previous; }
  get pending() { return this.running !== this.defaultKernel; }
  get deadline() { return this.state.reboot?.endsAt; }
  get bootedAt() { return this.state.lastBoot?.at; }
  get maintenanceServices() { return this.state.reboot?.maintenanceServices ?? []; }
  get verified() { return this.state.verifiedAt !== null; }
  get credited() { return this.state.credited; }

  status(refreshed: boolean) {
    const finding = assessKernel('bookworm', 'amd64', this.running.version);
    return [
      kernelAdvisory.id + ' · ' + (this.pending ? 'Fixed image installed; reboot pending' : finding + ' running kernel'),
      `Running: ${this.running.release} (${kernelAdvisory.source} ${this.running.version})`,
      `Default boot: ${this.defaultKernel.release}`,
      `Available update: ${!refreshed ? 'refresh package index' : this.defaultKernel === fixed ? 'none' : image(fixed.release)}`,
      `Advisory: ${kernelAdvisory.url}`,
      ...(this.state.lastBoot ? [`Last boot: ${this.state.lastBoot.failedUnits.length
        ? 'startup failures in ' + this.state.lastBoot.failedUnits.join(', ') : 'successful'}`] : []),
      this.verified ? 'Remediation verified' : 'Verification pending',
    ].join('\n');
  }

  list(installed: boolean, dpkg = false) {
    const line = (name: string, version: string) => dpkg ? `ii  ${name}  ${version}  amd64` :
      `${name}/${version === fixed.version ? 'bookworm-security' : 'bookworm'} ${version} amd64`;
    if (!installed) return this.defaultKernel === fixed ? '' : line(metapackage, fixed.version);
    const images = [...(this.initiallyFixed ? [] : [previous]), ...(this.defaultKernel === fixed ? [fixed] : [])];
    return [line(metapackage, this.defaultKernel.version),
      ...images.map(({ release, version }) => line(image(release), version))].join('\n');
  }

  policy(name: string, refreshed: boolean) {
    if (![metapackage, image(previous.release), image(fixed.release)].includes(name)) return;
    const installed = name === metapackage ? this.defaultKernel.version :
      name === image(previous.release) && !this.initiallyFixed ? previous.version :
      name === image(fixed.release) && this.defaultKernel === fixed ? fixed.version : '(none)';
    const candidate = refreshed && name !== image(previous.release) ? fixed.version : installed;
    return `${name}:\n  Installed: ${installed}\n  Candidate: ${candidate}`;
  }

  install(now: number, privileged: boolean, refreshed: boolean, repository: () => boolean) {
    if (!privileged) throw new CommandError('Operation requires a virtual administrator');
    if (!refreshed) throw new CommandError('Refresh the virtual package index first');
    if (this.defaultKernel === fixed) return '';
    if (!repository()) throw new CommandError('Virtual security repository is unreachable');
    this.state.installedAt = now;
    return `Updated ${metapackage} and installed ${image(fixed.release)} (${fixed.version})\nReboot required`;
  }

  startReboot(now: number, maintenanceServices: string[]) {
    this.state.reboot = { at: now, endsAt: now + virtualRebootMs, maintenanceServices };
  }

  finishBoot(now: number, failedUnits: string[]) {
    if (this.pending) this.state.fixedBootedAt = now;
    this.state.reboot = null;
    this.state.lastBoot = { at: now, failedUnits };
  }

  enabled(unit: string) { return !this.state.disabledUnits.includes(unit); }

  setEnabled(unit: string, enabled: boolean) {
    this.state.disabledUnits = this.state.disabledUnits.filter((name) => name !== unit);
    if (!enabled) this.state.disabledUnits.push(unit);
  }

  verify(now: number) {
    if (this.verified) return false;
    this.state.verifiedAt = now;
    return true;
  }

  claimCredit() {
    if (this.initiallyFixed || !this.verified || this.credited) return false;
    this.state.credited = true;
    return true;
  }
}

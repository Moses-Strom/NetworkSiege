export interface PackageAdvisory {
  id: string;
  package: string;
  previous: string;
  fixed: string;
  alternateFixes?: readonly string[];
  url: string;
  suite: string;
  date: string;
  restart?: string;
  dependencies: readonly string[];
  distribution: string;
  release: string;
  format: 'deb' | 'rpm';
  repository: string;
}

export const enterpriseScenarioDate = '2025-07-01';

export const jammyCurl: PackageAdvisory = {
  id: 'CVE-2023-38545', package: 'curl', previous: '7.81.0-1ubuntu1.13',
  fixed: '7.81.0-1ubuntu1.14', dependencies: ['libcurl4'],
  distribution: 'Ubuntu', release: '22.04 (jammy)', format: 'deb', suite: 'jammy-security',
  date: '2023-10-11', repository: 'jammy.security.siege.test',
  url: 'https://ubuntu.com/security/notices/USN-6429-1',
};

export const nobleSudo: PackageAdvisory = {
  id: 'CVE-2025-32463', package: 'sudo', previous: '1.9.15p5-3ubuntu5',
  fixed: '1.9.15p5-3ubuntu5.24.04.1', dependencies: [],
  distribution: 'Ubuntu', release: '24.04 (noble)', format: 'deb', suite: 'noble-security',
  date: '2025-06-30', repository: 'noble.security.siege.test',
  url: 'https://ubuntu.com/security/notices/USN-7604-1',
};

export const rockyOpenSsh: PackageAdvisory = {
  id: 'CVE-2024-6387', package: 'openssh-server', previous: '8.7p1-38.el9_4',
  fixed: '8.7p1-38.el9_4.1', alternateFixes: ['8.7p1-38.el9_4.security.0.5'],
  dependencies: ['openssh', 'openssh-clients'], restart: 'sshd',
  distribution: 'Rocky Linux', release: '9', format: 'rpm', suite: 'baseos',
  date: '2024-07-03', repository: 'rocky.security.siege.test',
  url: 'https://rockylinux.org/news/2024-07-01-openssh-sigalrm-regression',
};

function compareRpmPart(left: string, right: string) {
  const segments = /[0-9]+|[A-Za-z]+|[~^]/g;
  const a = left.match(segments) ?? [];
  const b = right.match(segments) ?? [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const l = a[i];
    const r = b[i];
    if (l === r) continue;
    if (l === '~' || r === '~') return l === '~' ? -1 : 1;
    if (!l || !r) return l ? 1 : -1;
    if (l === '^' || r === '^') return l === '^' ? -1 : 1;
    const ln = /^\d/.test(l);
    const rn = /^\d/.test(r);
    if (ln !== rn) return ln ? 1 : -1;
    if (ln) {
      const x = BigInt(l);
      const y = BigInt(r);
      if (x !== y) return x < y ? -1 : 1;
    } else {
      return l < r ? -1 : 1;
    }
  }
  return 0;
}

export function compareRpmVersions(left: string, right: string) {
  const parse = (evr: string) => {
    const [epoch, build] = evr.includes(':') ? evr.split(':') : ['0', evr];
    const [version, release = ''] = build.split('-');
    return { epoch: BigInt(epoch), version, release };
  };
  const a = parse(left);
  const b = parse(right);
  if (a.epoch !== b.epoch) return a.epoch < b.epoch ? -1 : 1;
  return compareRpmPart(a.version, b.version) || compareRpmPart(a.release, b.release);
}

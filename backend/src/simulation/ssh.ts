import { z } from 'zod';
import { Account, CommandError, inGroup, operator, root, VirtualFilesystem } from './filesystem';
import { checkedMap, checkKeys, portNumber, timestamp, virtualPath } from './snapshotValidation';

const configPath = '/etc/ssh/sshd_config';
export const groupIds: ReadonlyMap<string, number> = new Map([['root', 0], ['ops', 1000], ['deploy', 1001], ['users', 1003],
  ['portal-data', 1010], ['directory-data', 1011], ['inventory-data', 1012], ['order-data', 1013], ['handover', 1014]]);
type Identity = Account & { locked: boolean; password: boolean };
const identityName = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
export const managedCredentials = ['operations-key', 'operations-cert'] as const;
export const managedCredentialSchema = z.enum(managedCredentials);
type ManagedCredential = z.infer<typeof managedCredentialSchema>;
type TrustProfile = 'key' | 'certificate';
export type ReviewTrust = { credential: 'portal-review' | 'directory-review' | 'order-review'; user: string;
  profile: TrustProfile; issuer?: string; principal?: string };
const certificateAuthority = 'directory-operations-ca';
const principal = 'operations-admin';
const certificateLifetime = 30 * 60_000;
const trustSnapshot = z.object({
  version: z.literal(1),
  revokedAt: timestamp.optional(),
  caTrusted: z.boolean(),
  principalAllowed: z.boolean(),
}).strict();
const snapshot = z.object({
  accounts: z.array(z.object({
    name: identityName, uid: z.number().int().nonnegative(), group: identityName, home: virtualPath,
    locked: z.boolean(), password: z.boolean(),
    groups: z.array(identityName).max(8).optional(), kind: z.enum(['local', 'directory', 'service']).optional(),
  }).strict()).max(12),
  effective: z.object({
    PermitRootLogin: z.boolean(), PasswordAuthentication: z.boolean(), PubkeyAuthentication: z.boolean(),
    Port: portNumber, AllowUsers: z.array(identityName), AllowGroups: z.array(identityName),
  }).strict(),
  managedTrust: trustSnapshot.optional(),
  reviewTrust: trustSnapshot.optional(),
}).strict();

function parseConfig(text: string) {
  const config = {
    PermitRootLogin: false, PasswordAuthentication: false, PubkeyAuthentication: true,
    Port: 22, AllowUsers: [] as string[], AllowGroups: [] as string[]
  };
  const seen = new Set<string>();
  for (const [index, line] of text.split('\n').entries()) {
    const [key, ...values] = line.split('#', 1)[0].trim().split(/\s+/);
    if (!key) continue;
    const fail = () => { throw new CommandError(`${configPath} line ${index + 1}: invalid or duplicate ${key}`); };
    if (seen.has(key)) fail();
    seen.add(key);
    switch (key) {
      case 'PermitRootLogin': case 'PasswordAuthentication': case 'PubkeyAuthentication':
        if (values.length !== 1 || !['yes', 'no'].includes(values[0])) fail();
        config[key] = values[0] === 'yes';
        break;
      case 'Port':
        if (values.length !== 1 || !/^[1-9][0-9]{0,4}$/.test(values[0]) || Number(values[0]) > 65535) fail();
        config.Port = Number(values[0]);
        break;
      case 'AllowUsers': case 'AllowGroups':
        if (!values.length || values.some((value) => !/^[a-z][a-z0-9-]{0,31}$/.test(value))) fail();
        config[key] = values;
        break;
      default: fail();
    }
  }
  return config;
}

export class VirtualSsh {
  private readonly accounts = new Map<string, Identity>();
  private effective: ReturnType<typeof parseConfig>;
  private managedTrust?: z.infer<typeof trustSnapshot>;
  private review?: { binding: ReviewTrust; trust: z.infer<typeof trustSnapshot> };
  private accountDirectoryRestricted = false;

  snapshot() {
    return { accounts: [...this.accounts.values()], effective: this.effective,
      ...(this.managedTrust && { managedTrust: this.managedTrust }),
      ...(this.review && { reviewTrust: this.review.trust }) };
  }

  restore(value: unknown, now = this.startedAt) {
    const state = snapshot.parse(value);
    const trust = state.managedTrust;
    const review = state.reviewTrust;
    if (!!review !== !!this.review || (review &&
        ((review.revokedAt !== undefined && (review.revokedAt < this.startedAt || review.revokedAt > now)) ||
          (this.review!.binding.profile === 'key' && (review.caTrusted || review.principalAllowed)))) ||
        !!trust !== !!this.trustProfile ||
        (trust && ((trust.revokedAt !== undefined && (trust.revokedAt < this.startedAt || trust.revokedAt > now)) ||
          (this.trustProfile === 'key' && (trust.caTrusted || trust.principalAllowed))))) {
      throw new Error('Invalid managed SSH trust state');
    }
    const accounts = checkedMap(state.accounts.map((account) => [account.name, account]));
    checkKeys(accounts, this.accounts);
    for (const [name, account] of accounts) {
      const original = this.account(name);
      if (original.uid !== account.uid || original.home !== account.home || original.password !== account.password ||
          account.kind !== original.kind || (account.groups !== undefined) !== (original.groups !== undefined) ||
          account.groups?.some((group) => group === 'root' || !groupIds.has(group)) ||
          new Set(account.groups).size !== (account.groups?.length ?? 0) ||
          !this.knownGroup(account.group) || (account.group === 'root') !== (account.uid === 0)) {
        throw new Error('Invalid virtual account identity');
      }
      this.accounts.set(name, account);
    }
    this.effective = state.effective;
    this.managedTrust = trust;
    if (this.review && review) this.review.trust = review;
  }

  constructor(private readonly fs: VirtualFilesystem, private readonly startedAt: number, exposed: boolean, variant: boolean,
    allowPassword = true, private readonly trustProfile?: TrustProfile) {
    const now = startedAt;
    if (trustProfile) this.managedTrust = { version: 1, caTrusted: trustProfile === 'certificate',
      principalAllowed: trustProfile === 'certificate' };
    const identities: Account[] = [root, operator];
    if (exposed) identities.push(
      { name: 'release', uid: 1001, group: 'deploy', home: '/home/release' },
      { name: 'support', uid: 1002, group: 'ops', home: '/home/support' }
    );
    for (const account of identities) {
      this.accounts.set(account.name, { ...account, locked: false, password: exposed && account.name !== 'release' });
      if (account.uid > 1000) {
        fs.create('/', account.home, root, now, 'directory');
        fs.chown('/', account.home, root, account, now);
      }
      fs.create('/', account.home + '/.ssh', account, now, 'directory');
      fs.chmod('/', account.home + '/.ssh', account, 0o700, now);
      const key = account.home + '/.ssh/authorized_keys';
      fs.create('/', key, account, now, 'file');
      fs.chmod('/', key, account, 0o600, now);
      const card = account.name === 'release' ? 'release-card' : account.uid <= 1000 ? 'ops-card' : '';
      const keys = card ? ['virtual-key ' + card] : [];
      if (trustProfile === 'key' && account.name === operator.name) keys.push('virtual-key operations-key');
      fs.write('/', key, keys.join('\n'), account, now);
    }
    fs.create('/', '/etc/ssh', root, now, 'directory');
    fs.systemFile(configPath, ['PermitRootLogin no', 'PubkeyAuthentication yes',
      'PasswordAuthentication ' + (exposed && allowPassword ? 'yes' : 'no'), 'Port 22'].join('\n'), now, 0o600);
    fs.systemFile('/etc/sudoers', '%ops ALL\n', now, 0o440);
    fs.systemFile('/etc/crontab', exposed
      ? '*/5 * * * * release /opt/portal/report' : '', now, exposed && variant ? 0o666 : 0o644);
    if (exposed) {
      fs.create('/', '/opt', root, now, 'directory');
      fs.create('/', '/opt/portal', root, now, 'directory');
      fs.systemFile('/opt/portal/report', '# Virtual portal availability report', now, 0o755);
    }
    fs.systemFile('/var/log/auth.log', '', now, 0o640);
    this.syncAccounts(now);
    this.effective = this.validate();
  }

  provision(account: Account, now: number) {
    if (this.accounts.has(account.name)) throw new Error('Duplicate scenario account');
    this.accounts.set(account.name, { ...account, locked: false, password: false });
    if (account.kind !== 'service') {
      this.fs.create('/', account.home, root, now, 'directory');
      this.fs.chown('/', account.home, root, account, now);
      this.fs.chmod('/', account.home, account, 0o750, now);
    }
    this.syncAccounts(now);
  }

  configureReview(binding: ReviewTrust, now: number) {
    const certificate = binding.profile === 'certificate';
    this.review = { binding, trust: { version: 1, caTrusted: certificate, principalAllowed: certificate } };
    if (certificate) return;
    const user = this.account(binding.user);
    const directory = user.home + '/.ssh';
    this.fs.create('/', directory, user, now, 'directory');
    this.fs.chmod('/', directory, user, 0o700, now);
    const file = directory + '/authorized_keys';
    this.fs.create('/', file, user, now, 'file');
    this.fs.chmod('/', file, user, 0o600, now);
    this.fs.write('/', file, 'virtual-key ' + binding.credential, user, now);
  }

  enableSupplementaryGroups(name: string, groups: string[], now: number) {
    this.account(name).groups = [];
    this.change(name, '-G', groups.join(',') || 'none', now);
  }

  limitAccountDirectory(now: number) {
    this.accountDirectoryRestricted = true;
    this.syncAccounts(now);
  }

  account(name: string) {
    const account = this.accounts.get(name);
    if (!account) throw new CommandError('Unknown virtual account');
    return account;
  }

  private knownGroup(group: string) {
    const id = groupIds.get(group);
    return id !== undefined && (id < 1010 || this.accountDirectoryRestricted);
  }

  sudo(account: Account) {
    return account.uid === 0 || this.fs.read('/', '/etc/sudoers', root).split('\n')
      .some((line) => [account.group, ...(account.groups ?? [])].some((group) => line === `%${group} ALL`) ||
        line === `${account.name} ALL`);
  }

  change(name: string, option: string, value: string, now: number) {
    const account = this.account(name);
    if (option === '-L' || option === '-U') account.locked = option === '-L';
    else if (option === '-g' && value !== 'root' && this.knownGroup(value) && account.uid !== 0) account.group = value;
    else if (option === '-G' && account.groups !== undefined && /^([a-z-]+(,[a-z-]+)*|none)$/.test(value)) {
      const groups = value === 'none' ? [] : value.split(',');
      if (groups.length > 8 || new Set(groups).size !== groups.length ||
          groups.some((group) => group === 'root' || !groupIds.has(group))) throw new CommandError('Invalid supplementary groups');
      account.groups = groups;
    }
    else throw new CommandError('Unsupported account change');
    this.syncAccounts(now);
  }

  validate(text = this.fs.read('/', configPath, root)) { return parseConfig(text); }
  reload() { this.effective = this.validate(); return this.effective.Port; }

  private loginAccount(name: string): Identity | undefined {
    const user = this.accounts.get(name);
    const config = this.effective;
    if (!user || user.locked || user.kind === 'service' || (user.uid === 0 && !config.PermitRootLogin) ||
        (config.AllowUsers.length && !config.AllowUsers.includes(user.name)) ||
        (config.AllowGroups.length && !config.AllowGroups.some((group) => inGroup(user, group)))) return;
    return user;
  }

  authenticate(name: string, identity: string): Identity | undefined {
    const user = this.loginAccount(name);
    const config = this.effective;
    if (!user) return;
    // Cards are scenario inventory identifiers. No password or private key material exists.
    if (identity === 'support-card' && name === 'support' && config.PasswordAuthentication && user.password) return user;
    if (!['release-card', 'ops-card'].includes(identity) || !config.PubkeyAuthentication) return;
    if (this.hasAuthorizedKey(user, identity)) return user;
    return undefined;
  }

  get managedCredential(): ManagedCredential | undefined {
    return this.trustProfile === 'key' ? 'operations-key' :
      this.trustProfile === 'certificate' ? 'operations-cert' : undefined;
  }

  evaluateManaged(name: string, credential: ManagedCredential | ReviewTrust['credential'], now: number) {
    const review = this.review?.binding.credential === credential ? this.review : undefined;
    const trust = review?.trust ?? (credential === this.managedCredential ? this.managedTrust : undefined);
    if (!trust) return { reason: 'credential unknown on this host' };
    if (trust.revokedAt !== undefined) return { reason: 'credential revoked' };
    const user = this.loginAccount(name);
    if (!user || user.name !== (review?.binding.user ?? operator.name) || !this.effective.PubkeyAuthentication) {
      return { reason: 'account or SSH policy denied' };
    }
    if ((review?.binding.profile ?? this.trustProfile) === 'key') {
      return this.hasAuthorizedKey(user, credential) ? { user } : { reason: 'key authorization missing or unsafe' };
    }
    if (!trust.caTrusted) return { reason: 'certificate issuer untrusted' };
    if (!trust.principalAllowed) return { reason: 'certificate principal unauthorized' };
    if (now < this.startedAt || now >= this.startedAt + certificateLifetime) {
      return { reason: 'certificate outside its validity interval' };
    }
    return { user };
  }

  inspectTrust(includeReview = true): string {
    const operations = this.inspectOperationsTrust();
    if (!includeReview || !this.review) return operations;
    const { binding, trust } = this.review;
    const detail = binding.profile === 'key'
      ? (this.hasAuthorizedKey(this.account(binding.user), binding.credential) ? 'authorized key' : 'key authorization missing or unsafe')
      : `Issuer ${binding.issuer} (${trust.caTrusted ? 'trusted' : 'untrusted'}) · Principal ${binding.principal} (${trust.principalAllowed ? 'authorized' : 'unauthorized'}) · Valid until ${new Date(this.startedAt + certificateLifetime).toISOString()}`;
    return operations + `\n${binding.credential} · ${binding.user} · ${detail} · ${trust.revokedAt === undefined ? 'not revoked' : 'revoked'}`;
  }

  private inspectOperationsTrust() {
    const trust = this.managedTrust;
    if (!trust) throw new CommandError('Managed SSH trust unavailable');
    const status = trust.revokedAt === undefined ? 'not revoked' : 'revoked at ' + new Date(trust.revokedAt).toISOString();
    if (this.trustProfile === 'key') {
      const authorized = this.hasAuthorizedKey(this.account(operator.name), 'operations-key');
      return `operations-key (synthetic public key) · operator · ${authorized ? 'authorized' : 'authorization missing or unsafe'} · ${status}`;
    }
    return [
      `operations-cert (synthetic user certificate) · operator · ${status}`,
      `Issuer ${certificateAuthority} · ${trust.caTrusted ? 'trusted' : 'untrusted'}`,
      `Principal ${principal} · ${trust.principalAllowed ? 'authorized' : 'unauthorized'}`,
      `Valid from ${new Date(this.startedAt).toISOString()} until ${new Date(this.startedAt + certificateLifetime).toISOString()}`,
    ].join('\n');
  }

  changeTrust(action: string, subject: string, now: number): boolean {
    if (this.review) {
      const { binding, trust } = this.review;
      if (subject === binding.credential && (action === 'revoke' || action === 'reinstate')) {
        const revoke = action === 'revoke';
        if (revoke === (trust.revokedAt !== undefined)) return false;
        trust.revokedAt = revoke ? now : undefined;
        return true;
      }
      if (binding.profile === 'certificate' && subject === binding.issuer && ['trust-ca', 'untrust-ca'].includes(action)) {
        const next = action === 'trust-ca';
        if (trust.caTrusted === next) return false;
        trust.caTrusted = next;
        return true;
      }
      if (binding.profile === 'certificate' && subject === binding.principal && ['allow-principal', 'deny-principal'].includes(action)) {
        const next = action === 'allow-principal';
        if (trust.principalAllowed === next) return false;
        trust.principalAllowed = next;
        return true;
      }
    }
    const trust = this.managedTrust;
    if (trust && subject === this.managedCredential && (action === 'revoke' || action === 'reinstate')) {
      const revoke = action === 'revoke';
      if (revoke === (trust.revokedAt !== undefined)) return false;
      trust.revokedAt = revoke ? now : undefined;
      return true;
    }
    if (trust && this.trustProfile === 'certificate') {
      if (subject === certificateAuthority && (action === 'trust-ca' || action === 'untrust-ca')) {
        if (trust.caTrusted === (action === 'trust-ca')) return false;
        trust.caTrusted = action === 'trust-ca';
        return true;
      }
      if (subject === principal && (action === 'allow-principal' || action === 'deny-principal')) {
        if (trust.principalAllowed === (action === 'allow-principal')) return false;
        trust.principalAllowed = action === 'allow-principal';
        return true;
      }
    }
    throw new CommandError('Unsupported managed SSH trust change');
  }

  private hasAuthorizedKey(user: Identity, identity: string): boolean {
    const directory = user.home + '/.ssh';
    const key = directory + '/authorized_keys';
    try {
      if ([user.home, directory, key].some((path) => {
        const { owner, mode } = this.fs.stat('/', path, user);
        return (owner !== user.name && owner !== 'root') || (mode & 0o022) !== 0;
      })) return false;
      return this.fs.read('/', key, user).split('\n').includes('virtual-key ' + identity);
    } catch (error) {
      if (!(error instanceof CommandError)) throw error;
    }
    return false;
  }

  private syncAccounts(now: number) {
    const users = [...this.accounts.values()];
    const mode = this.accountDirectoryRestricted ? 0o640 : 0o644;
    this.fs.systemFile('/etc/passwd', users.map((user) =>
      `${user.name}:x:${user.uid}:${groupIds.get(user.group)}::${user.home}:${user.kind === 'service' ? '/sbin/nologin' : '/bin/bash'}`).join('\n'), now, mode);
    this.fs.systemFile('/etc/group', [...groupIds].filter(([, gid]) => gid < 1010 || users.some((user) => user.kind))
      .map(([group, gid]) =>
      `${group}:x:${gid}:${users.filter((user) => inGroup(user, group)).map((user) => user.name).join(',')}`).join('\n'), now, mode);
    this.fs.systemFile('/etc/shadow', users.map(({ name, locked, password }) =>
      `${name}:${locked ? '!' : password ? '[virtual-password]' : '*'}:0:0:99999:7:::`).join('\n'), now, 0o640);
  }
}

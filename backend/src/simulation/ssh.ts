import { Account, CommandError, operator, root, VirtualFilesystem } from './filesystem';

const configPath = '/etc/ssh/sshd_config';
type Identity = Account & { locked: boolean; password: boolean };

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

  constructor(private readonly fs: VirtualFilesystem, now: number, exposed: boolean, variant: boolean) {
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
      fs.write('/', key, card ? 'virtual-key ' + card : '', account, now);
    }
    fs.create('/', '/etc/ssh', root, now, 'directory');
    fs.systemFile(configPath, ['PermitRootLogin no', 'PubkeyAuthentication yes',
      'PasswordAuthentication ' + (exposed ? 'yes' : 'no'), 'Port 22'].join('\n'), now, 0o600);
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

  account(name: string) {
    const account = this.accounts.get(name);
    if (!account) throw new CommandError('Unknown virtual account');
    return account;
  }

  sudo(account: Account) {
    return account.uid === 0 || this.fs.read('/', '/etc/sudoers', root).split('\n')
      .some((line) => line === `%${account.group} ALL` || line === `${account.name} ALL`);
  }

  change(name: string, option: string, value: string, now: number) {
    const account = this.account(name);
    if (option === '-L' || option === '-U') account.locked = option === '-L';
    else if (option === '-g' && ['ops', 'deploy', 'users'].includes(value) && account.uid !== 0) account.group = value;
    else throw new CommandError('Unsupported account change');
    this.syncAccounts(now);
  }

  validate() { return parseConfig(this.fs.read('/', configPath, root)); }
  reload() { this.effective = this.validate(); return this.effective.Port; }

  authenticate(name: string, identity: string): Identity | undefined {
    const user = this.accounts.get(name);
    const config = this.effective;
    if (!user || user.locked || (user.uid === 0 && !config.PermitRootLogin) ||
        (config.AllowUsers.length && !config.AllowUsers.includes(user.name)) ||
        (config.AllowGroups.length && !config.AllowGroups.includes(user.group))) return;
    // Cards are scenario inventory identifiers. No password or private key material exists.
    if (identity === 'support-card' && name === 'support' && config.PasswordAuthentication && user.password) return user;
    if (!['release-card', 'ops-card'].includes(identity) || !config.PubkeyAuthentication) return;
    const directory = user.home + '/.ssh';
    const key = directory + '/authorized_keys';
    try {
      if ([user.home, directory, key].some((path) => {
        const { owner, mode } = this.fs.stat('/', path, user);
        return (owner !== user.name && owner !== 'root') || (mode & 0o022) !== 0;
      })) return;
      if (this.fs.read('/', key, user).split('\n').includes('virtual-key ' + identity)) return user;
    } catch (error) {
      if (!(error instanceof CommandError)) throw error;
    }
    return undefined;
  }

  private syncAccounts(now: number) {
    const users = [...this.accounts.values()];
    const groups = new Map([['root', 0], ['ops', 1000], ['deploy', 1001], ['users', 1003]]);
    this.fs.systemFile('/etc/passwd', users.map((user) =>
      `${user.name}:x:${user.uid}:${groups.get(user.group)}::${user.home}:/bin/bash`).join('\n'), now);
    this.fs.systemFile('/etc/group', [...groups].map(([group, gid]) =>
      `${group}:x:${gid}:${users.filter((user) => user.group === group).map((user) => user.name).join(',')}`).join('\n'), now);
    this.fs.systemFile('/etc/shadow', users.map(({ name, locked, password }) =>
      `${name}:${locked ? '!' : password ? '[virtual-password]' : '*'}:0:0:99999:7:::`).join('\n'), now, 0o640);
  }
}

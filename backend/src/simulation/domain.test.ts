import { operator, VirtualFilesystem } from './filesystem';
import { authentication, dns, external, forwardingConfig, portal, VirtualNetwork } from './network';
import { interpret, terminalCommandNames, TerminalContext } from './terminal';
import { terminalOutputLimit } from '../../../shared';

const now = 1_000;

it('creates, lists, copies, moves and removes bounded virtual files', () => {
  const fs = new VirtualFilesystem('web-01', now);
  fs.create(operator.home, 'notes', operator, now, 'directory');
  fs.create(operator.home, 'notes/empty', operator, now, 'file');
  fs.transfer(operator.home, '/etc/hostname', 'notes', operator, now + 1, false);
  expect(fs.read(operator.home, 'notes/hostname', operator)).toBe('web-01');
  fs.transfer(operator.home, 'notes/hostname', 'notes/.archived', operator, now + 2, true);
  const cwd = fs.cd(operator.home, 'notes', operator);
  expect(fs.ls(cwd, '.', operator, false, false)).toBe('empty');
  expect(fs.ls(cwd, '.', operator, true, true)).toContain('-rw-r--r--  operator ops');
  fs.remove(cwd, '.archived', operator);
  expect(() => fs.read(cwd, '.archived', operator)).toThrow('No such file');
  expect(() => fs.remove(operator.home, 'notes', operator)).toThrow('Only regular files');
});

it('checks directory traversal, protected writes and copy/move permissions', () => {
  const fs = new VirtualFilesystem('web-01', now);
  for (const path of ['/root', '/root/../etc/hostname']) {
    expect(() => fs.cd('/', path, operator)).toThrow('Permission denied');
  }
  expect(fs.cd('/', '../../', operator)).toBe('/');
  expect(() => fs.create('/', '/etc/new', operator, now, 'file')).toThrow('Permission denied');
  expect(() => fs.create('/', '/etc/hostname', operator, now, 'file')).toThrow('Permission denied');
  expect(() => fs.transfer('/', '/etc/hostname', '/tmp/hostname', operator, now, true)).toThrow('Permission denied');
  expect(() => fs.remove('/', '/etc/hostname', operator)).toThrow('Permission denied');
  expect(fs.read('/', '/etc/hostname', operator)).toBe('web-01');
});

it('rejects files beyond the virtual storage limit and permits writes after removal', () => {
  const fs = new VirtualFilesystem('web-01', now);
  for (let index = 0; index < 118; index++) fs.create(operator.home, 'note' + index, operator, now, 'file');
  expect(() => fs.create(operator.home, 'extra', operator, now, 'file')).toThrow('Virtual filesystem is full');
  fs.remove(operator.home, 'note0', operator);
  expect(() => fs.create(operator.home, 'extra', operator, now, 'file')).not.toThrow();
});

it('preserves editor revisions across snapshot decoding and detects same-tick file replacement', () => {
  const fs = new VirtualFilesystem('web-01', now);
  const original = fs.openEditor('/', '/etc/hostname', operator).revision;
  const restored = new VirtualFilesystem('web-01', now);
  restored.restore(JSON.parse(JSON.stringify(fs.snapshot())));
  expect(restored.openEditor('/', '/etc/hostname', operator).revision).toBe(original);
  restored.create('/', '/tmp/draft', operator, now, 'file');
  const before = restored.openEditor('/', '/tmp/draft', operator).revision;
  restored.remove('/', '/tmp/draft', operator);
  restored.create('/', '/tmp/draft', operator, now, 'file');
  expect(restored.openEditor('/', '/tmp/draft', operator).revision).not.toBe(before);
});

it('uses policy, service dependencies and DNS independently', () => {
  const net = new VirtualNetwork(now);
  const web = net.getHost('web-01');
  expect(net.reachable(external, web)).toBe(false);
  expect(net.available(external, portal)).toBe(true);
  expect(net.available('web-01', 'dns-01/sshd')).toBe(false);
  expect(net.resolveDns('soc-01', 'PORTAL.SIEGE.TEST.')).toBe(web);
  net.service(dns).startedAt = null;
  expect(() => net.resolveTarget('soc-01', 'portal.siege.test')).toThrow('DNS server unavailable');
  expect(net.resolveTarget('soc-01', '192.0.2.20')).toBe(web);
  expect(net.available(external, portal)).toBe(true);
  net.service(authentication).startedAt = null;
  expect(net.service(portal).startedAt).toBe(now);
  expect(net.available(external, portal)).toBe(false);
  net.portalAccess = 'restricted';
  expect(net.allowsScenarioChange()).toBe(false);
});

it('honors the selected collector address and host firewall for journal forwarding', () => {
  const network = new VirtualNetwork(now, true, 'interfaces', 'beginner');
  const web = network.getHost('web-01');
  const soc = network.getHost('soc-01');
  web.fs.systemFile(forwardingConfig, 'Collector=192.0.2.60', now);
  network.reloadForwarder(web);
  expect(network.forwardingStatus(web.id)).toBe('unreachable');
  network.enableDualHomedCollector();
  expect(network.forwardingStatus(web.id)).toBe('connected');
  expect(network.sourceAddress(soc.id, web, web.interfaces[0].address)).toBe('192.0.2.60');
  expect(network.sourceAddress(soc.id, network.getHost('dns-01'), '198.51.100.53')).toBe('198.51.100.60');
  soc.firewall.configure(['deny', '19532/tcp']);
  soc.firewall.configure(['enable']);
  expect(network.forwardingStatus(web.id)).toBe('unreachable');
  expect(network.reachable(web.id, soc, web.interfaces[0].address)).toBe(false);
});

it('runs the supported literal CLI subset and rejects shell constructs, options and unknown targets', () => {
  const network = new VirtualNetwork(now);
  const context: TerminalContext = {
    cwd: operator.home, host: network.getHost('web-01'), network, now: now + 5000,
    log: (unit) => unit ?? 'journal',
    service: (operation, unit) => operation + ' ' + unit,
    portalConfig: (args) => args.join(' ')
  };
  const run = (line: string) => interpret(context, line);
  expect(run('cd "/etc"').cwd).toBe('/etc');
  expect(run('pwd').output).toBe('/etc');
  expect(run('cat hostname').output).toBe('web-01');
  expect(run('hostname').output).toBe('web-01');
  expect(run('whoami').output).toBe('operator');
  expect(run('id').output).toContain('gid=1000(ops)');
  expect(run('ps').output).toContain('nginx');
  expect(run('uptime').output).toBe('up 5s');
  expect(run('systemctl status nginx.service').output).toBe('status nginx');
  expect(run('journalctl -u nginx.service').output).toBe('nginx');
  expect(run('tail -n 1 /etc/passwd').output).toMatch(/^operator:/);
  expect(run('ping -c 1 dns-01').output).toContain('1 received');
  expect(run('curl http://portal.siege.test').exitCode).toBe(0);
  expect(run('dig portal.siege.test').output).toContain('192.0.2.20');
  expect(run('clear').clear).toBe(true);
  expect(run('help rm').output).toContain('rm FILE');
  expect(run('help rm').output).toContain('Recursive removal and force flags are unsupported.');
  expect(run('help').output).not.toContain('rm FILE');
  expect(run('help').output).toContain('help ALL');
  const inventory = run('help ALL');
  expect(run('HELP all')).toEqual(inventory);
  expect(run('Help All')).toEqual(inventory);
  const names = [...inventory.output.matchAll(/^  ([\w-]+) +—/gm)].map(([, name]) => name);
  expect(names.sort()).toEqual(['cat', 'cd', 'chgrp', 'chmod', 'clear', 'cp', 'curl', 'dig', 'edit', 'find', 'grep',
    'groups', 'help', 'hostname', 'id', 'ip', 'journalctl', 'ls', 'man', 'mkdir', 'mv', 'ping', 'portalctl', 'ps',
    'pwd', 'rm', 'ss', 'stat', 'systemctl', 'tail', 'touch', 'uptime', 'whoami'].sort());
  expect(terminalCommandNames).toEqual(expect.arrayContaining(names));
  expect(inventory.output.length).toBeLessThanOrEqual(terminalOutputLimit);
  expect(run('help ALL 0').exitCode).toBe(1);
  expect(run('help ALL 9999').exitCode).toBe(1);
  expect(run('help topics').output).toContain('Traffic Analysis');
  expect(run('help discovery').output).toContain('help COMMAND');
  expect(run('help --search firewall').output).toContain('ufw');
  expect(run('man ls').output).toBe(run('help ls').output);
  expect(run('ls -R').output).toContain('See help ls');
  for (const command of ['ls -R', 'pwd; pwd', 'cat /etc/hostname | hostname', 'echo x', 'constructor',
    'cat "hostname', 'cp "hostname"backup', 'curl https://localhost', 'ping 127.0.0.1', 'dig example.org',
    'tail -n 101 /etc/passwd', 'rm -rf /', 'touch ../../invalid']) {
    expect(run(command).exitCode).toBe(1);
  }
  expect(run('pwd').cwd).toBe('/etc');
});

it('filters only authorized virtual file and journal data through a bounded literal pipeline', () => {
  const network = new VirtualNetwork(now);
  network.getHost('web-01').fs.systemFile('/etc/shadow', 'root:protected', now, 0o600);
  const run = (line: string) => interpret({
    cwd: operator.home, host: network.getHost('web-01'), network, now,
    log: (unit) => unit === 'nginx' ? 'Portal ready\nPortal stopped | offline\nDNS ready' : '',
    service: () => '', portalConfig: () => '',
  }, line);
  expect(run('grep web /etc/hostname').output).toBe('web-01');
  expect(run('grep -i WEB /etc/hostname').output).toBe('web-01');
  expect(run('cat /etc/hostname|grep -i WEB').output).toBe('web-01');
  expect(run('journalctl -u nginx | grep "stopped | offline"').output).toBe('Portal stopped | offline');
  expect(run('journalctl -u nginx | grep absent')).toMatchObject({ output: '', exitCode: 1 });
  expect(run('grep web').output).toContain('file or piped input');
  for (const line of ['grep root /etc/shadow', 'cat /etc/shadow | grep root']) {
    expect(run(line)).toMatchObject({ output: expect.stringContaining('Permission denied'), exitCode: 1 });
  }
  for (const line of ['grep -x web /etc/hostname', 'cat /etc/hostname || grep web', 'grep x | grep y',
    'cat /etc/hostname | grep web /etc/hostname', 'cat /etc/hostname | grep web | grep web',
    'touch /tmp/unsupported | grep x', 'cat /etc/hostname | grep "$(pwd)"']) {
    expect(run(line).exitCode).toBe(1);
  }
  expect(run('cat /tmp/unsupported').output).toContain('No such file');
});

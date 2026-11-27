import type { TerminalResult } from '../../../shared';
import { Account, CommandError, operator, root } from './filesystem';
import { Transport } from './firewall';
import { Host, Service, VirtualNetwork, portal, serviceTransports } from './network';
import { groupIds } from './ssh';

export interface TerminalContext {
  cwd: string;
  user?: Account;
  access?: {
    login: (target: string, identity: string, port: number) => string;
    logout: () => string;
    probe: (target: Host, protocol: 'icmp' | 'http', allowed: boolean, address: string) => void;
    dnsProbe: (target: Host, transport: Transport, address: string) => void;
    discover: (target: Host) => void;
    observeExposure: (target: Host, endpoints: { port: number; protocol: Service['protocol']; transport: 'tcp' | 'udp' }[], address: string) => void;
    admin: (operation: string, args: string[], user: Account) => string | void;
    canElevate: (name: string) => boolean;
    canProbe: (target: Host) => boolean;
    fileEdited: (path: string) => void;
    recover: () => string;
  };
  host: Host;
  network: VirtualNetwork;
  now: number;
  log: (unit?: string) => string;
  service: (operation: string, unit: string) => string;
  portalConfig: (args: string[]) => string;
  observeEnvironment?: () => void;
  observeServiceCheck?: (unit: string) => void;
}

interface Command {
  usage: string;
  run: (context: TerminalContext, args: string[]) => string | void;
}

function tokenize(line: string) {
  const input = line.trim();
  if (!input) return [];
  const word = String.raw`(?:"[^"]*"|'[^']*'|[^\s"']+)`;
  if (!new RegExp(`^${word}(?:\\s+${word}){0,11}$`).test(input)) {
    throw new CommandError('Invalid command syntax');
  }
  const tokens = input.match(new RegExp(word, 'g')) ?? [];
  return tokens.map((word) => /^['"]/.test(word) ? word.slice(1, -1) : word);
}

function splitPipeline(line: string) {
  if (/[\u0000-\u001f\u007f;&<>$\x60\\]/.test(line)) throw new CommandError('Shell operators and escapes are unsupported');
  let quote: string | undefined;
  let pipe = -1;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (quote) {
      if (char === quote) quote = undefined;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '|') {
      if (pipe !== -1) throw new CommandError('Only one virtual pipe is supported');
      pipe = index;
    }
  }
  return pipe === -1 ? [line] : [line.slice(0, pipe), line.slice(pipe + 1)];
}

function operands(args: string[], min: number, max = min) {
  if (args.length < min || args.length > max || args.some((arg) => !arg || arg.startsWith('-'))) {
    throw new CommandError('Invalid arguments or unsupported option');
  }
}

function grepFilter(args: string[], piped: boolean) {
  const insensitive = args[0] === '-i';
  const values = insensitive ? args.slice(1) : args;
  operands(values, 1, piped ? 1 : 2);
  const [pattern, file] = values;
  if (!piped && !file) throw new CommandError('grep expects a virtual file or piped input', 2);
  const normalize = (line: string) => insensitive ? line.toLowerCase() : line;
  const needle = normalize(pattern);
  return {
    file,
    filter(text: string) {
      const matches = text.split('\n').filter((line) => normalize(line).includes(needle));
      if (!matches.length) throw new CommandError('');
      return matches.join('\n');
    },
  };
}

function unitName(unit: string) {
  return unit.replace(/\.service$/, '');
}

const userOf = (ctx: TerminalContext) => ctx.user ?? operator;

function admin(ctx: TerminalContext, operation: string, args: string[]) {
  if (!ctx.access) throw new CommandError('Command available in the operational exercise');
  return ctx.access.admin(operation, args, userOf(ctx));
}

function requireVisibleTarget(access: TerminalContext['access'], target: Host) {
  if (access && !access.canProbe(target)) throw new CommandError('Virtual destination unavailable');
}

const commands: ReadonlyMap<string, Command> = new Map(Object.entries({
  pwd: { usage: 'pwd', run: ({ cwd }, args) => { operands(args, 0); return cwd; } },
  ls: { usage: 'ls [-l] [-a] [PATH]', run: (ctx, args) => {
    const flags = args.filter((arg) => /^-[al]+$/.test(arg)).join('');
    const paths = args.filter((arg) => !/^-[al]+$/.test(arg));
    operands(paths, 0, 1);
    const listing = ctx.host.fs.ls(ctx.cwd, paths[0] ?? '.', userOf(ctx), flags.includes('a'), flags.includes('l'));
    ctx.observeEnvironment?.();
    return listing;
  } },
  cd: { usage: 'cd [DIRECTORY]', run: (context, args) => {
    operands(args, 0, 1);
    context.cwd = context.host.fs.cd(context.cwd, args[0] ?? userOf(context).home, userOf(context));
  } },
  cat: { usage: 'cat FILE', run: (ctx, args) => {
    operands(args, 1); return ctx.host.fs.read(ctx.cwd, args[0], userOf(ctx));
  } },
  touch: { usage: 'touch FILE', run: (ctx, args) => {
    operands(args, 1); ctx.host.fs.create(ctx.cwd, args[0], userOf(ctx), ctx.now, 'file');
  } },
  mkdir: { usage: 'mkdir DIRECTORY', run: (ctx, args) => {
    operands(args, 1); ctx.host.fs.create(ctx.cwd, args[0], userOf(ctx), ctx.now, 'directory');
  } },
  cp: { usage: 'cp SOURCE DEST', run: (ctx, args) => {
    operands(args, 2); ctx.host.fs.transfer(ctx.cwd, args[0], args[1], userOf(ctx), ctx.now, false);
  } },
  mv: { usage: 'mv SOURCE DEST', run: (ctx, args) => {
    operands(args, 2); ctx.host.fs.transfer(ctx.cwd, args[0], args[1], userOf(ctx), ctx.now, true);
  } },
  rm: { usage: 'rm FILE', run: (ctx, args) => { operands(args, 1); ctx.host.fs.remove(ctx.cwd, args[0], userOf(ctx)); } },
  whoami: { usage: 'whoami', run: (ctx, args) => {
    operands(args, 0);
    ctx.observeEnvironment?.();
    return userOf(ctx).name;
  } },
  hostname: { usage: 'hostname', run: ({ host }, args) => { operands(args, 0); return host.id; } },
  ip: { usage: 'ip addr [show] | ip addr add|del|replace ADDRESS/PREFIX dev INTERFACE | ip link show | ip link set dev INTERFACE up|down | ip route show | ip route add|del DESTINATION via GATEWAY dev INTERFACE', run: (ctx, args) => {
    const { host, network } = ctx;
    const [kind, action] = args;
    if (kind === 'addr' && (args.length === 1 || (args.length === 2 && action === 'show'))) {
      return host.interfaces.map(({ name, address, segment, prefix, up }) =>
        `${name}  ${address || '(unaddressed)'}  ${segment}${prefix === undefined ? '' : `  /${prefix}  ${up ? 'UP' : 'DOWN'}`}`).join('\n');
    }
    if (kind === 'link' && action === 'show' && args.length === 2) {
      return host.interfaces.filter(({ secondary }) => !secondary)
        .map(({ name, up }) => `${name}  ${up === false ? 'DOWN' : 'UP'}`).join('\n');
    }
    if (kind === 'route' && action === 'show' && args.length === 2 && network.editableRouting) return network.routeStatus(host);
    return admin(ctx, 'ip', args);
  } },
  id: { usage: 'id', run: (ctx, args) => {
    operands(args, 0, 1);
    if (args.length && !ctx.host.ssh) throw new CommandError('Invalid arguments');
    const user = args.length ? ctx.host.ssh!.account(args[0]) : userOf(ctx);
    const gid = groupIds.get(user.group);
    return `uid=${user.uid}(${user.name}) gid=${gid}(${user.group}) groups=${gid}(${user.group})`;
  } },
  ps: { usage: 'ps', run: ({ host, network }, args) => {
    operands(args, 0);
    const processes = [...network.services.values()].flatMap((service, index) =>
      service.deviceId === host.id && service.startedAt !== null ? [`${100 + index}   root      ${service.unit}`] : []);
    return ['PID   USER      COMMAND', '1     root      systemd', ...processes].join('\n');
  } },
  ss: { usage: 'ss -lntu', run: ({ host, network }, args) => {
    if (args.length !== 1 || args[0] !== '-lntu') throw new CommandError('Expected ss -lntu');
    const listeners = [...network.services.values()].filter((unit) => unit.deviceId === host.id && unit.startedAt !== null);
    return ['Netid State  Local Address:Port', ...listeners.flatMap((service) =>
      network.listenerAddresses(service).flatMap((address) => serviceTransports(service.protocol)
        .map((transport) => `${transport}   ${transport === 'tcp' ? 'LISTEN' : 'UNCONN'} ${address}:${service.port}`)))]
      .join('\n');
  } },
  uptime: { usage: 'uptime', run: ({ now, host, network }, args) => {
    operands(args, 0);
    const bootedAt = network.kernels.get(host.id)?.bootedAt ?? network.startedAt;
    return `up ${Math.floor((now - bootedAt) / 1000)}s`;
  } },
  systemctl: { usage: 'systemctl status|start|stop|restart|reload|enable|disable UNIT', run: (ctx, args) => {
    operands(args, 2);
    const operation = args[0];
    const unit = unitName(args[1]);
    try {
      const output = ctx.access ? admin(ctx, 'systemctl', [operation, unit]) : ctx.service(operation, unit);
      if (operation === 'status') ctx.observeServiceCheck?.(unit);
      return output;
    } catch (error) {
      if (operation === 'status' && error instanceof CommandError && error.exitCode === 3) ctx.observeServiceCheck?.(unit);
      throw error;
    }
  } },
  journalctl: { usage: 'journalctl [-u UNIT]', run: ({ log }, args) => {
    if (!args.length) return log();
    if (args.length !== 2 || args[0] !== '-u') throw new CommandError('Expected journalctl [-u UNIT]');
    operands(args.slice(1), 1);
    const unit = unitName(args[1]);
    return log(unit === 'ssh' ? 'sshd' : unit);
  } },
  tail: { usage: 'tail [-n 1..100] FILE', run: (ctx, args) => {
    const count = args[0] === '-n' && /^[1-9][0-9]{0,2}$/.test(args[1]) ? Number(args[1]) : 10;
    const files = args[0] === '-n' && args.length === 3 && count <= 100 && /^[1-9][0-9]{0,2}$/.test(args[1])
      ? args.slice(2) : args;
    operands(files, 1);
    return ctx.host.fs.read(ctx.cwd, files[0], userOf(ctx)).split('\n').slice(-count).join('\n');
  } },
  ping: { usage: 'ping [-c 1] HOST', run: ({ host, network, access }, args) => {
    const targets = args[0] === '-c' && args[1] === '1' ? args.slice(2) : args;
    operands(targets, 1);
    const { host: target, address } = network.resolveEndpoint(host.id, targets[0], access?.dnsProbe);
    requireVisibleTarget(access, target);
    const reachable = network.reachable(host.id, target, address);
    access?.probe(target, 'icmp', reachable, address);
    if (!reachable) throw new CommandError('Destination Host Unreachable');
    return `Reply from ${address}: icmp_seq=1\n1 packet transmitted, 1 received`;
  } },
  curl: { usage: 'curl http://HOST[:80][/]', run: ({ host, network, access }, args) => {
    operands(args, 1);
    const target = /^http:\/\/([\w.-]+)(?::80)?\/?$/.exec(args[0]);
    if (!target) throw new CommandError('Only virtual HTTP on port 80 and path / is supported');
    const { host: destination, address } = network.resolveEndpoint(host.id, target[1], access?.dnsProbe);
    requireVisibleTarget(access, destination);
    const service = [...network.services.values()].find((unit) => unit.deviceId === destination.id && unit.protocol === 'http');
    const available = !!service && network.available(host.id, service.id, address);
    access?.probe(destination, 'http', available, address);
    if (!available) throw new CommandError('curl: Virtual HTTP service unavailable');
    return service.id === portal ? (network.commerce ? 'E-commerce storefront · status OK' :
      network.enterprise ? 'Corporate Enterprise · status OK' : 'Small Business Portal · status OK')
      : 'Virtual HTTP service · status OK';
  } },
  dig: { usage: 'dig [+tcp] HOSTNAME', run: ({ host, network, access }, args) => {
    const tcp = args[0] === '+tcp';
    const names = tcp ? args.slice(1) : args;
    operands(names, 1);
    const target = network.resolveDns(host.id, names[0], tcp ? 'tcp' : 'udp', access?.dnsProbe);
    requireVisibleTarget(access, target);
    access?.discover(target);
    return `${names[0].replace(/\.$/, '')}.  60  IN  A  ${target.interfaces[0].address}`;
  } },
  nmap: { usage: 'nmap HOST | nmap -sn SUBNET', run: ({ host, network, access }, args) => {
    if (access && args.length === 2 && args[0] === '-sn') {
      const visible = network.subnet(args[1]).filter(({ host: target, address }) =>
        access.canProbe(target) && network.reachable(host.id, target, address));
      for (const { host: target, address } of visible) access.probe(target, 'icmp', true, address);
      return visible.length ? visible.map(({ address }) => address + '  up').join('\n') : 'No virtual hosts responded';
    }
    operands(args, 1);
    if (!access) throw new CommandError('Command available in the operational exercise');
    const { host: target, address } = network.resolveEndpoint(host.id, args[0], access?.dnsProbe);
    requireVisibleTarget(access, target);
    const services = network.scan(host.id, target, address);
    const reachable = network.reachable(host.id, target, address);
    if (services.length) access.discover(target);
    access.probe(target, 'icmp', reachable, address);
    if (!reachable && !services.length) throw new CommandError('No virtual response');
    access.observeExposure(target, services, address);
    return [`Scan report for ${address}`, ...services.map(({ port, protocol, transport }) =>
      `${port}  open  ${protocol} (${transport})`)].join('\n');
  } },
  ssh: { usage: 'ssh [-p PORT] -i CARD USER@HOST', run: ({ access }, args) => {
    const withPort = args[0] === '-p';
    const [flag, identity, target] = withPort ? args.slice(2) : args;
    const port = withPort ? Number(args[1]) : 22;
    if (!access || flag !== '-i' || args.length !== (withPort ? 5 : 3) ||
        (withPort && (!/^[1-9][0-9]{0,4}$/.test(args[1]) || port > 65535)) ||
        !/^[a-z][a-z0-9-]{0,31}@[a-z0-9.-]{1,253}$/i.test(target)) {
      throw new CommandError('Expected ssh [-p PORT] -i CARD USER@HOST');
    }
    return access.login(target, identity, port);
  } },
  exit: { usage: 'exit', run: ({ access }, args) => {
    operands(args, 0);
    if (!access) throw new CommandError('No virtual SSH session');
    return access.logout();
  } },
  recovery: { usage: 'recovery sudo', run: ({ access }, args) => {
    if (args.length !== 1 || args[0] !== 'sudo' || !access) throw new CommandError('Recovery console unavailable');
    return access.recover();
  } },
  grep: { usage: 'grep [-i] TEXT FILE\ncat FILE | grep [-i] TEXT\njournalctl [-u UNIT] | grep [-i] TEXT', run: (ctx, args) => {
    const { file, filter } = grepFilter(args, false);
    return filter(ctx.host.fs.read(ctx.cwd, file, userOf(ctx)));
  } },
  find: { usage: 'find PATH [-name NAME]', run: (ctx, args) => {
    if (args.length !== 1 && (args.length !== 3 || args[1] !== '-name')) throw new CommandError('Expected find PATH [-name NAME]');
    return ctx.host.fs.find(ctx.cwd, args[0], userOf(ctx), args[2]);
  } },
  stat: { usage: 'stat PATH', run: (ctx, args) => {
    operands(args, 1);
    const file = ctx.host.fs.stat(ctx.cwd, args[0], userOf(ctx));
    return `${file.path}  ${file.kind}  ${file.owner}:${file.group}  ${file.mode.toString(8)}  ${new Date(file.modifiedAt).toISOString()}`;
  } },
  groups: { usage: 'groups [USER]', run: (ctx, args) => {
    operands(args, 0, 1);
    if (!args.length || args[0] === userOf(ctx).name) return userOf(ctx).group;
    if (!ctx.host.ssh) throw new CommandError('Unknown virtual account');
    return ctx.host.ssh.account(args[0]).group;
  } },
  chmod: { usage: 'chmod MODE PATH', run: (ctx, args) => {
    operands(args, 2);
    if (!/^[0-7]{3}$/.test(args[0])) throw new CommandError('Expected a three-digit octal mode');
    ctx.host.fs.chmod(ctx.cwd, args[1], userOf(ctx), parseInt(args[0], 8), ctx.now);
  } },
  chown: { usage: 'chown OWNER PATH', run: (ctx, args) => {
    operands(args, 2);
    if (!ctx.host.ssh) throw new CommandError('Account administration unavailable');
    ctx.host.fs.chown(ctx.cwd, args[1], userOf(ctx), ctx.host.ssh.account(args[0]), ctx.now);
  } },
  chgrp: { usage: 'chgrp GROUP PATH', run: (ctx, args) => {
    operands(args, 2);
    if (!groupIds.has(args[0])) throw new CommandError('Unknown virtual group');
    ctx.host.fs.chgrp(ctx.cwd, args[1], userOf(ctx), args[0], ctx.now);
  } },
  edit: { usage: 'edit FILE LINE "TEXT" (0 appends; empty text deletes)', run: (ctx, args) => {
    if (args.length !== 3 || !/^[0-9]{1,3}$/.test(args[1])) throw new CommandError('Expected edit FILE LINE "TEXT"');
    const { path } = ctx.host.fs.stat(ctx.cwd, args[0], userOf(ctx));
    if (ctx.access && ['/etc/passwd', '/etc/group', '/etc/shadow', '/etc/portal.conf', '/var/log/auth.log',
      '/var/log/syslog', '/etc/resolv.conf'].includes(path)) throw new CommandError('This virtual file is managed by its service');
    const text = ctx.host.fs.read(ctx.cwd, args[0], userOf(ctx));
    const lines = text ? text.split('\n') : [];
    const line = Number(args[1]);
    if (line > lines.length || (!line && !args[2])) throw new CommandError('Invalid line number');
    if (!line) lines.push(args[2]);
    else lines.splice(line - 1, 1, ...(args[2] ? [args[2]] : []));
    const edited = lines.join('\n');
    if (edited.length > 4096) throw new CommandError('Virtual file exceeds edit limit');
    ctx.host.fs.write(ctx.cwd, args[0], edited, userOf(ctx), ctx.now);
    ctx.access?.fileEdited(path);
  } },
  sudo: { usage: 'sudo COMMAND [ARGUMENTS]', run: (ctx, args) => {
    const [name, ...rest] = args;
    if (!ctx.access?.canElevate(name) || !ctx.host.ssh?.sudo(userOf(ctx))) throw new CommandError('sudo: Permission denied');
    if (!['cat', 'edit', 'chmod', 'chown', 'chgrp', 'usermod', 'passwd', 'sshd', 'systemctl', 'ufw', 'portalctl', 'journalctl',
      'sshctl', 'resolverctl', 'ip', 'apt', 'apt-mark', 'dnf', 'reboot', 'shutdown', 'shopctl', 'detectctl'].includes(name)) {
      throw new CommandError('Unsupported sudo command');
    }
    return commands.get(name)!.run({ ...ctx, user: root }, rest);
  } },
  usermod: { usage: 'usermod -L|-U USER | usermod -g GROUP USER', run: (ctx, args) => admin(ctx, 'usermod', args) },
  passwd: { usage: 'passwd -S|-l|-u USER', run: (ctx, args) => admin(ctx, 'passwd', args) },
  sshd: { usage: 'sshd -t', run: (ctx, args) => admin(ctx, 'sshd', args) },
  sshctl: { usage: 'sshctl list | sshctl disconnect USER', run: (ctx, args) => admin(ctx, 'sshctl', args) },
  ufw: { usage: 'ufw status [verbose] | enable | disable | [delete] allow|deny [in|out] PORT[/tcp|/udp] | [delete] allow|deny in|out on INTERFACE from ADDRESS|any to ADDRESS|any port PORT proto tcp|udp | default allow|deny incoming|outgoing | logging on|off', run: (ctx, args) => admin(ctx, 'ufw', args) },
  apt: { usage: 'apt update | list --installed | list --upgradable | upgrade | install linux-image-amd64 | install --only-upgrade PACKAGE | show PACKAGE', run: (ctx, args) => admin(ctx, 'apt', args) },
  'apt-cache': { usage: 'apt-cache policy PACKAGE', run: (ctx, args) => admin(ctx, 'apt-cache', args) },
  'apt-mark': { usage: 'apt-mark showhold | hold PACKAGE | unhold PACKAGE', run: (ctx, args) => admin(ctx, 'apt-mark', args) },
  dpkg: { usage: 'dpkg -l', run: (ctx, args) => admin(ctx, 'dpkg', args) },
  'dpkg-query': { usage: 'dpkg-query -W PACKAGE', run: (ctx, args) => admin(ctx, 'dpkg-query', args) },
  rpm: { usage: 'rpm -q PACKAGE | rpm -qa', run: (ctx, args) => admin(ctx, 'rpm', args) },
  dnf: { usage: 'dnf list installed | check-update | updateinfo list|info | update --security | upgrade PACKAGE', run: (ctx, args) => admin(ctx, 'dnf', args) },
  patchctl: { usage: 'patchctl status|verify [kernel]', run: (ctx, args) => admin(ctx, 'patchctl', args) },
  uname: { usage: 'uname -r|-a', run: (ctx, args) => admin(ctx, 'uname', args) },
  reboot: { usage: 'reboot', run: (ctx, args) => admin(ctx, 'reboot', args) },
  shutdown: { usage: 'shutdown -r now', run: (ctx, args) => admin(ctx, 'shutdown', args) },
  resolverctl: { usage: 'resolverctl set ADDRESS', run: (ctx, args) => admin(ctx, 'resolverctl', args) },
  portalctl: { usage: 'portalctl status|restrict|restore|maintenance|request-maintenance HOST', run: (ctx, args) => {
    operands(args, 1, ctx.access ? 2 : 1); return ctx.access ? admin(ctx, 'portalctl', args) : ctx.portalConfig(args);
  } },
  exercisectl: { usage: 'exercisectl request intranet-check|account-check|portal-check (Enterprise) or checkout|notifications|storefront (E-commerce)', run: (ctx, args) => admin(ctx, 'exercisectl', args) },
  shopctl: { usage: 'shopctl status | check SERVICE | databases | inventory | sudo shopctl orders|grants|restore SERVICE|protect DRILL', run: (ctx, args) => admin(ctx, 'shopctl', args) },
  detectctl: { usage: 'detectctl rules | alerts [open|acknowledged] | show ID | ack ID | sudo detectctl enable|disable RULE', run: (ctx, args) => admin(ctx, 'detectctl', args) },
  clear: { usage: 'clear', run: (_, args) => { operands(args, 0); } },
  help: { usage: 'help [COMMAND]', run: (_, args): string => {
    operands(args, 0, 1);
    if (!args.length) return [...commands.values()].map(({ usage }) => usage).join('\n');
    const command = commands.get(args[0]);
    if (!command) throw new CommandError('Unknown virtual command');
    return command.usage;
  } }
} satisfies Record<string, Command>));

export function interpret(context: TerminalContext, line: string): TerminalResult {
  const prompt = `${userOf(context).name}@${context.host.id}:${context.cwd}${userOf(context).uid === 0 ? '#' : '$'}`;
  try {
    const [left, right] = splitPipeline(line);
    const [name, ...args] = tokenize(left);
    if (!name) throw new CommandError('Enter a virtual command');
    const command = commands.get(name);
    if (!command) throw new CommandError('Command not supported in the virtual terminal');
    let output: string;
    if (right !== undefined) {
      const [sink, ...sinkArgs] = tokenize(right);
      if ((name !== 'cat' && name !== 'journalctl') || sink !== 'grep') {
        throw new CommandError('Virtual pipes support cat or journalctl into grep');
      }
      const { filter } = grepFilter(sinkArgs, true);
      output = filter(command.run(context, args) ?? '');
    } else output = command.run(context, args) ?? '';
    return { prompt, cwd: context.cwd, output, exitCode: 0, ...(name === 'clear' && { clear: true }) };
  } catch (error) {
    if (!(error instanceof CommandError)) throw error;
    return { prompt, cwd: context.cwd, output: error.message, exitCode: error.exitCode };
  }
}

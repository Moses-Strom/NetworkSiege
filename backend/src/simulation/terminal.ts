import type { TerminalResult, VirtualEditor } from '../../../shared';
import { shopServices } from './commerce';
import { Account, CommandError, operator, root } from './filesystem';
import { Transport } from './firewall';
import { Host, Service, VirtualNetwork, portal, serviceTransports } from './network';
import { groupIds } from './ssh';
import { terminalHelp, terminalHelpEntries, terminalInventory } from './terminalHelp';
import { captureUsage } from './traffic';
import type { TrafficContext } from './traffic';

export interface TerminalContext {
  console?: {
    role: 'red' | 'blue'; remote: boolean; reviewRules: boolean; stagedAccess: boolean;
    detection: boolean; hasCapture: boolean;
  };
  nextHelp?: () => string;
  nano?: (user: Account, path?: string) => VirtualEditor;
  editor?: VirtualEditor;
  editorSave?: boolean;
  capture?: (user: Account, args: string[]) => string;
  cwd: string;
  user?: Account;
  access?: {
    login: (target: string, identity: string, port: number) => string;
    logout: () => string;
    probe: (target: Host, protocol: 'icmp' | 'http', allowed: boolean, address: string,
      metadata?: Pick<TrafficContext, 'service' | 'details'>) => void;
    dnsProbe: (target: Host, transport: 'tcp' | 'udp', address: string, available: boolean,
      details?: TrafficContext['details']) => void;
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
  log: (unit: string | undefined, user: Account) => string;
  service: (operation: string, unit: string) => string;
  portalConfig: (args: string[]) => string;
  observeEnvironment?: () => void;
  observeServiceCheck?: (unit: string) => string | void;
  observeHttp?: (host: Host, address: string, path: '/' | '/status') => string | undefined;
  httpPublications?: boolean;
  observeRead?: (path: string) => void;
  identityFollow?: () => string;
  restrictedIdentity?: boolean;
  observePrivilege?: (allowed: boolean) => void;
}

interface Command {
  usage: string;
  run: (context: TerminalContext, args: string[]) => string | void;
  supported?: (context: TerminalContext) => boolean;
  permission?: string | ((context: TerminalContext) => string);
}

function tokenize(line: string) {
  const input = line.trim();
  if (!input) return [];
  const word = String.raw`(?:"[^"]*"|'[^']*'|[^\s"']+)`;
  const maxArguments = /^(?:sudo\s+)?tcpdump(?:\s|$)/.test(input) ? 24 : 11;
  if (!new RegExp(`^${word}(?:\\s+${word}){0,${maxArguments}}$`).test(input)) {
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
const blueConsole = (ctx: TerminalContext) => ctx.console?.role === 'blue';
const sshAdmin = (ctx: TerminalContext) => blueConsole(ctx) && !!ctx.host.ssh;
const kernelAdmin = (ctx: TerminalContext) => blueConsole(ctx) && ctx.network.kernels.has(ctx.host.id);
const packageFormat = (ctx: TerminalContext) => blueConsole(ctx) ? ctx.network.inventory(ctx.host.id)?.advisory.format : undefined;
const debianPackages = (ctx: TerminalContext) => packageFormat(ctx) === 'deb';
const rpmPackages = (ctx: TerminalContext) => packageFormat(ctx) === 'rpm';
const administrator = 'virtual administrator required';
const mayElevate = (ctx: TerminalContext, name: string) => !!ctx.access?.canElevate(name) && !!ctx.host.ssh?.sudo(userOf(ctx));

function inventory(ctx: TerminalContext, args: string[]) {
  const entries = new Map<string, string | undefined>();
  for (const [name, command] of commands) {
    if (command.supported && !command.supported(ctx)) continue;
    entries.set(name, typeof command.permission === 'function' ? command.permission(ctx) : command.permission);
  }
  return terminalInventory(entries, args);
}

function read(ctx: TerminalContext, input: string) {
  const user = userOf(ctx);
  const text = ctx.host.fs.read(ctx.cwd, input, user);
  if (ctx.observeRead) ctx.observeRead(ctx.host.fs.stat(ctx.cwd, input, user).path);
  return text;
}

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
    operands(args, 1); return read(ctx, args[0]);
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
  id: { usage: 'id [USER]', run: (ctx, args) => {
    operands(args, 0, 1);
    if (args.length && !ctx.host.ssh) throw new CommandError('Invalid arguments');
    if (ctx.restrictedIdentity && args.length && args[0] !== userOf(ctx).name) throw new CommandError('Account lookup permission denied');
    const user = args.length ? ctx.host.ssh!.account(args[0]) : userOf(ctx);
    const gid = groupIds.get(user.group);
    const groups = [...new Set([user.group, ...(user.groups ?? [])])].map((group) => `${groupIds.get(group)}(${group})`);
    return `uid=${user.uid}(${user.name}) gid=${gid}(${user.group}) groups=${groups.join(',')}`;
  } },
  identityctl: { usage: 'identityctl follow', supported: (ctx) => !!ctx.restrictedIdentity,
    permission: 'authorized handover required', run: (ctx, args) => {
    if (args.length !== 1 || args[0] !== 'follow') throw new CommandError('Expected identityctl follow');
    if (!ctx.identityFollow) throw new CommandError('No authorized virtual handover in this console');
    return ctx.identityFollow();
  } },
  ps: { usage: 'ps', run: ({ host, network }, args) => {
    operands(args, 0);
    const processes = [...network.services.values()].flatMap((service, index) =>
      service.deviceId === host.id && service.startedAt !== null ? [
        `${100 + index}   ${network.identityReview?.services.find(({ unit }) => unit === service.id)?.account.name ?? 'root'}      ${service.unit}`,
      ] : []);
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
  systemctl: { usage: 'systemctl status|start|stop|restart|reload|enable|disable UNIT',
    supported: ({ host, network }) => [...network.services.values()].some(({ deviceId }) => deviceId === host.id),
    permission: 'service changes require authorization', run: (ctx, args) => {
    operands(args, 2);
    const operation = args[0];
    const unit = unitName(args[1]);
    try {
      const output = ctx.access ? admin(ctx, 'systemctl', [operation, unit]) : ctx.service(operation, unit);
      const details = operation === 'status' ? ctx.observeServiceCheck?.(unit) : undefined;
      return details ? output + '\n' + details : output;
    } catch (error) {
      if (operation === 'status' && error instanceof CommandError && error.exitCode === 3) ctx.observeServiceCheck?.(unit);
      throw error;
    }
  } },
  journalctl: { usage: 'journalctl [-u UNIT]', run: (ctx, args) => {
    if (!args.length) return ctx.log(undefined, userOf(ctx));
    if (args.length !== 2 || args[0] !== '-u') throw new CommandError('Expected journalctl [-u UNIT]');
    operands(args.slice(1), 1);
    const unit = unitName(args[1]);
    return ctx.log(unit === 'ssh' ? 'sshd' : unit, userOf(ctx));
  } },
  tail: { usage: 'tail [-n 1..100] FILE', run: (ctx, args) => {
    const count = args[0] === '-n' && /^[1-9][0-9]{0,2}$/.test(args[1]) ? Number(args[1]) : 10;
    const files = args[0] === '-n' && args.length === 3 && count <= 100 && /^[1-9][0-9]{0,2}$/.test(args[1])
      ? args.slice(2) : args;
    operands(files, 1);
    return read(ctx, files[0]).split('\n').slice(-count).join('\n');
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
  curl: { usage: 'curl http://HOST[:80][/|/status]', run: ({ host, network, access, observeHttp, httpPublications }, args) => {
    operands(args, 1);
    const target = /^http:\/\/([\w.-]+)(?::80)?(\/status|\/)?$/.exec(args[0]);
    if (!target || (target[2] === '/status' && !httpPublications)) throw new CommandError('Virtual HTTP path unavailable');
    const { host: destination, address } = network.resolveEndpoint(host.id, target[1], access?.dnsProbe);
    requireVisibleTarget(access, destination);
    const service = [...network.services.values()].find((unit) => unit.deviceId === destination.id && unit.protocol === 'http');
    const available = !!service && network.available(host.id, service.id, address);
    const path = target[2] === '/status' ? '/status' : '/';
    const evidence = available ? observeHttp?.(destination, address, path) : undefined;
    access?.probe(destination, 'http', available, address, { service: service?.id, details: {
      kind: 'http', method: 'GET', host: target[1].toLowerCase().replace(/\.$/, ''), path,
      ...(available && path === '/status' && evidence === undefined && { response: 404 }),
    } });
    if (!available) throw new CommandError('curl: Virtual HTTP service unavailable');
    if (evidence !== undefined) return evidence;
    if (target[2] === '/status') throw new CommandError('Virtual HTTP publication unavailable');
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
  nmap: { usage: 'nmap HOST | nmap -sn SUBNET', supported: ({ access }) => !!access, run: ({ host, network, access }, args) => {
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
  ssh: { usage: 'ssh [-p PORT] -i CARD USER@HOST',
    supported: (ctx) => !!ctx.access && !ctx.console?.remote &&
      (blueConsole(ctx) || !ctx.network.routedScenario || !!ctx.console?.stagedAccess),
    permission: 'authorized virtual identity required', run: ({ access }, args) => {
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
  exit: { usage: 'exit', supported: (ctx) => !!ctx.console?.remote, run: ({ access }, args) => {
    operands(args, 0);
    if (!access) throw new CommandError('No virtual SSH session');
    return access.logout();
  } },
  recovery: { usage: 'recovery sudo', supported: (ctx) => blueConsole(ctx) && !ctx.console?.remote, run: ({ access }, args) => {
    if (args.length !== 1 || args[0] !== 'sudo' || !access) throw new CommandError('Recovery console unavailable');
    return access.recover();
  } },
  grep: { usage: 'grep [-i] TEXT FILE\ncat FILE | grep [-i] TEXT\njournalctl [-u UNIT] | grep [-i] TEXT', run: (ctx, args) => {
    const { file, filter } = grepFilter(args, false);
    return filter(read(ctx, file));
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
  chown: { usage: 'chown OWNER PATH', supported: ({ host }) => !!host.ssh, permission: administrator, run: (ctx, args) => {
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
  nano: { usage: 'nano FILE | sudo nano FILE', supported: (ctx) => !!ctx.nano,
    permission: 'file and directory permissions apply', run: (ctx, args) => {
      operands(args, ctx.editorSave ? 0 : 1);
      if (!ctx.nano) throw new CommandError('Virtual editor unavailable in this console');
      ctx.editor = ctx.nano(userOf(ctx), args[0]);
      return ctx.editorSave ? `Wrote ${ctx.editor.path}` : `Opened ${ctx.editor.path} in virtual nano`;
    } },
  sudo: { usage: 'sudo COMMAND [ARGUMENTS]', supported: (ctx) =>
    !!ctx.host.ssh && !!ctx.access?.canElevate('systemctl'),
    permission: (ctx) => mayElevate(ctx, 'systemctl') ? 'authorized operations only' : 'sudo authorization required', run: (ctx, args) => {
    const [name, ...rest] = args;
    const allowed = mayElevate(ctx, name);
    ctx.observePrivilege?.(allowed);
    if (!allowed) throw new CommandError('sudo: Permission denied');
    if (!['cat', 'edit', 'nano', 'chmod', 'chown', 'chgrp', 'usermod', 'passwd', 'sshd', 'systemctl', 'ufw', 'portalctl', 'journalctl', 'tcpdump',
      'sshctl', 'resolverctl', 'ip', 'apt', 'apt-mark', 'dnf', 'reboot', 'shutdown', 'shopctl', 'detectctl'].includes(name)) {
      throw new CommandError('Unsupported sudo command');
    }
    const elevated = { ...ctx, user: root };
    const result = commands.get(name)!.run(elevated, rest);
    ctx.editor = elevated.editor;
    return result;
  } },
  usermod: { usage: 'usermod -L|-U USER | usermod -g GROUP USER | usermod -G GROUP[,GROUP...]|none USER', supported: sshAdmin, permission: administrator, run: (ctx, args) => admin(ctx, 'usermod', args) },
  passwd: { usage: 'passwd -S|-l|-u USER', supported: sshAdmin, permission: administrator, run: (ctx, args) => admin(ctx, 'passwd', args) },
  sshd: { usage: 'sshd -t', supported: sshAdmin, permission: administrator, run: (ctx, args) => admin(ctx, 'sshd', args) },
  sshctl: { usage: 'sshctl list | sshctl disconnect USER | sshctl trust [revoke|reinstate ID | trust-ca|untrust-ca CA | allow-principal|deny-principal PRINCIPAL]', supported: sshAdmin, permission: administrator, run: (ctx, args) => admin(ctx, 'sshctl', args) },
  ufw: { usage: 'ufw status [verbose] | enable | disable | [delete] allow|deny [in|out] PORT[/tcp|/udp] | [delete] allow|deny in|out on INTERFACE from ADDRESS|any to ADDRESS|any port PORT proto tcp|udp | default allow|deny incoming|outgoing | logging on|off', supported: blueConsole, permission: administrator, run: (ctx, args) => admin(ctx, 'ufw', args) },
  apt: { usage: 'apt update | list --installed | list --upgradable | upgrade | install linux-image-amd64 | install --only-upgrade PACKAGE | show PACKAGE', supported: debianPackages, permission: 'package changes require sudo', run: (ctx, args) => admin(ctx, 'apt', args) },
  'apt-cache': { usage: 'apt-cache policy PACKAGE', supported: debianPackages, run: (ctx, args) => admin(ctx, 'apt-cache', args) },
  'apt-mark': { usage: 'apt-mark showhold | hold PACKAGE | unhold PACKAGE', supported: debianPackages, permission: 'hold changes require sudo', run: (ctx, args) => admin(ctx, 'apt-mark', args) },
  dpkg: { usage: 'dpkg -l', supported: debianPackages, run: (ctx, args) => admin(ctx, 'dpkg', args) },
  'dpkg-query': { usage: 'dpkg-query -W PACKAGE', supported: debianPackages, run: (ctx, args) => admin(ctx, 'dpkg-query', args) },
  rpm: { usage: 'rpm -q PACKAGE | rpm -qa', supported: rpmPackages, run: (ctx, args) => admin(ctx, 'rpm', args) },
  dnf: { usage: 'dnf list installed | check-update | updateinfo list|info | update --security | upgrade PACKAGE', supported: rpmPackages, permission: 'package changes require sudo', run: (ctx, args) => admin(ctx, 'dnf', args) },
  patchctl: { usage: 'patchctl status|verify [kernel]', supported: (ctx) => !!packageFormat(ctx), run: (ctx, args) => admin(ctx, 'patchctl', args) },
  uname: { usage: 'uname -r|-a', supported: kernelAdmin, run: (ctx, args) => admin(ctx, 'uname', args) },
  reboot: { usage: 'reboot', supported: kernelAdmin, permission: administrator, run: (ctx, args) => admin(ctx, 'reboot', args) },
  shutdown: { usage: 'shutdown -r now', supported: kernelAdmin, permission: administrator, run: (ctx, args) => admin(ctx, 'shutdown', args) },
  resolverctl: { usage: 'resolverctl set ADDRESS', supported: blueConsole, permission: administrator, run: (ctx, args) => admin(ctx, 'resolverctl', args) },
  portalctl: { usage: 'portalctl status|restrict|restore|maintenance | portalctl request-maintenance HOST',
    supported: (ctx) => blueConsole(ctx) ? ctx.host.id === 'web-01' || (ctx.network.enterprise && ctx.host.id === 'directory-01')
      : !ctx.console ? ctx.host.id === 'web-01' : !ctx.console.reviewRules && !ctx.network.routedScenario &&
        ['web-01', 'red-01'].includes(ctx.host.id),
    permission: 'policy changes require authorization', run: (ctx, args) => {
    operands(args, 1, ctx.access ? 2 : 1); return ctx.access ? admin(ctx, 'portalctl', args) : ctx.portalConfig(args);
  } },
  exercisectl: { usage: 'exercisectl request intranet-check|account-check|portal-check (Enterprise) or checkout|notifications|storefront (E-commerce)',
    supported: (ctx) => ctx.console?.role === 'red' && ctx.host.id === 'red-01' && ctx.network.routedScenario && !ctx.console.stagedAccess,
    permission: 'exercise authorization required', run: (ctx, args) => admin(ctx, 'exercisectl', args) },
  shopctl: { usage: 'shopctl status | check SERVICE | databases | inventory | sudo shopctl orders|grants|restore SERVICE|protect DRILL',
    supported: (ctx) => blueConsole(ctx) && !!ctx.network.commerce &&
      (['employee-01', 'admin-01'].includes(ctx.host.id) || Object.values(shopServices).some((id) => ctx.network.services.get(id)?.deviceId === ctx.host.id)),
    permission: 'configuration changes require sudo', run: (ctx, args) => admin(ctx, 'shopctl', args) },
  detectctl: { usage: 'detectctl rules | alerts [open|acknowledged] | show ID | ack ID | sudo detectctl enable|disable RULE',
    supported: (ctx) => blueConsole(ctx) && !!ctx.console?.detection && ctx.host.id === 'soc-01',
    permission: 'rule changes require sudo', run: (ctx, args) => admin(ctx, 'detectctl', args) },
  clear: { usage: 'clear', run: (_, args) => { operands(args, 0); } },
  tcpdump: { usage: captureUsage,
    supported: (ctx) => !!ctx.capture && !!ctx.console?.hasCapture,
    permission: (ctx) => blueConsole(ctx) ? administrator : ctx.console?.remote ? 'restricted local interface' : 'own observations only', run: (ctx, args) => {
    if (!ctx.capture) throw new CommandError('Virtual capture is unavailable in this round');
    return ctx.capture(userOf(ctx), args);
  } },
  help: { usage: 'help [topics|TOPIC|COMMAND|next] | help ALL [PAGE] | help --search KEYWORD',
    run: (ctx, args): string => args[0]?.toLowerCase() === 'all' ? inventory(ctx, args.slice(1))
      : terminalHelp(commands, args, false, ctx.nextHelp) },
  man: { usage: 'man COMMAND', run: (_, args): string => terminalHelp(commands, args, true) },
} satisfies Record<keyof typeof terminalHelpEntries, Command>));

export const terminalCommandNames = [...commands.keys()].sort();

export function interpret(context: TerminalContext, line: string): TerminalResult {
  const prompt = `${userOf(context).name}@${context.host.id}:${context.cwd}${userOf(context).uid === 0 ? '#' : '$'}`;
  let helpName: string | undefined;
  try {
    const [left, right] = splitPipeline(line);
    const [inputName, ...args] = tokenize(left);
    if (!inputName) throw new CommandError('Enter a virtual command');
    const name = inputName.toLowerCase() === 'help' ? 'help' : inputName;
    const command = commands.get(name);
    if (!command) throw new CommandError('Command not supported in the virtual terminal. Try help topics.');
    helpName = name;
    let output: string;
    if (right !== undefined) {
      const [sink, ...sinkArgs] = tokenize(right);
      if ((name !== 'cat' && name !== 'journalctl') || sink !== 'grep') {
        throw new CommandError('Virtual pipes support cat or journalctl into grep');
      }
      const { filter } = grepFilter(sinkArgs, true);
      output = filter(command.run(context, args) ?? '');
    } else output = command.run(context, args) ?? '';
    return { prompt, cwd: context.cwd, output, exitCode: 0, ...(context.editor && { editor: context.editor }),
      ...(name === 'clear' && { clear: true }) };
  } catch (error) {
    if (!(error instanceof CommandError)) throw error;
    const hint = helpName && /^(Expected |Invalid arguments|Unsupported .*option)/.test(error.message)
      ? `\nSee help ${helpName} for supported syntax.` : '';
    return { prompt, cwd: context.cwd, output: error.message + hint, exitCode: error.exitCode };
  }
}

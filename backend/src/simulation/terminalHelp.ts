import { terminalOutputLimit } from '../../../shared';
import { CommandError } from './filesystem';

const topics = {
  start: ['General and Navigation', 'Check your current virtual console and find commands.'],
  files: ['Filesystem', 'Read and manage files in the current virtual filesystem.'],
  discovery: ['Discovery', 'Identify reachable virtual hosts and visible services.'],
  network: ['Networking', 'Inspect interfaces, routing, and name resolution.'],
  access: ['Remote Access', 'Manage virtual shell sessions and their access policies.'],
  users: ['Users and Permissions', 'Inspect identities and manage virtual permissions.'],
  services: ['Services', 'Inspect services and manage their lifecycle.'],
  security: ['Security', 'Inspect and manage protections and exercise state.'],
  packages: ['Package Management', 'Inspect and maintain the local virtual package inventory.'],
  traffic: ['Traffic Analysis', 'Inspect metadata for fictional connections.'],
  monitoring: ['Monitoring', 'Review local journal evidence and collected alerts.'],
  administration: ['System Administration', 'Inspect system state and manage recovery.'],
} as const;

type Topic = keyof typeof topics;
type HelpEntry = [topic: Topic, purpose: string, example: string, permission?: string, mistake?: string];
export const terminalHelpEntries = {
  help: ['start', 'Browse virtual command documentation.', 'help topics'],
  man: ['start', 'Read an inline manual for a virtual command.', 'man ls'],
  clear: ['start', 'Clear the visible terminal transcript.', 'clear'],
  hostname: ['start', 'Print the current virtual hostname.', 'hostname'],
  pwd: ['files', 'Print the current working directory.', 'pwd'],
  ls: ['files', 'List directory entries; -l shows details and -a includes hidden entries.', 'ls -l /etc'],
  cd: ['files', 'Change the working directory; omit DIRECTORY to go home.', 'cd /etc'],
  cat: ['files', 'Read a virtual file.', 'cat /etc/hostname', 'Read permission on FILE.'],
  tail: ['files', 'Read the last lines of a file.', 'tail -n 1 /etc/hostname', 'Read permission on FILE.'],
  touch: ['files', 'Create or update a file.', 'touch /tmp/notes', 'Write permission.'],
  mkdir: ['files', 'Create a directory.', 'mkdir /tmp/notes', 'Write permission in the parent directory.'],
  cp: ['files', 'Copy a file from SOURCE to DEST.', 'cp /etc/hostname /tmp/hostname', 'Read SOURCE and write DEST.'],
  mv: ['files', 'Move or rename a virtual file.', 'mv /tmp/notes /tmp/old-notes', 'Write permission on the affected directories.'],
  rm: ['files', 'Remove a virtual file.', 'rm /tmp/notes', 'Write permission in the parent directory.', 'Recursive removal and force flags are unsupported.'],
  grep: ['files', 'Match literal text in a file or supported pipeline; -i ignores case.', 'cat /etc/hostname | grep -i web', 'Permission to read the source.'],
  find: ['files', 'List matching entries below the given path.', 'find /etc -name hostname'],
  stat: ['files', 'Display metadata for a file or directory.', 'stat /etc/hostname'],
  edit: ['files', 'Replace a numbered line of a virtual file.', 'edit /tmp/notes 0 "Service verified"', 'Write permission on FILE.'],
  nano: ['files', 'Open an interactive editor for a virtual text file.', 'nano /tmp/notes', 'Read permission to open. Save requires write permission; new files require permission in the parent directory. Ctrl+O saves, Ctrl+X exits, and Ctrl+G lists shortcuts.'],
  nmap: ['discovery', 'Inspect visible services on a virtual host or discover responding hosts in a fictional subnet.', 'nmap HOST', 'An authorized operational console.', 'Use a fictional host or subnet from your scenario.'],
  ping: ['discovery', 'Send one simulated reachability probe.', 'ping HOST', undefined, 'Only a single probe is supported.'],
  curl: ['discovery', 'Request a supported virtual HTTP resource.', 'curl http://HOST/', undefined, 'Use a fictional HTTP endpoint. The /status publication depends on the round rules.'],
  dig: ['network', 'Look up a fictional DNS name; +tcp selects TCP instead of UDP.', 'dig HOSTNAME'],
  ip: ['network', 'Inspect or change virtual addresses, links, and routes.', 'ip route show', 'Network changes require virtual administrator access.'],
  resolverctl: ['network', 'Update the fictional DNS resolver address.', 'sudo resolverctl set ADDRESS', 'Virtual administrator access.'],
  ss: ['network', 'List virtual TCP and UDP listeners with numeric ports.', 'ss -lntu'],
  tcpdump: ['traffic', 'Read retained fictional flows or summarize matches. Filter by protocol, endpoint, port, or recent simulation time.', 'sudo tcpdump -i eth0 tcp dst port 22 --since 30 --summary', 'Blue requires virtual sudo. Red workstation captures are player-scoped. An authorized review account can observe background service traffic on its own active interface.', 'Choose an active local interface. -c defaults to a maximum of 24 flows and --since accepts 1–3600 seconds. host and port match either endpoint unless qualified with src or dst.'],
  ssh: ['access', 'Open a virtual remote shell. CARD identifies a fictional credential and -p selects the port.', 'ssh -i CARD USER@HOST', 'A reachable service and an authorized virtual identity.'],
  exit: ['access', 'Close the current virtual remote shell.', 'exit', 'An active remote shell.'],
  sshctl: ['access', 'List or disconnect virtual sessions. In supported rounds, trust inspects the local synthetic credential, CA and principal policy. Trust changes apply to future logins.', 'sudo sshctl list', 'Blue virtual administrator access.'],
  sshd: ['access', 'Validate virtual SSH server configuration.', 'sudo sshd -t', 'Virtual administrator access.'],
  whoami: ['users', 'Print your effective virtual account name.', 'whoami'],
  id: ['users', 'Print virtual user and group IDs. Omit USER to inspect your own identity.', 'id'],
  groups: ['users', 'Show virtual group memberships.', 'groups'],
  chmod: ['users', 'Set the octal permissions on a virtual path.', 'chmod 640 /tmp/notes', 'File owner or virtual administrator.'],
  chown: ['users', 'Set the owner of a virtual path.', 'sudo chown operator /tmp/notes', 'Virtual administrator access.'],
  chgrp: ['users', 'Set the group of a virtual path.', 'chgrp ops /tmp/notes', 'Applicable ownership and group permissions.'],
  sudo: ['users', 'Run a supported command with virtual administrator privileges.', 'sudo systemctl status nginx', 'The current virtual account must have the required sudo authorization.'],
  usermod: ['users', 'Lock, unlock, change the primary group, or replace supplementary groups for supported accounts. Use none to clear supplementary groups.', 'sudo usermod -L USER', 'Virtual administrator access.'],
  identityctl: ['access', 'Request the next restricted virtual session described by a handover you have read. Direct authorized sessions also qualify for session continuity in staged rounds.', 'identityctl follow', 'An active restricted session with authorized handover evidence, reachable services and target trust.'],
  passwd: ['users', 'Inspect or change virtual account lock status.', 'passwd -S USER', 'Account changes require virtual administrator access.'],
  ps: ['services', 'List virtual service processes.', 'ps'],
  systemctl: ['services', 'Inspect or manage a virtual service unit. In staged rounds, status on an eligible unit can verify an observation from a restricted session. The business workflow must also remain healthy.', 'systemctl status nginx', 'Service changes require applicable virtual administration permissions.'],
  portalctl: ['services', 'Inspect or manage portal policy under applicable round rules.', 'portalctl status', 'Policy changes require applicable virtual privileges.'],
  shopctl: ['services', 'Inspect the fictional shop workflow and maintain its configuration.', 'shopctl status', 'Requires E-commerce. Administrative operations require virtual sudo.'],
  ufw: ['security', 'Inspect or manage virtual firewall policies.', 'ufw status verbose', 'Changes require virtual administrator access.'],
  exercisectl: ['security', 'Request a continuity exercise in applicable earlier operational rounds.', 'exercisectl request checkout', 'Requires applicable earlier scenario rules and exercise authorization.'],
  patchctl: ['security', 'Inspect or verify a tracked maintenance update.', 'patchctl status', 'Requires a supported maintenance target.'],
  apt: ['packages', 'Inspect and maintain a virtual Debian-family package inventory.', 'apt list --installed', 'Package changes require virtual administrator access.'],
  'apt-cache': ['packages', 'Show installed and candidate versions of a virtual package.', 'apt-cache policy PACKAGE'],
  'apt-mark': ['packages', 'Inspect, add, or remove package holds.', 'apt-mark showhold', 'Changes require virtual administrator access.'],
  dpkg: ['packages', 'List installed virtual Debian-family packages.', 'dpkg -l'],
  'dpkg-query': ['packages', 'Show the installed version of a virtual package.', 'dpkg-query -W PACKAGE'],
  rpm: ['packages', 'Query packages in a virtual RPM inventory.', 'rpm -qa'],
  dnf: ['packages', 'Inspect security advisories and maintain virtual RPM packages.', 'dnf list installed', 'Package changes require virtual administrator access.'],
  journalctl: ['monitoring', 'Read the authorized virtual journal; -u selects a unit.', 'journalctl -u sshd', 'Access to the virtual journal.'],
  detectctl: ['monitoring', 'Inspect alerts and manage detection rules.', 'detectctl rules', 'Blue monitoring access. Rule changes require virtual administrator access.'],
  uptime: ['administration', 'Show elapsed time for the virtual system.', 'uptime'],
  uname: ['administration', 'Show the running virtual kernel release or system information.', 'uname -r', 'Requires a supported virtual kernel inventory.'],
  reboot: ['administration', 'Restart a supported virtual host.', 'sudo reboot', 'Virtual administrator access.'],
  shutdown: ['administration', 'Restart a supported virtual host immediately.', 'sudo shutdown -r now', 'Virtual administrator access.'],
  recovery: ['administration', 'Restore local operator authorization when supported.', 'recovery sudo', 'An authorized Blue local console.'],
} satisfies Record<string, HelpEntry>;

export function terminalHelp(commands: ReadonlyMap<string, { usage: string }>, args: string[], manual = false, next?: () => string) {
  const names = [...commands.keys()];
  const entry = (name: string): HelpEntry => terminalHelpEntries[name as keyof typeof terminalHelpEntries];
  const topicList = () => Object.entries(topics).map(([key, [title]]) => `  ${key.padEnd(15)} ${title}`);
  if (!manual && (args.length === 0 || (args.length === 1 && args[0] === 'topics'))) {
    return ['Virtual terminal help', ...topicList(), '', 'help ALL · help TOPIC · help COMMAND · help --search KEYWORD · help next'].join('\n');
  }
  if (!manual && args[0] === '--search' && args.length === 2 && args[1].trim()) {
    const keyword = args[1].trim().toLowerCase();
    const matches = names.filter((name) => {
      const [topic, purpose] = entry(name);
      return [name, topic, ...topics[topic], purpose, commands.get(name)!.usage].join(' ').toLowerCase().includes(keyword);
    });
    return matches.length ? matches.map((name) => `${name} — ${entry(name)[1]}`).join('\n') : 'No matching virtual commands.';
  }
  if (args.length !== 1) throw new CommandError(manual ? 'Expected man COMMAND' : 'Expected help TOPIC, help COMMAND, or help --search KEYWORD');
  const [name] = args;
  if (!manual && name === 'next') return next?.() ?? 'Guided next steps are unavailable in this console.';
  if (!manual && Object.prototype.hasOwnProperty.call(topics, name)) {
    const topic = name as Topic;
    return [...topics[topic], '', ...names.filter((command) => entry(command)[0] === topic)
      .map((command) => `${command} — ${entry(command)[1]}`), '', 'Use help COMMAND for syntax and permissions.'].join('\n');
  }
  const command = commands.get(name);
  if (!command) throw new CommandError('Unknown virtual command. Try help topics.');
  const [topic, purpose, example, permission, mistake] = entry(name);
  const related = names.filter((command) => command !== name && entry(command)[0] === topic).slice(0, 5);
  return [
    name.toUpperCase(), purpose, '', 'Syntax and flags', command.usage, '',
    'Permissions', permission ?? 'The current virtual account and scenario determine access.',
    'Example', example, 'Common mistakes', mistake ?? 'Use the exact supported syntax and values from your virtual console.',
    'Related', [`help ${topic}`, ...related.map((command) => `help ${command}`)].join(', '),
  ].join('\n');
}

export function terminalInventory(entries: ReadonlyMap<string, string | undefined>, args: string[]) {
  if (args.length > 1 || (args.length && !/^[1-9][0-9]{0,3}$/.test(args[0]))) {
    throw new CommandError('Expected help ALL [PAGE]');
  }
  const requested = Number(args[0] ?? '1');
  const pages: string[][] = [[]];
  const bodyLimit = terminalOutputLimit - 160; // Leave room for the heading and continuation instructions.
  let length = 0;
  for (const [key, [title]] of Object.entries(topics)) {
    let heading = true;
    for (const [name, permission] of entries) {
      const [topic, purpose] = terminalHelpEntries[name as keyof typeof terminalHelpEntries];
      if (topic !== key) continue;
      const line = `  ${name.padEnd(12)} — ${purpose}${permission ? ` [${permission}]` : ''} · help ${name}`;
      if (length + line.length + (heading ? title.length + 2 : 0) + 1 > bodyLimit) {
        pages.push([]);
        length = 0;
        heading = true;
      }
      if (heading) {
        pages.at(-1)!.push('', title.toUpperCase());
        length += title.length + 2;
        heading = false;
      }
      pages.at(-1)!.push(line);
      length += line.length + 1;
    }
  }
  if (requested > pages.length) throw new CommandError(`Choose a help ALL page from 1 to ${pages.length}.`);
  return [`Virtual command inventory · page ${requested} of ${pages.length}`, ...pages[requested - 1],
    ...(requested < pages.length ? ['', `Continue with help ALL ${requested + 1}`] : [])].join('\n');
}

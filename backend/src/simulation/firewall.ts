import { CommandError } from './filesystem';

type Direction = 'in' | 'out';
type Policy = 'allow' | 'deny';
type Rule = { direction: Direction; policy: Policy; port: number };

export class Firewall {
  enabled = false;
  logging = false;
  private readonly rules: Rule[] = [];
  private readonly defaults: Record<Direction, Policy> = { in: 'deny', out: 'allow' };

  permits(direction: Direction, port: number) {
    return !this.enabled || (this.rules.find((rule) => rule.direction === direction && rule.port === port)?.policy
      ?? this.defaults[direction]) === 'allow';
  }

  status(verbose: boolean) {
    return [
      'Status: ' + (this.enabled ? 'active' : 'inactive'),
      ...(verbose ? ['Logging: ' + (this.logging ? 'on' : 'off'),
        `Default: ${this.defaults.in} (incoming), ${this.defaults.out} (outgoing)`] : []),
      ...(this.enabled || verbose ? this.rules.map(({ direction, policy, port }) =>
        `${port || 'icmp'} ${policy.toUpperCase()} ${direction.toUpperCase()}`) : [])
    ].join('\n');
  }

  configure(args: string[]) {
    const [operation, value, ...rest] = args;
    if (args.length === 1 && (operation === 'enable' || operation === 'disable')) {
      this.enabled = operation === 'enable';
      return;
    }
    if (args.length === 2 && operation === 'logging' && (value === 'on' || value === 'off')) {
      this.logging = value === 'on';
      return;
    }
    if (operation === 'default' && (value === 'allow' || value === 'deny') && rest.length === 1) {
      if (rest[0] === 'incoming') { this.defaults.in = value; return; }
      if (rest[0] === 'outgoing') { this.defaults.out = value; return; }
    }
    const deleting = operation === 'delete';
    const [policy, first, second] = deleting ? args.slice(1) : args;
    const direction = first === 'in' || first === 'out' ? first : 'in';
    const destination = first === 'in' || first === 'out' ? second : first;
    const expected = first === 'in' || first === 'out' ? 3 : 2;
    if (args.length === expected + Number(deleting) && (policy === 'allow' || policy === 'deny') &&
        /^(icmp|[1-9][0-9]{0,4})$/.test(destination)) {
      const port = destination === 'icmp' ? 0 : Number(destination);
      if (port > 65535) throw new CommandError('Invalid virtual port');
      const index = this.rules.findIndex((rule) => rule.direction === direction && rule.policy === policy && rule.port === port);
      if (deleting) {
        if (index < 0) throw new CommandError('Rule does not exist');
        this.rules.splice(index, 1);
      } else if (index < 0) {
        if (this.rules.length >= 64) throw new CommandError('Virtual firewall rule limit reached');
        this.rules.push({ direction, policy, port });
      }
      return;
    }
    throw new CommandError('Unsupported ufw syntax. See help ufw.');
  }
}

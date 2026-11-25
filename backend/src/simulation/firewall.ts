import { z } from 'zod';
import { CommandError } from './filesystem';

type Direction = 'in' | 'out';
type Policy = 'allow' | 'deny';
export type Transport = 'tcp' | 'udp' | 'icmp';
type Rule = { direction: Direction; policy: Policy; port: number; transport?: Transport };
const policy = z.enum(['allow', 'deny']);
const snapshot = z.object({
  enabled: z.boolean(), logging: z.boolean(),
  defaults: z.object({ in: policy, out: policy }).strict(),
  rules: z.array(z.object({ direction: z.enum(['in', 'out']), policy,
    port: z.number().int().min(0).max(65535), transport: z.enum(['tcp', 'udp', 'icmp']).optional() }).strict()),
}).strict();

export class Firewall {
  enabled = false;
  logging = false;
  private readonly rules: Rule[] = [];
  private readonly defaults: Record<Direction, Policy> = { in: 'deny', out: 'allow' };

  snapshot() {
    return { enabled: this.enabled, logging: this.logging, defaults: this.defaults, rules: this.rules };
  }

  restore(value: unknown) {
    const state = snapshot.parse(value);
    this.enabled = state.enabled;
    this.logging = state.logging;
    Object.assign(this.defaults, state.defaults);
    this.rules.splice(0, this.rules.length, ...state.rules);
  }

  permits(direction: Direction, port: number, transport: Transport) {
    return !this.enabled || (this.rules.find((rule) => rule.direction === direction && rule.port === port &&
      (!rule.transport || rule.transport === transport))?.policy
      ?? this.defaults[direction]) === 'allow';
  }

  status(verbose: boolean) {
    return [
      'Status: ' + (this.enabled ? 'active' : 'inactive'),
      ...(verbose ? ['Logging: ' + (this.logging ? 'on' : 'off'),
        `Default: ${this.defaults.in} (incoming), ${this.defaults.out} (outgoing)`] : []),
      ...(this.enabled || verbose ? this.rules.map(({ direction, policy, port, transport }) =>
        `${port || 'icmp'}${transport ? '/' + transport : ''} ${policy.toUpperCase()} ${direction.toUpperCase()}`) : [])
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
    const match = /^(icmp|([1-9][0-9]{0,4})(?:\/(tcp|udp))?)$/.exec(destination);
    if (args.length === expected + Number(deleting) && (policy === 'allow' || policy === 'deny') && match) {
      const port = match[2] ? Number(match[2]) : 0;
      const transport = match[3] as 'tcp' | 'udp' | undefined;
      if (port > 65535) throw new CommandError('Invalid virtual port');
      const index = this.rules.findIndex((rule) =>
        rule.direction === direction && rule.policy === policy && rule.port === port && rule.transport === transport);
      if (deleting) {
        if (index < 0) throw new CommandError('Rule does not exist');
        this.rules.splice(index, 1);
      } else if (index < 0) {
        if (this.rules.length >= 64) throw new CommandError('Virtual firewall rule limit reached');
        this.rules.push({ direction, policy, port, transport });
      }
      return;
    }
    throw new CommandError('Unsupported ufw syntax. See help ufw.');
  }
}

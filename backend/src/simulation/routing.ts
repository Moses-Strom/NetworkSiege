import { z } from 'zod';
import { CommandError } from './filesystem';

export function ipv4(address: string): number | undefined {
  const octets = address.split('.');
  if (octets.length !== 4 || octets.some((part) => !/^(0|[1-9][0-9]{0,2})$/.test(part) || Number(part) > 255)) return;
  return octets.reduce((value, part) => value * 256 + Number(part), 0);
}

export function parseCidr(text: string) {
  const [address, length, extra] = text.split('/');
  const value = ipv4(address);
  if (extra !== undefined || value === undefined || !/^(0|[1-9]|[12][0-9]|3[0-2])$/.test(length)) return;
  const prefix = Number(length);
  const size = 2 ** (32 - prefix);
  const start = Math.floor(value / size) * size;
  return { value, prefix, start, size };
}

export function contains(cidr: string, address: string) {
  const range = parseCidr(cidr);
  const value = ipv4(address);
  return range !== undefined && value !== undefined && value >= range.start && value < range.start + range.size;
}

export function formatIpv4(value: number) {
  return [24, 16, 8, 0].map((shift) => (value >>> shift) & 255).join('.');
}

export function gateway(cidr: string) {
  return formatIpv4(parseCidr(cidr)!.start + 1);
}

export const routeSchema = z.object({
  destination: z.string().refine((text) => {
    const cidr = parseCidr(text);
    return cidr !== undefined && cidr.start === cidr.value;
  }),
  via: z.string(),
  dev: z.string(),
}).strict();

export type StaticRoute = z.infer<typeof routeSchema>;

export function parseRoute(args: string[]): StaticRoute {
  const [destination, via, nextHop, dev, name] = args;
  const result = routeSchema.safeParse({ destination: destination === 'default' ? '0.0.0.0/0' : destination, via: nextHop, dev: name });
  if (args.length !== 5 || via !== 'via' || dev !== 'dev' || !result.success) {
    throw new CommandError('Expected DESTINATION via GATEWAY dev INTERFACE');
  }
  return result.data;
}

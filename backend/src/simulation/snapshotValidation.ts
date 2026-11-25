import { z } from 'zod';

export const timestamp = z.number().int().nonnegative().max(8.64e15);
export const portNumber = z.number().int().min(1).max(65535);
export const virtualPath = z.string().max(256).regex(/^\/(?:[\w.-]+(?:\/[\w.-]+)*)?$/);
export const playerId = z.string().uuid();

export function checkedMap<K, V>(entries: [K, V][]): Map<K, V> {
  const map = new Map(entries);
  if (map.size !== entries.length) throw new Error('Duplicate snapshot key');
  return map;
}

export function checkKeys<K>(actual: ReadonlyMap<K, unknown>, expected: ReadonlyMap<K, unknown>) {
  if (actual.size !== expected.size || [...actual.keys()].some((key) => !expected.has(key))) {
    throw new Error('Unexpected snapshot keys');
  }
}

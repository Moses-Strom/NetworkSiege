import { z } from 'zod';
import { createHash, randomUUID } from 'node:crypto';
import { virtualEditorLimit } from '../../../shared';
import { checkedMap, timestamp, virtualPath } from './snapshotValidation';

type Metadata = { owner: string; group: string; mode: number; modifiedAt: number };
type Entry = Metadata & ({ kind: 'directory' } | { kind: 'file'; text: string; revision?: string });
export type FileEditor = { path: string; text: string; writable: boolean; revision: string;
  save: (account: Account, next: string, now: number, validate: () => void) => FileEditor };
export type Account = { name: string; uid: number; group: string; home: string; groups?: string[];
  kind?: 'local' | 'directory' | 'service' };
export const inGroup = (user: Account, group: string) => user.group === group || !!user.groups?.includes(group);

export const operator: Account = { name: 'operator', uid: 1000, group: 'ops', home: '/home/operator' };
export const root: Account = { name: 'root', uid: 0, group: 'root', home: '/root' };

export class CommandError extends Error {
  constructor(message: string, readonly exitCode = 1) { super(message); }
}

const parent = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';
const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1);

const metadata = z.object({ owner: z.string().min(1), group: z.string().min(1),
  mode: z.number().int().min(0).max(0o777), modifiedAt: timestamp });
const snapshot = z.array(z.tuple([virtualPath, z.discriminatedUnion('kind', [
  metadata.extend({ kind: z.literal('directory') }).strict(),
  metadata.extend({ kind: z.literal('file'), text: z.string(), revision: z.guid().optional() }).strict(),
])]));

export class VirtualFilesystem {
  private readonly entries = new Map<string, Entry>();

  snapshot() {
    return [...this.entries.entries()];
  }

  restore(value: unknown) {
    const entries = checkedMap(snapshot.parse(value));
    if (entries.get('/')?.kind !== 'directory' ||
        [...entries.keys()].some((path) => entries.get(parent(path))?.kind !== 'directory')) {
      throw new Error('Invalid virtual filesystem tree');
    }
    this.entries.clear();
    for (const [path, entry] of entries) this.entries.set(path, entry);
  }

  constructor(hostname: string, now: number) {
    for (const path of ['/', '/etc', '/var', '/var/log', '/home', '/root', '/tmp', operator.home]) {
      const owned = path === operator.home;
      this.entries.set(path, {
        kind: 'directory', modifiedAt: now,
        owner: owned ? operator.name : root.name, group: owned ? operator.group : root.group,
        mode: path === '/root' ? 0o700 : path === '/tmp' ? 0o777 : 0o755
      });
    }
    this.systemFile('/etc/hostname', hostname, now);
    this.systemFile('/etc/passwd', [root, operator].map((user) =>
      `${user.name}:x:${user.uid}:${user.uid}::${user.home}:/bin/bash`).join('\n'), now);
  }

  systemFile(path: string, contents: string, now: number, mode = 0o644) {
    const previous = this.entries.get(path);
    this.entries.set(path, { kind: 'file', owner: 'root', group: 'root', mode, modifiedAt: now, text: contents,
      ...(previous && { revision: randomUUID() }) });
  }

  private updateMetadata(path: string, entry: Entry, changes: Partial<Metadata>) {
    this.entries.set(path, entry.kind === 'file' ? { ...entry, ...changes, revision: randomUUID() } : { ...entry, ...changes });
  }

  stat(cwd: string, input: string, user: Account) {
    const path = this.resolve(cwd, input, user);
    const { owner, group, mode, modifiedAt, kind } = this.require(path);
    return { path, owner, group, mode, modifiedAt, kind };
  }

  find(cwd: string, input: string, user: Account, name?: string) {
    const base = this.resolve(cwd, input, user);
    this.require(base);
    return [...this.entries.keys()].sort().filter((path) => {
      if (path !== base && !path.startsWith(base === '/' ? '/' : base + '/')) return false;
      try {
        this.stat('/', path, user);
        if (path !== base) this.directory(parent(path), user, 5);
        return !name || basename(path) === name;
      } catch (error) {
        if (!(error instanceof CommandError)) throw error;
        return false;
      }
    }).join('\n');
  }

  chmod(cwd: string, input: string, user: Account, mode: number, now: number) {
    const path = this.resolve(cwd, input, user);
    const entry = this.require(path);
    if (user.uid !== 0 && entry.owner !== user.name) throw new CommandError('chmod: Operation not permitted');
    this.updateMetadata(path, entry, { mode, modifiedAt: now });
  }

  chown(cwd: string, input: string, user: Account, owner: Account, now: number) {
    if (user.uid !== 0) throw new CommandError('chown: Operation not permitted');
    const path = this.resolve(cwd, input, user);
    this.updateMetadata(path, this.require(path), { owner: owner.name, group: owner.group, modifiedAt: now });
  }

  chgrp(cwd: string, input: string, user: Account, group: string, now: number) {
    const path = this.resolve(cwd, input, user);
    const entry = this.require(path);
    if (user.uid !== 0 && (entry.owner !== user.name || !inGroup(user, group))) {
      throw new CommandError('chgrp: Operation not permitted');
    }
    this.updateMetadata(path, entry, { group, modifiedAt: now });
  }

  write(cwd: string, input: string, contents: string, user: Account, now: number) {
    const path = this.resolve(cwd, input, user);
    const entry = this.require(path);
    if (entry.kind !== 'file') throw new CommandError('Only regular virtual files can be edited');
    this.access(entry, path, user, 2);
    this.entries.set(path, { ...entry, text: contents, modifiedAt: now, revision: randomUUID() });
  }

  openEditor(cwd: string, input: string, user: Account): FileEditor {
    const path = this.resolve(cwd, input, user);
    const entry = this.entries.get(path);
    if (input.endsWith('/') || entry?.kind === 'directory') throw new CommandError('Expected a regular virtual file');
    const text = entry ? this.read('/', path, user) : '';
    if (Buffer.byteLength(text) > virtualEditorLimit) throw new CommandError('Virtual file exceeds the editor size limit');
    const checkWrite = (account: Account) => {
      this.resolve('/', path, account);
      const current = this.entries.get(path);
      if (current?.kind === 'directory') throw new CommandError('Expected a regular virtual file');
      if (current) this.access(current, path, account, 6);
      else this.directory(parent(path), account, 3);
      return current;
    };
    let writable = true;
    try { checkWrite(user); } catch (error) {
      if (!(error instanceof CommandError) || !entry) throw error;
      writable = false;
    }
    // Replacements give every file mutation a distinct revision, even within one simulation tick.
    const revision = createHash('sha256').update(JSON.stringify(entry
      ? [entry.owner, entry.group, entry.mode, entry.modifiedAt, entry.text, entry.revision]
      : null)).digest('hex');
    return { path, text, writable, revision, save: (account: Account, next: string, now: number, validate: () => void) => {
      if (checkWrite(account) !== entry) throw new CommandError('File changed since it was opened. Reopen it before saving.');
      if (Buffer.byteLength(next) > virtualEditorLimit || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(next)) {
        throw new CommandError('Expected virtual plain text within the editor size limit');
      }
      validate();
      if (!entry) this.create('/', path, account, now, 'file');
      this.write('/', path, next, account, now);
      return this.openEditor('/', path, account);
    } };
  }

  executable(path: string, user: Account) {
    const absolute = this.resolve('/', path, user);
    const entry = this.require(absolute);
    if (entry.kind !== 'file') throw new CommandError('Expected a virtual executable');
    this.access(entry, absolute, user, 1);
  }

  private require(path: string): Entry {
    const entry = this.entries.get(path);
    if (!entry) throw new CommandError(`${path}: No such file or directory`);
    return entry;
  }

  private access(entry: Entry, path: string, user: Account, mask: number) {
    const shift = entry.owner === user.name ? 6 : inGroup(user, entry.group) ? 3 : 0;
    if (user.uid !== 0 && (((entry.mode >> shift) & mask) !== mask)) {
      throw new CommandError(`${path}: Permission denied`);
    }
  }

  private directory(path: string, user: Account, mask = 1) {
    const entry = this.require(path);
    if (entry.kind !== 'directory') throw new CommandError(`${path}: Not a directory`);
    this.access(entry, path, user, mask);
    return entry;
  }

  private resolve(cwd: string, input: string, user: Account): string {
    let path = input.startsWith('/') ? '/' : cwd;
    // Check search permission before interpreting each component, including "..".
    const parts = input.split('/').filter(Boolean);
    for (const part of parts) {
      this.directory(path, user);
      if (part === '..') path = parent(path);
      else if (part !== '.') {
        if (!/^[\w.-]{1,64}$/.test(part)) throw new CommandError('Unsupported virtual filename');
        path = path === '/' ? '/' + part : path + '/' + part;
      }
    }
    if (path.length > 256) throw new CommandError('Virtual path is too long');
    return path;
  }

  cd(cwd: string, input: string, user: Account) {
    const path = this.resolve(cwd, input, user);
    this.directory(path, user);
    return path;
  }

  ls(cwd: string, input: string, user: Account, all: boolean, long: boolean) {
    const path = this.resolve(cwd, input, user);
    const entry = this.require(path);
    const listing: [string, Entry][] = [];
    if (entry.kind === 'directory') {
      this.directory(path, user, 5);
      if (all) listing.push(['.', entry], ['..', this.require(parent(path))]);
      for (const [name, child] of this.entries) {
        if (name !== path && parent(name) === path && (all || !basename(name).startsWith('.'))) {
          listing.push([basename(name), child]);
        }
      }
    } else {
      if (input.endsWith('/')) throw new CommandError(`${path}: Not a directory`);
      listing.push([basename(path), entry]);
    }
    return listing.sort(([a], [b]) => a.localeCompare(b)).map(([name, item]) => {
      if (!long) return name;
      const bits = Array.from('rwxrwxrwx', (bit, index) => item.mode & (1 << (8 - index)) ? bit : '-').join('');
      const size = item.kind === 'file' ? Buffer.byteLength(item.text) : 0;
      return `${item.kind === 'directory' ? 'd' : '-'}${bits}  ${item.owner} ${item.group}  ${size}  ${new Date(item.modifiedAt).toISOString()}  ${name}`;
    }).join('\n');
  }

  read(cwd: string, input: string, user: Account): string {
    const path = this.resolve(cwd, input, user);
    const entry = this.require(path);
    this.access(entry, path, user, 4);
    if (entry.kind !== 'file') throw new CommandError(`${path}: Is a directory`);
    if (input.endsWith('/')) throw new CommandError(`${path}: Not a directory`);
    return entry.text;
  }

  private reserve() {
    if (this.entries.size >= 128) throw new CommandError('Virtual filesystem is full');
  }

  create(cwd: string, input: string, user: Account, now: number, kind: Entry['kind']) {
    const path = this.resolve(cwd, input, user);
    const entry = this.entries.get(path);
    if (entry) {
      if (kind === 'directory') throw new CommandError(`${path}: File exists`);
      if (entry.kind === 'file' && input.endsWith('/')) throw new CommandError(`${path}: Not a directory`);
      this.access(entry, path, user, 2);
      this.updateMetadata(path, entry, { modifiedAt: now });
      return;
    }
    if (kind === 'file' && input.endsWith('/')) throw new CommandError(`${path}: Not a directory`);
    this.directory(parent(path), user, 3);
    this.reserve();
    const meta = { owner: user.name, group: user.group, modifiedAt: now };
    this.entries.set(path, kind === 'file'
      ? { ...meta, kind, mode: 0o644, text: '', revision: randomUUID() }
      : { ...meta, kind, mode: 0o755 });
  }

  transfer(cwd: string, source: string, destination: string, user: Account, now: number, move: boolean) {
    const from = this.resolve(cwd, source, user);
    const entry = this.require(from);
    if (source.endsWith('/') || entry.kind !== 'file') throw new CommandError('Source must be a regular file');
    let to = this.resolve(cwd, destination, user);
    if (this.entries.get(to)?.kind === 'directory') to = this.resolve('/', to + '/' + basename(from), user);
    else if (destination.endsWith('/')) throw new CommandError('Destination must be a directory');
    if (from === to) throw new CommandError('Source and destination are the same file');
    const existing = this.entries.get(to);
    if (existing?.kind === 'directory') throw new CommandError(`${to}: Is a directory`);
    if (!existing || move) this.directory(parent(to), user, 3);
    if (move) {
      this.directory(parent(from), user, 3);
      this.entries.set(to, { ...entry, revision: randomUUID() });
      this.entries.delete(from);
    } else {
      this.access(entry, from, user, 4);
      if (existing) this.access(existing, to, user, 2);
      else this.reserve();
      this.entries.set(to, {
        kind: 'file', owner: existing?.owner ?? user.name, group: existing?.group ?? user.group,
        mode: existing?.mode ?? (entry.mode & 0o755), modifiedAt: now, text: entry.text, revision: randomUUID()
      });
    }
  }

  remove(cwd: string, input: string, user: Account) {
    const path = this.resolve(cwd, input, user);
    if (this.require(path).kind !== 'file' || input.endsWith('/')) throw new CommandError('Only regular files can be removed');
    this.directory(parent(path), user, 3);
    this.entries.delete(path);
  }
}

import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { z } from 'zod';
import { MatchArchive, matchArchiveSchema, matchIdSchema, projectArchive, summarizeArchive } from './matchArchive';
import type { Session } from './sessionManager';
import { playerId, timestamp } from './simulation/snapshotValidation';

const applicationId = 0x53494547;
const migrations = [
  `
    CREATE TABLE deployment (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      scope TEXT NOT NULL
    ) STRICT;
    CREATE TABLE sessions (
      player_id TEXT PRIMARY KEY NOT NULL,
      credential_hash TEXT UNIQUE NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL CHECK (expires_at >= created_at),
      revoked INTEGER NOT NULL CHECK (revoked IN (0, 1))
    ) STRICT;
    CREATE TABLE invite_grants (
      invite_hash TEXT PRIMARY KEY NOT NULL,
      player_id TEXT UNIQUE NOT NULL REFERENCES sessions(player_id),
      room_id TEXT NOT NULL,
      host INTEGER NOT NULL CHECK (host IN (0, 1)),
      invite_expires_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE rooms (
      room_id TEXT PRIMARY KEY NOT NULL,
      owner_id TEXT NOT NULL REFERENCES sessions(player_id),
      snapshot TEXT NOT NULL,
      checksum TEXT NOT NULL
    ) STRICT;
  `,
  `
    CREATE TABLE match_archives (
      match_id TEXT PRIMARY KEY NOT NULL,
      room_id TEXT NOT NULL,
      completed_at INTEGER NOT NULL,
      snapshot TEXT NOT NULL,
      checksum TEXT NOT NULL
    ) STRICT;
    CREATE TABLE archive_members (
      match_id TEXT NOT NULL REFERENCES match_archives(match_id),
      player_id TEXT NOT NULL REFERENCES sessions(player_id),
      completed_at INTEGER NOT NULL,
      PRIMARY KEY (match_id, player_id)
    ) STRICT;
    CREATE INDEX archive_member_history ON archive_members (player_id, completed_at DESC, match_id DESC);
  `,
  `
    ALTER TABLE sessions ADD COLUMN recovery_hash TEXT;
    CREATE UNIQUE INDEX session_recovery_hash ON sessions (recovery_hash) WHERE recovery_hash IS NOT NULL;
  `,
];

export const inviteHash = z.string().regex(/^[0-9a-f]{64}$/);
export const privateRoomId = z.string().regex(/^[a-z0-9-]{1,64}$/);
export const roomId = z.string().min(1).max(256).refine((id) => id.trim().length > 0);
const sqliteBoolean = z.union([z.literal(0), z.literal(1)]).transform(Boolean);
const sessionRow = z.object({
  player_id: playerId, credential_hash: inviteHash, created_at: timestamp, expires_at: timestamp,
  revoked: sqliteBoolean,
  recovery_hash: inviteHash.nullable(),
}).refine((row) => row.created_at <= row.expires_at);
const grantRow = z.object({
  invite_hash: inviteHash, player_id: playerId, room_id: privateRoomId, host: sqliteBoolean,
  invite_expires_at: timestamp,
});
const roomRow = z.object({ room_id: roomId, owner_id: playerId, snapshot: z.string(), checksum: inviteHash });
const archiveRow = z.object({
  match_id: matchIdSchema, room_id: roomId, completed_at: timestamp, snapshot: z.string(), checksum: inviteHash,
});
export const historyCursor = z.string().max(55).transform((input, context) => {
  const [time, id, ...extra] = input.split('/');
  const at = Number(time);
  if (extra.length || String(at) !== time || !timestamp.safeParse(at).success || !matchIdSchema.safeParse(id).success) {
    context.addIssue({ code: 'custom', message: 'Invalid history cursor' });
    return z.NEVER;
  }
  return { at, id };
});
const historyLimit = 20;

export type StoredGrant = { hash: string; roomId: string; host: boolean; inviteExpiresAt: number };

export function readMaintenanceScope(file: string) {
  const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true, timeout: 1000 });
  try {
    if (db.prepare('PRAGMA application_id').get()?.application_id !== applicationId ||
        db.prepare('PRAGMA user_version').get()?.user_version !== migrations.length) {
      throw new Error('Maintenance requires an existing database at the current schema version');
    }
    const scope = z.string().parse(db.prepare('SELECT scope FROM deployment WHERE id = 1').get()?.scope);
    if (db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' ||
        db.prepare('PRAGMA foreign_key_check').get()) {
      throw new Error('SQLite integrity or foreign-key check failed');
    }
    return scope;
  } finally {
    db.close();
  }
}

function checksum(id: string, ownerId: string, snapshot: string) {
  return createHash('sha256').update(JSON.stringify([id, ownerId, snapshot])).digest('hex');
}

export class Persistence {
  private readonly db: DatabaseSync;
  private readonly insertSession: StatementSync;
  private readonly insertGrant: StatementSync;
  private readonly revokeSession: StatementSync;
  private readonly rotateSession: StatementSync;
  private readonly saveRoom: StatementSync;
  private readonly deleteRoom: StatementSync;
  private readonly insertArchive: StatementSync;
  private readonly insertArchiveMember: StatementSync;
  private onWriteFailure?: (error: unknown) => never;

  constructor(file: string, scope: string, readOnly = false) {
    // Load only when running a storage-backed server.
    const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
    try {
      if (!readOnly) mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      this.db = new DatabaseSync(file, { readOnly, enableForeignKeyConstraints: true, timeout: 1000 });
    } catch (error) {
      throw new Error(`Cannot open Network Siege database at ${file}: ${(error as Error).message}`);
    }
    try {
      const version = Number(this.db.prepare('PRAGMA user_version').get()?.user_version);
      const identity = Number(this.db.prepare('PRAGMA application_id').get()?.application_id);
      if (!Number.isInteger(version) || version < 0 || version > migrations.length ||
          (version === 0 ? identity !== 0 || this.db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()
            : identity !== applicationId)) {
        throw new Error(`Incompatible database schema or application ID (schema version ${version})`);
      }
      if (this.db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok' ||
          this.db.prepare('PRAGMA foreign_key_check').get()) {
        throw new Error('SQLite integrity or foreign-key check failed');
      }
      const validateScope = () => {
        if (this.db.prepare('SELECT scope FROM deployment WHERE id = 1').get()?.scope !== scope) {
          throw new Error('Database deployment settings differ from the current mode, invitation path, or HTTPS origin');
        }
      };
      if (readOnly) {
        if (version !== migrations.length) throw new Error('Read-only access requires the current database schema');
        validateScope();
      } else {
        this.db.exec('PRAGMA locking_mode = EXCLUSIVE; PRAGMA synchronous = FULL;');
        if (this.db.prepare('PRAGMA journal_mode = DELETE').get()?.journal_mode !== 'delete') {
          throw new Error('Cannot enable SQLite rollback journal');
        }
        this.transaction(() => {
          for (let i = version; i < migrations.length; i++) {
            this.db.exec(migrations[i]);
            this.db.exec(`PRAGMA application_id = ${applicationId}; PRAGMA user_version = ${i + 1}`);
          }
          if (version === 0) this.db.prepare('INSERT INTO deployment VALUES (1, ?)').run(scope);
          validateScope();
          // Probe write access and keep the exclusive connection lock after startup.
          this.db.prepare('UPDATE deployment SET scope = ? WHERE id = 1').run(scope);
        });
      }
      this.insertSession = this.db.prepare(
        'INSERT INTO sessions (player_id, credential_hash, created_at, expires_at, revoked) VALUES (?, ?, ?, ?, ?)');
      this.insertGrant = this.db.prepare('INSERT INTO invite_grants VALUES (?, ?, ?, ?, ?)');
      this.revokeSession = this.db.prepare('UPDATE sessions SET revoked = 1, recovery_hash = NULL WHERE player_id = ? AND revoked = 0');
      this.rotateSession = this.db.prepare('UPDATE sessions SET credential_hash = ? WHERE player_id = ? AND revoked = 0');
      this.saveRoom = this.db.prepare(`
        INSERT INTO rooms VALUES (?, ?, ?, ?)
        ON CONFLICT(room_id) DO UPDATE SET owner_id = excluded.owner_id, snapshot = excluded.snapshot,
          checksum = excluded.checksum WHERE rooms.checksum <> excluded.checksum
      `);
      this.deleteRoom = this.db.prepare('DELETE FROM rooms WHERE room_id = ?');
      this.insertArchive = this.db.prepare('INSERT INTO match_archives VALUES (?, ?, ?, ?, ?)');
      this.insertArchiveMember = this.db.prepare('INSERT INTO archive_members VALUES (?, ?, ?)');
    } catch (error) {
      this.db.close();
      throw new Error(`Cannot initialize Network Siege database at ${file}: ${(error as Error).message}`);
    }
  }

  loadSessions(): Session[] {
    return this.db.prepare('SELECT * FROM sessions').all().map((record) => {
      const row = sessionRow.parse(record);
      return { playerId: row.player_id, credentialHash: row.credential_hash, createdAt: new Date(row.created_at),
        expiresAt: new Date(row.expires_at), isRevoked: row.revoked, recoveryHash: row.recovery_hash ?? undefined };
    });
  }

  failOnWriteError(handler: (error: unknown) => never) {
    this.onWriteFailure = handler;
  }

  loadGrants(): [string, StoredGrant][] {
    return this.db.prepare('SELECT * FROM invite_grants').all().map((record) => {
      const row = grantRow.parse(record);
      return [row.player_id, { hash: row.invite_hash, roomId: row.room_id, host: row.host,
        inviteExpiresAt: row.invite_expires_at }];
    });
  }

  *loadRooms() {
    for (const record of this.db.prepare('SELECT * FROM rooms').iterate()) {
      const row = roomRow.parse(record);
      if (checksum(row.room_id, row.owner_id, row.snapshot) !== row.checksum) {
        throw new Error(`Room snapshot checksum mismatch for ${JSON.stringify(row.room_id)}`);
      }
      yield { roomId: row.room_id, ownerPlayerId: row.owner_id, value: JSON.parse(row.snapshot) as unknown };
    }
  }

  createSession(session: Session, grant?: StoredGrant) {
    const insert = () => {
      this.insertSession.run(session.playerId, session.credentialHash, session.createdAt.getTime(),
        session.expiresAt.getTime(), Number(session.isRevoked));
      if (grant) this.insertGrant.run(grant.hash, session.playerId, grant.roomId, Number(grant.host), grant.inviteExpiresAt);
    };
    this.write(() => {
      if (grant) this.transaction(insert);
      else insert();
    });
  }

  revoke(player: string) {
    this.write(() => this.revokeSession.run(player));
  }

  rotate(session: Session) {
    this.write(() => this.rotateSession.run(session.credentialHash, session.playerId));
  }

  setRecoveryCode(player: string, recoveryHash: string) {
    this.write(() => this.db.prepare('UPDATE sessions SET recovery_hash = ? WHERE player_id = ? AND revoked = 0')
      .run(recoveryHash, player));
  }

  recoverSession(session: Session, recoveryHash: string) {
    this.write(() => {
      const update = this.db.prepare(`
        UPDATE sessions SET credential_hash = ?, expires_at = ?, recovery_hash = NULL
        WHERE player_id = ? AND recovery_hash = ? AND revoked = 0
      `).run(session.credentialHash, session.expiresAt.getTime(), session.playerId, recoveryHash);
      if (update.changes !== 1) throw new Error('Session recovery state changed unexpectedly');
    });
  }

  putRoom(id: string, ownerId: string, value: unknown, archive?: () => MatchArchive) {
    this.write(() => {
      const snapshot = JSON.stringify(value);
      const save = () => this.saveRoom.run(id, ownerId, snapshot, checksum(id, ownerId, snapshot));
      if (!archive) {
        save();
        return;
      }
      this.transaction(() => {
        const record = archive();
        const json = JSON.stringify(record);
        this.insertArchive.run(record.matchId, record.roomId, record.completedAt, json,
          checksum(record.matchId, record.roomId, json));
        for (const { id } of record.participants) this.insertArchiveMember.run(record.matchId, id, record.completedAt);
        save();
      });
    });
  }

  validateArchives(roomGranted: (playerId: string, roomId: string) => boolean) {
    const members = this.db.prepare('SELECT player_id, completed_at FROM archive_members WHERE match_id = ?');
    for (const row of this.db.prepare('SELECT * FROM match_archives').iterate()) {
      const archive = this.parseArchive(row);
      const indexed = new Map(members.all(archive.matchId).map(({ player_id, completed_at }) => [player_id, completed_at]));
      if (indexed.size !== archive.participants.length || archive.participants.some(({ id }) =>
        indexed.get(id) !== archive.completedAt || !roomGranted(id, archive.roomId))) {
        throw new Error('Invalid archive membership index for ' + archive.matchId);
      }
    }
  }

  verifyArchiveStorage() {
    const identities = new Set(this.loadSessions().map(({ playerId }) => playerId));
    const grants = new Map(this.loadGrants());
    const scope = z.tuple([z.enum(['development', 'lan', 'private']), z.string().nullable(), z.string().nullable()])
      .parse(JSON.parse(z.string().parse(this.db.prepare('SELECT scope FROM deployment WHERE id = 1').get()?.scope)));
    this.validateArchives((id, room) => identities.has(id) &&
      (scope[0] !== 'private' || grants.get(id)?.roomId === room));
    for (const { roomId, ownerPlayerId } of this.loadRooms()) {
      if (!identities.has(ownerPlayerId) || (scope[0] === 'private' && grants.get(ownerPlayerId)?.roomId !== roomId)) {
        throw new Error('Invalid owner identity or room grant for room ' + JSON.stringify(roomId));
      }
    }
  }

  archiveInventory() {
    return this.db.prepare(`
      SELECT a.match_id AS matchId, a.room_id AS roomId, a.completed_at AS completedAt,
        length(CAST(a.snapshot AS BLOB)) AS snapshotBytes, r.room_id IS NOT NULL AS roomPresent
      FROM match_archives a LEFT JOIN rooms r ON a.room_id = r.room_id ORDER BY a.completed_at, a.match_id
    `).all().map((row) => z.object({
      matchId: matchIdSchema, roomId, completedAt: timestamp, snapshotBytes: timestamp, roomPresent: sqliteBoolean,
    }).parse(row));
  }

  pruneArchives(before: number, confirm?: string) {
    const candidates = this.archiveInventory().filter((archive) => !archive.roomPresent && archive.completedAt < before);
    const confirmation = createHash('sha256').update(JSON.stringify(candidates)).digest('hex');
    if (confirm === undefined) return { candidates, confirmation, deleted: 0 };
    if (confirm !== confirmation) throw new Error('Archive selection changed or confirmation did not match the dry run');
    this.write(() => this.transaction(() => {
      const deleteMembers = this.db.prepare('DELETE FROM archive_members WHERE match_id = ?');
      const deleteArchive = this.db.prepare('DELETE FROM match_archives WHERE match_id = ?');
      for (const { matchId } of candidates) {
        deleteMembers.run(matchId);
        deleteArchive.run(matchId);
      }
    }));
    return { candidates, confirmation, deleted: candidates.length };
  }

  writeBackup(destination: string) {
    this.db.prepare('VACUUM INTO ?').run(destination);
  }

  getArchive(matchId: string) {
    const row = this.db.prepare('SELECT * FROM match_archives WHERE match_id = ?').get(matchId);
    return row && this.parseArchive(row);
  }

  listHistory(player: string, room: string | undefined, cursor: z.infer<typeof historyCursor> | undefined) {
    const rows = this.db.prepare(`
      SELECT a.* FROM archive_members m JOIN match_archives a ON a.match_id = m.match_id
      WHERE m.player_id = ? AND (m.completed_at, m.match_id) < (?, ?)
        AND (? IS NULL OR a.room_id = ?)
      ORDER BY m.completed_at DESC, m.match_id DESC LIMIT ?
    `).all(player, cursor?.at ?? Number.MAX_SAFE_INTEGER, cursor?.id ?? '', room ?? null, room ?? null, historyLimit + 1);
    const entries = rows.slice(0, historyLimit).map((row) => summarizeArchive(this.parseArchive(row)));
    const last = entries.at(-1);
    return { entries, ...(last && rows.length > historyLimit && { nextCursor: last.completedAt + '/' + last.matchId }) };
  }

  readHistory(player: string, matchId: string, room: string) {
    const row = this.db.prepare(`
      SELECT a.* FROM archive_members m JOIN match_archives a ON a.match_id = m.match_id
      WHERE m.player_id = ? AND m.match_id = ? AND a.room_id = ?
    `).get(player, matchId, room);
    if (!row) return undefined;
    const archive = this.parseArchive(row);
    const participant = archive.participants.find(({ id }) => id === player);
    return participant && projectArchive(archive, participant.role);
  }

  private parseArchive(record: unknown): MatchArchive {
    const row = archiveRow.parse(record);
    try {
      if (checksum(row.match_id, row.room_id, row.snapshot) !== row.checksum) throw new Error('checksum mismatch');
      const archive = matchArchiveSchema.parse(JSON.parse(row.snapshot));
      if (archive.matchId !== row.match_id || archive.roomId !== row.room_id || archive.completedAt !== row.completed_at) {
        throw new Error('metadata mismatch');
      }
      return archive;
    } catch (error) {
      throw new Error(`Invalid match archive ${row.match_id}: ${(error as Error).message}`);
    }
  }

  removeRoom(id: string) {
    this.write(() => this.deleteRoom.run(id));
  }

  close() {
    this.db.close();
  }

  private write(work: () => void) {
    try { work(); }
    catch (error) {
      if (this.onWriteFailure) this.onWriteFailure(error);
      throw error;
    }
  }

  private transaction(work: () => void) {
    this.db.exec('BEGIN EXCLUSIVE');
    try {
      work();
      this.db.exec('COMMIT');
    } catch (error) {
      // SQLite can already have rolled back some I/O failures.
      try { this.db.exec('ROLLBACK'); } catch { /* retain the original diagnostic */ }
      throw error;
    }
  }
}

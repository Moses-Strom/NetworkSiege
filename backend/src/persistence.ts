import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { z } from 'zod';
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
];

export const inviteHash = z.string().regex(/^[0-9a-f]{64}$/);
export const privateRoomId = z.string().regex(/^[a-z0-9-]{1,64}$/);
export const roomId = z.string().min(1).max(256).refine((id) => id.trim().length > 0);
const sqliteBoolean = z.union([z.literal(0), z.literal(1)]).transform(Boolean);
const sessionRow = z.object({
  player_id: playerId, credential_hash: inviteHash, created_at: timestamp, expires_at: timestamp,
  revoked: sqliteBoolean,
}).refine((row) => row.created_at <= row.expires_at);
const grantRow = z.object({
  invite_hash: inviteHash, player_id: playerId, room_id: privateRoomId, host: sqliteBoolean,
  invite_expires_at: timestamp,
});
const roomRow = z.object({ room_id: roomId, owner_id: playerId, snapshot: z.string(), checksum: inviteHash });

export type StoredGrant = { hash: string; roomId: string; host: boolean; inviteExpiresAt: number };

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
  private onWriteFailure?: (error: unknown) => never;

  constructor(file: string, scope: string) {
    // Load only when running a storage-backed server.
    const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
    try {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      this.db = new DatabaseSync(file, { enableForeignKeyConstraints: true, timeout: 1000 });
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
        if (this.db.prepare('SELECT scope FROM deployment WHERE id = 1').get()?.scope !== scope) {
          throw new Error('Database deployment settings differ from the current mode, invitation path, or HTTPS origin');
        }
        // Probe write access and keep the exclusive connection lock after startup.
        this.db.prepare('UPDATE deployment SET scope = ? WHERE id = 1').run(scope);
      });
      this.insertSession = this.db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?)');
      this.insertGrant = this.db.prepare('INSERT INTO invite_grants VALUES (?, ?, ?, ?, ?)');
      this.revokeSession = this.db.prepare('UPDATE sessions SET revoked = 1 WHERE player_id = ? AND revoked = 0');
      this.rotateSession = this.db.prepare('UPDATE sessions SET credential_hash = ? WHERE player_id = ? AND revoked = 0');
      this.saveRoom = this.db.prepare(`
        INSERT INTO rooms VALUES (?, ?, ?, ?)
        ON CONFLICT(room_id) DO UPDATE SET owner_id = excluded.owner_id, snapshot = excluded.snapshot,
          checksum = excluded.checksum WHERE rooms.checksum <> excluded.checksum
      `);
      this.deleteRoom = this.db.prepare('DELETE FROM rooms WHERE room_id = ?');
    } catch (error) {
      this.db.close();
      throw new Error(`Cannot initialize Network Siege database at ${file}: ${(error as Error).message}`);
    }
  }

  loadSessions(): Session[] {
    return this.db.prepare('SELECT * FROM sessions').all().map((record) => {
      const row = sessionRow.parse(record);
      return { playerId: row.player_id, credentialHash: row.credential_hash, createdAt: new Date(row.created_at),
        expiresAt: new Date(row.expires_at), isRevoked: row.revoked };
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

  putRoom(id: string, ownerId: string, value: unknown) {
    this.write(() => {
      const snapshot = JSON.stringify(value);
      this.saveRoom.run(id, ownerId, snapshot, checksum(id, ownerId, snapshot));
    });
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

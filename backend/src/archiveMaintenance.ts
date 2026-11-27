import { mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { inviteHash, Persistence, readMaintenanceScope } from './persistence';

const usage = [
  'node backend/dist/archiveMaintenance.js inventory <database>',
  'node backend/dist/archiveMaintenance.js backup <database> <new-backup-directory>',
  'node backend/dist/archiveMaintenance.js verify <database>',
  'node backend/dist/archiveMaintenance.js prune <database> <UTC-ISO-timestamp> [--confirm <hash>]',
].join('\n');

function open(file: string, readOnly: boolean) {
  return new Persistence(file, readMaintenanceScope(file), readOnly);
}

export function runArchiveMaintenance(args: string[]) {
  const [operation, database, value, flag, hash, ...rest] = args;
  const simple = operation === 'inventory' || operation === 'verify';
  if (!database || rest.length || !(simple && args.length === 2 ||
      operation === 'backup' && args.length === 3 ||
      operation === 'prune' && (args.length === 3 || args.length === 5 && flag === '--confirm'))) {
    throw new Error(usage);
  }
  const file = path.resolve(database);
  const storage = open(file, simple || operation === 'prune' && hash === undefined);
  try {
    storage.verifyArchiveStorage();
    if (operation === 'verify') return { verified: file, archives: storage.archiveInventory().length };
    if (operation === 'inventory') {
      const archives = storage.archiveInventory();
      return { databaseBytes: statSync(file).size, archiveSnapshotBytes: archives.reduce((total, item) =>
        total + item.snapshotBytes, 0), archives };
    }
    if (operation === 'prune') {
      const before = Date.parse(z.string().datetime().parse(value));
      return storage.pruneArchives(before, hash === undefined ? undefined : inviteHash.parse(hash));
    }
    const directory = path.resolve(value);
    mkdirSync(directory, { mode: 0o700 });
    const destination = path.join(directory, 'network-siege.sqlite');
    storage.writeBackup(destination);
    const backup = open(destination, true);
    try {
      backup.verifyArchiveStorage();
    } finally {
      backup.close();
    }
    return { verifiedBackup: destination, databaseBytes: statSync(destination).size };
  } finally {
    storage.close();
  }
}

if (require.main === module) {
  try {
    console.log(JSON.stringify(runArchiveMaintenance(process.argv.slice(2)), null, 2));
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}

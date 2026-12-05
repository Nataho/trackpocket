import { ZipFile } from 'yazl';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { nowIso, todayIso } from '../dates.js';

function sqlString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function walkFiles(root, prefix = '') {
  if (!existsSync(root)) return [];
  const files = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const absolute = path.join(root, entry.name);
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...walkFiles(absolute, relative));
    else if (entry.isFile()) files.push({ absolute, relative: relative.split(path.sep).join('/') });
  }
  return files;
}

export function sendBackup(res, { db, config }) {
  const snapshot = path.join(config.tmpDir, `snapshot-${randomUUID()}.db`);
  const schemaVersion = Number(db.prepare('PRAGMA user_version').get()?.user_version || 0);
  const counts = {
    records: db.prepare('SELECT COUNT(*) AS n FROM records').get().n,
    photos: db.prepare('SELECT COUNT(*) AS n FROM record_photos').get().n,
    loans: db.prepare('SELECT COUNT(*) AS n FROM loans').get().n,
    accounts: db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n
  };

  db.exec(`VACUUM INTO ${sqlString(snapshot)}`);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (existsSync(snapshot)) {
      try {
        unlinkSync(snapshot);
      } catch {
        // The temp folder can be cleaned later.
      }
    }
  };

  const stamp = todayIso();
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="trackpocket-backup-${stamp}.zip"`
  );
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  const zip = new ZipFile();
  zip.outputStream.on('error', (error) => {
    cleanup();
    if (!res.headersSent) res.status(500);
    res.destroy(error);
  });
  res.on('close', cleanup);
  res.on('finish', cleanup);

  const manifest = {
    app: 'Trackpocket',
    version: config.version,
    exportedAt: nowIso(),
    schemaVersion,
    counts,
    restoreNote:
      'Stop Trackpocket, replace trackpocket.db and the uploads folder in the data directory, then start it again.'
  };
  zip.addBuffer(Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'), 'manifest.json');
  zip.addFile(snapshot, 'trackpocket.db');
  for (const file of walkFiles(config.uploadsDir)) {
    zip.addFile(file.absolute, `uploads/${file.relative}`);
  }

  zip.outputStream.pipe(res);
  zip.end();
  return { filename: `trackpocket-backup-${stamp}.zip`, createdAt: stamp };
}

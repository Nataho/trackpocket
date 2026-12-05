import { mkdirSync, writeFileSync, unlinkSync, existsSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { nowIso } from '../dates.js';
import { ValidationError } from '../validation.js';

const TYPES = {
  jpeg: { mime: 'image/jpeg', ext: 'jpg' },
  png: { mime: 'image/png', ext: 'png' },
  webp: { mime: 'image/webp', ext: 'webp' }
};

export function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return TYPES.jpeg;
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return TYPES.png;
  }
  if (
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return TYPES.webp;
  }
  return null;
}

export function countPhotos(db, recordId) {
  return Number(
    db.prepare('SELECT COUNT(*) AS n FROM record_photos WHERE record_id = ?').get(recordId).n
  );
}

export function listPhotos(db, recordId) {
  return db
    .prepare('SELECT * FROM record_photos WHERE record_id = ? ORDER BY sort, id')
    .all(recordId);
}

export function savePhoto(
  db,
  recordId,
  { buffer, uploadsDir, maxBytes = 5 * 1024 * 1024, maxPhotos = 5 }
) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new ValidationError('That photo is empty.');
  }
  if (buffer.length > maxBytes) {
    throw new ValidationError(`Each photo must be under ${Math.round(maxBytes / 1024 / 1024)} MB.`);
  }
  const type = detectImageType(buffer);
  if (!type) throw new ValidationError('Use a JPEG, PNG or WebP photo.');
  if (countPhotos(db, recordId) >= maxPhotos) {
    throw new ValidationError(`Each record can have at most ${maxPhotos} photos.`);
  }

  const now = new Date();
  const relativeDir = path.posix.join(
    String(now.getFullYear()),
    String(now.getMonth() + 1).padStart(2, '0')
  );
  const directory = path.join(uploadsDir, ...relativeDir.split('/'));
  mkdirSync(directory, { recursive: true });
  const filename = `${randomUUID()}.${type.ext}`;
  const relativePath = path.posix.join(relativeDir, filename);
  const absolute = path.join(directory, filename);

  writeFileSync(absolute, buffer, { mode: 0o600 });
  try {
    const sort = countPhotos(db, recordId);
    const result = db
      .prepare(
        'INSERT INTO record_photos (record_id, file, mime, bytes, sort, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(recordId, relativePath, type.mime, buffer.length, sort, nowIso());
    return db
      .prepare('SELECT * FROM record_photos WHERE id = ?')
      .get(Number(result.lastInsertRowid));
  } catch (error) {
    try {
      unlinkSync(absolute);
    } catch {
      // Best effort cleanup.
    }
    throw error;
  }
}

export function getPhoto(db, photoId) {
  return db.prepare('SELECT * FROM record_photos WHERE id = ?').get(photoId) || null;
}

export function deletePhoto(db, photoId, uploadsDir) {
  const photo = getPhoto(db, photoId);
  if (!photo) throw new ValidationError('That photo does not exist.', 404);
  db.prepare('DELETE FROM record_photos WHERE id = ?').run(photoId);
  removePhotoFile(photo.file, uploadsDir);
  return photo;
}

export function photoAbsolutePath(uploadsDir, relativeFile) {
  const root = path.resolve(uploadsDir);
  const absolute = path.resolve(root, ...String(relativeFile).split('/'));
  if (absolute !== root && !absolute.startsWith(`${root}${path.sep}`)) return null;
  return absolute;
}

export function removePhotoFile(relativeFile, uploadsDir) {
  const absolute = photoAbsolutePath(uploadsDir, relativeFile);
  if (!absolute || !existsSync(absolute)) return;
  try {
    unlinkSync(absolute);
  } catch {
    // A missing file should not stop a record from being deleted.
  }
}

export function removePhotoFiles(files, uploadsDir) {
  for (const file of files || []) removePhotoFile(file, uploadsDir);
}

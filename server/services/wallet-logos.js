import { randomUUID } from 'node:crypto';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { nowIso } from '../dates.js';
import { ValidationError } from '../validation.js';
import { getAccount } from './accounts.js';
import { detectImageType, photoAbsolutePath } from './photos.js';

function removeLogoFile(relativeFile, uploadsDir) {
  if (!relativeFile) return;
  const absolute = photoAbsolutePath(uploadsDir, relativeFile);
  if (!absolute) return;
  try {
    unlinkSync(absolute);
  } catch {
    // A missing or already-removed logo file should not block the wallet action.
  }
}

export function removeWalletLogoFile(relativeFile, uploadsDir) {
  removeLogoFile(relativeFile, uploadsDir);
}

export function saveWalletLogo(db, accountId, { buffer, uploadsDir, maxBytes = 2 * 1024 * 1024 }) {
  const account = getAccount(db, accountId);
  if (!account) throw new ValidationError('That wallet does not exist.', 404);
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new ValidationError('Choose an image file.');
  }
  if (buffer.length > maxBytes) {
    throw new ValidationError(`Logo must be under ${Math.round(maxBytes / 1024 / 1024)} MB.`);
  }
  const type = detectImageType(buffer);
  if (!type) throw new ValidationError('Use a PNG, JPG, or WebP image.');

  const directory = path.join(uploadsDir, 'logos');
  mkdirSync(directory, { recursive: true });
  const filename = `${randomUUID()}.${type.ext}`;
  const relativeFile = `logos/${filename}`;
  const absolute = path.join(directory, filename);
  writeFileSync(absolute, buffer, { mode: 0o600 });

  try {
    db.prepare('UPDATE accounts SET logo_file = ?, logo_mime = ?, updated_at = ? WHERE id = ?').run(
      relativeFile,
      type.mime,
      nowIso(),
      accountId
    );
  } catch (error) {
    removeLogoFile(relativeFile, uploadsDir);
    throw error;
  }

  if (account.logo_file && account.logo_file !== relativeFile) {
    removeLogoFile(account.logo_file, uploadsDir);
  }
  return getAccount(db, accountId);
}

export function deleteWalletLogo(db, accountId, uploadsDir) {
  const account = getAccount(db, accountId);
  if (!account) throw new ValidationError('That wallet does not exist.', 404);
  if (!account.logo_file) return account;
  db.prepare('UPDATE accounts SET logo_file = NULL, logo_mime = NULL, updated_at = ? WHERE id = ?').run(
    nowIso(),
    accountId
  );
  removeLogoFile(account.logo_file, uploadsDir);
  return getAccount(db, accountId);
}

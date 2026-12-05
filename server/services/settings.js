import { statSync, existsSync } from 'node:fs';
import { getSetting, setSetting } from '../db.js';
import { buildTheme, DEFAULT_THEME, parseTheme, themeFromInput } from '../../shared/theme.js';

export function getTheme(db) {
  const stored = getSetting(db, 'theme', JSON.stringify(DEFAULT_THEME));
  return buildTheme(parseTheme(stored));
}

export function saveTheme(db, input) {
  const colors = themeFromInput(input);
  const theme = buildTheme(colors);
  setSetting(db, 'theme', JSON.stringify(colors));
  return theme;
}

export function getCurrency(db) {
  return getSetting(db, 'currency', 'PHP');
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = n / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[index]}`;
}

function fileSize(file) {
  try {
    return existsSync(file) ? statSync(file).size : 0;
  } catch {
    return 0;
  }
}

export function getStorageInfo(db, config) {
  const photoStats = db
    .prepare('SELECT COUNT(*) AS count, COALESCE(SUM(bytes), 0) AS bytes FROM record_photos')
    .get();
  const recordCount = db.prepare('SELECT COUNT(*) AS count FROM records').get().count;
  const accountCount = db.prepare('SELECT COUNT(*) AS count FROM accounts WHERE archived = 0').get()
    .count;
  const loanCount = db
    .prepare("SELECT COUNT(*) AS count FROM loans WHERE status = 'open'")
    .get().count;

  const dbBytes =
    fileSize(config.dbPath) + fileSize(`${config.dbPath}-wal`) + fileSize(`${config.dbPath}-shm`);
  const uploadBytes = Number(photoStats.bytes) || 0;

  return {
    records: recordCount,
    accounts: accountCount,
    loans: loanCount,
    photos: photoStats.count,
    dbBytes,
    uploadBytes,
    totalBytes: dbBytes + uploadBytes,
    dbLabel: formatBytes(dbBytes),
    uploadLabel: formatBytes(uploadBytes),
    totalLabel: formatBytes(dbBytes + uploadBytes),
    photoLabel: `${photoStats.count} photo${photoStats.count === 1 ? '' : 's'}`
  };
}

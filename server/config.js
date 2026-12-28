import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync } from 'node:fs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function packageVersion() {
  try {
    return JSON.parse(readFileSync(path.join(rootDir, 'package.json'), 'utf8')).version || '0.1.0';
  } catch {
    return '0.1.0';
  }
}

function boolEnv(value, fallback = false) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

export function loadConfig(overrides = {}) {
  const dataDir = path.resolve(
    overrides.dataDir || process.env.TRACKPOCKET_DATA || process.env.DATA_DIR || path.join(rootDir, 'data')
  );
  const port = Number(overrides.port ?? process.env.PORT ?? 8099);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT: ${process.env.PORT}`);
  }
  const host = overrides.host || process.env.HOST || '0.0.0.0';
  const trustProxy = overrides.trustProxy ?? boolEnv(process.env.TRUST_PROXY, false);
  const secureCookieMode = overrides.secureCookieMode || process.env.SECURE_COOKIES || 'auto';
  if (!['auto', 'always', 'never'].includes(secureCookieMode)) {
    throw new Error('SECURE_COOKIES must be auto, always or never.');
  }

  const config = {
    rootDir,
    dataDir,
    dbPath: path.join(dataDir, 'trackpocket.db'),
    uploadsDir: path.join(dataDir, 'uploads'),
    backupsDir: path.join(dataDir, 'backups'),
    tmpDir: path.join(dataDir, 'tmp'),
    port,
    host,
    trustProxy,
    secureCookieMode,
    sessionDays: overrides.sessionDays ?? Number(process.env.SESSION_DAYS || 30),
    appName: 'Trackpocket',
    version: packageVersion(),
    maxUploadBytes: 5 * 1024 * 1024,
    maxLogoBytes: 2 * 1024 * 1024,
    maxPhotosPerRecord: 5,
    pageSize: 40
  };
  config.env = (process.env.NODE_ENV || 'development').toLowerCase();
  config.isProduction = config.env === 'production';

  for (const dir of [config.dataDir, config.uploadsDir, config.backupsDir, config.tmpDir]) {
    mkdirSync(dir, { recursive: true });
  }

  return config;
}

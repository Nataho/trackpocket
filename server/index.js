import { createApp } from './app.js';
import { closeDatabase, openDatabase } from './db.js';
import { loadConfig } from './config.js';
import { hasUser } from './auth.js';
import { networkInterfaces } from 'node:os';

const config = loadConfig();
const db = openDatabase(config.dbPath);
const app = createApp({ db, config });

function localUrls() {
  const urls = [`http://localhost:${config.port}`];
  if (config.host === '0.0.0.0') {
    for (const addresses of Object.values(networkInterfaces())) {
      for (const address of addresses || []) {
        if (address.family === 'IPv4' && !address.internal) {
          urls.push(`http://${address.address}:${config.port}`);
        }
      }
    }
  }
  return [...new Set(urls)];
}

const server = app.listen(config.port, config.host, () => {
  const setupDone = hasUser(db);
  console.log('');
  console.log(`  Trackpocket ${config.version}`);
  console.log(`  Data: ${config.dataDir}`);
  for (const url of localUrls()) console.log(`  Open: ${url}`);
  console.log(`  ${setupDone ? 'Ready.' : 'First run: open the URL to create your password.'}`);
  console.log('');
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${config.port} is already in use.`);
  } else {
    console.error(error);
  }
  closeDatabase(db);
  process.exit(1);
});

let closing = false;
function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log(`\n${signal}: closing Trackpocket...`);
  server.close(() => {
    closeDatabase(db);
    process.exit(0);
  });
  setTimeout(() => {
    closeDatabase(db);
    process.exit(0);
  }, 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

import { loadConfig } from '../server/config.js';
import { openDatabase, closeDatabase } from '../server/db.js';
import { changePassword, deleteAllSessions, hasUser } from '../server/auth.js';

const password = process.argv[2];

if (!password) {
  console.error('Usage: npm run reset-password -- "your-new-password"');
  process.exit(1);
}
if (password.length < 8) {
  console.error('Use at least 8 characters.');
  process.exit(1);
}

const config = loadConfig();
const db = openDatabase(config.dbPath);

if (!hasUser(db)) {
  console.error('Trackpocket has not been set up yet. Open it in a browser first.');
  closeDatabase(db);
  process.exit(1);
}

changePassword(db, password);
deleteAllSessions(db);
closeDatabase(db);
console.log(`Password changed for ${config.dbPath}. Every device has been signed out.`);

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_THEME } from '../shared/theme.js';
import { nowIso } from './dates.js';

const MIGRATIONS = [
  {
    version: 1,
    up(db) {
      db.exec(`
        CREATE TABLE users (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          password_hash TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE sessions (
          id TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          csrf_token TEXT NOT NULL,
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL
        );
        CREATE INDEX idx_sessions_expires ON sessions(expires_at);

        CREATE TABLE settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );

        CREATE TABLE accounts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          kind TEXT NOT NULL CHECK (kind IN ('bank', 'cash', 'ewallet')),
          opening_balance_cents INTEGER NOT NULL DEFAULT 0,
          archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
          sort INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE categories (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
          name TEXT NOT NULL,
          icon TEXT NOT NULL DEFAULT 'tag',
          archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
          sort INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );

        CREATE TABLE loans (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          direction TEXT NOT NULL CHECK (direction IN ('owed_to_me', 'i_owe')),
          person TEXT NOT NULL,
          principal_cents INTEGER NOT NULL CHECK (principal_cents > 0),
          started_on TEXT NOT NULL,
          due_on TEXT,
          note TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'settled')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX idx_loans_status ON loans(status);

        CREATE TABLE records (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          kind TEXT NOT NULL CHECK (kind IN ('income', 'expense', 'transfer')),
          amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
          account_id INTEGER NOT NULL REFERENCES accounts(id),
          transfer_account_id INTEGER REFERENCES accounts(id),
          category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
          title TEXT NOT NULL,
          note TEXT NOT NULL DEFAULT '',
          occurred_on TEXT NOT NULL,
          loan_id INTEGER REFERENCES loans(id),
          loan_role TEXT CHECK (loan_role IN ('disbursement', 'payment') OR loan_role IS NULL),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          CHECK (kind != 'transfer' OR (transfer_account_id IS NOT NULL AND transfer_account_id != account_id)),
          CHECK (kind = 'transfer' OR transfer_account_id IS NULL)
        );
        CREATE INDEX idx_records_date ON records(occurred_on DESC);
        CREATE INDEX idx_records_account ON records(account_id);
        CREATE INDEX idx_records_category ON records(category_id);
        CREATE INDEX idx_records_loan ON records(loan_id);

        CREATE TABLE loan_payments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          loan_id INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
          amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
          paid_on TEXT NOT NULL,
          note TEXT NOT NULL DEFAULT '',
          record_id INTEGER REFERENCES records(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX idx_loan_payments_loan ON loan_payments(loan_id);

        CREATE TABLE record_photos (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          record_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,
          file TEXT NOT NULL,
          mime TEXT NOT NULL,
          bytes INTEGER NOT NULL,
          sort INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE INDEX idx_record_photos_record ON record_photos(record_id);
      `);
    }
  },
  {
    version: 2,
    up(db) {
      db.exec(`
        ALTER TABLE records ADD COLUMN is_adjustment INTEGER NOT NULL DEFAULT 0;
      `);
    }
  },
  {
    version: 3,
    up(db) {
      db.exec(`
        ALTER TABLE accounts ADD COLUMN logo_file TEXT;
        ALTER TABLE accounts ADD COLUMN logo_mime TEXT;
      `);
    }
  },
  {
    version: 4,
    up(db) {
      db.exec(`
        ALTER TABLE records ADD COLUMN fee_cents INTEGER NOT NULL DEFAULT 0;
      `);
    }
  }
];

export function openDatabase(dbPath, { seed = true } = {}) {
  const memory = dbPath === ':memory:';
  if (!memory) mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA synchronous = FULL;');
  migrate(db);
  if (seed) seedDatabase(db);
  return db;
}

function currentVersion(db) {
  return Number(db.prepare('PRAGMA user_version').get()?.user_version || 0);
}

function migrate(db) {
  const current = currentVersion(db);
  const pending = MIGRATIONS.filter((migration) => migration.version > current);
  if (!pending.length) return;
  for (const migration of pending) {
    db.exec('BEGIN IMMEDIATE');
    try {
      migration.up(db);
      db.exec(`PRAGMA user_version = ${migration.version}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}

export function seedDatabase(db) {
  const seeded = db.prepare("SELECT value FROM settings WHERE key = 'seeded'").get();
  if (seeded) return;

  const stamp = nowIso();
  db.exec('BEGIN IMMEDIATE');
  try {
    const accountCount = db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n;
    if (!accountCount) {
      const insertAccount = db.prepare(
        'INSERT INTO accounts (name, kind, opening_balance_cents, archived, sort, created_at, updated_at) VALUES (?, ?, 0, 0, ?, ?, ?)'
      );
      insertAccount.run('Bank', 'bank', 1, stamp, stamp);
      insertAccount.run('Cash', 'cash', 2, stamp, stamp);
    }

    const categoryCount = db.prepare('SELECT COUNT(*) AS n FROM categories').get().n;
    if (!categoryCount) {
      const insertCategory = db.prepare(
        'INSERT INTO categories (kind, name, icon, archived, sort, created_at) VALUES (?, ?, ?, 0, ?, ?)'
      );
      const expense = [
        ['Food', 'utensils'],
        ['Transport', 'car'],
        ['Bills', 'receipt'],
        ['Shopping', 'shopping-bag'],
        ['Health', 'heart'],
        ['Home', 'house'],
        ['Fun', 'gamepad'],
        ['Other', 'dots']
      ];
      const income = [
        ['Salary', 'briefcase'],
        ['Business', 'briefcase'],
        ['Gift', 'gift'],
        ['Refund', 'repeat'],
        ['Other', 'dots']
      ];
      expense.forEach(([name, icon], index) =>
        insertCategory.run('expense', name, icon, index + 1, stamp)
      );
      income.forEach(([name, icon], index) =>
        insertCategory.run('income', name, icon, index + 1, stamp)
      );
    }

    db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(
      'theme',
      JSON.stringify(DEFAULT_THEME)
    );
    db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run('currency', 'PHP');
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('seeded', stamp);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // The transaction may already be rolled back by SQLite.
    }
    throw error;
  }
}

export function getSetting(db, key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

export function setSetting(db, key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value));
}

export function closeDatabase(db) {
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // Not every SQLite build supports a truncating checkpoint.
  }
  db.close();
}

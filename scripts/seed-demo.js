import { loadConfig } from '../server/config.js';
import { closeDatabase, openDatabase } from '../server/db.js';
import { createUser, hasUser } from '../server/auth.js';
import { nowIso, todayIso } from '../server/dates.js';
import {
  createAccount,
  listAccounts,
  updateAccount
} from '../server/services/accounts.js';
import { listCategories } from '../server/services/categories.js';
import { createRecord } from '../server/services/records.js';
import { addPayment, createLoan } from '../server/services/loans.js';

const config = loadConfig();
const db = openDatabase(config.dbPath);

const existing = Number(db.prepare('SELECT COUNT(*) AS n FROM records').get().n);
if (existing > 0) {
  console.error('This data directory already has records. Point TRACKPOCKET_DATA at a fresh folder to seed a demo.');
  closeDatabase(db);
  process.exit(1);
}

const demoPassword = 'trackpocket-demo';
const createdOwner = !hasUser(db);
if (createdOwner) {
  createUser(db, demoPassword);
  console.log(`Created demo owner. Password: ${demoPassword}`);
} else {
  console.log('Using the existing owner. Password unchanged.');
}

function dateOffset(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  ].join('-');
}

let accounts = listAccounts(db, { includeArchived: true });
const bank = accounts.find((account) => account.kind === 'bank') || accounts[0];
const cash = accounts.find((account) => account.kind === 'cash') || accounts[1];

if (bank) {
  updateAccount(db, bank.id, {
    name: 'BPI Savings',
    kind: 'bank',
    openingBalanceCents: 25_000_00,
    archived: 0
  });
}
if (cash) {
  updateAccount(db, cash.id, {
    name: 'Wallet cash',
    kind: 'cash',
    openingBalanceCents: 1_200_00,
    archived: 0
  });
}
accounts = listAccounts(db, { includeArchived: true });
if (!accounts.some((account) => account.kind === 'ewallet')) {
  createAccount(db, {
    name: 'GCash',
    kind: 'ewallet',
    openingBalanceCents: 3_500_00
  });
}
accounts = listAccounts(db);
const byKind = (kind, index = 0) => accounts.filter((account) => account.kind === kind)[index] || accounts[0];
const bankAccount = byKind('bank');
const cashAccount = byKind('cash');
const gcashAccount = byKind('ewallet');

const categories = listCategories(db, { includeArchived: true });
const category = (kind, name) =>
  categories.find((item) => item.kind === kind && item.name === name)?.id ||
  categories.find((item) => item.kind === kind)?.id ||
  null;

const records = [
  {
    kind: 'income',
    amountCents: 32_000_00,
    accountId: bankAccount.id,
    categoryId: category('income', 'Salary'),
    title: 'Monthly salary',
    note: 'November payout, transferred to savings.',
    occurredOn: dateOffset(-4)
  },
  {
    kind: 'income',
    amountCents: 8_500_00,
    accountId: bankAccount.id,
    categoryId: category('income', 'Business'),
    title: 'Freelance project',
    note: 'Landing page for a friend’s café.',
    occurredOn: dateOffset(-9)
  },
  {
    kind: 'expense',
    amountCents: 2_340_00,
    accountId: bankAccount.id,
    categoryId: category('expense', 'Food'),
    title: 'Weekly groceries',
    note: 'Rice, vegetables, eggs, and coffee beans.',
    occurredOn: dateOffset(-1)
  },
  {
    kind: 'expense',
    amountCents: 180_00,
    accountId: cashAccount.id,
    categoryId: category('expense', 'Food'),
    title: 'Iced coffee',
    note: '',
    occurredOn: todayIso()
  },
  {
    kind: 'expense',
    amountCents: 320_00,
    accountId: cashAccount.id,
    categoryId: category('expense', 'Food'),
    title: 'Lunch with friends',
    note: 'Carinderia near the office.',
    occurredOn: dateOffset(-2)
  },
  {
    kind: 'expense',
    amountCents: 450_00,
    accountId: cashAccount.id,
    categoryId: category('expense', 'Transport'),
    title: 'Grab rides',
    note: '',
    occurredOn: dateOffset(-2)
  },
  {
    kind: 'expense',
    amountCents: 1_850_00,
    accountId: bankAccount.id,
    categoryId: category('expense', 'Bills'),
    title: 'Electricity bill',
    note: 'November billing period.',
    occurredOn: dateOffset(-5)
  },
  {
    kind: 'expense',
    amountCents: 1_299_00,
    accountId: bankAccount.id,
    categoryId: category('expense', 'Shopping'),
    title: 'Desk lamp and cable tray',
    note: '',
    occurredOn: dateOffset(-6)
  },
  {
    kind: 'expense',
    amountCents: 620_00,
    accountId: gcashAccount.id,
    categoryId: category('expense', 'Health'),
    title: 'Vitamins and medicine',
    note: '',
    occurredOn: dateOffset(-7)
  },
  {
    kind: 'expense',
    amountCents: 750_00,
    accountId: cashAccount.id,
    categoryId: category('expense', 'Fun'),
    title: 'Movie night',
    note: '',
    occurredOn: dateOffset(-8)
  },
  {
    kind: 'transfer',
    amountCents: 2_000_00,
    accountId: bankAccount.id,
    transferAccountId: cashAccount.id,
    title: 'Cash withdrawal',
    note: 'Weekly wallet top-up.',
    occurredOn: dateOffset(-3)
  },
  {
    kind: 'expense',
    amountCents: 8_000_00,
    accountId: bankAccount.id,
    categoryId: category('expense', 'Home'),
    title: 'Rent share',
    note: 'Transferred to the landlord.',
    occurredOn: dateOffset(-33)
  },
  {
    kind: 'income',
    amountCents: 2_500_00,
    accountId: gcashAccount.id,
    categoryId: category('income', 'Gift'),
    title: 'Birthday gift',
    note: 'From family.',
    occurredOn: dateOffset(-12)
  }
];

for (const record of records) createRecord(db, record);

const mika = createLoan(db, {
  direction: 'owed_to_me',
  person: 'Mika',
  principalCents: 3_000_00,
  startedOn: dateOffset(-10),
  dueOn: dateOffset(20),
  note: 'Concert tickets, paying me back in two parts.',
  moved: true,
  accountId: bankAccount.id
});
addPayment(db, mika, {
  amountCents: 1_000_00,
  paidOn: dateOffset(-2),
  accountId: bankAccount.id,
  note: 'First part, bank transfer.'
});

const jomar = createLoan(db, {
  direction: 'i_owe',
  person: 'Kuya Jomar',
  principalCents: 5_000_00,
  startedOn: dateOffset(-20),
  dueOn: dateOffset(10),
  note: 'Borrowed for the phone repair.',
  moved: true,
  accountId: bankAccount.id
});
addPayment(db, jomar, {
  amountCents: 1_500_00,
  paidOn: dateOffset(-4),
  accountId: cashAccount.id,
  note: 'Cash payment.'
});

const alex = createLoan(db, {
  direction: 'owed_to_me',
  person: 'Alex',
  principalCents: 800_00,
  startedOn: dateOffset(-28),
  dueOn: dateOffset(-14),
  note: 'Lunch and errands.',
  moved: true,
  accountId: cashAccount.id
});
addPayment(db, alex, {
  amountCents: 800_00,
  paidOn: dateOffset(-7),
  accountId: cashAccount.id,
  note: 'Paid in full.'
});

const meet = createLoan(db, {
  direction: 'owed_to_me',
  person: 'Miguel',
  principalCents: 1_200_00,
  startedOn: dateOffset(-18),
  dueOn: null,
  note: 'Split for the beach trip.',
  moved: true,
  accountId: bankAccount.id
});

console.log(`Seeded ${records.length} records and 4 loans in ${config.dataDir}`);
if (createdOwner) {
  console.log(`Open http://localhost:${config.port} and sign in with ${demoPassword}`);
} else {
  console.log('Open Trackpocket and sign in with your existing password.');
}
console.log(`Created at ${nowIso()}`);
void meet;

closeDatabase(db);

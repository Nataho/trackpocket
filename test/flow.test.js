import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createTestServer, getPreauthToken, setupTestUser } from './helpers.js';
import { todayIso } from '../server/dates.js';
import { centsToInput } from '../server/money.js';
import { getAccountWithBalance, listAccounts } from '../server/services/accounts.js';
import { getBalanceHistory } from '../server/services/balance-history.js';
import { getLoan, getLoanSummary } from '../server/services/loans.js';
import { monthSummary } from '../server/services/records.js';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2n0sAAAAASUVORK5CYII=',
  'base64'
);

test('Trackpocket core flow', async (t) => {
  const server = await createTestServer();
  t.after(() => server.close());

  const { client, csrf } = await setupTestUser(server);
  const page = await client.get('/');
  assert.equal(page.status, 200);
  const dashboardHtml = await page.text();
  assert.match(dashboardHtml, /Your ledger is ready/);
  assert.match(dashboardHtml, /data-balance-chart/);
  assert.match(dashboardHtml, /balance-history-data/);
  assert.match(dashboardHtml, /data-total-amount>/);
  assert.match(dashboardHtml, /data-total-mask hidden>/);

  client.cookies.set('tp_hide_total', '1');
  const hiddenDashboard = await client.get('/');
  assert.equal(hiddenDashboard.status, 200);
  const hiddenHtml = await hiddenDashboard.text();
  assert.match(hiddenHtml, /data-total-amount hidden>/);
  assert.match(hiddenHtml, /data-total-mask>/);
  assert.match(hiddenHtml, /hero-eye is-hidden/);
  assert.match(hiddenHtml, /aria-label="Show total balance"/);
  client.cookies.delete('tp_hide_total');
  const shownDashboard = await client.get('/');
  assert.match(await shownDashboard.text(), /data-total-amount>/);

  const accounts = server.db
    .prepare('SELECT * FROM accounts ORDER BY id')
    .all();
  const bank = accounts.find((account) => account.kind === 'bank');
  const cash = accounts.find((account) => account.kind === 'cash');
  const salary = server.db
    .prepare("SELECT id FROM categories WHERE kind = 'income' AND name = 'Salary'")
    .get();
  const food = server.db
    .prepare("SELECT id FROM categories WHERE kind = 'expense' AND name = 'Food'")
    .get();

  const postRecord = async (fields) => {
    const response = await client.request('/records', {
      method: 'POST',
      headers: { Accept: 'application/json', 'X-CSRF-Token': csrf },
      form: {
        _csrf: csrf,
        occurred_on: todayIso(),
        note: '',
        category_id: '',
        transfer_account_id: '',
        ...fields
      }
    });
    const payload = await response.json();
    return { response, payload };
  };

  const income = await postRecord({
    kind: 'income',
    amount: '1,000.00',
    account_id: String(bank.id),
    category_id: String(salary.id),
    title: 'Salary'
  });
  assert.equal(income.response.status, 201);
  assert.ok(income.payload.id);
  assert.equal(getAccountWithBalance(server.db, bank.id).balance_cents, 100000);

  const expense = await postRecord({
    kind: 'expense',
    amount: '123.45',
    account_id: String(bank.id),
    category_id: String(food.id),
    title: 'Lunch'
  });
  assert.equal(expense.response.status, 201);
  assert.equal(getAccountWithBalance(server.db, bank.id).balance_cents, 87655);

  const transfer = await postRecord({
    kind: 'transfer',
    amount: '100.00',
    account_id: String(bank.id),
    transfer_account_id: String(cash.id),
    title: 'Cash withdrawal'
  });
  assert.equal(transfer.response.status, 201);
  assert.equal(getAccountWithBalance(server.db, bank.id).balance_cents, 77655);
  assert.equal(getAccountWithBalance(server.db, cash.id).balance_cents, 10000);

  const history = getBalanceHistory(server.db, { days: 365 });
  assert.equal(history.dates.length, 365);
  assert.equal(history.series.length, 2);
  assert.equal(history.counts.length, 365);
  assert.equal(history.counts.at(-1), 3);
  const currentTotal = listAccounts(server.db).reduce(
    (sum, account) => sum + Number(account.balance_cents),
    0
  );
  assert.equal(history.total.values.at(-1), currentTotal);
  const bankSeries = history.series.find((account) => account.id === bank.id);
  assert.equal(bankSeries.values.at(-1), 77655);
  const cashSeries = history.series.find((account) => account.id === cash.id);
  assert.equal(cashSeries.values.at(-1), 10000);

  const detail = await client.get(`/records/${expense.payload.id}`);
  assert.equal(detail.status, 200);
  const detailHtml = await detail.text();
  assert.match(detailHtml, /Lunch/);
  assert.match(detailHtml, /₱123/);
  assert.match(detailHtml, /\.45/);

  const editPage = await client.get(`/records/${expense.payload.id}/edit`);
  assert.equal(editPage.status, 200);
  assert.match(await editPage.text(), /Edit record/);

  const searchPage = await client.get('/records?month=all&q=Lunch');
  assert.equal(searchPage.status, 200);
  assert.match(await searchPage.text(), /Lunch/);

  const wildcardSearch = await client.get('/records?month=all&q=%25');
  assert.equal(wildcardSearch.status, 200);

  const missingPage = await client.get('/nope');
  assert.equal(missingPage.status, 404);
  assert.match(await missingPage.text(), /not found/i);

  for (let i = 0; i < 5; i += 1) {
    const upload = await client.request(`/records/${expense.payload.id}/photos`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-CSRF-Token': csrf
      },
      body: TINY_PNG
    });
    assert.equal(upload.status, 201, `photo ${i + 1} upload`);
  }
  const sixth = await client.request(`/records/${expense.payload.id}/photos`, {
    method: 'POST',
    headers: {
      'Content-Type': 'image/png',
      'X-CSRF-Token': csrf
    },
    body: TINY_PNG
  });
  assert.equal(sixth.status, 400);

  const photo = server.db
    .prepare('SELECT * FROM record_photos WHERE record_id = ? LIMIT 1')
    .get(expense.payload.id);
  const photoResponse = await client.get(`/photos/${photo.id}`);
  assert.equal(photoResponse.status, 200);
  assert.equal(photoResponse.headers.get('content-type'), 'image/png');
  assert.ok((await photoResponse.arrayBuffer()).byteLength > 10);

  const tempRecord = await postRecord({
    kind: 'expense',
    amount: '1.00',
    account_id: String(cash.id),
    title: 'Temporary photo record'
  });
  const tempUpload = await client.request(`/records/${tempRecord.payload.id}/photos`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png', 'X-CSRF-Token': csrf },
    body: TINY_PNG
  });
  assert.equal(tempUpload.status, 201);
  const tempPhoto = server.db
    .prepare('SELECT * FROM record_photos WHERE record_id = ?')
    .get(tempRecord.payload.id);
  const tempPhotoPath = `${server.config.uploadsDir}/${tempPhoto.file}`;
  assert.equal(existsSync(tempPhotoPath), true);
  const deleteRecordResponse = await client.request(`/records/${tempRecord.payload.id}/delete`, {
    method: 'POST',
    form: { _csrf: csrf }
  });
  assert.equal(deleteRecordResponse.status, 302);
  assert.equal(existsSync(tempPhotoPath), false);
  assert.equal(
    server.db.prepare('SELECT COUNT(*) AS n FROM record_photos WHERE record_id = ?').get(tempRecord.payload.id).n,
    0
  );

  const loanCreate = await client.request('/loans', {
    method: 'POST',
    form: {
      _csrf: csrf,
      direction: 'owed_to_me',
      person: 'Mika',
      principal: '500.00',
      started_on: todayIso(),
      due_on: '',
      note: 'Tickets',
      moved: '1',
      account_id: String(bank.id)
    }
  });
  assert.equal(loanCreate.status, 302);
  const loanLocation = loanCreate.headers.get('location');
  assert.match(loanLocation, /^\/loans\/\d+$/);
  const loanId = Number(loanLocation.split('/').pop());
  assert.equal(getAccountWithBalance(server.db, bank.id).balance_cents, 27655);

  const disbursement = server.db
    .prepare("SELECT id FROM records WHERE loan_id = ? AND loan_role = 'disbursement'")
    .get(loanId);
  const loanPhoto = await client.request(`/records/${disbursement.id}/photos`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png', 'X-CSRF-Token': csrf },
    body: TINY_PNG
  });
  assert.equal(loanPhoto.status, 201);

  let summary = getLoanSummary(server.db);
  assert.equal(summary.receivableCents, 50000);
  assert.equal(summary.payableCents, 0);

  const pay = await client.request(`/loans/${loanId}/payments`, {
    method: 'POST',
    form: {
      _csrf: csrf,
      amount: '200.00',
      paid_on: todayIso(),
      account_id: String(bank.id),
      note: 'First payment'
    }
  });
  assert.equal(pay.status, 302);
  assert.equal(getAccountWithBalance(server.db, bank.id).balance_cents, 47655);
  summary = getLoanSummary(server.db);
  assert.equal(summary.receivableCents, 30000);

  const overpay = await client.request(`/loans/${loanId}/payments`, {
    method: 'POST',
    form: {
      _csrf: csrf,
      amount: '999.00',
      paid_on: todayIso(),
      account_id: String(bank.id),
      note: ''
    }
  });
  assert.equal(overpay.status, 302);
  assert.equal(getLoan(server.db, loanId).remaining_cents, 30000);

  const settle = await client.request(`/loans/${loanId}/payments`, {
    method: 'POST',
    form: {
      _csrf: csrf,
      amount: '300.00',
      paid_on: todayIso(),
      account_id: String(bank.id),
      note: 'Final payment'
    }
  });
  assert.equal(settle.status, 302);
  assert.equal(getLoan(server.db, loanId).status, 'settled');
  assert.equal(getLoanSummary(server.db).receivableCents, 0);

  const borrowed = await client.request('/loans', {
    method: 'POST',
    form: {
      _csrf: csrf,
      direction: 'i_owe',
      person: 'Jomar',
      principal: '100.00',
      started_on: todayIso(),
      due_on: '',
      note: '',
      account_id: String(bank.id)
    }
  });
  assert.equal(borrowed.status, 302);
  const borrowedId = Number(borrowed.headers.get('location').split('/').pop());
  const borrowedLoan = getLoan(server.db, borrowedId);
  assert.equal(borrowedLoan.disbursement, null, 'unchecked cash movement creates no record');

  const deleteBorrowed = await client.request(`/loans/${borrowedId}/delete`, {
    method: 'POST',
    form: { _csrf: csrf }
  });
  assert.equal(deleteBorrowed.status, 302);
  assert.equal(getLoan(server.db, borrowedId), null);

  const noCsrf = await client.request('/records', {
    method: 'POST',
    headers: { Accept: 'application/json' },
    form: {
      kind: 'expense',
      amount: '10.00',
      account_id: String(bank.id),
      title: 'No token',
      occurred_on: todayIso()
    }
  });
  assert.equal(noCsrf.status, 403);

  // Recount: higher balance, lower balance, no-op, edit lock, delete-to-undo.
  const cashBefore = getAccountWithBalance(server.db, cash.id).balance_cents;
  const summaryBefore = monthSummary(server.db);
  const walletPage = await client.get(`/records?account=${cash.id}&month=all`);
  assert.equal(walletPage.status, 200);
  const walletHtml = await walletPage.text();
  assert.match(walletHtml, /wallet-focus/);
  assert.match(walletHtml, new RegExp(`/wallets/${cash.id}/recount`));
  const recountPage = await client.get(`/wallets/${cash.id}/recount`);
  assert.equal(recountPage.status, 200);
  assert.match(await recountPage.text(), /Recount Cash/);

  const targetUp = cashBefore + 25000;
  const recountUp = await client.request(`/wallets/${cash.id}/recount`, {
    method: 'POST',
    form: {
      _csrf: csrf,
      actual_balance: centsToInput(targetUp),
      note: 'Counted cash after the weekend.'
    }
  });
  assert.equal(recountUp.status, 302);
  assert.equal(recountUp.headers.get('location'), `/records?account=${cash.id}&month=all`);
  assert.equal(getAccountWithBalance(server.db, cash.id).balance_cents, targetUp);
  const upAdjustment = server.db
    .prepare('SELECT * FROM records WHERE is_adjustment = 1 ORDER BY id DESC LIMIT 1')
    .get();
  assert.equal(upAdjustment.kind, 'income');
  assert.equal(upAdjustment.amount_cents, 25000);
  assert.equal(upAdjustment.title, 'Recount — Cash');
  assert.equal(upAdjustment.category_id, null);
  assert.equal(upAdjustment.occurred_on, todayIso());
  assert.match(upAdjustment.note, /Recount adjusted the balance from/);
  assert.match(upAdjustment.note, /Counted cash after the weekend/);
  let summaryAfter = monthSummary(server.db);
  assert.equal(summaryAfter.incomeCents, summaryBefore.incomeCents + 25000);
  assert.equal(summaryAfter.expenseCents, summaryBefore.expenseCents);

  const adjustmentDetail = await client.get(`/records/${upAdjustment.id}`);
  assert.equal(adjustmentDetail.status, 200);
  const adjustmentHtml = await adjustmentDetail.text();
  assert.match(adjustmentHtml, /Recount/);
  assert.match(adjustmentHtml, /Delete this record to undo/);
  assert.doesNotMatch(adjustmentHtml, /\/records\/\d+\/edit/);
  const blockedEdit = await client.get(`/records/${upAdjustment.id}/edit`);
  assert.equal(blockedEdit.status, 302);
  const blockedUpdate = await client.request(`/records/${upAdjustment.id}`, {
    method: 'POST',
    form: {
      _csrf: csrf,
      kind: 'income',
      amount: '999.00',
      account_id: String(cash.id),
      title: 'Hacked recount',
      note: '',
      occurred_on: todayIso()
    }
  });
  assert.equal(blockedUpdate.status, 302);
  assert.equal(server.db.prepare('SELECT amount_cents FROM records WHERE id = ?').get(upAdjustment.id).amount_cents, 25000);

  const targetDown = targetUp - 40000;
  const recountDown = await client.request(`/wallets/${cash.id}/recount`, {
    method: 'POST',
    form: { _csrf: csrf, actual_balance: centsToInput(targetDown), note: 'Two missed bills.' }
  });
  assert.equal(recountDown.status, 302);
  assert.equal(getAccountWithBalance(server.db, cash.id).balance_cents, targetDown);
  const downAdjustment = server.db
    .prepare('SELECT * FROM records WHERE is_adjustment = 1 ORDER BY id DESC LIMIT 1')
    .get();
  assert.equal(downAdjustment.kind, 'expense');
  assert.equal(downAdjustment.amount_cents, 40000);
  summaryAfter = monthSummary(server.db);
  assert.equal(summaryAfter.incomeCents, summaryBefore.incomeCents + 25000);
  assert.equal(summaryAfter.expenseCents, summaryBefore.expenseCents + 40000);

  const adjustmentCount = server.db.prepare('SELECT COUNT(*) AS n FROM records WHERE is_adjustment = 1').get().n;
  const recountSame = await client.request(`/wallets/${cash.id}/recount`, {
    method: 'POST',
    form: { _csrf: csrf, actual_balance: centsToInput(targetDown), note: '' }
  });
  assert.equal(recountSame.status, 302);
  assert.equal(getAccountWithBalance(server.db, cash.id).balance_cents, targetDown);
  assert.equal(
    server.db.prepare('SELECT COUNT(*) AS n FROM records WHERE is_adjustment = 1').get().n,
    adjustmentCount
  );

  const deleteDown = await client.request(`/records/${downAdjustment.id}/delete`, {
    method: 'POST',
    form: { _csrf: csrf }
  });
  assert.equal(deleteDown.status, 302);
  assert.equal(getAccountWithBalance(server.db, cash.id).balance_cents, targetUp);
  const deleteUp = await client.request(`/records/${upAdjustment.id}/delete`, {
    method: 'POST',
    form: { _csrf: csrf }
  });
  assert.equal(deleteUp.status, 302);
  assert.equal(getAccountWithBalance(server.db, cash.id).balance_cents, cashBefore);
  const summaryRestored = monthSummary(server.db);
  assert.equal(summaryRestored.incomeCents, summaryBefore.incomeCents);
  assert.equal(summaryRestored.expenseCents, summaryBefore.expenseCents);

  const themeSave = await client.request('/settings/appearance', {
    method: 'POST',
    form: { _csrf: csrf, preset: 'cobalt' }
  });
  assert.equal(themeSave.status, 302);
  const storedTheme = JSON.parse(
    server.db.prepare("SELECT value FROM settings WHERE key = 'theme'").get().value
  );
  assert.equal(storedTheme.preset, 'cobalt');

  const walletCreate = await client.request('/settings/wallets', {
    method: 'POST',
    form: {
      _csrf: csrf,
      name: 'GCash',
      kind: 'ewallet',
      opening_balance: '50.00'
    }
  });
  assert.equal(walletCreate.status, 302);
  const gcash = server.db.prepare("SELECT id FROM accounts WHERE name = 'GCash'").get();
  assert.ok(gcash);

  // Wallet logos: upload, serve, display, replace, reject invalid, delete cleanup.
  const logoBase = `/wallets/${gcash.id}/logo`;
  const noLogo = await client.get(logoBase);
  assert.equal(noLogo.status, 404);
  const uploadLogo = async (walletId, body = TINY_PNG) =>
    client.request(`/wallets/${walletId}/logo`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png', 'X-CSRF-Token': csrf },
      body
    });
  const firstLogo = await uploadLogo(gcash.id);
  assert.equal(firstLogo.status, 201);
  const firstLogoPayload = await firstLogo.json();
  assert.match(firstLogoPayload.logoUrl, /^\/wallets\/\d+\/logo\?v=/);
  const accountWithLogo = server.db.prepare('SELECT * FROM accounts WHERE id = ?').get(gcash.id);
  assert.match(accountWithLogo.logo_file, /^logos\/.+\.png$/);
  assert.equal(accountWithLogo.logo_mime, 'image/png');
  const firstLogoPath = `${server.config.uploadsDir}/${accountWithLogo.logo_file}`;
  assert.equal(existsSync(firstLogoPath), true);

  const servedLogo = await client.get(firstLogoPayload.logoUrl);
  assert.equal(servedLogo.status, 200);
  assert.equal(servedLogo.headers.get('content-type'), 'image/png');
  assert.ok((await servedLogo.arrayBuffer()).byteLength > 10);

  const anonymous = server.client();
  const anonymousLogo = await anonymous.get(logoBase);
  assert.equal(anonymousLogo.status, 302);
  assert.match(anonymousLogo.headers.get('location'), /^\/login/);

  for (const route of [
    '/',
    '/settings/wallets',
    '/records',
    '/records/new',
    '/loans/new',
    `/records?account=${gcash.id}&month=all`,
    `/wallets/${gcash.id}/recount`
  ]) {
    const withLogoHtml = await (await client.get(route)).text();
    assert.match(withLogoHtml, new RegExp(`/wallets/${gcash.id}/logo\\?v=`), route);
  }

  const secondLogo = await uploadLogo(gcash.id);
  assert.equal(secondLogo.status, 201);
  const replacedAccount = server.db.prepare('SELECT * FROM accounts WHERE id = ?').get(gcash.id);
  assert.notEqual(replacedAccount.logo_file, accountWithLogo.logo_file);
  assert.equal(existsSync(firstLogoPath), false);
  assert.equal(existsSync(`${server.config.uploadsDir}/${replacedAccount.logo_file}`), true);

  const badLogo = await client.request(`/wallets/${gcash.id}/logo`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', 'X-CSRF-Token': csrf },
    body: Buffer.from('not an image')
  });
  assert.equal(badLogo.status, 400);
  assert.equal((await badLogo.json()).ok, false);

  const tempWallet = await client.request('/settings/wallets', {
    method: 'POST',
    headers: { Accept: 'application/json', 'X-CSRF-Token': csrf },
    form: {
      _csrf: csrf,
      name: 'Temporary Logo Wallet',
      kind: 'cash',
      opening_balance: '0.00'
    }
  });
  assert.equal(tempWallet.status, 201);
  const tempWalletId = (await tempWallet.json()).id;
  assert.equal((await uploadLogo(tempWalletId)).status, 201);
  const tempLogoTarget = server.db
    .prepare('SELECT logo_file FROM accounts WHERE id = ?')
    .get(tempWalletId).logo_file;
  const tempLogoPath = `${server.config.uploadsDir}/${tempLogoTarget}`;
  assert.equal(existsSync(tempLogoPath), true);
  const deleteTempWallet = await client.request(`/settings/wallets/${tempWalletId}/delete`, {
    method: 'POST',
    form: { _csrf: csrf }
  });
  assert.equal(deleteTempWallet.status, 302);
  assert.equal(server.db.prepare('SELECT id FROM accounts WHERE id = ?').get(tempWalletId), undefined);
  assert.equal(existsSync(tempLogoPath), false);

  const currentLogoTarget = server.db
    .prepare('SELECT logo_file FROM accounts WHERE id = ?')
    .get(gcash.id).logo_file;
  const removeLogo = await client.request(`/wallets/${gcash.id}/logo/delete`, {
    method: 'POST',
    form: { _csrf: csrf }
  });
  assert.equal(removeLogo.status, 302);
  assert.equal(server.db.prepare('SELECT logo_file FROM accounts WHERE id = ?').get(gcash.id).logo_file, null);
  assert.equal(existsSync(`${server.config.uploadsDir}/${currentLogoTarget}`), false);
  assert.equal((await client.get(logoBase)).status, 404);

  const categoryCreate = await client.request('/settings/categories', {
    method: 'POST',
    form: {
      _csrf: csrf,
      name: 'Coffee',
      kind: 'expense',
      icon: 'utensils'
    }
  });
  assert.equal(categoryCreate.status, 302);
  assert.ok(server.db.prepare("SELECT id FROM categories WHERE name = 'Coffee'").get());

  for (const route of [
    '/',
    '/records',
    '/records?month=all&kind=expense',
    '/records/new',
    '/loans',
    '/loans/new',
    `/loans/${loanId}`,
    '/settings',
    '/settings/appearance',
    '/settings/wallets',
    '/settings/categories',
    '/settings/security',
    '/settings/data'
  ]) {
    const routeResponse = await client.get(route);
    assert.equal(routeResponse.status, 200, route);
    assert.doesNotMatch(await routeResponse.text(), /View render failed|Could not find the include/);
  }

  const backup = await client.get('/settings/backup');
  assert.equal(backup.status, 200);
  assert.match(backup.headers.get('content-type'), /application\/zip/);
  const bytes = Buffer.from(await backup.arrayBuffer());
  assert.equal(bytes.subarray(0, 2).toString(), 'PK');
  assert.ok(bytes.length > 1000);
  const zipListing = bytes.toString('latin1');
  assert.match(zipListing, /manifest\.json/);
  assert.match(zipListing, /trackpocket\.db/);
  assert.match(zipListing, /uploads\//);

  const logout = await client.request('/logout', {
    method: 'POST',
    form: { _csrf: csrf }
  });
  assert.equal(logout.status, 302);
  const afterLogout = await client.get('/');
  assert.equal(afterLogout.status, 302);
  assert.match(afterLogout.headers.get('location'), /^\/login/);

  const wrongLoginCsrf = await getPreauthToken(client, '/login');
  const wrongLogin = await client.request('/login', {
    method: 'POST',
    form: { auth_csrf: wrongLoginCsrf, password: 'wrong-password', next: '/' }
  });
  assert.equal(wrongLogin.status, 401);

  const rightLoginCsrf = await getPreauthToken(client, '/login');
  const rightLogin = await client.request('/login', {
    method: 'POST',
    form: { auth_csrf: rightLoginCsrf, password: 'testpassword123', next: '/' }
  });
  assert.equal(rightLogin.status, 302);
  assert.equal(rightLogin.headers.get('location'), '/');

  const newCsrf = server.db.prepare('SELECT csrf_token FROM sessions LIMIT 1').get().csrf_token;
  const changePassword = await client.request('/settings/security/password', {
    method: 'POST',
    form: {
      _csrf: newCsrf,
      current_password: 'testpassword123',
      new_password: 'changedpassword123',
      confirm_password: 'changedpassword123'
    }
  });
  assert.equal(changePassword.status, 302);

  const logoutAgain = await client.request('/logout', {
    method: 'POST',
    form: { _csrf: newCsrf }
  });
  assert.equal(logoutAgain.status, 302);

  const oldPasswordCsrf = await getPreauthToken(client, '/login');
  const oldPassword = await client.request('/login', {
    method: 'POST',
    form: { auth_csrf: oldPasswordCsrf, password: 'testpassword123', next: '/' }
  });
  assert.equal(oldPassword.status, 401);

  const newPasswordCsrf = await getPreauthToken(client, '/login');
  const newPassword = await client.request('/login', {
    method: 'POST',
    form: { auth_csrf: newPasswordCsrf, password: 'changedpassword123', next: '/' }
  });
  assert.equal(newPassword.status, 302);
});

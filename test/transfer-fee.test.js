import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestServer, setupTestUser } from './helpers.js';
import { todayIso } from '../server/dates.js';
import { getAccountWithBalance, listAccounts } from '../server/services/accounts.js';
import { getBalanceHistory } from '../server/services/balance-history.js';
import { listRecords, monthSummary } from '../server/services/records.js';

test('transfers support an optional fee deducted from the source wallet', async (t) => {
  const server = await createTestServer();
  t.after(() => server.close());
  const { client, csrf } = await setupTestUser(server);
  const accounts = listAccounts(server.db);
  const bank = accounts.find((account) => account.kind === 'bank');
  const cash = accounts.find((account) => account.kind === 'cash');
  assert.ok(bank && cash);

  const postTransfer = async (fields) => {
    const response = await client.request('/records', {
      method: 'POST',
      headers: { Accept: 'application/json', 'X-CSRF-Token': csrf },
      form: {
        _csrf: csrf,
        kind: 'transfer',
        amount: '100.00',
        account_id: String(bank.id),
        transfer_account_id: String(cash.id),
        title: 'Withdrawal',
        occurred_on: todayIso(),
        note: '',
        ...fields
      }
    });
    return { response, payload: await response.json().catch(() => null) };
  };

  const created = await postTransfer({ fee: '2.50' });
  assert.equal(created.response.status, 201);
  const recordId = created.payload.id;
  const record = server.db.prepare('SELECT fee_cents FROM records WHERE id = ?').get(recordId);
  assert.equal(record.fee_cents, 250);
  assert.equal(getAccountWithBalance(server.db, bank.id).balance_cents, -10250);
  assert.equal(getAccountWithBalance(server.db, cash.id).balance_cents, 10000);

  const summary = monthSummary(server.db);
  assert.equal(summary.incomeCents, 0);
  assert.equal(summary.expenseCents, 250);
  assert.equal(summary.transferCents, 10000);
  const listed = listRecords(server.db, { month: 'all' });
  assert.equal(listed.summary.expenseCents, 250);

  const history = getBalanceHistory(server.db, { days: 7 });
  const bankSeries = history.series.find((account) => account.id === bank.id);
  const cashSeries = history.series.find((account) => account.id === cash.id);
  assert.equal(bankSeries.values.at(-1), -10250);
  assert.equal(bankSeries.values.at(-2), 0);
  assert.equal(cashSeries.values.at(-1), 10000);
  assert.equal(cashSeries.values.at(-2), 0);

  const detail = await client.get(`/records/${recordId}`);
  assert.equal(detail.status, 200);
  const detailHtml = await detail.text();
  assert.match(detailHtml, /Transfer fee/);
  assert.match(detailHtml, /₱2\.50/);
  const list = await client.get('/records?month=all');
  assert.match(await list.text(), /record-fee/);

  const edit = await client.get(`/records/${recordId}/edit`);
  assert.equal(edit.status, 200);
  assert.match(await edit.text(), /value="2\.50"/);

  const updated = await client.request(`/records/${recordId}`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'X-CSRF-Token': csrf },
    form: {
      _csrf: csrf,
      kind: 'transfer',
      amount: '100.00',
      fee: '1.25',
      account_id: String(bank.id),
      transfer_account_id: String(cash.id),
      title: 'Withdrawal',
      occurred_on: todayIso(),
      note: ''
    }
  });
  assert.equal(updated.status, 302);
  assert.equal(server.db.prepare('SELECT fee_cents FROM records WHERE id = ?').get(recordId).fee_cents, 125);
  assert.equal(getAccountWithBalance(server.db, bank.id).balance_cents, -10125);
  assert.equal(getAccountWithBalance(server.db, cash.id).balance_cents, 10000);

  const invalid = await postTransfer({ fee: '-1.00' });
  assert.equal(invalid.response.status, 400);
  assert.match(invalid.payload.error, /Fee:/);

  const noFee = await postTransfer({ fee: '' });
  assert.equal(noFee.response.status, 201);
  assert.equal(server.db.prepare('SELECT fee_cents FROM records WHERE id = ?').get(noFee.payload.id).fee_cents, 0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRecountCents } from '../shared/recount-amount.js';
import { createTestServer, setupTestUser } from './helpers.js';
import { getAccountWithBalance, listAccounts } from '../server/services/accounts.js';

test('recount amounts accept plain values and arithmetic', () => {
  assert.equal(parseRecountCents('10*10+5*4+1*3+0.25*5'), 12425);
  assert.equal(parseRecountCents(' 10 * 2 + 1 '), 2100);
  assert.equal(parseRecountCents('10+2*3'), 1600);
  assert.equal(parseRecountCents('-2*3+10'), 400);
  assert.equal(parseRecountCents('0.1+0.2'), 30);
  assert.equal(parseRecountCents('10*-5'), -5000);
  assert.equal(parseRecountCents('.5*2'), 100);
  assert.equal(parseRecountCents('1,234.50'), 123450);
  assert.equal(parseRecountCents('₱1,000'), 100000);
  assert.equal(parseRecountCents('(50)'), -5000);
  assert.equal(parseRecountCents('0'), 0);

  assert.throws(() => parseRecountCents(''), /Enter an amount/);
  for (const invalid of ['10**2', '(10+5)', '10/2', '10.123', '10+', 'abc']) {
    assert.throws(() => parseRecountCents(invalid), /valid amount or calculation/, invalid);
  }
  assert.throws(() => parseRecountCents('99999999999999*999'), /too large/);
});

test('recount route saves an arithmetic expression', async (t) => {
  const server = await createTestServer();
  t.after(() => server.close());
  const { client, csrf } = await setupTestUser(server);
  const cash = listAccounts(server.db).find((account) => account.kind === 'cash');
  assert.ok(cash);

  const recountPage = await client.get(`/wallets/${cash.id}/recount`);
  assert.equal(recountPage.status, 200);
  assert.match(await recountPage.text(), /10\*10\+5\*4/);

  const save = await client.request(`/wallets/${cash.id}/recount`, {
    method: 'POST',
    form: {
      _csrf: csrf,
      actual_balance: '10*10+5*4+1*3+0.25*5',
      note: 'Counted bills and coins'
    }
  });
  assert.equal(save.status, 302);
  assert.equal(getAccountWithBalance(server.db, cash.id).balance_cents, 12425);

  const invalid = await client.request(`/wallets/${cash.id}/recount`, {
    method: 'POST',
    form: { _csrf: csrf, actual_balance: '10**2', note: '' }
  });
  assert.equal(invalid.status, 400);
  assert.match(await invalid.text(), /valid amount or calculation/);
  assert.equal(getAccountWithBalance(server.db, cash.id).balance_cents, 12425);

  const negative = await client.request(`/wallets/${cash.id}/recount`, {
    method: 'POST',
    form: { _csrf: csrf, actual_balance: '-5*10+2', note: '' }
  });
  assert.equal(negative.status, 302);
  assert.equal(getAccountWithBalance(server.db, cash.id).balance_cents, -4800);
});

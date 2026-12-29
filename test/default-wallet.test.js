import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestServer, setupTestUser } from './helpers.js';
import { todayIso } from '../server/dates.js';
import { listAccounts } from '../server/services/accounts.js';

function selectedAccountId(html) {
  const select = html.match(/<select id="account_id"[\s\S]*?<\/select>/)?.[0] || '';
  return select.match(/<option value="(\d+)"\s+selected>/)?.[1] || null;
}

test('new record defaults to the most frequently used active wallet', async (t) => {
  const server = await createTestServer();
  t.after(() => server.close());
  const { client, csrf } = await setupTestUser(server);

  const accounts = listAccounts(server.db);
  const first = accounts[0];
  const other = accounts.find((account) => account.id !== first.id);
  assert.ok(first && other);

  const before = await client.get('/records/new');
  assert.equal(before.status, 200);
  assert.equal(selectedAccountId(await before.text()), String(first.id));

  const postRecord = (accountId, title) =>
    client.request('/records', {
      method: 'POST',
      headers: { Accept: 'application/json', 'X-CSRF-Token': csrf },
      form: {
        _csrf: csrf,
        kind: 'expense',
        amount: '1.00',
        account_id: String(accountId),
        title,
        occurred_on: todayIso()
      }
    });
  assert.equal((await postRecord(other.id, 'Most used one')).status, 201);

  const afterOne = await client.get('/records/new');
  assert.equal(selectedAccountId(await afterOne.text()), String(other.id));

  assert.equal((await postRecord(other.id, 'Most used two')).status, 201);
  assert.equal((await postRecord(first.id, 'Less used')).status, 201);

  const afterMore = await client.get('/records/new');
  assert.equal(selectedAccountId(await afterMore.text()), String(other.id));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  centsToInput,
  formatCents,
  moneyParts,
  parseAmountToCents
} from '../server/money.js';

test('parses whole pesos and decimals', () => {
  assert.equal(parseAmountToCents('1234'), 123400);
  assert.equal(parseAmountToCents('1,234.56'), 123456);
  assert.equal(parseAmountToCents('₱ 1 234.5'), 123450);
  assert.equal(parseAmountToCents('1234,56'), 123456);
  assert.throws(() => parseAmountToCents('.5'), /valid amount/);
});

test('accepts zero and negative only when asked', () => {
  assert.throws(() => parseAmountToCents('0'), /greater than zero/);
  assert.equal(parseAmountToCents('0', { allowZero: true }), 0);
  assert.throws(() => parseAmountToCents('-5'), /negative/);
  assert.equal(parseAmountToCents('-5', { allowNegative: true, allowZero: true }), -500);
});

test('rejects malformed amounts', () => {
  assert.throws(() => parseAmountToCents('abc'));
  assert.throws(() => parseAmountToCents('1.234'));
  assert.throws(() => parseAmountToCents('1.2.3'));
  assert.throws(() => parseAmountToCents(''));
  assert.throws(() => parseAmountToCents('999999999999999999'));
});

test('formats pesos for display', () => {
  assert.match(formatCents(123456), /1,234\.56/);
  assert.match(formatCents(-500), /5\.00/);
  assert.equal(centsToInput(123456), '1234.56');
  assert.deepEqual(moneyParts(123456), {
    negative: false,
    symbol: '₱',
    whole: '1,234',
    fraction: '56',
    formatted: formatCents(123456)
  });
});

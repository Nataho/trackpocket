import { todayIso } from '../dates.js';
import { transaction } from '../db.js';
import { formatCents } from '../money.js';
import { ValidationError } from '../validation.js';
import { getAccountWithBalance } from './accounts.js';
import { insertRecordRow } from './records.js';

/**
 * Sets a wallet to its real, counted balance.
 *
 * The difference becomes one income or expense record (flagged as an adjustment),
 * dated today. Existing history is never rewritten, so deleting the adjustment
 * cleanly undoes the recount.
 */
export function recountWallet(db, accountId, { actualCents, note = '' } = {}) {
  if (!Number.isSafeInteger(actualCents)) {
    throw new ValidationError('Enter a valid actual balance.');
  }

  return transaction(db, () => {
    const wallet = getAccountWithBalance(db, accountId);
    if (!wallet) throw new ValidationError('That wallet does not exist.', 404);
    if (wallet.archived) {
      throw new ValidationError('This wallet is archived. Restore it before recounting.');
    }

    const previousBalanceCents = Number(wallet.balance_cents) || 0;
    const differenceCents = actualCents - previousBalanceCents;
    if (differenceCents === 0) {
      return {
        changed: false,
        walletId: wallet.id,
        previousBalanceCents,
        balanceCents: actualCents,
        differenceCents: 0,
        recordId: null
      };
    }

    const summary = `Recount adjusted the balance from ${formatCents(previousBalanceCents)} to ${formatCents(
      actualCents
    )}.`;
    const cleanNote = String(note || '').trim();
    const recordId = insertRecordRow(db, {
      kind: differenceCents > 0 ? 'income' : 'expense',
      amountCents: Math.abs(differenceCents),
      accountId: wallet.id,
      title: `Recount — ${wallet.name}`,
      note: cleanNote ? `${summary}\n${cleanNote}` : summary,
      occurredOn: todayIso(),
      isAdjustment: true
    });

    return {
      changed: true,
      walletId: wallet.id,
      previousBalanceCents,
      balanceCents: actualCents,
      differenceCents,
      recordId
    };
  });
}

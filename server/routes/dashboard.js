import { Router } from 'express';
import { formatMonth, currentMonthIso } from '../dates.js';
import { listAccounts } from '../services/accounts.js';
import { getLoanSummary } from '../services/loans.js';
import { monthSummary, recentRecords } from '../services/records.js';
import { getBalanceHistory } from '../services/balance-history.js';

export function dashboardRouter({ db }) {
  const router = Router();

  router.get('/', (req, res) => {
    const accounts = listAccounts(db);
    const totalCents = accounts.reduce((sum, account) => sum + Number(account.balance_cents || 0), 0);
    const loans = getLoanSummary(db);
    const monthly = monthSummary(db);
    const recent = recentRecords(db, 5);
    const history = getBalanceHistory(db, { days: 730 });
    const month = currentMonthIso();
    const hour = new Date().getHours();
    const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
    const hideTotal = req.cookies?.tp_hide_total === '1';

    res.render('dashboard', {
      pageTitle: 'Overview',
      active: 'home',
      hideTotal,
      accounts,
      totalCents,
      netWorthCents: totalCents + loans.netCents,
      loans,
      monthly,
      recent,
      history,
      monthLabel: formatMonth(month),
      greeting
    });
  });

  return router;
}

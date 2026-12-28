# Trackpocket

A private, self-hosted money tracker built to live on a phone.

Trackpocket keeps expenses, income, wallet balances, photos, and informal loans in one
small app. It is designed for a home LAN or a Tailscale tailnet: no cloud account, no
telemetry, no CDN, and no public endpoint.

The default theme is **Emerald Ledger** — dark graphite (main, 60%), emerald (accent,
30%), and amber (call to action, 10%). Six presets and a custom three-colour picker are
included.

## Features

- **Dashboard** — total balance with an eye toggle that hides or shows it (remembered
  per device), per-wallet balances, monthly money in/out, net worth, five recent records,
  and loan totals.
- **Balance history** — one line chart with the total and every active bank, cash wallet,
  and e-wallet, with 30-day, 90-day, and 1-year ranges plus a hover/tap inspector.
  Beside it is a GitHub-style daily activity calendar; click any day to move the
  chart window to that date, and use **Back to today** to return.
- **Records** — expense, income, and wallet transfers with title, description, date,
  wallet, category, and up to 5 photos (5 MB each).
- **Photos** — choose files or paste a screenshot with Ctrl+V, compressed in the browser
  before upload, and served only to a signed-in session.
- **Wallets** — bank, cash, and e-wallet accounts with opening balances, archiving, and
  optional custom logos shown on wallet cards, chips, and headers (falling back to the
  default kind icon).
- **Recount** — set a wallet to its real, counted balance; the difference is recorded as
  one tagged income or expense adjustment that can be deleted to undo.
- **Loans** — "they owe me" and "I owe them", partial payments, due dates, and automatic
  linked cash records so balances stay honest.
- **Themes** — three colours drive the whole UI. Main 60%, accent 30%, action 10%.
- **Backup** — a ZIP with a clean SQLite snapshot, every photo, and a manifest.
- **Private by default** — password login, scrypt hashes, server-side hashed sessions,
  CSRF protection, rate-limited login, strict CSP, and no outbound requests at runtime.

## Stack

- Node.js 24 and Express 5
- `node:sqlite` (built into Node, no native compilation)
- EJS server-rendered pages and a small vanilla JavaScript enhancement layer
- No frontend build step; Homedroid can deploy it directly from Git
- No runtime dependencies on external services, fonts, or CDNs

Node **22.13 or newer** is required for `node:sqlite`. Homedroid’s current Alpine runtime
includes Node 24.

## Run locally

```bash
npm install
npm start
```

Open <http://localhost:8099> and create the owner password.

For development with automatic restart:

```bash
npm run dev
```

Create a throwaway demo ledger in a separate data folder:

```powershell
$env:TRACKPOCKET_DATA='C:\Users\Nataho\AppData\Local\Temp\trackpocket-demo'
npm run demo
npm start
```

The demo command refuses to touch a data folder that already has records. Never point it
at your real ledger.

## Homedroid deployment

Trackpocket is designed for the Homedroid Android home server. Homedroid has no Docker
daemon and runs deployments from Git with `$PORT` supplied by the phone.

1. The repository is at <https://github.com/Nataho/trackpocket> and is public. The app
   itself and all data stay private on the phone.
2. In Homedroid, open **Deployments → New**. If you make the repository private later,
   give Homedroid a read-only GitHub token (or an HTTPS clone URL containing it). Use:

| Setting | Value |
|---|---|
| Name | `trackpocket` |
| Repo | your GitHub repository URL |
| Branch | `main` |
| Port | `8099` (free on the current phone; change if needed) |
| Runtime | Auto / Node |
| Start command | `npm start` |
| Environment | `TRACKPOCKET_DATA=/mnt/homedroid/trackpocket` |
| Auto deploy | On, if you want Git pushes to update it |

3. Deploy, then open `http://<phone-ip>:8099` or `http://homedroid:8099` over Tailscale
   and finish the first-run setup immediately.
4. Leave the deployment private. Do not add a Cloudflare Tunnel or port-forward it.

### Why the data path matters

Homedroid builds in `/srv/trackpocket` and runs `git clean -fdx` on redeploy. A database
inside the project folder would be deleted the next time you update.

`TRACKPOCKET_DATA=/mnt/homedroid/trackpocket` points at the phone’s persistent home
folder. It survives redeploys and is reachable over Homedroid SFTP.

If `TRACKPOCKET_DATA` is not set, Trackpocket falls back to `./data` for local development.
On Homedroid that fallback is inside the deployment folder and is **not** safe.

### Access and HTTPS

Trackpocket listens on `0.0.0.0:$PORT`, so it is available on the LAN and on the Tailscale
tailnet. Tailscale encrypts traffic in transit. Plain HTTP is acceptable over a trusted
LAN or tailnet for this MVP.

If you put it behind Homedroid Caddy, Tailscale Serve, or another trusted HTTPS proxy:

```env
TRUST_PROXY=1
SECURE_COOKIES=auto
```

The app sets secure cookies when the request is HTTPS and the proxy is trusted.

### First-run warning

Before a password is created, anyone who can reach the deployment port can claim the
single owner account. Finish setup before leaving it unattended, and keep the port on
your trusted network.

## Data and backups

The data folder contains:

```text
trackpocket.db      SQLite database
trackpocket.db-wal  write-ahead log while running
uploads/            record photos (by year/month) and wallet logos (logos/)
backups/            reserved for future snapshots
tmp/                short-lived backup snapshots
```

Download a backup from **Settings → Data & backup**. The ZIP contains:

- a `VACUUM INTO` snapshot of the database
- the whole `uploads` folder
- `manifest.json` with a version, timestamp, schema version, and counts

Backups contain your password hash and private photos. Store them like cash.

### Restore

1. Stop the Trackpocket deployment in Homedroid.
2. Unzip the backup on your computer.
3. Replace `trackpocket.db` and the `uploads` folder in the data folder using SFTP or
   Homedroid Files.
4. Start the deployment again.

A backup on the same phone is not a backup. Homedroid’s Syncthing module is a good way to
copy the data folder to a computer or another phone.

## Password reset

There is no recovery email. On the server:

```bash
npm run reset-password -- "a-new-password"
```

This signs out every device. On Homedroid, run it inside Alpine with the same data path:

```bash
cd /srv/trackpocket
TRACKPOCKET_DATA=/mnt/homedroid/trackpocket node scripts/reset-password.js "a-new-password"
```

## Recount

Tap a wallet on the dashboard to open the records that touched it, then press **Recount**.

Enter the wallet’s actual balance right now. Trackpocket compares it with the tracked
balance and, if they differ, creates one record dated today:

- actual higher → income adjustment
- actual lower → expense adjustment
- same → no record

The record is titled `Recount — <wallet>`, tagged **Recount**, counts in Money in / Money
out, updates the balance chart, and cannot be edited. Delete it to undo the recount.
Photos can be attached to it like any other record.

## How loans stay consistent

Creating a loan can optionally create its cash movement:

- **They owe me** → expense from the chosen wallet when you lend.
- **I owe them** → income to the chosen wallet when you borrow.

Each payment creates the opposite cash record automatically. Loan principal is excluded
from regular income/spending totals but is included in net worth:

```text
net worth = wallet balances + money owed to me - money I owe
```

Payments cannot exceed the remaining balance. Delete payments before deleting a loan.
Deleting a loan without payments also deletes its linked disbursement record.

## Themes

All themes have exactly three colours:

1. **Main** — approximately 60% of the screen: backgrounds, cards, surfaces.
2. **Accent** — approximately 30%: navigation, income, links, highlights.
3. **Action** — approximately 10%: primary buttons and the add-record action.

The server derives readable text, borders, soft tints, and button foregrounds from those
colours. A custom theme warns when the main colour and accent/action are too close to
distinguish. Functional red is reserved for errors and destructive actions.

Presets: Emerald Ledger, Midnight Cobalt, Oxblood Brass, Forest Clay, Graphite Lime, and
Parchment Teal.

## Tests

```bash
npm test
```

The suite covers money parsing, theme contrast, the complete first-run flow, wallets,
records, transfers, photo uploads, wallet logo uploads/replacement/cleanup, loan
repayments, recount adjustments, balance-history math, CSRF rejection, theme saving,
backup ZIP generation, login/logout, and every main page render.

Browser-based visual checks were used during development and are not part of the app
runtime.

## Project layout

```text
server/
  app.js             Express app, middleware, error handling
  index.js           process entry point
  auth.js            scrypt, sessions, cookies, rate limiting
  db.js              migrations, seed data, transactions
  money.js           centavo parsing and peso formatting
  routes/
    auth.js          setup, login, logout, password change
    dashboard.js
    records.js
    wallets.js
    loans.js
    photos.js
    settings.js
  services/
    accounts.js
    balance-history.js
    categories.js
    loans.js
    photos.js
    recounts.js
    records.js
    settings.js
    wallet-logos.js
    backup.js
shared/theme.js      three-colour engine shared by server and browser
views/               EJS pages and partials
public/              CSS, app JS, chart JS, icons, manifest
scripts/
  reset-password.js
  seed-demo.js
test/                Node test runner suites
```

## MVP boundaries

Not in this version:

- multiple users or shared households
- multiple currencies or conversions
- bank syncing and CSV import
- budgets, recurring records, reminders
- charts beyond monthly totals
- loan interest or amortisation
- receipt OCR
- offline capture queue / service worker
- an in-app restore screen

The built-in SQLite database and backup ZIP are intentionally portable, so these can be
added without changing the data model’s foundation.

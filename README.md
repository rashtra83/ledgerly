# Ledgerly

Ledgerly is a local-first personal finance app for account balances, savings goals, current investment holdings, transactions, and a month-by-month budget sheet.

## Run locally

Use Node.js 20 or newer. From this project folder:

```bash
npm install
npm start
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000). The server binds to your computer only. It also takes a local lock so two app instances cannot accidentally overwrite each other's database.

Each section has a direct URL: `/accounts`, `/monthly`, `/spending`, `/goals`, `/investments`, and `/profile`. Reloading or opening one of these URLs keeps that section selected; browser Back and Forward navigate between sections.

## Screenshots

These screenshots use fictional demo data and do not show personal finance records.

<details>
<summary>Net Worth</summary>

![Net Worth page with fictional demo data](docs/screenshots/net-worth.png)
</details>

<details>
<summary>Monthly sheet</summary>

![Monthly sheet with fictional demo data](docs/screenshots/monthly-sheet.png)
</details>

<details>
<summary>Monthly spending</summary>

![Monthly spending page with fictional demo data](docs/screenshots/monthly-spending.png)
</details>

<details>
<summary>Savings goals</summary>

![Savings goals page with fictional demo data](docs/screenshots/savings-goals.png)
</details>

<details>
<summary>Investments</summary>

![Investments page with fictional demo data](docs/screenshots/investments.png)
</details>

## Net worth

Net Worth keeps one headline total: current account assets and investment holdings minus credit-card debt. Its breakdown groups balances into spending/general cash, annual reserves, investments, other assets, and card debt. Set an account's purpose to distinguish monthly spending money from an earmarked annual reserve. Current holdings (stocks, mutual funds, FDs, gold, ESPP, or other) have manually maintained values, optional investment start dates, and can be linked to an account and a savings goal. Linked holdings count toward the goal's progress as well as net worth, and each goal lists its linked holdings and current values. Keep a linked goal's saved amount exclusive of its linked investments and an Investment account's balance to uninvested cash only. The Net Worth page also summarizes savings goals and monthly activity; salary received remains on the Monthly sheet.

The monthly savings plan is separate from spending allocations. Add a target for each month, then link transfers to that target when recording them. Progress is calculated from those transfers; transfers between accounts do not count as spending or change net worth by themselves. Copying a month also copies its savings targets, but not linked contributions.

## Data and privacy

- The app uses SQLite (via the WebAssembly SQLite runtime) and saves its database to `data/ledgerly.sqlite`.
- `data/` is Git-ignored. The database and your financial records are not included when you push source code.
- The database is created on first run and remains on this computer when you stop and restart the app.
- The app has no user account, cloud sync, analytics, or bank connection. It is not encrypted; use your computer's disk encryption and account security.
- Use the eye button in the top bar or an open form dialog to visually mask currency amounts and numeric inputs. This preference is saved in the browser; it is a shoulder-surfing aid, not encryption or protection against inspecting browser data.
- Download JSON backups regularly using the export button and store them somewhere safe. The backup includes your personal finance records; protect it like a financial document.
- To use a different local database file, set `LEDGERLY_DB_PATH` before starting the server.

## Monthly sheet

The sheet tracks salary received, spending allocations, credit cards, and separate monthly savings targets. Savings targets appear below Plan allocations and Credit cards. **Add row** and **Add target** insert an editable draft directly into the section; save or cancel it there without opening a dialog. Existing rows save automatically as you edit them. Each section has a **Clear rows** action that removes only that section’s rows for the selected month after confirmation. Clearing savings targets also removes manual saved amounts and unlinks any transfers; the default template is retained. Load the saved defaults into a month or edit the defaults for future loads; loading adds only targets whose names are not already present and leaves existing amounts unchanged. The initial defaults are FD, MF, Gold, ESPP Contri, and Uber stocks Investments, using the January 2027 targets. Each monthly target has an optional “Amount saved so far” value; when entered, it is the total and replaces transfer-based progress. Leave it blank to use linked transfers instead. Use **Add my cards** to add zero-amount rows for HDFC Diners Black, HDFC Swiggy, SBI Cashback, and ICICI Sapphire; existing rows and amounts are preserved. Its remaining amount is calculated as salary received minus sheet spending rows, and can be negative when allocations exceed salary. Plan rows support negative adjustments or carryovers; credit-card amounts remain nonnegative. Salary changes save automatically. Completed rows are visibly marked. Use the month/year selector and navigation arrows to move between sheets; non-current months are stored in the URL as `?month=YYYY-MM` so reloading or bookmarking keeps the same month. When `month` is absent, the app uses the current month. Add rows manually or select any saved month to copy its labels, amounts, and savings targets; copied spending rows start unchecked, and target progress starts at zero. A salary already entered for the target month is preserved; otherwise, the source month's salary is copied. Copying is available only when the target month has no spending rows or savings targets. Personal-expense rows from earlier versions are hidden rather than deleted, and remain in backups. Sheet amounts stay separate from transaction records.

## Existing browser data

On first startup, Ledgerly checks for records saved by the earlier browser-storage version. It imports accounts, goals, older investing plans, and transactions into SQLite once, and only removes the old browser copy after the server confirms the migration. Older plans remain stored for backup compatibility but are no longer shown in the app. If import fails, the old browser copy is left untouched.

## Verification

Run the database and HTTP API regression tests:

```bash
npm test
```

## GitHub

The repository contains app code, schema migrations, tests, and setup instructions only. Create an empty GitHub repository and push the source:

```bash
git add .gitignore README.md app.js database.js index.html migrations package-lock.json package.json server.js styles.css test docs/screenshots
git status --short
git diff --cached --name-only
git commit -m "Add Ledgerly personal finance app"
git remote add origin https://github.com/YOUR-USERNAME/YOUR-REPOSITORY.git
git push -u origin main
```

Do not remove `data/` from `.gitignore` or commit a database/backup. GitHub Pages cannot host this app as-is: it needs the local Node server to access SQLite. If you later want remote hosting or multiple-device access, that requires a separately designed secure backend and authentication.

Ledgerly is a personal record-keeping tool, not financial, tax, or investment advice.

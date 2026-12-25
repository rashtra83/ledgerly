# Ledgerly

Ledgerly is a local-first personal finance app for account balances, savings goals, current investment holdings, transactions, and a month-by-month budget sheet.

## Demo data

Use **Show demo data** in the top bar to explore a fictional dataset across the app. Demo edits stay in a temporary, separate database. Select **Exit demo** to return to your own records. Starting a new demo creates a fresh sample dataset. Demo sessions expire after two hours or when the server restarts.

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

Net Worth keeps one headline total: current account assets and investment holdings minus credit-card debt. Its breakdown groups balances into spending/general cash, annual reserves, investments, other assets, and card debt. Set an account's purpose to distinguish monthly spending money from an earmarked annual reserve. Current holdings have manually maintained values and can be linked to an account and a savings goal. Choose **Savings** for money set aside in a savings or checking account. Its value is included in that account's balance and counts toward its linked goal. Exclude these entries from the account's starting balance and recorded transactions to avoid counting them twice. Other investment types count separately toward net worth. Keep a linked goal's saved amount exclusive of its linked holdings and an Investment account's balance to uninvested cash only. The Net Worth page also summarizes savings goals and monthly activity. The asset breakdown remains visible. The net worth trend chart has been removed.

The monthly savings plan is separate from spending allocations. Add a target for each month, then link transfers to that target when recording them. Progress is calculated from those transfers; transfers between accounts do not count as spending or change net worth by themselves. Copying a month also copies its savings targets, but not linked contributions.

Archiving a savings goal also archives its linked holdings. Archived holdings are excluded from net worth and account totals and remain visible under Archived holdings in Investments. Restoring the goal reactivates those holdings. Goals with linked holdings must be restored before deletion to prevent their values from reappearing in net worth unexpectedly.

## Data and privacy

- The app uses SQLite (via the WebAssembly SQLite runtime) and saves its database to `data/ledgerly.sqlite`.
- `data/` is Git-ignored. The database and your financial records are not included when you push source code.
- The database is created on first run and remains on this computer when you stop and restart the app.
- The app has no user account, cloud sync, analytics, or bank connection. It is not encrypted; use your computer's disk encryption and account security.
- Use the eye button in the top bar or an open form dialog to visually mask currency amounts and numeric inputs. This preference is saved in the browser; it is a shoulder-surfing aid, not encryption or protection against inspecting browser data.
- Download JSON backups regularly using the export button and store them somewhere safe. The backup includes your personal finance records; protect it like a financial document.
- To use a different local database file, set `LEDGERLY_DB_PATH` before starting the server.

## Monthly sheet

The Monthly sheet tracks salary, additional money, Plan allocations, and credit card amounts. Total available is salary plus additional money. Remaining money is total available minus Plan allocations and can be negative.

- Use **Add source** under Additional money for funds such as previous savings. The panel shows the total and each source. These entries do not change net worth.
- Choose **From a goal** to record spending from a goal. Give the source a purpose and date. The goal’s available balance decreases and its activity history records the spending.
- Classify Plan rows as Needs, Wants, or Savings / investments to populate the allocation chart. Remaining money is shown separately.
- Set an action on a Plan row to record a contribution to a goal or an investment when marked done. Reopening a linked row reverses its recorded contribution. Account balances are not automatically adjusted.
- Use the month selector to move between months. Copying a saved month carries over eligible rows and additional sources. Goal-funded spending is not copied, and copied Plan rows start unchecked.
- Monthly spending tracks entries such as rent and household help separately. These entries do not deduct from net worth. Use **Copy** to reuse entries from another month.

## Retirement

Edit an account and enable **Retirement account** to include its balance and linked active investments in the Retirement dashboard. Credit cards cannot be designated for retirement. The dashboard shows allocations by account and investment type without creating duplicate holdings or goals.

Use **Include retirement assets** at the top right of the Net Worth card to switch the displayed total and breakdown. The default includes retirement assets. This preference affects the view only and is saved in the browser. For mixed-purpose brokerage accounts, the flag includes all linked holdings, so use a separate account entry for the retirement portion.

The Retirement dashboard shows the corpus and designated account count, with allocation charts and an account-by-account holdings list. Manage designation from the account form.

## Emergency savings

Open **Emergency savings** and link one or more existing goals. The dashboard uses their available balances, excluding archived goals, without creating new assets. Set a target number of months and either enter monthly essential expenses or use the Needs allocations from the current month's Plan.

Coverage is available savings divided by monthly essentials. The target amount is monthly essentials multiplied by the target months. The dashboard also shows the percentage of the target reached and the amount still needed. Settings are included in JSON backups.

The coverage donut visualizes progress toward the target. A color-coded bar shows the share of positive savings balances held in each linked goal. The savings-by-type chart groups linked holdings such as fixed deposits and savings. Goal-only contributions and goal-level spending are excluded from that chart. Reaching a target leaves the goal active so it can be spent from and replenished.

## Savings goals and investments

A goal can track **Available savings balance** or **Annual funding**. Annual funding counts recorded contributions dated in the selected year, including linked Monthly sheet contributions. Spending reduces the available balance while annual funding progress stays unchanged. Opening savings and current holding values are excluded from annual funding. Existing goals default to balance tracking until edited.

Drag the handle on an active goal row to change its priority. The arrow buttons also move goals earlier or later. The order is saved locally, appears on the Net Worth overview, and is included in backups.

For a recurring spending fund, create or edit a goal with an annual target and funding year. Record contributions through the goal or linked Plan rows. Record spending through goal activity or a goal-funded Additional money source. The goal history shows contributions and spending.

Investments can be linked to an account and a goal. Types include EPF, stocks, mutual funds, fixed deposits, gold, ESPP and savings. Use the investment list filters and sorting to find holdings. Archiving a goal archives its linked holdings and excludes them from net worth. Restoring the goal reactivates them.

The Card analyzer has been removed. Previously saved statement records remain in backups for compatibility.

## Existing browser data

On first startup, Ledgerly checks for records saved by the earlier browser-storage version. It imports accounts, goals, older investing plans, and transactions into SQLite once, and only removes the old browser copy after the server confirms the migration. Older plans remain stored for backup compatibility but are no longer shown in the app. If import fails, the old browser copy is left untouched.

## Verification

Run the database and HTTP API regression tests:

```bash
npm test
```

Ledgerly is a personal record-keeping tool, not financial, tax, or investment advice.

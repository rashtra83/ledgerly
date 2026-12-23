const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { openDatabase } = require("../database");

async function withDatabase(callback) {
  const database = await openDatabase(":memory:");
  try {
    await callback(database);
  } finally {
    database.close();
  }
}

test("profile is editable and retains the configured currency", async () => {
  await withDatabase((database) => {
    assert.deepEqual(database.getProfile(), { displayName: "Rashtra", currency: "INR" });
    database.updateProfile({ displayName: "Rashtra D", currency: "USD" });
    assert.deepEqual(database.getProfile(), { displayName: "Rashtra D", currency: "USD" });
    assert.throws(() => database.updateProfile({ displayName: "", currency: "XYZ" }), /Display name/);
  });
});

test("account totals distinguish credit card debt and internal transfers", async () => {
  await withDatabase((database) => {
    const bank = database.createAccount({ name: "Bank", type: "Checking", startingBalance: 1000 });
    const card = database.createAccount({ name: "Card", type: "Credit card", startingBalance: 200 });
    database.createTransaction({ type: "expense", amount: 100, description: "Groceries", category: "Food", date: "2026-12-01", accountId: bank.id });
    database.createTransaction({ type: "income", amount: 50, description: "Refund", category: "Income", date: "2026-12-02", accountId: bank.id });
    database.createTransaction({ type: "expense", amount: 100, description: "Card purchase", category: "Shopping", date: "2026-12-03", accountId: card.id });
    database.createTransaction({ type: "transfer", amount: 50, description: "Pay card", date: "2026-12-04", accountId: bank.id, destinationAccountId: card.id });

    const state = database.getState("2026-12");
    assert.equal(state.accounts.find((account) => account.id === bank.id).currentBalance, 900);
    assert.equal(state.accounts.find((account) => account.id === card.id).currentBalance, 250);
    assert.equal(state.netWorth, 650);
    assert.throws(() => database.createTransaction({ type: "transfer", amount: 10, date: "2026-12-04", accountId: bank.id, destinationAccountId: bank.id }), /different accounts/);
  });
});

test("account purpose is editable and included in backup data", async () => {
  await withDatabase((database) => {
    const account = database.createAccount({
      name: "Union Bank", type: "Savings", purpose: "Annual reserve", startingBalance: 1200,
    });
    assert.equal(account.purpose, "Annual reserve");
    database.updateAccount(account.id, { purpose: "Monthly spending" });
    assert.equal(database.getState("2026-12").accounts[0].purpose, "Monthly spending");
    const backup = database.getBackup();
    assert.equal(backup.accounts[0].purpose, "Monthly spending");
    database.restoreBackup(backup);
    assert.equal(database.getState("2026-12").accounts[0].purpose, "Monthly spending");
    assert.throws(() => database.updateAccount(account.id, { purpose: "Unknown" }), /account purpose/);
  });
});

test("current investment holdings link to accounts, count toward net worth, and restore from backup", async () => {
  await withDatabase((database) => {
    const bank = database.createAccount({ name: "Bank", type: "Savings", startingBalance: 10000 });
    const broker = database.createAccount({ name: "Brokerage", type: "Investment", startingBalance: 500 });
    const holding = database.createHolding({
      name: "Index fund", type: "Mutual funds", accountId: broker.id, currentValue: 25000, investmentDate: "2022-05-15",
    });
    let state = database.getState("2026-12");
    assert.equal(state.holdings[0].accountName, "Brokerage");
    assert.equal(state.holdings[0].investmentDate, "2022-05-15");
    assert.equal(state.netWorth, 35500);

    database.updateHolding(holding.id, { currentValue: 30000 });
    assert.equal(database.getState("2026-12").netWorth, 40500);
    const backup = database.getBackup();
    assert.equal(backup.version, 10);
    assert.equal(backup.holdings[0].accountId, broker.id);
    assert.equal(backup.holdings[0].investmentDate, "2022-05-15");
    database.restoreBackup(backup);
    state = database.getState("2026-12");
    assert.equal(state.holdings[0].currentValue, 30000);
    assert.equal(state.holdings[0].accountName, "Brokerage");
    assert.equal(state.holdings[0].investmentDate, "2022-05-15");
    assert.equal(state.netWorth, 40500);

    database.deleteAccount(broker.id);
    assert.equal(database.getState("2026-12").holdings[0].accountId, null);
    assert.equal(database.getState("2026-12").netWorth, 40000);
    assert.throws(() => database.createHolding({
      name: "Invalid", type: "Crypto", currentValue: 1,
    }), /investment type/);
    assert.throws(() => database.createHolding({
      name: "Invalid account", type: "Stocks", accountId: "missing-account", currentValue: 1,
    }), /existing linked account/);
    assert.throws(() => database.createHolding({
      name: "Invalid date", type: "Stocks", investmentDate: "2024-02-30", currentValue: 1,
    }), /valid calendar date/);
    assert.equal(database.getState("2026-12").holdings.length, 1);
  });
});

test("investment holdings contribute to linked goal progress and unlink safely", async () => {
  await withDatabase((database) => {
    const goal = database.createGoal({ name: "Home", target: 50000, saved: 2000 });
    const first = database.createHolding({
      name: "Index fund", type: "Mutual funds", goalId: goal.id, currentValue: 12000,
    });
    const second = database.createHolding({
      name: "Fixed deposit", type: "Fixed deposit", goalId: goal.id, currentValue: 8000,
    });
    const unlinked = database.createHolding({
      name: "Emergency fund", type: "Other", currentValue: 3000,
    });

    let state = database.getState("2026-12");
    assert.equal(state.goals[0].saved, 2000);
    assert.equal(state.goals[0].investmentValue, 20000);
    assert.equal(state.holdings.find((holding) => holding.id === first.id).goalName, "Home");
    assert.equal(state.holdings.find((holding) => holding.id === unlinked.id).goalId, null);

    database.updateHolding(first.id, { goalId: null });
    state = database.getState("2026-12");
    assert.equal(state.goals[0].investmentValue, 8000);
    assert.throws(() => database.updateHolding(second.id, { goalId: "missing-goal" }), /existing linked goal/);

    const backup = database.getBackup();
    assert.equal(backup.holdings.find((holding) => holding.id === second.id).goalId, goal.id);
    database.restoreBackup(backup);
    state = database.getState("2026-12");
    assert.equal(state.goals[0].investmentValue, 8000);

    database.deleteGoal(goal.id);
    assert.equal(database.getState("2026-12").holdings.find((holding) => holding.id === second.id).goalId, null);
  });
});

test("monthly rows store one amount and completion status, and copy selected months without done flags", async () => {
  await withDatabase((database) => {
    const row = database.createBudgetItem({
      month: "2026-11", section: "plan", label: "Mom", planned: 15000, actual: 15000,
    });
    assert.equal(row.amount, 15000);
    assert.equal(row.completed, true);
    database.createBudgetItem({ month: "2026-11", section: "credit_card", label: "Card", amount: 4500, completed: false });
    database.updateMonthlySalary("2026-11", 25000);
    database.createSavingsTarget({ month: "2026-11", name: "Index fund", target: 2000 });
    const copied = database.copyMonthData("2027-01", "2026-11");
    assert.equal(copied.items.length, 2);
    assert.equal(copied.items.find((item) => item.label === "Mom").amount, 15000);
    assert.equal(copied.items.find((item) => item.label === "Mom").completed, false);
    assert.deepEqual(copied.savingsTargets.map((target) => [target.name, target.target]), [["Index fund", 2000]]);
    assert.equal(database.getState("2027-01").salaryReceived, 25000);
    assert.deepEqual(database.getState("2027-01").months, ["2027-01", "2026-11"]);
    assert.throws(() => database.copyMonthData("2027-01", "2026-11"), /already has rows or savings targets/);
    assert.throws(() => database.createBudgetItem({ month: "2026-11", section: "personal", label: "Rent", amount: 100 }), /no longer available/);
    database.updateBudgetItem(row.id, { amount: 16000, completed: false });
    assert.equal(database.getState("2026-11").budgetItems.find((item) => item.id === row.id).amount, 16000);
  });
});

test("monthly salary is validated, saved, and copied even when a month has no rows", async () => {
  await withDatabase((database) => {
    database.updateMonthlySalary("2026-12", 42000);
    assert.equal(database.getState("2026-12").salaryReceived, 42000);
    assert.deepEqual(database.getState("2026-12").months, ["2026-12"]);
    assert.equal(database.copyMonthData("2027-01", "2026-12").items.length, 0);
    assert.equal(database.getState("2027-01").salaryReceived, 42000);
    assert.throws(() => database.updateMonthlySalary("2026-12", -1), /valid amount/);
    assert.equal(database.getState("2026-12").salaryReceived, 42000);
  });
});

test("copying a month preserves the target salary while copying rows and savings targets", async () => {
  await withDatabase((database) => {
    database.createBudgetItem({ month: "2026-12", section: "plan", label: "Rent", amount: 15000, completed: true });
    database.createSavingsTarget({ month: "2026-12", name: "Index fund", target: 5000 });
    database.updateMonthlySalary("2026-12", 25000);
    database.updateMonthlySalary("2027-01", 300000);

    const copied = database.copyMonthData("2027-01", "2026-12");

    assert.equal(copied.items.length, 1);
    assert.equal(copied.items[0].completed, false);
    assert.deepEqual(copied.savingsTargets.map((target) => [target.name, target.target]), [["Index fund", 5000]]);
    assert.equal(database.getState("2027-01").salaryReceived, 300000);
    assert.throws(() => database.copyMonthData("2027-01", "2026-12"), /already has rows or savings targets/);
  });
});

test("default credit card rows are added without replacing existing monthly values", async () => {
  await withDatabase((database) => {
    const existing = database.createBudgetItem({
      month: "2027-01", section: "credit_card", label: "hdfc diners black", amount: 12500, completed: true,
    });
    assert.deepEqual(database.loadDefaultCreditCards("2027-01"), {
      month: "2027-01",
      added: 3,
      skipped: 1,
    });
    const rows = database.getState("2027-01").budgetItems.filter((item) => item.section === "credit_card");
    assert.equal(rows.length, 4);
    assert.equal(rows.find((item) => item.id === existing.id).amount, 12500);
    assert.equal(rows.find((item) => item.id === existing.id).completed, true);
    assert.deepEqual(rows.filter((item) => item.id !== existing.id).map((item) => [item.label, item.amount, item.completed]), [
      ["HDFC Swiggy", 0, false],
      ["SBI Cashback", 0, false],
      ["ICICI Sapphire", 0, false],
    ]);
    assert.deepEqual(database.loadDefaultCreditCards("2027-01"), {
      month: "2027-01",
      added: 0,
      skipped: 4,
    });
  });
});

test("clearing a monthly section removes only that month’s rows and preserves linked transactions", async () => {
  await withDatabase((database) => {
    const bank = database.createAccount({ name: "Bank", type: "Checking", startingBalance: 10000 });
    const savings = database.createAccount({ name: "Savings", type: "Savings", startingBalance: 0 });
    database.createBudgetItem({ month: "2026-12", section: "plan", label: "Rent", amount: 1500 });
    database.createBudgetItem({ month: "2026-12", section: "plan", label: "Utilities", amount: 200 });
    const card = database.createBudgetItem({
      month: "2026-12", section: "credit_card", label: "HDFC", amount: 300, completed: true,
    });
    database.createBudgetItem({ month: "2026-11", section: "plan", label: "Rent", amount: 1000 });
    const target = database.createSavingsTarget({ month: "2026-12", name: "FD", target: 5000, manualSaved: 1200 });
    database.createTransaction({
      type: "transfer", amount: 400, date: "2026-12-15",
      accountId: bank.id, destinationAccountId: savings.id, savingsTargetId: target.id,
    });
    database.updateMonthlySalary("2026-12", 20000);

    assert.deepEqual(database.clearMonthlySection("2026-12", "plan"), {
      month: "2026-12", section: "plan", removed: 2,
    });
    assert.equal(database.getState("2026-12").budgetItems.some((item) => item.section === "plan"), false);
    assert.equal(database.getState("2026-12").budgetItems.find((item) => item.id === card.id).amount, 300);
    assert.equal(database.getState("2026-11").budgetItems.some((item) => item.section === "plan"), true);
    assert.equal(database.getState("2026-12").salaryReceived, 20000);

    assert.deepEqual(database.clearMonthlySection("2026-12", "credit_card"), {
      month: "2026-12", section: "credit_card", removed: 1,
    });
    assert.deepEqual(database.clearMonthlySection("2026-12", "savings"), {
      month: "2026-12", section: "savings", removed: 1,
    });
    assert.equal(database.getState("2026-12").savingsTargets.some((item) => item.id === target.id), false);
    assert.equal(database.getState("2026-12").transactions[0].savingsTargetId, null);
    assert.deepEqual(database.clearMonthlySection("2026-12", "savings"), {
      month: "2026-12", section: "savings", removed: 0,
    });
    assert.throws(() => database.clearMonthlySection("2026-12", "income"), /valid monthly section/);
  });
});

test("monthly savings progress comes from linked transfers and survives backup restore", async () => {
  await withDatabase((database) => {
    const bank = database.createAccount({ name: "Spending", type: "Checking", startingBalance: 10000 });
    const fund = database.createAccount({ name: "Mutual fund", type: "Investment", startingBalance: 0 });
    const target = database.createSavingsTarget({ month: "2027-01", name: "MF", target: 5000 });
    assert.equal(target.contributed, 0);

    const transfer = database.createTransaction({
      type: "transfer", amount: 1200, date: "2027-01-15",
      accountId: bank.id, destinationAccountId: fund.id, savingsTargetId: target.id,
    });
    const state = database.getState("2027-01");
    assert.equal(state.savingsTargets[0].contributed, 1200);
    assert.equal(state.transactions[0].savingsTargetId, target.id);
    assert.equal(state.netWorth, 10000);
    assert.throws(() => database.createTransaction({
      type: "transfer", amount: 100, date: "2027-02-01",
      accountId: bank.id, destinationAccountId: fund.id, savingsTargetId: target.id,
    }), /transaction month/);
    assert.throws(() => database.createTransaction({
      type: "expense", amount: 100, date: "2027-01-15", accountId: bank.id, savingsTargetId: target.id,
    }), /Only transfers/);

    const backup = database.getBackup();
    assert.equal(backup.version, 10);
    assert.equal(backup.savingsTargetDefaults.length, 5);
    database.restoreBackup(backup);
    const restored = database.getState("2027-01");
    assert.equal(restored.savingsTargets[0].contributed, 1200);
    assert.equal(restored.transactions.find((item) => item.id === transfer.id).savingsTargetId, target.id);
  });
});

test("savings target defaults are editable, backed up, and loaded without overwriting existing targets", async () => {
  await withDatabase((database) => {
    const defaults = database.getSavingsTargetDefaults();
    assert.deepEqual(defaults, [
      { name: "FD", target: 100000 },
      { name: "MF", target: 50000 },
      { name: "Gold", target: 50000 },
      { name: "ESPP Contri", target: 45000 },
      { name: "Uber stocks Investments", target: 60000 },
    ]);

    const existing = database.createSavingsTarget({ month: "2027-01", name: "fd", target: 120000 });
    assert.deepEqual(database.loadSavingsTargetDefaults("2027-01"), {
      month: "2027-01",
      added: 4,
      skipped: 1,
    });
    const targets = database.getState("2027-01").savingsTargets.filter((target) => target.month === "2027-01");
    assert.equal(targets.length, 5);
    assert.equal(targets.find((target) => target.id === existing.id).target, 120000);
    assert.deepEqual(database.loadSavingsTargetDefaults("2027-01"), {
      month: "2027-01",
      added: 0,
      skipped: 5,
    });

    database.updateSavingsTargetDefaults({ items: [{ name: "Emergency fund", target: 25000 }] });
    const backup = database.getBackup();
    assert.deepEqual(backup.savingsTargetDefaults, [{ name: "Emergency fund", target: 25000 }]);
    database.updateSavingsTargetDefaults({ items: [{ name: "Other", target: 1 }] });
    database.restoreBackup(backup);
    assert.deepEqual(database.getSavingsTargetDefaults(), [{ name: "Emergency fund", target: 25000 }]);
    assert.equal(database.getState("2027-01").savingsTargets.find((target) => target.id === existing.id).target, 120000);
    assert.throws(() => database.updateSavingsTargetDefaults({
      items: [{ name: "Same", target: 1 }, { name: "same", target: 2 }],
    }), /must be unique/);
  });
});

test("manual savings progress replaces transfer progress and survives backup restore", async () => {
  await withDatabase((database) => {
    const bank = database.createAccount({ name: "Bank", type: "Checking", startingBalance: 10000 });
    const fund = database.createAccount({ name: "Fund", type: "Investment", startingBalance: 0 });
    const target = database.createSavingsTarget({ month: "2027-01", name: "MF", target: 5000 });
    database.createTransaction({
      type: "transfer", amount: 1200, date: "2027-01-15",
      accountId: bank.id, destinationAccountId: fund.id, savingsTargetId: target.id,
    });
    assert.equal(database.getState("2027-01").savingsTargets[0].contributed, 1200);

    database.updateSavingsTarget(target.id, { manualSaved: 900 });
    let updated = database.getState("2027-01").savingsTargets[0];
    assert.equal(updated.manualSaved, 900);
    assert.equal(updated.contributed, 900);

    const backup = database.getBackup();
    assert.equal(backup.months[0].savingsTargets[0].manualSaved, 900);
    database.updateSavingsTarget(target.id, { manualSaved: null });
    assert.equal(database.getState("2027-01").savingsTargets[0].contributed, 1200);
    database.restoreBackup(backup);
    assert.equal(database.getState("2027-01").savingsTargets[0].contributed, 900);

    const copied = database.copyMonthData("2027-02", "2027-01");
    assert.equal(copied.savingsTargets[0].manualSaved, null);
    assert.equal(copied.savingsTargets[0].contributed, 0);
  });
});

test("negative amounts are supported for Plan rows and rejected for credit-card rows", async () => {
  await withDatabase((database) => {
    const adjustment = database.createBudgetItem({
      month: "2026-10", section: "plan", label: "Last Month Left", amount: -69668,
    });
    assert.equal(adjustment.amount, -69668);
    database.updateBudgetItem(adjustment.id, { amount: -24639 });
    assert.equal(database.getState("2026-10").budgetItems[0].amount, -24639);
    assert.deepEqual(database.updateBudgetItems({ items: [
      { id: adjustment.id, label: "Splitwise", amount: -100, completed: false },
    ] }), { updated: 1 });
    assert.equal(database.getBackup().months[0].items[0].amount, -100);
    assert.throws(() => database.createBudgetItem({
      month: "2026-10", section: "credit_card", label: "Invalid card row", amount: -1,
    }), /valid amount/);
    assert.throws(() => database.restoreBackup({
      months: [{ month: "2026-10", items: [{ section: "credit_card", label: "Invalid card row", amount: -1 }] }],
    }), /valid amount/);
    assert.equal(database.getState("2026-10").budgetItems[0].amount, -100);
  });
});

test("monthly sheet edits are saved together as one operation", async () => {
  await withDatabase((database) => {
    const first = database.createBudgetItem({ month: "2026-12", section: "plan", label: "Mom", amount: 100, completed: false });
    const second = database.createBudgetItem({ month: "2026-12", section: "credit_card", label: "Card", amount: 300, completed: false });
    assert.deepEqual(database.updateBudgetItems({ items: [
      { id: first.id, label: "Mom", amount: 200, completed: true },
      { id: second.id, label: "Travel card", amount: 400, completed: false },
    ] }), { updated: 2 });
    const state = database.getState("2026-12");
    assert.equal(state.budgetItems.find((item) => item.id === first.id).completed, true);
    assert.equal(state.budgetItems.find((item) => item.id === second.id).amount, 400);
    assert.throws(() => database.updateBudgetItems({ items: [{ id: second.id, label: "Invalid", amount: -1, completed: false }] }), /valid amount/);
    assert.equal(database.getState("2026-12").budgetItems.find((item) => item.id === first.id).label, "Mom");
  });
});

test("version 1 monthly rows migrate without losing history or personal data", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "ledgerly-upgrade-test-"));
  const databasePath = path.join(directory, "ledgerly.sqlite");
  let database;
  let legacyDatabase;
  try {
    const initSqlJs = require("sql.js");
    const SQL = await initSqlJs({ locateFile: () => require.resolve("sql.js/dist/sql-wasm.wasm") });
    legacyDatabase = new SQL.Database();
    legacyDatabase.run(fs.readFileSync(path.join(__dirname, "../migrations/001_initial.sql"), "utf8"));
    legacyDatabase.run("INSERT INTO budget_months (month, created_at) VALUES ('2026-11', CURRENT_TIMESTAMP)");
    legacyDatabase.run(
      "INSERT INTO budget_items (id, month, section, label, planned_minor, actual_minor, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ["personal-rent", "2026-11", "personal", "Rent", 1800000, 1750000, 0],
    );
    legacyDatabase.run(
      "INSERT INTO budget_items (id, month, section, label, planned_minor, actual_minor, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ["done-row", "2026-11", "plan", "Mom", 1500000, 1500000, 1],
    );
    legacyDatabase.run("INSERT INTO schema_migrations (version, applied_at) VALUES (1, CURRENT_TIMESTAMP)");
    legacyDatabase.run("PRAGMA user_version = 1");
    fs.writeFileSync(databasePath, Buffer.from(legacyDatabase.export()));
    legacyDatabase.close();
    legacyDatabase = null;

    database = await openDatabase(databasePath);
    const state = database.getState("2026-11");
    assert.equal(state.budgetItems.find((item) => item.id === "done-row").amount, 15000);
    assert.equal(state.budgetItems.find((item) => item.id === "done-row").completed, true);
    assert.equal(state.budgetItems.find((item) => item.id === "personal-rent").amount, 17500);
    assert.equal(state.budgetItems.find((item) => item.id === "personal-rent").completed, false);
    assert.equal(state.salaryReceived, 0);
    const historicalBackupRow = database.getBackup().months[0].items.find((item) => item.id === "personal-rent");
    assert.equal(historicalBackupRow.label, "Rent");
    assert.equal(historicalBackupRow.planned, 18000);
    assert.equal(historicalBackupRow.actual, 17500);
    database.close();
    database = await openDatabase(databasePath);
    assert.equal(database.getState("2026-11").budgetItems.length, 2);
  } finally {
    database?.close();
    legacyDatabase?.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("browser records migrate once and survive a database reopen", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "ledgerly-db-test-"));
  const databasePath = path.join(directory, "ledgerly.sqlite");
  let database;
  try {
    database = await openDatabase(databasePath);
    const legacy = {
      accounts: [{ id: "legacy-bank", name: "Old account", type: "Checking", institution: "", startingBalance: 321 }],
      goals: [{ id: "legacy-goal", name: "Trip", target: 1000, saved: 125 }],
      investments: [],
      transactions: [{ id: "legacy-expense", type: "expense", amount: 21, description: "Coffee", category: "Food", date: "2026-12-01", accountId: "legacy-bank" }],
    };
    assert.deepEqual(database.migrateLegacy(legacy), { migrated: true, alreadyDone: false });
    assert.deepEqual(database.migrateLegacy({ accounts: [], goals: [], investments: [], transactions: [] }), { migrated: false, alreadyDone: true });
    database.close();
    database = await openDatabase(databasePath);
    const state = database.getState("2026-12");
    assert.equal(state.accounts[0].currentBalance, 300);
    assert.equal(state.goals[0].saved, 125);
    assert.equal(state.transactions.length, 1);
    assert.equal(database.migrationComplete(), true);
  } finally {
    database?.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("backup restore replaces data atomically and round-trips monthly sheets", async () => {
  await withDatabase((database) => {
    database.createAccount({ name: "Before", type: "Savings", startingBalance: 10 });
    const backup = {
      profile: { displayName: "Rashtra", currency: "INR" },
      accounts: [{ id: "saved-bank", name: "Restored", type: "Checking", institution: "Local", startingBalance: 250 }],
      goals: [],
      investments: [],
      transactions: [],
      months: [{ month: "2026-12", salaryReceived: 45000, items: [{ id: "saved-row", section: "plan", label: "Savings", planned: 50, actual: 25 }] }],
    };
    database.restoreBackup(backup);
    const state = database.getState("2026-12");
    assert.equal(state.accounts.length, 1);
    assert.equal(state.accounts[0].name, "Restored");
    assert.equal(state.budgetItems[0].amount, 25);
    assert.equal(state.budgetItems[0].completed, false);
    assert.equal(state.salaryReceived, 45000);
    assert.equal(database.getBackup().months[0].salaryReceived, 45000);
    assert.equal(database.getBackup().months[0].items[0].amount, 25);
    assert.throws(() => database.restoreBackup({ accounts: [{ name: "", type: "Checking", startingBalance: 0 }] }), /Account name/);
    assert.equal(database.getState("2026-12").accounts[0].name, "Restored");
    database.restoreBackup({ months: [{ month: "2026-11", items: [] }] });
    assert.equal(database.getState("2026-11").salaryReceived, 0);
  });
});

test("legacy migration never overwrites records already in SQLite", async () => {
  await withDatabase((database) => {
    database.createAccount({ name: "Current", type: "Savings", startingBalance: 75 });
    const result = database.migrateLegacy({
      accounts: [{ name: "Legacy", type: "Checking", startingBalance: 10 }],
      goals: [],
      investments: [],
      transactions: [],
    });
    assert.deepEqual(result, { migrated: false, alreadyDone: false });
    assert.deepEqual(database.getState("2026-12").accounts.map((account) => account.name), ["Current"]);
  });
});

test("accounts used by transactions cannot be deleted", async () => {
  await withDatabase((database) => {
    const account = database.createAccount({ name: "Bank", type: "Checking", startingBalance: 10 });
    database.createTransaction({ type: "expense", amount: 1, date: "2026-12-01", accountId: account.id });
    assert.throws(() => database.deleteAccount(account.id), /has transactions/);
    database.deleteTransaction(database.getState("2026-12").transactions[0].id);
    database.deleteAccount(account.id);
    assert.equal(database.getState("2026-12").accounts.length, 0);
  });
});

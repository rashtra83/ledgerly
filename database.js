const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { normalizeMerchantKey } = require("./credit-card-analyzer");

const ACCOUNT_TYPES = new Set(["Checking", "Savings", "Cash", "Credit card", "Investment", "Other"]);
const CURRENCIES = new Set(["INR", "USD", "EUR", "GBP", "CAD", "AUD", "JPY"]);
const SECTIONS = new Set(["plan", "personal", "credit_card"]);
const ALLOCATION_TYPES = new Set(["needs", "wants", "savings"]);
const HOLDING_TYPES = new Set(["Stocks", "Mutual funds", "Fixed deposit", "Gold", "ESPP", "EPF", "Other", "Savings"]);
const CARD_CATEGORIES = new Set(["Food & dining", "Transport", "Bills & utilities", "Shopping", "Health", "Entertainment", "Home", "Travel", "Other"]);
const DEFAULT_CREDIT_CARDS = ["HDFC Diners Black", "HDFC Swiggy", "SBI Cashback", "ICICI Sapphire"];

function fail(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  throw error;
}

function object(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(`${label} must be an object.`);
  return value;
}

function text(value, label, maxLength = 100) {
  if (typeof value !== "string") fail(`${label} must be text.`);
  const result = value.trim();
  if (!result || result.length > maxLength) fail(`${label} must be between 1 and ${maxLength} characters.`);
  return result;
}

function optionalText(value, label, maxLength = 160) {
  if (value == null || value === "") return "";
  if (typeof value !== "string" || value.trim().length > maxLength) fail(`${label} must be at most ${maxLength} characters.`);
  return value.trim();
}

function minorUnits(value, label, { positive = false, allowNegative = false } = {}) {
  if (typeof value === "string" && value.trim() === "") fail(`${label} is required.`);
  const amount = Number(value);
  if (!Number.isFinite(amount) || (!allowNegative && amount < 0) || (positive && amount <= 0) || Math.abs(amount) > 1_000_000_000_000) {
    fail(`${label} must be a valid ${positive ? "positive " : ""}amount.`);
  }
  const minor = Math.round(amount * 100);
  if (!Number.isSafeInteger(minor)) fail(`${label} is too large.`);
  return minor;
}

function date(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail("Date must use YYYY-MM-DD.");
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) fail("Date is not a valid calendar date.");
  return value;
}

function optionalDate(value) {
  if (value == null || value === "") return null;
  return date(value);
}

function month(value) {
  if (typeof value !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) fail("Month must use YYYY-MM.");
  return value;
}

function id(value) {
  if (typeof value !== "string" || !/^[\w-]{1,128}$/.test(value)) fail("Record ID is invalid.");
  return value;
}

function valueToAmount(value) {
  return Number(value || 0) / 100;
}

function mapAccount(row, balance, savingsMinor = 0) {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    institution: row.institution,
    purpose: row.purpose || "General savings",
    isRetirementAccount: Boolean(row.is_retirement_account),
    startingBalance: valueToAmount(row.opening_balance_minor),
    savingsSetAside: valueToAmount(savingsMinor),
    currentBalance: valueToAmount(balance + savingsMinor),
  };
}

function mapTransaction(row) {
  return {
    id: row.id,
    type: row.type,
    amount: valueToAmount(row.amount_minor),
    description: row.description,
    category: row.category,
    date: row.transaction_date,
    accountId: row.account_id,
    destinationAccountId: row.destination_account_id,
    savingsTargetId: row.savings_target_id || null,
  };
}

function mapSavingsTarget(row) {
  return {
    id: row.id,
    month: row.month,
    name: row.name,
    target: valueToAmount(row.target_minor),
    manualSaved: row.manual_saved_minor == null ? null : valueToAmount(row.manual_saved_minor),
    contributed: valueToAmount(row.contributed_minor),
    sortOrder: row.sort_order,
  };
}

function mapHolding(row) {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    accountId: row.account_id,
    accountName: row.account_name || "",
    goalId: row.goal_id || null,
    goalName: row.goal_name || "",
    archivedAt: row.goal_archived_at || null,
    investmentDate: row.investment_date || "",
    createdAt: row.created_at || "",
    currentValue: valueToAmount(row.current_value_minor),
  };
}

function mapBudgetItem(row) {
  return {
    id: row.id,
    month: row.month,
    section: row.section,
    label: row.label,
    amount: valueToAmount(row.amount_minor),
    completed: Boolean(row.completed),
    allocationType: row.allocation_type || null,
    link: row.link_config ? JSON.parse(row.link_config) : null,
  };
}

function mapMonthlySpending(row) {
  return { id: row.id, month: row.month, name: row.name, category: row.category, amount: valueToAmount(row.amount_minor) };
}

function mapCardStatementTransaction(row) {
  return {
    id: row.id,
    date: row.transaction_date,
    description: row.description,
    merchantName: row.merchant_name,
    amount: valueToAmount(row.amount_minor),
    category: row.category,
    confirmed: Boolean(row.confirmed),
  };
}

function mapCardStatement(row, transactions) {
  const purchases = transactions.filter((transaction) => transaction.amount > 0);
  const refunds = transactions.filter((transaction) => transaction.amount < 0);
  return {
    id: row.id,
    issuer: row.issuer,
    cardLabel: row.card_label,
    source: row.import_source,
    activityStart: row.activity_start,
    activityEnd: row.activity_end,
    fingerprint: row.fingerprint,
    importedAt: row.created_at,
    transactionCount: transactions.length,
    purchases: purchases.reduce((sum, transaction) => sum + transaction.amount, 0),
    refunds: Math.abs(refunds.reduce((sum, transaction) => sum + transaction.amount, 0)),
    netSpend: transactions.reduce((sum, transaction) => sum + transaction.amount, 0),
    transactions,
  };
}

class FinanceDatabase {
  constructor(SQL, databasePath) {
    this.SQL = SQL;
    this.databasePath = databasePath;
    if (databasePath !== ":memory:") {
      fs.mkdirSync(path.dirname(databasePath), { recursive: true, mode: 0o700 });
    }
    const bytes = databasePath !== ":memory:" && fs.existsSync(databasePath)
      ? fs.readFileSync(databasePath)
      : undefined;
    this.db = bytes ? new SQL.Database(bytes) : new SQL.Database();
    this.db.run("PRAGMA foreign_keys = ON");
    let version = this.db.exec("PRAGMA user_version")[0]?.values[0]?.[0] || 0;
    const migrations = [
      { version: 1, file: "001_initial.sql" },
      { version: 2, file: "002_monthly_checklist.sql" },
      { version: 3, file: "003_monthly_salary.sql" },
      { version: 4, file: "004_signed_plan_amounts.sql" },
      { version: 5, file: "005_monthly_savings_targets.sql" },
      { version: 6, file: "006_account_purposes.sql" },
      { version: 7, file: "007_investment_holdings.sql" },
      { version: 8, file: "008_holding_goal_links.sql" },
      { version: 9, file: "009_holding_investment_date.sql" },
      { version: 10, file: "010_savings_target_defaults.sql" },
      { version: 11, file: "011_manual_savings_target_progress.sql" },
      { version: 12, file: "012_credit_card_analyzer.sql" },
      { version: 13, file: "013_card_screenshot_imports.sql" },
      { version: 14, file: "014_savings_holdings.sql" },
      { version: 15, file: "015_archive_goals.sql" },
      { version: 16, file: "016_net_worth_snapshots.sql" },
      { version: 17, file: "017_allocation_categories.sql" },
      { version: 18, file: "018_monthly_spending.sql" },
      { version: 19, file: "019_linked_plan_actions.sql" },
      { version: 20, file: "020_plan_goal_progress.sql" },
      { version: 21, file: "021_monthly_extra_money.sql" },
      { version: 22, file: "022_goal_activity.sql" },
      { version: 23, file: "023_goal_funded_monthly_money.sql" },
      { version: 24, file: "024_goal_tracking_mode.sql" },
      { version: 25, file: "025_goal_sort_order.sql" },
      { version: 26, file: "026_epf_holdings.sql" },
      { version: 27, file: "027_retirement_accounts.sql" },
    ];
    for (const migration of migrations) {
      if (version >= migration.version) continue;
      const source = fs.readFileSync(path.join(__dirname, "migrations", migration.file), "utf8");
      this.db.run("BEGIN");
      try {
        this.db.run(source);
        this.db.run("INSERT INTO schema_migrations (version, applied_at) VALUES (?, CURRENT_TIMESTAMP)", [migration.version]);
        this.db.run(`PRAGMA user_version = ${migration.version}`);
        this.db.run("COMMIT");
        this.persist();
        version = migration.version;
      } catch (error) {
        try { this.db.run("ROLLBACK"); } catch {}
        throw error;
      }
    }
    this.mutate(() => {});
  }

  close() {
    this.db.close();
  }

  exportDatabase() {
    try {
      return this.db.export();
    } finally {
      // sql.js reopens the connection after exporting and resets its pragmas.
      this.db.run("PRAGMA foreign_keys = ON");
    }
  }

  persist() {
    if (this.databasePath === ":memory:") return;
    const temporaryPath = `${this.databasePath}.tmp`;
    const bytes = Buffer.from(this.exportDatabase());
    try {
      fs.writeFileSync(temporaryPath, bytes, { mode: 0o600 });
      fs.chmodSync(temporaryPath, 0o600);
      const file = fs.openSync(temporaryPath, "r");
      try { fs.fsyncSync(file); } finally { fs.closeSync(file); }
      fs.renameSync(temporaryPath, this.databasePath);
    } catch (error) {
      try { fs.rmSync(temporaryPath, { force: true }); } catch {}
      throw error;
    }
  }

  readRows(sql, parameters = []) {
    const statement = this.db.prepare(sql);
    try {
      statement.bind(parameters);
      const rows = [];
      while (statement.step()) rows.push(statement.getAsObject());
      return rows;
    } finally {
      statement.free();
    }
  }

  readOne(sql, parameters = []) {
    return this.readRows(sql, parameters)[0] || null;
  }

  run(sql, parameters = []) {
    const statement = this.db.prepare(sql);
    try {
      statement.bind(parameters);
      statement.step();
    } finally {
      statement.free();
    }
  }

  mutate(work) {
    const snapshot = this.exportDatabase();
    this.db.run("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.recordNetWorthSnapshot();
      this.db.run("COMMIT");
      this.persist();
      return result;
    } catch (error) {
      try { this.db.run("ROLLBACK"); } catch {}
      this.db.close();
      this.db = new this.SQL.Database(snapshot);
      this.db.run("PRAGMA foreign_keys = ON");
      throw error;
    }
  }

  recordNetWorthSnapshot() {
    const today = new Date();
    const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const accounts = this.accountBalances();
    const accountTotal = accounts.reduce((sum, account) => {
      const amount = Math.round(account.currentBalance * 100);
      return sum + (account.type === "Credit card" ? -amount : amount);
    }, 0);
    const holdingsTotal = Number(this.readOne(
      `SELECT COALESCE(SUM(holding.current_value_minor), 0) AS total
       FROM investment_holdings holding LEFT JOIN goals ON goals.id = holding.goal_id
       WHERE holding.type <> 'Savings' AND goals.archived_at IS NULL`,
    ).total);
    this.run("INSERT OR REPLACE INTO net_worth_snapshots (snapshot_date, net_worth_minor) VALUES (?, ?)",
      [day, accountTotal + holdingsTotal]);
  }

  netWorthHistory() {
    return this.readRows("SELECT snapshot_date, net_worth_minor FROM net_worth_snapshots ORDER BY snapshot_date")
      .map((row) => ({ date: row.snapshot_date, netWorth: valueToAmount(row.net_worth_minor) }));
  }

  getProfile() {
    const row = this.readOne("SELECT display_name, currency FROM profile WHERE id = 1");
    return { displayName: row.display_name, currency: row.currency };
  }

  updateProfile(input) {
    object(input, "Profile");
    const displayName = text(input.displayName, "Display name", 80);
    const currency = text(input.currency, "Currency", 3).toUpperCase();
    if (!CURRENCIES.has(currency)) fail("Choose a supported currency.");
    this.mutate(() => this.run(
      "UPDATE profile SET display_name = ?, currency = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1",
      [displayName, currency],
    ));
    return this.getProfile();
  }

  _normalizeEmergencySavings(input) {
    object(input, "Emergency savings settings");
    const goalIds = input.goalIds ?? [];
    if (!Array.isArray(goalIds) || goalIds.length > 100 || new Set(goalIds).size !== goalIds.length) {
      fail("Choose a valid list of emergency goals.");
    }
    for (const goalId of goalIds) {
      if (!this.readOne("SELECT id FROM goals WHERE id = ?", [id(goalId)])) fail("An emergency goal was not found.");
    }
    const expenseSource = input.expenseSource ?? "manual";
    if (!["manual", "plan_needs"].includes(expenseSource)) fail("Choose a valid expense source.");
    const monthlyExpenses = valueToAmount(minorUnits(input.monthlyExpenses ?? 0, "Monthly expenses"));
    const targetMonths = Number(input.targetMonths ?? 6);
    if (!Number.isInteger(targetMonths) || targetMonths < 1 || targetMonths > 36) fail("Coverage target must be between 1 and 36 months.");
    return { goalIds, expenseSource, monthlyExpenses, targetMonths };
  }

  getEmergencySavings() {
    const row = this.readOne("SELECT value FROM app_meta WHERE key = 'emergency_savings'");
    if (!row) return { goalIds: [], expenseSource: "manual", monthlyExpenses: 0, targetMonths: 6 };
    const settings = JSON.parse(row.value);
    const existing = new Set(this.readRows("SELECT id FROM goals").map((goal) => goal.id));
    return { ...settings, goalIds: settings.goalIds.filter((goalId) => existing.has(goalId)) };
  }

  _storeEmergencySavings(input) {
    const settings = this._normalizeEmergencySavings(input);
    this.run("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('emergency_savings', ?)", [JSON.stringify(settings)]);
    return settings;
  }

  updateEmergencySavings(input) {
    return this.mutate(() => this._storeEmergencySavings(input));
  }

  _normalizeSavingsTargetDefaults(items) {
    if (!Array.isArray(items)) fail("Default savings targets must be a list.");
    if (items.length > 100) fail("There can be at most 100 default savings targets.");
    const names = new Set();
    return items.map((item, index) => {
      object(item, `Default savings target ${index + 1}`);
      const name = text(item.name, "Default savings target name", 100);
      const key = name.toLowerCase();
      if (names.has(key)) fail("Default savings target names must be unique.");
      names.add(key);
      return {
        name,
        targetMinor: minorUnits(item.target, "Default savings target amount", { positive: true }),
      };
    });
  }

  _storeSavingsTargetDefaults(items) {
    this.run(
      "INSERT OR REPLACE INTO app_meta (key, value) VALUES ('monthly_savings_target_defaults', ?)",
      [JSON.stringify(items)],
    );
  }

  getSavingsTargetDefaults() {
    const row = this.readOne("SELECT value FROM app_meta WHERE key = 'monthly_savings_target_defaults'");
    if (!row) fail("Default savings targets are not configured.", 500);
    const items = JSON.parse(row.value);
    if (!Array.isArray(items)) fail("Stored default savings targets are invalid.", 500);
    return items.map((item, index) => {
      object(item, `Stored default savings target ${index + 1}`);
      const name = text(item.name, "Stored default savings target name", 100);
      if (!Number.isSafeInteger(item.targetMinor) || item.targetMinor <= 0) {
        fail("Stored default savings target amount is invalid.", 500);
      }
      return { name, target: valueToAmount(item.targetMinor) };
    });
  }

  updateSavingsTargetDefaults(input) {
    object(input, "Default savings targets");
    const items = this._normalizeSavingsTargetDefaults(input.items);
    this.mutate(() => this._storeSavingsTargetDefaults(items));
    return this.getSavingsTargetDefaults();
  }

  loadSavingsTargetDefaults(targetMonth) {
    const validMonth = month(targetMonth);
    const existing = new Set(this.readRows(
      "SELECT name FROM monthly_savings_targets WHERE month = ?",
      [validMonth],
    ).map((target) => target.name.trim().toLowerCase()));
    const additions = this.getSavingsTargetDefaults().filter((target) => {
      const key = target.name.trim().toLowerCase();
      if (existing.has(key)) return false;
      existing.add(key);
      return true;
    });
    if (additions.length) {
      this.mutate(() => {
        for (const target of additions) this._insertSavingsTarget(target, randomUUID(), validMonth);
      });
    }
    return { month: validMonth, added: additions.length, skipped: this.getSavingsTargetDefaults().length - additions.length };
  }

  loadDefaultCreditCards(targetMonth) {
    const validMonth = month(targetMonth);
    const existing = new Set(this.readRows(
      "SELECT label FROM budget_items WHERE month = ? AND section = 'credit_card'",
      [validMonth],
    ).map((item) => item.label.trim().toLowerCase()));
    const additions = DEFAULT_CREDIT_CARDS.filter((name) => {
      const key = name.toLowerCase();
      if (existing.has(key)) return false;
      existing.add(key);
      return true;
    });
    if (additions.length) {
      this.mutate(() => {
        let nextOrder = Number(this.readOne(
          "SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM budget_items WHERE month = ? AND section = 'credit_card'",
          [validMonth],
        ).next_order);
        for (const label of additions) {
          this._insertBudgetItem({
            section: "credit_card",
            label,
            amount: 0,
            completed: false,
            sortOrder: nextOrder++,
          }, randomUUID(), validMonth);
        }
      });
    }
    return { month: validMonth, added: additions.length, skipped: DEFAULT_CREDIT_CARDS.length - additions.length };
  }

  clearMonthlySection(targetMonth, section) {
    const validMonth = month(targetMonth);
    if (!["plan", "credit_card", "savings"].includes(section)) fail("Choose a valid monthly section.");
    let removed = 0;
    this.mutate(() => {
      if (section === "savings") {
        removed = Number(this.readOne(
          "SELECT COUNT(*) AS count FROM monthly_savings_targets WHERE month = ?",
          [validMonth],
        ).count);
        this.run("DELETE FROM monthly_savings_targets WHERE month = ?", [validMonth]);
      } else {
        removed = Number(this.readOne(
          "SELECT COUNT(*) AS count FROM budget_items WHERE month = ? AND section = ?",
          [validMonth, section],
        ).count);
        this.run("UPDATE plan_completions SET budget_item_id = NULL WHERE budget_item_id IN (SELECT id FROM budget_items WHERE month = ? AND section = ?)", [validMonth, section]);
        this.run("DELETE FROM budget_items WHERE month = ? AND section = ?", [validMonth, section]);
      }
    });
    return { month: validMonth, section, removed };
  }

  _insertAccount(input, recordId = randomUUID()) {
    object(input, "Account");
    const name = text(input.name, "Account name");
    const type = text(input.type, "Account type", 30);
    if (!ACCOUNT_TYPES.has(type)) fail("Choose a valid account type.");
    const retirement = this._retirementFlag(input.isRetirementAccount, type);
    const institution = optionalText(input.institution, "Institution");
    const purpose = text(input.purpose ?? "General savings", "Account purpose", 30);
    if (!["General savings", "Monthly spending", "Annual reserve"].includes(purpose)) fail("Choose a valid account purpose.");
    const startingBalance = minorUnits(input.startingBalance ?? 0, "Starting balance");
    this.run(
      "INSERT INTO accounts (id, name, type, institution, purpose, opening_balance_minor, is_retirement_account, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)",
      [recordId, name, type, institution, purpose, startingBalance, retirement],
    );
    return recordId;
  }

  _retirementFlag(value, type) {
    if (value !== undefined && typeof value !== "boolean") fail("Retirement account must be true or false.");
    if (value && type === "Credit card") fail("Credit cards cannot be retirement accounts.");
    return value ? 1 : 0;
  }

  createAccount(input) {
    let recordId;
    this.mutate(() => { recordId = this._insertAccount(input); });
    return this.getState(new Date().toISOString().slice(0, 7)).accounts.find((account) => account.id === recordId);
  }

  updateAccount(recordId, input) {
    object(input, "Account");
    const existing = this.readOne("SELECT * FROM accounts WHERE id = ?", [id(recordId)]);
    if (!existing) fail("Account not found.", 404);
    const name = text(input.name ?? existing.name, "Account name");
    const type = text(input.type ?? existing.type, "Account type", 30);
    if (!ACCOUNT_TYPES.has(type)) fail("Choose a valid account type.");
    const retirement = this._retirementFlag(input.isRetirementAccount ?? Boolean(existing.is_retirement_account), type);
    if (!["Savings", "Checking"].includes(type) && this.readOne(
      "SELECT id FROM investment_holdings WHERE account_id = ? AND type = 'Savings' LIMIT 1", [recordId],
    )) fail("Move or remove linked savings before changing this account type.");
    const institution = optionalText(input.institution ?? existing.institution, "Institution");
    const purpose = text(input.purpose ?? existing.purpose ?? "General savings", "Account purpose", 30);
    if (!["General savings", "Monthly spending", "Annual reserve"].includes(purpose)) fail("Choose a valid account purpose.");
    const startingBalance = minorUnits(input.startingBalance ?? valueToAmount(existing.opening_balance_minor), "Starting balance");
    this.mutate(() => this.run(
      "UPDATE accounts SET name = ?, type = ?, institution = ?, purpose = ?, opening_balance_minor = ?, is_retirement_account = ? WHERE id = ?",
      [name, type, institution, purpose, startingBalance, retirement, recordId],
    ));
    return this.accountBalances().find((account) => account.id === recordId);
  }

  deleteAccount(recordId) {
    this.mutate(() => {
      const found = this.readOne("SELECT id FROM accounts WHERE id = ?", [id(recordId)]);
      if (!found) fail("Account not found.", 404);
      const usage = this.readOne("SELECT id FROM transactions WHERE account_id = ? OR destination_account_id = ? LIMIT 1", [recordId, recordId]);
      if (usage) fail("This account has transactions. Remove or reassign them before deleting the account.", 409);
      if (this.readOne("SELECT id FROM plan_completions WHERE source_account_id = ? LIMIT 1", [recordId])) {
        fail("This account is used by a recorded Plan action.", 409);
      }
      if (this.readOne("SELECT id FROM investment_holdings WHERE account_id = ? AND type = 'Savings' LIMIT 1", [recordId])) {
        fail("Move or remove linked savings before deleting this account.", 409);
      }
      this.run("DELETE FROM accounts WHERE id = ?", [recordId]);
    });
  }

  _goalTracking(input, existing = null) {
    const mode = input.trackingMode ?? existing?.tracking_mode ?? "balance";
    if (!["balance", "annual_funding"].includes(mode)) fail("Choose a valid goal tracking mode.");
    if (mode === "balance") return { mode, year: null };
    const year = Number(input.fundingYear ?? existing?.funding_year ?? new Date().getFullYear());
    if (!Number.isInteger(year) || year < 1900 || year > 9999) fail("Choose a valid funding year.");
    return { mode, year };
  }

  _insertGoal(input, recordId = randomUUID()) {
    object(input, "Goal");
    const archivedAt = input.archivedAt == null ? null : text(input.archivedAt, "Archive date", 40);
    if (archivedAt && Number.isNaN(Date.parse(archivedAt))) fail("Archive date is invalid.");
    const tracking = this._goalTracking(input);
    const nextOrder = this.readOne("SELECT COALESCE(MAX(sort_order), -1) + 1 AS value FROM goals").value;
    const sortOrder = input.sortOrder == null ? nextOrder : Number(input.sortOrder);
    if (!Number.isSafeInteger(sortOrder) || sortOrder < 0) fail("Goal order is invalid.");
    this.run(
      "INSERT INTO goals (id, name, target_minor, saved_minor, archived_at, tracking_mode, funding_year, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)",
      [recordId, text(input.name, "Goal name"), minorUnits(input.target, "Target"), minorUnits(input.saved ?? 0, "Saved amount"), archivedAt, tracking.mode, tracking.year, sortOrder],
    );
    return recordId;
  }

  createGoal(input) {
    let recordId;
    this.mutate(() => { recordId = this._insertGoal(input); });
    return this.readOne("SELECT * FROM goals WHERE id = ?", [recordId]);
  }

  reorderGoals(goalIds) {
    if (!Array.isArray(goalIds)) fail("Goal order must be a list.");
    return this.mutate(() => {
      const goals = this.readRows("SELECT id, archived_at FROM goals ORDER BY sort_order, created_at, name, id");
      const active = goals.filter((goal) => !goal.archived_at).map((goal) => goal.id);
      if (goalIds.length !== active.length || new Set(goalIds).size !== active.length
        || goalIds.some((goalId) => !active.includes(goalId))) {
        fail("Goals have changed. Refresh and try again.", 409);
      }
      const ordered = [...goalIds, ...goals.filter((goal) => goal.archived_at).map((goal) => goal.id)];
      ordered.forEach((goalId, position) => this.run("UPDATE goals SET sort_order = ? WHERE id = ?", [position, goalId]));
      return { ordered: goalIds };
    });
  }

  updateGoal(recordId, input) {
    object(input, "Goal");
    const existing = this.readOne("SELECT * FROM goals WHERE id = ?", [id(recordId)]);
    if (!existing) fail("Goal not found.", 404);
    if (input.archived !== undefined && typeof input.archived !== "boolean") fail("Archive status must be true or false.");
    const archivedAt = input.archived === undefined ? existing.archived_at
      : input.archived ? (existing.archived_at || new Date().toISOString()) : null;
    const tracking = this._goalTracking(input, existing);
    this.mutate(() => this.run(
      "UPDATE goals SET name = ?, target_minor = ?, saved_minor = ?, archived_at = ?, tracking_mode = ?, funding_year = ? WHERE id = ?",
      [
        text(input.name ?? existing.name, "Goal name"),
        minorUnits(input.target ?? valueToAmount(existing.target_minor), "Target"),
        minorUnits(input.saved ?? valueToAmount(existing.saved_minor), "Saved amount"),
        archivedAt,
        tracking.mode,
        tracking.year,
        recordId,
      ],
    ));
    return this.readOne("SELECT * FROM goals WHERE id = ?", [recordId]);
  }

  deleteGoal(recordId) {
    this.mutate(() => {
      const goal = this.readOne("SELECT id, archived_at FROM goals WHERE id = ?", [id(recordId)]);
      if (!goal) fail("Goal not found.", 404);
      if (this.readOne("SELECT id FROM goal_activities WHERE goal_id = ? LIMIT 1", [recordId])) {
        fail("This goal has activity history. Archive it to preserve the records.", 409);
      }
      if (this.readOne("SELECT id FROM plan_completions WHERE goal_id = ? LIMIT 1", [recordId])) {
        fail("This goal has recorded plan progress. Archive it to keep its history.", 409);
      }
      if (goal.archived_at && this.readOne("SELECT id FROM investment_holdings WHERE goal_id = ? LIMIT 1", [recordId])) {
        fail("Restore this goal before removing it so its archived holdings are not counted again.", 409);
      }
      this.run("DELETE FROM goals WHERE id = ?", [recordId]);
    });
  }

  _goalAvailableMinor(goalId) {
    const row = this.readOne(`SELECT saved_minor
      + COALESCE((SELECT SUM(current_value_minor) FROM investment_holdings WHERE goal_id = goals.id), 0)
      + COALESCE((SELECT SUM(amount_minor) FROM plan_completions WHERE goal_id = goals.id AND kind = 'goal_progress'), 0)
      + COALESCE((SELECT SUM(CASE WHEN kind = 'contribution' THEN amount_minor ELSE -amount_minor END)
          FROM goal_activities WHERE goal_id = goals.id), 0) AS available
      FROM goals WHERE id = ?`, [id(goalId)]);
    if (!row) fail("Goal not found.", 404);
    return Number(row.available);
  }

  _insertGoalActivity(input, recordId = randomUUID()) {
    object(input, "Goal activity");
    const goalId = id(input.goalId);
    if (!this.readOne("SELECT id FROM goals WHERE id = ?", [goalId])) fail("Goal not found.", 404);
    if (!["contribution", "spend"].includes(input.kind)) fail("Choose a contribution or spending.");
    this.run(`INSERT INTO goal_activities (id, goal_id, kind, name, amount_minor, activity_date, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    [recordId, goalId, input.kind, text(input.name, "Activity name", 100),
      minorUnits(input.amount, "Amount", { positive: true }), date(input.date)]);
    return recordId;
  }

  createGoalActivity(input) {
    let recordId;
    this.mutate(() => {
      const goal = this.readOne("SELECT archived_at FROM goals WHERE id = ?", [id(input.goalId)]);
      if (!goal || goal.archived_at) fail("Choose an active goal.");
      recordId = this._insertGoalActivity(input);
      if (input.kind === "spend" && this._goalAvailableMinor(input.goalId) < 0) fail("Spending exceeds the available goal balance.", 409);
    });
    return { id: recordId };
  }

  updateGoalActivity(recordId, input) {
    object(input, "Goal activity");
    this.mutate(() => {
      const row = this.readOne("SELECT a.*, g.archived_at FROM goal_activities a JOIN goals g ON g.id = a.goal_id WHERE a.id = ?", [id(recordId)]);
      if (!row || row.archived_at) fail("Active goal activity not found.", 404);
      if (row.extra_money_id) fail("Edit this activity from Additional money in the Monthly Sheet.", 409);
      const before = this._goalAvailableMinor(row.goal_id);
      this.run("UPDATE goal_activities SET name = ?, amount_minor = ?, activity_date = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [text(input.name, "Activity name", 100), minorUnits(input.amount, "Amount", { positive: true }), date(input.date), recordId]);
      const after = this._goalAvailableMinor(row.goal_id);
      if (after < 0 && after < before) fail("This change would exceed the available goal balance.", 409);
    });
    return { id: recordId };
  }

  deleteGoalActivity(recordId) {
    this.mutate(() => {
      const row = this.readOne("SELECT a.*, g.archived_at FROM goal_activities a JOIN goals g ON g.id = a.goal_id WHERE a.id = ?", [id(recordId)]);
      if (!row || row.archived_at) fail("Active goal activity not found.", 404);
      if (row.extra_money_id) fail("Remove this source from Additional money in the Monthly Sheet.", 409);
      const before = this._goalAvailableMinor(row.goal_id);
      this.run("DELETE FROM goal_activities WHERE id = ?", [recordId]);
      const after = this._goalAvailableMinor(row.goal_id);
      if (after < 0 && after < before) fail("Removing this contribution would leave insufficient funds.", 409);
    });
  }

  goalActivities() {
    const manual = this.readRows("SELECT * FROM goal_activities ORDER BY activity_date DESC, created_at DESC")
      .map((row) => ({ id: row.id, goalId: row.goal_id, kind: row.kind, name: row.name, amount: valueToAmount(row.amount_minor), date: row.activity_date, source: row.extra_money_id ? "monthly" : "manual" }));
    const linked = this.readRows(`SELECT p.*, COALESCE(p.goal_id, h.goal_id) AS linked_goal_id
      FROM plan_completions p LEFT JOIN investment_holdings h ON h.id = p.holding_id
      WHERE (p.kind = 'goal_progress' AND p.goal_id IS NOT NULL)
         OR (p.kind IN ('new_holding', 'existing_holding') AND h.goal_id IS NOT NULL)`)
      .map((row) => ({ id: row.id, goalId: row.linked_goal_id, kind: "contribution", name: row.label,
        amount: valueToAmount(row.amount_minor), date: row.action_date, source: "plan" }));
    return [...manual, ...linked].sort((a, b) => b.date.localeCompare(a.date));
  }

  _insertInvestment(input, recordId = randomUUID()) {
    object(input, "Investment plan");
    this.run(
      "INSERT INTO investment_plans (id, name, type, frequency, contribution_minor, contributed_minor, created_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)",
      [
        recordId,
        text(input.name, "Plan name"),
        text(input.type, "Plan type", 50),
        text(input.frequency, "Contribution frequency", 30),
        minorUnits(input.contribution ?? 0, "Contribution"),
        minorUnits(input.contributed ?? 0, "Contributed amount"),
      ],
    );
    return recordId;
  }

  createInvestment(input) {
    let recordId;
    this.mutate(() => { recordId = this._insertInvestment(input); });
    return this.readOne("SELECT * FROM investment_plans WHERE id = ?", [recordId]);
  }

  updateInvestment(recordId, input) {
    object(input, "Investment plan");
    const existing = this.readOne("SELECT * FROM investment_plans WHERE id = ?", [id(recordId)]);
    if (!existing) fail("Investment plan not found.", 404);
    this.mutate(() => this.run(
      "UPDATE investment_plans SET name = ?, type = ?, frequency = ?, contribution_minor = ?, contributed_minor = ? WHERE id = ?",
      [
        text(input.name ?? existing.name, "Plan name"),
        text(input.type ?? existing.type, "Plan type", 50),
        text(input.frequency ?? existing.frequency, "Contribution frequency", 30),
        minorUnits(input.contribution ?? valueToAmount(existing.contribution_minor), "Contribution"),
        minorUnits(input.contributed ?? valueToAmount(existing.contributed_minor), "Contributed amount"),
        recordId,
      ],
    ));
    return this.readOne("SELECT * FROM investment_plans WHERE id = ?", [recordId]);
  }

  deleteInvestment(recordId) {
    this.mutate(() => {
      if (!this.readOne("SELECT id FROM investment_plans WHERE id = ?", [id(recordId)])) fail("Investment plan not found.", 404);
      this.run("DELETE FROM investment_plans WHERE id = ?", [recordId]);
    });
  }

  _insertHolding(input, recordId = randomUUID()) {
    object(input, "Investment holding");
    const name = text(input.name, "Investment name");
    const type = text(input.type, "Investment type", 50);
    if (!HOLDING_TYPES.has(type)) fail("Choose a valid investment type.");
    const accountId = input.accountId ? id(input.accountId) : null;
    if (accountId && !this.readOne("SELECT id FROM accounts WHERE id = ?", [accountId])) {
      fail("Choose an existing linked account.");
    }
    this._checkSavingsAccount(type, accountId);
    const goalId = input.goalId ? id(input.goalId) : null;
    if (goalId && !this.readOne("SELECT id FROM goals WHERE id = ?", [goalId])) {
      fail("Choose an existing linked goal.");
    }
    const investmentDate = optionalDate(input.investmentDate);
    const currentValue = minorUnits(input.currentValue ?? 0, "Current value");
    this.run(
      "INSERT INTO investment_holdings (id, name, type, account_id, goal_id, current_value_minor, investment_date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)",
      [recordId, name, type, accountId, goalId, currentValue, investmentDate],
    );
    return recordId;
  }

  createHolding(input) {
    let recordId;
    this.mutate(() => { recordId = this._insertHolding(input); });
    return mapHolding(this.readOne(
      `SELECT investment_holdings.*, accounts.name AS account_name, goals.name AS goal_name, goals.archived_at AS goal_archived_at
       FROM investment_holdings
       LEFT JOIN accounts ON accounts.id = investment_holdings.account_id
       LEFT JOIN goals ON goals.id = investment_holdings.goal_id
       WHERE investment_holdings.id = ?`,
      [recordId],
    ));
  }

  updateHolding(recordId, input) {
    object(input, "Investment holding");
    const existing = this.readOne("SELECT * FROM investment_holdings WHERE id = ?", [id(recordId)]);
    if (!existing) fail("Investment holding not found.", 404);
    const name = text(input.name ?? existing.name, "Investment name");
    const type = text(input.type ?? existing.type, "Investment type", 50);
    if (!HOLDING_TYPES.has(type)) fail("Choose a valid investment type.");
    const accountId = input.accountId === undefined
      ? existing.account_id
      : (input.accountId ? id(input.accountId) : null);
    if (accountId && !this.readOne("SELECT id FROM accounts WHERE id = ?", [accountId])) {
      fail("Choose an existing linked account.");
    }
    this._checkSavingsAccount(type, accountId);
    const goalId = input.goalId === undefined
      ? existing.goal_id
      : (input.goalId ? id(input.goalId) : null);
    if (goalId && !this.readOne("SELECT id FROM goals WHERE id = ?", [goalId])) {
      fail("Choose an existing linked goal.");
    }
    const investmentDate = input.investmentDate === undefined
      ? existing.investment_date
      : optionalDate(input.investmentDate);
    const currentValue = minorUnits(input.currentValue ?? valueToAmount(existing.current_value_minor), "Current value");
    this.mutate(() => this.run(
      "UPDATE investment_holdings SET name = ?, type = ?, account_id = ?, goal_id = ?, current_value_minor = ?, investment_date = ? WHERE id = ?",
      [name, type, accountId, goalId, currentValue, investmentDate, recordId],
    ));
    return mapHolding(this.readOne(
      `SELECT investment_holdings.*, accounts.name AS account_name, goals.name AS goal_name, goals.archived_at AS goal_archived_at
       FROM investment_holdings
       LEFT JOIN accounts ON accounts.id = investment_holdings.account_id
       LEFT JOIN goals ON goals.id = investment_holdings.goal_id
       WHERE investment_holdings.id = ?`,
      [recordId],
    ));
  }

  deleteHolding(recordId) {
    this.mutate(() => {
      if (!this.readOne("SELECT id FROM investment_holdings WHERE id = ?", [id(recordId)])) {
        fail("Investment holding not found.", 404);
      }
      this.run("UPDATE plan_completions SET holding_id = NULL WHERE holding_id = ?", [recordId]);
      this.run("DELETE FROM investment_holdings WHERE id = ?", [recordId]);
    });
  }

  _checkSavingsAccount(type, accountId) {
    if (type !== "Savings") return;
    const account = accountId && this.readOne("SELECT type FROM accounts WHERE id = ?", [accountId]);
    if (!account || !["Savings", "Checking"].includes(account.type)) {
      fail("Link savings to an existing savings or checking account.");
    }
  }

  _insertSavingsTarget(input, recordId = randomUUID(), targetMonth = input.month) {
    object(input, "Monthly savings target");
    const validMonth = month(targetMonth);
    const name = text(input.name, "Savings target name", 100);
    const targetMinor = minorUnits(input.target, "Savings target", { positive: true });
    const manualSavedMinor = input.manualSaved == null || input.manualSaved === ""
      ? null
      : minorUnits(input.manualSaved, "Amount saved so far");
    const nextOrder = Number(this.readOne(
      "SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM monthly_savings_targets WHERE month = ?",
      [validMonth],
    ).next_order);
    const sortOrder = Number.isSafeInteger(Number(input.sortOrder)) && Number(input.sortOrder) >= 0
      ? Number(input.sortOrder)
      : nextOrder;
    this.run("INSERT OR IGNORE INTO budget_months (month, created_at) VALUES (?, CURRENT_TIMESTAMP)", [validMonth]);
    this.run(
      "INSERT INTO monthly_savings_targets (id, month, name, target_minor, manual_saved_minor, sort_order) VALUES (?, ?, ?, ?, ?, ?)",
      [recordId, validMonth, name, targetMinor, manualSavedMinor, sortOrder],
    );
    return recordId;
  }

  createSavingsTarget(input) {
    let recordId;
    this.mutate(() => { recordId = this._insertSavingsTarget(input); });
    return mapSavingsTarget(this.readOne(
      "SELECT *, COALESCE(manual_saved_minor, 0) AS contributed_minor FROM monthly_savings_targets WHERE id = ?",
      [recordId],
    ));
  }

  updateSavingsTarget(recordId, input) {
    object(input, "Monthly savings target");
    const existing = this.readOne("SELECT * FROM monthly_savings_targets WHERE id = ?", [id(recordId)]);
    if (!existing) fail("Monthly savings target not found.", 404);
    const manualSavedMinor = input.manualSaved === undefined
      ? existing.manual_saved_minor
      : (input.manualSaved == null || input.manualSaved === ""
        ? null
        : minorUnits(input.manualSaved, "Amount saved so far"));
    this.mutate(() => this.run(
      "UPDATE monthly_savings_targets SET name = ?, target_minor = ?, manual_saved_minor = ? WHERE id = ?",
      [
        text(input.name ?? existing.name, "Savings target name", 100),
        minorUnits(input.target ?? valueToAmount(existing.target_minor), "Savings target", { positive: true }),
        manualSavedMinor,
        recordId,
      ],
    ));
    return mapSavingsTarget(this.readOne(
      `SELECT target.*,
              CASE WHEN target.manual_saved_minor IS NOT NULL
                   THEN target.manual_saved_minor
                   ELSE COALESCE(SUM(tx.amount_minor), 0)
              END AS contributed_minor
       FROM monthly_savings_targets target
       LEFT JOIN transactions tx ON tx.savings_target_id = target.id
       WHERE target.id = ?
       GROUP BY target.id`,
      [recordId],
    ));
  }

  deleteSavingsTarget(recordId) {
    this.mutate(() => {
      if (!this.readOne("SELECT id FROM monthly_savings_targets WHERE id = ?", [id(recordId)])) {
        fail("Monthly savings target not found.", 404);
      }
      this.run("DELETE FROM monthly_savings_targets WHERE id = ?", [recordId]);
    });
  }

  _insertTransaction(input, recordId = randomUUID()) {
    object(input, "Transaction");
    const type = text(input.type, "Transaction type", 20);
    if (!["income", "expense", "transfer"].includes(type)) fail("Choose income, expense, or transfer.");
    const amount = minorUnits(input.amount, "Amount", { positive: true });
    const transactionDate = date(input.date);
    const description = optionalText(input.description, "Description");
    const category = type === "transfer" ? "" : optionalText(input.category, "Category", 80);
    const accountId = input.accountId ? id(input.accountId) : null;
    const destinationAccountId = type === "transfer" ? id(input.destinationAccountId) : null;
    const savingsTargetId = input.savingsTargetId ? id(input.savingsTargetId) : null;
    if (savingsTargetId) {
      if (type !== "transfer") fail("Only transfers can contribute to a savings target.");
      const target = this.readOne("SELECT month FROM monthly_savings_targets WHERE id = ?", [savingsTargetId]);
      if (!target) fail("Savings target not found.", 404);
      if (target.month !== transactionDate.slice(0, 7)) fail("Savings target must be in the transaction month.");
    }
    if (type === "transfer") {
      if (!accountId || !destinationAccountId || accountId === destinationAccountId) fail("Choose two different accounts for the transfer.");
      if (!this.readOne("SELECT id FROM accounts WHERE id = ?", [accountId]) || !this.readOne("SELECT id FROM accounts WHERE id = ?", [destinationAccountId])) {
        fail("Both transfer accounts must exist.");
      }
    } else if (accountId && !this.readOne("SELECT id FROM accounts WHERE id = ?", [accountId])) {
      fail("Choose an existing account.");
    }
    this.run(
      "INSERT INTO transactions (id, type, amount_minor, description, category, transaction_date, account_id, destination_account_id, savings_target_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)",
      [recordId, type, amount, description, category, transactionDate, accountId, destinationAccountId, savingsTargetId],
    );
    return recordId;
  }

  createTransaction(input) {
    let recordId;
    this.mutate(() => { recordId = this._insertTransaction(input); });
    return mapTransaction(this.readOne("SELECT * FROM transactions WHERE id = ?", [recordId]));
  }

  updateTransaction(recordId, input) {
    object(input, "Transaction");
    const existing = this.readOne("SELECT * FROM transactions WHERE id = ?", [id(recordId)]);
    if (!existing) fail("Transaction not found.", 404);
    const merged = {
      type: input.type ?? existing.type,
      amount: input.amount ?? valueToAmount(existing.amount_minor),
      description: input.description ?? existing.description,
      category: input.category ?? existing.category,
      date: input.date ?? existing.transaction_date,
      accountId: input.accountId === undefined ? existing.account_id : input.accountId,
      destinationAccountId: input.destinationAccountId === undefined ? existing.destination_account_id : input.destinationAccountId,
      savingsTargetId: input.savingsTargetId === undefined ? existing.savings_target_id : input.savingsTargetId,
    };
    const amount = minorUnits(merged.amount, "Amount", { positive: true });
    const transactionDate = date(merged.date);
    const description = optionalText(merged.description, "Description");
    const category = merged.type === "transfer" ? "" : optionalText(merged.category, "Category", 80);
    const accountId = merged.accountId ? id(merged.accountId) : null;
    const destinationAccountId = merged.type === "transfer" ? id(merged.destinationAccountId) : null;
    const savingsTargetId = merged.savingsTargetId ? id(merged.savingsTargetId) : null;
    if (savingsTargetId) {
      if (merged.type !== "transfer") fail("Only transfers can contribute to a savings target.");
      const target = this.readOne("SELECT month FROM monthly_savings_targets WHERE id = ?", [savingsTargetId]);
      if (!target) fail("Savings target not found.", 404);
      if (target.month !== transactionDate.slice(0, 7)) fail("Savings target must be in the transaction month.");
    }
    if (merged.type === "transfer" && (!accountId || !destinationAccountId || accountId === destinationAccountId)) {
      fail("Choose two different accounts for the transfer.");
    }
    for (const accountIdToCheck of [accountId, destinationAccountId].filter(Boolean)) {
      if (!this.readOne("SELECT id FROM accounts WHERE id = ?", [accountIdToCheck])) fail("Choose an existing account.");
    }
    this.mutate(() => this.run(
      "UPDATE transactions SET type = ?, amount_minor = ?, description = ?, category = ?, transaction_date = ?, account_id = ?, destination_account_id = ?, savings_target_id = ? WHERE id = ?",
      [merged.type, amount, description, category, transactionDate, accountId, destinationAccountId, savingsTargetId, recordId],
    ));
    return mapTransaction(this.readOne("SELECT * FROM transactions WHERE id = ?", [recordId]));
  }

  deleteTransaction(recordId) {
    this.mutate(() => {
      if (!this.readOne("SELECT id FROM transactions WHERE id = ?", [id(recordId)])) fail("Transaction not found.", 404);
      this.run("DELETE FROM transactions WHERE id = ?", [recordId]);
    });
  }

  _insertCardStatement(input, recordId = randomUUID(), { applyRules = true } = {}) {
    object(input, "Card statement");
    const issuer = text(input.issuer || "HDFC Bank", "Card issuer", 40);
    const cardLabel = text(input.cardLabel || issuer, "Card name", 80);
    const source = input.source || "pdf";
    if (!["pdf", "screenshots"].includes(source)) fail("Card statement source is invalid.");
    if (typeof input.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(input.fingerprint)) {
      fail("Statement fingerprint is invalid.");
    }
    if (!Array.isArray(input.transactions) || input.transactions.length < 1 || input.transactions.length > 2000) {
      fail("The statement must contain between 1 and 2,000 transactions.");
    }
    if (this.readOne(
      "SELECT id FROM credit_card_statements WHERE fingerprint = ? AND card_label = ?",
      [input.fingerprint, cardLabel],
    )) {
      fail("This statement has already been analyzed.", 409);
    }
    const transactions = input.transactions.map((transaction, index) => {
      object(transaction, `Transaction ${index + 1}`);
      const transactionDate = date(transaction.date);
      const description = text(transaction.description, "Transaction description", 200);
      const amountMinor = minorUnits(transaction.amount, "Transaction amount", { allowNegative: true });
      if (!amountMinor) fail("Transaction amount must not be zero.");
      const merchantKey = normalizeMerchantKey(description);
      const rule = applyRules && merchantKey
        ? this.readOne("SELECT merchant_name, category FROM merchant_category_rules WHERE merchant_key = ?", [merchantKey])
        : null;
      const category = rule?.category || text(transaction.category, "Transaction category", 40);
      if (!CARD_CATEGORIES.has(category)) fail("Choose a valid transaction category.");
      const merchantName = rule?.merchant_name || text(transaction.merchantName || description, "Merchant name", 120);
      const confirmed = rule ? 1 : (transaction.confirmed ? 1 : 0);
      return {
        id: transaction.id && /^[\w-]{1,128}$/.test(transaction.id) ? transaction.id : randomUUID(),
        date: transactionDate,
        description,
        merchantKey,
        merchantName,
        amountMinor,
        category,
        confirmed,
        sortOrder: index,
      };
    });
    const dates = transactions.map((transaction) => transaction.date).sort();
    const statementId = id(recordId);
    const createdAt = typeof input.importedAt === "string" && input.importedAt.length <= 40
      ? input.importedAt
      : new Date().toISOString();
    this.run(
      `INSERT INTO credit_card_statements
       (id, issuer, card_label, import_source, activity_start, activity_end, fingerprint, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [statementId, issuer, cardLabel, source, dates[0], dates[dates.length - 1], input.fingerprint, createdAt],
    );
    for (const transaction of transactions) {
      this.run(
        `INSERT INTO credit_card_statement_transactions
         (id, statement_id, transaction_date, description, merchant_key, merchant_name, amount_minor, category, confirmed, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          transaction.id, statementId, transaction.date, transaction.description, transaction.merchantKey,
          transaction.merchantName, transaction.amountMinor, transaction.category,
          transaction.confirmed, transaction.sortOrder,
        ],
      );
    }
    return statementId;
  }

  saveCardStatement(input) {
    let statementId;
    this.mutate(() => { statementId = this._insertCardStatement(input); });
    return this.listCardStatements().find((statement) => statement.id === statementId);
  }

  listCardStatements() {
    const statements = this.readRows("SELECT * FROM credit_card_statements ORDER BY created_at DESC, rowid DESC");
    const transactions = this.readRows(
      "SELECT * FROM credit_card_statement_transactions ORDER BY statement_id, transaction_date, sort_order",
    );
    const byStatement = new Map();
    for (const row of transactions) {
      if (!byStatement.has(row.statement_id)) byStatement.set(row.statement_id, []);
      byStatement.get(row.statement_id).push(mapCardStatementTransaction(row));
    }
    return statements.map((statement) => mapCardStatement(statement, byStatement.get(statement.id) || []));
  }

  updateCardStatementTransaction(recordId, input) {
    object(input, "Transaction correction");
    const transactionId = id(recordId);
    const transaction = this.readOne("SELECT * FROM credit_card_statement_transactions WHERE id = ?", [transactionId]);
    if (!transaction) fail("Card statement transaction not found.", 404);
    const merchantName = text(input.merchantName, "Merchant name", 120);
    const category = text(input.category, "Transaction category", 40);
    if (!CARD_CATEGORIES.has(category)) fail("Choose a valid transaction category.");
    this.mutate(() => {
      if (transaction.merchant_key) {
        this.run(
          "UPDATE credit_card_statement_transactions SET merchant_name = ?, category = ?, confirmed = 1 WHERE merchant_key = ?",
          [merchantName, category, transaction.merchant_key],
        );
        this.run(
          "INSERT OR REPLACE INTO merchant_category_rules (merchant_key, merchant_name, category, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)",
          [transaction.merchant_key, merchantName, category],
        );
      } else {
        this.run(
          "UPDATE credit_card_statement_transactions SET merchant_name = ?, category = ?, confirmed = 1 WHERE id = ?",
          [merchantName, category, transactionId],
        );
      }
    });
    return this.listCardStatements()
      .flatMap((statement) => statement.transactions)
      .find((item) => item.id === transactionId);
  }

  deleteCardStatement(recordId) {
    const statementId = id(recordId);
    this.mutate(() => {
      if (!this.readOne("SELECT id FROM credit_card_statements WHERE id = ?", [statementId])) {
        fail("Card statement not found.", 404);
      }
      this.run("DELETE FROM credit_card_statements WHERE id = ?", [statementId]);
    });
  }

  getMerchantCategoryRules() {
    return this.readRows(
      "SELECT merchant_key AS merchantKey, merchant_name AS merchantName, category FROM merchant_category_rules ORDER BY merchant_name",
    );
  }

  _insertBudgetItem(input, recordId = randomUUID(), targetMonth = input.month, { allowArchivedLinks = false } = {}) {
    object(input, "Monthly row");
    const validMonth = month(targetMonth);
    const section = text(input.section, "Section", 30);
    if (!SECTIONS.has(section)) fail("Choose a valid monthly section.");
    const allocationType = this._allocationType(input.allocationType, section);
    const link = this._normalizePlanLink(input.link, section, { allowArchived: allowArchivedLinks });
    const label = text(input.label ?? input.name, "Row name", 100);
    const previousPlanned = input.planned === undefined ? 0 : minorUnits(input.planned, "Previous planned amount");
    const previousActual = input.actual === undefined ? 0 : minorUnits(input.actual, "Previous actual amount");
    const amount = input.amount === undefined
      ? (previousActual > 0 ? previousActual : previousPlanned)
      : minorUnits(input.amount, "Amount", { allowNegative: section === "plan" });
    let completed = input.completed;
    if (completed === undefined) {
      completed = previousPlanned > 0 && previousActual >= previousPlanned;
    } else if (completed === true || completed === 1 || completed === "1" || completed === "true") {
      completed = true;
    } else if (completed === false || completed === 0 || completed === "0" || completed === "false") {
      completed = false;
    } else {
      fail("Done status must be true or false.");
    }
    const sortOrder = Number.isSafeInteger(Number(input.sortOrder)) && Number(input.sortOrder) >= 0 ? Number(input.sortOrder) : 0;
    this.run("INSERT OR IGNORE INTO budget_months (month, created_at) VALUES (?, CURRENT_TIMESTAMP)", [validMonth]);
    this.run(
      "INSERT INTO budget_items (id, month, section, label, planned_minor, actual_minor, amount_minor, completed, sort_order, allocation_type, link_config) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [recordId, validMonth, section, label, previousPlanned, previousActual, amount, completed ? 1 : 0, sortOrder, allocationType, link ? JSON.stringify(link) : null],
    );
    return recordId;
  }

  _allocationType(value, section) {
    if (value == null || value === "") return null;
    if (section !== "plan" || !ALLOCATION_TYPES.has(value)) fail("Choose a valid Plan category.");
    return value;
  }

  _normalizePlanLink(link, section, { allowArchived = false } = {}) {
    if (!link) return null;
    if (section !== "plan") fail("Only Plan rows can be linked.");
    object(link, "Plan link");
    if (link.kind === "loan_payment") return { kind: link.kind, name: text(link.name, "Loan name", 100) };
    if (link.kind === "goal_progress") {
      const goalId = id(link.goalId);
      if (!allowArchived && !this.readOne("SELECT id FROM goals WHERE id = ? AND archived_at IS NULL", [goalId])) fail("Choose an active goal.");
      return { kind: link.kind, goalId };
    }
    if (link.kind === "existing_holding") {
      const holdingId = id(link.holdingId);
      const holding = this.readOne("SELECT h.id FROM investment_holdings h LEFT JOIN goals g ON g.id = h.goal_id WHERE h.id = ? AND g.archived_at IS NULL", [holdingId]);
      if (!holding && !allowArchived) fail("Choose an active holding.");
      return { kind: link.kind, holdingId };
    }
    if (link.kind !== "new_holding" || !HOLDING_TYPES.has(link.type)) fail("Choose a valid Plan link.");
    const accountId = link.accountId ? id(link.accountId) : null;
    const goalId = link.goalId ? id(link.goalId) : null;
    if (!allowArchived) {
      if (accountId && !this.readOne("SELECT id FROM accounts WHERE id = ?", [accountId])) fail("Linked account not found.");
      if (goalId && !this.readOne("SELECT id FROM goals WHERE id = ? AND archived_at IS NULL", [goalId])) fail("Choose an active goal.");
      this._checkSavingsAccount(link.type, accountId);
    }
    return { kind: link.kind, name: text(link.name, "Holding name", 100), type: link.type, accountId, goalId };
  }

  setPlanLink(recordId, link, { replaceLegacy = false } = {}) {
    const row = this.readOne("SELECT * FROM budget_items WHERE id = ?", [id(recordId)]);
    if (!row || row.section !== "plan") fail("Plan row not found.", 404);
    const action = this.readOne("SELECT * FROM plan_completions WHERE budget_item_id = ?", [recordId]);
    if (action && !(replaceLegacy && action.kind === "loan_payment")) {
      fail("Reopen the recorded action before changing its link.", 409);
    }
    const normalized = this._normalizePlanLink(link, row.section);
    this.mutate(() => {
      if (action) this.run("DELETE FROM plan_completions WHERE id = ?", [action.id]);
      this.run("UPDATE budget_items SET link_config = ?, completed = CASE WHEN ? THEN 0 ELSE completed END WHERE id = ?", [normalized ? JSON.stringify(normalized) : null, normalized || action ? 1 : 0, recordId]);
    });
    return mapBudgetItem(this.readOne("SELECT * FROM budget_items WHERE id = ?", [recordId]));
  }

  completePlanLink(recordId, input) {
    object(input, "Completion");
    const row = this.readOne("SELECT * FROM budget_items WHERE id = ?", [id(recordId)]);
    if (!row || row.section !== "plan" || !row.link_config) fail("Linked Plan row not found.", 404);
    const amount = minorUnits(input.amount, "Amount", { positive: true });
    const actionDate = date(input.date);
    const sourceId = input.sourceAccountId ? id(input.sourceAccountId) : null;
    if (sourceId && !this.readOne("SELECT id FROM accounts WHERE id = ? AND type <> 'Credit card'", [sourceId])) fail("Choose a valid source account.");
    let completionId;
    this.mutate(() => {
      if (row.completed || this.readOne("SELECT id FROM plan_completions WHERE budget_item_id = ?", [recordId])) fail("This row is already completed.", 409);
      const link = this._normalizePlanLink(JSON.parse(row.link_config), row.section);
      let holdingId = null;
      let goalId = null;
      if (link.kind === "new_holding") {
        holdingId = this._insertHolding({ ...link, currentValue: valueToAmount(amount), investmentDate: actionDate });
      } else if (link.kind === "existing_holding") {
        holdingId = link.holdingId;
        this.run("UPDATE investment_holdings SET current_value_minor = current_value_minor + ? WHERE id = ?", [amount, holdingId]);
      } else if (link.kind === "goal_progress") {
        goalId = link.goalId;
      }
      completionId = randomUUID();
      this.run(`INSERT INTO plan_completions (id, budget_item_id, month, label, kind, amount_minor, action_date, holding_id, source_account_id, goal_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
      [completionId, recordId, row.month, row.label, link.kind, amount, actionDate, holdingId, sourceId, goalId]);
      this.run("UPDATE budget_items SET completed = 1 WHERE id = ?", [recordId]);
    });
    return { id: completionId };
  }

  planCompletions(targetMonth) {
    return this.readRows("SELECT * FROM plan_completions WHERE month = ? ORDER BY action_date, created_at", [month(targetMonth)])
      .map((row) => ({ id: row.id, budgetItemId: row.budget_item_id, month: row.month, label: row.label, kind: row.kind,
        amount: valueToAmount(row.amount_minor), date: row.action_date, holdingId: row.holding_id, sourceAccountId: row.source_account_id, goalId: row.goal_id }));
  }

  reopenPlanLink(recordId) {
    this.mutate(() => {
      const row = this.readOne("SELECT * FROM budget_items WHERE id = ? AND section = 'plan'", [id(recordId)]);
      if (!row || !row.completed) fail("Completed Plan row not found.", 404);
      const action = this.readOne("SELECT * FROM plan_completions WHERE budget_item_id = ?", [recordId]);
      const goalId = action?.goal_id || (action?.holding_id
        ? this.readOne("SELECT goal_id FROM investment_holdings WHERE id = ?", [action.holding_id])?.goal_id : null);
      if (action && ["new_holding", "existing_holding"].includes(action.kind)) {
        const holding = action.holding_id && this.readOne("SELECT current_value_minor FROM investment_holdings WHERE id = ?", [action.holding_id]);
        if (!holding || Number(holding.current_value_minor) < Number(action.amount_minor)) {
          fail("The investment cannot be adjusted automatically. Review its current value first.", 409);
        }
        if (action.kind === "new_holding") {
          const other = this.readOne("SELECT id FROM plan_completions WHERE holding_id = ? AND id <> ? LIMIT 1", [action.holding_id, action.id]);
          if (other || Number(holding.current_value_minor) !== Number(action.amount_minor)) {
            fail("This investment has changed since it was created. Review it before reopening the row.", 409);
          }
          this.run("UPDATE plan_completions SET holding_id = NULL WHERE id = ?", [action.id]);
          this.run("DELETE FROM investment_holdings WHERE id = ?", [action.holding_id]);
        } else {
          this.run("UPDATE investment_holdings SET current_value_minor = current_value_minor - ? WHERE id = ?", [action.amount_minor, action.holding_id]);
        }
      }
      if (action) this.run("DELETE FROM plan_completions WHERE id = ?", [action.id]);
      if (goalId && this._goalAvailableMinor(goalId) < 0) fail("This contribution has been spent. Review the goal activity before reopening it.", 409);
      this.run("UPDATE budget_items SET completed = 0 WHERE id = ?", [recordId]);
    });
    return { reopened: true };
  }

  createBudgetItem(input) {
    if (input?.section === "personal") fail("The Personal section is no longer available.");
    let recordId;
    this.mutate(() => { recordId = this._insertBudgetItem(input); });
    return mapBudgetItem(this.readOne("SELECT * FROM budget_items WHERE id = ?", [recordId]));
  }

  _syncCompletedPlanAmount(recordId, amount, label) {
    const row = this.readOne("SELECT amount_minor, completed, link_config FROM budget_items WHERE id = ?", [recordId]);
    if (!row?.completed || !row.link_config) return;
    const action = this.readOne("SELECT * FROM plan_completions WHERE budget_item_id = ?", [recordId]);
    if (!action) {
      if (amount !== Number(row.amount_minor)) fail("Reopen and complete this row to establish its recorded action.", 409);
      return;
    }
    if (amount <= 0) fail("Reopen the row before setting its recorded amount to zero or less.", 409);
    const delta = amount - Number(action.amount_minor);
    if (delta && ["new_holding", "existing_holding"].includes(action.kind)) {
      const holding = action.holding_id && this.readOne("SELECT current_value_minor FROM investment_holdings WHERE id = ?", [action.holding_id]);
      if (!holding || Number(holding.current_value_minor) + delta < 0) {
        fail("The linked investment cannot be adjusted automatically. Review it before changing this amount.", 409);
      }
      this.run("UPDATE investment_holdings SET current_value_minor = current_value_minor + ? WHERE id = ?", [delta, action.holding_id]);
    }
    this.run("UPDATE plan_completions SET amount_minor = ?, label = ? WHERE id = ?", [amount, label, action.id]);
    const goalId = action.goal_id || (action.holding_id
      ? this.readOne("SELECT goal_id FROM investment_holdings WHERE id = ?", [action.holding_id])?.goal_id : null);
    if (delta < 0 && goalId && this._goalAvailableMinor(goalId) < 0) {
      fail("This change would leave insufficient funds for recorded goal spending.", 409);
    }
  }

  syncPlanAmounts(targetMonth) {
    const validMonth = month(targetMonth);
    let count = 0;
    this.mutate(() => {
      const rows = this.readRows(`SELECT b.id, b.amount_minor, b.label FROM budget_items b
        JOIN plan_completions p ON p.budget_item_id = b.id
        WHERE b.month = ? AND b.completed = 1 AND b.amount_minor <> p.amount_minor`, [validMonth]);
      for (const row of rows) {
        this._syncCompletedPlanAmount(row.id, Number(row.amount_minor), row.label);
        count += 1;
      }
    });
    return { updated: count };
  }

  updateBudgetItem(recordId, input) {
    object(input, "Monthly row");
    const existing = this.readOne("SELECT * FROM budget_items WHERE id = ?", [id(recordId)]);
    if (!existing) fail("Monthly row not found.", 404);
    const label = text(input.label ?? input.name ?? existing.label, "Row name", 100);
    const amount = minorUnits(input.amount ?? valueToAmount(existing.amount_minor), "Amount", { allowNegative: existing.section === "plan" });
    const completed = input.completed === undefined ? Boolean(existing.completed) : input.completed;
    if (existing.link_config && completed !== Boolean(existing.completed)) fail("Use the linked action to complete this row.");
    const allocationType = input.allocationType === undefined ? existing.allocation_type : this._allocationType(input.allocationType, existing.section);
    if (typeof completed !== "boolean") fail("Done status must be true or false.");
    this.mutate(() => {
      this._syncCompletedPlanAmount(recordId, amount, label);
      this.run(
        "UPDATE budget_items SET label = ?, amount_minor = ?, completed = ?, allocation_type = ? WHERE id = ?",
        [label, amount, completed ? 1 : 0, allocationType, recordId],
      );
    });
    return mapBudgetItem(this.readOne("SELECT * FROM budget_items WHERE id = ?", [recordId]));
  }

  updateBudgetItems(input) {
    object(input, "Monthly sheet changes");
    if (!Array.isArray(input.items) || input.items.length > 500) fail("Monthly sheet changes must be a list of up to 500 rows.");
    const updates = input.items.map((item) => {
      object(item, "Monthly row");
      const recordId = id(item.id);
      const existing = this.readOne("SELECT section, allocation_type, link_config, completed FROM budget_items WHERE id = ?", [recordId]);
      if (!existing) fail("A monthly row no longer exists.", 404);
      if (typeof item.completed !== "boolean") fail("Done status must be true or false.");
      if (existing.link_config && item.completed !== Boolean(existing.completed)) fail("Use the linked action to complete this row.");
      return [
        text(item.label ?? item.name, "Row name", 100),
        minorUnits(item.amount, "Amount", { allowNegative: existing.section === "plan" }),
        item.completed ? 1 : 0,
        item.allocationType === undefined ? existing.allocation_type : this._allocationType(item.allocationType, existing.section),
        recordId,
      ];
    });
    if (new Set(updates.map((item) => item[4])).size !== updates.length) fail("A monthly row was included more than once.");
    this.mutate(() => {
      for (const update of updates) {
        this._syncCompletedPlanAmount(update[4], update[1], update[0]);
        this.run("UPDATE budget_items SET label = ?, amount_minor = ?, completed = ?, allocation_type = ? WHERE id = ?", update);
      }
    });
    return { updated: updates.length };
  }

  deleteBudgetItem(recordId) {
    this.mutate(() => {
      if (!this.readOne("SELECT id FROM budget_items WHERE id = ?", [id(recordId)])) fail("Monthly row not found.", 404);
      this.run("UPDATE plan_completions SET budget_item_id = NULL WHERE budget_item_id = ?", [recordId]);
      this.run("DELETE FROM budget_items WHERE id = ?", [recordId]);
    });
  }

  _insertMonthlySpending(input, recordId = randomUUID()) {
    object(input, "Monthly spending");
    this.run(
      "INSERT INTO monthly_spending (id, month, name, category, amount_minor, created_at, updated_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
      [recordId, month(input.month), text(input.name, "Spending name", 100), text(input.category, "Category", 60), minorUnits(input.amount, "Amount", { positive: true })],
    );
    return recordId;
  }

  createMonthlySpending(input) {
    let recordId;
    this.mutate(() => { recordId = this._insertMonthlySpending(input); });
    return mapMonthlySpending(this.readOne("SELECT * FROM monthly_spending WHERE id = ?", [recordId]));
  }

  updateMonthlySpending(recordId, input) {
    object(input, "Monthly spending");
    const existing = this.readOne("SELECT * FROM monthly_spending WHERE id = ?", [id(recordId)]);
    if (!existing) fail("Spending entry not found.", 404);
    this.mutate(() => this.run(
      "UPDATE monthly_spending SET name = ?, category = ?, amount_minor = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
      [text(input.name ?? existing.name, "Spending name", 100), text(input.category ?? existing.category, "Category", 60),
        minorUnits(input.amount ?? valueToAmount(existing.amount_minor), "Amount", { positive: true }), recordId],
    ));
    return mapMonthlySpending(this.readOne("SELECT * FROM monthly_spending WHERE id = ?", [recordId]));
  }

  deleteMonthlySpending(recordId) {
    this.mutate(() => {
      if (!this.readOne("SELECT id FROM monthly_spending WHERE id = ?", [id(recordId)])) fail("Spending entry not found.", 404);
      this.run("DELETE FROM monthly_spending WHERE id = ?", [recordId]);
    });
  }

  copyMonthlySpending(targetMonth, sourceMonth) {
    const target = month(targetMonth);
    const source = month(sourceMonth);
    if (target === source) fail("Choose a different month to copy from.");
    let count = 0;
    this.mutate(() => {
      if (this.readOne("SELECT id FROM monthly_spending WHERE month = ? LIMIT 1", [target])) {
        fail("This month already has spending entries. Copy is available for empty months.", 409);
      }
      const entries = this.readRows("SELECT * FROM monthly_spending WHERE month = ? ORDER BY category, name", [source]);
      if (!entries.length) fail("No spending entries found in the source month.", 404);
      for (const entry of entries) this._insertMonthlySpending({ ...mapMonthlySpending(entry), month: target });
      count = entries.length;
    });
    return { month: target, copied: count };
  }

  copyMonthData(target, sourceMonth) {
    const validTarget = month(target);
    const validSource = month(sourceMonth);
    if (validSource === validTarget) fail("Choose a different month to copy from.");
    this.mutate(() => {
      const existing = this.readOne(
        "SELECT COUNT(*) AS count FROM budget_items WHERE month = ? AND section <> 'personal'",
        [validTarget],
      );
      const existingTargets = this.readOne("SELECT COUNT(*) AS count FROM monthly_savings_targets WHERE month = ?", [validTarget]);
      const targetMonth = this.readOne("SELECT salary_received_minor FROM budget_months WHERE month = ?", [validTarget]);
      if (existing.count || existingTargets.count) {
        fail("This month already has rows or savings targets. Edit the existing sheet instead of copying over it.", 409);
      }
      const targetSalary = Number(targetMonth?.salary_received_minor || 0);
      const source = this.readRows(
        "SELECT * FROM budget_items WHERE month = ? AND section <> 'personal' ORDER BY section, sort_order",
        [validSource],
      );
      const sourceTargets = this.readRows(
        "SELECT * FROM monthly_savings_targets WHERE month = ? ORDER BY sort_order, name",
        [validSource],
      );
      const sourceMonthRow = this.readOne("SELECT salary_received_minor FROM budget_months WHERE month = ?", [validSource]);
      const sourceExtra = this.extraMoney(validSource).filter((entry) => !entry.goalId);
      if (!source.length && !sourceTargets.length && !sourceExtra.length && Number(sourceMonthRow?.salary_received_minor || 0) <= 0) {
        fail(`There is no monthly data to copy from ${validSource}.`, 404);
      }
      this.run("INSERT OR IGNORE INTO budget_months (month, created_at) VALUES (?, CURRENT_TIMESTAMP)", [validTarget]);
      this.run(
        "UPDATE budget_months SET salary_received_minor = ? WHERE month = ?",
        [targetSalary > 0 ? targetSalary : Number(sourceMonthRow?.salary_received_minor || 0), validTarget],
      );
      if (!this.extraMoney(validTarget).length) {
        for (const entry of sourceExtra) this._insertExtraMoney(entry, randomUUID(), validTarget);
      }
      for (const row of source) {
        this._insertBudgetItem({
          section: row.section,
          label: row.label,
          amount: valueToAmount(row.amount_minor),
          completed: false,
          allocationType: row.allocation_type,
          link: row.link_config ? JSON.parse(row.link_config) : null,
          sortOrder: row.sort_order,
        }, randomUUID(), validTarget, { allowArchivedLinks: true });
      }
      for (const targetRow of sourceTargets) {
        this._insertSavingsTarget({
          name: targetRow.name,
          target: valueToAmount(targetRow.target_minor),
          sortOrder: targetRow.sort_order,
        }, randomUUID(), validTarget);
      }
    });
    return {
      items: this.readRows(
        "SELECT * FROM budget_items WHERE month = ? AND section <> 'personal' ORDER BY section, sort_order",
        [validTarget],
      ).map(mapBudgetItem),
      savingsTargets: this.readRows(
        `SELECT target.*, 0 AS contributed_minor
         FROM monthly_savings_targets target
         WHERE month = ?
         ORDER BY sort_order, name`,
        [validTarget],
      ).map(mapSavingsTarget),
    };
  }

  updateMonthlySalary(target, salaryReceived) {
    const validMonth = month(target);
    const salaryMinor = minorUnits(salaryReceived, "Salary received");
    this.mutate(() => {
      this.run("INSERT OR IGNORE INTO budget_months (month, created_at) VALUES (?, CURRENT_TIMESTAMP)", [validMonth]);
      this.run("UPDATE budget_months SET salary_received_minor = ? WHERE month = ?", [salaryMinor, validMonth]);
    });
    return { month: validMonth, salaryReceived: valueToAmount(salaryMinor) };
  }

  extraMoney(target) {
    return this.readRows("SELECT * FROM monthly_extra_money WHERE month = ? ORDER BY created_at, rowid", [month(target)])
      .map((row) => ({ id: row.id, month: row.month, name: row.name, amount: valueToAmount(row.amount_minor),
        goalId: row.goal_id || null, date: row.activity_date || null }));
  }

  _linkExtraMoneyGoal(recordId, input, target, { restoring = false } = {}) {
    if (!input.goalId) return;
    const goalId = id(input.goalId);
    const goal = this.readOne("SELECT archived_at FROM goals WHERE id = ?", [goalId]);
    if (!goal || (goal.archived_at && !restoring)) fail("Choose an active goal.");
    const activityDate = date(input.date || `${target}-01`);
    if (activityDate.slice(0, 7) !== target) fail("The spending date must be in the selected month.");
    this.run("UPDATE monthly_extra_money SET goal_id = ?, activity_date = ? WHERE id = ?", [goalId, activityDate, recordId]);
    const activityId = this._insertGoalActivity({ goalId, kind: "spend", name: input.name, amount: input.amount, date: activityDate });
    this.run("UPDATE goal_activities SET extra_money_id = ? WHERE id = ?", [recordId, activityId]);
    if (!restoring && this._goalAvailableMinor(goalId) < 0) fail("Spending exceeds the available goal balance.", 409);
  }

  _insertExtraMoney(input, recordId = randomUUID(), target = input.month, options = {}) {
    object(input, "Additional money");
    const validMonth = month(target);
    const name = text(input.name, "Source name", 100);
    const amount = minorUnits(input.amount, "Amount", { positive: true });
    this.run("INSERT OR IGNORE INTO budget_months (month, created_at) VALUES (?, CURRENT_TIMESTAMP)", [validMonth]);
    this.run("INSERT INTO monthly_extra_money (id, month, name, amount_minor, created_at, updated_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
      [recordId, validMonth, name, amount]);
    this._linkExtraMoneyGoal(recordId, { ...input, name }, validMonth, options);
    return recordId;
  }

  createExtraMoney(input) {
    let recordId;
    this.mutate(() => { recordId = this._insertExtraMoney(input); });
    return this.readOne("SELECT id FROM monthly_extra_money WHERE id = ?", [recordId]);
  }

  updateExtraMoney(recordId, input) {
    object(input, "Additional money");
    this.mutate(() => {
      const row = this.readOne("SELECT * FROM monthly_extra_money WHERE id = ?", [id(recordId)]);
      if (!row) fail("Additional money entry not found.", 404);
      const name = text(input.name, "Source name", 100);
      const amount = minorUnits(input.amount, "Amount", { positive: true });
      this.run("DELETE FROM goal_activities WHERE extra_money_id = ?", [recordId]);
      this.run("UPDATE monthly_extra_money SET name = ?, amount_minor = ?, goal_id = NULL, activity_date = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [name, amount, recordId]);
      this._linkExtraMoneyGoal(recordId, { ...input, name }, row.month);
    });
    return { id: recordId };
  }

  deleteExtraMoney(recordId) {
    this.mutate(() => {
      if (!this.readOne("SELECT id FROM monthly_extra_money WHERE id = ?", [id(recordId)])) fail("Additional money entry not found.", 404);
      this.run("DELETE FROM goal_activities WHERE extra_money_id = ?", [recordId]);
      this.run("DELETE FROM monthly_extra_money WHERE id = ?", [recordId]);
    });
  }

  accountBalances() {
    const accounts = this.readRows("SELECT * FROM accounts ORDER BY created_at, name");
    const transactions = this.readRows("SELECT * FROM transactions");
    const savings = new Map(this.readRows(
      `SELECT holding.account_id, SUM(holding.current_value_minor) AS amount
       FROM investment_holdings holding LEFT JOIN goals ON goals.id = holding.goal_id
       WHERE holding.type = 'Savings' AND goals.archived_at IS NULL GROUP BY holding.account_id`,
    ).map((row) => [row.account_id, Number(row.amount)]));
    const planDebits = new Map(this.readRows(
      "SELECT source_account_id, SUM(amount_minor) AS amount FROM plan_completions WHERE source_account_id IS NOT NULL GROUP BY source_account_id",
    ).map((row) => [row.source_account_id, Number(row.amount)]));
    return accounts.map((account) => {
      let balance = Number(account.opening_balance_minor) - (planDebits.get(account.id) || 0);
      const isCard = account.type === "Credit card";
      for (const transaction of transactions) {
        const amount = Number(transaction.amount_minor);
        if (transaction.type === "transfer") {
          if (transaction.account_id === account.id) balance += isCard ? amount : -amount;
          if (transaction.destination_account_id === account.id) balance += isCard ? -amount : amount;
        } else if (transaction.account_id === account.id) {
          if (isCard) balance += transaction.type === "expense" ? amount : -amount;
          else balance += transaction.type === "income" ? amount : -amount;
        }
      }
      return mapAccount(account, balance, savings.get(account.id) || 0);
    });
  }

  retirementSummary(accounts, holdings) {
    const retirementAccounts = accounts.filter((account) => account.isRetirementAccount && account.type !== "Credit card");
    const types = new Map();
    const minor = (amount) => Math.round(amount * 100);
    const addType = (type, amount) => types.set(type, (types.get(type) || 0) + amount);
    let total = 0;
    const rows = retirementAccounts.map((account) => {
      const linked = holdings.filter((holding) => holding.accountId === account.id && !holding.archivedAt);
      const otherHoldings = linked.filter((holding) => holding.type !== "Savings")
        .reduce((sum, holding) => sum + minor(holding.currentValue), 0);
      const amount = minor(account.currentBalance) + otherHoldings;
      total += amount;
      addType(account.type === "Investment" ? "Uninvested cash" : `${account.type} balance`,
        minor(account.currentBalance) - minor(account.savingsSetAside));
      for (const holding of linked) addType(holding.type, minor(holding.currentValue));
      return { id: account.id, name: account.name, type: account.type, balance: account.currentBalance,
        investmentValue: valueToAmount(otherHoldings), total: valueToAmount(amount), holdings: linked };
    });
    return {
      total: valueToAmount(total),
      accounts: rows,
      byType: [...types.entries()].filter(([, amount]) => amount !== 0)
        .map(([type, amount]) => ({ type, amount: valueToAmount(amount) })).sort((a, b) => b.amount - a.amount),
    };
  }

  getState(selectedMonth) {
    const validMonth = month(selectedMonth);
    const today = new Date();
    const currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
    const emergencyNeeds = this.readOne(
      "SELECT COALESCE(SUM(amount_minor), 0) AS amount FROM budget_items WHERE month = ? AND section = 'plan' AND allocation_type = 'needs'",
      [currentMonth],
    );
    const monthRecord = this.readOne("SELECT salary_received_minor FROM budget_months WHERE month = ?", [validMonth]);
    const accounts = this.accountBalances();
    const transactions = this.readRows(
      `SELECT transactions.*, monthly_savings_targets.name AS savings_target_name
       FROM transactions
       LEFT JOIN monthly_savings_targets ON monthly_savings_targets.id = transactions.savings_target_id
       ORDER BY transaction_date DESC, created_at DESC`,
    ).map(mapTransaction);
    const savingsTargets = this.readRows(
      `SELECT target.*,
              CASE WHEN target.manual_saved_minor IS NOT NULL
                   THEN target.manual_saved_minor
                   ELSE COALESCE(SUM(tx.amount_minor), 0)
              END AS contributed_minor
       FROM monthly_savings_targets target
       LEFT JOIN transactions tx ON tx.savings_target_id = target.id
       GROUP BY target.id
       ORDER BY target.month DESC, target.sort_order, target.name`,
    ).map(mapSavingsTarget);
    const holdings = this.readRows(
       `SELECT investment_holdings.*, accounts.name AS account_name, goals.name AS goal_name, goals.archived_at AS goal_archived_at
        FROM investment_holdings
        LEFT JOIN accounts ON accounts.id = investment_holdings.account_id
        LEFT JOIN goals ON goals.id = investment_holdings.goal_id
        ORDER BY investment_holdings.type, investment_holdings.name`,
    ).map(mapHolding);
    const netWorthMinor = accounts.reduce((total, account) => {
      const amount = Math.round(account.currentBalance * 100);
      return total + (account.type === "Credit card" ? -amount : amount);
    }, 0) + holdings.filter((holding) => holding.type !== "Savings" && !holding.archivedAt)
      .reduce((total, holding) => total + Math.round(holding.currentValue * 100), 0);
    return {
      profile: this.getProfile(),
      emergencySavings: this.getEmergencySavings(),
      emergencyPlanBaseline: { month: currentMonth, amount: valueToAmount(emergencyNeeds.amount) },
      accounts,
      netWorth: valueToAmount(netWorthMinor),
      retirement: this.retirementSummary(accounts, holdings),
      netWorthHistory: this.netWorthHistory(),
      monthlySpending: this.readRows("SELECT * FROM monthly_spending WHERE month = ? ORDER BY category, name", [validMonth]).map(mapMonthlySpending),
      planCompletions: this.planCompletions(validMonth),
      goalActivities: this.goalActivities(),
      spendingMonths: this.readRows("SELECT DISTINCT month FROM monthly_spending ORDER BY month DESC").map((row) => row.month),
      goals: this.readRows(
        `SELECT goals.id, goals.name, goals.target_minor, goals.saved_minor, goals.archived_at, goals.tracking_mode, goals.funding_year,
                COALESCE((SELECT SUM(current_value_minor) FROM investment_holdings WHERE goal_id = goals.id), 0) AS investment_value_minor,
                COALESCE((SELECT SUM(amount_minor) FROM plan_completions WHERE goal_id = goals.id AND kind = 'goal_progress'), 0) AS plan_progress_minor,
                COALESCE((SELECT SUM(amount_minor) FROM goal_activities WHERE goal_id = goals.id AND kind = 'contribution'), 0) AS contributed_minor,
                COALESCE((SELECT SUM(amount_minor) FROM goal_activities WHERE goal_id = goals.id AND kind = 'spend'), 0) AS spent_minor
         FROM goals ORDER BY goals.sort_order, goals.created_at, goals.name, goals.id`,
      ).map((row) => ({
        id: row.id, name: row.name, target: valueToAmount(row.target_minor), saved: valueToAmount(row.saved_minor),
        archivedAt: row.archived_at || null,
        trackingMode: row.tracking_mode,
        fundingYear: row.funding_year,
        investmentValue: valueToAmount(row.investment_value_minor),
        planProgress: valueToAmount(row.plan_progress_minor),
        activityContributed: valueToAmount(row.contributed_minor),
        activitySpent: valueToAmount(row.spent_minor),
      })),
      investments: this.readRows("SELECT id, name, type, frequency, contribution_minor, contributed_minor FROM investment_plans ORDER BY created_at, name").map((row) => ({
        id: row.id, name: row.name, type: row.type, frequency: row.frequency,
        contribution: valueToAmount(row.contribution_minor), contributed: valueToAmount(row.contributed_minor),
      })),
      holdings,
      transactions,
      savingsTargets,
      savingsTargetDefaults: this.getSavingsTargetDefaults(),
      month: validMonth,
      salaryReceived: valueToAmount(monthRecord?.salary_received_minor || 0),
      extraMoney: this.extraMoney(validMonth),
      budgetItems: this.readRows(
        "SELECT * FROM budget_items WHERE month = ? ORDER BY CASE section WHEN 'plan' THEN 0 ELSE 1 END, sort_order, rowid",
        [validMonth],
      ).map(mapBudgetItem),
      months: this.readRows(
        `SELECT month FROM budget_months
         WHERE salary_received_minor > 0
         OR EXISTS (SELECT 1 FROM monthly_extra_money WHERE monthly_extra_money.month = budget_months.month)
         OR EXISTS (SELECT 1 FROM budget_items WHERE budget_items.month = budget_months.month AND section <> 'personal')
         OR EXISTS (SELECT 1 FROM monthly_savings_targets WHERE monthly_savings_targets.month = budget_months.month)
         ORDER BY month DESC`,
      ).map((row) => row.month),
    };
  }

  getBackup() {
    const monthRows = this.readRows("SELECT month, salary_received_minor FROM budget_months ORDER BY month").map((row) => ({
      month: row.month,
      salaryReceived: valueToAmount(row.salary_received_minor),
      extraMoney: this.extraMoney(row.month),
      items: this.readRows("SELECT * FROM budget_items WHERE month = ? ORDER BY section, sort_order", [row.month]).map((item) => ({
        ...mapBudgetItem(item),
        planned: valueToAmount(item.planned_minor),
        actual: valueToAmount(item.actual_minor),
      })),
      savingsTargets: this.readRows(
        "SELECT *, COALESCE(manual_saved_minor, 0) AS contributed_minor FROM monthly_savings_targets WHERE month = ? ORDER BY sort_order, name",
        [row.month],
      ).map(mapSavingsTarget),
    }));
    return {
      app: "Ledgerly",
      version: 22,
      exportedAt: new Date().toISOString(),
      netWorthHistory: this.netWorthHistory(),
      monthlySpending: this.readRows("SELECT * FROM monthly_spending ORDER BY month, category, name").map(mapMonthlySpending),
      planCompletions: this.readRows("SELECT DISTINCT month FROM plan_completions ORDER BY month").flatMap((row) => this.planCompletions(row.month)),
      goalActivities: this.goalActivities().filter((entry) => entry.source === "manual"),
      profile: this.getProfile(),
      emergencySavings: this.getEmergencySavings(),
      savingsTargetDefaults: this.getSavingsTargetDefaults(),
      accounts: this.accountBalances().map(({ currentBalance, savingsSetAside, ...account }) => account),
      goals: this.readRows("SELECT id, name, target_minor, saved_minor, archived_at, tracking_mode, funding_year, sort_order FROM goals ORDER BY sort_order, created_at, name, id").map((row) => ({
        id: row.id, name: row.name, target: valueToAmount(row.target_minor), saved: valueToAmount(row.saved_minor),
        archivedAt: row.archived_at || null,
        trackingMode: row.tracking_mode, fundingYear: row.funding_year, sortOrder: row.sort_order,
      })),
      investments: this.readRows("SELECT id, name, type, frequency, contribution_minor, contributed_minor FROM investment_plans").map((row) => ({
        id: row.id, name: row.name, type: row.type, frequency: row.frequency,
        contribution: valueToAmount(row.contribution_minor), contributed: valueToAmount(row.contributed_minor),
      })),
      holdings: this.readRows(
        `SELECT investment_holdings.*, accounts.name AS account_name, goals.name AS goal_name, goals.archived_at AS goal_archived_at
         FROM investment_holdings
         LEFT JOIN accounts ON accounts.id = investment_holdings.account_id
         LEFT JOIN goals ON goals.id = investment_holdings.goal_id
         ORDER BY investment_holdings.type, investment_holdings.name`,
      ).map(mapHolding),
      transactions: this.readRows("SELECT * FROM transactions").map(mapTransaction),
      cardStatements: this.listCardStatements(),
      merchantCategoryRules: this.getMerchantCategoryRules(),
      months: monthRows,
    };
  }

  restoreBackup(input) {
    const backup = input?.data && typeof input.data === "object" ? input.data : input;
    object(backup, "Backup");
    const collections = ["accounts", "goals", "investments", "holdings", "transactions", "months", "cardStatements", "merchantCategoryRules", "netWorthHistory", "monthlySpending", "planCompletions", "goalActivities"];
    for (const collection of collections) {
      if (backup[collection] !== undefined && !Array.isArray(backup[collection])) fail(`Backup ${collection} data is invalid.`);
    }
    const accounts = backup.accounts || [];
    const goals = backup.goals || [];
    const investments = backup.investments || [];
    const holdings = backup.holdings || [];
    const transactions = backup.transactions || [];
    const months = backup.months || [];
    const cardStatements = backup.cardStatements || [];
    const merchantCategoryRules = backup.merchantCategoryRules || [];
    const savingsTargetDefaults = backup.savingsTargetDefaults === undefined
      ? null
      : this._normalizeSavingsTargetDefaults(backup.savingsTargetDefaults);
    const profile = backup.profile && typeof backup.profile === "object" ? backup.profile : null;
    const recordId = (record) => record?.id && /^[\w-]{1,128}$/.test(record.id) ? record.id : randomUUID();
    this.mutate(() => {
      this.run("DELETE FROM plan_completions");
      this.run("DELETE FROM goal_activities");
      this.run("DELETE FROM monthly_extra_money");
      this.run("DELETE FROM monthly_spending");
      for (const entry of backup.monthlySpending || []) this._insertMonthlySpending(entry, recordId(entry));
      this.run("DELETE FROM net_worth_snapshots");
      for (const snapshot of backup.netWorthHistory || []) {
        object(snapshot, "Net worth snapshot");
        this.run("INSERT OR REPLACE INTO net_worth_snapshots (snapshot_date, net_worth_minor) VALUES (?, ?)",
          [date(snapshot.date), minorUnits(snapshot.netWorth, "Net worth", { allowNegative: true })]);
      }
      this.run("DELETE FROM credit_card_statements");
      this.run("DELETE FROM merchant_category_rules");
      this.run("DELETE FROM transactions");
      this.run("DELETE FROM investment_holdings");
      this.run("DELETE FROM budget_items");
      this.run("DELETE FROM budget_months");
      this.run("DELETE FROM goals");
      this.run("DELETE FROM investment_plans");
      this.run("DELETE FROM accounts");
      for (const account of accounts) this._insertAccount(account, recordId(account));
      for (const goal of goals) this._insertGoal(goal, recordId(goal));
      this.run("DELETE FROM app_meta WHERE key = 'emergency_savings'");
      if (backup.emergencySavings !== undefined) this._storeEmergencySavings(backup.emergencySavings);
      for (const entry of backup.goalActivities || []) this._insertGoalActivity(entry, recordId(entry));
      for (const plan of investments) this._insertInvestment(plan, recordId(plan));
      for (const holding of holdings) this._insertHolding(holding, recordId(holding));
      for (const rule of merchantCategoryRules) {
        object(rule, "Merchant category rule");
        const merchantKey = text(rule.merchantKey, "Merchant key", 120);
        const merchantName = text(rule.merchantName, "Merchant name", 120);
        const category = text(rule.category, "Transaction category", 40);
        if (!CARD_CATEGORIES.has(category)) fail("Backup contains an invalid merchant category.");
        this.run(
          "INSERT OR REPLACE INTO merchant_category_rules (merchant_key, merchant_name, category, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)",
          [merchantKey, merchantName, category],
        );
      }
      for (const statement of cardStatements) {
        this._insertCardStatement(statement, recordId(statement), { applyRules: false });
      }
      for (const sheet of months) {
        object(sheet, "Monthly sheet");
        month(sheet.month);
        if (!Array.isArray(sheet.items)) fail("Monthly sheet rows are invalid.");
        if (sheet.savingsTargets !== undefined && !Array.isArray(sheet.savingsTargets)) {
          fail("Monthly savings targets are invalid.");
        }
        const salaryReceived = sheet.salaryReceived === undefined
          ? 0
          : minorUnits(sheet.salaryReceived, "Salary received");
        this.run("INSERT OR IGNORE INTO budget_months (month, created_at) VALUES (?, CURRENT_TIMESTAMP)", [sheet.month]);
        this.run("UPDATE budget_months SET salary_received_minor = ? WHERE month = ?", [salaryReceived, sheet.month]);
        if (sheet.extraMoney !== undefined && !Array.isArray(sheet.extraMoney)) fail("Monthly additional money is invalid.");
        for (const entry of sheet.extraMoney || []) this._insertExtraMoney(entry, recordId(entry), sheet.month, { restoring: true });
        for (const item of sheet.items) this._insertBudgetItem(item, recordId(item), sheet.month, { allowArchivedLinks: true });
        for (const target of sheet.savingsTargets || []) {
          this._insertSavingsTarget(target, recordId(target), sheet.month);
        }
      }
      for (const transaction of transactions) this._insertTransaction(transaction, recordId(transaction));
      for (const action of backup.planCompletions || []) {
        object(action, "Plan action");
        if (!["new_holding", "existing_holding", "loan_payment", "goal_progress"].includes(action.kind)) fail("Invalid plan action.");
        const itemId = action.budgetItemId ? id(action.budgetItemId) : null;
        const holdingId = action.holdingId ? id(action.holdingId) : null;
        const sourceId = action.sourceAccountId ? id(action.sourceAccountId) : null;
        const goalId = action.goalId ? id(action.goalId) : null;
        if (itemId && !this.readOne("SELECT id FROM budget_items WHERE id = ?", [itemId])) fail("Plan action row not found.");
        if (holdingId && !this.readOne("SELECT id FROM investment_holdings WHERE id = ?", [holdingId])) fail("Plan action holding not found.");
        if (sourceId && !this.readOne("SELECT id FROM accounts WHERE id = ?", [sourceId])) fail("Plan action account not found.");
        if (goalId && !this.readOne("SELECT id FROM goals WHERE id = ?", [goalId])) fail("Plan action goal not found.");
        if (action.kind === "goal_progress" && !goalId) fail("Plan action goal is required.");
        this.run(`INSERT INTO plan_completions (id, budget_item_id, month, label, kind, amount_minor, action_date, holding_id, source_account_id, goal_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
        [recordId(action), itemId, month(action.month), text(action.label, "Plan action name"), action.kind,
          minorUnits(action.amount, "Amount", { positive: true }), date(action.date), holdingId, sourceId, goalId]);
      }
      if (savingsTargetDefaults) this._storeSavingsTargetDefaults(savingsTargetDefaults);
      if (profile) {
        const displayName = text(profile.displayName, "Display name", 80);
        const currency = text(profile.currency || "INR", "Currency", 3).toUpperCase();
        if (!CURRENCIES.has(currency)) fail("Backup contains an unsupported currency.");
        this.run("UPDATE profile SET display_name = ?, currency = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1", [displayName, currency]);
      }
    });
  }

  migrationComplete() {
    return Boolean(this.readOne("SELECT value FROM app_meta WHERE key = 'legacy_import_complete'"));
  }

  migrateLegacy(input) {
    if (this.migrationComplete()) return { migrated: false, alreadyDone: true };
    const legacy = input?.data && typeof input.data === "object" ? input.data : input;
    if (legacy != null) {
      object(legacy, "Existing browser data");
      for (const collection of ["accounts", "goals", "investments", "transactions"]) {
        if (legacy[collection] !== undefined && !Array.isArray(legacy[collection])) fail(`Existing ${collection} data is invalid.`);
      }
    }
    const collections = ["accounts", "goals", "investment_plans", "transactions"];
    const count = collections.reduce((sum, table) => sum + Number(this.readOne(`SELECT COUNT(*) AS count FROM ${table}`).count), 0);
    this.mutate(() => {
      if (legacy && count === 0) {
        const accountIds = new Set();
        for (const account of legacy.accounts || []) {
          const recordId = account.id && /^[\w-]{1,128}$/.test(account.id) ? account.id : randomUUID();
          this._insertAccount(account, recordId);
          accountIds.add(recordId);
        }
        for (const goal of legacy.goals || []) {
          this._insertGoal(goal, goal.id && /^[\w-]{1,128}$/.test(goal.id) ? goal.id : randomUUID());
        }
        for (const plan of legacy.investments || []) {
          this._insertInvestment(plan, plan.id && /^[\w-]{1,128}$/.test(plan.id) ? plan.id : randomUUID());
        }
        for (const transaction of legacy.transactions || []) {
          const compatible = {
            ...transaction,
            accountId: accountIds.has(transaction.accountId) ? transaction.accountId : null,
            type: transaction.type === "income" ? "income" : "expense",
          };
          this._insertTransaction(compatible, transaction.id && /^[\w-]{1,128}$/.test(transaction.id) ? transaction.id : randomUUID());
        }
      }
      this.run("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('legacy_import_complete', '1')");
    });
    return { migrated: Boolean(legacy && count === 0), alreadyDone: false };
  }
}

async function openDatabase(databasePath) {
  const initSqlJs = require("sql.js");
  const SQL = await initSqlJs({ locateFile: () => require.resolve("sql.js/dist/sql-wasm.wasm") });
  return new FinanceDatabase(SQL, databasePath);
}

module.exports = { FinanceDatabase, openDatabase, fail, month };

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const ACCOUNT_TYPES = new Set(["Checking", "Savings", "Cash", "Credit card", "Investment", "Other"]);
const CURRENCIES = new Set(["INR", "USD", "EUR", "GBP", "CAD", "AUD", "JPY"]);
const SECTIONS = new Set(["plan", "personal", "credit_card"]);
const HOLDING_TYPES = new Set(["Stocks", "Mutual funds", "Fixed deposit", "Gold", "ESPP", "Other"]);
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

function mapAccount(row, balance) {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    institution: row.institution,
    purpose: row.purpose || "General savings",
    startingBalance: valueToAmount(row.opening_balance_minor),
    currentBalance: valueToAmount(balance),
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
    investmentDate: row.investment_date || "",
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
  }

  close() {
    this.db.close();
  }

  persist() {
    if (this.databasePath === ":memory:") return;
    const temporaryPath = `${this.databasePath}.tmp`;
    const bytes = Buffer.from(this.db.export());
    try {
      fs.writeFileSync(temporaryPath, bytes, { mode: 0o600 });
      fs.renameSync(temporaryPath, this.databasePath);
      fs.chmodSync(this.databasePath, 0o600);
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
    const snapshot = this.db.export();
    this.db.run("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.run("COMMIT");
      this.persist();
      return result;
    } catch (error) {
      try { this.db.run("ROLLBACK"); } catch {}
      if (this.databasePath !== ":memory:") {
        this.db.close();
        this.db = new this.SQL.Database(snapshot);
        this.db.run("PRAGMA foreign_keys = ON");
      }
      throw error;
    }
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
    const institution = optionalText(input.institution, "Institution");
    const purpose = text(input.purpose ?? "General savings", "Account purpose", 30);
    if (!["General savings", "Monthly spending", "Annual reserve"].includes(purpose)) fail("Choose a valid account purpose.");
    const startingBalance = minorUnits(input.startingBalance ?? 0, "Starting balance");
    this.run(
      "INSERT INTO accounts (id, name, type, institution, purpose, opening_balance_minor, created_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)",
      [recordId, name, type, institution, purpose, startingBalance],
    );
    return recordId;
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
    const institution = optionalText(input.institution ?? existing.institution, "Institution");
    const purpose = text(input.purpose ?? existing.purpose ?? "General savings", "Account purpose", 30);
    if (!["General savings", "Monthly spending", "Annual reserve"].includes(purpose)) fail("Choose a valid account purpose.");
    const startingBalance = minorUnits(input.startingBalance ?? valueToAmount(existing.opening_balance_minor), "Starting balance");
    this.mutate(() => this.run(
      "UPDATE accounts SET name = ?, type = ?, institution = ?, purpose = ?, opening_balance_minor = ? WHERE id = ?",
      [name, type, institution, purpose, startingBalance, recordId],
    ));
    return this.accountBalances().find((account) => account.id === recordId);
  }

  deleteAccount(recordId) {
    this.mutate(() => {
      const found = this.readOne("SELECT id FROM accounts WHERE id = ?", [id(recordId)]);
      if (!found) fail("Account not found.", 404);
      const usage = this.readOne("SELECT id FROM transactions WHERE account_id = ? OR destination_account_id = ? LIMIT 1", [recordId, recordId]);
      if (usage) fail("This account has transactions. Remove or reassign them before deleting the account.", 409);
      this.run("DELETE FROM accounts WHERE id = ?", [recordId]);
    });
  }

  _insertGoal(input, recordId = randomUUID()) {
    object(input, "Goal");
    this.run(
      "INSERT INTO goals (id, name, target_minor, saved_minor, created_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)",
      [recordId, text(input.name, "Goal name"), minorUnits(input.target, "Target"), minorUnits(input.saved ?? 0, "Saved amount")],
    );
    return recordId;
  }

  createGoal(input) {
    let recordId;
    this.mutate(() => { recordId = this._insertGoal(input); });
    return this.readOne("SELECT * FROM goals WHERE id = ?", [recordId]);
  }

  updateGoal(recordId, input) {
    object(input, "Goal");
    const existing = this.readOne("SELECT * FROM goals WHERE id = ?", [id(recordId)]);
    if (!existing) fail("Goal not found.", 404);
    this.mutate(() => this.run(
      "UPDATE goals SET name = ?, target_minor = ?, saved_minor = ? WHERE id = ?",
      [
        text(input.name ?? existing.name, "Goal name"),
        minorUnits(input.target ?? valueToAmount(existing.target_minor), "Target"),
        minorUnits(input.saved ?? valueToAmount(existing.saved_minor), "Saved amount"),
        recordId,
      ],
    ));
    return this.readOne("SELECT * FROM goals WHERE id = ?", [recordId]);
  }

  deleteGoal(recordId) {
    this.mutate(() => {
      if (!this.readOne("SELECT id FROM goals WHERE id = ?", [id(recordId)])) fail("Goal not found.", 404);
      this.run("DELETE FROM goals WHERE id = ?", [recordId]);
    });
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
      `SELECT investment_holdings.*, accounts.name AS account_name, goals.name AS goal_name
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
      `SELECT investment_holdings.*, accounts.name AS account_name, goals.name AS goal_name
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
      this.run("DELETE FROM investment_holdings WHERE id = ?", [recordId]);
    });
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

  _insertBudgetItem(input, recordId = randomUUID(), targetMonth = input.month) {
    object(input, "Monthly row");
    const validMonth = month(targetMonth);
    const section = text(input.section, "Section", 30);
    if (!SECTIONS.has(section)) fail("Choose a valid monthly section.");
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
      "INSERT INTO budget_items (id, month, section, label, planned_minor, actual_minor, amount_minor, completed, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [recordId, validMonth, section, label, previousPlanned, previousActual, amount, completed ? 1 : 0, sortOrder],
    );
    return recordId;
  }

  createBudgetItem(input) {
    if (input?.section === "personal") fail("The Personal section is no longer available.");
    let recordId;
    this.mutate(() => { recordId = this._insertBudgetItem(input); });
    return mapBudgetItem(this.readOne("SELECT * FROM budget_items WHERE id = ?", [recordId]));
  }

  updateBudgetItem(recordId, input) {
    object(input, "Monthly row");
    const existing = this.readOne("SELECT * FROM budget_items WHERE id = ?", [id(recordId)]);
    if (!existing) fail("Monthly row not found.", 404);
    const label = text(input.label ?? input.name ?? existing.label, "Row name", 100);
    const amount = minorUnits(input.amount ?? valueToAmount(existing.amount_minor), "Amount", { allowNegative: existing.section === "plan" });
    const completed = input.completed === undefined ? Boolean(existing.completed) : input.completed;
    if (typeof completed !== "boolean") fail("Done status must be true or false.");
    this.mutate(() => this.run(
      "UPDATE budget_items SET label = ?, amount_minor = ?, completed = ? WHERE id = ?",
      [label, amount, completed ? 1 : 0, recordId],
    ));
    return mapBudgetItem(this.readOne("SELECT * FROM budget_items WHERE id = ?", [recordId]));
  }

  updateBudgetItems(input) {
    object(input, "Monthly sheet changes");
    if (!Array.isArray(input.items) || input.items.length > 500) fail("Monthly sheet changes must be a list of up to 500 rows.");
    const updates = input.items.map((item) => {
      object(item, "Monthly row");
      const recordId = id(item.id);
      const existing = this.readOne("SELECT section FROM budget_items WHERE id = ?", [recordId]);
      if (!existing) fail("A monthly row no longer exists.", 404);
      if (typeof item.completed !== "boolean") fail("Done status must be true or false.");
      return [
        text(item.label ?? item.name, "Row name", 100),
        minorUnits(item.amount, "Amount", { allowNegative: existing.section === "plan" }),
        item.completed ? 1 : 0,
        recordId,
      ];
    });
    if (new Set(updates.map((item) => item[3])).size !== updates.length) fail("A monthly row was included more than once.");
    this.mutate(() => {
      for (const update of updates) {
        this.run("UPDATE budget_items SET label = ?, amount_minor = ?, completed = ? WHERE id = ?", update);
      }
    });
    return { updated: updates.length };
  }

  deleteBudgetItem(recordId) {
    this.mutate(() => {
      if (!this.readOne("SELECT id FROM budget_items WHERE id = ?", [id(recordId)])) fail("Monthly row not found.", 404);
      this.run("DELETE FROM budget_items WHERE id = ?", [recordId]);
    });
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
      if (!source.length && !sourceTargets.length && Number(sourceMonthRow?.salary_received_minor || 0) <= 0) {
        fail(`There is no monthly data to copy from ${validSource}.`, 404);
      }
      this.run("INSERT OR IGNORE INTO budget_months (month, created_at) VALUES (?, CURRENT_TIMESTAMP)", [validTarget]);
      this.run(
        "UPDATE budget_months SET salary_received_minor = ? WHERE month = ?",
        [targetSalary > 0 ? targetSalary : Number(sourceMonthRow?.salary_received_minor || 0), validTarget],
      );
      for (const row of source) {
        this._insertBudgetItem({
          section: row.section,
          label: row.label,
          amount: valueToAmount(row.amount_minor),
          completed: false,
          sortOrder: row.sort_order,
        }, randomUUID(), validTarget);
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

  accountBalances() {
    const accounts = this.readRows("SELECT * FROM accounts ORDER BY created_at, name");
    const transactions = this.readRows("SELECT * FROM transactions");
    return accounts.map((account) => {
      let balance = Number(account.opening_balance_minor);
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
      return mapAccount(account, balance);
    });
  }

  getState(selectedMonth) {
    const validMonth = month(selectedMonth);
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
       `SELECT investment_holdings.*, accounts.name AS account_name, goals.name AS goal_name
        FROM investment_holdings
        LEFT JOIN accounts ON accounts.id = investment_holdings.account_id
        LEFT JOIN goals ON goals.id = investment_holdings.goal_id
        ORDER BY investment_holdings.type, investment_holdings.name`,
    ).map(mapHolding);
    const netWorthMinor = accounts.reduce((total, account) => {
      const amount = Math.round(account.currentBalance * 100);
      return total + (account.type === "Credit card" ? -amount : amount);
    }, 0) + holdings.reduce((total, holding) => total + Math.round(holding.currentValue * 100), 0);
    return {
      profile: this.getProfile(),
      accounts,
      netWorth: valueToAmount(netWorthMinor),
      goals: this.readRows(
        `SELECT goals.id, goals.name, goals.target_minor, goals.saved_minor,
                COALESCE((SELECT SUM(current_value_minor) FROM investment_holdings WHERE goal_id = goals.id), 0) AS investment_value_minor
         FROM goals ORDER BY goals.created_at, goals.name`,
      ).map((row) => ({
        id: row.id, name: row.name, target: valueToAmount(row.target_minor), saved: valueToAmount(row.saved_minor),
        investmentValue: valueToAmount(row.investment_value_minor),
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
      budgetItems: this.readRows(
        "SELECT * FROM budget_items WHERE month = ? ORDER BY CASE section WHEN 'plan' THEN 0 ELSE 1 END, sort_order, rowid",
        [validMonth],
      ).map(mapBudgetItem),
      months: this.readRows(
        `SELECT month FROM budget_months
         WHERE salary_received_minor > 0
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
      version: 10,
      exportedAt: new Date().toISOString(),
      profile: this.getProfile(),
      savingsTargetDefaults: this.getSavingsTargetDefaults(),
      accounts: this.accountBalances().map(({ currentBalance, ...account }) => account),
      goals: this.readRows("SELECT id, name, target_minor, saved_minor FROM goals").map((row) => ({
        id: row.id, name: row.name, target: valueToAmount(row.target_minor), saved: valueToAmount(row.saved_minor),
      })),
      investments: this.readRows("SELECT id, name, type, frequency, contribution_minor, contributed_minor FROM investment_plans").map((row) => ({
        id: row.id, name: row.name, type: row.type, frequency: row.frequency,
        contribution: valueToAmount(row.contribution_minor), contributed: valueToAmount(row.contributed_minor),
      })),
      holdings: this.readRows(
        `SELECT investment_holdings.*, accounts.name AS account_name, goals.name AS goal_name
         FROM investment_holdings
         LEFT JOIN accounts ON accounts.id = investment_holdings.account_id
         LEFT JOIN goals ON goals.id = investment_holdings.goal_id
         ORDER BY investment_holdings.type, investment_holdings.name`,
      ).map(mapHolding),
      transactions: this.readRows("SELECT * FROM transactions").map(mapTransaction),
      months: monthRows,
    };
  }

  restoreBackup(input) {
    const backup = input?.data && typeof input.data === "object" ? input.data : input;
    object(backup, "Backup");
    const collections = ["accounts", "goals", "investments", "holdings", "transactions", "months"];
    for (const collection of collections) {
      if (backup[collection] !== undefined && !Array.isArray(backup[collection])) fail(`Backup ${collection} data is invalid.`);
    }
    const accounts = backup.accounts || [];
    const goals = backup.goals || [];
    const investments = backup.investments || [];
    const holdings = backup.holdings || [];
    const transactions = backup.transactions || [];
    const months = backup.months || [];
    const savingsTargetDefaults = backup.savingsTargetDefaults === undefined
      ? null
      : this._normalizeSavingsTargetDefaults(backup.savingsTargetDefaults);
    const profile = backup.profile && typeof backup.profile === "object" ? backup.profile : null;
    const recordId = (record) => record?.id && /^[\w-]{1,128}$/.test(record.id) ? record.id : randomUUID();
    this.mutate(() => {
      this.run("DELETE FROM transactions");
      this.run("DELETE FROM investment_holdings");
      this.run("DELETE FROM budget_items");
      this.run("DELETE FROM budget_months");
      this.run("DELETE FROM goals");
      this.run("DELETE FROM investment_plans");
      this.run("DELETE FROM accounts");
      for (const account of accounts) this._insertAccount(account, recordId(account));
      for (const goal of goals) this._insertGoal(goal, recordId(goal));
      for (const plan of investments) this._insertInvestment(plan, recordId(plan));
      for (const holding of holdings) this._insertHolding(holding, recordId(holding));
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
        for (const item of sheet.items) this._insertBudgetItem(item, recordId(item), sheet.month);
        for (const target of sheet.savingsTargets || []) {
          this._insertSavingsTarget(target, recordId(target), sheet.month);
        }
      }
      for (const transaction of transactions) this._insertTransaction(transaction, recordId(transaction));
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

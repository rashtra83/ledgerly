const ACCOUNT_TYPES = ["Checking", "Savings", "Cash", "Credit card", "Investment", "Other"];
const ACCOUNT_PURPOSES = ["General savings", "Monthly spending", "Annual reserve"];
const CATEGORIES = ["Food & dining", "Transport", "Bills & utilities", "Shopping", "Health", "Entertainment", "Home", "Travel", "Other"];
const HOLDING_TYPES = ["Stocks", "Mutual funds", "Fixed deposit", "Gold", "ESPP", "Other"];
const SECTIONS = {
  plan: { title: "Plan", rows: "budget-plan-rows", total: "budget-plan-total", empty: "budget-plan-empty" },
  credit_card: { title: "Credit cards", rows: "budget-credit_card-rows", total: "budget-credit_card-total", empty: "budget-credit_card-empty" },
};
const PAGE_PATHS = {
  overview: "/",
  accounts: "/accounts",
  monthly: "/monthly",
  spending: "/spending",
  goals: "/goals",
  investments: "/investments",
  profile: "/profile",
};

const PRIVACY_STORAGE_KEY = "ledgerly-mask-financial-values";
const EYE_OPEN_ICON = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /><circle cx="12" cy="12" r="2.5" stroke="currentColor" stroke-width="1.7" /></svg>';
const EYE_CLOSED_ICON = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 3l18 18M10.6 6.2A10.7 10.7 0 0 1 12 6c6.4 0 10 6 10 6a15.7 15.7 0 0 1-3.1 3.6M6.2 6.2C3.5 8 2 12 2 12s3.6 6 10 6c1 0 1.9-.2 2.8-.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /></svg>';
let financialValuesMasked = localStorage.getItem(PRIVACY_STORAGE_KEY) === "true";
if (financialValuesMasked) document.body.classList.add("values-masked");

let state = null;
let activeMonth = monthFromUrl();
let pageChangeRequest = 0;
let copySourceMonth = "";
let monthChangeRequest = 0;
const dirtyBudgetRows = new Set();
let budgetSaveTimer = null;
let budgetSavePromise = null;
let monthlySalaryDirty = false;
let monthlySalaryRevision = 0;
let monthlySalaryTimer = null;
let monthlySalaryPromise = null;
let toastTimeout;

function currentMonth() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function monthFromUrl() {
  const month = new URLSearchParams(window.location.search).get("month");
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(month || "") ? month : currentMonth();
}

function pageUrl(page) {
  const url = new URL(window.location.href);
  url.pathname = PAGE_PATHS[page];
  if (activeMonth === currentMonth()) url.searchParams.delete("month");
  else url.searchParams.set("month", activeMonth);
  return `${url.pathname}${url.search}${url.hash}`;
}

function syncMonthUrl() {
  const page = pageFromPath();
  window.history.replaceState({ page }, "", pageUrl(page));
}

function currentDate() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function money(amount) {
  const currency = state?.profile?.currency || "INR";
  return new Intl.NumberFormat("en-IN", {
    style: "currency", currency, maximumFractionDigits: 2,
  }).format(Number(amount) || 0);
}

function moneyHtml(amount) {
  return `<span class="money-value">${escapeHtml(money(amount))}</span>`;
}

function setMoney(elementId, amount) {
  document.getElementById(elementId).innerHTML = moneyHtml(amount);
}

function applyPrivacyMode() {
  document.body.classList.toggle("values-masked", financialValuesMasked);
  document.querySelectorAll("[data-privacy-toggle]").forEach((toggle) => {
    toggle.setAttribute("aria-pressed", String(financialValuesMasked));
    toggle.setAttribute("aria-label", financialValuesMasked ? "Show financial values" : "Mask financial values");
    toggle.title = financialValuesMasked ? "Show financial values" : "Mask financial values";
    toggle.innerHTML = financialValuesMasked ? EYE_CLOSED_ICON : EYE_OPEN_ICON;
  });

  document.querySelectorAll(".money-value").forEach((value) => {
    if (financialValuesMasked) value.setAttribute("aria-hidden", "true");
    else value.removeAttribute("aria-hidden");
  });
  document.querySelectorAll('.progress-track[role="progressbar"]').forEach((progress) => {
    if (financialValuesMasked) progress.setAttribute("aria-hidden", "true");
    else progress.removeAttribute("aria-hidden");
  });

  document.querySelectorAll('input[type="number"], input[data-privacy-original-type]').forEach((input) => {
    if (financialValuesMasked && input.type === "number") {
      input.dataset.privacyOriginalType = input.type;
      input.dataset.privacyOriginalReadOnly = String(input.readOnly);
      input.dataset.privacyOriginalValue = input.value;
      input.type = "password";
      input.value = "0000";
      input.readOnly = true;
    } else if (!financialValuesMasked && input.dataset.privacyOriginalType) {
      input.type = input.dataset.privacyOriginalType;
      input.value = input.dataset.privacyOriginalValue;
      input.readOnly = input.dataset.privacyOriginalReadOnly === "true";
      delete input.dataset.privacyOriginalType;
      delete input.dataset.privacyOriginalReadOnly;
      delete input.dataset.privacyOriginalValue;
    }
  });

  const submitButton = document.getElementById("submit-form");
  if (financialValuesMasked) {
    if (submitButton.dataset.privacyOriginalDisabled === undefined) {
      submitButton.dataset.privacyOriginalDisabled = String(submitButton.disabled);
    }
    submitButton.disabled = true;
  } else if (submitButton.dataset.privacyOriginalDisabled !== undefined) {
    submitButton.disabled = submitButton.dataset.privacyOriginalDisabled === "true";
    delete submitButton.dataset.privacyOriginalDisabled;
  }
  document.querySelectorAll("[data-inline-save]").forEach((button) => {
    button.disabled = financialValuesMasked || button.closest("[data-inline-draft]")?.dataset.saving === "true";
  });
}

function setPrivacyMode(masked) {
  financialValuesMasked = masked;
  localStorage.setItem(PRIVACY_STORAGE_KEY, String(masked));
  applyPrivacyMode();
}

function dateLabel(value) {
  if (!value) return "";
  const date = new Date(`${value}T00:00:00`);
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" }).format(date);
}

function monthTransactions() {
  return (state?.transactions || []).filter((item) => String(item.date || "").startsWith(activeMonth));
}

function monthLabel(value) {
  const [year, month] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("en", { month: "long", year: "numeric" })
    .format(new Date(Date.UTC(year, month - 1, 1)));
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers },
  });
  const result = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new Error(result?.error || `Request failed (${response.status}).`);
  return result;
}

async function initialize() {
  syncMonthUrl();
  const migration = await api("/api/migration-status");
  if (!migration.complete) {
    let legacy = null;
    const saved = localStorage.getItem("ledgerly-data-v1");
    if (saved) {
      try {
        legacy = JSON.parse(saved);
      } catch {
        showToast("Old browser data is unreadable. It has not been changed; export it before continuing.");
        throw new Error("Could not read the previous browser data.");
      }
    }
    await api("/api/migrate-legacy", {
      method: "POST",
      body: JSON.stringify({ legacy }),
    });
    if (saved) localStorage.removeItem("ledgerly-data-v1");
  }
  await refreshState();
  activatePage(pageFromPath());
}

async function loadState(monthValue) {
  const nextState = await api(`/api/state?month=${encodeURIComponent(monthValue)}`);
  nextState.budgetItems = nextState.budgetItems.filter((item) => item.section !== "personal");
  return nextState;
}

async function refreshState() {
  state = await loadState(activeMonth);
  render();
}

function hasPendingMonthlyChanges() {
  return dirtyBudgetRows.size > 0 || monthlySalaryDirty;
}

async function saveRequest(url, method, payload, message) {
  if (hasPendingMonthlyChanges()) {
    try {
      await flushMonthlyChanges();
    } catch (error) {
      showToast(`Could not save monthly sheet changes: ${error.message}`);
      return false;
    }
  }
  try {
    await api(url, { method, body: JSON.stringify(payload) });
  } catch (error) {
    console.error("Could not save finance data.", error);
    showToast(error.message);
    return false;
  }
  try {
    await refreshState();
    showToast(message);
    return true;
  } catch (error) {
    console.error("Saved finance data, but could not refresh the view.", error);
    showToast(`${message} Reload the page to refresh the view.`);
    return true;
  }
}

function setInlineDraftSaving(row, saving) {
  if (saving) row.dataset.saving = "true";
  else delete row.dataset.saving;
  row.querySelectorAll("button").forEach((button) => {
    button.disabled = saving;
  });
  if (!saving) applyPrivacyMode();
}

async function saveInlineBudgetDraft(row) {
  if (!row || financialValuesMasked || row.dataset.saving === "true") return;
  const labelInput = row.querySelector("[data-budget-label]");
  const amountInput = row.querySelector("[data-budget-amount]");
  if (!labelInput.reportValidity() || !amountInput.reportValidity()) return;

  const section = row.dataset.budgetDraft;
  const amount = Number(amountInput.value);
  setInlineDraftSaving(row, true);
  const saved = await saveRequest("/api/budget-items", "POST", {
    label: labelInput.value,
    amount,
    section,
    month: row.dataset.month,
    completed: row.querySelector("[data-budget-completed]").checked,
  }, "Row added.");
  if (!saved) {
    setInlineDraftSaving(row, false);
    return;
  }
  if (row.isConnected) {
    row.remove();
    updateBudgetDraftEmptyState(section);
  }
}

async function saveInlineSavingsTargetDraft(row) {
  if (!row || financialValuesMasked || row.dataset.saving === "true") return;
  const nameInput = row.querySelector("[data-target-name]");
  const targetInput = row.querySelector("[data-target-amount]");
  const savedInput = row.querySelector("[data-target-saved]");
  if (!nameInput.reportValidity() || !targetInput.reportValidity() || !savedInput.reportValidity()) return;

  setInlineDraftSaving(row, true);
  const saved = await saveRequest("/api/savings-targets", "POST", {
    name: nameInput.value,
    target: Number(targetInput.value),
    manualSaved: savedInput.value === "" ? null : Number(savedInput.value),
    month: row.dataset.month,
  }, "Savings target added.");
  if (!saved) {
    setInlineDraftSaving(row, false);
    return;
  }
  if (row.isConnected) {
    row.remove();
    updateSavingsTargetEmptyState();
  }
}

function cancelInlineDraft(button) {
  const row = button.closest("[data-inline-draft]");
  if (!row) return;
  const section = row.dataset.budgetDraft;
  const isSavingsTarget = row.hasAttribute("data-savings-target-draft");
  row.remove();
  if (section) updateBudgetDraftEmptyState(section);
  if (isSavingsTarget) updateSavingsTargetEmptyState();
}

function showToast(message) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => toast.classList.remove("show"), 3600);
}

function pageFromPath(pathname = window.location.pathname) {
  const normalizedPath = pathname.replace(/\/+$/, "") || "/";
  return Object.entries(PAGE_PATHS).find(([, path]) => path === normalizedPath)?.[0] || "overview";
}

async function setPage(page, { updateHistory = true } = {}) {
  if (!PAGE_PATHS[page]) page = "overview";
  const requestId = ++pageChangeRequest;
  if (hasPendingMonthlyChanges()) {
    try {
      await flushMonthlyChanges();
    } catch (error) {
      showToast(`Could not save monthly sheet changes: ${error.message}`);
      if (!updateHistory) {
        const activePage = document.querySelector(".page.active")?.id.replace(/^page-/, "") || "overview";
        window.history.replaceState({ page: activePage }, "", pageUrl(activePage));
      }
      return;
    }
  }
  if (requestId !== pageChangeRequest) return;
  activatePage(page, { updateHistory });
}

function activatePage(page, { updateHistory = false } = {}) {
  if (!PAGE_PATHS[page]) page = "overview";
  document.querySelectorAll(".page").forEach((section) => section.classList.toggle("active", section.id === `page-${page}`));
  document.querySelectorAll(".nav-item").forEach((item) => {
    const active = item.dataset.page === page;
    item.classList.toggle("active", active);
    if (active) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  });
  if (updateHistory && window.location.pathname !== PAGE_PATHS[page]) {
    window.history.pushState({ page }, "", pageUrl(page));
  }
  const labels = {
    overview: "Net Worth",
    accounts: "Accounts",
    monthly: "Monthly sheet",
    spending: "Monthly spending",
    goals: "Savings goals",
    investments: "Investments",
    profile: "Profile & settings",
  };
  document.getElementById("breadcrumb-current").textContent = labels[page] || "Net Worth";
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function toggleEmpty(containerId, emptyId, isEmpty) {
  document.getElementById(containerId).hidden = isEmpty;
  document.getElementById(emptyId).hidden = !isEmpty;
}

function profileInitials(name) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "?";
}

function renderProfile() {
  const profile = state.profile;
  document.getElementById("sidebar-name").textContent = profile.displayName;
  document.getElementById("sidebar-currency").textContent = `Personal · ${profile.currency}`;
  document.getElementById("sidebar-avatar").textContent = profileInitials(profile.displayName);
  document.getElementById("breadcrumb-profile").textContent = profile.displayName;
  document.getElementById("profile-display-name").value = profile.displayName;
  document.getElementById("profile-currency").value = profile.currency;
  document.querySelectorAll(".summary-strip [data-currency]").forEach((node) => {
    const symbol = new Intl.NumberFormat("en", { style: "currency", currency: profile.currency })
      .formatToParts(0).find((part) => part.type === "currency")?.value || profile.currency;
    node.textContent = `${profile.currency} · ${symbol}`;
  });
}

function accountIcon(type) {
  return ({ Checking: "▣", Savings: "◉", Cash: "◌", "Credit card": "▤", Investment: "↗", Other: "▧" })[type] || "▧";
}

function renderAccounts() {
  const accounts = state.accounts;
  const accountHtml = accounts.map((account) => `
    <div class="account-row">
      <span class="account-icon">${accountIcon(account.type)}</span>
      <div class="account-row-copy"><strong>${escapeHtml(account.name)}</strong><span>${escapeHtml([account.institution || account.type, account.purpose !== "General savings" ? account.purpose : ""].filter(Boolean).join(" · "))}</span></div>
      <strong class="account-row-amount">${moneyHtml(account.currentBalance)}</strong>
    </div>`).join("");
  document.getElementById("overview-accounts").innerHTML = accountHtml;
  toggleEmpty("overview-accounts", "overview-accounts-empty", accounts.length === 0);
  document.getElementById("account-count").textContent = accounts.length;
  setMoney("total-balance", state.netWorth);
  document.getElementById("balance-caption").textContent = `Across ${accounts.length} ${accounts.length === 1 ? "account" : "accounts"}`;
  const composition = accounts.reduce((totals, account) => {
    if (account.type === "Credit card") totals.debt += account.currentBalance;
    else if (account.type === "Investment") totals.investments += account.currentBalance;
    else if (account.purpose === "Annual reserve") totals.reserves += account.currentBalance;
    else if (["Checking", "Savings", "Cash"].includes(account.type)) totals.cash += account.currentBalance;
    else totals.other += account.currentBalance;
    return totals;
  }, { cash: 0, reserves: 0, investments: 0, other: 0, debt: 0 });
  composition.investments += state.holdings.reduce((sum, holding) => sum + holding.currentValue, 0);
  setMoney("net-worth-cash", composition.cash);
  setMoney("net-worth-reserves", composition.reserves);
  setMoney("net-worth-investments", composition.investments);
  setMoney("net-worth-other", composition.other);
  setMoney("net-worth-debt", composition.debt);
  setMoney("accounts-total", state.netWorth);
  document.getElementById("accounts-number").textContent = accounts.length;
  document.querySelector("#page-accounts [data-currency]").textContent = state.profile.currency;
  document.getElementById("accounts-grid").innerHTML = accounts.map((account) => `
    <article class="account-card">
      <div class="account-card-top"><span class="account-icon">${accountIcon(account.type)}</span>
        <div class="card-actions">
          <button class="remove-button" data-edit="account" data-id="${escapeHtml(account.id)}" aria-label="Edit ${escapeHtml(account.name)}" title="Edit account">✎</button>
          <button class="remove-button" data-remove="account" data-id="${escapeHtml(account.id)}" aria-label="Remove ${escapeHtml(account.name)}" title="Remove account">×</button>
        </div>
      </div>
      <h3>${escapeHtml(account.name)}</h3><p>${escapeHtml([account.institution || account.type, account.purpose !== "General savings" ? account.purpose : ""].filter(Boolean).join(" · "))}</p>
      <div class="account-card-balance">${moneyHtml(account.currentBalance)}${account.type === "Credit card" ? '<span class="balance-caption"> owed</span>' : ""}</div>
      <p class="account-opening">Starting balance ${moneyHtml(account.startingBalance)}</p>
    </article>`).join("");
  toggleEmpty("accounts-grid", "accounts-empty", accounts.length === 0);
}

function goalMarkup(goal, detailed) {
  const investmentValue = goal.investmentValue || 0;
  const progress = goal.saved + investmentValue;
  const percent = goal.target > 0 ? Math.min(100, Math.round(progress / goal.target * 100)) : 0;
  const linkedHoldings = detailed ? state.holdings.filter((holding) => holding.goalId === goal.id) : [];
  const investmentRows = linkedHoldings.map((holding) => `
    <div class="goal-investment-row">
      <div class="goal-investment-copy"><strong>${escapeHtml(holding.name)}</strong><span>${escapeHtml(holding.type)}${holding.investmentDate ? ` · Started ${escapeHtml(dateLabel(holding.investmentDate))}` : ""}</span></div>
      <strong>${moneyHtml(holding.currentValue)}</strong>
    </div>`).join("");
  const progressSummary = detailed
    ? `<div class="goal-card-foot"><span>${moneyHtml(progress)} progress</span><strong>${moneyHtml(goal.target)} goal</strong><button class="text-link" data-progress="goal" data-id="${escapeHtml(goal.id)}">Add progress</button></div>`
    : `<div class="goal-subline"><span>${moneyHtml(progress)} of ${moneyHtml(goal.target)}</span></div>`;
  return `<div class="${detailed ? "goal-card" : "goal-item"}">
    ${detailed ? `<div class="account-card-top"><span></span><div class="card-actions"><button class="remove-button" data-edit="goal" data-id="${escapeHtml(goal.id)}" aria-label="Edit ${escapeHtml(goal.name)}" title="Edit goal">✎</button><button class="remove-button" data-remove="goal" data-id="${escapeHtml(goal.id)}" aria-label="Remove ${escapeHtml(goal.name)}" title="Remove goal">×</button></div></div>` : ""}
    <div class="goal-item-heading"><strong>${escapeHtml(goal.name)}</strong>${detailed ? `<span>${percent}%</span>` : ""}</div>
    <div class="progress-track"><div class="progress-fill" style="width:${percent}%"></div></div>
    ${progressSummary}
    ${detailed && goal.saved > 0 ? `<div class="goal-progress-breakdown">${moneyHtml(goal.saved)} other savings</div>` : ""}
    ${detailed ? `<div class="goal-investments">
      <div class="goal-investments-heading"><strong>Investments</strong><span>${linkedHoldings.length}</span></div>
      ${investmentRows || '<p class="goal-investments-empty">No linked investments</p>'}
    </div>` : ""}
  </div>`;
}

function renderGoals() {
  document.getElementById("goals-grid").innerHTML = state.goals.map((goal) => goalMarkup(goal, true)).join("");
  toggleEmpty("goals-grid", "goals-empty", state.goals.length === 0);
  document.getElementById("overview-goals").innerHTML = state.goals.slice(0, 3).map((goal) => goalMarkup(goal, false)).join("");
  toggleEmpty("overview-goals", "overview-goals-empty", state.goals.length === 0);
  const saved = state.goals.reduce((sum, goal) => sum + goal.saved + (goal.investmentValue || 0), 0);
  const target = state.goals.reduce((sum, goal) => sum + goal.target, 0);
  document.getElementById("goal-summary").innerHTML = `
    <div><span>TOTAL PROGRESS</span><strong>${moneyHtml(saved)}</strong></div>
    <div><span>GOAL TARGETS</span><strong>${moneyHtml(target)}</strong></div>
    <div><span>ACTIVE GOALS</span><strong>${state.goals.length}</strong></div>`;
}

function savingsTargetMarkup(target, editable = false) {
  const percent = target.target > 0 ? Math.min(100, Math.round(target.contributed / target.target * 100)) : 0;
  const remaining = Math.max(0, target.target - target.contributed);
  const progressText = remaining > 0 ? `${moneyHtml(remaining)} remaining` : "Target reached";
  return `<div class="savings-target-row ${editable ? "savings-target-editable" : ""}">
    <div class="savings-target-copy">
      <div class="savings-target-heading"><strong>${escapeHtml(target.name)}</strong><span>${moneyHtml(target.contributed)} / ${moneyHtml(target.target)}</span></div>
      <div class="progress-track" role="progressbar" aria-label="${escapeHtml(target.name)} progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><div class="progress-fill" style="width:${percent}%"></div></div>
      <span class="savings-target-remaining">${progressText}</span>
    </div>
    ${editable ? `<div class="card-actions"><button class="remove-button" data-edit="savings-target" data-id="${escapeHtml(target.id)}" aria-label="Edit ${escapeHtml(target.name)}" title="Edit target">✎</button><button class="remove-button" data-remove="savings-target" data-id="${escapeHtml(target.id)}" aria-label="Remove ${escapeHtml(target.name)}" title="Remove target">×</button></div>` : ""}
  </div>`;
}

function savingsTargetDraftMarkup(month) {
  return `<div class="savings-inline-draft" data-inline-draft data-savings-target-draft data-month="${escapeHtml(month)}">
    <input class="inline-draft-input" data-inline-draft-input data-target-name type="text" maxlength="100" required placeholder="Target name" aria-label="Savings target name" />
    <input class="inline-draft-input" data-inline-draft-input data-target-amount type="number" min="0.01" step="0.01" required placeholder="Target amount" aria-label="Target amount" />
    <input class="inline-draft-input" data-inline-draft-input data-target-saved type="number" min="0" step="0.01" placeholder="Saved so far (optional)" aria-label="Amount saved so far (optional)" />
    <div class="savings-inline-actions">
      <button class="button button-primary button-small" type="button" data-inline-save data-save-savings-target>Save</button>
      <button class="button button-outline button-small" type="button" data-cancel-inline-draft>Cancel</button>
    </div>
  </div>`;
}

function beginSavingsTargetDraft() {
  const list = document.getElementById("monthly-savings-list");
  const existing = list.querySelector("[data-savings-target-draft]");
  if (existing) {
    existing.querySelector("[data-target-name]").focus();
    return;
  }
  list.insertAdjacentHTML("beforeend", savingsTargetDraftMarkup(activeMonth));
  document.getElementById("monthly-savings-empty").hidden = true;
  applyPrivacyMode();
  list.querySelector("[data-target-name]").focus();
}

function updateSavingsTargetEmptyState() {
  const hasTargets = state.savingsTargets.some((target) => target.month === activeMonth);
  const hasDraft = document.querySelector("[data-savings-target-draft]");
  document.getElementById("monthly-savings-empty").hidden = hasTargets || Boolean(hasDraft);
}

function renderSavingsTargets() {
  const targets = state.savingsTargets.filter((target) => target.month === activeMonth);
  const loadDefaultsButton = document.getElementById("load-savings-defaults");
  loadDefaultsButton.disabled = state.savingsTargetDefaults.length === 0;
  loadDefaultsButton.title = loadDefaultsButton.disabled ? "Add a default target first." : "";
  const clearButton = document.querySelector('[data-clear-month-section="savings"]');
  clearButton.disabled = targets.length === 0;
  clearButton.title = targets.length ? `Clear ${targets.length} savings targets for ${monthLabel(activeMonth)}` : "No savings targets to clear.";
  const targetTotal = targets.reduce((sum, target) => sum + target.target, 0);
  const contributedTotal = targets.reduce((sum, target) => sum + target.contributed, 0);
  const remainingTotal = Math.max(0, targetTotal - contributedTotal);
  const monthName = monthLabel(activeMonth);

  document.getElementById("overview-savings-month").textContent = `${monthName} · manual amount or linked transfers`;
  document.getElementById("overview-savings-summary").innerHTML = targets.length
    ? `<strong>${moneyHtml(contributedTotal)}</strong><span>saved of ${moneyHtml(targetTotal)} target · ${moneyHtml(remainingTotal)} remaining</span>`
    : "";
  document.getElementById("overview-savings-list").innerHTML = targets
    .map((target) => savingsTargetMarkup(target)).join("");
  toggleEmpty("overview-savings-list", "overview-savings-empty", targets.length === 0);
  document.getElementById("overview-savings-summary").hidden = targets.length === 0;

  const monthlySummary = document.getElementById("monthly-savings-summary");
  monthlySummary.innerHTML = targets.length
    ? `<div><span>TARGET</span><strong>${moneyHtml(targetTotal)}</strong></div><div><span>SAVED SO FAR</span><strong>${moneyHtml(contributedTotal)}</strong></div><div><span>REMAINING</span><strong>${moneyHtml(remainingTotal)}</strong></div>`
    : "";
  monthlySummary.hidden = targets.length === 0;
  document.getElementById("monthly-savings-list").innerHTML = targets
    .map((target) => savingsTargetMarkup(target, true)).join("");
  document.getElementById("monthly-savings-empty").hidden = targets.length > 0;
}

function budgetDraftMarkup(section) {
  const allowNegative = section === "plan";
  return `<tr class="budget-draft-row" data-inline-draft data-budget-draft="${section}" data-month="${escapeHtml(activeMonth)}">
    <td><input class="budget-cell-input budget-label-input" data-inline-draft-input data-budget-label type="text" maxlength="100" required placeholder="Row name" aria-label="${escapeHtml(SECTIONS[section].title)} row name" /></td>
    <td><input class="budget-cell-input budget-amount-input" data-inline-draft-input data-budget-amount type="number" min="${allowNegative ? "-1000000000000" : "0"}" step="0.01" required placeholder="Amount" aria-label="Amount" /></td>
    <td class="budget-completed-cell"><input class="budget-cell-input" data-budget-completed type="checkbox" aria-label="Mark row as done" /></td>
    <td class="budget-row-actions">
      <div class="budget-draft-actions">
        <button class="budget-draft-save" type="button" data-inline-save data-save-budget-row title="Save row" aria-label="Save row">✓</button>
        <button class="budget-draft-cancel" type="button" data-cancel-inline-draft title="Cancel adding row" aria-label="Cancel adding row">×</button>
      </div>
    </td>
  </tr>`;
}

function beginBudgetRow(section) {
  if (!SECTIONS[section]) return;
  const rows = document.getElementById(SECTIONS[section].rows);
  const existing = rows.querySelector("[data-budget-draft]");
  if (existing) {
    existing.querySelector("[data-budget-label]").focus();
    return;
  }
  rows.insertAdjacentHTML("beforeend", budgetDraftMarkup(section));
  rows.closest("table").hidden = false;
  document.getElementById(SECTIONS[section].empty).hidden = true;
  applyPrivacyMode();
  rows.querySelector("[data-budget-draft] [data-budget-label]").focus();
}

function updateBudgetDraftEmptyState(section) {
  const ids = SECTIONS[section];
  const rows = document.getElementById(ids.rows);
  const hasItems = state.budgetItems.some((item) => item.section === section);
  const hasDraft = Boolean(rows.querySelector("[data-budget-draft]"));
  rows.closest("table").hidden = !hasItems && !hasDraft;
  document.getElementById(ids.empty).hidden = hasItems || hasDraft;
}

function transactionMarkup(item) {
  const source = state.accounts.find((account) => account.id === item.accountId);
  const destination = state.accounts.find((account) => account.id === item.destinationAccountId);
  const savingsTarget = state.savingsTargets.find((target) => target.id === item.savingsTargetId);
  const isIncome = item.type === "income";
  const isTransfer = item.type === "transfer";
  const label = isTransfer
    ? `Transfer${savingsTarget ? ` · ${savingsTarget.name}` : ""}`
    : (isIncome ? "Income" : (item.category || "Expense"));
  const description = item.description || label;
  const endpoints = isTransfer ? `${source?.name || "Account"} → ${destination?.name || "Account"}` : (source?.name || "");
  const sign = isTransfer ? "↔" : (isIncome ? "+" : "−");
  return `<div class="transaction-row">
    <span class="transaction-icon ${isIncome ? "income" : ""}">${sign}</span>
    <div class="transaction-copy"><strong>${escapeHtml(description)}</strong><span>${escapeHtml(label)}${endpoints ? ` · ${escapeHtml(endpoints)}` : ""}</span></div>
    <span class="transaction-date">${dateLabel(item.date)}</span>
    <strong class="transaction-amount ${isIncome ? "income" : ""}">${isIncome ? "+" : (isTransfer ? "" : "−")}${moneyHtml(item.amount)}</strong>
    <div class="card-actions">
      <button class="remove-button" data-edit="transaction" data-id="${escapeHtml(item.id)}" aria-label="Edit transaction" title="Edit transaction">✎</button>
      <button class="remove-button" data-remove="transaction" data-id="${escapeHtml(item.id)}" aria-label="Remove transaction" title="Remove transaction">×</button>
    </div>
  </div>`;
}

function renderTransactions() {
  const selected = monthTransactions().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const spending = selected.filter((item) => item.type === "expense").reduce((sum, item) => sum + item.amount, 0);
  setMoney("month-spending", spending);
  const recent = [...state.transactions].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 5);
  document.getElementById("overview-transactions").innerHTML = recent.map(transactionMarkup).join("");
  toggleEmpty("overview-transactions", "overview-transactions-empty", recent.length === 0);
  setMoney("spending-total", spending);
  const expenseCount = selected.filter((item) => item.type === "expense").length;
  document.getElementById("spending-count").textContent = `${expenseCount} ${expenseCount === 1 ? "expense" : "expenses"} this month`;
  const categories = selected.filter((item) => item.type === "expense").reduce((result, item) => {
    const category = item.category || "Other";
    result[category] = (result[category] || 0) + item.amount;
    return result;
  }, {});
  const rows = Object.entries(categories).sort((a, b) => b[1] - a[1]);
  document.getElementById("category-breakdown").innerHTML = rows.map(([name, amount]) => `
    <div class="category-item"><span class="category-name">${escapeHtml(name)}</span><div class="category-bar"><span style="width:${spending ? Math.round(amount / spending * 100) : 0}%"></span></div><strong class="category-amount">${moneyHtml(amount)}</strong></div>`).join("");
  toggleEmpty("category-breakdown", "category-empty", rows.length === 0);
  document.getElementById("spending-transactions-list").innerHTML = selected.map(transactionMarkup).join("");
  toggleEmpty("spending-transactions-list", "spending-transactions-empty", selected.length === 0);
}

function renderHoldings() {
  const total = state.holdings.reduce((sum, holding) => sum + holding.currentValue, 0);
  document.getElementById("holdings-summary").innerHTML = `
    <div><span>CURRENT VALUE</span><strong>${moneyHtml(total)}</strong></div>
    <div><span>HOLDINGS</span><strong>${state.holdings.length}</strong></div>`;
  document.getElementById("holdings-grid").innerHTML = state.holdings.map((holding) => `
    <article class="investment-card holding-card">
      <div class="investment-card-top"><span class="investment-type">${escapeHtml(holding.type)}</span>
        <div class="card-actions"><button class="remove-button" data-edit="holding" data-id="${escapeHtml(holding.id)}" aria-label="Edit ${escapeHtml(holding.name)}" title="Edit investment">✎</button><button class="remove-button" data-remove="holding" data-id="${escapeHtml(holding.id)}" aria-label="Remove ${escapeHtml(holding.name)}" title="Remove investment">×</button></div>
      </div>
      <h3>${escapeHtml(holding.name)}</h3><p>${holding.accountName ? `Linked to ${escapeHtml(holding.accountName)}` : "No account linked"}</p>
      ${holding.goalName ? `<p class="investment-goal-link">Goal: ${escapeHtml(holding.goalName)}</p>` : ""}
      <div class="investment-amount">${moneyHtml(holding.currentValue)}</div>
      <div class="investment-caption">Current value</div>
      ${holding.investmentDate ? `<p class="investment-date">Started ${escapeHtml(dateLabel(holding.investmentDate))}</p>` : ""}
    </article>`).join("");
  toggleEmpty("holdings-grid", "holdings-empty", state.holdings.length === 0);
}

function renderMonthPickers() {
  const savedYears = state.months.map((value) => Number(value.slice(0, 4)));
  const selectedYear = Number(activeMonth.slice(0, 4));
  const thisYear = new Date().getFullYear();
  const firstYear = Math.min(thisYear - 15, selectedYear, ...savedYears);
  const lastYear = Math.max(thisYear + 15, selectedYear, ...savedYears);
  const years = Array.from({ length: lastYear - firstYear + 1 }, (_, index) => firstYear + index);
  const months = Array.from({ length: 12 }, (_, index) => {
    const number = index + 1;
    return `<option value="${String(number).padStart(2, "0")}">${new Intl.DateTimeFormat("en", { month: "long" }).format(new Date(Date.UTC(2020, index, 1)))}</option>`;
  }).join("");

  document.querySelectorAll("[data-month-picker]").forEach((picker) => {
    picker.querySelector(".month-picker-month").innerHTML = months;
    picker.querySelector(".month-picker-month").value = activeMonth.slice(5, 7);
    picker.querySelector(".month-picker-year").innerHTML = years
      .map((year) => `<option value="${year}">${year}</option>`).join("");
    picker.querySelector(".month-picker-year").value = String(selectedYear);
  });

  const sources = state.months.filter((value) => value !== activeMonth);
  const previous = sources.filter((value) => value < activeMonth).sort().at(-1);
  if (!sources.includes(copySourceMonth)) copySourceMonth = previous || sources[0] || "";
  const sourceSelect = document.getElementById("copy-source-month");
  sourceSelect.innerHTML = sources.length
    ? sources.map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(monthLabel(value))}</option>`).join("")
    : `<option value="">No saved months</option>`;
  sourceSelect.value = copySourceMonth;
}

function renderMonthlyTotals() {
  const allAmount = state.budgetItems.reduce((sum, item) => sum + item.amount, 0);
  const salary = Number(state.salaryReceived || 0);
  const remaining = salary - allAmount;
  const doneCount = state.budgetItems.filter((item) => item.completed).length;
  setMoney("monthly-allocated", allAmount);
  const remainingElement = document.getElementById("monthly-remaining");
  remainingElement.innerHTML = moneyHtml(remaining);
  remainingElement.classList.toggle("negative", remaining < 0);
  document.getElementById("monthly-completed").textContent = `${doneCount} of ${state.budgetItems.length} rows`;
  const copyButton = document.getElementById("copy-month-button");
  const hasTargetData = state.budgetItems.length > 0
    || state.savingsTargets.some((target) => target.month === activeMonth);
  copyButton.disabled = !copySourceMonth || hasTargetData;
  copyButton.title = !copySourceMonth ? "Add rows to another month first." : (hasTargetData ? "This month already has rows or savings targets." : "");
  for (const [section, ids] of Object.entries(SECTIONS)) {
    const items = state.budgetItems.filter((item) => item.section === section);
    const total = items.reduce((sum, item) => sum + item.amount, 0);
    const sectionDone = items.filter((item) => item.completed).length;
    document.getElementById(ids.total).innerHTML = `<tr><th>Total</th><th>${moneyHtml(total)}</th><th>${sectionDone}/${items.length}</th><th></th></tr>`;
  }
  applyPrivacyMode();
}

function setBudgetSaveStatus(message, status) {
  const element = document.getElementById("month-save-status");
  element.textContent = message;
  element.dataset.state = status;
}

function renderMonthlySheet() {
  renderMonthPickers();
  document.getElementById("monthly-summary").innerHTML = `
    <div class="monthly-salary-field">
      <label for="monthly-salary-input">SALARY RECEIVED</label>
      <div class="salary-input-wrap"><span>₹</span><input id="monthly-salary-input" type="number" min="0" step="0.01" value="${Number(state.salaryReceived || 0)}" aria-label="Salary received"></div>
    </div>
    <div><span>ALLOCATED</span><strong id="monthly-allocated"></strong></div>
    <div><span>REMAINING FROM SALARY</span><strong id="monthly-remaining"></strong></div>
    <div><span>COMPLETED</span><strong id="monthly-completed"></strong></div>`;
  for (const [section, ids] of Object.entries(SECTIONS)) {
    const items = state.budgetItems.filter((item) => item.section === section);
    const clearButton = document.querySelector(`[data-clear-month-section="${section}"]`);
    clearButton.disabled = items.length === 0;
    clearButton.title = items.length ? `Clear ${items.length} rows for ${monthLabel(activeMonth)}` : "No rows to clear.";
    document.getElementById(ids.rows).innerHTML = items.map((item) => `
      <tr data-budget-row="${escapeHtml(item.id)}" class="${[item.completed && "budget-row-complete", item.amount < 0 && "budget-row-negative"].filter(Boolean).join(" ")}">
        <td><input class="budget-cell-input budget-label-input" aria-label="${ids.title} row name" maxlength="100" value="${escapeHtml(item.label)}" /></td>
        <td><input class="budget-cell-input budget-amount-input" aria-label="Amount" type="number" ${section === "plan" ? "" : 'min="0"'} step="0.01" value="${item.amount}" /></td>
        <td class="budget-completed-cell"><input class="budget-cell-input budget-completed-input" type="checkbox" aria-label="Mark ${escapeHtml(item.label)} as done" ${item.completed ? "checked" : ""} /></td>
        <td class="budget-row-actions">
          <button class="remove-button" data-remove="budget" data-id="${escapeHtml(item.id)}" aria-label="Remove ${escapeHtml(item.label)}">×</button>
        </td>
      </tr>`).join("");
    document.getElementById(ids.empty).hidden = items.length > 0;
    document.getElementById(ids.rows).closest("table").hidden = items.length === 0;
  }
  renderMonthlyTotals();
  if (!hasPendingMonthlyChanges() && !budgetSavePromise && !monthlySalaryPromise) setBudgetSaveStatus("All changes saved.", "saved");
}

function render() {
  if (!state) return;
  renderProfile();
  renderAccounts();
  renderGoals();
  renderTransactions();
  renderHoldings();
  renderMonthlySheet();
  renderSavingsTargets();
  applyPrivacyMode();
}

function field(name, label, options = {}) {
  const { type = "text", required = true, placeholder = "", value = "", full = false, hint = "", choices, min } = options;
  const fieldId = `field-${name}`;
  const currentValue = type === "date" && name === "date" && !value ? currentDate() : value;
  const control = choices
    ? `<select id="${fieldId}" name="${name}" ${required ? "required" : ""}>${choices.map((choice) => `<option value="${escapeHtml(choice.value ?? choice)}" ${(choice.value ?? choice) === currentValue ? "selected" : ""}>${escapeHtml(choice.label ?? choice)}</option>`).join("")}</select>`
    : `<input id="${fieldId}" name="${name}" type="${type}" ${required ? "required" : ""} ${type === "number" ? `min="${min ?? 0}" step="0.01"` : ""} maxlength="${type === "text" ? 100 : ""}" placeholder="${escapeHtml(placeholder)}" value="${escapeHtml(currentValue)}" />`;
  return `<div class="field ${full ? "full" : ""}"><label for="${fieldId}">${label}</label>${control}${hint ? `<p class="form-hint">${hint}</p>` : ""}</div>`;
}

function accountChoices(selectedId, includeEmpty = true) {
  const items = state.accounts.map((account) => ({ value: account.id, label: `${account.name} · ${account.type}` }));
  if (includeEmpty) items.unshift({ value: "", label: "No account linked" });
  return items.map((item) => `<option value="${escapeHtml(item.value)}" ${item.value === selectedId ? "selected" : ""}>${escapeHtml(item.label)}</option>`).join("");
}

function savingsTargetChoices(targetMonth) {
  return [
    { value: "", label: "Not linked to a savings target" },
    ...state.savingsTargets
      .filter((target) => target.month === targetMonth)
      .map((target) => ({ value: target.id, label: `${target.name} · ${monthLabel(target.month)}` })),
  ];
}

function savingsTargetDefaultEditorRow(item = {}, index = 0) {
  const nameId = `savings-default-name-${index}`;
  const amountId = `savings-default-amount-${index}`;
  return `<div class="savings-default-editor-row">
    <div class="field"><label for="${nameId}">Target name</label><input id="${nameId}" name="defaultName" maxlength="100" required value="${escapeHtml(item.name || "")}" /></div>
    <div class="field"><label for="${amountId}">Monthly amount</label><input id="${amountId}" name="defaultTarget" type="number" min="0.01" step="0.01" required value="${escapeHtml(item.target ?? "")}" /></div>
    <button class="remove-button" type="button" data-remove-savings-default aria-label="Remove default target">×</button>
  </div>`;
}

function openForm(kind, item = null, extra = {}) {
  let title = "";
  let fields = "";
  const accountTypes = ACCOUNT_TYPES;
  if (kind === "account") {
    title = item ? "Edit account" : "Add account";
    fields = `<div class="form-fields">${field("name", "Account name", { value: item?.name || "", placeholder: "e.g. Everyday account" })}${field("type", "Account type", { choices: accountTypes, value: item?.type || accountTypes[0] })}${field("purpose", "How is this account used?", { choices: ACCOUNT_PURPOSES, value: item?.purpose || ACCOUNT_PURPOSES[0] })}${field("institution", "Bank or institution", { required: false, value: item?.institution || "", placeholder: "Optional" })}${field("startingBalance", "Starting balance", { type: "number", value: item?.startingBalance ?? 0, hint: "For Investment accounts, enter uninvested cash only; holdings are counted separately. For credit cards, enter the amount owed." })}</div>`;
  } else if (kind === "goal") {
    title = item ? "Edit savings goal" : "Create a savings goal";
    fields = `<div class="form-fields">${field("name", "What are you saving for?", { value: item?.name || "", placeholder: "e.g. Emergency fund", full: true })}${field("target", "Target amount", { type: "number", value: item?.target ?? "", placeholder: "0" })}${field("saved", "Already saved (excluding linked investments)", { type: "number", value: item?.saved ?? 0 })}<p class="form-hint full">Current values of linked investments are added automatically to goal progress.</p></div>`;
  } else if (kind === "savings-target") {
    title = item ? "Edit monthly savings target" : "Add monthly savings target";
    fields = `<div class="form-fields">${field("name", "Savings target", { value: item?.name || "", placeholder: "e.g. Mutual funds", full: true })}${field("target", "Target amount", { type: "number", min: 0.01, value: item?.target ?? "", placeholder: "0" })}${field("manualSaved", "Amount saved so far", { type: "number", required: false, value: item?.manualSaved ?? "", placeholder: "0", full: true, hint: "Enter your total saved to date. This replaces transfer-based progress; leave blank to use linked transfers." })}<input type="hidden" name="month" value="${escapeHtml(item?.month || extra.month || activeMonth)}" /></div>`;
  } else if (kind === "savings-target-defaults") {
    title = "Edit default savings targets";
    fields = `<div class="savings-default-editor" id="savings-default-editor">${state.savingsTargetDefaults
      .map((target, index) => savingsTargetDefaultEditorRow(target, index)).join("")}</div>
      <button class="button button-outline button-small" type="button" data-add-savings-default>+ Add default</button>
      <p class="form-hint">Changes affect future loads only. Existing monthly targets and amounts stay unchanged.</p>`;
  } else if (kind === "holding") {
    title = item ? "Edit current investment" : "Add current investment";
    const linkedAccounts = [{ value: "", label: "Not linked" }, ...state.accounts.map((account) => ({
      value: account.id, label: `${account.name} · ${account.type}`,
    }))];
    const linkedGoals = [{ value: "", label: "Not linked" }, ...state.goals.map((goal) => ({
      value: goal.id, label: goal.name,
    }))];
    fields = `<div class="form-fields">${field("name", "Investment name", { value: item?.name || "", placeholder: "e.g. Nifty 50 index fund", full: true })}${field("type", "Investment type", { choices: HOLDING_TYPES, value: item?.type || HOLDING_TYPES[0] })}${field("currentValue", "Current value", { type: "number", value: item?.currentValue ?? "", placeholder: "0" })}${field("investmentDate", "Investment start date (optional)", { type: "date", required: false, value: item?.investmentDate || "", hint: "When you bought or opened this investment." })}${field("accountId", "Connected account", { required: false, choices: linkedAccounts, value: item?.accountId || "", full: true })}${field("goalId", "Savings goal (optional)", { required: false, choices: linkedGoals, value: item?.goalId || "", full: true })}<p class="form-hint full">The current value counts toward the linked goal. Keep the goal’s saved amount exclusive of linked investments to avoid double-counting.</p><p class="form-hint full">Keep the linked account balance to cash only; investments are counted separately in net worth.</p></div>`;
  } else if (kind === "transaction") {
    title = item ? "Edit transaction" : "Add transaction";
    const types = ["expense", "income", "transfer"];
    const typeChoices = types.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }));
    const categories = item?.category && !CATEGORIES.includes(item.category) ? [item.category, ...CATEGORIES] : CATEGORIES;
    fields = `<div class="form-fields">
      ${field("type", "Transaction type", { choices: typeChoices, value: item?.type || "expense" })}
      ${field("amount", "Amount", { type: "number", value: item?.amount ?? "", placeholder: "0" })}
      ${field("description", "Description", { value: item?.description || "", placeholder: "e.g. Weekly groceries", full: true })}
      ${field("category", "Category", { choices: categories, value: item?.category || CATEGORIES[0] })}
      ${field("date", "Date", { type: "date", value: item?.date || currentDate() })}
      <div class="field"><label for="field-accountId">From / account</label><select id="field-accountId" name="accountId">${accountChoices(item?.accountId || "", true)}</select></div>
      <div class="field transfer-destination-field"><label for="field-destinationAccountId">Transfer to</label><select id="field-destinationAccountId" name="destinationAccountId">${accountChoices(item?.destinationAccountId || "", false)}</select></div>
      ${field("savingsTargetId", "Savings target (optional)", { required: false, value: item?.savingsTargetId || "", choices: savingsTargetChoices((item?.date || currentDate()).slice(0, 7)), hint: "Link this transfer to count it toward a monthly target.", full: true })}
      <p class="form-hint full">Transfers move money between accounts and are not counted as income or spending.</p>
    </div>`;
  } else if (kind === "budget") {
    title = `Add ${SECTIONS[extra.section]?.title || "monthly"} row`;
    fields = `<div class="form-fields">${field("label", "Row name", { placeholder: "e.g. Rent", full: true })}${field("amount", "Amount", { type: "number", value: 0, min: extra.section === "plan" ? -1_000_000_000_000 : 0 })}<div class="field"><label class="checkbox-label"><input type="checkbox" name="completed" /> Mark as done</label></div><input type="hidden" name="section" value="${escapeHtml(extra.section)}" /><input type="hidden" name="month" value="${escapeHtml(activeMonth)}" /></div>`;
  } else if (kind === "goal-progress") {
    title = "Add to savings progress";
    const investmentValue = item?.investmentValue || 0;
    const savedAmount = item?.saved || 0;
    const target = savedAmount + investmentValue;
    const breakdown = [
      savedAmount > 0 ? `${moneyHtml(savedAmount)} saved` : "",
      investmentValue > 0 ? `${moneyHtml(investmentValue)} invested` : "",
    ].filter(Boolean).join(" + ");
    const progressText = breakdown
      ? `Current progress: ${moneyHtml(target)} (${breakdown})`
      : `Current progress: ${moneyHtml(target)}`;
    fields = `<div class="form-fields"><div class="field full"><label>${escapeHtml(item?.name || "")}</label><p class="form-hint">${progressText}</p></div>${field("amount", "Amount to add to savings", { type: "number", placeholder: "0" })}<input type="hidden" name="id" value="${escapeHtml(item?.id || "")}" /></div>`;
  }
  document.getElementById("dialog-title").textContent = title;
  document.getElementById("form-fields").innerHTML = fields;
  const form = document.getElementById("entry-form");
  form.dataset.kind = kind;
  form.dataset.recordId = item?.id || "";
  document.getElementById("form-dialog").showModal();
  applyPrivacyMode();
  if (kind === "transaction") {
    const typeInput = form.elements.namedItem("type");
    typeInput.addEventListener("change", updateTransferFields);
    form.elements.namedItem("date").addEventListener("change", updateTransferFields);
    updateTransferFields();
  }
}

function updateTransferFields() {
  const form = document.getElementById("entry-form");
  const isTransfer = form.elements.namedItem("type")?.value === "transfer";
  form.querySelector('[name="category"]').closest(".field").hidden = isTransfer;
  form.querySelector(".transfer-destination-field").hidden = !isTransfer;
  const dateValue = form.elements.namedItem("date").value;
  const targetMonth = dateValue.slice(0, 7);
  const targetSelect = form.elements.namedItem("savingsTargetId");
  const selectedTarget = targetSelect.value;
  const targets = state.savingsTargets.filter((target) => target.month === targetMonth);
  targetSelect.innerHTML = savingsTargetChoices(targetMonth)
    .map((choice) => `<option value="${escapeHtml(choice.value)}">${escapeHtml(choice.label)}</option>`).join("");
  targetSelect.value = targets.some((target) => target.id === selectedTarget) ? selectedTarget : "";
  targetSelect.closest(".field").hidden = !isTransfer || targets.length === 0;
}

async function onFormSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  if (form.dataset.kind === "savings-target-defaults") {
    const formData = new FormData(form);
    const names = formData.getAll("defaultName");
    const targets = formData.getAll("defaultTarget");
    const items = names.map((name, index) => ({ name, target: Number(targets[index]) }));
    const saved = await saveRequest(
      "/api/savings-target-defaults",
      "PUT",
      { items },
      "Default savings targets updated.",
    );
    if (saved) document.getElementById("form-dialog").close();
    return;
  }
  const values = Object.fromEntries(new FormData(form).entries());
  const kind = form.dataset.kind;
  const recordId = form.dataset.recordId;
  const isEditing = Boolean(recordId);
  let endpoint = "";
  let payload = values;
  let method = isEditing ? "PUT" : "POST";
  if (kind === "account" || kind === "goal" || kind === "transaction" || kind === "savings-target" || kind === "holding") {
    const resource = kind === "savings-target" ? "savings-targets" : `${kind}s`;
    endpoint = `/api/${resource}${isEditing ? `/${encodeURIComponent(recordId)}` : ""}`;
    if (kind === "transaction") {
      if (values.type !== "transfer") values.destinationAccountId = null;
      if (values.type === "transfer") values.category = "";
      values.savingsTargetId = values.type === "transfer" ? values.savingsTargetId || null : null;
    } else if (kind === "savings-target") {
      payload = {
        ...values,
        target: Number(values.target),
        manualSaved: values.manualSaved === "" ? null : Number(values.manualSaved),
      };
    } else if (kind === "holding") {
      payload = {
        ...values,
        currentValue: Number(values.currentValue),
        accountId: values.accountId || null,
        goalId: values.goalId || null,
        investmentDate: values.investmentDate || null,
      };
    }
  } else if (kind === "budget") {
    endpoint = "/api/budget-items";
    payload.amount = Number(values.amount);
    payload.completed = values.completed === "on";
  } else if (kind === "goal-progress") {
    endpoint = `/api/goals/${encodeURIComponent(values.id)}`;
    const item = state.goals.find((goal) => goal.id === values.id);
    payload = { saved: Number(item?.saved || 0) + Number(values.amount), name: item.name, target: item.target };
  }
  const saved = await saveRequest(endpoint, method, payload, `${isEditing ? "Changes" : "Record"} saved.`);
  if (saved) document.getElementById("form-dialog").close();
}

async function removeItem(kind, recordId) {
  const collections = { account: "accounts", goal: "goals", transaction: "transactions", budget: "budgetItems", "savings-target": "savingsTargets", holding: "holdings" };
  const collection = collections[kind];
  if (!collection) return;
  const item = state[collection].find((entry) => entry.id === recordId);
  if (!item || !window.confirm(`Remove "${item.name || item.label || item.description || "this record"}"?`)) return;
  if (dirtyBudgetRows.size) {
    try {
      await flushBudgetRows();
    } catch (error) {
      showToast(`Could not save monthly sheet changes: ${error.message}`);
      return;
    }
  }
  const resource = { account: "accounts", goal: "goals", transaction: "transactions", budget: "budget-items", "savings-target": "savings-targets", holding: "holdings" }[kind];
  try {
    await api(`/api/${resource}/${encodeURIComponent(recordId)}`, { method: "DELETE" });
    await refreshState();
    showToast("Record removed.");
  } catch (error) {
    showToast(error.message);
  }
}

function openProgressForm(kind, recordId) {
  const item = state.goals.find((entry) => entry.id === recordId);
  if (kind === "goal" && item) openForm("goal-progress", item);
}

function openEditForm(kind, recordId) {
  const collection = { account: state.accounts, goal: state.goals, transaction: state.transactions, "savings-target": state.savingsTargets, holding: state.holdings }[kind];
  const item = collection?.find((entry) => entry.id === recordId);
  if (item) openForm(kind, item);
}

function budgetRowValues(row) {
  return {
    id: row.dataset.budgetRow,
    label: row.querySelector(".budget-label-input").value,
    amount: row.querySelector(".budget-amount-input").value,
    completed: row.querySelector(".budget-completed-input").checked,
  };
}

function sameBudgetRowValues(row, values) {
  const current = budgetRowValues(row);
  return current.label === values.label
    && current.amount === values.amount
    && current.completed === values.completed;
}

function scheduleBudgetSave(delay = 600) {
  clearTimeout(budgetSaveTimer);
  setBudgetSaveStatus("Saving changes automatically…", "pending");
  budgetSaveTimer = setTimeout(() => {
    budgetSaveTimer = null;
    saveBudgetRows().catch((error) => {
      showToast(`Could not save monthly sheet changes: ${error.message}`);
    });
  }, delay);
}

function scheduleMonthlySalarySave(delay = 600) {
  clearTimeout(monthlySalaryTimer);
  setBudgetSaveStatus("Saving changes automatically…", "pending");
  monthlySalaryTimer = setTimeout(() => {
    monthlySalaryTimer = null;
    saveMonthlySalary().catch((error) => {
      showToast(`Could not save salary received: ${error.message}`);
    });
  }, delay);
}

async function flushBudgetRows() {
  clearTimeout(budgetSaveTimer);
  budgetSaveTimer = null;
  while (dirtyBudgetRows.size) {
    clearTimeout(budgetSaveTimer);
    budgetSaveTimer = null;
    await saveBudgetRows();
  }
}

async function flushMonthlyChanges() {
  while (hasPendingMonthlyChanges()) {
    if (dirtyBudgetRows.size) await flushBudgetRows();
    if (monthlySalaryDirty) {
      clearTimeout(monthlySalaryTimer);
      monthlySalaryTimer = null;
      await saveMonthlySalary();
    }
  }
}

async function saveBudgetRows() {
  if (budgetSavePromise) return budgetSavePromise;
  const items = [...dirtyBudgetRows].map((id) => {
    const row = document.querySelector(`[data-budget-row="${CSS.escape(id)}"]`);
    return row ? budgetRowValues(row) : null;
  }).filter(Boolean);
  if (!items.length) {
    dirtyBudgetRows.clear();
    if (!monthlySalaryDirty && !monthlySalaryPromise) setBudgetSaveStatus("All changes saved.", "saved");
    return;
  }

  setBudgetSaveStatus("Saving changes…", "saving");
  let persisted = false;
  budgetSavePromise = (async () => {
    try {
      await api("/api/budget-items", { method: "PUT", body: JSON.stringify({ items }) });
      persisted = true;
      for (const values of items) {
        const row = document.querySelector(`[data-budget-row="${CSS.escape(values.id)}"]`);
        if (!row || !sameBudgetRowValues(row, values)) continue;
        dirtyBudgetRows.delete(values.id);
        const savedItem = state.budgetItems.find((item) => item.id === values.id);
        if (savedItem) {
          savedItem.label = values.label.trim();
          savedItem.amount = Number(values.amount);
          savedItem.completed = values.completed;
        }
      }
      renderMonthlyTotals();
      const pending = hasPendingMonthlyChanges();
      setBudgetSaveStatus(pending ? "Saving newer changes…" : "All changes saved.", pending ? "pending" : "saved");
    } catch (error) {
      console.error("Could not save monthly sheet changes.", error);
      setBudgetSaveStatus("Could not save. Check the row and try again.", "error");
      throw error;
    } finally {
      budgetSavePromise = null;
      if (persisted && dirtyBudgetRows.size) scheduleBudgetSave(0);
    }
  })();
  return budgetSavePromise;
}

async function saveMonthlySalary() {
  if (monthlySalaryPromise) return monthlySalaryPromise;
  if (!monthlySalaryDirty) return;
  const monthBeingSaved = activeMonth;
  const salaryInput = document.getElementById("monthly-salary-input");
  const salaryValue = salaryInput.value;
  const revision = monthlySalaryRevision;
  let persisted = false;
  monthlySalaryPromise = (async () => {
    try {
      const result = await api(`/api/months/${encodeURIComponent(monthBeingSaved)}/salary`, {
        method: "PUT",
        body: JSON.stringify({ salaryReceived: Number(salaryValue) }),
      });
      persisted = true;
      if (activeMonth === monthBeingSaved && monthlySalaryRevision === revision && salaryInput.value === salaryValue) {
        state.salaryReceived = result.salaryReceived;
        monthlySalaryDirty = false;
      }
      renderMonthlyTotals();
      const pending = hasPendingMonthlyChanges();
      setBudgetSaveStatus(pending ? "Saving newer changes…" : "All changes saved.", pending ? "pending" : "saved");
    } catch (error) {
      console.error("Could not save salary received.", error);
      setBudgetSaveStatus("Could not save salary. Check the amount and try again.", "error");
      throw error;
    } finally {
      monthlySalaryPromise = null;
      if (persisted && monthlySalaryDirty) scheduleMonthlySalarySave(0);
    }
  })();
  return monthlySalaryPromise;
}

async function changeActiveMonth(nextMonth) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(nextMonth) || nextMonth === activeMonth) return;
  const requestId = ++monthChangeRequest;
  if (hasPendingMonthlyChanges()) {
    try {
      await flushMonthlyChanges();
    } catch (error) {
      renderMonthPickers();
      showToast(`Could not save monthly sheet changes: ${error.message}`);
      return;
    }
  }
  if (requestId !== monthChangeRequest) return;
  const previousMonth = activeMonth;
  activeMonth = nextMonth;
  try {
    const nextState = await loadState(nextMonth);
    if (requestId !== monthChangeRequest) return;
    state = nextState;
    syncMonthUrl();
    render();
  } catch (error) {
    if (requestId !== monthChangeRequest) return;
    activeMonth = previousMonth;
    syncMonthUrl();
    renderMonthPickers();
    showToast(error.message);
  }
}

async function copySelectedMonth() {
  const sourceMonth = document.getElementById("copy-source-month").value;
  if (!sourceMonth) return;
  if (hasPendingMonthlyChanges()) {
    try {
      await flushMonthlyChanges();
    } catch (error) {
      showToast(`Could not save monthly sheet changes: ${error.message}`);
      return;
    }
  }
  const salaryAlreadySet = Number(state.salaryReceived || 0) > 0;
  try {
    const result = await api(`/api/months/${encodeURIComponent(activeMonth)}/copy`, {
      method: "POST",
      body: JSON.stringify({ sourceMonth }),
    });
    await refreshState();
    const salaryMessage = salaryAlreadySet ? "Your existing salary was kept." : "Salary received was copied.";
    showToast(`${result.items.length} row${result.items.length === 1 ? "" : "s"} and ${result.savingsTargets.length} savings target${result.savingsTargets.length === 1 ? "" : "s"} copied from ${monthLabel(sourceMonth)}. ${salaryMessage} Done status was reset.`);
  } catch (error) {
    showToast(error.message);
  }
}

async function loadDefaultSavingsTargets() {
  if (hasPendingMonthlyChanges()) {
    try {
      await flushMonthlyChanges();
    } catch (error) {
      showToast(`Could not save monthly sheet changes: ${error.message}`);
      return;
    }
  }
  const monthBeingLoaded = activeMonth;
  try {
    const result = await api(
      `/api/months/${encodeURIComponent(monthBeingLoaded)}/load-savings-target-defaults`,
      { method: "POST", body: JSON.stringify({}) },
    );
    await refreshState();
    showToast(result.added
      ? `${result.added} default savings target${result.added === 1 ? "" : "s"} added to ${monthLabel(monthBeingLoaded)}.`
      : `All default savings targets are already in ${monthLabel(monthBeingLoaded)}.`);
  } catch (error) {
    showToast(error.message);
  }
}

async function addDefaultCreditCardRows() {
  if (hasPendingMonthlyChanges()) {
    try {
      await flushMonthlyChanges();
    } catch (error) {
      showToast(`Could not save monthly sheet changes: ${error.message}`);
      return;
    }
  }
  const monthBeingLoaded = activeMonth;
  try {
    const result = await api(
      `/api/months/${encodeURIComponent(monthBeingLoaded)}/load-default-credit-cards`,
      { method: "POST", body: JSON.stringify({}) },
    );
    await refreshState();
    showToast(result.added
      ? `${result.added} credit card row${result.added === 1 ? "" : "s"} added to ${monthLabel(monthBeingLoaded)}.`
      : `All default credit cards are already in ${monthLabel(monthBeingLoaded)}.`);
  } catch (error) {
    showToast(error.message);
  }
}

async function clearMonthlySection(section) {
  const sectionLabels = {
    plan: "Plan allocation rows",
    credit_card: "Credit card rows",
    savings: "Savings targets",
  };
  const monthBeingCleared = activeMonth;
  const count = section === "savings"
    ? state.savingsTargets.filter((target) => target.month === monthBeingCleared).length
    : state.budgetItems.filter((item) => item.section === section).length;
  if (!count) return;
  const impact = section === "savings"
    ? "This also deletes manually saved amounts and unlinks any transfers from these targets. Your default template is kept."
    : "This removes only rows in this section and month.";
  if (!window.confirm(`Clear all ${sectionLabels[section]} for ${monthLabel(monthBeingCleared)}?\n\n${impact} This cannot be undone.`)) return;
  if (hasPendingMonthlyChanges()) {
    try {
      await flushMonthlyChanges();
    } catch (error) {
      showToast(`Could not save monthly sheet changes: ${error.message}`);
      return;
    }
  }
  try {
    const result = await api(
      `/api/months/${encodeURIComponent(monthBeingCleared)}/sections/${encodeURIComponent(section)}`,
      { method: "DELETE" },
    );
    await refreshState();
    showToast(`${result.removed} ${sectionLabels[section].toLowerCase()} cleared for ${monthLabel(monthBeingCleared)}.`);
  } catch (error) {
    showToast(error.message);
  }
}

async function saveProfile(event) {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(event.currentTarget).entries());
  await saveRequest("/api/profile", "POST", values, "Profile updated.");
}

async function exportBackup() {
  try {
    await flushMonthlyChanges();
    const backup = await api("/api/backup");
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `ledgerly-backup-${currentDate()}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
    showToast("Database backup downloaded.");
  } catch (error) {
    showToast(error.message);
  }
}

async function importBackup(file) {
  if (!file) return;
  try {
    const backup = JSON.parse(await file.text());
    if (!window.confirm("Restore this backup? It will replace all finance data in the local database.")) return;
    await flushMonthlyChanges();
    await api("/api/backup", { method: "POST", body: JSON.stringify(backup) });
    await refreshState();
    showToast("Backup restored.");
  } catch (error) {
    console.error("Could not restore finance backup.", error);
    showToast(error.message || "That file could not be restored.");
  }
}

document.querySelectorAll(".nav-item").forEach((link) => link.addEventListener("click", (event) => {
  if (link.tagName === "A") {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
  }
  setPage(link.dataset.page);
}));
window.addEventListener("popstate", async () => {
  const nextPage = pageFromPath();
  const nextMonth = monthFromUrl();
  if (nextMonth !== activeMonth) {
    await changeActiveMonth(nextMonth);
    if (activeMonth !== nextMonth) {
      const activePage = document.querySelector(".page.active")?.id.replace(/^page-/, "") || "overview";
      window.history.replaceState({ page: activePage }, "", pageUrl(activePage));
      return;
    }
  }
  setPage(nextPage, { updateHistory: false });
});
document.addEventListener("click", (event) => {
  const pageLink = event.target.closest("[data-page-link]");
  const formLink = event.target.closest("[data-open-form]");
  const addBudget = event.target.closest("[data-add-budget]");
  const addSavingsTarget = event.target.closest("[data-add-savings-target]");
  const saveBudgetDraft = event.target.closest("[data-save-budget-row]");
  const saveSavingsTargetDraft = event.target.closest("[data-save-savings-target]");
  const cancelDraftButton = event.target.closest("[data-cancel-inline-draft]");
  const removeLink = event.target.closest("[data-remove]");
  const progressLink = event.target.closest("[data-progress]");
  const editLink = event.target.closest("[data-edit]");
  const addSavingsDefault = event.target.closest("[data-add-savings-default]");
  const removeSavingsDefault = event.target.closest("[data-remove-savings-default]");
  const loadSavingsDefaults = event.target.closest("#load-savings-defaults");
  const editSavingsDefaults = event.target.closest("#edit-savings-defaults");
  const addDefaultCardsButton = event.target.closest("#add-default-credit-cards");
  const clearSectionButton = event.target.closest("[data-clear-month-section]");
  if (pageLink) {
    if (pageLink.tagName === "A") event.preventDefault();
    setPage(pageLink.dataset.pageLink);
  }
  if (formLink) openForm(formLink.dataset.openForm);
  if (addBudget) beginBudgetRow(addBudget.dataset.addBudget);
  if (addSavingsTarget) beginSavingsTargetDraft();
  if (saveBudgetDraft) saveInlineBudgetDraft(saveBudgetDraft.closest("[data-budget-draft]"));
  if (saveSavingsTargetDraft) saveInlineSavingsTargetDraft(saveSavingsTargetDraft.closest("[data-savings-target-draft]"));
  if (cancelDraftButton) cancelInlineDraft(cancelDraftButton);
  if (removeLink) removeItem(removeLink.dataset.remove, removeLink.dataset.id);
  if (progressLink) openProgressForm(progressLink.dataset.progress, progressLink.dataset.id);
  if (editLink) openEditForm(editLink.dataset.edit, editLink.dataset.id);
  if (loadSavingsDefaults) loadDefaultSavingsTargets();
  if (editSavingsDefaults) openForm("savings-target-defaults");
  if (addDefaultCardsButton) addDefaultCreditCardRows();
  if (clearSectionButton) clearMonthlySection(clearSectionButton.dataset.clearMonthSection);
  if (addSavingsDefault) {
    const editor = document.getElementById("savings-default-editor");
    let index = editor.querySelectorAll(".savings-default-editor-row").length;
    while (document.getElementById(`savings-default-name-${index}`)) index += 1;
    editor.insertAdjacentHTML("beforeend", savingsTargetDefaultEditorRow({}, index));
    applyPrivacyMode();
    editor.querySelector(".savings-default-editor-row:last-child input").focus();
  }
  if (removeSavingsDefault) removeSavingsDefault.closest(".savings-default-editor-row").remove();
});
document.addEventListener("keydown", (event) => {
  if (!event.target.matches("[data-inline-draft-input]")) return;
  const row = event.target.closest("[data-inline-draft]");
  if (event.key === "Escape") {
    event.preventDefault();
    cancelInlineDraft(row);
  } else if (event.key === "Enter") {
    event.preventDefault();
    if (row.hasAttribute("data-budget-draft")) saveInlineBudgetDraft(row);
    else saveInlineSavingsTargetDraft(row);
  }
});
document.addEventListener("input", (event) => {
  const salaryInput = event.target.closest("#monthly-salary-input");
  if (salaryInput) {
    const salary = Number(salaryInput.value);
    if (Number.isFinite(salary) && salary >= 0) state.salaryReceived = salary;
    monthlySalaryDirty = true;
    monthlySalaryRevision += 1;
    renderMonthlyTotals();
    scheduleMonthlySalarySave();
    return;
  }
  const input = event.target.closest(".budget-cell-input");
  if (!input) return;
  const row = input.closest("[data-budget-row]");
  if (row) {
    row.classList.toggle("budget-row-complete", row.querySelector(".budget-completed-input").checked);
    const values = budgetRowValues(row);
    const item = state.budgetItems.find((entry) => entry.id === values.id);
    const amount = Number(values.amount);
    row.classList.toggle("budget-row-negative", Number.isFinite(amount) && amount < 0);
    if (item) {
      item.label = values.label;
      if (Number.isFinite(amount) && (amount >= 0 || item.section === "plan")) item.amount = amount;
      item.completed = values.completed;
    }
    dirtyBudgetRows.add(values.id);
    renderMonthlyTotals();
    scheduleBudgetSave();
  }
});
document.addEventListener("change", (event) => {
  if (event.target.id === "monthly-salary-input" && monthlySalaryDirty) scheduleMonthlySalarySave(0);
  const completed = event.target.closest(".budget-completed-input");
  if (completed) {
    const row = completed.closest("[data-budget-row]");
    if (row) scheduleBudgetSave(0);
  }
  const picker = event.target.closest("[data-month-picker]");
  if (picker && (event.target.matches(".month-picker-month") || event.target.matches(".month-picker-year"))) {
    const selectedMonth = picker.querySelector(".month-picker-month").value;
    const selectedYear = picker.querySelector(".month-picker-year").value;
    changeActiveMonth(`${selectedYear}-${selectedMonth}`);
  }
  if (event.target.id === "copy-source-month") {
    copySourceMonth = event.target.value;
  }
});
document.addEventListener("focusout", (event) => {
  if (event.target.id === "monthly-salary-input" && monthlySalaryDirty) {
    scheduleMonthlySalarySave(0);
    return;
  }
  if (!event.target.closest(".budget-cell-input")) return;
  const row = event.target.closest("[data-budget-row]");
  if (row) scheduleBudgetSave(0);
});
document.addEventListener("click", (event) => {
  const monthShift = event.target.closest("[data-month-shift]");
  const todayButton = event.target.closest("[data-month-today]");
  if (monthShift) {
    const [year, month] = activeMonth.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1 + Number(monthShift.dataset.monthShift), 1));
    changeActiveMonth(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`);
  } else if (todayButton) {
    changeActiveMonth(currentMonth());
  }
});
document.getElementById("entry-form").addEventListener("submit", onFormSubmit);
document.getElementById("dialog-close").addEventListener("click", () => document.getElementById("form-dialog").close());
document.getElementById("cancel-form").addEventListener("click", () => document.getElementById("form-dialog").close());
document.getElementById("export-button").addEventListener("click", exportBackup);
document.querySelectorAll("[data-privacy-toggle]").forEach((toggle) => {
  toggle.addEventListener("click", () => setPrivacyMode(!financialValuesMasked));
});
document.getElementById("import-button").addEventListener("click", () => document.getElementById("import-file").click());
document.getElementById("import-file").addEventListener("change", (event) => {
  importBackup(event.target.files[0]);
  event.target.value = "";
});
document.getElementById("copy-month-button").addEventListener("click", copySelectedMonth);
document.getElementById("profile-form").addEventListener("submit", saveProfile);
window.addEventListener("beforeunload", (event) => {
  if (!hasPendingMonthlyChanges()) return;
  event.preventDefault();
  event.returnValue = "";
});

applyPrivacyMode();

initialize().catch((error) => {
  console.error("Could not initialize Ledgerly.", error);
  showToast(`Could not load the local database: ${error.message}`);
});

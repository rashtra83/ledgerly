const ACCOUNT_TYPES = ["Checking", "Savings", "Cash", "Credit card", "Investment", "Other"];
const ACCOUNT_PURPOSES = ["General savings", "Monthly spending", "Annual reserve"];
const CATEGORIES = ["Food & dining", "Transport", "Bills & utilities", "Shopping", "Health", "Entertainment", "Home", "Travel", "Other"];
const MONTHLY_SPENDING_CATEGORIES = ["Housing & rent", "Household help", ...CATEGORIES];
const HOLDING_TYPES = ["Stocks", "Mutual funds", "Fixed deposit", "Gold", "ESPP", "EPF", "Savings", "Other"];
const SECTIONS = {
  plan: { title: "Plan", rows: "budget-plan-rows", total: "budget-plan-total", empty: "budget-plan-empty" },
  credit_card: { title: "Credit cards", rows: "budget-credit_card-rows", total: "budget-credit_card-total", empty: "budget-credit_card-empty" },
};
const ALLOCATION_TYPES = [
  { value: "needs", label: "Needs", color: "#397a59" },
  { value: "wants", label: "Wants", color: "#c39b58" },
  { value: "savings", label: "Savings / investments", color: "#7796a7" },
];
const PAGE_PATHS = {
  overview: "/",
  accounts: "/accounts",
  monthly: "/monthly",
  spending: "/spending",
  goals: "/goals",
  emergency: "/emergency-savings",
  retirement: "/retirement",
  investments: "/investments",
  profile: "/profile",
};

const PRIVACY_STORAGE_KEY = "ledgerly-mask-financial-values";
const DEMO_STORAGE_KEY = "ledgerly-demo-session";
let demoSession = sessionStorage.getItem(DEMO_STORAGE_KEY);
const CHART_COLORS = ["#397a59", "#82aa83", "#c39b58", "#7796a7", "#ac827a", "#9a91b1", "#769b91", "#b1a47b", "#7986a4"];
const ARCHIVE_GOAL_ICON = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m5 12 4.5 4.5L19 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const RESTORE_GOAL_ICON = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 5 4 10l5 5M4 10h10a6 6 0 0 1 0 12" transform="translate(0 -2)" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const LINK_ICON = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M10 13a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.7 1.7M14 11a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.7-1.7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const EYE_OPEN_ICON = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /><circle cx="12" cy="12" r="2.5" stroke="currentColor" stroke-width="1.7" /></svg>';
const EYE_CLOSED_ICON = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 3l18 18M10.6 6.2A10.7 10.7 0 0 1 12 6c6.4 0 10 6 10 6a15.7 15.7 0 0 1-3.1 3.6M6.2 6.2C3.5 8 2 12 2 12s3.6 6 10 6c1 0 1.9-.2 2.8-.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /></svg>';
let financialValuesMasked = localStorage.getItem(PRIVACY_STORAGE_KEY) === "true";
if (financialValuesMasked) document.body.classList.add("values-masked");

let state = null;
let includeRetirement = localStorage.getItem("ledgerly-include-retirement") !== "false";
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
  if (demoSession && url.startsWith("/api/") && !url.startsWith("/api/demo-")) {
    url = `/api/demo-data/${encodeURIComponent(demoSession)}${url}`;
  }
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
  updateDemoButton();
  if (demoSession) {
    await refreshState();
    activatePage(pageFromPath());
    return;
  }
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

function updateDemoButton() {
  const button = document.getElementById("demo-toggle");
  button.textContent = demoSession ? "Exit demo" : "Show demo data";
  button.setAttribute("aria-pressed", String(Boolean(demoSession)));
  document.body.classList.toggle("demo-mode", Boolean(demoSession));
}

async function toggleDemo() {
  const button = document.getElementById("demo-toggle");
  button.disabled = true;
  try {
    await flushMonthlyChanges();
    if (demoSession) {
      const session = demoSession;
      await api(`/api/demo-session/${encodeURIComponent(session)}`, { method: "DELETE" }).catch(() => {});
      sessionStorage.removeItem(DEMO_STORAGE_KEY);
      demoSession = null;
    } else {
      const result = await api("/api/demo-session", { method: "POST" });
      sessionStorage.setItem(DEMO_STORAGE_KEY, result.id);
    }
    window.location.reload();
  } catch (error) {
    showToast(`Could not switch data: ${error.message}`);
    button.disabled = false;
  }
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
    allocationType: row.querySelector(".budget-category-input")?.value || null,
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
  if (document.getElementById("page-monthly").classList.contains("active") && page !== "monthly") {
    try {
      await refreshState();
    } catch (error) {
      showToast(`Could not refresh linked totals: ${error.message}`);
      return;
    }
    if (requestId !== pageChangeRequest) return;
  }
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
    emergency: "Emergency savings",
    retirement: "Retirement",
    investments: "Investments",
    profile: "Profile & settings",
  };
  document.getElementById("breadcrumb-current").textContent = labels[page] || "Net Worth";
  document.getElementById("topbar-add-transaction").hidden = page === "spending";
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

function donutChart(items, centerLabel) {
  const positive = items.filter((item) => item.amount > 0);
  const total = positive.reduce((sum, item) => sum + item.amount, 0);
  if (!total) return "";
  let position = 0;
  const stops = positive.map((item) => {
    const start = position;
    position += item.amount / total * 100;
    return `${item.color} ${start}% ${position}%`;
  });
  return `<div class="chart-donut financial-chart-visual" aria-hidden="true" style="background:conic-gradient(${stops.join(",")})"><div>${escapeHtml(centerLabel)}</div></div>`;
}

function renderAssetChart(composition) {
  const items = ["cash", "reserves", "investments", "other"].map((key, index) => ({ amount: composition[key], color: CHART_COLORS[index] }));
  document.getElementById("asset-chart").innerHTML = donutChart(items, "Assets");
}

function renderRetirement() {
  const retirement = state.retirement;
  if (!retirement) return;
  const accounts = retirement.accounts;
  const palette = CHART_COLORS;
  function allocationPanel(title, entries) {
    const positiveTotal = entries.reduce((sum, entry) => sum + Math.max(0, entry.amount), 0);
    const slices = entries.map((entry, index) => ({ ...entry, color: palette[index % palette.length] }));
    return `<section class="panel retirement-panel"><h2>${title}</h2>
      ${positiveTotal > 0 ? `<div class="retirement-chart">
        ${donutChart(slices, "Allocation")}
        <div class="retirement-legend">${slices.map((entry) => `<div class="retirement-legend-row">
          <span><i class="emergency-swatch" style="background:${entry.color}"></i>${escapeHtml(entry.label)}</span>
          <strong>${moneyHtml(entry.amount)}</strong><small class="financial-chart-visual">${(Math.max(0, entry.amount) / positiveTotal * 100).toFixed(0)}%</small>
        </div>`).join("")}</div></div>` : '<p class="form-hint">No positive balances to chart yet.</p>'}
    </section>`;
  }
  document.getElementById("retirement-dashboard").innerHTML = `
    <section class="retirement-overview">
      <div class="retirement-corpus"><span class="retirement-metric-label">Retirement corpus</span><strong>${moneyHtml(retirement.total)}</strong></div>
      <div class="retirement-count"><span class="retirement-metric-label">Designated accounts</span><strong>${accounts.length}</strong></div>
    </section>
    ${accounts.length ? `<div class="retirement-charts">
      ${allocationPanel("Allocation by account", accounts.map((account) => ({ label: account.name, amount: account.total })))}
      ${allocationPanel("Allocation by type", retirement.byType.map((entry) => ({ label: entry.type, amount: entry.amount })))}
    </div>` : ""}
    <section class="panel retirement-panel"><div class="panel-heading"><div><h2>Retirement accounts</h2><p>Balances and active holdings linked to designated accounts.</p></div></div>
      ${accounts.length ? accounts.map((account) => `<div class="retirement-account">
        <div class="retirement-account-heading"><div><strong>${escapeHtml(account.name)}</strong><small>${escapeHtml(account.type)}</small></div><strong>${moneyHtml(account.total)}</strong></div>
        ${account.holdings.map((holding) => `<div class="retirement-legend-row"><span>${escapeHtml(holding.name)} · ${escapeHtml(holding.type)}</span><strong>${moneyHtml(holding.currentValue)}</strong></div>`).join("")}
      </div>`).join("") : '<p class="form-hint">Edit an account and enable “Retirement account” to include it here.</p>'}
    </section>
    <p class="form-hint">Each designated account includes its balance and linked active holdings once. Unlinked holdings are excluded.</p>`;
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
  const includedAccounts = includeRetirement ? accounts : accounts.filter((account) => !account.isRetirementAccount);
  const includedIds = new Set(includedAccounts.map((account) => account.id));
  setMoney("total-balance", state.netWorth - (includeRetirement ? 0 : state.retirement.total));
  document.getElementById("include-retirement").checked = includeRetirement;
  document.getElementById("balance-caption").textContent = includeRetirement
    ? `Across ${accounts.length} ${accounts.length === 1 ? "account" : "accounts"}` : "Excluding retirement accounts and their holdings";
  const composition = includedAccounts.reduce((totals, account) => {
    if (account.type === "Credit card") totals.debt += account.currentBalance;
    else if (account.type === "Investment") totals.investments += account.currentBalance;
    else if (account.purpose === "Annual reserve") totals.reserves += account.currentBalance;
    else if (["Checking", "Savings", "Cash"].includes(account.type)) totals.cash += account.currentBalance;
    else totals.other += account.currentBalance;
    return totals;
  }, { cash: 0, reserves: 0, investments: 0, other: 0, debt: 0 });
  composition.investments += state.holdings.filter((holding) => holding.type !== "Savings" && !holding.archivedAt
    && (includeRetirement || !holding.accountId || includedIds.has(holding.accountId)))
    .reduce((sum, holding) => sum + holding.currentValue, 0);
  renderAssetChart(composition);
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
      ${account.isRetirementAccount ? '<span class="retirement-badge">Retirement</span>' : ""}
      <div class="account-card-balance">${moneyHtml(account.currentBalance)}${account.type === "Credit card" ? '<span class="balance-caption"> owed</span>' : ""}</div>
      <p class="account-opening">Starting balance ${moneyHtml(account.startingBalance)}</p>
      ${account.savingsSetAside > 0 ? `<p class="account-opening">Included savings set aside ${moneyHtml(account.savingsSetAside)}</p>` : ""}
    </article>`).join("");
  toggleEmpty("accounts-grid", "accounts-empty", accounts.length === 0);
}

function goalAvailable(goal) {
  return (goal.saved || 0) + (goal.investmentValue || 0) + (goal.planProgress || 0)
    + (goal.activityContributed || 0) - (goal.activitySpent || 0);
}

let emergencySettingsInitialized = false;

function updateEmergencySourceField() {
  const manual = document.getElementById("emergency-source").value === "manual";
  document.getElementById("emergency-manual-field").hidden = !manual;
  document.getElementById("emergency-expenses").disabled = !manual;
}

function renderEmergencySavings() {
  const settings = state.emergencySavings;
  if (!settings) return;
  const selected = state.goals.filter((goal) => settings.goalIds.includes(goal.id));
  const active = selected.filter((goal) => !goal.archivedAt);
  const available = active.reduce((sum, goal) => sum + goalAvailable(goal), 0);
  const expenses = settings.expenseSource === "plan_needs"
    ? Math.max(0, state.emergencyPlanBaseline?.amount || 0) : settings.monthlyExpenses;
  const target = expenses * settings.targetMonths;
  const months = expenses > 0 && active.length ? Math.max(0, available) / expenses : null;
  const percent = target > 0 && active.length ? Math.max(0, available / target * 100) : null;
  const remaining = Math.max(0, target - available);
  const covered = Math.min(100, percent || 0);
  const goalSlices = active.map((goal, index) => ({
    goal, amount: Math.max(0, goalAvailable(goal)), color: CHART_COLORS[index % CHART_COLORS.length],
  }));
  const sliceTotal = goalSlices.reduce((sum, slice) => sum + slice.amount, 0);
  let slicePosition = 0;
  const sliceStops = goalSlices.filter((slice) => slice.amount > 0).map((slice) => {
    const start = slicePosition;
    slicePosition += slice.amount / sliceTotal * 100;
    return `${slice.color} ${start}% ${slicePosition}%`;
  });
  const goalIds = new Set(active.map((goal) => goal.id));
  const holdingsByType = new Map();
  for (const holding of state.holdings) {
    if (!goalIds.has(holding.goalId) || holding.archivedAt || holding.currentValue <= 0) continue;
    holdingsByType.set(holding.type, (holdingsByType.get(holding.type) || 0) + holding.currentValue);
  }
  const typeSlices = [...holdingsByType.entries()].sort((a, b) => b[1] - a[1])
    .map(([type, amount], index) => ({ type, amount, color: CHART_COLORS[index % CHART_COLORS.length] }));
  const typeTotal = typeSlices.reduce((sum, slice) => sum + slice.amount, 0);
  const source = settings.expenseSource === "plan_needs" ? `Plan needs · ${monthLabel(state.emergencyPlanBaseline?.month || currentMonth())}` : "Manual monthly expenses";
  document.getElementById("emergency-dashboard").innerHTML = `
    <section class="emergency-overview">
      <div class="emergency-coverage"><span class="emergency-label">COVERAGE</span>
        <div class="emergency-coverage-chart">
          <div class="emergency-donut financial-chart-visual" aria-hidden="true" style="background:conic-gradient(#40805a 0% ${covered}%, #dce8da ${covered}% 100%)">
            <div>${percent === null ? "—" : `${percent.toFixed(0)}%`}</div>
          </div>
          <strong class="emergency-ratio">${months === null ? "—" : months.toFixed(1)} <small>months</small></strong>
        </div>
        <p>${months === null ? "Link a goal and set an expense baseline to calculate coverage." : `<span class="emergency-ratio-percent">${percent.toFixed(0)}% of</span> a ${settings.targetMonths}-month target`}</p>
      </div>
      <div class="emergency-metrics">
        <div><span>Available savings</span><strong>${active.length ? moneyHtml(available) : "—"}</strong></div>
        <div><span>Monthly essentials</span><strong>${expenses > 0 ? moneyHtml(expenses) : "—"}</strong><small>${escapeHtml(source)}</small></div>
        <div><span>Target amount</span><strong>${target > 0 ? moneyHtml(target) : "—"}</strong></div>
        <div><span>Still needed</span><strong>${percent === null ? "—" : moneyHtml(remaining)}</strong></div>
      </div>
    </section>
    <section class="panel emergency-linked"><div class="panel-heading"><div><h2>Linked goals</h2><p>Available balances from your selected goals.</p></div><button class="button button-outline button-small" type="button" data-page-link="goals">View goals</button></div>
      ${sliceTotal > 0 ? `<div class="emergency-composition financial-chart-visual" aria-hidden="true" style="background:linear-gradient(to right, ${sliceStops.join(",")})"></div><p class="emergency-composition-caption">Share of positive goal balances</p>` : ""}
      ${active.length ? goalSlices.map(({ goal, amount, color }) => `<div class="emergency-goal-row">
        <strong><i class="emergency-swatch" style="background:${color}"></i>${escapeHtml(goal.name)}</strong>
        <span class="emergency-goal-values">${moneyHtml(goalAvailable(goal))}${sliceTotal > 0 ? `<small class="financial-chart-visual">${(amount / sliceTotal * 100).toFixed(0)}%</small>` : ""}</span>
      </div>`).join("") : '<p class="emergency-empty">No active goals linked yet. Choose your existing emergency goals in settings below.</p>'}
      ${selected.length > active.length ? '<p class="form-hint">Archived goals are excluded from coverage.</p>' : ""}
    </section>
    <section class="panel emergency-linked">
      <div class="panel-heading"><div><h2>Savings by type</h2><p>Current values of holdings linked to your emergency goals.</p></div></div>
      ${typeTotal > 0 ? `<div class="emergency-type-chart">
        ${donutChart(typeSlices, "By type")}
        <div class="emergency-type-legend">${typeSlices.map(({ type, amount, color }) => `<div class="emergency-goal-row">
          <strong><i class="emergency-swatch" style="background:${color}"></i>${escapeHtml(type)}</strong>
          <span class="emergency-goal-values">${moneyHtml(amount)}<small class="financial-chart-visual">${(amount / typeTotal * 100).toFixed(0)}%</small></span>
        </div>`).join("")}</div>
      </div>` : '<p class="emergency-empty">No positive holdings linked to these goals yet.</p>'}
      <p class="form-hint">This breakdown excludes goal-only contributions and spending recorded at goal level.</p>
    </section>`;
  document.getElementById("emergency-goal-options").innerHTML = state.goals.filter((goal) => !goal.archivedAt).map((goal) => `
    <label><input type="checkbox" name="goalIds" value="${escapeHtml(goal.id)}" ${settings.goalIds.includes(goal.id) ? "checked" : ""}> ${escapeHtml(goal.name)}</label>`).join("") || "<p>Create a savings goal first.</p>";
  document.getElementById("emergency-source").value = settings.expenseSource;
  for (const [inputId, value] of [["emergency-expenses", settings.monthlyExpenses], ["emergency-months", settings.targetMonths]]) {
    const input = document.getElementById(inputId);
    input.type = "number";
    input.readOnly = false;
    delete input.dataset.privacyOriginalType;
    delete input.dataset.privacyOriginalValue;
    delete input.dataset.privacyOriginalReadOnly;
    input.value = value;
  }
  updateEmergencySourceField();
  if (!emergencySettingsInitialized) {
    document.getElementById("emergency-settings").open = !active.length || !expenses;
    emergencySettingsInitialized = true;
  }
}

async function saveEmergencySavings(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const values = new FormData(form);
  await saveRequest("/api/emergency-savings", "PUT", {
    goalIds: values.getAll("goalIds"),
    expenseSource: values.get("expenseSource"),
    monthlyExpenses: Number(document.getElementById("emergency-expenses").value),
    targetMonths: Number(values.get("targetMonths")),
  }, "Emergency savings settings saved.");
}

function goalAnnualFunding(goal) {
  return (state.goalActivities || []).filter((entry) => entry.goalId === goal.id && entry.kind === "contribution"
    && entry.date.slice(0, 4) === String(goal.fundingYear)).reduce((sum, entry) => sum + entry.amount, 0);
}

function goalActivityMarkup(goal) {
  const entries = (state.goalActivities || []).filter((entry) => entry.goalId === goal.id);
  const contributed = entries.filter((entry) => entry.kind === "contribution").reduce((sum, entry) => sum + entry.amount, 0);
  return `<div class="goal-activity-summary">
    <div><span>Contributed · tracked</span><strong>${moneyHtml(contributed)}</strong></div>
    <div><span>Spent</span><strong>${moneyHtml(goal.activitySpent || 0)}</strong></div>
    <div><span>Available</span><strong>${moneyHtml(goalAvailable(goal))}</strong></div>
  </div>
  ${goal.archivedAt ? "" : `<div class="goal-activity-actions">
    <button class="button button-outline button-small" data-goal-activity="contribution" data-id="${escapeHtml(goal.id)}">+ Contribute</button>
    <button class="button button-outline button-small" data-goal-activity="spend" data-id="${escapeHtml(goal.id)}">+ Record spending</button>
  </div>`}
  <details class="goal-activity-history"><summary>Activity history (${entries.length})</summary>
    ${entries.length ? entries.map((entry) => `<div class="goal-investment-row">
      <div class="goal-investment-copy"><strong>${escapeHtml(entry.name)}</strong><span>${escapeHtml(dateLabel(entry.date))} · ${entry.kind === "spend" ? "Spent" : "Contributed"}${entry.source === "plan" ? " · Monthly plan" : entry.source === "monthly" ? " · Additional money" : ""}</span></div>
      <div class="card-actions"><strong>${entry.kind === "spend" ? "−" : "+"}${moneyHtml(entry.amount)}</strong>
      ${entry.source === "manual" && !goal.archivedAt ? `<button class="remove-button" data-edit="goal-activity" data-id="${escapeHtml(entry.id)}" aria-label="Edit activity">✎</button><button class="remove-button" data-remove="goal-activity" data-id="${escapeHtml(entry.id)}" aria-label="Remove activity">×</button>` : ""}</div>
    </div>`).join("") : '<p class="goal-investments-empty">No activity recorded yet.</p>'}
  </details>`;
}

function goalMarkup(goal, detailed, position = null) {
  const annual = goal.trackingMode === "annual_funding";
  const progress = annual ? goalAnnualFunding(goal) : goalAvailable(goal);
  const percent = goal.target > 0 ? Math.max(0, Math.min(100, Math.round(progress / goal.target * 100))) : 0;
  const linkedHoldings = detailed ? state.holdings.filter((holding) => holding.goalId === goal.id) : [];
  const investmentRows = linkedHoldings.map((holding) => `
    <div class="goal-investment-row">
      <div class="goal-investment-copy"><strong>${escapeHtml(holding.name)}</strong><span>${escapeHtml(holding.type)}${holding.investmentDate ? ` · Started ${escapeHtml(dateLabel(holding.investmentDate))}` : ""}</span></div>
      <strong>${moneyHtml(holding.currentValue)}</strong>
    </div>`).join("");
  const progressSummary = detailed
    ? `<div class="goal-card-foot"><span>${moneyHtml(progress)} ${annual ? `funded in ${goal.fundingYear}` : "available"}</span><strong>${moneyHtml(goal.target)} goal</strong></div>`
    : `<div class="goal-subline"><span>${moneyHtml(progress)} of ${moneyHtml(goal.target)}${annual ? ` · ${goal.fundingYear} funding` : ""}</span></div>`;
  const canDelete = !goal.archivedAt || linkedHoldings.length === 0;
  const reorderControls = position ? `<div class="goal-reorder-controls">
    <button class="goal-drag-handle" type="button" draggable="true" data-goal-drag aria-label="Drag ${escapeHtml(goal.name)} to reorder" title="Drag to reorder">⠿</button>
    <button class="goal-move-button" type="button" data-goal-move="-1" aria-label="Move ${escapeHtml(goal.name)} earlier" title="Move earlier" ${position.index === 0 ? "disabled" : ""}>↑</button>
    <button class="goal-move-button" type="button" data-goal-move="1" aria-label="Move ${escapeHtml(goal.name)} later" title="Move later" ${position.index === position.count - 1 ? "disabled" : ""}>↓</button>
  </div>` : "";
  return `<div class="${detailed ? "goal-card" : "goal-item"}" ${position ? `data-order-goal="${escapeHtml(goal.id)}"` : ""}>
    ${detailed ? `<div class="account-card-top">${reorderControls || `<span>${goal.archivedAt ? `Archived ${escapeHtml(dateLabel(goal.archivedAt.slice(0, 10)))}` : ""}</span>`}<div class="card-actions"><button class="goal-action-button" data-goal-archive="${goal.archivedAt ? "restore" : "archive"}" data-id="${escapeHtml(goal.id)}" aria-label="${goal.archivedAt ? "Restore" : "Archive"} ${escapeHtml(goal.name)}" title="${goal.archivedAt ? "Restore goal" : "Archive goal"}">${goal.archivedAt ? RESTORE_GOAL_ICON : ARCHIVE_GOAL_ICON}</button>${goal.archivedAt ? "" : `<button class="remove-button" data-edit="goal" data-id="${escapeHtml(goal.id)}" aria-label="Edit ${escapeHtml(goal.name)}" title="Edit goal">✎</button>`}${canDelete ? `<button class="remove-button" data-remove="goal" data-id="${escapeHtml(goal.id)}" aria-label="Remove ${escapeHtml(goal.name)}" title="Remove goal">×</button>` : ""}</div></div>` : ""}
    <div class="goal-item-heading"><strong>${escapeHtml(goal.name)}</strong>${detailed ? `<span>${percent}%</span>` : ""}</div>
    <div class="progress-track"><div class="progress-fill" style="width:${percent}%"></div></div>
    ${progressSummary}
    ${detailed && goal.saved > 0 ? `<div class="goal-progress-breakdown">${moneyHtml(goal.saved)} opening savings</div>` : ""}
    ${detailed ? goalActivityMarkup(goal) : ""}
    ${detailed ? `<div class="goal-investments">
      <div class="goal-investments-heading"><strong>Investments</strong><span>${linkedHoldings.length}</span></div>
      ${investmentRows || '<p class="goal-investments-empty">No linked investments</p>'}
    </div>` : ""}
  </div>`;
}

const expandedGoalIds = new Set();

function goalListMarkup(goal, position = null) {
  const annual = goal.trackingMode === "annual_funding";
  const progress = annual ? goalAnnualFunding(goal) : goalAvailable(goal);
  const percent = goal.target > 0 ? Math.max(0, Math.min(100, Math.round(progress / goal.target * 100))) : 0;
  const expanded = expandedGoalIds.has(goal.id);
  const holdings = state.holdings.filter((holding) => holding.goalId === goal.id);
  const holdingRows = holdings.map((holding) => `<div class="goal-investment-row">
    <div class="goal-investment-copy"><strong>${escapeHtml(holding.name)}</strong><span>${escapeHtml(holding.type)}${holding.investmentDate ? ` · Started ${escapeHtml(dateLabel(holding.investmentDate))}` : ""}</span></div>
    <strong>${moneyHtml(holding.currentValue)}</strong>
  </div>`).join("");
  return `<article class="goal-list-row" ${position ? `data-order-goal="${escapeHtml(goal.id)}"` : ""}>
    <div class="goal-list-main">
      <div class="goal-list-leading">${position && position.count > 1 ? `<button class="goal-drag-handle" type="button" draggable="true" data-goal-drag aria-label="Drag ${escapeHtml(goal.name)} to reorder" title="Drag to reorder">⠿</button>` : '<span class="goal-list-mark" aria-hidden="true">◎</span>'}</div>
      <div class="goal-list-name"><strong>${escapeHtml(goal.name)}</strong><span>${goal.archivedAt ? "Archived" : annual ? `Annual funding · ${goal.fundingYear}` : "Savings balance"}</span></div>
      <div class="goal-list-progress">
        <div class="goal-list-progress-label"><span>${moneyHtml(progress)} <small>${annual ? "funded" : "available"}</small></span><span class="goal-list-percent">${percent}%</span></div>
        <div class="progress-track"><div class="progress-fill" style="width:${percent}%"></div></div>
        <div class="goal-list-target">Target ${moneyHtml(goal.target)}</div>
      </div>
      <button class="goal-expand-button" type="button" data-expand-goal="${escapeHtml(goal.id)}" aria-expanded="${expanded}" aria-controls="goal-details-${escapeHtml(goal.id)}" aria-label="${expanded ? "Collapse" : "Expand"} ${escapeHtml(goal.name)}"><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m5 8 5 5 5-5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    </div>
    <div class="goal-list-details" id="goal-details-${escapeHtml(goal.id)}" ${expanded ? "" : "hidden"}>
      ${goal.saved > 0 ? `<p class="goal-progress-breakdown">${moneyHtml(goal.saved)} opening savings</p>` : ""}
      ${goalActivityMarkup(goal)}
      <div class="goal-investments"><div class="goal-investments-heading"><strong>Linked investments</strong><span>${holdings.length}</span></div>
        ${holdingRows || '<p class="goal-investments-empty">No linked investments</p>'}</div>
      <div class="goal-list-detail-actions">
        ${position && position.count > 1 ? `<div class="goal-reorder-controls">
          <button class="goal-move-button" type="button" data-goal-move="-1" aria-label="Move ${escapeHtml(goal.name)} earlier" title="Move earlier" ${position.index === 0 ? "disabled" : ""}>↑</button>
          <button class="goal-move-button" type="button" data-goal-move="1" aria-label="Move ${escapeHtml(goal.name)} later" title="Move later" ${position.index === position.count - 1 ? "disabled" : ""}>↓</button>
        </div>` : ""}
        ${goal.archivedAt ? "" : `<button class="button button-outline button-small" data-edit="goal" data-id="${escapeHtml(goal.id)}">Edit goal</button>`}
        <button class="button button-outline button-small" data-goal-archive="${goal.archivedAt ? "restore" : "archive"}" data-id="${escapeHtml(goal.id)}">${goal.archivedAt ? "Restore" : "Archive"}</button>
        ${!goal.archivedAt || !holdings.length ? `<button class="button button-outline button-small goal-delete-button" data-remove="goal" data-id="${escapeHtml(goal.id)}">Delete</button>` : ""}
      </div>
    </div>
  </article>`;
}

function renderGoals() {
  const active = state.goals.filter((goal) => !goal.archivedAt);
  const archived = state.goals.filter((goal) => goal.archivedAt);
  document.getElementById("goal-reorder-hint").hidden = active.length < 2;
  document.getElementById("goals-grid").innerHTML = active.map((goal, index) => goalListMarkup(goal, { index, count: active.length })).join("");
  toggleEmpty("goals-grid", "goals-empty", active.length === 0);
  document.getElementById("archived-goals").hidden = archived.length === 0;
  document.getElementById("archived-goal-count").textContent = `(${archived.length})`;
  document.getElementById("archived-goals-grid").innerHTML = archived.map((goal) => goalListMarkup(goal)).join("");
  document.getElementById("overview-goals").innerHTML = active.map((goal) => goalMarkup(goal, false)).join("");
  toggleEmpty("overview-goals", "overview-goals-empty", active.length === 0);
  const saved = active.reduce((sum, goal) => sum + goalAvailable(goal), 0);
  const target = active.reduce((sum, goal) => sum + goal.target, 0);
  document.getElementById("goal-summary").innerHTML = `
    <div><span>TOTAL AVAILABLE</span><strong>${moneyHtml(saved)}</strong></div>
    <div><span>GOAL TARGETS</span><strong>${moneyHtml(target)}</strong></div>
    <div><span>ACTIVE GOALS</span><strong>${active.length}</strong></div>`;
}

let draggedGoalId = null;
let goalDropTarget = null;
let goalOrderSaving = false;

function clearGoalDropIndicator() {
  document.querySelectorAll("#goals-grid .goal-drop-before, #goals-grid .goal-drop-after")
    .forEach((card) => card.classList.remove("goal-drop-before", "goal-drop-after"));
  goalDropTarget = null;
}

async function saveGoalOrder(ids, movedId) {
  if (goalOrderSaving) return;
  const current = state.goals.filter((goal) => !goal.archivedAt).map((goal) => goal.id);
  if (ids.every((goalId, index) => goalId === current[index])) return;
  goalOrderSaving = true;
  try {
    const saved = await saveRequest("/api/goal-order", "PUT", { goalIds: ids }, "Goal priorities saved.");
    if (!saved) return;
    const goal = state.goals.find((item) => item.id === movedId);
    const position = ids.indexOf(movedId) + 1;
    document.getElementById("goal-order-status").textContent = `${goal?.name || "Goal"} moved to position ${position} of ${ids.length}.`;
    const card = [...document.querySelectorAll("#goals-grid [data-order-goal]")].find((item) => item.dataset.orderGoal === movedId);
    card?.querySelector("[data-goal-drag]")?.focus({ preventScroll: true });
  } finally {
    goalOrderSaving = false;
  }
}

function initializeGoalReordering() {
  const grid = document.getElementById("goals-grid");
  document.getElementById("page-goals").addEventListener("click", (event) => {
    const button = event.target.closest("[data-expand-goal]");
    if (!button) return;
    const goalId = button.dataset.expandGoal;
    const expanded = !expandedGoalIds.has(goalId);
    if (expanded) expandedGoalIds.add(goalId);
    else expandedGoalIds.delete(goalId);
    button.setAttribute("aria-expanded", String(expanded));
    const name = state.goals.find((goal) => goal.id === goalId)?.name || "goal";
    button.setAttribute("aria-label", `${expanded ? "Collapse" : "Expand"} ${name}`);
    button.closest(".goal-list-row").querySelector(".goal-list-details").hidden = !expanded;
  });
  grid.addEventListener("dragstart", (event) => {
    const handle = event.target.closest("[data-goal-drag]");
    if (!handle || goalOrderSaving) {
      event.preventDefault();
      return;
    }
    const card = handle.closest("[data-order-goal]");
    draggedGoalId = card.dataset.orderGoal;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", draggedGoalId);
    card.classList.add("goal-dragging");
  });
  grid.addEventListener("dragover", (event) => {
    const card = event.target.closest("[data-order-goal]");
    clearGoalDropIndicator();
    if (!draggedGoalId || !card || card.dataset.orderGoal === draggedGoalId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const rect = card.getBoundingClientRect();
    const first = grid.querySelector("[data-order-goal]").getBoundingClientRect();
    const horizontal = first.width < grid.getBoundingClientRect().width * 0.8;
    const before = horizontal ? event.clientX < rect.left + rect.width / 2 : event.clientY < rect.top + rect.height / 2;
    goalDropTarget = { id: card.dataset.orderGoal, before };
    card.classList.add(before ? "goal-drop-before" : "goal-drop-after");
  });
  grid.addEventListener("dragleave", (event) => {
    if (!grid.contains(event.relatedTarget)) clearGoalDropIndicator();
  });
  grid.addEventListener("drop", (event) => {
    if (!draggedGoalId || !goalDropTarget) return;
    event.preventDefault();
    const moved = draggedGoalId;
    const target = goalDropTarget;
    const ids = state.goals.filter((goal) => !goal.archivedAt).map((goal) => goal.id).filter((goalId) => goalId !== moved);
    const index = ids.indexOf(target.id);
    if (index >= 0) ids.splice(index + (target.before ? 0 : 1), 0, moved);
    clearGoalDropIndicator();
    if (index >= 0) void saveGoalOrder(ids, moved);
  });
  grid.addEventListener("dragend", () => {
    draggedGoalId = null;
    grid.querySelectorAll(".goal-dragging").forEach((card) => card.classList.remove("goal-dragging"));
    clearGoalDropIndicator();
  });
  grid.addEventListener("click", (event) => {
    const button = event.target.closest("[data-goal-move]");
    if (!button || goalOrderSaving) return;
    const goalId = button.closest("[data-order-goal]").dataset.orderGoal;
    const ids = state.goals.filter((goal) => !goal.archivedAt).map((goal) => goal.id);
    const from = ids.indexOf(goalId);
    const to = from + Number(button.dataset.goalMove);
    if (from < 0 || to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to], ids[from]];
    void saveGoalOrder(ids, goalId);
  });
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

function allocationSelect(value = "") {
  return `<select class="budget-cell-input budget-category-input" data-category="${escapeHtml(value || "")}" aria-label="Plan category">
    <option value="">Unclassified</option>${ALLOCATION_TYPES.map((type) => `<option value="${type.value}" ${value === type.value ? "selected" : ""}>${type.label}</option>`).join("")}
  </select>`;
}

function budgetDraftMarkup(section) {
  const allowNegative = section === "plan";
  return `<tr class="budget-draft-row" data-inline-draft data-budget-draft="${section}" data-month="${escapeHtml(activeMonth)}">
    <td><input class="budget-cell-input budget-label-input" data-inline-draft-input data-budget-label type="text" maxlength="100" required placeholder="Row name" aria-label="${escapeHtml(SECTIONS[section].title)} row name" /></td>
    ${allowNegative ? `<td>${allocationSelect()}</td>` : ""}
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
  const recent = [...state.transactions].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 5);
  document.getElementById("overview-transactions").innerHTML = recent.map(transactionMarkup).join("");
  toggleEmpty("overview-transactions", "overview-transactions-empty", recent.length === 0);
}

function renderMonthlySpending() {
  const entries = state.monthlySpending || [];
  const sourceSelect = document.getElementById("copy-spending-source");
  const previousSelection = sourceSelect.value;
  const sources = (state.spendingMonths || []).filter((value) => value !== activeMonth);
  sourceSelect.replaceChildren(...(sources.length
    ? sources.map((value) => new Option(monthLabel(value), value))
    : [new Option("No saved months", "")]));
  sourceSelect.value = sources.includes(previousSelection) ? previousSelection
    : sources.find((value) => value < activeMonth) || sources[0] || "";
  sourceSelect.disabled = sources.length === 0;
  const copyButton = document.getElementById("copy-spending-button");
  copyButton.disabled = entries.length > 0 || sources.length === 0;
  copyButton.title = entries.length ? "Copy is available for empty months." : sources.length ? "Copy spending entries" : "Add spending to another month first.";
  const spending = entries.reduce((sum, item) => sum + item.amount, 0);
  setMoney("month-spending", spending);
  setMoney("spending-total", spending);
  document.getElementById("spending-count").textContent = `${entries.length} ${entries.length === 1 ? "entry" : "entries"} this month`;
  const categories = entries.reduce((result, item) => {
    const category = item.category || "Other";
    result[category] = (result[category] || 0) + item.amount;
    return result;
  }, {});
  const rows = Object.entries(categories).sort((a, b) => b[1] - a[1]);
  document.getElementById("spending-category-chart").innerHTML = donutChart(
    rows.map(([, amount], index) => ({ amount, color: CHART_COLORS[index % CHART_COLORS.length] })), "Spent",
  );
  document.getElementById("category-breakdown").innerHTML = rows.map(([name, amount]) => `
    <div class="category-item"><span class="category-name" style="--category-color:${CHART_COLORS[rows.findIndex(([key]) => key === name) % CHART_COLORS.length]}">${escapeHtml(name)}</span><div class="category-bar"><span style="width:${spending ? Math.round(amount / spending * 100) : 0}%;background:${CHART_COLORS[rows.findIndex(([key]) => key === name) % CHART_COLORS.length]}"></span></div><strong class="category-amount">${moneyHtml(amount)}</strong></div>`).join("");
  toggleEmpty("category-breakdown", "category-empty", rows.length === 0);
  document.getElementById("monthly-spending-list").innerHTML = entries.map((item) => `
    <div class="spending-entry-row"><div><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.category)}</span></div>
      <strong>${moneyHtml(item.amount)}</strong><div class="card-actions">
        <button class="remove-button" data-edit="monthly-spending" data-id="${escapeHtml(item.id)}" aria-label="Edit ${escapeHtml(item.name)}" title="Edit spending">✎</button>
        <button class="remove-button" data-remove="monthly-spending" data-id="${escapeHtml(item.id)}" aria-label="Remove ${escapeHtml(item.name)}" title="Remove spending">×</button>
      </div></div>`).join("");
  toggleEmpty("monthly-spending-list", "monthly-spending-empty", entries.length === 0);
}

async function copyMonthlySpending() {
  const sourceMonth = document.getElementById("copy-spending-source").value;
  const targetMonth = activeMonth;
  if (!sourceMonth) return;
  const button = document.getElementById("copy-spending-button");
  button.disabled = true;
  try {
    const result = await api(`/api/months/${encodeURIComponent(targetMonth)}/copy-spending`, {
      method: "POST", body: JSON.stringify({ sourceMonth }),
    });
    await refreshState();
    showToast(`${result.copied} spending entries copied from ${monthLabel(sourceMonth)}.`);
  } catch (error) {
    showToast(error.message);
    if (state) renderMonthlySpending();
  }
}

function holdingRow(holding) {
  return `<tr>
    <th scope="row">${escapeHtml(holding.name)}${holding.archivedAt ? '<span class="holding-archived-label">Archived</span>' : ""}</th>
    <td><span class="investment-type">${escapeHtml(holding.type)}</span></td>
    <td>${escapeHtml(holding.accountName || "—")}</td>
    <td>${escapeHtml(holding.goalName || "—")}</td>
    <td>${holding.investmentDate ? escapeHtml(dateLabel(holding.investmentDate)) : "—"}</td>
    <td class="holding-value">${moneyHtml(holding.currentValue)}</td>
    <td>${holding.archivedAt ? "—" : `<div class="card-actions"><button class="remove-button" data-edit="holding" data-id="${escapeHtml(holding.id)}" aria-label="Edit ${escapeHtml(holding.name)}" title="Edit investment">✎</button><button class="remove-button" data-remove="holding" data-id="${escapeHtml(holding.id)}" aria-label="Remove ${escapeHtml(holding.name)}" title="Remove investment">×</button></div>`}</td>
  </tr>`;
}

function renderHoldingFilterOptions() {
  const options = [
    ["holding-type-filter", "All types", HOLDING_TYPES.map((type) => ({ value: type, label: type }))],
    ["holding-account-filter", "All accounts", state.accounts.map((account) => ({ value: account.id, label: account.name }))],
    ["holding-goal-filter", "All goals", state.goals.map((goal) => ({ value: goal.id, label: goal.name }))],
  ];
  for (const [id, label, items] of options) {
    const select = document.getElementById(id);
    const selected = select.value;
    select.replaceChildren(new Option(label, ""), ...items.map((item) => new Option(item.label, item.value)));
    select.value = items.some((item) => item.value === selected) ? selected : "";
  }
}

function renderHoldingRows() {
  const type = document.getElementById("holding-type-filter").value;
  const account = document.getElementById("holding-account-filter").value;
  const goal = document.getElementById("holding-goal-filter").value;
  const status = document.getElementById("holding-status-filter").value;
  const sort = document.getElementById("holding-sort").value;
  const rows = state.holdings.filter((holding) => (!type || holding.type === type)
    && (!account || holding.accountId === account) && (!goal || holding.goalId === goal)
    && (status === "all" || (status === "archived" ? Boolean(holding.archivedAt) : !holding.archivedAt)));
  rows.sort((a, b) => {
    const nameOrder = a.name.localeCompare(b.name);
    if (sort === "name-asc") return nameOrder;
    if (sort === "name-desc") return -nameOrder;
    if (sort === "value-desc") return b.currentValue - a.currentValue || nameOrder;
    if (sort === "value-asc") return a.currentValue - b.currentValue || nameOrder;
    if (sort === "type") return a.type.localeCompare(b.type) || nameOrder;
    const dateOrder = (a.investmentDate || a.createdAt || "").localeCompare(b.investmentDate || b.createdAt || "");
    return (sort === "date-asc" ? dateOrder : -dateOrder) || nameOrder;
  });
  document.getElementById("holdings-rows").innerHTML = rows.map(holdingRow).join("");
  document.getElementById("holding-table-wrap").hidden = rows.length === 0;
  document.getElementById("holdings-empty").hidden = state.holdings.length > 0;
  document.getElementById("holdings-no-results").hidden = rows.length > 0 || state.holdings.length === 0;
}

function renderHoldings() {
  const active = state.holdings.filter((holding) => !holding.archivedAt);
  const total = active.reduce((sum, holding) => sum + holding.currentValue, 0);
  document.getElementById("holdings-summary").innerHTML = `
    <div><span>CURRENT VALUE</span><strong>${moneyHtml(total)}</strong></div>
    <div><span>HOLDINGS</span><strong>${active.length}</strong></div>`;
  renderHoldingFilterOptions();
  renderHoldingRows();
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

function renderAllocationChart() {
  const plan = state.budgetItems.filter((item) => item.section === "plan");
  const totals = ALLOCATION_TYPES.map((type) => ({ ...type,
    amount: plan.filter((item) => item.allocationType === type.value).reduce((sum, item) => sum + item.amount, 0),
  }));
  const unclassified = plan.filter((item) => !item.allocationType);
  if (unclassified.length) {
    totals.push({ label: "Unclassified", color: "#9a91b1", amount: unclassified.reduce((sum, item) => sum + item.amount, 0) });
  }
  const allocated = plan.reduce((sum, item) => sum + item.amount, 0);
  const remaining = Math.round((monthlyAvailable() - allocated) * 100) / 100;
  totals.push({ label: "Remaining money", color: "#9eae9d", amount: remaining });
  const positiveTotal = totals.reduce((sum, item) => sum + Math.max(0, item.amount), 0);
  const pie = donutChart(totals, "Plan split").replace("chart-donut", "chart-donut allocation-donut");
  const legend = totals.map((item) => {
    const percent = positiveTotal ? Math.round(Math.max(0, item.amount) / positiveTotal * 100) : 0;
    return `<div class="allocation-legend-row"><span><i style="background:${item.color}"></i>${item.label}</span><strong>${moneyHtml(item.amount)}</strong><span class="financial-chart-visual">${percent}%</span></div>`;
  }).join("");
  document.getElementById("allocation-chart").innerHTML = `<div class="allocation-chart-layout">
    ${pie || '<p class="chart-empty">Choose a category on your Plan rows to fill the chart.</p>'}
    <div class="allocation-legend">${legend}</div>
  </div>${remaining < 0 ? `<p class="chart-empty">Plan exceeds available money by ${moneyHtml(-remaining)}. The pie shows positive allocations.</p>` : ""}
  ${totals.some((item) => item.amount < 0) ? '<p class="chart-empty">Negative category totals are shown in the legend and excluded from the pie.</p>' : ""}`;
}

function monthlyAvailable() {
  return Number(state.salaryReceived || 0) + (state.extraMoney || []).reduce((sum, entry) => sum + entry.amount, 0);
}

function renderPlanSyncNotice() {
  const mismatches = (state.planCompletions || []).flatMap((action) => {
    const row = state.budgetItems.find((item) => item.id === action.budgetItemId && item.completed);
    return row && Math.round(row.amount * 100) !== Math.round(action.amount * 100) ? [{ row, action }] : [];
  });
  const notice = document.getElementById("plan-sync-notice");
  notice.hidden = !mismatches.length;
  document.getElementById("plan-sync-description").textContent = mismatches.length
    ? `Recorded amounts differ for ${mismatches.map(({ row }) => row.label).join(", ")}. Syncing updates linked goals and investments to the Plan amounts.` : "";
}

function renderMonthlyTotals() {
  const allAmount = state.budgetItems
    .filter((item) => item.section === "plan")
    .reduce((sum, item) => sum + item.amount, 0);
  const available = monthlyAvailable();
  const remaining = available - allAmount;
  const doneCount = state.budgetItems.filter((item) => item.completed).length;
  setMoney("monthly-allocated", allAmount);
  setMoney("monthly-available", available);
  const remainingElement = document.getElementById("monthly-remaining");
  remainingElement.innerHTML = moneyHtml(remaining);
  remainingElement.classList.toggle("negative", remaining < 0);
  remainingElement.classList.toggle("positive", remaining > 0);
  document.getElementById("monthly-completed").textContent = `${doneCount} of ${state.budgetItems.length} rows`;
  renderAllocationChart();
  const copyButton = document.getElementById("copy-month-button");
  const hasTargetData = state.budgetItems.length > 0
    || state.savingsTargets.some((target) => target.month === activeMonth);
  copyButton.disabled = !copySourceMonth || hasTargetData;
  copyButton.title = !copySourceMonth ? "Add rows to another month first." : (hasTargetData ? "This month already has rows or savings targets." : "");
  for (const [section, ids] of Object.entries(SECTIONS)) {
    const items = state.budgetItems.filter((item) => item.section === section);
    const total = items.reduce((sum, item) => sum + item.amount, 0);
    const sectionDone = items.filter((item) => item.completed).length;
    document.getElementById(ids.total).innerHTML = `<tr><th>Total</th>${section === "plan" ? "<th></th>" : ""}<th>${moneyHtml(total)}</th><th>${sectionDone}/${items.length}</th><th></th></tr>`;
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
    <div><span>TOTAL AVAILABLE</span><strong id="monthly-available"></strong></div>
    <div><span>ALLOCATED</span><strong id="monthly-allocated"></strong></div>
    <div><span>REMAINING MONEY</span><strong id="monthly-remaining"></strong></div>
    <div><span>COMPLETED</span><strong id="monthly-completed"></strong></div>`;
  const extraMoney = state.extraMoney || [];
  const extraTotal = extraMoney.reduce((sum, entry) => sum + entry.amount, 0);
  document.getElementById("monthly-extra-money-list").innerHTML = extraMoney.length ? `
    <div class="extra-money-total"><span>Additional total</span><strong>${moneyHtml(extraTotal)}</strong></div>
    <div class="extra-money-rows">${extraMoney.map((entry) => {
      const goal = state.goals.find((item) => item.id === entry.goalId);
      return `<div class="extra-money-row">
        <span class="extra-money-icon" aria-hidden="true">${entry.goalId
          ? '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/></svg>'
          : '<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10h18m-6 5h3"/></svg>'}</span>
        <div class="extra-money-copy"><strong>${escapeHtml(entry.name)}</strong><span>${entry.goalId ? `From goal · ${escapeHtml(goal?.name || "Goal")}` : "Other money"}</span></div>
        <strong class="extra-money-amount">${moneyHtml(entry.amount)}</strong>
        <div class="extra-money-actions">
          <button class="remove-button" data-edit="monthly-extra-money" data-id="${escapeHtml(entry.id)}" aria-label="Edit ${escapeHtml(entry.name)}" title="Edit source">✎</button>
          <button class="remove-button" data-remove="monthly-extra-money" data-id="${escapeHtml(entry.id)}" aria-label="Remove ${escapeHtml(entry.name)}" title="Remove source">×</button>
        </div>
      </div>`;
    }).join("")}</div>` : '<div class="extra-money-empty"><strong>No additional sources</strong><span>Add a source if you use money beyond your salary this month.</span></div>';
  for (const [section, ids] of Object.entries(SECTIONS)) {
    const items = state.budgetItems.filter((item) => item.section === section);
    const clearButton = document.querySelector(`[data-clear-month-section="${section}"]`);
    clearButton.disabled = items.length === 0;
    clearButton.title = items.length ? `Clear ${items.length} rows for ${monthLabel(activeMonth)}` : "No rows to clear.";
    document.getElementById(ids.rows).innerHTML = items.map((item) => `
      <tr data-budget-row="${escapeHtml(item.id)}" class="${[item.completed && "budget-row-complete", item.amount < 0 && "budget-row-negative"].filter(Boolean).join(" ")}">
        <td><input class="budget-cell-input budget-label-input" aria-label="${ids.title} row name" maxlength="100" value="${escapeHtml(item.label)}" /></td>
        ${section === "plan" ? `<td>${allocationSelect(item.allocationType)}</td>` : ""}
        <td><input class="budget-cell-input budget-amount-input" aria-label="Amount" type="number" ${section === "plan" ? "" : 'min="0"'} step="0.01" value="${item.amount}" /></td>
        <td class="budget-completed-cell"><input class="budget-cell-input budget-completed-input" type="checkbox" aria-label="Mark ${escapeHtml(item.label)} as done" ${item.completed ? "checked" : ""} /></td>
        <td class="budget-row-actions">
          <div class="budget-action-group">
          ${section === "plan" ? `<button class="plan-link-button ${item.link ? "linked" : ""}" type="button" data-plan-link="${escapeHtml(item.id)}" aria-label="View or edit recording action for ${escapeHtml(item.label)}" title="${item.link ? "View recording action" : "Set a recording action"}">${LINK_ICON}<span>${item.link?.kind === "loan_payment" ? "Replace link" : item.link ? "Linked" : "Set action"}</span></button>` : ""}
          <button class="remove-button" data-remove="budget" data-id="${escapeHtml(item.id)}" aria-label="Remove ${escapeHtml(item.label)}">×</button></div>
        </td>
      </tr>`).join("");
    document.getElementById(ids.empty).hidden = items.length > 0;
    document.getElementById(ids.rows).closest("table").hidden = items.length === 0;
  }
  const actions = state.planCompletions || [];
  renderPlanSyncNotice();
  document.getElementById("plan-actions-panel").hidden = actions.length === 0;
  document.getElementById("plan-actions-list").innerHTML = actions.map((action) => `
    <div class="spending-entry-row"><div><strong>${escapeHtml(action.label)}</strong><span>${action.kind === "loan_payment" ? "Legacy loan payment" : action.kind === "goal_progress" ? "Goal progress" : "Investment contribution"} · ${escapeHtml(dateLabel(action.date))}</span></div><strong>${moneyHtml(action.amount)}</strong></div>`).join("");
  renderMonthlyTotals();
  if (!hasPendingMonthlyChanges() && !budgetSavePromise && !monthlySalaryPromise) setBudgetSaveStatus("All changes saved.", "saved");
}

function render() {
  if (!state) return;
  renderProfile();
  renderAccounts();
  renderGoals();
  renderEmergencySavings();
  renderRetirement();
  renderTransactions();
  renderMonthlySpending();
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
    fields = `<div class="form-fields">${field("name", "Account name", { value: item?.name || "", placeholder: "e.g. Everyday account" })}${field("type", "Account type", { choices: accountTypes, value: item?.type || accountTypes[0] })}${field("purpose", "How is this account used?", { choices: ACCOUNT_PURPOSES, value: item?.purpose || ACCOUNT_PURPOSES[0] })}${field("institution", "Bank or institution", { required: false, value: item?.institution || "", placeholder: "Optional" })}${field("startingBalance", "Starting balance", { type: "number", value: item?.startingBalance ?? 0, hint: "Exclude linked Savings entries and investments. For credit cards, enter the amount owed." })}
      <label class="retirement-form-check full"><input type="checkbox" name="isRetirementAccount" ${item?.isRetirementAccount ? "checked" : ""}> <span><strong>Retirement account</strong><small>Include this account and all its linked holdings in Retirement.</small></span></label></div>`;
  } else if (kind === "goal") {
    title = item ? "Edit savings goal" : "Create a savings goal";
    fields = `<div class="form-fields">${field("name", "What are you saving for?", { value: item?.name || "", placeholder: "e.g. Misc 2027", full: true })}
      ${field("trackingMode", "Track progress by", { full: true, value: item?.trackingMode || "balance", choices: [
        { value: "balance", label: "Available savings balance" }, { value: "annual_funding", label: "Annual funding" },
      ] })}
      <div class="field full" id="funding-year-field"><label for="goal-funding-year">Funding year</label><input id="goal-funding-year" name="fundingYear" type="number" min="1900" max="9999" step="1" value="${item?.fundingYear || new Date().getFullYear()}" /></div>
      ${field("target", "Target amount", { type: "number", value: item?.target ?? "", placeholder: "0" })}${field("saved", "Opening savings", { type: "number", value: item?.saved ?? 0 })}
      <p class="form-hint full">Annual funding counts recorded contributions dated in the selected year. Spending reduces available balance. Opening savings are excluded from annual funding.</p>
      <p class="form-hint full">Opening savings exclude linked investments and recorded goal activity.</p></div>`;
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
    const linkedGoals = [{ value: "", label: "Not linked" }, ...state.goals.filter((goal) => !goal.archivedAt || goal.id === item?.goalId).map((goal) => ({
      value: goal.id, label: `${goal.name}${goal.archivedAt ? " (archived)" : ""}`,
    }))];
    fields = `<div class="form-fields">${field("name", "Investment or savings name", { value: item?.name || "", placeholder: "e.g. US trip", full: true })}${field("type", "Type", { choices: HOLDING_TYPES, value: item?.type || HOLDING_TYPES[0] })}${field("currentValue", "Current value", { type: "number", value: item?.currentValue ?? "", placeholder: "0" })}${field("investmentDate", "Start date (optional)", { type: "date", required: false, value: item?.investmentDate || "" })}${field("accountId", "Connected account", { required: false, choices: linkedAccounts, value: item?.accountId || "", full: true })}${field("goalId", "Savings goal (optional)", { required: false, choices: linkedGoals, value: item?.goalId || "", full: true })}<p class="form-hint full">The value counts toward the linked goal. Keep the goal’s saved amount exclusive of linked entries.</p><p class="form-hint full">Savings linked to a bank account are included in its balance. Exclude this amount from the account’s starting balance and recorded transactions to avoid counting it twice. Other investments count separately.</p></div>`;
  } else if (kind === "plan-link-view") {
    title = "Linked action";
    const link = item.link;
    const action = (state.planCompletions || []).find((entry) => entry.budgetItemId === item.id);
    const target = link.kind === "goal_progress" ? state.goals.find((goal) => goal.id === link.goalId)?.name
      : link.kind === "existing_holding" ? state.holdings.find((holding) => holding.id === link.holdingId)?.name : link.name;
    const actionLabel = link.kind === "goal_progress" ? "Goal progress" : "Investment";
    fields = `<div class="form-fields">
      <p class="plan-form-description"><strong>${escapeHtml(item.label)}</strong><span>${actionLabel} · ${escapeHtml(target || "Linked record")}</span></p>
      <p class="form-hint full">Recorded amount ${moneyHtml(action?.amount ?? item.amount)}. This row is marked done.</p>
      <p class="form-hint full">Reopen the row to change its link. This reverses the recorded action.</p>
      <button class="button button-outline" type="button" data-reopen-plan="${escapeHtml(item.id)}">Reopen to edit</button>
    </div>`;
  } else if (kind === "plan-link") {
    title = "Set recording action";
    fields = `<div class="form-fields"><p class="plan-form-description"><strong>${escapeHtml(item.label)}</strong><span>Choose what happens when you mark this row done.</span></p>${field("linkKind", "Action", { full: true, value: item.link?.kind || "none", choices: [
      { value: "none", label: "No linked action" }, { value: "new_holding", label: "Record as investment" },
      { value: "existing_holding", label: "Add to an existing investment" }, { value: "goal_progress", label: "Add to a goal’s progress" },
      ...(item.link?.kind === "loan_payment" ? [{ value: "loan_payment", label: "Legacy loan payment — select a replacement" }] : []),
    ] })}${item.link?.kind === "loan_payment" ? '<p class="form-hint full">Select “Add to a goal’s progress” and choose your car loan goal.</p>' : ""}${item.completed ? '<p class="form-hint full">Saving a recording action will reopen this row.</p>' : ""}<div id="plan-link-fields" class="full form-fields"></div><p class="form-hint full">The row amount is recorded automatically. Account balances are not adjusted.</p></div>`;
  } else if (kind === "monthly-extra-money") {
    title = item ? "Edit additional money" : "Add additional money";
    fields = `<div class="form-fields">
      ${field("sourceType", "Source type", { choices: [{ value: "other", label: "Other money" }, { value: "goal", label: "From a goal" }], value: item?.goalId ? "goal" : "other", full: true })}
      ${field("name", "Name or purpose", { value: item?.name || "", placeholder: "e.g. Car repair", full: true })}
      ${field("amount", "Amount", { type: "number", min: 0.01, value: item?.amount ?? "", full: true })}
      <div id="extra-money-goal-fields" class="full form-fields"></div>
      <input type="hidden" name="month" value="${escapeHtml(item?.month || activeMonth)}" />
    </div>`;
  } else if (kind === "goal-activity") {
    const activityKind = item?.kind || extra.kind || "contribution";
    const goalId = item?.goalId || extra.goalId;
    const goal = state.goals.find((entry) => entry.id === goalId);
    title = `${item ? "Edit" : "Record"} ${activityKind === "spend" ? "spending" : "contribution"}`;
    fields = `<div class="form-fields">
      <p class="plan-form-description"><strong>${escapeHtml(goal?.name || "Goal")}</strong><span>${activityKind === "spend" ? "Reduces the available goal balance." : "Increases the available goal balance."}</span></p>
      ${field("name", activityKind === "spend" ? "What was it spent on?" : "Contribution name", { value: item?.name || "", placeholder: activityKind === "spend" ? "e.g. Car repair" : "e.g. January savings", full: true })}
      ${field("amount", "Amount", { type: "number", min: 0.01, value: item?.amount ?? "", full: true })}
      ${field("date", "Date", { type: "date", value: item?.date || currentDate(), full: true })}
      <input type="hidden" name="goalId" value="${escapeHtml(goalId)}" /><input type="hidden" name="kind" value="${activityKind}" />
      <p class="form-hint full">This tracks the goal only. Account balances and net worth stay unchanged. Avoid entering contributions already linked from the Monthly Plan.</p>
    </div>`;
  } else if (kind === "monthly-spending") {
    title = item ? "Edit spending entry" : "Add monthly spending";
    fields = `<div class="form-fields">
      ${field("name", "Spending name", { value: item?.name || "", placeholder: "e.g. Rent or cook", full: true })}
      ${field("category", "Category", { choices: MONTHLY_SPENDING_CATEGORIES, value: item?.category || MONTHLY_SPENDING_CATEGORIES[0] })}
      ${field("amount", "Amount", { type: "number", value: item?.amount ?? "", min: 0.01 })}
      <input type="hidden" name="month" value="${escapeHtml(item?.month || activeMonth)}" />
      <p class="form-hint full">For ${escapeHtml(monthLabel(item?.month || activeMonth))}. This entry only tracks spending and does not change net worth.</p>
    </div>`;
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
    const planProgress = item?.planProgress || 0;
    const target = savedAmount + investmentValue + planProgress;
    const breakdown = [
      savedAmount > 0 ? `${moneyHtml(savedAmount)} saved` : "",
      investmentValue > 0 ? `${moneyHtml(investmentValue)} invested` : "",
      planProgress > 0 ? `${moneyHtml(planProgress)} from monthly plan` : "",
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
  document.getElementById("submit-form").hidden = kind === "plan-link-view";
  document.getElementById("cancel-form").textContent = kind === "plan-link-view" ? "Close" : "Cancel";
  document.getElementById("form-dialog").dataset.kind = kind;
  document.getElementById("form-dialog").showModal();
  applyPrivacyMode();
  if (kind === "transaction") {
    const typeInput = form.elements.namedItem("type");
    typeInput.addEventListener("change", updateTransferFields);
    form.elements.namedItem("date").addEventListener("change", updateTransferFields);
    updateTransferFields();
  }
  if (kind === "account") {
    const type = form.elements.namedItem("type");
    const retirement = form.elements.namedItem("isRetirementAccount");
    const updateRetirement = () => {
      retirement.disabled = type.value === "Credit card";
      if (retirement.disabled) retirement.checked = false;
    };
    type.addEventListener("change", updateRetirement);
    updateRetirement();
  }
  if (kind === "holding") {
    form.elements.namedItem("type").addEventListener("change", updateHoldingFields);
    updateHoldingFields();
  }
  if (kind === "plan-link") {
    form.elements.namedItem("linkKind").addEventListener("change", () => renderPlanLinkFields(item));
    renderPlanLinkFields(item);
  }
  if (kind === "goal") {
    form.elements.namedItem("trackingMode").addEventListener("change", updateGoalTrackingFields);
    updateGoalTrackingFields();
  }
  if (kind === "monthly-extra-money") {
    form.elements.namedItem("sourceType").addEventListener("change", () => renderExtraMoneyGoalFields(item));
    renderExtraMoneyGoalFields(item);
  }
}

function updateGoalTrackingFields() {
  const annual = document.getElementById("field-trackingMode").value === "annual_funding";
  document.getElementById("funding-year-field").hidden = !annual;
  const year = document.getElementById("goal-funding-year");
  year.disabled = !annual;
  year.required = annual;
}

function renderExtraMoneyGoalFields(item) {
  const container = document.getElementById("extra-money-goal-fields");
  const isGoal = document.getElementById("field-sourceType").value === "goal";
  container.innerHTML = isGoal ? `
    ${field("goalId", "Goal", { full: true, value: item?.goalId || "", choices: [
      { value: "", label: "Choose a goal" }, ...state.goals.filter((goal) => !goal.archivedAt || goal.id === item?.goalId)
        .map((goal) => ({ value: goal.id, label: goal.name })),
    ] })}
    ${field("date", "Spending date", { full: true, type: "date", value: item?.date || (activeMonth === currentMonth() ? currentDate() : `${activeMonth}-01`) })}
    <p class="form-hint full">This amount is recorded as spending from the goal. The date must be in the selected month.</p>` : "";
}

function renderPlanLinkFields(item) {
  const kind = document.getElementById("field-linkKind").value;
  const link = item.link?.kind === kind ? item.link : {};
  const container = document.getElementById("plan-link-fields");
  if (kind === "new_holding") {
    const accounts = [{ value: "", label: "Not linked" }, ...state.accounts.map((account) => ({ value: account.id, label: account.name }))];
    const goals = [{ value: "", label: "Not linked" }, ...state.goals.filter((goal) => !goal.archivedAt).map((goal) => ({ value: goal.id, label: goal.name }))];
    container.innerHTML = `${field("linkName", "Investment name", { value: link.name || item.label, full: true })}
      ${field("holdingType", "Investment type", { choices: HOLDING_TYPES, value: link.type || "Fixed deposit" })}
      ${field("accountId", "Connected account", { choices: accounts, value: link.accountId || "", required: false })}
      ${field("goalId", "Savings goal", { choices: goals, value: link.goalId || "", required: false, full: true })}
      <p class="form-hint full">Savings require a linked savings or checking account.</p>`;
  } else if (kind === "existing_holding") {
    const holdings = [{ value: "", label: "Choose an investment" }, ...state.holdings.filter((holding) => !holding.archivedAt)
      .map((holding) => ({ value: holding.id, label: `${holding.name} · ${holding.type}` }))];
    container.innerHTML = field("holdingId", "Existing investment", { choices: holdings, value: link.holdingId || "", full: true });
  } else if (kind === "goal_progress") {
    const goals = [{ value: "", label: "Choose a goal" }, ...state.goals.filter((goal) => !goal.archivedAt)
      .map((goal) => ({ value: goal.id, label: goal.name }))];
    container.innerHTML = `${field("goalId", "Goal", { choices: goals, value: link.goalId || "", full: true })}
      <p class="form-hint full">Adds the row amount to goal progress without creating an investment or changing net worth.</p>`;
  } else if (kind === "loan_payment") {
    container.innerHTML = '<p class="form-hint full">Choose a replacement action to continue.</p>';
  } else container.innerHTML = "";
  applyPrivacyMode();
}

function updateHoldingFields() {
  const form = document.getElementById("entry-form");
  const isSavings = form.elements.namedItem("type").value === "Savings";
  const accountSelect = form.elements.namedItem("accountId");
  const selected = accountSelect.value;
  const accounts = state.accounts.filter((account) => !isSavings || ["Savings", "Checking"].includes(account.type));
  accountSelect.replaceChildren(new Option(isSavings ? "Choose a bank account" : "Not linked", ""));
  for (const account of accounts) accountSelect.add(new Option(`${account.name} · ${account.type}`, account.id));
  accountSelect.required = isSavings;
  accountSelect.value = accounts.some((account) => account.id === selected) ? selected : "";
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
  if (kind === "plan-link") {
    if (values.linkKind === "loan_payment") {
      showToast("Choose a goal or another action to replace the legacy loan link.");
      return;
    }
    const legacyAction = (state.planCompletions || []).find((entry) => entry.budgetItemId === recordId && entry.kind === "loan_payment");
    if (legacyAction && !window.confirm("Replace the legacy loan payment? Its recorded entry and any source account deduction will be reversed. You can then mark the row done again.")) return;
    const link = values.linkKind === "none" ? null : values.linkKind === "new_holding"
      ? { kind: values.linkKind, name: values.linkName, type: values.holdingType, accountId: values.accountId || null, goalId: values.goalId || null }
      : values.linkKind === "existing_holding" ? { kind: values.linkKind, holdingId: values.holdingId }
        : values.linkKind === "goal_progress" ? { kind: values.linkKind, goalId: values.goalId }
          : { kind: values.linkKind, name: values.linkName };
    const saved = await saveRequest(`/api/budget-items/${encodeURIComponent(recordId)}/link`, "PUT", { link, replaceLegacy: Boolean(legacyAction) }, "Plan link saved.");
    if (saved) document.getElementById("form-dialog").close();
    return;
  }
  let endpoint = "";
  let payload = values;
  let method = isEditing ? "PUT" : "POST";
  if (kind === "goal-activity") {
    endpoint = `/api/goal-activities${isEditing ? `/${encodeURIComponent(recordId)}` : ""}`;
  } else if (kind === "monthly-extra-money") {
    endpoint = `/api/monthly-extra-money${isEditing ? `/${encodeURIComponent(recordId)}` : ""}`;
    payload = { ...values, goalId: values.sourceType === "goal" ? values.goalId : null, date: values.sourceType === "goal" ? values.date : null };
  } else if (kind === "monthly-spending") {
    endpoint = `/api/monthly-spending${isEditing ? `/${encodeURIComponent(recordId)}` : ""}`;
  } else if (kind === "account" || kind === "goal" || kind === "transaction" || kind === "savings-target" || kind === "holding") {
    const resource = kind === "savings-target" ? "savings-targets" : `${kind}s`;
    endpoint = `/api/${resource}${isEditing ? `/${encodeURIComponent(recordId)}` : ""}`;
    if (kind === "account") {
      payload = { ...values, isRetirementAccount: values.isRetirementAccount === "on" };
    } else if (kind === "transaction") {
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
  const collections = { account: "accounts", goal: "goals", transaction: "transactions", budget: "budgetItems", "savings-target": "savingsTargets", holding: "holdings", "monthly-spending": "monthlySpending", "monthly-extra-money": "extraMoney", "goal-activity": "goalActivities" };
  const collection = collections[kind];
  if (!collection) return;
  const item = state[collection].find((entry) => entry.id === recordId);
  if (!item || !window.confirm(`Remove "${item.name || item.label || item.description || "this record"}"?`)) return;
  if (hasPendingMonthlyChanges()) {
    try {
      await flushMonthlyChanges();
    } catch (error) {
      showToast(`Could not save monthly sheet changes: ${error.message}`);
      return;
    }
  }
  const resource = { account: "accounts", goal: "goals", transaction: "transactions", budget: "budget-items", "savings-target": "savings-targets", holding: "holdings", "monthly-spending": "monthly-spending", "monthly-extra-money": "monthly-extra-money", "goal-activity": "goal-activities" }[kind];
  try {
    await api(`/api/${resource}/${encodeURIComponent(recordId)}`, { method: "DELETE" });
    await refreshState();
    showToast("Record removed.");
  } catch (error) {
    showToast(error.message);
  }
}

async function setGoalArchived(recordId, archived) {
  const goal = state.goals.find((item) => item.id === recordId);
  if (!goal) return;
  const linkedCount = state.holdings.filter((holding) => holding.goalId === recordId).length;
  if (linkedCount && !window.confirm(archived
    ? `Archive this goal and its ${linkedCount} linked holdings? Their values will be excluded from net worth and account totals.`
    : `Restore this goal and its ${linkedCount} linked holdings? Their values will count toward net worth again.`)) return;
  await saveRequest(`/api/goals/${encodeURIComponent(recordId)}`, "PUT", { archived },
    archived ? "Goal archived." : "Goal restored.");
}

function openProgressForm(kind, recordId) {
  const item = state.goals.find((entry) => entry.id === recordId);
  if (kind === "goal" && item) openForm("goal-progress", item);
}

async function reopenPlanForEditing(recordId) {
  const action = (state.planCompletions || []).find((entry) => entry.budgetItemId === recordId);
  const detail = action?.kind === "goal_progress" ? "The contribution will be removed from goal progress."
    : action?.kind === "new_holding" ? "The investment created by this row will be deleted if unchanged."
      : action?.kind === "existing_holding" ? "The contribution will be subtracted from the investment."
        : "The recorded action will be removed.";
  if (action && !window.confirm(`Reopen this row? ${detail} Any source account deduction will be reversed.`)) return;
  const saved = await saveRequest(`/api/budget-items/${encodeURIComponent(recordId)}/reopen`, "POST", {}, "Plan row reopened.");
  const dialog = document.getElementById("form-dialog");
  if (saved && dialog.open && document.getElementById("entry-form").dataset.kind === "plan-link-view") {
    const item = state.budgetItems.find((entry) => entry.id === recordId);
    dialog.close();
    if (item) openForm("plan-link", item);
  }
}

function openEditForm(kind, recordId) {
  const collection = { account: state.accounts, goal: state.goals, transaction: state.transactions, "savings-target": state.savingsTargets, holding: state.holdings, "monthly-spending": state.monthlySpending, "monthly-extra-money": state.extraMoney, "goal-activity": state.goalActivities }[kind];
  const item = collection?.find((entry) => entry.id === recordId);
  if (item) openForm(kind, item);
}

function budgetRowValues(row) {
  return {
    id: row.dataset.budgetRow,
    label: row.querySelector(".budget-label-input").value,
    amount: row.querySelector(".budget-amount-input").value,
    completed: row.querySelector(".budget-completed-input").checked,
    allocationType: row.querySelector(".budget-category-input")?.value || null,
  };
}

function sameBudgetRowValues(row, values) {
  const current = budgetRowValues(row);
  return current.label === values.label
    && current.amount === values.amount
    && current.completed === values.completed
    && current.allocationType === values.allocationType;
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
          savedItem.allocationType = values.allocationType;
        }
        const action = (state.planCompletions || []).find((entry) => entry.budgetItemId === values.id);
        if (action && values.completed) {
          action.amount = Number(values.amount);
          action.label = values.label.trim();
        }
      }
      renderMonthlyTotals();
      renderPlanSyncNotice();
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
  const goalActivity = event.target.closest("[data-goal-activity]");
  const editLink = event.target.closest("[data-edit]");
  const goalArchive = event.target.closest("[data-goal-archive]");
  const planLink = event.target.closest("[data-plan-link]");
  const reopenPlan = event.target.closest("[data-reopen-plan]");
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
  if (goalActivity) openForm("goal-activity", null, { goalId: goalActivity.dataset.id, kind: goalActivity.dataset.goalActivity });
  if (editLink) openEditForm(editLink.dataset.edit, editLink.dataset.id);
  if (goalArchive) setGoalArchived(goalArchive.dataset.id, goalArchive.dataset.goalArchive === "archive");
  if (planLink) {
    const item = state.budgetItems.find((entry) => entry.id === planLink.dataset.planLink);
    if (item) openForm(item.completed && item.link && item.link.kind !== "loan_payment" ? "plan-link-view" : "plan-link", item);
  }
  if (reopenPlan) reopenPlanForEditing(reopenPlan.dataset.reopenPlan);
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
  if (event.target.matches(".budget-completed-input") && !event.target.checked) {
    const row = event.target.closest("[data-budget-row]");
    const item = state.budgetItems.find((entry) => entry.id === row?.dataset.budgetRow);
    if (item?.link && item.completed) {
      event.target.checked = true;
      const action = (state.planCompletions || []).find((entry) => entry.budgetItemId === item.id);
      if (action) {
        const detail = action.kind === "loan_payment"
          ? "The legacy loan payment record will be removed."
          : action.kind === "goal_progress" ? "This amount will be removed from goal progress."
            : action.kind === "new_holding" ? "The investment created by this row will be deleted if unchanged."
              : "The recorded amount will be subtracted from the existing investment.";
        if (!window.confirm(`Reopen this row? ${detail} Any source account deduction will be reversed.`)) return;
      }
      saveRequest(`/api/budget-items/${encodeURIComponent(item.id)}/reopen`, "POST", {}, "Plan row reopened.");
      return;
    }
  }
  if (event.target.matches(".budget-completed-input") && event.target.checked) {
    const row = event.target.closest("[data-budget-row]");
    const item = state.budgetItems.find((entry) => entry.id === row?.dataset.budgetRow);
    if (item?.link) {
      event.target.checked = false;
      if (item.link.kind === "loan_payment") {
        openForm("plan-link", item);
        return;
      }
      if (!(Number(item.amount) > 0)) {
        showToast("Enter a positive amount before completing this action.");
        row.querySelector(".budget-amount-input").focus();
        return;
      }
      const checkbox = event.target;
      checkbox.disabled = true;
      const date = item.month === currentMonth() ? currentDate() : `${item.month}-01`;
      saveRequest(`/api/budget-items/${encodeURIComponent(item.id)}/complete`, "POST",
        { amount: item.amount, date }, "Plan action recorded.").finally(() => { checkbox.disabled = false; });
      return;
    }
  }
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
      item.allocationType = values.allocationType;
    }
    dirtyBudgetRows.add(values.id);
    renderMonthlyTotals();
    scheduleBudgetSave();
  }
});
document.addEventListener("change", (event) => {
  if (event.target.matches(".budget-category-input")) {
    event.target.dataset.category = event.target.value;
    const row = event.target.closest("[data-budget-row]");
    if (row) {
      const item = state.budgetItems.find((entry) => entry.id === row.dataset.budgetRow);
      if (item) item.allocationType = event.target.value || null;
      dirtyBudgetRows.add(row.dataset.budgetRow);
      renderMonthlyTotals();
      scheduleBudgetSave(0);
    }
  }
  if (event.target.closest("#holding-filters")) renderHoldingRows();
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
document.getElementById("sync-plan-amounts").addEventListener("click", async () => {
  if (!window.confirm("Update the recorded goal and investment contributions to match this month's Plan amounts?")) return;
  await saveRequest(`/api/months/${encodeURIComponent(activeMonth)}/sync-plan-amounts`, "POST", {}, "Recorded amounts synced.");
});
document.getElementById("cancel-form").addEventListener("click", () => document.getElementById("form-dialog").close());
document.getElementById("export-button").addEventListener("click", exportBackup);
document.getElementById("demo-toggle").addEventListener("click", toggleDemo);
document.getElementById("include-retirement").addEventListener("change", (event) => {
  includeRetirement = event.target.checked;
  localStorage.setItem("ledgerly-include-retirement", String(includeRetirement));
  if (state) {
    renderAccounts();
    applyPrivacyMode();
  }
});
document.querySelectorAll("[data-privacy-toggle]").forEach((toggle) => {
  toggle.addEventListener("click", () => setPrivacyMode(!financialValuesMasked));
});
document.getElementById("import-button").addEventListener("click", () => document.getElementById("import-file").click());
document.getElementById("import-file").addEventListener("change", (event) => {
  importBackup(event.target.files[0]);
  event.target.value = "";
});
document.getElementById("copy-month-button").addEventListener("click", copySelectedMonth);
document.getElementById("copy-spending-button").addEventListener("click", copyMonthlySpending);
document.getElementById("profile-form").addEventListener("submit", saveProfile);
document.getElementById("emergency-source").addEventListener("change", updateEmergencySourceField);
document.getElementById("emergency-form").addEventListener("submit", saveEmergencySavings);
window.addEventListener("beforeunload", (event) => {
  if (!hasPendingMonthlyChanges()) return;
  event.preventDefault();
  event.returnValue = "";
});

applyPrivacyMode();
initializeGoalReordering();

initialize().catch((error) => {
  console.error("Could not initialize Ledgerly.", error);
  showToast(`Could not load the local database: ${error.message}`);
});

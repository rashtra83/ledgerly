const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { openDatabase } = require("../database");
const { createFinanceServer } = require("../server");

test("demo sessions use independent sample data and leave the local database unchanged", async (t) => {
  const database = await openDatabase(":memory:");
  const server = createFinanceServer(database);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    database.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const real = await (await fetch(`${base}/api/state?month=2027-01`)).json();
  const started = await fetch(`${base}/api/demo-session`, { method: "POST" });
  assert.equal(started.status, 201);
  const { id } = await started.json();
  const demo = `${base}/api/demo-data/${id}/api`;
  const sample = await (await fetch(`${demo}/state?month=2027-01`)).json();
  assert.equal(sample.profile.displayName, "Alex Morgan");
  assert.ok(sample.accounts.length && sample.goals.length && sample.holdings.length);
  const changed = await fetch(`${demo}/profile`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ displayName: "Demo edit", currency: "INR" }),
  });
  assert.equal(changed.status, 200);
  assert.deepEqual(await (await fetch(`${base}/api/state?month=2027-01`)).json(), real);
  await fetch(`${base}/api/demo-session/${id}`, { method: "DELETE" });
  assert.equal((await fetch(`${demo}/state?month=2027-01`)).status, 410);
});

function statementPdf(transactionLine) {
  const stream = `BT /F1 12 Tf 50 750 Td (${transactionLine}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(pdf);
}

test("HTTP API persists profile, monthly rows, and transactions", async (t) => {
  const database = await openDatabase(":memory:");
  const server = createFinanceServer(database);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(() => {
    database.close();
    resolve();
  })));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (endpoint, method = "GET", data) => {
    const response = await fetch(`${base}${endpoint}`, {
      method,
      headers: data ? { "Content-Type": "application/json" } : {},
      body: data ? JSON.stringify(data) : undefined,
    });
    return { response, body: await response.json() };
  };

  const { response: profileResponse } = await request("/api/profile", "POST", { displayName: "Rashtra", currency: "INR" });
  assert.equal(profileResponse.status, 200);
  const { response: accountResponse, body: account } = await request("/api/accounts", "POST", {
    name: "Salary account", type: "Checking", startingBalance: 0,
  });
  assert.equal(accountResponse.status, 201);
  const { body: budgetItem } = await request("/api/budget-items", "POST", {
    month: "2026-12", section: "plan", label: "Mom", amount: 15000, completed: true,
  });
  assert.equal(budgetItem.amount, 15000);
  assert.equal(budgetItem.completed, true);
  const { response: negativePlanResponse, body: negativePlan } = await request("/api/budget-items", "POST", {
    month: "2026-10", section: "plan", label: "Last Month Left", amount: -69668, completed: false,
  });
  assert.equal(negativePlanResponse.status, 201);
  assert.equal(negativePlan.amount, -69668);
  const { response: negativeCardResponse, body: negativeCardBody } = await request("/api/budget-items", "POST", {
    month: "2026-10", section: "credit_card", label: "Invalid card row", amount: -1,
  });
  assert.equal(negativeCardResponse.status, 400);
  assert.match(negativeCardBody.error, /valid amount/);
  const { response: autosaveResponse, body: autosaveResult } = await request("/api/budget-items", "PUT", {
    items: [{ id: budgetItem.id, label: "Mom", amount: 15000, completed: false }],
  });
  assert.equal(autosaveResponse.status, 200);
  assert.deepEqual(autosaveResult, { updated: 1 });
  const { response: salaryResponse, body: salaryResult } = await request("/api/months/2026-12/salary", "PUT", { salaryReceived: 25000 });
  assert.equal(salaryResponse.status, 200);
  assert.equal(salaryResult.salaryReceived, 25000);
  const { body: transaction } = await request("/api/transactions", "POST", {
    type: "expense", amount: 50, description: "Coffee", category: "Food & dining", date: "2026-12-23", accountId: account.id,
  });
  assert.equal(transaction.amount, 50);
  const { body: state } = await request("/api/state?month=2026-12");
  assert.equal(state.accounts[0].currentBalance, -50);
  assert.equal(state.budgetItems[0].amount, 15000);
  assert.equal(state.budgetItems[0].completed, false);
  assert.equal(state.salaryReceived, 25000);
  const { response: copyResponse, body: copied } = await request("/api/months/2027-01/copy", "POST", { sourceMonth: "2026-12" });
  assert.equal(copyResponse.status, 201);
  assert.equal(copied.items[0].amount, 15000);
  assert.equal(copied.items[0].completed, false);
  const { body: copiedState } = await request("/api/state?month=2027-01");
  assert.equal(copiedState.salaryReceived, 25000);
  const { response: invalidSalaryResponse, body: invalidSalaryBody } = await request("/api/months/2026-12/salary", "PUT", { salaryReceived: -1 });
  assert.equal(invalidSalaryResponse.status, 400);
  assert.match(invalidSalaryBody.error, /valid amount/);
  const removedTemplateResponse = await fetch(`${base}/api/months/2027-02/starter-template`, { method: "POST" });
  assert.equal(removedTemplateResponse.status, 404);
  const { response: invalidResponse, body: invalidBody } = await request("/api/profile", "POST", { displayName: "", currency: "INR" });
  assert.equal(invalidResponse.status, 400);
  assert.match(invalidBody.error, /Display name/);
  const crossOrigin = await fetch(`${base}/api/profile`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://example.invalid" },
    body: JSON.stringify({ displayName: "Attacker", currency: "INR" }),
  });
  assert.equal(crossOrigin.status, 403);
  const wrongContentType = await fetch(`${base}/api/profile`, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({ displayName: "Rashtra", currency: "INR" }),
  });
  assert.equal(wrongContentType.status, 415);
});

test("HTTP API tracks savings targets from transfers and copies targets without contributions", async (t) => {
  const database = await openDatabase(":memory:");
  const server = createFinanceServer(database);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(() => {
    database.close();
    resolve();
  })));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (endpoint, method = "GET", data) => {
    const response = await fetch(`${base}${endpoint}`, {
      method,
      headers: data ? { "Content-Type": "application/json" } : {},
      body: data ? JSON.stringify(data) : undefined,
    });
    return { response, body: await response.json() };
  };
  const { body: bank } = await request("/api/accounts", "POST", {
    name: "Spending", type: "Checking", startingBalance: 10000,
  });
  const { body: investment } = await request("/api/accounts", "POST", {
    name: "MF", type: "Investment", startingBalance: 0,
  });
  const { response: targetResponse, body: target } = await request("/api/savings-targets", "POST", {
    month: "2027-01", name: "MF", target: 5000,
  });
  assert.equal(targetResponse.status, 201);
  const { body: transfer } = await request("/api/transactions", "POST", {
    type: "transfer", amount: 1200, date: "2027-01-15",
    accountId: bank.id, destinationAccountId: investment.id, savingsTargetId: target.id,
  });
  assert.equal(transfer.savingsTargetId, target.id);
  const { body: state } = await request("/api/state?month=2027-01");
  assert.equal(state.savingsTargets[0].contributed, 1200);
  assert.equal(state.savingsTargets[0].manualSaved, null);
  assert.equal(state.netWorth, 10000);
  const { body: manuallyUpdatedTarget } = await request(
    `/api/savings-targets/${encodeURIComponent(target.id)}`,
    "PUT",
    { manualSaved: 400 },
  );
  assert.equal(manuallyUpdatedTarget.manualSaved, 400);
  assert.equal(manuallyUpdatedTarget.contributed, 400);

  const { response: copyResponse, body: copied } = await request("/api/months/2027-02/copy", "POST", {
    sourceMonth: "2027-01",
  });
  assert.equal(copyResponse.status, 201);
  assert.equal(copied.savingsTargets.length, 1);
  assert.equal(copied.savingsTargets[0].target, 5000);
  assert.equal(copied.savingsTargets[0].manualSaved, null);
  assert.notEqual(copied.savingsTargets[0].id, target.id);
  const { body: copiedState } = await request("/api/state?month=2027-02");
  assert.equal(copiedState.savingsTargets.find((item) => item.month === "2027-02").contributed, 0);
});

test("HTTP API loads missing default credit card rows without replacing existing values", async (t) => {
  const database = await openDatabase(":memory:");
  const server = createFinanceServer(database);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(() => {
    database.close();
    resolve();
  })));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (endpoint, method = "GET", data) => {
    const response = await fetch(`${base}${endpoint}`, {
      method,
      headers: data ? { "Content-Type": "application/json" } : {},
      body: data ? JSON.stringify(data) : undefined,
    });
    return { response, body: await response.json() };
  };
  const { body: existing } = await request("/api/budget-items", "POST", {
    month: "2027-01", section: "credit_card", label: "HDFC Diners Black", amount: 12500, completed: true,
  });
  const { response: loadResponse, body: loadResult } = await request(
    "/api/months/2027-01/load-default-credit-cards",
    "POST",
    {},
  );
  assert.equal(loadResponse.status, 200);
  assert.deepEqual(loadResult, { month: "2027-01", added: 3, skipped: 1 });
  const { body: state } = await request("/api/state?month=2027-01");
  const cardRows = state.budgetItems.filter((item) => item.section === "credit_card");
  assert.equal(cardRows.length, 4);
  assert.equal(cardRows.find((item) => item.id === existing.id).amount, 12500);
  assert.equal(cardRows.find((item) => item.label === "SBI Cashback").amount, 0);

  const { body: repeatedLoad } = await request(
    "/api/months/2027-01/load-default-credit-cards",
    "POST",
    {},
  );
  assert.deepEqual(repeatedLoad, { month: "2027-01", added: 0, skipped: 4 });
});

test("HTTP API clears only the requested section for the selected month", async (t) => {
  const database = await openDatabase(":memory:");
  const server = createFinanceServer(database);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(() => {
    database.close();
    resolve();
  })));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (endpoint, method = "GET", data) => {
    const response = await fetch(`${base}${endpoint}`, {
      method,
      headers: data ? { "Content-Type": "application/json" } : {},
      body: data ? JSON.stringify(data) : undefined,
    });
    return { response, body: await response.json() };
  };
  await request("/api/budget-items", "POST", {
    month: "2026-12", section: "plan", label: "Rent", amount: 1500,
  });
  await request("/api/budget-items", "POST", {
    month: "2026-12", section: "credit_card", label: "HDFC", amount: 2500,
  });
  await request("/api/savings-targets", "POST", {
    month: "2026-12", name: "FD", target: 5000,
  });

  for (const section of ["plan", "credit_card", "savings"]) {
    const { response, body } = await request(
      `/api/months/2026-12/sections/${section}`,
      "DELETE",
    );
    assert.equal(response.status, 200);
    assert.equal(body.removed, 1);
    assert.equal(body.month, "2026-12");
    assert.equal(body.section, section);
  }
  const { body: state } = await request("/api/state?month=2026-12");
  assert.equal(state.budgetItems.length, 0);
  assert.equal(state.savingsTargets.filter((item) => item.month === "2026-12").length, 0);
});

test("HTTP API updates savings defaults and loads only missing targets", async (t) => {
  const database = await openDatabase(":memory:");
  const server = createFinanceServer(database);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(() => {
    database.close();
    resolve();
  })));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (endpoint, method = "GET", data) => {
    const response = await fetch(`${base}${endpoint}`, {
      method,
      headers: data ? { "Content-Type": "application/json" } : {},
      body: data ? JSON.stringify(data) : undefined,
    });
    return { response, body: await response.json() };
  };

  const { body: existing } = await request("/api/savings-targets", "POST", {
    month: "2027-03", name: "FD", target: 120000,
  });
  const { response: updateResponse, body: updated } = await request(
    "/api/savings-target-defaults",
    "PUT",
    { items: [{ name: "FD", target: 100000 }, { name: "MF", target: 50000 }] },
  );
  assert.equal(updateResponse.status, 200);
  assert.deepEqual(updated.items, [{ name: "FD", target: 100000 }, { name: "MF", target: 50000 }]);

  const { response: loadResponse, body: loadResult } = await request(
    "/api/months/2027-03/load-savings-target-defaults",
    "POST",
    {},
  );
  assert.equal(loadResponse.status, 200);
  assert.deepEqual(loadResult, { month: "2027-03", added: 1, skipped: 1 });
  const { body: state } = await request("/api/state?month=2027-03");
  assert.equal(state.savingsTargets.find((item) => item.id === existing.id).target, 120000);
  assert.equal(state.savingsTargets.find((item) => item.name === "MF").target, 50000);
  assert.deepEqual(state.savingsTargetDefaults, updated.items);

  const { response: invalidResponse } = await request("/api/savings-target-defaults", "PUT", {
    items: [{ name: "Same", target: 10 }, { name: "same", target: 20 }],
  });
  assert.equal(invalidResponse.status, 400);
});

test("HTTP API stores current holdings linked to accounts and includes them in net worth", async (t) => {
  const database = await openDatabase(":memory:");
  const server = createFinanceServer(database);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(() => {
    database.close();
    resolve();
  })));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (endpoint, method = "GET", data) => {
    const response = await fetch(`${base}${endpoint}`, {
      method,
      headers: data ? { "Content-Type": "application/json" } : {},
      body: data ? JSON.stringify(data) : undefined,
    });
    return { response, body: await response.json() };
  };
  const { body: account } = await request("/api/accounts", "POST", {
    name: "Brokerage", type: "Investment", startingBalance: 500,
  });
  const { body: goal } = await request("/api/goals", "POST", {
    name: "Long-term goal", target: 50000, saved: 1000,
  });
  const { response: createResponse, body: holding } = await request("/api/holdings", "POST", {
    name: "Company shares", type: "Stocks", accountId: account.id, goalId: goal.id, currentValue: 12500,
    investmentDate: "2023-05-15",
  });
  assert.equal(createResponse.status, 201);
  assert.equal(holding.accountName, "Brokerage");
  assert.equal(holding.goalName, "Long-term goal");
  assert.equal(holding.investmentDate, "2023-05-15");
  const { body: state } = await request("/api/state?month=2026-12");
  assert.equal(state.holdings[0].currentValue, 12500);
  assert.equal(state.goals[0].investmentValue, 12500);
  assert.equal(state.netWorth, 13000);
  const { response: updateResponse, body: updated } = await request(`/api/holdings/${holding.id}`, "PUT", {
    name: "Company shares", type: "Stocks", accountId: account.id, goalId: goal.id, currentValue: 15000,
    investmentDate: "2024-05-15",
  });
  assert.equal(updateResponse.status, 200);
  assert.equal(updated.currentValue, 15000);
  assert.equal(updated.investmentDate, "2024-05-15");
  const { response: goalDeleteResponse } = await request(`/api/goals/${goal.id}`, "DELETE");
  assert.equal(goalDeleteResponse.status, 200);
  const { body: afterGoalDelete } = await request("/api/state?month=2026-12");
  assert.equal(afterGoalDelete.holdings[0].goalId, null);
  const { response: deleteResponse } = await request(`/api/holdings/${holding.id}`, "DELETE");
  assert.equal(deleteResponse.status, 200);
  const { body: afterDelete } = await request("/api/state?month=2026-12");
  assert.equal(afterDelete.holdings.length, 0);
  assert.equal(afterDelete.netWorth, 500);
});

test("HTTP server exposes only the intended static files", async (t) => {
  const database = await openDatabase(":memory:");
  const server = createFinanceServer(database);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(() => {
    database.close();
    resolve();
  })));
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/`)).status, 200);
  for (const route of ["/accounts", "/monthly", "/spending", "/goals", "/investments", "/profile"]) {
    const response = await fetch(`${base}${route}`);
    assert.equal(response.status, 200, `${route} should load the app shell`);
    assert.match(response.headers.get("content-type"), /text\/html/);
  }
  assert.equal((await fetch(`${base}/unknown-page`)).status, 404);
  assert.equal((await fetch(`${base}/database.js`)).status, 404);
  assert.equal((await fetch(`${base}/api/profile`, { method: "DELETE" })).status, 404);
});

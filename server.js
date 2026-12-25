const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { openDatabase, fail, month } = require("./database");
const { createDemoDatabase } = require("./demo-data");
const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT || 8000);
const ROOT = __dirname;
const DEFAULT_DATABASE = path.join(ROOT, "data", "ledgerly.sqlite");
const STATIC_FILES = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
]);
const APP_ROUTES = new Set(["/accounts", "/monthly", "/spending", "/goals", "/emergency-savings", "/retirement", "/investments", "/profile"]);
const MAX_BODY_BYTES = 2 * 1024 * 1024;
function sendJson(response, statusCode, value) {
  const body = JSON.stringify(value);
  response.writeHead(statusCode, {
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(body);
}

function readJson(request, maxBodyBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    if (!request.headers["content-type"]?.toLowerCase().startsWith("application/json")) {
      reject(Object.assign(new Error("Send request data as application/json."), { statusCode: 415 }));
      return;
    }
    let body = "";
    let tooLarge = false;
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      if (tooLarge) return;
      body += chunk;
      if (Buffer.byteLength(body) > maxBodyBytes) {
        tooLarge = true;
        reject(Object.assign(new Error("Request body is too large."), { statusCode: 413 }));
      }
    });
    request.on("end", () => {
      if (tooLarge) return;
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(Object.assign(new Error("Request body must be valid JSON."), { statusCode: 400 }));
      }
    });
    request.on("error", reject);
  });
}

function matchPath(pathname, expression) {
  const result = pathname.match(expression);
  if (!result) return null;
  try {
    return result.slice(1).map((part) => decodeURIComponent(part));
  } catch {
    fail("Request path is invalid.");
  }
}

async function handleApi(request, response, url, database) {
  const { pathname } = url;
  const method = request.method;
  if (method !== "GET") {
    const origin = request.headers.origin;
    const fetchSite = request.headers["sec-fetch-site"];
    if ((origin && origin !== `http://${request.headers.host}`) || fetchSite === "cross-site") {
      fail("Cross-origin changes are not allowed.", 403);
    }
  }

  if (method === "GET" && pathname === "/api/state") {
    const selectedMonth = url.searchParams.get("month") || new Date().toISOString().slice(0, 7);
    return sendJson(response, 200, database.getState(selectedMonth));
  }
  if (method === "GET" && pathname === "/api/migration-status") {
    return sendJson(response, 200, { complete: database.migrationComplete() });
  }
  if (method === "POST" && pathname === "/api/migrate-legacy") {
    const body = await readJson(request);
    return sendJson(response, 200, database.migrateLegacy(body.legacy ?? null));
  }
  if (method === "GET" && pathname === "/api/backup") {
    return sendJson(response, 200, database.getBackup());
  }
  if (method === "POST" && pathname === "/api/backup") {
    const backup = await readJson(request);
    database.restoreBackup(backup);
    return sendJson(response, 200, { restored: true });
  }
  if (method === "POST" && pathname === "/api/profile") {
    const body = await readJson(request);
    return sendJson(response, 200, { profile: database.updateProfile(body) });
  }
  if (method === "PUT" && pathname === "/api/emergency-savings") {
    return sendJson(response, 200, database.updateEmergencySavings(await readJson(request)));
  }
  if (method === "PUT" && pathname === "/api/savings-target-defaults") {
    return sendJson(response, 200, { items: database.updateSavingsTargetDefaults(await readJson(request)) });
  }
  if (method === "PUT" && pathname === "/api/goal-order") {
    const body = await readJson(request);
    return sendJson(response, 200, database.reorderGoals(body.goalIds));
  }
  const resources = {
    accounts: { create: "createAccount", update: "updateAccount", remove: "deleteAccount" },
    goals: { create: "createGoal", update: "updateGoal", remove: "deleteGoal" },
    investments: { create: "createInvestment", update: "updateInvestment", remove: "deleteInvestment" },
    holdings: { create: "createHolding", update: "updateHolding", remove: "deleteHolding" },
    transactions: { create: "createTransaction", update: "updateTransaction", remove: "deleteTransaction" },
    "savings-targets": { create: "createSavingsTarget", update: "updateSavingsTarget", remove: "deleteSavingsTarget" },
    "monthly-spending": { create: "createMonthlySpending", update: "updateMonthlySpending", remove: "deleteMonthlySpending" },
    "monthly-extra-money": { create: "createExtraMoney", update: "updateExtraMoney", remove: "deleteExtraMoney" },
    "goal-activities": { create: "createGoalActivity", update: "updateGoalActivity", remove: "deleteGoalActivity" },
  };
  for (const [resource, actions] of Object.entries(resources)) {
    if (method === "POST" && pathname === `/api/${resource}`) {
      return sendJson(response, 201, database[actions.create](await readJson(request)));
    }
    const record = matchPath(pathname, new RegExp(`^/api/${resource}/([^/]+)$`));
    if (!record) continue;
    if (method === "PUT") return sendJson(response, 200, database[actions.update](record[0], await readJson(request)));
    if (method === "DELETE") {
      database[actions.remove](record[0]);
      return sendJson(response, 200, { deleted: true });
    }
  }

  if (method === "POST" && pathname === "/api/budget-items") {
    return sendJson(response, 201, database.createBudgetItem(await readJson(request)));
  }
  if (method === "PUT" && pathname === "/api/budget-items") {
    return sendJson(response, 200, database.updateBudgetItems(await readJson(request)));
  }
  const itemRecord = matchPath(pathname, /^\/api\/budget-items\/([^/]+)$/);
  const planLink = matchPath(pathname, /^\/api\/budget-items\/([^/]+)\/link$/);
  if (planLink && method === "PUT") {
    const body = await readJson(request);
    return sendJson(response, 200, database.setPlanLink(planLink[0], body.link ?? null, { replaceLegacy: body.replaceLegacy === true }));
  }
  const planComplete = matchPath(pathname, /^\/api\/budget-items\/([^/]+)\/complete$/);
  if (planComplete && method === "POST") {
    return sendJson(response, 201, database.completePlanLink(planComplete[0], await readJson(request)));
  }
  const planReopen = matchPath(pathname, /^\/api\/budget-items\/([^/]+)\/reopen$/);
  if (planReopen && method === "POST") {
    return sendJson(response, 200, database.reopenPlanLink(planReopen[0]));
  }
  if (itemRecord && method === "PUT") {
    return sendJson(response, 200, database.updateBudgetItem(itemRecord[0], await readJson(request)));
  }
  if (itemRecord && method === "DELETE") {
    database.deleteBudgetItem(itemRecord[0]);
    return sendJson(response, 200, { deleted: true });
  }
  const salaryMonth = matchPath(pathname, /^\/api\/months\/(\d{4}-\d{2})\/salary$/);
  const syncPlan = matchPath(pathname, /^\/api\/months\/(\d{4}-\d{2})\/sync-plan-amounts$/);
  if (syncPlan && method === "POST") return sendJson(response, 200, database.syncPlanAmounts(syncPlan[0]));
  if (salaryMonth && method === "PUT") {
    month(salaryMonth[0]);
    const body = await readJson(request);
    return sendJson(response, 200, database.updateMonthlySalary(salaryMonth[0], body.salaryReceived));
  }
  const copyMonth = matchPath(pathname, /^\/api\/months\/(\d{4}-\d{2})\/copy$/);
  if (copyMonth && method === "POST") {
    month(copyMonth[0]);
    const body = await readJson(request);
    return sendJson(response, 201, database.copyMonthData(copyMonth[0], body.sourceMonth));
  }
  const copySpendingMonth = matchPath(pathname, /^\/api\/months\/(\d{4}-\d{2})\/copy-spending$/);
  if (copySpendingMonth && method === "POST") {
    month(copySpendingMonth[0]);
    const body = await readJson(request);
    return sendJson(response, 201, database.copyMonthlySpending(copySpendingMonth[0], body.sourceMonth));
  }
  const loadSavingsDefaults = matchPath(pathname, /^\/api\/months\/(\d{4}-\d{2})\/load-savings-target-defaults$/);
  if (loadSavingsDefaults && method === "POST") {
    month(loadSavingsDefaults[0]);
    return sendJson(response, 200, database.loadSavingsTargetDefaults(loadSavingsDefaults[0]));
  }
  const loadDefaultCreditCards = matchPath(pathname, /^\/api\/months\/(\d{4}-\d{2})\/load-default-credit-cards$/);
  if (loadDefaultCreditCards && method === "POST") {
    month(loadDefaultCreditCards[0]);
    return sendJson(response, 200, database.loadDefaultCreditCards(loadDefaultCreditCards[0]));
  }
  const clearSection = matchPath(pathname, /^\/api\/months\/(\d{4}-\d{2})\/sections\/(plan|credit_card|savings)$/);
  if (clearSection && method === "DELETE") {
    month(clearSection[0]);
    return sendJson(response, 200, database.clearMonthlySection(clearSection[0], clearSection[1]));
  }
  return sendJson(response, 404, { error: "API endpoint not found." });
}

function createFinanceServer(database) {
  const demoSessions = new Map();
  const closeDemo = (id) => {
    const session = demoSessions.get(id);
    if (!session) return;
    clearTimeout(session.timer);
    session.database.close();
    demoSessions.delete(id);
  };
  const server = http.createServer(async (request, response) => {
    let url;
    try {
      url = new URL(request.url, `http://${HOST}`);
      if (url.pathname.startsWith("/api/")) {
        if (!["GET", "POST", "PUT", "DELETE"].includes(request.method)) {
          response.writeHead(405, { Allow: "GET, POST, PUT, DELETE" });
          response.end();
          return;
        }
        if (request.method !== "GET") {
          const origin = request.headers.origin;
          if ((origin && origin !== `http://${request.headers.host}`) || request.headers["sec-fetch-site"] === "cross-site") {
            fail("Cross-origin changes are not allowed.", 403);
          }
        }
        if (url.pathname === "/api/demo-session" && request.method === "POST") {
          if (demoSessions.size >= 12) fail("Too many active demo sessions. Try again later.", 429);
          const demoDatabase = await createDemoDatabase();
          const id = randomUUID();
          const timer = setTimeout(() => closeDemo(id), 2 * 60 * 60 * 1000);
          timer.unref();
          demoSessions.set(id, { database: demoDatabase, timer });
          return sendJson(response, 201, { id });
        }
        const endDemo = matchPath(url.pathname, /^\/api\/demo-session\/([^/]+)$/);
        if (endDemo && request.method === "DELETE") {
          closeDemo(endDemo[0]);
          return sendJson(response, 200, { closed: true });
        }
        const demoRoute = matchPath(url.pathname, /^\/api\/demo-data\/([^/]+)\/api\/(.+)$/);
        if (demoRoute) {
          const session = demoSessions.get(demoRoute[0]);
          if (!session) fail("Demo session expired. Exit demo and start it again.", 410);
          url.pathname = `/api/${demoRoute[1]}`;
          return await handleApi(request, response, url, session.database);
        }
        await handleApi(request, response, url, database);
        return;
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        response.writeHead(405, { Allow: "GET, HEAD" });
        response.end();
        return;
      }
      const pathname = decodeURIComponent(url.pathname).replace(/\/+$/, "") || "/";
      if (pathname === "/card-analyzer") {
        response.writeHead(302, { Location: "/spending" + url.search });
        response.end();
        return;
      }
      const file = STATIC_FILES.get(pathname) || (APP_ROUTES.has(pathname) ? STATIC_FILES.get("/") : null);
      if (!file) {
        response.writeHead(404);
        response.end("Not found");
        return;
      }
      const content = fs.readFileSync(path.join(ROOT, file[0]));
      response.writeHead(200, {
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
        "Content-Length": content.length,
        "Content-Type": file[1],
        "X-Content-Type-Options": "nosniff",
      });
      response.end(request.method === "HEAD" ? undefined : content);
    } catch (error) {
      const status = Number.isInteger(error.statusCode) ? error.statusCode : 500;
      if (status >= 500) console.error("Request failed:", error);
      if (!response.headersSent) sendJson(response, status, { error: status >= 500 ? "The request could not be completed." : error.message });
      else response.destroy();
    }
  });
  server.on("close", () => { for (const id of demoSessions.keys()) closeDemo(id); });
  return server;
}

function acquireLock(lockPath) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const descriptor = fs.openSync(lockPath, "wx", 0o600);
      fs.writeFileSync(descriptor, String(process.pid));
      fs.closeSync(descriptor);
      return () => { try { fs.unlinkSync(lockPath); } catch {} };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      let existingPid;
      try { existingPid = Number(fs.readFileSync(lockPath, "utf8")); } catch {}
      if (Number.isInteger(existingPid) && existingPid > 0) {
        try {
          process.kill(existingPid, 0);
          fail("Ledgerly is already running. Close the other local server before starting another.", 409);
        } catch (processError) {
          if (processError.statusCode) throw processError;
          if (processError.code !== "ESRCH") throw processError;
        }
      } else {
        fail(`Cannot verify the existing database lock at ${lockPath}. Remove that lock only after confirming Ledgerly is not running.`, 409);
      }
      fs.unlinkSync(lockPath);
    }
  }
  fail("Could not lock the database.", 409);
}

async function startServer() {
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error("PORT must be a valid TCP port.");
  const databasePath = path.resolve(process.env.LEDGERLY_DB_PATH || DEFAULT_DATABASE);
  fs.mkdirSync(path.dirname(databasePath), { recursive: true, mode: 0o700 });
  const releaseLock = acquireLock(`${databasePath}.lock`);
  let database;
  let server;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (database) database.close();
    releaseLock();
    process.off("SIGINT", shutdown);
    process.off("SIGTERM", shutdown);
  };
  const shutdown = () => {
    if (server?.listening) server.close();
  };
  try {
    database = await openDatabase(databasePath);
    server = createFinanceServer(database);
    server.on("close", cleanup);
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    await new Promise((resolve, reject) => {
      const onError = (error) => {
        server.off("listening", onListening);
        reject(error);
      };
      const onListening = () => {
        server.off("error", onError);
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(PORT, HOST);
    });
    console.log(`Ledgerly is running at http://${HOST}:${PORT}`);
    console.log(`Private database: ${databasePath}`);
  } catch (error) {
    if (server?.listening) server.close();
    cleanup();
    throw error;
  }
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error("Ledgerly could not start:", error.message);
    process.exitCode = 1;
  });
}

module.exports = { createFinanceServer, startServer };

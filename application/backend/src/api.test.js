// Integration test: real routes + real SQLite (temp file), Firebase verification stubbed.
// AI routes need the ML service on ML_URL; they are skipped if it is down.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import admin from "firebase-admin";

process.env.MARKET_MODE = "synthetic";
process.env.PORT = "4199";
process.env.DB_FILE = path.join(os.tmpdir(), `sprpa-test-${process.pid}.db`);
const { server } = await import("./index.js");
Object.defineProperty(admin, "auth", { value: () => ({ verifyIdToken: async (t) => {
  if (t === "bad") throw new Error("invalid token");
  return { uid: t, email: `${t}@test.local` };
} }) });
after(() => server.close());

const call = async (p, { user = "alice", method = "GET", body, csv } = {}) => {
  const res = await fetch(`http://localhost:4199/api/v1${p}`, {
    method, headers: { Authorization: `Bearer ${user}`, "Content-Type": csv ? "text/csv" : "application/json" },
    body: csv ?? (body && JSON.stringify(body)),
  });
  return { status: res.status, body: res.status === 204 ? null : await res.json() };
};

test("portfolio flow, ownership and analytics", async () => {
  const demo = await call("/portfolios/demo", { method: "POST" });
  assert.equal(demo.status, 201);
  const id = demo.body.id;
  assert.equal((await call(`/portfolios/${id}/transactions`, { user: "mallory" })).status, 404); // IDOR
  const sell = await call(`/portfolios/${id}/transactions`, { method: "POST", body: { symbol: "ITC", type: "SELL", quantity: 9999, price: 1, trade_date: "2025-01-01" } });
  assert.equal(sell.status, 422);
  const imp = await call(`/portfolios/${id}/import`, { method: "POST", csv: "symbol,type,quantity,price,trade_date\nWIPRO,BUY,5,500,2025-02-03\nWIPRO,BUY,5,500,2025-02-03\nBAD!,BUY,1,1,2025-01-01\n" });
  assert.deepEqual([imp.body.imported, imp.body.duplicates, imp.body.errors.length], [1, 1, 1]);
  const a = await call(`/portfolios/${id}/analytics?range=1y`);
  assert.equal(a.status, 200);
  assert.equal(a.body.assets.length, 9);
});

test("AI outputs via ML service", async (t) => {
  const ready = await call("/ready");
  if (ready.body.ml !== "ok") {
    assert.ok(!process.env.REQUIRE_ML, "ML service must be reachable in the pipeline");
    return t.skip("ML service not running");
  }
  const v = await call("/ai/volatility/RELIANCE");
  assert.equal(v.status, 200);
  assert.ok(v.body.forecast_pct > 0 && v.body.history.length > 0);
  const an = await call("/ai/anomalies/RELIANCE");
  assert.ok(an.body.anomalies.length > 0 && an.body.anomalies.every((x) => x.is_anomaly));
  const s = await call("/ai/sentiment/RELIANCE"); // demo headlines seeded by the demo portfolio
  assert.ok(s.body.available && s.body.score >= -1 && s.body.score <= 1);
  assert.equal((await call("/ai/sentiment/ZOMATO")).body.available, false);
});

test("system status for settings page", async () => {
  const s = await call("/system");
  assert.equal(s.status, 200);
  assert.equal(s.body.services.database.connected, true);
  assert.equal(s.body.auth.uid, "alice");
  if (s.body.services.ml.connected) assert.deepEqual(s.body.models.map((m) => m.id), ["volatility", "anomaly", "sentiment"]);
});

const raw = (p, o) => fetch(`http://localhost:4199${p}`, o);

test("protected routes reject a missing or invalid token", async () => {
  for (const p of ["/me", "/system", "/portfolios", "/ai/volatility/ITC", "/ai/runs"]) {
    assert.equal((await raw(`/api/v1${p}`)).status, 401, `no token: ${p}`);
    assert.equal((await call(p, { user: "bad" })).status, 401, `bad token: ${p}`);
  }
});

test("public endpoints and API docs need no token", async () => {
  assert.deepEqual(await (await raw("/api/v1/health")).json(), { status: "ok" });
  const spec = await (await raw("/openapi.json")).json();
  assert.ok(Object.keys(spec.paths).length > 3);
  assert.equal((await raw("/docs/")).status, 200);
  assert.equal((await raw("/nope")).status, 404);
});

test("input validation and portfolio lifecycle", async () => {
  assert.equal((await call("/portfolios", { method: "POST", body: { name: "  " } })).status, 400);
  const p = await call("/portfolios", { method: "POST", body: { name: "Lifecycle" } });
  assert.equal(p.status, 201);
  const url = `/portfolios/${p.body.id}`;
  assert.deepEqual((await call(`${url}/analytics`)).body, { empty: true });
  const ok = { symbol: "ITC", type: "BUY", quantity: 2, price: 400, trade_date: "2025-01-02" };
  for (const bad of [{ symbol: "!!" }, { type: "HOLD" }, { quantity: 0 }, { price: -1 }, { trade_date: "2999-01-01" }])
    assert.equal((await call(`${url}/transactions`, { method: "POST", body: { ...ok, ...bad } })).status, 400, JSON.stringify(bad));
  const t = await call(`${url}/transactions`, { method: "POST", body: ok });
  assert.equal(t.status, 201);
  assert.equal((await call(`${url}/transactions`)).body.length, 1);
  assert.equal((await call(`${url}/transactions/${t.body.id}`, { method: "DELETE" })).status, 204);
  assert.equal((await call(`${url}/import`, { method: "POST", body: { not: "csv" } })).status, 415);
  assert.equal((await call(url, { method: "DELETE", user: "mallory" })).status, 404);
  assert.equal((await call(url, { method: "DELETE" })).status, 204);
  assert.equal((await call(`${url}/transactions`)).status, 404);
});

test("market search and news import", async () => {
  assert.equal((await call("/market/search?q=infosys")).body[0].symbol, "INFY.NS");
  const n = await call("/news/import", { method: "POST", csv: "ticker,headline,date\nITC,Profit rises,2025-01-01\nITC,Profit rises,2025-01-01\n??,x,2025-01-01\n" });
  assert.deepEqual(n.body, { imported: 1, skipped: 1 });
});

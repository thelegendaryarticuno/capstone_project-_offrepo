// Local end-to-end check of the Worker (real routes + Durable Object SQLite + dummy ML), token check stubbed.
//   npx wrangler@4.169.0 dev -c worker/local/wrangler.jsonc --port 8788      (terminal 1)
//   node worker/local/smoke.mjs                                              (terminal 2)
import assert from "node:assert/strict";

const BASE = process.env.BASE || "http://localhost:8788";
const call = async (p, { user = "alice", method = "GET", body, csv } = {}) => {
  const res = await fetch(`${BASE}/api/v1${p}`, {
    method, headers: { Authorization: `Bearer ${user}`, "Content-Type": csv ? "text/csv" : "application/json" },
    body: csv ?? (body && JSON.stringify(body)),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, body: json ?? text };
};
const ok = async (p, o, status = 200) => { const r = await call(p, o); assert.equal(r.status, status, `${p}: ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };

await ok("/ready");
const { id } = await ok("/portfolios/demo", { method: "POST" }, 201);
await ok(`/portfolios/${id}/transactions`, { user: "mallory" }, 404);
await ok(`/portfolios/${id}/transactions`, { method: "POST", body: { symbol: "ITC", type: "SELL", quantity: 9999, price: 1, trade_date: "2025-01-01" } }, 422);
const imp = await ok(`/portfolios/${id}/import`, { method: "POST", csv: "symbol,type,quantity,price,trade_date\nWIPRO,BUY,5,500,2025-02-03\nWIPRO,BUY,5,500,2025-02-03\nBAD!,BUY,1,1,2025-01-01\n" });
assert.deepEqual([imp.imported, imp.duplicates, imp.errors.length], [1, 1, 1]);
const news = await ok("/news/import", { method: "POST", csv: `ticker,headline,date\nITC,Smoke ${id},2025-01-01\nITC,Smoke ${id},2025-01-01\n` });
assert.equal(news.imported, 1);
assert.equal((await ok(`/portfolios/${id}/analytics?range=1y&sims=20000&horizon=30`)).assets.length, 9);
const v = await ok("/ai/volatility/RELIANCE");
assert.ok(v.dummy && v.forecast_pct > 0 && v.history.length);
assert.ok((await ok("/ai/anomalies/RELIANCE")).anomalies.length);
assert.ok((await ok("/ai/sentiment/RELIANCE")).available);
const sys = await ok("/system");
assert.equal(sys.models.length, 3);
assert.equal(sys.services.firebase.connected, true);
assert.equal(sys.data.modelRuns >= 3, true);
await ok(`/portfolios/${id}`, { method: "DELETE" }, 204);
assert.equal((await ok("/portfolios")).some((p) => p.id === id), false);
console.log("worker smoke: all checks passed");

// DUMMY ML: simple rules standing in for the three trained models (no Python on Workers).
// Same response shapes as application/ml-service/main.py; every response says dummy: true.
export class MlError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

const meta = () => ({ model: "Dummy", model_version: "dummy", dummy: true, run_timestamp: new Date().toISOString().slice(0, 19) + "Z" });
const round = (x, d = 2) => +x.toFixed(d);
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const sd = (a) => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const annual = (r) => sd(r) * Math.sqrt(252) * 100;

function volatility({ symbol, bars, history_days = 120 }) {
  if (bars.length < 67) throw new MlError(422, "INSUFFICIENT_HISTORY", "need at least 67 daily bars");
  const lr = bars.map((b, i) => (i ? Math.log(b.close / bars[i - 1].close) : 0));
  const trail = (t, n) => annual(lr.slice(t - n + 1, t + 1));
  const history = [], errs = [];
  for (let t = Math.max(66, bars.length - history_days); t < bars.length; t++) {
    const fwd = lr.slice(t + 1, t + 11), realized = fwd.length === 10 ? annual(fwd) : null, predicted = trail(t, 22);
    if (realized != null) errs.push((predicted - realized) ** 2);
    history.push({ date: bars[t].date, predicted: round(predicted), realized: realized == null ? null : round(realized) });
  }
  const last = bars.length - 1, v22 = round(trail(last, 22));
  return {
    symbol, ...meta(), horizon_days: 10, forecast_date: bars[last].date, data_cutoff: bars[last].date,
    history_window: { start: bars[0].date, end: bars[last].date, observations: bars.length },
    units: "annualised volatility, percent (dummy: repeats the last 22 days)", forecast_pct: v22,
    baseline: { name: "22-day realized volatility (annualised)", value_pct: v22 },
    features: { close_vol_22: v22, close_vol_66: round(trail(last, 66)) },
    history,
    evaluation: { metric: "RMSE vs realized 10-day volatility", value: errs.length ? round(Math.sqrt(mean(errs))) : null, n: errs.length },
  };
}

function anomalies({ symbol, bars, contamination = 0.02, volume_window = 20 }) {
  const rows = [];
  for (let i = volume_window; i < bars.length; i++) {
    const b = bars[i], pc = b.prev_close, past = bars.slice(i - volume_window, i).map((x) => x.volume), s = sd(past);
    if (!pc || !s) continue;
    const r = b.close / pc - 1, z = (b.volume - mean(past)) / s;
    rows.push({
      symbol, anomaly_date: b.date, is_anomaly: true, anomaly_score: round(-(Math.abs(r) * 10 + Math.abs(z) / 10), 4),
      daily_return_pct: round(r * 100, 3), volume_zscore: round(z, 3),
      intraday_range_pct: b.high != null && b.low != null ? round(((b.high - b.low) / pc) * 100, 3) : null,
      opening_gap_pct: b.open != null ? round(((b.open - pc) / pc) * 100, 3) : null, turnover: null,
    });
  }
  if (rows.length < 60) throw new MlError(422, "INSUFFICIENT_HISTORY", `need at least 60 usable rows, got ${rows.length}`);
  const n = Math.max(1, Math.round(rows.length * contamination));
  const flagged = rows.sort((a, b) => a.anomaly_score - b.anomaly_score).slice(0, n)
    .map((o, i) => ({ ...o, severity: i < n / 3 ? "High" : i < (2 * n) / 3 ? "Medium" : "Low" }));
  return {
    symbol, ...meta(), contamination, features: ["Daily_Return", "Volume_ZScore"], volume_window,
    score_definition: "dummy rule on size of return and volume; lower = more unusual", observations: rows.length, anomalies: flagged,
  };
}

const POS = /\b(beats?|upgrades?|strong|expands|gains?|rises?|record|growth|profit|surges?)\b/i;
const NEG = /\b(slips?|pressure|probe|downgrades?|loss|falls?|weak|fraud|drops?|declines?)\b/i;
const label = (c) => (c >= 0.05 ? "Positive" : c <= -0.05 ? "Negative" : "Neutral");

function sentiment({ symbol, headlines }) {
  const scored = headlines.slice(0, 10).map(({ headline, date }) => {
    const compound = (POS.test(headline) ? 0.6 : 0) - (NEG.test(headline) ? 0.6 : 0);
    return { headline, date, compound, label: label(compound) };
  });
  const score = scored.length ? mean(scored.map((x) => x.compound)) : 0;
  return { symbol, ...meta(), score: round(score, 4), label: label(score), headline_count: scored.length,
    latest_headline_date: scored[0]?.date, aggregation: "dummy keyword rule, latest 10 headlines", headlines: scored };
}

const health = () => ({
  status: "ok",
  models: [
    ["volatility", "/ml/volatility", "Repeats the last 22 days of volatility"],
    ["anomaly", "/ml/anomalies", "Flags the largest price and volume moves"],
    ["sentiment", "/ml/sentiment", "Counts positive and negative keywords"],
  ].map(([id, endpoint, rule]) => ({
    id, name: `Dummy ${id}`, endpoint, artifact: "built-in rule",
    connected: true, reason: "Dummy model: placeholder output, not a trained model", version: "dummy",
    checks: { libraries_installed: true, artifact_found: true, loaded: true }, libraries: { "no libraries": true },
    card: { fields: { Model: "Dummy placeholder", Task: rule, "Use for": "Demonstrating the app", "Do not use for": "Any investment decision", "Main limit": "No trained model on this deployment" } },
  })),
});

const ROUTES = { "/health": health, "/ml/volatility": volatility, "/ml/anomalies": anomalies, "/ml/sentiment": sentiment };
export const ml = async (path, body) => ROUTES[path](body);

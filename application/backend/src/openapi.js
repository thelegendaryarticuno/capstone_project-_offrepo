// OpenAPI 3 spec for the Express API, served as Swagger UI at /docs and raw JSON at /openapi.json.
const id = { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } };
const symbol = { name: "symbol", in: "path", required: true, schema: { type: "string", example: "RELIANCE" } };
const json = (schema) => ({ content: { "application/json": { schema } } });
const csv = (example) => ({ required: true, content: { "text/csv": { schema: { type: "string", example } } } });
const ok = (description = "OK") => ({ 200: { description, ...json({ type: "object" }) }, 401: { $ref: "#/components/responses/Unauthorized" } });
const op = (tag, summary, extra = {}) => ({ tags: [tag], summary, responses: ok(), ...extra });
const open = { security: [] };

export const openapi = {
  openapi: "3.0.3",
  info: { title: "SPRPA Backend API", version: "1.0.0", description: "Express API for the Smart Portfolio Risk & Prediction Analyzer. Protected routes need a Firebase ID token: click **Authorize** and paste it (without `Bearer`)." },
  servers: [{ url: "/api/v1" }],
  components: {
    securitySchemes: { firebase: { type: "http", scheme: "bearer", bearerFormat: "Firebase ID token" } },
    responses: { Unauthorized: { description: "Missing or invalid token", ...json({ $ref: "#/components/schemas/Error" }) } },
    schemas: {
      Error: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } },
      NewPortfolio: { type: "object", required: ["name"], properties: { name: { type: "string", minLength: 1, maxLength: 60, example: "Long term" } } },
      NewTransaction: {
        type: "object", required: ["symbol", "type", "quantity", "price", "trade_date"],
        properties: {
          symbol: { type: "string", example: "TCS" }, type: { type: "string", enum: ["BUY", "SELL"] },
          quantity: { type: "number", example: 10 }, price: { type: "number", example: 3500 },
          fees: { type: "number", default: 0 }, trade_date: { type: "string", format: "date", example: "2025-01-15" },
        },
      },
    },
  },
  security: [{ firebase: [] }],
  tags: [{ name: "System" }, { name: "Market" }, { name: "Portfolios" }, { name: "Transactions" }, { name: "AI" }],
  paths: {
    "/health": { get: op("System", "Liveness check", open) },
    "/ready": { get: op("System", "Readiness: database and ML service", open) },
    "/me": { get: op("System", "Current Firebase user") },
    "/system": { get: op("System", "Connection status of Firebase, DB and all 3 models") },
    "/market/search": { get: op("Market", "Search the stock universe", { parameters: [{ name: "q", in: "query", schema: { type: "string", example: "infy" } }] }) },
    "/market/quotes": { get: op("Market", "Latest quotes (max 20)", { parameters: [{ name: "symbols", in: "query", required: true, schema: { type: "string", example: "TCS,INFY" } }] }) },
    "/portfolios": {
      get: op("Portfolios", "List my portfolios"),
      post: op("Portfolios", "Create a portfolio", { requestBody: { required: true, ...json({ $ref: "#/components/schemas/NewPortfolio" }) } }),
    },
    "/portfolios/demo": { post: op("Portfolios", "Create a demo portfolio with sample trades") },
    "/portfolios/{id}": { delete: op("Portfolios", "Delete a portfolio", { parameters: [id] }) },
    "/portfolios/{id}/analytics": {
      get: op("Portfolios", "Risk analytics: returns, volatility, VaR, beta, drawdown", {
        parameters: [id,
          { name: "range", in: "query", schema: { type: "string", enum: ["6m", "1y", "2y"], default: "1y" } },
          { name: "conf", in: "query", schema: { type: "number", enum: [0.9, 0.95, 0.99], default: 0.95 } },
          { name: "horizon", in: "query", schema: { type: "integer", minimum: 1, maximum: 30, default: 1 } }],
      }),
    },
    "/portfolios/{id}/transactions": {
      get: op("Transactions", "List transactions", { parameters: [id] }),
      post: op("Transactions", "Add a BUY/SELL transaction", { parameters: [id], requestBody: { required: true, ...json({ $ref: "#/components/schemas/NewTransaction" }) } }),
    },
    "/portfolios/{id}/transactions/{tid}": {
      delete: op("Transactions", "Delete a transaction", { parameters: [id, { name: "tid", in: "path", required: true, schema: { type: "string" } }] }),
    },
    "/portfolios/{id}/import": {
      post: op("Transactions", "Import transactions from CSV (max 2 MB)", { parameters: [id], requestBody: csv("symbol,type,quantity,price,fees,trade_date\nTCS,BUY,10,3500,0,2025-01-15") }),
    },
    "/ai/volatility/{symbol}": { get: op("AI", "Model 1: volatility forecast (HistGradientBoosting)", { parameters: [symbol] }) },
    "/ai/anomalies/{symbol}": { get: op("AI", "Model 2: price anomalies (IsolationForest)", { parameters: [symbol] }) },
    "/ai/sentiment/{symbol}": { get: op("AI", "Model 3: news sentiment (DistilBERT)", { parameters: [symbol] }) },
    "/news/import": { post: op("AI", "Import news headlines from CSV", { requestBody: csv("symbol,date,headline\nTCS,2025-01-15,TCS wins large deal") }) },
    "/ai/runs": { get: op("AI", "My last 20 model runs") },
  },
};

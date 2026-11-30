// Cloudflare entry: the same Express app (src/index.js) runs inside one SQLite-backed Durable Object.
// ponytail: one object serves everyone; shard by uid if traffic ever outgrows a single instance.
import { DurableObject } from "cloudflare:workers";
import { handleAsNodeRequest } from "cloudflare:node";
import { bind } from "./db.js";

export class Sprpa extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    bind(ctx.storage);
    // imported lazily: the app needs the database bound, and starts timers Workers forbid at global scope
    ctx.blockConcurrencyWhile(() => import("../src/index.js"));
  }
  fetch(request) { return handleAsNodeRequest(4000, request); }
}

export default {
  fetch(request, env) {
    const req = new Request(request);
    req.headers.set("x-forwarded-for", request.headers.get("cf-connecting-ip") || "127.0.0.1"); // per-client rate limit
    return env.APP.get(env.APP.idFromName("main")).fetch(req);
  },
};

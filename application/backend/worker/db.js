// Same interface as src/db.js, on Durable Object SQLite (also synchronous).
import { SCHEMA } from "../src/schema.js";

export const DB_FILE = "durable-object";
let storage;
export function bind(s) { storage = s; s.sql.exec(SCHEMA); }

export const all = (sql, ...p) => storage.sql.exec(sql, ...p).toArray();
export const one = (sql, ...p) => all(sql, ...p)[0];
export const run = (sql, ...p) => { all(sql, ...p); return { changes: one("SELECT changes() AS n").n }; };
export const tx = (fn) => storage.transactionSync(fn);

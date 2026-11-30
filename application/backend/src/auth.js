import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import admin from "firebase-admin";
import { makeRequireAuth } from "./auth-core.js";
export { audit } from "./auth-core.js";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const credPath = path.resolve(appDir, process.env.FIREBASE_SA_FILE || "secrets/sprpa-87334-firebase-adminsdk-fbsvc-71f06c7a4a.json");
if (!fs.existsSync(credPath)) {
  console.error(`Firebase service account not found at ${credPath}`);
  process.exit(1);
}
const sa = JSON.parse(fs.readFileSync(credPath, "utf8"));
export const adminProjectId = sa.project_id;
admin.initializeApp({ credential: admin.credential.cert(sa) });

export const VERIFIER = { name: "firebase-admin", detail: "firebase-admin verifyIdToken (revocation checked)" };
// Verifies the Firebase ID token (email/password or Google) and upserts the user row.
export const requireAuth = makeRequireAuth((t) => admin.auth().verifyIdToken(t, true));

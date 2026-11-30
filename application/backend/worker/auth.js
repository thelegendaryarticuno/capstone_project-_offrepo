// Firebase ID-token verification without firebase-admin or a service account.
// ponytail: no revocation check (needs a service account); tokens expire after 1 hour anyway.
import { createRemoteJWKSet, jwtVerify } from "jose";
import { makeRequireAuth } from "../src/auth-core.js";
export { audit } from "../src/auth-core.js";

export const adminProjectId = process.env.VITE_FIREBASE_PROJECT_ID;
export const VERIFIER = { name: "the Worker (Google public keys)", detail: "RS256 signature, issuer, audience and expiry (no revocation check)" };

const keys = createRemoteJWKSet(new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"));

export const requireAuth = makeRequireAuth(async (token) => {
  const { payload } = await jwtVerify(token, keys, {
    algorithms: ["RS256"], audience: adminProjectId, issuer: `https://securetoken.google.com/${adminProjectId}`,
    requiredClaims: ["sub", "exp", "iat", "auth_time"],
  });
  if (!payload.sub || payload.auth_time > Date.now() / 1000 + 60) throw new Error("bad claims");
  return { ...payload, uid: payload.sub };
});

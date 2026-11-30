// Bearer-token middleware shared by both runtimes; only the token verifier differs.
import { run } from "#db";

export const makeRequireAuth = (verify) => async function requireAuth(req, res, next) {
  const h = req.headers.authorization || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Missing bearer token" } });
  let d;
  try { d = await verify(token); }
  catch { return res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Invalid or expired token" } }); }
  req.uid = d.uid;
  req.user = { uid: d.uid, email: d.email, name: d.name || d.email?.split("@")[0], photo: d.picture || null, provider: d.firebase?.sign_in_provider };
  try {
    run(`INSERT INTO users(uid,email,name,photo) VALUES(?,?,?,?)
         ON CONFLICT(uid) DO UPDATE SET email=excluded.email, name=excluded.name, photo=excluded.photo`,
      req.user.uid, req.user.email ?? null, req.user.name ?? null, req.user.photo);
  } catch (e) { console.error(e); return res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong" } }); }
  next();
};

export const audit = (req, action, resource) => {
  try { run("INSERT INTO audit_log(uid,action,resource,ip) VALUES(?,?,?,?)", req.uid, action, resource, req.ip); } catch {}
};

import admin from "../admin.json" with { type: "json" };
import { ensureSchema } from "./schema.js";

const enc = new TextEncoder(), dec = new TextDecoder(), DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers } });
const redirect = (to, cookies = []) => {
  const h = new Headers({ Location: to });
  cookies.forEach(c => h.append("Set-Cookie", c));
  return new Response(null, { status: 302, headers: h });
};
const getCookie = (req, n) => {
  for (const c of (req.headers.get("Cookie") || "").split(/;\s*/)) {
    const i = c.indexOf("="); if (i > 0 && c.slice(0, i) === n) return c.slice(i + 1);
  }
};
const setCookie = (url, n, v, maxAge) =>
  `${n}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${url.protocol === "https:" ? "; Secure" : ""}`;
const same = (a, b) => {
  a = enc.encode(String(a ?? "")); b = enc.encode(String(b ?? ""));
  let d = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ (b[i] || 0);
  return d === 0;
};

const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const key = env => crypto.subtle.importKey("raw", enc.encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
async function sign(env, data) {
  const p = b64u(enc.encode(JSON.stringify(data)));
  return p + "." + b64u(await crypto.subtle.sign("HMAC", await key(env), enc.encode(p)));
}
async function verify(env, tok) {
  try {
    const [p, s] = (tok || "").split(".");
    if (!p || !s || !(await crypto.subtle.verify("HMAC", await key(env), unb64u(s), enc.encode(p)))) return null;
    const d = JSON.parse(dec.decode(unb64u(p)));
    return d.exp > now() ? d : null;
  } catch { return null; }
}

async function ghStart(url, env) {
  const state = crypto.randomUUID();
  const q = new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, redirect_uri: url.origin + "/auth/callback", state });
  return redirect("https://github.com/login/oauth/authorize?" + q, [setCookie(url, "gst", state, 600)]);
}
async function ghCallback(req, url, env) {
  const state = url.searchParams.get("state"), code = url.searchParams.get("code");
  if (!state || !code || state !== getCookie(req, "gst")) return new Response("Login failed (bad state). Try again.", { status: 400 });
  const t = await (await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, redirect_uri: url.origin + "/auth/callback" })
  })).json();
  if (!t.access_token) return new Response("Login failed (no token).", { status: 400 });
  const u = await (await fetch("https://api.github.com/user", {
    headers: { Authorization: "Bearer " + t.access_token, "User-Agent": "untitled-worker", Accept: "application/vnd.github+json" }
  })).json();
  if (!admin.github_ids.includes(u.id)) {
    return new Response("This GitHub account is not an admin.", { status: 403, headers: { "Set-Cookie": setCookie(url, "gst", "", 0) } });
  }
  const tok = await sign(env, { id: u.id, login: u.login, exp: now() + 7 * DAY });
  return redirect("/admin/", [setCookie(url, "adm", tok, 7 * DAY), setCookie(url, "gst", "", 0)]);
}

const today = () => new Date().toISOString().slice(0, 10);
const bump = (db, file, col) => db.prepare(
  `INSERT INTO stats (day,file,${col}) SELECT ?,file,1 FROM files WHERE file=? ON CONFLICT(day,file) DO UPDATE SET ${col}=${col}+1`
).bind(today(), file).run();
const MAX_TRIES = 8, WINDOW = 600;
async function tryKey(req, env, file) {
  const ip = req.headers.get("CF-Connecting-IP") || "local";
  return b64u(await crypto.subtle.digest("SHA-256", enc.encode(env.SESSION_SECRET + "|" + ip + "|" + file))).slice(0, 22);
}

const okName = n => typeof n === "string" && /^[A-Za-z0-9._-]{1,80}\.md$/.test(n);
const str = (v, max) => String(v ?? "").slice(0, max);
const row = r => ({ ...r, top: !!r.top });

async function adminApi(req, url, env, sess) {
  const p = url.pathname.slice("/api/admin".length), m = req.method, db = env.DB;
  if (p === "/me") return json({ id: sess.id, login: sess.login });
  if (p === "/files" && m === "GET") {
    const { results } = await db.prepare("SELECT file,name,date,top,code FROM files ORDER BY file").all();
    return json(results.map(row));
  }
  if (p === "/file") {
    if (m === "GET" || m === "DELETE") {
      const f = url.searchParams.get("f");
      if (!okName(f)) return json({ error: "bad file name" }, 400);
      if (m === "DELETE") {
        await db.batch([db.prepare("DELETE FROM files WHERE file=?").bind(f), db.prepare("DELETE FROM stats WHERE file=?").bind(f)]);
        return json({ ok: true });
      }
      const r = await db.prepare("SELECT file,name,date,top,code,body FROM files WHERE file=?").bind(f).first();
      return r ? json(row(r)) : json({ error: "not found" }, 404);
    }
    if (m === "PUT") {
      const b = await req.json().catch(() => ({}));
      if (!okName(b.file)) return json({ error: "name must end in .md (letters, numbers, . _ -)" }, 400);
      await db.prepare(
        "INSERT INTO files (file,name,date,top,code,body) VALUES (?,?,?,?,?,?) ON CONFLICT(file) DO UPDATE SET name=excluded.name,date=excluded.date,top=excluded.top,code=excluded.code,body=excluded.body"
      ).bind(b.file, str(b.name, 200), str(b.date, 40), b.top ? 1 : 0, str(b.code, 200), str(b.body, 1000000)).run();
      return json({ ok: true });
    }
  }
  if (p === "/stats" && m === "GET") {
    const days = Math.min(Math.max(+url.searchParams.get("days") || 0, 0), 3650);
    const from = days ? new Date(Date.now() - (days - 1) * 864e5).toISOString().slice(0, 10) : "0000-00-00";
    const per = await db.prepare("SELECT file,SUM(clicks) clicks,SUM(opens) opens,SUM(fails) fails FROM stats WHERE day>=? GROUP BY file").bind(from).all();
    const daily = await db.prepare("SELECT day,SUM(clicks) clicks,SUM(opens) opens FROM stats WHERE day>=? GROUP BY day ORDER BY day").bind(from).all();
    return json({ files: per.results, daily: daily.results });
  }
  if (p === "/rename" && m === "POST") {
    const b = await req.json().catch(() => ({}));
    if (!okName(b.from) || !okName(b.to)) return json({ error: "bad file name" }, 400);
    try {
      const r = await db.prepare("UPDATE files SET file=? WHERE file=?").bind(b.to, b.from).run();
      if (!r.meta.changes) return json({ error: "not found" }, 404);
      await db.prepare("UPDATE stats SET file=? WHERE file=?").bind(b.to, b.from).run().catch(() => {});
      return json({ ok: true });
    } catch { return json({ error: "a file with that name already exists" }, 409); }
  }
  return json({ error: "not found" }, 404);
}

async function route(req, env) {
  const url = new URL(req.url), p = url.pathname, m = req.method;
  if (p === "/auth/github") return ghStart(url, env);
  if (p === "/auth/callback") return ghCallback(req, url, env);
  if (p === "/auth/logout") return redirect("/login.html", [setCookie(url, "adm", "", 0)]);

  const sess = await verify(env, getCookie(req, "adm"));
  const isAdmin = !!sess && admin.github_ids.includes(sess.id);

  if (p === "/admin") return redirect("/admin/");
  if (p.startsWith("/admin/")) return isAdmin ? env.ASSETS.fetch(req) : redirect("/login.html");
  if (p.startsWith("/api/admin/")) {
    if (!isAdmin) return json({ error: "forbidden" }, 403);
    if (m !== "GET" && req.headers.get("Origin") !== url.origin) return json({ error: "bad origin" }, 403);
    return adminApi(req, url, env, sess);
  }

  if (p === "/api/list" && m === "GET") {
    const { results } = await env.DB.prepare("SELECT file,name,date,top,(code<>'') AS locked FROM files ORDER BY top DESC, date DESC, file").all();
    return json(results.map(r => ({ ...r, top: !!r.top, locked: !!r.locked })));
  }
  if ((p === "/api/click" || p === "/api/open") && m === "POST") {
    const b = await req.json().catch(() => ({}));
    if (!okName(b.file)) return json({ error: "bad file name" }, 400);
    if (p === "/api/click") { await bump(env.DB, b.file, "clicks"); return json({ ok: true }); }
    const db = env.DB;
    const r = await db.prepare("SELECT code,body FROM files WHERE file=?").bind(b.file).first();
    if (!r) return json({ error: "not found" }, 404);
    if (r.code) {
      const k = await tryKey(req, env, b.file);
      const f = await db.prepare("SELECT n,t FROM attempts WHERE k=?").bind(k).first();
      if (f && now() - f.t < WINDOW && f.n >= MAX_TRIES) return json({ error: "too many attempts" }, 429);
      if (!same(b.code, r.code)) {
        const t = now();
        await db.batch([
          db.prepare("INSERT INTO attempts (k,n,t) VALUES (?,1,?) ON CONFLICT(k) DO UPDATE SET n = CASE WHEN ? - t < 600 THEN n+1 ELSE 1 END, t = ?").bind(k, t, t, t),
          db.prepare("DELETE FROM attempts WHERE t < ?").bind(t - 86400)
        ]);
        await bump(db, b.file, "fails");
        return json({ error: "wrong code" }, 403);
      }
      if (f) await db.prepare("DELETE FROM attempts WHERE k=?").bind(k).run();
    }
    await bump(db, b.file, "opens");
    return new Response(r.body, { headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store" } });
  }
  return env.ASSETS.fetch(req);
}

let ready;

export default {
  async fetch(req, env) {
    try {
      ready ??= ensureSchema(env.DB).catch(e => { ready = null; throw e; });
      await ready;
      return await route(req, env);
    } catch (e) {
      return json({ error: "server error" }, 500);
    }
  }
};

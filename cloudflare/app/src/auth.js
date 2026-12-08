// The /auth/* routes.
import { json, rateLimited, redirect, sameOrigin, readJson, safeNext, logEvent, secure } from "./http.js";
import { codeMac, gateName, randomCode } from "./otp.js";
import { sendCode } from "./mail.js";
import { ROLES, cleanRoleText, demoRole, signSession, sessionCookie, clearCookie } from "./session.js";

const EMAIL_SHAPE = /^[^\s@<>()[\]\\,;:"'\u0000-\u001f]{1,64}@[^\s@<>()[\]\\,;:"'\u0000-\u001f]+\.[^\s@<>()[\]\\,;:"'\u0000-\u001f]{2,}$/;

export function normaliseEmail(value) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && EMAIL_SHAPE.test(email) ? email : null;
}

async function isInvited(env, email) {
  const domain = email.slice(email.lastIndexOf("@"));
  return (await env.INVITES.get(email)) !== null || (await env.INVITES.get(domain)) !== null;
}

const gateFor = async (env, email) => env.OTP.get(env.OTP.idFromName(await gateName(env.SESSION_SECRET, email)));

async function ipAllowed(env, request, kind) {
  if (!env.IP_LIMIT) return true;
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  return (await env.IP_LIMIT.limit({ key: `${kind}:${ip}` })).success;
}

// Checks shared by both POST routes. Returns {data} or {error: Response}.
async function guardPost(request, env, kind) {
  if (!sameOrigin(request)) return { error: json({ error: "forbidden" }, 403) };
  const body = await readJson(request);
  if (body.error) return body;
  if (!(await ipAllowed(env, request, kind))) { await logEvent(`auth.${kind}`, "ip_limited"); return { error: rateLimited(30) }; }
  return body;
}

export async function start(request, env, ctx) {
  const g = await guardPost(request, env, "start");
  if (g.error) return g.error;
  const email = normaliseEmail(g.data.email);
  if (!email) return json({ error: "email" }, 400);
  const role = g.data.role;
  if (typeof role !== "string" || !ROLES.includes(role)) return json({ error: "role" }, 400);
  // Free text only for "Other", and then it is required. It is never logged.
  const roleText = role === "other" ? cleanRoleText(g.data.role_text) : "";
  if (role === "other" && !roleText) return json({ error: "role_text" }, 400);

  const invited = await isInvited(env, email);
  // Generate and hash a code either way, so both paths do the same work.
  const code = randomCode();
  const mac = await codeMac(env.SESSION_SECRET, email, code);
  const gate = await gateFor(env, email);
  const decision = await gate.start(role, roleText, invited ? mac : null);
  if (!decision.ok) { await logEvent("auth.start", "rate_limited", email); return rateLimited(decision.retryAfter); }

  await logEvent("auth.start", invited ? "sent" : "not_invited", email);
  if (invited) {
    ctx.waitUntil(
      sendCode(env, email, code).then(
        () => logEvent("mail.send", "ok", email),
        (err) => logEvent("mail.send", "error:" + (err && err.code ? String(err.code).slice(0, 40) : "unknown"), email),
      ),
    );
  }
  return json({ ok: true });
}

export function landingPath(next, role) {
  const safe = safeNext(next);
  if (!safe) return `/?role=${role}`;
  const u = new URL(safe, "https://x.invalid");
  if (u.pathname === "/" && !u.search) return `/?role=${role}`;
  if (!u.searchParams.has("role")) u.searchParams.append("role", role);
  return u.pathname + u.search + u.hash;
}

export async function verify(request, env) {
  const g = await guardPost(request, env, "verify");
  if (g.error) return g.error;
  const email = normaliseEmail(g.data.email);
  const code = g.data.code;
  if (!email || typeof code !== "string" || !/^\d{6}$/.test(code)) return json({ error: "bad_request" }, 400);

  const gate = await gateFor(env, email);
  const out = await gate.verify(await codeMac(env.SESSION_SECRET, email, code));
  await logEvent("auth.verify", out.result, email);
  if (out.result === "ok") {
    const hours = Number(env.SESSION_HOURS) > 0 ? Number(env.SESSION_HOURS) : 12;
    const iat = Math.floor(Date.now() / 1000);
    const maxAge = Math.round(hours * 3600);
    const token = await signSession(env.SESSION_SECRET, { sub: email, role: out.role, ...(out.roleText ? { roleText: out.roleText } : {}), iat, exp: iat + maxAge });
    return json({ ok: true, next: landingPath(g.data.next, demoRole(out.role)) }, 200, { "set-cookie": sessionCookie(token, maxAge) });
  }
  if (out.result === "locked") return json({ error: "locked" }, 423);
  return json({ error: out.result }, 401); // "wrong" or "expired"
}

export async function signOut(request) {
  if (request.method === "POST" && !sameOrigin(request)) return json({ error: "forbidden" }, 403);
  await logEvent("auth.sign_out", "ok");
  return redirect("/sign-in", 303, { "set-cookie": clearCookie() });
}

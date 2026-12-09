// The /auth/* routes.
import { json, busy, rateLimited, redirect, sameOrigin, readJson, safeNext, logEvent } from "./http.js";
import { codeMac, gateName, randomCode, GLOBAL_GATE } from "./otp.js";
import { sendCode } from "./mail.js";
import { ROLES, cleanRoleText, demoRole, signSession, sessionCookie, clearCookie } from "./session.js";

const EMAIL_SHAPE = /^[^\s@<>()[\]\\,;:"'\u0000-\u001f]{1,64}@[^\s@<>()[\]\\,;:"'\u0000-\u001f]+\.[^\s@<>()[\]\\,;:"'\u0000-\u001f]{2,}$/;

export function normaliseEmail(value) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && EMAIL_SHAPE.test(email) ? email : null;
}

// Only exact, lowercased addresses are invited (a single KV read). There are no domain-wide invites.
const isInvited = async (env, email) => (await env.INVITES.get(email)) !== null;

const gateFor = async (env, email) => env.OTP.get(env.OTP.idFromName(await gateName(env.SESSION_SECRET, email)));
const globalGate = (env) => env.OTP.get(env.OTP.idFromName(GLOBAL_GATE));

// IPv4: the full address. IPv6: the /64 prefix (first four groups), so one network cannot rotate addresses to dodge the limit.
export function ipKey(ip) {
  if (!ip.includes(":")) return ip;
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(ip); // ::ffff:1.2.3.4
  if (v4) return v4[1];
  const [head, tail] = ip.toLowerCase().split("::");
  const a = head ? head.split(":") : [];
  const b = tail === undefined ? [] : tail ? tail.split(":") : [];
  const groups = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  return groups.slice(0, 4).map((g) => (parseInt(g, 16) || 0).toString(16)).join(":") + "::/64";
}

async function ipAllowed(env, request, kind) {
  if (!env.IP_LIMIT) return true;
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  return (await env.IP_LIMIT.limit({ key: `${kind}:${ipKey(ip)}` })).success;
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
  if (!decision.ok) { await logEvent("auth.start", "rate_limited", email, env.SESSION_SECRET); return rateLimited(decision.retryAfter); }

  await logEvent("auth.start", !invited ? "not_invited" : decision.send ? "sent" : "daily_cap", email, env.SESSION_SECRET);
  if (invited && decision.send) {
    ctx.waitUntil(
      sendCode(env, email, code).then(
        () => logEvent("mail.send", "ok", email, env.SESSION_SECRET),
        (err) => logEvent("mail.send", "error:" + (err && err.code ? String(err.code).slice(0, 40) : "unknown"), email, env.SESSION_SECRET),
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

  // Circuit breaker: too many failed verifies across all emails lately.
  const circuit = globalGate(env);
  const state = await circuit.circuitCheck();
  if (state.open) { await logEvent("auth.verify", "busy"); return busy(state.retryAfter); }

  const gate = await gateFor(env, email);
  let out = await gate.verify(await codeMac(env.SESSION_SECRET, email, code));
  if (out.failed && (await circuit.circuitFail()).opened) await logEvent("verify_circuit_open", "open");
  // An invite removed after the code was sent must not sign in. Same answer as an expired code.
  if (out.result === "ok" && !(await isInvited(env, email))) out = { result: "expired" };
  await logEvent("auth.verify", out.result, email, env.SESSION_SECRET);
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

// POST only (a link or image could otherwise sign someone out), with the same Origin check as the other routes.
export async function signOut(request) {
  if (!sameOrigin(request)) return json({ error: "forbidden" }, 403);
  await logEvent("auth.sign_out", "ok");
  return redirect("/sign-in", 303, { "set-cookie": clearCookie() });
}

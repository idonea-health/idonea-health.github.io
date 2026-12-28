// Response helpers, security headers, request checks and logging shared by the routes.
import { logId } from "./crypto.js";

export const SIGN_IN_CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "img-src 'self'",
  "connect-src 'self'", "form-action 'self'", "frame-ancestors 'none'", "base-uri 'none'",
].join("; ");

const BASE = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  "x-frame-options": "DENY",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
};

// Copy a response (assets have immutable headers) and add the security headers.
export function secure(res, { csp = false, cache = "no-store" } = {}) {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(BASE)) out.headers.set(k, v);
  out.headers.set("cache-control", cache);
  if (csp) out.headers.set("content-security-policy", SIGN_IN_CSP);
  return out;
}

export const json = (data, status = 200, headers = {}) =>
  secure(new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", ...headers } }));

export const redirect = (location, status = 302, headers = {}) =>
  secure(new Response(null, { status, headers: { location, ...headers } }));

// Signed in, but the invite names no page that is live. Says so in words, with a way to sign out.
export const nothingToOpen = () =>
  secure(new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Kylo</title>
<link rel="stylesheet" href="/sign-in.css"><main style="max-width:26rem;margin:20vh auto;padding:0 1.5rem"><h1>There is no page here for you yet</h1>
<p>You are signed in, but your Kylo page is not ready. Please ask the person at Kylo who invited you.</p>
<form method="post" action="/auth/sign-out"><button type="submit">Sign out</button></form></main></html>`,
  { status: 404, headers: { "content-type": "text/html; charset=utf-8" } }));

const text = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Who is signed in, the pages they may open, and the way out.
export const accountPage = (email, pages) =>
  secure(new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>Your account · Kylo</title><link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/sign-in.css"></head><body><main class="account"><h1 class="form-heading">Your account</h1>
<p>Signed in as <b>${text(email)}</b></p>
${pages.length ? `<h2>Open</h2><ul>${pages.map(([to, name]) => `<li><a href="${text(to)}">${text(name)}</a></li>`).join("")}</ul>` : "<p>Your Kylo page is not ready. Please ask the person at Kylo who invited you.</p>"}
<form method="post" action="/auth/sign-out"><button type="submit" class="btn-primary">Sign out</button></form></main></body></html>`,
  { headers: { "content-type": "text/html; charset=utf-8" } }), { csp: true });

export const busy = (seconds) =>
  json({ error: "busy", retry_after: seconds }, 429, { "retry-after": String(seconds) });

export const unavailable = () => json({ error: "unavailable" }, 503);

export const rateLimited = (seconds) =>
  json({ error: "rate_limited", retry_after: seconds }, 429, { "retry-after": String(seconds) });

// Only a same-origin relative path is allowed: one leading "/", no "//", no backslash, no encoded slash,
// no control characters, and never the sign-in or auth routes (which would loop).
export function safeNext(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) return null;
  if (value[0] !== "/" || value[1] === "/" || value[1] === "\\") return null;
  if (/[\\\u0000-\u001f\u007f]/.test(value) || /%(2f|5c|00|0a|0d)/i.test(value)) return null;
  let u;
  try { u = new URL(value, "https://x.invalid"); } catch { return null; }
  if (u.origin !== "https://x.invalid") return null;
  if (/^\/(sign-in|auth)(\/|$)/i.test(u.pathname)) return null;
  return u.pathname + u.search + u.hash;
}

// POST checks: same-origin Origin header, JSON content type, body of at most 2 KB.
export const MAX_BODY = 2048;

export function sameOrigin(request) {
  const origin = request.headers.get("origin");
  return origin !== null && origin === new URL(request.url).origin;
}

export async function readJson(request) {
  const type = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return { error: json({ error: "unsupported_media_type" }, 415) };
  const declared = Number(request.headers.get("content-length"));
  if (declared > MAX_BODY) return { error: json({ error: "too_large" }, 413) };
  const reader = request.body ? request.body.getReader() : null;
  const chunks = [];
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BODY) { await reader.cancel(); return { error: json({ error: "too_large" }, 413) }; }
    chunks.push(value);
  }
  const buf = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.length; }
  try {
    const data = JSON.parse(new TextDecoder().decode(buf));
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("not an object");
    return { data };
  } catch {
    return { error: json({ error: "bad_request" }, 400) };
  }
}

// One JSON line per auth event: the event, the outcome and a short keyed id of the email. Never the email or the code.
export async function logEvent(event, outcome, email, secret) {
  console.log(JSON.stringify({ event, outcome, who: email && secret ? await logId(secret, email) : null }));
}

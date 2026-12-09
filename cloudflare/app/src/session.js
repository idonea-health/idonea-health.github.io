// Stateless signed session: base64url(payload) "." base64url(HMAC-SHA-256). Payload {sub, role, roleText?, iat, exp}.
import { hmacKey, hmacBytes, toB64u, fromB64u } from "./crypto.js";

export const COOKIE = "__Host-kylo_session";
// The roles offered at sign-in, in the order shown. "other" comes with free text (see cleanRoleText).
export const ROLES = ["pi", "sub_i", "coordinator", "site_manager", "sponsor", "cro", "other"];
// Sessions signed before the role list changed carry "physician"; they stay valid until they expire.
const LEGACY_ROLES = ["physician"];
export const ROLE_TEXT_MAX = 60;

// The demo behind the gate only understands ?role=physician|coordinator|cro.
const DEMO_ROLE = {
  pi: "physician", sub_i: "physician", physician: "physician",
  coordinator: "coordinator", site_manager: "coordinator", other: "coordinator",
  sponsor: "cro", cro: "cro",
};
export const demoRole = (role) => DEMO_ROLE[role] || "coordinator";

// The free text typed for "Other" is untrusted: whitespace becomes single spaces, control and invisible format
// characters are dropped, the result is trimmed and cut to 60 characters. Returns "" when nothing is left.
export function cleanRoleText(value) {
  if (typeof value !== "string") return "";
  const text = value.replace(/\s+/gu, " ").replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "").replace(/ {2,}/g, " ").trim();
  return Array.from(text).slice(0, ROLE_TEXT_MAX).join("").trim();
}
const enc = new TextEncoder();
const dec = new TextDecoder();
const mac = (p) => "session|" + p;

export async function signSession(secret, payload) {
  const p = toB64u(enc.encode(JSON.stringify(payload)));
  return p + "." + toB64u(await hmacBytes(secret, mac(p)));
}

// Returns the payload, or null for anything that is not a valid, unexpired, correctly signed session.
export async function verifySession(secret, token, nowSec = Math.floor(Date.now() / 1000)) {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const sig = fromB64u(parts[1]);
  if (!sig || !sig.length || !parts[0]) return null;
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), sig, enc.encode(mac(parts[0])));
  if (!ok) return null;
  const raw = fromB64u(parts[0]);
  if (!raw) return null;
  let payload;
  try { payload = JSON.parse(dec.decode(raw)); } catch { return null; }
  if (!payload || typeof payload.sub !== "string" || !(ROLES.includes(payload.role) || LEGACY_ROLES.includes(payload.role))) return null;
  if (!Number.isFinite(payload.exp) || payload.exp <= nowSec) return null;
  return payload;
}

export function readCookie(request, name = COOKIE) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export function sessionCookie(value, maxAgeSeconds) {
  return `${COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}
export const clearCookie = () => sessionCookie("", 0);

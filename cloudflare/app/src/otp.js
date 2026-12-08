// The per-email Durable Object: one-time code (stored only as an HMAC), attempts, and send limits.
import { DurableObject } from "cloudflare:workers";
import { hmacHex, safeEqual } from "./crypto.js";

export const CODE_TTL_MS = 10 * 60_000;
export const MAX_ATTEMPTS = 5;
export const MIN_GAP_MS = 30_000;
export const WINDOW_MS = 15 * 60_000;
export const MAX_SENDS = 3;

// The code is bound to the email, so a code for one address never opens another.
export const codeMac = (secret, email, code) => hmacHex(secret, `otp|${email}|${code}`);
// The Durable Object is named by a keyed hash, so storage never holds an email address.
export const gateName = (secret, email) => hmacHex(secret, `gate|${email}`);

// Six digits, uniform: values from the biased tail of the 32-bit range are thrown away.
export function randomCode() {
  const limit = Math.floor(0x100000000 / 1_000_000) * 1_000_000;
  const buf = new Uint32Array(1);
  do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
  return String(buf[0] % 1_000_000).padStart(6, "0");
}

export class OtpGate extends DurableObject {
  now() { return Date.now(); } // overridden in tests to control time

  // Decide whether a code may be sent. Counts the request whether or not the email is invited
  // (mac is null when it is not), so limits reveal nothing about who is invited.
  start(role, roleText, mac) {
    const kv = this.ctx.storage.kv;
    const now = this.now();
    const sends = (kv.get("sends") || []).filter((t) => now - t < WINDOW_MS);
    if (sends.length) {
      const gap = now - sends[sends.length - 1];
      if (gap < MIN_GAP_MS) return { ok: false, retryAfter: Math.ceil((MIN_GAP_MS - gap) / 1000) };
    }
    if (sends.length >= MAX_SENDS) return { ok: false, retryAfter: Math.ceil((sends[0] + WINDOW_MS - now) / 1000) };
    sends.push(now);
    kv.put("sends", sends);
    if (mac) kv.put("code", { mac, role, roleText, exp: now + CODE_TTL_MS, attempts: 0 });
    this.ctx.storage.setAlarm(Date.now() + WINDOW_MS + 60_000);
    return { ok: true };
  }

  // One atomic check: synchronous storage, no awaits between read and write.
  verify(mac) {
    const kv = this.ctx.storage.kv;
    const rec = kv.get("code");
    const now = this.now();
    if (!rec || now >= rec.exp) {
      if (rec) kv.delete("code");
      return { result: "expired" };
    }
    if (rec.attempts >= MAX_ATTEMPTS) return { result: "locked" };
    if (safeEqual(rec.mac, mac)) {
      kv.delete("code");
      return { result: "ok", role: rec.role, roleText: rec.roleText || "" };
    }
    rec.attempts += 1;
    kv.put("code", rec);
    return { result: rec.attempts >= MAX_ATTEMPTS ? "locked" : "wrong" };
  }

  alarm() { this.ctx.storage.deleteAll(); }
}

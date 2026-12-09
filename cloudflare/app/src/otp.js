// The per-email Durable Object: one-time code (stored only as an HMAC), attempts, and send limits.
import { DurableObject } from "cloudflare:workers";
import { hmacHex, safeEqual } from "./crypto.js";

export const CODE_TTL_MS = 10 * 60_000;
export const MAX_ATTEMPTS = 5;
export const MIN_GAP_MS = 30_000;
export const WINDOW_MS = 15 * 60_000;
export const MAX_SENDS = 3;
export const MAX_CODES = 3;                 // unexpired codes kept valid per email
export const DAY_MS = 24 * 3600_000;
export const MAX_DAILY_FAILS = 10;          // failed tries per email per rolling 24 hours, across codes
export const HOUR_MS = 3600_000;
export const MAX_GLOBAL_FAILS = 100;        // failed verifies across all emails per rolling hour
// One fixed-name instance of the same class counts failures across all emails (the circuit breaker).
export const GLOBAL_GATE = "global|verify";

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
  // (mac is null when it is not), so limits reveal nothing about who is invited. An uninvited email gets a
  // record whose mac never matches, so tries, locks and expiry look the same from outside.
  // Past the daily cap nothing is stored and nothing should be sent: {ok: true, send: false}.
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
    if (this.dailyFails(now).length >= MAX_DAILY_FAILS) return { ok: true, send: false };
    const codes = (kv.get("codes") || []).filter((c) => now < c.exp);
    codes.push({ mac, role, roleText, exp: now + CODE_TTL_MS });
    kv.put("codes", codes.slice(-MAX_CODES));
    kv.put("attempts", 0); // tries are per batch of codes; the daily cap below bounds the total
    this.ctx.storage.setAlarm(Date.now() + DAY_MS + 60_000);
    return { ok: true, send: true };
  }

  dailyFails(now) { return (this.ctx.storage.kv.get("fails") || []).filter((t) => now - t < DAY_MS); }

  // One atomic check: synchronous storage, no awaits between read and write.
  // `failed` is true when a code was really compared and did not match (it feeds the global circuit breaker).
  verify(mac) {
    const kv = this.ctx.storage.kv;
    const now = this.now();
    const fails = this.dailyFails(now);
    if (fails.length >= MAX_DAILY_FAILS) return { result: "locked" };
    const codes = (kv.get("codes") || []).filter((c) => now < c.exp);
    if (!codes.length) {
      kv.delete("codes");
      return { result: "expired" };
    }
    const attempts = kv.get("attempts") || 0;
    if (attempts >= MAX_ATTEMPTS) return { result: "locked" };
    // Compare against every code without stopping early. A null mac (uninvited) never matches.
    let hit = null;
    for (const c of codes) if (safeEqual(c.mac, mac) && !hit) hit = c;
    if (hit) {
      kv.delete("codes");
      kv.delete("attempts");
      return { result: "ok", role: hit.role, roleText: hit.roleText || "" };
    }
    kv.put("attempts", attempts + 1);
    fails.push(now);
    kv.put("fails", fails);
    this.ctx.storage.setAlarm(Date.now() + DAY_MS + 60_000);
    return { result: attempts + 1 >= MAX_ATTEMPTS ? "locked" : "wrong", failed: true };
  }

  // Circuit breaker (used on the GLOBAL_GATE instance only): open while more than 100 failed verifies
  // happened in the last hour.
  circuitCheck() {
    const now = this.now();
    const fails = (this.ctx.storage.kv.get("circuit") || []).filter((t) => now - t < HOUR_MS);
    if (fails.length <= MAX_GLOBAL_FAILS) return { open: false };
    return { open: true, retryAfter: Math.ceil((fails[fails.length - MAX_GLOBAL_FAILS - 1] + HOUR_MS - now) / 1000) };
  }

  circuitFail() {
    const kv = this.ctx.storage.kv;
    const now = this.now();
    const fails = (kv.get("circuit") || []).filter((t) => now - t < HOUR_MS);
    fails.push(now);
    kv.put("circuit", fails.slice(-(MAX_GLOBAL_FAILS + 1)));
    this.ctx.storage.setAlarm(Date.now() + HOUR_MS + 60_000);
    return { opened: fails.length === MAX_GLOBAL_FAILS + 1 };
  }

  alarm() { this.ctx.storage.deleteAll(); }
}

// Small helpers over Web Crypto: HMAC-SHA-256, base64url, constant-time compare, short hashes for logs.
const enc = new TextEncoder();
const keyCache = new Map();

export function hmacKey(secret) {
  if (!keyCache.has(secret)) {
    keyCache.set(secret, crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]));
  }
  return keyCache.get(secret);
}

export function toB64u(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64u(str) {
  if (!/^[A-Za-z0-9_-]*$/.test(str)) return null;
  try {
    const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export async function hmacBytes(secret, message) {
  return new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(message)));
}

export async function hmacHex(secret, message) {
  return [...(await hmacBytes(secret, message))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// A short keyed id for log lines: first 8 hex of HMAC-SHA-256(secret, "log|" + email). Not reversible without the secret.
export async function logId(secret, email) {
  return (await hmacHex(secret, "log|" + email)).slice(0, 8);
}

import { env, createExecutionContext, waitOnExecutionContext, runInDurableObject } from "cloudflare:test";
import worker from "../src/worker.js";
import { gateName, GLOBAL_GATE } from "../src/otp.js";
import { hmacHex } from "../src/crypto.js";

export const ORIGIN = "https://app.test";
export const SECRET = "test-secret-0123456789-0123456789-abcdef";
let counter = 0;
export const uniqueEmail = () => `person${++counter}@example.org`;

// A test environment: the real Durable Object, KV and assets, with the mail, IP limiter and secret replaced.
export function makeEnv(over = {}) {
  const sent = [];
  const e = {
    ...env,
    SESSION_SECRET: SECRET,
    MAIL_FROM: "Kylo <signin@kylohealth.ai>",
    SESSION_HOURS: "12",
    EMAIL: { send: async (m) => { sent.push(m); return { messageId: "test" }; } },
    IP_LIMIT: { limit: async () => ({ success: true }) },
    ...over,
  };
  e.sent = sent;
  return e;
}

export async function call(path, { method = "GET", headers = {}, body, json, e = makeEnv(), origin = ORIGIN } = {}) {
  const h = new Headers(headers);
  let payload = body;
  if (json !== undefined) {
    payload = JSON.stringify(json);
    if (!h.has("content-type")) h.set("content-type", "application/json");
  }
  if (method === "POST" && !h.has("origin") && origin) h.set("origin", origin);
  const request = new Request(ORIGIN + path, { method, headers: h, body: payload, redirect: "manual" });
  const ctx = createExecutionContext();
  const res = await worker.fetch(request, e, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

export const invite = (key) => env.INVITES.put(key, "1");

export function codeFrom(e) {
  const m = e.sent[e.sent.length - 1];
  return /\b(\d{6})\b/.exec(m.text)[1];
}

export async function start(email, role = "coordinator", e) {
  return call("/auth/start", { method: "POST", json: { email, role }, e });
}

export function cookieValue(res) {
  const sc = res.headers.get("set-cookie") || "";
  const m = /__Host-kylo_session=([^;]*)/.exec(sc);
  return m ? m[1] : null;
}

// Controllable time inside the email's Durable Object.
export async function setGateClock(e, email, nowFn) {
  const stub = e.OTP.get(e.OTP.idFromName(await gateName(e.SESSION_SECRET, email)));
  await runInDurableObject(stub, (instance) => { instance.now = nowFn; });
  return stub;
}
export async function readGateStorage(e, email) {
  const stub = e.OTP.get(e.OTP.idFromName(await gateName(e.SESSION_SECRET, email)));
  return runInDurableObject(stub, (instance, state) => {
    const out = {};
    for (const [k, v] of state.storage.kv.list()) out[k] = v;
    return out;
  });
}

// The one global Durable Object (verify circuit breaker). Reset between tests so an open circuit never leaks.
const globalStub = (e) => e.OTP.get(e.OTP.idFromName(GLOBAL_GATE));
export async function setGlobalClock(e, nowFn) {
  await runInDurableObject(globalStub(e), (instance) => { instance.now = nowFn; });
}
export async function resetGlobal(e) {
  await runInDurableObject(globalStub(e), async (instance, state) => { delete instance.now; await state.storage.deleteAll(); });
}
export const logId = async (email) => (await hmacHex(SECRET, "log|" + email)).slice(0, 8);

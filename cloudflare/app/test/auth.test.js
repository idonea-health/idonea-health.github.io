import { describe, it, expect, vi, beforeEach } from "vitest";
import { call, makeEnv, uniqueEmail, invite, start, codeFrom, cookieValue, setGateClock, readGateStorage, setGlobalClock, resetGlobal, logId, SECRET } from "./helpers.js";
import { env as testEnv } from "cloudflare:test";
import { verifySession } from "../src/session.js";
import { codeMac } from "../src/otp.js";

// Failed verifies count globally in real time, so start every test with a clean circuit breaker.
beforeEach(() => resetGlobal(makeEnv()));

const verifyCall = (email, code, e, extra = {}) => call("/auth/verify", { method: "POST", json: { email, code, ...extra }, e });

describe("POST /auth/start", () => {
  it("invited and uninvited get identical status and body; only the invited one is mailed", async () => {
    const e = makeEnv();
    const a = uniqueEmail(), b = uniqueEmail();
    await invite(a);
    const ra = await start(a, "cro", e);
    const rb = await start(b, "cro", e);
    expect(ra.status).toBe(200);
    expect(rb.status).toBe(200);
    expect(await ra.text()).toBe(await rb.text());
    expect(e.sent.length).toBe(1);
    expect(e.sent[0].to).toBe(a);
  });
  it("sends a 6-digit code with a Kylo subject, text and html, no remote images", async () => {
    const e = makeEnv();
    const a = uniqueEmail();
    await invite(a);
    await start(a, "cro", e);
    const m = e.sent[0];
    const code = codeFrom(e);
    expect(code).toMatch(/^\d{6}$/);
    expect(m.subject).toBe("Your Kylo sign-in code");
    expect(m.subject).not.toContain(code);
    expect(m.from).toEqual({ email: "signin@kylohealth.ai", name: "Kylo" });
    expect(m.text).toContain("It expires in 10 minutes.");
    expect(m.text).toContain("If you didn't ask for this, you can ignore this email.");
    expect(m.html).toContain("#F3F5F1");
    expect(m.html).toContain(code);
    expect(m.html).toContain("Kylo Health");
    expect(m.html).not.toMatch(/<img|https?:\/\/|url\(/i);
  });
  it("stores only an HMAC of the code, never the code, never the email", async () => {
    const e = makeEnv();
    const a = uniqueEmail();
    await invite(a);
    await start(a, "cro", e);
    const code = codeFrom(e);
    const stored = JSON.stringify(await readGateStorage(e, a));
    expect(stored).not.toContain(code);
    expect(stored).not.toContain(a);
    expect(stored).toContain(await codeMac(SECRET, a, code));
  });
  it("code generation is uniform over 6 digits and always 6 digits", async () => {
    const { randomCode } = await import("../src/otp.js");
    const seen = new Set();
    for (let i = 0; i < 300; i++) { const c = randomCode(); expect(c).toMatch(/^\d{6}$/); seen.add(c[0]); }
    expect(seen.size).toBeGreaterThan(5);
  });
  it("a domain key invites nobody; only exact lowercased addresses count", async () => {
    await invite("@clinic.example.org");
    const e = makeEnv();
    const r = await start("Dr.Who@Clinic.Example.org", "pi", e);
    expect(r.status).toBe(200);
    expect(e.sent.length).toBe(0);
    await invite("dr.exact@clinic.example.org");
    await start("Dr.Exact@Clinic.Example.org", "pi", e);
    expect(e.sent.length).toBe(1);
    expect(e.sent[0].to).toBe("dr.exact@clinic.example.org");
  });
  it("normalises case and whitespace of the email", async () => {
    const a = uniqueEmail();
    await invite(a);
    const e = makeEnv();
    const r = await start(`  ${a.toUpperCase()}  `, "cro", e);
    expect(r.status).toBe(200);
    expect(e.sent.length).toBe(1);
    const code = codeFrom(e);
    const v = await verifyCall(` ${a.toUpperCase()} `, code, e);
    expect(v.status).toBe(200);
  });
  it("validates role and email", async () => {
    const e = makeEnv();
    const bad = [
      { email: "a@example.org", role: "admin" }, { email: "a@example.org" }, { email: "nope", role: "cro" },
      { email: "a@b", role: "cro" }, { email: "a b@example.org", role: "cro" }, { email: "a".repeat(250) + "@example.org", role: "cro" },
      { email: 5, role: "cro" }, { email: "a@example.org", role: "physician" }, { email: "a@example.org", role: "PI" },
      { email: "a@example.org", role: ["pi"] }, { email: "a@example.org", role: { x: 1 } }, { email: "a@example.org", role: "" },
      { email: "a@example.org", role: "other" }, { email: "a@example.org", role: "other", role_text: "" },
      { email: "a@example.org", role: "other", role_text: "  \t\n " }, { email: "a@example.org", role: "other", role_text: "\u0007\u200b" },
      { email: "a@example.org", role: "other", role_text: 42 }, { email: "a@example.org", role: "other", role_text: ["x"] },
      { email: 5, role: "cro" }, { email: "a@example.org\r\nBcc: x@example.org", role: "cro" }, { email: "<a>@example.org", role: "cro" },
    ];
    for (const j of bad) {
      const r = await call("/auth/start", { method: "POST", json: j, e });
      expect(r.status, JSON.stringify(j).slice(0, 60)).toBe(400);
    }
    expect(e.sent.length).toBe(0);
  });
  it("accepts each role value and maps it to a role the demo understands", async () => {
    const want = { pi: "physician", sub_i: "physician", coordinator: "coordinator", site_manager: "coordinator", sponsor: "cro", cro: "cro", other: "coordinator" };
    for (const [role, demo] of Object.entries(want)) {
      const e = makeEnv();
      const a = uniqueEmail();
      await invite(a);
      const body = role === "other" ? { email: a, role, role_text: "Regulatory specialist" } : { email: a, role };
      expect((await call("/auth/start", { method: "POST", json: body, e })).status, role).toBe(200);
      const r = await verifyCall(a, codeFrom(e), e);
      expect(r.status, role).toBe(200);
      expect((await r.json()).next, role).toBe(`/?role=${demo}`);
      const payload = await verifySession(SECRET, cookieValue(r));
      expect(payload.role, role).toBe(role);
      if (role === "other") expect(payload.roleText).toBe("Regulatory specialist");
      else expect("roleText" in payload, role).toBe(false);
    }
  });
  it("ignores role_text for every role except other", async () => {
    const e = makeEnv();
    const a = uniqueEmail();
    await invite(a);
    await call("/auth/start", { method: "POST", json: { email: a, role: "sponsor", role_text: "sneaky" }, e });
    const r = await verifyCall(a, codeFrom(e), e);
    const payload = await verifySession(SECRET, cookieValue(r));
    expect(payload.role).toBe("sponsor");
    expect("roleText" in payload).toBe(false);
  });
  it("cleans the Other text: whitespace collapsed, control characters stripped, trimmed, capped at 60", async () => {
    const cases = [
      ["  Regulatory \t\n  specialist  ", "Regulatory specialist"],
      ["Data\u0000 man\u0007ager\u007f", "Data manager"],
      ["a\u200bb\u202ec\u2060d", "abcd"],
      ["x".repeat(80), "x".repeat(60)],
      ["y".repeat(59) + "  z", "y".repeat(59)],
      ["<b>Nurse</b> & \"lead\"", "<b>Nurse</b> & \"lead\""],
      ["\u{1F600}".repeat(70), "\u{1F600}".repeat(60)],
    ];
    for (const [typed, clean] of cases) {
      const e = makeEnv();
      const a = uniqueEmail();
      await invite(a);
      expect((await call("/auth/start", { method: "POST", json: { email: a, role: "other", role_text: typed }, e })).status).toBe(200);
      const r = await verifyCall(a, codeFrom(e), e);
      const payload = await verifySession(SECRET, cookieValue(r));
      expect(payload.roleText, JSON.stringify(typed.slice(0, 30))).toBe(clean);
      expect([...payload.roleText].length).toBeLessThanOrEqual(60);
    }
  });
  it("never logs the Other text, the email or the code, on start or verify", async () => {
    const e = makeEnv();
    const a = uniqueEmail();
    await invite(a);
    const spy = vi.spyOn(console, "log");
    await call("/auth/start", { method: "POST", json: { email: a, role: "other", role_text: "Zebra wrangler" }, e });
    const code = codeFrom(e);
    await verifyCall(a, code, e);
    await verifyCall(a, "000000", e);
    const all = spy.mock.calls.map((c) => c.join(" ")).join("\n");
    spy.mockRestore();
    expect(all).not.toContain("Zebra");
    expect(all).not.toContain("wrangler");
    expect(all).not.toContain(a);
    expect(all).not.toContain(code);
  });
  it("rate limits per email: 30 s between sends, then 3 per 15 minutes, with retry_after", async () => {
    const e = makeEnv();
    const a = uniqueEmail();
    await invite(a);
    let t = 1_000_000;
    await setGateClock(e, a, () => t);
    expect((await start(a, "cro", e)).status).toBe(200);
    t += 10_000;
    const r2 = await start(a, "cro", e);
    expect(r2.status).toBe(429);
    const b2 = await r2.json();
    expect(b2.error).toBe("rate_limited");
    expect(b2.retry_after).toBe(20);
    expect(r2.headers.get("retry-after")).toBe("20");
    t += 20_000;
    expect((await start(a, "cro", e)).status).toBe(200);
    t += 30_000;
    expect((await start(a, "cro", e)).status).toBe(200);
    t += 30_000;
    const r4 = await start(a, "cro", e);
    expect(r4.status).toBe(429);
    const b4 = await r4.json();
    // the first send was at t0; the window ends 15 minutes after it
    expect(b4.retry_after).toBe(15 * 60 - 90);
    t += 15 * 60_000 - 90_000;
    expect((await start(a, "cro", e)).status).toBe(200);
    expect(e.sent.length).toBe(4);
  });
  it("limits apply the same way to an uninvited email (no enumeration through 429)", async () => {
    const e = makeEnv();
    const a = uniqueEmail();
    expect((await start(a, "cro", e)).status).toBe(200);
    const r = await start(a, "cro", e);
    expect(r.status).toBe(429);
  });
  it("per-IP limiter answers 429 with the same shape", async () => {
    const e = makeEnv({ IP_LIMIT: { limit: async () => ({ success: false }) } });
    const r = await start(uniqueEmail(), "cro", e);
    expect(r.status).toBe(429);
    const b = await r.json();
    expect(b.error).toBe("rate_limited");
    expect(typeof b.retry_after).toBe("number");
    expect(r.headers.get("retry-after")).toBe(String(b.retry_after));
  });
  it("a mail failure does not change the answer", async () => {
    const e = makeEnv({ EMAIL: { send: async () => { throw Object.assign(new Error("boom"), { code: "E_DELIVERY_FAILED" }); } } });
    const a = uniqueEmail();
    await invite(a);
    const r = await start(a, "cro", e);
    expect(r.status).toBe(200);
  });
  it("with no mail binding and no DEV_MAIL the code is not delivered anywhere", async () => {
    const e = makeEnv({ EMAIL: undefined });
    const a = uniqueEmail();
    await invite(a);
    const spy = vi.spyOn(console, "log");
    const r = await start(a, "cro", e);
    expect(r.status).toBe(200);
    const stored = await readGateStorage(e, a);
    const all = spy.mock.calls.map((c) => c.join(" ")).join("\n");
    spy.mockRestore();
    expect(all).not.toMatch(/\b\d{6}\b/);
    expect(Object.keys(stored).length).toBeGreaterThan(0);
  });
  it("DEV_MAIL=log prints the code to the console (local runs only)", async () => {
    const e = makeEnv({ EMAIL: undefined, DEV_MAIL: "log" });
    const a = uniqueEmail();
    await invite(a);
    const spy = vi.spyOn(console, "log");
    await start(a, "cro", e);
    const all = spy.mock.calls.map((c) => c.join(" ")).join("\n");
    spy.mockRestore();
    expect(all).toMatch(/DEV_MAIL .*"code":"\d{6}"/);
  });
});

describe("POST /auth/verify", () => {
  async function setup(role = "coordinator") {
    const e = makeEnv();
    const a = uniqueEmail();
    await invite(a);
    await start(a, role, e);
    return { e, a, code: codeFrom(e) };
  }
  const wrongOf = (c) => (c === "000000" ? "111111" : "000000");

  it("the right code works once, sets the session cookie, and cannot be replayed", async () => {
    const { e, a, code } = await setup("pi");
    const r = await verifyCall(a, code, e);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, next: "/?role=physician" });
    const again = await verifyCall(a, code, e);
    expect(again.status).toBe(401);
    expect((await again.json()).error).toBe("expired");
  });
  it("session cookie has the required attributes and a verifiable signed payload", async () => {
    const { e, a, code } = await setup("cro");
    const r = await verifyCall(a, code, e);
    const sc = r.headers.get("set-cookie");
    expect(sc).toMatch(/^__Host-kylo_session=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+;/);
    for (const part of ["Path=/", "Secure", "HttpOnly", "SameSite=Lax", "Max-Age=43200"]) expect(sc).toContain(part);
    expect(sc).not.toContain("Domain=");
    const payload = await verifySession(SECRET, cookieValue(r));
    expect(payload.sub).toBe(a);
    expect(payload.role).toBe("cro");
    expect(payload.exp - payload.iat).toBe(43200);
  });
  it("SESSION_HOURS controls the lifetime", async () => {
    const e = makeEnv({ SESSION_HOURS: "2" });
    const a = uniqueEmail();
    await invite(a);
    await start(a, "cro", e);
    const r = await verifyCall(a, codeFrom(e), e);
    expect(r.headers.get("set-cookie")).toContain("Max-Age=7200");
  });
  it("carries the role to /?role= and keeps a next path", async () => {
    let s = await setup("coordinator");
    expect((await (await verifyCall(s.a, s.code, s.e, { next: "/" })).json()).next).toBe("/?role=coordinator");
    s = await setup("coordinator");
    expect((await (await verifyCall(s.a, s.code, s.e, { next: "/reports?x=1" })).json()).next).toBe("/reports?x=1&role=coordinator");
    s = await setup("coordinator");
    expect((await (await verifyCall(s.a, s.code, s.e, { next: "/?role=cro" })).json()).next).toBe("/?role=cro");
    s = await setup("coordinator");
    expect((await (await verifyCall(s.a, s.code, s.e, { next: "/r#frag" })).json()).next).toBe("/r?role=coordinator#frag");
  });
  it("a session signed before the role change (role physician) still verifies", async () => {
    const { signSession } = await import("../src/session.js");
    const now = Math.floor(Date.now() / 1000);
    const token = await signSession(SECRET, { sub: "x@example.org", role: "physician", iat: now, exp: now + 600 });
    expect((await verifySession(SECRET, token)).role).toBe("physician");
  });
  it("a wrong code says wrong; five wrong tries lock; the right code is then refused", async () => {
    const { e, a, code } = await setup();
    const w = wrongOf(code);
    for (let i = 1; i <= 4; i++) {
      const r = await verifyCall(a, w, e);
      expect(r.status).toBe(401);
      expect((await r.json()).error).toBe("wrong");
    }
    const fifth = await verifyCall(a, w, e);
    expect((await fifth.json()).error).toBe("locked");
    const sixth = await verifyCall(a, code, e);
    expect(sixth.status).toBe(423);
    expect((await sixth.json()).error).toBe("locked");
    expect(cookieValue(sixth)).toBeNull();
  });
  it("a new code resets the attempts", async () => {
    const e = makeEnv();
    const a = uniqueEmail();
    await invite(a);
    let t = 5_000_000;
    await setGateClock(e, a, () => t);
    await start(a, "cro", e);
    const old = codeFrom(e);
    for (let i = 0; i < 5; i++) await verifyCall(a, wrongOf(old), e);
    t += 31_000;
    await start(a, "cro", e);
    const fresh = codeFrom(e);
    expect((await verifyCall(a, fresh, e)).status).toBe(200);
  });
  it("the code expires after 10 minutes, not before", async () => {
    const e = makeEnv();
    const a = uniqueEmail();
    await invite(a);
    let t = 9_000_000;
    await setGateClock(e, a, () => t);
    await start(a, "cro", e);
    const code = codeFrom(e);
    t += 10 * 60_000;
    const r = await verifyCall(a, code, e);
    expect(r.status).toBe(401);
    expect((await r.json()).error).toBe("expired");
  });
  it("the code is still good one millisecond before expiry", async () => {
    const e = makeEnv();
    const a = uniqueEmail();
    await invite(a);
    let t = 9_000_000;
    await setGateClock(e, a, () => t);
    await start(a, "cro", e);
    t += 10 * 60_000 - 1;
    expect((await verifyCall(a, codeFrom(e), e)).status).toBe(200);
  });
  it("a code for email A never works for email B", async () => {
    const e = makeEnv();
    const a = uniqueEmail(), b = uniqueEmail();
    await invite(a); await invite(b);
    await start(a, "cro", e);
    const codeA = codeFrom(e);
    await start(b, "cro", e);
    const codeB = codeFrom(e);
    const r = await verifyCall(b, codeA === codeB ? wrongOf(codeA) : codeA, e);
    expect(r.status).toBe(401);
    expect((await verifyCall(b, codeB, e)).status).toBe(200);
    expect((await verifyCall(a, codeA, e)).status).toBe(200);
  });
  it("the stored MAC is bound to the email", async () => {
    expect(await codeMac(SECRET, "a@example.org", "123456")).not.toBe(await codeMac(SECRET, "b@example.org", "123456"));
  });
  it("an uninvited email gets the expired answer, same as no live code", async () => {
    const e = makeEnv();
    const r = await verifyCall(uniqueEmail(), "123456", e);
    expect(r.status).toBe(401);
    expect((await r.json()).error).toBe("expired");
  });
  it("rejects malformed input", async () => {
    const e = makeEnv();
    for (const j of [{ email: "a@example.org", code: "12345" }, { email: "a@example.org", code: "abcdef" }, { email: "a@example.org", code: 123456 }, { code: "123456" }]) {
      const r = await call("/auth/verify", { method: "POST", json: j, e });
      expect(r.status).toBe(400);
    }
  });
  it("per-IP limiter applies to verify", async () => {
    const e = makeEnv({ IP_LIMIT: { limit: async () => ({ success: false }) } });
    const r = await verifyCall("a@example.org", "123456", e);
    expect(r.status).toBe(429);
  });
});

describe("POST hardening", () => {
  it("requires application/json", async () => {
    const r = await call("/auth/start", { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ email: "a@example.org", role: "cro" }) });
    expect(r.status).toBe(415);
    const r2 = await call("/auth/start", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "email=a@example.org&role=cro" });
    expect(r2.status).toBe(415);
  });
  it("requires an Origin equal to the request's own origin", async () => {
    for (const origin of ["https://evil.example", "http://app.test", "null", "https://app.test.evil.example"]) {
      const r = await call("/auth/start", { method: "POST", headers: { origin }, json: { email: "a@example.org", role: "cro" } });
      expect(r.status, origin).toBe(403);
    }
    const none = await call("/auth/start", { method: "POST", origin: null, json: { email: "a@example.org", role: "cro" } });
    expect(none.status).toBe(403);
  });
  it("rejects bodies over 2 KB (by header and by actual size)", async () => {
    const big = JSON.stringify({ email: "a@example.org", role: "cro", pad: "x".repeat(3000) });
    const r = await call("/auth/start", { method: "POST", headers: { "content-type": "application/json" }, body: big });
    expect(r.status).toBe(413);
    const r2 = await call("/auth/verify", { method: "POST", headers: { "content-type": "application/json", "content-length": "10" }, body: big });
    expect([413, 400]).toContain(r2.status);
  });
  it("rejects invalid JSON and non-object JSON", async () => {
    for (const body of ["{", "[]", "null", '"x"']) {
      const r = await call("/auth/start", { method: "POST", headers: { "content-type": "application/json" }, body });
      expect(r.status, body).toBe(400);
    }
  });
});

describe("headers", () => {
  const need = {
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "same-origin",
    "x-frame-options": "DENY",
  };
  const check = (r, label) => {
    for (const [k, v] of Object.entries(need)) expect(r.headers.get(k), `${label} ${k}`).toBe(v);
    expect(r.headers.get("strict-transport-security"), label).toMatch(/max-age=\d+/);
  };
  it("own routes carry the security headers", async () => {
    check(await call("/auth/start", { method: "POST", json: { email: "bad", role: "cro" } }), "start 400");
    check(await call("/auth/nope"), "404");
    check(await call("/", { headers: { accept: "text/html" } }), "302");
    check(await call("/api", {}), "401");
    check(await call("/sign-in", { headers: { accept: "text/html" } }), "sign-in");
  });
  it("the sign-in page has a strict CSP and no inline script or style", async () => {
    const r = await call("/sign-in", { headers: { accept: "text/html" } });
    const csp = r.headers.get("content-security-policy");
    for (const d of ["default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "form-action 'self'", "frame-ancestors 'none'", "base-uri 'none'", "connect-src 'self'"]) expect(csp).toContain(d);
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).not.toMatch(/https?:/);
    const html = await r.text();
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    expect(html).not.toMatch(/<style|\sstyle=|\sonclick=/);
  });
});

describe("logging", () => {
  it("logs one JSON line per auth event and never the email or the code", async () => {
    const spy = vi.spyOn(console, "log");
    const e = makeEnv();
    const a = uniqueEmail();
    await invite(a);
    await start(a, "cro", e);
    const code = codeFrom(e);
    await verifyCall(a, code === "000000" ? "111111" : "000000", e);
    await verifyCall(a, code, e);
    await start(uniqueEmail(), "cro", e);
    const lines = spy.mock.calls.map((c) => c.join(" "));
    spy.mockRestore();
    const events = lines.map((l) => JSON.parse(l));
    expect(events.map((x) => x.event + ":" + x.outcome)).toEqual(
      expect.arrayContaining(["auth.start:sent", "auth.verify:wrong", "auth.verify:ok", "auth.start:not_invited", "mail.send:ok"]));
    const all = lines.join("\n");
    expect(all).not.toContain(a);
    expect(all).not.toContain("example.org");
    expect(all).not.toContain(code);
    for (const x of events) expect(x.who).toMatch(/^[0-9a-f]{8}$/);
    const mine = events.filter((x) => x.event === "auth.start" && x.outcome === "sent");
    expect(mine[0].who).toBe(await logId(a));
  });
});

const wrongOf = (c) => (c === "000000" ? "111111" : "000000");
const snap = async (r) => [r.status, await r.json()];

describe("no enumeration after /auth/start", () => {
  // Same steps for an invited and an uninvited address; every answer must be identical.
  async function walk(invited, wrongs) {
    const e = makeEnv();
    const a = uniqueEmail();
    if (invited) await invite(a);
    await start(a, "cro", e);
    const w = invited ? wrongOf(codeFrom(e)) : "000000";
    const out = [];
    for (let i = 0; i < wrongs; i++) out.push(await snap(await verifyCall(a, w, e)));
    return out;
  }
  for (const n of [1, 5, 6]) {
    it(`start then ${n} wrong verify(s): same status and body, invited or not`, async () => {
      const yes = await walk(true, n);
      const no = await walk(false, n);
      expect(no).toEqual(yes);
      if (n === 1) expect(yes[0]).toEqual([401, { error: "wrong" }]);
      if (n >= 5) expect(yes[4]).toEqual([423, { error: "locked" }]);
      if (n === 6) expect(yes[5]).toEqual([423, { error: "locked" }]);
    });
  }
  it("an uninvited address's code record exists but never matches", async () => {
    const e = makeEnv();
    const a = uniqueEmail();
    await start(a, "cro", e);
    const stored = await readGateStorage(e, a);
    expect(JSON.stringify(stored)).toContain('"mac":null');
  });
  it("the daily cap (10 failed tries per 24 h across codes) answers identically, invited or not", async () => {
    async function run(invited) {
      const e = makeEnv();
      const a = uniqueEmail();
      if (invited) await invite(a);
      let t = 50_000_000;
      await setGateClock(e, a, () => t);
      const answers = [];
      let lastCode = null;
      for (let batch = 0; batch < 2; batch++) {
        answers.push(await snap(await start(a, "cro", e)));
        lastCode = invited ? codeFrom(e) : "123456";
        for (let i = 0; i < 5; i++) answers.push(await snap(await verifyCall(a, wrongOf(lastCode), e)));
        t += 31_000;
      }
      const startAfter = await snap(await start(a, "cro", e)); // 200, nothing sent
      answers.push(startAfter);
      answers.push(await snap(await verifyCall(a, lastCode, e))); // no comparison: locked
      const sentBefore = e.sent.length;
      t += 31_000;
      answers.push(await snap(await start(a, "cro", e)));
      expect(e.sent.length).toBe(sentBefore);
      // 24 h later it opens again
      t += 24 * 3600_000 + 1;
      answers.push(await snap(await start(a, "cro", e)));
      if (invited) {
        expect(e.sent.length).toBe(sentBefore + 1);
        expect((await verifyCall(a, codeFrom(e), e)).status).toBe(200);
      } else expect(e.sent.length).toBe(0);
      return answers;
    }
    const yes = await run(true);
    const no = await run(false);
    expect(no).toEqual(yes);
    expect(yes[12]).toEqual([200, { ok: true }]);
    expect(yes[13]).toEqual([423, { error: "locked" }]);
  });
  it("the daily cap refuses even the right code with no comparison", async () => {
    const e = makeEnv();
    const a = uniqueEmail();
    await invite(a);
    let t = 70_000_000;
    await setGateClock(e, a, () => t);
    await start(a, "cro", e);
    const first = codeFrom(e);
    for (let i = 0; i < 5; i++) await verifyCall(a, wrongOf(first), e);
    t += 31_000;
    await start(a, "cro", e);
    const second = codeFrom(e);
    for (let i = 0; i < 5; i++) await verifyCall(a, wrongOf(second), e);
    t += 31_000;
    await start(a, "cro", e);
    expect((await verifyCall(a, second, e)).status).toBe(423);
  });
});

describe("several codes stay valid", () => {
  it("a second send does not kill the first code; any works; success deletes all", async () => {
    const e = makeEnv();
    const a = uniqueEmail();
    await invite(a);
    let t = 20_000_000;
    await setGateClock(e, a, () => t);
    await start(a, "cro", e);
    const c1 = codeFrom(e);
    t += 31_000;
    await start(a, "cro", e);
    const c2 = codeFrom(e);
    t += 31_000;
    await start(a, "cro", e);
    const c3 = codeFrom(e);
    const distinct = new Set([c1, c2, c3]).size === 3;
    const r = await verifyCall(a, c1, e);
    expect(r.status).toBe(200);
    if (distinct) {
      const again = await verifyCall(a, c2, e);
      expect(again.status).toBe(401);
      expect((await again.json()).error).toBe("expired");
    }
  });
  it("each code has its own expiry", async () => {
    const e = makeEnv();
    const a = uniqueEmail();
    await invite(a);
    let t = 30_000_000;
    await setGateClock(e, a, () => t);
    await start(a, "cro", e);
    const c1 = codeFrom(e);
    t += 5 * 60_000;
    await start(a, "cro", e);
    const c2 = codeFrom(e);
    t += 5 * 60_000 + 1000; // first is now expired, second still good
    if (c1 !== c2) expect((await verifyCall(a, c1, e)).status).toBe(401);
    expect((await verifyCall(a, c2, e)).status).toBe(200);
  });
  it("keeps at most 3 codes", async () => {
    const e = makeEnv();
    const a = uniqueEmail();
    await invite(a);
    let t = 40_000_000;
    await setGateClock(e, a, () => t);
    for (let i = 0; i < 3; i++) { await start(a, "cro", e); t += 31_000; }
    const stored = await readGateStorage(e, a);
    expect(stored.codes.length).toBeLessThanOrEqual(3);
  });
});

describe("verify re-checks the invite list", () => {
  it("an invite removed after the code was sent does not sign in, and answers like expired", async () => {
    const e = makeEnv();
    const a = uniqueEmail();
    await invite(a);
    await start(a, "cro", e);
    const code = codeFrom(e);
    await testEnv.INVITES.delete(a);
    const r = await verifyCall(a, code, e);
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({ error: "expired" });
    expect(cookieValue(r)).toBeNull();
  });
});

describe("global verify circuit", () => {
  it("over 100 failed verifies in an hour: everyone gets 429 busy, one log line, then it clears", async () => {
    const e = makeEnv();
    let t = 1_000_000_000;
    await setGlobalClock(e, () => t);
    const spy = vi.spyOn(console, "log");
    try {
      for (let i = 0; i < 100; i++) {
        const a = uniqueEmail();
        await start(a, "cro", e);
        expect((await verifyCall(a, "000000", e)).status).toBe(401);
      }
      const good = uniqueEmail();
      await invite(good);
      await start(good, "cro", e);
      const goodCode = codeFrom(e);
      const other = uniqueEmail();
      await start(other, "cro", e);
      expect((await verifyCall(other, "000000", e)).status).toBe(401); // the 101st failure
      const busy = await verifyCall(good, goodCode, e);
      expect(busy.status).toBe(429);
      const body = await busy.json();
      expect(body.error).toBe("busy");
      expect(body.retry_after).toBeGreaterThan(0);
      expect(busy.headers.get("retry-after")).toBe(String(body.retry_after));
      expect((await verifyCall(good, goodCode, e)).status).toBe(429);
      const opens = spy.mock.calls.map((c) => c.join(" ")).filter((l) => l.includes('"verify_circuit_open"'));
      expect(opens.length).toBe(1);
      t += 3600_000 + 1;
      expect((await verifyCall(good, goodCode, e)).status).toBe(200);
    } finally {
      spy.mockRestore();
      await resetGlobal(e);
    }
  });
  it("100 failures do not open it, and correct codes are not counted", async () => {
    const e = makeEnv();
    await setGlobalClock(e, () => 2_000_000_000);
    try {
      for (let i = 0; i < 100; i++) {
        const a = uniqueEmail();
        await start(a, "cro", e);
        await verifyCall(a, "000000", e);
      }
      const good = uniqueEmail();
      await invite(good);
      await start(good, "cro", e);
      expect((await verifyCall(good, codeFrom(e), e)).status).toBe(200);
    } finally { await resetGlobal(e); }
  });
});

describe("per-IP key", () => {
  async function keyFor(ip) {
    let key = null;
    const e = makeEnv({ IP_LIMIT: { limit: async (o) => { key = o.key; return { success: true }; } } });
    await call("/auth/start", { method: "POST", headers: { "cf-connecting-ip": ip }, json: { email: "bad", role: "cro" }, e });
    return key;
  }
  it("IPv6 is keyed on the /64 prefix, however it is written; IPv4 on the full address", async () => {
    const a = await keyFor("2001:db8:1:2:aaaa:bbbb:cccc:dddd");
    expect(await keyFor("2001:db8:1:2:1:2:3:4")).toBe(a);
    expect(await keyFor("2001:0DB8:0001:0002::9")).toBe(a);
    expect(await keyFor("2001:db8:1:3::9")).not.toBe(a);
    expect(await keyFor("2001:db8::1")).toBe(await keyFor("2001:0db8:0:0:0:0:0:2"));
    expect(await keyFor("203.0.113.7")).toBe("start:203.0.113.7");
    expect(await keyFor("203.0.113.8")).not.toBe("start:203.0.113.7");
  });
});

describe("configuration failure fails closed", () => {
  for (const [label, secret] of [["unset", undefined], ["too short", "x".repeat(31)]]) {
    it(`SESSION_SECRET ${label}: /auth/* answer 503, the gate treats everyone as signed out, one config_error line`, async () => {
      const e = makeEnv({ SESSION_SECRET: secret });
      const spy = vi.spyOn(console, "log");
      const s = await call("/auth/start", { method: "POST", json: { email: "a@example.org", role: "cro" }, e });
      expect(s.status).toBe(503);
      expect(await s.json()).toEqual({ error: "unavailable" });
      const lines = spy.mock.calls.map((c) => c.join(" "));
      expect(lines.filter((l) => l.includes('"config_error"')).length).toBe(1);
      const v = await call("/auth/verify", { method: "POST", json: { email: "a@example.org", code: "123456" }, e });
      expect(v.status).toBe(503);
      expect(await v.json()).toEqual({ error: "unavailable" });
      expect((await call("/auth/sign-out", { method: "POST", e })).status).toBe(503);
      // a session signed with that same weak secret must not open the gate
      const { signSession } = await import("../src/session.js");
      const now = Math.floor(Date.now() / 1000);
      const token = await signSession(secret || "", { sub: "x@example.org", role: "cro", iat: now, exp: now + 600 }).catch(() => "x.y");
      const g = await call("/", { headers: { accept: "text/html", cookie: `__Host-kylo_session=${token}` }, e });
      expect(g.status).toBe(302);
      expect((await call("/api", { headers: { cookie: `__Host-kylo_session=${token}` }, e })).status).toBe(401);
      expect((await call("/sign-in", { headers: { accept: "text/html" }, e })).status).toBe(200);
      spy.mockRestore();
    });
  }
});

describe("sign-out", () => {
  it("is POST only: GET is 405", async () => {
    const r = await call("/auth/sign-out");
    expect(r.status).toBe(405);
    expect(r.headers.get("set-cookie")).toBeNull();
  });
  it("POST with a same-origin Origin clears the cookie; a foreign Origin is 403", async () => {
    const ok = await call("/auth/sign-out", { method: "POST" });
    expect(ok.status).toBe(303);
    expect(ok.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await call("/auth/sign-out", { method: "POST", headers: { origin: "https://evil.example" } })).status).toBe(403);
  });
  it("nothing on the sign-in page links to it", async () => {
    const html = await (await call("/sign-in", { headers: { accept: "text/html" } })).text();
    const js = await (await call("/sign-in.js")).text();
    expect(html + js).not.toContain("sign-out");
  });
});

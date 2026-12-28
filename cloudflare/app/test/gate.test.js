import { describe, it, expect } from "vitest";
import { call, makeEnv, uniqueEmail, invite, start, codeFrom, cookieValue, SECRET } from "./helpers.js";
import { signSession } from "../src/session.js";

const HTML = { accept: "text/html,application/xhtml+xml" };

async function sessionCookie(extra = {}) {
  await invite("x@kylohealth.ai");
  const now = Math.floor(Date.now() / 1000);
  const v = await signSession(SECRET, { sub: "x@kylohealth.ai", role: "cro", iat: now, exp: now + 600, ...extra });
  return `__Host-kylo_session=${v}`;
}

describe("gate without a session", () => {
  it("redirects browser navigations to /sign-in with a same-origin next", async () => {
    const r = await call("/dashboard?a=1&role=cro", { headers: HTML });
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("/sign-in?next=" + encodeURIComponent("/dashboard?a=1&role=cro"));
  });
  it("redirects / too", async () => {
    const r = await call("/", { headers: HTML });
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("/sign-in?next=%2F");
  });
  it("answers 401 JSON to non-browser requests", async () => {
    const r = await call("/api/data", { headers: { accept: "application/json" } });
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({ error: "unauthorized" });
  });
  it("answers 401 JSON to non-GET requests", async () => {
    const r = await call("/anything", { method: "PUT", headers: HTML, body: "x" });
    expect(r.status).toBe(401);
  });
  it("never serves the demo or any asset path without a session", async () => {
    const paths = ["/index.html", "/index", "//index.html", "///", "/%69ndex.html", "/%2e%2e/index.html", "/./index.html",
      "/fonts/../index.html", "/sign-in.html", "/sign-in/", "/Sign-In", "/sign-in.html/", "/fonts/LICENSE-arimo.txt", "/fonts/",
      "/auth/../index.html", "/sign-in/../index.html", "/sign-in.css/../index.html", "/%2Findex.html", "/\\index.html"];
    for (const p of paths) {
      const r = await call(p, { headers: HTML });
      const text = await r.text();
      expect(text, p).not.toContain("demo placeholder");
      expect(r.status, p).not.toBe(200);
    }
  });
  it("serves the sign-in page and its static files", async () => {
    for (const p of ["/sign-in", "/sign-in.css", "/sign-in.js", "/favicon.svg", "/favicon-32.png", "/fonts/mukta-latin-500-normal.woff2"]) {
      const r = await call(p, { headers: HTML });
      expect(r.status, p).toBe(200);
    }
    const page = await (await call("/sign-in", { headers: HTML })).text();
    expect(page).toContain("Sign in");
    expect(page).not.toContain("Prototype");
    expect(page).not.toContain("notinvited");
  });
  it("every font file the page uses is public, and the dropped weights are not served", async () => {
    const css = await (await call("/sign-in.css", { headers: HTML })).text();
    const used = [...css.matchAll(/url\((\/fonts\/[^)]+)\)/g)].map((m) => m[1]);
    expect(used.length).toBe(3);
    for (const p of used) expect((await call(p, { headers: HTML })).status, p).toBe(200);
    for (const gone of ["mukta-latin-300", "mukta-latin-400", "mukta-latin-600", "arimo-latin-700"]) {
      expect((await call(`/fonts/${gone}-normal.woff2`, { headers: HTML })).status, gone).not.toBe(200);
    }
  });
  it("the sign-in page offers the new roles in order, with Other and its field hidden until chosen", async () => {
    const page = await (await call("/sign-in", { headers: HTML })).text();
    const values = [...page.matchAll(/name="role" value="([^"]+)"/g)].map((m) => m[1]);
    expect(values).toEqual(["pi", "sub_i", "coordinator", "site_manager", "sponsor", "cro", "other"]);
    expect(page).not.toMatch(/\schecked[\s>=]/);
    expect(page).toMatch(/id="otherRoleWrap"[^>]*\bhidden\b/);
  });
  it("unknown /auth paths are 404 JSON, never assets", async () => {
    const r = await call("/auth/nope");
    expect(r.status).toBe(404);
    const r2 = await call("/auth/");
    expect(r2.status).toBe(404);
  });
  it("wrong method on an auth route is 405", async () => {
    expect((await call("/auth/start")).status).toBe(405);
    expect((await call("/auth/verify")).status).toBe(405);
  });
});

describe("gate with a session", () => {
  it("serves the demo with private, no-store caching", async () => {
    const r = await call("/", { headers: { ...HTML, cookie: await sessionCookie() } });
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("demo placeholder");
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
  });
  it("redirects a signed-in visit to /sign-in to /", async () => {
    const r = await call("/sign-in", { headers: { ...HTML, cookie: await sessionCookie() } });
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("/");
  });
  it("rejects a tampered payload", async () => {
    const good = (await sessionCookie()).split("=")[1];
    const [p, s] = good.split(".");
    const forged = btoa(JSON.stringify({ sub: "evil@example.org", role: "cro", iat: 1, exp: 9999999999 })).replace(/=/g, "");
    const r = await call("/", { headers: { ...HTML, cookie: `__Host-kylo_session=${forged}.${s}` } });
    expect(r.status).toBe(302);
    expect(p).toBeTruthy();
  });
  it("rejects a tampered signature, a wrong key, garbage and missing parts", async () => {
    const good = (await sessionCookie()).split("=")[1];
    const [p, s] = good.split(".");
    const bad = [`${p}.${s.slice(0, -2)}AA`, `${p}.`, `.${s}`, p, "a.b.c", "zzz", `${p}.${s}.x`];
    for (const v of bad) {
      const r = await call("/", { headers: { ...HTML, cookie: `__Host-kylo_session=${v}` } });
      expect(r.status, v).toBe(302);
    }
    const now = Math.floor(Date.now() / 1000);
    const other = await signSession("another-secret-another-secret-another", { sub: "x@kylohealth.ai", role: "cro", iat: now, exp: now + 600 });
    expect((await call("/", { headers: { ...HTML, cookie: `__Host-kylo_session=${other}` } })).status).toBe(302);
  });
  it("rejects an expired session and one with a bad role", async () => {
    const now = Math.floor(Date.now() / 1000);
    expect((await call("/", { headers: { ...HTML, cookie: await sessionCookie({ iat: now - 100, exp: now - 1 }) } })).status).toBe(302);
    expect((await call("/", { headers: { ...HTML, cookie: await sessionCookie({ role: "admin" }) } })).status).toBe(302);
  });
  it("sign-out clears the cookie and goes to /sign-in (POST only)", async () => {
    const cookie = await sessionCookie();
    for (const method of ["POST"]) {
      const r = await call("/auth/sign-out", { method, headers: { cookie } });
      expect(r.status).toBe(303);
      expect(r.headers.get("location")).toBe("/sign-in");
      const sc = r.headers.get("set-cookie");
      expect(sc).toContain("__Host-kylo_session=;");
      expect(sc).toContain("Max-Age=0");
      expect(sc).toContain("Path=/");
      expect(sc).toContain("Secure");
    }
  });
  it("sign-out POST needs the same origin", async () => {
    const r = await call("/auth/sign-out", { method: "POST", headers: { origin: "https://evil.example" } });
    expect(r.status).toBe(403);
  });
});

describe("open redirects in next", () => {
  const evil = ["//evil.example", "///evil.example", "https://evil.example/", "/\\evil.example", "\\\\evil.example", "javascript:alert(1)",
    "evil", "/%2F%2Fevil.example", "/\t/evil.example", "/\n/evil.example", "http:evil.example", "/sign-in", "/auth/start"];
  it("verify never returns an off-site or looping next", async () => {
    for (const next of evil) {
      const e = makeEnv();
      const email = uniqueEmail();
      await invite(email);
      await start(email, "pi", e);
      const r = await call("/auth/verify", { method: "POST", json: { email, code: codeFrom(e), next }, e });
      expect(r.status, next).toBe(200);
      const body = await r.json();
      expect(body.next, next).toBe("/?role=physician");
    }
  });
});

import { describe, it, expect } from "vitest";
import { call, makeEnv, uniqueEmail, start, codeFrom, cookieValue, SECRET } from "./helpers.js";
import { env as testEnv } from "cloudflare:test";
import { signSession } from "../src/session.js";
import { siteName, siteInPath } from "../src/sites.js";

const HTML = { accept: "text/html" };
const PAGES = { "/": "MAIN DEMO", "/index.html": "MAIN DEMO", "/sites/north/": "NORTH PAGE", "/sites/south/": "SOUTH PAGE",
  "/site-list.json": '["north","south","gone"]' };

// Static files as Cloudflare serves them: percent-encoded letters are decoded, and a folder's index.html answers for the folder.
const files = {
  fetch: async (request) => {
    const path = decodeURIComponent(new URL(request.url).pathname).replace(/index(\.html)?$/, "");
    return PAGES[path] ? new Response(PAGES[path], { headers: { "content-type": "text/html" } }) : new Response("none", { status: 404 });
  },
};
const siteEnv = () => makeEnv({ ASSETS: files });
const inviteTo = (email, value) => testEnv.INVITES.put(email, value);
async function cookieFor(email) {
  const now = Math.floor(Date.now() / 1000);
  return `__Host-kylo_session=${await signSession(SECRET, { sub: email, role: "coordinator", iat: now, exp: now + 600 })}`;
}
const staffEmail = () => uniqueEmail().replace("example.org", "kylohealth.ai");
async function open(path, value, headers = HTML, method = "GET", email = uniqueEmail()) {
  if (value !== undefined) await inviteTo(email, value);
  const res = await call(path, { method, headers: { ...headers, cookie: await cookieFor(email) }, e: siteEnv() });
  return { res, status: res.status, to: res.headers.get("location"), text: await res.text() };
}

describe("each site's own page", () => {
  it("a signed-out person never gets a site's page, and comes back to it after signing in", async () => {
    for (const p of ["/north", "/north/", "/sites/north/", "/sites/north/index.html"]) {
      const r = await call(p, { headers: HTML, e: siteEnv() });
      expect(r.status, p).toBe(302);
      expect(r.headers.get("location"), p).toBe("/sign-in?next=" + encodeURIComponent(p));
    }
  });
  it("a site's person opens their page, and / takes them to it", async () => {
    const own = await open("/north", "north");
    expect([own.status, own.text]).toEqual([200, "NORTH PAGE"]);
    expect(own.res.headers.get("cache-control")).toBe("private, no-store");
    expect(await open("/north/", "north")).toMatchObject({ status: 200, text: "NORTH PAGE" });
    expect(await open("/", "north")).toMatchObject({ status: 302, to: "/north" });
  });
  it("a site's person never gets the main page or another site, however the address is written", async () => {
    const tries = ["/", "/index.html", "/index", "/south", "/south/", "/sites/south/", "/sites/south/index.html", "/sites/south",
      "/%73ites/south/", "/s%6futh", "/sites/north/../south/", "/north/../south", "/sites/north/", "//south", "/SOUTH", "/north/south", "/%2Fsouth", "/south?x=/north", "/south#/north"];
    for (const p of tries) {
      const page = await open(p, "north");
      expect(page.status, p).toBe(302);
      expect(page.to.split("?")[0], p).toBe("/north");
      const other = await open(p, "north", { accept: "*/*" });
      expect(other.status, p).toBe(404);
      expect(page.text + other.text, p).not.toMatch(/SOUTH PAGE|MAIN DEMO/);
    }
  });
  it("a Zai Health person never sees that the Apex and GCI page exists, and the other way round", async () => {
    const good = PAGES["/site-list.json"];
    Object.assign(PAGES, { "/sites/zai-health/": "ZAI PAGE", "/sites/apex-gci/": "APEX PAGE", "/site-list.json": '["apex-gci","zai-health"]' });
    try {
      for (const [own, mine, other, words] of [["zai-health", "ZAI PAGE", "apex-gci", /apex|gci/i], ["apex-gci", "APEX PAGE", "zai-health", /zai/i]]) {
        expect((await open("/" + own, own)).text).toBe(mine);
        const tries = ["/", "/account", "/site-list.json", "/" + other, `/${other}/`, `/sites/${other}/`, `/sites/${other}/index.html`, `/${own}/../${other}`, `/${other}?next=/${own}`, "/" + other.toUpperCase(), "/%" + other.charCodeAt(0).toString(16) + other.slice(1)];
        for (const path of tries) for (const headers of [HTML, { accept: "*/*" }]) {
          const r = await open(path, own, headers);
          expect(r.text, `${own} at ${path}`).not.toMatch(words);
          expect(r.text, `${own} at ${path}`).not.toContain("MAIN DEMO");
          expect((r.to || "").split("?")[0], `${own} at ${path}`).not.toContain(other);
        }
      }
    } finally {
      PAGES["/site-list.json"] = good;
      delete PAGES["/sites/zai-health/"];
      delete PAGES["/sites/apex-gci/"];
    }
  });
  it("a site that exists and one that does not get the same answer", async () => {
    const real = await open("/south", "north", { accept: "*/*" }), made = await open("/nowhere", "north", { accept: "*/*" });
    expect([real.status, real.text]).toEqual([made.status, made.text]);
  });
  it("a person with two sites opens both and lands on the first", async () => {
    expect((await open("/north", "north, south")).text).toBe("NORTH PAGE");
    expect((await open("/south", "north, south")).text).toBe("SOUTH PAGE");
    expect((await open("/", "north, south")).to).toBe("/north");
  });
  it("Kylo staff open the main page and every site", async () => {
    for (const v of ["1", "*"]) {
      const staff = (path) => open(path, v, HTML, "GET", staffEmail());
      expect((await staff("/")).text).toBe("MAIN DEMO");
      expect((await staff("/north")).text).toBe("NORTH PAGE");
      expect((await staff("/south")).text).toBe("SOUTH PAGE");
      expect((await staff("/nowhere")).status).toBe(404);
    }
  });
  it("a staff invite on an address outside Kylo opens nothing", async () => {
    for (const v of ["1", "*"]) for (const at of ["someone@practice.org", "x@kylohealth.ai.evil.example", "x@notkylohealth.ai"]) for (const p of ["/", "/north", "/sites/north/"]) {
      const r = await open(p, v, HTML, "GET", at);
      expect([r.status, /NORTH PAGE|MAIN DEMO/.test(r.text)], at + p).toEqual([404, false]);
      expect(r.text).toContain("There is no page here for you yet");
    }
  });
  it("the role picked at sign-in is kept on the way to the site's page", async () => {
    expect((await open("/?role=coordinator", "north")).to).toBe("/north?role=coordinator");
  });
  it("an invite with no usable site name opens nothing", async () => {
    for (const v of ["", " ", ",", "NORTH", "../south", "sites", "auth", "0/1", "true", "11"]) {
      for (const p of ["/", "/north", "/south", "/sites/north/"]) {
        const r = await open(p, v);
        expect(r.text, `${v} ${p}`).not.toMatch(/PAGE|DEMO/);
      }
    }
  });
  it("the account page lists only what the person may open, and signs out", async () => {
    const links = (t) => [...t.matchAll(/<a href="([^"]*)">([^<]*)</g)].map((m) => m.slice(1).join(" "));
    const mine = await open("/account", "north"), both = await open("/account", "north,south,gone"), none = await open("/account", "gone");
    expect([mine.status, links(mine.text)]).toEqual([200, ["/north North"]]);
    expect(mine.text).not.toMatch(/south/i);
    expect(links(both.text)).toEqual(["/north North", "/south South"]);
    expect(links(none.text)).toEqual([]);
    expect(links((await open("/account", "1", HTML, "GET", staffEmail())).text)).toEqual(["/ Kylo demo", "/north North", "/south South"]);
    const outside = await open("/account", "1", HTML, "GET", uniqueEmail());
    expect(links(outside.text)).toEqual([]);
    expect(outside.text).not.toMatch(/north|south/i);
    expect(mine.text).toContain('<form method="post" action="/auth/sign-out">');
    expect(mine.res.headers.get("cache-control")).toBe("no-store");
    expect(mine.res.headers.get("content-security-policy")).toContain("default-src 'none'");
  });
  it("the account page still opens with an odd site name or a damaged list", async () => {
    PAGES["/sites/a--b/"] = "ODD PAGE";
    const good = PAGES["/site-list.json"];
    expect((await open("/account", "a--b")).text).toContain('<a href="/a--b">A B</a>');
    for (const bad of ["not json", "{}", "null", '[1,null,"NORTH"]']) {
      PAGES["/site-list.json"] = bad;
      const r = await open("/account", "1", HTML, "GET", staffEmail());
      expect([r.status, r.text.includes("Sign out"), r.text.includes('href="/"')], bad).toEqual([200, true, true]);
    }
    PAGES["/site-list.json"] = good;
    delete PAGES["/sites/a--b/"];
  });
  it("the account page needs a session and a live invite, and shows the address as text", async () => {
    const out = await call("/account", { headers: HTML, e: siteEnv() });
    expect([out.status, out.headers.get("location")]).toEqual([302, "/sign-in?next=%2Faccount"]);
    expect((await open("/account", undefined)).to).toBe("/sign-in");
    expect((await open("/account", "north", HTML, "POST")).status).toBe(405);
    const odd = await open("/account", "north", HTML, "GET", "<img src=x>&'@practice.org");
    expect(odd.text).toContain("&#60;img src=x&#62;&#38;&#39;@practice.org");
    expect(odd.text).not.toContain("<img");
  });
  it("only staff can read the list of sites", async () => {
    expect((await open("/site-list.json", "north", { accept: "*/*" })).status).toBe(404);
    expect((await open("/site-list.json", "1", { accept: "*/*" }, "GET", uniqueEmail())).status).toBe(404);
    expect((await call("/site-list.json", { e: siteEnv() })).status).toBe(401);
  });
  it("removing an invite ends the visit at the next page", async () => {
    const r = await open("/north", undefined);
    expect([r.status, r.to]).toEqual([302, "/sign-in"]);
    expect(r.res.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await open("/north", undefined, { accept: "*/*" })).status).toBe(401);
  });
  it("only GET and HEAD reach a page", async () => {
    expect((await open("/north", "north", HTML, "POST")).status).toBe(405);
    expect((await open("/north", "north", HTML, "HEAD")).status).toBe(200);
  });
  it("signing in with an emailed code from a site's address comes back to that site", async () => {
    const e = siteEnv(), email = uniqueEmail();
    await inviteTo(email, "north");
    await start(email, "coordinator", e);
    const r = await call("/auth/verify", { method: "POST", json: { email, code: codeFrom(e), next: "/north" }, e });
    expect((await r.json()).next).toBe("/north?role=coordinator");
    const page = await call("/north?role=coordinator", { headers: { ...HTML, cookie: `__Host-kylo_session=${cookieValue(r)}` }, e });
    expect(await page.text()).toBe("NORTH PAGE");
  });
  it("site names are plain lowercase words, never an address the Worker uses", () => {
    for (const ok of ["zai-health", "a", "site2"]) expect(siteName(ok)).toBe(ok);
    for (const no of ["", "-a", "a-", "A", "a b", "a/b", "..", "auth", "sign-in", "account", "sites", "fonts", "index", "a".repeat(49), null]) expect(siteName(no)).toBe(null);
    expect(siteInPath("/zai-health/")).toBe("zai-health");
    expect(siteInPath("/%7aai-health")).toBe(null);
  });
});

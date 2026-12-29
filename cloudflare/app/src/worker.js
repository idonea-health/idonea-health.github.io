// Kylo's sign-in gate in front of the demo. Every request passes through here (assets.run_worker_first).
import { accountPage, json, nothingToOpen, redirect, secure, unavailable, logEvent } from "./http.js";
import * as auth from "./auth.js";
import { COOKIE, clearCookie, readCookie, verifySession } from "./session.js";
import { accessFor, pagesFor, siteInPath, sitePage } from "./sites.js";

export { OtpGate } from "./otp.js";

// Files the sign-in page itself needs. Exact paths only; everything else needs a session.
const PUBLIC_FILES = new Set([
  "/sign-in.css", "/sign-in.js", "/favicon.svg", "/favicon-32.png", "/apple-touch-icon.png",
  "/fonts/arimo-latin-400-normal.woff2", "/fonts/arimo-latin-600-normal.woff2", "/fonts/mukta-latin-500-normal.woff2",
]);

const wantsHtml = (request) =>
  (request.method === "GET" || request.method === "HEAD") && (request.headers.get("accept") || "").includes("text/html");

// A missing or short secret is a configuration failure: nobody has a session and /auth/* is unavailable.
const configOk = (env) => typeof env.SESSION_SECRET === "string" && env.SESSION_SECRET.length >= 32;

async function currentSession(request, env) {
  const token = readCookie(request, COOKIE);
  return token && configOk(env) ? verifySession(env.SESSION_SECRET, token) : null;
}

async function route(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (!configOk(env)) await logEvent("config_error", "session_secret");

  if (path === "/auth" || path.startsWith("/auth/")) {
    if (!configOk(env)) return unavailable();
    if (path === "/auth/sign-out") {
      if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, { allow: "POST" });
      return auth.signOut(request);
    }
    if (path === "/auth/start" || path === "/auth/verify") {
      if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, { allow: "POST" });
      return path === "/auth/start" ? auth.start(request, env, ctx) : auth.verify(request, env);
    }
    return json({ error: "not_found" }, 404);
  }

  const session = await currentSession(request, env);

  if (path === "/sign-in") {
    if (session) return redirect("/");
    if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "method_not_allowed" }, 405, { allow: "GET" });
    return secure(await env.ASSETS.fetch(new Request(url.origin + "/sign-in", { method: "GET" })), { csp: true });
  }

  if (!session) {
    if (PUBLIC_FILES.has(path) && (request.method === "GET" || request.method === "HEAD")) {
      return secure(await env.ASSETS.fetch(request), { cache: "public, max-age=3600" });
    }
    if (wantsHtml(request)) return redirect("/sign-in?next=" + encodeURIComponent(path + url.search));
    return json({ error: "unauthorized" }, 401);
  }

  if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "method_not_allowed" }, 405, { allow: "GET" });
  if (PUBLIC_FILES.has(path)) return secure(await env.ASSETS.fetch(request), { cache: "public, max-age=3600" });

  // An invite that was removed ends the visit now, not when the session runs out.
  const access = await accessFor(env, session.sub);
  if (!access) return wantsHtml(request) ? redirect("/sign-in", 302, { "set-cookie": clearCookie() }) : json({ error: "unauthorized" }, 401);

  if (path === "/account") return accountPage(session.sub, await pagesFor(request, env, access));

  const name = siteInPath(path);
  if (name && (access.staff || access.sites.includes(name))) {
    const page = await sitePage(request, env, name);
    if (page) return secure(page, { cache: "private, no-store" });
  }
  if (access.staff) return secure(await env.ASSETS.fetch(request), { cache: "private, no-store" });

  // Everyone else sees their own site and nothing more. Any other address, real or not, gets the same answer,
  // so it never says which other sites exist.
  const home = access.sites[0];
  if (home && name !== home && wantsHtml(request)) return redirect("/" + home + url.search);
  return wantsHtml(request) ? nothingToOpen() : json({ error: "not_found" }, 404);
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await route(request, env, ctx);
    } catch (err) {
      console.log(JSON.stringify({ event: "worker.error", outcome: String(err && err.name ? err.name : "error") }));
      return json({ error: "server_error" }, 500);
    }
  },
};

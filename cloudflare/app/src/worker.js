// Kylo's sign-in gate in front of the demo. Every request passes through here (assets.run_worker_first).
import { json, redirect, secure } from "./http.js";
import * as auth from "./auth.js";
import { COOKIE, readCookie, verifySession } from "./session.js";

export { OtpGate } from "./otp.js";

// Files the sign-in page itself needs. Exact paths only; everything else needs a session.
const PUBLIC_FILES = new Set([
  "/sign-in.css", "/sign-in.js", "/favicon.svg", "/favicon-32.png", "/apple-touch-icon.png",
  "/fonts/arimo-latin-400-normal.woff2", "/fonts/arimo-latin-600-normal.woff2", "/fonts/arimo-latin-700-normal.woff2",
  "/fonts/mukta-latin-300-normal.woff2", "/fonts/mukta-latin-400-normal.woff2", "/fonts/mukta-latin-500-normal.woff2",
  "/fonts/mukta-latin-600-normal.woff2",
]);

const wantsHtml = (request) =>
  (request.method === "GET" || request.method === "HEAD") && (request.headers.get("accept") || "").includes("text/html");

async function currentSession(request, env) {
  const token = readCookie(request, COOKIE);
  return token && env.SESSION_SECRET ? verifySession(env.SESSION_SECRET, token) : null;
}

async function route(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/auth" || path.startsWith("/auth/")) {
    if (path === "/auth/sign-out" && (request.method === "POST" || request.method === "GET")) return auth.signOut(request);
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

  return secure(await env.ASSETS.fetch(request), { cache: "private, no-store" });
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

// Which site's page a signed-in person may open.
// A site is one folder: public/sites/<name>/index.html, served at /<name> (for example /zai-health).
// An invite's value in the INVITES list says what that address may open:
//   "1" or "*"                    the main page and every site, for a @kylohealth.ai address only. On any other
//                                 address it opens nothing, so a "1" given out of habit never shows a customer's page
//   "zai-health"                  that site only
//   "zai-health,another-site"     those sites only
// Adding a site is adding its folder and inviting its people. It needs no code change.

// Names the Worker or the sign-in page already use. A site may not take one (scripts/predeploy.mjs checks).
export const RESERVED = new Set(["auth", "sign-in", "account", "sites", "fonts", "index"]);

const STAFF = "@kylohealth.ai";

const NAME = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
export const siteName = (value) => (typeof value === "string" && NAME.test(value) && !RESERVED.has(value) ? value : null);

// Read on every request, so removing or changing an invite takes effect without waiting for the session to end.
export async function accessFor(env, email) {
  const value = await env.INVITES.get(email);
  if (value === null) return null;
  const v = value.trim();
  if (v === "1" || v === "*") return { staff: email.endsWith(STAFF), sites: [] };
  return { staff: false, sites: [...new Set(v.split(",").map((s) => siteName(s.trim())).filter(Boolean))] };
}

// "/zai-health" or "/zai-health/" -> "zai-health". Anything else, including encoded letters, is not a site address.
export function siteInPath(path) {
  const m = /^\/([^/]+)\/?$/.exec(path);
  return m ? siteName(m[1]) : null;
}

// The site's page. The file path is built from the checked name, never from the address the person typed.
export async function sitePage(request, env, name) {
  const url = new URL(`/sites/${name}/`, request.url);
  const res = await env.ASSETS.fetch(new Request(url, { method: request.method, headers: request.headers }));
  return res.status === 200 || res.status === 304 ? res : null;
}

// The pages a person may open, for the account page: [address, name to show]. Kylo staff get the main page and every site in
// this deploy (scripts/predeploy.mjs writes the list); anyone else gets only the sites their own invite names.
export async function pagesFor(request, env, access) {
  let names = access.sites;
  if (access.staff) {
    const list = await env.ASSETS.fetch(new Request(new URL("/site-list.json", request.url)));
    const found = list.ok ? await list.json().catch(() => []) : [];
    names = Array.isArray(found) ? found.map(siteName).filter(Boolean) : [];
  }
  const live = [];
  for (const n of names) if (await sitePage(request, env, n)) live.push(["/" + n, n.split("-").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ")]);
  return access.staff ? [["/", "Kylo demo"], ...live] : live;
}

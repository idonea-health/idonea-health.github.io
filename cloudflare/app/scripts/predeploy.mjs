// Refuses to deploy to production while public/index.html is still the placeholder, or while a site's folder is not right.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { siteName } from "../src/sites.js";
const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
if (html.includes("Kylo demo placeholder")) {
  console.error("STOP: public/index.html is still the placeholder. Copy the real demo build into public/ first (README.md, step 6).");
  process.exit(1);
}
console.log("public/index.html is not the placeholder. Continuing.");

const sites = new URL("../public/sites/", import.meta.url);
const names = existsSync(sites) ? readdirSync(sites).filter((n) => !n.startsWith(".")) : [];
for (const name of names) {
  const page = new URL(name + "/index.html", sites);
  if (siteName(name) && existsSync(page) && statSync(page).isFile() && statSync(page).size > 1000) continue;
  console.error(`STOP: public/sites/${name} needs a plain lowercase name and an index.html (README.md, "Add a site").`);
  process.exit(1);
}
// The account page reads this list to show Kylo staff every site.
writeFileSync(new URL("../public/site-list.json", import.meta.url), JSON.stringify(names));
console.log(names.length ? "Sites in this deploy: " + names.join(", ") : "WARNING: no site pages in public/sites. Sites that are live now will stop opening after this deploy.");

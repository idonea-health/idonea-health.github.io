// Refuses to deploy to production while public/index.html is still the placeholder.
import { readFileSync } from "node:fs";
const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
if (html.includes("Kylo demo placeholder")) {
  console.error("STOP: public/index.html is still the placeholder. Copy the real demo build into public/ first (README.md, step 6).");
  process.exit(1);
}
console.log("public/index.html is not the placeholder. Continuing.");

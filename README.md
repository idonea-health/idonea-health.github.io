# idonea-health.github.io

Kylo's public website, live at **https://kylohealth.ai** (the company is Kylo Health; the GitHub org and repo still carry the old name, Idonea). **Made-up patients only. No real patient data ever goes in this repo.**

| Path | What it is |
| - | - |
| `index.html` and its sister pages | The public site: home, how we do it, who we work with, data protection, company. Edit the HTML directly; styles are in `site.css`. After a wording change run `python3 scripts/build_webmcp_index.py`. |
| `js/` | `population-data.js` draws one made-up population (same seed, same people every time) that every figure uses, `population.js` is the interactive part of the home page, `site.js` is shared behaviour, `lenis.js` is a vendored scroll library (MIT). |
| `demo.html` | Book a demo: what the call covers, with the Calendly calendar embedded. |
| `signin.html` | Only a redirect to Kylo's own sign-in at https://app.kylohealth.ai/sign-in (role, work email, a 6-digit emailed code), kept so old links work. The site's Sign in buttons link there directly. |
| `demo/index.html` | Redirect to the sign-in page. The demo is served by the Cloudflare Worker `kylo-app` (static upload of the kylo-mvp build, plus a small script that turns `?role=` into the demo's role). Until the new sign-in goes live it sits behind Access policy "Kylo app invitees"; after go-live Kylo's own sign-in (`cloudflare/app/`) is the gate. |
| `cloudflare/app/` | Source of the `kylo-app` Worker's sign-in: role (a plain list, with an Other option and a type-in) + work email, a 6-digit emailed code, a signed session cookie, then the demo. Has its own tests and a step-by-step go-live runbook (`cloudflare/app/README.md`). Not published by the Pages workflow. |
| `jwks.json` | Kylo's public signing key, registered with ModMed for Bulk FHIR. Never edit by hand. |
| `privacy.html`, `terms.html`, `logo.png` | Linked from the ModMed app listing. |
| `fonts/` | Self-hosted fonts (SIL Open Font License). |

Every push to `main` publishes the site through `.github/workflows/pages.yml`, which first refuses to publish if
any sponsor or protocol name appears. Search engines are asked not to index it (`robots.txt` and a `noindex` tag).
Anyone with the link can open it.

## kylohealth.ai

The domain is on Cloudflare. A Cloudflare Worker (`cloudflare/worker.js`, Worker name `kylohealth-site`) serves
kylohealth.ai by passing requests through to this Pages site; www.kylohealth.ai redirects to kylohealth.ai. This repo
deliberately has **no** Pages custom domain: setting one would redirect https://idonea-health.github.io/jwks.json, the
address ModMed checks Kylo's sign-in against. Order for retiring the old address:

1. In ModMed's vendor dashboard, change the app's key set URL to `https://kylohealth.ai/jwks.json`.
2. Run `python3 -m idonea.connectors.diagnose gci` and check sign-in still works; then change `PUBLISHED_JWKS` in
   kylo-mvp to the new address.
3. Only then rename the GitHub org, and change `ORIGIN` in the Worker to the new github.io address.

# kylo-app: Kylo's own sign-in for the demo

This is the Cloudflare Worker that serves https://app.kylohealth.ai. It replaces the Cloudflare Access gate (the
Cloudflare-branded email page) with Kylo's own sign-in:

1. The person picks a role and types a work email on `/sign-in`. The roles, one per line, are: Principal investigator
   (`pi`), Sub-investigator (`sub_i`), Study coordinator (`coordinator`), Site director or manager (`site_manager`),
   Sponsor (`sponsor`), CRO (`cro`) and Other (`other`, with a required free-text "Your role", at most 60 characters).
   `/sign-in?role=<value>` preselects one; the old values `physician`, `coordinator` and `cro` still work (`physician`
   preselects `pi`).
2. If the email is on the invite list, Kylo emails a 6-digit code (valid 10 minutes). The page answers the same way
   whether or not the email is invited, so nobody can use it to find out who is invited.
3. The person types the code. The Worker sets a signed session cookie (12 hours) and opens the demo at `/?role=<role>`. The demo only understands `physician`, `coordinator` and `cro`, so the Worker maps:
   `pi`, `sub_i` to `physician`; `coordinator`, `site_manager`, `other` to `coordinator`; `sponsor`, `cro` to `cro`.

Everything in the demo is made-up data. No real people's emails belong in this repo: the invite list lives in
Cloudflare (KV), not in git.

Sign-out is a POST (`/auth/sign-out`, same-origin only). A GET answers 405 and nothing on the sign-in page links to it. When
the demo later wants a "Sign out" button, it needs only a small form: `<form method="post" action="/auth/sign-out"><button>Sign out</button></form>`
(a form post carries the Origin header the Worker checks).

| Path | What it is |
| - | - |
| `wrangler.jsonc` | The Worker's settings: static files, the per-email Durable Object `OTP`, the KV invite list `INVITES`, the per-IP limiter, the Email Sending binding `EMAIL`, `MAIL_FROM`, `SESSION_HOURS`. No secrets. |
| `src/worker.js` | The gate: no session means redirect (browsers) or 401 (everything else). |
| `src/auth.js` | `/auth/start`, `/auth/verify`, `/auth/sign-out`. |
| `src/otp.js` | The Durable Object: up to 3 live code hashes, 5 tries per batch of codes, 10 failed tries per address per 24 hours, send limits (3 per 15 minutes, 30 seconds apart). One extra instance with a fixed name is the global circuit breaker (see Design notes). |
| `src/session.js`, `src/crypto.js`, `src/http.js` | Signed cookie, HMAC helpers, security headers, request checks, log lines. |
| `src/mail.js` | `sendCode(env, to, code)`: the only place that talks to the mail provider. |
| `public/` | Static files: the sign-in page (`sign-in.html`, `.css`, `.js`, self-hosted fonts (Arimo 400/600, Mukta 500), favicons) and a **placeholder** `index.html`. |
| `test/` | Vitest tests in the Workers runtime (`*.test.js`) and a Playwright browser run (`browser/run_browser.py`). |
| `src/sites.js` | Which site's page a signed-in person may open, from the value of their invite. |
| `scripts/predeploy.mjs` | Stops a production deploy while `public/index.html` is still the placeholder or a site's folder is not right, and lists the sites being published. |

The demo build (`index.html` from the kylo-mvp repo) is **not** in git. `.gitignore` keeps everything else in
`public/` out of commits. It is copied into `public/` at deploy time (step 6).

## Run it on your computer

Needs Node 20 or newer.

```
cd cloudflare/app
npm ci
cp .dev.vars.example .dev.vars        # a throwaway local secret
npx wrangler kv key put --binding INVITES --local "me@example.org" 1   # invite one address locally (exact address, lowercase)
npm run dev                           # http://localhost:8787
```

`npm run dev` sets `DEV_MAIL=log`: the code is printed in the terminal (a line starting `DEV_MAIL`) instead of being
emailed. `DEV_MAIL` must never be set in `wrangler.jsonc` or on the live Worker; with it unset the code can only
leave through the Email Sending binding.

## Test it

```
npm test                              # 74 tests in the Workers runtime: gate, roles, codes, limits, cookie, headers, logs
```

The browser run (screens, keyboard, 390 px width, console and CSP checks) needs the dev server running with its output
saved, plus Playwright for Python:

```
npm run dev > /tmp/wrangler.log 2>&1 &
python3 -I test/browser/run_browser.py   # about 4 minutes; screenshots go to /tmp/signin-shots/
```

## Go-live runbook (for a non-coder)

Marks: **[FOUNDER]** needs his own hands or his approval (money, secrets, DNS, removing Access). Everything else can be
done by Claude or a developer on his computer once he has said go.

Plan in one line: test the new sign-in on a separate test address first, while the live site and Access stay
untouched; then switch the live address over and remove Access; keep the way back ready.

**1. [FOUNDER] Check the plan.** Cloudflare dashboard > Workers & Pages > Plans. The account should be on Workers Paid
(Durable Objects and Email Sending need it for real use). Paying is his decision.

**2. Log in with the command-line tool.** In a terminal: `cd cloudflare/app && npm ci && npx wrangler login`. A browser
window opens; **[FOUNDER]** approves it with the Cloudflare account that owns kylohealth.ai.

**3. Create the invite list.**
```
npx wrangler kv namespace create INVITES
```
It prints an `id`. Put it in `wrangler.jsonc` in place of `REPLACE_WITH_KV_NAMESPACE_ID_BEFORE_DEPLOY` (commit that
one line). Add each invited person, lowercase, one command each (use `--remote` so it goes to the live list):
```
npx wrangler kv key put --binding INVITES --remote "name@kylohealth.ai" 1            # Kylo staff
npx wrangler kv key put --binding INVITES --remote "name@practice.org" "<site name>"  # a customer (see "Add a site")
```
Invite **individual addresses only**. There is no "whole organisation" key (a key like `@practice.org` invites nobody). Why:
with a whole-domain invite, anyone on the internet could type made-up addresses at that domain, and each made-up address
would get its own set of code guesses. With one key per person, the guesses are limited to the few people actually invited.
Remove someone: `npx wrangler kv key delete --binding INVITES --remote "name@practice.org"`.
**[FOUNDER]** decides who is invited. The real addresses go only into this command, never into git.

### Add a site

Every customer has their own page behind the same sign-in, at `https://app.kylohealth.ai/<name>` (for example `/zai-health`).
The value of an invite says what that person may open: `1` on a `@kylohealth.ai` address
is Kylo staff (the main page and every site) and on any other address opens nothing, a site's name is that
site only, and names with commas are those sites only.
1. Build the site's page: in `kylo-mvp`, `ui/coordinator-demo/brands/<name>/` holds its logo, wording and numbers, and
   `BRAND=<name> node build.mjs` makes `dist/<name>/index.html`.
2. Copy it to `public/sites/<name>/index.html` next to every other site's folder. A deploy replaces everything that is live, so
   a folder left out stops opening. `npm run deploy` prints the sites it is about to publish.
3. `npm run deploy`, then invite the customer's people, one command each:
```
npx wrangler kv key put --binding INVITES --remote "name@practice.org" "<name>"
```
Someone with one site who types another address is sent back to their own, and is never told which other sites exist.

`/account` shows who is signed in, the pages that person may open, and Sign out. The person's name at the top of each demo opens it.

**4. [FOUNDER] Set up the sending domain (Cloudflare Email Sending).** Cloudflare dashboard > Compute > Email Service >
Email Sending > Onboard Domain > choose `kylohealth.ai`. Cloudflare adds DNS records (this is the DNS step):
a bounce MX, an SPF TXT and a DKIM TXT, all on the `cf-bounce` subdomain, and a DMARC TXT on `_dmarc` **only if none
exists**. Read the list it shows before pressing Done. Wait 5 to 15 minutes (up to 24 hours); then Email Sending >
Settings > DNS records should show all records as present. Source: Cloudflare Email Service docs, "Send emails".

Do this check **before** pressing Done, so the existing Google Workspace mail is not disturbed:
- The sending records are on `cf-bounce.kylohealth.ai`, so the main domain's MX and SPF records (Google's) are not
  changed. After onboarding, open the DNS page and confirm the original MX records for `kylohealth.ai` still point to
  Google and the SPF record on `kylohealth.ai` still contains `include:_spf.google.com`.
- The risk is the DMARC record. If `_dmarc.kylohealth.ai` does not exist yet, Cloudflare creates it as `p=reject`. That
  tells other mail servers to reject mail that fails checks, including Google Workspace mail if Workspace DKIM is not
  turned on. Look at `_dmarc.kylohealth.ai` in Cloudflare DNS first. If it is missing, either confirm in the Google Admin
  console (Apps > Google Workspace > Gmail > Authenticate email) that DKIM is on for kylohealth.ai, or first add a
  `_dmarc` TXT record `v=DMARC1; p=none;` yourself so Cloudflare does not add `p=reject`.
- Afterwards send a test mail from a Gmail/Workspace account to an outside address and confirm it still arrives.

**5. [FOUNDER] Set the signing secret.** It signs sessions and hashes codes. Never commit it or paste it in chat.
```
openssl rand -base64 48 | npx wrangler secret put SESSION_SECRET
```
(The test Worker in step 7 gets its own secret: after its first deploy, run this again with `--name kylo-app-test` added and a fresh `openssl` value; do not reuse the live one.)
It must be at least 32 characters. If it is missing or shorter, the Worker refuses to work on purpose: the sign-in page says
"Sign-in is unavailable right now", the demo stays locked, and the log shows `config_error`. Changing this secret later
signs everyone out and voids pending codes; that is also the emergency way to sign everyone out.

**6. Put the real demo build in place.** Copy the built demo (`index.html` and anything else it needs, including the small script
that turns `?role=` into the demo's role, exactly as the live `kylo-app` has today) into `cloudflare/app/public/`,
replacing the placeholder `index.html`. Do **not** commit it (`.gitignore` already skips it; `git status` must show
nothing new under `public/`).

**7. Test on a separate address while Access stays on the live one.**
```
npm run deploy:test
```
This publishes a second Worker, `kylo-app-test`, and prints its test address (`https://kylo-app-test.<account>.workers.dev`).
The live `app.kylohealth.ai` is not touched. If the address does not respond, enable it under Workers & Pages >
kylo-app-test > Settings > Domains & Routes (workers.dev). Then, with **one invited address** (a mailbox he controls):
open the test address, choose a role, enter the email, wait for the code email (check spam), type it, confirm the demo opens
at the right role. Also try: a wrong code (message), five wrong codes (locked), "Use a different email", an address
that is not invited (same screen, no email arrives, the code is refused). Open the test address in a private window
and check `/index.html` redirects to the sign-in page. Delete the test Worker afterwards: `npx wrangler delete --name kylo-app-test`.

**7b. Check the other addresses.** Access covers only `app.kylohealth.ai`. Before switching, open
`https://kylo-app.<account>.workers.dev` (and any preview address shown under Workers & Pages > kylo-app > Deployments) in a
private window. If the current live Worker is the plain static demo, these addresses may show the demo with no sign-in at all:
that is how it is today, and worth knowing. Once this Worker is deployed they are gated too, because the gate runs inside
the Worker on every address, not in Access. Check again after step 8.

**8. [FOUNDER] Switch the live address over.** Pick a quiet moment. Write down (or screenshot) the Access application
"Kylo app invitees" first: its policy and who is in it. The live `kylo-app` Worker already owns app.kylohealth.ai.
```
npm run deploy
```
This refuses to run if `public/` still has the placeholder. It replaces the live `kylo-app` with this version. Until
the Access policy is changed (step 9), visitors see Access first and then Kylo's sign-in, so do step 9 straight away.

**9. [FOUNDER] Stand Access down, but keep it.** Do **not** delete the Access application. Keep it and change what it does, so going
back is one switch.
1. Cloudflare dashboard > Zero Trust > Access controls > Policies > Add a policy. Name it `Kylo open (Bypass)`. Action: **Bypass**.
   Rule: Include > **Everyone**. Save. (Cloudflare's "Policy management" page lists these steps.)
2. Open Access controls > Applications > the application for `app.kylohealth.ai` and, in its list of policies, take off the
   invite-only policy "Kylo invitees" and add `Kylo open (Bypass)`. Save. (Cloudflare's docs describe the policy screen above but do
   not spell out the application screen's labels; look for the application's Policies list. Do not delete the invite-only
   policy: it stays saved for rollback.)
3. Open https://app.kylohealth.ai in a private window: you must land on Kylo's own page (not a Cloudflare page), sign in with the
   invited address, and reach the demo. Old links such as `/?role=physician` must also end up on the Kylo sign-in.
4. Done Dec 9, 2026: the website's Sign in buttons link straight to `https://app.kylohealth.ai/sign-in`, and the old
   `signin.html` role page is only a redirect there.
5. Preview links: old versions of `kylo-app` are the plain demo with no sign-in, and their per-version preview addresses
   (`<version>-kylo-app.<account>.workers.dev`) would show it to anyone. `preview_urls` is `false` in `wrangler.jsonc`; keep it so,
   and after any deploy check kylo-app > Settings > Domains & Routes shows Preview URLs off.

Cloudflare's docs say Bypass turns off Access's checks and logging for matching traffic and that Cloudflare does not recommend it
as permanent access for internal apps. That is fine here: the Worker is the gate now, and this is a stand-down state, not the end state.
When the new sign-in has been stable for a while, the application can be deleted (separately, on purpose).

**10. After go-live.** Watch Workers & Pages > kylo-app > Logs for a day: each line is one event (`auth.start`,
`auth.verify`, `mail.send`) with a short code for the email, never the email or the code. A run of `mail.send` lines with
`outcome` starting `error:` means mail is not leaving (look at Email Sending in the dashboard). Two other lines to know:
`config_error` means the signing secret is missing or too short (step 5); `verify_circuit_open` means more than 100 wrong
codes were entered across all addresses within an hour, and sign-in answers "busy" until that hour clears (someone may be guessing).
The short code in each line is a keyed one (it cannot be matched to an email without the secret).

### Roll back

Do these in this order.

1. **FIRST put Access back [FOUNDER].** Zero Trust > Access controls > Applications > the application for `app.kylohealth.ai`:
   take off `Kylo open (Bypass)` and put the invite-only policy back (it was kept, step 9). Then open https://app.kylohealth.ai in
   a private window: Cloudflare's own email page must appear. From this moment the demo is protected again, whatever the Worker does.
2. **THEN deal with the Worker.** `npx wrangler rollback` **cannot go back to the version before the sign-in Worker**: Cloudflare
   blocks a rollback when a Durable Object class was added or changed between the two versions, and the first deploy of this Worker adds
   one (`OtpGate`; Cloudflare's rollback page, "Bindings and resource limits"). So the way back to the plain demo is: Access back on
   (step 1), then, if you want the plain demo served, redeploy the old static demo from its own project over `kylo-app`.
   `wrangler rollback` still works between two sign-in versions (for example after a bad later release), as long as no Durable Object
   change lies between them.
3. **If Access was deleted instead of kept** (not the plan): Add an application > Self-hosted > `app.kylohealth.ai`, with the policy
   "Kylo invitees" (one-time PIN, the same list of emails you wrote down in step 8).

Other emergencies:
- **Sign everyone out now:** run step 5 again with a new secret.
- **Cut one person off:** `npx wrangler kv key delete --binding INVITES --remote "name@practice.org"`. They cannot sign in again
  (a code already sent stops working too), and an open session stops at the next page they load (allow a minute for the list to update).

## Known limits

- Someone who knows an invited address can make that person's sign-in fail for a while: wrong guesses lock that address, and send caps stop new
  codes. They do not get in, but the person is locked out until the limits clear.
- Sessions last 12 hours. Removing the invite ends one early; rotating the secret signs everyone out.
- The role is chosen by the person; it is a view of the demo, not a permission. Anyone invited can pick any role.
- Codes: 5 tries per code, 10 failed tries per address per day, 3 codes per 15 minutes (30 seconds apart). More than 100 wrong
  codes across all addresses in an hour makes sign-in answer "busy" for everyone until the hour clears.

## Design notes and limits (read before changing anything)

- Codes are 6 digits from `crypto.getRandomValues` (no modulo bias), stored only as an HMAC-SHA-256 keyed with
  `SESSION_SECRET` and bound to the email. Single use, 10 minutes. Up to 3 unexpired codes stay valid at once (a resend does not kill the one already in the inbox); a
  correct one deletes them all. 5 tries per batch of codes (reset when a new code is sent), and at most 10 failed tries per address
  per rolling 24 hours however many codes are sent; past that, verify answers `locked` without comparing and start answers 200 but sends nothing.
- An uninvited address gets a code record with no code that can match, so tries, lock, expiry and send limits answer exactly as for an
  invited one. Invites are exact addresses (one KV read); verify re-checks the list before issuing a session.
- Circuit breaker: one Durable Object instance with the fixed name `global|verify` (same class, so no extra migration) counts failed verifies across
  all addresses. Over 100 in a rolling hour: every verify answers 429 `busy` until it clears, with one `verify_circuit_open` log line.
- The Durable Object is named by a keyed hash of the email, so storage never holds an address.
- The cookie is `__Host-kylo_session`: signed payload `{sub, role, roleText?, iat, exp}` (`roleText` only for Other: untrusted text, control characters stripped, whitespace collapsed, 60 characters at most, never logged), `Secure; HttpOnly; SameSite=Lax; Path=/`.
  It is stateless, so a single session cannot be revoked before it expires (except by rotating the secret).
- The role is whatever the person chose at sign-in; it is a demo view, not a permission. Anyone invited can pick any role.
- Per-IP limit (IPv6 addresses count by their /64 prefix, IPv4 by full address): 20 `/auth/start` and 20 `/auth/verify` calls a minute per Cloudflare location (Cloudflare's Rate Limiting
  binding is per location and approximate). The per-email limits in the Durable Object are exact.
- Email goes through `sendCode` in `src/mail.js`. To change provider, change only that function.
- The sign-in page uses a strict Content-Security-Policy (no inline script or style, self-hosted fonts from
  `public/fonts`, SIL Open Font License files beside them). Keep it that way: do not add inline code or remote hosts.
- The demo itself is served with `Cache-Control: private, no-store` and no CSP of its own; add one in `src/http.js` only
  after testing it against the real demo build.

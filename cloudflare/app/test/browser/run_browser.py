# Browser run against `npm run dev` (DEV_MAIL=log, output saved to WRANGLER_LOG). Not part of `npm test`.
#   cp .dev.vars.example .dev.vars        (invites are exact addresses only; this runner seeds the ones it uses itself)
#   npm run dev > /tmp/wrangler.log 2>&1 &     then:   python3 -I test/browser/run_browser.py
# Needs Playwright for Python and a Chromium (CHROME=path). Takes about 4 minutes (waits out the real 30 s resend gap
# and the per-IP limiter). Screenshots go to SHOTS (default /tmp/signin-shots/).
import re, sys, time, itertools, json, subprocess, tempfile
from playwright.sync_api import sync_playwright
import os
B = os.environ.get("BASE", "http://localhost:8787")
S = os.environ.get("SHOTS", "/tmp/signin-shots/")
LOG = os.environ.get("WRANGLER_LOG", "/tmp/wrangler.log")
EXE = os.environ.get("CHROME", "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome")
results, errors, csp = [], [], []
n = itertools.count(1)
def check(name, cond, info=""):
    results.append((name, bool(cond))); print(("PASS" if cond else "FAIL"), name, info, flush=True)
RUN = int(time.time())
def email(): return f"user{RUN}{next(n)}@example.org"
# Invites are exact addresses, so invite the 80 addresses this run will use (local KV, same store `npm run dev` reads).
with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
    json.dump([{"key": f"user{RUN}{i}@example.org", "value": "1"} for i in range(1, 81)], f)
subprocess.run(["npx", "wrangler", "kv", "bulk", "put", f.name, "--binding", "INVITES", "--local"], check=True, cwd=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."), capture_output=True)
def latest_code(addr, timeout=8):
    end = time.time() + timeout
    while time.time() < end:
        txt = open(LOG, errors="ignore").read()
        found = re.findall(r'DEV_MAIL \{"to":"%s","code":"(\d{6})"\}' % re.escape(addr), txt)
        if found: return found[-1]
        time.sleep(0.2)
    raise RuntimeError("no code for " + addr)
def code_count(addr): return len(re.findall(re.escape('"to":"%s"' % addr), open(LOG, errors="ignore").read()))
def type_code(page, s):
    for ch in s: page.keyboard.type(ch)
def shot(pg, name):  # only after transitions and animations have finished, from the top of the page
    pg.evaluate("Promise.all(document.getAnimations().filter(a => a.effect.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})))"); pg.evaluate("window.scrollTo(0, 0)")
    pg.wait_for_timeout(120); pg.screenshot(path=S + name, full_page=True)
def frame(pg): return pg.evaluate("(()=>{const r=e=>{const b=document.querySelector(e).getBoundingClientRect();return [b.left,b.top+scrollY,b.width,b.height].map(Math.round)};return {frame:r('.form-panel')}})()")
def back_link(pg): return pg.evaluate("(()=>{const l=[...document.querySelectorAll('.brand-bar a')];const b=document.querySelector('.back-link');return {n:document.querySelectorAll('a.back-link').length,href:b&&b.getAttribute('href'),text:b&&b.textContent.trim(),target:b&&b.getAttribute('target'),inHeader:!!(b&&b.closest('.brand-bar')),brandHref:document.querySelector('.brand').getAttribute('href'),brandTarget:document.querySelector('.brand').getAttribute('target'),visible:!!(b&&b.offsetParent&&b.getBoundingClientRect().height>0)}})()")
def check_back(pg, tag, state):
    b = back_link(pg)
    check(f"[{tag}] Back to home link in the {state} state", b == {"n": 1, "href": "https://kylohealth.ai/", "text": "Back to home", "target": None, "inHeader": True, "brandHref": "https://kylohealth.ai/", "brandTarget": None, "visible": True}, str(b))
def gone(pg): return pg.evaluate("!document.querySelector('.statement-pane, .brand-line, aside') && !document.body.innerText.includes('Clinical trial infrastructure')")
def no_hscroll(page): return page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")

with sync_playwright() as p:
    br = p.chromium.launch(executable_path=EXE, args=["--no-sandbox"])
    def newpage(w, h):
        ctx = br.new_context(viewport={"width": w, "height": h})
        pg = ctx.new_page()
        pg.add_init_script("window.__csp=[];document.addEventListener('securitypolicyviolation',e=>window.__csp.push(e.violatedDirective+' '+e.blockedURI));")
        pg.on("console", lambda m: errors.append((w, m.text, m.location.get('url',''))) if m.type == "error" and not re.match(r"Failed to load resource: the server responded with a status of (401|423|429) ", m.text) and not re.match(r"Failed to load resource: the server responded with a status of 503 ", m.text) and not (m.text == "Failed to load resource: net::ERR_FAILED" and m.location.get("url","").endswith("/auth/start")) else None)  # Chrome logs expected; the aborted /auth/start is the deliberate network-failure test; Chrome logs expected 4xx answers from /auth/*; they are the designed wrong-code, locked and rate-limit replies
        pg.on("pageerror", lambda e: errors.append((w, "pageerror", str(e))))
        return ctx, pg
    def csp_hits(pg):
        try: return pg.evaluate("window.__csp")
        except Exception: return []
    def to_code(pg, addr, role="coordinator"):
        pg.locator(f"label.role-bullet:has(input[value={role}])").click()
        pg.fill("#workEmail", addr); pg.click("#signInBtn")
        pg.wait_for_selector("#state-code:not([hidden])"); pg.wait_for_timeout(250)

    # --- gate redirect + role preselected from next
    ctx, pg = newpage(1440, 900)
    pg.goto(B + "/?role=cro")
    check("no session: redirected to sign-in with next", pg.url.startswith(B + "/sign-in?next="), pg.url)
    check("role preselected from next", pg.locator("input[value=cro]").is_checked())
    ctx.close()

    # --- ?role= preselect: new values, and the old ones still work
    for q, want in [("pi", "pi"), ("sub_i", "sub_i"), ("coordinator", "coordinator"), ("site_manager", "site_manager"), ("sponsor", "sponsor"),
                    ("cro", "cro"), ("other", "other"), ("physician", "pi"), ("hacker", None)]:
        ctx, pg = newpage(1440, 900); pg.goto(B + "/sign-in?role=" + q)
        got = pg.evaluate("document.querySelector('input[name=role]:checked')?.value ?? null")
        check(f"?role={q} preselects {want}", got == want and pg.locator("#otherRoleWrap").is_visible() == (want == "other"), str(got)); ctx.close()
    ctx, pg = newpage(1440, 900); pg.goto(B + "/sign-in")
    vals = pg.evaluate("[...document.querySelectorAll('input[name=role]')].map(i=>i.value)")
    check("seven roles in order, none chosen, Other field hidden", vals == ["pi", "sub_i", "coordinator", "site_manager", "sponsor", "cro", "other"] and pg.evaluate("!document.querySelector('input[name=role]:checked')") and not pg.locator("#otherRoleWrap").is_visible(), str(vals)); ctx.close()

    # --- screenshots + states, desktop and mobile
    for (w, h, tag) in [(1440, 900, "desktop"), (390, 844, "mobile")]:
        ctx, pg = newpage(w, h)
        pg.goto(B + "/sign-in?role=physician"); pg.wait_for_timeout(300)
        check(f"[{tag}] role preset from ?role=", pg.locator("input[value=pi]").is_checked())
        check(f"[{tag}] preset role has no Other field showing", not pg.locator("#otherRoleWrap").is_visible())
        f_plain = frame(pg)
        check(f"[{tag}] statement pane is gone", gone(pg))
        check_back(pg, tag, "sign-in")
        g = pg.evaluate("(()=>{const f=document.querySelector('.form-panel').getBoundingClientRect(),h=document.querySelector('.brand-bar').getBoundingClientRect(),l=document.querySelector('.back-link').getBoundingClientRect(),b=document.querySelector('.brand').getBoundingClientRect(),w=document.querySelector('.brand-wordmark').getBoundingClientRect();return {fl:f.left,fr:innerWidth-f.right,hl:h.left,hr:innerWidth-h.right,lr:h.right-l.right,lh:l.height,lc:l.top+l.height/2,bc:b.top+b.height/2,wc:w.top+w.height/2,top:f.top-h.bottom}})()")
        if tag == "desktop": check("desktop: surface centred in the page", abs(g['fl'] - g['fr']) <= 1 and g['fl'] > g['hl'], str(g))
        else: check("mobile: surface full width, directly under the header", abs(g['fl'] - g['hl']) <= 1 and abs(g['fr'] - g['hr']) <= 1 and g['top'] < 30, str(g))
        check(f"[{tag}] Back to home right-aligned in the header, centred on the logo line", abs(g['lr']) <= 1 and abs(g['lc'] - g['bc']) <= 2, str(g))
        if tag == "mobile": check("mobile: Back to home tap target is 44px tall", g['lh'] >= 44, str(g['lh']))
        shot(pg, f"1-signin-{tag}.png"); check(f"[{tag}] sign-in no sideways scroll", no_hscroll(pg))
        pg.locator("label.role-bullet:has(input[value=other])").click(); pg.wait_for_timeout(150)
        shot(pg, f"1a-other-{tag}.png"); check_back(pg, tag, "Other chosen")
        if tag == "desktop": check("surface keeps its size with Other chosen", frame(pg) == f_plain, f"{f_plain} {frame(pg)}")
        pg.click("#signInBtn"); pg.wait_for_timeout(150)
        check(f"[{tag}] Other without text asks for the role", pg.inner_text("#otherError") == "Tell us your role." and pg.evaluate("document.activeElement.id") == "otherRoleInput", pg.inner_text("#otherError"))
        pg.fill("#workEmail", "x"); pg.click("#signInBtn"); pg.wait_for_timeout(200)
        shot(pg, f"1b-validation-{tag}.png"); check_back(pg, tag, "validation errors")
        pg.locator("label.role-bullet:has(input[value=pi])").click(); pg.wait_for_timeout(350)
        check(f"[{tag}] choosing another role hides Other and its error", not pg.locator("#otherRoleWrap").is_visible() and pg.inner_text("#otherError") == "")
        addr = email(); pg.fill("#workEmail", addr); pg.click("#signInBtn")
        pg.wait_for_selector("#state-code:not([hidden])"); pg.wait_for_timeout(300)
        shot(pg, f"2-code-{tag}.png"); check(f"[{tag}] code state no sideways scroll", no_hscroll(pg))
        f_code = frame(pg)
        check_back(pg, tag, "code")
        if tag == "desktop": check("surface keeps its size from sign-in to code state", f_code["frame"] == f_plain["frame"], f"{f_plain['frame']} {f_code['frame']}")
        txt = pg.inner_text("#state-code")
        check(f"[{tag}] code copy", f"If {addr} is on the invite list, we sent it a 6-digit code. It expires in 10 minutes." in txt and "No code after a minute? Access is by invitation." in txt and "Book a demo" in txt)
        check(f"[{tag}] countdown shown", re.search(r"Send a new code in 0:\d\d", pg.inner_text("#resendCodeBtn")) is not None, pg.inner_text("#resendCodeBtn"))
        type_code(pg, "12"); shot(pg, f"2a-partial-{tag}.png")
        for i in (1, 2): pg.locator(f"#otp-{i}").fill("")
        pg.locator("#otp-1").focus()
        real = latest_code(addr); wrong = "000000" if real != "000000" else "111111"
        type_code(pg, wrong); pg.wait_for_selector("#otpError:not(:empty)"); pg.wait_for_timeout(500)
        check(f"[{tag}] wrong code message", "didn’t match" in pg.inner_text("#otpError"), pg.inner_text("#otpError"))
        shot(pg, f"2b-wrong-{tag}.png")
        for _ in range(4):
            pg.locator("#otp-1").focus(); type_code(pg, wrong); pg.wait_for_timeout(500)
        check(f"[{tag}] locked after 5", "Too many tries" in pg.inner_text("#otpError") and pg.locator("#otp-1").is_disabled(), pg.inner_text("#otpError"))
        shot(pg, f"2c-locked-{tag}.png"); check_back(pg, tag, "locked")
        # locked: the right code is refused too, so a new code is needed (server check)
        r = pg.evaluate("""async (a)=>{const r=await fetch('/auth/verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:a,code:'%s'})});return [r.status,(await r.json()).error]}""" % real, addr)
        check(f"[{tag}] right code still refused after lockout", r == [423, "locked"], str(r))
        pg.click("#differentEmailBtn"); pg.wait_for_timeout(200)
        check(f"[{tag}] use a different email returns to the form", pg.locator("#state-signin").is_visible() and pg.evaluate("document.activeElement.id") == "workEmail")
        shot(pg, f"3-different-email-{tag}.png")
        # resend too soon (same email within 30s) -> 429 text on the form
        pg.fill("#workEmail", addr); pg.click("#signInBtn"); pg.wait_for_timeout(600)
        check(f"[{tag}] 429 shows the wait", re.search(r"Try again in \d+ seconds", pg.inner_text("#emailError")) is not None, pg.inner_text("#emailError"))
        shot(pg, f"3b-rate-limited-{tag}.png")
        # uninvited domain looks identical
        pg.fill("#workEmail", f"nobody{int(time.time())}@notinvited.test"); pg.click("#signInBtn")
        pg.wait_for_selector("#state-code:not([hidden])")
        check(f"[{tag}] uninvited email gets the same code screen", "is on the invite list, we sent it" in pg.inner_text("#state-code"))
        type_code(pg, "123456"); pg.wait_for_selector("#otpError:not(:empty)")
        check(f"[{tag}] uninvited code is refused exactly like an invited one (wrong code)", "That code didn’t match. Check the email and try again." in pg.inner_text("#otpError"), pg.inner_text("#otpError"))
        shot(pg, f"2d-expired-{tag}.png")
        # network failure
        pg.click("#differentEmailBtn"); pg.route("**/auth/start", lambda r: r.abort())
        pg.fill("#workEmail", email()); pg.click("#signInBtn"); pg.wait_for_timeout(500)
        check(f"[{tag}] network failure message", "Something went wrong. Try again." in pg.inner_text("#emailError"), pg.inner_text("#emailError"))
        shot(pg, f"3c-network-error-{tag}.png"); check_back(pg, tag, "network error")
        pg.unroute("**/auth/start")
        # unavailable (config failure): 503 on start, shown inline on the form
        pg.route("**/auth/start", lambda r: r.fulfill(status=503, content_type="application/json", body='{"error":"unavailable"}'))
        pg.fill("#workEmail", email()); pg.click("#signInBtn"); pg.wait_for_timeout(500)
        check(f"[{tag}] unavailable message", "Sign-in is unavailable right now. Try again later." in pg.inner_text("#emailError"), pg.inner_text("#emailError"))
        shot(pg, f"3e-unavailable-{tag}.png"); check(f"[{tag}] unavailable no sideways scroll", no_hscroll(pg))
        pg.unroute("**/auth/start")
        # busy (global circuit open): 429 busy on verify, shown inline under the code boxes
        pg.fill("#workEmail", email()); pg.click("#signInBtn"); pg.wait_for_selector("#state-code:not([hidden])"); pg.wait_for_timeout(250)
        pg.route("**/auth/verify", lambda r: r.fulfill(status=429, content_type="application/json", headers={"retry-after": "1800"}, body='{"error":"busy","retry_after":1800}'))
        pg.locator("#otp-1").focus(); type_code(pg, "123456"); pg.wait_for_selector("#otpError:not(:empty)"); pg.wait_for_timeout(500)
        check(f"[{tag}] busy message", "Too many tries right now. Try again in a few minutes." in pg.inner_text("#otpError"), pg.inner_text("#otpError"))
        shot(pg, f"3d-busy-{tag}.png"); check(f"[{tag}] busy no sideways scroll", no_hscroll(pg))
        pg.unroute("**/auth/verify"); pg.click("#differentEmailBtn")
        # the hand-off state, held on screen by answering /auth/verify with a link that stays on the page
        pg.fill("#workEmail", ""); pg.fill("#workEmail", email()); pg.click("#signInBtn"); pg.wait_for_selector("#state-code:not([hidden])")
        pg.route("**/auth/verify", lambda r: r.fulfill(status=200, content_type="application/json", body='{"ok":true,"next":"#held"}'))
        pg.locator("#otp-1").focus(); type_code(pg, "123456"); pg.wait_for_selector("#state-done:not([hidden])"); pg.wait_for_timeout(400)
        f_done = frame(pg); shot(pg, f"4a-youre-in-{tag}.png"); check_back(pg, tag, "You're in")
        check(f"[{tag}] hand-off text", " ".join(pg.inner_text("#state-done").split()) == "You're in Opening your workspace…", pg.inner_text("#state-done"))
        if tag == "desktop": check("surface keeps its size on the hand-off state", f_done["frame"] == f_plain["frame"], f"{f_plain['frame']} {f_done['frame']}")
        pg.unroute("**/auth/verify"); pg.goto(B + "/sign-in?role=physician"); pg.wait_for_timeout(200)
        # happy path (mouse)
        pg.fill("#workEmail", ""); addr2 = email(); pg.fill("#workEmail", addr2); pg.click("#signInBtn")
        pg.wait_for_selector("#state-code:not([hidden])"); pg.locator("#otp-1").focus()
        type_code(pg, latest_code(addr2)); pg.wait_for_url(B + "/?role=physician", timeout=8000)
        check(f"[{tag}] signed in lands on /?role=physician (role pi)", pg.url == B + "/?role=physician" and "demo placeholder" in pg.inner_text("body"), pg.url)
        shot(pg, f"4-signed-in-{tag}.png")
        ck = [c for c in ctx.cookies() if c["name"] == "__Host-kylo_session"]
        check(f"[{tag}] session cookie flags", ck and ck[0]["httpOnly"] and ck[0]["secure"] and ck[0]["sameSite"] == "Lax" and ck[0]["path"] == "/" and ck[0]["domain"] == "localhost", str(ck))
        pg.goto(B + "/sign-in"); check(f"[{tag}] signed-in /sign-in goes to /", pg.url == B + "/")
        r = pg.evaluate("async()=>{const r=await fetch('/auth/sign-out',{method:'POST'});return [r.status,r.url]}")
        check(f"[{tag}] sign-out (POST) lands on /sign-in", r[0] == 200 and r[1].startswith(B + "/sign-in"), str(r))
        g = ctx.request.get(B + "/auth/sign-out", max_redirects=0); check(f"[{tag}] GET sign-out is refused (405)", g.status == 405, str(g.status))
        pg.goto(B + "/"); check(f"[{tag}] after sign-out the demo is gated", "/sign-in" in pg.url)
        check(f"[{tag}] no CSP violations", csp_hits(pg) == [], str(csp_hits(pg)))
        ctx.close()

    time.sleep(62)  # the per-IP limiter (20 verifies a minute) is real in wrangler dev
    # --- every role lands behind the gate with its role
    DEMO = {"pi": "physician", "sub_i": "physician", "coordinator": "coordinator", "site_manager": "coordinator", "sponsor": "cro", "cro": "cro", "other": "coordinator"}
    for i, role in enumerate(DEMO):
        if i == 4: time.sleep(62)  # keep under the per-IP verify limit
        ctx, pg = newpage(1440, 900)
        pg.goto(B + f"/sign-in?role={role}"); addr = email()
        if role == "other": pg.fill("#otherRoleInput", "  Regulatory   specialist  ")
        pg.fill("#workEmail", addr); pg.click("#signInBtn"); pg.wait_for_selector("#state-code:not([hidden])")
        pg.locator("#otp-1").focus(); type_code(pg, latest_code(addr)); pg.wait_for_url(B + f"/?role={DEMO[role]}", timeout=8000)
        check(f"happy path {role} lands as {DEMO[role]}", "demo placeholder" in pg.inner_text("body"), pg.url)
        import base64, json
        ck = [c for c in ctx.cookies() if c["name"] == "__Host-kylo_session"][0]["value"].split(".")[0]
        payload = json.loads(base64.urlsafe_b64decode(ck + "=" * (-len(ck) % 4)))
        check(f"session keeps role {role}" + (" and the cleaned text" if role == "other" else ""), payload["role"] == role and payload.get("roleText") == ("Regulatory specialist" if role == "other" else None), str(payload))
        # direct asset request is served only because we have a session
        r = ctx.request.get(B + "/index.html", max_redirects=0); check(f"{role}: session can fetch assets", r.status in (200, 307, 308))
        ctx.close()
        ctx2 = br.new_context(); r = ctx2.request.get(B + "/index.html", max_redirects=0, headers={"accept": "text/html"})
        check(f"{role}: no cookie, /index.html blocked", r.status == 302 and "demo placeholder" not in r.text()); ctx2.close()

    # --- deep link keeps its path through sign-in
    ctx, pg = newpage(1440, 900)
    pg.goto(B + "/?x=1"); check("deep link carried in next", "next=%2F%3Fx%3D1" in pg.url, pg.url)
    pg.locator("label.role-bullet:has(input[value=cro])").click(); addr = email(); pg.fill("#workEmail", addr); pg.click("#signInBtn")
    pg.wait_for_selector("#state-code:not([hidden])"); pg.locator("#otp-1").focus(); type_code(pg, latest_code(addr)); pg.wait_for_url("**/?x=1&role=cro", timeout=8000)
    check("deep link lands on its path with role", pg.url == B + "/?x=1&role=cro", pg.url); ctx.close()

    # --- open redirect via next
    ctx, pg = newpage(1440, 900)
    pg.goto(B + "/sign-in?next=//evil.example/x&role=cro"); addr = email(); pg.fill("#workEmail", addr); pg.click("#signInBtn")
    pg.wait_for_selector("#state-code:not([hidden])"); pg.locator("#otp-1").focus(); type_code(pg, latest_code(addr)); pg.wait_for_url(B + "/?role=cro", timeout=8000)
    check("open redirect via next ignored", pg.url == B + "/?role=cro", pg.url); ctx.close()

    # --- keyboard only
    ctx, pg = newpage(1440, 900)
    pg.goto(B + "/sign-in"); addr = email()
    pg.keyboard.press("Tab"); pg.keyboard.press("Tab")  # brand link, Back to home link
    for _ in range(3):
        if pg.evaluate("document.activeElement.name") == "role": break
        pg.keyboard.press("Tab")
    check("keyboard reaches role radios", pg.evaluate("document.activeElement.name") == "role")
    pg.keyboard.press("ArrowDown"); pg.keyboard.press("Tab")
    check("keyboard reaches email", pg.evaluate("document.activeElement.id") == "workEmail", pg.evaluate("document.activeElement.id"))
    type_code(pg, addr); pg.keyboard.press("Enter"); pg.wait_for_selector("#state-code:not([hidden])")
    check("focus lands on first code box", pg.evaluate("document.activeElement.id") == "otp-1")
    pg.wait_for_timeout(300); shot(pg, "5-keyboard-focus-desktop.png")
    type_code(pg, latest_code(addr)); pg.wait_for_url(re.compile(r".*/\?role=(physician|coordinator|cro)$"), timeout=8000)
    check("keyboard-only sign-in lands behind the gate with the arrow-chosen role", "demo placeholder" in pg.inner_text("body"), pg.url); ctx.close()

    # --- resend countdown (real 31 s) then a fresh code works
    ctx, pg = newpage(390, 844)
    pg.goto(B + "/sign-in"); addr = email(); to_code(pg, addr, "cro")
    first = latest_code(addr)
    pg.wait_for_timeout(2200)
    check("countdown ticks down", re.search(r"0:(2\d)", pg.inner_text("#resendCodeBtn")) is not None, pg.inner_text("#resendCodeBtn"))
    pg.wait_for_selector("#resendCodeBtn:not([disabled])", timeout=40000)
    check("resend ready: accessible name is plain 'Send a new code'", pg.get_by_role("button", name="Send a new code", exact=True).count() == 1 and pg.get_attribute("#resendCodeBtn", "aria-label") is None)
    shot(pg, "2e-resend-ready-mobile.png")
    pg.click("#resendCodeBtn"); pg.wait_for_selector("#otpFeedback:not(:empty)")
    check("resend: new code mail sent and countdown restarts", code_count(addr) == 2 and pg.locator("#resendCodeBtn").is_disabled())
    pg.locator("#otp-1").focus(); type_code(pg, latest_code(addr)); pg.wait_for_url(B + "/?role=cro", timeout=8000)
    check("resend: new code signs in", True); ctx.close()


    # ================= microinteractions: slide direction, expanding fields, countdown, busy label, reduced motion =========
    STUB_START = lambda r: r.fulfill(status=200, content_type="application/json", body='{"ok":true}')
    PROBE = """() => {
      const P = window.__p = { frames: [], enter: [], on: true };
      const st = [...document.querySelectorAll('.form-state')], panel = document.querySelector('.form-panel');
      const tx = e => { const t = getComputedStyle(e).transform; return t === 'none' ? 0 : new DOMMatrix(t).m41; };
      const snap = () => st.map(e => ({ id: e.id, hidden: e.hidden, tx: tx(e), op: +getComputedStyle(e).opacity }));
      new MutationObserver(() => P.enter.push(snap())).observe(panel, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
      (function f() { if (!P.on) return; const b = panel.getBoundingClientRect();
        P.frames.push({ st: snap(), sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, w: b.width, h: b.height }); requestAnimationFrame(f); })();
    }"""
    def probe(pg): pg.evaluate(PROBE)
    def probe_done(pg): return pg.evaluate("(()=>{window.__p.on=false;return window.__p})()")
    def stx(snap, id_): return [x for x in snap if x["id"] == id_][0]
    def to_code_stub(pg, role="coordinator"):
        pg.locator(f"label.role-bullet:has(input[value={role}])").click(); pg.fill("#workEmail", "dr@practice.org"); pg.click("#signInBtn")
        pg.wait_for_selector("#state-code:not([hidden])"); pg.wait_for_timeout(450)
    def rest_clean(pg):  # nothing left behind after a state change
        return pg.evaluate("""(()=>{const st=[...document.querySelectorAll('.form-state')];const vis=st.filter(e=>!e.hidden);
          return vis.length===1 && st.every(e=>!e.classList.contains('is-leaving') && !e.hasAttribute('inert') && !e.hasAttribute('aria-hidden') && !e.style.cssText) && !document.querySelector('.form-panel').classList.contains('is-moving') && !document.querySelector('.form-panel').style.cssText
          && st.every(e=>e.getAnimations().length===0)})()""")
    for (w, h, tag) in [(1440, 900, "desktop"), (390, 844, "mobile")]:
        ctx, pg = newpage(w, h); pg.route("**/auth/start", STUB_START); pg.goto(B + "/sign-in"); pg.wait_for_timeout(300)
        # forward: sign in -> check your email
        probe(pg); to_code_stub(pg); P = probe_done(pg)
        first = stx(P["enter"][0], "state-code") if P["enter"] else None
        out_x = [stx(f["st"], "state-signin")["tx"] for f in P["frames"] if not stx(f["st"], "state-signin")["hidden"]]
        check(f"[{tag}] forward: entering state starts to the right (positive shift), opacity 0", first and first["tx"] > 20 and first["op"] < .2, str(first))
        check(f"[{tag}] forward: leaving state moves left (negative shift)", out_x and min(out_x) < -5 and max(out_x) <= 1, f"min {min(out_x) if out_x else None}")
        check(f"[{tag}] forward: no sideways scroll in any frame of the transition", P["frames"] and all(f["sw"] <= f["cw"] for f in P["frames"]), f"{len(P['frames'])} frames")
        if tag == "desktop": check("forward: the surface keeps its size in every frame", len({(round(f["w"]), round(f["h"])) for f in P["frames"]}) == 1, str({(round(f["w"]), round(f["h"])) for f in P["frames"]}))
        check(f"[{tag}] forward: settled cleanly (one state, no leftovers) and focus on the first code box", rest_clean(pg) and pg.evaluate("document.activeElement.id") == "otp-1")
        # back: use a different email
        probe(pg); pg.click("#differentEmailBtn"); pg.wait_for_timeout(450); P = probe_done(pg)
        first = stx(P["enter"][0], "state-signin") if P["enter"] else None
        out_x = [stx(f["st"], "state-code")["tx"] for f in P["frames"] if not stx(f["st"], "state-code")["hidden"]]
        check(f"[{tag}] back: entering state starts to the left (negative shift)", first and first["tx"] < -20 and first["op"] < .2, str(first))
        check(f"[{tag}] back: leaving state moves right", out_x and max(out_x) > 5 and min(out_x) >= -1, f"max {max(out_x) if out_x else None}")
        check(f"[{tag}] back: no sideways scroll in any frame", all(f["sw"] <= f["cw"] for f in P["frames"]))
        check(f"[{tag}] back: settled cleanly and focus on the email field", rest_clean(pg) and pg.evaluate("document.activeElement.id") == "workEmail")
        # fast forward/back: turned around mid-flight, no frame jumps by more than a few px, and it ends in the last state asked for
        probe(pg); pg.click("#signInBtn"); pg.wait_for_selector("#state-code:not([hidden])"); pg.wait_for_timeout(70)
        pg.click("#differentEmailBtn"); pg.wait_for_timeout(60); pg.click("#signInBtn"); pg.wait_for_timeout(500); P = probe_done(pg)
        jumps = [abs(stx(b["st"], i)["tx"] - stx(a["st"], i)["tx"]) for a, b in zip(P["frames"], P["frames"][1:]) for i in ("state-signin", "state-code") if not stx(a["st"], i)["hidden"] and not stx(b["st"], i)["hidden"]]
        check(f"[{tag}] fast forward/back/forward: motion is continuous (largest one-frame jump {max(jumps) if jumps else 0:.0f}px)", jumps and max(jumps) < 30, str(max(jumps) if jumps else None))
        check(f"[{tag}] fast forward/back/forward: ends in the code state, clean, no sideways scroll", pg.locator("#state-code").is_visible() and not pg.locator("#state-signin").is_visible() and rest_clean(pg) and all(f["sw"] <= f["cw"] for f in P["frames"]))
        ctx.close()

        # the Other field and inline errors
        ctx, pg = newpage(w, h); pg.goto(B + "/sign-in"); pg.wait_for_timeout(300)
        before = frame(pg); pg.locator("label.role-bullet:has(input[value=other])").click(); pg.wait_for_timeout(90)
        mid = pg.evaluate("(()=>{const e=document.getElementById('otherRoleWrap');return [e.getBoundingClientRect().height,e.getAnimations().length,e.hidden]})()")
        pg.wait_for_timeout(350)
        end = pg.evaluate("(()=>{const e=document.getElementById('otherRoleWrap');return [e.getBoundingClientRect().height,e.getAnimations().length,e.hidden,e.style.cssText,getComputedStyle(e).height,e.scrollHeight,e.classList.contains('is-anim'),document.activeElement.id]})()")
        check(f"[{tag}] Other field expands (mid-flight height between 0 and full), ends at auto height with no inline style", 0 < mid[0] < end[0] and mid[1] > 0 and not mid[2] and end[1] == 0 and end[3] == "" and not end[6] and abs(end[0] - end[5]) < 1, f"mid={mid} end={end}")
        check(f"[{tag}] Other field takes focus when chosen by keyboard/mouse path (input focusable at rest)", pg.evaluate("document.getElementById('otherRoleInput').focus() || document.activeElement.id") == "otherRoleInput")
        if tag == "desktop": check("surface keeps its size while Other expands", frame(pg) == before, f"{before} {frame(pg)}")
        pg.locator("label.role-bullet:has(input[value=pi])").click(); pg.wait_for_timeout(60)
        c1 = pg.evaluate("(()=>{const e=document.getElementById('otherRoleWrap');const i=document.getElementById('otherRoleInput');i.focus();return [e.inert,e.hidden,e.getBoundingClientRect().height>0,document.activeElement===i]})()")
        check(f"[{tag}] while collapsing the field is inert and cannot take focus", c1[0] and not c1[1] and c1[2] and not c1[3], str(c1))
        pg.wait_for_timeout(350)
        c2 = pg.evaluate("(()=>{const e=document.getElementById('otherRoleWrap');const i=document.getElementById('otherRoleInput');i.focus();return [e.hidden,e.inert,e.getBoundingClientRect().height,document.activeElement===i,e.getAnimations().length]})()")
        check(f"[{tag}] collapsed at rest: hidden, not focusable, no height, no animation", c2[0] and c2[2] == 0 and not c2[3] and c2[4] == 0, str(c2))
        # reverse mid-flight: open, close after 80 ms, open again after 60 ms
        pg.locator("label.role-bullet:has(input[value=other])").click(); pg.wait_for_timeout(80)
        pg.locator("label.role-bullet:has(input[value=pi])").click(); pg.wait_for_timeout(60)
        pg.locator("label.role-bullet:has(input[value=other])").click(); pg.wait_for_timeout(450)
        r = pg.evaluate("(()=>{const e=document.getElementById('otherRoleWrap');return [e.hidden,e.inert,e.getAnimations().length,e.style.cssText,Math.abs(e.getBoundingClientRect().height-e.scrollHeight)<1]})()")
        check(f"[{tag}] Other: open/close/open mid-flight ends open at auto height", r == [False, False, 0, "", True], str(r))
        # inline errors expand and collapse
        pg.locator("label.role-bullet:has(input[value=pi])").click(); pg.wait_for_timeout(350)
        pg.click("#signInBtn"); pg.wait_for_timeout(90)
        e1 = pg.evaluate("(()=>{const e=document.getElementById('emailError');return [e.getBoundingClientRect().height,e.getAnimations().length,e.textContent]})()")
        pg.wait_for_timeout(350)
        e2 = pg.evaluate("(()=>{const e=document.getElementById('emailError');return [e.getBoundingClientRect().height,e.getAnimations().length,e.style.cssText]})()")
        check(f"[{tag}] inline error expands (mid-flight height under the full height, role=alert text present at once)", e1[2] == "Enter your work email." and 0 <= e1[0] < e2[0] and e1[1] > 0 and e2[1] == 0 and e2[2] == "", f"{e1} {e2}")
        pg.fill("#workEmail", "a"); pg.wait_for_timeout(60)
        c = pg.evaluate("(()=>{const e=document.getElementById('emailError');return [e.textContent,e.getBoundingClientRect().height,e.hasAttribute('data-old')]})()")
        check(f"[{tag}] inline error collapses: text already cleared for readers, ghost still shrinking", c[0] == "" and c[1] > 0 and c[2], str(c))
        pg.wait_for_timeout(350)
        c = pg.evaluate("(()=>{const e=document.getElementById('emailError');return [e.textContent,e.getBoundingClientRect().height,e.hasAttribute('data-old'),getComputedStyle(e).display]})()")
        check(f"[{tag}] inline error gone at rest (display none, no ghost)", c == ["", 0, False, "none"], str(c))
        ctx.close()

        # busy label: no change of width or height
        ctx, pg = newpage(w, h)
        pg.route("**/auth/start", lambda r: (time.sleep(.6), r.fulfill(status=503, content_type="application/json", body='{"error":"unavailable"}'))[1])
        pg.goto(B + "/sign-in"); pg.wait_for_timeout(300)
        pg.locator("label.role-bullet:has(input[value=pi])").click(); pg.fill("#workEmail", "dr@practice.org")
        pg.evaluate("window.__r=[];(function f(){const b=document.getElementById('signInBtn').getBoundingClientRect();window.__r.push([Math.round(b.width*10),Math.round(b.height*10),document.getElementById('signInBtn').innerText]);if(!window.__stop)requestAnimationFrame(f)})()")
        pg.click("#signInBtn"); pg.wait_for_timeout(1300); pg.evaluate("window.__stop=1"); rr = pg.evaluate("window.__r")
        check(f"[{tag}] busy label: button keeps width and height through Continue, Sending code…, Continue", len({(a, b) for a, b, _ in rr}) == 1, str({(a, b) for a, b, _ in rr}))
        check(f"[{tag}] busy label: text reads Sending code… while busy and Continue after", any(t == "Sending code…" for _, _, t in rr) and rr[-1][2] == "Continue" and "\n" not in rr[-1][2], str(sorted({t for _, _, t in rr})))
        ctx.close()

    # countdown: stable accessible name, nothing announced, digits roll, label does not shift
    ctx, pg = newpage(390, 844); pg.route("**/auth/start", STUB_START); pg.goto(B + "/sign-in"); pg.wait_for_timeout(300)
    to_code_stub(pg, "cro")
    names, widths, live, rolled, labels = [], [], [], False, []
    for i in range(6):
        names.append(pg.get_by_role("button", name=re.compile(r"^Send a new code in about \d+ seconds$")).count())
        labels.append(pg.get_attribute("#resendCodeBtn", "aria-label"))
        widths.append(pg.evaluate("Math.round(document.querySelector('#resendCodeBtn .rl').getBoundingClientRect().width*10)"))
        live.append(pg.evaluate("[...document.querySelectorAll('[aria-live],[role=alert]')].filter(e=>!e.closest('[hidden]')).map(e=>e.textContent).join('|')"))
        pg.wait_for_timeout(430)
    try:
        pg.wait_for_function("document.getElementById('resendCodeBtn').getAnimations({subtree:true}).some(a=>a.effect.pseudoElement==='::before')", timeout=2500, polling="raf"); rolled = True
    except Exception: rolled = False
    check("countdown: accessible name contains the visible words and 'in about 30 seconds' at the start, found by role and name on every sample", all(n == 1 for n in names) and labels[0] == "Send a new code in about 30 seconds" and "Send a new code" in labels[0], str(names) + str(labels))
    check("countdown: the name is set once (same on every sample, no per-second change)", len(set(labels)) == 1, str(set(labels)))
    check("countdown: the name is not in a live region", pg.evaluate("!document.getElementById('resendCodeBtn').closest('[aria-live],[role=status],[role=alert]') && !document.getElementById('resendCodeBtn').querySelector('[aria-live],[role=status],[role=alert]')"))
    check("countdown: the digits are aria-hidden", pg.evaluate("!!document.querySelector('#resendCodeBtn .cd').closest('[aria-hidden=true]')"))
    check("countdown: nothing announced (live regions and alerts stay empty)", all(x.strip('|') == '' for x in live), str(set(live)))
    check("countdown: label width does not change while it ticks", len(set(widths)) == 1, str(set(widths)))
    check("countdown: seconds roll (ghost and new digit animate)", rolled)
    check("countdown: visible text still reads Send a new code in 0:NN", re.fullmatch(r"Send a new code in 0:\d\d", pg.inner_text("#resendCodeBtn")) is not None, repr(pg.inner_text("#resendCodeBtn")))
    ctx.close()

    # older Safari: the reduced-motion query has addListener only; the page must use it and not throw
    ctx, pg = newpage(390, 844); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.add_init_script("""(()=>{const mm=window.matchMedia.bind(window);window.__al=0;window.matchMedia=q=>{const m=mm(q);if(/prefers-reduced-motion/.test(q)){return {matches:m.matches,media:m.media,addListener:()=>{window.__al++},removeListener(){}}}return m}})()""")
    pg.goto(B + "/sign-in"); pg.wait_for_timeout(300)
    check("reduced-motion listener falls back to addListener (no throw)", pg.evaluate("window.__al") >= 1 and not errs, str(errs))
    ctx.close()

    # reduced motion: no movement anywhere
    for (w, h, tag) in [(1440, 900, "desktop"), (390, 844, "mobile")]:
        ctx = br.new_context(viewport={"width": w, "height": h}, reduced_motion="reduce"); pg = ctx.new_page()
        pg.on("pageerror", lambda e: errors.append((w, "pageerror", str(e)))); pg.route("**/auth/start", STUB_START); pg.goto(B + "/sign-in"); pg.wait_for_timeout(300)
        probe(pg); to_code_stub(pg); pg.click("#differentEmailBtn"); pg.wait_for_timeout(450); P = probe_done(pg)
        moved = [f for f in P["frames"] if any(x["tx"] != 0 for x in f["st"])]
        check(f"[{tag}] reduced motion: no state ever has a transform in flight ({len(P['frames'])} frames)", not moved and all(f["sw"] <= f["cw"] for f in P["frames"]), str(moved[:1]))
        check(f"[{tag}] reduced motion: states crossfade (opacity changes), then settle clean", any(0 < x["op"] < 1 for f in P["frames"] for x in f["st"]) and rest_clean(pg))
        pg.locator("label.role-bullet:has(input[value=other])").click()
        im = pg.evaluate("(()=>{const e=document.getElementById('otherRoleWrap');return [e.hidden,e.getAnimations().length,e.getBoundingClientRect().height>0]})()")
        check(f"[{tag}] reduced motion: Other appears at once, nothing animating", im == [False, 0, True], str(im))
        pg.locator("label.role-bullet:has(input[value=pi])").click(); pg.fill("#workEmail", ""); pg.click("#signInBtn")
        anims = pg.evaluate("document.getAnimations({subtree:true}).filter(a=>a.effect&&a.effect.getKeyframes().some(k=>(k.transform&&k.transform!=='none')||(k.height))).length")
        check(f"[{tag}] reduced motion: no transform or height animations after errors and clicks", anims == 0, str(anims))
        pg.fill("#workEmail", "dr@practice.org"); pg.click("#signInBtn"); pg.wait_for_selector("#state-code:not([hidden])"); pg.wait_for_timeout(1300)
        anims = pg.evaluate("document.getAnimations({subtree:true}).filter(a=>a.effect&&a.effect.getKeyframes().some(k=>(k.transform&&k.transform!=='none')||(k.height)) && a.effect.getComputedTiming().iterations!==Infinity).length")
        check(f"[{tag}] reduced motion: countdown digits do not roll", anims == 0, str(anims))
        ctx.close()

    br.close()
check("0 console errors", not errors, str(errors[:5]))
fails = [r for r in results if not r[1]]
print(f"\n{len(results)-len(fails)} passed, {len(fails)} failed")
sys.exit(1 if fails else 0)

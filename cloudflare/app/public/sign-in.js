  (function () {
    var $ = function (id) { return document.getElementById(id); };

    var panels = {
      signin: $('state-signin'),
      code: $('state-code'),
      done: $('state-done')
    };
    var titles = {
      signin: 'Sign in · Kylo',
      code: 'Check your email · Kylo',
      done: 'You’re in · Kylo'
    };

    var roleInputs = Array.prototype.slice.call(document.querySelectorAll('input[name="role"]'));
    var roleGroup = $('roleGroup');
    var roleError = $('roleError');
    var roleOther = $('roleOther');
    var otherWrap = $('otherRoleWrap');
    var otherInput = $('otherRoleInput');
    var otherError = $('otherError');
    var workEmail = $('workEmail');
    var emailError = $('emailError');
    var signInForm = $('signInForm');
    var signInBtn = $('signInBtn');

    var otpForm = $('otpForm');
    var otpRow = $('otpRow');
    var otpInputs = Array.prototype.slice.call(document.querySelectorAll('.otp-input'));
    var otpError = $('otpError');
    var otpBtn = $('otpBtn');
    var otpFeedback = $('otpFeedback');
    var resendBtn = $('resendCodeBtn');
    var differentBtn = $('differentEmailBtn');
    var sentEmailDisplay = $('sentEmailDisplay');


    var currentEmail = '';
    var locked = false;
    var checking = false;
    var countdownTimer = null;
    var RESEND_WAIT = 30; /* seconds between codes: the countdown, its spoken name and the fallback all use this */
    var sending = false;
    var nextUrl = new URLSearchParams(window.location.search).get('next') || '';
    var currentRole = '';
    var currentRoleText = '';
    var current = 'signin';

    /* ── Motion helpers ────────────────────────────────────────────────
       Everything moves with the Web Animations API, started from where the element is now (its computed
       style), so a second change in the middle of one turns around smoothly and never snaps. Under
       prefers-reduced-motion nothing moves: states crossfade, the rest is instant. */
    var EASE = 'cubic-bezier(.2,.8,.2,1)';
    var motionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    var canAnimate = typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function';
    function reduced() { return !motionQuery || motionQuery.matches; }
    function moves() { return canAnimate && !reduced(); }
    var running = [];
    function track(a) {
      running.push(a);
      var done = function () { var i = running.indexOf(a); if (i > -1) running.splice(i, 1); };
      a.addEventListener('finish', done);
      a.addEventListener('cancel', done);
      return a;
    }
    function onMotionChange() {
      if (reduced()) running.slice().forEach(function (a) { try { a.finish(); } catch (err) { /* already over */ } });
    }
    if (motionQuery) {
      if (motionQuery.addEventListener) motionQuery.addEventListener('change', onMotionChange);
      else if (motionQuery.addListener) motionQuery.addListener(onMotionChange); /* older Safari */
    }
    function num(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }
    function shiftOf(el) {
      var t = window.getComputedStyle(el).transform;
      if (!t || t === 'none') return 0;
      try { return new DOMMatrix(t).m41; } catch (err) { return 0; }
    }
    function liftOf(el) {
      var t = window.getComputedStyle(el).transform;
      if (!t || t === 'none') return 0;
      try { return new DOMMatrix(t).m42; } catch (err) { return 0; }
    }

    /* A text that changes in place: the new text is real, the old one is a ghost (data-old, drawn by CSS) that
       leaves. host holds one .dv child. dist is how far both travel (a length, 0 for a plain crossfade). */
    function roll(host, text, dist, instantWhenReduced) {
      var dv = host.firstChild;
      var old = dv.textContent;
      if (old === text) return;
      var cut = dv._a, ghost = host._g;
      var from = { op: 1, y: 0 };
      if (cut) { from = { op: num(window.getComputedStyle(dv).opacity), y: liftOf(dv) }; }
      if (cut) cut.cancel();
      if (ghost) ghost.cancel();
      dv.textContent = text;
      if (!canAnimate || (reduced() && instantWhenReduced)) { host.removeAttribute('data-old'); return; }
      host.setAttribute('data-old', old);
      var move = moves() && dist;
      var opts = { duration: 160, easing: EASE, fill: 'both' };
      var inKf = [{ opacity: 0 }, { opacity: 1 }];
      var outKf = [{ opacity: from.op }, { opacity: 0 }];
      if (move) {
        inKf[0].transform = 'translateY(' + dist + ')'; inKf[1].transform = 'translateY(0)';
        outKf[0].transform = 'translateY(' + from.y + 'px)'; outKf[1].transform = 'translateY(-' + dist + ')';
      }
      var a = track(dv.animate(inKf, opts));
      var g;
      try { g = track(host.animate(outKf, { duration: 160, easing: EASE, fill: 'both', pseudoElement: '::before' })); } catch (err) { g = null; }
      dv._a = a; host._g = g;
      a.addEventListener('finish', function () {
        if (dv._a !== a) return;
        dv._a = null; host._g = null; host.removeAttribute('data-old'); a.cancel(); if (g) g.cancel();
      });
    }

    /* Primary button label (Continue / Sending code… / Checking…): crossfade, same width and height */
    function setLabel(btn, text) { roll(btn.querySelector('.btn-label'), text, '6px', false); }

    /* ── State switching ───────────────────────────────────────────── */
    var ORDER = { signin: 0, code: 1, done: 2 };
    var SHIFT = 56;
    var DUR = 240;
    var panelBox = document.querySelector('.form-panel');
    var panelKeys = Object.keys(panels);

    function freeze(el) {
      el.style.left = el.offsetLeft + 'px';
      el.style.top = el.offsetTop + 'px';
      el.style.width = el.offsetWidth + 'px';
      el.style.height = el.offsetHeight + 'px';
      el.classList.add('is-leaving');
    }
    function unfreeze(el) {
      el.classList.remove('is-leaving');
      el.style.left = el.style.top = el.style.width = el.style.height = '';
    }
    function anyMoving() {
      return panelKeys.some(function (k) { return panels[k]._a; }) || !!panelBox._a;
    }
    function frames(op0, x0, op1, x1, withShift) {
      var a = { opacity: op0 }, b = { opacity: op1 };
      if (withShift) { a.transform = 'translateX(' + x0 + 'px)'; b.transform = 'translateX(' + x1 + 'px)'; }
      return [a, b];
    }

    function transition(prev, name) {
      var dir = ORDER[name] > ORDER[prev] ? 1 : -1;
      if (!canAnimate) {
        panelKeys.forEach(function (key) { panels[key].hidden = key !== name; });
        return;
      }
      var withShift = moves();
      var h0 = withShift ? panelBox.getBoundingClientRect().height : 0;
      // Where each visible state is right now (mid-flight values included), before anything is touched
      var snap = {};
      panelKeys.forEach(function (k) {
        var el = panels[k];
        if (el.hidden) return;
        snap[k] = { op: num(window.getComputedStyle(el).opacity), x: shiftOf(el) };
      });
      panelKeys.forEach(function (k) { if (panels[k]._a) { panels[k]._a.cancel(); panels[k]._a = null; } });
      if (panelBox._a) { panelBox._a.cancel(); panelBox._a = null; }
      panelBox.classList.add('is-moving');

      // First the states that leave: out of the flow at their measured size, inert and hidden from readers
      panelKeys.forEach(function (k) {
        var el = panels[k];
        if (k === name || el.hidden) return;
        if (!el.classList.contains('is-leaving')) freeze(el);
        el.setAttribute('inert', '');
        el.setAttribute('aria-hidden', 'true');
        var a = track(el.animate(frames(snap[k].op, snap[k].x, 0, -dir * SHIFT, withShift), { duration: DUR, easing: EASE, fill: 'both' }));
        el._a = a;
        a.addEventListener('finish', function () {
          if (el._a !== a) return;
          el._a = null;
          a.cancel();
          if (current !== k) {
            el.hidden = true;
            unfreeze(el);
            el.removeAttribute('inert');
            el.removeAttribute('aria-hidden');
          }
          if (!anyMoving()) panelBox.classList.remove('is-moving');
        });
      });

      // Then the state that arrives, from the side it comes from (or from where it was, when turned around)
      var inEl = panels[name];
      var s = snap[name] || { op: 0, x: dir * SHIFT };
      if (inEl.classList.contains('is-leaving')) unfreeze(inEl);
      inEl.hidden = false;
      inEl.removeAttribute('inert');
      inEl.removeAttribute('aria-hidden');
      var ia = track(inEl.animate(frames(s.op, s.x, 1, 0, withShift), { duration: DUR, easing: EASE, fill: 'both' }));
      inEl._a = ia;
      ia.addEventListener('finish', function () {
        if (inEl._a !== ia) return;
        inEl._a = null;
        ia.cancel();
        if (!anyMoving()) panelBox.classList.remove('is-moving');
      });

      // The surface eases to the new state's height where the two differ (phones); on desktop it keeps its size
      if (withShift) {
        var h1 = panelBox.getBoundingClientRect().height;
        if (Math.abs(h0 - h1) > 1) {
          var ha = track(panelBox.animate([{ height: h0 + 'px' }, { height: h1 + 'px' }], { duration: DUR + 40, easing: EASE }));
          panelBox._a = ha;
          ha.addEventListener('finish', function () {
            if (panelBox._a !== ha) return;
            panelBox._a = null;
            if (!anyMoving()) panelBox.classList.remove('is-moving');
          });
        }
      }
    }

    function keepInView(el) {
      var r = el.getBoundingClientRect();
      if (r.top < 0) window.scrollBy(0, r.top - 24);
      else if (r.bottom > window.innerHeight) window.scrollBy(0, r.bottom - window.innerHeight + 24);
    }

    function show(name, focusEl) {
      var prev = current;
      current = name;
      if (name !== prev) transition(prev, name);
      document.title = titles[name];
      var target = focusEl || panels[name].querySelector('h1');
      target.focus({ preventScroll: true });
      keepInView(target);
      if (focusEl && focusEl.select) focusEl.select();
    }

    /* The "Your role" field and the inline errors open and close by height (measured, then animated from where
       they are now). At rest a closed field is `hidden`, so it cannot be reached or read. */
    function boxNow(el) {
      var cs = window.getComputedStyle(el);
      return { h: num(cs.height), op: num(cs.opacity), mt: num(cs.marginTop) };
    }
    // Stop a running open/close and say where it had got to (null when nothing was running)
    function halt(el) {
      var a = el._a;
      if (!a) return null;
      var now = boxNow(el);
      a.cancel();
      el._a = null;
      return now;
    }
    function grow(el, from, to, gap, done) {
      el.classList.add('is-anim');
      var a = track(el.animate([
        { height: from.h + 'px', opacity: from.op, marginTop: from.mt + 'px' },
        { height: to.h + 'px', opacity: to.op, marginTop: (to.open ? 0 : -gap) + 'px' }
      ], { duration: 220, easing: EASE, fill: 'both' }));
      el._a = a;
      a.addEventListener('finish', function () {
        if (el._a !== a) return;
        el._a = null;
        a.cancel();
        el.classList.remove('is-anim');
        if (done) done();
      });
    }
    function gapOf(el) { return num(window.getComputedStyle(el.parentNode).rowGap); }

    function openOther(open, instant) {
      if (!moves() || instant) {
        halt(otherWrap);
        otherWrap.classList.remove('is-anim');
        otherWrap.hidden = !open;
        otherWrap.inert = false;
        return;
      }
      var cur = halt(otherWrap);
      if (open) {
        if (!otherWrap.hidden && !cur) return; // already open
        otherWrap.classList.remove('is-anim');
        otherWrap.hidden = false;
        otherWrap.inert = false;
        grow(otherWrap, cur || { h: 0, op: 0, mt: 0 }, { h: otherWrap.getBoundingClientRect().height, op: 1, open: true }, 0, null);
      } else {
        if (otherWrap.hidden) return; // already closed
        otherWrap.inert = true; // closing: nothing in it can be focused any more
        grow(otherWrap, cur || { h: otherWrap.getBoundingClientRect().height, op: 1, mt: 0 }, { h: 0, op: 0, open: false }, 0, function () {
          otherWrap.hidden = true;
          otherWrap.inert = false;
        });
      }
    }

    // Set the text of an inline error: it opens when text arrives and closes (its old text fading with it) when cleared
    function setText(el, msg, instant) {
      var has = !!msg, shown = !!el.textContent;
      if (has === shown) { if (has) el.textContent = msg; return; }
      if (!has && el.hasAttribute('data-old')) return; // already closing
      if (!moves() || instant) {
        halt(el);
        el.classList.remove('is-anim');
        el.removeAttribute('data-old');
        el.textContent = msg || '';
        return;
      }
      var old = el.textContent;
      var cur = halt(el);
      el.classList.remove('is-anim');
      var gap = gapOf(el);
      if (has) {
        el.removeAttribute('data-old');
        el.textContent = msg;
        grow(el, cur || { h: 0, op: 0, mt: -gap }, { h: el.getBoundingClientRect().height, op: 1, open: true }, gap, null);
      } else {
        el.textContent = '';
        el.setAttribute('data-old', old);
        grow(el, cur || { h: el.getBoundingClientRect().height, op: 1, mt: 0 }, { h: 0, op: 0, open: false }, gap, function () {
          el.removeAttribute('data-old');
        });
      }
    }

    /* ── State 1: role + email ─────────────────────────────────────── */
    var ROLE_VALUES = ['pi', 'sub_i', 'coordinator', 'site_manager', 'sponsor', 'cro', 'other'];
    var LEGACY_ROLES = { physician: 'pi' };
    var OTHER_MAX = 60;

    function syncOther(instant) {
      var isOther = roleOther.checked;
      if (!isOther) setOtherError('', true);
      openOther(isOther, instant);
    }

    function setRole(value) {
      roleInputs.forEach(function (input) { input.checked = input.value === value; });
      syncOther(true);
    }

    function presetRoleFromUrl() {
      var role = new URLSearchParams(window.location.search).get('role');
      if (!role && nextUrl) {
        try { role = new URL(nextUrl, window.location.origin).searchParams.get('role'); } catch (err) { role = null; }
      }
      if (role && Object.prototype.hasOwnProperty.call(LEGACY_ROLES, role)) role = LEGACY_ROLES[role];
      if (role && ROLE_VALUES.indexOf(role) !== -1) setRole(role);
    }

    function setRoleError(msg) {
      setText(roleError, msg);
      if (msg) {
        roleGroup.setAttribute('aria-invalid', 'true');
        roleGroup.setAttribute('aria-describedby', 'roleError');
      } else {
        roleGroup.removeAttribute('aria-invalid');
        roleGroup.removeAttribute('aria-describedby');
      }
    }

    function setOtherError(msg, instant) {
      setText(otherError, msg, instant);
      otherInput.classList.toggle('is-error', !!msg);
      if (msg) {
        otherInput.setAttribute('aria-invalid', 'true');
        otherInput.setAttribute('aria-describedby', 'otherError');
      } else {
        otherInput.removeAttribute('aria-invalid');
        otherInput.removeAttribute('aria-describedby');
      }
    }

    function setEmailError(msg) {
      setText(emailError, msg);
      workEmail.classList.toggle('is-error', !!msg);
      if (msg) {
        workEmail.setAttribute('aria-invalid', 'true');
        workEmail.setAttribute('aria-describedby', 'emailError');
      } else {
        workEmail.removeAttribute('aria-invalid');
        workEmail.removeAttribute('aria-describedby');
      }
    }

    roleInputs.forEach(function (input) {
      input.addEventListener('change', function () {
        syncOther();
        setRoleError('');
        if (roleOther.checked && document.activeElement === roleOther) otherInput.focus();
      });
    });

    otherInput.addEventListener('input', function () {
      if (otherError.textContent) setOtherError('');
    });

    workEmail.addEventListener('input', function () {
      if (emailError.textContent) setEmailError('');
    });

    function selectedRole() {
      var picked = roleInputs.filter(function (i) { return i.checked; })[0];
      return picked ? picked.value : '';
    }

    // Trimmed, whitespace collapsed, at most 60 characters. The server cleans it again.
    function otherText() {
      return otherInput.value.replace(/\s+/g, ' ').trim().slice(0, OTHER_MAX);
    }

    function validEmail(value) {
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
    }

    var GENERIC_ERROR = 'Something went wrong. Try again.';
    var BUSY_ERROR = 'Too many tries right now. Try again in a few minutes.';
    var UNAVAILABLE_ERROR = 'Sign-in is unavailable right now. Try again later.';

    function post(path, body) {
      return fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(body)
      }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          return { status: res.status, data: data };
        });
      });
    }

    function roleBody() {
      var body = { email: currentEmail, role: currentRole };
      if (currentRole === 'other') body.role_text = currentRoleText;
      return body;
    }

    function waitText(data) {
      var n = parseInt(data && data.retry_after, 10);
      return isFinite(n) && n > 0 ? n : RESEND_WAIT;
    }

    signInForm.addEventListener('submit', function (e) {
      e.preventDefault();
      if (sending) return;
      var email = workEmail.value.trim();
      var firstInvalid = null;

      if (!selectedRole()) {
        setRoleError('Choose your role.');
        firstInvalid = firstInvalid || roleInputs[0];
      } else {
        setRoleError('');
      }

      if (roleOther.checked && !otherText()) {
        setOtherError('Tell us your role.');
        firstInvalid = firstInvalid || otherInput;
      } else {
        setOtherError('');
      }

      if (!validEmail(email)) {
        setEmailError('Enter your work email.');
        firstInvalid = firstInvalid || workEmail;
      } else {
        setEmailError('');
      }

      if (firstInvalid) {
        firstInvalid.focus();
        return;
      }

      currentEmail = email;
      currentRole = selectedRole();
      currentRoleText = currentRole === 'other' ? otherText() : '';
      sending = true;
      signInBtn.disabled = true;
      setLabel(signInBtn, 'Sending code…');
      post('/auth/start', roleBody()).then(function (r) {
        if (r.status === 200) {
          enterCodeState(RESEND_WAIT);
        } else if (r.status === 503) {
          setEmailError(UNAVAILABLE_ERROR);
          workEmail.focus();
        } else if (r.status === 429) {
          setEmailError('Too many tries. Try again in ' + waitText(r.data) + ' seconds.');
          workEmail.focus();
        } else if (r.status === 400 && r.data && r.data.error === 'email') {
          setEmailError('Enter your work email.');
          workEmail.focus();
        } else if (r.status === 400 && r.data && r.data.error === 'role') {
          show('signin', roleInputs[0]);
          setRoleError('Choose your role.');
        } else if (r.status === 400 && r.data && r.data.error === 'role_text') {
          setOtherError('Tell us your role.');
          otherInput.focus();
        } else {
          setEmailError(GENERIC_ERROR);
          workEmail.focus();
        }
      }).catch(function () {
        setEmailError(GENERIC_ERROR);
        workEmail.focus();
      }).then(function () {
        sending = false;
        signInBtn.disabled = false;
        setLabel(signInBtn, 'Continue');
      });
    });

    /* ── State 2: code ─────────────────────────────────────────────── */
    function code() {
      return otpInputs.map(function (i) { return i.value; }).join('');
    }

    function setOtpError(msg) {
      setText(otpError, msg);
      otpInputs.forEach(function (input) {
        input.classList.toggle('is-error', !!msg);
        if (msg) {
          input.setAttribute('aria-invalid', 'true');
          input.setAttribute('aria-describedby', 'otpError');
        } else {
          input.removeAttribute('aria-invalid');
          input.removeAttribute('aria-describedby');
        }
      });
    }

    function clearBoxes() {
      otpInputs.forEach(function (i) { i.value = ''; });
    }

    function setLocked(on) {
      locked = on;
      otpInputs.forEach(function (i) { i.disabled = on; });
    }

    function shake() {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      otpRow.classList.remove('is-shaking');
      void otpRow.offsetWidth;
      otpRow.classList.add('is-shaking');
    }

    /* The countdown: the label and its seconds. The digits are drawn in fixed-width boxes and roll (old one up
       and out, new one in); they are hidden from screen readers. The button's name is set twice only: once
       when the countdown starts ("Send a new code in about 30 seconds", so it contains the words on screen) and
       once when it ends ("Send a new code"). It is a name, not a live region, so nothing is announced each second. */
    var digitBoxes = null;
    function clock(left) {
      return Math.floor(left / 60) + ':' + (left % 60 < 10 ? '0' : '') + (left % 60);
    }
    function paintCountdown(left) {
      var text = clock(left);
      if (!digitBoxes || digitBoxes.length !== text.length) {
        var html = '<span class="rl">Send a new code<span aria-hidden="true"> in <span class="cd">';
        for (var i = 0; i < text.length; i++) {
          html += text.charAt(i) === ':' ? ':' : '<span class="dg"><span class="dv">' + text.charAt(i) + '</span></span>';
        }
        resendBtn.innerHTML = html + '</span></span></span>';
        digitBoxes = Array.prototype.slice.call(resendBtn.querySelector('.cd').childNodes);
        return;
      }
      digitBoxes.forEach(function (box, i) {
        if (box.nodeType === 1) roll(box, text.charAt(i), '100%', true);
      });
    }

    function startCountdown(seconds) {
      clearInterval(countdownTimer);
      var left = seconds;
      digitBoxes = null;
      resendBtn.setAttribute('aria-label', 'Send a new code in about ' + seconds + ' seconds');
      function paint() {
        if (left > 0) {
          resendBtn.disabled = true;
          paintCountdown(left);
        } else {
          clearInterval(countdownTimer);
          resendBtn.disabled = false;
          digitBoxes = null;
          resendBtn.removeAttribute('aria-label');
          resendBtn.textContent = 'Send a new code';
        }
      }
      paint();
      countdownTimer = setInterval(function () { left -= 1; paint(); }, 1000);
    }

    function enterCodeState(wait) {
      clearBoxes();
      setLocked(false);
      setOtpError('');
      otpFeedback.textContent = '';
      sentEmailDisplay.textContent = currentEmail;
      startCountdown(wait);
      show('code', otpInputs[0]);
    }

    function fillFrom(start, digits) {
      for (var i = 0; i < digits.length && start + i < otpInputs.length; i++) {
        otpInputs[start + i].value = digits.charAt(i);
      }
      var next = Math.min(start + digits.length, otpInputs.length - 1);
      otpInputs[next].focus();
      afterEdit();
    }

    function afterEdit() {
      if (otpError.textContent) setOtpError('');
      if (code().length === 6) verify();
    }

    otpInputs.forEach(function (input, idx) {
      input.addEventListener('focus', function () { input.select(); });

      input.addEventListener('input', function () {
        var digits = input.value.replace(/\D/g, '');
        if (digits.length > 1) {
          // autofill or multi-character entry: spread across the boxes
          input.value = '';
          fillFrom(digits.length >= 6 ? 0 : idx, digits.slice(0, 6));
          return;
        }
        input.value = digits;
        if (digits && idx < otpInputs.length - 1) otpInputs[idx + 1].focus();
        afterEdit();
      });

      input.addEventListener('keydown', function (e) {
        if (e.key === 'Backspace' && !input.value && idx > 0) {
          e.preventDefault();
          otpInputs[idx - 1].value = '';
          otpInputs[idx - 1].focus();
        } else if (e.key === 'ArrowLeft' && idx > 0) {
          e.preventDefault();
          otpInputs[idx - 1].focus();
        } else if (e.key === 'ArrowRight' && idx < otpInputs.length - 1) {
          e.preventDefault();
          otpInputs[idx + 1].focus();
        }
      });

      input.addEventListener('paste', function (e) {
        var text = (e.clipboardData || window.clipboardData).getData('text');
        var digits = text.replace(/\D/g, '').slice(0, 6);
        if (!digits) return;
        e.preventDefault();
        fillFrom(digits.length >= 6 ? 0 : idx, digits);
      });
    });

    function verify() {
      if (checking || locked) return;
      var entered = code();
      if (entered.length !== 6) {
        setOtpError('Enter the 6-digit code.');
        var firstEmpty = otpInputs.filter(function (i) { return !i.value; })[0];
        (firstEmpty || otpInputs[0]).focus();
        return;
      }
      checking = true;
      otpBtn.disabled = true;
      setLabel(otpBtn, 'Checking…');
      post('/auth/verify', { email: currentEmail, code: entered, next: nextUrl }).then(function (r) {
        if (r.status === 200 && r.data && r.data.ok) {
          enterDoneState(r.data.next);
          return;
        }
        var err = r.data && r.data.error;
        clearBoxes();
        if (err === 'locked') {
          setOtpError('Too many tries. Send a new code to keep going.');
          setLocked(true);
        } else if (err === 'wrong') {
          setOtpError('That code didn’t match. Check the email and try again.');
        } else if (err === 'expired') {
          setOtpError('That code didn’t match or has expired. Send a new one.');
        } else if (err === 'busy') {
          setOtpError(BUSY_ERROR);
        } else if (r.status === 503) {
          setOtpError(UNAVAILABLE_ERROR);
        } else if (r.status === 429) {
          setOtpError('Too many tries. Try again in ' + waitText(r.data) + ' seconds.');
        } else {
          setOtpError(GENERIC_ERROR);
        }
        shake();
        if (!locked) otpInputs[0].focus();
      }).catch(function () {
        clearBoxes();
        setOtpError(GENERIC_ERROR);
        otpInputs[0].focus();
      }).then(function () {
        checking = false;
        otpBtn.disabled = false;
        setLabel(otpBtn, 'Continue');
      });
    }

    otpForm.addEventListener('submit', function (e) {
      e.preventDefault();
      verify();
    });

    resendBtn.addEventListener('click', function () {
      if (resendBtn.disabled || sending) return;
      sending = true;
      resendBtn.disabled = true;
      post('/auth/start', roleBody()).then(function (r) {
        if (r.status === 200) {
          clearBoxes();
          setLocked(false);
          setOtpError('');
          startCountdown(RESEND_WAIT);
          otpInputs[0].focus();
          otpFeedback.textContent = '';
          setTimeout(function () { otpFeedback.textContent = 'A new code is on its way.'; }, 50);
        } else if (r.status === 503) {
          resendBtn.disabled = false;
          setOtpError(UNAVAILABLE_ERROR);
        } else if (r.status === 429) {
          startCountdown(waitText(r.data));
        } else {
          resendBtn.disabled = false;
          setOtpError(GENERIC_ERROR);
        }
      }).catch(function () {
        resendBtn.disabled = false;
        setOtpError(GENERIC_ERROR);
      }).then(function () { sending = false; });
    });

    function backToEmail() {
      clearInterval(countdownTimer);
      show('signin', workEmail);
    }
    differentBtn.addEventListener('click', backToEmail);

    /* ── State 3: signed in ────────────────────────────────────────── */
    function enterDoneState(target) {
      clearInterval(countdownTimer);
      show('done');
      window.location.assign(target || '/');
    }

    presetRoleFromUrl();
  })();

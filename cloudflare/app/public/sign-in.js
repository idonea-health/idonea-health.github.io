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
    var sending = false;
    var nextUrl = new URLSearchParams(window.location.search).get('next') || '';
    var currentRole = '';
    var current = 'signin';

    /* ── State switching ───────────────────────────────────────────── */
    function show(name, focusEl) {
      current = name;
      Object.keys(panels).forEach(function (key) {
        panels[key].hidden = key !== name;
      });
      var panel = panels[name];
      panel.classList.add('is-entering');
      void panel.offsetWidth; // commit the start state so the transition runs
      panel.classList.remove('is-entering');
      document.title = titles[name];
      var target = focusEl || panel.querySelector('h1');
      target.focus();
      if (focusEl && focusEl.select) focusEl.select();
    }

    /* ── State 1: role + email ─────────────────────────────────────── */
    function syncRoleStyles() {
      roleInputs.forEach(function (input) {
        input.closest('.role-option').classList.toggle('is-selected', input.checked);
      });
    }

    function setRole(value) {
      roleInputs.forEach(function (input) { input.checked = input.value === value; });
      syncRoleStyles();
    }

    function presetRoleFromUrl() {
      var role = new URLSearchParams(window.location.search).get('role');
      if (!role && nextUrl) {
        try { role = new URL(nextUrl, window.location.origin).searchParams.get('role'); } catch (err) { role = null; }
      }
      if (role && ['physician', 'coordinator', 'cro'].indexOf(role) !== -1) setRole(role);
    }

    function setRoleError(msg) {
      roleError.textContent = msg || '';
      if (msg) {
        roleGroup.setAttribute('aria-invalid', 'true');
        roleGroup.setAttribute('aria-describedby', 'roleError');
      } else {
        roleGroup.removeAttribute('aria-invalid');
        roleGroup.removeAttribute('aria-describedby');
      }
    }

    function setEmailError(msg) {
      emailError.textContent = msg || '';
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
        syncRoleStyles();
        setRoleError('');
      });
    });

    workEmail.addEventListener('input', function () {
      if (emailError.textContent) setEmailError('');
    });

    function selectedRole() {
      var picked = roleInputs.filter(function (i) { return i.checked; })[0];
      return picked ? picked.value : '';
    }

    function validEmail(value) {
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
    }

    var GENERIC_ERROR = 'Something went wrong. Try again.';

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

    function waitText(data) {
      var n = parseInt(data && data.retry_after, 10);
      return isFinite(n) && n > 0 ? n : 30;
    }

    signInForm.addEventListener('submit', function (e) {
      e.preventDefault();
      if (sending) return;
      var email = workEmail.value.trim();
      var firstInvalid = null;

      if (!selectedRole()) {
        setRoleError('Choose how you work with trials.');
        firstInvalid = firstInvalid || roleInputs[0];
      } else {
        setRoleError('');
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
      sending = true;
      signInBtn.disabled = true;
      signInBtn.textContent = 'Sending code…';
      post('/auth/start', { email: currentEmail, role: currentRole }).then(function (r) {
        if (r.status === 200) {
          enterCodeState(30);
        } else if (r.status === 429) {
          setEmailError('Too many tries. Try again in ' + waitText(r.data) + ' seconds.');
          workEmail.focus();
        } else if (r.status === 400 && r.data && r.data.error === 'email') {
          setEmailError('Enter your work email.');
          workEmail.focus();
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
        signInBtn.textContent = 'Continue';
      });
    });

    /* ── State 2: code ─────────────────────────────────────────────── */
    function code() {
      return otpInputs.map(function (i) { return i.value; }).join('');
    }

    function setOtpError(msg) {
      otpError.textContent = msg || '';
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

    function startCountdown(seconds) {
      clearInterval(countdownTimer);
      var left = seconds;
      function paint() {
        if (left > 0) {
          resendBtn.disabled = true;
          resendBtn.textContent = 'Send a new code in ' + Math.floor(left / 60) + ':' + (left % 60 < 10 ? '0' : '') + (left % 60);
        } else {
          clearInterval(countdownTimer);
          resendBtn.disabled = false;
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
      otpBtn.textContent = 'Checking…';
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
        otpBtn.textContent = 'Continue';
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
      post('/auth/start', { email: currentEmail, role: currentRole }).then(function (r) {
        if (r.status === 200) {
          clearBoxes();
          setLocked(false);
          setOtpError('');
          startCountdown(30);
          otpInputs[0].focus();
          otpFeedback.textContent = '';
          setTimeout(function () { otpFeedback.textContent = 'A new code is on its way.'; }, 50);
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

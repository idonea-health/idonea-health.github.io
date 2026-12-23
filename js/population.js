/* The population you can question. 1,320 made-up patients on one canvas; each study rule re-sorts them so the people who
   fit gather, lit, at the centre of their practice. Draws only while something is moving. */
(function () {
  'use strict';
  var root = document.querySelector('[data-ask]'), K = window.KyloPopulation;
  if (!root || !K) return;
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var $ = function (q) { return root.querySelector(q); };
  var field = $('.field'), cv = $('canvas'), cx = cv.getContext('2d'), rulesEl = $('.rules'), tabs = [].slice.call(root.querySelectorAll('.tabs button'));
  var seg = $('.seg'), segB = [].slice.call(seg.querySelectorAll('button')), says = $('.says'), dds = root.querySelectorAll('.tot dd'), card = $('.card'), showB = $('[data-show]');
  var study = 0, on = [false, false, false, false], shared = false, answer, picked = -1, W = 0, H = 0, D = 1, step = 6, sites = [], touched = false;
  var N = K.patients.length, x = new Float32Array(N), y = new Float32Array(N), tx = new Float32Array(N), ty = new Float32Array(N), wait = new Float32Array(N);
  var lit = new Float32Array(N), ring = new Float32Array(N), dim = new Float32Array(N), merge = 0, clock = 0;

  var WIDE = [[.40, .29], [.79, .27], [.17, .74], [.55, .79], [.865, .78]], TALL = [[.27, .17], [.75, .165], [.26, .505], [.75, .5], [.5, .86]];
  var tags = K.practices.map(function (p) { var t = document.createElement('div'); t.className = 'site-tag'; t.innerHTML = '<b></b><span></span>'; t.firstChild.textContent = p.name; field.appendChild(t);
    var n = document.createElement('div'); n.className = 'site-num'; field.appendChild(n); return { tag: t, sub: t.lastChild, num: n }; });

  var glow = document.createElement('canvas'); glow.width = glow.height = 64;
  (function () { var g = glow.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(240,170,96,.62)'); r.addColorStop(.35, 'rgba(214,132,62,.2)'); r.addColorStop(1, 'rgba(200,120,50,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); })();

  function size() {
    var b = field.getBoundingClientRect(); if (!b.width) return;
    W = b.width; H = b.height; D = Math.min(2, devicePixelRatio || 1); cv.width = W * D; cv.height = H * D;
    var tall = W < 620, P = tall ? TALL : WIDE, order = tall ? [1, 0, 2, 3, 4] : [1, 0, 2, 3, 4];
    step = tall ? Math.min(W / 90, H / 150) : Math.min(W / 112, H / 88);
    order.forEach(function (site, k) { var r = step * Math.sqrt(K.practices[site].n), c = sites[site] = { x: P[k][0] * W, y: P[k][1] * H - 14, r: r }; c.y = Math.max(r + 8, Math.min(H - r - 58, c.y)); c.x = Math.max(r + 6, Math.min(W - r - 6, c.x));
      var t = tags[site]; t.tag.style.left = c.x + 'px'; t.tag.style.top = c.y + r + 12 + 'px'; t.num.style.left = c.x + 'px'; t.num.style.top = c.y + 'px'; t.num.style.width = r * 1.8 + 'px'; });
  }
  function anyOn() { return on.some(Boolean); }
  /* Seats in each practice: fits first, from the centre out, then people with an answer missing, then the rest. */
  function seat(jump) {
    var idle = !anyOn();
    K.practices.forEach(function (p, s) {
      var ids = []; for (var i = 0; i < N; i++) if (K.patients[i].site === s) ids.push(i);
      if (!idle) ids.sort(function (a, b) { return answer.status[b] - answer.status[a] || answer.missing[a] - answer.missing[b] || a - b; });
      ids.forEach(function (id, k) { var r = step * Math.sqrt(k + .6), a = k * 2.399963; tx[id] = sites[s].x + r * Math.cos(a); ty[id] = sites[s].y + r * Math.sin(a);
        if (jump) { x[id] = tx[id]; y[id] = ty[id]; } else wait[id] = Math.random() * .32; });
    });
  }
  function draw() {
    cx.setTransform(D, 0, 0, D, 0, 0); cx.clearRect(0, 0, W, H);
    var r = step * .56, idle = !anyOn(), i, m = merge, f;
    if (m > 0) sites.forEach(function (s) { cx.beginPath(); cx.arc(s.x, s.y, s.r + step * .4, 0, 6.2832); cx.fillStyle = 'rgba(232,235,229,' + .045 * m + ')'; cx.fill(); cx.strokeStyle = 'rgba(232,235,229,' + .34 * m + ')'; cx.lineWidth = 1; cx.stroke(); });
    var keep = Math.max(0, 1 - m * 1.25); if (!keep) return;
    function px(i) { var s = sites[K.patients[i].site]; return x[i] + (s.x - x[i]) * m * .5; } function py(i) { var s = sites[K.patients[i].site]; return y[i] + (s.y - y[i]) * m * .5; }
    cx.fillStyle = '#e8ebe5';
    for (i = 0; i < N; i++) { f = dim[i] * keep; if (f < .01) continue; cx.globalAlpha = f; cx.beginPath(); cx.arc(px(i), py(i), r * .82, 0, 6.2832); cx.fill(); }
    cx.strokeStyle = '#e8ebe5'; cx.lineWidth = Math.max(.9, r * .3);
    for (i = 0; i < N; i++) { f = ring[i] * keep; if (f < .02) continue; cx.globalAlpha = f * .82; cx.beginPath(); cx.arc(px(i), py(i), r * .78, 0, 6.2832); cx.stroke(); }
    for (i = 0; i < N; i++) { f = lit[i] * keep; if (f < .02) continue; cx.globalAlpha = f; var g = r * 7.4; cx.drawImage(glow, px(i) - g / 2, py(i) - g / 2, g, g); }
    cx.fillStyle = '#f4bd80';
    for (i = 0; i < N; i++) { f = lit[i] * keep; if (f < .02) continue; cx.globalAlpha = f; cx.beginPath(); cx.arc(px(i), py(i), r, 0, 6.2832); cx.fill(); }
    if (picked >= 0) { cx.globalAlpha = keep; cx.strokeStyle = '#fff'; cx.lineWidth = 1.6; cx.beginPath(); cx.arc(px(picked), py(picked), r + 5, 0, 6.2832); cx.stroke(); }
    cx.globalAlpha = 1;
  }
  var raf = 0, last = 0;
  function targets(i) { if (!anyOn()) return [0, 0, .42]; var s = answer.status[i]; return s === 2 ? [1, 0, 0] : s === 1 ? [0, 1, 0] : [0, 0, .13]; }
  function frame(now) {
    var dt = Math.min(.05, (now - last) / 1000 || .016), busy = false; last = now;
    var e = 1 - Math.exp(-dt * 5.2), q = 1 - Math.exp(-dt * 6.5), goal = shared ? 1 : 0;
    if (Math.abs(goal - merge) > .004) { merge += (goal - merge) * (1 - Math.exp(-dt * 4.6)); busy = true; } else merge = goal;
    for (var i = 0; i < N; i++) {
      if (wait[i] > 0) { wait[i] -= dt; busy = true; continue; }
      var dx = tx[i] - x[i], dy = ty[i] - y[i], t = targets(i);
      if (Math.abs(dx) + Math.abs(dy) > .15) { x[i] += dx * e; y[i] += dy * e; busy = true; } else { x[i] = tx[i]; y[i] = ty[i]; }
      if (Math.abs(t[0] - lit[i]) + Math.abs(t[1] - ring[i]) + Math.abs(t[2] - dim[i]) > .01) busy = true;
      lit[i] += (t[0] - lit[i]) * q; ring[i] += (t[1] - ring[i]) * q; dim[i] += (t[2] - dim[i]) * q;
    }
    draw(); raf = busy ? requestAnimationFrame(frame) : 0;
  }
  function settle() { for (var i = 0; i < N; i++) { var t = targets(i); lit[i] = t[0]; ring[i] = t[1]; dim[i] = t[2]; wait[i] = 0; x[i] = tx[i]; y[i] = ty[i]; } merge = shared ? 1 : 0; draw(); }
  function go() { if (reduce) return settle(); if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }

  function n(v) { return shared ? K.shared(v) : v.toLocaleString('en-US'); }
  function people(v) { return n(v) + (v === 1 && !shared ? ' patient' : ' patients'); }
  /* A full set of totals would give a hidden count away by subtraction, so the shared view adds up only what each practice
     shows and leaves the other two totals out. */
  function sharedTotal(k) { var sum = 0, hid = 0; answer.sites.forEach(function (s) { if (s[k] > 0 && s[k] < 11) hid++; else sum += s[k]; }); return hid ? (sum ? sum.toLocaleString('en-US') + ' or more' : 'fewer than 11 each') : sum.toLocaleString('en-US'); }
  function sentence() {
    if (!anyOn()) return 'Five practices, ' + N.toLocaleString('en-US') + ' people. Turn on a rule and see who is left.';
    var best = 0; answer.sites.forEach(function (s, i) { if (s[2] > answer.sites[best][2]) best = i; });
    if (!answer.sites[best][2]) return 'Nobody fits every rule on the record yet.';
    var c = K.cost(study, on), top = 0; c.forEach(function (v, i) { if (v > c[top]) top = i; });
    var a = K.practices[best].name + ' has the most people who fit.';
    if (on.filter(Boolean).length > 1 && c[top] >= 11) a += ' Drop ' + K.studies[study].rules[top].short + ' and ' + c[top].toLocaleString('en-US') + ' more would.';
    return a;
  }
  function paint() {
    var c = K.cost(study, on), idle = !anyOn();
    [].forEach.call(rulesEl.children, function (li, r) { var b = li.firstChild; b.setAttribute('aria-checked', on[r]); b.querySelector('small').textContent = on[r] && on.filter(Boolean).length > 1 ? (c[r] ? n(c[r]) + ' more would fit without it' : 'Rules out no one on its own') : ''; });
    dds[0].textContent = idle ? '–' : shared ? sharedTotal(2) : n(answer.total[2]); dds[1].textContent = idle ? '–' : shared ? 'Not shared' : n(answer.total[1]); dds[2].textContent = idle ? '–' : shared ? 'Not shared' : n(answer.total[0]);
    root.classList.toggle('is-shared', shared); seg.dataset.v = shared ? 1 : 0;
    segB.forEach(function (b, i) { b.setAttribute('aria-pressed', (i === 1) === shared); });
    tags.forEach(function (t, s) { var v = answer.sites[s][2]; t.sub.textContent = idle ? K.practices[s].n + ' patients' : shared ? 'fit the study' : v + (v === 1 ? ' fits' : ' fit'); t.num.textContent = idle ? K.practices[s].n : K.shared(v); });
    says.textContent = sentence(); showB.disabled = shared || idle || !answer.total[2];
    cv.setAttribute('aria-label', 'Made-up patients in five practices. ' + (idle ? 'No rules are on.' : K.practices.map(function (p, s) { return p.name + ': ' + n(answer.sites[s][2]) + ' fit'; }).join('. ') + '.'));
  }
  function run(jump) { answer = K.ask(study, on); shut(); paint(); seat(jump); if (jump) settle(); else go(); }
  function build() {
    rulesEl.textContent = '';
    K.studies[study].rules.forEach(function (r, i) { var li = document.createElement('li'), b = document.createElement('button'); b.className = 'rule'; b.type = 'button'; b.setAttribute('role', 'switch');
      b.innerHTML = '<i aria-hidden="true"></i><span><b></b><small></small></span>'; b.querySelector('b').textContent = r.label; b.onclick = function () { stop(); on[i] = !on[i]; run(); }; li.appendChild(b); rulesEl.appendChild(li); });
    tabs.forEach(function (t, i) { t.setAttribute('aria-selected', i === study); t.tabIndex = i === study ? 0 : -1; });
  }

  /* One patient, with the proof behind every answer. Only the practice can open this. */
  function open(id, focus) {
    picked = id; var p = K.patients[id], st = answer.status[id];
    card.querySelector('h3').textContent = 'Patient ' + String(id + 1).padStart(4, '0');
    card.querySelector('p').textContent = K.practices[p.site].name + ', age ' + p.age + '. ' + (st === 2 ? 'Ready for a coordinator to confirm.' : st === 1 ? 'Not ruled out. An answer is missing.' : 'Ruled out by the record.');
    var ul = card.querySelector('ul'); ul.textContent = '';
    K.studies[study].rules.forEach(function (r, i) { if (!on[i]) return; var a = r.test(p), li = document.createElement('li'), d = document.createElement('div'), s = document.createElement('span'), k = document.createElement('i'), h = document.createElement('b'); h.className = 'sr';
      k.className = 'pip ' + (a[0] === 1 ? 'y' : a[0] ? 'q' : 'n'); h.textContent = a[0] === 1 ? 'Met: ' : a[0] ? 'Not yet known: ' : 'Not met: '; d.appendChild(h); d.appendChild(document.createTextNode(a[1])); s.textContent = a[2]; d.appendChild(s); li.appendChild(k); li.appendChild(d); ul.appendChild(li); });
    card.hidden = false; card.style.animation = 'none'; card.offsetWidth; card.style.animation = '';
    var cw = card.offsetWidth, ch = card.offsetHeight, px = tx[id], py = ty[id], left = px + 22 + cw < W ? px + 22 : px - 22 - cw; left = Math.max(4, Math.min(W - cw - 4, left)); var top = Math.max(0, Math.min(H - ch, py - ch / 2));
    if (W < 620) { left = (W - cw) / 2; top = py > H / 2 ? Math.max(0, py - ch - 18) : Math.min(H - ch, py + 18); }
    card.style.left = left + 'px'; card.style.top = top + 'px'; card.style.setProperty('--ox', px - left + 'px'); card.style.setProperty('--oy', py - top + 'px');
    draw(); if (focus) card.querySelector('.x').focus({ preventScroll: true });
  }
  function shut() { if (picked < 0) return; picked = -1; card.hidden = true; if (sites.length) draw(); }
  function near(e) { var b = cv.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top, best = -1, bd = Math.pow(Math.max(11, step * 1.5), 2); for (var i = 0; i < N; i++) { var d = (x[i] - mx) * (x[i] - mx) + (y[i] - my) * (y[i] - my); if (d < bd) { bd = d; best = i; } } return best; }
  cv.addEventListener('click', function (e) { if (shared || !anyOn()) return; stop(); var i = near(e); i < 0 ? shut() : open(i); });
  cv.addEventListener('pointermove', function (e) { cv.style.cursor = !shared && anyOn() && near(e) >= 0 ? 'pointer' : ''; });
  card.querySelector('.x').onclick = function () { shut(); showB.focus({ preventScroll: true }); };
  addEventListener('keydown', function (e) { if (e.key === 'Escape') shut(); });
  var turn = 0; showB.onclick = function () { stop(); var fit = []; for (var i = 0; i < N; i++) if (answer.status[i] === 2) fit.push(i); open(fit[turn++ * 7 % fit.length], true); };

  tabs.forEach(function (t, i) { t.onclick = function () { stop(); study = i; on = [true, true, true, true]; build(); run(); };
    t.onkeydown = function (e) { var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { var k = (i + d + tabs.length) % tabs.length; tabs[k].focus(); tabs[k].click(); } }; });
  segB.forEach(function (b, i) { b.onclick = function () { stop(); if (!anyOn()) on = [true, true, true, true]; shared = i === 1; run(); }; });

  /* The opening: rules switch on one at a time, once, and hand over the moment a visitor touches anything. */
  var timers = [];
  function stop() { touched = true; timers.forEach(clearTimeout); timers = []; }
  size(); build(); answer = K.ask(study, on);
  if (reduce) { on = [true, true, true, true]; run(true); }
  else {
    run(true);
    new IntersectionObserver(function (en, ob) { if (!en[0].isIntersecting) return; ob.disconnect(); if (touched) return;
      [0, 1, 2, 3].forEach(function (r) { timers.push(setTimeout(function () { on[r] = true; run(); }, 700 + r * 1250)); }); }, { threshold: .45 }).observe(field);
  }
  var w0 = W; new ResizeObserver(function () { var b = field.getBoundingClientRect(); if (Math.abs(b.width - W) < 1 && Math.abs(b.height - H) < 1) return; shut(); size(); seat(true); draw(); if (raf === 0) settle(); }).observe(field);
})();

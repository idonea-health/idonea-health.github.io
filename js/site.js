/* Shared behaviour for every page: navigation, opening, smooth scroll, and the figures drawn from the made-up population. */
(function () {
  'use strict';
  var html = document.documentElement, reduce = matchMedia('(prefers-reduced-motion: reduce)').matches, lenis = null;
  var nav = document.querySelector('.nav'), hero = document.querySelector('.hero'), tog = document.querySelector('.nav-toggle'), nights = document.querySelectorAll('.night');
  function onScroll() { var over = hero && scrollY < hero.offsetHeight - 72; nav.classList.toggle('over', !!over); nav.classList.toggle('stuck', !over && scrollY > 8);
    var dark = false; nights.forEach(function (n) { var r = n.getBoundingClientRect(); if (r.top <= 36 && r.bottom > 36) dark = true; }); nav.classList.toggle('dusk', dark && !over); }
  onScroll(); addEventListener('scroll', onScroll, { passive: true });
  tog.addEventListener('click', function () { var o = html.classList.toggle('menu'); tog.setAttribute('aria-expanded', o); if (lenis) lenis[o ? 'stop' : 'start'](); });
  addEventListener('keydown', function (e) { if (e.key === 'Escape' && html.classList.contains('menu')) { tog.click(); tog.focus(); } });
  if (!reduce && window.Lenis) { lenis = new window.Lenis({ lerp: .1, smoothWheel: true, anchors: { offset: -72 } }); (function raf(t) { lenis.raf(t); requestAnimationFrame(raf); })(performance.now()); }
  var film = document.querySelector('.hero video'); if (film && reduce) { film.removeAttribute('autoplay'); film.pause(); }

  /* Figures wait for the reader, then draw once. */
  var io = new IntersectionObserver(function (en) { en.forEach(function (e) { if (e.isIntersecting) { io.unobserve(e.target); e.target.classList.remove('wait'); } }); }, { threshold: .35 });
  function later(el) { if (!reduce) { el.classList.add('wait'); io.observe(el); } }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }

  var K = window.KyloPopulation, ALL = [true, true, true, true];
  function box(name) { return document.querySelector('[data-fig="' + name + '"]'); }
  var b;
  if (K && (b = box('patients'))) {
    var a = K.ask(0, ALL), seen = {}, rows = 0;
    for (var i = 60; i < K.patients.length && rows < 5; i++) { if (a.status[i] !== 1 || a.missing[i] !== 1) continue;
      var miss = null; K.studies[0].rules.forEach(function (r) { var t = r.test(K.patients[i]); if (t[0] === -1) miss = t; });
      var kind = miss[1].slice(0, 6); if ((seen[kind] || 0) > 1) continue; seen[kind] = (seen[kind] || 0) + 1;
      var row = el('div', 'f-row f-pat'); row.append(el('i', 'pip q'), el('div', '', 'Patient ' + String(i + 1).padStart(4, '0')), el('span', '', miss[1] + '. ' + miss[2] + '.')); b.appendChild(row); rows++; i += 11; }
  }
  if (K && (b = box('matrix'))) {
    var t = el('table', 'f-mx'), h = el('tr'); h.appendChild(el('td')).style.height = 'auto'; K.studies.forEach(function (s) { var th = el('th', '', s.name); th.scope = 'col'; h.appendChild(th); }); var th0 = el('thead'); th0.appendChild(h); t.appendChild(th0); var tb = el('tbody');
    K.practices.forEach(function (p, s) { var tr = el('tr'), th = el('th', '', p.name); th.scope = 'row'; tr.appendChild(th); K.studies.forEach(function (st, k) { var v = K.ask(k, ALL).sites[s][2], td = el('td'), d = el('span'); d.style.width = d.style.height = Math.max(4, Math.sqrt(v) * 4.6) + 'px'; td.append(d, document.createTextNode(v)); tr.appendChild(td); }); tb.appendChild(tr); }); t.appendChild(tb); b.appendChild(t);
  }
  if (K && (b = box('sites'))) {
    var q = K.ask(1, ALL).sites.map(function (s, i) { return [K.practices[i].name, s[2]]; }).sort(function (m, n) { return n[1] - m[1]; });
    q.forEach(function (r) { var row = el('div', 'f-row f-site'), d = el('div', 'dots'); row.append(el('div', '', r[0]), el('b', '', K.shared(r[1]))); if (r[1] > 10) { for (var i = 0; i < r[1]; i++) d.appendChild(el('i')); row.appendChild(d); } b.appendChild(row); });
  }
  if (K && (b = box('rules'))) {
    var c = K.cost(0, ALL), m = Math.max.apply(0, c);
    c.map(function (v, i) { return [K.studies[0].rules[i].label, v]; }).sort(function (x, y) { return y[1] - x[1]; }).forEach(function (r) { var row = el('div', 'f-row f-bar'), u = el('u'); u.style.setProperty('--w', r[1] > 10 ? r[1] / m : .03); row.append(el('div', '', r[0]), el('b', '', r[1] > 10 ? '+' + r[1] : K.shared(r[1])), u); b.appendChild(row); });
    later(b);
  }

  /* Counts, never people: a population behind a line, a number in front of it. */
  var wall = document.querySelector('.wall [data-dots]');
  if (wall && K) { var w = K.ask(0, ALL), ids = []; for (var g = 0; g < K.patients.length; g++) if (K.patients[g].site === 0) ids.push(g); ids.sort(function (x, y) { return w.status[y] - w.status[x] || x - y; });
    var s = ''; ids.forEach(function (id, k) { var r = 8.6 * Math.sqrt(k + .6), an = k * 2.399963, st = w.status[id]; s += '<circle cx="' + (172 + r * Math.cos(an)).toFixed(1) + '" cy="' + (190 + r * Math.sin(an)).toFixed(1) + '" r="' + (st === 2 ? 5 : 4) + '" ' + (st === 2 ? 'fill="#b5733a"' : st === 1 ? 'fill="none" stroke="#7e847a" stroke-width="1.3"' : 'fill="#ccd1c8"') + '/>'; }); wall.innerHTML = s;
    document.querySelector('.wall [data-count]').textContent = K.shared(w.sites[0][2]); }

  /* Four layers: the step being read lights its own plate. */
  var steps = [].slice.call(document.querySelectorAll('.stack-steps li'));
  if (steps.length) { var plates = [].slice.call(document.querySelectorAll('.stack-fig .pl'));
    var set = function (k) { steps.forEach(function (s, i) { s.classList.toggle('on', i === k); }); plates.forEach(function (p, i) { p.classList.toggle('on', i === k); p.classList.toggle('dim', i !== k && !(k === 3 && i === 2)); p.classList.toggle('lit-on', k === 3 && i === 2); var lift = (i - k) * (i > k ? 34 : 14); p.style.transform = 'translateY(' + (-lift) + 'px)'; }); };
    var pick = function () { var mid = innerHeight * (innerWidth < 861 ? .72 : .5), best = 0, bd = 1e9; steps.forEach(function (s, i) { var r = s.getBoundingClientRect(), d = Math.abs((r.top + r.bottom) / 2 - mid); if (d < bd) { bd = d; best = i; } }); if (best !== pick.was) { pick.was = best; set(best); } };
    pick(); addEventListener('scroll', pick, { passive: true }); }

  /* Trace: press an answer, see the fact it rests on and the sentence it came from. */
  var tr = document.querySelector('.trace');
  if (tr) { var bs = [].slice.call(tr.querySelectorAll('button')), wins = tr.querySelectorAll('.win'), figs = tr.querySelectorAll('svg'), quote = tr.querySelector('blockquote'), src = tr.querySelector('cite'), ttl = tr.querySelector('.proof b'), why = tr.querySelector('.proof p');
    var choose = function (b) { bs.forEach(function (o) { o.setAttribute('aria-pressed', o === b); }); [].forEach.call(figs, function (f) { f.classList.add('has-pick'); }); [].forEach.call(tr.querySelectorAll('.tf'), function (f) { f.classList.toggle('on', f.dataset.f === b.dataset.fact); });
      [].forEach.call(wins, function (w) { var m = (+b.dataset.win || 0) * w.dataset.full; w.style.width = m + 'px'; w.style.x = w.dataset.end - m + 'px'; }); quote.textContent = b.dataset.quote; src.textContent = b.dataset.src; ttl.textContent = b.dataset.t; why.textContent = b.dataset.why; };
    bs.forEach(function (b) { b.onclick = function () { choose(b); }; }); choose(bs[2]); }
})();

/* Thesis funnel: a real queue. Candidates flow in along the lanes and settle; the front one is found (turns ochre),
   passes the narrow point and speeds away; the ones behind shuffle forward and a new one joins from the left. */
(function () {
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches, NS = 'http://www.w3.org/2000/svg', CY = 260;
  function bez(P, n) { var a = []; for (var i = 0; i <= n; i++) { var t = i / n, u = 1 - t;
    a.push([u*u*u*P[0][0] + 3*u*u*t*P[1][0] + 3*u*t*t*P[2][0] + t*t*t*P[3][0], u*u*u*P[0][1] + 3*u*u*t*P[1][1] + 3*u*t*t*P[2][1] + t*t*t*P[3][1]]); } return a; }
  var LB = bez([[40,70],[300,70],[380,235],[560,235]], 120), RB = bez([[640,235],[800,235],[900,150],[1160,150]], 120);
  function at(B, x) { for (var i = 1; i < B.length; i++) if (x <= B[i][0]) { var a = B[i-1], b = B[i]; return a[1] + (b[1]-a[1]) * (x-a[0]) / Math.max(1e-6, b[0]-a[0]); } return B[B.length-1][1]; }
  function topY(x) { return x <= 40 ? 70 : x <= 560 ? at(LB, x) : x <= 640 ? 235 : x >= 1160 ? 150 : at(RB, x); }
  function Y(k, x) { return CY + k * (CY - topY(x) - 12); }
  function rng(s) { return function () { s |= 0; s = s + 0x6D2B79F5 | 0; var t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  document.querySelectorAll('svg.thesis-svg').forEach(function (svg) {
    var R = rng(11), dotsG = svg.querySelector('.th-dots'), lanes = svg.querySelector('.th-lanes'), pulse = svg.querySelector('.th-pulse');
    var isStatic = reduce || svg.hasAttribute('data-static');
    [-0.9,-0.6,-0.3,0,0.3,0.6,0.9].forEach(function (k) { var d = ''; for (var x = 40; x <= 1160; x += 16) d += (d ? 'L' : 'M') + x + ',' + Y(k, x).toFixed(1);
      var p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); p.setAttribute('fill', 'none'); p.setAttribute('stroke', '#c9cdc5'); p.setAttribute('stroke-dasharray', '3 5'); lanes.appendChild(p); });
    var slots = [], tries = 0;
    while (slots.length < 96 && tries++ < 14000) { var x = 56 + Math.pow(R(), 0.72) * 490, k = (R()*2-1) * 0.95, y = Y(k, x), ok = true;
      for (var i = 0; i < slots.length; i++) { var s = slots[i]; if ((s.x-x)*(s.x-x) + (s.y-y)*(s.y-y) < 19*19) { ok = false; break; } }
      if (ok) slots.push({ x: x, y: y, k: k, who: null }); }
    var parts = [], n = 0;
    function make(slot, delay) { var c = document.createElementNS(NS, 'circle'); c.setAttribute('r', 5.5); c.setAttribute('class', 'th-dot' + (n++ % 5 === 0 ? ' th-ink' : '')); c.setAttribute('opacity', 0); dotsG.appendChild(c);
      var p = { el: c, x: 34, y: Y(slot.k, 34), k: slot.k, slot: slot, mode: 'lane', delay: delay || 0, o: 0, ph: R()*6.28, settled: false }; slot.who = p; parts.push(p); return p; }
    function draw(p, t) { var bx = p.settled ? Math.sin(t*0.7 + p.ph) * 1.4 : 0; p.el.setAttribute('cx', (p.x + bx).toFixed(2)); p.el.setAttribute('cy', p.y.toFixed(2)); p.el.setAttribute('opacity', p.o.toFixed(3)); }

    if (isStatic) {
      slots.forEach(function (s) { var p = make(s); p.x = s.x; p.y = s.y; p.o = 1; draw(p, 0); });
      [[612,-0.2],[770,0.35],[905,-0.45],[1040,0.15],[1128,-0.1]].forEach(function (q) { var c = document.createElementNS(NS, 'circle'); c.setAttribute('r', 6); c.setAttribute('class', 'th-dot th-found'); c.setAttribute('cx', q[0]); c.setAttribute('cy', Y(q[1], q[0])); dotsG.appendChild(c); });
      svg.classList.add('is-in'); fit(); addEventListener('resize', fit); return;
    }
    slots.forEach(function (s) { make(s, (548 - s.x) / 476 * 2.0 + R() * 0.5 + 0.5); });
    var last = 0, clock = 0, nextRelease = 5.2, running = false, started = false, raf = 0;
    function release() {
      var f = null; slots.forEach(function (s) { if (s.who && s.who.settled && (!f || s.x - Math.abs(s.k)*60 > f.x - Math.abs(f.k)*60)) f = s; });
      if (!f) return;
      var p = f.who; f.who = null; p.settled = false; p.mode = 'pass'; p.kp = Math.max(-0.7, Math.min(0.7, p.k * 1.6 + (R()-0.5)*0.5)); p.y0 = p.y; p.x0 = p.x; p.v = 26; p.el.classList.add('th-found'); dotsG.appendChild(p.el);
      var cur = f, step = 0;
      while (step < 7) { var best = null, bd = 1e9; slots.forEach(function (s) { if (!s.who || !s.who.settled || s.x >= cur.x - 4) return; var d = (cur.x-s.x) + Math.abs(cur.y-s.y) * 1.6; if (d < bd && d < 110) { bd = d; best = s; } });
        if (!best) break; var q = best.who; best.who = null; q.slot = cur; cur.who = q; q.settled = false; q.mode = 'hop'; q.delay = 0.12 * (step + 1); cur = best; step++; }
      make(cur, 0.12 * (step + 1));
    }
    function tick(now) {
      raf = requestAnimationFrame(tick); var dt = Math.min(0.05, (now - last) / 1000 || 0); last = now; clock += dt;
      if (clock > nextRelease) { release(); nextRelease = clock + 1.7 + R() * 0.9; }
      for (var i = parts.length - 1; i >= 0; i--) { var p = parts[i];
        if (p.delay > 0) { p.delay -= dt; draw(p, clock); continue; }
        if (p.mode === 'lane') { var s = p.slot, e = 1 - Math.exp(-dt * 1.5); p.x += Math.max((s.x - p.x) * e, Math.min(s.x - p.x, 12 * dt)); p.y = Y(p.k, p.x); p.o = Math.min(1, p.o + dt * 1.6);
          if (s.x - p.x < 0.6) { p.x = s.x; p.y = s.y; p.settled = true; p.mode = 'rest'; } }
        else if (p.mode === 'hop') { var s2 = p.slot, e2 = 1 - Math.exp(-dt * 3.2); p.x += (s2.x - p.x) * e2; p.y += (s2.y - p.y) * e2;
          if (Math.abs(s2.x - p.x) + Math.abs(s2.y - p.y) < 0.6) { p.x = s2.x; p.y = s2.y; p.k = s2.k; p.settled = true; p.mode = 'rest'; } }
        else if (p.mode === 'pass') { var target = p.x < 640 ? 46 : 46 + (p.x - 640) * 0.42; p.v += (target - p.v) * (1 - Math.exp(-dt * 2.5)); var px = p.x; p.x += p.v * dt;
          var m = Math.min(1, (p.x - p.x0) / 70); m = m * m * (3 - 2 * m); p.y = p.y0 + (Y(p.kp, p.x) - p.y0) * m;
          if (px < 600 && p.x >= 600 && pulse) { pulse.classList.remove('go'); pulse.getBoundingClientRect(); pulse.setAttribute('cy', p.y.toFixed(1)); pulse.classList.add('go'); }
          if (p.x > 1100) p.o = Math.max(0, 1 - (p.x - 1100) / 56);
          if (p.x > 1158) { p.el.remove(); parts.splice(i, 1); continue; } }
        draw(p, clock); }
    }
    new IntersectionObserver(function (en) { var vis = en[0].isIntersecting;
      if (vis && !running) { running = true; if (!started) { started = true; svg.classList.add('is-in'); } last = performance.now(); raf = requestAnimationFrame(tick); }
      else if (!vis && running) { running = false; cancelAnimationFrame(raf); } }, { threshold: 0.25 }).observe(svg);
    function fit() { var w = svg.getBoundingClientRect().width; if (!w) return; var narrow = w < 620; svg.setAttribute('viewBox', narrow ? '270 60 660 400' : '0 0 1200 500'); svg.classList.toggle('is-narrow', narrow); }
    fit(); addEventListener('resize', fit); addEventListener('hashchange', function () { setTimeout(fit, 300); });
  });
})();

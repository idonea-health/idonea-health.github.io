/* One made-up population of 1,320 patients across five made-up practices, shared by every figure on the site.
   Nothing here comes from a real record. The same seed always draws the same people, so counts agree between pages. */
(function () {
  'use strict';
  var PRACTICES = [
    { id: 'gi', name: 'GI practice', n: 340, liver: .5, t2d: .34, ckd: .08, scan: .8, a1c: .55, kidney: .3 },
    { id: 'pc', name: 'Primary care', n: 420, liver: .36, t2d: .36, ckd: .14, scan: .5, a1c: .9, kidney: .62 },
    { id: 'en', name: 'Endocrinology', n: 260, liver: .4, t2d: .74, ckd: .17, scan: .55, a1c: .96, kidney: .7 },
    { id: 'ki', name: 'Kidney clinic', n: 180, liver: .1, t2d: .48, ckd: .88, scan: .18, a1c: .66, kidney: .97 },
    { id: 'ru', name: 'Rural clinic', n: 120, liver: .3, t2d: .42, ckd: .16, scan: .36, a1c: .8, kidney: .5 }
  ];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function when(ago) { var m = 2026 * 12 + 11 - ago; return MONTHS[m % 12] + ' ' + Math.floor(m / 12); }
  var s = 20261222;
  function R() { s |= 0; s = s + 0x6D2B79F5 | 0; var t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }
  function between(a, b) { return a + (b - a) * R(); }
  function known(p, yes) { return R() < p ? (yes ? 1 : 0) : (yes ? 1 : (R() < .72 ? 0 : -1)); }

  var PATIENTS = [];
  PRACTICES.forEach(function (pr, site) {
    for (var i = 0; i < pr.n; i++) {
      var liver = R() < pr.liver, t2d = R() < pr.t2d, ckd = R() < pr.ckd, on = R() < (t2d ? .46 : .14), scanned = R() < pr.scan;
      PATIENTS.push({
        id: PATIENTS.length, site: site, age: Math.round(between(31, 78)), dx: Math.floor(between(3, 44)),
        liver: known(.5, liver), t2d: known(.8, t2d), ckd: known(.6, ckd),
        kpa: scanned ? +(liver ? between(5.4, 17) : between(3.4, 8.4)).toFixed(1) : null, kpaAgo: Math.floor(Math.pow(R(), 1.7) * 26),
        glp: on, glpAgo: R() < .16 ? null : Math.floor(between(0, 22)),
        a1c: R() < pr.a1c ? +(t2d ? between(6.4, 11) : between(5, 6.3)).toFixed(1) : null, a1cAgo: Math.floor(Math.pow(R(), 1.9) * 15),
        insulin: R() < .05 ? -1 : (t2d && R() < .24 ? 1 : 0),
        egfr: R() < pr.kidney ? Math.round(ckd ? between(17, 82) : between(62, 112)) : null,
        acrAgo: R() < pr.kidney * .8 ? Math.floor(Math.pow(R(), 1.4) * 24) : null,
        arb: R() < .08 ? -1 : (R() < (ckd ? .7 : .34) ? 1 : 0)
      });
    }
  });

  /* Each rule answers 1 met, 0 not met on what the record says, -1 not yet known. A missing or stale result is never a no. */
  function dx(key, label) { return function (p) { return p[key] === 1 ? [1, label, 'Problem list, ' + when(p.dx)] : p[key] === 0 ? [0, 'Another cause recorded', 'Clinic note, ' + when(p.dx)] : [-1, 'Nothing on record', 'A visit or a test would settle it']; }; }
  var STUDIES = [
    { id: 'liver', name: 'Liver study', rules: [
      { label: 'Fatty liver disease', short: 'the diagnosis rule', test: dx('liver', 'Fatty liver disease') },
      { label: 'Liver stiffness of 8 kPa or more', short: 'the stiffness rule', test: function (p) { return p.kpa === null ? [-1, 'No scan on record', 'A liver scan would settle it'] : [p.kpa >= 8 ? 1 : 0, p.kpa + ' kPa', 'Scan report, ' + when(p.kpaAgo)]; } },
      { label: 'Scanned in the past 6 months', short: 'the scan date rule', test: function (p) { return p.kpa === null ? [-1, 'No scan on record', 'A liver scan would settle it'] : p.kpaAgo <= 6 ? [1, 'Scanned ' + when(p.kpaAgo), 'Scan report'] : [-1, 'Last scan ' + when(p.kpaAgo), 'A new scan would settle it']; } },
      { label: 'GLP-1 dose steady for 6 months, or never taken', short: 'the GLP-1 rule', test: function (p) { return !p.glp ? [1, 'No GLP-1', 'Medicine list'] : p.glpAgo === null ? [-1, 'Dose date missing', 'The pharmacy record would settle it'] : [p.glpAgo >= 6 ? 1 : 0, 'Dose last changed ' + when(p.glpAgo), 'Clinic note']; } }
    ] },
    { id: 'diabetes', name: 'Diabetes study', rules: [
      { label: 'Type 2 diabetes', short: 'the diagnosis rule', test: dx('t2d', 'Type 2 diabetes') },
      { label: 'A1c between 7 and 10', short: 'the A1c rule', test: function (p) { return p.a1c === null ? [-1, 'No A1c on record', 'A blood test would settle it'] : [p.a1c >= 7 && p.a1c <= 10 ? 1 : 0, 'A1c ' + p.a1c + '%', 'Lab result, ' + when(p.a1cAgo)]; } },
      { label: 'A1c taken in the past 3 months', short: 'the A1c date rule', test: function (p) { return p.a1c === null ? [-1, 'No A1c on record', 'A blood test would settle it'] : p.a1cAgo <= 3 ? [1, 'Taken ' + when(p.a1cAgo), 'Lab result'] : [-1, 'Last taken ' + when(p.a1cAgo), 'A new blood test would settle it']; } },
      { label: 'Not on insulin', short: 'the insulin rule', test: function (p) { return p.insulin === -1 ? [-1, 'Medicine list out of date', 'A quick call would settle it'] : p.insulin ? [0, 'On insulin', 'Medicine list'] : [1, 'No insulin', 'Medicine list']; } }
    ] },
    { id: 'kidney', name: 'Kidney study', rules: [
      { label: 'Chronic kidney disease', short: 'the diagnosis rule', test: dx('ckd', 'Chronic kidney disease') },
      { label: 'eGFR between 25 and 75', short: 'the eGFR rule', test: function (p) { return p.egfr === null ? [-1, 'No eGFR on record', 'A blood test would settle it'] : [p.egfr >= 25 && p.egfr <= 75 ? 1 : 0, 'eGFR ' + p.egfr, 'Lab result']; } },
      { label: 'Urine albumin tested in the past year', short: 'the urine test rule', test: function (p) { return p.acrAgo === null ? [-1, 'No urine test on record', 'A urine test would settle it'] : p.acrAgo <= 12 ? [1, 'Tested ' + when(p.acrAgo), 'Lab result'] : [-1, 'Last tested ' + when(p.acrAgo), 'A new urine test would settle it']; } },
      { label: 'On an ACE inhibitor or ARB', short: 'the medicine rule', test: function (p) { return p.arb === -1 ? [-1, 'Medicine list out of date', 'A quick call would settle it'] : p.arb ? [1, 'On an ACE inhibitor or ARB', 'Medicine list'] : [0, 'Not taking one', 'Medicine list']; } }
    ] }
  ];
  var CACHE = STUDIES.map(function (st) { return PATIENTS.map(function (p) { return st.rules.map(function (r) { return r.test(p)[0]; }); }); });

  /* on: list of true/false per rule. Status: 2 fits on the record, 1 an answer is missing, 0 ruled out by the record. */
  function ask(study, on) {
    var out = { status: new Uint8Array(PATIENTS.length), missing: new Uint8Array(PATIENTS.length), total: [0, 0, 0], sites: PRACTICES.map(function () { return [0, 0, 0]; }) };
    for (var i = 0; i < PATIENTS.length; i++) {
      var a = CACHE[study][i], st = 2, m = 0;
      for (var r = 0; r < a.length; r++) if (on[r]) { if (a[r] === 0) { st = 0; break; } if (a[r] === -1) { st = 1; m++; } }
      out.status[i] = st; out.missing[i] = m; out.total[st]++; out.sites[PATIENTS[i].site][st]++;
    }
    return out;
  }
  /* What a rule costs: how many more would fit if this one rule were dropped. */
  function cost(study, on) {
    var base = ask(study, on).total[2];
    return on.map(function (v, r) { if (!v) return 0; var o = on.slice(); o[r] = false; return ask(study, o).total[2] - base; });
  }
  /* What leaves a practice: 1 to 10 is never shown as a number. */
  function shared(n) { return n > 0 && n < 11 ? 'fewer than 11' : n.toLocaleString('en-US'); }

  window.KyloPopulation = { practices: PRACTICES, patients: PATIENTS, studies: STUDIES, ask: ask, cost: cost, shared: shared };
})();

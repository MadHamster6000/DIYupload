#!/usr/bin/env node
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const root = path.resolve(__dirname, '..');

for (const f of ['chart.js', 'apex-nav.js']) {
  cp.execFileSync(process.execPath, ['--check', path.join(root, f)], {stdio: 'pipe'});
}
const C = require(path.join(root, 'chart.js'));
const eq = (a, b, m) => assert.strictEqual(a, b, m + ' (got ' + a + ', expected ' + b + ')');
const T = (iso) => new Date(iso);

// Split: 25% TP100, 25% TP300, 50% kite
for (const [q, a, b, k] of [[4,1,1,2],[8,2,2,4],[16,4,4,8],[20,5,5,10],[1,1,0,0],[2,1,1,0]]) {
  const s = C.splitQty(q);
  eq(s.tp100, a, q + ' tp100'); eq(s.tp300, b, q + ' tp300'); eq(s.kite, k, q + ' kite');
  eq(s.tp100 + s.tp300 + s.kite, q, q + ' sums');
}

// Entry 1: cost, targets, split
let st = C.newState();
let r = C.addEntry(st, '1', '0.20', '16', T('2026-12-01T15:14:00Z'));
assert.ok(r.ok);
eq(r.info.cost, 320, 'cost 16 x 0.20 x 100');
eq(r.info.targets.tp100, 0.4, 'tp100 price'); eq(r.info.targets.tp300, 0.8, 'tp300 price');
eq(r.info.split.tp100, 4, 'tp100 qty'); eq(r.info.split.tp300, 4, 'tp300 qty'); eq(r.info.split.kite, 8, 'kite qty');
eq(C.derive(st).lockedSize, 16, 'block locked to first block');
eq(C.derive(st).lockedCapital, 320, 'open entry locks full cost');
eq(C.derive(st).trades, 1, 'one trade');
assert.ok(!C.canAdd(st, '1'), 'no extra branch before TP');

// Timestamps: entry
eq(st.trees['1'][0].t.entry, '2026-12-01T15:14:00.000Z', 'entry timestamp stored');
eq(C.formatET(st.trees['1'][0].t.entry), '10:14 AM ET', 'ET formatting (EST)');
eq(C.formatET('2026-07-01T18:05:00Z'), '2:05 PM ET', 'ET formatting (EDT)');
assert.ok(/^Tuesday, December 1, 2026$/.test(C.formatDateET(T('2026-12-01T15:14:00Z'))), 'full date ET');

// TP 100% OK: unlock TP300 + Kite, kite count, extra branch, timestamp
assert.ok(C.decide(st, '1', 0, 'tp100', T('2026-12-01T15:30:00Z')));
eq(st.trees['1'][0].t.decision, '2026-12-01T15:30:00.000Z', 'TP100 timestamp');
assert.ok(C.canAdd(st, '1'), 'TP100 unlocks extra branch');
let d = C.derive(st);
eq(d.kitesTriggered, 1, '1 TP100 hit = 1 kite'); eq(d.activeKites, 1, 'active kite');
eq(d.kiteQty, 8, 'kite default remainder 50%');
eq(d.allowed, 3, 'extra trade unlocked');
// capital: kite 8 + unsold tp300 leg 4 = 12 contracts riding
eq(d.lockedCapital, 240, 'capital after TP100 (kite + TP300 leg)');
assert.ok(C.toggle(st, '1', 0, 'tp300', T('2026-12-01T15:45:00Z')));
eq(st.trees['1'][0].t.tp300, '2026-12-01T15:45:00.000Z', 'TP300 timestamp');
eq(C.derive(st).lockedCapital, 160, 'capital after TP300 = kite only (8 x 0.20 x 100)');
assert.ok(C.toggle(st, '1', 0, 'kiteOk', T('2026-12-01T15:46:00Z')));
eq(st.trees['1'][0].t.kite, '2026-12-01T15:46:00.000Z', 'Kite OK timestamp');

// Editable kite remaining + locked capital
assert.ok(C.setKiteRemaining(st, '1', 0, '3'));
eq(C.derive(st).kiteQty, 3, 'kite remaining edited'); eq(C.derive(st).lockedCapital, 60, 'capital follows kite remaining');
assert.ok(!C.setKiteRemaining(st, '1', 0, '-2'), 'negative rejected');
assert.ok(!C.setKiteRemaining(st, '1', 0, 'abc'), 'junk rejected');
assert.ok(C.setKiteRemaining(st, '1', 0, '0'));
eq(C.derive(st).activeKites, 0, 'kite remaining 0 = not active'); eq(C.derive(st).lockedCapital, 0, 'no capital at kite 0');
C.setKiteRemaining(st, '1', 0, '8');

// Block size lock clamps extras
r = C.addEntry(st, '1', '0.30', '20', T('2026-12-01T16:00:00Z'));
assert.ok(r.ok && r.clamped && r.qty === 16, 'extra clamped to first block 16');
eq(st.trees['1'][1].qty, 16, 'stored clamped');
r = C.addEntry(st, '2', '0.25', '8', T('2026-12-01T16:01:00Z'));
assert.ok(r.ok && !r.clamped && r.qty === 8, 'smaller block allowed');
eq(C.label('1', 1), '1B', 'extra label');

// No TP ends branch, no extra generated, counts as trade, zero capital
assert.ok(C.decide(st, '1', 1, 'notp', T('2026-12-01T16:10:00Z')));
eq(st.trees['1'][1].t.decision, '2026-12-01T16:10:00.000Z', 'No TP timestamp');
assert.ok(!C.canAdd(st, '1'), 'No TP: no extra branch');
assert.ok(!C.toggle(st, '1', 1, 'tp300'), 'no TP300 on No TP branch');
assert.ok(!C.decide(st, '1', 1, 'tp100'), 'cannot re-decide');
eq(C.derive(st).trades, 3, 'trades counted');

// Entry 2 independent
let s2 = C.newState();
C.addEntry(s2, '2', '0.10', '8');
C.decide(s2, '2', 0, 'notp');
eq(s2.trees['1'].length, 0, 'entry 1 untouched');
assert.ok(C.canAdd(s2, '1'), 'entry 1 still open'); assert.ok(!C.canAdd(s2, '2'), 'entry 2 ended');
eq(C.derive(s2).lockedSize, 8, 'lock from entry 2 first');
assert.ok(!C.addEntry(s2, '1', '', '8').ok, 'price required');
eq(C.addEntry(s2, '1', '0.2', '0').ok, false, 'zero contracts rejected');
// two TP100 hits = two kites
let s3 = C.newState();
C.addEntry(s3, '1', '0.2', '4'); C.decide(s3, '1', 0, 'tp100');
C.addEntry(s3, '2', '0.2', '4'); C.decide(s3, '2', 0, 'tp100');
eq(C.derive(s3).kitesTriggered, 2, 'two TP100 = two kites'); eq(C.derive(s3).activeKites, 2, 'two active kites');
// undo + persistence
assert.ok(C.undo(s3)); eq(C.derive(s3).kitesTriggered, 1, 'undo reverts last step');
const mem = {}; const store = {getItem: k => mem[k] || null, setItem: (k, v) => { mem[k] = v; }};
C.save(store, s3); eq(C.derive(C.load(store)).kitesTriggered, 1, 'state persists');
assert.ok(C.load({getItem: () => '{bad'}).trees, 'bad storage falls back');

// HTML pages
const pages = ['index.html', 'journal.html', 'reference.html', 'calculator.html', 'chart.html'];
for (const p of pages) {
  const h = fs.readFileSync(path.join(root, p), 'utf8');
  assert.ok(/<a href="chart\.html"[^>]*class="nav-primary[^"]*"[^>]*>🔀 Chart<\/a>/.test(h), p + ' top pill');
  assert.ok(/<a href="chart\.html" data-tab="chart"/.test(h), p + ' bottom tab');
  for (const tag of ['nav', 'main', 'header', 'section', 'script', 'style', 'div']) {
    const o = (h.match(new RegExp('<' + tag + '\\b', 'g')) || []).length;
    const c = (h.match(new RegExp('</' + tag + '>', 'g')) || []).length;
    if (p === 'chart.html' || ['nav', 'main', 'header'].includes(tag)) eq(o, c, p + ' <' + tag + '> balanced');
  }
}
const ch = fs.readFileSync(path.join(root, 'chart.html'), 'utf8');
assert.ok(/class="nav-primary active">🔀 Chart/.test(ch), 'chart pill active');
assert.ok(/<span class="draft">Draft<\/span>/.test(ch), 'Draft badge');
assert.ok(/id="printBtn"[^>]*>🖨️ Print</.test(ch), 'print button');
assert.ok(/id="resetBtn"/.test(ch), 'reset button');
assert.ok(/@page\{size:letter;margin:0\.5in\}/.test(ch), '@page letter');
assert.ok(/@media print/.test(ch), '@media print');
assert.ok(/header\.top,\.tabbar/.test(ch), 'print hides header/tabbar');
assert.ok(/id="printHead"/.test(ch) && /data-print-date/.test(ch), 'print header');
const js = fs.readFileSync(path.join(root, 'chart.js'), 'utf8');
assert.ok(/root\.print\(\)/.test(js) && /apex-chart-state/.test(js), 'print + storage');
const nav = fs.readFileSync(path.join(root, 'apex-nav.js'), 'utf8');
assert.ok(/isChart/.test(nav) && /setTab\('chart'\)/.test(nav) && /'Chart'/.test(nav), 'nav highlights chart');
console.log('All chart tests passed.');

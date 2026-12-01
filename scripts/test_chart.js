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

// ---- Put/Call side, current price, editable timestamps ----
{
  let s = C.newState();
  let r1 = C.addEntry(s, '1', '0.20', '16', new Date('2026-12-01T14:42:00Z'));
  eq(s.trees['1'][0].side, 'call', 'side defaults to call');
  C.addEntry(s, '2', '0.20', '16', new Date('2026-12-01T14:50:00Z'), 'put');
  eq(s.trees['2'][0].side, 'put', 'put stored');
  C.addEntry(s, '2', '0.20', '16', null, 'bogus');   // branch not open: rejected
  C.decide(s, '1', 0, 'tp100', new Date('2026-12-01T15:00:00Z'));

  // current price + kite value
  eq(C.kiteValue(s.trees['1'][0]), null, 'no value without current price');
  assert.ok(C.setCurrentPrice(s, '1', 0, '0.20'));
  eq(C.kiteValue(s.trees['1'][0]), 160, 'kite value = 8 x 0.20 x 100');
  eq(C.derive(s).kiteValue, 160, 'derive kite value');
  C.setKiteRemaining(s, '1', 0, '2');
  eq(C.kiteValue(s.trees['1'][0]), 40, 'kite value follows kite left');
  C.setKiteRemaining(s, '1', 0, '0');
  eq(C.kiteValue(s.trees['1'][0]), null, 'no value at kite 0');
  C.setKiteRemaining(s, '1', 0, '8');
  assert.ok(!C.setCurrentPrice(s, '1', 0, 'abc'), 'junk price rejected');
  assert.ok(!C.setCurrentPrice(s, '2', 0, '0.3'), 'price only on kite (TP100) blocks');
  assert.ok(C.setCurrentPrice(s, '1', 0, ''), 'blank clears'); eq(s.trees['1'][0].curPrice, null, 'cleared');
  C.setCurrentPrice(s, '1', 0, '0.45');

  // editable timestamps
  eq(C.formatET(s.trees['1'][0].t.entry), '9:42 AM ET', 'entry stamp');
  assert.ok(C.setTime(s, '1', 0, 'entry', '9:30 AM ET'));
  eq(C.formatET(s.trees['1'][0].t.entry), '9:30 AM ET', 'entry time edited');
  eq(s.trees['1'][0].t.entry.slice(0, 10), '2026-12-01', 'edit keeps same ET date');
  assert.ok(C.setTime(s, '1', 0, 'decision', '10:15'));
  eq(C.formatET(s.trees['1'][0].t.decision), '10:15 AM ET', '10:15 means morning');
  assert.ok(C.setTime(s, '1', 0, 'decision', '2pm'));  eq(C.formatET(s.trees['1'][0].t.decision), '2:00 PM ET', '2pm');
  assert.ok(C.setTime(s, '1', 0, 'decision', '3:05'));  eq(C.formatET(s.trees['1'][0].t.decision), '3:05 PM ET', 'bare 3:05 = PM');
  assert.ok(C.setTime(s, '1', 0, 'decision', '14:30')); eq(C.formatET(s.trees['1'][0].t.decision), '2:30 PM ET', '24h');
  assert.ok(!C.setTime(s, '1', 0, 'decision', 'soon'), 'junk time rejected');
  assert.ok(!C.setTime(s, '1', 0, 'decision', '13:75'), 'bad minutes rejected');
  assert.ok(!C.setTime(s, '1', 0, 'tp300', '9:45'), 'cannot edit a stamp that does not exist');
  C.toggle(s, '1', 0, 'tp300'); C.toggle(s, '1', 0, 'kiteOk');
  assert.ok(C.setTime(s, '1', 0, 'tp300', '11:11 AM') && C.setTime(s, '1', 0, 'kite', '11:12 AM ET'), 'TP300 / Kite times editable');
  C.decide(s, '2', 0, 'notp');
  assert.ok(C.setTime(s, '2', 0, 'decision', '9:55 AM'), 'No TP time editable');
  eq(C.parseTimeText('9:42 AM ET', '2026-07-01T16:00:00Z').slice(0, 16), '2026-07-01T13:42', 'EDT offset applied');

  // persistence of edits + new fields
  const m2 = {}; const st2 = {getItem: k => m2[k] || null, setItem: (k, v) => { m2[k] = v; }};
  C.save(st2, s);
  const back = C.load(st2);
  eq(C.formatET(back.trees['1'][0].t.entry), '9:30 AM ET', 'edited entry time persisted');
  eq(C.formatET(back.trees['1'][0].t.kite), '11:12 AM ET', 'edited kite time persisted');
  eq(C.formatET(back.trees['2'][0].t.decision), '9:55 AM ET', 'edited No TP time persisted');
  eq(back.trees['1'][0].curPrice, 0.45, 'current price persisted'); eq(back.trees['2'][0].side, 'put', 'side persisted');

  // backwards-compatible saved state (no side / curPrice fields)
  const legacy = {v:1, seq:1, history:[], trees:{'1':[{n:1,qty:8,price:0.2,status:'tp100',tp300:false,kiteOk:false,kiteRemaining:null,t:{entry:'2026-12-01T15:14:00Z',decision:'2026-12-01T15:30:00Z'}}],'2':[]}};
  const lst = {getItem: () => JSON.stringify(legacy)};
  const L = C.load(lst);
  const dl = C.derive(L);
  eq(dl.activeKites, 1, 'legacy state loads'); eq(C.kiteValue(L.trees['1'][0]), null, 'legacy has no kite value');
  assert.ok(C.setCurrentPrice(L, '1', 0, '0.3')); eq(C.kiteValue(L.trees['1'][0]), 120, 'legacy block accepts price (4 x 0.3 x 100)');
}
const ch2 = fs.readFileSync(path.join(root, 'chart.html'), 'utf8');
const js2 = fs.readFileSync(path.join(root, 'chart.js'), 'utf8');
assert.ok(/data-action="side"/.test(js2) && /QQQ Call/.test(js2) && /QQQ Put/.test(js2), 'QQQ call/put toggle');
assert.ok(/side-badge/.test(js2) && /\.side-badge/.test(ch2) && /@media print[\s\S]*side-badge/.test(ch2), 'side badge on screen + print');
assert.ok(/data-cur/.test(js2) && /inputmode="decimal" step="0\.01"/.test(js2) && /placeholder="Now \$"/.test(js2), 'current price input');
assert.ok(/data-ts/.test(js2) && /input\.ts/.test(ch2) && /@media print[\s\S]*input\.ts/.test(ch2), 'editable timestamp inputs + plain print style');
console.log('All chart add-on tests passed.');
console.log('All chart tests passed.');

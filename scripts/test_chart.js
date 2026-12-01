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

// Split: 50% TP100, 25% TP300, 25% kite
for (const [q, a, b, k] of [[4,2,1,1],[8,4,2,2],[16,8,4,4],[20,10,5,5],[1,0,0,1],[2,0,1,1]]) {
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
eq(r.info.split.tp100, 8, 'tp100 qty 50%'); eq(r.info.split.tp300, 4, 'tp300 qty 25%'); eq(r.info.split.kite, 4, 'kite qty 25%');
eq(C.derive(st).lockedSize, 16, 'block locked to first block');
eq(C.derive(st).lockedCapital, -320, 'open entry is -cost');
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
eq(d.kiteQty, 4, 'kite default 25% of 16');
eq(d.allowed, 3, 'extra trade unlocked');
eq(d.lockedCapital, 0, 'capital after TP100 is 0');
assert.ok(C.toggle(st, '1', 0, 'tp300', T('2026-12-01T15:45:00Z')));
eq(st.trees['1'][0].t.tp300, '2026-12-01T15:45:00.000Z', 'TP300 timestamp');
eq(C.derive(st).lockedCapital, 320, 'capital after TP300 is +cost');
assert.ok(C.toggle(st, '1', 0, 'kiteOk', T('2026-12-01T15:46:00Z')));
eq(st.trees['1'][0].t.kite, '2026-12-01T15:46:00.000Z', 'Kite OK timestamp');

// Editable kite remaining + locked capital
assert.ok(C.setKiteRemaining(st, '1', 0, '3'));
eq(C.derive(st).kiteQty, 3, 'kite remaining edited');
eq(C.derive(st).lockedCapital, 320, 'without current price, capital stays +cost');
assert.ok(!C.setKiteRemaining(st, '1', 0, '-2'), 'negative rejected');
assert.ok(!C.setKiteRemaining(st, '1', 0, 'abc'), 'junk rejected');
assert.ok(C.setKiteRemaining(st, '1', 0, '0'));
eq(C.derive(st).activeKites, 0, 'kite remaining 0 = not active');
eq(C.derive(st).lockedCapital, 320, 'TP300 +cost even at kite 0');
C.setKiteRemaining(st, '1', 0, '4');

// Block size lock clamps extras
r = C.addEntry(st, '1', '0.30', '20', T('2026-12-01T16:00:00Z'));
assert.ok(r.ok && r.clamped && r.qty === 16, 'extra clamped to first block 16');
eq(st.trees['1'][1].qty, 16, 'stored clamped');
r = C.addEntry(st, '2', '0.25', '8', T('2026-12-01T16:01:00Z'));
assert.ok(r.ok && !r.clamped && r.qty === 8, 'smaller block allowed');
eq(C.label('1', 1), '1B', 'extra label');

// No TP ends branch, no extra generated, counts as trade, stays -cost
assert.ok(C.decide(st, '1', 1, 'notp', T('2026-12-01T16:10:00Z')));
eq(st.trees['1'][1].t.decision, '2026-12-01T16:10:00.000Z', 'No TP timestamp');
assert.ok(!C.canAdd(st, '1'), 'No TP: no extra branch');
assert.ok(!C.toggle(st, '1', 1, 'tp300'), 'no TP300 on No TP branch');
assert.ok(!C.decide(st, '1', 1, 'tp100'), 'cannot re-decide');
eq(C.derive(st).trades, 3, 'trades counted');
eq(C.derive(st).lockedCapital, -360, 'TP300 +320 + NoTP -480 + open -200');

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
  eq(C.kiteValue(s.trees['1'][0]), 80, 'kite value = 4 x 0.20 x 100');
  eq(C.derive(s).kiteValue, 80, 'derive kite value');
  eq(C.derive(s).lockedCapital, -240, 'TP100 (0)+80 kite plus open entry 2 (-320)');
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
  assert.ok(C.setCurrentPrice(L, '1', 0, '0.3')); eq(C.kiteValue(L.trees['1'][0]), 60, 'legacy block accepts price (2 x 0.3 x 100)');
  eq(C.derive(L).lockedCapital, 60, 'legacy TP100 (0) + kite est');
}
const ch2 = fs.readFileSync(path.join(root, 'chart.html'), 'utf8');
const js2 = fs.readFileSync(path.join(root, 'chart.js'), 'utf8');
assert.ok(/data-action="side"/.test(js2) && /QQQ Call/.test(js2) && /QQQ Put/.test(js2), 'QQQ call/put toggle');
assert.ok(/side-badge/.test(js2) && /\.side-badge/.test(ch2) && /@media print[\s\S]*side-badge/.test(ch2), 'side badge on screen + print');
assert.ok(/data-cur/.test(js2) && /inputmode="decimal" step="0\.01"/.test(js2) && /placeholder="Now \$"/.test(js2), 'current price input');
assert.ok(/data-ts/.test(js2) && /input\.ts/.test(ch2) && /@media print[\s\S]*input\.ts/.test(ch2), 'editable timestamp inputs + plain print style');
assert.ok(/data-bname/.test(js2) && /Trade name \(e\.g\. Dec 1 670 Call\)/.test(js2), 'trade name input');
assert.ok(/\.tname/.test(ch2) && /@media print[\s\S]*tname/.test(ch2), 'trade name print style');
assert.ok(/chart\.js\?v=4/.test(ch2), 'cache-bust chart.js?v=4');
assert.ok(/formatSignedMoney/.test(js2) && /\.tile\.cap \.v\.neg/.test(ch2), 'signed capital colors');

// ---- Per-block names, P&L, undo, No TP price + signed Locked Capital (0.2 × 8 path) ----
{
  // Per-block trade names
  let s = C.newState();
  let added = C.addEntry(s, '1', '0.2', '8', null, 'call', 'December first 670 call');
  assert.ok(added.ok);
  eq(s.trees['1'][0].name, 'December first 670 call', 'name stored on block');
  assert.ok(C.setBlockName(s, '1', 0, 'Dec 1 670 Call'));
  eq(s.trees['1'][0].name, 'Dec 1 670 Call', 'block name edited');
  assert.ok(!C.setBlockName(s, '1', 9, 'x'), 'invalid block rejected');
  C.decide(s, '1', 0, 'tp100');
  C.addEntry(s, '1', '0.25', '8', null, 'put', 'Dec 1 671 Put');
  eq(s.trees['1'][1].name, 'Dec 1 671 Put', 'child block has its own name');
  eq(s.trees['1'][0].name, 'Dec 1 670 Call', 'parent name unchanged');
  const nm = {}; const nst = {getItem: k => nm[k] || null, setItem: (k, v) => { nm[k] = v; }};
  C.save(nst, s);
  const loaded = C.load(nst);
  eq(loaded.trees['1'][0].name, 'Dec 1 670 Call', 'block name 1 persisted');
  eq(loaded.trees['1'][1].name, 'Dec 1 671 Put', 'block name 1B persisted');
  const fresh = C.newState();
  eq((fresh.trees['1'].length), 0, 'Reset Day / new state has no blocks');

  // Backward compat: tree-level names migrate onto first block
  const legacyNames = C.load({getItem: () => JSON.stringify({
    v:1, seq:1, history:[], names:{'1':'December first 670 call','2':''},
    trees:{'1':[{n:1,qty:8,price:0.2,status:'open',tp300:false,kiteOk:false,kiteRemaining:null,t:{entry:'2026-12-01T15:14:00Z'}}],'2':[]}
  })});
  eq(legacyNames.trees['1'][0].name, 'December first 670 call', 'legacy tree name migrates to first block');

  // 0.2 × 8 = 160 path (new state)
  s = C.newState();
  C.addEntry(s, '1', '0.2', '8');
  eq(C.cost(8, 0.2), 160, 'cost 0.2 × 8 × 100');
  eq(C.derive(s).lockedCapital, -160, 'open entry -$160');
  eq(C.formatSignedMoney(-160), '-$160.00', 'format -$160');
  eq(C.capitalTone(-160, 1), 'neg', 'red when negative');
  C.decide(s, '1', 0, 'tp100');
  eq(C.kiteLeft(s.trees['1'][0]), 2, 'Kite left defaults to 2 for 8 contracts');
  eq(C.defaultKite(8), 2, 'default kite 25%');
  eq(C.derive(s).lockedCapital, 0, 'TP 100% OK → $0');
  eq(C.formatSignedMoney(0), '$0.00', 'format $0');
  eq(C.capitalTone(0, 1), 'pos', 'green $0 when trades exist');
  eq(C.capitalTone(0, 0), '', 'muted $0 when no trades');
  C.toggle(s, '1', 0, 'tp300');
  eq(C.derive(s).lockedCapital, 160, 'TP 300% OK → +$160');
  eq(C.formatSignedMoney(160), '+$160.00', 'format +$160');
  eq(C.capitalTone(160, 1), 'pos', 'green when positive');
  C.setCurrentPrice(s, '1', 0, '0.6');
  eq(C.kiteValue(s.trees['1'][0]), 120, '2 × 0.6 × 100 = 120');
  eq(C.derive(s).lockedCapital, 280, 'TP300 +160 + kite est 120 = +$280');
  eq(C.formatSignedMoney(280), '+$280.00', 'format +$280');
  C.toggle(s, '1', 0, 'tp300');
  eq(C.derive(s).lockedCapital, 120, 'TP100 (0) + kite est +120');

  // multi-block summing
  let m = C.newState();
  C.addEntry(m, '1', '0.2', '8');
  C.addEntry(m, '2', '0.2', '8');
  eq(C.derive(m).lockedCapital, -320, 'two open entries -$320');
  C.decide(m, '1', 0, 'tp100');
  eq(C.derive(m).lockedCapital, -160, 'TP100 (0) + open (-160)');
  C.decide(m, '2', 0, 'notp');
  eq(C.derive(m).lockedCapital, -160, 'No TP stays -cost');
  C.toggle(m, '1', 0, 'tp300');
  eq(C.derive(m).lockedCapital, 0, '+160 + NoTP -160 = 0');
  C.setCurrentPrice(m, '1', 0, '0.6');
  eq(C.derive(m).lockedCapital, 120, 'multi: +160 -160 + kite 120');

  let n = C.newState();
  C.addEntry(n, '1', '0.2', '8');
  C.decide(n, '1', 0, 'notp');
  eq(C.derive(n).lockedCapital, -160, 'No TP alone is -cost');
  eq(C.blockLocked(n.trees['1'][0]), -160, 'block P&L matches summary (blank temp)');
  eq(C.noTpPnL(n.trees['1'][0]), -160, 'noTpPnL defaults to -cost');
  assert.ok(C.setNoTpPrice(n, '1', 0, '0.10'));
  eq(n.trees['1'][0].noTpPrice, 0.1, 'temp price stored');
  eq(C.noTpPnL(n.trees['1'][0]), -80, '0.10 vs 0.20 × 8 × 100 = -80');
  eq(C.blockLocked(n.trees['1'][0]), -80, 'block P&L uses temp price');
  eq(C.derive(n).lockedCapital, -80, 'Locked Capital follows No TP temp price');
  eq(C.formatSignedMoney(-80), '-$80.00', 'format -$80');
  assert.ok(C.setNoTpPrice(n, '1', 0, '0.30'));
  eq(C.blockLocked(n.trees['1'][0]), 80, 'temp above entry is profit');
  assert.ok(C.setNoTpPrice(n, '1', 0, '0'));
  eq(C.blockLocked(n.trees['1'][0]), -160, 'temp 0 = full loss');
  assert.ok(C.setNoTpPrice(n, '1', 0, ''));
  eq(n.trees['1'][0].noTpPrice, null, 'blank clears temp price');
  eq(C.derive(n).lockedCapital, -160, 'cleared temp returns to -cost');
  assert.ok(!C.setNoTpPrice(n, '1', 0, 'abc'), 'junk temp rejected');
  assert.ok(!C.setNoTpPrice(n, '1', 0, '-1'), 'negative temp rejected');

  // persist noTpPrice
  const nmem = {}; const nstore = {getItem: k => nmem[k] || null, setItem: (k, v) => { nmem[k] = v; }};
  C.setNoTpPrice(n, '1', 0, '0.10');
  C.save(nstore, n);
  eq(C.load(nstore).trees['1'][0].noTpPrice, 0.1, 'noTpPrice persisted');
  eq(C.derive(C.load(nstore)).lockedCapital, -80, 'loaded No TP P&L is -80');

  // Per-block P&L equals Locked Capital sum
  let p = C.newState();
  C.addEntry(p, '1', '0.2', '8'); // -160 open
  eq(C.blockLocked(p.trees['1'][0]), -160, 'open block P&L -$160');
  C.decide(p, '1', 0, 'tp100');
  eq(C.blockLocked(p.trees['1'][0]), 0, 'TP100 block P&L $0');
  C.setCurrentPrice(p, '1', 0, '0.6');
  eq(C.blockLocked(p.trees['1'][0]), 120, 'TP100 + kite est +$120');
  C.toggle(p, '1', 0, 'tp300');
  eq(C.blockLocked(p.trees['1'][0]), 280, 'TP300 + kite est +$280');
  C.addEntry(p, '2', '0.2', '8');
  C.decide(p, '2', 0, 'notp');
  C.setNoTpPrice(p, '2', 0, '0.10');
  eq(C.blockLocked(p.trees['2'][0]), -80, 'entry 2 No TP P&L -$80');
  eq(C.derive(p).lockedCapital, 200, 'summary = 280 + (-80)');
  eq(C.derive(p).lockedCapital, C.blockLocked(p.trees['1'][0]) + C.blockLocked(p.trees['2'][0]), 'tile equals sum of block P&L');

  // Per-block Undo
  let u = C.newState();
  C.addEntry(u, '1', '0.2', '8');
  assert.ok(C.canUndoBlock(u, '1', 0), 'open block can undo');
  assert.ok(C.undoBlock(u, '1', 0), 'undo open removes block');
  eq(u.trees['1'].length, 0, 'block removed');
  eq(C.derive(u).lockedSize, null, 'block size unlocks when last block removed');
  assert.ok(C.undo(u), 'global undo restores removed block');
  eq(u.trees['1'].length, 1, 'block restored');
  eq(u.trees['1'][0].status, 'open', 'restored as open');

  C.decide(u, '1', 0, 'notp');
  C.setNoTpPrice(u, '1', 0, '0.10');
  assert.ok(C.undoBlock(u, '1', 0), 'undo No TP reverts to open');
  eq(u.trees['1'][0].status, 'open', 'No TP → open');
  eq(u.trees['1'][0].noTpPrice, null, 'temp price cleared');
  assert.ok(!u.trees['1'][0].t.decision, 'No TP timestamp cleared');

  C.decide(u, '1', 0, 'tp100');
  C.toggle(u, '1', 0, 'tp300');
  C.toggle(u, '1', 0, 'kiteOk');
  assert.ok(u.trees['1'][0].t.tp300, 'TP300 stamp present');
  assert.ok(C.undoBlock(u, '1', 0), 'undo TP300');
  eq(u.trees['1'][0].status, 'tp100', 'still TP100');
  eq(u.trees['1'][0].tp300, false, 'TP300 cleared');
  assert.ok(!u.trees['1'][0].t.tp300, 'TP300 timestamp cleared');
  eq(u.trees['1'][0].kiteOk, true, 'Kite OK left intact');

  assert.ok(C.undoBlock(u, '1', 0), 'undo TP100 to open (no children)');
  eq(u.trees['1'][0].status, 'open', 'TP100 → open');
  assert.ok(!u.trees['1'][0].t.decision, 'TP100 timestamp cleared');
  eq(u.trees['1'][0].kiteOk, false, 'kite state cleared');
  eq(u.trees['1'][0].curPrice, null, 'current price cleared');

  // children protect parent TP100
  C.decide(u, '1', 0, 'tp100');
  C.addEntry(u, '1', '0.25', '8', null, 'call', 'Dec 1 671 Call');
  eq(C.canUndoBlock(u, '1', 0), false, 'cannot undo TP100 parent with a child');
  assert.ok(!C.undoBlock(u, '1', 0), 'parent TP100 undo rejected');
  eq(u.trees['1'].length, 2, 'child remains');
  C.toggle(u, '1', 0, 'tp300');
  assert.ok(C.canUndoBlock(u, '1', 0), 'can undo TP300 even with child');
  assert.ok(C.undoBlock(u, '1', 0), 'clears TP300, child stays');
  eq(u.trees['1'][0].tp300, false, 'parent TP300 cleared');
  eq(u.trees['1'].length, 2, 'child still there');
  assert.ok(C.undoBlock(u, '1', 1), 'undo open child removes it');
  eq(u.trees['1'].length, 1, 'child removed');
  assert.ok(C.canUndoBlock(u, '1', 0), 'parent TP100 now undoable');

  // Entry 2 independent of Entry 1 undo
  C.addEntry(u, '2', '0.2', '8');
  C.undoBlock(u, '1', 0);
  eq(u.trees['1'][0].status, 'open', 'tree 1 undone');
  eq(u.trees['2'].length, 1, 'tree 2 untouched');
}

assert.ok(/data-bname/.test(js2) && /undo-block/.test(js2) && /data-notp/.test(js2), 'per-block name, undo, No TP price hooks');
assert.ok(/blk-undo/.test(ch2) && /blk-pnl/.test(ch2) && /@media print[\s\S]*blk-undo/.test(ch2), 'block undo hidden in print');
console.log('All chart add-on tests passed.');
console.log('All chart tests passed.');

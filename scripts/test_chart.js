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

// No TP / SL does not end the block; no extra until remaining hits TP 100%
assert.ok(C.decide(st, '1', 1, 'notp', T('2026-12-01T16:10:00Z')));
eq(st.trees['1'][1].status, 'sl', 'No TP enters SL mode');
eq(st.trees['1'][1].t.sl, '2026-12-01T16:10:00.000Z', 'SL timestamp');
assert.ok(!C.canAdd(st, '1'), 'SL: no extra branch until TP 100%');
assert.ok(!C.toggle(st, '1', 1, 'tp300'), 'no TP300 until TP 100%');
eq(C.derive(st).trades, 3, 'trades counted');
eq(C.derive(st).lockedCapital, -360, 'TP300 +320 + SL-open -480 + open -200');

// Entry 2 independent
let s2 = C.newState();
C.addEntry(s2, '2', '0.10', '8');
C.decide(s2, '2', 0, 'notp');
eq(s2.trees['1'].length, 0, 'entry 1 untouched');
assert.ok(C.canAdd(s2, '1'), 'entry 1 still open'); assert.ok(!C.canAdd(s2, '2'), 'SL does not unlock extra');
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
  assert.ok(C.setTime(s, '2', 0, 'sl', '9:55 AM'), 'SL time editable');
  eq(C.parseTimeText('9:42 AM ET', '2026-07-01T16:00:00Z').slice(0, 16), '2026-07-01T13:42', 'EDT offset applied');

  // persistence of edits + new fields
  const m2 = {}; const st2 = {getItem: k => m2[k] || null, setItem: (k, v) => { m2[k] = v; }};
  C.save(st2, s);
  const back = C.load(st2);
  eq(C.formatET(back.trees['1'][0].t.entry), '9:30 AM ET', 'edited entry time persisted');
  eq(C.formatET(back.trees['1'][0].t.kite), '11:12 AM ET', 'edited kite time persisted');
  eq(C.formatET(back.trees['2'][0].t.sl), '9:55 AM ET', 'edited SL time persisted');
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
assert.ok(/chart\.js\?v=6/.test(ch2), 'cache-bust chart.js?v=6');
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
  eq(C.derive(m).lockedCapital, -160, 'SL-open with no slQty stays -cost');
  C.toggle(m, '1', 0, 'tp300');
  eq(C.derive(m).lockedCapital, 0, '+160 + SL-open -160 = 0');
  C.setCurrentPrice(m, '1', 0, '0.6');
  eq(C.derive(m).lockedCapital, 120, 'multi: +160 -160 + kite 120');

  // Per-block P&L equals Locked Capital sum (pure TP + full SL)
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
  C.setSlQty(p, '2', 0, '8');
  C.setSlPrice(p, '2', 0, '0.10');
  eq(C.blockLocked(p.trees['2'][0]), -80, 'entry 2 full SL P&L -$80');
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
  C.setSlPrice(u, '1', 0, '0.10');
  C.setSlQty(u, '1', 0, '4');
  assert.ok(C.undoBlock(u, '1', 0), 'undo SL reverts to open');
  eq(u.trees['1'][0].status, 'open', 'SL → open');
  eq(u.trees['1'][0].sl, false, 'sl flag cleared');
  eq(u.trees['1'][0].slPrice, null, 'sl price cleared');
  assert.ok(!u.trees['1'][0].t.sl, 'SL timestamp cleared');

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

assert.ok(/data-bname/.test(js2) && /undo-block/.test(js2) && /data-slpx/.test(js2) && /data-slqty/.test(js2) && /data-dead/.test(js2), 'per-block name, undo, SL and Dead hooks');
assert.ok(/blk-undo/.test(ch2) && /blk-pnl/.test(ch2) && /@media print[\s\S]*blk-undo/.test(ch2), 'block undo hidden in print');
assert.ok(/No TP \/ SL/.test(js2) && /Now: '/.test(js2), 'No TP / SL button and Now left label');

// ---- 3 cases: Pure TP, Partial SL then TP, Partial SL then Dead ----
{
  // Case 1 — Pure TP (unchanged)
  let a = C.newState();
  C.addEntry(a, '1', '0.2', '8');
  eq(C.blockLocked(a.trees['1'][0]), -160, 'case1 open -$160');
  C.decide(a, '1', 0, 'tp100');
  eq(C.blockLocked(a.trees['1'][0]), 0, 'case1 TP100 $0');
  eq(C.kiteLeft(a.trees['1'][0]), 2, 'case1 kite left 2');
  assert.ok(C.canAdd(a, '1'), 'case1 unlocks child');
  C.toggle(a, '1', 0, 'tp300');
  eq(C.blockLocked(a.trees['1'][0]), 160, 'case1 TP300 +$160');
  C.setCurrentPrice(a, '1', 0, '0.6');
  eq(C.blockLocked(a.trees['1'][0]), 280, 'case1 +160 + kite 120 = +$280');

  // Case 2 — Partial SL then TP
  let b = C.newState();
  C.addEntry(b, '1', '0.2', '8');
  assert.ok(C.decide(b, '1', 0, 'notp'));
  eq(b.trees['1'][0].status, 'sl', 'case2 enters SL, does not end');
  eq(C.remQty(b.trees['1'][0]), 8, 'case2 Now: 8 left before slQty');
  assert.ok(!C.canAdd(b, '1'), 'case2 no child yet');
  assert.ok(C.setSlPrice(b, '1', 0, '0.07'));
  assert.ok(C.setSlQty(b, '1', 0, '4'));
  eq(C.slQtyOf(b.trees['1'][0]), 4, 'case2 sl qty 4');
  eq(C.remQty(b.trees['1'][0]), 4, 'case2 Now: 4 left');
  eq(C.slPnl(b.trees['1'][0]), -52, 'case2 slPnl 4×(0.07-0.20)×100=-52');
  eq(C.blockLocked(b.trees['1'][0]), -132, 'case2 SL-open -52 + rem -80');
  assert.ok(!C.setSlQty(b, '1', 0, '-1'), 'negative slQty rejected');
  assert.ok(C.setSlQty(b, '1', 0, '99'));
  eq(C.slQtyOf(b.trees['1'][0]), 8, 'slQty clamped to qty');
  C.setSlQty(b, '1', 0, '4');
  assert.ok(C.decide(b, '1', 0, 'tp100'), 'case2 TP100 on remaining');
  eq(C.workingQty(b.trees['1'][0]), 4, 'TP split uses remQty 4');
  eq(C.kiteLeft(b.trees['1'][0]), 1, 'kite left defaults to 25% of rem 4');
  eq(C.splitQty(4).tp100, 2, 'rem split 50/25/25');
  eq(C.blockLocked(b.trees['1'][0]), -52, 'case2 TP100 remPnl 0 + sl -52');
  assert.ok(C.canAdd(b, '1'), 'case2 TP100 unlocks child');
  const child = C.addEntry(b, '1', '0.25', '8', null, 'put', 'Dec 1 671 Put');
  assert.ok(child.ok, 'child block added');
  C.toggle(b, '1', 0, 'tp300');
  eq(C.remPnl(b.trees['1'][0]), 80, 'case2 remPnl +rem cost 80');
  eq(C.blockLocked(b.trees['1'][0]), 28, 'case2 TP300 -52+80=+28');
  C.setCurrentPrice(b, '1', 0, '0.6');
  eq(C.kiteValue(b.trees['1'][0]), 60, 'case2 kite 1×0.6×100');
  eq(C.blockLocked(b.trees['1'][0]), 88, 'case2 +28 + kite 60 = +88');
  eq(C.derive(b).lockedCapital, C.blockLocked(b.trees['1'][0]) + C.blockLocked(b.trees['1'][1]), 'case2 tile sums parent+child');

  // persist SL + kite after TP
  const smem = {}; const sstore = {getItem: k => smem[k] || null, setItem: (k, v) => { smem[k] = v; }};
  C.save(sstore, b);
  const b2 = C.load(sstore);
  eq(b2.trees['1'][0].slQty, 4, 'slQty persisted');
  eq(b2.trees['1'][0].slPrice, 0.07, 'slPrice persisted');
  eq(C.blockLocked(b2.trees['1'][0]), 88, 'loaded case2 P&L');

  // Case 3 — Partial SL then Dead
  let d = C.newState();
  C.addEntry(d, '1', '0.2', '8');
  C.decide(d, '1', 0, 'notp');
  C.setSlPrice(d, '1', 0, '0.07');
  C.setSlQty(d, '1', 0, '4');
  assert.ok(C.decide(d, '1', 0, 'dead', T('2026-12-01T16:40:00Z')));
  eq(d.trees['1'][0].status, 'dead', 'case3 dead');
  eq(d.trees['1'][0].t.dead, '2026-12-01T16:40:00.000Z', 'dead timestamp');
  eq(C.blockLocked(d.trees['1'][0]), -132, 'case3 blank Close $ = sl-52 + rem-80');
  assert.ok(C.setDeadPrice(d, '1', 0, '0.05'));
  eq(C.remPnl(d.trees['1'][0]), -60, 'case3 rem 4×(0.05-0.20)×100=-60');
  eq(C.blockLocked(d.trees['1'][0]), -112, 'case3 total -52-60=-112');
  assert.ok(!C.canAdd(d, '1'), 'dead does not unlock child');
  assert.ok(C.setTime(d, '1', 0, 'dead', '3:45 PM ET'));
  eq(C.formatET(d.trees['1'][0].t.dead), '3:45 PM ET', 'dead time editable');
  assert.ok(C.setDeadPrice(d, '1', 0, ''));
  eq(C.blockLocked(d.trees['1'][0]), -132, 'blank Close $ back to -rem cost');
  assert.ok(!C.setDeadPrice(d, '1', 0, 'abc'), 'junk close rejected');

  // Full SL: rem 0, hide TP/Dead
  let f = C.newState();
  C.addEntry(f, '1', '0.2', '8');
  C.decide(f, '1', 0, 'notp');
  C.setSlQty(f, '1', 0, '8');
  C.setSlPrice(f, '1', 0, '0.10');
  eq(C.remQty(f.trees['1'][0]), 0, 'full SL Now: 0 left');
  eq(C.blockLocked(f.trees['1'][0]), -80, 'full SL 8×(0.10-0.20)×100=-80');
  assert.ok(!C.decide(f, '1', 0, 'tp100'), 'no TP100 when rem 0');
  assert.ok(!C.decide(f, '1', 0, 'dead'), 'no Dead when rem 0');
  assert.ok(!C.canAdd(f, '1'), 'full SL does not unlock child');
  C.setSlPrice(f, '1', 0, '');
  eq(C.blockLocked(f.trees['1'][0]), -160, 'full SL blank price = -cost');

  // Migrate old notp / noTpPrice
  const legacyNotp = {v:1, seq:1, history:[], names:{'1':'','2':''}, trees:{'1':[{n:1,qty:8,price:0.2,status:'notp',noTpPrice:0.1,tp300:false,kiteOk:false,kiteRemaining:null,t:{entry:'2026-12-01T15:14:00Z',decision:'2026-12-01T16:10:00Z'}}],'2':[]}};
  const Ln = C.load({getItem: () => JSON.stringify(legacyNotp)});
  eq(Ln.trees['1'][0].status, 'sl', 'legacy notp → sl');
  eq(Ln.trees['1'][0].slQty, 8, 'legacy full slQty');
  eq(Ln.trees['1'][0].slPrice, 0.1, 'legacy slPrice from noTpPrice');
  eq(C.blockLocked(Ln.trees['1'][0]), -80, 'legacy P&L -80');
  eq(C.formatET(Ln.trees['1'][0].t.sl), '11:10 AM ET', 'legacy decision stamp copied to sl');

  // Per-block Undo across SL / TP / Dead
  let u3 = C.newState();
  C.addEntry(u3, '1', '0.2', '8');
  C.decide(u3, '1', 0, 'notp');
  C.setSlPrice(u3, '1', 0, '0.07'); C.setSlQty(u3, '1', 0, '4');
  C.decide(u3, '1', 0, 'dead');
  assert.ok(C.undoBlock(u3, '1', 0), 'Dead → SL-open');
  eq(u3.trees['1'][0].status, 'sl', 'undone dead is sl');
  assert.ok(!u3.trees['1'][0].t.dead, 'dead stamp cleared');
  C.decide(u3, '1', 0, 'tp100');
  C.toggle(u3, '1', 0, 'tp300');
  assert.ok(C.undoBlock(u3, '1', 0), 'TP300 → TP100');
  eq(u3.trees['1'][0].status, 'tp100', 'still tp100');
  eq(u3.trees['1'][0].tp300, false, 'tp300 cleared');
  assert.ok(C.undoBlock(u3, '1', 0), 'TP100 → SL-open (SL exists)');
  eq(u3.trees['1'][0].status, 'sl', 'back to sl');
  eq(u3.trees['1'][0].slQty, 4, 'sl qty kept');
  assert.ok(!u3.trees['1'][0].t.decision, 'tp100 stamp cleared');
  assert.ok(C.undoBlock(u3, '1', 0), 'SL → open');
  eq(u3.trees['1'][0].status, 'open', 'back to open');
  eq(u3.trees['1'][0].sl, false, 'sl cleared');
  assert.ok(C.undoBlock(u3, '1', 0), 'open → removed');
  eq(u3.trees['1'].length, 0, 'removed');
  assert.ok(C.undo(u3), 'global undo restores');
}

// ---- Manual TP split override, runner exits (SL / sell remaining), finished ----
{
  const mk = (qty, price) => {
    const s = C.newState();
    C.addEntry(s, '1', price || '0.25', qty);
    C.decide(s, '1', 0, 'tp100', T('2026-12-01T15:30:00Z'));
    return s;
  };
  const blk = (s) => s.trees['1'][0];

  // default stays 50/25/25 and P&L unchanged
  let m = mk('8');
  eq(C.effSplit(blk(m)).tp100, 4, 'preset tp100'); eq(C.effSplit(blk(m)).kite, 2, 'preset kite');
  assert.ok(!C.hasSplitOverride(blk(m)), 'no override by default');
  eq(C.blockLocked(blk(m)), 0, 'default capital 0 after TP100');
  C.toggle(m, '1', 0, 'tp300');
  eq(C.blockLocked(blk(m)), 200, 'default +cost after TP300');

  // override: sold all 8 at TP100 -> kite 0, P&L = 8 x 0.50 x 100 - cost 200 = +200
  m = mk('8');
  let o = C.setSplitOverride(m, '1', 0, '8', '');
  assert.ok(o.ok, 'override ok');
  eq(C.effSplit(blk(m)).tp100, 8, 'all 8 sold at TP100'); eq(C.effSplit(blk(m)).tp300, 0, 'tp300 0'); eq(C.effSplit(blk(m)).kite, 0, 'kite 0');
  eq(C.kiteLeft(blk(m)), 0, 'kite left follows override');
  eq(C.derive(m).activeKites, 0, 'no active kite');
  eq(C.derive(m).kiteQty, 0, 'no kite qty');
  eq(C.blockLocked(blk(m)), 200, 'P&L = proceeds 400 - cost 200');
  assert.ok(C.canAdd(m, '1'), 'still unlocks next entry');
  eq(C.derive(m).allowed, 3, 'allowed unchanged');

  // sold half at tp100 only (4), tp300 follows preset, kite remainder
  m = mk('8');
  C.setSplitOverride(m, '1', 0, '4', '');
  eq(C.effSplit(blk(m)).tp300, 2, 'tp300 preset when unset'); eq(C.effSplit(blk(m)).kite, 2, 'kite remainder');
  eq(C.blockLocked(blk(m)), 0, '4 x 0.5 = 200 = cost');
  C.setSplitOverride(m, '1', 0, '3', '1');
  eq(C.effSplit(blk(m)).kite, 4, 'kite = 8-3-1');
  eq(C.blockLocked(blk(m)), -50, '3 x 0.5 x 100 = 150 - 200');
  C.toggle(m, '1', 0, 'tp300');
  eq(C.blockLocked(blk(m)), 50, '+ 1 x 1.00 x 100 at TP300');
  C.setCurrentPrice(m, '1', 0, '0.80');
  eq(C.blockLocked(blk(m)), 370, '+ kite 4 x 0.80 x 100 = 320');

  // validation
  m = mk('8');
  assert.ok(!C.setSplitOverride(m, '1', 0, '-1', '').ok, 'negative rejected');
  assert.ok(!C.setSplitOverride(m, '1', 0, '2.5', '').ok, 'decimal rejected');
  assert.ok(!C.setSplitOverride(m, '1', 0, 'abc', '').ok, 'text rejected');
  assert.ok(!C.setSplitOverride(m, '1', 0, '9', '').ok, 'more than qty rejected');
  assert.ok(!C.setSplitOverride(m, '1', 0, '6', '3').ok, 'total over qty rejected');
  assert.ok(C.setSplitOverride(m, '1', 0, '6', '2').ok, 'total == qty ok');
  eq(C.effSplit(blk(m)).kite, 0, 'kite 0 when fully assigned');
  assert.ok(!C.hasSplitOverride(mk('8').trees['1'][0]), 'untouched = preset');
  assert.ok(C.setSplitOverride(m, '1', 0, '0', '0').ok, 'zeros ok');
  eq(C.effSplit(blk(m)).kite, 8, 'zeros = everything is kite');
  // clearing falls back to preset
  assert.ok(C.setSplitOverride(m, '1', 0, '', '').ok, 'clear ok');
  assert.ok(!C.hasSplitOverride(blk(m)), 'cleared');
  eq(C.effSplit(blk(m)).tp100, 4, 'back to preset'); eq(C.blockLocked(blk(m)), 0, 'back to preset P&L');
  // only on TP100 entries
  const ms = C.newState(); C.addEntry(ms, '1', '0.25', '8');
  assert.ok(!C.setSplitOverride(ms, '1', 0, '4', '').ok, 'not before TP100');
  // override after SL'd portion uses working qty
  const ms2 = C.newState(); C.addEntry(ms2, '1', '0.25', '8');
  C.decide(ms2, '1', 0, 'notp'); C.setSlQty(ms2, '1', 0, '4'); C.setSlPrice(ms2, '1', 0, '0.10');
  C.decide(ms2, '1', 0, 'tp100');
  assert.ok(!C.setSplitOverride(ms2, '1', 0, '5', '').ok, 'limited to remaining 4');
  assert.ok(C.setSplitOverride(ms2, '1', 0, '4', '').ok, 'all remaining 4');

  // SL on the runner: partial then rest -> finished
  m = mk('8');                 // kite 2
  eq(C.kiteLeft(blk(m)), 2, 'kite 2');
  assert.ok(!C.addExit(m, '1', 0, 'sl', '', '1').ok, 'price required');
  assert.ok(!C.addExit(m, '1', 0, 'sl', '0.1', '3').ok, 'cannot exceed left');
  assert.ok(!C.addExit(m, '1', 0, 'sl', '-1', '1').ok, 'negative price');
  assert.ok(!C.addExit(m, '1', 0, 'sl', '0.1', '0').ok, 'zero qty');
  let x = C.addExit(m, '1', 0, 'sl', '0.15', '1', T('2026-12-01T16:00:00Z'));
  assert.ok(x.ok); eq(x.left, 1, '1 still left'); assert.ok(!x.finished, 'not finished');
  eq(C.kiteLeft(blk(m)), 1, 'kite left 1'); eq(C.derive(m).kiteQty, 1, 'derive kiteQty 1');
  eq(blk(m).done, false, 'not done');
  eq(C.blockLocked(blk(m)), 15, 'P&L = 1 x 0.15 x 100');
  eq(C.exitsOf(blk(m))[0].kind, 'sl', 'recorded as SL');
  assert.ok(C.canAdd(m, '1'), 'chain still unlocked');
  eq(blk(m).status, 'tp100', 'status unchanged (unlock logic intact)');
  x = C.addExit(m, '1', 0, 'sell', '0.60', '', T('2026-12-01T16:30:00Z'));   // blank qty = all remaining
  assert.ok(x.ok && x.finished, 'last one sold = finished');
  eq(blk(m).done, true, 'trade marked finished'); eq(blk(m).t.done, '2026-12-01T16:30:00.000Z', 'finish stamp');
  eq(C.kiteLeft(blk(m)), 0, 'none left'); eq(C.derive(m).activeKites, 0, 'no active kite');
  eq(C.blockLocked(blk(m)), 75, '15 + 0.60 x 100');
  assert.ok(!C.addExit(m, '1', 0, 'sell', '1', '1').ok, 'nothing left to sell');
  assert.ok(C.canAdd(m, '1'), 'still unlocks next entry after finished');
  eq(C.derive(m).tp100Hits, 1, 'TP100 hit still counted');
  // Sell remaining partial: 1 of 2 -> 1 shown
  m = mk('8');
  x = C.addExit(m, '1', 0, 'sell', '0.80', '1');
  eq(C.kiteLeft(blk(m)), 1, 'sell 1 of 2 -> 1 left'); eq(blk(m).done, false, 'not finished');
  // editing Kite left after an exit shows what was typed
  C.setKiteRemaining(m, '1', 0, '5'); eq(C.kiteLeft(blk(m)), 5, 'typed kite left is what is left now');
  // exit + override combos
  m = mk('8'); C.setSplitOverride(m, '1', 0, '4', '2'); C.addExit(m, '1', 0, 'sell', '1.00', '1');
  eq(C.kiteLeft(blk(m)), 1, 'kite 2 - 1');
  assert.ok(!C.setSplitOverride(m, '1', 0, '8', '').ok, 'cannot shrink kite below what was already sold');
  assert.ok(!C.setSplitOverride(m, '1', 0, '6', '').ok, 'would leave kite 0, trade not finished -> rejected');
  assert.ok(!C.setSplitOverride(m, '1', 0, '5', '').ok, 'kite 1 would already be fully sold -> rejected');
  assert.ok(C.setSplitOverride(m, '1', 0, '4', '').ok, 'kite 2 > 1 sold ok');
  eq(C.kiteLeft(blk(m)), 1, 'kite 2 - 1 exit');

  // undo: global and per-block
  m = mk('8'); C.addExit(m, '1', 0, 'sell', '0.80', '2');
  eq(blk(m).done, true, 'finished');
  assert.ok(C.canUndoBlock(m, '1', 0), 'can undo exit');
  assert.ok(C.undoBlock(m, '1', 0), 'undo last exit');
  eq(blk(m).done, false, 'no longer finished'); eq(C.kiteLeft(blk(m)), 2, 'kite restored'); eq(C.exitsOf(blk(m)).length, 0, 'exit removed');
  C.addExit(m, '1', 0, 'sl', '0.1', '1');
  assert.ok(C.undo(m), 'global undo'); eq(C.exitsOf(blk(m)).length, 0, 'global undo removes exit');
  // reverting TP100 clears override/exits
  m = mk('8'); C.setSplitOverride(m, '1', 0, '8', ''); assert.ok(C.undoBlock(m, '1', 0), 'back to open');
  eq(blk(m).status, 'open', 'open'); eq(blk(m).split, null, 'override cleared');

  // persistence round trip + old saved state (no split/exits/done fields)
  m = mk('8'); C.setSplitOverride(m, '1', 0, '6', '1'); C.addExit(m, '1', 0, 'sl', '0.1', '1');
  let store = {}; C.save({setItem: (k, v) => { store[k] = v; }}, m);
  const back = C.load({getItem: (k) => store[k]});
  eq(C.effSplit(back.trees['1'][0]).tp100, 6, 'override persisted'); eq(C.kiteLeft(back.trees['1'][0]), 0, 'exit persisted: kite 1 - 1');
  eq(back.trees['1'][0].done, true, 'done persisted');
  eq(C.blockLocked(back.trees['1'][0]), C.blockLocked(m.trees['1'][0]), 'P&L same after reload');
  const oldSaved = {v:1, seq:1, history:[], names:{'1':'','2':''}, trees:{'1':[{n:1,qty:8,price:0.25,side:'call',status:'tp100',name:'',sl:false,slPrice:null,slQty:null,deadPrice:null,tp300:true,kiteOk:true,kiteRemaining:1,curPrice:0.9,noTpPrice:null,t:{entry:'2026-12-01T15:14:00Z',decision:'2026-12-01T15:30:00Z'}}],'2':[]}};
  const lo = C.load({getItem: () => JSON.stringify(oldSaved)});
  const ob = lo.trees['1'][0];
  eq(ob.split, null, 'old state: no override'); eq(C.exitsOf(ob).length, 0, 'old state: no exits'); eq(ob.done, false, 'old state: not done');
  eq(C.kiteLeft(ob), 1, 'old state kite left'); eq(C.blockLocked(ob), 290, 'old state P&L = 200 + 1 x 0.9 x 100');
  eq(C.derive(lo).allowed, 3, 'old state allowed');
  // blocks missing the new fields entirely (not via load) still work
  delete ob.exits; delete ob.done; delete ob.split;
  eq(C.kiteLeft(ob), 1, 'no fields: kite left'); assert.ok(C.addExit(lo, '1', 0, 'sell', '1', '1').ok, 'exit works on old block');
  eq(lo.trees['1'][0].done, true, 'finished');
}

// ---- Rendering + click/change flow through the real UI code (stub DOM) ----
{
  const vm = require('vm');
  const listeners = {};
  const els = {};
  const stubEl = (id) => els[id] || (els[id] = {id, innerHTML: '', textContent: '', hidden: false, disabled: false,
    classList: {toggle() {}}, style: {}, addEventListener(t, f) { (listeners[id] = listeners[id] || {})[t] = f; },
    querySelector() { return {textContent: ''}; }});
  let store = {};
  const sandbox = {
    console, Intl, Date, JSON, Math, String, Number, isFinite, parseInt, setTimeout, clearTimeout,
    localStorage: {getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; }},
    addEventListener() {}, print() {}, confirm: () => true,
    document: {readyState: 'complete', getElementById: stubEl, querySelector: () => null, addEventListener() {}}
  };
  sandbox.window = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(root, 'chart.js'), 'utf8'), sandbox);
  const tc = els.trees;
  assert.ok(tc && tc.innerHTML.includes('Entry 1'), 'initial render');
  // seed state via storage then reload through the code path
  const s = C.newState(); C.addEntry(s, '1', '0.25', '8'); C.decide(s, '1', 0, 'tp100');
  store['apex-chart-state'] = JSON.stringify(s);
  vm.runInNewContext(fs.readFileSync(path.join(root, 'chart.js'), 'utf8'), sandbox);
  let html = els.trees.innerHTML;
  for (const needle of ['data-split100', 'data-split300', 'Preset 50/25/25', 'data-action="exit-sl"', 'data-action="exit-sell"', '>SL<', 'Sell remaining', 'data-expx', 'data-exqty', 'Kite · OK', 'TP 300% · OK'])
    assert.ok(html.includes(needle), 'render has ' + needle);
  // click "Sell remaining" with price 0.8, qty 1 via the click handler
  const stage = {querySelector: (sel) => sel.includes('expx') ? {value: '0.8'} : {value: '1'}};
  const mkBtn = (a) => ({getAttribute: (n) => ({'data-action': a, 'data-t': '1', 'data-i': '0'})[n], closest: (sel) => sel === '.stage' ? stage : null});
  const click = (a) => listeners.trees.click({target: {closest: (sel) => sel.startsWith('button[data-action]') ? mkBtn(a) : null}});
  click('exit-sell');
  let saved = JSON.parse(store['apex-chart-state']).trees['1'][0];
  eq(saved.exits.length, 1, 'click recorded exit'); eq(saved.exits[0].qty, 1, 'qty 1');
  assert.ok(els.trees.innerHTML.includes('Sold 1 × $0.80'), 'exit line rendered');
  assert.ok(!els.trees.innerHTML.includes('Finished'), 'not finished yet');
  click('exit-sl');   // stage qty stub is still "1" -> sells the last one
  saved = JSON.parse(store['apex-chart-state']).trees['1'][0];
  eq(saved.done, true, 'finished through UI');
  html = els.trees.innerHTML;
  assert.ok(html.includes('✓ Finished'), 'finished badge'); assert.ok(!html.includes('data-action="exit-sell"'), 'exit buttons hidden when finished');
  // manual split through change handler
  const row = {querySelector: (sel) => sel.includes('100') ? {value: '8'} : {value: ''}};
  const sin = {getAttribute: (n) => ({'data-t': '1', 'data-i': '0'})[n], closest: (sel) => sel.startsWith('input[data-split') ? sin : sel === '.split-row' ? row : null};
  const s2 = C.newState(); C.addEntry(s2, '1', '0.25', '8'); C.decide(s2, '1', 0, 'tp100');
  store['apex-chart-state'] = JSON.stringify(s2);
  vm.runInNewContext(fs.readFileSync(path.join(root, 'chart.js'), 'utf8'), sandbox);
  listeners.trees.change({target: {closest: (sel) => sel.startsWith('input[data-split') ? sin : null}});
  saved = JSON.parse(store['apex-chart-state']).trees['1'][0];
  eq(saved.split.tp100, 8, 'manual split saved through UI');
  assert.ok(els.trees.innerHTML.includes('Manual · kite 0'), 'manual note rendered');
}

// ---- Runner re-tap after SL/TP partial, strike call/put autocomplete ----
{
  const name = C.completeOptionName;
  eq(name('670', 'call'), 'QQQ 670 call', 'bare strike + call');
  eq(name('670.5', 'put'), 'QQQ 670.5 put', 'half strike + put');
  eq(name('  670  ', 'call'), 'QQQ 670 call', 'trimmed strike');
  eq(name('QQQ 670 call', 'call'), 'QQQ 670 call', 'already complete, no double');
  eq(name('QQQ 670 call', 'put'), 'QQQ 670 put', 'swap call to put');
  eq(name('QQQ 670 put', 'call'), 'QQQ 670 call', 'swap put to call');
  eq(name('QQQ 670', 'put'), 'QQQ 670 put', 'QQQ + strike, no side word');
  eq(name('670 call', 'put'), 'QQQ 670 put', 'strike + word, no QQQ');
  eq(name('670c', 'call'), 'QQQ 670 call', '670c shorthand');
  eq(name('QQQ 670 CALL', 'put'), 'QQQ 670 put', 'uppercase normalized');
  eq(name('', 'call'), '', 'empty stays empty');
  eq(name('Dec 1 670 Call', 'put'), 'Dec 1 670 put', 'swap word in free text, no double');
  eq(name('my note', 'call'), 'my note', 'non-strike text left alone');

  // 8 contracts, SL 4, 4 left as runner
  let s = C.newState();
  C.addEntry(s, '1', '0.20', '8');
  C.decide(s, '1', 0, 'notp');
  C.setSlPrice(s, '1', 0, '0.10');
  C.setSlQty(s, '1', 0, '4');
  eq(C.remQty(s.trees['1'][0]), 4, 'after first SL: 4 left');
  eq(C.blockLocked(s.trees['1'][0]), -120, 'SL 4 @ 0.10 = -40 + rem -80');
  assert.ok(!C.addExit(s, '1', 0, 'tp', '', '4').ok, 'exit price required on SL runner');
  assert.ok(!C.setRunnerQty(s, '1', 0, 'abc').ok, 'junk runner qty rejected');
  let arm = C.setRunnerQty(s, '1', 0, '4');
  assert.ok(arm.ok && arm.qty === 4, 'arm default 4');
  eq(s.trees['1'][0].runnerQty, 4, 'runnerQty stored');
  arm = C.setRunnerQty(s, '1', 0, '99');
  eq(arm.qty, 4, 'runner qty capped at N left');
  arm = C.setRunnerQty(s, '1', 0, '');
  eq(arm.qty, 4, 'blank Enter uses all left');
  let x = C.addExit(s, '1', 0, 'tp', '0.40', '2', T('2026-12-01T16:00:00Z'));
  assert.ok(x.ok && x.qty === 2 && x.left === 2 && !x.finished, 'TP 2 of 4 left');
  eq(C.remQty(s.trees['1'][0]), 2, 'Now: 2 left after partial TP');
  eq(s.trees['1'][0].exits[0].phase, 'runner', 'SL-state exit tagged runner');
  eq(s.trees['1'][0].exits[0].kind, 'tp', 'kind tp');
  eq(s.trees['1'][0].runnerQty, null, 'disarmed after exit');
  eq(s.trees['1'][0].done, false, 'not finished yet');
  // P&L: sl -40 + TP 2×0.40×100=80 + rem 2 locked -40 = 0
  eq(C.blockLocked(s.trees['1'][0]), 0, 'partial runner TP counted in P&L');
  assert.ok(!C.canAdd(s, '1'), 'runner TP does not unlock extra branch');

  C.setRunnerQty(s, '1', 0, '2');
  x = C.addExit(s, '1', 0, 'sl', '0.05', '', T('2026-12-01T16:10:00Z')); // blank qty = all left
  assert.ok(x.ok && x.finished && x.left === 0, 'selling last runner finishes');
  eq(s.trees['1'][0].done, true, 'done true');
  eq(C.remQty(s.trees['1'][0]), 0, 'none left');
  // sl -40 + TP 80 + SL 2×0.05×100=10 = +50
  eq(C.blockLocked(s.trees['1'][0]), 50, 'finished runner P&L');
  assert.ok(!C.addExit(s, '1', 0, 'sl', '0.1', '1').ok, 'nothing left after finish');

  assert.ok(C.undoBlock(s, '1', 0), 'undo last runner SL');
  eq(s.trees['1'][0].done, false, 'undo clears finished');
  eq(C.remQty(s.trees['1'][0]), 2, '2 left restored');
  assert.ok(C.undoBlock(s, '1', 0), 'undo runner TP');
  eq(C.remQty(s.trees['1'][0]), 4, 'back to 4 left');
  eq(C.exitsOf(s.trees['1'][0]).length, 0, 'runner exits cleared');
  assert.ok(C.undoBlock(s, '1', 0), 'undo first SL back to open');
  eq(s.trees['1'][0].status, 'open', 'open after undoing SL');

  // After a TP 100% partial, remaining kite is still actionable (existing addExit path)
  s = C.newState();
  C.addEntry(s, '1', '0.20', '8');
  C.decide(s, '1', 0, 'tp100');
  eq(C.kiteLeft(s.trees['1'][0]), 2, 'kite 2 of 8');
  x = C.addExit(s, '1', 0, 'sell', '0.80', '1');
  assert.ok(x.ok && x.left === 1 && !x.finished, 'TP partial: 1 kite left');
  x = C.addExit(s, '1', 0, 'sl', '0.10', '1');
  assert.ok(x.ok && x.finished, 'selling last kite finishes');
  eq(C.kiteLeft(s.trees['1'][0]), 0, 'kite 0');
  assert.ok(C.undoBlock(s, '1', 0), 'undo last kite exit');
  eq(C.kiteLeft(s.trees['1'][0]), 1, 'kite left actionable again');
  eq(s.trees['1'][0].done, false, 'not finished after undo');

  // Mixed: partial SL, then a runner TP, then TP 100% on the rest — kite exits must not eat runner exits
  s = C.newState();
  C.addEntry(s, '1', '0.20', '8');
  C.decide(s, '1', 0, 'notp');
  C.setSlQty(s, '1', 0, '4');
  C.setSlPrice(s, '1', 0, '0.10');
  C.addExit(s, '1', 0, 'tp', '0.40', '1');
  eq(C.remQty(s.trees['1'][0]), 3, '3 left after runner TP 1');
  assert.ok(C.decide(s, '1', 0, 'tp100'), 'TP100 on remaining 3');
  eq(C.workingQty(s.trees['1'][0]), 3, 'working qty 3');
  eq(C.kiteLeft(s.trees['1'][0]), 1, 'kite is 25% of 3, not reduced by runner exit');
  x = C.addExit(s, '1', 0, 'sell', '1.00', '1');
  assert.ok(x.ok && x.finished, 'kite exit finishes kite');
  eq(C.kiteExitQty(s.trees['1'][0]), 1, 'one kite exit');
  eq(C.runnerExitQty(s.trees['1'][0]), 1, 'runner exit preserved');
  assert.ok(C.undoBlock(s, '1', 0), 'undo kite exit only');
  eq(C.runnerExitQty(s.trees['1'][0]), 1, 'runner exit still there');
  eq(C.kiteLeft(s.trees['1'][0]), 1, 'kite restored');
  assert.ok(C.undoBlock(s, '1', 0), 'undo TP100 back to sl');
  eq(s.trees['1'][0].status, 'sl', 'back to sl');
  eq(C.remQty(s.trees['1'][0]), 3, 'runner exit kept after undoing TP100');

  // Old saved states (no runnerQty / no phase) still load
  const legacy = {v:1, seq:1, history:[], names:{'1':'','2':''}, trees:{'1':[{n:1,qty:8,price:0.20,side:'call',status:'sl',name:'',sl:true,slPrice:0.10,slQty:4,deadPrice:null,tp300:false,kiteOk:false,kiteRemaining:null,curPrice:null,noTpPrice:null,t:{entry:'2026-12-01T15:14:00Z',sl:'2026-12-01T15:20:00Z'}}],'2':[]}};
  const L = C.load({getItem: () => JSON.stringify(legacy)});
  eq(L.trees['1'][0].runnerQty, null, 'legacy runnerQty defaulted');
  eq(C.remQty(L.trees['1'][0]), 4, 'legacy 4 left');
  assert.ok(C.addExit(L, '1', 0, 'tp', '0.50', '4').ok && L.trees['1'][0].done, 'legacy SL block can finish via runner exit');

  const js3 = fs.readFileSync(path.join(root, 'chart.js'), 'utf8');
  const ch3 = fs.readFileSync(path.join(root, 'chart.html'), 'utf8');
  assert.ok(/data-remqty/.test(js3) && /data-action="exit-tp"/.test(js3), 'rem qty input + TP button hooks');
  assert.ok(/function completeOptionName/.test(js3) && /completeOptionName\(nm\.value/.test(js3), 'side button fills trade name');
  assert.ok(/\.rem-tap/.test(ch3), 'rem-tap style');
}

console.log('All chart add-on tests passed.');
console.log('All chart tests passed.');

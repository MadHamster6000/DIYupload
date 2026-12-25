#!/usr/bin/env node
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const vm = require('vm');
const root = path.resolve(__dirname, '..');

for (const f of ['chart.js', 'apex-nav.js']) {
  cp.execFileSync(process.execPath, ['--check', path.join(root, f)], {stdio: 'pipe'});
}
const C = require(path.join(root, 'chart.js'));
const O = require(path.join(__dirname, 'fixtures', 'chart_v1.js'));   // frozen copy of the model-1 chart (422cff4) used to make old saved states
const eq = (a, b, m) => assert.strictEqual(a, b, m + ' (got ' + a + ', expected ' + b + ')');
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 0.006, m + ' (got ' + a + ', expected ' + b + ')');
const T = (iso) => new Date(iso);
const mkStore = () => { const m = {}; return {m, getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = v; }}; };

// Split preset: 50% TP100, 25% TP300, 25% runner
for (const [q, a, b, k] of [[4,2,1,1],[8,4,2,2],[16,8,4,4],[20,10,5,5],[1,0,0,1],[2,0,1,1]]) {
  const s = C.splitQty(q);
  eq(s.tp100, a, q + ' tp100'); eq(s.tp300, b, q + ' tp300'); eq(s.kite, k, q + ' kite');
  eq(s.tp100 + s.tp300 + s.kite, q, q + ' sums');
}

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
assert.ok(/class="nav-primary active">🔀 Chart/.test(ch), 'chart pill active');
assert.ok(/<span class="draft">Draft<\/span>/.test(ch), 'Draft badge');
assert.ok(/id="printBtn"[^>]*>🖨️ Print</.test(ch) && /id="resetBtn"/.test(ch) && /id="undoBtn"/.test(ch), 'buttons');
assert.ok(/@page\{size:letter;margin:0\.5in\}/.test(ch) && /@media print/.test(ch), 'print css');
assert.ok(/header\.top,\.tabbar/.test(ch) && /id="printHead"/.test(ch) && /data-print-date/.test(ch), 'print header');
assert.ok(/root\.print\(\)/.test(js) && /apex-chart-state/.test(js), 'print + storage');
assert.ok(/chart\.js\?v=8/.test(ch), 'cache-bust chart.js?v=8');
assert.ok(/#0e0f0c/.test(ch) && /--bg:#0e0f0c/.test(ch), 'dark palette');
assert.ok(/\.chip\b/.test(ch) && /\.xrow/.test(ch) && /\.left-n/.test(ch) && /\.exit-acts button\{min-height:52px/.test(ch), 'exit row / chip / big tap target styles');
assert.ok(/@media print[\s\S]*\.chips/.test(ch), 'chips hidden in print');
assert.ok(/data-action="side"/.test(js) && /QQQ Call/.test(js) && /QQQ Put/.test(js), 'QQQ call/put buttons');
assert.ok(/data-action="exit-tp"/.test(js) && /data-action="exit-sl"/.test(js) && /data-action="preset"/.test(js) && /\+ Re-entry/.test(js), 'exit row, presets and re-entry button');
for (const gone of ['data-remqty', 'data-split100', 'data-kite ', 'Kite · OK', 'No TP / SL', 'data-slqty', 'data-dead']) assert.ok(!js.includes(gone), 'removed from UI: ' + gone);

// ---- Entries: cost, targets, lock, names, side ----
{
  let s = C.newState();
  let r = C.addEntry(s, '1', '0.20', '16', T('2026-12-01T15:14:00Z'));
  assert.ok(r.ok);
  eq(r.info.cost, 320, 'cost'); eq(r.info.targets.tp100, 0.4, 'tp100 price'); eq(r.info.targets.tp300, 0.8, 'tp300 price');
  eq(C.derive(s).lockedSize, 16, 'size locked to first entry'); eq(C.derive(s).lockedCapital, -320, 'open = -cost');
  eq(s.m, 2, 'state model 2'); eq(s.trees['1'][0].m, 2, 'block model 2');
  eq(C.formatET(s.trees['1'][0].t.entry), '10:14 AM ET', 'ET stamp');
  assert.ok(!C.addEntry(s, '2', '', '8').ok, 'price required');
  r = C.addEntry(s, '2', '0.25', '20'); assert.ok(r.ok && r.clamped && r.qty === 16, 'clamped to locked size');
  eq(C.addEntry(s, '2', '0.2', '0').ok, false, 'zero contracts rejected');
  eq(C.blockStatus(s.trees['1'][0]), 'open', 'status open');
  C.addEntry(s, '1', '0.2', '4');   // rejected: no TP yet
  eq(s.trees['1'].length, 1, 'no re-entry without a TP');
  const s2 = C.newState();
  C.addEntry(s2, '1', '0.2', '8', null, 'put', 'Dec 1 670 Put'); eq(s2.trees['1'][0].side, 'put', 'put stored'); eq(s2.trees['1'][0].name, 'Dec 1 670 Put', 'name stored');
  assert.ok(C.setBlockName(s2, '1', 0, 'x') && !C.setBlockName(s2, '1', 5, 'x'), 'rename');
  assert.ok(C.undo(s2) && s2.trees['1'].length === 0, 'global undo removes the entry');
}

// ---- Core model: one card, exit rows, always-actionable remainder ----
{
  let s = C.newState();
  C.addEntry(s, '1', '0.20', '8', T('2026-12-01T15:00:00Z'));
  const b = () => s.trees['1'][0];
  eq(C.leftQty(b()), 8, '8 left'); eq(C.derive(s).openQty, 8, 'open contracts'); eq(C.derive(s).openCards, 1, 'open cards');
  // errors
  assert.ok(!C.addExit(s, '1', 0, 'tp', '', '4').ok, 'price required');
  assert.ok(!C.addExit(s, '1', 0, 'tp', '-1', '4').ok, 'negative price');
  assert.ok(!C.addExit(s, '1', 0, 'tp', '0.4', '0').ok, 'zero qty');
  assert.ok(!C.addExit(s, '1', 0, 'tp', '0.4', 'abc').ok, 'junk qty');
  assert.ok(!C.addExit(s, '1', 0, 'bogus', '0.4', '1').ok, 'bad kind');
  assert.ok(!C.addExit(s, '1', 3, 'tp', '0.4', '1').ok, 'bad card');
  eq(b().exits.length, 0, 'failed exits leave nothing');
  // SL partial first -> still actionable (the reported bug)
  let x = C.addExit(s, '1', 0, 'sl', '0.10', '4', T('2026-12-01T15:10:00Z'));
  assert.ok(x.ok && x.qty === 4 && x.left === 4 && !x.finished && !x.capped, 'SL 4 of 8 -> 4 left');
  eq(C.leftQty(b()), 4, '4 left'); eq(C.blockStatus(b()), 'sl', 'status sl');
  eq(C.blockLocked(b()), -120, 'SL 4@0.10=40 - cost 160');
  assert.ok(!C.canAdd(s, '1'), 'an SL does not unlock a re-entry');
  // next round straight away: TP on the runner with default qty = all left capped
  const p = C.presetFor(b(), 'tp100');
  eq(p.qty, 4, 'preset qty = 50% of original, capped at left'); eq(p.price, 0.4, 'preset price 2x');
  eq(C.presetFor(b(), 'tp300').qty, 2, 'tp300 preset 25%'); eq(C.presetFor(b(), 'tp300').price, 0.8, 'tp300 price 4x');
  x = C.addExit(s, '1', 0, 'tp', '0.40', '99', T('2026-12-01T15:20:00Z'), 'tp100');
  assert.ok(x.ok && x.qty === 4 && x.capped && x.finished && x.left === 0, 'qty above left is capped; last contract finishes');
  eq(b().done, true, 'done'); eq(C.leftQty(b()), 0, 'none left'); eq(C.blockStatus(b()), 'done', 'status done');
  eq(b().exits[1].preset, 'tp100', 'preset recorded');
  eq(C.blockLocked(b()), 40 + 160 - 160, 'P&L from all exit rows');
  eq(C.derive(s).openQty, 0, 'no open contracts'); eq(C.derive(s).tpHits, 1, 'one TP hit');
  assert.ok(!C.addExit(s, '1', 0, 'sl', '0.1', '1').ok, 'nothing left after Finished');
  eq(C.presetFor(b(), 'tp100').qty, 0, 'no preset qty when nothing left');
  // undo removes the last exit row first
  assert.ok(C.undoBlock(s, '1', 0), 'undo TP row'); eq(b().done, false, 'not finished'); eq(C.leftQty(b()), 4, '4 left again'); eq(b().exits.length, 1, 'one exit left'); assert.ok(!b().t.done, 'done stamp cleared');
  assert.ok(C.undoBlock(s, '1', 0), 'undo SL row'); eq(C.leftQty(b()), 8, '8 left'); eq(b().exits.length, 0, 'no exits');
  assert.ok(C.undoBlock(s, '1', 0), 'undo empty last card removes it'); eq(s.trees['1'].length, 0, 'card removed');
  assert.ok(C.undo(s), 'global undo restores'); eq(s.trees['1'].length, 1, 'card back');

  // TP after TP, many rounds on one card, no new cards spawned
  s = C.newState(); C.addEntry(s, '1', '0.25', '8');
  C.addExit(s, '1', 0, 'tp', '0.50', '4', null, 'tp100');
  eq(s.trees['1'].length, 1, 'TP did not spawn anything'); eq(C.leftQty(b()), 4, '4 left');
  C.addExit(s, '1', 0, 'tp', '1.00', '2', null, 'tp300'); eq(C.leftQty(b()), 2, '2 left');
  C.addExit(s, '1', 0, 'sell', '2.00', '1'); eq(C.leftQty(b()), 1, '"sell" is an alias of tp');
  x = C.addExit(s, '1', 0, 'sl', '0.60', ''); assert.ok(x.finished, 'blank qty = all left');
  eq(b().exits.length, 4, 'four rows on one card');
  eq(C.blockLocked(b()), 200 + 200 + 200 + 60 - 200, 'P&L = sum rows - cost'); eq(s.trees['2'].length, 0, 'still no other card');
  // Now $ estimate
  s = C.newState(); C.addEntry(s, '1', '0.20', '8'); C.addExit(s, '1', 0, 'tp', '0.40', '4');
  assert.ok(C.setCurrentPrice(s, '1', 0, '0.6')); eq(C.kiteValue(b()), 240, '4 left x 0.6'); eq(C.blockLocked(b()), 240, '0 + estimate');
  assert.ok(!C.setCurrentPrice(s, '1', 0, 'abc')); assert.ok(C.setCurrentPrice(s, '1', 0, '')); eq(C.blockLocked(b()), 0, 'estimate cleared');
  // times editable on entry / exits
  assert.ok(C.setTime(s, '1', 0, 'x0', '10:15 AM'), 'exit time editable'); eq(C.formatET(b().exits[0].t), '10:15 AM ET', 'exit time');
  assert.ok(!C.setTime(s, '1', 0, 'x9', '10:15'), 'missing exit'); assert.ok(!C.setTime(s, '1', 0, 'done', '10:15'), 'no done stamp yet');
}

// ---- Re-entries: opt-in, 2 + TP hits, hard cap 6 ----
{
  let s = C.newState();
  C.addEntry(s, '1', '0.2', '8'); C.addEntry(s, '2', '0.2', '8');
  eq(C.derive(s).allowed, 2, 'allowed 2 with no TP'); assert.ok(!C.canAdd(s, '1') && !C.canAdd(s, '2'), 'no re-entry yet');
  C.addExit(s, '1', 0, 'tp', '0.4', '4', null, 'tp100');
  eq(C.derive(s).allowed, 3, '2 + 1 TP hit'); assert.ok(C.canAdd(s, '1'), 're-entry open after a TP'); assert.ok(!C.canAdd(s, '2'), 'tree 2 has no TP');
  let r = C.addEntry(s, '1', '0.25', '8', null, 'put', 'Dec 1 671 Put'); assert.ok(r.ok, 're-entry added');
  eq(C.label('1', 1), '1B', 'label 1B'); eq(s.trees['1'][1].name, 'Dec 1 671 Put', 'own name');
  assert.ok(!C.canAdd(s, '1'), 'next re-entry needs a TP on 1B and is over the allowance'); eq(C.derive(s).trades, 3, '3 trades');
  // parent TP is protected while the re-entry exists
  eq(C.canUndoBlock(s, '1', 0), false, 'cannot undo the only TP of a parent that has a re-entry');
  assert.ok(!C.undoBlock(s, '1', 0), 'undo rejected'); eq(s.trees['1'][0].exits.length, 1, 'TP row kept');
  C.addExit(s, '1', 0, 'tp', '0.8', '2', null, 'tp300');
  eq(C.canUndoBlock(s, '1', 0), true, 'second row can be undone, the first TP remains'); assert.ok(C.undoBlock(s, '1', 0), 'undo 2nd row');
  assert.ok(C.canUndoBlock(s, '1', 1), 'the untouched re-entry can be removed'); assert.ok(C.undoBlock(s, '1', 1)); eq(s.trees['1'].length, 1, 're-entry removed');
  assert.ok(C.canUndoBlock(s, '1', 0), 'parent undoable again');
}
{
  // chain of re-entries: each needs a TP on the previous card; hard cap of 6 entries in total
  let s = C.newState(), n = 0;
  C.addEntry(s, '1', '0.2', '8');
  while (true) {
    C.addExit(s, '1', n, 'tp', '0.4', '4', null, 'tp100');
    const d = C.derive(s);
    eq(d.allowed, Math.min(6, 2 + d.tpHits), 'allowed = min(6, 2 + hits) at ' + d.trades);
    if (!C.canAdd(s, '1')) break;
    assert.ok(C.addEntry(s, '1', '0.2', '8').ok); n++;
    assert.ok(n < 10, 'chain must stop');
  }
  eq(C.derive(s).trades, 6, 'chain stops at the hard cap of 6 entries');
  assert.ok(C.reentryBlocked(s, '1'), 'UI shows the limit note'); assert.ok(!C.canAdd(s, '2'), 'cap also blocks a first entry in the other tree');
  eq(C.label('1', 5), '1F', 'label 1F');
}

// ---- Strike autocomplete ----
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
  assert.ok(/completeOptionName\(nm\.value/.test(js), 'side button fills the name field');
}

// ---- Migration: random model-1 histories (made with the frozen v1 code) must keep their P&L ----
{
  let seed = 12345;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  let compared = 0, withTp = 0, withDone = 0, withRunner = 0;
  for (let run = 0; run < 600; run++) {
    const q = pick([1, 2, 3, 4, 5, 6, 8, 12, 16]), p = pick([0.1, 0.15, 0.2, 0.25, 0.33, 0.5]);
    const s = O.newState();
    O.addEntry(s, '1', String(p), String(q), T('2026-12-01T15:00:00Z'));
    const b = s.trees['1'][0];
    const px = () => String(pick([0.05, 0.1, 0.3, 0.5, 0.9, 1.4]));
    for (let step = 0; step < 6; step++) {
      const op = pick(['sl', 'slq', 'slp', 'tp100', 'tp300', 'dead', 'split', 'exit', 'runner', 'rexit', 'kite']);
      const t = T('2026-12-01T15:' + String(10 + step * 5).padStart(2, '0') + ':00Z');
      if (op === 'sl') O.decide(s, '1', 0, 'notp', t);
      else if (op === 'slq') O.setSlQty(s, '1', 0, String(1 + Math.floor(rnd() * q)));
      else if (op === 'slp') O.setSlPrice(s, '1', 0, px());
      else if (op === 'tp100') O.decide(s, '1', 0, 'tp100', t);
      else if (op === 'tp300') O.toggle(s, '1', 0, 'tp300', t);
      else if (op === 'dead') { if (O.decide(s, '1', 0, 'dead', t) && rnd() < 0.6) O.setDeadPrice(s, '1', 0, px()); }
      else if (op === 'split') O.setSplitOverride(s, '1', 0, pick(['', '0', '1', '2', String(q)]), pick(['', '0', '1', '2']));
      else if (op === 'exit') O.addExit(s, '1', 0, pick(['sl', 'sell']), px(), String(1 + Math.floor(rnd() * 3)), t);
      else if (op === 'runner') O.setRunnerQty(s, '1', 0, String(1 + Math.floor(rnd() * 4)));
      else if (op === 'rexit') { if (b.status === 'sl') O.addExit(s, '1', 0, pick(['sl', 'tp']), px(), String(1 + Math.floor(rnd() * 3)), t); }
      else if (op === 'kite') O.setKiteRemaining(s, '1', 0, String(Math.floor(rnd() * 3)));
    }
    if (rnd() < 0.5) { const q2 = O.addEntry(s, '1', '0.3', String(q)); }
    const oldPnl = O.blockLocked(b);
    const rq = (b.exits || []).filter(x => x.phase === 'runner').reduce((n, x) => n + x.qty, 0);
    const store = mkStore(); O.save(store, s);
    const L = C.load(store);
    const nb = L.trees['1'][0];
    near(C.blockLocked(nb), oldPnl - C.cost(rq, p), 'run ' + run + ' P&L kept (' + JSON.stringify(b) + ')');
    eq(nb.m, 2, 'block migrated'); eq(L.m, 2, 'state migrated'); eq(L.history.length, 0, 'old undo history dropped');
    assert.ok(C.soldQty(nb) <= nb.qty, 'never sells more than the entry');
    assert.ok(nb.exits.every(x => (x.kind === 'tp' || x.kind === 'sl') && x.qty >= 1 && isFinite(x.price) && x.t), 'rows are well formed');
    if (b.status === 'tp100') { assert.ok(C.hasTp(nb), 'old TP 100% still counts as a TP hit'); withTp++; if (!rq) eq(C.canAdd(L, '1'), O.canAdd(s, '1'), 're-entry rule preserved'); }
    if (b.status === 'dead') { eq(C.leftQty(nb), 0, 'dead card is closed'); assert.ok(nb.done, 'dead -> finished'); }
    if (b.status === 'sl' && O.remQty(b) <= 0) eq(nb.done, true, 'full SL -> finished');
    if (b.status === 'sl' && O.remQty(b) > 0 && !b.done) eq(C.leftQty(nb), O.remQty(b), 'SL runner keeps its N left');
    if (b.done) { eq(nb.done, true, 'finished stays finished'); eq(C.leftQty(nb), 0, 'finished has none left'); withDone++; }
    if (rq) withRunner++;
    const ex = C.exitsOf(nb); for (let i = 1; i < ex.length; i++) assert.ok(ex[i - 1].t <= ex[i].t, 'rows ordered by time');
    // a migrated card is fully usable in the new model
    if (C.leftQty(nb) > 0) { const l = C.leftQty(nb); const r = C.addExit(L, '1', 0, 'tp', '0.5', '1'); assert.ok(r.ok && r.left === l - 1 + 0 || r.finished, 'migrated card accepts exits'); }
    compared++;
  }
  assert.ok(compared === 600 && withTp > 40 && withDone > 10 && withRunner > 10, 'migration sweep covered the cases (' + [withTp, withDone, withRunner] + ')');
}

// ---- Migration: named hand-made states ----
{
  const mk = (b) => ({v: 1, seq: 1, history: ['{"seq":1,"trees":{"1":[],"2":[]}}'], names: {'1': '', '2': ''}, trees: {'1': [b], '2': []}});
  const base = {n: 1, qty: 8, price: 0.2, side: 'call', name: 'Dec 1 670 Call', t: {entry: '2026-12-01T15:14:00Z'}};
  const loadOne = (b, extra) => { const st = mkStore(); st.m['apex-chart-state'] = JSON.stringify(mk(Object.assign({}, base, b))); return {L: C.load(st), st}; };

  // oldest format: no sl/exits/done/split fields at all, TP 100% + TP 300% ticked
  let {L, st} = loadOne({status: 'tp100', tp300: true, kiteOk: true, kiteRemaining: 1, curPrice: null, t: {entry: '2026-12-01T15:14:00Z', decision: '2026-12-01T15:30:00Z', tp300: '2026-12-01T15:45:00Z'}});
  let b = L.trees['1'][0];
  eq(b.exits.length, 2, 'TP 100% and TP 300% became two rows'); eq(b.exits[0].qty, 4, 'tp100 x4'); eq(b.exits[0].price, 0.4, '@2x'); eq(b.exits[1].qty, 2, 'tp300 x2'); eq(b.exits[1].price, 0.8, '@4x');
  eq(b.exits[0].preset, 'tp100', 'preset tag'); eq(C.leftQty(b), 2, 'the old kite is the 2 left'); eq(C.blockLocked(b), 160, 'old P&L +cost kept'); eq(b.legacyTp, true, 'still a TP hit');
  eq(C.formatET(b.exits[0].t), '10:30 AM ET', 'TP100 time kept'); eq(b.name, 'Dec 1 670 Call', 'name kept');
  assert.ok(st.m['apex-chart-state-pre-model2'], 'raw old state backed up before migrating');
  assert.ok(C.addExit(L, '1', 0, 'tp', '1.5', '2').finished, 'the old kite can be sold and finishes'); eq(C.blockLocked(L.trees['1'][0]), 160 + 300, 'P&L adds the sale');

  // TP 100% only, with a typed kite-left and Now $ (estimate now covers everything still open)
  ({L} = loadOne({status: 'tp100', tp300: false, kiteRemaining: 1, curPrice: 0.5, split: null, exits: [], done: false, sl: false}));
  b = L.trees['1'][0]; eq(b.exits.length, 1, 'only the TP 100% row'); eq(C.leftQty(b), 4, 'tp300 + kite portions are still open'); eq(C.blockLocked(b), 0 + 4 * 0.5 * 100, 'Now $ values what is left');

  // manual split override 6 / 1
  ({L} = loadOne({status: 'tp100', tp300: true, split: {tp100: 6, tp300: 1}, sl: false, exits: [], done: false}));
  b = L.trees['1'][0]; eq(b.exits[0].qty, 6, 'manual tp100'); eq(b.exits[1].qty, 1, 'manual tp300'); eq(C.leftQty(b), 1, 'rest is open'); eq(C.blockLocked(b), 6 * 40 + 1 * 80 - 160, 'old manual P&L kept');

  // SL partial, still open (the "X left" case)
  ({L} = loadOne({status: 'sl', sl: true, slQty: 4, slPrice: 0.1, exits: [], done: false, t: {entry: '2026-12-01T15:14:00Z', sl: '2026-12-01T15:20:00Z'}}));
  b = L.trees['1'][0]; eq(b.exits.length, 1, 'SL row'); eq(b.exits[0].kind, 'sl', 'sl kind'); eq(C.leftQty(b), 4, '4 left, now actionable'); eq(C.blockLocked(b), -40 - 80, 'old SL -40 + rest -80 kept'); eq(b.done, false, 'not finished');
  assert.ok(C.addExit(L, '1', 0, 'tp', '0.4', '4').finished, 'finish it straight away');

  // SL without a price, full SL, dead
  ({L} = loadOne({status: 'sl', sl: true, slQty: 8, slPrice: null, exits: []}));
  b = L.trees['1'][0]; eq(b.done, true, 'full SL finished'); eq(C.blockLocked(b), -160, 'no SL price = -cost like before'); assert.ok(b.exits[0].est, 'flagged as missing price');
  ({L} = loadOne({status: 'dead', sl: true, slQty: 4, slPrice: 0.07, deadPrice: 0.05, exits: [], t: {entry: '2026-12-01T15:14:00Z', sl: '2026-12-01T15:20:00Z', dead: '2026-12-01T16:40:00Z'}}));
  b = L.trees['1'][0]; eq(b.exits.length, 2, 'SL row + dead row'); eq(b.done, true, 'dead is closed'); near(C.blockLocked(b), 4 * -13 + 4 * -15, 'old dead P&L kept');
  ({L} = loadOne({status: 'notp', slQty: null, exits: [], t: {entry: '2026-12-01T15:14:00Z', decision: '2026-12-01T15:20:00Z'}}));
  b = L.trees['1'][0]; eq(b.done, true, 'legacy notp = full SL'); eq(C.blockLocked(b), -160, 'notp P&L');

  // TP100 with kite exits and finished
  ({L} = loadOne({status: 'tp100', tp300: true, done: true, sl: false, exits: [{kind: 'sell', qty: 1, price: 0.8, t: '2026-12-01T16:00:00Z'}, {kind: 'sl', qty: 1, price: 0.3, t: '2026-12-01T16:05:00Z'}]}));
  b = L.trees['1'][0]; eq(b.exits.map(x => x.kind).join(), 'tp,tp,tp,sl', 'sell->tp, sl->sl, ordered by time'); eq(b.done, true, 'finished'); eq(C.blockLocked(b), 160 + 80 + 30, 'old finished P&L kept'); eq(C.derive(L).openQty, 0, 'nothing open');

  // parent with a re-entry keeps its "if TP" link; Entry 2 and counters are untouched
  const two = mk(Object.assign({}, base, {status: 'tp100', tp300: false, sl: false, exits: [], done: false}));
  two.trees['1'].push(Object.assign({}, base, {n: 2, status: 'open', price: 0.25, name: 'child'})); two.trees['2'].push(Object.assign({}, base, {n: 3, status: 'sl', sl: true, slQty: 2, slPrice: 0.1, exits: []}));
  const st2 = mkStore(); st2.m['apex-chart-state'] = JSON.stringify(two); const L2 = C.load(st2);
  eq(L2.trees['1'].length, 2, 'child kept'); eq(L2.trees['1'][1].name, 'child', 'child name'); eq(C.derive(L2).tpHits, 1, 'one TP hit'); eq(C.derive(L2).allowed, 3, '2 + 1');
  eq(C.derive(L2).lockedCapital, 0 + (-200) + (-20 - 120), 'tile = sum of old block P&L'); eq(L2.seq, 1, 'seq kept');
  assert.ok(!C.canUndoBlock(L2, '1', 0) || C.exitsOf(L2.trees['1'][0]).length > 0, 'TP parent with a child stays protected');
  // migrating twice changes nothing; new-model saves round-trip
  const again = mkStore(); C.save(again, L2); const L3 = C.load(again); eq(JSON.stringify(L3.trees), JSON.stringify(L2.trees), 'idempotent'); assert.ok(!again.m['apex-chart-state-pre-model2'], 'no backup for an already-new state');
  // junk
  eq(C.load({getItem: () => '{bad'}).trees['1'].length, 0, 'bad storage falls back'); eq(C.load({getItem: () => null}).m, 2, 'fresh state is model 2');
  // an old global-undo snapshot restored later is migrated too
  const sOld = C.newState(); C.addEntry(sOld, '1', '0.2', '8'); sOld.history.push(JSON.stringify({seq: 1, trees: {'1': [Object.assign({}, base, {status: 'sl', sl: true, slQty: 4, slPrice: 0.1})], '2': []}}));
  assert.ok(C.undo(sOld)); eq(sOld.trees['1'][0].m, 2, 'undo of a model-1 snapshot is migrated'); eq(C.leftQty(sOld.trees['1'][0]), 4, 'and keeps 4 left');
}

// ---- Rendering + taps through the real UI code (stub DOM) ----
{
  const listeners = {}, els = {};
  const stubEl = (id) => els[id] || (els[id] = {id, innerHTML: '', textContent: '', hidden: false, disabled: false,
    classList: {toggle() {}}, style: {}, addEventListener(t, f) { (listeners[id] = listeners[id] || {})[t] = f; },
    querySelector() { return {textContent: ''}; }});
  const store = {};
  const sandbox = {
    console, Intl, Date, JSON, Math, String, Number, isFinite, parseInt, setTimeout, clearTimeout,
    localStorage: {getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; }},
    addEventListener() {}, print() {}, confirm: () => true,
    document: {readyState: 'complete', getElementById: stubEl, querySelector: () => null, addEventListener() {}}
  };
  sandbox.window = sandbox;
  const boot = () => vm.runInNewContext(fs.readFileSync(path.join(root, 'chart.js'), 'utf8'), sandbox);
  boot();
  assert.ok(els.trees.innerHTML.includes('Entry 1'), 'initial render');
  // seed an OLD saved state (8 contracts, 4 sold at SL, 4 left) and load it through the page code
  const old = O.newState(); O.addEntry(old, '1', '0.25', '8'); O.decide(old, '1', 0, 'notp'); O.setSlQty(old, '1', 0, '4'); O.setSlPrice(old, '1', 0, '0.10');
  store['apex-chart-state'] = JSON.stringify(old);
  boot();
  let html = els.trees.innerHTML;
  for (const needle of ['4 left', 'of 8', 'data-exqty', 'data-expx', 'data-action="exit-tp"', 'data-action="exit-sl"', 'data-action="preset"', 'SL</span>', 'TP 100%', 'TP 300%'])
    assert.ok(html.includes(needle), 'render has ' + needle);
  for (const gone of ['data-remqty', 'data-action="tp100"', 'data-action="dead"', 'No TP / SL', 'Kite'])
    assert.ok(!html.includes(gone), 'render has no ' + gone);
  assert.ok(html.includes('data-exqty data-t="1" data-i="0" value="2"'), 'qty defaults to 50% of what is left');
  eq(els.sumKites.textContent, 4, 'tile shows open contracts'); eq(els.sumKitesSub.textContent, '1 position', 'tile positions');

  const inputs = {qty: {value: '4'}, px: {value: ''}};
  const stage = {querySelector: (sel) => sel.includes('expx') ? inputs.px : inputs.qty};
  const mkBtn = (a, p) => ({getAttribute: (n) => ({'data-action': a, 'data-t': '1', 'data-i': '0', 'data-p': p})[n], closest: (sel) => sel === '.stage' ? stage : null});
  const click = (a, p) => listeners.trees.click({target: {closest: (sel) => sel.startsWith('button[data-action]') ? mkBtn(a, p) : null}});
  const saved = () => JSON.parse(store['apex-chart-state']).trees['1'][0];
  click('exit-tp');   // no price typed
  eq(saved().exits.length, 0, 'TP without a price does nothing'); assert.ok(els.flash.textContent.includes('TP price'), 'asks for the price');
  click('preset', 'tp100');
  eq(inputs.qty.value, 4, 'preset fills qty'); eq(inputs.px.value, 0.5, 'preset fills 2x price');
  inputs.qty.value = '2';   // she changes the qty: a plain TP, not tagged as the preset
  click('exit-tp');
  eq(saved().exits.length, 2, 'TP recorded on the same card'); eq(saved().exits[1].kind, 'tp', 'tp'); eq(saved().exits[1].qty, 2, 'qty 2'); assert.ok(!saved().exits[1].preset, 'edited qty is not tagged as preset');
  html = els.trees.innerHTML; assert.ok(html.includes('2 left') && html.includes('data-action="exit-tp"'), 'exit row still shown with 2 left');
  eq(JSON.parse(store['apex-chart-state']).trees['1'].length, 1, 'still one card');
  inputs.px.value = '0.05'; inputs.qty.value = '2';
  click('exit-sl');
  eq(saved().done, true, 'last contract finishes the card'); html = els.trees.innerHTML;
  assert.ok(html.includes('✓ Finished') && !html.includes('data-action="exit-tp"'), 'finished badge, no exit row');
  assert.ok(html.includes('+ Re-entry 1B'), 'TP unlocked an opt-in re-entry button'); assert.ok(!html.includes('spawn'), 'no auto split');
  // stored state is model 2 now and survives a reload
  boot(); assert.ok(els.trees.innerHTML.includes('✓ Finished'), 'reload keeps it'); eq(JSON.parse(store['apex-chart-state']).m, 2, 'saved as model 2');
  // undo button on the card removes the last exit row
  click('undo-block'); eq(saved().done, false, 'undo reopens'); eq(saved().exits.length, 2, 'last exit row removed'); assert.ok(els.trees.innerHTML.includes('2 left'), '2 left again');
}


// ---- Fast entry defaults and 50%-of-remaining exit qty ----
{
  assert.deepStrictEqual(C.QUICK_QTY, [4, 8, 12, 16, 20], 'QUICK_QTY includes 12');
  eq(C.halfRemainingQty(8), 4, 'half of 8');
  eq(C.halfRemainingQty(4), 2, 'half of 4');
  eq(C.halfRemainingQty(3), 1, 'half of 3 floors to 1');
  eq(C.halfRemainingQty(1), 1, 'half of 1 stays 1');
  eq(C.halfRemainingQty(0), 0, 'nothing left');
  eq(C.nudgePrice('0.20', 0.05), '0.25', 'price +0.05');
  eq(C.nudgePrice('0.20', -0.05), '0.15', 'price -0.05');
  eq(C.nudgePrice('0.20', 0.01), '0.21', 'price +0.01');
  eq(C.nudgePrice('0.01', -0.05), '0.01', 'price floor 0.01');
  eq(C.nudgePrice('', 0.05), '0.25', 'blank price starts at 0.20');
  eq(C.defaultTradeName(670, 'call'), 'QQQ 670 call', 'default call name');
  eq(C.defaultTradeName(670, 'put'), 'QQQ 670 put', 'default put name');
  eq(C.nudgeStrike('QQQ 670 call', 5, 'call'), 'QQQ 675 call', 'strike +5 keeps call');
  eq(C.nudgeStrike('QQQ 670 call', -1, 'call'), 'QQQ 669 call', 'strike -1');
  eq(C.nudgeStrike('QQQ 670 put', -5, 'put'), 'QQQ 665 put', 'strike -5 keeps put');
  eq(C.nudgeStrike('QQQ 670 call', 1, 'put'), 'QQQ 671 put', 'strike nudge follows active side');
  eq(C.nudgeQty('8', 4, null), 12, 'qty +4');
  eq(C.nudgeQty('8', -4, null), 4, 'qty -4');
  eq(C.nudgeQty('4', -4, null), 4, 'qty min 4');
  eq(C.nudgeQty('8', 4, 8), 8, 'qty capped at locked block');
  eq(C.nudgeQty('', 4, 8), 8, 'blank qty uses locked block');
  eq(C.spotStrikeFromBrief({strategy: {spot: 679.7}}), 680, 'brief spot rounds');
  eq(C.spotStrikeFromBrief({walls: [{sym: 'SPY', spot: 740.1}, {sym: 'QQQ', spot: 681.2}]}), 681, 'QQQ wall spot');
  eq(C.spotStrikeFromBrief(null), null, 'missing brief');
  assert.ok(/value="0\.20"/.test(js) && /data-action="price-preset"/.test(js), 'price default and presets');
  assert.ok(/data-action="strike-nudge"/.test(js) && /QQQ 670 call/.test(js) || /defaultTradeName/.test(js), 'strike default');
  assert.ok(/data-action="left-half"/.test(js) && /data-action="left-all"/.test(js), 'remaining qty chips');
  assert.ok(/data-action="qty-nudge"/.test(js), 'qty nudge buttons');
}

console.log('All chart add-on tests passed.');
console.log('All chart tests passed.');

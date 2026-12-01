#!/usr/bin/env node
'use strict';
const assert = require('assert');
const path = require('path');
const {execFileSync} = require('child_process');
const root = path.resolve(__dirname, '..');

const jsFiles = ['journal-report.js', 'trade-parser.js', 'setup-compare.js'].map(f => path.join(root, f));
for (const f of jsFiles) {
  execFileSync(process.execPath, ['--check', f], {stdio:'pipe'});
}

// Load parser + report into a shared global (they attach to globalThis)
require(path.join(root, 'trade-parser.js'));
require(path.join(root, 'journal-report.js'));
const TP = globalThis.TradeParser;
const JR = globalThis.JournalReport;

function eq(actual, expected, msg){
  assert.strictEqual(actual, expected, msg + ' (got ' + JSON.stringify(actual) + ', expected ' + JSON.stringify(expected) + ')');
}
function ok(cond, msg){ assert.ok(cond, msg); }

const DAY = '2026-12-01';
function fill(o){
  return {
    ticker: o.ticker || 'QQQ',
    strike: o.strike || 660,
    right: o.right || 'C',
    side: o.side,
    qty: o.qty,
    price: o.price,
    ts: TP.parseETString(o.ts),
    expiry: o.expiry || DAY
  };
}
function tagged(fills){
  const rows = fills.map(f => ({...f}));
  TP.tagRows(rows);
  return rows;
}
function report(fills){
  return JR.report(DAY, tagged(fills), [], JR.DEFAULT_CFG);
}
function rule(r, n){ return r.rules.find(x => x.n === n); }
function names(r){ return r.rules.map(x => x.name).join(' | '); }

// --- retired rules must be gone ---
{
  const r = report([
    fill({side:'buy', qty:4, price:0.25, ts:DAY+' 10:00:00'}),
    fill({side:'sell', qty:4, price:0.10, ts:DAY+' 10:20:00'})
  ]);
  eq(r.rules.length, 7, 'seven rules');
  ok(!names(r).includes('Flat size'), 'flat-size rule gone: '+names(r));
  ok(!/1–3 trades|1-3 trades|stop after first loss/i.test(names(r)), '1-3 stop-after-first-loss gone: '+names(r));
  ok(!('greenThreshold' in JR.DEFAULT_CFG), 'greenThreshold retired from DEFAULT_CFG');
  ok(JR.DEFAULT_CFG.tickers.length===1 && JR.DEFAULT_CFG.tickers[0]==='QQQ', 'tickers QQQ-only');
}

// --- 1. QQQ in morning window is ok; SPY is not; outside window is not; Late Scalp 3:00 is ok ---
{
  const qqq = report([
    fill({side:'buy', qty:4, price:0.25, ts:DAY+' 10:05:00'}),
    fill({side:'sell', qty:4, price:0.20, ts:DAY+' 10:40:00'})
  ]);
  eq(rule(qqq,1).status, 'ok', 'QQQ in 9:30–11:30 ok');

  const spy = report([
    fill({ticker:'SPY', side:'buy', qty:4, price:0.25, ts:DAY+' 10:05:00'}),
    fill({ticker:'SPY', side:'sell', qty:4, price:0.20, ts:DAY+' 10:40:00'})
  ]);
  eq(rule(spy,1).status, 'broken', 'SPY in window flagged');
  ok(rule(spy,1).why.some(w => /SPY not QQQ/.test(w)), 'SPY why: '+rule(spy,1).why);

  const mid = report([
    fill({side:'buy', qty:4, price:0.25, ts:DAY+' 14:00:00'}),
    fill({side:'sell', qty:4, price:0.20, ts:DAY+' 14:20:00'})
  ]);
  eq(rule(mid,1).status, 'broken', '2:00 PM outside both windows');

  const late = report([
    fill({side:'buy', qty:4, price:0.25, ts:DAY+' 15:00:00'}),
    fill({side:'sell', qty:4, price:0.20, ts:DAY+' 15:20:00'})
  ]);
  eq(rule(late,1).status, 'ok', 'Late Scalp at 3:00 PM ok');

  const late2 = report([
    fill({side:'buy', qty:4, price:0.25, ts:DAY+' 15:10:00'}),
    fill({side:'sell', qty:4, price:0.20, ts:DAY+' 15:25:00'})
  ]);
  eq(rule(late2,1).status, 'ok', 'Late Scalp at 3:10 PM ok');

  const late3 = report([
    fill({side:'buy', qty:4, price:0.25, ts:DAY+' 15:35:00'}),
    fill({side:'sell', qty:4, price:0.20, ts:DAY+' 15:50:00'})
  ]);
  eq(rule(late3,1).status, 'broken', '3:35 PM after Late Scalp window flagged');
}

// --- 3. two entries ok; third without TP 100% broken; extra after TP 100% ok ---
{
  function twoLeg(n, entryTs, exitTs, buy, sell, strike){
    return [
      fill({strike, side:'buy', qty:4, price:buy, ts:entryTs}),
      fill({strike, side:'sell', qty:4, price:sell, ts:exitTs})
    ];
  }
  const two = report([
    ...twoLeg(1, DAY+' 10:00:00', DAY+' 10:15:00', 0.25, 0.10, 660),
    ...twoLeg(2, DAY+' 10:20:00', DAY+' 10:40:00', 0.25, 0.10, 661)
  ]);
  eq(rule(two,3).status, 'ok', '2 entries/day ok');

  const threeNoTp = report([
    ...twoLeg(1, DAY+' 10:00:00', DAY+' 10:10:00', 0.25, 0.10, 660),
    ...twoLeg(2, DAY+' 10:15:00', DAY+' 10:25:00', 0.25, 0.10, 661),
    ...twoLeg(3, DAY+' 10:30:00', DAY+' 10:45:00', 0.25, 0.10, 662)
  ]);
  eq(rule(threeNoTp,3).status, 'broken', '3 entries with no TP 100% flagged');

  // first trade hits TP 100% (sell 1 @ 0.50 = 2x, leave remainder), then a 3rd entry after that
  const withExtra = report([
    fill({strike:660, side:'buy', qty:4, price:0.25, ts:DAY+' 10:00:00'}),
    fill({strike:660, side:'sell', qty:1, price:0.50, ts:DAY+' 10:20:00'}),
    fill({strike:660, side:'sell', qty:3, price:0.30, ts:DAY+' 11:00:00'}),
    fill({strike:661, side:'buy', qty:4, price:0.25, ts:DAY+' 10:05:00'}),
    fill({strike:661, side:'sell', qty:4, price:0.20, ts:DAY+' 10:18:00'}),
    fill({strike:662, side:'buy', qty:4, price:0.25, ts:DAY+' 10:30:00'}),
    fill({strike:662, side:'sell', qty:4, price:0.20, ts:DAY+' 10:50:00'})
  ]);
  eq(rule(withExtra,3).status, 'ok', '3rd entry after TP 100% allowed: '+JSON.stringify(rule(withExtra,3)));

  // 3rd entry BEFORE the TP 100% hit
  const earlyExtra = report([
    fill({strike:660, side:'buy', qty:4, price:0.25, ts:DAY+' 10:00:00'}),
    fill({strike:661, side:'buy', qty:4, price:0.25, ts:DAY+' 10:05:00'}),
    fill({strike:662, side:'buy', qty:4, price:0.25, ts:DAY+' 10:10:00'}),
    fill({strike:660, side:'sell', qty:1, price:0.50, ts:DAY+' 10:20:00'}),
    fill({strike:660, side:'sell', qty:3, price:0.30, ts:DAY+' 11:00:00'}),
    fill({strike:661, side:'sell', qty:4, price:0.20, ts:DAY+' 10:40:00'}),
    fill({strike:662, side:'sell', qty:4, price:0.20, ts:DAY+' 10:50:00'})
  ]);
  eq(rule(earlyExtra,3).status, 'broken', '3rd entry before TP 100% flagged');
}

// --- 4. 200% cap; 2nd trade after a first loss is still allowed (old stop-after-first-loss is gone) ---
{
  const afterLoss = report([
    fill({strike:660, side:'buy', qty:4, price:0.25, ts:DAY+' 10:00:00'}),
    fill({strike:660, side:'sell', qty:4, price:0.01, ts:DAY+' 10:15:00'}),
    fill({strike:661, side:'buy', qty:4, price:0.25, ts:DAY+' 10:20:00'}),
    fill({strike:661, side:'sell', qty:4, price:0.20, ts:DAY+' 10:40:00'})
  ]);
  eq(rule(afterLoss,4).status, 'ok', '2nd trade after first loss is allowed');
  ok(rule(afterLoss,4).why.every(w => !/after first loss/i.test(w)), 'no first-loss wording');

  // two full losses = exactly 200% of first block — at cap, ok
  const twoLoss = report([
    fill({strike:660, side:'buy', qty:4, price:0.25, ts:DAY+' 10:00:00'}),
    fill({strike:660, side:'sell', qty:4, price:0.00, ts:DAY+' 10:15:00'}),
    fill({strike:661, side:'buy', qty:4, price:0.25, ts:DAY+' 10:20:00'}),
    fill({strike:661, side:'sell', qty:4, price:0.00, ts:DAY+' 10:40:00'})
  ]);
  // cost each = 4*0.25*100 = $100; two full losses = -$200 = 200% cap
  eq(rule(twoLoss,4).status, 'ok', 'two full losses at 200% cap ok: '+JSON.stringify(rule(twoLoss,4))+' pl='+twoLoss.pl);

  // three full losses exceed 200% and also exceed 2+extra-without-TP
  const threeLoss = report([
    fill({strike:660, side:'buy', qty:4, price:0.25, ts:DAY+' 10:00:00'}),
    fill({strike:660, side:'sell', qty:4, price:0.00, ts:DAY+' 10:10:00'}),
    fill({strike:661, side:'buy', qty:4, price:0.25, ts:DAY+' 10:15:00'}),
    fill({strike:661, side:'sell', qty:4, price:0.00, ts:DAY+' 10:25:00'}),
    fill({strike:662, side:'buy', qty:4, price:0.25, ts:DAY+' 10:30:00'}),
    fill({strike:662, side:'sell', qty:4, price:0.00, ts:DAY+' 10:45:00'})
  ]);
  eq(rule(threeLoss,4).status, 'broken', 'three full losses exceed 200% cap: '+JSON.stringify(rule(threeLoss,4))+' pl='+threeLoss.pl);
  ok(rule(threeLoss,4).why.some(w => /200% cap/.test(w)), 'mentions 200% cap');
}

// --- 5. $0.10 entry valid; $0.80 not hard-capped; add below average flagged ---
{
  const dime = report([
    fill({side:'buy', qty:4, price:0.10, ts:DAY+' 10:00:00'}),
    fill({side:'sell', qty:4, price:0.08, ts:DAY+' 10:20:00'})
  ]);
  eq(rule(dime,5).status, 'ok', '$0.10 entry not flagged');

  const high = report([
    fill({side:'buy', qty:4, price:0.80, ts:DAY+' 10:00:00'}),
    fill({side:'sell', qty:4, price:0.70, ts:DAY+' 10:20:00'})
  ]);
  eq(rule(high,5).status, 'ok', '$0.80 entry not hard-capped');

  const avgDown = report([
    fill({side:'buy', qty:4, price:0.30, ts:DAY+' 10:00:00'}),
    fill({side:'buy', qty:4, price:0.20, ts:DAY+' 10:10:00'}),
    fill({side:'sell', qty:8, price:0.25, ts:DAY+' 10:40:00'})
  ]);
  eq(rule(avgDown,5).status, 'broken', 'add below average flagged');
  ok(rule(avgDown,5).why.some(w => /below avg/.test(w)), 'why mentions below avg: '+rule(avgDown,5).why);
}

// --- 7. block size locked to first block ---
{
  const ok8 = report([
    fill({strike:660, side:'buy', qty:8, price:0.25, ts:DAY+' 10:00:00'}),
    fill({strike:660, side:'sell', qty:8, price:0.20, ts:DAY+' 10:20:00'}),
    fill({strike:661, side:'buy', qty:8, price:0.25, ts:DAY+' 10:25:00'}),
    fill({strike:661, side:'sell', qty:8, price:0.20, ts:DAY+' 10:40:00'})
  ]);
  eq(rule(ok8,7).status, 'ok', 'second block same size ok');
  ok(/first block of 8/.test(rule(ok8,7).name), 'name includes first block of 8: '+rule(ok8,7).name);

  const bigger = report([
    fill({strike:660, side:'buy', qty:8, price:0.25, ts:DAY+' 10:00:00'}),
    fill({strike:660, side:'sell', qty:8, price:0.20, ts:DAY+' 10:20:00'}),
    fill({strike:661, side:'buy', qty:16, price:0.25, ts:DAY+' 10:25:00'}),
    fill({strike:661, side:'sell', qty:16, price:0.20, ts:DAY+' 10:40:00'})
  ]);
  eq(rule(bigger,7).status, 'broken', 'second block 16 > first 8 flagged');
}

// --- 6. 25% at +100% (sanity) ---
{
  const scaled = report([
    fill({side:'buy', qty:16, price:0.25, ts:DAY+' 10:00:00'}),
    fill({side:'sell', qty:4, price:0.50, ts:DAY+' 10:20:00'}),
    fill({side:'sell', qty:4, price:1.00, ts:DAY+' 10:40:00'}),
    fill({side:'sell', qty:8, price:0.60, ts:DAY+' 11:10:00'})
  ]);
  eq(rule(scaled,6).status, 'ok', '25/25/50 scale ok: '+JSON.stringify(rule(scaled,6)));
  eq(rule(scaled,2).status, 'ok', 'TP 100% left a kite');

  const dumped = report([
    fill({side:'buy', qty:16, price:0.25, ts:DAY+' 10:00:00'}),
    fill({side:'sell', qty:16, price:0.50, ts:DAY+' 10:20:00'})
  ]);
  eq(rule(dumped,6).status, 'broken', 'sold everything at +100% flagged');
  eq(rule(dumped,2).status, 'broken', 'no kite when sold everything at TP 100%');
}

// summary text uses /7
{
  const r = report([
    fill({side:'buy', qty:4, price:0.25, ts:DAY+' 10:00:00'}),
    fill({side:'sell', qty:4, price:0.20, ts:DAY+' 10:20:00'})
  ]);
  ok(/Playbook: \d+\/7 followed/.test(JR.summaryText(r)), 'summary uses /7: '+JR.summaryText(r));
}

console.log('All journal-report rule tests passed.');

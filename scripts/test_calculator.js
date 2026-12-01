#!/usr/bin/env node
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const calcMod = path.join(root, 'calculator.js');

// Syntax-check key JS files
const jsFiles = ['calculator.js', 'apex-nav.js'].map(f => path.join(root, f));
for (const f of jsFiles) {
  require('child_process').execFileSync(process.execPath, ['--check', f], {stdio:'pipe'});
}

const C = require(calcMod);

function eq(actual, expected, msg){
  assert.strictEqual(actual, expected, msg + ' (got ' + actual + ', expected ' + expected + ')');
}

// qty=4, price=0.20 -> total=$80.00, TP100%=0.40, TP300%=0.80
let r = C.calc(4, 0.20);
eq(C.formatMoney(r.total), '$80.00', '4 x 0.20 total');
eq(C.formatPrice(r.tp100), '$0.40', '4 x 0.20 TP100 price');
eq(C.formatPrice(r.tp300), '$0.80', '4 x 0.20 TP300 price');
eq(r.tp100, 0.4, 'TP100 numeric');
eq(r.tp300, 0.8, 'TP300 numeric');
eq(C.formatMoney(r.tp100Per), '$40.00', 'TP100 per contract');
eq(C.formatMoney(r.tp100Total), '$160.00', 'TP100 total');
eq(C.formatMoney(r.tp300Per), '$80.00', 'TP300 per contract');
eq(C.formatMoney(r.tp300Total), '$320.00', 'TP300 total');

// qty=20, price=0.30 -> total=$600.00, TP100%=0.60, TP300%=1.20
r = C.calc(20, 0.30);
eq(C.formatMoney(r.total), '$600.00', '20 x 0.30 total');
eq(C.formatPrice(r.tp100), '$0.60', '20 x 0.30 TP100 price');
eq(C.formatPrice(r.tp300), '$1.20', '20 x 0.30 TP300 price');
eq(C.formatMoney(r.tp100Per), '$60.00', '20 x 0.30 TP100 per');
eq(C.formatMoney(r.tp100Total), '$1200.00', '20 x 0.30 TP100 total');
eq(C.formatMoney(r.tp300Total), '$2400.00', '20 x 0.30 TP300 total');

// string inputs
r = C.calc('16', '0.20');
eq(C.formatMoney(r.total), '$320.00', 'string 16 x 0.20');
eq(C.formatPrice(r.tp100), '$0.40', 'string TP100');
eq(C.formatPrice(r.tp300), '$0.80', 'string TP300');

// empty / zero / invalid — no NaN
const cases = [
  ['', ''],
  [null, null],
  [undefined, undefined],
  ['', '0.20'],
  ['4', ''],
  ['4', '.'],
  ['abc', '0.20'],
  ['4', 'foo'],
  [NaN, 0.20],
  [4, NaN],
  ['99999', '0.20'], // clamp path via parse of overflow handled in clamp; parseQty of 99999 is not 1-4 digits
];
for (const [q,p] of cases){
  r = C.calc(q,p);
  for (const k of ['total','tp100','tp300','tp100Per','tp100Total','tp300Per','tp300Total']){
    if (r[k] != null) {
      assert.ok(Number.isFinite(r[k]), 'finite ' + k + ' for ' + q + ',' + p);
    }
    const formatted = C.formatMoney(r[k]);
    assert.ok(formatted !== 'NaN' && !/NaN/.test(formatted), 'no NaN in ' + k + ' for ' + q + ',' + p + ': ' + formatted);
  }
}
r = C.calc('', '0.20');
eq(r.total, null, 'empty qty yields no total');
eq(C.formatMoney(r.total), '—', 'empty qty total dash');
eq(C.formatPrice(r.tp100), '$0.40', 'price alone still shows TP100');
eq(C.formatPrice(r.tp300), '$0.80', 'price alone still shows TP300');
r = C.calc('4', '');
eq(r.tp100, null, 'empty price yields no TP');
eq(C.formatPrice(r.tp100), '—', 'empty price dash');
r = C.calc(0, 0.20);
eq(C.formatMoney(r.total), '$0.00', 'zero qty is $0.00');
r = C.calc(4, 0);
eq(C.formatMoney(r.total), '$0.00', 'zero price total $0.00');
eq(C.formatPrice(r.tp100), '$0.00', 'zero price TP100 $0.00');

eq(C.clampQtyInput('12345'), '1234', 'clamp to 4 digits');
eq(C.clampQtyInput('12a3'), '123', 'strip non-digits');
eq(C.parseQty('20'), 20, 'parseQty 20');
eq(C.parseQty(''), null, 'parseQty empty');
eq(C.parsePrice('0.30'), 0.30, 'parsePrice 0.30');
eq(C.parsePrice(''), null, 'parsePrice empty');
eq(C.normalizeStatus('kite'), 'kite', 'kite status');
eq(C.normalizeStatus('kicked'), '', 'kicked is not a status');
eq(C.normalizeStatus('sold'), 'sold', 'sold status');

// HTML nav check
const pages = ['index.html','journal.html','reference.html','calculator.html'];
for (const name of pages){
  const html = fs.readFileSync(path.join(root, name), 'utf8');
  assert.ok(/href="calculator.html"/.test(html), name + ' has calculator.html link');
  assert.ok(/data-tab="calculator"/.test(html), name + ' has calculator tab');
  assert.ok(/class="tabbar"/.test(html), name + ' has tabbar');
  assert.ok(/id="nav"/.test(html), name + ' has #nav');
  // no leftover typo / broken css
  assert.ok(!/5b4or wait no/.test(html), name + ' has no typo');
  // unmatched tags (rough)
  const openNav = (html.match(/<nav\b/g)||[]).length;
  const closeNav = (html.match(/<\/nav>/g)||[]).length;
  eq(openNav, closeNav, name + ' nav tags balanced');
  const openMain = (html.match(/<main\b/g)||[]).length;
  const closeMain = (html.match(/<\/main>/g)||[]).length;
  eq(openMain, closeMain, name + ' main tags balanced');
}
const calcPage = fs.readFileSync(path.join(root, 'calculator.html'), 'utf8');
assert.ok(/class="nav-primary active"/.test(calcPage), 'calculator page marks its nav link active');
assert.ok(/id="qty"/.test(calcPage) && /maxlength="4"/.test(calcPage), 'qty input max 4 digits');
assert.ok(/id="price"/.test(calcPage) && /inputmode="decimal"/.test(calcPage) && /step="0.01"/.test(calcPage), 'price input decimal');
assert.ok(/data-quick-qty="4"/.test(calcPage) && /data-quick-qty="8"/.test(calcPage) && /data-quick-qty="16"/.test(calcPage) && /data-quick-qty="20"/.test(calcPage), 'quick qty buttons');
assert.ok(/data-mark="kite"/.test(calcPage) && /data-mark="sold"/.test(calcPage), 'kite/sold toggles');
assert.ok(/>Kite</.test(calcPage) && />Sold</.test(calcPage), 'Kite/Sold labels');
assert.ok(/id="calcReset"/.test(calcPage), 'reset button');

console.log('All calculator tests passed.');

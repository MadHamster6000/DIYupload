/* QQQ Levels — browser port of levels.py (support/resistance, VWAP, prior day, walls from the site brief).
   No server: candles come from Yahoo's chart JSON through CORS proxies, with fallbacks. */
(function (global) {
'use strict';

const TZ = 'America/New_York';
const SYMBOL = 'QQQ';

/* ---------- time helpers (America/New_York) ---------- */
const partsFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' });
function etParts(sec) {
  const p = {};
  for (const x of partsFmt.formatToParts(new Date(sec * 1000))) p[x.type] = x.value;
  const wd = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday];
  let hour = +p.hour; if (hour === 24) hour = 0;
  return { y: +p.year, mo: +p.month, d: +p.day, h: hour, mi: +p.minute, s: +p.second, wd,
           date: p.year + '-' + p.month + '-' + p.day, minutes: hour * 60 + (+p.minute) };
}
function pad(n) { return String(n).padStart(2, '0'); }
function offsetAt(sec) {
  const p = etParts(sec);
  const asUTC = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) / 1000;
  return asUTC - Math.floor(sec);
}
function isoET(sec, withSeconds) {
  const p = etParts(sec), off = offsetAt(sec);
  const sign = off < 0 ? '-' : '+', a = Math.abs(off);
  return p.date + 'T' + pad(p.h) + ':' + pad(p.mi) + (withSeconds ? ':' + pad(p.s) : '') + sign + pad(Math.floor(a / 3600)) + ':' + pad((a % 3600) / 60);
}
function clockET(sec) {
  const p = etParts(sec);
  const h = p.h % 12 === 0 ? 12 : p.h % 12;
  return h + ':' + pad(p.mi) + ' ' + (p.h < 12 ? 'AM' : 'PM');
}
function nowSec() { return Math.floor(Date.now() / 1000); }

/* Python round(): half to even, on the binary value (close enough for prices). */
function pyRound(x, n) {
  if (x === null || x === undefined || !isFinite(x)) return x;
  const m = Math.pow(10, n);
  const y = x * m;
  const f = Math.floor(y), diff = y - f;
  let r;
  if (Math.abs(diff - 0.5) < 1e-9) r = (f % 2 === 0) ? f : f + 1;
  else r = Math.round(y);
  return r / m;
}
const num = (x, d = 0) => { const v = typeof x === 'number' ? x : parseFloat(x); return isFinite(v) ? v : d; };

/* ---------- bars ---------- */
// rows: [{t (unix sec), o,h,l,c,v}] -> cleaned, sorted, ET fields attached
function clean(rows, intervalMin) {
  const map = new Map();
  for (const r of rows) {
    if (![r.o, r.h, r.l, r.c].every(v => typeof v === 'number' && isFinite(v) && v > 0)) continue;
    const p = etParts(r.t);
    if (p.s !== 0) continue;                       // drop Yahoo's live quote tick (not a bar)
    if (intervalMin === 15 && p.mi % 15 !== 0) continue;
    const v = typeof r.v === 'number' && isFinite(r.v) ? Math.max(0, r.v) : 0;
    map.set(r.t, { t: r.t, o: r.o, h: r.h, l: r.l, c: r.c, v, date: p.date, minutes: p.minutes, wd: p.wd });
  }
  return [...map.values()].sort((a, b) => a.t - b.t);
}
const isRegular = b => b.wd >= 1 && b.wd <= 5 && b.minutes >= 570 && b.minutes < 960;

function parseYahooChart(json, intervalMin) {
  const res = json && json.chart && json.chart.result && json.chart.result[0];
  if (!res || !Array.isArray(res.timestamp)) throw new Error('Yahoo returned no QQQ price data.');
  const q = res.indicators.quote[0];
  const rows = res.timestamp.map((t, i) => ({ t, o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume[i] }));
  return { bars: clean(rows, intervalMin), meta: res.meta || {} };
}
function parseTwelve(json, intervalMin) {
  if (!json || !Array.isArray(json.values)) throw new Error((json && json.message) || 'No values');
  const rows = json.values.map(x => {
    // "YYYY-MM-DD HH:MM:SS" in exchange time
    const [d, tm] = x.datetime.split(' ');
    const [Y, M, D] = d.split('-').map(Number);
    const [h, m] = tm.split(':').map(Number);
    // find UTC seconds for that ET wall time
    let guess = Date.UTC(Y, M - 1, D, h, m) / 1000 + 5 * 3600;
    const off = offsetAt(guess);
    guess = Date.UTC(Y, M - 1, D, h, m) / 1000 - off;
    return { t: guess, o: +x.open, h: +x.high, l: +x.low, c: +x.close, v: +x.volume };
  });
  return { bars: clean(rows, intervalMin), meta: {} };
}

/* ---------- indicators (ported from levels.py) ---------- */
function atr(h, period = 14) {
  if (!h.length) return 0;
  const tr = [];
  for (let i = 0; i < h.length; i++) {
    const hl = h[i].h - h[i].l;
    if (i === 0) { tr.push(hl); continue; }
    const pc = h[i - 1].c;
    tr.push(Math.max(hl, Math.abs(h[i].h - pc), Math.abs(h[i].l - pc)));
  }
  const tail = tr.slice(-period);
  return tail.reduce((a, b) => a + b, 0) / tail.length;
}

function findPivots(h, n = 3) {
  const pivots = [];
  for (let i = n; i < h.length - n; i++) {
    let leftH = -Infinity, rightH = -Infinity, leftL = Infinity, rightL = Infinity;
    for (let j = i - n; j < i; j++) { leftH = Math.max(leftH, h[j].h); leftL = Math.min(leftL, h[j].l); }
    for (let j = i + 1; j <= i + n; j++) { rightH = Math.max(rightH, h[j].h); rightL = Math.min(rightL, h[j].l); }
    if (h[i].h > leftH && h[i].h >= rightH) pivots.push({ price: h[i].h, i, kind: 'high' });
    if (h[i].l < leftL && h[i].l <= rightL) pivots.push({ price: h[i].l, i, kind: 'low' });
  }
  return pivots;
}

function clusterPivots(h, pivots, tolerance) {
  const last = Math.max(h.length - 1, 1);
  const scale = Math.max(h.length / 3, 1);
  const clusters = [];
  const order = pivots.map((p, k) => [p, k]).sort((a, b) => (b[0].i - a[0].i) || (b[1] - a[1])).map(x => x[0]);
  for (const p of order) {
    const weight = 0.4 + 0.6 * Math.exp(-(last - p.i) / scale);
    let best = null, bestDist = Infinity;
    for (const c of clusters) {
      const dist = Math.abs(p.price - c.price);
      const prices = c.points.map(q => q.price).concat([p.price]);
      if (dist <= tolerance && Math.max(...prices) - Math.min(...prices) <= 1.5 * tolerance && dist < bestDist) { best = c; bestDist = dist; }
    }
    if (!best) clusters.push({ price: p.price, score: weight, points: [p] });
    else {
      const total = best.score + weight;
      best.price = (best.price * best.score + p.price * weight) / total;
      best.score = total;
      best.points.push(p);
    }
  }
  return clusters.map(c => {
    const newest = Math.max(...c.points.map(q => q.i));
    return {
      price: pyRound(c.price, 2), touches: c.points.length, score: pyRound(c.score, 4),
      low: pyRound(Math.min(...c.points.map(q => q.price)), 2), high: pyRound(Math.max(...c.points.map(q => q.price)), 2),
      last_touch: isoET(h[newest].t, false),
    };
  });
}

function detectLevels(h, spot, n = 3, count = 3) {
  const a = atr(h);
  const tolerance = Math.min(Math.max(0.6 * a, spot * 0.0008), spot * 0.0030);
  let pivots = findPivots(h, n);
  let clusters = clusterPivots(h, pivots, tolerance);
  const select = () => {
    const above = clusters.filter(c => c.price > spot), below = clusters.filter(c => c.price < spot);
    const rank = c => -(c.score / (1 + 20 * Math.abs(c.price / spot - 1)));
    above.sort((x, y) => rank(x) - rank(y));
    below.sort((x, y) => rank(x) - rank(y));
    return [above.slice(0, count), below.slice(0, count)];
  };
  let [above, below] = select();
  if ((above.length < count || below.length < count) && n > 2) {
    pivots = findPivots(h, 2);
    const extra = clusterPivots(h, pivots, tolerance);
    for (const c of extra) if (clusters.every(o => Math.abs(c.price - o.price) > tolerance)) clusters.push(c);
    [above, below] = select();
  }
  const label = (items, prefix, kind) => items.map((c, k) => ({ ...c, id: prefix + (k + 1), type: kind, distance_pct: pyRound((c.price / spot - 1) * 100, 2) }));
  return { resistance: label(above, 'R', 'resistance'), support: label(below, 'S', 'support'), atr: pyRound(a, 3), tolerance: pyRound(tolerance, 3), pivots: pivots.length };
}

function vwapSeries(h) {
  const out = new Map();
  const byDay = new Map();
  for (const b of h) { if (!isRegular(b)) continue; if (!byDay.has(b.date)) byDay.set(b.date, []); byDay.get(b.date).push(b); }
  for (const day of byDay.values()) {
    let cv = 0, cpv = 0;
    for (const b of day) {
      cv += b.v; cpv += ((b.h + b.l + b.c) / 3) * b.v;
      out.set(b.t, cv !== 0 ? pyRound(cpv / cv, 3) : null);
    }
  }
  return out;
}

function sessionLevels(base, today) {
  const out = { prev_high: null, prev_low: null, prev_close: null, prev_session: null, vwap: null, vwap_session: null, vwap_is_today: false };
  const rth = base.filter(isRegular);
  if (!rth.length) return out;
  const days = [...new Set(rth.map(b => b.date))].sort();
  const previous = days[days.length - 1] >= today ? days.filter(d => d < today) : days;
  if (previous.length) {
    const d = previous[previous.length - 1];
    const p = rth.filter(b => b.date === d);
    out.prev_high = pyRound(Math.max(...p.map(b => b.h)), 2);
    out.prev_low = pyRound(Math.min(...p.map(b => b.l)), 2);
    out.prev_close = pyRound(p[p.length - 1].c, 2);
    out.prev_session = d;
  }
  for (let k = days.length - 1; k >= 0; k--) {
    const d = days[k];
    const day = rth.filter(b => b.date === d);
    const vol = day.reduce((s, b) => s + b.v, 0);
    if (vol > 0) {
      const pv = day.reduce((s, b) => s + ((b.h + b.l + b.c) / 3) * b.v, 0);
      out.vwap = pyRound(pv / vol, 2); out.vwap_session = d; out.vwap_is_today = d === today;
      break;
    }
  }
  return out;
}

/* Build the same payload shape that app.py /api/levels returned. */
function compute(bars15, bars1, prepost, sourceLabel) {
  const warnings = [];
  const now = nowSec();
  const today = etParts(now).date;
  let spot, spotTs, spotSource, bars;
  if (bars1 && bars1.length) {
    spot = bars1[bars1.length - 1].c; spotTs = bars1[bars1.length - 1].t; spotSource = '1m bar'; bars = bars15;
  } else {
    bars = bars15;
    if (!bars.length) throw new Error('Yahoo returned no QQQ price data. Try again shortly.');
    let fb = prepost ? bars : bars.filter(isRegular);
    if (!fb.length) fb = bars;
    spot = fb[fb.length - 1].c; spotTs = fb[fb.length - 1].t; spotSource = '15m bar (fallback)';
  }
  if (!bars.length) throw new Error('Yahoo returned no QQQ 15-minute candles. Try again shortly.');
  const regular = bars.filter(isRegular);
  const dayset = new Set(regular.map(b => b.date));
  if (prepost) for (const b of bars) dayset.add(b.date);
  const days = [...dayset].sort();
  const keep = new Set(days.slice(-5));
  const selected = (prepost ? bars : regular).filter(b => keep.has(b.date));
  if (!selected.length) throw new Error('No QQQ candles were found for the selected sessions.');

  const minute = bars1 && bars1.length ? bars1 : [];
  const session = sessionLevels(minute.length ? minute : bars, today);
  if (session.prev_high === null) {
    const fs = sessionLevels(bars, today);
    for (const k of Object.keys(session)) if (session[k] === null && fs[k] !== null && fs[k] !== undefined) session[k] = fs[k];
  }
  const sr = detectLevels(selected, spot);
  const vw = vwapSeries(selected);
  const candles = selected.map(b => ({
    t: isoET(b.t, false), o: pyRound(b.o, 3), h: pyRound(b.h, 3), l: pyRound(b.l, 3), c: pyRound(b.c, 3), v: Math.trunc(b.v),
    ext: !isRegular(b), vwap: vw.has(b.t) ? vw.get(b.t) : null,
  }));
  const rthSrc = (minute.length ? minute : bars).filter(isRegular);
  const spotDate = etParts(spotTs).date;
  const earlier = rthSrc.filter(b => b.date < spotDate);
  const changeRef = earlier.length ? earlier[earlier.length - 1].c : null;
  const change = changeRef ? spot - changeRef : null;
  return {
    symbol: SYMBOL, interval: '15m', prepost: !!prepost,
    spot: pyRound(spot, 2), spot_ts: isoET(spotTs, false), spot_source: spotSource,
    change: change !== null ? pyRound(change, 2) : null,
    change_pct: changeRef ? pyRound(change / changeRef * 100, 3) : null,
    updated: isoET(now, true), updated_label: 'Updated ' + clockET(now) + ' ET',
    candles, sessions: [...keep].sort(), ...sr,
    walls: null, options_error: null, session, warnings,
    source: sourceLabel || 'Yahoo Finance · delayed free data',
    oi_note: 'Open interest is usually from the prior trading day.',
  };
}

/* ---------- fetching ---------- */
const YAHOO = (interval, range) => 'https://query1.finance.yahoo.com/v8/finance/chart/' + SYMBOL + '?interval=' + interval + '&range=' + range + '&includePrePost=true';
const PROXIES = [
  { name: 'allorigins', cors: true, url: u => 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u) },
  { name: 'codetabs', cors: true, url: u => 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(u) },
  { name: 'corsproxy.io', cors: true, url: u => 'https://corsproxy.io/?url=' + encodeURIComponent(u) },
];
let preferredProxy = null;
try { preferredProxy = localStorage.getItem('qqqLevels.proxy'); } catch (e) {}

async function fetchJson(url, timeoutMs, bust) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const full = bust ? url + (url.includes('?') ? '&' : '?') + '_=' + Date.now() : url;
    const r = await fetch(full, { cache: 'no-store', signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const text = await r.text();
    try { return JSON.parse(text); } catch (e) { throw new Error('Unreadable response'); }
  } finally { clearTimeout(timer); }
}

/* Returns {bars15, bars1, source, via}. Tries each proxy for both intervals. */
async function fetchCandles(onStatus) {
  const errors = [];
  const order = preferredProxy ? PROXIES.filter(p => p.name === preferredProxy).concat(PROXIES.filter(p => p.name !== preferredProxy)) : PROXIES.slice();
  for (const p of order) {
    try {
      if (onStatus) onStatus('Loading candles via ' + p.name + '…');
      const j15 = await fetchJson(p.url(YAHOO('15m', '15d')), 15000, false);
      const a = parseYahooChart(j15, 15);
      if (!a.bars.length) throw new Error('empty');
      let b1 = [];
      try { b1 = parseYahooChart(await fetchJson(p.url(YAHOO('1m', '5d')), 15000, false), 1).bars; } catch (e) { /* 15m fallback */ }
      preferredProxy = p.name;
      try { localStorage.setItem('qqqLevels.proxy', p.name); } catch (e) {}
      return { bars15: a.bars, bars1: b1, source: 'Yahoo Finance · delayed free data', via: 'Yahoo via ' + p.name };
    } catch (e) { errors.push(p.name + ': ' + (e.name === 'AbortError' ? 'timeout' : e.message)); }
  }
  // Fallback: Twelve Data demo feed (sends CORS headers, readable directly by the browser).
  try {
    if (onStatus) onStatus('Proxies unavailable · trying backup feed…');
    const t15 = parseTwelve(await fetchJson('https://api.twelvedata.com/time_series?symbol=QQQ&interval=15min&outputsize=1500&prepost=true&timezone=Exchange&apikey=demo', 15000, false), 15);
    if (!t15.bars.length) throw new Error('empty');
    let t1 = [];
    try { t1 = parseTwelve(await fetchJson('https://api.twelvedata.com/time_series?symbol=QQQ&interval=1min&outputsize=5000&prepost=true&timezone=Exchange&apikey=demo', 15000, false), 1).bars; } catch (e) {}
    // keep ~15 calendar days of 15m bars, like Yahoo range=15d
    const cutoff = nowSec() - 15 * 86400 - 6 * 3600;
    return { bars15: t15.bars.filter(b => b.t >= cutoff), bars1: t1, source: 'Twelve Data backup feed · delayed free data', via: 'Twelve Data (backup)' , proxyErrors: errors };
  } catch (e) { errors.push('twelvedata: ' + (e.name === 'AbortError' ? 'timeout' : e.message)); }
  const err = new Error('Could not load QQQ candles. All data routes failed.');
  err.details = errors;
  throw err;
}

/* Walls from the site's own morning brief (same origin). */
async function fetchBriefWalls() {
  const r = await fetch('../data/brief/latest.json?t=' + Date.now(), { cache: 'no-store' });
  if (!r.ok) throw new Error('Brief data HTTP ' + r.status);
  const d = await r.json();
  const w = (d.walls || []).find(x => x.sym === SYMBOL);
  if (!w) throw new Error('No QQQ walls in the brief.');
  const today = etParts(nowSec()).date;
  const stampIso = w.spot_ts || d.generated;
  const stampSec = Math.floor(new Date(stampIso).getTime() / 1000);
  const expiry = w.expiry;
  const dte = expiry ? Math.round((Date.parse(expiry + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / 86400000) : null;
  return {
    expiry, is0dte: expiry === today, dte, expiry_is_today: expiry === today, today,
    call_wall_oi: w.call_wall_oi ?? null, put_wall_oi: w.put_wall_oi ?? null,
    call_wall_gamma: w.call_wall_gamma ?? null, put_wall_gamma: w.put_wall_gamma ?? null,
    gamma_flip: w.gamma_flip ?? null, net_gex_musd: w.net_gex_musd ?? null, net_gex_sign: w.net_gex_sign ?? null,
    call_wall_oi_count: ((w.top_calls || []).find(x => x.k === w.call_wall_oi) || {}).oi ?? null,
    put_wall_oi_count: ((w.top_puts || []).find(x => x.k === w.put_wall_oi) || {}).oi ?? null,
    brief_generated: d.generated, stamp_iso: stampIso, stamp_label: isFinite(stampSec) ? clockET(stampSec) : '',
    stamp_date: isFinite(stampSec) ? etParts(stampSec).date : null,
    source: 'brief',
  };
}

global.QQQLevels = { fetchCandles, fetchBriefWalls, compute, parseYahooChart, parseTwelve, detectLevels, sessionLevels, etParts, clockET, isoET, pyRound, PROXIES };
})(typeof window !== 'undefined' ? window : globalThis);

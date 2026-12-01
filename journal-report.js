/* Daily report card + playbook scoring. Pure functions; computed on the fly, never stored in the repo. */
(function(root){
const TP=()=>root.TradeParser;
const DEFAULT_CFG={priceLo:0.01,priceHi:0.50,tickers:['QQQ'],amStart:9*60+30,amEnd:11*60+30,lateStart:15*60,lateEnd:15*60+30,maxTrades:2,maxLossMultiple:2,maxBlocks:4};
const RULE_COUNT=7;
const RULE_INTRO='Overarching base — the one-out-of-five principle: the 25% at +100% / 25% at +300% / 50% kite payoff is built so one clean winner can carry the day. These seven rules apply that principle. The old standalone 5-rule score and the “flat size after a $500 day” check are retired.';
const etMin=ts=>{ const s=TP().fmtET(ts); return +s.slice(11,13)*60+ +s.slice(14,16); };
const hhmm=ts=>TP().fmtET(ts).slice(11,16);
const median=a=>{ if(!a.length) return NaN; const s=a.slice().sort((x,y)=>x-y), m=s.length>>1; return s.length%2?s[m]:(s[m-1]+s[m])/2; };
const money=n=>(n<0?'-':'')+'$'+Math.abs(n).toLocaleString('en-US',{maximumFractionDigits:0});
const inMorning=(m,cfg)=>m>=cfg.amStart&&m<=cfg.amEnd;
const inLateScalp=(m,cfg)=>m>=cfg.lateStart&&m<=cfg.lateEnd;
const inAllowedWindow=(m,cfg)=>inMorning(m,cfg)||inLateScalp(m,cfg);
const firstTp=(r,mult)=>{ if(!(r.avgIn>0)) return null; return r.fills.filter(f=>f.side==='sell'&&f.price>=mult*r.avgIn).sort((a,b)=>a.ts-b.ts)[0]||null; };
const isPctQty=(sold,total,pct)=>{ const exact=total*pct, lo=Math.floor(exact), hi=Math.ceil(exact); return sold>=lo-1e-9&&sold<=hi+1e-9; };
const kiteProfit=r=>{ const hit=firstTp(r,2); if(!hit) return 0; const m=r.m||100;
  return r.fills.filter(f=>f.side==='sell'&&(f.ts>hit.ts||(f.ts===hit.ts&&f!==hit))).reduce((a,f)=>a+(f.price-r.avgIn)*f.qty*m,0); };

function rounds(execs){ // per contract round, with fills
  const T=TP(); const sums=T.summarize(execs);
  return sums.map(g=>{ const fills=execs.filter(x=>x.group===g.group).sort((a,b)=>a.ts-b.ts);
    const entry=fills.find(f=>/^entry/.test(f.tag)); return {...g,fills,entry,started:!!entry,ticker:fills[0].ticker,cost:g.bc*g.m}; });
}
function dayStats(execs){ const rs=rounds(execs); const pl=rs.reduce((a,r)=>a+r.netPl,0); const started=rs.filter(r=>r.started);
  return {rs,pl,started,avgPerTrade:started.length?started.reduce((a,r)=>a+r.cost,0)/started.length:NaN}; }

function report(day,execs,history,cfg){
  cfg={...DEFAULT_CFG,...(cfg||{})}; const {rs,pl,started,avgPerTrade}=dayStats(execs);
  const closed=rs.filter(r=>r.open===0), wins=closed.filter(r=>r.netPl>0), losses=closed.filter(r=>r.netPl<0);
  const holds=closed.map(r=>(r.last-r.first)/60000);
  const before10=started.filter(r=>etMin(r.entry.ts)<600).length, after10=started.length-before10;
  // re-entries within 15 min of a losing round closing
  const byStart=started.slice().sort((a,b)=>a.entry.ts-b.entry.ts); let reentries=0;
  losses.forEach(l=>{ if(byStart.some(r=>r!==l&&r.entry.ts>=l.last&&r.entry.ts-l.last<=15*60000)) reentries++; });
  const withAdds=rs.filter(r=>r.fills.some(f=>/^add/.test(f.tag))).length;
  const firstBlock=byStart[0];
  const firstQty=firstBlock&&firstBlock.entry&&isFinite(firstBlock.entry.qty)?firstBlock.entry.qty:(firstBlock?firstBlock.bq:NaN);
  const tpTimes=byStart.map(r=>{ const h=firstTp(r,2); return h?h.ts:NaN; }).filter(t=>isFinite(t));
  const firstTpTs=tpTimes.length?Math.min(...tpTimes):NaN;
  const rules=[];

  // 1. Window & ticker: 9:30–11:30 ET QQQ-only; Late Scalp 3:00–3:30 is the only exception
  { const bad=[]; started.forEach(r=>{ const m=etMin(r.entry.ts);
    if(!inAllowedWindow(m,cfg)) bad.push(`${r.label} entered ${hhmm(r.entry.ts)} (outside 9:30–11:30 and Late Scalp 3:00–3:30)`);
    if(!cfg.tickers.includes(r.ticker)) bad.push(`${r.ticker} not QQQ`); });
    rules.push({n:1,name:'9:30–11:30 ET, QQQ-only (Late Scalp 3:00–3:30 exception)',status:started.length===0?'na':bad.length?'broken':'ok',why:bad}); }

  // 2. Kite triggers: TP 100% → 1 kite; TP 100% twice → 2 kites
  { const bad=[]; let expected=0,got=0;
    started.forEach(r=>{ const hit=firstTp(r,2); if(!hit) return; expected++;
      const left=r.bq-hit.qty>1e-9||/partial/.test(hit.tag||'');
      if(left) got++; else if(r.bq>1) bad.push(`${r.label}: TP 100% at ${hhmm(hit.ts)} sold everything (no kite)`);
      else got++; });
    const why=bad.length?bad:(expected?[]:[ 'no TP 100% hit (no kite trigger)' ]);
    rules.push({n:2,name:'TP 100% triggers 1 kite; twice triggers 2 kites',status:started.length===0||!expected?'na':bad.length?'broken':'ok',why}); }

  // 3. Max 2 entries/day; one extra after a TP 100% hit, in that context
  { const bad=[];
    const beyond=byStart.slice(cfg.maxTrades);
    if(beyond.length){ const third=beyond[0];
      if(!isFinite(firstTpTs)) bad.push(`${started.length} entries (max ${cfg.maxTrades}; an extra is allowed only after TP 100%)`);
      else if(third.entry.ts<firstTpTs) bad.push(`${third.label}: extra entry at ${hhmm(third.entry.ts)} before TP 100% at ${hhmm(firstTpTs)}`); }
    rules.push({n:3,name:'Max 2 entries/day; one extra after TP 100%',status:started.length===0?'na':bad.length?'broken':'ok',why:bad}); }

  // 4. Replaces “1–3 trades, stop after first loss”: max 2 trades, 200% cap; kite profits may buffer extras
  { const bad=[];
    if(firstBlock&&isFinite(firstBlock.cost)){ const cap=cfg.maxLossMultiple*firstBlock.cost;
      if(pl<0&&-pl>cap+1e-6) bad.push(`day loss ${money(pl)} exceeds 200% cap ${money(cap)} (2× first block ${money(firstBlock.cost)})`); }
    let allowed=cfg.maxTrades; if(isFinite(firstTpTs)) allowed+=1;
    if(started.length>allowed){ const extras=byStart.slice(allowed); const extraCost=extras.reduce((a,r)=>a+(r.cost||0),0);
      const kProfit=started.reduce((a,r)=>a+kiteProfit(r),0);
      if(kProfit+1e-6<extraCost) bad.push(`${extras.length} trade(s) beyond the 2-trade + TP 100% extra; kite profit ${money(kProfit)} vs extra cost ${money(extraCost)}`); }
    rules.push({n:4,name:'Max 2 trades/day, 200% loss cap; kite profit may buffer extras',status:started.length===0?'na':bad.length?'broken':'ok',why:bad}); }

  // 5. Suggested entry $0.01–$0.50 (no hard price limit). Only “no add below average” is enforced.
  { const bad=[];
    rs.forEach(r=>{ let q=0,c=0; r.fills.forEach(f=>{ if(f.side==='buy'){ if(/^add/.test(f.tag)&&q>0&&f.price<c/q-1e-9) bad.push(`${r.label} added at $${f.price.toFixed(2)} below avg $${(c/q).toFixed(2)}`); q+=f.qty; c+=f.qty*f.price; } else if(q>0){ const k=Math.min(1,f.qty/q); c-=c*k; q=Math.max(0,q-f.qty); } }); });
    rules.push({n:5,name:'Suggested entry $0.01–$0.50 (no hard limit); no add below average',status:started.length===0?'na':bad.length?'broken':'ok',why:bad}); }

  // 6. Automatic TP: 25% at +100%, 25% at +300%, remainder 50% kite; closed by 15:30
  { const bad=[]; let reached=0;
    rs.forEach(r=>{ const hit100=firstTp(r,2), hit300=firstTp(r,4);
      if(hit100){ reached++;
        if(r.bq>1&&!isPctQty(hit100.qty,r.bq,0.25)) bad.push(`${r.label}: +100% exit sold ${hit100.qty} of ${r.bq} (expected ~25%)`);
        if(r.bq>1&&hit100.qty>=r.bq-1e-9) bad.push(`${r.label}: first +100% exit sold everything (need 25% TP, 50% kite)`); }
      if(hit300&&r.bq>1&&!isPctQty(hit300.qty,r.bq,0.25)) bad.push(`${r.label}: +300% exit sold ${hit300.qty} of ${r.bq} (expected ~25%)`);
      const late=r.fills.filter(f=>etMin(f.ts)>cfg.lateEnd&&f.side==='sell'); if(late.length) bad.push(`${r.label}: ${late[0].expired?'expired':'closed'} at ${hhmm(late[0].ts)} (after 15:30)`);
      if(r.open>0&&(!r.expiry||r.expiry<=day)) bad.push(`${r.label}: ${r.open} still open`); });
    rules.push({n:6,name:'Automatic TP: 25% at +100%, 25% at +300%, 50% kite; closed by 15:30',status:bad.length?'broken':reached?'ok':'na',why:bad.length?bad:reached?[]:['no position reached +100%']}); }

  // 7. Replaces “flat size after a $500 day”: today's size is locked to the first block (max 4 blocks of that size)
  { if(!firstBlock||!isFinite(firstQty)) rules.push({n:7,name:"Today's size locked to first block (max 4 blocks)",status:'na',why:['no trades today']});
    else { const bad=[];
      byStart.forEach(r=>{ const q=r.entry&&isFinite(r.entry.qty)?r.entry.qty:r.bq;
        if(q>firstQty+1e-9) bad.push(`${r.label}: ${q} contracts > first block ${firstQty}`);
        else if(r.bq>firstQty+1e-9) bad.push(`${r.label}: position grew to ${r.bq} contracts > first block ${firstQty}`); });
      if(started.length>cfg.maxBlocks) bad.push(`${started.length} blocks (max ${cfg.maxBlocks} of ${firstQty})`);
      rules.push({n:7,name:`Today's size locked to first block of ${firstQty} (max ${cfg.maxBlocks}×${firstQty})`,status:bad.length?'broken':'ok',why:bad}); } }

  rules.forEach(r=>r.why=[...new Set(r.why)]);
  const followed=rules.filter(r=>r.status!=='broken').length;
  return {day,pl,trades:started.length,rounds:rs.length,closed:closed.length,winRate:closed.length?wins.length/closed.length:NaN,
    avgWin:wins.length?wins.reduce((a,r)=>a+r.netPl,0)/wins.length:NaN,avgLoss:losses.length?losses.reduce((a,r)=>a+r.netPl,0)/losses.length:NaN,
    medianHold:median(holds),before10,after10,reentries,withAdds,avgPerTrade,rules,followed,wins:wins.length,losses:losses.length};
}
function history(allExecs){ const by={}; allExecs.forEach(e=>{ const d=TP().fmtET(e.ts).slice(0,10); (by[d]=by[d]||[]).push(e); });
  return Object.keys(by).sort().map(day=>{ const s=dayStats(by[day]); return {day,pl:s.pl,avgPerTrade:s.avgPerTrade,execs:by[day]}; }); }
function summaryText(r){ const pct=x=>isFinite(x)?Math.round(x*100)+'%':'—';
  const broken=r.rules.filter(x=>x.status==='broken'), n=r.rules.length||RULE_COUNT;
  return `${r.day} · P/L ${money(r.pl)} · ${r.trades} trade${r.trades===1?'':'s'} · win rate ${pct(r.winRate)} · avg win ${isFinite(r.avgWin)?money(r.avgWin):'—'} / avg loss ${isFinite(r.avgLoss)?money(r.avgLoss):'—'} · median hold ${isFinite(r.medianHold)?Math.round(r.medianHold)+'m':'—'} · entries <10AM ${r.before10} / ≥10AM ${r.after10} · quick re-entries after loss ${r.reentries} · positions with adds ${r.withAdds}\nPlaybook: ${r.followed}/${n} followed`+(broken.length?` — broke ${broken.map(b=>`#${b.n} ${b.name} (${b.why.join('; ')})`).join(' | ')}`:' ✓'); }
root.JournalReport={report,history,summaryText,DEFAULT_CFG,RULE_COUNT,RULE_INTRO};
})(typeof window!=='undefined'?window:globalThis);

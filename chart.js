/* Apex Book chart (model 2): one card per trade. Exits (TP / SL) are rows on the card, each with a qty and a price.
   Presets (TP 100% = 50% of the entry at 2x, TP 300% = 25% at 4x, TP 1000% at 11x) only quick-fill the exit row. Re-entries are opt-in. */
(function(root){
  var STORAGE_KEY='apex-chart-state';
  var TREES=['1','2'];
  var QUICK_QTY=[4,8,12,16,20];
  var PRICE_PRESETS=[0.15,0.20,0.25,0.30];
  var DEFAULT_PRICE=0.20;
  var DEFAULT_STRIKE=670;
  var MAX_QTY=9999;
  var HISTORY_MAX=30;

  var MODEL=2;            /* v2 model: one card per trade, exits are rows */
  var MAX_TRADES=6;       /* hard cap on total entries (2 + TP hits, never more than this) */
  function newState(){ return {v:1, m:MODEL, seq:0, trees:{'1':[],'2':[]}, names:{'1':'','2':''}, history:[]}; }

  function round2(n){ return Math.round(n*100)/100; }
  function toNum(v){ var n=Number(String(v==null?'':v).trim()); return isFinite(n)?n:NaN; }

  function parsePrice(raw){
    var s=String(raw==null?'':raw).trim();
    if(s===''||s==='.') return null;
    var n=Number(s);
    if(!isFinite(n)||n<=0) return null;
    return n;
  }
  function parseQty(raw){
    var s=String(raw==null?'':raw).trim();
    if(!/^\d{1,4}$/.test(s)) return null;
    var n=parseInt(s,10);
    return n>=1?n:null;
  }
  function parseRemaining(raw){
    var s=String(raw==null?'':raw).trim();
    if(s==='') return null;
    var n=Number(s);
    if(!isFinite(n)||n<0) return null;
    return Math.min(MAX_QTY,Math.floor(n));
  }

  /* 50% sold at TP 100% (recovers cost), 25% at TP 300%, 25% kite. */
  function splitQty(qty){
    var q=Math.max(0,Math.floor(qty));
    var quarter=Math.max(1,Math.round(q*0.25));
    var kite=Math.min(q,quarter);
    var tp300=Math.min(Math.max(0,q-kite),quarter);
    return {tp100:q-kite-tp300,tp300:tp300,kite:kite};
  }

  function targets(price){ return {tp100:price*2,tp300:price*4,tp1000:price*11}; }
  function cost(qty,price){ return round2(qty*price*100); }

  function label(tree,idx){ return idx===0?tree:tree+String.fromCharCode(65+idx); }

  /* Approximate ET clock, e.g. "10:14 AM ET". */
  function formatET(when){
    var d=when instanceof Date?when:new Date(when);
    if(isNaN(d.getTime())) return '';
    var s=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit',hour12:true}).format(d);
    return s.replace(/\s+/g,' ')+' ET';
  }
  function formatDateET(when){
    var d=when instanceof Date?when:new Date(when);
    return new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',weekday:'long',year:'numeric',month:'long',day:'numeric'}).format(d);
  }
  function etParts(d){
    var o={};
    new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})
      .formatToParts(d).forEach(function(p){ o[p.type]=parseInt(p.value,10); });
    if(o.hour===24) o.hour=0;
    return o;
  }
  /* Parse a typed time ("9:42 AM ET", "10:15", "2pm") on the same ET date as refIso. Returns ISO or null. */
  function parseTimeText(text,refIso){
    var s=String(text==null?'':text).trim().toUpperCase().replace(/\s*ET$/,'').replace(/\./g,'').trim();
    var m=/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM|A|P)?$/.exec(s);
    if(!m) return null;
    var h=parseInt(m[1],10), min=m[2]==null?0:parseInt(m[2],10), mer=m[3]?m[3].charAt(0):'';
    if(min>59) return null;
    if(mer){
      if(h<1||h>12) return null;
      if(mer==='P'&&h!==12) h+=12;
      if(mer==='A'&&h===12) h=0;
    }else{
      if(h>23) return null;
      if(h>=1&&h<=6) h+=12;   /* no AM/PM: 1-6 means afternoon, 7-12 morning/noon, 13-23 as typed */
    }
    var ref=new Date(refIso); if(isNaN(ref.getTime())) ref=new Date();
    var p=etParts(ref);
    var guess=Date.UTC(p.year,p.month-1,p.day,h,min);
    var inst=guess;
    for(var i=0;i<3;i++){
      var q=etParts(new Date(inst));
      var wall=Date.UTC(q.year,q.month-1,q.day,q.hour,q.minute);
      inst=inst+(guess-wall);
    }
    return new Date(inst).toISOString();
  }
  function stamp(now){
    var d=now==null?new Date():(now instanceof Date?now:new Date(now));
    return d.toISOString();
  }

  function allBlocks(state){
    var out=[];
    TREES.forEach(function(t){ state.trees[t].forEach(function(b,i){ out.push({tree:t,idx:i,b:b}); }); });
    return out;
  }

  /* Day block size = contract size of the first block entered. */
  function lockedSize(state){
    var first=null;
    allBlocks(state).forEach(function(x){ if(first==null||x.b.n<first.n) first=x.b; });
    return first?first.qty:null;
  }

  /* ---------- exits & P&L (model 2) ---------- */
  function exitsOf(b){ return b&&Array.isArray(b.exits)?b.exits:[]; }
  function soldQty(b){ return exitsOf(b).reduce(function(n,x){ return n+(x.qty||0); },0); }
  /* Contracts still open on the card ("N left"). A finished card has none. */
  function leftQty(b){
    if(!b||b.done) return 0;
    return Math.max(0,b.qty-soldQty(b));
  }
  function exitProceeds(b){ return round2(exitsOf(b).reduce(function(n,x){ return n+(x.qty||0)*(x.price||0)*100; },0)); }
  function hasTp(b){ return !!(b&&(b.legacyTp||exitsOf(b).some(function(x){ return x.kind==='tp'; }))); }
  function hasSl(b){ return exitsOf(b).some(function(x){ return x.kind==='sl'; }); }
  function blockStatus(b){ return b.done?'done':hasTp(b)?'tp':hasSl(b)?'sl':'open'; }

  /* Optional "Now $" estimate for what is still open. */
  function kiteValue(b){
    if(!b||b.curPrice==null) return null;
    var l=leftQty(b);
    if(!(l>0)) return null;
    return round2(l*b.curPrice*100);
  }
  /* Signed P&L of a card = everything sold - everything paid (+ optional estimate of what is left).
     b.adj is only set by migration so old saved cards keep the exact number they showed before. */
  function blockLocked(b){
    var base=exitProceeds(b)-cost(b.qty,b.price)+(+b.adj||0);
    var kv=kiteValue(b);
    if(kv!=null) base+=kv;
    return round2(base);
  }

  function derive(state){
    var blocks=allBlocks(state);
    var tpHits=0, openCards=0, openQty=0, capital=0, est=0;
    blocks.forEach(function(x){
      var b=x.b;
      capital+=blockLocked(b);
      if(hasTp(b)) tpHits++;
      var l=leftQty(b);
      if(l>0){ openCards++; openQty+=l; }
      var kv=kiteValue(b); if(kv!=null) est+=kv;
    });
    return {
      lockedSize:lockedSize(state),
      trades:blocks.length,
      allowed:Math.min(MAX_TRADES,2+tpHits),
      maxTrades:MAX_TRADES,
      tpHits:tpHits,
      openCards:openCards,
      openQty:openQty,
      lockedCapital:round2(capital),
      estValue:round2(est),
      lossCapPct:200
    };
  }

  function snapshot(state){
    state.history.push(JSON.stringify({seq:state.seq,trees:state.trees}));
    if(state.history.length>HISTORY_MAX) state.history.shift();
  }
  function undo(state){
    if(!state.history.length) return false;
    var s=JSON.parse(state.history.pop());
    state.seq=s.seq; state.trees=s.trees;
    migrateTrees(state);
    return true;
  }

  /* An empty tree can always take its first entry. A re-entry is opt-in and needs: the last card in that tree
     has taken a TP, and total entries are below 2 + TP hits (hard cap MAX_TRADES). */
  function canAdd(state,tree){
    if(TREES.indexOf(tree)<0) return false;
    var arr=state.trees[tree], d=derive(state);
    if(!arr.length) return d.trades<MAX_TRADES;
    if(!hasTp(arr[arr.length-1])) return false;
    return d.trades<d.allowed;
  }
  function reentryBlocked(state,tree){
    var arr=state.trees[tree];
    if(!arr||!arr.length||!hasTp(arr[arr.length-1])) return false;
    return !canAdd(state,tree);
  }

  function maxQtyAllowed(state){
    var l=lockedSize(state);
    return l==null?MAX_QTY:l;
  }

  function addEntry(state,tree,priceRaw,qtyRaw,now,side,name){
    if(!canAdd(state,tree)) return {ok:false,error:'Branch not open'};
    var price=parsePrice(priceRaw);
    if(price==null) return {ok:false,error:'Enter entry price'};
    var qty=qtyRaw==null||String(qtyRaw).trim()===''?lockedSize(state):parseQty(qtyRaw);
    if(qty==null) return {ok:false,error:'Enter contracts (1–9999)'};
    var max=maxQtyAllowed(state), clamped=false;
    if(qty>max){ qty=max; clamped=true; }
    snapshot(state);
    state.seq+=1;
    var nm=name==null?'':String(name).trim();
    if(!nm && state.names && state.names[tree]){ nm=String(state.names[tree]).trim(); state.names[tree]=''; }
    state.trees[tree].push({
      n:state.seq, m:MODEL, qty:qty, price:price, side:side==='put'?'put':'call',
      name:nm, exits:[], done:false, curPrice:null, legacyTp:false, adj:0,
      t:{entry:stamp(now)}
    });
    return {ok:true,qty:qty,clamped:clamped,max:max,
      info:{cost:cost(qty,price),targets:targets(price),split:splitQty(qty)}};
  }

  function getBlock(state,tree,idx){
    var arr=state.trees[tree];
    return arr&&arr[idx]?arr[idx]:null;
  }

  /* One-tap presets: they only FILL the exit row. TP 100% = 50% of the entry at 2x, TP 300% = 25% at 4x,
     TP 1000% = the kite share (25%) at 11x.
     Qty is capped at what is left. */
  function presetFor(b,name){
    var sp=splitQty(b.qty), tg=targets(b.price), left=leftQty(b);
    var nm=name==='tp1000'?'tp1000':name==='tp300'?'tp300':'tp100';
    var q=Math.min(left,Math.max(1,nm==='tp1000'?sp.kite:nm==='tp300'?sp.tp300:sp.tp100));
    return {name:nm,qty:left>0?q:0,price:+tg[nm].toFixed(4)};
  }

  /* Sell some/all of what is left: kind 'tp' or 'sl' (the old 'sell' means tp). Qty blank = all left,
     bigger than left = capped at left. Selling the last contract finishes the card. */
  function addExit(state,tree,idx,kind,priceRaw,qtyRaw,now,preset){
    var b=getBlock(state,tree,idx);
    if(!b) return {ok:false,error:'No such entry'};
    if(kind==='sell') kind='tp';
    if(kind!=='tp'&&kind!=='sl') return {ok:false,error:'Unknown exit'};
    var left=leftQty(b);
    if(b.done||left<=0) return {ok:false,error:'Nothing left to sell'};
    var pt=String(priceRaw==null?'':priceRaw).trim();
    var price=pt===''?NaN:Number(pt);
    if(!isFinite(price)||price<0) return {ok:false,error:'Enter the '+(kind==='sl'?'SL':'TP')+' price'};
    var qt=String(qtyRaw==null?'':qtyRaw).trim();
    var qty, capped=false;
    if(qt==='') qty=left;
    else{
      qty=parseQty(qt);
      if(qty==null) return {ok:false,error:'Enter contracts (1\u20139999)'};
    }
    if(qty>left){ qty=left; capped=true; }
    snapshot(state);
    if(!Array.isArray(b.exits)) b.exits=[];
    var row={kind:kind,qty:qty,price:price,t:stamp(now)};
    if(preset==='tp100'||preset==='tp300'||preset==='tp1000') row.preset=preset;
    b.exits.push(row);
    var rest=leftQty(b);
    if(rest<=0){ b.done=true; if(b.t) b.t.done=stamp(now); }
    return {ok:true,kind:kind,qty:qty,left:rest,finished:rest<=0,capped:capped,proceeds:round2(qty*price*100)};
  }


  /* Fast entry defaults: price around 0.20, QQQ strike around 670, contracts in steps of 4. */
  function fmtPriceInput(n){
    var r=Math.round(n*100)/100;
    return r.toFixed(2);
  }
  function nudgePrice(raw,delta){
    var n=Number(String(raw==null?'':raw).trim());
    if(!isFinite(n)||n<=0) n=DEFAULT_PRICE;
    n=Math.round((n+Number(delta))*100)/100;
    if(n<0.01) n=0.01;
    return fmtPriceInput(n);
  }
  function sideWord(side){ return side==='put'?'put':'call'; }
  function defaultTradeName(strike,side){
    var k=Math.round(Number(strike));
    if(!isFinite(k)||k<1) k=DEFAULT_STRIKE;
    return 'QQQ '+k+' '+sideWord(side);
  }
  function strikeInName(name){
    var m=/^(?:QQQ\s+)?(\d{2,5}(?:\.\d{1,2})?)/i.exec(String(name==null?'':name).trim());
    if(!m){
      m=/(\d{2,5}(?:\.\d{1,2})?)/.exec(String(name==null?'':name));
    }
    return m?Number(m[1]):null;
  }
  /* Move the strike inside "QQQ {strike} {call|put}" and keep the current Call/Put. */
  function nudgeStrike(name,delta,side){
    var right=sideWord(side);
    var raw=String(name==null?'':name).trim();
    var k=strikeInName(raw);
    if(k==null) k=DEFAULT_STRIKE;
    k=Math.round(k+Number(delta));
    if(k<1) k=1;
    var m=/^(?:QQQ\s+)?(\d{2,5}(?:\.\d{1,2})?)\s*(?:[cp]|calls?|puts?)?\s*$/i.exec(raw);
    if(m||raw==='') return 'QQQ '+k+' '+right;
    if(/\d{2,5}(?:\.\d{1,2})?/.test(raw)){
      return completeOptionName(raw.replace(/\d{2,5}(?:\.\d{1,2})?/, String(k)), side);
    }
    return 'QQQ '+k+' '+right;
  }
  function nudgeQty(raw,delta,locked){
    var n=parseInt(String(raw==null?'':raw).trim(),10);
    var step=Number(delta)||0;
    if(!isFinite(n)||n<1) n=(locked!=null?locked:4);
    else n=n+step;
    var max=locked!=null?locked:MAX_QTY;
    var min=(locked!=null&&locked<4)?Math.max(1,locked):4;
    if(n<min) n=min;
    if(n>max) n=max;
    if(n<1) n=1;
    return n;
  }
  /* Default exit qty: half of what is still open, at least 1. */
  function halfRemainingQty(left){
    var l=Math.floor(Number(left)||0);
    if(l<=0) return 0;
    return Math.max(1,Math.floor(l/2));
  }
  function spotStrikeFromBrief(data){
    if(!data||typeof data!=='object') return null;
    var spot=null;
    if(data.strategy&&isFinite(+data.strategy.spot)&&+data.strategy.spot>0) spot=+data.strategy.spot;
    if(spot==null&&Array.isArray(data.walls)){
      for(var i=0;i<data.walls.length;i++){
        var w=data.walls[i];
        if(w&&String(w.sym||'').toUpperCase()==='QQQ'&&isFinite(+w.spot)&&+w.spot>0){ spot=+w.spot; break; }
      }
    }
    if(spot==null) return null;
    var k=Math.round(spot);
    return k>=1?k:null;
  }

  /* If the trade-name field is a strike (or QQQ + strike + optional call/put),
     fill "QQQ {strike} {call|put}". Switching side swaps the word and never doubles it. */
  function completeOptionName(text,side){
    var right=side==='put'?'put':'call';
    var raw=String(text==null?'':text).trim();
    if(raw==='') return raw;
    var m=/^(?:QQQ\s+)?(\d{2,5}(?:\.\d{1,2})?)\s*(?:([cp]|calls?|puts?))?$/i.exec(raw);
    if(m) return 'QQQ '+m[1]+' '+right;
    if(/\b(calls?|puts?)\b/i.test(raw)) return raw.replace(/\b(calls?|puts?)\b/i,right);
    return raw;
  }

  function setCurrentPrice(state,tree,idx,raw){
    var b=getBlock(state,tree,idx);
    if(!b) return false;
    if(raw==null||String(raw).trim()===''){ b.curPrice=null; return true; }
    var n=parsePrice(raw);
    if(n==null) return false;
    b.curPrice=n;
    return true;
  }
  function setBlockName(state,tree,idx,text){
    var b=getBlock(state,tree,idx);
    if(!b) return false;
    b.name=String(text==null?'':text);
    return true;
  }

  /* Undo on a card: the last exit row goes first; an untouched last card is removed. */
  function canUndoBlock(state,tree,idx){
    var arr=state.trees[tree], b=arr&&arr[idx];
    if(!b) return false;
    var ex=exitsOf(b);
    if(ex.length){
      if(idx<arr.length-1){
        var keepsTp=!!b.legacyTp||ex.slice(0,-1).some(function(x){ return x.kind==='tp'; });
        if(!keepsTp) return false;     /* a re-entry hangs off this TP */
      }
      return true;
    }
    return idx===arr.length-1;
  }
  function undoBlock(state,tree,idx){
    if(!canUndoBlock(state,tree,idx)) return false;
    var arr=state.trees[tree], b=arr[idx];
    snapshot(state);
    if(exitsOf(b).length){
      b.exits.pop();
      b.done=false;
      if(b.t) delete b.t.done;
      return true;
    }
    arr.splice(idx,1);
    return true;
  }
  function getTimeValue(b,key){
    var m=/^x(\d+)$/.exec(key);
    if(m){ var ex=exitsOf(b)[+m[1]]; return ex?ex.t:null; }
    return b&&b.t?b.t[key]:null;
  }
  function setTime(state,tree,idx,key,text){
    var b=getBlock(state,tree,idx);
    if(!b) return false;
    var cur=getTimeValue(b,key);
    if(!cur) return false;
    var iso=parseTimeText(text,cur);
    if(!iso) return false;
    var m=/^x(\d+)$/.exec(key);
    if(m) exitsOf(b)[+m[1]].t=iso; else b.t[key]=iso;
    return true;
  }

  /* ---------- migration: saved model-1 states (tp100 / kite / sl / dead / split overrides) -> cards with exit rows ---------- */
  function lgSlQty(b){
    if(!b||!b.sl) return 0;
    var n=b.slQty;
    if(n==null||n==='') return 0;
    n=Math.floor(Number(n));
    if(!isFinite(n)||n<0) return 0;
    return Math.min(b.qty,n);
  }
  function lgRunnerExits(b){ return exitsOf(b).filter(function(x){ return x&&x.phase==='runner'; }); }
  function lgRunnerQty(b){ return lgRunnerExits(b).reduce(function(n,x){ return n+(x.qty||0); },0); }
  function lgRem(b){ return b.sl?Math.max(0,b.qty-lgSlQty(b)-lgRunnerQty(b)):b.qty; }
  function lgSplit(b){
    var wq=lgRem(b), pre=splitQty(wq), o=b.split;
    if(!o||(o.tp100==null&&o.tp300==null)) return {s:pre,manual:false};
    var a=o.tp100==null?null:Math.max(0,Math.min(wq,Math.floor(o.tp100)));
    var c=o.tp300==null?null:Math.max(0,Math.min(wq,Math.floor(o.tp300)));
    var t100=a!=null?a:Math.min(pre.tp100,wq-(c==null?0:c));
    var t300=c!=null?Math.min(c,wq-t100):Math.min(pre.tp300,wq-t100);
    return {s:{tp100:t100,tp300:t300,kite:wq-t100-t300},manual:true};
  }
  function lgSum(b){ return round2(exitsOf(b).reduce(function(n,x){ return n+(x.qty||0)*(x.price||0)*100; },0)); }
  /* The number the old card showed (without the optional Now $ estimate), minus the cost of contracts the
     short-lived runner rows sold without charging (a bug in the one build that had them). */
  function lgPnl(b){
    var p=b.price, slq=lgSlQty(b), r=lgRem(b), sl=0, rest=0;
    if(slq) sl=b.slPrice==null?-cost(slq,p):round2(slq*(b.slPrice-p)*100);
    if(b.status==='dead'){
      if(r) rest=b.deadPrice==null?-cost(r,p):round2(r*(b.deadPrice-p)*100);
      rest+=lgSum(b);
    }else if(b.status==='tp100'){
      var sp=lgSplit(b);
      if(sp.manual) rest=round2(sp.s.tp100*p*2*100+(b.tp300?sp.s.tp300*p*4*100:0)-cost(r,p));
      else rest=b.tp300?cost(r,p):0;
      rest+=lgSum(b);
    }else{
      rest=round2((r?-cost(r,p):0)+lgSum(b));
    }
    return round2(sl+rest-cost(lgRunnerQty(b),p));
  }
  function migrateBlock(b){
    if(!b||b.m===MODEL) return b;
    if(b.status==='notp'){     /* oldest format: No TP == SL on everything */
      b.status='sl'; b.sl=true;
      if(b.slQty==null) b.slQty=b.qty;
      if(b.slPrice==null && b.noTpPrice!=null) b.slPrice=b.noTpPrice;
    }
    if(b.sl==null) b.sl=!!(b.slQty||b.slPrice||b.status==='sl'||b.status==='dead');
    if(b.status!=='open'&&b.status!=='sl'&&b.status!=='tp100'&&b.status!=='dead') b.status='open';
    var t=b.t||{}, entryT=t.entry||stamp(null), p=b.price, q=b.qty;
    var legacy=lgPnl(b), rows=[], left=q, seq=0;
    function add(kind,qty,price,when,extra){
      qty=Math.min(Math.max(0,Math.floor(qty||0)),left);
      if(qty<=0) return;
      left-=qty;
      var row={kind:kind,qty:qty,price:price,t:when||entryT,_o:seq++};
      if(extra) for(var k in extra) row[k]=extra[k];
      rows.push(row);
    }
    var slq=lgSlQty(b);
    if(slq) add('sl',slq,b.slPrice==null?0:b.slPrice,t.sl,b.slPrice==null?{est:true}:null);
    lgRunnerExits(b).forEach(function(x){ add(x.kind==='sl'?'sl':'tp',x.qty,x.price||0,x.t); });
    if(b.status==='tp100'){
      var sp=lgSplit(b).s;
      add('tp',sp.tp100,p*2,t.decision,{preset:'tp100'});
      if(b.tp300) add('tp',sp.tp300,p*4,t.tp300,{preset:'tp300'});
      exitsOf(b).filter(function(x){ return !(x&&x.phase==='runner'); }).forEach(function(x){ add(x.kind==='sl'?'sl':'tp',x.qty,x.price||0,x.t); });
    }else if(b.status==='dead'){
      var r=lgRem(b);
      add('sl',r,b.deadPrice==null?0:b.deadPrice,t.dead,b.deadPrice==null?{est:true}:null);
    }
    rows.sort(function(a,c){ return a.t<c.t?-1:a.t>c.t?1:a._o-c._o; });
    rows.forEach(function(x){ delete x._o; });
    var nb={
      n:b.n, m:MODEL, qty:q, price:p, side:b.side==='put'?'put':'call', name:b.name==null?'':b.name,
      exits:rows, done:!!(b.done||b.status==='dead'||left<=0), curPrice:b.curPrice==null?null:b.curPrice,
      legacyTp:b.status==='tp100', adj:0, t:{entry:entryT}
    };
    if(t.done) nb.t.done=t.done; else if(nb.done) nb.t.done=t.dead||(rows.length?rows[rows.length-1].t:entryT);
    var now=round2(exitProceeds(nb)-cost(q,p));
    var diff=round2(legacy-now);
    if(Math.abs(diff)>=0.005) nb.adj=diff;
    return nb;
  }
  function migrateTrees(s){
    var changed=false;
    TREES.forEach(function(t){
      if(!Array.isArray(s.trees[t])) s.trees[t]=[];
      s.trees[t]=s.trees[t].filter(Boolean).map(function(b){
        if(b.m!==MODEL){ changed=true; return migrateBlock(b); }
        if(!Array.isArray(b.exits)) b.exits=[];
        return b;
      });
    });
    s.m=MODEL;
    return changed;
  }

  function load(storage){
    try{
      var raw=storage&&storage.getItem(STORAGE_KEY);
      if(!raw) return newState();
      var s=JSON.parse(raw);
      if(!s||s.v!==1||!s.trees) return newState();
      TREES.forEach(function(t){ if(!Array.isArray(s.trees[t])) s.trees[t]=[]; });
      if(!Array.isArray(s.history)) s.history=[];
      s.seq=s.seq||0;
      if(!s.names) s.names={'1':'','2':''};
      TREES.forEach(function(t){
        if(typeof s.names[t]!=='string') s.names[t]='';
        if(s.names[t] && s.trees[t] && s.trees[t][0] && !s.trees[t][0].name){
          s.trees[t][0].name=s.names[t];
        }
      });
      if(migrateTrees(s)){
        s.history=[];     /* old undo snapshots are model-1 shaped */
        try{ if(!storage.getItem(STORAGE_KEY+'-pre-model2')) storage.setItem(STORAGE_KEY+'-pre-model2',raw); }catch(e){}
      }
      TREES.forEach(function(t){ s.trees[t].forEach(function(b){ if(b.name==null) b.name=''; if(b.adj==null) b.adj=0; }); });
      return s;
    }catch(e){ return newState(); }
  }
  function save(storage,state){
    try{ storage.setItem(STORAGE_KEY,JSON.stringify(state)); }catch(e){}
  }

  function setName(state,tree,text){
    if(TREES.indexOf(tree)<0) return false;
    if(!state.names) state.names={'1':'','2':''};
    state.names[tree]=String(text==null?'':text);
    if(state.trees[tree] && state.trees[tree][0]) state.trees[tree][0].name=state.names[tree];
    return true;
  }

  function formatMoney(n){
    if(n==null||!isFinite(n)) return '—';
    return '$'+Number(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  }
  function formatSignedMoney(n){
    if(n==null||!isFinite(n)) return '—';
    if(n===0) return '$0.00';
    return (n<0?'-':'+')+formatMoney(Math.abs(n));
  }
  function capitalTone(n,trades){
    if(!trades) return '';
    return n<0?'neg':'pos';
  }
  function formatPrice(n){
    if(n==null||!isFinite(n)) return '—';
    var r=+Number(n).toFixed(4);
    var s=String(r);
    var dec=(s.split('.')[1]||'').length;
    return '$'+(dec<2?r.toFixed(2):s);
  }
  function esc(s){ return String(s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];}); }

  var api={
    STORAGE_KEY:STORAGE_KEY,TREES:TREES,QUICK_QTY:QUICK_QTY,MODEL:MODEL,MAX_TRADES:MAX_TRADES,
    newState:newState,splitQty:splitQty,targets:targets,cost:cost,label:label,
    formatET:formatET,formatDateET:formatDateET,lockedSize:lockedSize,
    exitsOf:exitsOf,soldQty:soldQty,leftQty:leftQty,exitProceeds:exitProceeds,hasTp:hasTp,hasSl:hasSl,blockStatus:blockStatus,
    blockLocked:blockLocked,kiteValue:kiteValue,presetFor:presetFor,addExit:addExit,
    derive:derive,canAdd:canAdd,reentryBlocked:reentryBlocked,maxQtyAllowed:maxQtyAllowed,addEntry:addEntry,
    completeOptionName:completeOptionName,nudgePrice:nudgePrice,nudgeStrike:nudgeStrike,nudgeQty:nudgeQty,
    halfRemainingQty:halfRemainingQty,defaultTradeName:defaultTradeName,spotStrikeFromBrief:spotStrikeFromBrief,
    PRICE_PRESETS:PRICE_PRESETS,DEFAULT_PRICE:DEFAULT_PRICE,DEFAULT_STRIKE:DEFAULT_STRIKE,setCurrentPrice:setCurrentPrice,setTime:setTime,parseTimeText:parseTimeText,
    setName:setName,setBlockName:setBlockName,undo:undo,undoBlock:undoBlock,canUndoBlock:canUndoBlock,load:load,save:save,
    migrateBlock:migrateBlock,
    parsePrice:parsePrice,parseQty:parseQty,
    formatMoney:formatMoney,formatSignedMoney:formatSignedMoney,capitalTone:capitalTone,formatPrice:formatPrice
  };

  /* ---------- UI ---------- */
  var state, ui={form:null,msg:'',draft:{},strike:670,nameTouched:false};

  function $(id){ return document.getElementById(id); }
  function persist(){ save(root.localStorage,state); }
  function dkey(tree,idx){ return tree+':'+idx; }

  function tstamp(b,key,tree,idx){
    var v=getTimeValue(b,key);
    if(!v) return '';
    var txt=formatET(v);
    return '<input class="ts" type="text" data-ts data-t="'+tree+'" data-i="'+idx+'" data-k="'+key+'" value="'+esc(txt)+'" style="width:'+(txt.length+1)+'ch" aria-label="Edit time" title="Tap to edit time">';
  }

  function renderSummary(){
    var d=derive(state);
    $('sumKites').textContent=d.openQty;
    $('sumKitesSub').textContent=d.openCards+(d.openCards===1?' position':' positions');
    var cap=$('sumCapital');
    cap.textContent=formatSignedMoney(d.lockedCapital);
    cap.classList.toggle('neg', d.trades>0 && d.lockedCapital<0);
    cap.classList.toggle('pos', d.trades>0 && d.lockedCapital>=0);
    $('sumBlock').textContent=d.lockedSize==null?'Not set':d.lockedSize;
    $('sumTrades').textContent=d.trades+' / '+d.allowed;
    $('sumTradesSub').textContent='2 + TP hits (max '+d.maxTrades+')';
    $('undoBtn').disabled=!state.history.length;
    renderPrintHead(d);
  }

  function renderPrintHead(d){
    var el=$('printHead');
    if(!el) return;
    el.querySelector('[data-print-date]').textContent=formatDateET(new Date())+' · printed '+formatET(new Date());
    el.querySelector('[data-print-sum]').textContent=
      'Open '+d.openQty+' contracts in '+d.openCards+' positions · Locked Capital '+formatSignedMoney(d.lockedCapital)+
      ' · Locked Block '+(d.lockedSize==null?'Not set':d.lockedSize);
  }

  function formHtml(tree,idx){
    var locked=lockedSize(state), max=maxQtyAllowed(state);
    var lab=label(tree,idx);
    var qtyVal=locked!=null?locked:'4';
    var quick=QUICK_QTY.map(function(q){
      var off=locked!=null&&q>locked;
      return '<button type="button" data-action="quick" data-q="'+q+'"'+(off?' disabled':'')+'>'+q+'</button>';
    }).join('');
    var prices=PRICE_PRESETS.map(function(p){
      return '<button type="button" data-action="price-preset" data-p="'+fmtPriceInput(p)+'">'+fmtPriceInput(p)+'</button>';
    }).join('');
    var nameVal=defaultTradeName(ui.strike||DEFAULT_STRIKE,'call');
    return '<form class="entry-form" data-form="'+tree+'" data-side="call" autocomplete="off">'+
      '<div class="ef-title">'+(idx>0?'Re-entry ':'Entry ')+esc(lab)+'</div>'+
      '<input class="tname" name="tname" type="text" maxlength="80" value="'+esc(nameVal)+'" placeholder="Trade name (e.g. 670, then tap Call or Put)" aria-label="Trade name">'+
      '<div class="prow" role="group" aria-label="Strike nudge">'+
        '<button type="button" data-action="strike-nudge" data-d="-5">−5</button>'+
        '<button type="button" data-action="strike-nudge" data-d="-1">−1</button>'+
        '<button type="button" data-action="strike-nudge" data-d="1">+1</button>'+
        '<button type="button" data-action="strike-nudge" data-d="5">+5</button>'+
      '</div>'+
      '<div class="side-row" role="group" aria-label="QQQ side"><button type="button" class="on call" data-action="side" data-s="call">QQQ Call</button><button type="button" class="put" data-action="side" data-s="put">QQQ Put</button></div>'+
      '<label>Entry price<input name="price" type="text" inputmode="decimal" value="0.20" placeholder="0.20" aria-label="Entry price"></label>'+
      '<div class="prow" role="group" aria-label="Price presets">'+prices+'</div>'+
      '<div class="prow" role="group" aria-label="Price nudge">'+
        '<button type="button" data-action="price-nudge" data-d="-0.05">−0.05</button>'+
        '<button type="button" data-action="price-nudge" data-d="-0.01">−0.01</button>'+
        '<button type="button" data-action="price-nudge" data-d="0.01">+0.01</button>'+
        '<button type="button" data-action="price-nudge" data-d="0.05">+0.05</button>'+
      '</div>'+
      '<div class="hint">$0.01–$0.50 · no add below average</div>'+
      '<label>Contracts<input name="qty" type="text" inputmode="numeric" maxlength="4" value="'+qtyVal+'" placeholder="e.g. 8" aria-label="Contracts"></label>'+
      '<div class="qrow">'+quick+'</div>'+
      '<div class="qrow qty-nudge">'+
        '<button type="button" data-action="qty-nudge" data-d="-4">−4</button>'+
        '<button type="button" data-action="qty-nudge" data-d="4">+4</button>'+
      '</div>'+
      (locked!=null?'<div class="hint">Max '+max+' (day block)</div>':'')+
      '<div class="err" data-err>'+esc(ui.msg||'')+'</div>'+
      '<div class="ef-btns"><button type="submit" class="primary">Add</button><button type="button" data-action="cancel">Cancel</button></div>'+
      '</form>';
  }

  function blockHtml(tree,idx,b){
    var lab=label(tree,idx), tg=targets(b.price), left=leftQty(b);
    var pnl=blockLocked(b), tone=pnl<0?'neg':'pos', key=dkey(tree,idx);
    var h='<div class="blk st-'+blockStatus(b)+'">';
    h+='<div class="blk-top"><span class="blk-id">'+esc(lab)+'</span>'+(b.side?'<span class="side-badge '+b.side+'">QQQ '+b.side.toUpperCase()+'</span>':'')+'<span class="blk-main">'+b.qty+' × '+formatPrice(b.price)+'</span>'+
       '<span class="blk-end"><span class="blk-pnl '+tone+'" data-pnl data-t="'+tree+'" data-i="'+idx+'">'+formatSignedMoney(pnl)+'</span>'+
       (canUndoBlock(state,tree,idx)?'<button type="button" class="blk-undo" data-action="undo-block" data-t="'+tree+'" data-i="'+idx+'" title="Undo the last exit" aria-label="Undo the last exit">↩</button>':'')+
       '</span></div>';
    h+='<input class="tname" type="text" maxlength="80" data-bname data-t="'+tree+'" data-i="'+idx+'" placeholder="Trade name (e.g. Dec 1 670 Call)" value="'+esc(b.name||'')+'" aria-label="Trade name">';
    h+='<div class="stamp">In '+tstamp(b,'entry',tree,idx)+'</div>';
    var exs=exitsOf(b);
    if(exs.length){
      h+='<div class="exit-list">'+exs.map(function(x,i){
        return '<div class="xrow '+x.kind+'"><span class="xk">'+(x.kind==='sl'?'SL':'TP')+'</span>'+
          '<span class="xq">'+x.qty+' × '+formatPrice(x.price)+(x.est?' <em title="No price was saved for this exit">?</em>':'')+'</span>'+
          '<span class="xa">'+formatMoney(round2(x.qty*x.price*100))+'</span>'+tstamp(b,'x'+i,tree,idx)+'</div>';
      }).join('')+'</div>';
    }
    if(b.done){
      h+='<div class="done fin">✓ Finished <span class="tg-in">all contracts sold</span> '+tstamp(b,'done',tree,idx)+'</div>';
      return h+'</div>';
    }
    var d=ui.draft[key]||{};
    var half=halfRemainingQty(left);
    var qv=d.qty!=null&&/^\d+$/.test(String(d.qty))&&+d.qty>=1&&+d.qty<=left?d.qty:half;
    var p1=presetFor(b,'tp100'), p3=presetFor(b,'tp300'), p10=presetFor(b,'tp1000');
    function used(n){ return exs.some(function(x){ return x.preset===n; }); }
    h+='<div class="left-line"><b class="left-n" data-left>'+left+' left</b><span class="left-of">of '+b.qty+'</span></div>';
    h+='<div class="chips" role="group" aria-label="Quick fill">'+
       '<button type="button" class="chip'+(used('tp100')?' used':'')+'" data-action="preset" data-p="tp100" data-t="'+tree+'" data-i="'+idx+'">TP 100% <small>×'+p1.qty+' @ '+formatPrice(p1.price)+'</small></button>'+
       '<button type="button" class="chip'+(used('tp300')?' used':'')+'" data-action="preset" data-p="tp300" data-t="'+tree+'" data-i="'+idx+'">TP 300% <small>×'+p3.qty+' @ '+formatPrice(p3.price)+'</small></button>'+
       '<button type="button" class="chip'+(used('tp1000')?' used':'')+'" data-action="preset" data-p="tp1000" data-t="'+tree+'" data-i="'+idx+'">TP 1000% <small>×'+p10.qty+' @ '+formatPrice(p10.price)+'</small></button></div>';
    h+='<div class="qrow left-chips" role="group" aria-label="Remaining quantity">'+
       '<button type="button" data-action="left-half" data-t="'+tree+'" data-i="'+idx+'">50% (×'+half+')</button>'+
       '<button type="button" data-action="left-all" data-t="'+tree+'" data-i="'+idx+'">All (×'+left+')</button></div>';
    h+='<div class="kite-row exit-row">'+
       '<label class="kite-px">Qty <input type="text" inputmode="numeric" maxlength="4" data-exqty data-t="'+tree+'" data-i="'+idx+'" value="'+qv+'" aria-label="Contracts to exit"></label>'+
       '<label class="kite-px">Exit $ <input type="number" inputmode="decimal" step="0.01" min="0" placeholder="Price" data-expx data-t="'+tree+'" data-i="'+idx+'" value="'+(d.px==null?'':esc(d.px))+'" aria-label="Exit price"></label></div>';
    h+='<div class="acts exit-acts"><button class="ok" data-action="exit-tp" data-t="'+tree+'" data-i="'+idx+'">TP</button>'+
       '<button class="no" data-action="exit-sl" data-t="'+tree+'" data-i="'+idx+'">SL</button></div>';
    var kv=kiteValue(b);
    h+='<div class="kite-row"><label class="kite-px">Now $ <input type="number" inputmode="decimal" step="0.01" min="0" placeholder="optional" data-cur data-t="'+tree+'" data-i="'+idx+'" value="'+(b.curPrice==null?'':b.curPrice)+'" aria-label="Current price"></label>'+
       '<span class="kv" data-kv>'+(kv==null?'':formatMoney(kv))+'</span></div>';
    return h+'</div>';
  }

  function renderTrees(){
    var h='';
    TREES.forEach(function(tree){
      var arr=state.trees[tree];
      h+='<div class="tree" data-tree="'+tree+'"><div class="flow">';
      arr.forEach(function(b,i){
        if(i>0) h+='<div class="conn"><span>re-entry</span></div>';
        h+='<div class="stage">'+blockHtml(tree,i,b)+'</div>';
      });
      var next=canAdd(state,tree);
      var nextIdx=arr.length;
      var formKey=tree+':'+nextIdx;
      if(next){
        if(nextIdx>0) h+='<div class="conn"><span>opt-in</span></div>';
        h+='<div class="stage">';
        if(ui.form===formKey) h+=formHtml(tree,nextIdx);
        else h+='<button class="entry-btn'+(nextIdx>0?' extra':'')+'" data-action="open" data-t="'+tree+'" data-i="'+nextIdx+'">'+(nextIdx>0?'+ Re-entry '+esc(label(tree,nextIdx)):'Entry '+tree)+'</button>';
        h+='</div>';
      }else if(reentryBlocked(state,tree)){
        h+='<div class="stage"><div class="hint capnote">Re-entry limit reached ('+derive(state).trades+' of '+derive(state).allowed+' allowed). A TP on another entry unlocks one more (max '+MAX_TRADES+').</div></div>';
      }
      h+='</div></div>';
    });
    $('trees').innerHTML=h;
    var f=document.querySelector('.entry-form input[name="price"]');
    if(f&&ui.focus){ f.focus(); }
    ui.focus=false;
  }

  function render(){ renderSummary(); renderTrees(); }


  function loadBriefStrike(){
    if(typeof fetch!=='function') return;
    fetch('data/brief/latest.json',{cache:'no-store'}).then(function(res){
      return res&&res.ok?res.json():null;
    }).then(function(data){
      var k=spotStrikeFromBrief(data);
      if(k==null) return;
      ui.strike=k;
      if(ui.nameTouched) return;
      var f=document.querySelector('.entry-form');
      if(!f||!f.elements||!f.elements.tname) return;
      var side=f.getAttribute('data-side');
      var cur=String(f.elements.tname.value||'').trim();
      if(cur===''||/^QQQ\s+\d+(?:\.\d+)?\s+(call|put)$/i.test(cur)){
        f.elements.tname.value=defaultTradeName(k, side);
      }
    }).catch(function(){});
  }

  function bind(){
    if(!$('trees')) return;
    state=load(root.localStorage);
    render();
    loadBriefStrike();

    $('trees').addEventListener('click',function(e){
      var btn=e.target.closest('button[data-action]');
      if(!btn) return;
      var a=btn.getAttribute('data-action'), t=btn.getAttribute('data-t'), i=+btn.getAttribute('data-i');
      if(a==='open'){ ui.form=t+':'+i; ui.msg=''; ui.focus=true; ui.nameTouched=false; renderTrees(); return; }
      if(a==='cancel'){ ui.form=null; ui.msg=''; renderTrees(); return; }
      if(a==='side'){
        var fm=btn.closest('form'), sd=btn.getAttribute('data-s');
        fm.setAttribute('data-side',sd);
        fm.querySelectorAll('[data-action="side"]').forEach(function(x){ x.classList.toggle('on',x===btn); });
        var nm=fm.elements.tname;
        if(nm) nm.value=completeOptionName(nm.value,sd);
        return;
      }
      if(a==='undo-block'){
        if(undoBlock(state,t,i)){ delete ui.draft[dkey(t,i)]; persist(); render(); }
        return;
      }
      if(a==='quick'){
        var f=btn.closest('form'); f.elements.qty.value=btn.getAttribute('data-q'); return;
      }
      if(a==='qty-nudge'){
        var fq=btn.closest('form');
        fq.elements.qty.value=String(nudgeQty(fq.elements.qty.value, +btn.getAttribute('data-d'), lockedSize(state)));
        return;
      }
      if(a==='price-preset'){
        var fp=btn.closest('form'); fp.elements.price.value=btn.getAttribute('data-p'); return;
      }
      if(a==='price-nudge'){
        var fn=btn.closest('form');
        fn.elements.price.value=nudgePrice(fn.elements.price.value, +btn.getAttribute('data-d'));
        return;
      }
      if(a==='strike-nudge'){
        var fs=btn.closest('form');
        if(fs.elements.tname) fs.elements.tname.value=nudgeStrike(fs.elements.tname.value, +btn.getAttribute('data-d'), fs.getAttribute('data-side'));
        ui.nameTouched=true;
        return;
      }
      if(a==='left-half'||a==='left-all'){
        var card=getBlock(state,t,i), leftNow=card?leftQty(card):0;
        var stageL=btn.closest('.stage');
        var xqL=stageL&&stageL.querySelector('input[data-exqty]');
        var qset=a==='left-all'?leftNow:halfRemainingQty(leftNow);
        if(xqL) xqL.value=String(qset);
        var dk=dkey(t,i), prev=ui.draft[dk]||{};
        ui.draft[dk]={qty:String(qset),px:prev.px,preset:prev.preset,pq:prev.pq,ppx:prev.ppx};
        return;
      }
      var xr=btn.closest('.stage');
      var xp=xr&&xr.querySelector('input[data-expx]'), xq=xr&&xr.querySelector('input[data-exqty]');
      var key=dkey(t,i);
      if(a==='preset'){
        var blk=getBlock(state,t,i), pr=blk&&presetFor(blk,btn.getAttribute('data-p'));
        if(!pr||!pr.qty){ flash('Nothing left to sell'); return; }
        if(xq) xq.value=pr.qty;
        if(xp) xp.value=pr.price;
        ui.draft[key]={qty:String(pr.qty),px:String(pr.price),preset:pr.name,pq:pr.qty,ppx:pr.price};
        return;
      }
      if(a==='exit-sl'||a==='exit-tp'){
        var d=ui.draft[key]||{}, kind=a==='exit-sl'?'sl':'tp';
        var usePreset=kind==='tp'&&d.preset&&xq&&xp&&+xq.value===d.pq&&+xp.value===d.ppx?d.preset:null;
        var xres=addExit(state,t,i,kind,xp?xp.value:'',xq?xq.value:'',null,usePreset);
        if(!xres.ok){ flash(xres.error); return; }
        delete ui.draft[key];
        persist(); render();
        flash((xres.finished?'✓ Finished':(xres.left+' left'))+' · '+(kind==='sl'?'SL':'TP')+' '+xres.qty+(xres.capped?' (capped at what was left)':''));
        return;
      }
    });

    $('trees').addEventListener('submit',function(e){
      e.preventDefault();
      var form=e.target, tree=form.getAttribute('data-form');
      var r=addEntry(state,tree,form.elements.price.value,form.elements.qty.value,null,form.getAttribute('data-side'),form.elements.tname&&form.elements.tname.value);
      if(!r.ok){
        var el=form.querySelector('[data-err]'); el.textContent=r.error; return;
      }
      ui.form=null; ui.msg='';
      persist(); render();
      if(r.clamped) flash('Contracts capped at day block '+r.max);
    });

    function paintPnL(tree,idx){
      var b=getBlock(state,tree,idx); if(!b) return;
      var el=document.querySelector('[data-pnl][data-t="'+tree+'"][data-i="'+idx+'"]');
      if(!el) return;
      var n=blockLocked(b);
      el.textContent=formatSignedMoney(n);
      el.classList.toggle('neg', n<0);
      el.classList.toggle('pos', n>=0);
    }
    function onCur(e){
      var inp=e.target.closest('input[data-cur]');
      if(!inp) return;
      var t=inp.getAttribute('data-t'), i=+inp.getAttribute('data-i');
      if(!setCurrentPrice(state,t,i,inp.value)) return;
      var row=inp.closest('.kite-row');
      var kvEl=row&&row.querySelector('[data-kv]');
      var kv=kiteValue(getBlock(state,t,i));
      if(kvEl) kvEl.textContent=kv==null?'':formatMoney(kv);
      paintPnL(t,i); persist(); renderSummary();
    }
    function onName(e){
      var inp=e.target.closest('input[data-bname]');
      if(!inp) return;
      setBlockName(state,inp.getAttribute('data-t'),+inp.getAttribute('data-i'),inp.value);
      persist();
    }
    function onExitDraft(e){
      var inp=e.target.closest('input[data-expx],input[data-exqty]');
      if(!inp) return;
      var k=dkey(inp.getAttribute('data-t'),+inp.getAttribute('data-i'));
      var d=ui.draft[k]||(ui.draft[k]={});
      if(inp.matches('[data-expx]')) d.px=inp.value; else d.qty=inp.value;
    }
    $('trees').addEventListener('input',function(e){
      onCur(e); onName(e); onExitDraft(e);
      if(e.target && e.target.matches && e.target.matches('.entry-form input[name="tname"]')) ui.nameTouched=true;
    });
    $('trees').addEventListener('keydown',function(e){
      if(e.key==='Enter'&&e.target.matches('input[data-ts]')){ e.preventDefault(); e.target.blur(); }
    });
    $('trees').addEventListener('focusin',function(e){ if(e.target.matches('input[data-ts],input[data-exqty],input[name="price"]')) e.target.select(); });
    $('trees').addEventListener('change',function(e){
      var ts=e.target.closest('input[data-ts]');
      if(ts){
        var tt=ts.getAttribute('data-t'), ti=+ts.getAttribute('data-i'), tk=ts.getAttribute('data-k');
        setTime(state,tt,ti,tk,ts.value);
        var bb=getBlock(state,tt,ti), tv=bb&&getTimeValue(bb,tk);
        if(tv){ ts.value=formatET(tv); ts.style.width=(ts.value.length+1)+'ch'; }
        persist(); return;
      }
    });

    $('undoBtn').addEventListener('click',function(){ if(undo(state)){ ui.form=null; ui.draft={}; persist(); render(); } });
    $('resetBtn').addEventListener('click',function(){
      if(!root.confirm||root.confirm('Reset the day? This clears both entries.')){
        state=newState(); ui.form=null; ui.draft={}; persist(); render();
      }
    });
    $('printBtn').addEventListener('click',function(){ renderSummary(); root.print(); });
    root.addEventListener('beforeprint',renderSummary);
  }

  var flashTimer;
  function flash(text){
    var el=$('flash'); if(!el) return;
    el.textContent=text; el.hidden=false;
    clearTimeout(flashTimer);
    flashTimer=setTimeout(function(){ el.hidden=true; },3500);
  }

  if(typeof module!=='undefined'&&module.exports) module.exports=api;
  if(typeof document!=='undefined'){
    if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',bind);
    else bind();
  }
})(typeof window!=='undefined'?window:typeof globalThis!=='undefined'?globalThis:{});

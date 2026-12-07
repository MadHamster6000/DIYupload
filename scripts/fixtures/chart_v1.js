/* Apex Book chart: two entry bracket flows (Entry 1 / Entry 2) with TP 100% / TP 300% / Kite tracking. */
(function(root){
  var STORAGE_KEY='apex-chart-state';
  var TREES=['1','2'];
  var QUICK_QTY=[4,8,16,20];
  var MAX_QTY=9999;
  var HISTORY_MAX=30;

  function newState(){ return {v:1, seq:0, trees:{'1':[],'2':[]}, names:{'1':'','2':''}, history:[]}; }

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
  function defaultKite(qty){ return splitQty(qty).kite; }

  function targets(price){ return {tp100:price*2,tp300:price*4}; }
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

  function slQtyOf(b){
    if(!b||!b.sl) return 0;
    var n=b.slQty;
    if(n==null||n==='') return 0;
    n=Math.floor(Number(n));
    if(!isFinite(n)||n<0) return 0;
    return Math.min(b.qty,n);
  }
  function isRunnerExit(x){ return !!(x&&x.phase==='runner'); }
  function runnerExitQty(b){ return exitsOf(b).reduce(function(n,x){ return n+(isRunnerExit(x)?(x.qty||0):0); },0); }
  function kiteExitQty(b){ return exitsOf(b).reduce(function(n,x){ return n+(isRunnerExit(x)?0:(x.qty||0)); },0); }
  function remQty(b){
    if(!b) return 0;
    if(!b.sl) return b.qty;
    return Math.max(0,b.qty-slQtyOf(b)-runnerExitQty(b));
  }
  function workingQty(b){ return b&&b.sl?remQty(b): (b?b.qty:0); }

  /* Manual TP split override: b.split={tp100:int|null,tp300:int|null} = contracts actually sold.
     null/absent = use the 50/25/25 preset. Kite = whatever is left (so the three always add up). */
  function effSplit(b){
    var wq=workingQty(b), pre=splitQty(wq);
    var o=b&&b.split;
    if(!o||(o.tp100==null&&o.tp300==null)) return pre;
    var a=o.tp100==null?null:Math.max(0,Math.min(wq,Math.floor(o.tp100)));
    var c=o.tp300==null?null:Math.max(0,Math.min(wq,Math.floor(o.tp300)));
    var t100=a!=null?a:Math.min(pre.tp100,wq-(c==null?0:c));
    var t300=c!=null?Math.min(c,wq-t100):Math.min(pre.tp300,wq-t100);
    return {tp100:t100,tp300:t300,kite:wq-t100-t300};
  }
  function hasSplitOverride(b){ return !!(b&&b.split&&(b.split.tp100!=null||b.split.tp300!=null)); }

  /* Exits of the runner after TP 100%: [{kind:'sl'|'sell',qty,price,t}] */
  function exitsOf(b){ return b&&Array.isArray(b.exits)?b.exits:[]; }
  function exitQty(b){ return exitsOf(b).reduce(function(n,x){ return n+(x.qty||0); },0); }
  function exitProceeds(b){ return round2(exitsOf(b).reduce(function(n,x){ return n+(x.qty||0)*(x.price||0)*100; },0)); }

  function kiteLeft(b){
    if(b.status!=='tp100') return 0;
    var base=b.kiteRemaining==null?effSplit(b).kite:b.kiteRemaining;
    return Math.max(0,base-kiteExitQty(b));
  }

  function slPnl(b){
    var q=slQtyOf(b);
    if(!q) return 0;
    if(b.slPrice==null) return -cost(q,b.price);
    return round2(q*(b.slPrice-b.price)*100);
  }
  function remPnl(b){
    var r=workingQty(b);
    if(b.status==='dead'){
      var deadPnl=0;
      if(r){
        if(b.deadPrice==null) deadPnl=-cost(r,b.price);
        else deadPnl=round2(r*(b.deadPrice-b.price)*100);
      }
      return round2(deadPnl+exitProceeds(b));
    }
    if(b.status==='tp100'){
      var base;
      if(hasSplitOverride(b)){
        /* manual counts: actual proceeds at the TP targets minus the full cost */
        var sp=effSplit(b), tg=targets(b.price);
        base=round2(sp.tp100*tg.tp100*100+(b.tp300?sp.tp300*tg.tp300*100:0)-cost(r,b.price));
      }else base=b.tp300?cost(r,b.price):0;
      var kv=kiteValue(b);
      if(kv!=null) base=round2(base+kv);
      var ex=exitProceeds(b);
      if(ex) base=round2(base+ex);
      return base;
    }
    /* open or sl-open: remaining contracts still locked at cost, plus any runner-exit proceeds */
    return round2((r?-cost(r,b.price):0)+exitProceeds(b));
  }
  /* Signed P&L = slPnl + remPnl (pure TP has slPnl = 0). */
  function blockLocked(b){
    return round2(slPnl(b)+remPnl(b));
  }

  function derive(state){
    var blocks=allBlocks(state);
    var tp100Hits=0, activeKites=0, kiteQty=0, capital=0, kiteVal=0;
    blocks.forEach(function(x){
      var b=x.b;
      capital+=blockLocked(b);
      if(b.status==='tp100'){
        tp100Hits++;
        var left=kiteLeft(b);
        if(left>0){ activeKites++; kiteQty+=left; }
        var kv=kiteValue(x.b); if(kv!=null) kiteVal+=kv;
      }
    });
    return {
      lockedSize:lockedSize(state),
      trades:blocks.length,
      allowed:2+tp100Hits,
      tp100Hits:tp100Hits,
      kitesTriggered:tp100Hits,
      activeKites:activeKites,
      kiteQty:kiteQty,
      lockedCapital:round2(capital),
      kiteValue:round2(kiteVal),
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
    return true;
  }

  function canAdd(state,tree){
    if(TREES.indexOf(tree)<0) return false;
    var arr=state.trees[tree];
    if(!arr.length) return true;
    return arr[arr.length-1].status==='tp100';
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
      n:state.seq, qty:qty, price:price, side:side==='put'?'put':'call', status:'open',
      name:nm, sl:false, slPrice:null, slQty:null, deadPrice:null,
      tp300:false, kiteOk:false, kiteRemaining:null, curPrice:null, noTpPrice:null,
      split:null, exits:[], done:false, runnerQty:null,
      t:{entry:stamp(now)}
    });
    return {ok:true,qty:qty,clamped:clamped,max:max,
      info:{cost:cost(qty,price),targets:targets(price),split:splitQty(qty)}};
  }

  function getBlock(state,tree,idx){
    var arr=state.trees[tree];
    return arr&&arr[idx]?arr[idx]:null;
  }

  function decide(state,tree,idx,choice,now){
    var b=getBlock(state,tree,idx);
    if(!b) return false;
    if(choice==='notp'||choice==='sl'){
      if(b.status!=='open') return false;
      snapshot(state);
      b.status='sl'; b.sl=true;
      if(b.slPrice===undefined) b.slPrice=null;
      if(b.slQty===undefined) b.slQty=null;
      b.t.sl=stamp(now);
      return true;
    }
    if(choice==='tp100'){
      if(b.status!=='open'&&b.status!=='sl') return false;
      if(b.status==='sl'&&remQty(b)<=0) return false;
      snapshot(state);
      b.status='tp100';
      b.t.decision=stamp(now);
      return true;
    }
    if(choice==='dead'){
      if(b.status!=='sl'||remQty(b)<=0) return false;
      snapshot(state);
      b.status='dead';
      if(b.deadPrice===undefined) b.deadPrice=null;
      b.t.dead=stamp(now);
      return true;
    }
    return false;
  }

  function toggle(state,tree,idx,what,now){
    var b=getBlock(state,tree,idx);
    if(!b||b.status!=='tp100') return false;
    if(what!=='tp300'&&what!=='kiteOk') return false;
    snapshot(state);
    b[what]=!b[what];
    var key=what==='tp300'?'tp300':'kite';
    if(b[what]) b.t[key]=stamp(now); else delete b.t[key];
    return true;
  }

  function setKiteRemaining(state,tree,idx,raw){
    var b=getBlock(state,tree,idx);
    if(!b||b.status!=='tp100') return false;
    var n=parseRemaining(raw);
    if(n==null) return false;
    b.kiteRemaining=n+kiteExitQty(b);   /* typed value = contracts left now */
    return true;
  }

  /* Manual TP split: contracts actually sold at TP 100% / TP 300%. Blank = preset. */
  function setSplitOverride(state,tree,idx,raw100,raw300){
    var b=getBlock(state,tree,idx);
    if(!b||b.status!=='tp100') return {ok:false,error:'Not a TP 100% entry'};
    function one(raw){
      var t=String(raw==null?'':raw).trim();
      if(t==='') return {v:null};
      if(!/^\d{1,4}$/.test(t)) return {err:'Use whole numbers, 0 or more'};
      return {v:parseInt(t,10)};
    }
    var a=one(raw100), c=one(raw300);
    if(a.err||c.err) return {ok:false,error:a.err||c.err};
    var wq=workingQty(b);
    if(a.v!=null&&a.v>wq) return {ok:false,error:'Only '+wq+' contracts in this entry'};
    if(c.v!=null&&c.v>wq) return {ok:false,error:'Only '+wq+' contracts in this entry'};
    if((a.v||0)+(c.v||0)>wq) return {ok:false,error:'TP 100% + TP 300% can\u2019t be more than '+wq+' contracts'};
    var old=b.split, prev=b.kiteRemaining;
    b.split=(a.v==null&&c.v==null)?null:{tp100:a.v,tp300:c.v};
    var sp=effSplit(b);
    if(sp.tp100+sp.tp300>wq||(kiteExitQty(b)>0&&sp.kite<=kiteExitQty(b))){
      b.split=old;
      return {ok:false,error:'Runner already sold '+kiteExitQty(b)+' \u2013 leaves too few runner contracts for that split'};
    }
    b.kiteRemaining=null;   /* kite follows the new numbers */
    return {ok:true,split:sp,override:hasSplitOverride(b)};
  }

  /* Sell some/all of the remaining contracts. After TP 100% this is the kite
     (kinds sl/sell). After a partial first SL, this is the runner still in
     status sl (kinds sl/tp/sell). Selling the last contract marks the trade finished. */
  function addExit(state,tree,idx,kind,priceRaw,qtyRaw,now){
    var b=getBlock(state,tree,idx);
    var onKite=!!(b&&b.status==='tp100');
    var onRunner=!!(b&&b.status==='sl');
    if(!b||(!onKite&&!onRunner)) return {ok:false,error:b&&b.status==='sl'?'Nothing left to sell':'Mark TP 100% first'};
    if(kind!=='sl'&&kind!=='sell'&&kind!=='tp') return {ok:false,error:'Unknown exit'};
    var left=onKite?kiteLeft(b):remQty(b);
    if(b.done||left<=0) return {ok:false,error:'Nothing left to sell'};
    var pt=String(priceRaw==null?'':priceRaw).trim();
    var price=pt===''?NaN:Number(pt);
    var kindLabel=kind==='sl'?'SL':(kind==='tp'?'TP':'sell');
    if(!isFinite(price)||price<0) return {ok:false,error:'Enter the '+kindLabel+' price'};
    var qt=String(qtyRaw==null?'':qtyRaw).trim();
    var qty;
    if(qt==='') qty=left;
    else{
      qty=parseQty(qt);
      if(qty==null) return {ok:false,error:'Enter contracts (1\u20139999)'};
    }
    if(qty>left) return {ok:false,error:'Only '+left+' left'};
    snapshot(state);
    if(!Array.isArray(b.exits)) b.exits=[];
    var rec={kind:kind,qty:qty,price:price,t:stamp(now)};
    if(onRunner) rec.phase='runner';
    b.exits.push(rec);
    b.runnerQty=null;
    var rest=onKite?kiteLeft(b):remQty(b);
    if(rest<=0){ b.done=true; if(b.t) b.t.done=stamp(now); }
    return {ok:true,qty:qty,left:rest,finished:rest<=0,proceeds:round2(qty*price*100)};
  }

  /* Arm the leftover runner after a partial SL: typed qty (default = all left, capped at left). */
  function setRunnerQty(state,tree,idx,raw){
    var b=getBlock(state,tree,idx);
    if(!b||b.status!=='sl'||b.done) return {ok:false,error:'No runner left'};
    var left=remQty(b);
    if(left<=0) return {ok:false,error:'Nothing left'};
    var t=String(raw==null?'':raw).trim();
    var qty;
    if(t==='') qty=left;
    else{
      qty=parseQty(t);
      if(qty==null) return {ok:false,error:'Enter contracts (1\u20139999)'};
    }
    if(qty>left) qty=left;
    b.runnerQty=qty;
    return {ok:true,qty:qty,left:left};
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
    if(!b||b.status!=='tp100') return false;
    if(raw==null||String(raw).trim()===''){ b.curPrice=null; return true; }
    var n=parsePrice(raw);
    if(n==null) return false;
    b.curPrice=n;
    return true;
  }
  function setSlPrice(state,tree,idx,raw){
    var b=getBlock(state,tree,idx);
    if(!b||!b.sl) return false;
    if(raw==null||String(raw).trim()===''){ b.slPrice=null; return true; }
    var n=Number(String(raw).trim());
    if(!isFinite(n)||n<0) return false;
    b.slPrice=n;
    return true;
  }
  function setSlQty(state,tree,idx,raw){
    var b=getBlock(state,tree,idx);
    if(!b||!b.sl) return false;
    if(raw==null||String(raw).trim()===''){ b.slQty=null; return true; }
    if(!/^\d{1,4}$/.test(String(raw).trim()) && String(raw).trim()!=='0'){
      var n0=Number(String(raw).trim());
      if(!isFinite(n0)||n0<0) return false;
      b.slQty=Math.min(b.qty,Math.floor(n0));
      return true;
    }
    var n=parseInt(String(raw).trim(),10);
    if(!isFinite(n)||n<0) return false;
    b.slQty=Math.min(b.qty,n);
    return true;
  }
  function setDeadPrice(state,tree,idx,raw){
    var b=getBlock(state,tree,idx);
    if(!b||b.status!=='dead') return false;
    if(raw==null||String(raw).trim()===''){ b.deadPrice=null; return true; }
    var n=Number(String(raw).trim());
    if(!isFinite(n)||n<0) return false;
    b.deadPrice=n;
    return true;
  }
  function setBlockName(state,tree,idx,text){
    var b=getBlock(state,tree,idx);
    if(!b) return false;
    b.name=String(text==null?'':text);
    return true;
  }
  function canUndoBlock(state,tree,idx){
    var arr=state.trees[tree], b=arr&&arr[idx];
    if(!b) return false;
    if(b.status==='tp100' && exitsOf(b).length) return true;
    if(b.status==='tp100' && !b.tp300 && idx<arr.length-1) return false;
    return true;
  }
  function undoBlock(state,tree,idx){
    var arr=state.trees[tree], b=arr&&arr[idx];
    if(!b) return false;
    if(b.status==='dead'){
      snapshot(state);
      b.status='sl';
      b.deadPrice=null;
      if(b.t) delete b.t.dead;
      return true;
    }
    if(b.status==='tp100' && kiteExitQty(b)>0){
      snapshot(state);
      for(var i=b.exits.length-1;i>=0;i--){
        if(!isRunnerExit(b.exits[i])){ b.exits.splice(i,1); break; }
      }
      b.done=false;
      if(b.t) delete b.t.done;
      return true;
    }
    if(b.status==='tp100' && b.tp300){
      snapshot(state);
      b.tp300=false;
      if(b.t) delete b.t.tp300;
      return true;
    }
    if(b.status==='tp100'){
      if(idx<arr.length-1) return false;
      snapshot(state);
      b.status=b.sl?'sl':'open';
      b.tp300=false; b.kiteOk=false; b.kiteRemaining=null; b.curPrice=null; b.split=null; b.exits=exitsOf(b).filter(isRunnerExit); b.done=false; b.runnerQty=null;
      if(b.t){ delete b.t.decision; delete b.t.tp300; delete b.t.kite; delete b.t.done; }
      return true;
    }
    if(b.status==='sl'||b.status==='notp'){
      if(runnerExitQty(b)>0){
        snapshot(state);
        for(var j=b.exits.length-1;j>=0;j--){
          if(isRunnerExit(b.exits[j])){ b.exits.splice(j,1); break; }
        }
        b.done=false; b.runnerQty=null;
        if(b.t) delete b.t.done;
        return true;
      }
      snapshot(state);
      b.status='open';
      b.sl=false; b.slPrice=null; b.slQty=null; b.noTpPrice=null; b.deadPrice=null; b.runnerQty=null;
      if(b.t){ delete b.t.sl; delete b.t.decision; delete b.t.dead; }
      return true;
    }
    if(b.status==='open'){
      snapshot(state);
      arr.splice(idx,1);
      return true;
    }
    return false;
  }
  function kiteValue(b){
    if(!b||b.status!=='tp100'||b.curPrice==null) return null;
    var left=kiteLeft(b);
    if(!(left>0)) return null;
    return round2(left*b.curPrice*100);
  }
  function setTime(state,tree,idx,key,text){
    var b=getBlock(state,tree,idx);
    if(!b||!b.t||!b.t[key]) return false;
    var iso=parseTimeText(text,b.t[key]);
    if(!iso) return false;
    b.t[key]=iso;
    return true;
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
        (s.trees[t]||[]).forEach(function(b){
          if(!b) return;
          if(b.name==null) b.name='';
          if(b.status==='notp'){
            b.status='sl'; b.sl=true;
            if(b.slQty==null) b.slQty=b.qty;
            if(b.slPrice==null && b.noTpPrice!=null) b.slPrice=b.noTpPrice;
            if(b.t && b.t.decision && !b.t.sl) b.t.sl=b.t.decision;
          }
          if(b.sl==null) b.sl=!!(b.slQty||b.slPrice||b.status==='sl'||b.status==='dead');
          if(b.slPrice===undefined) b.slPrice=null;
          if(b.slQty===undefined) b.slQty=null;
          if(b.deadPrice===undefined) b.deadPrice=null;
          if(!Array.isArray(b.exits)) b.exits=[];
          if(b.done==null) b.done=false;
          if(b.runnerQty===undefined) b.runnerQty=null;
          if(!b.split||typeof b.split!=='object'||(b.split.tp100==null&&b.split.tp300==null)) b.split=null;
        });
      });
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
    STORAGE_KEY:STORAGE_KEY,TREES:TREES,QUICK_QTY:QUICK_QTY,
    newState:newState,splitQty:splitQty,targets:targets,cost:cost,label:label,
    formatET:formatET,formatDateET:formatDateET,lockedSize:lockedSize,kiteLeft:kiteLeft,blockLocked:blockLocked,slQtyOf:slQtyOf,remQty:remQty,workingQty:workingQty,slPnl:slPnl,remPnl:remPnl,defaultKite:defaultKite,effSplit:effSplit,hasSplitOverride:hasSplitOverride,exitsOf:exitsOf,exitQty:exitQty,exitProceeds:exitProceeds,setSplitOverride:setSplitOverride,addExit:addExit,setRunnerQty:setRunnerQty,completeOptionName:completeOptionName,runnerExitQty:runnerExitQty,kiteExitQty:kiteExitQty,isRunnerExit:isRunnerExit,
    derive:derive,canAdd:canAdd,maxQtyAllowed:maxQtyAllowed,addEntry:addEntry,decide:decide,toggle:toggle,
    setKiteRemaining:setKiteRemaining,setCurrentPrice:setCurrentPrice,setSlPrice:setSlPrice,setSlQty:setSlQty,setDeadPrice:setDeadPrice,kiteValue:kiteValue,setTime:setTime,parseTimeText:parseTimeText,setName:setName,setBlockName:setBlockName,undo:undo,undoBlock:undoBlock,canUndoBlock:canUndoBlock,load:load,save:save,
    parsePrice:parsePrice,parseQty:parseQty,parseRemaining:parseRemaining,
    formatMoney:formatMoney,formatSignedMoney:formatSignedMoney,capitalTone:capitalTone,formatPrice:formatPrice
  };

  /* ---------- UI ---------- */
  var state, ui={form:null,msg:''};

  function $(id){ return document.getElementById(id); }
  function persist(){ save(root.localStorage,state); }

  function tstamp(b,key,tree,idx){
    var v=b.t&&b.t[key];
    if(!v) return '';
    var txt=formatET(v);
    return '<input class="ts" type="text" data-ts data-t="'+tree+'" data-i="'+idx+'" data-k="'+key+'" value="'+esc(txt)+'" style="width:'+(txt.length+1)+'ch" aria-label="Edit time" title="Tap to edit time">';
  }

  function renderSummary(){
    var d=derive(state);
    $('sumKites').textContent=d.activeKites;
    $('sumKitesSub').textContent=d.kiteQty+(d.kiteQty===1?' contract':' contracts');
    var cap=$('sumCapital');
    cap.textContent=formatSignedMoney(d.lockedCapital);
    cap.classList.toggle('neg', d.trades>0 && d.lockedCapital<0);
    cap.classList.toggle('pos', d.trades>0 && d.lockedCapital>=0);
    $('sumBlock').textContent=d.lockedSize==null?'Not set':d.lockedSize;
    $('sumTrades').textContent=d.trades+' / '+d.allowed;
    $('sumTradesSub').textContent='200% cap';
    $('undoBtn').disabled=!state.history.length;
    renderPrintHead(d);
  }

  function renderPrintHead(d){
    var el=$('printHead');
    if(!el) return;
    el.querySelector('[data-print-date]').textContent=formatDateET(new Date())+' · printed '+formatET(new Date());
    el.querySelector('[data-print-sum]').textContent=
      'Active Kites '+d.activeKites+' ('+d.kiteQty+' contracts) · Locked Capital '+formatSignedMoney(d.lockedCapital)+
      ' · Locked Block '+(d.lockedSize==null?'Not set':d.lockedSize);
  }

  function formHtml(tree,idx){
    var locked=lockedSize(state), max=maxQtyAllowed(state);
    var lab=label(tree,idx);
    var qtyVal=locked!=null?locked:'';
    var quick=QUICK_QTY.map(function(q){
      var off=locked!=null&&q>locked;
      return '<button type="button" data-action="quick" data-q="'+q+'"'+(off?' disabled':'')+'>'+q+'</button>';
    }).join('');
    return '<form class="entry-form" data-form="'+tree+'" data-side="call" autocomplete="off">'+
      '<div class="ef-title">Entry '+esc(lab)+'</div>'+
      '<input class="tname" name="tname" type="text" maxlength="80" placeholder="Trade name (e.g. Dec 1 670 Call)" aria-label="Trade name">'+
      '<div class="side-row" role="group" aria-label="QQQ side"><button type="button" class="on call" data-action="side" data-s="call">QQQ Call</button><button type="button" class="put" data-action="side" data-s="put">QQQ Put</button></div>'+
      '<label>Entry price<input name="price" type="text" inputmode="decimal" placeholder="0.20" aria-label="Entry price"></label>'+
      '<div class="hint">$0.01–$0.50 · no add below average</div>'+
      '<label>Contracts<input name="qty" type="text" inputmode="numeric" maxlength="4" value="'+qtyVal+'" placeholder="e.g. 8" aria-label="Contracts"></label>'+
      '<div class="qrow">'+quick+'</div>'+
      (locked!=null?'<div class="hint">Max '+max+' (day block)</div>':'')+
      '<div class="err" data-err>'+esc(ui.msg||'')+'</div>'+
      '<div class="ef-btns"><button type="submit" class="primary">Add</button><button type="button" data-action="cancel">Cancel</button></div>'+
      '</form>';
  }

  function blockHtml(tree,idx,b){
    var lab=label(tree,idx), sp=splitQty(b.qty), tg=targets(b.price);
    var pnl=blockLocked(b), tone=pnl<0?'neg':'pos';
    var h='<div class="blk st-'+b.status+'">';
    h+='<div class="blk-top"><span class="blk-id">'+esc(lab)+'</span>'+(b.side?'<span class="side-badge '+b.side+'">QQQ '+b.side.toUpperCase()+'</span>':'')+'<span class="blk-main">'+b.qty+' × '+formatPrice(b.price)+'</span>'+
       '<span class="blk-end"><span class="blk-pnl '+tone+'" data-pnl data-t="'+tree+'" data-i="'+idx+'">'+formatSignedMoney(pnl)+'</span>'+
       (canUndoBlock(state,tree,idx)?'<button type="button" class="blk-undo" data-action="undo-block" data-t="'+tree+'" data-i="'+idx+'" title="Undo this block" aria-label="Undo this block">↩</button>':'')+
       '</span></div>';
    h+='<input class="tname" type="text" maxlength="80" data-bname data-t="'+tree+'" data-i="'+idx+'" placeholder="Trade name (e.g. Dec 1 670 Call)" value="'+esc(b.name||'')+'" aria-label="Trade name">';
    h+='<div class="stamp">In '+tstamp(b,'entry',tree,idx)+'</div>';
    var wq=workingQty(b); sp=splitQty(wq);
    if(b.sl){
      h+='<div class="term">SL</div><div class="stamp">'+tstamp(b,'sl',tree,idx)+'</div>';
      h+='<div class="kite-row sl-row">'+
        '<label class="kite-px">SL $ <input type="number" inputmode="decimal" step="0.01" min="0" placeholder="SL $" data-slpx data-t="'+tree+'" data-i="'+idx+'" value="'+(b.slPrice==null?'':b.slPrice)+'" aria-label="Stop-loss price"></label>'+
        '<label class="kite-px">SL qty <input type="text" inputmode="numeric" maxlength="4" data-slqty data-t="'+tree+'" data-i="'+idx+'" value="'+(b.slQty==null?'':b.slQty)+'" aria-label="Stop-loss contracts"></label>'+
        (b.status==='sl'&&remQty(b)>0&&!b.done
          ?'<label class="rem rem-tap">Now: <input type="text" inputmode="numeric" maxlength="4" data-remqty data-rem data-t="'+tree+'" data-i="'+idx+'" value="'+remQty(b)+'" aria-label="Contracts left"> left</label>'
          :'<span class="rem" data-rem data-t="'+tree+'" data-i="'+idx+'">Now: '+remQty(b)+' left</span>')+
        '</div>';
    }
    if(b.status==='open'){
      h+='<div class="tg">TP 100% '+formatPrice(tg.tp100)+' ×'+sp.tp100+' · TP 300% '+formatPrice(tg.tp300)+' ×'+sp.tp300+' · Kite ×'+sp.kite+'</div>';
      h+='<div class="acts"><button class="ok" data-action="tp100" data-t="'+tree+'" data-i="'+idx+'">TP 100% · OK</button>'+
         '<button class="no" data-action="notp" data-t="'+tree+'" data-i="'+idx+'">No TP / SL</button></div>';
    }else if(b.status==='sl'){
      var rEx=exitsOf(b).filter(isRunnerExit);
      if(rEx.length){
        h+='<div class="exit-list">'+rEx.map(function(x){
          var lab=x.kind==='sl'?'SL':(x.kind==='tp'?'TP':'Sold');
          return '<div class="stamp">'+lab+' '+x.qty+' × '+formatPrice(x.price)+' = '+formatMoney(round2(x.qty*x.price*100))+' '+formatET(x.t)+'</div>';
        }).join('')+'</div>';
      }
      if(b.done){
        h+='<div class="done fin">✓ Finished <span class="tg-in">all contracts sold</span> '+tstamp(b,'done',tree,idx)+'</div>';
      }else if(remQty(b)>0){
        h+='<div class="tg">TP 100% '+formatPrice(tg.tp100)+' ×'+sp.tp100+' · TP 300% '+formatPrice(tg.tp300)+' ×'+sp.tp300+' · Kite ×'+sp.kite+'</div>';
        h+='<div class="acts"><button class="ok" data-action="tp100" data-t="'+tree+'" data-i="'+idx+'">TP 100% · OK</button>'+
           '<button class="dead" data-action="dead" data-t="'+tree+'" data-i="'+idx+'">Dead</button></div>';
        if(b.runnerQty!=null&&b.runnerQty>0){
          var rq=Math.min(b.runnerQty,remQty(b));
          h+='<div class="kite-row exit-row">'+
            '<label class="kite-px">Exit $ <input type="number" inputmode="decimal" step="0.01" min="0" placeholder="Price" data-expx data-t="'+tree+'" data-i="'+idx+'" aria-label="Exit price"></label>'+
            '<label class="kite-px">Qty <input type="text" inputmode="numeric" maxlength="4" data-exqty data-t="'+tree+'" data-i="'+idx+'" value="'+rq+'" aria-label="Contracts to exit"></label></div>';
          h+='<div class="acts exit-acts"><button class="ok" data-action="exit-tp" data-t="'+tree+'" data-i="'+idx+'">TP</button>'+
             '<button class="no" data-action="exit-sl" data-t="'+tree+'" data-i="'+idx+'">SL</button></div>';
        }
      }else{
        h+='<div class="term">Full SL</div>';
      }
    }else if(b.status==='dead'){
      h+='<div class="term">Dead</div><div class="stamp">'+tstamp(b,'dead',tree,idx)+'</div>';
      h+='<div class="kite-row notp-row"><label class="kite-px">Close $ <input type="number" inputmode="decimal" step="0.01" min="0" placeholder="Close $" data-dead data-t="'+tree+'" data-i="'+idx+'" value="'+(b.deadPrice==null?'':b.deadPrice)+'" aria-label="Close price"></label></div>';
    }else{
      sp=effSplit(b);
      h+='<div class="done">✓ TP 100% <span class="tg-in">'+formatPrice(tg.tp100)+' ×'+sp.tp100+(hasSplitOverride(b)?' (manual)':'')+'</span> '+tstamp(b,'decision',tree,idx)+'</div>';
      var pre=splitQty(workingQty(b)), so=b.split||{};
      h+='<div class="kite-row split-row">'+
        '<label class="kite-px">Sold TP 100% <input type="text" inputmode="numeric" maxlength="4" data-split100 data-t="'+tree+'" data-i="'+idx+'" value="'+(so.tp100==null?'':so.tp100)+'" placeholder="'+pre.tp100+'" aria-label="Contracts sold at TP 100%"></label>'+
        '<label class="kite-px">Sold TP 300% <input type="text" inputmode="numeric" maxlength="4" data-split300 data-t="'+tree+'" data-i="'+idx+'" value="'+(so.tp300==null?'':so.tp300)+'" placeholder="'+pre.tp300+'" aria-label="Contracts sold at TP 300%"></label>'+
        '<span class="rem split-note">'+(hasSplitOverride(b)?'Manual · kite '+sp.kite:'Preset 50/25/25')+'</span></div>';
      h+='<div class="acts">'+
        '<button class="'+(b.tp300?'on':'ok')+'" data-action="tp300" data-t="'+tree+'" data-i="'+idx+'">'+(b.tp300?'✓ ':'')+'TP 300% · OK <small>'+formatPrice(tg.tp300)+' ×'+sp.tp300+'</small></button>'+
        '<button class="'+(b.kiteOk?'on':'ok')+'" data-action="kiteOk" data-t="'+tree+'" data-i="'+idx+'">'+(b.kiteOk?'✓ ':'')+'Kite · OK</button></div>';
      h+='<div class="stamp">'+(b.tp300?'TP 300% '+tstamp(b,'tp300',tree,idx)+' ':'')+(b.kiteOk?'Kite '+tstamp(b,'kite',tree,idx):'')+'</div>';
      var kv=kiteValue(b);
      h+='<div class="kite-row"><label class="kite-left">Kite left <input type="text" inputmode="numeric" data-kite data-t="'+tree+'" data-i="'+idx+'" value="'+kiteLeft(b)+'" aria-label="Kite contracts left"></label>'+
        '<label class="kite-px">Now <input type="number" inputmode="decimal" step="0.01" min="0" placeholder="Now $" data-cur data-t="'+tree+'" data-i="'+idx+'" value="'+(b.curPrice==null?'':b.curPrice)+'" aria-label="Current price"></label>'+
        '<span class="kv" data-kv>'+(kv==null?'':formatMoney(kv))+'</span></div>';
      var exs=exitsOf(b);
      if(exs.length){
        h+='<div class="exit-list">'+exs.map(function(x){
          return '<div class="stamp">'+(x.kind==='sl'?'SL':(x.kind==='tp'?'TP':'Sold'))+' '+x.qty+' × '+formatPrice(x.price)+' = '+formatMoney(round2(x.qty*x.price*100))+' '+formatET(x.t)+'</div>';
        }).join('')+'</div>';
      }
      if(b.done){
        h+='<div class="done fin">✓ Finished <span class="tg-in">all contracts sold</span> '+tstamp(b,'done',tree,idx)+'</div>';
      }else if(kiteLeft(b)>0){
        h+='<div class="kite-row exit-row">'+
          '<label class="kite-px">Exit $ <input type="number" inputmode="decimal" step="0.01" min="0" placeholder="Price" data-expx data-t="'+tree+'" data-i="'+idx+'" aria-label="Exit price"></label>'+
          '<label class="kite-px">Qty <input type="text" inputmode="numeric" maxlength="4" data-exqty data-t="'+tree+'" data-i="'+idx+'" value="'+kiteLeft(b)+'" aria-label="Contracts to exit"></label></div>';
        h+='<div class="acts exit-acts"><button class="no" data-action="exit-sl" data-t="'+tree+'" data-i="'+idx+'">SL</button>'+
           '<button class="ok" data-action="exit-sell" data-t="'+tree+'" data-i="'+idx+'">Sell remaining</button></div>';
      }
    }
    return h+'</div>';
  }

  function renderTrees(){
    var h='';
    TREES.forEach(function(tree){
      var arr=state.trees[tree];
      h+='<div class="tree" data-tree="'+tree+'"><div class="flow">';
      arr.forEach(function(b,i){
        if(i>0) h+='<div class="conn"><span>if TP</span></div>';
        h+='<div class="stage">'+blockHtml(tree,i,b)+'</div>';
      });
      var next=canAdd(state,tree);
      var nextIdx=arr.length;
      var formKey=tree+':'+nextIdx;
      if(next){
        if(nextIdx>0) h+='<div class="conn"><span>if TP</span></div>';
        h+='<div class="stage">';
        if(ui.form===formKey) h+=formHtml(tree,nextIdx);
        else h+='<button class="entry-btn'+(nextIdx>0?' extra':'')+'" data-action="open" data-t="'+tree+'" data-i="'+nextIdx+'">'+(nextIdx>0?'+ Extra '+esc(label(tree,nextIdx)):'Entry '+tree)+'</button>';
        h+='</div>';
      }
      h+='</div></div>';
    });
    $('trees').innerHTML=h;
    var f=document.querySelector('.entry-form input[name="price"]');
    if(f&&ui.focus){ f.focus(); }
    ui.focus=false;
  }

  function render(){ renderSummary(); renderTrees(); }

  function bind(){
    if(!$('trees')) return;
    state=load(root.localStorage);
    render();

    $('trees').addEventListener('click',function(e){
      var btn=e.target.closest('button[data-action]');
      if(!btn) return;
      var a=btn.getAttribute('data-action'), t=btn.getAttribute('data-t'), i=+btn.getAttribute('data-i');
      if(a==='open'){ ui.form=t+':'+i; ui.msg=''; ui.focus=true; renderTrees(); return; }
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
        if(undoBlock(state,t,i)){ persist(); render(); }
        return;
      }
      if(a==='quick'){
        var f=btn.closest('form'); f.elements.qty.value=btn.getAttribute('data-q'); return;
      }
      if(a==='exit-sl'||a==='exit-sell'||a==='exit-tp'){
        var xr=btn.closest('.stage');
        var xp=xr&&xr.querySelector('input[data-expx]'), xq=xr&&xr.querySelector('input[data-exqty]');
        var xkind=a==='exit-sl'?'sl':(a==='exit-tp'?'tp':'sell');
        var xres=addExit(state,t,i,xkind,xp?xp.value:'',xq?xq.value:'');
        if(!xres.ok){ flash(xres.error); return; }
        persist(); render();
        flash(xres.finished?'Trade finished':(xres.left+' left'));
        return;
      }
      if(a==='tp100') decide(state,t,i,'tp100');
      else if(a==='notp'||a==='sl') decide(state,t,i,'notp');
      else if(a==='dead') decide(state,t,i,'dead');
      else if(a==='tp300') toggle(state,t,i,'tp300');
      else if(a==='kiteOk') toggle(state,t,i,'kiteOk');
      else return;
      persist(); render();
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

    function onKite(e){
      var inp=e.target.closest('input[data-kite]');
      if(!inp) return;
      var t=inp.getAttribute('data-t'), i=+inp.getAttribute('data-i');
      var ok=setKiteRemaining(state,t,i,inp.value);
      if(!ok) return;
      paintPnL(t,i); persist(); renderSummary();
    }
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
    function onSlPx(e){
      var inp=e.target.closest('input[data-slpx]');
      if(!inp) return;
      var t=inp.getAttribute('data-t'), i=+inp.getAttribute('data-i');
      if(!setSlPrice(state,t,i,inp.value)) return;
      paintPnL(t,i); persist(); renderSummary();
    }
    function onSlQty(e){
      var inp=e.target.closest('input[data-slqty]');
      if(!inp) return;
      var t=inp.getAttribute('data-t'), i=+inp.getAttribute('data-i');
      if(!setSlQty(state,t,i,inp.value)) return;
      var b=getBlock(state,t,i);
      var remEl=document.querySelector('[data-rem][data-t="'+t+'"][data-i="'+i+'"]');
      if(remEl&&b){
        if(remEl.tagName==='INPUT') remEl.value=remQty(b);
        else remEl.textContent='Now: '+remQty(b)+' left';
      }
      paintPnL(t,i); persist(); renderSummary();
    }
    function onDeadPx(e){
      var inp=e.target.closest('input[data-dead]');
      if(!inp) return;
      var t=inp.getAttribute('data-t'), i=+inp.getAttribute('data-i');
      if(!setDeadPrice(state,t,i,inp.value)) return;
      paintPnL(t,i); persist(); renderSummary();
    }
    function onName(e){
      var inp=e.target.closest('input[data-bname]');
      if(!inp) return;
      setBlockName(state,inp.getAttribute('data-t'),+inp.getAttribute('data-i'),inp.value);
      persist();
    }
    $('trees').addEventListener('input',function(e){ onKite(e); onCur(e); onSlPx(e); onSlQty(e); onDeadPx(e); onName(e); });
    function commitRunnerQty(inp){
      if(!inp) return;
      var t=inp.getAttribute('data-t'), i=+inp.getAttribute('data-i');
      var res=setRunnerQty(state,t,i,inp.value);
      if(!res.ok){ flash(res.error); return; }
      persist(); render();
    }
    $('trees').addEventListener('keydown',function(e){
      if(e.key==='Enter'&&e.target.matches('input[data-ts]')){ e.preventDefault(); e.target.blur(); }
      if(e.key==='Enter'&&e.target.matches('input[data-remqty]')){ e.preventDefault(); commitRunnerQty(e.target); }
    });
    $('trees').addEventListener('focusin',function(e){
      if(e.target.matches('input[data-ts],input[data-remqty]')) e.target.select();
    });
    $('trees').addEventListener('change',function(e){
      var remq=e.target.closest('input[data-remqty]');
      if(remq){ commitRunnerQty(remq); return; }
      var slq=e.target.closest('input[data-slqty]');
      if(slq){
        var t=slq.getAttribute('data-t'), i=+slq.getAttribute('data-i');
        var b=getBlock(state,t,i);
        if(b){ slq.value=b.slQty==null?'':b.slQty; persist(); render(); }
        return;
      }
      var sp1=e.target.closest('input[data-split100],input[data-split300]');
      if(sp1){
        var st1=sp1.getAttribute('data-t'), si=+sp1.getAttribute('data-i');
        var row=sp1.closest('.split-row');
        var r1=setSplitOverride(state,st1,si,row.querySelector('[data-split100]').value,row.querySelector('[data-split300]').value);
        if(!r1.ok) flash(r1.error);
        persist(); render();
        return;
      }
      var ts=e.target.closest('input[data-ts]');
      if(ts){
        var tt=ts.getAttribute('data-t'), ti=+ts.getAttribute('data-i'), tk=ts.getAttribute('data-k');
        setTime(state,tt,ti,tk,ts.value);
        var bb=getBlock(state,tt,ti);
        if(bb&&bb.t[tk]){ ts.value=formatET(bb.t[tk]); ts.style.width=(ts.value.length+1)+'ch'; }
        persist(); return;
      }
      onKite(e);
      var inp=e.target.closest('input[data-kite]');
      if(inp){
        var b=getBlock(state,inp.getAttribute('data-t'),+inp.getAttribute('data-i'));
        if(b) inp.value=kiteLeft(b);
      }
    });

    $('undoBtn').addEventListener('click',function(){ if(undo(state)){ ui.form=null; persist(); render(); } });
    $('resetBtn').addEventListener('click',function(){
      if(!root.confirm||root.confirm('Reset the day? This clears both entries.')){
        state=newState(); ui.form=null; persist(); render();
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

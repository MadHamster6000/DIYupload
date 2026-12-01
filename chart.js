/* Apex Book chart: two entry bracket flows (Entry 1 / Entry 2) with TP 100% / TP 300% / Kite tracking. */
(function(root){
  var STORAGE_KEY='apex-chart-state';
  var TREES=['1','2'];
  var QUICK_QTY=[4,8,16,20];
  var MAX_QTY=9999;
  var HISTORY_MAX=30;

  function newState(){ return {v:1, seq:0, trees:{'1':[],'2':[]}, history:[]}; }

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

  /* 25% at +100%, 25% at +300%, remainder (about 50%) to kite. */
  function splitQty(qty){
    var q=Math.max(0,Math.floor(qty));
    var quarter=Math.max(1,Math.round(q*0.25));
    var tp100=Math.min(q,quarter);
    var tp300=Math.min(q-tp100,quarter);
    return {tp100:tp100,tp300:tp300,kite:q-tp100-tp300};
  }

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

  function kiteLeft(b){
    if(b.status!=='tp100') return 0;
    return b.kiteRemaining==null?splitQty(b.qty).kite:b.kiteRemaining;
  }

  /* Capital still riding: open entries at full cost, TP100 blocks at kite left (+ unsold TP300 leg), No TP = 0. */
  function blockLocked(b){
    if(b.status==='open') return cost(b.qty,b.price);
    if(b.status==='tp100'){
      var sp=splitQty(b.qty);
      var riding=kiteLeft(b)+(b.tp300?0:sp.tp300);
      return round2(riding*b.price*100);
    }
    return 0;
  }

  function derive(state){
    var blocks=allBlocks(state);
    var tp100Hits=0, activeKites=0, kiteQty=0, capital=0;
    blocks.forEach(function(x){
      var b=x.b;
      capital+=blockLocked(b);
      if(b.status==='tp100'){
        tp100Hits++;
        var left=kiteLeft(b);
        if(left>0){ activeKites++; kiteQty+=left; }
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

  function addEntry(state,tree,priceRaw,qtyRaw,now){
    if(!canAdd(state,tree)) return {ok:false,error:'Branch not open'};
    var price=parsePrice(priceRaw);
    if(price==null) return {ok:false,error:'Enter entry price'};
    var qty=qtyRaw==null||String(qtyRaw).trim()===''?lockedSize(state):parseQty(qtyRaw);
    if(qty==null) return {ok:false,error:'Enter contracts (1–9999)'};
    var max=maxQtyAllowed(state), clamped=false;
    if(qty>max){ qty=max; clamped=true; }
    snapshot(state);
    state.seq+=1;
    state.trees[tree].push({
      n:state.seq, qty:qty, price:price, status:'open',
      tp300:false, kiteOk:false, kiteRemaining:null,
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
    if(!b||b.status!=='open') return false;
    if(choice!=='tp100'&&choice!=='notp') return false;
    snapshot(state);
    b.status=choice;
    b.t.decision=stamp(now);
    return true;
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
    b.kiteRemaining=n;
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
      return s;
    }catch(e){ return newState(); }
  }
  function save(storage,state){
    try{ storage.setItem(STORAGE_KEY,JSON.stringify(state)); }catch(e){}
  }

  function formatMoney(n){
    if(n==null||!isFinite(n)) return '—';
    return '$'+Number(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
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
    formatET:formatET,formatDateET:formatDateET,lockedSize:lockedSize,kiteLeft:kiteLeft,blockLocked:blockLocked,
    derive:derive,canAdd:canAdd,maxQtyAllowed:maxQtyAllowed,addEntry:addEntry,decide:decide,toggle:toggle,
    setKiteRemaining:setKiteRemaining,undo:undo,load:load,save:save,
    parsePrice:parsePrice,parseQty:parseQty,parseRemaining:parseRemaining,
    formatMoney:formatMoney,formatPrice:formatPrice
  };

  /* ---------- UI ---------- */
  var state, ui={form:null,msg:''};

  function $(id){ return document.getElementById(id); }
  function persist(){ save(root.localStorage,state); }

  function tstamp(b,key){
    var v=b.t&&b.t[key];
    return v?'<time class="ts" datetime="'+esc(v)+'">'+esc(formatET(v))+'</time>':'';
  }

  function renderSummary(){
    var d=derive(state);
    $('sumKites').textContent=d.activeKites;
    $('sumKitesSub').textContent=d.kiteQty+(d.kiteQty===1?' contract':' contracts');
    $('sumCapital').textContent=formatMoney(d.lockedCapital);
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
      'Active Kites '+d.activeKites+' ('+d.kiteQty+' contracts) · Locked Capital '+formatMoney(d.lockedCapital)+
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
    return '<form class="entry-form" data-form="'+tree+'" autocomplete="off">'+
      '<div class="ef-title">Entry '+esc(lab)+'</div>'+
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
    var h='<div class="blk st-'+b.status+'">';
    h+='<div class="blk-top"><span class="blk-id">'+esc(lab)+'</span><span class="blk-main">'+b.qty+' × '+formatPrice(b.price)+'</span>'+
       '<span class="blk-cost">'+formatMoney(cost(b.qty,b.price))+'</span></div>';
    h+='<div class="stamp">In '+tstamp(b,'entry')+'</div>';
    if(b.status==='open'){
      h+='<div class="tg">TP 100% '+formatPrice(tg.tp100)+' ×'+sp.tp100+' · TP 300% '+formatPrice(tg.tp300)+' ×'+sp.tp300+' · Kite ×'+sp.kite+'</div>';
      h+='<div class="acts"><button class="ok" data-action="tp100" data-t="'+tree+'" data-i="'+idx+'">TP 100% · OK</button>'+
         '<button class="no" data-action="notp" data-t="'+tree+'" data-i="'+idx+'">No TP</button></div>';
    }else if(b.status==='notp'){
      h+='<div class="term">No TP</div><div class="stamp">'+tstamp(b,'decision')+'</div>';
    }else{
      h+='<div class="done">✓ TP 100% <span class="tg-in">'+formatPrice(tg.tp100)+' ×'+sp.tp100+'</span> '+tstamp(b,'decision')+'</div>';
      h+='<div class="acts">'+
        '<button class="'+(b.tp300?'on':'ok')+'" data-action="tp300" data-t="'+tree+'" data-i="'+idx+'">'+(b.tp300?'✓ ':'')+'TP 300% · OK <small>'+formatPrice(tg.tp300)+' ×'+sp.tp300+'</small></button>'+
        '<button class="'+(b.kiteOk?'on':'ok')+'" data-action="kiteOk" data-t="'+tree+'" data-i="'+idx+'">'+(b.kiteOk?'✓ ':'')+'Kite · OK</button></div>';
      h+='<div class="stamp">'+(b.tp300?'TP 300% '+tstamp(b,'tp300')+' ':'')+(b.kiteOk?'Kite '+tstamp(b,'kite'):'')+'</div>';
      h+='<label class="kite-left">Kite left <input type="text" inputmode="numeric" data-kite data-t="'+tree+'" data-i="'+idx+'" value="'+kiteLeft(b)+'" aria-label="Kite contracts left"></label>';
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
      if(a==='quick'){
        var f=btn.closest('form'); f.elements.qty.value=btn.getAttribute('data-q'); return;
      }
      if(a==='tp100') decide(state,t,i,'tp100');
      else if(a==='notp') decide(state,t,i,'notp');
      else if(a==='tp300') toggle(state,t,i,'tp300');
      else if(a==='kiteOk') toggle(state,t,i,'kiteOk');
      else return;
      persist(); render();
    });

    $('trees').addEventListener('submit',function(e){
      e.preventDefault();
      var form=e.target, tree=form.getAttribute('data-form');
      var r=addEntry(state,tree,form.elements.price.value,form.elements.qty.value);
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
      var ok=setKiteRemaining(state,inp.getAttribute('data-t'),+inp.getAttribute('data-i'),inp.value);
      if(!ok) return;
      persist(); renderSummary();
    }
    $('trees').addEventListener('input',onKite);
    $('trees').addEventListener('change',function(e){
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

/* Apex Book option calculator + two-contract kite/sold tracker. */
(function(root){
  var STORAGE_KEY='apex-calc-state';
  var QUICK_QTY=[4,8,16,20];
  var MAX_QTY=9999;
  var MULTIPLIER=100;

  function parseQty(raw){
    if(raw==null) return null;
    var s=String(raw).trim();
    if(s==='') return null;
    if(!/^\d{1,4}$/.test(s)){
      var n=Number(s);
      if(!Number.isFinite(n) || n<0) return null;
      var i=Math.floor(n);
      if(i>MAX_QTY) i=MAX_QTY;
      return i;
    }
    return parseInt(s,10);
  }

  function parsePrice(raw){
    if(raw==null) return null;
    var s=String(raw).trim();
    if(s==='' || s==='.') return null;
    var n=Number(s);
    if(!Number.isFinite(n) || n<0) return null;
    return n;
  }

  function clampQtyInput(raw){
    var s=String(raw==null?'':raw).replace(/\D/g,'');
    if(s.length>4) s=s.slice(0,4);
    return s;
  }

  function calc(qty, price){
    var q=typeof qty==='number' && Number.isFinite(qty) ? (qty<0?null:Math.floor(qty)) : parseQty(qty);
    var p=typeof price==='number' && Number.isFinite(price) ? (price<0?null:price) : parsePrice(price);
    if(q!=null && q>MAX_QTY) q=MAX_QTY;
    var hasQ=q!=null && Number.isFinite(q);
    var hasP=p!=null && Number.isFinite(p);
    var total=(hasQ && hasP) ? q*p*MULTIPLIER : null;
    var tp100=hasP ? p*2 : null;
    var tp300=hasP ? p*4 : null;
    var tp1000=hasP ? p*11 : null;
    return {
      qty:hasQ?q:null,
      price:hasP?p:null,
      total:fin(total),
      tp100:fin(tp100),
      tp300:fin(tp300),
      tp100Per:fin(hasP?tp100*MULTIPLIER:null),
      tp100Total:fin(hasQ && hasP?q*tp100*MULTIPLIER:null),
      tp300Per:fin(hasP?tp300*MULTIPLIER:null),
      tp300Total:fin(hasQ && hasP?q*tp300*MULTIPLIER:null),
      tp1000:fin(tp1000),
      tp1000Per:fin(hasP?tp1000*MULTIPLIER:null),
      tp1000Total:fin(hasQ && hasP?q*tp1000*MULTIPLIER:null)
    };
  }

  function fin(n){
    if(n==null || !Number.isFinite(n)) return null;
    return n;
  }

  function formatMoney(n){
    if(n==null || !Number.isFinite(n)) return '—';
    var sign=n<0?'-':'';
    return sign+'$'+Math.abs(n).toFixed(2);
  }

  function formatPrice(n){
    return formatMoney(n);
  }

  function defaultState(){
    return {qty:'',price:'',contracts:['','']};
  }

  function normalizeStatus(s){
    return s==='kite'||s==='sold'?s:'';
  }

  function loadState(){
    var st=defaultState();
    try{
      var raw=JSON.parse(localStorage.getItem(STORAGE_KEY)||'null');
      if(raw && typeof raw==='object'){
        if(raw.qty!=null) st.qty=clampQtyInput(raw.qty);
        if(raw.price!=null) st.price=String(raw.price);
        if(Array.isArray(raw.contracts)){
          st.contracts=[normalizeStatus(raw.contracts[0]),normalizeStatus(raw.contracts[1])];
        }
      }
    }catch(e){}
    return st;
  }

  function saveState(st){
    try{
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        qty:st.qty||'',
        price:st.price||'',
        contracts:[normalizeStatus(st.contracts[0]),normalizeStatus(st.contracts[1])]
      }));
    }catch(e){}
  }

  var api={
    STORAGE_KEY:STORAGE_KEY,
    QUICK_QTY:QUICK_QTY,
    MULTIPLIER:MULTIPLIER,
    parseQty:parseQty,
    parsePrice:parsePrice,
    clampQtyInput:clampQtyInput,
    calc:calc,
    formatMoney:formatMoney,
    formatPrice:formatPrice,
    defaultState:defaultState,
    loadState:loadState,
    saveState:saveState,
    normalizeStatus:normalizeStatus
  };

  if(typeof module!=='undefined' && module.exports) module.exports=api;
  root.ApexCalc=api;

  if(typeof document==='undefined') return;

  function $(id){ return document.getElementById(id); }

  function bind(){
    var qtyEl=$('qty'), priceEl=$('price');
    if(!qtyEl || !priceEl) return;
    var st=loadState();
    qtyEl.value=st.qty||'';
    priceEl.value=st.price||'';
    render(st);

    qtyEl.addEventListener('input', function(){
      var next=clampQtyInput(qtyEl.value);
      if(qtyEl.value!==next) qtyEl.value=next;
      st.qty=qtyEl.value;
      saveState(st);
      render(st);
    });
    priceEl.addEventListener('input', function(){
      st.price=priceEl.value;
      saveState(st);
      render(st);
    });

    document.querySelectorAll('[data-quick-qty]').forEach(function(btn){
      btn.addEventListener('click', function(){
        var v=String(btn.getAttribute('data-quick-qty')||'');
        qtyEl.value=v;
        st.qty=v;
        saveState(st);
        render(st);
        qtyEl.focus();
      });
    });

    document.querySelectorAll('[data-mark]').forEach(function(btn){
      btn.addEventListener('click', function(){
        var i=+btn.getAttribute('data-contract');
        var mark=btn.getAttribute('data-mark');
        if(i!==0 && i!==1) return;
        st.contracts[i]=st.contracts[i]===mark?'':normalizeStatus(mark);
        saveState(st);
        render(st);
      });
    });

    var reset=$('calcReset');
    if(reset) reset.addEventListener('click', function(){
      st.contracts=['',''];
      saveState(st);
      render(st);
    });

    var clear=$('calcClear');
    if(clear) clear.addEventListener('click', function(){
      st=defaultState();
      qtyEl.value='';
      priceEl.value='';
      saveState(st);
      render(st);
    });
  }

  function render(st){
    var out=calc(st.qty, st.price);
    setText('calcTotal', formatMoney(out.total));
    setText('tp100Price', formatPrice(out.tp100));
    setText('tp300Price', formatPrice(out.tp300));
    setText('tp100Detail', detailLine(out.tp100Per, out.tp100Total));
    setText('tp300Detail', detailLine(out.tp300Per, out.tp300Total));
    setText('tp1000Price', formatPrice(out.tp1000));
    setText('tp1000Detail', detailLine(out.tp1000Per, out.tp1000Total));

    var q=out.qty;
    document.querySelectorAll('[data-quick-qty]').forEach(function(btn){
      btn.classList.toggle('active', q!=null && String(q)===btn.getAttribute('data-quick-qty'));
    });

    [0,1].forEach(function(i){
      var status=normalizeStatus(st.contracts[i]);
      var card=document.querySelector('[data-contract-card="'+i+'"]');
      if(card){
        card.classList.toggle('is-kite', status==='kite');
        card.classList.toggle('is-sold', status==='sold');
      }
      var lab=document.querySelector('[data-contract-status="'+i+'"]');
      if(lab){
        lab.textContent=status==='kite'?'Kite':status==='sold'?'Sold':'Open';
        lab.className='contract-status'+(status?' is-'+status:'');
      }
      document.querySelectorAll('[data-contract="'+i+'"][data-mark]').forEach(function(btn){
        btn.classList.toggle('active', btn.getAttribute('data-mark')===status);
        btn.setAttribute('aria-pressed', btn.getAttribute('data-mark')===status?'true':'false');
      });
    });
  }

  function detailLine(per, total){
    if(per==null && total==null) return '';
    if(total==null) return formatMoney(per)+' / contract';
    return formatMoney(per)+' / contract  ·  '+formatMoney(total)+' total';
  }

  function setText(id, text){
    var el=$(id);
    if(el) el.textContent=text;
  }

  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})(typeof window!=='undefined'?window:typeof globalThis!=='undefined'?globalThis:{});

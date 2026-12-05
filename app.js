/* Abdurahmoniy — hifz yordamchisi
   Qur'on matni va qator chegaralari data/lines.json dan o'qiladi, hech qachon o'zgartirilmaydi. */
(() => {
'use strict';

/* ---------- 1. Matn normallashtirish ---------- */
const DIA = /[ً-ٰٟۖ-ۭـ﻿]/g;
function norm(w){
  w = w.replace(DIA,'')
       .replace(/[ٱأإآ]/g,'ا')
       .replace(/ى/g,'ي')
       .replace(/ة/g,'ه')
       .replace(/ؤ/g,'و')
       .replace(/ئ/g,'ي');
  return w;
}

/* ---------- 2. Holat ---------- */
let DATA = null, JUZ = [];
const S = {
  mode:'read',          // read | takror | exam
  page:1,
  blur:false,
  luqma:false,
  eng:null,
  pages:[],             // imtihon qamrovi
  pi:0,
  t0:0, pauses:0,
  silence:null, silenceAt:0,
  auto:null,
  scope:'page',
  help:0,            // 0 yo'q · 1 oyat boshi · 2 qator boshi
  rec:null           // ekranda turgan natija yozuvi
};
const $  = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

/* ---------- 3. Ekranlar ---------- */
function go(name){
  stopAuto(); clearSilence();
  if(name==='menu' && window.ASR && ASR.running) ASR.stop();
  $$('.screen').forEach(e=>e.classList.remove('on'));
  const map={menu:'s-menu',hifz:'s-hifz',read:'s-page',takror:'s-page',
             tarteel:'s-tarteel',exam:'s-scope',results:'s-results',report:'s-report',
             plan:'s-plan',cal:'s-cal'};
  $('#'+(map[name]||'s-menu')).classList.add('on');
  if(name==='read')   startRead();
  if(name==='takror') startTakror();
  if(name==='tarteel')startTarteel();
  if(name==='results')renderResults();
  if(name==='exam')   setupScope();
  if(name==='plan')   renderPlan();
  if(name==='cal')    setupCal();
}
document.addEventListener('click', e=>{
  const b=e.target.closest('[data-go]'); if(b) go(b.dataset.go);
});

/* ---------- 4. Toast / SFX / vibratsiya ---------- */
let tto=null;
function toast(t){const el=$('#toast');el.textContent=t;el.classList.add('on');
  clearTimeout(tto);tto=setTimeout(()=>el.classList.remove('on'),1800);}
let actx=null;
function beep(kind){
  if(S.mode==='exam') return;                 // imtihonda barcha SFX o'chiq
  try{
    actx = actx || new (window.AudioContext||window.webkitAudioContext)();
    const o=actx.createOscillator(), g=actx.createGain();
    o.type='sine';
    o.frequency.value = kind==='bad'?320:620;
    g.gain.setValueAtTime(.0001,actx.currentTime);
    g.gain.exponentialRampToValueAtTime(kind==='bad'?.12:.07,actx.currentTime+.02);
    g.gain.exponentialRampToValueAtTime(.0001,actx.currentTime+.28);
    o.connect(g);g.connect(actx.destination);o.start();o.stop(actx.currentTime+.3);
  }catch(_){}
}
function buzz(ms){ if(S.mode!=='exam' && navigator.vibrate) try{navigator.vibrate(ms)}catch(_){} }
/* naqshlar: xato so'z — bitta qisqa; qator tashlab ketilgan — ikkita */
const VIB={ bad:35, skip:35, line:[30,80,30] };

/* ---------- 5. Sahifa so'zlari ---------- */
function pageWords(p){
  const pg=DATA.pages[String(p)]; const out=[];
  pg.l.forEach((L,ix)=>{
    if(L[0]!==1) return;
    L[3].split(/\s+/).forEach(w=>{
      const n=norm(w); if(!n) return;
      out.push({p:p, ln:ix+1, raw:w, n:n});
    });
  });
  return out;
}
function scopeWords(pages){ let a=[]; pages.forEach(p=>a=a.concat(pageWords(p))); return a; }

/* ---------- 6. Dvigatel ---------- */
class Engine{
  constructor(words){
    this.w=words; this.i=0;
    this.st=words.map(()=>0);          // 0 yopiq, 1 to'g'ri, 2 xato, 3 luqma
    this.errLines=new Set(); this.pauLines=new Set(); this.badByLine={};
    this.ok=0; this.bad=0; this.hint=0;
  }
  done(){ return this.i>=this.w.length; }
  cur(){ return this.w[this.i]; }
  key(x){ return x.p+':'+x.ln; }
  _mark(i,s){ this.st[i]=s; }
  _err(i){ const k=this.key(this.w[i]); this.errLines.add(k); this.badByLine[k]=(this.badByLine[k]||0)+1; }
  feed(tok){
    if(this.done()) return {t:'end'};
    const t=norm(tok||''); if(!t) return {t:'none'};
    if(t===this.w[this.i].n){                       // to'g'ri
      this._mark(this.i,1); this.ok++; const i=this.i++; return {t:'ok',i};
    }
    for(let k=1;k<=3 && this.i+k<this.w.length;k++){ // tushib qolgan so'z(lar)
      if(t===this.w[this.i+k].n){
        for(let j=0;j<k;j++){ this._mark(this.i+j,2); this.bad++; this._err(this.i+j); }
        this._mark(this.i+k,1); this.ok++;
        const i=this.i+k; this.i=i+1; return {t:'skip',i,k};
      }
    }
    this._mark(this.i,2); this.bad++; this._err(this.i);
    const i=this.i++; return {t:'bad',i};
  }
  giveHint(){
    if(this.done()) return null;
    this._mark(this.i,3); this.hint++; const i=this.i++; return i;
  }
  markPause(){ if(!this.done()) this.pauLines.add(this.key(this.w[this.i])); }
  percent(){ const tot=this.ok+this.bad; return tot? Math.round(this.ok/tot*100):0; }
}

/* ---------- 7. Sahifani chizish ---------- */
const SPN=4;                                   // bitta rasm faylida 4 bet
function spriteOf(p){ return {f:'sp/'+String(Math.floor((p-1)/SPN)).padStart(3,'0')+'.webp', r:(p-1)%SPN}; }
let SP_LOCAL=false;                            // tasvirlar sayt yonida turibdimi?
const SPURL=new Map();                         // fayl nomi -> ko'rsatiladigan manzil
function spUrl(f){ return SPURL.get(f)||null; }
async function ensureSprite(p){
  const f=spriteOf(p).f;
  if(SPURL.has(f)) return SPURL.get(f);
  let u=null;
  if(SP_LOCAL) u=f;
  else if(window.MushafStore){
    const b=await MushafStore.get(f);
    if(b) u=URL.createObjectURL(b);
  }
  SPURL.set(f,u); return u;
}
function pageBox(el,p,w){                      // bet tasvirini joylash
  const sp=spriteOf(p), ph=w*1920/1080, u=spUrl(sp.f);
  el.style.height=ph+'px';
  if(!u){ el.style.backgroundImage='none'; return ph; }
  el.style.backgroundImage='url("'+u+'")';
  el.style.backgroundSize=w+'px auto';
  el.style.backgroundPosition='0 '+(-sp.r*ph)+'px';
  return ph;
}
function renderPage(p, opts={}){
  S.page=p; $('#pageNum').value=p;
  const img=$('#pageImg');
  ensureSprite(p).then(()=>{ if(S.page===p){ pageBox(img,p,$('#pagewrap').clientWidth||620); layMasks(p); } });
  pageBox(img,p,$('#pagewrap').clientWidth||620);
  requestAnimationFrame(()=>layMasks(p));
  const pg=DATA.pages[String(p)];
  $('#pTitle').textContent=p+'-bet';
  $('#pSub').textContent=({read:'Mutolaa',takror:'Takror · jonli blur',exam:'Jimjit imtihon'})[S.mode]||'';
  // matn paneli
  const tp=$('#textpane'); tp.innerHTML='';
  pg.l.forEach((L,ix)=>{
    const d=document.createElement('div');
    d.className='tline'; d.dataset.ln=ix+1; d.dataset.p=p;
    if(L[0]!==1){ d.classList.add('hd');
      d.textContent=(ix+1)+'-qator: '+({2:'sura sarlavhasi',3:'bismillah',4:'xatm duosi'})[L[0]];
      tp.appendChild(d); return; }
    const n=document.createElement('div'); n.className='n'; n.textContent=(ix+1)+'-qator · '+L[1]+' → '+L[2];
    const a=document.createElement('div'); a.className='ar';
    L[3].split(/\s+/).forEach(w=>{
      if(!norm(w)) return;
      const s=document.createElement('span'); s.className='w'; s.textContent=w+' ';
      a.appendChild(s);
    });
    d.appendChild(n); d.appendChild(a); tp.appendChild(d);
  });
  paintWords();
  layMasks(p);
}
function layMasks(p){
  const box=$('#pagewrap'), img=$('#pageImg'), m=$('#masks');
  m.innerHTML='';
  const w=box.clientWidth; if(!w) return;
  const ph=pageBox(img,p,w), sp=spriteOf(p);
  const k=ph/1920, pg=DATA.pages[String(p)];
  if(pg.w===1){                                  // 1–2-bet: butun bet bitta niqob
    const d=document.createElement('div');
    d.className='mask'; d.dataset.ln=0; d.dataset.p=p;
    d.style.top='0px'; d.style.height=ph+'px';
    const b=document.createElement('div'); b.className='bl';
    if(spUrl(sp.f)) b.style.backgroundImage='url("'+spUrl(sp.f)+'")';
    b.style.backgroundSize=w+'px auto';
    b.style.backgroundPosition='14px '+(-(sp.r*ph-14))+'px';
    d.appendChild(b); m.appendChild(d); applyMasks(); return;
  }
  pg.l.forEach((L,ix)=>{
    const d=document.createElement('div');
    d.className='mask'; d.dataset.ln=ix+1; d.dataset.p=p;
    const top=L[4]*k;
    d.style.top=top+'px'; d.style.height=((L[5]-L[4])*k)+'px';
    const b=document.createElement('div'); b.className='bl';
    if(spUrl(sp.f)) b.style.backgroundImage='url("'+spUrl(sp.f)+'")';
    b.style.backgroundSize=w+'px auto';
    b.style.backgroundPosition='14px '+(-(sp.r*ph+top-14))+'px';
    d.appendChild(b); m.appendChild(d);
  });
  applyMasks();
}
addEventListener('resize',()=>{ if($('#s-page').classList.contains('on')) layMasks(S.page); });

/* yopiq/ochiq holatni qo'llash */
const PEEK=21;                                  // qator boshidan ochiladigan ulush, %
function helpPeek(p,ln){                        // shu qator boshi ko'rinadimi?
  if(!S.help) return false;
  if(!ln) return false;
  const L=DATA.pages[String(p)].l[ln-1];
  if(!L || L[0]!==1) return false;
  if(S.help===2) return true;                   // har qator boshi
  return (L[6]||[]).indexOf(0)>=0;              // faqat oyat boshlangan qatorlar
}
function applyMasks(){
  const hide = !S.blur;
  $$('#masks .mask').forEach(d=>{
    const p=+d.dataset.p, ln=+d.dataset.ln;
    const done = S.mode!=='exam' && lineDone(p,ln);
    d.classList.toggle('hide', hide || done);
    const peek = !hide && !done && helpPeek(p,ln);
    d.classList.toggle('peek',peek);
    d.style.right = peek ? PEEK+'%' : '0px';
  });
}
function lineDone(p,ln){
  if(!S.eng) return false;
  const ws=S.eng.w;
  let any=false;
  for(let i=0;i<ws.length;i++){
    if(ws[i].p===p && (ln===0 || ws[i].ln===ln)){ any=true; if(S.eng.st[i]===0) return false; }
  }
  return any;
}
/* yordam darajasida ko'rinadigan so'zlar: qator boshi yoki oyat boshi */
function helpWord(i){
  if(!S.help || !S.eng) return false;
  const ws=S.eng.w, w=ws[i];
  if(i===0 || ws[i-1].ln!==w.ln || ws[i-1].p!==w.p){     // qator boshidagi so'z
    if(S.help===2) return true;
  }
  if(S.help===1){                                        // oyat boshidagi so'z
    const L=DATA.pages[String(w.p)].l[w.ln-1];
    if(!L||L[0]!==1) return false;
    let k=i; while(k>0 && ws[k-1].ln===w.ln && ws[k-1].p===w.p) k--;
    return (L[6]||[]).indexOf(i-k)>=0;
  }
  return false;
}
function paintWords(){
  if(!S.eng) return;
  const spans=[...$('#textpane').querySelectorAll('.ar .w')];
  const ws=S.eng.w;
  let si=0;
  for(let i=0;i<ws.length;i++){
    if(ws[i].p!==S.page) continue;
    const el=spans[si++]; if(!el) break;
    const st=S.eng.st[i];
    const peek = st===0 && S.blur && helpWord(i);
    el.className='w'+
      (st===0 && peek ? ' peek'
        : S.mode==='exam' ? ' hid'
        : st===0 ? (S.blur?' hid':'')
        : st===1 ? ' ok' : st===2 ? ' bad' : ' hint')
      + (i===S.eng.i && S.mode!=='exam' && S.blur ? ' cur':'');
  }
}

/* ---------- 8. Panellar / ko'z ---------- */
let panelsOn=true;
function setPanels(on){ panelsOn=on;
  $('#panelTop').classList.toggle('off',!on); $('#panelBot').classList.toggle('off',!on); }
$('#viewport').addEventListener('click', e=>{
  if(e.target.closest('.panel')) return;
  setPanels(!panelsOn);
});
function setEye(on){
  S.blur=on;
  $('#btnEye').classList.toggle('live',on);
  $('#eyePath').setAttribute('d', on
    ? 'M2 5.3 3.3 4 20 20.7 18.7 22l-3-3A10 10 0 0 1 12 19c-5 0-9-4.5-9-7a9.6 9.6 0 0 1 3.2-4.5L2 5.3zM12 5c5 0 9 4.5 9 7a9.8 9.8 0 0 1-2.3 3.6L15.6 12.5A3.6 3.6 0 0 0 11.5 8.4L9.2 6.1A9.6 9.6 0 0 1 12 5z'
    : 'M12 5c-5 0-9 4.5-9 7s4 7 9 7 9-4.5 9-7-4-7-9-7zm0 11.5A4.5 4.5 0 1 1 16.5 12 4.5 4.5 0 0 1 12 16.5zm0-7A2.5 2.5 0 1 0 14.5 12 2.5 2.5 0 0 0 12 9.5z');
  applyMasks(); paintWords();
  if(on) armSilence(); else clearSilence();
}
$('#btnEye').onclick=()=>{
  if(S.mode==='exam'){ toast('Imtihonda sahifa ochilmaydi'); return; }
  setEye(!S.blur);
  if(S.blur && !S.eng) resetEngineForPage();
};
/* ---- ovoz tanish (asr.js) ---- */
function asrAttach(){
  if(!window.ASR) return;
  ASR.onWords = ws=>{ ws.forEach(w=>feed(w)); };
  ASR.onText  = t=>{ const h=$('#heard'); if(h) h.textContent=t||'—'; };
  ASR.onProgress=(pct,file)=>{
    const b=$('#dlBar'), w=$('#dlInfo');
    if(b){ b.parentElement.classList.add('on'); b.style.width=pct+'%'; }
    if(w) w.textContent='Yuklanmoqda '+pct+'% '+(file||'');
  };
  ASR.onState=(k,msg)=>{
    const m=$('#micState'), d=$('#micDot');
    if(m) m.textContent=msg||k;
    if(d) d.style.color = k==='live'?'#2f9e5e':k==='err'?'#d9453c':'#9aa0ab';
    $('#btnMic').classList.toggle('rec', k==='live');
    $('#btnMic').textContent = k==='live'?'🎤 Yozilyapti':'🎤 Ovoz';
    if(k==='err') toast(msg);
    if(k==='ready'){ const b=$('#dlBar'); if(b) b.parentElement.classList.remove('on'); }
  };
}
$('#btnMic').onclick=async()=>{
  if(!window.ASR){ toast('Ovoz moduli yuklanmadi'); return; }
  if(ASR.running){ ASR.stop(); return; }
  if(!S.eng) resetEngineForPage();
  toast(ASR.ready?'Mikrofon yoqilmoqda…':'Model birinchi marta yuklanadi (~100 MB)');
  const ok=await ASR.start();
  if(ok){ toast('Eshitilmoqda — o‘qiyvering'); if(!S.blur && S.mode!=='exam') setEye(true); }
};

const HELPN=['yo‘q','oyat boshi','qator boshi'];
$('#btnHelp').onclick=()=>{
  if(S.mode==='exam'){ toast('Imtihonda yordam yo‘q'); return; }
  S.help=(S.help+1)%3;
  $('#btnHelp').textContent='Yordam: '+HELPN[S.help];
  $('#btnHelp').classList.toggle('on',S.help>0);
  applyMasks(); paintWords();
  toast(S.help===0?'Yordam o‘chirildi':S.help===1?'Har oyatning birinchi so‘zi ochiq'
        :'Har qatorning birinchi so‘zi ochiq');
};
$('#btnLuqma').onclick=()=>{
  S.luqma=!S.luqma;
  $('#btnLuqma').textContent='Luqma: '+(S.luqma?'ON':'OFF');
  $('#btnLuqma').classList.toggle('on',S.luqma);
  toast(S.luqma?'Luqma yoqildi: 5 soniya jim qolsangiz keyingi so‘z ochiladi':'Luqma o‘chirildi');
};

/* ---------- 9. Jimlik taymeri ---------- */
function clearSilence(){ clearTimeout(S.silence); S.silence=null; }
function armSilence(){
  clearSilence();
  if(!S.eng || S.eng.done()) return;
  S.silenceAt=Date.now();
  S.silence=setTimeout(onSilence5,5000);
}
function onSilence5(){
  if(!S.eng||S.eng.done()) return;
  if(S.luqma && S.mode!=='exam'){
    const i=S.eng.giveHint();
    if(i!=null){ paintWords(); applyMasks(); flashWord(i,'hint');
      toast('Luqma: '+S.eng.w[i].raw); }
    armSilence(); return;
  }
  S.silence=setTimeout(onSilence6,1000);     // 6-soniya → pauza belgisi
}
function onSilence6(){
  if(!S.eng||S.eng.done()) return;
  S.eng.markPause(); S.pauses++;
  $('#live').textContent='… pauza';
  armSilence();
}

/* ---------- 10. Boshqaruv (so'z yuborish) ---------- */
function feed(tok){
  if(!S.eng || S.eng.done()) return;
  const r=S.eng.feed(tok);
  if(r.t==='ok'){ beep('ok'); }
  else if(r.t==='bad'||r.t==='skip'){
    beep('bad');
    const crossed = r.t==='skip' && S.eng.w[r.i] && S.eng.w[r.i-r.k] &&
                    (S.eng.w[r.i].ln!==S.eng.w[r.i-r.k].ln || S.eng.w[r.i].p!==S.eng.w[r.i-r.k].p);
    buzz(crossed ? VIB.line : (r.t==='skip'?VIB.skip:VIB.bad));
    if(crossed && S.mode!=='exam') toast('Qator tashlab ketildi');
  }
  paintWords(); applyMasks(); armSilence();
  const c=S.eng.cur();
  $('#live').textContent = S.eng.done() ? '✓ qamrov tugadi'
      : (S.mode==='exam' ? 'o‘qilyapti…' : 'keyingi: '+c.raw);
  if(c && c.p!==S.page && S.mode!=='exam'){ renderPage(c.p); }
  if(S.eng.done() && S.mode==='exam') finishExam();
}
function flashWord(i,cls){
  const ws=S.eng.w; if(ws[i].p!==S.page) return;
  let si=0; for(let j=0;j<i;j++) if(ws[j].p===S.page) si++;
  const el=[...$('#textpane').querySelectorAll('.ar .w')][si];
  if(el){ el.classList.add(cls); }
}
$('#dOk').onclick =()=>{ if(S.eng&&!S.eng.done()) feed(S.eng.cur().raw); };
$('#dBad').onclick=()=>{ feed('ززز'); };
$('#dSil').onclick=()=>{ clearSilence(); onSilence5(); };
$('#dStop').onclick=()=>{ if(S.mode==='exam') finishExam(); else { stopAuto(); toast('To‘xtatildi'); } };
function stopAuto(){ clearInterval(S.auto); S.auto=null; $('#dAuto').textContent='▶ Demo'; }
$('#dAuto').onclick=()=>{
  if(S.auto){ stopAuto(); return; }
  if(!S.eng) resetEngineForPage();
  $('#dAuto').textContent='⏸ Demo';
  S.auto=setInterval(()=>{ if(!S.eng||S.eng.done()){stopAuto();return;} feed(S.eng.cur().raw); },620);
};

/* ---------- 11. Rejimlar ---------- */
function resetEngineForPage(){
  S.eng=new Engine(pageWords(S.page));
  S.pages=[S.page]; S.pi=0; S.t0=Date.now(); S.pauses=0;
}
function startRead(){
  S.mode='read'; S.eng=null; S.blur=false;
  $('#rowDrive').classList.add('off'); setPanels(true); setEye(false);
  renderPage(S.page||1); $('#live').textContent='';
}
function startTakror(){
  S.mode='takror'; resetEngineForPage();
  $('#rowDrive').classList.remove('off'); $('#dStop').textContent='To‘xtatish';
  setPanels(true); renderPage(S.page||1); setEye(true);
  toast('Jonli blur yoqildi');
}
$('#btnPrev').onclick=()=>gotoPage(S.page-1);
$('#btnNext').onclick=()=>gotoPage(S.page+1);
$('#pageNum').addEventListener('change',e=>gotoPage(parseInt(e.target.value,10)));
function gotoPage(p){
  p=Math.max(1,Math.min(608,p|0));
  if(S.mode==='exam'){ toast('Imtihonda bet almashtirilmaydi'); return; }
  S.page=p;
  if(S.mode==='takror') resetEngineForPage();
  renderPage(p); if(S.mode==='takror') setEye(true);
}

/* ---------- 12. Imtihon ---------- */
function juzOf(p){ let j=0; for(let i=0;i<JUZ.length;i++) if(p>=JUZ[i]) j=i; return j; }
function juzRange(j){ return [JUZ[j], (j+1<JUZ.length?JUZ[j+1]-1:608)]; }
function scopePages(scope,p){
  const j=juzOf(p), [a,b]=juzRange(j), n=b-a+1;
  if(scope==='page') return [p];
  if(scope==='juz')  return range(a,b);
  const parts = scope==='rub'?4:2, sz=Math.ceil(n/parts);
  const k=Math.min(parts-1, Math.floor((p-a)/sz));
  return range(a+k*sz, Math.min(b, a+(k+1)*sz-1));
}
function range(a,b){ const r=[]; for(let i=a;i<=b;i++) r.push(i); return r; }
function setupScope(){
  $$('.sc').forEach(b=>b.classList.toggle('on',b.dataset.scope===S.scope));
  updHint();
}
$$('.sc').forEach(b=>b.onclick=()=>{ S.scope=b.dataset.scope; setupScope(); });
$('#exPage').addEventListener('input',updHint);
function updHint(){
  const p=Math.max(1,Math.min(608,parseInt($('#exPage').value,10)||1));
  const ps=scopePages(S.scope,p);
  $('#exHint').textContent = (juzOf(p)+1)+'-pora · '+ps[0]+'–'+ps[ps.length-1]+'-betlar ('+ps.length+' bet)';
}
$('#exStart').onclick=()=>{
  const p=Math.max(1,Math.min(608,parseInt($('#exPage').value,10)||1));
  S.pages=scopePages(S.scope,p); S.mode='exam';
  S.eng=new Engine(scopeWords(S.pages));
  S.t0=Date.now(); S.pauses=0; S.luqma=false; S.help=0;
  $('#btnLuqma').textContent='Luqma: OFF'; $('#btnLuqma').classList.remove('on');
  $('#btnHelp').textContent='Yordam: yo‘q'; $('#btnHelp').classList.remove('on');
  $$('.screen').forEach(e=>e.classList.remove('on')); $('#s-page').classList.add('on');
  $('#rowDrive').classList.remove('off'); $('#dStop').textContent='To‘xtatish';
  setPanels(true); S.page=S.pages[0]; renderPage(S.page); setEye(true);
  $('#live').textContent='Imtihon boshlandi';
  toast('Sahifa yopiq turadi, ovozlar o‘chiq');
};
function finishExam(){
  clearSilence(); stopAuto();
  const dur=Math.round((Date.now()-S.t0)/1000);
  const multi=S.pages.length>1;
  const fmt=k=>{const [p,l]=k.split(':'); return multi? (p+':'+l) : Number(l);};
  const rec={
    date:new Date().toISOString().slice(0,10),
    scope:S.scope,
    pages:S.pages.slice(),
    juz:juzOf(S.pages[0])+1,
    accuracy_percent:S.eng.percent(),
    duration_sec:dur,
    error_lines:[...S.eng.errLines].map(fmt),
    pause_lines:[...S.eng.pauLines].map(fmt)
  };
  rec._id=Date.now();
  rec._pauses=S.pauses;
  rec._ok=S.eng.ok; rec._bad=S.eng.bad;
  rec._accuracy_raw=rec.accuracy_percent;
  rec._lineBad=Object.assign({},S.eng.badByLine);   // "p:l" -> xato so'zlar soni
  rec._dismissed=[];
  save(rec); showReport(rec);
}

/* ---------- 13. Saqlash ---------- */
const KEY='tartil.results';
function load(){ try{ return JSON.parse(localStorage.getItem(KEY)||'[]'); }catch(_){ return []; } }
function save(r){ try{ const a=load(); a.unshift(r); localStorage.setItem(KEY,JSON.stringify(a.slice(0,200))); }catch(_){ toast('Saqlanmadi (xotira yopiq)'); } }

/* ---------- 14. Natija ekrani ---------- */
function keyOf(rec,p,ln){ return rec.pages.length>1 ? (p+':'+ln) : ln; }
function kstr(rec,k){ return rec.pages.length>1 ? String(k) : (rec.pages[0]+':'+k); }
function dismissed(rec){ return new Set(rec._dismissed||[]); }
function liveLines(rec,which){                    // bekor qilinganlarsiz
  const d=dismissed(rec);
  return (rec[which]||[]).filter(k=>!d.has(kstr(rec,k)));
}
function recAccuracy(rec){
  if(rec._ok==null) return rec.accuracy_percent;
  let back=0; (rec._dismissed||[]).forEach(k=>back+=(rec._lineBad&&rec._lineBad[k])||0);
  const ok=rec._ok+back, bad=Math.max(0,rec._bad-back), tot=ok+bad;
  return tot? Math.round(ok/tot*100):0;
}
function persist(rec){
  const a=load(), i=a.findIndex(x=>x._id===rec._id);
  rec.accuracy_percent=recAccuracy(rec);
  if(i>=0){ a[i]=rec; try{ localStorage.setItem(KEY,JSON.stringify(a)); }catch(_){} }
}
function showReport(rec){
  S.rec=rec;
  const el=$('#report');
  const mm=Math.floor(rec.duration_sec/60), ss=rec.duration_sec%60;
  const errs=liveLines(rec,'error_lines'), paus=liveLines(rec,'pause_lines');
  const nd=(rec._dismissed||[]).length;
  el.innerHTML =
   '<div class="big">'+
     '<div class="stat"><b class="pct">'+recAccuracy(rec)+'%</b><span>to‘g‘rilik</span></div>'+
     '<div class="stat"><b>'+mm+':'+String(ss).padStart(2,'0')+'</b><span>vaqt</span></div>'+
     '<div class="stat"><b>'+(rec._pauses||0)+'</b><span>pauza</span></div>'+
   '</div>'+
   '<div class="card">'+rec.pages[0]+'–'+rec.pages[rec.pages.length-1]+'-betlar · '+rec.juz+'-pora · '+
     scopeName(rec.scope)+'<br>Xato qatorlar: '+errs.length+
     ' · Pauza qatorlar: '+paus.length+
     (nd? '<br><span style="color:var(--dim)">'+nd+' ta belgi «bu xato emas» deb olib tashlangan'+
          (rec._accuracy_raw!=null? ' (dastlabki: '+rec._accuracy_raw+'%)':'')+'</span>':'')+
   '</div>'+
   '<div class="legend"><span><i class="dot r"></i>xato o‘qilgan qator</span>'+
     '<span><i class="dot y"></i>6 soniyadan ortiq pauza</span></div>'+
   (nd? '<button class="undo" id="undoDis">Bekor qilinganlarni qaytarish ('+nd+')</button>':'')+
   '<p class="note">Belgi ustidagi «bu xato emas» tugmasini bossangiz, o‘sha qator hisobdan chiqadi va foiz qayta hisoblanadi.</p>'+
   '<div id="repPages"></div>';
  const un=$('#undoDis');
  if(un) un.onclick=()=>{ rec._dismissed=[]; persist(rec); showReport(rec); toast('Qaytarildi'); };

  const host=$('#repPages'); host.innerHTML='';
  const dis=dismissed(rec);
  rec.pages.forEach(p=>{
    const t=document.createElement('div'); t.style.margin='14px 0 6px'; t.style.color='#9aa0ab';
    t.style.fontSize='13px'; t.textContent=p+'-bet'; host.appendChild(t);
    const wrap=document.createElement('div'); wrap.className='pagewrap';
    const im=document.createElement('div'); im.className='rimg';
    const mk=document.createElement('div'); mk.style.position='absolute'; mk.style.inset='0';
    wrap.appendChild(im); wrap.appendChild(mk); host.appendChild(wrap);
    ensureSprite(p).then(()=>{
      const ph=pageBox(im,p,wrap.clientWidth), k=ph/1920, pg=DATA.pages[String(p)];
      pg.l.forEach((L,ix)=>{
        const ln=ix+1, key=keyOf(rec,p,ln), ks=p+':'+ln;
        if(dis.has(ks)) return;
        const isE=(rec.error_lines||[]).some(x=>String(x)===String(key));
        const isP=(rec.pause_lines||[]).some(x=>String(x)===String(key));
        if(!isE && !isP) return;
        const d=document.createElement('div'); d.className='mask tapable '+(isE?'err':'pau');
        d.style.top=(L[4]*k)+'px'; d.style.height=((L[5]-L[4])*k)+'px';
        const b=document.createElement('button'); b.className='x'; b.textContent='bu xato emas';
        b.onclick=ev=>{ ev.stopPropagation();
          rec._dismissed=(rec._dismissed||[]).concat([ks]);
          persist(rec); d.classList.add('gone'); showReport(rec);
          toast(p+'-bet, '+ln+'-qator hisobdan chiqarildi'); };
        d.appendChild(b); mk.appendChild(d);
      });
    });
  });
  $$('.screen').forEach(e=>e.classList.remove('on')); $('#s-report').classList.add('on');
}
function scopeName(s){ return {page:'1 bet',rub:'1 rub‘',half_juz:'yarim pora',juz:'1 pora'}[s]||s; }

/* ---------- 15. Mening natijalarim ---------- */
function renderResults(){
  const a=load(), el=$('#resultList');
  if(!a.length){ el.innerHTML='<p class="note">Hali saqlangan imtihon yo‘q. «Test / Ustoz» bo‘limida birinchi imtihonni o‘tkazing.</p>'; return; }
  el.innerHTML=a.map((r,i)=>
    '<div class="ritem"><div class="h"><span>'+r.pages[0]+'–'+r.pages[r.pages.length-1]+'-bet · '+scopeName(r.scope)+'</span>'+
    '<span class="pct">'+recAccuracy(r)+'%</span></div>'+
    '<div class="m">'+r.date+' · '+r.juz+'-pora · '+Math.floor(r.duration_sec/60)+':'+String(r.duration_sec%60).padStart(2,'0')+
    ' · xato qator: '+liveLines(r,'error_lines').length+' · pauza: '+liveLines(r,'pause_lines').length+'</div>'+
    '<button class="del" data-i="'+i+'">o‘chirish</button></div>').join('');
  el.querySelectorAll('.del').forEach(b=>b.onclick=()=>{
    const a2=load(); a2.splice(+b.dataset.i,1); localStorage.setItem(KEY,JSON.stringify(a2)); renderResults();
  });
  el.querySelectorAll('.ritem').forEach((d,i)=>d.onclick=e=>{ if(e.target.classList.contains('del'))return; showReport(a[i]); });
}

/* ---------- 15b. Murojaa rejasi: issiqlik xaritasi + kunlik reja ---------- */
function today(){ return new Date().toISOString().slice(0,10); }
function daysBetween(d){
  const a=new Date(d+'T00:00:00'), b=new Date(today()+'T00:00:00');
  return Math.max(0,Math.round((b-a)/86400000));
}
/* har bet bo'yicha tarix */
function pageStats(){
  const st={};
  const recs=load().slice().sort((a,b)=>(a._id||0)-(b._id||0));   // eskisidan yangisiga
  recs.forEach(r=>{
    const dis=new Set(r._dismissed||[]);
    r.pages.forEach(p=>{
      let e=0,u=0;
      (r.error_lines||[]).forEach(k=>{ const ks=kstr(r,k);
        if(ks.split(':')[0]==String(p) && !dis.has(ks)) e++; });
      (r.pause_lines||[]).forEach(k=>{ const ks=kstr(r,k);
        if(ks.split(':')[0]==String(p) && !dis.has(ks)) u++; });
      const o=st[p]||(st[p]={n:0,err:0,pau:0,last:r.date,lastErr:0,lastPau:0});
      o.n++; o.err+=e; o.pau+=u; o.last=r.date; o.lastErr=e; o.lastPau=u;
    });
  });
  return st;
}
function heatClass(o){
  if(!o) return '';
  if(o.lastErr===0) return daysBetween(o.last)>21?'g2':'g';
  return o.lastErr<=2 ? 'y' : 'r';
}
function planScore(p,o){ return o.lastErr*3 + o.lastPau*1 + daysBetween(o.last)*0.5; }
function renderPlan(){
  const st=pageStats(), ks=Object.keys(st).map(Number);
  const pl=$('#planList');
  if(!ks.length){
    pl.innerHTML='<p class="note">Reja imtihon natijalaridan tuziladi. «Test / Ustoz» bo‘limida birinchi imtihonni o‘tkazsangiz, bu yerda kundalik murojaa ro‘yxati paydo bo‘ladi.</p>';
  }else{
    const top=ks.map(p=>({p:p,o:st[p],s:planScore(p,st[p])}))
                .sort((a,b)=>b.s-a.s).slice(0,7);
    pl.innerHTML=top.map(x=>{
      const d=daysBetween(x.o.last);
      const why = x.o.lastErr? (x.o.lastErr+' xato qator')
                 : x.o.lastPau? (x.o.lastPau+' pauza qator') : 'toza o‘qilgan';
      return '<div class="pitem"><div class="pn">'+x.p+'-bet</div>'+
        '<div class="pm">'+why+' · '+(d===0?'bugun':d+' kun oldin')+' · '+x.o.n+' marta sinalgan</div>'+
        '<button class="pb" data-plan="'+x.p+'">Takror</button></div>';
    }).join('')+
    '<p class="note">Ro‘yxat xato qatorlar, pauzalar va oxirgi takrordan o‘tgan kunlarga qarab tuziladi.</p>';
    pl.querySelectorAll('[data-plan]').forEach(b=>b.onclick=()=>{
      S.page=+b.dataset.plan;
      $$('.screen').forEach(e=>e.classList.remove('on'));
      $('#s-page').classList.add('on'); startTakror();
    });
  }
  /* issiqlik xaritasi */
  const h=$('#heat'); h.innerHTML='';
  const frag=document.createDocumentFragment();
  for(let p=1;p<=608;p++){
    const b=document.createElement('button');
    b.className='hc '+heatClass(st[p]); b.dataset.p=p; b.title=p+'-bet';
    frag.appendChild(b);
  }
  h.appendChild(frag);
  const untested=608-ks.length;
  $('#heatInfo').textContent='Sinalgan: '+ks.length+' bet · sinalmagan: '+untested+
    ' bet. Betga teginsangiz tafsiloti chiqadi.';
  $('#heatCard').innerHTML='';
  h.onclick=e=>{
    const b=e.target.closest('.hc'); if(!b) return;
    h.querySelectorAll('.hc.sel').forEach(x=>x.classList.remove('sel'));
    b.classList.add('sel');
    const p=+b.dataset.p, o=st[p];
    $('#heatCard').innerHTML='<div class="card" style="margin-top:8px">'+
      '<b>'+p+'-bet</b> · '+(juzOf(p)+1)+'-pora<br>'+
      (o? ('Oxirgi takror: '+o.last+' ('+daysBetween(o.last)+' kun oldin) · '+o.n+' marta<br>'+
           'Oxirgi natija: '+o.lastErr+' xato qator, '+o.lastPau+' pauza qator<br>'+
           'Jami: '+o.err+' xato, '+o.pau+' pauza')
         : 'Hali sinalmagan.')+
      '<br><button class="pb" style="margin-top:10px" id="heatGo">Shu betni takrorlash</button></div>';
    $('#heatGo').onclick=()=>{ S.page=p;
      $$('.screen').forEach(x=>x.classList.remove('on'));
      $('#s-page').classList.add('on'); startTakror(); };
  };
}

/* ---------- 16. Tarteel ekrani ---------- */
async function startTarteel(){
  const st=$('#micState'), card=$('#micCard'), dot=$('#micDot');
  st.textContent='Mikrofon tekshirilmoqda…'; dot.style.color='#9aa0ab';
  let ok=false, why='';
  try{
    if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('getUserMedia yo‘q');
    const s=await navigator.mediaDevices.getUserMedia({audio:true});
    s.getTracks().forEach(t=>t.stop()); ok=true;
  }catch(e){ why=(e&&e.name)||String(e); }
  st.textContent = ok? 'Mikrofon ochildi' : 'Mikrofon yopiq';
  dot.style.color = ok? '#2f9e5e':'#d9453c';
  card.innerHTML = ok
    ? 'Mikrofon ishlayapti. Ovozdan matnga o‘giruvchi model hali ulanmagan — keyingi bosqichda ulanadi.'
    : 'Bu sahifa himoyalangan ramka ichida ishlayapti, shuning uchun mikrofonga ruxsat berilmaydi (<code>'+why+'</code>).<br><br>'+
      'Shuning uchun hozircha o‘qish dvigateli <b>qo‘l rejimida</b> sinaladi: «Takror» va «Test» bo‘limlarida «To‘g‘ri o‘qidim», «Xato», «Jim» va «Demo» tugmalari ovoz o‘rniga ishlaydi. '+
      'Mantiq, blur, ball va saqlash to‘liq ishlaydi; ovoz ulanganda faqat shu tugmalar o‘rniga haqiqiy so‘zlar keladi.';
  $('#heard').textContent='—';
  const sb=$('#micStart');
  sb.textContent = ASR&&ASR.running ? 'Mikrofonni to‘xtatish'
                 : ASR&&ASR.ready   ? 'Mikrofonni yoqish' : 'Mikrofonni yoqish va modelni yuklash';
  sb.onclick=async()=>{
    if(!window.ASR){ toast('Ovoz moduli yo‘q'); return; }
    if(ASR.running){ ASR.stop(); sb.textContent='Mikrofonni yoqish'; return; }
    sb.disabled=true; sb.textContent='Yuklanmoqda…';
    const ok=await ASR.start();
    sb.disabled=false; sb.textContent= ok? 'Mikrofonni to‘xtatish':'Qayta urinish';
  };
  $('#engine').innerHTML=
    '<div><span>Qur‘on matni</span><b>'+Object.keys(DATA.pages).length+' bet</b></div>'+
    '<div><span>Jami qator</span><b>'+Object.values(DATA.pages).reduce((a,p)=>a+p.l.length,0)+'</b></div>'+
    '<div><span>Solishtirish</span><b>so‘zma-so‘z, 3 so‘z oldinga qarash</b></div>'+
    '<div><span>Luqma</span><b>5 soniya jimlik</b></div>'+
    '<div><span>Pauza belgisi</span><b>6 soniya jimlik</b></div>'+
    '<div><span>Ovoz modeli</span><b>'+((window.ASR&&ASR.model)||'whisper-base-ar-quran (hali yuklanmagan)')+'</b></div>'+
    '<div><span>Oyna</span><b>'+((window.ASR&&ASR.WIN)||10)+' s · har '+(((window.ASR&&ASR.TICK)||1100)/1000)+' s da tanish</b></div>';
}

/* ---------- 16b. Kalibrovka ---------- */
let CALLOG=null;
function setupCal(){ $('#calInfo').textContent=''; $('#calOut').innerHTML=''; $('#calProbeOut').innerHTML=''; }

/* --- 1-qadam: diagnostika --- */
let PROBE=null, PSTOP={stop:false};
function probeTable(rows){
  return '<div class="kv" style="direction:ltr">'+rows.map(r=>{
    const v = r.holat ? '<span style="color:var(--dim)">'+r.holat+'</span>'
            : r.xato ? '<span style="color:var(--bad)">'+r.xato.slice(0,70)+'</span>'
            : r.buzilgan ? '<span style="color:var(--warn)">buzilgan javob ('+r.soz+' so‘z)</span>'
            : '<span style="color:var(--ok)">'+r.soz+' so‘z · '+r.ms+' ms</span>';
    return '<div><span>'+r.variant+'</span><b>'+v+'</b></div>'+
      (r.matn? '<div style="display:block;direction:rtl;text-align:right;font-size:17px;'+
               'line-height:1.9;color:#cfd6dd;border:0;padding:2px 0 8px">'+r.matn.slice(0,160)+'</div>':'');
  }).join('')+'</div>';
}
$('#calProbe').onclick=async()=>{
  const f=$('#calFile').files[0];
  if(!f){ toast('Avval ovoz faylini tanlang'); return; }
  if(!window.ASR){ toast('Ovoz moduli yo‘q'); return; }
  PSTOP={stop:false};
  $('#calProbeOut').innerHTML='<p class="note">Ovoz fayli o‘qilmoqda…</p>';
  let res=null;
  try{
    const buf=await f.arrayBuffer();
    res=await ASR.probe(buf, rows=>{ $('#calProbeOut').innerHTML=probeTable(rows); }, PSTOP);
  }catch(e){ $('#calProbeOut').innerHTML='<p class="note">Xato: '+(e&&e.message||e)+'</p>'; return; }
  PROBE=res;
  const good=res.natijalar.filter(r=>!r.xato && !r.buzilgan && r.soz>=3);
  $('#calProbeOut').innerHTML=
    '<h3>Ovoz fayli</h3>'+
    '<div class="kv"><div><span>Uzunligi</span><b>'+res.pcm.soniya+' s</b></div>'+
      '<div><span>O‘rtacha baland.</span><b>'+res.pcm.rms+'</b></div>'+
      '<div><span>Eng baland</span><b>'+res.pcm.peak+'</b></div>'+
      '<div><span>Mutlaq jim ulush</span><b>'+Math.round(res.pcm.jim_ulush*100)+'%</b></div>'+
      '<div><span>Tanlangan chegara</span><b>'+res.rms_auto+'</b></div>'+
      '<div><span>Sinov bo‘lagi</span><b>'+res.clip_sec+' s</b></div></div>'+
    '<p class="note">Pastdagi tugma — ilova <i>o‘zi eshitgan</i> ovoz. Agar bu yerda qiroatingiz '+
      'toza eshitilmasa, muammo modelda emas, faylni o‘qishda.</p>'+
    '<button class="undo" id="calPlay">▶ Ilova eshitgan ovozni tinglash</button>'+
    '<h3>Variantlar</h3>'+probeTable(res.natijalar)+
    (good.length
      ? '<h3>Tanlash</h3>'+good.map((r,i)=>'<button class="pb" style="margin:0 6px 6px 0" data-pick="'+
          res.natijalar.indexOf(r)+'">'+r.variant+'</button>').join('')+
        '<p class="note">Qaysi variantning matni eng to‘g‘ri bo‘lsa, shuni tanlang — ilova doim o‘shani ishlatadi.</p>'
      : '<p class="note">Hech bir variant toza matn bermadi. Hisobotni saqlab menga yuboring.</p>')+
    '<button class="go" id="calPSave">Diagnostika hisobotini saqlash (JSON)</button>';
  $('#calPlay').onclick=async()=>{
    try{
      const buf=await f.arrayBuffer(); const pcm=await ASR.decode(buf);
      const a=new Audio(URL.createObjectURL(ASR.wav(pcm))); a.controls=true; a.play();
      $('#calPlay').replaceWith(a);
    }catch(e){ toast('Eshittirib bo‘lmadi: '+(e&&e.message||e)); }
  };
  $$('#calProbeOut [data-pick]').forEach(b=>b.onclick=()=>{
    const r=res.natijalar[+b.dataset.pick];
    ASR.use(r.cand); toast(r.variant+' tanlandi'); 
    $$('#calProbeOut [data-pick]').forEach(x=>x.style.background='');
    b.style.background='var(--ok)';
  });
  $('#calPSave').onclick=()=>{
    const out=Object.assign({},res,{natijalar:res.natijalar.map(r=>({
      variant:r.variant, soz:r.soz, ms:r.ms, buzilgan:r.buzilgan, xato:r.xato, matn:r.matn}))});
    const bl=new Blob([JSON.stringify(out,null,1)],{type:'application/json'});
    const a=document.createElement('a'); a.href=URL.createObjectURL(bl);
    a.download='diagnostika-'+new Date().toISOString().slice(0,10)+'.json'; a.click();
  };
};
$('#calRun').onclick=async()=>{
  const f=$('#calFile').files[0];
  if(!f){ toast('Avval ovoz faylini tanlang'); return; }
  if(!window.ASR){ toast('Ovoz moduli yo‘q'); return; }
  const p0=Math.max(1,Math.min(608,parseInt($('#calPage').value,10)||1));
  const n =Math.max(1,Math.min(10,parseInt($('#calN').value,10)||1));
  const pages=range(p0,Math.min(608,p0+n-1));
  const eng=new Engine(scopeWords(pages));
  const heard=[];
  $('#calBar').parentElement.classList.add('on'); $('#calBar').style.width='0%';
  $('#calInfo').textContent='Fayl o‘qilmoqda…'; $('#calOut').innerHTML='';
  let log=null;
  try{
    const buf=await f.arrayBuffer();
    log=await ASR.calibrate(buf,
      ws=>{ ws.forEach(w=>{ heard.push(w); eng.feed(w); }); },
      (pct,txt)=>{ $('#calBar').style.width=pct+'%';
                   $('#calInfo').textContent=pct+'% · '+(txt||'').slice(0,60); });
  }catch(e){ $('#calInfo').textContent='Xato: '+(e&&e.message||e); return; }
  if(!log){ $('#calInfo').textContent='Model yuklanmadi.'; return; }
  $('#calBar').parentElement.classList.remove('on');

  /* noto'g'ri tanilgan so'zlar ro'yxati */
  const miss=[];
  for(let i=0;i<eng.w.length && miss.length<120;i++)
    if(eng.st[i]===2) miss.push({p:eng.w[i].p,ln:eng.w[i].ln,kutilgan:eng.w[i].raw});
  CALLOG=Object.assign({},log,{
    pages:pages, kutilgan_soz:eng.w.length, tanilgan_soz:heard.length,
    togri:eng.ok, xato:eng.bad, foiz:eng.percent(),
    xato_qator:[...eng.errLines], namuna_xatolar:miss.slice(0,40)
  });
  $('#calInfo').textContent='Tayyor.';
  $('#calOut').innerHTML=
    '<div class="big" style="margin-top:12px">'+
      '<div class="stat"><b class="pct">'+eng.percent()+'%</b><span>moslik</span></div>'+
      '<div class="stat"><b>'+log.realtime_factor+'×</b><span>tezlik</span></div>'+
      '<div class="stat"><b>'+log.ms_avg+'</b><span>ms/bo‘lak</span></div>'+
    '</div>'+
    '<div class="card">Model: '+(log.model||'—')+'<br>'+
      'Yozuv: '+log.duration_sec+' s · '+log.segments+' bo‘lak<br>'+
      'Kutilgan so‘z: '+eng.w.length+' · tanilgan: '+heard.length+
      ' · to‘g‘ri: '+eng.ok+' · xato: '+eng.bad+'</div>'+
    '<h3>Mos kelmagan so‘zlar</h3>'+
    '<div class="card" style="direction:rtl;text-align:right;font-size:18px;line-height:2">'+
      (miss.length? miss.slice(0,30).map(m=>m.kutilgan).join(' · ') : '—')+'</div>'+
    '<button class="go" id="calSave">Hisobotni saqlash (JSON)</button>'+
    '<p class="note">Shu faylni menga yuborsangiz, oyna uzunligi, jimlik chegarasi va xato chegarasini '+
      'aynan sizning ovozingizga qarab sozlayman. Faylda faqat raqamlar va tanilgan so‘zlar bo‘ladi, ovoz emas.</p>';
  $('#calSave').onclick=()=>{
    const b=new Blob([JSON.stringify(CALLOG,null,1)],{type:'application/json'});
    const a=document.createElement('a');
    a.href=URL.createObjectURL(b);
    a.download='kalibrovka-'+pages[0]+'-bet-'+new Date().toISOString().slice(0,10)+'.json';
    a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  };
};

/* ---------- 17. Ishga tushirish ---------- */
/* ---- tasvir manbasi: sayt yonida yoki qurilma xotirasida ---- */
async function initSprites(){
  try{
    const r=await fetch('sp/000.webp',{method:'HEAD'});
    if(r.ok){ SP_LOCAL=true; return true; }
  }catch(_){}
  if(window.MushafStore && await MushafStore.ready()) return true;
  $$('.screen').forEach(e=>e.classList.remove('on'));
  $('#s-setup').classList.add('on');
  return false;
}
$('#setRun').onclick=async()=>{
  const f=$('#setFile').files[0];
  if(!f){ toast('Avval mushaf.dat faylini tanlang'); return; }
  $('#setBar').parentElement.classList.add('on');
  $('#setInfo').textContent='Yozilmoqda…';
  try{
    const n=await MushafStore.importDat(f,(pct)=>{ $('#setBar').style.width=pct+'%';
      $('#setInfo').textContent=pct+'%'; });
    $('#setInfo').textContent=n+' ta fayl saqlandi.';
    SPURL.clear();
    go('menu');
    toast('Tayyor — endi internetsiz ham ishlaydi');
  }catch(e){ $('#setInfo').textContent='Xato: '+(e&&e.message||e); }
};

asrAttach();
initSprites();
fetch('data/lines.json').then(r=>r.json()).then(d=>{
  DATA=d; JUZ=d.juz;
  $('#menuFoot').textContent='Abdurahmoniy mushafi · 608 bet · '+
    Object.values(d.pages).reduce((a,p)=>a+p.l.length,0)+' qator';
  updHint();
}).catch(()=>{ $('#menuFoot').textContent='Ma’lumot yuklanmadi.'; });
})();

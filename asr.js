/* Jonli ovoz tanish qatlami — whisper-base-ar-quran (Tarteel AI, Apache-2.0),
   brauzerda transformers.js orqali ishlaydi. Ovoz qurilmadan chiqmaydi.
   Qur'on matniga hech qanday aloqasi yo'q: bu fayl faqat eshitadi. */
(() => {
'use strict';

const CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3/+esm';
/* sinaladigan variantlar: model + aniqlik turi.
   q8 (int8) ba'zi qurilmalarda buziladi va bitta harfni takrorlaydi,
   shuning uchun avval fp32 sinaladi. */
const CANDS = [
  {id:'iqbalaesthetic/Basira',                    dtype:'fp32', dev:'wasm',   name:'Basira · fp32'},
  {id:'iqbalaesthetic/Basira',                    dtype:'fp16', dev:'webgpu', name:'Basira · fp16 · WebGPU'},
  {id:'iqbalaesthetic/Basira',                    dtype:'q8',   dev:'wasm',   name:'Basira · int8'},
  {id:'nael239/tasme3-whisper-base-ar-quran-web', dtype:'q8',   dev:'wasm',   name:'Tasme3 · int8'},
  {id:'Mustanad/whisper-base-ar-quran-onnx',      dtype:'q8',   dev:'wasm',   name:'Mustanad · int8'},
  {id:'Xenova/whisper-base',                      dtype:'fp32', dev:'wasm',   name:'whisper-base (umumiy)'}
];
const PICKKEY='tartil.asr.pick';

const A = {
  ready:false, running:false, pipe:null, model:'',
  ctx:null, stream:null, node:null, src:null,
  seg:[], segLen:0, fed:0, quiet:0, timer:null, busy:false,
  SR:16000,
  WIN:10,            // bitta oynadagi eng uzun ovoz, soniya
  TICK:1100,         // necha millisekundda bir tanish
  RMS:0.008,         // jimlik chegarasi
  onWords:()=>{}, onText:()=>{}, onState:()=>{}
};
window.ASR=A;

function st(s,extra){ A.onState(s,extra||''); }

/* ---- modelni yuklash ---- */
let TF=null;
A.lib = async function(){
  if(TF) return TF;
  TF = await import(/* webpackIgnore: true */ CDN);
  TF.env.allowLocalModels=false;
  return TF;
};
A.gpu = async function(){
  try{ return !!(navigator.gpu && await navigator.gpu.requestAdapter()); }catch(_){ return false; }
};
A.build = async function(c, progress){          // bitta variantni yuklash
  const tf=await A.lib();
  const opt={dtype:c.dtype};
  if(c.dev==='webgpu') opt.device='webgpu';
  opt.progress_callback = p=>{
    if(p && p.status==='progress' && p.total)
      progress && progress(Math.round(p.loaded/p.total*100), p.file||'');
  };
  return await tf.pipeline('automatic-speech-recognition', c.id, opt);
};
A.loadLog=[];
A.load = async function(progress){
  if(A.ready) return true;
  try{ await A.lib(); }
  catch(e){ st('err','Kutubxona yuklanmadi: '+(e&&e.message||e)); return false; }
  const gpu=await A.gpu();
  /* avval ilgari tanlangan variant */
  let list=CANDS.slice();
  try{
    const p=JSON.parse(localStorage.getItem(PICKKEY)||'null');
    if(p) list=[p].concat(list.filter(c=>!(c.id===p.id&&c.dtype===p.dtype&&c.dev===p.dev)));
  }catch(_){}
  A.loadLog=[];
  for(const c of list){
    if(c.dev==='webgpu' && !gpu){ A.loadLog.push({v:c.name,xato:'WebGPU yo‘q'}); continue; }
    try{
      st('load','Yuklanmoqda: '+c.name);
      A.pipe=await A.build(c,progress);
      A.model=c.name; A.cand=c; A.ready=true;
      A.loadLog.push({v:c.name,xato:null});
      st('ready', c.name);
      return true;
    }catch(e){
      const msg=(e&&e.message||String(e)).slice(0,200);
      A.loadLog.push({v:c.name,xato:msg});
      st('load', c.name+' bo‘lmadi: '+msg.slice(0,60));
    }
  }
  st('err','Hech bir model yuklanmadi.');
  return false;
};
A.use = function(c){ try{ localStorage.setItem(PICKKEY,JSON.stringify(c)); }catch(_){}
  A.pipe=null; A.ready=false; A.cand=c; };

/* ---- mikrofon ---- */
A.start = async function(){
  if(A.running) return true;
  if(!A.ready && !(await A.load(A.onProgress))) return false;
  try{
    A.stream = await navigator.mediaDevices.getUserMedia({audio:{
      channelCount:1, echoCancellation:true, noiseSuppression:true, autoGainControl:true}});
  }catch(e){ st('err','Mikrofonga ruxsat berilmadi: '+(e&&e.name||e)); return false; }

  try{ A.ctx = new (window.AudioContext||window.webkitAudioContext)({sampleRate:A.SR}); }
  catch(_){ A.ctx = new (window.AudioContext||window.webkitAudioContext)(); }
  A.SR = A.ctx.sampleRate;
  A.src  = A.ctx.createMediaStreamSource(A.stream);
  A.node = A.ctx.createScriptProcessor(4096,1,1);
  A.seg=[]; A.segLen=0; A.fed=0; A.quiet=0;
  A.node.onaudioprocess = ev=>{
    const d=ev.inputBuffer.getChannelData(0);
    let s=0; for(let i=0;i<d.length;i++) s+=d[i]*d[i];
    const rms=Math.sqrt(s/d.length);
    A.quiet = rms<A.RMS ? A.quiet+d.length/A.SR : 0;
    A.seg.push(new Float32Array(d)); A.segLen+=d.length;
    const max=A.WIN*A.SR;
    while(A.segLen>max){ A.segLen-=A.seg[0].length; A.seg.shift(); A.fed=0; }
  };
  A.src.connect(A.node); A.node.connect(A.ctx.destination);
  A.running=true; st('live','Eshitilmoqda…');
  A.timer=setInterval(tick, A.TICK);
  return true;
};
A.stop = function(){
  clearInterval(A.timer); A.timer=null;
  try{ A.node&&A.node.disconnect(); A.src&&A.src.disconnect(); }catch(_){}
  try{ A.stream&&A.stream.getTracks().forEach(t=>t.stop()); }catch(_){}
  try{ A.ctx&&A.ctx.close(); }catch(_){}
  A.running=false; A.seg=[]; A.segLen=0; A.fed=0;
  st('off','To‘xtatildi');
};

A.say = async function(buf){           // 30 soniyagacha bo'lakni bir marta tanish
  const o={language:'arabic',task:'transcribe',return_timestamps:false};
  if(buf.length > 30*16000) o.chunk_length_s=30;
  const r=await A.pipe(buf,o);
  return ((r&&r.text)||'').trim();
};
/* takrorlanib ketgan (buzilgan) javobni aniqlash */
A.degenerate = function(txt){
  const w=(txt||'').trim().split(/\s+/).filter(Boolean);
  if(w.length<4) return w.length>0 && w.every(x=>x.length<=2);
  const u=new Set(w);
  return u.size<=2 || (u.size/w.length)<0.12;
};
function flat(){
  const out=new Float32Array(A.segLen); let o=0;
  for(const c of A.seg){ out.set(c,o); o+=c.length; }
  return out;
}
const WS=/\s+/;
async function tick(){
  if(!A.running || A.busy) return;
  if(A.segLen < A.SR*0.8) return;
  A.busy=true;
  try{
    const buf=flat();
    const txt=await A.say(buf);
    A.onText(txt);
    const ws=txt? txt.split(WS).filter(Boolean):[];
    const silent = A.quiet>0.7;
    /* oxirgi so'z hali o'zgarishi mumkin — jimlik bo'lmasa uni ushlab turamiz */
    const upto = silent ? ws.length : Math.max(0, ws.length-1);
    if(upto>A.fed){ A.onWords(ws.slice(A.fed,upto)); A.fed=upto; }
    if(silent && ws.length){ A.seg=[]; A.segLen=0; A.fed=0; A.quiet=0; }   // jumla yakunlandi
  }catch(e){ st('err','Tanishda xato: '+(e&&e.message||e)); }
  A.busy=false;
}

/* ---- kalibrovka: tayyor ovoz faylini shu dvigatelning o'zidan o'tkazish ----
   Fayl hech qayerga yuborilmaydi, brauzerning o'zida ishlanadi. */
A.decode = async function(arrayBuf){
  const C = new (window.OfflineAudioContext||window.webkitOfflineAudioContext)(1,1,A.SR||16000);
  let ab;
  try{ ab = await C.decodeAudioData(arrayBuf.slice(0)); }
  catch(e){
    const C2=new (window.AudioContext||window.webkitAudioContext)();
    ab=await C2.decodeAudioData(arrayBuf.slice(0)); C2.close();
  }
  const sr=16000;
  const off=new (window.OfflineAudioContext||window.webkitOfflineAudioContext)(
    1, Math.ceil(ab.duration*sr), sr);
  const src=off.createBufferSource(); src.buffer=ab; src.connect(off.destination); src.start();
  const out=await off.startRendering();
  return out.getChannelData(0);
};
/* jimlik bo'yicha bo'laklarga ajratish */
/* yozuvning o'z shovqin darajasiga qarab chegarani tanlaydi */
function autoRms(pcm, sr){
  const F=Math.round(sr*0.05), v=[];
  for(let i=0;i+F<=pcm.length;i+=F){
    let s=0; for(let j=i;j<i+F;j++) s+=pcm[j]*pcm[j];
    v.push(Math.sqrt(s/F));
  }
  if(!v.length) return A.RMS;
  v.sort((a,b)=>a-b);
  const floor=v[Math.floor(v.length*0.15)], mid=v[Math.floor(v.length*0.6)];
  return Math.max(0.004, Math.min(mid*0.7, floor*3 || 0.008));
}
function segments(pcm, sr, minSil, maxLen, thr){
  const F=Math.round(sr*0.05), segs=[];
  let st=-1, sil=0;
  for(let i=0;i+F<=pcm.length;i+=F){
    let s=0; for(let j=i;j<i+F;j++) s+=pcm[j]*pcm[j];
    const loud=Math.sqrt(s/F)>thr;
    if(loud){ if(st<0) st=i; sil=0; }
    else if(st>=0){
      sil+=F/sr;
      if(sil>=minSil){ segs.push([st,i]); st=-1; sil=0; }
    }
    if(st>=0 && (i-st)/sr>=maxLen){ segs.push([st,i]); st=-1; sil=0; }
  }
  if(st>=0) segs.push([st,pcm.length]);
  return segs;
}
A.stats = function(pcm){
  let peak=0, s=0, zero=0;
  for(let i=0;i<pcm.length;i++){ const v=Math.abs(pcm[i]); if(v>peak) peak=v; s+=pcm[i]*pcm[i]; if(v<1e-6) zero++; }
  return {soniya:+(pcm.length/16000).toFixed(1), rms:+Math.sqrt(s/pcm.length).toFixed(5),
          peak:+peak.toFixed(4), jim_ulush:+(zero/pcm.length).toFixed(3)};
};
/* decode qilingan ovozni qaytarib eshitish uchun WAV */
A.wav = function(pcm){
  const n=pcm.length, b=new ArrayBuffer(44+n*2), v=new DataView(b);
  const w=(o,s)=>{ for(let i=0;i<s.length;i++) v.setUint8(o+i,s.charCodeAt(i)); };
  w(0,'RIFF'); v.setUint32(4,36+n*2,true); w(8,'WAVEfmt '); v.setUint32(16,16,true);
  v.setUint16(20,1,true); v.setUint16(22,1,true); v.setUint32(24,16000,true);
  v.setUint32(28,32000,true); v.setUint16(32,2,true); v.setUint16(34,16,true);
  w(36,'data'); v.setUint32(40,n*2,true);
  for(let i=0;i<n;i++){ let x=Math.max(-1,Math.min(1,pcm[i])); v.setInt16(44+i*2,x*32767,true); }
  return new Blob([b],{type:'audio/wav'});
};
/* variantlarni bitta bo'lakda sinash: qaysi biri haqiqiy matn beradi */
A.probe = async function(arrayBuf, onStep, stopRef){
  const pcm=await A.decode(arrayBuf), sr=16000;
  const thr=autoRms(pcm,sr);
  const segs=segments(pcm,sr,0.55,15,thr);
  let best=null;
  for(const s of segs){ const L=(s[1]-s[0])/sr; if(L>=6 && L<=15){ best=s; break; } }
  if(!best) best=[0, Math.min(pcm.length, 15*sr)];
  const clip=new Float32Array(pcm.subarray(best[0],best[1]));
  const gpu=await A.gpu();
  const out=[];
  for(const c of CANDS){
    if(stopRef && stopRef.stop) break;
    if(c.dev==='webgpu' && !gpu){ out.push({variant:c.name,xato:'WebGPU yo‘q'}); onStep&&onStep(out); continue; }
    const row={variant:c.name, cand:c};
    try{
      onStep && onStep(out.concat([Object.assign({},row,{holat:'yuklanmoqda…'})]));
      const pipe=await A.build(c,(pct)=>{ onStep&&onStep(out.concat([Object.assign({},row,{holat:'yuklanmoqda '+pct+'%'})])); });
      const t0=performance.now();
      const save=A.pipe; A.pipe=pipe;
      let txt=''; try{ txt=await A.say(clip); } finally { A.pipe=save; }
      row.ms=Math.round(performance.now()-t0);
      row.matn=txt; row.buzilgan=A.degenerate(txt);
      row.soz=txt? txt.split(/\s+/).filter(Boolean).length:0;
      if(!row.buzilgan && row.soz>=3 && !A.ready){ A.pipe=pipe; A.cand=c; A.model=c.name; A.ready=true; }
    }catch(e){ row.xato=(e&&e.message||String(e)).slice(0,200); }
    out.push(row); onStep&&onStep(out);
  }
  return {clip_sec:+((best[1]-best[0])/sr).toFixed(1), pcm:A.stats(pcm),
          rms_auto:+thr.toFixed(5), natijalar:out};
};
A.calibrate = async function(arrayBuf, onWords, onProgress){
  if(!A.ready && !(await A.load(A.onProgress))) return null;
  const pcm=await A.decode(arrayBuf), sr=16000;
  const thr=autoRms(pcm,sr);
  const segs=segments(pcm,sr,0.55,A.WIN,thr);
  const log={duration_sec:+(pcm.length/sr).toFixed(1), segments:segs.length,
             model:A.model, variant:A.cand||null, window_sec:A.WIN,
             rms_auto:+thr.toFixed(5), pcm:A.stats(pcm), load_log:A.loadLog,
             items:[], ms:[]};
  for(let i=0;i<segs.length;i++){
    const [a,b]=segs[i], buf=new Float32Array(pcm.subarray(a,b)), t0=performance.now();
    let txt='';
    try{ txt=await A.say(buf); }catch(e){ txt=''; }
    const ms=Math.round(performance.now()-t0);
    log.ms.push(ms);
    const ws=txt? txt.split(/\s+/).filter(Boolean):[];
    log.items.push({t:+(a/sr).toFixed(1), len:+((b-a)/sr).toFixed(1), ms:ms, n:ws.length, text:txt});
    if(ws.length) onWords && onWords(ws);
    onProgress && onProgress(Math.round((i+1)/segs.length*100), txt);
  }
  log.ms_avg=Math.round(log.ms.reduce((x,y)=>x+y,0)/Math.max(1,log.ms.length));
  log.realtime_factor=+(log.ms.reduce((x,y)=>x+y,0)/1000/Math.max(.1,log.duration_sec)).toFixed(2);
  return log;
};
})();

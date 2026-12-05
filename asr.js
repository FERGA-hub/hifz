/* Jonli ovoz tanish qatlami — whisper-base-ar-quran (Tarteel AI, Apache-2.0),
   brauzerda transformers.js orqali ishlaydi. Ovoz qurilmadan chiqmaydi.
   Qur'on matniga hech qanday aloqasi yo'q: bu fayl faqat eshitadi. */
(() => {
'use strict';

const CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3/+esm';
const MODELS = [
  {id:'iqbalaesthetic/Basira',                    name:'Basira (whisper-base-ar-quran)'},
  {id:'nael239/tasme3-whisper-base-ar-quran-web', name:'Tasme3 (whisper-base-ar-quran)'},
  {id:'Mustanad/whisper-base-ar-quran-onnx',      name:'whisper-base-ar-quran ONNX'},
  {id:'Xenova/whisper-base',                      name:'whisper-base (umumiy arabcha)'}
];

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
A.load = async function(progress){
  if(A.ready) return true;
  let tf;
  try{ tf = await import(/* webpackIgnore: true */ CDN); }
  catch(e){ st('err','Kutubxona yuklanmadi: '+(e&&e.message||e)); return false; }
  tf.env.allowLocalModels=false;

  let gpu=false;
  try{ gpu = !!(navigator.gpu && await navigator.gpu.requestAdapter()); }catch(_){}
  const opt = gpu ? {device:'webgpu', dtype:'fp16'} : {dtype:'q8'};

  for(const m of MODELS){
    try{
      st('load','Model yuklanmoqda: '+m.name);
      A.pipe = await tf.pipeline('automatic-speech-recognition', m.id,
        Object.assign({}, opt, {progress_callback: p=>{
          if(p && p.status==='progress' && p.total)
            progress && progress(Math.round(p.loaded/p.total*100), p.file||'');
        }}));
      A.model=m.name; A.ready=true;
      st('ready', m.name+(gpu?' · WebGPU':' · CPU'));
      return true;
    }catch(e){ st('load', m.name+' bo‘lmadi, keyingisi sinalmoqda…'); }
  }
  st('err','Hech bir model yuklanmadi. Internet yoki brauzer qo‘llab-quvvatlamayapti.');
  return false;
};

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
    const r=await A.pipe(buf,{language:'arabic',task:'transcribe',chunk_length_s:A.WIN,
                             return_timestamps:false});
    const txt=((r&&r.text)||'').trim();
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
function segments(pcm, sr, minSil, maxLen){
  const F=Math.round(sr*0.05), segs=[];
  let st=-1, sil=0;
  for(let i=0;i+F<=pcm.length;i+=F){
    let s=0; for(let j=i;j<i+F;j++) s+=pcm[j]*pcm[j];
    const loud=Math.sqrt(s/F)>A.RMS;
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
A.calibrate = async function(arrayBuf, onWords, onProgress){
  if(!A.ready && !(await A.load(A.onProgress))) return null;
  const pcm=await A.decode(arrayBuf), sr=16000;
  const segs=segments(pcm,sr,0.55,A.WIN);
  const log={duration_sec:+(pcm.length/sr).toFixed(1), segments:segs.length,
             model:A.model, window_sec:A.WIN, rms:A.RMS, items:[], ms:[]};
  for(let i=0;i<segs.length;i++){
    const [a,b]=segs[i], buf=pcm.subarray(a,b), t0=performance.now();
    let txt='';
    try{
      const r=await A.pipe(buf,{language:'arabic',task:'transcribe',
                                chunk_length_s:A.WIN,return_timestamps:false});
      txt=((r&&r.text)||'').trim();
    }catch(e){ txt='';}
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

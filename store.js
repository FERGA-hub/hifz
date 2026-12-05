/* Mushaf tasvirlari uchun qurilma xotirasi (IndexedDB).
   Tasvirlar saytda saqlanmaydi — foydalanuvchi o'z nusxasini bir marta yuklaydi. */
(() => {
'use strict';
const DB='mushaf', ST='sp', VER=1, NEED=152;
let dbp=null;
function open(){
  if(dbp) return dbp;
  dbp=new Promise((res,rej)=>{
    const r=indexedDB.open(DB,VER);
    r.onupgradeneeded=()=>{ const d=r.result; if(!d.objectStoreNames.contains(ST)) d.createObjectStore(ST); };
    r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error);
  });
  return dbp;
}
async function tx(mode){ const d=await open(); return d.transaction(ST,mode).objectStore(ST); }
const Store={
  NEED:NEED,
  async count(){ try{ const s=await tx('readonly');
    return await new Promise((res,rej)=>{ const q=s.count(); q.onsuccess=()=>res(q.result); q.onerror=()=>rej(q.error); });
  }catch(_){ return 0; } },
  async ready(){ return (await Store.count())>=NEED; },
  async get(name){ try{ const s=await tx('readonly');
    return await new Promise((res,rej)=>{ const q=s.get(name); q.onsuccess=()=>res(q.result||null); q.onerror=()=>rej(q.error); });
  }catch(_){ return null; } },
  async put(name,blob){ const s=await tx('readwrite');
    return new Promise((res,rej)=>{ const q=s.put(blob,name); q.onsuccess=()=>res(); q.onerror=()=>rej(q.error); }); },
  async clear(){ const s=await tx('readwrite');
    return new Promise((res,rej)=>{ const q=s.clear(); q.onsuccess=()=>res(); q.onerror=()=>rej(q.error); }); },

  /* mushaf.dat: "MSHF1" + uint32(headerLen) + JSON header + baytlar */
  async importDat(file, onProgress){
    const head=await file.slice(0,9).arrayBuffer();
    const magic=new TextDecoder().decode(new Uint8Array(head,0,5));
    if(magic!=='MSHF1') throw new Error('Bu mushaf.dat fayli emas');
    const hlen=new DataView(head).getUint32(5,true);
    const hj=JSON.parse(new TextDecoder().decode(await file.slice(9,9+hlen).arrayBuffer()));
    const base=9+hlen, files=hj.files||[];
    if(!files.length) throw new Error('Fayl bo‘sh');
    await Store.clear();
    for(let i=0;i<files.length;i++){
      const f=files[i];
      await Store.put(f.n, file.slice(base+f.o, base+f.o+f.l, 'image/webp'));
      if(onProgress) onProgress(Math.round((i+1)/files.length*100), f.n);
    }
    return files.length;
  }
};
window.MushafStore=Store;
})();

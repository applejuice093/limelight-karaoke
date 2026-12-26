// Limelight auto pipeline: drop song -> cache / LRCLIB / Whisper -> play -> mic
const $=id=>document.getElementById(id);const LL=window.LL;
const toast=window.toast=(m,ms=4000)=>{const t=$('toast');t.textContent=m;t.hidden=false;clearTimeout(t._h);t._h=setTimeout(()=>t.hidden=true,ms)};
const status=(title,sub='',pct=null)=>{const s=$('status');if(title==null){s.hidden=true;return}s.hidden=false;$('stTitle').textContent=title;$('stSub').textContent=sub;
  const b=$('stBar').parentElement;b.classList.toggle('indet',pct==null);if(pct!=null)$('stBar').style.width=pct+'%'};
// IndexedDB cache
const db=new Promise((res,rej)=>{const r=indexedDB.open('limelight',1);r.onupgradeneeded=()=>r.result.createObjectStore('lyrics');r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
const idb=async(mode,fn)=>{const d=await db;return new Promise((res,rej)=>{const q=fn(d.transaction('lyrics',mode).objectStore('lyrics'));q.onsuccess=()=>res(q.result);q.onerror=()=>rej(q.error)})};
const cacheGet=k=>idb('readonly',s=>s.get(k)).catch(()=>null),cachePut=(k,v)=>idb('readwrite',s=>s.put(v,k)).catch(()=>{});
async function fileKey(f){const head=await f.slice(0,262144).arrayBuffer();const h=await crypto.subtle.digest('SHA-256',head);return [...new Uint8Array(h)].slice(0,12).map(b=>b.toString(16).padStart(2,'0')).join('')+':'+f.size}
// ID3v2 tags
async function id3(f){try{const b=new Uint8Array(await f.slice(0,131072).arrayBuffer());if(String.fromCharCode(...b.slice(0,3))!=='ID3')return{};
  const v=b[3],size=((b[6]<<21)|(b[7]<<14)|(b[8]<<7)|b[9])+10;let p=10;const out={};
  if(b[5]&0x40)p+=v===4?((b[10]<<21)|(b[11]<<14)|(b[12]<<7)|b[13]):4+((b[10]<<24)|(b[11]<<16)|(b[12]<<8)|b[13]);
  while(p+10<=size&&p+10<b.length){const id=String.fromCharCode(...b.slice(p,p+4));if(!/^[A-Z0-9]{4}$/.test(id))break;
    const n=v===4?(b[p+4]<<21)|(b[p+5]<<14)|(b[p+6]<<7)|b[p+7]:(b[p+4]<<24)|(b[p+5]<<16)|(b[p+6]<<8)|b[p+7];
    if(id==='TIT2'||id==='TPE1'){const enc=b[p+10],raw=b.slice(p+11,p+10+n);let s;
      // enc 1 is UTF-16 with a byte-order mark, which can be either endianness
      // (FE FF = big-endian); enc 2 is BOM-less UTF-16BE.
      if(enc===1||enc===2)s=new TextDecoder(enc===2||(raw[0]===0xFE&&raw[1]===0xFF)?'utf-16be':'utf-16le').decode(raw);else s=new TextDecoder(enc===3?'utf-8':'latin1').decode(raw);
      // ID3v2.4 separates multiple values with NUL ("Artist A\0Artist B"); use the
      // first one rather than gluing them together into a name LRCLIB can't find.
      out[id==='TIT2'?'title':'artist']=s.split('\0').map(x=>x.trim()).find(Boolean)||''}p+=10+n}return out}catch{return{}}}
function guessMeta(f,tags){let title=tags.title,artist=tags.artist;
  // Also look at the filename when only the artist tag is missing, so "Artist - Title.mp3"
  // with a title-only ID3 tag still gives LRCLIB an artist to search with.
  if(!title||!artist){const base=f.name.replace(/\.[^.]+$/,'').replace(/[_]+/g,' ').replace(/\(.*?(official|lyrics?|audio|video|hd).*?\)|\[.*?\]/gi,'').trim()
    // Ripped albums prefix a track number ("03 - Artist - Title", "07. Title");
    // drop it so it isn't taken as the artist. "99 Luftballons" has no separator and stays.
    .replace(/^\d{1,3}\s*(?:[.)]\s*|\s-\s)/,'');
  const m=base.split(/\s+-\s+/);if(m.length>1){artist=artist||m[0].trim();title=title||m.slice(1).join(' - ').trim()}else title=title||base}return{title,artist}}
async function lrclib(meta,dur){const q=new URLSearchParams({track_name:meta.title});if(meta.artist)q.set('artist_name',meta.artist);
  for(const url of ['https://lrclib.net/api/search?'+q,'https://lrclib.net/api/search?q='+encodeURIComponent((meta.artist||'')+' '+meta.title)]){
    try{const r=await fetch(url,{signal:AbortSignal.timeout?AbortSignal.timeout(8000):undefined});if(!r.ok)continue;const list=(await r.json()).filter(x=>x.syncedLyrics&&(!dur||Math.abs(x.duration-dur)<6));
      if(list.length){list.sort((a,b)=>Math.abs(a.duration-dur)-Math.abs(b.duration-dur));return list[0]}}catch{}}return null}
// decode -> 16k mono, vocal-focused (mid channel, band-pass 120–5000 Hz)
async function prepAudio(f){const ab=await f.arrayBuffer();const tmp=new AudioContext();let buf;
  // Close the context even when decoding fails; otherwise every undecodable
  // file leaks an AudioContext, and browsers limit how many can be open.
  try{buf=await tmp.decodeAudioData(ab)}finally{tmp.close().catch(()=>{})}
  const sr=16000,off=new OfflineAudioContext(1,Math.ceil(buf.duration*sr),sr);const s=off.createBufferSource();s.buffer=buf;
  const hp=off.createBiquadFilter();hp.type='highpass';hp.frequency.value=120;const lp=off.createBiquadFilter();lp.type='lowpass';lp.frequency.value=5000;
  s.connect(hp);hp.connect(lp);lp.connect(off.destination);s.start();const r=await off.startRendering();
  const d=r.getChannelData(0);let m=0;for(let i=0;i<d.length;i++)m=Math.max(m,Math.abs(d[i]));if(m>0)for(let i=0;i<d.length;i++)d[i]/=m;return{pcm:d,duration:buf.duration}}
// words -> lines
function buildLines(chunks){const words=[];chunks.forEach(c=>{const w={w:c.text.trim(),t:c.timestamp[0],e:c.timestamp[1]??c.timestamp[0]+.3};const prev=words[words.length-1];
    if(prev&&w.w&&!/^\s/.test(c.text)&&/^[\w'-]/.test(w.w)){prev.w+=w.w;prev.e=w.e}else words.push(w)});const _w=words.splice(0).filter(w=>w.w&&!/^\[.*\]$|^\(.*\)$/.test(w.w));
  words.push(..._w);const lines=[];let curL=[];const push=()=>{if(curL.length)lines.push({t:curL[0].t,text:curL.map(x=>x.w).join(' '),words:curL});curL=[]};
  words.forEach((w,i)=>{const prev=curL[curL.length-1];if(prev&&(w.t-prev.e>0.9||curL.length>=9||(curL.length>=4&&/[.,!?;]$/.test(prev.w))))push();curL.push(w)});push();return lines}
// Each request carries an id that the worker echoes back, so a result for a
// song that was replaced mid-transcription is never handed to the next one.
let worker,jobId=0,pending=null;function whisper(pcm,model){return new Promise((res,rej)=>{worker=worker||new Worker('worker.js',{type:'module'});
  const id=++jobId;if(pending)pending(new Error('superseded'));pending=rej;
  worker.onmessage=({data:m})=>{if(m.id!==id)return;if(m.type==='done'||m.type==='error')pending=null;if(m.type==='dl')status('Downloading speech model','One-time download, cached by your browser afterwards',m.total?Math.round(m.loaded/m.total*100):null);
    else if(m.type==='run')status('Listening to the song…','Whisper is transcribing in your browser — no uploads');else if(m.type==='done')res(m.chunks);else if(m.type==='error')rej(new Error(m.message))};
  worker.postMessage({audio:pcm,model,id})})}
let current=null;
// Set when the user supplies lyrics (file or paste) while a lookup/transcription
// for the same song is still running; that run then leaves the stage alone.
let held=null;
async function auto(f,force=false){current=f;held=null;const key=await fileKey(f);const meta=guessMeta(f,await id3(f));
  // Another song may be dropped while this one is still being processed; from
  // then on this run must not touch the stage (lyrics, title, status, toasts).
  const stale=()=>current!==f||held===f;if(stale())return;
  $('trackName').textContent=meta.artist?`${meta.artist} — ${meta.title}`:meta.title;
  const go=()=>{status(null);LL.play();setTimeout(()=>LL.enableMic(),600)};
  if(!force){const c=await cacheGet(key);if(stale())return;if(c){apply(c);toast('Loaded lyrics from cache');return go()}}
  status('Preparing audio','Decoding and isolating the vocal band');let prep;try{prep=await prepAudio(f)}catch(e){if(stale())return;status(null);toast('Could not decode audio: '+e.message);return}
  if(stale())return;
  if(!force&&$('useLrclib').checked){status('Looking up lyrics','Searching LRCLIB for “'+meta.title+'”');const hit=await lrclib(meta,prep.duration);
    if(hit){const c={kind:'lrc',lrc:hit.syncedLyrics,src:`LRCLIB · ${hit.artistName} — ${hit.trackName}`};await cachePut(key,c);if(stale())return;apply(c);toast('Synced lyrics found on LRCLIB');return go()}
    if(stale())return}
  try{const chunks=await whisper(prep.pcm,$('model').value);const lines=buildLines(chunks);
    if(stale())return;
    if(!lines.length){status(null);toast('No vocals detected — playing instrumental');return go()}
    const c={kind:'words',lines,src:'Whisper transcription'};await cachePut(key,c);if(stale())return;apply(c);toast('Lyrics transcribed — word timing is automatic');go()}
  catch(e){if(stale())return;console.warn(e);status(null);toast('Transcription failed: '+e.message,7000);go()}}
function apply(c){if(c.kind==='lrc')LL.setLyrics(c.lrc);else LL.setLines(c.lines)}
// LLcancel adopts f as the current song without a lookup (its lyrics were supplied).
window.LLauto=f=>auto(f);window.LLcancel=f=>{current=f;status(null)};
window.LLholdLyrics=()=>{held=current;status(null)};window.LLprep=prepAudio;window.LLbuild=buildLines;
$('retranscribe').onclick=()=>current?auto(current,true):toast('Drop a song first');
$('exportLrc').onclick=()=>LL.lines.some(l=>l.t!=null)?LL.exportLrc():toast('No timed lyrics');
if(location.protocol==='file:')toast('Tip: serve over http(s) for auto-lyrics & mic — e.g. python3 -m http.server',8000);

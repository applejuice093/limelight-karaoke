import {pipeline,env} from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.1';
env.allowLocalModels=false;
let asr,cur;
// Jobs run one at a time (a second song dropped mid-transcription waits for
// the first), and every message carries the job id so the page can ignore
// results for songs it no longer shows.
let queue=Promise.resolve();
self.onmessage=({data})=>{queue=queue.then(()=>run(data))};
async function run(data){const id=data.id;try{
  if(!asr||cur!==data.model){const files={};asr=null;
    // cur is only set once the model loaded, so a failed download (e.g. offline)
    // is retried next time instead of silently reusing the previous model.
    asr=await pipeline('automatic-speech-recognition',data.model,{dtype:{encoder_model:'fp32',decoder_model_merged:'q8'},device:'wasm',
      progress_callback:p=>{if(p.status==='progress'){files[p.file]=[p.loaded,p.total];let l=0,t=0;for(const k in files){l+=files[k][0];t+=files[k][1]}self.postMessage({type:'dl',loaded:l,total:t,id})}}});cur=data.model}
  self.postMessage({type:'run',id});
  const out=await asr(data.audio,{return_timestamps:'word',chunk_length_s:30,stride_length_s:5});
  self.postMessage({type:'done',chunks:out.chunks||[],text:out.text,id});
}catch(e){self.postMessage({type:'error',message:String(e&&e.message||e),id})}}

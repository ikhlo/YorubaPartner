const MIME='audio/mpeg';

function awaitMediaEvent(target, event, signal, start) {
 return new Promise((resolve,reject)=>{
  signal.throwIfAborted();
  function finish(error){
   target.removeEventListener(event,done);
   target.removeEventListener('error',failed);
   signal.removeEventListener('abort',aborted);
   error?reject(error):resolve();
  }
  function done(){finish()}
  function failed(){finish(new Error('Le navigateur ne peut pas lire ce flux audio.'))}
  function aborted(){finish(signal.reason)}
  target.addEventListener(event,done,{once:true});
  target.addEventListener('error',failed,{once:true});
  signal.addEventListener('abort',aborted,{once:true});
  try{start()}catch(error){finish(error)}
 });
}

// Retain the original MP3 for replay, including on browsers that buffer it first.
export async function readSpeech(response, signal, prepare, play) {
 if(!response.body||!globalThis.MediaSource?.isTypeSupported(MIME)){
  const blob=await response.blob();
  return {blob,streaming:false};
 }
 const source=new MediaSource();
 const chunks=[];
 let buffer;
 try{
  await awaitMediaEvent(source,'sourceopen',AbortSignal.any([signal,AbortSignal.timeout(1000)]),
   ()=>prepare(URL.createObjectURL(source)));
  buffer=source.addSourceBuffer(MIME);
 }catch{signal.throwIfAborted()}
 const reader=response.body.getReader();
 let started=false;
 try{
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   if(!value.byteLength)continue;
   chunks.push(value);
   if(buffer){
    try{
     await awaitMediaEvent(buffer,'updateend',signal,()=>buffer.appendBuffer(value));
     if(!started){started=true;play()}
    }catch{
     signal.throwIfAborted();
     buffer=null;
    }
   }
  }
  if(buffer&&started&&source.readyState==='open')source.endOfStream();
  return {blob:new Blob(chunks,{type:MIME}),streaming:Boolean(buffer&&started)};
 }finally{
  reader.cancel().catch(()=>{});
 }
}

/* Local Kokoro 1.0 inference through the unmodified Sherpa-ONNX 1.13.8 runtime. */
let engine;
let activeId;
const base = '/vendor/sherpa/';
const progress = message => self.postMessage({id:activeId,type:'progress',message});

importScripts('/model-resource-store.js');
const resources = new ChunkedModelResourceStore('say-less-voice-chunks-v1-kokoro-v1-sherpa-1.13.8', 'say-less-kokoro-v1-sherpa-1.13.8', 16 * 1024 * 1024, globalThis.SPLIT_MODEL_RESOURCES || {});
let cacheWarning;
async function asset(name) {
  const result = await resources.load(base + name);
  if (!result.cached) cacheWarning = 'Audio played, but the voice could not be saved for offline use. Free some browser storage and reload to retry.';
  return result.bytes;
}

async function initialize() {
  if (engine) return;
  progress('Loading local Mandarin voice · first use downloads about 394 MB…');
  let data=await asset('sherpa-onnx-wasm-main-tts.data');
  const wasm=await asset('sherpa-onnx-wasm-main-tts.wasm');
  progress('Starting the Mandarin voice on this device…');
  await new Promise((resolve,reject)=>{
    self.Module={
      locateFile:path=>base+path,
      wasmBinary:wasm,
      getPreloadedPackage:()=>data,
      print:()=>{},
      printErr:()=>{},
      onAbort:()=>reject(Error('The voice could not start. This device may not have enough memory.')),
      onRuntimeInitialized:()=>{
        try { engine=createOfflineTts(self.Module); data=null; resolve(); }
        catch(error) { reject(error); }
      },
    };
    importScripts(base+'sherpa-onnx-tts.js');
    importScripts(base+'sherpa-onnx-wasm-main-tts.js');
  });
}

self.onmessage=async({data:{id,text,slow}})=>{
  activeId=id;
  try {
    await initialize();
    progress('Making Mandarin audio on this device…');
    // The upstream v1.0 speaker table maps 45 to zf_xiaobei, a Mandarin voice.
    const audio=engine.generate({text,sid:45,speed:slow?0.72:1});
    const samples=audio.samples;
    if (!samples?.length) throw Error('No speech was generated for this phrase.');
    self.postMessage({id,type:'result',result:{samples,sampleRate:engine.sampleRate,cacheWarning}},[samples.buffer]);
  } catch(error) { self.postMessage({id,type:'error',message:error.message || 'Local speech failed.'}); }
};

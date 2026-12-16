/// <reference lib="webworker" />
import { pipeline, env } from '@huggingface/transformers';
import { analyzeTranslation, type Dictionary } from '../word-analysis';
import { words } from '../content';
import { TranslationModelCache } from '../translation-model-cache';

env.allowRemoteModels=false;
env.allowLocalModels=true;
env.localModelPath='/models/';
env.useBrowserCache=true;
if (Object.keys(__SPLIT_MODEL_RESOURCES__).length) {
  const resources = new ChunkedModelResourceStore('say-less-translation-parts-v1', 'transformers-cache', 16 * 1024 * 1024, __SPLIT_MODEL_RESOURCES__);
  env.useCustomCache = true;
  env.customCache = new TranslationModelCache(resources, new Set(Object.keys(__SPLIT_MODEL_RESOURCES__)));
}
if (env.backends.onnx.wasm) env.backends.onnx.wasm.numThreads=1;
// The library's generated pipeline union exceeds TypeScript's representable size.
// Keep the supported translation call shape at this adapter boundary.
type Translator = (text: string, options: {max_new_tokens:number;num_beams:number}) => Promise<{translation_text:string}[]>;
const createTranslator=pipeline as unknown as (task:'translation',model:string,options:{device:'wasm';dtype:'q8';progress_callback:(event:{status:string;progress:number;file?:string})=>void})=>Promise<Translator>;
let translator: Translator | undefined;
let dictionary: Dictionary | undefined;
const scope=self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage=async ({data:{id,english}}) => {
  const progress=(message: string)=>scope.postMessage({id,type:'progress',message});
  try {
    if (!translator) {
      progress('Loading local translator · first use downloads about 120 MB…');
      translator=await createTranslator('translation','opus-mt-en-zh',{
        device:'wasm',dtype:'q8',
        progress_callback:event=>{
          if (event.status==='progress') progress(`Loading translator · ${Math.round(event.progress)}% of ${event.file?.endsWith('.onnx')?'model file':'language file'}`);
        },
      });
    }
    if (!dictionary) {
      progress('Loading word meanings…');
      let cache: Cache | undefined;
      try { cache=await caches.open('say-less-dictionary-v1'); } catch { /* Private browsing may disable persistent cache. */ }
      let response=await cache?.match('/data/cedict.json');
      if (!response) { response=await fetch('/data/cedict.json'); if(!response.ok) throw Error('Word meanings could not load.'); try { await cache?.put('/data/cedict.json',response.clone()); } catch { /* Still usable without persistence. */ } }
      dictionary=await response.json() as Dictionary;
    }
    progress('Translating on this device…');
    const output=await translator(`>>cmn_Hans<< ${english}`,{max_new_tokens:96,num_beams:3});
    const item=output[0];
    const text=item?.translation_text?.trim();
    if (!text) throw Error('No translation was produced. Try rewording the phrase.');
    scope.postMessage({id,type:'result',result:analyzeTranslation(text,dictionary,words)});
  } catch (error) {
    scope.postMessage({id,type:'error',message:error instanceof Error?error.message:'Local translation failed.'});
  }
};

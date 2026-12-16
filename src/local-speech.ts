import type { SpeechPlayer, Progress, SpeechPlayback } from './domain';
import { WorkerClient } from './worker-client';
interface SpeechAudio extends SpeechPlayback { samples: Float32Array; sampleRate: number }

/** Concrete implementation: worker synthesis, then Web Audio playback. No system voice. */
export class LocalSpeechPlayer implements SpeechPlayer {
  private client = new WorkerClient(()=>new Worker(__SPEECH_WORKER_URL__));
  private context?: AudioContext;
  private source?: AudioBufferSourceNode;
  private finish?: () => void;
  private generation=0;
  private clips=new Map<string,SpeechAudio>();
  stop() {
    this.generation++;
    this.source?.stop(); this.source=undefined;
    this.finish?.(); this.finish=undefined;
    if (this.client.busy) this.client.cancel();
  }
  async speak(text: string, slow: boolean, progress?: Progress) {
    this.stop(); const id=this.generation;
    // Resume immediately inside the click handler, before awaiting inference (mobile autoplay).
    this.context ??= new AudioContext();
    await this.context.resume();
    const key=`${slow}:${text}`;
    const audio=this.clips.get(key) ?? await this.client.run<SpeechAudio>({text,slow},progress);
    if(id!==this.generation) return {};
    this.clips.set(key,audio);
    if(this.clips.size>24) this.clips.delete(this.clips.keys().next().value!);
    const buffer=this.context.createBuffer(1,audio.samples.length,audio.sampleRate);
    buffer.getChannelData(0).set(audio.samples);
    const source=this.context.createBufferSource(); this.source=source;
    source.buffer=buffer; source.connect(this.context.destination);
    progress?.('Playing Mandarin audio…');
    await new Promise<void>(resolve=>{
      let done=false;
      const finish=()=>{ if(done)return; done=true; source.disconnect(); if(this.source===source)this.source=undefined; this.finish=undefined; resolve(); };
      this.finish=finish; source.onended=finish; source.start();
    });
    return {cacheWarning:audio.cacheWarning};
  }
}

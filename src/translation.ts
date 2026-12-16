import type { TranslationEngine, Translation, Progress } from './domain';
import { WorkerClient } from './worker-client';

/** Concrete implementation: local OPUS-MT, pinyin-pro and CC-CEDICT in one worker. */
export class LocalTranslationEngine implements TranslationEngine {
  private client = new WorkerClient(() => new Worker(new URL('./workers/translation-worker.ts',import.meta.url),{type:'module'}));
  translate(english: string, progress?: Progress) {
    if (!english.trim() || english.length > 160) return Promise.reject(Error('Enter a short English phrase, up to 160 characters.'));
    return this.client.run<Translation>({english:english.trim()},progress);
  }
  cancel() { this.client.cancel(); }
}

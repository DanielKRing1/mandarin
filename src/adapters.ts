import { emptyData, type LearningData, type LearningStore, type Phrase } from './domain';

/** Adapter: browser-local saved phrases and recall state. No account or server. */
export class LocalLearningStore implements LearningStore {
  constructor(private key = 'say-less.learning.v1') {}
  read(): LearningData {
    try {
      const raw = JSON.parse(localStorage.getItem(this.key) ?? 'null');
      if (raw?.version !== 1) return emptyData();
      const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : [];
      const data = emptyData(); data.saved = strings(raw.saved); data.seen = strings(raw.seen);
      data.custom = Array.isArray(raw.custom) ? raw.custom.filter((p: Phrase) => p && typeof p.id === 'string' && typeof p.english === 'string' && typeof p.context === 'string' && ['Drama','Mood','Roasts','Reactions'].includes(p.category) && Array.isArray(p.words) && p.words.length >= 1 && p.words.length <= 12 && p.words.every(w => typeof w === 'string')) : [];
      data.vocabulary = Array.isArray(raw.vocabulary) ? raw.vocabulary.filter((w: unknown) => w && typeof w === 'object' && ['id','pinyin','text','meaning'].every(k => typeof (w as Record<string,unknown>)[k] === 'string')) : [];
      for (const [id,value] of Object.entries(raw.recall ?? {})) {
        const r = value as {due:number;streak:number;attempts:number};
        if (r && [r.due,r.streak,r.attempts].every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0)) data.recall[id] = r;
      }
      return data;
    } catch { return emptyData(); }
  }
  write(data: LearningData) { try { localStorage.setItem(this.key, JSON.stringify(data)); return true; } catch { return false; } }
}


import type { Category } from './domain';

/** Model: the current learning view, separate from long-lived saved learning data. */
export interface StudyPosition {
  tab: 'discover' | 'saved' | 'words'; category: 'All' | Category;
  index: number; slow: boolean; query: string; savedWordsOnly: boolean; scrollY: number;
}

/** Adapter: per-tab place survives an update without moving other open tabs. */
export class BrowserStudyPosition {
  private key = 'say-less.study-position.v1';
  save(position: StudyPosition) { sessionStorage.setItem(this.key, JSON.stringify(position)); }
  read(): StudyPosition | undefined {
    try {
      const p = JSON.parse(sessionStorage.getItem(this.key) ?? 'null');
      if (!p || !['discover','saved','words'].includes(p.tab) || !['All','Mood','Drama','Roasts','Reactions'].includes(p.category)
        || !Number.isSafeInteger(p.index) || p.index < 0 || typeof p.slow !== 'boolean' || typeof p.query !== 'string'
        || typeof p.savedWordsOnly !== 'boolean' || !Number.isFinite(p.scrollY) || p.scrollY < 0) return;
      return p;
    } catch { return; }
  }
}

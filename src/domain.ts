/** Models/entities: IDs identify vocabulary meanings and phrases, never just pinyin. */
export interface Word { id: string; pinyin: string; text: string; meaning: string }
export type Category = 'Drama' | 'Mood' | 'Roasts' | 'Reactions';
export interface Phrase { id: string; words: string[]; english: string; context: string; category: Category; custom?: boolean; translated?: boolean; text?: string }
export interface Recall { due: number; streak: number; attempts: number }
export interface LearningData { version: 1; saved: string[]; seen: string[]; recall: Record<string, Recall>; custom: Phrase[]; vocabulary: Word[] }
export const emptyData = (): LearningData => ({ version: 1, saved: [], seen: [], recall: {}, custom: [], vocabulary: [] });
export interface Translation { text: string; words: Word[] }
export type Progress = (message: string) => void;
export interface ModelResource { bytes: ArrayBuffer; cached: boolean }
export interface ModelResourceStore { load(url: string): Promise<ModelResource> }
export interface ModelPart { url: string; bytes: number; sha256: string }
export interface SplitModelResource { bytes: number; sha256: string; chunks: ModelPart[] }
export interface SpeechPlayback { cacheWarning?: string }

/** Replaceable capability contracts. Browser APIs stay in their adapters. */
export interface LearningStore { read(): LearningData; write(data: LearningData): boolean }
export interface SpeechPlayer { speak(text: string, slow: boolean, progress?: Progress): Promise<SpeechPlayback>; stop(): void }
export interface TranslationEngine { translate(english: string, progress?: Progress): Promise<Translation>; cancel(): void }

/** Service: coordinates persisted learning state; no browser or UI dependency. */
export class LearningSession {
  data: LearningData;
  persisted = true;
  constructor(private store: LearningStore, readonly starter: readonly Phrase[], readonly words: readonly Word[]) { this.data = store.read(); }
  get phrases(): Phrase[] { return [...this.starter, ...this.data.custom]; }
  get vocabulary(): Map<string, Word> { return new Map([...this.words, ...this.data.vocabulary].map(word => [word.id, word])); }
  private save() { this.persisted = this.store.write(this.data); }
  checkpoint() { this.save(); if (!this.persisted) throw Error('Your learning progress could not be saved. The update will not restart this page.'); }
  toggleSaved(id: string) { this.data.saved = this.data.saved.includes(id) ? this.data.saved.filter(x => x !== id) : [...this.data.saved, id]; this.save(); }
  markSeen(id: string) { if (!this.data.seen.includes(id)) { this.data.seen.push(id); this.save(); } }
  add(phrase: Phrase) {
    if (!phrase.english.trim() || phrase.words.length < 2 || phrase.words.length > 10 || phrase.words.some(id => !this.vocabulary.has(id))) throw Error('Choose 2–10 words and add an English meaning.');
    this.data.custom.push({ ...phrase, custom: true }); this.data.saved.push(phrase.id); this.save();
  }
  addTranslation(id: string, english: string, translation: Translation) {
    if (!english.trim() || !translation.text.trim() || translation.words.length < 1 || translation.words.length > 12) throw Error('Try a shorter phrase: up to 12 Mandarin word chunks.');
    const vocabulary = this.vocabulary;
    const ids = translation.words.map(word => {
      const existing = [...vocabulary.values()].find(w => w.text === word.text && w.pinyin.replaceAll(' ','') === word.pinyin.replaceAll(' ',''));
      if (existing) return existing.id;
      if (!vocabulary.has(word.id)) { vocabulary.set(word.id,word); this.data.vocabulary.push(word); }
      return word.id;
    });
    this.data.custom.push({id,english,words:ids,text:translation.text,category:'Mood',custom:true,translated:true,context:'Local machine translation · unreviewed. Slang and jokes may translate literally.'});
    this.data.saved.push(id); this.save();
  }
  occurrences(wordId: string, savedOnly = false): Phrase[] { return this.phrases.filter(p => (!savedOnly || this.data.saved.includes(p.id)) && p.words.includes(wordId)); }
  due(now: number): Phrase[] { return this.phrases.filter(p => this.data.saved.includes(p.id) && (this.data.recall[p.id]?.due ?? 0) <= now); }
  review(id: string, remembered: boolean, now: number) {
    const old = this.data.recall[id]; const streak = remembered ? (old?.streak ?? 0) + 1 : 0;
    const delay = remembered ? [1,3,7,14,30][Math.min(streak-1,4)]! * 86400000 : 60000;
    this.data.recall[id] = { due: now+delay, streak, attempts: (old?.attempts ?? 0)+1 }; this.save();
  }
  speech(phrase: Phrase) { return phrase.text ?? phrase.words.map(id => this.vocabulary.get(id)!.text).join(''); }
}

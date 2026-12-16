import { pinyin, convert } from 'pinyin-pro';
import type { Translation, Word } from './domain';

export type Dictionary = Record<string, [string,string][]>;
const normalize = (s: string) => s.toLowerCase().replaceAll(' ','').replaceAll('u:','ü');

/** Pure transformation: Chinese stays internal; the learner sees pinyin and glosses. */
export function analyzeTranslation(text: string, dictionary: Dictionary, known: readonly Word[]): Translation {
  // Character offsets keep polyphonic readings from whole-phrase analysis.
  const characters = pinyin(text,{type:'all',toneSandhi:false});
  const pronunciation = new Map<number,string>();
  let offset=0;
  for (const item of characters) { pronunciation.set(offset,item.pinyin); offset += item.origin.length; }
  const result: Word[]=[];
  const segments: {raw:string;index:number}[]=[];
  for (const part of new Intl.Segmenter('zh-CN',{granularity:'word'}).segment(text)) {
    if (!part.isWordLike) continue;
    // Some browser dictionaries group combinations like 我想. Split unknown chunks
    // into the longest known words so recurring vocabulary stays recognizable.
    let cursor=0;
    while(cursor<part.segment.length) {
      let length=part.segment.length-cursor;
      while(length>1) {
        const candidate=part.segment.slice(cursor,cursor+length);
        if(dictionary[candidate] || known.some(w=>w.text===candidate)) break;
        length--;
      }
      segments.push({raw:part.segment.slice(cursor,cursor+length),index:part.index+cursor});
      cursor+=length;
    }
  }
  for (const {raw,index} of segments) {
    const sound=[...raw].map((c,i)=>pronunciation.get(index+i) ?? pinyin(c,{toneSandhi:false})).join('');
    const existing=known.find(w=>w.text===raw && normalize(w.pinyin)===normalize(sound));
    if (existing) { result.push(existing); continue; }
    const entries=dictionary[raw] ?? [];
    const entry=entries.find(([reading])=>normalize(convert(reading,{format:'numToSymbol'}))===normalize(sound)) ?? entries[0];
    const meaning=entry ? entry[1].split('/').filter(d=>!/^CL:|variant of|see /.test(d)).slice(0,2).join('; ') : 'Meaning unavailable in the local dictionary';
    // Do not expose characters through dictionary cross-references in the pinyin UI.
    const cleanMeaning=meaning.replace(/[\u3400-\u9fff]+(?:\|[\u3400-\u9fff]+)?(?:\[[^\]]*\])?/g,'').replace(/\s+/g,' ').trim();
    result.push({id:`local-${encodeURIComponent(raw)}-${encodeURIComponent(sound)}`,text:raw,pinyin:sound,meaning:cleanMeaning || 'Meaning unavailable in the local dictionary'});
  }
  if (!result.length || !/[\u3400-\u9fff]/.test(text)) throw Error('The model did not produce a Mandarin phrase. Try rewording it.');
  if (result.length>12) throw Error('That translation is a little long. Try a shorter English phrase.');
  return {text,words:result};
}

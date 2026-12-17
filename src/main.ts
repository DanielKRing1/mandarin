import './style.css';
import { words, phrases } from './content';
import { LearningSession, type Phrase, type Category, type Word, type Translation } from './domain';
import { LocalLearningStore } from './adapters';
import { LocalSpeechPlayer } from './local-speech';
import { LocalTranslationEngine } from './translation';
import { BrowserAssetStore } from './browser-assets';
import { UpdateService } from './updates';
import { BrowserStudyPosition } from './study-position';

// Composition: only here are concrete browser adapters selected.
const session = new LearningSession(new LocalLearningStore(),phrases,words);
session.data.custom = session.data.custom.filter(p => p.words.every(id => session.vocabulary.has(id)));
const speech = new LocalSpeechPlayer();
const translator = new LocalTranslationEngine();
const updates = import.meta.env.PROD ? new UpdateService(new BrowserAssetStore(), __APP_VERSION__) : undefined;
const studyPosition = new BrowserStudyPosition();
let updateBusy = !!updates, updateMessage = updates ? 'Preparing offline support…' : 'Development preview · changes load automatically. Offline updates run in the built app.';
let translation: Translation | undefined, translating=false, translationProgress='', translationRun=0;
const root = document.querySelector<HTMLDivElement>('#app')!;
type Tab = 'discover' | 'saved' | 'words';
let tab: Tab = 'discover', category: 'All' | Category = 'All', index = 0, slow = false, query = '', savedWordsOnly = false;
const restoredPosition = studyPosition.read();
if (restoredPosition) ({tab,category,index,slow,query,savedWordsOnly} = restoredPosition);
let modal: 'word' | 'custom' | 'review' | null = null, activeWord: Word | undefined;
let chosen: string[] = [], customMeaning = '', reviewQueue: string[] = [], reviewIndex = 0, revealed = false, reviewCount = 0;
let speaking = false, playId = 0, toastTimer: ReturnType<typeof setTimeout>;
const esc = (text: string) => text.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const icon = (name: string, size = 20) => {
  const paths: Record<string,string> = {
    play:'<path d="m9 5 11 7-11 7z"/>', sound:'<path d="m11 5-6 4H2v6h3l6 4zM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14"/>',
    bookmark:'<path d="M6 3h12v19l-6-4-6 4z"/>', arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>', chevron:'<path d="m9 5 7 7-7 7"/>',
    spark:'<path d="m12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3z"/>', words:'<rect x="3" y="4" width="12" height="12" rx="3"/><path d="M9 19v2h12V9h-2M6 10h6m-3-3v6"/>',
    check:'<path d="m5 12 4 4 10-10"/>', close:'<path d="m6 6 12 12M6 18 18 6"/>', plus:'<path d="M12 4v16M4 12h16"/>', search:'<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',
    repeat:'<path d="M4 8a8 8 0 0 1 14-3l3 3m0-6v6h-6M20 16a8 8 0 0 1-14 3l-3-3m0 6v-6h6"/>', heart:'<path d="M20 4c-3-3-7 0-8 2-1-2-5-5-8-2s-2 6 1 9l7 7 7-7c3-3 4-6 1-9z"/>',
    stop:'<rect x="6" y="6" width="12" height="12" rx="2"/>', bolt:'<path d="m13 2-9 12h7l-1 8 10-13h-8z"/>',
  };
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] ?? paths.spark}</svg>`;
};
const vibe: Record<Category,{emoji:string;line:string}> = {Mood:{emoji:'🫠',line:'A WHOLE MOOD'},Drama:{emoji:'🎭',line:'A LITTLE DRAMATIC'},Roasts:{emoji:'🌶️',line:'USE WITH FRIENDS'},Reactions:{emoji:'👀',line:'SAY IT WITH FEELING'}};
const filtered = () => session.phrases.filter(p => category === 'All' || p.category === category);
const current = () => filtered()[index % Math.max(1,filtered().length)]!;
const chips = (p: Phrase, small = false) => p.words.map(id => { const w = session.vocabulary.get(id)!; return `<button class="word-chip ${small ? 'small' : ''}" data-word="${id}" aria-label="Explore ${esc(w.pinyin)}">${esc(w.pinyin)}</button>`; }).join(' ');
const isSaved = (id: string) => session.data.saved.includes(id);
const saveButton = (p: Phrase, compact = false) => `<button class="${compact ? 'icon-button' : 'save-button'} ${isSaved(p.id) ? 'is-saved' : ''}" data-save="${esc(p.id)}" aria-label="${isSaved(p.id) ? 'Unsave' : 'Save'} phrase" aria-pressed="${isSaved(p.id)}">${icon(isSaved(p.id) ? 'check' : 'bookmark')}${compact ? '' : `<span>${isSaved(p.id) ? 'Saved' : 'Save phrase'}</span>`}</button>`;
function notify(message: string) { const el = document.querySelector<HTMLDivElement>('#toast')!; el.textContent = message; el.classList.add('visible'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('visible'),4200); }
function persistenceCheck() { if (!session.persisted) notify('Your browser couldn’t save this. Changes will last only until you close the page.'); }
async function speak(text: string) {
  const id = ++playId; speaking = true; updatePlayButtons();
  try { const result = await speech.speak(text,slow,message => { document.querySelectorAll('[data-audio-status]').forEach(el=>el.textContent=message); }); if (playId === id && result.cacheWarning) notify(result.cacheWarning); } catch (error) { if (!(error instanceof Error && error.name==='AbortError')) notify(error instanceof Error ? error.message : 'Audio could not play.'); }
  finally { if (playId === id) { speaking = false; updatePlayButtons(); document.querySelectorAll('[data-audio-status]').forEach(el=>el.textContent=''); } }
}
function stop() { playId++; speech.stop(); speaking = false; updatePlayButtons(); document.querySelectorAll('[data-audio-status]').forEach(el=>el.textContent=''); }
function updatePlayButtons() { document.querySelectorAll<HTMLElement>('[data-play-label]').forEach(el => { el.innerHTML = `${icon(speaking ? 'stop' : 'sound')}<span>${speaking ? 'Stop audio' : 'Hear it'}</span>`; }); }
function audioNote() { return `<div class="voice-note" id="audio-status" data-audio-status role="status" aria-live="polite"></div>`; }
function nav() { return `<nav class="main-nav" aria-label="Learning views">${(['discover','saved','words'] as Tab[]).map(t => `<button data-tab="${t}" ${tab === t ? 'aria-current="page"' : ''}>${icon(t === 'discover' ? 'spark' : t === 'saved' ? 'bookmark' : 'words')}<span>${t === 'discover' ? 'Discover' : t === 'saved' ? 'My phrases' : 'Word connections'}</span>${t === 'saved' && session.data.saved.length ? `<b>${session.data.saved.length}</b>` : ''}</button>`).join('')}</nav>`; }
function phraseCard(p: Phrase) {
  return `<article class="phrase-card ${p.category.toLowerCase()}"><div class="card-top"><span class="eyebrow">${vibe[p.category].emoji} ${vibe[p.category].line}</span>${saveButton(p,true)}</div><div class="phrase-body"><div class="phrase-pinyin" aria-label="Pinyin phrase">${chips(p)}</div><p class="phrase-meaning">${esc(p.english)}</p><p class="phrase-context">${esc(p.context)}</p></div><div class="tap-hint">${icon('words',16)} Tap any word. There’s more to it.</div><div class="card-actions"><button class="button dark audio-button" data-speak="${esc(p.id)}" data-play-label>${icon('sound')}<span>Hear it</span></button><button class="speed-button" data-speed aria-pressed="${slow}">${slow ? '0.7× · slow' : '1× · normal'}</button>${saveButton(p)}</div><div class="card-foot"><span>${p.words.length} word chunks · about 30 seconds</span><span>${p.translated ? 'Machine translation · unreviewed' : p.custom ? 'Your creation · unreviewed' : 'Authored practice phrase'}</span></div></article>`;
}
function sidePanel(p: Phrase) {
  const shared = [...new Set(p.words)].map(id => ({word:session.vocabulary.get(id)!,count:session.occurrences(id).length})).sort((a,b) => b.count-a.count).slice(0,3);
  return `<aside class="connections"><span class="eyebrow">CONNECT THE LITTLE THINGS</span><h2>Wait. I know<br>that word.</h2><p>The same words pop up in different phrases. That’s where it starts to click.</p><div class="connection-list">${shared.map(({word,count}) => `<button data-word="${word.id}"><span><strong>${esc(word.pinyin)}</strong><small>${esc(word.meaning)}</small></span><span class="count-pill">${count} phrases ${icon('chevron',14)}</span></button>`).join('')}</div><div class="mini-note"><span class="scribble">little by little ↗</span><p>No character drills.<br>No perfect accent required.<br>Just something you want to say.</p></div></aside>`;
}
function discover() {
  const p = current(); session.markSeen(p.id);
  return `<section class="intro"><span class="eyebrow"><span class="live-dot"></span> MANDARIN IN LITTLE BITES</span><h1>Small phrases.<br><span>Big personality.</span></h1><p>Learn something you’d actually say.<br class="mobile-break"> Pinyin first. A little unhinged. All you.</p></section><div class="browse-bar"><div class="filters" aria-label="Phrase categories">${(['All','Mood','Drama','Reactions','Roasts'] as const).map(c => `<button data-category="${c}" aria-pressed="${category === c}">${c === 'All' ? '✦ Everything' : `${vibe[c].emoji} ${c}`}</button>`).join('')}</div><span class="browse-count">${index % filtered().length+1} / ${filtered().length} phrases</span></div><div class="discovery-grid"><div>${phraseCard(p)}<div class="next-row"><button class="text-button" data-custom>${icon('plus',18)} Make your own</button><button class="next-button" data-next>Next phrase ${icon('arrow')}</button></div></div>${sidePanel(p)}</div>`;
}
function savedView() {
  const saved = session.phrases.filter(p => isSaved(p.id)), due = session.due(Date.now()).length;
  return `<section class="intro compact"><span class="eyebrow">YOUR PERSONAL PHRASEBOOK</span><h1>Keep the good ones.</h1><p>Funny enough to save. Familiar enough to say.</p></section><div class="review-banner"><div>${icon('repeat',25)}<span><strong>${due ? `${due} phrase${due===1?'':'s'} ready for recall` : saved.length ? 'You’re caught up for now.' : 'Your next tiny habit starts here.'}</strong><small>${due ? 'See the meaning. Try saying it. Then reveal.' : saved.length ? 'Come back later, or practice your saved phrases again.' : 'Save a few phrases to build a quick review.'}</small></span></div><button class="button dark" data-review ${saved.length ? '' : 'disabled'}>${due ? 'Quick recall' : 'Practice again'} ${icon('arrow',18)}</button></div>${saved.length ? `<div class="saved-grid">${saved.map(p => `<article class="saved-card ${p.category.toLowerCase()}"><div class="card-top"><span class="eyebrow">${vibe[p.category].emoji} ${p.category}</span>${saveButton(p,true)}</div><div class="phrase-pinyin compact-pinyin">${chips(p,true)}</div><p>${esc(p.english)}</p><div class="saved-foot"><button class="text-button" data-speak="${esc(p.id)}">${icon('sound',18)} Listen</button><span>${session.data.recall[p.id] ? `${session.data.recall[p.id]!.streak} remembered in a row` : 'New to your collection'}</span></div></article>`).join('')}</div>` : `<div class="empty"><span>✧</span><h2>A phrasebook with your personality.</h2><p>Tap the bookmark on a phrase you like.<br>It’ll be right here when you want it.</p><button class="button dark" data-tab="discover">Find a phrase ${icon('arrow',18)}</button></div>`}<button class="text-button create-bottom" data-custom>${icon('plus')} Make your own phrase</button>`;
}
function wordRows() {
  const q = query.trim().toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  const items = [...session.vocabulary.values()].map(w => ({w,count:session.occurrences(w.id,savedWordsOnly).length})).filter(({w,count}) => count && (!q || `${w.pinyin} ${w.meaning}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').includes(q))).sort((a,b) => b.count-a.count || a.w.pinyin.localeCompare(b.w.pinyin));
  return items.length ? items.map(({w,count}) => `<button class="word-row" data-word="${w.id}"><span class="word-sound">${icon('sound',19)}</span><span class="word-label"><strong>${esc(w.pinyin)}</strong><small>${esc(w.meaning)}</small></span><span class="count-pill">${count} phrase${count===1?'':'s'} ${icon('chevron',16)}</span></button>`).join('') : '<div class="empty small-empty"><h2>No words here yet.</h2><p>Try another search, or save a few phrases first.</p></div>';
}
function wordsView() { return `<section class="intro compact"><span class="eyebrow">ONE WORD. A FEW LIGHTBULB MOMENTS.</span><h1>It’s all connected.</h1><p>Meet a word once. Recognize it everywhere.</p></section><div class="word-toolbar"><label class="search-box">${icon('search')}<input id="word-search" placeholder="Search pinyin or English…" value="${esc(query)}" aria-label="Search words"></label><button class="filter-toggle" data-saved-words aria-pressed="${savedWordsOnly}">${icon('bookmark',17)} My phrases only</button></div><p class="subtle">Counts show occurrences in ${savedWordsOnly ? 'your saved phrases' : 'this phrase collection'}, not frequency across Mandarin.</p><div class="word-list" id="word-results">${wordRows()}</div>`; }
function offlineControls() {
  return `<section class="offline-controls" aria-label="Offline support"><div><strong>Offline & updates</strong><p data-update-status role="status">${esc(updateMessage)}</p></div>${updates ? `<button class="button outline" data-update ${updateBusy ? 'disabled' : ''}>Check, download & apply updates</button>` : ''}</section>`;
}
function showUpdate(message: string) {
  updateMessage = message;
  const status = root.querySelector('[data-update-status]');
  if (status) status.textContent = message;
  const button = root.querySelector<HTMLButtonElement>('[data-update]');
  if (button) button.disabled = updateBusy;
}
function saveStudyPosition() {
  studyPosition.save({tab,category,index,slow,query,savedWordsOnly,scrollY:window.scrollY});
}
const updateCheckInterval = 5 * 60_000;
let lastBackgroundCheck = -Infinity;
async function stageAvailableUpdate(force = false) {
  if (!updates || updateBusy || document.hidden || !navigator.onLine) return;
  const now = Date.now();
  if (!force && now - lastBackgroundCheck < updateCheckInterval) return;
  lastBackgroundCheck = now;
  updateBusy = true;
  const previous = updateMessage;
  showUpdate(previous);
  try {
    const result = await updates.stageUpdate(showUpdate);
    showUpdate(result === 'staged' ? 'Update saved. It will open the next time you reload or reopen the app.' : previous);
  } catch { showUpdate(previous); } // Manual retry reports details; keep background failures quiet.
  finally { updateBusy = false; showUpdate(updateMessage); }
}
async function applyUpdate() {
  if (!updates || updateBusy) return;
  const pauseStudy = (paused: boolean) => root.querySelectorAll<HTMLElement>('header, main > :not(.offline-controls), dialog').forEach(el => {el.inert = paused;});
  updateBusy = true; stop(); pauseStudy(true);
  try {
    await updates.update(async () => {
      session.checkpoint();
      saveStudyPosition();
    }, () => location.reload(), showUpdate);
  } catch (error) { showUpdate(error instanceof Error ? error.message : 'Update failed. This page will stay open.'); }
  finally { updateBusy = false; pauseStudy(false); showUpdate(updateMessage); }
}
function render() {
  root.innerHTML = `<header class="topbar"><button class="brand" data-tab="discover" aria-label="Say less home"><span class="brand-icon">${icon('words',24)}</span>say less<span class="brand-dot">.</span></button>${nav()}<div class="header-note">a little Mandarin,<br>a lot of personality.</div></header><main>${tab==='discover' ? discover() : tab==='saved' ? savedView() : wordsView()}${audioNote()}<footer><span>Made for saying. Not memorizing characters.</span><span><a href="/third-party.html" target="_blank" rel="noopener">Open-source tools & credits</a></span></footer></main><div id="toast" role="status" aria-live="polite"></div><dialog id="dialog" aria-labelledby="dialog-title"></dialog>`;
  if (!session.persisted) notify('Browser storage is unavailable. Your progress won’t survive closing this page.');
  updatePlayButtons();
  root.querySelector('footer')?.insertAdjacentHTML('beforebegin', offlineControls());
}
function openModal() { const dialog = document.querySelector<HTMLDialogElement>('#dialog')!; dialog.innerHTML = modalHtml()+'<p class="subtle" data-audio-status role="status" aria-live="polite"></p>'; dialog.showModal(); dialog.addEventListener('cancel', event => { event.preventDefault(); closeModal(); },{once:true}); }
function closeModal() { cancelTranslation(); stop(); modal = null; document.querySelector<HTMLDialogElement>('#dialog')!.close(); render(); }
function modalHeader(kicker: string, title: string) { return `<div class="modal-head"><div><span class="eyebrow">${kicker}</span><h2 id="dialog-title">${title}</h2></div><button class="icon-button" data-close aria-label="Close">${icon('close')}</button></div>`; }
function modalHtml(): string {
  if (modal === 'word' && activeWord) {
    const w = activeWord, matches = session.occurrences(w.id);
    return `${modalHeader('A FAMILIAR LITTLE PIECE',esc(w.pinyin))}<p class="word-definition">${esc(w.meaning)}</p><button class="button dark" data-speak-word="${w.id}">${icon('sound')} Hear this word</button><p class="subtle tone-note">Tone marks show word pronunciation. In a full phrase, tones can change with their neighbors.</p><h3>Hear it in ${matches.length} different phrase${matches.length===1?'':'s'}</h3><div class="word-examples">${matches.map(p => `<article><div class="example-pinyin">${p.words.map(id=>id===w.id?`<mark>${esc(w.pinyin)}</mark>`:esc(session.vocabulary.get(id)!.pinyin)).join(' ')}</div><p>${esc(p.english)}</p><button class="text-button" data-speak="${esc(p.id)}">${icon('sound',16)} Hear the phrase</button></article>`).join('')}</div>`;
  }
  if (modal === 'custom') return `${modalHeader('YOUR OWN BRAND OF CHAOS','Make it yours.')}<p class="subtle">Type a short English phrase. Translate and hear it on your device, with no account or API key. Slang can translate literally—treat the result as a draft.</p><label class="field">What do you want it to mean?<input id="custom-meaning" maxlength="160" placeholder="My brain has already clocked out…" value="${esc(customMeaning)}" ${translating?'disabled':''}></label><button class="button dark wide" data-translate>${translating?'Cancel translation':translation?'Translate again':'Translate to Mandarin'}</button><p class="subtle" id="translation-status" role="status">${esc(translationProgress || 'First use: about 152 MB for translation and word meanings. Voice: about 394 MB, loaded when you tap Listen. Files are cached when storage allows.')}</p><div id="translation-preview">${translationHtml()}</div><details class="manual-builder"><summary>Or build from words yourself</summary><p class="subtle">Your word order and meaning are not grammar-checked.</p><div class="composer-selected" id="chosen-words">${chosenHtml()}</div><div class="composer-meta"><span id="chosen-count">${chosen.length} / 10 word chunks</span><span>Tap a selected word to remove it.</span></div><label class="search-box">${icon('search',18)}<input id="builder-search" placeholder="Find a word in English or pinyin…" aria-label="Find a word for your phrase"></label><div class="word-bank" id="word-bank">${bankHtml('')}</div><button class="button outline wide" data-add-custom ${translating?'disabled':''}>${icon('plus')} Save my phrase</button></details><p class="form-error" id="form-error" role="alert"></p>`;

  const p = session.phrases.find(p => p.id===reviewQueue[reviewIndex]);
  if (!p) return `${modalHeader('SMALL WIN. REAL PROGRESS.','That’s your little lesson.')}<div class="review-finish">✦</div><p class="review-finish-text">${reviewCount} phrase${reviewCount===1?'':'s'} practiced.<br>Go say something dramatic.</p><button class="button dark wide" data-finish-review>Back to my phrases ${icon('arrow')}</button>`;
  return `${modalHeader(`QUICK RECALL · ${reviewIndex+1} / ${reviewQueue.length}`,'How would you say…')}<p class="recall-prompt">${esc(p.english)}</p><p class="subtle">Try saying it out loud before you peek. No microphone or grading—just your own honest recall.</p>${revealed ? `<div class="recall-answer"><div class="phrase-pinyin compact-pinyin">${p.words.map(id=>esc(session.vocabulary.get(id)!.pinyin)).join(' ')}</div><button class="text-button" data-speak="${esc(p.id)}">${icon('sound')} Hear it</button></div><p class="subtle">Could you remember it without the answer?</p><div class="recall-buttons"><button class="button outline" data-grade="again">Not yet · try soon</button><button class="button dark" data-grade="yes">Got it ${icon('check',18)}</button></div>` : '<button class="button dark wide" data-reveal>Show the pinyin</button>'}`;
}
function translationHtml() {
  if(!translation) return '';
  return `<div class="translation-preview"><span class="eyebrow">YOUR MANDARIN DRAFT</span><div class="phrase-pinyin compact-pinyin">${translation.words.map(w=>`<span title="${esc(w.meaning)}">${esc(w.pinyin)}</span>`).join(' ')}</div><div class="draft-glosses">${translation.words.map(w=>`<span><strong>${esc(w.pinyin)}</strong> ${esc(w.meaning)}</span>`).join('')}</div><button class="text-button" data-preview-speech>${icon('sound')} Listen to draft / stop</button><button class="button dark wide" data-save-translation>Save translated phrase ${icon('plus')}</button></div>`;
}
function cancelTranslation() { translationRun++; translator.cancel(); translating=false; translationProgress=''; }
async function translateCustom() {
  stop(); const id=++translationRun; translating=true; translation=undefined; translationProgress='Starting local translator…'; redrawDialog();
  try {
    const result=await translator.translate(customMeaning,message=>{ if(id!==translationRun)return; translationProgress=message; const el=document.querySelector('#translation-status');if(el)el.textContent=message; });
    if(id!==translationRun)return;
    translation=result; translationProgress='Draft ready. Pinyin and dictionary meanings are automatic, so pronunciation and meaning can need correction.';
  } catch(error) { if(id!==translationRun)return; translationProgress=error instanceof Error?error.message:'Translation failed.'; }
  finally { if(id===translationRun) { translating=false; if(modal==='custom')redrawDialog(); } }
}
function chosenHtml() { return chosen.length ? chosen.map((id,i) => `<button data-remove-chosen="${i}">${esc(session.vocabulary.get(id)!.pinyin)} ${icon('close',12)}</button>`).join(' ') : '<span>Your pinyin phrase goes here…</span>'; }
function bankHtml(search: string) { const normalize = (x: string) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,''); const matches = [...session.vocabulary.values()].filter(w => normalize(`${w.pinyin} ${w.meaning}`).includes(normalize(search))); return matches.length ? matches.map(w=>`<button data-add-word="${w.id}"><strong>${esc(w.pinyin)}</strong><small>${esc(w.meaning)}</small></button>`).join('') : '<p class="subtle">No matching starter word. Try a different meaning.</p>'; }
function redrawDialog() { const dialog = document.querySelector<HTMLDialogElement>('#dialog')!; dialog.innerHTML = modalHtml()+'<p class="subtle" data-audio-status role="status" aria-live="polite"></p>'; dialog.querySelector<HTMLButtonElement>('button:not([data-close])')?.focus(); }

root.addEventListener('click', event => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button'); if (!button || button.disabled) return;
  const d = button.dataset;
  if ('update' in d) void applyUpdate();
  else if (d.tab) { stop(); tab=d.tab as Tab; render(); window.scrollTo({top:0}); }
  else if (d.category) { stop(); category=d.category as typeof category; index=0; render(); }
  else if ('next' in d) { stop(); index++; render(); }
  else if (d.save) { session.toggleSaved(d.save); render(); persistenceCheck(); }
  else if (d.word) { activeWord=session.vocabulary.get(d.word); modal='word'; openModal(); }
  else if (d.speak) { const p=session.phrases.find(p=>p.id===d.speak); if (p) { if(speaking) stop(); else void speak(session.speech(p)); } }
  else if (d.speakWord) { const w=session.vocabulary.get(d.speakWord); if(w) void speak(w.text); }
  else if ('speed' in d) { slow=!slow; stop(); render(); }
  else if ('savedWords' in d) { savedWordsOnly=!savedWordsOnly; render(); }
  else if ('custom' in d) { stop(); chosen=[]; customMeaning=''; translation=undefined; translationProgress=''; modal='custom'; openModal(); }
  else if ('close' in d) closeModal();
  else if ('translate' in d) { if(translating) { cancelTranslation(); redrawDialog(); } else void translateCustom(); }
  else if ('previewSpeech' in d && translation) { if(speaking)stop(); else void speak(translation.text); }
  else if ('saveTranslation' in d && translation) { session.addTranslation(`custom-${crypto.randomUUID()}`,customMeaning.trim(),translation); closeModal(); tab='saved'; render(); persistenceCheck(); }
  else if (d.addWord) { if(chosen.length>=10) { document.querySelector('#form-error')!.textContent='Keep it bite-sized: up to 10 word chunks.'; return; } chosen.push(d.addWord); document.querySelector('#chosen-words')!.innerHTML=chosenHtml(); document.querySelector('#chosen-count')!.textContent=`${chosen.length} / 10 word chunks`; }
  else if ('removeChosen' in d) { chosen.splice(Number(d.removeChosen),1); document.querySelector('#chosen-words')!.innerHTML=chosenHtml(); document.querySelector('#chosen-count')!.textContent=`${chosen.length} / 10 word chunks`; }
  else if ('addCustom' in d) {
    try { session.add({id:`custom-${crypto.randomUUID()}`,words:[...chosen],english:customMeaning.trim(),context:'Your own phrase. Word order and meaning have not been reviewed.',category:'Mood',custom:true}); closeModal(); tab='saved'; render(); persistenceCheck(); }
    catch(error) { document.querySelector('#form-error')!.textContent=(error as Error).message; }
  }
  else if ('review' in d) { const due=session.due(Date.now()); reviewQueue=(due.length?due:session.phrases.filter(p=>isSaved(p.id))).slice(0,5).map(p=>p.id); reviewIndex=0; reviewCount=0; revealed=false; modal='review'; openModal(); }
  else if ('reveal' in d) { revealed=true; redrawDialog(); }
  else if (d.grade) { const id=reviewQueue[reviewIndex]; if(id)session.review(id,d.grade==='yes',Date.now()); stop(); reviewIndex++; reviewCount++; revealed=false; redrawDialog(); persistenceCheck(); }
  else if ('finishReview' in d) { closeModal(); render(); }
});
root.addEventListener('input', event => { const input=event.target as HTMLInputElement; if(input.id==='word-search') { query=input.value; document.querySelector('#word-results')!.innerHTML=wordRows(); } else if(input.id==='custom-meaning') { customMeaning=input.value; translation=undefined; const preview=document.querySelector('#translation-preview'); if(preview)preview.innerHTML=''; } else if(input.id==='builder-search') document.querySelector('#word-bank')!.innerHTML=bankHtml(input.value); });
window.addEventListener('pagehide',()=>{
  try { saveStudyPosition(); } catch { /* Saved phrases use their own storage. */ }
  speech.stop();
  translator.cancel();
});
render();
if (restoredPosition) requestAnimationFrame(() => window.scrollTo({top:restoredPosition.scrollY}));
if (updates) {
  void updates.initialize(showUpdate).catch(error => showUpdate(`Offline setup incomplete: ${error instanceof Error ? error.message : 'Please retry.'}`)).finally(() => {
    updateBusy = false;
    showUpdate(updateMessage);
    void stageAvailableUpdate();
  });
  window.addEventListener('online', () => void stageAvailableUpdate(true));
  document.addEventListener('visibilitychange', () => void stageAvailableUpdate());
  window.setInterval(() => void stageAvailableUpdate(), updateCheckInterval);
}

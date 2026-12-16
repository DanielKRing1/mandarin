import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { pinyin } from 'pinyin-pro';
import { findEarliestOccurrence, summarizeMetadata, validateMetadata } from './phrase-metadata.mjs';

const directory = new URL('../data/phrase-packs/', import.meta.url);
const readJson = name => JSON.parse(readFileSync(new URL(name, directory), 'utf8'));
const normalize = value => value.normalize('NFC').replace(/[^\p{Script=Han}A-Za-z0-9]/gu, '').toLowerCase();
const identity = text => `phrase-${createHash('sha256').update(normalize(text)).digest('hex').slice(0, 16)}`;
const punctuation = value => value.replaceAll('，', ',').replaceAll('。', '.').replaceAll('！', '!').replaceAll('？', '?').replaceAll('：', ':').replace(/\s+([,.!?:])/g, '$1');
const tagValues = {
  flavor: ['chaotic-reactions', 'dramatic-exhaustion', 'absurd-self-roast', 'hype-affection', 'teasing-shade', 'flirting-innuendo', 'gossip-social', 'profanity-insults'],
  explicitness: ['none', 'innuendo', 'explicit'],
  profanity: ['none', 'mild', 'strong'],
  hostility: ['none', 'teasing', 'confrontational', 'severe'],
};
const countTags = (phrases, key) => Object.fromEntries(tagValues[key].map(value => [value, phrases.filter(phrase => phrase.tags[key] === value).length]));

/** Build adapter: turns editorial models into a static pack of Phrase entities.
 * It performs no runtime translation, network calls, or edits to personal learning data.
 * IDs depend on the expression, never its position in this particular collection.
 */
export function buildPhrasePack() {
  const [header, ...lines] = readFileSync(new URL('phrases.tsv', directory), 'utf8').trim().split('\n');
  const keys = header.split('\t');
  const editorial = readJson('editorial.json');
  const research = readJson('source-search.json');
  const evidence = new Map(research.entries.map(entry => [entry.text, entry]));
  const meaningReviewed = new Set(editorial.meaningEvidenceCompared);
  const rows = lines.map((line, index) => {
    const values = line.split('\t').map(value => value.trim());
    assert.equal(values.length, keys.length, `Column count at phrase ${index + 1}`);
    assert(values.every(Boolean), `Empty content at phrase ${index + 1}`);
    return Object.fromEntries(keys.map((key, i) => [key, values[i]]));
  });
  assert.equal(rows.length, 300, 'The review edition must contain 300 phrases.');
  assert.equal(new Set(rows.map(row => normalize(row.text))).size, 300, 'Duplicate expression.');
  for (const key of Object.keys(editorial.pinyinOverrides)) assert(rows.some(row => row.text === key), `Unused pronunciation: ${key}`);
  for (const key of meaningReviewed) {
    assert(rows.some(row => row.text === key), `Unused evidence review: ${key}`);
    assert(editorial.preferredSources[key]?.length, `Missing reviewed evidence: ${key}`);
  }

  const phrases = rows.map((row, index) => {
    for (const [key, values] of Object.entries(tagValues)) assert(values.includes(row[key]), `Invalid ${key}: ${row.text}`);
    const result = evidence.get(row.text);
    assert(result, `Missing research record: ${row.text}`);
    const preferred = editorial.preferredSources[row.text] ?? [];
    const sources = [...new Set([...preferred, ...result.results.map(item => item.url)])];
    assert(sources.length, `Missing source leads: ${row.text}`);
    sources.forEach(url => assert(/^https?:$/.test(new URL(url).protocol), `Invalid source URL: ${url}`));
    const isAuthoredExample = /authored/i.test(row.usageNote);
    const matched = result.results.some(item => item.exactExpressionInSearchResult);
    const pronunciation = editorial.pinyinOverrides[row.text] ?? punctuation(pinyin(row.text));
    assert(!/\p{Script=Han}/u.test(pronunciation), `Unconverted pronunciation: ${row.text}`);
    return {
      id: identity(row.text),
      order: index + 1,
      text: row.text,
      pinyin: pronunciation,
      literalMeaning: row.literalMeaning,
      meaning: row.meaning,
      whenToUse: row.whenToUse,
      tags: { moods: row.moods.split(','), intentions: [row.intent], delivery: [row.delivery], audience: row.audience.split(','), flavor: row.flavor, explicitness: row.explicitness, profanity: row.profanity, hostility: row.hostility },
      usageNote: row.usageNote,
      contentKind: isAuthoredExample ? 'authored-slang-example' : 'expression-candidate',
      provenance: {
        sources,
        preferredSources: preferred,
        checkedAt: result.checkedAt ?? research.checkedAt,
        evidence: meaningReviewed.has(row.text) ? 'meaning-evidence-compared' : matched ? 'search-result-match' : 'needs-expression-verification',
        explanationAuthor: 'assistant',
        scenarioAuthor: 'assistant',
        nativeSpeakerReviewed: false,
        currentPopularityVerified: false,
      },
      pronunciation: { method: editorial.pinyinOverrides[row.text] ? 'assistant-edited' : 'pinyin-pro-3.27.0', stylized: editorial.stylizedPronunciation.includes(row.text), nativeSpeakerReviewed: false },
      review: { userApproved: false, publicationApproved: false },
    };
  });
  assert.equal(new Set(phrases.map(phrase => phrase.id)).size, 300, 'Duplicate phrase identity.');
  const metadata = validateMetadata(['001-100', '101-200', '201-300'].flatMap(shard => readJson(`metadata-review/${shard}.json`)), phrases);
  const metadataById = new Map(metadata.map(record => [record.phraseId, record]));
  const metadataSummary = summarizeMetadata(metadata);
  for (const phrase of phrases) {
    const record = metadataById.get(phrase.id);
    phrase.contextMetadata = { reviewedAt: record.reviewedAt, labels: record.labels, earliestFoundOccurrence: findEarliestOccurrence(record), sources: record.sources, issues: record.issues };
  }
  return {
    schemaVersion: 5,
    packId: 'slang-memes-300-review-v5',
    createdAt: '2026-10-19',
    metadataReviewedAt: '2026-10-25',
    title: 'Say less: 300 slang and meme phrase candidates',
    status: 'editorial-review',
    purpose: 'Review phrase selection before replacing the app collection. This is not the quiz bank.',
    revision: editorial.revision,
    tagDefinitions: {
      flavor: 'Primary browsing category for the chosen example; moods and intentions provide additional perspectives.',
      explicitness: 'Sexual or bodily content in the Mandarin wording or intended example: none, implied, or explicit. Not a rating of hostility.',
      profanity: 'Swear-word intensity in the Mandarin, not the English vibe gloss: none, mild, or strong.',
      hostility: 'Interpersonal aggression in the chosen example: none, teasing, confrontational, or severe. Context and delivery can change it.',
    },
    notes: [
      'Phrase is an entity; a phrase pack, tags, pronunciation, and provenance are models; IDs and display order are scalars.',
      'Pinyin and English are sufficient to use this review. Written Mandarin is internal source and speech data.',
      'Literal glosses explain the imagery. Actual meanings are contextual editorial glosses, not interchangeable dictionary definitions.',
      'Meaning-evidence-compared entries have had their meanings compared with retrieved explanations or usage evidence, independently of preview order. This is not native-speaker review.',
      'Research links for the remaining entries are leads. Matching an expression in search results does not validate all editorial fields.',
      'Some entries are authored uses of established slang, some are ordinary spoken expressions with meme uses, and some are direct catchphrases. They are not all independently viral quotations.',
      'Known variants and related expressions may share a meme family. No claim that these are 300 independent meme origins.',
      'Pinyin has targeted pronunciation corrections; third-tone sandhi is not exhaustively transcribed. Regional meme pronunciations vary.',
      'Word-level segmentation and dictionary identities will be reviewed when importing into the learning app; this pack does not silently add guessed word meanings.',
      'Context metadata distinguishes observed source evidence, inferred teaching-example labels and unknowns. Sources carry origin, access method and expression-match scope.',
      'Confidence scores are subjective estimates, not measured accuracy or native-speaker recognition rates. Unknown labels are excluded from means and counted separately.',
      'Observed dates identify particular published examples, never the first use or origin date. Documented usage does not establish regional recognition.',
      'Rebuild with node scripts/build-phrase-pack.mjs. Run npm run check to verify this pack and the app.',
    ],
    statistics: {
      phrases: phrases.length,
      preview: editorial.previewCount,
      authoredSlangExamples: phrases.filter(p => p.contentKind === 'authored-slang-example').length,
      meaningEvidenceCompared: phrases.filter(p => p.provenance.evidence === 'meaning-evidence-compared').length,
      searchResultMatches: phrases.filter(p => p.provenance.evidence === 'search-result-match').length,
      needsExpressionVerification: phrases.filter(p => p.provenance.evidence === 'needs-expression-verification').length,
      flavor: countTags(phrases, 'flavor'),
      explicitness: countTags(phrases, 'explicitness'),
      profanity: countTags(phrases, 'profanity'),
      hostility: countTags(phrases, 'hostility'),
    },
    metadataSummary,
    phrases,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const pack = buildPhrasePack();
  writeFileSync(new URL('slang-memes-300.review.json', directory), JSON.stringify(pack, null, 2) + '\n');
  writeFileSync(new URL('first-25.review.json', directory), JSON.stringify({ ...pack, title: 'First 25 for direction review', statistics: undefined, metadataSummary: undefined, phrases: pack.phrases.slice(0, 25) }, null, 2) + '\n');
  writeFileSync(new URL('metadata-review/confidence-summary.json', directory), JSON.stringify(pack.metadataSummary, null, 2) + '\n');
  console.log(JSON.stringify(pack.statistics, null, 2));
}

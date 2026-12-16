import assert from 'node:assert/strict';

// Pure validation and aggregation of editorial models. No browser or ML dependencies.
export const metadataFields = ['conversationRole', 'target', 'toneInThisExample', 'phraseFamily', 'observedDates', 'usageDocumentedIn'];
const origins = ['primary-post', 'primary-clip', 'primary-comment', 'primary-article', 'secondary-explanation', 'dictionary', 'editorial-example'];
const isPrimary = source => source.origin.startsWith('primary-');
const hasText = value => typeof value === 'string' && value.trim().length > 0;
const unique = values => new Set(values).size === values.length;

export function validDate(value, precision) {
  if (!hasText(value)) return false;
  if (precision === 'year') return /^\d{4}$/.test(value);
  if (precision === 'month') return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
  if (precision !== 'day' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Validate an evidence model independently of the claim that cites it. */
export function validateSource(source, reviewedAt, context) {
  assert(hasText(source.id) && hasText(source.title) && hasText(source.supports), `Incomplete source: ${context}`);
  assert(origins.includes(source.origin), `Unknown source origin: ${context}`);
  assert(['page-read', 'search-excerpt', 'local-data'].includes(source.access), `Unknown source access: ${context}`);
  assert(['exact-expression', 'expression-variant', 'base-expression', 'editorial-example'].includes(source.match), `Unknown expression match: ${context}`);
  assert(typeof source.limitations === 'string', `Missing source limitations: ${context}`);
  if (source.origin === 'editorial-example') {
    assert.equal(source.url, null, `Editorial examples cannot masquerade as web sources: ${context}`);
    assert.equal(source.access, 'local-data', `Editorial source access: ${context}`);
    assert.equal(source.match, 'editorial-example', `Editorial source match: ${context}`);
  } else {
    assert(hasText(source.url) && /^https?:$/.test(new URL(source.url).protocol), `Invalid evidence URL: ${context}`);
    assert.notEqual(source.access, 'local-data', `External source was not retrieved: ${context}`);
  }
  if (source.publishedDate === null) assert.equal(source.datePrecision, null, `Date precision without a date: ${context}`);
  else {
    assert(validDate(source.publishedDate, source.datePrecision), `Invalid source date: ${context}`);
    assert(source.publishedDate <= reviewedAt, `Future source date: ${context}`);
  }
}

/** Validate source links, uncertainty, dates and relations before publishing a review pack. */
export function validateMetadata(records, phrases) {
  assert.equal(records.length, phrases.length, 'One metadata review is required for each phrase.');
  assert(unique(records.map(record => record.phraseId)), 'Duplicate metadata review.');
  const phrasesById = new Map(phrases.map(phrase => [phrase.id, phrase]));
  for (const record of records) {
    const phrase = phrasesById.get(record.phraseId);
    assert(phrase, `Unknown reviewed phrase: ${record.phraseId}`);
    const context = `${phrase.order}: ${phrase.text}`;
    assert.equal(record.text, phrase.text, `Text mismatch: ${context}`);
    assert.equal(record.order, phrase.order, `Order mismatch: ${context}`);
    assert(validDate(record.reviewedAt, 'day'), `Invalid review date: ${context}`);
    assert(Array.isArray(record.issues) && record.issues.every(hasText), `Invalid issues: ${context}`);
    assert(Array.isArray(record.sources), `Missing sources: ${context}`);
    assert(unique(record.sources.map(source => source.id)), `Duplicate evidence ID: ${context}`);
    const sources = new Map(record.sources.map(source => [source.id, source]));
    for (const source of record.sources) validateSource(source, record.reviewedAt, context);
    assert.deepEqual(Object.keys(record.labels).sort(), [...metadataFields].sort(), `Unexpected metadata fields: ${context}`);
    for (const field of metadataFields) {
      const label = record.labels[field];
      const where = `${context} / ${field}`;
      assert(['observed', 'inferred', 'unknown'].includes(label.basis), `Invalid evidence basis: ${where}`);
      assert(hasText(label.rationale), `Missing interpretation rationale: ${where}`);
      assert(Array.isArray(label.evidenceIds) && unique(label.evidenceIds), `Invalid evidence references: ${where}`);
      const cited = label.evidenceIds.map(id => {
        assert(sources.has(id), `Unresolved evidence ${id}: ${where}`);
        return sources.get(id);
      });
      if (label.basis === 'unknown') {
        assert.equal(label.value, null, `Unknown label must be empty: ${where}`);
        assert.equal(label.confidence, null, `Unknown label has no numeric confidence: ${where}`);
        continue;
      }
      assert(label.value !== null && label.value !== undefined, `Missing supported label: ${where}`);
      assert(Number.isInteger(label.confidence) && label.confidence >= 0 && label.confidence <= 100, `Invalid confidence: ${where}`);
      assert(cited.length, `Missing label evidence: ${where}`);
      if (label.basis === 'observed') assert(cited.some(source => source.origin !== 'editorial-example'), `Editorial interpretation is not an external observation: ${where}`);
      if (field === 'conversationRole') assert(hasText(label.value), `Empty role: ${where}`);
      if (field === 'target') assert(['self', 'listener', 'third-party', 'situation', 'object', 'group', 'mixed'].includes(label.value), `Invalid target: ${where}`);
      if (field === 'toneInThisExample') assert(Array.isArray(label.value) && label.value.length && label.value.every(hasText), `Empty tone: ${where}`);
      if (field === 'phraseFamily') {
        assert(hasText(label.value.key) && hasText(label.value.label) && hasText(label.value.pinyinPattern), `Incomplete phrase family: ${where}`);
        assert(['shared-word', 'construction', 'reference', 'expression-variant'].includes(label.value.relationship), `Invalid family relation: ${where}`);
        assert(Array.isArray(label.value.relatedPhraseIds) && unique(label.value.relatedPhraseIds), `Invalid related phrases: ${where}`);
        for (const id of label.value.relatedPhraseIds) assert(id !== phrase.id && phrasesById.has(id), `Unknown or self-related phrase: ${where}`);
      }
      if (field === 'observedDates' || field === 'usageDocumentedIn') {
        assert(Array.isArray(label.value) && label.value.length, `Empty observations: ${where}`);
        for (const observation of label.value) {
          const source = sources.get(observation.sourceId);
          assert(source && label.evidenceIds.includes(source.id) && isPrimary(source), `Observation requires a cited primary source: ${where}`);
          assert(['exact-expression', 'expression-variant'].includes(source.match), `A base expression cannot establish usage of the whole phrase: ${where}`);
          if (field === 'observedDates') {
            assert.equal(observation.kind, 'publication', `Only publication dates are supported: ${where}`);
            assert(validDate(observation.date, observation.precision), `Invalid observation date: ${where}`);
            assert.equal(observation.date, source.publishedDate, `Date differs from its evidence: ${where}`);
            assert.equal(observation.precision, source.datePrecision, `Date precision differs from evidence: ${where}`);
          } else {
            assert(observation.kind === 'community' && hasText(observation.place), `Invalid usage context: ${where}`);
          }
        }
      }
    }
  }
  return records;
}

/** Derive the earliest retained example without inventing a first-use or popularity claim. */
export function findEarliestOccurrence(record) {
  const dates = [...(record.labels.observedDates.value ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  const earliest = dates[0];
  if (!earliest) return { value: null, basis: 'unknown', confidence: null, evidenceIds: [], rationale: 'No retained occurrence has a supported publication date.' };
  return {
    value: { date: earliest.date, precision: earliest.precision },
    basis: 'observed', confidence: record.labels.observedDates.confidence,
    evidenceIds: [...new Set(dates.filter(date => date.date === earliest.date && date.precision === earliest.precision).map(date => date.sourceId))],
    rationale: 'Oldest dated example among retained evidence only, possibly a repost or variant. Not first use, origin or popularity. Coarse dates remain coarse.',
  };
}

/** Means are computed over supported labels only; unknowns stay visible as missing coverage. */
export function summarizeMetadata(records) {
  const mean = labels => labels.length ? Math.round(labels.reduce((sum, label) => sum + label.confidence, 0) / labels.length * 10) / 10 : null;
  const fields = Object.fromEntries(metadataFields.map(field => {
    const known = records.filter(record => record.labels[field].basis !== 'unknown');
    const primary = known.filter(record => record.labels[field].evidenceIds.some(id => isPrimary(record.sources.find(source => source.id === id))));
    const pageReadPrimary = primary.filter(record => record.labels[field].evidenceIds.some(id => {
      const source = record.sources.find(source => source.id === id);
      return isPrimary(source) && source.access === 'page-read';
    }));
    return [field, {
      labeled: known.length,
      unknown: records.length - known.length,
      coveragePercent: records.length ? Math.round(known.length / records.length * 1000) / 10 : 0,
      meanEstimatedConfidence: mean(known.map(record => record.labels[field])),
      observed: known.filter(record => record.labels[field].basis === 'observed').length,
      inferred: known.filter(record => record.labels[field].basis === 'inferred').length,
      labelsCitingPrimaryEvidence: primary.length,
      labelsCitingPageReadPrimaryEvidence: pageReadPrimary.length,
      meanEstimatedConfidenceWithPrimaryEvidence: mean(primary.map(record => record.labels[field])),
      labelsWithoutPrimaryEvidence: known.length - primary.length,
    }];
  }));
  return {
    reviewedPhrases: records.length,
    evidenceCoverage: {
      phrasesWithPrimarySource: records.filter(record => record.sources.some(isPrimary)).length,
      phrasesWithOpenedPrimaryPage: records.filter(record => record.sources.some(source => isPrimary(source) && source.access === 'page-read')).length,
      uniquePrimaryUrls: new Set(records.flatMap(record => record.sources.filter(isPrimary).map(source => source.url))).size,
      scope: 'A primary source may attest the expression without supporting every contextual label. See per-field evidence references.',
    },
    method: 'Unweighted arithmetic mean of subjective per-label confidence, excluding unknowns. These estimates are not measured accuracy, native-speaker agreement, or probability that a random speaker understands a phrase.',
    interpretationScope: 'Role, target and tone describe the supplied teaching example. Editorial-only interpretation is not externally verified cultural usage. Primary-source search excerpts are counted separately from opened primary pages.',
    fields,
    phrasesWithDocumentedCommunity: records.filter(record => record.labels.usageDocumentedIn.value?.some(item => item.kind === 'community')).length,
    phrasesWithEditorialIssues: records.filter(record => record.issues.length).length,
    usageScope: 'A documented example establishes usage in that context, not widespread recognition, exclusivity, origin or current popularity.',
  };
}

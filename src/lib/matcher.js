/**
 * The NomNomenon archive matcher — the tightened word-boundary scoring proven
 * in the Phenomenon Engine prototype. Shared by:
 *   - scripts/build-related.mjs   (build-time related posts on every post page)
 *   - /engine                     (related archive posts under a generated post)
 *   - /search                     (client-side search)
 *
 * Scoring per term against an index entry {title, subtitle, tags}:
 *   exact tag match      4
 *   title word match     3
 *   subtitle word match  2
 *   tag substring        1
 * Entries below MIN_SCORE are not shown.
 */

export const MIN_SCORE = 2;

const STOPWORDS = new Set(
  'a an and are as at be but by for from has have how in is it its of on or so that the this to was we what when where which why with you your'.split(' ')
);

export function termsFrom(...texts) {
  const words = texts
    .join(' ')
    .toLowerCase()
    .replace(/[’']/g, '')
    .split(/[^a-z0-9-]+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
  return [...new Set(words)];
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function scoreEntry(terms, entry) {
  let score = 0;
  const title = (entry.title ?? '').toLowerCase();
  const subtitle = (entry.subtitle ?? '').toLowerCase();
  const tags = (entry.tags ?? []).map((t) => t.toLowerCase());
  for (const term of terms) {
    const re = new RegExp(`\\b${escapeRe(term)}\\b`, 'i');
    if (tags.includes(term)) score += 4;
    else if (tags.some((t) => re.test(t))) score += 2;
    if (re.test(title)) score += 3;
    else if (re.test(subtitle)) score += 2;
    if (!tags.includes(term) && tags.some((t) => t.includes(term) && !re.test(t))) score += 1;
  }
  return score;
}

/**
 * Rank index entries for a set of terms.
 * @param {string[]} terms
 * @param {Array} index      entries {slug, title, subtitle, tags, ...}
 * @param {object} [opts]    {limit = 3, excludeSlug = null, minScore = MIN_SCORE}
 */
export function findRelated(terms, index, opts = {}) {
  const { limit = 3, excludeSlug = null, minScore = MIN_SCORE } = opts;
  return index
    .filter((e) => e.slug !== excludeSlug)
    .map((e) => ({ ...e, score: scoreEntry(terms, e) }))
    .filter((e) => e.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

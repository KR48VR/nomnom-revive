#!/usr/bin/env node
/**
 * build-related.mjs — precompute related posts for every archive post.
 *
 * Uses the same word-boundary matcher as the Phenomenon Engine (src/lib/matcher.js):
 * a post's tags + title/subtitle words are matched against every other post.
 * Runs as part of `npm run build`, so post pages ship related links with zero JS.
 *
 * Writes: src/data/related.json  { slug: [{slug, title, subtitle, date, hero}] }
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { termsFrom, findRelated } from '../src/lib/matcher.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const index = JSON.parse(readFileSync(join(root, 'archive', 'search-index.json'), 'utf8'));

// Post-to-post uses many terms, so demand a stronger overlap than the engine's
// two-term minimum before calling something "related".
const MIN_RELATED_SCORE = 6;

const related = {};
for (const post of index) {
  const terms = [
    ...post.tags.map((t) => t.toLowerCase()),
    ...termsFrom(post.title, post.subtitle),
  ];
  let matches = findRelated([...new Set(terms)], index, {
    limit: 3,
    excludeSlug: post.slug,
    minScore: MIN_RELATED_SCORE,
  });
  if (matches.length === 0) {
    // Fallback: nearest neighbours by date, so no post page ends in a dead end.
    matches = index
      .filter((e) => e.slug !== post.slug)
      .sort((a, b) => Math.abs(new Date(a.date) - new Date(post.date)) - Math.abs(new Date(b.date) - new Date(post.date)))
      .slice(0, 3);
  }
  related[post.slug] = matches.map(({ slug, title, subtitle, date, hero }) => ({ slug, title, subtitle, date, hero }));
}

mkdirSync(join(root, 'src', 'data'), { recursive: true });
writeFileSync(join(root, 'src', 'data', 'related.json'), JSON.stringify(related, null, 1));
console.log(`related sets for ${Object.keys(related).length} posts`);

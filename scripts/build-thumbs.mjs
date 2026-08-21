#!/usr/bin/env node
/**
 * build-thumbs.mjs — card-size thumbnails for post hero images.
 *
 * Cards render heroes at ~176x132 CSS px; loading the full-size images for
 * that wastes ~10x the bytes and drags down LCP on list pages. This scans
 * every post's heroImage frontmatter and writes a 704px-wide 3:2 cover crop
 * to public/images/thumbs/[slug].jpg (2x retina for the card slot).
 *
 * Runs as part of `npm run build`. Skips thumbs that are already newer than
 * their source, so incremental builds stay fast.
 */
import { readdirSync, readFileSync, mkdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const postsDir = join(root, 'src', 'content', 'posts');
const outDir = join(root, 'public', 'images', 'thumbs');
mkdirSync(outDir, { recursive: true });

let made = 0;
let skipped = 0;
let missing = 0;

for (const file of readdirSync(postsDir)) {
  if (!/\.(md|mdx)$/.test(file)) continue;
  const slug = file.replace(/\.(md|mdx)$/, '');
  const fm = readFileSync(join(postsDir, file), 'utf8').split('\n---')[0];
  const m = fm.match(/^heroImage:\s*"(\/images\/[^"]+)"/m);
  if (!m) continue;
  const src = join(root, 'public', m[1]);
  if (!existsSync(src)) {
    console.warn(`  hero missing on disk for ${slug}: ${m[1]}`);
    missing++;
    continue;
  }
  const dest = join(outDir, `${slug}.jpg`);
  if (existsSync(dest) && statSync(dest).mtimeMs >= statSync(src).mtimeMs) {
    skipped++;
    continue;
  }
  try {
    await sharp(src, { failOn: 'none', animated: false })
      .flatten({ background: '#fdf8f0' })
      .resize(704, 528, { fit: 'cover', position: 'attention' })
      .jpeg({ quality: 74, mozjpeg: true })
      .toFile(dest);
    made++;
  } catch (err) {
    console.warn(`  thumb failed for ${slug}: ${err.message}`);
    missing++;
  }
}
console.log(`thumbs: ${made} generated, ${skipped} up to date, ${missing} skipped`);

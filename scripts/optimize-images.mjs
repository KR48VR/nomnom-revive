#!/usr/bin/env node
/**
 * optimize-images.mjs — shrink the mirrored WordPress images for the web.
 *
 * Resizes anything wider than 1400px down to 1400px and recompresses JPEG/PNG
 * in place (same path, same format, so no content rewriting is needed).
 * A file is only overwritten when the optimized version is smaller.
 * GIFs are left untouched. Safe to re-run; already-small files just pass through.
 */
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const imgRoot = join(root, 'public', 'images', 'wp');
const MAX_WIDTH = 1400;

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(p);
    else yield p;
  }
}

let before = 0;
let after = 0;
let touched = 0;
let skipped = 0;

for (const file of walk(imgRoot)) {
  const ext = extname(file).toLowerCase();
  const size = statSync(file).size;
  before += size;
  if (ext !== '.jpg' && ext !== '.jpeg' && ext !== '.png') {
    after += size;
    skipped++;
    continue;
  }
  try {
    const img = sharp(file, { failOn: 'none' }).rotate(); // respect EXIF orientation
    const meta = await img.metadata();
    let pipeline = img;
    if ((meta.width ?? 0) > MAX_WIDTH) pipeline = pipeline.resize({ width: MAX_WIDTH });
    const buf =
      ext === '.png'
        ? await pipeline.png({ compressionLevel: 9, effort: 7 }).toBuffer()
        : await pipeline.jpeg({ quality: 78, mozjpeg: true }).toBuffer();
    if (buf.length < size) {
      writeFileSync(file, buf);
      after += buf.length;
      touched++;
    } else {
      after += size;
      skipped++;
    }
  } catch (err) {
    console.error(`  skip ${file}: ${err.message}`);
    after += size;
    skipped++;
  }
}

const mb = (n) => (n / 1024 / 1024).toFixed(1) + 'MB';
console.log(`optimized ${touched} files (${skipped} left as-is): ${mb(before)} -> ${mb(after)}`);

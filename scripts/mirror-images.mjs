#!/usr/bin/env node
/**
 * mirror-images.mjs — download every image referenced by post content from the
 * original site into public/images/wp/, so the new site is self-contained.
 *
 * Reads:  archive/images-manifest.json  (from extract-wxr.mjs)
 * Writes: public/images/wp/...          the mirrored files
 *         archive/image-report.json     { downloaded: {url: localPath}, failed: [{url, error}] }
 *
 * Re-run extract-wxr.mjs afterwards so post HTML is rewritten to the local paths.
 * Already-downloaded files are skipped, so the script is safe to re-run.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'archive', 'images-manifest.json'), 'utf8'));

const CONCURRENCY = 8;
const downloaded = {};
const failed = [];
let done = 0;

async function fetchOne({ url, local }) {
  if (!local) return;
  const dest = join(root, 'public', local);
  if (existsSync(dest) && statSync(dest).size > 0) {
    downloaded[url] = local;
    return;
  }
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(45000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0) throw new Error('empty body');
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, buf);
      downloaded[url] = local;
      return;
    } catch (err) {
      if (attempt === 3) {
        failed.push({ url, error: String(err.message ?? err) });
      } else {
        await new Promise((r) => setTimeout(r, attempt * 1500));
      }
    }
  }
}

const queue = [...manifest];
async function worker() {
  while (queue.length) {
    const item = queue.shift();
    await fetchOne(item);
    done++;
    if (done % 50 === 0) console.log(`  ${done}/${manifest.length}…`);
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));

writeFileSync(
  join(root, 'archive', 'image-report.json'),
  JSON.stringify({ downloaded, failed }, null, 2)
);
console.log(`downloaded: ${Object.keys(downloaded).length}, failed: ${failed.length}`);
if (failed.length) console.log(failed.map((f) => `  FAIL ${f.url} (${f.error})`).join('\n'));

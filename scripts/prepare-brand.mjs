#!/usr/bin/env node
/**
 * prepare-brand.mjs — recover the original NomNomenon mascot art (the
 * fingerprint explorers) from the old site and cut the pieces the new
 * design uses. Safe to re-run; overwrites public/images/brand/.
 *
 * Sources (all transparent PNGs from the original WordPress uploads):
 *   masthead  1150x120  wordmark + tagline + trio peeking (the old site header)
 *   lockup    1000x336  wordmark over the trio (compact, for narrow screens)
 *   trio      1498x946  full-size art (about page, 404)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'images', 'brand');
mkdirSync(out, { recursive: true });

const SOURCES = {
  masthead: 'https://www.nomnomenon.com/wp-content/uploads/2015/03/Untitled-design-2.png',
  lockup: 'https://www.nomnomenon.com/wp-content/uploads/2015/01/Screen-Shot-2015-01-10-at-11.34.55-pm_v2.png',
  trio: 'https://www.nomnomenon.com/wp-content/uploads/2015/03/Screen-Shot-2015-01-10-at-5.52.35-pm.png',
};

async function fetchBuf(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(45000) });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

const bufs = {};
for (const [name, url] of Object.entries(SOURCES)) {
  bufs[name] = await fetchBuf(url);
}

const png = (img) => img.png({ compressionLevel: 9, effort: 7 }).toBuffer();

/**
 * The originals were drawn on opaque white (the old theme's background).
 * Make the OUTSIDE white transparent via flood fill from the borders, so the
 * art sits directly on the new cream page — while eye whites and the white
 * gaps inside the fingerprint texture stay opaque.
 */
async function keyOutWhite(input, threshold = 238) {
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const isWhite = (i) => data[i] >= threshold && data[i + 1] >= threshold && data[i + 2] >= threshold;
  const visited = new Uint8Array(w * h);
  const queue = [];
  const push = (x, y) => {
    const p = y * w + x;
    if (!visited[p] && isWhite(p * 4)) {
      visited[p] = 1;
      queue.push(p);
    }
  };
  for (let x = 0; x < w; x++) {
    push(x, 0);
    push(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    push(0, y);
    push(w - 1, y);
  }
  while (queue.length) {
    const p = queue.pop();
    const x = p % w, y = (p / w) | 0;
    data[p * 4 + 3] = 0;
    if (x > 0) push(x - 1, y);
    if (x < w - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y < h - 1) push(x, y + 1);
  }
  return sharp(data, { raw: { width: w, height: h, channels: 4 } });
}

// Key out the white theme background from every source first.
const keyed = {};
for (const [name, buf] of Object.entries(bufs)) {
  keyed[name] = await (await keyOutWhite(buf)).png().toBuffer();
}

// 1. Header art, as-was (transparent).
writeFileSync(join(out, 'masthead.png'), await png(sharp(keyed.masthead)));
writeFileSync(join(out, 'lockup.png'), await png(sharp(keyed.lockup)));

// 2. Full trio for about/404 (trimmed to content, capped at 1200px wide).
writeFileSync(
  join(out, 'trio.png'),
  await png(sharp(keyed.trio).trim().resize({ width: 1200, withoutEnlargement: true }))
);

// 3. Individual "peeking" mascots cut from the masthead strip (torso-up crops,
//    made for sitting on an edge): smiley, oh!, and grin.
const peeks = {
  'peek-smiley': { left: 432, top: 0, width: 185, height: 120 },
  'peek-oh': { left: 640, top: 0, width: 185, height: 120 },
  'peek-grin': { left: 852, top: 0, width: 200, height: 120 },
};
for (const [name, region] of Object.entries(peeks)) {
  writeFileSync(join(out, `${name}.png`), await png(sharp(keyed.masthead).extract(region)));
}

// 4. Favicon: the red explorer from the full-size art (no text overlap
//    in that region), squared and scaled.
const face = sharp(keyed.trio).extract({ left: 545, top: 300, width: 420, height: 420 });
writeFileSync(join(out, 'favicon-face.png'), await png(face.clone().resize(128, 128)));
writeFileSync(join(root, 'public', 'favicon.png'), await png(face.clone().resize(48, 48)));

// 5. Sample the palette (for the design tokens; printed, not written).
const samples = {
  'yellow body': { left: 260, top: 650 },
  'red print': { left: 700, top: 560 },
  'coral limb': { left: 700, top: 800 },
  'khaki hat': { left: 700, top: 260 },
};
for (const [name, { left, top }] of Object.entries(samples)) {
  const { data } = await sharp(bufs.trio)
    .extract({ left, top, width: 24, height: 24 })
    .raw()
    .toBuffer({ resolveWithObject: true });
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] > 200) {
      r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
    }
  }
  const hex = (v) => Math.round(v / n).toString(16).padStart(2, '0');
  console.log(`${name}: #${hex(r)}${hex(g)}${hex(b)} (${n} px)`);
}
console.log('brand assets written to public/images/brand/');

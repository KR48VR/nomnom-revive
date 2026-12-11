#!/usr/bin/env node
/**
 * prepare-eyes.mjs — get the fingerprint explorers ready for googly eyes.
 *
 * For each mascot image in public/images/brand/ it finds the painted-in black
 * pupils, paints them out to eye-white, and measures each eye. Outputs:
 *   public/images/brand/<name>-blank.png   the art with empty eyes
 *   src/data/eyes.json                      per image: size + per eye the pupil
 *                                           rest position, eye centre, pupil
 *                                           size and how far it may travel
 * The Mascot component draws live pupils back on top, so with no JavaScript
 * the explorers look exactly like the original art.
 */
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const brand = join(root, 'public', 'images', 'brand');
const NAMES = ['masthead', 'lockup', 'trio', 'peek-smiley', 'peek-oh', 'peek-grin'];

const result = {};
for (const name of NAMES) {
  const { data, info } = await sharp(join(brand, `${name}.png`)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const at = (x, y) => (y * w + x) * 4;
  const isDark = (i) => data[i + 3] > 128 && data[i] < 70 && data[i + 1] < 70 && data[i + 2] < 70;
  const isLight = (i) => data[i + 3] > 128 && data[i] > 200 && data[i + 1] > 200 && data[i + 2] > 200;

  // 1. Dark, round, filled blobs next to eye-white = pupils.
  const seen = new Uint8Array(w * h);
  const pupils = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (seen[y * w + x] || !isDark(at(x, y))) continue;
    const pts = [];
    const q = [[x, y]];
    seen[y * w + x] = 1;
    while (q.length) {
      const [cx, cy] = q.pop();
      pts.push([cx, cy]);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const p = ny * w + nx;
        if (!seen[p] && isDark(p * 4)) { seen[p] = 1; q.push([nx, ny]); }
      }
    }
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const bw = Math.max(...xs) - Math.min(...xs) + 1, bh = Math.max(...ys) - Math.min(...ys) + 1;
    const fill = pts.length / (bw * bh), aspect = bw / bh;
    if (pts.length < 12 || fill < 0.55 || aspect < 0.6 || aspect > 1.6) continue;
    const cx = xs.reduce((a, b) => a + b, 0) / pts.length, cy = ys.reduce((a, b) => a + b, 0) / pts.length;
    const r = Math.max(bw, bh) / 2;
    let light = 0, tot = 0;
    for (let t = 0; t < 32; t++) {
      const a = (t / 32) * 2 * Math.PI;
      const xx = Math.round(cx + Math.cos(a) * (r + 2)), yy = Math.round(cy + Math.sin(a) * (r + 2));
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      tot++;
      if (isLight(at(xx, yy))) light++;
    }
    if (tot && light / tot >= 0.25) pupils.push({ pts, cx, cy, r });
  }

  // 2. Measure each eye: flood the eye-white around the pupil (bounded so it
  //    cannot leak), then paint the pupil out with the white we found.
  const eyes = [];
  for (const p of pupils) {
    const limit = p.r * 4;
    const inEye = new Uint8Array(w * h);
    const q = [];
    for (let t = 0; t < 48; t++) {
      const a = (t / 48) * 2 * Math.PI;
      const xx = Math.round(p.cx + Math.cos(a) * (p.r + 1.5)), yy = Math.round(p.cy + Math.sin(a) * (p.r + 1.5));
      if (xx >= 0 && yy >= 0 && xx < w && yy < h && isLight(at(xx, yy)) && !inEye[yy * w + xx]) { inEye[yy * w + xx] = 1; q.push([xx, yy]); }
    }
    let n = 0, sx = 0, sy = 0;
    const whites = [];
    while (q.length) {
      const [x, y] = q.pop();
      const i = at(x, y);
      n++; sx += x; sy += y;
      whites.push([data[i], data[i + 1], data[i + 2]]);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || inEye[ny * w + nx]) continue;
        if (Math.hypot(nx - p.cx, ny - p.cy) > limit) continue;
        if (isLight(at(nx, ny))) { inEye[ny * w + nx] = 1; q.push([nx, ny]); }
      }
    }
    // eye = eye-white plus the pupil itself
    const area = n + p.pts.length;
    const ex = (sx + p.cx * p.pts.length) / area, ey = (sy + p.cy * p.pts.length) / area;
    const eyeR = Math.sqrt(area / Math.PI);
    // the eye-white colour: median of the brightest half (skips the soft rim edge)
    whites.sort((a, b) => b[0] + b[1] + b[2] - (a[0] + a[1] + a[2]));
    const white = whites[Math.floor(whites.length / 4)];

    // the rim colour: reddish pixels just outside the eye
    const rims = [];
    for (let t = 0; t < 64; t++) {
      const a = (t / 64) * 2 * Math.PI;
      const xx = Math.round(ex + Math.cos(a) * (eyeR + 1.5)), yy = Math.round(ey + Math.sin(a) * (eyeR + 1.5));
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const i = at(xx, yy);
      if (data[i + 3] > 200 && data[i] > 170 && data[i] - data[i + 1] > 50) rims.push([data[i], data[i + 1], data[i + 2]]);
    }
    rims.sort((a, b) => a[1] - b[1]);
    const rim = rims.length ? rims[Math.floor(rims.length / 2)] : [232, 100, 100];

    // Paint out the pupil: inside the eye everything becomes eye-white; where
    // the pupil overlapped the rim, dark pixels get the rim's pink back.
    for (let y = Math.floor(p.cy - p.r - 4); y <= Math.ceil(p.cy + p.r + 4); y++) {
      for (let x = Math.floor(p.cx - p.r - 4); x <= Math.ceil(p.cx + p.r + 4); x++) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        if (Math.hypot(x - p.cx, y - p.cy) > p.r + 3.5) continue;
        const i = at(x, y);
        if (data[i + 3] === 0) continue;
        const [R, G, B] = [data[i], data[i + 1], data[i + 2]];
        const luma = (R + G + B) / 3;
        const neutral = Math.abs(R - G) < 40 && Math.abs(G - B) < 40 && Math.abs(R - B) < 40;
        const de = Math.hypot(x - ex, y - ey);
        let paint = null;
        if (de <= eyeR - 1.2 && (neutral || luma < 150)) paint = white;
        else if (luma < 150) paint = rim;
        if (paint) { data[i] = paint[0]; data[i + 1] = paint[1]; data[i + 2] = paint[2]; data[i + 3] = 255; }
      }
    }

    eyes.push({
      // everything as a fraction of the image, so it scales with the picture
      eyeX: +(ex / w).toFixed(5),
      eyeY: +(ey / h).toFixed(5),
      restX: +(p.cx / w).toFixed(5),
      restY: +(p.cy / h).toFixed(5),
      pupilW: +((p.r * 2) / w).toFixed(5),
      pupilH: +((p.r * 2) / h).toFixed(5),
      // how far (in pupil diameters) the pupil may move from the eye centre
      travel: +(Math.max(0, eyeR - p.r - 1) / (p.r * 2)).toFixed(3),
    });
  }

  // 3. Pair eyes into faces (for blinking together): nearest neighbour.
  eyes.sort((a, b) => a.eyeX - b.eyeX);
  eyes.forEach((e, i) => { e.face = Math.floor(i / 2); });

  await sharp(data, { raw: { width: w, height: h, channels: 4 } })
    .png({ compressionLevel: 9, effort: 7 })
    .toFile(join(brand, `${name}-blank.png`));
  result[name] = { width: w, height: h, eyes };
  console.log(`${name}: ${eyes.length} eyes, travel ${eyes.map((e) => e.travel).join(', ')}`);
}

writeFileSync(join(root, 'src', 'data', 'eyes.json'), JSON.stringify(result, null, 1));

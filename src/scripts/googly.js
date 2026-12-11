/**
 * Googly eyes for the fingerprint explorers (see components/Mascot.astro).
 * Pupils look toward the pointer (or wherever you tap), and each explorer
 * blinks now and then. Readers who ask for reduced motion get still eyes.
 */
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');

let pupils = [];
function collect() {
  pupils = [...document.querySelectorAll('.googly .pupil')].map((el) => ({
    el,
    box: el.closest('.googly'),
    ex: +el.dataset.ex,
    ey: +el.dataset.ey,
    pw: +el.dataset.pw,
    travel: +el.dataset.travel,
  }));
}

let px = null;
let py = null;
let frame = 0;

function look() {
  frame = 0;
  if (px === null) return;
  for (const p of pupils) {
    if (p.el.offsetParent === null) continue; // hidden (e.g. the other masthead)
    const r = p.box.getBoundingClientRect();
    if (!r.width || r.bottom < -200 || r.top > innerHeight + 200) continue;
    const cx = r.left + p.ex * r.width;
    const cy = r.top + p.ey * r.height;
    const dx = px - cx;
    const dy = py - cy;
    const d = Math.hypot(dx, dy) || 1;
    // close to the face the pupils only drift; further away they look hard
    const reach = Math.min(1, d / (p.pw * r.width * 5));
    const m = p.travel * reach;
    p.el.style.setProperty('--x', ((dx / d) * m).toFixed(3));
    p.el.style.setProperty('--y', ((dy / d) * m).toFixed(3));
  }
}

function aim(x, y) {
  px = x;
  py = y;
  if (!frame) frame = requestAnimationFrame(look);
}

function rest() {
  px = py = null;
  for (const p of pupils) {
    p.el.style.removeProperty('--x');
    p.el.style.removeProperty('--y');
  }
}

function blinkLoop(face) {
  const wait = 2500 + Math.random() * 4500;
  setTimeout(() => {
    if (!reduce.matches && !document.hidden) {
      face.forEach((el) => el.classList.add('shut'));
      setTimeout(() => face.forEach((el) => el.classList.remove('shut')), 140);
      // now and then a double blink, for comedy
      if (Math.random() < 0.2) {
        setTimeout(() => face.forEach((el) => el.classList.add('shut')), 260);
        setTimeout(() => face.forEach((el) => el.classList.remove('shut')), 400);
      }
    }
    blinkLoop(face);
  }, wait);
}

function start() {
  collect();
  if (!pupils.length) return;

  addEventListener('pointermove', (e) => !reduce.matches && aim(e.clientX, e.clientY), { passive: true });
  addEventListener('pointerdown', (e) => !reduce.matches && aim(e.clientX, e.clientY), { passive: true });
  addEventListener('scroll', () => px !== null && aim(px, py), { passive: true });
  document.documentElement.addEventListener('mouseleave', rest);
  reduce.addEventListener('change', () => reduce.matches && rest());

  // each explorer (two eyes in the same picture) blinks on its own clock
  const faces = new Map();
  for (const p of pupils) {
    const key = p.box;
    if (!faces.has(key)) faces.set(key, new Map());
    const byFace = faces.get(key);
    const f = p.el.dataset.face;
    if (!byFace.has(f)) byFace.set(f, []);
    byFace.get(f).push(p.el);
  }
  for (const byFace of faces.values()) for (const face of byFace.values()) blinkLoop(face);
}

start();

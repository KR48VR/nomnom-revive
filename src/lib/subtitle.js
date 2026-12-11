/**
 * Split a signature NomNomenon subtitle into its "ingredients" and its promise:
 *   "Sound. Shape. Satellite dishes. And how owls hunt for food…"
 *   → { stickers: ['Sound', 'Shape', 'Satellite dishes'],
 *       promise: 'And how owls hunt for food…' }
 * Returns null when a subtitle doesn't follow the pattern; callers then show
 * it as plain text.
 */
export function splitSubtitle(subtitle) {
  if (!subtitle) return null;
  const parts = subtitle
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const andAt = parts.findIndex((p) => /^and\b/i.test(p));
  let stickers;
  let promise;
  if (andAt >= 2 && andAt <= 5) {
    stickers = parts.slice(0, andAt);
    promise = parts.slice(andAt).join(' ');
  } else if (andAt === -1 && parts.length >= 3 && parts.length <= 6) {
    stickers = parts.slice(0, -1);
    promise = parts[parts.length - 1];
  } else {
    return null;
  }
  if (stickers.some((s) => s.split(/\s+/).length > 5 || s.length > 40)) return null;
  return { stickers: stickers.map((s) => s.replace(/[.!?]+$/, '')), promise };
}

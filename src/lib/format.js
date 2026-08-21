import taxonomy from '../data/taxonomy.json';

export function formatDate(date) {
  return new Date(date).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function readingTime(text) {
  const words = text
    .replace(/<[^>]+>/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(1, Math.round(words / 220));
}

const fallbackSlug = (name) =>
  name
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export function tagSlug(name) {
  return taxonomy.tags[name] ?? fallbackSlug(name);
}

export function categorySlug(name) {
  return taxonomy.categories[name] ?? fallbackSlug(name);
}

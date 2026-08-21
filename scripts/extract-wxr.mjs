#!/usr/bin/env node
/**
 * extract-wxr.mjs — parse the WordPress WXR export into a clean archive.
 *
 * Reads:  archive/wxr/*.xml            (the WordPress export)
 *         archive/image-report.json    (optional; produced by mirror-images.mjs)
 * Writes: archive/posts.json           clean text posts (no HTML)
 *         archive/posts-full.json      posts with processed HTML bodies
 *         archive/posts.csv            spreadsheet index
 *         archive/posts-combined.md    all posts in one Markdown file
 *         archive/voice-samples.json   title+subtitle+lede+tags (all posts)
 *         archive/voice-samples-slim.json  title+subtitle pairs for AI prompts
 *         archive/tag-index.json       tag -> posts
 *         archive/search-index.json    compact index for related-posts matching
 *         archive/images-manifest.json every image URL referenced by post content
 *         archive/pages.json           WordPress pages (for the About page, reference)
 *
 * Run `node scripts/extract-wxr.mjs` before `node scripts/import-posts.mjs`.
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wxrDir = join(root, 'archive', 'wxr');
const outDir = join(root, 'archive');
mkdirSync(outDir, { recursive: true });

const xmlFile = readdirSync(wxrDir).find((f) => f.endsWith('.xml'));
if (!xmlFile) {
  console.error('No .xml export found in archive/wxr/');
  process.exit(1);
}
const xml = readFileSync(join(wxrDir, xmlFile), 'utf8');

// Optional report from mirror-images.mjs: { downloaded: {url: localPath}, failed: [url] }
let imageReport = { downloaded: {}, failed: [] };
const reportPath = join(outDir, 'image-report.json');
if (existsSync(reportPath)) {
  imageReport = JSON.parse(readFileSync(reportPath, 'utf8'));
}

/* ---------------- WXR parsing (regex-based; WXR is machine-generated and regular) ---------------- */

const items = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];

function field(item, tag) {
  const m = item.match(new RegExp(`<${tag}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${tag}>`));
  return m ? m[1] : '';
}
function contentOf(item) {
  const m = item.match(/<content:encoded><!\[CDATA\[([\s\S]*?)\]\]><\/content:encoded>/);
  return m ? m[1] : '';
}
function taxonomies(item) {
  const tags = [];
  const cats = [];
  for (const m of item.matchAll(/<category domain="(post_tag|category)" nicename="([^"]*)"><!\[CDATA\[([\s\S]*?)\]\]><\/category>/g)) {
    // WordPress percent-encodes non-ASCII nicenames (e.g. CJK tags); decode so
    // routes are built from the real characters and links resolve on any host.
    let slug = m[2];
    if (slug.includes('%')) {
      try {
        slug = decodeURIComponent(slug);
      } catch {}
    }
    const entry = { slug, name: decodeEntities(m[3]) };
    (m[1] === 'post_tag' ? tags : cats).push(entry);
  }
  return { tags, cats };
}
function metaValue(item, key) {
  const re = new RegExp(
    `<wp:meta_key><!\\[CDATA\\[${key}\\]\\]></wp:meta_key>\\s*<wp:meta_value><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></wp:meta_value>`
  );
  const m = item.match(re);
  return m ? m[1] : null;
}

function decodeEntities(s) {
  return s
    .replace(/&nbsp;| /g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#8217;|&rsquo;/g, '’')
    .replace(/&#8216;|&lsquo;/g, '‘')
    .replace(/&#8220;|&ldquo;/g, '“')
    .replace(/&#8221;|&rdquo;/g, '”')
    .replace(/&#8211;|&ndash;/g, '–')
    .replace(/&#8212;|&mdash;/g, '—')
    .replace(/&#8230;|&hellip;/g, '…');
}

/* ---------------- attachment map (for featured images) ---------------- */

const attachmentUrl = new Map(); // post_id -> URL
for (const it of items) {
  if (field(it, 'wp:post_type') === 'attachment') {
    const m = it.match(/<wp:attachment_url><!\[CDATA\[([\s\S]*?)\]\]><\/wp:attachment_url>/);
    if (m) attachmentUrl.set(field(it, 'wp:post_id'), m[1]);
  }
}

/* ---------------- URL normalization ---------------- */

function normalizeHost(url) {
  return url
    .replace(/^https?:\/\/(?:i[0-9]\.wp\.com\/)?(?:www\.)?nomnomenon\.com/, 'https://www.nomnomenon.com')
    .replace(/^https?:\/\/i[0-9]\.wp\.com\/www\.nomnomenon\.com/, 'https://www.nomnomenon.com')
    .replace(/^https?:\/\/a93\.eb0\.myftpupload\.com/, 'https://www.nomnomenon.com')
    .replace(/^\/\/(?:www\.)?nomnomenon\.com/, 'https://www.nomnomenon.com');
}

// https://www.nomnomenon.com/wp-content/uploads/2017/10/owl.jpg -> /images/wp/2017/10/owl.jpg
function localImagePath(url) {
  const m = normalizeHost(url).match(/\/wp-content\/uploads\/(.+)$/);
  if (!m) return null;
  return '/images/wp/' + m[1].split('?')[0];
}

const OLD_LOGO_RE = /Screen-Shot-2015-01-10-at-6\.02\.39/;

/* ---------------- content cleaning pipeline ---------------- */

const manifest = new Set(); // remote image URLs referenced by published content

function registerImage(url) {
  const n = normalizeHost(url);
  if (/\/wp-content\/uploads\//.test(n)) manifest.add(n);
  return n;
}

/** Resolve an uploads URL to a local path if the mirror has it; otherwise keep remote. */
function resolveImageSrc(url) {
  const n = registerImage(url);
  const local = localImagePath(n);
  if (local && imageReport.downloaded[n]) return local;
  return n;
}

function youtubeEmbed(url) {
  const idMatch = url.match(/(?:youtu\.be\/|[?&]v=|\/embed\/)([\w-]{6,})/);
  if (!idMatch) return null;
  const id = idMatch[1];
  let start = 0;
  const t = url.match(/[?&#](?:t|start)=([\dhms]+)/);
  if (t) {
    const v = t[1];
    if (/^\d+s?$/.test(v)) start = parseInt(v, 10);
    else {
      const h = v.match(/(\d+)h/), mnt = v.match(/(\d+)m/), sec = v.match(/(\d+)s/);
      start = (h ? +h[1] * 3600 : 0) + (mnt ? +mnt[1] * 60 : 0) + (sec ? +sec[1] : 0);
    }
  }
  const startQ = start ? `?start=${start}` : '';
  return `<div class="video-embed"><iframe loading="lazy" src="https://www.youtube-nocookie.com/embed/${id}${startQ}" title="YouTube video" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe></div>`;
}

// Old WordPress permalinks that no longer match a published slug: date-prefixed
// URLs are handled generically; these are renamed (or ellipsis-mangled) slugs.
const LINK_ALIASES = {
  'are-we-stew-talking-about-science': 'stew-talking-science',
  'yes-its-true-yes-its-true-im-so-happy-to-be-stuck-with-you': 'yes-true-yes-true-im-happy-stuck',
  'once-you-meat-me-you-will-be-soy-turned-on': 'meat-will-soy-turned',
  'all-set-for-a-jelly-good-time': 'set-jelly-good-time',
  'how-the-west-came-from-behind-to-ketchup-with-the-east': 'west-came-behind-ketchup-east',
  'its-ironic-that-nacl-makes-meat-juicier': 'ironic-nacl-makes-meat-juicier',
  'i-have-a-sweet-tooth-but-i-prefer-something-nasa-sweet': 'sweet-tooth-prefer-something-nasa-sweet',
  'caramelization-b…-sugar-baby-burn': 'caramelization-burn-sugar-baby-burn',
  'okama-sutra-desi…lture-technology': 'okama-sutra-design-culture-technology',
  'maillard-reactio…ow-now-brown-cow': 'maillard-reaction-how-now-brown-cow',
  'slice-slice-baby…molecular-forces': 'slice-slice-baby-cutting-covalent-bond-intermolecular-forces',
  'about-nomnomenon': 'about',
};

const BLOCK_RE = /^<(h[1-6]|figure|blockquote|ul|ol|div|iframe|table|hr|pre)[\s>]/i;

function cleanContent(raw, slugSet, tagSlugSet = new Set()) {
  let c = raw.replace(/\r\n/g, '\n');

  // Kill scripts and ad markup outright.
  c = c.replace(/<script[\s\S]*?<\/script>/gi, '');
  c = c.replace(/<ins class="adsbygoogle[\s\S]*?<\/ins>/gi, '');
  c = c.replace(/<!--more-->/g, '\n\n');
  c = c.replace(/<!--[\s\S]*?-->/g, '');

  // Normalize hosts before any matching.
  c = c.replace(/(src|href)="([^"]+)"/g, (all, attr, url) => `${attr}="${normalizeHost(url)}"`);

  // The old theme hardcoded low-contrast gray (#999999) on credits and small
  // print. Our stylesheet styles those properly — drop the inline gray.
  c = c.replace(/\s*style="[^"]*#999(?:999)?[^"]*"/gi, '');

  // Remove the old promo closers. Every variant ("Like this? …", "Two-time us…",
  // "Be my air supply and like us…") links to facebook.com/wearenomnomenon and
  // usually carries a tiny logo image — drop any paragraph-chunk containing that link.
  c = c
    .split(/\n\s*\n/)
    .map((chunk) => {
      if (!/facebook\.com\/wearenomnomenon/i.test(chunk)) return chunk;
      // Short chunks are pure promo — drop whole. In long mixed chunks (promo
      // glued to real prose) cut only the physical promo line(s).
      if (chunk.length < 600) return '';
      return chunk
        .split('\n')
        .filter((line) => !/facebook\.com\/wearenomnomenon/i.test(line))
        .join('\n');
    })
    .filter((chunk) => chunk.trim())
    .join('\n\n');
  c = c.replace(new RegExp(`<em>\\s*(?:<a[^>]*>)?<img[^>]*${OLD_LOGO_RE.source}[^>]*>(?:</a>)?[\\s\\S]{0,900}?</em>`, 'g'), '');
  c = c.replace(new RegExp(`(?:<a[^>]*>)?<img[^>]*${OLD_LOGO_RE.source}[^>]*>(?:</a>)?`, 'g'), '');
  c = c.replace(/<em>[^<]*Like this\?[\s\S]{0,900}?<\/em>/g, '');
  c = c.replace(/^\s*Like this\?.{0,500}$/gm, '');

  // Gutenberg embed blocks: <figure class="wp-block-embed…"><div class="wp-block-embed__wrapper">URL</div></figure>
  c = c.replace(/<figure class="wp-block-embed[^"]*"><div class="wp-block-embed__wrapper">\s*(\S+)\s*<\/div>(?:<figcaption[^>]*>([\s\S]*?)<\/figcaption>)?<\/figure>/g, (_, url, cap) => {
    const yt = /youtube\.com|youtu\.be/.test(url) ? youtubeEmbed(url) : null;
    if (yt) return yt;
    const label = /instagram\.com/.test(url) ? 'Watch this one on Instagram' : url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0];
    return `<p class="embed-link"><a href="${url}" rel="noopener">▶ ${cap ? cap.trim() : label}</a></p>`;
  });

  // [caption] shortcode -> <figure>
  c = c.replace(/\[caption[^\]]*\]([\s\S]*?)\[\/caption\]/g, (_, inner) => {
    const img = inner.match(/<a[^>]*>\s*<img[^>]*>\s*<\/a>|<img[^>]*>/);
    const imgHtml = img ? img[0] : '';
    const caption = inner.replace(/<a[^>]*>\s*<img[^>]*>\s*<\/a>|<img[^>]*>/g, '').trim();
    return `<figure class="wp-caption">${imgHtml}${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`;
  });
  c = c.replace(/\[\/?(embed|gallery|video|audio)[^\]]*\]/g, '');

  // Bare video URLs on their own line -> lazy embeds.
  c = c.replace(/^\s*(https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\/[^\s<]+)\s*$/gm, (_, url) => youtubeEmbed(url) ?? `<p><a href="${url}">${url}</a></p>`);
  c = c.replace(/^\s*(https?:\/\/(?:www\.)?vimeo\.com\/(\d+)[^\s<]*)\s*$/gm, (_, url, id) =>
    `<div class="video-embed"><iframe loading="lazy" src="https://player.vimeo.com/video/${id}" title="Vimeo video" allowfullscreen></iframe></div>`);

  // Existing YouTube/Vimeo iframes: rebuild them into the standard embed
  // (privacy-enhanced host, title attribute, lazy loading, responsive wrapper).
  c = c.replace(/<iframe[^>]*src="([^"]*(?:youtube(?:-nocookie)?\.com|player\.vimeo\.com)[^"]*)"[^>]*>[\s\S]*?<\/iframe>/gi, (all, src) => {
    const abs = src.startsWith('//') ? 'https:' + src : src;
    if (/vimeo/.test(abs)) {
      const id = abs.match(/video\/(\d+)/);
      return id
        ? `<div class="video-embed"><iframe loading="lazy" src="https://player.vimeo.com/video/${id[1]}" title="Vimeo video" allowfullscreen></iframe></div>`
        : all;
    }
    return youtubeEmbed(abs) ?? all;
  });
  // Anything else iframe-shaped: at least lazy-load and wrap it.
  c = c.replace(/<iframe(?![^>]*loading=)/g, '<iframe loading="lazy"');
  c = c.replace(/(?<!<div class="video-embed">)(<iframe[^>]*(?:youtube|vimeo)[^>]*>[\s\S]*?<\/iframe>)/g, '<div class="video-embed">$1</div>');

  // Subtitle: first <h4> block near the top.
  let subtitle = null;
  const h4 = c.match(/^\s*<h4[^>]*>([\s\S]*?)<\/h4>/);
  if (h4) {
    const text = decodeEntities(h4[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (text && text.length < 400) {
      subtitle = text;
      // Many early posts put their title-card image INSIDE the subtitle <h4> —
      // keep any image markup, drop only the text.
      const keptImages = (h4[0].match(/<a[^>]*>\s*<img[^>]*>\s*<\/a>|<img[^>]*>/g) ?? []).join('\n');
      c = c.replace(h4[0], keptImages ? `${keptImages}\n\n` : '');
    }
  }
  if (!subtitle) {
    // Brief §8.2 heuristic: short first paragraph of two+ capitalized period-separated phrases.
    const firstPara = c.trim().split(/\n\s*\n/)[0] ?? '';
    const text = decodeEntities(firstPara.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (text.length > 0 && text.length < 250 && /^[A-Z][^.]+\.\s+[A-Z][^.]+\./.test(text)) {
      subtitle = text;
      c = c.replace(firstPara, '');
    }
  }

  // Old-theme section labels.
  c = c.replace(/(?:<strong>|<b>)\s*1-Minute[\s ]*(?:NomNom|Marvels?)\s*(?:<\/strong>|<\/b>)\s*/gi, '');
  c = c.replace(/(?:^|\n)\s*(?:<strong>|<b>)\s*Second Helpings\s*(?:<\/strong>|<\/b>)\s*/gi, '\n\n<h2>Second Helpings</h2>\n\n');

  // Internal links -> relative paths for published slugs; uploads links -> local images.
  c = c.replace(/href="https:\/\/www\.nomnomenon\.com\/([^"]*)"/g, (all, path) => {
    const clean = path.replace(/\/$/, '').split(/[?#]/)[0];
    if (/^wp-content\/uploads\//.test(clean)) {
      return `href="${resolveImageSrc('https://www.nomnomenon.com/' + clean)}"`;
    }
    // Tag archive links (decode WordPress-percent-encoded CJK slugs).
    const tagMatch = clean.match(/^tag\/(.+)$/);
    if (tagMatch) {
      let t = tagMatch[1];
      try {
        if (t.includes('%')) t = decodeURIComponent(t);
      } catch {}
      if (tagSlugSet.has(t)) return `href="/tag/${t}/"`;
      return all;
    }
    // Old date-based permalinks (/2015/02/slug/) and renamed slugs.
    const dateless = clean.replace(/^20\d\d\/\d\d(?:\/\d\d)?\//, '');
    const target = slugSet.has(dateless) ? dateless : LINK_ALIASES[dateless];
    if (target) return `href="/${target}/"`;
    return all; // keep absolute for anything else (old pages, feeds, etc.)
  });

  // Images: register + point at the local mirror.
  c = c.replace(/<img([^>]*?)src="([^"]+)"([^>]*?)\/?>/g, (_, pre, src, post) => {
    const finalSrc = resolveImageSrc(src);
    let attrs = (pre + ' ' + post).replace(/\s+/g, ' ').replace(/\/\s*$/, '').trim();
    if (!/loading=/.test(attrs)) attrs += ' loading="lazy"';
    if (!/decoding=/.test(attrs)) attrs += ' decoding="async"';
    return `<img src="${finalSrc}" ${attrs}>`;
  });

  // "Feed Me!" closer -> tryThis callout. Runs AFTER link/image localization so
  // the callout's own images and links are local too. The label appears as a
  // standalone <strong> or glued to the end of a <strong> that also wraps an
  // image, so normalize every variant to a marker first, then capture from the
  // marker up to the photo-credits (<h6>) or the end of the post.
  let tryThis = null;
  c = c.replace(/(?:<strong>|<b>)\s*Feed\s*[Mm]e!?\s*(?:<\/strong>|<\/b>)/g, '@@FEEDME@@');
  c = c.replace(/Feed\s*[Mm]e!?\s*(<\/strong>|<\/b>)/g, '$1@@FEEDME@@');
  c = c.replace(/<(strong|b)>\s*<\/\1>/g, '');
  const markerIdx = c.indexOf('@@FEEDME@@');
  if (markerIdx !== -1) {
    const after = c.slice(markerIdx + '@@FEEDME@@'.length);
    const stop = after.search(/<h6/);
    const section = (stop === -1 ? after : after.slice(0, stop)).trim();
    const tail = stop === -1 ? '' : after.slice(stop);
    if (section.length < 1500 && !/<h[1-5]/.test(section)) {
      tryThis = section;
      c = (c.slice(0, markerIdx).trimEnd() + '\n\n' + tail).trim();
    } else {
      c = c.slice(0, markerIdx) + '\n\n<h2>Feed Me!</h2>\n\n' + after;
    }
    c = c.replace(/@@FEEDME@@/g, ''); // safety: strip any further markers
  }

  // Drop &nbsp;-only lines, empty headings/paragraphs, stray whitespace.
  c = c
    .replace(/^[\s ]*(?:&nbsp;| )[\s ]*$/gm, '')
    .replace(/<(h[1-6]|p|em|strong)[^>]*>[\s ]*(?:&nbsp;)?[\s ]*<\/\1>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // Photo credits and old small-print: h6 -> styled paragraph.
  c = c.replace(/<h6[^>]*>([\s\S]*?)<\/h6>/g, (_, inner) => {
    const t = inner.trim();
    return t ? `<p class="post-credits">${t}</p>` : '';
  });

  // wpautop: wrap loose text in <p>, single newlines -> <br>. Works line-by-line
  // within each blank-line-separated chunk so block elements (video embeds,
  // figures, headings) sitting mid-chunk are never nested inside a <p>.
  const chunks = c.split(/\n\s*\n/);
  const htmlChunks = chunks.map((chunk) => {
    const out = [];
    let buf = [];
    const flush = () => {
      if (buf.length) {
        out.push(`<p>${buf.join('<br>\n')}</p>`);
        buf = [];
      }
    };
    for (const line of chunk.split('\n')) {
      const l = line.trim();
      if (!l) continue;
      if (BLOCK_RE.test(l) || /^<p[\s>]/i.test(l) || /^<\//.test(l)) {
        flush();
        out.push(l);
      } else {
        buf.push(l);
      }
    }
    flush();
    return out.join('\n');
  });
  let html = htmlChunks.filter(Boolean).join('\n');

  // Final tidy: empty paragraphs again (post-wrap).
  html = html.replace(/<p>[\s ]*(?:&nbsp;)*[\s ]*<\/p>/g, '').trim();

  return { html, subtitle, tryThis };
}

function toPlainText(html) {
  return decodeEntities(
    html
      .replace(/<figcaption>[\s\S]*?<\/figcaption>/g, '')
      .replace(/<div class="video-embed">[\s\S]*?<\/div>/g, '')
      .replace(/<br\s*\/?>/g, '\n')
      .replace(/<\/(p|h[1-6]|figure|li)>/g, '\n\n')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* ---------------- extract published posts ---------------- */

const postItems = items.filter(
  (it) => field(it, 'wp:post_type') === 'post' && field(it, 'wp:status') === 'publish'
);
const slugSet = new Set(postItems.map((it) => field(it, 'wp:post_name')));
const tagSlugSet = new Set(postItems.flatMap((it) => taxonomies(it).tags.map((t) => t.slug)));

const posts = [];
for (const it of postItems) {
  const slug = field(it, 'wp:post_name');
  const { tags, cats } = taxonomies(it);
  const raw = contentOf(it);
  const { html, subtitle, tryThis } = cleanContent(raw, slugSet, tagSlugSet);
  const plain = toPlainText(html);
  const tryThisText = tryThis ? toPlainText(tryThis) : null;

  // Hero image: featured image if set, else first image in the body.
  let hero = null;
  let heroAlt = '';
  const thumbId = metaValue(it, '_thumbnail_id');
  if (thumbId && attachmentUrl.has(thumbId)) {
    hero = resolveImageSrc(attachmentUrl.get(thumbId));
  }
  const firstImg = html.match(/<img src="([^"]+)"([^>]*)>/);
  if (!hero && firstImg) hero = firstImg[1];
  if (firstImg) {
    const alt = firstImg[2].match(/alt="([^"]*)"/);
    if (alt) heroAlt = decodeEntities(alt[1]);
  }

  posts.push({
    id: field(it, 'wp:post_id'),
    slug,
    title: decodeEntities(field(it, 'title')).trim(),
    link: `https://www.nomnomenon.com/${slug}/`,
    date: field(it, 'wp:post_date'),
    tags: tags.map((t) => t.name),
    tagSlugs: Object.fromEntries(tags.map((t) => [t.name, t.slug])),
    categories: cats.map((t) => t.name),
    categorySlugs: Object.fromEntries(cats.map((t) => [t.name, t.slug])),
    excerpt: decodeEntities(field(it, 'excerpt:encoded') ?? '').trim(),
    subtitle: subtitle ?? '',
    tryThis: tryThisText,
    tryThisHtml: tryThis,
    heroImage: hero,
    heroAlt,
    content: plain,
    contentHtml: html,
    word_count: plain ? plain.split(/\s+/).length : 0,
  });
}
posts.sort((a, b) => (a.date < b.date ? 1 : -1));

/* ---------------- pages (reference for /about) ---------------- */

const pages = items
  .filter((it) => field(it, 'wp:post_type') === 'page' && field(it, 'wp:status') === 'publish')
  .map((it) => ({
    slug: field(it, 'wp:post_name'),
    title: decodeEntities(field(it, 'title')).trim(),
    contentHtml: cleanContent(contentOf(it), slugSet, tagSlugSet).html,
  }));

/* ---------------- outputs ---------------- */

const stripForJson = ({ contentHtml, tryThisHtml, tagSlugs, categorySlugs, ...rest }) => rest;

writeFileSync(join(outDir, 'posts.json'), JSON.stringify(posts.map(stripForJson), null, 2));
writeFileSync(join(outDir, 'posts-full.json'), JSON.stringify(posts, null, 2));
writeFileSync(join(outDir, 'pages.json'), JSON.stringify(pages, null, 2));

// CSV index
const csvEsc = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
const csv = [
  'id,date,slug,title,tags,categories,word_count,link,excerpt',
  ...posts.map((p) =>
    [p.id, p.date, p.slug, csvEsc(p.title), csvEsc(p.tags.join('|')), csvEsc(p.categories.join('|')), p.word_count, p.link, csvEsc(p.subtitle)].join(',')
  ),
].join('\n');
writeFileSync(join(outDir, 'posts.csv'), csv);

// Combined markdown
const combined = posts
  .map((p) => `# ${p.title}\n\n*${p.subtitle}*\n\n${p.date} — tags: ${p.tags.join(', ')}\n\n${p.content}\n\n---\n`)
  .join('\n');
writeFileSync(join(outDir, 'posts-combined.md'), combined);

// Voice samples
writeFileSync(
  join(outDir, 'voice-samples.json'),
  JSON.stringify(
    posts.map((p) => ({
      title: p.title,
      subtitle: p.subtitle,
      lede: p.content.split(/\n\n/).find((x) => x.length > 40)?.slice(0, 300) ?? '',
      tags: p.tags,
    })),
    null,
    2
  )
);
const withSubs = posts.filter((p) => p.subtitle && /\band (how|why|where|what|when)\b/i.test(p.subtitle));
writeFileSync(
  join(outDir, 'voice-samples-slim.json'),
  JSON.stringify(withSubs.slice(0, 60).map((p) => ({ title: p.title, subtitle: p.subtitle })), null, 2)
);

// Tag index
const tagIndex = {};
for (const p of posts) for (const t of p.tags) (tagIndex[t] ??= []).push(p.slug);
writeFileSync(join(outDir, 'tag-index.json'), JSON.stringify(tagIndex, null, 2));

// Search index (compact; used for related-posts + client search)
writeFileSync(
  join(outDir, 'search-index.json'),
  JSON.stringify(
    posts.map((p) => ({
      slug: p.slug,
      title: p.title,
      subtitle: p.subtitle,
      tags: p.tags,
      date: p.date.slice(0, 10),
      hero: p.heroImage,
    }))
  )
);

// Image manifest for mirror-images.mjs
writeFileSync(
  join(outDir, 'images-manifest.json'),
  JSON.stringify(
    [...manifest].sort().map((url) => ({ url, local: localImagePath(url) })),
    null,
    2
  )
);

/* ---------------- stats ---------------- */

const noSub = posts.filter((p) => !p.subtitle);
const heroes = posts.filter((p) => p.heroImage).length;
const localHeroes = posts.filter((p) => p.heroImage?.startsWith('/images/')).length;
console.log(`posts: ${posts.length}`);
console.log(`total words: ${posts.reduce((a, p) => a + p.word_count, 0)}`);
console.log(`with subtitle: ${posts.length - noSub.length} (missing: ${noSub.map((p) => p.slug).join(', ') || 'none'})`);
console.log(`with tryThis: ${posts.filter((p) => p.tryThis).length}`);
console.log(`with hero: ${heroes} (${localHeroes} local)`);
console.log(`unique tags: ${Object.keys(tagIndex).length}`);
console.log(`unique categories: ${[...new Set(posts.flatMap((p) => p.categories))].length}`);
console.log(`images referenced: ${manifest.size}`);
console.log(`image report: ${Object.keys(imageReport.downloaded).length} downloaded, ${imageReport.failed.length} failed`);

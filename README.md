# NomNomenon — rebuilt

The modern home of [nomnomenon.com](https://www.nomnomenon.com), the *Phenomenal
Food-nomenon Explorer*. All 194 posts from the 2012–2023 WordPress era, re-plated
as a fast static site — plus the **Phenomenon Engine**, an AI feature that cooks
up new posts in the house voice.

Built with [Astro](https://astro.build) + Tailwind CSS, deployed on Cloudflare Pages.

## Quick start

```bash
npm install
npm run dev        # local preview at http://localhost:4321
npm run build      # production build into dist/
npm run preview    # serve the production build locally
```

## How do I add a new post?

1. Create `src/content/posts/my-new-slug.md` (the filename becomes the URL: `/my-new-slug/`).
2. Start it with frontmatter:

   ```yaml
   ---
   title: "Wanna gas which beers have balls?"
   date: "2026-06-01"
   subtitle: "Bubbles. Nitrogen. Widgets. And why stout pours like a storm."
   tags: ["beer", "nitrogen", "bubbles"]
   categories: ["Brain Food"]
   tryThis: "Pour a stout and a lager side by side and watch which bubbles sink."
   heroImage: "/images/wp/2026/06/my-photo.jpg"   # optional
   heroAlt: "a settling pint of stout"             # optional
   ---
   ```

3. Write the body in normal Markdown below the frontmatter.
4. **New posts should end with a citation block** — trust is the moat:

   ```markdown
   ---

   **Sources & further reading:**

   - [Author, "Title," Publication, Year](https://example.com)
   ```

5. Commit and push to `main` — Cloudflare Pages builds and deploys automatically.

Images go in `public/images/` and are referenced as `/images/...`.

To preview a draft without publishing, set `draft: true` in the frontmatter
(it will render in `npm run dev` but be excluded from the production build).

## Project tour

```
archive/                  the canonical WordPress archive (source of truth)
  wxr/…xml                original WordPress export
  posts.json              all 194 posts, clean text
  posts-full.json         same, with processed HTML (feeds the import)
  voice-samples-slim.json title+subtitle pairs that teach the engine the voice
  search-index.json       compact index for search + related posts
scripts/
  prepare-brand.mjs       recovers the original fingerprint-explorer mascot art
  prepare-eyes.mjs        paints out the mascots' pupils for the googly eyes (npm run eyes)
  extract-wxr.mjs         WXR export -> archive JSON (run twice: before/after mirror)
  mirror-images.mjs       downloads post images from the original site
  optimize-images.mjs     resizes + recompresses the mirrored images
  import-posts.mjs        archive -> src/content/posts/*.md (+ engine voice module)
  build-related.mjs       precomputes related posts (runs inside `npm run build`)
src/
  content/posts/          one Markdown file per post — this is the site's content
  pages/                  home, [slug], tag/, category/, archive/, engine, search, about
  components/             PostCard, TagChip, TryThis, RelatedPosts, Mascot (googly eyes), …
  lib/matcher.js          the word-boundary scorer shared by search/related/engine
functions/api/generate.js the Phenomenon Engine's Cloudflare Pages Function
public/images/brand/      the mascots: masthead, lockup, trio, peeking singles, favicon
public/images/wp/         mirrored WordPress images (self-contained — no old-site dependency)
```

The full WordPress-to-site pipeline can be replayed with `npm run pipeline`
(only needed if the archive itself changes — day-to-day you just add Markdown files).

## Deploying to Cloudflare Pages

1. Push this repo to GitHub.
2. In the Cloudflare dashboard: **Workers & Pages → Create → Pages → Connect to Git**, pick the repo.
3. Build settings: framework preset **Astro**, build command `npm run build`, output directory `dist`.
4. For the Phenomenon Engine, add in the project's **Settings**:
   - **Variables and secrets** → add secret `ANTHROPIC_API_KEY` (get one at [console.anthropic.com](https://console.anthropic.com)).
   - *(Optional)* **Bindings** → add a KV namespace binding named `NOMNOM_KV` — this turns on
     response caching (identical food+concept pairs are served from cache for 24h) and
     server-side rate limiting (default 5 generations per IP per day; override with a
     `RATE_LIMIT_PER_DAY` variable).
   - *(Optional)* `CLAUDE_MODEL` variable to change the model (default `claude-haiku-4-5`).
5. Custom domain: **Custom domains → add `www.nomnomenon.com`** (and `nomnomenon.com`) once
   you're ready to cut over DNS. Old post URLs keep working — the slugs are unchanged.

The site works fully without the API key — the engine page just serves a friendly
"kitchen's closed" message until the key is added.

## Owner FAQ

- **How much does hosting cost?** Cloudflare Pages free tier covers this site comfortably.
  The engine costs roughly $0.001–0.003 per generation on Claude Haiku 4.5; with the free
  tier capped at 5/day per visitor, costs stay at pennies unless traffic is enormous.
- **Can I move off this later?** Yes. The content is plain Markdown in `src/content/posts/`
  and the canonical archive lives in `archive/` — portable to any platform.
- **What about a paid tier for the engine?** The Pages Function already checks a rate limit;
  gate unlimited use behind Cloudflare Access or a Stripe-issued token checked in
  `functions/api/generate.js` when the time comes.
- **RSS?** `/feed.xml`. **Sitemap?** `/sitemap-index.xml` (with `/sitemap.xml` redirecting).

## Known gap: the 2 engine-created drafts

The brief counts 196 posts: the 194 published WordPress posts **plus 2 engine-created
drafts co-written recently**. Those 2 drafts were never in WordPress, so they are not in
the WXR export this site was built from — the site currently carries the 194 published
posts. When the owner supplies the 2 drafts, add them as Markdown files per
"How do I add a new post?" above (with a Sources & further reading block).

## What's deliberately not here (yet)

- Hero images for old posts beyond what the original posts contained (each post keeps its
  original images; a consistent illustrated house style is a Phase-2 decision).
- Newsletter provider (drop a Substack/Beehiiv embed into `src/layouts/Base.astro` footer
  or a dedicated component when chosen).
- Comments (Giscus is the planned zero-infra option).

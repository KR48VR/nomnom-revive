/**
 * POST /api/generate — the Phenomenon Engine's server half (Cloudflare Pages Function).
 *
 * Receives { food, concept }, builds a voice-grounded prompt from real archive
 * title+subtitle pairs, calls the Claude API, and returns:
 *   { titles: [3 options], subtitle, body, tryThis }
 *
 * Configuration (Cloudflare Pages project settings):
 *   ANTHROPIC_API_KEY   (secret, required)
 *   CLAUDE_MODEL        (optional, default "claude-haiku-4-5")
 *   RATE_LIMIT_PER_DAY  (optional, default 5)
 *   NOMNOM_KV           (optional KV namespace binding: response cache + IP rate limits)
 *
 * Without the KV binding the function still works — it just skips server-side
 * rate limiting and caching. Without the API key it returns a friendly 503.
 */
import Anthropic from '@anthropic-ai/sdk';
import voiceSamples from './voice-samples.js';

const MAX_INPUT_LEN = 60;
const CACHE_TTL_SECONDS = 24 * 60 * 60;

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });
}

function pickSamples(n) {
  const pool = [...voiceSamples];
  const picked = [];
  while (picked.length < n && pool.length) {
    picked.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  }
  return picked;
}

function buildPrompt(food, concept) {
  const samples = pickSamples(15)
    .map((s) => `- Title: ${s.title}\n  Subtitle: ${s.subtitle}`)
    .join('\n');
  return `You are the writer of NomNomenon, the "Phenomenal Food-nomenon Explorer" — a beloved food-curiosity site. Each post links something you eat with a bit of science, history, language, art, or culture.

House voice, learned from a decade of posts:
- Titles are pun-heavy. Multi-layer wordplay beats single-layer. Questions at the end are common.
- Subtitles follow a signature pattern: 3-4 short noun phrases separated by periods, ending with "And how/why [connection]." Example: "Sound. Shape. Satellite dishes. And how owls hunt for food with their faces and ears."
- The body is warm and accessible. Open with a vivid, concrete example. Explain any term you introduce. Never be preachy. No filler, no "let's dive in" openers, no emoji.
- Posts end with something the reader can try in their own kitchen.

Real title + subtitle pairs from the archive (match this energy):
${samples}

Write a brand-new NomNomenon mini-post connecting the food "${food}" with the concept "${concept}".

Reply with ONLY a JSON object, no markdown fences, exactly this shape:
{
  "titles": ["pun title option 1", "pun title option 2", "pun title option 3"],
  "subtitle": "X. Y. Z. And how/why ...",
  "body": "Two short paragraphs separated by a blank line. Real, accurate science/history/culture only.",
  "tryThis": "One or two sentences the reader can try in their own kitchen."
}`;
}

function extractJson(text) {
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('no JSON in response');
  const parsed = JSON.parse(cleaned.slice(start, end + 1));
  if (!Array.isArray(parsed.titles) || parsed.titles.length < 1) throw new Error('missing titles');
  return {
    titles: parsed.titles.slice(0, 3).map(String),
    subtitle: String(parsed.subtitle ?? ''),
    body: String(parsed.body ?? ''),
    tryThis: String(parsed.tryThis ?? ''),
  };
}

export async function onRequestPost({ request, env }) {
  let food, concept;
  try {
    const body = await request.json();
    food = String(body.food ?? '').trim();
    concept = String(body.concept ?? '').trim();
  } catch {
    return json({ error: 'Send JSON like {"food": "popcorn", "concept": "sound"}.' }, 400);
  }
  if (!food || !concept) {
    return json({ error: 'Both a food and a concept are needed to cook.' }, 400);
  }
  if (food.length > MAX_INPUT_LEN || concept.length > MAX_INPUT_LEN) {
    return json({ error: 'Keep the food and concept under 60 characters each.' }, 400);
  }

  if (!env.ANTHROPIC_API_KEY) {
    return json(
      { error: 'The engine is not switched on yet (missing API key). Try the archive instead!' },
      503
    );
  }

  const kv = env.NOMNOM_KV ?? null;
  const cacheKey = `gen:${food.toLowerCase()}|${concept.toLowerCase()}`;

  // Same combo within 24h -> same result, no second API call.
  if (kv) {
    const cached = await kv.get(cacheKey);
    if (cached) return json(JSON.parse(cached), 200, { 'x-nomnom-cache': 'hit' });
  }

  // Server-side per-IP daily limit (client shows its own localStorage counter too).
  const limit = Number(env.RATE_LIMIT_PER_DAY ?? 5);
  if (kv && limit > 0) {
    const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
    const day = new Date().toISOString().slice(0, 10);
    const rateKey = `rate:${ip}:${day}`;
    const used = Number((await kv.get(rateKey)) ?? 0);
    if (used >= limit) {
      return json(
        { error: `That's ${limit} fresh nom-nomena today — the kitchen reopens tomorrow! Meanwhile, the archive has 194 more.` },
        429,
        { 'retry-after': '86400' }
      );
    }
    await kv.put(rateKey, String(used + 1), { expirationTtl: 2 * 24 * 60 * 60 });
  }

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  let result;
  try {
    const response = await client.messages.create({
      model: env.CLAUDE_MODEL ?? 'claude-haiku-4-5',
      max_tokens: 1200,
      messages: [{ role: 'user', content: buildPrompt(food, concept) }],
    });
    const text = response.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('');
    result = extractJson(text);
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) {
      return json({ error: 'The kitchen is overheating — try again in a minute.' }, 429, {
        'retry-after': '60',
      });
    }
    console.error('generate failed:', err);
    return json({ error: 'The stove sputtered. Give it another go in a moment.' }, 502);
  }

  if (kv) {
    await kv.put(cacheKey, JSON.stringify(result), { expirationTtl: CACHE_TTL_SECONDS });
  }
  return json(result, 200, { 'x-nomnom-cache': 'miss' });
}

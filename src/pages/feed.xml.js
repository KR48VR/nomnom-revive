import rss from '@astrojs/rss';
import { getCollection } from 'astro:content';

export async function GET(context) {
  const posts = (await getCollection('posts', ({ data }) => !data.draft)).sort(
    (a, b) => b.data.date.valueOf() - a.data.date.valueOf()
  );
  return rss({
    title: 'NomNomenon',
    description:
      'Phenomenal Food-nomenon Explorer. Every post links something you eat with a bit of science, history, language, art, or culture.',
    site: context.site,
    items: posts.slice(0, 30).map((post) => ({
      title: post.data.title,
      description: post.data.subtitle || post.data.excerpt,
      link: `/${post.id}/`,
      pubDate: post.data.date,
      categories: post.data.tags.slice(0, 8),
    })),
    customData: '<language>en-us</language>',
  });
}

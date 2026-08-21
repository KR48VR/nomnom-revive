import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

const posts = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/posts' }),
  schema: z.object({
    title: z.string(),
    date: z.coerce.date(),
    subtitle: z.string().default(''),
    tags: z.array(z.string()).default([]),
    categories: z.array(z.string()).default([]),
    excerpt: z.string().default(''),
    source: z.string().default(''),
    tryThis: z.string().nullable().default(null),
    originalLink: z.string().nullable().default(null),
    heroImage: z.string().nullable().default(null),
    heroAlt: z.string().default(''),
    draft: z.boolean().default(false),
  }),
});

export const collections = { posts };

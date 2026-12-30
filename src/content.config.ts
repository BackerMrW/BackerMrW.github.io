import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';
import { TOPIC_SLUGS } from './config/astro-topics.ts';

const photos = defineCollection({
  loader: glob({ base: './src/content/photos', pattern: '*.md' }),
  schema: ({ image }) =>
    z.object({
      /** 天体编号，如 M31 */
      code: z.string(),
      name: z.string(),
      /** 总曝光，秒 */
      exposureSeconds: z.number().int().positive(),
      image: image(),
      alt: z.string().min(1),
      order: z.number(),
      featured: z.boolean().default(false),
      topics: z.array(z.enum(TOPIC_SLUGS)).default(['deep-sky']),
      /** 已经是天文页首屏大图，摄影区不再重复 */
      hero: z.boolean().default(false),
    }),
});

const projects = defineCollection({
  loader: glob({ base: './src/content/projects', pattern: '*.md' }),
  schema: z.object({
    name: z.string(),
    status: z.string().optional(),
    summary: z.string(),
    url: z.url(),
    order: z.number(),
  }),
});

const astroTopics = defineCollection({
  loader: glob({ base: './src/content/astro-topics', pattern: '*.md' }),
  schema: z.object({
    summary: z.string().min(1),
    lede: z.string().min(1),
    facts: z.array(z.object({ label: z.string().min(1), value: z.string().min(1) })).default([]),
  }),
});

export const collections = { photos, projects, 'astro-topics': astroTopics };

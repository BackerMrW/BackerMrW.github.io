import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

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

export const collections = { photos, projects };

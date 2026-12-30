import type { SmudgeId } from './meadow-stars.ts';

export const TOPIC_SLUGS = ['moon', 'm31', 'm42', 'deep-sky', 'sun'] as const;
export type TopicSlug = (typeof TOPIC_SLUGS)[number];
export type SkyTargetId = 'sun' | 'moon' | 'milky-way' | SmudgeId;
export type SkyBinding = SkyTargetId | 'catalog-rest';

export interface AstroTopicDef {
  readonly slug: TopicSlug;
  readonly title: string;
  readonly crumb: string;
  readonly order: number;
  readonly status: 'published' | 'draft';
  readonly sky: readonly SkyBinding[];
}

export const ASTRO_TOPICS: readonly AstroTopicDef[] = [
  { slug: 'moon', title: '月亮', crumb: '月亮', order: 1, status: 'published', sky: ['moon'] },
  { slug: 'm31', title: 'M31 仙女座星系', crumb: 'M31', order: 2, status: 'published', sky: ['m31'] },
  { slug: 'm42', title: 'M42 猎户座大星云', crumb: 'M42', order: 3, status: 'published', sky: ['m42'] },
  { slug: 'deep-sky', title: '深空与银河', crumb: '深空', order: 4, status: 'published', sky: ['catalog-rest', 'milky-way'] },
  { slug: 'sun', title: '太阳', crumb: '太阳', order: 5, status: 'published', sky: ['sun'] },
];

export function publishedTopics(topics = ASTRO_TOPICS): readonly AstroTopicDef[] {
  return topics.filter(t => t.status === 'published').sort((a, b) => a.order - b.order);
}

export function topicPath(slug: TopicSlug): `/astro/${TopicSlug}/` {
  return `/astro/${slug}/`;
}

export function topicForTarget(id: SkyTargetId, topics = ASTRO_TOPICS): AstroTopicDef | null {
  const find = (key: SkyBinding) => topics.find(t => t.status === 'published' && t.sky.includes(key));
  return find(id) ?? (id === 'sun' || id === 'moon' || id === 'milky-way' ? null : find('catalog-rest') ?? null);
}

export function topicNeighbours(slug: TopicSlug, topics = ASTRO_TOPICS):
  { readonly prev: AstroTopicDef | null; readonly next: AstroTopicDef | null } {
  const list = publishedTopics(topics), i = list.findIndex(t => t.slug === slug);
  return { prev: list[i - 1] ?? null, next: i < 0 ? null : list[i + 1] ?? null };
}

export function openingText(title: string): string {
  return `正在打开${/^[a-z]/i.test(title) ? ' ' : ''}${title}…`;
}

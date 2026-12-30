// 子专题首屏与 sky-flight 过渡共用的背景定义，保持同一份字符串不出现落地硬切。
// 零运行时导入，独立打包，不拉入首页主包。
import type { TopicSlug } from './astro-topics.ts';

// 由 src/assets/photos/m42.jpg 生成的 28px 宽无 EXIF 模糊小样
const M42_BLUR =
  'data:image/webp;base64,UklGRnAAAABXRUJQVlA4IGQAAAAQBACdASocABUAPsFap06npSOiKAgA8BgJQAAdnMx2WC/KqVTlFrlhwAD+/KYJDHVd0lI2t3Qn/jfkv+TBWeFvSjzEihCb4gmZNhz3Db05lGlaGU/mL8XnNPDUIkvrfuR1OoAA';

export const TOPIC_ART: Readonly<Record<Exclude<TopicSlug, 'm31'>, string>> = {
  moon: [
    'radial-gradient(circle at 50% 42%, rgba(232, 238, 252, 0.24) 0%, rgba(196, 210, 240, 0.1) 18%, rgba(20, 22, 31, 0) 46%)',
    'linear-gradient(180deg, transparent 62%, #14161f 100%)',
  ].join(', '),
  m42: [
    'linear-gradient(180deg, rgba(20, 22, 31, 0.15) 0%, rgba(20, 22, 31, 0.28) 58%, #14161f 100%)',
    `url("${M42_BLUR}") center / cover no-repeat`,
    '#14161f',
  ].join(', '),
  'deep-sky': [
    'linear-gradient(180deg, transparent 60%, #14161f 100%)',
    'linear-gradient(128deg, transparent 22%, rgba(186, 206, 244, 0.08) 41%, rgba(214, 226, 250, 0.15) 50%, rgba(186, 206, 244, 0.07) 59%, transparent 78%)',
    'radial-gradient(ellipse 68% 42% at 52% 46%, rgba(198, 214, 246, 0.12), transparent 72%)',
  ].join(', '),
  sun: [
    'linear-gradient(180deg, rgba(20, 22, 31, 0.72) 0%, rgba(20, 22, 31, 0.34) 11%, rgba(20, 22, 31, 0) 26%)',
    'linear-gradient(180deg, transparent 64%, #14161f 100%)',
    'radial-gradient(circle at 50% 38%, #fff4d6 0%, #f5cb78 11%, #e39a3c 25%, #8a4e24 46%, #4a2a16 74%, #261812 100%)',
    '#4a2a16',
  ].join(', '),
};

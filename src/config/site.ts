export type ModuleId = 'research' | 'photos' | 'projects';

export const site = {
  name: 'BackerMrW',
  /** 首页名字下的介绍，也是网页描述和分享卡片的介绍 */
  description: '研究活动星系核与耀变体，也拍深空、写开源工具。',
  /** 首屏名字下面的一行；留空就不显示 */
  identity: '天体物理方向硕士生',
  /** 首屏标语；留空就不显示 */
  tagline: '',
  github: 'https://github.com/BackerMrW',
};

/** 板块按这里的顺序出现；enabled 设为 false，板块和导航项会一起消失 */
export const modules: { id: ModuleId; nav: string; title: string; enabled: boolean }[] = [
  { id: 'research', nav: '研究', title: '研究', enabled: true },
  { id: 'photos', nav: '摄影', title: '深空摄影', enabled: true },
  { id: 'projects', nav: '开源', title: '开源', enabled: true },
];

export const research = {
  lead: '活动星系核与 TeV 耀变体的光变和偏振',
  note: '光变是亮度随时间的变化；偏振是光的振动方向有偏向，可以用来推断喷流里的磁场。',
  terms: [
    {
      term: '活动星系核',
      text: '星系中心由超大质量黑洞吸积驱动的明亮区域。最亮的一类，比整个星系的恒星加起来还亮。',
    },
    {
      term: 'TeV 耀变体',
      text: '喷流几乎正对地球的活动星系核叫耀变体，其中能探测到 TeV 伽马射线的就是 TeV 耀变体。亮度变化快而不规则。',
    },
  ],
};

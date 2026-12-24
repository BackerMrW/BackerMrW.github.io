/** 星空背景参数。本地运行 npm run dev 时，页面右下角的面板可以直接拖动试效果。 */
export const starfield = {
  /** 换一个数字就换一片星空 */
  seed: 2344,
  /** 每 1000 平方像素的星数 */
  density: 0.12,
  maxStars: 400,
  /** 整体亮度 */
  brightness: 0.75,
  /** 偏暖的星所占比例，0–1 */
  warmth: 0.45,
  /** 会光变的星所占比例，0–1 */
  variableRatio: 0.05,
  /** 光变幅度 */
  variabilityAmp: 0.6,
  /** 光变的特征时标，秒；越大越慢 */
  variabilityTau: 6,
};

export type StarfieldConfig = typeof starfield;

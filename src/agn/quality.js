// 画面尺寸和停稳判断的计算，不碰页面和 WebGL，方便单独测试。
// 每个像素要追踪上百步光线，像素数基本决定帧率：动的时候按实测速度决定画多少像素，停稳后补到屏幕原生分辨率。

const TARGET_FPS = 48;
const LOW_FPS = 43; // 低于它就看要不要降
const HIGH_FPS = 54; // 高于它才考虑升，和 LOW_FPS 拉开，避免来回跳；60 帧的屏幕测出来会略低于 60
const START_PIXELS = 330_000; // 还没测过速度时，先保流畅
const DEFAULT_SPEED = 6_000_000; // 同上，补画时按较慢的设备估（像素/秒）
const SETTLE_MS = 3000; // 换档后先稳一阵，差得不多就不再降
const PROVE_MS = 15_000; // 升档后撑过这么久才算成功
const RETRY_MS = 10_000; // 升档失败后隔多久再试，每失败一次加倍，最长 MAX_RETRY_MS
const MAX_RETRY_MS = 600_000;
const PROBE_MS = 4000; // 帧率低但降清晰度没用时，隔多久再量一次
const CHECK_MS = 30_000; // 帧率合适、显卡也在忙时，隔多久再看有没有余力

// 窗口对应的屏幕物理像素。exact 是浏览器直接给出的像素数（Safari 没有），和估算对得上时用它
export function nativeSize(cssWidth, cssHeight, dpr, maxSide = Infinity, exact = null) {
  let size = [Math.round(cssWidth * dpr), Math.round(cssHeight * dpr)];
  if (exact && exact.every((v, i) => Math.abs(v - size[i]) <= 1)) size = exact;
  const shrink = Math.min(1, maxSide / Math.max(...size));
  return size.map((v) => Math.max(1, Math.floor(v * shrink)));
}

// 按原比例缩到约 pixels 个像素
export function fitPixels([width, height], pixels) {
  const scale = Math.min(1, Math.sqrt(pixels / (width * height)));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

// 缓动一步：还差 gap 时走多少。够近就一步到位，否则会无限逼近，永远算不上停稳
export function easeStep(gap, damp) {
  return Math.abs(gap) < 0.02 ? gap : gap * damp;
}

export function createQuality(startPixels = START_PIXELS) {
  let budget = startPixels;
  let floor = 0;
  let limit = Infinity;
  let speed = 0;
  let fps = 0; // 最近一次测到的；0 表示还没动起来测过
  let strips = 0;
  let stripPixels = 0;
  let stripMs = 0;
  let tooShort = false;
  let probeAt = 0; // 帧率低时，下次计时的时间
  let checkAt = 0; // 帧率合适时，下次计时的时间
  let settledAt = 0;
  let raisedAt = null; // 上次升档的时间，还没撑过 PROVE_MS
  let raiseAt = 0;
  let retryMs = RETRY_MS;

  const pixels = () => Math.min(limit, Math.max(floor, budget));
  const change = (next, now) => {
    const before = pixels();
    budget = next;
    const after = pixels();
    if (after === before) return false;
    settledAt = now + SETTLE_MS;
    if (after > before) raisedAt = now;
    else if (raisedAt !== null) { // 刚升上来就撑不住，隔久一点再试
      raisedAt = null;
      raiseAt = now + retryMs;
      retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    }
    return true;
  };

  // 之前升档失败，可能只是当时有别的程序占着显卡
  const forgetFailures = () => {
    raisedAt = null;
    raiseAt = 0;
    retryMs = RETRY_MS;
  };

  return {
    pixels,
    resume: forgetFailures, // 用户重新点播放
    setScreen(cssPixels, nativePixels) {
      if (nativePixels !== limit) forgetFailures();
      limit = nativePixels;
      floor = Math.min(cssPixels * 0.1, 200_000); // 约为窗口宽高的 0.32 倍；大屏允许更低。核显发热时会慢三四成，再高就保不住帧率
    },
    // 补画 total 个像素的静止画面时，每次画多少：约 30 毫秒的量。还没测过速度时最多分 16 次，免得等太久
    tilePixels: (total) => (speed ? speed * 0.03 : Math.max(DEFAULT_SPEED * 0.03, total / 16)),
    // 补画时每画完一块调用一次。顺便估出显卡速度，第一次播放直接用合适的分辨率，不必连换几档
    learn(drawn, ms) {
      if (strips++ === 0) return; // 第一块常包含编译耗时，不算
      speed = (drawn / Math.max(ms, 0.5)) * 1000; // 决定下一块画多少
      if (fps || (ms < 8 && stripMs)) return; // 太短的块主要是固定开销，估出来偏慢
      stripPixels = (tooShort ? 0 : stripPixels) + drawn;
      stripMs = (tooShort ? 0 : stripMs) + Math.max(ms, 0.5);
      tooShort = ms < 8;
      budget = ((stripPixels / stripMs) * 1000) / TARGET_FPS;
    },
    // 每测出一次帧率调用一次。返回 true 表示可能要换档，请单独计时画一帧，再调用 probe
    measure(measuredFps, now) {
      fps = measuredFps;
      const drawn = pixels();
      if (raisedAt !== null && now - raisedAt >= PROVE_MS) {
        raisedAt = null;
        retryMs = RETRY_MS;
      }
      if (fps < LOW_FPS) return now >= probeAt && (now >= settledAt || fps < LOW_FPS * 0.85);
      return drawn < limit && now >= raiseAt && (fps >= HIGH_FPS || now >= checkAt);
    },
    // ms：显卡画当前这么多像素实际用了多久。返回是否换档
    probe(ms, now) {
      const drawn = pixels();
      const room = 1000 / TARGET_FPS / Math.max(ms, 0.5); // 按目标帧率，像素数还能变成几倍
      const busy = (ms * fps) / 1000 > 0.75; // 每帧大部分时间显卡都在忙，帧率由像素数决定
      if (fps < LOW_FPS) {
        if (busy) {
          if (drawn > floor) return change((drawn * fps) / TARGET_FPS, now);
          probeAt = now + PROBE_MS; // 已经最低了
          return false;
        }
        probeAt = now + PROBE_MS; // 显卡有空闲，慢在别处（如系统限帧），降清晰度没用
      } else if (fps < HIGH_FPS) { // 可能刚好合适，也可能是 50 帧的屏幕限住了
        checkAt = now + (busy ? CHECK_MS : PROBE_MS);
        if (busy) return false;
      }
      if (room < 1.1 || drawn >= limit || now < raiseAt) return false;
      return change(drawn * room * 0.95, now);
    },
  };
}

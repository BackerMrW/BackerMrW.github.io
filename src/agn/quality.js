// 画面尺寸和停稳判断的计算，不碰页面和 WebGL，方便单独测试。
// 每个像素要追踪上百步光线，像素数基本决定帧率：动的时候按实测速度决定画多少像素，停稳后补到屏幕原生分辨率。

const TARGET_FPS = 48;
const LOW_FPS = 43; // 低于它就降
const HIGH_FPS = 54; // 高于它才升，和 LOW_FPS 拉开，避免来回跳；60 帧的屏幕测出来会略低于 60
const START_PIXELS = 330_000; // 还没测过速度时，先保流畅
const HOLD_MS = 8000; // 降过之后，隔一阵再考虑升
const RETRY_MS = 60_000; // 升档失败后隔多久再试，每失败一次加倍
const PROVE_MS = 15_000; // 升档后撑过这么久才算成功
const DEFAULT_SPEED = 6_000_000; // 还没测过速度时，按较慢的设备估（像素/秒）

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
  return Math.abs(gap) < 0.005 ? gap : gap * damp;
}

export function createQuality() {
  let budget = START_PIXELS;
  let floor = 0;
  let limit = Infinity;
  let speed = 0;
  let measured = false; // 动起来测过帧率
  let strips = 0;
  let stripPixels = 0;
  let stripMs = 0;
  let tooShort = false;
  let lowFps = LOW_FPS; // 认为系统限帧时会调低
  let capCheckAt = 0; // 到时间再确认一次是不是还在限帧
  let capCheckMs = RETRY_MS;
  let limitedByPixels = false; // 已确认少画像素帧率就会上去
  let trial = null; // 上一次换档，等下一次测速看效果
  let failedAt = Infinity; // 升到这么多像素时失败过，下次只往中间试
  let raisedAt = null; // 上次升档的时间，还没撑过 PROVE_MS
  let retryMs = RETRY_MS;
  let holdUntil = 0;
  let retryAt = 0;
  let steady = 0;

  const pixels = () => Math.min(limit, Math.max(floor, budget));
  const change = (next) => {
    const before = pixels();
    budget = next;
    steady = 0;
    return pixels() !== before;
  };
  const raise = (next, drawn, fps, now) => {
    trial = { drawn, fps };
    raisedAt = now;
    return change(Math.min(next, Math.sqrt(drawn * failedAt)));
  };
  const assumeCapped = (fps, now) => {
    lowFps = Math.min(lowFps, fps * 0.85);
    capCheckAt = now + capCheckMs;
    capCheckMs = Math.min(capCheckMs * 2, 10 * RETRY_MS);
  };
  const backOff = (now) => {
    retryAt = now + retryMs;
    retryMs = Math.min(retryMs * 2, 10 * RETRY_MS);
    raisedAt = null;
  };

  return {
    pixels,
    setScreen(cssPixels, nativePixels) {
      if (nativePixels !== limit) trial = raisedAt = null;
      limit = nativePixels;
      floor = Math.min(cssPixels * 0.1, 200_000); // 约为窗口宽高的 0.32 倍；大屏允许更低。核显发热时会慢三四成，再高就保不住帧率
    },
    // 补画 total 个像素的静止画面时，每帧画多少：约 30 毫秒的量。还没测过速度时最多分 16 帧，免得等太久
    tilePixels: (total) => (speed ? speed * 0.03 : Math.max(DEFAULT_SPEED * 0.03, total / 16)),
    // 补画时每画完一块调用一次。顺便估出显卡速度，第一次播放直接用合适的分辨率，不必连换几档
    learn(drawn, ms) {
      if (measured || strips++ === 0) return; // 第一块常包含编译耗时，不算
      speed = (drawn / Math.max(ms, 0.5)) * 1000; // 决定下一块画多少
      if (ms < 8 && stripMs) return; // 太短的块主要是固定开销，估出来偏慢
      stripPixels = (tooShort ? 0 : stripPixels) + drawn;
      stripMs = (tooShort ? 0 : stripMs) + Math.max(ms, 0.5);
      tooShort = ms < 8;
      budget = ((stripPixels / stripMs) * 1000) / TARGET_FPS;
      limitedByPixels = budget < limit;
    },
    // 每测出一次帧率调用一次，返回是否换档
    measure(fps, now) {
      const drawn = pixels();
      if (!measured && limitedByPixels) retryAt = now + RETRY_MS; // 刚估过速度，不急着怀疑是系统限帧
      measured = true;
      speed = fps * drawn;
      if (fps >= LOW_FPS) {
        lowFps = LOW_FPS;
        capCheckMs = RETRY_MS;
      } else if (lowFps < LOW_FPS && now >= capCheckAt) lowFps = LOW_FPS; // 限帧可能已经解除，下面会降一档试试，没变快就恢复

      const last = trial;
      trial = null;
      if (last?.down) {
        if (drawn < last.drawn * 0.85 && fps < last.fps * 1.08) { // 少画了也没变快，瓶颈不在这里，恢复清晰度
          assumeCapped(fps, now);
          failedAt = Infinity;
          limitedByPixels = false;
          return change(last.drawn);
        }
        limitedByPixels = true;
        if (speed > last.fps * last.drawn * 2) holdUntil = 0; // 快了一倍多，刚才只是卡了一下（如刚打开时），不用等
      } else if (last) {
        if (fps < Math.min(LOW_FPS, last.fps * 0.93)) { // 升档后变慢，退回；下次隔更久、升得更少
          limitedByPixels = true;
          failedAt = drawn;
          backOff(now);
          return change(last.drawn);
        }
        limitedByPixels = fps < last.fps * 0.93; // 多画了确实变慢，说明瓶颈就是像素数，不必再试探
        if (last.fps < LOW_FPS) assumeCapped(fps, now); // 多画了也没变慢，是系统限帧，别再当成慢而降档
      }
      if (raisedAt !== null && now - raisedAt >= PROVE_MS && fps >= lowFps) { // 撑住了，之前的失败不再算数
        raisedAt = null;
        if (failedAt === Infinity || drawn >= failedAt * 0.95) {
          failedAt = Infinity;
          retryMs = RETRY_MS;
        }
      }

      if (fps < lowFps && drawn > floor) {
        trial = { down: true, drawn, fps };
        holdUntil = now + HOLD_MS;
        if (raisedAt === null) retryAt = Math.max(retryAt, now + RETRY_MS);
        else { // 刚升上来就撑不住，也算升档失败。第一次可能只是偶然卡顿，不记位置
          if (retryMs > RETRY_MS) failedAt = drawn;
          backOff(now);
        }
        return change(Math.min(speed / TARGET_FPS, drawn * 0.9));
      }
      if (drawn >= limit) return false;
      if (now >= retryAt && failedAt < drawn * 1.2) failedAt = Infinity; // 已经贴着上次失败的位置，过了等待期重新探
      if (failedAt < Infinity && now < retryAt) return false;
      if (fps >= HIGH_FPS) {
        if (now < holdUntil || (limitedByPixels && ++steady < 2)) return false;
        return raise(limitedByPixels ? speed / TARGET_FPS : Math.max(speed / TARGET_FPS, drawn * 2), drawn, fps, now); // 满帧时实际还能多画多少测不出来，先翻倍
      }
      // 还没确认瓶颈是像素数，试着升一档。确认过的，只在帧率正好 30 上下时隔一阵再试：可能是系统限帧（如手机省电模式）
      const maybeCapped = fps > 27 && fps < 33 && now >= retryAt;
      if (((fps >= lowFps && !limitedByPixels) || maybeCapped) && ++steady >= 2) return raise(drawn * 1.5, drawn, fps, now);
      return false;
    },
  };
}

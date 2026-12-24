// 画面尺寸和停稳判断的计算，不碰页面和 WebGL，方便单独测试。
// 每个像素要追踪上百步光线，像素数基本决定帧率：动的时候按实测速度决定画多少像素，停稳后补到屏幕原生分辨率。

const TARGET_FPS = 32;
const LOW_FPS = 28; // 低于它就降
const HIGH_FPS = 38; // 高于它才升，和 LOW_FPS 拉开，避免来回跳
const START_PIXELS = 600_000;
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
  let lowFps = LOW_FPS;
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
      floor = Math.min(cssPixels * 0.16, 450_000); // 普通屏不低于窗口宽高的 0.4 倍；4K 屏允许更低，免得卡死
    },
    // 补画 total 个像素的静止画面时，每帧画多少：约 30 毫秒的量。还没测过速度时最多分 16 帧，免得等太久
    tilePixels: (total) => (speed ? speed * 0.03 : Math.max(DEFAULT_SPEED * 0.03, total / 16)),
    // 每测出一次帧率调用一次，返回是否换档
    measure(fps, now) {
      const drawn = pixels();
      speed = fps * drawn;
      if (fps >= LOW_FPS) lowFps = LOW_FPS;

      const last = trial;
      trial = null;
      if (last?.down) {
        if (drawn < last.drawn * 0.85 && fps < last.fps * 1.08) { // 少画了也没变快，瓶颈不在这里，恢复清晰度
          lowFps = fps * 0.85;
          failedAt = Infinity;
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
        limitedByPixels = false;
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
        return raise(speed / TARGET_FPS, drawn, fps, now);
      }
      // 帧率正好在 30 上下：可能是系统限帧（如手机省电模式），还有余力，试着升一档。
      // 确认过瓶颈是像素数的，隔久一点再试，设备可能已经降温
      if (fps >= lowFps && (!limitedByPixels || now >= retryAt) && ++steady >= 2) return raise(drawn * 1.5, drawn, fps, now);
      return false;
    },
  };
}

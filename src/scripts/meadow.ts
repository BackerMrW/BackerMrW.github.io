// 框架主页 Canvas2D 五层物理动态引擎（分阶段加载 + 0.25s 淡入 + 暂停定格 + 降级零报错）
import {
  CAT_RIG,
  CLOUD_SPRITES,
  FLORA_SPRITES,
  MEADOW_BREAKPOINTS,
  MEADOW_MOTION,
  MEADOW_REF,
  MEADOW_STORAGE_KEY,
  computeCoverTransform,
  generateGrassTufts,
  getFocalPoint,
  getViewportTier,
  parseLayerUrls,
  resolveInitialPaused,
  sampleCatRigPose,
  sampleCloudX,
  type GrassTuftInstance,
  type ViewportTier,
} from '../config/meadow-scene';

function readSaved(): 'paused' | 'playing' | null {
  try {
    const v = localStorage.getItem(MEADOW_STORAGE_KEY);
    return v === 'paused' || v === 'playing' ? v : null;
  } catch {
    return null;
  }
}

function writeSaved(paused: boolean) {
  try {
    localStorage.setItem(MEADOW_STORAGE_KEY, paused ? 'paused' : 'playing');
  } catch {
    // 隐私模式忽略
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(
          () => resolve(img),
          () => reject(new Error('decode failed')),
        );
      } else {
        resolve(img);
      }
    };
    img.onerror = () => reject(new Error('load failed'));
    img.src = url;
  });
}

function waitPoster(poster: HTMLImageElement): Promise<void> {
  if (poster.complete && poster.naturalWidth > 0) {
    return typeof poster.decode === 'function'
      ? poster.decode().catch(() => {})
      : Promise.resolve();
  }
  return new Promise((resolve) => {
    const done = () => {
      if (typeof poster.decode === 'function') {
        poster.decode().then(resolve, resolve);
      } else {
        resolve();
      }
    };
    poster.addEventListener('load', done, { once: true });
    poster.addEventListener('error', () => resolve(), { once: true });
  });
}

interface LoadedLayers {
  midground: HTMLImageElement;
  clouds: HTMLImageElement;
  floraAtlas: HTMLImageElement;
  catRig: HTMLImageElement;
}

const POLLEN = Array.from({ length: 8 }, (_, i) => ({
  x: (i * 173 + 90) % MEADOW_REF.width,
  y: 360 + ((i * 89) % 340),
  vx: 14 + (i % 3) * 5,
  vy: -2 + (i % 4) * 1.4,
  r: 1.8 + (i % 3) * 0.7,
  phase: i * 1.17,
}));

export function initMeadow() {
  const hero = document.getElementById('meadow-hero');
  const btn = document.getElementById('breeze-toggle') as HTMLButtonElement | null;
  if (!hero) return;

  const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let paused = resolveInitialPaused({
    prefersReducedMotion: reduceQuery.matches,
    savedState: readSaved(),
  });

  const pauseLabel = btn?.dataset.labelPause || '暂停微风';
  const resumeLabel = btn?.dataset.labelResume || '恢复微风';
  const pauseAria = btn?.dataset.ariaPause || '暂停背景微风动画';
  const resumeAria = btn?.dataset.ariaResume || '恢复背景微风动画';

  const syncButton = () => {
    if (!btn) return;
    btn.hidden = false;
    btn.textContent = paused ? resumeLabel : pauseLabel;
    btn.setAttribute('aria-pressed', String(paused));
    btn.setAttribute('aria-label', paused ? resumeAria : pauseAria);
  };

  // 模式 A：循环视频背景最高优先
  const video = document.getElementById('meadow-video') as HTMLVideoElement | null;
  if (video) {
    const applyVideo = () => {
      syncButton();
      if (paused) {
        video.pause();
      } else {
        const p = video.play();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {
            paused = true;
            syncButton();
          });
        }
      }
    };
    btn?.addEventListener('click', () => {
      paused = !paused;
      writeSaved(paused);
      applyVideo();
    });
    reduceQuery.addEventListener('change', (e) => {
      paused = resolveInitialPaused({
        prefersReducedMotion: e.matches,
        savedState: readSaved(),
      });
      applyVideo();
    });
    applyVideo();
    return;
  }

  // 模式 B：Canvas2D 五层物理动态引擎
  const poster = document.getElementById('meadow-poster') as HTMLImageElement | null;
  const canvas = document.getElementById('meadow-canvas') as HTMLCanvasElement | null;
  const urls = parseLayerUrls(canvas?.dataset.layers);
  if (!poster || !canvas || !urls) {
    canvas?.remove();
    if (btn) btn.hidden = true;
    return;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.remove();
    if (btn) btn.hidden = true;
    return;
  }

  let tornDown = false;
  let ready = false;
  let shown = false;
  let loading = false;
  let inView = true;
  let raf = 0;
  let tSec = 0;
  let lastTs = 0;
  let layers: LoadedLayers | null = null;
  let currentTier: ViewportTier = getViewportTier(window.innerWidth);
  let tufts: readonly GrassTuftInstance[] = generateGrassTufts(currentTier);
  let io: IntersectionObserver | null = null;

  const stopRaf = () => {
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    lastTs = 0;
  };

  const syncTier = () => {
    const nextTier = getViewportTier(window.innerWidth);
    if (nextTier !== currentTier) {
      currentTier = nextTier;
      tufts = generateGrassTufts(currentTier);
    }
  };

  const teardown = () => {
    if (tornDown) return;
    tornDown = true;
    ready = false;
    shown = false;
    loading = false;
    layers = null;
    stopRaf();
    io?.disconnect();
    io = null;
    window.removeEventListener('resize', onResize);
    document.removeEventListener('visibilitychange', onVisibility);
    btn?.removeEventListener('click', onToggleClick);
    reduceQuery.removeEventListener('change', onReduceChange);
    canvas.remove();
    if (btn) btn.hidden = true;
  };

  const drawTuft = (tuft: GrassTuftInstance, t: number) => {
    if (!layers) return;
    const sp = FLORA_SPRITES[tuft.spriteIndex % FLORA_SPRITES.length];
    const wave1 = Math.sin(
      tuft.x * MEADOW_MOTION.windSpaceFreq1 - t * MEADOW_MOTION.windTimeFreq1 + tuft.phase,
    );
    const wave2 = Math.sin(
      tuft.x * MEADOW_MOTION.windSpaceFreq2 - t * MEADOW_MOTION.windTimeFreq2 + tuft.y * 0.01,
    );
    const wind = wave1 * 0.68 + wave2 * 0.32;
    const angleRad = ((wind * tuft.swayAmpDeg + 2.2) * Math.PI) / 180;
    const skew = Math.tan(angleRad);
    const pressY = 1 - Math.abs(wind) * 0.045;

    const w = sp.baseW * tuft.scale;
    const h = sp.baseH * tuft.scale;

    ctx.save();
    ctx.translate(tuft.x, tuft.y);
    ctx.transform(tuft.flipX, 0, skew, pressY, 0, 0);
    ctx.globalAlpha = Math.max(0.76, Math.min(1, 0.92 + tuft.brightnessDelta));
    ctx.drawImage(
      layers.floraAtlas,
      sp.src.x,
      sp.src.y,
      sp.src.w,
      sp.src.h,
      -w * sp.anchorX,
      -h * sp.anchorY,
      w,
      h,
    );
    ctx.restore();
  };

  const drawCat = (t: number) => {
    if (!layers) return;
    const pose = sampleCatRigPose(t);
    const { body, tail, earL, earR } = CAT_RIG.parts;

    ctx.save();
    // 整组呼吸变换：严格以坐姿底部中心为原点，不施加刚体偏转
    ctx.translate(CAT_RIG.baseX, CAT_RIG.baseY);
    ctx.scale(1, pose.breathScaleY);

    // 1. 独立尾巴（横向 3 段柔弯，自左尾根向右尾尖逐段叠加）
    ctx.save();
    ctx.translate(tail.offsetX, tail.offsetY);
    const segW = tail.src.w / 3;
    const drawSegW = tail.drawW / 3;
    const rootX = -tail.drawW * tail.pivotX;
    ctx.translate(rootX, 0);
    for (let i = 0; i < 3; i++) {
      ctx.rotate((pose.tailSegmentDeg[i] * Math.PI) / 180);
      ctx.drawImage(
        layers.catRig,
        tail.src.x + i * segW,
        tail.src.y,
        segW + (i < 2 ? 2 : 0),
        tail.src.h,
        0,
        -tail.drawH * tail.pivotY,
        drawSegW + (i < 2 ? 0.5 : 0),
        tail.drawH,
      );
      ctx.translate(drawSegW, 0);
    }
    ctx.restore();

    // 2. 身体基底
    ctx.drawImage(
      layers.catRig,
      body.src.x,
      body.src.y,
      body.src.w,
      body.src.h,
      body.offsetX - body.drawW * body.pivotX,
      body.offsetY - body.drawH * body.pivotY,
      body.drawW,
      body.drawH,
    );

    // 3. 左耳与右耳听风微抖
    for (const [part, deg] of [
      [earL, -pose.earLDeg],
      [earR, pose.earRDeg],
    ] as const) {
      ctx.save();
      ctx.translate(part.offsetX, part.offsetY);
      ctx.rotate((deg * Math.PI) / 180);
      ctx.drawImage(
        layers.catRig,
        part.src.x,
        part.src.y,
        part.src.w,
        part.src.h,
        -part.drawW * part.pivotX,
        -part.drawH * part.pivotY,
        part.drawW,
        part.drawH,
      );
      ctx.restore();
    }

    ctx.restore();
  };

  const drawScene = (t: number) => {
    if (!layers || tornDown) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const rect = hero.getBoundingClientRect();
    const cw = Math.max(1, Math.round(rect.width * dpr));
    const ch = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }

    const focal = getFocalPoint(window.innerWidth);
    const xf = computeCoverTransform(cw, ch, focal, MEADOW_REF);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    ctx.save();
    ctx.translate(xf.offsetX, xf.offsetY);
    ctx.scale(xf.scale, xf.scale);

    // L0 晴空天幕 + 极缓暖度呼吸
    const breath = 0.5 + 0.5 * Math.sin((t * Math.PI * 2) / MEADOW_MOTION.skyBreathPeriodSec);
    const skyG = ctx.createLinearGradient(0, 0, 0, MEADOW_REF.height * 0.65);
    skyG.addColorStop(0, '#8db5d7');
    skyG.addColorStop(0.52, '#d5e4ea');
    skyG.addColorStop(1, '#f4ecda');
    ctx.fillStyle = skyG;
    ctx.fillRect(0, 0, MEADOW_REF.width, MEADOW_REF.height);

    const sunG = ctx.createRadialGradient(280, 290, 20, 280, 290, 480);
    sunG.addColorStop(0, `rgba(255, 245, 218, ${0.26 + breath * MEADOW_MOTION.skyBreathAmp * 4})`);
    sunG.addColorStop(1, 'rgba(255, 245, 218, 0)');
    ctx.fillStyle = sunG;
    ctx.fillRect(0, 0, MEADOW_REF.width, MEADOW_REF.height * 0.72);

    // L1 双层立体飘云（位于 L2 远山与小屋后方；sampleCloudX 返回中心 X）
    for (const cloud of CLOUD_SPRITES) {
      const baseSpeed =
        cloud.layer === 'far' ? MEADOW_MOTION.farCloudSpeedPx : MEADOW_MOTION.nearCloudSpeedPx;
      const cx = sampleCloudX(cloud.initialX, baseSpeed * cloud.speedFactor, t, cloud.drawW);
      const bob = Math.sin(t * 0.45 + cloud.initialX * 0.01) * 1.4;
      ctx.save();
      ctx.globalAlpha = cloud.alpha;
      ctx.drawImage(
        layers.clouds,
        cloud.src.x,
        cloud.src.y,
        cloud.src.w,
        cloud.src.h,
        cx - cloud.drawW / 2,
        cloud.y + bob,
        cloud.drawW,
        cloud.drawH,
      );
      ctx.restore();
    }

    // L2 100% 静止中景骨架（远山 + 草坡底色 + 北欧小屋）
    ctx.drawImage(layers.midground, 0, 0, MEADOW_REF.width, MEADOW_REF.height);

    // L3a 地面联动云影（严格与近云同源速度 9.5 px/s、同中心坐标与回绕周期）
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    for (const cloud of CLOUD_SPRITES) {
      if (cloud.layer !== 'near') continue;
      const sx = sampleCloudX(
        cloud.initialX,
        MEADOW_MOTION.shadowSpeedPx * cloud.speedFactor,
        t,
        cloud.drawW,
      );
      const sy = cloud.id === 'near1' ? 565 : 618;
      const rx = cloud.drawW * 0.48;
      const ry = 58;
      const g = ctx.createRadialGradient(sx, sy, 20, sx, sy, rx);
      g.addColorStop(0, 'rgba(72, 92, 76, 0.065)');
      g.addColorStop(1, 'rgba(72, 92, 76, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(sx, sy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // L3b 背景点缀草簇与野花
    for (const tuft of tufts) {
      if (!tuft.isForeground) drawTuft(tuft, t);
    }

    // L3c 极克制暖阳花絮微粒（8 颗）
    for (const p of POLLEN) {
      const px = (p.x + t * p.vx + Math.sin(t * 1.1 + p.phase) * 14) % (MEADOW_REF.width + 40) - 20;
      const py = p.y + Math.sin(t * 0.9 + p.phase) * 12;
      const a = 0.28 + 0.22 * Math.sin(t * 1.5 + p.phase);
      ctx.fillStyle = `rgba(255, 248, 224, ${a})`;
      ctx.beginPath();
      ctx.arc(px, py, p.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // L4a 独立可动猫咪（呼吸 + 3 段柔弯摆尾 + 双耳听风）
    drawCat(t);

    // L4b 4 簇前景压脚草（自然遮挡猫爪底边）
    for (const tuft of tufts) {
      if (tuft.isForeground) drawTuft(tuft, t);
    }

    ctx.restore();
  };

  const tick = (ts: number) => {
    if (tornDown || !ready || paused || !inView || document.hidden) {
      raf = 0;
      lastTs = 0;
      return;
    }
    if (lastTs) {
      const dt = Math.min((ts - lastTs) / 1000, MEADOW_MOTION.maxDeltaSec);
      tSec += dt;
    }
    lastTs = ts;
    drawScene(tSec);
    raf = requestAnimationFrame(tick);
  };

  const scheduleLoop = () => {
    stopRaf();
    if (!tornDown && ready && !paused && inView && !document.hidden) {
      raf = requestAnimationFrame(tick);
    }
  };

  const revealAndStart = () => {
    if (tornDown || !ready || paused) return;
    syncTier();
    if (!shown) {
      drawScene(tSec);
      canvas.classList.add('is-ready');
      shown = true;
    }
    scheduleLoop();
  };

  const onResize = () => {
    if (tornDown) return;
    syncTier();
    // 暂停态下用冻结的 tSec 重绘（仅当画布已展示接管后）
    if (ready && shown) drawScene(tSec);
  };

  const onVisibility = () => {
    if (document.hidden) stopRaf();
    else if (shown) scheduleLoop();
  };

  const loadLayeredAssets = async () => {
    if (tornDown || ready || loading) return;
    loading = true;
    const isCompact = window.matchMedia(`(max-width: ${MEADOW_BREAKPOINTS.tabletMax}px)`).matches;
    const midgroundUrl = isCompact ? urls.midgroundMobile : urls.midgroundDesktop;
    try {
      const [midground, clouds, floraAtlas, catRig] = await Promise.all([
        loadImage(midgroundUrl),
        loadImage(urls.clouds),
        loadImage(urls.floraAtlas),
        loadImage(urls.catRig),
      ]);
      if (tornDown) return;
      layers = { midground, clouds, floraAtlas, catRig };
      ready = true;
      loading = false;
      syncButton();
      // 若加载中途用户已暂停或系统切换减少动态，保持静态海报不淡入替换，待恢复时再接管
      if (!paused) {
        revealAndStart();
      }
    } catch {
      teardown();
    }
  };

  const onToggleClick = () => {
    if (tornDown) return;
    paused = !paused;
    writeSaved(paused);
    syncButton();
    if (paused) {
      stopRaf();
      if (ready && shown) drawScene(tSec);
    } else if (ready) {
      revealAndStart();
    } else {
      void loadLayeredAssets();
    }
  };

  const onReduceChange = (e: MediaQueryListEvent) => {
    if (tornDown) return;
    paused = resolveInitialPaused({
      prefersReducedMotion: e.matches,
      savedState: readSaved(),
    });
    syncButton();
    if (paused) {
      stopRaf();
      if (ready && shown) drawScene(tSec);
    } else if (ready) {
      revealAndStart();
    } else {
      void loadLayeredAssets();
    }
  };

  window.addEventListener('resize', onResize, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  btn?.addEventListener('click', onToggleClick);
  reduceQuery.addEventListener('change', onReduceChange);

  if (typeof IntersectionObserver !== 'undefined') {
    io = new IntersectionObserver(
      (entries) => {
        inView = entries.some((e) => e.isIntersecting);
        if (inView && shown) scheduleLoop();
        else stopRaf();
      },
      { threshold: 0.01 },
    );
    io.observe(hero);
  }

  // Phase 0 → Phase 1 → Phase 2 分阶段启动
  void waitPoster(poster).then(() => {
    if (tornDown) return;
    syncButton();
    if (!paused) {
      void loadLayeredAssets();
    }
  });
}

initMeadow();

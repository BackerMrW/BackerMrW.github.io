import vertSrc from './quad.vert.glsl?raw';
import sceneSrc from './scene.frag.glsl?raw';
import bloomSrc from './bloom.frag.glsl?raw';
import { createQuality, easeStep, fitPixels, nativeSize } from './quality.js';
import { createRays } from './rays.js';

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const { diskUrl, skyUrl } = document.getElementById('glCanvas').dataset;

function loadImage(url) {
  const img = new Image();
  img.src = url;
  return img;
}

function showFallback() {
  const notice = document.getElementById('webglError');
  const about = document.getElementById('aboutModal');
  if (about.open) about.close(); // 原生弹窗在最上层，会盖住提示
  for (const el of document.body.children) el.inert = el !== notice;
  notice.classList.remove('hidden');
  notice.classList.add('flex-show');
  notice.querySelector('a').focus();
}

// 桌面和手机各有一套按钮，焦点只交给当前看得见的那个
function focusVisible(...els) {
  els.find((el) => el?.getClientRects().length)?.focus();
}

function start() {
  const startedAt = performance.now();
  const diskImgEl = loadImage(diskUrl);
  const skyImgEl = loadImage(skyUrl);
  const canvas = document.getElementById('glCanvas');
  const gl = canvas.getContext('webgl', { antialias: false, powerPreference: 'high-performance' })
          || canvas.getContext('experimental-webgl');

  if (!gl) {
    showFallback();
    return;
  }

  let frameId = 0;
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault(); // 允许浏览器稍后恢复上下文
    cancelAnimationFrame(frameId);
    frameId = 0;
    showFallback();
  });
  // 贴图、着色器和缓冲都已失效，重新载入最可靠
  canvas.addEventListener('webglcontextrestored', () => location.reload());

  // --- Exact Bardeen-Press-Teukolsky (1972) Prograde ISCO Radius in r_g (M = 1) ---
  function computeISCO(a) {
    a = Math.max(0, Math.min(0.998, a));
    const oneMinusA2 = Math.max(1 - a * a, 1e-6);
    const z1 = 1 + Math.cbrt(oneMinusA2) * (Math.cbrt(1 + a) + Math.cbrt(1 - a));
    const z2 = Math.sqrt(3 * a * a + z1 * z1);
    return 3 + z2 - Math.sqrt(Math.max((3 - z1) * (3 + z1 + 2 * z2), 0));
  }

  const state = {
    theta: 74.0,
    phi: 0.0,
    roll: 0.0,
    targetTheta: 74.0,
    targetPhi: 0.0,
    targetRoll: 0.0,
    dist: 42.0,
    targetDist: 42.0,
    spin: 0.95,
    doppler: 1.0,
    torus: 0.75,
    jet: 0.95,
    precessDeg: 10.0,
    sheath: 0.85,
    nlr: 0.80,
    bloom: 0.85,
    texBlend: 1.0,
    speed: 1.0,
    band: 0,
    paused: true, // 进来先看清晰的静止画面，点播放才转
    autoOrbit: true,
    free3D: true,
    cinemaMode: false,
    simTime: 0.0
  };

  function compileShader(type, source) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, source);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.error('Shader error:', gl.getShaderInfoLog(sh));
      return null;
    }
    return sh;
  }

  function buildProgram(vsSrc, fsSrc) {
    const vs = compileShader(gl.VERTEX_SHADER, vsSrc);
    const fs = compileShader(gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) return null;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error('Program link error:', gl.getProgramInfoLog(prog));
      return null;
    }
    return prog;
  }

  const vsSrc = vertSrc;
  const sceneProg = buildProgram(vsSrc, sceneSrc);
  const postProg  = buildProgram(vsSrc, bloomSrc);
  if (!sceneProg || !postProg) {
    showFallback();
    return;
  }

  // Fullscreen Quad Buffer
  const quadBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const drawQuad = () => gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

  // 按名字给着色器传值；这个程序里没有的会自动跳过
  function uniformSetter(prog) {
    const found = new Map();
    return (values) => {
      for (const [name, value] of Object.entries(values)) {
        if (!found.has(name)) found.set(name, gl.getUniformLocation(prog, name));
        const loc = found.get(name);
        if (loc === null) continue;
        if (/^u(Band|Rays\d|Volume\d|DiskTex|SkyTex)$/.test(name)) gl.uniform1i(loc, value);
        else if (value.length === 9) gl.uniformMatrix3fv(loc, false, value);
        else if (value.length === 3) gl.uniform3f(loc, ...value);
        else if (value.length === 2) gl.uniform2f(loc, ...value);
        else gl.uniform1f(loc, value);
      }
    };
  }
  const setSceneUniforms = uniformSetter(sceneProg);

  const uPost = {
    sceneTex: gl.getUniformLocation(postProg, 'uSceneTex'),
    texelSize: gl.getUniformLocation(postProg, 'uTexelSize'),
    bloomStrength: gl.getUniformLocation(postProg, 'uBloomStrength')
  };

  // --- 贴图 ---
  let texturesLoaded = 0;
  let texturesSettled = 0; // 包括加载失败的
  let diskLoaded = false;
  function setupTexture(unit, imgEl) {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const upload = () => {
      while (gl.getError() !== gl.NO_ERROR && !gl.isContextLost()); // 清掉之前的错误，下面只看这一次
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, imgEl);
      if (gl.getError() !== gl.NO_ERROR) return; // 显存不够，当作没有贴图
      texturesLoaded++;
      if (imgEl === diskImgEl) diskLoaded = true;
    };
    const settle = () => {
      if (imgEl.naturalWidth > 0) upload();
      texturesSettled++;
    };
    if (imgEl.complete) settle();
    else {
      imgEl.addEventListener('load', settle);
      imgEl.addEventListener('error', settle);
    }
    return tex;
  }

  setupTexture(0, diskImgEl);
  setupTexture(1, skyImgEl);

  gl.useProgram(postProg);
  gl.uniform1i(uPost.sceneTex, 2);

  // --- Offscreen Framebuffer for Pass 1 -> Pass 2 HDR Optical Bloom ---
  const fbo = gl.createFramebuffer();
  const fboTex = gl.createTexture();
  let fboW = 0, fboH = 0;

  // 返回是否成功。尺寸太大、显存不够时会失败，由调用方缩小后重试
  function setupFBO(w, h) {
    if (fboW === w && fboH === h) return true;
    fboW = fboH = 0;
    while (gl.getError() !== gl.NO_ERROR && !gl.isContextLost()); // 清掉之前的错误，下面只看这一次
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, fboTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fboTex, 0);
    const ok = gl.getError() === gl.NO_ERROR && gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (ok) {
      fboW = w;
      fboH = h;
    }
    return ok;
  }

  // --- 清晰度：动的时候按显卡速度画，停稳后补到屏幕原生分辨率 ---
  const quality = createQuality();
  const rayQuality = createQuality(Infinity); // 用存好的光路画时另外算，先按原生分辨率来
  const maxSide = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
  let exactSize = null;
  try {
    new ResizeObserver(([entry]) => {
      const box = entry.devicePixelContentBoxSize?.[0];
      exactSize = box ? [box.inlineSize, box.blockSize] : null;
    }).observe(canvas, { box: 'device-pixel-content-box' });
  } catch { /* Safari 不支持，按像素比估算 */ }

  // 每帧现算，窗口大小、浏览器缩放、换显示器、横竖屏都不会漏
  let gaveUp = false;
  let failedPixels = Infinity; // 显存放不下的最小尺寸，达到它就缩到一半；更小的窗口不受影响
  function screenSize() {
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = window.devicePixelRatio || 1;
    if (!w || !h) return null;
    const native = nativeSize(w, h, dpr, maxSide, exactSize);
    const size = native[0] * native[1] < failedPixels ? native : fitPixels(native, failedPixels / 2);
    quality.setScreen(w * h, size[0] * size[1]);
    if (rays) {
      const [rw, rh] = rays.limit(size);
      rayQuality.setScreen(w * h, rw * rh);
    }
    return { size, full: nativeSize(w, h, dpr, Infinity, exactSize) };
  }

  function rememberFailure([w, h]) {
    if (gl.isContextLost()) return;
    failedPixels = Math.min(failedPixels, w * h);
    if (failedPixels < 10_000) { // 这么小都放不下，画不出来了
      gaveUp = true;
      showFallback();
    }
  }

  function setCanvasSize([w, h]) {
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
  }

  // 决定画面内容的所有量，变了才需要重画。angles 是当前视角，或正要转到的视角
  function viewKey(screen, angles) {
    return [...angles.map((v) => v.toFixed(6)), ...screen, state.simTime, state.spin, state.doppler, state.torus, state.jet, state.precessDeg,
      state.sheath, state.nlr, state.bloom, state.texBlend, state.band].join();
  }

  // --- UI Elements ---
  const agnTypeBadge = document.getElementById('agnTypeBadge');
  const agnTypeDesc  = document.getElementById('agnTypeDesc');
  const angleReadout = document.getElementById('angleReadout');
  const iscoVal      = document.getElementById('iscoVal');
  const betaVal      = document.getElementById('betaVal');
  const jetBoostVal  = document.getElementById('jetBoostVal');
  const fpsBadge     = document.getElementById('fpsBadge');

  const thetaSlider = document.getElementById('thetaSlider');
  const phiSlider   = document.getElementById('phiSlider');
  const rollSlider  = document.getElementById('rollSlider');
  const thetaSliderVal = document.getElementById('thetaSliderVal');
  const phiSliderVal   = document.getElementById('phiSliderVal');
  const rollSliderVal  = document.getElementById('rollSliderVal');

  const spinSlider        = document.getElementById('spinSlider');
  const dopplerSlider     = document.getElementById('dopplerSlider');
  const torusSlider       = document.getElementById('torusSlider');
  const jetSlider         = document.getElementById('jetSlider');
  const precessSlider     = document.getElementById('precessSlider');
  const sheathSlider      = document.getElementById('sheathSlider');
  const nlrSlider         = document.getElementById('nlrSlider');
  const bloomSlider       = document.getElementById('bloomSlider');
  const texBlendSlider = document.getElementById('texBlendSlider');
  const speedSlider       = document.getElementById('speedSlider');
  const distSlider        = document.getElementById('distSlider');

  const spinLabel        = document.getElementById('spinLabel');
  const dopplerLabel     = document.getElementById('dopplerLabel');
  const torusLabel       = document.getElementById('torusLabel');
  const jetLabel         = document.getElementById('jetLabel');
  const precessLabel     = document.getElementById('precessLabel');
  const sheathLabel      = document.getElementById('sheathLabel');
  const nlrLabel         = document.getElementById('nlrLabel');
  const bloomLabel       = document.getElementById('bloomLabel');
  const texBlendLabel = document.getElementById('texBlendLabel');
  const speedLabel       = document.getElementById('speedLabel');
  const distLabel        = document.getElementById('distLabel');

  const controlPanel = document.getElementById('controlPanel');
  const aboutModal  = document.getElementById('aboutModal');

  let lastTypeKey = '';
  function updateTelemetry() {
    const th = state.theta;
    const ph = ((state.phi % 360) + 360) % 360;
    const rl = state.roll;

    angleReadout.textContent = `倾角 θ = ${th.toFixed(1)}° · 方位 φ = ${ph.toFixed(0)}° · 滚转 ψ = ${rl.toFixed(0)}°`;
    thetaSliderVal.textContent = `${th.toFixed(1)}°`;
    phiSliderVal.textContent   = `${ph.toFixed(1)}°`;
    rollSliderVal.textContent  = `${rl.toFixed(1)}°`;
    thetaSlider.value = th.toFixed(1);
    phiSlider.value   = ph.toFixed(1);
    rollSlider.value  = rl.toFixed(0);

    let typeKey = '';
    if (th < 14) {
      typeKey = 'blazar';
      if (lastTypeKey !== typeKey) {
        agnTypeBadge.textContent = '耀变体 (Blazar)';
        agnTypeBadge.className = 'type-badge type-blazar';
        agnTypeDesc.textContent = '视线直指相对论性喷流核心，多普勒聚束将同步辐射放大数倍，呈现极亮高能耀变特征。';
      }
    } else if (th < 48) {
      typeKey = 'quasar';
      if (lastTypeKey !== typeKey) {
        agnTypeBadge.textContent = '类星体 / 塞弗特 1 型 (Quasar / Sy1)';
        agnTypeBadge.className = 'type-badge type-quasar';
        agnTypeDesc.textContent = '视线越过分子尘埃环，直视中心超大质量黑洞炽热吸积盘、X 射线冕区与高速宽线区。';
      }
    } else if (th < 76) {
      typeKey = 'sy15';
      if (lastTypeKey !== typeKey) {
        agnTypeBadge.textContent = '中间视角 (Seyfert 1.5)';
        agnTypeBadge.className = 'type-badge type-sy15';
        agnTypeDesc.textContent = '吸积盘背面光线被强引力弯折成上下双拱形光晕；朝我们转来的一侧因相对论效应更亮。';
      }
    } else {
      typeKey = 'sy2';
      if (lastTypeKey !== typeKey) {
        agnTypeBadge.textContent = '塞弗特 2 型 / 遮蔽型 AGN (Seyfert 2)';
        agnTypeBadge.className = 'type-badge type-sy2';
        agnTypeDesc.textContent = '侧视分子尘埃环遮蔽中心引擎，上下露出 [O III] 电离锥和喷流。';
      }
    }
    lastTypeKey = typeKey;

    const isco = computeISCO(state.spin);
    const betaMax = Math.min(0.85, 1.0 / Math.sqrt(Math.max(isco - 1.0, 1.05)));
    const betaJet = 0.78;
    const gammaJet = 1.0 / Math.sqrt(1 - betaJet * betaJet);
    const cosTh = Math.cos(th * Math.PI / 180);
    const deltaJet = 1.0 / (gammaJet * (1 - betaJet * Math.abs(cosTh)));

    iscoVal.innerHTML = `${isco.toFixed(2)} r<sub>g</sub>`;
    betaVal.textContent = `${betaMax.toFixed(2)} c`;
    jetBoostVal.textContent = `${deltaJet.toFixed(2)}×`;
  }

  // --- Pointer Drag & Pinch/Wheel Zoom ---
  let isDragging = false;
  let lastX = 0, lastY = 0;
  let activePinchDist = null;
  const pointers = new Map();

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      isDragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      if (!state.paused) setAutoOrbit(false);
    } else if (pointers.size === 2) {
      isDragging = false;
      const pts = Array.from(pointers.values());
      activePinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 2 && activePinchDist !== null) {
      const pts = Array.from(pointers.values());
      const newDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const delta = activePinchDist - newDist;
      activePinchDist = newDist;
      state.targetDist = Math.max(11, Math.min(130, state.targetDist + delta * 0.12));
      distSlider.value = state.targetDist.toFixed(0);
      distLabel.innerHTML = `${state.targetDist.toFixed(1)} r<sub>g</sub>`;
      return;
    }

    if (!isDragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;

    if (state.free3D) {
      const rollRad = state.roll * Math.PI / 180;
      const cr = Math.cos(rollRad), sr = Math.sin(rollRad);
      const rdx = dx * cr + dy * sr;
      const rdy = -dx * sr + dy * cr;
      state.targetPhi -= rdx * 0.35;
      state.targetTheta = Math.max(1.0, Math.min(89.5, state.targetTheta - rdy * 0.32));
      const normY = (e.clientY / Math.max(window.innerHeight, 1)) - 0.5;
      const normX = (e.clientX / Math.max(window.innerWidth, 1)) - 0.5;
      const torque = (dx * (-normY) + dy * normX) * 0.38;
      state.targetRoll = ((state.targetRoll + torque + 540) % 360) - 180;
    } else {
      state.targetPhi -= dx * 0.35;
      state.targetTheta = Math.max(1.0, Math.min(89.5, state.targetTheta - dy * 0.32));
    }
    clearActivePreset();
  });

  function endPointer(e) {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) activePinchDist = null;
    if (pointers.size === 0) isDragging = false;
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    state.targetDist = Math.max(11, Math.min(130, state.targetDist + e.deltaY * 0.035));
    distSlider.value = state.targetDist.toFixed(0);
    distLabel.innerHTML = `${state.targetDist.toFixed(1)} r<sub>g</sub>`;
  }, { passive: false });

  function clearActivePreset() {
    document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
  }

  // --- Controls Event Listeners ---
  thetaSlider.addEventListener('input', (e) => { state.targetTheta = parseFloat(e.target.value); clearActivePreset(); });
  phiSlider.addEventListener('input', (e) => {
    state.targetPhi = parseFloat(e.target.value);
    if (!state.paused) setAutoOrbit(false);
  });
  rollSlider.addEventListener('input', (e) => { state.targetRoll = parseFloat(e.target.value); });

  spinSlider.addEventListener('input', (e) => { state.spin = parseFloat(e.target.value); spinLabel.textContent = state.spin.toFixed(2); });
  dopplerSlider.addEventListener('input', (e) => { state.doppler = parseFloat(e.target.value); dopplerLabel.textContent = `${Math.round(state.doppler * 100)}%`; });
  torusSlider.addEventListener('input', (e) => { state.torus = parseFloat(e.target.value); torusLabel.textContent = `${Math.round(state.torus * 100)}%`; });
  jetSlider.addEventListener('input', (e) => { state.jet = parseFloat(e.target.value); jetLabel.textContent = `${Math.round(state.jet * 100)}%`; });
  precessSlider.addEventListener('input', (e) => { state.precessDeg = parseFloat(e.target.value); precessLabel.textContent = `${state.precessDeg.toFixed(1)}°`; });
  sheathSlider.addEventListener('input', (e) => { state.sheath = parseFloat(e.target.value); sheathLabel.textContent = `${Math.round(state.sheath * 100)}%`; });
  nlrSlider.addEventListener('input', (e) => { state.nlr = parseFloat(e.target.value); nlrLabel.textContent = `${Math.round(state.nlr * 100)}%`; });
  bloomSlider.addEventListener('input', (e) => { state.bloom = parseFloat(e.target.value); bloomLabel.textContent = `${Math.round(state.bloom * 100)}%`; });
  texBlendSlider.addEventListener('input', (e) => { state.texBlend = parseFloat(e.target.value); texBlendLabel.textContent = `${Math.round(state.texBlend * 100)}%`; });
  speedSlider.addEventListener('input', (e) => { state.speed = parseFloat(e.target.value); speedLabel.textContent = `${state.speed.toFixed(1)}×`; });
  distSlider.addEventListener('input', (e) => { state.targetDist = parseFloat(e.target.value); distLabel.innerHTML = `${state.targetDist.toFixed(1)} r<sub>g</sub>`; });

  document.querySelectorAll('.preset-btn[data-theta]').forEach(btn => {
    btn.addEventListener('click', () => {
      clearActivePreset();
      btn.classList.add('active');
      state.targetTheta = parseFloat(btn.dataset.theta);
      state.targetDist  = parseFloat(btn.dataset.dist);
      distSlider.value  = state.targetDist.toFixed(0);
      distLabel.innerHTML = `${state.targetDist.toFixed(1)} r<sub>g</sub>`;
    });
  });

  document.querySelectorAll('.band-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.band-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.band = parseInt(btn.dataset.band, 10);
    });
  });

  const controlsButtons = ['btnToggleControls', 'btnToggleControlsMobile'].map((id) => document.getElementById(id));
  controlsButtons.forEach((btn) => btn.addEventListener('click', () => controlPanel.classList.toggle('hidden')));
  document.getElementById('btnCloseControls').addEventListener('click', () => {
    controlPanel.classList.add('hidden');
    focusVisible(...controlsButtons);
  });

  function openAbout() { aboutModal.showModal(); }
  function closeAbout() { aboutModal.close(); }
  document.getElementById('btnAbout').addEventListener('click', openAbout);
  document.getElementById('btnAboutMobile').addEventListener('click', openAbout);
  document.getElementById('btnCloseAbout').addEventListener('click', closeAbout);
  aboutModal.addEventListener('click', (e) => { if (e.target === aboutModal) closeAbout(); });

  let cinemaOpener = null;
  function setCinemaMode(on) {
    state.cinemaMode = on;
    if (on) cinemaOpener = document.activeElement.closest('.hud-layer') && document.activeElement;
    document.body.classList.toggle('cinema-mode', on);
    document.querySelectorAll('.hud-layer').forEach((el) => { el.inert = on; }); // 看不见的控件不接收焦点
    document.getElementById('cinemaBar').classList.toggle('hidden', !on);
    if (on) document.querySelector('#cinemaBar button:enabled').focus();
    else focusVisible(cinemaOpener, document.getElementById('btnCinema'), ...controlsButtons);
  }
  document.getElementById('btnCinema').addEventListener('click', () => setCinemaMode(true));
  document.getElementById('btnExitCinema').addEventListener('click', () => setCinemaMode(false));
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || aboutModal.open || canvas.inert) return;
    if (e.key === 'h' || e.key === 'H') setCinemaMode(!state.cinemaMode);
    if (e.key === ' ' && playable && !document.activeElement.closest('button, a')) { // 焦点在按钮上时，空格本来就会按下它
      e.preventDefault();
      if (!e.repeat) setPaused(!state.paused);
    }
  });
  // 鼠标点过的按钮不留焦点，否则接着按空格会再点一次它，而不是播放
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (e.detail > 0 && btn === document.activeElement) btn.blur();
  });

  document.getElementById('btnFree3D').addEventListener('click', (e) => {
    state.free3D = !state.free3D;
    e.target.textContent = state.free3D ? '视角：自由翻滚' : '视角：锁定天顶';
    e.target.style.color = state.free3D ? 'var(--accent-emerald)' : '#cbd5e1';
    if (!state.free3D) state.targetRoll = 0;
  });

  function setAutoOrbit(on) {
    state.autoOrbit = on;
    document.getElementById('btnAutoOrbit').textContent = `播放时环绕：${on ? '开' : '关'}`;
  }
  document.getElementById('btnAutoOrbit').addEventListener('click', () => setAutoOrbit(!state.autoOrbit));

  let justPaused = true; // 刚进来或刚点暂停：尽快转完剩下的视角，一停就补清晰画面，不用再等
  let playedAt = 0;
  let pausedAt = null;
  let pausedGoal = null; // 暂停时要停在的画面，之后又有操作就不算刚暂停
  function setPaused(on) {
    state.paused = on;
    if (!on) {
      quality.resume();
      rayQuality.resume();
      playedAt = performance.now();
    }
    justPaused = on;
    pausedAt = pausedGoal = null;
    if (on && state.autoOrbit) state.targetPhi = state.phi; // 自动环绕立刻停住，不再滑行
    showPlayState();
  }

  const playButtons = document.querySelectorAll('[data-play]');
  let playable = false; // 有画面了才能点播放
  function showPlayState() {
    document.body.classList.toggle('playing', !state.paused);
    for (const btn of playButtons) {
      btn.disabled = !playable;
      btn.querySelector('span').textContent = playable ? (state.paused ? '播放' : '暂停') : '载入中…';
    }
  }
  for (const btn of playButtons) btn.addEventListener('click', () => setPaused(!state.paused));

  document.getElementById('btnResetView').addEventListener('click', () => {
    state.targetTheta = 74.0; state.targetPhi = 0.0; state.targetRoll = 0.0; state.targetDist = 42.0;
    state.spin = 0.95; state.doppler = 1.0; state.torus = 0.75; state.jet = 0.95;
    state.precessDeg = 10.0; state.sheath = 0.85; state.nlr = 0.80; state.bloom = 0.85;
    state.texBlend = 1.0; state.speed = 1.0; state.band = 0; setAutoOrbit(!reduceMotion.matches);
    spinSlider.value = '0.95'; spinLabel.textContent = '0.95';
    dopplerSlider.value = '1'; dopplerLabel.textContent = '100%';
    torusSlider.value = '0.75'; torusLabel.textContent = '75%';
    jetSlider.value = '0.95'; jetLabel.textContent = '95%';
    precessSlider.value = '10'; precessLabel.textContent = '10.0°';
    sheathSlider.value = '0.85'; sheathLabel.textContent = '85%';
    nlrSlider.value = '0.80'; nlrLabel.textContent = '80%';
    bloomSlider.value = '0.85'; bloomLabel.textContent = '85%';
    texBlendSlider.value = '1'; texBlendLabel.textContent = '100%';
    speedSlider.value = '1.0'; speedLabel.textContent = '1.0×';
    distSlider.value = '42'; distLabel.innerHTML = '42.0 r<sub>g</sub>';
    document.querySelectorAll('.band-btn').forEach((b, i) => b.classList.toggle('active', i === 0));
    document.querySelectorAll('.preset-btn[data-theta]').forEach((b, i) => b.classList.toggle('active', i === 2));
  });

  // --- 2-Pass Render Loop ---
  let lastFrame = performance.now();
  let lastTelemetry = 0;
  let view = '';
  let viewChangedAt = lastFrame;
  let lastScreen = '';
  let filledRows = 0; // 静止画面已补到第几行
  let sharp = false;  // 当前显示的已是补好的静止画面
  let firstFillMs = 0; // 第一张清晰画面已经画了多久
  let drawnTextures = 0;
  let fpsText = ''; // 还没测出来时是空的
  const stillText = () => (state.paused ? '静止 · 点播放转动' : '静止');
  let described = ''; // 角标提示对应的尺寸

  // 测速从 delay 毫秒后开始，避开换尺寸、切回页面时的停顿
  let fpsFrames = 0;
  let probeNext = false; // 下一帧单独计时
  let fpsTimer = 0;
  function restartMeasure(now, delay) {
    fpsFrames = 0;
    fpsTimer = now + delay;
    probeNext = false;
  }
  restartMeasure(lastFrame, 400);
  document.addEventListener('visibilitychange', () => restartMeasure(performance.now(), 400));

  function describeSize(still, [sw, sh]) {
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight; // 浏览器实际给的尺寸，可能小于要求的
    const same = w === sw && h === sh;
    const size = same ? `${w}×${h}，与窗口一致` : `画面 ${w}×${h}，窗口 ${sw}×${sh}`;
    fpsBadge.title = still ? `画面静止。${size}` : `当前帧率。${same ? '画面 ' : ''}${size}`;
  }

  // 选用一个场景程序，传入视角和当前参数
  function useScene(prog, set, { theta, phi, roll, dist }, size) {
    const thRad = theta * Math.PI / 180;
    const phRad = phi * Math.PI / 180;
    const cx = dist * Math.sin(thRad) * Math.sin(phRad);
    const cy = dist * Math.cos(thRad);
    const cz = dist * Math.sin(thRad) * Math.cos(phRad);

    const flen = Math.hypot(cx, cy, cz) || 1;
    const fx = -cx / flen, fy = -cy / flen, fz = -cz / flen;
    let rx = -fz, ry = 0, rz = fx;
    const rlen = Math.hypot(rx, ry, rz) || 1;
    rx /= rlen; rz /= rlen;
    const ux = ry * fz - rz * fy;
    const uy = rz * fx - rx * fz;
    const uz = rx * fy - ry * fx;

    const rlRad = roll * Math.PI / 180;
    const cRoll = Math.cos(rlRad), sRoll = Math.sin(rlRad);
    const camMat = new Float32Array([
      rx * cRoll + ux * sRoll,  ry * cRoll + uy * sRoll,  rz * cRoll + uz * sRoll,
      -rx * sRoll + ux * cRoll, -ry * sRoll + uy * cRoll, -rz * sRoll + uz * cRoll,
      fx, fy, fz
    ]);

    const precRad = state.precessDeg * Math.PI / 180;
    gl.useProgram(prog);
    set({
      uResolution: size,
      uTime: state.simTime,
      uCamPos: [cx, cy, cz],
      uCamMat: camMat,
      uSpin: state.spin,
      uIsco: computeISCO(state.spin),
      uDoppler: state.doppler,
      uTorus: state.torus,
      uJet: state.jet,
      uPrecess: precRad,
      uTanPrecess: Math.tan(precRad),
      uSheath: state.sheath,
      uNlr: state.nlr,
      uTexBlend: diskLoaded ? state.texBlend : 0, // 贴图没到时用程序生成的吸积盘
      uBand: state.band,
      uDiskTex: 0,
      uSkyTex: 1,
    });
  }

  // 画场景的第 fromRow 行起共 rows 行，存进 FBO
  function drawScene(fromRow, rows) {
    // --- PASS 1: Relativistic Raymarching into HDR-Encoded Framebuffer ---
    useScene(sceneProg, setSceneUniforms, state, [fboW, fboH]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, fboW, fboH);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, fromRow, fboW, rows);
    drawQuad();
    gl.disable(gl.SCISSOR_TEST);
  }

  // 等这一块真正画完，才能测出速度。不等的话指令会在慢显卡上积压，拖动时要等积压清完才有反应
  const onePixel = new Uint8Array(4);
  function waitForGpu() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, onePixel);
  }

  // 把 FBO 加上光晕画到页面上
  function drawPost() {
    // --- PASS 2: Multi-Scale Physical Optical Bloom + ACES Tone Mapping ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.useProgram(postProg);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, fboTex);
    // 光晕半径按窗口算，不随清晰度变；1.25 是原稿调光晕时的像素比
    gl.uniform2f(uPost.texelSize, 1 / (canvas.clientWidth * 1.25), 1 / (canvas.clientHeight * 1.25));
    gl.uniform1f(uPost.bloomStrength, state.bloom);

    drawQuad();
  }

  // 后台编译同一套场景的另一种用途，不卡住页面
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  function startProgram(define) {
    const prog = gl.createProgram();
    const extension = define === 'COMPOSE' ? '' : '#extension GL_EXT_draw_buffers : require\n';
    for (const [type, source] of [[gl.VERTEX_SHADER, vsSrc], [gl.FRAGMENT_SHADER, `${extension}#define ${define}\n${sceneSrc}`]]) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, source);
      gl.compileShader(sh);
      gl.attachShader(prog, sh);
    }
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.linkProgram(prog);
    const set = uniformSetter(prog);
    return {
      settled: () => !parallel || gl.getProgramParameter(prog, parallel.COMPLETION_STATUS_KHR),
      ok: () => gl.getProgramParameter(prog, gl.LINK_STATUS),
      use: (view, size) => useScene(prog, set, view, size),
      set,
    };
  }
  const rays = createRays(gl, startProgram, { drawQuad, waitForGpu });
  // 光路只由这些量决定，方位角、时间和其他参数怎么变都不用重算
  const raysKey = ({ theta, dist, roll }, screen) => {
    const turn = Math.round((((roll % 360) + 360) % 360) * 1e6) % 360e6; // 190 度和 -170 度是同一个视角
    return [theta.toFixed(6), dist.toFixed(6), turn, state.spin, ...screen].join();
  };
  const goalView = () => ({ theta: state.targetTheta, phi: 0, roll: state.targetRoll, dist: state.targetDist }); // 正要转到的视角
  let lastRaysKey = '';
  let usedRays = false; // 上一帧是不是用存好的光路画的

  function allowPlay() {
    if (playable) return;
    playable = true;
    showPlayState();
    setTimeout(() => rays?.prepare(), 50); // 先让第一张画面显示出来
  }

  function render(now) {
    const dt = Math.min((now - lastFrame) * 0.001, 0.05);
    lastFrame = now;
    const next = () => { if (!gl.isContextLost() && !gaveUp) frameId = requestAnimationFrame(render); };
    if (!playable && texturesSettled < 2 && now - startedAt < 2000) return next(); // 等贴图，免得画完又重画

    const target = screenSize();
    if (!target) return next(); // 画布暂时没有大小
    const { size: screen, full } = target;

    // 刚点播放时光路可能还没存完：先停在清晰画面上等一下，免得先糊再清楚
    if (!state.paused && sharp && now - playedAt < 1000 && rays?.usable(screen) && !rays.ready(raysKey(state, screen))
      && viewKey(screen, [state.theta, state.phi, state.roll, state.dist]) === view && raysKey(goalView(), screen) === raysKey(state, screen)) {
      rays.build(raysKey(state, screen), goalView(), screen, 30);
      restartMeasure(now, 200);
      return next();
    }

    if (!state.paused) {
      state.simTime += dt * state.speed;
      if (state.autoOrbit) {
        state.targetPhi = (state.targetPhi + dt * 7.5) % 360;
      }
    }

    if (justPaused) pausedAt ??= now;
    const damp = justPaused && now - pausedAt > 300 ? 1 : 1.0 - Math.exp(-(justPaused ? 30 : 8.5) * dt);
    state.theta += easeStep(state.targetTheta - state.theta, damp);
    state.dist  += easeStep(state.targetDist - state.dist, damp);

    let dPhi = state.targetPhi - state.phi;
    while (dPhi > 180) dPhi -= 360;
    while (dPhi < -180) dPhi += 360;
    state.phi += easeStep(dPhi, damp);

    let dRoll = state.targetRoll - state.roll;
    while (dRoll > 180) dRoll -= 360;
    while (dRoll < -180) dRoll += 360;
    state.roll += easeStep(dRoll, damp);

    if (justPaused) {
      const goal = viewKey(screen, [state.targetTheta, state.targetPhi, state.targetRoll, state.targetDist]);
      pausedGoal ??= goal;
      if (goal !== pausedGoal) justPaused = false;
    }
    if (screen.join() !== lastScreen) { // 旧尺寸下的帧率不能用来评价新尺寸
      lastScreen = screen.join();
      restartMeasure(now, 400);
    }
    if (texturesLoaded !== drawnTextures) { // 贴图晚到：保留现在的画面，重新补一张再换上
      drawnTextures = texturesLoaded;
      filledRows = 0;
      sharp = false;
    }
    const key = viewKey(screen, [state.theta, state.phi, state.roll, state.dist]);
    const moved = key !== view && view !== '';
    if (view === '') view = key; // 第一张画面直接画清晰的
    const preview = !playable && firstFillMs > 1000; // 显卡太慢，先给一张低清的，只画一次
    if (preview) filledRows = 0;
    if (moved) {
      view = key;
      viewChangedAt = now;
      filledRows = 0;
      sharp = false;
    }
    const still = !moved && !preview && (justPaused || now - viewChangedAt > 200);

    if (still && !sharp) {
      if (filledRows === 0) {
        if (playable) fpsBadge.textContent = stillText();
        updateTelemetry();
        if (!setupFBO(...screen)) {
          if (!rays?.giveUp()) rememberFailure(screen);
          return next();
        }
      }
      const rows = Math.min(fboH - filledRows, Math.max(16, Math.ceil(quality.tilePixels(fboW * fboH) / fboW)));
      const drawStart = performance.now();
      drawScene(filledRows, rows);
      waitForGpu();
      const ms = performance.now() - drawStart;
      quality.learn(rows * fboW, ms);
      if (filledRows > 0) firstFillMs += ms; // 只算真正在画的时间；第一块可能含编译耗时，不算
      filledRows += rows;
      if (filledRows >= fboH) { // 整张补完才换上
        setCanvasSize(screen);
        drawPost();
        sharp = true;
        described = '';
        fpsBadge.textContent = stillText();
        describeSize(true, full);
        allowPlay();
      }
    }
    // 提前存好要转到的视角，转到位就能直接用。拖动时目标一直在变，等它停下再存
    const goal = goalView();
    const goalKey = raysKey(goal, screen);
    const steady = goalKey === lastRaysKey;
    lastRaysKey = goalKey;
    const buildRays = steady && !preview && !!rays?.usable(screen) && !rays.ready(goalKey);
    if (still) {
      if (sharp && buildRays) rays.build(goalKey, goal, screen, 12); // 趁静止先存好，点播放就能直接用
      restartMeasure(now, 200);
      return next();
    }

    const useRays = !preview && !!rays?.usable(screen) && rays.ready(raysKey(state, screen));
    const built = buildRays && rays.build(goalKey, goal, screen, 12);
    if (built || useRays !== usedRays) restartMeasure(now, 200); // 刚换画法或同时在存光路，这时的帧率不算数
    usedRays = useRays;
    const control = useRays ? rayQuality : quality;
    const size = fitPixels(useRays ? rays.limit(screen) : screen, control.pixels());
    if (!setupFBO(...size)) {
      if (!rays?.giveUp()) rememberFailure(size);
      return next();
    }
    const sizes = [...size, ...full].join();
    const label = [fpsText, size[0] * size[1] < full[0] * full[1] && '流畅优先'].filter(Boolean).join(' · ') || '-- FPS';
    if (fpsBadge.textContent !== label || described !== sizes) {
      fpsBadge.textContent = label;
      described = sizes;
      describeSize(false, full);
    }
    const probing = probeNext && !preview;
    if (probing) waitForGpu(); // 先清空之前的活，只量这一帧
    const drawStart = performance.now();
    if (!useRays) drawScene(0, fboH);
    else if (!rays.draw(state, fbo, size)) return next(); // 显存不够，下一帧起用老办法
    setCanvasSize(size); // 改尺寸会清空画布，所以紧接着就画
    drawPost();
    if (probing) {
      waitForGpu();
      probeNext = false;
      if (control.probe(performance.now() - drawStart, now)) restartMeasure(now, 200);
    }
    allowPlay();
    if (preview) { // 不是播放，不参与测速
      restartMeasure(now, 200);
      return next();
    }

    if (now - lastTelemetry >= 80) {
      updateTelemetry();
      lastTelemetry = now;
    }

    if (now < fpsTimer) fpsFrames = 0;
    else fpsFrames++;
    if (now - fpsTimer >= 450) {
      const fps = (fpsFrames * 1000) / (now - fpsTimer);
      fpsText = `${Math.round(fps)} FPS`;
      restartMeasure(now, 0);
      probeNext = control.measure(fps, now);
    }

    next();
  }

  function applyReducedMotion() {
    if (!reduceMotion.matches) return;
    setPaused(true);
    setAutoOrbit(false);
  }
  reduceMotion.addEventListener('change', applyReducedMotion);
  applyReducedMotion();
  updateTelemetry();
  frameId = requestAnimationFrame(render);
}

start();

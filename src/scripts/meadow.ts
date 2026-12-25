// 框架主页双模式动态首屏：优先控制可选 <video>，否则运行轻量 WebGL 原画内部风浪着色器（零外贴简笔元素）
const STORAGE_KEY = 'backermrw:breeze';

function readSaved(): boolean | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v === 'paused' ? true : v === 'playing' ? false : null;
  } catch {
    return null;
  }
}

function writeSaved(paused: boolean) {
  try {
    localStorage.setItem(STORAGE_KEY, paused ? 'paused' : 'playing');
  } catch {
    // 隐私模式忽略
  }
}

export function initMeadow() {
  const hero = document.getElementById('meadow-hero');
  const btn = document.getElementById('breeze-toggle') as HTMLButtonElement | null;
  if (!hero) return;

  const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const saved = readSaved();
  let paused = saved !== null ? saved : reduceQuery.matches;

  const pauseText = btn?.dataset.labelPause || '暂停微风';
  const resumeText = btn?.dataset.labelResume || '恢复微风';

  const video = document.getElementById('meadow-video') as HTMLVideoElement | null;
  const poster = document.getElementById('meadow-poster') as HTMLImageElement | null;
  const glCanvas = document.getElementById('meadow-gl') as HTMLCanvasElement | null;

  const syncButton = () => {
    if (!btn) return;
    btn.hidden = false;
    btn.textContent = paused ? resumeText : pauseText;
    btn.setAttribute('aria-pressed', String(paused));
  };

  // 模式 A：循环视频背景（按减少动态偏好与播放结果真实同步按钮状态）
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
      if (readSaved() === null) {
        paused = e.matches;
        applyVideo();
      }
    });
    applyVideo();
    return;
  }

  // 模式 B：WebGL 原画内部风浪着色器（仅对原画草坡与树冠做流畅风动，保护木屋与小猫不变形）
  if (!poster || !glCanvas) return;

  const gl = glCanvas.getContext('webgl', { alpha: true, antialias: true });
  if (!gl) {
    glCanvas.remove();
    if (btn) btn.hidden = true;
    return;
  }

  let raf = 0;
  let tornDown = false;
  let texReady = false;
  let listenersAttached = false;
  let time = 0;
  let lastTs = 0;
  let prog: WebGLProgram | null = null;
  let buf: WebGLBuffer | null = null;
  let tex: WebGLTexture | null = null;
  let vShader: WebGLShader | null = null;
  let fShader: WebGLShader | null = null;
  let uTime: WebGLUniformLocation | null = null;
  let uRes: WebGLUniformLocation | null = null;
  let uImgSize: WebGLUniformLocation | null = null;

  function resize() {
    if (tornDown || !gl || gl.isContextLost() || !glCanvas || !hero) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = hero.getBoundingClientRect();
    glCanvas.width = Math.max(1, Math.round(r.width * dpr));
    glCanvas.height = Math.max(1, Math.round(r.height * dpr));
    gl.viewport(0, 0, glCanvas.width, glCanvas.height);
    gl.uniform2f(uRes, glCanvas.width, glCanvas.height);
    if (texReady && paused) render(0);
  }

  function render(ts: number) {
    if (tornDown || !texReady || !gl || gl.isContextLost()) {
      teardown();
      return;
    }
    if (!paused && !document.hidden) {
      if (lastTs) time += Math.min((ts - lastTs) / 1000, 0.05);
      lastTs = ts;
    } else {
      lastTs = 0;
    }
    gl.uniform1f(uTime, time);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (!paused && !document.hidden && !tornDown) {
      raf = requestAnimationFrame(render);
    } else {
      raf = 0;
    }
  }

  function startOrStop() {
    if (tornDown || !gl || gl.isContextLost()) {
      teardown();
      return;
    }
    syncButton();
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    lastTs = 0;
    if (texReady) {
      if (paused || document.hidden) {
        gl.uniform1f(uTime, time);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      } else {
        raf = requestAnimationFrame(render);
      }
    }
  }

  function teardown() {
    if (tornDown) return;
    tornDown = true;
    texReady = false;
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    if (listenersAttached) {
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', startOrStop);
      listenersAttached = false;
    }
    if (gl && !gl.isContextLost()) {
      if (tex) gl.deleteTexture(tex);
      if (buf) gl.deleteBuffer(buf);
      if (prog) gl.deleteProgram(prog);
      if (vShader) gl.deleteShader(vShader);
      if (fShader) gl.deleteShader(fShader);
    }
    glCanvas?.remove();
    if (btn) btn.hidden = true;
  }

  const vs = `
    attribute vec2 aPos;
    varying vec2 vUv;
    void main() {
      vUv = aPos * 0.5 + 0.5;
      vUv.y = 1.0 - vUv.y;
      gl_Position = vec4(aPos, 0.0, 1.0);
    }
  `;
  const fs = `
    precision mediump float;
    uniform sampler2D uTex;
    uniform float uTime;
    uniform vec2 uRes;
    uniform vec2 uImgSize;
    varying vec2 vUv;

    vec2 coverUv(vec2 uv) {
      float sr = uRes.x / max(uRes.y, 1.0);
      float ir = uImgSize.x / max(uImgSize.y, 1.0);
      vec2 scale = sr > ir ? vec2(1.0, ir / sr) : vec2(sr / ir, 1.0);
      return (uv - vec2(0.5, 0.56)) * scale + vec2(0.5, 0.56);
    }

    void main() {
      vec2 uv = coverUv(vUv);

      // 下方与右侧草坡区域，精准遮罩保护左侧木屋与门前小猫（x:0.04~0.52, y:0.18~0.84）
      float meadow = smoothstep(0.55, 0.72, uv.y);
      float houseGuard = 1.0 - (
        smoothstep(0.04, 0.12, uv.x) * (1.0 - smoothstep(0.46, 0.54, uv.x)) *
        smoothstep(0.18, 0.28, uv.y) * (1.0 - smoothstep(0.76, 0.85, uv.y))
      );
      float w = meadow * houseGuard;

      float gust = sin(uv.x * 7.5 - uTime * 1.9 + sin(uv.y * 4.5) * 0.85);
      float gust2 = sin(uv.x * 15.0 - uTime * 2.9 + uv.y * 8.0) * 0.4;
      vec2 duv = uv;
      duv.x += (gust + gust2) * 0.0062 * w;
      duv.y += cos(uv.x * 9.0 - uTime * 2.0) * 0.0018 * w;

      // 木屋旁大树树冠微晃
      float tree = smoothstep(0.36, 0.44, uv.x) * (1.0 - smoothstep(0.54, 0.62, uv.x))
                 * smoothstep(0.12, 0.22, uv.y) * (1.0 - smoothstep(0.50, 0.58, uv.y));
      duv.x += sin(uTime * 1.7 + uv.y * 13.0) * 0.0034 * tree;

      // 上方云层极轻飘移
      float sky = 1.0 - smoothstep(0.28, 0.46, uv.y);
      duv.x -= sin(uTime * 0.16) * 0.0045 * sky;

      duv = clamp(duv, vec2(0.002), vec2(0.998));
      vec4 col = texture2D(uTex, duv);

      // 柔和清透提亮 + 阵风掠过草坡的阳光波纹
      col.rgb = mix(col.rgb, col.rgb * vec3(1.03, 1.045, 1.015), 0.65);
      float shimmer = smoothstep(0.2, 0.95, gust) * w * 0.085;
      col.rgb += vec3(0.99, 0.96, 0.78) * shimmer;

      gl_FragColor = col;
    }
  `;

  const compile = (type: number, src: string) => {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      gl.deleteShader(s);
      return null;
    }
    return s;
  };

  vShader = compile(gl.VERTEX_SHADER, vs);
  fShader = compile(gl.FRAGMENT_SHADER, fs);
  if (!vShader || !fShader) {
    teardown();
    return;
  }

  prog = gl.createProgram();
  if (!prog) {
    teardown();
    return;
  }
  gl.attachShader(prog, vShader);
  gl.attachShader(prog, fShader);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    teardown();
    return;
  }
  gl.useProgram(prog);

  buf = gl.createBuffer();
  if (!buf) {
    teardown();
    return;
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, 'aPos');
  if (aPos < 0) {
    teardown();
    return;
  }
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  uTime = gl.getUniformLocation(prog, 'uTime');
  uRes = gl.getUniformLocation(prog, 'uRes');
  uImgSize = gl.getUniformLocation(prog, 'uImgSize');

  const upload = () => {
    if (tornDown || gl.isContextLost() || !poster.naturalWidth) return;
    try {
      while (gl.getError() !== gl.NO_ERROR) {
        // 清理前置错误状态，确保精准判断本次纹理上传结果
      }
      tex = gl.createTexture();
      if (!tex) {
        teardown();
        return;
      }
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, poster);
      if (gl.getError() !== gl.NO_ERROR) {
        teardown();
        return;
      }
      gl.uniform2f(uImgSize, poster.naturalWidth, poster.naturalHeight);
      texReady = true;
      resize();
      startOrStop();
    } catch {
      teardown();
    }
  };

  glCanvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    teardown();
  });

  if (poster.complete && poster.naturalWidth > 0) {
    upload();
    if (tornDown) return;
  } else {
    poster.addEventListener('load', upload, { once: true });
  }

  window.addEventListener('resize', resize, { passive: true });
  document.addEventListener('visibilitychange', startOrStop);
  listenersAttached = true;

  btn?.addEventListener('click', () => {
    if (tornDown) return;
    paused = !paused;
    writeSaved(paused);
    startOrStop();
  });

  reduceQuery.addEventListener('change', (e) => {
    if (!tornDown && readSaved() === null) {
      paused = e.matches;
      startOrStop();
    }
  });

  if (!tornDown && texReady) syncButton();
}

initMeadow();

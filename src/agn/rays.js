// 播放时不降清晰度的办法：场景绕转轴对称，自动环绕只改变方位角，光线弯曲的路径不变。
// 所以先把每个像素的光路追一次存进贴图，之后每帧只重算会动的部分：
//   气体、喷流、尘埃本来就柔和，用低分辨率追；吸积盘和星空按存好的光路取色，用原生分辨率。
// 倾角、距离、滚转、自旋或窗口变了，光路要重新追。
import { fitPixels } from './quality.js';

// 每个像素存 3 张浮点贴图，共 48 字节。太大容易耗尽显存，手机更紧
const MAX_PIXELS = matchMedia('(pointer: coarse)').matches ? 2_000_000 : 4_000_000;
const RAY_UNITS = [3, 4, 5];
const VOLUME_UNITS = [6, 7, 8];
const START_ROWS_PIXELS = 60_000;

// 设备不支持时返回 null，调用方继续用逐帧全算的老办法
// startProgram(用途) 在后台编译，返回 { settled(), ok(), use(视角, 尺寸), set(参数) }
// parallel：浏览器能不能告诉我们编译完了没有。不能的话，查询结果会卡住页面，只在画面静止时做
export function createRays(gl, startProgram, { drawQuad, waitForGpu, parallel }) {
  const buffers = gl.getExtension('WEBGL_draw_buffers');
  if (!buffers || !gl.getExtension('OES_texture_float') || !gl.getExtension('WEBGL_color_buffer_float')) return null;
  if (gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) < 8 || gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS) < 9 || gl.getParameter(buffers.MAX_DRAW_BUFFERS_WEBGL) < 3) return null;
  // 气体贴图用半精度，省带宽
  const half = gl.getExtension('OES_texture_half_float');
  if (!half || !gl.getExtension('EXT_color_buffer_half_float')) return null;

  let programs = null;
  let failed = false;
  let failedPixels = Infinity; // 显存放不下的最小尺寸
  let builtKey = ''; // 存好的光路对应的视角
  let buildingKey = '';
  let row = 0;
  let speed = 0; // 追光路的速度，像素/毫秒

  function createTarget(units, type) {
    const fbo = gl.createFramebuffer();
    const textures = units.map(() => gl.createTexture());
    let size = [0, 0];
    return {
      size: () => size,
      resize([w, h]) {
        if (size[0] === w && size[1] === h) return true;
        size = [0, 0];
        while (gl.getError() !== gl.NO_ERROR && !gl.isContextLost()); // 清掉之前的错误，下面只看这一次
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        units.forEach((unit, i) => {
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, textures[i]);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, type, null);
          // 光路不能在像素间取平均，气体的放大由着色器自己做
          for (const name of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, name, gl.NEAREST);
          for (const name of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, name, gl.CLAMP_TO_EDGE);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, buffers.COLOR_ATTACHMENT0_WEBGL + i, gl.TEXTURE_2D, textures[i], 0);
        });
        buffers.drawBuffersWEBGL(units.map((_, i) => buffers.COLOR_ATTACHMENT0_WEBGL + i));
        const ok = gl.getError() === gl.NO_ERROR && gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        if (ok) size = [w, h];
        return ok;
      },
      // 写入前先解绑，贴图不能同时读和写
      bind() {
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.viewport(0, 0, ...size);
        for (const unit of units) {
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, null);
        }
      },
      unbind: () => units.forEach((unit, i) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, textures[i]);
      }),
    };
  }

  const rays = createTarget(RAY_UNITS, gl.FLOAT);
  const volume = createTarget(VOLUME_UNITS, half.HALF_FLOAT_OES);

  const limit = (screen) => fitPixels(screen, MAX_PIXELS);

  // 不用了就把显存还回去，留给逐帧全算的老办法
  function release() {
    rays.resize([1, 1]);
    volume.resize([1, 1]);
    builtKey = buildingKey = '';
  }

  // 编译放到第一张画面之后，不拖慢打开速度
  function prepared(still) {
    if (failed || (!programs && !parallel && !still)) return false;
    programs ??= ['RAYS', 'VOLUME', 'COMPOSE'].map(startProgram);
    if (!programs.every((p) => p.settled())) return false;
    if (programs.every((p) => p.ok())) return true;
    failed = true;
    return false;
  }

  return {
    // 这台设备、这个窗口能不能用
    usable(screen) {
      const [w, h] = limit(screen);
      return !failed && w * h < failedPixels;
    },
    ready: (key) => key === builtKey,
    limit,

    // 追一小块 view 这个视角的光路，约 ms 毫秒的量。key 变了就从头来。返回这次有没有真的画
    build(key, view, screen, ms, still = false) {
      if (!prepared(still)) return false;
      if (key !== buildingKey) {
        buildingKey = key;
        builtKey = '';
        row = 0;
        const size = limit(screen);
        if (!rays.resize(size)) {
          if (!gl.isContextLost()) failedPixels = Math.min(failedPixels, size[0] * size[1]);
          release();
          return false;
        }
      }
      const [w, h] = rays.size();
      const rows = Math.min(h - row, Math.max(4, Math.ceil((speed ? speed * ms : START_ROWS_PIXELS) / w)));
      waitForGpu(); // 先等前面的活画完，只量这一块
      const start = performance.now();
      programs[0].use({ ...view, phi: 0 }, rays.size());
      rays.bind();
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, row, w, rows);
      drawQuad();
      gl.disable(gl.SCISSOR_TEST);
      rays.unbind();
      waitForGpu();
      if (row > 0) speed = (rows * w) / Math.max(performance.now() - start, 0.5); // 第一块常包含编译耗时，不算
      row += rows;
      if (row >= h) builtKey = key;
      return true;
    },

    // 用存好的光路画一帧到 target（已设为 size 大小）。返回是否成功
    draw(view, target, size) {
      const pixels = size[0] * size[1];
      if (!volume.resize(fitPixels(size, Math.min(pixels / 4, Math.max(60_000, pixels / 40))))) {
        failed = !gl.isContextLost();
        release();
        return false;
      }
      programs[1].use(view, volume.size());
      volume.bind();
      drawQuad();
      volume.unbind();

      programs[2].use(view, size);
      programs[2].set({ uPhi: view.phi * Math.PI / 180, uVolumeSize: volume.size(), uRays0: 3, uRays1: 4, uRays2: 5, uVolume0: 6, uVolume1: 7, uVolume2: 8 });
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.viewport(0, 0, ...size);
      drawQuad();
      return true;
    },
  };
}

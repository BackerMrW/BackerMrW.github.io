"""把 Gaia DR3 的恒星亮度压成首页银河贴图 src/assets/hub/milky-way.webp（银道坐标，经度 0–360°，纬度 ±30°）。

用法：python scripts/build-milky-way.py <csv 目录>（需要 numpy、Pillow）

目录里放 e*.csv，从 https://gea.esac.esa.int/archive/ 按 HEALPix 9 级分段查询得到，列为 hp,n,g,bp,rp：
  SELECT hp, COUNT(*) AS n, SUM(g) AS g, SUM(bp) AS bp, SUM(rp) AS rp FROM (
    SELECT source_id/2199023255552 AS hp, phot_g_mean_flux AS g, phot_bp_mean_flux AS bp, phot_rp_mean_flux AS rp
    FROM gaiadr3.gaia_source WHERE b BETWEEN -33 AND 33 AND phot_g_mean_mag BETWEEN 10.5 AND 18
    AND source_id >= <起> AND source_id < <止>) AS t GROUP BY hp
数据：ESA/Gaia/DPAC，CC BY-NC 3.0 IGO。暗带是真实的尘埃，不是画的。
"""
import glob
import sys
from pathlib import Path

import numpy as np
from PIL import Image

NSIDE, SPAN, W, H = 512, 60, 2880, 480
D = np.pi / 180


def ang2pix_nest(nside, z, phi):
    za, tt = np.abs(z), np.mod(phi, 2 * np.pi) / (np.pi / 2)
    t1, t2 = nside * (0.5 + tt), nside * z * 0.75
    jp, jm = np.floor(t1 - t2).astype(int), np.floor(t1 + t2).astype(int)
    fp, fm = jp // nside, jm // nside
    equator = za <= 2 / 3
    face = np.where(fp == fm, (fp % 4) + 4, np.where(fp < fm, fp % 4, (fm % 4) + 8))
    ix, iy = jm % nside, nside - 1 - (jp % nside)
    quarter = np.minimum(tt.astype(int), 3)
    ring = nside * np.sqrt(3 * (1 - za))
    pp = np.minimum(((tt - quarter) * ring).astype(int), nside - 1)
    pm = np.minimum(((1 - tt + quarter) * ring).astype(int), nside - 1)
    north = z >= 0
    face = np.where(equator, face, np.where(north, quarter, quarter + 8))
    ix = np.where(equator, ix, np.where(north, nside - pm - 1, pp))
    iy = np.where(equator, iy, np.where(north, nside - pp - 1, pm))
    spread = lambda v: sum(((v >> i) & 1) << (2 * i) for i in range(10))
    return face * nside * nside + spread(ix) + 2 * spread(iy)


def wrap(a, r):
    a = np.concatenate([a[:, -r:], a, a[:, :r]], 1)
    return np.pad(a, ((r, r), (0, 0)), 'edge')


def blur(a, s):
    r = int(3 * s) + 1
    x = np.arange(-r, r + 1)
    k = np.exp(-x * x / 2 / s / s)
    k /= k.sum()
    a = wrap(a, r)
    a = sum(w * a[:, i:a.shape[1] - 2 * r + i] for i, w in enumerate(k))
    return sum(w * a[i:a.shape[0] - 2 * r + i] for i, w in enumerate(k))


def median3(a):
    """去掉单颗亮星的尖点"""
    p = wrap(a, 1)
    return np.median(np.stack([p[j:j + a.shape[0], i:i + a.shape[1]] for j in range(3) for i in range(3)]), 0)


def galactic_pixels():
    l = (np.arange(W * 2) + 0.5) / W / 2 * 360 * D
    b = (0.5 - (np.arange(H * 2) + 0.5) / H / 2) * SPAN * D
    l, b = np.meshgrid(l, b)
    ra0, dec0, l0 = 192.85948 * D, 27.12825 * D, 122.93192 * D
    z = np.sin(b) * np.sin(dec0) + np.cos(b) * np.cos(dec0) * np.cos(l0 - l)
    ra = ra0 + np.arctan2(np.cos(b) * np.sin(l0 - l), np.sin(b) * np.cos(dec0) - np.cos(b) * np.sin(dec0) * np.cos(l0 - l))
    return ang2pix_nest(NSIDE, z, ra)


flux = np.zeros((3, 12 * NSIDE * NSIDE))
for path in glob.glob(str(Path(sys.argv[1]) / 'e*.csv')):
    if len(open(path).readlines()) < 2:
        continue
    rows = np.genfromtxt(path, delimiter=',', skip_header=1, filling_values=0, ndmin=2)
    flux[:, rows[:, 0].astype(int)] = rows[:, 2:5].T
if np.count_nonzero(flux[0]) < flux.shape[1] * 0.4: # 图里银纬 ±30°，正好占半个天空
    sys.exit(f'{sys.argv[1]} 里的 e*.csv 不全，未生成贴图')
pixels = galactic_pixels()
raw = [median3(f[pixels].reshape(H, 2, W, 2).mean((1, 3))) for f in flux]

# 星多的地方保留细节，星少的地方多磨一点，不留颗粒噪声
levels = [[blur(a, s) for s in (0.7, 2.4, 7)] for a in raw]
dense = np.clip(levels[0][2] / np.percentile(levels[0][2], 97), 0, 1)
fine, mid = np.clip((dense - 0.16) / 0.4, 0, 1), np.clip((dense - 0.05) / 0.14, 0, 1)
g, bp, rp = [a[0] * fine + (1 - fine) * (a[1] * mid + a[2] * (1 - mid)) for a in levels]

floor, ref = np.percentile(g, 28), np.percentile(g, 99.3)
x = np.clip((g - floor) / (ref - floor), 0, None)
light = 1 - np.exp(-1.35 * x ** 0.8)
# 尘埃的细丝比大尺度起伏弱得多，提一点局部对比才看得见
light = np.clip(light + mid * 0.5 * (light - blur(light, 9)) + fine * 0.45 * (light - blur(light, 2.5)), 0, None)
light = light / (1 + 0.18 * light)
edge = np.abs((0.5 - (np.arange(H) + 0.5) / H) * SPAN)[:, None]
light = light * np.clip((SPAN / 2 - 0.5 - edge) / 11, 0, 1)

# 疏星区偏冷，恒星密集和被尘埃染红的地方偏暖
red = blur(np.log(rp / np.maximum(bp, 1)), 2)
lo, hi = np.percentile(red, [20, 97])
warm = np.clip(0.42 * np.clip((red - lo) / (hi - lo), 0, 1) + 0.45 * np.clip(blur(x, 4) - 0.2, 0, 1), 0, 1)[..., None]
color = np.array([146, 168, 212]) * (1 - warm) + np.array([232, 204, 164]) * warm
image = np.clip(light[..., None] * color * 0.92, 0, 255).astype('u1')
out = Path(__file__).parents[1] / 'src/assets/hub/milky-way.webp'
Image.fromarray(image).save(out, quality=74, method=6)
print(out.name, f'{W}x{H}', out.stat().st_size, 'bytes, max', image.max((0, 1)))

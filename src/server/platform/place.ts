// 访客的大致位置，只用来算此刻的星空：来自 Cloudflare 按网络出口的估算，不存、不记日志
interface Located {
  readonly latitude?: unknown;
  readonly longitude?: unknown;
}

/** 约 0.1°（十公里）就够算星空，不下发更细的；缺失或不合法时为 null */
export function placeOf(cf: Located | null | undefined): string | null {
  const read = (value: unknown, limit: number) => {
    if (typeof value !== 'string' || !value.trim()) return null;
    const n = Number(value);
    return Number.isFinite(n) && Math.abs(n) <= limit ? String(Math.round(n * 10) / 10 || 0) : null;
  };
  const lat = read(cf?.latitude, 90);
  const lon = read(cf?.longitude, 180);
  return lat === null || lon === null ? null : `${lat},${lon}`;
}

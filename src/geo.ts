export const D2R = Math.PI / 180;
export const EARTH_NM = 3440.065; // earth radius in nautical miles

export type Vec3 = [number, number, number];

export function toVec(lat: number, lon: number): Vec3 {
  const p = lat * D2R;
  const l = lon * D2R;
  const c = Math.cos(p);
  return [c * Math.cos(l), c * Math.sin(l), Math.sin(p)];
}

export function gcAngle(a: Vec3, b: Vec3): number {
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return Math.acos(Math.max(-1, Math.min(1, d)));
}

/** Midpoint of the great circle between two points, in degrees. */
export function gcMidpoint(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): { lat: number; lon: number } {
  const va = toVec(a.lat, a.lon);
  const vb = toVec(b.lat, b.lon);
  const mx = va[0] + vb[0];
  const my = va[1] + vb[1];
  const mz = va[2] + vb[2];
  const len = Math.hypot(mx, my, mz);
  if (len < 1e-9) return a; // antipodal: midpoint is ambiguous, stay on origin
  return {
    lat: Math.asin(mz / len) / D2R,
    lon: Math.atan2(my / len, mx / len) / D2R,
  };
}

export function distanceNm(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  return gcAngle(toVec(a.lat, a.lon), toVec(b.lat, b.lon)) * EARTH_NM;
}

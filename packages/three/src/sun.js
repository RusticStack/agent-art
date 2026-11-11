// @ts-check
// Sun maths for the lighting rigs, pure (no three import).

/** @param {number} a @param {number} b @param {number} k */
const lerpHex = (a, b, k) => {
  const ch = (/** @type {number} */ s) => Math.round(((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * k);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
};

/**
 * Sun for a time of day (6.0-18.0 h) and an extra rotation in degrees. Elevation 5..75 degrees (5 at 6 and
 * 18 h), azimuth sweeps east (90) -> south (0, in front of the default camera) -> west (270) plus the
 * rotation, wrapped to [0, 360). Colour warms below 15 degrees elevation; intensity 1.2..3.0.
 * @param {number} timeOfDay @param {number} rotateDeg
 * @returns {{ azimuth: number, elevation: number, color: number, intensity: number }}
 */
export function sunDirection(timeOfDay, rotateDeg) {
  const t = Math.max(6, Math.min(18, timeOfDay));
  const elevation = 5 + 70 * Math.sin((Math.PI * (t - 6)) / 12);
  const az = 90 - (180 * (t - 6)) / 12 + rotateDeg;
  const azimuth = ((az % 360) + 360) % 360;
  const k = Math.max(0, Math.min(1, (elevation - 5) / 10));   // fully warm at the 5 degree horizon, white from 15
  return { azimuth, elevation, color: lerpHex(0xffb070, 0xffffff, k), intensity: 1.2 + (1.8 * (elevation - 5)) / 70 };
}

/**
 * Unit vector towards the sun (y up; azimuth from +Z towards +X, like the orbit maths).
 * @param {number} azimuthDeg @param {number} elevationDeg
 * @returns {{ x: number, y: number, z: number }}
 */
export function sunVector(azimuthDeg, elevationDeg) {
  const a = (azimuthDeg * Math.PI) / 180, e = (elevationDeg * Math.PI) / 180;
  return { x: Math.cos(e) * Math.sin(a), y: Math.sin(e), z: Math.cos(e) * Math.cos(a) };
}

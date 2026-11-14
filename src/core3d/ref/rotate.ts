// A picture turned by any angle (degrees clockwise about its centre, then mirrored left to
// right): the canvas grows to hold the whole picture, so nothing is cut off. Pixels are sampled
// bilinearly; the new corners are filled dark. Points map both ways exactly, so outlines, marks
// and pairs read on one form of the picture carry to the other. Quarter turns give the same
// pixels and sizes as the exact quarter-turn maps (turn.ts).
import type { Raster } from "../backends/picture.ts";
import type { StoredLine } from "./linestore.ts";

type P2 = [number, number];

const D2R = Math.PI / 180;

/** A turn in degrees, in [0, 360). */
export const normTurn = (deg: number) => ((deg % 360) + 360) % 360;

const isQuarter = (deg: number) =>
  Math.abs(deg / 90 - Math.round(deg / 90)) < 1e-9;

/** cos and sin of a turn, exact on quarter turns. */
function cs(deg: number): [number, number] {
  const d = normTurn(deg);
  if (isQuarter(d)) {
    const k = Math.round(d / 90) % 4;
    return [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ][k] as [number, number];
  }
  return [Math.cos(d * D2R), Math.sin(d * D2R)];
}

/** Size of the turned picture. */
export function turnedSize(W: number, H: number, deg: number): P2 {
  const [c, s] = cs(deg);
  if (isQuarter(deg)) return Math.abs(s) > 0.5 ? [H, W] : [W, H];
  return [
    Math.ceil(Math.abs(W * c) + Math.abs(H * s) - 1e-9),
    Math.ceil(Math.abs(W * s) + Math.abs(H * c) - 1e-9),
  ];
}

/** Where the source point p of a W x H picture lands in the turned one. */
export function turnAny(
  p: P2,
  W: number,
  H: number,
  deg: number,
  flip: boolean,
): P2 {
  const [c, s] = cs(deg);
  const [w2, h2] = turnedSize(W, H, deg);
  const dx = p[0] - W / 2;
  const dy = p[1] - H / 2;
  let x = w2 / 2 + dx * c - dy * s;
  const y = h2 / 2 + dx * s + dy * c;
  if (flip) x = w2 - x;
  return [x, y];
}

/** Where a point of the turned picture lies in the source (the inverse of `turnAny`). */
export function unturnPoint(
  q: P2,
  W: number,
  H: number,
  deg: number,
  flip: boolean,
): P2 {
  const [c, s] = cs(deg);
  const [w2, h2] = turnedSize(W, H, deg);
  const x = (flip ? w2 - q[0] : q[0]) - w2 / 2;
  const y = q[1] - h2 / 2;
  return [W / 2 + x * c + y * s, H / 2 - x * s + y * c];
}

/** The source raster turned (bilinear; outside the source: dark grey). */
export function turnRaster(r: Raster, deg: number, flip: boolean): Raster {
  const { width: W, height: H, channels: C } = r;
  const [w2, h2] = turnedSize(W, H, deg);
  const data = new Uint8Array(w2 * h2 * C);
  const bg = [30, 32, 36, 255];
  for (let y = 0; y < h2; y++)
    for (let x = 0; x < w2; x++) {
      const [sx, sy] = unturnPoint([x + 0.5, y + 0.5], W, H, deg, flip);
      const fx = sx - 0.5;
      const fy = sy - 0.5;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const ax = fx - x0;
      const ay = fy - y0;
      const d = (y * w2 + x) * C;
      if (x0 < -1 || y0 < -1 || x0 > W - 1 || y0 > H - 1) {
        for (let k = 0; k < C; k++) data[d + k] = bg[k]!;
        continue;
      }
      const at = (xx: number, yy: number, k: number) => {
        const cx = Math.min(W - 1, Math.max(0, xx));
        const cy = Math.min(H - 1, Math.max(0, yy));
        return r.data[(cy * W + cx) * C + k]!;
      };
      for (let k = 0; k < C; k++)
        data[d + k] = Math.round(
          (1 - ay) * ((1 - ax) * at(x0, y0, k) + ax * at(x0 + 1, y0, k)) +
            ay * ((1 - ax) * at(x0, y0 + 1, k) + ax * at(x0 + 1, y0 + 1, k)),
        );
    }
  return { width: w2, height: h2, channels: C, data };
}

/**
 * The turn (degrees clockwise) that makes a stated line level, or upright when it is nearer
 * upright: the smallest such turn.
 */
export function levelTurn(
  a: P2,
  b: P2,
): { rotate: number; to: "level" | "upright" } {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]) / D2R; // clockwise from right (y down)
  let lv = -ang;
  while (lv > 90) lv -= 180;
  while (lv <= -90) lv += 180;
  let up = 90 - ang;
  while (up > 90) up -= 180;
  while (up <= -90) up += 180;
  return Math.abs(lv) <= Math.abs(up)
    ? { rotate: lv, to: "level" }
    : { rotate: up, to: "upright" };
}

/** The longest found line within 30 degrees of level or upright (a tilted frame's longest edge). */
export function longestStraight(lines: StoredLine[]): StoredLine | null {
  const ok = lines.filter((l) => Math.abs(levelTurn(l.a, l.b).rotate) <= 30);
  return ok.reduce<StoredLine | null>(
    (best, l) => (!best || l.length > best.length ? l : best),
    null,
  );
}

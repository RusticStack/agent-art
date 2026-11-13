// P0.14 trial: shared measurements and helpers for the hull slice routes. Not product code.
// The slice: the white fighter's nose (tip back to the canopy front) and one wing root.
// Axis convention as in P0.11: Y up, the asset faces +Z, its left side (port) is +X. Metres.
// Measurements below were read off the real top and side views by hand (pixel grid), with the
// real length 21.5 m as scale. `s` is the distance back from the nose tip in metres.

import fs from "node:fs";
import path from "node:path";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import type { Mesh } from "../../../../../src/core3d/look/mesh.ts";

export type V3 = [number, number, number];
export type V2 = [number, number];

/** Length of the slice (tip to where it is cut, just behind the canopy front at 9.6 m). */
export const SLICE = 10.4;

// Measured stations: s, deck top y, keel y (side view), half width (top view). Tip at y = 0.
const ST: [number, number, number, number][] = [
  [0, 0, 0, 0],
  [0.94, 0.22, -0.22, 0.4],
  [2.4, 0.51, -0.43, 0.74],
  [3.9, 0.72, -0.65, 0.98],
  [5.3, 0.94, -0.8, 1.17],
  [6.7, 1.08, -0.92, 1.27],
  [8.2, 1.18, -1.06, 1.35],
  [9.6, 1.3, -1.16, 1.4],
  [10.4, 1.33, -1.18, 1.42],
];

/** Monotone cubic (Fritsch-Carlson) through the measured stations, column k. */
function profile(k: number): (s: number) => number {
  const xs = ST.map((r) => r[0]);
  const ys = ST.map((r) => r[k]);
  const n = xs.length;
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++)
    d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  const m: number[] = [d[0]];
  for (let i = 1; i < n - 1; i++)
    m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  m.push(d[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const h = a * a + b * b;
    if (h > 9) {
      const t = 3 / Math.sqrt(h);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return (s: number) => {
    s = Math.max(0, Math.min(xs[n - 1], s));
    let i = 0;
    while (i < n - 2 && s > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i];
    const t = (s - xs[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i] +
      (t3 - 2 * t2 + t) * h * m[i] +
      (-2 * t3 + 3 * t2) * ys[i + 1] +
      (t3 - t2) * h * m[i + 1]
    );
  };
}
/** Round E: monotone cubic through any (xs, ys); same method as `profile`, which is left as it was. */
export function monotone(xs: number[], ys: number[]): (x: number) => number {
  const n = xs.length;
  if (n < 3) return (x) => ys[0] + ((ys[n - 1] - ys[0]) * (x - xs[0])) / (xs[n - 1] - xs[0] || 1);
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  const m: number[] = [d[0]];
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  m.push(d[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], h = a * a + b * b;
    if (h > 9) { const t = 3 / Math.sqrt(h); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x: number) => {
    x = Math.max(xs[0], Math.min(xs[n - 1], x));
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

let topY = profile(1);
let botY = profile(2);
// The tip is blunt: half width grows like a rounded nose for the first metre.
let hwRaw = profile(3);
export const halfWidth = (s: number) => hwRaw(s);
export const deckTop = (s: number) => topY(s);
export const keel = (s: number) => botY(s);
/** Upper chine height as a fraction of the section height below the deck top (routes A to D: 0.3). */
export const CHINE = { frac: 0.3 };
/** Route D2: replace the measured stations (rows s, deck top, keel, half width) and the chine height. */
export function setForm(rows: [number, number, number, number][], chineFrac: number) {
  ST.splice(0, ST.length, ...rows);
  topY = profile(1);
  botY = profile(2);
  hwRaw = profile(3);
  CHINE.frac = chineFrac;
}

// Wing root (one wing, port, +X: the near side in the picture). Leading edge in plan from (s 7.3, 1.45 m) to (s 10.2, 2.83 m),
// cut at 2.6 m out (about a third of the way to the pod). Centre about 0.95 m under the deck top.
export const WING = {
  sStart: 7.3,
  leAt: (s: number) => 1.45 + ((s - 7.3) * (2.83 - 1.45)) / (10.2 - 7.3),
  cut: 2.6,
  thickRoot: 0.62,
  thickCut: 0.42,
  belowDeck: 1.25,
};

/**
 * Named key points of one cross-section at distance s, for one side (sign +1 port, -1 starboard).
 * Ordered from the spine down to the keel. `sharp` marks the creases written down from the picture.
 */
/** Section shape. Round 1 used lowChine (0.62, 0.36) and keelSide 0.24: a deep V belly. */
export const BELLY = { lowChineX: 0.82, lowChineY: 0.3, keelSideX: 0.48 };
/** Height in metres the body side rises into the wing root (a fillet), at full wing thickness. */
export const FILLET = 0.15;

export type Key = { name: string; p: V2; sharp: boolean };

export function sectionKeys(s: number, side: 1 | -1): Key[] {
  const top = topY(s);
  const bot = botY(s);
  const hw = halfWidth(s);
  const h = top - bot;
  const chineY = top - CHINE.frac * h;
  const keys: Key[] = [
    { name: "spine", p: [0, top], sharp: false },
    { name: "deck", p: [0.56 * hw, top - 0.04 * h], sharp: false },
    { name: "chine", p: [hw, chineY], sharp: true },
  ];
  // wing lobe: on the port side only; collapsed onto the body side before the wing starts
  const sideMid: V2 = [BELLY.lowChineX * hw, bot + BELLY.lowChineY * h];
  const sideUpper: V2 = [0.93 * hw, chineY - 0.12 * h];
  if (side === 1) {
    const w = wingAt(s, top);
    if (w) {
      keys.push(
        { name: "wingRootUp", p: [hw * 0.99, w.y + w.t * 0.5 + FILLET * w.grow], sharp: false },
        { name: "wingRidge", p: [w.ridgeX, w.y + w.t * 0.45], sharp: true },
        { name: "wingLE", p: [w.le, w.y], sharp: true },
        { name: "wingUnder", p: [w.ridgeX, w.y - w.t * 0.4], sharp: true },
        { name: "wingRootLow", p: [0.86 * hw, w.y - w.t * 0.5 - FILLET * 0.6 * w.grow], sharp: false },
      );
    } else {
      for (const n of [
        "wingRootUp",
        "wingRidge",
        "wingLE",
        "wingUnder",
        "wingRootLow",
      ])
        // same crease flags as the real wing keys, so every section has the same number of columns
        keys.push({ name: n, p: sideUpper, sharp: n === "wingRidge" || n === "wingLE" || n === "wingUnder" });
    }
  } else {
    keys.push({ name: "sideUpper", p: sideUpper, sharp: false });
  }
  keys.push(
    { name: "lowChine", p: sideMid, sharp: true },
    { name: "keelSide", p: [BELLY.keelSideX * hw, bot + 0.03 * h], sharp: false },
    { name: "keel", p: [0, bot], sharp: false },
  );
  return keys.map((k) => ({ ...k, p: [k.p[0] * side, k.p[1]] as V2 }));
}

/** Wing section at s, or null before the wing starts. Grows smoothly from the body side. */
function wingAt(
  s: number,
  top: number,
): { y: number; t: number; le: number; ridgeX: number; grow: number } | null {
  if (s < WING.sStart) return null;
  const hw = halfWidth(s);
  const le = Math.min(WING.leAt(s), WING.cut);
  const out = le - hw; // how far the leading edge stands out from the body side
  const y = top - WING.belowDeck;
  const span = (WING.cut - hw) || 1;
  const t =
    WING.thickRoot + (WING.thickCut - WING.thickRoot) * Math.min(1, out / span);
  const grow = Math.min(1, (s - WING.sStart) / 0.6); // thickness fades in over the first 0.6 m
  return {
    y,
    t: t * grow,
    le,
    ridgeX: hw + 0.35 * out,
    grow,
  };
}

/** World position: s back from the tip, section point (x, y). The tip sits at z = SLICE. */
export const world = (s: number, p: V2): V3 => [p[0], p[1], SLICE - s];

/** Full ring at s: spine, starboard keys down to the keel, then port keys back up (no repeat of spine/keel). */
export function ringKeys(s: number): Key[] {
  const stb = sectionKeys(s, -1);
  const port = sectionKeys(s, 1);
  // stb: spine..keel ; port reversed without keel and spine
  return [...stb, ...port.slice(1, -1).reverse()];
}

// ---------- mesh helpers ----------

export type Tri = [number, number, number];
export class Builder {
  pos: number[] = [];
  tris: number[] = [];
  add(p: V3): number {
    this.pos.push(p[0], p[1], p[2]);
    return this.pos.length / 3 - 1;
  }
  tri(a: number, b: number, c: number) {
    if (area(this.p(a), this.p(b), this.p(c)) < 1e-10) return;
    this.tris.push(a, b, c);
  }
  p(i: number): V3 {
    return [this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]];
  }
  mesh(): Mesh {
    return {
      positions: Float32Array.from(this.pos),
      indices: Uint32Array.from(this.tris),
    };
  }
}

export function area(a: V3, b: V3, c: V3): number {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const x = u[1] * v[2] - u[2] * v[1];
  const y = u[2] * v[0] - u[0] * v[2];
  const z = u[0] * v[1] - u[1] * v[0];
  return 0.5 * Math.hypot(x, y, z);
}

/** Make every triangle face outward (away from the slice's centre line), for clean flat shading. */
export function orientOutward(m: Mesh): Mesh {
  const P = m.positions;
  const I = Uint32Array.from(m.indices);
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
    const v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const cx = (P[a] + P[b] + P[c]) / 3;
    const cy = (P[a + 1] + P[b + 1] + P[c + 1]) / 3;
    const cz = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
    // centre line of the hull section at this z, about mid height
    const s = SLICE - cz;
    const midY = (topY(s) + botY(s)) / 2 + 0.1;
    let d = [cx, cy - midY, 0];
    if (s > SLICE - 0.02) d = [0, 0, -1]; // back cap
    if (n[0] * d[0] + n[1] * d[1] + n[2] * d[2] < 0) {
      const k = I[t + 1];
      I[t + 1] = I[t + 2];
      I[t + 2] = k;
    }
  }
  return { positions: m.positions, indices: I };
}

/** Count of the angles between neighbouring triangles: how many edges are over 20 degrees, and the planar groups. */
export function facetStats(m: Mesh): { tris: number; creases: number; planes: number } {
  const P = m.positions;
  const I = m.indices;
  const T = I.length / 3;
  const key = (i: number) => `${P[i * 3].toFixed(5)},${P[i * 3 + 1].toFixed(5)},${P[i * 3 + 2].toFixed(5)}`;
  const nrm: number[][] = [];
  for (let t = 0; t < T; t++) {
    const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
    const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
    const v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    nrm.push(n.map((x) => x / l));
  }
  const edges = new Map<string, number[]>();
  for (let t = 0; t < T; t++)
    for (let e = 0; e < 3; e++) {
      const a = key(I[t * 3 + e]);
      const b = key(I[t * 3 + ((e + 1) % 3)]);
      const k = a < b ? a + "|" + b : b + "|" + a;
      (edges.get(k) ?? edges.set(k, []).get(k)!).push(t);
    }
  let creases = 0;
  const parent = [...Array(T).keys()];
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  for (const ts of edges.values()) {
    if (ts.length !== 2) continue;
    const [a, b] = ts;
    const d = Math.abs(nrm[a][0] * nrm[b][0] + nrm[a][1] * nrm[b][1] + nrm[a][2] * nrm[b][2]);
    if (d < Math.cos((20 * Math.PI) / 180)) creases++;
    if (d > Math.cos((2 * Math.PI) / 180)) parent[find(a)] = find(b);
  }
  const planes = new Set([...Array(T).keys()].map(find)).size;
  return { tris: T, creases, planes };
}

// ---------- sheets ----------

/** Private picture paths come from a list file outside the repository (one `key=path` per line). */
export function pictures(): Record<string, string> {
  const list = process.env.P014_PICTURES;
  if (!list) throw new Error("set P014_PICTURES to the private picture list file");
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(list, "utf8").split(/\r?\n/)) {
    const m = /^(\w+)=(.+)$/.exec(line.trim());
    if (m) out[m[1]] = m[2];
  }
  return out;
}

export type Crop = [number, number, number, number];

/**
 * Two sheets for one result: (1) the picture's angle beside the crop of the target picture;
 * (2) top, side, front, two three-quarter views beside the real top view, stacked over the
 * side view against the real side view. Written to the private folder (they carry the pictures)
 * and a clay-only sheet without pictures to the evidence folder.
 */
export async function sheets(
  studio: Studio,
  mesh: Mesh,
  name: string,
  opts: { privateDir: string; evidenceDirs: string[]; angle: string },
): Promise<string[]> {
  const pics = pictures();
  const crop = (k: string): Crop => pics[k + "Crop"].split(",").map(Number) as Crop;
  const out: string[] = [];
  const sharpLib = (await import("sharp")).default;
  fs.mkdirSync(opts.privateDir, { recursive: true });

  const a = await studio.sheet(mesh, {
    views: [opts.angle, "front_right", "front_left", "front"],
    tile: 760,
    reference: { file: pics.target, crop: crop("target"), view: opts.angle },
  });
  const fa = path.join(opts.privateDir, `${name}-picture-angle.png`);
  fs.writeFileSync(fa, a.png);
  out.push(fa);

  const top = await studio.sheet(mesh, {
    views: ["top", "right", "front", "front_left", "front_right"],
    tile: 760,
    columns: 5,
    reference: { file: pics.top, crop: crop("top"), view: pics.topView ?? "top", flip: pics.topFlip === "1" },
  });
  const side = await studio.sheet(mesh, {
    views: ["left"],
    tile: 760,
    reference: { file: pics.side, crop: crop("side"), view: pics.sideView ?? "left", flip: pics.sideFlip === "1" },
  });
  const W = Math.max(top.width, side.width);
  const fb = path.join(opts.privateDir, `${name}-real-views.png`);
  await sharpLib({ create: { width: W, height: top.height + side.height, channels: 3, background: "#4d6a86" } })
    .composite([
      { input: Buffer.from(top.png), top: 0, left: 0 },
      { input: Buffer.from(side.png), top: top.height, left: 0 },
    ])
    .png()
    .toFile(fb);
  out.push(fb);

  const clay = await studio.sheet(mesh, {
    views: [opts.angle, "top", "right", "front", "front_left", "front_right", "back_left", "front_left_low"],
    tile: 760,
  });
  for (const d of opts.evidenceDirs) {
    fs.mkdirSync(d, { recursive: true });
    const f = path.join(d, `${name}-clay.png`);
    fs.writeFileSync(f, clay.png);
    out.push(f);
  }
  return out;
}

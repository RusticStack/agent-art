// A picture's camera in the look service's form, so the side sheet beside and over a
// perspective picture draws the model through that camera (not at one scale), for the whole
// picture or a crop of it. The sheet's overlay gap is then in pixels of the picture.
import type { Basis } from "./campairs.ts";
import { refsOf } from "./refset.ts";
import type { AssetDoc } from "../doc/index.ts";

type V3 = [number, number, number];

export type SheetCamera = {
  fov: number;
  matrix: number[];
  projection: number[];
  aspect: number;
};

/**
 * The look camera of a basis for the picture rect `crop` ([x, y, w, h] px; the whole picture
 * when absent): camera-to-world matrix and a projection whose centre is the picture's principal
 * point, both column-major. `reach` (metres) sets the depth range.
 */
export function sheetCamera(
  B: Basis,
  crop: [number, number, number, number],
  reach = 5,
): SheetCamera {
  const [x0, y0, cw, ch] = crop;
  const dist = Math.hypot(...B.P);
  const far = dist + reach * 2 + 1;
  const near = Math.max(1e-3, Math.min(0.05, dist / 50));
  const z: V3 = [-B.f[0], -B.f[1], -B.f[2]];
  const r7 = (v: number) => Math.round(v * 1e9) / 1e9;
  return {
    fov:
      Math.round(((2 * Math.atan(ch / 2 / B.F) * 180) / Math.PI) * 1e4) / 1e4,
    aspect: cw / ch,
    matrix: [...B.r, 0, ...B.u, 0, ...z, 0, ...B.P, 1].map(r7),
    projection: [
      (2 * B.F) / cw,
      0,
      0,
      0,
      0,
      (2 * B.F) / ch,
      0,
      0,
      -((2 * (B.cx - x0)) / cw - 1),
      (2 * (B.cy - y0)) / ch - 1,
      -(far + near) / (far - near),
      -1,
      0,
      0,
      (-2 * far * near) / (far - near),
      0,
    ].map(r7),
  };
}

/**
 * The sheet reference of a perspective picture on an asset document (`file`, the camera for
 * `crop`), or a reason why there is none.
 */
export function perspectiveReference(
  doc: AssetDoc,
  picture: string,
  crop?: [number, number, number, number],
): {
  file: string;
  crop?: [number, number, number, number];
  camera: SheetCamera;
} {
  const refs = refsOf(doc);
  const pic = refs.pictures.find((p) => p.name === picture);
  if (!pic)
    throw new Error(
      `no picture "${picture}" on the document; pictures: ${refs.pictures.map((p) => p.name).join(", ")}`,
    );
  const rec = pic.perspective as unknown as { basis: Basis } | undefined;
  if (!rec?.basis)
    throw new Error(
      `picture "${picture}" has no perspective camera; solve it first with the trace op perspective`,
    );
  const c = crop ?? [0, 0, pic.size_px[0], pic.size_px[1]];
  return {
    file: pic.file,
    ...(crop ? { crop } : {}),
    camera: sheetCamera(rec.basis, c),
  };
}

/** Fills a polygon (picture px) into a mask, even-odd, at whole-pixel centres. */
function fillPoly(
  m: Uint8Array,
  W: number,
  H: number,
  pts: [number, number][],
): void {
  if (pts.length < 3) return;
  const ys = pts.map((p) => p[1]);
  const y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const y1 = Math.min(H - 1, Math.ceil(Math.max(...ys)));
  for (let y = y0; y <= y1; y++) {
    const yc = y + 0.5;
    const xs: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      if (a[1] <= yc !== b[1] <= yc)
        xs.push(a[0] + ((yc - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.ceil(xs[k]! - 0.5));
      const xb = Math.min(W - 1, Math.floor(xs[k + 1]! - 0.5));
      for (let x = xa; x <= xb; x++) m[y * W + x] = 1;
    }
  }
}

/** Distance (px, 3-4 chamfer / 3) of every pixel to the nearest set pixel of `seed`. */
function distanceTo(seed: Uint8Array, W: number, H: number): Float32Array {
  const d = new Float32Array(W * H).fill(1e9);
  for (let i = 0; i < W * H; i++) if (seed[i]) d[i] = 0;
  const pass = (x: number, y: number, dx: number, dy: number, c: number) => {
    const xx = x + dx;
    const yy = y + dy;
    if (xx < 0 || yy < 0 || xx >= W || yy >= H) return;
    const v = d[yy * W + xx]! + c;
    if (v < d[y * W + x]!) d[y * W + x] = v;
  };
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      pass(x, y, -1, 0, 3);
      pass(x, y, 0, -1, 3);
      pass(x, y, -1, -1, 4);
      pass(x, y, 1, -1, 4);
    }
  for (let y = H - 1; y >= 0; y--)
    for (let x = W - 1; x >= 0; x--) {
      pass(x, y, 1, 0, 3);
      pass(x, y, 0, 1, 3);
      pass(x, y, 1, 1, 4);
      pass(x, y, -1, 1, 4);
    }
  for (let i = 0; i < W * H; i++) d[i] = d[i]! / 3;
  return d;
}

const borderOf = (m: Uint8Array, W: number, H: number): Uint8Array => {
  const b = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!m[i]) continue;
      if (
        x === 0 ||
        y === 0 ||
        x === W - 1 ||
        y === H - 1 ||
        !m[i - 1] ||
        !m[i + 1] ||
        !m[i - W] ||
        !m[i + W]
      )
        b[i] = 1;
    }
  return b;
};

/**
 * The largest gap between the model drawn through a perspective picture's camera and the
 * subject, measured inside the subject only: the subject is the union of the picture's traced
 * outlines, not the picture's own dark or turned corners. Each border pixel of the subject is
 * measured to the nearest drawn model edge (creases and borders: a traced outline is a body's
 * side, whose lines are model edges, not only its silhouette).
 */
export function subjectGap(
  doc: AssetDoc,
  picture: string,
  mesh: { positions: ArrayLike<number>; indices: ArrayLike<number> },
): {
  gapPx: number;
  at: [number, number];
  on: "model" | "subject";
  outlines: number;
} | null {
  const refs = refsOf(doc);
  const pic = refs.pictures.find((p) => p.name === picture);
  const rec = pic?.perspective as unknown as { basis: Basis } | undefined;
  if (!pic || !rec?.basis) return null;
  const outs = refs.outlines.filter((o) => o.picture === picture && o.closed);
  if (!outs.length) return null;
  const [W, H] = pic.size_px;
  const subj = new Uint8Array(W * H);
  for (const o of outs) {
    const pts: [number, number][] = [];
    for (const s of o.segments_px) {
      pts.push([s[0]!, s[1]!]);
      if (s.length >= 6) pts.push([s[4]!, s[5]!]);
    }
    fillPoly(subj, W, H, pts);
  }
  const B = rec.basis;
  const P = mesh.positions;
  const I = mesh.indices;
  const proj = (k: number): [number, number] | null => {
    const X: V3 = [P[3 * k]!, P[3 * k + 1]!, P[3 * k + 2]!];
    const v: V3 = [X[0] - B.P[0], X[1] - B.P[1], X[2] - B.P[2]];
    const z = v[0] * B.f[0] + v[1] * B.f[1] + v[2] * B.f[2];
    if (z <= 1e-6) return null;
    return [
      B.cx + (B.F * (v[0] * B.r[0] + v[1] * B.r[1] + v[2] * B.r[2])) / z,
      B.cy - (B.F * (v[0] * B.u[0] + v[1] * B.u[1] + v[2] * B.u[2])) / z,
    ];
  };
  // the model's drawn edges: creases over 20 degrees and open borders (a traced outline is a
  // body's side seen through the camera; its lines are the model's edges, not only its silhouette)
  const edges = new Uint8Array(W * H);
  const key = (k: number) =>
    `${Math.round(P[3 * k]! * 1e5)},${Math.round(P[3 * k + 1]! * 1e5)},${Math.round(P[3 * k + 2]! * 1e5)}`;
  const nrm = (t: number): V3 => {
    const v = (j: number): V3 => [
      P[3 * I[t + j]!]!,
      P[3 * I[t + j]! + 1]!,
      P[3 * I[t + j]! + 2]!,
    ];
    const [a, b, c] = [v(0), v(1), v(2)];
    const e1: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n: V3 = [
      e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2],
      e1[0] * e2[1] - e1[1] * e2[0],
    ];
    const l = Math.hypot(...n) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  const byEdge = new Map<string, { a: number; b: number; ns: V3[] }>();
  for (let t = 0; t + 2 < I.length; t += 3) {
    const n = nrm(t);
    for (let j = 0; j < 3; j++) {
      const a = I[t + j]!;
      const b = I[t + ((j + 1) % 3)]!;
      const ka = key(a);
      const kb = key(b);
      const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const e = byEdge.get(k) ?? { a, b, ns: [] };
      e.ns.push(n);
      byEdge.set(k, e);
    }
  }
  const cos20 = Math.cos((20 * Math.PI) / 180);
  for (const e of byEdge.values()) {
    const crease =
      e.ns.length !== 2 ||
      e.ns[0]![0] * e.ns[1]![0] +
        e.ns[0]![1] * e.ns[1]![1] +
        e.ns[0]![2] * e.ns[1]![2] <
        cos20;
    if (!crease) continue;
    const a = proj(e.a);
    const b = proj(e.b);
    if (!a || !b) continue;
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])) + 1;
    for (let s = 0; s <= n; s++) {
      const x = Math.round(a[0] + ((b[0] - a[0]) * s) / n);
      const y = Math.round(a[1] + ((b[1] - a[1]) * s) / n);
      if (x >= 0 && y >= 0 && x < W && y < H) edges[y * W + x] = 1;
    }
  }
  const bs = borderOf(subj, W, H);
  const dE = distanceTo(edges, W, H);
  let best = {
    gapPx: 0,
    at: [0, 0] as [number, number],
    on: "model" as "model" | "subject",
  };
  for (let i = 0; i < W * H; i++) {
    // the subject's border away from every model edge
    if (bs[i] && dE[i]! > best.gapPx)
      best = { gapPx: dE[i]!, at: [i % W, Math.floor(i / W)], on: "subject" };
  }
  return { ...best, outlines: outs.length };
}

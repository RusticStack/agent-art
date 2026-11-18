// P7.10 head template fit (face route): the stated corners of `head-template.ts` cast on the smooth
// reference surface S and stored as (triangle of S, barycentric); read on any shape of S (same
// topology for both sexes and every source shape), mirrored, pushed by their stated offsets, the
// stated four-corner faces made flat (each corner moves at most `cap`), split on the shorter
// diagonal, and oriented outward.
import { EYE, LID_RING } from "./head-eye.ts";
import {
  HEAD_CENTRE,
  NECK_AXIS_Z,
  HEAD_TEMPLATE,
  HEAD_SHAPE,
  type HeadShape,
  type TemplatePoint,
  type TemplateFace,
} from "./head-template.ts";

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);

/** A stored corner: a point of S, or the place of another corner. */
export type Anchor = { tri: number; bary: V3 } | { from: string };

export interface Surface {
  positions: ArrayLike<number>;
  triangles: ArrayLike<number>;
}

/** The frame of a body: the eye landmark (metres) and the scale (head height / 207 mm). */
export interface Frame {
  eye: V3;
  scale: number;
}

const toWorld = (fr: Frame, mm: V3): V3 => [
  (mm[0] / 1000) * fr.scale,
  fr.eye[1] + (mm[1] / 1000) * fr.scale,
  fr.eye[2] + (mm[2] / 1000) * fr.scale,
];

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * The stated proportions (`HEAD_SHAPE`) as a smooth warp of S: the crown above the brow lowered, the
 * temples narrowed, the cheek and jaw widened at the front of the face (the ear and the neck ring
 * stay). Applied to every shape of S alike, so morph deltas stay linear.
 */
export function warpSurface<S extends Surface>(
  S: S,
  fr: Frame,
  sh: HeadShape,
): S {
  const P = Float64Array.from(S.positions as ArrayLike<number>);
  const k = fr.scale / 1000;
  for (let i = 0; i < P.length; i += 3) {
    const x = P[i] / k,
      y = (P[i + 1] - fr.eye[1]) / k,
      z = (P[i + 2] - fr.eye[2]) / k;
    // proportions in units of the eye-to-chin height (103 mm on the female base)
    const r = y / 103;
    const front = smooth(-80, -45, z),
      side = smooth(12, 38, Math.abs(x));
    const g = (c: number, s: number) => Math.exp(-0.5 * ((r - c) / s) ** 2);
    const neckOff = smooth(-1.0, -0.8, r);
    let sx = 1 - (1 - sh.temple) * smooth(0, 0.45, r);
    sx +=
      (sh.cheek * g(-0.26, 0.2) + sh.jaw * g(-0.66, 0.14)) *
      front *
      side *
      neckOff;
    // the chin wider (a chin that rounds instead of a point), front only
    sx += (sh.chin ?? 0) * g(-0.88, 0.09) * front * smooth(3, 18, Math.abs(x));
    let ny = y;
    if (y > sh.crownFrom) ny = sh.crownFrom + (y - sh.crownFrom) * sh.crown;
    P[i] = x * sx * k;
    P[i + 1] = fr.eye[1] + ny * k;
  }
  return { ...S, positions: P };
}

/**
 * The lid's inner corner for a lid-ring corner e and eye centre c: from e mostly straight back
 * (toward c, its sideways part cut to `EYE.inward`), until it is `EYE.innerRadius` from c or as
 * near c as that line comes. Mostly back, so the opening seen from the front stays the lid ring's.
 */
function innerCorner(e: V3, c: V3, k: number): V3 {
  const d = sub(c, e);
  const dir: V3 = [d[0] * EYE.inward, d[1] * EYE.inward, d[2]];
  const l = len(dir);
  const u: V3 = [dir[0] / l, dir[1] / l, dir[2] / l];
  // |e + t u - c| = r: t^2 - 2 t (u.d) + |d|^2 - r^2 = 0, the first root; else the nearest point
  const r = EYE.innerRadius * k;
  const b = dot(u, d),
    q = dot(d, d) - r * r;
  const disc = b * b - q;
  const t = disc >= 0 ? b - Math.sqrt(disc) : b;
  return [e[0] + u[0] * t, e[1] + u[1] * t, e[2] + u[2] * t];
}

/** Distance from p to the triangle abc. */
function pointTriangle(p: V3, a: V3, b: V3, c: V3): number {
  const ab = sub(b, a),
    ac = sub(c, a),
    ap = sub(p, a);
  const d1 = dot(ab, ap),
    d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return len(ap);
  const bp = sub(p, b);
  const d3 = dot(ab, bp),
    d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return len(bp);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return len(sub(p, [a[0] + v * ab[0], a[1] + v * ab[1], a[2] + v * ab[2]]));
  }
  const cp = sub(p, c);
  const d5 = dot(ab, cp),
    d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return len(cp);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return len(sub(p, [a[0] + w * ac[0], a[1] + w * ac[1], a[2] + w * ac[2]]));
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return len(
      sub(p, [
        b[0] + w * (c[0] - b[0]),
        b[1] + w * (c[1] - b[1]),
        b[2] + w * (c[2] - b[2]),
      ]),
    );
  }
  const n = cross(ab, ac);
  return Math.abs(dot(ap, n)) / len(n);
}

/** First hit (smallest t > 0) of the ray o + t d on S; null when it misses. */
function rayHit(
  S: Surface,
  o: V3,
  d: V3,
): { tri: number; bary: V3; t: number } | null {
  const P = S.positions,
    T = S.triangles;
  let best: { tri: number; bary: V3; t: number } | null = null;
  for (let t = 0; t < T.length; t += 3) {
    const a: V3 = [P[T[t] * 3], P[T[t] * 3 + 1], P[T[t] * 3 + 2]];
    const b: V3 = [P[T[t + 1] * 3], P[T[t + 1] * 3 + 1], P[T[t + 1] * 3 + 2]];
    const c: V3 = [P[T[t + 2] * 3], P[T[t + 2] * 3 + 1], P[T[t + 2] * 3 + 2]];
    const e1 = sub(b, a),
      e2 = sub(c, a);
    const p = cross(d, e2);
    const det = dot(e1, p);
    if (Math.abs(det) < 1e-16) continue;
    const s = sub(o, a);
    const u = dot(s, p) / det;
    if (u < -1e-9 || u > 1 + 1e-9) continue;
    const q = cross(s, e1);
    const v = dot(d, q) / det;
    if (v < -1e-9 || u + v > 1 + 1e-9) continue;
    const tt = dot(e2, q) / det;
    if (tt <= 1e-7 || (best && tt >= best.t)) continue;
    best = { tri: t / 3, bary: [1 - u - v, u, v], t: tt };
  }
  return best;
}

/** The ray of a stated point in a frame. */
function rayOf(fr: Frame, p: TemplatePoint): { o: V3; d: V3 } {
  const far = 1;
  if ("front" in p) {
    const w = toWorld(fr, [p.front[0], p.front[1], 0]);
    return { o: [w[0], w[1], fr.eye[2] + far], d: [0, 0, -1] };
  }
  if ("side" in p) {
    const w = toWorld(fr, [0, p.side[1], p.side[0]]);
    return { o: [far, w[1], w[2]], d: [-1, 0, 0] };
  }
  if ("under" in p) {
    const w = toWorld(fr, [p.under[0], 0, p.under[1]]);
    return { o: [w[0], fr.eye[1] - 0.3, w[2]], d: [0, 1, 0] };
  }
  if ("radial" in p) {
    const [az, el] = p.radial.map((x) => (x * Math.PI) / 180);
    return {
      o: toWorld(fr, HEAD_CENTRE),
      d: [
        Math.sin(az) * Math.cos(el),
        Math.sin(el),
        Math.cos(az) * Math.cos(el),
      ],
    };
  }
  if ("ring" in p) {
    const az = (p.ring[0] * Math.PI) / 180;
    return {
      o: toWorld(fr, [0, p.ring[1], NECK_AXIS_Z]),
      d: [Math.sin(az), 0, Math.cos(az)],
    };
  }
  throw new Error("a derived point has no ray");
}

/** Casts every stated point on S (once, on the female base); throws naming a point that misses. */
export function castTemplate(
  S: Surface,
  fr: Frame,
  points = HEAD_TEMPLATE.points,
): Record<string, Anchor> {
  const out: Record<string, Anchor> = {};
  for (const [name, p] of Object.entries(points)) {
    if ("from" in p) {
      out[name] = { from: p.from };
      continue;
    }
    const r = rayOf(fr, p);
    // a ray exactly on the midline can slip between S's two halves: nudged 1 micron to the left
    if (Math.abs(r.o[0]) < 1e-9) r.o[0] = 1e-6;
    const h = rayHit(S, r.o, r.d);
    if (!h) throw new Error(`head template: the ray of ${name} misses S`);
    out[name] = { tri: h.tri, bary: h.bary };
  }
  return out;
}

export interface TemplateMesh {
  /** Positions (metres), 3 per corner. */
  P: Float64Array;
  T: number[];
  /** Corner names (`R.` for the mirrored right corners). */
  names: string[];
  /** Per triangle: its zone and its stated face (plane) index. */
  zone: string[];
  planeOf: number[];
  /** The eye centres (metres), left and right. */
  eyes: { L: V3; R: V3 };
  /** Stated faces of four corners (corner ids). */
  quads: number[][];
  /** Largest move of a corner to make its faces flat (metres) and the worst turn left inside a stated face (degrees). */
  flatMove: number;
  flatTurn: number;
  lines: string[];
}

/** Zones whose split faces take the convex diagonal (the skull and neck); the face keeps the shorter. */
const CONVEX = /^(scalp|forehead|brow|side|jaw|neck)$/;

export interface BuildOptions {
  /** Which base: picks the stated per-sex offsets. */
  sex?: "female" | "male";
  /** Largest move of a corner to flatten its faces (metres, default 2 mm). */
  cap?: number;
  points?: Record<string, TemplatePoint>;
  faces?: TemplateFace[];
}

/** Reads the stored corners on a shape of S and builds the head's planes. */
export function buildTemplate(
  S: Surface,
  an: Record<string, Anchor>,
  fr: Frame,
  o: BuildOptions = {},
): TemplateMesh {
  const points = o.points ?? HEAD_TEMPLATE.points;
  const faces = o.faces ?? HEAD_TEMPLATE.faces;
  const cap = o.cap ?? 0.002;
  const SP = S.positions,
    ST = S.triangles;
  const base = new Map<string, V3>();
  const read = (name: string): V3 => {
    const hit = base.get(name);
    if (hit) return hit;
    const a = an[name];
    if (!a) throw new Error(`head template: no corner ${name}`);
    let p: V3;
    if ("from" in a) p = [...read(a.from)] as V3;
    else {
      p = [0, 0, 0];
      for (let k = 0; k < 3; k++)
        for (let c = 0; c < 3; c++)
          p[c] += a.bary[k] * SP[ST[a.tri * 3 + k] * 3 + c];
    }
    const pt = points[name];
    const off = [...(pt.off ?? [0, 0, 0])];
    const so = o.sex && pt.sexOff?.[o.sex];
    if (so) for (let c = 0; c < 3; c++) off[c] += so[c];
    for (let c = 0; c < 3; c++) p[c] += (off[c] / 1000) * fr.scale;
    if (pt.lift && !("from" in pt)) {
      // outward along the point's ray: away from the centre for radial and ring points, back toward
      // the ray's origin for the others
      const r = rayOf(fr, pt);
      const s = "radial" in pt || "ring" in pt ? 1 : -1;
      for (let c = 0; c < 3; c++)
        p[c] += ((s * r.d[c] * pt.lift) / 1000) * fr.scale;
    }
    if (name.startsWith("m_")) p[0] = 0;
    base.set(name, p);
    return p;
  };
  const names: string[] = [];
  const pos: V3[] = [];
  const idx = new Map<string, number>();
  for (const name of Object.keys(points)) {
    const p = read(name);
    idx.set(name, pos.length);
    names.push(name);
    pos.push([...p] as V3);
    if (!name.startsWith("m_")) {
      idx.set("R." + name, pos.length);
      names.push("R." + name);
      pos.push([-p[0], p[1], p[2]]);
    }
  }
  // the eyes: each ball's centre behind the mean of its lid ring; the lid's inner ring on a sphere
  // about it inside the ball (head-eye.ts)
  const eyes = { L: [0, 0, 0] as V3, R: [0, 0, 0] as V3 };
  const eyeBack = { L: 0, R: 0 };
  if (idx.has("e_in")) {
    const k = fr.scale / 1000;
    for (const side of ["", "R."]) {
      const ring = LID_RING.map((n) => pos[idx.get(side + n)!]);
      const c = ring.reduce(
        (s, p) => [s[0] + p[0] / 6, s[1] + p[1] / 6, s[2] + p[2] / 6] as V3,
        [0, 0, 0] as V3,
      );
      c[2] -= EYE.back * k;
      eyes[side ? "R" : "L"] = c;
      for (const n of LID_RING) {
        const e = pos[idx.get(side + n)!];
        const d = sub(e, c);
        const l = len(d);
        const i = idx.get(side + "i_" + n.slice(2));
        if (i !== undefined)
          pos[i] = [
            c[0] + (d[0] * EYE.innerRadius * k) / l,
            c[1] + (d[1] * EYE.innerRadius * k) / l,
            c[2] + (d[2] * EYE.innerRadius * k) / l,
          ];
      }
    }
  }
  const rest = pos.map((p) => [...p] as V3);
  const flip = (n: string) =>
    n.startsWith("m_") ? n : n.startsWith("R.") ? n.slice(2) : "R." + n;
  const stated: { ids: number[]; zone: string; split?: boolean }[] = [];
  for (const f of faces) {
    const ids = (v: string[]) =>
      v.map((n) => {
        const i = idx.get(n);
        if (i === undefined)
          throw new Error(
            `head template: a face names ${n}, which is not a corner`,
          );
        return i;
      });
    stated.push({ ids: ids(f.v), zone: f.zone, split: f.split });
    if (!f.v.some((n) => n.startsWith("R.")))
      stated.push({
        ids: ids(f.v.map(flip)).reverse(),
        zone: f.zone,
        split: f.split,
      });
  }
  // orientation: one face outward (the crown fan, away from the head centre), then across shared
  // edges (a neighbour runs a shared edge the other way)
  const centre = toWorld(fr, HEAD_CENTRE);
  const edgeFaces = new Map<string, number[]>();
  stated.forEach((f, i) =>
    f.ids.forEach((a, k) => {
      const b = f.ids[(k + 1) % f.ids.length];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      (edgeFaces.get(key) ?? edgeFaces.set(key, []).get(key)!).push(i);
    }),
  );
  const done = new Array(stated.length).fill(false);
  const runs = (f: number[], a: number, b: number) =>
    f.some((x, k) => x === a && f[(k + 1) % f.length] === b);
  for (let seed = 0; seed < stated.length; seed++) {
    if (done[seed]) continue;
    const f = stated[seed].ids;
    const c = f
      .reduce(
        (s, i) => [s[0] + pos[i][0], s[1] + pos[i][1], s[2] + pos[i][2]] as V3,
        [0, 0, 0] as V3,
      )
      .map((x) => x / f.length) as V3;
    const n = cross(sub(pos[f[1]], pos[f[0]]), sub(pos[f[2]], pos[f[0]]));
    if (dot(n, sub(c, centre)) < 0) stated[seed].ids = f.slice().reverse();
    done[seed] = true;
    const st = [seed];
    while (st.length) {
      const i = st.pop()!;
      const g = stated[i].ids;
      g.forEach((a, k) => {
        const b = g[(k + 1) % g.length];
        for (const j of edgeFaces.get(a < b ? `${a},${b}` : `${b},${a}`)!) {
          if (done[j]) continue;
          if (runs(stated[j].ids, a, b))
            stated[j].ids = stated[j].ids.slice().reverse();
          done[j] = true;
          st.push(j);
        }
      });
    }
  }
  // flatten the stated faces of four or more corners: Jacobi rounds onto each face's plane (Newell
  // normal), every corner held within `cap`
  const quads = stated
    .filter((f) => f.ids.length >= 4 && !f.split)
    .map((f) => f.ids);
  // a corner stated at another's place with no offset stays exactly there (the mouth line's rows):
  // the pair moves as one while the faces are made flat
  const ties: [number, number][] = [];
  names.forEach((n, i) => {
    const pt = points[n.replace(/^R\./, "")];
    if (pt && "from" in pt && !pt.off && !/^(R\.)?i_/.test(n)) {
      const j = idx.get(n.startsWith("R.") ? "R." + pt.from : pt.from);
      if (j !== undefined) ties.push([i, j]);
    }
  });
  const tie = () => {
    for (const [i, j] of ties) {
      const p: V3 = [
        (pos[i][0] + pos[j][0]) / 2,
        (pos[i][1] + pos[j][1]) / 2,
        (pos[i][2] + pos[j][2]) / 2,
      ];
      pos[i] = [...p] as V3;
      pos[j] = [...p] as V3;
    }
  };
  tie();
  for (let it = 0; it < 40; it++) {
    const mv = pos.map(() => [0, 0, 0, 0]);
    for (const q of quads) {
      const c = q.reduce(
        (s, i) =>
          [
            s[0] + pos[i][0] / q.length,
            s[1] + pos[i][1] / q.length,
            s[2] + pos[i][2] / q.length,
          ] as V3,
        [0, 0, 0] as V3,
      );
      const n: V3 = [0, 0, 0];
      q.forEach((i, k) => {
        const a = pos[i],
          b = pos[q[(k + 1) % q.length]];
        n[0] += (a[1] - b[1]) * (a[2] + b[2]);
        n[1] += (a[2] - b[2]) * (a[0] + b[0]);
        n[2] += (a[0] - b[0]) * (a[1] + b[1]);
      });
      const l = len(n) || 1;
      for (const i of q) {
        const d = dot(sub(pos[i], c), n) / l;
        for (let k = 0; k < 3; k++) mv[i][k] -= (d * n[k]) / l;
        mv[i][3]++;
      }
    }
    pos.forEach((p, i) => {
      if (!mv[i][3]) return;
      for (let k = 0; k < 3; k++) p[k] += (0.8 * mv[i][k]) / mv[i][3];
      if (names[i].startsWith("m_")) p[0] = 0;
      const d = sub(p, rest[i]);
      const l = len(d);
      if (l > cap)
        for (let k = 0; k < 3; k++) p[k] = rest[i][k] + (d[k] * cap) / l;
    });
    tie();
  }
  // the mirror kept exact
  names.forEach((n, i) => {
    if (!n.startsWith("R.")) return;
    const j = idx.get(n.slice(2))!;
    pos[i] = [-pos[j][0], pos[j][1], pos[j][2]];
  });
  // a tied pair stands 0.25 mm apart (the lower twin below): a closed mouth with no face of zero area
  for (const [i, j] of ties)
    pos[i] = [pos[j][0], pos[j][1] - 0.00025 * (fr.scale || 1), pos[j][2]];
  // the eyes again, on the flat corners: each centre moved back until every face round the eye
  // (all but the lid's edge band) clears the ball's corner sphere by `EYE.clear`
  if (idx.has("e_in")) {
    const k = fr.scale / 1000;
    for (const side of ["", "R."]) {
      const ring = LID_RING.map((n) => pos[idx.get(side + n)!]);
      const mean = ring.reduce(
        (s, p) => [s[0] + p[0] / 6, s[1] + p[1] / 6, s[2] + p[2] / 6] as V3,
        [0, 0, 0] as V3,
      );
      const near = stated.filter(
        (f) =>
          !/^(lid|lid_l|caruncle)$/.test(f.zone) &&
          f.ids.some((i) => len(sub(pos[i], mean)) < 0.03 * fr.scale),
      );
      const clearance = (c: V3) => {
        let m = Infinity;
        for (const f of near)
          for (let q = 1; q + 1 < f.ids.length; q++)
            m = Math.min(
              m,
              pointTriangle(c, pos[f.ids[0]], pos[f.ids[q]], pos[f.ids[q + 1]]),
            );
        return m;
      };
      let back = EYE.back;
      const at = (b: number): V3 => [mean[0], mean[1], mean[2] - b * k];
      while (
        back < EYE.back + 6 &&
        clearance(at(back)) < (EYE.radius + EYE.clear) * k
      )
        back += 0.25;
      if (process.env.EYE_DEBUG) {
        const c0 = at(back);
        const worst = near
          .map((f) => ({
            f,
            d: Math.min(
              ...f.ids
                .slice(1, -1)
                .map((_, q) =>
                  pointTriangle(
                    c0,
                    pos[f.ids[0]],
                    pos[f.ids[q + 1]],
                    pos[f.ids[q + 2]],
                  ),
                ),
            ),
          }))
          .sort((a, b) => a.d - b.d)
          .slice(0, 4)
          .map(
            ({ f, d }) =>
              `${f.ids.map((i) => names[i]).join("/")} ${(d / k).toFixed(2)}`,
          );
        console.log(
          `eye ${side || "L"} back ${back}: nearest faces ${worst.join(", ")}`,
        );
      }
      const c = at(back);
      eyes[side ? "R" : "L"] = c;
      eyeBack[side ? "R" : "L"] = back;
      for (const n of LID_RING) {
        const i = idx.get(side + "i_" + n.slice(2));
        if (i !== undefined)
          pos[i] = innerCorner(pos[idx.get(side + n)!], c, k);
      }
    }
  }
  let flatMove = 0;
  pos.forEach((p, i) => {
    // the lid's inner corners are placed, not flattened
    if (!/^(R\.)?i_/.test(names[i]))
      flatMove = Math.max(flatMove, len(sub(p, rest[i])));
  });
  const T: number[] = [],
    zone: string[] = [],
    planeOf: number[] = [];
  let flatTurn = 0;
  const bent: string[] = [];
  const nrm = (a: number, b: number, c: number) => {
    const n = cross(sub(pos[b], pos[a]), sub(pos[c], pos[a]));
    const l = len(n) || 1;
    return [n[0] / l, n[1] / l, n[2] / l] as V3;
  };
  stated.forEach((f, pi) => {
    const ids = f.ids;
    if (ids.length === 3) {
      T.push(...ids);
      zone.push(f.zone);
      planeOf.push(pi);
      return;
    }
    if (ids.length > 4 && f.split)
      throw new Error(`head template: a split face of ${ids.length} corners`);
    let tr: number[];
    if (ids.length > 4) {
      // a fan from the first corner (the face is one plane)
      tr = [];
      for (let k = 1; k + 1 < ids.length; k++)
        tr.push(ids[0], ids[k], ids[k + 1]);
    } else if (f.split && CONVEX.test(f.zone)) {
      // the diagonal that leaves the fold convex
      const n = nrm(ids[0], ids[1], ids[2]);
      tr =
        dot(n, sub(pos[ids[3]], pos[ids[0]])) <= 0
          ? [ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]]
          : [ids[0], ids[1], ids[3], ids[1], ids[2], ids[3]];
    } else {
      const d02 = len(sub(pos[ids[0]], pos[ids[2]])),
        d13 = len(sub(pos[ids[1]], pos[ids[3]]));
      tr =
        d02 <= d13
          ? [ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]]
          : [ids[0], ids[1], ids[3], ids[1], ids[2], ids[3]];
    }
    T.push(...tr);
    for (let k = 0; k < tr.length / 3; k++) zone.push(f.zone);
    if (f.split) {
      planeOf.push(pi, -1 - pi);
      return;
    }
    for (let k = 0; k < tr.length / 3; k++) planeOf.push(pi);
    let turn = 0;
    const n0 = nrm(tr[0], tr[1], tr[2]);
    for (let k = 3; k < tr.length; k += 3)
      turn = Math.max(
        turn,
        (Math.acos(
          Math.max(-1, Math.min(1, dot(n0, nrm(tr[k], tr[k + 1], tr[k + 2])))),
        ) *
          180) /
          Math.PI,
      );
    flatTurn = Math.max(flatTurn, turn);
    if (turn > 1 && !names[ids[0]].startsWith("R."))
      bent.push(`${ids.map((i) => names[i]).join("/")} ${turn.toFixed(1)}`);
  });
  // edges used by more than two triangles, or once (borders)
  const ec = new Map<string, number>();
  for (let t = 0; t < T.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = T[t + k],
        b = T[t + ((k + 1) % 3)];
      ec.set(
        a < b ? `${a},${b}` : `${b},${a}`,
        (ec.get(a < b ? `${a},${b}` : `${b},${a}`) ?? 0) + 1,
      );
    }
  const border = [...ec]
    .filter(([, c]) => c === 1)
    .map(([k]) =>
      k
        .split(",")
        .map((i) => names[+i])
        .join("-"),
    );
  const over = [...ec]
    .filter(([, c]) => c > 2)
    .map(([k]) =>
      k
        .split(",")
        .map((i) => names[+i])
        .join("-"),
    );
  const lines = [
    `eyes: centres ${eyeBack.L.toFixed(2)} mm behind the lid ring (ball ${EYE.radius} mm, clear ${EYE.clear} mm)`,
    `head template: ${names.length} corners, ${T.length / 3} triangles, ${stated.length} stated faces (${quads.length} of four corners, flat within ${flatTurn.toFixed(2)} deg, corners moved at most ${(flatMove * 1000).toFixed(2)} mm)`,
    `borders: ${border.length} edges${border.length ? " (" + border.slice(0, 12).join(" ") + (border.length > 12 ? " ..." : "") + ")" : ""}; edges in more than two triangles: ${over.length}${over.length ? " (" + over.slice(0, 8).join(" ") + ")" : ""}`,
  ];
  if (bent.length)
    lines.push(
      `stated faces of four corners not flat within 1 degree (state them as two triangles): ${bent.join(", ")}`,
    );
  return {
    P: Float64Array.from(pos.flat()),
    T,
    names,
    zone,
    planeOf,
    quads,
    eyes,
    flatMove,
    flatTurn,
    lines,
  };
}

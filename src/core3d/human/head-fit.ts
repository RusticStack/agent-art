// P7.10 head template fit (face route): the stated corners of `head-template.ts` cast on the smooth
// reference surface S and stored as (triangle of S, barycentric); read on any shape of S (same
// topology for both sexes and every source shape), mirrored, pushed by their stated offsets, the
// stated four-corner faces made flat (each corner moves at most `cap`), split on the shorter
// diagonal, and oriented outward.
import { HEAD_CENTRE, NECK_AXIS_Z, HEAD_TEMPLATE, type TemplatePoint, type TemplateFace } from "./head-template.ts";

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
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

const toWorld = (fr: Frame, mm: V3): V3 => [mm[0] / 1000 * fr.scale, fr.eye[1] + (mm[1] / 1000) * fr.scale, fr.eye[2] + (mm[2] / 1000) * fr.scale];

/** First hit (smallest t > 0) of the ray o + t d on S; null when it misses. */
function rayHit(S: Surface, o: V3, d: V3): { tri: number; bary: V3; t: number } | null {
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
    return { o: toWorld(fr, HEAD_CENTRE), d: [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)] };
  }
  if ("ring" in p) {
    const az = (p.ring[0] * Math.PI) / 180;
    return { o: toWorld(fr, [0, p.ring[1], NECK_AXIS_Z]), d: [Math.sin(az), 0, Math.cos(az)] };
  }
  throw new Error("a derived point has no ray");
}

/** Casts every stated point on S (once, on the female base); throws naming a point that misses. */
export function castTemplate(S: Surface, fr: Frame, points = HEAD_TEMPLATE.points): Record<string, Anchor> {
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
  /** Stated faces of four corners (corner ids). */
  quads: number[][];
  /** Largest move of a corner to make its faces flat (metres) and the worst turn left inside a stated face (degrees). */
  flatMove: number;
  flatTurn: number;
  lines: string[];
}

export interface BuildOptions {
  /** Largest move of a corner to flatten its faces (metres, default 2 mm). */
  cap?: number;
  points?: Record<string, TemplatePoint>;
  faces?: TemplateFace[];
}

/** Reads the stored corners on a shape of S and builds the head's planes. */
export function buildTemplate(S: Surface, an: Record<string, Anchor>, fr: Frame, o: BuildOptions = {}): TemplateMesh {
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
      for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) p[c] += a.bary[k] * SP[ST[a.tri * 3 + k] * 3 + c];
    }
    const off = points[name].off ?? [0, 0, 0];
    for (let c = 0; c < 3; c++) p[c] += (off[c] / 1000) * fr.scale;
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
  const rest = pos.map((p) => [...p] as V3);
  const flip = (n: string) => (n.startsWith("m_") ? n : n.startsWith("R.") ? n.slice(2) : "R." + n);
  const stated: { ids: number[]; zone: string; split?: boolean }[] = [];
  for (const f of faces) {
    const ids = (v: string[]) =>
      v.map((n) => {
        const i = idx.get(n);
        if (i === undefined) throw new Error(`head template: a face names ${n}, which is not a corner`);
        return i;
      });
    stated.push({ ids: ids(f.v), zone: f.zone, split: f.split });
    if (!f.v.some((n) => n.startsWith("R."))) stated.push({ ids: ids(f.v.map(flip)).reverse(), zone: f.zone, split: f.split });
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
  const runs = (f: number[], a: number, b: number) => f.some((x, k) => x === a && f[(k + 1) % f.length] === b);
  for (let seed = 0; seed < stated.length; seed++) {
    if (done[seed]) continue;
    const f = stated[seed].ids;
    const c = f.reduce((s, i) => [s[0] + pos[i][0], s[1] + pos[i][1], s[2] + pos[i][2]] as V3, [0, 0, 0] as V3).map((x) => x / f.length) as V3;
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
          if (runs(stated[j].ids, a, b)) stated[j].ids = stated[j].ids.slice().reverse();
          done[j] = true;
          st.push(j);
        }
      });
    }
  }
  // flatten the stated quads: Jacobi rounds onto each quad's plane, every corner held within `cap`
  const quads = stated.filter((f) => f.ids.length === 4 && !f.split).map((f) => f.ids);
  for (let it = 0; it < 40; it++) {
    const mv = pos.map(() => [0, 0, 0, 0]);
    for (const q of quads) {
      const c = q.reduce((s, i) => [s[0] + pos[i][0] / 4, s[1] + pos[i][1] / 4, s[2] + pos[i][2] / 4] as V3, [0, 0, 0] as V3);
      const n = cross(sub(pos[q[2]], pos[q[0]]), sub(pos[q[3]], pos[q[1]]));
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
      if (l > cap) for (let k = 0; k < 3; k++) p[k] = rest[i][k] + (d[k] * cap) / l;
    });
  }
  // the mirror kept exact
  names.forEach((n, i) => {
    if (!n.startsWith("R.")) return;
    const j = idx.get(n.slice(2))!;
    pos[i] = [-pos[j][0], pos[j][1], pos[j][2]];
  });
  let flatMove = 0;
  pos.forEach((p, i) => (flatMove = Math.max(flatMove, len(sub(p, rest[i])))));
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
    if (ids.length !== 4) throw new Error(`head template: a face of ${ids.length} corners`);
    const d02 = len(sub(pos[ids[0]], pos[ids[2]])),
      d13 = len(sub(pos[ids[1]], pos[ids[3]]));
    const tr = d02 <= d13 ? [ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]] : [ids[0], ids[1], ids[3], ids[1], ids[2], ids[3]];
    T.push(...tr);
    zone.push(f.zone, f.zone);
    if (f.split) {
      planeOf.push(pi, -1 - pi);
      return;
    }
    planeOf.push(pi, pi);
    const n1 = nrm(tr[0], tr[1], tr[2]),
      n2 = nrm(tr[3], tr[4], tr[5]);
    const turn = (Math.acos(Math.max(-1, Math.min(1, dot(n1, n2)))) * 180) / Math.PI;
    flatTurn = Math.max(flatTurn, turn);
    if (turn > 1 && !names[ids[0]].startsWith("R.")) bent.push(`${ids.map((i) => names[i]).join("/")} ${turn.toFixed(1)}`);
  });
  // edges used by more than two triangles, or once (borders)
  const ec = new Map<string, number>();
  for (let t = 0; t < T.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = T[t + k],
        b = T[t + ((k + 1) % 3)];
      ec.set(a < b ? `${a},${b}` : `${b},${a}`, (ec.get(a < b ? `${a},${b}` : `${b},${a}`) ?? 0) + 1);
    }
  const border = [...ec].filter(([, c]) => c === 1).map(([k]) => k.split(",").map((i) => names[+i]).join("-"));
  const over = [...ec].filter(([, c]) => c > 2).map(([k]) => k.split(",").map((i) => names[+i]).join("-"));
  const lines = [
    `head template: ${names.length} corners, ${T.length / 3} triangles, ${stated.length} stated faces (${quads.length} of four corners, flat within ${flatTurn.toFixed(2)} deg, corners moved at most ${(flatMove * 1000).toFixed(2)} mm)`,
    `borders: ${border.length} edges${border.length ? " (" + border.slice(0, 12).join(" ") + (border.length > 12 ? " ..." : "") + ")" : ""}; edges in more than two triangles: ${over.length}${over.length ? " (" + over.slice(0, 8).join(" ") + ")" : ""}`,
  ];
  if (bent.length) lines.push(`stated faces of four corners not flat within 1 degree (state them as two triangles): ${bent.join(", ")}`);
  return { P: Float64Array.from(pos.flat()), T, names, zone, planeOf, quads, flatMove, flatTurn, lines };
}

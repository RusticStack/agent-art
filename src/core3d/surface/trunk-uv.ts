// Tiling UVs in metres for a tall trunk with buttresses: v is the height (metres), u the length
// round the trunk's own outline at that height (the contour of a level cut through the body,
// metres along it), so a flange's faces take the bark at its true size instead of the squeeze a
// cylinder projection gives a radial fin. The number of tiles round each outline is held to a
// whole number (the seam matches) except in short bands where the count steps; the seam runs
// where a stated direction crosses the outline nearest the axis (a hollow between flanges).
// Tubes (roots running over the ground) take u round and v along their own centre lines.
// A stretch figure per region says how true the metres are.
// Axes: metres, +Y up.
import type { RegionMesh } from "../kernel/mesh/types.ts";
import { tilingUVs } from "../backends/tiling.ts";

type V3 = [number, number, number];

export interface TrunkUVSpec {
  /** Metres one tile covers. */
  metres: number;
  /** The seam's direction about the axis, degrees from +x toward +z (default 0). */
  seamDeg?: number;
  /** Regions mapped as tubes along their centre lines (roots on the ground), with the lines. */
  tubes?: {
    regions: (name: string) => boolean;
    lines: { path: V3[]; radius?: number | number[] }[];
  };
  /** Metres over which the whole-number count of tiles round the outline steps (default 3). */
  band?: number;
  /**
   * true (default): a whole number of tiles round each outline (the seam matches; u shears a
   * little where the count steps). false: u in true metres (no shear; the seam does not match).
   */
  match?: boolean;
  /**
   * Charts instead of level cuts: the trunk round its axis (u = angle x the axis radius at that
   * height: no shear from the flanges), each fin (a region `fins` names) flat in its own radial
   * plane (u = distance from the axis, v = height: true metres on both faces), seams where a fin
   * meets the trunk. Level cuts carry the fins' growth round the outline into the column (shear).
   */
  charts?: {
    axis: { path: V3[]; radius: number[] };
    fins: (name: string) => boolean;
  };
}

interface Loop {
  pts: [number, number][];
  /** Cumulative length at each point (closed: the last runs back to the first). */
  cum: number[];
  L: number;
}

/** Level cut of the closed mesh at height y: closed loops in xz. */
function slice(
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  tris: number[],
  y: number,
): Loop[] {
  const next = new Map<string, { to: string; p: [number, number] }>();
  const key = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  const cross = (a: number, b: number): [number, number] => {
    const ya = P[a * 3 + 1],
      yb = P[b * 3 + 1];
    const t = (y - ya) / (yb - ya);
    return [
      P[a * 3] + (P[b * 3] - P[a * 3]) * t,
      P[a * 3 + 2] + (P[b * 3 + 2] - P[a * 3 + 2]) * t,
    ];
  };
  for (const t of tris) {
    const v = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]];
    const above = v.map((i) => P[i * 3 + 1] > y);
    const n = above.filter(Boolean).length;
    if (n === 0 || n === 3) continue;
    // the edges crossed, in the order that keeps the outside on one hand: from the edge where
    // the surface goes from below to above (walking the triangle's corners) to the other
    const es: [number, number][] = [];
    for (let k = 0; k < 3; k++) {
      const a = v[k],
        b = v[(k + 1) % 3];
      if (above[k] !== above[(k + 1) % 3]) es.push([a, b]);
    }
    // es[0], es[1] in winding order; orient so loops all run the same way
    let [e0, e1] = es;
    const up0 = !above[v.indexOf(e0[0])];
    if (!up0) [e0, e1] = [e1, e0];
    next.set(key(e0[0], e0[1]), {
      to: key(e1[0], e1[1]),
      p: cross(e0[0], e0[1]),
    });
  }
  const loops: Loop[] = [];
  const seen = new Set<string>();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const pts: [number, number][] = [];
    let k: string | undefined = start;
    while (k && !seen.has(k)) {
      seen.add(k);
      const e = next.get(k);
      if (!e) break;
      pts.push(e.p);
      k = e.to;
    }
    if (pts.length < 3) continue;
    const cum = [0];
    for (let i = 1; i < pts.length; i++)
      cum.push(
        cum[i - 1] +
          Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]),
      );
    const L =
      cum[pts.length - 1] +
      Math.hypot(
        pts[0][0] - pts[pts.length - 1][0],
        pts[0][1] - pts[pts.length - 1][1],
      );
    loops.push({ pts, cum, L });
  }
  return loops;
}

/** Nearest point on a loop: its arc length and distance. */
function along(l: Loop, x: number, z: number) {
  let best = Infinity,
    s = 0;
  const n = l.pts.length;
  for (let i = 0; i < n; i++) {
    const a = l.pts[i],
      b = l.pts[(i + 1) % n];
    const dx = b[0] - a[0],
      dz = b[1] - a[1];
    const q = dx * dx + dz * dz;
    const t =
      q > 0
        ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / q))
        : 0;
    const d = Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z);
    if (d < best) {
      best = d;
      s = l.cum[i] + Math.sqrt(q) * t;
    }
  }
  return { s, d: best };
}

/** Where the seam crosses the loop: arc length of the crossing nearest the loop's centre. */
function seamAt(l: Loop, deg: number): number {
  // the area centroid (steady from height to height, unlike the mean of the points)
  let cx = 0,
    cz = 0,
    A = 0;
  for (let i = 0; i < l.pts.length; i++) {
    const p = l.pts[i],
      q = l.pts[(i + 1) % l.pts.length];
    const c = p[0] * q[1] - q[0] * p[1];
    A += c;
    cx += (p[0] + q[0]) * c;
    cz += (p[1] + q[1]) * c;
  }
  if (Math.abs(A) > 1e-12) {
    cx /= 3 * A;
    cz /= 3 * A;
  }
  const a0 = (deg * Math.PI) / 180;
  const dx = Math.cos(a0),
    dz = Math.sin(a0);
  let best = Infinity,
    s = 0;
  const n = l.pts.length;
  for (let i = 0; i < n; i++) {
    const a = l.pts[i],
      b = l.pts[(i + 1) % n];
    // ray (c + r d) against segment a..b
    const ex = b[0] - a[0],
      ez = b[1] - a[1];
    const den = dx * ez - dz * ex;
    if (Math.abs(den) < 1e-12) continue;
    const wx = a[0] - cx,
      wz = a[1] - cz;
    const r = (wx * ez - wz * ex) / den;
    const t = (wx * dz - wz * dx) / den;
    if (r < 0 || t < 0 || t > 1) continue;
    if (r < best) {
      best = r;
      s = l.cum[i] + Math.hypot(ex, ez) * t;
    }
  }
  return s;
}

/**
 * Tiling UVs for a tall trunk (one pair per triangle corner, in tiles) and the words; see the
 * file's head.
 */
export function trunkUVs(
  m: RegionMesh,
  o: TrunkUVSpec,
): { uv: Float32Array; words: string } {
  if (!(o.metres > 0))
    throw new Error(
      `trunk UVs: metres ${o.metres} must be above 0, e.g. { metres: 1 }`,
    );
  const M = o.metres;
  const P = m.positions,
    T = m.triangles;
  const nT = T.length / 3;
  const all = Array.from({ length: nT }, (_, t) => t);
  const isTube = (t: number) =>
    !!o.tubes && o.tubes.regions(m.regions[m.region[t]].name);
  // triangles by height span (for the level cuts)
  const yLo = new Float64Array(nT),
    yHi = new Float64Array(nT);
  for (const t of all) {
    const ys = [0, 1, 2].map((k) => P[T[t * 3 + k] * 3 + 1]);
    yLo[t] = Math.min(...ys);
    yHi[t] = Math.max(...ys);
  }
  const order = all.slice().sort((a, b) => yLo[a] - yLo[b]);
  const at = (y: number) => {
    const out: number[] = [];
    for (const t of order) {
      if (yLo[t] > y) break;
      if (yHi[t] >= y) out.push(t);
    }
    return out;
  };
  // the outline's length with height, and the whole-number count of tiles round it, stepped in bands
  let y0 = Infinity,
    y1 = -Infinity;
  for (const t of all)
    if (!isTube(t)) {
      y0 = Math.min(y0, yLo[t]);
      y1 = Math.max(y1, yHi[t]);
    }
  const seam = o.seamDeg ?? 0;
  const outer = (ls: Loop[]) => ls.reduce((a, b) => (b.L > a.L ? b : a), ls[0]);
  const H: number[] = [],
    Ls: number[] = [];
  for (let y = y0 + 0.01; !o.charts && y < y1; y += 0.25) {
    const ls = slice(P, T, at(y), y);
    if (!ls.length) continue;
    H.push(y);
    Ls.push(outer(ls).L);
  }
  const band = o.band ?? 3;
  const nInt = Ls.map((L) => Math.max(1, Math.round(L / M)));
  // a band's count held whole; steps eased over `band` metres (the only place the seam mismatches)
  const nAt = (y: number) => {
    let w = 0,
      s = 0;
    for (let i = 0; i < H.length; i++) {
      const d = Math.abs(H[i] - y);
      if (d > band / 2) continue;
      w += 1;
      s += nInt[i];
    }
    return w ? s / w : (nInt[0] ?? 1);
  };
  let matched = 0;
  for (const h of H) {
    const n = nAt(h);
    if (Math.abs(n - Math.round(n)) < 1e-6) matched++;
  }
  // each corner of the level-cut triangles: its arc length on its own outline, scaled to the count
  const uv = new Float32Array(nT * 6);
  const vu = new Map<number, { u: number; per: number }>();
  const cornerU = (v: number) => {
    let r = vu.get(v);
    if (r) return r;
    const x = P[v * 3],
      y = P[v * 3 + 1],
      z = P[v * 3 + 2];
    // cut a hair above or below a vertex (never exactly through one)
    const yc = y + (y + 1e-4 < y1 ? 1e-4 : -1e-4);
    const ls = slice(P, T, at(yc), yc);
    let best: Loop | null = null,
      bs = 0,
      bd = Infinity;
    for (const l of ls) {
      const a = along(l, x, z);
      if (a.d < bd) {
        bd = a.d;
        best = l;
        bs = a.s;
      }
    }
    if (!best) {
      r = { u: 0, per: 1 };
    } else {
      const s0 = seamAt(best, seam);
      const s = (((bs - s0) % best.L) + best.L) % best.L;
      const n = o.match === false ? best.L / M : nAt(y);
      r = { u: (s / best.L) * n, per: n };
    }
    vu.set(v, r);
    return r;
  };
  const ch = o.charts;
  // the axis at a height: point and radius (straight between path points, held beyond)
  const axisAt = (y: number): { x: number; z: number; r: number } => {
    const p = ch!.axis.path,
      R = ch!.axis.radius;
    if (y <= p[0][1]) return { x: p[0][0], z: p[0][2], r: R[0] };
    for (let i = 1; i < p.length; i++)
      if (y <= p[i][1]) {
        const f = (y - p[i - 1][1]) / Math.max(1e-9, p[i][1] - p[i - 1][1]);
        return {
          x: p[i - 1][0] + (p[i][0] - p[i - 1][0]) * f,
          z: p[i - 1][2] + (p[i][2] - p[i - 1][2]) * f,
          r: R[i - 1] + (R[i] - R[i - 1]) * f,
        };
      }
    const l = p[p.length - 1];
    return { x: l[0], z: l[2], r: R[R.length - 1] };
  };
  const seamA = (seam * Math.PI) / 180;
  for (const t of all) {
    if (isTube(t)) continue;
    if (ch) {
      const name = m.regions[m.region[t]].name;
      const cs = [0, 1, 2].map((k) => T[t * 3 + k]);
      if (ch.fins(name)) {
        // flat in the fin's radial plane through the triangle's centre
        const cy = (P[cs[0] * 3 + 1] + P[cs[1] * 3 + 1] + P[cs[2] * 3 + 1]) / 3;
        const ax = axisAt(cy);
        const cx = (P[cs[0] * 3] + P[cs[1] * 3] + P[cs[2] * 3]) / 3 - ax.x;
        const cz =
          (P[cs[0] * 3 + 2] + P[cs[1] * 3 + 2] + P[cs[2] * 3 + 2]) / 3 - ax.z;
        const l = Math.hypot(cx, cz) || 1;
        for (let k = 0; k < 3; k++) {
          const a = axisAt(P[cs[k] * 3 + 1]);
          const dx = P[cs[k] * 3] - a.x,
            dz = P[cs[k] * 3 + 2] - a.z;
          uv[(t * 3 + k) * 2] = (dx * cx + dz * cz) / l / M;
          uv[(t * 3 + k) * 2 + 1] = P[cs[k] * 3 + 1] / M;
        }
      } else {
        const us: number[] = [],
          per: number[] = [];
        for (let k = 0; k < 3; k++) {
          const y = P[cs[k] * 3 + 1];
          const a = axisAt(y);
          let th =
            Math.atan2(P[cs[k] * 3 + 2] - a.z, P[cs[k] * 3] - a.x) - seamA;
          th = ((th % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
          const n =
            o.match === false
              ? (2 * Math.PI * a.r) / M
              : Math.max(1, Math.round((2 * Math.PI * a.r) / M));
          us.push((th / (2 * Math.PI)) * n);
          per.push(n);
        }
        const top = Math.max(...us);
        for (let k = 0; k < 3; k++)
          if (top - us[k] > per[k] / 2) us[k] += per[k];
        for (let k = 0; k < 3; k++) {
          uv[(t * 3 + k) * 2] = us[k];
          uv[(t * 3 + k) * 2 + 1] = P[cs[k] * 3 + 1] / M;
        }
      }
      continue;
    }
    const c = [0, 1, 2].map((k) => cornerU(T[t * 3 + k]));
    const us = c.map((q) => q.u);
    const top = Math.max(...us);
    for (let k = 0; k < 3; k++)
      if (top - us[k] > c[k].per / 2) us[k] += c[k].per;
    for (let k = 0; k < 3; k++) {
      uv[(t * 3 + k) * 2] = us[k];
      uv[(t * 3 + k) * 2 + 1] = P[T[t * 3 + k] * 3 + 1] / M;
    }
  }
  // tubes: round and along their centre lines
  let tubeWords = "";
  if (o.tubes) {
    const ts = all.filter(isTube);
    if (ts.length) {
      const sub: RegionMesh = {
        ...m,
        triangles: Uint32Array.from(
          ts.flatMap((t) => [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]]),
        ),
        region: Uint32Array.from(ts.map((t) => m.region[t])),
      };
      const r = tilingUVs(sub, { metres: M, lines: o.tubes.lines });
      ts.forEach((t, i) => {
        for (let k = 0; k < 6; k++) uv[t * 6 + k] = r.uv[i * 6 + k];
      });
      tubeWords = `; ${ts.length} triangles of tubes (roots) round and along their ${o.tubes.lines.length} centre lines`;
    }
  }
  const st = stretchOf(m, uv, M);
  const head = ch
    ? `tiling UVs in metres (trunk, charts): one tile per ${M} m, v up the height; the trunk round its axis (u = angle x the axis radius, ${o.match === false ? "true metres, the seam unmatched" : "a whole number of tiles round it at each height, the seam matched"}, at ${seam} deg), each fin flat in its own radial plane (true metres on both faces; seams where a fin meets the trunk)${tubeWords}`
    : "";
  if (ch)
    return {
      uv,
      words: `${head}; stretch by region (scale, 1 = true metres; anisotropy p95; area over 1.5:1): ${st.map((r) => `${r.name} ${r.scale.toFixed(2)}, ${r.p95.toFixed(2)}, ${Math.round(r.over * 100)} %`).join("; ")}`,
    };
  const words =
    `tiling UVs in metres (trunk): one tile per ${M} m, v up the height, u along the outline of each level cut (${Math.round(Math.min(...Ls))} to ${Math.round(Math.max(...Ls))} m round), ${Math.min(...nInt)} to ${Math.max(...nInt)} whole tiles round it; the seam at ${seam} deg in the nearest hollow, matched over ${Math.round((100 * matched) / Math.max(1, H.length))} % of the height (eased over ${band} m where the count steps)${tubeWords}` +
    `; stretch by region (scale, 1 = true metres; anisotropy p95; area over 1.5:1): ${st.map((r) => `${r.name} ${r.scale.toFixed(2)}, ${r.p95.toFixed(2)}, ${Math.round(r.over * 100)} %`).join("; ")}`;
  return { uv, words };
}

/**
 * Per region (level faces left out: cut ends and the ground cut): the median scale of the UV map against the surface (tiles x metres: 1 is true),
 * the 95th percentile of anisotropy (largest over smallest stretch) and the share of area whose
 * anisotropy is over 1.5, all by area.
 */
export function stretchOf(m: RegionMesh, uv: Float32Array, metres: number) {
  const P = m.positions,
    T = m.triangles;
  const by = new Map<string, { a: number; s: number; an: number }[]>();
  for (let t = 0; t < T.length / 3; t++) {
    const p = [0, 1, 2].map((k) => {
      const v = T[t * 3 + k] * 3;
      return [P[v], P[v + 1], P[v + 2]];
    });
    const e1 = [0, 1, 2].map((k) => p[1][k] - p[0][k]);
    const e2 = [0, 1, 2].map((k) => p[2][k] - p[0][k]);
    const l1 = Math.hypot(...e1);
    if (l1 < 1e-9) continue;
    const ax = e1.map((x) => x / l1);
    const d = e2[0] * ax[0] + e2[1] * ax[1] + e2[2] * ax[2];
    const perp = e2.map((x, k) => x - ax[k] * d);
    const h = Math.hypot(...perp);
    if (h < 1e-9) continue;
    // level faces (cut ends, the ground cut) take no bark from a map that runs up the trunk
    const nx = e1[1] * e2[2] - e1[2] * e2[1],
      ny = e1[2] * e2[0] - e1[0] * e2[2],
      nz = e1[0] * e2[1] - e1[1] * e2[0];
    if (Math.abs(ny) > 0.95 * Math.hypot(nx, ny, nz)) continue;
    // surface frame: (l1, 0), (d, h); UV in metres
    const u = (k: number) => [
      uv[(t * 3 + k) * 2] * metres,
      uv[(t * 3 + k) * 2 + 1] * metres,
    ];
    const q0 = u(0),
      q1 = u(1),
      q2 = u(2);
    const du1 = [q1[0] - q0[0], q1[1] - q0[1]];
    const du2 = [q2[0] - q0[0], q2[1] - q0[1]];
    // J maps surface (x, y) to uv: J [l1 0; d h] = [du1 du2]
    const j11 = du1[0] / l1,
      j21 = du1[1] / l1;
    const j12 = (du2[0] - j11 * d) / h,
      j22 = (du2[1] - j21 * d) / h;
    const a = j11 * j11 + j21 * j21,
      b = j11 * j12 + j21 * j22,
      c = j12 * j12 + j22 * j22;
    const r = Math.sqrt(((a - c) / 2) ** 2 + b * b);
    const s1 = Math.sqrt(Math.max(0, (a + c) / 2 + r));
    const s2 = Math.sqrt(Math.max(0, (a + c) / 2 - r));
    const name = m.regions[m.region[t]].name.replace(/~.*$/, "");
    const list = by.get(name) ?? [];
    list.push({
      a: (l1 * h) / 2,
      s: Math.sqrt(s1 * s2),
      an: s2 > 1e-9 ? s1 / s2 : 99,
    });
    by.set(name, list);
  }
  const out: {
    name: string;
    scale: number;
    p95: number;
    over: number;
    area: number;
  }[] = [];
  for (const [name, l] of by) {
    const A = l.reduce((x, y) => x + y.a, 0);
    const q = (key: "s" | "an", f: number) => {
      const s = l.slice().sort((x, y) => x[key] - y[key]);
      let acc = 0;
      for (const e of s) {
        acc += e.a;
        if (acc >= f * A) return e[key];
      }
      return s[s.length - 1][key];
    };
    out.push({
      name,
      scale: q("s", 0.5),
      p95: q("an", 0.95),
      over: l.filter((e) => e.an > 1.5).reduce((x, y) => x + y.a, 0) / A,
      area: A,
    });
  }
  return out.sort((a, b) => b.area - a.area);
}


/**
 * Tiling UVs for a lathe trunk and its swept limbs (soft/conifer.ts): v up each centre line in
 * metres, u round it, one whole number of tiles round each line for its whole length (from the
 * column's radius at `breast` metres), so a furrow keeps one u from the root swell to the crown:
 * on the swell the bark spreads with the wood instead of stepping to another count. Faces of the
 * regions `trunk` names take the first line; every other face the line whose surface is nearest.
 */
export function columnUVs(
  m: RegionMesh,
  o: {
    metres: number;
    lines: { path: V3[]; radius: number[] }[];
    trunk: (region: string) => boolean;
    /** Height on the first line whose radius sets its tile count (default 1.3 m over its foot). */
    breast?: number;
  },
): { uv: Float32Array; words: string } {
  const M = o.metres;
  if (!(M > 0)) throw new Error(`columnUVs: metres ${M} must be above 0, e.g. 2`);
  interface Run { a: V3; d: V3; L: number; U: V3; V: V3; s0: number; ra: number; rb: number; n: number; line: number }
  const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const crs = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const runsOf: Run[][] = o.lines.map((ln, li) => {
    const out: Run[] = [];
    // the tile count: the radius at breast height on the trunk, the mean radius on a limb
    let ref = ln.radius.reduce((s, r) => s + r, 0) / ln.radius.length;
    if (li === 0) {
      const y = ln.path[0][1] + (o.breast ?? 1.3);
      for (let j = 1; j < ln.path.length; j++)
        if (ln.path[j][1] >= y) {
          const u = (y - ln.path[j - 1][1]) / Math.max(1e-9, ln.path[j][1] - ln.path[j - 1][1]);
          ref = ln.radius[j - 1] + (ln.radius[j] - ln.radius[j - 1]) * u;
          break;
        }
    }
    const n = Math.max(1, Math.round((2 * Math.PI * ref) / M));
    let U: V3 | null = null;
    let s0 = 0;
    for (let j = 0; j + 1 < ln.path.length; j++) {
      const dv = sub(ln.path[j + 1], ln.path[j]);
      const L = Math.hypot(dv[0], dv[1], dv[2]);
      if (L < 1e-9) continue;
      const d = unit(dv);
      if (!U) U = Math.abs(d[1]) >= 0.9 ? unit([1 - d[0] * d[0], -d[0] * d[1], -d[0] * d[2]]) : unit(crs([0, 1, 0], d));
      else { const k = dot(U, d); U = unit([U[0] - d[0] * k, U[1] - d[1] * k, U[2] - d[2] * k]); }
      out.push({ a: ln.path[j], d, L, U, V: crs(d, U), s0, ra: ln.radius[j], rb: ln.radius[j + 1], n, line: li });
      s0 += L;
    }
    return out;
  });
  const others = runsOf.slice(1).flat();
  const T = m.triangles.length / 3;
  const P = m.positions;
  const uv = new Float32Array(T * 6);
  const isTrunk = m.regions.map((r) => o.trunk(r.name));
  const corner = (t: number, k: number): V3 => { const v = m.triangles[t * 3 + k] * 3; return [P[v], P[v + 1], P[v + 2]]; };
  const near = (runs: Run[], c: V3) => {
    let best = Infinity, run = runs[0];
    for (const r of runs) {
      const w0 = sub(c, r.a);
      const h = Math.min(r.L, Math.max(0, dot(w0, r.d)));
      const w = sub(w0, [r.d[0] * h, r.d[1] * h, r.d[2] * h]);
      const dd = Math.hypot(w[0], w[1], w[2]) - (r.ra + ((r.rb - r.ra) * h) / r.L);
      if (dd < best) { best = dd; run = r; }
    }
    return run;
  };
  for (let t = 0; t < T; t++) {
    const cs = [0, 1, 2].map((k) => corner(t, k));
    const c: V3 = [0, 1, 2].map((q) => (cs[0][q] + cs[1][q] + cs[2][q]) / 3) as V3;
    const runs = isTrunk[m.region[t]] || !others.length ? runsOf[0] : others;
    const run = near(runs, c);
    const us: number[] = [], vs: number[] = [];
    for (const q of cs) {
      const w1 = sub(q, run.a);
      const h = dot(w1, run.d);
      const w = sub(w1, [run.d[0] * h, run.d[1] * h, run.d[2] * h]);
      us.push((Math.atan2(dot(w, run.V), dot(w, run.U)) / (2 * Math.PI)) * run.n);
      vs.push((run.s0 + h) / M);
    }
    const top = Math.max(...us);
    for (let k = 0; k < 3; k++) if (top - us[k] > run.n / 2) us[k] += run.n;
    for (let k = 0; k < 3; k++) { uv[(t * 3 + k) * 2] = us[k]; uv[(t * 3 + k) * 2 + 1] = vs[k]; }
  }
  const n0 = runsOf[0][0]?.n ?? 0;
  return {
    uv,
    words: `tiling UVs in metres: one tile per ${M} m; the trunk round its axis ${n0} tiles for its whole height (the furrows keep their place from the root swell up), each limb round its own line, v up each line`,
  };
}

/**
 * How the tiling's v direction turns between neighbouring faces of the regions `keep` names:
 * the largest angle and the 99th percentile, degrees. A patch turned against its neighbour
 * shows as a large angle; a continuous field stays small.
 */
export function uvTurn(
  m: RegionMesh,
  uv: Float32Array,
  keep: (region: string) => boolean,
): { max: number; p99: number; pairs: number } {
  const P = m.positions, TR = m.triangles;
  const T = TR.length / 3;
  const ok = m.regions.map((r) => keep(r.name));
  const vdir = (t: number): [number, number, number] | null => {
    const p = [0, 1, 2].map((k) => [P[TR[t * 3 + k] * 3], P[TR[t * 3 + k] * 3 + 1], P[TR[t * 3 + k] * 3 + 2]]);
    const u = [0, 1, 2].map((k) => uv[(t * 3 + k) * 2]);
    const v = [0, 1, 2].map((k) => uv[(t * 3 + k) * 2 + 1]);
    const e1 = [0, 1, 2].map((q) => p[1][q] - p[0][q]), e2 = [0, 1, 2].map((q) => p[2][q] - p[0][q]);
    const du1 = u[1] - u[0], du2 = u[2] - u[0], dv1 = v[1] - v[0], dv2 = v[2] - v[0];
    const det = du1 * dv2 - du2 * dv1;
    if (Math.abs(det) < 1e-12) return null;
    // the direction in space along which v grows (u held): dP/dv
    const g = [0, 1, 2].map((q) => (-du2 * e1[q] + du1 * e2[q]) / det);
    const l = Math.hypot(g[0], g[1], g[2]);
    return l > 0 ? [g[0] / l, g[1] / l, g[2] / l] : null;
  };
  const edge = new Map<string, number>();
  const angles: number[] = [];
  for (let t = 0; t < T; t++) {
    if (!ok[m.region[t]]) continue;
    for (let k = 0; k < 3; k++) {
      const a = TR[t * 3 + k], b = TR[t * 3 + ((k + 1) % 3)];
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      const o = edge.get(key);
      if (o === undefined) { edge.set(key, t); continue; }
      const d1 = vdir(t), d2 = vdir(o);
      if (!d1 || !d2) continue;
      const c = Math.max(-1, Math.min(1, d1[0] * d2[0] + d1[1] * d2[1] + d1[2] * d2[2]));
      angles.push((Math.acos(c) * 180) / Math.PI);
    }
  }
  angles.sort((x, y) => x - y);
  const r1 = (v: number) => Math.round(v * 10) / 10;
  return {
    max: r1(angles[angles.length - 1] ?? 0),
    p99: r1(angles[Math.floor(angles.length * 0.99)] ?? 0),
    pairs: angles.length,
  };
}
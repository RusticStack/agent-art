// Tiling UVs in metres: a second UV set beside the atlas, so a shared tiling material (a bark or
// wood slot whose maps repeat every few metres) can be laid on a body. Round centre lines (a trunk
// and its roots): u runs round each branch, a whole number of tiles round it, so the wrap has no
// seam, and v runs along it. Without lines: each face takes the side of a box it faces most.
// One pair per triangle corner (the writer welds equal corners). Axes: metres, Y up.
import type { RegionMesh } from "../kernel/mesh/types.ts";

type V3 = [number, number, number];

export interface TilingSpec {
  /** Metres one tile of the shared material covers. */
  metres: number;
  /** Centre lines (each a path, with its radius): u round, v along. */
  lines?: { path: V3[]; radius?: number | number[] }[];
  /** The shared material's map size in texels, for the density said in the reply. */
  texels?: number;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-15 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};

/** Corner UVs (2 per corner, triangle order) in tiles of `metres`, and the reply words. */
export function tilingUVs(
  m: RegionMesh,
  s: TilingSpec,
): { uv: Float32Array; words: string } {
  if (!(s.metres > 0))
    throw new Error(
      `tiling: metres ${s.metres} must be above 0 (the size one tile of the shared material covers), e.g. { metres: 3 }`,
    );
  const T = m.triangles.length / 3;
  const P = m.positions;
  const uv = new Float32Array(T * 6);
  const M = s.metres;
  const corner = (t: number, k: number): V3 => {
    const v = m.triangles[t * 3 + k] * 3;
    return [P[v], P[v + 1], P[v + 2]];
  };
  let words: string;
  if (s.lines?.length) {
    interface Run {
      a: V3;
      d: V3;
      L: number;
      U: V3;
      V: V3;
      s0: number;
      ra: number;
      rb: number;
    }
    const runs: Run[] = [];
    for (const ln of s.lines) {
      const R = Array.isArray(ln.radius)
        ? ln.radius
        : ln.path.map(() => (ln.radius as number | undefined) ?? 1);
      let U: V3 | null = null;
      let s0 = 0;
      for (let j = 0; j + 1 < ln.path.length; j++) {
        const dv = sub(ln.path[j + 1], ln.path[j]);
        const L = Math.hypot(...dv);
        if (L < 1e-9) continue;
        const d = unit(dv);
        if (!U)
          U =
            Math.abs(d[1]) >= 0.9
              ? unit([1 - d[0] * d[0], -d[0] * d[1], -d[0] * d[2]])
              : unit(cross([0, 1, 0], d));
        else {
          const k = dot(U, d);
          U = unit([U[0] - d[0] * k, U[1] - d[1] * k, U[2] - d[2] * k]);
        }
        runs.push({
          a: ln.path[j],
          d,
          L,
          U,
          V: cross(d, U),
          s0,
          ra: R[j] ?? 1,
          rb: R[j + 1] ?? 1,
        });
        s0 += L;
      }
    }
    let lo = Infinity,
      hi = 0;
    for (let t = 0; t < T; t++) {
      const cs = [0, 1, 2].map((k) => corner(t, k));
      const c: V3 = [0, 1, 2].map(
        (q) => (cs[0][q] + cs[1][q] + cs[2][q]) / 3,
      ) as V3;
      // the run whose surface is nearest the triangle's centre gives all three corners their frame
      let best = Infinity;
      let run = runs[0];
      for (const r of runs) {
        const w0 = sub(c, r.a);
        const h = Math.min(r.L, Math.max(0, dot(w0, r.d)));
        const w = sub(w0, [r.d[0] * h, r.d[1] * h, r.d[2] * h]);
        const dd = Math.hypot(...w) - (r.ra + ((r.rb - r.ra) * h) / r.L);
        if (dd < best) {
          best = dd;
          run = r;
        }
      }
      const w0 = sub(c, run.a);
      const hc = Math.min(run.L, Math.max(0, dot(w0, run.d)));
      const rad = run.ra + ((run.rb - run.ra) * hc) / run.L;
      const n = Math.max(1, Math.round((2 * Math.PI * rad) / M));
      lo = Math.min(lo, n);
      hi = Math.max(hi, n);
      const us: number[] = [],
        vs: number[] = [];
      for (const q of cs) {
        const w1 = sub(q, run.a);
        const h = dot(w1, run.d);
        const w = sub(w1, [run.d[0] * h, run.d[1] * h, run.d[2] * h]);
        us.push((Math.atan2(dot(w, run.V), dot(w, run.U)) / (2 * Math.PI)) * n);
        vs.push((run.s0 + h) / M);
      }
      // a triangle across the wrap: its corners brought to the same side (whole tiles: no seam)
      const top = Math.max(...us);
      for (let k = 0; k < 3; k++) if (top - us[k] > n / 2) us[k] += n;
      for (let k = 0; k < 3; k++) {
        uv[(t * 3 + k) * 2] = us[k];
        uv[(t * 3 + k) * 2 + 1] = vs[k];
      }
    }
    words = `tiling UVs in metres: one tile per ${M} m, round each of ${s.lines.length} centre lines a whole number of tiles (${lo} to ${hi}: no seam where it wraps), along each line in metres`;
  } else {
    for (let t = 0; t < T; t++) {
      const cs = [0, 1, 2].map((k) => corner(t, k));
      const n = unit(cross(sub(cs[1], cs[0]), sub(cs[2], cs[0])));
      const ax = [Math.abs(n[0]), Math.abs(n[1]), Math.abs(n[2])];
      const side =
        ax[0] >= ax[1] && ax[0] >= ax[2] ? 0 : ax[1] >= ax[2] ? 1 : 2;
      const [a, b] = side === 0 ? [2, 1] : side === 1 ? [0, 2] : [0, 1];
      for (let k = 0; k < 3; k++) {
        uv[(t * 3 + k) * 2] = cs[k][a] / M;
        uv[(t * 3 + k) * 2 + 1] = cs[k][b] / M;
      }
    }
    words = `tiling UVs in metres: one tile per ${M} m, each face on the box side it faces most (seams where the side changes)`;
  }
  return {
    uv,
    words: `${words}${s.texels ? `; a ${s.texels} texel material gives ${Math.round(s.texels / M)} texels per m` : ""}; the atlas stays TEXCOORD_0 (the embedded maps use it), the tiling set is the next TEXCOORD`,
  };
}

// The loft of a from_views body: one row per station, every row with the same named points in the
// same order, point j of a row joined to point j of the next. Rows join by name, not by quadrant,
// so a corner never jumps to another place round the section between stations (no folds where a
// bump raises the section's middle past a shoulder). Ends are a flat cap or a point.
import { checkMesh } from "../kernel/mesh/validity.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { earClip } from "./cap.ts";
import type { V2 } from "./geom.ts";
import type { NamedLine, SoftBody } from "./types.ts";

export interface LoftRow {
  z: number;
  /** The middle plane's x. */
  c: number;
  /** Half path from the top (u 0) round the +x side to the bottom (u 0): u from the middle, v = y. */
  pts: V2[];
  names: string[];
  sharp: boolean[];
}

export type LoftEnd =
  "flat" | { kind: "point"; length: number; apex: [number, number] };

const EPS = 1e-7;

/** Builds the closed mesh through the rows (rising z). */
export function loftRows(
  op: string,
  rows: LoftRow[],
  ends: { start: LoftEnd; end: LoftEnd },
  opts: {
    /** Facets of about `size` metres: stations and smooth points only stay where the surface bends. */
    facet?: { size: number; tol?: number };
    /** Per row: a station that stays an edge (an outline corner, a crease or bump end). */
    keep?: boolean[];
  } = {},
): SoftBody {
  const n = rows[0].pts.length;
  const M = 2 * n - 2;
  const P: number[] = [];
  const S: number[] = [];
  const Pp: number[] = [];
  const add = (p: Vec3, s: number, pp: number) => {
    P.push(p[0], p[1], p[2]);
    S.push(s);
    Pp.push(pp);
    return P.length / 3 - 1;
  };
  const z0 = rows[0].z;
  const pt3 = (v: number): Vec3 => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
  // ring j: 0..n-1 the +x half, then n-2..1 mirrored
  const ringPt = (r: LoftRow, j: number): Vec3 => {
    const i = j < n ? j : M - j;
    const [u, v] = r.pts[i];
    const x = j === 0 || j === n - 1 ? r.c : j < n ? r.c + u : r.c - u;
    return [x, v, r.z];
  };
  const rings: number[][] = [];
  rows.forEach((r, ri) => {
    const idx: number[] = [];
    // two rows at the same station (a step): a point that lies on the other row's point is that point
    const prev =
      ri > 0 && Math.abs(rows[ri - 1].z - r.z) < EPS ? rings[ri - 1] : null;
    for (let j = 0; j < M; j++) {
      const p = ringPt(r, j);
      const q = j ? ringPt(r, j - 1) : null;
      if (prev) {
        const hit = prev.find((v) => {
          const o = pt3(v);
          return Math.hypot(p[0] - o[0], p[1] - o[1], p[2] - o[2]) < EPS;
        });
        if (hit !== undefined) {
          idx.push(hit);
          continue;
        }
      }
      if (
        q &&
        Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < EPS &&
        idx.length
      )
        idx.push(idx[idx.length - 1]);
      else idx.push(add(p, r.z - z0, j / M));
    }
    // the last point on the first one
    const a = ringPt(r, M - 1);
    const b = ringPt(r, 0);
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < EPS) {
      const last = idx[M - 1];
      for (let j = M - 1; j >= 0 && idx[j] === last; j--) idx[j] = idx[0];
    }
    rings.push(idx);
  });
  const names = rows[0].names;
  const sharp = (j: number) => {
    const i = j < n ? j : M - j;
    return rows.some((r) => r.sharp[i]);
  };
  const regionNames: string[] = [];
  const regionIdx = new Map<string, number>();
  const regionOf = (role: string) => {
    const name = `${op}:${role}`;
    let i = regionIdx.get(name);
    if (i === undefined) {
      i = regionNames.length;
      regionNames.push(name);
      regionIdx.set(name, i);
    }
    return i;
  };
  // the region of column span j: named by the sharp corner it starts at
  const spanRole: string[] = [];
  {
    let cur = names[0];
    for (let j = 0; j < n - 1; j++) {
      if (sharp(j)) cur = names[j];
      spanRole[j] = `left.${cur}`;
    }
    // the -x span from ring point j to j+1 mirrors the +x span M-j-1
    for (let j = n - 1; j < M; j++)
      spanRole[j] = `right.${spanRole[M - j - 1].slice(5)}`;
  }
  const T: number[] = [];
  const R: number[] = [];
  const tri = (a: number, b: number, c: number, reg: number) => {
    if (a === b || b === c || a === c) return;
    T.push(a, b, c);
    R.push(reg);
  };
  const pt = (v: number): Vec3 => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
  const dist = (a: number, b: number) => {
    const p = pt(a);
    const q = pt(b);
    return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  };
  // which rows and ring columns make faces: all of them, or for facets the ones the size keeps
  let rowSel = rows.map((_, i) => i);
  let colSel = Array.from({ length: M }, (_, j) => j);
  const facet = opts.facet;
  const merged: { tris: number; flat: number }[] = [];
  const inFlat = new Set<number>();
  if (facet) {
    const tol = facet.tol ?? 0.03 * facet.size;
    const at = (r: number, j: number) => pt(rings[r][j]);
    // rows: a station stays when it is an outline corner, a crease or bump end (keep), or when
    // the surface bends there more than tol; the rest go, so faces span stations
    const kept = rows.map((_, i) => i === 0 || i === rows.length - 1);
    (opts.keep ?? []).forEach((k, i) => {
      if (k) kept[i] = true;
    });
    const dev = (a: number, r: number, b: number) => {
      const t = (rows[r].z - rows[a].z) / (rows[b].z - rows[a].z || 1);
      let d = 0;
      for (let j = 0; j < M; j++) {
        const p = at(r, j);
        const A = at(a, j);
        const B = at(b, j);
        d = Math.max(
          d,
          Math.hypot(
            p[0] - (A[0] + t * (B[0] - A[0])),
            p[1] - (A[1] + t * (B[1] - A[1])),
          ),
        );
      }
      return d;
    };
    let sel = rows.map((_, i) => i);
    for (;;) {
      let best = -1;
      let bestD = Infinity;
      for (let k = 1; k + 1 < sel.length; k++) {
        if (kept[sel[k]]) continue;
        const d = dev(sel[k - 1], sel[k], sel[k + 1]);
        // a row closer than half the size to a neighbour goes even where the surface bends
        const gap = Math.min(
          rows[sel[k]].z - rows[sel[k - 1]].z,
          rows[sel[k + 1]].z - rows[sel[k]].z,
        );
        const score = gap < 0.5 * facet.size ? d * 1e-3 : d;
        if (score < bestD) {
          bestD = score;
          best = k;
        }
      }
      if (best < 0 || bestD > tol) break;
      sel = sel.filter((_, k) => k !== best);
    }
    rowSel = sel;
    // columns: sharp corners stay; a smooth point goes when it lies within tol of the chord of
    // its neighbours at every kept row, or nearer than half the size to the last kept point
    const keepCol = Array.from(
      { length: n },
      (_, i) => i === 0 || i === n - 1 || sharp(i),
    );
    let last = 0;
    for (let i = 1; i < n - 1; i++) {
      if (keepCol[i]) {
        last = i;
        continue;
      }
      let near = true;
      let flat = true;
      for (const r of rowSel) {
        const p = at(r, i);
        const a = at(r, last);
        const b = at(r, i + 1);
        if (Math.hypot(p[0] - a[0], p[1] - a[1]) >= 0.5 * facet.size)
          near = false;
        const ab = [b[0] - a[0], b[1] - a[1]];
        const L = Math.hypot(ab[0], ab[1]) || 1;
        const off = Math.abs(
          ((p[0] - a[0]) * ab[1] - (p[1] - a[1]) * ab[0]) / L,
        );
        if (off > tol) flat = false;
      }
      if (!near && !flat) {
        keepCol[i] = true;
        last = i;
      }
    }
    colSel = colSel.filter((j) => keepCol[j < n ? j : M - j]);
  }
  // the strip between ring columns ja and jb over the selected rows: one face per run of rows that
  // stays planar (facets) or one quad per row pair; a run is closed by a zipper that takes the
  // triangle with the larger smallest angle at each step
  const minAngle = (a: number, b: number, c: number) => {
    const v = [pt(a), pt(b), pt(c)];
    let lo = 180;
    for (let i = 0; i < 3; i++) {
      const p = v[i];
      const q = v[(i + 1) % 3];
      const s = v[(i + 2) % 3];
      const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
      const w = [s[0] - p[0], s[1] - p[1], s[2] - p[2]];
      const cs =
        (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) /
        (Math.hypot(u[0], u[1], u[2]) * Math.hypot(w[0], w[1], w[2]) || 1);
      lo = Math.min(
        lo,
        (Math.acos(Math.max(-1, Math.min(1, cs))) * 180) / Math.PI,
      );
    }
    return lo;
  };
  const planar = (vs: number[], tol: number) => {
    const ps = [...new Set(vs)].map(pt);
    if (ps.length < 4) return true;
    const c = [0, 0, 0];
    for (const p of ps) for (let a = 0; a < 3; a++) c[a] += p[a] / ps.length;
    // Newell normal of the run's outline
    const nn = [0, 0, 0];
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      const q = ps[(i + 1) % ps.length];
      nn[0] += (p[1] - q[1]) * (p[2] + q[2]);
      nn[1] += (p[2] - q[2]) * (p[0] + q[0]);
      nn[2] += (p[0] - q[0]) * (p[1] + q[1]);
    }
    const L = Math.hypot(nn[0], nn[1], nn[2]);
    if (L < 1e-12) return false;
    return ps.every(
      (p) =>
        Math.abs(
          ((p[0] - c[0]) * nn[0] +
            (p[1] - c[1]) * nn[1] +
            (p[2] - c[2]) * nn[2]) /
            L,
        ) <= tol,
    );
  };
  const zip = (A: number[], B: number[], reg: number) => {
    // rails A (column ja) and B (column jb), rising z; triangles a_i a_i+1 b_k / a_i b_k+1 b_k
    // the run's normal (outline A up, B down); a triangle against it is folded over, never taken
    const loop = [...A, ...[...B].reverse()].map(pt);
    const nn = [0, 0, 0];
    for (let q = 0; q < loop.length; q++) {
      const p = loop[q];
      const r = loop[(q + 1) % loop.length];
      nn[0] += (p[1] - r[1]) * (p[2] + r[2]);
      nn[1] += (p[2] - r[2]) * (p[0] + r[0]);
      nn[2] += (p[0] - r[0]) * (p[1] + r[1]);
    }
    const against = (a: number, b: number, c: number) => {
      const p = pt(a);
      const q = pt(b);
      const s = pt(c);
      const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
      const w = [s[0] - p[0], s[1] - p[1], s[2] - p[2]];
      const d =
        (u[1] * w[2] - u[2] * w[1]) * nn[0] +
        (u[2] * w[0] - u[0] * w[2]) * nn[1] +
        (u[0] * w[1] - u[1] * w[0]) * nn[2];
      return d > 0; // our triangles run against the loop's order
    };
    const score = (a: number, b: number, c: number) =>
      a === b || b === c || a === c
        ? 90
        : against(a, b, c)
          ? -0.5
          : minAngle(a, b, c);
    let i = 0;
    let k = 0;
    while (i + 1 < A.length || k + 1 < B.length) {
      const ta = i + 1 < A.length ? score(A[i], B[k], A[i + 1]) : -1;
      const tb = k + 1 < B.length ? score(A[i], B[k], B[k + 1]) : -1;
      if ((ta >= tb && i + 1 < A.length) || k + 1 >= B.length) {
        tri(A[i], B[k], A[i + 1], reg);
        i++;
      } else {
        tri(A[i], B[k], B[k + 1], reg);
        k++;
      }
    }
  };
  for (let c = 0; c < colSel.length; c++) {
    const ja = colSel[c];
    const jb = colSel[(c + 1) % colSel.length];
    const reg = regionOf(spanRole[ja]);
    if (!facet) {
      for (let s = 0; s + 1 < rowSel.length; s++) {
        const a = rings[rowSel[s]][ja];
        const b = rings[rowSel[s]][jb];
        const cc = rings[rowSel[s + 1]][jb];
        const d = rings[rowSel[s + 1]][ja];
        if (dist(a, cc) <= dist(b, d)) {
          tri(a, cc, b, reg);
          tri(a, d, cc, reg);
        } else {
          tri(a, d, b, reg);
          tri(b, d, cc, reg);
        }
      }
      continue;
    }
    const tol = facet.tol ?? 0.03 * facet.size;
    let s0 = 0;
    while (s0 + 1 < rowSel.length) {
      let s1 = s0 + 1;
      const run = (to: number) => {
        const A: number[] = [];
        const B: number[] = [];
        for (let s = s0; s <= to; s++) {
          A.push(rings[rowSel[s]][ja]);
          B.push(rings[rowSel[s]][jb]);
        }
        return { A, B };
      };
      while (s1 + 1 < rowSel.length) {
        const { A, B } = run(s1 + 1);
        if (!planar([...A, ...B.reverse()], tol)) break;
        s1++;
      }
      const { A, B } = run(s1);
      const before = T.length;
      zip(A, B, reg);
      merged.push({ tris: (T.length - before) / 3, flat: s1 - s0 > 1 ? 1 : 0 });
      if (s1 - s0 > 1)
        for (let t = before / 3; t < T.length / 3; t++) inFlat.add(t);
      s0 = s1;
    }
  }
  const sideTris = T.length / 3;
  // ends
  const endCap = (which: "start" | "end") => {
    const e = which === "start" ? ends.start : ends.end;
    const full = which === "start" ? rings[0] : rings[rings.length - 1];
    const ring = colSel.map((j) => full[j]);
    const row = which === "start" ? rows[0] : rows[rows.length - 1];
    const reg = regionOf(which === "start" ? "tail" : "nose");
    const uniq: number[] = [];
    for (const v of ring) if (uniq[uniq.length - 1] !== v) uniq.push(v);
    if (uniq.length > 1 && uniq[0] === uniq[uniq.length - 1]) uniq.pop();
    const from = T.length / 3;
    if (e === "flat") {
      const flat: V2[] = uniq.map((v) => [P[v * 3], P[v * 3 + 1]]);
      for (const [a, b, c] of earClip(flat))
        tri(uniq[a], uniq[b], uniq[c], reg);
      return { flat: true, ring: uniq, from, to: T.length / 3 };
    }
    const dz = which === "start" ? -e.length : e.length;
    const apex = add([e.apex[0], e.apex[1], row.z + dz], row.z + dz - z0, 0);
    // the apex fan in the rim's order; its winding is set against the side's below
    for (let j = 0; j < uniq.length; j++)
      tri(uniq[j], uniq[(j + 1) % uniq.length], apex, reg);
    return { flat: false, ring: uniq, from, to: T.length / 3 };
  };
  const capS = endCap("start");
  const capE = endCap("end");
  // outward: the side's normals point away from the middle line
  let out = 0;
  for (let t = 0; t < sideTris; t++) {
    const p = pt(T[t * 3]);
    const q = pt(T[t * 3 + 1]);
    const s = pt(T[t * 3 + 2]);
    const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const w = [s[0] - p[0], s[1] - p[1], s[2] - p[2]];
    const nrm = [
      u[1] * w[2] - u[2] * w[1],
      u[2] * w[0] - u[0] * w[2],
      u[0] * w[1] - u[1] * w[0],
    ];
    const zc = (p[2] + q[2] + s[2]) / 3;
    const row = rows.reduce((a, r) =>
      Math.abs(r.z - zc) < Math.abs(a.z - zc) ? r : a,
    );
    const ys = row.pts.map((x) => x[1]);
    const mid = (Math.min(...ys) + Math.max(...ys)) / 2;
    const cx = (p[0] + q[0] + s[0]) / 3 - row.c;
    const cy = (p[1] + q[1] + s[1]) / 3 - mid;
    out += nrm[0] * cx + nrm[1] * cy;
  }
  const flipAll = (from: number, to: number) => {
    for (let t = from; t < to; t++) {
      const x = T[t * 3 + 1];
      T[t * 3 + 1] = T[t * 3 + 2];
      T[t * 3 + 2] = x;
    }
  };
  if (out < 0) flipAll(0, sideTris);
  // each cap takes the winding that runs its rim against the side's
  const directed = new Set<string>();
  for (let t = 0; t < sideTris; t++)
    for (let k = 0; k < 3; k++)
      directed.add(`${T[t * 3 + k]},${T[t * 3 + ((k + 1) % 3)]}`);
  for (const [from, to] of [
    [capS.from, capS.to],
    [capE.from, capE.to],
  ]) {
    let votes = 0;
    for (let t = from; t < to; t++)
      for (let k = 0; k < 3; k++)
        if (directed.has(`${T[t * 3 + k]},${T[t * 3 + ((k + 1) % 3)]}`))
          votes++;
    if (votes) flipAll(from, to);
  }
  // hard edges and named lines: the sharp corner columns, the flat caps' rims
  const hard: number[] = [];
  const lines: NamedLine[] = [];
  for (let j = 0; j < M; j++) {
    if (!sharp(j)) continue;
    const i = j < n ? j : M - j;
    const pts: Vec3[] = [];
    rowSel.forEach((r, s) => {
      pts.push(pt(rings[r][j]));
      const q = s ? rings[rowSel[s - 1]][j] : -1;
      // hard only where the corner is a corner at both ends (a bump's foot ends with the bump)
      if (
        s &&
        q !== rings[r][j] &&
        rows[r].sharp[i] &&
        rows[rowSel[s - 1]].sharp[i]
      )
        hard.push(q, rings[r][j]);
    });
    const nm = names[i];
    const sfx = j === 0 || j === n - 1 ? "" : j < n ? "_l" : "_r";
    const crease = nm.startsWith("crease.");
    lines.push({
      name: `${op}:${crease ? nm : `chine.${nm}`}${sfx}`,
      kind: crease ? "crease" : "chine",
      points: pts,
    });
  }
  for (const cap of [capS, capE])
    if (cap.flat) {
      const rim: Vec3[] = [];
      for (let j = 0; j < cap.ring.length; j++) {
        hard.push(cap.ring[j], cap.ring[(j + 1) % cap.ring.length]);
        rim.push(pt(cap.ring[j]));
      }
      lines.push({
        name: `${op}:rim.${cap === capS ? "tail" : "nose"}`,
        kind: "rim",
        points: rim,
      });
    }
  // only the vertices the faces use
  const remap = new Int32Array(P.length / 3).fill(-1);
  const P2: number[] = [];
  const S2: number[] = [];
  const Pp2: number[] = [];
  for (const v of T)
    if (remap[v] < 0) {
      remap[v] = P2.length / 3;
      P2.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
      S2.push(S[v]);
      Pp2.push(Pp[v]);
    }
  const mesh: RegionMesh = {
    positions: Float64Array.from(P2),
    triangles: Uint32Array.from(T, (v) => remap[v]),
    region: Uint32Array.from(R),
    regions: regionNames.map((name) => ({ name, op })),
    hardEdges: Uint32Array.from(hard, (v) => remap[v]),
  };
  mesh.check = checkMesh(mesh);
  const report = [
    `${op}: loft through ${rows.length} stations, ${n} named points a side, ${T.length / 3} triangles, ${mesh.check.ok ? "closed and valid" : `NOT valid: ${mesh.check.message ?? ""}`}`,
  ];
  if (facet) {
    // triangles under 5 degrees: those inside a flat face lie in its plane (no edge shows)
    const thin: { t: number; deg: number }[] = [];
    for (let t = 0; t < T.length / 3; t++) {
      const d = minAngle(T[t * 3], T[t * 3 + 1], T[t * 3 + 2]);
      if (d < 5) thin.push({ t, deg: d });
    }
    const flatFaces = merged.filter((m) => m.flat).length;
    const kinds = { flat: 0, end: 0, other: [] as string[] };
    for (const { t, deg } of thin) {
      const role = regionNames[R[t]].slice(op.length + 1);
      if (inFlat.has(t)) kinds.flat++;
      else if (role === "nose" || role === "tail") kinds.end++;
      else {
        const c = [0, 1, 2].map((k) => pt(T[t * 3 + k]));
        const z = (c[0][2] + c[1][2] + c[2][2]) / 3;
        kinds.other.push(`${role} z ${z.toFixed(2)} (${deg.toFixed(1)} deg)`);
      }
    }
    report.push(
      `facets at size ${facet.size} m: ${rowSel.length} of ${rows.length} stations kept as edges (crease and bump ends, and where the surface bends over ${(facet.tol ?? 0.03 * facet.size).toFixed(3)} m), ${colSel.length} of ${M} points round; ${merged.length} faces along the bands, ${flatFaces} of them flat across several stations`,
      thin.length
        ? `${thin.length} triangles under 5 degrees: ${kinds.flat} inside flat faces that span stations (in the face's plane, no edge shows), ${kinds.end} in a point or cap at an end${kinds.other.length ? `, ${kinds.other.length} between two stations where a band narrows to nothing: ${kinds.other.slice(0, 6).join(", ")}${kinds.other.length > 6 ? ", ..." : ""}` : ""}`
        : "no triangle under 5 degrees",
    );
  }
  return {
    mesh,
    lines,
    landmarks: [],
    param: { s: Float64Array.from(S2), p: Float64Array.from(Pp2) },
    report,
  };
}

// Kind `blend`: a soft body as a blended volume of primitives (ellipsoid, sphere, capsule,
// rounded box, a skin or any closed mesh as a field), each added or subtracted with a blend
// radius against everything before it (0 is a hard union or cut), meshed at a stated detail.
// Each triangle takes the region of the primitive nearest to it: `<op>:<primitive name>`.
// Where two primitives meet with blend 0, the join is offered as a named line
// `<op>:join.<a>.<b>` (from the region border, so it follows the mesh within one detail step).
import { KernelError } from "../kernel/exact/errors.ts";
import type { MeshKernel } from "../kernel/mesh/index.ts";
import { primitiveDistance } from "../kernel/mesh/field.ts";
import type { Primitive } from "../kernel/mesh/field.ts";
import { afterOp, cleanData } from "../kernel/mesh/solid.ts";
import { centroid, compactRegions } from "../kernel/mesh/types.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { boxOf, metres, pointOf } from "./geom.ts";
import { buildSkin } from "./skin.ts";
import type { SkinSpec } from "./skin.ts";
import type { NamedLine, SoftBody } from "./types.ts";

type Mode = { name: string; mode?: "add" | "subtract"; blend?: number };
export type BlendPrimitive =
  | (Mode & { kind: "sphere"; center: Vec3; radius: number })
  | (Mode & { kind: "ellipsoid"; center: Vec3; radii: Vec3 })
  | (Mode & { kind: "capsule"; a: Vec3; b: Vec3; radius: number })
  | (Mode & { kind: "box"; center: Vec3; size: Vec3; rounding?: number })
  | (Mode & { kind: "skin"; skin: SkinSpec })
  | (Mode & { kind: "mesh"; mesh: RegionMesh });

export interface BlendSpec {
  primitives: BlendPrimitive[];
  /** Grid step, metres. Default 1/50 of the largest extent. */
  detail?: number;
}

const fail = (
  code: `${string}.${string}`,
  cause: string,
  place: string,
  retry: string,
) => new KernelError(code, cause, place, retry);

function smoothMin(a: number, b: number, k: number): number {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** Closest distance from p to triangle abc (Ericson). */
function triDist(p: Vec3, a: Vec3, b: Vec3, c: Vec3): number {
  const sub = (x: Vec3, y: Vec3): Vec3 => [
    x[0] - y[0],
    x[1] - y[1],
    x[2] - y[2],
  ];
  const dot = (x: Vec3, y: Vec3) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  const ab = sub(b, a);
  const ac = sub(c, a);
  const ap = sub(p, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  const at = (q: Vec3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  if (d1 <= 0 && d2 <= 0) return at(a);
  const bp = sub(p, b);
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return at(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return at([a[0] + ab[0] * v, a[1] + ab[1] * v, a[2] + ab[2] * v]);
  }
  const cp = sub(p, c);
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return at(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return at([a[0] + ac[0] * w, a[1] + ac[1] * w, a[2] + ac[2] * w]);
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return at([
      b[0] + (c[0] - b[0]) * w,
      b[1] + (c[1] - b[1]) * w,
      b[2] + (c[2] - b[2]) * w,
    ]);
  }
  const den = 1 / (va + vb + vc);
  const v = vb * den;
  const w = vc * den;
  return at([
    a[0] + ab[0] * v + ac[0] * w,
    a[1] + ab[1] * v + ac[1] * w,
    a[2] + ab[2] * v + ac[2] * w,
  ]);
}

/**
 * Signed distance of a closed mesh sampled on a grid (negative inside): exact within a band of
 * three steps of the surface, clamped beyond; sign by ray parity along X per grid line.
 * Returns a trilinear lookup.
 */
export function meshField(
  m: RegionMesh,
  lo: Vec3,
  step: number,
  n: [number, number, number],
): (p: Vec3) => number {
  const [nx, ny, nz] = n;
  const band = 3 * step;
  const D = new Float64Array(nx * ny * nz).fill(band);
  const id = (i: number, j: number, k: number) => (k * ny + j) * nx + i;
  const P = m.positions;
  const T = m.triangles;
  const xs: number[][] = Array.from({ length: ny * nz }, () => []);
  for (let t = 0; t < T.length; t += 3) {
    const a = pointOf(P, T[t]);
    const b = pointOf(P, T[t + 1]);
    const c = pointOf(P, T[t + 2]);
    const r0 = [0, 1, 2].map((q) =>
      Math.max(
        0,
        Math.floor((Math.min(a[q], b[q], c[q]) - band - lo[q]) / step),
      ),
    );
    const r1 = [0, 1, 2].map((q) =>
      Math.min(
        n[q] - 1,
        Math.ceil((Math.max(a[q], b[q], c[q]) + band - lo[q]) / step),
      ),
    );
    for (let k = r0[2]; k <= r1[2]; k++)
      for (let j = r0[1]; j <= r1[1]; j++)
        for (let i = r0[0]; i <= r1[0]; i++) {
          const d = triDist(
            [lo[0] + i * step, lo[1] + j * step, lo[2] + k * step],
            a,
            b,
            c,
          );
          const x = id(i, j, k);
          if (d < D[x]) D[x] = d;
        }
    // crossings of the X lines through this triangle's yz box
    const y0 = Math.max(
      0,
      Math.ceil((Math.min(a[1], b[1], c[1]) - lo[1]) / step) - 1,
    );
    const y1 = Math.min(
      ny - 1,
      Math.floor((Math.max(a[1], b[1], c[1]) - lo[1]) / step) + 1,
    );
    const z0 = Math.max(
      0,
      Math.ceil((Math.min(a[2], b[2], c[2]) - lo[2]) / step) - 1,
    );
    const z1 = Math.min(
      nz - 1,
      Math.floor((Math.max(a[2], b[2], c[2]) - lo[2]) / step) + 1,
    );
    for (let k = z0; k <= z1; k++)
      for (let j = y0; j <= y1; j++) {
        // a tiny offset keeps the line off edges and vertices
        const y = lo[1] + j * step + 1.37e-7;
        const z = lo[2] + k * step + 2.11e-7;
        const e = (p: Vec3, q: Vec3) =>
          (q[1] - p[1]) * (z - p[2]) - (q[2] - p[2]) * (y - p[1]);
        const w0 = e(b, c);
        const w1 = e(c, a);
        const w2 = e(a, b);
        if (!(
          (w0 >= 0 && w1 >= 0 && w2 >= 0) ||
          (w0 <= 0 && w1 <= 0 && w2 <= 0)
        ))
          continue;
        const s = w0 + w1 + w2;
        if (Math.abs(s) < 1e-30) continue;
        xs[k * ny + j].push((w0 * a[0] + w1 * b[0] + w2 * c[0]) / s);
      }
  }
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++) {
      const l = xs[k * ny + j].sort((p, q) => p - q);
      let c = 0;
      for (let i = 0; i < nx; i++) {
        const x = lo[0] + i * step;
        while (c < l.length && l[c] < x) c++;
        if (c % 2 === 1) D[id(i, j, k)] = -D[id(i, j, k)];
      }
    }
  return (p) => {
    const f = [0, 1, 2].map((q) =>
      Math.min(n[q] - 1.000001, Math.max(0, (p[q] - lo[q]) / step)),
    );
    const i = Math.floor(f[0]);
    const j = Math.floor(f[1]);
    const k = Math.floor(f[2]);
    const u = f[0] - i;
    const v = f[1] - j;
    const w = f[2] - k;
    const g = (a: number, b: number, c: number) =>
      D[id(Math.min(nx - 1, a), Math.min(ny - 1, b), Math.min(nz - 1, c))];
    const x00 = g(i, j, k) * (1 - u) + g(i + 1, j, k) * u;
    const x10 = g(i, j + 1, k) * (1 - u) + g(i + 1, j + 1, k) * u;
    const x01 = g(i, j, k + 1) * (1 - u) + g(i + 1, j, k + 1) * u;
    const x11 = g(i, j + 1, k + 1) * (1 - u) + g(i + 1, j + 1, k + 1) * u;
    return (x00 * (1 - v) + x10 * v) * (1 - w) + (x01 * (1 - v) + x11 * v) * w;
  };
}

export function buildBlend(
  k: MeshKernel,
  op: string,
  spec: BlendSpec,
): SoftBody {
  // the level-set solid is freed on return (the body is plain data)
  using _scope = k.lib.scope();
  const prims = spec.primitives;
  if (!Array.isArray(prims) || !prims.length)
    throw fail(
      "blend.primitives",
      "a blend needs at least one primitive",
      op,
      'primitives: [{ kind: "ellipsoid", name: "body", center: [0, 0, 0], radii: [0.3, 0.1, 0.2] }]',
    );
  const seen = new Set<string>();
  for (const p of prims) {
    if (seen.has(p.name))
      throw fail(
        "blend.primitives",
        `primitive name ${p.name} is used twice`,
        op,
        "give every primitive its own name",
      );
    seen.add(p.name);
  }
  if (prims[0].mode === "subtract")
    throw fail(
      "blend.primitives",
      "the first primitive is a cut; nothing to cut from",
      `${op}, ${prims[0].name}`,
      'give an "add" primitive first',
    );
  // meshes for skin and mesh primitives, and the box of everything added
  const meshes = prims.map((p) =>
    p.kind === "skin"
      ? buildSkin(`${op}.${p.name}`, p.skin).mesh
      : p.kind === "mesh"
        ? p.mesh
        : null,
  );
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  prims.forEach((p, i) => {
    if (p.mode === "subtract") return;
    let b: { min: Vec3; max: Vec3 };
    const m = meshes[i];
    if (m) b = boxOf(m.positions);
    else if (p.kind === "sphere")
      b = {
        min: p.center.map((c) => c - p.radius) as Vec3,
        max: p.center.map((c) => c + p.radius) as Vec3,
      };
    else if (p.kind === "ellipsoid")
      b = {
        min: p.center.map((c, q) => c - p.radii[q]) as Vec3,
        max: p.center.map((c, q) => c + p.radii[q]) as Vec3,
      };
    else if (p.kind === "capsule")
      b = {
        min: [0, 1, 2].map((q) => Math.min(p.a[q], p.b[q]) - p.radius) as Vec3,
        max: [0, 1, 2].map((q) => Math.max(p.a[q], p.b[q]) + p.radius) as Vec3,
      };
    else if (p.kind === "box")
      b = {
        min: p.center.map((c, q) => c - p.size[q] / 2) as Vec3,
        max: p.center.map((c, q) => c + p.size[q] / 2) as Vec3,
      };
    else return;
    for (let q = 0; q < 3; q++) {
      lo[q] = Math.min(lo[q], b.min[q]);
      hi[q] = Math.max(hi[q], b.max[q]);
    }
  });
  const ext = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const detail = spec.detail ?? ext / 50;
  if (!(detail > 0))
    throw fail(
      "blend.detail",
      "detail must be above 0 m",
      op,
      "give detail in metres, for example 0.01",
    );
  const maxBlend = Math.max(0, ...prims.map((p) => p.blend ?? 0));
  const pad = maxBlend + 3 * detail;
  const min = lo.map((x) => x - pad) as Vec3;
  const max = hi.map((x) => x + pad) as Vec3;
  const n = [0, 1, 2].map((q) => Math.ceil((max[q] - min[q]) / detail) + 2) as [
    number,
    number,
    number,
  ];
  const cells = n[0] * n[1] * n[2];
  if (cells > 8e6)
    throw fail(
      "blend.detail",
      `detail ${metres(detail)} gives ${(cells / 1e6).toFixed(1)} million grid points`,
      op,
      `give detail ${metres(detail * Math.cbrt(cells / 8e6))} or more`,
    );
  const dists: ((p: Vec3) => number)[] = prims.map((p, i) => {
    const m = meshes[i];
    if (m) return meshField(m, min, detail, n);
    const prim = { ...p } as unknown as Primitive;
    return (q: Vec3) => primitiveDistance(q, prim);
  });
  // a stated blend of 0 is meshed with a blend of 0.75 grid step: a mathematically sharp crease
  // folds the mesher's output into itself; the join line still follows the stated 0
  const minBlend = 0.75 * detail;
  const field = (q: Vec3) => {
    let d = dists[0](q);
    for (let i = 1; i < prims.length; i++) {
      const e = dists[i](q);
      const kk = Math.max(minBlend, prims[i].blend ?? 0);
      d =
        prims[i].mode === "subtract"
          ? -smoothMin(-d, e, kk)
          : smoothMin(d, e, kk);
    }
    return d;
  };
  const t0 = performance.now();
  const d = cleanData(
    k.lib.data(k.lib.levelSet((q) => -field(q), min, max, detail)),
  );
  const T = d.triangles.length / 3;
  if (!T)
    throw fail(
      "blend.empty",
      "the blend is empty (every add is cut away)",
      op,
      "check subtract primitives and their sizes",
    );
  const mesh: RegionMesh = {
    positions: d.positions,
    triangles: d.triangles,
    region: new Uint32Array(T),
    regions: prims.map((p) => ({ name: `${op}:${p.name}`, op })),
    hardEdges: new Uint32Array(0),
  };
  for (let t = 0; t < T; t++) {
    const c = centroid(mesh, t);
    let best = 0;
    let bd = Infinity;
    dists.forEach((f, i) => {
      const e = Math.abs(f(c));
      if (e < bd) {
        bd = e;
        best = i;
      }
    });
    mesh.region[t] = best;
  }
  const out = afterOp(compactRegions(mesh));
  // join lines where hard (blend 0) joints meet
  const lines: NamedLine[] = [];
  const hardPair = (a: string, b: string) => {
    const ia = prims.findIndex((p) => p.name === a);
    const ib = prims.findIndex((p) => p.name === b);
    return (prims[Math.max(ia, ib)].blend ?? 0) === 0;
  };
  const first = new Map<string, number>();
  const pairs = new Map<string, [number, number][]>();
  const key = (p: Vec3) => p.map((x) => Math.round(x * 1e9)).join(",");
  for (let t = 0; t < out.triangles.length / 3; t++)
    for (let e = 0; e < 3; e++) {
      const a = out.triangles[t * 3 + e];
      const b = out.triangles[t * 3 + ((e + 1) % 3)];
      const ka = key(pointOf(out.positions, a));
      const kb = key(pointOf(out.positions, b));
      const ek = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const o = first.get(ek);
      if (o === undefined) {
        first.set(ek, t);
        continue;
      }
      const ra = out.regions[out.region[o]].name.slice(op.length + 1);
      const rb = out.regions[out.region[t]].name.slice(op.length + 1);
      if (ra === rb || !hardPair(ra, rb)) continue;
      const nm = `${op}:join.${[ra, rb].sort().join(".")}`;
      (pairs.get(nm) ?? pairs.set(nm, []).get(nm)!).push([a, b]);
    }
  const hard: number[] = [];
  for (const [name, edges] of pairs) {
    for (const [a, b] of edges) hard.push(Math.min(a, b), Math.max(a, b));
    lines.push({
      name,
      kind: "join",
      points: edges.flatMap(([a, b]) => [
        pointOf(out.positions, a),
        pointOf(out.positions, b),
      ]),
    });
  }
  out.hardEdges = Uint32Array.from(hard);
  const ms = performance.now() - t0;
  return {
    mesh: out,
    lines,
    landmarks: [],
    report: [
      `blend ${op}: ${out.check?.ok ? "closed and valid" : `NOT valid: ${out.check?.message}`}, ${T} triangles from ${prims.length} primitives at ${metres(detail)}, ${Math.round(ms)} ms.`,
      `regions: ${out.regions.map((r) => r.name.slice(op.length + 1)).join(", ")}.`,
      lines.length
        ? `join lines (blend 0): ${lines.map((l) => l.name.slice(op.length + 1)).join(", ")}.`
        : "join lines: none (every joint is blended).",
    ],
  };
}

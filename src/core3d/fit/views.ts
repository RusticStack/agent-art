// Fit to every view at once for bodies built from views or plates: named handles (a pod's height,
// an offset, a fin's tilt, a section fraction) move until the bodies' silhouettes lie on their
// traced outlines in all the views given. The caller builds the mesh from the handle values; the
// solver only reads outline numbers (compare/outlines.ts), so any body kind can be fitted.
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { rayCast } from "../kernel/mesh/query.ts";
import type { References } from "../ref/refset.ts";
import {
  outlineNumbers,
  type OutlineGap,
  type OutlineRequest,
} from "../compare/outlines.ts";
import type { P2 } from "../compare/project.ts";

export interface ViewHandle {
  /** What the number means, as the reply names it: `pod.height`, `fin.tilt`. */
  name: string;
  value: number;
  min: number;
  max: number;
  /** "m" (default) or "deg", for the reply. */
  unit?: "m" | "deg";
  /** The body this handle moves (its op id or region prefix): a value that hides it inside the other bodies is refused. */
  body?: string;
  /** true: the body may end up hidden inside the others (stated, so not refused). */
  hidden?: boolean;
}

/** An outline for the fit: by body (that body's silhouette alone); `mirrored`: the body has a mirror copy and the outline traces one side (the copy is not counted). */
export type FitOutline = OutlineRequest & { mirrored?: boolean };

/** Share of a body's vertices inside the other bodies (each other body by its region prefix, ray parity). */
export function hiddenShare(
  mesh: RegionMesh,
  body: string,
  samples = 120,
): number {
  const prefix = (n: string) => n.split(":")[0].replace(/\.m$/, "");
  const groups = new Map<string, number[]>();
  const mine: number[] = [];
  for (let t = 0; t < mesh.region.length; t++) {
    const r = mesh.regions[mesh.region[t]];
    const g = prefix(r?.name ?? "");
    if (g === body || r?.op === body) mine.push(t);
    else (groups.get(g) ?? groups.set(g, []).get(g)!).push(t);
  }
  if (!mine.length || !groups.size) return 0;
  const sub = (tris: number[]): RegionMesh => {
    const T = new Uint32Array(tris.length * 3);
    tris.forEach((t, i) =>
      T.set(mesh.triangles.subarray(t * 3, t * 3 + 3), i * 3),
    );
    return { ...mesh, triangles: T, region: new Uint32Array(tris.length) };
  };
  const others = [...groups.values()].map(sub);
  const verts = [
    ...new Set(
      mine.flatMap((t) => [0, 1, 2].map((k) => mesh.triangles[t * 3 + k])),
    ),
  ];
  const step = Math.max(1, Math.floor(verts.length / samples));
  let n = 0;
  let inside = 0;
  for (let i = 0; i < verts.length; i += step) {
    const v = verts[i];
    const p: Vec3 = [
      mesh.positions[v * 3],
      mesh.positions[v * 3 + 1],
      mesh.positions[v * 3 + 2],
    ];
    const far: Vec3 = [p[0] + 1e4, p[1] + 1.23, p[2] + 4.57];
    n++;
    if (
      others.some(
        (o) =>
          rayCast(o, p, far).filter((h) => h.distance > 1e-7).length % 2 === 1,
      )
    )
      inside++;
  }
  return n ? inside / n : 0;
}

export interface ViewFitResult {
  values: Record<string, number>;
  changes: { name: string; from: number; to: number; unit: string }[];
  before: OutlineGap[];
  after: OutlineGap[];
  evaluations: number;
  lines: string[];
}

/** One number for how far the silhouettes are off: area missed or over plus the gaps both ways. */
function cost(gaps: OutlineGap[]): number {
  let c = 0;
  for (const g of gaps) c += 1 - g.overlap + g.median_m + g.back_median_m;
  return c;
}

/**
 * Coordinate search: each handle in turn by golden section within its bounds, three sweeps or
 * until nothing moves more than 0.2 % of its range.
 */
export function fitToViews(opts: {
  handles: ViewHandle[];
  build: (values: Record<string, number>) => RegionMesh;
  refs: References;
  outlines: FitOutline[];
  tolerance?: number;
  origin_px?: P2 | Record<string, P2>;
  maxEvaluations?: number;
}): ViewFitResult {
  const budget = opts.maxEvaluations ?? 200;
  const vals: Record<string, number> = {};
  for (const h of opts.handles) vals[h.name] = h.value;
  let evaluations = 0;
  // a one-sided outline of a mirrored body: the side it traces, chosen once at the start values
  const sideOf: (OutlineRequest["side"] | undefined)[] = opts.outlines.map(
    () => undefined,
  );
  {
    const m0 = opts.build(vals);
    opts.outlines.forEach((q, i) => {
      if (!q.mirrored) return;
      const num = (side: "+x" | "-x") => {
        try {
          return outlineNumbers(m0, opts.refs, [{ ...q, side }], {
            tolerance: opts.tolerance,
            origin_px: opts.origin_px,
          }).gaps[0].overlap;
        } catch {
          return -1;
        }
      };
      sideOf[i] = num("+x") >= num("-x") ? "+x" : "-x";
    });
  }
  const requests = opts.outlines.map((q, i) => ({
    outline: q.outline,
    ...(q.picture ? { picture: q.picture } : {}),
    ...(q.body !== undefined ? { body: q.body } : {}),
    ...(sideOf[i] ? { side: sideOf[i] } : {}),
  }));
  const refused: Record<string, number> = {};
  const hiddenAt = (m: RegionMesh, v: Record<string, number>) => {
    for (const h of opts.handles)
      if (h.body && !h.hidden && hiddenShare(m, h.body) > 0.9) {
        refused[h.name] = (refused[h.name] ?? 0) + 1;
        return h;
      }
    void v;
    return null;
  };
  const measure = (v: Record<string, number>, check = true) => {
    evaluations++;
    const m = opts.build(v);
    const gaps = outlineNumbers(m, opts.refs, requests, {
      tolerance: opts.tolerance,
      origin_px: opts.origin_px,
    }).gaps;
    return check && hiddenAt(m, v) ? null : gaps;
  };
  const before = measure(vals, false) as OutlineGap[];
  let best = cost(before);
  const g = (Math.sqrt(5) - 1) / 2;
  for (let sweep = 0; sweep < 3; sweep++) {
    let moved = false;
    for (const h of opts.handles) {
      if (evaluations >= budget) break;
      const f = (x: number) => {
        const g = measure({ ...vals, [h.name]: x });
        return g ? cost(g) : Infinity;
      };
      // a coarse scan first (the cost has plateaus at pixel steps), then golden section
      const N = 8;
      let bi = -1;
      let bc = best;
      for (let i = 0; i <= N; i++) {
        const x = h.min + ((h.max - h.min) * i) / N;
        const c = f(x);
        if (c < bc) {
          bc = c;
          bi = i;
        }
      }
      const step = (h.max - h.min) / N;
      const centre = bi < 0 ? vals[h.name] : h.min + step * bi;
      let a = Math.max(h.min, centre - step);
      let b = Math.min(h.max, centre + step);
      let x1 = b - g * (b - a);
      let x2 = a + g * (b - a);
      let f1 = f(x1);
      let f2 = f(x2);
      while (b - a > 0.002 * (h.max - h.min) && evaluations < budget) {
        if (f1 <= f2) {
          b = x2;
          x2 = x1;
          f2 = f1;
          x1 = b - g * (b - a);
          f1 = f(x1);
        } else {
          a = x1;
          x1 = x2;
          f1 = f2;
          x2 = a + g * (b - a);
          f2 = f(x2);
        }
      }
      const x = f1 <= f2 ? x1 : x2;
      const c = Math.min(f1, f2);
      const cands: [number, number][] = [
        [x, c],
        [centre, bc],
      ];
      const [bx, bcost] = cands.reduce((p, q) => (q[1] < p[1] ? q : p));
      if (bcost < best - 1e-9) {
        if (Math.abs(bx - vals[h.name]) > 0.002 * (h.max - h.min)) moved = true;
        vals[h.name] = bx;
        best = bcost;
      }
    }
    if (!moved) break;
  }
  const after = measure(vals, false) as OutlineGap[];
  const r = (v: number) => Math.round(v * 1000) / 1000;
  const changes = opts.handles.map((h) => ({
    name: h.name,
    from: h.value,
    to: r(vals[h.name]),
    unit: h.unit ?? "m",
  }));
  const lines = [
    `fit to ${opts.outlines.length} outlines in ${new Set(after.map((a) => a.view)).size} views: ${evaluations} builds`,
    ...changes.map(
      (c) =>
        `${c.name}: ${r(c.from)} -> ${c.to} ${c.unit}${Math.abs(c.to - c.from) < 1e-9 ? " (unchanged)" : ""}`,
    ),
    ...after.map((a, i) => {
      const b = before[i];
      return `${a.view} ${a.outline}${a.body ? ` vs ${a.body}` : ""}${sideOf[i] ? ` (${sideOf[i]} side only: the mirror copy not counted)` : ""}: median ${b.median_m} -> ${a.median_m} m, overlap ${Math.round(b.overlap * 100)} -> ${Math.round(a.overlap * 100)} %`;
    }),
    ...Object.entries(refused).map(
      ([n, c]) =>
        `${n}: ${c} value(s) refused that hide ${opts.handles.find((h) => h.name === n)?.body} inside the other bodies (state hidden: true on the handle to allow it)`,
    ),
  ];
  return {
    values: Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, r(v)])),
    changes,
    before,
    after,
    evaluations,
    lines,
  };
}

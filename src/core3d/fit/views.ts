// Fit to every view at once for bodies built from views or plates: named handles (a pod's height,
// an offset, a fin's tilt, a section fraction) move until the bodies' silhouettes lie on their
// traced outlines in all the views given. The caller builds the mesh from the handle values; the
// solver only reads outline numbers (compare/outlines.ts), so any body kind can be fitted.
import type { RegionMesh } from "../kernel/mesh/types.ts";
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
  outlines: OutlineRequest[];
  tolerance?: number;
  origin_px?: P2 | Record<string, P2>;
  maxEvaluations?: number;
}): ViewFitResult {
  const budget = opts.maxEvaluations ?? 200;
  const vals: Record<string, number> = {};
  for (const h of opts.handles) vals[h.name] = h.value;
  let evaluations = 0;
  const measure = (v: Record<string, number>) => {
    evaluations++;
    return outlineNumbers(opts.build(v), opts.refs, opts.outlines, {
      tolerance: opts.tolerance,
      origin_px: opts.origin_px,
    }).gaps;
  };
  const before = measure(vals);
  let best = cost(before);
  const g = (Math.sqrt(5) - 1) / 2;
  for (let sweep = 0; sweep < 3; sweep++) {
    let moved = false;
    for (const h of opts.handles) {
      if (evaluations >= budget) break;
      const f = (x: number) => cost(measure({ ...vals, [h.name]: x }));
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
  const after = measure(vals);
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
      return `${a.view} ${a.outline}${a.body ? ` vs ${a.body}` : ""}: median ${b.median_m} -> ${a.median_m} m, overlap ${Math.round(b.overlap * 100)} -> ${Math.round(a.overlap * 100)} %`;
    }),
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

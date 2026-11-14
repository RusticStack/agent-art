// A canopy seated on a body as a bubble: over a stated plan outline (top view, both sides of the
// centre line, mirrored from its +x half) the bubble stands a stated height above the body's top
// and closes to the body's surface at the outline, rounded over a stated distance; below, it sinks
// a little into the body so a join meets it cleanly. Built as a small planform: span stations
// from the body's top, a designed edge whose shoulder lies on the body's surface.
// Metres; Y up, nose +Z, the craft's left +X.
import { KernelError } from "../kernel/exact/errors.ts";
import { makeMesh, type RegionMesh } from "../kernel/mesh/types.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";
import {
  PlanField,
  edgeOf,
  type BorderSeg,
  type StationProfile,
  type V2,
} from "./planform-field.ts";
import {
  area2,
  clipHalf,
  liftPlan,
  planMesh,
  type BorderPoint,
} from "./planform-mesh.ts";
import type { SoftBody } from "./types.ts";

export interface CanopySpec {
  /** The body it sits on (built earlier in the craft). */
  on?: string;
  /**
   * Its plan outline, [x, z] metres, across the centre line (mirrored from the +x half); in a craft
   * also the name of a traced top-view outline.
   */
  outline: V2[] | string;
  /** Height of the bubble above the body's top, metres. */
  height: number;
  /** The bubble rounds over this distance in from the outline (default 0.8 of its half width). */
  round?: number;
  /** Corner sharpness of its section (2 round, larger squarer; default 2). */
  n?: number;
  /** How far it goes down into the body (default 0.03 m). */
  sink?: number;
  /** Largest triangle edge, metres (default a sixtieth of its length). */
  spacing?: number;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

const fail = (cause: string, place: string, retry: string) =>
  new KernelError("canopy.spec", cause, place, retry);

/** The highest crossing of a vertical line at (x, z) with a mesh, or null. */
export function topOf(m: RegionMesh, x: number, z: number): number | null {
  const P = m.positions;
  const T = m.triangles;
  let best: number | null = null;
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t] * 3;
    const b = T[t + 1] * 3;
    const c = T[t + 2] * 3;
    const ax = P[a];
    const az = P[a + 2];
    const bx = P[b];
    const bz = P[b + 2];
    const cx = P[c];
    const cz = P[c + 2];
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(d) < 1e-14) continue;
    const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
    const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
    const w = 1 - u - v;
    if (u < -1e-9 || v < -1e-9 || w < -1e-9) continue;
    const y = u * P[a + 1] + v * P[b + 1] + w * P[c + 1];
    if (best === null || y > best) best = y;
  }
  return best;
}

export function buildCanopy(
  op: string,
  spec: CanopySpec,
  base: (x: number, z: number) => number | null,
): SoftBody & { canopy: { heights: PlanField["heights"] } } {
  if (!Array.isArray(spec.outline) || spec.outline.length < 3)
    throw fail(
      "a canopy needs an outline: three or more [x, z] points across the centre line",
      op,
      '{ "on": "body", "outline": [[-0.3, 3.4], [0.3, 3.4], [0.3, 1.6], [-0.3, 1.6]], "height": 0.25 }',
    );
  if (!(spec.height > 0))
    throw fail(
      "a canopy needs a height above the body's top",
      op,
      '"height": 0.25',
    );
  let half = clipHalf(spec.outline);
  if (half.length < 3 || !half.some((p) => p[0] <= 1e-9))
    throw fail(
      "the canopy's outline must cross the centre line (x 0): it is mirrored from its +x half",
      op,
      "give the outline on both sides of x 0",
    );
  if (area2(half) < 0) half = [...half].reverse();
  const xs = half.map((p) => p[0]);
  const zs = half.map((p) => p[1]);
  const w = Math.max(...xs);
  const z0 = Math.min(...zs);
  const z1 = Math.max(...zs);
  const H = spec.height;
  const sink = spec.sink ?? 0.03;
  const rTop = spec.round ?? 0.8 * w;
  const edge = edgeOf({
    kind: "designed",
    r: Math.max(rTop, 0.3 * w),
    design: {
      shoulder: sink / (H + sink),
      n: spec.n ?? 2,
      n_bottom: 2,
      side: 0,
      r_top: rTop,
      r_bottom: 0.3 * w,
    },
  });
  const border: BorderPoint[] = half.map((p) => ({ p, seg: { edge } }));
  const segs: BorderSeg[] = [];
  border.forEach((b, i) => {
    const n = border[(i + 1) % border.length];
    if (b.p[0] <= 1e-9 && n.p[0] <= 1e-9) return;
    segs.push({ a: b.p, b: n.p, edge });
  });
  // span stations from the body's top: its height there, the bubble above, the sink below
  const NS = 6;
  let missing = 0;
  const stations: StationProfile[] = [];
  for (let k = 0; k <= NS; k++) {
    const x = (w * k) / NS;
    // over the outline's whole length at every station (the outline itself shapes the plan; a
    // station closed off its chord would pull the blend away from the body's top)
    const lo = z0;
    const hi = z1;
    const tab = new Map<number, number>();
    const step = Math.max(0.01, (z1 - z0) / 80);
    for (let z = z0; z <= z1 + 1e-9; z += step) {
      const y = base(x, z);
      if (y === null) missing++;
      else tab.set(Math.round(z / step), y);
    }
    const keys = [...tab.keys()].sort((a, b) => a - b);
    if (!keys.length) continue;
    const at = (z: number) => {
      if (z < lo - 1e-6 || z > hi + 1e-6) return null;
      // nearest sampled body height
      let i = Math.round(z / step);
      if (!tab.has(i))
        i = keys.reduce((b, k2) =>
          Math.abs(k2 - z / step) < Math.abs(b - z / step) ? k2 : b,
        );
      const y = tab.get(i)!;
      return { m: y + (H - sink) / 2, h: (H + sink) / 2 };
    };
    stations.push({
      name: `c${k}`,
      x,
      tangent: "smooth",
      views: 1,
      kind: "outline",
      z0: lo,
      z1: hi,
      at,
    });
  }
  if (!stations.length)
    throw fail(
      "the canopy's outline lies off the body it sits on",
      op,
      "place the outline over the body's top (top view, metres)",
    );
  const field = new PlanField(stations, segs);
  const spacing = spec.spacing ?? Math.max(0.01, (z1 - z0) / 60);
  const pm = planMesh(field, border, [], [], {
    tol: Math.min(0.003, H / 40),
    least: spacing / 4,
    maxEdge: spacing,
    goal: 20,
    maxPoints: 20000,
  });
  if (!pm)
    throw fail(
      "the canopy's plan could not be triangulated",
      op,
      "give a simple outline (no crossing edges)",
    );
  const L = liftPlan(op, field, pm, [], []);
  const mesh = makeMesh({
    positions: L.positions,
    triangles: L.triangles,
    region: L.region,
    regionNames: L.regionNames,
  });
  mesh.check = checkMesh(mesh);
  const mid: V2 = [0, (z0 + z1) / 2];
  const b0 = base(mid[0], mid[1]);
  const t0 = field.heights(mid[0], mid[1]).top;
  const report = [
    `canopy ${op}: a bubble ${H} m high over ${spec.on ?? "the body"}'s top on an outline ${r3(2 * w)} by ${r3(z1 - z0)} m (z ${r3(z0)} to ${r3(z1)}), rounded over ${r3(rTop)} m in from it (corner n ${spec.n ?? 2}), sunk ${sink} m into the body; ${mesh.check.ok ? "closed and valid" : `NOT valid: ${mesh.check.message}`}; ${mesh.triangles.length / 3} triangles`,
    ...(b0 !== null
      ? [
          `canopy ${op}: at its middle (z ${r3(mid[1])}) it stands ${r3(t0 - b0)} m above the body (stated ${H} m)`,
        ]
      : []),
    ...(missing
      ? [
          `warning: canopy ${op}: ${missing} places of its outline have no body below them (taken from the nearest)`,
        ]
      : []),
  ];
  return {
    mesh,
    lines: [],
    landmarks: [],
    report,
    canopy: { heights: (x, z) => field.heights(x, z) },
  };
}

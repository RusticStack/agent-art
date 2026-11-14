// Run-ins between bodies. `runIn`: where a plate or skin meets another body, its end grows toward
// that body over a stated length so that it ends on the other's surface (no gap, no step left
// standing off it): every vertex within `length` of the end facing the other body moves along the
// run direction by the distance to the other's surface, weighted from 0 at the start of the
// run-in to 1 at the end; with `flare` the section also widens toward the end (a root fairing).
// `continueInto`: two skins that meet end to end get the same end section (the first's end ring
// takes the second's start ring, blended over `length`), so the seam is not a step.
// Plates keep their edge rule: only positions move, never the topology.
import { KernelError } from "../kernel/exact/errors.ts";
import { rayCast } from "../kernel/mesh/query.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import type { SoftBody } from "./types.ts";

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function centre(m: RegionMesh): Vec3 {
  const c: Vec3 = [0, 0, 0];
  const n = m.positions.length / 3;
  for (let i = 0; i < n; i++)
    for (let a = 0; a < 3; a++) c[a] += m.positions[i * 3 + a] / n;
  return c;
}

function boxCentre(m: RegionMesh): Vec3 {
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positions.length; i += 3)
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], m.positions[i + a]);
      hi[a] = Math.max(hi[a], m.positions[i + a]);
    }
  return [0, 1, 2].map((a) => (lo[a] + hi[a]) / 2) as Vec3;
}

const AXES: [Vec3, string][] = [
  [[1, 0, 0], "+x"],
  [[-1, 0, 0], "-x"],
  [[0, 1, 0], "+y"],
  [[0, -1, 0], "-y"],
  [[0, 0, 1], "+z"],
  [[0, 0, -1], "-z"],
];

/** The axis direction from a body toward another (largest centre difference), or a stated one. */
function runDir(a: RegionMesh, b: RegionMesh, dir?: Vec3): Vec3 {
  if (dir) {
    const l = Math.hypot(...dir) || 1;
    return dir.map((v) => v / l) as Vec3;
  }
  const ca = boxCentre(a);
  const cb = boxCentre(b);
  const d = [cb[0] - ca[0], cb[1] - ca[1], cb[2] - ca[2]];
  let k = 0;
  for (let i = 1; i < 3; i++) if (Math.abs(d[i]) > Math.abs(d[k])) k = i;
  const v: Vec3 = [0, 0, 0];
  v[k] = Math.sign(d[k]) || 1;
  return v;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

function copyBody(b: SoftBody): SoftBody {
  return {
    ...b,
    mesh: { ...b.mesh, positions: Float64Array.from(b.mesh.positions) },
  };
}

/**
 * Grow `body`'s end toward `into` over `length` metres (see the module comment). `dir`: the run
 * direction (default the axis from this body toward the other). `flare`: widening at the end as a
 * fraction of the section (default 0).
 */
export function runIn(
  op: string,
  body: SoftBody,
  into: SoftBody,
  opts: RunInOptions,
): SoftBody {
  const L = Number(opts.length);
  if (!(L > 0))
    throw new KernelError(
      "run_in.length",
      "run_in needs a length over 0 m: how far back from its end the body grows toward the other",
      op,
      '{ "run_in": { "into": "hull", "length": 0.6 } }',
    );
  const first = runInOnce(op, body, into, { ...opts, length: L });
  if (first.mesh.check?.ok) return first;
  // the stated length fails: the longest length that stays valid (halving, then a finer search)
  let good = 0;
  let goodBody: SoftBody | null = null;
  let bad = L;
  for (let k = 0; k < 10; k++) {
    const t = good ? (good + bad) / 2 : bad / 2;
    if (t < 0.02 * L) break;
    const b = runInOnce(op, body, into, { ...opts, length: t });
    if (b.mesh.check?.ok) {
      good = t;
      goodBody = b;
    } else bad = t;
    if (good && bad - good < 0.05 * L) break;
  }
  const words = goodBody
    ? `the longest length that stays valid is ${r3(good)} m`
    : "no shorter length stays valid either (the end itself crosses the other body)";
  if (opts.clamp && goodBody) {
    goodBody.report = [
      `${goodBody.report[0]} (clamped: the stated ${r3(L)} m was not valid; ${words})`,
      ...goodBody.report.slice(1),
    ];
    return goodBody;
  }
  first.report = [
    `${first.report[0]}; ${words}${goodBody ? ": give that length, or clamp: true" : ""}`,
    ...first.report.slice(1),
  ];
  return first;
}

export interface RunInOptions {
  length: number;
  dir?: Vec3;
  flare?: number;
  name?: string;
  /** true: an end already inside the other body moves back out onto its surface (no buried end). */
  onto?: boolean;
  /** true: when the stated length makes the body not valid, use the longest length that is valid. */
  clamp?: boolean;
}

function runInOnce(
  op: string,
  body: SoftBody,
  into: SoftBody,
  opts: RunInOptions,
): SoftBody {
  const L = opts.length;
  const out = copyBody(body);
  const m = out.mesh;
  const P = m.positions;
  const d = runDir(body.mesh, into.mesh, opts.dir);
  const n = P.length / 3;
  let end = -Infinity;
  for (let i = 0; i < n; i++)
    end = Math.max(
      end,
      P[i * 3] * d[0] + P[i * 3 + 1] * d[1] + P[i * 3 + 2] * d[2],
    );
  const start = end - L;
  // the zone's centre line (for the flare): centroid of the end ring
  const zone: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = P[i * 3] * d[0] + P[i * 3 + 1] * d[1] + P[i * 3 + 2] * d[2];
    if (s >= start) zone.push(i);
  }
  const zc: Vec3 = [0, 0, 0];
  for (const i of zone)
    for (let a = 0; a < 3; a++) zc[a] += P[i * 3 + a] / zone.length;
  const flare = Math.max(0, opts.flare ?? 0);
  const reach = L * 4 + 50;
  let moved = 0;
  let missed = 0;
  let inside = 0;
  let most = 0;
  for (const i of zone) {
    const p: Vec3 = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
    const s = dot(p, d);
    const w = smooth(Math.min(1, Math.max(0, (s - start) / L)));
    // first crossing of the other body's surface ahead (or behind, when the end already lies inside)
    const ahead = rayCast(into.mesh, p, [
      p[0] + d[0] * reach,
      p[1] + d[1] * reach,
      p[2] + d[2] * reach,
    ]);
    let t: number | null = null;
    if (ahead.length) {
      t = ahead[0].distance;
      if (ahead.length % 2 === 1) {
        // an odd number of crossings: the vertex is already inside the other body
        inside++;
        t = 0;
        if (opts.onto) {
          const behind = rayCast(into.mesh, p, [
            p[0] - d[0] * reach,
            p[1] - d[1] * reach,
            p[2] - d[2] * reach,
          ]);
          if (behind.length) t = -behind[0].distance;
        }
      }
    }
    if (t === null) {
      missed++;
      t = 0;
    }
    const k = flare * w;
    for (let a = 0; a < 3; a++) {
      const radial = p[a] - zc[a] - d[a] * (s - dot(zc, d));
      P[i * 3 + a] = p[a] + d[a] * t * w + radial * k;
    }
    if (Math.abs(t * w) > 1e-6) moved++;
    most = Math.max(most, Math.abs(t * w));
  }
  m.check = checkMesh(m);
  const dirName =
    AXES.find(([v]) => dot(v, d) > 0.999)?.[1] ?? `[${d.map(r3).join(", ")}]`;
  out.report = [
    `run_in ${opts.name ?? op}: end grows ${dirName} over ${r3(L)} m to the other body's surface; ${moved} vertices moved, most ${r3(most)} m${inside ? `, ${inside} already inside it${opts.onto ? " (moved back out onto its surface)" : ""}` : ""}${missed ? `, ${missed} miss it (the body's end is wider than the other there)` : ""}${flare ? `, flare ${flare}` : ""}; ${m.check?.ok ? "closed and valid" : `NOT valid: ${m.check?.message ?? ""}`}`,
    ...body.report,
  ];
  // the structure no longer matches the moved mesh: faceting takes the mesh
  delete out.structure;
  delete out.param;
  return out;
}

/** The ring of vertices at a body's end facing `d` (within `eps` of the extreme), as points. */
function endRing(m: RegionMesh, d: Vec3, eps: number): Vec3[] {
  const P = m.positions;
  let e = -Infinity;
  for (let i = 0; i < P.length; i += 3)
    e = Math.max(e, P[i] * d[0] + P[i + 1] * d[1] + P[i + 2] * d[2]);
  const on = (v: number) =>
    P[v * 3] * d[0] + P[v * 3 + 1] * d[1] + P[v * 3 + 2] * d[2] >= e - eps;
  // the outline of the end: end vertices with an edge to a vertex off the end
  const rim = new Set<number>();
  const T = m.triangles;
  for (let t = 0; t < T.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = T[t + k];
      const b = T[t + ((k + 1) % 3)];
      if (on(a) && !on(b)) rim.add(a);
      if (on(b) && !on(a)) rim.add(b);
    }
  return [...rim].map((v) => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]] as Vec3);
}

/**
 * The first skin's end section made equal to the second's start, blended over `length` (the run
 * direction is the axis from the first toward the second).
 */
export function continueInto(
  op: string,
  body: SoftBody,
  next: SoftBody,
  opts: { length: number; name?: string },
): SoftBody {
  const L = Number(opts.length);
  if (!(L > 0))
    throw new KernelError(
      "continue.length",
      "continue needs a length over 0 m to blend the end section into the next body's",
      op,
      '{ "continue": "block", "length": 0.8 }',
    );
  const out = copyBody(body);
  const m = out.mesh;
  const P = m.positions;
  const d = runDir(body.mesh, next.mesh);
  const nd: Vec3 = [-d[0], -d[1], -d[2]];
  const eps = 1e-3;
  const mine = endRing(m, d, eps);
  const theirs = endRing(next.mesh, nd, eps);
  if (theirs.length < 3)
    throw new KernelError(
      "continue.end",
      "the next body has no end section facing this one",
      op,
      "give continue a skin whose end faces this body's end",
    );
  const cm = mine.reduce(
    (a, p) =>
      [
        a[0] + p[0] / mine.length,
        a[1] + p[1] / mine.length,
        a[2] + p[2] / mine.length,
      ] as Vec3,
    [0, 0, 0] as Vec3,
  );
  const ct = theirs.reduce(
    (a, p) =>
      [
        a[0] + p[0] / theirs.length,
        a[1] + p[1] / theirs.length,
        a[2] + p[2] / theirs.length,
      ] as Vec3,
    [0, 0, 0] as Vec3,
  );
  // in-plane axes
  const u: Vec3 = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [d[2] === 0 ? 0 : 0, 1, 0];
  const v: Vec3 = [
    d[1] * u[2] - d[2] * u[1],
    d[2] * u[0] - d[0] * u[2],
    d[0] * u[1] - d[1] * u[0],
  ];
  const ang = (p: Vec3, c: Vec3) =>
    Math.atan2(
      dot([p[0] - c[0], p[1] - c[1], p[2] - c[2]], v),
      dot([p[0] - c[0], p[1] - c[1], p[2] - c[2]], u),
    );
  const ringOf = (pts: Vec3[], c: Vec3) =>
    pts.map((p) => ({ a: ang(p, c), p })).sort((x, y) => x.a - y.a);
  const ring = ringOf(theirs, ct);
  const ringMine = ringOf(mine, cm);
  /** An end outline at angle a (between its points in angle order). */
  const outlineAt = (ring: { a: number; p: Vec3 }[], a: number): Vec3 => {
    let i = ring.findIndex((r) => r.a >= a);
    if (i < 0) i = 0;
    const r1 = ring[i];
    const r0 = ring[(i - 1 + ring.length) % ring.length];
    let span = r1.a - r0.a;
    if (span <= 0) span += 2 * Math.PI;
    let t = a - r0.a;
    if (t < 0) t += 2 * Math.PI;
    const f = Math.min(1, Math.max(0, t / span));
    return [0, 1, 2].map((k) => r0.p[k] + f * (r1.p[k] - r0.p[k])) as Vec3;
  };
  const target = (a: number) => outlineAt(ring, a);
  let end = -Infinity;
  for (let i = 0; i < P.length; i += 3)
    end = Math.max(end, P[i] * d[0] + P[i + 1] * d[1] + P[i + 2] * d[2]);
  const gapAlong = dot(ct, d) - end;
  let most = 0;
  for (let i = 0; i < P.length / 3; i++) {
    const p: Vec3 = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
    const s = dot(p, d);
    if (s < end - L) continue;
    const w = smooth(Math.min(1, Math.max(0, (s - (end - L)) / L)));
    // where this vertex's ray from the end centre meets the next body's outline, at its own station
    const a = ang(p, cm);
    const tp = target(a);
    const rad = [0, 1, 2].map((k) => p[k] - cm[k] - d[k] * (s - dot(cm, d)));
    const om = outlineAt(ringMine, a);
    const rMine = Math.hypot(om[0] - cm[0], om[1] - cm[1], om[2] - cm[2]);
    void rad;
    const rEnd = Math.hypot(tp[0] - ct[0], tp[1] - ct[1], tp[2] - ct[2]);
    const q: Vec3 = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const radial = p[k] - cm[k] - d[k] * (s - dot(cm, d));
      const scale = rMine > 1e-9 ? rEnd / rMine : 1;
      const wantK =
        ct[k] - d[k] * dot(ct, d) + radial * scale + d[k] * (s + gapAlong);
      q[k] = p[k] + w * (wantK - p[k]);
    }
    most = Math.max(most, Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]));
    P.set(q, i * 3);
  }
  m.check = checkMesh(m);
  out.report = [
    `continue ${opts.name ?? op}: end section blended into the next body's over ${r3(L)} m (moved at most ${r3(most)} m, the gap along the run ${r3(gapAlong)} m closed); ${m.check?.ok ? "closed and valid" : `NOT valid: ${m.check?.message ?? ""}`}`,
    ...body.report,
  ];
  delete out.structure;
  delete out.param;
  return out;
}

export { centre as meshCentre };

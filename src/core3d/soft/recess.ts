// Recesses, slots and through openings: a closed line on a body's surface (carried onto it, by the
// closest point or along a stated direction) is cut in. The cut runs along one direction: the
// stated `along`, else the mean of the surface normals along the line (inward). The floor is flat
// (square to that direction, `depth` under the line's lowest point) or follows the surface
// (`depth` under it everywhere); `depth: "through"` cuts through the whole body. The wall leans by
// `wall` degrees from the cut direction (0: straight; more: the floor is smaller than the opening).
// A slot is a long recess stated by its two ends and a width. Regions `<op>:<name>.wall` and
// `<op>:<name>.floor`; the rim where the wall meets the body is a seam line (hard edge).
import { KernelError } from "../kernel/exact/errors.ts";
import type { MeshKernel } from "../kernel/mesh/index.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { earClip } from "./cap.ts";
import { triangulatePolygon } from "./cdt.ts";
import {
  add,
  at3,
  cross,
  dist,
  dot,
  metres,
  mul,
  norm,
  signedVolume,
  sub,
} from "./geom.ts";
import type { V2 } from "./geom.ts";
import { joinBodies } from "./join.ts";
import { selfCrossing } from "./plate.ts";
import { SurfaceIndex, surfaceLine } from "./surface.ts";
import type { SoftBody } from "./types.ts";

export interface RecessSpec {
  /** The recess's name (regions `<op>:<name>.wall`, `<op>:<name>.floor`). */
  name: string;
  /** A closed line near the surface, metres, 3 or more points. Or `slot`. */
  points?: Vec3[];
  /** A slot: a long recess between two points with a width (and rounded ends with `round: true`). */
  slot?: { from: Vec3; to: Vec3; width: number; round?: boolean };
  /** Depth, metres, or "through". */
  depth: number | "through";
  /** Wall lean, degrees from the cut direction (default 0). */
  wall?: number;
  /** "flat" (default) or "follow" (the floor keeps the surface's shape). */
  floor?: "flat" | "follow";
  /** The cut direction, into the body (default: the mean inward normal along the line). */
  along?: Vec3;
  /** Sample spacing along the line, metres (default a sixteenth of the line's size, at least 1 cm). */
  step?: number;
}

export interface RecessesSpec {
  recesses: RecessSpec[];
}

const fail = (cause: string, place: string, retry: string) =>
  new KernelError("soft.recess", cause, place, retry);

/** Corners moved inward (d > 0) or outward (d < 0) by d, square to the edges (miter). Ring counter-clockwise. */
function offsetRing(ring: V2[], d: number[]): V2[] {
  const n = ring.length;
  return ring.map((p, i) => {
    const a = ring[(i - 1 + n) % n];
    const b = ring[(i + 1) % n];
    const e1: V2 = [p[0] - a[0], p[1] - a[1]];
    const e2: V2 = [b[0] - p[0], b[1] - p[1]];
    const l1 = Math.hypot(e1[0], e1[1]) || 1;
    const l2 = Math.hypot(e2[0], e2[1]) || 1;
    const n1: V2 = [-e1[1] / l1, e1[0] / l1];
    const n2: V2 = [-e2[1] / l2, e2[0] / l2];
    const bis: V2 = [n1[0] + n2[0], n1[1] + n2[1]];
    const bl = Math.hypot(bis[0], bis[1]);
    if (bl < 1e-9) return [p[0] + n1[0] * d[i], p[1] + n1[1] * d[i]] as V2;
    const cosHalf = (bis[0] * n1[0] + bis[1] * n1[1]) / bl;
    const reach = d[i] / Math.max(cosHalf, 0.25);
    return [p[0] + (bis[0] / bl) * reach, p[1] + (bis[1] / bl) * reach] as V2;
  });
}

const area2 = (r: V2[]) => {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i];
    const q = r[(i + 1) % r.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
};

/** Triangles of a simple counter-clockwise ring (constrained Delaunay, no points added; ear clipping if that fails). */
function fill(ring: V2[]): [number, number, number][] {
  const res = triangulatePolygon(
    ring,
    ring.map((q) => [q[0], q[1], 0] as Vec3),
    [ring.map((_, i) => i)],
    { goal: 0, splitDeg: 0, canSplit: () => false },
  );
  if (res && res.pts.length === ring.length) return res.tris;
  return earClip(ring);
}

/** The closed line of a slot: a rectangle (or a stadium) round the segment, square to `D`. */
function slotLine(s: NonNullable<RecessSpec["slot"]>, D: Vec3): Vec3[] {
  const ax = norm(sub(s.to, s.from));
  const side = norm(cross(D, ax));
  const r = s.width / 2;
  if (!s.round)
    return [
      add(s.from, mul(side, -r)),
      add(s.to, mul(side, -r)),
      add(s.to, mul(side, r)),
      add(s.from, mul(side, r)),
    ];
  const out: Vec3[] = [];
  const arc = (c: Vec3, from: number) => {
    for (let k = 0; k <= 8; k++) {
      const a = from + (Math.PI * k) / 8;
      out.push(
        add(c, add(mul(side, -r * Math.cos(a)), mul(ax, r * Math.sin(a)))),
      );
    }
  };
  arc(s.to, 0);
  arc(s.from, Math.PI);
  return out;
}

/** The cutting body of one recess, and the reply's facts. */
function buildCutter(
  S: SurfaceIndex,
  op: string,
  r: RecessSpec,
): { mesh: RegionMesh; facts: string } {
  const place = `${op}, recess ${r.name}`;
  let D: Vec3 | null = r.along ? mul(norm(r.along), -1) : null;
  let pts = r.points;
  if (r.slot) {
    const s = r.slot;
    if (!(s.width > 0) || dist(s.from, s.to) < 1e-6)
      throw fail(
        "a slot needs two different ends and a width above 0 m",
        place,
        "slot: { from: [x,y,z], to: [x,y,z], width: 0.1 }",
      );
    const mid = S.project(mul(add(s.from, s.to), 0.5), r.along);
    const Ds = D ?? S.liftAt(mid).dir;
    pts = slotLine(s, Ds);
  }
  if (!pts || pts.length < 3)
    throw fail(
      "a recess needs a closed line of 3 or more points, or a slot",
      place,
      "points: [[x,y,z], [x,y,z], [x,y,z]]",
    );
  let size = 0;
  for (const a of pts) for (const b of pts) size = Math.max(size, dist(a, b));
  const step = r.step ?? Math.max(size / 16, 0.01);
  const rim = surfaceLine(S, pts, { step, closed: true, along: r.along });
  if (!D) {
    let sum: Vec3 = [0, 0, 0];
    for (const p of rim) sum = add(sum, p.normal);
    D = norm(sum);
  }
  const any: Vec3 = Math.abs(D[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const e1 = norm(cross(any, D));
  const e2 = cross(D, e1);
  let ring: V2[] = rim.map((p) => [dot(p.at, e1), dot(p.at, e2)] as V2);
  let hRim = rim.map((p) => dot(p.at, D as Vec3));
  // drop samples closer than a tenth of the step (a crease sample beside a step sample)
  const keep = ring.map((p, i) => {
    const q = ring[(i + 1) % ring.length];
    return (
      Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.1 * step || i === ring.length - 1
    );
  });
  ring = ring.filter((_, i) => keep[i]);
  hRim = hRim.filter((_, i) => keep[i]);
  if (area2(ring) < 0) {
    ring.reverse();
    hRim.reverse();
  }
  if (selfCrossing(ring))
    throw fail(
      "the line crosses itself seen along the cut direction",
      place,
      "give the points in order round the opening, or state along: [x,y,z]",
    );
  {
    // the walls are flat between the line's corners, so samples on a straight run (seen along the
    // cut) are dropped
    for (let i = 0; ring.length > 3 && i < ring.length;) {
      const n0 = ring.length;
      const p = ring[i];
      const a = ring[(i - 1 + n0) % n0];
      const b = ring[(i + 1) % n0];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const off =
        Math.abs(
          (p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0]),
        ) / l;
      if (off > 1e-4 * size) i++;
      else {
        ring.splice(i, 1);
        hRim.splice(i, 1);
      }
    }
  }
  // heights along D: the body's span, the surface inside the line
  const P = S.mesh.positions;
  let bodyLo = Infinity;
  let bodyHi = -Infinity;
  for (let i = 0; i < P.length; i += 3) {
    const h = P[i] * D[0] + P[i + 1] * D[1] + P[i + 2] * D[2];
    bodyLo = Math.min(bodyLo, h);
    bodyHi = Math.max(bodyHi, h);
  }
  const lift = Math.max(0.02, 0.25 * size);
  const top = Math.min(bodyHi, Math.max(...hRim) + lift) + lift;
  const rimLo = Math.min(...hRim);
  const tanA = Math.tan(((r.wall ?? 0) * Math.PI) / 180);
  const through = r.depth === "through";
  if (!through && !((r.depth as number) > 0))
    throw fail(
      'depth must be above 0 m or "through"',
      place,
      'depth: 0.05 or depth: "through"',
    );
  const depth = through ? 0 : (r.depth as number);
  const follow = !through && r.floor === "follow";
  const floorH = through ? bodyLo - lift : rimLo - depth;
  // rings: the top (outset so the wall's line holds), the floor (inset by the lean)
  const topRing = offsetRing(
    ring,
    hRim.map((h) => -(top - h) * tanA),
  );
  const floorRing = offsetRing(
    ring,
    hRim.map((h) => (follow ? depth : h - floorH) * tanA),
  );
  if (area2(floorRing) <= 0 || selfCrossing(floorRing))
    throw fail(
      `a wall lean of ${r.wall} deg closes the floor (the opening is too small for that depth)`,
      place,
      "give a smaller wall angle or a smaller depth",
    );
  const W = (q: V2, h: number): Vec3 =>
    add(add(mul(e1, q[0]), mul(e2, q[1])), mul(D as Vec3, h));
  const pos: number[] = [];
  const tris: number[] = [];
  const reg: string[] = [];
  const hard: number[] = [];
  const V = (p: Vec3) => {
    pos.push(p[0], p[1], p[2]);
    return pos.length / 3 - 1;
  };
  const n = ring.length;
  const topV = topRing.map((q) => V(W(q, top)));
  // the floor: flat, or the surface lowered by the depth
  let floorV: number[];
  const floorTris: [number, number, number][] = [];
  if (follow) {
    const hAt = (q: V2): number => {
      const c = S.cast(W(q, top), D as Vec3);
      return c ? dot(c.at, D as Vec3) : rimLo;
    };
    const fl = floorRing.map((q) => W(q, hAt(q) - depth));
    const res = triangulatePolygon(
      floorRing,
      fl,
      [floorRing.map((_, i) => i)],
      {
        goal: 25,
        canSplit: () => false,
      },
    );
    if (!res)
      throw fail(
        "the floor could not be meshed",
        place,
        "give a simpler line or a flat floor",
      );
    floorV = res.pts.map((q, i) =>
      i < n ? V(fl[i]) : V(W(q, hAt(q) - depth)),
    );
    for (const t of res.tris)
      floorTris.push([floorV[t[0]], floorV[t[1]], floorV[t[2]]]);
  } else {
    floorV = floorRing.map((q) => V(W(q, floorH)));
    for (const [a, b, c] of fill(floorRing))
      floorTris.push([floorV[a], floorV[b], floorV[c]]);
  }
  const base = floorV.slice(0, n);
  // walls (the ring runs counter-clockwise about D: outward faces wind accordingly; fixed below)
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    tris.push(topV[i], base[i], base[j], topV[i], base[j], topV[j]);
    reg.push(`${op}:${r.name}.wall`, `${op}:${r.name}.wall`);
    hard.push(base[i], base[j]);
  }
  // corners of the line that turn sharply are creases down the wall
  for (let i = 0; i < n; i++) {
    const a = ring[(i - 1 + n) % n];
    const p = ring[i];
    const b = ring[(i + 1) % n];
    const u = norm([p[0] - a[0], p[1] - a[1], 0]);
    const v = norm([b[0] - p[0], b[1] - p[1], 0]);
    if (dot(u, v) < Math.cos((20 * Math.PI) / 180)) hard.push(topV[i], base[i]);
  }
  for (const [a, b, c] of floorTris) {
    tris.push(a, c, b);
    reg.push(`${op}:${r.name}.${through ? "cap" : "floor"}`);
  }
  for (const [a, b, c] of fill(topRing)) {
    tris.push(topV[a], topV[b], topV[c]);
    reg.push(`${op}:${r.name}.cap`);
  }
  const names = [...new Set(reg)];
  const idx = new Map(names.map((nm, i) => [nm, i]));
  const mesh: RegionMesh = {
    positions: Float64Array.from(pos),
    triangles: Uint32Array.from(tris),
    region: Uint32Array.from(reg.map((x) => idx.get(x) as number)),
    regions: names.map((name) => ({ name, op })),
    hardEdges: Uint32Array.from(
      hard.flatMap((v, i) =>
        i % 2 ? [] : [Math.min(v, hard[i + 1]), Math.max(v, hard[i + 1])],
      ),
    ),
  };
  if (signedVolume(mesh.positions, mesh.triangles) < 0)
    for (let t = 0; t < mesh.triangles.length; t += 3) {
      const x = mesh.triangles[t + 1];
      mesh.triangles[t + 1] = mesh.triangles[t + 2];
      mesh.triangles[t + 2] = x;
    }
  mesh.check = checkMesh(mesh);
  if (!mesh.check.ok) {
    const f = mesh.check.faults[0];
    throw fail(
      `recess ${r.name} does not make a valid cut: ${mesh.check.message}`,
      f ? `${place} at ${at3(f.at)}` : place,
      "give a simpler line, a larger step, or a flat floor",
    );
  }
  let perim = 0;
  for (let i = 0; i < rim.length; i++)
    perim += dist(rim[i].at, rim[(i + 1) % rim.length].at);
  const creases = rim.filter((p) => p.crease).length;
  const dirWords = r.along
    ? "along the stated direction"
    : `along the mean inward normal (${D.map((x) => (-x).toFixed(2)).join(", ")})`;
  const facts = through
    ? `${r.name}: opening through the body, rim ${metres(perim)}, cut ${dirWords}, wall lean ${r.wall ?? 0} deg, ${creases} crease${creases === 1 ? "" : "s"} crossed by the rim`
    : `${r.name}: recess ${metres(depth)} deep ${follow ? "under the surface (floor follows it)" : `under the rim's lowest point (flat floor; the rim spans ${metres(Math.max(...hRim) - rimLo)} in height)`}, rim ${metres(perim)}, cut ${dirWords}, wall lean ${r.wall ?? 0} deg, ${creases} crease${creases === 1 ? "" : "s"} crossed by the rim`;
  return { mesh, facts };
}

/** Recesses cut into a body (see the file head). */
export function cutRecesses(
  k: MeshKernel,
  body: SoftBody,
  op: string,
  spec: RecessesSpec,
): SoftBody {
  const list = spec.recesses ?? [];
  if (!list.length)
    throw fail(
      "no recesses stated",
      op,
      'recesses: [{ name: "slot", slot: { from, to, width: 0.1 }, depth: 0.05 }]',
    );
  const seen = new Set<string>();
  for (const r of list) {
    if (!r.name || seen.has(r.name))
      throw fail(
        `every recess needs its own name (got "${r.name}")`,
        op,
        'name: "intake"',
      );
    seen.add(r.name);
  }
  const S = new SurfaceIndex(body.mesh);
  const cuts = list.map((r) => buildCutter(S, op, r));
  const baseName = body.mesh.regions[0]?.op ?? "body";
  const j = joinBodies(k, op, [
    { name: baseName, body },
    ...cuts.map((c, i) => ({
      name: `${op}.${list[i].name}`,
      body: { mesh: c.mesh, lines: [], landmarks: [], report: [] } as SoftBody,
      subtract: true,
    })),
  ]);
  const mesh = j.mesh;
  const own = [
    ...new Set(
      mesh.regions.map((r) => r.name).filter((r) => r.startsWith(`${op}:`)),
    ),
  ];
  const missing = list.filter(
    (r) => !own.some((o) => o.startsWith(`${op}:${r.name}.`)),
  );
  return {
    mesh,
    lines: j.lines,
    landmarks: j.landmarks,
    report: [
      `recesses ${op}: ${mesh.check?.ok ? "closed and valid" : `NOT valid (${mesh.check?.message})`}, ${list.length} cut into ${baseName}, ${mesh.triangles.length / 3} triangles.`,
      ...cuts.map((c) => `${c.facts}.`),
      ...(missing.length
        ? [
            `not cut (the line misses the body): ${missing.map((m) => m.name).join(", ")}.`,
          ]
        : []),
      `regions: ${own.map((r) => r.slice(op.length + 1)).join(", ")}.`,
    ],
    structure: { kind: "detail", op, base: body, detail: { recess: spec } },
  };
}

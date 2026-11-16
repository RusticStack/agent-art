// Rigid wearables (plates, guards, a helmet, buckles, pouches, a holster, a pack): hard-surface
// bodies bound wholly to one bone, so they never bend.
//
// A shell piece is laid out as a coarse grid round the body where it sits (large flat facets, the
// faceted look): `wrap` goes round an axis between two body points (a shin, a forearm, the chest),
// `dome` round a centre (a helmet). Each grid point stands off what is under it (the body and the
// pieces below, found by rays from the axis) by `standoff`, then the wall is `thickness` thick.
// The grid is handed to the hard-surface kernel as a closed polyhedron, its outline edges are
// chamfered there, and the result is meshed: a hard-surface asset of its own. A block piece (a
// pouch, a buckle, a holster, a pack) is a hard-surface profile body placed at a mount: a body
// point, an offset and a turn. Every piece reports its clearance; `fitCheck` runs it in the test
// poses like a soft piece (a plate must not cut the arm at the elbow).

import type { Cad } from "../../backends/cad.ts";
import { Part } from "../../kernel/exact/part.ts";
import { buildProfile } from "../../hard/profile.ts";
import type { ProfileSpec } from "../../hard/profile.ts";
import type { V3 } from "../../rig/math.ts";
import { TriTree } from "../../rig/geom.ts";
import type { WearBody, WearDir, WearPoint } from "./body.ts";
import {
  add3,
  cross3,
  dirOf,
  dot3,
  len3,
  pointOf,
  scale3,
  sub3,
  unit3,
} from "./body.ts";
import { makeAnchors, corner } from "./anchor.ts";
import type { Layer, WearPiece } from "./soft.ts";
import { ROLE, finishPiece } from "./soft.ts";

/** A grid shell round an axis or a centre. */
export interface ShellSpec {
  name: string;
  kind: "rigid";
  layer?: Layer;
  shape: "wrap" | "dome";
  /** The bone it is bound to. */
  bone: string;
  /** wrap: the axis from one point to another; the grid runs from `from` to `to`. */
  from?: WearPoint;
  to?: WearPoint;
  /** dome: the centre; the grid runs from straight up down to `down` degrees from up. */
  centre?: WearPoint;
  down?: number;
  /** Where 0 degrees round points (default "front"). */
  front?: WearDir;
  /** Degrees round the axis it covers, 0 at `front`, positive toward the body's left: [-60, 60]. */
  around: [number, number];
  /** Grid cells along and round (default 3 and 5): few cells, large facets. */
  rows?: number;
  cols?: number;
  standoff: number;
  thickness: number;
  /** Chamfer on the outline edges, metres (default a third of the thickness). */
  bevel?: number;
  /** A raised spine down the middle column, metres. */
  ridge?: number;
  /** Cells left open (a helmet's face): rows and columns, from 0. */
  open?: { rows: [number, number]; cols: [number, number] }[];
  /** Grow the radius toward the ends (a flared cuff): metres at the start and at the end. */
  flare?: [number, number];
}

/** A block piece: a hard-surface profile placed at a mount. */
export interface BlockSpec {
  name: string;
  kind: "rigid";
  layer?: Layer;
  shape: "block";
  bone: string;
  /** Outline in the block's own plane (u across, v up), metres; or a rounded box size. */
  size: [number, number];
  depth: number;
  corner?: number;
  /** Edge shaping: chamfer (m) or a pillow (soft-edged pouch). */
  edge?: { chamfer: number } | { pillow: { edge: number; reach: number } };
  /** Where it sits: a body point; `out` the direction its back faces away from (default the body normal there). */
  at: WearPoint;
  out?: WearDir;
  /** Its up direction on the body (default up). */
  up?: WearDir;
  /** Lifted off what is under it, metres (default 0.002). */
  standoff?: number;
}

export type RigidSpec = ShellSpec | BlockSpec;

// ------------------------------------------------------------------ what is under a piece

/**
 * The outermost surface (body or pieces under) along a ray from `o` (inside the body) in `d`:
 * the first surface met, then the last one within `layers` metres past it (the cloth on it), so
 * a ray never reaches another limb.
 */
function outermost(
  tree: TriTree,
  o: V3,
  d: V3,
  R = 0.45,
  layers = 0.06,
): number {
  if (!tree.anyHit(o, d, R)) return 0;
  let lo0 = 0,
    hi0 = R;
  for (let i = 0; i < 22; i++) {
    const mid = (lo0 + hi0) / 2;
    if (tree.anyHit(o, d, mid)) hi0 = mid;
    else lo0 = mid;
  }
  return lastWithin(tree, o, d, Math.min(R, hi0 + layers));
}

function lastWithin(tree: TriTree, o: V3, d: V3, R: number): number {
  const far = add3(o, scale3(d, R));
  const back = scale3(d, -1);
  if (!tree.anyHit(far, back, R)) return 0;
  let lo = 0,
    hi = R;
  for (let i = 0; i < 22; i++) {
    const mid = (lo + hi) / 2;
    if (tree.anyHit(far, back, mid)) hi = mid;
    else lo = mid;
  }
  return R - hi;
}

function underTree(body: WearBody, under: WearPiece[]): TriTree {
  let nv = body.positions.length,
    nt = body.triangles.length;
  for (const u of under)
    ((nv += u.positions.length), (nt += u.triangles.length));
  const P = new Float64Array(nv),
    T = new Uint32Array(nt);
  P.set(body.positions, 0);
  T.set(body.triangles, 0);
  let o = body.positions.length,
    ot = body.triangles.length;
  for (const u of under) {
    P.set(u.positions, o);
    for (let i = 0; i < u.triangles.length; i++)
      T[ot + i] = u.triangles[i] + o / 3;
    o += u.positions.length;
    ot += u.triangles.length;
  }
  return new TriTree({ positions: P, triangles: T });
}

// ------------------------------------------------------------------ grid shells

interface Grid {
  /** Inner and outer point per grid node. */
  inner: V3[];
  outer: V3[];
  /** Node id by (row, col); -1 for none. */
  id: (r: number, c: number) => number;
  rows: number;
  cols: number;
  keep: (r: number, c: number) => boolean;
  pole: boolean;
}

function frameOf(axis: V3, front: V3): [V3, V3] {
  const f = unit3(sub3(front, scale3(axis, dot3(front, axis))));
  const s = cross3(axis, f); // positive angles toward the body's left when axis points down a limb
  return [f, s];
}

function gridShell(body: WearBody, spec: ShellSpec, tree: TriTree): Grid {
  const rows = spec.rows ?? 3,
    cols = spec.cols ?? 5;
  const [a0, a1] = spec.around;
  const front = dirOf(body, spec.front ?? "front");
  const isOpen = (r: number, c: number) =>
    (spec.open ?? []).some(
      (o) =>
        r >= o.rows[0] && r <= o.rows[1] && c >= o.cols[0] && c <= o.cols[1],
    );
  const pts: { o: V3; d: V3 }[] = [];
  const nodeOf = new Map<string, number>();
  let pole = false;
  const nodes: { r: number; c: number }[] = [];
  if (spec.shape === "wrap") {
    if (!spec.from || !spec.to)
      throw new Error(
        `wear ${spec.name}: a wrap needs from and to (two body points along the limb)`,
      );
    const A = pointOf(body, spec.from),
      B = pointOf(body, spec.to);
    const axis = unit3(sub3(B, A));
    const [f, s] = frameOf(axis, front);
    // the sign: positive angles toward the body's left (+X)
    const sgn =
      dot3(s, [1, 0, 0]) >= 0 || Math.abs(dot3(s, [1, 0, 0])) < 0.2 ? 1 : -1;
    for (let r = 0; r <= rows; r++)
      for (let c = 0; c <= cols; c++) {
        const t = r / rows;
        const ang = ((a0 + ((a1 - a0) * c) / cols) * Math.PI) / 180;
        const o = add3(A, scale3(sub3(B, A), t));
        const d = unit3(
          add3(scale3(f, Math.cos(ang)), scale3(s, sgn * Math.sin(ang))),
        );
        nodeOf.set(`${r},${c}`, pts.length);
        pts.push({ o, d });
        nodes.push({ r, c });
      }
  } else {
    if (!spec.centre)
      throw new Error(
        `wear ${spec.name}: a dome needs a centre (a body point)`,
      );
    const C = pointOf(body, spec.centre);
    const up: V3 = [0, 1, 0];
    const [f, s] = frameOf(up, front);
    const down = ((spec.down ?? 100) * Math.PI) / 180;
    pole = true;
    nodeOf.set("0,0", 0);
    pts.push({ o: C, d: up });
    nodes.push({ r: 0, c: 0 });
    for (let r = 1; r <= rows; r++)
      for (let c = 0; c < cols; c++) {
        const pol = (down * r) / rows;
        const az = ((a0 + ((a1 - a0) * c) / cols) * Math.PI) / 180;
        const h = add3(scale3(f, Math.cos(az)), scale3(s, -Math.sin(az)));
        const d = unit3(
          add3(scale3(up, Math.cos(pol)), scale3(h, Math.sin(pol))),
        );
        nodeOf.set(`${r},${c}`, pts.length);
        pts.push({ o: C, d });
        nodes.push({ r, c });
      }
  }
  const fullRound =
    spec.shape === "dome" &&
    Math.abs(spec.around[1] - spec.around[0] - 360) < 1e-6;
  const id = (r: number, c: number) => {
    if (pole && r === 0) return 0;
    const cc = fullRound ? ((c % cols) + cols) % cols : c;
    return nodeOf.get(`${r},${cc}`) ?? -1;
  };
  // radius per node: the outermost surface under it, the most of its own ray and four rays
  // spread half a cell (so the flat facets between nodes clear what bulges between them)
  const inner: V3[] = [],
    outer: V3[] = [];
  const flare = spec.flare ?? [0, 0];
  for (let i = 0; i < pts.length; i++) {
    const { o, d } = pts[i];
    const side = unit3(cross3(d, Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
    const side2 = cross3(d, side);
    let r = 0;
    for (const [x, y] of [
      [0, 0],
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const dd = unit3(
        add3(d, add3(scale3(side, 0.18 * x), scale3(side2, 0.18 * y))),
      );
      r = Math.max(r, outermost(tree, o, dd) * dot3(dd, d));
    }
    const t = nodes[i].r / (spec.shape === "wrap" ? rows : Math.max(1, rows));
    const fl = flare[0] + (flare[1] - flare[0]) * t;
    const ri = r + spec.standoff + fl;
    inner.push(add3(o, scale3(d, ri)));
    outer.push(add3(o, scale3(d, ri + spec.thickness)));
  }
  if (spec.ridge) {
    const mid = Math.round(cols / 2);
    for (let r = 0; r <= rows; r++) {
      const k = id(r, mid);
      if (k < 0) continue;
      const d = unit3(sub3(outer[k], inner[k]));
      outer[k] = add3(outer[k], scale3(d, spec.ridge));
    }
  }
  const keep = (r: number, c: number) => !isOpen(r, c);
  return { inner, outer, id, rows, cols, keep, pole };
}

/** Triangles of the grid's kept cells (outer side), each with its role. */
function gridFaces(
  g: Grid,
  spec: ShellSpec,
): { points: V3[]; tris: number[][]; role: number[] } {
  const n = g.inner.length;
  const points = [...g.outer, ...g.inner];
  const tris: number[][] = [];
  const role: number[] = [];
  const cellCols =
    spec.shape === "dome" &&
    Math.abs(spec.around[1] - spec.around[0] - 360) < 1e-6
      ? g.cols
      : spec.shape === "dome"
        ? g.cols - 1
        : g.cols;
  const outerTris: number[][] = [];
  for (let r = 0; r < g.rows; r++)
    for (let c = 0; c < cellCols; c++) {
      if (!g.keep(r, c)) continue;
      const a = g.id(r, c),
        b = g.id(r, c + 1),
        cc = g.id(r + 1, c + 1),
        d = g.id(r + 1, c);
      if (spec.shape === "dome" && r === 0) {
        outerTris.push([a, cc, d]);
        continue;
      }
      // the diagonal alternates (a faceted, not combed, look)
      if ((r + c) % 2) outerTris.push([a, b, cc], [a, cc, d]);
      else outerTris.push([a, b, d], [b, cc, d]);
    }
  // turn the outer side outward: its normal must point away from the inner side
  const flip = (() => {
    const t = outerTris[0];
    const nrm = cross3(
      sub3(points[t[1]], points[t[0]]),
      sub3(points[t[2]], points[t[0]]),
    );
    const out = sub3(g.outer[t[0]], g.inner[t[0]]);
    return dot3(nrm, out) < 0;
  })();
  for (const t of outerTris) {
    const tt = flip ? [t[0], t[2], t[1]] : t;
    tris.push(tt);
    role.push(ROLE.outer);
    tris.push([tt[0] + n, tt[2] + n, tt[1] + n]);
    role.push(ROLE.inner);
  }
  // rims along the outline
  const count = new Map<string, number>();
  for (const t of tris.filter((_, i) => role[i] === ROLE.outer))
    for (let k = 0; k < 3; k++) {
      const a = t[k],
        b = t[(k + 1) % 3];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      count.set(key, (count.get(key) ?? 0) + 1);
    }
  for (const t of tris.filter((_, i) => role[i] === ROLE.outer))
    for (let k = 0; k < 3; k++) {
      const a = t[k],
        b = t[(k + 1) % 3];
      if (count.get(a < b ? `${a},${b}` : `${b},${a}`) !== 1) continue;
      tris.push([b, a, a + n], [b, a + n, b + n]);
      role.push(ROLE.rim, ROLE.rim);
    }
  // drop nodes no face uses
  const used = new Int32Array(points.length).fill(-1);
  const P: V3[] = [];
  for (const t of tris)
    for (const v of t)
      if (used[v] < 0) {
        used[v] = P.length;
        P.push(points[v]);
      }
  return { points: P, tris: tris.map((t) => t.map((v) => used[v])), role };
}

const ROLE_NAME = ["outer", "inner", "rim", "band"];

/** A closed set of triangles through the hard-surface kernel: chamfered outline, meshed. */
function throughKernel(
  cad: Cad,
  id: string,
  points: V3[],
  tris: number[][],
  role: number[],
  bevel: number,
): {
  positions: Float64Array;
  triangles: Uint32Array;
  role: Uint8Array;
  note: string;
} {
  const cent = tris.map((t) =>
    scale3(add3(add3(points[t[0]], points[t[1]]), points[t[2]]), 1 / 3),
  );
  const nrm = tris.map((t) =>
    unit3(
      cross3(
        sub3(points[t[1]], points[t[0]]),
        sub3(points[t[2]], points[t[0]]),
      ),
    ),
  );
  const roleAt = (c: V3, n: V3) => {
    let best = 0,
      bd = Infinity;
    for (let i = 0; i < cent.length; i++) {
      if (dot3(nrm[i], n) < 0.5) continue;
      const d = len3(sub3(cent[i], c));
      if (d < bd) ((bd = d), (best = i));
    }
    return role[best];
  };
  let k = 0;
  const part = Part.polyhedron(cad, {
    id,
    points,
    faces: tris,
    merge: true,
    name: (info) =>
      `${ROLE_NAME[roleAt(info.centre as V3, info.normal as V3)]}.${k++}`,
  });
  let note = "";
  if (bevel > 0) {
    try {
      part.chamfer({
        id: `${id}_bevel`,
        edges: { between: [`${id}:outer.*`, `${id}:rim.*`] },
        distance: bevel,
      });
      note = `outline chamfered ${Math.round(bevel * 1000)} mm`;
    } catch (e) {
      note = `outline chamfer refused by the kernel (${(e as Error).message.split("\n")[0]}); kept sharp`;
    }
  }
  const m = part.mesh(0.0005, 0.5);
  const faceRole = part.faces({}).items;
  void faceRole;
  // roles of the meshed triangles: by the nearest input face of the same facing; chamfer faces
  // count as rim (they belong to the outline)
  const R = new Uint8Array(m.triangles.length / 3);
  for (let t = 0; t < R.length; t++) {
    const a = corner(m.positions, m.triangles[3 * t]),
      b = corner(m.positions, m.triangles[3 * t + 1]),
      c = corner(m.positions, m.triangles[3 * t + 2]);
    const n = unit3(cross3(sub3(b, a), sub3(c, a)));
    const ce = scale3(add3(add3(a, b), c), 1 / 3);
    let best = -1,
      bd = Infinity;
    for (let i = 0; i < cent.length; i++) {
      if (dot3(nrm[i], n) < 0.95) continue;
      const d = len3(sub3(cent[i], ce));
      if (d < bd) ((bd = d), (best = i));
    }
    R[t] = best < 0 ? ROLE.rim : role[best];
  }
  part.dispose();
  return { positions: m.positions, triangles: m.triangles, role: R, note };
}

function rigidAnchors(body: WearBody, P: Float64Array) {
  const nv = P.length / 3;
  const a = makeAnchors(nv);
  for (let v = 0; v < nv; v++) {
    const c = body.tree.closest(corner(P, v), 2);
    a.tri[v] = Math.max(0, c.tri);
    a.bary.set(c.bary, 3 * v);
  }
  return a;
}

/** Builds a rigid piece with the hard-surface kernel. `under`: pieces already on the body. */
export function buildRigid(
  cad: Cad,
  body: WearBody,
  spec: RigidSpec,
  under: WearPiece[] = [],
): WearPiece {
  const t0 = performance.now();
  if (!body.skeleton.byName.has(spec.bone))
    throw new Error(
      `wear ${spec.name}: no bone "${spec.bone}"; e.g. forearm.L, lower_leg.L, head, upper_chest, hips`,
    );
  const tree = underTree(body, under);
  let res: {
    positions: Float64Array;
    triangles: Uint32Array;
    role: Uint8Array;
    note: string;
  };
  if (spec.shape === "block") {
    res = block(cad, body, spec, tree);
  } else {
    if (!(spec.thickness > 0))
      throw new Error(
        `wear ${spec.name}: thickness must be above 0 m, e.g. 0.006`,
      );
    const g = gridShell(body, spec, tree);
    const f = gridFaces(g, spec);
    res = throughKernel(
      cad,
      spec.name,
      f.points,
      f.tris,
      f.role,
      spec.bevel ?? spec.thickness / 3,
    );
  }
  const piece = finishPiece(body, {
    name: spec.name,
    kind: "rigid",
    layer: spec.layer ?? "gear",
    positions: res.positions,
    triangles: res.triangles,
    role: res.role,
    panel: new Uint16Array(res.role.length),
    panels: ["main"],
    anchors: rigidAnchors(body, res.positions),
    bone: spec.bone,
    t0,
  });
  piece.reply = `${piece.reply}\nhard-surface ${spec.shape} on ${spec.bone}${res.note ? `; ${res.note}` : ""}`;
  return piece;
}

/** A block: a profile body (rounded box, chamfered or pillowed) placed at its mount. */
function block(
  cad: Cad,
  body: WearBody,
  spec: BlockSpec,
  tree: TriTree,
): {
  positions: Float64Array;
  triangles: Uint32Array;
  role: Uint8Array;
  note: string;
} {
  const [w, h] = spec.size;
  const r = Math.min(spec.corner ?? 0.006, w / 3, h / 3);
  const outline = {
    start: [-w / 2 + r, -h / 2],
    segments: [
      { to: [w / 2 - r, -h / 2] },
      { to: [w / 2, -h / 2 + r] },
      { to: [w / 2, h / 2 - r] },
      { to: [w / 2 - r, h / 2] },
      { to: [-w / 2 + r, h / 2] },
      { to: [-w / 2, h / 2 - r] },
      { to: [-w / 2, -h / 2 + r] },
    ],
    close: true,
  };
  const across =
    spec.edge && "pillow" in spec.edge
      ? { pillow: spec.edge.pillow }
      : {
          chamfer:
            spec.edge && "chamfer" in spec.edge
              ? spec.edge.chamfer
              : Math.min(0.003, spec.depth / 4),
        };
  const part = buildProfile(cad, spec.name, {
    outline,
    plane: "front",
    width: spec.depth,
    across,
  } as unknown as ProfileSpec);
  const m = part.mesh(0.0005, 0.5);
  part.dispose();
  // place: the block's +Z (its face) away from the body along `out`, its +Y along `up`
  const at = pointOf(body, spec.at);
  let out: V3;
  if (spec.out) out = dirOf(body, spec.out);
  else {
    const c = body.tree.closest(at, 0.3);
    out =
      c.tri >= 0
        ? (Array.from(body.faceNormals.slice(3 * c.tri, 3 * c.tri + 3)) as V3)
        : [0, 0, 1];
  }
  const up0 = dirOf(body, spec.up ?? "up");
  const up = unit3(sub3(up0, scale3(out, dot3(up0, out))));
  const side = cross3(up, out);
  // how far the block must stand out: its back clears what is under it at its corners
  let push = 0;
  const half = spec.depth / 2;
  for (const [x, y] of [
    [0, 0],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    const o = add3(
      at,
      add3(scale3(side, (x * w) / 2), scale3(up, (y * h) / 2)),
    );
    const base = add3(o, scale3(out, -0.06));
    const rr = outermost(tree, base, out, 0.3);
    push = Math.max(push, rr - 0.06);
  }
  const lift = push + (spec.standoff ?? 0.002) + half;
  const centre = add3(at, scale3(out, lift));
  const P = new Float64Array(m.positions.length);
  // the profile's "front" plane: x across, y up, the width along z (centred)
  let zmin = Infinity,
    zmax = -Infinity;
  for (let i = 2; i < m.positions.length; i += 3)
    ((zmin = Math.min(zmin, m.positions[i])),
      (zmax = Math.max(zmax, m.positions[i])));
  const zc = (zmin + zmax) / 2;
  for (let v = 0; v < m.positions.length / 3; v++) {
    const x = m.positions[3 * v],
      y = m.positions[3 * v + 1],
      z = m.positions[3 * v + 2] - zc;
    const q = add3(
      centre,
      add3(add3(scale3(side, x), scale3(up, y)), scale3(out, z)),
    );
    P[3 * v] = q[0];
    P[3 * v + 1] = q[1];
    P[3 * v + 2] = q[2];
  }
  // roles: faces turned toward the body are the inner side, the rest outer
  const role = new Uint8Array(m.triangles.length / 3);
  for (let t = 0; t < role.length; t++) {
    const a = corner(P, m.triangles[3 * t]),
      b = corner(P, m.triangles[3 * t + 1]),
      c = corner(P, m.triangles[3 * t + 2]);
    const n = unit3(cross3(sub3(b, a), sub3(c, a)));
    role[t] =
      dot3(n, out) < -0.7
        ? ROLE.inner
        : dot3(n, out) > 0.7
          ? ROLE.outer
          : ROLE.rim;
  }
  return {
    positions: P,
    triangles: m.triangles,
    role,
    note: `${Math.round(w * 1000)} x ${Math.round(h * 1000)} x ${Math.round(spec.depth * 1000)} mm profile, ${"pillow" in across ? "pillowed" : "chamfered"}, standing ${Math.round((push + (spec.standoff ?? 0.002)) * 1000)} mm out at its mount`,
  };
}

// ------------------------------------------------------------------ stated rigid pieces

/** Rigid pieces, left side where sided (mirror with `mirrored`). */
export const RIGID: Record<string, RigidSpec> = {
  shin_guard: {
    name: "shin_guard",
    kind: "rigid",
    shape: "wrap",
    bone: "lower_leg.L",
    from: { bone: "lower_leg.L", t: 0.14 },
    to: { bone: "lower_leg.L", t: 0.84 },
    around: [-75, 75],
    rows: 3,
    cols: 4,
    standoff: 0.012,
    thickness: 0.006,
    ridge: 0.006,
    flare: [0, 0.006],
  },
  knee_guard: {
    name: "knee_guard",
    kind: "rigid",
    shape: "wrap",
    bone: "lower_leg.L",
    from: { bone: "lower_leg.L", t: -0.13 },
    to: { bone: "lower_leg.L", t: 0.1 },
    around: [-60, 60],
    rows: 2,
    cols: 4,
    standoff: 0.014,
    thickness: 0.008,
    ridge: 0.008,
  },
  forearm_guard: {
    name: "forearm_guard",
    kind: "rigid",
    shape: "wrap",
    bone: "forearm.L",
    from: { bone: "forearm.L", t: 0.3 },
    to: { bone: "forearm.L", t: 0.9 },
    front: "left",
    around: [-70, 70],
    rows: 2,
    cols: 4,
    standoff: 0.01,
    thickness: 0.005,
    ridge: 0.004,
  },
  shoulder_plate: {
    name: "shoulder_plate",
    kind: "rigid",
    shape: "wrap",
    bone: "upper_arm.L",
    from: { bone: "upper_arm.L", t: 0.06 },
    to: { bone: "upper_arm.L", t: 0.45 },
    front: "up",
    around: [-80, 80],
    rows: 2,
    cols: 4,
    standoff: 0.016,
    thickness: 0.007,
    flare: [0, 0.01],
  },
  chest_plate: {
    name: "chest_plate",
    kind: "rigid",
    shape: "wrap",
    bone: "upper_chest",
    from: { bone: "upper_chest", t: 0.3 },
    to: { bone: "spine", t: 0.6 },
    around: [-48, 48],
    rows: 3,
    cols: 4,
    standoff: 0.02,
    thickness: 0.01,
    ridge: 0.006,
  },
  helmet: {
    name: "helmet",
    kind: "rigid",
    shape: "dome",
    bone: "head",
    centre: {
      between: [{ landmark: "left_ear_top" }, { landmark: "right_ear_top" }],
      offset: [0, -0.01, -0.01],
    },
    down: 105,
    around: [-54, 306],
    rows: 4,
    cols: 10,
    standoff: 0.014,
    thickness: 0.007,
    // the face stays open below the brow: the two lowest rows of the front columns
    open: [{ rows: [2, 3], cols: [0, 2] }],
  },
  pouch: {
    name: "pouch",
    kind: "rigid",
    shape: "block",
    bone: "hips",
    size: [0.09, 0.11],
    depth: 0.045,
    corner: 0.01,
    edge: { pillow: { edge: 0.008, reach: 0.012 } },
    at: { landmark: "left_hip", offset: [0, 0.05, -0.03] },
    out: "left",
  },
  buckle: {
    name: "buckle",
    kind: "rigid",
    shape: "block",
    bone: "hips",
    size: [0.055, 0.045],
    depth: 0.01,
    corner: 0.006,
    edge: { chamfer: 0.002 },
    at: { landmark: "navel", offset: [0, -0.07, 0] },
    out: "front",
    standoff: 0.006,
  },
};

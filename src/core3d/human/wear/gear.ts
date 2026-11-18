// Gear with form: plates fitted to the body (a soft shell built over the region it covers, then
// bound to one bone), straps and belts that wrap a limb or the torso along a stated plane with a
// buckle, and cases (pouches, holsters, packs, ear cups, soles) as rounded bodies with a flap,
// placed on the body or on the layers under them and bound to one bone. Our own meshes: no kernel
// call, so no edge is refused.
import type { V3 } from "../../rig/math.ts";
import { INFLUENCES } from "../../rig/weights.ts";
import type { WearBody, WearDir, WearPoint } from "./body.ts";
import {
  add3,
  cross3,
  dirOf,
  dot3,
  leafSet,
  len3,
  pointOf,
  scale3,
  sub3,
  unit3,
} from "./body.ts";
import { anchorNormal, corner, makeAnchors } from "./anchor.ts";
import type { Layer, SoftSpec, WearPiece } from "./soft.ts";
import {
  ROLE,
  bodyDistance,
  buildSoft,
  finishPiece,
  occupancy,
} from "./soft.ts";
import type { Added } from "./detail.ts";
import { sweep } from "./detail.ts";

/** A plate: a shell over the body region it covers (any soft statement), bound to one bone. */
export interface PlateSpec extends Omit<SoftSpec, "kind"> {
  kind: "plate";
  bone: string;
  /**
   * "bone" (default): rigid on `bone`; "skin": a stiff soft piece (a chest rig of canvas) that
   * moves with the skin and is fixed over the layers under it like cloth.
   */
  hold?: "bone" | "skin";
}

/** A strap: wraps the body where a plane crosses it (a loop, or an arc over open regions). */
export interface StrapSpec {
  name: string;
  kind: "strap";
  layer?: Layer;
  /** The plane: through `at` facing `out`, or through three points. */
  at?: WearPoint;
  out?: WearDir;
  through?: [WearPoint, WearPoint, WearPoint];
  /** Body regions it wraps (the plane's crossing with them is the strap's line). */
  regions: string[];
  width: number;
  thickness: number;
  /** Room between the strap and what is under it, metres (default 0.0015). */
  gap?: number;
  /** A buckle on the strap nearest this point. */
  buckle?: { at: WearPoint; size?: [number, number]; bar?: number };
  /** Bound to one bone (a rigid strap), else weights from the body. */
  bone?: string;
}

/** A case: a rounded body (pouch, holster, pack, ear cup, sole), with an optional flap. */
export interface CaseSpec {
  name: string;
  kind: "case";
  layer?: Layer;
  bone: string;
  /** Where it sits (moved onto the body or the layers under it). */
  at: WearPoint;
  /** The way its front faces (default the surface's normal there). */
  out?: WearDir;
  up?: WearDir;
  /** Width, height, depth, metres. */
  size: [number, number, number];
  /** Corner rounding radius, metres (default a quarter of the smallest side). */
  round?: number;
  /** Room between its back and what is under it, metres (default 0.003). */
  standoff?: number;
  /** A flap over its top: height, thickness, how far its lip hangs past the front. */
  flap?: { height: number; thickness?: number; lip?: number };
  /** Cells per side (default 4). */
  cells?: number;
  /** Placed by its own point and axes exactly (no move onto the surface). */
  free?: boolean;
  /**
   * How it is held: "skin" (default for a seated case) moves it as the skin under its back moves,
   * so it stays on the body in every pose; "bone" binds it to `bone` alone (a free case always).
   */
  hold?: "skin" | "bone";
}

export type GearSpec = PlateSpec | StrapSpec | CaseSpec;

/** Binds every vertex of a piece to one bone (no correctives): a rigid piece. */
function toRigid(p: WearPiece, bone: string, body: WearBody): WearPiece {
  const b = body.skeleton.byName.get(bone);
  if (b === undefined)
    throw new Error(
      `wear ${p.name}: no bone "${bone}"; e.g. head, upper_chest, hips, upper_arm.L, forearm.L, upper_leg.L, lower_leg.L, foot.L`,
    );
  const nv = p.positions.length / 3;
  const joints = new Int16Array(nv * INFLUENCES).fill(-1);
  const shares = new Float64Array(nv * INFLUENCES);
  for (let v = 0; v < nv; v++) {
    joints[v * INFLUENCES] = b;
    shares[v * INFLUENCES] = 1;
  }
  return {
    ...p,
    kind: "rigid",
    bone,
    weights: { joints, shares },
    correctives: [],
    reply: `${p.reply.replace(/\(soft, /, "(rigid plate, ").replace(/; \d+ correctives carried/, "")}\nbound to ${bone}`,
  };
}

function anchorsByClosest(
  body: WearBody,
  P: ArrayLike<number>,
  leaves?: Set<number>,
) {
  const nv = P.length / 3;
  const a = makeAnchors(nv);
  // a strap rides only on its own regions: a belt by the hanging hands must not follow the hands
  let allowed: number[] | null = null;
  for (let v = 0; v < nv; v++) {
    const q = corner(P, v);
    const c = body.tree.closest(q, 2);
    if (!leaves || c.tri < 0 || leaves.has(body.leafOfFace[c.tri])) {
      a.tri[v] = Math.max(0, c.tri);
      a.bary.set(c.bary, 3 * v);
      continue;
    }
    if (!allowed) {
      allowed = [];
      for (let t = 0; t < body.triangles.length / 3; t++)
        if (leaves.has(body.leafOfFace[t])) allowed.push(t);
    }
    // nearest face of the regions (by its centroid), the point projected into it
    let bt = allowed[0],
      bd = Infinity;
    for (const t of allowed) {
      let d = 0;
      for (let j = 0; j < 3; j++) {
        let m = 0;
        for (let k = 0; k < 3; k++)
          m += body.positions[3 * body.triangles[3 * t + k] + j] / 3;
        d += (m - q[j]) ** 2;
      }
      if (d < bd) ((bd = d), (bt = t));
    }
    const A = corner(body.positions, body.triangles[3 * bt]),
      B = corner(body.positions, body.triangles[3 * bt + 1]),
      C = corner(body.positions, body.triangles[3 * bt + 2]);
    const e0 = sub3(B, A),
      e1 = sub3(C, A),
      e2 = sub3(q, A);
    const d00 = dot3(e0, e0),
      d01 = dot3(e0, e1),
      d11 = dot3(e1, e1),
      d20 = dot3(e2, e0),
      d21 = dot3(e2, e1);
    const den = d00 * d11 - d01 * d01 || 1e-12;
    let w1 = Math.max(0, (d11 * d20 - d01 * d21) / den),
      w2 = Math.max(0, (d00 * d21 - d01 * d20) / den);
    const s = w1 + w2;
    if (s > 1) ((w1 /= s), (w2 /= s));
    a.tri[v] = bt;
    a.bary.set([1 - w1 - w2, w1, w2], 3 * v);
  }
  return a;
}

/** Body standoff of the layers under, read at a body point (largest of the face's corners). */
function occAtPoint(body: WearBody, occ: Float64Array, p: V3): number {
  const c = body.tree.closest(p, 0.5);
  if (c.tri < 0) return 0;
  let m = 0;
  for (let k = 0; k < 3; k++)
    m = Math.max(m, occ[body.triangles[3 * c.tri + k]]);
  return m;
}

/**
 * The line where a plane crosses the body's stated regions: the run nearest `near` (a closed
 * loop round a limb or the trunk, or an open arc where the regions end).
 */
export function bodyLine(
  body: WearBody,
  o: V3,
  n: V3,
  regions: string[],
  near: V3,
): { points: V3[]; closed: boolean } {
  const leaves = leafSet(body, regions);
  const P = body.positions,
    T = body.triangles;
  const d = new Float64Array(P.length / 3);
  for (let v = 0; v < d.length; v++) d[v] = dot3(sub3(corner(P, v), o), n);
  const pointOfEdge = new Map<string, V3>();
  const links = new Map<string, string[]>();
  const key = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  for (let t = 0; t < T.length / 3; t++) {
    if (!leaves.has(body.leafOfFace[t])) continue;
    const ks: string[] = [];
    for (let k = 0; k < 3; k++) {
      const a = T[3 * t + k],
        b = T[3 * t + ((k + 1) % 3)];
      if (d[a] < 0 === d[b] < 0) continue;
      const kk = key(a, b);
      if (!pointOfEdge.has(kk)) {
        const s = d[a] / (d[a] - d[b]);
        pointOfEdge.set(
          kk,
          add3(corner(P, a), scale3(sub3(corner(P, b), corner(P, a)), s)),
        );
      }
      ks.push(kk);
    }
    if (ks.length === 2) {
      for (const [x, y] of [
        [ks[0], ks[1]],
        [ks[1], ks[0]],
      ]) {
        const l = links.get(x) ?? [];
        l.push(y);
        links.set(x, l);
      }
    }
  }
  if (!links.size)
    throw new Error(
      `wear strap: the plane does not cross ${regions.join(", ")}; move "at" or turn "out"`,
    );
  // runs: start at ends (one link) first, then loops
  const seen = new Set<string>();
  const runs: { keys: string[]; closed: boolean }[] = [];
  const starts = [...links.keys()].filter((k) => links.get(k)!.length === 1);
  for (const s of [...starts, ...links.keys()]) {
    if (seen.has(s)) continue;
    const run = [s];
    seen.add(s);
    let cur = s;
    for (;;) {
      const nx = links.get(cur)!.find((k) => !seen.has(k));
      if (!nx) break;
      run.push(nx);
      seen.add(nx);
      cur = nx;
    }
    const closed = run.length > 2 && links.get(cur)!.includes(s);
    runs.push({ keys: run, closed });
  }
  let best = runs[0],
    bd = Infinity;
  for (const r of runs) {
    if (r.keys.length < 3) continue;
    for (const k of r.keys) {
      const l = len3(sub3(pointOfEdge.get(k)!, near));
      if (l < bd) ((bd = l), (best = r));
    }
  }
  if (best.closed)
    return { points: best.keys.map((k) => pointOfEdge.get(k)!), closed: true };
  // a line broken where the plane leaves the regions for a moment (a seam between two leaves, a
  // fold of the mesh): runs whose ends meet within 4 cm are joined, and the line closes when its
  // own ends meet
  const pts = (r: { keys: string[] }) => r.keys.map((k) => pointOfEdge.get(k)!);
  let line = pts(best);
  const rest = runs.filter((r) => r !== best && r.keys.length >= 2).map(pts);
  const GAP = 0.04;
  for (let grown = true; grown;) {
    grown = false;
    for (let i = 0; i < rest.length; i++) {
      const r = rest[i];
      const a = line[0],
        b = line[line.length - 1];
      const opts: [number, () => V3[]][] = [
        [len3(sub3(b, r[0])), () => [...line, ...r]],
        [len3(sub3(b, r[r.length - 1])), () => [...line, ...[...r].reverse()]],
        [len3(sub3(a, r[r.length - 1])), () => [...r, ...line]],
        [len3(sub3(a, r[0])), () => [...[...r].reverse(), ...line]],
      ];
      const [dmin, join] = opts.reduce((m, o) => (o[0] < m[0] ? o : m));
      if (dmin < GAP) {
        line = join();
        rest.splice(i, 1);
        grown = true;
        break;
      }
    }
  }
  const closed =
    line.length > 6 && len3(sub3(line[0], line[line.length - 1])) < GAP;
  return { points: line, closed };
}

/** A polyline resampled to a spacing (closed: the loop). */
function resample(pts: V3[], closed: boolean, step: number): V3[] {
  const all = closed ? [...pts, pts[0]] : pts;
  const cum = [0];
  for (let i = 1; i < all.length; i++)
    cum.push(cum[i - 1] + len3(sub3(all[i], all[i - 1])));
  const L = cum[cum.length - 1];
  const n = Math.max(closed ? 6 : 2, Math.round(L / step));
  const out: V3[] = [];
  let j = 0;
  for (let i = 0; i < (closed ? n : n + 1); i++) {
    const s = (L * i) / n;
    while (j < cum.length - 2 && cum[j + 1] < s) j++;
    const f = (s - cum[j]) / (cum[j + 1] - cum[j] || 1);
    out.push(add3(all[j], scale3(sub3(all[j + 1], all[j]), f)));
  }
  return out;
}

/** Rounded box: cells per side on each face, corners rounded by r, welded and closed. */
export function roundedBox(
  c: V3,
  ax: [V3, V3, V3],
  size: V3,
  r: number,
  cells: number,
  out: Added,
  host = 0,
): void {
  const half = size.map((s) => s / 2);
  const inner = half.map((h) => Math.max(0, h - r));
  const ids = new Map<string, number>();
  const id = (p: V3) => {
    const k = p.map((x) => Math.round(x * 1e6)).join(",");
    let i = ids.get(k);
    if (i === undefined) {
      const q: V3 = [p[0] * half[0], p[1] * half[1], p[2] * half[2]];
      const cl: V3 = [0, 1, 2].map((k2) =>
        Math.max(-inner[k2], Math.min(inner[k2], q[k2])),
      ) as V3;
      const d = sub3(q, cl);
      const l = len3(d);
      const s = l > 1e-9 ? add3(cl, scale3(d, r / l)) : q;
      const w = add3(
        c,
        add3(
          add3(scale3(ax[0], s[0]), scale3(ax[1], s[1])),
          scale3(ax[2], s[2]),
        ),
      );
      i = out.P.length / 3;
      out.P.push(w[0], w[1], w[2]);
      out.host.push(host);
      ids.set(k, i);
    }
    return i;
  };
  const n = cells;
  for (let axis = 0; axis < 3; axis++)
    for (const sgn of [-1, 1]) {
      const u = (axis + 1) % 3,
        v = (axis + 2) % 3;
      const g = (i: number, j: number): number => {
        const p: V3 = [0, 0, 0];
        p[axis] = sgn;
        p[u] = -1 + (2 * i) / n;
        p[v] = -1 + (2 * j) / n;
        return id(p);
      };
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) {
          const a = g(i, j),
            b = g(i + 1, j),
            cc = g(i + 1, j + 1),
            d = g(i, j + 1);
          if (sgn > 0) out.T.push(a, b, cc, a, cc, d);
          else out.T.push(a, cc, b, a, d, cc);
        }
    }
}

/** A frame at a point of the body (or the layers under): its surface point, normal, standoff. */
function mount(
  body: WearBody,
  occ: Float64Array,
  at: WearPoint,
): { p: V3; n: V3; occ: number } {
  const q = pointOf(body, at);
  const c = body.tree.closest(q, 1);
  if (c.tri < 0) throw new Error("wear: no body near the mount point");
  const n = anchorNormal(body.normals, body.triangles, c.tri, c.bary);
  return { p: c.point, n, occ: occAtPoint(body, occ, c.point) };
}

/** Distance along a ray to the first face of a surface (Infinity: none within `far`). */
function rayHit(
  s: { P: Float64Array; T: Uint32Array },
  o: V3,
  d: V3,
  far: number,
): number {
  let best = Infinity;
  for (let f = 0; f < s.T.length / 3; f++) {
    const a = corner(s.P, s.T[3 * f]),
      b = corner(s.P, s.T[3 * f + 1]),
      c = corner(s.P, s.T[3 * f + 2]);
    // quick reject: the face is far from the ray's span
    const m = scale3(add3(add3(a, b), c), 1 / 3);
    const rel = sub3(m, o);
    const along = dot3(rel, d);
    if (along < -0.05 || along > far + 0.05) continue;
    if (len3(sub3(rel, scale3(d, along))) > 0.08) continue;
    const e1 = sub3(b, a),
      e2 = sub3(c, a);
    const pv = cross3(d, e2);
    const det = dot3(e1, pv);
    if (Math.abs(det) < 1e-12) continue;
    const tv = sub3(o, a);
    const u = dot3(tv, pv) / det;
    if (u < 0 || u > 1) continue;
    const qv = cross3(tv, e1);
    const v = dot3(d, qv) / det;
    if (v < 0 || u + v > 1) continue;
    const t = dot3(e2, qv) / det;
    if (t > 0 && t < best && t <= far) best = t;
  }
  return best;
}

/** The surface a case sits on: the body and the outer faces of the pieces under it, joined. */
function seatSurface(
  body: WearBody,
  under: WearPiece[],
): { P: Float64Array; T: Uint32Array } {
  const P: number[] = Array.from(body.positions);
  const T: number[] = Array.from(body.triangles);
  for (const u of under) {
    const o = P.length / 3;
    for (let i = 0; i < u.positions.length; i++) P.push(u.positions[i]);
    for (let f = 0; f < u.role.length; f++) {
      if (u.kind === "soft" && u.role[f] === ROLE.inner) continue;
      T.push(
        u.triangles[3 * f] + o,
        u.triangles[3 * f + 1] + o,
        u.triangles[3 * f + 2] + o,
      );
    }
  }
  return { P: Float64Array.from(P), T: Uint32Array.from(T) };
}

/**
 * The body's skin weights at a point (its closest face, blended by the corners), as every
 * vertex's weights: the piece moves as the skin under that point moves, held on it in every pose.
 */
function seatWeights(body: WearBody, p: V3, nv: number) {
  const c = body.tree.closest(p, 1);
  const acc = new Map<number, number>();
  if (c.tri >= 0)
    for (let k = 0; k < 3; k++) {
      const v = body.triangles[3 * c.tri + k];
      for (let i = 0; i < INFLUENCES; i++) {
        const j = body.weights.joints[v * INFLUENCES + i];
        if (j < 0) continue;
        acc.set(
          j,
          (acc.get(j) ?? 0) +
            body.weights.shares[v * INFLUENCES + i] * c.bary[k],
        );
      }
    }
  const top = [...acc].sort((a, b) => b[1] - a[1]).slice(0, INFLUENCES);
  const sum = top.reduce((s, x) => s + x[1], 0) || 1;
  const joints = new Int16Array(nv * INFLUENCES).fill(-1);
  const shares = new Float64Array(nv * INFLUENCES);
  for (let v = 0; v < nv; v++)
    top.forEach(([j, s], i) => {
      joints[v * INFLUENCES + i] = j;
      shares[v * INFLUENCES + i] = s / sum;
    });
  return { joints, shares };
}

function buildCase(
  body: WearBody,
  s: CaseSpec,
  under: WearPiece[],
  t0: number,
): WearPiece {
  const occ = occupancy(body, under);
  const add: Added = { P: [], T: [], host: [] };
  const [w, h, d] = s.size;
  const r = s.round ?? Math.min(w, h, d) / 4;
  let centre: V3, ax: [V3, V3, V3];
  let seatAt: V3 | null = null;
  const upW = dirOf(body, s.up ?? "up");
  if (s.free) {
    const z = dirOf(body, s.out ?? "front");
    const y = unit3(sub3(upW, scale3(z, dot3(upW, z))));
    centre = pointOf(body, s.at);
    ax = [cross3(y, z), y, z];
  } else {
    const m = mount(body, occ, s.at);
    seatAt = m.p;
    const z = s.out ? dirOf(body, s.out) : m.n;
    let y = sub3(upW, scale3(z, dot3(upW, z)));
    if (len3(y) < 1e-6) y = [0, 0, 1];
    y = unit3(y);
    ax = [cross3(y, z), y, z];
    // its back sits on the body (or what is under), clear by the standoff
    centre = add3(m.p, scale3(z, m.occ + (s.standoff ?? 0.003) + d / 2));
    // the back must clear the body at its corners too: step out until it does
    for (let it = 0; it < 12; it++) {
      let worst = Infinity;
      for (const [i, j] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
        [0, 0],
      ]) {
        const q = add3(
          centre,
          add3(
            add3(scale3(ax[0], i * w * 0.4), scale3(ax[1], j * h * 0.35)),
            scale3(z, -d / 2),
          ),
        );
        const bd = bodyDistance(body, q).d - occAtPoint(body, occ, q);
        worst = Math.min(worst, bd);
      }
      const need = (s.standoff ?? 0.003) - worst;
      if (need <= 0.0002) break;
      centre = add3(centre, scale3(z, need));
    }
    // seated: the layers' standoff above is read coarsely (a grown ring of the body); rays from
    // its back along -out find the real surface under it (the body and the outer faces of the
    // pieces under) and the case comes in until its nearest back point stands `standoff` off it
    const surf = seatSurface(body, under);
    const sd = s.standoff ?? 0.003;
    let gapMin = Infinity;
    for (const i of [-1, -0.5, 0, 0.5, 1])
      for (const j of [-1, -0.5, 0, 0.5, 1]) {
        const q = add3(
          centre,
          add3(
            add3(scale3(ax[0], i * w * 0.42), scale3(ax[1], j * h * 0.42)),
            scale3(z, -d / 2),
          ),
        );
        gapMin = Math.min(gapMin, rayHit(surf, q, scale3(z, -1), 0.15));
      }
    if (gapMin < Infinity && gapMin > sd)
      centre = add3(centre, scale3(z, -(gapMin - sd)));
  }
  roundedBox(centre, ax, [w, h, d], r, s.cells ?? 4, add);
  const caseFaces = add.T.length / 3;
  if (s.flap) {
    const ft = s.flap.thickness ?? 0.004;
    const lip = s.flap.lip ?? 0.004;
    const fc = add3(
      centre,
      add3(
        scale3(ax[1], h / 2 - s.flap.height / 2 + ft / 2),
        scale3(ax[2], lip / 2 + ft / 2),
      ),
    );
    roundedBox(
      fc,
      ax,
      [w + 0.004, s.flap.height + ft, d + lip + ft],
      Math.min(r, ft),
      Math.max(2, s.cells ?? 4),
      add,
    );
  }
  const P = Float64Array.from(add.P);
  const T = Uint32Array.from(add.T);
  const role = new Uint8Array(T.length / 3).fill(ROLE.outer);
  for (let f = caseFaces; f < role.length; f++) role[f] = ROLE.detail;
  const piece = finishPiece(body, {
    name: s.name,
    kind: "rigid",
    layer: s.layer ?? "gear",
    positions: P,
    triangles: T,
    role,
    panel: new Uint16Array(role.length),
    panels: ["main"],
    anchors: anchorsByClosest(body, P),
    bone: s.bone,
    t0,
  });
  const bySkin = seatAt !== null && (s.hold ?? "skin") === "skin";
  if (bySkin) piece.weights = seatWeights(body, seatAt as V3, P.length / 3);
  piece.reply = `${piece.reply}${bySkin ? "; held by the skin under its back" : ""}\ncase ${Math.round(w * 1000)} x ${Math.round(h * 1000)} x ${Math.round(d * 1000)} mm on ${s.bone}${s.flap ? `, flap ${Math.round(s.flap.height * 1000)} mm` : ""}`;
  return piece;
}

function buildStrap(
  body: WearBody,
  s: StrapSpec,
  under: WearPiece[],
  t0: number,
): WearPiece {
  let o: V3, n: V3, near: V3;
  if (s.through) {
    const [a, b, c] = s.through.map((p) => pointOf(body, p));
    o = a;
    n = unit3(cross3(sub3(b, a), sub3(c, a)));
    near = scale3(add3(add3(a, b), c), 1 / 3);
    if (len3(n) < 0.5)
      throw new Error(
        `wear ${s.name}: the three points are on one line; move one`,
      );
  } else {
    if (!s.at || !s.out)
      throw new Error(
        `wear ${s.name}: a strap needs at and out, or through: [a, b, c]`,
      );
    o = pointOf(body, s.at);
    n = dirOf(body, s.out);
    near = o;
  }
  const line = bodyLine(body, o, n, s.regions, near);
  const step = Math.min(0.02, Math.max(0.008, s.width / 2));
  let pts = resample(line.points, line.closed, step);
  const occ = occupancy(body, under);
  const gap = s.gap ?? 0.0015;
  const L = pts.length;
  // only the stated regions push the strap: a belt passes a hanging hand, it is not lifted by it
  // (the stated regions and the parts that touch them: a belt's edge on the hip still counts)
  const own = new Set(leafSet(body, s.regions));
  {
    const BT = body.triangles;
    const onOwn = new Uint8Array(body.positions.length / 3);
    for (let t = 0; t < BT.length / 3; t++)
      if (own.has(body.leafOfFace[t]))
        for (let k = 0; k < 3; k++) onOwn[BT[3 * t + k]] = 1;
    for (let t = 0; t < BT.length / 3; t++)
      if (onOwn[BT[3 * t]] || onOwn[BT[3 * t + 1]] || onOwn[BT[3 * t + 2]])
        own.add(body.leafOfFace[t]);
  }
  const mine = (tri: number) => tri < 0 || own.has(body.leafOfFace[tri]);
  const at = (i: number) =>
    line.closed ? (i + L) % L : Math.max(0, Math.min(L - 1, i));
  // off the body and what is under it; calmed along the line, never back in
  const lift = () =>
    pts.map((p) => {
      const c = body.tree.closest(p, 0.5);
      if (!mine(c.tri)) return p;
      const nn = anchorNormal(body.normals, body.triangles, c.tri, c.bary);
      const want = occAtPoint(body, occ, c.point) + gap + s.thickness / 2;
      const bd = bodyDistance(body, p);
      return bd.d < want
        ? add3(p, scale3(bd.d < 0 ? nn : bd.n, want - bd.d))
        : p;
    });
  pts = lift();
  for (let r = 0; r < 4; r++) {
    const c = pts;
    pts = c.map((p, i) =>
      !line.closed && (i === 0 || i === L - 1)
        ? p
        : scale3(add3(add3(c[at(i - 1)], c[at(i + 1)]), scale3(p, 2)), 0.25),
    );
    pts = lift();
  }
  // frames: along the line, across it (the plane's normal), out of the body
  const us: V3[] = [],
    ns: V3[] = [];
  for (let i = 0; i < L; i++) {
    const t = unit3(sub3(pts[at(i + 1)], pts[at(i - 1)]));
    let u = unit3(sub3(n, scale3(t, dot3(n, t))));
    const c = body.tree.closest(pts[i], 0.5);
    let nn = mine(c.tri) ? sub3(pts[i], c.point) : ([0, 0, 0] as V3);
    nn = sub3(nn, scale3(t, dot3(nn, t)));
    nn = sub3(nn, scale3(u, dot3(nn, u)));
    nn = len3(nn) > 1e-9 ? unit3(nn) : cross3(t, u);
    // u across, nn out: keep a right-handed frame
    if (dot3(cross3(t, u), nn) < 0) u = scale3(u, -1);
    us.push(u);
    ns.push(nn);
  }
  const hw = s.width / 2,
    ht = s.thickness / 2,
    ch = Math.min(ht, 0.0012);
  // a wide strap on a sloping body (waist into hip, chest into shoulder): its edges must clear too,
  // so the line steps out by what its inner edges lack
  for (let i = 0; i < L; i++) {
    let lack = 0;
    for (const sgn of [-1, 1])
      for (const f of [0.5, 0.8, 1.06]) {
        const q = add3(
          add3(pts[i], scale3(us[i], sgn * hw * f)),
          scale3(ns[i], -ht),
        );
        const c = body.tree.closest(q, 0.5);
        if (!mine(c.tri)) continue;
        const want = occAtPoint(body, occ, c.point) + gap;
        lack = Math.max(lack, want - bodyDistance(body, q).d);
      }
    if (lack > 0) pts[i] = add3(pts[i], scale3(ns[i], lack));
  }
  const add: Added = { P: [], T: [], host: [] };
  const prof: [number, number][] = [
    [-hw, -ht],
    [hw, -ht],
    [hw + ch * 0.3, ht - ch],
    [hw - ch, ht],
    [-hw + ch, ht],
    [-hw - ch * 0.3, ht - ch],
  ];
  sweep(
    pts,
    us,
    ns,
    pts.map((_, i) => i),
    prof,
    line.closed,
    add,
  );
  const strapFaces = add.T.length / 3;
  // last word: no strap corner left in the body (a tight bend the probes missed)
  for (let v = 0; v < add.P.length / 3; v++) {
    const q: V3 = [add.P[3 * v], add.P[3 * v + 1], add.P[3 * v + 2]];
    if (!mine(body.tree.closest(q, 0.5).tri)) continue;
    const bd = bodyDistance(body, q);
    if (bd.d < gap * 0.5) {
      const m = gap * 0.5 - bd.d;
      for (let k = 0; k < 3; k++) add.P[3 * v + k] += bd.n[k] * m;
    }
  }
  let buckleInfo = "";
  if (s.buckle) {
    const bq = pointOf(body, s.buckle.at);
    let bi = 0,
      bd = Infinity;
    pts.forEach((p, i) => {
      const l = len3(sub3(p, bq));
      if (l < bd) ((bd = l), (bi = i));
    });
    const t = unit3(sub3(pts[at(bi + 1)], pts[at(bi - 1)]));
    const u = us[bi],
      nn = ns[bi];
    const [bw, bh] = s.buckle.size ?? [s.width * 1.1, s.width + 0.012];
    const bar = s.buckle.bar ?? 0.004;
    const c = add3(pts[bi], scale3(nn, ht + bar / 2));
    // a frame: a square bar swept round a rectangle in the strap's plane, plus the centre bar
    const corners: V3[] = [];
    const rect: [number, number][] = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    const ring: V3[] = [],
      outw: V3[] = [];
    for (let k = 0; k < 4; k++) {
      const [a, b] = rect[k];
      const [a2, b2] = rect[(k + 1) % 4];
      for (let j = 0; j < 3; j++) {
        const s2 = j / 3;
        const x = a + (a2 - a) * s2,
          y = b + (b2 - b) * s2;
        ring.push(
          add3(c, add3(scale3(t, (x * bw) / 2), scale3(u, (y * bh) / 2))),
        );
        outw.push(unit3(add3(scale3(t, x), scale3(u, y))));
      }
      corners.push(
        add3(c, add3(scale3(t, (a * bw) / 2), scale3(u, (b * bh) / 2))),
      );
    }
    const sq: [number, number][] = [
      [-bar / 2, -bar / 2],
      [bar / 2, -bar / 2],
      [bar / 2, bar / 2],
      [-bar / 2, bar / 2],
    ];
    sweep(
      ring,
      outw,
      ring.map(() => nn),
      ring.map(() => bi),
      sq,
      true,
      add,
    );
    // the prong across the middle
    sweep(
      [add3(c, scale3(u, -bh / 2)), add3(c, scale3(u, bh / 2))],
      [t, t],
      [nn, nn],
      [bi, bi],
      sq.map(([a, b]) => [a * 0.7, b * 0.7 + bar * 0.2] as [number, number]),
      false,
      add,
    );
    buckleInfo = `, buckle ${Math.round(bw * 1000)} x ${Math.round(bh * 1000)} mm`;
  }
  const P = Float64Array.from(add.P);
  const T = Uint32Array.from(add.T);
  const role = new Uint8Array(T.length / 3).fill(ROLE.outer);
  for (let f = strapFaces; f < role.length; f++) role[f] = ROLE.detail;
  let piece = finishPiece(body, {
    name: s.name,
    kind: s.bone ? "rigid" : "soft",
    layer: s.layer ?? "gear",
    positions: P,
    triangles: T,
    role,
    panel: new Uint16Array(role.length),
    panels: ["main"],
    anchors: anchorsByClosest(body, P, leafSet(body, s.regions)),
    ...(s.bone ? { bone: s.bone } : {}),
    t0,
  });
  // a soft strap has no inner shell: every vertex stands alone in a fix
  piece = { ...piece, shell: 0 };
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += len3(sub3(pts[i], pts[i - 1]));
  piece.reply = `${piece.reply}\nstrap ${Math.round(s.width * 1000)} x ${Math.round(s.thickness * 1000)} mm, ${line.closed ? "a loop" : "an arc"} of ${(len * 100).toFixed(0)} cm round ${s.regions.join(", ")}${buckleInfo}`;
  return piece;
}

/** Builds a piece of gear on a body over the pieces under it. */
export function buildGear(
  body: WearBody,
  spec: GearSpec,
  under: WearPiece[] = [],
): WearPiece {
  const t0 = performance.now();
  if (spec.kind === "plate") {
    const soft = buildSoft(
      body,
      { ...spec, kind: "soft", drape: spec.drape ?? false } as SoftSpec,
      under,
    );
    if (spec.hold === "skin") return { ...soft, layer: spec.layer };
    return toRigid(soft, spec.bone, body);
  }
  if (spec.kind === "strap") return buildStrap(body, spec, under, t0);
  if (spec.kind === "case") return buildCase(body, spec, under, t0);
  throw new Error(
    `wear: no gear kind "${(spec as { kind: string }).kind}"; use plate, strap or case`,
  );
}

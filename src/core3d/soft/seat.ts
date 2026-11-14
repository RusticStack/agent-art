// A body seated on another (a nacelle on a wing, a canopy on a hull, a block on a pod) is set INTO
// it before the join: where its foot (the faces that look toward the other body) stands off it by
// less than `near`, or grazes it from inside by less than `overlap`, the foot is extended along its
// own direction (down for a body standing on another) until it lies inside by `overlap`. Measured at
// the foot's corners, along its edges, at its middles and over every corner of the other body under
// it, so a panel skin's folds between the foot's corners are caught. A body further off than `near`
// is left as it is (it is not seated there). Metres; Y up.
import { RayGrid } from "../kernel/mesh/raygrid.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";

export interface SeatOptions {
  /** A foot this close to the other body (standing off, metres) is seated into it (default 0.01). */
  near?: number;
  /** How far inside the foot ends up, metres (default 0.02). */
  overlap?: number;
  /** The seated body's own direction toward the other (default [0, -1, 0], down). */
  dir?: Vec3;
  /**
   * A seated foot's corners standing off the host by up to this much also go to its skin as built
   * (default the larger of 4 x `near` and 0.05 m: a panel skin's facets below its smooth skin, a
   * hollow under the foot).
   */
  reach?: number;
}

export interface SeatResult {
  /** Places on the foot within reach of the other body before the seat. */
  contact: number;
  /** Before: the largest stand-off (positive, metres) or, all inside, minus the least depth. */
  before: number;
  beforeAt: Vec3 | null;
  /** After: the least depth inside over the same places, metres. */
  after: number;
  afterAt: Vec3 | null;
  /** The largest move of a foot corner, metres. */
  moved: number;
  /** Foot corners moved. */
  corners: number;
  /** False when the seated body would no longer be valid (it is then left as it was). */
  ok: boolean;
  /** The box of the contact places (the overlap zone), metres. */
  zone: { min: Vec3; max: Vec3 } | null;
  words: string;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const mm = (v: number) => `${Math.round(v * 10000) / 10} mm`;
const at3 = (p: Vec3) => `(${p.map((x) => x.toFixed(3)).join(", ")})`;

interface Sample {
  tri: number;
  /** Fixed barycentric place on the seated triangle, or null for a place over a corner of the base. */
  w: [number, number, number] | null;
  /** The base corner under it (for w null). */
  q?: Vec3;
}

/**
 * Seat `seated` into `base` along `dir` (see the module comment). The seated mesh is changed in
 * place when the result is valid. `name` and `baseName` are for the reply.
 */
export function seatInto(
  name: string,
  seated: RegionMesh,
  baseName: string,
  base: RegionMesh,
  opts: SeatOptions = {},
): SeatResult {
  const near = opts.near ?? 0.01;
  const overlap = opts.overlap ?? 0.02;
  const d0 = opts.dir ?? [0, -1, 0];
  const dl = Math.hypot(d0[0], d0[1], d0[2]) || 1;
  const dir: Vec3 = [d0[0] / dl, d0[1] / dl, d0[2] / dl];
  const grid = new RayGrid(base, dir);
  const P = seated.positions;
  const T = seated.triangles;
  const nT = T.length / 3;
  // the foot: faces that look toward the base
  const foot: boolean[] = new Array(nT).fill(false);
  // (a face looking within about 45 degrees of the direction: the foot's sole, not its flanks)
  const flatT = new Uint8Array(nT);
  for (let t = 0; t < nT; t++) {
    const a = T[t * 3] * 3;
    const b = T[t * 3 + 1] * 3;
    const c = T[t * 3 + 2] * 3;
    const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
    const e2 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const n = [
      e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2],
      e1[0] * e2[1] - e1[1] * e2[0],
    ];
    const nl = Math.hypot(n[0], n[1], n[2]);
    if (nl < 1e-14) continue;
    const c0 = (n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2]) / nl;
    foot[t] = c0 > 0.2;
    flatT[t] = c0 > 0.7 ? 1 : 0;
  }
  const W: [number, number, number][] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
    [1 / 3, 1 / 3, 1 / 3],
  ];
  for (const f of [0.25, 0.5, 0.75])
    W.push([1 - f, f, 0], [0, 1 - f, f], [f, 0, 1 - f]);
  const samples: Sample[] = [];
  for (let t = 0; t < nT; t++)
    if (foot[t]) for (const w of W) samples.push({ tri: t, w });
  // the base's corners under the foot: the place on the foot over each (along the direction)
  const footGrid = new RayGrid(seated, dir);
  const BP = base.positions;
  for (let i = 0; i < BP.length; i += 3) {
    const q: Vec3 = [BP[i], BP[i + 1], BP[i + 2]];
    for (const c of footGrid.cross(q))
      if (foot[c.tri]) samples.push({ tri: c.tri, w: null, q });
  }
  const pointOf = (s: Sample): Vec3 => {
    const a = T[s.tri * 3] * 3;
    const b = T[s.tri * 3 + 1] * 3;
    const c = T[s.tri * 3 + 2] * 3;
    if (s.w) {
      const [x, y, z] = s.w;
      return [
        x * P[a] + y * P[b] + z * P[c],
        x * P[a + 1] + y * P[b + 1] + z * P[c + 1],
        x * P[a + 2] + y * P[b + 2] + z * P[c + 2],
      ];
    }
    // the place on the triangle's plane over the base corner, along the direction
    const q = s.q!;
    const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
    const e2 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const n = [
      e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2],
      e1[0] * e2[1] - e1[1] * e2[0],
    ];
    const den = n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2];
    const k =
      ((P[a] - q[0]) * n[0] +
        (P[a + 1] - q[1]) * n[1] +
        (P[a + 2] - q[2]) * n[2]) /
      (den || 1e-30);
    return [q[0] + k * dir[0], q[1] + k * dir[1], q[2] + k * dir[2]];
  };
  // the contact places: within reach of the base (standing off under `near`, or inside under `overlap`)
  const heights = samples.map((s) => grid.height(pointOf(s)));
  const contact: number[] = [];
  let off = 0;
  let beyond = 0;
  heights.forEach((h, i) => {
    if (h !== null && h <= near && h > -overlap + 1e-4) {
      contact.push(i);
      if (h > 0) off++;
    } else if (h !== null && h > near && h <= 4 * near) beyond++;
  });
  const none: SeatResult = {
    contact: 0,
    before: 0,
    beforeAt: null,
    after: 0,
    afterAt: null,
    moved: 0,
    corners: 0,
    ok: true,
    zone: null,
    words: "",
  };
  if (!contact.length) return none;
  let before = -Infinity;
  let beforeAt: Vec3 | null = null;
  const zone = {
    min: [Infinity, Infinity, Infinity] as Vec3,
    max: [-Infinity, -Infinity, -Infinity] as Vec3,
  };
  for (const i of contact) {
    const p = pointOf(samples[i]);
    if (heights[i]! > before) {
      before = heights[i]!;
      beforeAt = p;
    }
    for (let k = 0; k < 3; k++) {
      zone.min[k] = Math.min(zone.min[k], p[k] - near - overlap);
      zone.max[k] = Math.max(zone.max[k], p[k] + near + overlap);
    }
  }
  const saved = Float64Array.from(P);
  const nV = P.length / 3;
  const total = new Float64Array(nV);
  // the foot's corners and their links along the foot's edges; its pieces (linked corners)
  const link: number[][] = Array.from({ length: nV }, () => []);
  const isFoot = new Uint8Array(nV);
  const sole = new Uint8Array(nV);
  for (let t = 0; t < nT; t++) {
    if (!foot[t]) continue;
    for (let k = 0; k < 3; k++) {
      const a = T[t * 3 + k];
      const b = T[t * 3 + ((k + 1) % 3)];
      isFoot[a] = 1;
      if (flatT[t]) sole[a] = 1;
      link[a].push(b);
      link[b].push(a);
    }
  }
  const piece = new Int32Array(nV).fill(-1);
  let pieces = 0;
  for (let v = 0; v < nV; v++) {
    if (!isFoot[v] || piece[v] >= 0) continue;
    const st = [v];
    piece[v] = pieces;
    while (st.length) {
      const u = st.pop()!;
      for (const w of link[u])
        if (piece[w] < 0) ((piece[w] = pieces), st.push(w));
    }
    pieces++;
  }
  const touched = new Uint8Array(pieces);
  for (const i of contact) touched[piece[T[samples[i].tri * 3]]] = 1;
  // 1. every corner of a seated piece of the foot within reach of the host (standing off it by up
  // to `reach`: a panel skin's facets lie below its smooth skin by up to its tolerance, a hollow
  // under the foot) goes to the host's skin as built, `overlap` inside it: the foot follows the
  // host's panels corner by corner, no corner left standing where its neighbours went in. Within
  // reach but further off than `near`, only the foot's sole goes (not a round foot's flanks).
  const reach = opts.reach ?? Math.max(4 * near, 0.05);
  const move = new Float64Array(nV);
  const known = new Uint8Array(nV);
  const noHost = new Uint8Array(nV);
  for (let v = 0; v < nV; v++) {
    if (!isFoot[v] || !touched[piece[v]]) continue;
    const h = grid.height([P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]);
    if (h === null) {
      noHost[v] = 1;
      continue;
    }
    if (h > reach || (h > near && !sole[v])) continue;
    // (the sole deeper in than `overlap`, where a facet stands over the smooth skin, comes up to
    // it, so the sole lies at one depth under the panels; a flank only ever goes in)
    if (h < -overlap && (!sole[v] || h < -reach)) continue;
    known[v] = 1;
    move[v] = sole[v] ? h + overlap + 1e-4 : Math.max(0, h + overlap + 1e-4);
  }
  // corners with no host under them (past its edge) move as their neighbours do (an average over
  // the foot's edges), so the foot keeps its shape there
  for (let it = 0; it < 40; it++)
    for (let v = 0; v < nV; v++) {
      if (!noHost[v]) continue;
      let s = 0;
      let n = 0;
      for (const w of link[v])
        if (known[w] || move[w] !== 0) ((s += move[w]), n++);
      if (n) move[v] = s / n;
    }
  for (let v = 0; v < nV; v++) {
    if (!move[v]) continue;
    total[v] += move[v];
    for (let k = 0; k < 3; k++) P[v * 3 + k] += dir[k] * move[v];
  }
  // 2. what still stands out (a fold of the host between two corners of a long foot edge) is taken
  // in by moving the whole moved piece by the same amount: no corner pushed further than its
  // neighbour, so the foot stays the host's shape
  for (let round = 0; round < 6; round++) {
    const push = new Float64Array(pieces);
    let any = false;
    for (const i of contact) {
      const h = grid.height(pointOf(samples[i]));
      if (h === null) continue;
      const need = h + overlap;
      if (need <= 1e-4) continue;
      any = true;
      const pc = piece[T[samples[i].tri * 3]];
      push[pc] = Math.max(push[pc], need + 1e-4);
    }
    if (!any) break;
    for (let v = 0; v < nV; v++) {
      const p = piece[v] >= 0 ? push[piece[v]] : 0;
      if (!p || !(total[v] !== 0 || known[v])) continue;
      total[v] += p;
      for (let k = 0; k < 3; k++) P[v * 3 + k] += dir[k] * p;
    }
  }
  let after = Infinity;
  let afterAt: Vec3 | null = null;
  for (const i of contact) {
    const p = pointOf(samples[i]);
    const h = grid.height(p);
    if (h === null) continue;
    if (-h < after) {
      after = -h;
      afterAt = p;
    }
  }
  let moved = 0;
  let corners = 0;
  for (const m of total) {
    if (m !== 0) corners++;
    moved = Math.max(moved, Math.abs(m));
  }
  const check = checkMesh(seated);
  const ok = check.ok;
  if (!ok) P.set(saved);
  seated.check = ok ? check : checkMesh(seated);
  const dirWord =
    dir[1] < -0.99 ? "down" : `along [${dir.map((x) => r3(x)).join(", ")}]`;
  const was =
    before > 0
      ? `stood off ${baseName} by up to ${mm(before)} at ${off} places and lay inside it by under ${mm(overlap)} at ${contact.length - off}`
      : `grazed ${baseName} (inside it by only ${mm(-before)} at the least) at ${contact.length} places`;
  const words = ok
    ? `seat: ${name} on ${baseName}: its foot ${was} (largest at ${at3(beforeAt!)} m); foot extended ${dirWord} by up to ${r3(moved)} m (${corners} corners): now inside ${baseName} by at least ${mm(after)} (seated where under ${near} m apart, ${overlap} m overlap)${beyond ? `; ${beyond} places of the foot ${near} to ${4 * near} m off ${baseName} left as they are (not seated there)` : ""}`
    : `seat: ${name} on ${baseName}: its foot ${was}, but extending it ${dirWord} would make ${name} not valid (${check.message}); left as it was: move ${name} ${r3(Math.max(0, before) + overlap)} m into ${baseName}`;
  return {
    contact: contact.length,
    before,
    beforeAt,
    after: ok ? after : -before,
    afterAt,
    moved: ok ? moved : 0,
    corners: ok ? corners : 0,
    ok,
    zone,
    words,
  };
}

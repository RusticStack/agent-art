// A canopy seated on a body as a bubble: over a stated plan outline (top view, both sides of the
// centre line, mirrored from its +x half) the bubble stands a stated height above the body's top
// and closes to the body's surface at the outline, rounded over a stated distance; below, it sinks
// a little into the body so a join meets it cleanly. Built as a small planform: span stations
// from the body's top, a designed edge whose shoulder lies on the body's surface.
// Metres; Y up, nose +Z, the craft's left +X.
import { KernelError } from "../kernel/exact/errors.ts";
import { makeMesh, type RegionMesh, type Vec3 } from "../kernel/mesh/types.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";
import { faceAngles } from "../kernel/mesh/face-angles.ts";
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
  /**
   * Corner sharpness of its section (2 round, larger squarer; default 2); faceted, also per
   * station as points [z, n] (straight between them).
   */
  n?: number | [number, number][];
  /** How far it goes down into the body (default 0.03 m). */
  sink?: number;
  /** Largest triangle edge, metres (default a sixtieth of its length). */
  spacing?: number;
  /**
   * Flat panels instead of a smooth bubble: `along` stations across its length (default one per
   * 0.3 m, and one at every corner of the outline), `across` rows on each side of the centre line
   * (default 3). Its foot runs along the outline on the body as built (its panels).
   */
  facets?: { along?: number; across?: number } | boolean;
  /** Its height is above this y (a datum, metres) instead of above the body's top. */
  datum?: number;
  /**
   * Its back slopes down from z `from` to height `y` at z `z` (inside the block behind it); in a
   * craft `into` names that block, and `z`, `y` default to its front face and top there.
   */
  back?: { from: number; z?: number; y?: number; into?: string };
  /** Faceted: its foot as the body built it (that body's edge row), [x, z] along its length. */
  foot?: V2[];
  /**
   * Faceted: the crown along its length instead of `height` over the whole length rounded at the
   * ends: points [z, height above the body] (straight between them), or the peak's z and the
   * crown's slope at the front and back ends in degrees (default 30 and 20), `height` at the peak.
   */
  crown?: [number, number][] | { peak: number; front?: number; back?: number };
  /** Faceted: steepest wall allowed, degrees from level (default 70); steeper is refused. */
  walls?: number;
  /**
   * Faceted, on a rails body's row (craft): its back does not close but runs over `length` metres
   * onto the host's rails `onto` (from the foot's rail to the centre line, e.g. a raised spine; or
   * those of another rails body built before it, `body`, at the station nearest that far back), its
   * last ring lying on them (`sink` below); the walls limit is judged on the canopy proper only.
   */
  fair?: { onto: string[]; length: number; body?: string };
  /** Set by the craft from `fair`: the ring at z its back runs onto, foot to centre (+x side). */
  fairRing?: { z: number; pts: Vec3[]; words: string };
}

/** The crown's height above the body along the length (faceted canopy), metres. */
export function crownAt(
  crown: NonNullable<CanopySpec["crown"]>,
  H: number,
  z0: number,
  z1: number,
): (z: number) => number {
  if (Array.isArray(crown)) {
    const c = [...crown].sort((a, b) => a[0] - b[0]);
    return (z) => {
      if (z <= c[0][0]) return c[0][1];
      for (let i = 0; i + 1 < c.length; i++)
        if (z <= c[i + 1][0]) {
          const t = (z - c[i][0]) / Math.max(1e-9, c[i + 1][0] - c[i][0]);
          return c[i][1] + t * (c[i + 1][1] - c[i][1]);
        }
      return c[c.length - 1][1];
    };
  }
  const zp = Math.min(z1, Math.max(z0, crown.peak));
  const tf = Math.tan(((crown.front ?? 30) * Math.PI) / 180);
  const tb = Math.tan(((crown.back ?? 20) * Math.PI) / 180);
  // h = H (1 - (1 - t)^m), t from the end (0) to the peak (1): its slope at the end is H m / L
  const mf = Math.max(1, (tf * (z1 - zp)) / H);
  const mb = Math.max(1, (tb * (zp - z0)) / H);
  return (z) => {
    if (z >= zp) {
      const L = z1 - zp;
      const t = L > 1e-9 ? Math.max(0, (z1 - z) / L) : 1;
      return H * (1 - Math.pow(1 - Math.min(1, t), mf));
    }
    const L = zp - z0;
    const t = L > 1e-9 ? Math.max(0, (z - z0) / L) : 1;
    return H * (1 - Math.pow(1 - Math.min(1, t), mb));
  };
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

/** The faceted canopy's stations across its length and its half width at each (the foot's points). */
export function canopyFoot(
  outline: V2[],
  along?: number,
): { zs: number[]; ws: number[]; half: V2[] } {
  let half = clipHalf(outline);
  if (area2(half) < 0) half = [...half].reverse();
  const zs0 = half.map((p) => p[1]);
  const z0 = Math.min(...zs0);
  const z1 = Math.max(...zs0);
  const n = Math.max(2, along ?? Math.ceil((z1 - z0) / 0.3));
  const zs = new Set<number>();
  for (let j = 0; j <= n; j++) zs.add(z0 + ((z1 - z0) * j) / n);
  for (const z of zs0) zs.add(z);
  const sorted = [...zs].sort((a, b) => a - b);
  const kept: number[] = [];
  for (const z of sorted)
    if (
      !kept.length ||
      z - kept[kept.length - 1] > 0.02 * (z1 - z0) ||
      z === z1
    ) {
      if (
        kept.length &&
        z === z1 &&
        z - kept[kept.length - 1] <= 0.02 * (z1 - z0)
      )
        kept.pop();
      kept.push(z);
    }
  const widthAt = (z: number): number => {
    let w = 0;
    for (let i = 0; i < half.length; i++) {
      const a = half[i];
      const b = half[(i + 1) % half.length];
      if ((a[1] - z) * (b[1] - z) > 0) continue;
      if (Math.abs(b[1] - a[1]) < 1e-12) w = Math.max(w, a[0], b[0]);
      else w = Math.max(w, a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    return w;
  };
  return { zs: kept, ws: kept.map(widthAt), half };
}

/**
 * The canopy as flat panels: stations across its length, rows across it, each quad split along
 * one diagonal (the same on every panel); its foot on the body as built along the outline, a skirt
 * down `sink` into the body, a floor under it.
 */
function facetedCanopy(
  op: string,
  spec: CanopySpec,
  base: (x: number, z: number) => number | null,
): SoftBody & { canopy: { heights: PlanField["heights"] } } {
  const fo = typeof spec.facets === "object" ? spec.facets : {};
  const given = canopyFoot(spec.outline as V2[], fo.along);
  // the foot as the body built it, when it runs along the length (one point per z)
  const built = spec.foot ? [...spec.foot].sort((a, b) => a[1] - b[1]) : null;
  const useBuilt =
    !!built &&
    built.length >= 2 &&
    built.every((p, i) => i === 0 || p[1] - built[i - 1][1] > 1e-4);
  // (the built row densified to the stated station spacing: points on its straight stretches stay
  // on the body's panel edges)
  const gap =
    (given.zs[given.zs.length - 1] - given.zs[0]) /
    Math.max(1, given.zs.length - 1);
  const dense: V2[] = [];
  if (useBuilt)
    built!.forEach((p, i) => {
      if (i === 0) return void dense.push([Math.abs(p[0]), p[1]]);
      const a = built![i - 1];
      const m = Math.max(1, Math.round((p[1] - a[1]) / gap));
      for (let k = 1; k <= m; k++)
        dense.push([
          Math.abs(a[0] + ((p[0] - a[0]) * k) / m),
          a[1] + ((p[1] - a[1]) * k) / m,
        ]);
    });
  const zs = useBuilt ? dense.map((p) => p[1]) : given.zs;
  const ws = useBuilt ? dense.map((p) => p[0]) : given.ws;
  const R = Math.max(1, fo.across ?? 3);
  const H = spec.height;
  const sink = spec.sink ?? 0.03;
  const nOf = (z: number): number =>
    typeof spec.n === "number"
      ? spec.n
      : Array.isArray(spec.n) && spec.n.length
        ? crownAt(spec.n, 2, z0, z1)(z)
        : 2;
  const z0 = zs[0];
  const z1 = zs[zs.length - 1];
  let n = nOf(z0);
  const w = Math.max(...ws);
  const rnd = spec.round ?? 0.8 * w;
  let missing = 0;
  const baseAt = (x: number, z: number): number => {
    const y = base(x, z);
    if (y !== null) return y;
    missing++;
    for (const d of [0.01, 0.03, 0.06]) {
      const y2 = base(x * (1 - d), z);
      if (y2 !== null) return y2;
    }
    return base(0, z) ?? 0;
  };
  const back = spec.back;
  const hAt = spec.crown ? crownAt(spec.crown, H, z0, z1) : () => H;
  const crown = (z: number): number => {
    const y = (spec.datum ?? baseAt(0, z)) + hAt(z);
    if (!back || back.z === undefined || back.y === undefined || z >= back.from)
      return y;
    const yf = (spec.datum ?? baseAt(0, back.from)) + H;
    const t = (back.from - z) / Math.max(1e-6, back.from - back.z);
    return yf + (back.y - yf) * t;
  };
  const sup = (u: number) =>
    Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, u), n)), 1 / n);
  const P: number[] = [];
  const add = (x: number, y: number, z: number) => {
    P.push(x, y, z);
    return P.length / 3 - 1;
  };
  // top[j][k], bottom[j][k], k from -R to R (stored at k + R)
  const top: number[][] = [];
  const bot: number[][] = [];
  let S = zs.length - 1;
  for (let j = 0; j <= S; j++) {
    const z = zs[j];
    const wj = ws[j];
    const tr: number[] = [];
    const br: number[] = [];
    // the rear end inside the block it slopes into stands at its crown; other ends are foot
    const rearIn =
      j === 0 && ((!!back && back.z !== undefined) || !!spec.fairRing);
    const endRow = (j === 0 || j === S) && !rearIn;
    const dz = Math.min(z - z0, z1 - z);
    // (the section's corner n may change along the length)
    n = nOf(z);
    // (a stated crown carries its own ends: no rounding over `round`)
    const sz =
      spec.crown || rearIn || (back && z < back.from)
        ? 1
        : dz >= rnd
          ? 1
          : sup(1 - dz / rnd);
    if (wj < 1e-6) {
      const f = baseAt(0, z);
      const it = add(0, endRow ? f : f + (crown(z) - f) * sz, z);
      const ib = add(0, f - sink, z);
      for (let k = -R; k <= R; k++) (tr.push(it), br.push(ib));
    } else {
      for (let k = -R; k <= R; k++) {
        const u = Math.abs(k) / R;
        const x = (k / R) * wj;
        const f = baseAt(Math.abs(x), z);
        const yTop =
          Math.abs(k) === R || endRow ? f : f + (crown(z) - f) * sup(u) * sz;
        tr.push(add(x, yTop, z));
        br.push(add(x, f - sink, z));
      }
    }
    top.push(tr);
    bot.push(br);
  }
  // faired: one more ring behind the back, on the host's rails (foot to centre, mirrored)
  const fairRing = spec.fairRing;
  if (fairRing) {
    const pl = fairRing.pts;
    const len: number[] = [0];
    for (let i = 1; i < pl.length; i++)
      len.push(
        len[i - 1] +
          Math.hypot(
            pl[i][0] - pl[i - 1][0],
            pl[i][1] - pl[i - 1][1],
            pl[i][2] - pl[i - 1][2],
          ),
      );
    const L = len[len.length - 1];
    // u 1 at the foot, 0 at the centre line: the point that far along the host's rails
    const at = (u: number): Vec3 => {
      const d = (1 - u) * L;
      let i = 1;
      while (i < pl.length - 1 && len[i] < d) i++;
      const t = (d - len[i - 1]) / Math.max(1e-12, len[i] - len[i - 1]);
      return [0, 1, 2].map(
        (c) => pl[i - 1][c] + t * (pl[i][c] - pl[i - 1][c]),
      ) as Vec3;
    };
    const tr: number[] = [];
    const br: number[] = [];
    const lie = Math.min(0.01, sink / 2);
    for (let k = -R; k <= R; k++) {
      const p = at(Math.abs(k) / R);
      const x = Math.sign(k) * Math.abs(p[0]);
      tr.push(add(x, p[1] - lie, p[2]));
      br.push(add(x, p[1] - sink, p[2]));
    }
    top.unshift(tr);
    bot.unshift(br);
    S += 1;
  }
  const zOf = (j: number) =>
    fairRing ? (j === 0 ? fairRing.z : zs[j - 1]) : zs[j];
  const T: number[] = [];
  const tri = (a: number, b: number, c: number) => {
    if (a === b || b === c || a === c) return;
    T.push(a, b, c);
  };
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    // one diagonal for every panel: a to c
    if (flip) (tri(a, c, b), tri(a, d, c));
    else (tri(a, b, c), tri(a, c, d));
  };
  for (let j = 0; j < S; j++)
    for (let i = 0; i < 2 * R; i++) {
      quad(top[j][i], top[j][i + 1], top[j + 1][i + 1], top[j + 1][i], false);
      quad(bot[j][i], bot[j][i + 1], bot[j + 1][i + 1], bot[j + 1][i], true);
    }
  // the skirt round the foot: the sides, then the two end rows
  const ring: [number, number][] = [];
  for (let j = 0; j <= S; j++) ring.push([top[j][2 * R], bot[j][2 * R]]);
  for (let i = 2 * R - 1; i >= 0; i--) ring.push([top[S][i], bot[S][i]]);
  for (let j = S - 1; j >= 0; j--) ring.push([top[j][0], bot[j][0]]);
  for (let i = 1; i < 2 * R; i++) ring.push([top[0][i], bot[0][i]]);
  for (let r = 0; r < ring.length; r++) {
    const [ta, ba] = ring[r];
    const [tb, bb] = ring[(r + 1) % ring.length];
    if (ta === tb && ba === bb) continue;
    quad(ta, ba, bb, tb, false);
  }
  // the shell faces out: by its signed volume
  let vol = 0;
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t] * 3;
    const b = T[t + 1] * 3;
    const c = T[t + 2] * 3;
    vol +=
      P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) -
      P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) +
      P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  if (vol < 0)
    for (let t = 0; t < T.length; t += 3)
      [T[t + 1], T[t + 2]] = [T[t + 2], T[t + 1]];
  // the steepest panel of its top (degrees from level): a crown standing as a block is refused
  // (faired: the panels running onto the host are not the canopy proper)
  let steep = 0;
  let steepAt: [number, number] = [0, 0];
  let steepRow = 0;
  for (let j = fairRing ? 1 : 0; j < S; j++)
    for (let i = 0; i < 2 * R; i++)
      for (const t of [
        [top[j][i], top[j][i + 1], top[j + 1][i + 1]],
        [top[j][i], top[j + 1][i + 1], top[j + 1][i]],
      ]) {
        const p = t.map((v) => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]);
        const u = [0, 1, 2].map((k) => p[1][k] - p[0][k]);
        const v = [0, 1, 2].map((k) => p[2][k] - p[0][k]);
        const nx = u[1] * v[2] - u[2] * v[1];
        const ny = u[2] * v[0] - u[0] * v[2];
        const nz = u[0] * v[1] - u[1] * v[0];
        const l = Math.hypot(nx, ny, nz);
        if (l < 1e-12) continue;
        const a = (Math.acos(Math.min(1, Math.abs(ny) / l)) * 180) / Math.PI;
        if (a > steep)
          ((steep = a), (steepAt = [p[0][0], p[0][2]]), (steepRow = j));
      }
  const wallMax = spec.walls ?? 70;
  if (steep > wallMax + 1e-6)
    throw fail(
      `its panels stand at up to ${r3(steep)} deg from level (over ${wallMax}) between its stations at z ${r3(zOf(steepRow))} and ${r3(zOf(steepRow + 1))}: the crown would stand as a block ${r3(H)} m high over a foot ${r3(2 * w)} m wide`,
      `canopy ${op} at plan [${r3(steepAt[0])}, ${r3(steepAt[1])}]`,
      `lower "height", state a "crown" that falls to the ends, a smaller "n", or allow it: "walls": ${Math.ceil(steep)}`,
    );
  // its triangles are named as the body's (`<op>:panes`), so a sheet, a seat or a weld finds them
  const mesh = makeMesh({
    positions: P,
    triangles: T,
    regionNames: [`${op}:panes`],
  });
  mesh.check = checkMesh(mesh);
  // least angle of the panels (a planar quad counts as one face)
  const fa = faceAngles(mesh.positions, mesh.triangles);
  const jm = Math.round(S / 2);
  const above = P[top[jm][R] * 3 + 1] - (spec.datum ?? baseAt(0, zOf(jm)));
  const report = [
    `canopy ${op}: faceted, ${S + 1} stations across its length by ${2 * R} rows across it, ${T.length / 3} triangles, ${fa.faces} flat faces, each quad split along one diagonal; its foot runs along ${useBuilt ? `the edge row ${spec.on ?? "the body"} built for it (${zs.length} points)` : "the outline"} on ${spec.on ?? "the body"}'s skin as built, ${sink} m skirt into it; ${mesh.check.ok ? "closed and valid" : `NOT valid: ${mesh.check.message}`}; least angle ${r3(fa.least)} deg (of a flat face)`,
    `canopy ${op}: height ${H} m above ${spec.datum !== undefined ? `the datum y ${spec.datum}` : `${spec.on ?? "the body"}'s top under its centre line`} (at its middle, z ${r3(zOf(jm))}: ${r3(above)} m)${fairRing ? `; its back runs onto ${fairRing.words}` : ""}${back && back.z !== undefined && back.y !== undefined ? `; its back slopes from z ${r3(back.from)} down to y ${r3(back.y)} at z ${r3(back.z)}${back.into ? ` (into ${back.into})` : ""}` : ""}${spec.crown ? `; its crown ${Array.isArray(spec.crown) ? `follows ${spec.crown.length} points [z, height]` : `peaks at z ${r3(spec.crown.peak)} (${H} m), falling to the front at ${spec.crown.front ?? 30} deg and to the back at ${spec.crown.back ?? 20} deg`}` : ""}; steepest panel ${r3(steep)} deg from level (at most ${wallMax})`,
    ...(missing
      ? [
          `warning: canopy ${op}: ${missing} places of its foot have no body below them (taken from beside them)`,
        ]
      : []),
  ];
  return {
    mesh,
    lines: [],
    landmarks: [],
    report,
    canopy: {
      heights: (x, z) => {
        const y = base(Math.abs(x), z) ?? 0;
        return { top: y, bot: y - sink, d: 0 } as never;
      },
    },
  };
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
  if (spec.facets) return facetedCanopy(op, spec, base);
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
      n: typeof spec.n === "number" ? spec.n : 2,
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
    `canopy ${op}: a bubble ${H} m high over ${spec.on ?? "the body"}'s top on an outline ${r3(2 * w)} by ${r3(z1 - z0)} m (z ${r3(z0)} to ${r3(z1)}), rounded over ${r3(rTop)} m in from it (corner n ${typeof spec.n === "number" ? spec.n : 2}), sunk ${sink} m into the body; ${mesh.check.ok ? "closed and valid" : `NOT valid: ${mesh.check.message}`}; ${mesh.triangles.length / 3} triangles`,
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

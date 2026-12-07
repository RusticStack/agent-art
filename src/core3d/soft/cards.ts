// Foliage as cards (`foliage` with `clump.shape: "cards"`): sprays from the conifer spray atlas
// (surface/tile/conifer-sprays.ts) hung along a tree's live centre lines by rule. Each spray is a
// main card, bent down along its length (droop) and cupped across, plus crossed cards turned
// about its axis so it reads from below and from the side. Along a line, sprays leave every
// 1 / density metres on alternate sides, layered over and under it, smaller toward the tip,
// randomly mirrored and tinted. Normals are bent from the card's own toward the crown's outside
// (`bend`), so a branch shades as one mass, light on top and dark under; each card is written as
// two faces back to back with the same bent normals (no flip on the back face). A spray never
// reaches into the trunk: sprays near it are moved out along their line or left out.
//
// Per triangle corner the body carries the atlas UV, the bent normal, a colour (tint times the
// crown's own shade: darker deep inside and low in the crown) and a sway weight (0 at the trunk
// to 1 at the crown's edge): `cards` on the body, `craft.cards[<body>]` on the craft's result,
// ready for the export's card primitive (alpha cut-out). Regions `<op>:card.<kind>`.
// Axes: metres, Y up.
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import {
  SPRAY_KINDS,
  SPRAY_ROLE,
  sprayCellUv,
  type SprayKind,
} from "../surface/tile/conifer-sprays.ts";
import type { BranchLines } from "./branches.ts";
import { withMaterial } from "./rails-paint.ts";
import type { SoftBody } from "./types.ts";

type V3 = Vec3;

export interface CardsSpec {
  /** Spray kinds hung on the lines (cells of the atlas), picked in turn at random (default the six green kinds). */
  kinds?: SprayKind[];
  /** The atlas's kinds in cell order (default every kind, as bakeSprayAtlas lays them). */
  atlas?: SprayKind[];
  /** Card length at a line's base, metres (default 0.7). */
  size?: number;
  /** Size at the line's tip as a share (default 0.55). */
  taper?: number;
  /** Sprays a metre of line (default 3), each side in turn. */
  density?: number;
  /** Sprays stacked over and under the line at each place (default 1). */
  layers?: number;
  /** Degrees between the line and a spray (default 55). */
  angle?: number;
  /** How far a spray bends down by its tip, a share of its length (default 0.25). */
  droop?: number;
  /** How far its sides fall below its spine, a share of its width (default 0.12). */
  cup?: number;
  /** Crossed cards a spray beside the main one (default 1), turned 65 degrees about its spine. */
  cross?: number;
  /** 0 the card's own normal to 1 the crown's outward direction (default 0.65). */
  bend?: number;
  /** Tint spread, 0 to 0.5 (default 0.15). */
  tint?: number;
  /** The stretch of each line that carries sprays, 0 base to 1 tip (default 0.15 to 1). */
  from?: number;
  to?: number;
  /** Share of sprays left out at random for gaps (default 0.1). */
  gaps?: number;
  /** Lines carrying sprays: names, or a filter by prefix (default every line but the trunk, dead and stub lines). */
  lines?: string[];
  /** Metres kept clear of the trunk's surface (default 0.05). */
  clear?: number;
}

export interface CardData {
  /** The card mesh (both faces). */
  mesh: RegionMesh;
  /** Per triangle corner: atlas UV (v down the picture), bent normal, colour (linear 0..1), sway. */
  uv: Float32Array;
  normals: Float32Array;
  colours: Float32Array;
  sway: Float32Array;
  kinds: SprayKind[];
  sprays: number;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 => {
  const l = len(a);
  return l > 1e-15 ? mul(a, 1 / l) : [0, 1, 0];
};
const r3 = (v: number) => Math.round(v * 1000) / 1000;

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

/** A point and direction at share t of a polyline's length. */
function at(path: V3[], t: number): { p: V3; d: V3; L: number } {
  let L = 0;
  const seg: number[] = [];
  for (let i = 1; i < path.length; i++) {
    seg.push(len(sub(path[i], path[i - 1])));
    L += seg[i - 1];
  }
  let s = t * L;
  for (let i = 0; i < seg.length; i++) {
    if (s <= seg[i] || i === seg.length - 1) {
      const u = seg[i] > 0 ? Math.min(1, s / seg[i]) : 0;
      return {
        p: add(path[i], mul(sub(path[i + 1], path[i]), u)),
        d: unit(sub(path[i + 1], path[i])),
        L,
      };
    }
    s -= seg[i];
  }
  return { p: path[0], d: [0, 1, 0], L };
}

/** The trunk line's radius and centre at height y (nearest stop pair). */
function trunkAt(tr: BranchLines, y: number): { c: V3; r: number } {
  const P = tr.path;
  for (let i = 1; i < P.length; i++)
    if (y <= P[i][1] || i === P.length - 1) {
      const u = Math.max(0, Math.min(1, (y - P[i - 1][1]) / Math.max(1e-9, P[i][1] - P[i - 1][1])));
      return {
        c: add(P[i - 1], mul(sub(P[i], P[i - 1]), u)),
        r: tr.radius[i - 1] + (tr.radius[i] - tr.radius[i - 1]) * u,
      };
    }
  return { c: P[0], r: tr.radius[0] };
}

/** Hangs spray cards along the live lines of a tree. */
export function buildCards(
  op: string,
  spec: CardsSpec,
  lines: BranchLines[],
  seed: number,
  material?: string,
): SoftBody & { cards: CardData } {
  const t0 = performance.now();
  const rnd = rng(seed);
  const atlas = spec.atlas ?? [...SPRAY_KINDS];
  const kinds = spec.kinds ?? atlas.filter((k) => SPRAY_ROLE[k] === "green");
  for (const k of kinds)
    if (!atlas.includes(k))
      throw new Error(
        `foliage ${op}: cards kind "${k}" is not in the atlas (${atlas.join(", ")}); state cards.atlas as the atlas's kinds`,
      );
  const size = spec.size ?? 0.7;
  const taper = spec.taper ?? 0.55;
  const density = spec.density ?? 3;
  const layers = Math.max(1, Math.min(4, Math.round(spec.layers ?? 1)));
  const ang = ((spec.angle ?? 55) * Math.PI) / 180;
  const droop = spec.droop ?? 0.25;
  const cup = spec.cup ?? 0.12;
  const nCross = Math.max(0, Math.min(3, Math.round(spec.cross ?? 1)));
  const bend = Math.max(0, Math.min(1, spec.bend ?? 0.65));
  const tint = Math.max(0, Math.min(0.5, spec.tint ?? 0.15));
  const from = spec.from ?? 0.15,
    to = spec.to ?? 1;
  const gaps = spec.gaps ?? 0.1;
  const clear = spec.clear ?? 0.05;
  const trunk = lines[0];
  const pick = spec.lines;
  const live = lines.filter(
    (l, i) =>
      i > 0 &&
      (pick ? pick.some((p) => l.name === p || l.name.startsWith(`${p}.`)) : !/^(dead|stub)/.test(l.name)),
  );
  // the crown's reach by height: the farthest live point from the axis, for shade and sway
  let ylo = Infinity,
    yhi = -Infinity;
  for (const l of live)
    for (const p of l.path) {
      ylo = Math.min(ylo, p[1]);
      yhi = Math.max(yhi, p[1]);
    }
  const bins = 24;
  const reach = new Float64Array(bins).fill(0.3);
  const binOf = (y: number) =>
    Math.max(0, Math.min(bins - 1, Math.floor(((y - ylo) / Math.max(1e-6, yhi - ylo)) * bins)));
  for (const l of live)
    for (const p of l.path) {
      const c = trunkAt(trunk, p[1]).c;
      const b = binOf(p[1]);
      reach[b] = Math.max(reach[b], Math.hypot(p[0] - c[0], p[2] - c[2]));
    }
  for (let b = 1; b < bins; b++) reach[b] = Math.max(reach[b], reach[b - 1] * 0.6);
  for (let b = bins - 2; b >= 0; b--) reach[b] = Math.max(reach[b], reach[b + 1] * 0.6);

  const P: number[] = [],
    T: number[] = [],
    R: number[] = [];
  const UV: number[] = [],
    N: number[] = [],
    C: number[] = [],
    W: number[] = [];
  const used = new Map<SprayKind, number>();
  let sprays = 0,
    dropped = 0,
    moved = 0;
  /** One card: spine from `root` along `dir`, across `side`, normal `up`; a 3 x 2 grid bent and cupped. */
  const card = (
    root: V3,
    dir: V3,
    side: V3,
    up: V3,
    L: number,
    kind: SprayKind,
    flip: boolean,
    tone: [number, number, number],
  ) => {
    const cell = sprayCellUv(atlas.indexOf(kind), atlas.length);
    const ri = used.get(kind) ?? used.size;
    used.set(kind, ri);
    const grid: V3[][] = [];
    const uvs: [number, number][][] = [];
    for (let i = 0; i <= 3; i++) {
      const s = i / 3;
      const row: V3[] = [];
      const urow: [number, number][] = [];
      for (let j = 0; j <= 2; j++) {
        const a = j / 2 - 0.5; // -0.5 .. 0.5 across
        let q = add(root, add(mul(dir, L * s), mul(side, L * a)));
        q = add(q, mul(up, -droop * L * s * s - cup * L * a * a * 2));
        row.push(q);
        const u = flip ? 0.5 - a : 0.5 + a;
        urow.push([cell[0] + (cell[2] - cell[0]) * u, cell[3] - (cell[3] - cell[1]) * s]);
      }
      grid.push(row);
      uvs.push(urow);
    }
    const nOf = (q: V3, fn: V3): V3 => {
      const tc = trunkAt(trunk, q[1]).c;
      const out = unit([q[0] - tc[0], 0.55, q[2] - tc[2]]);
      const f = dot(fn, [0, 1, 0]) >= 0 ? fn : mul(fn, -1);
      return unit(add(mul(f, 1 - bend), mul(out, bend)));
    };
    const shadeOf = (q: V3): [number, number, number] => {
      const tc = trunkAt(trunk, q[1]).c;
      const rr = Math.hypot(q[0] - tc[0], q[2] - tc[2]) / reach[binOf(q[1])];
      const hh = (q[1] - ylo) / Math.max(1e-6, yhi - ylo);
      const ao = (0.42 + 0.58 * Math.min(1, rr ** 1.3)) * (0.72 + 0.28 * hh);
      return [tone[0] * ao, tone[1] * ao, tone[2] * ao];
    };
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 2; j++) {
        const quad = [
          [i, j],
          [i, j + 1],
          [i + 1, j + 1],
          [i + 1, j],
        ];
        const pts = quad.map(([a, b]) => grid[a][b]);
        const fn = unit(cross(sub(pts[1], pts[0]), sub(pts[3], pts[0])));
        for (const tri of [
          [0, 1, 2],
          [0, 2, 3],
          [0, 2, 1],
          [0, 3, 2],
        ]) {
          for (const k of tri) {
            const [a, b] = quad[k];
            const q = grid[a][b];
            P.push(q[0], q[1], q[2]);
            T.push(P.length / 3 - 1);
            UV.push(uvs[a][b][0], uvs[a][b][1]);
            const n = nOf(q, fn);
            N.push(n[0], n[1], n[2]);
            const c = shadeOf(q);
            C.push(c[0], c[1], c[2]);
            const tc = trunkAt(trunk, q[1]).c;
            W.push(Math.min(1, Math.hypot(q[0] - tc[0], q[2] - tc[2]) / reach[binOf(q[1])]));
          }
          R.push(ri);
        }
      }
  };
  for (const l of live) {
    const L0 = at(l.path, 1).L;
    if (L0 < 0.05) continue;
    const isTwig = l.name.split(".").length > 1;
    const n = Math.max(1, Math.round(L0 * (to - from) * density));
    for (let k = 0; k < n; k++) {
      const tl = (k + 0.3 + 0.4 * rnd()) / n;
      const t = from + (to - from) * tl;
      const { p, d } = at(l.path, t);
      const sideBase = unit(cross([0, 1, 0], d));
      for (let layer = 0; layer < layers; layer++) {
        if (rnd() < gaps) {
          dropped++;
          continue;
        }
        const sg = (k + layer) % 2 ? 1 : -1;
        const a = ang * (0.75 + 0.5 * rnd());
        let dir = unit([
          d[0] * Math.cos(a) + sideBase[0] * sg * Math.sin(a),
          d[1] * Math.cos(a) - 0.1 - 0.2 * rnd() + (layer - (layers - 1) / 2) * 0.25,
          d[2] * Math.cos(a) + sideBase[2] * sg * Math.sin(a),
        ]);
        const Ls = size * (1 + (taper - 1) * tl) * (isTwig ? 0.8 : 1) * (0.8 + 0.4 * rnd());
        let root: V3 = add(p, [0, (layer - (layers - 1) / 2) * Ls * 0.12, 0]);
        // keep clear of the trunk: move the spray out along its own direction, or leave it out
        const tip = add(root, mul(dir, Ls));
        const far = (q: V3) => {
          const tr = trunkAt(trunk, q[1]);
          return Math.hypot(q[0] - tr.c[0], q[2] - tr.c[2]) - tr.r;
        };
        const need = Ls * 0.62 + clear;
        if (far(root) < need || far(tip) < need) {
          const tr = trunkAt(trunk, root[1]);
          const outw = unit([root[0] - tr.c[0], 0, root[2] - tr.c[2]]);
          if (dot(outw, dir) < 0.2) dir = unit(add(dir, mul(outw, 0.8)));
          let tries = 0;
          while ((far(root) < need || far(add(root, mul(dir, Ls))) < need) && tries < 20) {
            root = add(root, mul(outw, Ls * 0.15));
            tries++;
          }
          if (tries >= 20) {
            dropped++;
            continue;
          }
          moved++;
        }
        const side = unit(cross([0, 1, 0], dir));
        const up = unit(cross(dir, side));
        const kind = kinds[Math.floor(rnd() * kinds.length)];
        const flip = rnd() < 0.5;
        const tn = 1 + (rnd() - 0.5) * 2 * tint;
        const tone: [number, number, number] = [tn * (1 + (rnd() - 0.5) * tint), tn, tn * (1 + (rnd() - 0.5) * tint)];
        card(root, dir, side, up, Ls, kind, flip, tone);
        for (let c = 0; c < nCross; c++) {
          const rot = ((c % 2 ? -1 : 1) * 65 * Math.PI) / 180;
          const s2 = unit(add(mul(side, Math.cos(rot)), mul(up, Math.sin(rot))));
          const u2 = unit(cross(dir, s2));
          card(add(root, mul(dir, Ls * 0.05)), dir, s2, u2, Ls * 0.85, kind, !flip, tone);
        }
        sprays++;
      }
    }
  }
  const kindsUsed = [...used.keys()];
  const mesh: RegionMesh = {
    positions: Float64Array.from(P),
    triangles: Uint32Array.from(T),
    region: Uint32Array.from(R),
    regions: kindsUsed.map((k) => ({ name: withMaterial(`${op}:card.${k}`, material ?? null), op })),
    hardEdges: new Uint32Array(0),
  };
  mesh.check = { ok: true, message: "cards: open quads written back to back, their open edges are meant" } as never;
  const tris = T.length / 3;
  return {
    mesh,
    lines: [],
    landmarks: [],
    cards: {
      mesh,
      uv: Float32Array.from(UV),
      normals: Float32Array.from(N),
      colours: Float32Array.from(C),
      sway: Float32Array.from(W),
      kinds: kindsUsed,
      sprays,
    },
    report: [
      `foliage ${op}: ${sprays} sprays of ${1 + nCross} crossed cards on ${live.length} live lines, ${r3(size)} m long (${r3(size * taper)} m by the tips), ${density} a metre in ${layers} layer(s), drooping ${Math.round(droop * 100)} %, cupped ${Math.round(cup * 100)} %, normals bent ${Math.round(bend * 100)} % toward the crown's outside; ${tris} triangles (each card two faces back to back); kinds ${kindsUsed.join(", ")}; ${dropped} left out (gaps and the trunk), ${moved} moved out clear of the trunk; ${Math.round(performance.now() - t0)} ms`,
    ],
  };
}

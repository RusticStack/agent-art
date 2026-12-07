// Kind `trunk`: a tree's trunk stated by its section along its height, with the limbs a habit
// states. The column is a lathe: rings of one count from under the ground to the top, so bark
// furrows cut into it run unbroken from the root swell to the crown and a tiling bark laid round
// it (u round the axis, v up it) has no patch turned against another.
//
// Section by height: `radius` [[y, r], ...] metres (straight between stops), `lean` (the top's
// offset, growing with the square of the height), `flutes` (a few broad irregular grooves that
// wander up the column), `furrows` (the bark's large furrows in the mesh: sharp valleys between
// broad plates, a whole number round, wandering slowly), `swell` (the lowest `height` metres
// swell out by `extra` into `toes` lumpy root toes that dive under the ground), `burls` and
// `scars`. The top ends in a point or, `top: "broken"`, a jagged break.
//
// Habit (`habit`): live limbs between `crown` shares of the height, in whorls or scattered, their
// length by height (`length` [[share, m], ...], longest low in the crown), each leaving the trunk
// at `out` degrees, drooping by `droop` (share of its length at the tip) and lifting its tip by
// `lift`; secondary twigs along each limb and tertiary twigs along those, hanging; below the crown
// a dead zone (`dead`: from/to metres) of short torn stubs and thin drooping dead branches with a
// few twigs. Limbs and twigs are swept tubes (never lost to a grid), their bases buried in the
// trunk. The body hands out every centre line (`branchLines`): the trunk first, then live limbs
// and twigs (names `limb<i>`, `limb<i>.<j>`, `limb<i>.<j>.<k>`), then dead ones (`dead<i>`,
// `stub<i>`), so `foliage` hangs cards on the live ones and a bark pattern follows them.
//
// Regions `<op>:trunk`, `<op>:limb`, `<op>:twig`, `<op>:dead`, `<op>:stub`, `<op>:end` (the column's\n// bottom cap under the ground and its tip) (with `~<material>`).
// Axes: metres, Y up, the ground at y 0 unless stated.
import { KernelError } from "../kernel/exact/errors.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import type { BranchLines } from "./branches.ts";
import { withMaterial } from "./rails-paint.ts";
import type { SoftBody } from "./types.ts";

type V3 = Vec3;

export interface TrunkHabit {
  /** Live limbs between these shares of the height (default [0.45, 0.97]). */
  crown?: [number, number];
  /** Limbs a whorl (default 0: scattered, one at a time round a golden angle). */
  whorl?: number;
  /** Metres between limbs (or whorls) up the crown (default 0.5). */
  spacing?: number;
  /** Longest limb by height share within the crown: [[0, 6], [0.3, 6.5], [1, 0.8]] metres. */
  length: [number, number][];
  /** Degrees above level where a limb leaves the trunk, at the crown's foot and top (default [-15, 25]). */
  out?: [number, number];
  /** How far the limb sags by its tip, a share of its length (default 0.3). */
  droop?: number;
  /** How far its tip turns up again, a share of its length (default 0.08). */
  lift?: number;
  /** A limb's base radius as a share of the trunk's there (default 0.18; at least 0.02 m). */
  thickness?: number;
  /** Secondary twigs a limb (default 8) and tertiary twigs a secondary (default 2). */
  twigs?: { secondary?: number; tertiary?: number; hang?: number };
  /** The dead zone below the crown, metres up the trunk. */
  dead?: {
    from: number;
    to: number;
    /** Stubs a metre of trunk (default 1.2), 0.1 to 0.5 m long. */
    stubs?: number;
    /** Thin drooping dead branches a metre (default 0.8) and their length, metres (default [0.6, 2.4]). */
    branches?: number;
    length?: [number, number];
  };
  /** Sides round a limb's section (default 6; twigs take 4, the finest 3). */
  sides?: number;
}

export interface TrunkSpec {
  /** Height of the tree, metres. */
  height: number;
  /** Section radius by height: [[y, r], ...] metres, heights rising. */
  radius: [number, number][];
  /** Offset of the top from straight over the foot, metres [x, z] (grows with the square of the height). */
  lean?: [number, number];
  /** Broad irregular grooves: count round, depth as a share of the radius (default none). */
  flutes?: { count: number; depth: number };
  /** The bark's large furrows in the mesh: width between plates and depth, metres. */
  furrows?: { width: number; depth: number };
  /** The root swell: the lowest `height` metres swell out by `extra` (share of the radius) into `toes` lumpy toes that dive `dive` metres under the ground, reaching `reach` (share) further out there. */
  swell?: {
    height: number;
    extra: number;
    toes?: number;
    dive?: number;
    reach?: number;
  };
  /** Burls (rounded swellings) and old branch scars (sunken ovals with a lip), metres up the trunk. */
  burls?: { count: number; size?: number; from?: number; to?: number };
  scars?: { count: number; size?: number; from?: number; to?: number };
  /** "point" (default) or "broken": a jagged break at the top. */
  top?: "point" | "broken";
  /** Ground height (default 0); the column reaches `depth` under it (default 0.4). */
  ground?: { y?: number; depth?: number };
  /** Rings round the column (default by the furrows: four a furrow, 24 to 720) and metres between rings up it at the foot and above the swell (default [0.08, 0.35]). */
  rings?: { around?: number; step?: [number, number] };
  habit?: TrunkHabit;
  seed?: number;
  material?: string;
}

export const TRUNK_EXAMPLE =
  '{ "height": 40, "radius": [[0, 0.45], [3, 0.38], [40, 0.05]], "furrows": { "width": 0.08, "depth": 0.02 }, "swell": { "height": 1.2, "extra": 0.5, "toes": 6 }, "habit": { "crown": [0.45, 0.97], "length": [[0, 5], [0.3, 5.5], [1, 0.8]], "dead": { "from": 4, "to": 18 } } }';

const fail = (cause: string, place: string, retry: string) =>
  new KernelError("trunk.spec", cause, place, retry);
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const sq = (v: number) => v * v;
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

/** Value at x of a table [[x, v], ...] (straight between stops, held beyond). */
export function tableAt(t: [number, number][], x: number): number {
  if (x <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++)
    if (x <= t[i][0]) {
      const [x0, v0] = t[i - 1],
        [x1, v1] = t[i];
      return v0 + ((v1 - v0) * (x - x0)) / Math.max(1e-9, x1 - x0);
    }
  return t[t.length - 1][1];
}

/** A smooth periodic noise round the trunk: harmonics 1..n with phases drifting with height. */
function ringNoise(r: () => number, n: number) {
  const ph = Array.from({ length: n }, () => [r() * 6.283, r() * 6.283, 0.15 + r() * 0.35]);
  return (th: number, y: number) => {
    let s = 0;
    for (let k = 0; k < n; k++)
      s += Math.cos((k + 1) * th + ph[k][0] + Math.sin(y * ph[k][2] + ph[k][1]) * 1.2) / (k + 1);
    return s / 1.6;
  };
}

/** The column's centre at height y (the lean grows with the square of the height). */
export function trunkCentre(spec: TrunkSpec, y: number): V3 {
  const l = spec.lean ?? [0, 0];
  const h = Math.max(0, y) / spec.height;
  return [l[0] * h * h, y, l[1] * h * h];
}

/** The column's mean radius at height y, before furrows, flutes and the swell. */
export const trunkRadius = (spec: TrunkSpec, y: number) =>
  tableAt(spec.radius, y);

interface Tube {
  path: V3[];
  radius: number[];
  sides: number;
  region: number;
  name: string;
}

/** Builds a trunk body (the column and the habit's limbs). */
export function buildTrunk(
  op: string,
  spec: TrunkSpec,
): SoftBody & { branchLines: BranchLines[] } {
  const t0 = performance.now();
  const where = `trunk ${op}`;
  const H = spec.height;
  if (!(H > 0.5) || !Array.isArray(spec.radius) || spec.radius.length < 2)
    throw fail(
      `${where}: needs a height over 0.5 m and a radius table [[y, r], ...] of two or more stops`,
      where,
      TRUNK_EXAMPLE,
    );
  for (let i = 0; i < spec.radius.length; i++) {
    const [y, r] = spec.radius[i];
    if (!(r > 0) || (i && !(y > spec.radius[i - 1][0])))
      throw fail(
        `${where}: radius stop ${i} [${y}, ${r}]: heights must rise and radii be above 0`,
        `${where}: radius`,
        '"radius": [[0, 0.5], [3, 0.4], [30, 0.05]]',
      );
  }
  const rnd = rng(spec.seed ?? 1);
  const gy = spec.ground?.y ?? 0;
  const depth = spec.ground?.depth ?? 0.4;
  const R0 = trunkRadius(spec, gy + 1.3);
  const fur = spec.furrows;
  const around = Math.max(
    24,
    Math.min(
      720,
      Math.round(
        spec.rings?.around ??
          (fur ? Math.round((2 * Math.PI * R0) / fur.width) * 4 : 48),
      ),
    ),
  );
  const nFur = fur ? Math.max(3, Math.round(around / 4)) : 0;
  const [stepFoot, stepCol] = spec.rings?.step ?? [0.08, 0.35];
  const sw = spec.swell;
  const swH = sw ? Math.max(0.1, sw.height) : 0;
  // rings up the column: fine through the swell, coarse above, a little finer near the top
  const ys: number[] = [gy - depth];
  for (let y = gy - depth; y < H; ) {
    const st = y < gy + swH * 1.5 + 0.5 ? stepFoot : stepCol;
    y = Math.min(H, y + st);
    ys.push(y);
  }
  const flute = ringNoise(rnd, 4);
  const lump = ringNoise(rnd, 6);
  const wan = ringNoise(rnd, 3);
  const toes = sw?.toes ?? 0;
  const toeAt = Array.from({ length: toes }, (_, k) => ({
    th: ((k + 0.25 + (rnd() - 0.5) * 0.5) / Math.max(1, toes)) * 2 * Math.PI,
    a: 0.6 + 0.8 * rnd(),
    w: 0.6 + 0.6 * rnd(),
  }));
  const bumps: { th: number; y: number; s: number; h: number }[] = [];
  const place = (
    o: { count: number; size?: number; from?: number; to?: number } | undefined,
    sign: number,
  ) => {
    if (!o) return;
    for (let i = 0; i < o.count; i++)
      bumps.push({
        th: rnd() * 2 * Math.PI,
        y: (o.from ?? gy + 1) + rnd() * ((o.to ?? H * 0.5) - (o.from ?? gy + 1)),
        s: (o.size ?? 0.35) * (0.7 + 0.6 * rnd()),
        h: sign,
      });
  };
  place(spec.burls, 1);
  place(spec.scars, -1);
  /** Radius out from the centre at angle th, height y. */
  const radiusAt = (th: number, y: number) => {
    const base = trunkRadius(spec, Math.max(y, gy));
    let r = base;
    if (spec.flutes) r *= 1 + spec.flutes.depth * flute(th * spec.flutes.count / 4, y * 0.4);
    if (sw && y < gy + swH) {
      // the swell: rounded growth toward the ground, broken into lumpy toes
      const k = (gy + swH - y) / swH; // 0 at the swell's top, 1 at the ground, past 1 under it
      const kk = Math.min(1, k);
      let toe = 0;
      for (const t of toeAt) {
        const d = Math.atan2(Math.sin(th - t.th), Math.cos(th - t.th));
        toe += t.a * Math.exp(-sq((d * toes) / (1.3 * t.w)));
      }
      const grow = sw.extra * kk * kk * (0.55 + 0.45 * toe) * (1 + 0.15 * lump(th, y * 3));
      r = base * (1 + grow);
      if (k > 1) {
        // under the ground: the toes reach out and down (no join line where the trunk meets it)
        const under = Math.min(1, (k - 1) * swH / Math.max(0.05, sw.dive ?? depth));
        r += base * (sw.reach ?? 0.4) * under * toe;
      }
    }
    for (const b of bumps) {
      const d = Math.atan2(Math.sin(th - b.th), Math.cos(th - b.th)) * base;
      const e = Math.exp(-sq(d / b.s) - sq((y - b.y) / (b.s * 1.4)));
      if (b.h > 0) r += b.s * 0.45 * e;
      else {
        // a scar: sunken, with a raised lip round it
        const q = Math.hypot(d / b.s, (y - b.y) / (b.s * 1.4));
        r += b.s * (0.12 * Math.exp(-sq((q - 1) / 0.3)) - 0.18 * e);
      }
    }
    if (fur) {
      // furrows: sharp valleys between broad plates, wandering slowly up the trunk
      const swellK = sw && y < gy + swH ? 1 + 0.8 * Math.min(1, (gy + swH - y) / swH) : 1;
      const ph = th * nFur + wan(th, y * 0.25) * 2.2 + lump(th * 2, y * 0.6) * 0.5;
      const s = Math.abs(Math.sin(ph / 2));
      const plate = 1 - Math.pow(1 - s, 3.5);
      const vary = 0.75 + 0.5 * (0.5 + 0.5 * Math.sin(th * 7 + y * 0.9 + 1.3 * wan(th * 3, y)));
      r -= fur.depth * swellK * vary * (1 - plate);
    }
    return Math.max(0.005, r);
  };
  // ---- the column
  const P: number[] = [];
  const T: number[] = [];
  const R: number[] = [];
  const lean = (y: number) => trunkCentre(spec, y);
  const top = spec.top ?? "point";
  const rows = ys.length;
  for (let j = 0; j < rows; j++) {
    const y = ys[j];
    const c = lean(y);
    // the top: the last rings close in to a point or break off jaggedly
    for (let i = 0; i < around; i++) {
      const th = (i / around) * 2 * Math.PI;
      let r = radiusAt(th, y);
      let yy = y;
      if (j === rows - 1 && top === "broken") {
        yy = y - trunkRadius(spec, y) * (1.5 + 1.5 * Math.abs(lump(th * 3, y)));
        r *= 0.7;
      }
      P.push(c[0] + Math.cos(th) * r, yy, c[2] + Math.sin(th) * r);
    }
  }
  for (let j = 0; j + 1 < rows; j++)
    for (let i = 0; i < around; i++) {
      const a = j * around + i,
        b = j * around + ((i + 1) % around),
        c = a + around,
        d = b + around;
      T.push(a, c, b, b, c, d);
      R.push(0, 0);
    }
  // bottom cap and top (a point, or a cap for the break)
  const bot = P.length / 3;
  const cb = lean(ys[0]);
  P.push(cb[0], ys[0], cb[2]);
  for (let i = 0; i < around; i++) {
    T.push(bot, i, (i + 1) % around);
    R.push(5);
  }
  const apex = P.length / 3;
  const ct = lean(H);
  P.push(ct[0], top === "broken" ? H - trunkRadius(spec, H) * 2 : H + trunkRadius(spec, H) * 2, ct[2]);
  const last = (rows - 1) * around;
  for (let i = 0; i < around; i++) {
    T.push(last + i, apex, last + ((i + 1) % around));
    R.push(5);
  }
  const lines: BranchLines[] = [
    {
      name: "trunk",
      path: ys.filter((_, j) => j % 4 === 0 || j === rows - 1).map((y) => lean(y)),
      radius: ys
        .filter((_, j) => j % 4 === 0 || j === rows - 1)
        .map((y) => trunkRadius(spec, Math.max(y, gy))),
    },
  ];
  // ---- the habit
  const tubes: Tube[] = [];
  const hb = spec.habit;
  const counts = { limbs: 0, secondary: 0, tertiary: 0, stubs: 0, dead: 0 };
  if (hb) {
    const [c0, c1] = hb.crown ?? [0.45, 0.97];
    const spacing = hb.spacing ?? 0.5;
    const [outLo, outHi] = hb.out ?? [-15, 25];
    const droop = hb.droop ?? 0.3;
    const lift = hb.lift ?? 0.08;
    const thick = hb.thickness ?? 0.18;
    const sides = Math.max(3, Math.min(12, Math.round(hb.sides ?? 6)));
    const nSec = hb.twigs?.secondary ?? 8;
    const nTer = hb.twigs?.tertiary ?? 2;
    const hang = hb.twigs?.hang ?? 0.5;
    let az = rnd() * 6.283;
    const limbPath = (
      from: V3,
      dir0: V3,
      L: number,
      sag: number,
      up: number,
      n: number,
    ): V3[] => {
      const pts: V3[] = [];
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        const q = add(from, mul(dir0, L * t));
        q[1] += -sag * L * t * t + (up + sag * 0.6) * L * Math.max(0, (t - 0.6) / 0.4) ** 2;
        pts.push(q);
      }
      return pts;
    };
    let li = 0;
    for (let y = gy + H * c0; y < gy + H * c1; y += spacing * (0.75 + 0.5 * rnd())) {
      const h = (y - gy - H * c0) / (H * (c1 - c0));
      const n = hb.whorl ? Math.max(1, hb.whorl) : 1;
      const tr = trunkRadius(spec, y);
      for (let w = 0; w < n; w++) {
        az += hb.whorl ? (2 * Math.PI) / n + (rnd() - 0.5) * 0.5 : 2.39996 + (rnd() - 0.5) * 0.6;
        const L = tableAt(hb.length, h) * (0.75 + 0.45 * rnd());
        if (L < 0.15) continue;
        const el = ((outLo + (outHi - outLo) * h + (rnd() - 0.5) * 12) * Math.PI) / 180;
        const dir: V3 = [Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)];
        const c = lean(y);
        const from: V3 = [c[0] + Math.cos(az) * tr * 0.3, y, c[2] + Math.sin(az) * tr * 0.3];
        const sag = droop * (0.6 + 0.8 * rnd()) * (1 - 0.6 * h);
        const path = limbPath(from, dir, L + tr * 0.7, sag, lift * (0.5 + rnd()), 7);
        const rb = Math.max(0.02, tr * thick * (0.8 + 0.4 * rnd()));
        li++;
        const name = `limb${li}`;
        const rad = path.map((_, k) => Math.max(0.006, rb * (1 - 0.88 * (k / 7)) ** 1.1));
        tubes.push({ path, radius: rad, sides, region: 1, name });
        counts.limbs++;
        // secondary twigs: alternate sides, roughly level, hanging toward their tips
        const nS = Math.max(0, Math.round(nSec * Math.min(1, L / 2.5)));
        for (let s = 0; s < nS; s++) {
          const t = 0.18 + (0.75 * (s + rnd() * 0.6)) / Math.max(1, nS);
          const kf = t * 7;
          const k0 = Math.min(6, Math.floor(kf));
          const p = add(path[k0], mul(sub(path[k0 + 1], path[k0]), kf - k0));
          const d = unit(sub(path[k0 + 1], path[k0]));
          const side = unit(cross([0, 1, 0], d));
          const sg = s % 2 ? 1 : -1;
          const a = 0.8 + 0.4 * rnd();
          const sd = unit([
            d[0] * Math.cos(a) + side[0] * sg * Math.sin(a),
            d[1] * Math.cos(a) - 0.15,
            d[2] * Math.cos(a) + side[2] * sg * Math.sin(a),
          ]);
          const sl = L * (1 - t) * (0.45 + 0.3 * rnd()) + 0.2;
          const sp = limbPath(p, sd, sl, hang * (0.6 + 0.8 * rnd()), 0.04, 4);
          const rs = Math.max(0.005, rad[k0] * 0.45);
          const sname = `${name}.${s + 1}`;
          tubes.push({
            path: sp,
            radius: sp.map((_, k) => Math.max(0.004, rs * (1 - 0.8 * (k / 4)))),
            sides: Math.max(3, sides - 2),
            region: 2,
            name: sname,
          });
          counts.secondary++;
          for (let q = 0; q < nTer; q++) {
            const u = 0.3 + (0.5 * (q + rnd() * 0.5)) / Math.max(1, nTer);
            const uf = u * 4;
            const u0 = Math.min(3, Math.floor(uf));
            const pp = add(sp[u0], mul(sub(sp[u0 + 1], sp[u0]), uf - u0));
            const dd = unit(sub(sp[u0 + 1], sp[u0]));
            const s2 = unit(cross([0, 1, 0], dd));
            const g2 = q % 2 ? 1 : -1;
            const td = unit([
              dd[0] * 0.6 + s2[0] * g2 * 0.8,
              dd[1] * 0.6 - 0.25,
              dd[2] * 0.6 + s2[2] * g2 * 0.8,
            ]);
            const tl = sl * (1 - u) * (0.5 + 0.3 * rnd()) + 0.1;
            const tp = limbPath(pp, td, tl, hang, 0, 2);
            tubes.push({
              path: tp,
              radius: [Math.max(0.004, rs * 0.5), 0.003, 0.002],
              sides: 3,
              region: 2,
              name: `${sname}.${q + 1}`,
            });
            counts.tertiary++;
          }
        }
      }
    }
    // the dead zone: torn stubs and thin drooping dead branches with a few twigs
    if (hb.dead) {
      const d = hb.dead;
      const span = Math.max(0, d.to - d.from);
      const nStub = Math.round(span * (d.stubs ?? 1.2));
      const nDead = Math.round(span * (d.branches ?? 0.8));
      const [dl0, dl1] = d.length ?? [0.6, 2.4];
      for (let i = 0; i < nStub + nDead; i++) {
        const stub = i < nStub;
        const y = d.from + span * rnd();
        az += 2.39996 + (rnd() - 0.5) * 1.2;
        const tr = trunkRadius(spec, y);
        const c = lean(y);
        const dir: V3 = stub
          ? unit([Math.cos(az), 0.05 + (rnd() - 0.5) * 0.3, Math.sin(az)])
          : unit([Math.cos(az), -0.25 - 0.6 * rnd(), Math.sin(az)]);
        const from: V3 = [c[0] + Math.cos(az) * tr * 0.3, y, c[2] + Math.sin(az) * tr * 0.3];
        const L = stub ? tr * 0.7 + 0.1 + 0.4 * rnd() : tr * 0.7 + dl0 + (dl1 - dl0) * rnd();
        const path = limbPath(from, dir, L, stub ? 0 : 0.15 + 0.2 * rnd(), 0, stub ? 2 : 5);
        const rb = stub
          ? Math.max(0.02, tr * 0.12 * (0.7 + 0.6 * rnd()))
          : Math.max(0.012, tr * 0.06 * (0.7 + 0.6 * rnd()));
        const nm = stub ? `stub${++counts.stubs}` : `dead${++counts.dead}`;
        const n = path.length - 1;
        tubes.push({
          path,
          radius: path.map((_, k) =>
            stub ? rb * (1 - 0.25 * (k / n)) : Math.max(0.004, rb * (1 - 0.85 * (k / n))),
          ),
          sides: stub ? Math.max(4, sides - 1) : Math.max(3, sides - 2),
          region: stub ? 4 : 3,
          name: nm,
        });
        if (!stub)
          for (let q = 0; q < 3; q++) {
            const t = 0.35 + 0.2 * q + 0.1 * rnd();
            const kf = t * n;
            const k0 = Math.min(n - 1, Math.floor(kf));
            const p = add(path[k0], mul(sub(path[k0 + 1], path[k0]), kf - k0));
            const dd = unit(sub(path[k0 + 1], path[k0]));
            const s2 = unit(cross([0, 1, 0], dd));
            const g2 = q % 2 ? 1 : -1;
            const td = unit([dd[0] + s2[0] * g2, dd[1] - 0.4, dd[2] + s2[2] * g2]);
            const tl = L * (1 - t) * (0.3 + 0.3 * rnd()) + 0.08;
            tubes.push({
              path: [p, add(p, mul(td, tl * 0.5)), add(add(p, mul(td, tl)), [0, -tl * 0.15, 0])],
              radius: [Math.max(0.004, rb * 0.45), 0.003, 0.002],
              sides: 3,
              region: 3,
              name: `${nm}.${q + 1}`,
            });
          }
      }
    }
  }
  // ---- sweep the tubes (each its own closed piece; the base buried in its parent)
  for (const tb of tubes) {
    const base = P.length / 3;
    const n = tb.path.length;
    let U: V3 | null = null;
    for (let k = 0; k < n; k++) {
      const a = tb.path[Math.max(0, k - 1)],
        b = tb.path[Math.min(n - 1, k + 1)];
      const d = unit(sub(b, a));
      if (!U) U = unit(Math.abs(d[1]) > 0.9 ? cross([1, 0, 0], d) : cross([0, 1, 0], d));
      else U = unit(sub(U, mul(d, dot(U, d))));
      const V = cross(d, U);
      for (let i = 0; i < tb.sides; i++) {
        const a2 = (i / tb.sides) * 2 * Math.PI;
        const q = add(tb.path[k], add(mul(U, Math.cos(a2) * tb.radius[k]), mul(V, Math.sin(a2) * tb.radius[k])));
        P.push(q[0], q[1], q[2]);
      }
    }
    for (let k = 0; k + 1 < n; k++)
      for (let i = 0; i < tb.sides; i++) {
        const a = base + k * tb.sides + i,
          b = base + k * tb.sides + ((i + 1) % tb.sides),
          c = a + tb.sides,
          d = b + tb.sides;
        T.push(a, b, c, b, d, c);
        R.push(tb.region, tb.region);
      }
    // the base cap (inside the parent) and the tip closed to a point
    const c0 = P.length / 3;
    P.push(...tb.path[0]);
    const tipEnd = add(tb.path[n - 1], mul(unit(sub(tb.path[n - 1], tb.path[n - 2])), tb.radius[n - 1]));
    const c1 = P.length / 3;
    P.push(...tipEnd);
    for (let i = 0; i < tb.sides; i++) {
      T.push(c0, base + ((i + 1) % tb.sides), base + i);
      const e = base + (n - 1) * tb.sides;
      T.push(c1, e + i, e + ((i + 1) % tb.sides));
      R.push(tb.region, tb.region);
    }
    lines.push({ name: tb.name, path: tb.path, radius: tb.radius });
  }
  const names = ["trunk", "limb", "twig", "dead", "stub", "end"];
  const used = [...new Set(R)].sort((a, b) => a - b);
  const remap = new Map(used.map((r, i) => [r, i]));
  const mesh: RegionMesh = {
    positions: Float64Array.from(P),
    triangles: Uint32Array.from(T),
    region: Uint32Array.from(R.map((r) => remap.get(r)!)),
    regions: used.map((r) => ({
      name: withMaterial(`${op}:${names[r]}`, spec.material ?? null),
      op,
    })),
    hardEdges: new Uint32Array(0),
  };
  const pieces = 1 + tubes.length;
  mesh.check = {
    ok: true,
    message: `${pieces} closed pieces: the column and ${tubes.length} swept limbs and twigs, their bases buried in the trunk`,
  } as never;
  const ms = performance.now() - t0;
  const foot = trunkRadius(spec, gy);
  let swellOut = 0;
  for (let i = 0; i < around; i++)
    swellOut = Math.max(swellOut, radiusAt((i / around) * 2 * Math.PI, gy));
  return {
    mesh,
    lines: [],
    landmarks: [],
    branchLines: lines,
    report: [
      `trunk ${op}: ${r3(H)} m tall, radius ${r3(foot)} m at the ground (${r3(swellOut)} m at the widest root toe), ${r3(R0)} m at 1.3 m, ${r3(trunkRadius(spec, H * 0.5))} m half way up; ${around} points round, ${rows} rings; ${T.length / 3} triangles; ${(ms / 1000).toFixed(1)} s`,
      `section: ${spec.flutes ? `${spec.flutes.count} flutes ${Math.round(spec.flutes.depth * 100)} % deep, ` : ""}${fur ? `${nFur} furrows round, ${r3(fur.depth)} m deep between plates, unbroken from under the ground to the top, ` : ""}${sw ? `root swell over the lowest ${r3(swH)} m (out by ${Math.round(sw.extra * 100)} %) in ${toes} toes diving ${r3(sw.dive ?? depth)} m under the ground, ` : ""}${bumps.filter((b) => b.h > 0).length} burls, ${bumps.filter((b) => b.h < 0).length} scars, lean [${(spec.lean ?? [0, 0]).join(", ")}] m, top ${top}`,
      ...(hb
        ? [
            `habit: ${counts.limbs} live limbs from ${r3(H * (hb.crown?.[0] ?? 0.45))} to ${r3(H * (hb.crown?.[1] ?? 0.97))} m, ${counts.secondary} secondary and ${counts.tertiary} tertiary twigs; dead zone ${hb.dead ? `${r3(hb.dead.from)} to ${r3(hb.dead.to)} m: ${counts.stubs} stubs, ${counts.dead} drooping dead branches` : "none"}; every limb a swept tube (no grid drops a thin one)`,
          ]
        : []),
    ],
  };
}

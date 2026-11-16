// Built layers for the families a game needs, each a short statement over the scatter and the
// periodic patterns with stated real sizes: boards, poles, ground litter, pebble bed, moss, mud,
// thatch, weave, rope, stone (bark is the `bark` pattern kind, with moss in its furrows).
import {
  clamp01,
  hash01,
  lattice,
  lnoise,
  noiseField,
  pnoise,
  ramp,
  rng,
  sampleWrap,
  smooth,
  wrapf,
  type TileField,
  type V2,
} from "./field.ts";
import {
  combine,
  fmm,
  newProposal,
  num,
  range,
  registerKind,
  stops,
} from "./doc.ts";
import { cellsAt } from "./patterns.ts";
import { lateWood } from "./wood.ts";
import { scatterShapes, type ScatterSpec } from "./scatter.ts";

type O = Record<string, unknown>;
const obj = (v: unknown): O => (v && typeof v === "object" ? (v as O) : {});
const mmr = (v: unknown, def: V2, what: string): V2 =>
  range(v, def, what).map((x) => x / 1000) as V2;
/** Non-repeating smooth noise for things laid in their own frame (a board, a pole). */
const lnz = (x: number, y: number, seed: number) =>
  pnoise(x, y, 65536, 65536, seed);

/** Split `total` into pieces of random sizes in `r`, summing exactly to total. */
function split(total: number, r: V2, rand: () => number): number[] {
  const mean = (r[0] + r[1]) / 2;
  const n = Math.max(1, Math.round(total / mean));
  const raw = Array.from({ length: n }, () => r[0] + (r[1] - r[0]) * rand());
  const s = raw.reduce((a, b) => a + b, 0);
  return raw.map((v) => (v * total) / s);
}

const find = (cum: number[], v: number) => {
  let lo = 0,
    hi = cum.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= v) lo = mid;
    else hi = mid - 1;
  }
  return lo;
};
const cumsum = (a: number[]) => {
  const c = [0];
  for (const v of a) c.push(c[c.length - 1] + v);
  return c;
};

// ---------------------------------------------------------------- boards

registerKind(
  "boards",
  (f, l, ctx) => {
    const what = `boards "${l.id}"`;
    const alongX = (l.along ?? "x") === "x";
    const SA = alongX ? f.size[0] : f.size[1],
      SC = alongX ? f.size[1] : f.size[0];
    const wid = mmr(l.width_mm, [120, 180], `${what} width_mm`);
    const len = mmr(l.length_mm, [600, 1600], `${what} length_mm`);
    const texel = Math.max(f.tx, f.ty);
    const gap = Math.max(
      num(l.gap_mm, 4, `${what} gap_mm`, 0, 200) / 1000,
      texel * 1.5,
    );
    const gapDepth =
      num(l.gap_depth_mm, 10, `${what} gap_depth_mm`, 0, 500) / 1000;
    const bevel = Math.max(
      num(l.bevel_mm, 3, `${what} bevel_mm`, 0, 100) / 1000,
      texel,
    );
    const cup = num(l.cup_mm, 0.8, `${what} cup_mm`, 0, 50) / 1000;
    const hv = num(l.height_vary_mm, 1, `${what} height_vary_mm`, 0, 50) / 1000;
    const g = obj(l.grain);
    const gs =
      num(g.spacing_mm, 6, `${what} grain.spacing_mm`, 0.5, 100) / 1000;
    const gw = num(g.warp, 0.8, `${what} grain.warp`, 0, 5);
    const gd = num(g.depth_mm, 0.4, `${what} grain.depth_mm`, 0, 20) / 1000;
    const gtilt = num(g.tilt_deg, 2, `${what} grain.tilt_deg`, 0, 30);
    // figure: "rings" draws growth rings round a pith under each board (true arches and straight
    // grain); the default "wander" keeps the older wandering lines
    const figure = g.figure ?? "wander";
    if (figure !== "rings" && figure !== "wander")
      throw new Error(`${what} grain.figure must be "rings" or "wander"`);
    const rings = figure === "rings";
    const ringPith = mmr(g.pith_mm, [8, 90], `${what} grain.pith_mm`);
    const st = stops(l.colours ?? ["#9a8468", "#b29a7c", "#857058"], what);
    const late = num(g.contrast, 0.28, `${what} grain.contrast`, 0, 1);
    const vary = num(l.tone_vary, 0.1, `${what} tone_vary`, 0, 1);
    const rough = range(l.roughness, [0.7, 0.85], `${what} roughness`);
    const kn = num(l.knots, 0.6, `${what} knots`, 0, 5);
    const nails =
      l.nails === false || l.nails === undefined ? null : obj(l.nails);
    const pegs = l.pegs ? obj(l.pegs) : null;
    const dirt = num(l.dirt, 0.35, `${what} dirt`, 0, 1);
    const weather = num(l.weather, 0.1, `${what} weather`, 0, 1);
    // hand-split edges wander inward; silvering greys the boards (more at the ends); end checks
    // split in from the board ends; wear smooths and lightens the middle of each board
    const edgeWob = num(l.edge_mm, 0, `${what} edge_mm`, 0, 100) / 1000;
    const sv = obj(l.silver);
    const silver = num(sv.share, 0, `${what} silver.share`, 0, 1);
    const silverCol = stops(sv.colour ?? "#8c8a84", what)[0];
    const checks = num(l.checks, 0, `${what} checks`, 0, 6);
    const wear = num(l.wear, 0, `${what} wear`, 0, 1);
    const hueVary = num(l.hue_vary, 0, `${what} hue_vary`, 0, 1);
    const Lweather = lattice(f.size, 0.5, 0.25, alongX ? 0 : 90);
    const r = rng(ctx.seed);
    // rows across, boards along each row; each row starts at its own offset (staggered joints)
    const rows = split(SC, wid, r);
    const rowCum = cumsum(rows);
    let off = r() * SA;
    const meanLen = (len[0] + len[1]) / 2;
    const rowsB = rows.map(() => {
      off = wrapf(off + meanLen * (0.3 + 0.4 * r()), SA);
      const lens = split(SA, len, r);
      const boards = lens.map(() => ({
        tone: ramp(st, r()),
        k: 1 + vary * (r() * 2 - 1),
        top: hv * (r() - 0.5),
        slope: Math.tan(((r() * 2 - 1) * gtilt * Math.PI) / 180),
        seed: Math.floor(r() * 1e9),
        rough: rough[0] + (rough[1] - rough[0]) * r(),
        arch: (r() < 0.6 ? 1 : 0) * (3 + 9 * r()) * (r() < 0.5 ? 1 : -1),
        archAt: 0.2 + 0.6 * r(),
        knots: [] as { a: number; c: number; r: number }[],
        hue: (r() * 2 - 1) * hueVary,
        silver: clamp01(silver * (0.4 + 1.2 * r())),
        checks: [] as { end: 0 | 1; c: number; len: number; w: number }[],
      }));
      return { off, cum: cumsum(lens), lens, boards };
    });
    // knots and end checks per board
    for (let ri = 0; ri < rowsB.length; ri++)
      for (let bi = 0; bi < rowsB[ri].boards.length; bi++) {
        const b = rowsB[ri].boards[bi];
        for (const end of [0, 1] as const) {
          const nc = Math.floor(checks + r());
          for (let k = 0; k < nc; k++)
            b.checks.push({
              end,
              c: rows[ri] * (0.2 + 0.6 * r()),
              len: 0.04 + 0.14 * r(),
              w: 0.0012 + 0.002 * r(),
            });
        }
        const n = Math.floor(kn + r());
        for (let k = 0; k < n; k++)
          b.knots.push({
            a: rowsB[ri].lens[bi] * (0.15 + 0.7 * r()),
            c: rows[ri] * (0.25 + 0.5 * r()),
            r: Math.min(rows[ri] * 0.15, 0.008 + 0.014 * r()),
          });
      }
    const nailR = nails
      ? num(nails.size_mm, 7, `${what} nails.size_mm`, 1, 50) / 2000
      : 0;
    const nailN = nails
      ? Math.round(num(nails.count, 2, `${what} nails.count`, 1, 6))
      : 0;
    const nailIn = nails
      ? num(nails.from_end_mm, 30, `${what} nails.from_end_mm`, 5, 500) / 1000
      : 0;
    const nailCol = stops(nails?.colour ?? "#3b3734", what)[0];
    const pegR = pegs
      ? num(pegs.size_mm, 18, `${what} pegs.size_mm`, 4, 80) / 2000
      : 0;
    const p = newProposal(f);
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const px = (x + 0.5) * f.tx,
          py = (y + 0.5) * f.ty;
        const A = alongX ? px : py,
          C = alongX ? py : px;
        const ri = find(rowCum, C);
        const row = rowsB[ri];
        const a = wrapf(A - row.off, SA);
        const bi = find(row.cum, a);
        const b = row.boards[bi];
        const la = a - row.cum[bi],
          lc = C - rowCum[ri];
        const L = row.lens[bi],
          Wd = rows[ri];
        // hand-split: each long edge wanders inward along the board (the gaps vary)
        const wl = edgeWob
          ? edgeWob * (0.5 + 0.5 * lnz(la / 0.22, 3.5, b.seed + 11))
          : 0;
        const wr2 = edgeWob
          ? edgeWob * (0.5 + 0.5 * lnz(la / 0.22, 9.5, b.seed + 13))
          : 0;
        const e = Math.min(la, L - la, lc - wl, Wd - lc - wr2);
        // the board's face: cupped, its own height, eased down at the edges (bevel)
        const q = (lc / Wd - 0.5) * 2;
        let top = b.top + cup * q * q;
        const edge = 1 - smooth(gap / 2, gap / 2 + bevel, e);
        top -= bevel * 0.5 * edge * edge;
        // grain in the board's own frame, slightly turned, wandering round knots
        // flat-sawn boards show arches (the rings cut at a slant): the grain bends round a point
        // on the board, plus a slow wander
        const da0 = (la - b.archAt * L) / (L * 0.5);
        let gc =
          lc +
          la * b.slope +
          b.arch * gs * da0 * da0 +
          gw * gs * 2.5 * lnz(la / (gs * 40), lc / (gs * 6), b.seed) +
          gw * gs * 5 * lnz(la / (gs * 220), lc / (gs * 30), b.seed + 7);
        let knot = 0;
        for (const k of b.knots) {
          const da = la - k.a,
            dc = lc - k.c;
          const d = Math.hypot(da * 0.6, dc);
          gc += k.r * 2.2 * Math.sign(dc) * Math.exp(-((d / (k.r * 2.5)) ** 2));
          knot = Math.max(knot, 1 - smooth(k.r * 0.7, k.r, Math.hypot(da, dc)));
        }
        let lateW: number;
        if (rings) {
          // growth rings as cylinders round a pith under the board, its depth changing along the
          // board: nested arches (flat-sawn) where it comes near, straight lines where it is far
          const c0 = Wd * (-0.4 + 1.8 * hash01(b.seed, 1, 0, 77));
          const d0 =
            ringPith[0] +
            (ringPith[1] - ringPith[0]) * hash01(b.seed, 2, 0, 77);
          const dd =
            (hash01(b.seed, 3, 0, 77) - 0.5) * 2 * (ringPith[1] - ringPith[0]);
          const d = Math.abs(d0 + dd * ((la - b.archAt * L) / L));
          let kc = lc;
          for (const k of b.knots) {
            const da = la - k.a,
              dc = lc - k.c;
            kc +=
              Math.sign(dc) *
              k.r *
              1.3 *
              Math.exp(-((da / (k.r * 3.5)) ** 2) - (dc / (k.r * 2.2)) ** 2);
          }
          const r =
            Math.sqrt((kc - c0) ** 2 + d * d) +
            gw * gs * 0.6 * lnz(la / 0.5, lc / 0.08, b.seed + 5);
          const tg = r / gs + 0.6 * lnz(r / (gs * 6), 0.37, b.seed + 9);
          // fade where rings come closer than about two texels (texel over spacing)
          const slope =
            (Math.abs(kc - c0) + (Math.abs(dd) / L) * d) / Math.max(r, 1e-6);
          // and where the face cuts the rings at a steep angle (straight grain) they show softer
          const aa =
            (1 - smooth(0.15, 0.45, (texel / gs) * Math.min(1, slope))) *
            (1 - 0.45 * smooth(0.6, 1, slope));
          const yk =
            0.4 + 0.6 * hash01(Math.floor(tg) & 0xffff, b.seed & 0xffff, 5, 77);
          lateW =
            (0.35 + (lateWood(tg, 0.3) - 0.35) * yk) * aa + 0.35 * (1 - aa);
        } else {
          // ring spacing wanders across the board (wide and narrow growth years)
          const tg =
            (gc + gs * 1.5 * lnz(lc / (gs * 8), la / (gs * 60), b.seed + 5)) /
            (gs * (1 + 0.35 * gw * lnz(la / 0.4, lc / 0.06, b.seed + 9)));
          const fr = tg - Math.floor(tg);
          // late wood: a band a few texels wide (a one-texel line breaks into dashes)
          lateW = Math.pow(0.5 + 0.5 * Math.cos(2 * Math.PI * fr), 3);
        }
        const pore = 0.5 + 0.5 * lnz(la / 0.05, lc / 0.004, b.seed + 3);
        // wear along the middle of the board: smoother, lighter, grain flattened
        const worn = wear
          ? wear * (1 - q * q) * (0.6 + 0.4 * lnz(la / 0.3, 1.5, b.seed + 17))
          : 0;
        const gdx = gd * (1 + 0.8 * b.silver) * (1 - 0.6 * worn);
        let h = top - gdx * lateW - gdx * 0.4 * pore;
        // weathering over the whole deck (repeats on the tile): breaks up the rows' tones
        const wk =
          1 +
          weather *
            lnoise(
              Lweather,
              (x + 0.5) / f.w,
              (y + 0.5) / f.h,
              ctx.seed + 41,
              3,
            );
        let col = [
          b.tone[0] * b.k * wk,
          b.tone[1] * b.k * wk,
          b.tone[2] * b.k * wk,
        ];
        const dk = 1 - late * lateW - 0.06 * pore;
        col = col.map(
          (c, j) =>
            c * dk * (1 + b.hue * (j === 0 ? 0.08 : j === 2 ? -0.08 : 0)),
        );
        // silvering: greyer toward the board ends and along the edges
        if (b.silver > 0) {
          const endK = 1 - smooth(0, 0.25, Math.min(la, L - la));
          const s = clamp01(b.silver * (0.75 + 0.35 * endK + 0.2 * edge));
          const lum = 0.3 * col[0] + 0.59 * col[1] + 0.11 * col[2];
          const sl =
            0.3 * silverCol[0] + 0.59 * silverCol[1] + 0.11 * silverCol[2];
          col = col.map(
            (c, j) => c + ((silverCol[j] / sl) * lum * 1.05 - c) * s,
          );
        }
        if (worn > 0) col = col.map((c) => c * (1 + 0.1 * worn));
        // end checks: splits running in along the grain from a board end, tapering
        for (const ck of b.checks) {
          const dEnd = ck.end === 0 ? la : L - la;
          if (dEnd > ck.len) continue;
          const wdt = ck.w * (1 - dEnd / ck.len) + texel * 0.5;
          const off = Math.abs(
            lc - ck.c - 0.004 * lnz(dEnd / 0.03, ck.c * 50, b.seed),
          );
          if (off < wdt) {
            const g = 1 - off / wdt;
            h -= 0.003 * g * (1 - dEnd / ck.len);
            col = col.map((c) => c * (1 - 0.55 * g));
          }
        }
        // knots: dark, slightly raised, with a ring
        if (knot > 0) {
          col = col.map((c) => c * (1 - 0.55 * knot));
          h += gd * 2 * knot;
        }
        // nails or pegs near each end, across the width
        let ro = b.rough - 0.15 * worn;
        if (nails || pegs) {
          const endD = Math.min(la, L - la) - (nails ? nailIn : nailIn || 0.04);
          for (let n = 0; n < (nails ? nailN : 1); n++) {
            const cc = ((n + 1) / ((nails ? nailN : 1) + 1)) * Wd;
            const rr = nails ? nailR : pegR;
            const d = Math.hypot(endD, lc - cc);
            const m = 1 - smooth(rr * 0.85, rr * 1.1, d);
            if (nails) {
              // a domed iron head with a bright rim where it is worn, in a rust halo
              const halo = (1 - smooth(rr, rr * 2.6, d)) * 0.45;
              col = col.map((c, j) => c + ([0.36, 0.2, 0.11][j] - c) * halo);
              if (m > 0) {
                const qd = clamp01(d / rr);
                const dome = Math.sqrt(Math.max(0, 1 - qd * qd));
                const rim = smooth(0.5, 0.85, qd) * (1 - smooth(0.85, 1, qd));
                col = col.map(
                  (c, j) => c + (nailCol[j] * (0.85 + 0.6 * rim) - c) * m,
                );
                h += 0.0008 * dome * m;
                ro = ro + (0.55 - ro) * m;
              }
            } else if (m > 0) {
              // a wooden peg: end grain rings, a dark split round it, standing a little proud
              const qd = clamp01(d / rr);
              const ring = 0.86 + 0.14 * Math.cos(qd * 14);
              const out = smooth(0.8, 1, qd);
              col = col.map((c) => c * (0.78 * ring * (1 - 0.6 * out)));
              h += 0.0006 * (1 - out) * m - 0.0015 * out * m;
              ro = ro + (0.8 - ro) * m;
            }
          }
        }
        // the gap: a groove of stated width and depth, dirt toward the edges
        if (e < gap / 2) {
          const t = smooth(0, gap / 2, e);
          h = -gapDepth + (h + gapDepth) * t * t;
          col = col.map((c) => c * (0.4 + 0.6 * t * t));
        } else col = col.map((c) => c * (1 - dirt * edge * 0.5));
        p.height[i] = h;
        p.colour[i * 3] = col[0];
        p.colour[i * 3 + 1] = col[1];
        p.colour[i * 3 + 2] = col[2];
        p.rough[i] = ro;
        p.cover[i] = 1;
      }
    const cover = combine(f, p, l.mode ?? "add", l.opacity ?? 1, ctx.mask);
    const nb = rowsB.reduce((s, rw) => s + rw.boards.length, 0);
    return {
      line: `${rows.length} rows of boards along ${alongX ? "x" : "y"}, ${nb} boards (${fmm(Math.min(...rows))} to ${fmm(Math.max(...rows))} wide, about ${fmm(meanLen)} long, square-cut, joints staggered); gaps ${fmm(gap)} wide, ${fmm(gapDepth)} deep; grain every ${fmm(gs)}, ${rowsB.reduce((s, rw) => s + rw.boards.reduce((t, bb) => t + bb.knots.length, 0), 0)} knots${nails ? `, ${nailN} nails at each end` : pegs ? ", a peg at each end" : ""}${edgeWob ? `; hand-split edges wander ${fmm(edgeWob)}` : ""}${silver ? `; silvered ${Math.round(silver * 100)} %` : ""}${checks ? `; ${rowsB.reduce((s, rw) => s + rw.boards.reduce((u, bb) => u + bb.checks.length, 0), 0)} end checks` : ""}${wear ? `; worn along the middle ${Math.round(wear * 100)} %` : ""}`,
      cover,
    };
  },
  `{ id: "deck", kind: "boards", along: "x", width_mm: [120, 180], length_mm: [600, 1600], gap_mm: 5, gap_depth_mm: 12, grain: { spacing_mm: 6, warp: 0.8 }, colours: ["#9a8468", "#b29a7c"], nails: { count: 2 } }`,
);

// ---------------------------------------------------------------- poles

registerKind(
  "poles",
  (f, l, ctx) => {
    const what = `poles "${l.id}"`;
    const alongY = (l.along ?? "y") === "y";
    const SA = alongY ? f.size[1] : f.size[0],
      SC = alongY ? f.size[0] : f.size[1];
    const dia = mmr(l.diameter_mm, [80, 120], `${what} diameter_mm`);
    const st = stops(l.colours ?? ["#7a6048", "#94785c", "#6a5038"], what);
    const vary = num(l.tone_vary, 0.12, `${what} tone_vary`, 0, 1);
    const sink = num(l.sink_mm, 0, `${what} sink_mm`, 0, 200) / 1000;
    const r = rng(ctx.seed);
    const ws = split(SC, dia, r);
    const cum = cumsum(ws);
    const poles = ws.map(() => ({
      tone: ramp(st, r()),
      k: 1 + vary * (r() * 2 - 1),
      seed: Math.floor(r() * 1e9),
      wob: r(),
    }));
    const p = newProposal(f);
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const A = alongY ? (y + 0.5) * f.ty : (x + 0.5) * f.tx;
        const C = alongY ? (x + 0.5) * f.tx : (y + 0.5) * f.ty;
        const pi = find(cum, C);
        const pl = poles[pi];
        const R = ws[pi] / 2;
        const lc = C - cum[pi] - R;
        const q = clamp01(Math.abs(lc) / R);
        const round = Math.sqrt(Math.max(0, 1 - q * q));
        // grain and knots along the pole; periodic along it: a whole number of waves per tile
        const fa = A / SA;
        const streak = lnoise(
          lattice([SA, SA], 0.3, 0.004, 0),
          fa,
          (lc + cum[pi]) / SA,
          pl.seed % 9973,
          2,
        );
        const knot =
          Math.max(
            0,
            lnoise(
              lattice([SA, SA], 0.25, 0.25, 0),
              fa,
              pl.wob,
              pl.seed % 7919,
              1,
            ) - 0.55,
          ) * 4;
        const h =
          R * round -
          R +
          sink * 0 -
          0.0006 * (0.5 + 0.5 * streak) -
          0.002 * knot;
        const shade = 0.55 + 0.45 * Math.pow(round, 0.6);
        const c = pl.tone.map(
          (v) =>
            v *
            pl.k *
            shade *
            (1 - 0.12 * (0.5 + 0.5 * streak)) *
            (1 - 0.35 * clamp01(knot)),
        );
        p.height[i] = h;
        p.colour[i * 3] = c[0];
        p.colour[i * 3 + 1] = c[1];
        p.colour[i * 3 + 2] = c[2];
        p.rough[i] = 0.75 + 0.1 * streak;
        p.cover[i] = 1;
      }
    const cover = combine(f, p, l.mode ?? "add", l.opacity ?? 1, ctx.mask);
    return {
      line: `${ws.length} round poles along ${alongY ? "y" : "x"}, ${fmm(Math.min(...ws))} to ${fmm(Math.max(...ws))} across, side by side`,
      cover,
    };
  },
  `{ id: "wall", kind: "poles", along: "y", diameter_mm: [80, 120], colours: ["#7a6048", "#94785c"] }`,
);

// ---------------------------------------------------------------- litter

type Part = {
  key: string;
  shape: ScatterSpec["shape"];
  size: V2;
  colours: string[];
  extra?: Partial<ScatterSpec>;
};

registerKind(
  "litter",
  (f, l, ctx) => {
    const what = `litter "${l.id}"`;
    const soil = obj(l.soil);
    const total = num(l.cover, 0.85, `${what} cover`, 0, 0.99);
    const parts: Part[] = [
      {
        key: "stones",
        shape: "pebble",
        size: [25, 60],
        colours: ["#5e574c", "#6d665a", "#4f4a42"],
        extra: {
          rest: "top",
          sink_mm: 3,
          width: [0.6, 0.9],
          roughness: [0.85, 0.95],
        },
      },
      {
        key: "twigs",
        shape: "twig",
        size: [60, 220],
        colours: ["#3e2c1e", "#5a4130", "#6b513b"],
        extra: { tilt: 4 },
      },
      {
        key: "needles",
        shape: "needle",
        size: [20, 45],
        colours: ["#6b4a2a", "#8a6238", "#5b3d22"],
      },
      {
        key: "leaves",
        shape: "leaf",
        size: [40, 90],
        colours: [
          "#4a3524",
          "#6a4428",
          "#8a5a30",
          "#6b5a42",
          "#9a7038",
          "#57442f",
        ],
        extra: { tilt: 14, width: [0.3, 0.6] },
      },
    ];
    const shares: Record<string, number> = {
      stones: 0.04,
      twigs: 0.06,
      needles: 0.25,
      leaves: 0.65,
    };
    for (const pt of parts)
      if (l[pt.key] !== undefined) {
        const o = obj(l[pt.key]);
        shares[pt.key] = num(
          o.share,
          shares[pt.key],
          `${what} ${pt.key}.share`,
          0,
          1,
        );
      }
    const sum = Object.values(shares).reduce((a, b) => a + b, 0) || 1;
    // soil: base colour, gentle relief, crumbs
    const sc = stops(soil.colours ?? ["#2f2219", "#4a3626", "#5c4430"], what);
    const sdepth =
      num(soil.depth_mm, 8, `${what} soil.depth_mm`, 0, 200) / 1000;
    const L1 = lattice(f.size, 0.25, 0.25, 0),
      L2 = lattice(f.size, 0.012, 0.012, 0);
    const p = newProposal(f);
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const fx = (x + 0.5) / f.w,
          fy = (y + 0.5) / f.h;
        const big = lnoise(L1, fx, fy, ctx.seed, 4);
        const crumb = lnoise(L2, fx, fy, ctx.seed + 3, 2);
        p.height[i] = sdepth * (0.5 * big + 0.12 * crumb);
        p.colour.set(ramp(sc, clamp01(0.5 + 0.6 * big + 0.25 * crumb)), i * 3);
        p.rough[i] = 0.95;
        p.cover[i] = 1;
      }
    combine(f, p, "add", 1, null);
    // bare patches: litter thinner where a slow noise is low
    const patch = obj(l.patches);
    const pmask = ctx.maskAt(
      {
        noise: {
          scale_mm: num(
            patch.scale_mm,
            280,
            `${what} patches.scale_mm`,
            10,
            10000,
          ),
          from: num(patch.from, 0.08, "patches.from", 0, 1),
          to: num(patch.to, 0.5, "patches.to", 0, 1),
        },
      },
      ctx.seed + 5,
    );
    if (ctx.mask)
      for (let i = 0; i < pmask.length; i++) pmask[i] *= ctx.mask[i];
    const cover = new Float32Array(f.w * f.h);
    const lines: string[] = [];
    const lambda = -Math.log(1 - total);
    // order: stones, twigs, needles, leaves, then a few needles over the leaves
    const order = [...parts, { ...parts[2], key: "needles over" }];
    for (const pt of order) {
      const base = pt.key === "needles over" ? "needles" : pt.key;
      const share =
        (shares[base] / sum) *
        (pt.key === "needles over" ? 0.25 : pt.key === "needles" ? 0.75 : 1);
      if (share <= 0) continue;
      const o = obj(l[base]);
      const spec: ScatterSpec = {
        shape: pt.shape,
        cover: 1 - Math.exp(-lambda * share),
        size_mm: (o.size_mm as V2) ?? pt.size,
        colours: (o.colours as string[]) ?? pt.colours,
        vary: 0.15,
        roughness: [0.75, 0.9],
        ...pt.extra,
        ...(o.width !== undefined ? { width: o.width as V2 } : {}),
      };
      const out = scatterShapes(
        f,
        spec,
        ctx.seed + lines.length * 31 + 7,
        base === "stones" ? ctx.mask : pmask,
        `${what} ${pt.key}`,
      );
      for (let i = 0; i < cover.length; i++)
        cover[i] = Math.max(cover[i], out.cover[i]);
      lines.push(`${pt.key} ${out.placed}`);
    }
    return {
      line: `soil with ${fmm(sdepth)} relief; ${lines.join(", ")} (shares stones ${shares.stones}, twigs ${shares.twigs}, needles ${shares.needles}, leaves ${shares.leaves} of ${Math.round(total * 100)} % cover, thinner in patches)`,
      cover,
    };
  },
  `{ id: "floor", kind: "litter", cover: 0.85, leaves: { share: 0.6, size_mm: [40, 90] }, needles: { share: 0.25 }, twigs: { share: 0.08 }, stones: { share: 0.04 } }`,
);

// ---------------------------------------------------------------- pebble bed

// A pebble bed: sand with grains, and separate rounded stones of clearly different sizes and tones
// (many small, few large) kept apart by a gap so sand shows between them, each sunk a little into
// the sand with a contact shadow round it. `wet` darkens the low share and gives it a water film
// whose gloss varies (never one even shine); stone tops above it stay dry.
registerKind(
  "pebbles",
  (f, l, ctx) => {
    const what = `pebbles "${l.id}"`;
    const sc = stops(l.bed_colours ?? ["#5f574a", "#7a705f", "#8c8270"], what);
    const Lg = lattice(f.size, 0.004, 0.004, 0);
    const Lb = lattice(f.size, 0.18, 0.18, 0);
    const blotch = noiseField(f, Lb, ctx.seed + 1, 3);
    const p = newProposal(f);
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const g = lnoise(Lg, (x + 0.5) / f.w, (y + 0.5) / f.h, ctx.seed, 1);
        const grain = hash01(x, y, 5, ctx.seed);
        p.height[i] = 0.0006 * g + 0.002 * blotch[i] + 0.0003 * grain;
        p.colour.set(
          ramp(
            sc,
            clamp01(0.5 + 0.35 * g + 0.35 * blotch[i] + 0.25 * (grain - 0.5)),
          ),
          i * 3,
        );
        p.rough[i] = 0.92;
        p.cover[i] = 1;
      }
    combine(f, p, "add", 1, ctx.mask);
    const size = range(l.size_mm, [15, 70], `${what} size_mm`);
    const cols = (l.colours as string[]) ?? [
      "#7d776c",
      "#9a9283",
      "#6a5f52",
      "#a89c88",
      "#565350",
    ];
    const total = num(l.cover, 0.6, `${what} cover`, 0, 0.95);
    const gap = num(
      l.gap_mm,
      Math.max(1.5, size[0] * 0.12),
      `${what} gap_mm`,
      0,
      500,
    );
    const out = scatterShapes(
      f,
      {
        shape: "pebble",
        // try well over the cover: kept apart, many do not fit
        cover: Math.min(0.99, 1 - Math.pow(1 - total, 2.2)),
        size_mm: size,
        size_bias: num(l.size_bias, 2.2, `${what} size_bias`, 0.2, 5),
        apart_mm: gap,
        colours: cols,
        vary: num(l.vary, 0.22, `${what} vary`, 0, 1),
        roughness: [0.6, 0.85],
        rest: "ground",
        level_mm: 0,
        width: [0.62, 0.95],
        sink_mm: num(l.sink_mm, size[0] * 0.15, `${what} sink_mm`, 0, 200),
        shadow: { strength: 0.55 },
      },
      ctx.seed + 13,
      ctx.mask,
      what,
    );
    const cover = out.cover;
    // wet: below a stated share of the height, darker, with a water film of varied gloss
    const wet = l.wet === undefined ? null : obj(l.wet);
    let wl = "";
    if (wet) {
      const share = num(wet.share, 0.4, `${what} wet.share`, 0, 1);
      const sorted = Float32Array.from(f.height).sort();
      const level = sorted[Math.floor(share * (sorted.length - 1))];
      const soft = num(wet.edge_mm, 3, `${what} wet.edge_mm`, 0, 200) / 1000;
      const gl = noiseField(
        f,
        lattice(f.size, 0.09, 0.09, 0),
        ctx.seed + 21,
        3,
      );
      for (let i = 0; i < f.height.length; i++) {
        const k = 1 - smooth(level - soft, level + soft, f.height[i]);
        if (k <= 0) continue;
        f.colour[i * 3] *= 1 - 0.34 * k;
        f.colour[i * 3 + 1] *= 1 - 0.3 * k;
        f.colour[i * 3 + 2] *= 1 - 0.26 * k;
        const film = 0.2 + 0.22 * (0.5 + 0.5 * gl[i]);
        f.rough[i] += (film - f.rough[i]) * k;
      }
      wl = `; wet below ${fmm(level)} (the lowest ${Math.round(share * 100)} %), darker, a film of roughness 0.2 to 0.42`;
    }
    return {
      line: `${out.placed} pebbles ${size[0]} to ${size[1]} mm (many small, few large) kept ${gap} mm apart on sand, each its own tone, sunk and shadowed${wl}`,
      cover,
    };
  },
  `{ id: "bed", kind: "pebbles", size_mm: [15, 70], cover: 0.6, gap_mm: 3, colours: ["#7d776c", "#9a9283", "#6a5f52"], bed_colours: ["#6a604e", "#8a7e66"], wet: { share: 0.4 } }`,
);
// ---------------------------------------------------------------- moss

// Moss: a fibrous mat. Cushions (soft domes centimetres to decimetres across) carry clumps (a few
// millimetres), and each clump is a tuft of short strands standing up, leaning its own way: the
// tips catch the light, the gaps between clumps and cushions fall dark. Bare ground shows where the
// cover runs out. Repeats on the tile.
registerKind(
  "moss",
  (f, l, ctx) => {
    const what = `moss "${l.id}"`;
    const cush = mmr(l.cushion_mm, [40, 160], `${what} cushion_mm`);
    const hgt = num(l.height_mm, 18, `${what} height_mm`, 1, 200) / 1000;
    const clump = num(l.clump_mm, 6, `${what} clump_mm`, 0.5, 100) / 1000;
    const fib = mmr(l.fibre_mm, [3, 7], `${what} fibre_mm`);
    const cols = (l.colours as string[]) ?? [
      "#3d5a1f",
      "#56762a",
      "#6f8f34",
      "#8aa63f",
    ];
    const st = stops(cols, what);
    const tips = l.tips !== undefined ? stops(l.tips, `${what} tips`)[0] : null;
    const total = num(l.cover, 0.9, `${what} cover`, 0, 1);
    const texel = Math.max(f.tx, f.ty);
    const meanC = (cush[0] + cush[1]) / 2;
    const Lc = lattice(f.size, meanC, meanC, 0);
    const Lk = lattice(
      f.size,
      Math.max(clump, texel * 2.5),
      Math.max(clump, texel * 2.5),
      0,
    );
    const fl = (fib[0] + fib[1]) / 2;
    // strands: fine noise long along a lean, at three held directions; each clump takes one
    const Ls = [0, 60, 120].map((a) =>
      lattice(
        f.size,
        Math.max(fl, texel * 3),
        Math.max(fl * 0.25, texel * 0.9),
        a,
      ),
    );
    const big = noiseField(
      f,
      lattice(f.size, meanC * 2.5, meanC * 2.5, 0),
      ctx.seed + 3,
      2,
    );
    const coverN = noiseField(
      f,
      lattice(f.size, meanC * 1.6, meanC * 1.6, 0),
      ctx.seed + 5,
      3,
    );
    // the cover threshold: the stated share of the noise lies above it
    const sorted = Float32Array.from(coverN).sort();
    const thr =
      total >= 1
        ? -Infinity
        : sorted[Math.floor((1 - total) * (sorted.length - 1))];
    const soft = 0.12;
    // cushions: soft domes rising from their borders, each its own height; smooth, so worked out
    // on a coarse grid (8 samples a cushion) and read back bilinearly
    const cw = Math.min(f.w, Math.ceil((f.size[0] / meanC) * 8)),
      chh = Math.min(f.h, Math.ceil((f.size[1] / meanC) * 8));
    const cushC = new Float32Array(cw * chh);
    for (let y = 0; y < chh; y++)
      for (let x = 0; x < cw; x++) {
        const c = cellsAt(
          Lc,
          f.size,
          (x + 0.5) / cw,
          (y + 0.5) / chh,
          ctx.seed,
          0.9,
        );
        // round domes from the cushion centre, soft valleys where they meet
        // (one height for all, so neighbours meet without a step)
        const d = Math.pow(clamp01(1 - (c.f1 / 0.85) ** 2), 0.6);
        cushC[y * cw + x] = d;
      }
    const p = newProposal(f);
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const fx = (x + 0.5) / f.w,
          fy = (y + 0.5) / f.h;
        if (ctx.mask && ctx.mask[i] <= 0) continue;
        const sx = fx * cw - 0.5,
          sy = fy * chh - 0.5;
        const dk = sampleWrap(cushC, cw, chh, sx, sy);
        const k = cellsAt(Lk, f.size, fx, fy, ctx.seed + 1, 0.8, 1);
        const kid = k.id;
        const tuft = smooth(0, clump * 0.5, k.border);
        const s = lnoise(Ls[kid % 3], fx, fy, ctx.seed + 7 + (kid % 3), 1);
        const strand = Math.max(0, s) * (0.4 + 0.6 * tuft);
        const tipK = ((kid >>> 8) & 255) / 255;
        let cov = total >= 1 ? 1 : smooth(thr - soft, thr + soft, coverN[i]);
        // the edge of the mat thins: cushions sink and clumps part
        const hm =
          hgt * (dk * (0.75 + 0.25 * big[i])) * Math.sqrt(cov) +
          Math.min(hgt * 0.3, fl * 0.5) * (0.6 * tuft + 0.4 * strand);
        p.height[i] = hm;
        // colour by where in the mat: hollows and gaps dark, cushion tops and strand tips light
        const lv = clamp01(
          0.15 +
            0.45 * dk +
            0.3 * tuft * strand +
            0.2 * tipK * tuft -
            0.25 * (1 - tuft),
        );
        const col = ramp(st, lv);
        if (tips) {
          const tk = smooth(0.55, 0.95, lv) * (0.4 + 0.6 * tipK);
          for (let j = 0; j < 3; j++) col[j] += (tips[j] - col[j]) * tk * 0.6;
        }
        p.colour.set(col, i * 3);
        p.rough[i] = 0.86 + 0.1 * (1 - tuft);
        if (cov < 1e-3) cov = 0;
        p.cover[i] = cov;
      }
    const cover = combine(f, p, l.mode ?? "add", l.opacity ?? 1, ctx.mask);
    return {
      line: `cushions about ${fmm(Lc.heldAlong)} across, up to ${fmm(hgt)} high; clumps ${fmm(Lk.heldAlong)} of fibres ${fmm(fl)} long standing up, leaning three ways; ${Math.round(total * 100)} % covered, bare between`,
      cover,
    };
  },
  `{ id: "moss", kind: "moss", cushion_mm: [40, 160], height_mm: 18, clump_mm: 6, fibre_mm: [3, 7], cover: 0.9, colours: ["#2a3c14", "#3d5a1f", "#56762a", "#6f8f34"], tips: "#a0a848" }`,
);
// ---------------------------------------------------------------- mud

registerKind(
  "mud",
  (f, l, ctx) => {
    const what = `mud "${l.id}"`;
    const st = stops(l.colours ?? ["#3a2a1e", "#4f3a28", "#5e4632"], what);
    const relief = num(l.relief_mm, 30, `${what} relief_mm`, 0, 500) / 1000;
    const scale = num(l.scale_mm, 400, `${what} scale_mm`, 20, 10000) / 1000;
    const pud = obj(l.puddles);
    const share = num(pud.share, 0.25, `${what} puddles.share`, 0, 0.9);
    const edge =
      num(pud.edge_mm, 40, `${what} puddles.edge_mm`, 0, 1000) / 1000;
    const water = stops(pud.colour ?? "#2a2018", what)[0];
    const L1 = lattice(f.size, scale, scale, 0),
      L2 = lattice(f.size, scale / 12, scale / 12, 0),
      L3 = lattice(f.size, 0.004, 0.004, 0);
    const p = newProposal(f);
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const fx = (x + 0.5) / f.w,
          fy = (y + 0.5) / f.h;
        const big = lnoise(L1, fx, fy, ctx.seed, 4, 0.45);
        const mid = lnoise(L2, fx, fy, ctx.seed + 1, 2);
        const fine = lnoise(L3, fx, fy, ctx.seed + 2, 1);
        p.height[i] = relief * (0.5 * big + 0.08 * mid) + 0.0004 * fine;
        p.colour.set(ramp(st, clamp01(0.5 + 0.6 * big + 0.2 * mid)), i * 3);
        p.rough[i] = 0.88;
        p.cover[i] = 1;
      }
    combine(f, p, "add", 1, ctx.mask);
    const sorted = Float32Array.from(f.height).sort();
    const level = sorted[Math.floor(share * (sorted.length - 1))];
    const cover = new Float32Array(f.w * f.h);
    for (let i = 0; i < f.height.length; i++) {
      const hh = f.height[i];
      // wet band above the waterline: darker, roughness falling toward the water
      const wetK = 1 - smooth(level, level + edge, hh);
      const k = ctx.mask ? ctx.mask[i] : 1;
      if (hh < level) {
        const deep = smooth(0, Math.max(1e-4, edge * 0.4), level - hh);
        const c = [water[0], water[1], water[2]];
        for (let j = 0; j < 3; j++)
          f.colour[i * 3 + j] +=
            (c[j] * (1 - 0.25 * deep) - f.colour[i * 3 + j]) *
            k *
            (0.6 + 0.4 * deep);
        f.height[i] += (level - hh) * k;
        f.rough[i] += (0.04 - f.rough[i]) * k;
        cover[i] = k;
      } else if (wetK > 0) {
        for (let j = 0; j < 3; j++) f.colour[i * 3 + j] *= 1 - 0.35 * wetK * k;
        f.rough[i] += (0.25 - f.rough[i]) * wetK * k;
      }
    }
    return {
      line: `mud ${fmm(relief)} relief over ${fmm(L1.heldAlong)}; puddles in the lowest ${Math.round(share * 100)} % (water flat at ${fmm(level)}, roughness 0.04), wet band ${fmm(edge)} above them, roughness falling to 0.25`,
      cover,
    };
  },
  `{ id: "mud", kind: "mud", relief_mm: 30, scale_mm: 400, colours: ["#3a2a1e", "#5e4632"], puddles: { share: 0.25, edge_mm: 40 } }`,
);

// ---------------------------------------------------------------- thatch

// Thatch: courses of straw bundles laid across the tile (x), each course a wedge that rises toward
// its butt ends, which lie over the course below in a ragged line. Bundles are soft round bulges
// across; straws are stripes along the slope (y), each its own tone and length, drawn
// anti-aliased per texel (no stamped strokes). Butt ends are darker; each course weathers greyer
// toward its exposed lower part. Repeats on the tile.
registerKind(
  "thatch",
  (f, l, ctx) => {
    const what = `thatch "${l.id}"`;
    const course = num(l.course_mm, 140, `${what} course_mm`, 10, 2000) / 1000;
    const len = mmr(l.length_mm, [200, 320], `${what} length_mm`);
    const wid = mmr(l.width_mm, [3, 5], `${what} width_mm`);
    const rise = num(l.rise_mm, 30, `${what} rise_mm`, 0, 500) / 1000;
    const rag = num(l.ragged_mm, 40, `${what} ragged_mm`, 0, 500) / 1000;
    const bundle = mmr(l.bundle_mm, [50, 90], `${what} bundle_mm`);
    const st = stops(
      l.colours ?? ["#8a7444", "#a68c52", "#c2a868", "#6e5a34"],
      what,
    );
    const age = l.age !== undefined ? stops(l.age, `${what} age`)[0] : null;
    const ageShare = num(l.age_share, age ? 0.5 : 0, `${what} age_share`, 0, 1);
    const lean = num(l.lean_deg, 5, `${what} lean_deg`, 0, 45);
    if (len[1] > f.size[1] / 2)
      throw new Error(
        `${what}: straw ${len[1] * 1000} mm is over half the tile height; make the tile taller`,
      );
    const n = Math.max(1, Math.round(f.size[1] / course));
    const held = f.size[1] / n;
    const texel = Math.max(f.tx, f.ty);
    const meanW = (wid[0] + wid[1]) / 2;
    const look = l.look ?? "bundles";
    if (look !== "bundles" && look !== "straw")
      throw new Error(`${what}: look must be "straw" or "bundles"`);
    if (look === "straw")
      return strawThatch(f, l, ctx.seed, ctx.mask, {
        n,
        held,
        len,
        wid,
        rise,
        rag,
        st,
        age,
        ageShare,
        lean,
        what,
      });
    // straws across: a whole number across the tile so it repeats
    const ns = Math.max(4, Math.round(f.size[0] / meanW));
    const sw = f.size[0] / ns;
    const meanB = (bundle[0] + bundle[1]) / 2;
    const nb = Math.max(1, Math.round(f.size[0] / meanB));
    const bw = f.size[0] / nb;
    const tanL = Math.tan((lean * Math.PI) / 180);
    // straw stripes narrower than about two texels fade to their mean (no moire)
    const fine = smooth(1.2, 2.5, sw / texel);
    const p = newProposal(f);
    const S = ctx.seed;
    /** One course's straw at (x, y): present, height, tone. y measured from the course's line. */
    const strawOf = (c: number, x: number, y: number) => {
      const cw = ((c % n) + n) % n;
      // the course is shifted across by its own offset; straws lean a little, each its own way
      const off = hash01(cw, 0, 1, S) * f.size[0];
      const xs0 = wrapf(x + off, f.size[0]);
      const k0 = Math.floor(xs0 / sw);
      const lk = (hash01(cw, ((k0 % ns) + ns) % ns, 2, S) - 0.5) * 2 * tanL;
      const xs = wrapf(xs0 + lk * y, f.size[0]);
      const k = Math.floor(xs / sw) % ns;
      const fr = xs / sw - Math.floor(xs / sw);
      const h1 = hash01(cw, k, 3, S),
        h2 = hash01(cw, k, 4, S),
        h3 = hash01(cw, k, 5, S);
      // this straw's butt: the course end, ragged straw by straw (and bundle by bundle)
      const bi = Math.floor(wrapf(x + off * 0.37, f.size[0]) / bw) % nb;
      const bRag = (hash01(cw, bi, 6, S) - 0.5) * rag;
      const butt = held * 1.12 + bRag + (h1 - 0.5) * rag;
      const L = len[0] + (len[1] - len[0]) * h2;
      const top = butt - L;
      if (y > butt || y < top - held) return null;
      // anti-aliased end: the straw fades over a texel at its butt
      const endA = clamp01((butt - y) / texel + 0.5);
      const t = clamp01((y - top) / (butt - top)); // 0 at its upper end, 1 at the butt
      const across = Math.sin(Math.PI * fr);
      const bx = wrapf(x + off * 0.37, f.size[0]) / bw;
      const bulge = Math.sin(Math.PI * (bx - Math.floor(bx)));
      return { endA, t, across, bulge, h1, h3, butt };
    };
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const X = (x + 0.5) * f.tx,
          Y = (y + 0.5) * f.ty;
        const c0 = Math.floor(Y / held);
        // this course, then the butts of the course above hanging over it (soft by their ends)
        const look = (c: number) => {
          const s = strawOf(c, X, Y - c * held);
          if (!s) return null;
          const hh =
            rise * s.t +
            rise * 0.25 * s.bulge +
            meanW * 0.35 * (fine * s.across + (1 - fine) * 0.64);
          const tone = 0.82 + 0.3 * s.h3;
          const cc = ramp(st, s.h1);
          // butt ends darker; strands shaded across; weathered greyer low on the course
          const butt = smooth(0.82, 1, s.t);
          const shade =
            (0.8 + 0.2 * (fine * s.across + (1 - fine) * 0.64)) *
            (1 - 0.35 * butt) *
            (0.88 + 0.12 * s.bulge);
          const ag = ageShare * smooth(0.3, 1, s.t);
          const v: [number, number, number] = [0, 0, 0];
          for (let j = 0; j < 3; j++) {
            let cj = cc[j] * tone * shade;
            if (age) cj += (age[j] * tone * shade - cj) * ag;
            v[j] = cj;
          }
          return { hh, v, k: s.endA };
        };
        const lo = look(c0),
          up = look(c0 - 1);
        let best = lo ? lo.hh : 0;
        let col: [number, number, number] = lo
          ? [
              lo.v[0] * lo.k + 0.12 * (1 - lo.k),
              lo.v[1] * lo.k + 0.1 * (1 - lo.k),
              lo.v[2] * lo.k + 0.07 * (1 - lo.k),
            ]
          : [0.12, 0.1, 0.07];
        if (up && up.k > 0) {
          for (let j = 0; j < 3; j++) col[j] += (up.v[j] - col[j]) * up.k;
          best += (Math.max(best, up.hh) - best) * up.k;
        }
        p.height[i] = best;
        p.colour[i * 3] = col[0];
        p.colour[i * 3 + 1] = col[1];
        p.colour[i * 3 + 2] = col[2];
        p.rough[i] = 0.85;
        p.cover[i] = 1;
      }
    const cover = combine(f, p, l.mode ?? "add", l.opacity ?? 1, ctx.mask);
    return {
      line: `${n} courses ${fmm(held)} apart, bundles ${fmm(bw)} across, ${ns} straws a course ${fmm(sw)} wide${fine < 1 ? ` (stripes faded to ${Math.round(fine * 100)} %: under 2.5 texels)` : ""}, ${fmm(len[0])} to ${fmm(len[1])} long, leaning up to ${lean} deg; butts rise ${fmm(rise)} over the course below, ragged over ${fmm(rag)}; drawn per texel, anti-aliased`,
      cover,
    };
  },
  `{ id: "roof", kind: "thatch", look: "straw", course_mm: 140, length_mm: [200, 320], width_mm: [3, 5], rise_mm: 12, ragged_mm: 60, colours: ["#8a7444", "#a68c52", "#c2a868"], age: "#5a564c", age_share: 0.5 }`,
);

/**
 * Thatch as straw: long thin stems laid down the slope (y) in thick overlapping courses. Each
 * course is three sheets of stems, each stem its own place, lean, bow, length and tone; the stems
 * of a sheet lie over those of the sheet under it, so gaps show stems below and the shadow between.
 * A course ends where its stems end, each at its own length: a soft ragged lower edge over the
 * course below, with a slow wave along it, never a stepped line. Repeats on the tile.
 */
function strawThatch(
  f: TileField,
  l: Record<string, unknown>,
  seed: number,
  mask: Float32Array | null,
  o: {
    n: number;
    held: number;
    len: V2;
    wid: V2;
    rise: number;
    rag: number;
    st: [number, number, number][];
    age: [number, number, number] | null;
    ageShare: number;
    lean: number;
    what: string;
  },
) {
  const { n, held, len, wid, rise, rag, st, age, ageShare } = o;
  const SX = f.size[0];
  const texel = Math.max(f.tx, f.ty);
  const meanW = (wid[0] + wid[1]) / 2;
  // stems a sheet: a whole number across the tile, about 1.4 widths apart (sheets offset)
  const ns = Math.max(4, Math.round(SX / (meanW * 1.4)));
  const sp = SX / ns;
  const tanL = Math.tan((o.lean * Math.PI) / 180);
  const SHEETS = 3;
  // stems narrower than about two texels fade into streaks
  const fine = smooth(1.0, 2.2, meanW / texel);
  const edgeWave = noiseField(
    f,
    lattice(f.size, Math.max(SX / 6, 0.12), held, 0),
    seed + 3,
    2,
  );
  const p = newProposal(f);
  type Hit = { h: number; v: [number, number, number]; a: number };
  const stem = (
    c: number,
    s: number,
    X: number,
    y: number,
    ew: number,
  ): Hit | null => {
    const cw = ((c % n) + n) % n;
    const off = hash01(cw, s, 1, seed) * SX;
    const xs = wrapf(X + off, SX);
    const k0 = Math.floor(xs / sp);
    let best: Hit | null = null;
    for (let dk = -1; dk <= 1; dk++) {
      const k = (((k0 + dk) % ns) + ns) % ns;
      const h1 = hash01(cw, k, 2 + s * 8, seed),
        h2 = hash01(cw, k, 3 + s * 8, seed),
        h3 = hash01(cw, k, 4 + s * 8, seed),
        h4 = hash01(cw, k, 5 + s * 8, seed);
      // its lower end: the course line, the slow wave along it, and its own length
      const butt = held * 1.15 + ew * rag * 0.5 + (h1 - 0.5) * rag;
      const L = len[0] + (len[1] - len[0]) * h2;
      const top = butt - L;
      if (y > butt + texel || y < top) continue;
      const t = clamp01((y - top) / L); // 0 at its upper end, 1 at its lower end
      // its centre line: placed, leaning and bowing a little
      const cx =
        (k0 + dk + 0.5 + (h3 - 0.5) * 0.8) * sp +
        (h4 - 0.5) * 2 * tanL * (y - top) +
        Math.sin(t * Math.PI) * (h1 - 0.5) * meanW * 1.5;
      const w =
        (wid[0] + (wid[1] - wid[0]) * h3) * (1 - 0.55 * smooth(0.75, 1, t));
      const dx = Math.abs(xs - cx) / (w / 2);
      if (dx >= 1.3) continue;
      const cov =
        (1 - smooth(1 - texel / w, 1 + texel / w, dx)) *
        clamp01((butt - y) / texel + 0.5);
      if (cov <= 0) continue;
      const round = Math.sqrt(clamp01(1 - dx * dx));
      const hh = (s / SHEETS) * meanW * 1.2 + rise * t + w * 0.45 * round;
      if (best && best.h >= hh) continue;
      const cc = ramp(st, h2 * 0.6 + h4 * 0.4);
      const shade =
        (0.72 + 0.28 * (fine * round + (1 - fine) * 0.7)) *
        (0.9 + 0.1 * (s / (SHEETS - 1)));
      const ag = ageShare * smooth(0.4, 1, t) * (0.6 + 0.4 * h1);
      const v: [number, number, number] = [0, 0, 0];
      for (let j = 0; j < 3; j++) {
        let cj = cc[j] * shade;
        if (age) cj += (age[j] * shade - cj) * ag;
        v[j] = cj;
      }
      best = { h: hh, v, a: cov };
    }
    return best;
  };
  const gap = st[0].map((v) => v * 0.3) as [number, number, number];
  for (let y = 0; y < f.h; y++)
    for (let x = 0; x < f.w; x++) {
      const i = y * f.w + x;
      const X = (x + 0.5) * f.tx,
        Y = (y + 0.5) * f.ty;
      const c0 = Math.floor(Y / held);
      let h = 0;
      let col: [number, number, number] = [gap[0], gap[1], gap[2]];
      // this course's sheets from the bottom up, then the course above's ends over them
      for (const c of [c0, c0 - 1]) {
        const yy = Y - c * held;
        const base = c === c0 ? 0 : rise * 0.3;
        for (let s = 0; s < SHEETS; s++) {
          const hit = stem(c, s, X, yy, edgeWave[i]);
          if (!hit) continue;
          const hh = hit.h + base;
          if (hh < h - 1e-6 && c === c0) continue;
          const k = hit.a;
          for (let j = 0; j < 3; j++) col[j] += (hit.v[j] - col[j]) * k;
          h += (Math.max(h, hh) - h) * k;
        }
      }
      p.height[i] = h;
      p.colour[i * 3] = col[0];
      p.colour[i * 3 + 1] = col[1];
      p.colour[i * 3 + 2] = col[2];
      p.rough[i] = 0.88;
      p.cover[i] = 1;
    }
  const cover = combine(
    f,
    p,
    (l.mode as "add") ?? "add",
    (l.opacity as number) ?? 1,
    mask,
  );
  return {
    line: `straw: ${n} courses ${fmm(held)} apart, each ${SHEETS} sheets of ${ns} stems ${fmm(wid[0])} to ${fmm(wid[1])} wide${fine < 1 ? ` (faded to streaks ${Math.round(fine * 100)} %: under 2.2 texels)` : ""}, ${fmm(len[0])} to ${fmm(len[1])} long, leaning up to ${o.lean} deg; lower edges ragged over ${fmm(rag)} stem by stem with a slow wave, no steps`,
    cover,
  };
}
// ---------------------------------------------------------------- weave

registerKind(
  "weave",
  (f, l, ctx) => {
    const what = `weave "${l.id}"`;
    const sw = num(l.strand_mm, 12, `${what} strand_mm`, 0.5, 500) / 1000;
    const gap = num(l.gap_mm, 1.5, `${what} gap_mm`, 0, 200) / 1000;
    const pattern = l.pattern ?? "plain";
    if (pattern !== "plain" && pattern !== "twill")
      throw new Error(
        `${what}: pattern "${String(pattern)}" is not "plain" or "twill"`,
      );
    const flat = (l.profile ?? "flat") === "flat";
    const th =
      num(l.thickness_mm, sw * 250, `${what} thickness_mm`, 0.1, 100) / 1000;
    const st = stops(l.colours ?? ["#9c8456", "#b49a64", "#86703f"], what);
    const st2 = l.colours2 !== undefined ? stops(l.colours2, what) : st;
    const period = pattern === "plain" ? 2 : 4;
    const pitch0 = sw + gap;
    const nx = Math.max(
      period,
      Math.round(f.size[0] / pitch0 / period) * period,
    );
    const ny = Math.max(
      period,
      Math.round(f.size[1] / pitch0 / period) * period,
    );
    const px = f.size[0] / nx,
      py = f.size[1] / ny;
    const swx = px - gap,
      swy = py - gap;
    const omega = pattern === "plain" ? Math.PI : Math.PI / 2;
    const phase = (k: number) =>
      pattern === "plain" ? Math.PI * k : (Math.PI / 2) * k + Math.PI / 4;
    const A = th * 0.5;
    // hand-made: each strand its own width, height and slight waviness (whole waves a tile)
    const vary = num(l.vary, 0.5, `${what} vary`, 0, 1);
    const wav = num(l.wave, 0.08, `${what} wave`, 0, 0.5);
    const sv = (k: number, c: number, s: number) =>
      1 + vary * (hash01(k, c, s, ctx.seed) - 0.5) * 2;
    const wave = (k: number, c: number, along: number, size: number) =>
      wav *
      Math.sin(
        2 *
          Math.PI *
          (along / size) *
          (1 + Math.floor(hash01(k, c, 9, ctx.seed) * 3)) +
          hash01(k, c, 10, ctx.seed) * 6.28,
      );
    const p = newProposal(f);
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const X = (x + 0.5) * f.tx,
          Y = (y + 0.5) * f.ty;
        const ci = Math.floor(X / px),
          cj = Math.floor(Y / py);
        // warp strand ci runs along y; weft strand cj along x
        const wci = ((ci % nx) + nx) % nx,
          wcj = ((cj % ny) + ny) % ny;
        const dx = X - (ci + 0.5) * px - swx * wave(wci, 0, Y, f.size[1]),
          dy = Y - (cj + 0.5) * py - swy * wave(wcj, 1, X, f.size[0]);
        const prof = (d: number, w: number) => {
          const q = Math.abs(d) / (w / 2);
          if (q >= 1) return -1;
          return flat
            ? Math.sqrt(Math.max(0, 1 - Math.pow(q, 6)))
            : Math.sqrt(1 - q * q);
        };
        const pw = prof(dx, swx * Math.min(1.08, 0.88 + 0.12 * sv(wci, 0, 7))),
          pf = prof(dy, swy * Math.min(1.08, 0.88 + 0.12 * sv(wcj, 1, 7)));
        const zw =
          A * sv(wci, 0, 8) * Math.cos(omega * (Y / py - 0.5) + phase(ci));
        const zf =
          -A * sv(wcj, 1, 8) * Math.cos(omega * (X / px - 0.5) + phase(cj));
        const hw = pw >= 0 ? zw + th * 0.5 * pw : -Infinity;
        const hf = pf >= 0 ? zf + th * 0.5 * pf : -Infinity;
        let h: number, col: [number, number, number], fib: number;
        if (hw === -Infinity && hf === -Infinity) {
          h = -th;
          col = [0.06, 0.05, 0.04];
          fib = 0;
        } else if (hw >= hf) {
          h = hw;
          const t = hash01(wci, 0, 0, ctx.seed);
          col = ramp(st, t).map(
            (v) =>
              v * (1 + 0.08 * vary * (hash01(wci, 0, 11, ctx.seed) - 0.5) * 2),
          ) as [number, number, number];
          fib =
            0.5 +
            0.5 *
              pnoise(
                dx / (swx * 0.12),
                Y / (sw * 3),
                1 << 16,
                1 << 16,
                ctx.seed + ci,
              );
        } else {
          h = hf;
          const t = hash01(wcj, 1, 0, ctx.seed);
          col = ramp(st2, t).map(
            (v) =>
              v * (1 + 0.08 * vary * (hash01(wcj, 1, 11, ctx.seed) - 0.5) * 2),
          ) as [number, number, number];
          fib =
            0.5 +
            0.5 *
              pnoise(
                X / (sw * 3),
                dy / (swy * 0.12),
                1 << 16,
                1 << 16,
                ctx.seed + 1000 + cj,
              );
        }
        // a strand darkens where it dips under its neighbour
        const shade = clamp01(0.55 + 0.45 * ((h + th) / (2 * th)));
        p.height[i] = h + 0.0003 * fib;
        p.colour[i * 3] = col[0] * shade * (0.9 + 0.1 * fib);
        p.colour[i * 3 + 1] = col[1] * shade * (0.9 + 0.1 * fib);
        p.colour[i * 3 + 2] = col[2] * shade * (0.9 + 0.1 * fib);
        p.rough[i] = 0.75;
        p.cover[i] = 1;
      }
    const cover = combine(f, p, l.mode ?? "add", l.opacity ?? 1, ctx.mask);
    return {
      line: `${pattern} weave, ${nx} x ${ny} strands (${fmm(swx)} wide, ${fmm(gap)} gaps, held so the tile repeats), ${flat ? "flat" : "round"}, ${fmm(th)} thick, passing over and under by ${fmm(2 * A)}`,
      cover,
    };
  },
  `{ id: "mat", kind: "weave", strand_mm: 12, gap_mm: 1.5, pattern: "plain", profile: "flat", thickness_mm: 3, colours: ["#9c8456", "#b49a64"] }`,
);

// ---------------------------------------------------------------- rope

registerKind(
  "rope",
  (f, l, ctx) => {
    const what = `rope "${l.id}"`;
    const N = Math.round(num(l.strands, 3, `${what} strands`, 2, 8));
    const lay = num(l.lay_mm, 60, `${what} lay_mm`, 2, 5000) / 1000;
    const st = stops(l.colours ?? ["#8a7550", "#a38c62", "#73603f"], what);
    const fibre = num(l.fibre_mm, 1.2, `${what} fibre_mm`, 0.1, 50) / 1000;
    // the tile: x along the rope, y round it (its circumference); one strand goes once round per lay
    const k = Math.max(1, Math.round(f.size[0] / lay));
    const circ = f.size[1];
    const strandW = circ / N;
    const depth = strandW * 0.35;
    const kf = Math.max(1, Math.round(circ / fibre / N)); // fibre lines per strand width
    // yarn lines closer than about 2.5 texels would beat in the mips: they fade to their mean
    const yarnPx = strandW / kf / Math.min(f.tx, f.ty) / Math.SQRT2;
    const fine = smooth(1.5, 3, yarnPx);
    const nyarn = N * kf;
    const p = newProposal(f);
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const fx = (x + 0.5) / f.w,
          fy = (y + 0.5) / f.h;
        const s = N * (fy - k * fx);
        const si = Math.floor(s),
          t = s - si;
        const q = 2 * t - 1;
        const bulge = Math.sqrt(Math.max(0, 1 - q * q));
        // yarns inside a strand twist the other way: lines across the strand's own direction
        const yv = nyarn * (fy + 3 * k * fx);
        const yi = Math.floor(yv);
        const yw = ((yi % nyarn) + nyarn) % nyarn;
        // each yarn its own tone; along it, fibres in short lengths of their own lightness
        const ya = Math.sin(Math.PI * (yv - yi));
        const along = (fx * k * 40 + hash01(yw, 0, 1, ctx.seed) * 7) % (k * 40);
        const sj = Math.floor(along);
        const fe = along - sj;
        const e = fe * fe * (3 - 2 * fe);
        const fl0 = hash01(yw, sj % (k * 40), 2, ctx.seed),
          fl1 = hash01(yw, (sj + 1) % (k * 40), 2, ctx.seed);
        const fibreT = fl0 + (fl1 - fl0) * e;
        const yarn =
          fine * (0.55 * ya + 0.45 * fibreT * ya) + (1 - fine) * 0.55;
        const ytone = 1 + 0.1 * fine * (hash01(yw, 0, 3, ctx.seed) - 0.5);
        const c = ramp(st, hash01(((si % N) + N) % N, 0, 0, ctx.seed));
        const sh =
          (0.45 + 0.55 * Math.pow(bulge, 0.7)) * (0.84 + 0.2 * yarn) * ytone;
        p.height[i] = depth * (bulge - 1) - fibre * 0.4 * (1 - yarn);
        p.colour[i * 3] = c[0] * sh;
        p.colour[i * 3 + 1] = c[1] * sh;
        p.colour[i * 3 + 2] = c[2] * sh;
        p.rough[i] = 0.85;
        p.cover[i] = 1;
      }
    const cover = combine(f, p, l.mode ?? "add", l.opacity ?? 1, ctx.mask);
    return {
      line: `${N} strands, lay ${fmm(f.size[0] / k)} (held so the tile repeats, ${k} turns along it), circumference ${fmm(circ)} (rope ${fmm(circ / Math.PI)} thick), strands ${fmm(depth)} proud, yarns every ${fmm(strandW / kf)}`,
      cover,
    };
  },
  `{ id: "rope", kind: "rope", strands: 3, lay_mm: 60, fibre_mm: 1.2, colours: ["#8a7550", "#a38c62"] }`,
);

// ---------------------------------------------------------------- stone

registerKind(
  "stone",
  (f, l, ctx) => {
    const what = `stone "${l.id}"`;
    const st = stops(l.colours ?? ["#6d6a64", "#87837b", "#9d988e"], what);
    const relief = num(l.relief_mm, 25, `${what} relief_mm`, 0, 500) / 1000;
    const scale = num(l.scale_mm, 400, `${what} scale_mm`, 20, 10000) / 1000;
    const crack = obj(l.cracks);
    const cw = Math.max(
      num(crack.width_mm, 3, `${what} cracks.width_mm`, 0, 100) / 1000,
      f.tx * 1.5,
    );
    const cd = num(crack.depth_mm, 6, `${what} cracks.depth_mm`, 0, 200) / 1000;
    const cs =
      num(crack.size_mm, 350, `${what} cracks.size_mm`, 20, 5000) / 1000;
    const L1 = lattice(f.size, scale, scale, 0),
      L2 = lattice(f.size, scale / 8, scale / 8, 0),
      L3 = lattice(f.size, 0.003, 0.003, 0),
      Lc = lattice(f.size, cs, cs * 0.8, num(l.angle, 20, `${what} angle`)),
      Lw = lattice(f.size, scale / 3, scale / 3, 0);
    const p = newProposal(f);
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const fx = (x + 0.5) / f.w,
          fy = (y + 0.5) / f.h;
        const big = lnoise(L1, fx, fy, ctx.seed, 4, 0.5);
        const mid = lnoise(L2, fx, fy, ctx.seed + 1, 3);
        const fine = lnoise(L3, fx, fy, ctx.seed + 2, 1);
        const wv = 0.03 * lnoise(Lw, fx, fy, ctx.seed + 4, 2);
        const c = cellsAt(Lc, f.size, fx + wv, fy - wv, ctx.seed + 3, 0.9);
        const v = 1 - smooth(0, cw / 2 + cw * 0.6, c.border);
        const valleyK = v * v;
        p.height[i] =
          relief * (0.5 * big + 0.15 * mid) - cd * valleyK + 0.0002 * fine;
        const t = clamp01(0.5 + 0.5 * big + 0.3 * mid);
        const col = ramp(st, t);
        const dk = 1 - 0.55 * valleyK;
        p.colour[i * 3] = col[0] * dk * (0.97 + 0.03 * fine);
        p.colour[i * 3 + 1] = col[1] * dk * (0.97 + 0.03 * fine);
        p.colour[i * 3 + 2] = col[2] * dk * (0.97 + 0.03 * fine);
        p.rough[i] = 0.8 + 0.1 * valleyK;
        p.cover[i] = 1;
      }
    const cover = combine(f, p, l.mode ?? "add", l.opacity ?? 1, ctx.mask);
    return {
      line: `rock ${fmm(relief)} relief over ${fmm(L1.heldAlong)}, cracks ${fmm(cw)} wide and ${fmm(cd)} deep about every ${fmm(Lc.heldAlong)}`,
      cover,
    };
  },
  `{ id: "rock", kind: "stone", relief_mm: 25, scale_mm: 400, cracks: { width_mm: 3, depth_mm: 6, size_mm: 350 }, colours: ["#6d6a64", "#9d988e"] }`,
);

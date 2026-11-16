// Wood as a material family, built from statements: growth rings cut by a stated saw cut (flat-sawn
// arches, quarter-sawn straight lines, a peeled round pole with lengthwise fibre, end grain), knots
// with the grain flowing round them, drying checks, tool marks (adze scoops, knife facets, saw
// lines) and carving as stated relief motifs in bands, worn on the high points and dark in the
// recesses. Every part repeats on the tile.
//
//   { id: "post", kind: "wood", cut: "flat", along: "y", rings: { spacing_mm: 5 },
//     knots: { count: 3 }, checks: { count: 4 }, tool: { kind: "adze", size_mm: [90, 40], depth_mm: 2 },
//     carving: { bands: [{ motif: "chevrons", at: 0.5, width_mm: 120, depth_mm: 6, count: 8 }] } }
import {
  blurWrap,
  clamp01,
  hash01,
  lattice,
  noiseField,
  pnoise,
  ramp,
  rng,
  smooth,
  wrapd,
  type Lattice,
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

type O = Record<string, unknown>;
const obj = (v: unknown): O => (v && typeof v === "object" ? (v as O) : {});
/** [along, across] mm (or one number for both) to metres. */
const pair = (v: unknown, def: V2, what: string): V2 => {
  const r = typeof v === "number" ? [v, v] : v === undefined ? def : v;
  if (
    !Array.isArray(r) ||
    r.length !== 2 ||
    !r.every((x) => typeof x === "number" && x > 0)
  )
    throw new Error(
      `${what} must be mm above 0: one number or [along, across]`,
    );
  return [r[0] / 1000, r[1] / 1000];
};
const mmr = (v: unknown, def: V2, what: string): V2 =>
  range(v, def, what).map((x) => x / 1000) as V2;

export const CUTS = ["flat", "quarter", "round", "end"] as const;
export const TOOLS = ["adze", "knife", "saw"] as const;
export const MOTIFS = ["chevrons", "notches", "spirals", "rings"] as const;

interface Knot {
  a: number;
  c: number;
  r: number;
  e: number;
  dark: number;
  check: number;
}
interface Check {
  a: number;
  c: number;
  len: number;
  w: number;
  d: number;
  wob: number;
}

/**
 * The late-wood value of a ring position t (rings counted from the pith): a year is light early
 * wood darkening gradually, then a sharp dark late band, then a sharp return. `late` is the share
 * of the year the late band takes.
 */
export function lateWood(t: number, late: number): number {
  const fr = t - Math.floor(t);
  const rise = smooth(1 - late * 1.6, 1 - late * 0.15, fr);
  const fall = 1 - smooth(0, late * 0.25, fr);
  return Math.max(0.35 * fr * fr + 0.65 * rise * rise, fall);
}

/**
 * The ring position of a flat-sawn face: the rings are cylinders round a pith lying `d` under the
 * face, so the face shows them as nested arches; `dc` is the offset across from the pith.
 */
export const flatRing = (dc: number, d: number) => Math.sqrt(dc * dc + d * d);

registerKind(
  "wood",
  (f, l, ctx) => {
    const what = `wood "${l.id}"`;
    const cut = (l.cut ?? "flat") as string;
    if (!(CUTS as readonly string[]).includes(cut))
      throw new Error(`${what}: cut "${cut}" is not one of ${CUTS.join(", ")}`);
    const along = l.along ?? "x";
    if (along !== "x" && along !== "y")
      throw new Error(`${what}: along must be "x" or "y"`);
    const ax = along === "x";
    const [SA, SC] = ax ? [f.size[0], f.size[1]] : [f.size[1], f.size[0]];
    const ang = ax ? 0 : 90;
    const rg = obj(l.rings);
    const sp0 =
      num(rg.spacing_mm, 5, `${what} rings.spacing_mm`, 0.3, 200) / 1000;
    const vary = num(rg.vary, 0.4, `${what} rings.vary`, 0, 1);
    const lateShare = num(rg.late, 0.3, `${what} rings.late`, 0.05, 0.8);
    const contrast = num(rg.contrast, 0.35, `${what} rings.contrast`, 0, 1);
    const wobble = num(rg.wobble, 0.5, `${what} rings.wobble`, 0, 4);
    const raise =
      num(rg.raise_mm, 0.15, `${what} rings.raise_mm`, 0, 20) / 1000;
    // the figure: one arch system per `figure_mm` across; the pith lies `pith_mm` under the face
    const figW = Math.max(
      SC /
        Math.max(
          1,
          Math.round(
            SC / (num(l.figure_mm, 220, `${what} figure_mm`, 20, 5000) / 1000),
          ),
        ),
      1e-3,
    );
    const pith = mmr(l.pith_mm, [6, 80], `${what} pith_mm`);
    // one dip of the pith every figure_length_mm along (a whole number along the tile)
    const figL =
      SA /
      Math.max(
        1,
        Math.round(
          SA /
            (num(
              l.figure_length_mm,
              1200,
              `${what} figure_length_mm`,
              50,
              50000,
            ) /
              1000),
        ),
      );
    const fib = obj(l.fibre);
    const fibW =
      num(fib.width_mm, 1.2, `${what} fibre.width_mm`, 0.2, 50) / 1000;
    const fibL =
      num(fib.length_mm, 60, `${what} fibre.length_mm`, 2, 2000) / 1000;
    const fibD =
      num(fib.depth_mm, 0.15, `${what} fibre.depth_mm`, 0, 20) / 1000;
    const fibC = num(fib.contrast, 0.12, `${what} fibre.contrast`, 0, 1);
    const st = stops(l.colours ?? ["#c9a87a", "#a9845a", "#7a5634"], what);
    const rough = range(l.roughness, [0.62, 0.8], `${what} roughness`);
    const R = rng(ctx.seed + 3);
    const area = SA * SC;
    // knots
    const kn = obj(l.knots);
    const kCount = Math.round(
      kn.count !== undefined
        ? num(kn.count, 0, `${what} knots.count`, 0, 500)
        : num(kn.density, l.knots ? 2 : 0, `${what} knots.density`, 0, 500) *
            area,
    );
    const kSize = mmr(kn.size_mm, [12, 40], `${what} knots.size_mm`);
    const kCol = stops(kn.colours ?? ["#3a2416", "#5a3a24"], what);
    const knots: Knot[] = [];
    for (let k = 0; k < kCount; k++)
      knots.push({
        a: R() * SA,
        c: R() * SC,
        r: (kSize[0] + (kSize[1] - kSize[0]) * R()) / 2,
        e: cut === "flat" ? 1.4 + 0.8 * R() : cut === "round" ? 1.15 : 2.2,
        dark: R(),
        check: R(),
      });
    // drying checks along the grain
    const ck = obj(l.checks);
    const cCount = Math.round(
      ck.count !== undefined
        ? num(ck.count, 0, `${what} checks.count`, 0, 500)
        : num(ck.density, 0, `${what} checks.density`, 0, 500) * area,
    );
    const cLen = mmr(ck.length_mm, [80, 400], `${what} checks.length_mm`);
    const cW = num(ck.width_mm, 1.6, `${what} checks.width_mm`, 0.2, 50) / 1000;
    const cD = num(ck.depth_mm, 3, `${what} checks.depth_mm`, 0, 100) / 1000;
    const checks: Check[] = [];
    for (let k = 0; k < cCount; k++)
      checks.push({
        a: R() * SA,
        c: R() * SC,
        len: Math.min(SA * 0.9, cLen[0] + (cLen[1] - cLen[0]) * R()),
        w: cW * (0.5 + R()),
        d: cD * (0.6 + 0.4 * R()),
        wob: R() * 100,
      });
    for (const k of knots)
      if (k.check < 0.5 && cut !== "end")
        checks.push({
          a: k.a + k.r * k.e * 1.6,
          c: k.c,
          len: k.r * (4 + 4 * k.check),
          w: cW * 0.8,
          d: cD * 0.7,
          wob: k.check * 100,
        });
    const texel = Math.max(f.tx, f.ty);
    const n = f.w * f.h;
    // smooth fields: ring wobble, year spacing, pith depth, fibre
    const nf = (alongM: number, acrossM: number, s: number, oct = 2) =>
      noiseField(f, lattice(f.size, alongM, acrossM, ang), ctx.seed + s, oct);
    const wob = nf(
      Math.min(SA / 2, 0.6),
      Math.max(sp0 * 12, figW * 0.35),
      5,
      2,
    );
    const yrs = nf(Math.min(SA / 2, 1.2), sp0 * 7, 7, 2);
    const depthN = nf(Math.min(SA / 3, 0.5), figW * 0.8, 11, 2);
    // a pole's loops: long and narrow along the grain
    const loopN =
      cut === "round"
        ? nf(Math.min(SA / 2, 0.6), Math.max(sp0 * 8, 0.025), 31, 2)
        : null;
    const fibre = noiseField(
      f,
      lattice(f.size, fibL, fibW, ang),
      ctx.seed + 13,
      2,
    );
    const fibre2 = noiseField(
      f,
      lattice(f.size, fibL * 3, fibW * 4, ang),
      ctx.seed + 17,
      1,
    );
    // tool marks (worked out first: a peeled pole's rings follow its facets)
    const tool = l.tool
      ? toolMarks(f, obj(l.tool), ang, ctx.seed + 19, what)
      : null;
    // carving
    const carve = l.carving
      ? carving(f, obj(l.carving), ctx.seed + 23, what)
      : null;
    const tArr = new Float32Array(n);
    const kIn = new Float32Array(n);
    const kRing = new Float32Array(n);
    const crack = new Float32Array(n);
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const px = (x + 0.5) * f.tx,
          py = (y + 0.5) * f.ty;
        const A = ax ? px : py;
        let C = ax ? py : px;
        // knots: the grain flows round each (the across coordinate is pushed aside)
        let inK = 0,
          kr = 0;
        for (const k of knots) {
          const da = wrapd(A - k.a, SA),
            dc = wrapd(C - k.c, SC);
          if (Math.abs(da) > k.r * k.e * 6 || Math.abs(dc) > k.r * 5) continue;
          const q = Math.hypot(da / (k.r * k.e), dc / k.r);
          C +=
            Math.sign(dc) *
            k.r *
            1.3 *
            Math.exp(
              -((da / (k.r * k.e * 2.6)) ** 2) - (dc / (k.r * 2.2)) ** 2,
            );
          if (q < 1.15) {
            const v = 1 - smooth(0.92, 1.12, q);
            if (v > inK) {
              inK = v;
              kr = q * (5 + 3 * k.dark);
            }
          }
        }
        kIn[i] = inK;
        kRing[i] = kr;
        // the ring position by the cut
        const yr = vary * 1.6 * yrs[i];
        let r: number;
        if (cut === "flat") {
          const s = Math.sin((Math.PI * C) / figW);
          const dc = (figW / Math.PI) * s;
          // the pith dips toward the face and away along the grain: arches open one way, then the other
          const ph = Math.sin(2 * Math.PI * (A / figL + 0.35 * depthN[i]));
          const d =
            pith[0] +
            (pith[1] - pith[0]) * clamp01(0.5 + 0.5 * ph + 0.08 * wob[i]);
          r = flatRing(dc, d);
        } else if (cut === "quarter") r = C;
        else if (cut === "round") {
          // a peeled pole: the face is a little under the round surface where the knife took it,
          // so rings show as long loops along the facets
          r =
            sp0 * 1.5 +
            (tool ? -tool.height[i] * 2.5 : 0) +
            sp0 * 2.5 * loopN![i];
        } else {
          // end grain: rings round a centre once a figure, both ways
          const sx = (figW / Math.PI) * Math.sin((Math.PI * A) / figW);
          const sy = (figW / Math.PI) * Math.sin((Math.PI * C) / figW);
          r = Math.hypot(sx, sy);
        }
        r += wobble * sp0 * 0.6 * wob[i];
        // wide and narrow years: a function of the ring itself (its distance from the pith)
        const yv =
          cut === "quarter"
            ? yr
            : vary *
              1.6 *
              pnoise(r / (sp0 * 6), 0.37, 65536, 65536, ctx.seed + 29);
        tArr[i] = r / sp0 + yv;
        // drying checks: thin tapering splits along the grain (on end grain: radial)
        let cr = 0;
        for (const c of checks) {
          const da = wrapd(A - c.a, SA);
          if (Math.abs(da) > c.len / 2) continue;
          const taper = 1 - ((2 * da) / c.len) ** 2;
          const line = c.c + c.w * 1.5 * Math.sin(da / (c.len * 0.18) + c.wob);
          const dc = Math.abs(wrapd(C - line, SC));
          const half = Math.max(c.w * taper * 0.5, texel * 0.35);
          if (dc < half + texel) {
            const g =
              (1 - smooth(half * 0.3, half + texel, dc)) * Math.sqrt(taper);
            if (g > cr) cr = g;
          }
        }
        crack[i] = cr;
      }
    // fade the rings where they come closer than about two texels (they would alias)
    const p = newProposal(f);
    let fadeMin = 1;
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const ix = y * f.w + ((x + 1) % f.w),
          iy = ((y + 1) % f.h) * f.w + x;
        const g = Math.max(
          Math.abs(tArr[ix] - tArr[i]),
          Math.abs(tArr[iy] - tArr[i]),
        );
        const aa = 1 - smooth(0.22, 0.5, g);
        if (aa < fadeMin) fadeMin = aa;
        // some years show strongly, some faintly
        const yk =
          0.45 + 0.55 * hash01(Math.floor(tArr[i]) & 0xffff, 0, 5, ctx.seed);
        const lw =
          (0.4 + (lateWood(tArr[i], lateShare) - 0.4) * yk) * aa +
          (1 - aa) * 0.4;
        const fb = fibre[i] * 0.7 + fibre2[i] * 0.3;
        const tone = clamp01(0.5 * contrast * 2 * (lw - 0.4) + 0.5 + fibC * fb);
        let col = ramp(st, tone);
        let h = raise * (lw - 0.4) + fibD * fb;
        // knot: dark, its own tight rings, a darker rim
        if (kIn[i] > 0) {
          const kr = kRing[i];
          const fr = kr - Math.floor(kr);
          const kc = ramp(kCol, 0.5 + 0.5 * Math.cos(2 * Math.PI * fr));
          const k = kIn[i];
          col = [0, 1, 2].map((j) => col[j] + (kc[j] - col[j]) * k) as [
            number,
            number,
            number,
          ];
          h += 0.0004 * k;
        }
        // a check: dark and cut down
        if (crack[i] > 0) {
          const c = crack[i];
          col = col.map((v) => v * (1 - 0.7 * c)) as [number, number, number];
          h -= cD * c;
        }
        p.colour.set(col, i * 3);
        p.height[i] = h;
        p.rough[i] = rough[0] + (rough[1] - rough[0]) * clamp01(0.5 + 0.5 * fb);
        p.cover[i] = 1;
      }
    if (tool) for (let i = 0; i < n; i++) p.height[i] += tool.height[i];
    if (carve) {
      for (let i = 0; i < n; i++) {
        p.height[i] -= carve.depth[i];
      }
    }
    // worn high points lighter and smoother; recesses darker (and painted where stated)
    const wear = num(l.wear, carve || tool ? 0.5 : 0, `${what} wear`, 0, 1);
    const recess =
      l.recess_colour !== undefined ? stops(l.recess_colour, what)[0] : null;
    if (wear > 0 || carve) {
      const r = Math.max(2, 0.012 / texel);
      const bl = blurWrap(
        p.height,
        f.w,
        f.h,
        r / (f.tx / texel),
        r / (f.ty / texel),
      );
      let s2 = 0;
      for (let i = 0; i < n; i++) s2 += (p.height[i] - bl[i]) ** 2;
      const sd = Math.sqrt(s2 / n) || 1;
      for (let i = 0; i < n; i++) {
        const cv = Math.max(-2.5, Math.min(2.5, (p.height[i] - bl[i]) / sd));
        const hi = clamp01(cv / 2),
          lo = clamp01(-cv / 2);
        for (let j = 0; j < 3; j++) {
          let c = p.colour[i * 3 + j];
          c *= 1 + 0.18 * wear * hi;
          c *= 1 - 0.35 * wear * lo;
          if (recess) c += (recess[j] - c) * 0.6 * wear * lo;
          p.colour[i * 3 + j] = c;
        }
        p.rough[i] = clamp01(p.rough[i] - 0.12 * wear * hi + 0.06 * lo);
      }
    }
    if (carve && carve.paint) {
      for (let i = 0; i < n; i++) {
        const k = carve.paintK[i];
        if (!(k > 0)) continue;
        const c = carve.paint[carve.paintId[i]];
        for (let j = 0; j < 3; j++) {
          const v = p.colour[i * 3 + j];
          p.colour[i * 3 + j] = v + (c[j] * (0.85 + 0.3 * (v - 0.4)) - v) * k;
        }
        p.rough[i] = clamp01(p.rough[i] + 0.08 * k);
      }
    }
    const mode = l.mode ?? "add";
    const cover = combine(f, p, mode, l.opacity ?? 1, ctx.mask);
    const parts = [
      `${cut}-sawn rings ${fmm(sp0)} apart${cut === "flat" ? ` in arches ${fmm(figW)} across and ${fmm(figL)} long, pith ${fmm(pith[0])} to ${fmm(pith[1])} under the face` : cut === "round" ? " showing as long loops where the face is cut under the round" : cut === "end" ? ` round a centre every ${fmm(figW)}` : " in straight lines"}, late wood ${Math.round(lateShare * 100)} % of a year${fadeMin < 0.99 ? ` (faded to ${Math.round(fadeMin * 100)} % where under two texels apart)` : ""}`,
      `fibre ${fmm(fibW)} wide, ${fmm(fibL)} long`,
      knots.length
        ? `${knots.length} knots ${fmm(kSize[0])} to ${fmm(kSize[1])} with the grain flowing round`
        : "",
      checks.length
        ? `${checks.length} checks ${fmm(cLen[0])} to ${fmm(cLen[1])} long, ${fmm(cD)} deep`
        : "",
      tool ? tool.line : "",
      carve ? carve.line : "",
      wear > 0
        ? `worn high points lighter${recess ? ", recesses toward the recess colour" : ", recesses darker"}`
        : "",
    ].filter(Boolean);
    return { line: `${parts.join("; ")}; ${mode}`, cover };
  },
  `{ id: "post", kind: "wood", cut: "flat", along: "y", rings: { spacing_mm: 5 }, knots: { count: 3 }, checks: { count: 4 }, tool: { kind: "adze", size_mm: [90, 40], depth_mm: 2 } }`,
);

// ---------------------------------------------------------------- tool marks

/**
 * Tool marks over the tile: adze scoops (shallow dishes, longer along the grain, sharp crests where
 * two meet), knife facets (flat cuts at slight tilts meeting at creases) or saw lines (fine straight
 * grooves across the grain). The height is 0 at the highest and goes down to -depth.
 */
export function toolMarks(
  f: TileField,
  t: O,
  grainAngle: number,
  seed: number,
  what: string,
): { height: Float32Array; line: string } {
  const kind = (t.kind ?? "adze") as string;
  if (!(TOOLS as readonly string[]).includes(kind))
    throw new Error(
      `${what} tool.kind "${kind}" is not one of ${TOOLS.join(", ")}`,
    );
  const [al, ac] = pair(
    t.size_mm,
    kind === "saw" ? [400, 4] : [90, 40],
    `${what} tool.size_mm`,
  );
  const depth =
    num(
      t.depth_mm,
      kind === "saw" ? 0.3 : 1.5,
      `${what} tool.depth_mm`,
      0,
      100,
    ) / 1000;
  const jitter = num(t.jitter, 0.8, `${what} tool.jitter`, 0, 1);
  const n = f.w * f.h;
  const h = new Float32Array(n);
  if (kind === "saw") {
    // lines across the grain: a whole number across the tile, each its own depth
    const L = lattice(f.size, al, ac, grainAngle + 90);
    const wobN = noiseField(
      f,
      lattice(f.size, al, ac * 30, grainAngle + 90),
      seed + 3,
      2,
    );
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const fx = (x + 0.5) / f.w,
          fy = (y + 0.5) / f.h;
        const u = L.a * fx + L.b * fy + 0.6 * wobN[i];
        const k = Math.floor(u);
        const fr = u - k;
        const d = 0.4 + 0.6 * hash01(((k % L.pu) + L.pu) % L.pu, 0, 1, seed);
        h[i] = -depth * d * Math.pow(Math.sin(Math.PI * fr), 2);
      }
    return {
      height: h,
      line: `saw lines ${fmm(L.heldAcross)} apart, ${fmm(depth)} deep`,
    };
  }
  const L = lattice(f.size, al, ac, grainAngle);
  for (let y = 0; y < f.h; y++)
    for (let x = 0; x < f.w; x++) {
      const i = y * f.w + x;
      const fx = (x + 0.5) / f.w,
        fy = (y + 0.5) / f.h;
      const u = L.a * fx + L.b * fy,
        v = L.c * fx + L.d * fy;
      const ci = Math.floor(u),
        cj = Math.floor(v);
      // the nearest and second nearest seed; the crest between two marks is on their bisector
      const stagger = kind === "adze" ? 0.5 : 0;
      let b1 = Infinity,
        b2 = Infinity,
        d1 = 0,
        a1 = 0;
      let p1: V2 = [0, 0],
        p2: V2 = [0, 0];
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -2; di <= 2; di++) {
          const ii = ci + di,
            jj = cj + dj;
          const wi = ((ii % L.pu) + L.pu) % L.pu,
            wj = ((jj % L.pv) + L.pv) % L.pv;
          // adze scoops run in staggered rows along the grain, as the tool is swung
          const mu = ii + 0.5 + (hash01(wi, wj, 1, seed) - 0.5) * jitter,
            mv =
              jj +
              0.5 +
              (wi % 2) * stagger +
              (hash01(wi, wj, 2, seed) - 0.5) * jitter * 0.6;
          const du = mu - u,
            dv = wrapd(mv - v, L.pv);
          const d = du * du + dv * dv;
          if (d < b1) {
            b2 = b1;
            p2 = p1;
            b1 = d;
            p1 = [du, dv];
            d1 = hash01(wi, wj, 4, seed);
            a1 = hash01(wi, wj, 3, seed) * Math.PI * 2;
          } else if (d < b2) {
            b2 = d;
            p2 = [du, dv];
          }
        }
      const mx = (p1[0] + p2[0]) / 2,
        my = (p1[1] + p2[1]) / 2;
      let nx = p2[0] - p1[0],
        ny = p2[1] - p1[1];
      const nl = Math.hypot(nx, ny) || 1;
      nx /= nl;
      ny /= nl;
      const bn = Math.abs(mx * nx + my * ny);
      if (kind === "adze") {
        // a dish: deepest in the middle, a sharp crest where two scoops meet
        const tt = clamp01(bn / 0.5);
        h[i] = -depth * (0.6 + 0.4 * d1) * (2 * tt - tt * tt);
      } else {
        // a knife facet: a flat cut at its own tilt, stepping up steeply to the crest at its edge
        const edge = smooth(0, 0.18, bn);
        const tilt = (Math.cos(a1) * -p1[0] + Math.sin(a1) * -p1[1]) * 0.6;
        h[i] = -depth * edge * (0.55 + 0.25 * d1 + tilt);
      }
    }
  // the highest point at 0
  let mx = -Infinity;
  for (let i = 0; i < n; i++) if (h[i] > mx) mx = h[i];
  for (let i = 0; i < n; i++) h[i] -= mx;
  return {
    height: h,
    line: `${kind} ${kind === "adze" ? "scoops" : "facets"} ${fmm(L.heldAlong)} long, ${fmm(L.heldAcross)} across, ${fmm(depth)} deep`,
  };
}

// ---------------------------------------------------------------- carving

/**
 * Carved bands: each a strip along x at `at` (a share of the tile down y), `width_mm` wide, holding
 * `count` motifs round the tile (a whole number, so it repeats). Motifs: chevrons (zigzag grooves),
 * notches (chip-carved triangles, three facets each), spirals, rings (concentric grooves). Each band
 * has a border groove on both edges unless `border: false`. The depth map is how far each texel is
 * cut down; motifs take a paint colour each when `paint` lists colours.
 */
export function carving(
  f: TileField,
  c: O,
  seed: number,
  what: string,
): {
  depth: Float32Array;
  paint: [number, number, number][] | null;
  paintId: Uint8Array;
  paintK: Float32Array;
  line: string;
} {
  const bands = c.bands;
  if (!Array.isArray(bands) || !bands.length)
    throw new Error(
      `${what} carving needs bands: [{ motif: "chevrons", at: 0.5, width_mm: 120, depth_mm: 6, count: 8 }]`,
    );
  const paint = c.paint !== undefined ? stops(c.paint, what) : null;
  const paintShare = num(
    c.paint_share,
    0.85,
    `${what} carving.paint_share`,
    0,
    1,
  );
  const n = f.w * f.h;
  const depth = new Float32Array(n);
  const paintId = new Uint8Array(n);
  const paintK = new Float32Array(n);
  const texel = Math.max(f.tx, f.ty);
  const rub = noiseField(f, lattice(f.size, 0.05, 0.05, 0), seed + 5, 3);
  const [SX, SY] = f.size;
  const lines: string[] = [];
  bands.forEach((b0: unknown, bi: number) => {
    const b = obj(b0);
    const motif = (b.motif ?? "chevrons") as string;
    if (!(MOTIFS as readonly string[]).includes(motif))
      throw new Error(
        `${what} carving.bands[${bi}].motif "${motif}" is not one of ${MOTIFS.join(", ")}`,
      );
    const at = num(b.at, 0.5, `${what} carving.bands[${bi}].at`, 0, 1) * SY;
    const W =
      num(b.width_mm, 120, `${what} carving.bands[${bi}].width_mm`, 5, 5000) /
      1000;
    const D =
      num(b.depth_mm, 5, `${what} carving.bands[${bi}].depth_mm`, 0.2, 200) /
      1000;
    const count = Math.max(
      1,
      Math.round(
        num(
          b.count,
          Math.max(1, Math.round(SX / W)),
          `${what} carving.bands[${bi}].count`,
          1,
          500,
        ),
      ),
    );
    const gw = Math.max(
      num(
        b.groove_mm,
        W * 80,
        `${what} carving.bands[${bi}].groove_mm`,
        0.5,
        500,
      ) / 1000,
      2.5 * texel,
    );
    const border = b.border !== false;
    const cw = SX / count;
    const lines2 = Math.max(
      1,
      Math.round(num(b.lines, 2, `${what} carving.bands[${bi}].lines`, 1, 6)),
    );
    for (let y = 0; y < f.h; y++) {
      const py = (y + 0.5) * f.ty;
      const dy = wrapd(py - at, SY);
      if (Math.abs(dy) > W / 2 + gw * 1.5) continue;
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const px = (x + 0.5) * f.tx;
        const cell = Math.floor(px / cw);
        const u = px / cw - cell; // 0..1 in the motif
        const lx = (u - 0.5) * cw; // metres from the motif centre
        let cutD = 0;
        // a V groove with a slightly rounded bottom
        const groove = (d: number) => {
          const hw = gw / 2;
          if (d >= hw) return 0;
          const t = d / hw;
          return D * (1 - t) * (1 - 0.15 * (1 - t) * (1 - t));
        };
        if (border) {
          cutD = Math.max(cutD, groove(Math.abs(Math.abs(dy) - W / 2)) * 0.8);
        }
        const inner = W / 2 - gw;
        if (Math.abs(dy) < inner + gw) {
          if (motif === "chevrons") {
            // zigzags: `lines` of them stacked across the band
            const amp = inner / lines2;
            for (let k = 0; k < lines2; k++) {
              const yc = -inner + amp * (2 * k + 1) - amp;
              const tri = Math.abs(2 * u - 1); // 1 at the motif edges, 0 mid
              const zy = yc + amp * 2 * (tri - 0.5) * 0.9;
              const slope = (amp * 2 * 0.9 * 2) / cw;
              const d = Math.abs(dy - zy) / Math.sqrt(1 + slope * slope);
              cutD = Math.max(cutD, groove(d));
            }
          } else if (motif === "notches") {
            // a chip-carved triangle per motif, base on alternate edges; three facets to its middle
            const up = cell % 2 === 0;
            const hb = inner;
            const yy = (up ? dy : -dy) + hb; // 0 at the base edge, 2 hb at the apex side
            const half = cw * 0.45;
            const tY = 2 * hb;
            // inside the triangle: |lx| < half (1 - yy / tY)
            const wAt = half * (1 - yy / tY);
            if (yy > 0 && yy < tY && Math.abs(lx) < wAt) {
              // distance to the three edges, over the inradius: a pyramid pit
              const s = Math.hypot(half, tY);
              const e1 = yy;
              const e2 = ((wAt - Math.abs(lx)) * tY) / s;
              const m = Math.min(e1, e2);
              const rIn = (half * tY) / (half + s);
              cutD = Math.max(cutD, D * clamp01(m / rIn));
            }
          } else if (motif === "spirals") {
            const R = Math.min(cw * 0.42, inner);
            const r = Math.hypot(lx, dy);
            if (r < R + gw) {
              const th = Math.atan2(dy, lx) + Math.PI;
              const turns = Math.max(1.5, R / (gw * 2.6));
              const b2 = R / (turns * 2 * Math.PI);
              const k = Math.round((r / b2 - th) / (2 * Math.PI));
              const d = Math.abs(r - b2 * (th + 2 * Math.PI * k));
              cutD = Math.max(
                cutD,
                groove(Math.min(d, Math.abs(r - R))) * (r < R + gw ? 1 : 0),
              );
            }
          } else {
            const R = Math.min(cw * 0.42, inner);
            const r = Math.hypot(lx, dy);
            const sp = Math.max(gw * 2.4, R / 3);
            if (r < R + gw) {
              const k = Math.round(r / sp);
              const d = k === 0 ? r - gw * 0.2 : Math.abs(r - k * sp);
              cutD = Math.max(cutD, groove(Math.max(0, d)));
            }
          }
        }
        if (cutD > depth[i]) {
          depth[i] = cutD;
          if (paint) {
            const pid = Math.floor(hash01(cell, bi, 1, seed) * paint.length);
            paintId[i] = pid;
            const k =
              clamp01(cutD / D) * paintShare * smooth(-0.6, 0.2, rub[i]);
            paintK[i] = Math.max(paintK[i], k);
          }
        }
      }
    }
    lines.push(
      `${motif} ${count} round, band ${fmm(W)} wide at ${fmm(at)}, ${fmm(D)} deep, grooves ${fmm(gw)}`,
    );
  });
  return {
    depth,
    paint,
    paintId,
    paintK,
    line: `carved: ${lines.join(", ")}${paint ? `; paint rubbed into the cuts (${paint.length} colours)` : ""}`,
  };
}

export type { Lattice };

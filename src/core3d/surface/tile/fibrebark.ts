// Fibrous bark: thick ridges running along the trunk between deep dark furrows. The furrows are
// wandering lines along the trunk that open and close: where one closes two ridges join, where
// one opens a ridge splits, and the furrow tapers shallow and narrow toward its ends (a V, not a
// step). Each ridge is made of long stringy fibres of their own width and tone, with dark splits
// between some of them and coarser bundles under them, and flaking strips lift off the ridges.
// The height is real (furrows several centimetres deep) so a trunk mesh can displace it; it
// repeats on the tile.
//
//   { id: "bark", kind: "fibre_bark", ridge_mm: [40, 110], length_mm: [500, 1600], furrow_mm: 45,
//     fibre: { width_mm: [1.5, 5], depth_mm: 4 }, strips: { share: 0.08, lift_mm: 4 },
//     colours: { ridge: ["#9a5a3a", "#b4785a"], furrow: ["#120806", "#2e1610"], strip: ["#c08a66"] } }
import {
  clamp01,
  hash01,
  ramp,
  rng,
  smooth,
  wrapd,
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
const mmr = (v: unknown, def: V2, what: string): V2 =>
  range(v, def, what).map((x) => x / 1000) as V2;

/** One furrow: its place across, its wander and where along it is open. */
interface Furrow {
  x0: number;
  depth: number;
  width: number;
  /** Open stretches along the trunk: [start, length] in metres (wrapping), each tapering at its ends. */
  open: [number, number][];
  taper: number;
}

registerKind(
  "fibre_bark",
  (f: TileField, l, ctx) => {
    const what = `fibre_bark "${l.id}"`;
    const along = (l.along ?? "y") as string;
    if (along !== "x" && along !== "y")
      throw new Error(
        `${what}: along must be "x" or "y" (the direction up the trunk)`,
      );
    const ay = along === "y";
    // A: metres along the ridges (up the trunk), C: across them (round it)
    const [SC, SA] = ay ? [f.size[0], f.size[1]] : [f.size[1], f.size[0]];
    const ridge = mmr(l.ridge_mm, [40, 110], `${what} ridge_mm`);
    const plate = mmr(l.length_mm, [500, 1600], `${what} length_mm`);
    const depth = num(l.furrow_mm, 45, `${what} furrow_mm`, 0, 500) / 1000;
    const fw = num(l.furrow_width, 0.45, `${what} furrow_width`, 0.05, 0.95);
    const wv = obj(l.wave);
    const waveA =
      num(wv.amplitude_mm, 25, `${what} wave.amplitude_mm`, 0, 500) / 1000;
    const waveL =
      num(wv.length_mm, 900, `${what} wave.length_mm`, 50, 20000) / 1000;
    const fb = obj(l.fibre);
    const fibW = mmr(fb.width_mm, [1.5, 5], `${what} fibre.width_mm`);
    const fibD = num(fb.depth_mm, 4, `${what} fibre.depth_mm`, 0, 50) / 1000;
    const fibL =
      num(fb.length_mm, 250, `${what} fibre.length_mm`, 10, 5000) / 1000;
    const splitShare = num(fb.splits, 0.3, `${what} fibre.splits`, 0, 1);
    const sp = obj(l.strips);
    const stripShare = num(sp.share, 0.08, `${what} strips.share`, 0, 1);
    const stripLift =
      num(sp.lift_mm, 4, `${what} strips.lift_mm`, 0, 100) / 1000;
    const stripW = mmr(sp.width_mm, [10, 30], `${what} strips.width_mm`);
    const stripL = mmr(sp.length_mm, [250, 800], `${what} strips.length_mm`);
    const col = obj(l.colours);
    const ridgeC = stops(
      col.ridge ?? ["#8e5034", "#9a5a3a", "#a8684a", "#b4785a"],
      `${what} colours.ridge`,
    );
    const furrowC = stops(
      col.furrow ?? ["#120806", "#2a140c", "#4a2416"],
      `${what} colours.furrow`,
    );
    const stripC = stops(
      col.strip ?? ["#b88060", "#c8946e"],
      `${what} colours.strip`,
    );
    const weatherC =
      col.weathered !== undefined
        ? stops(col.weathered, `${what} colours.weathered`)
        : null;
    const weather = num(l.weather, weatherC ? 0.3 : 0, `${what} weather`, 0, 1);
    const rough = range(l.roughness, [0.82, 0.98], `${what} roughness`);
    const texel = Math.min(f.tx, f.ty);
    if (ridge[0] < texel * 8)
      throw new Error(
        `${what}: ridges of ${Math.round(ridge[0] * 1000)} mm are under eight texels (${(texel * 1000).toFixed(1)} mm a texel); state wider ridges or a finer resolution`,
      );
    const R = rng(ctx.seed + 101);
    const meanW = (ridge[0] + ridge[1]) / 2;
    const nc = Math.max(3, Math.round(SC / meanW));
    const cw = SC / nc;
    // furrows: every third a long deep one, the others open and close more often
    const furrows: Furrow[] = [];
    for (let k = 0; k < nc; k++) {
      const major = k % 3 === 0;
      const open: [number, number][] = [];
      const segs: [number, number][] = [];
      let tot = 0;
      while (tot < SA * 0.999 || segs.length < 2) {
        const o = plate[0] + (plate[1] - plate[0]) * R();
        const g = o * (major ? 0.05 + 0.1 * R() : 0.15 + 0.45 * R());
        segs.push([o, g]);
        tot += o + g;
        if (segs.length > 400) break;
      }
      const sc = SA / tot;
      let a = R() * SA;
      for (const [o, g] of segs) {
        open.push([a, o * sc]);
        a += (o + g) * sc;
      }
      furrows.push({
        x0: (k + 0.5 + (R() - 0.5) * 0.5) * cw,
        depth: depth * (major ? 1.1 + 0.25 * R() : 0.55 + 0.45 * R()),
        width: cw * fw * 0.5 * (major ? 1.15 : 0.7 + 0.4 * R()),
        open,
        taper: 0.3 + 0.2 * R(),
      });
    }
    // wander along the trunk: a shared part and each furrow's own (periodic: whole waves on the tile)
    const nA = ay ? f.h : f.w;
    const stepA = SA / nA;
    const waves = (seedK: number) => {
      const base = Math.max(1, Math.round(SA / waveL));
      return [1, 2, 3].map((m) => ({
        n: base * m + Math.floor(hash01(seedK, m, 0, ctx.seed) * 2),
        amp: 1 / m,
        ph: hash01(seedK, m, 1, ctx.seed) * Math.PI * 2,
      }));
    };
    const shared = waves(9999);
    const XA = new Float32Array(nc * nA); // wander per furrow per step along
    const EA = new Float32Array(nc * nA); // open envelope
    for (let k = 0; k < nc; k++) {
      const own = waves(k);
      const fu = furrows[k];
      for (let j = 0; j < nA; j++) {
        const A = (j + 0.5) * stepA;
        let wsum = 0;
        for (const w of shared)
          wsum += 0.55 * w.amp * Math.sin((2 * Math.PI * w.n * A) / SA + w.ph);
        for (const w of own)
          wsum += 0.45 * w.amp * Math.sin((2 * Math.PI * w.n * A) / SA + w.ph);
        XA[k * nA + j] = waveA * wsum * 0.6;
        let e = 0;
        for (const [s0, len] of fu.open) {
          const t = (((A - s0) % SA) + SA) % SA;
          if (t > len) continue;
          const u = t / len;
          const tp = fu.taper;
          e = Math.max(e, smooth(0, tp, u) * smooth(0, tp, 1 - u));
        }
        EA[k * nA + j] = e;
      }
    }
    // every period across divides the round and every period along divides the length: it repeats
    const fitC = (v: number) => SC / Math.max(1, Math.round(SC / v));
    const fitA = (v: number) => SA / Math.max(1, Math.round(SA / v));
    const fibMean = fitC((fibW[0] + fibW[1]) / 2);
    const bundleW = fitC(fibMean * 5);
    const stripWm = fitC((stripW[0] + stripW[1]) / 2);
    const toneL = fitA(plate[0] * 0.7);
    const n = f.w * f.h;
    const p = newProposal(f);
    const ridgeShare = new Float32Array(n);
    let stripTexels = 0;
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const ja = ay ? y : x;
        const A = (ja + 0.5) * stepA;
        const C = ((ay ? x : y) + 0.5) * (ay ? f.tx : f.ty);
        const ci = Math.floor(C / cw);
        // the furrows near: the deepest valley here, the ridge share, and the local wander
        let deep = 0,
          open = 0,
          wnum = 0,
          wden = 0,
          kNear = 0,
          dNear = Infinity;
        for (let dk = -2; dk <= 2; dk++) {
          const k = (((ci + dk) % nc) + nc) % nc;
          const fu = furrows[k];
          const xk = fu.x0 + XA[k * nA + ja];
          const d = Math.abs(wrapd(C - xk, SC));
          const e = EA[k * nA + ja];
          const wgt = 1 / (d + cw * 0.15);
          wnum += XA[k * nA + ja] * wgt;
          wden += wgt;
          if (d < dNear) {
            dNear = d;
            kNear = k;
          }
          if (e <= 0) continue;
          const w = fu.width * Math.sqrt(e);
          if (d > w) continue;
          const v = 1 - Math.pow(smooth(0, w, d), 0.75);
          deep = Math.max(deep, fu.depth * e * v);
          open = Math.max(open, v * e);
        }
        const r = 1 - open; // 1 on the ridge, 0 down a furrow
        let h = -deep + depth * 0.06 * r * r;
        // fibres: across coordinate following the local wander
        let fc = C - wnum / wden;
        fc -= Math.floor(fc / SC) * SC;
        const bi = Math.floor(fc / fibMean);
        const bw =
          fibW[0] + (fibW[1] - fibW[0]) * hash01(bi + 7777, 0, 0, ctx.seed);
        const fr = (fc - bi * fibMean) / fibMean;
        const prof = Math.sin(Math.PI * Math.min(1, fr * (fibMean / bw)));
        const segL = fitA(fibL * (0.5 + hash01(bi + 333, 0, 1, ctx.seed)));
        const off = hash01(bi + 555, 0, 2, ctx.seed) * segL;
        const seg = Math.floor((A + off) / segL) % Math.round(SA / segL);
        const bt = hash01(bi + 9999, seg, 2, ctx.seed);
        // dark splits between some fibres
        const split =
          hash01(bi, 0, 6, ctx.seed) < splitShare
            ? 1 - smooth(0, 0.22, Math.min(fr, 1 - fr))
            : 0;
        // coarser bundles under the fibres
        const bun = fc / bundleW;
        const bb = bun - Math.floor(bun);
        const bundle = Math.sin(Math.PI * bb);
        h +=
          (fibD * (0.35 + 0.65 * prof) * (0.6 + 0.4 * bt) +
            fibD * 0.8 * bundle -
            fibD * 1.2 * split) *
          (0.25 + 0.75 * r);
        // flaking strips: a strip of fibres lifting off the ridge, most at its lower end
        let strip = 0;
        if (stripShare > 0 && r > 0.5) {
          const sw = stripWm;
          const si = Math.floor(fc / sw);
          const sl = fitA(
            stripL[0] + (stripL[1] - stripL[0]) * hash01(si, 3, 3, ctx.seed),
          );
          const so = hash01(si, 4, 4, ctx.seed) * sl;
          const sj = Math.floor((A + so) / sl) % Math.round(SA / sl);
          if (hash01(si, sj, 5, ctx.seed) < stripShare) {
            const tq = (A + so) / sl;
            const t = tq - Math.floor(tq); // 0 at one end, 1 at the other
            const fx = (fc - si * sw) / sw;
            const edge =
              smooth(0, 0.2, fx) *
              smooth(0, 0.2, 1 - fx) *
              smooth(0, 0.25, t) *
              smooth(0, 0.25, 1 - t);
            strip = edge * smooth(0.5, 0.8, r);
            h += strip * stripLift * (0.4 + 0.6 * t);
            if (strip > 0.5) stripTexels++;
          }
        }
        p.height[i] = h;
        // colour: the ridge's tone (per furrow pair), the fibre's own tone, into the dark furrow
        // blended along the trunk between blocks (no step across the ridge)
        const tq = A / toneL,
          t0 = Math.floor(tq),
          nT = Math.round(SA / toneL);
        const tw = smooth(0, 1, tq - t0);
        const top = ramp(
          ridgeC,
          hash01(kNear, t0 % nT, 8, ctx.seed) * (1 - tw) +
            hash01(kNear, (t0 + 1) % nT, 8, ctx.seed) * tw,
        );
        const ft = (0.9 + 0.18 * bt) * (0.92 + 0.1 * prof) * (1 - 0.45 * split);
        const low = ramp(furrowC, Math.pow(r, 1.2));
        const kf = 1 - smooth(0.15, 0.85, r);
        const sc = ramp(stripC, bt);
        for (let j = 0; j < 3; j++) {
          let c = top[j] * ft;
          if (weatherC && weather > 0) {
            const wc = ramp(weatherC, bt);
            const wk =
              weather *
              smooth(0.6, 1, r) *
              smooth(0.3, 0.9, hash01(bi, seg, 9, ctx.seed)) *
              (0.6 + 0.4 * prof);
            c += (wc[j] * ft - c) * wk;
          }
          c += (sc[j] * (0.85 + 0.3 * bt) - c) * strip;
          p.colour[i * 3 + j] = c + (low[j] - c) * kf;
        }
        p.rough[i] =
          rough[0] + (rough[1] - rough[0]) * clamp01(0.5 * (1 - r) + 0.5 * bt);
        p.cover[i] = 1;
        ridgeShare[i] = smooth(0.3, 0.8, r);
      }
    const mode = (l.mode ?? "add") as "add" | "cover" | "paint";
    combine(f, p, mode, (l.opacity as number) ?? 1, ctx.mask);
    const opens = furrows.reduce((s, fu) => s + fu.open.length, 0);
    return {
      line: `${nc} furrows round (${Math.round(cw * 1000)} mm apart, ridges ${fmm(ridge[0])} to ${fmm(ridge[1])}), ${opens} open stretches of ${fmm(plate[0])} to ${fmm(plate[1])} along, closing and opening so ridges split and rejoin; furrows ${fmm(depth)} deep (major ones x 1.1 to 1.35, minor x 0.55 to 1), tapering at their ends; wander ${fmm(waveA)} over ${fmm(waveL)}; fibres ${fmm(fibW[0])} to ${fmm(fibW[1])} wide in ${fmm(fibL)} strands, ${fmm(fibD)} relief, ${Math.round(splitShare * 100)} % split dark; flaking strips on ${Math.round((stripTexels / n) * 1000) / 10} % of the bark, lifting ${fmm(stripLift)}${weather ? `, weathered ${Math.round(weather * 100)} % on the ridge tops` : ""}; ${(texel * 1000).toFixed(2)} mm a texel (${Math.round(1 / texel)} texels a metre); cover is the ridge share (mask moss into furrows with invert); ${mode}`,
      cover: ridgeShare,
    };
  },
  `{ id: "bark", kind: "fibre_bark", ridge_mm: [40, 110], length_mm: [500, 1600], furrow_mm: 45, fibre: { width_mm: [1.5, 5], depth_mm: 4 }, strips: { share: 0.08, lift_mm: 4 }, colours: { ridge: ["#9a5a3a", "#b4785a"], furrow: ["#120806", "#2e1610"], strip: ["#c08a66"] } }`,
);

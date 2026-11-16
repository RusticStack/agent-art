// Weathering: one call that ages whatever material lies under it the same way, so every wood (and
// rope, weave, thatch, hide) of one world weathers alike. It reads the height already there:
// exposed high points and the recesses between them age differently.
//
//   { id: "age", kind: "weather", state: "silvered", amount: 0.8, along: "x" }
//
// fresh:    warm, a little more saturated (new heartwood), recesses unchanged;
// silvered: sun and rain bleach the exposed fibres to a silver grey in streaks along the grain,
//           recesses stay a dark grey-brown, rougher;
// damp:     darker and glossier, wettest in the recesses and in patches;
// mossy:    damp, with a green-black film in the recesses and small moss tufts where it gathers.
import {
  blurWrap,
  clamp01,
  hex,
  lattice,
  noiseField,
  smooth,
  type TileField,
} from "./field.ts";
import { fmm, num, registerKind, stops } from "./doc.ts";

export const WEATHER_STATES = ["fresh", "silvered", "damp", "mossy"] as const;
export type WeatherState = (typeof WEATHER_STATES)[number];

const lum = (r: number, g: number, b: number) =>
  0.2126 * r + 0.7152 * g + 0.0722 * b;

registerKind(
  "weather",
  (f: TileField, l, ctx) => {
    const what = `weather "${l.id}"`;
    const state = (l.state ?? "silvered") as string;
    if (!(WEATHER_STATES as readonly string[]).includes(state))
      throw new Error(
        `${what}: state "${state}" is not one of ${WEATHER_STATES.join(", ")}`,
      );
    const amount = num(l.amount, 1, `${what} amount`, 0, 1);
    const along = (l.along ?? "x") as string;
    if (along !== "x" && along !== "y")
      throw new Error(`${what}: along must be "x" or "y" (the grain)`);
    const reach = num(l.reach_mm, 6, `${what} reach_mm`, 0.2, 500) / 1000;
    const silver = stops(l.silver ?? ["#8e8a82", "#a8a39a"], `${what} silver`);
    const film = hex((l.film as string) ?? "#1e2414");
    const mossC = stops(
      l.moss ?? ["#2c3c16", "#435a20", "#5c722c"],
      `${what} moss`,
    );
    const n = f.w * f.h;
    const texel = Math.min(f.tx, f.ty);
    // exposure: height over its neighbourhood (positive on the high points, negative in recesses)
    const blur = blurWrap(f.height, f.w, f.h, reach / f.tx, reach / f.ty);
    let s2 = 0;
    const ex = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      ex[i] = f.height[i] - blur[i];
      s2 += ex[i] * ex[i];
    }
    const sd = Math.sqrt(s2 / n) || 1e-6;
    // streaks along the grain and patches
    const ang = along === "x" ? 0 : 90;
    const minSide = Math.min(f.size[0], f.size[1]);
    const streak = noiseField(
      f,
      lattice(
        f.size,
        Math.min(minSide / 2, 0.25),
        Math.max(texel * 4, 0.004),
        ang,
      ),
      ctx.seed + 3,
      2,
    );
    const patch = noiseField(
      f,
      lattice(
        f.size,
        Math.min(minSide / 3, 0.3),
        Math.min(minSide / 3, 0.3),
        0,
      ),
      ctx.seed + 5,
      3,
    );
    const tuft = noiseField(
      f,
      lattice(f.size, Math.max(texel * 6, 0.01), Math.max(texel * 6, 0.01), 0),
      ctx.seed + 7,
      2,
    );
    const cover = new Float32Array(n);
    const C = f.colour;
    let changed = 0;
    for (let i = 0; i < n; i++) {
      const e = Math.max(-2.5, Math.min(2.5, ex[i] / sd));
      const high = smooth(-0.6, 1.2, e),
        low = 1 - smooth(-1.4, 0.2, e);
      const r0 = C[i * 3],
        g0 = C[i * 3 + 1],
        b0 = C[i * 3 + 2];
      const L0 = lum(r0, g0, b0);
      let r = r0,
        g = g0,
        b = b0;
      let k = 0;
      if (state === "fresh") {
        // new heartwood: a little warmer and more saturated
        k = amount * 0.6;
        r = r0 * (1 + 0.1 * k);
        g = g0 * (1 + 0.02 * k);
        b = b0 * (1 - 0.1 * k);
        f.rough[i] = clamp01(f.rough[i] - 0.05 * k);
      } else if (state === "silvered") {
        // exposed fibres bleach to silver in streaks; recesses go dark grey-brown
        const s = clamp01(0.5 + 0.6 * streak[i]);
        k = amount * clamp01(0.45 + 0.55 * high) * (0.75 + 0.25 * s);
        const sc =
          silver[Math.min(silver.length - 1, Math.floor(s * silver.length))];
        // the silver keeps some of the wood's own light and dark (the grain still shows)
        const lk = 0.55 + 0.9 * L0;
        const grey = L0 * 0.9;
        r = r0 + (sc[0] * lk - r0) * k;
        g = g0 + (sc[1] * lk - g0) * k;
        b = b0 + (sc[2] * lk - b0) * k;
        const dk = amount * low * 0.5;
        r += (grey * 0.7 - r) * dk;
        g += (grey * 0.68 - g) * dk;
        b += (grey * 0.62 - b) * dk;
        f.rough[i] = clamp01(f.rough[i] + 0.12 * amount);
      } else {
        // damp: darker and glossier, wettest low and in patches
        const wet = amount * clamp01(0.45 + 0.45 * low + 0.35 * patch[i]);
        k = wet;
        const d = 1 - 0.45 * wet;
        r = r0 * d;
        g = g0 * d;
        b = b0 * d * 0.96;
        f.rough[i] = clamp01(f.rough[i] - 0.35 * wet);
        if (state === "mossy") {
          // a green-black film in the recesses, moss tufts where it gathers
          const fk =
            amount * (0.35 + 0.65 * low) * clamp01(0.55 + 0.5 * patch[i]);
          r += (film[0] - r) * fk;
          g += (film[1] - g) * fk;
          b += (film[2] - b) * fk;
          const tk =
            amount *
            smooth(-0.2, 0.3, patch[i]) *
            smooth(0, 0.4, tuft[i] + 0.4 * low);
          if (tk > 0) {
            const mc =
              mossC[
                Math.min(
                  mossC.length - 1,
                  Math.floor(clamp01(0.5 + tuft[i]) * mossC.length),
                )
              ];
            r += (mc[0] - r) * tk;
            g += (mc[1] - g) * tk;
            b += (mc[2] - b) * tk;
            f.height[i] += tk * 0.004;
            f.rough[i] = clamp01(f.rough[i] + 0.4 * tk);
            cover[i] = tk;
          }
          k = Math.max(k, fk);
        }
      }
      C[i * 3] = clamp01(r);
      C[i * 3 + 1] = clamp01(g);
      C[i * 3 + 2] = clamp01(b);
      if (state !== "mossy") cover[i] = k;
      if (k > 0.25) changed++;
    }
    return {
      line: `${state} at ${Math.round(amount * 100)} %: ${state === "silvered" ? "exposed fibres bleached to silver in streaks along " + along + ", recesses dark grey-brown, rougher" : state === "fresh" ? "warmer, a little more saturated" : state === "damp" ? "darker and glossier, wettest in the recesses and in patches" : "damp, a green-black film in the recesses and moss tufts where it gathers"}; high and low read over ${fmm(reach)}; ${Math.round((changed / n) * 100)} % of the tile changed by more than a quarter`,
      cover,
    };
  },
  `{ id: "age", kind: "weather", state: "silvered", amount: 0.8, along: "x" }`,
);

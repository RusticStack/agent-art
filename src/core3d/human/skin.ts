// Painted skin of the base bodies, on their UVs: one tone value from very light to very dark with
// its undertone, a tone per facet with a slight variation (as the faceted target people show),
// warmer ears, nose, cheeks, knuckles, elbows and knees, lips, nails, painted eyes (white, iris,
// pupil, lid line, lashes; open or closed), eyebrows as strokes, a plain underwear layer that can
// be switched off, and detail layers by statement (scar, freckles, wrinkles, stubble, dirt), each
// with one value. Every colour is a function of the surface point (and its facet), so the paint
// runs on across UV seams; maps are padded past the chart borders.
//
// Out: base colour (RGBA8, sRGB) and occlusion-roughness-metallic (RGBA8, glTF layout).
import type { FixedMesh } from "../soft/fixed/mesh.ts";
import { landmarkAt } from "../soft/fixed/index.ts";
import { cover, padFrom, padSources } from "../surface/raster.ts";
import type { UVLayout } from "../surface/unwrap.ts";
import { fbm3, noise3 } from "../surface/effects.ts";
import { hash3 } from "../surface/masks.ts";
import type { BodyUV } from "./uv.ts";
import { morphTargets, toRegionMesh } from "../soft/fixed/index.ts";
import { writeGlb, type GlbOptions, type GlbResult } from "../backends/gltf.ts";
import type { Flattened } from "../surface/layers.ts";

type V3 = [number, number, number];
type RGB = [number, number, number];

export interface DetailLayer {
  kind: "scar" | "freckles" | "wrinkles" | "stubble" | "dirt";
  /** 0 to 1 (default 1): how strong (scar, wrinkles, stubble, dirt) or how many (freckles). */
  amount?: number;
  /** Scar: where (a landmark or leaf region name, or a point in metres). Default "left_brow". */
  at?: string | V3;
  /** Scar: length in metres (default 0.03) and direction in the front view, degrees from horizontal (default 60). */
  length?: number;
  angle?: number;
}

export interface SkinSpec {
  /** 0 very light to 1 very dark (default 0.35). The undertone follows: pink when light, red-brown when dark. */
  tone?: number;
  /** Tone change from facet to facet, share of the value (default 0.08). */
  variation?: number;
  /** Warmth of ears, nose, cheeks, knuckles, elbows, knees, 0 to 1.5 (default 1). */
  flush?: number;
  /** Lip colour strength, 0 to 1.5 (default 1). */
  lips?: number;
  /** Iris colour, hex (default "#5b3b22", brown). */
  iris?: string;
  /** "open" (default) or "closed" (the blink: lid line and lashes only). */
  eyes?: "open" | "closed";
  /** Eyebrows: colour hex (default "#2a1c14"), shape, thickness factor (default 1). */
  brows?: {
    colour?: string;
    shape?: "straight" | "soft" | "arched";
    thickness?: number;
  };
  /** The plain underwear layer (default true; false switches it off). */
  underwear?: boolean;
  /** The underwear top on a body with breasts (default true). */
  top?: boolean;
  /** Skin roughness 0 to 1 (default 0.6). */
  roughness?: number;
  layers?: DetailLayer[];
  /** Seed of the facet variation and the noise layers (default 1). */
  seed?: number;
}

export interface SkinMaps {
  size: number;
  /** RGBA8, sRGB. */
  baseColor: Uint8ClampedArray;
  /** RGBA8: R occlusion (255), G roughness, B metallic (0). */
  orm: Uint8ClampedArray;
  /** Reply lines. */
  lines: string[];
  ms: number;
}

const hexRGB = (h: string, what: string): RGB => {
  const m = /^#?([0-9a-f]{6})$/i.exec(h.trim());
  if (!m)
    throw new Error(
      `skin: ${what} "${h}" is not a colour; give it as "#rrggbb"`,
    );
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const mul = (a: RGB, b: RGB): RGB => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
const scale = (a: RGB, s: number): RGB => [a[0] * s, a[1] * s, a[2] * s];
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

/** The skin tone ramp (sRGB): very light pink to very dark red-brown, with the undertone in it. */
const TONES: [number, RGB][] = [
  [0, [0.96, 0.84, 0.77]],
  [0.2, [0.9, 0.73, 0.62]],
  [0.4, [0.79, 0.58, 0.44]],
  [0.6, [0.62, 0.42, 0.29]],
  [0.8, [0.42, 0.27, 0.18]],
  [1, [0.24, 0.15, 0.11]],
];
/** The base skin colour of a tone value (sRGB, 0..1). */
export function skinColour(tone: number): RGB {
  const t = clamp01(tone);
  for (let i = 1; i < TONES.length; i++)
    if (t <= TONES[i][0])
      return mix(
        TONES[i - 1][1],
        TONES[i][1],
        (t - TONES[i - 1][0]) / (TONES[i][0] - TONES[i - 1][0]),
      );
  return TONES[TONES.length - 1][1];
}

/** Distance from p to segment a-b. */
const segDist = (p: number[], a: number[], b: number[]) => {
  const ab = [b[0] - a[0], b[1] - a[1], (b[2] ?? 0) - (a[2] ?? 0)];
  const ap = [p[0] - a[0], p[1] - a[1], (p[2] ?? 0) - (a[2] ?? 0)];
  const l2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2] || 1e-18;
  const t = clamp01((ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / l2);
  return {
    d: Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t),
    t,
  };
};
/** Distance from (x, y) to a polyline, and the share along it. */
const lineDist = (x: number, y: number, pts: [number, number][]) => {
  let best = Infinity;
  let at = 0;
  let total = 0;
  const lens = pts
    .slice(1)
    .map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
  const sum = lens.reduce((a, b) => a + b, 0) || 1;
  for (let i = 0; i + 1 < pts.length; i++) {
    const r = segDist([x, y], pts[i], pts[i + 1]);
    if (r.d < best) ((best = r.d), (at = (total + r.t * lens[i]) / sum));
    total += lens[i];
  }
  return { d: best, at };
};

/** Brow centre lines in the eye frame (x out from the nose, y up from the eye's centre), metres. */
const BROWS: Record<string, [number, number][]> = {
  straight: [
    [-0.019, 0.0128],
    [-0.006, 0.0146],
    [0.006, 0.0152],
    [0.017, 0.0128],
  ],
  soft: [
    [-0.019, 0.0124],
    [-0.006, 0.0148],
    [0.005, 0.0162],
    [0.018, 0.0122],
  ],
  arched: [
    [-0.019, 0.012],
    [-0.007, 0.0152],
    [0.004, 0.0178],
    [0.018, 0.0118],
  ],
};

/**
 * Paint the skin of a base body on its UV layout. Same input, same maps. The body's own positions
 * place the features (eyes, lips, knuckles), so a morphed or other-sex body paints its own.
 */
export function paintSkin(
  f: FixedMesh,
  layout: Pick<BodyUV, "size" | "uv">,
  spec: SkinSpec = {},
  positions: Float64Array = f.positions,
): SkinMaps {
  const t0 = performance.now();
  const S = layout.size;
  const tone = spec.tone ?? 0.35;
  if (!(tone >= 0 && tone <= 1))
    throw new Error(
      `skin: tone ${tone} is outside 0 to 1; 0 is very light, 1 very dark (0.35 default)`,
    );
  const variation = spec.variation ?? 0.08;
  const flushK = spec.flush ?? 1;
  const lipK = spec.lips ?? 1;
  const iris = hexRGB(spec.iris ?? "#5b3b22", "iris");
  const browCol = hexRGB(spec.brows?.colour ?? "#2a1c14", "brow colour");
  const browShape = BROWS[spec.brows?.shape ?? "straight"];
  if (!browShape)
    throw new Error(
      `skin: brow shape "${spec.brows?.shape}" is not one of straight, soft, arched`,
    );
  const browW = 1.15 * (spec.brows?.thickness ?? 1);
  const closed = (spec.eyes ?? "open") === "closed";
  const seed = spec.seed ?? 1;
  const rough0 = spec.roughness ?? 0.6;
  const base = skinColour(tone);
  // undertones: the flush is pink on light skin and a deeper red-brown on dark skin
  const flushTint: RGB = mix([1.0, 0.8, 0.78], [0.96, 0.78, 0.74], tone);
  const lipTint: RGB = mix([0.93, 0.66, 0.66], [0.78, 0.6, 0.6], tone);
  const P = positions;
  const T = f.triangles;
  const L = (n: string) => landmarkAt(f, n, P) as V3;
  const leafOf = new Array<string>(P.length / 3).fill("");
  for (const r of f.regions)
    if ((r.how as { leaf?: boolean })?.leaf)
      for (const v of r.vertices) leafOf[v] = r.name;
  // landmarks and frames
  const eyes = (["left", "right"] as const).map((s) => ({
    s: s === "left" ? 1 : -1,
    c: L(`${s}_eye`),
  }));
  const nose = L("nose_tip");
  const mouth = L("mouth");
  const chin = L("chin");
  const navel = L("navel");
  const knuckles = (["left", "right"] as const).flatMap((s) =>
    ["thumb", "index", "middle", "ring", "little"].map((k) =>
      L(`${s}_knuckle_${k}`),
    ),
  );
  // the back of each hand: from the palm's centre to the hand back's centre
  const centre = (name: string): V3 => {
    const c: V3 = [0, 0, 0];
    let k = 0;
    for (const r of f.regions)
      if (r.name === name)
        for (const v of r.vertices) {
          for (let j = 0; j < 3; j++) c[j] += P[v * 3 + j];
          k++;
        }
    return [c[0] / (k || 1), c[1] / (k || 1), c[2] / (k || 1)];
  };
  const tips = (["left", "right"] as const).flatMap((s) => {
    const a = centre(`${s}_hand_back`),
      b = centre(`${s}_palm`);
    const l = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) || 1;
    const back: V3 = [(a[0] - b[0]) / l, (a[1] - b[1]) / l, (a[2] - b[2]) / l];
    return ["thumb", "index", "middle", "ring", "little"].map((k) => ({
      tip: L(`${s}_tip_${k}`),
      knuckle: L(`${s}_knuckle_${k}`),
      back,
    }));
  });
  const toeTips = (["left", "right"] as const).flatMap((s) =>
    [1, 2, 3, 4, 5].map((k) => L(`${s}_toe_${k}_tip`)),
  );
  const knees = (["left", "right"] as const).map((s) => L(`${s}_knee`));
  const elbows = (["left", "right"] as const).map((s) => L(`${s}_elbow`));
  const nipples = (["left", "right"] as const).map((s) => L(`${s}_nipple`));
  let crotchY = Infinity;
  for (const r of f.regions)
    if (r.name === "pelvis")
      for (const v of r.vertices) crotchY = Math.min(crotchY, P[v * 3 + 1]);
  const female = isFemale(f, P);
  // the eye's size from the face: half the distance between the eyes, a share of it
  const eyeGap = Math.abs(eyes[0].c[0] - eyes[1].c[0]);
  const eyeHalf = eyeGap * 0.32;
  // detail layers resolved
  const layers = (spec.layers ?? []).map((l) => {
    const amount = l.amount ?? 1;
    if (!(amount >= 0 && amount <= 1))
      throw new Error(`skin: ${l.kind} amount ${amount} is outside 0 to 1`);
    if (l.kind === "scar") {
      const at = l.at ?? "left_brow";
      const c = Array.isArray(at) ? at : placeOf(f, P, at);
      const len = l.length ?? 0.03;
      const a = ((l.angle ?? 60) * Math.PI) / 180;
      const d: V3 = [Math.cos(a), Math.sin(a), 0];
      return {
        ...l,
        amount,
        a: [c[0] - (d[0] * len) / 2, c[1] - (d[1] * len) / 2, c[2]] as V3,
        b: [c[0] + (d[0] * len) / 2, c[1] + (d[1] * len) / 2, c[2]] as V3,
      };
    }
    return { ...l, amount, a: [0, 0, 0] as V3, b: [0, 0, 0] as V3 };
  });
  // face normals
  const nf = T.length / 3;
  const FN = new Float32Array(nf * 3);
  for (let t = 0; t < nf; t++) {
    const a = T[t * 3],
      b = T[t * 3 + 1],
      c = T[t * 3 + 2];
    const e1 = [
      P[b * 3] - P[a * 3],
      P[b * 3 + 1] - P[a * 3 + 1],
      P[b * 3 + 2] - P[a * 3 + 2],
    ];
    const e2 = [
      P[c * 3] - P[a * 3],
      P[c * 3 + 1] - P[a * 3 + 1],
      P[c * 3 + 2] - P[a * 3 + 2],
    ];
    const n = [
      e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2],
      e1[0] * e2[1] - e1[1] * e2[0],
    ];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    FN[t * 3] = n[0] / l;
    FN[t * 3 + 1] = n[1] / l;
    FN[t * 3 + 2] = n[2] / l;
  }
  // the leaf of a face: its first corner's
  const faceLeaf = (t: number) => {
    const a = leafOf[T[t * 3]],
      b = leafOf[T[t * 3 + 1]],
      c = leafOf[T[t * 3 + 2]];
    return a === b || a === c ? a : b === c ? b : a;
  };
  const leafCache: string[] = Array.from({ length: nf }, (_, t) => faceLeaf(t));
  const cov = cover({ size: S, uv: layout.uv } as unknown as UVLayout);
  const col = new Float32Array(S * S * 3);
  const rgh = new Float32Array(S * S);
  const filled = new Uint8Array(S * S);
  const counts = {
    eye: 0,
    brow: 0,
    lips: 0,
    nails: 0,
    underwear: 0,
    scar: 0,
    freckles: 0,
    wrinkles: 0,
    stubble: 0,
    dirt: 0,
  };
  for (let i = 0; i < S * S; i++) {
    const t = cov.tri[i];
    if (t < 0) continue;
    filled[i] = 1;
    const b1 = cov.b1[i],
      b2 = cov.b2[i],
      b0 = 1 - b1 - b2;
    const a = T[t * 3],
      bb = T[t * 3 + 1],
      c = T[t * 3 + 2];
    const p: V3 = [
      b0 * P[a * 3] + b1 * P[bb * 3] + b2 * P[c * 3],
      b0 * P[a * 3 + 1] + b1 * P[bb * 3 + 1] + b2 * P[c * 3 + 1],
      b0 * P[a * 3 + 2] + b1 * P[bb * 3 + 2] + b2 * P[c * 3 + 2],
    ];
    const n: V3 = [FN[t * 3], FN[t * 3 + 1], FN[t * 3 + 2]];
    const leaf = leafCache[t];
    // the facet's own tone: value and a little hue, the same over the whole facet
    const h = hash3(t, 7, 3, seed) - 0.5;
    const h2 = hash3(t, 11, 5, seed) - 0.5;
    let k: RGB = scale(base, 1 + h * 2 * variation);
    k = mul(k, [1 + h2 * variation * 0.6, 1, 1 - h2 * variation * 0.6]);
    // a very soft large-scale mottling so neighbouring facets are not all alike
    k = scale(k, 1 + 0.025 * fbm3(p[0] * 9, p[1] * 9, p[2] * 9, seed + 3));
    let r = rough0;
    // warm zones
    let fl = 0;
    if (/_ear$/.test(leaf)) fl = Math.max(fl, 0.45);
    fl = Math.max(
      fl,
      0.55 *
        (1 -
          smooth(
            0.006,
            0.024,
            Math.hypot(p[0] - nose[0], p[1] - nose[1], p[2] - nose[2]),
          )),
    );
    for (const e of eyes) {
      // cheeks: below and outside each eye
      const cc: V3 = [e.c[0] + e.s * 0.012, e.c[1] - 0.026, e.c[2] - 0.006];
      fl = Math.max(
        fl,
        0.28 *
          (1 -
            smooth(
              0.006,
              0.024,
              Math.hypot(p[0] - cc[0], p[1] - cc[1], p[2] - cc[2]),
            )),
      );
    }
    for (const q of knuckles)
      fl = Math.max(
        fl,
        0.4 *
          (1 -
            smooth(
              0.004,
              0.016,
              Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]),
            )),
      );
    for (const q of tips)
      fl = Math.max(
        fl,
        0.45 *
          (1 -
            smooth(
              0.002,
              0.012,
              Math.hypot(p[0] - q.tip[0], p[1] - q.tip[1], p[2] - q.tip[2]),
            )),
      );
    for (const q of knees)
      fl = Math.max(
        fl,
        0.55 *
          (1 -
            smooth(
              0.015,
              0.055,
              Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]),
            )),
      );
    for (const q of elbows)
      fl = Math.max(
        fl,
        0.4 *
          (1 -
            smooth(
              0.01,
              0.045,
              Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]),
            )),
      );
    for (const q of nipples)
      fl = Math.max(
        fl,
        0.5 *
          (1 -
            smooth(
              0.004,
              female ? 0.013 : 0.009,
              Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]),
            )),
      );
    if (fl > 0) k = mix(k, mul(k, flushTint), clamp01(fl * flushK));
    // detail layers that sit under the paint (wrinkles, stubble, freckles, dirt, scar)
    const front = n[2] > 0.15;
    const onHead = p[1] > chin[1] - 0.06;
    for (const l of layers) {
      if (
        l.kind === "freckles" &&
        onHead &&
        front &&
        Math.abs(p[1] - nose[1]) < 0.05 &&
        Math.abs(p[0]) < 0.06
      ) {
        const cell = 0.0035;
        const gx = Math.floor(p[0] / cell),
          gy = Math.floor(p[1] / cell),
          gz = Math.floor(p[2] / cell);
        let m = 0;
        for (let dx = -1; dx <= 1; dx++)
          for (let dy = -1; dy <= 1; dy++)
            for (let dz = -1; dz <= 1; dz++) {
              const hx = hash3(gx + dx, gy + dy, gz + dz, seed + 41);
              if (hx > l.amount * 0.55) continue;
              const cx =
                (gx + dx + hash3(gx + dx, gy + dy, gz + dz, seed + 42)) * cell;
              const cy =
                (gy + dy + hash3(gx + dx, gy + dy, gz + dz, seed + 43)) * cell;
              const cz =
                (gz + dz + hash3(gx + dx, gy + dy, gz + dz, seed + 44)) * cell;
              const rr =
                0.0006 + 0.0006 * hash3(gx + dx, gy + dy, gz + dz, seed + 45);
              m = Math.max(
                m,
                1 -
                  smooth(
                    rr * 0.5,
                    rr,
                    Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz),
                  ),
              );
            }
        // more over the nose and the cheeks
        const w =
          1 - smooth(0.02, 0.05, Math.hypot(p[0], p[1] - nose[1] + 0.008));
        if (m * w > 0.01) counts.freckles++;
        k = mix(k, mul(k, [0.78, 0.62, 0.5]), m * w * 0.7);
      }
      if (l.kind === "wrinkles" && onHead && front) {
        let m = 0;
        for (const e of eyes) {
          const x = (p[0] - e.c[0]) * e.s,
            y = p[1] - e.c[1];
          // forehead: three soft horizontal lines above the brows
          for (const yy of [0.031, 0.04, 0.049]) {
            const len = 0.024 - (yy - 0.031) * 0.3;
            if (x > -0.022 && x < len)
              m = Math.max(
                m,
                (1 -
                  smooth(
                    0.0003,
                    0.0011,
                    Math.abs(y - yy - 0.002 * Math.cos(x * 90)),
                  )) *
                  0.8,
              );
          }
          // crow's feet at the outer corner
          for (const ang of [-0.45, -0.1, 0.25]) {
            const ox = eyeHalf + 0.004,
              oy = 0.001;
            const d = segDist(
              [x, y],
              [ox, oy],
              [ox + 0.012 * Math.cos(ang), oy + 0.012 * Math.sin(ang)],
            );
            m = Math.max(
              m,
              (1 - smooth(0.0003, 0.0009, d.d)) * (1 - d.t * 0.7),
            );
          }
          // nasolabial fold: from beside the nose wing to past the mouth corner
          const fold = segDist(
            [x, y],
            [0.016, nose[1] - e.c[1] + 0.002],
            [0.027, mouth[1] - e.c[1] - 0.008],
          );
          m = Math.max(m, (1 - smooth(0.0006, 0.002, fold.d)) * 0.8);
        }
        if (m > 0.02) counts.wrinkles++;
        k = mix(k, scale(k, 0.72), m * l.amount);
      }
      if (l.kind === "stubble" && onHead) {
        // jaw, chin, upper lip and the lower cheeks, under a line from the ear lobe to the nose wing
        const lineY = nose[1] - 0.012 + Math.abs(p[0]) * 0.12;
        const inside =
          p[1] < lineY &&
          p[1] > chin[1] - 0.045 &&
          !/lips/.test(leaf) &&
          Math.abs(p[0]) < 0.075;
        const lipGap =
          Math.hypot((p[0] - mouth[0]) / 0.026, (p[1] - mouth[1]) / 0.009) < 1;
        if (inside && !lipGap) {
          const edge = smooth(0, 0.008, lineY - p[1]);
          const grain =
            0.65 +
            0.35 * noise3(p[0] * 2500, p[1] * 2500, p[2] * 2500, seed + 9);
          const m = edge * grain * l.amount;
          if (m > 0.05) counts.stubble++;
          k = mix(k, mul(k, [0.62, 0.62, 0.66]), m * 0.75);
          r = Math.max(r, 0.7);
        }
      }
      if (l.kind === "dirt") {
        // smudges, more on the hands, the feet and the lower legs, and where things touch the ground
        const low = 1 - smooth(0.05, 0.55, p[1]);
        const hands =
          /palm|hand_back|thumb|index|middle|ring|little|forearm/.test(leaf)
            ? 0.6
            : 0;
        const w = Math.max(low, hands, 0.25);
        const nz = fbm3(p[0] * 40, p[1] * 40, p[2] * 40, seed + 21) * 0.5 + 0.5;
        const m = smooth(0.55, 0.75, nz * w + (1 - w) * 0.3) * l.amount;
        if (m > 0.05) counts.dirt++;
        k = mix(k, mul(k, [0.62, 0.55, 0.45]), m * 0.8);
        r = Math.max(r, rough0 + 0.25 * m);
      }
      if (l.kind === "scar") {
        const d =
          Math.abs(p[2] - l.a[2]) < 0.03 && n[2] > 0.1
            ? segDist([p[0], p[1]], [l.a[0], l.a[1]], [l.b[0], l.b[1]])
            : { d: 1, t: 0 };
        const along = 1 - Math.pow(Math.abs(d.t - 0.5) * 2, 3);
        const wC = 0.0007 * along + 0.0002,
          wE = 0.0016 * along + 0.0003;
        if (d.d < wE * 1.5) {
          const centre = 1 - smooth(wC * 0.5, wC, d.d);
          const rim = (1 - smooth(wC, wE, d.d)) * (1 - centre);
          k = mix(
            k,
            mix(scale(k, 1.12), [0.86, 0.62, 0.6], 0.35),
            centre * l.amount,
          );
          k = mix(k, mul(k, [0.8, 0.66, 0.64]), rim * l.amount * 0.7);
          // stitch marks across it
          const st =
            Math.abs(((d.t * 6) % 1) - 0.5) < 0.06 && d.d < wE * 1.4 ? 0.5 : 0;
          k = mix(k, mul(k, [0.78, 0.64, 0.62]), st * l.amount);
          r = Math.min(r, 0.45);
          if (centre > 0.3) counts.scar++;
        }
      }
    }
    // lips
    {
      const x = p[0] - mouth[0],
        y = p[1] - mouth[1];
      const w = eyeGap * 0.6;
      const xr = Math.abs(x) / w;
      if (xr < 1.15 && Math.abs(y) < 0.016 && p[2] > mouth[2] - 0.02) {
        const top =
          0.0052 * (1 - xr * xr) * (1 - 0.35 * Math.exp(-((x / 0.004) ** 2))) +
          0.0004;
        const bot = -0.0082 * Math.sqrt(Math.max(0, 1 - xr * xr)) - 0.0004;
        const inUp = y < top ? 1 - smooth(-0.0008, 0.0006, y - top) : 0;
        const m = y >= 0 ? inUp : 1 - smooth(-0.0012, 0.0008, bot - y);
        const shape = xr < 1 ? m : 0;
        if (shape > 0.02) {
          counts.lips++;
          // the lower lip lighter in its middle, the upper lip darker (it faces down)
          const lift =
            y < 0
              ? 1 + 0.06 * (1 - smooth(0, 0.006, Math.abs(y + 0.004)))
              : 0.93;
          k = mix(
            k,
            scale(mul(k, lipTint), lift),
            clamp01(shape * 0.75 * lipK),
          );
          // the mouth line: dark and thin, fading at the corners
          const line = 1 - smooth(0.0002, 0.0007, Math.abs(y - 0.0003));
          k = mix(k, scale(k, 0.42), line * (1 - xr * 0.6) * 0.9);
          r = Math.min(r, 0.42);
        }
      }
    }
    // eyes and brows (front view of each eye; only where the face looks forward)
    if (onHead && n[2] > 0.05)
      for (const e of eyes) {
        const x = (p[0] - e.c[0]) * e.s,
          y = p[1] - e.c[1];
        if (Math.abs(x) > 0.032 || Math.abs(y) > 0.03 || p[2] < e.c[2] - 0.02)
          continue;
        // brow: strokes along the shape, thick at the inner end
        const bl = lineDist(
          x,
          y,
          browShape.map(([bx, by]) => [bx * (eyeHalf / 0.017), by - 0.001]),
        );
        const bpts = browShape.map(([bx, by]) => [
          bx * (eyeHalf / 0.017),
          by - 0.001,
        ]);
        // square at the inner end, tapering to a point at the tail
        const bw =
          0.0032 * browW * Math.max(0.15, 1 - Math.pow(bl.at, 1.6) * 0.85);
        if (
          bl.d < bw * 1.1 &&
          x >= bpts[0][0] &&
          x <= bpts[bpts.length - 1][0] + 0.001
        ) {
          // hair-like strokes slanting outward
          const stroke =
            0.6 +
            0.4 *
              Math.sin(
                (x * 3800 + y * 2400) *
                  (1 + 0.2 * noise3(x * 900, y * 900, 0, seed)),
              );
          const m =
            (1 - smooth(bw * 0.8, bw * 1.0, bl.d)) *
            (0.88 + 0.12 * stroke) *
            (1 - smooth(0, 0.0012, x - bpts[0][0]) * 0) *
            smooth(bpts[0][0] - 0.0001, bpts[0][0] + 0.0006, x);
          if (m > 0.05) counts.brow++;
          k = mix(k, browCol, clamp01(m));
          r = Math.max(r, 0.7);
        }
        // the almond: corners at -half and +half, upper lid arc and lower lid arc
        const hw = eyeHalf;
        const u = x / hw;
        if (Math.abs(u) > 1.45) continue;
        const up = (1 - u * u) * hw * 0.3 + 0.0006 * u; // the outer corner a little higher
        const lo = -(1 - u * u) * hw * 0.17 + 0.0006 * u;
        if (closed) {
          // the closed lid: a line just under the middle, lashes pointing down
          const lidY = -(1 - u * u) * hw * 0.08 + 0.0006 * u;
          if (Math.abs(u) < 1.12) {
            const lw = 0.00045 + 0.0003 * (1 - Math.abs(u));
            const m = 1 - smooth(lw * 0.6, lw * 1.6, Math.abs(y - lidY));
            k = mix(k, [0.1, 0.07, 0.06], m * 0.92);
            // lashes: the line thickens toward the outer corner, a short flick down past it
            if (u > 0.9 && u < 1.3) {
              const wy = lidY - (u - 1) * hw * 0.25;
              const mw = 1 - smooth(0.0003, 0.0009, Math.abs(y - wy));
              k = mix(k, [0.1, 0.07, 0.06], mw * 0.8 * (1 - smooth(1, 1.3, u)));
            }
            // a slightly darker lid above the line
            if (y > lidY && y < up * 0.9) k = mix(k, scale(k, 0.9), 0.4);
            if (m > 0.1) counts.eye++;
          }
          continue;
        }
        const inside = Math.abs(u) < 1 && y < up && y > lo;
        if (inside) {
          counts.eye++;
          // white, shaded under the upper lid
          let ec: RGB = mix([0.86, 0.83, 0.79], base, 0.3);
          ec = scale(
            ec,
            0.82 + 0.18 * smooth(0, 0.6, (up - y) / (up - lo + 1e-9)),
          );
          // iris and pupil, the iris cut by the upper lid
          const ir = hw * 0.4;
          const ic = [0.0003 * e.s, 0.0004];
          const di = Math.hypot(x - ic[0], y - ic[1]);
          if (di < ir) {
            const rim = smooth(ir * 0.75, ir, di);
            let icol: RGB = mix(iris, scale(iris, 0.45), rim);
            icol = mix(
              icol,
              scale(iris, 1.35),
              (1 - smooth(0, ir * 0.7, di)) * 0.25,
            );
            ec = icol;
            if (di < ir * 0.42) ec = [0.03, 0.025, 0.025];
            // a small catch-light, up and toward the outer corner
            if (
              Math.hypot(x - ic[0] - ir * 0.35, y - ic[1] - ir * 0.35) <
              ir * 0.16
            )
              ec = [0.92, 0.92, 0.9];
          }
          // shadow of the lid on the eye's top
          ec = scale(ec, 0.65 + 0.35 * smooth(0, 0.0018, up - y));
          k = ec;
          r = 0.15;
        }
        // lid line: the upper lid's edge, thick, running a little past the outer corner
        if (Math.abs(u) < 1.25) {
          const lw = 0.00045 + 0.0005 * smooth(-0.4, 1, u);
          const dUp = Math.abs(y - up);
          const m =
            (1 - smooth(lw * 0.5, lw * 1.5, dUp)) *
            (Math.abs(u) > 1 ? 1 - smooth(1, 1.25, Math.abs(u)) : 1);
          k = mix(k, [0.09, 0.06, 0.05], m * 0.95);
          // lashes: the lid line thickens toward the outer corner and flicks up past it (a wing)
          if (u > 0.95 && u < 1.4) {
            const wy = up + (u - 1) * hw * 0.5;
            const ww = 0.0007 * (1 - smooth(1, 1.4, u));
            const mw = 1 - smooth(ww * 0.5, ww * 1.3, Math.abs(y - wy));
            k = mix(k, [0.09, 0.06, 0.05], mw * 0.9);
          }
          // the lower lid: thin and soft
          const ml =
            (1 - smooth(0.0002, 0.0007, Math.abs(y - lo))) *
            (Math.abs(u) < 1 ? 1 : 0);
          k = mix(k, scale(k, 0.55), ml * 0.55);
          // the lid above the line a little darker, fading up to the socket
          if (Math.abs(u) < 1 && y > up)
            k = mix(k, scale(k, 0.88), (1 - smooth(0, 0.003, y - up)) * 0.6);
        }
      }
    // nails: on the finger tips' back side, and the toe tips' top
    {
      for (const q of tips) {
        const d = Math.hypot(p[0] - q.tip[0], p[1] - q.tip[1], p[2] - q.tip[2]);
        if (d > 0.013) continue;
        // the back of the finger: away from the palm, read from the knuckle-to-tip line and the normal
        const ax = [
          q.tip[0] - q.knuckle[0],
          q.tip[1] - q.knuckle[1],
          q.tip[2] - q.knuckle[2],
        ];
        const al = Math.hypot(ax[0], ax[1], ax[2]) || 1;
        const along =
          ((p[0] - q.knuckle[0]) * ax[0] +
            (p[1] - q.knuckle[1]) * ax[1] +
            (p[2] - q.knuckle[2]) * ax[2]) /
          al;
        const facing = n[0] * q.back[0] + n[1] * q.back[1] + n[2] * q.back[2];
        if (along < al - 0.013 || facing < 0.3) continue;
        const m =
          smooth(al - 0.013, al - 0.01, along) * smooth(0.3, 0.55, facing);
        if (m > 0.05) counts.nails++;
        k = mix(k, mix(scale(base, 1.12), [0.93, 0.78, 0.76], 0.5), m * 0.8);
        r = Math.min(r, 0.3);
      }
      for (const q of toeTips) {
        const d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
        if (d > 0.014 || n[1] < 0.25) continue;
        const m = (1 - smooth(0.005, 0.011, d)) * smooth(0.25, 0.45, n[1]);
        if (m > 0.05) counts.nails++;
        k = mix(k, mix(scale(base, 1.1), [0.9, 0.78, 0.74], 0.45), m * 0.75);
        r = Math.min(r, 0.3);
      }
    }
    // underwear: briefs below the waist down to the leg rings, and a top for the female base
    if (spec.underwear ?? true) {
      const waist = navel[1] - 0.075;
      // the leg openings: a plane rising from the crotch to the hips, the same front and back
      const briefs =
        p[1] < waist &&
        p[1] > crotchY - 0.005 + Math.max(0, Math.abs(p[0]) - 0.012) * 0.75 &&
        !/arm|hand|palm|thumb|index|middle|ring|little/.test(leaf);
      // the top: a cup round each nipple (front) and a band under them all round the chest
      const ny = nipples[0][1];
      const cup =
        n[2] > -0.2 &&
        nipples.some(
          (q) =>
            Math.hypot(p[0] - q[0], (p[1] - q[1]) * 1.15) < 0.058 &&
            p[2] > q[2] - 0.08,
        );
      const band =
        p[1] < ny - 0.035 &&
        p[1] > ny - 0.06 &&
        /^(left_breast|right_breast|chest|upper_back|belly|lower_back)$/.test(
          leaf,
        );
      const top =
        female &&
        (spec.top ?? true) &&
        /^(left_breast|right_breast|chest|upper_back|belly|lower_back)$/.test(
          leaf,
        ) &&
        (cup || band);
      if (briefs || top) {
        counts.underwear++;
        const cloth: RGB = [0.8, 0.78, 0.75];
        const weave =
          0.97 + 0.03 * noise3(p[0] * 3000, p[1] * 3000, p[2] * 3000, seed + 5);
        k = scale(mix(cloth, k, 0.06), weave * (1 + h * 0.04));
        r = 0.85;
      }
    }
    col[i * 3] = clamp01(k[0]);
    col[i * 3 + 1] = clamp01(k[1]);
    col[i * 3 + 2] = clamp01(k[2]);
    rgh[i] = clamp01(r);
  }
  // pad past the chart borders so filtering never reads the empty atlas
  const src = padSources(filled, S, 8);
  padFrom(col, 3, src);
  padFrom(rgh, 1, src);
  const baseColor = new Uint8ClampedArray(S * S * 4);
  const orm = new Uint8ClampedArray(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    baseColor[i * 4] = Math.round(col[i * 3] * 255);
    baseColor[i * 4 + 1] = Math.round(col[i * 3 + 1] * 255);
    baseColor[i * 4 + 2] = Math.round(col[i * 3 + 2] * 255);
    baseColor[i * 4 + 3] = 255;
    orm[i * 4] = 255;
    orm[i * 4 + 1] = Math.round(rgh[i] * 255);
    orm[i * 4 + 2] = 0;
    orm[i * 4 + 3] = 255;
  }
  const hex = (c: RGB) =>
    "#" +
    c
      .map((x) =>
        Math.round(clamp01(x) * 255)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("");
  const lines = [
    `skin tone ${tone.toFixed(2)} (${hex(base)}), facet variation ${(variation * 100).toFixed(0)} %, flush ${flushK}, roughness ${rough0}; ${S} x ${S}, ${cov.covered} texels painted.`,
    `eyes ${closed ? "closed" : "open"} (iris ${hex(iris)}, ${counts.eye} texels), brows ${spec.brows?.shape ?? "straight"} ${hex(browCol)} (${counts.brow} texels), lips ${counts.lips} texels, nails ${counts.nails} texels${(spec.underwear ?? true) ? `, underwear ${counts.underwear} texels` : ", underwear off"}.`,
  ];
  for (const l of layers)
    lines.push(
      `layer ${l.kind} ${l.amount}: ${counts[l.kind]} texels${l.kind === "scar" ? ` at [${l.a.map((x, j) => ((x + l.b[j]) / 2).toFixed(3)).join(", ")}] m` : ""}.`,
    );
  return {
    size: S,
    baseColor,
    orm,
    lines,
    ms: Math.round(performance.now() - t0),
  };
}

/** The female base has breasts: the chest sticks out further at the nipples than at the sternum. */
function isFemale(f: FixedMesh, P: Float64Array): boolean {
  const most = (name: string) => {
    let z = -Infinity;
    for (const r of f.regions)
      if (r.name === name)
        for (const v of r.vertices) z = Math.max(z, P[v * 3 + 2]);
    return z;
  };
  return most("left_breast") - most("chest") > 0.004;
}

/** A named place: a landmark, or the surface point of a leaf region nearest its centre. */
function placeOf(f: FixedMesh, P: Float64Array, name: string): V3 {
  if (f.landmarks.some((l) => l.name === name))
    return landmarkAt(f, name, P) as V3;
  const r = f.regions.find((x) => x.name === name);
  if (!r || !r.vertices.length) {
    const names = f.regions
      .filter((x) => (x.how as { leaf?: boolean })?.leaf)
      .map((x) => x.name);
    throw new Error(
      `skin: no landmark or region "${name}"; regions are ${names.slice(0, 12).join(", ")}, ...; landmarks ${f.landmarks
        .slice(0, 8)
        .map((l) => l.name)
        .join(", ")}, ...`,
    );
  }
  const c = [0, 0, 0];
  for (const v of r.vertices)
    for (let k = 0; k < 3; k++) c[k] += P[v * 3 + k] / r.vertices.length;
  let best = r.vertices[0];
  let bd = Infinity;
  for (const v of r.vertices) {
    const d = Math.hypot(
      P[v * 3] - c[0],
      P[v * 3 + 1] - c[1],
      P[v * 3 + 2] - c[2],
    );
    if (d < bd) ((bd = d), (best = v));
  }
  // in front of the region: the centre pushed to the surface along the vertex
  return [
    c[0] * 0.3 + P[best * 3] * 0.7,
    c[1] * 0.3 + P[best * 3 + 1] * 0.7,
    Math.max(c[2], P[best * 3 + 2]),
  ];
}

/**
 * A painted body as a glb: the frozen mesh with its stored UVs (or `uv`), the base colour and
 * occlusion-roughness-metallic maps, and its morphs as named morph targets.
 */
export function skinGlb(
  f: FixedMesh,
  maps: SkinMaps,
  opts: GlbOptions & { uv?: ArrayLike<number> } = {},
): GlbResult {
  const uv = opts.uv ?? f.carried.uv;
  if (!uv || uv.length !== (f.triangles.length / 3) * 6)
    throw new Error(
      "skin glb: the body has no UVs for its triangles; load a base (it stores them) or pass uv from bodyUVs",
    );
  const S = maps.size;
  const nt = f.triangles.length / 3;
  const mesh = toRegionMesh(f);
  const layout = {
    size: S,
    density: 0,
    margin: 0,
    uv: Float32Array.from(uv),
    chartOf: new Uint32Array(nt),
    charts: [],
    regionNames: mesh.regions.map((r) => r.name),
    stats: {
      charts: 1,
      coverage: 0,
      densityRange: [1e9, 1e9],
      worstStretch: 1,
      worstChart: 0,
      joined: 0,
    },
  } as unknown as UVLayout;
  const flat = {
    size: S,
    baseColor: maps.baseColor,
    metallicRoughness: maps.orm,
    emissive: new Uint8ClampedArray(S * S * 4),
    applied: ["skin"],
    lost: [],
    materials: [],
    bare: [],
    materialOfRegion: new Int32Array(mesh.regions.length).fill(-1),
    touched: {},
    decals: [],
    height: null,
    normal: null,
    effects: [],
    notes: [],
    ms: maps.ms,
  } as unknown as Flattened;
  const { uv: _uv, ...glbOpts } = opts;
  void _uv;
  return writeGlb(
    {
      mesh,
      layout,
      maps: flat,
      morphs: morphTargets(f),
    },
    { name: "body", texelFloor: 0, ...glbOpts },
  );
}

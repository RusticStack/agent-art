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
import { EYE } from "./head-eye.ts";

const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm3 = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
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
  /**
   * Face paint preset (default "strong"): "plain" (soft planes, natural lips), "strong" (the faceted
   * painted look: each face plane its own tone), "made-up" (strong planes, coloured lips, lid shadow,
   * winged liner, blush). Every value below overrides the preset's.
   */
  preset?: "plain" | "strong" | "made-up";
  /** 0 very light to 1 very dark (default 0.35). The undertone follows: pink when light, red-brown when dark. */
  tone?: number;
  /** Smooth tone variation over the surface (about 6 cm across, never per facet), share of the value (default 0.05). */
  variation?: number;
  /**
   * Strength of the painted planes, 0 to 1.5 (preset: plain 0.45, strong 0.9, made-up 0.85). Light
   * planes (forehead centre, nose bridge, cheekbone top, chin, every plane facing up) are warmer and
   * lighter; shadow planes (eye socket, under the cheekbone, nose sides and underside, under the
   * lower lip, under the jaw, every plane facing down) are painted dark plum. The body gets a third.
   */
  planes?: number;
  /** Warmth of ears, nose, cheeks, knuckles, elbows, knees, 0 to 1.5 (default 1). */
  flush?: number;
  /** Lip colour strength, 0 to 1.5 (default 1; made-up 1.3). */
  lips?: number;
  /** Lip colour, hex (default: the skin's own red; made-up "#9c3a48"). */
  lipColour?: string;
  /** Lip fullness, 0.6 to 1.4 (default 1): how far the lip shape reaches up, down and out. */
  lipFullness?: number;
  /** Iris colour, hex (default "#5b3b22", brown). */
  iris?: string;
  /** "open" (default) or "closed" (the blink: lid line and lashes only). */
  eyes?: "open" | "closed";
  /**
   * "natural" (default: the white visible, iris with a light lower side, pupil, a thin dark lash line
   * on the upper lid only, a soft crease), "painted" (dark almond, heavy upper lid) or "detailed".
   */
  eyeStyle?: "natural" | "painted" | "detailed";
  /** Eye size factor, 0.7 to 1.5 (default 1.05). */
  eyeSize?: number;
  /**
   * Eyebrows: colour hex (default "#2a1c14"), shape, thickness factor (default 1.7), angle of the
   * tail in degrees (default 3, relaxed), length factor (default 1).
   */
  brows?: {
    colour?: string;
    shape?: "straight" | "soft" | "arched";
    thickness?: number;
    angle?: number;
    length?: number;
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

/** Face paint presets: plane strength, lip strength and colour, liner and lid shadow, blush. */
const PRESETS: Record<
  string,
  {
    planes: number;
    lips: number;
    lipColour?: string;
    liner: number;
    lidShadow: number;
    blush: number;
  }
> = {
  plain: { planes: 0.45, lips: 0.8, liner: 0.7, lidShadow: 0, blush: 0 },
  strong: { planes: 1, lips: 1, liner: 1.2, lidShadow: 0, blush: 0 },
  "made-up": {
    planes: 0.85,
    lips: 1.3,
    lipColour: "#9c3a48",
    liner: 1.4,
    lidShadow: 0.6,
    blush: 0.5,
  },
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
  const presetName = spec.preset ?? "strong";
  const preset = PRESETS[presetName];
  if (!preset)
    throw new Error(
      `skin: preset "${presetName}" is not one of plain, strong, made-up`,
    );
  const variation = spec.variation ?? 0.05;
  const planeK = spec.planes ?? preset.planes;
  if (!(planeK >= 0 && planeK <= 1.5))
    throw new Error(`skin: planes ${planeK} is outside 0 to 1.5`);
  const flushK = spec.flush ?? 1;
  const lipK = spec.lips ?? preset.lips;
  const lipFull = spec.lipFullness ?? 1;
  if (!(lipFull >= 0.6 && lipFull <= 1.4))
    throw new Error(`skin: lipFullness ${lipFull} is outside 0.6 to 1.4`);
  const lipCol =
    (spec.lipColour ?? preset.lipColour)
      ? hexRGB((spec.lipColour ?? preset.lipColour)!, "lip colour")
      : null;
  const iris = hexRGB(spec.iris ?? "#5b3b22", "iris");
  const browCol = hexRGB(spec.brows?.colour ?? "#2a1c14", "brow colour");
  const browShape = BROWS[spec.brows?.shape ?? "straight"];
  if (!browShape)
    throw new Error(
      `skin: brow shape "${spec.brows?.shape}" is not one of straight, soft, arched`,
    );
  const browW = spec.brows?.thickness ?? 1.7;
  const browAngle = ((spec.brows?.angle ?? 3) * Math.PI) / 180;
  const browLen = spec.brows?.length ?? 1;
  const eyeStyle = spec.eyeStyle ?? "natural";
  if (
    eyeStyle !== "painted" &&
    eyeStyle !== "detailed" &&
    eyeStyle !== "natural"
  )
    throw new Error(
      `skin: eyeStyle "${eyeStyle}" is not one of natural, painted, detailed`,
    );
  const eyeSize = spec.eyeSize ?? 1.05;
  if (!(eyeSize >= 0.7 && eyeSize <= 1.5))
    throw new Error(`skin: eyeSize ${eyeSize} is outside 0.7 to 1.5`);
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
  const eyeHalf = eyeGap * 0.32 * eyeSize;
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
  // P7.10 paint zones of a base with eyeballs: the ball (white, iris, pupil by the angle off its
  // front pole), the socket's hidden back (a deep shade), the lid's rim band (the lash line on the
  // upper lid); the face's skin then paints no almond of its own
  const setOf = (n: string) =>
    new Set<number>(f.regions.find((r) => r.name === n)?.vertices ?? []);
  const ballSets = [setOf("left_eyeball"), setOf("right_eyeball")];
  const sockSets = [setOf("left_socket"), setOf("right_socket")];
  const hasBalls = ballSets[0].size > 0 && ballSets[1].size > 0;
  const zoneOf = new Int8Array(nf).fill(0); // 1 ball, 2 socket back, 3 lid rim
  const ballOfFace = new Int8Array(nf).fill(-1);
  if (hasBalls)
    for (let t = 0; t < nf; t++)
      for (let s = 0; s < 2; s++) {
        const cs = [0, 1, 2].map((q) => T[t * 3 + q]);
        const nb = cs.filter((v) => ballSets[s].has(v)).length,
          ns = cs.filter((v) => sockSets[s].has(v)).length;
        if (nb === 3) ((zoneOf[t] = 1), (ballOfFace[t] = s));
        else if (ns === 3) zoneOf[t] = 2;
        else if (ns === 2) zoneOf[t] = 3;
        if (zoneOf[t]) ballOfFace[t] = s;
      }
  const balls = ballSets.map((set) => {
    const vs = [...set];
    const c: V3 = [0, 1, 2].map(
      (q) => vs.reduce((a, v) => a + P[v * 3 + q], 0) / (vs.length || 1),
    ) as V3;
    // the front pole: the corner furthest forward on the unmoved base
    const pole = vs.reduce(
      (a, v) => (f.positions[v * 3 + 2] > f.positions[a * 3 + 2] ? v : a),
      vs[0] ?? 0,
    );
    return { c, pole };
  });
  // ---- the painted planes, one value per facet: + light plane, - shadow plane ----
  const g = eyeGap;
  const eyeY = (eyes[0].c[1] + eyes[1].c[1]) / 2;
  const gauss = (d: number, r: number) => Math.exp(-((d / r) ** 2));
  const HEAD =
    /^(scalp|forehead|nose|lips|chin|jaw|(left|right)_(brow|eye|cheek|ear))$/;
  const plane = new Float32Array(nf);
  // the lips by facet: 1 upper, 2 lower, +4 at the corners
  const lipOf = new Uint8Array(nf);
  const lipW = 0.37 * g * (0.85 + 0.15 * lipFull);
  const lipT = 0.13 * g * lipFull;
  const lipB = 0.19 * g * lipFull;
  const Lp: V3 = [0, 0.55, 0.835];
  for (let t = 0; t < nf; t++) {
    const n: V3 = [FN[t * 3], FN[t * 3 + 1], FN[t * 3 + 2]];
    const c: V3 = [0, 0, 0];
    for (let k = 0; k < 3; k++)
      for (let j = 0; j < 3; j++) c[j] += P[T[t * 3 + k] * 3 + j] / 3;
    // painted light: planes facing up and forward lighter, facing down darker
    const v = Math.max(
      -1,
      Math.min(1, (n[0] * Lp[0] + n[1] * Lp[1] + n[2] * Lp[2] - 0.45) * 1.3),
    );
    const leaf = leafCache[t];
    if (!HEAD.test(leaf) || c[1] < chin[1] - 0.09) {
      plane[t] = v * 0.5 * 0.34;
      continue;
    }
    const ax = Math.abs(c[0]);
    const sx = c[0] >= 0 ? 1 : -1;
    const eye = eyes[sx > 0 ? 0 : 1].c;
    const out: V3 = [sx, 0, 0];
    const nOut = n[0] * out[0];
    // lips
    const lx = ax / lipW;
    const ly = c[1] - mouth[1] - 0.12 * lipT * lx * lx;
    if (lx < 1 && c[2] > mouth[2] - 0.02 && n[2] > -0.3) {
      const top = lipT * (1 - lx * lx) * (1 - 0.25 * gauss(lx, 0.25)) + 0.0004;
      const bot = -lipB * Math.sqrt(1 - lx * lx) - 0.0004;
      if (ly >= 0 && ly < top) lipOf[t] = 1;
      else if (ly < 0 && ly > bot) lipOf[t] = 2;
      if (lipOf[t] && lx > 0.72) lipOf[t] |= 4;
    }
    let s = v * 0.4;
    // light planes
    s +=
      0.5 *
      gauss(Math.hypot(ax / 0.55, (c[1] - (eyeY + 0.8 * g)) / 0.45), g) *
      smooth(0.4, 0.7, n[2]);
    if (
      ax < 0.1 * g &&
      c[1] < eyeY - 0.05 * g &&
      c[1] > nose[1] + 0.08 * g &&
      n[2] > 0.7
    )
      s += 0.6;
    s +=
      0.5 *
      gauss(
        Math.hypot(ax - Math.abs(eye[0]) * 1.12, c[1] - (eyeY - 0.42 * g)),
        0.28 * g,
      ) *
      smooth(-0.15, 0.1, n[1]);
    s +=
      0.45 *
      gauss(Math.hypot(ax, c[1] - (chin[1] + 0.22 * g)), 0.22 * g) *
      smooth(0.4, 0.6, n[2]);
    // shadow planes
    s -=
      0.55 *
      gauss(
        Math.hypot(ax - Math.abs(eye[0]), c[1] - eyeY - 0.06 * g),
        0.36 * g,
      );
    s -=
      0.6 *
      gauss(
        Math.hypot(ax - Math.abs(eye[0]) * 1.08, c[1] - (nose[1] - 0.2 * g)),
        0.3 * g,
      ) *
      smooth(0.1, 0.35, nOut);
    if (
      ax > 0.06 * g &&
      ax < 0.32 * g &&
      c[1] < eyeY - 0.1 * g &&
      c[1] > nose[1] - 0.12 * g &&
      c[2] > nose[2] - 0.035 &&
      Math.abs(n[0]) > 0.3
    )
      s -= 0.7;
    if (
      Math.hypot(c[0], c[1] - nose[1], c[2] - nose[2]) < 0.38 * g &&
      n[1] < -0.25
    )
      s -= 0.9;
    if (
      c[1] < mouth[1] - 0.1 * g &&
      c[1] > mouth[1] - 0.36 * g &&
      ax < 0.3 * g &&
      !lipOf[t] &&
      n[1] < 0.15 &&
      c[2] > mouth[2] - 0.03
    )
      s -= 0.6;
    if (n[1] < -0.3 && c[1] < chin[1] + 0.15 * g) s -= 0.3;
    // ears: the bowl and the planes that turn away darker, the rim's outer face as it is
    if (/_ear$/.test(leaf) && nOut < 0.4) s -= 0.45;
    plane[t] = Math.max(-1.25, Math.min(1, s));
  }
  const cov = cover({ size: S, uv: layout.uv } as unknown as UVLayout);
  const col = new Float32Array(S * S * 3);
  const rgh = new Float32Array(S * S);
  const filled = new Uint8Array(S * S);
  const counts = {
    eye: 0,
    brow: 0,
    lips: 0,
    nostrils: 0,
    nails: 0,
    underwear: 0,
    scar: 0,
    freckles: 0,
    wrinkles: 0,
    stubble: 0,
    dirt: 0,
  };
  // the painted planes as a smooth field: per corner the area-weighted mean of its faces, read
  // across each face from its corners, so no tone step sits on a facet edge (a step drawn on the
  // texel grid shows as a stair line) and the paint runs on unbroken across UV seams
  const nvx = P.length / 3;
  const planeV = new Float32Array(nvx);
  {
    const wsum = new Float32Array(nvx);
    for (let t = 0; t < nf; t++) {
      const a = T[t * 3],
        b = T[t * 3 + 1],
        c = T[t * 3 + 2];
      const ar = Math.hypot(
        (P[b * 3 + 1] - P[a * 3 + 1]) * (P[c * 3 + 2] - P[a * 3 + 2]) -
          (P[b * 3 + 2] - P[a * 3 + 2]) * (P[c * 3 + 1] - P[a * 3 + 1]),
        (P[b * 3 + 2] - P[a * 3 + 2]) * (P[c * 3] - P[a * 3]) -
          (P[b * 3] - P[a * 3]) * (P[c * 3 + 2] - P[a * 3 + 2]),
        (P[b * 3] - P[a * 3]) * (P[c * 3 + 1] - P[a * 3 + 1]) -
          (P[b * 3 + 1] - P[a * 3 + 1]) * (P[c * 3] - P[a * 3]),
      );
      for (const v of [a, b, c])
        ((planeV[v] += plane[t] * ar), (wsum[v] += ar));
    }
    for (let v = 0; v < nvx; v++)
      planeV[v] = wsum[v] > 0 ? planeV[v] / wsum[v] : 0;
  }
  const male = !female;
  const earTops = (["left", "right"] as const).map((s) => L(`${s}_ear_top`));
  const jawC = L("chin");
  const shade = (i: number, t: number, b1: number, b2: number) => {
    const b0 = 1 - b1 - b2;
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
    if (zoneOf[t] === 1) {
      let e: RGB;
      {
        const b = balls[ballOfFace[t]];
        const fw = norm3(
          sub3([P[b.pole * 3], P[b.pole * 3 + 1], P[b.pole * 3 + 2]], b.c),
        );
        const d = norm3(sub3(p, b.c));
        const ang =
          (Math.acos(Math.max(-1, Math.min(1, dot3(fw, d)))) * 180) / Math.PI;
        const white: RGB = mix([0.9, 0.87, 0.83], base, 0.18);
        const ia = EYE.irisAngle;
        e = closed
          ? // painted shut: the ball in the lid's skin with the closed lash line across its middle
            mix(
              mul(base, [0.95, 0.88, 0.88]),
              [0.09, 0.06, 0.06],
              (1 - smooth(0.04, 0.09, Math.abs(d[1]))) * (ang < 70 ? 0.9 : 0),
            )
          : ang < ia * 0.4
            ? [0.05, 0.04, 0.04]
            : ang < ia
              ? mix(iris, scale(iris, 0.55), smooth(ia * 0.75, ia, ang))
              : scale(white, 1 - 0.25 * smooth(ia, 90, ang));
        if (closed ? ang < 70 && Math.abs(d[1]) < 0.09 : ang < ia) counts.eye++;
      }
      col[i * 3] = clamp01(e[0]);
      col[i * 3 + 1] = clamp01(e[1]);
      col[i * 3 + 2] = clamp01(e[2]);
      rgh[i] = 0.12;
      return;
    }
    // a small smooth variation of value and hue over the surface (about 6 cm across), never per
    // facet: the facet-to-facet change comes from the light on the flat planes
    const h = 0.5 * fbm3(p[0] * 16, p[1] * 16, p[2] * 16, seed + 3);
    const h2 = 0.5 * fbm3(p[0] * 11 + 7, p[1] * 11, p[2] * 11, seed + 5);
    let k: RGB = scale(base, 1 + h * 2 * variation);
    k = mul(k, [1 + h2 * variation * 0.6, 1, 1 - h2 * variation * 0.6]);
    // colour temperature by zone: a man's jaw, chin and upper lip a little cooler (beard shadow)
    if (male) {
      const dj = Math.hypot(
        p[0] * 0.8,
        p[1] - (jawC[1] + 0.012),
        (p[2] - jawC[2] + 0.03) * 0.8,
      );
      const cool =
        (1 - smooth(0.03, 0.06, dj)) *
        smooth(-0.2, 0.2, n[2] + 0.3) *
        (p[1] < nose[1] - 0.008 ? 1 : 0);
      k = mix(k, mul(k, [0.93, 0.95, 1.0]), cool * 0.6);
    }
    // the painted planes: warm light planes, red-brown mid tones, dark plum shadow planes
    {
      const s = (b0 * planeV[a] + b1 * planeV[bb] + b2 * planeV[c]) * planeK;
      if (s > 0) k = mix(k, mul(k, [1.16, 1.08, 0.98]), Math.min(1, s));
      else if (s < 0) {
        k = mix(k, mul(k, [0.93, 0.8, 0.78]), Math.min(1, -s * 1.6));
        k = mix(
          k,
          mul(k, mix([0.74, 0.5, 0.48], [0.66, 0.5, 0.58], tone)),
          smooth(0.3, 1.1, -s),
        );
      }
    }
    let r = rough0;
    // warm zones
    let fl = 0;
    // ears: by distance from the ear, so the warmth fades across the root instead of stepping
    for (const q of earTops)
      fl = Math.max(
        fl,
        0.42 *
          (1 -
            smooth(
              0.012,
              0.03,
              Math.hypot(p[0] - q[0], (p[1] - q[1] + 0.022) * 0.7, p[2] - q[2]),
            )),
      );
    fl = Math.max(
      fl,
      0.3 *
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
                    0.0016,
                    Math.abs(y - yy - 0.002 * Math.cos(x * 90)),
                  )) *
                  0.45,
              );
          }
          // crow's feet at the outer corner
          for (const ang of [-0.45, -0.1, 0.25]) {
            // from just past the eye's corner (the painted eye's size does not move them), short,
            // and only on planes that still face forward (not round the side of the head)
            const ox = eyeGap * 0.32 + 0.002,
              oy = 0.001;
            const d = segDist(
              [x, y],
              [ox, oy],
              [ox + 0.008 * Math.cos(ang), oy + 0.008 * Math.sin(ang)],
            );
            m = Math.max(
              m,
              (1 - smooth(0.0003, 0.0009, d.d)) *
                (1 - d.t * 0.7) *
                (1 - smooth(0.6, 0.85, n[0] * e.s)),
            );
          }
          // nasolabial fold: from beside the nose wing to past the mouth corner
          const fold = segDist(
            [x, y],
            [0.019 - Math.abs(e.c[0]), nose[1] - e.c[1] + 0.002],
            [0.028 - Math.abs(e.c[0]), mouth[1] - e.c[1] - 0.008],
          );
          m = Math.max(m, (1 - smooth(0.0006, 0.002, fold.d)) * 0.8);
        }
        if (m > 0.02) counts.wrinkles++;
        k = mix(k, scale(k, 0.8), m * l.amount);
      }
      if (l.kind === "stubble" && onHead) {
        // jaw, chin, upper lip and the lower cheeks, under a line from the ear lobe to the nose wing
        const lineY = nose[1] - 0.012 + Math.abs(p[0]) * 0.12;
        const inside =
          p[1] < lineY &&
          p[1] > chin[1] - 0.03 &&
          !/lips/.test(leaf) &&
          Math.abs(p[0]) < 0.075;
        const lipGap =
          Math.hypot((p[0] - mouth[0]) / 0.026, (p[1] - mouth[1]) / 0.009) < 1;
        if (inside && !lipGap) {
          // soft at the cheek line and under the jaw, and an even shadow (no grain: at game sizes
          // a fine grain reads as speckle)
          const edge =
            smooth(0, 0.008, lineY - p[1]) *
            smooth(chin[1] - 0.03, chin[1] - 0.005, p[1]);
          const grain =
            0.9 + 0.1 * fbm3(p[0] * 300, p[1] * 300, p[2] * 300, seed + 9);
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
    // lips: by facet (the paint follows the lip planes, so an open jaw carries it with them), the
    // upper lip darker (it faces down), the lower lip fuller and lighter, the corners dark
    if (lipOf[t]) {
      counts.lips++;
      const upper = (lipOf[t] & 3) === 1;
      const corner = (lipOf[t] & 4) !== 0;
      const tint = lipCol
        ? mix(mul(k, lipTint), mul(lipCol, [1.6, 1.6, 1.6]), 0.6)
        : mul(k, lipTint);
      let lc = scale(tint, upper ? 0.8 : 1.04);
      lc = mix(lc, [0.62, 0.42, 0.45], upper ? 0.08 : 0);
      if (corner) lc = scale(lc, 0.72);
      k = mix(k, lc, clamp01(0.62 * lipK));
      // the mouth line: dark, along the lips' meeting edge, thicker at the corners
      const ax = Math.abs(p[0] - mouth[0]) / lipW;
      const ly = p[1] - mouth[1] - 0.12 * lipT * ax * ax;
      const lw = 0.00035 + 0.0003 * ax;
      const line = 1 - smooth(lw, lw * 2.2, Math.abs(ly));
      k = mix(k, mul(scale(k, 0.35), [1, 0.85, 0.9]), line * 0.9);
      r = Math.min(r, 0.42);
    }
    // nostrils: dark ovals on the nose's underside
    if (n[1] < 0.1)
      for (const sx of [1, -1]) {
        const q: V3 = [
          nose[0] + sx * 0.095 * eyeGap,
          nose[1] - 0.105 * eyeGap,
          nose[2] - 0.17 * eyeGap,
        ];
        const d = Math.hypot(
          (p[0] - q[0]) / (0.05 * eyeGap),
          (p[1] - q[1]) / (0.04 * eyeGap),
          (p[2] - q[2]) / (0.07 * eyeGap),
        );
        if (d < 1.3) {
          counts.nostrils++;
          k = mix(
            k,
            mul(scale(k, 0.28), [1, 0.8, 0.9]),
            1 - smooth(0.8, 1.2, d),
          );
        }
      }
    // blush on the cheekbones (the made-up preset)
    if (preset.blush > 0 && onHead && n[2] > 0.2)
      for (const e of eyes) {
        const w = gauss(
          Math.hypot(p[0] - e.c[0] * 1.15, p[1] - (eyeY - 0.45 * eyeGap)),
          0.3 * eyeGap,
        );
        k = mix(k, mul(k, [1.04, 0.82, 0.84]), w * preset.blush);
      }
    // eyes and brows (front view of each eye; only where the face looks forward)
    if (onHead && n[2] > 0.05)
      for (const e of eyes) {
        const x = (p[0] - e.c[0]) * e.s,
          y = p[1] - e.c[1];
        if (Math.abs(x) > 0.036 || Math.abs(y) > 0.032 || p[2] < e.c[2] - 0.02)
          continue;
        // brow: a thick dark angular block along the shape, square at the inner end, tapering to the
        // tail; turned by the angle round its inner end and stretched by the length
        const sc = (eyeGap * 0.32) / 0.017;
        const bpts = browShape.map(([bx, by]) => {
          const x0 = browShape[0][0] * sc;
          const dx = (bx * sc - x0) * browLen;
          const dy = by - 0.0005 - browShape[0][1];
          return [
            x0 + dx * Math.cos(browAngle) - dy * Math.sin(browAngle),
            browShape[0][1] +
              dx * Math.sin(browAngle) +
              dy * Math.cos(browAngle),
          ] as [number, number];
        });
        const bl = lineDist(x, y, bpts);
        const bw = 0.0017 * browW * (1 - 0.45 * Math.pow(bl.at, 1.3));
        // the inner end: cut square to the first segment
        const ux = bpts[1][0] - bpts[0][0],
          uy = bpts[1][1] - bpts[0][1];
        const ul = Math.hypot(ux, uy) || 1;
        const along0 = ((x - bpts[0][0]) * ux + (y - bpts[0][1]) * uy) / ul;
        const lx = bpts.length - 1;
        const vx = bpts[lx][0] - bpts[lx - 1][0],
          vy = bpts[lx][1] - bpts[lx - 1][1];
        const vl = Math.hypot(vx, vy) || 1;
        const alongN = ((x - bpts[lx][0]) * vx + (y - bpts[lx][1]) * vy) / vl;
        if (bl.d < bw * 1.2 && along0 > -0.0003 && alongN < 0.0012) {
          const m =
            (1 - smooth(bw * 0.88, bw * 1.05, bl.d)) *
            smooth(-0.0003, 0.0001, along0) *
            (1 - smooth(0, 0.0012, alongN));
          if (m > 0.05) counts.brow++;
          k = mix(k, browCol, clamp01(m * 0.88));
          r = Math.max(r, 0.7);
        }
        if (hasBalls) continue;
        // the almond: corners at -half and +half, upper lid arc and lower lid arc
        const hw = eyeHalf;
        const u = x / hw;
        if (Math.abs(u) > 1.6) continue;
        const up = (1 - u * u) * hw * 0.32 + 0.0008 * u; // the outer corner a little higher
        const lo = -(1 - u * u) * hw * 0.17 + 0.0006 * u;
        const liner = preset.liner;
        if (closed) {
          // the closed lid: a heavy line just under the middle, a short flick at the outer corner
          const lidY = -(1 - u * u) * hw * 0.06 + 0.0006 * u;
          if (Math.abs(u) < 1.12) {
            const lw = (0.0007 + 0.0005 * (1 - Math.abs(u))) * liner;
            const m = 1 - smooth(lw * 0.7, lw * 1.5, Math.abs(y - lidY));
            k = mix(k, [0.09, 0.06, 0.06], m * 0.94);
            if (u > 0.9 && u < 1.3) {
              const wy = lidY - (u - 1) * hw * 0.2;
              const mw = 1 - smooth(0.0003, 0.0009, Math.abs(y - wy));
              k = mix(
                k,
                [0.09, 0.06, 0.06],
                mw * 0.8 * (1 - smooth(1, 1.3, u)),
              );
            }
            // the lid over the eye: a calm plane a little darker than the skin
            if (y > lidY && y < up) k = mix(k, mul(k, [0.86, 0.78, 0.82]), 0.5);
            if (m > 0.1) counts.eye++;
          }
          continue;
        }
        if (eyeStyle === "natural") {
          // the natural eye: a fuller almond, the white visible either side, the iris with a
          // lighter lower side and a dark rim, the pupil, one small light; a thin dark lash line on
          // the upper lid only (thicker toward the outer corner), a soft crease above it
          const up2 = (1 - u * u) * hw * 0.34 + 0.0007 * u;
          const lo2 = -(1 - u * u) * hw * 0.2 + 0.0005 * u;
          if (Math.abs(u) < 1 && y < up2 && y > lo2) {
            counts.eye++;
            const white: RGB = mix([0.9, 0.87, 0.83], base, 0.22);
            // the upper lid's shadow on the eyeball and the corners a little darker
            let ec: RGB = scale(
              white,
              (0.72 + 0.28 * smooth(0, 0.0024, up2 - y)) *
                (1 - 0.18 * smooth(0.55, 1, Math.abs(u))),
            );
            const ir = hw * 0.44;
            const ic: [number, number] = [0.0002 * e.s, 0.0003];
            const di = Math.hypot(x - ic[0], y - ic[1]);
            if (di < ir) {
              const below = clamp01((ic[1] - y) / ir + 0.3);
              let icol: RGB = mix(
                scale(iris, 0.8),
                scale(iris, 1.45),
                below * 0.8,
              );
              icol = mix(icol, scale(iris, 0.35), smooth(ir * 0.78, ir, di));
              if (di < ir * 0.4) icol = [0.03, 0.025, 0.025];
              ec = scale(icol, 0.7 + 0.3 * smooth(0, 0.0022, up2 - y));
              if (
                Math.hypot(x - ic[0] - ir * 0.32 * e.s, y - ic[1] - ir * 0.35) <
                ir * 0.15
              )
                ec = [0.92, 0.92, 0.9];
            }
            k = ec;
            r = 0.15;
          }
          if (Math.abs(u) < 1.15) {
            // lash line along the upper lid
            const lw =
              (0.00035 + 0.00045 * smooth(-0.5, 1, u)) * Math.min(1.2, liner);
            const m =
              (1 - smooth(lw * 0.6, lw * 1.25, Math.abs(y - up2))) *
              (Math.abs(u) > 1 ? 1 - smooth(1, 1.15, Math.abs(u)) : 1);
            k = mix(k, [0.08, 0.055, 0.05], m * 0.92);
            // the lower lid: only a faint shade under the white
            if (Math.abs(u) < 1)
              k = mix(
                k,
                scale(k, 0.85),
                (1 - smooth(0.0002, 0.0008, Math.abs(y - lo2))) * 0.4,
              );
            // the crease: a soft darker line above the lid, and the lid between a shade darker
            const cy = up2 + 0.0032 * (1 - 0.3 * u * u);
            if (Math.abs(u) < 1) {
              k = mix(
                k,
                mul(k, [0.84, 0.78, 0.8]),
                (1 - smooth(0.0004, 0.0012, Math.abs(y - cy))) * 0.35,
              );
              if (y > up2 && y < cy)
                k = mix(k, mul(k, [0.92, 0.88, 0.9]), 0.35);
            }
            if (preset.lidShadow > 0 && y > up2 && Math.abs(u) < 1.1)
              k = mix(
                k,
                mul(k, [0.7, 0.55, 0.68]),
                (1 - smooth(0.001, 0.0065, y - up2)) * preset.lidShadow,
              );
          }
          continue;
        }
        const inside = Math.abs(u) < 1 && y < up && y > lo;
        if (inside) {
          counts.eye++;
          if (eyeStyle === "painted") {
            // the painted eye: a dark almond, the iris filling most of it, the whites only at the
            // sides and muted, one small light up and toward the outer corner
            const ir = hw * 0.7;
            const di = Math.hypot(x - 0.0002 * e.s, y + 0.0002);
            let ec: RGB =
              di < ir
                ? mix(
                    scale(iris, 0.42),
                    [0.05, 0.035, 0.03],
                    smooth(ir * 0.4, ir, di) * 0.6,
                  )
                : mix([0.7, 0.64, 0.6], base, 0.5);
            if (di < ir * 0.35) ec = [0.03, 0.022, 0.02];
            if (Math.hypot(x - ir * 0.3, y - ir * 0.32) < ir * 0.16)
              ec = [0.9, 0.88, 0.84];
            // the lid's shadow on the eye's upper part
            ec = scale(ec, 0.6 + 0.4 * smooth(0, 0.0022, up - y));
            k = ec;
          } else {
            // the detailed eye: white, shaded under the upper lid, iris and pupil, a catch-light
            let ec: RGB = mix([0.86, 0.83, 0.79], base, 0.3);
            ec = scale(
              ec,
              0.82 + 0.18 * smooth(0, 0.6, (up - y) / (up - lo + 1e-9)),
            );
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
              if (
                Math.hypot(x - ic[0] - ir * 0.35, y - ic[1] - ir * 0.35) <
                ir * 0.16
              )
                ec = [0.92, 0.92, 0.9];
            }
            ec = scale(ec, 0.65 + 0.35 * smooth(0, 0.0018, up - y));
            k = ec;
          }
          r = 0.15;
        }
        // the heavy upper lid line, running past the outer corner into a short wing
        if (Math.abs(u) < 1.5) {
          const lw =
            (eyeStyle === "painted"
              ? 0.0007 + 0.0007 * smooth(-0.6, 1, u)
              : 0.00045 + 0.0005 * smooth(-0.4, 1, u)) * liner;
          const dUp = Math.abs(y - up);
          const m =
            (1 - smooth(lw * 0.6, lw * 1.3, dUp)) *
            (Math.abs(u) > 1 ? 1 - smooth(1, 1.2, Math.abs(u)) : 1);
          k = mix(k, [0.08, 0.055, 0.05], m * 0.96);
          if (u > 0.95 && u < 1.2 + 0.25 * liner) {
            const wy = up + (u - 1) * hw * (0.35 + 0.15 * liner);
            const ww = 0.0008 * liner * (1 - smooth(1, 1.2 + 0.25 * liner, u));
            const mw = 1 - smooth(ww * 0.5, ww * 1.3, Math.abs(y - wy));
            k = mix(k, [0.08, 0.055, 0.05], mw * 0.92);
          }
          // the lower lid: thin and soft
          const ml =
            (1 - smooth(0.0002, 0.0007, Math.abs(y - lo))) *
            (Math.abs(u) < 1 ? 1 : 0);
          k = mix(k, scale(k, 0.55), ml * 0.6);
          // the lid above the line: darker, plum with the made-up preset, fading up to the socket
          if (Math.abs(u) < 1.1 && y > up) {
            const fade = 1 - smooth(0, 0.0035, y - up);
            k = mix(k, mul(k, [0.84, 0.76, 0.8]), fade * 0.6);
            if (preset.lidShadow > 0)
              k = mix(
                k,
                mul(k, [0.7, 0.55, 0.68]),
                (1 - smooth(0.001, 0.0065, y - up)) * preset.lidShadow,
              );
          }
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
        // a clear nail plate: light, with a darker rim where it meets the skin
        const m =
          smooth(al - 0.012, al - 0.0105, along) * smooth(0.35, 0.5, facing);
        const rim =
          (smooth(al - 0.0135, al - 0.012, along) -
            smooth(al - 0.0115, al - 0.0105, along)) *
          smooth(0.3, 0.45, facing);
        if (m > 0.05) counts.nails++;
        k = mix(k, scale(k, 0.7), Math.max(0, rim) * 0.7);
        k = mix(k, mix(scale(base, 1.3), [0.97, 0.88, 0.85], 0.6), m * 0.92);
        r = Math.min(r, 0.3);
      }
      for (const q of toeTips) {
        const d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
        if (d > 0.014 || n[1] < 0.1) continue;
        // the toenail: a light plate on the top of the toe end, a darker rim round it
        const m = (1 - smooth(0.0045, 0.0065, d)) * smooth(0.1, 0.3, n[1]);
        const rim =
          (1 - smooth(0.0065, 0.008, d)) *
          smooth(0.0045, 0.0065, d) *
          smooth(0.1, 0.3, n[1]);
        if (m > 0.05) counts.nails++;
        k = mix(k, scale(k, 0.7), rim * 0.6);
        k = mix(k, mix(scale(base, 1.28), [0.96, 0.87, 0.84], 0.55), m * 0.9);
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
      // by position only (a per-face normal test put a step on the seams at the cup's side)
      const cup = nipples.some(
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
    // the lash line: the upper lid's rim band and the socket behind it (one tone across their seam)
    if (zoneOf[t] >= 2 && p[1] > eyes[ballOfFace[t]].c[1] + 0.0005)
      k = mix(k, [0.09, 0.06, 0.06], Math.min(1, 0.75 * preset.liner));
    col[i * 3] = clamp01(k[0]);
    col[i * 3 + 1] = clamp01(k[1]);
    col[i * 3 + 2] = clamp01(k[2]);
    rgh[i] = clamp01(r);
  };
  for (let i = 0; i < S * S; i++) {
    const t = cov.tri[i];
    if (t < 0) continue;
    filled[i] = 1;
    shade(i, t, cov.b1[i], cov.b2[i]);
  }
  // seams: the texels just outside each chart are painted by the nearest face of that chart with
  // its own surface point (the paint continued past the edge), not copied from a neighbour texel,
  // so a filtered read at a chart border gets the colour the surface has there
  {
    const kept = { ...counts };
    const near = new Float32Array(S * S).fill(Infinity);
    const nt = new Int32Array(S * S).fill(-1);
    const nb1 = new Float32Array(S * S);
    const nb2 = new Float32Array(S * S);
    const uv = layout.uv;
    const R = 3;
    for (let t = 0; t < nf; t++) {
      const x0 = uv[t * 6] * S,
        y0 = uv[t * 6 + 1] * S,
        x1 = uv[t * 6 + 2] * S,
        y1 = uv[t * 6 + 3] * S,
        x2 = uv[t * 6 + 4] * S,
        y2 = uv[t * 6 + 5] * S;
      const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
      if (Math.abs(det) < 1e-12) continue;
      const ix0 = Math.max(0, Math.floor(Math.min(x0, x1, x2) - R)),
        ix1 = Math.min(S - 1, Math.ceil(Math.max(x0, x1, x2) + R)),
        iy0 = Math.max(0, Math.floor(Math.min(y0, y1, y2) - R)),
        iy1 = Math.min(S - 1, Math.ceil(Math.max(y0, y1, y2) + R));
      for (let iy = iy0; iy <= iy1; iy++)
        for (let ix = ix0; ix <= ix1; ix++) {
          const i = iy * S + ix;
          if (filled[i]) continue;
          const px = ix + 0.5,
            py = iy + 0.5;
          // closest point of the triangle in texels
          const q = closestInTri(px, py, x0, y0, x1, y1, x2, y2);
          const d = Math.hypot(q[0] - px, q[1] - py);
          if (d > R || d >= near[i]) continue;
          const l1 = ((q[0] - x0) * (y2 - y0) - (x2 - x0) * (q[1] - y0)) / det;
          const l2 = ((x1 - x0) * (q[1] - y0) - (q[0] - x0) * (y1 - y0)) / det;
          near[i] = d;
          nt[i] = t;
          nb1[i] = Math.max(0, Math.min(1, l1));
          nb2[i] = Math.max(0, Math.min(1 - Math.max(0, Math.min(1, l1)), l2));
        }
    }
    for (let i = 0; i < S * S; i++)
      if (nt[i] >= 0) {
        shade(i, nt[i], nb1[i], nb2[i]);
        filled[i] = 1;
      }
    Object.assign(counts, kept);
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
    `skin tone ${tone.toFixed(2)} (${hex(base)}), smooth variation ${(variation * 100).toFixed(0)} %, face ${presetName} (planes ${planeK}), flush ${flushK}, roughness ${rough0}; ${S} x ${S}, ${cov.covered} texels painted.`,
    `eyes ${closed ? "closed" : "open"} ${eyeStyle} x${eyeSize} (iris ${hex(iris)}, ${counts.eye} texels), brows ${spec.brows?.shape ?? "straight"} ${hex(browCol)} (${counts.brow} texels), lips ${counts.lips} texels (${lipOf.reduce((a, x) => a + (x ? 1 : 0), 0)} planes), nostrils ${counts.nostrils} texels, nails ${counts.nails} texels${(spec.underwear ?? true) ? `, underwear ${counts.underwear} texels` : ", underwear off"}.`,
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

/** Closest point of a 2D triangle to (px, py). */
function closestInTri(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): [number, number] {
  const seg = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ): [number, number] => {
    const dx = x1 - x0,
      dy = y1 - y0;
    const l = dx * dx + dy * dy || 1e-18;
    const t = clamp01(((px - x0) * dx + (py - y0) * dy) / l);
    return [x0 + dx * t, y0 + dy * t];
  };
  const s1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  const s2 = (cx - bx) * (py - by) - (cy - by) * (px - bx);
  const s3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
  if ((s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0))
    return [px, py];
  let best: [number, number] = [ax, ay];
  let bd = Infinity;
  for (const q of [
    seg(ax, ay, bx, by),
    seg(bx, by, cx, cy),
    seg(cx, cy, ax, ay),
  ]) {
    const d = (q[0] - px) ** 2 + (q[1] - py) ** 2;
    if (d < bd) ((bd = d), (best = q));
  }
  return best;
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
  const r = writeGlb(
    {
      mesh,
      layout,
      maps: flat,
      morphs: morphTargets(f),
    },
    { name: "body", texelFloor: 0, ...glbOpts },
  );
  // the painted skin has no normal map on purpose: the faceted style shades each facet flat, so
  // the writer's "no normal map" warning is answered here instead of being passed on as a fault
  const flatNote = /^WARNING: no normal map[^\n]*$/m;
  if (flatNote.test(r.reply)) {
    const reply = r.reply
      .replace(
        flatNote,
        "no normal map, as meant: the faceted painted skin shades each facet flat",
      )
      .replace(/; (\d+) warning\(s\)/, (_m, n: string) =>
        +n > 1 ? `; ${+n - 1} warning(s)` : "",
      );
    return { ...r, reply };
  }
  return r;
}

// The hard key look: one strong key, almost no soft light, an exposure. A look picture lit by one
// strong low light shows a face toward the light near white and a face sideways to it near black
// (185 against 68 on one grey: 2.7 times in sRGB, 8 times in linear light). The flat studio cannot
// make that step: its soft light (light from above, ambient, fill, rim, environment) lights every
// face, and its key is capped at 3 with the overall level kept (`contrastLight`). Here the key keeps
// its 3, the soft light is scaled down to what the stated step needs, and the exposure sets the level.
//
// The renderer draws without a tone curve and without bloom (studio.js: NoToneMapping): a linear
// value over 1 clips to 255. So the steps are those of the light model in `values.ts` (checked
// against the studio's probe, within 6 levels), and the only ceiling is white.

import { HARD_KEY } from "../look/sheet.ts";
import type { LookLight } from "../look/sheet.ts";
import { contrastLight } from "./colours.ts";
import {
  cameraAxes,
  cameraLights,
  parseHex,
  partsAt,
  shade,
  studioLight,
  value8,
} from "./values.ts";
import type { LookStatement } from "./values.ts";

type V3 = [number, number, number];
const unit = (a: ArrayLike<number>): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** The three faces of a look's steps: toward the key, sideways to it (n.key 0, level), away from it. */
export function stepNormals(dir: V3, up: V3 = [0, 1, 0]) {
  const d = unit(dir);
  let side = cross(d, unit(up));
  if (Math.hypot(...side) < 1e-6) side = cross(d, [1, 0, 0]);
  if (Math.hypot(...side) < 1e-6) side = cross(d, [0, 0, 1]);
  return {
    toward: d,
    side: unit(side),
    away: [-d[0], -d[1], -d[2]] as V3,
  };
}

/** The value (sRGB luminance 0..255) a colour takes on each step face in a look, by the light model; `over` true when a channel is over white. */
export function lookSteps(
  look: Partial<LookStatement>,
  colour: string,
  sideNormal?: V3,
): { toward: number; side: number; away: number; over: boolean } {
  const L = studioLight(look);
  const n = stepNormals(L.dir, L.up);
  const ax = cameraAxes({
    basis: {
      P: [0, 0, 1],
      r: [1, 0, 0],
      u: [0, 1, 0],
      f: [0, 0, -1],
      F: 1,
      cx: 0,
      cy: 0,
    },
  });
  const cl = cameraLights(ax);
  const rgb = parseHex(colour);
  let over = false;
  const v = (nn: V3) => {
    const lin = shade(partsAt(nn, L, cl, ax, 1, 1), L, rgb, 0);
    if (Math.max(...lin) > 1) over = true;
    return value8(lin);
  };
  return {
    toward: v(n.toward),
    side: v(sideNormal ? unit(sideNormal) : n.side),
    away: v(n.away),
    over,
  };
}

/**
 * The key's highlight as the page draws it (three.js MeshStandardMaterial, GGX): for paint (F0
 * 0.04) of a roughness, alpha = roughness^2, D = alpha^2 / (pi ((n.h)^2 (alpha^2 - 1) + 1)^2),
 * the height-correlated Smith visibility, Schlick's Fresnel on v.h; radiance = key x exposure x
 * (n.l) x F V D, added to the diffuse. The bright streak lies on faces whose normal is near the
 * half vector of key and camera: bevels and edges between them. Returns the value (sRGB luminance
 * 0..255) of a colour facing `n`, seen from `v` (toward the camera), model axes.
 */
export function keyHighlight(
  colour: string,
  roughness: number,
  dir: V3,
  n: V3,
  v: V3,
  look: Partial<LookStatement> = {},
): number {
  const L = studioLight({ ...look, dir });
  const nn = unit(n),
    vv = unit(v),
    l = L.dir;
  const h = unit([l[0] + vv[0], l[1] + vv[1], l[2] + vv[2]]);
  const d3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const nl = Math.max(0, d3(nn, l)),
    nv = Math.max(1e-4, d3(nn, vv)),
    nh = Math.max(0, d3(nn, h)),
    vh = Math.max(0, d3(vv, h));
  const r = Math.max(0.0525, roughness);
  const a2 = r ** 4;
  const D = a2 / (Math.PI * (nh * nh * (a2 - 1) + 1) ** 2);
  const gv = nl * Math.sqrt(a2 + (1 - a2) * nv * nv);
  const gl = nv * Math.sqrt(a2 + (1 - a2) * nl * nl);
  const V = 0.5 / Math.max(1e-6, gv + gl);
  const F = 0.04 + 0.96 * (1 - vh) ** 5;
  const spec = (L.exposure ?? 1) * L.key * nl * F * V * D;
  const ax = cameraAxes({
    basis: {
      P: [0, 0, 1],
      r: [1, 0, 0],
      u: [0, 1, 0],
      f: [0, 0, -1],
      F: 1,
      cx: 0,
      cy: 0,
    },
  });
  const lin = shade(
    partsAt(nn, L, cameraLights(ax), ax, 1, 1),
    L,
    parseHex(colour),
    0,
  );
  return value8(lin.map((c) => c + spec));
}

/**
 * What limits the flat studio's step: the largest toward-to-side ratio over the contrasts it
 * reaches at the same overall level, each with the grey that shows `toward` on the face toward
 * the key (the colours route sets the base colour that way).
 */
export function flatStudioCeiling(
  look: Partial<LookStatement>,
  toward: number,
) {
  const base = studioLight(look);
  const greyFor = (Lc: Partial<LookStatement>) => {
    let lo = 0,
      hi = 255;
    for (let i = 0; i < 30; i++) {
      const m = 0.5 * (lo + hi);
      const g = Math.round(m).toString(16).padStart(2, "0");
      if (lookSteps(Lc, `#${g}${g}${g}`).toward < toward) lo = m;
      else hi = m;
    }
    const g = Math.round(0.5 * (lo + hi))
      .toString(16)
      .padStart(2, "0");
    return `#${g}${g}${g}`;
  };
  const colourAt = (Lc: Partial<LookStatement>) => greyFor(Lc);
  const L0: Partial<LookStatement> = {
    key: base.key,
    top: base.top,
    ambient: base.ambient,
    fill: base.fill,
    rim: base.rim,
    environment: base.environment,
    dir: base.dir,
    up: base.up,
  };
  const level = (x: Partial<LookStatement>) =>
    0.5 * (x.key ?? 0) +
    0.5 * (x.top ?? 0) +
    (x.ambient ?? 0) +
    0.4 * (x.fill ?? 0) +
    0.2 * (x.rim ?? 0) +
    (x.environment ?? 0);
  let best = { c: 1, ratio: 0, toward: 0, side: 0 };
  for (let i = 0; i <= 64; i++) {
    const c = 0.25 * 64 ** (i / 64);
    const Lc = contrastLight(L0, c);
    if (level(Lc) < 0.98 * level(L0)) continue;
    const s = lookSteps(Lc, colourAt(Lc));
    const ratio = s.toward / Math.max(1, s.side);
    if (ratio > best.ratio) best = { c, ratio, toward: s.toward, side: s.side };
  }
  return best;
}

export interface HardKeyOptions {
  /** Toward the key, model axes (default the hard key preset's). */
  dir?: V3;
  up?: V3;
  /** The values (0..255) one grey shows toward the key and sideways to it, as the picture shows them. */
  steps: { toward: number; side: number };
  /** That grey's base colour (default "#bcbcbc"). */
  colour?: string;
  /** The side face's normal (default level and square to the key). */
  side?: V3;
  /** The key's share, at most 3 (default 3). */
  key?: number;
  /** The environment against the ambient in the soft light (default the preset's 0.1 : 0.06). */
  environment_share?: number;
}

export interface HardKeyResult {
  look: LookLight & { preset: "hard_key" };
  /** The model's values on the step faces under it. */
  toward: number;
  side: number;
  away: number;
  ratio: number;
  /** The flat studio's most for the same grey and key direction. */
  ceiling: { contrast: number; ratio: number; toward: number; side: number };
  text: string;
}

/**
 * The hard key look whose steps on one grey are the stated ones: the soft light (ambient and
 * environment together) scaled until the side face shows `side` with the face toward the key at
 * `toward`; the exposure sets that level. Refused (a reply that says why) when `toward` is over
 * 250 (clipped) or the side is darker than the key alone gives.
 */
export function hardKeyLook(o: HardKeyOptions): HardKeyResult {
  const colour = o.colour ?? "#bcbcbc";
  const key = Math.min(3, Math.max(0.1, o.key ?? HARD_KEY.key));
  const dir = unit(o.dir ?? HARD_KEY.dir);
  const up = unit(o.up ?? [0, 1, 0]);
  const share = o.environment_share ?? HARD_KEY.environment / HARD_KEY.ambient;
  const { toward: tv, side: sv } = o.steps;
  if (!(tv > 0 && tv <= 250 && sv >= 0 && sv < tv))
    throw new Error(
      `hardKeyLook: steps toward ${tv}, side ${sv}: need 0 <= side < toward <= 250 (over 250 clips)`,
    );
  const lookAt = (
    a: number,
    E: number,
  ): Partial<LookStatement> & {
    preset: "hard_key";
  } => ({
    preset: "hard_key",
    key,
    top: 0,
    fill: 0,
    rim: 0,
    ambient: Math.min(3, a),
    environment: Math.min(3, a * share),
    dir,
    up,
    exposure: E,
  });
  // the exposure that puts the face toward the key at tv, for a soft level a
  const exposureFor = (a: number) => {
    let lo = 0.05,
      hi = 16;
    for (let i = 0; i < 50; i++) {
      const m = Math.sqrt(lo * hi);
      if (lookSteps(lookAt(a, m), colour, o.side).toward < tv) lo = m;
      else hi = m;
    }
    return Math.sqrt(lo * hi);
  };
  const sideAt = (a: number) =>
    lookSteps(lookAt(a, exposureFor(a)), colour, o.side).side;
  let lo = 0,
    hi = 3;
  const floor = sideAt(0);
  let a = 0;
  if (floor < sv) {
    for (let i = 0; i < 40; i++) {
      const m = 0.5 * (lo + hi);
      if (sideAt(m) < sv) lo = m;
      else hi = m;
    }
    a = 0.5 * (lo + hi);
  }
  const E = exposureFor(a);
  const st = lookAt(a, E);
  const s = lookSteps(st, colour, o.side);
  const r3 = (v: number) => +v.toFixed(3);
  const look = {
    ...HARD_KEY,
    ...st,
    ambient: r3(st.ambient!),
    environment: r3(st.environment!),
    exposure: r3(E),
    dir: dir.map(r3) as V3,
    up: up.map(r3) as V3,
  } as LookLight & { preset: "hard_key" };
  const ceil = flatStudioCeiling({ dir, up }, tv);
  const ratio = s.toward / Math.max(1, s.side);
  const why =
    floor >= sv
      ? `; the key alone already lights the side to ${floor.toFixed(0)} (its own reach round the face): no soft light`
      : "";
  return {
    look,
    toward: s.toward,
    side: s.side,
    away: s.away,
    ratio,
    ceiling: {
      contrast: +ceil.c.toFixed(2),
      ratio: +ceil.ratio.toFixed(2),
      toward: Math.round(ceil.toward),
      side: Math.round(ceil.side),
    },
    text: `hard key look for ${colour}: toward the key ${s.toward.toFixed(0)}, sideways ${s.side.toFixed(0)}, away ${s.away.toFixed(0)} (ratio ${ratio.toFixed(2)}, asked ${(tv / Math.max(1, sv)).toFixed(2)}); key ${key}, ambient ${look.ambient}, environment ${look.environment}, no light from above, fill or rim, exposure ${look.exposure}${why}. The flat studio reaches ratio ${ceil.ratio.toFixed(2)} at most (contrast ${ceil.c.toFixed(2)}: ${ceil.toward.toFixed(0)} against ${ceil.side.toFixed(0)}): its ambient, light from above and environment light every side face, and its key stops at 3 with the overall level kept. Use: look: { preset: "hard_key", ...this look }`,
  };
}

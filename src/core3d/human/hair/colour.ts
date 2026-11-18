// Hair colour: one value (a natural name, a melanin-like number or any "#rrggbb"), a grey share, a
// root-to-tip ramp and a tone change from facet to facet (as the skin has), plus the roughness.
import { hash01, clamp } from "./vec.ts";

type RGB = [number, number, number];

export interface HairColour {
  /**
   * A natural name ("black", "dark-brown", "brown", "light-brown", "dark-blonde", "blonde",
   * "platinum", "auburn", "red", "ginger", "grey", "white"), a number 0 (platinum) to 1 (black) on
   * the natural range, or any "#rrggbb" (free colour). Default "dark-brown".
   */
  colour?: string | number;
  /** Share of facets turned grey, 0 to 1 (default 0). */
  grey?: number;
  /** Root-to-tip ramp: the tip is this share lighter (negative: darker), default 0.14. */
  ramp?: number;
  /** Tone change from facet to facet, share of the value (default 0.1). */
  variation?: number;
  /** Roughness 0 to 1 (default 0.55: a soft sheen). */
  roughness?: number;
  /** Colour of ties and bands (default "#1c1a1a"). */
  tie?: string;
  /** Seed of the facet variation and the grey facets (default 1). */
  seed?: number;
}

export const NATURAL: Record<string, RGB> = {
  black: [0.075, 0.062, 0.055],
  "dark-brown": [0.2, 0.13, 0.085],
  brown: [0.33, 0.21, 0.13],
  "light-brown": [0.5, 0.35, 0.22],
  "dark-blonde": [0.62, 0.48, 0.31],
  blonde: [0.82, 0.68, 0.46],
  platinum: [0.92, 0.88, 0.8],
  auburn: [0.42, 0.17, 0.09],
  red: [0.6, 0.22, 0.09],
  ginger: [0.76, 0.4, 0.16],
  grey: [0.58, 0.57, 0.55],
  white: [0.9, 0.9, 0.88],
};
/** The natural range from 0 (platinum) to 1 (black). */
const RANGE: RGB[] = [
  NATURAL.platinum,
  NATURAL.blonde,
  NATURAL["dark-blonde"],
  NATURAL["light-brown"],
  NATURAL.brown,
  NATURAL["dark-brown"],
  NATURAL.black,
];

const hexRGB = (h: string): RGB | null => {
  const m = /^#?([0-9a-f]{6})$/i.exec(h.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** The base colour of a hair colour value (sRGB 0..1). */
export function hairRGB(c: string | number | undefined): RGB {
  if (c === undefined) return NATURAL["dark-brown"];
  if (typeof c === "number") {
    if (!(c >= 0 && c <= 1))
      throw new Error(
        `hair colour ${c} is outside 0 (platinum) to 1 (black); or give a name such as "brown" or "#rrggbb"`,
      );
    const x = c * (RANGE.length - 1);
    const i = Math.min(RANGE.length - 2, Math.floor(x));
    return mix(RANGE[i], RANGE[i + 1], x - i);
  }
  const named = NATURAL[c.toLowerCase().replace(/[\s_]+/g, "-")];
  if (named) return named;
  const hex = hexRGB(c);
  if (hex) return hex;
  throw new Error(
    `hair colour "${c}" is unknown: use ${Object.keys(NATURAL).join(", ")}, a number 0 to 1, or "#rrggbb"`,
  );
}

/**
 * Colour per facet record: the base value, the ramp along the lock (root darker, tip lighter), a
 * seeded tone step per facet, grey facets. `kind` "tie" takes the tie colour.
 */
export function facetColour(
  spec: HairColour,
  rec: { along: number; facet: number; kind: string },
): RGB {
  const seed = spec.seed ?? 1;
  if (rec.kind === "tie") {
    const t = hexRGB(spec.tie ?? "#1c1a1a") ?? [0.11, 0.1, 0.1];
    const j = 1 + 0.08 * (hash01(seed, rec.facet, 3) * 2 - 1);
    return [t[0] * j, t[1] * j, t[2] * j];
  }
  let c = hairRGB(spec.colour);
  const grey = clamp(spec.grey ?? 0, 0, 1);
  if (grey > 0 && hash01(seed, rec.facet, 11) < grey) {
    const v = (c[0] + c[1] + c[2]) / 3;
    c = mix(c, [0.62 + 0.25 * v, 0.62 + 0.25 * v, 0.6 + 0.25 * v], 0.85);
  }
  const ramp = spec.ramp ?? 0.14;
  const a = clamp(rec.along, 0, 1);
  // root darker by half the ramp, tip lighter by the ramp
  const lift = ramp * (a - 0.35);
  c = lift >= 0 ? mix(c, [1, 0.96, 0.9], lift) : mix(c, [0, 0, 0], -lift);
  const v = spec.variation ?? 0.1;
  const j = 1 + v * (hash01(seed, rec.facet, 5) * 2 - 1);
  return [clamp(c[0] * j, 0, 1), clamp(c[1] * j, 0, 1), clamp(c[2] * j, 0, 1)];
}

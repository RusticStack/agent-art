// Decals: the one path for lettering, numbers, labels, marks and stripes on a model. A decal is
// vector content (text in our own stroke font from `src/base/vfont.js` or in our letter forms of
// `letters.ts` with lower case, weights and widths, fitted to a picture's box; a label box, a symbol of a
// small set, hazard stripes, or a region cut from a reference picture) placed on a named face by an
// anchor on that face, along a named edge, at a landmark or point, or through a picture's camera.
//
// How it reaches the texture:
// 1. The placement gives a frame on the surface: an origin, the normal, right and up (right = up x
//    normal, so the decal reads correctly from outside: never mirrored).
// 2. The mesh is unfolded from the triangle under the origin (Dijkstra by distance, each triangle
//    laid flat across the edge it is reached by), so the decal follows the face across chart
//    borders, over an edge onto the next face and round a curved band without tearing. `wrap:
//    false` keeps it on the named face (or faces).
// 3. The content is rasterised once in its own plane (`coverage` of `src/base/vector.js`, 16
//    sub-scanlines) and every texel samples it through the unfolding: drawn content at four times
//    the face's texel density, taken by the area each texel covers (twice and bilinear for a
//    picture region or content over a million texels). Small text stays sharp; below the least cap height that reads (8
//    texels for the stroke font, `leastCapTexels` for our letter forms: light 13, regular 9,
//    heavy 8) the reply warns and names the density that would make it legible.
// 4. Each ink goes to the channel stacks by its effect: paint, engraved dark, emissive, metallic foil.
//
// Stripes round an opening are evaluated on the face directly: a band at a distance from the
// opening's rim, its stripes at an angle in the face's own plane.

import { coverage } from "../../base/vector.js";
import {
  vfontLoops,
  vfontText,
  vfontWidth,
  strokeOf,
} from "../../base/vfont.js";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { Bake } from "./bake.ts";
import type { Bvh } from "./bvh.ts";
import { lookCameraOf, projectToPicture } from "./guide.ts";
import type { PictureCamera } from "./guide.ts";
import { distanceToSegments } from "./layers.ts";
import type { Topology } from "./topology.ts";
import type { UVLayout } from "./unwrap.ts";
import { nearestNames, resolve } from "./select.ts";
import type { Selector } from "./select.ts";
import {
  letterStyle,
  lettersAdvances,
  lettersInk,
  lettersLoops,
  lettersText,
  lettersWidth,
} from "./letters.ts";
import type { LetterStyle } from "./letters.ts";

type V3 = [number, number, number];
type V2 = [number, number];
type Loop = V2[];

export const SYMBOLS = [
  "arrow",
  "arrow_double",
  "triangle",
  "warning",
  "chevron",
  "chevrons",
  "ring",
  "ring_broken",
  "disc",
  "bar",
  "bars",
  "square",
  "cross",
  "plus",
  "arrowhead",
  "arrow_thin",
  "arrow_up",
  "bolt",
  "hexagon",
  "star",
  "crosshair",
  "dot",
] as const;
export type SymbolName = (typeof SYMBOLS)[number];
export const EFFECTS = [
  "paint",
  "engraved",
  "raised",
  "emissive",
  "foil",
] as const;
export type DecalEffect = (typeof EFFECTS)[number];
export const ANCHORS = [
  "centre",
  "top",
  "bottom",
  "left",
  "right",
  "top_left",
  "top_right",
  "bottom_left",
  "bottom_right",
] as const;

/** The smallest cap height, in texels, at which the stroke font reads (a stroke of 1.5 texels). */
export const MIN_CAP_TEXELS = 8;
/** The inner line of outlined letters is at least this many texels wide (thinner, it speckles). */
export const MIN_INLINE_TEXELS = 1.5;
/** A stamp cut from a picture needs at least this many picture pixels per texel (fewer: drawn soft). */
export const MIN_STAMP_PX_PER_TEXEL = 0.5;

/**
 * The smallest cap height, in texels, at which our letter forms (`letters.ts`) read when each texel
 * takes the area it covers: every stroke reaches 0.6 ink and the counters of O, B, 8, a, e and g
 * stay under 0.4, at the worst sub-texel placement. Measured (normal and condensed): light 13,
 * regular 8.5 (stated 9: half a texel of margin), heavy 8; a stated stroke share between those is interpolated, a lighter one needs
 * about 1.17 texels of stroke.
 */
export function leastCapTexels(style: LetterStyle = {}): number {
  const sw = letterStyle(style).sw;
  const P: [number, number][] = [
    [0.09, 13],
    [0.14, 9],
    [0.22, 8],
  ];
  if (sw <= P[0][0]) return Math.ceil(Math.max(13, 1.17 / sw));
  if (sw >= P[2][0]) return 8;
  const i = sw < P[1][0] ? 0 : 1;
  const t = (sw - P[i][0]) / (P[i + 1][0] - P[i][0]);
  return Math.round((P[i][1] + t * (P[i + 1][1] - P[i][1])) * 2) / 2;
}

export interface DecalAt {
  /** On the face's box seen from outside (up: world +y, or -z on a face looking up or down). */
  anchor?: (typeof ANCHORS)[number];
  /** Moves the decal, millimetres along the face's right and up. */
  offset_mm?: V2;
  /** Along the edge this face shares with the named face; the decal's up points into the face. */
  edge?: string;
  /** From the edge's start (its left end, seen from outside with the edge at the bottom); default: the middle. */
  along_mm?: number;
  /** From the edge into the face to the decal's near side, millimetres (default 1). */
  from_mm?: number;
  point?: V3;
  landmark?: string;
  /** Through a guide's camera: a picture point (the decal centred there) or an outline (its centre, size and turn). */
  picture_px?: V2;
  outline_px?: V2[];
  guide?: string;
  /** With `each`: a direction; each copy's mark goes on the face toward it from the copy's centre (a ring round a rod: [0, 1, 0] puts it on top). */
  toward?: V3;
}

export interface DecalSpec {
  /** The face it sits on (or `faces`: the same decal on each). Through a picture it may be left out: the face hit is taken. */
  face?: string;
  faces?: string[];
  at?: DecalAt;
  /** Content, one of: text (lines), a symbol, stripes, or a region of a picture. */
  text?: string | string[];
  symbol?: SymbolName;
  stripes?: {
    /**
     * Stripe width, mm. With `gap_mm`: each stripe this wide, the gaps `gap_mm` wide. Alone: one
     * stripe and one gap together, each half of it (default 4).
     */
    stripe_mm?: number;
    /** Gap between stripes, mm: thin lines with wide gaps take stripe_mm 2, gap_mm 10. */
    gap_mm?: number;
    /** Degrees from the decal's up (default 45). */
    angle?: number;
    /** The second colour (default: none, the surface shows through). */
    colour2?: string;
    /** Round an opening: the faces of its walls; the band lies on `face` along their rim. */
    around?: Selector;
    /** Band width round an opening, mm (default 6). */
    width_mm?: number;
  };
  picture?: { guide: string; outline_px: V2[]; export?: boolean };
  /** Cap height of text, mm; symbol and label height when `size_mm` is not given. */
  height_mm?: number;
  /** Box of a symbol, stripes or picture, mm [width, height]. */
  size_mm?: V2;
  /** Degrees, anticlockwise seen from outside. */
  rotate?: number;
  align?: "left" | "center" | "right";
  /** Letter spacing, share of the cap height (default 0). */
  spacing?: number;
  /** Text: the width of its widest line, mm; the letter spacing is set to fit (not with `spacing`). */
  width_mm?: number;
  /** Text: lean of the letters, degrees (+ leans right). */
  slant?: number;
  /** Gap between lines, share of the cap height (default 0.5). */
  line_gap?: number;
  stencil?: boolean;
  /** Stroke weight 0..1 (default 0.6). */
  weight?: number;
  /**
   * Letter forms of our own (`letters.ts`), case kept: weight light | regular | heavy, width
   * condensed | normal | wide, style upright | slanted | rounded | slanted_rounded. Without it the
   * text is drawn in the upper-case stroke font (`weight` above).
   */
  letters?: LetterStyle;
  /**
   * Text that fills the box the picture's lettering fills: `box_px` [[x0, y0], [x1, y1]] through a
   * guide's camera (default `at.guide`), measured on the face, or `size_mm` [w, h]. Cap height,
   * spacing and letter width are set so the ink fills the box (always in our letter forms, the
   * regular weight without `letters`); the text sits at the box's centre unless `at` places it.
   */
  fit?: { box_px?: [V2, V2]; guide?: string; size_mm?: V2 };
  /** A label box under the text: its colour, padding and border, mm. */
  box?: {
    colour: string;
    padding_mm?: number;
    border_mm?: number;
    border?: string;
  };
  effect?: DecalEffect;
  /** raised and engraved: the relief written into the height map, mm (default 0.3). */
  depth_mm?: number;
  /**
   * Outlined letters: a stroke `width_mm` wide along the letters' outline, inside it (default) or
   * outside it; `fill` colours the letters' inside (default: the surface shows through, inside).
   */
  outline?: {
    width_mm: number;
    side?: "inside" | "outside";
    fill?: string;
    /** A second, thin line inside the letters (a double outline): its width and its gap from the outline, mm. */
    inline?: { width_mm: number; gap_mm?: number };
  };
  /**
   * Text ink against the face under it: "keep" (default) leaves the stated ink and the reply says
   * when its contrast is under `min_contrast` (default 3); "auto" lightens a light-on-dark ink (or
   * darkens the other way) until it reaches it, and the reply says COLOUR CHANGED.
   */
  contrast?: "auto" | "keep";
  min_contrast?: number;
  roughness?: number;
  /** Follow the surface over edges and round curves (default true); false keeps it on its face(s). */
  wrap?: boolean;
  /** Folds sharper than this (degrees) are not crossed (default 100). */
  fold?: number;
  /** A row: `count` copies `pitch_mm` apart along the decal's right; `texts` gives each its own text. */
  row?: { count: number; pitch_mm: number; texts?: string[] };
  /** One copy per instance of a pattern (its copies `<id>.<i>`), at the point of `face` nearest each; text "{n}" or "{n:02}". */
  each?: string;
  /** First number of `each` (default 1). */
  start?: number;
}

/** One placed copy of a decal, for the reply and a close-up. */
export interface DecalReport {
  id: string;
  what: string;
  face: string;
  centre: V3;
  normal: V3;
  /** mm [width, height] of the content. */
  size_mm: V2;
  /** Texels per metre on that face. */
  density: number;
  cap_mm?: number;
  cap_texels?: number;
  /** Faces it landed on beyond its own (wrapped). */
  wrapped: string[];
  texels: number;
  clipped: string | null;
  warnings: string[];
  /** A box round it, metres, for a close-up. */
  box: [V3, V3];
  picture: boolean;
}

/** Coverage of one ink and how it goes into the stacks. */
export interface Ink {
  cover: Float32Array;
  colour: [number, number, number];
  effect: DecalEffect;
  roughness?: number;
  /** Per texel colour (a picture region), RGB 0..255; else `colour`. */
  rgb?: Float32Array;
  /** Relief in metres where it covers (raised +, engraved -). */
  depth?: number;
  /** The ink of a text's letters (its contrast is checked). */
  text?: boolean;
}

/** What the decal path needs from the stack: names to faces, points, edges. */
export interface DecalHost {
  mesh: RegionMesh;
  layout: UVLayout;
  bake: Bake;
  topo: () => Topology;
  bvh: () => Bvh;
  faceSet: (sel: Selector, what: string) => Uint8Array;
  sharedEdges: (A: Uint8Array, B: Uint8Array) => number[];
  pointOf: (at: { landmark?: string; point?: V3 }, what: string) => V3;
  rgbOf: (c: string, what: string) => [number, number, number];
  cameras?: Record<string, PictureCamera>;
  /** A guide's picture (balanced and delit when that is known) by guide id. */
  picture?: (guide: string) => {
    width: number;
    height: number;
    data: ArrayLike<number>;
    gains?: V3;
  } | null;
  /** Where a face that is gone was in the last evaluation (its centre, metres), if known. */
  wasAt?: (face: string) => V3 | null;
  /** Thrown for a name that is gone (the layer is kept and listed as lost). */
  lost: (msg: string) => Error;
}

// ---------------------------------------------------------------- small vector maths

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const P3 = (m: RegionMesh, v: number): V3 => [
  m.positions[v * 3],
  m.positions[v * 3 + 1],
  m.positions[v * 3 + 2],
];

// ---------------------------------------------------------------- content

/** Content as inks in the decal's plane, millimetres, y up, centred on (0, 0). */
interface Content {
  /** Width and height, mm. */
  size: V2;
  /** A stamp cut from a picture: picture pixels per mm on the face. */
  pxPerMm?: number;
  inks: {
    /** Loops covered one by one, max kept (a union), or with a rule. */
    shapes: { loops: Loop[]; rule: "nonzero" | "evenodd" }[];
    /** Or a function of (x, y) mm giving coverage 0..1 (stripes). */
    fn?: (x: number, y: number) => number;
    colour: [number, number, number];
    effect: DecalEffect;
    roughness?: number;
    /** sampled per pixel from a picture: RGB per decal pixel */
    pixels?: (x: number, y: number) => [number, number, number] | null;
    /** Only a band of this width (mm) along the outline, inside or outside it. */
    ring?: {
      width: number;
      side: "inside" | "outside";
      inline?: { width: number; gap: number };
    };
    /** The letters of a text. */
    text?: boolean;
  }[];
  /** Per character: line, index, box (mm) for clipping. */
  glyphs: { line: number; ch: string; box: [number, number, number, number] }[];
  cap?: number;
  /** The least cap height that reads, texels (default MIN_CAP_TEXELS). */
  least?: number;
  what: string;
  picture?: boolean;
}

const rect = (x0: number, y0: number, x1: number, y1: number): Loop => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
const circle = (r: number, n = 48, a0 = 0, a1 = Math.PI * 2): V2[] => {
  const out: V2[] = [];
  for (let i = 0; i <= n; i++) {
    const t = a0 + ((a1 - a0) * i) / n;
    out.push([r * Math.cos(t), r * Math.sin(t)]);
  }
  return out;
};

/** A symbol in a box w x h (mm), centred: loops and their fill rule. */
export function symbolLoops(
  name: string,
  w: number,
  h: number,
): { loops: Loop[]; rule: "nonzero" | "evenodd" }[] {
  const s = (pts: V2[]): Loop =>
    pts.map(([x, y]) => [(x * w) / 2, (y * h) / 2]);
  const t = 0.18; // stroke share of the half size
  switch (name) {
    case "arrow":
      return [
        {
          loops: [
            s([
              [-1, -0.22],
              [0.25, -0.22],
              [0.25, -0.6],
              [1, 0],
              [0.25, 0.6],
              [0.25, 0.22],
              [-1, 0.22],
            ]),
          ],
          rule: "nonzero",
        },
      ];
    case "arrow_double":
      return [
        {
          loops: [
            s([
              [-1, 0],
              [-0.45, -0.6],
              [-0.45, -0.22],
              [0.45, -0.22],
              [0.45, -0.6],
              [1, 0],
              [0.45, 0.6],
              [0.45, 0.22],
              [-0.45, 0.22],
              [-0.45, 0.6],
            ]),
          ],
          rule: "nonzero",
        },
      ];
    case "triangle":
      return [
        {
          loops: [
            s([
              [-1, -1],
              [1, -1],
              [0, 1],
            ]),
          ],
          rule: "nonzero",
        },
      ];
    case "warning": {
      // a ring triangle with an exclamation mark
      const o = s([
        [-1, -1],
        [1, -1],
        [0, 1],
      ]);
      const k = 0.62;
      const i = s([
        [-k, -1 + t * 1.1],
        [k, -1 + t * 1.1],
        [0, -1 + t * 1.1 + 2 * k],
      ]).reverse();
      return [
        { loops: [o, i], rule: "evenodd" },
        {
          loops: [
            s([
              [-0.07, -0.25],
              [0.07, -0.25],
              [0.09, 0.42],
              [-0.09, 0.42],
            ]),
          ],
          rule: "nonzero",
        },
        {
          loops: [
            s([
              [-0.08, -0.62],
              [0.08, -0.62],
              [0.08, -0.46],
              [-0.08, -0.46],
            ]),
          ],
          rule: "nonzero",
        },
      ];
    }
    case "chevron":
      return [
        {
          loops: [
            s([
              [-1, -1],
              [0, 0.2],
              [1, -1],
              [1, -0.4],
              [0, 0.8],
              [-1, -0.4],
            ]),
          ],
          rule: "nonzero",
        },
      ];
    case "chevrons":
      return [-0.55, 0.35].map((dy) => ({
        loops: [
          s([
            [-1, -0.45 + dy],
            [0, 0.2 + dy],
            [1, -0.45 + dy],
            [1, -0.1 + dy],
            [0, 0.55 + dy],
            [-1, -0.1 + dy],
          ]),
        ],
        rule: "nonzero" as const,
      }));
    case "ring":
    case "ring_broken": {
      const R = Math.min(w, h) / 2;
      if (name === "ring")
        return [
          {
            loops: [
              circle(R).slice(0, -1),
              circle(R * (1 - t))
                .slice(0, -1)
                .reverse(),
            ],
            rule: "evenodd",
          },
        ];
      // a stencil ring: four arcs with gaps
      const out: { loops: Loop[]; rule: "nonzero" }[] = [];
      const gap = 0.22;
      for (let q = 0; q < 4; q++) {
        const a0 = (q * Math.PI) / 2 + gap / 2 + Math.PI / 4,
          a1 = ((q + 1) * Math.PI) / 2 - gap / 2 + Math.PI / 4;
        out.push({
          loops: [
            [
              ...circle(R, 16, a0, a1),
              ...circle(R * (1 - t), 16, a0, a1).reverse(),
            ],
          ],
          rule: "nonzero",
        });
      }
      return out;
    }
    case "disc":
      return [
        { loops: [circle(Math.min(w, h) / 2).slice(0, -1)], rule: "nonzero" },
      ];
    case "bar":
      return [{ loops: [rect(-w / 2, -h / 2, w / 2, h / 2)], rule: "nonzero" }];
    case "bars": {
      const n = 3,
        bw = w / (2 * n - 1);
      return Array.from({ length: n }, (_, k) => ({
        loops: [
          rect(-w / 2 + k * 2 * bw, -h / 2, -w / 2 + k * 2 * bw + bw, h / 2),
        ],
        rule: "nonzero" as const,
      }));
    }
    case "square":
      return [
        {
          loops: [
            rect(-w / 2, -h / 2, w / 2, h / 2),
            rect(
              -w / 2 + (w * t) / 2,
              -h / 2 + (h * t) / 2,
              w / 2 - (w * t) / 2,
              h / 2 - (h * t) / 2,
            ).reverse(),
          ],
          rule: "evenodd",
        },
      ];
    case "cross": {
      const a = t;
      return [
        {
          loops: [
            s([
              [-1, -1 + a],
              [-1 + a, -1],
              [1, 1 - a],
              [1 - a, 1],
            ]),
          ],
          rule: "nonzero",
        },
        {
          loops: [
            s([
              [1 - a, -1],
              [1, -1 + a],
              [-1 + a, 1],
              [-1, 1 - a],
            ]),
          ],
          rule: "nonzero",
        },
      ];
    }
    case "plus":
      return [
        {
          loops: [
            s([
              [-1, -t],
              [1, -t],
              [1, t],
              [-1, t],
            ]),
          ],
          rule: "nonzero",
        },
        {
          loops: [
            s([
              [-t, -1],
              [t, -1],
              [t, 1],
              [-t, 1],
            ]),
          ],
          rule: "nonzero",
        },
      ];
    case "arrowhead":
      // a filled head pointing right
      return [
        {
          loops: [
            s([
              [-1, -1],
              [1, 0],
              [-1, 1],
              [-0.55, 0],
            ]),
          ],
          rule: "nonzero",
        },
      ];
    case "arrow_thin": {
      // a thin shaft with a filled head, pointing right
      const k = 0.08;
      return [
        {
          loops: [
            s([
              [-1, -k],
              [0.3, -k],
              [0.3, k],
              [-1, k],
            ]),
            s([
              [0.2, -0.5],
              [1, 0],
              [0.2, 0.5],
              [0.36, 0],
            ]),
          ],
          rule: "nonzero",
        },
      ];
    }
    case "arrow_up":
      return [
        {
          loops: [
            s([
              [-0.22, -1],
              [0.22, -1],
              [0.22, 0.25],
              [0.6, 0.25],
              [0, 1],
              [-0.6, 0.25],
              [-0.22, 0.25],
            ]),
          ],
          rule: "nonzero",
        },
      ];
    case "bolt":
      return [
        {
          loops: [
            s([
              [0.25, 1],
              [-0.55, -0.08],
              [-0.02, -0.08],
              [-0.25, -1],
              [0.55, 0.12],
              [0.02, 0.12],
            ]),
          ],
          rule: "nonzero",
        },
      ];
    case "hexagon":
      return [
        {
          loops: [
            Array.from({ length: 6 }, (_, k) => {
              const a = (k * Math.PI) / 3;
              return [(Math.cos(a) * w) / 2, (Math.sin(a) * h) / 2] as V2;
            }),
          ],
          rule: "nonzero",
        },
      ];
    case "star":
      return [
        {
          loops: [
            Array.from({ length: 10 }, (_, k) => {
              const a = Math.PI / 2 + (k * Math.PI) / 5;
              const r = k % 2 ? 0.42 : 1;
              return [
                (Math.cos(a) * r * w) / 2,
                (Math.sin(a) * r * h) / 2,
              ] as V2;
            }),
          ],
          rule: "nonzero",
        },
      ];
    case "crosshair": {
      const R = Math.min(w, h) / 2;
      const k = t * 0.6;
      return [
        {
          loops: [
            circle(R * 0.7).slice(0, -1),
            circle(R * 0.7 * (1 - t * 0.8))
              .slice(0, -1)
              .reverse(),
          ],
          rule: "evenodd",
        },
        {
          loops: [
            s([
              [-1, -k],
              [1, -k],
              [1, k],
              [-1, k],
            ]),
            s([
              [-k, -1],
              [k, -1],
              [k, 1],
              [-k, 1],
            ]),
          ],
          rule: "nonzero",
        },
      ];
    }
    case "dot":
      return [
        { loops: [circle(Math.min(w, h) / 4).slice(0, -1)], rule: "nonzero" },
      ];
    default:
      throw new Error(
        `decal symbol "${name}" is not one of ${SYMBOLS.join(", ")}`,
      );
  }
}

const EFFECT_DEFAULT: Record<DecalEffect, string> = {
  paint: "#f2f2ee",
  engraved: "#3c3c3c",
  raised: "#f2f2ee",
  emissive: "#4ad8ff",
  foil: "#d8c070",
};

/**
 * Stripes as a run: the period (a stripe and a gap, mm), the stripe's share of it, and words.
 * `stripe_mm` alone is the period with half of it ink (as before `gap_mm`).
 */
function stripeRun(s: { stripe_mm?: number; gap_mm?: number }): {
  period: number;
  duty: number;
  text: string;
} {
  const w = s.stripe_mm ?? 4;
  if (s.gap_mm === undefined)
    return { period: w, duty: 0.5, text: `${w} mm stripes` };
  if (!(w > 0) || !(s.gap_mm > 0))
    throw new Error(
      `stripes: stripe_mm ${w} and gap_mm ${s.gap_mm} must both be above 0`,
    );
  return {
    period: w + s.gap_mm,
    duty: w / (w + s.gap_mm),
    text: `${w} mm stripes with ${s.gap_mm} mm gaps`,
  };
}

/** The content of a decal (text, label, symbol, stripes, picture) in its own plane, mm. */
function contentOf(
  d: DecalSpec,
  ink: [number, number, number],
  host: DecalHost,
  what: string,
  text?: string[],
): Content {
  const effect = d.effect ?? "paint";
  const glyphs: Content["glyphs"] = [];
  const kinds = [
    d.text !== undefined,
    !!d.symbol,
    !!d.stripes,
    !!d.picture,
  ].filter(Boolean).length;
  if (kinds !== 1)
    throw new Error(
      `${what}: a decal has one content: text, symbol, stripes or picture (got ${kinds})`,
    );
  if (text || d.text !== undefined) {
    const lines =
      text ?? (Array.isArray(d.text) ? d.text! : [d.text as string]);
    const H =
      d.height_mm ??
      (d.size_mm ? d.size_mm[1] / (lines.length * 1.5 - 0.5) : 0);
    // a fit sets the height itself, in our letter forms
    if (d.letters || d.fit?.size_mm)
      return lettersContent(d, lines, H, ink, host, what);
    if (!(H > 0))
      throw new Error(
        `${what}: text needs height_mm (the cap height, millimetres)`,
      );
    const gap = d.line_gap ?? 0.5;
    const align = d.align ?? "center";
    const opts = {
      weight: d.weight,
      tracking: d.spacing ?? 0,
      stencil: !!d.stencil,
      slant: d.slant ?? 0,
      where: what,
    };
    // a stated line width: the letter spacing that makes the widest line that wide
    if (d.width_mm !== undefined && d.spacing === undefined) {
      if (!(d.width_mm > 0))
        throw new Error(`${what}: width_mm must be above 0`);
      const at = (tr: number) =>
        Math.max(
          ...lines.map((l) =>
            l.trim()
              ? vfontWidth(vfontText(l, what), { ...opts, tracking: tr })
              : 0,
          ),
        );
      const w0 = at(0),
        w1 = at(1);
      if (w1 > w0)
        opts.tracking = Math.max(-0.3, (d.width_mm / H - w0) / (w1 - w0));
    }
    const widths = lines.map((l) =>
      l.trim() ? vfontWidth(vfontText(l, what), opts) * H : 0,
    );
    const W = Math.max(...widths, H * 0.2);
    const totalH = H * (lines.length + gap * (lines.length - 1));
    const loops: Loop[] = [];
    lines.forEach((line, li) => {
      const yMid = totalH / 2 - H / 2 - li * H * (1 + gap);
      const x0 =
        align === "left"
          ? -W / 2
          : align === "right"
            ? W / 2 - widths[li]
            : -widths[li] / 2;
      if (!line.trim()) return;
      // per character, for the clipping report: its advance box
      let x = x0;
      const t = vfontText(line, what);
      const sw = strokeOf(d.weight);
      for (const ch of t) {
        const adv = vfontWidth(ch === " " ? "-" : ch, opts) * H;
        if (ch !== " ")
          glyphs.push({
            line: li,
            ch,
            box: [
              x,
              yMid - H / 2 - sw * H * 0.6,
              x + adv,
              yMid + H / 2 + sw * H * 0.1,
            ],
          });
        x += (vfontWidth(`${ch}${ch}`, opts) - vfontWidth(ch, opts)) * H;
      }
      for (const L of vfontLoops(t, { ...opts, align: "left" }))
        loops.push(
          (L as V2[]).map(([x, y]) => [x0 + x * H, yMid + y * H] as V2),
        );
    });
    const inks: Content["inks"] = [];
    let size: V2 = [W, totalH];
    if (d.box) {
      const p = d.box.padding_mm ?? H * 0.4;
      const bw = W + 2 * p,
        bh = totalH + 2 * p;
      size = [bw, bh];
      inks.push({
        shapes: [
          { loops: [rect(-bw / 2, -bh / 2, bw / 2, bh / 2)], rule: "nonzero" },
        ],
        colour: host.rgbOf(d.box.colour, what),
        effect: "paint",
      });
      const b = d.box.border_mm ?? 0;
      if (b > 0)
        inks.push({
          shapes: [
            {
              loops: [
                rect(-bw / 2, -bh / 2, bw / 2, bh / 2),
                rect(
                  -bw / 2 + b,
                  -bh / 2 + b,
                  bw / 2 - b,
                  bh / 2 - b,
                ).reverse(),
              ],
              rule: "evenodd",
            },
          ],
          colour: host.rgbOf(d.box.border ?? "#202020", what),
          effect: "paint",
        });
    }
    inks.push({
      shapes: loops.map((l) => ({ loops: [l], rule: "nonzero" as const })),
      colour: ink,
      effect,
      roughness: d.roughness,
    });
    return {
      size,
      inks,
      glyphs,
      cap: H,
      what: `text ${lines.map((l) => `"${l}"`).join(" / ")}${d.box ? " in a label box" : ""}`,
    };
  }
  if (d.symbol) {
    if (!(SYMBOLS as readonly string[]).includes(d.symbol))
      throw new Error(
        `${what}: symbol "${d.symbol}" is not one of ${SYMBOLS.join(", ")}`,
      );
    const s: V2 = d.size_mm ?? [d.height_mm ?? 0, d.height_mm ?? 0];
    if (!(s[0] > 0 && s[1] > 0))
      throw new Error(`${what}: a symbol needs size_mm [w, h] or height_mm`);
    return {
      size: s,
      inks: [
        {
          shapes: symbolLoops(d.symbol, s[0], s[1]),
          colour: ink,
          effect,
          roughness: d.roughness,
        },
      ],
      glyphs: [],
      what: `symbol ${d.symbol}`,
    };
  }
  if (d.stripes) {
    const s = d.size_mm;
    if (!s || !(s[0] > 0 && s[1] > 0))
      throw new Error(
        `${what}: stripes need size_mm [length, width] (or stripes.around for a band round an opening)`,
      );
    const { period: sw, duty, text: swText } = stripeRun(d.stripes);
    const a = (((d.stripes.angle ?? 45) as number) * Math.PI) / 180;
    const ca = Math.cos(a),
      sa = Math.sin(a);
    const phase = (x: number, y: number) => {
      const t = (x * ca + y * sa) / sw;
      return t - Math.floor(t);
    };
    const inks: Content["inks"] = [
      {
        shapes: [],
        fn: (x, y) => (phase(x, y) < duty ? 1 : 0),
        colour: ink,
        effect,
        roughness: d.roughness,
      },
    ];
    if (d.stripes.colour2)
      inks.unshift({
        shapes: [
          {
            loops: [rect(-s[0] / 2, -s[1] / 2, s[0] / 2, s[1] / 2)],
            rule: "nonzero",
          },
        ],
        colour: host.rgbOf(d.stripes.colour2, what),
        effect: "paint",
      });
    return {
      size: s,
      inks: inks.map((k) => ({
        ...k,
        fn: k.fn
          ? (x: number, y: number) =>
              Math.abs(x) <= s[0] / 2 && Math.abs(y) <= s[1] / 2
                ? k.fn!(x, y)
                : 0
          : undefined,
      })),
      glyphs: [],
      what: `hazard stripes ${s[0]} x ${s[1]} mm, ${swText} at ${d.stripes.angle ?? 45} degrees`,
    };
  }
  throw new Error(`${what}: no content`);
}

/** A label box (and its border) under text `W` x `totalH` mm: its inks and the size it takes. */
function boxInks(
  d: DecalSpec,
  W: number,
  totalH: number,
  H: number,
  host: DecalHost,
  what: string,
): { inks: Content["inks"]; size: V2 } {
  const inks: Content["inks"] = [];
  if (!d.box) return { inks, size: [W, totalH] };
  const p = d.box.padding_mm ?? H * 0.4;
  const bw = W + 2 * p,
    bh = totalH + 2 * p;
  inks.push({
    shapes: [
      { loops: [rect(-bw / 2, -bh / 2, bw / 2, bh / 2)], rule: "nonzero" },
    ],
    colour: host.rgbOf(d.box.colour, what),
    effect: "paint",
  });
  const b = d.box.border_mm ?? 0;
  if (b > 0)
    inks.push({
      shapes: [
        {
          loops: [
            rect(-bw / 2, -bh / 2, bw / 2, bh / 2),
            rect(-bw / 2 + b, -bh / 2 + b, bw / 2 - b, bh / 2 - b).reverse(),
          ],
          rule: "evenodd",
        },
      ],
      colour: host.rgbOf(d.box.border ?? "#202020", what),
      effect: "paint",
    });
  return { inks, size: [bw, bh] };
}

/**
 * Text in our own letter forms (`letters.ts`), case kept. With `fit.size_mm` the ink of all lines
 * fills that box: the cap height from its height (ascenders and descenders counted), the spacing
 * from its width, and when the spacing would go past -0.04 or 0.45 of the cap height, the letter
 * width instead.
 */
function lettersContent(
  d: DecalSpec,
  lines: string[],
  H0: number,
  ink: [number, number, number],
  host: DecalHost,
  what: string,
): Content {
  const st: LetterStyle = { ...d.letters };
  if (d.slant !== undefined) st.slant = d.slant;
  const base = letterStyle(st, what);
  for (const l of lines) lettersText(l, what);
  const n = lines.length;
  const gap = d.line_gap ?? 0.5;
  const align = d.align ?? "center";
  // an outline outside the letters is part of the box the picture shows: the letters fill the rest
  const ow = d.outline && d.outline.side === "outside" ? d.outline.width_mm : 0;
  const fitSize: V2 | undefined = d.fit?.size_mm
    ? [d.fit.size_mm[0] - 2 * ow, d.fit.size_mm[1] - 2 * ow]
    : undefined;
  if (!fitSize && !(H0 > 0))
    throw new Error(
      `${what}: text needs height_mm (the cap height, millimetres)`,
    );
  let H = H0;
  let wf = base.wf;
  let tr = d.spacing ?? base.tracking;
  const live = lines.filter((l) => l.trim());
  const inkOf = (l: string) =>
    lettersInk(l, { ...st, width: wf, tracking: tr });
  if (fitSize) {
    if (!(fitSize[0] > 0 && fitSize[1] > 0))
      throw new Error(`${what}: fit size_mm [w, h] must be above 0`);
    const top = live.length ? inkOf(live[0]).top : 1;
    const bottom = live.length ? inkOf(live[live.length - 1]).bottom : 0;
    H = fitSize[1] / (n + gap * (n - 1) + top - 1 - bottom);
  }
  const widest = (t: number, f: number) =>
    Math.max(
      0,
      ...live.map((l) => lettersWidth(l, { ...st, width: f, tracking: t })),
    );
  const target = fitSize ? fitSize[0] : d.width_mm;
  let fitted = "";
  if (target !== undefined && d.spacing === undefined) {
    if (!(target > 0)) throw new Error(`${what}: width_mm must be above 0`);
    const w0 = widest(0, wf),
      w1 = widest(1, wf);
    if (w1 > w0) tr = (target / H - w0) / (w1 - w0);
    if (fitSize && (tr < -0.04 || tr > 0.45)) {
      // the spacing would look wrong: hold it and change the letters' width
      tr = Math.min(0.45, Math.max(-0.04, tr));
      let lo = 0.4,
        hi = 2.5;
      for (let k = 0; k < 40; k++) {
        const mid = (lo + hi) / 2;
        if (widest(tr, mid) * H < target) lo = mid;
        else hi = mid;
      }
      wf = (lo + hi) / 2;
      const short = target - widest(tr, wf) * H;
      fitted = `, letters ${wf.toFixed(2)} wide${short > target * 0.02 ? `; ${short.toFixed(1)} mm short of the box: the letters are as ${wf > 1 ? "wide" : "narrow"} as they go` : ""}`;
    }
  }
  const style = { ...st, width: wf, tracking: tr };
  const widths = lines.map((l) => (l.trim() ? lettersWidth(l, style) * H : 0));
  const W = Math.max(...widths, H * 0.2);
  const totalH = H * (n + gap * (n - 1));
  // with a fit, the ink (not the cap lines) is centred on the box
  let dy = 0;
  if (fitSize && live.length) {
    const top = totalH / 2 + (inkOf(live[0]).top - 1) * H;
    const bottom = -totalH / 2 + inkOf(live[live.length - 1]).bottom * H;
    dy = -(top + bottom) / 2;
  }
  const glyphs: Content["glyphs"] = [];
  const loops: Loop[] = [];
  const sw = letterStyle(style).sw;
  lines.forEach((line, li) => {
    const yMid = totalH / 2 - H / 2 - li * H * (1 + gap) + dy;
    const x0 =
      align === "left"
        ? -W / 2
        : align === "right"
          ? W / 2 - widths[li]
          : -widths[li] / 2;
    if (!line.trim()) return;
    for (const g of lettersAdvances(line, style))
      if (g.ch !== " ")
        glyphs.push({
          line: li,
          ch: g.ch,
          box: [
            x0 + g.x * H,
            yMid - H / 2 - (0.3 + sw) * H,
            x0 + (g.x + g.w) * H,
            yMid + H / 2 + sw * H * 0.2,
          ],
        });
    for (const L of lettersLoops(line, { ...style, align: "left" }))
      loops.push(L.map(([x, y]) => [x0 + x * H, yMid + y * H] as V2));
  });
  const { inks, size } = boxInks(
    d,
    W,
    fitSize ? fitSize[1] : totalH,
    H,
    host,
    what,
  );
  inks.push({
    shapes: loops.map((l) => ({ loops: [l], rule: "nonzero" as const })),
    colour: ink,
    effect: d.effect ?? "paint",
    roughness: d.roughness,
  });
  // the content reaches the ink: descenders under the last line, a slant past the line's ends
  let ex = 0,
    ey = 0;
  for (const L of loops)
    for (const [x, y] of L) {
      ex = Math.max(ex, Math.abs(x));
      ey = Math.max(ey, Math.abs(y));
    }
  size[0] = Math.max(size[0], 2 * ex);
  size[1] = Math.max(size[1], 2 * ey);
  const s = d.letters ?? {};
  return {
    size,
    inks,
    glyphs,
    cap: H,
    least: leastCapTexels(style),
    what: `text ${lines.map((l) => `"${l}"`).join(" / ")} in letters ${s.weight ?? "regular"} ${s.width ?? "normal"} ${base.slant ? `${base.round ? "rounded, " : ""}slanted ${base.slant} degrees` : (s.style ?? "upright")}${fitSize ? ` fitted to ${fitSize[0].toFixed(1)} x ${fitSize[1].toFixed(1)} mm (cap ${H.toFixed(2)} mm, spacing ${tr.toFixed(2)}${fitted})` : ""}${d.box ? " in a label box" : ""}`,
  };
}

// ---------------------------------------------------------------- placement

interface Frame {
  origin: V3;
  normal: V3;
  right: V3;
  up: V3;
  seed: number;
  face: string;
}

/** Triangles of a face set, with its area-weighted normal and centre. */
function faceTriangles(m: RegionMesh, set: Uint8Array) {
  const tris: number[] = [];
  const n: V3 = [0, 0, 0],
    c: V3 = [0, 0, 0];
  let A = 0;
  for (let t = 0; t < m.triangles.length / 3; t++) {
    if (!set[m.region[t]]) continue;
    tris.push(t);
    const a = P3(m, m.triangles[t * 3]),
      b = P3(m, m.triangles[t * 3 + 1]),
      cc = P3(m, m.triangles[t * 3 + 2]);
    const cr = cross(sub(b, a), sub(cc, a));
    const ar = Math.hypot(...cr) / 2;
    A += ar;
    for (let k = 0; k < 3; k++) {
      n[k] += cr[k] / 2;
      c[k] += ((a[k] + b[k] + cc[k]) / 3) * ar;
    }
  }
  return { tris, normal: n, centre: c.map((v) => v / (A || 1)) as V3, area: A };
}

const triNormal = (m: RegionMesh, t: number): V3 => {
  const a = P3(m, m.triangles[t * 3]),
    b = P3(m, m.triangles[t * 3 + 1]),
    c = P3(m, m.triangles[t * 3 + 2]);
  return unit(cross(sub(b, a), sub(c, a)));
};

/** Up on a surface with this normal: world +y, or -z (the top view's up) on a face looking up or down. */
function upFor(n: V3, hint?: V3): { up: V3; right: V3 } {
  let ref: V3 =
    hint ?? (Math.abs(n[1]) > 0.9 ? [0, 0, -Math.sign(n[1])] : [0, 1, 0]);
  let d = dot(ref, n);
  if (Math.abs(d) > 0.98) {
    ref = Math.abs(n[1]) > 0.9 ? [0, 0, -Math.sign(n[1])] : [0, 1, 0];
    d = dot(ref, n);
  }
  const up = unit([ref[0] - d * n[0], ref[1] - d * n[1], ref[2] - d * n[2]]);
  return { up, right: cross(up, n) };
}

/** The triangle of `tris` nearest a point, and the point dropped onto it. */
function nearestOn(m: RegionMesh, tris: number[], p: V3): { t: number; q: V3 } {
  let best = Infinity,
    bt = -1;
  let bq: V3 = p;
  for (const t of tris) {
    const q = closestOnTri(
      p,
      P3(m, m.triangles[t * 3]),
      P3(m, m.triangles[t * 3 + 1]),
      P3(m, m.triangles[t * 3 + 2]),
    );
    const d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    if (d < best) {
      best = d;
      bt = t;
      bq = q;
    }
  }
  return { t: bt, q: bq };
}

function closestOnTri(p: V3, a: V3, b: V3, c: V3): V3 {
  // Ericson, Real-Time Collision Detection 5.1.5
  const ab = sub(b, a),
    ac = sub(c, a),
    ap = sub(p, a);
  const d1 = dot(ab, ap),
    d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b);
  const d3 = dot(ab, bp),
    d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return [a[0] + ab[0] * v, a[1] + ab[1] * v, a[2] + ab[2] * v];
  }
  const cp = sub(p, c);
  const d5 = dot(ab, cp),
    d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return [a[0] + ac[0] * w, a[1] + ac[1] * w, a[2] + ac[2] * w];
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return [
      b[0] + (c[0] - b[0]) * w,
      b[1] + (c[1] - b[1]) * w,
      b[2] + (c[2] - b[2]) * w,
    ];
  }
  const den = 1 / (va + vb + vc);
  const v = vb * den,
    w = vc * den;
  return [
    a[0] + ab[0] * v + ac[0] * w,
    a[1] + ab[1] * v + ac[1] * w,
    a[2] + ab[2] * v + ac[2] * w,
  ];
}

/** A ray through a picture pixel of a guide's camera: origin and unit direction. */
function pictureRay(
  cam: PictureCamera,
  px: V2,
  far: number,
): { o: V3; d: V3; up: V3 } {
  if ("basis" in cam) {
    const B = cam.basis;
    const x = (px[0] - B.cx) / B.F,
      y = -(px[1] - B.cy) / B.F;
    const d = unit([
      B.f[0] + B.r[0] * x + B.u[0] * y,
      B.f[1] + B.r[1] * x + B.u[1] * y,
      B.f[2] + B.r[2] * x + B.u[2] * y,
    ]);
    return { o: B.P, d, up: B.u };
  }
  const PL: Record<string, { u: V3; n: V3 }> = {
    front: { u: [1, 0, 0], n: [0, 0, 1] },
    back: { u: [-1, 0, 0], n: [0, 0, -1] },
    left: { u: [0, 0, -1], n: [1, 0, 0] },
    right: { u: [0, 0, 1], n: [-1, 0, 0] },
    top: { u: [1, 0, 0], n: [0, 1, 0] },
    bottom: { u: [1, 0, 0], n: [0, -1, 0] },
  };
  const f = PL[cam.view];
  if (!f) throw new Error(`decal: view "${cam.view}" is not a plain view`);
  const v = cross(f.n, f.u);
  const sx = cam.mirrored ? -1 : 1;
  const u = sx * (px[0] - cam.origin_px[0]) * cam.mpp,
    w = -(px[1] - cam.origin_px[1]) * cam.mpp;
  const p: V3 = [
    f.u[0] * u + v[0] * w,
    f.u[1] * u + v[1] * w,
    f.u[2] * u + v[2] * w,
  ];
  return {
    o: [p[0] + f.n[0] * far, p[1] + f.n[1] * far, p[2] + f.n[2] * far],
    d: [-f.n[0], -f.n[1], -f.n[2]],
    up: v,
  };
}

// ---------------------------------------------------------------- unfolding

/**
 * The mesh unfolded flat round a frame: per triangle, the decal-plane position (metres) of its
 * three corners, NaN where not reached. Dijkstra by distance from the origin; a triangle is laid
 * across the edge it is reached by, keeping its edge lengths. Stops at `reach` metres, at folds
 * over `fold` degrees and, without wrap, at the edge of `allowed`.
 */
function convexHull(p: V2[]): V2[] {
  const s = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (s.length < 3) return s;
  const cr = (o: V2, a: V2, b: V2) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: V2[] = [],
    up: V2[] = [];
  for (const q of s) {
    while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0)
      lo.pop();
    lo.push(q);
  }
  for (let i = s.length - 1; i >= 0; i--) {
    const q = s[i];
    while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0)
      up.pop();
    up.push(q);
  }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
}

/** Strictly inside an anticlockwise convex polygon (a margin of 0.1 mm keeps the rim outside). */
function insideConvex(h: V2[], q: V2): boolean {
  if (h.length < 3) return false;
  for (let i = 0; i < h.length; i++) {
    const a = h[i],
      b = h[(i + 1) % h.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-12;
    if (
      ((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0])) / L <
      1e-4
    )
      return false;
  }
  return true;
}

/** Neighbours within this angle are one flat surface (an inner corner below it is not a corner). */
const COS_FLAT = Math.cos((15 * Math.PI) / 180);
/** An inner corner sharper than this (radians) is not crossed. */
const VALLEY = (15 * Math.PI) / 180;
/** The most a decal turns from the face it was put on, degrees: round a cylinder to the sides, not behind. */
const TURN = 150;
const COS_TURN = Math.cos((TURN * Math.PI) / 180);

export function unfold(
  m: RegionMesh,
  topo: Topology,
  f: Frame,
  reach: number,
  fold: number,
  allowed: Uint8Array | null,
): Float64Array {
  const T = m.triangles.length / 3;
  const uv = new Float64Array(T * 6).fill(NaN);
  const tr = m.triangles;
  const at = (t: number) => {
    for (let k = 0; k < 3; k++) {
      const p = sub(P3(m, tr[t * 3 + k]), f.origin);
      uv[t * 6 + k * 2] = dot(p, f.right);
      uv[t * 6 + k * 2 + 1] = dot(p, f.up);
    }
  };
  at(f.seed);
  const cosFold = Math.cos((fold * Math.PI) / 180);
  const distOf = (t: number) => {
    // distance from the origin to the flat triangle
    const a: V2 = [uv[t * 6], uv[t * 6 + 1]],
      b: V2 = [uv[t * 6 + 2], uv[t * 6 + 3]],
      c: V2 = [uv[t * 6 + 4], uv[t * 6 + 5]];
    const q = closestOnTri(
      [0, 0, 0],
      [a[0], a[1], 0],
      [b[0], b[1], 0],
      [c[0], c[1], 0],
    );
    return Math.hypot(q[0], q[1]);
  };
  // a binary heap of [distance, triangle]
  const heap: [number, number][] = [[distOf(f.seed), f.seed]];
  const done = new Uint8Array(T);
  const push = (x: [number, number]) => {
    heap.push(x);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1,
          r = l + 1;
        let s = i;
        if (l < heap.length && heap[l][0] < heap[s][0]) s = l;
        if (r < heap.length && heap[r][0] < heap[s][0]) s = r;
        if (s === i) break;
        [heap[s], heap[i]] = [heap[i], heap[s]];
        i = s;
      }
    }
    return top;
  };
  const W = topo.weld;
  const seedN = topo.normal.slice(f.seed * 3, f.seed * 3 + 3);
  // a flat face: its outline in the decal's plane. Content over a hole in the face (inside that
  // outline) is not carried down the hole's walls; past the outline it wraps over the edge.
  const r0 = m.region[f.seed];
  let flatFace = true;
  const pts: V2[] = [];
  for (let t = 0; t < T && flatFace; t++) {
    if (m.region[t] !== r0) continue;
    if (dot(topo.normal.subarray(t * 3, t * 3 + 3), seedN) < 0.999)
      flatFace = false;
    for (let k = 0; k < 3; k++) {
      const p = sub(P3(m, tr[t * 3 + k]), f.origin);
      pts.push([dot(p, f.right), dot(p, f.up)]);
    }
  }
  const hull = flatFace ? convexHull(pts) : null;
  while (heap.length) {
    const [d, t] = pop();
    if (done[t]) continue;
    done[t] = 1;
    if (d > reach) continue;
    for (let k = 0; k < 3; k++) {
      const q = topo.nb[t * 3 + k];
      if (q < 0 || done[q]) continue;
      if (allowed && !allowed[m.region[q]]) continue;
      if (
        dot(
          topo.normal.subarray(t * 3, t * 3 + 3),
          topo.normal.subarray(q * 3, q * 3 + 3),
        ) < cosFold
      )
        continue;
      const va = tr[t * 3 + k],
        vb = tr[t * 3 + ((k + 1) % 3)];
      const a2: V2 = [uv[t * 6 + k * 2], uv[t * 6 + k * 2 + 1]];
      const b2: V2 = [
        uv[t * 6 + ((k + 1) % 3) * 2],
        uv[t * 6 + ((k + 1) % 3) * 2 + 1],
      ];
      const o2: V2 = [
        uv[t * 6 + ((k + 2) % 3) * 2],
        uv[t * 6 + ((k + 2) % 3) * 2 + 1],
      ];
      // q's corners: which is a, which is b, which is the new one
      let ka = -1,
        kb = -1,
        kc = -1;
      for (let j = 0; j < 3; j++) {
        const w = W[tr[q * 3 + j]];
        if (w === W[va] && ka < 0) ka = j;
        else if (w === W[vb] && kb < 0) kb = j;
        else kc = j;
      }
      if (ka < 0 || kb < 0 || kc < 0) continue;
      const A = P3(m, va),
        B = P3(m, vb),
        C = P3(m, tr[q * 3 + kc]);
      // a label goes over outer edges, never into an inner corner (a slot, a step down, the part
      // beside it), and never turns more than TURN degrees from where it was put (it would read
      // backwards from the far side)
      const nt = topo.normal.subarray(t * 3, t * 3 + 3),
        nq = topo.normal.subarray(q * 3, q * 3 + 3);
      // into a valley straight off a flat face (a step down, the part beside it): not crossed
      if (
        topo.dihedral[t * 3 + k] < -VALLEY &&
        dot(nt, seedN) > COS_FLAT &&
        hull
      )
        continue;
      if (dot(nq, seedN) < COS_TURN) continue;
      const e = sub(B, A);
      const L = Math.hypot(...e) || 1e-12;
      const e3 = [e[0] / L, e[1] / L, e[2] / L] as V3;
      const ac = sub(C, A);
      const s = dot(ac, e3);
      const h = Math.hypot(
        ac[0] - s * e3[0],
        ac[1] - s * e3[1],
        ac[2] - s * e3[2],
      );
      const ex =
          (b2[0] - a2[0]) / (Math.hypot(b2[0] - a2[0], b2[1] - a2[1]) || 1e-12),
        ey =
          (b2[1] - a2[1]) / (Math.hypot(b2[0] - a2[0], b2[1] - a2[1]) || 1e-12);
      let nx = -ey,
        ny = ex;
      if (nx * (o2[0] - a2[0]) + ny * (o2[1] - a2[1]) > 0) {
        nx = -nx;
        ny = -ny;
      }
      const c2: V2 = [a2[0] + ex * s + nx * h, a2[1] + ey * s + ny * h];
      if (
        hull &&
        dot(nq, seedN) < COS_FLAT &&
        insideConvex(hull, [
          (a2[0] + b2[0] + c2[0]) / 3,
          (a2[1] + b2[1] + c2[1]) / 3,
        ])
      )
        continue;
      uv[q * 6 + ka * 2] = a2[0];
      uv[q * 6 + ka * 2 + 1] = a2[1];
      uv[q * 6 + kb * 2] = b2[0];
      uv[q * 6 + kb * 2 + 1] = b2[1];
      uv[q * 6 + kc * 2] = c2[0];
      uv[q * 6 + kc * 2 + 1] = c2[1];
      push([distOf(q), q]);
    }
  }
  // the reached triangles beyond reach keep their corners (they bound the decal); unreached stay NaN
  return uv;
}

// ---------------------------------------------------------------- rendering

/** The content rasterised in its plane: pixel `px` mm, origin at the content's top left. */
interface Raster {
  w: number;
  h: number;
  px: number;
  x0: number;
  y1: number;
  inks: Float32Array[];
  rgb: (Float32Array | null)[];
}

/** A text's letters (its last ink) marked, outlined when asked, with a fill under the outline. */
function textEffects(
  c: Content,
  d: DecalSpec,
  host: DecalHost,
  what: string,
): Content {
  if (d.text === undefined || !c.inks.length) return c;
  const k = c.inks.length - 1;
  const letters = { ...c.inks[k], text: true };
  const inks = [...c.inks.slice(0, k)];
  let size = c.size;
  if (d.outline) {
    const w = d.outline.width_mm;
    if (!(w > 0 && w <= 20))
      throw new Error(
        `${what}: outline width_mm ${w} must be above 0 and at most 20`,
      );
    const side = d.outline.side ?? "inside";
    if (side !== "inside" && side !== "outside")
      throw new Error(
        `${what}: outline side "${side}" is "inside" or "outside"`,
      );
    if (d.outline.fill)
      inks.push({
        shapes: letters.shapes,
        fn: letters.fn,
        colour: host.rgbOf(d.outline.fill, what),
        effect: "paint",
      });
    const il = d.outline.inline;
    if (il && !(il.width_mm > 0 && il.width_mm <= 10 && (il.gap_mm ?? w) >= 0))
      throw new Error(
        `${what}: outline inline needs width_mm above 0 (at most 10) and gap_mm 0 or more`,
      );
    letters.ring = {
      width: w,
      side,
      ...(il ? { inline: { width: il.width_mm, gap: il.gap_mm ?? w } } : {}),
    };
    if (side === "outside") size = [size[0] + 2 * w, size[1] + 2 * w];
  }
  inks.push(letters);
  return { ...c, inks, size };
}

/** Squared distance transform of one row or column (Felzenszwalb and Huttenlocher). */
function edt1(f: Float64Array, n: number, d: Float64Array) {
  const v = new Int32Array(n),
    z = new Float64Array(n + 1);
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) ** 2 + f[v[k]];
  }
}

/** Distance in pixels from each pixel to the nearest pixel where `seed` holds (0 on it). */
export function distanceTo(
  seed: Uint8Array,
  w: number,
  h: number,
): Float32Array {
  const BIG = 1e20;
  const g = new Float64Array(w * h);
  const f = new Float64Array(Math.max(w, h)),
    d = new Float64Array(Math.max(w, h));
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = seed[y * w + x] ? 0 : BIG;
    edt1(f, h, d);
    for (let y = 0; y < h; y++) g[y * w + x] = d[y];
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = g[y * w + x];
    edt1(f, w, d);
    for (let x = 0; x < w; x++) out[y * w + x] = Math.sqrt(d[x]);
  }
  return out;
}

/**
 * Keeps a band `r` pixels wide along the outline of coverage `a` (in place), inside or outside it;
 * with `inline` also a thin line inside the letters, `gap` pixels in from the band (inside) or from
 * the outline (outside): a double outline.
 */
function ringOf(
  a: Float32Array,
  w: number,
  h: number,
  r: number,
  side: "inside" | "outside",
  inline?: { width: number; gap: number },
) {
  const inside = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) inside[i] = a[i] >= 0.5 ? 1 : 0;
  const band = (d: number, lo: number, hi: number) =>
    Math.min(1, Math.max(0, d - lo + 0.5), Math.max(0, hi - d + 0.5));
  let din: Float32Array | null = null;
  if (side === "inside" || inline) {
    const outside = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) outside[i] = 1 - inside[i];
    din = distanceTo(outside, w, h);
  }
  // the inner line: in from the outline by the band (inside) and the gap
  const inner = new Float32Array(w * h);
  if (inline && din) {
    const lo = (side === "inside" ? r : 0) + inline.gap;
    for (let i = 0; i < w * h; i++)
      if (inside[i]) inner[i] = a[i] * band(din[i], lo, lo + inline.width);
  }
  if (side === "inside") {
    for (let i = 0; i < w * h; i++)
      if (inside[i])
        a[i] = Math.max(
          a[i] * Math.min(1, Math.max(0, r - din![i] + 0.5)),
          inner[i],
        );
  } else {
    const dout = distanceTo(inside, w, h);
    // the band round the letters: what of each pixel is not letter, within r of them
    for (let i = 0; i < w * h; i++)
      a[i] = inside[i]
        ? Math.max(1 - a[i], inner[i])
        : (1 - a[i]) * Math.min(1, Math.max(0, r - dout[i] + 0.5));
  }
}

function rasterise(c: Content, px: number): Raster {
  const margin = 2 * px;
  const x0 = -c.size[0] / 2 - margin,
    y1 = c.size[1] / 2 + margin;
  const w = Math.max(2, Math.ceil((c.size[0] + 2 * margin) / px)),
    h = Math.max(2, Math.ceil((c.size[1] + 2 * margin) / px));
  if (w * h > 64e6)
    throw new Error(
      `decal: ${w} x ${h} pixels at this face's density; make it smaller or lower the density`,
    );
  const inks: Float32Array[] = [];
  const rgbs: (Float32Array | null)[] = [];
  const toPx = (L: Loop): Loop =>
    L.map(([x, y]) => [(x - x0) / px, (y1 - y) / px] as V2);
  for (const ink of c.inks) {
    const a = new Float32Array(w * h);
    for (const s of ink.shapes) {
      const cv = coverage(s.loops.map(toPx), s.rule, [0, 0, w, h]);
      if (!cv) continue;
      for (let y = 0; y < cv.h; y++)
        for (let x = 0; x < cv.w; x++) {
          const v = cv.a[y * cv.w + x],
            o = (cv.y0 + y) * w + cv.x0 + x;
          if (v > a[o]) a[o] = v;
        }
    }
    if (ink.fn) {
      // 4 x 4 samples a pixel
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          let s = 0;
          for (let j = 0; j < 4; j++)
            for (let i = 0; i < 4; i++)
              s += ink.fn(
                x0 + (x + (i + 0.5) / 4) * px,
                y1 - (y + (j + 0.5) / 4) * px,
              );
          a[y * w + x] = Math.max(a[y * w + x], s / 16);
        }
    }
    if (ink.ring)
      ringOf(
        a,
        w,
        h,
        ink.ring.width / px,
        ink.ring.side,
        ink.ring.inline
          ? { width: ink.ring.inline.width / px, gap: ink.ring.inline.gap / px }
          : undefined,
      );
    let rgb: Float32Array | null = null;
    if (ink.pixels) {
      rgb = new Float32Array(w * h * 3);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const c3 = ink.pixels(x0 + (x + 0.5) * px, y1 - (y + 0.5) * px);
          if (!c3) a[y * w + x] = 0;
          else rgb.set(c3, (y * w + x) * 3);
        }
    }
    inks.push(a);
    rgbs.push(rgb);
  }
  return { w, h, px, x0, y1, inks, rgb: rgbs };
}

const bilinear = (
  img: Float32Array,
  w: number,
  h: number,
  x: number,
  y: number,
  ch = 1,
  c = 0,
) => {
  const fx = x - 0.5,
    fy = y - 0.5;
  const xa = Math.floor(fx),
    ya = Math.floor(fy);
  const tx = fx - xa,
    ty = fy - ya;
  const get = (i: number, j: number) =>
    i < 0 || j < 0 || i >= w || j >= h ? 0 : img[(j * w + i) * ch + c];
  return (
    get(xa, ya) * (1 - tx) * (1 - ty) +
    get(xa + 1, ya) * tx * (1 - ty) +
    get(xa, ya + 1) * (1 - tx) * ty +
    get(xa + 1, ya + 1) * tx * ty
  );
};

/**
 * The coverage over one texel: the mean of the `n` x `n` content pixels the texel's square covers
 * (centred at x, y), each pixel weighted by how much of it lies inside.
 */
const areaAt = (
  img: Float32Array,
  w: number,
  h: number,
  x: number,
  y: number,
  n: number,
) => {
  const x0 = x - n / 2,
    y0 = y - n / 2;
  const i0 = Math.floor(x0),
    j0 = Math.floor(y0);
  let s = 0;
  for (let j = j0; j <= j0 + n; j++) {
    if (j < 0 || j >= h) continue;
    const wy = Math.min(j + 1, y0 + n) - Math.max(j, y0);
    if (!(wy > 0)) continue;
    for (let i = i0; i <= i0 + n; i++) {
      if (i < 0 || i >= w) continue;
      const wx = Math.min(i + 1, x0 + n) - Math.max(i, x0);
      if (wx > 0) s += img[j * w + i] * wx * wy;
    }
  }
  return s / (n * n);
};

/** Texels of each triangle (covered and padding), built once per bake. */
const byTri = new WeakMap<Bake, { start: Int32Array; list: Int32Array }>();
function texelsByTri(b: Bake, T: number) {
  let r = byTri.get(b);
  if (r) return r;
  const N = b.size * b.size;
  const start = new Int32Array(T + 1);
  for (let i = 0; i < N; i++) if (b.tri[i] >= 0) start[b.tri[i] + 1]++;
  for (let t = 0; t < T; t++) start[t + 1] += start[t];
  const fill = start.slice(0, T);
  const list = new Int32Array(start[T]);
  for (let i = 0; i < N; i++) if (b.tri[i] >= 0) list[fill[b.tri[i]]++] = i;
  r = { start, list };
  byTri.set(b, r);
  return r;
}

/** Metres per texel on a triangle (from its 3D and UV areas). */
function texelOf(m: RegionMesh, l: UVLayout, t: number): number {
  const a = P3(m, m.triangles[t * 3]),
    b = P3(m, m.triangles[t * 3 + 1]),
    c = P3(m, m.triangles[t * 3 + 2]);
  const A3 = Math.hypot(...cross(sub(b, a), sub(c, a))) / 2;
  const u = l.uv;
  const A2 =
    (Math.abs(
      (u[t * 6 + 2] - u[t * 6]) * (u[t * 6 + 5] - u[t * 6 + 1]) -
        (u[t * 6 + 4] - u[t * 6]) * (u[t * 6 + 3] - u[t * 6 + 1]),
    ) /
      2) *
    l.size *
    l.size;
  return A2 > 0 ? Math.sqrt(A3 / A2) : 1 / l.density;
}

/**
 * Renders one decal layer: every placement of it, all inks, into coverage per ink. Returns the
 * inks and a report per placement.
 */
/** A gone face is found by place only this near its point (or where it was), metres. */
const GONE_REACH = 0.005;

/**
 * The faces a decal goes on. A named face that is gone (renamed by facets or zones, or cut away)
 * is found by place: the face of its body nearest the decal's point, or nearest where the old
 * face was, within `GONE_REACH`; else it is not placed and said. A list of faces with a point or
 * a picture place gives one copy, on the face nearest that place (`faces`); `allFaces` is every
 * face found (the faces `wrap: false` may cross). An anchor or edge on a list: a copy on each.
 */
function decalFaces(
  host: DecalHost,
  d: DecalSpec,
  what: string,
): { faces: string[]; allFaces: string[]; notes: string[] } {
  const m = host.mesh;
  const names = m.regions.map((r) => r.name);
  const notes: string[] = [];
  const asked = d.faces ?? (d.face ? [d.face] : []);
  if (!asked.length) return { faces: [], allFaces: [], notes };
  const stated =
    d.at?.point || d.at?.landmark
      ? host.pointOf({ point: d.at.point, landmark: d.at.landmark }, what)
      : null;
  const dist = (a: V3, b: V3) =>
    Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const nearestIn = (set: Uint8Array, p: V3) => {
    const ft = faceTriangles(m, set);
    if (!ft.tris.length) return null;
    const nr = nearestOn(m, ft.tris, p);
    return nr.t < 0 ? null : { t: nr.t, d: dist(p, nr.q) };
  };
  const found: string[] = [];
  const unplaced: string[] = [];
  for (const f of asked) {
    if (resolve(names, { face: f }).regions.size > 0) {
      found.push(f);
      continue;
    }
    const body = f.split(":")[0] ?? "";
    const at = stated ?? host.wasAt?.(f) ?? null;
    const set = new Uint8Array(names.length);
    names.forEach((n, i) => {
      if (body && n.startsWith(`${body}:`)) set[i] = 1;
    });
    const near = at ? nearestIn(set, at) : null;
    const spell = nearestNames(names, f, 3).join(", ");
    if (near && near.d <= GONE_REACH) {
      const now = names[m.region[near.t]];
      if (!found.includes(now)) found.push(now);
      notes.push(
        `face "${f}" is gone (renamed by facets or zones, or cut away); the face of "${body}" at its ${stated ? "point" : "old place"} is "${now}" (${(near.d * 1000).toFixed(1)} mm): placed there`,
      );
      continue;
    }
    unplaced.push(
      `face "${f}" is gone (near by spelling: ${spell}; ${at ? `no face of "${body}" lies within ${GONE_REACH * 1000} mm of its ${stated ? "point" : "old place"}${near ? `, the nearest ${(near.d * 1000).toFixed(1)} mm` : ""}` : "no point to find it by"})`,
    );
  }
  if (!found.length)
    throw host.lost(
      `${what} is NOT PLACED: ${unplaced.join("; ")}. Give a face that is there, or at: { point } on the face so it is found by place`,
    );
  for (const u of unplaced)
    notes.push(`${u}; placed on the other ${found.length} face(s)`);
  if (found.length < 2 || d.each)
    return { faces: found, allFaces: found, notes };
  // one copy, on the face nearest the stated place (a point, a landmark or a picture point)
  const place =
    stated ??
    (d.at?.picture_px || d.at?.outline_px
      ? placeFrame(host, "", d.at, what).origin
      : null);
  if (!place) return { faces: found, allFaces: found, notes };
  let best = found[0]!;
  let bd = Infinity;
  for (const f of found) {
    const near = nearestIn(host.faceSet({ face: f }, what), place);
    if (near && near.d < bd - 1e-9) {
      bd = near.d;
      best = f;
    }
  }
  notes.push(
    `one copy on "${best}", the nearest of the ${found.length} faces listed to its place (${(bd * 1000).toFixed(1)} mm); the others are not used (an anchor or edge on a list of faces puts a copy on each)`,
  );
  return { faces: [best], allFaces: found, notes };
}

export function renderDecal(
  host: DecalHost,
  id: string,
  d: DecalSpec,
  inkColour: string | undefined,
): { inks: Ink[]; reports: DecalReport[] } {
  const what = `decal "${id}"`;
  const { mesh: m, bake: b, layout } = host;
  const N = b.size * b.size;
  const effect = d.effect ?? "paint";
  if (!(EFFECTS as readonly string[]).includes(effect))
    throw new Error(
      `${what}: effect "${effect}" is not one of ${EFFECTS.join(", ")}`,
    );
  const ink = host.rgbOf(inkColour ?? EFFECT_DEFAULT[effect], what);
  const names = m.regions.map((r) => r.name);
  const reports: DecalReport[] = [];
  const out: Ink[] = [];
  // inks by their index in the content (the box under the text): made when first touched
  const addInk = (
    k: number,
    colour: [number, number, number],
    eff: DecalEffect,
    rough?: number,
  ) =>
    (out[k] ??= {
      cover: new Float32Array(N),
      colour,
      effect: eff,
      roughness: rough,
      depth:
        eff === "raised" ? relief : eff === "engraved" ? -relief : undefined,
    });
  const relief = (d.depth_mm ?? 0.3) / 1000;
  if (!(relief >= 0 && relief <= 0.01))
    throw new Error(`${what}: depth_mm ${d.depth_mm} must be 0 to 10`);

  // stripes round an opening: a band on the face along the opening's rim
  if (d.stripes?.around) {
    if (!d.face)
      throw new Error(
        `${what}: stripes round an opening need face (the face the opening is cut in)`,
      );
    const F = host.faceSet({ face: d.face }, what);
    const A = host.faceSet(d.stripes.around, what);
    const segs = host.sharedEdges(F, A);
    if (!segs.length)
      throw host.lost(
        `${what}: face "${d.face}" and the opening share no edge`,
      );
    const ft = faceTriangles(m, F);
    const n = unit(ft.normal);
    const { up, right } = upFor(n);
    const rot = ((d.rotate ?? 0) * Math.PI) / 180;
    const width = (d.stripes.width_mm ?? 6) / 1000;
    const run = stripeRun(d.stripes);
    const sw = run.period / 1000;
    const duty = run.duty;
    const a = ((d.stripes.angle ?? 45) * Math.PI) / 180 + rot;
    const dist = distanceToSegments(segs, b, width + 4 / layout.density);
    const tex = 1 / layout.density;
    const c0 = addInk(d.stripes.colour2 ? 1 : 0, ink, effect, d.roughness);
    const c2 = d.stripes.colour2
      ? addInk(0, host.rgbOf(d.stripes.colour2, what), "paint")
      : null;
    let count = 0;
    for (let i = 0; i < N; i++) {
      if (b.face[i] < 0 || !F[b.face[i]]) continue;
      const dd = dist[i];
      if (!(dd < width + tex)) continue;
      const band = Math.min(1, Math.max(0, (width - dd) / tex + 0.5));
      if (!band) continue;
      const p: V3 = [
        b.position[i * 3],
        b.position[i * 3 + 1],
        b.position[i * 3 + 2],
      ];
      const x = dot(p, right),
        y = dot(p, up);
      const t = (x * Math.cos(a) + y * Math.sin(a)) / sw;
      const fr = t - Math.floor(t);
      // antialiased square wave: distance to the nearest stripe edge in texels
      const e =
        Math.min(Math.abs(fr), Math.abs(fr - duty), Math.abs(fr - 1)) *
        (sw / tex);
      const on = fr < duty ? 0.5 + Math.min(0.5, e) : 0.5 - Math.min(0.5, e);
      c0.cover[i] = Math.max(c0.cover[i], band * on);
      if (c2) c2.cover[i] = Math.max(c2.cover[i], band);
      count++;
    }
    const lo: V3 = [Infinity, Infinity, Infinity],
      hi: V3 = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < segs.length; k += 3)
      for (let q = 0; q < 3; q++) {
        lo[q] = Math.min(lo[q], segs[k + q] - width);
        hi[q] = Math.max(hi[q], segs[k + q] + width);
      }
    reports.push({
      id,
      what: `hazard stripes round the opening (${d.stripes.width_mm ?? 6} mm band, ${run.text} at ${d.stripes.angle ?? 45} degrees)`,
      face: d.face,
      centre: lo.map((v, q) => (v + hi[q]) / 2) as V3,
      normal: n,
      // measured in the face's plane (right and up), not along world axes
      size_mm: [right, up].map((ax) => {
        let a0 = Infinity,
          a1 = -Infinity;
        for (let k = 0; k < segs.length; k += 3) {
          const s = segs[k] * ax[0] + segs[k + 1] * ax[1] + segs[k + 2] * ax[2];
          a0 = Math.min(a0, s);
          a1 = Math.max(a1, s);
        }
        return +((a1 - a0 + 2 * width) * 1000).toFixed(1);
      }) as [number, number],
      density: Math.round(layout.density),
      wrapped: [],
      texels: count,
      clipped: null,
      warnings:
        (run.period * Math.min(duty, 1 - duty)) / 1000 / tex < 1.5
          ? [
              `stripes or gaps ${((run.period * Math.min(duty, 1 - duty)) / 1000 / tex).toFixed(1)} texels wide: under 1.5 they blur`,
            ]
          : [],
      box: [lo, hi],
      picture: false,
    });
    return { inks: out.filter(Boolean), reports };
  }

  // a fit to a picture box: text only; the box's centre is the place unless `at` gives one
  if (d.fit) {
    if (d.text === undefined)
      throw new Error(`${what}: fit is for text (the box its ink fills)`);
    if (!d.fit.box_px === !d.fit.size_mm)
      throw new Error(
        `${what}: fit needs one of box_px [[x0, y0], [x1, y1]] (picture pixels through a guide) or size_mm [w, h]`,
      );
    if (d.fit.box_px) {
      const g = d.fit.guide ?? d.at?.guide;
      if (!g)
        throw new Error(
          `${what}: fit box_px needs guide (in fit or at: the guide whose picture it is in)`,
        );
      const [[x0, y0], [x1, y1]] = d.fit.box_px;
      if (!(x1 > x0 && y1 > y0))
        throw new Error(
          `${what}: fit box_px [[x0, y0], [x1, y1]] needs x1 > x0 and y1 > y0`,
        );
      const placed =
        d.at &&
        (d.at.picture_px ||
          d.at.outline_px ||
          d.at.point ||
          d.at.landmark ||
          d.at.edge ||
          d.at.anchor);
      if (!placed)
        d = {
          ...d,
          at: { ...d.at, picture_px: [(x0 + x1) / 2, (y0 + y1) / 2], guide: g },
        };
    }
  }

  // the placements: faces, rows, pattern instances
  type Place = { face: string; at: DecalAt; text?: string[]; label: string };
  const places: Place[] = [];
  const baseText =
    d.text === undefined
      ? undefined
      : Array.isArray(d.text)
        ? d.text
        : [d.text];
  // the faces named: one that is gone (renamed by facets or zones) is found by place, the face of
  // its body nearest the decal's point (or where the old face was); a list of faces with a point
  // or a picture place takes one copy, on the face nearest that place
  const { faces, allFaces, notes: faceNotes } = decalFaces(host, d, what);
  if (d.each) {
    if (!d.face)
      throw new Error(`${what}: each needs face (the face the numbers go on)`);
    // the pattern's copies `<each>.<i>`, by number; each copy's centre
    const re = new RegExp(
      `^${d.each.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.(\\d+):`,
    );
    const acc = new Map<number, number[]>();
    const P = m.positions,
      tr = m.triangles;
    for (let t = 0; t < tr.length / 3; t++) {
      const mm = re.exec(names[m.region[t]]);
      if (!mm) continue;
      const k = Number(mm[1]);
      let a = acc.get(k);
      if (!a) acc.set(k, (a = [0, 0, 0, 0]));
      for (let j = 0; j < 3; j++)
        for (let q = 0; q < 3; q++) a[q] += P[tr[t * 3 + j] * 3 + q];
      a[3] += 3;
    }
    if (!acc.size)
      throw host.lost(
        `pattern "${d.each}" in ${what} has no copies (regions "${d.each}.<n>:...")`,
      );
    const ks = [...acc.keys()].sort((a, c) => a - c);
    const start = d.start ?? 1;
    ks.forEach((k, j) => {
      const a = acc.get(k)!;
      const n = start + j;
      const txt = (baseText ?? ["{n}"]).map((s) =>
        s.replace(/\{n(?::(\d+))?\}/g, (_, w) =>
          String(n).padStart(Number(w ?? 0), "0"),
        ),
      );
      places.push({
        face: faces[0] ?? d.face!,
        at: {
          ...d.at,
          point: [
            a[0] / a[3] + (d.at?.toward?.[0] ?? 0),
            a[1] / a[3] + (d.at?.toward?.[1] ?? 0),
            a[2] / a[3] + (d.at?.toward?.[2] ?? 0),
          ],
        },
        text: txt,
        label: `${d.each}.${k}`,
      });
    });
  } else {
    // a region of a picture with neither face nor point lands where its own outline points
    if (!faces.length && d.picture && !d.at?.picture_px && !d.at?.outline_px)
      d = {
        ...d,
        at: {
          ...d.at,
          outline_px: d.picture.outline_px,
          guide: d.picture.guide,
        },
      };
    if (!faces.length && !(d.at?.picture_px || d.at?.outline_px))
      throw new Error(
        `${what}: a decal needs face (or faces), or a picture point through a guide`,
      );
    for (const f of faces.length ? faces : [""]) {
      if (d.row) {
        if (!(d.row.count >= 1 && d.row.pitch_mm > 0))
          throw new Error(
            `${what}: row needs count (1 or more) and pitch_mm above 0`,
          );
        for (let k = 0; k < d.row.count; k++)
          places.push({
            face: f,
            at: {
              ...d.at,
              offset_mm: [
                (d.at?.offset_mm?.[0] ?? 0) + k * d.row.pitch_mm,
                d.at?.offset_mm?.[1] ?? 0,
              ],
            },
            text: d.row.texts?.[k] !== undefined ? [d.row.texts[k]] : baseText,
            label: `${f || "picture"} #${k + 1}`,
          });
      } else
        places.push({
          face: f,
          at: d.at ?? {},
          text: baseText,
          label: f || "picture",
        });
    }
  }

  const fold = d.fold ?? 100;
  const rot = ((d.rotate ?? 0) * Math.PI) / 180;
  for (const pl of places) {
    const frame = placeFrame(host, pl.face, pl.at, what);
    const dd =
      d.fit?.box_px && d.text !== undefined
        ? {
            ...d,
            fit: { size_mm: fitBoxOnFrame(host, d, frame, what) },
          }
        : d;
    const content = d.picture
      ? pictureContent(host, d, frame, what)
      : textEffects(contentOf(dd, ink, host, what, pl.text), d, host, what);
    const texel = texelOf(m, layout, frame.seed);
    // the inner line of outlined letters: at least MIN_INLINE_TEXELS wide (widened), or dropped
    // when it would need more than doubling; a picture stamp drawn from too few picture pixels
    const early: string[] = [];
    const tpm = 1 / (texel * 1000);
    for (const [k, ink] of content.inks.entries()) {
      const il = ink.ring?.inline;
      if (!il) continue;
      const tx = il.width * tpm;
      if (tx >= MIN_INLINE_TEXELS) continue;
      const need = MIN_INLINE_TEXELS / tpm;
      if (tx >= MIN_INLINE_TEXELS / 2) {
        content.inks[k] = {
          ...ink,
          ring: { ...ink.ring!, inline: { ...il, width: need } },
        };
        early.push(
          `inner line ${il.width.toFixed(2)} mm is ${tx.toFixed(1)} texels (it speckles under ${MIN_INLINE_TEXELS}): widened to ${need.toFixed(2)} mm`,
        );
      } else {
        const { inline: _drop, ...ring } = ink.ring!;
        content.inks[k] = { ...ink, ring };
        early.push(
          `inner line ${il.width.toFixed(2)} mm is ${tx.toFixed(1)} texels: DROPPED (under ${MIN_INLINE_TEXELS / 2}, widening would more than double it); give this face ${Math.ceil(MIN_INLINE_TEXELS / (il.width / 1000) / 100) * 100} texels/m (unwrap regions: [{ face: "${frame.face}", density }]) to keep it`,
        );
      }
    }
    if (
      content.pxPerMm !== undefined &&
      content.pxPerMm / tpm < MIN_STAMP_PX_PER_TEXEL
    )
      early.push(
        `the stamp has ${content.pxPerMm.toFixed(2)} picture px per mm on a face of ${tpm.toFixed(1)} texels per mm: ${(content.pxPerMm / tpm).toFixed(2)} picture px per texel, under ${MIN_STAMP_PX_PER_TEXEL}, so it is drawn soft; cut it from a closer picture, or draw it (text, symbol) instead`,
      );
    // drawn content is sampled by area over each texel (sharp small text); a picture bilinear
    const big =
      ((content.size[0] / texel / 1000) * content.size[1]) / texel / 1000 > 1e6;
    const over = content.picture || big ? 2 : 4;
    const px = texel / over;
    // the anchor offsets the content by its own size: put the content's matching side on the anchor
    const anc = pl.at.anchor ?? "centre";
    let shift: V2 = [0, 0];
    if (frame.anchorBox && anc !== "centre") {
      const [hw, hh] = [content.size[0] / 2, content.size[1] / 2];
      if (anc.includes("left")) shift[0] = hw;
      if (anc.includes("right")) shift[0] = -hw;
      if (anc.startsWith("top")) shift[1] = -hh;
      if (anc.startsWith("bottom")) shift[1] = hh;
    }
    // along an edge: the near side on the edge (plus from_mm); a point off the face stays where it was asked
    if (frame.edgeLift) shift = [shift[0], shift[1] + content.size[1] / 2];
    if (frame.lift)
      shift = [shift[0] + frame.lift[0], shift[1] + frame.lift[1]];
    const raster = rasterise(content, px * 1000);
    const halfDiag =
      Math.hypot(content.size[0], content.size[1]) / 2000 +
      Math.hypot(shift[0], shift[1]) / 1000;
    const allowed =
      d.wrap === false
        ? host.faceSet({ face: allFaces.length ? allFaces : frame.face }, what)
        : null;
    const flat = unfold(
      m,
      host.topo(),
      frame,
      halfDiag + 2 * texel,
      fold,
      allowed,
    );
    const { start, list } = texelsByTri(b, m.triangles.length / 3);
    const landed = new Uint8Array(raster.w * raster.h);
    const facesHit = new Map<number, number>();
    const lo: V3 = [Infinity, Infinity, Infinity],
      hi: V3 = [-Infinity, -Infinity, -Infinity];
    let texels = 0;
    const cr = Math.cos(rot),
      sr = Math.sin(rot);
    const T = m.triangles.length / 3;
    for (let t = 0; t < T; t++) {
      if (Number.isNaN(flat[t * 6])) continue;
      const A = P3(m, m.triangles[t * 3]),
        B = P3(m, m.triangles[t * 3 + 1]),
        C = P3(m, m.triangles[t * 3 + 2]);
      const e0 = sub(B, A),
        e1 = sub(C, A);
      const d00 = dot(e0, e0),
        d01 = dot(e0, e1),
        d11 = dot(e1, e1);
      const den = d00 * d11 - d01 * d01;
      if (!(Math.abs(den) > 1e-30)) continue;
      const tt = texelOf(m, layout, t);
      const foot = Math.max(1, Math.ceil(tt / px / 2));
      // this triangle's texel in content pixels: the square each of its texels covers
      const span = Math.min(16, Math.max(1, tt / px));
      for (let j = start[t]; j < start[t + 1]; j++) {
        const i = list[j];
        const p: V3 = [
          b.position[i * 3],
          b.position[i * 3 + 1],
          b.position[i * 3 + 2],
        ];
        const e2 = sub(p, A);
        const d20 = dot(e2, e0),
          d21 = dot(e2, e1);
        const v = (d11 * d20 - d01 * d21) / den,
          w = (d00 * d21 - d01 * d20) / den,
          u = 1 - v - w;
        // decal plane, mm, then the decal's own turn and the anchor's shift
        const X =
          (u * flat[t * 6] + v * flat[t * 6 + 2] + w * flat[t * 6 + 4]) * 1000;
        const Y =
          (u * flat[t * 6 + 1] + v * flat[t * 6 + 3] + w * flat[t * 6 + 5]) *
          1000;
        const x = X * cr + Y * sr - shift[0],
          y = -X * sr + Y * cr - shift[1];
        const ix = (x - raster.x0) / raster.px,
          iy = (raster.y1 - y) / raster.px;
        if (ix < -1 || iy < -1 || ix > raster.w + 1 || iy > raster.h + 1)
          continue;
        let any = false;
        raster.inks.forEach((img, k) => {
          const a =
            over === 4
              ? areaAt(img, raster.w, raster.h, ix, iy, span)
              : bilinear(img, raster.w, raster.h, ix, iy);
          if (!(a > 0.002)) return;
          const c = content.inks[k];
          const o = addInk(k, c.colour, c.effect, c.roughness);
          if (c.text) o.text = true;
          if (raster.rgb[k] && !o.rgb) o.rgb = new Float32Array(N * 3);
          if (raster.rgb[k])
            for (let q = 0; q < 3; q++)
              o.rgb![i * 3 + q] = bilinear(
                raster.rgb[k]!,
                raster.w,
                raster.h,
                ix,
                iy,
                3,
                q,
              );
          if (a > o.cover[i]) o.cover[i] = a;
          any = true;
        });
        if (!b.covered[i]) continue;
        // where the texel lands in the content: those pixels are drawn
        const cx = Math.floor(ix),
          cy = Math.floor(iy);
        for (let yy = cy - foot; yy <= cy + foot; yy++)
          for (let xx = cx - foot; xx <= cx + foot; xx++)
            if (xx >= 0 && yy >= 0 && xx < raster.w && yy < raster.h)
              landed[yy * raster.w + xx] = 1;
        if (any) {
          texels++;
          facesHit.set(b.face[i], (facesHit.get(b.face[i]) ?? 0) + 1);
          for (let q = 0; q < 3; q++) {
            lo[q] = Math.min(lo[q], p[q]);
            hi[q] = Math.max(hi[q], p[q]);
          }
        }
      }
    }
    // clipped: ink in the content no texel reached
    let inkAll = 0,
      inkMissed = 0;
    const main = raster.inks[raster.inks.length - 1];
    for (let k = 0; k < main.length; k++) {
      if (main[k] < 0.5) continue;
      inkAll++;
      if (!landed[k]) inkMissed++;
    }
    let clipped: string | null = null;
    if (inkAll && inkMissed / inkAll > 0.01) {
      const lost: string[] = [];
      for (const g of content.glyphs) {
        let a = 0,
          mss = 0;
        const gx0 = Math.max(0, Math.floor((g.box[0] - raster.x0) / raster.px)),
          gx1 = Math.min(
            raster.w,
            Math.ceil((g.box[2] - raster.x0) / raster.px),
          );
        const gy0 = Math.max(0, Math.floor((raster.y1 - g.box[3]) / raster.px)),
          gy1 = Math.min(
            raster.h,
            Math.ceil((raster.y1 - g.box[1]) / raster.px),
          );
        for (let y = gy0; y < gy1; y++)
          for (let x = gx0; x < gx1; x++) {
            const k = y * raster.w + x;
            if (main[k] < 0.5) continue;
            a++;
            if (!landed[k]) mss++;
          }
        if (a && mss / a > 0.1) lost.push(`${g.ch} (line ${g.line + 1})`);
      }
      clipped = `${Math.round((inkMissed / inkAll) * 100)} % of the ink did not land${lost.length ? `: ${lost.join(", ")}` : ""} (off the surface it can reach${d.wrap === false ? " without wrap" : ""}, past a fold over ${fold} degrees, into an inner corner or a hole of the face, or turned over ${TURN} degrees)`;
    }
    const warnings: string[] = [...early, ...faceNotes.splice(0)];
    const capTex = content.cap ? content.cap / 1000 / texel : undefined;
    const least = content.least ?? MIN_CAP_TEXELS;
    // (rounded: text stated at the least height is not warned for a last digit)
    if (capTex !== undefined && capTex < least - 1e-6)
      warnings.push(
        `text ${content.cap!.toFixed(2)} mm high is ${capTex.toFixed(1)} texels: under ${least} it does not read${content.least !== undefined ? " in these letters" : ""}; give this face ${Math.ceil(least / (content.cap! / 1000) / 100) * 100} texels/m (unwrap regions: [{ face: "${frame.face}", density }]) or make the text ${(least * texel * 1000).toFixed(2)} mm high`,
      );
    const own = names.indexOf(frame.face);
    const wrapped = [...facesHit.keys()]
      .filter(
        (f) => !names[f].startsWith(frame.face.split("#")[0]) && f !== own,
      )
      .map((f) => names[f]);
    reports.push({
      id,
      what: content.what,
      face: frame.face,
      centre: frame.origin,
      normal: frame.normal,
      size_mm: [+content.size[0].toFixed(2), +content.size[1].toFixed(2)],
      density: Math.round(1 / texel),
      cap_mm: content.cap ? +content.cap.toFixed(2) : undefined,
      cap_texels: capTex !== undefined ? +capTex.toFixed(1) : undefined,
      wrapped,
      texels,
      clipped,
      warnings,
      box: texels ? [lo, hi] : [frame.origin, frame.origin],
      picture: !!content.picture,
    });
  }
  return { inks: out.filter(Boolean), reports };
}

/**
 * A fit box in picture pixels as millimetres on the decal's plane: the rays through the middles
 * of its four sides meet the plane through the frame's origin; width from left to right, height
 * from top to bottom.
 */
function fitBoxOnFrame(
  host: DecalHost,
  d: DecalSpec,
  frame: Frame,
  what: string,
): V2 {
  const g = d.fit!.guide ?? d.at?.guide!;
  const cam = host.cameras?.[g];
  if (!cam)
    throw host.lost(
      `guide "${g}" in ${what} (fit) is not there (guides: ${Object.keys(host.cameras ?? {}).join(", ") || "none"})`,
    );
  const [[x0, y0], [x1, y1]] = d.fit!.box_px!;
  const n = frame.normal;
  const on = (px: V2): V3 => {
    const r = pictureRay(cam, px, 50);
    const den = dot(r.d, n);
    if (Math.abs(den) < 1e-6)
      throw new Error(
        `${what}: fit box_px is seen edge on through guide "${g}" (the face turns away from the picture)`,
      );
    const s = dot(sub(frame.origin, r.o), n) / den;
    return [r.o[0] + r.d[0] * s, r.o[1] + r.d[1] * s, r.o[2] + r.d[2] * s];
  };
  const ym = (y0 + y1) / 2,
    xm = (x0 + x1) / 2;
  const dist = (a: V3, b: V3) => Math.hypot(...sub(a, b)) * 1000;
  return [dist(on([x0, ym]), on([x1, ym])), dist(on([xm, y0]), on([xm, y1]))];
}

interface PlacedFrame extends Frame {
  anchorBox?: boolean;
  edgeLift?: boolean;
  /** mm (right, up) from the origin (on the face) to where the content was asked to sit. */
  lift?: V2;
}

function placeFrame(
  host: DecalHost,
  face: string,
  at: DecalAt,
  what: string,
): PlacedFrame {
  const m = host.mesh;
  const names = m.regions.map((r) => r.name);
  // through a picture: the ray's first hit gives the point (and the face when none is named)
  if (at.picture_px || at.outline_px) {
    if (!at.guide)
      throw new Error(
        `${what}: a picture point needs guide (the id of a guide whose camera it is in)`,
      );
    const cam = host.cameras?.[at.guide];
    if (!cam)
      throw host.lost(
        `guide "${at.guide}" in ${what} is not there (guides: ${Object.keys(host.cameras ?? {}).join(", ") || "none"})`,
      );
    const bvh = host.bvh();
    const far = 50;
    const hitAt = (px: V2) => {
      const r = pictureRay(cam, px, far);
      const h = bvh.firstHit(
        r.o[0],
        r.o[1],
        r.o[2],
        r.d[0],
        r.d[1],
        r.d[2],
        1e3,
      );
      if (h.tri < 0) return null;
      return {
        t: h.tri,
        p: [
          r.o[0] + r.d[0] * h.s,
          r.o[1] + r.d[1] * h.s,
          r.o[2] + r.d[2] * h.s,
        ] as V3,
        up: r.up,
      };
    };
    const pts = at.outline_px ?? [at.picture_px!];
    const centre2: V2 = [
      pts.reduce((s, p) => s + p[0], 0) / pts.length,
      pts.reduce((s, p) => s + p[1], 0) / pts.length,
    ];
    const h = hitAt(centre2);
    if (!h)
      throw host.lost(
        `${what}: picture point [${centre2.map((v) => v.toFixed(0)).join(", ")}] px of guide "${at.guide}" meets no surface`,
      );
    let t = h.t;
    let p = h.p;
    if (face) {
      const set = host.faceSet({ face }, what);
      if (!set[m.region[t]]) {
        const ft = faceTriangles(m, set);
        const n = nearestOn(m, ft.tris, p);
        t = n.t;
        p = n.q;
      }
    }
    const n = triNormal(m, t);
    const { up, right } = upFor(n, h.up);
    return {
      origin: p,
      normal: n,
      right,
      up,
      seed: t,
      face: face || names[m.region[t]],
    };
  }
  const set = host.faceSet({ face }, what);
  const ft = faceTriangles(m, set);
  if (!ft.tris.length)
    throw host.lost(`face "${face}" in ${what} has no triangles`);
  const flatN = Math.hypot(...ft.normal) > 0.5 * ft.area;
  if (at.edge) {
    const E = host.faceSet({ face: at.edge }, what);
    const segs = host.sharedEdges(set, E);
    if (!segs.length)
      throw host.lost(
        `${what}: faces "${face}" and "${at.edge}" share no edge`,
      );
    // the edge direction and its extent; up points into the face
    const n = flatN
      ? unit(ft.normal)
      : triNormal(m, nearestOn(m, ft.tris, [segs[0], segs[1], segs[2]]).t);
    const a: V3 = [segs[0], segs[1], segs[2]],
      bb: V3 = [segs[3], segs[4], segs[5]];
    let dir = unit(sub(bb, a));
    // into the face: from the edge toward the face centre
    let up = unit(cross(n, dir));
    const toC = sub(ft.centre, a);
    if (dot(up, toC) < 0) up = [-up[0], -up[1], -up[2]];
    dir = cross(up, n);
    let s0 = Infinity,
      s1 = -Infinity;
    for (let k = 0; k < segs.length; k += 3) {
      const s = dot(sub([segs[k], segs[k + 1], segs[k + 2]], a), dir);
      s0 = Math.min(s0, s);
      s1 = Math.max(s1, s);
    }
    const along =
      at.along_mm !== undefined ? s0 + at.along_mm / 1000 : (s0 + s1) / 2;
    const off = at.offset_mm ?? [0, 0];
    const from = (at.from_mm ?? 1) / 1000 + off[1] / 1000;
    const pt: V3 = [
      a[0] + dir[0] * (along + off[0] / 1000) + up[0] * from,
      a[1] + dir[1] * (along + off[0] / 1000) + up[1] * from,
      a[2] + dir[2] * (along + off[0] / 1000) + up[2] * from,
    ];
    const nr = nearestOn(m, ft.tris, pt);
    const dv = sub(pt, nr.q);
    return {
      origin: nr.q,
      normal: n,
      right: dir,
      up,
      seed: nr.t,
      face,
      edgeLift: true,
      lift: [dot(dv, dir) * 1000, dot(dv, up) * 1000],
    };
  }
  if (at.point || at.landmark) {
    const p = host.pointOf({ point: at.point, landmark: at.landmark }, what);
    const nr = nearestOn(m, ft.tris, p);
    const n = flatN ? unit(ft.normal) : triNormal(m, nr.t);
    const { up, right } = upFor(n);
    const off = at.offset_mm ?? [0, 0];
    // on a flat face the content stays at the point (also over a hole: the origin is on the face)
    const base = flatN ? p : nr.q;
    const o: V3 = [
      base[0] + (right[0] * off[0] + up[0] * off[1]) / 1000,
      base[1] + (right[1] * off[0] + up[1] * off[1]) / 1000,
      base[2] + (right[2] * off[0] + up[2] * off[1]) / 1000,
    ];
    const nq = nearestOn(m, ft.tris, o);
    const dv = sub(o, nq.q);
    return {
      origin: nq.q,
      normal: n,
      right,
      up,
      seed: nq.t,
      face,
      lift: flatN ? [dot(dv, right) * 1000, dot(dv, up) * 1000] : undefined,
    };
  }
  // an anchor on the face's box (seen from outside)
  let n: V3;
  if (flatN) n = unit(ft.normal);
  else
    throw new Error(
      `${what}: face "${face}" is curved all round; give at: { point } or { landmark } or { edge } on it`,
    );
  const { up, right } = upFor(n);
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  for (const t of ft.tris)
    for (let k = 0; k < 3; k++) {
      const p = sub(P3(m, m.triangles[t * 3 + k]), ft.centre);
      const x = dot(p, right),
        y = dot(p, up);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  const anc = at.anchor ?? "centre";
  if (!(ANCHORS as readonly string[]).includes(anc))
    throw new Error(
      `${what}: anchor "${anc}" is not one of ${ANCHORS.join(", ")}`,
    );
  let x = (x0 + x1) / 2,
    y = (y0 + y1) / 2;
  if (anc.includes("left")) x = x0;
  if (anc.includes("right")) x = x1;
  if (anc.startsWith("top")) y = y1;
  if (anc.startsWith("bottom")) y = y0;
  const off = at.offset_mm ?? [0, 0];
  x += off[0] / 1000;
  y += off[1] / 1000;
  const p: V3 = [
    ft.centre[0] + right[0] * x + up[0] * y,
    ft.centre[1] + right[1] * x + up[1] * y,
    ft.centre[2] + right[2] * x + up[2] * y,
  ];
  const nr = nearestOn(m, ft.tris, p);
  // the content stays where the anchor is, also over a hole in the face (the origin is on the face)
  const dv = sub(p, nr.q);
  return {
    origin: nr.q,
    normal: n,
    right,
    up,
    seed: nr.t,
    face,
    anchorBox: true,
    lift: [dot(dv, right) * 1000, dot(dv, up) * 1000],
  };
}

/** A region of a guide's picture as decal content: cut by an outline, through the guide's camera, its balance taken out. */
function pictureContent(
  host: DecalHost,
  d: DecalSpec,
  f: Frame,
  what: string,
): Content {
  const pc = d.picture!;
  const cam = host.cameras?.[pc.guide];
  const pic = host.picture?.(pc.guide);
  if (!cam || !pic)
    throw host.lost(`guide "${pc.guide}" in ${what} is not there`);
  if (!(pc.outline_px?.length >= 3))
    throw new Error(
      `${what}: picture needs outline_px (3 or more picture pixels)`,
    );
  // the outline's corners on the decal plane: rays met with the frame's plane
  const toPlane = (px: V2): V2 | null => {
    const r = pictureRay(cam, px, 50);
    const den = dot(r.d, f.normal);
    if (Math.abs(den) < 1e-9) return null;
    const s = dot(sub(f.origin, r.o), f.normal) / den;
    const p: V3 = [
      r.o[0] + r.d[0] * s,
      r.o[1] + r.d[1] * s,
      r.o[2] + r.d[2] * s,
    ];
    const q = sub(p, f.origin);
    return [dot(q, f.right) * 1000, dot(q, f.up) * 1000];
  };
  const poly = pc.outline_px.map(toPlane).filter((p): p is V2 => !!p);
  if (poly.length < 3)
    throw new Error(`${what}: the outline does not meet the face's plane`);
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  for (const [x, y] of poly) {
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  const cx = (x0 + x1) / 2,
    cy = (y0 + y1) / 2;
  const centred = poly.map(([x, y]) => [x - cx, y - cy] as V2);
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const srgb = (l: number) =>
    255 *
    (l <= 0.0031308 ? l * 12.92 : 1.055 * Math.min(1, l) ** (1 / 2.4) - 0.055);
  const g = pic.gains ?? [1, 1, 1];
  const shift: V3 = [
    f.origin[0] + f.right[0] * (cx / 1000) + f.up[0] * (cy / 1000),
    f.origin[1] + f.right[1] * (cx / 1000) + f.up[1] * (cy / 1000),
    f.origin[2] + f.right[2] * (cx / 1000) + f.up[2] * (cy / 1000),
  ];
  // a point of the decal plane back into the picture
  const project = (x: number, y: number): V2 | null => {
    const X: V3 = [
      shift[0] + (f.right[0] * x + f.up[0] * y) / 1000,
      shift[1] + (f.right[1] * x + f.up[1] * y) / 1000,
      shift[2] + (f.right[2] * x + f.up[2] * y) / 1000,
    ];
    return projectToPicture(cam, X);
  };
  // the decal's origin moves to the outline's centre (on the face), its seed with it
  const pf = f as PlacedFrame;
  const near = nearestOn(
    host.mesh,
    faceTriangles(host.mesh, host.faceSet({ face: f.face }, what)).tris,
    shift,
  );
  pf.origin = near.q;
  pf.seed = near.t;
  pf.lift = undefined;
  pf.anchorBox = false;
  pf.edgeLift = false;
  // the picture's pixels per mm on the face: the outline's size in the picture over its size here
  let pxLen = 0;
  let mmLen = 0;
  for (let i = 0; i < poly.length; i++) {
    const j = (i + 1) % poly.length;
    const a = pc.outline_px[i];
    const b = pc.outline_px[j];
    if (!a || !b) continue;
    pxLen += Math.hypot(b[0] - a[0], b[1] - a[1]);
    mmLen += Math.hypot(poly[j][0] - poly[i][0], poly[j][1] - poly[i][1]);
  }
  return {
    size: [x1 - x0, y1 - y0],
    ...(mmLen > 0 && poly.length === pc.outline_px.length
      ? { pxPerMm: pxLen / mmLen }
      : {}),
    inks: [
      {
        shapes: [{ loops: [centred], rule: "nonzero" }],
        colour: [255, 255, 255],
        effect: d.effect ?? "paint",
        roughness: d.roughness,
        pixels: (x, y) => {
          const p = project(x, y);
          if (
            !p ||
            p[0] < 0 ||
            p[1] < 0 ||
            p[0] > pic.width - 1 ||
            p[1] > pic.height - 1
          )
            return null;
          const o = (Math.floor(p[1]) * pic.width + Math.floor(p[0])) * 4;
          return [
            srgb(lin(pic.data[o]) * g[0]),
            srgb(lin(pic.data[o + 1]) * g[1]),
            srgb(lin(pic.data[o + 2]) * g[2]),
          ];
        },
      },
    ],
    glyphs: [],
    what: `a region of picture "${pc.guide}" (${(x1 - x0).toFixed(1)} x ${(y1 - y0).toFixed(1)} mm, picture content: ${pc.export ? "EXPORTED" : "sheets only"})`,
    picture: true,
  };
}

/** The reply line of the decals: each placement's size in mm and texels, where it landed, what was clipped, warnings first. */
export function decalLines(reports: DecalReport[]): string[] {
  if (!reports.length) return [];
  // the copies of one statement (a row, numbers, a list of faces) say a shared warning once
  const counts = new Map<string, number>();
  for (const r of reports)
    for (const w of [
      ...r.warnings.map((w) => `${r.id}: ${w}`),
      ...(r.clipped ? [`${r.id}: CLIPPED ${r.clipped}`] : []),
    ])
      counts.set(w, (counts.get(w) ?? 0) + 1);
  const warn = [...counts].map(([w, n]) =>
    n > 1 ? `${w} (on ${n} copies)` : w,
  );
  const lines = reports.map(
    (r) =>
      `${r.id} on ${r.face}: ${r.what}, ${r.size_mm[0]} x ${r.size_mm[1]} mm${r.cap_mm !== undefined ? `, cap ${r.cap_mm} mm = ${r.cap_texels} texels` : ""} at ${r.density} texels/m, ${r.texels} texels${r.wrapped.length ? `, wrapped onto ${r.wrapped.length} more face${r.wrapped.length === 1 ? "" : "s"} (${r.wrapped.slice(0, 3).join(", ")}${r.wrapped.length > 3 ? ", ..." : ""})` : ""}${r.clipped ? ", clipped" : ", nothing clipped"}`,
  );
  return [
    `decals: ${reports.length} placed${warn.length ? `, ${warn.length} warning${warn.length === 1 ? "" : "s"}` : ""}`,
    ...warn.map((w) => `  ! ${w}`),
    ...lines.map((l) => `  ${l}`),
  ];
}

/**
 * A close-up of placed decals beside the picture they were placed from, framed by the same camera:
 * the decals' box (grown by `pad` metres) is projected through the guide's camera, grown by
 * `margin` (share of the tile, default 0.1), made `aspect` wide (default 1) and kept inside the
 * picture. `reference` goes to `Studio.sheet` as is (with `views: []` and no `close`): the crop of
 * the picture and the model through the same camera, at the same pixels, side by side.
 */
export function decalPictureClose(
  reports: DecalReport | DecalReport[],
  camera: PictureCamera,
  picture: { file: string; width: number; height: number },
  opts: { pad?: number; margin?: number; aspect?: number; name?: string } = {},
): {
  crop: [number, number, number, number];
  reference: {
    file: string;
    crop: [number, number, number, number];
    view:
      | string
      | {
          name: string;
          camera: {
            fov: number;
            matrix: number[];
            projection: number[];
            aspect: number;
          };
        };
    mpp?: number;
    origin?: V2;
    flip?: boolean;
    overlay: false;
  };
  text: string;
} {
  const rs = Array.isArray(reports) ? reports : [reports];
  if (!rs.length) throw new Error("decal picture close-up: no placed decal");
  const pad = opts.pad ?? 0.003,
    margin = opts.margin ?? 0.1,
    aspect = opts.aspect ?? 1;
  if (!(pad >= 0))
    throw new Error(
      `decal picture close-up: pad ${pad} must be metres, 0 or more`,
    );
  if (!(margin >= 0 && margin < 0.9))
    throw new Error(
      `decal picture close-up: margin ${margin} must be a share from 0 to 0.9`,
    );
  if (!(aspect > 0))
    throw new Error(`decal picture close-up: aspect ${aspect} must be above 0`);
  const lo = [0, 1, 2].map(
    (k) => Math.min(...rs.map((r) => r.box[0][k])) - pad,
  );
  const hi = [0, 1, 2].map(
    (k) => Math.max(...rs.map((r) => r.box[1][k])) + pad,
  );
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const x of [lo[0], hi[0]])
    for (const y of [lo[1], hi[1]])
      for (const z of [lo[2], hi[2]]) {
        const p = projectToPicture(camera, [x, y, z]);
        if (!p)
          throw new Error(
            "decal picture close-up: the decals' box lies behind the guide's camera",
          );
        x0 = Math.min(x0, p[0]);
        y0 = Math.min(y0, p[1]);
        x1 = Math.max(x1, p[0]);
        y1 = Math.max(y1, p[1]);
      }
  // grown by the margin, to the aspect, at least 16 pixels high, inside the picture
  let h = Math.max(
    (y1 - y0) / (1 - margin),
    (x1 - x0) / (1 - margin) / aspect,
    16,
  );
  let w = h * aspect;
  if (w > picture.width) {
    w = picture.width;
    h = w / aspect;
  }
  if (h > picture.height) {
    h = picture.height;
    w = h * aspect;
  }
  const cw = Math.max(1, Math.round(w)),
    ch = Math.max(1, Math.round(h));
  const cx = Math.round(
    Math.min(picture.width - cw, Math.max(0, (x0 + x1) / 2 - cw / 2)),
  );
  const cy = Math.round(
    Math.min(picture.height - ch, Math.max(0, (y0 + y1) / 2 - ch / 2)),
  );
  const crop: [number, number, number, number] = [cx, cy, cw, ch];
  const name = opts.name ?? rs.map((r) => r.id).join(", ");
  let reference: ReturnType<typeof decalPictureClose>["reference"];
  if ("basis" in camera) {
    const B = camera.basis;
    const c = lo.map((v, k) => (v + hi[k]) / 2);
    const dist = Math.max(
      1e-3,
      (c[0] - B.P[0]) * B.f[0] +
        (c[1] - B.P[1]) * B.f[1] +
        (c[2] - B.P[2]) * B.f[2],
    );
    // the crop of a perspective picture is the same camera with its centre moved by the crop
    const lc = lookCameraOf(
      { ...B, cx: B.cx - cx, cy: B.cy - cy },
      cw,
      ch,
      dist,
    );
    reference = {
      file: picture.file,
      crop,
      view: {
        name: `${name} through the picture's camera`,
        camera: {
          fov: lc.fov,
          matrix: lc.matrix,
          projection: lc.projection,
          aspect: lc.aspect,
        },
      },
      overlay: false,
    };
  } else
    reference = {
      file: picture.file,
      crop,
      view: camera.view,
      mpp: camera.mpp,
      origin: camera.origin_px,
      ...(camera.mirrored ? { flip: true } : {}),
      overlay: false,
    };
  return {
    crop,
    reference,
    text: `close-up of ${name}: picture [${cx}, ${cy}] to [${cx + cw}, ${cy + ch}] px (the decals at [${Math.round(x0)}, ${Math.round(y0)}] to [${Math.round(x1)}, ${Math.round(y1)}]), the model through the same camera`,
  };
}

/** A close-up of one placed decal for the look service: a box round it and the view along its normal. */
export function decalClose(r: DecalReport, pad = 0.003) {
  const n = r.normal;
  const el = (Math.asin(Math.max(-1, Math.min(1, n[1]))) * 180) / Math.PI;
  const az = (Math.atan2(n[0], n[2]) * 180) / Math.PI;
  return {
    close: { box: r.box, pad },
    views: [
      { name: `${r.id} square on`, az: +az.toFixed(2), el: +el.toFixed(2) },
      {
        name: `${r.id} from the side`,
        az: +(az + 35).toFixed(2),
        // a face looking up or down is seen from low down, so what hangs over its edges shows
        el: +(
          Math.abs(el) > 45 ? el - Math.sign(el) * 50 : Math.min(80, el + 25)
        ).toFixed(2),
      },
    ],
  };
}

// A made-up tracing state: a compact tool body seen from the left, outlines in picture pixels
// as the tracing tools store them (lines [x0,y0,x1,y1], arcs [x0,y0,x1,y1,xm,ym]). Scale
// 0.25 mm/px; world origin at picture (600, 300). Neighbours are traced edge to edge the way
// a tracer leaves them: the rail sits 1 px (0.25 mm) above the housing, the grip and the guard
// block meet the housing's lower edge exactly.
//   housing   x 300..940, y 200..330 (front top corner cut)
//   rail      x 340..860, y 185..199
//   grip      x 360..470 at the top, raked back to the bottom at y 520
//   guard     x 470..600, y 330..420, with the opening guard_opening (rounded, 8 sides)
//   window_1, window_2  rounded windows on the housing
//   fastener_1..3       small circles (two arcs each)
//   notch_1..5          small rectangles in a row on the housing
import type { References } from "../../../src/core3d/ref/refset.ts";

type Px = [number, number];

function poly(pts: Px[]): number[][] {
  return pts.map((p, i) => {
    const q = pts[(i + 1) % pts.length]!;
    return [p[0], p[1], q[0], q[1]];
  });
}

/** A rounded rectangle: 4 lines and 4 quarter arcs (as a fitted trace gives them). */
function rounded(x0: number, y0: number, x1: number, y1: number, r: number) {
  const k = r * (1 - Math.SQRT1_2);
  return [
    [x0 + r, y0, x1 - r, y0],
    [x1 - r, y0, x1, y0 + r, x1 - k, y0 + k],
    [x1, y0 + r, x1, y1 - r],
    [x1, y1 - r, x1 - r, y1, x1 - k, y1 - k],
    [x1 - r, y1, x0 + r, y1],
    [x0 + r, y1, x0, y1 - r, x0 + k, y1 - k],
    [x0, y1 - r, x0, y0 + r],
    [x0, y0 + r, x0 + r, y0, x0 + k, y0 + k],
  ];
}

function circle(cx: number, cy: number, r: number) {
  return [
    [cx - r, cy, cx + r, cy, cx, cy - r],
    [cx + r, cy, cx - r, cy, cx, cy + r],
  ];
}

function bounds(segs: number[][]): [number, number, number, number] {
  const xs = segs.flatMap((s) => s.filter((_, i) => i % 2 === 0));
  const ys = segs.flatMap((s) => s.filter((_, i) => i % 2 === 1));
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  return [x0, y0, Math.max(...xs) - x0, Math.max(...ys) - y0];
}

/**
 * The one document that builds the body from the tracing state, with no number copied from
 * the outlines. Typed numbers: widths across, the across shapes, rim, depths, fastener and
 * notch sizes, the finish size. `finish: false` leaves the finish step out.
 */
export function tracedSteps(finish = true) {
  const s = [
    {
      id: "housing",
      kind: "profile",
      stage: "form",
      inputs: [] as string[],
      params: {
        outline: { ref: "housing" },
        width: 0.04,
        across: { chamfer: 0.004 },
      },
    },
    {
      id: "grip",
      kind: "profile",
      stage: "form",
      inputs: [],
      params: {
        outline: { ref: "grip" },
        width: 0.028,
        across: { round: 0.007 },
      },
    },
    {
      id: "guard",
      kind: "profile",
      stage: "form",
      inputs: [],
      params: {
        outline: { ref: "guard" },
        width: 0.026,
        across: { taper: [0.026, 0.02] },
      },
    },
    {
      id: "rail",
      kind: "stack",
      stage: "form",
      inputs: [],
      params: {
        blocks: [{ name: "rail", outline: { ref: "rail" }, depth: 0.016 }],
      },
    },
    {
      id: "body",
      kind: "union",
      stage: "features",
      inputs: ["housing", "grip", "guard", "rail"],
      params: { union: "all" },
    },
    {
      id: "guard_hole",
      kind: "framed",
      stage: "features",
      inputs: ["body"],
      params: {
        outline: { ref: "guard_opening" },
        rim: { width: 0.0025, height: 0.001, slope_out: 15 },
        depth: "through",
      },
    },
    ...[1, 2].map((k, i) => ({
      id: `win${k}`,
      kind: "pocket",
      stage: "features",
      inputs: [i ? "win1" : "guard_hole"],
      params: {
        outline: { ref: `window_${k}`, offset: -0.001 },
        depth: 0.004,
      },
    })),
    ...[1, 2, 3].map((k) => ({
      id: `f${k}`,
      kind: "boss",
      stage: "features",
      inputs: [k === 1 ? "win2" : `f${k - 1}`],
      params: {
        outline: { circle: 0.005 },
        at: { ref: `fastener_${k}` },
        height: 0.001,
        slope: 15,
      },
    })),
    {
      id: "notches",
      kind: "pattern",
      stage: "features",
      inputs: ["f3"],
      params: {
        refs: ["notch_1", "notch_5"],
        count: 5,
        feature: {
          kind: "pocket",
          outline: { rect: [0.002, 0.004] },
          depth: 0.0015,
        },
      },
    },
  ];
  if (finish)
    s.push({
      id: "fin",
      kind: "finish",
      stage: "finish",
      inputs: ["notches"],
      params: {
        clamp: true,
        rules: [{ chamfer: 0.0006, edges: "outer" }],
      } as never,
    });
  return s;
}

export const ORIGIN_PX: Px = [600, 300];
export const MPP = 0.00025;

export function tracedBody(): References {
  const outlines: [string, number[][]][] = [
    [
      "housing",
      poly([
        [300, 200],
        [900, 200],
        [940, 240],
        [940, 330],
        [300, 330],
      ]),
    ],
    [
      "rail",
      poly([
        [340, 185],
        [860, 185],
        [860, 199],
        [340, 199],
      ]),
    ],
    [
      "grip",
      poly([
        [360, 330],
        [470, 330],
        [440, 520],
        [330, 520],
      ]),
    ],
    [
      "guard",
      poly([
        [470, 330],
        [600, 330],
        [600, 420],
        [462, 420],
      ]),
    ],
    ["guard_opening", rounded(490, 345, 585, 405, 14)],
    ["window_1", rounded(520, 225, 640, 290, 10)],
    ["window_2", rounded(680, 225, 800, 290, 10)],
    ["fastener_1", circle(345, 300, 8)],
    ["fastener_2", circle(880, 300, 8)],
    ["fastener_3", circle(396, 440, 8)],
    ...[0, 1, 2, 3, 4].map(
      (k) =>
        [
          `notch_${k + 1}`,
          poly([
            [700 + k * 30, 290],
            [708 + k * 30, 290],
            [708 + k * 30, 306],
            [700 + k * 30, 306],
          ]),
        ] as [string, number[][]],
    ),
  ];
  return {
    pictures: [
      {
        name: "side",
        file: "made-up.png",
        view: "left",
        mirrored: false,
        kind: "drawn",
        size_px: [1200, 700],
        scale: {
          from: [300, 600],
          to: [940, 600],
          metres: 640 * MPP,
          metres_per_px: MPP,
        },
      },
    ],
    outlines: outlines.map(([name, segs]) => ({
      name,
      picture: "side",
      closed: true,
      made_by: "agent",
      simplify_px: 1,
      segments_px: segs,
      bounds_px: bounds(segs),
    })),
  };
}

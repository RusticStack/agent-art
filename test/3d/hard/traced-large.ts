// A larger made-up tracing state for finish timing: the traced body of traced-body.ts made
// longer, with six windows, three notch rows of eight, ten fasteners and a skeleton stock
// frame with its opening. Same scale (0.25 mm/px); world origin at picture (1000, 300).
import type { References } from "../../../src/core3d/ref/refset.ts";

type Px = [number, number];

const poly = (pts: Px[]): number[][] =>
  pts.map((p, i) => {
    const q = pts[(i + 1) % pts.length]!;
    return [p[0], p[1], q[0], q[1]];
  });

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

const circle = (cx: number, cy: number, r: number) => [
  [cx - r, cy, cx + r, cy, cx, cy - r],
  [cx + r, cy, cx - r, cy, cx, cy + r],
];

function bounds(segs: number[][]): [number, number, number, number] {
  const xs = segs.flatMap((s) => s.filter((_, i) => i % 2 === 0));
  const ys = segs.flatMap((s) => s.filter((_, i) => i % 2 === 1));
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  return [x0, y0, Math.max(...xs) - x0, Math.max(...ys) - y0];
}

export const LARGE_ORIGIN_PX: Px = [1000, 300];
const MPP = 0.00025;

const WINDOWS: [number, number][] = [
  [420, 540],
  [580, 700],
  [740, 860],
  [1020, 1140],
  [1180, 1300],
  [1340, 1460],
];
const FASTENERS: Px[] = [
  [330, 300],
  [330, 240],
  [380, 306],
  [560, 306],
  [720, 306],
  [1160, 306],
  [1320, 306],
  [1500, 306],
  [1600, 300],
  [736, 440],
];
const ROWS = [870, 1470, 870];
const ROW_Y = [258, 258, 306];

export function largeBody(): References {
  const outlines: [string, number[][]][] = [
    [
      "housing",
      poly([
        [300, 200],
        [1640, 200],
        [1680, 240],
        [1680, 330],
        [300, 330],
      ]),
    ],
    [
      "rail",
      poly([
        [340, 185],
        [1600, 185],
        [1600, 199],
        [340, 199],
      ]),
    ],
    [
      "grip",
      poly([
        [700, 330],
        [810, 330],
        [780, 520],
        [670, 520],
      ]),
    ],
    [
      "guard",
      poly([
        [810, 330],
        [940, 330],
        [940, 420],
        [802, 420],
      ]),
    ],
    ["guard_opening", rounded(830, 345, 925, 405, 14)],
    [
      "stock",
      poly([
        [1680, 220],
        [1940, 220],
        [1940, 440],
        [1680, 440],
      ]),
    ],
    [
      "stock_opening",
      poly([
        [1700, 240],
        [1920, 240],
        [1920, 420],
        [1700, 420],
      ]),
    ],
    ...WINDOWS.map(
      ([x0, x1], k) =>
        [`window_${k + 1}`, rounded(x0, 225, x1, 290, 10)] as [
          string,
          number[][],
        ],
    ),
    ...FASTENERS.map(
      ([x, y], k) =>
        [`fastener_${k + 1}`, circle(x, y, 8)] as [string, number[][]],
    ),
    ...ROWS.flatMap((x0, r) =>
      [0, 7].map(
        (k) =>
          [
            `notch_${r + 1}_${k + 1}`,
            poly([
              [x0 + k * 18, ROW_Y[r]! - 8],
              [x0 + 8 + k * 18, ROW_Y[r]! - 8],
              [x0 + 8 + k * 18, ROW_Y[r]! + 8],
              [x0 + k * 18, ROW_Y[r]! + 8],
            ]),
          ] as [string, number[][]],
      ),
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
        size_px: [2000, 700],
        scale: {
          from: [300, 600],
          to: [1940, 600],
          metres: 1640 * MPP,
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

/** The document for the large body; `finish: false` leaves the finish step out. */
export function largeSteps(finish = true) {
  type S = {
    id: string;
    kind: string;
    stage: string;
    inputs: string[];
    params: Record<string, unknown>;
  };
  const s: S[] = [
    {
      id: "housing",
      kind: "profile",
      stage: "form",
      inputs: [],
      params: {
        outline: { ref: "housing" },
        width: 0.04,
        across: { chamfer: 0.003 },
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
      id: "stock",
      kind: "profile",
      stage: "form",
      inputs: [],
      params: {
        outline: { ref: "stock" },
        holes: [{ ref: "stock_opening" }],
        width: 0.024,
        across: { round: 0.002 },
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
      inputs: ["housing", "grip", "guard", "stock", "rail"],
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
  ];
  let last = "guard_hole";
  const add = (id: string, kind: string, params: Record<string, unknown>) => {
    s.push({ id, kind, stage: "features", inputs: [last], params });
    last = id;
  };
  WINDOWS.forEach((_, k) =>
    add(`win${k + 1}`, "pocket", {
      outline: { ref: `window_${k + 1}`, offset: -0.001 },
      depth: 0.004,
    }),
  );
  FASTENERS.forEach((_, k) =>
    add(`f${k + 1}`, "boss", {
      outline: { circle: 0.005 },
      at: { ref: `fastener_${k + 1}` },
      height: 0.001,
      slope: 15,
      allow_overlap: true,
    }),
  );
  ROWS.forEach((_, r) =>
    add(`notches${r + 1}`, "pattern", {
      refs: [`notch_${r + 1}_1`, `notch_${r + 1}_8`],
      count: 8,
      feature: {
        kind: "pocket",
        outline: { rect: [0.002, 0.004] },
        depth: 0.0015,
      },
    }),
  );
  // teeth along the rail's top
  add("teeth", "pattern", {
    on: "rail:rail.side_1",
    feature: { kind: "boss", outline: { rect: [0.003, 0.012] }, height: 0.002 },
    layout: { type: "row", from: [0, -0.14], to: [0, 0.14], count: 24 },
    one_side: true,
  });
  if (finish)
    s.push({
      id: "fin",
      kind: "finish",
      stage: "finish",
      inputs: [last],
      params: { clamp: true, rules: [{ chamfer: 0.0006, edges: "outer" }] },
    });
  return s;
}

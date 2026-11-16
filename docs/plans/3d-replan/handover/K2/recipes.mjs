// K2 material statements (not product code): per material its size, tile, relief and the features
// as released draw commands. Per feature: the shared fields (op, size, seed, scale ...) and per
// layer what differs (colours). Height: white high, black low, 0..1 spans relief_m. Roughness: grey
// = roughness. Occlusion: white open, dark in crevices. Every material is non-metal.

/** n hex greys from lo to hi (0..255). */
export const greys = (lo, hi, n) =>
  Array.from({ length: n }, (_, i) => {
    const v = Math.round(lo + ((hi - lo) * i) / Math.max(1, n - 1));
    const h = v.toString(16).padStart(2, "0");
    return `#${h}${h}${h}`;
  });

/** n colours through the given hex stops (even spacing). */
export const ramp = (stops, n) => {
  const rgb = stops.map((s) =>
    [1, 3, 5].map((k) => parseInt(s.slice(k, k + 2), 16)),
  );
  return Array.from({ length: n }, (_, i) => {
    const t = (i / Math.max(1, n - 1)) * (rgb.length - 1);
    const a = Math.min(rgb.length - 2, Math.floor(t)),
      f = t - a;
    return (
      "#" +
      rgb[a]
        .map((c, k) =>
          Math.round(c + (rgb[a + 1][k] - c) * f)
            .toString(16)
            .padStart(2, "0"),
        )
        .join("")
    );
  });
};

/** A grey for a 0..1 value. */
export const g = (v) => greys(Math.round(v * 255), 0, 1)[0];

/** Sparse noise: `keep` for the share left alone, then the colours. */
const sparse = (keep, colors) => ({
  colors: ["keep", ...colors],
  weights: [keep, ...colors.map(() => (1 - keep) / colors.length)],
});

/** The copies of a stated shape shifted by the tile size, so a shape over an edge continues on the far side. */
const tiled = (cmd, S) => {
  const out = [];
  for (const dx of [-S, 0, S])
    for (const dy of [-S, 0, S]) {
      const c = { ...cmd };
      if (c.points) c.points = c.points.map(([x, y]) => [x + dx, y + dy]);
      if (c.x !== undefined) c.x += dx;
      if (c.y !== undefined) c.y += dy;
      if (c.x1 !== undefined)
        Object.assign(c, {
          x1: c.x1 + dx,
          x2: c.x2 + dx,
          y1: c.y1 + dy,
          y2: c.y2 + dy,
        });
      out.push(c);
    }
  return out;
};

/**
 * Stated shapes (lines, curves, ellipses in tile fractions 0..1) drawn on each layer in passes
 * (e.g. a wide dark pass then a narrow light one = a rounded root), each pass wrapped at the edges.
 * style[layer] = [{ width?, color, ... }, ...] (width and sizes in texels).
 */
const shapes = (S, op, geoms, style) => {
  const st = { op };
  for (const [l, passes] of Object.entries(style)) {
    st[l] = [];
    for (const p of passes)
      for (const gm of geoms) {
        const c = { ...p };
        if (gm.points)
          c.points = gm.points.map(([x, y]) => [
            Math.round(x * S),
            Math.round(y * S),
          ]);
        if (gm.x !== undefined) {
          const grow = p.grow ?? 0;
          Object.assign(c, {
            x: Math.round(gm.x * S - grow),
            y: Math.round(gm.y * S - grow),
            w: Math.round(gm.w * S + 2 * grow),
            h: Math.round(gm.h * S + 2 * grow),
          });
          delete c.grow;
        }
        if (p.widthScale) {
          c.width = Math.max(1, Math.round((gm.width ?? 1) * p.widthScale));
          delete c.widthScale;
        }
        st[l].push(...tiled(c, S));
      }
  }
  return st;
};

/** A set of leaves: cells stretched into leaf shapes, a dark rim, domed, under a patch mask. */
const leaves = ({ size, stretch, seed, mask, lo, hi, base }) => ({
  op: "cells",
  size,
  stretch,
  gap: 1,
  jitter: 1,
  seed,
  mask,
  elevation: 70,
  variation: 2,
  contrast: 0.7,
  base: { colors: ramp(base, 8), gap_color: "#120c08" },
  height: {
    colors: greys(lo, hi, 24),
    gap_color: g((lo - 30) / 255),
    elevation: 90,
    bias: 0.45,
    contrast: 1.2,
    variation: 3,
  },
  rough: { colors: greys(175, 210, 4), gap_color: g(0.95) },
  ao: {
    colors: greys(200, 255, 6),
    gap_color: g(0.5),
    elevation: 90,
    bias: 0.3,
  },
});

/** Rounded pebbles under a patch mask, grey to brown, sand in the gaps. */
const pebbles = ({ size, seed, mask, gap }) => ({
  op: "cells",
  size,
  jitter: 1,
  gap: 4,
  seed,
  mask,
  elevation: 90,
  bias: 0.15,
  variation: 3,
  contrast: 1.1,
  base: {
    colors: ramp(
      ["#4a463e", "#5e5a50", "#726c60", "#857e70", "#7a6a56", "#968e7e"],
      10,
    ),
    gap_color: gap,
  },
  height: {
    colors: greys(60, 255, 32),
    gap_color: g(0.15),
    elevation: 90,
    bias: 0.5,
    contrast: 2.2,
    variation: 6,
  },
  rough: { colors: greys(150, 180, 4), gap_color: g(0.85) },
  ao: {
    colors: greys(180, 255, 6),
    gap_color: g(0.35),
    elevation: 90,
    bias: 0.3,
    contrast: 2,
  },
});

/** Needle sprays as thin cells; `mask` lays them over half-see-through. */
const needles = ({ size, seed, colors, mask }) => ({
  op: "cells",
  size,
  jitter: 1,
  gap: 1,
  seed,
  elevation: 90,
  bias: 0.4,
  contrast: 1.2,
  ...(mask ? { blend: "over" } : {}),
  base: {
    colors: mask ? colors.map((c) => c + "a0") : colors,
    gap_color: mask ? "#00000000" : "#0a1612",
  },
  height: {
    colors: mask ? ["#ffffff30", "#ffffff50", "#ffffff40"] : greys(110, 255, 8),
    gap_color: mask ? "#00000000" : g(0.1),
  },
  ao: {
    colors: mask ? ["#00000000", "#00000000"] : greys(200, 255, 3),
    gap_color: mask ? "#00000000" : g(0.5),
  },
});

/** Living leaves: cells stretched into leaf shapes, domed, fresh green. */
const greenLeaves = ({ size, stretch, seed, mask, base }) => ({
  op: "cells",
  size,
  stretch,
  gap: 1,
  jitter: 1,
  seed,
  ...(mask ? { mask } : {}),
  elevation: 70,
  variation: 2,
  contrast: 0.8,
  base: { colors: ramp(base, 8), gap_color: "#14240c" },
  height: {
    colors: greys(80, 255, 24),
    gap_color: g(0.05),
    elevation: 90,
    bias: 0.45,
    contrast: 1.4,
    variation: 3,
  },
  rough: { colors: greys(120, 150, 3), gap_color: g(0.7) },
  ao: { colors: greys(200, 255, 4), gap_color: g(0.5) },
});

export const RECIPES = {
  forest_floor: {
    size: 2048,
    tile: 4,
    relief_m: 0.035,
    fill: { base: "#1d140d", height: g(0.2), rough: g(0.92), ao: g(0.7) },
    // three overlapping patch masks: each leaf set lies only in its patches, so the sets overlap
    masks: ({ px }) => ({
      m1: [
        {
          op: "noise",
          colors: ["transparent", "#ffffff"],
          weights: [0.25, 0.75],
          scale: px(0.3),
          octaves: 3,
          seed: 101,
        },
      ],
      m2: [
        {
          op: "noise",
          colors: ["transparent", "#ffffff"],
          weights: [0.5, 0.5],
          scale: px(0.22),
          octaves: 3,
          seed: 102,
        },
      ],
      m3: [
        {
          op: "noise",
          colors: ["transparent", "#ffffff"],
          weights: [0.7, 0.3],
          scale: px(0.18),
          octaves: 3,
          seed: 103,
        },
      ],
    }),
    steps: ({ px }) => [
      // the soil under it all: dark damp crumb
      {
        op: "noise",
        scale: px(0.04),
        octaves: 3,
        seed: 21,
        base: { colors: ramp(["#150e09", "#1e150e", "#271b12", "#2e2116"], 8) },
        height: { colors: greys(20, 80, 16) },
        rough: { colors: greys(225, 240, 3) },
        ao: { colors: greys(140, 190, 4) },
      },
      // leaf litter in three overlapping sets: long, small and broad leaves, damp brown to olive
      leaves({
        size: px(0.032),
        stretch: 2.2,
        seed: 11,
        mask: "layer:m1",
        lo: 70,
        hi: 150,
        base: ["#22170e", "#30221a", "#3e2c1c", "#47361f"],
      }),
      leaves({
        size: px(0.022),
        stretch: 0.5,
        seed: 12,
        mask: "layer:m2",
        lo: 100,
        hi: 185,
        base: ["#2a1c10", "#3a2918", "#4a3720", "#3f3a20"],
      }),
      leaves({
        size: px(0.05),
        stretch: 1.4,
        seed: 13,
        mask: "layer:m3",
        lo: 130,
        hi: 215,
        base: ["#261a10", "#36261a", "#45331f", "#4d3b22"],
      }),
      // needles and leaf bits
      {
        op: "scatter",
        size: px(0.025),
        density: 0.012,
        seed: 31,
        base: { colors: ["#5a3a22", "#6b4a2c", "#3a2616", "#4a3a1e"] },
        height: { colors: [g(0.85), g(0.8), g(0.75), g(0.8)] },
        rough: { colors: [g(0.75), g(0.8), g(0.7), g(0.75)] },
      },
      // twigs
      {
        op: "scatter",
        size: px(0.12),
        density: 0.0008,
        seed: 41,
        base: { colors: ["#4b3b2d", "#3a2c20", "#55473a"] },
        height: { colors: [g(0.95), g(0.92), g(0.95)] },
        rough: { colors: [g(0.85), g(0.88), g(0.85)] },
      },
      // small green sprigs
      {
        op: "scatter",
        size: px(0.018),
        density: 0.0035,
        seed: 51,
        base: { colors: ["#2f4a1c", "#3f6024", "#4f7a2a"] },
        height: { colors: [g(0.9), g(0.95), g(0.9)] },
        rough: { colors: [g(0.6), g(0.55), g(0.6)] },
      },
      // moss tufts in a few places
      {
        op: "noise",
        scale: px(0.12),
        octaves: 3,
        seed: 61,
        base: sparse(0.96, ramp(["#1a2410", "#233114", "#2d3d18"], 4)),
        height: sparse(0.96, greys(170, 215, 4)),
        rough: sparse(0.96, greys(230, 245, 3)),
        ao: sparse(0.96, greys(220, 255, 3)),
      },
    ],
  },

  giant_bark: {
    size: 2048,
    tile: 3,
    relief_m: 0.16,
    fill: { base: "#1a0d08", height: g(0), rough: g(0.95), ao: g(0.25) },
    // the ridges (white) and the furrows between them (clear)
    masks: ({ px }) => ({
      ridge: [
        {
          op: "cells",
          size: [px(0.11), px(0.55)],
          jitter: 1,
          gap: 10,
          seed: 7,
          colors: ["#ffffff", "#ffffff"],
          gap_color: "transparent",
        },
      ],
      moss: [
        {
          op: "noise",
          colors: ["transparent", "#ffffff"],
          weights: [0.7, 0.3],
          scale: px(0.25),
          octaves: 3,
          seed: 8,
          mask: "!layer:ridge",
        },
      ],
    }),
    steps: ({ px }) => [
      // fibrous plates between the furrows, rounded, red-brown; same cells as the ridge mask
      {
        op: "cells",
        size: [px(0.11), px(0.55)],
        jitter: 1,
        gap: 10,
        seed: 7,
        elevation: 70,
        variation: 2,
        contrast: 0.9,
        base: {
          colors: ramp(
            ["#3a1a10", "#55291a", "#6c3522", "#7e432b", "#8f5236"],
            9,
          ),
          gap_color: "#26130b",
        },
        height: {
          colors: greys(60, 255, 40),
          gap_color: g(0.05),
          elevation: 90,
          bias: 0.5,
          contrast: 2.2,
          variation: 6,
        },
        rough: { colors: greys(205, 235, 4), gap_color: g(0.97) },
        ao: {
          colors: greys(170, 255, 8),
          gap_color: g(0.15),
          elevation: 90,
          bias: 0.3,
          contrast: 2,
        },
      },
      // long fibres along the plates (thin tall cells laid over, half see-through)
      {
        op: "cells",
        size: [px(0.012), px(0.3)],
        jitter: 1,
        gap: 1,
        seed: 17,
        mask: "layer:ridge",
        blend: "over",
        base: {
          colors: ["#00000040", "#00000018", "#ffffff10", "#ffb08018"],
          gap_color: "#00000050",
        },
        height: {
          colors: ["#00000030", "#00000010", "#ffffff10", "#ffffff20"],
          gap_color: "#00000040",
        },
        rough: { colors: ["#ffffff10", "#00000008"], gap_color: "#ffffff18" },
      },
      // cross cracks breaking the plates into blocks
      {
        op: "cells",
        size: [px(0.14), px(0.22)],
        jitter: 1,
        gap: 2,
        seed: 27,
        mask: "layer:ridge",
        blend: "over",
        base: { colors: ["#00000000", "#00000000"], gap_color: "#1c0e08c0" },
        height: { colors: ["#00000000", "#00000000"], gap_color: "#00000080" },
        ao: { colors: ["#00000000", "#00000000"], gap_color: "#00000060" },
      },
      // moss and lichen low in the furrows, in patches
      {
        op: "noise",
        scale: px(0.03),
        octaves: 2,
        seed: 37,
        mask: "layer:moss",
        base: sparse(
          0.35,
          ramp(["#141c0a", "#1b260d", "#233210", "#2e4014"], 6),
        ),
        height: sparse(0.35, greys(70, 140, 6)),
        rough: sparse(0.35, greys(235, 250, 2)),
      },
      {
        op: "scatter",
        size: px(0.01),
        density: 0.002,
        seed: 47,
        mask: "layer:ridge",
        base: { colors: ["#7f8a6a", "#6d7a5c", "#9a9a80"] },
      },
    ],
  },

  moss_ground: {
    size: 2048,
    tile: 3,
    relief_m: 0.045,
    fill: { base: "#14200b", height: g(0.2), rough: g(0.95), ao: g(0.6) },
    masks: ({ px }) => ({
      tufts: [
        {
          op: "noise",
          colors: ["transparent", "#ffffff"],
          weights: [0.45, 0.55],
          scale: px(0.2),
          octaves: 3,
          seed: 201,
        },
      ],
    }),
    steps: ({ px }) => [
      // cushions: soft swells (one noise for colour and relief), dark deep green in the dips, lighter tops
      {
        op: "noise",
        scale: px(0.14),
        octaves: 3,
        seed: 211,
        base: {
          colors: ramp(
            [
              "#0b1606",
              "#112009",
              "#172b0c",
              "#1e3710",
              "#284614",
              "#355818",
              "#4a6c22",
            ],
            16,
          ),
        },
        height: { colors: greys(20, 235, 40) },
        rough: { colors: greys(225, 245, 3) },
        ao: { colors: greys(110, 255, 12) },
      },
      // clumps over them in patches
      {
        op: "noise",
        scale: px(0.03),
        octaves: 2,
        seed: 221,
        mask: "layer:tufts",
        blend: "over",
        base: {
          colors: [
            "#0a140640",
            "#00000020",
            "#00000000",
            "#5a7a2a30",
            "#7a9a3850",
          ],
        },
        height: {
          colors: [
            "#00000050",
            "#00000020",
            "#00000000",
            "#ffffff30",
            "#ffffff60",
          ],
        },
        ao: {
          colors: [
            "#00000040",
            "#00000000",
            "#00000000",
            "#00000000",
            "#00000000",
          ],
        },
      },
      // fine fuzz: the moss stems
      {
        op: "noise",
        scale: 1,
        seed: 231,
        blend: "over",
        base: {
          colors: ["#00000030", "#ffffff12", "#a0c05018", "keep"],
          weights: [0.3, 0.2, 0.15, 0.35],
        },
        height: {
          colors: ["#00000030", "#ffffff18", "#ffffff10", "keep"],
          weights: [0.3, 0.2, 0.15, 0.35],
        },
      },
      // a few fallen needles and seed heads
      {
        op: "scatter",
        size: px(0.02),
        density: 0.0015,
        seed: 241,
        base: { colors: ["#5a3a22", "#6b4a2c", "#4a3020"] },
        height: { colors: [g(0.9), g(0.88), g(0.9)] },
        rough: { colors: [g(0.75), g(0.75), g(0.75)] },
      },
      {
        op: "scatter",
        size: 2,
        density: 0.002,
        seed: 251,
        base: { colors: ["#9ab040", "#b0b858", "#7c9a34"] },
        height: { colors: [g(1), g(1), g(1)] },
      },
    ],
  },

  trail_dirt: {
    size: 2048,
    tile: 4,
    relief_m: 0.03,
    fill: { base: "#2c1f15", height: g(0.4), rough: g(0.85), ao: g(1) },
    steps: ({ px, S }) => [
      // packed earth, broad tone changes
      {
        op: "noise",
        scale: px(0.6),
        octaves: 5,
        seed: 301,
        base: {
          colors: ramp(
            ["#22180f", "#2b1e14", "#33251a", "#3b2b1e", "#402f21"],
            12,
          ),
        },
        height: { colors: greys(70, 130, 24) },
        rough: { colors: greys(190, 225, 6) },
      },
      // compacted plates with fine cracks
      {
        op: "cells",
        size: px(0.25),
        jitter: 1,
        gap: 1,
        seed: 311,
        blend: "over",
        elevation: 90,
        bias: 0.3,
        contrast: 0.8,
        base: {
          colors: ["#00000018", "#00000008", "#ffffff08"],
          gap_color: "#00000040",
        },
        height: {
          colors: ["#ffffff00", "#ffffff10", "#ffffff18"],
          gap_color: "#00000050",
        },
        rough: { colors: ["#00000018", "#00000010"], gap_color: "#ffffff20" },
        ao: { colors: ["#ffffff00", "#ffffff00"], gap_color: "#00000040" },
      },
      // grit and small stones
      {
        op: "cells",
        size: px(0.018),
        jitter: 1,
        gap: 0,
        seed: 321,
        blend: "over",
        elevation: 90,
        bias: 0.4,
        contrast: 1.3,
        base: {
          colors: [
            "#00000000",
            "#00000000",
            "#00000000",
            "#5a4a3a90",
            "#6a5a48a0",
          ],
          gap_color: "#00000000",
        },
        height: {
          colors: [
            "#00000000",
            "#00000000",
            "#00000000",
            "#ffffff50",
            "#ffffff70",
          ],
          gap_color: "#00000000",
        },
      },
      {
        op: "scatter",
        size: 1,
        density: 0.02,
        seed: 331,
        base: { colors: ["#4d3d2c", "#1a120c", "#57463a"] },
      },
      // roots crossing the trail, half buried: a wide dark pass then a narrow lighter top
      // (each root in pieces that thin toward its tip, so it tapers instead of reading as a cable)
      shapes(
        S,
        "curve",
        [
          {
            points: [
              [-0.1, 0.18],
              [0.05, 0.12],
              [0.2, 0.09],
              [0.35, 0.1],
            ],
            width: px(0.09),
          },
          {
            points: [
              [0.35, 0.1],
              [0.5, 0.12],
              [0.6, 0.22],
              [0.75, 0.25],
            ],
            width: px(0.07),
          },
          {
            points: [
              [0.75, 0.25],
              [0.85, 0.27],
              [0.95, 0.22],
              [1.1, 0.2],
            ],
            width: px(0.05),
          },
          {
            points: [
              [0.24, 0.12],
              [0.3, 0.3],
              [0.28, 0.45],
              [0.22, 0.62],
            ],
            width: px(0.055),
          },
          {
            points: [
              [0.22, 0.62],
              [0.18, 0.75],
              [0.2, 0.85],
              [0.17, 0.95],
            ],
            width: px(0.035),
          },
          {
            points: [
              [0.55, 0.55],
              [0.68, 0.6],
              [0.78, 0.66],
              [0.86, 0.78],
            ],
            width: px(0.045),
          },
          {
            points: [
              [0.86, 0.78],
              [0.92, 0.84],
              [1.0, 0.86],
              [1.08, 0.86],
            ],
            width: px(0.028),
          },
          {
            points: [
              [0.62, 0.32],
              [0.7, 0.42],
              [0.66, 0.5],
              [0.72, 0.58],
            ],
            width: px(0.018),
          },
        ],
        {
          base: [
            { color: "#24170e", widthScale: 1.2 },
            { color: "#3e2a1b", widthScale: 1 },
            { color: "#4c3524", widthScale: 0.55 },
          ],
          height: [
            { color: g(0.55), widthScale: 1.2 },
            { color: g(0.72), widthScale: 1 },
            { color: g(0.86), widthScale: 0.65 },
            { color: g(0.96), widthScale: 0.35 },
          ],
          rough: [{ color: g(0.72), widthScale: 1 }],
          ao: [
            { color: g(0.55), widthScale: 1.2 },
            { color: g(1), widthScale: 1 },
          ],
        },
      ),
      // the roots half buried: soil drifts over them in patches
      {
        op: "noise",
        scale: px(0.12),
        octaves: 3,
        seed: 351,
        base: sparse(0.8, ramp(["#2b1e14", "#33251a", "#3a2a1d"], 4)),
        height: sparse(0.8, greys(95, 120, 4)),
        rough: sparse(0.8, greys(200, 220, 2)),
        ao: sparse(0.8, [g(1), g(1)]),
      },
      // foot-worn smoother patches
      {
        op: "noise",
        scale: px(0.5),
        octaves: 3,
        seed: 341,
        rough: sparse(0.7, greys(150, 175, 3)),
      },
    ],
  },

  mud: {
    size: 2048,
    tile: 3,
    relief_m: 0.03,
    fill: { base: "#1e150f", height: g(0.4), rough: g(0.5), ao: g(1) },
    steps: ({ px }) => [
      {
        op: "noise",
        scale: px(0.5),
        octaves: 4,
        seed: 401,
        base: {
          colors: ramp(["#170f0a", "#1e150e", "#251a12", "#2c2016"], 12),
        },
        height: { colors: greys(60, 160, 32) },
      },
      // churned: broad smooth lumps and dents
      {
        op: "noise",
        scale: px(0.12),
        octaves: 2,
        seed: 411,
        blend: "over",
        base: {
          colors: [
            "#00000030",
            "#00000018",
            "#00000000",
            "#ffffff06",
            "#ffffff0c",
          ],
        },
        height: {
          colors: [
            "#00000060",
            "#00000030",
            "#00000000",
            "#ffffff30",
            "#ffffff60",
          ],
        },
        ao: {
          colors: [
            "#00000030",
            "#00000000",
            "#00000000",
            "#00000000",
            "#00000000",
          ],
        },
      },
      // boot and hoof dents: a few soft hollows
      {
        op: "noise",
        scale: px(0.06),
        octaves: 2,
        seed: 421,
        blend: "over",
        height: sparse(0.88, ["#00000040", "#00000060"]),
        base: sparse(0.88, ["#00000014", "#0000001c"]),
      },
      // wet: glossy where low, damp elsewhere
      {
        op: "noise",
        scale: px(0.25),
        octaves: 3,
        seed: 431,
        rough: { colors: greys(60, 150, 8) },
      },
      {
        op: "noise",
        scale: px(0.18),
        octaves: 3,
        seed: 441,
        base: sparse(0.85, ["#18110b", "#1a120c"]),
        rough: sparse(0.85, [g(0.12), g(0.15)]),
        height: sparse(0.85, [g(0.25), g(0.27)]),
      },
      // a few bits of litter and grit pressed in
      {
        op: "scatter",
        size: px(0.02),
        density: 0.0012,
        seed: 451,
        base: { colors: ["#3a2a1c", "#2e3a1a", "#4a3a2a"] },
        height: { colors: [g(0.6), g(0.6), g(0.6)] },
        rough: { colors: [g(0.8), g(0.8), g(0.8)] },
      },
      {
        op: "scatter",
        size: 1,
        density: 0.01,
        seed: 461,
        base: { colors: ["#3b2c20", "#0f0a06"] },
      },
    ],
  },

  planks: {
    size: 1024,
    tile: 2,
    relief_m: 0.012,
    fill: { base: "#20261a", height: g(0), rough: g(0.9), ao: g(0.3) },
    masks: ({ px }) => ({
      board: [
        {
          op: "cells",
          size: [px(0.9), px(0.24)],
          layout: "brick",
          jitter: 0.12,
          gap: 3,
          seed: 501,
          colors: ["#ffffff", "#ffffff"],
          gap_color: "transparent",
        },
      ],
    }),
    steps: ({ px, S }) => [
      // the boards: split, slightly dished, silvered grey with warm hints; dark mossy gaps
      {
        op: "cells",
        size: [px(0.9), px(0.24)],
        layout: "brick",
        jitter: 0.12,
        gap: 3,
        seed: 501,
        elevation: 70,
        variation: 3,
        contrast: 0.6,
        profile: "flat",
        depth: 3,
        base: {
          colors: ramp(
            ["#4f4b43", "#5e5950", "#6c675c", "#7b7568", "#888172", "#948b7a"],
            10,
          ),
          gap_color: "#1d2414",
        },
        height: {
          colors: greys(170, 235, 16),
          gap_color: g(0),
          elevation: 90,
          bias: 0.4,
          contrast: 1,
          variation: 3,
        },
        rough: { colors: greys(185, 215, 4), gap_color: g(0.95) },
        ao: {
          colors: greys(210, 255, 4),
          gap_color: g(0.3),
          elevation: 90,
          bias: 0.3,
        },
      },
      // grain: long thin streaks along the boards
      {
        op: "cells",
        size: [px(0.5), px(0.007)],
        jitter: 1,
        gap: 1,
        seed: 511,
        mask: "layer:board",
        blend: "over",
        base: {
          colors: ["#00000020", "#ffffff10", "#00000010", "#5a402018"],
          gap_color: "#00000040",
        },
        height: { colors: ["#00000018", "#ffffff10"], gap_color: "#00000040" },
        rough: { colors: ["#ffffff08", "#ffffff08"], gap_color: "#ffffff18" },
      },
      // split-face waves along the grain
      {
        op: "cells",
        size: [px(0.3), px(0.05)],
        jitter: 1,
        gap: 0,
        seed: 521,
        mask: "layer:board",
        blend: "over",
        elevation: 90,
        bias: 0.3,
        height: { colors: ["#00000030", "#00000000", "#ffffff20"] },
        base: { colors: ["#00000014", "#00000000", "#ffffff0c"] },
      },
      // knots
      shapes(
        S,
        "ellipse",
        [
          { x: 0.12, y: 0.06, w: 0.035, h: 0.018 },
          { x: 0.47, y: 0.33, w: 0.025, h: 0.014 },
          { x: 0.81, y: 0.58, w: 0.04, h: 0.02 },
          { x: 0.29, y: 0.83, w: 0.028, h: 0.015 },
        ],
        {
          base: [
            { color: "#5a4c3c", fill: true, grow: 8 },
            { color: "#3a2c20", fill: true, grow: 3 },
            { color: "#2a1e14", fill: true },
          ],
          height: [
            { color: g(0.95), fill: true, grow: 3 },
            { color: g(0.75), fill: true },
          ],
          rough: [{ color: g(0.7), fill: true }],
        },
      ),
      // moss and dirt in the gaps and at board edges
      {
        op: "noise",
        scale: px(0.05),
        octaves: 2,
        seed: 531,
        mask: "!layer:board",
        base: {
          colors: ["#1d2414", "#2a3818", "#3c4f1e", "#14100c"],
          weights: [0.35, 0.3, 0.15, 0.2],
        },
      },
      // stains: darker weathering patches
      {
        op: "noise",
        scale: px(0.4),
        octaves: 3,
        seed: 541,
        mask: "layer:board",
        blend: "over",
        base: sparse(0.6, ["#00000010", "#00000018", "#3a30200c"]),
        rough: sparse(0.6, ["#ffffff10", "#ffffff18", "#ffffff08"]),
      },
    ],
  },

  pole_wood: {
    size: 1024,
    tile: 1.5,
    relief_m: 0.006,
    fill: { base: "#a89c82", height: g(0.5), rough: g(0.7), ao: g(1) },
    steps: ({ px, S }) => [
      // peeled wood: pale grey-tan, grain along v (the pole's length runs up the texture)
      {
        op: "noise",
        scale: px(0.3),
        octaves: 4,
        seed: 601,
        base: {
          colors: ramp(
            ["#93876e", "#a0947a", "#ab9f85", "#b6aa90", "#bfb399"],
            10,
          ),
        },
        height: { colors: greys(110, 150, 8) },
      },
      // drawknife facets: long shallow flats
      {
        op: "cells",
        size: [px(0.07), px(0.45)],
        jitter: 1,
        gap: 0,
        seed: 611,
        blend: "over",
        profile: "flat",
        depth: 6,
        elevation: 60,
        light: "left",
        contrast: 0.6,
        base: { colors: ["#00000014", "#00000008", "#ffffff08", "#ffffff10"] },
        height: {
          colors: ["#00000030", "#00000010", "#ffffff10", "#ffffff30"],
        },
      },
      // grain streaks
      {
        op: "cells",
        size: [px(0.006), px(0.35)],
        jitter: 1,
        gap: 1,
        seed: 621,
        blend: "over",
        base: {
          colors: ["#00000018", "#ffffff0c", "#6a503018"],
          gap_color: "#00000030",
        },
        height: { colors: ["#00000010", "#ffffff10"], gap_color: "#00000030" },
        rough: { colors: ["#ffffff06", "#ffffff06"], gap_color: "#ffffff10" },
      },
      // knots: dark core, raised rim, rings
      shapes(
        S,
        "ellipse",
        [
          { x: 0.2, y: 0.15, w: 0.035, h: 0.05 },
          { x: 0.68, y: 0.42, w: 0.03, h: 0.045 },
          { x: 0.4, y: 0.74, w: 0.04, h: 0.055 },
          { x: 0.88, y: 0.9, w: 0.025, h: 0.035 },
        ],
        {
          base: [
            { color: "#9a8a6c", fill: true, grow: 8 },
            { color: "#7e6a4c", fill: true, grow: 3 },
            { color: "#6a5438", fill: true },
          ],
          height: [
            { color: g(0.62), fill: true, grow: 6 },
            { color: g(0.7), fill: true, grow: 2 },
            { color: g(0.45), fill: true },
          ],
          rough: [{ color: g(0.6), fill: true, grow: 2 }],
          ao: [{ color: g(0.75), fill: true }],
        },
      ),
      // hand-worn darker, smoother patches
      {
        op: "noise",
        scale: px(0.35),
        octaves: 3,
        seed: 631,
        blend: "over",
        base: sparse(0.75, ["#3a2a1814", "#2a20141c"]),
        rough: sparse(0.75, ["#00000060", "#00000080"]),
      },
      // weathering specks
      {
        op: "scatter",
        size: 1,
        density: 0.01,
        seed: 641,
        base: { colors: ["#7a6e58", "#cfc4aa"] },
      },
    ],
  },

  rope: {
    size: 512,
    tile: 0.5,
    relief_m: 0.008,
    fill: { base: "#7d6a4c", height: g(0), rough: g(0.92), ao: g(0.4) },
    steps: ({ px, S }) => {
      // three strands laid as diagonal bands (period one strand = 1/16 of the tile), each rounded
      const n = 16,
        geoms = [];
      for (let k = 0; k < n; k++)
        geoms.push({
          points: [
            [(k + 0.5) / n - 0.5, -0.25],
            [(k + 0.5) / n + 0.75, 1.0],
          ],
        });
      const strands = [0, 1, 2].map((i) => geoms.filter((_, k) => k % 3 === i));
      const w = Math.round((S / n) * 0.62);
      const cols = ["#8a7554", "#7a6648", "#93805e"];
      const out = [];
      strands.forEach((gm, i) =>
        out.push(
          shapes(S, "line", gm, {
            base: [{ color: cols[i], width: w }],
            height: [
              { color: g(0.3), width: w },
              { color: g(0.6), width: Math.round(w * 0.7) },
              { color: g(0.85), width: Math.round(w * 0.45) },
              { color: g(1), width: Math.round(w * 0.2) },
            ],
            ao: [
              { color: g(0.75), width: w },
              { color: g(1), width: Math.round(w * 0.6) },
            ],
            rough: [{ color: g(0.9), width: w }],
          }),
        ),
      );
      // fibres: fine strokes along the strands
      const fib = [];
      for (let k = 0; k < n * 5; k++)
        fib.push({
          points: [
            [(k + 0.3) / (n * 5) - 0.5, -0.25],
            [(k + 0.3) / (n * 5) + 0.75, 1.0],
          ],
        });
      out.push(
        shapes(S, "line", fib, {
          base: [{ color: "#00000030", width: 1, blend: "over" }],
          height: [{ color: "#00000028", width: 1, blend: "over" }],
        }),
      );
      out.push(
        {
          op: "noise",
          scale: 2,
          octaves: 2,
          seed: 701,
          blend: "over",
          base: {
            colors: ["#00000020", "#ffffff14", "#a0a09018", "keep"],
            weights: [0.3, 0.2, 0.1, 0.4],
          },
        },
        {
          op: "noise",
          scale: px(0.12),
          octaves: 3,
          seed: 711,
          blend: "over",
          base: sparse(0.7, ["#8a8a8020", "#40382830"]),
        },
        {
          op: "scatter",
          size: 3,
          density: 0.004,
          seed: 721,
          base: { colors: ["#b0a080", "#c0b090"] },
          height: { colors: [g(1), g(1)] },
        },
      );
      return out;
    },
  },

  stream_bed: {
    size: 2048,
    tile: 2.5,
    relief_m: 0.05,
    fill: { base: "#5e5444", height: g(0.15), rough: g(0.8), ao: g(0.8) },
    masks: ({ px }) => ({
      p1: [
        {
          op: "noise",
          colors: ["transparent", "#ffffff"],
          weights: [0.4, 0.6],
          scale: px(0.2),
          octaves: 3,
          seed: 801,
        },
      ],
      p2: [
        {
          op: "noise",
          colors: ["transparent", "#ffffff"],
          weights: [0.7, 0.3],
          scale: px(0.25),
          octaves: 3,
          seed: 802,
        },
      ],
      wet: [
        {
          op: "noise",
          colors: ["transparent", "#ffffff"],
          weights: [0.5, 0.5],
          scale: px(0.6),
          octaves: 3,
          seed: 803,
        },
      ],
    }),
    steps: ({ px }) => [
      // sand: fine grain
      {
        op: "noise",
        scale: 2,
        octaves: 2,
        seed: 811,
        base: { colors: ramp(["#4e4536", "#5b5141", "#665b4a", "#72675a"], 8) },
        height: { colors: greys(20, 60, 8) },
      },
      // small pebbles and larger stones, rounded, grey to brown
      pebbles({ size: px(0.04), seed: 821, mask: "layer:p1", gap: "#3e362b" }),
      pebbles({ size: px(0.09), seed: 822, mask: "layer:p2", gap: "#3a3228" }),
      {
        op: "scatter",
        size: 1,
        density: 0.03,
        seed: 831,
        base: { colors: ["#857a68", "#3c3428", "#9a8f7c"] },
      },
      // wet: darker, glossier
      {
        op: "noise",
        scale: 3,
        seed: 841,
        mask: "layer:wet",
        blend: "over",
        base: { colors: ["#00000030", "#00000028"] },
        rough: { colors: ["#00000060", "#00000050"] },
      },
    ],
  },

  bark: {
    size: 1024,
    tile: 1.5,
    relief_m: 0.03,
    fill: { base: "#1f1a15", height: g(0), rough: g(0.92), ao: g(0.3) },
    masks: ({ px }) => ({
      ridge: [
        {
          op: "cells",
          size: [px(0.05), px(0.22)],
          jitter: 1,
          gap: 3,
          seed: 901,
          colors: ["#ffffff", "#ffffff"],
          gap_color: "transparent",
        },
      ],
    }),
    steps: ({ px }) => [
      {
        op: "cells",
        size: [px(0.05), px(0.22)],
        jitter: 1,
        gap: 3,
        seed: 901,
        elevation: 70,
        variation: 2,
        contrast: 0.8,
        base: {
          colors: ramp(
            ["#3a332b", "#4a4136", "#5a5043", "#685e50", "#756a5a"],
            9,
          ),
          gap_color: "#1c1712",
        },
        height: {
          colors: greys(80, 255, 32),
          gap_color: g(0.05),
          elevation: 90,
          bias: 0.5,
          contrast: 2,
          variation: 5,
        },
        rough: { colors: greys(210, 235, 3), gap_color: g(0.97) },
        ao: {
          colors: greys(170, 255, 6),
          gap_color: g(0.2),
          elevation: 90,
          bias: 0.3,
          contrast: 2,
        },
      },
      {
        op: "cells",
        size: [px(0.07), px(0.1)],
        jitter: 1,
        gap: 1,
        seed: 911,
        mask: "layer:ridge",
        blend: "over",
        base: { colors: ["#00000000", "#00000000"], gap_color: "#1c1712a0" },
        height: { colors: ["#00000000", "#00000000"], gap_color: "#00000070" },
      },
      {
        op: "noise",
        scale: px(0.15),
        octaves: 3,
        seed: 921,
        mask: "layer:ridge",
        blend: "over",
        base: sparse(0.8, ["#6a7a5040", "#8a8a7040", "#2a3a1840"]),
      },
    ],
  },

  carved_wood: {
    size: 1024,
    tile: 1,
    relief_m: 0.012,
    fill: { base: "#7a5a3a", height: g(0.7), rough: g(0.7), ao: g(1) },
    steps: ({ px, S }) => {
      const grooves = [0.08, 0.2, 0.24, 0.45, 0.62, 0.66, 0.7, 0.88].map(
        (y) => ({
          points: [
            [-0.1, y],
            [1.1, y],
          ],
        }),
      );
      return [
        {
          op: "noise",
          scale: px(0.25),
          octaves: 4,
          seed: 1001,
          base: {
            colors: ramp(["#6a4c30", "#77573a", "#836244", "#8e6c4c"], 10),
          },
          height: { colors: greys(150, 200, 8) },
        },
        // adze and knife facets
        {
          op: "cells",
          size: [px(0.06), px(0.09)],
          jitter: 1,
          gap: 0,
          seed: 1011,
          blend: "over",
          profile: "flat",
          depth: 5,
          elevation: 50,
          contrast: 0.7,
          base: {
            colors: ["#00000020", "#00000008", "#ffffff08", "#ffffff14"],
          },
          height: {
            colors: ["#00000040", "#00000014", "#ffffff10", "#ffffff30"],
          },
        },
        // grain along v
        {
          op: "cells",
          size: [px(0.006), px(0.3)],
          jitter: 1,
          gap: 1,
          seed: 1021,
          blend: "over",
          base: { colors: ["#00000018", "#ffffff0a"], gap_color: "#00000028" },
          height: {
            colors: ["#00000010", "#ffffff08"],
            gap_color: "#00000024",
          },
        },
        // carved grooves round the post, paint rubbed into them (ochre and charcoal)
        shapes(S, "line", grooves, {
          base: [
            { color: "#3a2a1a", width: px(0.022) },
            { color: "#a8642a", width: px(0.016) },
          ],
          height: [
            { color: g(0.45), width: px(0.022) },
            { color: g(0.2), width: px(0.012) },
          ],
          rough: [{ color: g(0.85), width: px(0.02) }],
          ao: [{ color: g(0.55), width: px(0.016) }],
        }),
        shapes(
          S,
          "line",
          grooves.filter((_, i) => i % 3 === 1),
          { base: [{ color: "#2a2420", width: px(0.016) }] },
        ),
        // paint worn off in places
        {
          op: "noise",
          scale: 2,
          seed: 1031,
          blend: "over",
          base: { colors: ["#7a5a3a90", "keep"], weights: [0.25, 0.75] },
        },
      ];
    },
  },

  weave: {
    size: 1024,
    tile: 0.8,
    relief_m: 0.01,
    fill: { base: "#2a2014", height: g(0), rough: g(0.85), ao: g(0.3) },
    steps: ({ S }) => {
      // plain over-under weave: 16 strands each way; each visible stretch is a rect arched along its length
      const n = 16,
        p = S / n,
        over = [],
        under = [];
      for (let r = 0; r < n; r++)
        for (let i = 0; i < n; i++) {
          if ((i + r) % 2 === 0)
            over.push({
              x: i * p,
              y: r * p + 0.08 * p,
              w: p,
              h: 0.84 * p,
              dir: "h",
              k: r,
            });
          else
            under.push({
              x: r * p + 0.08 * p,
              y: i * p,
              w: 0.84 * p,
              h: p,
              dir: "v",
              k: r,
            });
        }
      const segs = [...over, ...under];
      const tone = ["#c8a464", "#bf9a5a", "#d0ae6e", "#b8945a"];
      const rect = (s, f, color) => {
        const sx = s.dir === "h" ? s.w * f : s.w,
          sy = s.dir === "h" ? s.h : s.h * f;
        return {
          op: "rect",
          x: Math.round(s.x + (s.w - sx) / 2),
          y: Math.round(s.y + (s.h - sy) / 2),
          w: Math.round(sx),
          h: Math.round(sy),
          color,
        };
      };
      const across = (s, f, color) => {
        const sx = s.dir === "h" ? s.w : s.w * f,
          sy = s.dir === "h" ? s.h * f : s.h;
        return {
          op: "rect",
          x: Math.round(s.x + (s.w - sx) / 2),
          y: Math.round(s.y + (s.h - sy) / 2),
          w: Math.round(sx),
          h: Math.round(sy),
          color,
        };
      };
      const per = (fn) => segs.flatMap((s, i) => fn(s, i));
      return [
        {
          op: "rect",
          base: per((s) => [
            rect(s, 1, tone[s.k % 4]),
            rect(s, 0.9, tone[(s.k + 1) % 4]),
          ]),
          height: per((s) =>
            [
              rect(s, 1, g(0.45)),
              rect(s, 0.75, g(0.65)),
              across(s, 0.7, null),
              rect(s, 0.5, g(0.85)),
              rect(s, 0.25, g(1)),
            ].filter((c) => c.color),
          ),
          ao: per((s) => [rect(s, 1, g(0.7)), rect(s, 0.7, g(1))]),
          rough: per((s) => [rect(s, 1, g(0.7))]),
        },
        // split-cane fibres along each strand
        {
          op: "noise",
          scale: 1,
          seed: 1101,
          blend: "over",
          base: {
            colors: ["#00000020", "#ffffff14", "keep"],
            weights: [0.25, 0.2, 0.55],
          },
          height: {
            colors: ["#00000014", "#ffffff10", "keep"],
            weights: [0.25, 0.2, 0.55],
          },
        },
        {
          op: "noise",
          scale: 64,
          octaves: 3,
          seed: 1111,
          blend: "over",
          base: sparse(0.6, ["#5a402030", "#00000020"]),
        },
      ];
    },
  },

  thatch: {
    size: 1024,
    tile: 1.5,
    relief_m: 0.05,
    fill: { base: "#3a3128", height: g(0.5), rough: g(0.92), ao: g(1) },
    steps: ({ px, S }) => {
      const course = px(0.15),
        rows = Math.round(S / course),
        ch = S / rows;
      const bands = Array.from({ length: rows }, (_, i) => ({
        y: Math.round(i * ch),
        h: Math.round((i + 1) * ch) - Math.round(i * ch),
      }));
      return [
        // reed ends: tall thin cells, dark grey-brown with age
        {
          op: "cells",
          size: [px(0.007), px(0.13)],
          jitter: 1,
          gap: 1,
          seed: 1201,
          elevation: 80,
          variation: 3,
          base: {
            colors: ramp(
              ["#2a241d", "#3a3128", "#4a4034", "#5a4e3e", "#6a5c48"],
              8,
            ),
            gap_color: "#1a1612",
          },
          height: { colors: greys(100, 200, 12), gap_color: g(0.3) },
          ao: { colors: greys(200, 255, 3), gap_color: g(0.6) },
        },
        // courses: each lies over the one below, light at its lower edge, shaded under the next
        {
          op: "gradient",
          direction: "vertical",
          dither: "none",
          blend: "over",
          base: bands.map((b) => ({
            x: 0,
            y: b.y,
            w: S,
            h: b.h,
            colors: ["#00000070", "#00000030", "#00000000", "#ffffff10"],
          })),
          height: bands.map((b) => ({
            x: 0,
            y: b.y,
            w: S,
            h: b.h,
            colors: [
              "#000000c0",
              "#00000080",
              "#00000040",
              "#00000000",
              "#ffffff40",
            ],
          })),
          ao: bands.map((b) => ({
            x: 0,
            y: b.y,
            w: S,
            h: b.h,
            colors: ["#00000090", "#00000030", "#00000000"],
          })),
        },
        // moss creeping in, in patches
        {
          op: "noise",
          scale: px(0.2),
          octaves: 3,
          seed: 1211,
          blend: "over",
          base: sparse(0.8, ["#2a3a1880", "#3a4a2090", "#22301460"]),
          rough: sparse(0.8, ["#ffffff20", "#ffffff20", "#ffffff20"]),
        },
        {
          op: "scatter",
          size: 4,
          density: 0.002,
          seed: 1221,
          base: { colors: ["#8a7a5a", "#9a8a6a"] },
        },
      ];
    },
  },

  hide: {
    size: 1024,
    tile: 1.5,
    relief_m: 0.004,
    fill: { base: "#c8b48e", height: g(0.5), rough: g(0.75), ao: g(1) },
    steps: ({ px }) => [
      {
        op: "noise",
        scale: px(0.4),
        octaves: 4,
        seed: 1301,
        base: {
          colors: ramp(
            ["#a88e68", "#b89e76", "#c6ad86", "#d2bb94", "#dcc8a2"],
            12,
          ),
        },
        height: { colors: greys(100, 160, 12) },
        rough: { colors: greys(180, 205, 4) },
      },
      // soft wrinkles where it is stretched
      {
        op: "cells",
        size: [px(0.25), px(0.06)],
        jitter: 1,
        gap: 1,
        seed: 1311,
        blend: "over",
        elevation: 90,
        bias: 0.4,
        base: { colors: ["#00000008", "#ffffff08"], gap_color: "#4a301820" },
        height: { colors: ["#00000010", "#ffffff10"], gap_color: "#00000040" },
      },
      // grain and pores
      {
        op: "noise",
        scale: 2,
        seed: 1321,
        blend: "over",
        base: {
          colors: ["#00000014", "#ffffff10", "keep"],
          weights: [0.3, 0.2, 0.5],
        },
        height: {
          colors: ["#00000018", "#ffffff10", "keep"],
          weights: [0.3, 0.2, 0.5],
        },
      },
      {
        op: "scatter",
        size: 1,
        density: 0.004,
        seed: 1331,
        base: { colors: ["#6a5030"] },
        height: { colors: [g(0.3)] },
      },
      // stains and smoke
      {
        op: "noise",
        scale: px(0.3),
        octaves: 3,
        seed: 1341,
        blend: "over",
        base: sparse(0.75, ["#5a402030", "#3a2a1828"]),
      },
    ],
  },

  straw: {
    size: 512,
    tile: 0.6,
    relief_m: 0.008,
    fill: { base: "#7a6234", height: g(0), rough: g(0.85), ao: g(0.4) },
    steps: ({ px, S }) => [
      {
        op: "cells",
        size: [px(0.006), px(0.2)],
        jitter: 1,
        gap: 1,
        seed: 1401,
        elevation: 90,
        bias: 0.4,
        contrast: 1.4,
        variation: 3,
        base: {
          colors: ramp(
            ["#8a6e38", "#a8884a", "#c4a45e", "#d6b870", "#e2c88a"],
            10,
          ),
          gap_color: "#5a4424",
        },
        height: { colors: greys(90, 255, 16), gap_color: g(0.1) },
        ao: { colors: greys(200, 255, 3), gap_color: g(0.5) },
        rough: { colors: greys(170, 200, 3), gap_color: g(0.9) },
      },
      // cord ties round the bundle
      shapes(
        S,
        "line",
        [
          {
            points: [
              [-0.1, 0.3],
              [1.1, 0.3],
            ],
          },
          {
            points: [
              [-0.1, 0.8],
              [1.1, 0.8],
            ],
          },
        ],
        {
          base: [
            { color: "#4a3a26", width: px(0.022) },
            { color: "#6a5638", width: px(0.016) },
          ],
          height: [
            { color: g(0.7), width: px(0.022) },
            { color: g(0.95), width: px(0.014) },
          ],
          rough: [{ color: g(0.9), width: px(0.022) }],
        },
      ),
      shapes(
        S,
        "line",
        Array.from({ length: 24 }, (_, i) => [
          {
            points: [
              [i / 24, 0.288],
              [i / 24 + 0.02, 0.312],
            ],
          },
          {
            points: [
              [i / 24, 0.788],
              [i / 24 + 0.02, 0.812],
            ],
          },
        ]).flat(),
        {
          base: [{ color: "#2e2418", width: 2 }],
          height: [{ color: g(0.5), width: 2 }],
        },
      ),
      {
        op: "scatter",
        size: 3,
        density: 0.003,
        seed: 1411,
        base: { colors: ["#e8d49a", "#6a5430"] },
      },
    ],
  },

  clay: {
    size: 512,
    tile: 0.5,
    relief_m: 0.003,
    fill: { base: "#a0603a", height: g(0.5), rough: g(0.8), ao: g(1) },
    steps: ({ px, S }) => [
      {
        op: "noise",
        scale: px(0.15),
        octaves: 4,
        seed: 1501,
        base: {
          colors: ramp(["#8e5232", "#9c5c38", "#a8663e", "#b47248"], 10),
        },
        height: { colors: greys(110, 150, 8) },
        rough: { colors: greys(190, 215, 3) },
      },
      // throwing rings
      shapes(
        S,
        "line",
        Array.from({ length: 30 }, (_, i) => ({
          points: [
            [-0.1, (i + 0.5) / 30],
            [1.1, (i + 0.5) / 30],
          ],
        })),
        {
          height: [{ color: "#00000020", width: 3, blend: "over" }],
          base: [{ color: "#00000010", width: 3, blend: "over" }],
        },
      ),
      // a darker band of slip
      {
        op: "gradient",
        direction: "vertical",
        dither: "bayer",
        x: 0,
        y: Math.round(S * 0.55),
        w: S,
        h: Math.round(S * 0.25),
        blend: "over",
        base: {
          colors: [
            "#5a2a1800",
            "#5a2a18a0",
            "#5a2a18c0",
            "#5a2a18a0",
            "#5a2a1800",
          ],
        },
        rough: { colors: ["#00000000", "#00000040", "#00000000"] },
      },
      // soot from the firing
      {
        op: "noise",
        scale: px(0.12),
        octaves: 3,
        seed: 1511,
        blend: "over",
        base: sparse(0.75, ["#1a141060", "#1a141090", "#2a201840"]),
      },
      {
        op: "scatter",
        size: 1,
        density: 0.006,
        seed: 1521,
        base: { colors: ["#5a3420", "#c8885a"] },
        height: { colors: [g(0.3), g(0.6)] },
      },
    ],
  },

  stone: {
    size: 1024,
    tile: 2,
    relief_m: 0.03,
    fill: { base: "#6a6862", height: g(0.5), rough: g(0.85), ao: g(1) },
    steps: ({ px }) => [
      {
        op: "noise",
        scale: px(0.5),
        octaves: 5,
        seed: 1601,
        base: {
          colors: ramp(
            ["#4e4c48", "#5c5a55", "#6a6862", "#78756e", "#85827a"],
            14,
          ),
        },
        height: { colors: greys(60, 200, 32) },
        rough: { colors: greys(190, 230, 4) },
      },
      // water-worn lumps
      {
        op: "cells",
        size: px(0.3),
        jitter: 1,
        gap: 0,
        seed: 1611,
        blend: "over",
        elevation: 90,
        bias: 0.4,
        contrast: 1.2,
        base: { colors: ["#00000018", "#00000000", "#ffffff10"] },
        height: { colors: ["#00000040", "#00000000", "#ffffff30"] },
        ao: { colors: ["#00000030", "#00000000", "#00000000"] },
      },
      // grain, specks, lichen
      {
        op: "noise",
        scale: 1,
        seed: 1621,
        blend: "over",
        base: {
          colors: ["#00000018", "#ffffff14", "keep"],
          weights: [0.25, 0.2, 0.55],
        },
        height: {
          colors: ["#00000010", "#ffffff10", "keep"],
          weights: [0.25, 0.2, 0.55],
        },
      },
      {
        op: "noise",
        scale: px(0.05),
        octaves: 2,
        seed: 1631,
        base: sparse(0.93, ["#8a907a", "#a0a08a", "#6a7a5a"]),
      },
      // moss caps in patches
      {
        op: "noise",
        scale: px(0.25),
        octaves: 3,
        seed: 1641,
        base: sparse(0.85, ramp(["#1f3012", "#2c4418", "#3c5a20"], 4)),
        height: sparse(0.85, greys(170, 220, 4)),
        rough: sparse(0.85, greys(235, 250, 2)),
      },
    ],
  },

  moss: {
    size: 1024,
    tile: 1,
    relief_m: 0.02,
    fill: { base: "#1a2a0e", height: g(0.2), rough: g(0.95), ao: g(0.6) },
    steps: ({ px }) => [
      {
        op: "noise",
        scale: px(0.06),
        octaves: 3,
        seed: 1701,
        base: {
          colors: ramp(
            [
              "#0e1a07",
              "#15250a",
              "#1e340e",
              "#2a4612",
              "#3a5a18",
              "#56742a",
              "#7a8a34",
            ],
            16,
          ),
        },
        height: { colors: greys(20, 235, 40) },
        rough: { colors: greys(225, 245, 3) },
        ao: { colors: greys(110, 255, 12) },
      },
      {
        op: "noise",
        scale: px(0.015),
        octaves: 2,
        seed: 1705,
        blend: "over",
        base: {
          colors: [
            "#0a140640",
            "#00000020",
            "#00000000",
            "#6a8a3030",
            "#a0a04050",
          ],
        },
        height: {
          colors: [
            "#00000050",
            "#00000020",
            "#00000000",
            "#ffffff30",
            "#ffffff60",
          ],
        },
      },
      {
        op: "noise",
        scale: 1,
        seed: 1711,
        blend: "over",
        base: {
          colors: ["#00000030", "#ffffff14", "#c0c04020", "keep"],
          weights: [0.3, 0.2, 0.15, 0.35],
        },
        height: {
          colors: ["#00000030", "#ffffff18", "#ffffff10", "keep"],
          weights: [0.3, 0.2, 0.15, 0.35],
        },
      },
      {
        op: "scatter",
        size: 2,
        density: 0.003,
        seed: 1721,
        base: { colors: ["#a8b040", "#c0b850"] },
        height: { colors: [g(1), g(1)] },
      },
    ],
  },

  canopy_leaves: {
    size: 1024,
    tile: 1,
    relief_m: 0.01,
    fill: { base: "#0e1c18", height: g(0), rough: g(0.7), ao: g(0.4) },
    steps: ({ px }) => [
      // needle sprays: short thin cells in three crossing sets, dark blue-green
      needles({
        size: [px(0.004), px(0.05)],
        seed: 1801,
        colors: ["#16302a", "#1c3a32", "#22443a", "#2a4e42"],
      }),
      needles({
        size: [px(0.05), px(0.004)],
        seed: 1802,
        colors: ["#132a24", "#1a342c", "#203e34"],
        mask: true,
      }),
      needles({
        size: [px(0.006), px(0.035)],
        seed: 1803,
        colors: ["#1e3a32", "#28483e", "#32564a"],
        mask: true,
      }),
      {
        op: "noise",
        scale: px(0.2),
        octaves: 3,
        seed: 1811,
        blend: "over",
        base: sparse(0.6, ["#00000040", "#3a6a5020"]),
      },
    ],
  },

  understory_leaves: {
    size: 1024,
    tile: 1,
    relief_m: 0.008,
    fill: { base: "#1e3012", height: g(0), rough: g(0.6), ao: g(0.4) },
    masks: ({ px }) => ({
      m1: [
        {
          op: "noise",
          colors: ["transparent", "#ffffff"],
          weights: [0.45, 0.55],
          scale: px(0.15),
          octaves: 3,
          seed: 1901,
        },
      ],
    }),
    steps: ({ px }) => [
      greenLeaves({
        size: px(0.07),
        stretch: 1.8,
        seed: 1911,
        base: ["#2f5a1e", "#3c6e24", "#4a822c", "#5a9234"],
      }),
      greenLeaves({
        size: px(0.05),
        stretch: 0.6,
        seed: 1912,
        mask: "layer:m1",
        base: ["#376422", "#45782a", "#568c32", "#6aa03c"],
      }),
      {
        op: "noise",
        scale: px(0.15),
        octaves: 3,
        seed: 1921,
        blend: "over",
        base: sparse(0.6, ["#00000030", "#a0c06018"]),
      },
    ],
  },

  fern_fronds: {
    size: 1024,
    tile: 1,
    relief_m: 0.006,
    fill: { base: "#1e4012", height: g(0), rough: g(0.55), ao: g(0.5) },
    steps: ({ px, S }) => [
      // rows of pinnae (leaflets) along each frond rib, bright green, veins between
      {
        op: "cells",
        size: [px(0.02), px(0.09)],
        layout: "brick",
        jitter: 0.25,
        gap: 2,
        seed: 2001,
        elevation: 90,
        bias: 0.4,
        contrast: 1.2,
        variation: 2,
        base: {
          colors: ramp(
            ["#2e6a1a", "#3a8020", "#4a9428", "#5aa632", "#70b840"],
            10,
          ),
          gap_color: "#1a3a0e",
        },
        height: { colors: greys(90, 255, 16), gap_color: g(0.05) },
        rough: { colors: greys(130, 150, 3), gap_color: g(0.7) },
        ao: { colors: greys(200, 255, 3), gap_color: g(0.5) },
      },
      // the ribs
      shapes(
        S,
        "line",
        Array.from({ length: 4 }, (_, i) => ({
          points: [
            [(i + 0.5) / 4, -0.1],
            [(i + 0.5) / 4, 1.1],
          ],
        })),
        {
          base: [{ color: "#4a7a22", width: px(0.012) }],
          height: [{ color: g(0.6), width: px(0.012) }],
        },
      ),
      {
        op: "noise",
        scale: px(0.1),
        octaves: 3,
        seed: 2011,
        blend: "over",
        base: sparse(0.6, ["#00000020", "#c0e06018"]),
      },
    ],
  },
};

// P2.26 generated proof: five parts of our own design, each stated with this package's
// statements and the old way, rendered in close-up (clay and flat colours by region) at the
// same box, and stacked: new clay, old clay, new colour, old colour.
//   node docs/plans/3d-replan/handover/P2.26/proof.ts <out dir> [part]
import fs from "node:fs";
import sharp from "sharp";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { run } from "./try.ts";

const out =
  process.argv[2] ?? "C:/dev-overflow/claude-tmp/P2.26/evidence/proof";
const only = process.argv[3];
type S = { id: string; kind: string; inputs?: string[]; params: unknown };
const P = (id: string, params: object): S => ({
  id,
  kind: "profile",
  params: { plane: "left", ...params },
});
const DARK = "#27302f";
const EDGE = "#4a5755";
const RUB = "#141616";
const rect = (u0: number, v0: number, u1: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});

// 1. a layered housing: a plate standing 5 mm proud of the body, a wide chamfered border, a
// pressed lettering slot
const HOUSING_OUTLINE = {
  start: [0, -0.015],
  segments: [
    { to: [0.12, -0.015], name: "low" },
    { to: [0.12, 0.03], name: "back" },
    { to: [0.022, 0.03], name: "top" },
    { to: [0, 0.012], name: "nose" },
    { to: [0, -0.015], name: "front" },
  ],
};
const BODY = P("body", {
  width: 0.026,
  outline: rect(-0.02, -0.03, 0.14, 0.02),
  across: { chamfer: 0.001 },
});
const SLOT = (host: string): S => ({
  id: "slot",
  kind: "pocket",
  inputs: [host],
  params: {
    face: `${host === "hs" ? "hs" : "hs"}:side_left`,
    outline: { rounded: [0.06, 0.007, 0.002] },
    at: [{ rel: "offset_from", point: [0.018, 0.009, -0.065], by: [0, 0] }],
    depth: 0.0006,
  },
});
const housing = {
  new: [
    BODY,
    P("hs", {
      width: 0.036,
      proud: 0.005,
      outline: HOUSING_OUTLINE,
      border: {
        width: 0.006,
        drop: 0.003,
        stretches: [{ sides: ["nose"], width: 0.009 }],
      },
    }),
    SLOT("hs"),
    { id: "all", kind: "union", inputs: ["body", "slot"], params: {} },
  ],
  old: [
    BODY,
    P("hs", {
      width: 0.036,
      outline: HOUSING_OUTLINE,
      across: { chamfer: 0.0008 },
    }),
    SLOT("hs"),
    { id: "all", kind: "union", inputs: ["body", "slot"], params: {} },
  ],
  colours: [
    { region: "body", colour: DARK },
    { region: "hs", colour: DARK },
    { region: "hs:border_left", colour: EDGE },
    { region: "hs:border_right", colour: EDGE },
    { region: "slot", colour: RUB },
  ],
  box: [
    [-0.02, -0.032, -0.14],
    [0.02, 0.032, 0.02],
  ] as [number[], number[]],
};

// 2. a guard loop: a D-shaped ring, round section on the outer and inner edges
const GUARD_OUTER = {
  start: [0, 0],
  segments: [
    { to: [0.07, 0], name: "low" },
    { to: [0.07, 0.035], name: "back" },
    { to: [0.012, 0.035], name: "top" },
    { to: [0, 0], through: [-0.005, 0.017], name: "front" },
  ],
};
const GUARD_INNER = {
  start: [0.012, 0.008],
  segments: [
    { to: [0.062, 0.008] },
    { to: [0.062, 0.027] },
    { to: [0.016, 0.027] },
    { to: [0.012, 0.008], through: [0.006, 0.0175] },
  ],
};
const guard = {
  new: [
    P("gd", {
      width: 0.014,
      outline: GUARD_OUTER,
      loop: { inner: GUARD_INNER, section: { round: 0.004 } },
    }),
  ],
  old: [
    P("gd", {
      width: 0.014,
      outline: GUARD_OUTER,
      // the old way: a flat plate with the hole (an across chamfer of the inner edge is refused
      // by the library at the hole's corners)
      holes: [GUARD_INNER],
    }),
  ],
  colours: [{ region: "gd", colour: RUB }],
  box: [
    [-0.009, -0.002, -0.072],
    [0.009, 0.037, 0.007],
  ] as [number[], number[]],
};

// 3. a crescent pad on a bracket: concave front wrapping the bracket, convex rear
const PAD_OUTLINE = {
  start: [0.012, -0.058],
  segments: [
    { to: [0.022, -0.063], name: "toe" },
    { to: [0.022, 0.063], through: [0.036, 0], name: "rear" },
    { to: [0.012, 0.058], name: "heel" },
    { to: [0.012, -0.058], through: [0.019, 0], name: "front" },
  ],
};
const BRACKET = P("br", {
  width: 0.03,
  outline: rect(-0.01, -0.045, 0.016, 0.045),
  border: { width: 0.004, drop: 0.002 },
});
const pad = {
  new: [
    BRACKET,
    P("pad", {
      width: 0.04,
      outline: PAD_OUTLINE,
      border: { width: 0.006, drop: 0.005, profile: "round" },
    }),
    { id: "all", kind: "union", inputs: ["br", "pad"], params: {} },
  ],
  old: [
    P("br", {
      width: 0.03,
      outline: rect(-0.01, -0.045, 0.016, 0.045),
      across: { chamfer: 0.001 },
    }),
    P("pad", {
      width: 0.04,
      outline: rect(0.014, -0.06, 0.034, 0.06),
      across: { round: 0.008 },
    }),
    { id: "all", kind: "union", inputs: ["br", "pad"], params: {} },
  ],
  colours: [
    { region: "br", colour: DARK },
    { region: "br:border_left", colour: EDGE },
    { region: "pad", colour: RUB },
    { region: "pad:rear", colour: "#0b0c0c" },
  ],
  box: [
    [-0.022, -0.066, -0.04],
    [0.022, 0.066, 0.012],
  ] as [number[], number[]],
};

// 4. a leaning handle with a curved front: rounded ridges lying on its side along the front on
// a raised band, leaning back
const HANDLE = {
  start: [0, 0],
  segments: [
    { to: [0.055, 0], name: "top" },
    { to: [0.065, -0.08], name: "back" },
    { to: [0.035, -0.086], name: "low" },
    { to: [0, 0], through: [0.008, -0.04], name: "front" },
  ],
};
const handle = {
  new: [
    P("fg", {
      width: 0.024,
      outline: HANDLE,
      across: { pillow: { edge: 0.015, reach: 0.005 } },
      ridges: {
        on: "both",
        along: ["front"],
        inset: 0.0015,
        count: 11,
        width: 0.0032,
        height: 0.0016,
        length: [0.013, 0.009],
        lean: 30,
        band: { width: 0.008, height: 0.0012 },
      },
    }),
  ],
  old: [
    P("fg", {
      width: 0.024,
      outline: HANDLE,
      across: { pillow: { edge: 0.015, reach: 0.005 } },
      ridges: {
        side: "front",
        count: 11,
        width: 0.0032,
        height: 0.0022,
        length: [0.013, 0.009],
      },
    }),
  ],
  colours: [
    { region: "fg", colour: DARK },
    { region: "fg:ridge_top", colour: RUB },
    { region: "fg:ridge_foot", colour: RUB },
    { region: "fg:band_top", colour: "#3b4644" },
    { region: "fg:band_side", colour: "#3b4644" },
  ],
  box: [
    [-0.017, -0.09, -0.068],
    [0.017, 0.006, 0.008],
  ] as [number[], number[]],
};

// 5. a grip with a strut: one pillowed piece, the strut thinner, a rubber panel following the
// grip's outline, a back band running round the fillet into the strut's top
const GRIP = {
  start: [0, 0],
  segments: [
    { to: [0.03, 0], name: "top" },
    { to: [0.052, -0.04], name: "back" },
    { to: [0.19, -0.052], name: "strut_top" },
    { to: [0.19, -0.07], name: "strut_end" },
    { to: [0.07, -0.084], name: "strut_low" },
    { to: [0.05, -0.104], name: "heel" },
    { to: [0.018, -0.11], name: "low" },
    { to: [0, 0], through: [0.004, -0.055], name: "front" },
  ],
  corners: [
    { at: "back", fillet: 0.016 },
    { at: "strut_low", fillet: 0.01 },
  ],
};
const grip = {
  new: [
    P("g", {
      width: 0.032,
      outline: GRIP,
      swell: [
        { at: 0.05, width: 0.032 },
        { at: 0.1, width: 0.02 },
      ],
      across: { pillow: { edge: 0.019, reach: 0.007 } },
      panel: {
        offset: 0.008,
        from: "low",
        to: "top",
        depth: 0.0008,
        corner: 0.003,
      },
      band: {
        along: ["back", "back.fillet", "strut_top"],
        width: 0.005,
        raise: 0.0008,
      },
    }),
  ],
  old: [
    P("grip", {
      width: 0.032,
      across: { chamfer: 0.0015 },
      outline: {
        start: [0, 0],
        segments: [
          { to: [0.03, 0] },
          { to: [0.06, -0.1] },
          { to: [0.012, -0.11] },
        ],
        close: true,
      },
    }),
    P("strut", {
      width: 0.02,
      across: { chamfer: 0.0015 },
      outline: rect(0.045, -0.084, 0.19, -0.052),
    }),
    P("foot", {
      width: 0.03,
      across: { chamfer: 0.0015 },
      outline: rect(0.008, -0.11, 0.07, -0.096),
    }),
    {
      id: "panel",
      kind: "pocket",
      inputs: ["grip"],
      params: {
        face: "grip:side_left",
        outline: { rounded: [0.012, 0.05, 0.003] },
        at: [{ rel: "offset_from", point: [0.016, -0.05, -0.028], by: [0, 0] }],
        turn: 14,
        depth: 0.0008,
      },
    },
    {
      id: "all",
      kind: "union",
      inputs: ["panel", "strut", "foot"],
      params: {},
    },
  ],
  colours: [
    { region: "g", colour: DARK },
    { region: "grip", colour: DARK },
    { region: "strut", colour: DARK },
    { region: "foot", colour: DARK },
    { region: "g:panel_floor", colour: RUB },
    { region: "g:panel_wall", colour: RUB },
    { region: "panel", colour: RUB },
    { region: "g:band_top", colour: "#5a3a24" },
    { region: "g:band_wall", colour: "#5a3a24" },
  ],
  box: [
    [-0.018, -0.114, -0.12],
    [0.018, 0.004, 0.004],
  ] as [number[], number[]],
};

const PARTS: Record<
  string,
  {
    new: S[];
    old: S[];
    colours: { region: string; colour: string }[];
    box: [number[], number[]];
  }
> = {
  housing,
  guard,
  pad,
  handle,
  grip,
};

const cad = await loadCad();
const studio = new Studio();
const log: string[] = [];
for (const [name, p] of Object.entries(PARTS)) {
  if (only && only !== name) continue;
  const o = {
    colours: p.colours,
    box: p.box,
    tile: 700,
    views: ["left", "front_left"],
  };
  const a = await run(studio, cad, out, `${name}-new`, p.new, o);
  const b = await run(studio, cad, out, `${name}-old`, p.old, o);
  log.push(...a.lines, ...b.lines);
  const files = [
    `${name}-new-close`,
    `${name}-old-close`,
    `${name}-new-close-colour`,
    `${name}-old-close-colour`,
  ].map((f) => `${out}/${f}.png`);
  const metas = await Promise.all(files.map((f) => sharp(f).metadata()));
  const w = Math.max(...metas.map((m) => m.width!));
  const h = metas.reduce((s, m) => s + m.height!, 0);
  let y = 0;
  const layers = files.map((f, i) => {
    const l = { input: f, top: y, left: 0 };
    y += metas[i]!.height!;
    return l;
  });
  await sharp({
    create: { width: w, height: h, channels: 3, background: "#101214" },
  })
    .composite(layers)
    .png()
    .toFile(`${out}/${name}-beside.png`);
}
fs.writeFileSync(`${out}/proof.log`, log.join("\n"));
await studio.close();
process.exit(0);

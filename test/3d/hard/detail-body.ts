// A generated body that shows every detail kind of the round, swell and surface packages: a
// housing with a framed guard opening and its padded rim, a label plate and a panel line; a
// stock with smooth width and a textured panel; a coil ring with grooved rings and teeth, and
// a knurled rod. Used by the detail test and by the proof sheets (handover/P2.10).
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { AssetDoc, JsonObject } from "../../../src/core3d/doc/index.ts";

const rect = (u0: number, u1: number, v0: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});
const at = (x: number, y: number, z: number) => [
  { rel: "offset_from", point: [x, y, z], by: [0, 0] },
];
const rod = (id: string, r: number, z0: number, z1: number, y: number) => ({
  id,
  kind: "body",
  params: {
    along: "z",
    stations: [
      { at: z0, name: "a", section: { circle: { center: [0, y], radius: r } } },
      { at: z1, name: "b", section: { circle: { center: [0, y], radius: r } } },
    ],
  },
});

export const DETAIL_STEPS: {
  id: string;
  kind: string;
  inputs?: string[];
  params: unknown;
}[] = [
  {
    id: "housing",
    kind: "profile",
    params: {
      outline: rect(0, 0.14, 0, 0.05),
      plane: "left",
      width: 0.03,
      across: { chamfer: 0.002 },
    },
  },
  {
    id: "stock",
    kind: "profile",
    params: {
      outline: rect(0.14, 0.3, 0.004, 0.04),
      plane: "left",
      width: 0.03,
      across: { round: 0.003 },
      swell: [
        { at: 0.15, width: 0.03 },
        { at: 0.22, width: 0.016 },
        { at: 0.29, width: 0.026 },
      ],
    },
  },
  {
    id: "guard",
    kind: "framed",
    inputs: ["housing"],
    params: {
      face: "housing:side_left",
      outline: { rounded: [0.04, 0.018, 0.006] },
      at: at(0.015, 0.02, -0.09),
      depth: "through",
      rim: { width: 0.003, height: 0.0015 },
    },
  },
  {
    id: "pad",
    kind: "padded_rim",
    inputs: ["guard"],
    params: { opening: "guard", round: 0.0012 },
  },
  {
    id: "tag",
    kind: "plate",
    inputs: ["pad"],
    params: {
      face: "housing:side_left",
      outline: { rect: [0.03, 0.01] },
      at: at(0.015, 0.04, -0.035),
      height: 0.0006,
      gap: 0.0006,
      label: true,
    },
  },
  {
    id: "seam",
    kind: "panel_line",
    inputs: ["tag"],
    params: {
      on: ["housing:side_left"],
      points: [
        [0.015, 0.007, -0.005],
        [0.015, 0.007, -0.06],
        [0.015, 0.04, -0.06],
      ],
      width: 0.0008,
      depth: 0.0005,
    },
  },
  {
    id: "grip_tex",
    kind: "texture_cut",
    inputs: ["stock"],
    params: {
      face: "stock:side_left",
      outline: { rounded: [0.05, 0.022, 0.005] },
      at: at(0.008, 0.022, -0.22),
      cell: "diamond",
      pitch: 0.0025,
      depth: 0.0003,
    },
  },
  rod("coil", 0.014, 0, 0.02, 0.025),
  {
    id: "rings",
    kind: "groove_rings",
    inputs: ["coil"],
    params: {
      on: "coil:round",
      count: 3,
      depth: 0.0006,
      profile: "v",
      width: 0.0016,
    },
  },
  {
    id: "gear",
    kind: "teeth",
    inputs: ["rings"],
    params: {
      on: "coil:round",
      count: 30,
      depth: 0.0009,
      length: 0.006,
      at: 0.006,
    },
  },
  rod("knob", 0.005, 0.02, 0.045, 0.025),
  {
    id: "kn",
    kind: "knurl",
    inputs: ["knob"],
    params: { on: "knob:round", pitch: 0.0016, depth: 0.0003, length: 0.018 },
  },
  {
    id: "all",
    kind: "union",
    inputs: ["seam", "grip_tex", "gear", "kn"],
    params: { union: "all" },
  },
];

export function detailDoc(): AssetDoc {
  const d0 = createDoc({
    name: "detail",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  return addOps(
    d0,
    DETAIL_STEPS.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (s.kind === "profile" || s.kind === "body"
        ? "form"
        : "features") as never,
      params: s.params as JsonObject,
      inputs: s.inputs ?? [],
      names: [],
    })),
  ).doc;
}

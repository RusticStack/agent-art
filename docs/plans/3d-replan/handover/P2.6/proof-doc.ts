// The statements of the P2.6 proof document (also used by test/3d/hard/evaluator.test.ts in a
// shorter form). Metres; X left, Y up, Z front.
export interface Step {
  id: string;
  kind: string;
  stage: "form" | "features" | "finish";
  params: unknown;
  inputs: string[];
}

export function proofOps(): Step[] {
  return [
    {
      id: "recv",
      kind: "stack",
      stage: "form",
      inputs: [],
      params: {
        blocks: [
          { name: "base", outline: { rect: [0.2, 0.04], centre: [0, 0.02] }, plane: "left", depth: 0.034 },
          { name: "top", outline: { rect: [0.13, 0.012], centre: [-0.025, 0.046] }, plane: "left", depth: 0.026 },
        ],
      },
    },
    {
      id: "rail",
      kind: "pattern",
      stage: "features",
      inputs: ["recv"],
      params: { on: "recv:top.top", preset: "rail", count: 10, pitch: 0.01 },
    },
    {
      id: "pk",
      kind: "pocket",
      stage: "features",
      inputs: ["rail"],
      params: {
        face: "recv:base.end",
        outline: { rounded: [0.05, 0.024, 0.003] },
        depth: 0.004,
        symmetry: "none",
        at: [{ rel: "offset_from", face: "recv:base.end", by: [0.03, 0] }],
      },
    },
    {
      id: "port",
      kind: "framed",
      stage: "features",
      inputs: ["pk"],
      params: {
        face: "pk:floor",
        outline: { circle: 0.012 },
        depth: 0.005,
        symmetry: "none",
        rim: { width: 0.002, height: 0.0012, slope_out: 30, slope_in: 20 },
      },
    },
    {
      id: "plate",
      kind: "plate",
      stage: "features",
      inputs: ["port"],
      params: {
        face: "recv:base.start",
        outline: { rect: [0.05, 0.02] },
        height: 0.0012,
        gap: 0.0008,
        depth: 0.0008,
        symmetry: "none",
        at: [
          { rel: "inset_from", edge: "recv:base.bottom|recv:base.start", by: 0.006 },
          { rel: "inset_from", edge: "recv:base.right|recv:base.start", by: 0.012 },
        ],
      },
    },
    {
      id: "sight",
      kind: "place",
      stage: "features",
      inputs: ["plate"],
      params: {
        name: "sight",
        size: [0.012, 0.008, 0.02],
        one_side: true,
        relations: [
          { rel: "proud_of", face: "rail.4:top" },
          { rel: "centred_on", face: "rail.4:top" },
        ],
      },
    },
    {
      id: "grip",
      kind: "body",
      stage: "form",
      inputs: [],
      params: {
        along: "y",
        stations: [
          { at: -0.1, name: "low", section: { rect: [0.026, 0.044], corner: { fillet: 0.006 } } },
          { at: 0.004, name: "high", section: { rect: [0.03, 0.036], corner: { fillet: 0.006 } } },
        ],
      },
    },
    {
      id: "grooves",
      kind: "pattern",
      stage: "features",
      inputs: ["grip"],
      params: {
        on: "grip:low-high.right",
        feature: { kind: "pocket", outline: { rect: [0.002, 1] }, depth: 0.0008 },
        layout: { type: "across", count: 7, angle: 20, margin: 0.012 },
      },
    },
    {
      id: "gun",
      kind: "union",
      stage: "features",
      inputs: ["plate", "grooves"],
      params: {},
    },
    {
      id: "fin",
      kind: "finish",
      stage: "finish",
      inputs: ["gun"],
      params: {
        clamp: true,
        rules: [
          {
            chamfer: 0.0005,
            edges: "outer",
            except: { or: ["recv:base.bottom", { face: "grip:*" }, { face: "grooves*" }] },
          },
        ],
      },
    },
  ];
}

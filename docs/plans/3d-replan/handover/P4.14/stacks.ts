// P4.14 proof statements: the layer stacks of the four generated shapes, as an agent would state
// them (each one is also an example in the handover note).
type V3 = [number, number, number];

const ring = (z: number, r: number, n = 64): V3[] =>
  Array.from({ length: n + 1 }, (_, k) => {
    const a = (2 * Math.PI * k) / n;
    return [r * Math.cos(a), r * Math.sin(a), z] as V3;
  });

export const STEEL = { colour: "#8b8f93", roughness: 0.38, metallic: 1 };

export const STACKS: Record<
  string,
  {
    shape: string;
    size?: number;
    relief_edge_mm?: number;
    assign: object[];
    layers: object[];
    view: string;
    closeView?: string;
    close: { region?: string | string[]; box?: [V3, V3]; pad?: number };
    masks: string[];
    maskView?: string;
    maskClose?: { box: [V3, V3]; pad?: number };
  }
> = {
  // a painted steel box with bolts, rusted with runs
  box: {
    shape: "box",
    assign: [{ material: STEEL }],
    layers: [
      {
        id: "paint",
        kind: "coat",
        coat: {
          coats: [
            { name: "primer", colour: "#7c3424", roughness: 0.7 },
            { name: "olive", colour: "#4a5a3a", roughness: 0.5 },
          ],
          chips: { amount: 0.45, size_mm: 3, impacts: 5, rim_mm: 0.3 },
          scratches: {
            direction: [1, 0, 0],
            length_mm: 14,
            density: 0.25,
            width_mm: 0.15,
          },
          fade: { toward: [0.3, 1, 0.2], amount: 0.35 },
          seed: 3,
        },
      },
      {
        id: "rust",
        kind: "rust",
        rust: {
          amount: 0.45,
          seeds: {
            edges: 0.7,
            recesses: 0.8,
            fasteners: { name: ["bolts.*", "lid.*"] },
            reach_mm: 5,
          },
          runs: { length_mm: 30, width_mm: 1.4 },
          seed: 2,
        },
      },
      { id: "dust", kind: "deposit", deposit: { dust: { amount: 0.35 } } },
    ],
    view: "30,25",
    closeView: "15,10",
    close: {
      box: [
        [-0.03, 0.035, 0.02],
        [0.03, 0.063, 0.03],
      ],
      pad: 0.003,
    },
    masks: ["paint.chips", "rust.seeds", "rust.rust", "rust.runs"],
  },
  // a tube with soot at the muzzle, heat tint along it and a weld bead round it, two stamps
  tube: {
    shape: "tube",
    assign: [{ material: { colour: "#9a9ea3", roughness: 0.3, metallic: 1 } }],
    layers: [
      {
        id: "weld",
        kind: "marks",
        marks: {
          welds: [
            {
              path: ring(0.06, 0.012),
              width_mm: 5,
              height_mm: 1.2,
              ripple_mm: 1.1,
              heat_mm: 6,
            },
          ],
          stamps: [
            { at: [0, 0.012, 0.03], shape: "ring", size_mm: 5, depth_mm: 0.2 },
            {
              at: [0, 0.012, 0.04],
              shape: "triangle",
              size_mm: 4,
              depth_mm: 0.2,
            },
          ],
        },
      },
      {
        id: "fire",
        kind: "deposit",
        deposit: {
          heat: {
            from: [0, 0, 0.16],
            to: [0, 0, 0],
            start_mm: 8,
            length_mm: 70,
          },
          soot: [
            { near: { name: "bore:*" }, radius_mm: 6 },
            {
              at: [0, 0, 0.16],
              radius_mm: 13,
              direction: [0, 0, -1],
              length_mm: 6,
            },
          ],
          grease: [{ at: [0, -0.012, 0.025], within_mm: 9 }],
        },
      },
    ],
    view: "40,20",
    closeView: "60,25",
    close: {
      box: [
        [-0.013, -0.013, 0.045],
        [0.013, 0.013, 0.16],
      ],
      pad: 0.003,
    },
    masks: ["weld.welds", "weld.heat", "fire.heat", "fire.soot"],
  },
  // a polymer block with stipple, a parting line, a taped wrap and handling polish
  poly: {
    shape: "block",
    assign: [{ material: { colour: "#2f3337", roughness: 0.65, metallic: 0 } }],
    layers: [
      {
        id: "shell",
        kind: "polymer",
        colour: "#2f3337",
        roughness: 0.62,
        polymer: {
          parting: {
            point: [0, 0.016, 0],
            normal: [0, 1, 0],
            width_mm: 0.3,
            height_mm: 0.05,
          },
          stipple: {
            mask: {
              box: { min: [-0.038, 0.006, 0.019], max: [0.012, 0.026, 0.03] },
              soft: 0.0005,
            },
            size_mm: 0.9,
            depth_mm: 0.15,
          },
          polish: {
            mask: {
              sphere: { centre: [-0.03, 0.032, 0.0], radius: 0.016 },
              soft: 0.008,
            },
            amount: 0.6,
          },
        },
      },
      {
        id: "tape",
        kind: "polymer",
        on: { name: "*" },
        polymer: {
          grain: false,
          tape: {
            from: [0.018, 0.016, 0],
            to: [0.044, 0.016, 0],
            width_mm: 10,
            pitch_mm: 7,
            thickness_mm: 0.35,
            colour: "#5b5440",
            fray_mm: 1.6,
          },
        },
      },
    ],
    view: "35,25",
    closeView: "25,15",
    close: {
      box: [
        [-0.04, 0.0, 0.015],
        [0.045, 0.032, 0.022],
      ],
      pad: 0.002,
    },
    masks: ["shell.stipple", "shell.parting", "shell.polish", "tape.tape"],
  },
  // a wooden grip-like soft body, oiled dark, held in the middle
  grip: {
    shape: "grip",
    assign: [],
    layers: [
      {
        id: "wood",
        kind: "wood",
        wood: {
          species: "oiled_dark",
          grain: { direction: [0, 1, 0], ring_mm: 1.8 },
          knots: { count: 2, size_mm: 5 },
          oil: {
            mask: {
              box: { min: [-1, 0.02, -1], max: [1, 0.085, 1] },
              soft: 0.01,
            },
          },
          chips: { amount: 0.4 },
          dents: { amount: 0.4 },
          seed: 4,
        },
      },
    ],
    view: "-60,15",
    closeView: "60,10",
    close: {
      box: [
        [-0.02, 0.0, -0.025],
        [0.02, 0.05, 0.026],
      ],
      pad: 0.003,
    },
    masks: ["wood.oil", "wood.chips", "wood.knots", "wood.end_grain"],
    maskView: "60,10",
  },
};

// T1b use run (not product code): the NK-9 street SMG's design data in millimetres, shared by the
// target sheet (design.ts) and the build (build.ts). Side plane: u along the gun toward the butt
// (0 at the handguard's front), v up (0 on the bore axis). World: x across (+x the gun's left side,
// the side the side view shows), y = v, z toward the muzzle = -u. Front plane: [x, v].
export type P2 = [number, number];
export type Prism =
  | {
      // an outline in the side plane extruded across x
      id: string;
      plane: "side";
      outline: P2[];
      holes?: P2[][];
      x: [number, number];
      colour: string;
      round?: boolean; // a circle (drawn smooth)
    }
  | {
      // an outline in the front plane [x, v] extruded along u
      id: string;
      plane: "front";
      outline: P2[];
      holes?: P2[][];
      u: [number, number];
      colour: string;
      round?: boolean;
    };

export const C = {
  bone: "#d9d3c3",
  graphite: "#3b3f46",
  polymer: "#202327",
  orange: "#ff5a1c",
  cyan: "#22e0d2",
  steel: "#a9afb5",
  rubber: "#151617",
  dark: "#0d0e10",
  yellow: "#f2c21b",
  glass: "#7fd8e0",
};

export const circle = (cu: number, cv: number, r: number, n = 48): P2[] =>
  Array.from({ length: n }, (_, k) => {
    const a = (k / n) * Math.PI * 2;
    return [cu + r * Math.cos(a), cv + r * Math.sin(a)] as P2;
  });
const rect = (u0: number, v0: number, u1: number, v1: number): P2[] => [
  [u0, v0],
  [u1, v0],
  [u1, v1],
  [u0, v1],
];
const sym = (w: number): [number, number] => [-w / 2, w / 2];

// ---------------------------------------------------------------- main outlines (side plane)
export const O = {
  handguard: [
    [4, 18],
    [112, 18],
    [112, -20],
    [26, -20],
    [16, -31],
    [-2, -31],
    [-9, -24],
    [-9, 4],
  ] as P2[],
  hgWindow: [
    [28, -9],
    [98, -9],
    [98, 9],
    [36, 9],
  ] as P2[],
  receiver: rect(106, -12, 252, 20),
  plate: [
    [118, 17],
    [234, 17],
    [244, 7],
    [244, -11],
    [118, -11],
  ] as P2[],
  plateWindow: [
    [150, -4],
    [222, -4],
    [222, 12],
    [158, 12],
  ] as P2[],
  rail: rect(14, 20, 250, 28),
  lower: [
    [34, -10],
    [252, -10],
    [252, -26],
    [206, -30],
    [104, -30],
    [100, -46],
    [40, -46],
    [34, -38],
  ] as P2[],
  guardOuter: [
    [104, -26],
    [174, -26],
    [168, -40],
    [160, -55],
    [114, -55],
    [104, -46],
  ] as P2[],
  guardInner: [
    [114, -28.5],
    [163, -28.5],
    [154, -48],
    [120, -48],
  ] as P2[],
  trigger: [
    [133, -30],
    [140, -30],
    [143, -38],
    [141, -46],
    [137, -47],
    [137, -38],
  ] as P2[],
  grip: [
    [168, -28],
    [210, -28],
    [214, -38],
    [222, -62],
    [230, -100],
    [232, -118],
    [224, -125],
    [192, -125],
    [185, -117],
    [179, -97],
    [178, -86],
    [172, -78],
    [173, -66],
    [167, -58],
    [167, -46],
    [163, -38],
  ] as P2[],
  gripPanel: [
    [184, -44],
    [208, -44],
    [216, -66],
    [222, -100],
    [222, -110],
    [198, -112],
    [190, -100],
    [186, -84],
    [184, -64],
  ] as P2[],
  feed: rect(46, -56, 92, -44),
  stock: [
    [250, 18],
    [300, 16],
    [430, 12],
    [452, 20],
    [458, -82],
    [438, -85],
    [272, -30],
    [250, -26],
  ] as P2[],
  stockHole: [
    [286, 1],
    [424, -2],
    [437, -13],
    [439, -62],
    [302, -19],
  ] as P2[],
  cheek: [
    [298, 15],
    [418, 11],
    [428, 21],
    [304, 27],
  ] as P2[],
  buttpad: [
    [452, 23],
    [468, 23],
    [472, -86],
    [455, -86],
  ] as P2[],
  hinge: rect(248, -16, 264, 6),
  charging: [
    [124, 5],
    [142, 5],
    [146, 13],
    [124, 13],
  ] as P2[],
  selector: [
    [188, -18],
    [204, -15],
    [206, -11],
    [188, -12],
  ] as P2[],
  sightBase: rect(130, 28, 208, 36),
  // T2b: the emitter housing lowered under the sight line (v 57), so the eye sees through the window
  sightRear: [
    [174, 36],
    [208, 36],
    [208, 43],
    [201, 48],
    [174, 48],
  ] as P2[],
  // T2b: the spine runs from the frame's top corner down to the housing, offset to the left side
  sightSpine: [
    [140, 70],
    [148, 74],
    [190, 48],
    [180, 46],
  ] as P2[],
};
// the holo window in the front plane [x, v]
export const F = {
  frameOuter: [
    [-19, 36],
    [19, 36],
    [19, 70],
    [13, 78],
    [-13, 78],
    [-19, 70],
  ] as P2[],
  frameInner: [
    [-15, 41],
    [15, 41],
    [15, 69],
    [10, 74],
    [-10, 74],
    [-15, 69],
  ] as P2[],
};
export const DRUM = { u: 69, v: -93, r: 47, w: 44 };
export const SUP = { u0: -184, u1: -14, r: 22 };

/** Every part as a prism (the target sheet's geometry; the build restates each as the tools do). */
export function prisms(): Prism[] {
  const s = (
    id: string,
    outline: P2[],
    w: number | [number, number],
    colour: string,
    holes?: P2[][],
  ): Prism => ({
    id,
    plane: "side",
    outline,
    x: typeof w === "number" ? sym(w) : w,
    colour,
    ...(holes ? { holes } : {}),
  });
  const f = (
    id: string,
    outline: P2[],
    u: [number, number],
    colour: string,
    holes?: P2[][],
    round = false,
  ): Prism => ({
    id,
    plane: "front",
    outline,
    u,
    colour,
    round,
    ...(holes ? { holes } : {}),
  });
  const out: Prism[] = [];
  // suppressor: tube, front cap, rear collar, accent ring, grip rings
  out.push(
    f("sup", circle(0, 0, SUP.r), [SUP.u0 + 6, SUP.u1], C.graphite, [], true),
  );
  out.push(
    f(
      "sup_cap",
      circle(0, 0, SUP.r - 3),
      [SUP.u0, SUP.u0 + 6],
      C.graphite,
      [circle(0, 0, 5)],
      true,
    ),
  );
  out.push(f("sup_collar", circle(0, 0, 14), [SUP.u1, -8], C.steel, [], true));
  out.push(
    f("sup_ring", circle(0, 0, SUP.r + 0.8), [-44, -36], C.orange, [], true),
  );
  for (let k = 0; k < 6; k++)
    out.push(
      f(
        `sup_rib${k}`,
        circle(0, 0, SUP.r + 0.8),
        [-168 + k * 8, -164 + k * 8],
        C.dark,
        [],
        true,
      ),
    );
  // barrel (seen in the handguard window)
  out.push(f("barrel", circle(0, 0, 7), [-9, 110], C.steel, [], true));
  // handguard: bone shell with a window
  out.push(s("handguard", O.handguard, 38, C.bone, [O.hgWindow]));
  // receiver, layered plate with a window, rail
  out.push(s("receiver", O.receiver, 30, C.graphite, [O.plateWindow]));
  out.push(s("bolt", rect(146, -1, 226, 11), 26, C.steel));
  out.push(s("plate", O.plate, 34, C.bone, [O.plateWindow]));
  out.push(s("rail", O.rail, 21, C.graphite));
  for (let k = 0; k < 22; k++)
    out.push(
      s(
        `rail_slot${k}`,
        rect(20 + k * 10.5, 25.5, 25 + k * 10.5, 28.3),
        21.6,
        C.dark,
      ),
    );
  // lower, guard, trigger, grip
  out.push(s("lower", O.lower, 34, C.polymer));
  out.push(s("guard", O.guardOuter, 14, C.polymer, [O.guardInner]));
  out.push(s("trigger", O.trigger, 7, C.orange));
  out.push(s("grip", O.grip, 32, C.polymer));
  out.push(s("grip_panel", O.gripPanel, 33.6, C.rubber));
  // drum and feed
  out.push(s("feed", O.feed, 28, C.graphite));
  out.push({
    ...s("drum", circle(DRUM.u, DRUM.v, DRUM.r), DRUM.w, C.graphite),
    round: true,
  });
  out.push({
    ...s(
      "drum_bezel",
      circle(DRUM.u, DRUM.v, DRUM.r - 1),
      [DRUM.w / 2, DRUM.w / 2 + 2],
      C.orange,
      [circle(DRUM.u, DRUM.v, DRUM.r - 8)],
    ),
    round: true,
  });
  out.push({
    ...s(
      "drum_hub",
      circle(DRUM.u, DRUM.v, 15),
      [DRUM.w / 2, DRUM.w / 2 + 6],
      C.steel,
    ),
    round: true,
  });
  out.push(
    s(
      "drum_key",
      rect(DRUM.u - 3, DRUM.v - 13, DRUM.u + 3, DRUM.v + 13),
      [DRUM.w / 2 + 6, DRUM.w / 2 + 10],
      C.orange,
    ),
  );
  out.push(
    s(
      "drum_win",
      [
        [DRUM.u - 30, DRUM.v + 28],
        [DRUM.u - 22, DRUM.v + 34],
        [DRUM.u - 8, DRUM.v + 38],
        [DRUM.u - 8, DRUM.v + 33],
        [DRUM.u - 20, DRUM.v + 29],
        [DRUM.u - 26, DRUM.v + 24],
      ],
      [DRUM.w / 2, DRUM.w / 2 + 1.2],
      C.cyan,
    ),
  );
  // stock, cheek, pad, hinge
  out.push(s("stock", O.stock, 24, C.polymer, [O.stockHole]));
  out.push(s("cheek", O.cheek, 28, C.bone));
  out.push(s("buttpad", O.buttpad, 30, C.rubber));
  out.push(s("hinge", O.hinge, 26, C.graphite));
  out.push({
    ...s("hinge_pin", circle(256, -5, 4), [-14.5, 14.5], C.orange),
    round: true,
  });
  // controls (left side)
  out.push(s("charging", O.charging, [17, 25], C.orange));
  out.push(s("selector", O.selector, [17, 19.5], C.orange));
  out.push({
    ...s("magrel", circle(100, -36, 4.5), [17, 19.5], C.orange),
    round: true,
  });
  // holo sight
  out.push(s("sight_base", O.sightBase, 26, C.graphite));
  out.push(s("sight_rear", O.sightRear, 30, C.bone));
  out.push({
    ...s("sight_led", circle(190, 48, 3), [15, 16], C.cyan),
    round: true,
  });
  out.push(s("sight_spine", O.sightSpine, 8, C.graphite));
  out.push(
    f("sight_frame", F.frameOuter, [140, 148], C.graphite, [F.frameInner]),
  );
  out.push(f("sight_glass", F.frameInner, [143, 144.5], C.glass));
  out.push(
    f(
      "reticle",
      circle(0, 57, 6.5, 32),
      [142.6, 142.9],
      C.cyan,
      [circle(0, 57, 5.4, 32)],
      true,
    ),
  );
  out.push(
    f("reticle_dot", circle(0, 57, 1.1, 12), [142.6, 142.9], C.cyan, [], true),
  );
  // accent stripe and a warning label on the handguard (left side)
  out.push(
    s(
      "hg_stripe",
      [
        [14, -27],
        [26, -16.5],
        [108, -16.5],
        [108, -13],
        [24, -13],
        [12, -24],
      ],
      [19, 19.4],
      C.orange,
    ),
  );
  out.push(s("hg_label", rect(56, 11, 96, 16), [19, 19.3], C.yellow));
  out.push(s("rx_label", rect(126, -9, 146, 3), [17, 17.3], C.yellow));
  return out;
}

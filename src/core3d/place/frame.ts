// The frame vocabulary of the 3D toolset: axes, view and plane names, sides, the frame of a
// face, and one-line descriptions of a placement. Every tool's replies and help use these
// words; the help text in `FRAME_HELP` is the text later help pages copy.

import type { Vec3 } from "../backends/cad.ts";
import { xDirFor } from "../kernel/exact/section.ts";

export type { Vec3 };

/** The axis convention as one sentence. */
export const AXIS_RULE =
  "Right-handed, Y up, metres. An asset faces +Z; its left side is +X, its right side -X. Long assets point muzzle or nose to +Z.";

/** World direction words: each names one axis direction. */
export const DIRECTION_WORDS = {
  left: [1, 0, 0],
  right: [-1, 0, 0],
  up: [0, 1, 0],
  down: [0, -1, 0],
  front: [0, 0, 1],
  back: [0, 0, -1],
} as const satisfies Record<string, Vec3>;
export type DirectionWord = keyof typeof DIRECTION_WORDS;

/** Views are named by where the camera stands: azimuth from +Z towards +X, elevation up, degrees. */
export const VIEW_ANGLES: Record<string, [number, number]> = {
  front: [0, 0],
  back: [180, 0],
  left: [90, 0],
  right: [-90, 0],
  top: [0, 90],
  bottom: [0, -90],
  front_left: [45, 30],
  front_right: [-45, 30],
  back_left: [135, 30],
  back_right: [-135, 30],
  front_left_low: [45, -30],
  front_right_low: [-45, -30],
  back_left_low: [135, -30],
  back_right_low: [-135, -30],
};

/** The six named planes: the plane, and the direction it is seen from (its normal). */
export const PLANE_NAMES = {
  front: "XY plane seen from +Z",
  back: "XY plane seen from -Z",
  left: "ZY plane seen from +X",
  right: "ZY plane seen from -X",
  top: "XZ plane seen from +Y",
  bottom: "XZ plane seen from -Y",
} as const;

/** The symmetry plane every asset has unless told otherwise. */
export const SYMMETRY_RULE =
  "Every asset is mirrored across the plane X = 0 unless it says symmetry none. A part placed off that plane gets a mirrored twin; a name ending in .left is on +X, .right on -X. A part on the plane stays single.";

/** How a face's own frame is chosen. */
export const FACE_FRAME_RULE =
  "A face's frame: normal points out of the solid; across = up x normal (world +X when the face is level); up = normal x across. Seen from outside, across runs to the right and up runs up. Its origin is the centre of the face's extent in that frame.";

/** The text help pages copy, in this order. */
export const FRAME_HELP = [
  `Axes: ${AXIS_RULE}`,
  "Directions: left +X, right -X, up +Y, down -Y, front +Z, back -Z.",
  `Views (where the camera stands, azimuth:elevation degrees): front 0:0, back 180:0, left 90:0, right -90:0, top 0:90, bottom 0:-90; front_left 45:30, front_right -45:30, back_left 135:30, back_right -135:30; add _low for elevation -30; any angle as "az:el".`,
  "Planes: front and back are XY, left and right are ZY, top and bottom are XZ, each seen from the side it is named after.",
  `Symmetry: ${SYMMETRY_RULE}`,
  `Face frame: ${FACE_FRAME_RULE}`,
  "Part frame: a placed part's width runs along its face's across, height along up, depth along the normal; its base touches the face side, its top faces out.",
  "Rotation: degrees about X, then Y, then Z of the part's own axes (glTF and three.js order XYZ); scale, then rotate, then move.",
].join("\n");

// ---------- small vector helpers ----------

export const add = (a: Vec3, b: Vec3): Vec3 => [
  a[0] + b[0],
  a[1] + b[1],
  a[2] + b[2],
];
export const sub = (a: Vec3, b: Vec3): Vec3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
export const scale = (a: Vec3, k: number): Vec3 => [
  a[0] * k,
  a[1] * k,
  a[2] * k,
];
export const dot = (a: Vec3, b: Vec3): number =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: Vec3): Vec3 => scale(a, 1 / (length(a) || 1));

/** A frame: origin, across, up, normal (orthonormal, right-handed: across x up = normal). */
export interface FaceFrame {
  origin: Vec3;
  across: Vec3;
  up: Vec3;
  normal: Vec3;
}

/** The frame of a face with this normal, by `FACE_FRAME_RULE` (same rule as the exact kernel's sections). */
export function faceFrame(normal: Vec3, origin: Vec3 = [0, 0, 0]): FaceFrame {
  const n = unit(normal);
  const across = xDirFor(n);
  const up = unit(cross(n, across));
  return { origin, across, up, normal: n };
}

/** The word for the axis direction a vector is closest to, for example "up" or "left". */
export function directionWord(v: Vec3): DirectionWord {
  let best: DirectionWord = "up";
  let bestDot = -Infinity;
  for (const [w, d] of Object.entries(DIRECTION_WORDS) as [
    DirectionWord,
    Vec3,
  ][]) {
    const k = dot(v, d);
    if (k > bestDot) {
      bestDot = k;
      best = w;
    }
  }
  return best;
}

/** "+Y (up)" or, when not on an axis, "(0.000, 0.707, 0.707), mostly up". */
export function describeDirection(v: Vec3): string {
  const u = unit(v);
  const w = directionWord(u);
  const d = DIRECTION_WORDS[w];
  const axis = ["X", "Y", "Z"][d.findIndex((x) => x !== 0)];
  const sign = d.some((x) => x < 0) ? "-" : "+";
  if (dot(u, d) > 0.9999) return `${sign}${axis} (${w})`;
  return `(${u.map((x) => x.toFixed(3)).join(", ")}), mostly ${w}`;
}

export const fmtM = (x: number): string =>
  (Math.abs(x) < 5e-7 ? 0 : x).toFixed(3);
export const fmtP = (p: Vec3): string => `(${p.map(fmtM).join(", ")})`;

/** Rotation matrix columns (local X, Y, Z in world) to degrees about X, Y, Z (order XYZ, R = Rx Ry Rz). */
export function eulerXYZ(x: Vec3, y: Vec3, z: Vec3): Vec3 {
  // matrix m[row][col] with columns x, y, z
  const m13 = z[0];
  const ry = Math.asin(Math.max(-1, Math.min(1, m13)));
  let rx: number;
  let rz: number;
  if (Math.abs(m13) < 0.9999999) {
    rx = Math.atan2(-z[1], z[2]);
    rz = Math.atan2(-y[0], x[0]);
  } else {
    rx = Math.atan2(y[2], y[1]);
    rz = 0;
  }
  const deg = (r: number) => {
    const d = (r * 180) / Math.PI;
    const k = Math.round(d * 1e6) / 1e6;
    return Object.is(k, -0) ? 0 : k;
  };
  return [deg(rx), deg(ry), deg(rz)];
}

/** Columns (local X, Y, Z in world) of the rotation given by degrees XYZ (R = Rx Ry Rz). */
export function basisXYZ(deg: Vec3): [Vec3, Vec3, Vec3] {
  const [a, b, c] = deg.map((d) => (d * Math.PI) / 180) as Vec3;
  const ca = Math.cos(a),
    sa = Math.sin(a),
    cb = Math.cos(b),
    sb = Math.sin(b),
    cc = Math.cos(c),
    sc = Math.sin(c);
  // R = Rx(a) Ry(b) Rz(c)
  const r = [
    [cb * cc, -cb * sc, sb],
    [ca * sc + sa * sb * cc, ca * cc - sa * sb * sc, -sa * cb],
    [sa * sc - ca * sb * cc, sa * cc + ca * sb * sc, ca * cb],
  ];
  const col = (k: number): Vec3 => [r[0]![k]!, r[1]![k]!, r[2]![k]!];
  return [col(0), col(1), col(2)];
}

/** What a placement line needs. */
export interface PlacementFacts {
  name: string;
  centre: Vec3;
  size: Vec3;
  /** Direction the part's top faces (its local +Z). */
  facing: Vec3;
  rotation: Vec3;
}

/** One short line in the frame vocabulary: "grip.left: centre (0.020, 0.010, 0.100) m, 0.040 w x 0.020 h x 0.010 d m, faces +Y (up)". */
export function placementLine(p: PlacementFacts): string {
  const rot = p.rotation.some((r) => Math.abs(r) > 1e-6)
    ? `, turned ${p.rotation.map((r) => r.toFixed(1)).join("/")} deg`
    : "";
  return `${p.name}: centre ${fmtP(p.centre)} m, ${fmtM(p.size[0])} w x ${fmtM(p.size[1])} h x ${fmtM(p.size[2])} d m, faces ${describeDirection(p.facing)}${rot}`;
}

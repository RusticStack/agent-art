// The first-person frame drawn first: a target layout per preset, stated as numbers in the frame
// (x right, y up, -1..1 at the edges, the toFrame convention) and drawable as flat shapes (the
// weapon as strips, each forearm as a tapered quad from its hand to the edge it leaves through,
// each hand as a blob with a thumb). The frame check measures a render against it (anchors in
// pixels at 1280 x 720, cover shares, the support forearm's width where it leaves, the cut's margin
// outside the frame) and the solve moves the weapon, the camera and the elbow targets to it.

import type { Rigid, V3 } from "./math.ts";
import { DEG, add, dot, lerp, norm, qRot, rApply, scl, sub } from "./math.ts";
import { INFLUENCES } from "./weights.ts";
import { handShape } from "./thumb.ts";
import { crossings } from "./measure.ts";
import type { GraspNumbers } from "./grasp.ts";
import { graspMisses, graspReport, gunPart } from "./grasp.ts";
import type {
  FpCam,
  FpComposition,
  FpPlace,
  FpPose,
  FpRig,
  Side,
} from "./fparms.ts";
import {
  fpCompose,
  fpForward,
  fpSkin,
  gripGoals,
  placeGun,
  toFrame,
  triggerMm,
} from "./fparms.ts";

/** A point in the frame: x right, y up, -1..1 at the edges (may lie outside). */
export type F2 = [number, number];

/** A strip: from one frame point to another, widths in pixels at 1280 x 720 at each end. */
export interface FpStrip {
  from: F2;
  to: F2;
  w: [number, number];
}

export interface FpTargetHand {
  /** The hand's centre in the frame and its radius in pixels (720p). */
  at: F2;
  r: number;
  /** The way the thumb points (frame directions; drawn as a small blob). */
  thumb: F2;
}

export interface FpTarget {
  name: string;
  /** The weapon: the first strip runs from the rear of the receiver to the muzzle; more strips add parts (magazine, grip). */
  weapon: FpStrip[];
  /** Where the rear sight sits (aim down sights). */
  sight?: F2;
  hands: Partial<Record<"firing" | "support", FpTargetHand>>;
  /** Each forearm leaves the frame at `exit`; widths in pixels at the hand and at the exit. */
  forearms: Partial<
    Record<"firing" | "support", { exit: F2; w: [number, number] }>
  >;
  /** Cover share ranges (0..1). */
  shares: { weapon: [number, number]; arms: [number, number] };
  /** The weapon's turn ranges, degrees: yaw (muzzle in), pitch (muzzle up), roll (top in). */
  turn: {
    yaw: [number, number];
    pitch: [number, number];
    roll: [number, number];
  };
  /** Least support forearm width where it leaves the frame, pixels at 720p. */
  supportWidth?: number;
  /** Least distance of every cut-ring point outside the frame, pixels at 720p (default 60). */
  cutPx?: number;
  /** The rear sight's distance in front of the eye, metres (aim down sights: the stock under the face). */
  eyeRelief?: [number, number];
  /** The weapon camera's near plane range, metres, when the solve may move it (aim down sights: the
   * stock beside the cheek is clipped, as the eye does not see it). */
  near?: [number, number];
}

const FW = 1280,
  FH = 720;
/** Frame point to pixels at 1280 x 720. */
export const toPx = (f: F2): [number, number] => [
  ((f[0] + 1) / 2) * FW,
  ((1 - f[1]) / 2) * FH,
];

/**
 * The target layouts. The frame's lower right quarter holds the weapon (rear out of the bottom
 * edge, muzzle toward the centre); the support forearm enters from the bottom left of the weapon;
 * the firing hand sits behind the grip at the bottom. Every number can be stated instead.
 */
export const FP_TARGETS: Record<string, FpTarget> = {
  ready: {
    name: "ready",
    weapon: [
      { from: [0.66, -1.3], to: [0.07, 0.0], w: [700, 185] },
      { from: [0.36, -0.55], to: [0.24, -1.05], w: [140, 150] }, // magazine
    ],
    hands: {
      support: { at: [0.14, -0.6], r: 100, thumb: [0.6, 0.8] },
      firing: { at: [0.58, -0.86], r: 105, thumb: [-0.5, 0.85] },
    },
    forearms: {
      support: { exit: [-0.16, -1], w: [200, 300] },
      firing: { exit: [0.74, -1], w: [190, 280] },
    },
    shares: { weapon: [0.12, 0.2], arms: [0.08, 0.15] },
    turn: { yaw: [2, 9], pitch: [0, 7], roll: [0, 12] },
    supportWidth: 220,
    cutPx: 60,
  },
  ads: {
    name: "ads",
    weapon: [
      { from: [0.03, -1.6], to: [0, -0.02], w: [1350, 170] },
      { from: [0.03, -0.5], to: [0.05, -1.0], w: [150, 160] },
    ],
    sight: [0, -0.07],
    eyeRelief: [0.06, 0.12],
    near: [0.02, 0.14],
    hands: {
      support: { at: [-0.14, -0.7], r: 105, thumb: [0.7, 0.7] },
      firing: { at: [0.2, -0.95], r: 105, thumb: [-0.6, 0.8] },
    },
    forearms: {
      support: { exit: [-0.4, -1], w: [150, 250] },
      firing: { exit: [0.38, -1], w: [150, 230] },
    },
    shares: { weapon: [0.14, 0.28], arms: [0.05, 0.13] },
    turn: { yaw: [-1, 1], pitch: [-1, 2], roll: [-1, 1] },
    supportWidth: 200,
    cutPx: 60,
  },
  lowered: {
    name: "lowered",
    weapon: [
      { from: [0.82, -1.4], to: [-0.32, -0.45], w: [600, 165] },
      { from: [0.36, -0.8], to: [0.28, -1.15], w: [110, 120] },
    ],
    hands: {
      support: { at: [-0.05, -0.72], r: 112, thumb: [0.5, 0.85] },
      firing: { at: [0.5, -0.86], r: 115, thumb: [-0.6, 0.8] },
    },
    forearms: {
      support: { exit: [-0.34, -1], w: [230, 320] },
      firing: { exit: [0.74, -1], w: [220, 310] },
    },
    shares: { weapon: [0.1, 0.18], arms: [0.08, 0.15] },
    turn: { yaw: [15, 35], pitch: [-22, -4], roll: [8, 30] },
    supportWidth: 200,
    cutPx: 60,
  },
  sprint: {
    name: "sprint",
    weapon: [{ from: [0.85, -1.25], to: [-0.58, -0.28], w: [400, 120] }],
    hands: {
      support: { at: [-0.18, -0.55], r: 95, thumb: [0.5, 0.85] },
      firing: { at: [0.45, -0.8], r: 105, thumb: [-0.6, 0.8] },
    },
    forearms: {
      support: { exit: [-0.45, -1], w: [200, 290] },
      firing: { exit: [0.77, -1], w: [200, 290] },
    },
    shares: { weapon: [0.1, 0.2], arms: [0.08, 0.16] },
    turn: { yaw: [35, 65], pitch: [5, 30], roll: [15, 40] },
    cutPx: 60,
  },
  pistol_two: {
    name: "pistol_two",
    weapon: [
      { from: [0.08, -0.46], to: [0.05, -0.1], w: [360, 300] }, // slide, seen from behind and above
      { from: [0.09, -0.46], to: [0.11, -0.86], w: [250, 230] }, // grip under the hands
    ],
    hands: {
      firing: { at: [0.18, -0.7], r: 125, thumb: [-0.5, 0.85] },
      support: { at: [-0.04, -0.74], r: 125, thumb: [0.6, 0.8] },
    },
    forearms: {
      support: { exit: [-0.36, -1], w: [220, 300] },
      firing: { exit: [0.48, -1], w: [220, 300] },
    },
    shares: { weapon: [0.04, 0.08], arms: [0.1, 0.16] },
    turn: { yaw: [0, 6], pitch: [-2, 4], roll: [0, 6] },
    supportWidth: 200,
    cutPx: 60,
  },
};

// ------------------------------------------------------------------ drawing the target

type Poly = [number, number][];

const stripPoly = (s: FpStrip): Poly => {
  const a = toPx(s.from),
    b = toPx(s.to);
  const d = norm([b[0] - a[0], b[1] - a[1], 0]);
  const n: [number, number] = [-d[1], d[0]];
  return [
    [a[0] + (n[0] * s.w[0]) / 2, a[1] + (n[1] * s.w[0]) / 2],
    [b[0] + (n[0] * s.w[1]) / 2, b[1] + (n[1] * s.w[1]) / 2],
    [b[0] - (n[0] * s.w[1]) / 2, b[1] - (n[1] * s.w[1]) / 2],
    [a[0] - (n[0] * s.w[0]) / 2, a[1] - (n[1] * s.w[0]) / 2],
  ];
};

const ellipse = (
  c: [number, number],
  rx: number,
  ry: number,
  ang = 0,
): Poly => {
  const out: Poly = [];
  for (let k = 0; k < 24; k++) {
    const t = (k / 24) * 2 * Math.PI;
    const x = Math.cos(t) * rx,
      y = Math.sin(t) * ry;
    out.push([
      c[0] + x * Math.cos(ang) - y * Math.sin(ang),
      c[1] + x * Math.sin(ang) + y * Math.cos(ang),
    ]);
  }
  return out;
};

/** The target's shapes in draw order (pixels at 1280 x 720), each with its class. */
export function targetShapes(
  t: FpTarget,
): { cls: "weapon" | "arm" | "hand"; role?: string; poly: Poly }[] {
  const out: { cls: "weapon" | "arm" | "hand"; role?: string; poly: Poly }[] =
    [];
  for (const role of ["support", "firing"] as const) {
    const h = t.hands[role],
      f = t.forearms[role];
    if (h && f)
      out.push({
        cls: "arm",
        role,
        poly: stripPoly({
          from: h.at,
          to: [f.exit[0], f.exit[1] - 0.25],
          w: [f.w[0], f.w[1] * 1.15],
        }),
      });
  }
  for (const s of t.weapon) out.push({ cls: "weapon", poly: stripPoly(s) });
  for (const role of ["support", "firing"] as const) {
    const h = t.hands[role];
    if (!h) continue;
    const c = toPx(h.at);
    out.push({ cls: "hand", role, poly: ellipse(c, h.r, h.r * 0.8) });
    const d = norm([h.thumb[0], -h.thumb[1], 0]);
    out.push({
      cls: "hand",
      role,
      poly: ellipse(
        [c[0] + d[0] * h.r * 0.95, c[1] + d[1] * h.r * 0.95],
        h.r * 0.45,
        h.r * 0.2,
        Math.atan2(d[1], d[0]),
      ),
    });
  }
  return out;
}

const inPoly = (p: Poly, x: number, y: number): boolean => {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++)
    if (
      p[i][1] > y !== p[j][1] > y &&
      x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]
    )
      c = !c;
  return c;
};

/** The drawn target's own cover shares (a 320 x 180 raster of its shapes in draw order). */
export function targetShares(t: FpTarget): { weapon: number; arms: number } {
  const W = 320,
    H = 180;
  const sh = targetShapes(t);
  let wpn = 0,
    arm = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const px = ((x + 0.5) / W) * FW,
        py = ((y + 0.5) / H) * FH;
      let c = "";
      for (const s of sh) if (inPoly(s.poly, px, py)) c = s.cls;
      if (c === "weapon") wpn++;
      else if (c) arm++;
    }
  return { weapon: wpn / (W * H), arms: arm / (W * H) };
}

/**
 * The target as an SVG picture (1280 x 720 unless sized): flat shapes, or outlines only (to lay
 * over a render), with the anchor points marked.
 */
export function fpTargetSvg(
  t: FpTarget,
  opts: { outline?: boolean; w?: number; h?: number; label?: boolean } = {},
): string {
  const w = opts.w ?? FW,
    h = opts.h ?? FH;
  const k = w / FW;
  const col = { weapon: "#2e3238", arm: "#6d7a5a", hand: "#b98d63" } as const;
  const pts = (p: Poly) =>
    p.map((q) => `${(q[0] * k).toFixed(1)},${(q[1] * k).toFixed(1)}`).join(" ");
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">`;
  if (!opts.outline) s += `<rect width="${w}" height="${h}" fill="#c9ccc4"/>`;
  for (const sh of targetShapes(t))
    s += opts.outline
      ? `<polygon points="${pts(sh.poly)}" fill="none" stroke="${sh.cls === "weapon" ? "#ff2bd6" : "#00e5ff"}" stroke-width="${Math.max(1.5, 3 * k)}"/>`
      : `<polygon points="${pts(sh.poly)}" fill="${col[sh.cls]}" stroke="#111" stroke-width="${Math.max(1, 1.5 * k)}"/>`;
  const mark = (f: F2, c: string) => {
    const p = toPx(f);
    s += `<circle cx="${(p[0] * k).toFixed(1)}" cy="${(p[1] * k).toFixed(1)}" r="${Math.max(3, 7 * k)}" fill="${c}" stroke="#000"/>`;
  };
  const a = targetAnchors(t);
  for (const [n, f] of Object.entries(a))
    mark(
      f,
      n === "muzzle" || n === "rear" || n === "sight"
        ? "#ff2bd6"
        : n.startsWith("exit")
          ? "#ffd400"
          : "#00e5ff",
    );
  s += `<line x1="${w / 2 - 8}" y1="${h / 2}" x2="${w / 2 + 8}" y2="${h / 2}" stroke="#fff"/><line x1="${w / 2}" y1="${h / 2 - 8}" x2="${w / 2}" y2="${h / 2 + 8}" stroke="#fff"/>`;
  return s + "</svg>";
}

/** The anchor points a target states (frame coordinates). */
export function targetAnchors(t: FpTarget): Record<string, F2> {
  const out: Record<string, F2> = {
    muzzle: t.weapon[0].to,
    rear: t.weapon[0].from,
  };
  if (t.sight) out.sight = t.sight;
  for (const r of ["support", "firing"] as const) {
    if (t.hands[r]) out[r] = t.hands[r]!.at;
    if (t.forearms[r]) out[`exit_${r}`] = t.forearms[r]!.exit;
  }
  return out;
}

// ------------------------------------------------------------------ measuring a frame

export interface FpMeasure {
  /** Anchor points measured in the frame (frame coordinates). */
  anchors: Record<string, F2>;
  /** Cover shares (0..1); `upper` is the part of `arms` that is upper arm or cut cap. */
  shares: { weapon: number; arms: number; upper: number };
  /** Support forearm width where it leaves the frame, pixels at 720p (0 when it does not leave by an edge). */
  supportWidth: number;
  /** Least cut-ring distance outside the frame, pixels at 720p (negative: inside). */
  cutPx: number;
  /** Arm skin crossings between triangles that cross nothing at rest (the pose's own). */
  crossings: number;
  /** All arm skin crossings in the pose (worn pieces may cross at rest by construction). */
  crossingsAll: number;
  /** Weapon yaw (muzzle in), pitch (muzzle up), roll (top in), degrees. */
  turn: { yaw: number; pitch: number; roll: number };
  trigger?: number;
  /** The support hand on a stated hand guard: the grip's section 4 numbers (grasp.ts). */
  grasp?: GraspNumbers;
  /** The firing hand on a stated pistol grip (or pistol frame): its section 4 numbers. */
  fire?: GraspNumbers;
}

/** The vertex lists of each hand (hand and finger bones own most of the vertex). */
function handVerts(rig: FpRig): Record<Side, number[]> {
  const out: Record<Side, number[]> = { L: [], R: [] };
  const own = {} as Record<Side, Set<number>>;
  for (const S of ["L", "R"] as Side[]) {
    const hs = handShape(rig.sides[S], S);
    own[S] = new Set([hs.hand, ...hs.thumb, ...hs.fingers.flat()]);
  }
  for (let v = 0; v < rig.armsV; v++) {
    let b = -1,
      s = 0;
    for (let q = 0; q < INFLUENCES; q++)
      if (rig.w.shares[v * INFLUENCES + q] > s) {
        s = rig.w.shares[v * INFLUENCES + q];
        b = rig.w.joints[v * INFLUENCES + q];
      }
    for (const S of ["L", "R"] as Side[]) if (own[S].has(b)) out[S].push(v);
  }
  return out;
}
const handCache = new WeakMap<FpRig, Record<Side, number[]>>();
const restCache = new WeakMap<FpRig, Set<number>>();
const upperCache = new WeakMap<FpRig, Uint8Array>();

/**
 * Arm skin crossings in a pose: all, and those between triangles that cross nothing at rest. Worn
 * pieces cross themselves at rest by construction (detail strips laid over the shell, glove
 * fingers touching); those triangles are left out of the count a pose is judged by.
 */
export function poseCrossings(
  rig: FpRig,
  P: Float64Array,
): { all: number; added: number } {
  const T = Uint32Array.from(rig.mesh.triangles).subarray(0, rig.armsT * 3);
  let rest = restCache.get(rig);
  if (!rest) {
    rest = new Set<number>();
    for (const [a, b] of crossings(
      Float64Array.from(rig.mesh.positions).subarray(0, rig.armsV * 3),
      T,
    ).pairs) {
      rest.add(a);
      rest.add(b);
    }
    restCache.set(rig, rest);
  }
  const c = crossings(P.subarray(0, rig.armsV * 3), T);
  let added = 0;
  for (const [a, b] of c.pairs) if (!rest.has(a) && !rest.has(b)) added++;
  return { all: c.count, added };
}

/** The weapon's turn in view: yaw (muzzle in for the firing side), pitch, roll (top in). */
export function gunTurn(
  rig: FpRig,
  place: Rigid,
  hand: Side = "R",
): { yaw: number; pitch: number; roll: number } {
  const fr = rig.gun.frames;
  const bore0 = norm(
    fr.sight
      ? sub(fr.sight.front, fr.sight.rear)
      : (fr.fore?.axis ?? [0, 0, 1]),
  );
  const b = qRot(place.q, bore0);
  const s = hand === "R" ? 1 : -1;
  const yaw = Math.atan2(s * b[0], b[2]) / DEG;
  const pitch = Math.asin(Math.max(-1, Math.min(1, b[1]))) / DEG;
  const up = qRot(place.q, [0, 1, 0]);
  // roll: the weapon's up against the view's up seen along the bore; top in (toward +X for R) positive
  const ref = norm(sub([0, 1, 0], scl(b, b[1])));
  const side = norm([b[2], 0, -b[0]]);
  const roll = Math.atan2(s * dot(up, side), dot(up, ref)) / DEG;
  return { yaw, pitch, roll };
}

/** The forearm's exit: the first point of wrist -> elbow -> shoulder outside the frame. */
function exitOf(cam: FpCam, pts: V3[]): F2 | null {
  let last: F2 | null = null;
  for (let k = 0; k + 1 < pts.length; k++)
    for (let s = 0; s <= 1.0001; s += 0.02) {
      const p = lerp(pts[k], pts[k + 1], s);
      const f = p[2] < cam.near ? null : toFrame(cam, p);
      if (!f || Math.abs(f[0]) > 1 || Math.abs(f[1]) > 1) {
        // the wrist itself is out of frame: its own place is where the arm leaves
        if (!last) return f;
        if (!f) return [last[0], -1];
        // the crossing on the edge, along the last step
        const t = Math.min(
          f[0] > 1
            ? (1 - last[0]) / (f[0] - last[0])
            : f[0] < -1
              ? (-1 - last[0]) / (f[0] - last[0])
              : 1,
          f[1] > 1
            ? (1 - last[1]) / (f[1] - last[1])
            : f[1] < -1
              ? (-1 - last[1]) / (f[1] - last[1])
              : 1,
        );
        return [last[0] + (f[0] - last[0]) * t, last[1] + (f[1] - last[1]) * t];
      }
      last = f;
    }
  return null;
}

/** Measures a posed frame against what a target states (anchors, shares, widths, cut, crossings). */
export function fpMeasure(
  rig: FpRig,
  pose: FpPose,
  opts: { hand?: Side; raster?: [number, number]; crossings?: boolean } = {},
): FpMeasure {
  const F = opts.hand ?? "R",
    Sd: Side = F === "R" ? "L" : "R";
  const cam = rig.camera;
  const P = fpSkin(rig, pose);
  const posed = fpForward(rig, pose);
  const place = posed.world[rig.roots.weapon];
  const fr = rig.gun.frames;
  const at = (p: V3) => toFrame(cam, rApply(place, p)) ?? ([0, -3] as F2);
  const anchors: Record<string, F2> = {};
  const mz = fr.muzzle ?? fr.sight?.front;
  if (mz) anchors.muzzle = at(mz);
  const rear = fr.rear ?? fr.butt ?? fr.sight?.rear;
  if (rear) anchors.rear = at(rear);
  if (fr.sight) anchors.sight = at(fr.sight.rear);
  let hv = handCache.get(rig);
  if (!hv) {
    hv = handVerts(rig);
    handCache.set(rig, hv);
  }
  const roleOf = (S: Side) => (S === F ? "firing" : "support");
  for (const S of [F, Sd]) {
    let x = 0,
      y = 0,
      n = 0;
    for (const v of hv[S]) {
      const f = toFrame(cam, [P[3 * v], P[3 * v + 1], P[3 * v + 2]]);
      if (!f) continue;
      x += f[0];
      y += f[1];
      n++;
    }
    if (n) anchors[roleOf(S)] = [x / n, y / n];
    const bi = (nm: string) => rig.sk.byName.get(`${nm}.${S}`)!;
    const e = exitOf(cam, [
      posed.world[bi("hand")].t,
      posed.world[bi("forearm")].t,
      posed.world[bi("upper_arm")].t,
    ]);
    if (e) anchors[`exit_${roleOf(S)}`] = e;
  }
  // raster: classes 1 arm L, 2 arm R, 3 weapon
  const [W, H] = opts.raster ?? [320, 180];
  const zb = new Float64Array(W * H);
  const cls = new Uint8Array(W * H);
  const upw = new Uint8Array(W * H);
  let upper = upperCache.get(rig);
  if (!upper) {
    // upper arm triangles: a cut cap, or a corner owned most by an upper arm root
    upper = new Uint8Array(rig.armsT);
    const roots = new Set([rig.roots.arm.L, rig.roots.arm.R]);
    const Tm = rig.mesh.triangles;
    for (let t = 0; t < rig.armsT; t++) {
      const v = Tm[3 * t];
      let b = -1,
        s = 0;
      for (let q = 0; q < INFLUENCES; q++)
        if (rig.w.shares[v * INFLUENCES + q] > s) {
          s = rig.w.shares[v * INFLUENCES + q];
          b = rig.w.joints[v * INFLUENCES + q];
        }
      if (rig.triFrom[t] < 0 || roots.has(b)) upper[t] = 1;
    }
    upperCache.set(rig, upper);
  }
  const ty = Math.tan((cam.weaponFov * DEG) / 2);
  const tx = ty * cam.aspect;
  const T = rig.mesh.triangles;
  const proj = (v: number): V3 | null => {
    const z = P[3 * v + 2];
    if (z < cam.near) return null;
    return [
      ((-P[3 * v] / z / tx + 1) / 2) * W,
      ((1 - P[3 * v + 1] / z / ty) / 2) * H,
      1 / z,
    ];
  };
  for (let t = 0; t < T.length / 3; t++) {
    const a = proj(T[3 * t]),
      b = proj(T[3 * t + 1]),
      c = proj(T[3 * t + 2]);
    if (!a || !b || !c) continue;
    const k = t >= rig.armsT ? 3 : rig.sideOf[T[3 * t]] ? 2 : 1;
    const isUp = t < rig.armsT && upper[t] === 1;
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-9) continue;
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
    const x1 = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
    const y1 = Math.min(H - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5,
          py = y + 0.5;
        const w0 =
          ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
        const w1 =
          ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const z = w0 * a[2] + w1 * b[2] + w2 * c[2];
        const i = y * W + x;
        if (z <= zb[i]) continue;
        zb[i] = z;
        cls[i] = k;
        upw[i] = isUp ? 1 : 0;
      }
  }
  let wpn = 0,
    arm = 0,
    up = 0;
  for (let i = 0; i < cls.length; i++)
    if (cls[i] === 3) wpn++;
    else if (cls[i]) {
      arm++;
      up += upw[i];
    }
  // support forearm width at its exit: the run of its pixels along that edge through the exit point
  let supportWidth = 0;
  const ex = anchors[`exit_support`];
  if (ex) {
    const sc = Sd === "L" ? 1 : 2;
    const onBottom = Math.abs(ex[1] + 1) < 1e-6;
    const onSide = Math.abs(Math.abs(ex[0]) - 1) < 1e-6;
    const runAt = (get: (i: number) => number, n: number, c0: number) => {
      // the longest run of the class near c0
      let best = 0;
      let i = 0;
      while (i < n) {
        if (get(i) !== sc) {
          i++;
          continue;
        }
        let j = i;
        while (j < n && get(j) === sc) j++;
        if (c0 >= i - 0.08 * n && c0 <= j + 0.08 * n)
          best = Math.max(best, j - i);
        i = j;
      }
      return best;
    };
    if (onBottom)
      supportWidth =
        (runAt((x) => cls[(H - 1) * W + x], W, ((ex[0] + 1) / 2) * W) * FW) / W;
    else if (onSide) {
      const x = ex[0] > 0 ? W - 1 : 0;
      supportWidth =
        (runAt((y) => cls[y * W + x], H, ((1 - ex[1]) / 2) * H) * FH) / H;
    }
  }
  // the cut ring: least distance outside the frame, pixels at 720p
  let cutPx = Infinity;
  const fy = FH / 2 / ty;
  for (const v of rig.ring) {
    const z = P[3 * v + 2];
    if (z < cam.near) continue;
    const x = FW / 2 - (P[3 * v] / z) * fy,
      y = FH / 2 - (P[3 * v + 1] / z) * fy;
    cutPx = Math.min(cutPx, Math.max(-x, x - FW, -y, y - FH));
  }
  const tr = triggerMm(rig, pose, F);
  // a long gun that states its hand guard: the support hand's grip numbers
  const guard = fr.fore ? gunPart(rig, "handguard") : null;
  const grip = gunPart(rig, "pistol_grip") ?? gunPart(rig, "pistol_frame");
  const cr =
    opts.crossings === false ? { all: 0, added: 0 } : poseCrossings(rig, P);
  return {
    anchors,
    shares: {
      weapon: wpn / (W * H),
      arms: arm / (W * H),
      upper: up / (W * H),
    },
    supportWidth,
    cutPx: cutPx === Infinity ? 9999 : cutPx,
    crossings: cr.added,
    crossingsAll: cr.all,
    turn: gunTurn(rig, place, F),
    ...(tr !== undefined ? { trigger: tr } : {}),
    ...(guard ? { grasp: graspReport(rig, pose, guard, Sd) } : {}),
    ...(grip ? { fire: graspReport(rig, pose, grip, F) } : {}),
  };
}

/** Pixel distance (720p) between two frame points. */
export const pxDist = (a: F2, b: F2): number => {
  const p = toPx(a),
    q = toPx(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1]);
};

/** Residual per anchor (pixels at 720p) and every limit a target states, met or not. */
export function targetResiduals(
  t: FpTarget,
  m: FpMeasure,
): {
  anchors: Record<string, number>;
  misses: string[];
} {
  const want = targetAnchors(t);
  const anchors: Record<string, number> = {};
  for (const [k, f] of Object.entries(want))
    anchors[k] = m.anchors[k] ? pxDist(f, m.anchors[k]) : Infinity;
  const misses: string[] = [];
  const range = (name: string, v: number, r: [number, number], pct = true) => {
    if (v < r[0] || v > r[1])
      misses.push(
        pct
          ? `${name} ${(v * 100).toFixed(1)} % outside ${r[0] * 100} to ${r[1] * 100} %`
          : `${name} ${v.toFixed(1)} outside ${r[0]} to ${r[1]}`,
      );
  };
  range("weapon share", m.shares.weapon, t.shares.weapon);
  range("arms share", m.shares.arms, t.shares.arms);
  range("yaw", m.turn.yaw, t.turn.yaw, false);
  range("pitch", m.turn.pitch, t.turn.pitch, false);
  range("roll", m.turn.roll, t.turn.roll, false);
  if (t.supportWidth && m.supportWidth < t.supportWidth)
    misses.push(
      `support forearm ${m.supportWidth.toFixed(0)} px wide at its exit (least ${t.supportWidth})`,
    );
  if (m.cutPx < (t.cutPx ?? 60))
    misses.push(
      `cut ${m.cutPx.toFixed(0)} px outside the frame (least ${t.cutPx ?? 60})`,
    );
  if (m.crossings > 2)
    misses.push(`${m.crossings} crossings added by the pose (most 2)`);
  if (m.grasp) misses.push(...graspMisses(m.grasp).map((x) => `support ${x}`));
  if (m.fire) misses.push(...graspMisses(m.fire).map((x) => `firing ${x}`));
  return { anchors, misses };
}

// ------------------------------------------------------------------ the solve to a target

export interface FpSolved {
  composition: FpComposition;
  camera: { weaponFov: number };
  measure: FpMeasure;
  residual: Record<string, number>;
  misses: string[];
  /** Evaluations and time of each stage. */
  stages: { name: string; evals: number; ms: number; cost: number }[];
  reply: string;
}

/** A deterministic pattern search: steps on each parameter, halved when no step helps. */
function patternSearch(
  x0: number[],
  step0: number[],
  lo: number[],
  hi: number[],
  f: (x: number[]) => number,
  rounds: number,
): { x: number[]; cost: number; evals: number } {
  let x = [...x0];
  let best = f(x);
  let evals = 1;
  const step = [...step0];
  for (let r = 0; r < rounds; r++) {
    let moved = false;
    for (let k = 0; k < x.length; k++)
      for (const s of [1, -1]) {
        const y = [...x];
        y[k] = Math.max(lo[k], Math.min(hi[k], y[k] + s * step[k]));
        if (y[k] === x[k]) continue;
        const c = f(y);
        evals++;
        if (c < best) {
          best = c;
          x = y;
          moved = true;
          break;
        }
      }
    if (!moved) for (let k = 0; k < step.length; k++) step[k] /= 2;
  }
  return { x, cost: best, evals };
}

const over = (v: number, r: [number, number]) =>
  Math.max(0, r[0] - v, v - r[1]);

/** The weapon-only cover share at a placement (a 160 x 90 raster). */
function weaponShare(rig: FpRig, place: Rigid): number {
  return weaponRaster(rig, place).share;
}

/**
 * The weapon alone rastered at a placement (160 x 90): its cover share, and whether a view-space
 * point lies behind it (a grip point the weapon hides from the eye).
 */
function weaponRaster(
  rig: FpRig,
  place: Rigid,
): { share: number; hidden: (p: V3) => boolean } {
  const cam = rig.camera;
  const W = 160,
    H = 90;
  const hit = new Float64Array(W * H);
  const ty = Math.tan((cam.weaponFov * DEG) / 2);
  const tx = ty * cam.aspect;
  const Pm = rig.mesh.positions;
  const T = rig.mesh.triangles;
  const cache = new Map<number, V3 | null>();
  const proj = (v: number): V3 | null => {
    if (cache.has(v)) return cache.get(v)!;
    const p = rApply(place, [Pm[3 * v], Pm[3 * v + 1], Pm[3 * v + 2]]);
    const r: V3 | null =
      p[2] < cam.near
        ? null
        : [
            ((-p[0] / p[2] / tx + 1) / 2) * W,
            ((1 - p[1] / p[2] / ty) / 2) * H,
            1 / p[2],
          ];
    cache.set(v, r);
    return r;
  };
  // the weapon body only (magazine and bolt sit at rest with it)
  for (let t = rig.armsT; t < T.length / 3; t++) {
    const a = proj(T[3 * t]),
      b = proj(T[3 * t + 1]),
      c = proj(T[3 * t + 2]);
    if (!a || !b || !c) continue;
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-9) continue;
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
    const x1 = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
    const y1 = Math.min(H - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5,
          py = y + 0.5;
        const w0 =
          ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
        const w1 =
          ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
        if (w0 < 0 || w1 < 0 || 1 - w0 - w1 < 0) continue;
        const z = w0 * a[2] + w1 * b[2] + (1 - w0 - w1) * c[2];
        if (z > hit[y * W + x]) hit[y * W + x] = z;
      }
  }
  let n = 0;
  for (let i = 0; i < hit.length; i++) if (hit[i] > 0) n++;
  return {
    share: n / (W * H),
    hidden: (p: V3) => {
      if (p[2] < cam.near) return false;
      const x = Math.floor(((-p[0] / p[2] / tx + 1) / 2) * W),
        y = Math.floor(((1 - p[1] / p[2] / ty) / 2) * H);
      if (x < 0 || y < 0 || x >= W || y >= H) return false;
      // behind the weapon by more than 2 cm
      return hit[y * W + x] > 1 / (p[2] - 0.02);
    },
  };
}

/**
 * Solves a frame to a drawn target: first the weapon's placement and the weapon camera's field of
 * view (muzzle, rear, sight and the two grip points on their anchors, the weapon share in range,
 * the turns in range), then the elbow targets (hand centres, forearm exits, arms share, support
 * forearm width at the edge, cut out of frame, crossings), then the fingers. `fov: false` keeps
 * the rig's field of view (the other presets keep the ready preset's).
 */
export function fpSolveTo(
  rig: FpRig,
  target: FpTarget,
  start: FpComposition,
  opts: {
    hand?: Side;
    fov?: boolean | [number, number];
    rounds?: number;
    elbowRounds?: number;
  } = {},
): FpSolved {
  const t0 = performance.now();
  const F = opts.hand ?? "R";
  const want = targetAnchors(target);
  const stages: FpSolved["stages"] = [];
  const role = start.grip ?? (rig.gun.frames.fore ? "support" : "wrap");
  const fr = rig.gun.frames;
  const rear = fr.rear ?? fr.butt ?? fr.sight?.rear;
  const mz = fr.muzzle ?? fr.sight?.front;
  const fovR: [number, number] = Array.isArray(opts.fov) ? opts.fov : [40, 62];
  const useFov = opts.fov !== false;
  // stage A: the weapon and the camera
  const placeOf = (x: number[]): FpPlace => ({
    anchor: start.place.anchor ?? "grip",
    offset: [x[0], x[1], x[2]],
    yaw: x[3],
    pitch: x[4],
    roll: x[5],
  });
  const fov0 = rig.camera.weaponFov;
  const costA = (x: number[]) => {
    if (useFov) rig.camera.weaponFov = x[6];
    rig.camera.near = x[7];
    const pl = placeGun(rig.gun, placeOf(x), F);
    let c = 0;
    const fp = (p: V3) => toFrame(rig.camera, rApply(pl, p)) ?? ([0, -4] as F2);
    if (mz && want.muzzle) c += pxDist(fp(mz), want.muzzle);
    // a rear clipped by the near plane is where the target wants it when that is off the frame
    const rearClipped =
      !!rear &&
      !!want.rear &&
      rApply(pl, rear)[2] < rig.camera.near &&
      (Math.abs(want.rear[0]) > 1 || Math.abs(want.rear[1]) > 1);
    if (rear && want.rear && !rearClipped)
      c += 1.5 * pxDist(fp(rear), want.rear);
    if (fr.sight && want.sight) c += 2 * pxDist(fp(fr.sight.rear), want.sight);
    // eye relief: one centimetre outside the range weighs like 100 px
    if (fr.sight && target.eyeRelief)
      c += over(rApply(pl, fr.sight.rear)[2], target.eyeRelief) * 10000;
    const goals = gripGoals(rig, pl, F, role);
    const wr = weaponRaster(rig, pl);
    for (const g of goals) {
      const r = g.side === F ? "firing" : "support";
      const f = toFrame(rig.camera, g.palm);
      if (want[r]) c += f ? pxDist(f, want[r]) : 2000;
      // a hand the target shows must not sit behind the weapon (weighs like 250 px)
      if (
        want[r] &&
        f &&
        Math.abs(f[0]) < 1 &&
        Math.abs(f[1]) < 1 &&
        wr.hidden(g.palm)
      )
        c += 250;
    }
    const sh = wr.share;
    // one per cent of share outside its range weighs like 1000 px of anchor miss
    c += over(sh, target.shares.weapon) * 100000;
    const tu = gunTurn(rig, pl, F);
    c +=
      (over(tu.yaw, target.turn.yaw) +
        over(tu.pitch, target.turn.pitch) +
        over(tu.roll, target.turn.roll)) *
      20;
    return c;
  };
  const p0 = start.place;
  const xa = [
    p0.offset[0],
    p0.offset[1],
    p0.offset[2],
    p0.yaw ?? 0,
    p0.pitch ?? 0,
    p0.roll ?? 0,
    rig.camera.weaponFov,
    rig.camera.near,
  ];
  const nearR = target.near ?? [rig.camera.near, rig.camera.near];
  xa[7] = Math.max(nearR[0], Math.min(nearR[1], xa[7]));
  const ta = performance.now();
  const A = patternSearch(
    xa,
    [0.03, 0.03, 0.05, 4, 4, 6, useFov ? 4 : 0, target.near ? 0.03 : 0],
    [-0.3, -0.3, 0.08, -80, -60, -60, useFov ? fovR[0] : fov0, nearR[0]],
    [0.4, 0.5, 0.7, 80, 60, 70, useFov ? fovR[1] : fov0, nearR[1]],
    costA,
    opts.rounds ?? 160,
  );
  if (useFov) rig.camera.weaponFov = A.x[6];
  rig.camera.near = A.x[7];
  stages.push({
    name: "weapon and camera",
    evals: A.evals,
    ms: performance.now() - ta,
    cost: A.cost,
  });
  // stage B: the elbow targets and how low each shoulder sits
  const sup = start.support ?? start.firing;
  const comp = (x: number[]): FpComposition => ({
    ...start,
    place: placeOf(A.x),
    firing: {
      elbow: [x[0], x[1], x[2]],
      shoulder: [start.firing.shoulder[0], x[6], start.firing.shoulder[2]],
    },
    support: {
      elbow: [x[3], x[4], x[5]],
      shoulder: [sup.shoulder[0], x[7], sup.shoulder[2]],
    },
  });
  const costB = (x: number[], fingers = false) => {
    const c = fpCompose(rig, comp(x), { hand: F, fingers, name: target.name });
    const m = fpMeasure(rig, c.pose, {
      hand: F,
      raster: [160, 90],
      crossings: false,
    });
    let k = 0;
    for (const n of ["support", "firing", "exit_support", "exit_firing"])
      if (want[n])
        k +=
          (n.startsWith("exit") ? 0.6 : 1) *
          (m.anchors[n] ? pxDist(m.anchors[n], want[n]) : 1500);
    k += over(m.shares.arms, target.shares.arms) * 10000;
    // the upper arms stay out of view (one per cent of frame weighs like 200 px)
    k += m.shares.upper * 20000;
    if (target.supportWidth)
      k += Math.max(0, target.supportWidth - m.supportWidth) * 2;
    k += Math.max(0, (target.cutPx ?? 60) - m.cutPx) * 3;
    for (const a of c.arms)
      k += Math.max(0, a.mm - 3) * 40 + Math.max(0, a.elbowAngle - 140) * 5;
    return k;
  };
  const xb = [
    ...start.firing.elbow,
    ...sup.elbow,
    start.firing.shoulder[1],
    sup.shoulder[1],
  ];
  const tb = performance.now();
  const B = patternSearch(
    xb,
    [0.06, 0.06, 0.06, 0.06, 0.06, 0.06, 0.06, 0.06],
    [-0.1, 0.1, -0.3, -0.5, 0.1, -0.3, 0.2, 0.2],
    [0.6, 0.9, 0.4, 0.3, 0.9, 0.5, 0.6, 0.6],
    costB,
    opts.elbowRounds ?? 20,
  );
  stages.push({
    name: "elbows",
    evals: B.evals,
    ms: performance.now() - tb,
    cost: B.cost,
  });
  const composition = comp(B.x);
  const c = fpCompose(rig, composition, { hand: F, name: target.name });
  const measure = fpMeasure(rig, c.pose, { hand: F });
  const res = targetResiduals(target, measure);
  for (const a of c.arms)
    if (a.mm > 3)
      res.misses.push(
        `${a.role} palm ${a.mm.toFixed(1)} mm off its grip (most 3)`,
      );
  if (measure.trigger !== undefined && measure.trigger > 5)
    res.misses.push(`trigger pad ${measure.trigger.toFixed(1)} mm (most 5)`);
  const ms = performance.now() - t0;
  const r = (x: number) => Math.round(x * 1000) / 1000;
  composition.place = {
    ...composition.place,
    offset: composition.place.offset.map(r) as [number, number, number],
    yaw: r(composition.place.yaw ?? 0),
    pitch: r(composition.place.pitch ?? 0),
    roll: r(composition.place.roll ?? 0),
  };
  const reply = `fp solve "${target.name}": anchors ${Object.entries(
    res.anchors,
  )
    .map(([k, v]) => `${k} ${v.toFixed(0)} px`)
    .join(
      ", ",
    )} (720p); weapon ${(measure.shares.weapon * 100).toFixed(1)} %, arms ${(measure.shares.arms * 100).toFixed(1)} %; support forearm ${measure.supportWidth.toFixed(0)} px at the edge; cut ${measure.cutPx.toFixed(0)} px outside; ${measure.crossings} crossings; weapon fov ${rig.camera.weaponFov.toFixed(1)}; ${res.misses.length ? `misses: ${res.misses.join("; ")}` : "every limit met"}; ${(ms / 1000).toFixed(1)} s`;
  return {
    composition,
    camera: { weaponFov: rig.camera.weaponFov },
    measure,
    residual: res.anchors,
    misses: res.misses,
    stages,
    reply,
  };
}

/** For callers that keep the composed pose: compose a solved preset and measure it in one call. */
export function fpComposeMeasured(
  rig: FpRig,
  c: FpComposition,
  target: FpTarget,
  opts: { hand?: Side } = {},
) {
  const k = fpCompose(rig, c, { hand: opts.hand ?? "R", name: target.name });
  const m = fpMeasure(rig, k.pose, { hand: opts.hand ?? "R" });
  return { composed: k, measure: m, ...targetResiduals(target, m) };
}

export const _test = { patternSearch, exitOf, weaponShare, add };

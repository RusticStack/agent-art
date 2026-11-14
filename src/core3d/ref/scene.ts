// Scene lines of a perspective picture: groups of picture lines that are parallel in space (floor
// tiles, wall edges, table edges) meet in a vanishing point. Two groups at right angles give the
// focal length (the principal point taken at the picture centre) and the horizon; the floor's two
// groups give the camera's height direction. Closed form, used alone (trace op "scene") and as the
// start of the camera solve (camsolve.ts).
import type { V3 } from "./camera.ts";
import { lm, type Px } from "./symmetry.ts";

const D2R = Math.PI / 180;

/** One marked picture line: two points on a straight edge that is parallel to its group. */
export type SceneLine = { name: string; p: Px; q: Px };
/**
 * A group of lines parallel in space. `is`: "ground.a" and "ground.b" (two floor directions),
 * "up" (the floor normal: room verticals), "x" / "y" / "z" (the subject's own axes), or a free name.
 */
export type SceneGroup = { name: string; is: string; lines: SceneLine[] };

export type Vanishing = {
  /** Homogeneous picture point (picture px), unit length. */
  v: V3;
  /** The point in picture px, or null when it is at infinity (the lines are parallel in the picture). */
  at: Px | null;
  /** Per line: how far its ends lie from the line through its midpoint and the vanishing point, px. */
  perLine: { name: string; px: number }[];
  /** Root mean square of perLine, px. */
  spreadPx: number;
  /** Lines over max(4 px, 3 x median): not parallel to the rest. */
  off: string[];
};

const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Distance of p from the line through the midpoint of (p, q) and the homogeneous point v, px (signed). */
export function lineMissPx(p: Px, q: Px, v: V3): number {
  const m: V3 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, 1];
  const l = cross(m, v);
  const n = Math.hypot(l[0], l[1]);
  if (n < 1e-12) return 0;
  return (l[0] * p[0] + l[1] * p[1] + l[2]) / n;
}

/** Eigenvector of the smallest eigenvalue of a symmetric 3 x 3 matrix (Jacobi rotations). */
export function smallestEigen3(S: number[][]): V3 {
  const A = S.map((r) => r.slice());
  const V = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let i = 0; i < 3; i++)
      for (let j = i + 1; j < 3; j++) off += A[i][j] ** 2;
    if (off < 1e-30) break;
    for (let p = 0; p < 3; p++)
      for (let q = p + 1; q < 3; q++) {
        if (Math.abs(A[p][q]) < 1e-300) continue;
        const th = (A[q][q] - A[p][p]) / (2 * A[p][q]);
        const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < 3; k++) {
          const akp = A[k][p];
          const akq = A[k][q];
          A[k][p] = c * akp - s * akq;
          A[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < 3; k++) {
          const apk = A[p][k];
          const aqk = A[q][k];
          A[p][k] = c * apk - s * aqk;
          A[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < 3; k++) {
          const vkp = V[k][p];
          const vkq = V[k][q];
          V[k][p] = c * vkp - s * vkq;
          V[k][q] = s * vkp + c * vkq;
        }
      }
  }
  let k = 0;
  for (let i = 1; i < 3; i++) if (A[i][i] < A[k][k]) k = i;
  return unit([V[0][k], V[1][k], V[2][k]]);
}

/**
 * The vanishing point of a group of lines: algebraic least squares on normalised coordinates, then
 * refined on the true distances (each line's ends from the line through its midpoint and the point).
 */
export function vanishingOf(
  lines: SceneLine[],
  W: number,
  H: number,
): Vanishing {
  if (lines.length < 2) throw new Error("a group needs at least 2 lines");
  const s = Math.max(W, H) / 2;
  const nrm = (p: Px): V3 => [(p[0] - W / 2) / s, (p[1] - H / 2) / s, 1];
  const S = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (const ln of lines) {
    let l = cross(nrm(ln.p), nrm(ln.q));
    const n = Math.hypot(l[0], l[1]) || 1;
    l = [l[0] / n, l[1] / n, l[2] / n];
    const w = Math.hypot(ln.q[0] - ln.p[0], ln.q[1] - ln.p[1]) / s;
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) S[i][j] += w * l[i] * l[j];
  }
  const vn = smallestEigen3(S);
  const toPx = (u: V3): V3 =>
    unit([s * u[0] + (W / 2) * u[2], s * u[1] + (H / 2) * u[2], u[2]]);
  // refine in normalised coordinates (the point may lie at infinity)
  const res = (w: number[]) => {
    const v = toPx(unit([vn[0] + w[0], vn[1] + w[1], vn[2] + w[2]]));
    return lines.map((ln) => lineMissPx(ln.p, ln.q, v));
  };
  const r = lm(res, [0, 0, 0], [0, 1, 2], 60);
  const v = toPx(unit([vn[0] + r.v[0], vn[1] + r.v[1], vn[2] + r.v[2]]));
  const perLine = lines.map((ln) => ({
    name: ln.name,
    px: Math.abs(lineMissPx(ln.p, ln.q, v)),
  }));
  const sorted = perLine.map((x) => x.px).sort((a, b) => a - b);
  const med = sorted[Math.floor((sorted.length - 1) / 2)];
  const lim = Math.max(4, 3 * med);
  const spread = Math.sqrt(
    perLine.reduce((a, x) => a + x.px * x.px, 0) / perLine.length,
  );
  const finite = Math.abs(v[2]) * s > 1e-6 * Math.hypot(v[0], v[1]);
  return {
    v,
    at: finite ? [v[0] / v[2], v[1] / v[2]] : null,
    perLine,
    spreadPx: spread,
    off: perLine.filter((x) => x.px > lim).map((x) => x.name),
  };
}

/** Direction (camera coordinates: x right, y up, z forward) of a homogeneous picture point. */
export function camDirOf(v: V3, F: number, cx: number, cy: number): V3 {
  return unit([(v[0] - cx * v[2]) / F, -(v[1] - cy * v[2]) / F, v[2]]);
}

export type FocalEstimate = {
  pair: [string, string];
  /** Focal length, px, or null when this pair does not give one. */
  F: number | null;
  fov: number | null;
  why?: string;
};

export type SceneResult = {
  groups: (SceneGroup & { vp: Vanishing })[];
  focal: FocalEstimate[];
  /** Median over the right-angle pairs that give one; null when none does. */
  F: number | null;
  fov: number | null;
  /** Largest minus smallest field of view over the pairs, degrees. */
  fovSpread: number | null;
  /** The floor normal in camera coordinates (x right, y up, z forward), y >= 0. */
  up: V3 | null;
  upFrom: string;
  /** Horizon: tilt in the picture (degrees, + = right end lower) and its height at the picture centre (px). */
  horizon: { tiltDeg: number; yAtCentre: number; line: V3 } | null;
  /** The camera's view against the floor: look-down angle and roll, degrees. */
  lookDownDeg: number | null;
  rollDeg: number | null;
  /** Angle between the up direction from the "up" group and from the two floor groups, degrees. */
  upCheckDeg: number | null;
  /** Directions of each group in camera coordinates (with F). */
  dirs: Record<string, V3>;
  notes: string[];
};

/** Right-angle pairs: the stated ones plus "up" with each floor group (stated as assumed). */
export function rightPairs(
  groups: SceneGroup[],
  stated: [string, string][],
): { pairs: [string, string][]; implied: [string, string][] } {
  const names = new Set(groups.map((g) => g.name));
  const isOf = (n: string) => groups.find((g) => g.name === n)?.is ?? n;
  const key = (a: string, b: string) => [a, b].sort().join("|");
  const seen = new Set<string>();
  const pairs: [string, string][] = [];
  for (const [a, b] of stated) {
    const ga = names.has(a) ? a : groups.find((g) => g.is === a)?.name;
    const gb = names.has(b) ? b : groups.find((g) => g.is === b)?.name;
    if (!ga || !gb) continue;
    seen.add(key(ga, gb));
    pairs.push([ga, gb]);
  }
  const implied: [string, string][] = [];
  const up = groups.filter((g) => g.is === "up");
  const ground = groups.filter((g) => isOf(g.name).startsWith("ground."));
  for (const u of up)
    for (const g of ground)
      if (!seen.has(key(u.name, g.name))) {
        seen.add(key(u.name, g.name));
        implied.push([u.name, g.name]);
      }
  return { pairs: [...pairs, ...implied], implied };
}

/** Everything the scene lines give in closed form (principal point at cx, cy; default the centre). */
export function sceneClosed(
  groups: SceneGroup[],
  rightAngles: [string, string][],
  W: number,
  H: number,
  cx = W / 2,
  cy = H / 2,
): SceneResult {
  const notes: string[] = [];
  const gs = groups.map((g) => ({ ...g, vp: vanishingOf(g.lines, W, H) }));
  const byName = new Map(gs.map((g) => [g.name, g]));
  const { pairs, implied } = rightPairs(groups, rightAngles);
  if (implied.length)
    notes.push(
      `taken at right angles: ${implied.map((p) => p.join(" and ")).join("; ")} (verticals stand on the floor)`,
    );
  const focal: FocalEstimate[] = pairs.map(([a, b]) => {
    const A = byName.get(a)!.vp;
    const B = byName.get(b)!.vp;
    if (!A.at || !B.at)
      return {
        pair: [a, b],
        F: null,
        fov: null,
        why: `${!A.at ? a : b} meets at infinity (its lines are parallel in the picture): it gives no focal length`,
      };
    const f2 = -(
      (A.at[0] - cx) * (B.at[0] - cx) +
      (A.at[1] - cy) * (B.at[1] - cy)
    );
    if (!(f2 > 0))
      return {
        pair: [a, b],
        F: null,
        fov: null,
        why: `${a} and ${b} cannot be at right angles with the camera's centre at the picture centre (their vanishing points lie on one side of it)`,
      };
    const F = Math.sqrt(f2);
    return { pair: [a, b], F, fov: (2 * Math.atan(H / 2 / F)) / D2R };
  });
  const Fs = focal.filter((f) => f.F !== null).map((f) => f.F as number);
  const F = Fs.length
    ? Fs.slice().sort((x, y) => x - y)[Math.floor((Fs.length - 1) / 2)]
    : null;
  const fovs = focal.filter((f) => f.fov !== null).map((f) => f.fov as number);
  const dirs: Record<string, V3> = {};
  let up: V3 | null = null;
  let upFrom = "";
  let upCheck: number | null = null;
  if (F !== null) {
    for (const g of gs) dirs[g.name] = camDirOf(g.vp.v, F, cx, cy);
    const ga = gs.find((g) => g.is === "ground.a");
    const gb = gs.find((g) => g.is === "ground.b");
    const gu = gs.find((g) => g.is === "up");
    let fromFloor: V3 | null = null;
    if (ga && gb) fromFloor = unit(cross(dirs[ga.name], dirs[gb.name]));
    if (gu) {
      up = dirs[gu.name];
      upFrom = `the "${gu.name}" group`;
    } else if (fromFloor) {
      up = fromFloor;
      upFrom = `the floor groups ${ga!.name} and ${gb!.name}`;
    }
    if (up && up[1] < 0) up = [-up[0], -up[1], -up[2]];
    if (gu && fromFloor) {
      const c = Math.abs(dot(up!, fromFloor));
      upCheck = Math.acos(Math.min(1, c)) / D2R;
    }
  } else
    notes.push(
      "no focal length: give two groups at right angles whose lines converge in the picture (floor tiles both ways, or room verticals and one floor direction)",
    );
  let horizon: SceneResult["horizon"] = null;
  let lookDown: number | null = null;
  let roll: number | null = null;
  if (up && F !== null) {
    // picture points whose ray is level: n0 (x - cx) / F - n1 (y - cy) / F + n2 = 0
    const line: V3 = [up[0], -up[1], -up[0] * cx + up[1] * cy + up[2] * F];
    horizon = {
      tiltDeg: Math.atan2(up[0], up[1]) / D2R,
      yAtCentre: cy + (F * up[2]) / up[1],
      line,
    };
    lookDown = -Math.asin(Math.max(-1, Math.min(1, up[2]))) / D2R;
    roll = Math.atan2(up[0], up[1]) / D2R;
  }
  return {
    groups: gs,
    focal,
    F,
    fov: F !== null ? (2 * Math.atan(H / 2 / F)) / D2R : null,
    fovSpread: fovs.length > 1 ? Math.max(...fovs) - Math.min(...fovs) : null,
    up,
    upFrom,
    horizon,
    lookDownDeg: lookDown,
    rollDeg: roll,
    upCheckDeg: upCheck,
    dirs,
    notes,
  };
}

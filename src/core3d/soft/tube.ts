// Kind `tube`: a round (or stated) section swept along a path of points in metres: a pipe, a rail,
// an open loop of bar standing on a hull (a handle shape). The section is carried along the path
// without twisting (each bend turns it with the path); at a bend the ring lies in the plane halfway
// between the two runs (a clean mitre: the two runs' surfaces meet exactly there). The radius may
// change from point to point. An open path ends flat or round; a closed path joins its last run to
// its first. A tube end buried in another body is joined by the craft's weld (`weld: { into }`).
// Regions `<op>:tube`, `<op>:start`, `<op>:end` (with `~<material>`).
// Axes: metres, Y up, the craft faces +Z, its left is +X.
import { KernelError } from "../kernel/exact/errors.ts";
import { makeMesh, type Vec3 } from "../kernel/mesh/types.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";
import { withMaterial } from "./rails-paint.ts";
import type { SoftBody } from "./types.ts";

export interface TubeSpec {
  /** The path's points, metres (two or more; a closed path three or more). */
  path: Vec3[];
  /** Radius, metres: one number, or one per path point (default 0.05). */
  radius?: number | number[];
  /** Or a section of its own: points [across, up] in metres round the path (closed). */
  section?: [number, number][];
  /** Points round a round section (default 8, 3 to 32). */
  facets?: number;
  /** The path closes on itself (a ring). */
  closed?: boolean;
  /** An open path's ends: `flat` (default) or `round` (a dome of two rings). */
  ends?: "flat" | "round";
  material?: string;
}

const fail = (cause: string, place: string, retry: string) =>
  new KernelError("tube.spec", cause, place, retry);
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r1 = (v: number) => Math.round(v * 10) / 10;
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => {
  const l = len(a);
  return l > 1e-15 ? mul(a, 1 / l) : [0, 0, 0];
};
/** v turned about unit axis k by angle a (Rodrigues). */
const turn = (v: Vec3, k: Vec3, a: number): Vec3 => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
};

/** Builds a tube body. */
export function buildTube(op: string, spec: TubeSpec): SoftBody {
  const closed = !!spec.closed;
  const pts = (spec.path ?? []).filter(
    (p, i, a) => i === 0 || len(sub(p, a[i - 1])) > 1e-9,
  );
  if (closed && pts.length > 2 && len(sub(pts[0], pts[pts.length - 1])) < 1e-9)
    pts.pop();
  const N = pts.length;
  if (
    N < (closed ? 3 : 2) ||
    pts.some((p) => !Array.isArray(p) || p.length !== 3)
  )
    throw fail(
      `tube ${op}: its path needs ${closed ? "three" : "two"} or more points [x, y, z] in metres`,
      `${op}: path`,
      '{ "path": [[0.5, 0.2, -1], [0.6, 0.5, -0.5], [0.6, 0.5, 0.5], [0.5, 0.2, 1]], "radius": 0.06 }',
    );
  const rad = (i: number) =>
    Array.isArray(spec.radius)
      ? (spec.radius[Math.min(i, spec.radius.length - 1)] ?? 0.05)
      : (spec.radius ?? 0.05);
  if (
    Array.isArray(spec.radius) &&
    spec.radius.length !== (spec.path ?? []).length
  )
    throw fail(
      `tube ${op}: "radius" lists ${spec.radius.length} values for ${(spec.path ?? []).length} path points`,
      `${op}: radius`,
      "one radius per path point, or one number",
    );
  const F = Math.max(3, Math.min(32, Math.round(spec.facets ?? 8)));
  // the section round the path: unit circle points (scaled by the radius), or stated in metres
  const sec: [number, number][] = spec.section?.length
    ? spec.section.map((p) => [p[0], p[1]] as [number, number])
    : Array.from({ length: F }, (_, k) => {
        const a = (2 * Math.PI * (k + 0.5)) / F;
        return [Math.cos(a), Math.sin(a)] as [number, number];
      });
  const stated = !!spec.section?.length;
  if (stated && sec.length < 3)
    throw fail(
      `tube ${op}: a section needs three or more points [across, up]`,
      `${op}: section`,
      '"section": [[-0.04, -0.02], [0.04, -0.02], [0.04, 0.02], [-0.04, 0.02]]',
    );
  // run directions
  const segs = closed ? N : N - 1;
  const D: Vec3[] = [];
  const L: number[] = [];
  for (let j = 0; j < segs; j++) {
    const d = sub(pts[(j + 1) % N], pts[j]);
    L.push(len(d));
    D.push(unit(d));
  }
  // frames: U, V across each run, carried from run to run by the bend's own turn
  const U: Vec3[] = [];
  const up: Vec3 = Math.abs(D[0][1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  U.push(unit(sub(up, mul(D[0], dot(up, D[0])))));
  for (let j = 1; j < segs; j++) {
    const k = cross(D[j - 1], D[j]);
    const s = len(k);
    const a = Math.atan2(s, dot(D[j - 1], D[j]));
    U.push(s > 1e-12 ? unit(turn(U[j - 1], unit(k), a)) : U[j - 1]);
  }
  // a closed path: the twist left after going round is spread along it
  let twist = 0;
  if (closed) {
    const k = cross(D[segs - 1], D[0]);
    const s = len(k);
    const a = Math.atan2(s, dot(D[segs - 1], D[0]));
    const back = s > 1e-12 ? unit(turn(U[segs - 1], unit(k), a)) : U[segs - 1];
    const V0 = cross(D[0], U[0]);
    twist = Math.atan2(dot(back, V0), dot(back, U[0]));
  }
  const total = L.reduce((a, b) => a + b, 0);
  const along: number[] = [0];
  for (let j = 0; j < segs; j++) along.push(along[j] + L[j]);
  const frame = (j: number, s: number): [Vec3, Vec3] => {
    // the twist spread: run j's frame turned back by its share at s metres along the path
    const u = closed
      ? turn(U[j], D[j], (-twist * s) / Math.max(1e-12, total))
      : U[j];
    return [u, cross(D[j], u)];
  };
  // rings: at each path point, the incoming run's section carried onto the bend's mid plane
  const rings: Vec3[][] = [];
  let worst = { r: 0, room: Infinity, at: 0 };
  for (let i = 0; i < N; i++) {
    const jin = closed ? (i - 1 + segs) % segs : Math.max(0, i - 1);
    const jout = closed ? i % segs : Math.min(segs - 1, i);
    const first = !closed && i === 0;
    const last = !closed && i === N - 1;
    const j = first ? jout : jin;
    const [u, v] = frame(j, closed && i === 0 ? total : along[i]);
    const r = rad(i);
    const n = first || last ? D[j] : unit(add(D[jin], D[jout]));
    const ring: Vec3[] = sec.map(([a, b]) => {
      const q = add(
        pts[i],
        add(mul(u, stated ? a : a * r), mul(v, stated ? b : b * r)),
      );
      if (first || last) return q;
      // along the incoming run onto the mid plane
      const t = -dot(sub(q, pts[i]), n) / Math.max(1e-12, dot(D[jin], n));
      return add(q, mul(D[jin], t));
    });
    rings.push(ring);
    if (!first && !last) {
      // how far the bend's inner side reaches back along each run
      const half =
        Math.acos(Math.max(-1, Math.min(1, dot(D[jin], D[jout])))) / 2;
      const size = stated
        ? Math.max(...sec.map((p) => Math.hypot(p[0], p[1])))
        : r;
      const reach = size * Math.tan(half);
      const room = Math.min(L[jin], L[jout]) / 2;
      if (reach / room > worst.r / Math.max(1e-12, worst.room) || worst.r === 0)
        worst = { r: reach, room, at: i };
      if (reach >= room - 1e-9)
        throw fail(
          `tube ${op}: at path point ${i + 1} [${pts[i].map(r3).join(", ")}] the bend turns ${r1((2 * half * 180) / Math.PI)} deg; the tube's inner side there reaches ${r3(reach)} m back along a run only ${r3(2 * room)} m long, so the runs would cross`,
          `${op}: path point ${i + 1}`,
          `a radius under ${r3(room / Math.max(1e-6, Math.tan(half)))} m there, longer runs either side, or a bend split in two points`,
        );
    }
  }
  // triangles
  const pos: number[] = [];
  const tris: number[] = [];
  const reg: number[] = [];
  const mat = spec.material ?? null;
  const names = [
    withMaterial(`${op}:tube`, mat),
    withMaterial(`${op}:start`, mat),
    withMaterial(`${op}:end`, mat),
  ];
  const id = (p: Vec3) => {
    pos.push(p[0], p[1], p[2]);
    return pos.length / 3 - 1;
  };
  const R = rings.map((ring) => ring.map(id));
  const S = sec.length;
  const rows = closed ? N : N - 1;
  for (let i = 0; i < rows; i++) {
    const a = R[i];
    const b = R[(i + 1) % N];
    for (let k = 0; k < S; k++) {
      const k2 = (k + 1) % S;
      tris.push(a[k], a[k2], b[k2], a[k], b[k2], b[k]);
      reg.push(0, 0);
    }
  }
  const words: string[] = [];
  if (!closed) {
    const cap = (ring: number[], at: Vec3, dir: Vec3, which: 1 | 2) => {
      if (spec.ends === "round") {
        // two rings shrinking to a point beyond the end, a quarter round
        const r = which === 1 ? rad(0) : rad(N - 1);
        const ringP = ring.map(
          (v) => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]] as Vec3,
        );
        const mid = ringP.map((p) => {
          const o = sub(p, at);
          return add(
            add(at, mul(o, Math.cos(Math.PI / 4))),
            mul(dir, r * Math.sin(Math.PI / 4)),
          );
        });
        const m = mid.map(id);
        const tip = id(add(at, mul(dir, r)));
        for (let k = 0; k < S; k++) {
          const k2 = (k + 1) % S;
          if (which === 2) {
            tris.push(ring[k], ring[k2], m[k2], ring[k], m[k2], m[k]);
            tris.push(m[k], m[k2], tip);
          } else {
            tris.push(ring[k2], ring[k], m[k], ring[k2], m[k], m[k2]);
            tris.push(m[k2], m[k], tip);
          }
          reg.push(which, which, which);
        }
        return;
      }
      for (let k = 1; k + 1 < S; k++) {
        if (which === 2) tris.push(ring[0], ring[k], ring[k + 1]);
        else tris.push(ring[0], ring[k + 1], ring[k]);
        reg.push(which);
      }
    };
    cap(R[0], pts[0], mul(D[0], -1), 1);
    cap(R[N - 1], pts[N - 1], D[segs - 1], 2);
  }
  // outward: by the signed volume
  let vol = 0;
  for (let t = 0; t < tris.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => {
      const v = tris[t + k];
      return [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]] as Vec3;
    });
    vol += dot(a, cross(b, c));
  }
  if (vol < 0)
    for (let t = 0; t < tris.length; t += 3)
      [tris[t + 1], tris[t + 2]] = [tris[t + 2], tris[t + 1]];
  const mesh = makeMesh({
    positions: pos,
    triangles: tris,
    region: reg,
    regionNames: names,
  });
  mesh.check = checkMesh(mesh);
  const bends = [] as string[];
  for (let i = 0; i < N; i++) {
    if (!closed && (i === 0 || i === N - 1)) continue;
    const jin = (i - 1 + segs) % segs;
    const jout = i % segs;
    const a =
      (Math.acos(Math.max(-1, Math.min(1, dot(D[jin], D[jout])))) * 180) /
      Math.PI;
    if (a > 0.5) bends.push(`${r1(a)} at point ${i + 1}`);
  }
  const radii = Array.isArray(spec.radius)
    ? `radius ${r3(Math.min(...spec.radius))} to ${r3(Math.max(...spec.radius))} m`
    : stated
      ? `its own section of ${S} points`
      : `radius ${r3(rad(0))} m`;
  words.push(
    `${op}: tube along ${N} points (${r3(total)} m${closed ? ", closed" : ""}), ${radii}, ${S} facets round; ${bends.length ? `bends mitred (deg): ${bends.join(", ")}` : "no bend"}${closed ? "" : `; ends ${spec.ends ?? "flat"}`}${closed && Math.abs(twist) > 1e-6 ? `; a twist of ${r1((twist * 180) / Math.PI)} deg spread along it` : ""}; ${mesh.triangles.length / 3} triangles, ${mesh.check.ok ? "valid" : `NOT valid: ${mesh.check.message}`}`,
  );
  if (worst.r > 0 && worst.r > 0.6 * worst.room)
    words.push(
      `warning: at path point ${worst.at + 1} the bend's inner side reaches ${r3(worst.r)} m back, near half the run (${r3(2 * worst.room)} m): the facets there are short`,
    );
  return {
    mesh,
    lines: [],
    landmarks: [
      { name: `${op}:start`, at: pts[0] },
      { name: `${op}:end`, at: pts[N - 1] },
    ],
    report: words,
  };
}

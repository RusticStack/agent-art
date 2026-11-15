// Shapes cut into a flat end face of a rails body (soft/rails.ts): a round disc set in (or standing
// out) with a rim round it, and slats (vents: parallel slots sunk into the face or the disc's
// floor). Each is a pocket: a loop in the face's plane, a wall along the face's normal and a floor
// that may hold pockets of its own. The face is meshed with the pockets as holes (the end ring's
// points as they are), the same way as the lobes' mouths (rails-lobes.ts).
// Axes: metres, Y up, the body faces +Z, its left is +X.
import type { Vec3 } from "../kernel/mesh/types.ts";
import { triangulatePolygon } from "./cdt.ts";
import { insetLoop } from "./rails-ends.ts";

/** A round disc in the end face: sunk `depth` (negative: standing out), a rim round it. */
export interface EndDisc {
  radius: number;
  /** Metres into the body (default 0.02); negative stands out of the face. */
  depth?: number;
  /** A ring round the disc: its width (level with the face, its own region), or with a height. */
  rim?: number | { width: number; height?: number; material?: string };
  /** The disc's middle (x, y), on the face (default the face's middle). */
  centre?: [number, number];
  /** Points round (default 32). */
  facets?: number;
  material?: string;
}

/** Slats: `count` slots `width` wide sunk `depth`, side by side across the face or the disc. */
export interface EndSlats {
  count: number;
  width: number;
  /** Metres in (default 0.015). */
  depth?: number;
  /** Their run in the face, degrees from level (default 0: level slats, one above the other). */
  angle?: number;
  /**
   * Where they lie: within a circle of this radius round the middle, or the face's outline inset
   * by this much. Default: within the disc (its radius less a bar), else the face inset by a bar.
   */
  within?: { radius: number } | { inset: number };
  centre?: [number, number];
  material?: string;
}

type P2 = [number, number];
type T3 = [number, number, number];
interface Pocket {
  loop: P2[];
  depth: number;
  region: string;
  kids: Pocket[];
}
export interface EndFaceOut {
  /** Triangles with their region. */
  tris: { v: T3; region: string }[];
  words: string[];
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const area2 = (q: P2[]) => {
  let a = 0;
  for (let i = 0; i < q.length; i++) {
    const p = q[i];
    const r = q[(i + 1) % q.length];
    a += p[0] * r[1] - r[0] * p[1];
  }
  return a / 2;
};
const ccw = (q: P2[]) => (area2(q) < 0 ? [...q].reverse() : q);
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const circle = (c: P2, r: number, n: number): P2[] =>
  Array.from({ length: n }, (_, k) => {
    const t = (2 * Math.PI * k) / n;
    return [c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)] as P2;
  });
/** Distance from q to the loop's edges. */
const edgeDistance = (q: P2, loop: P2[]) => {
  let best = Infinity;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    const e: P2 = [b[0] - a[0], b[1] - a[1]];
    const L = e[0] * e[0] + e[1] * e[1] || 1e-30;
    const t = Math.max(
      0,
      Math.min(1, ((q[0] - a[0]) * e[0] + (q[1] - a[1]) * e[1]) / L),
    );
    best = Math.min(
      best,
      Math.hypot(q[0] - a[0] - t * e[0], q[1] - a[1] - t * e[1]),
    );
  }
  return best;
};
const inside = (q: P2, loop: P2[]) => {
  let c = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i];
    const b = loop[j];
    if (
      a[1] > q[1] !== b[1] > q[1] &&
      q[0] < ((b[0] - a[0]) * (q[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      c = !c;
  }
  return c;
};
/** The part of polygon `poly` where lo <= s . q <= hi (Sutherland-Hodgman, two half planes). */
const clipStrip = (poly: P2[], s: P2, lo: number, hi: number): P2[] => {
  const cut = (pts: P2[], keep: (q: P2) => number): P2[] => {
    const out: P2[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const da = keep(a);
      const db = keep(b);
      if (da >= 0) out.push(a);
      if (da >= 0 !== db >= 0) {
        const t = da / (da - db);
        out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
      }
    }
    return out;
  };
  const sd = (q: P2) => s[0] * q[0] + s[1] * q[1];
  let p = cut(poly, (q) => sd(q) - lo);
  p = cut(p, (q) => hi - sd(q));
  // close points together left out
  const res: P2[] = [];
  for (const q of p) {
    const last = res[res.length - 1];
    if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) > 1e-5) res.push(q);
  }
  while (
    res.length > 1 &&
    Math.hypot(
      res[0][0] - res[res.length - 1][0],
      res[0][1] - res[res.length - 1][1],
    ) <= 1e-5
  )
    res.pop();
  return res;
};

/**
 * The end face (its ring `loopPts` with store ids `ids`, plain cap `capTris` giving the turning
 * order) with a disc and slats cut in. Throws with the size that fits when one reaches past the
 * face, or when the slats do not fit side by side.
 */
export function endFaceTris(
  what: string,
  loopPts: Vec3[],
  ids: number[],
  capTris: number[][],
  pl: { c: Vec3; n: Vec3 },
  disc: EndDisc | undefined,
  slats: EndSlats | undefined,
  region: (part: "cap" | "disc" | "slats" | "disc_rim", mat?: string) => string,
  id: (p: Vec3) => number,
  pos: (v: number) => Vec3,
): EndFaceOut {
  const n = unit(pl.n);
  const normal = (t: number[]) => {
    const [a, b, c] = t.map(pos);
    return cross(sub(b, a), sub(c, a));
  };
  const s0 = Math.sign(dot(normal(capTris[0]), n)) || 1;
  const u = unit(
    Math.abs(n[1]) < 0.9 ? cross([0, 1, 0], n) : cross([1, 0, 0], n),
  );
  const v = cross(n, u);
  const to2 = (p: Vec3): P2 => {
    const d = sub(p, pl.c);
    return [dot(d, u), dot(d, v)];
  };
  const to3 = (q: P2, off: number): Vec3 => [
    pl.c[0] + u[0] * q[0] + v[0] * q[1] + n[0] * off,
    pl.c[1] + u[1] * q[0] + v[1] * q[1] + n[1] * off,
    pl.c[2] + u[2] * q[0] + v[2] * q[1] + n[2] * off,
  ];
  /** A stated (x, y) carried onto the face's plane along z, in the face's frame. */
  const onFace = (c: [number, number] | undefined): P2 => {
    if (!c) return [0, 0];
    const nz = Math.abs(n[2]) > 1e-9 ? n[2] : 1e-9;
    const z =
      pl.c[2] - (n[0] * (c[0] - pl.c[0]) + n[1] * (c[1] - pl.c[1])) / nz;
    return to2([c[0], c[1], z]);
  };
  let outer = loopPts.map((p, k) => ({ p, k }));
  if (area2(outer.map((o) => to2(o.p))) < 0) outer = [...outer].reverse();
  const o2 = outer.map((o) => to2(o.p));
  const words: string[] = [];
  const top: Pocket[] = [];
  let slatHost: { loop: P2[]; kids: Pocket[]; room: (c: P2) => number } = {
    loop: o2,
    kids: top,
    room: (c) => edgeDistance(c, o2),
  };
  let discCentre: P2 | null = null;
  let discR = 0;
  if (disc) {
    if (!(disc.radius > 0))
      throw new Error(`${what}: disc radius ${disc.radius} must be over 0 m`);
    const c = onFace(disc.centre);
    const F = Math.max(8, Math.min(96, Math.round(disc.facets ?? 32)));
    const depth = disc.depth ?? 0.02;
    const rim =
      disc.rim === undefined
        ? null
        : typeof disc.rim === "number"
          ? { width: disc.rim }
          : disc.rim;
    const reach = disc.radius + (rim?.width ?? 0);
    const room = inside(c, o2) ? edgeDistance(c, o2) : 0;
    // cos(pi / F): a polygon's edge comes in from the circle; keep a hair off the end ring
    if (reach > room - 1e-3)
      throw new Error(
        `${what}: the disc${rim ? " with its rim" : ""} reaches ${r3(reach)} m round its middle; the end face has ${r3(room)} m round it. Fix: "radius": ${r3(Math.max(0, room - (rim?.width ?? 0) - 0.005))}${rim ? " (or a narrower rim)" : ""}, or a "centre" further from the face's edge`,
      );
    const discP: Pocket = {
      loop: circle(c, disc.radius, F),
      depth: depth + (rim?.height ?? 0),
      region: region("disc", disc.material),
      kids: [],
    };
    if (rim) {
      if (!(rim.width > 0))
        throw new Error(
          `${what}: disc rim width ${rim.width} must be over 0 m`,
        );
      top.push({
        loop: circle(c, disc.radius + rim.width, F),
        depth: -(rim.height ?? 0),
        region: region("disc_rim", rim.material),
        kids: [discP],
      });
    } else top.push(discP);
    discCentre = c;
    discR = disc.radius;
    slatHost = {
      loop: discP.loop,
      kids: discP.kids,
      room: (q) => disc.radius - Math.hypot(q[0] - c[0], q[1] - c[1]),
    };
    words.push(
      `${what}: a disc ${r3(disc.radius)} m in radius ${depth >= 0 ? `sunk ${r3(depth)} m` : `standing ${r3(-depth)} m out`}${rim ? `, a rim ${r3(rim.width)} m wide round it${rim.height ? ` standing ${r3(rim.height)} m` : " level with the face"}` : ""} (${F} points round; paint parts "disc"${rim ? ', "disc_rim"' : ""})`,
    );
  }
  if (slats) {
    const N = Math.round(slats.count);
    if (!(N >= 1 && slats.width > 0))
      throw new Error(
        `${what}: slats need a "count" of 1 or more and a "width" over 0 m`,
      );
    const depth = slats.depth ?? 0.015;
    const a = ((slats.angle ?? 0) * Math.PI) / 180;
    const across: P2 = [-Math.sin(a), Math.cos(a)];
    // the region they lie in, before a bar is kept at its edge
    let region0: P2[];
    let where: string;
    const c = slats.centre ? onFace(slats.centre) : (discCentre ?? [0, 0]);
    const w = slats.within;
    if (w && "radius" in w) {
      region0 = circle(c, w.radius, 48);
      where = `within ${r3(w.radius)} m of the ${discCentre ? "disc's" : "face's"} middle`;
      if (discCentre && w.radius > discR + 1e-9)
        throw new Error(
          `${what}: slats within ${r3(w.radius)} m reach past the disc (radius ${r3(discR)} m). Fix: "within": { "radius": ${r3(discR - slats.width / 2)} }`,
        );
    } else if (w && "inset" in w) {
      if (discCentre)
        throw new Error(
          `${what}: slats "within": { "inset" } is the end face inset; on a disc state "within": { "radius": ${r3(discR - slats.width / 2)} }`,
        );
      region0 = ccw(
        insetLoop(
          outer.map((o) => o.p),
          w.inset,
          n,
        ).map(to2),
      );
      where = `within the end face inset ${r3(w.inset)} m`;
    } else if (discCentre) {
      region0 = circle(c, discR, 48);
      where = "on the disc's floor";
    } else {
      region0 = o2;
      where = "across the end face";
    }
    const sd = (q: P2) => across[0] * q[0] + across[1] * q[1];
    const lo0 = Math.min(...region0.map(sd));
    const hi0 = Math.max(...region0.map(sd));
    const pitch = (hi0 - lo0) / N;
    if (slats.width > 0.8 * pitch)
      throw new Error(
        `${what}: ${N} slats ${r3(slats.width)} m wide do not fit side by side in ${r3(hi0 - lo0)} m (a bar of at least a quarter of a slot between them). Fix: "width": ${r3(0.8 * pitch * 0.95)}, or "count": ${Math.max(1, Math.floor((hi0 - lo0) / (slats.width * 1.25)))}`,
      );
    const bar = pitch - slats.width;
    // the slots' ends kept a bar off the region's edge
    const m = Math.max(bar / 2, 0.002);
    let region1: P2[];
    if (w && "radius" in w) region1 = circle(c, w.radius - m, 48);
    else if (w && "inset" in w)
      region1 = ccw(
        insetLoop(
          outer.map((o) => o.p),
          w.inset + m,
          n,
        ).map(to2),
      );
    else if (discCentre) region1 = circle(c, discR - m, 48);
    else
      region1 = ccw(
        insetLoop(
          outer.map((o) => o.p),
          m,
          n,
        ).map(to2),
      );
    let made = 0;
    for (let i = 0; i < N; i++) {
      const mid = lo0 + pitch * (i + 0.5);
      const slot = clipStrip(
        region1,
        across,
        mid - slats.width / 2,
        mid + slats.width / 2,
      );
      if (slot.length < 3 || Math.abs(area2(slot)) < 1e-8) continue;
      if (
        slot.some((q) => !inside(q, slatHost.loop) || slatHost.room(q) < 1e-3)
      )
        continue;
      slatHost.kids.push({
        loop: ccw(slot),
        depth,
        region: region("slats", slats.material),
        kids: [],
      });
      made++;
    }
    if (!made)
      throw new Error(
        `${what}: no slat fits ${where} (it is ${r3(hi0 - lo0)} m across). Fix: a larger "within" or fewer, narrower slats`,
      );
    words.push(
      `${what}: ${made} slat${made === 1 ? "" : "s"} ${r3(slats.width)} m wide, ${r3(depth)} m deep, ${r3(bar)} m bars between, running ${r3(slats.angle ?? 0)} deg from level ${where}${made < N ? ` (${N - made} too short to cut left out)` : ""} (paint part "slats")`,
    );
  }
  // mesh: a level (its outline, its holes) at an offset along the normal, then each hole's wall and
  // floor; the outer level keeps the end ring's own points
  const tris: { v: T3; region: string }[] = [];
  const orient = (t: T3, want: Vec3): T3 =>
    Math.sign(dot(normal(t), want)) === s0 ? t : [t[0], t[2], t[1]];
  const level = (
    out: P2[],
    outIds: number[],
    off: number,
    holes: Pocket[],
    reg: string,
    out3?: Vec3[],
  ) => {
    const pts2: P2[] = [...out];
    const loops: number[][] = [out.map((_, i) => i)];
    for (const h of holes) {
      const cw = [...h.loop].reverse();
      loops.push(cw.map((_, i) => pts2.length + i));
      pts2.push(...cw);
    }
    const p3 = pts2.map((q, i) =>
      out3 && i < out.length ? out3[i] : to3(q, off),
    );
    const res = triangulatePolygon(pts2, p3, loops, { canSplit: () => false });
    if (!res)
      throw new Error(
        `${what}: the end face could not be meshed round its disc and slats (a slot touches another or the edge?)`,
      );
    const vid = (i: number) => (i < out.length ? outIds[i] : id(res.p3[i]));
    for (const t of res.tris)
      tris.push({
        v: orient([vid(t[0]), vid(t[1]), vid(t[2])], n),
        region: reg,
      });
    for (const h of holes) {
      const top3 = h.loop.map((q) => id(to3(q, off)));
      const bot3 = h.loop.map((q) => id(to3(q, off - h.depth)));
      if (Math.abs(h.depth) > 1e-9)
        for (let k = 0; k < h.loop.length; k++) {
          const k1 = (k + 1) % h.loop.length;
          const e: P2 = [
            h.loop[k1][0] - h.loop[k][0],
            h.loop[k1][1] - h.loop[k][1],
          ];
          // the loop turns CCW: its inside is to the left; a sunk pocket's wall faces in
          const left = to3([-e[1], e[0]], 0);
          const l3 = sub(left, pl.c);
          const want: Vec3 = h.depth > 0 ? l3 : [-l3[0], -l3[1], -l3[2]];
          tris.push({
            v: orient([top3[k], top3[k1], bot3[k1]], want),
            region: h.region,
          });
          tris.push({
            v: orient([top3[k], bot3[k1], bot3[k]], want),
            region: h.region,
          });
        }
      level(h.loop, bot3, off - h.depth, h.kids, h.region);
    }
  };
  level(
    o2,
    outer.map((o) => ids[o.k]),
    0,
    top,
    region("cap"),
    outer.map((o) => o.p),
  );
  return { tris, words };
}

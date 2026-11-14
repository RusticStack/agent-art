// Closing rule `mirror_about`: the seen half of a facet body mirrored about a stated plane, and the
// two open borders bridged. The plane is stated as a plane, as "through corners a, b, c", or as the
// x (y, z) of a corner. Corners within `snap` of the plane are snapped onto it and shared; the seen
// faces are cut at the plane (what lies beyond it is the mirror's), so border edges on the plane
// vanish. Where the border stays off the plane, each border edge a-b and its mirror image a'-b' are
// bridged by the flat face a, b, b', a' (always flat: both a-a' and b-b' run along the plane's
// normal). With a belly (`belly: {y, chamfer}`) the border is first dropped to a wall, a chamfer
// and a level belly; with `back` the half body is cut at a rear plane, and the cut is bridged flat.
// The open border need not lie in one plane.
import type { Vec3 } from "../kernel/mesh/types.ts";
import { add, cross, dot, len, metres, mul, norm, sub } from "./geom.ts";
import {
  ekey,
  fail,
  newell,
  triangulate,
  type Build,
  type Face,
} from "./facets.ts";

/** A plane by point and normal, through three corners, or at a corner's x, y or z. */
export type PlaneSpec =
  | { point: Vec3 | string; normal: Vec3 }
  | { through: [string, string, string] }
  | { x_of: string }
  | { y_of: string }
  | { z_of: string };

export type MirrorAbout = {
  plane: PlaneSpec;
  /** Corners closer than this to the plane are snapped onto it, metres (default 3 % of the size). */
  snap?: number;
  /** The border dropped to a level belly at `y`, with a chamfer of `chamfer` m between side and belly. */
  belly?: { y: number; chamfer?: number; top?: number };
  /** A rear plane: the half body is cut there and the cut closed flat. */
  back?: PlaneSpec;
};

export type ResolvedPlane = { point: Vec3; N: Vec3; text: string };

/** A stated plane, its corners named in the body's corner names. */
export function resolvePlane(
  spec: PlaneSpec,
  names: string[],
  P: Vec3[],
  op: string,
  what: string,
): ResolvedPlane {
  const corner = (n: string): Vec3 => {
    const i = names.indexOf(n);
    if (i < 0)
      throw fail(
        "close",
        `${what}: no corner "${n}"`,
        op,
        `corners: ${names.slice(0, 20).join(", ")}${names.length > 20 ? ", ..." : ""}`,
      );
    return P[i];
  };
  const axes: [string, Vec3][] = [
    ["x_of", [1, 0, 0]],
    ["y_of", [0, 1, 0]],
    ["z_of", [0, 0, 1]],
  ];
  const o = spec as Record<string, unknown>;
  for (const [k, N] of axes)
    if (typeof o[k] === "string") {
      const p = corner(o[k] as string);
      const a = k[0];
      return {
        point: p,
        N,
        text: `${a} = ${p["xyz".indexOf(a)].toFixed(3)} m (${a} of ${o[k] as string})`,
      };
    }
  if (Array.isArray(o.through) && o.through.length === 3) {
    const [a, b, c] = (o.through as string[]).map(corner);
    const n = cross(sub(b, a), sub(c, a));
    if (len(n) < 1e-9)
      throw fail(
        "close",
        `${what}: corners ${(o.through as string[]).join(", ")} lie on one line`,
        op,
        "three corners that span a plane",
      );
    return {
      point: a,
      N: norm(n),
      text: `through ${(o.through as string[]).join(", ")}`,
    };
  }
  if (o.normal !== undefined && o.point !== undefined) {
    const N = o.normal as Vec3;
    const p = typeof o.point === "string" ? corner(o.point) : (o.point as Vec3);
    if (!Array.isArray(N) || N.length !== 3 || len(N) < 1e-12)
      throw fail(
        "close",
        `${what}: normal is not [x, y, z]`,
        op,
        '"normal":[1,0,0]',
      );
    return {
      point: [...p] as Vec3,
      N: norm(N),
      text: `through [${p.map((v) => +v.toFixed(3)).join(", ")}], normal [${N.map((v) => +(+v).toFixed(3)).join(", ")}]`,
    };
  }
  throw fail(
    "close",
    `${what}: not a plane`,
    op,
    '{"x_of":"c7"}, {"through":["c1","c4","c9"]} or {"point":[x,y,z],"normal":[1,0,0]}',
  );
}

/** Corners within `snap` of the plane moved straight onto it. */
export function snapOnto(
  P: Vec3[],
  names: string[],
  pl: ResolvedPlane,
  snap: number,
): { on: Set<number>; text: string[] } {
  const on = new Set<number>();
  const text: string[] = [];
  P.forEach((p, i) => {
    const d = dot(sub(p, pl.point), pl.N);
    if (Math.abs(d) > snap) return;
    // straight onto the plane: the corner keeps its place along the plane
    if (Math.abs(d) > 1e-9) text.push(`${names[i]} ${metres(Math.abs(d))}`);
    P[i] = sub(p, mul(pl.N, d));
    on.add(i);
  });
  return { on, text };
}

/** Faces cut at a plane: the part on the kept side (d >= 0) stays; cut points shared per edge. */
function clipFaces(
  B: Build,
  dist: (p: Vec3) => number,
  tag: string,
): { dropped: string[]; cut: number } {
  const eps = 1e-9;
  const cuts = new Map<string, number>();
  const dropped: string[] = [];
  const keep: Face[] = [];
  const d = (i: number) => {
    const v = dist(B.P[i]);
    return Math.abs(v) < eps ? 0 : v;
  };
  const cutAt = (a: number, b: number) => {
    const k = ekey(a, b);
    let c = cuts.get(k);
    if (c === undefined) {
      const da = d(a);
      const db = d(b);
      const t = da / (da - db);
      c = B.P.length;
      B.P.push(add(B.P[a], mul(sub(B.P[b], B.P[a]), t)));
      B.names.push(
        `${B.names[Math.min(a, b)]}~${B.names[Math.max(a, b)]}${tag}`,
      );
      cuts.set(k, c);
    }
    return c;
  };
  for (const f of B.faces) {
    const ds = f.v.map(d);
    if (ds.every((x) => x >= 0)) {
      keep.push(f);
      continue;
    }
    if (ds.every((x) => x <= 0)) {
      dropped.push(f.role);
      continue;
    }
    const out: number[] = [];
    const n = f.v.length;
    for (let k = 0; k < n; k++) {
      const a = f.v[k];
      const b = f.v[(k + 1) % n];
      if (ds[k] >= 0) out.push(a);
      if (ds[k] * ds[(k + 1) % n] < 0) out.push(cutAt(a, b));
    }
    const w = out.filter((x, i) => x !== out[(i + 1) % out.length]);
    if (new Set(w).size >= 3) keep.push({ ...f, v: w });
    else dropped.push(f.role);
  }
  B.faces = keep;
  // stated edges: cut where they cross, dropped beyond
  for (const k of [...B.stated]) {
    const [a, b] = k.split(",").map(Number);
    const da = d(a);
    const db = d(b);
    if (da >= 0 && db >= 0) continue;
    B.stated.delete(k);
    if (da * db < 0) {
      const c = cuts.get(k) ?? cutAt(a, b);
      B.stated.add(ekey(da > 0 ? a : b, c));
    }
  }
  return { dropped, cut: cuts.size };
}

/** Directed edges a>b used by one face only (the open border), from faces `of`. */
function openEdges(faces: Face[]): [number, number][] {
  const dir = new Set<string>();
  for (const f of faces)
    f.v.forEach((a, i) => dir.add(`${a}>${f.v[(i + 1) % f.v.length]}`));
  const out: [number, number][] = [];
  for (const f of faces)
    f.v.forEach((a, i) => {
      const b = f.v[(i + 1) % f.v.length];
      if (!dir.has(`${b}>${a}`)) out.push([a, b]);
    });
  return out;
}

/** The side of the plane holding more of the seen faces' area: +1 or -1. */
function keptSide(B: Build, pl: ResolvedPlane): number {
  let s = 0;
  for (const f of B.faces) {
    const pts = f.v.map((i) => B.P[i]);
    const { n, c } = newell(pts);
    s += (len(n) / 2) * dot(sub(c, pl.point), pl.N);
  }
  return s >= 0 ? 1 : -1;
}

/** Applies `mirror_about` to the seen faces; returns the reply lines. */
export function mirrorAbout(
  B: Build,
  rule: MirrorAbout,
  pl: ResolvedPlane,
): string[] {
  const out: string[] = [];
  const used = [...new Set(B.faces.flatMap((f) => f.v))];
  const ds = used.map((i) => dot(sub(B.P[i], pl.point), pl.N));
  let size = 0;
  for (const i of used)
    for (const j of used) size = Math.max(size, len(sub(B.P[i], B.P[j])));
  const k = ds.reduce((m, d, i) => (Math.abs(d) < Math.abs(ds[m]) ? i : m), 0);
  // a plane farther from the seen side than the side is large is not its middle
  if (
    (ds.every((d) => d > 1e-7) || ds.every((d) => d < -1e-7)) &&
    Math.abs(ds[k]) > 0.5 * size
  ) {
    throw fail(
      "close",
      `mirror_about: the plane (${pl.text}) misses the seen faces; the nearest corner ${B.names[used[k]]} is ${metres(Math.abs(ds[k]))} from it`,
      `${B.op}, corner ${B.names[used[k]]}`,
      `a plane through the body's middle: {"x_of":"<a ridge corner>"} or {"through":[...3 corners on the middle...]}`,
    );
  }
  const side = keptSide(B, pl);
  const N = mul(pl.N, side);
  const dM = (p: Vec3) => dot(sub(p, pl.point), N);
  // ---- the seen faces cut at the plane ----
  const c1 = clipFaces(B, dM, "");
  out.push(
    `mirror_about ${pl.text}: the seen side kept${c1.cut ? `, ${c1.cut} edges cut at the plane` : ""}${c1.dropped.length ? `; faces beyond it left to the mirror: ${c1.dropped.join(", ")}` : ""}.`,
  );
  if (!B.faces.length)
    throw fail(
      "close",
      "mirror_about: every seen face lies beyond the plane",
      B.op,
      "state the plane through the body's middle (the ridge's corners), not past the seen side",
    );
  // ---- a rear plane: the half body cut there too ----
  if (rule.back) {
    const bp = resolvePlane(rule.back, B.names, B.P, B.op, "back");
    let sb = 0;
    for (const f of B.faces) {
      const { n, c } = newell(f.v.map((i) => B.P[i]));
      sb += (len(n) / 2) * dot(sub(c, bp.point), bp.N);
    }
    const NB = mul(bp.N, sb >= 0 ? 1 : -1);
    if (Math.abs(dot(NB, N)) > 0.05)
      throw fail(
        "close",
        `back: the rear plane is not square to the mirror plane (${((Math.acos(Math.min(1, Math.abs(dot(NB, N)))) * 180) / Math.PI).toFixed(1)} deg): the rear would not close flat`,
        B.op,
        '"back":{"z_of":"<rear corner>"} or a normal square to the mirror plane',
      );
    const c2 = clipFaces(B, (p) => dot(sub(p, bp.point), NB), ".b");
    out.push(
      `back ${bp.text}: the half body cut there${c2.dropped.length ? `, faces behind it dropped: ${c2.dropped.join(", ")}` : ""}; the cut is closed flat.`,
    );
  }
  const onM = (i: number) => Math.abs(dM(B.P[i])) < 1e-7;
  // ---- belly: the border dropped to a wall, a chamfer and a level ----
  if (rule.belly) {
    const yb = Number(rule.belly.y);
    const ch = Math.max(0, Number(rule.belly.chamfer ?? 0));
    const top =
      rule.belly.top !== undefined ? Number(rule.belly.top) : Infinity;
    if (!Number.isFinite(yb))
      throw fail(
        "close",
        "belly.y is not a number",
        B.op,
        '"belly":{"y":-1.85,"chamfer":0.15}',
      );
    const Nh: Vec3 = norm([N[0], 0, N[2]]);
    if (Math.abs(N[1]) > 0.1)
      throw fail(
        "close",
        "belly: the mirror plane is not upright; a level belly cannot meet its mirror",
        B.op,
        'a mirror plane with a level normal ([1,0,0] or {"x_of":...})',
      );
    // a border edge drops when it lies under `top`; with no `top`, when nothing seen lies under it
    // (else its wall would cross the body: it is bridged straight instead)
    const tris: Vec3[][] = [];
    const triOwner: number[][] = [];
    for (const f of B.faces)
      for (const t of triangulate(f.v.map((i) => B.P[i]))) {
        tris.push(t.map((j) => B.P[f.v[j]]));
        triOwner.push(f.v);
      }
    const clearBelow = (p: Vec3, own: number[]) =>
      !tris.some((t, k) => {
        if (own.some((i) => triOwner[k].includes(i))) return false;
        const h = rayDown(p, t);
        return h !== null && h > 1e-6 && p[1] - h > yb - 1e-9;
      });
    const blocked: string[] = [];
    // a lower border: the face beside the edge rises away from it (its inside lies above the edge)
    const faceBy = new Map<string, Face>();
    for (const f of B.faces)
      f.v.forEach((a, i) => faceBy.set(`${a}>${f.v[(i + 1) % f.v.length]}`, f));
    const rises = (a: number, b: number) => {
      const f = faceBy.get(`${a}>${b}`);
      if (!f) return false;
      const c = mul(
        f.v.reduce((s, i) => add(s, B.P[i]), [0, 0, 0] as Vec3),
        1 / f.v.length,
      );
      const e = norm(sub(B.P[b], B.P[a]));
      const m = mul(add(B.P[a], B.P[b]), 0.5);
      const w = sub(sub(c, m), mul(e, dot(sub(c, m), e)));
      return len(w) > 1e-12 && norm(w)[1] > 0.3;
    };
    const cand = openEdges(B.faces).filter(([a, b]) => {
      if (onM(a) && onM(b)) return false;
      if (top === Infinity && !rises(a, b)) return false;
      if (top < Infinity)
        return B.P[a][1] <= top + 1e-9 && B.P[b][1] <= top + 1e-9;
      const mid = mul(add(B.P[a], B.P[b]), 0.5);
      const ok =
        clearBelow(B.P[a], [a]) &&
        clearBelow(B.P[b], [b]) &&
        clearBelow(mid, [a, b]);
      if (!ok) blocked.push(`${B.names[a]}-${B.names[b]}`);
      return ok;
    });
    // walls hang straight down: two border edges over one another (seen from above) cannot both
    // drop; the lower one does, the upper one is bridged. An edge that runs straight up does not drop.
    const xz = (i: number): [number, number] => [B.P[i][0], B.P[i][2]];
    const cross2 = (
      p: [number, number],
      q: [number, number],
      r: [number, number],
    ) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    const clash = (e: [number, number], f: [number, number]) => {
      const shared = e.filter((x) => f.includes(x)).length;
      const [p, q] = [xz(e[0]), xz(e[1])];
      const [r, s] = [xz(f[0]), xz(f[1])];
      const d1 = cross2(p, q, r);
      const d2 = cross2(p, q, s);
      const d3 = cross2(r, s, p);
      const d4 = cross2(r, s, q);
      const L =
        Math.hypot(q[0] - p[0], q[1] - p[1]) *
        Math.hypot(s[0] - r[0], s[1] - r[1]);
      const eps = 1e-9 * Math.max(L, 1e-12);
      if (Math.abs(d1) < eps && Math.abs(d2) < eps) {
        // on one line: overlap beyond a shared end
        const t = (u: [number, number]) =>
          ((u[0] - p[0]) * (q[0] - p[0]) + (u[1] - p[1]) * (q[1] - p[1])) /
          Math.max(1e-18, (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2);
        const [t1, t2] = [t(r), t(s)].sort((a, b) => a - b);
        return Math.min(1, t2) - Math.max(0, t1) > 1e-6;
      }
      if (shared) return false;
      return d1 * d2 < -eps * eps && d3 * d4 < -eps * eps;
    };
    const edges: [number, number][] = [];
    const yOf = (e: [number, number]) => Math.max(B.P[e[0]][1], B.P[e[1]][1]);
    for (const e of cand.slice().sort((x, y) => yOf(x) - yOf(y))) {
      const [p, q] = [xz(e[0]), xz(e[1])];
      if (
        Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-6 ||
        edges.some((f) => clash(e, f))
      ) {
        blocked.push(`${B.names[e[0]]}-${B.names[e[1]]}`);
        continue;
      }
      edges.push(e);
    }
    const low = new Map<number, number[]>();
    const drop = (i: number): number[] => {
      let c = low.get(i);
      if (c) return c;
      const p = B.P[i];
      if (p[1] < yb - 1e-6)
        throw fail(
          "close",
          `belly: corner ${B.names[i]} lies ${metres(yb - p[1])} under the belly (y ${yb.toFixed(3)} m)`,
          `${B.op}, corner ${B.names[i]}`,
          `a belly under ${p[1].toFixed(3)}: "belly":{"y":${(p[1] - 0.05).toFixed(2)}}, or "top" under that corner's height`,
        );
      const d = onM(i) ? 0 : dM(p);
      const k = Math.min(ch, Math.max(0, d), Math.max(0, p[1] - yb));
      const pw: Vec3 = [p[0], yb + k, p[2]];
      let pc = add([pw[0], yb, pw[2]], mul(Nh, -k));
      const onPlane = (q: Vec3) => sub(q, mul(N, dot(sub(q, pl.point), N)));
      c = [i];
      const put = (q: Vec3, tag: string) => {
        if (onM(i)) q = onPlane(q);
        const last = B.P[c![c!.length - 1]];
        if (len(sub(q, last)) < 1e-7) return;
        // a dropped point on a corner already there (the seen chamfer's foot) takes it
        const j = B.P.findIndex((x) => len(sub(x, q)) < 1e-7);
        if (j >= 0) {
          c!.push(j);
          return;
        }
        B.P.push(q);
        B.names.push(`${B.names[i]}.${tag}`);
        c!.push(B.P.length - 1);
      };
      put(pw, "w");
      pc = onM(i) ? onPlane(pc) : pc;
      put(pc, "b");
      low.set(i, c);
      return c;
    };
    for (const [a, b] of edges) {
      const A = drop(a);
      const Bc = drop(b);
      const n = Math.max(A.length, Bc.length);
      for (let k = 0; k + 1 < n; k++) {
        const a0 = A[Math.min(k, A.length - 1)];
        const a1 = A[Math.min(k + 1, A.length - 1)];
        const b0 = Bc[Math.min(k, Bc.length - 1)];
        const b1 = Bc[Math.min(k + 1, Bc.length - 1)];
        const v = [b0, a0, a1, b1].filter((x, i, s) => x !== s[(i + 1) % 4]);
        if (new Set(v).size >= 3)
          B.faces.push({
            v,
            role:
              Math.abs(norm(newell(v.map((x) => B.P[x])).n)[1]) < 0.05
                ? "skirt"
                : "chamfer",
            kind: "close",
          });
      }
    }
    out.push(
      `belly at y ${yb.toFixed(3)} m${ch ? `, chamfer ${metres(ch)}` : ""}: ${edges.length} border edges dropped${top < Infinity ? ` (those under y ${top.toFixed(3)} m)` : ""}${blocked.length ? `; bridged straight instead, a seen face lies under them: ${blocked.join(", ")}` : ""}.`,
    );
  }
  // ---- the mirror ----
  const twin = new Map<number, number>();
  const tw = (i: number) => {
    if (onM(i)) return i;
    let j = twin.get(i);
    if (j === undefined) {
      j = B.P.length;
      B.P.push(sub(B.P[i], mul(N, 2 * dM(B.P[i]))));
      B.names.push(`${B.names[i]}.m`);
      twin.set(i, j);
    }
    return j;
  };
  const half = B.faces.slice();
  for (const f of half)
    B.faces.push({
      v: f.v.map(tw).reverse(),
      role: `${f.role}.m`,
      kind: f.kind === "close" ? "close" : "mirror",
    });
  for (const e of [...B.stated]) {
    const [a, b] = e.split(",").map(Number);
    B.stated.add(ekey(tw(a), tw(b)));
  }
  // ---- bridges: each border edge off the plane to its mirror image ----
  let nb = 0;
  const bellyY = rule.belly ? Number(rule.belly.y) : null;
  // an edge from the plane straight along its normal bridges to nothing: its corner on the plane
  // lies on the bridge beside it (a T-junction), and is put into that bridge's edge
  const tee: [number, number, number][] = [];
  const faceOf = new Map<string, Face>();
  for (const f of half)
    f.v.forEach((a, i) => faceOf.set(`${a}>${f.v[(i + 1) % f.v.length]}`, f));
  const unit = (v: number[]) => norm(newell(v.map((i) => B.P[i])).n);
  for (const [a, b] of openEdges(half)) {
    if (onM(a) && onM(b)) continue;
    if (onM(a) !== onM(b)) {
      const o = onM(a) ? a : b;
      const f = onM(a) ? b : a;
      const ar = len(cross(sub(B.P[f], B.P[o]), sub(B.P[tw(f)], B.P[o])));
      if (ar < 1e-7 * len(sub(B.P[f], B.P[tw(f)])) ** 2) {
        tee.push([f, tw(f), o]);
        continue;
      }
    }
    const v = [b, a, tw(a), tw(b)].filter((x, i, s) => x !== s[(i + 1) % 4]);
    if (new Set(v).size < 3) continue;
    // a face square to the mirror plane whose border edge would bridge back over the face itself
    const F = faceOf.get(`${a}>${b}`);
    if (F && dot(unit(v), unit(F.v)) < -0.999) {
      // the smallest change: the face beside the edge, closed by one edge to the border's next corner
      const seenOpen = openEdges(half.filter((g) => g.kind !== "close"));
      const nextOf = new Map(seenOpen.map(([x, y]) => [x, y]));
      const prevOf = new Map(seenOpen.map(([x, y]) => [y, x]));
      const n1 = nextOf.get(b);
      const p1 = prevOf.get(a);
      const ear = [
        p1 !== undefined && !onM(p1)
          ? `${B.names[p1]}-${B.names[b]} (the face ${B.names[p1]}, ${B.names[a]}, ${B.names[b]})`
          : "",
        n1 !== undefined && !onM(n1)
          ? `${B.names[a]}-${B.names[n1]} (the face ${B.names[a]}, ${B.names[b]}, ${B.names[n1]})`
          : "",
      ].filter(Boolean);
      throw fail(
        "close",
        `mirror_about: border edge ${B.names[a]}-${B.names[b]} cannot close: bridged straight to its mirror it folds back over face ${F.role}${rule.belly ? ", and it cannot drop to the belly (a seen face lies under it)" : ""}; a face is missing beside it`,
        `${B.op}, face ${F.role}, edge ${B.names[a]}-${B.names[b]}`,
        `${ear.length ? `add an edge ${ear.join(" or ")}; or ` : ""}${rule.belly ? "" : `state a belly under it ("belly":{"y":${(Math.min(B.P[a][1], B.P[b][1]) - 0.1).toFixed(2)}}); or `}a "back" plane that cuts ${F.role} off`,
      );
    }
    const level =
      bellyY !== null &&
      Math.abs(B.P[a][1] - bellyY) < 1e-7 &&
      Math.abs(B.P[b][1] - bellyY) < 1e-7;
    B.faces.push({ v, role: level ? "belly" : "bridge", kind: "close" });
    nb++;
  }
  for (const [f, g, o] of tee)
    for (const F of B.faces) {
      if (F.kind !== "close") continue;
      const n = F.v.length;
      const k = F.v.findIndex(
        (x, i) =>
          (x === f && F.v[(i + 1) % n] === g) ||
          (x === g && F.v[(i + 1) % n] === f),
      );
      if (k >= 0) {
        F.v.splice(k + 1, 0, o);
        break;
      }
    }
  out.push(
    `mirrored: ${half.length} faces and their mirror images; ${nb} border edges off the plane bridged to their mirror images by flat faces.`,
  );
  return out;
}

/** Distance straight down (-y) from p to a triangle, or null when the ray misses it. */
function rayDown(p: Vec3, t: Vec3[]): number | null {
  const d: Vec3 = [0, -1, 0];
  const e1 = sub(t[1], t[0]);
  const e2 = sub(t[2], t[0]);
  const h = cross(d, e2);
  const a = dot(e1, h);
  if (Math.abs(a) < 1e-12) return null;
  const s = sub(p, t[0]);
  const u = dot(s, h) / a;
  if (u < 1e-9 || u > 1 - 1e-9) return null;
  const q = cross(s, e1);
  const v = dot(d, q) / a;
  if (v < 1e-9 || u + v > 1 - 1e-9) return null;
  return dot(e2, q) / a;
}

/** The rule as `mirror_about`, or null. */
export function mirrorRule(close: unknown): MirrorAbout | null {
  if (close && typeof close === "object" && "mirror_about" in close) {
    const r = (close as { mirror_about: unknown }).mirror_about;
    if (!r || typeof r !== "object" || !("plane" in r))
      throw fail(
        "close",
        "mirror_about needs a plane",
        "facets",
        '{"mirror_about":{"plane":{"x_of":"c7"},"belly":{"y":-1.85,"chamfer":0.15}}}',
      );
    return r as MirrorAbout;
  }
  return null;
}

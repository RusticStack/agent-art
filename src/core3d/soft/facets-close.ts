// Closing a facet body: the open border left after the visible faces (and the mirror) is found as
// named loops, and each loop is closed by its stated rule:
//   "cap"                         a flat face over the loop (it must be planar within the tolerance)
//   {belly: {y} | "flat"}         the border dropped straight down to a level (flat: its lowest corner) and capped
//   {back: {point, normal}}       the border pushed onto a stated plane along its normal and capped
//   {extrude: {along, by}}        the border moved by a vector and capped
//   {mirror_own: true | {plane}}  the body mirrored across its own middle plane (the loop's plane, or stated)
//   "hull_of_open_border"         the far half of the convex hull of the loop's corners
// A refusal names the loop and the corner where it fails.
import type { Vec3 } from "../kernel/mesh/types.ts";
import { add, cross, dist, dot, len, metres, mul, norm, sub } from "./geom.ts";
import type { V2 } from "./geom.ts";
import type { MirrorAbout } from "./facets-mirror.ts";
import {
  ekey,
  fail,
  newell,
  offPlane,
  type Build,
  type Face,
} from "./facets.ts";

export type CloseRule =
  | "cap"
  | "hull_of_open_border"
  | { belly: { y: number } | "flat" }
  | { back: { point: Vec3; normal: Vec3 } }
  | { extrude: { along: Vec3; by: number } }
  | { mirror_own: true | { plane?: { point: Vec3; normal: Vec3 } } }
  | { mirror_about: MirrorAbout };

export interface Loop {
  name: string;
  v: number[];
}

const RULE_KEYS = ["belly", "back", "extrude", "mirror_own"];
const isRule = (r: unknown): r is CloseRule =>
  r === "cap" ||
  r === "hull_of_open_border" ||
  (typeof r === "object" &&
    r !== null &&
    Object.keys(r).length === 1 &&
    RULE_KEYS.includes(Object.keys(r)[0]));

const ruleText = (r: CloseRule) =>
  typeof r === "string" ? r : JSON.stringify(r);

const loopWords = (B: Build, l: Loop) =>
  `${l.name} (${l.v.length} corners: ${l.v
    .slice(0, 10)
    .map((i) => B.names[i])
    .join(", ")}${l.v.length > 10 ? ", ..." : ""})`;

/** The open border of the faces: loops of edges used by one face only, longest first. */
export function openLoops(B: Build): Loop[] {
  const dir = new Set<string>();
  for (const f of B.faces)
    f.v.forEach((a, i) => dir.add(`${a}>${f.v[(i + 1) % f.v.length]}`));
  const next = new Map<number, number>();
  for (const f of B.faces)
    f.v.forEach((a, i) => {
      const b = f.v[(i + 1) % f.v.length];
      if (dir.has(`${b}>${a}`)) return;
      if (next.has(a))
        throw fail(
          "border",
          `the open border meets itself at corner ${B.names[a]} (two open edges leave it)`,
          `${B.op}, corner ${B.names[a]}`,
          "state the face that closes the gap beside it, or join the two loops with an edge",
        );
      next.set(a, b);
    });
  const loops: number[][] = [];
  const done = new Set<number>();
  for (const s of next.keys()) {
    if (done.has(s)) continue;
    const v: number[] = [];
    for (let a = s; !done.has(a); a = next.get(a)!) {
      if (!next.has(a))
        throw fail(
          "border",
          `the open border stops at corner ${B.names[a]}`,
          `${B.op}, corner ${B.names[a]}`,
          "check the faces round it: a face is stated twice or in two windings",
        );
      done.add(a);
      v.push(a);
    }
    loops.push(v);
  }
  const per = (v: number[]) =>
    v.reduce((s, a, i) => s + dist(B.P[a], B.P[v[(i + 1) % v.length]]), 0);
  loops.sort((a, b) => per(b) - per(a));
  return loops.map((v, i) => ({ name: `open${i + 1}`, v }));
}

function addFace(B: Build, v: number[], role: string): void {
  const w = v.filter((x, i) => x !== v[(i + 1) % v.length]);
  if (new Set(w).size >= 3) B.faces.push({ v: w, role, kind: "close" } as Face);
}

function addPoint(B: Build, p: Vec3, name: string): number {
  B.P.push(p);
  B.names.push(name);
  return B.P.length - 1;
}

/** A polygon in a plane crosses itself: the corner index where it does, or -1. */
function selfCross(q: V2[]): number {
  const n = q.length;
  const o = (p: V2, a: V2, b: V2) =>
    (a[0] - p[0]) * (b[1] - p[1]) - (a[1] - p[1]) * (b[0] - p[0]);
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const [a, b, c, d] = [q[i], q[(i + 1) % n], q[j], q[(j + 1) % n]];
      if (o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0) return i;
    }
  return -1;
}

function planeCoords(n: Vec3): (p: Vec3) => V2 {
  const N = norm(n);
  const a: Vec3 =
    Math.abs(N[0]) < 0.9
      ? norm(cross(N, [1, 0, 0]))
      : norm(cross(N, [0, 1, 0]));
  const b = cross(N, a);
  return (p) => [dot(p, a), dot(p, b)];
}

/** The loop moved point by point (`to`), side faces between, the moved loop capped. */
function sweep(
  B: Build,
  l: Loop,
  to: (p: Vec3) => Vec3,
  what: string,
  capNormal: Vec3 | null,
): string {
  // a moved corner that lands on a corner already there takes it
  const moved = l.v.map((i) => {
    const p = to(B.P[i]);
    const j = B.P.findIndex((q) => dist(p, q) < 1e-7);
    return j >= 0 ? j : addPoint(B, p, `${B.names[i]}.${l.name}`);
  });
  const n = l.v.length;
  const sides: (number[] | null)[] = [];
  const along: number[] = [];
  for (let k = 0; k < n; k++) {
    const a = l.v[k];
    const b = l.v[(k + 1) % n];
    const a2 = moved[k];
    const b2 = moved[(k + 1) % n];
    // a side without area: the edge runs along the direction its corners move
    const ab = sub(B.P[b], B.P[a]);
    const am = sub(B.P[a2], B.P[a]);
    const bm = sub(B.P[b2], B.P[b]);
    const mv = len(am) > len(bm) ? am : bm;
    const flat =
      a !== a2 &&
      b !== b2 &&
      len(cross(ab, mv)) < 1e-6 * Math.max(1e-9, len(ab) * len(mv));
    if (flat && a2 !== b2)
      throw fail(
        "close",
        `loop ${l.name}: its edge ${B.names[a]}-${B.names[b]} runs along the direction the border moves (${what}); the side there has no area`,
        `${B.op}, loop ${l.name}, corner ${B.names[a]}`,
        `move the border along another direction, or close ${l.name} by "hull_of_open_border"`,
      );
    sides.push(flat ? null : [b, a, a2, b2]);
    if (flat) along.push(k);
  }
  // an edge along the drop (both ends land on one point): its lower corner joins the side of the
  // edge before it (or its upper corner the side after it), which holds the whole line
  for (const k of along) {
    const a = l.v[k];
    const b = l.v[(k + 1) % n];
    const a2 = moved[k];
    const prev = sides[(k - 1 + n) % n];
    const next = sides[(k + 1) % n];
    const aFar = dist(B.P[a], B.P[a2]) > dist(B.P[b], B.P[a2]);
    if (aFar && prev) prev.push(b);
    else if (!aFar && next) next.splice(2, 0, a);
    else
      throw fail(
        "close",
        `loop ${l.name}: two edges in a row (at corner ${B.names[a]}) run along the direction the border moves (${what})`,
        `${B.op}, loop ${l.name}, corner ${B.names[a]}`,
        `close ${l.name} by "hull_of_open_border", or state the faces of that side`,
      );
  }
  for (const s of sides) if (s) addFace(B, s, `${l.name}.side`);
  const cap = moved.slice().reverse();
  const pts = cap.map((i) => B.P[i]);
  const off = offPlane(pts);
  const to2 = planeCoords(capNormal ?? newell(pts).n);
  const bad = selfCross(pts.map(to2));
  if (bad >= 0)
    throw fail(
      "close",
      `loop ${l.name}: ${what}, the border crosses itself near corner ${B.names[cap[bad]]}`,
      `${B.op}, loop ${l.name}, corner ${B.names[cap[bad]]}`,
      `close ${l.name} with another rule ("hull_of_open_border", {"extrude":...}), or state the faces of that side`,
    );
  addFace(B, cap, `${l.name}.cap`);
  return `${l.name}: ${what}, ${n} side faces and a cap${off > B.tol ? ` (the cap is ${metres(off)} off a plane: split into triangles)` : ""}.`;
}

function dropTo(
  B: Build,
  l: Loop,
  point: Vec3,
  normal: Vec3,
  what: string,
): string {
  const N = norm(normal);
  const s = l.v.map((i) => dot(sub(B.P[i], point), N));
  const pos = s.filter((x) => x > 1e-6).length;
  const neg = s.filter((x) => x < -1e-6).length;
  if (pos && neg) {
    const side = pos >= neg ? -1 : 1;
    const k = s.findIndex((x) => x * side > 1e-6);
    throw fail(
      "close",
      `loop ${l.name}: corner ${B.names[l.v[k]]} lies ${metres(Math.abs(s[k]))} beyond the plane it is to be closed on (${what})`,
      `${B.op}, loop ${l.name}, corner ${B.names[l.v[k]]}`,
      `move the plane past that corner (a belly y under ${B.P[l.v[k]][1].toFixed(3)}), or close ${l.name} by "hull_of_open_border"`,
    );
  }
  return sweep(B, l, (p) => sub(p, mul(N, dot(sub(p, point), N))), what, N);
}

/** Convex hull of points: outward triangles as indices into `pts`. */
export function convexHull(pts: Vec3[]): [number, number, number][] | null {
  const n = pts.length;
  if (n < 4) return null;
  const scale = Math.max(...pts.map((p) => Math.max(...p.map(Math.abs))), 1);
  const eps = 1e-9 * scale;
  // a starting tetrahedron
  let i1 = 1;
  while (i1 < n && dist(pts[0], pts[i1]) < eps) i1++;
  let i2 = -1;
  let best = eps;
  for (let i = 0; i < n; i++) {
    const a = cross(sub(pts[i1], pts[0]), sub(pts[i], pts[0]));
    const l = Math.hypot(...a);
    if (l > best) {
      best = l;
      i2 = i;
    }
  }
  if (i1 >= n || i2 < 0) return null;
  let i3 = -1;
  best = eps * scale;
  const n0 = cross(sub(pts[i1], pts[0]), sub(pts[i2], pts[0]));
  for (let i = 0; i < n; i++) {
    const d = Math.abs(dot(n0, sub(pts[i], pts[0])));
    if (d > best) {
      best = d;
      i3 = i;
    }
  }
  if (i3 < 0) return null;
  const inner = mul(add(add(pts[0], pts[i1]), add(pts[i2], pts[i3])), 0.25);
  const nrm = (f: number[]) =>
    cross(sub(pts[f[1]], pts[f[0]]), sub(pts[f[2]], pts[f[0]]));
  const orient = (f: [number, number, number]): [number, number, number] =>
    dot(nrm(f), sub(pts[f[0]], inner)) < 0 ? [f[0], f[2], f[1]] : f;
  let faces: [number, number, number][] = [
    orient([0, i1, i2]),
    orient([0, i1, i3]),
    orient([0, i2, i3]),
    orient([i1, i2, i3]),
  ];
  const start = new Set([0, i1, i2, i3]);
  for (let p = 0; p < n; p++) {
    if (start.has(p)) continue;
    const vis = faces.map(
      (f) => dot(norm(nrm(f)), sub(pts[p], pts[f[0]])) > 1e-9 * scale,
    );
    if (!vis.some(Boolean)) continue;
    const edges = new Map<string, [number, number]>();
    faces.forEach((f, k) => {
      if (!vis[k]) return;
      for (let e = 0; e < 3; e++) {
        const a = f[e];
        const b = f[(e + 1) % 3];
        const back = `${b},${a}`;
        if (edges.has(back)) edges.delete(back);
        else edges.set(`${a},${b}`, [a, b]);
      }
    });
    faces = faces.filter((_, k) => !vis[k]);
    for (const [a, b] of edges.values()) faces.push([a, b, p]);
  }
  return faces;
}

function hullClose(B: Build, l0: Loop): string {
  // corners in no face (stated corners of the hidden side) are hull points too
  const inFace = new Set(B.faces.flatMap((f) => f.v));
  const loose = B.P.map((_, i) => i).filter((i) => !inFace.has(i));
  const l = { name: l0.name, v: [...l0.v, ...loose] };
  const nb = l0.v.length;
  const pts = l.v.map((i) => B.P[i]);
  if (!loose.length && offPlane(pts) <= B.tol) {
    addFace(B, l.v.slice().reverse(), `${l.name}.cap`);
    return `${l.name}: hull_of_open_border: the loop is planar, closed by one cap.`;
  }
  const H = convexHull(pts);
  if (!H)
    throw fail(
      "close",
      `loop ${l.name}: its corners span no volume`,
      `${B.op}, loop ${l.name}`,
      `close ${l.name} with "cap" or {"belly":"flat"}`,
    );
  const used = new Set(H.flat());
  const inside = l0.v.findIndex((_, k) => !used.has(k));
  if (inside >= 0)
    throw fail(
      "close",
      `loop ${l.name}: corner ${B.names[l.v[inside]]} lies inside the hull of the loop's corners`,
      `${B.op}, loop ${l.name}, corner ${B.names[l.v[inside]]}`,
      `close ${l.name} with {"belly":"flat"}, {"back":...} or {"extrude":...}, or state the faces of that side`,
    );
  const n = nb;
  const border = new Set<string>();
  for (let k = 0; k < n; k++) border.add(ekey(k, (k + 1) % n));
  const hullEdges = new Set<string>();
  for (const f of H)
    for (let e = 0; e < 3; e++) hullEdges.add(ekey(f[e], f[(e + 1) % 3]));
  for (let k = 0; k < n; k++)
    if (!hullEdges.has(ekey(k, (k + 1) % n)))
      throw fail(
        "close",
        `loop ${l.name}: its edge ${B.names[l.v[k]]}-${B.names[l.v[(k + 1) % n]]} is not on the hull of its corners (the border folds in there)`,
        `${B.op}, loop ${l.name}, corner ${B.names[l.v[k]]}`,
        `close ${l.name} with {"belly":"flat"}, {"back":...} or {"extrude":...}`,
      );
  // the hull's triangles in two sides of the loop; the side away from the viewer closes the body
  const comp = new Int32Array(H.length).fill(-1);
  let nc = 0;
  for (let s = 0; s < H.length; s++) {
    if (comp[s] >= 0) continue;
    const stack = [s];
    comp[s] = nc;
    while (stack.length) {
      const f = H[stack.pop()!];
      for (let e = 0; e < 3; e++) {
        const k = ekey(f[e], f[(e + 1) % 3]);
        if (border.has(k)) continue;
        H.forEach((g, gi) => {
          if (comp[gi] >= 0) return;
          for (let e2 = 0; e2 < 3; e2++)
            if (ekey(g[e2], g[(e2 + 1) % 3]) === k) {
              comp[gi] = nc;
              stack.push(gi);
              return;
            }
        });
      }
    }
    nc++;
  }
  const facing = new Array(nc).fill(0);
  H.forEach((f, k) => {
    const P3 = f.map((i) => pts[i]);
    const nn = cross(sub(P3[1], P3[0]), sub(P3[2], P3[0]));
    const c = mul(add(add(P3[0], P3[1]), P3[2]), 1 / 3);
    facing[comp[k]] += dot(nn, B.toViewer(c));
  });
  let far = 0;
  for (let c = 1; c < nc; c++) if (facing[c] < facing[far]) far = c;
  const cap = H.filter((_, k) => comp[k] === far);
  // the cap runs each border edge the other way round from the faces already there
  const a0 = l.v[0];
  const b0 = l.v[1 % n];
  const forward = cap.some((f) =>
    [0, 1, 2].some((e) => l.v[f[e]] === a0 && l.v[f[(e + 1) % 3]] === b0),
  );
  for (const f of cap) {
    const t = f.map((i) => l.v[i]);
    addFace(B, forward ? [t[0], t[2], t[1]] : t, `${l.name}.hull`);
  }
  return `${l.name}: hull_of_open_border: ${cap.length} triangles of the hull of its ${n} border corners${loose.length ? ` and ${loose.length} corners in no seen face` : ""}.`;
}

type Mirror = { point: Vec3; N: Vec3 };

function mirrorOwn(
  B: Build,
  l: Loop,
  rule: { plane?: { point: Vec3; normal: Vec3 } } | true,
): { text: string; plane: Mirror } {
  const pts = l.v.map((i) => B.P[i]);
  let point: Vec3;
  let N: Vec3;
  if (rule !== true && rule.plane) {
    point = rule.plane.point;
    N = norm(rule.plane.normal);
  } else {
    const nw = newell(pts);
    point = nw.c;
    N = norm(nw.n);
    const off = offPlane(pts);
    if (off > B.tol) {
      const k = pts.reduce(
        (w, p, i) =>
          Math.abs(dot(sub(p, point), N)) > Math.abs(dot(sub(pts[w], point), N))
            ? i
            : w,
        0,
      );
      throw fail(
        "close",
        `loop ${l.name}: mirror_own needs the loop in one plane (the body's middle); corner ${B.names[l.v[k]]} is ${metres(off)} off it`,
        `${B.op}, loop ${l.name}, corner ${B.names[l.v[k]]}`,
        `state the plane: {"mirror_own":{"plane":{"point":[x,y,z],"normal":[1,0,0]}}}, or close ${l.name} by "hull_of_open_border"`,
      );
    }
  }
  const on = new Set<number>();
  let snap = 0;
  for (const i of l.v) {
    const d = dot(sub(B.P[i], point), N);
    snap = Math.max(snap, Math.abs(d));
    B.P[i] = sub(B.P[i], mul(N, d));
    on.add(i);
  }
  const tw = new Map<number, number>();
  const twin = (i: number) => {
    if (on.has(i)) return i;
    let j = tw.get(i);
    if (j === undefined) {
      const d = dot(sub(B.P[i], point), N);
      j = addPoint(B, sub(B.P[i], mul(N, 2 * d)), `${B.names[i]}.m`);
      tw.set(i, j);
    }
    return j;
  };
  for (const f of B.faces.slice())
    B.faces.push({
      v: f.v.map(twin).reverse(),
      role: `${f.role}.m`,
      kind: "mirror",
    });
  for (const e of [...B.stated]) {
    const [a, b] = e.split(",").map(Number);
    B.stated.add(ekey(twin(a), twin(b)));
  }
  return {
    text: `${l.name}: mirrored across the body's own middle plane (normal ${N.map((x) => x.toFixed(3)).join(", ")}), its corners moved onto it by up to ${metres(snap)}.`,
    plane: { point, N },
  };
}

function ruleFor(
  close: CloseRule | Record<string, CloseRule> | undefined,
  name: string,
): CloseRule | undefined {
  if (close === undefined) return undefined;
  if (isRule(close)) return close;
  const m = close as Record<string, CloseRule>;
  return m[name] ?? m[name.replace(/\.m$/, "")] ?? m["*"];
}

/** Applies the closing rules to the open loops; returns the reply lines. */
export function closeLoops(
  B: Build,
  loops0: Loop[],
  close: CloseRule | Record<string, CloseRule> | undefined,
): string[] {
  if (!loops0.length)
    return ["no open border: the stated faces close the body."];
  const out = [
    `open border: ${loops0.map((l) => loopWords(B, l)).join("; ")}.`,
  ];
  if (close !== undefined && !isRule(close))
    for (const [k, r] of Object.entries(close)) {
      if (!isRule(r))
        throw fail(
          "close",
          `close.${k}: not a rule`,
          B.op,
          '"cap", "hull_of_open_border", {"belly":"flat"}, {"belly":{"y":m}}, {"back":{"point","normal"}}, {"extrude":{"along","by"}}, {"mirror_own":true}',
        );
      if (k !== "*" && !loops0.some((l) => l.name === k || `${l.name}.m` === k))
        throw fail(
          "close",
          `close.${k}: no open loop of that name`,
          B.op,
          `open loops: ${loops0.map((l) => l.name).join(", ")}`,
        );
    }
  let loops = loops0;
  let mirror: Mirror | null = null;
  const own = loops.filter((l) => {
    const r = ruleFor(close, l.name);
    return typeof r === "object" && "mirror_own" in r;
  });
  if (own.length > 1)
    throw fail(
      "close",
      `mirror_own is stated for ${own.length} loops (${own.map((l) => l.name).join(", ")}); a body has one middle plane`,
      B.op,
      "state mirror_own for the loop that lies in the middle plane only",
    );
  if (own.length) {
    const r = ruleFor(close, own[0].name) as {
      mirror_own: true | { plane?: { point: Vec3; normal: Vec3 } };
    };
    const nOld = B.P.length;
    const origin = new Map<number, number>();
    const m = mirrorOwn(B, own[0], r.mirror_own);
    mirror = m.plane;
    out.push(m.text);
    for (let i = nOld; i < B.P.length; i++) {
      const base = B.names[i].replace(/\.m$/, "");
      origin.set(i, B.names.indexOf(base));
    }
    // the loops left, named after the loop they were (a mirrored copy adds ".m")
    loops = openLoops(B).map((l) => {
      const back = new Set(l.v.map((i) => origin.get(i) ?? i));
      const src = loops0.find(
        (o) => o.v.length === l.v.length && o.v.every((i) => back.has(i)),
      );
      const mirrored = l.v.some((i) => origin.has(i));
      return {
        name: src ? `${src.name}${mirrored ? ".m" : ""}` : l.name,
        v: l.v,
      };
    });
  }
  for (const l of loops) {
    const r = ruleFor(close, l.name);
    const pts = l.v.map((i) => B.P[i]);
    if (r === undefined) {
      const off = offPlane(pts);
      if (off <= B.tol) {
        addFace(B, l.v.slice().reverse(), `${l.name}.cap`);
        out.push(`${l.name}: planar within ${metres(off)}, closed by a cap.`);
        continue;
      }
      throw fail(
        "close",
        `loop ${loopWords(B, l)} is open and ${metres(off)} off a plane, and no closing rule is stated for it`,
        `${B.op}, loop ${l.name}, corner ${B.names[l.v[0]]}`,
        `"close":{"${l.name}":{"belly":"flat"}} (or "hull_of_open_border", {"back":...}, {"extrude":...}, {"mirror_own":true})`,
      );
    }
    // a mirrored copy of a loop takes its rule mirrored across the same plane
    const M = l.name.endsWith(".m") ? mirror : null;
    const dirM = (v: Vec3): Vec3 => (M ? sub(v, mul(M.N, 2 * dot(v, M.N))) : v);
    const ptM = (p: Vec3): Vec3 =>
      M ? sub(p, mul(M.N, 2 * dot(sub(p, M.point), M.N))) : p;
    if (r === "cap") {
      const off = offPlane(pts);
      addFace(B, l.v.slice().reverse(), `${l.name}.cap`);
      out.push(
        `${l.name}: cap${off > B.tol ? `, ${metres(off)} off a plane: split into triangles` : ""}.`,
      );
    } else if (r === "hull_of_open_border") out.push(hullClose(B, l));
    else if ("belly" in r) {
      const y =
        r.belly === "flat"
          ? Math.min(...pts.map((p) => p[1]))
          : Number((r.belly as { y: number }).y);
      out.push(
        dropTo(B, l, [0, y, 0], [0, 1, 0], `belly at y ${y.toFixed(3)} m`),
      );
    } else if ("back" in r) {
      const pl = r.back;
      out.push(
        dropTo(
          B,
          l,
          ptM(pl.point),
          dirM(pl.normal),
          "pushed back onto the stated plane",
        ),
      );
    } else if ("extrude" in r) {
      const v = dirM(mul(norm(r.extrude.along), r.extrude.by));
      out.push(
        sweep(B, l, (p) => add(p, v), `extruded ${metres(r.extrude.by)}`, null),
      );
    } else
      throw fail(
        "close",
        `loop ${l.name}: ${ruleText(r)} cannot close it here (mirror_own runs first, on one loop)`,
        `${B.op}, loop ${l.name}`,
        `"close":{"${l.name}":{"belly":"flat"}}`,
      );
  }
  return out;
}

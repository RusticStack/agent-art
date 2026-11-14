// A point read on a picture, wherever a recipe states a place:
//   { point: [px, py], view: "<picture or the view it stands for>", on: <plane | face | body side> }
// and a length read on a picture: { span: [[x0, y0], [x1, y1]], view, on } (metres between them).
// The pixel's ray (through a perspective picture's camera, or straight along a flat view) is
// met with what `on` names:
// - "centre" or { offset: m }: the plane square to the view, m towards the viewer;
// - "<step>:<face>" or { face }: that face (a ray onto its triangles, else its plane); "face" is
//   the step's own face (a feature's `face`, a pattern's `on`);
// - { body: "<step>", side?: "near" | "far" | "centre" }: the plane of that body's side seen by
//   the view (its nearest or farthest point along the view).
// A face the view sees edge on (a top face from the left): the point fixes its place along the
// face; across the face it takes the face's middle, and the reply says so.
// Each step gets the result where its kind expects it: a world point for bar paths, spines and
// feature places; plane metres for profile outlines; section metres and the place along the axis
// for a body's stations; face points for pattern ends. Done before the step runs (`refs.ts`).

import type { Cad, Vec3 } from "../backends/cad.ts";
import { KernelError } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import { PLANES } from "../kernel/exact/section.ts";
import type { PlaneName, V2 } from "../kernel/exact/section.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import { Geometry, fmtP, partMesh } from "../place/index.ts";
import { SIDE_FRAME, project, rayOf } from "../ref/perspective.ts";
import type { PerspRecord, Side } from "../ref/perspective.ts";
import { referencesOf } from "../ref/placed.ts";
import type { RefSource } from "../ref/placed.ts";
import type { RefPicture } from "../ref/refset.ts";
import { nearStations } from "./near-stations.ts";

type Params = Record<string, unknown>;

const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [
  a[0] + b[0] * k,
  a[1] + b[1] * k,
  a[2] + b[2] * k,
];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
const mm = (v: number) => `${(v * 1000).toFixed(1)} mm`;

const isPx = (v: unknown): v is V2 =>
  Array.isArray(v) &&
  v.length === 2 &&
  v.every((x) => typeof x === "number" && Number.isFinite(x));

/** `{ point: [px, py], on | picture, ... }`: a picture point (not the older `{ point: [u, v], view }` metres form). */
export function isPicturePoint(v: unknown): v is Params {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const o = v as Params;
  return isPx(o.point) && ("on" in o || "picture" in o);
}
/** `{ span: [[x0, y0], [x1, y1]], on, view }`: a length read on a picture. */
export function isPictureSpan(v: unknown): v is Params {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const s = (v as Params).span;
  return Array.isArray(s) && s.length === 2 && s.every(isPx);
}

/** What resolving needs from the evaluator. */
export interface PointEnv {
  cad: Cad;
  src?: RefSource;
  origin_px?: V2 | Record<string, V2>;
  /** The step's own host part (input 0), if any. */
  host?: Part;
  /** The step's own face name, for `on: "face"`. */
  face?: string;
  /** A part that has this face (the host first, then earlier steps), or by step id. */
  partWithFace(name: string): Part | undefined;
  partOf(step: string): Part | undefined;
}

type Ray = { o: Vec3; d: Vec3; n: Vec3; side: Side; pic: string };

const meshes = new WeakMap<Part, RegionMesh>();
function meshOf(cad: Cad, p: Part): RegionMesh {
  let m = meshes.get(p);
  if (!m) {
    m = partMesh(cad, p);
    meshes.set(p, m);
  }
  return m;
}

const PLAIN = new Set(["left", "right", "front", "back", "top", "bottom"]);

/** The picture a point is read on: by name, or the one picture that stands for a view. */
function pictureFor(env: PointEnv, spec: Params, where: string): RefPicture {
  if (!env.src)
    throw new KernelError(
      "point.picture",
      `${where}: a picture point needs the tracing document; the evaluator has none.`,
      "",
      "give buildEvaluator(cad, { refs: <tracing document> })",
    );
  const pics = referencesOf(env.src).pictures;
  const want = String(spec.picture ?? spec.view ?? "");
  const byName = pics.find((p) => p.name === want);
  if (byName) return byName;
  const standing = pics.filter(
    (p) =>
      (p.view === "perspective" &&
        (p.perspective as PerspRecord | undefined)?.stands_for === want) ||
      p.view === want,
  );
  if (standing.length === 1) return standing[0]!;
  throw new KernelError(
    "point.picture",
    standing.length
      ? `${where}: ${standing.length} pictures stand for the ${want} view (${standing.map((p) => p.name).join(", ")}).`
      : `${where}: no picture is named or stands for ${JSON.stringify(want)}.`,
    `pictures: ${pics.map((p) => `${p.name} (${p.view === "perspective" ? `perspective, ${(p.perspective as PerspRecord | undefined)?.stands_for ?? "no camera"}` : p.view})`).join(", ")}`,
    `give picture: "<name>" (one of ${pics.map((p) => p.name).join(", ")})`,
  );
}

/** The ray of a picture pixel: through the camera, or straight along a flat view. */
function rayFor(env: PointEnv, spec: Params, px: V2, where: string): Ray {
  const pic = pictureFor(env, spec, where);
  const rec = pic.perspective as PerspRecord | undefined;
  if (pic.view === "perspective") {
    if (!rec?.basis)
      throw new KernelError(
        "point.camera",
        `${where}: picture "${pic.name}" is a perspective picture without a camera.`,
        "",
        'solve its camera first: { op: "perspective", stands_for: "left", origin, length, along }',
      );
    const B = rec.basis;
    return {
      o: B.P as Vec3,
      d: rayOf(B, px) as Vec3,
      n: SIDE_FRAME[rec.stands_for].n as Vec3,
      side: rec.stands_for,
      pic: pic.name,
    };
  }
  if (!PLAIN.has(pic.view) || !pic.scale)
    throw new KernelError(
      "point.picture",
      `${where}: picture "${pic.name}" (${pic.view} view) ${pic.scale ? "is not a plain view" : "has no scale"}, so its pixels have no place in metres.`,
      "",
      pic.scale
        ? "read the point on a plain view, or solve the picture's camera (op perspective)"
        : 'set the scale: { op: "scale", from, to, metres }',
    );
  const m = pic.scale.metres_per_px;
  const given = env.origin_px;
  const stated = Array.isArray(given) ? given : given?.[pic.name];
  const origin: V2 = stated ?? [pic.size_px[0] / 2, pic.size_px[1] / 2];
  const sx = pic.mirrored ? -1 : 1;
  const u = sx * (px[0] - origin[0]) * m;
  const v = -(px[1] - origin[1]) * m;
  const fr = SIDE_FRAME[pic.view as Side];
  const at = add(add([0, 0, 0], fr.u as Vec3, u), fr.v as Vec3, v);
  return {
    o: add(at, fr.n as Vec3, 50),
    d: [-fr.n[0], -fr.n[1], -fr.n[2]],
    n: fr.n as Vec3,
    side: pic.view as Side,
    pic: pic.name,
  };
}

/**
 * A body point in a picture's pixels (the inverse of a picture point): through the camera of a
 * perspective picture, straight onto a plain view. Null when it has no place there.
 */
export function pictureOfWorld(
  src: RefSource,
  spec: Params,
  X: Vec3,
  origin_px?: V2 | Record<string, V2>,
): { px: V2; pic: string } | null {
  let pic: RefPicture;
  try {
    pic = pictureFor({ src, origin_px } as PointEnv, spec, "");
  } catch {
    return null;
  }
  const rec = pic.perspective as PerspRecord | undefined;
  if (pic.view === "perspective") {
    if (!rec?.basis) return null;
    const q = project(rec.basis, X as [number, number, number]);
    return q ? { px: q, pic: pic.name } : null;
  }
  if (!PLAIN.has(pic.view) || !pic.scale) return null;
  const m = pic.scale.metres_per_px;
  const stated = Array.isArray(origin_px) ? origin_px : origin_px?.[pic.name];
  const origin: V2 = stated ?? [pic.size_px[0] / 2, pic.size_px[1] / 2];
  const sx = pic.mirrored ? -1 : 1;
  const fr = SIDE_FRAME[pic.view as Side];
  const u = dot(X, fr.u as Vec3);
  const v = dot(X, fr.v as Vec3);
  return { px: [origin[0] + (sx * u) / m, origin[1] - v / m], pic: pic.name };
}

/** Where a ray meets the plane n.X = c (null when parallel or behind). */
function meetPlane(r: Ray, n: Vec3, c: number): Vec3 | null {
  const nd = dot(n, r.d);
  if (Math.abs(nd) < 1e-12) return null;
  const t = (c - dot(n, r.o)) / nd;
  return t > 0 ? add(r.o, r.d, t) : null;
}

/** Nearest hit of a ray on the triangles of the regions `keep` accepts. */
function hitRegions(
  m: RegionMesh,
  r: Ray,
  keep: (name: string) => boolean,
): Vec3 | null {
  const P = m.positions;
  const T = m.triangles;
  let best = Infinity;
  const L = Math.hypot(...r.d) || 1;
  const d: Vec3 = [r.d[0] / L, r.d[1] / L, r.d[2] / L];
  for (let t = 0; t < T.length / 3; t++) {
    if (!keep(m.regions[m.region[t]!]!.name)) continue;
    const v = (i: number): Vec3 => [
      P[T[t * 3 + i]! * 3]!,
      P[T[t * 3 + i]! * 3 + 1]!,
      P[T[t * 3 + i]! * 3 + 2]!,
    ];
    const a = v(0);
    const e1 = sub(v(1), a);
    const e2 = sub(v(2), a);
    const p = cross(d, e2);
    const det = dot(e1, p);
    if (Math.abs(det) < 1e-18) continue;
    const s = sub(r.o, a);
    const u = dot(s, p) / det;
    if (u < -1e-9 || u > 1 + 1e-9) continue;
    const q = cross(s, e1);
    const w = dot(d, q) / det;
    if (w < -1e-9 || u + w > 1 + 1e-9) continue;
    const k = dot(e2, q) / det;
    if (k > 1e-9 && k < best) best = k;
  }
  return best < Infinity ? add(r.o, d, best) : null;
}

/**
 * The piece of a face (`<base>` or `<base>#k`) whose triangles come nearest the ray (distance
 * from the ray's line to each triangle's edges); null when the face has none.
 */
function nearestPiece(m: RegionMesh, r: Ray, base: string): string | null {
  const P = m.positions;
  const T = m.triangles;
  const L = Math.hypot(...r.d) || 1;
  const d: Vec3 = [r.d[0] / L, r.d[1] / L, r.d[2] / L];
  const lineOff = (q: Vec3) => {
    const s = sub(q, r.o);
    return Math.hypot(...sub(s, scale3(d, dot(s, d))));
  };
  // a segment's nearest approach to the ray's line (sampled finely enough for a choice of piece)
  const segOff = (a: Vec3, b: Vec3) => {
    let k = Infinity;
    for (let i = 0; i <= 16; i++) {
      const w = i / 16;
      k = Math.min(
        k,
        lineOff([
          a[0] + (b[0] - a[0]) * w,
          a[1] + (b[1] - a[1]) * w,
          a[2] + (b[2] - a[2]) * w,
        ]),
      );
    }
    return k;
  };
  const off = (q: Vec3) => lineOff(q);
  let best = Infinity;
  let name: string | null = null;
  for (let t = 0; t < T.length / 3; t++) {
    const n = m.regions[m.region[t]!]!.name;
    if (n.replace(/#\d+$/, "") !== base) continue;
    const v = (i: number): Vec3 => [
      P[T[t * 3 + i]! * 3]!,
      P[T[t * 3 + i]! * 3 + 1]!,
      P[T[t * 3 + i]! * 3 + 2]!,
    ];
    const a = v(0);
    const b = v(1);
    const c = v(2);
    const mid: Vec3 = [
      (a[0] + b[0] + c[0]) / 3,
      (a[1] + b[1] + c[1]) / 3,
      (a[2] + b[2] + c[2]) / 3,
    ];
    const k = Math.min(off(mid), segOff(a, b), segOff(b, c), segOff(c, a));
    if (k < best) {
      best = k;
      name = n;
    }
  }
  return name;
}
const scale3 = (v: Vec3, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k];

/** A face's name and its part, from `on`. */
function faceOf(
  env: PointEnv,
  on: unknown,
  where: string,
): { name: string; part: Part } | null {
  let name: string | null = null;
  if (on === "face") {
    if (!env.face)
      throw new KernelError(
        "point.on",
        `${where}: on "face" means the step's own face, and this step names none.`,
        "",
        'name the face: on: "<step>:<face>"',
      );
    name = env.face;
  } else if (typeof on === "string" && on.includes(":")) name = on;
  else if (
    on &&
    typeof on === "object" &&
    typeof (on as Params).face === "string"
  )
    name = String((on as Params).face);
  if (!name) return null;
  const part = env.partWithFace(name);
  if (!part)
    throw new KernelError(
      "point.on",
      `${where}: no part built so far has a face "${name}".`,
      "",
      "name a face of an earlier step (the reply of that step lists its faces), or give on: { offset: <m> }",
    );
  return { name, part };
}

/**
 * The world point of a picture point. `notes` gets one line when the point was not met where
 * asked (an edge-on face, off the face's triangles).
 */
export function pictureWorld(
  env: PointEnv,
  spec: Params,
  where: string,
  notes: string[],
  px: V2 = spec.point as V2,
): Vec3 {
  const r = rayFor(env, spec, px, where);
  const on = spec.on ?? "centre";
  const label = `point (${px[0]}, ${px[1]}) px on "${r.pic}"`;
  const fail = (why: string, fix: string): never => {
    throw new KernelError("point.on", `${where}: ${label} ${why}`, "", fix);
  };
  // a plane square to the view
  if (
    on === "centre" ||
    (on && typeof on === "object" && typeof (on as Params).offset === "number")
  ) {
    const c = on === "centre" ? 0 : Number((on as Params).offset);
    const X = meetPlane(r, r.n, c);
    if (!X)
      fail(
        `does not meet the plane ${mm(c)} towards the viewer (behind the camera).`,
        "check the picture point and the offset",
      );
    return X!.map(r6) as Vec3;
  }
  // a body's side
  if (on && typeof on === "object" && typeof (on as Params).body === "string") {
    const step = String((on as Params).body);
    const part = env.partOf(step);
    if (!part)
      fail(
        `names body "${step}", which is not built before this step.`,
        "name a step that comes earlier (its id), or give on: { offset: <m> }",
      );
    const m = meshOf(env.cad, part!);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < m.positions.length; i += 3) {
      const s = dot(
        [m.positions[i]!, m.positions[i + 1]!, m.positions[i + 2]!],
        r.n,
      );
      lo = Math.min(lo, s);
      hi = Math.max(hi, s);
    }
    const side = String((on as Params).side ?? "near");
    const c = side === "far" ? lo : side === "centre" ? (lo + hi) / 2 : hi;
    const X = meetPlane(r, r.n, c);
    if (!X)
      fail(`does not meet the ${side} side of "${step}".`, "check the point");
    return X!.map(r6) as Vec3;
  }
  const f = faceOf(env, on, where);
  if (!f)
    return fail(
      `has on ${JSON.stringify(on)}, which is no plane, face or body side.`,
      'give on: "centre", { offset: <m> }, "<step>:<face>", "face" or { body: "<step>", side: "near" }',
    );
  const m = meshOf(env.cad, f.part);
  const geo = new Geometry(m);
  const base = f.name.replace(/#\d+$/, "");
  // a face in pieces named by its plain name: the ray meets any piece; the plane is the first's
  const hit = hitRegions(
    m,
    r,
    (n) => n === f.name || n.replace(/#\d+$/, "") === base,
  );
  if (hit) return hit.map(r6) as Vec3;
  // missed every piece: the plane of the piece nearest the ray (not the one the name picked,
  // which can change when a cut elsewhere makes another piece the largest)
  const piece = nearestPiece(m, r, base) ?? f.name;
  const info = geo.faceNames().includes(piece)
    ? geo.face(piece, where)
    : geo.face(f.name, where);
  const n = info.normal as Vec3;
  const centre = add(
    add(
      info.frame.origin as Vec3,
      info.frame.across as Vec3,
      (info.across[0] + info.across[1]) / 2,
    ),
    info.frame.up as Vec3,
    (info.up[0] + info.up[1]) / 2,
  );
  const Ld = Math.hypot(...r.d) || 1;
  // seen edge on, or nearly (under about 20 degrees) with the point off the face: the place
  // along the face from the picture, across it the face's middle (a grazing ray's crossing of the
  // plane says little across the face)
  const graze = Math.abs(dot(n, r.d)) / Ld;
  if (graze < 0.35) {
    const P0 = meetPlane(r, r.n, dot(centre, r.n));
    if (!P0) return fail(`does not reach face "${f.name}".`, "check the point");
    const X = add(P0!, n, -dot(sub(P0!, centre), n));
    notes.push(
      `${label}: the ${r.side} view sees face "${f.name}" ${graze < 0.08 ? "edge on" : `nearly edge on (${((Math.asin(Math.min(1, graze)) * 180) / Math.PI).toFixed(0)} degrees)`}, so the point fixes its place along the face; across it, it takes the face's middle (${fmtP(X)} m).`,
    );
    return X.map(r6) as Vec3;
  }
  const X = meetPlane(r, n, dot(centre, n));
  if (!X) return fail(`does not reach face "${f.name}".`, "check the point");
  notes.push(
    `${label} lies off face "${f.name}" in the picture; it was carried onto the face's plane at ${fmtP(X!)} m.`,
  );
  return X!.map(r6) as Vec3;
}

/** A length read on a picture: metres between the two points' places. */
function pictureSpan(
  env: PointEnv,
  spec: Params,
  where: string,
  notes: string[],
): number {
  const [a, b] = spec.span as [V2, V2];
  const A = pictureWorld(env, spec, where, notes, a);
  const B = pictureWorld(env, spec, where, notes, b);
  return r6(Math.hypot(...sub(A, B)));
}

/** World point to a plane's 2D metres (u, v as outlines are stated). */
const toPlane = (plane: PlaneName, X: Vec3): V2 => {
  const f = PLANES[plane];
  const v = cross(f.normal as Vec3, f.xDir as Vec3);
  return [r6(dot(X, f.xDir as Vec3)), r6(dot(X, v))];
};

const AXIS_PLANE: Record<string, PlaneName> = {
  x: "left",
  y: "top",
  z: "front",
};
const LOOP_KEYS = new Set(["start", "to", "through", "center", "centre"]);

/**
 * Params with every picture point and span replaced by numbers in the form the kind takes there.
 * Returns the params unchanged (same object) when none is used.
 */
export function resolvePicturePoints(
  kind: string,
  id: string,
  p: Params,
  env: PointEnv,
  notes: string[],
): Params {
  let used = 0;
  const where = `${kind} "${id}"`;
  // a turned body's stations read on its near surface (or with a shared view and on)
  if (kind === "turned" && p.stations !== undefined)
    p = nearStations(
      {
        ray: (spec, px) => rayFor(env, spec, px, where),
        world: (spec) => pictureWorld(env, spec, where, []),
        span: (spec) => pictureSpan(env, spec, where, []),
        isPoint: isPicturePoint,
        isSpan: isPictureSpan,
        pixel: (spec, X) =>
          env.src
            ? (pictureOfWorld(env.src, spec, X, env.origin_px)?.px ?? null)
            : null,
      },
      p,
      where,
      notes,
    );
  const along = typeof p.along === "string" ? (p.along as string) : null;
  const profilePlane = (p.plane as PlaneName | undefined) ?? "left";
  const walk = (v: unknown, path: string[]): unknown => {
    if (isPictureSpan(v)) {
      used++;
      return pictureSpan(env, v, where, notes);
    }
    if (isPicturePoint(v)) {
      used++;
      const X = pictureWorld(env, v, where, notes);
      const key = path[path.length - 1] ?? "";
      const inStations = path.includes("stations");
      if (kind === "body" && inStations && key === "at") {
        if (!along || !AXIS_PLANE[along])
          throw new KernelError(
            "point.station",
            `${where}: a station placed by a picture point needs along: "x", "y" or "z".`,
            "",
            "give the station's at in metres along the spine",
          );
        return r6(dot(X, PLANES[AXIS_PLANE[along]!].normal as Vec3));
      }
      if (kind === "body" && inStations && LOOP_KEYS.has(key))
        return along && AXIS_PLANE[along] ? toPlane(AXIS_PLANE[along]!, X) : X;
      if ((kind === "profile" || kind === "stack") && LOOP_KEYS.has(key))
        return toPlane(
          kind === "stack"
            ? ((findBlockPlane(p, path) ?? "left") as PlaneName)
            : profilePlane,
          X,
        );
      if (
        kind === "pattern" &&
        (key === "first" || key === "last" || path.includes("refs"))
      )
        return { world: X };
      // a corner of a feature's drawn outline: a world point the feature turns into its face's
      // metres (its place, when not stated, the corners' middle)
      if (
        path.includes("outline") &&
        !path.includes("holes") &&
        LOOP_KEYS.has(key)
      )
        return { world: X };
      if (path.includes("outline") || path.includes("holes"))
        throw new KernelError(
          "point.outline",
          `${where}: a picture point inside a feature's outline is not taken (the outline is in the face's own metres).`,
          "",
          "give the outline's sizes as spans ({ span: [[x0, y0], [x1, y1]], view, on }) and its place as at: { point, view, on }",
        );
      if (key === "at" && path.length === 1)
        return [{ rel: "offset_from", point: X, by: [0, 0] }];
      return X;
    }
    if (Array.isArray(v)) {
      let changed = false;
      const out = v.map((x, k) => {
        const y = walk(x, [...path, String(k)]);
        if (y !== x) changed = true;
        return y;
      });
      return changed ? out : v;
    }
    if (v && typeof v === "object") {
      let changed = false;
      const out: Params = {};
      for (const [k, x] of Object.entries(v as Params)) {
        const y = walk(x, [...path, k]);
        if (y !== x) changed = true;
        out[k] = y;
      }
      return changed ? out : v;
    }
    return v;
  };
  const out = walk(p, []) as Params;
  if (used)
    notes.push(
      `${used} picture point(s) or span(s) carried through their picture onto the stated planes or faces`,
    );
  return out;
}

function findBlockPlane(p: Params, path: string[]): string | undefined {
  const k = path.indexOf("blocks");
  if (k < 0) return undefined;
  const b = (p.blocks as Params[] | undefined)?.[Number(path[k + 1])];
  return b?.plane as string | undefined;
}

// Relations: a part is placed by how it relates to named faces, edges and other parts. Each
// relation is a small record; `place` resolves them against the present geometry into a
// position, a turn and a size, with a mirrored twin by default. Nothing here is stored as a
// coordinate: the records are stored, and resolved again on every rebuild.

import { sideOf, swapSide } from "../kernel/mesh/mirror.ts";
import type { DirectionWord, Vec3 } from "./frame.ts";
import {
  add,
  describeDirection,
  DIRECTION_WORDS,
  dot,
  eulerXYZ,
  fmtM,
  placementLine,
  scale,
  sub,
} from "./frame.ts";
import { PlaceError } from "./errors.ts";
import type { FaceInfo, Geometry } from "./geometry.ts";
import { nearestNames, pointTriangle } from "./geometry.ts";

export type Dim = "width" | "height" | "depth";

/** The relations, each a plain JSON record stored in the recipe. */
export type Relation =
  /** In a pocket (a cut's `wall.*` and `floor` faces): centred in its opening, base `depth` below its mouth (default: on the floor). */
  | { rel: "seated_in"; pocket: string; depth?: number }
  /** Top in the plane of a face. */
  | { rel: "flush_with"; face: string }
  /** Top `by` metres out from a face; without `by` it rests on the face. */
  | { rel: "proud_of"; face: string; by?: number }
  /** Centred on a face, midway along an edge, or midway between two facing faces. */
  | {
      rel: "centred_on";
      face?: string;
      edge?: string;
      between?: [string, string];
    }
  /** Its nearest side `by` metres in from an edge, inside the face. */
  | { rel: "inset_from"; edge: string; by: number }
  /** One size taken from a face (width, height), an edge (length) or another part. */
  | { rel: "same_size_as"; dim: Dim; of: string; its?: Dim | "length" }
  /** Along an edge at a fraction `at` (0..1) or `distance` metres; `count` copies, `spacing` metres apart. */
  | {
      rel: "along";
      edge: string;
      at?: number;
      distance?: number;
      count?: number;
      spacing?: number;
    }
  /** Its width runs along a world direction, an edge, or another part's width. */
  | {
      rel: "aligned_to";
      axis?: DirectionWord | "x" | "y" | "z";
      edge?: string;
      part?: string;
    }
  /** `by` metres from a neighbour (a face, a cut's faces, or a placed part), on the stated side. */
  | { rel: "gap_to"; neighbour: string; by: number; side: DirectionWord }
  /**
   * Its centre `by: [across, up]` metres from a reference, in the host face's frame words:
   * a face's centre, a placed part's centre, or a point [x, y, z].
   */
  | {
      rel: "offset_from";
      face?: string;
      part?: string;
      point?: Vec3;
      by: [number, number];
    };

export const RELATION_NAMES = [
  "seated_in",
  "flush_with",
  "proud_of",
  "centred_on",
  "inset_from",
  "same_size_as",
  "along",
  "aligned_to",
  "gap_to",
  "offset_from",
] as const;

export interface PlaceSpec {
  /** Name of the placed part; a twin gets the mirrored name. */
  name: string;
  /** Width, height, depth in metres; a null is taken from a same_size_as relation. */
  size?: [number | null, number | null, number | null];
  relations: Relation[];
  /** No mirrored twin. */
  one_side?: boolean;
  /** "x" (default): mirrored across X = 0; "none": no symmetry plane. */
  symmetry?: "x" | "none";
}

/** One resolved part. */
export interface Placed {
  name: string;
  centre: Vec3;
  size: Vec3;
  /** Local X (width), Y (height), Z (depth, the top's direction) in world. */
  axes: [Vec3, Vec3, Vec3];
  /** Degrees XYZ. */
  rotation: Vec3;
  /** The relations that produced it, as text. */
  by: string[];
  /** Set on a mirrored twin: the name of the part it mirrors. */
  twinOf?: string;
  /** Regions it touches (within 0.05 mm) and the nearest one it clears. */
  touches: string[];
  clears: { name: string; gap: number } | null;
  /** How deep it sinks into the parent (sampled), and the nearest region there; null when it does not. */
  sinks?: { name: string; depth: number } | null;
}

export interface PlaceResult {
  parts: Placed[];
  /** First line: count and relations; then one line per part. */
  text: string;
}

const TOL = 1e-6; // metres
const TOUCH = 5e-5; // metres

/** The relation as short text, for replies and errors. */
export function relText(r: Relation): string {
  const b = (x: number | undefined) => (x === undefined ? "" : ` ${fmtM(x)} m`);
  switch (r.rel) {
    case "seated_in":
      return `seated_in ${r.pocket}${r.depth === undefined ? "" : ` to${b(r.depth)}`}`;
    case "flush_with":
      return `flush_with ${r.face}`;
    case "proud_of":
      return r.by === undefined
        ? `proud_of ${r.face} (rests on it)`
        : `proud_of ${r.face} by${b(r.by)}`;
    case "centred_on":
      return `centred_on ${r.face ?? r.edge ?? (r.between ?? []).join(" and ")}`;
    case "inset_from":
      return `inset_from ${r.edge} by${b(r.by)}`;
    case "same_size_as":
      return `same_size_as ${r.of} (${r.dim}${r.its && r.its !== r.dim ? ` = its ${r.its}` : ""})`;
    case "along": {
      const where =
        r.distance !== undefined
          ? ` at${b(r.distance)}`
          : r.at !== undefined
            ? ` at ${r.at}`
            : "";
      const row =
        (r.count ? ` x${r.count}` : "") +
        (r.spacing !== undefined ? `, spacing${b(r.spacing)}` : "");
      return `along ${r.edge}${where}${row}`;
    }
    case "aligned_to":
      return `aligned_to ${r.axis ?? r.edge ?? r.part}`;
    case "gap_to":
      return `gap_to ${r.neighbour} by${b(r.by)} on its ${r.side}`;
    case "offset_from": {
      const from =
        r.face ?? r.part ?? `(${(r.point ?? []).map(fmtM).join(", ")})`;
      return `offset_from ${from} by (${(r.by ?? []).map(fmtM).join(", ")}) m`;
    }
  }
}

const isNum = (x: unknown): x is number =>
  typeof x === "number" && Number.isFinite(x);

function checkRelation(r: Relation): void {
  const bad = (what: string, retry: string) =>
    new PlaceError(
      "place.relation",
      `Relation ${JSON.stringify(r)}: ${what}.`,
      "",
      retry,
    );
  if (!r || !RELATION_NAMES.includes(r.rel as never))
    throw bad(
      "unknown relation",
      `use one of ${RELATION_NAMES.join(", ")} as rel`,
    );
  const need = (key: string, kind: "string" | "number") => {
    const v = (r as Record<string, unknown>)[key];
    if (kind === "string" ? typeof v !== "string" || !v : !isNum(v))
      throw bad(
        `${key} is missing or not a ${kind}`,
        `give ${key} as a ${kind === "number" ? "number of metres" : "name"}`,
      );
  };
  const opt = (key: string) => {
    const v = (r as Record<string, unknown>)[key];
    if (v !== undefined && !isNum(v))
      throw bad(
        `${key} is not a number`,
        `give ${key} in metres or leave it out`,
      );
  };
  switch (r.rel) {
    case "seated_in":
      need("pocket", "string");
      opt("depth");
      break;
    case "flush_with":
      need("face", "string");
      break;
    case "proud_of":
      need("face", "string");
      opt("by");
      break;
    case "centred_on": {
      const n = [r.face, r.edge, r.between].filter((x) => x !== undefined);
      if (n.length !== 1)
        throw bad(
          "needs exactly one of face, edge, between",
          'write {rel:"centred_on", face:"<name>"}',
        );
      if (r.between && (!Array.isArray(r.between) || r.between.length !== 2))
        throw bad(
          "between needs two face names",
          "give between: [faceA, faceB]",
        );
      break;
    }
    case "inset_from":
      need("edge", "string");
      need("by", "number");
      break;
    case "same_size_as":
      need("of", "string");
      if (!["width", "height", "depth"].includes(r.dim))
        throw bad("dim must be width, height or depth", 'give dim: "width"');
      break;
    case "along":
      need("edge", "string");
      opt("at");
      opt("distance");
      opt("spacing");
      if (r.count !== undefined && (!Number.isInteger(r.count) || r.count < 1))
        throw bad(
          "count must be a whole number of at least 1",
          "give count: 3",
        );
      if (r.spacing !== undefined && r.spacing <= 0)
        throw bad("spacing must be more than 0", "give spacing in metres");
      break;
    case "aligned_to": {
      const n = [r.axis, r.edge, r.part].filter((x) => x !== undefined);
      if (n.length !== 1)
        throw bad(
          "needs exactly one of axis, edge, part",
          'write {rel:"aligned_to", axis:"front"}',
        );
      break;
    }
    case "gap_to":
      need("neighbour", "string");
      need("by", "number");
      if (!(r.side in DIRECTION_WORDS))
        throw bad(
          "side must be left, right, up, down, front or back",
          'say on which side of the neighbour it sits, for example side: "front"',
        );
      break;
    case "offset_from": {
      const n = [r.face, r.part, r.point].filter((x) => x !== undefined);
      if (n.length !== 1)
        throw bad(
          "needs exactly one of face, part, point",
          'write {rel:"offset_from", face:"<face>", by:[0.01, 0]}',
        );
      if (
        r.point !== undefined &&
        !(
          Array.isArray(r.point) &&
          r.point.length === 3 &&
          r.point.every(isNum)
        )
      )
        throw bad(
          "point must be [x, y, z] in metres",
          "give point: [0, 0.05, 0.1]",
        );
      if (!(Array.isArray(r.by) && r.by.length === 2 && r.by.every(isNum)))
        throw bad(
          "by must be [across, up] in metres",
          "give by: [0.01, -0.005] (across and up of the host face)",
        );
      break;
    }
  }
}

/** A linear condition in the face plane: dot(dir, p) = value (p in across, up). */
interface Cond {
  dir: [number, number];
  value: number;
  label: string;
}

/** Box surface sample points (5 x 5 per side) of a placed part. */
export function boxPoints(p: {
  centre: Vec3;
  size: Vec3;
  axes: [Vec3, Vec3, Vec3];
}): Vec3[] {
  const out: Vec3[] = [];
  const g = [-1, -0.5, 0, 0.5, 1];
  for (let ax = 0; ax < 3; ax++)
    for (const s of [-1, 1])
      for (const i of g)
        for (const j of g) {
          const k = [0, 0, 0];
          k[ax] = s;
          k[(ax + 1) % 3] = i;
          k[(ax + 2) % 3] = j;
          let q = p.centre;
          for (let a = 0; a < 3; a++)
            q = add(q, scale(p.axes[a]!, (k[a]! * p.size[a]!) / 2));
          out.push(q);
        }
  return out;
}

/** The 12 triangles of a placed part's box. */
export function boxTriangles(p: {
  centre: Vec3;
  size: Vec3;
  axes: [Vec3, Vec3, Vec3];
}): [Vec3, Vec3, Vec3][] {
  const c = (sx: number, sy: number, sz: number): Vec3 => {
    let q = p.centre;
    const s = [sx, sy, sz];
    for (let a = 0; a < 3; a++)
      q = add(q, scale(p.axes[a]!, (s[a]! * p.size[a]!) / 2));
    return q;
  };
  const v = [
    c(-1, -1, -1),
    c(1, -1, -1),
    c(1, 1, -1),
    c(-1, 1, -1),
    c(-1, -1, 1),
    c(1, -1, 1),
    c(1, 1, 1),
    c(-1, 1, 1),
  ];
  const q = [
    [0, 3, 2, 1],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [2, 3, 7, 6],
    [1, 2, 6, 5],
    [0, 4, 7, 3],
  ];
  return q.flatMap(([a, b, cc, d]) => [
    [v[a!]!, v[b!]!, v[cc!]!] as [Vec3, Vec3, Vec3],
    [v[a!]!, v[cc!]!, v[d!]!] as [Vec3, Vec3, Vec3],
  ]);
}

/** Smallest distance between two placed parts' boxes (sampled), metres. */
export function partGap(a: Placed, b: Placed): number {
  const tb = boxTriangles(b);
  const ta = boxTriangles(a);
  let best = Infinity;
  for (const p of boxPoints(a))
    for (const t of tb) best = Math.min(best, pointTriangle(p, ...t));
  for (const p of boxPoints(b))
    for (const t of ta) best = Math.min(best, pointTriangle(p, ...t));
  return best;
}

/** Resolves a placement against the parent's geometry and earlier placed parts. */
export function place(
  geo: Geometry,
  spec: PlaceSpec,
  others: Placed[] = [],
): PlaceResult {
  if (!spec || typeof spec.name !== "string" || !spec.name)
    throw new PlaceError(
      "place.relation",
      "A placement needs a name.",
      "",
      'give name: "<part name>"',
    );
  if (!Array.isArray(spec.relations) || !spec.relations.length)
    throw new PlaceError(
      "place.missing",
      `${spec.name}: no relations.`,
      "",
      'give relations, for example [{rel:"proud_of", face:"<face>"}, {rel:"centred_on", face:"<face>"}]',
    );
  for (const r of spec.relations) checkRelation(r);
  const rels = spec.relations;
  const name = spec.name;
  const otherByName = (n: string) => others.find((o) => o.name === n);

  // ---------- host face ----------
  interface HostCand {
    label: string;
    face: FaceInfo;
  }
  const hosts: HostCand[] = [];
  for (const r of rels) {
    if (r.rel === "seated_in") {
      const floor = `${r.pocket}:floor`;
      if (!geo.hasFace(floor)) {
        const pockets = [
          ...new Set(
            geo
              .faceNames()
              .filter((n) => n.endsWith(":floor") || /:floor#\d+$/.test(n))
              .map((n) => n.split(":")[0]!),
          ),
        ];
        throw new PlaceError(
          "place.name",
          `${name}: seated_in "${r.pocket}": no pocket has that name.`,
          `pockets: ${pockets.length ? nearestNames(r.pocket, pockets).join(", ") : "none on this body"}`,
          "name the cut whose faces are <cut>:floor and <cut>:wall.*",
        );
      }
      hosts.push({ label: relText(r), face: geo.face(floor, relText(r)) });
    } else if (r.rel === "flush_with" || r.rel === "proud_of")
      hosts.push({ label: relText(r), face: geo.face(r.face, relText(r)) });
  }
  if (!hosts.length)
    throw new PlaceError(
      "place.missing",
      `${name}: no face to sit on; the height above a face is unknown.`,
      "",
      'add {rel:"proud_of", face:"<face>"} (rests on it), flush_with {face} or seated_in {pocket}',
    );
  const host = hosts[0]!;
  const F = host.face.frame;
  const O = F.origin;
  for (const h of hosts.slice(1))
    if (Math.abs(dot(h.face.normal, F.normal)) < 0.9999)
      throw new PlaceError(
        "place.contradiction",
        `${name}: "${host.label}" and "${h.label}" name faces that are not parallel.`,
        `normals ${describeDirection(F.normal)} and ${describeDirection(h.face.normal)}`,
        `drop one of them`,
      );
  const to2 = (p: Vec3): [number, number] => {
    const d = sub(p, O);
    return [dot(d, F.across), dot(d, F.up)];
  };
  const dir2 = (d: Vec3): [number, number] | null => {
    const v: [number, number] = [dot(d, F.across), dot(d, F.up)];
    const l = Math.hypot(v[0], v[1]);
    return l < 1e-6 ? null : [v[0] / l, v[1] / l];
  };
  const dir3 = (d: [number, number]): Vec3 =>
    add(scale(F.across, d[0]), scale(F.up, d[1]));

  // ---------- size ----------
  const size: (number | null)[] = [...(spec.size ?? [null, null, null])];
  const sizeFrom: (string | null)[] = size.map((s) =>
    s === null ? null : "size",
  );
  const DIMS: Dim[] = ["width", "height", "depth"];
  for (const r of rels) {
    if (r.rel !== "same_size_as") continue;
    const k = DIMS.indexOf(r.dim);
    const its = r.its ?? r.dim;
    let v: number;
    const o = otherByName(r.of);
    if (o) {
      if (its === "length")
        throw new PlaceError(
          "place.relation",
          `${name}: ${relText(r)}: a part has width, height and depth, not length.`,
          "",
          'give its: "width", "height" or "depth"',
        );
      v = o.size[DIMS.indexOf(its)]!;
    } else if (r.of.includes("|")) {
      v = geo.edge(r.of, relText(r)).length;
    } else if (geo.hasFace(r.of) || !others.length) {
      const f = geo.face(r.of, relText(r));
      if (its === "depth" || its === "length")
        throw new PlaceError(
          "place.relation",
          `${name}: ${relText(r)}: a face has width and height only.`,
          `${f.name} is ${fmtM(f.width)} m wide, ${fmtM(f.height)} m high`,
          'give its: "width" or "height"',
        );
      v = its === "width" ? f.width : f.height;
    } else
      throw new PlaceError(
        "place.name",
        `${name}: ${relText(r)}: nothing is named "${r.of}".`,
        `nearest: ${nearestNames(r.of, [...others.map((x) => x.name), ...geo.faceNames()]).join(", ")}`,
        "name a face, an edge faceA|faceB or a placed part",
      );
    if (sizeFrom[k] !== null && Math.abs(size[k]! - v) > TOL)
      throw new PlaceError(
        "place.contradiction",
        `${name}: ${r.dim} is set twice: by ${sizeFrom[k]} (${fmtM(size[k]!)} m) and by ${relText(r)} (${fmtM(v)} m).`,
        "",
        `drop one of them`,
      );
    size[k] = v;
    sizeFrom[k] = relText(r);
  }
  for (let k = 0; k < 3; k++)
    if (size[k] === null || !(size[k]! > 0))
      throw new PlaceError(
        "place.missing",
        `${name}: its ${DIMS[k]} is unknown.`,
        "",
        `give size [width, height, depth] in metres, or add {rel:"same_size_as", dim:"${DIMS[k]}", of:"<face or part>"}`,
      );
  const [w, h, d] = size as [number, number, number];

  // ---------- turn in the face ----------
  let theta: number | null = null;
  let thetaBy = "";
  for (const r of rels) {
    if (r.rel !== "aligned_to") continue;
    let dir: Vec3;
    if (r.axis) {
      const axisWord =
        r.axis === "x"
          ? "left"
          : r.axis === "y"
            ? "up"
            : r.axis === "z"
              ? "front"
              : r.axis;
      const v = DIRECTION_WORDS[axisWord as DirectionWord] as Vec3 | undefined;
      if (!v)
        throw new PlaceError(
          "place.relation",
          `${name}: ${relText(r)}: unknown axis.`,
          "",
          "use x, y, z or left, right, up, down, front, back",
        );
      dir = v;
    } else if (r.edge) dir = geo.edge(r.edge, relText(r)).direction;
    else {
      const o = otherByName(r.part!);
      if (!o)
        throw new PlaceError(
          "place.name",
          `${name}: ${relText(r)}: no placed part is named "${r.part}".`,
          `placed parts: ${
            others.length
              ? nearestNames(
                  r.part!,
                  others.map((x) => x.name),
                ).join(", ")
              : "none"
          }`,
          "place that part first, or align to an axis or edge",
        );
      dir = o.axes[0];
    }
    const v = dir2(dir);
    if (!v)
      throw new PlaceError(
        "place.relation",
        `${name}: ${relText(r)} runs along the normal of ${host.face.name}; nothing to turn to in the face.`,
        "",
        "align to a direction that lies in the face",
      );
    let t = Math.atan2(v[1], v[0]);
    // keep the part upright: a turn in (-90, 90] degrees
    if (t > Math.PI / 2 + 1e-9) t -= Math.PI;
    if (t <= -Math.PI / 2 + 1e-9) t += Math.PI;
    if (theta !== null && Math.abs(Math.sin(t - theta)) > 1e-6)
      throw new PlaceError(
        "place.contradiction",
        `${name}: "${thetaBy}" and "${relText(r)}" turn it differently by ${((Math.abs(t - theta) * 180) / Math.PI).toFixed(1)} deg.`,
        "",
        "drop one of them",
      );
    theta = t;
    thetaBy = relText(r);
  }
  const th = theta ?? 0;
  const ax = add(scale(F.across, Math.cos(th)), scale(F.up, Math.sin(th)));
  const ay = add(scale(F.across, -Math.sin(th)), scale(F.up, Math.cos(th)));
  const az = F.normal;
  const half = (v: Vec3) =>
    (Math.abs(dot(ax, v)) * w +
      Math.abs(dot(ay, v)) * h +
      Math.abs(dot(az, v)) * d) /
    2;

  // ---------- height along the normal (base above the host plane) ----------
  let base: number | null = null;
  let baseBy = "";
  const setBase = (v: number, label: string) => {
    if (base !== null && Math.abs(base - v) > TOL)
      throw new PlaceError(
        "place.contradiction",
        `${name}: "${baseBy}" and "${label}" put its base at different heights, ${fmtM(Math.abs(base - v))} m apart along ${describeDirection(F.normal)}.`,
        "",
        `drop one of them`,
      );
    base = v;
    baseBy = label;
  };
  const conds: Cond[] = [];
  const offN = (f: FaceInfo) => dot(sub(f.frame.origin, O), F.normal);
  let rowRel: Extract<Relation, { rel: "along" }> | null = null;

  for (const r of rels) {
    const label = relText(r);
    switch (r.rel) {
      case "seated_in": {
        const floor = geo.face(`${r.pocket}:floor`, label);
        const walls = geo.facesStarting(`${r.pocket}:wall`);
        const pts = geo.facePoints(walls.length ? walls : [floor.name], label);
        let lo: [number, number] = [Infinity, Infinity];
        let hi: [number, number] = [-Infinity, -Infinity];
        let top = 0;
        for (const p of pts) {
          const q = to2(p);
          lo = [Math.min(lo[0], q[0]), Math.min(lo[1], q[1])];
          hi = [Math.max(hi[0], q[0]), Math.max(hi[1], q[1])];
          top = Math.max(top, dot(sub(p, O), F.normal) - offN(floor));
        }
        const depth = r.depth ?? top;
        if (depth > top + TOL)
          throw new PlaceError(
            "place.fit",
            `${name}: ${label}: the pocket is ${fmtM(top)} m deep; the part would go ${fmtM(depth - top)} m deeper than its floor.`,
            `floor ${floor.name}`,
            `give depth at most ${fmtM(top)}`,
          );
        setBase(offN(floor) + top - depth, label);
        const width = hi[0] - lo[0];
        const height = hi[1] - lo[1];
        const needA = 2 * half(F.across);
        const needU = 2 * half(F.up);
        const over: string[] = [];
        if (needA > width + TOL)
          over.push(
            `${fmtM(needA - width)} m along ${describeDirection(F.across)} (part ${fmtM(needA)}, pocket ${fmtM(width)})`,
          );
        if (needU > height + TOL)
          over.push(
            `${fmtM(needU - height)} m along ${describeDirection(F.up)} (part ${fmtM(needU)}, pocket ${fmtM(height)})`,
          );
        if (over.length)
          throw new PlaceError(
            "place.fit",
            `${name} does not fit pocket "${r.pocket}": larger by ${over.join(" and ")}.`,
            `opening centre ${fmtM((lo[0] + hi[0]) / 2)}, ${fmtM((lo[1] + hi[1]) / 2)} m in ${floor.name}`,
            `make the part at most ${fmtM(width)} x ${fmtM(height)} m across x up, or seat it in a larger pocket`,
          );
        conds.push({ dir: [1, 0], value: (lo[0] + hi[0]) / 2, label });
        conds.push({ dir: [0, 1], value: (lo[1] + hi[1]) / 2, label });
        break;
      }
      case "flush_with":
        setBase(offN(geo.face(r.face, label)) - d, label);
        break;
      case "proud_of": {
        const off = offN(geo.face(r.face, label));
        setBase(r.by === undefined ? off : off + r.by - d, label);
        break;
      }
      case "centred_on": {
        if (r.face) {
          const f = geo.face(r.face, label);
          const c = to2(f.frame.origin);
          if (Math.abs(dot(f.normal, F.normal)) > 0.9999) {
            conds.push({ dir: [1, 0], value: c[0], label });
            conds.push({ dir: [0, 1], value: c[1], label });
          } else {
            let any = false;
            for (const [k, axis] of [F.across, F.up].entries())
              if (Math.abs(dot(axis, f.normal)) < 0.5) {
                any = true;
                conds.push({
                  dir: k === 0 ? [1, 0] : [0, 1],
                  value: c[k]!,
                  label,
                });
              }
            if (!any)
              throw new PlaceError(
                "place.relation",
                `${name}: ${label}: that face stands across ${host.face.name}; its centre gives no position in it.`,
                "",
                "use centred_on {between: [faceA, faceB]} for two facing faces, or centred_on {edge}",
              );
          }
        } else if (r.edge) {
          const e = geo.edge(r.edge, label);
          const t = dir2(e.direction);
          if (!t)
            throw new PlaceError(
              "place.relation",
              `${name}: ${label}: the edge runs along the normal of ${host.face.name}.`,
              "",
              "name an edge that lies along the face",
            );
          const mid = to2(e.at(e.length / 2).point);
          conds.push({ dir: t, value: t[0] * mid[0] + t[1] * mid[1], label });
        } else {
          const [f1, f2] = r.between!.map((n) => geo.face(n, label)) as [
            FaceInfo,
            FaceInfo,
          ];
          if (Math.abs(dot(f1.normal, f2.normal)) < 0.9999)
            throw new PlaceError(
              "place.relation",
              `${name}: ${label}: the two faces are not parallel.`,
              `normals ${describeDirection(f1.normal)} and ${describeDirection(f2.normal)}`,
              "name two faces that face each other",
            );
          if (Math.abs(dot(f1.normal, F.normal)) > 0.9999) {
            setBase((offN(f1) + offN(f2)) / 2 - d / 2, label);
          } else {
            const t = dir2(f1.normal)!;
            const v3 = dir3(t);
            const m =
              (dot(sub(f1.frame.origin, O), v3) +
                dot(sub(f2.frame.origin, O), v3)) /
              2;
            conds.push({ dir: t, value: m, label });
          }
        }
        break;
      }
      case "inset_from": {
        const e = geo.edge(r.edge, label);
        const t = dir2(e.direction);
        if (!t)
          throw new PlaceError(
            "place.relation",
            `${name}: ${label}: the edge runs along the normal of ${host.face.name}.`,
            "",
            "name an edge that lies along the face",
          );
        const p0 = to2(e.at(e.length / 2).point);
        let m: [number, number] = [-t[1], t[0]];
        // inward: towards the host face's centre (the frame origin)
        if (m[0] * -p0[0] + m[1] * -p0[1] < 0) m = [-m[0], -m[1]];
        conds.push({
          dir: m,
          value: m[0] * p0[0] + m[1] * p0[1] + r.by + half(dir3(m)),
          label,
        });
        break;
      }
      case "along":
        if (rowRel)
          throw new PlaceError(
            "place.contradiction",
            `${name}: two along relations ("${relText(rowRel)}" and "${label}").`,
            "",
            "keep one along; place a second row as its own part",
          );
        rowRel = r;
        break;
      case "gap_to": {
        const dw = DIRECTION_WORDS[r.side] as Vec3;
        const t = dir2(dw);
        if (!t)
          throw new PlaceError(
            "place.relation",
            `${name}: ${label}: ${r.side} is the normal of ${host.face.name}; a gap in the face needs a side that lies in it.`,
            "",
            "choose a side along the face",
          );
        const v3 = dir3(t);
        let pts: Vec3[];
        const o = otherByName(r.neighbour);
        if (o) pts = boxPoints(o);
        else if (geo.hasFace(r.neighbour))
          pts = geo.facePoints([r.neighbour], label);
        else {
          const fs = geo.facesStarting(`${r.neighbour}:`);
          if (!fs.length)
            throw new PlaceError(
              "place.name",
              `${name}: ${label}: nothing is named "${r.neighbour}".`,
              `nearest: ${nearestNames(r.neighbour, [...others.map((x) => x.name), ...geo.faceNames()]).join(", ")}`,
              "name a face, a cut (its faces) or a placed part",
            );
          pts = geo.facePoints(fs, label);
        }
        let far = -Infinity;
        for (const p of pts) far = Math.max(far, dot(sub(p, O), v3));
        conds.push({ dir: t, value: far + r.by + half(v3), label });
        break;
      }
      case "offset_from": {
        let ref: Vec3;
        if (r.point) ref = r.point;
        else if (r.part !== undefined) {
          const o = otherByName(r.part);
          if (!o)
            throw new PlaceError(
              "place.name",
              `${name}: ${label}: no placed part is named "${r.part}".`,
              `placed parts: ${
                others.length
                  ? nearestNames(
                      r.part,
                      others.map((x) => x.name),
                    ).join(", ")
                  : "none"
              }`,
              "place that part first, or offset from a face or a point",
            );
          ref = o.centre;
        } else ref = geo.face(r.face!, label).frame.origin;
        const c = to2(ref);
        conds.push({ dir: [1, 0], value: c[0] + r.by[0], label });
        conds.push({ dir: [0, 1], value: c[1] + r.by[1], label });
        break;
      }
      default:
        break;
    }
  }
  if (base === null)
    throw new PlaceError(
      "place.missing",
      `${name}: its height above ${host.face.name} is unknown.`,
      "",
      "add proud_of {face} or flush_with {face}",
    );

  // ---------- rows ----------
  const stations: { s: number; label: string }[] = [];
  let edgeRow: ReturnType<Geometry["edge"]> | null = null;
  if (rowRel) {
    const r = rowRel;
    const label = relText(r);
    const e = geo.edge(r.edge, label);
    edgeRow = e;
    if (!dir2(e.direction))
      throw new PlaceError(
        "place.relation",
        `${name}: ${label}: the edge runs along the normal of ${host.face.name}.`,
        "",
        "name an edge that lies along the face",
      );
    const L = e.length;
    if (r.at !== undefined && r.distance !== undefined)
      throw new PlaceError(
        "place.contradiction",
        `${name}: ${label}: both at and distance are given.`,
        "",
        "drop one of them",
      );
    const centre = r.distance !== undefined ? r.distance : (r.at ?? 0.5) * L;
    let n = r.count ?? 1;
    if (r.spacing !== undefined && r.count === undefined)
      n = Math.max(1, Math.floor(L / r.spacing + 1e-9));
    if (
      r.spacing === undefined &&
      r.count !== undefined &&
      r.at === undefined &&
      r.distance === undefined
    ) {
      for (let i = 0; i < n; i++)
        stations.push({ s: (L * (i + 0.5)) / n, label });
    } else {
      const sp = r.spacing ?? 0;
      for (let i = 0; i < n; i++)
        stations.push({ s: centre + (i - (n - 1) / 2) * sp, label });
    }
    const first = stations[0]!.s,
      last = stations[stations.length - 1]!.s;
    if (first < -TOL || last > L + TOL)
      throw new PlaceError(
        "place.fit",
        `${name}: ${label}: the row runs ${fmtM(Math.max(-first, last - L))} m past the end of the edge (edge ${fmtM(L)} m).`,
        "",
        `use spacing at most ${fmtM(n > 1 ? L / (n - 1) : L)} m or fewer copies`,
      );
  }

  // ---------- solve the face position, per copy ----------
  const solve = (all: Cond[]): [number, number] => {
    if (!all.length)
      throw new PlaceError(
        "place.missing",
        `${name}: its position in ${host.face.name} is unknown along ${describeDirection(F.across)} and ${describeDirection(F.up)}.`,
        "",
        "add centred_on {face}, or along {edge} with inset_from {edge, by}, or gap_to {neighbour, side, by}",
      );
    const c1 = all[0]!;
    const c2 = all.find(
      (c) => Math.abs(c1.dir[0] * c.dir[1] - c1.dir[1] * c.dir[0]) > 1e-3,
    );
    if (!c2) {
      const free = dir3([-c1.dir[1], c1.dir[0]]);
      throw new PlaceError(
        "place.missing",
        `${name}: "${c1.label}" fixes it along ${describeDirection(dir3(c1.dir))} only; its position along ${describeDirection(free)} is unknown.`,
        "",
        "add centred_on {face}, inset_from {edge, by} or gap_to {neighbour, side, by} for that direction",
      );
    }
    const det = c1.dir[0] * c2.dir[1] - c1.dir[1] * c2.dir[0];
    const p: [number, number] = [
      (c1.value * c2.dir[1] - c2.value * c1.dir[1]) / det,
      (c1.dir[0] * c2.value - c2.dir[0] * c1.value) / det,
    ];
    // every condition's miss; the largest names the disagreement, with each direction in which
    // the same relation misses (a point 9 mm off along X is said as 9 mm along X)
    const misses = all
      .map((c) => ({ c, miss: c.dir[0] * p[0] + c.dir[1] * p[1] - c.value }))
      .filter((m) => Math.abs(m.miss) > TOL);
    if (misses.length) {
      const worst = misses.reduce((a, b) =>
        Math.abs(b.miss) > Math.abs(a.miss) ? b : a,
      );
      const c = worst.c;
      const other =
        Math.abs(c.dir[0] * c1.dir[1] - c.dir[1] * c1.dir[0]) < 1e-3 ? c1 : c2;
      const mmText = (v: number) => {
        const a = Math.abs(v) * 1000;
        return `${a >= 1 ? a.toFixed(2) : String(Number(a.toPrecision(2)))} mm`;
      };
      // where `c` wants it, from where the others put it: against the miss along its direction
      const parts = misses
        .filter((m) => m.c.label === c.label)
        .sort((a, b) => Math.abs(b.miss) - Math.abs(a.miss))
        .map(
          (m) =>
            `${mmText(m.miss)} toward ${describeDirection(dir3([-Math.sign(m.miss) * m.c.dir[0], -Math.sign(m.miss) * m.c.dir[1]]))}`,
        );
      throw new PlaceError(
        "place.contradiction",
        `${name}: "${c.label}" and "${other.label}" disagree: "${c.label}" puts it ${parts.join(" and ")} from where "${other.label}" does.`,
        "",
        `drop one of them`,
      );
    }
    return p;
  };

  const copies: { name: string; p: [number, number]; by: string[] }[] = [];
  const allBy = rels.map(relText);
  if (stations.length) {
    for (const [i, st] of stations.entries()) {
      const e = edgeRow!;
      const q = e.at(st.s);
      const t = dir2(q.tangent)!;
      const qp = to2(q.point);
      const p = solve([
        ...conds,
        { dir: t, value: t[0] * qp[0] + t[1] * qp[1], label: st.label },
      ]);
      copies.push({
        name: stations.length > 1 ? `${name}.${i + 1}` : name,
        p,
        by: allBy,
      });
    }
  } else copies.push({ name, p: solve(conds), by: allBy });

  // ---------- build, mirror, name ----------
  const parts: Placed[] = [];
  const sym = (spec.symmetry ?? "x") === "x";
  const rotation = eulerXYZ(ax, ay, az);
  for (const c of copies) {
    const centre = add(
      add(O, add(scale(F.across, c.p[0]), scale(F.up, c.p[1]))),
      scale(F.normal, base + d / 2),
    );
    const one: Placed = {
      name: c.name,
      centre,
      size: [w, h, d],
      axes: [ax, ay, az],
      rotation,
      by: c.by,
      touches: [],
      clears: null,
    };
    const off = Math.abs(centre[0]) > TOL;
    if (!sym || spec.one_side || !off) {
      parts.push(one);
      continue;
    }
    const hx = half([1, 0, 0]);
    if (hx > Math.abs(centre[0]) + TOL)
      throw new PlaceError(
        "place.contradiction",
        `${name}: it sits ${fmtM(Math.abs(centre[0]))} m off the symmetry plane X = 0 but reaches ${fmtM(hx - Math.abs(centre[0]))} m across it, so it would overlap its mirrored twin.`,
        "",
        "centre it on the plane (centred_on a face on X = 0), move it clear, or say one_side: true",
      );
    const stem = sideOf(c.name)
      ? c.name.replace(/\.(left|right)$/, "")
      : c.name;
    const own = `${stem}.${centre[0] > 0 ? "left" : "right"}`;
    one.name = own;
    parts.push(one);
    const M = (v: Vec3): Vec3 => [-v[0], v[1], v[2]];
    const tx = scale(M(ax), -1),
      ty = M(ay),
      tz = M(az);
    parts.push({
      ...one,
      name: swapSide(own),
      centre: M(centre),
      axes: [tx, ty, tz],
      rotation: eulerXYZ(tx, ty, tz),
      twinOf: own,
    });
  }

  // ---------- what it touches and clears ----------
  for (const p of parts) {
    const pts = boxPoints(p);
    // points inside the parent: the part sinks into it; depth = deepest such point's distance to the surface
    let sinks: { name: string; depth: number } | null = null;
    const outside: Vec3[] = [];
    for (const q of pts) {
      if (!geo.inside(q)) {
        outside.push(q);
        continue;
      }
      const near = [...geo.distances([q], Infinity).entries()].sort(
        (a, b) => a[1] - b[1],
      )[0];
      // a point on the surface counts as outside (it touches)
      if (!near || near[1] <= TOUCH) {
        outside.push(q);
        continue;
      }
      if (!sinks || near[1] > sinks.depth)
        sinks = { name: near[0], depth: near[1] };
    }
    const dist = geo.distances(outside, Math.max(w, h, d) * 4 + 0.05);
    for (const o of [...others, ...parts])
      if (o !== p) dist.set(o.name, partGap(p, o));
    const touches = [...dist.entries()]
      .filter(([, g]) => g <= TOUCH)
      .map(([n]) => n)
      .sort();
    if (sinks && !touches.includes(sinks.name)) touches.unshift(sinks.name);
    const clear = [...dist.entries()]
      .filter(([n, g]) => g > TOUCH && n !== sinks?.name)
      .sort((a, b) => a[1] - b[1])[0];
    p.sinks = sinks;
    p.touches = touches;
    p.clears = clear ? { name: clear[0], gap: clear[1] } : null;
  }

  return { parts, text: placeText(parts) };
}

/** The reply: a count line, then per part its placement, relations, touches and nearest clearance. */
export function placeText(parts: Placed[]): string {
  const lines = [
    `placed ${parts.length} part${parts.length === 1 ? "" : "s"} (${parts.filter((p) => p.twinOf).length} mirrored)`,
  ];
  for (const p of parts) {
    const facing = p.axes[2];
    let line = placementLine({
      name: p.name,
      centre: p.centre,
      size: p.size,
      facing,
      rotation: p.rotation,
    });
    line += p.twinOf ? `; mirror of ${p.twinOf}` : `; by ${p.by.join(", ")}`;
    const touch = p.touches.length
      ? `touches ${p.touches.slice(0, 3).join(", ")}${p.touches.length > 3 ? ` +${p.touches.length - 3}` : ""}`
      : "touches nothing";
    const clear = p.clears
      ? `; clears ${p.clears.name} by ${fmtM(p.clears.gap)} m`
      : "";
    const sink = p.sinks
      ? `; sinks ${fmtM(p.sinks.depth)} m into ${p.sinks.name}`
      : "";
    lines.push(`${line}; ${touch}${sink}${clear}`);
  }
  return lines.join("\n");
}

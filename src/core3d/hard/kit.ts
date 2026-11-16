// The hardware kit: small parts of any hard-surface asset, each one statement, each a closed
// solid of few flat faces (the faceted low-poly look: a bolt head is 6 to 12 sides), each a
// separate body beside the part it sits on (the union's default), with named faces and a
// default material (`kitMaterials`).
//
// Kinds (input 0: the body they sit on, unless said; metres and degrees; every point is a world
// point [x, y, z], carried onto the face along its normal):
// - fastener { face, kind: socket | hex | slot | plug, d, head_h, washer?: { d, h },
//     seat?: "counterbore" | "boss" | "flush" | { type, depth?, height?, margin?, gap? }
//          | { window: [w, h], depth?, corner? },
//     at: [x, y, z] | [[x, y, z], ...] | a layout (row, circle, grid, path; see patterns),
//     turn?, symmetry?, clip?, material? }
//   The seat is cut or raised on the body (one pattern: every copy checked on the face), the
//   fasteners stand on it. Faces <id>.<i>:head_top, head_side, head_chamfer, socket_wall,
//   socket_floor (slot_*, a plug's socket_*), washer_top, washer_side, washer_bottom; the seat's
//   faces <id>_seat.<i>:floor / wall.<n> (or top for a boss).
// - pin { faces: [a, b], at, d, ends?: heads | clips | plain, head?: { d, h }, sides?, material? }
//   or { from, to, ... }: through two faces along the first face's normal.
// - clip { face, at, along, r | around: "<round face>", width, thickness, foot?, gap?, material? }:
//   a strap over a cable or bar lying along `along`, following its radius.
// - button { face, at, size: [w, h], depth, height?, gap?, ribs?, rib?: { width, height }, turn? }:
//   a ribbed or plain button in a recess with a stated gap.
// - bracket { face, lobes: [{ at, r, fastener? }], thickness, necks?, border?, knuckles?, sides? }:
//   a plate from lobes joined by their hull (or by necks of a stated width), a border falling to
//   its outline, a fastener per lobe, knuckles holding a pin.
// - toothed_ring { d, width, teeth, tooth_h, slant?, section?: flat | round, bore?, tip?,
//     on?: "<round face>", at?, axis?: [A, B] }: a ring of real teeth, slanted by `slant` degrees.

import type { Cad, Vec3 } from "../backends/cad.ts";
import type { EvalArgs, EvalOutput } from "../doc/rebuild.ts";
import { KernelError } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import {
  ngon,
  placePoly,
  polyPart,
  prismPoly,
  radial,
  rect2,
  stackPoly,
  turned2,
} from "./kit-shapes.ts";
import type { Level, Poly, StackSpec, V2 } from "./kit-shapes.ts";
import { applyPattern } from "./patterns.ts";
import type { PatternFeature, PatternSpec } from "./patterns.ts";
import type { Layout } from "./patterns-layout.ts";
import { setFeatureReply } from "./features.ts";
import { addRefLine } from "./refs.ts";
import { roundFace } from "./round-detail.ts";

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [
  a[0] + b[0] * k,
  a[1] + b[1] * k,
  a[2] + b[2] * k,
];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const mm = (v: number) => `${(v * 1000).toFixed(1)} mm`;
const pmm = (p: Vec3) => `(${p.map((v) => (v * 1000).toFixed(1)).join(", ")})`;
const isV3 = (v: unknown): v is Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number");

function bad(
  kind: string,
  id: string,
  cause: string,
  where: string,
  fix: string,
): never {
  throw new KernelError(
    `${kind}.spec`,
    `${kind} "${id}": ${cause}`,
    where,
    fix,
  );
}
const pos = (
  kind: string,
  id: string,
  v: unknown,
  what: string,
  eg: string,
): number => {
  if (typeof v === "number" && v > 0) return v;
  return bad(
    kind,
    id,
    `${what} is ${JSON.stringify(v)}, not a size above 0.`,
    "",
    `give ${what}: ${eg} (metres)`,
  );
};

/** The default material of each kit kind (a statement's `material` replaces it). */
export const KIT_MATERIALS: Record<string, string> = {
  fastener: "steel",
  pin: "steel",
  clip: "steel",
  button: "rubber",
  bracket: "steel",
  toothed_ring: "steel",
};

/**
 * The material of every region a kit statement made (its own bodies, not the seat it cut in
 * the body under it): `{ "<region>": "<material>" }`, from the document's statements and the
 * model's region names. Surface statements and colour sheets take it as the default.
 */
export function kitMaterials(
  ops: { id: string; kind: string; params?: unknown }[],
  regions: string[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const op of ops) {
    const def = KIT_MATERIALS[op.kind];
    if (!def) continue;
    const mat = ((op.params ?? {}) as { material?: string }).material ?? def;
    for (const r of regions) {
      const owner = r.split(":")[0]!;
      if (owner === op.id || owner.startsWith(`${op.id}.`)) out[r] = mat;
    }
  }
  return out;
}

// ---------------------------------------------------------------- the face a kit item sits on

interface Plane {
  name: string;
  point: Vec3;
  normal: Vec3;
  x: Vec3;
  y: Vec3;
}

/** A flat face of the body by name (or its first piece): a point, its normal, two axes on it. */
function planeOf(kind: string, id: string, body: Part, face: unknown): Plane {
  if (typeof face !== "string")
    bad(kind, id, "no face.", "", 'give face: "<body>:<face>"');
  const items = body.faces({}).items;
  const f =
    items.find((q) => q.name === face) ?? items.find((q) => q.base === face);
  if (!f)
    bad(
      kind,
      id,
      `no face is named "${face}".`,
      `faces: ${[...new Set(items.map((q) => q.base))].slice(0, 12).join(", ")}`,
      "name one of those faces",
    );
  const n = unit(f.normal);
  const w: Vec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1];
  const y = unit(
    sub(w, [n[0] * dot(w, n), n[1] * dot(w, n), n[2] * dot(w, n)]),
  );
  const x = cross(y, n);
  return { name: f.name, point: f.point, normal: n, x, y };
}

/** A world point carried onto the plane along its normal. */
const onPlane = (pl: Plane, p: Vec3): Vec3 =>
  add(p, pl.normal, -dot(sub(p, pl.point), pl.normal));

// ---------------------------------------------------------------- fastener

export interface FastenerSpec {
  face: string;
  kind?: "socket" | "hex" | "slot" | "plug";
  d: number;
  head_h: number;
  washer?: { d: number; h: number };
  seat?:
    | "counterbore"
    | "boss"
    | "flush"
    | {
        type?: "counterbore" | "boss" | "flush";
        depth?: number;
        height?: number;
        margin?: number;
        gap?: number;
      }
    | { window: [number, number]; depth?: number; corner?: number };
  at: Vec3 | Vec3[] | Layout;
  centre?: unknown[];
  turn?: number;
  symmetry?: "x" | "none";
  clip?: boolean;
  material?: string;
}

const HEAD_KINDS = ["socket", "hex", "slot", "plug"] as const;

/** One fastener in its own frame: z out of the seat, standing on z = 0; with its washer. */
export function fastenerPoly(
  kind: (typeof HEAD_KINDS)[number],
  d: number,
  h: number,
  washer?: { d: number; h: number },
): Poly {
  const sides = kind === "socket" ? 12 : kind === "slot" ? 10 : 6;
  const head = ngon(sides, d);
  const levels: Level[] = [];
  const bands: StackSpec["bands"] = [];
  let z = 0;
  if (washer) {
    const w = ngon(12, washer.d);
    levels.push({ z: 0, loop: w }, { z: washer.h, loop: w });
    bands.push("washer_side", "washer_top");
    z = washer.h;
  }
  const c = kind === "plug" ? 0 : kind === "slot" ? 0.35 * h : 0.15 * h;
  const topScale = kind === "slot" ? 0.78 : kind === "hex" ? 0.86 : 0.88;
  levels.push({ z, loop: head });
  if (c > 0) {
    levels.push({ z: z + h - c, loop: head });
    levels.push({
      z: z + h,
      loop: head.map(([x, y]) => [x * topScale, y * topScale] as V2),
    });
    bands.push("head_side", "head_chamfer");
  } else {
    levels.push({ z: z + h, loop: head });
    bands.push("head_side");
  }
  const top = d * (c > 0 ? topScale : 1);
  const recess: StackSpec["recess"] =
    kind === "socket"
      ? {
          loop: ngon(6, 0.5 * d),
          depth: 0.6 * h,
          wall: "socket_wall",
          floor: "socket_floor",
        }
      : kind === "slot"
        ? {
            loop: rect2(0.7 * top, 0.16 * d),
            depth: 0.45 * h,
            wall: "slot_wall",
            floor: "slot_floor",
          }
        : kind === "plug"
          ? {
              loop: turned2(rect2(0.38 * d, 0.38 * d), 0),
              depth: 0.4 * h,
              wall: "socket_wall",
              floor: "socket_floor",
            }
          : undefined;
  return stackPoly({
    levels,
    bands,
    bottom: washer ? "washer_bottom" : "head_bottom",
    top: "head_top",
    ...(recess ? { recess } : {}),
  });
}

/** Across corners of a head of `kind` with `d` across its flats. */
const acrossCorners = (kind: string, d: number) =>
  d / Math.cos(Math.PI / (kind === "socket" ? 12 : kind === "slot" ? 10 : 6));

type Site = { op: string; o: Vec3; n: Vec3; x: Vec3; y: Vec3; turn: number };

/** A fastener body at a site: standing `lift` metres out of the face point (negative: sunk). */
function fastenerAt(
  cad: Cad,
  op: string,
  poly: Poly,
  s: Site,
  lift: number,
  turn: number,
): Part {
  const t = ((s.turn + turn) * Math.PI) / 180;
  const x = add(
    [s.x[0] * Math.cos(t), s.x[1] * Math.cos(t), s.x[2] * Math.cos(t)],
    s.y,
    Math.sin(t),
  );
  const y = cross(s.n, x);
  return polyPart(cad, op, placePoly(poly, add(s.o, s.n, lift), x, y, s.n));
}

function fastener(
  cad: Cad,
  host: Part,
  id: string,
  P: FastenerSpec,
): { parts: Part[]; lines: string[] } {
  const K = "fastener";
  const kind = P.kind ?? "socket";
  if (!HEAD_KINDS.includes(kind))
    bad(
      K,
      id,
      `kind "${kind}" is not one of ${HEAD_KINDS.join(", ")}.`,
      "",
      'give kind: "socket"',
    );
  const d = pos(K, id, P.d, "d", "0.004");
  const h = pos(K, id, P.head_h, "head_h", "0.002");
  const corners = acrossCorners(kind, d);
  if (P.washer) {
    pos(K, id, P.washer.d, "washer.d", "0.007");
    pos(K, id, P.washer.h, "washer.h", "0.0006");
    if (P.washer.d <= corners + 2e-4)
      bad(
        K,
        id,
        `the washer (${mm(P.washer.d)} across) is not wider than the head (${mm(corners)} across its corners).`,
        `head ${kind} d ${mm(d)}`,
        `give washer.d at least ${mm(corners + 6e-4)}, or no washer`,
      );
  }
  const wh = P.washer?.h ?? 0;
  const D = P.washer ? P.washer.d : corners;
  const seat =
    typeof P.seat === "string"
      ? { type: P.seat }
      : (P.seat ?? { type: "counterbore" as const });
  let feature: PatternFeature;
  let lift: number;
  let seatText: string;
  if ("window" in seat) {
    const [w, hh] = seat.window;
    const depth = seat.depth ?? 0.8 * (h + wh);
    if (!(w > D && hh > D))
      bad(
        K,
        id,
        `the window ${mm(w)} x ${mm(hh)} does not take the fastener (${mm(D)} across).`,
        "",
        `give window at least [${(D + 0.001).toFixed(4)}, ${(D + 0.001).toFixed(4)}]`,
      );
    feature = {
      kind: "pocket",
      outline: { rounded: [w, hh, seat.corner ?? Math.min(w, hh) * 0.2] },
      depth,
    };
    lift = -depth;
    seatText = `a window ${mm(w)} x ${mm(hh)}, ${mm(depth)} deep`;
  } else {
    const type = (seat as { type?: string }).type ?? "counterbore";
    const sp = seat as {
      depth?: number;
      height?: number;
      margin?: number;
      gap?: number;
    };
    if (type === "boss") {
      const margin = sp.margin ?? 0.2 * D;
      const height = sp.height ?? 0.4 * h;
      const size = (D + 2 * margin) / Math.cos(Math.PI / 12);
      feature = { kind: "boss", outline: { polygon: 12, size }, height };
      lift = height;
      seatText = `a boss ${mm(D + 2 * margin)} across, ${mm(height)} high`;
    } else if (type === "counterbore" || type === "flush") {
      const gap = sp.gap ?? 3e-4;
      const depth = type === "flush" ? h + wh : (sp.depth ?? 0.5 * (h + wh));
      const size = (D + 2 * gap) / Math.cos(Math.PI / 12);
      feature = { kind: "pocket", outline: { polygon: 12, size }, depth };
      lift = -depth;
      seatText = `a ${type === "flush" ? "flush counterbore" : "counterbore"} ${mm(D + 2 * gap)} across, ${mm(depth)} deep (gap ${mm(gap)})`;
    } else
      return bad(
        K,
        id,
        `seat "${type}" is unknown.`,
        "",
        'give seat: "counterbore", "boss", "flush" or { window: [w, h] }',
      );
  }
  const layout: Layout = isV3(P.at)
    ? { type: "points", points: [P.at] }
    : Array.isArray(P.at) && P.at.every(isV3)
      ? { type: "points", points: P.at as Vec3[] }
      : P.at && typeof P.at === "object" && "type" in (P.at as object)
        ? (P.at as Layout)
        : bad(
            K,
            id,
            "no place.",
            "",
            'give at: [x, y, z], a list of points, or a layout { type: "row", from, to, count }',
          );
  const spec: PatternSpec = {
    on: P.face,
    feature,
    layout,
    world: true,
    ...(P.centre ? { at: P.centre as PatternSpec["at"] } : {}),
    ...(P.symmetry ? { symmetry: P.symmetry } : {}),
    ...(P.clip ? { clip: true } : {}),
  };
  const seatId = `${id}_seat`;
  let r: ReturnType<typeof applyPattern>;
  try {
    r = applyPattern(cad, host, seatId, spec);
  } catch (e) {
    if (e instanceof KernelError)
      throw new KernelError(
        e.code,
        `fastener "${id}": its seat (${seatText}) does not fit: ${e.message.split(" Where:")[0]!.split(" Fix:")[0]}`,
        e.place,
        e.retry,
      );
    throw e;
  }
  const poly = fastenerPoly(kind, d, h, P.washer);
  const parts = r.sites.map((s) =>
    fastenerAt(
      cad,
      `${id}${s.op.slice(seatId.length)}`,
      poly,
      s,
      lift,
      P.turn ?? 0,
    ),
  );
  const faces = parts[0]?.measure().faces ?? 0;
  const lines = [
    `fastener "${id}": ${parts.length} ${kind} head(s) ${mm(d)} across the flats, ${mm(h)} high${P.washer ? `, washer ${mm(P.washer.d)} x ${mm(P.washer.h)}` : ""}, each one closed solid of ${faces} faces (a separate body); seat on ${r.sites[0]?.op ? P.face : ""}: ${seatText}; material ${P.material ?? KIT_MATERIALS.fastener}`,
    `places (mm, the seat's middle on the face): ${r.sites
      .slice(0, 16)
      .map((s) => `${s.op.slice(seatId.length + 1)} ${pmm(s.o)}`)
      .join(", ")}${r.sites.length > 16 ? ", ..." : ""}`,
    `faces: ${id}.<i>:head_top, head_side${kind !== "plug" ? ", head_chamfer" : ""}${kind === "socket" || kind === "plug" ? ", socket_wall, socket_floor" : kind === "slot" ? ", slot_wall, slot_floor" : ""}${P.washer ? ", washer_top, washer_side, washer_bottom" : ", head_bottom"}; the seat ${seatId}.<i>:${feature.kind === "boss" ? "top, wall.<n>" : "floor, wall.<n>"}`,
    ...(r.dropped.length
      ? [
          `dropped ${r.dropped.length}: ${r.dropped.map((x) => `${x.name} (${x.why})`).join("; ")}`,
        ]
      : []),
  ];
  return { parts, lines };
}

// ---------------------------------------------------------------- pin

export interface PinSpec {
  faces?: [string, string];
  at?: Vec3 | Vec3[];
  from?: Vec3;
  to?: Vec3;
  d: number;
  ends?: "heads" | "clips" | "plain";
  head?: { d?: number; h?: number };
  proud?: number;
  sides?: number;
  material?: string;
}

/** A pin along z from 0 to `L`, with heads, clips or plain ends outside that span. */
export function pinPoly(
  L: number,
  d: number,
  ends: string,
  hd: number,
  hh: number,
  proud: number,
  sides: number,
): Poly {
  const sh = ngon(sides, d);
  const hdL = ngon(Math.max(sides, 12), hd);
  const lv: Level[] = [];
  const bands: string[] = [];
  if (ends === "heads") {
    lv.push(
      { z: -hh, loop: hdL },
      { z: 0, loop: hdL },
      { z: 0, loop: sh },
      { z: L, loop: sh },
      { z: L, loop: hdL },
      { z: L + hh, loop: hdL },
    );
    bands.push("head_side", "head_under", "shank", "head_under", "head_side");
  } else if (ends === "clips") {
    lv.push(
      { z: -hh - proud, loop: sh },
      { z: -hh, loop: sh },
      { z: -hh, loop: hdL },
      { z: 0, loop: hdL },
      { z: 0, loop: sh },
      { z: L, loop: sh },
      { z: L, loop: hdL },
      { z: L + hh, loop: hdL },
      { z: L + hh, loop: sh },
      { z: L + hh + proud, loop: sh },
    );
    bands.push(
      "shank",
      "clip_face",
      "clip_side",
      "clip_face",
      "shank",
      "clip_face",
      "clip_side",
      "clip_face",
      "shank",
    );
  } else {
    lv.push({ z: -proud, loop: sh }, { z: L + proud, loop: sh });
    bands.push("shank");
  }
  return stackPoly({ levels: lv, bands, bottom: "end", top: "end" });
}

function pin(
  cad: Cad,
  host: Part | null,
  id: string,
  P: PinSpec,
): { parts: Part[]; lines: string[] } {
  const K = "pin";
  const d = pos(K, id, P.d, "d", "0.003");
  const ends = P.ends ?? "heads";
  const hd = P.head?.d ?? (ends === "clips" ? 1.7 * d : 1.6 * d);
  const hh = P.head?.h ?? (ends === "clips" ? 0.3 * d : 0.45 * d);
  const proud = P.proud ?? 0.3 * d;
  const spans: [Vec3, Vec3][] = [];
  if (P.faces) {
    if (!host)
      bad(
        K,
        id,
        "faces need the body as input 0.",
        "",
        'give inputs: ["<body>"]',
      );
    const A = planeOf(K, id, host!, P.faces[0]);
    const B = planeOf(K, id, host!, P.faces[1]);
    const pts = isV3(P.at)
      ? [P.at]
      : Array.isArray(P.at)
        ? (P.at as Vec3[])
        : [A.point];
    for (const at of pts) {
      const p0 = onPlane(A, at);
      const u: Vec3 = [-A.normal[0], -A.normal[1], -A.normal[2]];
      const c = dot(u, B.normal);
      if (Math.abs(c) < 0.2)
        bad(
          K,
          id,
          `face "${P.faces[1]}" does not face across from "${P.faces[0]}" (they meet at ${Math.round((Math.acos(Math.abs(c)) * 180) / Math.PI)} deg).`,
          `pin at ${pmm(p0)} mm`,
          "name two faces that face away from each other (two sides of a plate, the two outer faces of a hinge)",
        );
      const t = dot(sub(B.point, p0), B.normal) / c;
      if (!(t > 1e-4))
        bad(
          K,
          id,
          `face "${P.faces[1]}" lies ${mm(-t)} behind "${P.faces[0]}" along the pin.`,
          `pin at ${pmm(p0)} mm`,
          "name the faces in the order the pin passes them",
        );
      spans.push([p0, add(p0, u, t)]);
    }
  } else if (isV3(P.from) && isV3(P.to)) spans.push([P.from, P.to]);
  else
    bad(
      K,
      id,
      "no place.",
      "",
      'give faces: ["a:side_left", "a:side_right"] and at: [x, y, z], or from and to',
    );
  const parts = spans.map(([a, b], k) => {
    const L = Math.hypot(...sub(b, a));
    const z = unit(sub(b, a));
    const w: Vec3 = Math.abs(z[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const x = unit(cross(w, z));
    return polyPart(
      cad,
      spans.length > 1 ? `${id}.${k}` : id,
      placePoly(
        pinPoly(L, d, ends, hd, hh, proud, P.sides ?? 10),
        a,
        x,
        cross(z, x),
        z,
      ),
    );
  });
  return {
    parts,
    lines: [
      `pin "${id}": ${parts.length} pin(s) ${mm(d)} across, ${ends}${ends !== "plain" ? ` ${mm(hd)} x ${mm(hh)}` : `, ${mm(proud)} proud`}; ${spans.map(([a, b]) => `${pmm(a)} to ${pmm(b)} mm (${mm(Math.hypot(...sub(b, a)))})`).join("; ")}; ${parts[0]?.measure().faces ?? 0} faces each; material ${P.material ?? KIT_MATERIALS.pin}`,
      `faces: ${id}:shank, end${ends === "heads" ? ", head_side, head_under" : ends === "clips" ? ", clip_side, clip_face" : ""}`,
    ],
  };
}

// ---------------------------------------------------------------- clip

export interface ClipSpec {
  face: string;
  at: Vec3 | Vec3[];
  along?: Vec3;
  r?: number;
  around?: string;
  width: number;
  thickness: number;
  foot?: number;
  gap?: number;
  segments?: number;
  material?: string;
}

/** A strap's section (x across, y up from the face): feet, legs and a half round over the top. */
export function clipLoop(
  ri: number,
  t: number,
  hc: number,
  foot: number,
  n: number,
): { loop: V2[]; roles: string[] } {
  const ro = ri + t;
  const pts: V2[] = [];
  const roles: string[] = [];
  const push = (p: V2, role: string) => {
    pts.push(p);
    roles.push(role);
  };
  // each point names the side that leaves it
  push([ro + foot, 0], "foot_end");
  push([ro + foot, t], "foot_top");
  if (hc > t + 1e-6) push([ro, t], "strap_out");
  for (let k = 0; k <= n; k++) {
    const a = (Math.PI * k) / n;
    push([ro * Math.cos(a), hc + ro * Math.sin(a)], "strap_out");
  }
  if (hc > t + 1e-6) push([-ro, t], "foot_top");
  else roles[roles.length - 1] = "foot_top";
  push([-(ro + foot), t], "foot_end");
  push([-(ro + foot), 0], "base");
  push([-ri, 0], "strap_in");
  for (let k = n; k >= 0; k--) {
    const a = (Math.PI * k) / n;
    push([ri * Math.cos(a), hc + ri * Math.sin(a)], "strap_in");
  }
  push([ri, 0], "base");
  // drop repeated points
  const lp: V2[] = [];
  const lr: string[] = [];
  pts.forEach((p, i) => {
    const q = lp[lp.length - 1];
    if (q && Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-9) return;
    lp.push(p);
    lr.push(roles[i]!);
  });
  return { loop: lp, roles: lr };
}

function clip(
  cad: Cad,
  host: Part,
  id: string,
  P: ClipSpec,
): { parts: Part[]; lines: string[] } {
  const K = "clip";
  const pl = planeOf(K, id, host, P.face);
  const width = pos(K, id, P.width, "width", "0.004");
  const t = pos(K, id, P.thickness, "thickness", "0.0008");
  const foot = P.foot ?? 1.5 * t;
  const gap = P.gap ?? 0;
  const pts = isV3(P.at) ? [P.at] : (P.at as Vec3[]);
  let along: Vec3;
  let rad: number;
  let axisPoint: Vec3 | null = null;
  if (P.around) {
    const rd = roundFace(cad, host, P.around, `clip "${id}"`);
    along = rd.axis;
    rad = rd.radius;
    axisPoint = rd.centre;
  } else {
    if (!isV3(P.along))
      bad(
        K,
        id,
        "no direction.",
        "",
        'give along: [x, y, z] (the cable\'s direction), or around: "<round face>"',
      );
    along = P.along as Vec3;
    rad = pos(K, id, P.r, "r", "0.002");
  }
  const a = unit(add(along, pl.normal, -dot(along, pl.normal)));
  const x = cross(pl.normal, a);
  const parts: Part[] = [];
  const where: string[] = [];
  pts.forEach((p, k) => {
    let o = onPlane(pl, p);
    let hc = rad;
    if (axisPoint) {
      // the round's axis point nearest the stated point, and its height over the face
      const c = add(axisPoint, along, dot(sub(p, axisPoint), along));
      hc = dot(sub(c, pl.point), pl.normal);
      o = onPlane(pl, c);
      if (hc < t)
        bad(
          K,
          id,
          `the round's axis stands ${mm(hc)} over face "${P.face}", under the strap's thickness ${mm(t)}.`,
          `at ${pmm(c)} mm`,
          "name the face the round lies on",
        );
    }
    const ri = rad + gap;
    const { loop, roles } = clipLoop(ri, t, hc, foot, 6);
    const poly = prismPoly(loop, -width / 2, width / 2, {
      bottom: "strap_end",
      top: "strap_end",
      side: (i) => roles[i]!,
    });
    // section x across, y up (the normal), extruded along the cable: x cross n = -a
    parts.push(
      polyPart(
        cad,
        pts.length > 1 ? `${id}.${k}` : id,
        placePoly(poly, o, x, pl.normal, [-a[0], -a[1], -a[2]]),
      ),
    );
    where.push(pmm(o));
  });
  return {
    parts,
    lines: [
      `clip "${id}": ${parts.length} strap(s) over a round of ${mm(rad)} radius${gap ? ` (gap ${mm(gap)})` : ""}, ${mm(width)} wide, ${mm(t)} thick, feet ${mm(foot)} on "${P.face}"; at ${where.join(", ")} mm; ${parts[0]?.measure().faces ?? 0} faces each; material ${P.material ?? KIT_MATERIALS.clip}`,
      `faces: ${id}:strap_out, strap_in, foot_top, foot_end, base, strap_end`,
    ],
  };
}

// ---------------------------------------------------------------- button

export interface ButtonSpec {
  face: string;
  at: Vec3 | Vec3[] | Layout;
  size: [number, number];
  depth: number;
  height?: number;
  gap?: number;
  ribs?: number;
  rib?: { width?: number; height?: number };
  corner?: number;
  turn?: number;
  material?: string;
}

/** A button's section (x across the ribs, y up from the recess floor), ribs on its top. */
export function buttonLoop(
  w: number,
  top: number,
  ribs: number,
  rw: number,
  rh: number,
): { loop: V2[]; roles: string[] } {
  const loop: V2[] = [
    [-w / 2, 0],
    [w / 2, 0],
    [w / 2, top],
  ];
  const roles: string[] = ["base", "button_side", "button_top"];
  for (let k = ribs - 1; k >= 0; k--) {
    const c = -w / 2 + ((k + 0.5) * w) / ribs;
    loop.push(
      [c + rw / 2, top],
      [c + rw / 2, top + rh],
      [c - rw / 2, top + rh],
      [c - rw / 2, top],
    );
    roles.push("rib_side", "rib_top", "rib_side", "button_top");
  }
  loop.push([-w / 2, top]);
  roles.push("button_side");
  return { loop, roles };
}

function button(
  cad: Cad,
  host: Part,
  id: string,
  P: ButtonSpec,
): { parts: Part[]; lines: string[] } {
  const K = "button";
  const [w, h] = Array.isArray(P.size) ? P.size : [NaN, NaN];
  pos(K, id, w, "size[0]", "0.008");
  pos(K, id, h, "size[1]", "0.005");
  const depth = pos(K, id, P.depth, "depth", "0.0015");
  const height = P.height ?? 0.5 * depth;
  const gap = P.gap ?? 4e-4;
  const ribs = P.ribs ?? 0;
  const rw = P.rib?.width ?? (ribs ? w / (2 * ribs) : 0);
  const rh = P.rib?.height ?? 4e-4;
  if (ribs && rw * ribs >= w)
    bad(
      K,
      id,
      `${ribs} ribs ${mm(rw)} wide do not fit across ${mm(w)}.`,
      "",
      `give at most ${Math.floor(w / rw) - 1} ribs, or rib.width under ${mm(w / ribs)}`,
    );
  const layout: Layout = isV3(P.at)
    ? { type: "points", points: [P.at] }
    : Array.isArray(P.at)
      ? { type: "points", points: P.at as Vec3[] }
      : (P.at as Layout);
  const seatId = `${id}_seat`;
  const corner = P.corner ?? Math.min(w, h) * 0.15;
  let r: ReturnType<typeof applyPattern>;
  try {
    r = applyPattern(cad, host, seatId, {
      on: P.face,
      feature: {
        kind: "pocket",
        outline: { rounded: [w + 2 * gap, h + 2 * gap, corner + gap] },
        depth,
        ...(P.turn ? { turn: P.turn } : {}),
      },
      layout,
      world: true,
    });
  } catch (e) {
    if (e instanceof KernelError)
      throw new KernelError(
        e.code,
        `button "${id}": its recess does not fit: ${e.message.split(" Where:")[0]!.split(" Fix:")[0]}`,
        e.place,
        e.retry,
      );
    throw e;
  }
  const { loop, roles } = buttonLoop(w, depth + height, ribs, rw, rh);
  const poly = prismPoly(loop, -h / 2, h / 2, {
    bottom: "button_end",
    top: "button_end",
    side: (i) => roles[i]!,
  });
  const parts = r.sites.map((s) => {
    const tt = ((s.turn + (P.turn ?? 0)) * Math.PI) / 180;
    const x = add(
      [s.x[0] * Math.cos(tt), s.x[1] * Math.cos(tt), s.x[2] * Math.cos(tt)],
      s.y,
      Math.sin(tt),
    );
    const y = cross(s.n, x);
    return polyPart(
      cad,
      `${id}${s.op.slice(seatId.length)}`,
      placePoly(poly, add(s.o, s.n, -depth), x, s.n, [-y[0], -y[1], -y[2]]),
    );
  });
  return {
    parts,
    lines: [
      `button "${id}": ${parts.length} ${ribs ? `ribbed (${ribs} ribs ${mm(rw)} wide, ${mm(rh)} high)` : "plain"} ${mm(w)} x ${mm(h)}, standing ${mm(height)} out of a recess ${mm(depth)} deep with a gap of ${mm(gap)} round it; places ${r.sites.map((s) => pmm(s.o)).join(", ")} mm; ${parts[0]?.measure().faces ?? 0} faces each; material ${P.material ?? KIT_MATERIALS.button}`,
      `faces: ${id}.<i>:button_top, button_side, button_end, base${ribs ? ", rib_top, rib_side" : ""}; the recess ${seatId}.<i>:floor, wall.<n>`,
    ],
  };
}

// ---------------------------------------------------------------- bracket

export interface BracketSpec {
  face: string;
  lobes: {
    at: Vec3;
    r: number;
    fastener?: {
      kind?: string;
      d: number;
      head_h: number;
      washer?: { d: number; h: number };
    };
  }[];
  thickness: number;
  necks?: number;
  border?: { width: number; drop: number; profile?: "chamfer" | "round" };
  knuckles?: {
    at: Vec3;
    axis: Vec3;
    d: number;
    length: number;
    pin?: { d: number; ends?: "heads" | "clips" | "plain" };
  }[];
  sides?: number;
  material?: string;
}

function hull(ps: V2[]): V2[] {
  const p = [...ps].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o: V2, a: V2, b: V2) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: V2[] = [];
  for (const q of p) {
    while (
      lo.length >= 2 &&
      cr(lo[lo.length - 2]!, lo[lo.length - 1]!, q) <= 1e-14
    )
      lo.pop();
    lo.push(q);
  }
  const up: V2[] = [];
  for (const q of [...p].reverse()) {
    while (
      up.length >= 2 &&
      cr(up[up.length - 2]!, up[up.length - 1]!, q) <= 1e-14
    )
      up.pop();
    up.push(q);
  }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
}

/** A convex loop moved in by `k` (each side parallel, corners mitred). */
function inset(loop: V2[], k: number): V2[] {
  const n = loop.length;
  return loop.map((p, i) => {
    const a = loop[(i + n - 1) % n]!;
    const b = loop[(i + 1) % n]!;
    const e1 = [p[0] - a[0], p[1] - a[1]];
    const e2 = [b[0] - p[0], b[1] - p[1]];
    const l1 = Math.hypot(e1[0]!, e1[1]!) || 1;
    const l2 = Math.hypot(e2[0]!, e2[1]!) || 1;
    // inward normals of an anticlockwise loop
    const n1 = [-e1[1]! / l1, e1[0]! / l1];
    const n2 = [-e2[1]! / l2, e2[0]! / l2];
    const m = [n1[0]! + n2[0]!, n1[1]! + n2[1]!];
    const c = m[0]! * n1[0]! + m[1]! * n1[1]! || 1;
    return [p[0] + (m[0]! * k) / c, p[1] + (m[1]! * k) / c] as V2;
  });
}

/** A plate on z = 0 .. t from a convex loop, its border falling `drop` over `width` to the outline. */
function platePoly(
  loop: V2[],
  t: number,
  border?: BracketSpec["border"],
): Poly {
  if (!border)
    return prismPoly(loop, 0, t, {
      bottom: "plate_bottom",
      top: "plate_top",
      side: "plate_side",
    });
  const steps = border.profile === "round" ? 3 : 1;
  const levels: Level[] = [
    { z: 0, loop },
    { z: t - border.drop, loop },
  ];
  const bands: StackSpec["bands"] = ["plate_side"];
  for (let k = 1; k <= steps; k++) {
    const th = ((k / steps) * Math.PI) / 2;
    const [fi, fh] =
      border.profile === "round" ? [1 - Math.cos(th), Math.sin(th)] : [1, 1];
    levels.push({
      z: t - border.drop + border.drop * fh,
      loop: inset(loop, border.width * fi),
    });
    bands.push("border");
  }
  return stackPoly({ levels, bands, bottom: "plate_bottom", top: "plate_top" });
}

function bracket(
  cad: Cad,
  host: Part,
  id: string,
  P: BracketSpec,
): { parts: Part[]; lines: string[] } {
  const K = "bracket";
  const pl = planeOf(K, id, host, P.face);
  const t = pos(K, id, P.thickness, "thickness", "0.003");
  if (!Array.isArray(P.lobes) || !P.lobes.length)
    bad(
      K,
      id,
      "no lobes.",
      "",
      "give lobes: [{ at: [x, y, z], r: 0.004 }, { at: [...], r: 0.004 }]",
    );
  const sides = P.sides ?? 12;
  const uv = (p: Vec3): V2 => [
    dot(sub(p, pl.point), pl.x),
    dot(sub(p, pl.point), pl.y),
  ];
  const c2 = P.lobes.map((l) => uv(l.at));
  P.lobes.forEach((l, k) => pos(K, id, l.r, `lobes[${k}].r`, "0.004"));
  if (P.border) {
    if (!(P.border.drop < t))
      bad(
        K,
        id,
        `the border falls ${mm(P.border.drop)}, not less than the plate's thickness ${mm(t)}.`,
        "",
        `give border.drop under ${mm(t)}`,
      );
    const rmin = Math.min(
      ...P.lobes.map((l) => l.r),
      P.necks ? P.necks / 2 : Infinity,
    );
    if (!(P.border.width < rmin * 0.8))
      bad(
        K,
        id,
        `the border (${mm(P.border.width)} wide) takes the smallest lobe (${mm(rmin)} radius).`,
        "",
        `give border.width at most ${mm(rmin * 0.8)}`,
      );
  }
  const circle = (c: V2, r: number): V2[] =>
    ngon(sides, 2 * r).map(([x, y]) => [c[0] + x, c[1] + y] as V2);
  const loops: V2[][] = P.necks
    ? [
        ...P.lobes.map((l, k) => circle(c2[k]!, l.r)),
        ...c2
          .slice(1)
          .map((c, k) =>
            hull([...circle(c2[k]!, P.necks! / 2), ...circle(c, P.necks! / 2)]),
          ),
      ]
    : [hull(P.lobes.flatMap((l, k) => circle(c2[k]!, l.r)))];
  const z = pl.normal;
  const pieces = loops.map((lp) =>
    polyPart(
      cad,
      id,
      placePoly(platePoly(lp, t, P.border), pl.point, pl.x, pl.y, z),
    ),
  );
  const plate = pieces[0]!;
  for (const q of pieces.slice(1)) {
    plate.join(q);
    q.dispose();
  }
  const parts: Part[] = [plate];
  const lines: string[] = [];
  // knuckles joined to the plate; their pins separate bodies
  (P.knuckles ?? []).forEach((kn, k) => {
    const ax = unit(kn.axis);
    const L = pos(K, id, kn.length, `knuckles[${k}].length`, "0.008");
    const d = pos(K, id, kn.d, `knuckles[${k}].d`, "0.005");
    const a0 = add(kn.at, ax, -L / 2);
    const w: Vec3 = Math.abs(ax[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const x = unit(cross(w, ax));
    const kp = polyPart(
      cad,
      id,
      placePoly(
        stackPoly({
          levels: [
            { z: 0, loop: ngon(10, d) },
            { z: L, loop: ngon(10, d) },
          ],
          bands: ["knuckle_side"],
          bottom: "knuckle_end",
          top: "knuckle_end",
        }),
        a0,
        x,
        cross(ax, x),
        ax,
      ),
    );
    try {
      plate.join(kp);
    } catch (e) {
      bad(
        K,
        id,
        `knuckle ${k} at ${pmm(kn.at)} mm does not meet the plate (${e instanceof Error ? e.message.split(" Where:")[0] : e}).`,
        `plate on "${P.face}", ${mm(t)} thick`,
        "move the knuckle's at so its round overlaps the plate's edge by at least 0.2 mm",
      );
    } finally {
      kp.dispose();
    }
    if (kn.pin) {
      const pd = kn.pin.d;
      const ends = kn.pin.ends ?? "heads";
      parts.push(
        polyPart(
          cad,
          `${id}.pin${k}`,
          placePoly(
            pinPoly(L, pd, ends, 1.6 * pd, 0.45 * pd, 0.3 * pd, 10),
            a0,
            x,
            cross(ax, x),
            ax,
          ),
        ),
      );
    }
  });
  // a fastener per lobe, standing on the plate's top
  P.lobes.forEach((l, k) => {
    if (!l.fastener) return;
    const f = l.fastener;
    const kind = (f.kind ?? "socket") as (typeof HEAD_KINDS)[number];
    const o = add(add(add(pl.point, pl.x, c2[k]![0]), pl.y, c2[k]![1]), z, t);
    parts.push(
      fastenerAt(
        cad,
        `${id}.f${k}`,
        fastenerPoly(kind, f.d, f.head_h, f.washer),
        { op: "", o, n: z, x: pl.x, y: pl.y, turn: 0 },
        0,
        0,
      ),
    );
  });
  const m = plate.measure();
  lines.push(
    `bracket "${id}": a plate ${mm(t)} thick from ${P.lobes.length} lobe(s) joined by ${P.necks ? `necks ${mm(P.necks)} wide` : "their hull"}${P.border ? `, a ${P.border.profile ?? "chamfer"} border ${mm(P.border.width)} wide falling ${mm(P.border.drop)}` : ""}${P.knuckles?.length ? `, ${P.knuckles.length} knuckle(s)` : ""}; ${m.faces} faces, ${m.closed ? "closed" : "NOT closed"}; lobes at ${P.lobes.map((l) => pmm(onPlane(pl, l.at))).join(", ")} mm; ${parts.length - 1} more bodies (fasteners, pins); material ${P.material ?? KIT_MATERIALS.bracket}`,
    `faces: ${id}:plate_top, plate_side, plate_bottom${P.border ? ", border" : ""}${P.knuckles?.length ? ", knuckle_side, knuckle_end" : ""}; ${id}.f<k>:head_top... per lobe; ${id}.pin<k>:shank...`,
  );
  return { parts, lines };
}

// ---------------------------------------------------------------- toothed ring

export interface ToothedRingSpec {
  d: number;
  width: number;
  teeth: number;
  tooth_h: number;
  slant?: number;
  section?: "flat" | "round";
  bore?: number;
  tip?: number;
  on?: string;
  at?: number;
  axis?: [Vec3, Vec3];
  material?: string;
}

/** The ring in its own frame (z along the axis from 0 to `width`). */
export function ringPoly(P: ToothedRingSpec, bore: number): Poly {
  const N = Math.round(P.teeth);
  const rt = P.d / 2;
  const rr = rt - P.tooth_h;
  const tip = P.tip ?? 0.3;
  const p = (2 * Math.PI) / N;
  const loop: V2[] = [];
  const at = (r: number, a: number): V2 => [r * Math.cos(a), r * Math.sin(a)];
  for (let k = 0; k < N; k++) {
    const a = k * p;
    loop.push(
      at(rr, a),
      at(rt, a + 0.2 * p),
      at(rt, a + (0.2 + tip) * p),
      at(rr, a + (0.4 + tip) * p),
    );
  }
  const twist = (z: number) =>
    ((P.slant ?? 0) * Math.PI) / 180
      ? (z * Math.tan(((P.slant ?? 0) * Math.PI) / 180)) / rt
      : 0;
  const lv = (z: number, by: number): Level => ({
    z,
    loop: turned2(by ? radial(loop, -by) : loop, (twist(z) * 180) / Math.PI),
  });
  const w = P.width;
  const c = P.section === "round" ? Math.min(P.tooth_h * 0.5, w * 0.2) : 0;
  const levels = c
    ? [lv(0, c), lv(c, 0), lv(w - c, 0), lv(w, c)]
    : [lv(0, 0), lv(w, 0)];
  const role = (i: number) =>
    ["tooth_flank", "tooth_top", "tooth_flank", "root"][i % 4]!;
  return stackPoly({
    levels,
    bands: levels.slice(1).map(() => role),
    bottom: "face_a",
    top: "face_b",
    bore: { loop: ngon(16, bore), wall: "bore" },
  });
}

function toothedRing(
  cad: Cad,
  host: Part | null,
  id: string,
  P: ToothedRingSpec,
): { parts: Part[]; lines: string[] } {
  const K = "toothed_ring";
  const d = pos(K, id, P.d, "d", "0.03");
  const w = pos(K, id, P.width, "width", "0.006");
  const th = pos(K, id, P.tooth_h, "tooth_h", "0.0015");
  const N = P.teeth;
  if (!(Number.isInteger(N) && N >= 6 && N <= 200))
    bad(
      K,
      id,
      `teeth ${N} is not a whole number from 6 to 200.`,
      "",
      "give teeth: 40",
    );
  let centre: Vec3;
  let axis: Vec3;
  let bore: number;
  if (P.on) {
    if (!host)
      bad(
        K,
        id,
        "on needs the body as input 0.",
        "",
        'give inputs: ["<turned body>"]',
      );
    const rd = roundFace(cad, host!, P.on, `toothed_ring "${id}"`);
    axis = rd.axis;
    centre = add(rd.centre, axis, P.at ?? 0);
    bore = P.bore ?? 2 * rd.radius - 2e-4;
  } else if (Array.isArray(P.axis) && isV3(P.axis[0]) && isV3(P.axis[1])) {
    axis = unit(sub(P.axis[1], P.axis[0]));
    centre = add(P.axis[0], axis, P.at ?? 0);
    bore = P.bore ?? 0.5 * d;
  } else
    return bad(
      K,
      id,
      "no place.",
      "",
      'give on: "<turned body>:seg0.round" (with the body as input 0), or axis: [[x, y, z], [x, y, z]]',
    );
  const rr =
    d / 2 - th - (P.section === "round" ? Math.min(th * 0.5, w * 0.2) : 0);
  const rb = bore / 2 / Math.cos(Math.PI / 16);
  if (!(rb < rr - 3e-4))
    bad(
      K,
      id,
      `the teeth's roots (${mm(2 * rr)} across) leave no ring round the bore (${mm(bore)} across).`,
      `d ${mm(d)}, tooth_h ${mm(th)}`,
      `give d at least ${mm(2 * (rb + th + 6e-4))}, or a smaller bore`,
    );
  const wv: Vec3 = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const x = unit(cross(wv, axis));
  const part = polyPart(
    cad,
    id,
    placePoly(
      ringPoly(P, bore),
      add(centre, axis, -w / 2),
      x,
      cross(axis, x),
      axis,
    ),
  );
  const m = part.measure();
  return {
    parts: [part],
    lines: [
      `toothed_ring "${id}": ${N} teeth ${mm(th)} high on a ring ${mm(d)} across the tips, ${mm(w)} wide, ${P.section ?? "flat"} section${P.slant ? `, slanted ${P.slant} deg` : ""}, bore ${mm(bore)}; centre ${pmm(centre)} mm; ${m.faces} faces, ${m.closed ? "closed" : "NOT closed"}; material ${P.material ?? KIT_MATERIALS.toothed_ring}`,
      `faces: ${id}:tooth_top, tooth_flank, root, face_a, face_b, bore`,
    ],
  };
}

// ---------------------------------------------------------------- kinds

/** The share of `p`'s volume outside `host` (0 to 1), or null when the library refuses the cut. */
function outsideShare(p: Part, host: Part): number | null {
  const v = p.measure().volume;
  if (!(v > 0)) return null;
  // the part inside the host (a cut that leaves nothing is refused by the library as invalid)
  const c = p.copy();
  try {
    c.intersect(host.copy());
    return Math.max(0, 1 - c.measure().volume / v);
  } catch (e) {
    const m = (e as Error).message ?? "";
    if (
      /leaves nothing|does not touch/.test(m) ||
      (e as { code?: string }).code === "boolean.miss"
    )
      return 1;
    return null;
  } finally {
    c.dispose();
  }
}

type Maker = (
  cad: Cad,
  host: Part | null,
  id: string,
  P: never,
) => { parts: Part[]; lines: string[] };

/** The kit's kinds for the evaluator: each gives the body it sits on (its seat cut) and its own bodies, kept separate. */
export function kitKinds(cad: Cad) {
  const wrap =
    (kind: string, make: Maker, needsHost: boolean) =>
    (a: EvalArgs<unknown>): EvalOutput<Part> => {
      const src = a.inputs[0]?.value;
      if (needsHost && !(src instanceof Part))
        throw new KernelError(
          `${kind}.input`,
          `${kind} "${a.op.id}" needs input 0: the body it sits on.`,
          `inputs ${JSON.stringify(a.op.inputs)}`,
          'give inputs: ["<body>"]',
        );
      const host = src instanceof Part ? src.copy() : null;
      let made: { parts: Part[]; lines: string[] };
      try {
        made = make(cad, host, a.op.id, a.params as never);
      } catch (e) {
        host?.dispose();
        throw e;
      }
      // how much of a pin shows outside the body it sits in: a pin that ends inside it is said
      if (host && kind === "pin" && made.parts.length <= 4) {
        const shares = made.parts.map((p) => outsideShare(p, host));
        if (shares.length && shares.every((s) => s !== null)) {
          const lo = Math.min(...(shares as number[]));
          made.lines[0] += `; ${Math.round(lo * 100)} % of its volume stands outside "${host.id}"${made.parts.length > 1 ? " (the least of its pins)" : ""}`;
          if (lo < 0.1)
            made.lines.push(
              `warning: ${kind} "${a.op.id}" lies ${Math.round((1 - lo) * 100)} % inside "${host.id}": it will hardly show; move it out, or cut room for it first`,
            );
        }
      }
      const all = host ? [host, ...made.parts] : made.parts;
      const out =
        all.length === 1 ? all[0]! : Part.group(all, host?.id ?? a.op.id);
      if (out !== all[0] || all.length > 1)
        for (const p of all) if (p !== out) p.dispose();
      for (const l of made.lines) addRefLine(out, l);
      // the kit's reply is the feature reply too (a reader of feature replies sees it)
      if (made.lines.length) setFeatureReply(out, made.lines.join("; "));
      return { value: out, names: [...new Set(out.names())] };
    };
  return {
    fastener: wrap("fastener", fastener as Maker, true),
    pin: wrap("pin", pin as Maker, false),
    clip: wrap("clip", clip as Maker, true),
    button: wrap("button", button as Maker, true),
    bracket: wrap("bracket", bracket as Maker, true),
    toothed_ring: wrap("toothed_ring", toothedRing as Maker, false),
  };
}

export const KIT_HELP = [
  "Hardware kit (metres, degrees, world points; each item a separate closed body of few flat faces, named faces, a default material).",
  'fastener: { face: "plate:side_left", kind: "socket" | "hex" | "slot" | "plug", d: 0.004, head_h: 0.0025, washer: { d: 0.0068, h: 0.0006 }, seat: "counterbore" | "boss" | "flush" | { window: [0.008, 0.006], depth: 0.002 }, at: [x, y, z] | [[x, y, z], ...] | { type: "row", from: [x, y, z], to: [x, y, z], count: 4 } }. The reply lists every place in mm.',
  'pin: { faces: ["hinge:side_left", "hinge:side_right"], at: [x, y, z], d: 0.003, ends: "heads" | "clips" | "plain" } (input 0: the body), or { from, to, d }.',
  'clip: { face: "frame:side_left", at: [x, y, z], along: [0, 0, 1], r: 0.002 | around: "cable:skin", width: 0.004, thickness: 0.0008 }.',
  "button: { face, at, size: [0.008, 0.005], depth: 0.0015, height: 0.0008, gap: 0.0004, ribs: 3 }.",
  "bracket: { face, lobes: [{ at, r: 0.004, fastener: { d: 0.003, head_h: 0.002 } }, ...], thickness: 0.003, necks?: 0.004, border: { width: 0.001, drop: 0.001 }, knuckles: [{ at, axis, d: 0.005, length: 0.008, pin: { d: 0.0025 } }] }.",
  'toothed_ring: { d: 0.03, width: 0.006, teeth: 40, tooth_h: 0.0015, slant: 20, section: "flat" | "round", on: "barrel:seg0.round" | axis: [A, B] }.',
].join("\n");

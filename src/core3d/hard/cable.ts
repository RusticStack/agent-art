// Cables, hoses and pipes: one kind `cable`. A cable runs from a point on a face of one part to
// a point on a face of another (or stated points), leaves each end along the face normal for
// `lead` metres, passes optional waypoints, hangs by `sag` metres along gravity (-Y) between
// them or bends with a stated radius, and is swept with a round or flat section. Optional
// collars (a short wider cylinder at each end) and clips (bands at stated distances from end
// a). The result is its own solid with regions <id>:skin, <id>:end_a, <id>:end_b,
// <id>:collar_a, <id>:collar_b, <id>:clip_<k>. Refused with the reason and the place when a
// bend is tighter than the section allows, or when it passes through one of its input parts.

import type { Cad, Frame, Vec3 } from "../backends/cad.ts";
import type { EvalArgs, EvalOutput } from "../doc/rebuild.ts";
import { KernelError, fmt, fmtP } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import type { SectionSpec } from "../kernel/exact/section.ts";
import { outlinePrims, primsToLoop } from "./features-outline.ts";
import { FormError, buildPath } from "./forms.ts";
import type { Leg } from "./forms.ts";

export interface CableEnd {
  /** A face of one of the inputs: the cable starts at its centre (planar: plus `offset`). */
  face?: string;
  /** Metres [across, up] in the face's frame from its centre (planar faces). */
  offset?: [number, number];
  /** A stated point instead of a face. */
  point?: Vec3;
  /** With `point`: the direction the cable leaves it (default toward the next point). */
  normal?: Vec3;
}

export interface CableSpec {
  from: CableEnd;
  to: CableEnd;
  /** Round section radius, metres. With `flat`, ignored. */
  radius?: number;
  /** Flat section [width, thickness] metres, ends rounded. */
  flat?: [number, number];
  /** Straight run out of each end along the face normal, metres (default 4 x radius, at least 0.005). */
  lead?: number;
  /** Waypoints the centreline passes through, metres. */
  via?: Vec3[];
  /** Hanging amount along gravity (-Y) at the middle of each free span, metres. */
  sag?: number;
  /** Bend radius at every corner, metres (default: the largest that fits each corner). */
  bend?: number;
  /** A collar at each end: true for the default (radius 1.5 x, length 3 x the radius). */
  collar?: boolean | { radius?: number; length?: number };
  /** Clips: bands at `at` metres from end a. */
  clips?: { at: number; radius?: number; length?: number }[];
}

export class CableError extends KernelError {}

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
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const across = (n: Vec3): Vec3 =>
  unit(Math.abs(n[1]) > 0.9 ? cross(n, [1, 0, 0]) : cross([0, 1, 0], n));
const DOWN: Vec3 = [0, -1, 0];
/** Samples per hanging span. */
const SAG_SAMPLES = 8;

interface End {
  point: Vec3;
  /** Out of the face (null: toward the next point, no lead). */
  normal: Vec3 | null;
  /** The input part the end sits on, if any. */
  host: number | null;
  label: string;
}

function resolveEnd(
  id: string,
  which: "from" | "to",
  e: CableEnd | undefined,
  inputs: Part[],
  ids: string[],
): End {
  if (!e || (e.face === undefined && e.point === undefined))
    throw new CableError(
      "cable.end",
      `cable "${id}": ${which} needs a face of an input or a point.`,
      `inputs ${JSON.stringify(ids)}`,
      `give ${which}: { face: "<input>:<face>" } or ${which}: { point: [x, y, z] }`,
    );
  if (e.point !== undefined) {
    return {
      point: [...e.point] as Vec3,
      normal: e.normal ? unit(e.normal) : null,
      host: null,
      label: fmtP(e.point),
    };
  }
  const face = e.face!;
  const k = inputs.findIndex((p) =>
    p.names().some((n) => n === face || n.replace(/#\d+$/, "") === face),
  );
  if (k < 0)
    throw new CableError(
      "cable.end",
      `cable "${id}": no input has a face "${face}".`,
      `inputs ${JSON.stringify(ids)}`,
      "name a face of one of the cable's inputs (list them with the input's names)",
    );
  const p = inputs[k];
  const m = p.faceMeasure(
    p.names().find((n) => n === face) ??
      p.names().find((n) => n.replace(/#\d+$/, "") === face)!,
  );
  let point = m.centre;
  let normal = m.normal;
  if (m.planar) {
    const f = p.frameOn(m.name);
    const up = cross(f.normal, f.xDir);
    const [u, v] = e.offset ?? [0, 0];
    point = add(add(f.origin, f.xDir, u), up, v);
    normal = f.normal;
  }
  const on = p.onFace(m.name, add(point, normal, 1e-4), [
    -normal[0],
    -normal[1],
    -normal[2],
  ]);
  if (on) {
    point = on.point;
    normal = on.normal;
  }
  return { point, normal: unit(normal), host: k, label: `"${face}"` };
}

/** Points along a hanging span from a to b (both excluded). */
function hang(a: Vec3, b: Vec3, sag: number): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 1; i < SAG_SAMPLES; i++) {
    const t = i / SAG_SAMPLES;
    out.push(add(add(a, sub(b, a), t), DOWN, sag * 4 * t * (1 - t)));
  }
  return out;
}

/** Point and tangent at `s` metres along the legs. */
function along(legs: Leg[], s: number): { point: Vec3; tangent: Vec3 } | null {
  let acc = 0;
  for (const l of legs)
    for (let i = 0; i + 1 < l.pts.length; i++) {
      const d = len(sub(l.pts[i + 1], l.pts[i]));
      if (acc + d >= s && d > 0) {
        const t = (s - acc) / d;
        return {
          point: add(l.pts[i], sub(l.pts[i + 1], l.pts[i]), t),
          tangent: unit(sub(l.pts[i + 1], l.pts[i])),
        };
      }
      acc += d;
    }
  return null;
}

const legsLength = (legs: Leg[]) =>
  legs.reduce(
    (s, l) =>
      s + l.pts.slice(1).reduce((t, q, i) => t + len(sub(q, l.pts[i])), 0),
    0,
  );

/** A cylinder of `radius` from `o` along `dir` for `length`, every face named `<id>:<role>`. */
function band(
  cad: Cad,
  id: string,
  role: string,
  o: Vec3,
  dir: Vec3,
  radius: number,
  length: number,
): Part {
  const frame: Frame = { origin: o, normal: dir, xDir: across(dir) };
  const c = Part.extrude(cad, {
    id,
    section: { circle: { center: [0, 0], radius }, frame } as SectionSpec,
    distance: length,
  });
  c.rename((f) => `${f.op}:${role}`, { merge: true });
  return c;
}

export interface CableResult {
  part: Part;
  text: string;
  length: number;
  /** Unit directions leaving end a and end b (out of the faces). */
  dirs: [Vec3, Vec3];
  /** Smallest bend radius used, metres (Infinity when straight). */
  smallestBend: number;
}

/** Builds a cable between parts. `inputs` are checked for clearance (the ends' own parts too, past their leads). */
export function buildCable(
  cad: Cad,
  id: string,
  spec: CableSpec,
  inputs: Part[],
  ids: string[] = inputs.map((p) => p.id),
): CableResult {
  const t0 = performance.now();
  const flat = spec.flat;
  const r = flat ? Math.max(flat[0], flat[1]) / 2 : spec.radius;
  if (!(typeof r === "number" && r > 0))
    throw new CableError(
      "cable.section",
      `cable "${id}": needs radius (metres, above 0) or flat: [width, thickness].`,
      JSON.stringify({ radius: spec.radius, flat: spec.flat }),
      "give radius: 0.003, or flat: [0.01, 0.002]",
    );
  const a = resolveEnd(id, "from", spec.from, inputs, ids);
  const b = resolveEnd(id, "to", spec.to, inputs, ids);
  const lead = spec.lead ?? Math.max(4 * r, 0.005);
  const via = (spec.via ?? []).map((v) => [...v] as Vec3);
  // control points: end, lead point, waypoints, lead point, end
  const ctrl: Vec3[] = [a.point];
  const free: Vec3[] = [];
  if (a.normal) free.push(add(a.point, a.normal, lead));
  free.push(...via);
  if (b.normal) free.push(add(b.point, b.normal, lead));
  if (!a.normal && !free.length) free.push(b.point);
  // spans between free points hang
  const sag = spec.sag ?? 0;
  const pts: Vec3[] = [...ctrl];
  free.forEach((q, i) => {
    if (i > 0 && sag > 0) pts.push(...hang(free[i - 1], q, sag));
    pts.push(q);
  });
  if (len(sub(pts[pts.length - 1], b.point)) > 1e-9) pts.push(b.point);
  // corners: the stated radius, or the largest that fits each corner (as the path builder counts room)
  const n = pts.length;
  const radii: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    const u = unit(sub(pts[i], pts[i - 1]));
    const w = unit(sub(pts[i + 1], pts[i]));
    const turn = Math.acos(Math.max(-1, Math.min(1, dot(u, w))));
    if (turn < 1e-6) {
      radii.push(0);
      continue;
    }
    if (spec.bend !== undefined) {
      radii.push(spec.bend);
      continue;
    }
    const before = len(sub(pts[i], pts[i - 1])) * (i === 1 ? 1 : 0.5);
    const after = len(sub(pts[i + 1], pts[i])) * (i === n - 2 ? 1 : 0.5);
    const fit = (Math.min(before, after) / Math.tan(turn / 2)) * 0.98;
    if (!(fit > r * 1.02))
      throw new CableError(
        "cable.tight",
        `cable "${id}": the bend at ${fmtP(pts[i])} m turns ${fmt((turn * 180) / Math.PI)} degrees with room for a radius of ${fmt(fit)} m; the section needs more than ${fmt(r * 1.02)} m.`,
        `between ${fmtP(pts[i - 1])} and ${fmtP(pts[i + 1])} m`,
        sag > 0
          ? "lower the sag, lengthen the lead, or move the waypoints apart"
          : "lengthen the lead or move the waypoints apart so the cable turns less sharply",
      );
    radii.push(fit);
  }
  let built;
  try {
    built = buildPath(id, { points: pts, radii }, r, [0, 0]);
  } catch (e) {
    if (e instanceof FormError) {
      const m = e.message.replace(/^bar "/, 'cable "');
      throw new CableError(
        e.code === "bar.tight" || e.code === "bar.radius"
          ? "cable.tight"
          : "cable.path",
        m.replace(/ Where: .*$/, "").replace(/ Fix: .*$/, ""),
        e.place,
        e.retry.replace(/^give a radius/, "give bend"),
      );
    }
    throw e;
  }
  const section: SectionSpec = flat
    ? (primsToLoop(
        outlinePrims({ rounded: [flat[0], flat[1], flat[1] / 2 - 1e-6] }),
      ) as SectionSpec)
    : ({ circle: { center: [0, 0], radius: r } } as SectionSpec);
  let part: Part;
  try {
    part = Part.sweep(cad, { id, section, path: built.path });
  } catch (e) {
    if (e instanceof KernelError)
      throw new CableError(
        "cable.tight",
        `cable "${id}": the sweep failed: ${e.message}`,
        `from ${a.label} to ${b.label}`,
        "use a larger bend, a smaller radius, or fewer waypoints",
      );
    throw e;
  }
  part.rename(
    (f) =>
      `${id}:${f.role === "cap.start" ? "end_a" : f.role === "cap.end" ? "end_b" : "skin"}`,
    { merge: true },
  );
  const length = legsLength(built.legs);
  // clearance: through an input part (an end's own part only past its lead)
  const tube = Math.PI * r * r;
  inputs.forEach((q, k) => {
    let c: Part | null = null;
    try {
      c = part.copy();
      c.intersect(q.copy());
      const v = c.measure().volume;
      const own = k === a.host || k === b.host;
      // an end sits on its own part's face: allow up to the end's cap touching
      if (v > tube * (own ? 0.002 : 0.0005)) {
        const bb = c.measure().bounds;
        const mid: Vec3 = [
          (bb.min[0] + bb.max[0]) / 2,
          (bb.min[1] + bb.max[1]) / 2,
          (bb.min[2] + bb.max[2]) / 2,
        ];
        let best = 0;
        let bd = Infinity;
        for (let s = 0; s <= length; s += length / 200) {
          const at = along(built.legs, s);
          if (at && len(sub(at.point, mid)) < bd) {
            bd = len(sub(at.point, mid));
            best = s;
          }
        }
        part.dispose();
        throw new CableError(
          "cable.clash",
          `cable "${id}" passes through part "${ids[k]}" (${fmt(v / tube)} m of cable inside it).`,
          `near ${fmtP(mid)} m, ${fmt(best)} m from end a`,
          "add a waypoint via: [[x, y, z]] that goes round it, raise the ends' lead, or lower the sag",
        );
      }
    } catch (e) {
      if (e instanceof CableError) throw e;
      if (!(e instanceof KernelError && e.code === "boolean.empty")) throw e;
    } finally {
      c?.dispose();
    }
  });
  // collars and clips
  const extras: string[] = [];
  if (spec.collar) {
    const cs = typeof spec.collar === "object" ? spec.collar : {};
    const cr = cs.radius ?? r * 1.5;
    const cl = Math.min(cs.length ?? r * 3, lead * 0.9);
    const ends: [Vec3, Vec3 | null, string][] = [
      [a.point, a.normal, "collar_a"],
      [b.point, b.normal, "collar_b"],
    ];
    for (const [p0, nrm, role] of ends) {
      const dir =
        nrm ??
        unit(
          sub(
            role === "collar_a" ? pts[1] : pts[n - 2],
            role === "collar_a" ? pts[0] : pts[n - 1],
          ),
        );
      // a little in from the end so the end's cap stays its own face
      part.join(band(cad, id, role, add(p0, dir, 0.0002), dir, cr, cl));
    }
    extras.push(`collars ${fmt(cr)} m radius, ${fmt(cl)} m long`);
  }
  (spec.clips ?? []).forEach((c, k) => {
    const cr = c.radius ?? r * 1.4;
    const cl = c.length ?? r * 2;
    const at = along(built.legs, c.at - cl / 2);
    if (!at || c.at < 0 || c.at > length)
      throw new CableError(
        "cable.clip",
        `cable "${id}": clip ${k} at ${fmt(c.at)} m is off the cable (0 to ${fmt(length)} m).`,
        "",
        `give at between ${fmt(cl / 2)} and ${fmt(length - cl / 2)} m`,
      );
    part.join(band(cad, id, `clip_${k}`, at.point, at.tangent, cr, cl));
  });
  if (spec.clips?.length) extras.push(`${spec.clips.length} clips`);
  const used = radii.filter((x) => x > 0);
  const smallestBend = used.length ? Math.min(...used) : Infinity;
  const m = part.measure();
  const dirs: [Vec3, Vec3] = [
    a.normal ?? unit(sub(pts[1], pts[0])),
    b.normal ?? unit(sub(pts[n - 2], pts[n - 1])),
  ];
  const text = `cable ${id}: ${fmt(length)} m from ${a.label} to ${b.label}, ${flat ? `flat ${fmt(flat[0])} x ${fmt(flat[1])} m` : `radius ${fmt(r)} m`}, lead ${fmt(lead)} m${sag ? `, sag ${fmt(sag)} m` : ""}${via.length ? `, ${via.length} waypoints` : ""}, ${used.length ? `smallest bend ${fmt(smallestBend)} m` : "straight"}${extras.length ? `, ${extras.join(", ")}` : ""}; clear of ${inputs.length} parts; ${m.closed ? "closed" : "NOT closed"}, ${m.faces} faces, ${((performance.now() - t0) / 1000).toFixed(2)} s.`;
  replies.set(part, text);
  return { part, text, length, dirs, smallestBend };
}

const replies = new WeakMap<Part, string>();

/** The reply line of the cable step that made a part. */
export function cableReply(p: Part): string | undefined {
  return replies.get(p);
}

/** The cable kind for a document evaluator: inputs are the parts it joins and passes. */
export function cableKinds(cad: Cad) {
  type A = EvalArgs<unknown>;
  return {
    cable: (a: A): EvalOutput<Part> => {
      const inputs = a.inputs.map((i) => i.value as Part);
      const r = buildCable(
        cad,
        a.op.id,
        a.params as unknown as CableSpec,
        inputs,
        a.op.inputs,
      );
      return { value: r.part, names: [...new Set(r.part.names())] };
    },
  } satisfies Record<string, (a: A) => EvalOutput<Part>>;
}

/** Help for the cable kind, with a worked example. */
export const CABLE_HELP = [
  "cable (covers hose and pipe; metres; its own solid; inputs: the parts it joins, then parts it must clear).",
  'Example: { from: { face: "a:box.top", offset: [0, 0.01] }, to: { face: "b:box.top" }, radius: 0.003, lead: 0.012, sag: 0.02, collar: true, clips: [{ at: 0.1 }] }. Or from: { point: [x, y, z], normal: [0, 1, 0] }; via: [[x, y, z], ...] waypoints; bend: 0.02 for one bend radius (default the largest that fits); flat: [0.012, 0.002] for a ribbon.',
  "Each end leaves along its face normal for lead; sag hangs each free span along -Y. Regions: <id>:skin, end_a, end_b, collar_a, collar_b, clip_<k>. Refused with the place: a bend tighter than the section, or a cable through one of its inputs (add a waypoint round it).",
].join("\n");

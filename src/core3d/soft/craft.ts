// Kind `craft`: one document for a whole craft built from views. A body list (each a `from_views`
// body, a plate, a bridge, a skin or a stepped body, with mirror, run-ins, continue and welds), joined
// into one piece when asked, and the outline numbers per view (every picture's silhouette against
// the whole model, and per body its own traced outlines against its own triangles), in one call.
// The reply: per body valid or not with its numbers, then the whole model's numbers. Sheets are
// made by the caller from the outline gaps (compare/outlines.ts, `compareOutlines` with `out`).
// Axes: metres, Y up, the craft faces +Z, its left is +X.
import { fitToViews, type FitOutline, type ViewHandle } from "../fit/views.ts";
import { findWalls, wallWords } from "./walls.ts";
import {
  isPanelLook,
  isSeededLook,
  seededLook,
  type PanelLook,
  type SeededLook,
} from "./fvfacets.ts";
import { KernelError } from "../kernel/exact/errors.ts";
import type { MeshKernel } from "../kernel/mesh/index.ts";
import { makeMesh, type RegionMesh, type Vec3 } from "../kernel/mesh/types.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";
import {
  buildBranches,
  type BranchesSpec,
  type BranchLines,
} from "./branches.ts";
import { displaceMesh, type DisplaceSpec } from "./displace.ts";
import { buildFoliage, type FoliageSpec } from "./foliage.ts";
import { buildTrunk, type TrunkSpec } from "./conifer.ts";
import type { CardData } from "./cards.ts";
import { buildSheets, type SheetSpec } from "./sheet.ts";
import {
  outlineNumbers,
  type OutlineGap,
  type OutlineRequest,
} from "../compare/outlines.ts";
import type { References } from "../ref/refset.ts";
import {
  findOutline,
  outlinePoints,
  outlineWorld,
  viewFrame,
} from "../ref/views.ts";
import { buildBridge, type BridgeSpec } from "./bridge.ts";
import {
  buildFromViews,
  specOutlineNames,
  type FromViewsSpec,
} from "./fromviews.ts";
import { fairRefs, fairUsedLine } from "../ref/fairop.ts";
import {
  joinBodies,
  mirrorPair,
  type JoinPart,
  type SeatZone,
} from "./join.ts";
import { seatInto, type SeatOptions } from "./seat.ts";
import { buildPlate, type PlateSpec } from "./plate.ts";
import { buildPlanform, type PlanformSpec } from "./planform.ts";
import { buildCanopy, canopyFoot, topOf, type CanopySpec } from "./canopy.ts";
import { continueInto, runIn, type RunInOptions } from "./runin.ts";
import { buildSkin, type SkinSpec } from "./skin.ts";
import { buildStepped } from "./steps.ts";
import { seamSlivers } from "./seamslivers.ts";
import type { SoftBody } from "./types.ts";
import { redraw, regionFilter } from "./drawn.ts";
import type { MaterialSpec } from "../surface/materials.ts";
import { mainMaterial, materialOfRegion, withMaterial } from "./rails-paint.ts";
import { bodySubmesh } from "../kernel/mesh/submesh.ts";
import { buildTube, type TubeSpec } from "./tube.ts";
import { meshLines, type BodyLines } from "./mesh-lines.ts";
import { LineError } from "./rails-lines.ts";
import {
  buildRailsGroup,
  sharesOf,
  type RailsBody,
  type RailsSpec,
} from "./rails.ts";

type V2 = [number, number];

/** A plate whose corners are read off a traced outline: top view (y stated) or side view (x stated). */
export interface PlateFromOutline extends Omit<PlateSpec, "outline"> {
  outline: string | Vec3[];
  picture?: string;
  /** Height of a top-view outline (or x of a side-view outline), metres. */
  y?: number;
  x?: number;
  /** Picture pixels between corners read off the outline (default 12). */
  step?: number;
  /**
   * A surface that droops or rises from its root (a stabiliser traced from above): an outline
   * traced in the rear or front view whose middle line gives the root height and the slope out to
   * the tip. Sets `y` and `dihedral` (both may still be stated to override one).
   */
  droop?: string;
}

/** Root height and dihedral of a top-view plate from a rear or front outline's middle line. */
export function droopFrom(
  refs: References,
  s: PlateFromOutline,
  origin: CraftSpec["origin_px"],
): { y: number; dihedral: number; words: string } {
  const o = findOutline(refs, s.droop!);
  const f = viewFrame(refs, o.picture, { origin_px: origin });
  if (f.view !== "back" && f.view !== "front")
    throw fail(
      `droop: outline ${o.name} is in the ${f.view} view; it must be traced in the rear or front view`,
      o.name,
      '{ "droop": "back_fin" }',
    );
  const plan = findOutline(refs, s.outline as string, s.picture);
  const pf = viewFrame(refs, plan.picture, { origin_px: origin });
  const xs = outlineWorld(plan, pf, 4).map((p) => p[0]);
  const rootX = Math.min(...xs.map((x) => Math.abs(x)));
  const tipX = Math.max(...xs.map((x) => Math.abs(x)));
  // the middle line: in bins across |x|, the middle of the outline's height there, on the side the
  // outline is traced (a mirrored surface may be traced on the other side in the rear view)
  const all = outlineWorld(o, f, 1);
  const side = Math.sign(all.reduce((a, p) => a + p[0], 0)) || 1;
  const pts = all.filter((p) => Math.sign(p[0]) === side);
  const bins = 12;
  const mid: [number, number][] = [];
  for (let k = 0; k < bins; k++) {
    const a = rootX + ((tipX - rootX) * k) / bins;
    const b = rootX + ((tipX - rootX) * (k + 1)) / bins;
    const ys = pts
      .filter((p) => Math.abs(p[0]) >= a && Math.abs(p[0]) < b)
      .map((p) => p[1]);
    if (ys.length >= 2)
      mid.push([(a + b) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]);
  }
  if (mid.length < 2)
    throw fail(
      `droop: outline ${o.name} has too little of it between the plate's root (x ${rootX.toFixed(2)} m) and tip (x ${tipX.toFixed(2)} m)`,
      o.name,
      "trace the surface in the rear view from its root to its tip",
    );
  const n = mid.length;
  const mx = mid.reduce((a, p) => a + p[0], 0) / n;
  const my = mid.reduce((a, p) => a + p[1], 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (const [x, y] of mid) {
    sxy += (x - mx) * (y - my);
    sxx += (x - mx) ** 2;
  }
  const slope = sxx > 0 ? sxy / sxx : 0;
  const y = my + slope * (rootX - mx);
  const dihedral = (Math.atan(slope) * 180) / Math.PI;
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  return {
    y,
    dihedral,
    words: `droop from ${o.name} (${f.view} view, middle line over ${n} places from x ${r3(rootX)} to ${r3(tipX)} m): root height ${r3(y)} m, ${dihedral < 0 ? "droops" : "rises"} ${r3(Math.abs(dihedral))} deg (dihedral ${r3(dihedral)})`,
  };
}

export interface CraftBody {
  name: string;
  kind:
    | "from_views"
    | "plate"
    | "bridge"
    | "skin"
    | "steps"
    | "planform"
    | "canopy"
    | "rails"
    | "tube"
    | "branches"
    | "sheet"
    | "foliage"
    | "trunk";
  spec: Record<string, unknown>;
  /** Also a mirror image across x 0 (built once, joined as two). */
  mirror?: boolean;
  /** Grow this body's end into an earlier body. */
  run_in?:
    (RunInOptions & { into: string }) | (RunInOptions & { into: string })[];
  /** This body's end section becomes an earlier body's start. */
  continue?: { into: string; length: number };
  /** Join: weld this body into another (default depth 0.05 m). */
  weld?: { into: string; depth?: number };
  /** Its own traced outlines, compared with its own triangles. */
  outlines?: string[];
  /**
   * Fit numbers of this body's spec to the views before it is built: each handle names a path in
   * the spec ("x", "thick.root", "sections.0.at"), its start value and its range; the outlines
   * are compared with this body alone (`mirrored`: the outline traces one side).
   */
  fit?: {
    handles: (ViewHandle & { path?: string })[];
    outlines: (string | FitOutline)[];
  };
  /**
   * Place the built body where one outline in one view has it: the body moves in that view's
   * plane only (in the front or rear view: height and width), so the middle of its silhouette
   * there meets the middle of the outline. A mirrored body is measured on the outline's side.
   * `{ "outline": "front_pod" }`; `"keep": ["x"]` holds an axis.
   */
  place?: { outline: string; picture?: string; keep?: ("x" | "y" | "z")[] };
  /** false: this body builds on the traces as they are, not on their fair versions. */
  fair?: boolean;
  /**
   * One material for every triangle of this body (a preset name such as "glass", or a name in the
   * craft's `materials`); regions already painted keep their own.
   */
  material?: string;
  /**
   * Frames, grooves and creases along lines on this body's faces, any kind (soft/mesh-lines.ts;
   * the same statements as a rails body's `frames`, `grooves`, `creases` along a `line`); cut
   * after it is built, before `place` moves it.
   */
  lines?: BodyLines;
  /**
   * Seat this body into the body it stands on before the join (soft/seat.ts): where its foot stands
   * off that body by under `near` (default 0.01 m) or lies inside it by under `overlap` (default
   * 0.02 m), the foot is extended along `dir` (default down) until it is `overlap` inside. A body
   * whose spec has `on` (from_views, canopy) is seated on that body by default; `false` turns it off.
   */
  seat?: false | { on?: string; near?: number; overlap?: number; dir?: Vec3 };
  /**
   * Move this body's surface along its normals by a stated pattern, real metres (soft/displace.ts):
   * `{ "kind": "furrows", "depth": 0.08, "wavelength": 0.35 }`. A branches or foliage body takes it
   * in its own spec (in its field, before faceting); any other body is split and moved.
   */
  displace?: DisplaceSpec;
}

/** A body moved so its silhouette's middle in one view meets an outline's (see CraftBody.place). */
export function placeByView(
  refs: References,
  b: SoftBody,
  it: Pick<CraftBody, "name" | "place" | "mirror">,
  origin: CraftSpec["origin_px"],
): string {
  const pl = it.place!;
  const o = findOutline(refs, pl.outline, pl.picture);
  const f = viewFrame(refs, o.picture, { origin_px: origin });
  const box = (pts: [number, number][]) => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const [x, y] of pts) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    return [(x0 + x1) / 2, (y0 + y1) / 2] as V2;
  };
  const target = f.toWorld(box(outlinePoints(o, 1) as V2[]));
  const P = b.mesh.positions;
  // a mirrored body: the copy on the outline's side
  const cx = (() => {
    let s = 0;
    for (let i = 0; i < P.length; i += 3) s += P[i];
    return s / (P.length / 3);
  })();
  const flip =
    !!it.mirror &&
    Math.sign(cx) !== Math.sign(target[0]) &&
    Math.abs(target[0]) > 1e-6;
  const px: V2[] = [];
  for (let i = 0; i < P.length; i += 3)
    px.push(f.projector.px([flip ? -P[i] : P[i], P[i + 1], P[i + 2]]) as V2);
  const now = f.toWorld(box(px));
  const d: Vec3 = [0, 1, 2].map((k) => target[k] - now[k]) as Vec3;
  for (const a of pl.keep ?? []) d["xyz".indexOf(a)] = 0;
  if (flip) d[0] = -d[0];
  for (let i = 0; i < P.length; i += 3) {
    P[i] += d[0];
    P[i + 1] += d[1];
    P[i + 2] += d[2];
  }
  for (const l of b.lines)
    l.points = l.points.map(
      (p) => [p[0] + d[0], p[1] + d[1], p[2] + d[2]] as Vec3,
    );
  for (const l of b.landmarks)
    l.at = [l.at[0] + d[0], l.at[1] + d[1], l.at[2] + d[2]] as Vec3;
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const moved = ["x", "y", "z"]
    .map((a, k) =>
      Math.abs(d[k]) > 5e-4 ? `${a} ${d[k] > 0 ? "+" : ""}${r3(d[k])}` : "",
    )
    .filter(Boolean);
  return `placed by ${o.name} in the ${f.view} view: moved ${moved.length ? `${moved.join(", ")} m` : "0 m (already there)"}; its silhouette's middle there was [${now.map(r3).join(", ")}] m, now the outline's [${target.map(r3).join(", ")}] m (the axis across the view not moved)`;
}

export interface CraftSpec {
  bodies: CraftBody[];
  /** true: one closed piece (the union); false or left out: the bodies side by side. */
  join?: boolean;
  /** Join: re-mesh the seams' slivers (default true). */
  slivers?: boolean;
  /** Outline numbers per view: true (default) every picture's silhouette; "none" to skip. */
  compare?: boolean | "none";
  tolerance?: number;
  origin_px?: Record<string, V2>;
  /**
   * The whole joined craft as flat facets of irregular triangles and quads between kept creases
   * and seams, sized by `size` metres: `{ "method": "seeded", "size": 0.3 }`. Or
   * `{ "method": "panels", "size": 0.6, "tolerance": 0.02 }`: every from_views body without its own
   * facets is built as flat panels before the join.
   */
  facets?: SeededLook | PanelLook;
  /**
   * Walls: flat faces taller than this (metres, default 0.2) that stand nearly square to the
   * surface round them and are not stated steps are named in the reply; false: no check.
   */
  walls?: number | false;
  /**
   * true (default): every outline with a fair version (trace op `fair`) is built from that version;
   * "auto": outlines without one are faired with the defaults first; false: the traces as they are.
   * The numbers are always measured against the traces.
   */
  fair?: boolean | "auto";
  /** Materials by name for the bodies' `material` and paints, beside the presets. */
  materials?: Record<string, MaterialSpec>;
}

export interface CraftResult extends SoftBody {
  craft: {
    bodies: {
      name: string;
      ok: boolean;
      message: string;
      gaps: OutlineGap[];
    }[];
    gaps: OutlineGap[];
    /**
     * Materials by name from the bodies that state them (rails bodies' `materials`); a triangle
     * carries its own in its region name as `~<material>` (soft/rails-paint.ts).
     */
    materials: Record<string, MaterialSpec>;
    /** Each branches body's centre lines (with flanges), ready as a bark pattern's `paths`. */
    frames?: Record<string, BranchLines[]>;
    /** Each card foliage body's cards (mesh, atlas UVs, bent normals, colours, sway): the export's `cards`. */
    cards?: Record<string, CardData>;
  };
}

const fail = (cause: string, place: string, retry: string) =>
  new KernelError("craft.spec", cause, place, retry);

function concat(list: RegionMesh[]): RegionMesh {
  const pos: number[] = [];
  const tri: number[] = [];
  const reg: number[] = [];
  const names: string[] = [];
  for (const m of list) {
    const base = pos.length / 3;
    const r0 = names.length;
    for (const v of m.positions) pos.push(v);
    for (const t of m.triangles) tri.push(t + base);
    for (const r of m.region) reg.push(r + r0);
    names.push(...m.regions.map((r) => r.name));
  }
  return makeMesh({
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: names,
  });
}

/** A plate spec with corners read off a traced outline. */
export function plateFromOutline(
  refs: References,
  s: PlateFromOutline,
  origin: CraftSpec["origin_px"],
): PlateSpec {
  if (typeof s.outline !== "string") return s as PlateSpec;
  const o = findOutline(refs, s.outline, s.picture);
  const f = viewFrame(refs, o.picture, { origin_px: origin });
  const pts = outlineWorld(o, f, s.step ?? 12).map(
    (p) =>
      [
        s.x !== undefined ? s.x : p[0],
        s.y !== undefined ? s.y : p[1],
        p[2],
      ] as Vec3,
  );
  const {
    outline: _o,
    picture: _p,
    x: _x,
    y: _y,
    step: _s,
    droop: _d,
    ...rest
  } = s;
  return { ...(rest as Omit<PlateSpec, "outline">), outline: pts };
}

/**
 * A plate traced in the top view and turned less than 45 degrees stands nearer flat than upright:
 * a fin that stands up is traced in the side view instead. The warning names the call that does it.
 */
export function plateLying(
  refs: References,
  s: PlateFromOutline,
): string | null {
  if (typeof s.outline !== "string") return null;
  let view = "";
  try {
    view = findOutline(refs, s.outline, s.picture).picture;
    view = refs.pictures.find((p) => p.name === view)?.view ?? "";
  } catch {
    return null;
  }
  if (view !== "top" && view !== "bottom") return null;
  // its droop read from a rear or front outline: the top view is its plan, nothing to warn of
  if (s.droop) return null;
  const d = Math.abs(s.dihedral ?? 0);
  if (d >= 45) return null;
  return `warning: this plate is traced in the ${view} view and turned ${s.dihedral ?? 0} deg, so it lies ${d} deg from flat. Right for a surface that sticks out sideways (a stabiliser, a wing): read its root height and droop from the rear view with "droop": "<rear outline>". If it stands up instead (a fin), trace it in the side view: { "kind": "from_views", "spec": { "along": "y", "plan": "<side view outline>", "thick": { "root": 0.1, "tip": 0.04 }, "section": { "family": "wedge" }, "cant": 15, "x": <root x>, "on": "<body under it>" } }`;
}

/** Set a number at a dot path in a copy of a spec ("thick.root", "sections.0.at"). */
function setPath(
  spec: Record<string, unknown>,
  path: string,
  v: number,
): Record<string, unknown> {
  const out = JSON.parse(JSON.stringify(spec)) as Record<string, unknown>;
  const keys = path.split(".");
  let o = out as Record<string, unknown>;
  for (const k of keys.slice(0, -1)) {
    if (typeof o[k] !== "object" || o[k] === null) o[k] = {};
    o = o[k] as Record<string, unknown>;
  }
  o[keys[keys.length - 1]] = v;
  return out;
}

/** A body's `fit`: its spec numbers fitted to its outlines (fit/views.ts), the spec with the values. */
function fitBody(
  it: CraftBody,
  spec: Record<string, unknown>,
  buildOne: (it: CraftBody, s: Record<string, unknown>) => SoftBody,
  refs: References,
  origin: CraftSpec["origin_px"],
  tolerance?: number,
): { spec: Record<string, unknown>; lines: string[] } {
  const f = it.fit!;
  if (!f.handles?.length || !f.outlines?.length)
    throw fail(
      `body ${it.name}: fit needs handles and outlines`,
      it.name,
      '{ "fit": { "handles": [{ "name": "x", "path": "x", "value": 0.5, "min": 0.3, "max": 0.8 }], "outlines": ["front_fin"] } }',
    );
  const withValues = (v: Record<string, number>) => {
    let s2 = spec;
    for (const h of f.handles) s2 = setPath(s2, h.path ?? h.name, v[h.name]);
    return s2;
  };
  const r = fitToViews({
    handles: f.handles.map(({ path: _p, ...h }) => h),
    build: (v) => buildOne(it, withValues(v)).mesh,
    refs,
    outlines: f.outlines.map((o) =>
      typeof o === "string" ? { outline: o } : o,
    ),
    ...(tolerance !== undefined ? { tolerance } : {}),
    ...(origin ? { origin_px: origin } : {}),
  });
  return {
    spec: withValues(r.values),
    lines: r.lines.map((l) => `fit: ${l}`),
  };
}

/**
 * The bodies welded (directly or through another) into the named ones: left out of a join with
 * them, since they would float.
 */
export function weldedInto(
  bodies: Pick<CraftBody, "name" | "weld">[],
  out: string[],
): string[] {
  const left = new Set(out);
  const added: string[] = [];
  for (let grew = true; grew;) {
    grew = false;
    for (const it of bodies)
      if (!left.has(it.name) && it.weld && left.has(it.weld.into)) {
        left.add(it.name);
        added.push(it.name);
        grew = true;
      }
  }
  return added;
}

/**
 * The craft reply's first line. When bodies were left out of the join (not valid, or welded into
 * one that is not) or the join failed, it says so first and names which numbers do not cover them.
 */
export function craftHeadline(o: {
  op: string;
  bodies: string[];
  mirrored: number;
  valid: number;
  joined: boolean;
  meshOk: boolean;
  meshMessage: string;
  triangles: number;
  leftOut: string[];
  joinFailed: boolean;
}): string {
  const base = `craft ${o.op}: ${o.bodies.length} bodies (${o.mirrored} mirrored), ${o.valid} valid${o.joined ? `; joined: ${o.meshOk ? "one closed, valid piece" : `NOT valid: ${o.meshMessage}`}` : ""}, ${o.triangles} triangles`;
  const kept = o.bodies.filter((b) => !o.leftOut.includes(b));
  if (o.leftOut.length)
    return `craft ${o.op}: ${o.leftOut.length} of ${o.bodies.length} bodies LEFT OUT of the join (${o.leftOut.join(", ")}): the triangles, validity and every outline number below are of ${kept.length ? kept.join(", ") : "nothing"} only, not of the whole craft; fix the left-out bodies first (their lines below say why). ${base.slice(`craft ${o.op}: `.length)}`;
  if (o.joinFailed)
    return `craft ${o.op}: the JOIN FAILED, so the bodies lie side by side (not one piece; the join's line below says why). ${base.slice(`craft ${o.op}: `.length)}`;
  return base;
}

/**
 * Materials complete: a triangle the join left without a material (a weld, a seam, a piece
 * of a body whose own regions carry one) takes the material on most of its body's area (the body
 * is its region's name before ":"). Regions are renamed in place. The line counts what is left
 * without one (bodies that state no material at all). Nothing when no triangle has a material.
 */
export function fillMaterials(mesh: RegionMesh): {
  filled: number;
  left: number;
  line: string;
} {
  const bodyOf = (n: string) => {
    const i = n.indexOf(":");
    return i < 0 ? n : n.slice(0, i);
  };
  const any = mesh.regions.some((r) => materialOfRegion(r.name));
  if (!any) return { filled: 0, left: 0, line: "" };
  const main = new Map<string, string | null>();
  const regionBody = mesh.regions.map((r) => bodyOf(r.name));
  for (const b of new Set(regionBody))
    main.set(
      b,
      mainMaterial(mesh, (t) => regionBody[mesh.region[t]] === b),
    );
  const count = new Uint32Array(mesh.regions.length);
  for (let t = 0; t < mesh.region.length; t++) count[mesh.region[t]]++;
  let filled = 0;
  let left = 0;
  const bare = new Set<string>();
  mesh.regions = mesh.regions.map((r, i) => {
    if (materialOfRegion(r.name)) return r;
    const m = main.get(regionBody[i]);
    if (!m) {
      left += count[i];
      if (count[i]) bare.add(regionBody[i]);
      return r;
    }
    filled += count[i];
    return { ...r, name: withMaterial(r.name, m) };
  });
  return {
    filled,
    left,
    line: `materials complete: ${filled} triangles without one (welds, seams) took their body's main material${left ? `; ${left} triangles have none (bodies with no material stated: ${[...bare].join(", ")}); state "material" on them` : "; every triangle has a material"}`,
  };
}

/** Bodies this close where a union fails (metres) are seated one into the other and joined again. */
export const GRAZE_NEAR = 0.01;

/** The body a craft body is seated on and how (CraftBody.seat; `on` in its spec by default). */
export function seatOn(it: CraftBody): (SeatOptions & { on: string }) | null {
  if (it.seat === false) return null;
  const s = it.seat ?? {};
  const fromSpec = (it.spec as { on?: unknown } | undefined)?.on;
  const on =
    s.on ??
    (typeof fromSpec === "string"
      ? fromSpec
      : typeof fromSpec === "object" && fromSpec !== null
        ? (fromSpec as { body?: string }).body
        : undefined);
  if (!on) return null;
  // a thin body stationed up the span (a fin) stands on its root: its own direction is not down
  if (!it.seat && (it.spec as { along?: string }).along === "y") return null;
  return { ...s, on };
}

/** Evaluate a craft document (see the module comment). */
export function buildCraft(
  op: string,
  spec: CraftSpec,
  opts: { refs: References; kernel?: MeshKernel },
): CraftResult {
  const refs = opts.refs;
  // the bodies build on the fair outlines; every number is measured against the traces (refs)
  const fair =
    spec.fair === false ? null : fairRefs(refs, { auto: spec.fair === "auto" });
  const refsFor = (it: CraftBody): References =>
    fair && it.fair !== false ? fair.refs : refs;
  if (!spec.bodies?.length)
    throw fail(
      "a craft needs a body list",
      op,
      '{ "bodies": [{ "name": "hull", "kind": "from_views", "spec": { "plan": "top_hull", "profile": "left_hull" } }] }',
    );
  const origin = spec.origin_px;
  const built = new Map<string, SoftBody>();
  const lines: string[] = [];
  const need = (name: string, by: string): SoftBody => {
    const b = built.get(name);
    if (!b)
      throw fail(
        `${by} needs body "${name}", which is not built before it`,
        by,
        `list "${name}" earlier in bodies; built so far: ${[...built.keys()].join(", ") || "none"}`,
      );
    return b;
  };
  // a canopy's plan: its outline in metres [x, z], or a traced top-view outline's points
  const canopyPlan = (
    cs: CanopySpec,
    name: string,
    refs: ReturnType<typeof refsFor>,
  ): V2[] => {
    if (typeof cs.outline !== "string") return cs.outline;
    const o = findOutline(refs, cs.outline);
    const f = viewFrame(refs, o.picture, { origin_px: origin });
    if (f.view !== "top" && f.view !== "bottom")
      throw fail(
        `canopy ${name}: outline ${o.name} is in the ${f.view} view; its plan is a top-view outline`,
        name,
        '{ "outline": "top_canopy" }',
      );
    return outlineWorld(o, f, 4).map((p) => [p[0], p[2]] as V2);
  };
  // rails bodies that share a rail of an earlier one: built with it as one mesh; here they keep
  // their own reply and an empty mesh (the joined piece is the host's)
  const railsShared = new Map<string, RailsBody>();
  /** A rails body built in another's piece: the name of that piece (its triangles are there). */
  const sharedHost = new Map<string, string>();
  const buildOne = (it: CraftBody, s: Record<string, unknown>): SoftBody => {
    let b: SoftBody;
    const refs = refsFor(it);
    switch (it.kind) {
      case "rails": {
        const rs = s as unknown as RailsSpec;
        const done = railsShared.get(it.name);
        if (done) {
          b = done;
          break;
        }
        if (it.mirror && rs.mirror !== false)
          throw fail(
            `rails ${it.name} is a half section mirrored about x 0 already; "mirror": true would build it twice`,
            it.name,
            'leave out "mirror" (or state "mirror": false in its spec for a ring off the centre line)',
          );
        // every rails body joined to this one by shares (in either direction, through any chain):
        // built together as one mesh, in the document's order
        const railsBodies = spec.bodies.filter((c) => c.kind === "rails");
        const group = new Set<string>([it.name]);
        for (let grew = true; grew;) {
          grew = false;
          for (const c of railsBodies)
            for (const sh of sharesOf(c.spec as unknown as RailsSpec)) {
              const a = group.has(c.name);
              const h = group.has(sh.of);
              if (a !== h) {
                group.add(a ? sh.of : c.name);
                grew = true;
              }
            }
        }
        const members = railsBodies.filter(
          (c) => group.has(c.name) && c.name !== it.name,
        );
        const missing = [...group].filter(
          (n) => n !== it.name && !members.some((c) => c.name === n),
        );
        if (missing.length)
          throw fail(
            `rails ${it.name}: it shares rails with ${missing.join(", ")}, which ${missing.length === 1 ? "is" : "are"} not rails bodies of this craft`,
            it.name,
            "list each shared body as a rails body before the body that shares it",
          );
        const g = buildRailsGroup(
          [
            { op: it.name, spec: rs },
            ...members.map((c) => ({
              op: c.name,
              spec: c.spec as unknown as RailsSpec,
            })),
          ],
          { refs, ...(origin ? { origin_px: origin } : {}) },
        );
        b = g.bodies[0];
        b.report = [b.report[0], ...g.words, ...b.report.slice(1)];
        members.forEach((c, i) => {
          const own = g.bodies[i + 1];
          const empty = makeMesh({ positions: [], triangles: [] });
          empty.check = g.mesh.check;
          sharedHost.set(c.name, it.name);
          railsShared.set(c.name, {
            ...own,
            mesh: empty,
            report: [
              `${own.report[0]}; its triangles are in ${it.name}'s piece`,
              ...own.report.slice(1),
            ],
          });
        });
        break;
      }
      case "from_views":
        b = buildFromViews(
          it.name,
          {
            ...(origin ? { origin_px: origin } : {}),
            ...s,
            ...(it.fair === false || !fair ? { fair: false } : {}),
          } as unknown as FromViewsSpec,
          { refs, bodies: built },
        );
        break;
      case "plate": {
        let ps = s as unknown as PlateFromOutline;
        let droopWords = "";
        if (ps.droop) {
          const d = droopFrom(refs, ps, origin);
          droopWords = d.words;
          ps = {
            ...ps,
            y: ps.y ?? d.y,
            dihedral: ps.dihedral ?? d.dihedral,
          };
        }
        b = buildPlate(it.name, plateFromOutline(refs, ps, origin));
        const lying = plateLying(refs, ps);
        const extra = [droopWords, lying].filter((x): x is string => !!x);
        if (extra.length)
          b.report = [b.report[0], ...extra, ...b.report.slice(1)];
        break;
      }
      case "bridge": {
        const bs = s as unknown as BridgeSpec & {
          from?: { body?: string };
          to?: { body?: string };
        };
        if (!bs.from?.body)
          throw fail(
            `bridge ${it.name} needs from.body: the body its inner end lies on`,
            it.name,
            '{ "from": { "body": "hull", "line": "crease.chine_l" }, "to": { "body": "pod" } }',
          );
        b = buildBridge(
          it.name,
          { ...(origin ? { origin_px: origin } : {}), ...bs },
          need(bs.from.body, it.name),
          bs.to?.body ? need(bs.to.body, it.name) : null,
          { refs },
        );
        break;
      }
      case "skin":
        b = buildSkin(it.name, s as unknown as SkinSpec);
        break;
      case "planform": {
        // one skin for hull, wings and pods: a plan and span stations (soft/planform.ts); a
        // faceted canopy on it gives it its foot as a hard panel line (they share that edge row)
        const ps = s as { facets?: PlanformSpec["facets"] };
        const feet = ps.facets
          ? spec.bodies.flatMap((c) => {
              const cs = (c.spec ?? {}) as unknown as CanopySpec;
              if (c.kind !== "canopy" || cs.on !== it.name || !cs.facets)
                return [];
              const fo = typeof cs.facets === "object" ? cs.facets : {};
              const { zs, ws } = canopyFoot(
                canopyPlan(cs, c.name, refsFor(c)),
                fo.along,
              );
              return [
                {
                  name: `canopy ${c.name} foot`,
                  pts: zs.map((z, j) => [ws[j], z] as V2),
                },
              ];
            })
          : [];
        b = buildPlanform(
          it.name,
          {
            ...(origin ? { origin_px: origin } : {}),
            ...s,
            ...(feet.length
              ? {
                  facets: {
                    ...ps.facets!,
                    lines: [...(ps.facets!.lines ?? []), ...feet],
                  },
                }
              : {}),
            ...(it.fair === false || !fair ? { fair: false } : {}),
          } as unknown as PlanformSpec,
          { refs },
        );
        break;
      }
      case "steps":
        b = buildStepped(it.name, s as never, buildSkin);
        break;
      case "canopy": {
        // a bubble seated on an earlier body's top (soft/canopy.ts)
        const cs = s as unknown as CanopySpec;
        if (!cs.on)
          throw fail(
            `canopy ${it.name} needs "on": the body it sits on`,
            it.name,
            '{ "on": "body", "outline": [[-0.3, 3.4], [0.3, 3.4], [0.3, 1.6], [-0.3, 1.6]], "height": 0.25 }',
          );
        const under = need(cs.on, it.name) as SoftBody & {
          planform?: { heights: (x: number, z: number) => { top: number } };
        };
        // faceted: on the body as built (its panels); smooth: on its smooth top
        const base =
          under.planform && !cs.facets
            ? (x: number, z: number) => under.planform!.heights(x, z).top
            : (x: number, z: number) => topOf(under.mesh, x, z);
        // on a rails body: its foot on a stated rail over a stretch of stations (`row`), its plan
        // that row and its mirror when no outline is given
        const railsUnder = (under as Partial<RailsBody>).rails;
        const row = (
          cs as CanopySpec & {
            row?: { rail: string; from?: number; to?: number };
          }
        ).row;
        let railRow: V2[] | undefined;
        if (row) {
          if (!railsUnder)
            throw fail(
              `canopy ${it.name}: "row" puts its foot on a rail of a rails body; ${cs.on} is not one`,
              it.name,
              '{ "outline": [[-0.3, 3.4], [0.3, 3.4], [0.3, 1.6], [-0.3, 1.6]] }',
            );
          const zs = railsUnder.stations.filter(
            (z) =>
              z >= (row.from ?? -Infinity) - 1e-9 &&
              z <= (row.to ?? Infinity) + 1e-9,
          );
          railRow = zs
            .map((z) => railsUnder.at(row.rail, z))
            .filter((p): p is Vec3 => !!p)
            .map((p) => [Math.abs(p[0]), p[2]] as V2);
          if (railRow.length < 2)
            throw fail(
              `canopy ${it.name}: rail ${row.rail} of ${cs.on} has fewer than two stations between z ${row.from} and ${row.to}`,
              it.name,
              `name one of ${railsUnder.names.join(", ")} and a stretch over two or more of its stations (${railsUnder.stations.join(", ")})`,
            );
        }
        const plan =
          railRow && typeof cs.outline !== "string" && !cs.outline?.length
            ? [
                ...railRow,
                ...[...railRow].reverse().map((p) => [-p[0], p[1]] as V2),
              ]
            : canopyPlan(cs, it.name, refs);
        // its back sloping into a stated block: that block's front face and top there
        let back = cs.back;
        if (back?.into && (back.z === undefined || back.y === undefined)) {
          const blk = need(back.into, it.name);
          const P = blk.mesh.positions;
          let zf = -Infinity;
          for (let i = 2; i < P.length; i += 3) zf = Math.max(zf, P[i]);
          const zIn = back.z ?? zf - 0.02;
          back = {
            ...back,
            z: zIn,
            y: back.y ?? topOf(blk.mesh, 0, zIn) ?? undefined,
          };
        }
        // faceted on a panelled planform: its foot is the edge row that body built for it
        const footRow = railRow
          ? railRow
          : cs.facets
            ? (
                under as SoftBody & {
                  planform?: {
                    plan?: { layout?: { name?: string; pts: V2[] }[] };
                  };
                }
              ).planform?.plan?.layout?.find(
                (l) => l.name === `canopy ${it.name} foot`,
              )?.pts
            : undefined;
        // faired into the host's rails behind its back: the host station `length` behind the row's
        // rear end (the nearest one), the stated rails' points there, foot to centre
        let fairRing: CanopySpec["fairRing"];
        if (cs.fair) {
          if (!railsUnder || !row || !railRow)
            throw fail(
              `canopy ${it.name}: "fair" runs its back onto rails of a rails body; give "row" on a rails body`,
              it.name,
              '{ "row": { "rail": "canopy_foot", "from": -2.2, "to": 1.5 }, "fair": { "onto": ["canopy_foot", "spine", "top_centre"], "length": 1 } }',
            );
          // onto another rails body built before it, or the one it stands on
          const hostName = cs.fair.body ?? cs.on;
          const host = cs.fair.body
            ? (need(cs.fair.body, it.name) as Partial<RailsBody>).rails
            : railsUnder;
          if (!host)
            throw fail(
              `canopy ${it.name}: "fair" names body ${hostName}, which is not a rails body`,
              it.name,
              `name a rails body built before ${it.name}`,
            );
          const zBack = Math.min(...railRow.map((p) => p[1]));
          const want = zBack - cs.fair.length;
          const behind = host.stations.filter((z) => z < zBack - 1e-6);
          if (!behind.length)
            throw fail(
              `canopy ${it.name}: ${hostName} has no station behind the canopy's back at z ${zBack}`,
              it.name,
              `start the row at a station of ${hostName} with one behind it`,
            );
          const zf = behind.reduce((a, z) =>
            Math.abs(z - want) < Math.abs(a - want) ? z : a,
          );
          const pts = cs.fair.onto.map((r) => {
            const p = host.at(r, zf);
            if (!p)
              throw fail(
                `canopy ${it.name}: "fair" names rail "${r}", which ${hostName} does not have (${host.names.join(", ")})`,
                it.name,
                "name the host's rails from the canopy foot's rail to the centre line",
              );
            return [Math.abs(p[0]), p[1], p[2]] as Vec3;
          });
          fairRing = {
            z: zf,
            pts,
            words: `${hostName}'s ${cs.fair.onto.join(", ")} at its station z ${zf} (${Math.round((zBack - zf) * 1000) / 1000} m behind its back${Math.abs(zBack - zf - cs.fair.length) > 1e-6 ? `; ${cs.fair.length} m asked, the nearest station taken` : ""})`,
          };
        }
        const { row: _row, ...csNoRow } = cs as CanopySpec & { row?: unknown };
        b = buildCanopy(
          it.name,
          {
            ...csNoRow,
            // a foot on a rail: one canopy station per body station (no points between them)
            ...(railRow && cs.facets
              ? {
                  facets: {
                    along: 1,
                    ...(typeof cs.facets === "object" ? cs.facets : {}),
                  },
                }
              : {}),
            outline: plan,
            ...(back ? { back } : {}),
            ...(fairRing ? { fairRing } : {}),
            ...(footRow ? { foot: footRow } : {}),
          },
          base,
        );
        if (typeof cs.outline === "string")
          b.report = [
            b.report[0],
            `canopy ${it.name}: its plan is the traced outline ${cs.outline} (${plan.length} points)`,
            ...b.report.slice(1),
          ];
        break;
      }
      case "tube":
        b = buildTube(it.name, s as unknown as TubeSpec);
        break;
      case "branches":
        b = buildBranches(it.name, s as unknown as BranchesSpec, opts.kernel);
        break;
      case "sheet":
        b = buildSheets(it.name, s as unknown as SheetSpec);
        break;
      case "foliage":
        b = buildFoliage(
          it.name,
          s as unknown as FoliageSpec,
          opts.kernel,
          built,
        );
        break;
      case "trunk":
        b = buildTrunk(it.name, s as unknown as TrunkSpec);
        break;
      default:
        throw fail(
          `body ${it.name}: kind "${String(it.kind)}" is not one of from_views, planform, canopy, plate, bridge, skin, steps, rails, tube, branches, sheet, foliage, trunk`,
          it.name,
          '{ "kind": "from_views" }',
        );
    }
    if (it.material) {
      const mat = it.material;
      b.mesh = {
        ...b.mesh,
        regions: b.mesh.regions.map((r) =>
          materialOfRegion(r.name)
            ? r
            : { ...r, name: withMaterial(r.name, mat) },
        ),
      };
      b.report = [
        ...b.report,
        `material: every triangle ${mat} (carried in the region names as ~${mat})`,
      ];
    }
    if (it.displace) {
      const r = displaceMesh(it.name, b.mesh, it.displace);
      b.mesh = r.mesh;
      b.report = [...b.report, r.words];
    }
    if (it.lines) {
      try {
        const r = meshLines(it.name, b.mesh, it.lines);
        b.mesh = r.mesh;
        b.report = [...b.report, ...r.words];
      } catch (e) {
        if (e instanceof LineError) throw fail(e.message, it.name, e.retry);
        throw e;
      }
    }
    return b;
  };
  for (const it of spec.bodies) {
    let s = it.spec ?? {};
    // craft panels: every view-driven body without its own facets is faceted as panels
    if (isPanelLook(spec.facets) && it.kind === "from_views" && !s.facets)
      s = { ...s, facets: spec.facets };
    let fitWords: string[] = [];
    if (it.fit) {
      const f = fitBody(it, s, buildOne, refsFor(it), origin, spec.tolerance);
      s = f.spec;
      fitWords = f.lines;
    }
    let b = buildOne(it, s);
    if (fitWords.length)
      b.report = [b.report[0], ...fitWords, ...b.report.slice(1)];
    if (it.place) {
      const w = placeByView(refsFor(it), b, it, origin);
      b.report = [b.report[0], w, ...b.report.slice(1)];
    }
    if (it.continue)
      b = continueInto(it.name, b, need(it.continue.into, it.name), {
        length: it.continue.length,
      });
    for (const ri of [it.run_in ?? []].flat())
      b = runIn(it.name, b, need(ri.into, it.name), ri);
    built.set(it.name, b);
  }
  // seated bodies: a foot that stands off or grazes the body under it is set into it (soft/seat.ts)
  const seatWords: string[] = [];
  const zones: SeatZone[] = [];
  if (spec.join)
    for (const it of spec.bodies) {
      const on = seatOn(it);
      if (!on || !built.has(on.on)) continue;
      // a body built in another's piece (rails joined by shares): its own triangles there
      const host = sharedHost.get(on.on);
      const base = built.get(host ?? on.on) as SoftBody;
      const baseItem = spec.bodies.find((x) => x.name === (host ?? on.on));
      const own = host ? bodySubmesh(base.mesh, on.on) : null;
      const baseMesh = own
        ? own
        : baseItem?.mirror
          ? concat([base.mesh, mirrorPair(on.on, base)[1].mesh])
          : base.mesh;
      const b = built.get(it.name) as SoftBody;
      const r = seatInto(it.name, b.mesh, on.on, baseMesh, on);
      if (!r.contact) continue;
      seatWords.push(r.words);
      if (r.zone)
        zones.push({
          pair: [it.name, on.on],
          ...r.zone,
          ...(it.mirror ? { mirror: true } : {}),
        });
    }
  // per body: validity and its own outlines against its own triangles
  const bodies: CraftResult["craft"]["bodies"] = [];
  for (const it of spec.bodies) {
    const b = built.get(it.name) as SoftBody;
    const ok = b.mesh.check?.ok ?? checkMesh(b.mesh).ok;
    const msg = b.mesh.check?.message ?? "";
    let gaps: OutlineGap[] = [];
    // the body's own tolerance (its own reply's), so both replies measure against the same number
    const own = b as SoftBody & {
      views?: { checks?: OutlineGap[] };
      span?: { checks?: OutlineGap[] };
    };
    const ownTol =
      spec.tolerance ??
      own.views?.checks?.[0]?.tolerance ??
      own.span?.checks?.[0]?.tolerance;
    if (it.outlines?.length) {
      // an outline traces one side: a mirrored body is measured on the side the outline is on
      // (the copy on the other side is not counted)
      const num = (m: RegionMesh) =>
        outlineNumbers(
          m,
          refs,
          it.outlines!.map((o) => ({ outline: o })),
          { tolerance: ownTol, origin_px: origin },
        ).gaps;
      gaps = num(b.mesh);
      if (it.mirror) {
        const g2 = num(mirrorPair(it.name, b)[1].mesh);
        gaps = gaps.map((g, i) =>
          g2[i] && g2[i].overlap > g.overlap ? g2[i] : g,
        );
      }
    }
    bodies.push({ name: it.name, ok, message: msg, gaps });
    lines.push(
      `${it.name} (${it.kind}${it.mirror ? ", mirrored" : ""}): ${ok ? "valid" : `NOT valid: ${msg}`}, ${b.mesh.triangles.length / 3} triangles${gaps.length ? `; ${gaps.map((g) => `${g.view} ${g.outline} median ${g.median_m} m, largest ${g.worst_m} m, ${Math.round(g.within * 100)} % within ${g.tolerance} m, overlap ${Math.round(g.overlap * 100)} %`).join("; ")} (this body's own triangles as finished in the craft${it.kind === "bridge" ? ", ends moved onto their bodies" : ""}${it.mirror ? ", the copy on the outline's side only" : ""}; its own reply measured it as first built)` : ""}`,
    );
    // the fair outlines this body was built from
    if (fair && it.fair !== false) {
      const names =
        it.kind === "from_views" || it.kind === "bridge"
          ? specOutlineNames(it.spec as unknown as FromViewsSpec)
          : [
              (it.spec as { outline?: unknown }).outline,
              (it.spec as { droop?: unknown }).droop,
            ].filter((x): x is string => typeof x === "string");
      const l = fairUsedLine(
        fair.used,
        names,
        (pic) =>
          refs.pictures.find((p) => p.name === pic)?.scale?.metres_per_px,
      );
      if (l) lines.push(`  ${it.name}: ${l}`);
    }
    // designed sections: the numbers at each key and how well they match the traced section
    for (const l of b.report.filter((l) => l.startsWith("section key")))
      lines.push(`  ${it.name}: ${l}`);
    // the fitted numbers, before and after
    for (const l of b.report.filter((l) => l.startsWith("fit: ")))
      lines.push(`  ${it.name}: ${l}`);
    // a body that is not valid: its own reply's first lines, which say where and what to change
    if (!ok)
      for (const l of b.report.slice(0, 4)) lines.push(`  ${it.name}: ${l}`);
    // a bridge: how far each end moved onto its body, and any blend it lengthened
    else if (it.kind === "bridge")
      for (const l of b.report.filter((l) =>
        /^(from|to|the from|the to|warning)/.test(l),
      ))
        lines.push(`  ${it.name}: ${l}`);
    else
      for (const l of b.report.filter((l) =>
        /^(warning|foot on|base on|height above|root after|facets \(panels|placed by|droop from|station |views: |the front|cut |span: |section |panels: |gap to the smooth skin|strips: |hollow |raised panel |character line |notch |spine |crease |canopy |folds: |lines: |drawn: |rails |shares: |shared by|blend: |folds across|section: |materials?: |least face|folds \(|ends: |stations: |rails run|rails straightened|soft folds|views: |rail |form |stations added for the forms|lip: |run-out: |split: |(front|rear) lobe mouths|lines on |groove |frame |paint edges|guides derived|[\w.-]+: tube along|[\w.-]+ (front|rear): (a disc|\d+ slats?)|branches |not blended: |joints blended: |ground at |displaced?:? |sheet |one sheet |a slab |array: |foliage |trunk |habit: |grid coarsened|the thinnest wall|flanges: |hollows: |shaped: |plate: |rock )/.test(
          l,
        ),
      ))
        lines.push(`  ${it.name}: ${l}`);
  }
  // the whole model
  let mesh: RegionMesh;
  let joined: SoftBody | null = null;
  let leftOut: string[] = [];
  let joinFailed = false;
  if (spec.join) {
    if (!opts.kernel)
      throw fail(
        "join needs the mesh kernel",
        op,
        "give the evaluator the kernel: softKinds(await MeshKernel.load(), { refs })",
      );
    // a body that is not valid is left out of the join (the reply names it), the rest still join
    const left = spec.bodies.filter(
      (it) => !(bodies.find((b) => b.name === it.name) as { ok: boolean }).ok,
    );
    const notValid = left.map((b) => b.name);
    for (const n of weldedInto(spec.bodies, notValid))
      left.push(spec.bodies.find((b) => b.name === n)!);
    leftOut = left.map((b) => b.name);
    if (left.length)
      lines.push(
        `left out of the join (not valid): ${notValid.join(", ")}${
          left.length > notValid.length
            ? `; with them, welded into them: ${left
                .filter((b) => !notValid.includes(b.name))
                .map((b) => b.name)
                .join(", ")}`
            : ""
        }`,
      );
    const parts: JoinPart[] = spec.bodies
      .filter((it) => !left.includes(it) && !railsShared.has(it.name))
      .map((it) => ({
        name: it.name,
        body: built.get(it.name) as SoftBody,
        ...(it.mirror ? { mirror: true } : {}),
        ...(it.weld && !left.some((l) => l.name === it.weld?.into)
          ? sharedHost.has(it.weld.into)
            ? {
                // into a body built in another's piece: that piece, its own triangles there
                into: sharedHost.get(it.weld.into)!,
                intoRegions: it.weld.into,
                weld: it.weld.depth ?? 0.05,
              }
            : { into: it.weld.into, weld: it.weld.depth ?? 0.05 }
          : {}),
      }));
    lines.push(...seatWords);
    try {
      // two bodies that still graze where the union fails (under `near` apart): the second's foot
      // there is seated into the first along the line to the fault, and the join tried again (up to
      // three times); the reply names each pair
      for (let attempt = 0; ; attempt++) {
        try {
          joined = joinBodies(opts.kernel, op, parts, { zones });
          break;
        } catch (e0) {
          const msg = (e0 as Error).message;
          const m =
            /the fault lies where ([\w.]+) and ([\w.]+) \(([\d.]+) (mm|m) from it\)/.exec(
              msg,
            );
          const at = /at \((-?[\d.]+), (-?[\d.]+), (-?[\d.]+)\) m/.exec(msg);
          const gap = m ? Number(m[3]) * (m[4] === "mm" ? 0.001 : 1) : Infinity;
          if (attempt >= 3 || !m || !at || !(gap < GRAZE_NEAR)) throw e0;
          const into = m[1].replace(/\.m$/, "").replace(/_weld$/, "");
          const moved = m[2].replace(/\.m$/, "").replace(/_weld$/, "");
          const k = parts.findIndex((p) => p.name === moved);
          const j = parts.findIndex((p) => p.name === into);
          if (k < 0 || j < 0) throw e0;
          const fault: Vec3 = [Number(at[1]), Number(at[2]), Number(at[3])];
          if (m[2].endsWith(".m")) fault[0] = -fault[0];
          const pm = parts[k].body.mesh.positions;
          const c: Vec3 = [0, 0, 0];
          for (let i = 0; i < pm.length; i += 3)
            for (let a = 0; a < 3; a++) c[a] += (pm[i + a] * 3) / pm.length;
          const d: Vec3 = [fault[0] - c[0], fault[1] - c[1], fault[2] - c[2]];
          const seated = {
            ...parts[k].body,
            mesh: {
              ...parts[k].body.mesh,
              positions: Float64Array.from(parts[k].body.mesh.positions),
            },
          };
          const baseMesh = parts[j].mirror
            ? concat([
                parts[j].body.mesh,
                mirrorPair(into, parts[j].body)[1].mesh,
              ])
            : parts[j].body.mesh;
          const r = seatInto(moved, seated.mesh, into, baseMesh, {
            dir: d,
            near: GRAZE_NEAR,
          });
          if (!r.contact || !r.ok) throw e0;
          parts[k] = { ...parts[k], body: seated };
          built.set(moved, seated);
          if (r.zone)
            zones.push({
              pair: [moved, into],
              ...r.zone,
              ...(parts[k].mirror ? { mirror: true } : {}),
            });
          lines.push(
            `join: ${moved} and ${into} grazed (${m[3]} ${m[4]} apart at (${fault.map((v) => v.toFixed(3)).join(", ")}) m) where the union failed; ${r.words.replace(/^seat: /, "")}`,
          );
        }
      }
      if (!joined) throw new Error("join: no result");
      lines.push(
        ...joined.report.filter((l) =>
          /^(join|welds|contact|slivers|seam)/.test(l),
        ),
      );
      if (spec.slivers !== false) {
        const s = seamSlivers(
          joined.mesh,
          parts.map((p) => p.body.mesh),
        );
        joined.mesh = s.mesh;
        lines.push(s.reply);
      }
    } catch (e) {
      // the join failed: the bodies side by side, and the reason
      lines.push(
        `join failed, the bodies are side by side: ${(e as Error).message}`,
      );
      joined = null;
      joinFailed = true;
    }
  }
  // the faceted look on the whole joined craft
  let plain: RegionMesh | null = null;
  if (joined && spec.facets && !isPanelLook(spec.facets)) {
    if (!isSeededLook(spec.facets))
      throw fail(
        'craft facets takes { "method": "seeded", "size": <metres> }',
        op,
        '{ "facets": { "method": "seeded", "size": 0.3 } }',
      );
    const l = seededLook(op, joined, spec.facets);
    lines.push(...l.words.map((w) => `craft ${w}`));
    if (l.ok) {
      plain = joined.mesh;
      joined.mesh = l.body.mesh;
    }
  }
  if (joined) mesh = joined.mesh;
  else {
    const list: RegionMesh[] = [];
    for (const it of spec.bodies) {
      const b = built.get(it.name) as SoftBody;
      if (railsShared.has(it.name)) continue;
      list.push(b.mesh);
      if (it.mirror) list.push(mirrorPair(it.name, b)[1].mesh);
    }
    mesh = concat(list);
    mesh.check = checkMesh(mesh, { skipSelfIntersection: true, pieces: 1e6 });
  }
  const filled = fillMaterials(mesh);
  if (filled.line) lines.push(filled.line);
  if (spec.walls !== false) {
    const size = spec.walls ?? 0.2;
    lines.push(...wallWords(findWalls(mesh, { size }), size));
  }
  let gaps: OutlineGap[] = [];
  if (spec.compare !== false && spec.compare !== "none") {
    const req: OutlineRequest[] = [];
    for (const p of refs.pictures) {
      const own = refs.outlines.filter(
        (o) => o.picture === p.name && o.closed && !o.fair_of,
      );
      if (!own.length) continue;
      const sil =
        own.find((o) => o.name === "silhouette") ??
        own.reduce((a, o) =>
          o.bounds_px[2] * o.bounds_px[3] > a.bounds_px[2] * a.bounds_px[3]
            ? o
            : a,
        );
      req.push({ outline: sil.name, picture: p.name });
    }
    gaps = outlineNumbers(mesh, refs, req, {
      tolerance: spec.tolerance,
      origin_px: origin,
    }).gaps;
    if (plain) {
      const before = outlineNumbers(plain, refs, req, {
        tolerance: spec.tolerance,
        origin_px: origin,
      }).gaps;
      lines.push(
        `craft facets, outline numbers joined -> faceted: ${gaps.map((g, i) => `${g.view} median ${before[i]?.median_m} -> ${g.median_m} m, ${Math.round((before[i]?.within ?? 0) * 100)} -> ${Math.round(g.within * 100)} % within`).join("; ")}`,
      );
    }
  }
  const ok = bodies.every((b) => b.ok);
  // lines drawn on a body's panels, laid again on the finished mesh (on that body's triangles)
  const drawn = [...built.entries()].flatMap(([name, b]) =>
    b.drawn ? redraw(mesh, b.drawn, regionFilter(mesh, name)) : [],
  );
  if (drawn.length)
    lines.push(
      `drawn lines: ${drawn.length} laid on the finished panels (${drawn.reduce((a, d) => a + d.stretches.length, 0)} stretches)${
        drawn.some((d) => d.missed > 1e-3)
          ? `; off the panels: ${drawn
              .filter((d) => d.missed > 1e-3)
              .map((d) => `${d.name} ${Math.round(d.missed * 100) / 100} m`)
              .join(", ")}`
          : ""
      }`,
    );
  const report = [
    craftHeadline({
      op,
      bodies: spec.bodies.map((b) => b.name),
      mirrored: spec.bodies.filter((b) => b.mirror).length,
      valid: bodies.filter((b) => b.ok).length,
      joined: !!(spec.join && joined),
      meshOk: !!mesh.check?.ok,
      meshMessage: mesh.check?.message ?? "",
      triangles: mesh.triangles.length / 3,
      leftOut,
      joinFailed,
    }),
    ...gaps.map(
      (g) =>
        `${g.view} ${g.outline}: median ${g.median_m} m, worst ${g.worst_m} m (${g.worst_side}) at [${g.worst_at.join(", ")}], ${Math.round(g.within * 100)} % within ${g.tolerance} m, overlap ${Math.round(g.overlap * 100)} %`,
    ),
    ...lines,
    ...(ok
      ? []
      : [
          "next: fix the bodies marked NOT valid (their own replies say where)",
        ]),
  ];
  const base: SoftBody = joined ?? {
    mesh,
    lines: [...built.values()].flatMap((b) => b.lines),
    landmarks: [],
    report,
  };
  // branches bodies hand out their centre lines (with flanges): a bark pattern's paths
  const frames: Record<string, BranchLines[]> = {};
  for (const [name, b] of built) {
    const bl = (b as SoftBody & { branchLines?: BranchLines[] }).branchLines;
    if (bl) frames[name] = bl;
  }
  const cards: Record<string, CardData> = {};
  for (const [name, b] of built) {
    const cd = (b as SoftBody & { cards?: CardData }).cards;
    if (cd) cards[name] = cd;
  }
  const materials: Record<string, MaterialSpec> = Object.assign(
    {},
    ...[...built.values()].map(
      (b) => (b as Partial<RailsBody>).rails?.materials ?? {},
    ),
    spec.materials ?? {},
  );
  return Object.assign(base, {
    report,
    craft: {
      bodies,
      gaps,
      materials,
      ...(Object.keys(frames).length ? { frames } : {}),
      ...(Object.keys(cards).length ? { cards } : {}),
    },
    ...(drawn.length ? { drawn } : {}),
  });
}

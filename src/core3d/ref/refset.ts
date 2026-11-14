// The reference set on the asset document: pictures with a view each, their scale, the traced
// outlines (who made each one) and the parts ledger entries they fill. Every change goes through
// the document's edit functions (`setSection`, `editLedger`), so it lands in the undo history.
import {
  editLedger,
  setSection,
  type AssetDoc,
  type EditResult,
  type JsonObject,
  type LedgerEntry,
} from "../doc/index.ts";
import type { Pt } from "./contour.ts";
import type { Segment } from "./fit.ts";
import { toLoop, type TracedLoop } from "./simplify.ts";

export const PLAIN_VIEWS = [
  "front",
  "back",
  "left",
  "right",
  "top",
  "bottom",
] as const;

/** A view name: a plain view, "az:el" in degrees (for example "30:15"), or "perspective". */
export function checkView(view: unknown): string {
  const v = String(view ?? "");
  if ((PLAIN_VIEWS as readonly string[]).includes(v) || v === "perspective")
    return v;
  const m = /^(-?\d+(\.\d+)?):(-?\d+(\.\d+)?)$/.exec(v);
  if (m && Math.abs(Number(m[3])) <= 90) return v;
  throw new Error(
    `view "${v}" is not a view name; use ${PLAIN_VIEWS.join(", ")}, "az:el" in degrees (for example "30:15") or "perspective" when the angle is unknown`,
  );
}

export type PictureKind = "photo" | "drawn" | "sheet";

export type RefPicture = {
  name: string;
  file: string;
  view: string;
  mirrored: boolean;
  kind: PictureKind;
  size_px: [number, number];
  crop?: [number, number, number, number];
  scale?: { from: Pt; to: Pt; metres: number; metres_per_px: number };
  /** Camera fitted to a silhouette (op camera), in the look service's form, with its fit. */
  camera?: JsonObject;
  /** Picture pixel of the world origin, when stated (op `view`); else views.ts finds one. */
  origin_px?: Pt;
  /** A plain side view seen from a little above (degrees up), when it is not a true elevation. */
  elevation?: number;
  /** With `elevation`: the camera's distance from the world origin, metres (perspective). */
  distance?: number;
  /** How the picture file was turned when it was opened: degrees clockwise, then mirrored left to right. */
  turned?: { rotate: number; flip: boolean };
  /** A perspective picture's camera and planes (op perspective; `PerspRecord` in perspective.ts). */
  perspective?: JsonObject;
};

export type MadeBy = "agent" | "mask" | "fit";

export type RefOutline = {
  name: string;
  picture: string;
  closed: boolean;
  made_by: MadeBy;
  /** Shape fit, when one replaced the lines and arcs (circle, ellipse, polygon). */
  shape?: string;
  /** Where the line came from when not stated by hand, e.g. "mask weapon (model birefnet)". */
  source?: string;
  /** Smallest feature size the outline was simplified to (px). */
  simplify_px: number;
  /** Lines and arcs in picture pixels: [x0,y0,x1,y1] for a line, [x0,y0,x1,y1,xm,ym] for an arc through (xm,ym). */
  segments_px: number[][];
  bounds_px: [number, number, number, number];
  /** The section loop in metres (origin: the outline's own bounds centre), once the picture has a scale. */
  loop?: TracedLoop;
  size_m?: [number, number];
  /** A fair outline: the traced outline it was drawn over (kept as it is). See fair.ts. */
  fair_of?: string;
  /** A fair outline's corners, pieces and distance from the trace, px. */
  fair?: {
    tol_px: number;
    corners_px: [number, number][];
    pieces: number;
    dist_px: { max: number; median: number; at: [number, number] };
    axis_px?: number;
  };
};

/** A mask proposed by a picture model: a candidate shown over the picture, never an outline itself. */
export type RefMask = {
  name: string;
  picture: string;
  /** PNG of the picture's size, coverage as grey. */
  file: string;
  /** "model <name>". */
  made_by: string;
  kind: "cutout" | "part";
  state: "candidate";
  area_px: number;
  bounds_px: [number, number, number, number];
  prompt?: { box?: number[]; inside?: number[][]; outside?: number[][] };
  score?: number;
};

export type References = {
  pictures: RefPicture[];
  outlines: RefOutline[];
  masks?: RefMask[];
};

const r2 = (v: number) => Math.round(v * 100) / 100;

export function refsOf(doc: AssetDoc): References {
  const r = doc.references as unknown as Partial<References> | null;
  const out: References = {
    pictures: (r?.pictures ?? []).map((p) => ({ ...p })),
    outlines: (r?.outlines ?? []).map((o) => ({ ...o })),
  };
  if (r?.masks?.length) out.masks = r.masks.map((m) => ({ ...m }));
  return out;
}

/** Store the camera fitted to a picture (replaces an earlier one). */
export function setCamera(
  doc: AssetDoc,
  picture: string,
  camera: JsonObject,
): EditResult {
  const refs = refsOf(doc);
  const pic = refs.pictures.find((p) => p.name === picture);
  if (!pic)
    throw new Error(
      `no picture "${picture}" in the reference set; add it first`,
    );
  pic.camera = camera;
  return put(doc, refs);
}

/** Add (or replace, by name and picture) a model's mask as a candidate. */
export function addMask(doc: AssetDoc, m: RefMask): EditResult {
  const refs = refsOf(doc);
  if (!refs.pictures.some((p) => p.name === m.picture))
    throw new Error(
      `no picture "${m.picture}" in the reference set; add it first`,
    );
  refs.masks = (refs.masks ?? [])
    .filter((x) => !(x.name === m.name && x.picture === m.picture))
    .concat(m);
  return put(doc, refs);
}

/**
 * Facts of a picture's view that the view name cannot carry: the world origin's pixel, the
 * elevation of a side view seen from a little above (and its camera distance for perspective),
 * how the picture was turned. `null` clears a fact.
 */
export function setViewFacts(
  doc: AssetDoc,
  picture: string,
  f: {
    origin_px?: Pt | null;
    elevation?: number | null;
    distance?: number | null;
    turned?: { rotate: number; flip: boolean } | null;
  },
): EditResult {
  const refs = refsOf(doc);
  const pic = refs.pictures.find((p) => p.name === picture);
  if (!pic)
    throw new Error(
      `no picture "${picture}" in the reference set; add it first`,
    );
  if (f.elevation != null && !(Math.abs(f.elevation) < 60))
    throw new Error(
      `elevation ${f.elevation} degrees: give the angle the camera looks down from, under 60 (for example 8)`,
    );
  if (f.distance != null && !(f.distance > 0))
    throw new Error(
      `distance ${f.distance}: the camera's distance from the world origin in metres, over 0`,
    );
  const p = pic as Record<string, unknown>;
  for (const k of ["origin_px", "elevation", "distance", "turned"] as const) {
    if (f[k] === undefined) continue;
    if (f[k] === null) delete p[k];
    else p[k] = f[k];
  }
  return put(doc, refs);
}

function put(doc: AssetDoc, refs: References): EditResult {
  return setSection(doc, "references", refs as unknown as JsonObject);
}

/** Store an outline as it is (replaces one of the same name and picture): a fair outline. */
export function putOutline(doc: AssetDoc, o: RefOutline): EditResult {
  const refs = refsOf(doc);
  refs.outlines = refs.outlines.filter(
    (x) => !(x.name === o.name && x.picture === o.picture),
  );
  refs.outlines.push(o);
  return put(doc, refs);
}

/** Add (or replace, by name) a picture. A drawn sheet is added the same way with kind "drawn" or "sheet". */
export function addPicture(
  doc: AssetDoc,
  p: {
    name: string;
    file: string;
    view: string;
    size_px: [number, number];
    mirrored?: boolean;
    kind?: PictureKind;
    crop?: [number, number, number, number];
  },
): EditResult {
  const refs = refsOf(doc);
  const pic: RefPicture = {
    name: p.name,
    file: p.file,
    view: checkView(p.view),
    mirrored: !!p.mirrored,
    kind: p.kind ?? "photo",
    size_px: p.size_px,
  };
  if (p.crop) pic.crop = p.crop;
  const old = refs.pictures.find((x) => x.name === p.name);
  if (old?.scale) pic.scale = old.scale;
  if (old?.camera) pic.camera = old.camera;
  for (const k of [
    "origin_px",
    "elevation",
    "distance",
    "turned",
    "perspective",
  ] as const)
    if (old?.[k] !== undefined) (pic as Record<string, unknown>)[k] = old[k];
  refs.pictures = refs.pictures.filter((x) => x.name !== p.name).concat(pic);
  return put(doc, refs);
}

function segsToPx(segs: Segment[]): number[][] {
  return segs.map((s) => {
    if (s.kind === "line")
      return [s.from[0], s.from[1], s.to[0], s.to[1]].map(r2);
    const a0 = Math.atan2(s.from[1] - s.center[1], s.from[0] - s.center[0]);
    const a = a0 + s.sweep / 2;
    return [
      s.from[0],
      s.from[1],
      s.to[0],
      s.to[1],
      s.center[0] + s.radius * Math.cos(a),
      s.center[1] + s.radius * Math.sin(a),
    ].map(r2);
  });
}

/** Segments back from their stored pixel form. */
export function segsFromPx(px: number[][]): Segment[] {
  return px.map((v) => {
    const from: Pt = [v[0], v[1]];
    const to: Pt = [v[2], v[3]];
    if (v.length < 6)
      return {
        kind: "line",
        from,
        to,
        first: 0,
        last: 0,
        median: 0,
        worst: 0,
      } as Segment;
    const m: Pt = [v[4], v[5]];
    const d =
      2 *
      (from[0] * (m[1] - to[1]) +
        m[0] * (to[1] - from[1]) +
        to[0] * (from[1] - m[1]));
    const s = (p: Pt) => p[0] * p[0] + p[1] * p[1];
    const cx =
      (s(from) * (m[1] - to[1]) +
        s(m) * (to[1] - from[1]) +
        s(to) * (from[1] - m[1])) /
      d;
    const cy =
      (s(from) * (to[0] - m[0]) +
        s(m) * (from[0] - to[0]) +
        s(to) * (m[0] - from[0])) /
      d;
    const norm = (x: number) =>
      ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const a0 = Math.atan2(from[1] - cy, from[0] - cx);
    const a1 = Math.atan2(to[1] - cy, to[0] - cx);
    const am = Math.atan2(m[1] - cy, m[0] - cx);
    const ccw = norm(a1 - a0);
    const sweep = norm(am - a0) <= ccw ? ccw : ccw - 2 * Math.PI;
    return {
      kind: "arc",
      from,
      to,
      center: [cx, cy],
      radius: Math.hypot(from[0] - cx, from[1] - cy),
      sweep,
      first: 0,
      last: 0,
      median: 0,
      worst: 0,
    } as Segment;
  });
}

function boundsPx(segs: Segment[]): [number, number, number, number] {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of segsToPx(segs)) {
    for (let k = 0; k < p.length; k += 2) {
      x0 = Math.min(x0, p[k]);
      x1 = Math.max(x1, p[k]);
      y0 = Math.min(y0, p[k + 1]);
      y1 = Math.max(y1, p[k + 1]);
    }
  }
  return [r2(x0), r2(y0), r2(x1 - x0), r2(y1 - y0)];
}

function withScale(o: RefOutline, pic: RefPicture): RefOutline {
  if (!pic.scale) return o;
  const m = pic.scale.metres_per_px;
  const b = o.bounds_px;
  const segs = segsFromPx(o.segments_px);
  return {
    ...o,
    loop: toLoop(segs, o.closed, m, [b[0] + b[2] / 2, b[1] + b[3] / 2], {
      mirrored: pic.mirrored,
      simplify: o.closed ? o.simplify_px : undefined,
    }),
    size_m: [
      Math.round(b[2] * m * 1e5) / 1e5,
      Math.round(b[3] * m * 1e5) / 1e5,
    ],
  };
}

function ledgerEntry(o: RefOutline, old?: LedgerEntry): LedgerEntry {
  const e: LedgerEntry = {
    name: o.name,
    state: old && old.state !== "not built" ? old.state : "seen",
    outline: o.name,
  };
  if (old?.off && e.state === "off") e.off = old.off;
  if (o.size_m) e.size = o.size_m;
  return e;
}

/**
 * Scale of a picture from one known length: two picture points and the length between them in
 * metres. Outlines already on the picture get their loops and sizes, and the ledger their sizes.
 */
export function setScale(
  doc: AssetDoc,
  picture: string,
  from: Pt,
  to: Pt,
  metres: number,
): EditResult {
  const refs = refsOf(doc);
  const pic = refs.pictures.find((p) => p.name === picture);
  if (!pic)
    throw new Error(
      `no picture "${picture}" in the reference set; add it first`,
    );
  const px = Math.hypot(to[0] - from[0], to[1] - from[1]);
  if (!(px >= 2))
    throw new Error(
      `the two points are ${r2(px)} px apart; pick two points at least 2 px apart (the ends of a known length)`,
    );
  if (!(metres > 0))
    throw new Error(`length must be over 0 metres (got ${metres})`);
  pic.scale = { from, to, metres, metres_per_px: metres / px };
  refs.outlines = refs.outlines.map((o) =>
    o.picture === picture ? withScale(o, pic) : o,
  );
  let r = put(doc, refs);
  const ledger = r.doc.ledger[pic.view] ?? [];
  const entries = refs.outlines
    .filter((o) => o.picture === picture)
    .map((o) =>
      ledgerEntry(
        o,
        ledger.find((e) => e.name === o.name),
      ),
    );
  if (entries.length) r = editLedger(r.doc, pic.view, { entries });
  return r;
}

/** Store an accepted outline and its ledger entry (state "seen" unless the part is further on). */
export function addOutline(
  doc: AssetDoc,
  o: {
    name: string;
    picture: string;
    closed: boolean;
    made_by: MadeBy;
    shape?: string;
    source?: string;
    simplify_px: number;
    segments: Segment[];
  },
): { result: EditResult; outline: RefOutline } {
  const refs = refsOf(doc);
  const pic = refs.pictures.find((p) => p.name === o.picture);
  if (!pic)
    throw new Error(
      `no picture "${o.picture}" in the reference set; add it first`,
    );
  let out: RefOutline = {
    name: o.name,
    picture: o.picture,
    closed: o.closed,
    made_by: o.made_by,
    simplify_px: r2(o.simplify_px),
    segments_px: segsToPx(o.segments),
    bounds_px: boundsPx(o.segments),
  };
  if (o.shape) out.shape = o.shape;
  if (o.source) out.source = o.source;
  out = withScale(out, pic);
  refs.outlines = refs.outlines
    .filter((x) => !(x.name === o.name && x.picture === o.picture))
    .concat(out);
  const r1 = put(doc, refs);
  const old = (r1.doc.ledger[pic.view] ?? []).find((e) => e.name === o.name);
  return {
    result: editLedger(r1.doc, pic.view, { entries: [ledgerEntry(out, old)] }),
    outline: out,
  };
}

/** Compact listing: one line per picture, then one per ledger entry with its outline. */
export function listReferences(doc: AssetDoc): string[] {
  const refs = refsOf(doc);
  const lines: string[] = [];
  for (const p of refs.pictures) {
    const sc = p.scale
      ? `${r2(p.scale.metres_per_px * 1000)} mm/px`
      : "no scale";
    lines.push(
      `${p.name}: ${p.view}${p.mirrored ? " mirrored" : ""}, ${p.kind}, ${p.size_px[0]}x${p.size_px[1]} px, ${sc}`,
    );
    for (const e of doc.ledger[p.view] ?? []) {
      const o = refs.outlines.find(
        (x) => x.name === e.outline && x.picture === p.name,
      );
      if (!o) continue;
      const size = e.size
        ? `${r2(e.size[0] * 1000)} x ${r2(e.size[1] * 1000)} mm`
        : `${o.bounds_px[2]} x ${o.bounds_px[3]} px`;
      lines.push(
        `  ${e.name}: ${e.state}, ${o.closed ? "closed" : "open"}, ${o.segments_px.length} segments${o.shape ? ` (${o.shape})` : ""}, ${size}, by ${o.made_by}`,
      );
    }
  }
  return lines;
}

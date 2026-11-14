// Trace ops for facet bodies from the picture's lines:
//   {"op":"lines"}                               the picture's lines, found once and numbered (refresh, rect,
//                                                sensitivity, min_length; "ignore":{"<n>":"reflection"})
//   {"op":"facets","part","rect"|"crop"}         corners and edges proposed from the lines in the region,
//                                                edges labelled along x, y, z or free from the camera, the
//                                                graph lifted as a whole from proven seeds; a picture
//   ... "drop_lines":[n], "drop_corners":[c], "join":[["c3","c8"]], "add":[["c2","c9"]]
//   ... "min_length":px, "max_lines":k, "add_lines":[n], "lines":[n]  line choice in a busy region
//   ... "labels":{"e3":"z"|"free"|null}, "parallel":[["e1","e4"]], "faces":{"f2":"level"|"vertical"|
//       {"parallel_to":"f3"}|null}, "seeds":{"c4":{"y":m}|{"plane":..}|{"point":"<lifted>"}|{"twin":..}|null}
//   ... "twin_part":"<part>"                     the mirrored copy's graph (another part) or the part
//                                                itself (a body across the centre plane): merged after
//   ... "accept":true                            the lifted corners, edges and faces go to the lifted file
//                                                under "facets"
import type { Raster, Rect } from "../backends/picture.ts";
import type { Basis } from "./campairs.ts";
import type { V3 } from "./camera.ts";
import { clampRect, drawFacetGraph, type GraphStyle } from "./draw.ts";
import {
  graphOfLines,
  type FacetGraph,
  type GraphEdits,
} from "./facetgraph.ts";
import {
  labelEdges,
  liftGraph,
  makePool,
  mergePool,
  type Axis,
  type Box,
  type FaceRule,
  type LiftResult,
  type Merged,
  type Pool,
  type PoolGraph,
  type StatedSeed,
} from "./facetlift.ts";
import {
  findLineStore,
  linesIn,
  type LineStore,
  type StoredLine,
} from "./linestore.ts";
import { writeLifted, type LiftState, type OutlineOf } from "./liftop.ts";
import { writeLiftedMesh } from "./marks.ts";
import { readMeshFile } from "../look/mesh.ts";
import { lookSheet } from "../look/sheet.ts";
import { SYMMETRY_PLANE, type Plane, type Px } from "./symmetry.ts";
import { writeFileSync } from "node:fs";

type Reply = Record<string, unknown>;

type StoredRule = "level" | "vertical" | { parallel_to: Px[] };

export type GraphRec = {
  rect: [number, number, number, number];
  join_px: number;
  /** Stated line numbers instead of the region's lines. */
  lines?: number[];
  drop_lines: number[];
  edits: Required<GraphEdits>;
  /** Corner position -> stated twin position (kept from older states; a twin seed). */
  twins: [Px, Px][];
  /** Stated edge labels by the edge's end positions. */
  labels?: [Px, Px, string][];
  /** Stated parallel groups, each edge by its end positions. */
  parallel?: [Px, Px][][];
  /** Stated face rules, each face by its corner positions. */
  faceRules?: [Px[], StoredRule][];
  /** Stated seeds by corner position. */
  seeds?: [Px, Record<string, unknown>][];
  twin_part?: string;
  box?: Box;
  label_deg?: number;
  /** Line choice in a busy region: shortest line kept, px. */
  min_length?: number;
  /** Line choice: at most this many of the strongest lines (40). */
  max_lines?: number;
  /** Line choice: weaker lines added by number. */
  add_lines?: number[];
};

export type FacetState = LiftState & {
  picture: string;
  lines?: LineStore;
  facetGraphs?: Record<string, GraphRec>;
};

export class FacetFail extends Error {
  next: string;
  constructor(message: string, next: string) {
    super(message);
    this.next = next;
  }
}

export type Deps = {
  raster: () => Promise<Raster>;
  basis: () => Basis | null;
  out: (kind: string) => string;
  outlineOf: OutlineOf;
  liftedFile: string;
};

const rectOf = (v: unknown): [number, number, number, number] | null =>
  Array.isArray(v) && v.length === 4 && v.every(Number.isFinite)
    ? (v.map(Number) as [number, number, number, number])
    : null;

const near = (p: Px, q: Px) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1;

/** The state's line store, found when missing or on `refresh`. */
export async function ensureLines(
  st: FacetState,
  call: Record<string, unknown>,
  d: Deps,
): Promise<LineStore> {
  if (!st.lines || call.refresh === true) {
    st.lines = findLineStore(await d.raster(), rectOf(call.rect) ?? undefined, {
      sensitivity:
        call.sensitivity !== undefined ? Number(call.sensitivity) : undefined,
      min_length:
        call.min_length !== undefined ? Number(call.min_length) : undefined,
    });
  }
  return st.lines;
}

export async function linesOp(
  st: FacetState,
  call: Record<string, unknown>,
  d: Deps,
): Promise<Reply> {
  const fresh = !st.lines || call.refresh === true;
  const S = await ensureLines(st, call, d);
  const ign = (call.ignore ?? {}) as Record<string, unknown>;
  for (const [k, v] of Object.entries(ign)) {
    if (!S.lines.some((l) => String(l.n) === k))
      throw new FacetFail(
        `ignore: no line ${k}`,
        `lines are numbered 1 to ${S.lines.length}`,
      );
    S.ignored[k] = String(v || "not a border");
  }
  for (const k of (call.count ?? []) as unknown[]) delete S.ignored[String(k)];
  return {
    ok: true,
    lines: `${S.lines.length} lines${fresh ? " found" : " kept"} over [${S.rect.join(", ")}], numbered longest first (fixed until "refresh":true); ${Object.keys(S.ignored).length} ignored`,
    longest: S.lines
      .slice(0, 10)
      .map(
        (l) =>
          `line ${l.n}: ${Math.round(l.length)} px, [${l.a.map(Math.round).join(", ")}] to [${l.b.map(Math.round).join(", ")}]`,
      ),
    ...(Object.keys(S.ignored).length
      ? {
          ignored: Object.entries(S.ignored).map(([k, v]) => `line ${k}: ${v}`),
        }
      : {}),
    next: '{"op":"facets","part":"<name>","rect":[x,y,w,h]} proposes a facet body from the lines in a region; {"op":"lines","ignore":{"<n>":"reflection"}} stops counting a line.',
  };
}

export type LineChoice = {
  /** Lines in the region (not dropped, not ignored). */
  inRegion: number;
  kept: number;
  /** Weaker lines that may be added by number, strongest first. */
  additions: StoredLine[];
  /** Lines that are probably not borders (paint, lettering, dirt, reflections). */
  notBorders: StoredLine[];
};

/**
 * The lines a part's graph is built from. Stated `lines` as they are; else the region's lines, at
 * least `min_length` px. When the region holds more than `max_lines` lines (busy), only the
 * strongest are kept (length times contrast, the borders of large even faces first) plus the
 * stated `add_lines`; the next weaker ones are offered as numbered additions. Lines that are short,
 * end on no other line and are faint at both ends are listed as probably not borders.
 */
function chooseLines(
  S: LineStore,
  rec: GraphRec,
): { lines: StoredLine[]; choice: LineChoice | null } {
  const ok = (l: StoredLine) =>
    !rec.drop_lines.includes(l.n) && S.ignored[String(l.n)] === undefined;
  if (rec.lines)
    return {
      lines: S.lines.filter((l) => rec.lines!.includes(l.n) && ok(l)),
      choice: null,
    };
  const all = linesIn(S, rec.rect, rec.join_px).filter(ok);
  const minLen = rec.min_length ?? 0;
  const pool = all.filter(
    (l) => l.length >= minLen || rec.add_lines?.includes(l.n),
  );
  const maxLines = rec.max_lines ?? 40;
  if (pool.length <= maxLines && !rec.min_length)
    return { lines: pool, choice: null };
  const diag = Math.hypot(rec.rect[2], rec.rect[3]) || 1;
  const score = (l: StoredLine) => l.length * l.contrast;
  const ranked = pool.slice().sort((a, b) => score(b) - score(a));
  const keep = ranked.slice(0, Math.min(maxLines, ranked.length));
  for (const n of rec.add_lines ?? []) {
    const l = pool.find((x) => x.n === n);
    if (l && !keep.includes(l)) keep.push(l);
  }
  const rest = ranked.filter((l) => !keep.includes(l));
  // a line's end on another line of the region (within join px of its body)
  const onOther = (p: Px, self: StoredLine) =>
    all.some((m) => {
      if (m === self) return false;
      const dx = m.b[0] - m.a[0];
      const dy = m.b[1] - m.a[1];
      const L2 = dx * dx + dy * dy || 1;
      const t = Math.max(
        0,
        Math.min(1, ((p[0] - m.a[0]) * dx + (p[1] - m.a[1]) * dy) / L2),
      );
      return (
        Math.hypot(p[0] - m.a[0] - t * dx, p[1] - m.a[1] - t * dy) <=
        rec.join_px
      );
    });
  const contrasts = all.map((l) => l.contrast).sort((a, b) => a - b);
  const medC = contrasts[contrasts.length >> 1] ?? 0;
  const notBorders = all.filter(
    (l) =>
      !keep.includes(l) &&
      l.length < 0.06 * diag &&
      !onOther(l.a, l) &&
      !onOther(l.b, l) &&
      l.contrast < medC,
  );
  return {
    lines: keep,
    choice: {
      inRegion: all.length,
      kept: keep.length,
      additions: rest.filter((l) => !notBorders.includes(l)).slice(0, 15),
      notBorders,
    },
  };
}

function graphOf(S: LineStore, rec: GraphRec): FacetGraph {
  return graphOfLines(chooseLines(S, rec).lines, rec.join_px, rec.edits);
}

const edgeIndexAt = (g: FacetGraph, p: Px, q: Px) =>
  g.edges.findIndex((e) => {
    const a = g.corners[e.a - 1].at;
    const b = g.corners[e.b - 1].at;
    return (near(a, p) && near(b, q)) || (near(a, q) && near(b, p));
  });

const faceIndexAt = (g: FacetGraph, pts: Px[]) =>
  g.faces.findIndex(
    (f) =>
      f.length === pts.length &&
      f.every((n) => pts.some((p) => near(g.corners[n - 1].at, p))),
  );

/** A graph of the pool with its stated labels, parallel groups and face rules. */
function poolGraph(
  B: Basis,
  part: string,
  rec: GraphRec,
  g: FacetGraph,
): PoolGraph {
  const stated = new Map<number, Axis | "free">();
  for (const [p, q, a] of rec.labels ?? []) {
    const k = edgeIndexAt(g, p, q);
    if (k >= 0) stated.set(k, a as Axis | "free");
  }
  const labels = labelEdges(g, B, rec.label_deg ?? 2, stated);
  const parallel = (rec.parallel ?? [])
    .map((grp) =>
      grp.map(([p, q]) => edgeIndexAt(g, p, q) + 1).filter((n) => n > 0),
    )
    .filter((grp) => grp.length >= 2);
  const faceRules = new Map<number, FaceRule>();
  for (const [pts, r] of rec.faceRules ?? []) {
    const k = faceIndexAt(g, pts);
    if (k < 0) continue;
    if (typeof r === "string") faceRules.set(k + 1, r);
    else {
      const o = faceIndexAt(g, r.parallel_to);
      if (o >= 0) faceRules.set(k + 1, { parallel_to: o + 1 });
    }
  }
  return { part, g, labels, parallel, faceRules };
}

/** The body box: stated, or the box of every lifted point of the state grown by a quarter of its size. */
function bodyBox(st: FacetState, rec: GraphRec): Box | null {
  if (rec.box) return rec.box;
  const pts: V3[] = Object.values(st.lifted?.points ?? {}).map((p) => p.at);
  for (const f of Object.values(st.lifted?.facets ?? {}))
    pts.push(...Object.values(f.at ?? {}));
  if (pts.length < 3) return null;
  const lo = [0, 1, 2].map((k) => Math.min(...pts.map((p) => p[k])));
  const hi = [0, 1, 2].map((k) => Math.max(...pts.map((p) => p[k])));
  // mirrored: the box holds both sides
  const xm = Math.max(Math.abs(lo[0]), Math.abs(hi[0]));
  lo[0] = -xm;
  hi[0] = xm;
  const s = Math.max(...[0, 1, 2].map((k) => hi[k] - lo[k]));
  return {
    lo: lo.map((v) => v - 0.25 * s) as V3,
    hi: hi.map((v) => v + 0.25 * s) as V3,
  };
}

/** A lifted point of the state by name (lift points, then facet bodies' corners). */
function liftedPoint(st: FacetState, name: string): V3 | null {
  const p = st.lifted?.points?.[name]?.at;
  if (p) return p;
  for (const f of Object.values(st.lifted?.facets ?? {}))
    if (f.at?.[name]) return f.at[name];
  return null;
}

const LABEL_COLOUR: Record<string, string> = {
  x: "#ff6060",
  y: "#5dff7a",
  z: "#4da3ff",
  free: "#ffd84a",
};

type Lifted = {
  pool: Pool;
  lift: LiftResult;
  merged: Merged | null;
  side: number;
  box: Box | null;
  twin: string | null;
  graphs: PoolGraph[];
};

export async function facetsOp(
  st: FacetState,
  call: Record<string, unknown>,
  d: Deps,
): Promise<Reply> {
  const part = typeof call.part === "string" ? call.part : "";
  if (!part)
    throw new FacetFail(
      "facets needs a part name",
      '{"op":"facets","part":"pod","rect":[x,y,w,h]}',
    );
  const B = d.basis();
  if (!B)
    throw new FacetFail(
      "this picture has no camera yet",
      '{"op":"camera","mirror":[...]} first: corners are lifted through it',
    );
  const S = await ensureLines(st, {}, d);
  st.facetGraphs ??= {};
  const cropRect =
    typeof call.crop === "string"
      ? (st.crops?.[call.crop]?.rect ?? null)
      : null;
  const rect = rectOf(call.rect) ?? cropRect;
  let rec = st.facetGraphs[part];
  if (!rec) {
    if (!rect && !Array.isArray(call.lines))
      throw new FacetFail(
        `part ${part}: no region yet`,
        `{"op":"facets","part":"${part}","rect":[x,y,w,h]} (or "lines":[numbers])`,
      );
    rec = {
      rect: rect ?? [0, 0, 0, 0],
      join_px: 8,
      drop_lines: [],
      edits: { dropCorners: [], join: [], add: [] },
      twins: [],
    };
    st.facetGraphs[part] = rec;
  }
  if (rect) rec.rect = rect;
  if (Array.isArray(call.lines))
    rec.lines = (call.lines as unknown[]).map(Number);
  if (call.join_px !== undefined) rec.join_px = Number(call.join_px);
  if (call.label_deg !== undefined) rec.label_deg = Number(call.label_deg);
  if (call.min_length !== undefined) rec.min_length = Number(call.min_length);
  if (call.max_lines !== undefined) rec.max_lines = Number(call.max_lines);
  for (const n of (call.add_lines ?? []) as unknown[])
    (rec.add_lines ??= []).push(Number(n));
  for (const n of (call.drop_lines ?? []) as unknown[])
    rec.drop_lines.push(Number(n));
  if (typeof call.twin_part === "string") {
    if (call.twin_part !== part && !st.facetGraphs[call.twin_part])
      throw new FacetFail(
        `twin_part ${call.twin_part}: no graph of that part yet`,
        `{"op":"facets","part":"${call.twin_part}","rect":[x,y,w,h]} first (the mirrored copy's region), or "twin_part":"${part}" for a body across the centre plane`,
      );
    rec.twin_part = call.twin_part;
  } else if (call.twin_part === null) delete rec.twin_part;
  if (call.box !== undefined) {
    const b = call.box as Record<string, unknown> | null;
    if (b === null) delete rec.box;
    else {
      const r = (k: string) => {
        const v = b[k];
        if (!Array.isArray(v) || v.length !== 2 || !v.every(Number.isFinite))
          throw new FacetFail(
            `box.${k} is not [low, high]`,
            '"box":{"x":[0,4],"y":[-1,1],"z":[-6,3]} (metres)',
          );
        return v.map(Number) as [number, number];
      };
      const [x, y, z] = ["x", "y", "z"].map(r);
      rec.box = { lo: [x[0], y[0], z[0]], hi: [x[1], y[1], z[1]] };
    }
  }
  // edits by the current numbers, kept by position
  const g0 = graphOf(S, rec);
  const cornerAt = (v: unknown, what: string): Px => {
    const n = Number(String(v).replace(/^c/, ""));
    const c = g0.corners[n - 1];
    if (!c)
      throw new FacetFail(
        `${what}: no corner ${String(v)}`,
        `corners are c1 to c${g0.corners.length} in the last picture`,
      );
    return c.at;
  };
  const edgeAt = (v: unknown, what: string): [Px, Px] => {
    const k = Number(String(v).replace(/^e/, "")) - 1;
    const e = g0.edges[k];
    if (!e)
      throw new FacetFail(
        `${what}: no edge ${String(v)}`,
        `edges are e1 to e${g0.edges.length} in the last picture`,
      );
    return [g0.corners[e.a - 1].at, g0.corners[e.b - 1].at];
  };
  const faceAt = (v: unknown, what: string): Px[] => {
    const k = Number(String(v).replace(/^f/, "")) - 1;
    const f = g0.faces[k];
    if (!f)
      throw new FacetFail(
        `${what}: no face ${String(v)}`,
        `faces are f1 to f${g0.faces.length} in the last picture`,
      );
    return f.map((n) => g0.corners[n - 1].at);
  };
  for (const v of (call.drop_corners ?? []) as unknown[])
    rec.edits.dropCorners.push(cornerAt(v, "drop_corners"));
  for (const [a, b] of (call.join ?? []) as unknown[][])
    rec.edits.join.push([cornerAt(a, "join"), cornerAt(b, "join")]);
  for (const [a, b] of (call.add ?? []) as unknown[][])
    rec.edits.add.push([cornerAt(a, "add"), cornerAt(b, "add")]);
  for (const [k, v] of Object.entries(
    (call.labels ?? {}) as Record<string, unknown>,
  )) {
    const [p, q] = edgeAt(k, "labels");
    rec.labels = (rec.labels ?? []).filter(
      ([a, b]) => !((near(a, p) && near(b, q)) || (near(a, q) && near(b, p))),
    );
    if (v === null) continue;
    if (!["x", "y", "z", "free"].includes(String(v)))
      throw new FacetFail(
        `labels.${k}: "${String(v)}" is not x, y, z or free`,
        `"labels":{"${k}":"z"} (or "free"; null clears the label)`,
      );
    rec.labels.push([p, q, String(v)]);
  }
  for (const grp of (call.parallel ?? []) as unknown[][]) {
    if (!Array.isArray(grp) || grp.length < 2)
      throw new FacetFail(
        "parallel: each group needs 2 or more edges",
        '"parallel":[["e1","e4","e7"]]',
      );
    (rec.parallel ??= []).push(grp.map((v) => edgeAt(v, "parallel")));
  }
  for (const [k, v] of Object.entries(
    (call.faces ?? {}) as Record<string, unknown>,
  )) {
    const pts = faceAt(k, "faces");
    rec.faceRules = (rec.faceRules ?? []).filter(
      ([q]) =>
        !(
          q.length === pts.length && q.every((p) => pts.some((r) => near(p, r)))
        ),
    );
    if (v === null) continue;
    if (v === "level" || v === "vertical") rec.faceRules.push([pts, v]);
    else if (
      v &&
      typeof v === "object" &&
      "parallel_to" in (v as Record<string, unknown>)
    )
      rec.faceRules.push([
        pts,
        {
          parallel_to: faceAt(
            (v as Record<string, unknown>).parallel_to,
            "faces.parallel_to",
          ),
        },
      ]);
    else
      throw new FacetFail(
        `faces.${k}: not a face rule`,
        `"faces":{"${k}":"level"} (or "vertical", {"parallel_to":"f3"}; null clears it)`,
      );
  }
  const seedsIn = {
    ...((call.seeds ?? {}) as Record<string, unknown>),
    ...Object.fromEntries(
      Object.entries((call.twin ?? {}) as Record<string, unknown>).map(
        ([k, v]) => [k, { twin: v }],
      ),
    ),
  };
  for (const [k, v] of Object.entries(seedsIn)) {
    const at = cornerAt(k, "seeds");
    rec.seeds = (rec.seeds ?? []).filter(([p]) => !near(p, at));
    if (v === null) continue;
    if (!v || typeof v !== "object")
      throw new FacetFail(
        `seeds.${k}: not a seed`,
        `"seeds":{"${k}":{"y":0.4}} (or {"plane":"<plane>"}, {"point":"<lifted point>"}, {"twin":[x,y]}; null clears it)`,
      );
    rec.seeds.push([at, v as Record<string, unknown>]);
  }
  const L = liftAll(st, part, rec, S, B, call);
  const { pool, lift, merged, side, box, twin } = L;
  const g = L.graphs[0].g;
  const choice = chooseLines(S, rec).choice;
  const labels = L.graphs[0].labels;
  // ---- the picture ----
  const out = d.out("facets");
  await drawPart(st, d, rec, g, labels, lift, pool, part, S, out);
  let twinPicture: string | null = null;
  if (twin && twin !== part) {
    const trec = st.facetGraphs[twin];
    twinPicture = d.out("facets");
    await drawPart(
      st,
      d,
      trec,
      L.graphs[1].g,
      L.graphs[1].labels,
      lift,
      pool,
      twin,
      S,
      twinPicture,
    );
  }
  // ---- the reply ----
  const count = (a: string) => labels.filter((l) => l.axis === a).length;
  const fixed = lift.corners.filter((c) => c.at);
  const nSeed = lift.seeds.reduce((s, x) => s + x.corners.length, 0);
  const bad = lift.checks.filter((c) => c.bad);
  const cornerLine = (c: (typeof lift.corners)[number]) => {
    if (!c.at) return `${c.name}: not reached; needs ${c.needs}`;
    const worst = c.checks.slice().sort((a, b) => b.px - a.px)[0];
    return `${c.name} [${c.at.map((v) => v.toFixed(2)).join(", ")}] m: ${c.how}${worst ? `; ${c.checks.length} check${c.checks.length > 1 ? "s" : ""}, worst ${worst.name} ${worst.px} px` : "; no check"}`;
  };
  const reply: Reply = {
    ok: true,
    picture: out,
    ...(twinPicture ? { twin_picture: twinPicture } : {}),
    graph: `part ${part}: ${g.corners.length} corners, ${g.edges.length} edges (${count("z")} along z, ${count("x")} along x, ${count("y")} along y, ${count("free")} free) from ${new Set(g.edges.map((e) => e.line)).size} picture lines, ${g.faces.length} faces as seen${twin && twin !== part ? `; with ${twin}: ${pool.corners.length} corners in all` : twin === part ? "; across the centre plane" : ""}`,
    ...(choice
      ? {
          line_choice: `kept the ${choice.kept} strongest of ${choice.inRegion} lines in the region (length times contrast${rec.min_length ? `, at least ${rec.min_length} px` : ""}); add more with "add_lines":[n] or "max_lines":k`,
          ...(choice.additions.length
            ? {
                weaker_lines: choice.additions
                  .map((l) => `${l.n} (${Math.round(l.length)} px)`)
                  .join(", "),
              }
            : {}),
          ...(choice.notBorders.length
            ? {
                probably_not_borders: `${choice.notBorders.map((l) => l.n).join(", ")}: short, end on no other line, faint (paint, lettering, dirt or a reflection); "ignore" them in op lines`,
              }
            : {}),
        }
      : {}),
    ...(g.dangling.length
      ? {
          dangling: `${g.dangling
            .map((n) => {
              const e = g.edges.find((x) => x.a === n || x.b === n);
              return `c${n}${e?.line ? ` (line ${e.line})` : ""}`;
            })
            .join(
              ", ",
            )}: one edge only (a line that ends on nothing: drop it, or join its end)`,
        }
      : {}),
    edges: labels
      .map(
        (l, k) =>
          `e${k + 1} ${l.axis === "free" ? `free (${l.near.axis} ${l.near.deg})` : `${l.axis} ${l.deg}`}${l.stated ? " stated" : ""}`,
      )
      .join(", "),
    lift: `${fixed.length} of ${pool.corners.length} corners fixed: ${nSeed} by ${lift.seeds.length} seeds, ${fixed.length - nSeed} through the graph; ${pool.corners.length - fixed.length} need a rule; ${lift.checks.length} checks, ${bad.length} over ${lift.badPx} px; ${box ? `body box x ${box.lo[0].toFixed(1)}..${box.hi[0].toFixed(1)}, y ${box.lo[1].toFixed(1)}..${box.hi[1].toFixed(1)}, z ${box.lo[2].toFixed(1)}..${box.hi[2].toFixed(1)} m` : 'no body box (no lifted points yet): state "box"'}`,
    seeds: lift.seeds.length
      ? lift.seeds.map(
          (s) =>
            `${s.corners.map((i) => pool.corners[i].name).join(" + ")}: ${s.evidence}`,
        )
      : [
          `none: no corner has a twin the graph agrees with. ${twin ? "" : `Give the mirrored copy's graph ("twin_part":"<part>"), or `}state one ("seeds":{"c3":{"y":0.4}})`,
        ],
    ...(lift.rejected.length ? { not_seeds: lift.rejected.slice(0, 12) } : {}),
    ...(lift.cleared?.length ? { labels_cleared: lift.cleared } : {}),
    corners: lift.corners.map(cornerLine),
    ...(bad.length
      ? {
          bad_checks: bad
            .sort((a, b) => b.px - a.px)
            .slice(0, 10)
            .map((c) => `${c.name}: ${c.px} px, ${c.m} m`),
          clusters: lift.clusters,
        }
      : {}),
  };
  if (merged) {
    reply.merged = `${Object.keys(merged.corners).length} corners after mirroring onto the ${side > 0 ? "+x" : "-x"} side and merging (${merged.notes.length} merged), ${merged.edges.length} seen edges, ${merged.faces.length} faces from the far side${merged.shared.length ? `; faces seen in both disagree by ${merged.shared.map((s) => `${s.name} ${s.median} m median, ${s.worst} m worst`).join("; ")}` : "; no face seen in both"}`;
  }
  if (call.show3d === true || call.accept === true) {
    const pic = await model3d(d, part, L);
    if (pic) reply.model_picture = pic;
  }
  if (call.accept === true) Object.assign(reply, accept(st, part, L, B, d));
  else
    reply.next = `Open the picture: edges blue along z, red along x, green along y, yellow free; corners green seeds, cyan fixed through the graph, orange with a bad check, red not reached. Fix by number: "labels":{"e3":"z"}, "faces":{"f2":"level"}, "seeds":{"c4":{"y":0.4}}, "drop_lines":[L], "join":[["c3","c8"]]; then "accept":true.`;
  return reply;
}

/** The pool of the part (and its twin part), seeds, lift and merge. */
function liftAll(
  st: FacetState,
  part: string,
  rec: GraphRec,
  S: LineStore,
  B: Basis,
  call: Record<string, unknown>,
): Lifted {
  const g = graphOf(S, rec);
  const graphs = [poolGraph(B, part, rec, g)];
  const twin = rec.twin_part ?? null;
  if (twin && twin !== part) {
    const trec = st.facetGraphs![twin];
    graphs.push(poolGraph(B, twin, trec, graphOf(S, trec)));
  }
  const pool = makePool(graphs);
  const side =
    call.side !== undefined
      ? Math.sign(Number(call.side)) || 1
      : B.P[0] >= 0
        ? 1
        : -1;
  const box = bodyBox(st, rec);
  // stated seeds by position
  const stated: StatedSeed[] = [];
  const twinAt = (v: unknown): { at: Px; name: string } | null => {
    if (Array.isArray(v))
      return { at: [Number(v[0]), Number(v[1])], name: `[${v.join(", ")}]` };
    const s = String(v);
    const m = /^(?:(.+)\.)?c(\d+)$/.exec(s);
    if (m) {
      const pc = pool.corners.find(
        (c) =>
          c.n === Number(m[2]) &&
          c.part === (m[1] ?? (twin && twin !== part ? twin : part)),
      );
      if (pc) return { at: pc.at, name: pc.name };
    }
    const sc = S.corners.find((c) => c.n === Number(s.replace(/^corner /, "")));
    return sc ? { at: sc.at, name: `store corner ${sc.n}` } : null;
  };
  const allSeeds: [Px, Record<string, unknown>][] = [
    ...(rec.seeds ?? []),
    ...rec.twins.map(
      ([p, t]) => [p, { twin: t }] as [Px, Record<string, unknown>],
    ),
  ];
  for (const [p, v] of allSeeds) {
    const c = pool.corners.find((x) => x.part === part && near(x.at, p));
    if (!c) continue;
    if (typeof v.y === "number" || typeof v.y === "string")
      stated.push({ corner: c.id, kind: "y", y: Number(v.y) });
    else if (v.plane !== undefined) {
      let plane: Plane | null = null;
      let name = "";
      if (v.plane === "symmetry" || v.plane === "centre") {
        plane = SYMMETRY_PLANE;
        name = "the centre plane";
      } else if (typeof v.plane === "string") {
        plane = st.lifted?.planes?.[v.plane] ?? null;
        name = v.plane;
      } else {
        const o = v.plane as { point?: V3; normal?: V3 };
        if (o.point && o.normal) {
          plane = { point: o.point, normal: o.normal };
          name = `[${o.normal.join(", ")}] through [${o.point.join(", ")}]`;
        }
      }
      if (!plane)
        throw new FacetFail(
          `seeds c${p}: no plane ${JSON.stringify(v.plane)}`,
          '{"plane":"symmetry"}, a lifted plane name, or {"point":[x,y,z],"normal":[x,y,z]}',
        );
      stated.push({ corner: c.id, kind: "plane", plane, name });
    } else if (typeof v.point === "string") {
      const at = liftedPoint(st, v.point);
      if (!at)
        throw new FacetFail(
          `seeds ${c.name}: no lifted point ${v.point}`,
          "a name from the lifted file's points (or a facet body's corner)",
        );
      stated.push({ corner: c.id, kind: "point", at, name: v.point });
    } else if (v.twin !== undefined) {
      const t = twinAt(v.twin);
      if (!t)
        throw new FacetFail(
          `seeds ${c.name}: no twin ${JSON.stringify(v.twin)}`,
          '{"twin":[x,y]}, {"twin":"<part>.c7"} or {"twin":<store corner number>}',
        );
      stated.push({ corner: c.id, kind: "twin", twin: t.at, name: t.name });
    }
  }
  const lift = liftGraph(
    pool,
    B,
    {
      side,
      box,
      within: call.within !== undefined ? Number(call.within) : undefined,
      store:
        twin === null
          ? {
              corners: S.corners,
              lines: S.lines.filter(
                (l) => S.ignored[String(l.n)] === undefined,
              ),
            }
          : undefined,
      centre: twin === part,
      joinPx: rec.join_px,
    },
    stated,
    {
      box,
      badPx: call.check_px !== undefined ? Number(call.check_px) : undefined,
    },
  );
  const fixedPts = lift.corners
    .filter((c, i) => c.at && pool.corners[i].part === part)
    .map((c) => c.at!);
  let span = 0;
  for (const a of fixedPts)
    for (const b of fixedPts)
      span = Math.max(span, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
  const merged = twin
    ? mergePool(
        pool,
        lift,
        side,
        call.merge_m !== undefined ? Number(call.merge_m) : 0.02 * span,
      )
    : null;
  return { pool, lift, merged, side, box, twin, graphs };
}

async function drawPart(
  st: FacetState,
  d: Deps,
  rec: GraphRec,
  g: FacetGraph,
  labels: PoolGraph["labels"],
  lift: LiftResult,
  pool: Pool,
  part: string,
  S: LineStore,
  out: string,
): Promise<void> {
  const xs = g.corners.map((c) => c.at[0]);
  const ys = g.corners.map((c) => c.at[1]);
  const raw: Rect =
    rec.rect[2] > 0
      ? { x: rec.rect[0], y: rec.rect[1], w: rec.rect[2], h: rec.rect[3] }
      : {
          x: Math.min(...xs) - 20,
          y: Math.min(...ys) - 20,
          w: Math.max(...xs) - Math.min(...xs) + 40,
          h: Math.max(...ys) - Math.min(...ys) + 40,
        };
  const r0 = await d.raster();
  const box = clampRect(
    {
      x: Math.floor(raw.x),
      y: Math.floor(raw.y),
      w: Math.ceil(raw.w),
      h: Math.ceil(raw.h),
    },
    r0.width,
    r0.height,
  );
  const zoom = Math.max(
    1,
    Math.min(6, Math.round(1100 / Math.max(box.w, box.h))),
  );
  const used = new Set(g.edges.map((e) => e.line));
  const others = linesIn(S, rec.rect[2] > 0 ? rec.rect : null, 0, true).filter(
    (l) => !used.has(l.n),
  );
  const pc = (n: number) =>
    pool.corners.find((c) => c.part === part && c.n === n)!;
  const seedIds = new Set(lift.seeds.flatMap((s) => s.corners));
  const style: GraphStyle = {
    edge: (k) => ({
      colour: LABEL_COLOUR[labels[k].axis],
      tag: `e${k + 1}${labels[k].axis === "free" ? "" : ` ${labels[k].axis}`}`,
      dash: labels[k].stated ? "" : undefined,
    }),
    corner: (n) => {
      const c = lift.corners[pc(n).id];
      const col = !c.at
        ? "#ff4040"
        : c.checks.some((k) => k.px > lift.badPx)
          ? "#ff9500"
          : seedIds.has(c.id)
            ? "#3dff6e"
            : "#36e0ff";
      return { colour: col, tag: `c${n}` };
    },
    faces: g.faces.map((f, k) => {
      const m = f.reduce(
        (s, n) => [
          s[0] + g.corners[n - 1].at[0],
          s[1] + g.corners[n - 1].at[1],
        ],
        [0, 0],
      );
      return {
        name: `f${k + 1}`,
        at: [m[0] / f.length, m[1] / f.length] as Px,
      };
    }),
  };
  await drawFacetGraph(st.picture, box, zoom, g, others, out, style);
}

/** The lifted (and merged) corners and edges as markers and rods in 8 views. */
async function model3d(
  d: Deps,
  part: string,
  L: Lifted,
): Promise<string | null> {
  const points: Record<string, { at: V3; residual_px: number; from: string }> =
    {};
  const lines: Record<
    string,
    {
      points: V3[];
      twin: boolean;
      closed: boolean;
      residual_px: [number, number];
      from: string;
    }
  > = {};
  const add = (name: string, at: V3) =>
    (points[name] = { at, residual_px: 0, from: part });
  if (L.merged) {
    for (const [k, v] of Object.entries(L.merged.corners)) add(k, v);
    L.merged.edges.forEach(([a, b], k) => {
      lines[`e${k}`] = {
        points: [L.merged!.corners[a], L.merged!.corners[b]],
        twin: false,
        closed: false,
        residual_px: [0, 0],
        from: part,
      };
    });
    L.merged.faces.forEach((f, k) => {
      lines[`f${k}`] = {
        points: f.map((n) => L.merged!.corners[n]),
        twin: false,
        closed: true,
        residual_px: [0, 0],
        from: part,
      };
    });
  } else {
    for (const c of L.lift.corners) if (c.at) add(c.name, c.at);
    for (const e of L.pool.edges) {
      const a = L.lift.corners[e.a].at;
      const b = L.lift.corners[e.b].at;
      if (a && b)
        lines[e.name] = {
          points: [a, b],
          twin: false,
          closed: false,
          residual_px: [0, 0],
          from: part,
        };
    }
  }
  if (Object.keys(points).length < 2) return null;
  const file = d.out("facets3d").replace(/\.png$/i, "") + ".json";
  writeLiftedMesh({ points, lines, planes: {} }, file);
  const png = file.replace(/\.json$/i, ".png");
  try {
    const s = await lookSheet(readMeshFile(file), { tile: 700 });
    writeFileSync(png, s.png);
    return png;
  } catch (e) {
    return `not drawn: ${(e as Error).message}`;
  }
}

function accept(
  st: FacetState,
  part: string,
  L: Lifted,
  B: Basis,
  d: Deps,
): Reply {
  const { pool, lift, merged } = L;
  const nameOf = (n: string) => `${part}_${n.replace(/\./g, "_")}`;
  st.points ??= {};
  st.markPart ??= {};
  const at: Record<string, V3> = {};
  let edges: string[][];
  let faces: string[][] = [];
  if (merged) {
    for (const [k, v] of Object.entries(merged.corners)) at[nameOf(k)] = v;
    edges = merged.edges.map((e) => e.map(nameOf));
    faces = merged.faces.map((f) => f.map(nameOf));
  } else {
    for (const c of lift.corners) if (c.at) at[nameOf(c.name)] = c.at;
    edges = pool.edges
      .filter((e) => lift.corners[e.a].at && lift.corners[e.b].at)
      .map((e) => [
        nameOf(pool.corners[e.a].name),
        nameOf(pool.corners[e.b].name),
      ]);
  }
  // the seen corners stay marks of the part (compare by part)
  for (const c of pool.corners)
    if (c.part === part && at[nameOf(c.name)]) {
      st.points[nameOf(c.name)] = c.at;
      st.markPart[nameOf(c.name)] = part;
    }
  const Lf = (st.lifted ??= { points: {}, lines: {}, planes: {} });
  Lf.facets ??= {};
  const eye = B.P;
  const look: V3 = [B.P[0] + B.f[0], B.P[1] + B.f[1], B.P[2] + B.f[2]];
  Lf.facets[part] = {
    corners: Object.keys(at),
    edges,
    ...(faces.length ? { faces } : {}),
    view: { eye: [...eye] as V3, at: look },
    at,
  };
  writeLifted(st, d.liftedFile);
  const left = lift.corners.filter((c) => !c.at).map((c) => c.name);
  return {
    accepted: `${Object.keys(at).length} corners (${part}_<name>), ${edges.length} edges${faces.length ? `, ${faces.length} faces stated from the far side` : ""}`,
    ...(left.length
      ? {
          left_out: `${left.join(", ")}: not reached, left out with their edges`,
        }
      : {}),
    file: d.liftedFile,
    next: `The facet body is under "facets"."${part}" in ${d.liftedFile}. Build it: kind "facets" with those corners, edges, faces and view, and a closing rule ("close":{"open1":{"belly":"flat"}}); the build reply names the open loops. A new camera solve needs "accept":true again.`,
  };
}

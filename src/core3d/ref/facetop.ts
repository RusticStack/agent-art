// Trace ops for facet bodies from the picture's lines:
//   {"op":"lines"}                               the picture's lines, found once and numbered (refresh, rect,
//                                                sensitivity, min_length; "ignore":{"<n>":"reflection"})
//   {"op":"facets","part","rect"|"crop"}         corners and edges proposed from the lines in the region,
//                                                each corner with a lift rule; a picture of the graph
//   ... "drop_lines":[n], "drop_corners":[c], "join":[[c,c]], "add":[[c,c]], "twin":{"c5":<store corner>|[x,y]}
//   ... "accept":true                            marks and lifts the corners; the facet body's corners and
//                                                edges go to the lifted file under "facets"
import type { Raster, Rect } from "../backends/picture.ts";
import type { Basis } from "./campairs.ts";
import type { V3 } from "./camera.ts";
import { clampRect, drawFacetGraph } from "./draw.ts";
import {
  graphOfLines,
  proposeLifts,
  ruleText,
  type FacetGraph,
  type GraphEdits,
} from "./facetgraph.ts";
import { findLineStore, linesIn, type LineStore } from "./linestore.ts";
import { liftOp, type LiftState, type OutlineOf } from "./liftop.ts";
import type { Px } from "./symmetry.ts";

type Reply = Record<string, unknown>;

export type GraphRec = {
  rect: [number, number, number, number];
  join_px: number;
  /** Stated line numbers instead of the region's lines. */
  lines?: number[];
  drop_lines: number[];
  edits: Required<GraphEdits>;
  /** Corner position -> stated twin position. */
  twins: [Px, Px][];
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

/** The state's line store, found when missing or on `refresh`. */
export async function ensureLines(
  st: FacetState,
  call: Record<string, unknown>,
  d: Deps,
): Promise<LineStore> {
  if (!st.lines || call.refresh === true) {
    const keep = st.lines?.ignored ?? {};
    st.lines = findLineStore(await d.raster(), rectOf(call.rect) ?? undefined, {
      sensitivity:
        call.sensitivity !== undefined ? Number(call.sensitivity) : undefined,
      min_length:
        call.min_length !== undefined ? Number(call.min_length) : undefined,
    });
    // a refresh keeps nothing that was numbered before
    void keep;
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

function graphOf(S: LineStore, rec: GraphRec): FacetGraph {
  const pool = rec.lines
    ? S.lines.filter((l) => rec.lines!.includes(l.n))
    : linesIn(S, rec.rect, rec.join_px);
  const lines = pool.filter(
    (l) =>
      !rec.drop_lines.includes(l.n) && S.ignored[String(l.n)] === undefined,
  );
  return graphOfLines(lines, rec.join_px, rec.edits);
}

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
  for (const n of (call.drop_lines ?? []) as unknown[])
    rec.drop_lines.push(Number(n));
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
  for (const v of (call.drop_corners ?? []) as unknown[])
    rec.edits.dropCorners.push(cornerAt(v, "drop_corners"));
  for (const [a, b] of (call.join ?? []) as unknown[][])
    rec.edits.join.push([cornerAt(a, "join"), cornerAt(b, "join")]);
  for (const [a, b] of (call.add ?? []) as unknown[][])
    rec.edits.add.push([cornerAt(a, "add"), cornerAt(b, "add")]);
  for (const [k, v] of Object.entries(
    (call.twin ?? {}) as Record<string, unknown>,
  )) {
    const at = cornerAt(k, "twin");
    let tw: Px | null = null;
    if (Array.isArray(v)) tw = [Number(v[0]), Number(v[1])];
    else {
      const sc = S.corners.find(
        (c) => c.n === Number(String(v).replace(/^corner /, "")),
      );
      tw = sc?.at ?? null;
    }
    if (!tw)
      throw new FacetFail(
        `twin.${k}: no store corner ${String(v)}`,
        '"twin":{"c5":<store corner number> or [x,y]}',
      );
    rec.twins = rec.twins.filter(
      (t) => Math.hypot(t[0][0] - at[0], t[0][1] - at[1]) > 1,
    );
    rec.twins.push([at, tw]);
  }
  const g = graphOf(S, rec);
  const twins: Record<number, Px> = {};
  for (const [p, t] of rec.twins) {
    const c = g.corners.find(
      (x) => Math.hypot(x.at[0] - p[0], x.at[1] - p[1]) < 1,
    );
    if (c) twins[c.n] = t;
  }
  const plaus = proposeLifts(g, B, S.corners, {
    within: call.within !== undefined ? Number(call.within) : undefined,
    twins,
  });
  // the picture: the region (or the box of the lines) with a margin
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
    Math.min(6, Math.floor(900 / Math.max(box.w, box.h))),
  );
  const used = new Set(g.edges.map((e) => e.line));
  const others = linesIn(S, rec.rect[2] > 0 ? rec.rect : null, 0, true).filter(
    (l) => !used.has(l.n),
  );
  const out = d.out("facets");
  await drawFacetGraph(st.picture, box, zoom, g, others, out);
  const counts = {
    pair: g.corners.filter((c) => c.rule?.kind === "pair").length,
    plane: g.corners.filter((c) => c.rule?.kind === "plane").length,
    needs: g.corners.filter((c) => c.rule?.kind === "needs").length,
  };
  const reply: Reply = {
    ok: true,
    picture: out,
    graph: `part ${part}: ${g.corners.length} corners, ${g.edges.length} edges from ${new Set(g.edges.map((e) => e.line)).size} picture lines, ${g.faces.length} faces as seen; lift rules: ${counts.pair} pairs, ${counts.plane} on a face's plane, ${counts.needs} need a rule`,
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
    corners: g.corners.map(ruleText),
    ...(plaus.length ? { not_plausible: plaus } : {}),
    ...(g.notes.length ? { notes: g.notes } : {}),
  };
  if (call.accept === true) Object.assign(reply, accept(st, part, g, B, d));
  else
    reply.next = `Open it. Yellow edges are the body's edges, magenta ones end on nothing, grey lines are left out. Fix by number: "drop_lines":[L], "drop_corners":["c4"], "join":[["c3","c8"]], "add":[["c2","c9"]], "twin":{"c5":<store corner>}; then "accept":true.`;
  return reply;
}

function accept(
  st: FacetState,
  part: string,
  g: FacetGraph,
  B: Basis,
  d: Deps,
): Reply {
  const name = (n: number) => `${part}_c${n}`;
  st.points ??= {};
  st.markPart ??= {};
  const pairs: unknown[] = [];
  const onPlane: unknown[] = [];
  const skipped: string[] = [];
  const ok = new Set<number>();
  for (const c of g.corners) {
    const r = c.rule;
    if (!r || r.kind === "needs") {
      skipped.push(`c${c.n}`);
      continue;
    }
    st.points[name(c.n)] = c.at;
    st.markPart[name(c.n)] = part;
    ok.add(c.n);
    if (r.kind === "pair") {
      st.points[`${name(c.n)}_t`] = r.twin;
      st.markPart[`${name(c.n)}_t`] = part;
      pairs.push({ left: name(c.n), right: `${name(c.n)}_t`, name: name(c.n) });
    }
  }
  const planed = g.corners
    .filter((c) => c.rule?.kind === "plane")
    .sort(
      (a, b) =>
        (a.rule as { seq: number }).seq - (b.rule as { seq: number }).seq,
    );
  for (const c of planed) {
    const r = c.rule;
    if (r?.kind === "plane")
      onPlane.push({
        point: name(c.n),
        name: name(c.n),
        plane:
          r.through.length === 3
            ? { through: r.through.map(name) }
            : { through: r.through.map(name), tolerance: 10 },
      });
  }
  // plane rules may stand on corners lifted on a plane: order them after the pairs they use
  const lr = liftOp(
    st,
    { op: "lift", pairs, on_plane: onPlane },
    B,
    d.outlineOf,
    d.liftedFile,
  );
  const edges = g.edges
    .filter((e) => ok.has(e.a) && ok.has(e.b))
    .map((e) => [name(e.a), name(e.b)]);
  const L = st.lifted!;
  L.facets ??= {};
  const eye = B.P;
  const at: V3 = [B.P[0] + B.f[0], B.P[1] + B.f[1], B.P[2] + B.f[2]];
  L.facets[part] = {
    corners: [...ok].map(name),
    edges,
    view: { eye: [...eye] as V3, at },
  };
  // the lifted file again, now with the facet body
  liftOp(st, { op: "lift" }, B, d.outlineOf, d.liftedFile);
  return {
    accepted: `${ok.size} corners marked ${name(1).replace(/1$/, "<n>")} and lifted (${pairs.length} pairs, ${onPlane.length} on a face's plane); ${edges.length} edges`,
    ...(skipped.length
      ? {
          left_out: `${skipped.join(", ")}: no lift rule, left out with their edges ("twin":{"c<n>":[x,y]} gives one)`,
        }
      : {}),
    ...(lr.warnings ? { warnings: lr.warnings } : {}),
    ...(lr.inconsistent ? { inconsistent: lr.inconsistent } : {}),
    file: d.liftedFile,
    next: `The facet body is under "facets"."${part}" in ${d.liftedFile}. Build it: kind "facets" with those corners (lifted points), edges and view, and a closing rule ("close":{"open1":{"belly":"flat"}}); the build reply names the open loops.`,
  };
}

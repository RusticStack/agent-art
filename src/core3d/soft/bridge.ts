// Kind `bridge`: a surface from one body into the next (a hull's flank into a wing into a pod). The
// bridge is a `from_views` body stationed along its span (plan and thickness as for `along: "x"`);
// its inner end section is laid ON the first body: the middle line follows a stated line of that
// body (a chine or crease: its height along the chord) and the end grows (or comes back out) onto
// the body's surface; the outer end the same on the second body. Each end blends over a stated
// length, so flank, bridge and pod are one surface with no step, no gap and no end buried inside.
// A blend length that would make the body not valid is reported with the longest valid length,
// and used when `clamp` is true.
// Axes: metres, Y up, the craft faces +Z, its left is +X.
import { isSeededLook, seededLook } from "./fvfacets.ts";
import { KernelError } from "../kernel/exact/errors.ts";
import type { Vec3 } from "../kernel/mesh/types.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";
import type { References } from "../ref/refset.ts";
import { buildFromViews, type FromViewsSpec } from "./fromviews.ts";
import { rayCast } from "../kernel/mesh/query.ts";
import type { NamedLine, SoftBody } from "./types.ts";

export interface BridgeEnd {
  /** A line of that body (its name, e.g. "crease.chine_l" or "hull:chine.shoulder_l"): the end's middle follows its height. */
  line?: string;
  /** Blend length, metres (default a quarter of the span). */
  blend?: number;
  /** How far the end goes into the body past its surface, metres (default 0.02; a join needs overlap, not touch). */
  into?: number;
  /**
   * The end's top (or bottom, or both) meets the body's surface at the seam: at the end station
   * the section moves (top or bottom: whole; both: each side) to the body's surface height there,
   * blended to nothing over `blend`. The reply gives the step left at both ends.
   */
  flush?: "top" | "bottom" | "both";
}

export interface BridgeSpec extends Omit<
  FromViewsSpec,
  "along" | "profile" | "plan"
> {
  /** The plan outline (top view: chord along z, span along x). */
  plan: FromViewsSpec["plan"];
  /** The span axis (default "x"). */
  along?: "x" | "y";
  from?: BridgeEnd;
  to?: BridgeEnd;
  /** true: a blend too short for the end's move is lengthened to the shortest that keeps the stations in order. */
  clamp?: boolean;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const smooth = (t: number) => t * t * (3 - 2 * t);

/** The named line of a body (exact name, or a name that ends with it). */
export function lineOf(body: SoftBody, name: string, op: string): NamedLine {
  const l =
    body.lines.find((x) => x.name === name) ??
    body.lines.find(
      (x) => x.name.endsWith(`:${name}`) || x.name.endsWith(name),
    );
  if (!l)
    throw new KernelError(
      "bridge.line",
      `no line "${name}" on that body`,
      op,
      `one of: ${body.lines
        .map((x) => x.name)
        .slice(0, 12)
        .join(", ")}`,
    );
  return l;
}

/** A line's height (axis 1) and its other coordinate (axis 0) at z, held at its ends outside its run. */
function lineAt(l: NamedLine, z: number): { x: number; y: number } {
  const P = l.points;
  let best: { x: number; y: number } | null = null;
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1];
    const b = P[i];
    if ((a[2] - z) * (b[2] - z) <= 0 && a[2] !== b[2]) {
      const f = (z - a[2]) / (b[2] - a[2]);
      best = { x: a[0] + f * (b[0] - a[0]), y: a[1] + f * (b[1] - a[1]) };
      break;
    }
  }
  if (best) return best;
  const near = P.reduce((p, q) =>
    Math.abs(q[2] - z) < Math.abs(p[2] - z) ? q : p,
  );
  return { x: near[0], y: near[1] };
}

type Step = { top: number; bottom: number; n: number };

function stepWords(st: Step, which: "top" | "bottom" | "both"): string {
  if (!st.n) return "not measured (no body above or below the seam)";
  const t = `top ${r3(st.top)} m`;
  const b = `bottom ${r3(st.bottom)} m`;
  return which === "top" ? t : which === "bottom" ? b : `${t}, ${b}`;
}

/** The body's surface heights over and under (s, z): first hits from above and from below. */
function bodyHeights(
  body: SoftBody,
  s: number,
  z: number,
  sAx: number,
  hAx: number,
): { top: number; bottom: number } | null {
  const P = body.mesh.positions;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = hAx; i < P.length; i += 3) {
    lo = Math.min(lo, P[i]);
    hi = Math.max(hi, P[i]);
  }
  const a: Vec3 = [0, 0, z];
  a[sAx] = s;
  a[hAx] = hi + 1;
  const b: Vec3 = [0, 0, z];
  b[sAx] = s;
  b[hAx] = lo - 1;
  const down = rayCast(body.mesh, a, b);
  if (!down.length) return null;
  const up = rayCast(body.mesh, b, a);
  return { top: hi + 1 - down[0].distance, bottom: lo - 1 + up[0].distance };
}

/** The bridge's own top and bottom per chord point at the end station s. */
function endRows(
  P: Float64Array,
  s: number,
  sAx: number,
  hAx: number,
): Map<number, { top: number; bottom: number }> {
  const rows = new Map<number, { top: number; bottom: number }>();
  for (let i = 0; i < P.length; i += 3) {
    if (Math.abs(P[i + sAx] - s) > 1e-6) continue;
    const z = Math.round(P[i + 2] * 1e5) / 1e5;
    const r = rows.get(z) ?? { top: -Infinity, bottom: Infinity };
    r.top = Math.max(r.top, P[i + hAx]);
    r.bottom = Math.min(r.bottom, P[i + hAx]);
    rows.set(z, r);
  }
  return rows;
}

/** The largest step between the bridge's end and the body's surface at the seam, top and bottom. */
function seamStep(
  P: Float64Array,
  s: number,
  sAx: number,
  hAx: number,
  body: SoftBody,
): Step {
  let top = 0;
  let bottom = 0;
  let n = 0;
  for (const [z, r] of endRows(P, s, sAx, hAx)) {
    // the sharp leading and trailing edge points have no top and bottom to meet
    if (r.top - r.bottom < 1e-6) continue;
    const b = bodyHeights(body, s, z, sAx, hAx);
    if (!b) continue;
    n++;
    top = Math.max(top, Math.abs(b.top - r.top));
    bottom = Math.max(bottom, Math.abs(b.bottom - r.bottom));
  }
  return { top, bottom, n };
}

/** Move the end's section so its top (bottom, both) meets the body's surface at the seam. */
function flushEnd(
  P: Float64Array,
  s: number,
  sAx: number,
  hAx: number,
  body: SoftBody,
  which: "top" | "bottom" | "both",
  L: number,
): { n: number; most: number; missed: number } {
  const want = new Map<
    number,
    { dTop: number; dBottom: number; mid: number }
  >();
  let missed = 0;
  for (const [z, r] of endRows(P, s, sAx, hAx)) {
    const b = bodyHeights(body, s, z, sAx, hAx);
    if (!b) {
      missed++;
      continue;
    }
    want.set(z, {
      dTop: b.top - r.top,
      dBottom: b.bottom - r.bottom,
      mid: (r.top + r.bottom) / 2,
    });
  }
  const zs = [...want.keys()].sort((a, b) => a - b);
  if (!zs.length) return { n: 0, most: 0, missed };
  const at = (z: number) => {
    if (z <= zs[0]) return want.get(zs[0])!;
    if (z >= zs[zs.length - 1]) return want.get(zs[zs.length - 1])!;
    let k = 1;
    while (zs[k] < z) k++;
    const a = want.get(zs[k - 1])!;
    const b = want.get(zs[k])!;
    const f = (z - zs[k - 1]) / (zs[k] - zs[k - 1]);
    return {
      dTop: a.dTop + f * (b.dTop - a.dTop),
      dBottom: a.dBottom + f * (b.dBottom - a.dBottom),
      mid: a.mid + f * (b.mid - a.mid),
    };
  };
  // per row (station) and chord point: the row's own middle tells the upper side from the lower
  const rowMid = new Map<string, { top: number; bottom: number }>();
  const key = (i: number) =>
    `${Math.round(P[i + sAx] * 1e5)},${Math.round(P[i + 2] * 1e5)}`;
  for (let i = 0; i < P.length; i += 3) {
    const k = key(i);
    const r = rowMid.get(k) ?? { top: -Infinity, bottom: Infinity };
    r.top = Math.max(r.top, P[i + hAx]);
    r.bottom = Math.min(r.bottom, P[i + hAx]);
    rowMid.set(k, r);
  }
  let most = 0;
  for (let i = 0; i < P.length; i += 3) {
    const d = Math.abs(P[i + sAx] - s);
    if (d >= L) continue;
    const w = 1 - smooth(d / L);
    const a = at(P[i + 2]);
    let dy: number;
    if (which === "top") dy = a.dTop;
    else if (which === "bottom") dy = a.dBottom;
    else {
      const r = rowMid.get(key(i))!;
      const mid = (r.top + r.bottom) / 2;
      const h = r.top - r.bottom;
      // each side by its own move, the middle by the mean: a linear map of the section's height
      const f = h > 1e-9 ? (P[i + hAx] - mid) / (h / 2) : 0;
      dy = (a.dTop + a.dBottom) / 2 + (f * (a.dTop - a.dBottom)) / 2;
    }
    P[i + hAx] += w * dy;
    most = Math.max(most, Math.abs(w * dy));
  }
  return { n: zs.length, most, missed };
}

/** Build a bridge between two bodies (see the module comment). */
export function buildBridge(
  op: string,
  spec: BridgeSpec,
  from: SoftBody,
  to: SoftBody | null,
  opts: { refs: References },
): SoftBody {
  const along = spec.along ?? "x";
  // stations close enough for the blends (three in the shortest)
  const shortest = Math.min(
    spec.from?.blend ?? Infinity,
    spec.to?.blend ?? Infinity,
  );
  const look = isSeededLook(spec.facets) ? spec.facets : null;
  const base = buildFromViews(
    op,
    {
      ...spec,
      facets: undefined,
      along,
      ...(Number.isFinite(shortest) && spec.spacing === undefined
        ? { spacing: shortest / 3 }
        : {}),
    } as FromViewsSpec,
    opts,
  ) as SoftBody & {
    span: { stations: { s: number; mid: number }[] };
  };
  const st = base.span.stations;
  const sAx = along === "x" ? 0 : 1;
  const hAx = along === "x" ? 1 : 0;
  // the end stations, exact (the info rounds them)
  let s0 = Infinity;
  let s1 = -Infinity;
  for (let i = sAx; i < base.mesh.positions.length; i += 3) {
    s0 = Math.min(s0, base.mesh.positions[i]);
    s1 = Math.max(s1, base.mesh.positions[i]);
  }
  const span = Math.abs(s1 - s0);
  // which end is inner: the one nearer the first body
  const centreOf = (b: SoftBody) => {
    const P = b.mesh.positions;
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = sAx; i < P.length; i += 3) {
      lo = Math.min(lo, P[i]);
      hi = Math.max(hi, P[i]);
    }
    return (lo + hi) / 2;
  };
  const cf = centreOf(from);
  const innerAt0 = Math.abs(cf - s0) <= Math.abs(cf - s1);
  const ends = [
    {
      key: "from" as const,
      body: from,
      end: spec.from ?? {},
      s: innerAt0 ? s0 : s1,
      mid: innerAt0 ? st[0].mid : st[st.length - 1].mid,
    },
    ...(to
      ? [
          {
            key: "to" as const,
            body: to,
            end: spec.to ?? {},
            s: innerAt0 ? s1 : s0,
            mid: innerAt0 ? st[st.length - 1].mid : st[0].mid,
          },
        ]
      : []),
  ];
  const out: SoftBody = {
    ...base,
    mesh: { ...base.mesh, positions: Float64Array.from(base.mesh.positions) },
  };
  const words: string[] = [];
  let cur = out;
  for (const e of ends) {
    const L = e.end.blend ?? span / 4;
    if (!(L > 0))
      throw new KernelError(
        "bridge.blend",
        `the ${e.key} end's blend must be over 0 m`,
        op,
        `{ "${e.key}": { "blend": ${r3(span / 4)} } }`,
      );
    // the end's middle follows the line's height along the chord, blended over the blend length
    if (e.end.line) {
      const l = lineOf(e.body, e.end.line, op);
      const P = cur.mesh.positions;
      let most = 0;
      for (let i = 0; i < P.length; i += 3) {
        const d = Math.abs(P[i + sAx] - e.s);
        if (d >= L) continue;
        const w = 1 - smooth(d / L);
        const want = lineAt(l, P[i + 2]);
        const dy = (along === "x" ? want.y : want.x) - e.mid;
        P[i + hAx] += w * dy;
        most = Math.max(most, Math.abs(w * dy));
      }
      const ck = checkMesh(cur.mesh);
      words.push(
        `${e.key} end follows ${l.name} (middle moved at most ${r3(most)} m)${ck.ok ? "" : `; NOT valid after this step: ${ck.message}`}`,
      );
    }
    if (e.end.flush) {
      const before = seamStep(cur.mesh.positions, e.s, sAx, hAx, e.body);
      const moved = flushEnd(
        cur.mesh.positions,
        e.s,
        sAx,
        hAx,
        e.body,
        e.end.flush,
        L,
      );
      const after = seamStep(cur.mesh.positions, e.s, sAx, hAx, e.body);
      const ck = checkMesh(cur.mesh);
      words.push(
        `${e.key} end flush (${e.end.flush}) with ${e.body.mesh.regions[0]?.op ?? "the body"}'s surface at the seam ${along} ${r3(e.s)}: step ${stepWords(before, e.end.flush)} before, ${stepWords(after, e.end.flush)} after (${moved.n} chord points, section moved at most ${r3(moved.most)} m over ${r3(L)} m${moved.missed ? `; ${moved.missed} chord points have no body above or below and keep their height` : ""})${ck.ok ? "" : `; NOT valid after this step: ${ck.message}`}`,
      );
    }
    // the end onto the body's surface along the span: one move per chord position (the upper and
    // lower sides of a thin section move together, so they never cross), the largest that brings
    // every end vertex at that chord onto the surface (no gap), blended to nothing over L
    const other = e.key === "from" ? (innerAt0 ? s1 : s0) : innerAt0 ? s0 : s1;
    const sign = Math.sign(e.s - other) || 1;
    const P = cur.mesh.positions;
    const reach = span + 20;
    const endV: number[] = [];
    for (let i = 0; i < P.length; i += 3)
      if (Math.abs(P[i + sAx] - e.s) < 1e-6) endV.push(i);
    const moveOf = (i: number): number | null => {
      const p: Vec3 = [P[i], P[i + 1], P[i + 2]];
      const ahead = p.slice() as Vec3;
      ahead[sAx] += sign * reach;
      const hits = rayCast(e.body.mesh, p, ahead);
      if (hits.length % 2 === 0 && hits.length) return hits[0].distance;
      if (hits.length % 2 === 1) {
        // inside: back out onto the surface
        const back = p.slice() as Vec3;
        back[sAx] -= sign * reach;
        const b = rayCast(e.body.mesh, p, back);
        return b.length ? -b[0].distance : 0;
      }
      return null;
    };
    const byZ = new Map<number, number>();
    let missed = 0;
    for (const i of endV) {
      const t = moveOf(i);
      if (t === null) {
        missed++;
        continue;
      }
      const z = Math.round(P[i + 2] * 1e5) / 1e5;
      byZ.set(z, Math.max(byZ.get(z) ?? -Infinity, t));
    }
    // past the surface by the stated depth, so a join overlaps instead of touching
    const sink = e.end.into ?? 0.02;
    for (const [z, t] of byZ) byZ.set(z, t + sink);
    const zs = [...byZ.keys()].sort((a, b) => a - b);
    if (!zs.length)
      throw new KernelError(
        "bridge.miss",
        `the ${e.key} end does not meet the ${e.key === "from" ? "first" : "second"} body along ${along}`,
        op,
        "check that the plan's end lies against that body (or give the bodies in the order first, second)",
      );
    const moveAt = (z: number): number => {
      if (z <= zs[0]) return byZ.get(zs[0]) as number;
      if (z >= zs[zs.length - 1]) return byZ.get(zs[zs.length - 1]) as number;
      for (let k = 1; k < zs.length; k++)
        if (z <= zs[k]) {
          const f = (z - zs[k - 1]) / (zs[k] - zs[k - 1]);
          const a = byZ.get(zs[k - 1]) as number;
          const b = byZ.get(zs[k]) as number;
          return a + f * (b - a);
        }
      return 0;
    };
    // a move into the body extends the end only (over the gap to the next station, so the plan
    // stays as drawn: the stations move apart and never fold); a move back out of the body fades
    // over the blend, which must be at least 1.6 times that move (the blend's steepest slope is
    // 1.5): the shortest valid blend is stated, and used when clamp is true
    let gap = Infinity;
    for (let i = sAx; i < P.length; i += 3) {
      const d = Math.abs(P[i] - e.s);
      if (d > 1e-5) gap = Math.min(gap, d);
    }
    const Lin = Math.min(L, gap * 0.999);
    let deepest = 0;
    for (const z of zs) deepest = Math.max(deepest, byZ.get(z) as number);
    let need = 0;
    for (const z of zs) need = Math.max(need, -1.6 * (byZ.get(z) as number));
    let Lu = L;
    if (L < need) {
      const fit = Math.min(need, span * 0.95);
      if (spec.clamp) {
        Lu = fit;
        words.push(
          `the ${e.key} end's blend of ${r3(L)} m is shorter than backing ${r3(need / 1.6)} m out of the body allows (stations fold over each other below ${r3(need)} m); lengthened to ${r3(fit)} m`,
        );
      } else
        words.push(
          `warning: the ${e.key} end's blend of ${r3(L)} m is shorter than backing ${r3(need / 1.6)} m out of the body allows; the shortest that keeps the stations in order is ${r3(fit)} m (clamp: true uses it)`,
        );
    }
    let most = 0;
    let moved = 0;
    for (let i = 0; i < P.length; i += 3) {
      const d = Math.abs(P[i + sAx] - e.s);
      // into the body: the whole end by its largest move (one straight extension; different moves
      // along the chord warp the long side faces of a thin section into each other)
      const m0 = moveAt(P[i + 2]);
      const m = m0 >= 0 ? deepest : m0;
      const Lv = m >= 0 ? Lin : Lu;
      if (d >= Lv) continue;
      const t = m * (1 - smooth(d / Lv));
      P[i + sAx] += sign * t;
      most = Math.max(most, Math.abs(t));
      if (Math.abs(t) > 1e-6) moved++;
    }
    cur.mesh.check = checkMesh(cur.mesh);
    words.push(
      `${e.key} end onto ${e.body.mesh.regions[0]?.op ?? "the body"}'s surface (into it over ${r3(Lin)} m, out of it over ${r3(Lu)} m): ${moved} vertices moved, most ${r3(most)} m${missed ? `, ${missed} end vertices miss it (the end is wider than the body there)` : ""}`,
    );
  }
  // the step left at each end's seam (top and bottom), whether or not it was made flush
  for (const e of ends) {
    if (e.end.flush) continue;
    const st2 = seamStep(base.mesh.positions, e.s, sAx, hAx, e.body);
    if (st2.n)
      words.push(
        `${e.key} end: step at the seam ${along} ${r3(e.s)} ${stepWords(st2, "both")} (flush: "top" makes the top meet the surface)`,
      );
  }
  delete cur.structure;
  delete cur.param;
  // the seeded look after the ends are on their bodies
  if (look) {
    const l = seededLook(op, cur, look);
    words.push(...l.words);
    if (l.ok) cur.mesh = l.body.mesh;
  }
  cur.report = [
    `bridge ${op}: ${cur.mesh.check?.ok ? "closed and valid" : `NOT valid: ${cur.mesh.check?.message ?? ""}`}; inner end on the first body${to ? ", outer end on the second" : ""}`,
    ...words,
    ...base.report,
  ];
  return cur;
}

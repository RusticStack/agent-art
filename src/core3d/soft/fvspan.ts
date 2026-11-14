// `from_views` stationed along x or y: a swept wing (along x, its span) or a fin (along y). Every
// station takes its chord and sweep from the plan outline (the top view for a wing, the side view
// for a fin: the crossings of the outline at that span), and its thickness and middle line from a
// thickness profile traced in the front or rear view (the crossings there), or from a stated
// thickness as a fraction of the chord with a section family (`wing`, `wedge`, `lens`, `slab`,
// stated leading and trailing edge thickness) and a stated height and dihedral. The middle line
// moves from station to station (sweep from the plan, dihedral from the front view). A step in the
// plan across the span (a stepped trailing edge) is kept as corners: two stations at the same span,
// the second the first cut at the new edge, joined by a flat face. The result's outlines are checked
// against the plan and the thickness profile in their views.
// Axes: metres, Y up, the craft faces +Z, its left is +X. The chord runs along z (leading edge at
// the larger z).
import {
  facetOpts,
  isPanelLook,
  isSeededLook,
  seededLook,
} from "./fvfacets.ts";
import { KernelError } from "../kernel/exact/errors.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";
import { silhouetteGap, type OutlineGap } from "../compare/outlines.ts";
import type { References } from "../ref/refset.ts";
import { outlinePoints } from "../ref/views.ts";
import { segsFromPx } from "../ref/refset.ts";
import {
  cornerZ,
  crossings,
  extent,
  poly2,
  resolve,
  type FromViewsSpec,
  type OutlineRef,
  type Resolved,
} from "./fromviews.ts";
import { loftRows, type LoftRow } from "./fvloft.ts";
import { footBody, footSpec, placeFoot } from "./foot.ts";
import type { SoftBody } from "./types.ts";

type V2 = [number, number];

export type SpanFamily = "wing" | "wedge" | "lens" | "slab" | "diamond";
export const SPAN_FAMILIES: SpanFamily[] = [
  "wing",
  "wedge",
  "lens",
  "slab",
  "diamond",
];

export interface SpanSection {
  family?: SpanFamily;
  /** Leading edge thickness as a fraction of the section's thickness (default 0; wing 0). */
  le?: number;
  /** Trailing edge thickness as a fraction of the section's thickness (default 0). */
  te?: number;
  /** Trailing edge thickness in metres (a blunt edge of that height at every station); wins over `te`. */
  te_thick?: number;
}

export interface SpanInfo {
  along: "x" | "y";
  stations: {
    s: number;
    le: number;
    te: number;
    mid: number;
    thick: number;
    step?: boolean;
  }[];
  checks: OutlineGap[];
  sweep: number;
  dihedral: number;
  steps: number[];
  assumed: string[];
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r1 = (v: number) => Math.round(v * 10) / 10;
const fail = (cause: string, place: string, retry: string) =>
  new KernelError("from_views.spec", cause, place, retry);

/** Half thickness (0..1 of the section's half thickness) at chord fractions t (0 at the leading edge). */
export function spanHalf(s: SpanSection): { t: number; h: number }[] {
  const fam = s.family ?? "wing";
  const le = Math.max(0, Math.min(1, s.le ?? 0));
  const te = Math.max(0, Math.min(1, s.te ?? 0));
  let pts: { t: number; h: number }[];
  switch (fam) {
    case "wing":
      // a symmetric four-digit profile, normalised to 1 at its thickest
      pts = [0, 0.025, 0.08, 0.18, 0.3, 0.45, 0.6, 0.75, 0.9, 1].map((t) => ({
        t,
        h:
          (0.2969 * Math.sqrt(t) -
            0.126 * t -
            0.3516 * t * t +
            0.2843 * t ** 3 -
            0.1036 * t ** 4) /
          0.1002,
      }));
      break;
    case "wedge":
      pts = [
        { t: 0, h: 0 },
        { t: 0.2, h: 1 },
        { t: 1, h: 0 },
      ];
      break;
    case "lens":
      pts = [0, 0.15, 0.35, 0.5, 0.65, 0.85, 1].map((t) => ({
        t,
        h: Math.sin(Math.PI * t),
      }));
      break;
    case "slab":
      pts = [
        { t: 0, h: 0 },
        { t: 0.08, h: 1 },
        { t: 0.36, h: 1 },
        { t: 0.64, h: 1 },
        { t: 0.92, h: 1 },
        { t: 1, h: 0 },
      ];
      break;
    case "diamond":
      pts = [
        { t: 0, h: 0 },
        { t: 0.5, h: 1 },
        { t: 1, h: 0 },
      ];
      break;
    default:
      throw fail(
        `section family "${fam}" is not one of ${SPAN_FAMILIES.join(", ")} (a body along x or y)`,
        "section",
        '{ "family": "wing" }',
      );
  }
  pts = pts.map((p) => ({ t: p.t, h: Math.min(1, Math.max(0, p.h)) }));
  // stated edge thickness: the edge is a flat face of that thickness
  if (le > 0) {
    pts[0].h = 0;
    pts.splice(1, 0, { t: 0, h: le });
    for (let i = 2; i < pts.length; i++) pts[i].h = Math.max(pts[i].h, le);
  }
  if (te > 0) {
    pts[pts.length - 1].h = te;
    pts.push({ t: 1, h: 0 });
  }
  return pts;
}

/** A half path with a point at every 1/n of the chord too (half thickness read off its sides). */
export function denseHalf(
  pts: { t: number; h: number }[],
  n: number,
): { t: number; h: number }[] {
  const out = pts.map((p) => ({ ...p }));
  for (let k = 1; k < n; k++) {
    const t = k / n;
    if (out.some((p) => Math.abs(p.t - t) < 0.5 / n)) continue;
    const i = out.findIndex((p, j) => j > 0 && p.t > t);
    if (i < 1) continue;
    const a = out[i - 1];
    const b = out[i];
    const f = (t - a.t) / (b.t - a.t || 1);
    out.splice(i, 0, { t, h: a.h + f * (b.h - a.h) });
  }
  return out;
}

/** The part of a station's half path that a body along a span needs. */
type Row = { s: number; le: number; te: number; mid: number; half: number };

/** A step cut: the longer row cut where the shorter row's edge lies (points past it go onto the cut). */
function cutRow(pts: V2[], v: number, keepFront: boolean): V2[] {
  // pts: from the leading edge (larger v) to the trailing edge (smaller v), u >= 0
  const past = (p: V2) => (keepFront ? p[1] < v - 1e-9 : p[1] > v + 1e-9);
  const uAt = (): number => {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      if ((a[1] - v) * (b[1] - v) <= 0 && a[1] !== b[1]) {
        const f = (v - a[1]) / (b[1] - a[1]);
        return a[0] + f * (b[0] - a[0]);
      }
    }
    return 0;
  };
  const uc = uAt();
  let first = true;
  const out: V2[] = pts.map((p) => [p[0], p[1]]);
  if (keepFront) {
    for (let i = 0; i < out.length; i++)
      if (past(out[i])) {
        out[i] = [first ? uc : Math.min(out[i][0], uc), v];
        first = false;
      }
  } else {
    for (let i = out.length - 1; i >= 0; i--)
      if (past(out[i])) {
        out[i] = [first ? uc : Math.min(out[i][0], uc), v];
        first = false;
      }
  }
  out[0] = [0, out[0][1]];
  out[out.length - 1] = [0, out[out.length - 1][1]];
  return out;
}

/** Build a `from_views` body stationed along x or y (see the module comment). */
export function buildAlongSpan(
  op: string,
  spec: FromViewsSpec,
  refs: References,
  bodies?: Map<string, SoftBody> | Record<string, SoftBody>,
): SoftBody & { span: SpanInfo } {
  const along = spec.along as "x" | "y";
  const origin = spec.origin_px;
  const assumed: string[] = [];
  const foot = spec.on ? footSpec(spec.on) : null;
  const onBody = foot ? footBody(op, foot, bodies) : null;
  // plan: top view for x (pairs (z, x)), side view for y (pairs (z, y))
  const plan = resolve(
    refs,
    spec.plan,
    origin,
    op,
    "plan",
    along === "x" ? ["top", "bottom"] : ["left", "right"],
  );
  const sAxis = along === "x" ? 0 : 1;
  const P = poly2(plan, 2, sAxis);
  // thickness profile in the front or rear view: pairs (thickness axis, span)
  const tAxis = along === "x" ? 1 : 0;
  const thickRef =
    spec.thickness &&
    (typeof spec.thickness === "string" ||
      (typeof spec.thickness === "object" && "ref" in spec.thickness))
      ? resolve(refs, spec.thickness as OutlineRef, origin, op, "thickness", [
          "front",
          "back",
        ])
      : null;
  const TP = thickRef ? poly2(thickRef, tAxis, sAxis) : null;
  for (const r of [plan, ...(thickRef ? [thickRef] : [])])
    if (r.f.originFrom !== "stated")
      assumed.push(
        `world origin on ${r.f.picture} at px [${r.f.origin.map((v) => Math.round(v)).join(", ")}] (${r.f.originFrom})`,
      );
  const [s0p, s1p] = extent(P, 1);
  let s0 = s0p;
  let s1 = s1p;
  if (TP) {
    const [a, b] = extent(TP, 1);
    if (Math.max(Math.abs(a - s0), Math.abs(b - s1)) > 0.03 * (s1 - s0))
      assumed.push(
        `plan (span ${r3(s0)} to ${r3(s1)} m) and thickness profile (${r3(a)} to ${r3(b)} m) differ: the body runs where both overlap`,
      );
    s0 = Math.max(s0, a);
    s1 = Math.min(s1, b);
  }
  const span = s1 - s0;
  if (!(span > 0))
    throw fail(
      `plan and thickness profile do not overlap along ${along}`,
      op,
      "check both pictures' world origin (op view, origin) and that both outlines are this body's",
    );
  // the root is the end nearer the craft's middle plane, or nearer the body it stands on
  let rootS = Math.abs(s0) <= Math.abs(s1) ? s0 : s1;
  if (onBody) {
    let lo = Infinity;
    let hi = -Infinity;
    const BP = onBody.mesh.positions;
    for (let i = sAxis; i < BP.length; i += 3) {
      lo = Math.min(lo, BP[i]);
      hi = Math.max(hi, BP[i]);
    }
    const bc = (lo + hi) / 2;
    rootS = Math.abs(s0 - bc) <= Math.abs(s1 - bc) ? s0 : s1;
  }
  // a fin's cant: degrees, or the middle line of an outline in the front or rear view
  const cantRef =
    spec.cant !== undefined && typeof spec.cant !== "number"
      ? resolve(refs, spec.cant, origin, op, "cant", ["front", "back"])
      : null;
  const TC = cantRef ? poly2(cantRef, tAxis, sAxis) : null;
  const cantDeg = typeof spec.cant === "number" ? spec.cant : undefined;
  if (spec.cant !== undefined && along !== "y")
    throw fail(
      `cant is for a body along y (a fin); along ${along} give dihedral`,
      op,
      `{ "along": "x", "dihedral": 5 }`,
    );
  const thickM = spec.thick;
  if (
    thickM &&
    (!(thickM.root > 0) || (thickM.tip !== undefined && !(thickM.tip >= 0)))
  )
    throw fail(
      "thick needs root (and tip) thickness in metres over 0",
      op,
      '{ "thick": { "root": 0.12, "tip": 0.04 } }',
    );
  const spacing = spec.spacing ?? span / 8;
  const turn = spec.turn ?? 30;
  const sec = (spec.section ?? {}) as SpanSection;
  const teM = sec.te_thick !== undefined && sec.te_thick > 0 ? sec.te_thick : 0;
  // a root on another body follows its surface: at least 9 points along the chord
  const halfOf = (x: SpanSection) =>
    foot ? denseHalf(spanHalf(x), 8) : spanHalf(x);
  const fam = halfOf(teM ? { ...sec, te: 0.5 } : sec);
  const famName = `${sec.family ?? "wing"}${sec.le ? ` le ${sec.le}` : ""}${teM ? ` trailing edge ${teM} m thick` : sec.te ? ` te ${sec.te}` : ""}`;
  // stated thickness (fraction of the chord) and middle line
  const st = spec.thickness;
  const fracAt = (s: number): number | null => {
    if (thickRef || st === undefined) return null;
    if (typeof st === "number") return st;
    const o = st as { root?: number; tip?: number };
    const t = Math.abs(s - rootS) / (span || 1);
    const a = o.root ?? o.tip ?? 0.12;
    const b = o.tip ?? a;
    return a + t * (b - a);
  };
  if (!thickRef && st === undefined && !thickM)
    assumed.push(
      "thickness 12 % of the chord (none stated, no thickness profile)",
    );
  const dih = spec.dihedral;
  const h0 = (along === "y" ? spec.x : undefined) ?? spec.height ?? 0;
  if (
    !thickRef &&
    !TC &&
    spec.height === undefined &&
    (along !== "y" || spec.x === undefined)
  )
    assumed.push(
      `root middle at ${along === "x" ? "y" : "x"} 0 (no height stated, no thickness profile)`,
    );
  // steps: plan sides across the span (inside the span ends)
  const eps = Math.max(1e-4, 0.002 * span, 3 * plan.f.mpp);
  let maxChord = 0;
  for (let k = 1; k < 40; k++) {
    const cs = crossings(P, s0 + (span * k) / 40);
    if (cs.length >= 2)
      maxChord = Math.max(maxChord, cs[cs.length - 1] - cs[0]);
  }
  const steps: number[] = [];
  {
    const w2 = (p: V2): V2 => {
      const w = plan.f.toWorld(p);
      return [w[2], w[sAxis]];
    };
    for (const sg of segsFromPx(plan.o.segments_px)) {
      if (sg.kind !== "line") continue;
      const a = w2([sg.from[0], sg.from[1]]);
      const b = w2([sg.to[0], sg.to[1]]);
      const ds = Math.abs(b[1] - a[1]);
      const dc = Math.abs(b[0] - a[0]);
      const sm = (a[1] + b[1]) / 2;
      if (
        ds < Math.max(0.004 * span, 3 * plan.f.mpp, 0.06 * dc) &&
        dc > Math.max(2 * eps, 0.05 * maxChord) &&
        (() => {
          // a real step: the chord just before and just after differs by most of the side's length
          const a2 = crossings(P, sm - eps);
          const b2 = crossings(P, sm + eps);
          if (a2.length < 2 || b2.length < 2) return false;
          const d =
            Math.abs(a2[0] - b2[0]) +
            Math.abs(a2[a2.length - 1] - b2[b2.length - 1]);
          return d > 0.5 * dc;
        })() &&
        sm > s0 + 3 * eps &&
        sm < s1 - 3 * eps &&
        !steps.some((x) => Math.abs(x - sm) < 3 * eps)
      )
        steps.push(sm);
    }
  }
  // stations: span ends, plan and profile corners, steps, spacing
  // the end stations sit two picture pixels in from the outlines' ends (a traced end is not square)
  const inset = Math.max(
    0.001 * span,
    2 * Math.max(plan.f.mpp, thickRef?.f.mpp ?? 0),
  );
  const lo = s0 + inset;
  const hi = s1 - inset;
  const zs: number[] = [lo, hi];
  const push = (z: number) => {
    if (z > lo && z < hi && !steps.some((x) => Math.abs(x - z) < 3 * eps))
      zs.push(z);
  };
  for (const z of cornerZ(plan, sAxis, turn)) push(z);
  if (thickRef) for (const z of cornerZ(thickRef, sAxis, turn)) push(z);
  zs.sort((a, b) => a - b);
  const merged: number[] = [];
  const minGap = Math.max(0.01 * span, spacing * 0.25);
  for (const z of zs)
    if (!merged.length || z - merged[merged.length - 1] > minGap)
      merged.push(z);
    else if (z === hi) merged[merged.length - 1] = hi;
  // steps go in as fixed stations
  const fixed = [...merged, ...steps].sort((a, b) => a - b);
  const stationS: { s: number; step?: "before" | "after" }[] = [];
  for (let i = 0; i < fixed.length; i++) {
    if (i > 0) {
      const gap = fixed[i] - fixed[i - 1];
      const n = Math.ceil(gap / spacing - 1e-9);
      for (let k = 1; k < n; k++)
        stationS.push({ s: fixed[i - 1] + (gap * k) / n });
    }
    if (steps.includes(fixed[i])) {
      stationS.push({ s: fixed[i], step: "before" });
      stationS.push({ s: fixed[i], step: "after" });
    } else stationS.push({ s: fixed[i] });
  }
  // the cant an outline gives: the least-squares slope of its middle line over the span
  let cantFit = 0;
  if (TC) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (let k = 1; k < 20; k++) {
      const s = s0 + (span * k) / 20;
      const c = crossings(TC, s);
      if (c.length < 2) continue;
      xs.push(Math.abs(s - rootS));
      ys.push((c[0] + c[c.length - 1]) / 2);
    }
    if (xs.length >= 2) {
      const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
      const my = ys.reduce((a, b) => a + b, 0) / ys.length;
      let sxy = 0;
      let sxx = 0;
      xs.forEach((x, i) => {
        sxy += (x - mx) * (ys[i] - my);
        sxx += (x - mx) ** 2;
      });
      cantFit = sxx > 0 ? (sxy / sxx) * (Math.sign(my) || 1) : 0;
    }
  }
  // a row per station
  const rowAt = (s: number, probe: number): Row | null => {
    const cs = crossings(P, probe);
    if (cs.length < 2) return null;
    const te = cs[0];
    const le = cs[cs.length - 1];
    let mid: number;
    let half: number;
    if (TP) {
      const ys = crossings(TP, probe);
      if (ys.length < 2) return null;
      mid = (ys[0] + ys[ys.length - 1]) / 2;
      half = (ys[ys.length - 1] - ys[0]) / 2;
    } else {
      half = ((fracAt(s) ?? 0.12) * (le - te)) / 2;
      mid = h0;
    }
    if (thickM) {
      const t = Math.abs(s - rootS) / (span || 1);
      const tip = thickM.tip ?? thickM.root;
      half = (thickM.root + t * (tip - thickM.root)) / 2;
    }
    if (TC) {
      const ys = crossings(TC, probe);
      if (ys.length >= 2) mid = (ys[0] + ys[ys.length - 1]) / 2;
    }
    if (cantDeg !== undefined) {
      const side = Math.sign(h0) || 1;
      mid =
        h0 + side * Math.tan((cantDeg * Math.PI) / 180) * Math.abs(s - rootS);
    }
    // a canted fin is sheared, not turned: its thickness across the lean is the stated one
    if (along === "y" && (cantDeg !== undefined || TC)) {
      const a =
        cantDeg !== undefined ? (cantDeg * Math.PI) / 180 : Math.atan(cantFit);
      half /= Math.cos(a);
    }
    if (dih !== undefined) {
      // stated dihedral: the middle rises (along x) by tan(dihedral) per metre of span from the root
      const rootMid = TP
        ? (() => {
            const ys = crossings(
              TP,
              rootS === s0 ? s0 + 0.002 * span : s1 - 0.002 * span,
            );
            return ys.length >= 2 ? (ys[0] + ys[ys.length - 1]) / 2 : h0;
          })()
        : h0;
      mid = rootMid + Math.tan((dih * Math.PI) / 180) * Math.abs(s - rootS);
    }
    return { s, le, te, mid, half };
  };
  const names = fam.map((_, i) =>
    i === 0
      ? "le"
      : i === fam.length - 1
        ? "te"
        : `c${Math.round(fam[i].t * 100)}${fam[i].h === 0 ? "" : ""}`,
  );
  for (let i = 1; i < names.length; i++)
    while (names.slice(0, i).includes(names[i])) names[i] = `${names[i]}_`;
  const pathOf = (r: Row): V2[] =>
    (teM
      ? halfOf({ ...sec, te: Math.min(1, teM / (2 * r.half || 1)) })
      : fam
    ).map(({ t, h }) => [h * r.half, r.le - t * (r.le - r.te)] as V2);
  const rows: (LoftRow & { info: Row; step?: boolean })[] = [];
  for (let i = 0; i < stationS.length; i++) {
    const st2 = stationS[i];
    const probe =
      st2.step === "before"
        ? st2.s - eps
        : st2.step === "after"
          ? st2.s + eps
          : st2.s;
    const r = rowAt(st2.s, probe);
    if (!r) continue;
    rows.push({
      z: st2.s,
      c: r.mid,
      pts: pathOf(r),
      names,
      sharp: fam.map((_, k) => k === 0 || k === fam.length - 1 || true),
      info: r,
      ...(st2.step ? { step: true } : {}),
    });
  }
  // steps: the longer of the two rows at a step is cut at the shorter's edge, so the step is a flat
  // face between them and the edge that does not move stays one line
  let stepNo = 0;
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1];
    const b = rows[i];
    if (!a.step || !b.step || Math.abs(a.z - b.z) > 1e-9) continue;
    const ca = a.info.le - a.info.te;
    const cb = b.info.le - b.info.te;
    const longer = ca >= cb ? a : b;
    const shorter = ca >= cb ? b : a;
    const sameLe = Math.abs(a.info.le - b.info.le) < 0.02 * Math.max(ca, cb);
    const sameTe = Math.abs(a.info.te - b.info.te) < 0.02 * Math.max(ca, cb);
    if (sameLe === sameTe) continue;
    const v = sameLe ? shorter.info.te : shorter.info.le;
    // the cut is a point of every row (on its neighbour where there is no step), so the longer
    // row's side has a vertex where the shorter row's edge meets it: no T-junction
    const L = longer.pts;
    let k = 1;
    while (
      k < L.length &&
      !((L[k - 1][1] - v) * (L[k][1] - v) <= 0 && L[k - 1][1] !== L[k][1])
    )
      k++;
    if (k >= L.length) continue;
    const f = (v - L[k - 1][1]) / (L[k][1] - L[k - 1][1]);
    const cut: V2 = [L[k - 1][0] + f * (L[k][0] - L[k - 1][0]), v];
    const nm = `step${++stepNo}`;
    for (const r of rows) {
      const p = r === longer ? cut : ([...r.pts[k - 1]] as V2);
      r.pts = [...r.pts.slice(0, k), p, ...r.pts.slice(k)];
      r.names = [...r.names.slice(0, k), nm, ...r.names.slice(k)];
      r.sharp = [...r.sharp.slice(0, k), true, ...r.sharp.slice(k)];
    }
    shorter.c = longer.c;
    shorter.pts = cutRow(longer.pts, v, sameLe);
  }
  if (rows.length < 2)
    throw fail(
      `only ${rows.length} station(s) along ${along} have both a chord and a thickness`,
      op,
      "check that plan and thickness profile are this body's outlines and overlap along the span",
    );
  const body = loftRows(
    op,
    rows,
    { start: "flat", end: "flat" },
    isPanelLook(spec.facets) ? { facet: facetOpts(spec.facets) } : {},
  );
  // local (X = middle + u, Y = chord, Z = span) to world
  const m = body.mesh;
  const P3 = m.positions;
  const toWorld = (p: Vec3): Vec3 =>
    along === "x" ? [p[2], p[0], p[1]] : [p[0], p[2], p[1]];
  for (let i = 0; i < P3.length; i += 3) {
    const w = toWorld([P3[i], P3[i + 1], P3[i + 2]]);
    P3[i] = w[0];
    P3[i + 1] = w[1];
    P3[i + 2] = w[2];
  }
  if (along === "y") {
    // a swap of two axes turns the faces inside out
    const T = m.triangles;
    for (let t = 0; t < T.length; t += 3) {
      const x = T[t + 1];
      T[t + 1] = T[t + 2];
      T[t + 2] = x;
    }
  }
  for (const l of body.lines) l.points = l.points.map(toWorld);
  // region and line names: the ends are root and tip, not tail and nose
  m.regions = m.regions.map((r) => ({
    ...r,
    name: r.name.replace(/:tail$/, ":root").replace(/:nose$/, ":tip"),
  }));
  for (const l of body.lines)
    l.name = l.name
      .replace(/rim\.tail$/, "rim.root")
      .replace(/rim\.nose$/, "rim.tip");
  m.check = checkMesh(m as RegionMesh);
  // the foot on another body: the root follows its surface
  const footWords: string[] = [];
  if (foot && onBody) {
    const rs = [...rows].sort((a, b) => a.z - b.z);
    const midAt = (s: number): number => {
      if (rs.length === 1) return rs[0].c;
      let i = 1;
      while (i < rs.length - 1 && s > rs[i].z) i++;
      const a = rs[i - 1];
      const b = rs[i];
      return a.c + ((s - a.z) / (b.z - a.z || 1)) * (b.c - a.c);
    };
    let r0 = Infinity;
    let r1 = -Infinity;
    for (let i = sAxis; i < P3.length; i += 3) {
      r0 = Math.min(r0, P3[i]);
      r1 = Math.max(r1, P3[i]);
    }
    const atRoot0 = Math.abs(r0 - rootS) <= Math.abs(r1 - rootS);
    const placed = placeFoot(
      op,
      m as RegionMesh,
      onBody,
      foot.body,
      {
        sAx: sAxis as 0 | 1,
        tAx: tAxis as 0 | 1,
        rootS: atRoot0 ? r0 : r1,
        tipS: atRoot0 ? r1 : r0,
        midAt,
      },
      foot,
    );
    footWords.push(...placed.words);
    // the moved root is no longer the outline's: lines along the body follow the mesh
    delete body.structure;
  }
  // the seeded look: irregular flat facets (after the foot is placed)
  const lookWords: string[] = [];
  let plainMesh: RegionMesh | null = null;
  if (isSeededLook(spec.facets)) {
    const l = seededLook(op, body, spec.facets);
    lookWords.push(...l.words);
    if (l.ok) {
      plainMesh = m as RegionMesh;
      body.mesh = l.body.mesh;
    }
  }
  // checks: plan and thickness profile
  const tol = Math.max(
    spec.tolerance ??
      0.01 * Math.max(span, ...rows.map((r) => r.info.le - r.info.te)),
    floorTol(plan),
  );
  const checks: OutlineGap[] = [];
  const envRef = spec.envelope
    ? resolve(refs, spec.envelope, origin, op, "envelope", ["front", "back"])
    : null;
  const checkRefs = [plan, ...(thickRef ? [thickRef] : [])];
  for (const r of [cantRef, envRef])
    if (r && !checkRefs.some((q) => q.o.name === r.o.name)) checkRefs.push(r);
  for (const r of checkRefs) {
    const g = silhouetteGap(body.mesh, r.f, outlinePoints(r.o, 1), {
      tolerance: tol,
      outline: r.o.name,
    });
    checks.push(g);
    if (plainMesh) {
      const b = silhouetteGap(plainMesh, r.f, outlinePoints(r.o, 1), {
        tolerance: tol,
        outline: r.o.name,
      });
      lookWords.push(
        `facets: ${g.view} ${g.outline} median ${b.median_m} -> ${g.median_m} m, ${Math.round(b.within * 100)} -> ${Math.round(g.within * 100)} % within ${g.tolerance} m (lofted -> faceted)`,
      );
    }
  }
  const first = rows[0].info;
  const last = rows[rows.length - 1].info;
  const sweep =
    (Math.atan2(first.le - last.le, Math.abs(last.s - first.s)) * 180) /
    Math.PI;
  // dihedral: the least-squares slope of the middle line over the span, rising outboard
  let dihedral = 0;
  {
    const xs = rows.map((r) => Math.abs(r.z - rootS));
    const ys = rows.map((r) => r.c);
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    let sxy = 0;
    let sxx = 0;
    xs.forEach((x, i) => {
      sxy += (x - mx) * (ys[i] - my);
      sxx += (x - mx) ** 2;
    });
    dihedral = (Math.atan(sxx > 0 ? sxy / sxx : 0) * 180) / Math.PI;
  }
  const info: SpanInfo = {
    along,
    stations: rows.map((r) => ({
      s: r3(r.z),
      le: r3(r.info.le),
      te: r3(r.info.te),
      mid: r3(r.c),
      thick: r3(2 * r.info.half),
      ...(r.step ? { step: true } : {}),
    })),
    checks,
    sweep: r1(sweep),
    dihedral: r1(dihedral),
    steps: steps.map(r3),
    assumed,
  };
  const valid = m.check?.ok ?? false;
  const fmt = (g: OutlineGap) =>
    `${g.view} ${g.outline}: median ${g.median_m} m, worst ${g.worst_m} m (${g.worst_side}) at [${g.worst_at.join(", ")}], ${Math.round(g.within * 100)} % within ${g.tolerance} m, overlap ${Math.round(g.overlap * 100)} %`;
  body.report = [
    `from_views ${op} along ${along}: ${rows.length} stations ${along} ${r3(first.s)} to ${r3(last.s)} m, ${valid ? "closed and valid" : `NOT valid: ${m.check?.message ?? ""}`}`,
    ...checks.map(fmt),
    `chord ${r3(first.le - first.te)} m at the root to ${r3(last.le - last.te)} m at the tip; leading edge sweep ${r1(sweep)} deg; ${along === "x" ? "dihedral" : "cant"} ${r1(dihedral)} deg (${dih !== undefined || cantDeg !== undefined ? "stated" : cantRef ? `from ${cantRef.o.name}` : thickRef ? `from ${thickRef.o.name}` : "none stated"})`,
    `thickness: ${thickM ? `stated, ${r3(thickM.root)} m at the root, ${r3(thickM.tip ?? thickM.root)} m at the tip` : thickRef ? `from ${thickRef.o.name} (${r3(2 * first.half)} m at the root, ${r3(2 * last.half)} m at the tip)` : `${r3(2 * first.half)} m at the root, ${r3(2 * last.half)} m at the tip (fraction of the chord)`}; section ${famName}`,
    ...footWords,
    ...lookWords,
    steps.length
      ? `steps in the plan kept as corners at ${along} ${steps.map(r3).join(", ")} m (a flat face between two stations at the same span)`
      : "no step in the plan",
    foot
      ? `ends: the root on ${foot.body}, flat at the tip (regions ${op}:root, ${op}:tip)`
      : `ends: flat at the root and the tip (regions ${op}:root, ${op}:tip)`,
    ...(assumed.length ? [`assumed: ${assumed.join("; ")}`] : []),
    `${m.regions.length} regions, ${m.triangles.length / 3} triangles`,
  ];
  return Object.assign(body, { span: info });
}

/** The picture's own size floor for a small body's tolerance: 2 picture pixels. */
export function floorTol(r: Resolved): number {
  return 2 * r.f.mpp;
}

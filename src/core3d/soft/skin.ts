// Kind `skin`: a soft body from ordered sections along a spine (straight or bent). Each section
// is a closed outline with its own position, size and twist; between sections the surface is
// straight ("ruled": straight-sided bodies with hard chines, a corner of one section joined to
// the corner of the next) or smooth (a monotone curve through the sections, no overshoot).
// Ends are flat, pointed or domed. Closed and valid by construction: a grid of rings, one cap
// or apex per end, checked once.
//
// Frame: the spine runs from the tail (start) to the nose (end). For a spine along +Z the
// section's u is world +X (the asset's left) and v is +Y.
// Regions: `<op>:<span>.<side>` with side top, bottom, left, right by the outline's facing, and
// `<op>:nose`, `<op>:tail` for the ends. Spans are `<section>-<section>` when both are named,
// else `span1`, `span2`, ... Chines are named lines `<op>:chine.<corner>`; flat ends add
// `<op>:rim.nose` / `<op>:rim.tail`. All of them are hard edges of the mesh.
import { KernelError } from "../kernel/exact/errors.ts";
import { afterOp } from "../kernel/mesh/solid.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import {
  add,
  at3,
  cross,
  dist,
  dot,
  len,
  metres,
  mul,
  norm,
  signedVolume,
  sub,
} from "./geom.ts";
import type { V2 } from "./geom.ts";
import { earClip, starShaped } from "./cap.ts";
import { keyedOutline, matchKeys, resample, spanLengths } from "./outline.ts";
import type { KeyedOutline, OutlineSpec } from "./outline.ts";
import type { Landmark, NamedLine, SoftBody } from "./types.ts";
import { resolveThrough, type UnderSpec } from "./through.ts";
import { buildStepped, type StepSpec } from "./steps.ts";
import { buildPlate, type PlateSpec } from "./plate.ts";

export interface SkinSection extends OutlineSpec {
  name?: string;
  /** Position along the spine from its start, metres. */
  at?: number;
  /** Position as a fraction 0..1 of the spine length (use this when the length is fitted). */
  t?: number;
  /** Turn of the section about the spine, degrees (counter-clockwise seen from the nose). */
  twist?: number;
  /** Centre of the outline off the spine, [u, v] metres. */
  offset?: V2;
}

export type EndKind = "flat" | "point" | "dome";
export type EndSpec =
  | EndKind
  | {
      kind: EndKind;
      length?: number;
      /** A point end's tip off the spine, [u, v] metres in the section plane (default the end section's centre). */
      apex?: V2;
    };

export type SpineSpec =
  { start?: Vec3; dir?: Vec3; length?: number } | { points: Vec3[] };

export interface LandmarkSpec {
  name: string;
  /** Region name (full or the role after `<op>:`) and two fractions: along the spine, then round the section. */
  region?: string;
  at?: [number, number];
  /** Or: the surface point nearest to this position (metres). */
  near?: Vec3;
}

export interface SkinSpec {
  spine?: SpineSpec;
  sections: SkinSection[];
  /** "ruled" (default): straight between sections; "smooth": a curve through them. */
  between?: "ruled" | "smooth";
  ends?: { start?: EndSpec; end?: EndSpec };
  /** Mesh spacing, metres. Default: 1/60 of the largest extent. */
  detail?: number;
  landmarks?: LandmarkSpec[];
  /**
   * Sections through lifted lines instead of stated sections (`sections` is then left out): the
   * corners at each station are where these lines cross it (through.ts).
   */
  through?: string[];
  /** Lifted lines by name, metres (with `through`). */
  lines?: Record<string, Vec3[]>;
  /** Station positions along z, metres (with `through`); default where the lines end and bend. */
  stations?: number[];
  /** The underside one view cannot show (with `through`). */
  under?: UnderSpec;
  /** false: the lines are not mirrored (a body off the centre plane). Default true. */
  mirror?: boolean;
  /** Single lifted points that add a corner at their nearest station (with or without `through`). */
  corners_from?: string[];
  /** Lifted points by name, metres (with `corners_from`). */
  points?: Record<string, Vec3>;
  /** corners_from: a point within this distance of a line station takes that station, metres (default 10 % of the length). */
  snap?: number;
  /** corners_from: points whose z differ by less than this are one station, metres (default: found from the gaps). */
  group?: number;
  /** With `through`: the top bulges by this height (one more corner line on the centre, "crown"). */
  crown?: number;
  /** With `through`: more corner lines a fraction of the way down and a distance out ("flank1_l", ...). */
  flank?: { at: number; out: number }[];
  /** A plate through a closed lifted outline (sections and spine are made from it). */
  plate?: PlateSpec;
  /** With `through`: stations where the section changes at once to other lines or stated corners (a wall facing along z). */
  steps?: StepSpec[];
}

const fail = (
  code: `${string}.${string}`,
  cause: string,
  place: string,
  retry: string,
) => new KernelError(code, cause, place, retry);

// ---------- spine ----------

export interface Frame {
  o: Vec3;
  t: Vec3;
  u: Vec3;
  v: Vec3;
}

export interface Spine {
  length: number;
  at(s: number): Frame;
}

function firstFrame(o: Vec3, t: Vec3): Frame {
  const up: Vec3 = Math.abs(t[1]) > 0.95 ? [0, 0, -Math.sign(t[1])] : [0, 1, 0];
  const v = norm(sub(up, mul(t, dot(up, t))));
  return { o, t, u: cross(v, t), v };
}

function straightSpine(start: Vec3, dir: Vec3, length: number): Spine {
  const t = norm(dir);
  const f0 = firstFrame(start, t);
  return {
    length,
    at: (s) => ({ ...f0, o: add(start, mul(t, s)) }),
  };
}

/** Bent spine: a centripetal Catmull-Rom curve through the points, frames by parallel transport. */
function bentSpine(points: Vec3[], where: string): Spine {
  if (points.length < 2)
    throw fail(
      "skin.spine",
      "a bent spine needs at least 2 points",
      where,
      "give spine: { points: [[x,y,z], ...] }",
    );
  const P = points;
  const dense: Vec3[] = [];
  for (let i = 0; i + 1 < P.length; i++) {
    const p0 = P[Math.max(0, i - 1)];
    const p1 = P[i];
    const p2 = P[i + 1];
    const p3 = P[Math.min(P.length - 1, i + 2)];
    const steps = 24;
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const c = (a: number, b: number, cc: number, d: number) =>
        0.5 *
        (2 * b +
          (-a + cc) * t +
          (2 * a - 5 * b + 4 * cc - d) * t2 +
          (-a + 3 * b - 3 * cc + d) * t3);
      dense.push([
        c(p0[0], p1[0], p2[0], p3[0]),
        c(p0[1], p1[1], p2[1], p3[1]),
        c(p0[2], p1[2], p2[2], p3[2]),
      ]);
    }
  }
  dense.push(P[P.length - 1]);
  const S = [0];
  for (let i = 1; i < dense.length; i++)
    S.push(S[i - 1] + dist(dense[i], dense[i - 1]));
  const tang = dense.map((_, i) =>
    norm(
      sub(dense[Math.min(dense.length - 1, i + 1)], dense[Math.max(0, i - 1)]),
    ),
  );
  const frames: Frame[] = [firstFrame(dense[0], tang[0])];
  for (let i = 1; i < dense.length; i++) {
    // double reflection (rotation minimising frames)
    const f = frames[i - 1];
    const v1 = sub(dense[i], dense[i - 1]);
    const c1 = dot(v1, v1) || 1e-30;
    const rL = sub(f.v, mul(v1, (2 / c1) * dot(v1, f.v)));
    const tL = sub(f.t, mul(v1, (2 / c1) * dot(v1, f.t)));
    const v2 = sub(tang[i], tL);
    const c2 = dot(v2, v2) || 1e-30;
    const vv = norm(sub(rL, mul(v2, (2 / c2) * dot(v2, rL))));
    frames.push({ o: dense[i], t: tang[i], v: vv, u: cross(vv, tang[i]) });
  }
  const length = S[S.length - 1];
  return {
    length,
    at: (s) => {
      if (s <= 0)
        return { ...frames[0], o: add(dense[0], mul(frames[0].t, s)) };
      if (s >= length) {
        const f = frames[frames.length - 1];
        return { ...f, o: add(dense[dense.length - 1], mul(f.t, s - length)) };
      }
      let i = 0;
      while (i < S.length - 2 && S[i + 1] < s) i++;
      const k = (s - S[i]) / (S[i + 1] - S[i] || 1);
      const a = frames[i];
      const b = frames[i + 1];
      const t = norm(add(mul(a.t, 1 - k), mul(b.t, k)));
      const v = norm(add(mul(a.v, 1 - k), mul(b.v, k)));
      return {
        o: add(dense[i], mul(sub(dense[i + 1], dense[i]), k)),
        t,
        v,
        u: cross(v, t),
      };
    },
  };
}

// ---------- interpolation ----------

/** Monotone cubic (Fritsch-Carlson) through (xs, ys). */
export function monotone(xs: number[], ys: number[]): (x: number) => number {
  const n = xs.length;
  if (n === 2)
    return (x) => ys[0] + ((ys[1] - ys[0]) * (x - xs[0])) / (xs[1] - xs[0]);
  const d: number[] = [];
  for (let i = 0; i + 1 < n; i++)
    d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  const m: number[] = [d[0]];
  for (let i = 1; i + 1 < n; i++)
    m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  m.push(d[n - 2]);
  for (let i = 0; i + 1 < n; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const h = a * a + b * b;
    if (h > 9) {
      const k = 3 / Math.sqrt(h);
      m[i] = k * a * d[i];
      m[i + 1] = k * b * d[i];
    }
  }
  return (x) => {
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i] +
      (t3 - 2 * t2 + t) * h * m[i] +
      (-2 * t3 + 3 * t2) * ys[i + 1] +
      (t3 - t2) * h * m[i + 1]
    );
  };
}

// ---------- the skin ----------

export const endOf = (
  e: EndSpec | undefined,
): { kind: EndKind; length?: number; apex?: V2 } =>
  e === undefined ? { kind: "flat" } : typeof e === "string" ? { kind: e } : e;

/** Section positions along the spine, metres. */
export function sectionPositions(
  spec: SkinSpec,
  length: number,
  op: string,
): number[] {
  return spec.sections.map((s, i) => {
    if (typeof s.at === "number") return s.at;
    if (typeof s.t === "number") return s.t * length;
    throw fail(
      "skin.sections",
      `section ${i + 1} has no position`,
      `${op}, section ${s.name ?? i + 1}`,
      "give at (metres along the spine) or t (fraction of its length)",
    );
  });
}

export function spineOf(spec: SkinSpec, op: string): Spine {
  const sp = spec.spine ?? {};
  if ("points" in sp) return bentSpine(sp.points, op);
  const start = sp.start ?? [0, 0, 0];
  const dir = sp.dir ?? [0, 0, 1];
  if (len(dir) < 1e-12)
    throw fail(
      "skin.spine",
      "the spine direction is zero",
      op,
      "give dir, for example [0, 0, 1]",
    );
  let length = sp.length;
  if (length === undefined) {
    const ats = spec.sections
      .map((s) => s.at)
      .filter((x): x is number => typeof x === "number");
    length = ats.length ? Math.max(...ats) : 1;
  }
  return straightSpine(start, dir, length);
}

/** Side of an outline segment by its outward normal in (u, v): u > 0 is the asset's left. */
export function sideOfNormal(nu: number, nv: number): string {
  if (Math.abs(nv) >= Math.abs(nu)) return nv > 0 ? "top" : "bottom";
  return nu > 0 ? "left" : "right";
}

export function buildSkin(op: string, spec: SkinSpec): SoftBody {
  if (spec.plate) {
    const b = buildPlate(op, spec.plate);
    b.landmarks = (spec.landmarks ?? []).map((l) => resolveLandmark(b, op, l));
    return b;
  }
  if (spec.steps?.length) {
    const b = buildStepped(op, spec, buildSkin);
    b.landmarks = (spec.landmarks ?? []).map((l) => resolveLandmark(b, op, l));
    return b;
  }
  if (spec.through || spec.corners_from) {
    const r = resolveThrough(op, {
      lines: spec.lines ?? {},
      through: spec.through ?? [],
      corners_from: spec.corners_from,
      points: spec.points,
      snap: spec.snap,
      group: spec.group,
      crown: spec.crown,
      flank: spec.flank,
      stations: spec.stations,
      under: spec.under,
      mirror: spec.mirror,
      between: spec.between,
      ends: spec.ends,
      detail: spec.detail,
    });
    const b = buildSkin(op, { ...r.spec, landmarks: spec.landmarks });
    b.report.push(...r.report);
    return b;
  }
  const secs = spec.sections;
  if (!Array.isArray(secs) || secs.length < 2)
    throw fail(
      "skin.sections",
      `a skin needs at least 2 sections, got ${secs?.length ?? 0}`,
      op,
      "give sections: [{ at: 0, w, h }, { at: 1, w, h }]",
    );
  const spine = spineOf(spec, op);
  const S = sectionPositions(spec, spine.length, op);
  for (let i = 1; i < S.length; i++)
    if (!(S[i] > S[i - 1] + 1e-9))
      throw fail(
        "skin.sections",
        `section ${i + 1} at ${metres(S[i])} is not after section ${i} at ${metres(S[i - 1])}`,
        `${op}, section ${secs[i].name ?? i + 1}`,
        "order sections from the tail to the nose with rising positions",
      );
  const ruled = (spec.between ?? "ruled") === "ruled";
  // outlines, with offset and twist applied in the section plane
  let outlines: KeyedOutline[] = secs.map((s, i) =>
    keyedOutline(s, `${op}, section ${s.name ?? i + 1}`),
  );
  outlines = matchKeys(outlines);
  const K = outlines[0].keys.length;
  outlines.forEach((o, i) => {
    if (o.keys.length !== K)
      throw fail(
        "skin.outline",
        `section ${i + 1} has ${o.keys.length} corners where section 1 has ${K}`,
        `${op}, section ${secs[i].name ?? i + 1}`,
        "give every section the same corners",
      );
  });
  let ext = 0;
  for (const s of secs) ext = Math.max(ext, s.w ?? 0, s.h ?? 0);
  for (const o of outlines)
    for (const p of o.pts)
      ext = Math.max(ext, 2 * Math.abs(p[0]), 2 * Math.abs(p[1]));
  ext = Math.max(ext, S[S.length - 1] - S[0]);
  const detail = spec.detail ?? ext / 60;
  if (!(detail > 0))
    throw fail(
      "skin.detail",
      "detail must be above 0 m",
      op,
      "give detail in metres, for example 0.01",
    );
  // points per span: the same for every section
  const lens = outlines.map(spanLengths);
  const counts: number[] = [];
  for (let k = 0; k < K; k++)
    counts.push(
      Math.max(1, Math.ceil(Math.max(...lens.map((l) => l[k])) / detail)),
    );
  const R = counts.reduce((a, b) => a + b, 0);
  const keyCol: number[] = [];
  {
    let c = 0;
    for (let k = 0; k < K; k++) {
      keyCol.push(c);
      c += counts[k];
    }
  }
  // the top and bottom keys lie on the mirror plane of a centred skin: when soft in every
  // section they are not made vertices (the symmetric faceting cut cannot take edges in its plane)
  const halfStep = outlines[0].keys.map(
    (key, k) => key.kind === "axis" && outlines.every((o) => !o.keys[k].sharp),
  );
  const rings2: V2[][] = outlines.map((o, i) => {
    const tw = ((secs[i].twist ?? 0) * Math.PI) / 180;
    const off = secs[i].offset ?? [0, 0];
    const c = Math.cos(tw);
    const sn = Math.sin(tw);
    return resample(o, counts, halfStep).map(([u, v]): V2 => [
      u * c - v * sn + off[0],
      u * sn + v * c + off[1],
    ]);
  });
  // ring stations
  const st: number[] = [];
  const spanOf: number[] = [];
  for (let i = 0; i + 1 < S.length; i++) {
    const n = Math.max(1, Math.ceil((S[i + 1] - S[i]) / detail));
    for (let k = 0; k < n; k++) {
      st.push(S[i] + ((S[i + 1] - S[i]) * k) / n);
      spanOf.push(i);
    }
  }
  st.push(S[S.length - 1]);
  spanOf.push(S.length - 2);
  // interpolated 2D rings at every station
  const interp: ((s: number) => V2)[] = [];
  for (let j = 0; j < R; j++) {
    if (ruled) {
      interp.push((s) => {
        let i = 0;
        while (i < S.length - 2 && s > S[i + 1]) i++;
        const t = (s - S[i]) / (S[i + 1] - S[i]);
        const a = rings2[i][j];
        const b = rings2[i + 1][j];
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      });
    } else {
      const fu = monotone(
        S,
        rings2.map((r) => r[j][0]),
      );
      const fv = monotone(
        S,
        rings2.map((r) => r[j][1]),
      );
      interp.push((s) => [fu(s), fv(s)]);
    }
  }
  const pos: number[] = [];
  const sv: number[] = [];
  const pv: number[] = [];
  const tris: number[] = [];
  const triRegion: string[] = [];
  const hard: [number, number][] = [];
  const addV = (p: Vec3, s: number, pp: number) => {
    pos.push(p[0], p[1], p[2]);
    sv.push(s);
    pv.push(pp);
    return pos.length / 3 - 1;
  };
  const place = (f: Frame, q: V2): Vec3 =>
    add(f.o, add(mul(f.u, q[0]), mul(f.v, q[1])));
  const rings: number[][] = st.map((s, ri) => {
    const f = spine.at(s);
    const isSec = S.indexOf(s);
    return Array.from({ length: R }, (_, j) => {
      const q = isSec >= 0 ? rings2[isSec][j] : interp[j](s);
      void ri;
      return addV(place(f, q), s, j / R);
    });
  });
  // span and side names
  const spanName = (i: number) =>
    secs[i].name && secs[i + 1].name
      ? `${secs[i].name}-${secs[i + 1].name}`
      : `span${i + 1}`;
  const colSide = (i: number): string[] => {
    const a = rings2[i];
    const b = rings2[i + 1];
    return Array.from({ length: R }, (_, j) => {
      const j2 = (j + 1) % R;
      // outward normal of the segment j -> j2 (the ring runs clockwise in u, v)
      const du = a[j2][0] - a[j][0] + b[j2][0] - b[j][0];
      const dv = a[j2][1] - a[j][1] + b[j2][1] - b[j][1];
      return sideOfNormal(-dv, du);
    });
  };
  const sides = Array.from({ length: S.length - 1 }, (_, i) => colSide(i));
  const quad = (a: number, b: number, c: number, d: number, region: string) => {
    // a b on ring i, d c on ring i + 1; split by the shorter diagonal
    const P = (x: number): Vec3 => [pos[x * 3], pos[x * 3 + 1], pos[x * 3 + 2]];
    if (dist(P(a), P(c)) <= dist(P(b), P(d))) tris.push(a, b, c, a, c, d);
    else tris.push(a, b, d, b, c, d);
    triRegion.push(region, region);
  };
  for (let r = 0; r + 1 < rings.length; r++) {
    const i = spanOf[r];
    for (let j = 0; j < R; j++) {
      const j2 = (j + 1) % R;
      quad(
        rings[r][j],
        rings[r][j2],
        rings[r + 1][j2],
        rings[r + 1][j],
        `${op}:${spanName(i)}.${sides[i][j]}`,
      );
    }
  }
  // chines: key columns sharp at both ends of a span
  const keyNames = outlines[0].keys.map((_, k) => {
    const named = outlines.find((o) => o.keys[k].sharp);
    return (named ?? outlines[0]).keys[k].name;
  });
  const chinePts = new Map<string, number[][]>();
  for (let k = 0; k < K; k++) {
    const j = keyCol[k];
    let run: number[] = [];
    const flush = () => {
      if (run.length > 1) {
        const l = chinePts.get(keyNames[k]) ?? [];
        l.push(run);
        chinePts.set(keyNames[k], l);
      }
      run = [];
    };
    for (let r = 0; r + 1 < rings.length; r++) {
      const i = spanOf[r];
      const sharp = outlines[i].keys[k].sharp && outlines[i + 1].keys[k].sharp;
      if (!sharp) {
        flush();
        continue;
      }
      if (!run.length) run.push(rings[r][j]);
      run.push(rings[r + 1][j]);
      hard.push([rings[r][j], rings[r + 1][j]]);
    }
    flush();
  }
  // ends
  const lines: NamedLine[] = [];
  const endSpecs = [endOf(spec.ends?.start), endOf(spec.ends?.end)];
  endSpecs.forEach((e, which) => {
    const isEnd = which === 1;
    const ring = isEnd ? rings[rings.length - 1] : rings[0];
    const secI = isEnd ? S.length - 1 : 0;
    const s0 = S[secI];
    const f = spine.at(s0);
    const region = `${op}:${isEnd ? "nose" : "tail"}`;
    const off = secs[secI].offset ?? [0, 0];
    const r2 = rings2[secI];
    // caps, domes and apexes centre on the end outline's own box centre
    const c2: V2 = [
      (Math.min(...r2.map((q) => q[0])) + Math.max(...r2.map((q) => q[0]))) / 2,
      (Math.min(...r2.map((q) => q[1])) + Math.max(...r2.map((q) => q[1]))) / 2,
    ];
    const size = Math.max(
      secs[secI].w ?? 0,
      secs[secI].h ?? 0,
      ...r2.map((q) => 2 * Math.hypot(q[0] - c2[0], q[1] - c2[1])),
    );
    // Rings of an end carry fewer points as they shrink (per span at least one), stitched to
    // the next by their position round the section; keys keep the same position, so chines stay
    // on one column. No fan of a hundred slivers into a centre or an apex.
    type Ring = { v: number[]; p: number[]; col: number[] };
    const tw = ((secs[secI].twist ?? 0) * Math.PI) / 180;
    const cs = Math.cos(tw);
    const sn = Math.sin(tw);
    const paramsOf = (cnt: number[]) => {
      const p: number[] = [];
      const col: number[] = [];
      for (let kk = 0; kk < K; kk++) {
        col.push(p.length);
        for (let s = 0; s < cnt[kk]; s++)
          p.push(kk + (s + (halfStep[kk] ? 0.5 : 0)) / cnt[kk]);
      }
      return { p, col };
    };
    const endRing = (g: number, fr: Frame, sAt: number, ctr: V2 = c2): Ring => {
      const cnt = counts.map((c) => Math.max(1, Math.round(c * g)));
      const { p, col } = paramsOf(cnt);
      const v = resample(outlines[secI], cnt, halfStep).map(([u, w], j) => {
        const q: V2 = [u * cs - w * sn + off[0], u * sn + w * cs + off[1]];
        return addV(
          place(fr, [ctr[0] + (q[0] - c2[0]) * g, ctr[1] + (q[1] - c2[1]) * g]),
          sAt,
          p[j] / K,
        );
      });
      return { v, p, col };
    };
    const full: Ring = { v: ring, ...paramsOf(counts) };
    const stitch = (A: Ring, B: Ring | number) => {
      const nA = A.v.length;
      if (typeof B === "number") {
        for (let j = 0; j < nA; j++) {
          tris.push(A.v[j], A.v[(j + 1) % nA], B);
          triRegion.push(region);
        }
        return;
      }
      const nB = B.v.length;
      const pa = (i: number) => (i < nA ? A.p[i] : A.p[i - nA] + K);
      const pb = (j: number) => (j < nB ? B.p[j] : B.p[j - nB] + K);
      let i = 0;
      let j = 0;
      while (i < nA || j < nB) {
        if (j >= nB || (i < nA && pa(i + 1) <= pb(j + 1))) {
          tris.push(A.v[i % nA], A.v[(i + 1) % nA], B.v[j % nB]);
          i++;
        } else {
          tris.push(A.v[i % nA], B.v[(j + 1) % nB], B.v[j % nB]);
          j++;
        }
        triRegion.push(region);
      }
    };
    const flip = !isEnd; // the tail cap faces the other way along the spine
    const startTri = tris.length;
    if (e.kind === "flat" && !starShaped(r2, c2)) {
      // a ring that is not star-shaped about its centre (long, thin and uneven): shrunk rings
      // would cross; the cap is the ring triangulated as a polygon
      for (const [a, b, c] of earClip(r2)) {
        tris.push(ring[a], ring[b], ring[c]);
        triRegion.push(region);
      }
      for (let j = 0; j < R; j++) hard.push([ring[j], ring[(j + 1) % R]]);
      lines.push({
        name: `${op}:rim.${isEnd ? "nose" : "tail"}`,
        kind: "rim",
        points: [...ring, ring[0]].map(
          (v) => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]] as Vec3,
        ),
      });
    } else if (e.kind === "flat") {
      let prev = full;
      const steps = Math.max(1, Math.min(8, Math.ceil(size / 2 / detail / 2)));
      for (let k = 1; k < steps; k++) {
        const next = endRing(1 - k / steps, f, s0);
        stitch(prev, next);
        prev = next;
      }
      stitch(prev, addV(place(f, c2), s0, 0));
      for (let j = 0; j < R; j++) hard.push([ring[j], ring[(j + 1) % R]]);
      lines.push({
        name: `${op}:rim.${isEnd ? "nose" : "tail"}`,
        kind: "rim",
        points: [...ring, ring[0]].map(
          (v) => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]] as Vec3,
        ),
      });
    } else {
      const L = e.length ?? (e.kind === "dome" ? size / 2 : size / 2);
      if (!(L >= 0))
        throw fail(
          "skin.end",
          "an end length must be 0 m or more",
          `${op}, ${isEnd ? "nose" : "tail"}`,
          "give length in metres",
        );
      const dir = isEnd ? 1 : -1;
      const m = Math.max(2, Math.ceil(L / detail));
      let prev = full;
      // per sharp key: its column from the end ring out to the apex
      const cols = new Map<number, number[]>();
      if (e.kind === "point")
        for (let kk = 0; kk < K; kk++)
          if (outlines[secI].keys[kk].sharp) cols.set(kk, [ring[keyCol[kk]]]);
      for (let k = 1; k < m; k++) {
        let x: number;
        let g: number;
        if (e.kind === "point") {
          x = (L * k) / m;
          g = 1 - k / m;
        } else {
          const phi = ((Math.PI / 2) * k) / m;
          x = L * Math.sin(phi);
          g = Math.cos(phi);
        }
        // a point end with a stated apex: the rings close toward it
        const ctr: V2 =
          e.kind === "point" && e.apex
            ? [
                c2[0] + (e.apex[0] - c2[0]) * (1 - g),
                c2[1] + (e.apex[1] - c2[1]) * (1 - g),
              ]
            : c2;
        const next = endRing(g, spine.at(s0 + dir * x), s0 + dir * x, ctr);
        stitch(prev, next);
        for (const [kk, col] of cols) col.push(next.v[next.col[kk]]);
        prev = next;
      }
      const apex = addV(
        place(spine.at(s0 + dir * L), (e.kind === "point" && e.apex) || c2),
        s0 + dir * L,
        0,
      );
      stitch(prev, apex);
      // chines run on straight to the apex of a pointed end
      for (const [kk, col] of cols) {
        col.push(apex);
        for (let q = 0; q + 1 < col.length; q++)
          hard.push([col[q], col[q + 1]]);
        const runs = chinePts.get(keyNames[kk]) ?? [];
        const join = runs.find((r) => r[isEnd ? r.length - 1 : 0] === col[0]);
        if (join) {
          if (isEnd) join.push(...col.slice(1));
          else join.unshift(...col.slice(1).reverse());
        } else runs.push(isEnd ? col : [...col].reverse());
        chinePts.set(keyNames[kk], runs);
      }
    }
    if (flip)
      for (let t = startTri; t < tris.length; t += 3) {
        const x = tris[t + 1];
        tris[t + 1] = tris[t + 2];
        tris[t + 2] = x;
      }
  });
  for (const [name, runs] of chinePts)
    runs.forEach((run, i) =>
      lines.push({
        name: `${op}:chine.${name}${runs.length > 1 ? `#${i + 1}` : ""}`,
        kind: "chine",
        points: run.map(
          (v) => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]] as Vec3,
        ),
      }),
    );
  // regions
  const names = [...new Set(triRegion)];
  const index = new Map(names.map((n, i) => [n, i]));
  const mesh: RegionMesh = {
    positions: Float64Array.from(pos),
    triangles: Uint32Array.from(tris),
    region: Uint32Array.from(triRegion.map((n) => index.get(n) as number)),
    regions: names.map((name) => ({ name, op })),
    hardEdges: Uint32Array.from(
      hard.flatMap(([a, b]) => [Math.min(a, b), Math.max(a, b)]),
    ),
  };
  if (signedVolume(mesh.positions, mesh.triangles) < 0)
    for (let t = 0; t < mesh.triangles.length; t += 3) {
      const x = mesh.triangles[t + 1];
      mesh.triangles[t + 1] = mesh.triangles[t + 2];
      mesh.triangles[t + 2] = x;
    }
  afterOp(mesh);
  if (!mesh.check?.ok) {
    const f = mesh.check?.faults[0];
    throw fail(
      "skin.invalid",
      `the skin is not a valid closed solid: ${mesh.check?.message}`,
      f ? `${op}, region ${f.region} at ${at3(f.at)}` : op,
      "lower the twist between neighbouring sections, space sections further apart on a bent spine, or give convex outlines",
    );
  }
  const body: SoftBody = {
    mesh,
    lines,
    landmarks: [],
    param: { s: Float64Array.from(sv), p: Float64Array.from(pv) },
    report: [],
    structure: {
      kind: "skin",
      op,
      spec,
      dense: Float64Array.from(mesh.positions),
    },
  };
  body.landmarks = (spec.landmarks ?? []).map((l) =>
    resolveLandmark(body, op, l),
  );
  const vol = signedVolume(mesh.positions, mesh.triangles);
  body.report.push(
    `skin ${op}: closed and valid, ${mesh.triangles.length / 3} triangles, ${secs.length} sections, ${ruled ? "ruled" : "smooth"}, length ${metres(S[S.length - 1] - S[0])} between end sections, volume ${+vol.toFixed(4)} m3.`,
    `regions ${names.length}: ${names.map((n) => n.slice(op.length + 1)).join(", ")}.`,
    lines.length
      ? `lines: ${lines.map((l) => l.name.slice(op.length + 1)).join(", ")}.`
      : "lines: none (no sharp corners; use round 0 or polygon corners for chines).",
  );
  return body;
}

/** A landmark on a body: by region and two fractions (skins), by region bounds (other bodies), or nearest to a point. */
export function resolveLandmark(
  b: SoftBody,
  op: string,
  l: LandmarkSpec,
): Landmark {
  const m = b.mesh;
  const P = m.positions;
  const V = P.length / 3;
  if (l.near) {
    let best = 0;
    let bd = Infinity;
    for (let v = 0; v < V; v++) {
      const d = Math.hypot(
        P[v * 3] - l.near[0],
        P[v * 3 + 1] - l.near[1],
        P[v * 3 + 2] - l.near[2],
      );
      if (d < bd) {
        bd = d;
        best = v;
      }
    }
    return {
      name: l.name,
      at: [P[best * 3], P[best * 3 + 1], P[best * 3 + 2]],
    };
  }
  if (!l.region || !l.at)
    throw fail(
      "skin.landmark",
      `landmark ${l.name} needs region and at: [along, round], or near: [x, y, z]`,
      op,
      `landmarks: [{ name: "${l.name}", region: "span1.top", at: [0.5, 0.5] }]`,
    );
  const full = l.region.includes(":") ? l.region : `${op}:${l.region}`;
  const r = m.regions.findIndex((x) => x.name === full);
  if (r < 0)
    throw fail(
      "skin.landmark",
      `no region ${full}`,
      op,
      `regions: ${m.regions
        .map((x) => x.name)
        .slice(0, 12)
        .join(", ")}`,
    );
  const verts = new Set<number>();
  for (let t = 0; t < m.region.length; t++)
    if (m.region[t] === r)
      for (let k = 0; k < 3; k++) verts.add(m.triangles[t * 3 + k]);
  const list = [...verts];
  const [fa, fb] = l.at;
  if (b.param && b.param.s.length === V) {
    const s = list.map((v) => b.param!.s[v]);
    let p = list.map((v) => b.param!.p[v]);
    if (Math.min(...p) < 0.1 && Math.max(...p) > 0.9)
      p = p.map((x) => (x < 0.5 ? x + 1 : x));
    const s0 = Math.min(...s);
    const s1 = Math.max(...s);
    const p0 = Math.min(...p);
    const p1 = Math.max(...p);
    const gs = s0 + fa * (s1 - s0);
    const gp = p0 + fb * (p1 - p0);
    let best = list[0];
    let bd = Infinity;
    list.forEach((v, i) => {
      const d =
        ((s[i] - gs) / (s1 - s0 || 1)) ** 2 +
        ((p[i] - gp) / (p1 - p0 || 1)) ** 2;
      if (d < bd) {
        bd = d;
        best = v;
      }
    });
    return {
      name: l.name,
      at: [P[best * 3], P[best * 3 + 1], P[best * 3 + 2]],
      region: full,
    };
  }
  // other bodies: fractions of the region's box along its two longest axes
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const v of list)
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], P[v * 3 + a]);
      hi[a] = Math.max(hi[a], P[v * 3 + a]);
    }
  const ax = [0, 1, 2].sort((a, c) => hi[c] - lo[c] - (hi[a] - lo[a]));
  const goal: Vec3 = [
    (lo[0] + hi[0]) / 2,
    (lo[1] + hi[1]) / 2,
    (lo[2] + hi[2]) / 2,
  ];
  goal[ax[0]] = lo[ax[0]] + fa * (hi[ax[0]] - lo[ax[0]]);
  goal[ax[1]] = lo[ax[1]] + fb * (hi[ax[1]] - lo[ax[1]]);
  let best = list[0];
  let bd = Infinity;
  for (const v of list) {
    const d =
      (P[v * 3 + ax[0]] - goal[ax[0]]) ** 2 +
      (P[v * 3 + ax[1]] - goal[ax[1]]) ** 2;
    if (d < bd) {
      bd = d;
      best = v;
    }
  }
  return {
    name: l.name,
    at: [P[best * 3], P[best * 3 + 1], P[best * 3 + 2]],
    region: full,
  };
}

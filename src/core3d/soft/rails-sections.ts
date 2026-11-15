// Sections stated once for a rails body (soft/rails.ts): a section is the ordered rail points of
// the body's cross section in a unit box (u across, v up), from a preset or stated by name; guide
// lines along the length give the box at each z (plan half width or inner and outer side, top and
// bottom height, optionally a centre offset). Each section point becomes one rail: the point scaled
// into the box at every z where a guide or a section changes. Several sections at stated z values
// are blended between (same names; a name missing in one section runs together with the rail
// before it there). A rail stated in `rails` with a section rail's name replaces it (points or
// views), or with only `with` keeps the section's points and runs together where stated.
// Axes: metres, Y up, the body faces +Z, its left is +X.
import { KernelError } from "../kernel/exact/errors.ts";
import type { Vec3 } from "../kernel/mesh/types.ts";
import type { References } from "../ref/refset.ts";
import type { RailFromViews, RailSpec } from "./rails.ts";

type V2 = [number, number];

/** One section point: u 0 (centre line, or a ring's inner side) to 1 (outer side), v 0 bottom to 1 top. */
export interface SectionPoint {
  name: string;
  u: number;
  v: number;
  fold?: "sharp" | "soft" | "crisp";
}

/** A section point in metres (a section with `"unit": "m"`): x across, y up. */
export interface SectionPointM {
  name: string;
  x: number;
  y: number;
  fold?: "sharp" | "soft" | "crisp";
}

/** A preset section and its few numbers (all fractions of the box). */
export type SectionPreset =
  | { preset: "box"; chamfer?: number }
  | { preset: "crowned"; crown?: number; shoulder?: number; chine?: number }
  | {
      preset: "flat_top_soft_shoulder";
      shoulder?: number;
      steps?: number;
      chine?: number;
      /** Ring only: the shoulder on the inner side too (default true). */
      inner?: boolean;
    }
  | { preset: "teardrop"; n?: number; steps?: number; widest?: number }
  | { preset: "wedge"; bottom?: number; chamfer?: number };

export type SectionShape = (
  | SectionPreset
  | { points: SectionPoint[]; unit?: "box" }
  | { points: SectionPointM[]; unit: "m" }
) & {
  /** Ring only: the rail the ring starts at (default the inner side's at mid height). */
  start?: string;
};

/** A guide along the length: points [z, value] in metres, or read from a stored outline. */
export type Guide =
  | V2[]
  | {
      outline: string;
      /** Side view: the outline's top, bottom or middle; top view: outer (default) or inner crossing. */
      edge?: "top" | "bottom" | "middle" | "outer" | "inner";
      within?: [number, number];
      from?: number;
      to?: number;
      step?: number;
      picture?: string;
    };

export interface SectionGuides {
  /** Plan half width [z, w] (mirrored: from x 0, or from `centre`). */
  half_width?: Guide;
  /** Plan centre [z, x] (default 0). */
  centre?: Guide;
  /** A ring's inner and outer side [z, x] instead of `half_width` and `centre`. */
  inner?: Guide;
  outer?: Guide;
  /** Top and bottom height [z, y]. */
  top: Guide;
  bottom: Guide;
}

export interface SectionsSpec {
  section?: SectionShape;
  /** Several sections at stated z, blended between. */
  sections?: (SectionShape & { at: number })[];
  guides?: SectionGuides;
}

const fail = (cause: string, place: string, retry: string) =>
  new KernelError("rails.spec", cause, place, retry);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** The half section of a preset, top centre (u 0, v 1) to keel (u 0, v 0) round the +u side. */
export function presetHalf(p: SectionPreset): SectionPoint[] {
  const pt = (
    name: string,
    u: number,
    v: number,
    fold?: "soft",
  ): SectionPoint => ({ name, u, v, ...(fold ? { fold } : {}) });
  switch (p.preset) {
    case "box": {
      const c = p.chamfer ?? 0.1;
      if (c <= 0)
        return [
          pt("top", 0, 1),
          pt("top_side", 1, 1),
          pt("bottom_side", 1, 0),
          pt("keel", 0, 0),
        ];
      return [
        pt("top", 0, 1),
        pt("top_edge", 1 - c, 1),
        pt("side_top", 1, 1 - c),
        pt("side_bottom", 1, c),
        pt("bottom_edge", 1 - c, 0),
        pt("keel", 0, 0),
      ];
    }
    case "crowned": {
      const k = p.crown ?? 0.15;
      const s = p.shoulder ?? 0.15;
      const c = p.chine ?? 0.15;
      return [
        pt("top", 0, 1),
        pt("crown", 0.55, 1 - 0.3 * k),
        pt("shoulder", 0.9, 1 - k),
        pt("side", 1, 1 - k - s),
        pt("chine", 1, c),
        pt("bilge", 1 - c, 0),
        pt("keel", 0, 0),
      ];
    }
    case "flat_top_soft_shoulder": {
      const r = p.shoulder ?? 0.25;
      const n = Math.max(1, Math.round(p.steps ?? 2));
      const c = p.chine ?? 0.1;
      const out = [pt("top", 0, 1), pt("hood_edge", 1 - r, 1, "soft")];
      for (let i = 1; i <= n; i++) {
        const a = ((i / (n + 1)) * Math.PI) / 2;
        out.push(
          pt(
            `shoulder_${i}`,
            1 - r + r * Math.sin(a),
            1 - r + r * Math.cos(a),
            "soft",
          ),
        );
      }
      out.push(pt("side", 1, 1 - r, "soft"));
      if (c > 0) out.push(pt("chine", 1, c), pt("bilge", 1 - c, 0));
      else out.push(pt("bottom_side", 1, 0));
      out.push(pt("keel", 0, 0));
      return out;
    }
    case "teardrop": {
      const n = p.n ?? 2;
      const k = Math.max(2, Math.round(p.steps ?? 4));
      const wv = p.widest ?? 0.6;
      const out = [pt("top", 0, 1)];
      for (let i = 1; i <= k; i++) {
        const a = ((i / k) * Math.PI) / 2;
        const u = Math.pow(Math.sin(a), 2 / n);
        const v = wv + (1 - wv) * Math.pow(Math.cos(a), 2 / n);
        out.push(pt(i === k ? "widest" : `round_${i}`, u, v, "soft"));
      }
      out.push(pt("low", 0.5, wv * 0.4), pt("keel", 0, 0));
      return out;
    }
    case "wedge": {
      const b = p.bottom ?? 0.5;
      const c = p.chamfer ?? 0.1;
      return [
        pt("top", 0, 1),
        pt("top_edge", 1 - c, 1),
        pt("side_top", 1, 1 - c),
        pt("bottom_edge", b, 0),
        pt("keel", 0, 0),
      ];
    }
  }
  throw fail(
    `section preset "${(p as { preset: string }).preset}" is not one of box, crowned, flat_top_soft_shoulder, teardrop, wedge`,
    "section",
    '{ "section": { "preset": "crowned", "crown": 0.15 } }',
  );
}

/**
 * A ring from a half section: the +u side as the outer side, its mirror as the inner side; the
 * centre points (u 0) once. Starts at `start`, or at the inner side's point above mid height
 * (so the closing side, last rail to first, is the inner side across its middle).
 */
export function ringOf(half: SectionPoint[], start?: string): SectionPoint[] {
  const centre = (p: SectionPoint) => p.u < 1e-9;
  const loop: SectionPoint[] = [];
  for (const p of half)
    loop.push(
      centre(p)
        ? { ...p, u: 0.5 }
        : { ...p, name: `out_${p.name}`, u: 0.5 + 0.5 * p.u },
    );
  for (let i = half.length - 1; i >= 0; i--) {
    const p = half[i];
    if (centre(p)) continue;
    loop.push({ ...p, name: `in_${p.name}`, u: 0.5 - 0.5 * p.u });
  }
  let s = start ? loop.findIndex((p) => p.name === start) : -1;
  if (start && s < 0)
    throw fail(
      `section start "${start}" is not one of its rails (${loop.map((p) => p.name).join(", ")})`,
      "section",
      `"start": "${loop[0].name}"`,
    );
  if (s < 0) {
    // the inner side going up: the first point at or above mid height after one below it
    const N = loop.length;
    for (let i = 0; i < N && s < 0; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % N];
      if (a.u < 0.5 && b.u < 0.5 + 1e-9 && a.v <= 0.5 && b.v > 0.5)
        s = (i + 1) % N;
    }
    if (s < 0) s = 0;
  }
  return [...loop.slice(s), ...loop.slice(0, s)];
}

/** The points of one section shape (a half when mirrored, a whole ring otherwise). */
function shapePoints(sh: SectionShape, mirror: boolean): SectionPoint[] {
  if ("points" in sh && sh.points) {
    if (sh.points.length < 2)
      throw fail(
        "a section needs two or more points",
        "section",
        '{ "points": [{ "name": "top", "u": 0, "v": 1 }, { "name": "side", "u": 1, "v": 0.5 }, { "name": "keel", "u": 0, "v": 0 }] }',
      );
    return (sh.points as SectionPoint[]).map((p) => ({ ...p }));
  }
  const half = presetHalf(sh as SectionPreset);
  return mirror ? half : ringOf(half, sh.start);
}

const lerpTab = (tab: V2[], z: number): number => {
  if (z <= tab[0][0]) return tab[0][1];
  const n = tab.length - 1;
  if (z >= tab[n][0]) return tab[n][1];
  for (let i = 1; i <= n; i++)
    if (z <= tab[i][0]) {
      const [z0, v0] = tab[i - 1];
      const [z1, v1] = tab[i];
      return z1 - z0 < 1e-12 ? v1 : v0 + ((v1 - v0) * (z - z0)) / (z1 - z0);
    }
  return tab[n][1];
};

/**
 * Sections and guides expanded to rails (the spec's own `rails` override by name). `read` reads
 * one rail from the views (rails.ts' reader), for guides that name stored outlines.
 */
export function expandSections(
  op: string,
  spec: SectionsSpec & {
    rails?: RailSpec[];
    mirror?: boolean;
    stations?: unknown;
  },
  read: (name: string, v: RailFromViews) => { pts: Vec3[]; words: string },
  refs: References | undefined,
): { rails: RailSpec[]; words: string[]; stations?: number[] } {
  const mirror = spec.mirror !== false;
  const list: (SectionShape & { at: number })[] = spec.sections?.length
    ? [...spec.sections].sort((a, b) => a.at - b.at)
    : [{ ...(spec.section as SectionShape), at: 0 }];
  // sections all in metres and no guides (or some left out): each guide is the box of each
  // section (the same body as stating them so), and the stations are the sections' z
  const allM = list.every(
    (s) => "points" in s && (s as { unit?: string }).unit === "m",
  );
  const derived: string[] = [];
  let g = spec.guides;
  let derivedStations: number[] | null = null;
  if (
    allM &&
    (!g || !g.top || !g.bottom || (!g.half_width && !(g.inner && g.outer)))
  ) {
    const pts = (s: (typeof list)[number]) =>
      (s as { points: SectionPointM[] }).points;
    for (const s of list)
      for (const p of pts(s))
        if (typeof p.x !== "number" || typeof p.y !== "number")
          throw fail(
            `rails ${op}: section point "${p.name}" at z ${r3(s.at)} has no x and y (the section is "unit": "m")`,
            `${op}: section at z ${r3(s.at)}, point ${p.name}`,
            `{ "name": "${p.name}", "x": 0.4, "y": 0.1 }`,
          );
    const boxOf = (f: (p: SectionPointM[]) => number): V2[] =>
      list.map((s) => [s.at, r3(f(pts(s)))] as V2);
    const xs = (p: SectionPointM[]) => p.map((q) => q.x);
    const ys = (p: SectionPointM[]) => p.map((q) => q.y);
    const made: SectionGuides = {
      top: boxOf((p) => Math.max(...ys(p))),
      bottom: boxOf((p) => Math.min(...ys(p))),
    };
    if (mirror) made.half_width = boxOf((p) => Math.max(...xs(p)));
    else {
      made.inner = boxOf((p) => Math.min(...xs(p)));
      made.outer = boxOf((p) => Math.max(...xs(p)));
    }
    const out: SectionGuides = { ...made, ...(g ?? {}) } as SectionGuides;
    for (const k of Object.keys(made) as (keyof SectionGuides)[])
      if (!g || g[k] === undefined) derived.push(k);
    if (out.inner && out.outer && out.half_width && mirror) delete out.inner;
    g = out;
    if (spec.stations === undefined) derivedStations = list.map((s) => s.at);
  }
  if (!g || !g.top || !g.bottom || (!g.half_width && !(g.inner && g.outer)))
    throw fail(
      `rails ${op}: a section needs guides: "top" and "bottom" heights and "half_width" (or a ring's "inner" and "outer" sides), each [[z, value], ...] in metres or { "outline": <name> }`,
      op,
      '"guides": { "half_width": [[-2, 0.5], [2, 0.4]], "top": [[-2, 0.3], [2, 0.25]], "bottom": [[-2, -0.3], [2, -0.2]] }',
    );
  const used: string[] = [];
  const guide = (key: string, gd: Guide, kind: "x" | "y"): V2[] => {
    let tab: V2[];
    if (Array.isArray(gd)) tab = gd.map((p) => [p[0], p[1]] as V2);
    else {
      if (!refs)
        throw fail(
          `rails ${op}: guide ${key} names outline "${gd.outline}", but no reference set was given`,
          `${op}: guides.${key}`,
          "give it as [[z, value], ...] in metres, or build it in a craft with its references",
        );
      const v: RailFromViews =
        kind === "x"
          ? {
              top: gd.outline,
              y: 0,
              ...(gd.within ? { within: gd.within } : {}),
              ...(gd.edge === "inner" ? { crossing: "inner" as const } : {}),
            }
          : {
              x: 0,
              side: gd.outline,
              edge:
                gd.edge === "bottom" || gd.edge === "middle" ? gd.edge : "top",
            };
      for (const k of ["from", "to", "step", "picture"] as const)
        if (gd[k] !== undefined) (v as Record<string, unknown>)[k] = gd[k];
      const r = read(`${op} guide ${key}`, v);
      tab = r.pts.map((p) => [p[2], kind === "x" ? p[0] : p[1]] as V2);
    }
    tab.sort((a, b) => a[0] - b[0]);
    if (tab.length < 1)
      throw fail(
        `rails ${op}: guide ${key} has no points`,
        `${op}: guides.${key}`,
        `"${key}": [[-2, 0.5], [2, 0.4]]`,
      );
    used.push(`${key} ${tab.length} points`);
    return tab;
  };
  const top = guide("top", g.top, "y");
  const bot = guide("bottom", g.bottom, "y");
  const inner = g.inner ? guide("inner", g.inner, "x") : null;
  const outer = g.outer ? guide("outer", g.outer, "x") : null;
  const hw =
    !inner && g.half_width ? guide("half_width", g.half_width, "x") : null;
  const ctr = g.centre ? guide("centre", g.centre, "x") : null;
  // the box at z: x of u 0 and the width to u 1
  const box = (z: number): { x0: number; w: number; y0: number; h: number } => {
    const y0 = lerpTab(bot, z);
    const h = lerpTab(top, z) - y0;
    if (inner && outer) {
      const a = lerpTab(inner, z);
      return { x0: a, w: lerpTab(outer, z) - a, y0, h };
    }
    const c = ctr ? lerpTab(ctr, z) : 0;
    const w = lerpTab(hw!, z);
    return mirror ? { x0: c, w, y0, h } : { x0: c - w, w: 2 * w, y0, h };
  };
  // the sections' points and one name order over all of them; points in metres turned into the
  // guides' box at the section's z (the same reading as the rails make, so the body passes
  // through the stated metres at that station)
  const inMetres: string[] = [];
  const shapes = list.map((s) => {
    if (!("points" in s) || (s as { unit?: string }).unit !== "m")
      return shapePoints(s, mirror);
    const b = box(s.at);
    if (Math.abs(b.w) < 1e-12 || Math.abs(b.h) < 1e-12)
      throw fail(
        `rails ${op}: the section at z ${r3(s.at)} is in metres, but the guides' box there has no width or height`,
        `${op}: section at z ${r3(s.at)}`,
        "give the guides a width and height at that z",
      );
    inMetres.push(r3(s.at).toString());
    return (s.points as SectionPointM[]).map((p) => {
      if (typeof p.x !== "number" || typeof p.y !== "number")
        throw fail(
          `rails ${op}: section point "${p.name}" at z ${r3(s.at)} has no x and y (the section is "unit": "m")`,
          `${op}: section at z ${r3(s.at)}, point ${p.name}`,
          `{ "name": "${p.name}", "x": 0.4, "y": 0.1 }`,
        );
      return {
        name: p.name,
        u: (p.x - b.x0) / b.w,
        v: (p.y - b.y0) / b.h,
        ...(p.fold ? { fold: p.fold } : {}),
      };
    });
  });
  const names: string[] = [];
  for (const sh of shapes) {
    let after = -1;
    for (const p of sh) {
      const i = names.indexOf(p.name);
      if (i >= 0) after = i;
      else names.splice(++after, 0, p.name);
    }
  }
  // per section, every name's u, v (a missing one runs together with the rail before it there)
  const uv = shapes.map((sh) =>
    names.map((n, i) => {
      let p = sh.find((q) => q.name === n);
      for (let j = i - 1; !p && j >= 0; j--)
        p = sh.find((q) => q.name === names[j]);
      for (let j = i + 1; !p && j < names.length; j++)
        p = sh.find((q) => q.name === names[j]);
      return p!;
    }),
  );
  const folds = names.map(
    (n) =>
      shapes.flatMap((sh) => sh.filter((q) => q.name === n))[0]?.fold ??
      "sharp",
  );
  const uvAt = (z: number, i: number): [number, number] => {
    if (list.length === 1 || z <= list[0].at) return [uv[0][i].u, uv[0][i].v];
    const L = list.length - 1;
    if (z >= list[L].at) return [uv[L][i].u, uv[L][i].v];
    let k = 0;
    while (k + 1 < L && list[k + 1].at < z) k++;
    const t = (z - list[k].at) / Math.max(1e-12, list[k + 1].at - list[k].at);
    const a = uv[k][i];
    const b = uv[k + 1][i];
    return [a.u + t * (b.u - a.u), a.v + t * (b.v - a.v)];
  };
  // where to put points: every z of a guide, of a section, of stated stations; between two
  // sections that differ, a point halfway too (the blend is not straight between guide points)
  const zset = new Set<number>();
  for (const t of [top, bot, inner, outer, hw, ctr])
    for (const p of t ?? []) zset.add(p[0]);
  if (list.length > 1) for (const s of list) zset.add(s.at);
  if (Array.isArray(spec.stations))
    for (const z of spec.stations as number[]) zset.add(z);
  for (const z of derivedStations ?? []) zset.add(z);
  const zAll = [...zset].sort((a, b) => a - b);
  const lo = Math.max(top[0][0], bot[0][0]);
  const hi = Math.min(top[top.length - 1][0], bot[bot.length - 1][0]);
  let zs = zAll.filter((z) => z >= lo - 1e-9 && z <= hi + 1e-9);
  if (list.length > 1) {
    const more: number[] = [];
    for (let k = 0; k + 1 < zs.length; k++) {
      const m = (zs[k] + zs[k + 1]) / 2;
      if (m > list[0].at && m < list[list.length - 1].at) more.push(m);
    }
    zs = [...zs, ...more].sort((a, b) => a - b);
  }
  if (zs.length < 2)
    throw fail(
      `rails ${op}: the guides "top" and "bottom" share fewer than two z values (z ${r3(lo)} to ${r3(hi)})`,
      `${op}: guides`,
      "give each guide points over the whole length",
    );
  // rails stated with `after`: added to the section's rails after the named one (a wing growing
  // out of a flank); the others replace a section rail of the same name
  const added = (spec.rails ?? []).filter(
    (r) => r.after !== undefined && !names.includes(r.name),
  );
  const own = new Map(
    (spec.rails ?? [])
      .filter((r) => !added.includes(r))
      .map((r) => [r.name, r]),
  );
  for (const n of own.keys())
    if (!names.includes(n))
      throw fail(
        `rails ${op}: rail "${n}" is stated in "rails" but is not a rail of the section (${names.join(", ")})`,
        `${op}: rail ${n}`,
        `use a section rail's name to replace it, or add it with "after": "${names[Math.floor(names.length / 2)]}"`,
      );
  const overridden: string[] = [];
  const withAdded: string[] = [];
  const rails: RailSpec[] = names.map((n, i) => {
    const o = own.get(n);
    const gen: RailSpec = {
      name: n,
      points: zs.map((z) => {
        const b = box(z);
        const [u, v] = uvAt(z, i);
        const x = mirror && u < 1e-9 ? 0 : b.x0 + u * b.w;
        return [x, b.y0 + v * b.h, z] as Vec3;
      }),
      ...(folds[i] !== "sharp" ? { fold: folds[i] } : {}),
    };
    if (!o) return gen;
    if (o.points || o.views) {
      overridden.push(n);
      return {
        ...gen,
        ...o,
        ...(o.views && !o.points ? { points: undefined } : {}),
      };
    }
    withAdded.push(n);
    return { ...gen, ...o, points: gen.points };
  });
  for (const a of added) {
    const i = rails.findIndex((r) => r.name === a.after);
    if (i < 0)
      throw fail(
        `rails ${op}: rail "${a.name}" goes "after" "${a.after}", which is not one of ${rails.map((r) => r.name).join(", ")}`,
        `${op}: rail ${a.name}`,
        `"after": "${names[0]}"`,
      );
    const { after: _after, ...r } = a;
    rails.splice(i + 1, 0, r);
  }
  const what = list
    .map((s) =>
      "points" in s && s.points
        ? `${s.points.length} stated points`
        : (s as SectionPreset).preset,
    )
    .map((w, k) => (list.length > 1 ? `${w} at z ${r3(list[k].at)}` : w));
  const anyPoints = list.some((s) => "points" in s && s.points);
  const words = [
    ...(derived.length
      ? [
          `guides derived from the sections in metres: ${derived.join(", ")} from each section's box (no "guides" needed)${derivedStations ? `; stations at the ${derivedStations.length} sections' z` : ""}`,
        ]
      : []),
    ...(anyPoints
      ? [
          `section points read ${inMetres.length ? `in metres (x, y) at z ${inMetres.join(", ")}${inMetres.length < list.length ? ", in the guides' unit box (u, v) elsewhere" : ""}, turned into the guides' box there` : "in the guides' unit box (u, v)"}`,
        ]
      : []),
    `section: ${what.join(", ")}${list.length > 1 ? " (blended between)" : ""}; ${names.length} rails scaled into the guides (${used.join(", ")}) at ${zs.length} z from ${r3(zs[0])} to ${r3(zs[zs.length - 1])}`,
    `rails from the section: ${names.filter((n) => !overridden.includes(n)).join(", ")}${overridden.length ? `; stated by points instead: ${overridden.join(", ")}` : ""}${withAdded.length ? `; section points with a stated "with": ${withAdded.join(", ")}` : ""}${added.length ? `; added: ${added.map((a) => `${a.name} after ${a.after}`).join(", ")}` : ""}`,
  ];
  return {
    rails,
    words,
    ...(derivedStations
      ? { stations: [...derivedStations].sort((a, b) => a - b) }
      : {}),
  };
}

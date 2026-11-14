// Colours from a look picture whose light our studio cannot reproduce (one strong low light,
// glossy highlights, long cast shadows, a coloured backdrop that bounces). The light stays as
// stated; each material gets one base colour so that our render under our studio shows, per
// direction group (up, toward the key, away, under), the picture's value ordering and overall
// level for that material:
//
// - per sample the albedo our light would need, (picture - reflection) / light on white; per group
//   its median; the base value is the median over the groups (each group one vote);
// - a tint shared by every material in a direction group (a bounce from a coloured mat, a warm
//   white balance) is measured as the median of the materials' hues in that group and divided out;
// - the hue is the picture's (tint removed) only where a material's samples agree in hue; else the
//   stated hue keeps and the picture sets the value;
// - the steps between groups, picture against ours, and the contrast (key and light from above
//   against ambient, fill, rim and environment) that brings ours nearest the picture's.

import {
  DIR_GROUPS,
  dirGroup,
  hexOf,
  lightOf,
  lumLin,
  shade,
  specOf,
  toLinear,
  toSrgb,
  value8,
} from "./values.ts";
import { HARD_KEY } from "../look/sheet.ts";
import type {
  DirGroup,
  GroupValue,
  LookStatement,
  MaterialGroup,
  MaterialValues,
  Parts,
  Sample,
  StudioLight,
} from "./values.ts";

type V3 = [number, number, number];
const dot3 = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit3 = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cross3 = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** The colours route's options (part of `valuesFromLook`'s). */
export interface ColoursOptions {
  /**
   * Key against the soft light: a number (1 the stated light; 2 doubles the ratio of key and light
   * from above to ambient, fill, rim and environment), or "fit" for the contrast that brings our
   * steps between direction groups nearest the picture's. Default: the stated light, the fitted
   * contrast proposed.
   */
  contrast?: number | "fit";
  /** A material with fewer samples keeps its colour (default 30). */
  min_samples?: number;
  /** Samples of a material agree in hue when their median spread is within this (default 0.12, a share of the value). */
  hue_spread?: number;
  /**
   * With contrast "fit": also search the hard key look (key 3, the soft share and the key's
   * direction within 35 degrees of the stated one, an exposure that keeps every base colour under
   * white) and take it when its steps are nearer the picture's (default true; false: the stated
   * light's contrasts only).
   */
  hard_key?: boolean;
}

export interface ColoursInput {
  samples: Sample[];
  groups: MaterialGroup[];
  /** The stated light. */
  L: StudioLight;
  /** Light parts per sample at unit strengths (the stated directions, key visibility, occlusion). */
  parts: Parts[];
  faceNames: string[];
  used: number[];
  rejected: number[];
  step: number;
  opts: ColoursOptions;
}

export interface Tint {
  group: DirGroup;
  /** Per channel factor the picture's colours carry in this group (luminance 1). */
  factor: V3;
  /** Materials it was measured on. */
  materials: number;
}

export interface ColoursResult {
  materials: MaterialValues[];
  /** The light written (the stated one, at the chosen contrast). */
  look: LookStatement & { underside: string };
  /** The contrast used, and the one proposed (nearest steps). */
  contrast: number;
  proposed: number;
  /** Root mean square of (picture step - our step) over materials and groups, 0..255: now (contrast 1), used, proposed. */
  stepError: {
    now: number;
    used: number;
    proposed: number;
    hardKey?: number;
  };
  /** The hard key look searched; `used` when the colours were solved under it (contrast "fit"). */
  hardKey?: {
    look: LookStatement & { underside: string; preset: "hard_key" };
    used: boolean;
    offDeg: number;
  };
  tints: Tint[];
  /** Materials that kept their colour (too few samples). */
  kept: string[];
  /** The share of value change over all samples our render explains. */
  explained: number;
  /** Set when the samples cannot carry colours (they do not hold still within a face). */
  refused?: string;
  lines: string[];
}

const med = (v: number[]) => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  const h = s.length >> 1;
  return s.length & 1 ? s[h] : 0.5 * (s[h - 1] + s[h]);
};

/**
 * The light at a contrast c: the key times sqrt(c), every soft part (light from above, ambient,
 * fill, rim, environment) over sqrt(c), so the key against the rest changes by c. All stay within
 * the sheet's 0..3 by scaling together.
 */
export function contrastLight<
  T extends {
    key?: number;
    top?: number;
    ambient?: number;
    fill?: number;
    rim?: number;
    environment?: number;
  },
>(L: T, c: number): T {
  let k = Math.sqrt(c);
  let s = 1 / k;
  // the overall level kept: a typical surface's light (half the key and the light from above,
  // the ambient and environment, some fill and rim) stays the same, so base colours stay comparable
  const soft0 =
    0.5 * (L.top ?? 0) +
    (L.ambient ?? 0) +
    0.4 * (L.fill ?? 0) +
    0.2 * (L.rim ?? 0) +
    (L.environment ?? 0);
  const lvl = 0.5 * (L.key ?? 0) + soft0;
  const g = lvl / Math.max(1e-9, 0.5 * (L.key ?? 0) * k + soft0 * s);
  k *= g;
  s *= g;
  const hard = (L.key ?? 0) * k;
  const soft =
    Math.max(
      L.top ?? 0,
      L.ambient ?? 0,
      L.fill ?? 0,
      L.rim ?? 0,
      L.environment ?? 0,
    ) * s;
  const m = Math.max(hard, soft) / 3;
  if (m > 1) {
    k /= m;
    s /= m;
  }
  const r3 = (v: number) => +v.toFixed(3);
  return {
    ...L,
    key: r3((L.key ?? 0) * k),
    top: r3((L.top ?? 0) * s),
    ambient: r3((L.ambient ?? 0) * s),
    fill: r3((L.fill ?? 0) * s),
    rim: r3((L.rim ?? 0) * s),
    environment: r3((L.environment ?? 0) * s),
  };
}

/** The look statement at a contrast (`contrast` 1 gives the look back): for sheets and the studio. */
export function contrastLook(
  look: Partial<LookStatement>,
  c: number,
  base: Partial<LookStatement> = {},
): Partial<LookStatement> {
  return contrastLight({ ...base, ...look }, c);
}

const CONTRASTS = Array.from({ length: 33 }, (_, i) => 0.25 * 64 ** (i / 32)); // 0.25 .. 16

/** The colours route on the samples a values call took. */
export function coloursRoute(I: ColoursInput): ColoursResult {
  const { samples, groups, L, parts } = I;
  const ng = groups.length;
  const minN = I.opts.min_samples ?? 30;
  const hueTol = I.opts.hue_spread ?? 0.12;
  const up = L.up;
  const grp: DirGroup[] = samples.map((s) => dirGroup(s.n, up, L.dir));
  const lines: string[] = [];

  // ---- do the samples hold still within a face? (a camera on the wrong surface samples noise)
  const byFace = new Map<number, number[]>();
  samples.forEach((s) => {
    if (!byFace.has(s.face)) byFace.set(s.face, []);
    byFace.get(s.face)!.push(value8(s.p));
  });
  const mads: number[] = [];
  for (const v of byFace.values()) {
    if (v.length < 6) continue;
    const m = med(v);
    mads.push(med(v.map((x) => Math.abs(x - m))) * 1.4826);
  }
  const faceSpread = med(mads);
  let refused: string | undefined;
  if (mads.length && faceSpread > 25)
    refused = `the picture's values do not hold still within a face (median spread ${faceSpread.toFixed(0)} levels over ${mads.length} faces, over 25): the camera probably shows another surface there; fit the camera first`;

  // ---- the tint shared by all materials, per direction group
  const chroma = (p: ArrayLike<number>): V3 => {
    const l = Math.max(1e-5, lumLin(p));
    return [p[0] / l, p[1] / l, p[2] / l];
  };
  // A material's own hue is unknown, so the tint is measured between groups: the faces turned up
  // (they see the sky, not the mat) are the reference; each further group's tint is the median
  // over materials of its hue against the same material's hue in a group already known.
  const tints: Tint[] = [];
  const tintOf = new Map<DirGroup, V3>();
  const hueIn: (V3 | null)[][] = Array.from({ length: ng }, (_, m) =>
    DIR_GROUPS.map((G) => {
      const cs = samples
        .filter((s, i) => s.m === m && grp[i] === G && s.w > 0)
        .map((s) => chroma(s.p));
      return cs.length < 20
        ? null
        : ([0, 1, 2].map((c) => med(cs.map((x) => x[c]))) as V3);
    }),
  );
  const order = [...DIR_GROUPS].sort(
    (a, b) =>
      hueIn.filter((h) => h[DIR_GROUPS.indexOf(b)]).length -
        hueIn.filter((h) => h[DIR_GROUPS.indexOf(a)]).length ||
      DIR_GROUPS.indexOf(a) - DIR_GROUPS.indexOf(b),
  );
  // the reference: "up" when two or more materials show it, else the group most of them show
  const ref =
    hueIn.filter((h) => h[0]).length >= 2 ? ("up" as DirGroup) : order[0];
  tintOf.set(ref, [1, 1, 1]);
  for (const G of DIR_GROUPS) {
    if (G === ref) continue;
    const gi = DIR_GROUPS.indexOf(G);
    const ratios: V3[] = [];
    for (let m = 0; m < ng; m++) {
      const h = hueIn[m][gi];
      if (!h) continue;
      // against a known group of this material
      for (const [K, t] of tintOf) {
        const hk = hueIn[m][DIR_GROUPS.indexOf(K)];
        if (!hk) continue;
        ratios.push(
          [0, 1, 2].map((c) => (h[c] / Math.max(1e-4, hk[c])) * t[c]) as V3,
        );
        break;
      }
    }
    if (ratios.length < 2) continue;
    const t = [0, 1, 2].map((c) =>
      Math.exp(med(ratios.map((x) => Math.log(Math.max(1e-4, x[c]))))),
    ) as V3;
    const l = lumLin(t);
    const f = t.map((v) => v / l) as V3;
    tints.push({ group: G, factor: f, materials: ratios.length });
    tintOf.set(G, f);
  }
  tints.unshift({ group: ref, factor: [1, 1, 1], materials: 0 });
  const clean = samples.map((s, i) => {
    const t = tintOf.get(grp[i]);
    return t ? (s.p.map((v, c) => v / t[c]) as V3) : s.p;
  });

  // ---- per material: hue, and the albedo per group under a light
  const mine: number[][] = Array.from({ length: ng }, () => []);
  samples.forEach((s, i) => {
    if (s.w > 0) mine[s.m].push(i);
  });
  const hue: (V3 | null)[] = [];
  const hueNote: string[] = [];
  for (let m = 0; m < ng; m++) {
    const ix = mine[m];
    const stated = groups[m].colour.map(toLinear) as V3;
    if (ix.length < minN) {
      hue.push(null);
      hueNote.push("kept");
      continue;
    }
    const cs = ix.map((i) => chroma(clean[i]));
    const c0 = [0, 1, 2].map((c) => med(cs.map((x) => x[c]))) as V3;
    const spread = med(
      cs.map((x) => Math.max(...[0, 1, 2].map((c) => Math.abs(x[c] - c0[c])))),
    );
    // the groups' own hues agree with each other as well
    let across = 0;
    for (const G of DIR_GROUPS) {
      const g = ix.filter((i) => grp[i] === G);
      if (g.length < 12) continue;
      const cg = [0, 1, 2].map((c) =>
        med(g.map((i) => chroma(clean[i])[c])),
      ) as V3;
      across = Math.max(
        across,
        ...[0, 1, 2].map((c) => Math.abs(cg[c] - c0[c])),
      );
    }
    if (spread <= hueTol && across <= hueTol * 1.5) {
      hue.push(c0);
      hueNote.push(`hue from the picture (spread ${spread.toFixed(2)})`);
    } else {
      hue.push(chroma(stated));
      hueNote.push(
        `hue kept (picture's spread ${spread.toFixed(2)}${across > hueTol * 1.5 ? `, groups ${across.toFixed(2)} apart` : ""}, over ${hueTol})`,
      );
    }
  }

  type Eval = {
    base: V3[];
    /** per material: group -> [picture value, our value, samples] */
    gv: Map<DirGroup, [number, number, number]>[];
    err: number;
    clipped: boolean[];
    /** Per material the largest linear channel its base needs (over 1: brighter than white). */
    peak: number[];
  };
  const pictureV = samples.map((s) => value8(s.p));
  const evalLight = (
    Lc: StudioLight,
    PP: Parts[],
  ): Eval & { beta: Map<DirGroup, number> } => {
    const base: V3[] = [];
    const gv: Eval["gv"] = [];
    const clipped: boolean[] = [];
    const peak: number[] = [];
    let se = 0,
      nse = 0;
    // per material and group the albedo our light needs (median); then log a = alpha_m + beta_G by
    // alternating medians: beta_G is how much brighter the picture's light is than ours in that
    // group, learnt from materials seen in several groups, its median over the groups 0 (one
    // exposure for the whole picture); alpha_m is the material's albedo at that exposure
    const la: Map<DirGroup, number>[] = [];
    for (let m = 0; m < ng; m++) {
      const per = new Map<DirGroup, number[]>();
      if (hue[m])
        for (const i of mine[m]) {
          const P = PP[i];
          const E = lumLin([0, 1, 2].map((ch) => lightOf(P, Lc, ch)));
          const a = (lumLin(clean[i]) - specOf(P, Lc)) / Math.max(1e-5, E);
          if (!per.has(grp[i])) per.set(grp[i], []);
          per.get(grp[i])!.push(a);
        }
      const out = new Map<DirGroup, number>();
      for (const [G, v] of per)
        if (v.length >= 5) out.set(G, Math.log(Math.max(1e-4, med(v))));
      if (!out.size && per.size)
        out.set(
          [...per.keys()][0],
          Math.log(Math.max(1e-4, med([...per.values()].flat()))),
        );
      la.push(out);
    }
    const beta = new Map<DirGroup, number>();
    const alpha = new Array<number>(ng).fill(0);
    for (let it = 0; it < 12; it++) {
      for (let m = 0; m < ng; m++)
        if (la[m].size)
          alpha[m] = med([...la[m]].map(([G, v]) => v - (beta.get(G) ?? 0)));
      for (const G of DIR_GROUPS) {
        const v: number[] = [];
        for (let m = 0; m < ng; m++)
          if (la[m].size >= 2 && la[m].has(G)) v.push(la[m].get(G)! - alpha[m]);
        if (v.length >= 2) beta.set(G, med(v));
      }
      const b0 = med([...beta.values()]);
      for (const [G, v] of beta) beta.set(G, v - b0);
    }
    for (let m = 0; m < ng; m++) {
      const ix = mine[m];
      const map = new Map<DirGroup, [number, number, number]>();
      if (!hue[m]) {
        base.push(groups[m].colour);
        gv.push(map);
        clipped.push(false);
        peak.push(0);
        continue;
      }
      const A = Math.exp(alpha[m]);
      let lin = hue[m]!.map((v) => v * A) as V3;
      const mx = Math.max(...lin);
      clipped.push(mx > 1);
      peak.push(mx);
      if (mx > 1) lin = lin.map((v) => v / mx) as V3;
      const b = lin.map(toSrgb) as V3;
      base.push(b);
      const vals = new Map<DirGroup, { p: number[]; o: number[] }>();
      for (const i of ix) {
        if (!vals.has(grp[i])) vals.set(grp[i], { p: [], o: [] });
        const e = vals.get(grp[i])!;
        e.p.push(pictureV[i]);
        e.o.push(value8(shade(PP[i], Lc, b, 0)));
      }
      for (const [G, e] of vals)
        if (e.p.length >= 5) map.set(G, [med(e.p), med(e.o), e.p.length]);
      gv.push(map);
      if (map.size >= 2) {
        const pm = med([...map.values()].map((x) => x[0]));
        const om = med([...map.values()].map((x) => x[1]));
        for (const [p, o] of map.values()) {
          se += (p - pm - (o - om)) ** 2;
          nse++;
        }
      }
    }
    return {
      base,
      gv,
      err: nse ? Math.sqrt(se / nse) : 0,
      clipped,
      peak,
      beta,
    };
  };
  const evalAt = (c: number) => evalLight(contrastLight(L, c), parts);
  const now = evalAt(1);
  let bestC = 1,
    best = now;
  // only contrasts the studio reaches at the same overall level (no light part over 3); beyond
  // that every base colour would rise to make up the light lost
  const level = (x: Partial<StudioLight>) =>
    0.5 * (x.key ?? 0) +
    0.5 * (x.top ?? 0) +
    (x.ambient ?? 0) +
    0.4 * (x.fill ?? 0) +
    0.2 * (x.rim ?? 0) +
    (x.environment ?? 0);
  let reach = 1;
  for (const c of CONTRASTS) {
    if (level(contrastLight(L, c)) < 0.98 * level(L)) continue;
    reach = c > 1 ? Math.max(reach, c) : reach;
    const e = evalAt(c);
    if (e.err < best.err - 1e-9) {
      best = e;
      bestC = c;
    }
  }
  const asked = I.opts.contrast;
  const cUse = asked === "fit" ? bestC : typeof asked === "number" ? asked : 1;
  if (typeof asked === "number" && !(asked > 0 && asked <= 16))
    throw new Error(
      `values: contrast ${asked} must be over 0 and at most 16 (1 keeps the stated light; "fit" takes the proposed one)`,
    );

  // ---- the hard key: key 3, almost no soft light, the key's direction searched round the stated
  // one, the soft share searched; the base colours solved under that light; the exposure keeps
  // every base colour under white
  const hk = I.opts.hard_key === false ? null : hardKeySearch();
  function hardKeySearch() {
    const share = HARD_KEY.environment / HARD_KEY.ambient;
    const u = L.up;
    const d0 = L.dir;
    let e1: V3 = [
      d0[0] - dot3(d0, u) * u[0],
      d0[1] - dot3(d0, u) * u[1],
      d0[2] - dot3(d0, u) * u[2],
    ];
    if (Math.hypot(...e1) < 1e-6)
      e1 = Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
    e1 = unit3(e1);
    const e2 = unit3(cross3(u, e1));
    const el0 = Math.asin(Math.max(-1, Math.min(1, dot3(d0, u))));
    const dirOf = (az: number, el: number): V3 =>
      unit3(
        [0, 1, 2].map(
          (k) =>
            Math.cos(el) * (Math.cos(az) * e1[k] + Math.sin(az) * e2[k]) +
            Math.sin(el) * u[k],
        ) as V3,
      );
    const partsDir = (d: V3): Parts[] =>
      samples.map((s, i) => ({
        ...parts[i],
        key: (s.vis * Math.max(0, dot3(s.n, d))) / Math.PI,
      }));
    const lightOfHk = (a: number, d: V3, E: number): StudioLight => ({
      ...L,
      key: 3,
      top: 0,
      fill: 0,
      rim: 0,
      ambient: a,
      environment: Math.min(3, a * share),
      dir: d,
      exposure: E,
    });
    const AS = [0.01, 0.02, 0.04, 0.07, 0.1, 0.15, 0.22, 0.33, 0.5, 0.75, 1.1];
    let az = 0,
      el = el0,
      P = partsDir(d0);
    let bestA = AS[0],
      bestE = evalLight(lightOfHk(AS[0], d0, 1), P);
    for (const a of AS) {
      const e = evalLight(lightOfHk(a, d0, 1), P);
      if (e.err < bestE.err) {
        bestE = e;
        bestA = a;
      }
    }
    // the direction, by pattern search within 35 degrees of the stated one
    const lim = (35 * Math.PI) / 180;
    for (const stepDeg of [12, 6, 3]) {
      const st = (stepDeg * Math.PI) / 180;
      let moved = true;
      while (moved) {
        moved = false;
        for (const [da, de] of [
          [st, 0],
          [-st, 0],
          [0, st],
          [0, -st],
        ]) {
          const a2 = az + da / Math.max(0.2, Math.cos(el)),
            // the key stays at least 8 degrees over the mat (a light below it casts no shadow there)
            e2v = Math.max(Math.min(el0, 0.14), Math.min(1.5, el + de));
          const d = dirOf(a2, e2v);
          if (dot3(d, d0) < Math.cos(lim)) continue;
          const P2 = partsDir(d);
          for (const a of [bestA / 1.5, bestA, bestA * 1.5]) {
            const e = evalLight(lightOfHk(a, d, 1), P2);
            if (e.err < bestE.err - 0.05) {
              bestE = e;
              bestA = a;
              az = a2;
              el = e2v;
              P = P2;
              moved = true;
            }
          }
        }
      }
    }
    const d = dirOf(az, el);
    // the exposure: the key-lit samples' light at the stated light's level (per direction group the
    // median ratio, then the median over groups), so base colours stay comparable with the stated
    // light's; raised if a base would pass white
    const L1 = lightOfHk(bestA, d, 1);
    const onW = (LL: StudioLight, PP: Parts[], i: number) =>
      lumLin([0, 1, 2].map((c) => lightOf(PP[i], LL, c)));
    const perG: number[] = [];
    for (const G of DIR_GROUPS) {
      const r: number[] = [];
      samples.forEach((s, i) => {
        if (s.w > 0 && grp[i] === G && P[i].key > 0.02)
          r.push(onW(L, parts, i) / Math.max(1e-6, onW(L1, P, i)));
      });
      if (r.length >= 20) perG.push(med(r));
    }
    const peak = Math.max(0, ...bestE.peak);
    let E = perG.length ? med(perG) : 1;
    E = Math.min(16, Math.max(0.05, E, peak / 0.95));
    const Lh = lightOfHk(bestA, d, E);
    const e = E === 1 ? bestE : evalLight(Lh, P);
    return {
      L: Lh,
      P,
      e,
      off: (Math.acos(Math.max(-1, Math.min(1, dot3(d, d0)))) * 180) / Math.PI,
    };
  }
  const useHk = !!hk && asked === "fit" && hk.e.err < best.err - 0.5;
  const used = useHk
    ? hk!.e
    : cUse === 1
      ? now
      : cUse === bestC
        ? best
        : evalAt(cUse);
  const Lc = useHk ? hk!.L : contrastLight(L, cUse);
  const usedParts = useHk ? hk!.P : parts;

  // ---- per material out, and what our render explains
  let sse = 0,
    sst = 0;
  const all = pictureV.filter((_, i) => samples[i].w > 0);
  const mAll = all.reduce((a, b) => a + b, 0) / Math.max(1, all.length);
  const kept: string[] = [];
  const materials: MaterialValues[] = groups.map((g, m) => {
    const ix = mine[m];
    if (!hue[m]) kept.push(`${g.name} (${ix.length} samples)`);
    const b = used.base[m];
    const faces = new Map<number, { p: number[]; o: number[] }>();
    for (const i of ix) {
      const o = value8(shade(usedParts[i], Lc, b, 0));
      sse += (pictureV[i] - o) ** 2;
      sst += (pictureV[i] - mAll) ** 2;
      const f = samples[i].face;
      if (!faces.has(f)) faces.set(f, { p: [], o: [] });
      faces.get(f)!.p.push(pictureV[i]);
      faces.get(f)!.o.push(o);
    }
    const off: [string, number, number][] = [];
    for (const [f, v] of faces) {
      if (v.p.length < 12) continue;
      const a = med(v.p),
        o = med(v.o);
      if (Math.abs(a - o) > I.step)
        off.push([I.faceNames[f], Math.round(a), Math.round(o)]);
    }
    off.sort((x, y) => Math.abs(y[1] - y[2]) - Math.abs(x[1] - x[2]));
    const groupsOut: GroupValue[] = DIR_GROUPS.filter((G) =>
      used.gv[m].has(G),
    ).map((G) => {
      const [p, o, n] = used.gv[m].get(G)!;
      const gi = ix.filter((i) => grp[i] === G);
      const col = [0, 1, 2].map((c) =>
        med(gi.map((i) => toSrgb(samples[i].p[c]))),
      );
      const ours = med(
        gi.map((i) => value8(shade(parts[i], L, g.colour, g.metallic))),
      );
      return {
        group: G,
        texels: n,
        picture: Math.round(p),
        pictureColour: hexOf(col),
        ours: Math.round(ours),
        fit: Math.round(o),
      };
    });
    const r = g.roughness;
    const cls: MaterialValues["class"] =
      r >= 0.7 ? "matte" : r >= 0.45 ? "satin" : "gloss";
    return {
      name: g.name,
      ids: g.ids,
      texels: ix.length,
      colour: hexOf(g.colour),
      roughness: g.roughness,
      metallic: g.metallic,
      base: hexOf(b),
      class: cls,
      roughnessNew: g.roughness,
      metallicNew: hue[m] ? 0 : g.metallic,
      groups: groupsOut,
      explained: 0,
      off,
      used: I.used[m],
      rejected: I.rejected[m],
    };
  });
  const explained = sst > 0 ? Math.max(0, 1 - sse / sst) : 1;

  // ---- reply lines
  const pct = (v: number) =>
    `${v >= 1 ? "+" : "-"}${Math.abs(Math.round((v - 1) * 100))} %`;
  const tintLine =
    tints.length > 1
      ? tints
          .map((t) => {
            const big = Math.max(...t.factor.map((v) => Math.abs(v - 1)));
            if (!t.materials) return `${t.group} the reference`;
            return big < 0.03
              ? `${t.group} none (under 3 %)`
              : `${t.group} R ${pct(t.factor[0])}, G ${pct(t.factor[1])}, B ${pct(t.factor[2])}`;
          })
          .join("; ")
      : "not measured (fewer than 2 materials with 20 samples in two groups)";
  lines.push(
    `tint common to all materials (a coloured backdrop's bounce), measured per direction group against the same materials' faces in the reference group and divided out: ${tintLine}`,
  );
  lines.push(
    "material | base colour now -> set | hue | per group: picture / ours now / ours after (0..255), picture colour | step picture / ours",
  );
  materials.forEach((mv, m) => {
    const gs = mv.groups
      .map(
        (x) =>
          `${x.group} ${x.picture} / ${x.ours} / ${x.fit} ${x.pictureColour}`,
      )
      .join("; ");
    const gp = mv.groups.map((x) => x.picture);
    const go = mv.groups.map((x) => x.fit);
    const st =
      mv.groups.length >= 2
        ? `${Math.max(...gp) - Math.min(...gp)} / ${Math.max(...go) - Math.min(...go)}`
        : "one group";
    lines.push(
      `${mv.name} | ${mv.colour} -> ${hue[m] ? mv.base : `${mv.colour} KEPT`} | ${hueNote[m]}${used.clipped[m] ? ", brighter than white: scaled to fit" : ""} | ${gs || "no group with 5 samples"} | ${st} | ${mv.texels} samples (${mv.used} used, ${mv.rejected} left out)`,
    );
  });
  const lc = contrastLight(L, bestC);
  if (used.beta.size)
    lines.push(
      `the picture's light against ours per direction group (learnt from materials seen in several groups; their median is the picture's exposure): ${DIR_GROUPS.filter(
        (G) => used.beta.has(G),
      )
        .map((G) => `${G} x${Math.exp(used.beta.get(G)!).toFixed(2)}`)
        .join(", ")}`,
    );
  lines.push(
    `value steps between direction groups: ours off the picture's by ${now.err.toFixed(0)} levels rms at the stated light; contrast ${bestC.toFixed(2)} (key ${lc.key}, from above ${lc.top}, ambient ${lc.ambient}, fill ${lc.fill}, rim ${lc.rim}, environment ${lc.environment}) brings it to ${best.err.toFixed(0)} (the studio reaches contrast ${reach.toFixed(2)} at the same overall level; past that every light part would be over 3)${useHk ? "" : cUse === 1 ? `; pass contrast: ${bestC.toFixed(2)} (or "fit") to use it` : `; used contrast ${cUse.toFixed(2)}: ${used.err.toFixed(0)} levels rms`}`,
  );
  const r3 = (v: number) => +v.toFixed(3);
  const hkLook = hk
    ? {
        preset: "hard_key" as const,
        dir: hk.L.dir.map(r3) as V3,
        key: r3(hk.L.key),
        top: 0,
        ambient: r3(hk.L.ambient),
        fill: 0,
        rim: 0,
        environment: r3(hk.L.environment),
        exposure: r3(hk.L.exposure ?? 1),
        up: L.up.map(r3) as V3,
        underside: hexOf(L.underside.map(toSrgb)),
      }
    : undefined;
  if (hk && hkLook)
    lines.push(
      `hard key look ("hard_key": one key, almost no soft light, hard shadows): key ${hkLook.key} toward [${hkLook.dir.join(", ")}] (${hk.off.toFixed(0)} degrees from the stated key), ambient ${hkLook.ambient}, environment ${hkLook.environment}, no light from above, fill or rim, exposure ${hkLook.exposure} (the light on the samples at the stated light's level, every base colour under white): steps ${hk.e.err.toFixed(1)} levels rms off the picture's (stated light ${now.err.toFixed(1)}, best contrast ${best.err.toFixed(1)})${useHk ? "; USED: the base colours above are solved under it and surface.look takes it" : asked === "fit" ? "; not used (no nearer than the contrast)" : '; pass contrast: "fit" to use it'}`,
    );
  // values per material and group, picture against ours, before (stated colours and light) and after
  {
    let b2 = 0,
      a2 = 0,
      n2 = 0;
    for (const mv of materials)
      for (const g of mv.groups) {
        b2 += (g.picture - g.ours) ** 2;
        a2 += (g.picture - g.fit) ** 2;
        n2++;
      }
    if (n2)
      lines.push(
        `values per material and direction group, picture against ours: ${Math.sqrt(b2 / n2).toFixed(1)} levels rms before, ${Math.sqrt(a2 / n2).toFixed(1)} after (${n2} rows of the table above: picture / ours now / ours after)`,
      );
  }
  if (kept.length)
    lines.push(
      `kept (under ${minN} samples, colour as stated): ${kept.join(", ")}`,
    );
  const look: ColoursResult["look"] =
    useHk && hkLook
      ? hkLook
      : {
          dir: L.dir.map(r3) as V3,
          key: r3(Lc.key),
          top: r3(Lc.top),
          ambient: r3(Lc.ambient),
          fill: r3(Lc.fill),
          rim: r3(Lc.rim),
          environment: r3(Lc.environment),
          up: L.up.map(r3) as V3,
          underside: hexOf(L.underside.map(toSrgb)),
        };
  return {
    materials,
    look,
    contrast: +cUse.toFixed(3),
    proposed: +bestC.toFixed(3),
    stepError: {
      now: +now.err.toFixed(1),
      used: +used.err.toFixed(1),
      proposed: +best.err.toFixed(1),
      ...(hk ? { hardKey: +hk.e.err.toFixed(1) } : {}),
    },
    hardKey: hkLook
      ? { look: hkLook, used: useHk, offDeg: +hk!.off.toFixed(1) }
      : undefined,
    tints,
    kept,
    explained,
    refused,
    lines,
  };
}

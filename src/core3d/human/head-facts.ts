// Head facet measures (P7.10): what the head's flat-shaded facets do, zone by zone. The turn
// between neighbouring facets is what reads as smooth or jagged under light; concave edges on the
// cranium read as dents; ears are measured for folds and thickness.
import type { FixedMesh } from "../soft/fixed/mesh.ts";

export const HEAD_ZONES = [
  "scalp",
  "forehead",
  "brow",
  "eye",
  "nose",
  "lips",
  "cheek",
  "chin",
  "jaw",
  "ear",
] as const;

export interface ZoneFacts {
  triangles: number;
  areaCm2: number;
  /** Edge length mm: p10, median, p90, max; spread = p90 / p10. */
  edge: [number, number, number, number];
  spread: number;
  /** Smallest triangle angle, degrees: p5 and min. */
  angle: [number, number];
  /** Turn between neighbouring facets, degrees: median, p90, max. */
  turn: [number, number, number];
  /** Concave edges turning more than 2 degrees, and the largest such turn. */
  concave: number;
  concaveMax: number;
  /** Largest ratio of the areas of two neighbouring facets. */
  areaRatio: number;
}

export interface HeadFacts {
  triangles: number;
  zones: Record<string, ZoneFacts>;
  /** Share of head triangles whose smallest angle is at least 30 degrees, and the smallest angle. */
  angle30: number;
  smallestAngle: number;
  /** Head vertex valence: share 5 to 7, min, max. */
  valence: { share57: number; min: number; max: number };
  /** Cranium (scalp, forehead) concave edges over 2 degrees above the brow line (y over eye + 25 mm). */
  craniumDents: number;
  /** Where they are: edge midpoint (m) and turn (degrees). */
  dentsAt: [number, number, number, number][];
  /** Profile outline on the midline from the brow over the crown to the nape. */
  profile: { segments: number; worstCorner: number };
  /** Per ear (left): triangles, folds over 100 degrees, thickness p10 mm. */
  ear: { triangles: number; folds: number; thickness: number; height: number };
  /** Cranium facet centres to a reference surface (when given), mm: p90 and max. */
  craniumToSurface?: [number, number];
  lines: string[];
}

const zoneOf = (l: string) =>
  l.replace(/^(left|right)_/, "").replace(/_\d$/, "");

export function headFacts(
  f: FixedMesh,
  P: ArrayLike<number> = f.positions,
  surface?: (p: [number, number, number]) => number,
): HeadFacts {
  const T = f.triangles;
  const nv = P.length / 3,
    nt = T.length / 3;
  const leaf = new Array<string>(nv).fill("?");
  for (const r of f.regions) {
    const how = r.how as { leaf?: boolean } | undefined;
    if (how?.leaf) for (const v of r.vertices) leaf[v] = r.name;
  }
  const HEAD = new Set<string>(HEAD_ZONES);
  const pr = [
    "ear",
    "eye",
    "lips",
    "nose",
    "brow",
    "chin",
    "cheek",
    "jaw",
    "forehead",
    "scalp",
  ];
  const at = (i: number): [number, number, number] => [
    P[3 * i],
    P[3 * i + 1],
    P[3 * i + 2],
  ];
  const sub = (a: number[], b: number[]) => [
    a[0] - b[0],
    a[1] - b[1],
    a[2] - b[2],
  ];
  const dot = (a: number[], b: number[]) =>
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a: number[], b: number[]) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const len = (a: number[]) => Math.hypot(a[0], a[1], a[2]);
  const ang = (o: number[], p: number[], q: number[]) => {
    const u = sub(p, o),
      v = sub(q, o);
    return (
      (Math.acos(
        Math.max(-1, Math.min(1, dot(u, v) / (len(u) * len(v) || 1))),
      ) *
        180) /
      Math.PI
    );
  };
  const tz: string[] = [],
    tn: number[][] = [],
    ta: number[] = [],
    tmin: number[] = [];
  for (let t = 0; t < nt; t++) {
    const vs = [T[3 * t], T[3 * t + 1], T[3 * t + 2]];
    const z = vs.map((v) => zoneOf(leaf[v]));
    const cnt: Record<string, number> = {};
    for (const x of z) cnt[x] = (cnt[x] ?? 0) + 1;
    let best = z[0];
    for (const x of Object.keys(cnt))
      if (
        cnt[x] > cnt[best] ||
        (cnt[x] === cnt[best] &&
          pr.indexOf(x) >= 0 &&
          (pr.indexOf(best) < 0 || pr.indexOf(x) < pr.indexOf(best)))
      )
        best = x;
    tz.push(best);
    const [A, B, C] = vs.map(at);
    const n = cross(sub(B, A), sub(C, A));
    const l = len(n) || 1;
    ta.push(l / 2);
    tn.push(n.map((x) => x / l));
    tmin.push(Math.min(ang(A, B, C), ang(B, C, A), ang(C, A, B)));
  }
  const em = new Map<number, [number, number][]>();
  for (let t = 0; t < nt; t++)
    for (let k = 0; k < 3; k++) {
      const a = T[3 * t + k],
        b = T[3 * t + ((k + 1) % 3)];
      const key = a < b ? a * nv + b : b * nv + a;
      (em.get(key) ?? em.set(key, []).get(key)!).push([
        t,
        T[3 * t + ((k + 2) % 3)],
      ]);
    }
  const q = (arr: number[], p: number) => {
    if (!arr.length) return NaN;
    const s = [...arr].sort((x, y) => x - y);
    return s[Math.min(s.length - 1, Math.floor(p * s.length))];
  };
  type Acc = {
    tris: number;
    area: number;
    edges: number[];
    turn: number[];
    conc: number[];
    mins: number[];
    ratio: number;
  };
  const Z: Record<string, Acc> = {};
  const zget = (z: string) =>
    (Z[z] ??= {
      tris: 0,
      area: 0,
      edges: [],
      turn: [],
      conc: [],
      mins: [],
      ratio: 1,
    });
  for (let t = 0; t < nt; t++) {
    if (!HEAD.has(tz[t])) continue;
    const z = zget(tz[t]);
    z.tris++;
    z.area += ta[t];
    z.mins.push(tmin[t]);
  }
  // eye line for the cranium's lower bound
  let eyeY = -Infinity;
  for (const lm of f.landmarks)
    if (lm.name === "left_eye") {
      eyeY = 0;
      for (let j = 0; j < 3; j++)
        eyeY += lm.bary[j] * P[T[lm.face * 3 + j] * 3 + 1];
    }
  let craniumDents = 0;
  const dentsAt: [number, number, number, number][] = [];
  for (const [key, fs2] of em) {
    if (fs2.length !== 2) continue;
    const [t1, o1] = fs2[0],
      [t2, o2] = fs2[1];
    void o1;
    const zs = [tz[t1], tz[t2]].filter((z) => HEAD.has(z));
    if (!zs.length) continue;
    const a = Math.floor(key / nv),
      b = key % nv;
    const d =
      (Math.acos(Math.max(-1, Math.min(1, dot(tn[t1], tn[t2])))) * 180) /
      Math.PI;
    const concave = dot(tn[t1], sub(at(o2), at(a))) > 1e-9;
    const L = len(sub(at(a), at(b))) * 1000;
    const ratio =
      Math.max(ta[t1], ta[t2]) / (Math.min(ta[t1], ta[t2]) || 1e-12);
    for (const z of new Set(zs)) {
      const zz = zget(z);
      zz.edges.push(L);
      zz.turn.push(d);
      if (concave && d > 2) zz.conc.push(d);
      if (tz[t1] === tz[t2]) zz.ratio = Math.max(zz.ratio, ratio);
    }
    if (
      concave &&
      d > 2 &&
      zs.every((z) => z === "scalp" || z === "forehead") &&
      zs.length === 2 &&
      (P[a * 3 + 1] + P[b * 3 + 1]) / 2 > eyeY + 0.025
    ) {
      craniumDents++;
      dentsAt.push([
        ...([0, 1, 2].map(
          (k) => +((P[a * 3 + k] + P[b * 3 + k]) / 2).toFixed(3),
        ) as [number, number, number]),
        +d.toFixed(1),
      ]);
    }
  }
  const zones: Record<string, ZoneFacts> = {};
  let headTris = 0;
  const allMins: number[] = [];
  for (const z of HEAD_ZONES) {
    const s = Z[z];
    if (!s) continue;
    headTris += s.tris;
    allMins.push(...s.mins);
    zones[z] = {
      triangles: s.tris,
      areaCm2: +(s.area * 1e4).toFixed(1),
      edge: [
        q(s.edges, 0.1),
        q(s.edges, 0.5),
        q(s.edges, 0.9),
        Math.max(...s.edges),
      ].map((x) => +x.toFixed(1)) as [number, number, number, number],
      spread: +(q(s.edges, 0.9) / q(s.edges, 0.1)).toFixed(2),
      angle: [+q(s.mins, 0.05).toFixed(1), +Math.min(...s.mins).toFixed(1)],
      turn: [q(s.turn, 0.5), q(s.turn, 0.9), Math.max(...s.turn)].map(
        (x) => +x.toFixed(1),
      ) as [number, number, number],
      concave: s.conc.length,
      concaveMax: +(s.conc.length ? Math.max(...s.conc) : 0).toFixed(1),
      areaRatio: +s.ratio.toFixed(2),
    };
  }
  // valence on head vertices
  const nb = Array.from({ length: nv }, () => new Set<number>());
  for (let t = 0; t < nt; t++)
    for (let k = 0; k < 3; k++) {
      nb[T[3 * t + k]].add(T[3 * t + ((k + 1) % 3)]);
      nb[T[3 * t + k]].add(T[3 * t + ((k + 2) % 3)]);
    }
  const hv: number[] = [];
  for (let v = 0; v < nv; v++)
    if (HEAD.has(zoneOf(leaf[v])) && zoneOf(leaf[v]) !== "ear")
      hv.push(nb[v].size);
  // profile: midline vertices of brow, forehead, scalp and neck behind, ordered round the head
  const mid: number[] = [];
  for (let v = 0; v < nv; v++)
    if (
      Math.abs(P[v * 3]) < 1e-5 &&
      /^(forehead|scalp|brow|neck)$/.test(zoneOf(leaf[v]))
    )
      mid.push(v);
  let profile = { segments: 0, worstCorner: 0 };
  if (mid.length > 2) {
    const cy = mid.reduce((s, v) => s + P[v * 3 + 1], 0) / mid.length;
    const cz = mid.reduce((s, v) => s + P[v * 3 + 2], 0) / mid.length;
    const top = mid.filter((v) => P[v * 3 + 1] > eyeY);
    const th = (v: number) => Math.atan2(P[v * 3 + 2] - cz, P[v * 3 + 1] - cy);
    // from the front (brow) over the top to the back down to the eye line's height
    const ord = top.sort((a, b) => th(b) - th(a));
    let worst = 0;
    for (let i = 1; i + 1 < ord.length; i++) {
      const u = sub(at(ord[i]), at(ord[i - 1])),
        w = sub(at(ord[i + 1]), at(ord[i]));
      worst = Math.max(
        worst,
        (Math.acos(
          Math.max(-1, Math.min(1, dot(u, w) / (len(u) * len(w) || 1))),
        ) *
          180) /
          Math.PI,
      );
    }
    profile = { segments: ord.length - 1, worstCorner: +worst.toFixed(1) };
  }
  // ear (left)
  const earF: number[] = [];
  for (let t = 0; t < nt; t++)
    if (tz[t] === "ear" && P[T[t * 3] * 3] > 0) earF.push(t);
  let folds = 0;
  for (const [, fs2] of em) {
    if (fs2.length !== 2) continue;
    const [t1] = fs2[0],
      [t2] = fs2[1];
    if (!(earF.includes(t1) || earF.includes(t2))) continue;
    const d =
      (Math.acos(Math.max(-1, Math.min(1, dot(tn[t1], tn[t2])))) * 180) /
      Math.PI;
    if (d > 100) folds++;
  }
  // thickness: from each left-ear facet centre inward along its normal to the next surface
  const thick: number[] = [];
  let ylo = Infinity,
    yhi = -Infinity;
  for (const t of earF) {
    const c = [0, 1, 2].map(
      (k) =>
        (P[T[t * 3] * 3 + k] +
          P[T[t * 3 + 1] * 3 + k] +
          P[T[t * 3 + 2] * 3 + k]) /
        3,
    );
    ylo = Math.min(ylo, c[1]);
    yhi = Math.max(yhi, c[1]);
    const d = tn[t].map((x) => -x);
    let best = Infinity;
    for (let u = 0; u < nt; u++) {
      if (u === t || !HEAD.has(tz[u])) continue;
      const A = at(T[u * 3]),
        e1 = sub(at(T[u * 3 + 1]), A),
        e2 = sub(at(T[u * 3 + 2]), A);
      const p = cross(d, e2);
      const det = dot(e1, p);
      if (Math.abs(det) < 1e-14) continue;
      const s = sub(c, A);
      const uu = dot(s, p) / det;
      if (uu < 0 || uu > 1) continue;
      const qq = cross(s, e1);
      const vv = dot(d, qq) / det;
      if (vv < 0 || uu + vv > 1) continue;
      const tt = dot(e2, qq) / det;
      if (tt > 1e-6 && tt < best) best = tt;
    }
    thick.push(best * 1000);
  }
  let craniumToSurface: [number, number] | undefined;
  if (surface) {
    const ds: number[] = [];
    for (let t = 0; t < nt; t++) {
      if (tz[t] !== "scalp" && tz[t] !== "forehead") continue;
      const c = [0, 1, 2].map(
        (k) =>
          (P[T[t * 3] * 3 + k] +
            P[T[t * 3 + 1] * 3 + k] +
            P[T[t * 3 + 2] * 3 + k]) /
          3,
      ) as [number, number, number];
      ds.push(surface(c) * 1000);
    }
    craniumToSurface = [+q(ds, 0.9).toFixed(2), +Math.max(...ds).toFixed(2)];
  }
  const facts: HeadFacts = {
    triangles: headTris,
    zones,
    angle30: +(
      allMins.filter((x) => x >= 30).length / (allMins.length || 1)
    ).toFixed(3),
    smallestAngle: +Math.min(...allMins).toFixed(1),
    valence: {
      share57: +(
        hv.filter((x) => x >= 5 && x <= 7).length / (hv.length || 1)
      ).toFixed(3),
      min: Math.min(...hv),
      max: Math.max(...hv),
    },
    craniumDents,
    dentsAt,
    profile,
    ear: {
      triangles: earF.length,
      folds,
      thickness: +q(thick, 0.1).toFixed(1),
      height: +((yhi - ylo) * 1000).toFixed(1),
    },
    craniumToSurface,
    lines: [],
  };
  facts.lines.push(
    `head: ${headTris} triangles; smallest angle ${facts.smallestAngle} deg, ${(facts.angle30 * 100).toFixed(0)} % at 30 or more; valence 5 to 7 on ${(facts.valence.share57 * 100).toFixed(0)} % (${facts.valence.min} to ${facts.valence.max}); cranium dents ${craniumDents}; profile ${profile.segments} segments, worst corner ${profile.worstCorner} deg; ear ${facts.ear.triangles} triangles, ${folds} folds over 100 deg, thickness p10 ${facts.ear.thickness} mm${craniumToSurface ? `; cranium to S p90 ${craniumToSurface[0]} max ${craniumToSurface[1]} mm` : ""}`,
    ...Object.entries(zones).map(
      ([z, s]) =>
        `  ${z}: ${s.triangles} tris, ${s.areaCm2} cm2, edge ${s.edge.join("/")} mm (spread ${s.spread}), angle p5 ${s.angle[0]} min ${s.angle[1]}, turn ${s.turn.join("/")} deg, concave ${s.concave} (max ${s.concaveMax}), area ratio ${s.areaRatio}`,
    ),
  );
  return facts;
}

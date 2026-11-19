// What a head covering needs from the hair (wearables, human/wear/): the hair's outer shell and
// the scalp it covers, and the hair trimmed or pressed down under a covering. The covering is
// given as its own closed solid (a helmet, hood or cap shell) or as a cut plane.
import type { FixedMesh } from "../../soft/fixed/mesh.ts";
import { loadMesh, type MeshLib, type SolidRef } from "../../backends/mesh.ts";
import { crossings } from "../../rig/measure.ts";
import type { Hair } from "./build.ts";
import { paintFacets } from "./build.ts";
import {
  type V3,
  sub,
  add,
  scl,
  len,
  norm,
  rayTri,
  pt,
  dist,
  cross,
  dot,
} from "./vec.ts";

export interface HairShell {
  /** The hair's surface (closed), metres. */
  positions: Float64Array;
  triangles: Uint32Array;
  /** Triangles that face out (not the side fitted to the scalp). */
  outer: Uint32Array;
  /** Body vertex ids the hair covers (a ray from the head centre through them meets the hair). */
  covers: Uint32Array;
  /** The hairline loop (48 scalp points). */
  hairline: V3[];
  /** Box of the hair, metres: min, max. */
  box: [V3, V3];
  /** Largest distance of the hair's outside from the head centre, metres. */
  reach: number;
}

const tri = (
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  t: number,
): [V3, V3, V3] => [
  [P[T[t * 3] * 3], P[T[t * 3] * 3 + 1], P[T[t * 3] * 3 + 2]],
  [P[T[t * 3 + 1] * 3], P[T[t * 3 + 1] * 3 + 1], P[T[t * 3 + 1] * 3 + 2]],
  [P[T[t * 3 + 2] * 3], P[T[t * 3 + 2] * 3 + 1], P[T[t * 3 + 2] * 3 + 2]],
];

/** First hit of a ray among triangles (distance or Infinity). */
function cast(
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  o: V3,
  d: V3,
): number {
  let best = Infinity;
  for (let t = 0; t < T.length / 3; t++) {
    const [a, b, c] = tri(P, T, t);
    const s = rayTri(o, d, a, b, c);
    if (s > 0 && s < best) best = s;
  }
  return best;
}

/** First hit of a ray on a face turned along it (dot of the face normal and the ray at least `min`). */
function castFacing(
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  o: V3,
  d: V3,
  min: number,
): number {
  let best = Infinity;
  for (let t = 0; t < T.length / 3; t++) {
    const [a, b, c] = tri(P, T, t);
    const s = rayTri(o, d, a, b, c);
    if (!(s > 0 && s < best)) continue;
    const n = norm(cross(sub(b, a), sub(c, a)));
    if (dot(n, d) >= min) best = s;
  }
  return best;
}

/** Distance to the last hit of a ray among triangles (0 when none). */
function castFar(
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  o: V3,
  d: V3,
): number {
  let far = 0;
  for (let t = 0; t < T.length / 3; t++) {
    const [a, b, c] = tri(P, T, t);
    const s = rayTri(o, d, a, b, c);
    if (s > far) far = s;
  }
  return far;
}

/**
 * The hair's outer shell and the scalp region it covers, for a covering's clearance and its
 * hide mask. `f` is the body the hair was built on (positions from the hair's frame).
 */
export function hairShell(hair: Hair, f: FixedMesh): HairShell {
  const fr = hair.frame;
  const P = hair.positions,
    T = hair.triangles;
  const outer: number[] = [];
  hair.record.forEach((r, t) => {
    if (hair.records[r].kind !== "root") outer.push(t);
  });
  const B = fr.positions;
  const covers: number[] = [];
  for (let v = 0; v < B.length / 3; v++) {
    const p: V3 = [B[v * 3], B[v * 3 + 1], B[v * 3 + 2]];
    if (p[1] < fr.marks.chin[1] - 0.02) continue;
    const d = sub(p, fr.centre);
    if (len(d) > 0.2) continue;
    if (cast(P, T, add(p, scl(norm(d), -0.002)), norm(d)) < 0.25)
      covers.push(v);
  }
  const lo: V3 = [Infinity, Infinity, Infinity],
    hi: V3 = [-Infinity, -Infinity, -Infinity];
  let reach = 0;
  for (let i = 0; i < P.length / 3; i++) {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], P[i * 3 + k]);
      hi[k] = Math.max(hi[k], P[i * 3 + k]);
    }
    reach = Math.max(
      reach,
      len(sub([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], fr.centre)),
    );
  }
  void f;
  return {
    positions: P,
    triangles: T,
    outer: Uint32Array.from(outer),
    covers: Uint32Array.from(covers),
    hairline: fr.curve(48),
    box: [lo, hi],
    reach,
  };
}

/**
 * A stand-in head covering for checks and proofs: a faceted dome over the head, `over` metres off
 * the scalp along each ray from the head centre, cut flat at `brim` metres above the eyes.
 */
export function standInCap(
  hair: Hair,
  lib: MeshLib,
  opts: { over?: number; brim?: number; segments?: number } = {},
): { positions: Float64Array; triangles: Uint32Array } {
  // the solids made here are freed on return (the result is plain data)
  using _scope = lib.scope();
  const fr = hair.frame;
  const c = fr.centre;
  const over = opts.over ?? 0.008;
  const R = fr.point(0, 0).r + over;
  const N = opts.segments ?? 16;
  const P: number[] = [c[0], c[1] + R, c[2], c[0], c[1] - R, c[2]];
  const T: number[] = [];
  const ring = (i: number, j: number) => 2 + (i - 1) * N + (j % N);
  for (let i = 1; i < N; i++)
    for (let j = 0; j < N; j++) {
      const th = (Math.PI * i) / N,
        ph = (2 * Math.PI * j) / N;
      const dir: V3 = [
        Math.sin(th) * Math.sin(ph),
        Math.cos(th),
        Math.sin(th) * Math.cos(ph),
      ];
      // follows the head: the scalp along the ray (or a sphere where the ray misses the head)
      let r = R;
      try {
        const hit = fr.ray(dir);
        if (dir[1] > -0.2) r = hit.r + over;
      } catch {
        /* keep the sphere */
      }
      P.push(c[0] + r * dir[0], c[1] + r * dir[1], c[2] + r * dir[2]);
    }
  for (let j = 0; j < N; j++) {
    T.push(0, ring(1, j), ring(1, j + 1));
    T.push(1, ring(N - 1, j + 1), ring(N - 1, j));
    for (let i = 1; i < N - 1; i++)
      T.push(
        ring(i, j),
        ring(i + 1, j),
        ring(i + 1, j + 1),
        ring(i, j),
        ring(i + 1, j + 1),
        ring(i, j + 1),
      );
  }
  const s = lib.solid(
    Float64Array.from(P),
    Uint32Array.from(T),
    new Uint32Array(T.length / 3),
  );
  const brimY = fr.marks.eye[1] + (opts.brim ?? 0.03);
  const kept = lib.splitByPlane(s, [0, 1, 0], brimY)[0];
  const d = lib.data(kept);
  return { positions: d.positions, triangles: d.triangles };
}

export type Covering =
  | { solid: { positions: ArrayLike<number>; triangles: ArrayLike<number> } }
  | { plane: { at: V3; normal: V3 } };

export interface CoverOptions {
  /** "trim" cuts the hair at the covering; "compress" first presses the hair under it toward the scalp, then trims (default "compress"). */
  mode?: "trim" | "compress";
  /** Clearance kept under the covering, metres (default 0.003). */
  clearance?: number;
  /** The covering's wall, metres (default 0.004): its inside is this far within its outside. */
  thickness?: number;
  lib?: MeshLib;
}

/**
 * The hair under a head covering. With a solid (the covering's own volume), every hair point whose
 * ray from the head centre meets the covering before it is pressed down to the covering's inside
 * less the clearance (never under the scalp; "compress"), and what is left inside the covering is
 * cut away. With a plane, the hair on the normal's side is cut away (a hat line). The result is
 * closed; the reply says how much moved and how much was cut.
 */
export async function coverHair(
  hair: Hair,
  cover: Covering,
  opts: CoverOptions = {},
): Promise<Hair> {
  const t0 = performance.now();
  const lib = opts.lib ?? (await loadMesh());
  // every solid made below is freed when this call returns
  using _scope = lib.scope();
  const fr = hair.frame;
  const clear = opts.clearance ?? 0.003;
  const shell = opts.thickness ?? 0.004;
  const mode = opts.mode ?? "compress";
  const P = Float64Array.from(hair.positions);
  const T = hair.triangles;
  let moved = 0;
  let deepest = 0;
  let folded = 0;
  let pressed = 0;
  if ("solid" in cover && mode === "compress") {
    const C = cover.solid;
    // vertices on the scalp side stay
    const fixed = new Uint8Array(P.length / 3);
    hair.record.forEach((r, t) => {
      if (hair.records[r].kind === "root")
        for (let k = 0; k < 3; k++) fixed[T[t * 3 + k]] = 1;
    });
    // along each ray the hair between the scalp and its outside is scaled into the room under
    // the covering, so layers keep their order (a lock stays over the cap under it)
    // the scale is the smallest one met within SPREAD of a vertex, so neighbours (a lock and the
    // cap 1.5 mm under it) scale alike and no face folds through another
    const H = hair.positions;
    const nv = P.length / 3;
    const k = new Float64Array(nv).fill(1);
    const scalpR = new Float64Array(nv);
    for (let v = 0; v < nv; v++) {
      const p = pt(H, v);
      const d = sub(p, fr.centre);
      const r = len(d);
      const dir = norm(d);
      scalpR[v] = fr.ray(dir).r;
      if (fixed[v] || r <= scalpR[v]) continue;
      // the covering's outside along the ray; a face met edge-on or from below (a brim, the open
      // bottom) leaves the ray open
      const hc = castFacing(C.positions, C.triangles, fr.centre, dir, 0.5);
      if (!Number.isFinite(hc)) continue;
      const outR = r + castFar(H, T, p, dir);
      const room = Math.max(hc - shell - clear, scalpR[v] + 0.002);
      if (outR <= room) continue;
      k[v] = (room - scalpR[v]) / (outR - scalpR[v]);
    }
    const SPREAD = 0.02;
    const ks = new Float64Array(nv).fill(1);
    for (let v = 0; v < nv; v++) {
      if (fixed[v]) continue;
      const p = pt(H, v);
      let kv = k[v];
      for (let u = 0; u < nv; u++)
        if (k[u] < kv && dist(p, pt(H, u)) < SPREAD) kv = k[u];
      ks[v] = kv;
    }
    // full press first; where a face would fold through another, a gentler one
    for (const strength of [1, 0.7, 0.45, 0.25]) {
      P.set(H);
      moved = 0;
      deepest = 0;
      for (let v = 0; v < nv; v++) {
        const kv = 1 - (1 - ks[v]) * strength;
        const p = pt(H, v);
        const d = sub(p, fr.centre);
        const r = len(d);
        if (kv >= 1 || r <= scalpR[v]) continue;
        const to = scalpR[v] + (r - scalpR[v]) * kv;
        deepest = Math.max(deepest, r - to);
        P.set(add(fr.centre, scl(norm(d), to)), v * 3);
        moved++;
      }
      if (crossings(P, T).count === 0) {
        pressed = strength;
        break;
      }
    }
    if (!pressed) {
      folded = moved;
      moved = 0;
      deepest = 0;
      P.set(H);
    }
  }
  const ids = hair.record;
  const solid: SolidRef = lib.solid(P, T, ids);
  const before = lib.volume(solid);
  let out: SolidRef;
  const CUT = 0xfffff1;
  if ("solid" in cover) {
    const c = lib.solid(
      cover.solid.positions,
      cover.solid.triangles,
      new Uint32Array(cover.solid.triangles.length / 3).fill(CUT),
    );
    if (mode === "trim") out = lib.boolean(solid, c, "difference");
    else {
      // compress: the hair stays under the covering; only what still reaches into its wall
      // (the covering less its inside, the outside drawn in by the wall's thickness toward the
      // head centre) is cut, and pieces left outside are dropped
      const S = cover.solid.positions;
      const inner = Float64Array.from(S);
      const ctr = fr.centre;
      for (let v = 0; v < S.length / 3; v++) {
        const q: V3 = [S[v * 3], S[v * 3 + 1], S[v * 3 + 2]];
        const d = sub(q, ctr);
        const l = len(d);
        const f2 = Math.max(0.1, (l - shell) / l);
        inner.set(add(ctr, scl(d, f2)), v * 3);
      }
      const wall = lib.boolean(
        c,
        lib.solid(
          inner,
          cover.solid.triangles,
          new Uint32Array(cover.solid.triangles.length / 3).fill(CUT),
        ),
        "difference",
      );
      const cutHair = lib.boolean(solid, wall, "difference");
      const comps = lib.decompose(cutHair);
      const big = comps.filter((x) => lib.volume(x) > 5e-7);
      out = big.length > 1 ? lib.batch("union", big) : (big[0] ?? cutHair);
    }
  } else {
    const n = norm(cover.plane.normal);
    const off =
      n[0] * cover.plane.at[0] +
      n[1] * cover.plane.at[1] +
      n[2] * cover.plane.at[2];
    out = lib.splitByPlane(solid, n, off)[1];
  }
  const after = lib.volume(out);
  const d = lib.data(out);
  const rootRec = hair.records.findIndex((r) => r.kind === "root");
  const record = Uint32Array.from(d.faceID, (id) =>
    id < hair.records.length ? id : rootRec,
  );
  const colour = paintFacets(hair.statement.colour ?? {}, hair.records, record);
  const ms = Math.round(performance.now() - t0);
  const nt = d.triangles.length / 3;
  const reply = `${hair.name} under the covering: ${moved} vertices pressed down (deepest ${(deepest * 1000).toFixed(1)} mm, clearance ${(clear * 1000).toFixed(1)} mm), ${((before - after) * 1e6).toFixed(1)} cm3 cut away${folded ? ` (pressing ${folded} vertices folded the hair at every strength, so it was cut only)` : ""}${pressed && pressed < 1 ? ` (pressed at ${Math.round(pressed * 100)}% of the room: a full press folded a face)` : ""}; ${nt} triangles, ${lib.status(out) === "NoError" ? "closed" : "NOT closed"}; ${ms} ms.`;
  return {
    ...hair,
    name: `${hair.name}_covered`,
    positions: d.positions,
    triangles: d.triangles,
    record,
    colour,
    facts: {
      ...hair.facts,
      triangles: nt,
      vertices: d.positions.length / 3,
      closed: lib.status(out) === "NoError",
      volume_cm3: Math.round(after * 1e7) / 10,
    },
    reply,
    ms,
  };
}

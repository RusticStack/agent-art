// Seeded faceting, part 5: an input that intersects itself where a hole was closed by a fan
// (one corner joined to every corner of the hole's loop). Faceting such an input cannot give a
// valid result, so it is refused with the triangles named; `repair: "caps"` rebuilds each fan
// that takes part in a crossing, flat (one polygon in the loop's plane) or domed (a smaller
// ring and a centre corner raised from the loop's plane), whichever comes out clean first.

import type { RegionMesh, Vec3 } from "./types.ts";
import { checkMesh, weldMap } from "./validity.ts";
import type { ValidityReport } from "./validity.ts";
import {
  add,
  cross,
  dist,
  dot,
  norm,
  pt,
  scale,
  sub,
  triN,
} from "./seeded-util.ts";
import { earClip } from "./seeded-zones.ts";

export interface CapNote {
  /** Vertex at the centre of the fan (input numbering). */
  vertex: number;
  at: Vec3;
  corners: number;
  /** The fan's triangles (input numbering). */
  triangles: number[];
  /** How it was rebuilt: "flat", "domed out 0.3 r", ...; unset when only found. */
  rebuilt?: string;
}

interface Fan {
  apex: number;
  loop: number[];
  tris: number[];
}

/** Fans in the mesh: a corner whose triangles close round it, with many more neighbours than usual. */
function findFans(m: RegionMesh, weld: Uint32Array): Fan[] {
  const T = m.triangles;
  const nT = T.length / 3;
  const vt = new Map<number, number[]>();
  for (let t = 0; t < nT; t++)
    for (let k = 0; k < 3; k++) {
      const v = weld[T[t * 3 + k]];
      const l = vt.get(v);
      if (l) l.push(t);
      else vt.set(v, [t]);
    }
  const valence = [...vt.values()].map((l) => l.length).sort((a, b) => a - b);
  const median = valence[Math.floor(valence.length / 2)] ?? 6;
  const fans: Fan[] = [];
  for (const [v, ts] of vt) {
    if (ts.length < 8 || ts.length < 2.5 * median) continue;
    // the loop: edges a -> b of triangles (v, a, b) in their winding
    const next = new Map<number, number>();
    for (const t of ts) {
      const w = [0, 1, 2].map((k) => weld[T[t * 3 + k]]);
      const i = w.indexOf(v);
      next.set(w[(i + 1) % 3], w[(i + 2) % 3]);
    }
    const start = next.keys().next().value as number;
    const loop: number[] = [];
    let x = start;
    while (loop.length <= ts.length) {
      loop.push(x);
      const y = next.get(x);
      if (y === undefined) break;
      x = y;
      if (x === start) break;
    }
    if (x !== start || loop.length !== ts.length) continue;
    fans.push({ apex: v, loop, tris: ts });
  }
  return fans;
}

function selfFaultTris(c: ValidityReport): Set<number> {
  const s = new Set<number>();
  for (const f of c.faults)
    if (f.kind === "self-intersection") for (const t of f.triangles) s.add(t);
  return s;
}

/** Fans that take part in a crossing of the input. */
export function faultyCaps(m: RegionMesh, check: ValidityReport): CapNote[] {
  const weld = weldMap(m);
  const bad = selfFaultTris(check);
  return findFans(m, weld)
    .filter((f) => f.tris.some((t) => bad.has(t)))
    .map((f) => ({
      vertex: f.apex,
      at: pt(m.positions, f.apex).map((x) => +x.toFixed(3)) as Vec3,
      corners: f.loop.length,
      triangles: f.tris.slice().sort((a, b) => a - b),
    }));
}

/** Rebuilds every fan that takes part in a crossing; returns the new mesh and what was done. */
export function repairCaps(
  m: RegionMesh,
  check: ValidityReport,
): { mesh: RegionMesh; caps: CapNote[] } {
  const weld = weldMap(m);
  const bad = selfFaultTris(check);
  const fans = findFans(m, weld).filter((f) => f.tris.some((t) => bad.has(t)));
  let P = Array.from(m.positions);
  let T = Array.from(m.triangles);
  let R = Array.from(m.region);
  const notes: CapNote[] = [];
  for (const fan of fans) {
    const note: CapNote = {
      vertex: fan.apex,
      at: pt(m.positions, fan.apex).map((x) => +x.toFixed(3)) as Vec3,
      corners: fan.loop.length,
      triangles: fan.tris.slice().sort((a, b) => a - b),
    };
    notes.push(note);
    const Q = fan.loop.map((v) => pt(P, v));
    let c: Vec3 = [0, 0, 0];
    for (const q of Q) c = add(c, scale(q, 1 / Q.length));
    let r = 0;
    for (const q of Q) r += dist(q, c) / Q.length;
    let n: Vec3 = [0, 0, 0];
    for (const t of fan.tris)
      n = add(n, triN(P, T[t * 3], T[t * 3 + 1], T[t * 3 + 2]));
    n = norm(n);
    const region = R[fan.tris[0]];
    // the rest of the mesh without this fan (fan triangles are dropped by their current index)
    const drop = new Set(fan.tris);
    const baseT: number[] = [];
    const baseR: number[] = [];
    for (let t = 0; t < T.length / 3; t++)
      if (!drop.has(t)) {
        baseT.push(T[t * 3], T[t * 3 + 1], T[t * 3 + 2]);
        baseR.push(R[t]);
      }
    const tries: { how: string; build: (P2: number[]) => number[] }[] = [
      {
        how: "flat",
        build: (P2) => {
          let ids = fan.loop.slice();
          let pn: Vec3 = [0, 0, 0];
          for (let i = 0; i < ids.length; i++)
            pn = add(
              pn,
              cross(pt(P2, ids[i]), pt(P2, ids[(i + 1) % ids.length])),
            );
          if (dot(pn, n) < 0) ids = ids.reverse();
          return earClip({ P: P2, T: [], R: [] }, ids, n);
        },
      },
    ];
    for (const hf of [0.15, 0.3, 0.5, -0.15, -0.3])
      tries.push({
        how: `domed ${hf > 0 ? "out" : "in"} ${Math.abs(hf)} of the hole's radius`,
        build: (P2) => {
          const ring = fan.loop.map((v) => {
            const q = add(
              add(c, scale(sub(pt(P2, v), c), 0.55)),
              scale(n, 0.8 * hf * r),
            );
            P2.push(q[0], q[1], q[2]);
            return P2.length / 3 - 1;
          });
          const top = add(c, scale(n, hf * r));
          P2.push(top[0], top[1], top[2]);
          const apex = P2.length / 3 - 1;
          const out: number[] = [];
          const L = fan.loop.length;
          for (let i = 0; i < L; i++) {
            const a = fan.loop[i];
            const b = fan.loop[(i + 1) % L];
            out.push(a, b, ring[(i + 1) % L], a, ring[(i + 1) % L], ring[i]);
            out.push(ring[i], ring[(i + 1) % L], apex);
          }
          return out;
        },
      });
    let done = false;
    for (const tr of tries) {
      const P2 = P.slice();
      const capT = tr.build(P2);
      const T2 = [...baseT, ...capT];
      const R2 = [
        ...baseR,
        ...capT.filter((_, i) => i % 3 === 0).map(() => region),
      ];
      const trial: RegionMesh = {
        positions: Float64Array.from(P2),
        triangles: Uint32Array.from(T2),
        region: Uint32Array.from(R2),
        regions: m.regions,
        hardEdges: m.hardEdges,
      };
      const c2 = checkMesh(trial, { listLimit: 1e6 });
      const first = baseT.length / 3;
      const crossing = [...selfFaultTris(c2)].some((t) => t >= first);
      if (
        c2.counts.open ||
        c2.counts.winding ||
        c2.counts["zero-area"] ||
        crossing
      )
        continue;
      P = P2;
      T = T2;
      R = R2;
      note.rebuilt = tr.how;
      done = true;
      break;
    }
    if (!done) note.rebuilt = undefined;
    // later fans: their triangle numbers moved; find them again by their centre vertex
    for (const f of fans) {
      if (f === fan) continue;
      const tris: number[] = [];
      for (let t = 0; t < T.length / 3; t++)
        for (let k = 0; k < 3; k++)
          if (weld[T[t * 3 + k]] === f.apex || T[t * 3 + k] === f.apex) {
            tris.push(t);
            break;
          }
      f.tris = tris;
    }
  }
  const mesh: RegionMesh = {
    positions: Float64Array.from(P),
    triangles: Uint32Array.from(T),
    region: Uint32Array.from(R),
    regions: m.regions.map((x) => ({ ...x })),
    hardEdges: m.hardEdges,
  };
  return { mesh, caps: notes };
}

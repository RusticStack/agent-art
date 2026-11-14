// Finish strips between bodies: a finish step on a joined model (a union of many bodies) makes
// strips and corner patches whose own name gives no body, so they fall to the joined body, which
// is the whole model. Each such region is given to a neighbour body instead.
//
// Rule: the neighbour body it shares the longest edge with (the face it continues); a tie goes to
// the body with the larger area. A strip that touches only other such strips takes the body of
// the one it shares most with, round after round. A region that touches no body keeps its own, and
// so does a region named by the joining operation itself (its own surface, e.g. a cable's skin).

import type { RegionMesh } from "../kernel/mesh/types.ts";
import { bodyOf, bodyOwners, JOINED_MARK } from "./select.ts";
import { topology } from "./topology.ts";
import type { Topology } from "./topology.ts";

export interface StripOwners {
  /** Body owners per operation id, plus the given regions by name (pass to bodyOf and the selectors). */
  owners: Map<string, string>;
  /** Bodies made by joining two or more bodies (the whole model). */
  joined: string[];
  /** Regions given, per body they went to. */
  given: Map<string, number>;
  /** Regions given in all. */
  total: number;
  /** Regions of a joined body that touch no other body (left on it). */
  left: number;
}

/** Owners with every finish strip between bodies given to a neighbour body. */
export function stripOwners(
  mesh: RegionMesh,
  ops: { id: string; stage?: string; inputs: string[] }[],
  topo?: Topology,
): StripOwners {
  const base = bodyOwners(ops);
  const opOf = (r: string) => {
    const i = r.indexOf(":");
    return i < 0 ? r : r.slice(0, i);
  };
  const joined = ops
    .filter(
      (o) =>
        o.stage !== "form" &&
        new Set(o.inputs.map(opOf)).size >= 2 &&
        base.get(o.id) === o.id,
    )
    .map((o) => o.id);
  const out: StripOwners = {
    owners: base,
    joined,
    given: new Map(),
    total: 0,
    left: 0,
  };
  if (!joined.length) return out;
  const isJoined = new Set(joined);
  const R = mesh.regions.length;
  const body: string[] = mesh.regions.map((g) => bodyOf(g.name, base));
  const open = new Uint8Array(R);
  let any = false;
  // a region named by the joining operation itself (a cable between two parts, its own skin) is
  // that operation's own surface, not a strip: it stays
  for (let r = 0; r < R; r++)
    if (isJoined.has(body[r]) && opOf(mesh.regions[r].name) !== body[r]) {
      open[r] = 1;
      any = true;
    }
  if (!any) return out;
  const t = topo ?? topology(mesh);
  const P = mesh.positions,
    tr = mesh.triangles;
  const T = tr.length / 3;
  const area = new Map<string, number>();
  for (let k = 0; k < T; k++) {
    const b = body[mesh.region[k]];
    area.set(b, (area.get(b) ?? 0) + t.area[k]);
  }
  // shared edge length per open region and neighbour region
  const contact: Map<number, number>[] = [];
  for (let k = 0; k < T; k++) {
    const r = mesh.region[k];
    if (!open[r]) continue;
    for (let e = 0; e < 3; e++) {
      const q = t.nb[k * 3 + e];
      if (q < 0) continue;
      const s = mesh.region[q];
      if (s === r) continue;
      const a = tr[k * 3 + e] * 3,
        c = tr[k * 3 + ((e + 1) % 3)] * 3;
      const len = Math.hypot(
        P[a] - P[c],
        P[a + 1] - P[c + 1],
        P[a + 2] - P[c + 2],
      );
      const m = (contact[r] ??= new Map());
      m.set(s, (m.get(s) ?? 0) + len);
    }
  }
  const owners = new Map(base);
  for (let round = 0; round < 64; round++) {
    const decided: [number, string][] = [];
    for (let r = 0; r < R; r++) {
      if (!open[r] || !contact[r]) continue;
      const by = new Map<string, number>();
      for (const [s, len] of contact[r]) {
        if (open[s]) continue;
        by.set(body[s], (by.get(body[s]) ?? 0) + len);
      }
      if (!by.size) continue;
      const best = [...by].sort(
        (x, y) =>
          y[1] - x[1] ||
          (area.get(y[0]) ?? 0) - (area.get(x[0]) ?? 0) ||
          (x[0] < y[0] ? -1 : 1),
      )[0][0];
      decided.push([r, best]);
    }
    if (!decided.length) break;
    for (const [r, b] of decided) {
      open[r] = 0;
      body[r] = b;
      owners.set(mesh.regions[r].name, b);
      out.given.set(b, (out.given.get(b) ?? 0) + 1);
      out.total++;
    }
  }
  for (let r = 0; r < R; r++) if (open[r]) out.left++;
  // a joined body all of whose strips went to neighbours is still a known body: a statement that
  // names it covers nothing there instead of being lost (see JOINED_MARK in select.ts)
  for (const j of joined) if (!body.includes(j)) owners.set(JOINED_MARK + j, j);
  out.owners = owners;
  return out;
}

/** The reply line: how many strips went to each body (largest first, at most `n` named). */
export function stripLine(s: StripOwners, n = 6): string {
  if (!s.total)
    return s.left
      ? `strips: ${s.left} regions of the joined body ${s.joined.join(", ")} touch no other body and stay on it`
      : "";
  const list = [...s.given].sort(
    (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1),
  );
  const named = list
    .slice(0, n)
    .map(([b, k]) => `${b} ${k}`)
    .join(", ");
  const rest = list.length > n ? ` and ${list.length - n} more bodies` : "";
  return `strips: ${s.total} finish strips between bodies given to a neighbour body (the longest shared edge): ${named}${rest}${s.left ? `; ${s.left} touch no body and stay on ${s.joined.join(", ")}` : ""}`;
}

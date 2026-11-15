// Three faults found by P3.2af on its generated craft (a wing and a pod sharing its edge, a lip on
// the share, two lobes on the pod's rear, a raked front with a mouth and a flush rim):
// (a) the mouth inset 0.05 m (and 0.06, 0.07) built a mesh the test called not valid: a false
//     crossing where the lip's rails run in one line beside the mouth; now valid, the reply says so;
// (b) the lobed rear's side walls showed long thin spikes (one 0.4 m row bent onto the lobes); now
//     the blend has rows about 0.6 of the lobe's radius long, "lobe_rows": 1 keeps the old rows;
// (c) the lip's start on the host was a fan of thin facets over one 0.5 m row; "host_station":
//     true confines it to a 0.04 m row.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRailsGroup } from "../../../src/core3d/soft/rails.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { MODEL, pod, wing, type Nums } from "./lipcraft.ts";

const build = (n: Nums, edit: (s: Record<string, any>) => void = () => {}) => {
  const p = pod(n) as unknown as Record<string, any>;
  edit(p);
  return buildRailsGroup([
    { op: "hull", spec: wing },
    { op: "pod", spec: p as never },
  ]);
};
const podReply = (g: ReturnType<typeof build>) =>
  [...g.words, ...g.bodies.flatMap((b) => b.report)].join("\n");

test("(a) the mouth inset beside the lip's rails builds valid at 0.05, 0.06 and 0.07 m", () => {
  for (const inset of [0.05, 0.06, 0.07]) {
    const g = build({ ...MODEL, inset });
    assert.ok(g.mesh.check?.ok, `inset ${inset}: ${g.mesh.check?.message}`);
  }
  const g = build({ ...MODEL, inset: 0.05 });
  assert.match(
    podReply(g),
    /mouth rings moved 1 micrometre: the mesh as built was found not valid \(self-intersection in region "pod:front\.lip_inner_5-lip_inner_4~red".*now valid/,
  );
  // a mouth that builds valid as it is is not moved
  assert.doesNotMatch(
    podReply(build({ ...MODEL, inset: 0.065 })),
    /mouth rings moved/,
  );
});

/** The longest edge of a triangle on the pod's outer side walls in the lobe blend (z under -1.6). */
const longestBlendEdge = (m: RegionMesh) => {
  let most = 0;
  for (let t = 0; t < m.region.length; t++) {
    const name = m.regions[m.region[t]].name;
    if (!/^pod:(out_top|out_side)/.test(name)) continue;
    const P = [0, 1, 2].map((k) => {
      const v = m.triangles[t * 3 + k];
      return [
        m.positions[v * 3],
        m.positions[v * 3 + 1],
        m.positions[v * 3 + 2],
      ];
    });
    if (P.some((p) => p[2] > -1.6 + 1e-9)) continue;
    for (let k = 0; k < 3; k++) {
      const a = P[k];
      const b = P[(k + 1) % 3];
      most = Math.max(most, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
    }
  }
  return most;
};

test("(b) the lobed rear's blend in short rows: no long spikes on the side walls", () => {
  const g = build(MODEL);
  assert.ok(g.mesh.check?.ok, g.mesh.check?.message ?? "");
  const old = build(MODEL, (p) => (p.ends.rear.lobe_rows = 1));
  assert.ok(old.mesh.check?.ok);
  const now = longestBlendEdge(g.mesh);
  const before = longestBlendEdge(old.mesh);
  // one row of 0.4 m before; rows of about 0.1 m now (0.6 of the lobes' 0.16 m radius)
  assert.ok(before > 0.4, `before ${before}`);
  assert.ok(now < 0.2, `now ${now}`);
  assert.match(
    podReply(g),
    /rear lobe blend in 9 rows: stations added at z -2\.311, -2\.222, -2\.133, -2\.044, -1\.956, -1\.867, -1\.778, -1\.689/,
  );
  assert.doesNotMatch(podReply(old), /lobe blend in/);
});

test("(c) a host station past the lip's end: the lip's start on the host in one short row", () => {
  const fan = (m: RegionMesh) => {
    // the host's triangles between its lip rails that reach from the lip's end (z 1) far back
    let most = 0;
    for (let t = 0; t < m.region.length; t++) {
      const name = m.regions[m.region[t]].name;
      if (!/^hull:(wing_top|lip_wing_top)/.test(name)) continue;
      const zs = [0, 1, 2].map(
        (k) => m.positions[m.triangles[t * 3 + k] * 3 + 2],
      );
      if (Math.min(...zs) < 1 - 1e-9 || Math.min(...zs) > 1 + 1e-9) continue;
      most = Math.max(most, Math.max(...zs) - 1);
    }
    return most;
  };
  const off = build(MODEL);
  const on = build(MODEL, (p) => (p.shares.lip.host_station = true));
  assert.ok(on.mesh.check?.ok, on.mesh.check?.message ?? "");
  assert.ok(Math.abs(fan(off.mesh) - 0.5) < 1e-9, `${fan(off.mesh)}`);
  assert.ok(Math.abs(fan(on.mesh) - 0.04) < 1e-9, `${fan(on.mesh)}`);
});

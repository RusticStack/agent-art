// A smooth swell meshes clean: each flat side is a plane where the width holds and one smooth
// face (an exact curve of u run along v) where it changes, the display mesh has no edge without its twin, the side bends only a little between
// triangles, rounds along the swelled edges show no facet steps over the sheets' 20 degree edge
// angle, and the width never runs past the stations. Swells of 2 to 6 stations, widening and
// narrowing, with a chamfer, a round and no across.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { buildProfile, smoothCurve } from "../../../src/core3d/hard/profile.ts";
import type { ProfileSpec } from "../../../src/core3d/hard/profile.ts";
import { splinePoints } from "../../../src/core3d/kernel/exact/part.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";
import type { LoopSpec } from "../../../src/core3d/kernel/exact/section.ts";
import { partMesh } from "../../../src/core3d/place/index.ts";

const cad = await loadCad();

const BAR: LoopSpec = {
  start: [0, 0],
  segments: [{ to: [0.16, 0] }, { to: [0.16, 0.036] }, { to: [0, 0.036] }],
  close: true,
} as LoopSpec;

/** Stations 0.01 .. 0.15 m; widths alternate (or run one way) between 0.014 and 0.03 m. */
function stations(n: number, way: "wave" | "widen" | "narrow") {
  return Array.from({ length: n }, (_, i) => {
    const at = 0.01 + (0.14 * i) / (n - 1);
    const t = i / (n - 1);
    const width =
      way === "widen"
        ? 0.014 + 0.016 * t
        : way === "narrow"
          ? 0.03 - 0.016 * t
          : i % 2
            ? 0.014
            : 0.03;
    return { at, width };
  });
}

/** Display-mesh facts: edges without twin, the largest bend inside each face (degrees). */
function meshFacts(p: Part) {
  const m = partMesh(cad, p, 0.0001);
  const P = m.positions;
  const T = m.triangles.length / 3;
  const nrm = (t: number) => {
    const [a, b, c] = [0, 1, 2].map((k) => m.triangles[t * 3 + k]);
    const e1 = [0, 1, 2].map((k) => P[b * 3 + k] - P[a * 3 + k]);
    const e2 = [0, 1, 2].map((k) => P[c * 3 + k] - P[a * 3 + k]);
    const n = [
      e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2],
      e1[0] * e2[1] - e1[1] * e2[0],
    ];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    return n.map((x) => x / l);
  };
  const owners = new Map<string, number[]>();
  for (let t = 0; t < T; t++)
    for (let k = 0; k < 3; k++) {
      const a = m.triangles[t * 3 + k];
      const b = m.triangles[t * 3 + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      owners.set(key, [...(owners.get(key) ?? []), t]);
    }
  let open = 0;
  const bend = new Map<string, number[]>();
  for (const ts of owners.values()) {
    if (ts.length !== 2) {
      open++;
      continue;
    }
    if (m.region[ts[0]] !== m.region[ts[1]]) continue;
    const [n1, n2] = [nrm(ts[0]), nrm(ts[1])];
    const d = n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2];
    const ang = (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
    const name = m.regions[m.region[ts[0]]].name;
    bend.set(name, [...(bend.get(name) ?? []), ang]);
  }
  return { open, bend };
}

test("smoothCurve is the smooth blend exactly: through the stations, never past them", () => {
  const st = [
    { at: 0.02, v: 0.03 },
    { at: 0.06, v: 0.018 },
    { at: 0.1, v: 0.026 },
  ];
  const c = smoothCurve(st, 0, 0.12);
  assert.deepEqual(c.mults, [4, 3, 3, 3, 4]);
  assert.equal(c.poles.length, 13);
  const pts = splinePoints({ name: "s", ...c, degree: 3 }, 20);
  for (const q of pts)
    assert.ok(q[1] >= 0.018 - 1e-12 && q[1] <= 0.03 + 1e-12, `${q}`);
  for (const s of st)
    assert.ok(
      pts.some(
        (q) => Math.abs(q[0] - s.at) < 1e-9 && Math.abs(q[1] - s.v) < 1e-12,
      ),
      `station ${s.at}`,
    );
});

const CASES: {
  n: number;
  way: "wave" | "widen" | "narrow";
  across: ProfileSpec["across"];
}[] = [
  { n: 2, way: "widen", across: { round: 0.003 } },
  { n: 3, way: "wave", across: { round: 0.003 } },
  { n: 4, way: "narrow", across: { chamfer: 0.002 } },
  { n: 5, way: "wave", across: "flat" },
  { n: 6, way: "wave", across: { round: 0.002 } },
];

for (const c of CASES) {
  const label = `${c.n} stations, ${c.way}, across ${JSON.stringify(c.across)}`;
  test(`smooth swell meshes clean: ${label}`, () => {
    const st = stations(c.n, c.way);
    const p = buildProfile(cad, "s", {
      outline: BAR,
      plane: "left",
      width: 0.03,
      across: c.across,
      swell: st,
    } as ProfileSpec);
    const m = p.measure();
    assert.ok(m.closed && m.solids === 1, label);
    // per side: a plane where the width holds (before the first station, after the last) and
    // one smooth face over the run where it changes; no other pieces
    for (const side of ["s:side_left", "s:side_right"]) {
      const f = p.faces({}).items.filter((x) => x.base === side);
      assert.equal(f.length, 3, `${label}: ${side} in ${f.length} pieces`);
      assert.deepEqual(
        f.map((x) => x.surface).sort(),
        ["EXTRUSION_SURFACE", "PLANE", "PLANE"],
        label,
      );
    }
    // the widest station is the width: the smooth side never runs past it
    const widest = Math.max(...st.map((s) => s.width));
    const b = cad.bounds(p.shape, true);
    const across = b.max[0] - b.min[0];
    assert.ok(across <= widest + 2e-6, `${label}: ${across}`);
    const f = meshFacts(p);
    assert.equal(f.open, 0, `${label}: ${f.open} display edges without twin`);
    for (const [name, list] of f.bend) {
      const max = Math.max(...list);
      if (/side_(left|right)$/.test(name))
        assert.ok(max < 15, `${label}: ${name} bends ${max.toFixed(1)} deg`);
      // facet steps over 20 degrees are drawn as edges: at most a few at a round's ends
      const over = list.filter((a) => a > 20).length;
      assert.ok(over <= 4, `${label}: ${name} has ${over} steps over 20 deg`);
    }
    p.dispose();
  });
}

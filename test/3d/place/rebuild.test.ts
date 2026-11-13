// Stored, not baked: placements are recipe steps whose relations resolve again on rebuild. The
// parent is patched (longer, wider, the slanted face tilted) and every relation still holds,
// measured; rows keep their count, or their spacing when asked; random patches with explicit
// seeds never break a relation by more than 1 micrometre.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { patchOps } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/types.ts";
import type {
  Geometry,
  Placed,
  PlacedValue,
} from "../../../src/core3d/place/index.ts";
import { toPlacement } from "../../../src/core3d/place/index.ts";
import type { BodySize } from "./body.ts";
import { BASE, bodyDoc, build, PLACES, profile } from "./body.ts";
import {
  above,
  alongEdge,
  base,
  half,
  inFace,
  insetFrom,
  top,
} from "./measure.ts";
import { rng } from "../kernel/cases.ts";

const cad = await loadCad();
const TOP = "body:side.3";
const SLANT = "body:side.2";
const RAIL = "body:cap.end|body:side.3";
const TOL = 1e-6;

/** Every relation of PLACES measured on the geometry; returns the largest miss in metres. */
function misses(
  geo: Geometry,
  parts: Map<string, Placed>,
): Record<string, number> {
  const out: Record<string, number> = {};
  const note = (k: string, v: number) => {
    out[k] = Math.max(out[k] ?? 0, Math.abs(v));
  };
  const top3 = geo.face(TOP, "t");
  const slant = geo.face(SLANT, "t");
  const floor = geo.face("pocket:floor", "t");
  const rail = geo.edge(RAIL, "t");
  // pad: base on the floor, centred in the opening (walls' extent)
  const pad = parts.get("pad")!;
  note("seated_in depth", above(floor, base(pad)));
  const walls = geo.facesStarting("pocket:wall");
  const wp = geo.facePoints(walls, "t");
  const xs = wp.map((p) => p[0]);
  const zs = wp.map((p) => p[2]);
  note(
    "seated_in centre x",
    pad.centre[0] - (Math.min(...xs) + Math.max(...xs)) / 2,
  );
  note(
    "seated_in centre z",
    pad.centre[2] - (Math.min(...zs) + Math.max(...zs)) / 2,
  );
  // lug pair
  for (const n of ["lug.left", "lug.right"]) {
    const l = parts.get(n)!;
    note("proud_of rests", above(top3, base(l)));
    if (n === "lug.left") {
      note("centred_on edge", alongEdge(geo, RAIL, l.centre) - rail.length / 2);
      note("inset_from", insetFrom(geo, top3, RAIL, l) - 0.002);
    }
  }
  note(
    "mirror",
    parts.get("lug.left")!.centre[0] + parts.get("lug.right")!.centre[0],
  );
  // teeth: count 5, evenly spread
  for (let i = 0; i < 5; i++) {
    const p = parts.get(`tooth.${i + 1}.left`)!;
    note(
      "along count",
      alongEdge(geo, RAIL, p.centre) - (rail.length * (i + 0.5)) / 5,
    );
    note("inset 0", insetFrom(geo, top3, RAIL, p));
    note("proud by", above(top3, top(p)) - 0.001);
  }
  // plate on the slant
  const pl = parts.get("plate")!;
  note("slant proud", above(slant, top(pl)) - 0.001);
  const c = inFace(slant, pl.centre);
  note("slant centre across", c[0]);
  note("slant centre up", c[1]);
  for (let k = 0; k < 3; k++)
    note("slant facing", pl.axes[2][k]! - slant.normal[k]!);
  note("aligned up (width has no X)", pl.axes[0][0]);
  // bar
  const bar = parts.get("bar")!;
  note("between", bar.centre[0]);
  note("along distance", alongEdge(geo, RAIL, bar.centre) - 0.05);
  note("bar proud", above(top3, top(bar)) - 0.004);
  // stud
  const st = parts.get("stud")!;
  note("same_size_as", st.size[0] - floor.width);
  note("gap_to", st.centre[2] - half(st, [0, 0, 1]) - Math.max(...zs) - 0.01);
  return out;
}

const worst = (m: Record<string, number>) =>
  Object.entries(m).sort((a, b) => b[1] - a[1])[0]!;

test("a part placed by relation stays placed when the parent is patched longer, wider and its face tilted", async (t) => {
  const first = await build(cad, BASE, PLACES);
  const w0 = worst(misses(first.geo, first.parts));
  assert.ok(w0[1] < TOL, `before: ${w0[0]} off by ${w0[1]}`);
  assert.equal(first.parts.size, 2 + 1 + 10 + 1 + 1 + 1);
  // teeth 3 mm deep standing 1 mm proud sink 2 mm into the top
  assert.match(
    first.texts[2]!,
    /tooth\.1\.left: .*sinks 0\.002 m into body:side\.3/,
  );
  assert.doesNotMatch(first.texts[0]!, /sinks/);

  // the patch goes through the document, as an agent's edit would
  const patched: BodySize = {
    ...BASE,
    length: 0.42,
    width: 0.09,
    slantLow: 0.012,
    slantBack: 0.1,
  };
  const doc = patchOps(bodyDoc(BASE, PLACES), [
    {
      id: "body",
      params: {
        section: profile(patched),
        distance: [patched.width / 2, patched.width / 2],
      },
    },
  ]).doc;
  const report = await first.rb.rebuild(doc);
  assert.ok(report.ok, report.error?.message ?? "");
  assert.ok(
    report.ran.includes("p0") && report.ran.includes("p5"),
    "place steps ran again",
  );
  const after = await build(cad, patched, PLACES);
  for (let i = 0; i < PLACES.length; i++)
    assert.equal(
      (report.results.get(`p${i}`) as PlacedValue).result.text,
      after.texts[i],
      "the patched recipe resolves as a fresh build of the patched body",
    );
  const w1 = worst(misses(after.geo, after.parts));
  assert.ok(w1[1] < TOL, `after: ${w1[0]} off by ${w1[1]}`);
  // the parts moved with the parent
  const lug0 = first.parts.get("lug.left")!.centre;
  const lug1 = after.parts.get("lug.left")!.centre;
  assert.ok(
    Math.abs(lug1[0] - lug0[0] - 0.015) < TOL,
    "lug follows the wider side",
  );
  assert.ok(
    Math.abs(
      after.parts.get("plate")!.axes[2][2] -
        first.parts.get("plate")!.axes[2][2],
    ) > 0.05,
    "plate turned with the slant",
  );
  // the stored placement keeps relations, not only coordinates
  const pl = toPlacement(after.parts.get("lug.right")!, PLACES[1] as never);
  assert.deepEqual((pl.relation as { mirrorOf: string }).mirrorOf, "lug.left");
  assert.equal((pl.relation as { relations: unknown[] }).relations.length, 3);
  t.diagnostic(`before ${first.texts[1]!.split("\n")[1]}`);
  t.diagnostic(`after  ${after.texts[1]!.split("\n")[1]}`);
});

test("rows: a count stays when the edge grows; a spacing stays and the count follows", async () => {
  const rowSpec = (extra: object): JsonObject[] => [
    {
      name: "tooth",
      size: [0.004, 0.006, 0.003],
      relations: [
        { rel: "proud_of", face: TOP },
        { rel: "inset_from", edge: RAIL, by: 0 },
        { rel: "along", edge: RAIL, ...extra },
      ],
      one_side: true,
    },
  ];
  for (const length of [0.3, 0.4]) {
    const s = { ...BASE, length };
    const a = await build(cad, s, rowSpec({ count: 7 }));
    assert.equal(a.parts.size, 7);
    const b = await build(cad, s, rowSpec({ spacing: 0.025 }));
    const L = b.geo.edge(RAIL, "t").length;
    assert.equal(b.parts.size, Math.floor(L / 0.025));
    const z = [...b.parts.values()]
      .map((p) => alongEdge(b.geo, RAIL, p.centre))
      .sort((x, y) => x - y);
    for (let i = 1; i < z.length; i++)
      assert.ok(Math.abs(z[i]! - z[i - 1]! - 0.025) < TOL);
  }
});

test("property: random parent patches (seeds 3, 17, 29, 101, 977) keep every relation within 1 micrometre", async (t) => {
  for (const seed of [3, 17, 29, 101, 977]) {
    const r = rng(seed);
    const between = (a: number, b: number) => a + (b - a) * r();
    const height = between(0.04, 0.07);
    const s: BodySize = {
      ...BASE,
      length: between(0.26, 0.45),
      width: between(0.04, 0.1),
      height,
      slantLow: between(0.01, height - 0.01),
      slantBack: between(0.04, 0.1),
    };
    const { geo, parts } = await build(cad, s, PLACES);
    const w = worst(misses(geo, parts));
    t.diagnostic(`seed ${seed}: worst ${w[0]} ${w[1].toExponential(2)} m`);
    assert.ok(w[1] < TOL, `seed ${seed}: ${w[0]} off by ${w[1]}`);
  }
});

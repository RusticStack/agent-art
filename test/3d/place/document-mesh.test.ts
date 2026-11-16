// A document's mesh with rules per body: statements carry mesh rules for their own bodies or by
// name and pattern, the builder builds and caches the same with or without them, the reply lists
// triangles per body and the rules that match nothing, and the detailed and plain builds mesh a
// body without detail alike.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { AssetDoc, JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder } from "../../../src/core3d/hard/build.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";
import {
  meshDocument,
  meshRulesOf,
  partMesh,
} from "../../../src/core3d/place/index.ts";
import { plainDoc } from "../../../src/core3d/surface/detail-doc.ts";

const cad = await loadCad();

type S = {
  id: string;
  kind: string;
  stage: string;
  inputs: string[];
  params: unknown;
};

/** A gear (a rod with teeth), a plate and a cushion (a pillowed profile), joined. */
function steps(mesh: Record<string, unknown> = {}): S[] {
  const m = (id: string) => (mesh[id] !== undefined ? { mesh: mesh[id] } : {});
  return [
    {
      id: "plate",
      kind: "profile",
      stage: "form",
      inputs: [],
      params: {
        plane: "left",
        outline: {
          start: [0, 0],
          segments: [{ to: [0.1, 0] }, { to: [0.1, 0.04] }, { to: [0, 0.04] }],
          close: true,
        },
        width: 0.01,
        across: { round: 0.003 },
        ...m("plate"),
      },
    },
    {
      id: "gear",
      kind: "body",
      stage: "form",
      inputs: [],
      params: {
        along: "z",
        stations: [
          {
            at: -0.01,
            name: "a",
            section: { circle: { center: [0, 0.02], radius: 0.012 } },
          },
          {
            at: 0.02,
            name: "b",
            section: { circle: { center: [0, 0.02], radius: 0.012 } },
          },
        ],
        ...m("gear"),
      },
    },
    {
      id: "gear_teeth",
      kind: "teeth",
      stage: "features",
      inputs: ["gear"],
      params: {
        on: "gear:round",
        count: 16,
        depth: 0.001,
        length: 0.01,
        at: 0.015,
        ...m("gear_teeth"),
      },
    },
    {
      id: "cushion",
      kind: "profile",
      stage: "form",
      inputs: [],
      params: {
        plane: "left",
        outline: {
          start: [0.03, 0.035],
          segments: [
            { to: [0.09, 0.035], name: "low" },
            { to: [0.09, 0.075], name: "back" },
            { to: [0.03, 0.075], name: "top" },
          ],
          close: true,
          corners: [
            { at: "back", fillet: 0.01 },
            { at: "top", fillet: 0.01 },
          ],
        },
        width: 0.03,
        // a cushion: a slab with rounded corners and a deep round on every edge across
        across: { round: 0.012 },
        ...m("cushion"),
      },
    },
    {
      id: "all",
      kind: "union",
      stage: "features",
      inputs: ["plate", "gear_teeth", "cushion"],
      params: { ...m("all") },
    },
  ];
}

function docOf(s: S[]): AssetDoc {
  const d0 = createDoc({
    name: "m",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  return addOps(
    d0,
    s.map((x) => ({
      ...x,
      solid: "w",
      stage: x.stage as never,
      params: x.params as JsonObject,
      names: [],
    })),
  ).doc;
}

const builder = new HardBuilder(cad, {});
async function built(doc: AssetDoc) {
  const r = await builder.build(doc);
  const p = r.results.get("all") as Part | undefined;
  assert.ok(p, JSON.stringify(r.refusals));
  return { p: p!, r };
}

/** Edges used by one triangle only (gaps in the mesh). */
function openEdges(tri: ArrayLike<number>): number {
  const n = new Map<string, number>();
  for (let t = 0; t < tri.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = tri[t + k]!;
      const b = tri[t + ((k + 1) % 3)]!;
      // a corner the library collapses (a round's pole) is no gap
      if (a === b) continue;
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      n.set(key, (n.get(key) ?? 0) + 1);
    }
  return [...n.values()].filter((c) => c === 1).length;
}

const BUILD = { tolerance: 0.0005, angle: 0.5 };
const RULES = {
  gear: { tolerance: 0.00005, angle: 0.08 }, // its own body: finer
  plate: { tolerance: 0.002, angle: 1.0 }, // its own body: coarser
  all: { match: "cush*", angle: 0.25 }, // by pattern, on the union
};
const tri = (
  m: { perBody: { body: string; triangles: number }[] },
  b: string,
) => m.perBody.find((x) => x.body === b)?.triangles ?? -1;

test("no rule: the document's mesh is the part's own mesh at the build's setting", async () => {
  const { p } = await built(docOf(steps()));
  const a = meshDocument(cad, p, docOf(steps()), BUILD);
  const b = partMesh(cad, p, BUILD.tolerance, BUILD.angle);
  assert.deepEqual(Array.from(a.mesh.positions), Array.from(b.positions));
  assert.deepEqual(Array.from(a.mesh.triangles), Array.from(b.triangles));
  assert.deepEqual(Array.from(a.mesh.region), Array.from(b.region));
  // partMesh's old default angle stays 0.3
  const c = partMesh(cad, p, 0.0005);
  const d = partMesh(cad, p, 0.0005, 0.3);
  assert.deepEqual(Array.from(c.triangles), Array.from(d.triangles));
});

test("rules on statements: the gear finer, the plate coarser, the cushion by pattern; closed; per body", async () => {
  const plain = docOf(steps());
  const ruled = docOf(steps(RULES));
  const a = await built(plain);
  // the same build: every statement reused, the same part
  const b = await built(ruled);
  assert.equal(b.r.ran.length, 0, `ran ${b.r.ran.map((x) => x.id).join(", ")}`);
  assert.equal(a.p, b.p);
  const before = meshDocument(cad, a.p, plain, BUILD);
  const after = meshDocument(cad, b.p, ruled, BUILD);
  console.log(`before: ${before.lines[0]}`);
  console.log(`after: ${after.lines[0]}`);
  assert.ok(
    tri(after, "gear") > 1.5 * tri(before, "gear"),
    `${tri(after, "gear")} vs ${tri(before, "gear")}`,
  );
  assert.ok(tri(after, "plate") < tri(before, "plate"));
  assert.ok(tri(after, "cushion") > tri(before, "cushion"));
  assert.equal(openEdges(before.mesh.triangles), 0);
  assert.equal(openEdges(after.mesh.triangles), 0);
  assert.match(after.lines[0]!, /per body: .*gear \d+ \(0\.05 mm, 0\.08 rad\)/);
  assert.match(after.lines[0]!, /cushion \d+ \(0\.5 mm, 0\.25 rad\)/);
  assert.match(after.lines[0]!, /plate \d+ \(2 mm, 1 rad\)/);
  // the rules as resolved: own bodies by statement, the pattern as given
  assert.deepEqual(
    after.rules.map((r) => [r.from, r.match]),
    [
      ["plate", ["plate"]],
      ["gear", ["gear"]],
      ["all", "cush*"],
    ],
  );
});

test("a rule without a match is said with the statement and the nearest bodies; a bad rule is refused", async () => {
  const doc = docOf(steps({ all: [{ match: "gaer*", angle: 0.2 }] }));
  const { p } = await built(doc);
  const r = meshDocument(cad, p, doc, BUILD);
  assert.ok(
    r.lines.some((l) =>
      /mesh rule 0 "gaer\*" matches no body: .*nearest bodies .*gear.*stated on "all"/.test(
        l,
      ),
    ),
    r.lines.join("\n"),
  );
  // a rule on a feature without match means the body it was cut into
  assert.deepEqual(
    meshRulesOf(docOf(steps({ gear_teeth: { angle: 0.2 } })).ops)[0]!.match,
    ["gear"],
  );
  // a union's own rule means every body that leads into it
  assert.deepEqual(
    meshRulesOf(docOf(steps({ all: { angle: 0.2 } })).ops)[0]!.match,
    ["plate", "gear", "cushion"],
  );
  assert.throws(
    () => meshRulesOf(docOf(steps({ gear: { tolerance: -1 } })).ops),
    /mesh rule refused: mesh tolerance -1 .* statement "gear"\. Retry: mesh: \{ tolerance: 0\.0005 \}/,
  );
  assert.throws(
    () => meshRulesOf(docOf(steps({ gear: { chord: 0.001 } })).ops),
    /mesh has no "chord"/,
  );
});

test("detailed and plain builds: the same rules give the same mesh for the bodies without detail", async () => {
  // the teeth are detail and carry a rule for the plate; the plain build drops them
  const detailed = docOf(
    steps({
      ...RULES,
      gear_teeth: { match: "plate", angle: 0.8, tolerance: 0.001 },
    }),
  );
  const pd = plainDoc(detailed, ["gear_teeth"]).doc;
  const hi = await built(detailed);
  const lo = await built(pd);
  const H = meshDocument(cad, hi.p, detailed, BUILD);
  const L = meshDocument(cad, lo.p, pd, BUILD);
  assert.deepEqual(
    L.rules.map((r) => r.match),
    H.rules.map((r) => r.match),
  );
  /** Sorted triangle corner positions of one body (by face name prefix). */
  const of = (m: typeof H, body: string) => {
    const names = m.mesh.regions.map((r) => r.name);
    const out: string[] = [];
    for (let t = 0; t < m.mesh.region.length; t++) {
      const n = names[m.mesh.region[t]!]!;
      if (!n.startsWith(`${body}:`)) continue;
      const c = [0, 1, 2].map((k) => {
        const v = m.mesh.triangles[t * 3 + k]!;
        return [0, 1, 2]
          .map((a) => m.mesh.positions[v * 3 + a]!.toFixed(7))
          .join(",");
      });
      out.push(c.sort().join(";"));
    }
    return out.sort();
  };
  for (const b of ["plate", "cushion"]) {
    assert.equal(tri(H, b), tri(L, b), b);
    assert.deepEqual(of(H, b), of(L, b), b);
  }
  console.log(`detailed: ${H.lines[0]}`);
  console.log(`plain: ${L.lines[0]}`);
});

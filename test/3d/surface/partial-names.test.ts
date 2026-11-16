// A list of names where one has no match: the names that match are kept and the reply names each
// one that does not, with the nearest names; only when no name matches is the entry lost. Checked
// for assignments, layer masks, edge-line entries by material, decals on a list of faces, unwrap
// region rules and the surface listing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose, stackLine } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { decalLines } from "../../../src/core3d/surface/decal.ts";
import { listSurface } from "../../../src/core3d/surface/listing.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block } from "./solids.ts";

const { mesh } = await block();
const layout = unwrap(mesh, { density: 2000 });
const maps = bake(mesh, layout, { occlusion: false });
const N = maps.size * maps.size;
const run = (layers: LayerSpec[], assign: unknown[] = []) =>
  compose(
    mesh,
    layout,
    maps,
    layers,
    {},
    { colour: "#808080" },
    {
      assign: assign as never,
    },
  );

/** Texels of a face prefix whose base colour is near a colour. */
function texels(
  f: ReturnType<typeof compose>,
  prefix: string,
  rgb: number[],
): number {
  let n = 0;
  for (let i = 0; i < N; i++) {
    if (!maps.covered[i] || !maps.faceNames[maps.face[i]].startsWith(prefix))
      continue;
    const d =
      Math.abs(f.baseColor[i * 4] - rgb[0]) +
      Math.abs(f.baseColor[i * 4 + 1] - rgb[1]) +
      Math.abs(f.baseColor[i * 4 + 2] - rgb[2]);
    if (d < 30) n++;
  }
  return n;
}

test("an assignment keeps the bodies that match and says the one that does not", () => {
  const f = run(
    [],
    [{ id: "boss", region: ["bs", "wing"], material: { colour: "#ff0000" } }],
  );
  assert.deepEqual(f.lost, []);
  assert.equal(f.materials.length, 1);
  assert.ok(texels(f, "bs:", [255, 0, 0]) > 50);
  const note = f.notes.find((n) => n.includes('assignment "boss"'));
  assert.ok(note, f.notes.join("\n"));
  assert.match(
    note!,
    /region "wing" matches no face \(near by spelling: .*\); kept the \d+ face\(s\) the other names match/,
  );
  assert.match(stackLine(f), /region "wing" matches no face/);
  // no name matches: the assignment is lost as before
  const g = run(
    [],
    [{ id: "x", region: ["wing", "tail"], material: "rubber" }],
  );
  assert.equal(g.lost.length, 1);
  assert.match(
    g.lost[0].why,
    /region "wing", region "tail" in assignment "x" is gone/,
  );
});

test("a layer mask keeps its names that match; an edge-line entry by an unassigned material is skipped, not the layer", () => {
  const f = run(
    [
      {
        id: "paint",
        kind: "fill",
        colour: "#00ff00",
        mask: { region: ["bs", "nothere"] },
      } as LayerSpec,
      {
        id: "lines",
        kind: "edges",
        edges: {
          convex: { width_mm: 0.5, colour: "#000000" },
          by: [{ material: "velvet", convex: { width_mm: 1 } }],
        },
      } as LayerSpec,
    ],
    [{ id: "all", body: "blk", material: "rubber" }],
  );
  assert.deepEqual(f.lost, []);
  assert.deepEqual(f.applied.sort(), ["lines", "paint"]);
  assert.ok(texels(f, "bs:", [0, 255, 0]) > 50);
  assert.ok(
    f.notes.some((n) =>
      /layer "paint": region "nothere" matches no face .*kept the \d+ face/.test(
        n,
      ),
    ),
    f.notes.join("\n"),
  );
  assert.ok(
    f.notes.some((n) =>
      /layer "lines": by material "velvet" is not assigned on this mesh, that entry skipped \(assigned: all\)/.test(
        n,
      ),
    ),
    f.notes.join("\n"),
  );
});

test("a decal on a list of faces: placed on the faces there, the gone one said", () => {
  const f = run([
    {
      id: "mark",
      kind: "decal",
      colour: "#e6281e",
      decal: {
        faces: ["blk:base.top", "gone:top"],
        symbol: "ring",
        size_mm: [8, 8],
        at: { point: [0.02, 0.05, -0.04] },
      },
    } as LayerSpec,
  ]);
  assert.deepEqual(f.lost, []);
  assert.deepEqual(f.applied, ["mark"]);
  const line = decalLines(f.decals).join("\n");
  assert.match(
    line,
    /face "gone:top" is gone \(near by spelling: .*\); placed on the other 1 face\(s\)/,
  );
});

test("unwrap region rules and the listing keep the names that match and say the others", () => {
  const l = unwrap(mesh, {
    density: 2000,
    regions: [{ region: ["bs", "nope"], factor: 2 }],
  });
  assert.equal(l.unmatched?.length, 1);
  assert.match(
    l.unmatched![0]!,
    /unwrap region rule: region "nope" names no region \(near by spelling: .*\); kept the \d+ region/,
  );
  // the factor reached the boss: its charts are denser than the block's
  const dens = (p: string) =>
    Math.max(
      ...l.charts
        .filter((c) => l.regionNames[c.region]!.startsWith(p))
        .map((c) => c.density),
    );
  assert.ok(dens("bs:") > 1.5 * dens("blk:"), `${dens("bs:")} ${dens("blk:")}`);
  // nothing matches: refused as before
  assert.throws(
    () =>
      unwrap(mesh, { density: 2000, regions: [{ region: "nope", factor: 2 }] }),
    /unwrap: region "nope" names no region/,
  );
  // without a rule the layout carries no unmatched field (old layouts unchanged)
  assert.equal("unmatched" in layout, false);
  const t = listSurface(mesh, {}, { region: ["bs", "nope"] }).text;
  assert.match(t, /region "nope" matches nothing \(near by spelling: /);
  assert.match(t, /bs:/);
});

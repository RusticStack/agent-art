// Materials as named things: starting materials that are only defaults, a material from a preset
// with changes, assignment by body, region, face or query (every boss, the chamfers on a body,
// pocket floors) in one statement each, the glTF extensions a material needs, a model with no
// assignment says so, an assignment whose name is gone is lost and answered by place.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose, materialsText } from "../../../src/core3d/surface/layers.ts";
import {
  MATERIALS,
  materialExtensions,
  materialOf,
} from "../../../src/core3d/surface/materials.ts";
import { opKinds, resolve } from "../../../src/core3d/surface/select.ts";
import {
  assign,
  evaluateSurface,
  SurfaceCache,
  unassign,
} from "../../../src/core3d/surface/statements.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block, BLOCK_STEPS } from "./solids.ts";

const { mesh, doc } = await block();
const names = mesh.regions.map((r) => r.name);
const kinds = new Map(BLOCK_STEPS.map((s) => [s[0], s[1]]));
const layout = unwrap(mesh, { density: 2000 });
const maps = bake(mesh, layout, { occlusion: false });
const N = maps.size * maps.size;

/** Mean base colour and roughness, metallic over the covered texels of the regions a test picks. */
function sample(
  f: ReturnType<typeof compose>,
  pick: (name: string) => boolean,
) {
  const s = [0, 0, 0, 0, 0];
  let n = 0;
  for (let i = 0; i < N; i++) {
    if (!maps.covered[i] || !pick(maps.faceNames[maps.face[i]])) continue;
    s[0] += f.baseColor[i * 4];
    s[1] += f.baseColor[i * 4 + 1];
    s[2] += f.baseColor[i * 4 + 2];
    s[3] += f.metallicRoughness[i * 4 + 1];
    s[4] += f.metallicRoughness[i * 4 + 2];
    n++;
  }
  assert.ok(n > 0, "texels to sample");
  return s.map((v) => Math.round(v / n));
}

test("queries: by operation kind, finish kind, role, name pattern; narrowed by body", () => {
  const ctx = { kinds };
  const boss = resolve(names, { kind: "boss" }, ctx);
  assert.ok(boss.regions.size >= 2);
  for (const r of boss.regions) assert.match(names[r], /^bs:/);
  const floors = resolve(names, { kind: "pocket", role: "floor" }, ctx);
  assert.deepEqual([...floors.regions].map((r) => names[r]).sort(), [
    "pk2:floor",
    "pk:floor",
  ]);
  const chamfers = resolve(names, { kind: "chamfer" }, ctx);
  assert.ok(chamfers.regions.size >= 10);
  for (const r of chamfers.regions) assert.match(names[r], /^fin:chamfer/);
  // narrowed by a body: the chamfers whose first face is the boss's
  const bossChamfers = resolve(names, { kind: "chamfer", body: "bs" }, ctx);
  assert.ok(bossChamfers.regions.size >= 1);
  assert.ok(bossChamfers.regions.size < chamfers.regions.size);
  const pat = resolve(names, { name: "pk*:wall*" }, ctx);
  assert.ok(pat.regions.size >= 8);
  const none = resolve(names, { kind: "teeth" }, ctx);
  assert.deepEqual(none.missing, ['query "kind teeth"']);
});

test("materials: presets are defaults to change, extensions per material, unknown name lists the presets", () => {
  for (const n of [
    "painted_metal",
    "bare_metal",
    "anodised",
    "polymer_matte",
    "rubber",
    "glass",
    "emissive_screen",
  ])
    assert.ok(MATERIALS[n], n);
  const m = materialOf({ from: "anodised", colour: "#7a1f1f" });
  assert.equal(m.colour, "#7a1f1f");
  assert.equal(m.metallic, MATERIALS.anodised.metallic);
  assert.equal(m.name, "anodised*");
  assert.deepEqual(materialExtensions(MATERIALS.glass), [
    "KHR_materials_transmission",
    "KHR_materials_ior",
    "KHR_materials_volume",
  ]);
  assert.deepEqual(materialExtensions(MATERIALS.emissive_screen), [
    "KHR_materials_emissive_strength",
  ]);
  assert.deepEqual(materialExtensions(MATERIALS.rubber), []);
  assert.throws(() => materialOf("velvet"), /not one of .*anodised.*rubber/);
  assert.throws(
    () => materialOf({ colour: "#000", roughness: 2 }),
    /roughness 2 must be 0 to 1/,
  );
  // a named material of the asset, from a preset
  const named = { gunmetal: { from: "anodised", colour: "#33363a" } };
  assert.equal(materialOf("gunmetal", named).colour, "#33363a");
});

test("assign by body and by query in one statement each; later ones win; no assignment says so", () => {
  const none = compose(mesh, layout, maps, [], { kinds });
  assert.equal(none.materials.length, 0);
  assert.match(materialsText(none), /^materials: NONE assigned/);
  const f = compose(
    mesh,
    layout,
    maps,
    [],
    { kinds },
    {},
    {
      assign: [
        { id: "shell", body: "blk", material: "anodised" },
        { id: "bolt", kind: "boss", material: "bare_metal" },
        { id: "floors", kind: "pocket", role: "floor", material: "rubber" },
        {
          id: "edges",
          kind: "chamfer",
          body: "blk",
          material: { from: "anodised", colour: "#8a2020" },
        },
      ],
    },
  );
  assert.equal(f.materials.length, 4);
  const shell = sample(f, (n) => n === "blk:base.top");
  assert.deepEqual(shell.slice(0, 3), [0x2c, 0x2f, 0x33]);
  assert.equal(shell[3], Math.round(0.4 * 255));
  assert.equal(shell[4], Math.round(0.8 * 255));
  const bolt = sample(f, (n) => n === "bs:top");
  assert.deepEqual(bolt.slice(0, 3), [0xb9, 0xbd, 0xc2]);
  assert.equal(bolt[4], 255);
  const floor = sample(f, (n) => n === "pk2:floor");
  assert.deepEqual(floor.slice(0, 3), [0x1e, 0x1f, 0x21]);
  const edge = sample(
    f,
    (n) => n.startsWith("fin:chamfer.blk:") && !n.includes("|bs:"),
  );
  assert.deepEqual(edge.slice(0, 3), [0x8a, 0x20, 0x20]);
  const line = materialsText(f);
  assert.match(line, /^materials: 4 assigned: shell = anodised/);
  assert.match(line, /every body has a material|bodies without a material/);
});

test("statements: assign and unassign in the document; a lost assignment is answered by place", async () => {
  let d = assign(doc!, [
    { id: "shell", body: "blk", material: "polymer_matte" },
    { id: "boss", region: "bs", material: "bare_metal" },
  ]).doc;
  const cache = new SurfaceCache();
  const r = evaluateSurface(d, mesh, {}, cache);
  assert.match(r.reply, /surface: 2 materials/);
  assert.match(r.reply, /materials: 2 assigned: shell = polymer_matte/);
  // the same id replaces; a material that does not exist is refused at once
  d = assign(d, [{ id: "boss", region: "bs", material: "anodised" }]).doc;
  assert.equal((d.surface as { assign: unknown[] }).assign.length, 2);
  assert.throws(
    () => assign(d, [{ body: "blk", material: "velvet" }]),
    /material "velvet" is not one of/,
  );
  // the boss renamed away: its assignment is lost and the reply says what is there now
  d = assign(d, [{ id: "boss", region: "nut", material: "anodised" }]).doc;
  const cache2 = new SurfaceCache();
  cache2.places = new Map([["nut:top", [0, 0.05, 0]]]);
  const lost = evaluateSurface(d, mesh, {}, cache2);
  assert.match(
    lost.reply,
    /LOST.*boss.*it was at \[0, 0\.05, 0\] m; there now: /,
  );
  d = unassign(d, ["boss"]).doc;
  assert.equal((d.surface as { assign: unknown[] }).assign.length, 1);
  assert.equal(opKinds(d.ops).get("bs"), "boss");
});

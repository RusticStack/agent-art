// What an agent's use run needs from the surface tools: the unwrap and bake stored on disk and
// reused by a new process (AGENT_ART_HOME respected); a picture's origin stated once (a second,
// different one refused); finish strips between bodies given to a neighbour body; one listing of
// bodies, parts and regions; parts told apart by form (round, diameter, recess); picture crops
// with a labelled grid; the UV sheet naming every body.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodePNG } from "../../../src/base/png.js";
import { readImage } from "../../../src/base/image.js";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { AssetDoc } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../src/core3d/place/geometry.ts";
import { pictureCrop } from "../../../src/core3d/surface/crops.ts";
import { formsOf } from "../../../src/core3d/surface/listing.ts";
import {
  bodyOf,
  opKinds,
  resolve,
} from "../../../src/core3d/surface/select.ts";
import { uvLabels, uvSheet } from "../../../src/core3d/surface/sheet.ts";
import {
  addLayers,
  evaluateSurface,
  guide,
  patchLayers,
  setUnwrap,
  SurfaceCache,
  surfaceList,
} from "../../../src/core3d/surface/statements.ts";
import { surfaceStoreDir } from "../../../src/core3d/surface/store.ts";
import { stripLine, stripOwners } from "../../../src/core3d/surface/strips.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block, hardDoc } from "./solids.ts";

const home = mkdtempSync(join(tmpdir(), "surface-store-"));
process.env.AGENT_ART_HOME = home;
test.after(() => rmSync(home, { recursive: true, force: true }));

test("disk cache: a new process reuses the unwrap and bake; the folder follows AGENT_ART_HOME", async () => {
  assert.equal(surfaceStoreDir(), join(home, "cache", "surface"));
  const { mesh, doc: d0 } = await block();
  let doc = setUnwrap(d0!, { density: 1500 }, { occlusion: { rays: 4 } }).doc;
  doc = addLayers(doc, [
    { id: "paint", kind: "fill", on: { body: "blk" }, colour: "#406080" },
  ]).doc;
  const r1 = evaluateSurface(doc, mesh, {}, new SurfaceCache({ disk: true }));
  assert.match(r1.reply, /cache: nothing on disk for this mesh/);
  assert.match(r1.reply, /bake stored \(\d+ MB/);
  const files = readdirSync(surfaceStoreDir());
  assert.equal(
    files.filter((f) => /^(unwrap|bake)-[0-9a-f]+\.bin$/.test(f)).length,
    2,
  );
  // a colour change in a new cache (a new process): nothing unwrapped or baked again
  doc = patchLayers(doc, [{ id: "paint", set: { colour: "#804020" } }]).doc;
  const t = performance.now();
  const r2 = evaluateSurface(doc, mesh, {}, new SurfaceCache({ disk: true }));
  const ms = performance.now() - t;
  assert.match(r2.reply, /cache: REUSED unwrap and bake from disk/);
  assert.match(r2.reply, /unwrap: cached \(disk\)\nbake: cached \(disk\)/);
  assert.deepEqual(r2.bake.occlusion, r1.bake.occlusion);
  assert.deepEqual(r2.layout.uv, r1.layout.uv);
  assert.equal(r2.bake.faceNames.join(), r1.bake.faceNames.join());
  assert.ok(
    ms < r1.ms,
    `reused ${ms.toFixed(0)} ms, cold ${r1.ms.toFixed(0)} ms`,
  );
  // other bake statements: the unwrap is reused, the bake is made again
  const doc3 = setUnwrap(doc, undefined, { occlusion: { rays: 6 } }).doc;
  const r3 = evaluateSurface(doc3, mesh, {}, new SurfaceCache({ disk: true }));
  assert.match(r3.reply, /REUSED unwrap from disk/);
  assert.match(r3.reply, /\nbake: 512 x 512|\nbake: \d+ x \d+ texels/);
  // without disk nothing is written
  const before = readdirSync(surfaceStoreDir()).length;
  evaluateSurface(
    setUnwrap(doc, { density: 1400 }).doc,
    mesh,
    {},
    new SurfaceCache(),
  );
  assert.equal(readdirSync(surfaceStoreDir()).length, before);
});

test("picture origin: the record's own is used; a second, different one is refused", async () => {
  const { mesh, doc: d0 } = await block();
  const mpp = 0.0005;
  // a plain picture of the left view, 300 x 200 px, its origin at (150, 120)
  const W = 300,
    H = 200;
  const file = join(home, "side.png");
  writeFileSync(
    file,
    encodePNG(W, H, new Uint8ClampedArray(W * H * 4).fill(200)),
  );
  const pic = {
    name: "side",
    file,
    view: "left",
    kind: "photo",
    size_px: [W, H],
    scale: { from: [0, 0], to: [1, 0], metres: mpp, metres_per_px: mpp },
    origin_px: [150, 120],
  };
  let doc = {
    ...d0!,
    references: { pictures: [pic], outlines: [] },
  } as AssetDoc;
  doc = setUnwrap(doc, { density: 1500 }, { occlusion: false }).doc;
  const square: [number, number][] = [
    [130, 100],
    [170, 100],
    [170, 115],
    [130, 115],
  ];
  doc = addLayers(doc, [
    {
      id: "panel",
      kind: "fill",
      colour: "#ff0000",
      mask: { outline: { points_px: square, picture: "side", view: "left" } },
    },
  ]).doc;
  const cache = new SurfaceCache();
  const a = evaluateSurface(doc, mesh, {}, cache);
  const same = evaluateSurface(
    doc,
    mesh,
    { origin_px: { side: [150, 120] } },
    cache,
  );
  assert.equal(a.maps.touched.panel, same.maps.touched.panel);
  assert.ok(a.maps.touched.panel > 50);
  assert.throws(
    () =>
      evaluateSurface(doc, mesh, { origin_px: { side: [160, 120] } }, cache),
    /states its origin at \[150, 120\] px .* a second, different origin \[160, 120\] px is refused/,
  );
  // the same points on a guide with a plain camera land on the same texels
  let g = guide(doc, [
    {
      id: "sideguide",
      picture: file,
      camera: { view: "left", mpp, origin_px: [150, 120] },
      strength: 0,
    },
  ]).doc;
  g = patchLayers(g, [
    {
      id: "panel",
      set: {
        mask: {
          outline: { points_px: square, picture: "sideguide", view: "left" },
        },
      },
    },
  ]).doc;
  const b = evaluateSurface(g, mesh, {}, cache);
  assert.equal(b.maps.touched.panel, a.maps.touched.panel);
});

/** Two bodies joined, then a finish whose strips lie between them: a long strip along A, a corner patch beyond it. */
function joinedMesh(): {
  mesh: RegionMesh;
  ops: { id: string; stage: string; kind: string; inputs: string[] }[];
} {
  const v: [number, number][] = [];
  const at = (x: number, y: number) => {
    const k = v.findIndex((p) => p[0] === x && p[1] === y);
    if (k >= 0) return k;
    v.push([x, y]);
    return v.length - 1;
  };
  const tris: [number, number][][] = [];
  const reg: number[] = [];
  const quad = (r: number, x0: number, y0: number, x1: number, y1: number) => {
    tris.push(
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
      ],
      [
        [x0, y0],
        [x1, y1],
        [x0, y1],
      ],
    );
    reg.push(r, r);
  };
  // A: 4 x 1, its top edge split at x = 3 so the strip's edges meet it
  tris.push(
    [
      [0, 0],
      [4, 0],
      [4, 1],
    ],
    [
      [0, 0],
      [4, 1],
      [3, 1],
    ],
    [
      [0, 0],
      [3, 1],
      [0, 1],
    ],
  );
  reg.push(0, 0, 0);
  quad(2, 0, 1, 3, 1.2); // strip along A, 4 long; touches B over 1
  quad(2, 3, 1, 4, 1.2);
  quad(1, 3, 1.2, 4, 2); // B
  quad(3, -0.5, 1, 0, 1.2); // corner patch: touches the strip only
  const triangles = new Uint32Array(
    tris.flatMap((t) => t.map(([x, y]) => at(x, y))),
  );
  const positions = new Float64Array(
    v.flatMap(([x, y]) => [x / 100, y / 100, 0]),
  );
  return {
    mesh: {
      positions,
      triangles,
      region: Uint32Array.from(reg),
      regions: [
        { name: "a:top", op: "a" },
        { name: "b:top", op: "b" },
        { name: "fin:chamfer.corner#0", op: "fin" },
        { name: "fin:chamfer.corner#1", op: "fin" },
      ],
      hardEdges: new Uint32Array(0),
    },
    ops: [
      { id: "a", kind: "stack", stage: "form", inputs: [] },
      { id: "b", kind: "stack", stage: "form", inputs: [] },
      { id: "whole", kind: "union", stage: "features", inputs: ["a", "b"] },
      { id: "fin", kind: "finish", stage: "finish", inputs: ["whole"] },
    ],
  };
}

test("strips between bodies: given to the neighbour body with the longest shared edge, counted", () => {
  const { mesh, ops } = joinedMesh();
  const s = stripOwners(mesh, ops);
  assert.deepEqual(s.joined, ["whole"]);
  assert.equal(s.total, 2);
  assert.equal(s.left, 0);
  assert.equal(bodyOf("fin:chamfer.corner#0", s.owners), "a");
  assert.equal(bodyOf("fin:chamfer.corner#1", s.owners), "a");
  assert.equal(bodyOf("b:top", s.owners), "b");
  assert.match(
    stripLine(s),
    /^strips: 2 finish strips between bodies given to a neighbour body \(the longest shared edge\): a 2$/,
  );
  // a body selector now takes its strips; nothing is left on the whole model
  const names = mesh.regions.map((g) => g.name);
  assert.deepEqual(
    [...resolve(names, { body: "a" }, s.owners).regions].sort(),
    [0, 2, 3],
  );
  assert.equal(resolve(names, { body: "whole" }, s.owners).regions.size, 0);
  // the emptied joined body is still known: a statement naming it covers nothing, it is not lost
  assert.deepEqual(resolve(names, { body: "whole" }, s.owners).missing, []);
  assert.deepEqual(resolve(names, { body: "nobody" }, s.owners).missing, [
    'body "nobody"',
  ]);
  // a region named by the joining operation itself (a cable's skin) is its own surface: it stays
  const j2 = joinedMesh();
  j2.mesh.regions = j2.mesh.regions.map((g) =>
    g.name === "fin:chamfer.corner#1" ? { ...g, name: "whole:skin" } : g,
  );
  const s2 = stripOwners(j2.mesh, j2.ops);
  assert.equal(bodyOf("whole:skin", s2.owners), "whole");
  assert.equal(s2.total, 1);
  // the unwrap and its UV sheet see the same bodies
  const l = unwrap(mesh, { size: 256, owners: s.owners });
  const png = uvSheet(l, { bodyOf: (n) => bodyOf(n, s.owners) });
  assert.ok(png.length > 100);
});

const cad = await loadCad();
async function formsSolid(): Promise<{ mesh: RegionMesh; doc: AssetDoc }> {
  const doc = hardDoc("forms", [
    [
      "blk",
      "stack",
      "form",
      {
        blocks: [
          {
            name: "base",
            outline: { rect: [0.12, 0.05], centre: [0, 0.025] },
            plane: "left",
            depth: 0.06,
          },
        ],
      },
      [],
    ],
    [
      "scr",
      "boss",
      "features",
      {
        face: "blk:base.top",
        outline: { circle: 0.006 },
        height: 0.002,
        symmetry: "none",
        at: [{ rel: "offset_from", point: [0, 0.05, 0.03], by: [0, 0] }],
      },
      ["blk"],
    ],
    [
      "hex",
      "pocket",
      "features",
      {
        face: "scr:top",
        outline: { rect: [0.002, 0.002] },
        depth: 0.001,
        symmetry: "none",
        at: [{ rel: "centred_on", face: "scr:top" }],
      },
      ["scr"],
    ],
    [
      "btn",
      "boss",
      "features",
      {
        face: "blk:base.top",
        outline: { circle: 0.012 },
        height: 0.002,
        symmetry: "none",
        at: [{ rel: "offset_from", point: [0.015, 0.05, 0], by: [0, 0] }],
      },
      ["hex"],
    ],
    [
      "tab",
      "boss",
      "features",
      {
        face: "blk:base.top",
        outline: { rect: [0.016, 0.004] },
        height: 0.002,
        symmetry: "none",
        at: [{ rel: "offset_from", point: [0, 0.05, -0.03], by: [0, 0] }],
      },
      ["btn"],
    ],
  ]);
  const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
  const r = await rb.rebuild(doc);
  if (!r.ok) throw new Error(r.error?.message);
  const mesh = partMesh(cad, r.results.get("tab") as Part, 0.0002);
  rb.dispose();
  return { mesh, doc };
}

test("forms: a screw boss (round, small, recess) told from a button and a tab; queries by form", async () => {
  const { mesh, doc } = await formsSolid();
  const forms = formsOf(mesh, doc.ops);
  const scr = forms.get("scr")!,
    btn = forms.get("btn")!,
    tab = forms.get("tab")!;
  assert.ok(scr.round && btn.round && !tab.round);
  assert.ok(Math.abs(scr.diameter_mm - 6) < 0.2, `screw ${scr.diameter_mm}`);
  assert.ok(Math.abs(btn.diameter_mm - 12) < 0.3, `button ${btn.diameter_mm}`);
  assert.ok(
    Math.abs(tab.size_mm[0] - 16) < 0.2 && Math.abs(tab.size_mm[1] - 4) < 0.2,
  );
  assert.equal(scr.recess, true);
  assert.equal(btn.recess, false);
  const names = mesh.regions.map((g) => g.name);
  const ctx = { kinds: opKinds(doc.ops), forms };
  const ops = (sel: object) =>
    [
      ...new Set(
        [...resolve(names, sel, ctx).regions].map(
          (i) => names[i].split(":")[0],
        ),
      ),
    ].sort();
  assert.deepEqual(ops({ kind: "boss", round: true, diameter_mm: [2, 8] }), [
    "scr",
  ]);
  assert.deepEqual(ops({ kind: "boss", round: false }), ["tab"]);
  assert.deepEqual(ops({ kind: "boss", recess: true }), ["scr"]);
  assert.throws(() => resolve(names, { round: true }, {}), /needs the forms/);
  // as a material assignment through the statements
  const list = surfaceList(doc, mesh, { kind: "boss" });
  assert.match(list.text, /^list: 3 parts matching kind "boss", largest first/);
  assert.match(
    list.text,
    /\n  scr \| boss on blk \| \d+ regions \| [\d.]+ mm² \| round 6\.0 mm, recess \|/,
  );
  assert.match(list.text, /\n  tab \| boss on blk \| .* \| 16\.0 x 4\.0 mm \|/);
});

test("listing: bodies by default, parts of a body, regions by role; short with a limit", async () => {
  const { mesh, doc } = await formsSolid();
  const all = surfaceList(doc, mesh);
  assert.match(
    all.text,
    /^list: 1 bodies, largest first\n  blk \| \d+ regions \| [\d.]+ cm² \| 60\.0 x 52\.0 x 120\.0 mm at/,
  );
  assert.match(all.text, /next: list \{ body: "<name>" \}/);
  const parts = surfaceList(doc, mesh, { body: "blk" });
  assert.match(parts.text, /^list: 5 parts matching body "blk"/);
  const tops = surfaceList(doc, mesh, { role: "wall", limit: 3 });
  assert.match(
    tops.text,
    /^list: \d+ regions matching role "wall", largest first; 3 shown \(limit\)/,
  );
  assert.match(tops.text, /\.\.\. \d+ more: filter/);
  assert.equal(tops.text.split("\n").length, 5);
  const none = surfaceList(doc, mesh, { body: "nope" });
  assert.match(none.text, /^list: nothing matches body "nope"/);
});

test("picture crop: a grid labelled in picture pixels, points marked, no overlay needed", () => {
  const W = 120,
    H = 80;
  const px = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) px.set([i % W, 100, 50, 255], i * 4);
  const c = pictureCrop(encodePNG(W, H, px), [20, 10, 60, 40], {
    points: [{ name: "a", at: [50, 30] }],
  });
  assert.equal(c.step, 5);
  assert.match(
    c.text,
    /^crop \[20, 10\] to \[80, 50\] px of a 120 x 80 picture at 15\.00 sheet px per picture px; grid every 5 px/,
  );
  const img = readImage(c.png);
  assert.equal(img.width, 60 * 15 + 54 + 8);
  // a crop that runs off the picture is dark there, not an error
  const off = pictureCrop(encodePNG(W, H, px), [100, 60, 40, 40]);
  assert.ok(off.png.length > 100);
  assert.throws(
    () => pictureCrop(encodePNG(W, H, px), [0, 0, 0, 10]),
    /width and height above 0/,
  );
});

test("UV sheet: every body is named, by number where its name does not fit", () => {
  const { mesh, ops } = joinedMesh();
  // many small bodies: no room for their names on the charts
  const l = unwrap(mesh, { size: 256 });
  const long = (n: string) =>
    `a_body_name_far_too_long_for_its_chart_${n.split(":")[0]}`;
  const png = uvSheet(l, { bodyOf: long, px: 800 });
  const lab = uvLabels(l, 800, long);
  assert.equal(lab.placed.length + lab.unnamed.length, 3);
  assert.ok(lab.unnamed.length >= 1);
  const img = readImage(png);
  // the key under the atlas: the sheet is taller than the atlas and its title band
  assert.ok(img.height > 800 + 56, `height ${img.height}`);
  assert.ok(existsSync(home));
  void ops;
});

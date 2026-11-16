// Decals in the document, like layers: kept across a geometry change when their face still
// exists, reported lost (and kept) when it does not; drawn into the maps (so on the textured
// 8-view sheet and the UV sheet); and a region of a reference picture taken as a decal, flagged
// as picture content and exported only when stated.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodePNG } from "../../../src/base/png.js";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import {
  patchOps,
  Rebuilder,
  removeOps,
} from "../../../src/core3d/doc/index.ts";
import type { AssetDoc } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../src/core3d/place/geometry.ts";
import { projectToPicture } from "../../../src/core3d/surface/guide.ts";
import {
  addLayers,
  evaluateSurface,
  guide,
  patchLayers,
  setUnwrap,
  SurfaceCache,
} from "../../../src/core3d/surface/statements.ts";
import { BLOCK_STEPS, hardDoc } from "./solids.ts";
import { truthPicture } from "./truthpic.ts";

type V3 = [number, number, number];
const cad = await loadCad();
async function meshOf(doc: AssetDoc, last: string) {
  const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
  const r = await rb.rebuild(doc);
  if (!r.ok) throw new Error(r.error?.message ?? "rebuild failed");
  const m = partMesh(cad, r.results.get(last) as Part, 0.0002);
  rb.dispose();
  return m;
}
const texelAt = (
  r: ReturnType<typeof evaluateSurface>,
  face: string,
  p: V3,
) => {
  let best = Infinity,
    bi = -1;
  const b = r.bake;
  for (let i = 0; i < b.size * b.size; i++) {
    if (!b.covered[i] || b.faceNames[b.face[i]] !== face) continue;
    const d = Math.hypot(
      b.position[i * 3] - p[0],
      b.position[i * 3 + 1] - p[1],
      b.position[i * 3 + 2] - p[2],
    );
    if (d < best) {
      best = d;
      bi = i;
    }
  }
  return bi;
};

test("decals in the document: kept when their face survives a geometry change, lost and kept when it is gone", async () => {
  let doc = hardDoc("decaldoc", BLOCK_STEPS);
  doc = setUnwrap(doc, { density: 2000 }, { occlusion: false }).doc;
  doc = addLayers(doc, [
    {
      id: "plate",
      kind: "decal",
      colour: "#101010",
      decal: {
        face: "blk:base.left",
        text: "LOT 42",
        height_mm: 5,
        box: { colour: "#e8e0c8" },
      },
    },
    {
      id: "onboss",
      kind: "decal",
      colour: "#ff2020",
      decal: { face: "bs:top", symbol: "ring", size_mm: [8, 8] },
    },
  ]).doc;
  const cache = new SurfaceCache();
  const r1 = evaluateSurface(doc, await meshOf(doc, "fin"), {}, cache);
  assert.deepEqual(r1.maps.applied, ["plate", "onboss"]);
  assert.match(r1.reply, /decals: 2 placed/);
  assert.match(
    r1.reply,
    /plate on blk:base\.left: text "LOT 42" in a label box, [\d.]+ x [\d.]+ mm, cap 5 mm = 10 texels at 2000 texels\/m/,
  );
  // the base colour (what the textured sheets and the UV sheet draw) carries the label
  const i = texelAt(r1, "blk:base.left", [0, 0.025, 0.06]);
  const c = [...r1.maps.baseColor.slice(i * 4, i * 4 + 3)];
  assert.ok(
    c.every((v) => v < 40) || (c[0] > 200 && c[2] > 170),
    `label or its box at the centre: ${c}`,
  );
  // the boss goes: its decal is lost and named, the label stays
  doc = patchOps(doc, [{ id: "fin", inputs: ["pk2"] }]).doc;
  doc = removeOps(doc, ["bs"]).doc;
  const r2 = evaluateSurface(doc, await meshOf(doc, "fin"), {}, cache);
  assert.deepEqual(r2.maps.applied, ["plate"]);
  assert.match(
    r2.reply,
    /^surface: 1 layer LOST after the geometry change, kept in the document: onboss \(decal "onboss" is NOT PLACED: face "bs:top" is gone .*no face of "bs" lies within 5 mm of its old place/,
  );
  // patched like any layer
  doc = patchLayers(doc, [
    {
      id: "plate",
      set: {
        decal: {
          face: "blk:base.left",
          text: "LOT 43",
          height_mm: 5,
        },
      },
    },
  ]).doc;
  const r3 = evaluateSurface(doc, await meshOf(doc, "fin"), {}, cache);
  assert.match(r3.reply, /text "LOT 43"/);
});

test("a region of a reference picture as a decal: cut by an outline through the guide's camera, its cast taken out, sheets only unless exported", async () => {
  const dir = mkdtempSync(join(tmpdir(), "picdecal-"));
  try {
    let doc = hardDoc("picdecal", BLOCK_STEPS);
    const mesh = await meshOf(doc, "fin");
    // a top-view picture of the block with a magenta mark on its top face
    const cam = {
      view: "top" as const,
      mpp: 0.0002,
      origin_px: [400, 400] as [number, number],
    };
    const MARK: V3 = [0.012, 0.05, 0.04];
    const pic = truthPicture(
      mesh,
      {
        colour: {
          blk: [120, 120, 120],
          pk: [120, 120, 120],
          pk2: [120, 120, 120],
          bs: [120, 120, 120],
          fin: [120, 120, 120],
        },
        paint: (X) =>
          Math.hypot(X[0] - MARK[0], X[2] - MARK[2]) < 0.004 && X[1] > 0.0499
            ? [200, 40, 200]
            : undefined,
      },
      cam,
      800,
      800,
      [0, 1, 0],
    );
    const file = join(dir, "top.png");
    writeFileSync(file, encodePNG(800, 800, pic.data));
    doc = setUnwrap(doc, { density: 2000 }, { occlusion: false }).doc;
    doc = guide(doc, [
      { id: "top", picture: file, camera: cam, strength: 0 },
    ]).doc;
    const c = projectToPicture(cam, MARK)!;
    const box: [number, number][] = [
      [c[0] - 30, c[1] - 30],
      [c[0] + 30, c[1] - 30],
      [c[0] + 30, c[1] + 30],
      [c[0] - 30, c[1] + 30],
    ];
    doc = addLayers(doc, [
      {
        id: "logo",
        kind: "decal",
        decal: {
          face: "blk:base.top",
          picture: { guide: "top", outline_px: box },
        },
      },
    ]).doc;
    const cache = new SurfaceCache();
    const r = evaluateSurface(doc, mesh, {}, cache);
    assert.match(
      r.reply,
      /logo on blk:base\.top: a region of picture "top" \(12\.0 x 12\.0 mm, picture content: sheets only\)/,
    );
    assert.match(r.reply, /picture content: on sheets only/);
    const i = texelAt(r, "blk:base.top", MARK);
    const sheet = [...r.sheetColor.slice(i * 4, i * 4 + 3)];
    const maps = [...r.maps.baseColor.slice(i * 4, i * 4 + 3)];
    const ov = r.maps.sheetOverlay;
    let n = 0;
    if (ov) for (let k = 3; k < ov.length; k += 4) if (ov[k]) n++;
    assert.ok(
      sheet[0] > 150 && sheet[1] < 90 && sheet[2] > 150,
      `sheet ${sheet} overlay ${n} ${ov ? [...ov.slice(i * 4, i * 4 + 4)] : "none"} ${r.reply}`,
    );
    assert.ok(
      Math.abs(maps[0] - maps[1]) < 5,
      `the exported map has no picture: ${maps}`,
    );
    // outside the mark, inside the outline: the picture's grey
    const j = texelAt(r, "blk:base.top", [MARK[0] + 0.005, 0.05, MARK[2]]);
    const g = [...r.sheetColor.slice(j * 4, j * 4 + 3)];
    assert.ok(
      Math.abs(g[0] - g[1]) < 12 && g[0] > 80,
      `grey round the mark ${g}`,
    );
    // exported when stated
    doc = patchLayers(doc, [
      {
        id: "logo",
        set: {
          decal: {
            face: "blk:base.top",
            picture: { guide: "top", outline_px: box, export: true },
          },
        },
      },
    ]).doc;
    const r2 = evaluateSurface(doc, mesh, {}, cache);
    const m2 = [...r2.maps.baseColor.slice(i * 4, i * 4 + 3)];
    assert.ok(m2[0] > 150 && m2[1] < 90, `exported ${m2}`);
    assert.match(r2.reply, /picture content: EXPORTED/);
    // with no face and no point: it lands where its own outline points, on the face hit
    doc = patchLayers(doc, [
      {
        id: "logo",
        set: { decal: { picture: { guide: "top", outline_px: box } } },
      },
    ]).doc;
    const r3 = evaluateSurface(doc, mesh, {}, cache);
    assert.match(r3.reply, /logo on blk:base\.top: a region of picture "top"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

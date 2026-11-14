// The picture as a guide: a rendered picture of the block's coloured truth is projected through its
// camera onto the texels it sees (hidden and grazing ones left out), laid over the base colour at a
// stated strength, sampled into a palette per body with its evidence, turned into assignments, and
// read for its key light.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake } from "../../../src/core3d/surface/bake.ts";
import {
  fitLight,
  lookCameraOf,
  paletteAssignments,
  paletteTable,
  projectGuide,
  projectToPicture,
  samplePalette,
  withGuide,
} from "../../../src/core3d/surface/guide.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import {
  assignPalette,
  evaluateSurface,
  guide,
  readGuides,
  setUnwrap,
  SurfaceCache,
  unguide,
} from "../../../src/core3d/surface/statements.ts";
import { encodePNG } from "../../../src/base/png.js";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { block } from "./solids.ts";
import { lookAt, truthPicture } from "./truthpic.ts";

type V3 = [number, number, number];
const { mesh, doc: blockDoc } = await block();
const layout = unwrap(mesh, { density: 2500 });
const maps = bake(mesh, layout, { occlusion: { rays: 16 } });
const W = 360,
  H = 270;
const TRUE: Record<string, V3> = {
  blk: [70, 92, 140],
  pk: [60, 150, 70],
  pk2: [210, 120, 40],
  bs: [190, 60, 50],
};
const LIGHT: V3 = [0.3, 1, 0.45];
const camA = lookAt([0.2, 0.14, 0.08], [0, 0.02, 0], 420, W, H);
const camB = lookAt([-0.15, 0.17, -0.13], [0, 0.02, 0], 420, W, H);
// the finish's corner patches belong to the block
const OWN = new Map([["fin", "blk"]]);
const truth = { colour: TRUE, finish: { bs: "metal" as const } };
const picA = truthPicture(mesh, truth, camA, W, H, LIGHT, OWN);
const picB = truthPicture(mesh, truth, camB, W, H, LIGHT, OWN);
const gA = projectGuide(mesh, maps, picA, { basis: camA });
const gB = projectGuide(mesh, maps, picB, { basis: camB });

test("the guide covers only the texels the camera sees, with the picture's colour", () => {
  assert.ok(gA.seen > 2000, `seen ${gA.seen}`);
  assert.ok(gA.hidden > 0, "some texels are behind another part");
  // a texel of the bottom face is never seen from above
  let bottomSeen = 0,
    agree = 0,
    checked = 0;
  for (let i = 0; i < maps.size * maps.size; i++) {
    if (!maps.covered[i]) continue;
    const name = maps.faceNames[maps.face[i]];
    if (name === "blk:base.bottom" && gA.weight[i] > 0) bottomSeen++;
    if (gA.weight[i] > 0.9 && checked < 400 && i % 7 === 0) {
      // the picture pixel hit by the camera ray is the same face (or a neighbour within a pixel)
      const X: V3 = [
        maps.position[i * 3],
        maps.position[i * 3 + 1],
        maps.position[i * 3 + 2],
      ];
      const p = projectToPicture({ basis: camA }, X)!;
      const t = picA.hit[Math.floor(p[1]) * W + Math.floor(p[0])];
      checked++;
      if (t >= 0 && mesh.region[t] === maps.face[i]) agree++;
    }
  }
  assert.equal(bottomSeen, 0);
  assert.ok(agree / checked > 0.9, `${agree} of ${checked} on the same face`);
});

test("the guide over the base colour at a stated strength; zero leaves the base colour", () => {
  const base = compose(mesh, layout, maps, [], {}).baseColor;
  const none = withGuide(base, [gA], 0);
  assert.deepEqual([...none], [...base]);
  const half = withGuide(base, [gA, gB], 0.5);
  let changed = 0;
  for (let i = 0; i < base.length / 4; i++)
    if (half[i * 4] !== base[i * 4]) changed++;
  assert.ok(changed > 2000);
  assert.throws(
    () => withGuide(base, [gA], 1.5),
    /strength 1.5 must be 0 to 1/,
  );
});

test("the palette per body from two pictures is near the true colours, with its evidence", () => {
  const light = fitLight(maps, [gA, gB], OWN, mesh);
  const rows = samplePalette(maps, [gA, gB], { owners: OWN, light, mesh });
  const table = paletteTable(rows);
  assert.match(table, /^palette: 4 rows/);
  assert.match(table, /body \| colour \| class/);
  for (const r of rows) {
    const t = TRUE[r.name];
    const c = [1, 3, 5].map((k) => parseInt(r.colour.slice(k, k + 2), 16));
    // with the light taken out: within 20 of the truth per channel (metal, darker and with its
    // tinted highlight, within 70)
    const tol = r.name === "bs" ? 70 : 20;
    for (let k = 0; k < 3; k++)
      assert.ok(
        Math.abs(c[k] - t[k]) < tol,
        `${r.name} ${r.colour} vs ${t}\n${table}`,
      );
    assert.ok(r.evidence.texels > 30 && !r.weak, r.name);
  }
  const cls = Object.fromEntries(rows.map((r) => [r.name, r.class]));
  assert.equal(cls.bs, "metal", table);
  // no texel of the block is at the key's mirror angle in either picture: its finish is "not seen"
  assert.equal(cls.blk, "not seen", table);
  // the rows, whole or edited, as assignments
  const edited = rows.map((r) =>
    r.name === "pk2" ? { ...r, colour: "#ff0000" } : r,
  );
  const as = paletteAssignments(edited);
  assert.equal(as.length, 4);
  const mats = compose(
    mesh,
    layout,
    maps,
    [],
    { owners: OWN },
    {},
    { assign: as },
  );
  assert.equal(mats.bare.length, 0);
  const pk2 = [...Array(maps.size * maps.size).keys()].find(
    (i) => maps.covered[i] && maps.faceNames[maps.face[i]] === "pk2:floor",
  )!;
  assert.deepEqual(
    [...mats.baseColor.slice(pk2 * 4, pk2 * 4 + 3)],
    [255, 0, 0],
  );
});

test("the key light fitted from the pictures points near the true light", () => {
  const fit = fitLight(maps, [gA, gB], OWN, mesh);
  const L = Math.hypot(...LIGHT);
  const cos =
    (fit.key[0] * LIGHT[0] + fit.key[1] * LIGHT[1] + fit.key[2] * LIGHT[2]) / L;
  const deg = (Math.acos(Math.min(1, cos)) * 180) / Math.PI;
  assert.ok(deg < 15, `off by ${deg.toFixed(1)} degrees`);
  assert.ok(fit.explained > 0.5, `explained ${fit.explained}`);
  // the picture's ambient share is 0.4
  assert.ok(Math.abs(fit.ambient - 0.4) <= 0.1, `ambient ${fit.ambient}`);
});

test("a picture camera as the look service's camera keeps the picture's projection", () => {
  const c = lookCameraOf(camA, W, H, 0.2);
  // the camera matrix's last column is the position; the view direction is -z
  assert.deepEqual(c.position, camA.P);
  assert.ok(
    Math.abs(c.fov - (2 * Math.atan(H / 2 / 420) * 180) / Math.PI) < 1e-9,
  );
  // a point through the projection lands on the same pixel
  const X: V3 = [0.01, 0.03, -0.02];
  const p = projectToPicture({ basis: camA }, X)!;
  const v = [X[0] - camA.P[0], X[1] - camA.P[1], X[2] - camA.P[2]];
  const cx = v[0] * camA.r[0] + v[1] * camA.r[1] + v[2] * camA.r[2];
  const cy = v[0] * camA.u[0] + v[1] * camA.u[1] + v[2] * camA.u[2];
  const cz = -(v[0] * camA.f[0] + v[1] * camA.f[1] + v[2] * camA.f[2]);
  const pr = c.projection;
  const clip = [0, 1, 2, 3].map(
    (k) => pr[k] * cx + pr[4 + k] * cy + pr[8 + k] * cz + pr[12 + k],
  );
  const ndc = [clip[0] / clip[3], clip[1] / clip[3]];
  const px = [((ndc[0] + 1) / 2) * W, ((1 - ndc[1]) / 2) * H];
  assert.ok(Math.hypot(px[0] - p[0], px[1] - p[1]) < 1e-6, `${px} vs ${p}`);
});

test("guides in the document: shown on sheets at their strength, not exported unless asked; read into a light and a palette, assigned", () => {
  const dir = mkdtempSync(join(tmpdir(), "guide-"));
  try {
    const file = join(dir, "a.png");
    writeFileSync(file, encodePNG(W, H, picA.data));
    let doc = setUnwrap(
      blockDoc!,
      { density: 2500 },
      { occlusion: { rays: 16 } },
    ).doc;
    doc = guide(doc, [
      { id: "a", picture: file, camera: { basis: camA }, strength: 0.6 },
    ]).doc;
    const cache = new SurfaceCache();
    const r = evaluateSurface(doc, mesh, {}, cache);
    assert.match(
      r.reply,
      /guides: a \(\d+ texels seen, \d+ hidden behind parts, strength 0.6, sheets only\)/,
    );
    const plain = compose(mesh, r.layout, r.bake, [], {}).baseColor;
    assert.deepEqual(
      [...r.maps.baseColor],
      [...plain],
      "the exported base colour has no guide",
    );
    assert.notDeepEqual([...r.sheetColor], [...plain], "the sheet shows it");
    // the palette, whole, assigned: every body gets a material
    const read = readGuides(r, doc, mesh);
    assert.match(read.text, /^picture a: neutral PROPOSED: .* key toward \[/);
    assert.match(read.text, /palette: \d+ rows/);
    const d2 = assignPalette(doc, read.rows).doc;
    const r2 = evaluateSurface(d2, mesh, {}, cache);
    assert.match(
      r2.reply,
      new RegExp(`materials: ${read.rows.length} assigned`),
    );
    // exported when asked
    const d3 = guide(doc, [
      {
        id: "a",
        picture: file,
        camera: { basis: camA },
        strength: 1,
        export: true,
      },
    ]).doc;
    const r3 = evaluateSurface(d3, mesh, {}, cache);
    assert.match(r3.reply, /EXPORTED into the base colour/);
    assert.notDeepEqual([...r3.maps.baseColor], [...plain]);
    assert.equal(
      evaluateSurface(unguide(d3, ["a"]).doc, mesh, {}, cache).guides.length,
      0,
    );
    assert.throws(
      () => guide(doc, [{ id: "b", picture: file, strength: 2 }]),
      /strength 2 must be 0 to 1/,
    );
    assert.throws(
      () =>
        evaluateSurface(
          guide(doc, [{ id: "b", picture: file }]).doc,
          mesh,
          {},
          cache,
        ),
      /not a reference picture; a picture file needs camera/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

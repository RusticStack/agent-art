// Colours and light together: a generated solid of five materials lit by one low spot light (long
// hard shadows, glossy highlights, a red mat's bounce). The colours route with contrast "fit"
// proposes the hard key look (one key, almost no soft light, an exposure), solves the base colours
// under it, and brings our steps between direction groups within 8 levels rms of the picture's;
// each base value within 12 levels of the truth (one exposure factor taken out).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assign,
  evaluateSurface,
  setUnwrap,
  surfaceOf,
  SurfaceCache,
} from "../../../src/core3d/surface/statements.ts";
import {
  lookOfSurface,
  valuesFromLook,
} from "../../../src/core3d/surface/values.ts";
import { aim, five } from "./lookpic.ts";
import { spotPicture } from "./spotpic.ts";

type V3 = [number, number, number];
const TRUE: Record<string, V3> = {
  deck: [92, 98, 104],
  tower: [176, 64, 48],
  crate: [52, 110, 70],
  pipe: [180, 182, 186],
  fin: [40, 42, 46],
};
const W = 720;
const H = 520;
const cam = aim([0.16, 0.15, 0.2], [0, 0.015, 0], 820, W, H);
const lum = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const rgb = (h: string) =>
  [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
const lin = (v8: number) => {
  const c = v8 / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const srgb = (l: number) =>
  255 *
  (l <= 0.0031308 ? l * 12.92 : 1.055 * Math.min(1, l) ** (1 / 2.4) - 0.055);

test("hard key: the spot-lit solid's steps within 8 levels rms, base values within 12, the look written as hard_key", async () => {
  const { mesh, doc: d0 } = await five();
  const pic = spotPicture(
    mesh,
    { colour: TRUE, spot: [0.3, 0.2, 0.16], at: [0, 0.01, 0], cone: 30 },
    cam,
    W,
    H,
  );
  let doc = setUnwrap(d0, { density: 2500 }, { occlusion: false }).doc;
  doc = assign(
    doc,
    Object.keys(TRUE).map((b) => ({
      id: `m_${b}`,
      material: { colour: "#808080", roughness: 0.6, metallic: 0.5 },
      body: b,
    })),
  ).doc;
  const r = evaluateSurface(doc, mesh, {}, new SurfaceCache());
  const v = valuesFromLook(doc, mesh, r, {
    picture: pic,
    camera: { basis: cam },
    mask: pic.mask,
    occlusion: 0,
    solve: "colours",
    look: { dir: [0.12, 0.09, 0.08] },
    contrast: "fit",
    apply: true,
  });
  console.log(v.text);
  const C = v.colours!;
  assert.ok(C.hardKey, "the hard key is searched with contrast fit");
  assert.equal(C.hardKey!.used, true, JSON.stringify(C.stepError));
  assert.ok(
    C.stepError.used <= 8,
    `steps ${C.stepError.used} levels rms (stated light ${C.stepError.now}, contrast ${C.stepError.proposed})`,
  );
  assert.match(v.text, /HARD KEY look proposed and used/);
  assert.match(
    v.text,
    /^values per material and direction group, picture against ours: [\d.]+ levels rms before, [\d.]+ after/m,
  );
  // base values: one exposure factor taken out (between 0.5 and 2), each within 12 levels
  const ratios = v.materials
    .map((m) => lin(lum(rgb(m.base))) / lin(lum(TRUE[m.ids[0].slice(2)])))
    .sort((a, b) => a - b);
  const exposure = ratios[ratios.length >> 1];
  assert.ok(exposure > 0.5 && exposure < 2, `exposure ${exposure}`);
  for (const m of v.materials) {
    const want = TRUE[m.ids[0].slice(2)];
    const wantV = srgb(exposure * lin(lum(want)));
    const dv = Math.abs(lum(rgb(m.base)) - wantV);
    assert.ok(
      dv <= 12,
      `${m.name}: ${m.base} value ${lum(rgb(m.base)).toFixed(0)} against ${wantV.toFixed(0)} (truth ${lum(want).toFixed(0)}, exposure ${exposure.toFixed(2)})`,
    );
  }
  // written: the look is the hard key preset with its numbers, and sheets take it
  const look = surfaceOf(v.doc!).look as Record<string, unknown>;
  assert.equal(look.preset, "hard_key");
  assert.equal(look.key, 3);
  assert.equal(look.top, 0);
  assert.equal(lookOfSurface(v.doc!).preset, "hard_key");
  // hard_key: false keeps the stated light's contrasts only
  const off = valuesFromLook(doc, mesh, r, {
    picture: pic,
    camera: { basis: cam },
    mask: pic.mask,
    occlusion: 0,
    solve: "colours",
    look: { dir: [0.12, 0.09, 0.08] },
    contrast: "fit",
    hard_key: false,
  });
  assert.equal(off.colours!.hardKey, undefined);
  assert.ok(off.colours!.stepError.used > C.stepError.used);
});

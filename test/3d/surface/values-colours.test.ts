// Colours when the light cannot be solved: a generated solid of five materials lit by one low spot
// light with glossy highlights, long cast shadows and a red mat that bounces. Our studio cannot
// reproduce that light (the light fit explains little), so the call keeps the stated light and
// sets each material's base colour from the picture's median value per direction group: base
// values within 12 levels, hues not tinted by the mat (the tint shared by all materials is
// measured and divided out), the value steps reported and a contrast proposed.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assign,
  evaluateSurface,
  setUnwrap,
  surfaceOf,
  SurfaceCache,
} from "../../../src/core3d/surface/statements.ts";
import { valuesFromLook } from "../../../src/core3d/surface/values.ts";
import {
  contrastLight,
  contrastLook,
} from "../../../src/core3d/surface/colours.ts";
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

async function setUp() {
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
  return { mesh, doc, r, pic };
}

test("colours only: a spot-lit picture with highlights and a red mat; base values within 12 levels, hues not tinted", async () => {
  const { mesh, doc, r, pic } = await setUp();
  const v = valuesFromLook(doc, mesh, r, {
    picture: pic,
    camera: { basis: cam },
    mask: pic.mask,
    occlusion: 0,
    solve: "colours",
    // the key's direction stated roughly (from the right and low, as the picture's shadows show)
    look: { dir: [0.12, 0.09, 0.08] },
    contrast: "fit",
    apply: true,
  });
  console.log(v.text);
  assert.equal(v.route, "colours");
  // the contrast taken is the one that brings our steps nearest the picture's
  assert.equal(v.colours!.contrast, v.colours!.proposed);
  assert.ok(
    v.colours!.stepError.used < v.colours!.stepError.now,
    JSON.stringify(v.colours!.stepError),
  );
  assert.ok(
    v.colours!.contrast > 1,
    "a spot-lit picture asks for more key against the soft light",
  );
  assert.match(v.text, /^values from the look picture by COLOURS ONLY \(asked/);
  assert.match(v.text, /WRITTEN/);
  // A picture lit unlike the studio fixes the materials' values against each other, not its
  // exposure: one factor common to all (the picture's exposure under our light, between 0.5 and 2)
  // is taken out, then each base value is within 12 levels of the truth
  const lin = (v8: number) => {
    const c = v8 / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const srgb = (l: number) =>
    255 *
    (l <= 0.0031308 ? l * 12.92 : 1.055 * Math.min(1, l) ** (1 / 2.4) - 0.055);
  const ratios = v.materials
    .map((m) => lin(lum(rgb(m.base))) / lin(lum(TRUE[m.ids[0].slice(2)])))
    .sort((a, b) => a - b);
  const exposure = ratios[ratios.length >> 1];
  assert.ok(exposure > 0.5 && exposure < 2, `exposure ${exposure}`);
  for (const m of v.materials) {
    const want = TRUE[m.ids[0].slice(2)];
    const got = rgb(m.base);
    const wantV = srgb(exposure * lin(lum(want)));
    const dv = Math.abs(lum(got) - wantV);
    assert.ok(
      dv <= 12,
      `${m.name}: ${m.base} value ${lum(got).toFixed(0)} against ${wantV.toFixed(0)} (truth ${lum(want).toFixed(0)} at exposure ${exposure.toFixed(2)})`,
    );
    // hue: each channel's share of the value as the truth's (a red tint would lift R on the greys)
    const share = (c: number[]) => c.map((x) => x / Math.max(1, lum(c)));
    const sg = share(got),
      sw = share(want);
    const worst = Math.max(...sg.map((x, c) => Math.abs(x - sw[c])));
    assert.ok(
      worst <= 0.12,
      `${m.name}: hue ${m.base} against ${want} (${worst.toFixed(2)})`,
    );
    assert.equal(m.metallicNew, 0);
  }
  // the bounce was found as a tint on the faces turned from the light and the mat, and divided out
  const red = v.colours!.tints.find((t) => t.factor[0] > 1.03);
  assert.ok(red, `tints ${JSON.stringify(v.colours!.tints)}`);
  assert.match(v.text, /^tint common to all materials .*R \+\d+ %/m);
  // the steps are reported and a contrast proposed that brings them nearer
  assert.match(
    v.text,
    /^value steps between direction groups: ours off the picture's by \d+ levels rms at the stated light; contrast [\d.]+ /m,
  );
  // written: colours into the assignments, metallic 0, the light at that contrast into the look
  const s = surfaceOf(v.doc!);
  const deck = s.assign!.find((a) => a.id === "m_deck")!;
  assert.equal(
    (deck.material as { colour: string }).colour,
    v.materials.find((m) => m.ids.includes("m_deck"))!.base,
  );
  assert.equal((s.look as { key: number }).key, v.look.key);
  // the stated light alone: the steps are reported, the contrast proposed, nothing tinted
  const stated = valuesFromLook(doc, mesh, r, {
    picture: pic,
    camera: { basis: cam },
    mask: pic.mask,
    occlusion: 0,
    solve: "colours",
    look: { dir: [0.12, 0.09, 0.08] },
  });
  assert.equal(stated.colours!.contrast, 1);
  assert.match(stated.text, /pass contrast: [\d.]+ \(or "fit"\) to use it/);
  assert.equal(stated.doc, undefined);
});

test("colours: the fallback when the light fit is under least; a contrast stated or fitted; few samples keep their colour", async () => {
  const { mesh, doc, r, pic } = await setUp();
  const v = valuesFromLook(doc, mesh, r, {
    picture: pic,
    camera: { basis: cam },
    mask: pic.mask,
    occlusion: 0,
    least: 0.999,
    contrast: "fit",
    min_samples: 4000,
  });
  assert.equal(v.route, "colours");
  assert.match(
    v.text,
    /COLOURS ONLY \(the light fit explains \d+ %, under 100 %/,
  );
  assert.equal(v.colours!.contrast, v.colours!.proposed);
  assert.ok(v.colours!.kept.length > 0, "a material with few samples is named");
  assert.match(v.text, /^kept \(under 4000 samples, colour as stated\): /m);
  const kept = v.materials.find((m) => v.colours!.kept[0].startsWith(m.name))!;
  assert.equal(kept.base, kept.colour);
  // contrast 2 doubles key over the soft light; 1 gives the light back; within the sheet's 0..3
  const L = {
    key: 1.7,
    top: 0.9,
    ambient: 0.5,
    fill: 0.22,
    rim: 0.15,
    environment: 0.45,
  };
  const c2 = contrastLight(L, 2);
  assert.ok(Math.abs(c2.key / c2.ambient / (L.key / L.ambient) - 2) < 0.02);
  assert.deepEqual(contrastLook(L, 1), L);
  const c9 = contrastLight(L, 9);
  assert.ok(
    c9.key! <= 3 &&
      Math.abs(c9.key! / c9.ambient! / (L.key / L.ambient) - 9) < 0.1,
  );
});

// Values and light from a look picture: a generated solid of five materials rendered in the
// studio's light model under a light the call does not know, on a striped mat in front of a
// coloured backdrop, with a marking only the picture has. The call recovers each base colour and
// the light's direction, states what it left out, and writes them as statements.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addLayers,
  assign,
  evaluateSurface,
  setUnwrap,
  surfaceOf,
  SurfaceCache,
} from "../../../src/core3d/surface/statements.ts";
import {
  dirGroup,
  lookOfSurface,
  studioValue,
  valuesFromLook,
} from "../../../src/core3d/surface/values.ts";
import { aim, five, lookPicture } from "./lookpic.ts";

type V3 = [number, number, number];
const TRUE: Record<string, V3> = {
  deck: [92, 98, 104],
  tower: [176, 64, 48],
  crate: [52, 110, 70],
  pipe: [180, 182, 186],
  fin: [40, 42, 46],
};
// the hidden light: from the right (the preset's key is from the left), lower; little fill, more
// ambient, less from above
const HIDDEN = {
  dir: [0.6, 0.62, 0.42] as V3,
  key: 1.7,
  top: 0.35,
  ambient: 0.95,
  fill: 0.08,
};
const W = 720,
  H = 520;
const cam = aim([0.16, 0.15, 0.2], [0, 0.015, 0], 820, W, H);
const angle = (a: V3, b: V3) => {
  const l = Math.hypot(...a) * Math.hypot(...b);
  return (
    (Math.acos(Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / l)) *
      180) /
    Math.PI
  );
};

test("values from a look picture: base colours and the light recovered, markings left out, statements written", async () => {
  const { mesh, doc: d0 } = await five();
  const pic = lookPicture(
    mesh,
    {
      colour: TRUE,
      look: HIDDEN,
      // a white band on the deck's top that only the picture has (a marking)
      paint: (X, region) =>
        region.startsWith("deck") &&
        X[1] > 0.0099 &&
        Math.abs(X[2] - 0.03) < 0.004
          ? [235, 235, 230]
          : undefined,
    },
    cam,
    W,
    H,
  );
  let doc = setUnwrap(d0, { density: 2500 }, { occlusion: false }).doc;
  // stated by eye: every colour off, the deck as bare metal (the near-black of a metal in a plain studio)
  doc = assign(
    doc,
    [
      {
        id: "m_deck",
        material: { colour: "#4c5158", roughness: 0.4, metallic: 0.8 },
        body: "deck",
      },
      { id: "m_tower", material: "paint", body: "tower" },
      {
        id: "m_crate",
        material: { colour: "#204028", roughness: 0.7 },
        body: "crate",
      },
      {
        id: "m_pipe",
        material: { colour: "#707070", roughness: 0.5 },
        body: "pipe",
      },
      { id: "m_fin", material: "polymer_matte", body: "fin" },
    ],
    { paint: { colour: "#802020", roughness: 0.6 } },
  ).doc;
  // our own marking on the tower's front: its texels are left out
  doc = addLayers(doc, [
    {
      id: "mark",
      kind: "decal",
      colour: "#f0f0f0",
      decal: { face: "tower:b.bottom", text: "MK", height_mm: 12 },
    },
  ] as never).doc;
  const r = evaluateSurface(doc, mesh, {}, new SurfaceCache());
  const t0 = performance.now();
  const v = valuesFromLook(doc, mesh, r, {
    picture: pic,
    camera: { basis: cam },
    occlusion: 0,
    apply: true,
  });
  const ms = performance.now() - t0;
  console.log(v.text);
  // the light: within 6 degrees of the hidden key, its parts near the hidden ones
  const err = angle(v.look.dir as V3, HIDDEN.dir);
  assert.ok(err < 5, `key ${v.look.dir} is ${err.toFixed(1)} degrees off`);
  assert.ok(v.dirSpread < 5, `direction good to ${v.dirSpread} degrees`);
  assert.ok(
    Math.abs(v.look.ambient! - HIDDEN.ambient) < 0.15,
    `ambient ${v.look.ambient}`,
  );
  assert.ok(Math.abs(v.look.top! - HIDDEN.top) < 0.2, `top ${v.look.top}`);
  // the colours: within 8 levels per channel of the truth
  for (const m of v.materials) {
    const body = m.ids[0].slice(2);
    const want = TRUE[body];
    const got = [1, 3, 5].map((k) => parseInt(m.base.slice(k, k + 2), 16));
    const worst = Math.max(...got.map((g, c) => Math.abs(g - want[c])));
    assert.ok(
      worst <= 8,
      `${m.name}: ${m.base} against ${want} (${worst} levels)`,
    );
  }
  // per group: the picture's value and ours after agree within 6 levels; ours before was off
  const deck = v.materials.find((m) => m.ids.includes("m_deck"))!;
  const top = deck.groups.find((g) => g.group === "up")!;
  assert.ok(
    Math.abs(top.picture - top.fit) <= 6,
    `deck up: picture ${top.picture}, fit ${top.fit}`,
  );
  assert.ok(
    top.picture - top.ours > 20,
    `deck up: picture ${top.picture}, ours before ${top.ours}`,
  );
  assert.ok(v.explained > 0.9, `explained ${v.explained}`);
  // the markings: ours left out by colour, the picture's band as outliers; nothing unexplained over the step
  assert.match(v.text, /left out: \d+ texels under markings/);
  assert.ok(!/MK|mark/.test(v.unexplained.join(" ")), v.unexplained.join("; "));
  // statements: the look and the colours written
  const s = surfaceOf(v.doc!);
  assert.deepEqual((s.look as { dir: V3 }).dir, v.look.dir);
  const deckA = s.assign!.find((a) => a.id === "m_deck")!;
  assert.equal((deckA.material as { colour: string }).colour, deck.base);
  assert.equal((deckA.material as { metallic: number }).metallic, 0);
  // a named material keeps its name as the base it comes from
  assert.equal(
    (s.assign!.find((a) => a.id === "m_tower")!.material as { from: string })
      .from,
    "paint",
  );
  assert.equal(lookOfSurface(v.doc!).preset, "flat_studio");
  assert.ok(ms < 60000, `${ms.toFixed(0)} ms`);
});

test("values: a material whose faces disagree is named (two materials or a gradient)", async () => {
  const { mesh, doc: d0 } = await five();
  // the crate's top is painted much lighter in the picture than its sides: one material in the
  // statements, two in the picture
  const pic = lookPicture(
    mesh,
    {
      colour: TRUE,
      look: HIDDEN,
      paint: (_X, region) =>
        region === "crate:b.end" ? [200, 220, 205] : undefined,
    },
    cam,
    W,
    H,
  );
  let doc = setUnwrap(d0, { density: 2500 }, { occlusion: false }).doc;
  doc = assign(
    doc,
    Object.keys(TRUE).map((b) => ({
      id: `m_${b}`,
      material: { colour: "#808080" },
      body: b,
    })),
  ).doc;
  const r = evaluateSurface(doc, mesh, {}, new SurfaceCache());
  const v = valuesFromLook(doc, mesh, r, {
    picture: pic,
    camera: { basis: cam },
    occlusion: 0,
  });
  assert.match(
    v.unexplained.join("; "),
    /m_crate: \d+ faces? off the fit by more than 14 \(crate:b\.end picture \d+, fit \d+.*probably two materials, or a gradient/,
  );
  assert.equal(v.doc, undefined);
  // a picture the camera does not match (noise where the faces should be): nothing is written
  let s = 7;
  const noise = new Uint8ClampedArray(W * H * 4).map((_, i) =>
    i % 4 === 3 ? 255 : ((s = (s * 1103515245 + 12345) >>> 0) >>> 16) & 255,
  );
  const bad = valuesFromLook(doc, mesh, r, {
    picture: { width: W, height: H, data: noise },
    camera: { basis: cam },
    occlusion: 0,
    apply: true,
  });
  assert.equal(bad.doc, undefined);
  assert.match(bad.text, /NOT written: the fit explains \d+ %, under 50 %/);
});

test("values: the light model agrees with groups and the value of a stated colour", () => {
  assert.equal(dirGroup([0, 1, 0], [0, 1, 0], [-1, 1, 1]), "up");
  assert.equal(dirGroup([0, -1, 0], [0, 1, 0], [-1, 1, 1]), "under");
  assert.equal(dirGroup([-1, 0, 0], [0, 1, 0], [-1, 1, 1]), "toward");
  assert.equal(dirGroup([1, 0, 0], [0, 1, 0], [-1, 1, 1]), "away");
  const top = studioValue("#5c6268", [0, 1, 0]);
  const under = studioValue("#5c6268", [0, -1, 0]);
  assert.ok(top > under + 30, `top ${top} under ${under}`);
});

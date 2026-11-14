// Values from a look picture through a camera that is good but not perfect (0.15 degrees and 1.5 px off,
// about 3.5 px at the model), lit unlike the studio: clipped highlights and a coloured bounce from the backdrop on
// the faces low in the picture. Samples are taken only where our face and the picture agree (inside
// the subject mask, away from its border and the picture's own edges); colours by robust fit. The
// reply counts per material the samples used and left out, and its time.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assign,
  evaluateSurface,
  setUnwrap,
  SurfaceCache,
} from "../../../src/core3d/surface/statements.ts";
import { valuesFromLook } from "../../../src/core3d/surface/values.ts";
import { triRender } from "../../../src/core3d/ref/lookcam.ts";
import { aim, five, lookPicture } from "./lookpic.ts";

type V3 = [number, number, number];
const TRUE: Record<string, V3> = {
  deck: [92, 98, 104],
  tower: [176, 64, 48],
  crate: [52, 110, 70],
  pipe: [180, 182, 186],
  fin: [40, 42, 46],
};
const HIDDEN = {
  dir: [0.6, 0.62, 0.42] as V3,
  key: 1.7,
  top: 0.35,
  ambient: 0.95,
  fill: 0.08,
};
const W = 720;
const H = 520;
const cam = aim([0.16, 0.15, 0.2], [0, 0.015, 0], 820, W, H);
// the camera the call gets: turned 0.15 degrees and moved 1.5 px (about 3.5 px at the model)
const turn = (v: V3, a: number): V3 => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
};
const off = {
  ...cam,
  r: turn(cam.r, 0.15 * (Math.PI / 180)),
  u: turn(cam.u, 0.15 * (Math.PI / 180)),
  f: turn(cam.f, 0.15 * (Math.PI / 180)),
  cx: cam.cx + 1.5,
};

test("values through a camera a little off, picture lit unlike the studio: colours within 10 levels; counts and time stated", async () => {
  const { mesh, doc: d0 } = await five();
  const pic = lookPicture(mesh, { colour: TRUE, look: HIDDEN }, cam, W, H);
  // the subject mask (from the true render), then highlights and a coloured bounce
  const R = triRender(
    { positions: mesh.positions, indices: mesh.triangles },
    cam,
    W,
    H,
  );
  const mask = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) mask[i] = R.tri[i] >= 0 ? 255 : 0;
  const d = pic.data as Uint8ClampedArray | Uint8Array;
  let seed = 3;
  const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
  for (let k = 0; k < 40; k++) {
    const x0 = Math.floor(rnd() * W);
    const y0 = Math.floor(rnd() * H);
    for (let y = y0 - 3; y <= y0 + 3; y++)
      for (let x = x0 - 3; x <= x0 + 3; x++)
        if (
          x >= 0 &&
          y >= 0 &&
          x < W &&
          y < H &&
          mask[y * W + x] &&
          (x - x0) ** 2 + (y - y0) ** 2 <= 9
        )
          for (let c = 0; c < 3; c++) d[4 * (y * W + x) + c] = 255;
  }
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!mask[i] || y < H * 0.6 || process.env.NOBOUNCE) continue;
      // a red bounce growing toward the bottom of the picture
      const k = ((y - H * 0.6) / (H * 0.4)) * 0.25;
      d[4 * i] = Math.min(255, d[4 * i] * (1 + k));
      d[4 * i + 1] = d[4 * i + 1] * (1 - k * 0.3);
    }
  let doc = setUnwrap(d0, { density: 2500 }, { occlusion: false }).doc;
  doc = assign(
    doc,
    ["deck", "tower", "crate", "pipe", "fin"].map((b) => ({
      id: `m_${b}`,
      material: { colour: "#808080", roughness: 0.6 },
      body: b,
    })),
    {},
  ).doc;
  const r = evaluateSurface(doc, mesh, {}, new SurfaceCache());
  const t0 = performance.now();
  const v = valuesFromLook(doc, mesh, r, {
    picture: pic,
    camera: { basis: process.env.EXACT ? cam : off },
    mask,
    occlusion: 0,
  });
  const ms = performance.now() - t0;
  console.log(v.text);
  for (const m of v.materials) {
    const want = TRUE[m.ids[0].slice(2)];
    const got = [1, 3, 5].map((k) => parseInt(m.base.slice(k, k + 2), 16));
    const worst = Math.max(...got.map((g, c) => Math.abs(g - want[c])));
    assert.ok(
      worst <= 10,
      `${m.name}: ${m.base} against ${want} (${worst} levels)`,
    );
    assert.ok(
      m.used > 0 && m.rejected > 0,
      `${m.name}: used ${m.used}, left out ${m.rejected}`,
    );
  }
  assert.match(v.text, /\(\d+ used, \d+ left out\)/);
  assert.match(v.text, /\d+ clipped highlights/);
  assert.match(v.text, /near the picture's own strong edges/);
  assert.match(v.text, /^robust: .*; time .*sampling \d/m);
  // the time is stated, not asserted: wall time depends on the machine's load (about 17 s alone)
  console.log(`values call: ${(ms / 1000).toFixed(1)} s`);
});

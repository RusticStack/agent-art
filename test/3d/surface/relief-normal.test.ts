// Relief to a normal map: raised and engraved lettering becomes a tangent-space normal map at a
// stated edge width (the slope is depth over width), the studio draws that map (lit on the side the
// key comes from for raised letters, the far wall for engraved ones) and draws it the same at two
// tile sizes, since it is no longer a bump per screen pixel.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { decodePNG } from "../../../src/base/png.js";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import type { Sheet } from "../../../src/core3d/look/sheet.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { texturedMesh } from "../../../src/core3d/surface/look.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block } from "./solids.ts";

type V3 = [number, number, number];
const studio = new Studio();
after(() => studio.close());

const FACE = "#9a9ca0";
async function run(effect: "raised" | "engraved", depth: number, edge: number) {
  const { mesh } = await block();
  const l = unwrap(mesh, { size: 1024 });
  const b = bake(mesh, l, { occlusion: false });
  const layers: LayerSpec[] = [
    { id: "all", kind: "fill", colour: FACE },
    {
      id: "bar",
      kind: "decal",
      colour: FACE,
      decal: {
        face: "blk:base.top",
        text: "I",
        height_mm: 14,
        letters: { weight: "heavy" },
        at: { point: [0, 0.05, 0.042] },
        effect,
        depth_mm: depth,
        contrast: "keep",
      },
    } as LayerSpec,
  ];
  const f = compose(mesh, l, b, layers, {}, { relief_edge_mm: edge });
  return { f, mesh, l };
}

const lumOf = (s: Sheet) => {
  const d = decodePNG(Buffer.from(s.png));
  const t = s.tiles[0];
  const lum = new Float32Array(t.w * t.h);
  for (let y = 0; y < t.h; y++)
    for (let x = 0; x < t.w; x++) {
      const i = ((t.y + y) * d.width + t.x + x) * 4;
      lum[y * t.w + x] =
        0.2126 * d.data[i] + 0.7152 * d.data[i + 1] + 0.0722 * d.data[i + 2];
    }
  return { lum, w: t.w, h: t.h };
};

/** The relief's own light: the picture with the normal map less the one without, brighter and darker parts' mean x (in tile widths) and the peak. */
async function relief(r: Awaited<ReturnType<typeof run>>, dir: V3, tile = 700) {
  const tm = texturedMesh(r.mesh, r.l, r.f);
  const opts = {
    mode: "textured" as const,
    tile,
    edges: false,
    views: ["top"],
    look: { preset: "flat_studio" as const, dir, contact: 0 },
  };
  const a = lumOf(await studio.sheet(tm, opts));
  const p = lumOf(
    await studio.sheet(
      {
        ...tm,
        texture: { ...tm.texture!, normal: undefined, height: undefined },
      },
      opts,
    ),
  );
  let bx = 0,
    by = 0,
    bn = 0,
    dx = 0,
    dy = 0,
    dn = 0,
    peak = 0;
  for (let i = 0; i < a.lum.length; i++) {
    const d = a.lum[i] - p.lum[i];
    peak = Math.max(peak, Math.abs(d));
    if (d > 4) {
      bx += i % a.w;
      by += Math.floor(i / a.w);
      bn++;
    } else if (d < -4) {
      dx += i % a.w;
      dy += Math.floor(i / a.w);
      dn++;
    }
  }
  return {
    bright: bx / bn / a.w,
    dark: dx / dn / a.w,
    brightY: by / bn / a.h,
    darkY: dy / dn / a.h,
    peak,
    n: bn + dn,
    plain: p,
  };
}

test("relief to normal: the slope is depth over the stated edge; the map is flat off the letters", async () => {
  const r = await run("raised", 0.4, 0.8);
  assert.ok(r.f.normal, "no normal map");
  const line = r.f.effects.find((s) => s.startsWith("relief as a normal map"));
  assert.ok(line, r.f.effects.join("\n"));
  const m = line!.match(
    /depth up to ([\d.]+) mm, edges ([\d.]+) mm wide.*steepest (\d+) degrees/,
  )!;
  assert.equal(+m[1], 0.4);
  assert.equal(+m[2], 0.8);
  const want = (Math.atan(0.4 / 0.8) * 180) / Math.PI;
  assert.ok(
    Math.abs(+m[3] - want) < 7,
    `steepest ${m[3]} degrees, want about ${want.toFixed(0)}`,
  );
  // a narrower edge is steeper
  const sharp = await run("raised", 0.4, 0.4);
  const s = +sharp.f.effects
    .find((x) => x.startsWith("relief as a normal map"))!
    .match(/steepest (\d+) degrees/)![1];
  assert.ok(s > +m[3] + 8, `edge 0.4 mm: ${s}, edge 0.8 mm: ${m[3]}`);
  // flat (128, 128, 255) everywhere but at the letter's edges
  const N = r.f.normal!;
  let tilted = 0;
  for (let i = 0; i < N.length / 4; i++)
    if (Math.abs(N[i * 4] - 128) > 2 || Math.abs(N[i * 4 + 1] - 128) > 2)
      tilted++;
  assert.ok(tilted > 50 && tilted < 20000, `${tilted} tilted texels`);
  // no relief: no map
  const { mesh } = await block();
  const l = unwrap(mesh, { size: 256 });
  const flat = compose(mesh, l, bake(mesh, l, { occlusion: false }), [
    { id: "all", kind: "fill", colour: FACE },
  ]);
  assert.equal(flat.normal, null);
});

test("relief to normal: lit toward the key, engraved the other way round, the same at two tile sizes", async () => {
  const el = (30 * Math.PI) / 180;
  const fromRight: V3 = [Math.cos(el), Math.sin(el), 0];
  const fromLeft: V3 = [-Math.cos(el), Math.sin(el), 0];
  const up = await run("raised", 0.4, 0.8);
  const down = await run("engraved", 0.4, 0.8);
  const a = await relief(up, fromRight);
  const b = await relief(up, fromLeft);
  const c = await relief(down, fromRight);
  assert.ok(a.n > 100, `relief shows on ${a.n} pixels`);
  // the key from +x is on the right of the view from above (the mat shadow falls to the left):
  // a raised letter's lit wall is its right one, an engraved cut's lit wall its left one
  assert.ok(a.bright > a.dark, `raised, key right: ${JSON.stringify(a)}`);
  assert.ok(b.bright < b.dark, `raised, key left: ${JSON.stringify(b)}`);
  assert.ok(c.bright < c.dark, `engraved, key right: ${JSON.stringify(c)}`);
  // the other axis of the map (up and down the view): the key from +z and from -z swap the walls
  const e = await relief(up, [0, Math.sin(el), Math.cos(el)]);
  const f = await relief(up, [0, Math.sin(el), -Math.cos(el)]);
  const show = (r: typeof e) => JSON.stringify({ ...r, plain: undefined });
  assert.ok(
    (e.brightY - e.darkY) * (f.brightY - f.darkY) < 0 &&
      Math.abs(e.brightY - e.darkY) > 0.003,
    `key +z ${show(e)}, key -z ${show(f)}`,
  );
  // and the right way round: the lit wall is on the side away from the block's own shadow (the
  // mat darker under one key than under the other)
  let sy = 0,
    sn = 0;
  const P = e.plain;
  for (let i = 0; i < P.lum.length; i++) {
    const d = P.lum[i] - f.plain.lum[i];
    if (Math.abs(d) > 20) {
      sy += Math.sign(-d) * Math.floor(i / P.w);
      sn += 1;
    }
  }
  // sy > 0: key +z's shadow lies lower in the view than key -z's
  assert.ok(sn > 100, `shadows differ on ${sn} pixels`);
  let sx = 0;
  for (let i = 0; i < a.plain.lum.length; i++) {
    const d = a.plain.lum[i] - b.plain.lum[i];
    if (Math.abs(d) > 20) sx += Math.sign(-d) * (i % a.plain.w);
  }
  assert.ok(sx < 0, `key from +x: its shadow is not on the left (${sx})`);
  assert.ok(
    (e.brightY - e.darkY) * sy < 0,
    `key +z: lit wall ${(e.brightY - e.darkY).toFixed(4)}, shadow side ${sy}`,
  );
  // drawn from the map, not per screen pixel: the same peak at twice the tile
  const big = await relief(up, fromRight, 1400);
  assert.ok(
    Math.abs(big.peak - a.peak) < a.peak * 0.25,
    `peak ${a.peak.toFixed(1)} at 700, ${big.peak.toFixed(1)} at 1400`,
  );
});

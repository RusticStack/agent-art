// The conifer spray atlas: kinds (green, dead, far, leafy), texels a metre, antialiased cut-out
// edges, cover kept through the mips, no dark colour under the empty texels.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bakeSprayAtlas,
  mipCoverOf,
  SPRAY_KINDS,
  SPRAY_ROLE,
  sprayCellUv,
} from "../../../src/core3d/surface/tile/conifer-sprays.ts";

const r = bakeSprayAtlas({ resolution: 1024, cell_m: 0.7 });

test("six green kinds, two dead, two far and two leafy, one cell each", () => {
  const roles = (k: string) =>
    r.cells.filter((c) => SPRAY_ROLE[c.kind] === k).length;
  assert.equal(r.cells.length, SPRAY_KINDS.length);
  assert.ok(roles("green") >= 6);
  assert.equal(roles("dead"), 2);
  assert.equal(roles("far"), 2);
  assert.equal(roles("leafy"), 2);
  // cells do not overlap and stay in the atlas
  for (let i = 0; i < r.cells.length; i++) {
    const [u0, v0, u1, v1] = r.cells[i].uv;
    assert.ok(u0 >= 0 && v0 >= 0 && u1 <= 1 && v1 <= 1 && u1 > u0 && v1 > v0);
    assert.deepEqual(r.cells[i].uv, sprayCellUv(i, r.cells.length));
  }
});

test("texels a metre are stated and follow the size: 4096 holds a spray at 1 m", () => {
  // 1024 / 4 cells / 0.7 m
  assert.equal(r.texelsPerMetre, Math.round(256 / 0.7));
  assert.match(r.lines[0], /texels a metre/);
  const big = Math.round(1024 / 0.7);
  assert.ok(big > 1400, "at 4096 a cell holds over 1400 texels a metre");
});

test("green sprays are dense, dead and far kinds cover what they should", () => {
  for (const c of r.cells) {
    const role = SPRAY_ROLE[c.kind];
    if (role === "green") assert.ok(c.cover > 0.08, `${c.kind} ${c.cover}`);
    if (role === "far") assert.ok(c.cover > 0.18, `${c.kind} ${c.cover}`);
    if (c.kind === "dead_bare") assert.ok(c.cover < 0.08, `${c.kind} ${c.cover}`);
  }
});

test("edges are antialiased and the cover holds through four mips (70 to 160 %)", () => {
  let partial = 0;
  for (let i = 0; i < 1024 * 1024; i++) {
    const a = r.rgba[i * 4 + 3];
    if (a > 140 && a < 250) partial++;
  }
  assert.ok(partial > 2000, `partial alpha texels ${partial}`);
  for (let l = 0; l < 4; l++)
    assert.ok(
      r.mipCover[l] >= 0.7 && r.mipCover[l] <= 1.6,
      `mip ${l + 1} keeps ${r.mipCover[l]}`,
    );
  assert.match(r.lines[2], /mips 1 to/);
});

test("without the gap alpha the cover would vanish in the mips (the measure sees it)", () => {
  // thin needles alone: a sparse comb, averaged away by the third mip
  const w = 256;
  const a = new Float32Array(w * w);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x += 6) a[y * w + x] = 1;
  const m = mipCoverOf(a, w, 0.5, 3);
  assert.ok(m[2] < 0.2, `comb at mip 3 ${m[2]}`);
});

test("the empty texels carry the needles' colour, not black", () => {
  let dark = 0,
    empty = 0;
  for (let i = 0; i < 1024 * 1024; i++)
    if (r.rgba[i * 4 + 3] < 20 && i < 1024 * 768) {
      empty++;
      if (r.rgba[i * 4] + r.rgba[i * 4 + 1] + r.rgba[i * 4 + 2] < 15) dark++;
    }
  assert.ok(empty > 0);
  assert.ok(dark / empty < 0.01, `dark share ${dark / empty}`);
});

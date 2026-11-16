// The key's shadow on the mat respects a cut-out: a standing card whose texture is solid on one
// half and cut away (alpha 0) on the other casts a shadow only from the solid half.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { decodePNG } from "../../../src/base/png.js";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import type { Mesh } from "../../../src/core3d/look/mesh.ts";
import { encodePng } from "../../../src/core3d/surface/tile/png.ts";

const studio = new Studio();
after(() => studio.close());

// a 64 x 64 texture: opaque grey on the left half (u < 0.5), cut away on the right
const N = 64;
const rgba = new Uint8Array(N * N * 4);
for (let y = 0; y < N; y++)
  for (let x = 0; x < N; x++) {
    const i = (y * N + x) * 4;
    rgba[i] = rgba[i + 1] = rgba[i + 2] = 150;
    rgba[i + 3] = x < N / 2 ? 255 : 0;
  }
const png = encodePng(N, N, 4, rgba);

/** A standing card 0.3 m wide and tall in the x-y plane. */
const card = (cutout: boolean): Mesh => {
  const q = [
    [-0.15, 0, 0, 0, 1],
    [0.15, 0, 0, 1, 1],
    [0.15, 0.3, 0, 1, 0],
    [-0.15, 0.3, 0, 0, 0],
  ];
  const pos: number[] = [],
    uv: number[] = [],
    nrm: number[] = [],
    idx: number[] = [];
  for (const k of [0, 1, 2, 0, 2, 3]) {
    idx.push(pos.length / 3);
    pos.push(q[k][0], q[k][1], q[k][2]);
    nrm.push(0, 0, 1);
    uv.push(q[k][3], q[k][4]);
  }
  return {
    positions: new Float32Array(pos),
    indices: new Uint32Array(idx),
    normals: new Float32Array(nrm),
    texture: {
      uv: new Float32Array(uv),
      baseColor: png,
      ...(cutout ? { alphaTest: 0.5 } : {}),
    },
  };
};

const halves = async (cutout: boolean) => {
  const el = (45 * Math.PI) / 180;
  const s = await studio.sheet(card(cutout), {
    mode: "textured",
    views: ["top"],
    tile: 700,
    edges: false,
    look: {
      preset: "flat_studio",
      dir: [0, Math.sin(el), Math.cos(el)],
      top: 0,
      contact: 0,
    },
  } as never);
  const d = decodePNG(Buffer.from(s.png));
  const t = s.tiles[0];
  let left = 0,
    right = 0;
  for (let y = 0; y < t.h; y++)
    for (let x = 0; x < t.w; x++) {
      const i = ((t.y + y) * d.width + t.x + x) * 4;
      const l =
        0.2126 * d.data[i] + 0.7152 * d.data[i + 1] + 0.0722 * d.data[i + 2];
      if (x < t.w / 2 - 4) left += l;
      else if (x > t.w / 2 + 4) right += l;
    }
  const n = (t.w / 2 - 4) * t.h;
  return { left: left / n, right: right / n };
};

test("mat shadow: a cut-out card casts its shadow only from its solid half", async () => {
  const whole = await halves(false);
  const cut = await halves(true);
  // without the cut-out both halves cast the same shadow
  assert.ok(
    Math.abs(whole.left - whole.right) < 1,
    `whole card: ${whole.left.toFixed(1)} against ${whole.right.toFixed(1)}`,
  );
  // with it, the cut-away half leaves its side of the mat lighter
  assert.ok(
    Math.abs(cut.left - cut.right) > 2,
    `cut-out card: ${cut.left.toFixed(1)} against ${cut.right.toFixed(1)}`,
  );
});

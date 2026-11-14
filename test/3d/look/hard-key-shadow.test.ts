// The hard key's shadows on a generated block (60 mm wide, 50 mm high, a pocket 8 mm deep on top):
// one hard-edged cast shadow on the mat as long as the key's elevation says (50 mm / tan), edges
// within 2 px from 10 to 90 percent at a 700 px tile, the pocket wall's shadow on the pocket floor
// (self shadow) as sharp, no acne on the lit top at a 15 degree key, and the shadow starts at the
// block's foot (no gap: no peter-panning).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { decodePNG } from "../../../src/base/png.js";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import type { Sheet } from "../../../src/core3d/look/sheet.ts";
import { greyBlock } from "./greyblock.ts";

const studio = new Studio();
after(() => studio.close());
const MAT = "#3a6ea8"; // blue, so the grey block and the mat part by hue

function tile(s: Sheet) {
  const d = decodePNG(Buffer.from(s.png));
  const t = s.tiles[0];
  const lum = new Float32Array(t.w * t.h);
  const grey = new Uint8Array(t.w * t.h);
  for (let y = 0; y < t.h; y++)
    for (let x = 0; x < t.w; x++) {
      const i = ((t.y + y) * d.width + t.x + x) * 4;
      const [r, g, b] = [d.data[i], d.data[i + 1], d.data[i + 2]];
      lum[y * t.w + x] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      // the block is grey (blue about red); the mat, lit or in shadow, is blue
      grey[y * t.w + x] = b - r < 10 ? 1 : 0;
    }
  return { lum, grey, w: t.w, h: t.h, mpp: t.mpp! };
}

/** 10 to 90 percent width (px) of the step round index i of a profile, levels taken 4 to 8 px out. */
function edgeWidth(p: number[], i: number) {
  const side = (a: number, b: number) => {
    const v = p.slice(Math.max(0, a), Math.max(0, b)).sort((x, y) => x - y);
    return v[v.length >> 1];
  };
  const hiL = side(i - 8, i - 3),
    hiR = side(i + 4, i + 9);
  const [hi, lo] = hiL > hiR ? [hiL, hiR] : [hiR, hiL];
  const at = (f: number) => {
    const lv = lo + f * (hi - lo);
    for (let x = i - 8; x < i + 8; x++) {
      const a = p[x],
        b = p[x + 1];
      if ((a - lv) * (b - lv) <= 0 && a !== b) return x + (lv - a) / (b - a);
    }
    return NaN;
  };
  return { width: Math.abs(at(0.9) - at(0.1)), hi, lo };
}

async function shot(el: number) {
  const tm = await greyBlock("#9a9ca0");
  const r = (el * Math.PI) / 180;
  return tile(
    await studio.sheet(tm, {
      mode: "textured",
      views: ["top"],
      tile: 700,
      edges: false,
      look: {
        preset: "hard_key",
        dir: [Math.cos(r), Math.sin(r), 0],
        ground: MAT,
        contact: 0,
      },
    }),
  );
}

test("hard key shadows: on the mat as long as the elevation says, sharp, from the block's foot; self shadow sharp; no acne at 15 degrees", async () => {
  for (const el of [50, 15]) {
    const t = await shot(el);
    // the block's outline: grey columns of the middle row
    const yc = Math.round(t.h / 2);
    let x0 = -1,
      x1 = -1;
    for (let x = 0; x < t.w; x++)
      if (t.grey[yc * t.w + x]) {
        if (x0 < 0) x0 = x;
        x1 = x;
      }
    assert.ok(x0 > 0 && x1 > x0, `${el}: block found ${x0}..${x1}`);
    const row = Array.from(t.lum.slice(yc * t.w, (yc + 1) * t.w));
    // the mat shadow's far edge: the strongest drop left of the block
    let fi = -1,
      fg = 0;
    for (let x = 4; x < x0 - 4; x++)
      if (row[x - 1] - row[x + 1] > fg) {
        fg = row[x - 1] - row[x + 1];
        fi = x;
      }
    const e = edgeWidth(row, fi);
    const len = (x0 - fi) * t.mpp * 1000;
    const want = 50 / Math.tan((el * Math.PI) / 180);
    console.log(
      `key ${el} deg: mat shadow ${len.toFixed(1)} mm (want ${want.toFixed(1)}), edge ${e.width.toFixed(2)} px (mat ${e.hi.toFixed(0)}, shadow ${e.lo.toFixed(0)})`,
    );
    assert.ok(
      Math.abs(len / want - 1) < 0.04,
      `${el}: length ${len} against ${want}`,
    );
    assert.ok(e.width <= 2, `${el}: mat shadow edge ${e.width.toFixed(2)} px`);
    assert.ok(
      Math.abs(len / want - 1) < 0.04,
      `${el}: length ${len} against ${want}`,
    );
    assert.ok(e.width <= 2, `${el}: mat shadow edge ${e.width.toFixed(2)} px`);
    assert.ok(e.hi - e.lo > 60, `${el}: a dark shadow (${e.hi} / ${e.lo})`);
    // no gap at the block's foot: the mat 1 to 2 px off the block's shadowed side is in shadow
    for (const dx of [1, 2])
      assert.ok(
        row[x0 - dx] < (e.hi + e.lo) / 2,
        `${el}: the mat ${dx} px from the block is ${row[x0 - dx]} (lit ${e.hi})`,
      );
    // the top face away from the pocket and the bevels: one value (no acne stripes)
    const mm = (v: number) => Math.round(v / 1000 / t.mpp);
    const cx = Math.round((x0 + x1) / 2);
    const vals: number[] = [];
    for (let y = yc - mm(40); y < yc + mm(40); y++)
      for (let x = x0 + mm(4); x < x1 - mm(4); x++) {
        if (Math.abs(x - cx) < mm(19) && Math.abs(y - yc) < mm(14)) continue;
        vals.push(t.lum[y * t.w + x]);
      }
    vals.sort((a, b) => a - b);
    const m = vals[vals.length >> 1];
    const off = vals.filter((v) => Math.abs(v - m) > 8).length / vals.length;
    console.log(
      `key ${el} deg: lit top ${m.toFixed(0)}, ${(off * 100).toFixed(2)} % of ${vals.length} px off by more than 8`,
    );
    assert.ok(
      off < 0.005,
      `${el}: acne on the lit top (${(off * 100).toFixed(2)} %)`,
    );
    if (el === 50) {
      // the pocket wall's shadow on its floor, 7 mm off the middle row (clear of the boss)
      const y = yc + mm(7);
      const pr = Array.from(t.lum.slice(y * t.w, (y + 1) * t.w));
      let si = -1,
        sg = 0;
      for (let x = cx + mm(2); x < cx + mm(14); x++)
        if (pr[x - 1] - pr[x + 1] > sg) {
          sg = pr[x - 1] - pr[x + 1];
          si = x;
        }
      const s = edgeWidth(pr, si);
      const band = (cx + mm(15) - si) * t.mpp * 1000;
      console.log(
        `self shadow in the pocket: starts ${band.toFixed(1)} mm from the far wall (want ${(6.5 / Math.tan((el * Math.PI) / 180)).toFixed(1)}), edge ${s.width.toFixed(2)} px (${s.hi.toFixed(0)} / ${s.lo.toFixed(0)})`,
      );
      assert.ok(s.width <= 2, `self shadow edge ${s.width.toFixed(2)} px`);
      assert.ok(s.hi - s.lo > 60, `self shadow dark (${s.hi} / ${s.lo})`);
      const wantBand = 6.5 / Math.tan((el * Math.PI) / 180); // the wall less its 1.5 mm chamfer
      assert.ok(
        Math.abs(band - wantBand) < 1,
        `self shadow ${band} mm, want ${wantBand}`,
      );
    }
  }
});

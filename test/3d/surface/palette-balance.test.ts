// A palette one can trust: two pictures of the same coloured block under different light (one with
// a strong teal cast and darker, one neutral) are read each on its own, with its own white balance
// and light, never pooled. The reply states per picture the neutral and the cast it removed; a
// body seen in both gets both readings and the difference; a near-black body is flagged dark; a
// body no picture sees at the key's mirror angle gets the class "not seen", not "matte".
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodePNG } from "../../../src/base/png.js";
import { bake } from "../../../src/core3d/surface/bake.ts";
import {
  balanceGuide,
  projectGuide,
  samplePalette,
} from "../../../src/core3d/surface/guide.ts";
import {
  evaluateSurface,
  guide,
  readGuides,
  setUnwrap,
  SurfaceCache,
} from "../../../src/core3d/surface/statements.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block } from "./solids.ts";
import { lookAt, truthPicture } from "./truthpic.ts";

type V3 = [number, number, number];
const { mesh, doc: blockDoc } = await block();
const W = 360,
  H = 270;
const TRUE: Record<string, V3> = {
  blk: [120, 124, 130],
  pk: [26, 24, 24],
  pk2: [150, 40, 36],
  bs: [190, 150, 60],
};
const LIGHT: V3 = [0.3, 1, 0.45];
const OWN = new Map([["fin", "blk"]]);
const camA = lookAt([0.14, 0.2, 0.1], [0, 0.02, 0], 420, W, H);
const camB = lookAt([-0.06, 0.2, 0.16], [0, 0.02, 0], 420, W, H);
const truth = { colour: TRUE };
/** A picture under a coloured light: every pixel (background too) times a gain per channel, in linear light. */
function cast(data: Uint8ClampedArray, gain: V3): Uint8ClampedArray {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const srgb = (l: number) =>
    255 *
    (l <= 0.0031308 ? l * 12.92 : 1.055 * Math.min(1, l) ** (1 / 2.4) - 0.055);
  const out = data.slice();
  for (let i = 0; i < out.length; i += 4)
    for (let c = 0; c < 3; c++) out[i + c] = srgb(lin(data[i + c]) * gain[c]);
  return out;
}
const TEAL: V3 = [0.45, 0.8, 0.85];
const picA = truthPicture(mesh, truth, camA, W, H, LIGHT, OWN);
const picB = truthPicture(mesh, truth, camB, W, H, LIGHT, OWN);
const tealA = { width: W, height: H, data: cast(picA.data, TEAL) };
const rgb = (h: string) =>
  [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));

test("the white balance of a picture: proposed from its grey border, the cast named and removed", () => {
  const layout = unwrap(mesh, { density: 2000 });
  const b = bake(mesh, layout, { occlusion: false });
  const g = projectGuide(mesh, b, tealA, { basis: camA });
  const bal = balanceGuide(g, b)!;
  assert.ok(bal.proposed);
  assert.match(bal.from, /border/);
  assert.match(bal.cast, /^teal \d+ %$/);
  // the gains turn the seen border grey
  const lin = (v: number) => ((v / 255 + 0.055) / 1.055) ** 2.4;
  const n = bal.seen.map((v, c) => lin(v) * bal.gains[c]);
  assert.ok(Math.max(...n) - Math.min(...n) < 0.01, `${n}`);
  // a stated neutral wins: the block's body as seen, with its true grey (exposure set too)
  const stated = balanceGuide(g, b, { body: "blk", value: "#787c82" }, OWN)!;
  assert.equal(stated.proposed, false);
  assert.match(stated.from, /body "blk"/);
  // a coloured picture border is not proposed as neutral
  const red = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let i = 0; i < W * H; i++) red[i * 4 + 1] = red[i * 4 + 2] = 30;
  const gr = projectGuide(
    mesh,
    b,
    { width: W, height: H, data: red },
    {
      basis: camA,
    },
  );
  assert.equal(balanceGuide(gr, b), null);
});

test("two pictures under different light are read each on its own: both readings, the difference, dark and not-seen flags", () => {
  const dir = mkdtempSync(join(tmpdir(), "balance-"));
  try {
    const fa = join(dir, "a.png"),
      fb = join(dir, "b.png");
    writeFileSync(fa, encodePNG(W, H, tealA.data));
    writeFileSync(fb, encodePNG(W, H, picB.data));
    let doc = setUnwrap(
      blockDoc!,
      { density: 2500 },
      { occlusion: { rays: 16 } },
    ).doc;
    doc = guide(doc, [
      { id: "teal", picture: fa, camera: { basis: camA } },
      { id: "plain", picture: fb, camera: { basis: camB } },
    ]).doc;
    const r = evaluateSurface(doc, mesh, {}, new SurfaceCache());
    // the floor is stated: colours darker than 0.15 brightness are flagged
    const read = readGuides(r, doc, mesh, "region", { floor: 0.15 });
    const text = read.text;
    // per picture: the neutral it used and the cast it removed
    assert.match(
      text,
      /picture teal: neutral PROPOSED: the picture's border.*cast removed: teal \d+ %/,
    );
    assert.match(text, /picture plain: neutral PROPOSED: .*cast removed: none/);
    const own = (name: string) => {
      const op = name.split(":")[0];
      return OWN.get(op) ?? op;
    };
    for (const row of read.rows) {
      if (row.weak) continue;
      const t = TRUE[own(row.name)];
      const c = rgb(row.colour);
      const err = Math.max(...c.map((v, k) => Math.abs(v - t[k])));
      // the level after the light is taken out is the light fit's (about 20 high on this block)
      if (row.evidence.texels > 2000)
        assert.ok(err <= 30, `${row.name} ${row.colour} vs ${t}\n${text}`);
      // seen in both pictures: both readings and the difference
      if (row.readings!.length === 2) {
        // after each picture's own balance and exposure, the two readings agree
        assert.ok(
          row.spread! <= 20,
          `${row.name} spread ${row.spread}\n${text}`,
        );
        assert.ok(
          text.includes(`${row.name} | ${row.colour} |`) &&
            new RegExp(
              `teal #[0-9a-f]{6} \\(\\d+, [a-z ]+\\); plain #[0-9a-f]{6}`,
            ).test(text),
          text,
        );
      }
    }
    assert.ok(read.rows.some((x) => x.readings!.length === 2));
    assert.match(
      text,
      /picture teal: exposure x\d\.\d\d to match picture plain/,
    );
    // the near-black pocket is flagged, the others are not
    const pk = read.rows.filter((x) => own(x.name) === "pk" && !x.weak);
    assert.ok(pk.length > 0 && pk.every((x) => x.dark), text);
    assert.match(text, /pk:[^|]* \|.*dark: check by eye/);
    assert.ok(
      read.rows.filter((x) => own(x.name) === "pk2").every((x) => !x.dark),
    );
    // no highlight and no texel at the key's mirror angle: "not seen", never "matte"
    // (per picture; the merged class is matte only when a picture saw the mirror angle)
    for (const row of read.rows) {
      const cs = row.readings!.map((x) => x.class);
      if (row.class === "matte") assert.ok(cs.includes("matte"), row.name);
      if (cs.every((c) => c === "not seen"))
        assert.equal(row.class, "not seen", row.name);
    }
    for (const p of ["teal", "plain"]) {
      const g = r.guides[r.guideIds.indexOf(p)];
      const rows = samplePalette(r.bake, [g], {
        by: "region",
        light: read.lights[p],
        mesh,
      });
      for (const row of rows)
        if (row.evidence.rise < 0.45)
          assert.equal(
            row.class,
            row.evidence.mirror >= Math.max(5, row.evidence.texels * 0.01)
              ? "matte"
              : "not seen",
            `${p} ${row.name}`,
          );
    }
    assert.ok(
      read.rows.some((x) => x.class === "not seen"),
      text,
    );
    // pooled, as before: the cast leaks into the colour (the old reading)
    const pooledBlk = rgb(
      readGuides(
        r,
        guide(doc, [
          { id: "teal", picture: fa, camera: { basis: camA }, neutral: "none" },
        ]).doc,
        mesh,
        "region",
      ).rows.find((x) => x.name === "blk:base.top")!.colour,
    );
    const fixedBlk = rgb(
      read.rows.find((x) => x.name === "blk:base.top")!.colour,
    );
    const errOf = (c: number[]) =>
      Math.max(...c.map((v, k) => Math.abs(v - TRUE.blk[k])));
    assert.ok(
      errOf(fixedBlk) < errOf(pooledBlk),
      `balanced ${fixedBlk} vs unbalanced ${pooledBlk}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

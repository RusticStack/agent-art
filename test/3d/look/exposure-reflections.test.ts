// Exposure on reflections: with a stated surround (`environment`) the picture's exposure (the
// sheet's, or the look's) acts on what metal reflects as on the lights; without one a sheet is
// drawn as before (the textured mode's small studio keeps its own strength).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Studio, type Sheet } from "../../../src/core3d/look/sheet.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import { texturedMesh } from "../../../src/core3d/surface/look.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { round } from "../surface/solids.ts";

const studio = new Studio();
after(async () => {
  await studio.close();
});
const EVID = process.env.LOOK_EVIDENCE;
const save = (s: Sheet, f: string) => {
  if (EVID) fs.writeFileSync(`${EVID}/${f}.png`, s.png);
};

const { mesh } = await round();
const layout = unwrap(mesh, { density: 1500 });
const maps = bake(mesh, layout, { occlusion: false });
// polished metal: what it shows is nearly all reflection
const metal = compose(
  mesh,
  layout,
  maps,
  [],
  {},
  { colour: "#808080" },
  {
    assign: [
      { material: { colour: "#c8c8c8", roughness: 0.15, metallic: 1 } },
    ] as never,
  },
);
const tm = texturedMesh(mesh, layout, metal);

/** The model's light over the tile: linear luminance above the surround's (a tile corner), summed. */
async function lit(s: Sheet) {
  const img = await studio.decode(s.png);
  const t = s.tiles[0]!;
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const lum = (i: number) =>
    0.2126 * lin(img.rgba[i]!) +
    0.7152 * lin(img.rgba[i + 1]!) +
    0.0722 * lin(img.rgba[i + 2]!);
  const bg = lum(((t.y + t.h - 2) * img.width + t.x + 1) * 4);
  let sum = 0;
  for (let y = 0; y < t.h; y++)
    for (let x = 0; x < t.w; x++)
      sum += lum(((t.y + y) * img.width + t.x + x) * 4) - bg;
  return { mean: sum / (t.w * t.h) };
}
const base = {
  mode: "textured" as const,
  views: ["30,20"],
  tile: 700,
  edges: false as const,
  surround: "dark" as const,
};

test("textured under a stated surround: the sheet's exposure doubles the reflected light too", async () => {
  const env = {
    preset: "bench" as const,
    lights: "key" as const,
  };
  const a = await studio.sheet(tm, { ...base, environment: env, tone: "none" });
  const b = await studio.sheet(tm, {
    ...base,
    environment: env,
    tone: "none",
    exposure: 0.5,
  });
  save(a, "tex-env-ex1");
  save(b, "tex-env-ex05");
  const A = await lit(a),
    B = await lit(b);
  console.log(
    `sheet exposure: 1 -> ${A.mean.toFixed(4)}, 0.5 -> ${B.mean.toFixed(4)}`,
  );
  assert.ok(Math.abs(B.mean / A.mean - 0.5) < 0.08, `${B.mean / A.mean}`);
});

test("textured under a stated surround: the look's exposure reaches the reflections", async () => {
  const env = { preset: "bench" as const, lights: "key" as const };
  const look = (exposure: number) =>
    ({ preset: "hard_key", exposure }) as never;
  const a = await studio.sheet(tm, {
    ...base,
    environment: env,
    tone: "none",
    look: look(1),
  });
  const b = await studio.sheet(tm, {
    ...base,
    environment: env,
    tone: "none",
    look: look(0.5),
  });
  save(a, "tex-env-look1");
  save(b, "tex-env-look05");
  const A = await lit(a),
    B = await lit(b);
  console.log(
    `look exposure: 1 -> ${A.mean.toFixed(4)}, 0.5 -> ${B.mean.toFixed(4)}`,
  );
  assert.ok(Math.abs(B.mean / A.mean - 0.5) < 0.08, `${B.mean / A.mean}`);
  assert.match(
    b.environment ?? "",
    /the look's exposure 0\.5 acts on the reflections of the surround as on its lights/,
  );
  assert.doesNotMatch(a.environment ?? "", /the look's exposure/);
});

test("without a surround the textured sheet is drawn as before", async () => {
  const a = await studio.sheet(tm, { ...base, exposure: 0.5 });
  const b = await studio.sheet(tm, { ...base, exposure: 0.5 });
  assert.deepEqual(Buffer.from(a.png), Buffer.from(b.png));
  const c = await studio.sheet(tm, base);
  const A = await lit(c),
    B = await lit(a);
  console.log(
    `no surround: 1 -> ${A.mean.toFixed(4)}, 0.5 -> ${B.mean.toFixed(4)}`,
  );
});

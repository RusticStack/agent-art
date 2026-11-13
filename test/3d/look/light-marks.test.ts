// Look service: key light, facet tones, numbered marks, faults on their triangles, speed.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import {
  Studio,
  resolveKey,
  sheetLine,
} from "../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../src/core3d/look/mesh.ts";
import type { Mesh } from "../../../src/core3d/look/mesh.ts";
import { placeFaults } from "../../../src/core3d/look/faults.ts";
import { checkMesh as kernelCheck } from "../../../src/core3d/kernel/mesh/validity.ts";
import { makeMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { box, facetedSphere } from "./solids.ts";
import { modelPixels, tones } from "./pixels.ts";
import type { Img } from "./pixels.ts";

let studio: Studio;
before(async () => {
  studio = new Studio();
});
after(async () => {
  await studio.close();
});

const at = (img: Img, x: number, y: number) => {
  const i = (Math.round(y) * img.width + Math.round(x)) * 4;
  return [img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]];
};
const lum = (c: number[]) => Math.max(c[0], c[1], c[2]);

/** A box whose six faces are six regions (+x, -x, +y, -y, +z, -z). */
function regionBox(s = 0.2) {
  const m = box(s, s, s);
  const T = m.indices.length / 3;
  const region: number[] = [];
  for (let t = 0; t < T; t++) {
    const p = [0, 1, 2].map((k) => {
      const v = m.indices[t * 3 + k] * 3;
      return [m.positions[v], m.positions[v + 1], m.positions[v + 2]];
    });
    const axis = [0, 1, 2].find((a) =>
      p.every((q) => Math.abs(q[a] - p[0][a]) < 1e-9),
    ) as number;
    region.push(axis * 2 + (p[0][axis] > 0 ? 0 : 1));
  }
  return makeMesh({
    positions: m.positions,
    triangles: m.indices,
    region,
    regionNames: ["box:x+", "box:x-", "box:y+", "box:y-", "box:z+", "box:z-"],
  });
}

test("key light: turned to the right, the right-hand face becomes the brighter one", async () => {
  const views = ["front_left"];
  const faces = async (light?: { key: string }) => {
    const s = await studio.sheet(box(1, 1, 1), {
      views,
      tile: 700,
      edges: false,
      light,
    });
    const img = await studio.decode(s.png);
    const t = s.tiles[0];
    // three-quarter view from front left: the model's left side (+X) is on the picture's left
    const left = lum(at(img, t.x + t.w * 0.3, t.y + t.h * 0.62));
    const right = lum(at(img, t.x + t.w * 0.7, t.y + t.h * 0.62));
    return { left, right };
  };
  const def = await faces();
  const turned = await faces({ key: "upper_front_right" });
  console.log(
    `faces left/right: default ${def.left}/${def.right}, key right ${turned.left}/${turned.right}`,
  );
  assert.ok(def.left > def.right, "default key from the upper left");
  assert.ok(turned.right > turned.left, "key from the upper right");
  assert.deepEqual(resolveKey("upper_front_left"), [-0.55, 0.75, 0.65]);
  assert.deepEqual(resolveKey([0, 1, 0]), [0, 1, 0]);
  assert.throws(
    () => resolveKey("sideways"),
    /unknown key light word "sideways"/,
  );
});

test("key ratio: a stronger key spreads the facet tones of a faceted sphere", async () => {
  const spread = async (ratio?: number) => {
    const s = await studio.sheet(facetedSphere(), {
      views: ["front"],
      tile: 700,
      edges: false,
      light: ratio ? { ratio } : undefined,
    });
    const img = await studio.decode(s.png);
    const px = modelPixels(img, s.tiles[0], s.backdrop, 30);
    const t = [...tones(px.lum, 150).keys()];
    return { lo: t[0], hi: t[t.length - 1], n: t.length };
  };
  const def = await spread();
  const hard = await spread(10);
  console.log(
    `sphere facet tones: default ${def.lo}..${def.hi} (${def.n}), ratio 10 ${hard.lo}..${hard.hi} (${hard.n})`,
  );
  assert.ok(hard.hi - hard.lo > def.hi - def.lo + 10, "wider tone range");
  await assert.rejects(
    studio.sheet(box(1, 1, 1), { light: { ratio: 0 } }),
    /ratio 0 is outside/,
  );
});

test("facet tones are shown as given: two coplanar triangles keep their own tones", async () => {
  const m: Mesh = {
    positions: [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0],
    indices: [0, 1, 2, 0, 2, 3],
    faceColors: [0.3, 0.3, 0.3, 0.8, 0.8, 0.8],
  };
  const s = await studio.sheet(m, {
    views: ["front"],
    tile: 700,
    mode: "colors",
    edges: false,
  });
  const img = await studio.decode(s.png);
  const t = s.tiles[0];
  const a = lum(at(img, t.x + t.w * 0.65, t.y + t.h * 0.6)); // lower right: first triangle
  const b = lum(at(img, t.x + t.w * 0.35, t.y + t.h * 0.4)); // upper left: second triangle
  assert.ok(b - a > 60, `tones ${a} and ${b}`);
  // kernel tones, as grey per facet
  const rb = regionBox();
  rb.tone = new Float32Array(rb.triangles.length / 3).map((_, i) =>
    i % 2 ? 1 : 0,
  );
  const tm = fromRegionMesh(rb, "tone");
  assert.ok(Math.abs((tm.faceColors?.[0] ?? 0) - 0.2) < 1e-6);
  assert.equal(tm.faceColors?.[3], 1);
  assert.throws(() => fromRegionMesh(regionBox(), "tone"), /has no tone/);
});

test("hard edges drawn as lines on request", async () => {
  const rb = regionBox();
  rb.hardEdges = Uint32Array.from([0, 1]);
  const m = fromRegionMesh(rb);
  const plain = await studio.sheet(m, {
    views: ["front_left"],
    tile: 700,
    edges: false,
  });
  const hard = await studio.sheet(m, {
    views: ["front_left"],
    tile: 700,
    edges: "hard",
  });
  const count = async (s: typeof plain) => {
    const img = await studio.decode(s.png);
    let n = 0;
    for (let i = 0; i < img.rgba.length; i += 4)
      if (img.rgba[i] > 160 && img.rgba[i] - img.rgba[i + 2] > 70) n++; // orange, 1 px lines
    return n;
  };
  assert.equal(await count(plain), 0);
  assert.ok((await count(hard)) > 50);
  await assert.rejects(
    studio.sheet(box(1, 1, 1), { edges: "hard" }),
    /mesh has none/,
  );
});

test("marks: every region numbered where it is seen; landmarks and edges numbered; the reply lists them", async () => {
  const m = fromRegionMesh(regionBox(), "region");
  const s = await studio.sheet(m, {
    views: ["front_left", "back_right"],
    tile: 700,
    mode: "colors",
    marks: {
      regions: true,
      landmarks: [{ name: "corner", at: [0.1, 0.1, 0.1] }],
      edges: [
        {
          name: "top front edge",
          points: [
            [-0.1, 0.1, 0.1],
            [0.1, 0.1, 0.1],
          ],
        },
      ],
    },
  });
  assert.deepEqual(
    s.marks.map((k) => `${k.n} ${k.name}`),
    [
      "1 box:x+",
      "2 box:x-",
      "3 box:y+",
      "4 box:y-",
      "5 box:z+",
      "6 box:z-",
      "7 corner",
      "8 top front edge",
    ],
  );
  const [fl, br] = s.tiles;
  const regionNs = (t: typeof fl) =>
    (t.marks ?? [])
      .map((k) => k.n)
      .filter((n) => n <= 6)
      .sort();
  assert.deepEqual(regionNs(fl), [1, 3, 5], "front_left sees +x, +y, +z");
  assert.deepEqual(regionNs(br), [2, 3, 6], "back_right sees -x, +y, -z");
  const img = await studio.decode(s.png);
  for (const k of fl.marks ?? []) {
    if (k.n > 6) continue;
    // the disc is white with a dark number
    const c = at(img, fl.x + k.x - 9, fl.y + k.y);
    assert.ok(lum(c) > 240, `disc ${k.n} at ${k.x},${k.y}: ${c}`);
  }
  assert.ok((fl.marks ?? []).some((k) => k.n === 7));
  assert.ok((fl.marks ?? []).some((k) => k.n === 8));
  const reply = sheetLine(s, "m.png");
  assert.match(
    reply,
    /\nmarks: 1 box:x\+, 2 box:x-, .* 7 corner, 8 top front edge/,
  );
});

test("faults: the kernel's report marks the open triangle itself, numbered, red", async () => {
  const rb = regionBox();
  // remove one triangle of the +z face: a hole
  const T = rb.triangles.length / 3;
  const drop = [...Array(T).keys()].find((t) => rb.region[t] === 4) as number;
  const keep = [...Array(T).keys()].filter((t) => t !== drop);
  const holed = makeMesh({
    positions: rb.positions,
    triangles: keep.flatMap((t) =>
      [0, 1, 2].map((k) => rb.triangles[t * 3 + k]),
    ),
    region: keep.map((t) => rb.region[t]),
    regionNames: rb.regions.map((r) => r.name),
  });
  const report = kernelCheck(holed);
  assert.equal(report.ok, false);
  const m = fromRegionMesh(holed);
  const placed = placeFaults(m, report.faults);
  // every open edge of the hole touches exactly the triangle(s) on its rim
  for (const f of placed) {
    assert.equal(f.kind, "open");
    assert.ok(
      f.triangles.length >= 1 && f.triangles.length <= 2,
      `${f.triangles}`,
    );
  }
  const s = await studio.sheet(m, {
    views: ["front_left"],
    tile: 700,
    faults: report,
  });
  const img = await studio.decode(s.png);
  const t = s.tiles[0];
  let red = 0;
  for (let y = t.y; y < t.y + t.h; y++)
    for (let x = t.x; x < t.x + t.w; x++) {
      const c = at(img, x, y);
      if (c[0] > 200 && c[1] < 90 && c[2] < 90) red++;
    }
  assert.ok(red > 2000, `red pixels ${red}`);
  assert.equal(
    s.marks.filter((k) => k.kind === "fault").length,
    report.faults.length,
  );
  const reply = sheetLine(s, "f.png");
  assert.match(reply, /\nfaults \(red\): 1 open in box:z\+ at \[/);
});

test("faults: a floating piece is marked whole", () => {
  const a = box(0.2, 0.2, 0.2);
  const b = box(0.05, 0.05, 0.05);
  const n = a.positions.length / 3;
  const pos = [
    ...a.positions,
    ...Array.from(b.positions, (v, i) => (i % 3 === 0 ? v + 0.5 : v)),
  ];
  const m: Mesh = {
    positions: pos,
    indices: [...a.indices, ...Array.from(b.indices, (v) => v + n)],
  };
  const [f] = placeFaults(m, [
    {
      kind: "floating",
      region: "mesh:all",
      at: [0.5, 0, 0],
      detail: "separate piece of 12 triangles",
    },
  ]);
  assert.deepEqual(
    f.triangles,
    [12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23],
  );
});

test("speed: the browser starts once; a second sheet in the same process is fast", async () => {
  const fresh = new Studio();
  try {
    const t0 = performance.now();
    await fresh.sheet(facetedSphere());
    const cold = performance.now() - t0;
    const times: number[] = [];
    for (let i = 0; i < 3; i++) {
      const t1 = performance.now();
      await fresh.sheet(facetedSphere());
      times.push(performance.now() - t1);
    }
    const warm = Math.min(...times);
    console.log(
      `8-view sheet: cold ${cold.toFixed(0)} ms, warm ${times.map((v) => v.toFixed(0)).join("/")} ms`,
    );
    assert.ok(warm < 600, `warm sheet ${warm.toFixed(0)} ms`);
  } finally {
    await fresh.close();
  }
});

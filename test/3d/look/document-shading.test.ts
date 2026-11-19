// Normals from the document: a soft rails body loses its cell facets but keeps its stated crease
// and sharp edge; a faceted body stays faceted; the reply counts the edges of each kind; flat
// stays the default.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import { fromRegionMesh, type Mesh } from "../../../src/core3d/look/mesh.ts";
import { documentNormals } from "../../../src/core3d/look/normals.ts";
import { buildRails } from "../../../src/core3d/soft/rails.ts";
import { hullSpec, SECTION, hullRail } from "../soft/railshull.ts";
import { facetedSphere } from "./solids.ts";

let studio: Studio;
before(async () => {
  studio = new Studio();
});
after(async () => {
  await studio.close();
});

const EVID = process.env.LOOK_EVIDENCE; // a folder for the renders, when set

/** The hull: every rail soft but the shoulder (a crisp crease) and the edge (sharp). */
function hull(): Mesh {
  const b = buildRails(
    "hull",
    hullSpec({
      rails: SECTION.map(([n, x, y]) => ({
        ...hullRail(n, x, y),
        fold:
          n === "shoulder"
            ? ("crisp" as const)
            : n === "edge"
              ? ("sharp" as const)
              : ("soft" as const),
      })),
    }),
  );
  return { ...fromRegionMesh(b.mesh), softEdges: b.rails.soft };
}

/** Luminance along a row (or a column at `colAt`) of a tile, model pixels only (backdrop left out). */
async function row(
  png: Uint8Array,
  t: { x: number; y: number; w: number; h: number },
  backdrop: string,
  yAt = 0.5,
  colAt?: number,
): Promise<number[]> {
  const img = await studio.decode(png);
  const n = parseInt(backdrop.replace("#", ""), 16);
  const bd = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const out: number[] = [];
  const along = colAt === undefined ? t.w : t.h;
  for (let s = 0; s < along; s++) {
    const x = colAt === undefined ? t.x + s : Math.round(t.x + t.w * colAt);
    const y = colAt === undefined ? Math.round(t.y + t.h * yAt) : t.y + s;
    const i = (y * img.width + x) * 4;
    const p = [img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]];
    if (
      Math.abs(p[0] - bd[0]) + Math.abs(p[1] - bd[1]) + Math.abs(p[2] - bd[2]) <
      8
    )
      continue;
    out.push(0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]);
  }
  return out;
}

/** Steps along a row: neighbouring pixels differing by at least `d` levels (runs counted once). */
function steps(l: number[], d: number): number {
  let n = 0;
  let inStep = false;
  for (let i = 1; i < l.length; i++) {
    const s = Math.abs(l[i] - l[i - 1]) >= d;
    if (s && !inStep) n++;
    inStep = s;
  }
  return n;
}

test("a soft rails body loses its cell facets and keeps its crease and sharp edge", async () => {
  const m = hull();
  // from the left and above: the rails run across the picture, a column crosses them all
  const o = {
    views: [{ az: 90, el: 35 }],
    tile: 700,
    edges: false as const,
    light: { key: [0, 1, 0.3] as [number, number, number], ratio: 8 },
  };
  const flat = await studio.sheet(m, o);
  const doc = await studio.sheet(m, { ...o, shading: "document" });
  if (EVID) {
    fs.writeFileSync(`${EVID}/hull-flat.png`, flat.png);
    fs.writeFileSync(`${EVID}/hull-document.png`, doc.png);
  }
  assert.equal(flat.shading, null);
  const text = doc.shading ?? "";
  assert.match(text, /^shading from the document: smooth across \d+ edges/);
  const soft = Number(/soft folds (\d+)/.exec(text)?.[1]);
  const stated = Number(/stated hard edges (\d+)/.exec(text)?.[1]);
  const least = Number(/folding under 4 deg (\d+)/.exec(text)?.[1]);
  assert.ok(soft >= 16, text); // the soft rails' edges
  assert.ok(least >= 90, text); // station rings fold about 1 degree
  assert.ok(stated >= 8, text); // the crease and the sharp edge
  // across the section seen from the front: the flat hull steps at every rail (fold 15 deg)
  const a = await row(flat.png, flat.tiles[0], flat.backdrop, 0, 0.55);
  const b = await row(doc.png, doc.tiles[0], doc.backdrop, 0, 0.55);
  // flat: a step at each rail; document: only the crisp crease and the sharp edge
  const sa = steps(a, 4);
  const sb = steps(b, 4);
  assert.ok(sa >= 4, `flat steps ${sa}`);
  assert.ok(sb >= 2, `document steps ${sb}: the crease and the edge stay`);
  assert.ok(sb <= sa - 2, `document steps ${sb} against flat ${sa}`);
  // inside the smooth spans no neighbouring pixels differ by 3 levels or more but at the steps
  const small = (l: number[]) =>
    l.slice(1).filter((v, i) => {
      const d = Math.abs(v - l[i]);
      return d >= 2 && d < 4;
    }).length;
  assert.ok(small(b) <= 2, `document small steps ${small(b)}`);
  // its soft folds not handed over (a joined craft loses rails.soft): the panels' region borders
  // fold 15 deg, under the border angle, and still shade smooth; the crease and edge stay
  const lost = await studio.sheet(
    { ...m, softEdges: undefined },
    { ...o, shading: "document" },
  );
  const c = await row(lost.png, lost.tiles[0], lost.backdrop, 0, 0.55);
  assert.equal(steps(c, 4), sb);
  assert.match(lost.shading ?? "", /region borders folding under 20 deg \d+/);
});

test("a faceted body stays faceted: stated hard edges or faceted: true", async () => {
  const s = facetedSphere();
  const T = s.indices.length / 3;
  const hardEdges: number[] = [];
  for (let t = 0; t < T; t++)
    for (let k = 0; k < 3; k++)
      hardEdges.push(
        Number(s.indices[t * 3 + k]),
        Number(s.indices[t * 3 + ((k + 1) % 3)]),
      );
  const m: Mesh = {
    ...s,
    region: new Array(T).fill(0),
    regionNames: ["ball:skin"],
  };
  const o = { views: ["front"], tile: 700, edges: false as const };
  const flat = await studio.sheet(m, o);
  const stated = await studio.sheet(
    { ...m, hardEdges },
    { ...o, shading: "document" },
  );
  const byName = await studio.sheet(m, {
    ...o,
    shading: { faceted: ["ball"] },
  });
  const smooth = await studio.sheet(m, { ...o, shading: "document" });
  if (EVID) fs.writeFileSync(`${EVID}/ball-smooth.png`, smooth.png);
  const st = async (sh: typeof flat) =>
    steps(await row(sh.png, sh.tiles[0], sh.backdrop), 4);
  const f = await st(flat);
  // 6 on the browser; 5 on the cpu renderer (B5: GGX diffuse (1 - F) softens facet steps)
  assert.ok(f >= 5, `flat ${f}`);
  assert.equal(await st(stated), f);
  assert.equal(await st(byName), f);
  assert.match(byName.shading ?? "", /faceted bodies 3\d\d/);
  // nothing stated: its folds (16 to 24 deg) are under 35 and shade smooth
  assert.ok((await st(smooth)) <= 2, `smooth ${await st(smooth)}`);
  await assert.rejects(
    studio.sheet(m, { ...o, shading: { faceted: ["wing"] } }),
    /shading faceted "wing" matches no region/,
  );
});

test("corner normals: a smooth vertex shares one normal, a hard edge keeps both faces' own", () => {
  // two quads folding 20 deg along x = 0: unstated, smooth; stated hard, two normals
  const c = Math.cos((20 * Math.PI) / 180);
  const sn = Math.sin((20 * Math.PI) / 180);
  const m = {
    positions: [0, 0, 0, 0, 0, 1, -1, 0, 0, -1, 0, 1, c, sn, 0, c, sn, 1],
    indices: [0, 1, 3, 0, 3, 2, 0, 4, 5, 0, 5, 1],
  };
  const smooth = documentNormals(m);
  assert.equal(smooth.counts.smooth.unstated, 3); // two diagonals and the fold
  const n0 = Array.from(smooth.normals.slice(0, 3)); // corner at vertex 0 of the left quad
  const n1 = Array.from(smooth.normals.slice(18, 21)); // vertex 0 in the right quad
  for (let a = 0; a < 3; a++) assert.ok(Math.abs(n0[a] - n1[a]) < 1e-6);
  const hard = documentNormals({ ...m, hardEdges: [0, 1] });
  assert.equal(hard.counts.hard.stated, 1);
  const h0 = Array.from(hard.normals.slice(0, 3));
  const h1 = Array.from(hard.normals.slice(18, 21));
  const dot = h0[0] * h1[0] + h0[1] * h1[1] + h0[2] * h1[2];
  assert.ok(Math.abs(dot - c) < 1e-6, `dot ${dot}`);
  // a stated hard edge folding under `least` is drawn smooth
  const soft = documentNormals({ ...m, hardEdges: [0, 1] }, { least: 25 });
  assert.equal(soft.counts.smooth.least, 1);
});

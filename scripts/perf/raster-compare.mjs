// Browser against CPU renderer (native/render) on the numbers measured from id and mask passes:
// per sheet of the look corpus meshes, with region marks, fit numbers and an overlay switched on so
// every measuring pass runs, the browser's passes are used and each is also run on the CPU
// renderer (AGENT_ART_RASTER_COMPARE=1). Prints one row per pass and tile, then a summary.
// Use: node scripts/perf/raster-compare.mjs [--json out.json]   (needs node scripts/build-native.mjs)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.AGENT_ART_RENDERER = 'cpu';
process.env.AGENT_ART_RASTER_COMPARE = '1';
const { Studio } = await import('../../src/core3d/look/sheet.ts');
const { rasterCompare } = await import('../../src/core3d/backends/renderer.ts');
const S = await import('../../test/3d/look/solids.ts');

const args = process.argv.slice(2);
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'raster-compare-'));

function joined(parts) {
  const pos = [], idx = [], region = [], names = [];
  for (const { m, name } of parts) {
    const base = pos.length / 3;
    pos.push(...m.positions);
    for (const i of m.indices ?? m.triangles) idx.push(i + base);
    const n = (m.indices ?? m.triangles).length / 3;
    for (let t = 0; t < n; t++) region.push(names.length);
    names.push(name);
  }
  return { positions: Float64Array.from(pos), indices: Uint32Array.from(idx), region: Uint32Array.from(region), regionNames: names };
}
const moved = (m, d) => ({ ...m, positions: Array.from(m.positions, (x, i) => x + d[i % 3]) });

const studio = new Studio();
const rows = [];

/** A light picture with a dark rectangle at 1 mm per pixel (the overlay test's reference), moved by dx. */
async function rectPicture(dx) {
  const W = 600, H = 400;
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const inside = x >= 100 + dx && x < 500 + dx && y >= 100 && y < 300;
      rgba[i] = rgba[i + 1] = rgba[i + 2] = inside ? 40 : 230;
      rgba[i + 3] = 255;
    }
  const file = path.join(dir, `rect-${dx}.png`);
  fs.writeFileSync(file, await studio.encode(W, H, rgba));
  return file;
}

/** The front tile of a plain sheet of the mesh as a reference picture, with its scale. */
async function ownPicture(name, mesh, opts) {
  const s = await studio.sheet(mesh, { ...opts, views: ['front'] });
  const t = s.tiles.find((x) => x.name === 'front');
  const d = await studio.decode(s.png);
  const rgba = new Uint8Array(t.w * t.h * 4);
  for (let y = 0; y < t.h; y++) rgba.set(d.rgba.subarray(((t.y + y) * d.width + t.x) * 4, ((t.y + y) * d.width + t.x + t.w) * 4), y * t.w * 4);
  const file = path.join(dir, `${name}-front.png`);
  fs.writeFileSync(file, await studio.encode(t.w, t.h, rgba));
  return { file, mpp: t.mpp };
}

async function run(name, mesh, opts) {
  rasterCompare.length = 0;
  await studio.sheet(mesh, opts);
  for (const r of rasterCompare) rows.push({ case: name, ...r });
}

// fit entries need a picture side; any picture serves, only the model side is compared
const regionsAll = (m, file) => ({ marks: { regions: true }, fit: m.regionNames.map((n) => ({ region: n, picture: { file, box: [120, 120, 480, 280] } })) });

// box against the overlay test's picture, in place and moved 7 px
const box = S.box(0.4, 0.2, 0.1);
for (const dx of [0, 7]) await run(`box-overlay-${dx}`, box, { views: ['front_left'], reference: { file: await rectPicture(dx), view: 'front', mpp: 0.001 } });
// place: four solids on a slab, every region marked and fitted, all eight views
const place = joined([
  { m: moved(S.box(1.2, 0.02, 0.8), [0, -0.01, 0]), name: 'ground' },
  { m: moved(S.slottedBlock(), [-0.35, 0.04, -0.15]), name: 'block' },
  { m: moved(S.facetedSphere(), [0.3, 0.1, -0.1]), name: 'ball' },
  { m: moved(S.holedPlate(), [-0.2, 0.01, 0.2]), name: 'plate' },
  { m: moved(S.box(0.15, 0.3, 0.15), [0.3, 0.15, 0.25]), name: 'post' },
]);
await run('place', place, { tile: 700, look: { preset: 'flat_studio' }, ...regionsAll(place, await rectPicture(0)) });
// glass corpus mesh, marks and fit
const glass = joined([{ m: S.box(0.1, 0.1, 0.1), name: 'blk:body' }, { m: moved(S.box(0.16, 0.12, 0.004), [0, 0, 0.08]), name: 'gl:pane' }]);
await run('glass', glass, { tile: 700, ...regionsAll(glass, await rectPicture(0)) });
// weapon and head: the overlay against their own front render (mask pass and gap)
const { carbine } = await import('../../docs/plans/3d-replan/handover/H9/weapons.ts');
const g = carbine();
const weapon = { positions: Float64Array.from(g.body.positions), indices: Uint32Array.from(g.body.triangles) };
const wp = await ownPicture('weapon', weapon, { tile: 700 });
await run('weapon-overlay', weapon, { tile: 700, views: ['front_left'], reference: { file: wp.file, view: 'front', mpp: wp.mpp } });
const { loadBase } = await import('../../src/core3d/human/base.ts');
const f = loadBase('female');
const head = { positions: f.positions, indices: f.triangles };
const close = { box: [[-0.12, 1.42, -0.14], [0.12, 1.66, 0.16]] };
const hp = await ownPicture('head', head, { tile: 700, close });
await run('head-overlay', head, { tile: 700, close, views: ['front_left'], reference: { file: hp.file, view: 'front', mpp: hp.mpp } });
await studio.close();

const f2 = (v) => (v === null || v === undefined ? '-' : (+v).toFixed(2));
console.log('| case | view | pass | pixels | ids differ | cover differ | border shift px | browser | cpu |');
console.log('|---|---|---|---|---|---|---|---|---|');
for (const r of rows) {
  if (r.pass === 'gap') console.log(`| ${r.case} | ${r.view} | gap | | | | | ${f2(r.browser?.px)} at ${r.browser?.at} | ${f2(r.cpu?.px)} at ${r.cpu?.at} |`);
  else if (r.pass === 'fit')
    for (let k = 0; k < r.browser.length; k++) {
      const b = r.browser[k], c = r.cpu[k];
      console.log(`| ${r.case} | ${r.view} | fit ${k + 1} | | | | | n ${b.n} mean ${f2(b.mean)} sd ${f2(b.sd)} p10/50/90 ${b.p10}/${b.p50}/${b.p90} | n ${c.n} mean ${f2(c.mean)} sd ${f2(c.sd)} p10/50/90 ${c.p10}/${c.p50}/${c.p90} |`);
    }
  else console.log(`| ${r.case} | ${r.view} | ${r.pass} | ${r.pixels} | ${r.idsDiffer} | ${r.coverDiffer} | ${f2(r.borderShiftPx)} | | |`);
}
const shifts = rows.filter((r) => r.borderShiftPx != null).map((r) => r.borderShiftPx);
const gaps = rows.filter((r) => r.pass === 'gap' && r.browser && r.cpu).map((r) => Math.abs(r.browser.px - r.cpu.px));
console.log(`\nsummary: ${rows.length} rows; largest border shift ${f2(Math.max(0, ...shifts))} px; largest gap change ${f2(Math.max(0, ...gaps))} px`);
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(rows, null, 1));

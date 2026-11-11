// E0 review fixes: interiors and multi-level places, solids on walk paths, backdrops, honest replies, strict options,
// figure placement, tile size parity, the section, the three.js job. Smooth models (metres). No browser: the three.js side
// goes through a recording service.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { makeCamera, renderCamera } from '../src/raster3d.js';
import { normShots, fogSpec, skySpec, figureSpec, steerSpec, placeSize, placeViews } from '../src/placeview.js';
import { proxyGroups, analyse, buildSolids, clipGroupsY } from '../src/placewalk.js';
import { setPreviewService } from '../src/preview3/service.js';
import { tileBudget } from '../src/preview3/options.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-e0r-'));
const box = (w, h, d, at, name, texture = '#9aa3ab') => ({ type: 'box', w, h, d, at, texture, ...(name ? { name } : {}) });
const create = (e, name, parts) => e.run('model_create', { name, style: 'smooth', unwrap: false, parts });
const prev = (e, name, a) => e.run('model_preview', { name, renderer: 'software', size: 64, ...a });

const HANGAR = [
  box(30, 0.3, 20, [0, -0.3, 0], 'floor', '#7d838a'), box(30, 8, 0.4, [0, 0, -10], 'wall_n'), box(0.4, 8, 20, [-15, 0, 0], 'wall_w'), box(0.4, 8, 20, [15, 0, 0], 'wall_e'),
  box(10, 8, 0.4, [-10, 0, 10], 'wall_s1'), box(10, 8, 0.4, [10, 0, 10], 'wall_s2'), box(30.4, 0.4, 20.4, [0, 8, 0], 'roof', '#5c6168'),
  box(9, 2.5, 5, [-3, 0.5, -2], 'ship', '#c9cfd6'), box(1.2, 1.2, 1.2, [9, 0, -7], 'crate_a', '#b07a3a'), box(3, 1, 1, [12, 0, 4], 'bench', '#405060'),
];
const CORRIDOR = [
  box(2.5, 0.2, 30, [0, -0.2, 0], 'floor', '#6d747c'), box(0.2, 3, 30, [-1.35, 0, 0], 'wall_l'), box(0.2, 3, 30, [1.35, 0, 0], 'wall_r'),
  box(2.9, 0.2, 30, [0, 3, 0], 'ceiling', '#4c5259'), box(0.4, 0.6, 0.4, [0.8, 0, 6], 'crate', '#d0a040'), box(2.5, 3, 0.2, [0, 0, -15.1], 'end', '#405a70'),
];
const MEZZANINE = [
  box(30, 0.3, 20, [0, -0.3, 0], 'deck', '#7d838a'), box(16, 0.4, 20, [-7, 4, 0], 'slab', '#a8b0b8'),
  ...[[-14, -9], [-14, 9], [0, -9], [0, 9]].map(([x, z]) => box(0.5, 4, 0.5, [x, 0, z], null, '#666')),
  box(3, 1.2, 2, [8, 0, -4], 'crate', '#b07a3a'), box(2, 1, 2, [-9, 4.4, 3], 'console', '#405060'), box(1.5, 2.2, 1.5, [10, 0, 6], 'pillar', '#c9cfd6'),
];
const ROOFTERRACE = [
  box(24, 0.3, 24, [0, -0.3, 0], null, '#8a8f80'), box(20, 12, 20, [0, 0, 0], 'building', '#b0a898'), box(3, 3, 3, [4, 12, 4], null, '#405060'),
  box(2, 0.5, 0.6, [-3, 12, 2], null, '#8a5a32'),
];
const CLOUD = [
  box(20, 0.5, 14, [0, -0.5, 0], 'deck', '#d9d6cf'), box(2, 6, 2, [5, 0, -3], null, '#6a8fa8'), box(1, 1, 1, [-4, 0, 2], null, '#c97a4a'),
  box(2000, 1, 2000, [0, -120, 0], 'cloud', '#fbe6ea'),
];

/** Axis-aligned boxes of a scene list in metres: [min, max] (box parts are centred in x / z, base at y). */
const aabbs = (parts) => parts.map((p) => ({ min: [p.at[0] - p.w / 2, p.at[1], p.at[2] - p.d / 2], max: [p.at[0] + p.w / 2, p.at[1] + p.h, p.at[2] + p.d / 2], name: p.name }));
const inside = (b, x, y, z, m = 0.02) => x > b.min[0] + m && x < b.max[0] - m && y > b.min[1] + m && y < b.max[1] - m && z > b.min[2] + m && z < b.max[2] - m;
const eyes = (r) => r.shots.filter((s) => s.shot === 'eye');

// ---------- 1. interiors ----------
test('interior: a roofed hangar is previewed from its floor, not from the roof (items 1, 4)', () => {
  const e = new Engine({ home: tmp() });
  create(e, 'hangar', HANGAR);
  const r = prev(e, 'hangar', { shots: ['eye', 'plan', 'aerial'] });
  for (const s of eyes(r)) {
    assert.ok(Math.abs(s.pos[1] - 1.7) < 0.05, `${s.label} eye at ${s.pos[1]} m: 1.7 m over the floor, not on the roof (10.1 m)`);
    assert.equal(s.floor, 0, 'each shot carries the floor height');
    assert.equal(s.level, 1);
  }
  assert.equal(r.place.floor_level, 0, 'floor_level is the walking surface');
  assert.equal(r.place.base_level, -0.3, 'the lowest vertex is kept as base_level');
  assert.match(r.floor_choice, /guessed/);
  assert.match(r.floor_choice, /covered floor/);
  assert.match(r.floor_choice, /roof slab at 8\.4 m.*skipped/);
  assert.match(r.floor_choice, /floor:<height> or at:\[x, z\]/, 'says how to override');
  assert.match(r.section, /plan and aerial are cut at 1\.7 m/, 'the reply says plan / aerial are sectioned');
  assert.match(r.section, /cut:false keeps the roof/);
  assert.ok(r.shots.find((s) => s.shot === 'plan').section && r.shots.find((s) => s.shot === 'aerial').section);
});

test('interior: the section removes the roof from plan and aerial; cut:false keeps it; cut:<height> moves it', () => {
  const e = new Engine({ home: tmp() });
  create(e, 'hangar', HANGAR);
  const px = (a) => { const r = prev(e, 'hangar', { shots: ['plan'], size: 96, ...a }); const im = decodePNG(r.image); let mean = 0, n = 0; for (let y = 24; y < 80; y++) for (let x = 24; x < 72; x++) { mean += im.data[(y * im.width + x) * 4]; n++; } return { r, mean: mean / n }; };
  const cut = px({}), keep = px({ cut: false }), high = px({ cut: 3 });
  assert.ok(cut.r.section && !keep.r.section, 'cut:false: no section');
  assert.match(high.r.section, /cut at 3 m/);
  assert.ok(Math.abs(cut.mean - keep.mean) > 4, `the roof colour differs from the floor colour in the plan (${cut.mean.toFixed(0)} vs ${keep.mean.toFixed(0)})`);
  // the eye shots are the same with or without the cut: they stand inside
  assert.deepEqual(eyes(prev(e, 'hangar', { shots: ['eye'], cut: false })).map((s) => s.pos), eyes(prev(e, 'hangar', { shots: ['eye'] })).map((s) => s.pos));
});

test('interior: a corridor (floor, walls, ceiling) gets every eye inside it', () => {
  const e = new Engine({ home: tmp() });
  create(e, 'corridor', CORRIDOR);
  const r = prev(e, 'corridor', { shots: [{ shot: 'eye', count: 4 }] });
  assert.equal(eyes(r).length, 4);
  for (const s of eyes(r)) { assert.ok(Math.abs(s.pos[1] - 1.7) < 0.05, `${s.label} at y ${s.pos[1]}`); assert.ok(Math.abs(s.pos[0]) < 1.2, `${s.label} in the corridor (x ${s.pos[0]})`); }
  assert.match(r.floor_choice, /covered floor/);
  assert.match(r.floor_choice, /ceiling 3 m above/);
});

test('interior: hide / only work in place previews (the roof hidden = an open hangar)', () => {
  const e = new Engine({ home: tmp() });
  create(e, 'hangar', HANGAR);
  const all = prev(e, 'hangar', { shots: ['plan'] });
  const open = prev(e, 'hangar', { shots: ['plan'], hide: ['roof'] });
  assert.ok(open.triangles < all.triangles, `${open.triangles} < ${all.triangles}`);
  assert.equal(open.place.height, 8.3, 'the roof is gone (8 m walls, floor top at 0, base -0.3)');
  assert.ok(!open.section, 'no roof, no section');
  const only = prev(e, 'hangar', { shots: ['plan'], only: ['floor'] });
  assert.equal(only.triangles, 12, 'only the floor box');
  assert.throws(() => prev(e, 'hangar', { shots: ['plan'], hide: 'roof' }), /hide must be a list of part names/);
  assert.throws(() => prev(e, 'hangar', { shots: ['plan'], hide: ['nope'] }), /nope/);
});

// ---------- 2. levels ----------
test('levels: a place with an open upper floor gets eyes on both, each labelled with its level', () => {
  const e = new Engine({ home: tmp() });
  create(e, 'mezz', MEZZANINE);
  const r = prev(e, 'mezz', { shots: [{ shot: 'eye', count: 3 }, 'plan'] });
  const lv = new Set(eyes(r).map((s) => s.level));
  assert.ok(lv.has(1) && lv.has(2), `eyes on levels ${[...lv]}`);
  const up = eyes(r).find((s) => s.level === 2);
  assert.ok(Math.abs(up.floor - 4.4) < 0.1 && Math.abs(up.pos[1] - 6.1) < 0.1, `the upper eye stands on the slab (${up.floor}, ${up.pos[1]})`);
  assert.ok(eyes(r).every((s) => new RegExp(`L${s.level}$`).test(s.label)), `labels carry the level: ${eyes(r).map((s) => s.label)}`);
  assert.deepEqual(r.place.levels.slice(0, 1), [0]);
  assert.ok(r.place.levels.some((v) => Math.abs(v - 4.4) < 0.1));
  assert.match(r.floor_choice, /levels, shots spread over them/);
  assert.ok(!r.section, 'an open mezzanine is not a sealed roof: plan and aerial keep the upper floor');
  // floor / at pick one level
  const l2 = prev(e, 'mezz', { shots: ['eye'], floor: 4.4 });
  assert.ok(eyes(l2).every((s) => Math.abs(s.floor - 4.4) < 0.1), 'floor:4.4 keeps every eye on the slab');
  assert.match(l2.floor_choice, /floor option/);
  const l1 = prev(e, 'mezz', { shots: ['eye'], at: [10, -4] });
  assert.ok(eyes(l1).every((s) => s.floor === 0));
  assert.throws(() => prev(e, 'mezz', { shots: ['eye'], floor: 20 }), /no walkable surface at that height\. Walkable levels: .*0 m/);
  assert.throws(() => prev(e, 'mezz', { shots: ['eye'], at: [500, 500] }), /no walkable surface at that spot/);
});

// ---------- 3. walk frames and solids ----------
test('walk: frames and the stretches between them never pass through a solid', () => {
  for (const [name, parts] of [['roofterrace', ROOFTERRACE], ['hangar', HANGAR], ['corridor', CORRIDOR], ['mezz', MEZZANINE]]) {
    const e = new Engine({ home: tmp() });
    create(e, name, parts);
    const r = prev(e, name, { shots: [{ shot: 'walk', frames: 12 }] });
    const walks = r.shots.filter((s) => s.shot === 'walk'), solids = aabbs(parts).filter((b) => b.name !== 'floor' && b.name !== 'deck');
    assert.ok(walks.length >= 4, `${name}: ${walks.length} frames`);
    for (let i = 0; i < walks.length; i++) {
      const [x, y, z] = walks[i].pos;
      for (const b of solids) assert.ok(!inside(b, x, y, z), `${name} frame ${i + 1} at [${x}, ${y}, ${z}] is inside ${b.name || 'a box'}`);
      if (i) {
        const [px, py, pz] = walks[i - 1].pos;
        for (let t = 0; t <= 1; t += 0.05) for (const h of [0.4, 1.0]) {
          const sx = px + (x - px) * t, sy = Math.min(py, y) - 1.7 + h, sz = pz + (z - pz) * t;   // knee and chest height over the lower floor
          for (const b of solids) if (Math.abs(py - y) < 0.6) assert.ok(!inside(b, sx, sy, sz), `${name}: the stretch to frame ${i + 1} crosses ${b.name || 'a box'} at [${sx.toFixed(1)}, ${sz.toFixed(1)}]`);
        }
      }
    }
  }
});

test('walk: the reported walkable area of a solid building shrinks to what a person can stand on', () => {
  const e = new Engine({ home: tmp() });
  create(e, 'roofterrace', ROOFTERRACE);
  const r = prev(e, 'roofterrace', { shots: [{ shot: 'walk', frames: 3 }] });
  const areas = r.walkable.areas;
  const ground = areas.find((a) => a.level === 0);
  assert.ok(ground && ground.area_m2 < 24 * 24 - 20 * 20 + 1, `the ground ring (${ground && ground.area_m2} m2) excludes the 20 x 20 m inside the building`);
  const roof = areas.find((a) => Math.abs(a.level - 12.25) < 0.4 || a.level === 12);
  assert.ok(roof && roof.area_m2 <= 20 * 20, `the roof (${roof && roof.area_m2} m2)`);
  assert.ok(areas.every((a) => !(a.level > 0.5 && a.level < 11)), 'nothing is walkable inside the building');
});

test('walk: the last frame looks along the path or at the place, a blocked view is turned, weak frames are reported', () => {
  const e = new Engine({ home: tmp() });
  create(e, 'hangar', HANGAR);
  const r = prev(e, 'hangar', { shots: [{ shot: 'walk', frames: 4 }], size: 96 });
  const walks = r.shots.filter((s) => s.shot === 'walk');
  const drawn = Object.fromEntries(r.views.map((v) => [v.view.replace(/ L\d$/, ''), v.pixels]));
  for (const w of walks) assert.ok(drawn[w.label.replace(/ L\d$/, '')] > 0.05 * 96 * 96, `${w.label} draws ${drawn[w.label.replace(/ L\d$/, '')]} px`);
  const last = walks[walks.length - 1], prevF = walks[walks.length - 2];
  const dir = [last.look[0] - last.pos[0], last.look[2] - last.pos[2]], path = [last.pos[0] - prevF.pos[0], last.pos[2] - prevF.pos[2]];
  const toCentre = [r.place.mass_centre[0] - last.pos[0], r.place.mass_centre[2] - last.pos[2]];
  const cos = (a, b) => (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b) || 1);
  assert.ok(cos(dir, toCentre) > 0.5 || cos(dir, path) < 0.2, 'the last frame does not look off the end of the path');
  assert.ok(!r.notes || !/see less than 5%/.test(r.notes.join(' ')), 'no weak frame in a hangar');
});

// ---------- 4. backdrops ----------
test('backdrop: a small deck over a 2 km cloud plane is the footprint and the floor, not the plane (item 3)', () => {
  const e = new Engine({ home: tmp() });
  create(e, 'deckcloud', CLOUD);
  const r = prev(e, 'deckcloud', { shots: ['eye', 'aerial'], figure: true });
  assert.ok(r.place.footprint_max[0] - r.place.footprint_min[0] < 40, `footprint ${r.place.footprint_min} to ${r.place.footprint_max}`);
  for (const s of eyes(r)) assert.ok(Math.abs(s.pos[1] - 1.7) < 0.1, `${s.label} stands on the deck (y ${s.pos[1]}), not on the cloud (y -118)`);
  for (const f of r.figures) assert.ok(Math.abs(f[1]) < 0.1 && Math.abs(f[0]) < 12, `figure on the deck: ${f}`);
  assert.match(r.notes.join(' '), /huge flat part/);
  assert.equal(r.place.floor_level, 0);
  assert.match(r.floor_choice, /open floor at 0 m/);
});

test('backdrop: a ground the scene stands on is not a backdrop; two huge planes both leave', () => {
  const e = new Engine({ home: tmp() });
  create(e, 'town', [box(200, 0.4, 200, [0, -0.4, 0], 'ground'), box(10, 6, 10, [0, 0, 0]), box(8, 4, 8, [30, 0, 20]), box(6, 3, 6, [-40, 0, -25])]);
  const r = prev(e, 'town', { shots: ['aerial'] });
  assert.equal(r.notes?.some((n) => /huge flat/.test(n)) ?? false, false, 'the ground touches the buildings: kept');
  create(e, 'two', [...CLOUD, box(3000, 1, 3000, [0, 200, 0], 'sky_slab')]);
  const t = prev(e, 'two', { shots: ['eye'] });
  assert.match(t.notes.join(' '), /2 huge flat parts/);
});

// ---------- 5. honest replies ----------
test('reply: the guess is shown, with the floor height, the level, and how to override it (item 4)', () => {
  const e = new Engine({ home: tmp() });
  create(e, 'hangar', HANGAR);
  const r = prev(e, 'hangar', { shots: ['eye', { shot: 'walk', frames: 2 }] });
  assert.equal(typeof r.floor_choice, 'string');
  for (const s of r.shots) { assert.equal(typeof s.floor, 'number'); assert.equal(typeof s.level, 'number'); }
  assert.ok(r.walkable.areas.every((a) => typeof a.level_no === 'number'));
  const roof = r.walkable.areas.find((a) => a.level > 8);
  assert.ok(roof && !roof.covered, 'the roof is listed as an open slab, the floor as covered');
  assert.ok(r.walkable.areas.find((a) => a.level === 0).covered);
});

test('reply: no silent options (item 6)', () => {
  const e = new Engine({ home: tmp() });
  create(e, 'hangar', HANGAR);
  const fog = (f) => prev(e, 'hangar', { shots: ['aerial'], fog: f });
  // fog near / far are start / end
  const nf = fog({ color: '#f3c3bd', near: 5, far: 40 });
  assert.deepEqual([nf.fog.start, nf.fog.end], [5, 40]);
  assert.throws(() => fog({ near: 5, start: 6, end: 40 }), /both near and start/);
  assert.throws(() => fog({ start: 5, end: 40, density: 0.01 }), /start \+ end \(linear\) or density.*not both/);
  assert.throws(() => fog({ colour: '#fff' }), /fog has no "colour"; did you mean "color"\? Keys: color, start, end, near, far, density/);
  assert.throws(() => fog({ fa: 3 }), /fog has no "fa"/);
  assert.throws(() => prev(e, 'hangar', { shots: ['plan'], sky: { topp: '#fff' } }), /sky has no "topp"; did you mean "top"\?/);
  assert.throws(() => prev(e, 'hangar', { shots: [{ shot: 'eye', cnt: 2 }] }), /shot "eye" has no "cnt"; did you mean "count"\?/);
  assert.throws(() => prev(e, 'hangar', { shots: [{ shot: 'plan', count: 2 }] }), /count is for eye shots/);
  assert.throws(() => prev(e, 'hangar', { shots: [{ shot: 'eye', frames: 2 }] }), /frames is for walk shots/);
  // smooth fog errors quote metres with the unit
  assert.throws(() => fog({ start: -5, end: 40 }), /got start -5 m, end 40 m/);
  assert.throws(() => fog({ start: 50, end: 40 }), /start 50 m, end 40 m/);
  // counts that change are noted
  const many = prev(e, 'hangar', { shots: [{ shot: 'eye', count: 9 }, { shot: 'walk', frames: 40 }] });
  assert.match(many.notes.join(' '), /eye count 9 capped at 6/);
  assert.match(many.notes.join(' '), /walk frames 40 clamped to 12/);
  assert.equal(eyes(many).length, 6);
  // figure values
  for (const bad of ['yes', 7, [], [[1]], [[1, 'a']], [[1, 2, 3, 4]], [1, 2], [[NaN, 1]], {}]) assert.throws(() => prev(e, 'hangar', { shots: ['plan'], figure: bad }), /figure.*(must be|position)/, JSON.stringify(bad));
  assert.throws(() => prev(e, 'hangar', { shots: ['plan'], figure: 'yes' }), /figure:true, or positions figure:\[\[x, z\], \[x, y, z\]\]/);
  // view next to shots
  const v = prev(e, 'hangar', { shots: ['plan'], view: 'top' });
  assert.match(v.notes.join(' '), /view is ignored next to shots/);
  // floor / at / cut
  assert.throws(() => prev(e, 'hangar', { fog: true, floor: 3 }), /floor \/ at \/ cut steer the shots and the figure/);
  assert.throws(() => prev(e, 'hangar', { shots: ['eye'], floor: 'high' }), /floor must be a height/);
  assert.throws(() => prev(e, 'hangar', { shots: ['eye'], at: [1] }), /at must be a point \[x, z\]/);
  assert.throws(() => prev(e, 'hangar', { shots: ['eye'], floor: 0, at: [1, 1] }), /floor and at both choose the floor/);
  assert.throws(() => prev(e, 'hangar', { shots: ['plan'], cut: 'roof' }), /cut must be true, false/);
  assert.throws(() => prev(e, 'hangar', { shots: ['plan'], cut: -2 }), /cut must be true, false/);
});

test('reply: option parsers (unit level)', () => {
  assert.throws(() => normShots([{ shot: 'walk', frames: 4, height: -1 }]), /height must be a length above 0/);
  assert.throws(() => normShots([{ shot: 'plan', height: 1 }]), /height is the eye height of eye and walk shots/);
  const notes = [];
  assert.equal(normShots([{ shot: 'eye', count: 8 }], notes)[0].count, 6);
  assert.deepEqual(notes, ['eye count 8 capped at 6']);
  assert.deepEqual(fogSpec({ near: 2, far: 9 }, 100, null).kind, 'linear');
  assert.throws(() => fogSpec({ start: 5, end: 3 }, 100, null, (v) => `${v / 32} m`), /start 0\.15625 m, end 0\.09375 m/);
  assert.throws(() => skySpec([1], null), /sky must be true or/);
  assert.deepEqual(figureSpec(undefined), { on: false, spots: null });
  assert.deepEqual(figureSpec([[1, 2], [3, 0, 4]]).spots, [[1, 2], [3, 0, 4]]);
  assert.deepEqual(steerSpec({ cut: false }), { cut: false });
  assert.equal(placeSize({}), 192);
  assert.equal(placeSize({ shots: ['eye'] }), 384);
  assert.equal(placeSize({ views: ['iso'] }), 384);
  assert.equal(placeSize({ views: ['iso', 'top'] }), 192);
  assert.equal(placeSize({ size: 100, shots: true }), 100);
  assert.deepEqual(placeViews({ view: 'top', fog: true }), ['top']);
  assert.equal(placeViews({ view: 'top', shots: true }), undefined);
});

// ---------- 6. figures ----------
test('figure: beside the line of sight, never inside a solid, none inside a prop (item 7)', () => {
  const e = new Engine({ home: tmp() });
  create(e, 'hangar', HANGAR);
  const r = prev(e, 'hangar', { shots: [{ shot: 'eye', count: 3 }], figure: true });
  const solids = aabbs(HANGAR).filter((b) => b.name !== 'floor');
  assert.ok(r.figures.length >= 2 && r.figures.length <= 3, `${r.figures.length} figures`);
  for (const f of r.figures) {
    for (const b of solids) for (const h of [0.2, 0.9, 1.6]) assert.ok(!inside(b, f[0], f[1] + h, f[2]), `figure ${f} inside ${b.name}`);
    assert.ok(Math.abs(f[1]) < 0.05, 'on the floor');
  }
  // off the centre line of its eye shot: the figure is not dead ahead
  const first = eyes(r)[0], fig = r.figures[0];
  const fwd = [first.look[0] - first.pos[0], first.look[2] - first.pos[2]], to = [fig[0] - first.pos[0], fig[2] - first.pos[2]];
  const cross = Math.abs(fwd[0] * to[1] - fwd[1] * to[0]) / (Math.hypot(...fwd) * Math.hypot(...to));
  assert.ok(cross > 0.12, `the figure is off the line of sight (sin ${cross.toFixed(2)})`);
  // a prop (no floor to stand on): beside it at ground level
  create(e, 'prop', [box(0.5, 0.5, 0.5, [0, 0, 0]), box(0.2, 0.3, 0.2, [0, 0.5, 0])]);
  const p = prev(e, 'prop', { shots: ['plan'], figure: true });
  assert.ok(p.figures[0][0] > 0.25 + 0.3, `the figure stands beside the prop (x ${p.figures[0][0]})`);
  assert.equal(p.figures[0][1], 0);
  assert.match(p.notes.join(' '), /beside the model at ground level/);
  // a small room gets fewer figures instead of one on top of another
  create(e, 'closet', [box(3, 0.2, 3, [0, -0.2, 0], 'floor'), box(3, 3, 0.2, [0, 0, -1.6]), box(3, 3, 0.2, [0, 0, 1.6]), box(0.2, 3, 3, [-1.6, 0, 0]), box(0.2, 3, 3, [1.6, 0, 0]), box(3.4, 0.2, 3.4, [0, 3, 0], 'roof')]);
  const c = prev(e, 'closet', { shots: [{ shot: 'eye', count: 3 }], figure: true });
  for (let i = 0; i < c.figures.length; i++) for (let j = i + 1; j < c.figures.length; j++) assert.ok(Math.hypot(c.figures[i][0] - c.figures[j][0], c.figures[i][2] - c.figures[j][2]) >= 2.4, 'figures stay apart');
});

// ---------- 7. software and three.js agree ----------
class RecordingService {
  constructor() { this.jobs = []; }
  async render(glbs, opts) { this.jobs.push({ glbs, opts }); return { shots: opts.shots.map(() => ({ rgba: new Uint8Array(opts.width * opts.height * 4), drawn: 0 })), info: { kind: 'gpu' }, ao: opts.ao ? 'on' : 'off', ms: {} }; }
}
const withRec = async (fn) => { const rec = new RecordingService(), old = setPreviewService(rec); try { await fn(rec); } finally { setPreviewService(old); } };

test('parity: the same default tile size in both renderers, with fog / sky / figure and with views (item 9)', async () => {
  await withRec(async (rec) => {
    const e = new Engine({ home: tmp() });
    create(e, 'hangar', HANGAR);
    const cases = [{ fog: true }, { sky: true, views: ['iso', 'top'] }, { figure: true, views: ['iso'] }, { shots: ['eye', 'plan'], fog: true }, { fog: true, views: ['iso', 'front', 'side'] }];
    for (const [i, c] of cases.entries()) {
      const sw = e.run('model_preview', { name: 'hangar', renderer: 'software', ...c });
      await e.run('model_preview', { name: 'hangar', renderer: 'three', ...c });
      const want = placeSize(c), tiles = sw.views.length, dec = decodePNG(sw.image);
      assert.equal(rec.jobs[i].opts.width, want, `case ${i}: three tile ${rec.jobs[i].opts.width}`);
      assert.ok(dec.width >= want * Math.min(tiles, 3) && dec.width < want * Math.min(tiles, 3) + 80, `case ${i}: software sheet ${dec.width} px wide for ${tiles} tiles of ${want}`);
    }
  });
});

test('three.js: a roofed place sends a second, cut .glb for plan and aerial; the figure is the last extra; the reply names the lighting (items 1, 11)', async () => {
  await withRec(async (rec) => {
    const e = new Engine({ home: tmp() });
    create(e, 'hangar', HANGAR);
    const a = { name: 'hangar', renderer: 'three', shots: ['eye', 'plan', 'aerial'], figure: true, size: 64 };
    const sw = e.run('model_preview', { ...a, renderer: 'software' });
    const th = await e.run('model_preview', a);
    const { glbs, opts } = rec.jobs[0];
    assert.equal(glbs.length, 3, 'model + section + figure');
    assert.ok(glbs[1].length < glbs[0].length, 'the cut model is smaller than the whole one');
    assert.deepEqual(opts.extras, [2]);
    const planIdx = opts.cams.findIndex((c) => c.type === 'ortho');
    assert.equal(opts.shots[planIdx][0], 1, 'the plan is drawn from the cut .glb');
    assert.equal(opts.shots[0][0], 0, 'eye shots from the whole one');
    assert.equal(opts.shots[opts.shots.length - 1][0], 1, 'the aerial too');
    assert.deepEqual(th.section, sw.section, 'the same section in both renderers');
    assert.deepEqual(th.shots, sw.shots);
    assert.match(th.lighting, /^exterior_day \(the default for places/);
    await e.run('model_preview', { ...a, lighting: 'interior' });
    assert.equal(rec.jobs[1].opts.lighting, 'interior');
    const t2 = await e.run('model_preview', { ...a, lighting: 'interior' });
    assert.equal(t2.lighting, 'interior');
    // cut:false: one glb for the model, no section glb
    await e.run('model_preview', { ...a, cut: false });
    assert.equal(rec.jobs[rec.jobs.length - 1].glbs.length, 2);
    // hide: the filtered model is what the page gets
    const h = await e.run('model_preview', { ...a, hide: ['roof'] });
    assert.ok(h.triangles < th.triangles);
    assert.equal(rec.jobs[rec.jobs.length - 1].glbs.length, 2, 'no roof, no section');
  });
});

test('three.js: more tiles than the page can draw in its time are cut, and the reply says which (item 13)', async () => {
  await withRec(async (rec) => {
    const e = new Engine({ home: tmp() });
    create(e, 'hangar', HANGAR);
    const keep = process.env.AGENT_ART_PREVIEW_TILE_BUDGET;
    process.env.AGENT_ART_PREVIEW_TILE_BUDGET = String(144 * 4);   // four tiles of this 144-triangle model
    try {
      const r = await e.run('model_preview', { name: 'hangar', renderer: 'three', shots: [{ shot: 'eye', count: 3 }, 'plan', 'aerial', { shot: 'walk', frames: 3 }], size: 64 });
      assert.equal(rec.jobs[0].opts.cams.length, 4);
      assert.deepEqual(r.tiles_cut, ['eye 3', 'walk 1', 'walk 2', 'walk 3'], 'kept the first eye, the plan, the aerial and the next eye');
      assert.match(r.notes.join(' '), /three draws 4 of 8 tiles/);
      assert.equal(r.views.length, 4);
    } finally { if (keep === undefined) delete process.env.AGENT_ART_PREVIEW_TILE_BUDGET; else process.env.AGENT_ART_PREVIEW_TILE_BUDGET = keep; }
    assert.equal(tileBudget({ AGENT_ART_PREVIEW_TIMEOUT_MS: '60000' }), 30e6);
    assert.equal(tileBudget({}), 15e6);
  });
});

// ---------- 8. cost ----------
test('cost: the analysis works on a thinned copy of a huge scene that keeps every wall and floor', () => {
  const N = 40000, pos = [], idx = [], nrm = [];
  const quad = (x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3) => { const b = pos.length / 3; pos.push(x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3); for (let i = 0; i < 4; i++) nrm.push(0, 1, 0); idx.push(b, b + 1, b + 2, b, b + 2, b + 3); };
  quad(-5000, 0, -5000, 5000, 0, -5000, 5000, 0, 5000, -5000, 0, 5000);   // one big floor quad (px)
  quad(-5000, 0, -5000, -5000, 3000, -5000, 5000, 3000, -5000, 5000, 0, -5000);   // a big wall
  for (let i = 0; i < N; i++) { const x = ((i * 37) % 200) * 40 - 4000, z = Math.floor(i / 200) * 30 - 4000; quad(x, 0, z, x + 3, 0, z, x + 3, 5, z + 3, x, 5, z + 3); }
  const g = { tex: { width: 1, height: 1, data: new Uint8ClampedArray([200, 200, 200, 255]) }, pos, nrm, uv: new Array((pos.length / 3) * 2).fill(0), idx };
  const an = analyse([g], 32), proxy = proxyGroups([g], an, 5000);
  const tris = (gs) => gs.reduce((s, x) => s + x.idx.length / 3, 0);
  assert.ok(tris(proxy) <= 7000 && tris(proxy) < tris([g]) / 4, `thinned to ${tris(proxy)} of ${tris([g])} triangles`);
  const areaOf = (P, f) => { const ux = P[f[1] * 3] - P[f[0] * 3], uy = P[f[1] * 3 + 1] - P[f[0] * 3 + 1], uz = P[f[1] * 3 + 2] - P[f[0] * 3 + 2], vx = P[f[2] * 3] - P[f[0] * 3], vy = P[f[2] * 3 + 1] - P[f[0] * 3 + 1], vz = P[f[2] * 3 + 2] - P[f[0] * 3 + 2]; return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2; };
  let bigKept = 0;
  for (let f = 0; f < proxy[0].idx.length; f += 3) if (areaOf(proxy[0].pos, [proxy[0].idx[f], proxy[0].idx[f + 1], proxy[0].idx[f + 2]]) > 1e6) bigKept++;
  assert.equal(bigKept, 4, 'the floor and the wall (two triangles each) are kept');
  const S = buildSolids(proxy, an, 32);
  const hit = S.trace([-4900, 100, 0], [1, 0, 0], 3000);
  assert.ok(Number.isFinite(hit) || hit === Infinity, 'rays run on the thinned copy');
  assert.equal(S.trace([0, 4000, 0], [0, 1, 0], 100), Infinity);
  assert.ok(S.count > 0 && S.count <= tris(proxy), `the ray index holds the thinned triangles that overlap the footprint (${S.count})`);
});

test('cost: a 300 000 triangle place preview stays within 3x of the plain preview (cpu time)', { timeout: 300000 }, () => {
  const e = new Engine({ home: tmp() });
  const parts = [box(100, 0.3, 100, [0, -0.3, 0], 'floor')];
  for (let i = 0; i < 150; i++) parts.push({ type: 'cylinder', r: 0.6, h: 2.5 + (i % 4), segments: 256, at: [-45 + (i % 15) * 6.4, 0, -45 + Math.floor(i / 15) * 9], texture: '#8fb7c9' });
  create(e, 'dense', parts);
  const cpu = (fn) => { const c0 = process.cpuUsage(); fn(); const c = process.cpuUsage(c0); return (c.user + c.system) / 1000; };
  const plain = () => e.run('model_preview', { name: 'dense', renderer: 'software', size: 192 }), place = () => e.run('model_preview', { name: 'dense', renderer: 'software', size: 192, shots: ['eye', 'plan', 'aerial'] });
  plain(); place();   // warm
  const p = Math.min(cpu(plain), cpu(plain)), q = Math.min(cpu(place), cpu(place));
  assert.ok(e.run('model_preview', { name: 'dense', renderer: 'software', size: 64 }).triangles > 100000);
  assert.ok(q < 3 * p + 400, `place ${q.toFixed(0)} ms vs plain ${p.toFixed(0)} ms of cpu`);
});

// ---------- 9. perspective-correct vertex AO (software, place previews only) ----------
test('pcAO: perspective-correct vertex AO only when asked; the default blend is unchanged (item 10)', () => {
  const g = { tex: { width: 1, height: 1, data: new Uint8ClampedArray([200, 200, 200, 255]) }, pos: [-400, 0, -20, 400, 0, -20, 400, 0, -3000, -400, 0, -3000], nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], uv: [0, 0, 1, 0, 1, 1, 0, 1], idx: [0, 1, 2, 0, 2, 3], ao: [0, 0, 1, 1] };
  const cam = makeCamera({ pos: [0, 54, 100], look: [0, 40, -500], fov: 65 }, 64, 64, [], {});
  const a = renderCamera([g], cam, 64, 64, {}), b = renderCamera([g], cam, 64, 64, { pcAO: false }), c = renderCamera([g], cam, 64, 64, { pcAO: true });
  assert.deepEqual(Buffer.from(a.data), Buffer.from(b.data), 'without the flag: the old output');
  let diff = 0;
  for (let i = 0; i < a.data.length; i += 4) diff += Math.abs(a.data[i] - c.data[i]);
  assert.ok(diff > 500, `the flag changes the interpolation on a long receding triangle (${diff})`);
});

// Design-first hero path (art_fp design / hero / arm / animate / critique) and the fp2d friction fixes:
// any gun layout on a ruler canvas, anchors with a direction, a game-frame pose with shaded mitten arms
// to the frame edge, transform-preset clips with drawings switching only at authored keys, PNG + GIF
// output with fx, a composed-frame critique; plus the sweep-path fixes (near plane, empty keys, eject
// events, range, thresholds, sight warnings, palm thumb / block templates).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { rangeArg } from '../src/fpops.js';
import { classClips } from '../src/fpclips.js';
import { cardMap, layoutOf, withAxes, HERO_FRAME } from '../src/fphero.js';
import { READ_ONLY } from '../src/activity.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-fp2dv2-'));
const engine = () => new Engine({ home: tmp() });
const layer = (d, n) => d.layers.find((l) => l.name === n);
const opaque = (L) => { let n = 0; for (let i = 3; i < L.data.length; i += 4) if (L.data[i] >= 128) n++; return n; };

/** A small original layout (bullpup-ish: drum behind the grip) drawn on the design canvas. */
function drawDesign(e, name = 'scrap') {
  const r = e.run('fp_design', { name });
  e.run('draw', { canvas: `${name}_design`, layer: 'art', commands: [
    { op: 'rect', x: 40, y: 50, w: 200, h: 18, color: '#4a4f45', fill: true },
    { op: 'rect', x: 10, y: 55, w: 40, h: 6, color: '#2f3230', fill: true },
    { op: 'polygon', points: [[170, 68], [184, 68], [192, 100], [178, 100]], color: '#5a3a28' },
  ] });
  e.run('draw', { canvas: `${name}_design`, layer: 'mag', commands: [{ op: 'rect', x: 120, y: 68, w: 14, h: 30, color: '#6a5a30', fill: true }] });
  e.run('fp_anchors', { canvas: `${name}_design`, set: { grip: { at: [180, 74], axis: 75 }, muzzle: [11, 58], support: [80, 68], mag_well: [127, 68], sight: [150, 48] } });
  return r;
}
function heroSet(e, name = 'scrap') {
  drawDesign(e, name);
  e.run('fp_hero', { name, pose: 'hip' });
  e.run('fp_arm', { canvas: `${name}_hip`, side: 'right', fingerless: true });
  e.run('fp_arm', { canvas: `${name}_hip`, side: 'left', fingerless: true });
}

test('fp hero: the design canvas is a ruler + hand ghost (no stock gun), anchors carry a direction', () => {
  const e = engine();
  const r = e.run('fp_design', { name: 'scrap' });
  const d = e.get('scrap_design');
  assert.deepEqual(d.layers.map((l) => l.name).filter((n) => n !== 'guides'), ['art', 'mag']);
  assert.equal(opaque(layer(d, 'art')), 0, 'no stock gun drawn unless asked');
  assert.ok(opaque(layer(d, 'guides')) > 0, 'ruler / hand ghost on the guides layer');
  assert.match(JSON.stringify(r), /px_per_cm|cm/);
  drawDesign(e, 'scrap2');
  const an = withAxes(e.get('scrap2_design').meta.fphero.anchors);
  assert.equal(an.grip.axis, 75);
  assert.ok(Number.isFinite(an.muzzle.axis) && Number.isFinite(an.mag_well.axis), 'default axes from the bore');
  assert.throws(() => e.run('fp_design', { name: '../x' }), /name/);
});

test('fp hero: layouts are read from the anchors (bullpup, top mag, single hand), not forced to a rifle', () => {
  const base = { grip: { at: [180, 74] }, muzzle: { at: [10, 58] } };
  assert.equal(layoutOf({ ...base, support: { at: [80, 66] }, mag_well: { at: [120, 68] } }).layout, 'conventional');
  assert.equal(layoutOf({ ...base, support: { at: [80, 66] }, mag_well: { at: [215, 70] } }).layout, 'bullpup');
  assert.equal(layoutOf({ ...base, mag_well: { at: [120, 40] } }).layout, 'top_or_side_mag');
  assert.equal(layoutOf(base).layout, 'single_hand');
});

test('fp hero: the card map is exact at grip / muzzle and invertible', () => {
  const m = cardMap([180, 74], [11, 58], [284, 186], [154, 131], 0.55);
  for (const [a, b] of [[[180, 74], [284, 186]], [[11, 58], [154, 131]]]) { const q = m.fwd(a); assert.ok(Math.hypot(q[0] - b[0], q[1] - b[1]) < 0.01); }
  const p = [100, 60], q = m.inv(m.fwd(p));
  assert.ok(Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.05);
});

test('fp hero: the hip pose stamps the design in the game frame, arms block on the anchors to the frame edge', () => {
  const e = engine();
  drawDesign(e);
  const h = e.run('fp_hero', { name: 'scrap', pose: 'hip' });
  assert.equal(h.size, `${HERO_FRAME[0]}x${HERO_FRAME[1]}`);
  const d = e.get('scrap_hip');
  assert.ok(opaque(layer(d, 'gun')) > 500 && opaque(layer(d, 'mag')) > 20, 'design + mag stamped on their layers');
  const g = h.anchors.grip.at, mz = h.anchors.muzzle.at;
  assert.ok(g[0] > mz[0] && g[1] > mz[1], 'grip lower right of the muzzle');
  assert.ok(Math.hypot(mz[0] - d.width / 2, mz[1] - d.height / 2) > 12, 'hip muzzle not on the crosshair');
  const ar = e.run('fp_arm', { canvas: 'scrap_hip', side: 'right', fingerless: true });
  assert.equal(ar.wrist_bend_deg, 0);
  assert.ok(ar.entry[0] >= d.width - 1 || ar.entry[1] >= d.height - 1, 'forearm reaches the frame edge');
  assert.ok(ar.hand_len_px > 60, 'big hands (2-3x the old templates)');
  e.run('fp_arm', { canvas: 'scrap_hip', side: 'left' });
  const hands = e.get('scrap_hip').meta.fphero.hands;
  assert.deepEqual(Object.keys(hands).sort(), ['left', 'right']);
  assert.equal(hands.right.thumb, 'near');
  // the arm block is cut by the frame, never outlined along it
  const front = layer(e.get('scrap_hip'), 'front'), W = d.width, H = d.height;
  let dark = 0, edge = 0;
  for (let x = 0; x < W; x++) { const i = ((H - 1) * W + x) * 4; if (front.data[i + 3] < 128) continue; edge++; if (front.data[i] + front.data[i + 1] + front.data[i + 2] < 60) dark++; }
  assert.ok(edge > 10 && dark / edge < 0.5, `bottom edge is sleeve, not outline (${dark}/${edge})`);
});

test('fp hero: wrist checks warn on a bent wrist; a wrist outside the frame enters right there', () => {
  const e = engine();
  drawDesign(e);
  e.run('fp_hero', { name: 'scrap', pose: 'hip' });
  const warn = e.run('fp_arm', { canvas: 'scrap_hip', side: 'right', entry: [0, 216] });
  assert.ok(warn.wrist_bend_deg > 30 && warn.wrist_bend_deg <= 45);
  assert.match(JSON.stringify(warn.warnings), /wrist bent .* \(warn/);
  const bent = e.run('fp_arm', { canvas: 'scrap_hip', side: 'right', entry: [200, 0] });
  assert.ok(bent.wrist_bend_deg > 45);
  assert.match(JSON.stringify(bent.warnings), /wrist bent .* \(fail/);
  const c = e.run('fp_critique', { name: 'scrap', clips: ['idle'] });
  assert.ok(c.issues.some((i) => i.level === 'fail' && /wrist/.test(i.check + i.issue)), 'critique fails a broken wrist');
  const out = e.run('fp_arm', { canvas: 'scrap_hip', side: 'left', hand: 'mag', at: [150, 205], axis: 95 });
  assert.ok(Math.hypot(out.entry[0] - out.wrist[0], out.entry[1] - out.wrist[1]) < 3, `entry ${out.entry} next to the wrist ${out.wrist}`);
  assert.throws(() => e.run('fp_arm', { canvas: 'scrap_hip', hand: 'claw' }), /hand:/);
  assert.throws(() => e.run('fp_arm', { canvas: 'scrap_design' }), /not a hero pose/);
});

test('fp hero: animate writes PNG sequences, GIFs, a manifest with sockets / events and a passing critique', () => {
  const e = engine();
  heroSet(e);
  const out = path.join(tmp(), 'hero');
  const r = e.run('fp_animate', { name: 'scrap', out, clips: ['idle', 'fire', 'reload', 'ads'] });
  for (const c of ['idle', 'fire', 'reload', 'ads']) {
    assert.ok(fs.existsSync(path.join(out, c, `${c}_000.png`)), `${c} frames`);
    const gif = fs.readFileSync(path.join(out, `${c}.gif`));
    assert.equal(gif.subarray(0, 6).toString(), 'GIF89a');
  }
  const man = JSON.parse(fs.readFileSync(path.join(out, 'scrap.fphero.json'), 'utf8'));
  assert.ok(man.clips.fire.events.some((ev) => ev.e === 'shot') && man.clips.fire.events.some((ev) => ev.e === 'eject'));
  assert.ok(man.clips.reload.events.some((ev) => ev.e === 'mag_out'));
  assert.ok(man.clips.fire.sockets[0].muzzle, 'per-frame sockets');
  assert.ok(r.critique.pass, JSON.stringify(r.critique.issues));
  assert.ok(r.critique.metrics.recoil_px >= 5, 'recoil visible');
  assert.ok(r.critique.metrics.reload_min_gun_visible > 50, 'reload stays on screen');
  assert.ok(fs.existsSync(r.contact));
  // fire: the flash fx is in frame 0 (a bright pixel near the muzzle that the idle frame does not have)
  const f0 = decodePNG(fs.readFileSync(path.join(out, 'fire', 'fire_000.png')));
  const m = man.clips.fire.sockets[0].muzzle;
  let hot = 0;
  for (let y = Math.max(0, Math.round(m[1]) - 12); y < Math.min(f0.height, Math.round(m[1]) + 12); y++) for (let x = Math.max(0, Math.round(m[0]) - 24); x < Math.min(f0.width, Math.round(m[0]) + 4); x++) { const i = (y * f0.width + x) * 4; if (f0.data[i] > 220 && f0.data[i + 1] > 150) hot++; }
  assert.ok(hot > 3, 'muzzle flash drawn');
});

test('fp hero: moved poses continue the arms past the frame edge (no floating forearms)', () => {
  const e = engine();
  heroSet(e);
  const out = path.join(tmp(), 'hero');
  e.run('fp_animate', { name: 'scrap', out, clips: ['ads'], background: null });
  const f = decodePNG(fs.readFileSync(path.join(out, 'ads', 'ads_010.png')));
  const hip = decodePNG(fs.readFileSync(path.join(out, 'ads', 'ads_000.png')));
  const bottom = (img) => { let n = 0; for (let x = 0; x < img.width; x++) if (img.data[((img.height - 1) * img.width + x) * 4 + 3] >= 128) n++; return n; };
  assert.ok(bottom(hip) > 20);
  assert.ok(bottom(f) >= bottom(hip) * 0.6, `arms still reach the bottom edge in ADS (${bottom(f)} vs ${bottom(hip)})`);
});

test('fp hero: authored reload keys switch drawings only at keys; poses from another pose keep pixels + anchors', () => {
  const e = engine();
  heroSet(e);
  const p = e.run('fp_hero', { name: 'scrap', pose: 'reload_out', from: 'hip' });
  assert.match(p.note, /started from/);
  assert.deepEqual(e.get('scrap_reload_out').meta.fphero.anchors, e.get('scrap_hip').meta.fphero.anchors);
  assert.equal(opaque(layer(e.get('scrap_reload_out'), 'gun')), opaque(layer(e.get('scrap_hip'), 'gun')));
  assert.throws(() => e.run('fp_hero', { name: 'scrap', pose: 'x', from: 'nope' }), /no pose "nope"/);
  const out = path.join(tmp(), 'hero');
  const r = e.run('fp_animate', { name: 'scrap', out, clips: ['reload'] });
  assert.ok(!r.clips.reload.note, 'authored keys, no synth note');
  const man = JSON.parse(fs.readFileSync(path.join(out, 'scrap.fphero.json'), 'utf8'));
  assert.ok(man.clips.reload.poses.includes('reload_out'));
});

test('fp hero: critique is read-only and composite renders a hero frame, a sequence and a GIF', () => {
  assert.ok(READ_ONLY.has ? READ_ONLY.has('fp_critique') : READ_ONLY.includes('fp_critique'));
  const e = engine();
  heroSet(e);
  const c = e.run('fp_critique', { name: 'scrap', clips: ['idle', 'fire'] });
  assert.equal(typeof c.pass, 'boolean');
  assert.ok(c.metrics.coverage > 0 && c.metrics.arm_to_gun > 0);
  const dir = tmp();
  const k = e.run('fp_composite', { hero: 'scrap', clip: 'fire', frame: 0, path: dir, zoom: 1 });
  assert.equal(k.size, '384x216');
  assert.ok(k.files > 1 && fs.existsSync(k.gif));
});

test('fp sweep fixes: near-plane views raise a clear error, empty keys raise a clear error', () => {
  const e = engine();
  assert.throws(() => e.run('fp_template', { kind: 'gun', name: 'g', class: 'rifle', view: 'three_quarter_front' }), /near plane|design-first/);
  e.run('fp_template', { kind: 'gun', name: 'blank', class: 'smg' });
  assert.throws(() => e.run('fp_sweep2d', { out: path.join(tmp(), 'o'), sources: ['blank'] }), /empty/);
});

test('fp sweep fixes: eject events on gun fire clips, range overrides, threshold args', () => {
  for (const cls of ['pistol', 'smg', 'rifle']) assert.ok(classClips(cls).fire.events.some((ev) => ev.e === 'eject'), `${cls} fire ejects`);
  assert.deepEqual(rangeArg({ yaw: [-30, 30, 15] }), { yaw: [-30, 30, 15] });
  assert.equal(rangeArg(undefined), null);
  assert.throws(() => rangeArg({ yaw: [30, -30, 5] }), /range.yaw/);
  assert.throws(() => rangeArg([1, 2]), /range/);
});

test('fp templates: arm blocks scale up, palm view records the thumb side, notes are per view', () => {
  const e = engine();
  const a = e.run('fp_template', { kind: 'arm', part: 'hand', name: 'mitt', canvas: 'mittc', block: true, scale: 2 });
  assert.equal(e.get('mittc').meta.fp2d.scale, 2);
  assert.ok(opaque(e.get('mittc').layers[0]) > 0 || e.get('mittc').layers.some((l) => l.name !== 'guides' && opaque(l) > 0), 'block drawn');
  const side = e.run('fp_template', { kind: 'gun', name: 'gs', class: 'smg', view: 'side' });
  const top = e.run('fp_template', { kind: 'gun', name: 'gt', class: 'smg', view: 'top' });
  assert.notEqual(side.note, top.note, 'notes differ per view');
  assert.ok(a.block, 'reply says a block is on the layers');
  e.run('fp_template', { kind: 'arm', part: 'hand', name: 'mitt', canvas: 'palmc', view: 'palm' });
  assert.equal(e.get('palmc').meta.fp2d.thumb, 'down');
  assert.equal(e.get('mittc').meta.fp2d.thumb, 'up');
});

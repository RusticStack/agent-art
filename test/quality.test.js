// Quality tooling: critique, shade, cells, rotsprite, scale2x, render sizing, docs/help.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync as readSizeFile } from 'node:fs';
const TOOL_LIST_SIZE = JSON.parse(readSizeFile(new URL('./tool-list-size.json', import.meta.url), 'utf8')).size;
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { helpText, opUsage, SIGS } from '../src/docs.js';
import { COMMAND_NAMES } from '../src/doc.js';
import { SKILLS, skillFile } from '../src/skills.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-q-'));
const ids = (r) => r.issues.map((i) => i.id);

test('critique: flags noise, seams, pillow shading, animation drift; clean art passes', () => {
  const e = new Engine({ home: tmp() });
  e.run('create', { name: 'noisy', width: 16 });
  e.run('draw', { canvas: 'noisy', commands: [{ op: 'noise', colors: ['#202020', '#808080', '#e0e0e0', '#a04040'] }] });
  assert.ok(ids(e.run('critique', { canvas: 'noisy' })).includes('noisy'));
  e.run('create', { name: 'seam', width: 16 });
  e.run('draw', { canvas: 'seam', commands: [{ op: 'gradient', colors: ['#000000', '#404040', '#808080', '#c0c0c0', '#ffffff'], direction: 'horizontal', dither: 'none' }] });
  assert.ok(ids(e.run('critique', { canvas: 'seam', kind: 'texture' })).includes('tiling_seam'));
  e.run('create', { name: 'cob', width: 16 });
  e.run('draw', { canvas: 'cob', commands: [{ op: 'cells', colors: ['#3a3a44', '#55555f', '#70707a', '#90909a'], gap_color: '#22222a', size: 5, seed: 3 }] });
  assert.ok(!ids(e.run('critique', { canvas: 'cob' })).includes('tiling_seam'));
  // pillow: brightness rings following the outline
  e.run('create', { name: 'pillow', width: 24 });
  e.run('draw', { canvas: 'pillow', commands: [
    { op: 'rect', x: 2, y: 2, w: 20, h: 20, color: '#402020' }, { op: 'rect', x: 4, y: 4, w: 16, h: 16, color: '#703030' },
    { op: 'rect', x: 7, y: 7, w: 10, h: 10, color: '#a04848' }, { op: 'rect', x: 10, y: 10, w: 4, h: 4, color: '#d07070' },
  ] });
  assert.ok(ids(e.run('critique', { canvas: 'pillow', kind: 'sprite' })).includes('pillow_shading'));
  // shaded with one light direction: no pillow
  e.run('create', { name: 'ball', width: 24 });
  e.run('draw', { canvas: 'ball', commands: [{ op: 'ellipse', x: 2, y: 2, w: 20, h: 20, color: '#703030' }, { op: 'shade', colors: ['#301010', '#502020', '#703030', '#a04848', '#d07070'] }, { op: 'outline', color: '#200808' }] });
  const ball = e.run('critique', { canvas: 'ball' });
  assert.ok(!ids(ball).includes('pillow_shading'), JSON.stringify(ball.issues));
  assert.ok(!ids(ball).includes('weak_outline'));
  // animation drift
  e.run('create', { name: 'anim', width: 16, frames: 3 });
  e.run('draw', { canvas: 'anim', frame: 0, commands: [{ op: 'rect', x: 4, y: 4, w: 8, h: 10, color: '#888' }] });
  e.run('draw', { canvas: 'anim', frame: 1, commands: [{ op: 'rect', x: 4, y: 4, w: 8, h: 10, color: '#888' }] });
  e.run('draw', { canvas: 'anim', frame: 2, commands: [{ op: 'rect', x: 1, y: 1, w: 14, h: 15, color: '#f0f' }, { op: 'rect', x: 2, y: 2, w: 4, h: 4, color: '#0ff' }, { op: 'rect', x: 8, y: 8, w: 4, h: 4, color: '#ff0' }] });
  const an = e.run('critique', { canvas: 'anim' });
  assert.ok(ids(an.animation).includes('volume_drift'));
  assert.ok(ids(an.animation).includes('duplicate_frames'));
  assert.ok(ids(an.animation).includes('palette_drift'));
});

test('shade: one light direction, full ramp, only of-colors', () => {
  const e = new Engine({ home: tmp() });
  e.run('create', { name: 's', width: 24 });
  const ramp = ['#100000', '#400000', '#800000', '#c00000', '#ff0000'];
  e.run('draw', { canvas: 's', commands: [{ op: 'ellipse', x: 2, y: 2, w: 20, h: 20, color: '#800000' }, { op: 'rect', x: 0, y: 0, w: 2, h: 2, color: '#00ff00' }, { op: 'shade', colors: ramp, of: '#800000' }] });
  const used = new Set(e.run('info', { canvas: 's' }).colors.top.map((c) => c.color));
  for (const c of ramp) assert.ok(used.has(c), `ramp color ${c} used`);
  assert.ok(used.has('#00ff00'), 'other colors untouched');
  const lum = (x, y) => { const r = e.run('read', { canvas: 's', x, y, w: 1, h: 1 }); return parseInt(r.legend[r.rows[0]].slice(1, 3), 16); };
  assert.ok(lum(7, 7) > lum(16, 16), 'top-left lit, bottom-right dark');
  assert.throws(() => e.run('draw', { canvas: 's', commands: [{ op: 'shade', colors: ramp, of: '#123456' }] }), /no pixels to shade/);
});

test('rotate angle (rotsprite) and scale2x keep the palette', () => {
  const e = new Engine({ home: tmp() });
  e.run('create', { name: 'r', width: 24 });
  e.run('draw', { canvas: 'r', commands: [{ op: 'rect', x: 10, y: 4, w: 4, h: 16, color: '#c0c0c0', outline: '#202020' }] });
  const before = e.run('info', { canvas: 'r' }).colors.unique;
  const r = e.run('draw', { canvas: 'r', commands: [{ op: 'rotate', angle: 45 }] });
  assert.match(r.notes.join(), /rotated 45/);
  const info = e.run('info', { canvas: 'r' });
  assert.ok(info.colors.unique <= before, 'no new colors');
  assert.equal(e.run('read', { canvas: 'r', x: 12, y: 2, w: 1, h: 1 }).rows[0], '.', 'top of the bar moved away');
  e.run('create', { name: 'u', width: 8, frames: 2 });
  e.run('draw', { canvas: 'u', frame: 1, commands: [{ op: 'ellipse', x: 1, y: 1, w: 6, h: 6, color: '#0a0' }] });
  e.run('transform', { canvas: 'u', action: 'scale', factor: 4, method: 'scale2x' });
  const d = e.get('u');
  assert.deepEqual([d.width, d.height, d.frameHeight], [32, 64, 32]);
  assert.equal(e.run('read', { canvas: 'u', frame: 0, x: 0, y: 28, w: 32, h: 4 }).rows.join('').replace(/\./g, ''), '', 'frame 0 stays empty (no bleed)');
  assert.throws(() => e.run('transform', { canvas: 'u', action: 'scale', factor: 5, method: 'scale2x' }), /factor 2, 3, 4, 6 or 8/);
});

test('render: small canvases stay small, big ones become downsampled overviews', () => {
  const e = new Engine({ home: tmp() });
  e.run('create', { name: 'tiny', width: 16 });
  const t = e.run('render', { canvas: 'tiny' });
  assert.equal(decodePNG(t.image).width, 256);
  e.run('create', { name: 'big', width: 1600, height: 900, background: '#335' });
  const b = e.run('render', { canvas: 'big' });
  assert.equal(b.scale, '1/4');
  assert.ok(decodePNG(b.image).width <= 512);
  const z = e.run('render', { canvas: 'big', x: 0, y: 0, w: 32, h: 32 });
  assert.equal(z.scale, 16);
});

test('draw feedback: unknown fields noted, errors carry usage', () => {
  const e = new Engine({ home: tmp() });
  e.run('create', { name: 'c', width: 8 });
  const r = e.run('draw', { canvas: 'c', commands: [{ op: 'rect', x: 0, y: 0, w: 2, h: 2, color: '#fff', colour: '#f00' }] });
  assert.match(r.notes.join(), /unknown field\(s\) colour/);
  assert.throws(() => e.run('draw', { canvas: 'c', commands: [{ op: 'shade', colors: ['#000'] }] }), (err) => /usage: shade/.test(err.message) && /example:/.test(err.message));
});

test('docs: every command has a signature and usage; help topics and skills resolve', () => {
  for (const op of COMMAND_NAMES) {
    assert.ok(SIGS[op], `SIGS missing ${op}`);
    assert.ok(opUsage(op).includes('example:'), `example missing for ${op}`);
  }
  assert.match(helpText({}), /Topics:/);
  assert.match(helpText({ topic: 'textures' }), /cells/);
  assert.throws(() => helpText({ topic: 'nope' }), /Unknown topic/);
  for (const k of Object.keys(SKILLS)) assert.match(skillFile(k), /^---\nname: agent-art-/);
});

test('mcp: help tool, prompts and compact tool list', async () => {
  const home = tmp();
  const p = spawn(process.execPath, [path.join(ROOT, 'bin', 'agent-art.js'), 'mcp'], { env: { ...process.env, AGENT_ART_HOME: home, AGENT_ART_PORT: '1' } });
  const replies = new Map();
  let buf = '';
  p.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const m = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      replies.set(m.id, m);
    }
  });
  const send = (m) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  send({ id: 2, method: 'tools/list' });
  send({ id: 3, method: 'tools/call', params: { name: 'art_help', arguments: { op: 'cells' } } });
  send({ id: 4, method: 'prompts/list' });
  send({ id: 5, method: 'prompts/get', params: { name: 'tileable-texture' } });
  p.stdin.end();
  await new Promise((r) => p.on('close', r));
  assert.ok(replies.get(1).result.capabilities.prompts);
  const tools = replies.get(2).result.tools;
  const size = JSON.stringify(tools).length;
  // X2: the exact size is stated in ONE place, test/tool-list-size.json, written by `npm run tools:size -- --write`
  // (scripts/tool-list-size.js). The history of the number up to 47147 follows.
  assert.equal(size, TOOL_LIST_SIZE, `tool list ${size} chars, stated ${TOOL_LIST_SIZE}: a change of the tool list needs a reason; then npm run tools:size -- --write`); // T2 +160: art_hud declares its 14 less-used arguments (U1); before that: INT2 B1 merge (next/3d at FX1 + wp/B1-building-interior-tools: P1 +72 build_place action and its clause, B1 +54 places / buildings / rooms clause, measured 46900): 46774 -> 46900. B1 line: P1 46017 -> 46089, B1 46107 -> 46161. INT1 FX1 merge (INT1 at O2 + wp/FX1-effects-tools: FX1 +0, all detail in art_help 3d section fx3d, measured 46774): 46774 -> 46774. FX1 line: merge V3c + U1 (measured 46732 = 46035 + 697 for art_hud): 46035 -> 46732. INT1 O2 merge (next/3d at W3d + wp/O2-character-tools: O1 +42 over its V3d base, O2 +0, measured 46774): 46732 -> 46774. O1 (art_model figure action + one description clause: figure (characters: 3d figures); pose sheet / grip / ik and the figure format are in art_help 3d section figures; +42, measured 46077 after merging V3d): 46035 -> 46077. W3d merge (wp/W3d-volume-tools + next/3d at V3d: W3d +0, measured 46732): 46732 -> 46732. V3d merge (next/3d with U1 + the W3 / V3b / V3c line: +137 W3, +114 V3b, +18 V3c = +269 over U1; V3d itself +0, measured 46732): 46463 -> 46732. U1 (art_hud: a new tool with a real schema, the action enum and the main arguments, kept short; the rest are checked in the op and explained by art_help {topic:"hud"}; includes the "hud" topic name in art_help, +697, measured 46463): 45766 -> 46463. E5 (art_asset dress {set}: the action enum, its summary and the set param; language, prefix, project, replace are extras in art_help 3d section dressing, +45, measured 45766): 45721 -> 45766. F2.7 (art_asset options: detail is a checked extra, no longer in the schema, -28, measured 45721): 45749 -> 45721. E3 fix round (art_model description: the ground part types, paving / deck / pool / channel / fountain / planter_bed, +54, measured 45749): 45695 -> 45749. A1 (archetypes: art_asset options / design / vary, +173: the action enum, one summary, archetype / choices / seed, options detail:true (+28, round 3: what each number and constraint means, kept out of the compact menu); strict, palette, keep, count, replace, project are checked extras documented in art_help 3d section design, not schema): 45522 -> 45695. E8: art_asset critique plan param (scene: plan image) and the scene pointer in its summary (+87): 45435 -> 45522. E2: art_model description lists the architecture part types and the help section (+134): 45301 -> 45435. Before: cap = 45301 after G1 (project style: art_project brief / review actions and their options in the description (brief {name, class?}, review {name, offset?, models?, sheet?}), the style param; art_asset allow kinds: +150 measured over the E4 size, 45151 -> 45301). E4: art_model plant part types clause (+77): cap 45074 -> 45151 (measured 45151 after merging E6). E6: art_model preview env?:"pink_dusk"|"times" in the description (+30): cap 45044 -> 45074. Before E6: cap = the measured size after merging P0.6 + E1: 45044 (44920 + 124). P0.6 art_asset (new tool: critique + allow, typed params; merged after P0.1 / P0.3: 45213 measured, trimmed to 44920 by moving defaults, caps and the class list into the help topic; cap = measured + 60). E1: art_model scene / undo / page properties, the places help topic and one description clause (+124): 43993 -> 44117 measured; 44000 before; P0.1: art_model style / texel_density (schema + one description clause, +~115) paid for by tighter art_model wording (same information): 43940 -> 43993 measured; P0.3: art_model preview renderer:"three" (+58) paid for by quoting-free art_draw wording (mask / blend / symmetry values, the command example): 43960 -> 43940 measured; 43840 before the 1.0 friction fixes (art_critique intended, art_draw preview {scale, max_size}: 43777 -> 43960 measured); 43615 before model UV unwrap (art_model unwrap action + nested unwrap param: 43520 -> 43777 measured); 43145 before ElevenLabs voice acting (art_audio voice / voices + voice params: 42912 -> 43385 measured); 42915 before the docs pass + debug mode (art_fp paint mode, help topics from TOPICS: 42864 -> 42912 measured); 42845 before the limits follow-up (art_model damage note: LODs / skinned chunks / rig + skin lods and bake_ao, 42795 -> 42864 measured); 42680 before the 0.9 limits pass (art_fx aims + muzzle views, art_model close + damage lods / rigs note, art_anim disarm: 42447 -> 42795 measured); 41990 before damage + fracture (+~0.68k, 42447 measured); 40700 before art_fx (+~1.1k, 41764 measured); 40340 before melee (art_anim melee / melee_check / melee_sheet / paired + shield / pair / victim_skin / tolerance, art_model melee_* templates, help topic melee: 40107 -> 40655 measured); 40005 before the 3D fixes (art_model clips merged into one array|object key with a description, 40107 measured); 39380 before ships & structures (art_model kit / livery / generate / budget / walk_check actions, kind, hull, mood, static, split, walk, budget, class, ships-structures skill, +~0.85k, 40005 measured); 38650 before mesh processing (boolean/remesh/decimate/cluster_lod/visibility, +~0.75k, 39151 measured); 37900 before materials v2 (material action, profile/packing/tangents/lightmap/probes/thickness/vertex_colors/uv2/uv3/channel/pom, +~0.74k, 38406 measured); 37280 before art_rig 2D skinning (+~0.62k, 37669 measured); 36850 before art_model skinning (skeleton/skin/weights, +~0.43k, 37048 measured); 35640 before art_cleanup (+~1.15k, 36618 measured); 34800 before hand-drawn fp sources (art_fp template/anchors/sweep2d/trace + properties, +~0.84k, 35473 measured); 33200 before art_fp (first-person viewmodels: kit/sweep/batch/composite/check/paint, +~1.6k, 34634 measured); 32650 before runtime weapon layers (art_anim weapon/conform/weapon_sheet/composite/weapon_check + properties, +~0.6k); 31400 before art_planet merged with the animation library (32417 measured); 29500 before art_anim (art_planet alone +~1.15k); 28380 before the animation library (new art_anim tool: skeleton/clip/skin/retarget/render/batch/gltf; art_rig consistency/derive/zcheck/debug_render, depth/stable/events/tag; art_animation layout files: 31271 measured); 27400 before hard-surface detail + render cost (art_model trim action, bake_ao, lods, impostor, collision, occluder, stats, preview ao/lod/morph, merge/morphs/cull, hard-surface skill: 28133 measured); 26100 before weapon handling merged with art_graph + art_review (27159 measured); 24700 before art_graph + art_review (+~2.7k); 23350 before weapon handling (+~1.2k); 21800 before art_model rigs/clips/render + art_rig ik_from (+~1.57k, 23157 measured); 17000 before art_model (+~2k), 19000 before art_audio (+~1.4k), 20560 before the ship kit part schema (+~0.5k), 21100 before canvas options (commands_file, keep_visible, json) and sfx fx/reverb/target/loop/tail/names (+~0.4k) and rig hd params (+~180)
  assert.ok(tools.some((t) => t.name === 'art_critique'));
  assert.match(replies.get(3).result.content[0].text, /^cells \{/);
  assert.ok(replies.get(4).result.prompts.length >= 5);
  assert.match(replies.get(5).result.messages[0].content.text, /cells/);
});

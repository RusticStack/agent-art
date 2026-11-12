// K2: one entry path in art_help 3d, one option vocabulary across part types, errors and replies that say what next.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { helpText, topicParts } from '../src/docs.js';
import { Engine } from '../src/engine.js';
import { ROUTE_3D } from '../src/model/help3d.js';

const engine = () => new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'aa-k2-')) });
const bp = {
  units: 'm',
  views: {
    side: { paths: [{ id: 'body', pts: [[-0.2, 0], [0.2, 0], [0.2, 0.1], [-0.2, 0.1]], depth: [-0.03, 0.03] }, { id: 'slot', op: 'line', pts: [[-0.1, 0.05], [0.1, 0.05], [0.1, 0.055], [-0.1, 0.055]] }] },
    top: { paths: [{ id: 'body', pts: [[-0.2, -0.03], [0.2, -0.03], [0.2, 0.03], [-0.2, 0.03]], depth: [0, 0.1] }] },
  },
};

test('3d help: the landing reply starts with the route; every section it names exists', () => {
  const land = helpText({ topic: '3d' });
  assert.ok(land.startsWith(ROUTE_3D), 'the route is the first thing a model reads');
  const ids = new Set(topicParts('3d').sections.map((s) => s.id));
  for (const kind of ['Handheld prop / weapon', 'Vehicle / ship', 'Character / creature', 'Place', 'Building', 'Room / cockpit', 'Effect', 'HUD / UI']) assert.match(ROUTE_3D, new RegExp(`^- ${kind.replace(/[/()]/g, '\\$&')}`, 'm'), kind);
  const named = [...ROUTE_3D.matchAll(/Read: ([a-z0-9-]+(?:, then [a-z0-9-]+(?:, [a-z0-9-]+)*)?)/g)].flatMap((m) => m[1].split(/, then |, /));
  const extra = [...ROUTE_3D.matchAll(/\(section ([a-z0-9-]+)\)|\((?:then )?([a-z0-9-]+(?:, [a-z0-9-]+)*)\)/g)].flatMap((m) => (m[1] ? [m[1]] : []));
  assert.ok(named.length >= 8, `route names sections: ${named}`);
  for (const id of [...named, ...extra]) assert.ok(ids.has(id), `section "${id}" exists`);
  assert.match(helpText({ topic: '3d', section: 'basics' }), /^3D MODELS FROM PIXEL ART/, 'the old core is the basics section');
  assert.ok(land.length < 10000, `landing ${land.length} chars`);
});

test('3d help: the less-used options are named in the parts section; archetype help says when to draw instead', () => {
  const parts = helpText({ topic: '3d', section: 'parts' });
  for (const k of ['arc_segments', 'panel_tile', 'inset_texture', 'radius_spawn', 'edge_segments', 'sink_all', 'attr_weight']) assert.ok(parts.includes(k), k);
  assert.match(helpText({ topic: '3d', section: 'design' }), /When to use it/);
  assert.match(helpText({ topic: '3d', section: 'dressing' }), /When to use it/);
  assert.match(helpText({ topic: '3d', section: 'ship-kits' }), /When to use a template/);
});

test('aliases: a synonym the part type does not read is stored as its own name, with a note; old names unchanged', async () => {
  const e = engine();
  const r = await e.run('model_create', { name: 'a', style: 'smooth', parts: [{ type: 'box', width: 1, height: 0.5, d: 0.2, chamfer: 0.01 }] });
  const notes = r.style_notes.join('\n');
  assert.match(notes, /width read as w/);
  assert.match(notes, /height read as h/);
  assert.match(notes, /chamfer read as bevel/);
  const b = await e.run('model_create', { name: 'b', style: 'smooth', parts: [{ type: 'box', w: 1, h: 0.5, d: 0.2, bevel: 0.01 }] });
  assert.equal(r.triangles, b.triangles, 'same mesh as the canonical names');
  assert.deepEqual(r.size_m, b.size_m);
  assert.equal(b.style_notes, undefined, 'canonical names: no note');
  const c = await e.run('model_create', { name: 'c', style: 'smooth', parts: [{ type: 'cylinder', radius: 0.2, h: 1, shade: 'flat' }] });
  assert.match(c.style_notes.join('\n'), /shade read as normals/);
  const u = await e.run('model_update', { name: 'b', add: [{ type: 'wedge', width: 0.5, colour: '#336699' }] });
  assert.match(u.style_notes.join('\n'), /width read as w[\s\S]*colour read as color/);
});

test('unknown keys on part types that used to ignore them are a note naming the nearest option', async () => {
  const e = engine();
  const r = await e.run('model_create', { name: 'n', style: 'smooth', parts: [{ type: 'box', w: 1, h: 1, d: 1, bevl: 0.01 }] });
  assert.match(r.style_notes.join('\n'), /option "bevl" is unknown on box and does nothing \(did you mean "bevel"\?\)/);
});

test('errors and replies: name required, short model lists, next steps on review and linework', async () => {
  const e = engine();
  assert.throws(() => e.run('model_build_layers', {}), /model "name" is required/);
  assert.throws(() => e.run('model_build_place', {}), /build_place needs name/);
  for (let i = 0; i < 20; i++) await e.run('model_create', { name: `m${i}`, parts: [{ type: 'box' }], unwrap: false });
  const err = (() => { try { e.run('model_info', { name: 'm7x' }); } catch (x) { return x.message; } })();
  assert.match(err, /Existing: m7, /, 'nearest name first');
  assert.match(err, /\(\+8 more: art_model list\)/);
  await e.run('model_blueprint', { name: 'w', blueprint: bp, sheet: false });
  const rv = await e.run('model_blueprint', { name: 'w', review: true });
  assert.match(rv.next, /build_layers \{name:"w"/);
  await e.run('model_build_layers', { name: 'w' });
  const lw = await e.run('model_linework', { name: 'w' });
  assert.match(lw.next, /compare \{name:"w"\}/);
});

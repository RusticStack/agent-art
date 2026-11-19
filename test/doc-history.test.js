// Saves and undo history of a canvas: a save writes every layer exactly as a fresh encode of its
// pixels would (also when an unchanged layer reuses its stored or last written bytes), and undo
// and redo give back exactly the recorded pixels and layer settings (also when snapshots share
// the pixels of unchanged layers). Seeded random edit sequences, on new and on lazily loaded docs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Doc, mulberry32, heldBytes } from '../src/doc.js';
import { encodePNG } from '../src/png.js';

const W = 24, H = 16;
const COLORS = ['#ff0000', '#00ff00', '#0000ff', '#ffcc00', '#00000080', '#ffffff'];

/** The bytes the old save wrote: every layer encoded afresh. */
const freshJSON = (d) => ({ ...d.toJSON(), layers: d.layers.map((l) => ({ name: l.name, visible: l.visible, opacity: l.opacity, blend: l.blend, png: encodePNG(d.width, d.height, l.data).toString('base64') })) });
const state = (d) => JSON.stringify({ w: d.width, h: d.height, active: d.active, layers: d.layers.map((l) => [l.name, l.visible, l.opacity, l.blend, Buffer.from(l.data).toString('base64')]) });

function seedDoc(rnd) {
  const d = new Doc({ name: 't', width: W, height: H });
  for (let i = 1; i < 5; i++) d.layerAction({ action: 'add', name: `l${i}` });
  for (let i = 0; i < 5; i++) d.execute([{ op: 'noise', x: 0, y: 0, w: W, h: H, colors: [COLORS[i], COLORS[(i + 2) % 6]], seed: 1 + Math.floor(rnd() * 99) }], { layer: i });
  return d;
}

/** One random edit: draw on a layer, or a layer action, each as one undo step. */
function edit(d, rnd) {
  const r = rnd(), n = d.layers.length, i = Math.floor(rnd() * n);
  if (r < 0.55) {
    d.execute([{ op: 'rect', x: Math.floor(rnd() * W), y: Math.floor(rnd() * H), w: 1 + Math.floor(rnd() * 6), h: 1 + Math.floor(rnd() * 6), color: COLORS[Math.floor(rnd() * 6)] }], { layer: i });
    return;
  }
  d.checkpoint('layer');
  if (r < 0.65) d.layerAction({ action: 'add', name: 'x' });
  else if (r < 0.72 && n > 2) d.layerAction({ action: 'remove', layer: i });
  else if (r < 0.8) d.layerAction({ action: 'move', layer: i, index: Math.floor(rnd() * n) });
  else if (r < 0.87) d.layerAction({ action: 'duplicate', layer: i });
  else if (r < 0.94) d.layerAction({ action: 'opacity', layer: i, opacity: Math.round(rnd() * 10) / 10 });
  else d.layerAction({ action: 'visibility', layer: i });
}

function run(d, rnd, steps) {
  const states = [state(d)];
  for (let k = 0; k < steps; k++) {
    edit(d, rnd);
    states.push(state(d));
    if (k % 3 === 0) assert.deepEqual(d.toJSON(), freshJSON(d), `save after step ${k}`);
  }
  // undo back to the start, one step at a time, then redo to the end
  for (let k = steps - 1; k >= 0; k--) {
    assert.equal(d.undo(1).length, 1);
    assert.equal(state(d), states[k], `undo to step ${k}`);
    if (k % 4 === 0) assert.deepEqual(d.toJSON(), freshJSON(d), `save after undo to ${k}`);
  }
  for (let k = 1; k <= steps; k++) {
    assert.equal(d.redo(1).length, 1);
    assert.equal(state(d), states[k], `redo to step ${k}`);
  }
  assert.deepEqual(d.toJSON(), freshJSON(d));
  // a new edit after a partial undo
  d.undo(3);
  edit(d, rnd);
  assert.deepEqual(d.toJSON(), freshJSON(d));
}

test('saves and undo on a new canvas match fresh encodes and recorded pixels', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const rnd = mulberry32(seed);
    run(seedDoc(rnd), rnd, 40);
  }
});

test('saves and undo on a lazily loaded canvas match the eager load', () => {
  for (const seed of [11, 12, 13]) {
    const rnd = mulberry32(seed);
    const j = JSON.parse(JSON.stringify(seedDoc(rnd).toJSON()));
    const lazy = Doc.fromJSON(j, { lazy: true, canonical: true });
    const eager = Doc.fromJSON(JSON.parse(JSON.stringify(j)));
    // the same edits on both: every save and every undo state equal
    const ra = mulberry32(seed * 7), rb = mulberry32(seed * 7);
    for (let k = 0; k < 25; k++) {
      edit(lazy, ra);
      edit(eager, rb);
      assert.deepEqual(lazy.toJSON(), eager.toJSON(), `save after step ${k}`);
    }
    for (let k = 0; k < 25; k++) {
      lazy.undo(1);
      eager.undo(1);
      assert.equal(state(lazy), state(eager), `undo ${k}`);
      assert.deepEqual(lazy.toJSON(), freshJSON(eager));
    }
  }
});

test('a non-canonical stored layer is re-encoded on save, as before', () => {
  const d = seedDoc(mulberry32(9));
  const j = JSON.parse(JSON.stringify(d.toJSON()));
  // canonical: false means the stored bytes may differ from a fresh encode, so they are never reused
  const lazy = Doc.fromJSON(j, { lazy: true, canonical: false });
  lazy.layers[1].data; // read, as an edit would
  assert.deepEqual(lazy.toJSON(), freshJSON(lazy));
});

test('snapshots share the pixels of untouched layers', () => {
  const d = seedDoc(mulberry32(21));
  for (let k = 0; k < 10; k++) d.execute([{ op: 'rect', x: k, y: 0, w: 2, h: 2, color: '#ff0000' }], { layer: 2 });
  const [a, b] = d.undoStack.slice(-2);
  for (const i of [0, 1, 3, 4]) assert.equal(a.layers[i].data, b.layers[i].data, `layer ${i} shared`);
  assert.notEqual(a.layers[2].data, b.layers[2].data);
  // one array per untouched layer, one per edited state: well under a full copy per snapshot
  const full = (d.undoStack.length + 1) * d.layers.length * W * H * 4;
  assert.ok(heldBytes(d) < full / 2, `held ${heldBytes(d)} of ${full}`);
});

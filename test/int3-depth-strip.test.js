// INT3: the design sheet (DS1) draws HS1's depth data: a top / front view with depth_strip:true shows each side part
// as review:"depth" generates it (sections, x spans), and a layered side with no drawn top gets that top view by default.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderSheet, normSheet } from '../src/model/dsheet.js';
import { normBlueprint } from '../src/model/blueprint.js';
import { depthData } from '../src/model/bpsection.js';

const rect = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
const LAYERED = {
  units: 'm',
  views: {
    side: {
      paths: [
        { id: 'body', pts: rect(-0.2, 0, 0.2, 0.06), x: [-0.03, 0.03], sections: [{ at: 0, shape: 'rect' }, { at: 1, shape: 'wedge', top: 0.01 }] },
        { id: 'rail', pts: rect(-0.15, 0.06, 0.15, 0.075), x: [0.01, 0.02] },
      ],
    },
  },
};
const lum = (r, x, y) => { const o = (y * r.width + x) * 4; return r.data[o] + r.data[o + 1] + r.data[o + 2]; };

test('depth strip: a layered side with no drawn top gets a top view drawing the generated outlines', () => {
  const S = normSheet(LAYERED);
  assert.deepEqual(S.views.map((v) => v.id), ['side', 'top']);
  const top = S.views[1];
  const D = depthData(normBlueprint(LAYERED), 'side');
  assert.deepEqual(top.depthStrip, D.top, 'the strip is exactly the review:"depth" top outlines');
  const r = renderSheet(LAYERED);
  const v = r.views.find((x) => x.view === 'top');
  assert.equal(v.depth_strip, 2, 'the reply says how many outlines the strip drew');
  // the frame covers the lateral extent of the parts (x from -0.03 to 0.03 m)
  assert.ok(v.frame_m[1] <= -0.03 && v.frame_m[3] >= 0.03, `frame ${v.frame_m}`);
  // the strip is drawn: the top cell is not empty background
  const cell = r.L.cells.find((c) => c.v.id === 'top');
  let drawn = 0;
  for (let y = cell.y + cell.lab + cell.pad; y < cell.y + cell.H - cell.pad; y += 2) for (let x = cell.x + cell.pad; x < cell.x + cell.W - cell.pad; x += 2) if (lum(r, x, y) > 200) drawn++;
  assert.ok(drawn > 50, `drawn ${drawn}`);
  // same input, same bytes
  assert.deepEqual(Buffer.from(renderSheet(LAYERED).data), Buffer.from(r.data));
});

test('depth strip: explicit on a front view; a plain side keeps the old default views; bad use says the fix', () => {
  const F = normSheet({ ...LAYERED, sheet: { views: { side: { cam: 'side' }, end: { cam: 'front', depth_strip: true } } } });
  assert.equal(F.views[1].depthStrip.length, 2);
  assert.deepEqual(F.views[1].depthStrip, depthData(normBlueprint(LAYERED), 'side').front);
  const plain = { units: 'm', views: { side: { paths: [{ id: 'slab', pts: rect(0, 0, 0.2, 0.05), depth: 0.04 }] } } };
  assert.deepEqual(normSheet(plain).views.map((v) => v.id), ['side'], 'one flat slab: no automatic strip');
  const drawnTop = { ...LAYERED, views: { ...LAYERED.views, top: { paths: [{ id: 'body', pts: rect(-0.2, -0.03, 0.2, 0.03), depth: [0, 0.06] }] } } };
  assert.equal(normSheet(drawnTop).views[1].depthStrip, null, 'a drawn top view is drawn as before');
  assert.throws(() => normSheet({ ...LAYERED, sheet: { views: { q: { cam: { yaw: -35, pitch: 20 }, depth_strip: true } } } }), /cam "top" or "front"/);
  assert.throws(() => normSheet({ ...LAYERED, sheet: { views: { top: { cam: 'top', depth_strip: 'yes' } } } }), /true or false/);
});

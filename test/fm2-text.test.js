// FM2 D/E: bold block and stencil lettering, glyph stamps, screen graphics, decal orientation, decals on form faces.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BLOCK, glyphCells, blockLoops, iconShapes } from '../src/model/formdecal.js';
import { coverLoops, decalRaster, bpDecal, decalBasis } from '../src/model/bpdecal.js';
import { buildForm, formMesh } from '../src/model/form.js';

const ctx = { tex: (r) => ({ key: String(r), width: 64, height: 64 }) };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

test('FM2 D: every block glyph renders exactly its reference cells, filled (legible at 4 px per cell)', () => {
  const C = 4, W = 5 * C + 2, H = 7 * C + 2;
  for (const ch of Object.keys(BLOCK)) {
    const cov = new Float32Array(W * H);
    // a box whose cell is exactly C px (cell = min(H/7, W/5) * 0.98 -> give a little room)
    for (const L of blockLoops({ s: ch, box: [0, 0, 1, 1] }, [0, 0, W, H].map((v, i) => (i < 2 ? v : v)))) coverLoops(cov, W, H, [L]);
    const cell = Math.min(H / 7, W / 5) * 0.98, ox = W / 2 - 2.5 * cell, oy = H / 2 - 3.5 * cell;
    const want = new Set(glyphCells(ch).map(([c, r]) => `${c},${r}`));
    for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) {
      const x = Math.floor(ox + (c + 0.5) * cell), y = Math.floor(oy + (r + 0.5) * cell), v = cov[y * W + x];
      assert.equal(v > 0.5, want.has(`${c},${r}`), `glyph ${JSON.stringify(ch)} cell ${c},${r}: coverage ${v}`);
    }
  }
});

test('FM2 D: stencil letters keep bridges (an O is two pieces), weight thins the stencil gaps', () => {
  const o = glyphCells('O', true), full = glyphCells('O');
  assert.equal(full.length - o.length, 2);
  assert.ok(!o.some(([c, r]) => c === 2 && (r === 0 || r === 6)));
  const W = 600, H = 100;
  const a = decalRaster(W, H, [], [{ s: 'SAFE STEP', box: [0, 0, 1, 1], font: 'stencil', color: '#ffffff' }]);
  const b = decalRaster(W, H, [], [{ s: 'SAFE STEP', box: [0, 0, 1, 1], font: 'stroke', color: '#ffffff' }]);
  const ink = (d) => { let s = 0; for (let i = 3; i < d.length; i += 4) s += d[i]; return s; };
  assert.ok(ink(a) > ink(b) * 1.25, 'block lettering carries far more ink than the hairline stroke font');
  assert.throws(() => decalRaster(8, 8, [], [{ s: 'A', box: [0, 0, 1, 1], font: 'bold' }]), /stroke.*block.*stencil/);
});

test('FM2 D: glyph stamps stay inside their box (the warning triangle is whole)', () => {
  for (const icon of ['warning', 'arrow', 'chevrons', 'kills', 'barcode']) {
    const S = iconShapes({ icon, box: [0.2, 0.3, 0.6, 0.7], n: 6, seed: 2 });
    assert.ok(S.length >= 1, icon);
    for (const s of S) for (const [u, v] of s.pts) assert.ok(u >= 0.2 - 1e-9 && u <= 0.6 + 1e-9 && v >= 0.3 - 1e-9 && v <= 0.7 + 1e-9, `${icon} point ${u},${v}`);
  }
  assert.deepEqual(iconShapes({ icon: 'barcode', seed: 5 }), iconShapes({ icon: 'barcode', seed: 5 }), 'deterministic');
});

test('FM2 D: decals read correctly from outside on all six directions and tilted faces', () => {
  const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [0.6, 0.8, 0], [0, 0.5, -0.866], [0.577, 0.577, 0.577]];
  for (const n of dirs) {
    const B = decalBasis(n);
    assert.ok(Math.abs(dot(B.u, B.n)) < 1e-9 && Math.abs(dot(B.r, B.n)) < 1e-9);
    // the reader (at +n, looking -n, head along u) sees r to the right: right = look x up = (-n) x u
    const right = crs(B.n.map((x) => -x), B.u);
    assert.ok(dot(right, B.r) > 0.999, `right for ${n}`);
    if (Math.abs(n[1]) < 0.9) assert.ok(B.u[1] > 0, 'text stands upright on a wall');
    const m = bpDecal({ size: [2, 1], px: [16, 8], read_from: n, text: [{ s: 'A', box: [0, 0, 1, 1] }] });
    const { g, f } = m.faces[0];
    assert.ok(dot(f.n, B.n) > 0.999, 'faces the reader');
    // the corner furthest right has u = 1, the top corners have v = 0 (the image's top row)
    let best = -Infinity, bu = null, top = -Infinity, tv = null;
    for (let v = 0; v < g.pos.length / 3; v++) {
      const p = [g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]], x = dot(p, B.r) + 1e-3 * dot(p, B.u), y = dot(p, B.u);
      if (x > best) { best = x; bu = g.uv[v * 2]; }
      if (y > top + 1e-9) { top = y; tv = g.uv[v * 2 + 1]; }
    }
    assert.equal(bu, 1, `u runs to the reader's right for ${n}`);
    assert.equal(tv, 0, `v = 0 at the top for ${n}`);
  }
});

test('FM2 D/E: screen graphics glow on a form face; decals on both mirror twins; the holo glows', () => {
  const P = { a: [0.2, 0, -0.5], b: [0.6, 0, -0.5], c: [0.6, 0.4, -0.5], d: [0.2, 0.4, -0.5], e: [0.2, 0, 0.5], f: [0.6, 0, 0.5], g: [0.6, 0.4, 0.5], h: [0.2, 0.4, 0.5] };
  const faces = [{ pts: ['a', 'b', 'c', 'd'], id: 'back' }, ['e', 'f', 'g', 'h'], ['a', 'b', 'f', 'e'], ['c', 'd', 'h', 'g'], ['a', 'e', 'h', 'd'], { pts: ['b', 'c', 'g', 'f'], id: 'side' }];
  const form = { mirror: 'x', points: P, masses: [{ id: 'box', faces, decals: [{ face: 'side', text: 'CPT 22', font: 'stencil' }, { face: 'back', mirror: false, screen: { items: [{ bars: { values: [0.3, 0.8, 0.5] } }, { text: { s: 'PWR', box: [0.05, 0.7, 0.6, 0.95] } }, { gauge: { box: [0.6, 0.5, 0.95, 0.95], value: 0.7 } }] } }] }] };
  const m = formMesh(buildForm(form), {}, ctx);
  const decals = [...m.groups.values()].filter((g) => g.tex.decal);
  assert.equal(decals.reduce((s, g) => s + g.faces.length, 0), 3, 'side + its twin + one screen');
  const scr = decals.find((g) => g.tex.emissive);
  assert.ok(scr, 'the screen texture is emissive');
  // the side decal on the -x twin reads from -x
  const nx = decals.flatMap((g) => g.faces.map((f) => Math.sign(f.n[0]))).filter((s) => s !== 0).sort();
  assert.deepEqual(nx, [-1, 1]);
});

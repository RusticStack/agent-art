// Contract of the vector stroke font in base: outlines, widths, metrics, text to pixels.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VFONTS, VFONT_CHARS, strokeOf, vfontText, vfontWidth, vfontLoops, vfontMetrics, vfontPixels } from '../../src/base/vfont.js';

test('vfont: glyph set, text check, width', () => {
  assert.deepEqual(VFONTS, ['sans', 'sans_stencil']);
  for (const c of 'AZ09.-') assert.ok(VFONT_CHARS.includes(c));
  assert.equal(vfontText('ab 1'), 'AB 1');
  assert.throws(() => vfontText('a~', 'label'), /label: font "sans" has no glyph for "~"/);
  assert.equal(vfontWidth(''), 0);
  assert.ok(vfontWidth('W') > vfontWidth('I'));
  assert.ok(Math.abs(vfontWidth('AA') - (2 * vfontWidth('A') + 0.16)) < 1e-9);
  assert.ok(vfontWidth('A', { tracking: 0.5 }) === vfontWidth('A'), 'tracking only between letters');
  assert.equal(strokeOf(0), 0.1); assert.equal(strokeOf(1), 0.26);
});

test('vfont: outlines are closed loops in cap heights, centred; the stencil cut adds gaps', () => {
  const loops = vfontLoops('HI');
  assert.ok(loops.length >= 4);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const L of loops) for (const [x, y] of L) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  assert.ok(Math.abs(x0 + x1) < 1e-9, 'centred');
  assert.ok(Math.abs(y0 + 0.5) < 1e-9 && Math.abs(y1 - 0.5) < 1e-9, 'baseline -0.5, cap line 0.5');
  const area = (ls) => ls.reduce((s, l) => s + Math.abs(l.reduce((a, p, i) => { const q = l[(i + 1) % l.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2, 0);
  assert.ok(area(vfontLoops('O', { stencil: true })) < area(vfontLoops('O')), 'the stencil cuts remove ink');
  assert.deepEqual(vfontLoops('A'), vfontLoops('A'), 'same input, same output');
});

test('vfont: metrics and pixels at a cap height', () => {
  const m = vfontMetrics('HI', 20);
  assert.equal(m.cap, 20);
  assert.ok(Math.abs(m.advance - vfontWidth('HI') * 20) < 1e-9);
  assert.ok(Math.abs(m.height - 20) < 1e-9 && m.top === 0 && m.bottom === 0);
  assert.ok(vfontMetrics('Q,', 20).bottom > 0, 'Q tail and comma fall below the baseline');
  const p = vfontPixels('HI', 20);
  assert.equal(p.width, Math.ceil(m.width) + 2); assert.equal(p.height, 22); assert.equal(p.baseline, 21);
  let ink = 0, edge = 0;
  for (const v of p.mask) { ink += v; if (v > 0 && v < 1) edge++; }
  assert.ok(ink > 50 && edge > 0, `ink ${ink.toFixed(1)}, ${edge} anti-aliased px`);
  for (let x = 0; x < p.width; x++) { assert.equal(p.mask[x], 0); assert.equal(p.mask[(p.height - 1) * p.width + x], 0); }
  const big = vfontPixels('HI', 40);
  let inkBig = 0; for (const v of big.mask) inkBig += v;
  assert.ok(Math.abs(inkBig / ink - 4) < 0.25, `ink scales with area: ${(inkBig / ink).toFixed(2)}`);
  const sl = vfontPixels('I', 20, { slant: 15 });
  assert.ok(sl.width > vfontPixels('I', 20).width);
  assert.throws(() => vfontPixels('A', 0), /size must be a cap height in px above 0/);
});

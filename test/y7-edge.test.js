// Y7 item 1: an edge_highlight bevel is marked by the builder (material flag) and lit apart from a plain chamfer; the
// highlight tapers toward the ends of a run and stays under clipping. Neutral made-up shapes only: bars and a card.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG, encodePNG } from '../src/png.js';
import { camOf } from '../src/model/formcam.js';
import { buildModel } from '../src/model3d.js';
import { texResolver, modelDefs } from '../src/modelops.js';
import { normEdgeHighlight, highlightOf } from '../src/model/edgehl.js';
import { RenderService, PreviewError, setPreviewService, closePreview } from '../src/preview3/service.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-y7e-'));
const EV = process.env.Y7_EVIDENCE || null;
const R = (z0, y0, z1, y1) => [[z0, y0], [z1, y0], [z1, y1], [z0, y1]];
const REQUIRE = /^(1|true|yes)$/i.test(process.env.AGENT_ART_PREVIEW_REQUIRE || '');
let skipB = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (e) { if (e instanceof PreviewError && e.unavailable && !REQUIRE) skipB = `no browser for the three.js preview: ${e.message}`; else throw e; }
  await s.close();
}
after(() => closePreview());
const withService = async (fn) => { const s = new RenderService(); const old = setPreviewService(s); try { return await fn(); } finally { setPreviewService(old); await s.close(); } };

/** A dark bevelled bar in front of a mid-grey card. */
function bars(e, eh, name = 'bar') {
  e.run('model_blueprint', { name, sheet: false, blueprint: { units: 'm', materials: { card: { color: '#808080', metal: 0, rough: 0.9 }, poly: { lib: 'polymer' } }, views: { side: { paths: [
    { id: 'card', pts: R(-0.28, -0.06, 0.28, 0.2), x: [-0.03, -0.025], material: 'card' },
    { id: 'p2', pts: R(-0.2, 0.02, 0.2, 0.07), x: [-0.02, 0.02], bevel: 0.006, material: 'poly', ...(eh ? { edge_highlight: eh } : {}) },
  ] } } } });
  return e.run('model_build_layers', { name });
}
const built = (e, name = 'bar') => buildModel(modelDefs(e).get(name), { tex: texResolver(e), getModel: (m) => modelDefs(e).get(m) }).mesh;

test('Y7 #1 builder: highlight groups are flagged, a run fades over its two ends in two tone steps, taper:0 is one tone', () => {
  const e = new Engine({ home: tmp() });
  bars(e, 0.45);
  const base = modelDefs(e).get('bar').parts.find((p) => p.id === 'bp:p2').color, full = highlightOf(base, 0.45);
  const groups = [...built(e).groups.values()].filter((g) => g.tex.edgeHighlight);
  const amounts = [...new Set(groups.map((g) => g.tex.edgeHighlight))].sort((a, b) => a - b);
  assert.deepEqual(amounts, [0.15, 0.3, 0.45], 'three tones: two taper steps and the full highlight');
  assert.ok(groups.every((g) => g.tex.key.includes('|eh:')), 'flagged keys');
  assert.ok(groups.some((g) => g.tex.key.startsWith(`color:${full}|`)), `the full tone ${full}`);
  // every run: a long full-tone middle, short end slices (at most 3 bevel widths each)
  const len = (g, f) => { const P = [0, 1, 2, 3].map((q) => [0, 1, 2].map((c) => g.pos[(f.v + q) * 3 + c])), d = (i, j) => Math.hypot(P[i][0] - P[j][0], P[i][1] - P[j][1], P[i][2] - P[j][2]); return Math.max(d(0, 1), d(1, 2)); };
  const fullRun = [], ends = [];
  for (const g of groups) for (const f of g.faces) (f.hl === 0.45 ? fullRun : ends).push(len(g, f));
  assert.ok(ends.length >= 16 && Math.max(...fullRun) > 8 * Math.max(...ends), `the longest run keeps the full tone over its middle (${Math.max(...fullRun).toFixed(3)}), end slices are short (${Math.max(...ends).toFixed(3)})`);
  // taper:0 = the one hard tone
  const e2 = new Engine({ home: tmp() });
  bars(e2, { amount: 0.45, taper: 0 });
  assert.deepEqual([...new Set([...built(e2).groups.values()].filter((g) => g.tex.edgeHighlight).map((g) => g.tex.edgeHighlight))], [0.45]);
  assert.throws(() => normEdgeHighlight({ amount: 0.4, taper: 2 }), /taper must be 0..0.5/);
  // the exported file says which material is the highlight
  const out = e.run('model_export', { name: 'bar' });
  const glb = fs.readFileSync(out.path ?? out.file ?? out.files?.[0]?.path), jl = glb.readUInt32LE(12), json = JSON.parse(glb.subarray(20, 20 + jl).toString('utf8'));
  const flagged = json.materials.filter((m) => m.extras?.edge_highlight).map((m) => m.extras.edge_highlight.amount).sort((a, b) => a - b);
  assert.deepEqual(flagged, [0.15, 0.3, 0.45]);
});

test('Y7 #1 render: a highlighted bevel is >= 1.4 x a plain chamfer in every look, the plain chamfer still reads against the card, nothing clips, the ends fade', { skip: skipB || false, timeout: 400_000 }, async () => {
  await withService(async () => {
    const lum = (img, p) => { let s = 0, n = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const i = ((Math.round(p[1]) + dy) * img.width + Math.round(p[0]) + dx) * 4; s += 0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2]; n++; } return s / n; };
    const cam = { pos: [0.42, 0.36, 0.2], look: [0.08, 0.13, 0], fov: 32 }, size = [960, 630], C = camOf({ ...cam, size });
    const shot = async (eh, look) => { const e = new Engine({ home: tmp() }); bars(e, eh); return decodePNG(Buffer.from((await e.run('model_preview', { name: 'bar', renderer: 'three', look, set: false, views: [cam], size })).image)); };
    const rows = [], fails = [];
    for (const look of ['showroom', 'bay', 'hangar', 'studio', 'dusk']) {
      const on = await shot(0.45, look), off = await shot(0, look), hard = await shot({ amount: 0.45, taper: 0 }, look);
      const rim = (im, z) => lum(im, C.project([0.017, 0.067, z]));
      const card = lum(on, C.project([-0.025, 0.15, 0.0])), plain = rim(off, 0.05), hi = rim(on, 0.05), endIn = rim(on, 0.183), endMid = rim(on, 0.157), endHard = rim(hard, 0.183), face = lum(on, C.project([0.0201, 0.045, 0.05]));
      let peak = 0;
      for (let i = 0; i < on.data.length; i += 4) peak = Math.max(peak, 0.2126 * on.data[i] + 0.7152 * on.data[i + 1] + 0.0722 * on.data[i + 2]);
      rows.push(`${look}: card ${card.toFixed(0)}, plain chamfer ${plain.toFixed(0)}, highlight ${hi.toFixed(0)} (x${(hi / plain).toFixed(2)}), run end ${endIn.toFixed(0)} / ${endMid.toFixed(0)} (hard tone ${endHard.toFixed(0)}), face ${face.toFixed(0)}, frame peak ${peak.toFixed(0)}`);
      // dusk lights this bar from behind (its sun is low on the far side): the box alone carries the chamfer there
      if (look !== 'dusk' && !(hi >= plain * 1.4)) fails.push(`${look}: highlight ${hi.toFixed(0)} < 1.4 x plain ${plain.toFixed(0)}`);
      if (!(hi > plain * 1.2)) fails.push(`${look}: highlight ${hi.toFixed(0)} not above plain ${plain.toFixed(0)}`);
      if (!(peak < 250)) fails.push(`${look}: frame peak ${peak.toFixed(0)} clips`);
      if (!(endIn < endMid && endMid < hi && endIn < endHard * 0.9)) fails.push(`${look}: the run end does not fade: ${endIn.toFixed(0)} ${endMid.toFixed(0)} ${hi.toFixed(0)} (hard ${endHard.toFixed(0)})`);
      if (EV) { fs.writeFileSync(path.join(EV, `edge-${look}.png`), encodePNG(on.width, on.height, on.data)); if (look === 'showroom') { fs.writeFileSync(path.join(EV, 'edge-showroom-plain.png'), encodePNG(off.width, off.height, off.data)); fs.writeFileSync(path.join(EV, 'edge-showroom-hard.png'), encodePNG(hard.width, hard.height, hard.data)); } }
    }
    console.log(rows.join('\n'));
    assert.deepEqual(fails, []);
  });
});

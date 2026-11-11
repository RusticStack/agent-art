// P0.3 timing bench: cold (browser launch + first render) and warm three.js previews of a small prop (~1k tris), the
// gunship template (~38k) and a 6-gunship layout (~227k), next to the software preview of the same call.
//   AGENT_ART_HOME=<temp dir> node docs/plans/evidence/P0.3/bench.mjs [hardware|swiftshader] [--json out.json]
// Every number is the whole art_model preview op as the agent waits for it (build, .glb, render, PNG), in ms.
// The default preview: the 5-view contact sheet at 192 px per view. Warm = median of 5 after one warm-up.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../../../../src/engine.js';
import { RenderService, setPreviewService, closePreview } from '../../../../src/preview3/service.js';

const rung = process.argv[2] || 'hardware';
const jsonAt = process.argv.indexOf('--json');
const home = process.env.AGENT_ART_HOME || fs.mkdtempSync(path.join(os.tmpdir(), 'aa-bench-'));
const e = new Engine({ home });
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const time = async (f) => { const t0 = performance.now(); const r = await f(); return [Math.round(performance.now() - t0), r]; };

// models
e.run('model_create', { name: 'small', parts: [{ type: 'box', w: 48, h: 32, d: 32, color: '#8a5a32', bevel: 2 }, ...[[-18, -12], [18, -12], [-18, 12], [18, 12]].map(([x, z]) => ({ type: 'cylinder', r: 5, h: 40, segments: 64, color: '#555a60', at: [x, 0, z] }))] });
e.run('model_create', { name: 'gunship', template: 'gunship' });
e.run('model_create', { name: 'fleet', unwrap: false, parts: [0, 1, 2, 3, 4, 5].map((i) => ({ type: 'model', model: 'gunship', at: [(i % 3) * 1400, 0, Math.floor(i / 3) * 900] })) });
const tris = Object.fromEntries(['small', 'gunship', 'fleet'].map((n) => [n, e.run('model_info', { name: n }).triangles]));

// the preview's own debug line (AGENT_ART_PREVIEW_DEBUG) splits an after-edit preview into its parts
process.env.AGENT_ART_PREVIEW_DEBUG = '1';
const debugLines = [];
const write = process.stderr.write.bind(process.stderr);
process.stderr.write = (s, ...rest) => { if (String(s).startsWith('[preview3]')) { debugLines.push(String(s)); return true; } return write(s, ...rest); };
const service = new RenderService({ env: { ...process.env, AGENT_ART_PREVIEW_BROWSER: rung } });
setPreviewService(service);
const out = { rung, machine: `${os.cpus()[0]?.model} / ${os.platform()} ${os.release()}`, node: process.version, tris, rows: [] };
try {
  // cold: the first three preview of this process launches the browser
  const [cold, r0] = await time(() => e.run('model_preview', { name: 'small', renderer: 'three' }));
  out.gl = service.info?.gl; out.kind = service.info?.kind; out.page = service.info?.page; out.launch_ms = service.info?.launch_ms; out.cold_small = cold; out.cold_renderer = r0.renderer;
  for (const name of ['small', 'gunship', 'fleet']) {
    const same = [], edit = [], soft = [];
    let img3 = 0, imgS = 0, renderer = '';
    const pageMs = [], editParts = [], hits = [];
    await e.run('model_preview', { name, renderer: 'three' });   // warm-up (first use of this model's materials)
    // the same model again (its .glb is cached: what a second preview with other views / size / lighting costs)
    for (let i = 0; i < 5; i++) { const [ms, r] = await time(() => e.run('model_preview', { name, renderer: 'three' })); same.push(ms); pageMs.push(service.last?.total ?? -1); img3 = r.image.length; renderer = r.renderer; }
    // after an edit (the model is rebuilt, like every preview after an update): where the time goes
    for (let i = 0; i < 5; i++) {
      e.run('model_update', { name, notes: `edit ${i}` });
      debugLines.length = 0;
      const [ms] = await time(() => e.run('model_preview', { name, renderer: 'three' }));
      edit.push(ms); hits.push(service.last?.textureHits ?? 0);
      const m = /plan (\d+) ms, render (\d+) ms.*?"load":(\d+),"draw":(\d+),"idle":(\d+).*?pack (\d+) ms/.exec(debugLines.join(''));
      if (m) editParts.push({ node_build_glb: +m[1], render_roundtrip: +m[2], page_load: +m[3], page_draw: +m[4], page_idle: +m[5], node_png: +m[6] });
    }
    for (let i = 0; i < 3; i++) { e.run('model_update', { name, notes: `soft ${i}` }); const [ms, r] = await time(() => e.run('model_preview', { name })); soft.push(ms); imgS = r.image.length; }
    const parts = editParts.length ? Object.fromEntries(Object.keys(editParts[0]).map((k) => [k, med(editParts.map((p) => p[k]))])) : null;
    out.rows.push({ model: name, triangles: tris[name], three_same_ms: med(same), three_after_edit_ms: med(edit), browser_ms: med(pageMs), after_edit_parts_ms: parts, texture_cache_hits_after_edit: med(hits), software_after_edit_ms: med(soft), all: { same, edit, soft }, png_bytes_three: img3, png_bytes_software: imgS, renderer });
    console.error(`${name}: ${tris[name]} tris, three same ${med(same)} ms (${same.join(' ')}), after edit ${med(edit)} ms (${edit.join(' ')}) ${JSON.stringify(parts)}, texture hits ${med(hits)}, browser ${med(pageMs)} ms, software ${med(soft)} ms`);
  }
} finally { await closePreview(); }
console.log(JSON.stringify(out, null, 2));
if (jsonAt > 0) fs.writeFileSync(process.argv[jsonAt + 1], JSON.stringify(out, null, 2) + '\n');

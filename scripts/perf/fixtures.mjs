// Fixture homes for the perf harness, generated from a seed through the tools themselves.
// Never copied from a user home. Same name + seed -> same home.
// Use: node scripts/perf/fixtures.mjs <fixture> <home dir> [seed]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

export const FIXTURES = ['empty', 'canvases-200', 'canvases-2000', 'kit', 'hard-store'];

/** mulberry32: small seeded PRNG. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hex = (r) => '#' + [0, 0, 0].map(() => Math.floor(r() * 256).toString(16).padStart(2, '0')).join('');

/** Builds fixture `name` into `home` (created empty). Returns the number of tool calls made. */
export async function buildFixture(name, home, seed = 1) {
  if (!FIXTURES.includes(name)) throw new Error(`unknown fixture "${name}"; known: ${FIXTURES.join(', ')}`);
  fs.rmSync(home, { recursive: true, force: true });
  fs.mkdirSync(home, { recursive: true });
  if (name === 'empty') return 0;
  if (name === 'hard-store') {
    // the build store of the small hard part, filled by one cold build in its own process
    const r = spawnSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'run3d.mjs'), 'hard-cold'], { env: { ...process.env, AGENT_ART_HOME: home }, encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error('hard-store fixture: ' + (r.stderr || '').slice(-400));
    fs.rmSync(path.join(home, 'out'), { recursive: true, force: true });
    return 1;
  }
  const { Engine } = await import('../../src/engine.js');
  const { runTool } = await import('../../src/mcp.js');
  let engine = new Engine({ home });
  let calls = 0;
  const tool = async (t, args) => {
    calls++;
    const content = await runTool(t, args, (op, a) => engine.run(op, a));
    const text = content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    if (/^Error/m.test(text)) throw new Error(`${t} ${JSON.stringify(args).slice(0, 200)}: ${text.slice(0, 300)}`);
    return text;
  };
  const r = rng(seed);
  try {
    if (name === 'canvases-200') await canvases(tool, r, 200);
    // canvases-2000 also holds the kit models, so the kit cases run on a big home
    if (name === 'canvases-2000') {
      // model "updated" stamps are in the list reply: a fixed clock keeps the reply the same per build
      const now = Date.now;
      Date.now = () => 1_700_000_000_000;
      try { await kit(tool, rng(seed)); engine.flush(); } finally { Date.now = now; }
    }
    if (name === 'canvases-2000') {
      // 2,000 canvases, made 100 at a time in a side home each (one home slows every call down
      // with its size), then moved into the fixture's canvases folder. Same seed sequence.
      const main = engine;
      const side = path.join(home, '..', `${path.basename(home)}-side`);
      await canvases(tool, r, 2000, (i) => {
        if (i % 100) return;
        if (engine !== main) { engine.flush(); moveCanvases(side, home); }
        fs.rmSync(side, { recursive: true, force: true });
        engine = new Engine({ home: side });
      });
      engine.flush();
      moveCanvases(side, home);
      fs.rmSync(side, { recursive: true, force: true });
      engine = main;
      // one start on the full home, so its canvas index (when the engine keeps one) is in the fixture
      new Engine({ home }).flush();
    }
    if (name === 'kit') await kit(tool, r);
  } finally {
    engine.flush();
  }
  return calls;
}

const SIZES = [[16, 16], [32, 32], [64, 64], [128, 128], [256, 128], [64, 96], [512, 512]];

function moveCanvases(from, to) {
  const src = path.join(from, 'canvases'), dst = path.join(to, 'canvases');
  fs.mkdirSync(dst, { recursive: true });
  for (const f of fs.readdirSync(src)) if (f.endsWith('.json')) fs.renameSync(path.join(src, f), path.join(dst, f));
}

async function canvases(tool, r, n, before = null) {
  for (let i = 0; i < n; i++) {
    if (before) before(i);
    const [w, h] = SIZES[Math.floor(r() * SIZES.length)];
    const frames = r() < 0.2 ? 4 : 1;
    const name = `c${String(i).padStart(3, '0')}`;
    await tool('art_create_canvas', { name, width: w, height: h, frames });
    const layers = 1 + Math.floor(r() * 3);
    for (let l = 0; l < layers; l++) {
      if (l > 0) await tool('art_layer', { canvas: name, action: 'add', name: `l${l}` });
      const fw = w * frames;
      await tool('art_draw', {
        canvas: name,
        commands: [
          { op: 'rect', x: 0, y: 0, w: fw, h, color: hex(r), fill: true },
          { op: 'noise', x: 0, y: 0, w: fw, h, colors: [hex(r), hex(r), hex(r)], density: 0.5, seed: Math.floor(r() * 1e6) },
          { op: 'ellipse', x: Math.floor(fw / 4), y: Math.floor(h / 4), w: Math.max(2, Math.floor(fw / 2)), h: Math.max(2, Math.floor(h / 2)), color: hex(r), fill: true },
        ],
      });
    }
  }
}

async function kit(tool, r) {
  // two small textures the models use
  for (const t of ['kit_metal', 'kit_cloth']) {
    await tool('art_create_canvas', { name: t, width: 32, height: 32 });
    await tool('art_draw', { canvas: t, commands: [
      { op: 'rect', x: 0, y: 0, w: 32, h: 32, color: hex(r), fill: true },
      { op: 'noise', x: 0, y: 0, w: 32, h: 32, colors: [hex(r), hex(r)], density: 0.4, seed: Math.floor(r() * 1e6) },
    ] });
  }
  // rigged 50-part model: a spine of 10 segments, each with 4 named children
  const parts = [];
  for (let s = 0; s < 10; s++) {
    parts.push({ type: 'box', name: `seg${s}`, parent: s ? `seg${s - 1}` : undefined, w: 10, h: 8, d: 10, at: [0, 8 * s, 0], pivot: [0, 0, 0], texture: 'kit_metal' });
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      parts.push({ type: 'box', name: `seg${s}_f${k}`, parent: `seg${s}`, w: 4, h: 3, d: 4, at: [Math.round(9 * Math.cos(a)), 8 * s + 3, Math.round(9 * Math.sin(a))], pivot: [0, 1, 0], texture: 'kit_cloth' });
    }
  }
  await tool('art_model', { action: 'create', name: 'kit_rig', parts });
  await tool('art_model', { action: 'pose', name: 'kit_rig', pose: 'bend', parts: Object.fromEntries(Array.from({ length: 10 }, (_, s) => [`seg${s}`, { rot: [0, 0, 6] }])) });
  await tool('art_model', { action: 'animate', name: 'kit_rig', clip: 'sway', loop: true, keys: [{ t: 0, pose: 'rest' }, { t: 0.5, pose: 'bend', ease: 'smooth' }, { t: 1, pose: 'rest', ease: 'smooth' }] });
  // skinned model: a lathed column on a chain skeleton with heat weights
  await tool('art_model', { action: 'create', name: 'kit_skin', parts: [
    { type: 'cylinder', r: 6, h: 64, segments: 12, texture: 'kit_cloth' },
  ] });
  await tool('art_model', { action: 'skeleton', name: 'kit_skin', skeleton: { template: 'chain', count: 4, from: [0, 0, 0], to: [0, 64, 0] } });
  await tool('art_model', { action: 'skin', name: 'kit_skin', skin: { method: 'heat' } });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [name, home, seed] = process.argv.slice(2);
  if (!name || !home) { console.error('usage: node scripts/perf/fixtures.mjs <fixture> <home> [seed]'); process.exit(2); }
  const t0 = performance.now();
  const n = await buildFixture(name, path.resolve(home), seed ? Number(seed) : 1);
  console.log(`fixture ${name}: ${n} calls, ${Math.round(performance.now() - t0)} ms -> ${path.resolve(home)}`);
}

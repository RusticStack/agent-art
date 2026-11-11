// S6: end-to-end engine calls as an agent would make them (create, update, preview, export) on the mixed model.
// usage: node --expose-gc e2e.mjs <units> [out.json]   (HOME is a temp dir, never ~/.agent-art)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../../../../src/engine.js';
import { makeDef } from './models.mjs';

const units = Number(process.argv[2] ?? 1);
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-s6-'));
const e = new Engine({ home });
const t = (label, fn) => { global.gc?.(); const t0 = performance.now(); let r; try { r = fn(); } catch (err) { console.log(JSON.stringify({ units, step: label, error: String(err.message).slice(0, 200) })); return null; } const ms = performance.now() - t0; console.log(JSON.stringify({ units, step: label, ms: +ms.toFixed(0), rss_mb: +(process.memoryUsage().rss / 1048576).toFixed(0), tris: r?.triangles })); return r; };

t('create gunship template', () => e.run('model_create', { name: 'gunship', template: 'gunship', unwrap: false }));
const { def } = makeDef('mixed', units);
const parts = def.parts;
const r = t('model_create (all parts, unwrap:false)', () => e.run('model_create', { name: 'mixed', unwrap: false, parts }));
t('model_update (move one part)', () => e.run('model_update', { name: 'mixed', set: { 1: { at: [0, 5, 700] } } }));
t('model_preview (default 5 views, 192 px)', () => e.run('model_preview', { name: 'mixed' }));
t('model_preview (game 512 px)', () => e.run('model_preview', { name: 'mixed', views: ['game'], size: 512 }));
t('model_export (glb)', () => e.run('model_export', { name: 'mixed', path: path.join(home, 'mixed.glb') }));
t('model_info', () => e.run('model_info', { name: 'mixed' }));
try { fs.rmSync(home, { recursive: true, force: true }); } catch {}

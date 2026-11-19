// Identity corpus: sha256 of every output of every perf case (reply text with the run's
// folders replaced, and every file the call added or changed in its home).
// Use: node scripts/perf/corpus.mjs --check [case ...]   re-runs, compares, exit 1 on a difference
//      node scripts/perf/corpus.mjs --write [case ...]   records (only when a brief allows an output to change)
//      node scripts/perf/corpus.mjs --check --pow-legacy  same check with V8's legacy Math.pow in every
//        process of every case (preload pow-legacy.mjs through NODE_OPTIONS); the stored hashes must still match
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, loadCases, runOnce } from './measure.mjs';

export const CORPUS = path.join(ROOT, 'test', 'perf', 'corpus.json');
export const POW_LEGACY = pathToFileURL(path.join(ROOT, 'scripts', 'perf', 'pow-legacy.mjs')).href;

/** The build parts that can move an output byte: recorded with --write, compared by --check. */
export const runtimeInfo = () => {
  const v = process.versions;
  return { node: v.node, v8: v.v8, zlib: v.zlib, icu: v.icu, brotli: v.brotli, platform: process.platform, arch: process.arch };
};

/** One line naming what differs between the stored runtime and this one, or '' when equal. */
export function runtimeNote(stored, now = runtimeInfo()) {
  if (!stored) return '';
  const d = Object.keys(now).filter((k) => stored[k] !== now[k]).map((k) => `${k} ${stored[k]} -> ${now[k]}`);
  return d.length ? `note: this runtime differs from the one the corpus was written on: ${d.join(', ')}` : '';
}

/** Differences between two output records, as short lines. */
export function diffOutputs(want, got) {
  const d = [];
  if (want.reply !== got.reply) d.push('reply text differs');
  for (const k of new Set([...Object.keys(want.files), ...Object.keys(got.files)])) {
    if (!(k in got.files)) d.push(`${k}: missing`);
    else if (!(k in want.files)) d.push(`${k}: new file`);
    else if (want.files[k] !== got.files[k]) d.push(`${k}: bytes differ`);
  }
  if (JSON.stringify(want.removed) !== JSON.stringify(got.removed)) d.push('removed files differ');
  return d;
}

export async function corpus(mode, names = [], log = console.error, { powLegacy = false, broker = false } = {}) {
  if (powLegacy && mode !== 'check') throw new Error('--pow-legacy works with --check only');
  const cases = loadCases(names);
  const stored = fs.existsSync(CORPUS) ? JSON.parse(fs.readFileSync(CORPUS, 'utf8')) : { cases: {} };
  if (mode === 'check') { const n = runtimeNote(stored.runtime); if (n) log(n); }
  const env = powLegacy ? { NODE_OPTIONS: `${process.env.NODE_OPTIONS ? process.env.NODE_OPTIONS + ' ' : ''}--import=${POW_LEGACY}` } : {};
  // --broker: every call goes through the home's broker (started by the call, stopped after it)
  if (broker) env.AGENT_ART_NO_BROKER = '';
  let bad = 0;
  for (const c of cases) {
    const r = await runOnce(c, 0, { env });
    if (r.code !== 0) { bad++; log(`${c.name}: FAILED with code ${r.code}: ${r.stderr_tail}`); continue; }
    if (mode === 'write') { stored.cases[c.name] = r.outputs; log(`${c.name}: recorded`); continue; }
    const want = stored.cases[c.name];
    if (!want) { bad++; log(`${c.name}: not in the corpus (run --write once)`); continue; }
    const d = diffOutputs(want, r.outputs);
    if (d.length) { bad++; log(`${c.name}: DIFFERS: ${d.join('; ')}`); } else log(`${c.name}: same`);
  }
  if (mode === 'write') {
    stored.note = 'sha256 of perf case outputs; written by scripts/perf/corpus.mjs --write, checked by --check';
    stored.runtime = runtimeInfo();
    stored.cases = Object.fromEntries(Object.entries(stored.cases).sort(([a], [b]) => (a < b ? -1 : 1)));
    fs.writeFileSync(CORPUS, JSON.stringify(stored, null, 1) + '\n');
  }
  return bad;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = process.argv.slice(2);
  const mode = a.includes('--write') ? 'write' : a.includes('--check') ? 'check' : null;
  if (!mode) { console.error('usage: node scripts/perf/corpus.mjs --check [--pow-legacy] [--broker]|--write [case ...]'); process.exit(2); }
  const powLegacy = a.includes('--pow-legacy');
  if (powLegacy && mode !== 'check') { console.error('usage: --pow-legacy works with --check only'); process.exit(2); }
  const broker = a.includes('--broker');
  if (broker && mode !== 'check') { console.error('usage: --broker works with --check only'); process.exit(2); }
  const bad = await corpus(mode, a.filter((x) => !x.startsWith('--')), console.error, { powLegacy, broker });
  console.log(bad ? `${bad} case(s) differ or failed` : 'corpus: all cases same');
  if (bad) process.exitCode = 1;
}

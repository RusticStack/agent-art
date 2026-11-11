// The control directory of a run: <base>/.control/<run id>/, a sibling of the run directory that the
// subject prompt never names. It holds what scoring trusts: the manifest (subject label, tool
// version, start time, budget, brief hash, port), a per-run secret, and the call log the wrapper
// (aa.mjs, generated in the run directory) appends to. Manifest and log records carry an HMAC
// (log records are chained), so an edit is reported as tampering, not scored.
// This is tamper-evidence against a subject that edits its own rules by accident or by trying; a
// subject that deliberately finds the control directory and the secret could still forge records.
// The subject runs as the same OS user: keep it out of the control directory by not naming it.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { stableStringify } from './common.mjs';

export const controlDirFor = (runDir) => path.join(path.dirname(path.resolve(runDir)), '.control', path.basename(path.resolve(runDir)));
const hmac = (secret, text) => crypto.createHmac('sha256', secret).update(text).digest('hex');
const strip = (o, k = 'mac') => { const c = { ...o }; delete c[k]; return c; };

export function writeControl(controlDir, { manifest, config }) {
  fs.mkdirSync(controlDir, { recursive: true });
  const secret = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(path.join(controlDir, 'secret.key'), secret);
  const m = { ...manifest };
  m.mac = hmac(secret, stableStringify(strip(m)));
  fs.writeFileSync(path.join(controlDir, 'manifest.json'), JSON.stringify(m, null, 2) + '\n');
  fs.writeFileSync(path.join(controlDir, 'config.json'), JSON.stringify(config, null, 2) + '\n');
  fs.writeFileSync(path.join(controlDir, 'calls.jsonl'), '');
  return m;
}

/** -> {manifest, secret, problems:[]}; throws when the control directory does not exist at all. */
export function readControl(controlDir) {
  if (!fs.existsSync(path.join(controlDir, 'manifest.json'))) throw new Error(`no control record at ${controlDir} (a run prepared by this harness has one next to its run directory; pass --control <dir> for an archived run)`);
  const problems = [];
  const manifest = JSON.parse(fs.readFileSync(path.join(controlDir, 'manifest.json'), 'utf8'));
  let secret = '';
  try { secret = fs.readFileSync(path.join(controlDir, 'secret.key'), 'utf8').trim(); } catch { problems.push('the control secret is missing'); }
  if (secret && manifest.mac !== hmac(secret, stableStringify(strip(manifest)))) problems.push('the run manifest was changed after prepare (its signature does not match)');
  return { manifest, secret, problems };
}

/** Verify and read the call log. -> {records, problems:[]} (records after a broken link are still returned, flagged). */
export function readLog(controlDir, secret) {
  const file = path.join(controlDir, 'calls.jsonl');
  const problems = [];
  const records = [];
  let prev = '';
  const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim()) : [];
  for (const [i, line] of lines.entries()) {
    let r;
    try { r = JSON.parse(line); } catch { problems.push(`call log line ${i + 1} is not valid JSON`); continue; }
    const want = secret ? hmac(secret, `${prev}\n${stableStringify(strip(r))}`) : null;
    if (want && r.mac !== want) problems.push(`call log record ${r.seq ?? i + 1} does not match its signature (edited, removed or reordered)`);
    if (r.seq !== i + 1) problems.push(`call log record ${i + 1} has sequence ${r.seq} (a record is missing or duplicated)`);
    prev = r.mac || prev;
    records.push(r);
  }
  return { records, problems: problems.slice(0, 5) };
}

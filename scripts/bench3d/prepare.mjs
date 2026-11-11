#!/usr/bin/env node
// Prepare one benchmark run:
//   node scripts/bench3d/prepare.mjs <brief> --subject <label> [--run <id>] [--out <dir>] [--calls N] [--minutes N] [--port N] [--force] [--json]
// Creates <out>/<run>/ (what the subject sees): an empty workspace home/, views/, calls/, the wrapper aa.mjs
// and subject-prompt.md. Everything scoring trusts goes to the sibling control directory
// <out>/.control/<run>/ (control.mjs): manifest, secret, call log. The scoring rules are NOT copied
// into the run: score.mjs reads them from this repository's briefs/<id>.json.
// The subject interface is a plain text prompt plus the run directory: hand subject-prompt.md to any agent
// that can run shell commands (a subagent, a headless CLI agent) and wait for it to call `aa.mjs done`.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseArgs, isMain, benchBase, assertSafeRunDir, slug, loadBrief, listBriefs, toolVersion, fwd, hashOf, freePort, validatePort, dictatedOf, measuredNote, BIN, HERE } from './common.mjs';
import { detectCritique } from './critique.mjs';
import { writeControl, controlDirFor, digestDir } from './control.mjs';

const sha = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);

/**
 * The operating note. Identical for every brief (only the run folder and the budget numbers change) and
 * deliberately free of modelling advice: the tool's own help is what the benchmark measures.
 */
export function operatingNote({ runDir, maxCalls, maxMinutes }) {
  const run = fwd(runDir);
  return `## How to work (the same for every task)

You work with the agent-art tools only. They are normally an MCP server; in this run you call them through one command, \`aa.mjs\`, one call per shell command. Everything you create lives in this run's workspace.

    node "${run}/aa.mjs" tool <art_tool> --file "${run}/calls/call.json"

Write the JSON arguments of the call to a file and pass it with \`--file\` (this works the same in bash and PowerShell). You can also pipe the JSON on stdin: \`node "${run}/aa.mjs" tool <art_tool> -\`. Inline JSON in quotes works in bash, but some shells (Windows PowerShell) change the quotes, so prefer the file.

- \`node "${run}/aa.mjs" tools\` prints the tool list with each tool's arguments. The help is the tool \`art_help\` (call it with \`{}\` to see what it offers).
- A tool that returns an image writes it to \`${run}/views/view.png\` (the next one overwrites it); add \`--out "${run}/views/<name>.png"\` to keep several. You can open image files to look at them; preview images of your own work are fair to use.
- Use only these tools and their help to learn how they work. Do not read any file outside \`${run}\` and do not run any other command than \`aa.mjs\` against the tools.
- Budget: at most ${maxCalls} calls of \`aa.mjs\` in total (help reads, previews and failed calls count) and about ${maxMinutes} minutes. Stop when the result is good, not when the budget is spent.
- When you are finished, run \`node "${run}/aa.mjs" done --file "${run}/calls/done.json"\` with the file containing \`{"models": ["<name of each final model>"], "notes": "<optional: anything the reviewer should know>"}\`. A model counts only if it is exported as a .glb by the tool.
`;
}

export async function prepareRun(briefId, opts = {}) {
  const brief = loadBrief(briefId);
  const subject = String(opts.subject || '').trim();
  if (!subject) throw new Error('--subject <label> is required (for example sonnet-5.5 or haiku-5.5)');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const runId = slug(opts.run || `${brief.id}-${slug(subject)}-${stamp}`);
  const base = path.resolve(opts.out || benchBase());
  const runDir = path.join(base, runId);
  const controlDir = controlDirFor(runDir);
  assertSafeRunDir(runDir);
  if (((fs.existsSync(runDir) && fs.readdirSync(runDir).length) || fs.existsSync(controlDir)) && !opts.force) throw new Error(`run ${runId} already exists in ${base} (pick another --run id or pass --force)`);
  if (opts.force) { fs.rmSync(runDir, { recursive: true, force: true }); fs.rmSync(controlDir, { recursive: true, force: true }); }
  const port = opts.port !== undefined ? validatePort(opts.port) : await freePort();
  for (const d of ['home', 'views', 'calls']) fs.mkdirSync(path.join(runDir, d), { recursive: true });
  const maxCalls = Number(opts.calls || brief.budget.max_calls);
  const maxMinutes = Number(opts.minutes || brief.budget.max_minutes || 40);
  if (!(maxCalls > 0) || !(maxMinutes > 0)) throw new Error('--calls and --minutes must be positive numbers');
  const budget = { max_calls: maxCalls, max_minutes: maxMinutes };
  const prompt = `# Task: ${brief.title}\n\n${brief.prompt}\n\n${measuredNote(brief)}\n---\n\n${operatingNote({ runDir, maxCalls, maxMinutes })}`;
  fs.writeFileSync(path.join(runDir, 'subject-prompt.md'), prompt);
  const wrapper = fs.readFileSync(path.join(HERE, 'wrapper.template.mjs'), 'utf8');
  fs.writeFileSync(path.join(runDir, 'aa.mjs'), wrapper);
  const crit = detectCritique();
  const manifest = {
    schema: 2,
    run_id: runId,
    brief: brief.id,
    brief_title: brief.title,
    brief_hash: hashOf(brief),
    prompt_hash: sha(prompt),
    wrapper_hash: sha(wrapper),
    subject,
    created: new Date().toISOString(),
    subject_tool: toolVersion(),
    node: process.version,
    budget,
    home0: digestDir(path.join(runDir, 'home')),
    port,
    subject_critique: { available: crit.available, source: crit.source, note: crit.available ? 'the subject\'s tool offers the critique, so the subject could call it' : crit.reason },
  };
  writeControl(controlDir, { manifest, config: { bin: fwd(BIN), port, session: runId, call_timeout_s: 180, deliverables: brief.deliverables.models.map((m) => m.name), dictated: dictatedOf(brief) } });
  return { runDir, controlDir, runId, manifest, prompt };
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2), { bools: ['force', 'json'] });
  try {
    const briefId = args._[0];
    if (!briefId) throw new Error(`usage: prepare.mjs <brief> --subject <label> [--run <id>] [--out <dir>] [--calls N] [--minutes N] [--port N] [--force] [--json]\nbriefs: ${listBriefs().join(', ')}`);
    const r = await prepareRun(briefId, args);
    if (args.json) console.log(JSON.stringify({ run_dir: fwd(r.runDir), run_id: r.runId, prompt: fwd(path.join(r.runDir, 'subject-prompt.md')) }));
    else {
      const m = r.manifest;
      console.log(`prepared ${r.runId}`);
      console.log(`  run directory : ${fwd(r.runDir)}`);
      console.log(`  subject prompt: ${fwd(path.join(r.runDir, 'subject-prompt.md'))}`);
      console.log(`  tool          : agent-art ${m.subject_tool.version} @ ${m.subject_tool.commit || 'no git'}${m.subject_tool.dirty ? ' (dirty)' : ''}; critique ${m.subject_critique.available ? 'available' : 'not in this build'}; port ${m.port}`);
      console.log(`  next          : give the subject its prompt and wait for it to run aa.mjs done, then: node scripts/bench3d/score.mjs "${fwd(r.runDir)}"`);
    }
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
}

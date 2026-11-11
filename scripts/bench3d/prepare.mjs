#!/usr/bin/env node
// Prepare one benchmark run:
//   node scripts/bench3d/prepare.mjs <brief> --subject <label> [--run <id>] [--out <dir>] [--calls N] [--minutes N] [--port N] [--force] [--json]
// Creates <out>/<run>/ with an empty workspace (home/), subject-prompt.md (the brief's prompt plus a
// fixed operating note), a frozen copy of the brief (brief.json) and run.json (the manifest).
// The subject interface is a plain text prompt plus the run directory: hand subject-prompt.md to any
// agent that can run shell commands (a subagent, a headless CLI agent) and wait for DONE.json.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseArgs, isMain, benchBase, assertSafeRunDir, slug, loadBrief, listBriefs, toolVersion, bridgeCommands, fwd, REPO } from './common.mjs';
import { detectCritique } from './critique.mjs';

const sha = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);

/**
 * The operating note. Identical for every brief (only the paths and the budget numbers change) and
 * deliberately free of modelling advice: the tool's own help is what the benchmark measures.
 */
export function operatingNote({ runDir, home, runId, port, maxCalls, maxMinutes }) {
  const run = fwd(runDir);
  const { bash, powershell } = bridgeCommands({ home, runId, port });
  return `## How to work (the same for every task)

You work with the agent-art tools only. They are normally an MCP server; in this run you call them through a command line bridge, one call per shell command. Everything you create lives in this run's workspace, so stay inside it.

Call a tool from bash:

    ${bash} tool <art_tool> '<json>' --out "${run}/views/view.png"

or from PowerShell:

    ${powershell} tool <art_tool> '<json>' --out "${run}/views/view.png"

- \`tools\` (instead of \`tool <art_tool> ...\`) prints the tool list with each tool's arguments. The help is available through the tool \`art_help\` (call it with \`'{}'\` to see what it offers).
- To avoid shell quoting problems pass the JSON from a file (\`@${run}/call.json\`) or on stdin (\`-\`). Use forward slashes in paths inside JSON.
- A tool that returns an image writes it to the \`--out\` file (the next one overwrites it, so use a new file name under \`${run}/views/\` to keep several). You can open image files to look at them; preview images of your own work are fair to use.
- Use only these tools and their help to learn how they work. Do not read the agent-art source code or any file outside \`${run}\`.
- Budget: at most ${maxCalls} tool calls in total (help reads and previews count) and about ${maxMinutes} minutes. Stop when the result is good, not when the budget is spent.
- When you are finished, write \`${run}/DONE.json\` containing \`{"models": ["<name of each final model>"], "notes": "<optional: anything the reviewer should know>"}\`. Writing it ends the run, also if you are not fully satisfied with the result.
`;
}

export function prepareRun(briefId, opts = {}) {
  const brief = loadBrief(briefId);
  const subject = String(opts.subject || '').trim();
  if (!subject) throw new Error('--subject <label> is required (for example sonnet-5.5 or haiku-5.5)');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const runId = slug(opts.run || `${brief.id}-${slug(subject)}-${stamp}`);
  const base = path.resolve(opts.out || benchBase());
  const runDir = path.join(base, runId);
  assertSafeRunDir(runDir);
  if (fs.existsSync(runDir) && fs.readdirSync(runDir).length && !opts.force) throw new Error(`run directory ${runDir} already exists and is not empty (pick another --run id or pass --force)`);
  const home = path.join(runDir, 'home');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(path.join(runDir, 'views'), { recursive: true });
  const maxCalls = Number(opts.calls || brief.budget.max_calls);
  const maxMinutes = Number(opts.minutes || brief.budget.max_minutes || 40);
  const port = Number(opts.port || 47420);
  const budget = { max_calls: maxCalls, max_minutes: maxMinutes };
  const note = operatingNote({ runDir, home, runId, port, maxCalls, maxMinutes });
  const prompt = `# Task: ${brief.title}\n\n${brief.prompt}\n\n---\n\n${note}`;
  fs.writeFileSync(path.join(runDir, 'subject-prompt.md'), prompt);
  const frozen = { ...brief, budget };
  fs.writeFileSync(path.join(runDir, 'brief.json'), JSON.stringify(frozen, null, 2) + '\n');
  const cmds = bridgeCommands({ home, runId, port });
  const manifest = {
    schema: 1,
    run_id: runId,
    brief: brief.id,
    brief_title: brief.title,
    brief_hash: sha(JSON.stringify(frozen)),
    prompt_hash: sha(prompt),
    subject,
    created: new Date().toISOString(),
    tool: toolVersion(),
    node: process.version,
    budget,
    capabilities: detectCritique(),
    paths: { run: fwd(runDir), home: fwd(home), views: fwd(path.join(runDir, 'views')), prompt: fwd(path.join(runDir, 'subject-prompt.md')), done: fwd(path.join(runDir, 'DONE.json')) },
    cli: { env: cmds.env, bash: cmds.bash, powershell: cmds.powershell },
  };
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify(manifest, null, 2) + '\n');
  return { runDir, runId, manifest, prompt };
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2), { bools: ['force', 'json'] });
  try {
    const briefId = args._[0];
    if (!briefId) throw new Error(`usage: prepare.mjs <brief> --subject <label> [--run <id>] [--out <dir>] [--calls N] [--minutes N] [--port N] [--force] [--json]\nbriefs: ${listBriefs().join(', ')}`);
    const r = prepareRun(briefId, args);
    if (args.json) console.log(JSON.stringify({ run_dir: fwd(r.runDir), run_id: r.runId, prompt: fwd(path.join(r.runDir, 'subject-prompt.md')) }));
    else {
      console.log(`prepared ${r.runId}`);
      console.log(`  run directory : ${r.runDir}`);
      console.log(`  subject prompt: ${path.join(r.runDir, 'subject-prompt.md')}`);
      console.log(`  tool          : agent-art ${r.manifest.tool.version} @ ${r.manifest.tool.commit || 'no git'}${r.manifest.tool.dirty ? ' (dirty)' : ''}; critique ${r.manifest.capabilities.available ? 'available' : 'not in this build'}`);
      console.log(`  next          : give the subject its prompt, wait for ${path.join(r.runDir, 'DONE.json')}, then: node ${path.relative(process.cwd(), path.join(REPO, 'scripts/bench3d/score.mjs')) || 'score.mjs'} "${r.runDir}"`);
    }
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
}

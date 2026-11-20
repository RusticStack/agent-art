#!/usr/bin/env node
// Agent Art CLI: `serve` (web UI + API), `mcp` (MCP stdio server), `op` (one-off operation).
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { isMainThread, workerData, parentPort } from 'node:worker_threads';
import { resolveHome, batchOutPath } from '../src/cli.js';
import { debugLevel, readUsage, summarizeUsage, formatUsage, transcriptUsage, formatTranscript, UsageLog, usageFile } from '../src/usage.js';
import { resolveBinding, startFolder, validSlug, CONFIG_NAME, CONFIG_VERSION, FLAT, projectAction } from '../src/project.js';
import { brokerOff, brokerStamp, findBroker, brokerCall, runBroker, stopBroker, brokerStatus, workerMain, getJSON } from '../src/broker.js';
// The program's modules are loaded on first use, so a call that the broker runs (tool, op, batch)
// starts a thin client: these few modules and node built-ins only.
const engineMod = () => import('../src/engine.js');
const serverMod = () => import('../src/server.js');
const mcpMod = () => import('../src/mcp.js');
const profilesMod = () => import('../src/profiles.js');

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// the same values as server.js VERSION and APP_ID, without loading the server
const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const APP_ID = 'agent-art';
const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const v = argv[i + 1];
  argv.splice(i, v && !v.startsWith('--') ? 2 : 1);
  return v && !v.startsWith('--') ? v : true;
};
const port = Number(flag('port') || process.env.AGENT_ART_PORT || 7420);
// Workspace: --home / AGENT_ART_HOME, else always ~/.agent-art. No implicit fallback to a
// ./workspace folder next to a source checkout (that silently split workspaces between clients).
const home = resolveHome(flag('home'), process.env, os.homedir());
const legacy = path.join(ROOT, 'workspace');
const legacyNote = () => {
  if (fs.existsSync(legacy) && path.resolve(legacy) !== home) console.error(`note: ${legacy} is no longer used implicitly (since 0.3.0); the workspace is ${home}. Pass --home "${legacy}" to use it.`);
};
const open = flag('open');
// project per folder: --project <name> / AGENT_ART_PROJECT, else --dir, else the current folder, then
// the nearest .agent-art.json. No config and no name: the flat home, exactly as before.
const projectFlag = flag('project'), dirFlag = flag('dir');
let bindingCache;
const binding = () => bindingCache ??= resolveBinding({ home, project: projectFlag === true ? undefined : projectFlag, dir: dirFlag === true ? undefined : dirFlag, env: process.env, cwd: process.cwd(), client: 'cli' });
/** The store of a tool / op / batch call; a bad config is an error (never the flat home). */
const callStore = () => { const b = binding(); if (b.error) throw new Error(b.error); return b.store; };
// --in-process (a switch, never takes a value) or AGENT_ART_NO_BROKER=1: tool / op / batch run in this process
const inProcess = (() => { const i = argv.indexOf('--in-process'); if (i < 0) return false; argv.splice(i, 1); return true; })() || brokerOff();
const profileFlag = flag('profile'); // --profile / AGENT_ART_PROFILE: which tools mcp, tools and tool offer
// --debug [full|on|off]: only those words are its value, so `--debug mcp` still runs mcp
const debugFlag = (() => {
  const i = argv.indexOf('--debug');
  if (i < 0) return undefined;
  const v = argv[i + 1];
  const takes = v && /^(full|on|off|1|0|true|false)$/i.test(v);
  argv.splice(i, takes ? 2 : 1);
  return takes ? v : true;
})();
const [cmd = 'help', ...rest] = argv;

const usageText = (OP_NAMES) => `agent-art — pixel art editor for AI agents, with a live web UI

  agent-art serve [--port 7420] [--home DIR] [--open]   run the web UI + API
  agent-art mcp   [--port 7420] [--home DIR] [--open] [--debug [full]] [--profile P]   MCP stdio server; always runs the web UI
        --profile / AGENT_ART_PROFILE: default (the released tools) | 2d | audio | legacy3d | 3d | all, or several ("2d,3d")
        (reuses a running 'serve', else hosts it; next free port if taken). --open / AGENT_ART_OPEN=1 opens the browser.
        --debug / AGENT_ART_DEBUG=1 logs every tool call (estimated tokens, time, errors, engine ops) to
        <home>/debug/usage-<date>.jsonl; "full" also keeps the arguments; AGENT_ART_DEBUG_FILE picks the file
  agent-art usage [FILE|DIR ...] [--since 2026-11-01] [--session ID] [--tool art_x] [--json] [--transcript F.jsonl]
        report from the debug logs (default <home>/debug): cost per tool and action, biggest replies, errors,
        repeats, help reads, suggestions. --transcript adds the real token usage from a Claude Code session log
  agent-art op <op> [json | @file.json | -] [--out f.png]  run one operation ("-" reads the JSON from stdin)
  agent-art batch <file.jsonl | file.json | -> [--out-dir DIR] [--keep-going]
        run many ops in order; each item is {"op": "...", "args": {...}, "out": "optional.png"}
  agent-art tools                      the MCP tool list + server instructions (for agents without MCP)
  agent-art tool <art_tool> [json | @file.json | -] [--out view.png]   (default <home>/views/view.png)
        call one MCP tool exactly as an MCP client would; an image reply is written to --out
  agent-art help [topic [section] | op] [--full]   guides (workflow, textures, characters, animation, rig, 3d, ...;
        long ones print a core + section index) or a draw command's usage
  agent-art setup 3d [--check]          install the 3D profile's libraries into <home>/setup3d (--check: list present / missing, installs nothing)
  agent-art setup 3d picture            also fetch the picture models (cut-out and part masks, about 1.9 GB, size and sha256 checked)
  agent-art skills [--out DIR]         write the agent skills as <DIR>/<name>/SKILL.md (default ./agent-art-skills)
  agent-art project where | use <name>|(home) [--dir DIR]   which store this folder binds to (.agent-art.json); use writes it
        --adopt: plan moving the flat home's project <name> into its store; --adopt --apply PLAN moves it (restore undoes it)
  agent-art broker [status|stop]       the home's broker: tool, op and batch calls run in it (started on first use,
        stops after 10 idle minutes). --in-process / AGENT_ART_NO_BROKER=1: run the call in the calling process

Tip (Windows / any shell): avoid quoting problems by piping JSON on stdin:
  node bin/agent-art.js op draw - <<'EOF'
  {"canvas":"stone","commands":[{"op":"rect","color":"#888"}]}
  EOF

ops: ${OP_NAMES.join(', ')}
env: AGENT_ART_PORT, AGENT_ART_HOME, AGENT_ART_PROFILE, AGENT_ART_OPEN, AGENT_ART_DEBUG, AGENT_ART_DEBUG_FILE (workspace: ${home})`;

/** Debug usage log for CLI calls (--debug / AGENT_ART_DEBUG); AGENT_ART_DEBUG_SESSION groups a run's calls. */
let cliLog;
function cliUsage() {
  if (cliLog !== undefined) return cliLog;
  const level = debugLevel(debugFlag);
  cliLog = level ? new UsageLog({ file: usageFile(home), level, version: VERSION, session: process.env.AGENT_ART_DEBUG_SESSION || undefined }) : null;
  return cliLog;
}

function readStdin() {
  return fs.readFileSync(0, 'utf8');
}

function parseArgs(json) {
  if (!json) return {};
  if (json === '-') return JSON.parse(readStdin() || '{}');
  if (json.startsWith('@')) return JSON.parse(fs.readFileSync(json.slice(1), 'utf8'));
  return JSON.parse(json);
}

/** Runner: through the live server when it is up (so the UI updates), else in-process. */
async function makeRunner() {
  const store = callStore();
  const bound = binding().project != null;
  let remote = false;
  try {
    const h = (await getJSON(`http://127.0.0.1:${port}/api/health`, { timeout: 1000 })).body; // node:http: the thin client does not load fetch
    // the CLI is a thin client: it still uses the running server (so the UI and the shared
    // workspace stay in sync) but warns when versions differ
    remote = h.app === APP_ID;
    // a server on another workspace is not ours: --home / AGENT_ART_HOME must win, so run in-process
    const same = (p) => { const r = path.resolve(String(p || '')); return process.platform === 'win32' ? r.toLowerCase() : r; };
    if (remote && h.home && same(h.home) !== same(home)) { if (!flag('home')) console.error(`note: the server on port ${port} uses ${h.home}; this call runs in-process on ${home}`); remote = false; }
    if (remote && h.version !== VERSION) console.error(`note: server on port ${port} is Agent Art ${h.version || '<0.2.1'}, this CLI is ${VERSION}; ops run on the server's version`);
  } catch { /* not running */ }
  if (!remote && !inProcess) {
    // the home's broker (started on first use); any reason it cannot serve this call is one note
    // on stderr and the call runs in-process, as before
    const found = await findBroker({ home, version: VERSION, root: ROOT, stamp: brokerStamp({ root: ROOT, version: VERSION }) });
    if (found.broker) {
      const b = found.broker;
      const send = async (call) => {
        const r = await brokerCall(b, bound ? { ...call, cwd: process.cwd(), project: binding().project } : { ...call, cwd: process.cwd() });
        if (r.stdout) process.stdout.write(r.stdout);
        if (r.stderr) process.stderr.write(r.stderr);
        return r;
      };
      return {
        broker: true,
        run: async (op, args) => { const r = await send({ kind: 'op', name: op, args }); if (!r.ok) throw new Error(r.error); return r.result; },
        batch: async (items, keepGoing) => { const r = await send({ kind: 'batch', items, keepGoing: !!keepGoing }); if (!r.ok) throw new Error(r.error); return r.results; },
        tool: async (name, args, timing) => send({ kind: 'tool', name, args, profile: profileFlag, profileEnv: process.env.AGENT_ART_PROFILE, timing: !!timing }),
        close: () => {},
      };
    }
    console.error(found.note);
  }
  if (remote) {
    return {
      run: async (op, args) => {
        // a bound call names its project; the server keeps one Engine per store
        const r = await (await fetch(`http://127.0.0.1:${port}/api/op`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(bound ? { op, args, project: binding().project } : { op, args }) })).json();
        if (!r.ok) throw new Error(r.error);
        return r.result;
      },
      close: () => {},
    };
  }
  const [{ Engine }, { packResult }] = await Promise.all([engineMod(), serverMod()]);
  const engine = bound ? new Engine({ home: store, sharedHome: home }) : new Engine({ home });
  return { run: async (op, args) => packResult(await engine.run(op, args)), close: () => engine.flush() };
}

function saveImage(result, file) {
  if (!result || !result.image) return result;
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, Buffer.from(result.image, 'base64'));
  return { ...result, image: `written to ${path.resolve(file)}` };
}

async function main() {
  if (cmd === 'serve') {
    legacyNote();
    const [{ Engine }, { startServer }, { openBrowser }] = await Promise.all([engineMod(), serverMod(), mcpMod()]);
    const engine = new Engine({ home });
    const { EngineHub } = await serverMod();
    const hub = new EngineHub(engine);
    await startServer(engine, { port, hub });
    // the current folder's binding is the project the UI opens on; requests without one stay on the flat home
    const b = binding();
    const page = b.project ? `/?project=${encodeURIComponent(b.project)}` : '';
    if (b.error) console.error(`note: ${b.error}; the UI opens on the flat home`);
    console.log(`Agent Art UI: http://localhost:${port}${page}  (workspace: ${b.project ? b.store : home})`);
    if (open) openBrowser(`http://localhost:${port}${page}`);
    const stop = () => { hub.flush(); process.exit(0); };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  } else if (cmd === 'mcp') {
    legacyNote();
    const [{ runMcp }, { activeProfile }] = await Promise.all([mcpMod(), profilesMod()]);
    const debug = debugLevel(debugFlag); // --debug [full] or AGENT_ART_DEBUG
    const profile = activeProfile(profileFlag).join(','); // an unknown name fails here with the valid ones
    await runMcp({ port, home, open: open || /^(1|true|yes)$/i.test(process.env.AGENT_ART_OPEN || ''), debug, profile, project: projectFlag === true ? undefined : projectFlag, dir: dirFlag === true ? undefined : dirFlag });
  } else if (cmd === 'op') {
    const [op, json] = rest;
    if (!op) throw new Error('usage: agent-art op <op> <json>');
    const out = flag('out');
    const args = parseArgs(json);
    const runner = await makeRunner();
    try {
      const result = saveImage(await runner.run(op, args), out || path.join(callStore(), 'views', 'render.png'));
      console.log(JSON.stringify(result, null, 2));
    } finally {
      runner.close();
    }
  } else if (cmd === 'batch') {
    const outDir = flag('out-dir') || '.';
    const keepGoing = flag('keep-going');
    const [file] = rest;
    if (!file) throw new Error('usage: agent-art batch <file.jsonl|file.json|->');
    const text = file === '-' ? readStdin() : fs.readFileSync(file, 'utf8');
    const trimmed = text.trim();
    const items = trimmed.startsWith('[') ? JSON.parse(trimmed) : trimmed.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('//')).map((l, i) => {
      try { return JSON.parse(l); } catch (e) { throw new Error(`line ${i + 1}: ${e.message}`); }
    });
    const runner = await makeRunner();
    let failed = 0;
    if (runner.broker) {
      // the whole batch runs on one Engine in the broker, as it would in this process
      const calls = [];
      let bad = null;
      for (const it of items) {
        try { calls.push({ op: it.op, args: it.args ?? Object.fromEntries(Object.entries(it).filter(([k]) => k !== 'op' && k !== 'out')), out: batchOutPath(outDir, it.out, calls.length) }); } catch (e) { bad = e; break; }
      }
      const results = await runner.batch(calls, keepGoing);
      for (const [i, res] of results.entries()) {
        const { op } = calls[i];
        try {
          if (!res.ok) throw new Error(res.error);
          // the broker thread already wrote the item's image, before the next item ran
          const r = res.result;
          const short = JSON.stringify(r);
          console.log(`[${i}] ${op} ok ${short.length > 300 ? short.slice(0, 300) + '…' : short}`);
        } catch (e) {
          failed++;
          console.log(`[${i}] ${op} FAILED: ${e.message}`);
          if (!keepGoing) { console.log(`stopped at item ${i} of ${items.length}`); process.exitCode = 1; break; }
        }
      }
      if (bad && (keepGoing || !failed)) throw bad;
      if (failed) process.exitCode = 1;
      return;
    }
    try {
      for (const [i, it] of items.entries()) {
        const op = it.op;
        const args = it.args ?? Object.fromEntries(Object.entries(it).filter(([k]) => k !== 'op' && k !== 'out'));
        try {
          let r = await runner.run(op, args);
          if (r && r.image) r = saveImage(r, batchOutPath(outDir, it.out, i));
          const short = JSON.stringify(r);
          console.log(`[${i}] ${op} ok ${short.length > 300 ? short.slice(0, 300) + '…' : short}`);
        } catch (e) {
          failed++;
          console.log(`[${i}] ${op} FAILED: ${e.message}`);
          if (!keepGoing) { console.log(`stopped at item ${i} of ${items.length}`); process.exitCode = 1; break; }
        }
      }
    } finally {
      runner.close();
    }
    if (failed) process.exitCode = 1;
  } else if (cmd === 'tools') {
    const [{ INSTRUCTIONS }, { activeProfile, listFor, toolsFor }] = await Promise.all([mcpMod(), profilesMod()]);
    const cliNote = 'CLI bridge: agent-art tool <art_tool> <json|-> [--out view.png]. --out is only written when the reply has an image (default <home>/views/view.png). A server already on the port is used only when it serves the same workspace (--home / AGENT_ART_HOME). Use forward slashes in JSON paths (C:/x/y.png: a backslash must be escaped in JSON). Each call is a fresh process: art_undo history only survives between calls while "agent-art serve" is running (same AGENT_ART_HOME / port).\n';
    const text = [`${INSTRUCTIONS}\n`, cliNote, ...toolsFor(activeProfile(profileFlag)).map((t) => `${t.name}: ${t.description}\n  args: ${Object.keys(t.inputSchema.properties || {}).join(', ')}\n`)].join('\n');
    console.log(text);
    // what a CLI agent loads instead of the MCP tool list
    cliUsage()?.start({ client: { name: 'cli' }, instructions: INSTRUCTIONS, tools: listFor(activeProfile(profileFlag)), prompts: [] });
    cliUsage()?.list('cli/tools', text);
  } else if (cmd === 'tool') {
    const [name, json] = rest;
    if (!name) throw new Error('usage: agent-art tool <art_tool> <json>');
    const pa = name === 'art_project' ? parseArgs(json) : null;
    if (pa && (pa.action === 'where' || pa.action === 'use')) {
      // the binding is this client's (folder, --project, --dir): answered here, the same way the
      // MCP server answers it, in-process and with a broker alike; it works while the config is bad
      const adopt = async (x) => { const runner = await makeRunner(); try { return await runner.run('project_adopt', x); } finally { runner.close(); } };
      const r = await projectAction(pa, { home, binding: binding(), rebind: (b) => (bindingCache = b), adopt, client: 'cli' });
      console.log(r.text);
      return;
    }
    const out = flag('out') || path.join(callStore(), 'views', 'view.png'); // never litter the current folder
    const runner = await makeRunner();
    const usage = cliUsage();
    const args = pa ?? parseArgs(json);
    const ops = [];
    const run = !usage ? runner.run : async (op, a) => { const o0 = performance.now(); try { return await runner.run(op, a); } finally { ops.push({ op, ms: Math.round(performance.now() - o0) }); } };
    // through the broker the whole call runs there (same runTool on a fresh Engine); its op timings come back
    const viaBroker = async () => { const r = await runner.tool(name, args, !!usage); ops.push(...(r.ops || [])); if (!r.ok) throw new Error(r.error); return r.content; };
    const t0 = performance.now();
    try {
      const content = runner.broker ? await viaBroker() : await (await mcpMod()).runTool(name, args, run, undefined, (await profilesMod()).activeProfile(profileFlag).join(','));
      usage?.call({ tool: name, args, content, ms: performance.now() - t0, ok: true, ops });
      for (const c of content) {
        if (c.type === 'text') console.log(c.text);
        else if (c.type === 'image') { fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true }); fs.writeFileSync(out, Buffer.from(c.data, 'base64')); console.log(`[image written to ${path.resolve(out)}]`); }
      }
    } catch (e) {
      usage?.call({ tool: name, args, content: [{ type: 'text', text: `Error: ${e.message}` }], ms: performance.now() - t0, ok: false, error: e.message, ops });
      throw e;
    } finally {
      runner.close();
    }
  } else if (cmd === 'help' && rest[0]) {
    const [{ helpText, TOPICS, EXTRA_TOPICS }, { allSkillNames, skillText }] = await Promise.all([import('../src/docs.js'), import('../src/skills.js')]);
    const full = rest.includes('--full');
    const [what, section] = rest.filter((r) => r !== '--full');
    if (allSkillNames().includes(what)) console.log(skillText(what, { full: true }));
    else if (TOPICS[what] || EXTRA_TOPICS[what] || what === 'index' || what === 'ops') console.log(helpText({ topic: what, section, full }));
    else console.log(helpText({ op: what }));
  } else if (cmd === 'usage') {
    const opt = (n) => { const v = flag(n); return v === true ? undefined : v; };
    const since = opt('since'), session = opt('session'), tool = opt('tool'), transcript = opt('transcript');
    const ji = argv.indexOf('--json'), json = ji >= 0; // a switch: never takes the next word (a log file) as its value
    if (json) argv.splice(ji, 1);
    const files = argv.slice(argv.indexOf('usage') + 1); // what is left after the flags were taken out
    const sources = files.length ? files : [process.env.AGENT_ART_DEBUG_FILE || path.join(home, 'debug')];
    const rep = summarizeUsage(readUsage(sources), { since, session, tool });
    const tr = transcript ? transcriptUsage(fs.readFileSync(transcript, 'utf8')) : null;
    if (json) console.log(JSON.stringify(tr ? { ...rep, transcript: tr } : rep, null, 2));
    else {
      if (!rep.calls && !rep.sessions) console.log(`no usage records in ${sources.join(', ')} (run the MCP server with --debug or AGENT_ART_DEBUG=1)`);
      else console.log(formatUsage(rep));
      if (tr) console.log('\n' + formatTranscript(tr));
    }
  } else if (cmd === 'setup') {
    const check = rest.includes('--check') || flag('check');
    const [what, ...sets] = rest.filter((r) => r !== '--check');
    if (what !== '3d') throw new Error('usage: agent-art setup 3d [picture] [--check]');
    const { checkSetup, formatCheck, runSetup } = await import('../src/setup3d.js');
    if (check) console.log(formatCheck(checkSetup(home)));
    else {
      const t0 = performance.now();
      const r = await runSetup(home, undefined, { sets });
      console.log(formatCheck(r));
      console.log(`setup 3d took ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    }
  } else if (cmd === 'skills') {
    const { allSkillNames, skillFile } = await import('../src/skills.js');
    const out = path.resolve(String(flag('out') || 'agent-art-skills'));
    for (const name of allSkillNames()) {
      const dir = path.join(out, `agent-art-${name}`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'SKILL.md'), skillFile(name));
    }
    console.log(`wrote ${allSkillNames().length} skills to ${out}`);
  } else if (cmd === 'project') {
    // where: the binding of this folder; use <name>|(home): write or remove this folder's config
    const [what, name] = rest;
    const where = (b) => [`project: ${b.project ?? FLAT}`, `store: ${b.store ?? '(none)'}`, `start: ${b.start} (rule: ${b.rule})`, `config: ${b.config ?? '(none)'}`, ...(b.error ? [`error: ${b.error}`] : [])].join('\n');
    if (what === 'where') console.log(where(binding()));
    else if (what === 'use' && name) {
      const dir = startFolder({ dir: dirFlag === true ? undefined : dirFlag, env: {}, cwd: process.cwd(), client: 'cli' }).dir;
      const file = path.join(dir, CONFIG_NAME);
      if (name === FLAT) fs.rmSync(file, { force: true });
      else {
        if (!validSlug(name)) throw new Error(`project ${JSON.stringify(name)} is not a valid name ([a-z0-9][a-z0-9._-]{0,63})`);
        fs.writeFileSync(file, JSON.stringify({ version: CONFIG_VERSION, project: name }) + '\n');
      }
      const nb = resolveBinding({ home, dir, env: {}, cwd: process.cwd(), client: 'cli' });
      console.log(where(nb));
      // --adopt: the plan (nothing moves); --adopt --apply <plan_id>: move that flat-home project here
      const ai = rest.indexOf('--apply');
      if (rest.includes('--adopt') || ai >= 0) {
        if (name === FLAT || nb.error) throw new Error('adopt needs a project name');
        bindingCache = nb;
        const runner = await makeRunner();
        try {
          const r = await runner.run('project_adopt', { name, ...(ai >= 0 ? { plan_id: rest[ai + 1], confirm: true } : {}) });
          console.log(`adopt: ${JSON.stringify(r)}`);
        } finally { runner.close(); }
      }
    } else throw new Error('usage: agent-art project where | use <name>|(home) [--adopt [--apply PLAN]] [--dir DIR]');
  } else if (cmd === 'broker') {
    // the broker of this home: run it here (how the CLI starts it), or ask its status / stop it
    const [what] = rest;
    if (what === 'stop') console.log((await stopBroker(home)) ? `stopped the broker of ${home}` : `no broker runs for ${home}`);
    else if (what === 'status') { const h = await brokerStatus(home); console.log(h ? JSON.stringify(h) : `no broker runs for ${home}`); }
    else if (what) throw new Error('usage: agent-art broker [status|stop]');
    else await runBroker({ home, version: VERSION, root: ROOT, stamp: brokerStamp({ root: ROOT, version: VERSION }) });
  } else {
    console.log(usageText((await engineMod()).OP_NAMES));
  }
}

// a broker thread is started through the entry (compile cache), and runs calls instead of the CLI
if (!isMainThread && workerData?.agentArtBroker) {
  await workerMain({ workerData, parentPort });
} else {
  main().catch((e) => {
    console.error(`error: ${e.message}`);
    process.exit(1);
  });
}

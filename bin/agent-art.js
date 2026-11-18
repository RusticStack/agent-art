#!/usr/bin/env node
// Agent Art entry. Checks the Node version, turns on Node's compile cache, then loads the
// program (src/main.js; dist/main.js in the package). Two files, because a module graph is
// compiled as a whole before it runs: the cache must be on before the program is imported.
// Kept parseable by old Node (static imports of node: built-ins only) so it can say why it stops.
import module from 'node:module';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const MIN = [26, 13, 0];
const have = process.versions.node.split('.').map(Number);
const tooOld = have[0] !== MIN[0] ? have[0] < MIN[0] : have[1] !== MIN[1] ? have[1] < MIN[1] : have[2] < MIN[2];
// Bun (a development tool here) reports a Node version of its own; the floor is for Node.
if (tooOld && !process.versions.bun) {
  process.stderr.write(`Agent Art needs Node.js 26.13 or newer. This is ${process.version}. Install the current LTS from nodejs.org.\n`);
  process.exit(1);
}

// Compile cache in the user cache folder, one folder per package version. NODE_COMPILE_CACHE
// (set by the user) and NODE_DISABLE_COMPILE_CACHE are Node's own switches and win.
if (!process.env.NODE_COMPILE_CACHE && !process.env.NODE_DISABLE_COMPILE_CACHE) {
  try {
    const version = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
    const env = process.env;
    const base = process.platform === 'win32' ? (env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'))
      : process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Caches')
      : (env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'));
    const root = path.join(base, 'agent-art', 'compile-cache');
    const dir = path.join(root, String(version));
    const fresh = !fs.existsSync(dir);
    module.enableCompileCache(dir);
    if (fresh && fs.existsSync(dir)) {
      for (const e of fs.readdirSync(root)) if (e !== String(version)) fs.rmSync(path.join(root, e), { recursive: true, force: true });
    }
  } catch {
    // no cache: the run goes on
  }
}

await import('../src/main.js');

// Test preload: `node --import ./scripts/preload.mjs --test ...` (npm test, npm run t).
// Turns Node's compile cache on for the test runner and its test processes, in the same folder
// as the entry (bin/agent-art.js): <user cache>/agent-art/compile-cache/<package version>.
// NODE_COMPILE_CACHE and NODE_DISABLE_COMPILE_CACHE win. Errors are ignored.
import module from 'node:module';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

// CLI calls made by tests run in their own process (no broker left behind per temp home); the
// broker's own tests clear this. An explicit value wins.
if (process.env.AGENT_ART_NO_BROKER === undefined) process.env.AGENT_ART_NO_BROKER = '1';

if (!process.env.NODE_COMPILE_CACHE &&!process.env.NODE_DISABLE_COMPILE_CACHE) {
  try {
    const version = String(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
    const env = process.env;
    const base = process.platform === 'win32' ? (env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'))
      : process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Caches')
      : (env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'));
    const dir = path.join(base, 'agent-art', 'compile-cache', version);
    module.enableCompileCache(dir);
    // test children inherit the folder through the environment
    process.env.NODE_COMPILE_CACHE = dir;
  } catch {
    // no cache: the tests run as before
  }
}

// Shared helpers for the 3D check, format and build scripts: find Bun, run a command.
// Bun is used when it is on PATH; every command also works with Node alone.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Folders the 3D check and format commands cover (TypeScript, relative to ROOT). */
export const TS_GLOBS = ['src/core3d/**/*.ts', 'src/tools3d/**/*.ts', 'test/3d/**/*.ts', 'test/setup/**/*.ts'];

/** True when the `bun` command runs. AGENT_ART_NO_BUN=1 forces the Node route. */
export function hasBun() {
  if (process.env.AGENT_ART_NO_BUN === '1') return false;
  const r = spawnSync('bun', ['--version'], { encoding: 'utf8', windowsHide: true });
  return r.status === 0;
}

/** Runs a command with inherited output; returns its exit code. */
export function run(cmd, args, opts = {}) {
  // No shell: `bun` is an executable (bun.exe on Windows, found on PATH without one).
  const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: ROOT, windowsHide: true, ...opts });
  if (r.error) throw r.error;
  return r.status ?? 1;
}

/** Path of a package's command-line file inside node_modules. */
export const binOf = (rel) => path.join(ROOT, 'node_modules', rel);

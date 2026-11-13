// Type check of the 3D code: `npm run check` (or `bun check`, which runs this script).
// Two projects: tsconfig.core3d.json (src/core3d, src/tools3d and their tests, strict TypeScript)
// and tsconfig.base.json (src/base, JavaScript with JSDoc types). Bun's checker when Bun is on
// PATH, else tsc. Options: --tsc forces tsc; -p <tsconfig> checks one other project (used by tests).
import { hasBun, run, binOf } from './tool3d.mjs';

const argv = process.argv.slice(2);
const pi = argv.indexOf('-p');
const projects = pi >= 0 ? [argv[pi + 1]] : ['tsconfig.core3d.json', 'tsconfig.base.json'];
const bun = !argv.includes('--tsc') && hasBun();

let failed = 0;
for (const p of projects) {
  const code = bun
    ? run('bun', ['check', '--no-script', '--no-pretty', '-p', p])
    : run(process.execPath, [binOf('typescript/bin/tsc'), '-p', p, '--pretty', 'false']);
  if (code !== 0) failed++;
}
console.log(failed ? `type check failed in ${failed} of ${projects.length} projects (${bun ? 'bun check' : 'tsc'})` : `type check passed: ${projects.join(', ')} (${bun ? 'bun check' : 'tsc'})`);
process.exit(failed ? 1 : 0);

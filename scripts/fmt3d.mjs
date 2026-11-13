// Formatting of the 3D code: `npm run fmt` (or `bun fmt`, which runs this script).
// Covers only src/core3d, src/tools3d, test/3d and test/setup TypeScript; released files are never
// reformatted. Bun's formatter when Bun is on PATH, else Prettier (Bun formats like Prettier; both
// read .prettierrc.json). Options: --check writes nothing and fails when a file needs formatting;
// --prettier forces Prettier; files after the options replace the default set.
import { hasBun, run, binOf, TS_GLOBS } from './tool3d.mjs';

const argv = process.argv.slice(2);
const check = argv.includes('--check');
const files = argv.filter((a) => !a.startsWith('--'));
const targets = files.length ? files : TS_GLOBS;
const bun = !argv.includes('--prettier') && hasBun();

const code = bun
  ? run('bun', ['fmt', '--no-script', '--no-error-on-unmatched-pattern', ...(check ? ['--check'] : []), ...targets])
  : run(process.execPath, [binOf('prettier/bin/prettier.cjs'), '--no-error-on-unmatched-pattern', check ? '--check' : '--write', ...targets]);
process.exit(code);

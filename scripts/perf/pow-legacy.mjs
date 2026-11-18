// Preload for `corpus.mjs --check --pow-legacy`: switches Math.pow and ** to V8's own fdlibm
// code (the Node 20 to 23 behaviour) in this process. Reached by every process of a case through
// NODE_OPTIONS=--import=<file URL of this>. The product never sets this flag; the gate proves
// that no output byte depends on the last bit of the platform's pow.
import v8 from 'node:v8';

v8.setFlagsFromString('--no-use-std-math-pow');
if (Math.pow(10, -4) !== 9.999999999999999e-5) {
  process.stderr.write('pow-legacy: --no-use-std-math-pow had no effect in this Node build\n');
  process.exit(3);
}

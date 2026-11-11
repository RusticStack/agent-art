// Fake model ops for the scan bite tests (test/style.test.js): never registered, never called. Each
// hides one kind of read the length scan (length-scan.js) must find: a read four helper calls deep, a
// destructured parameter, bracket-literal reads of args and of the definition, a model loaded through
// a helper, and a model file read outside the store accessor.
import fs from 'node:fs';
import path from 'node:path';

export const BITE_OPS = {
  // loads through a helper that reaches the store; args and def go four calls deep
  model_bite_deep(a) { const def = loadIt(this, a.name); return outer(a, def); },
  // bracket literals
  model_bite_bracket(a) { const def = getModel(this, a.name); return a['bracket_len'] + def['bracket_field'] + a['nest']?.inner_len; },
  // loads by reading the model file itself (not through the store)
  model_bite_file(a) { const def = readModelFile(this, a.name); return def.wobble + a.reach; },
};
function getModel() { return {}; }
function modelDefs() { return new Map(); }
function loadIt(e, n) { return modelDefs(e).get(n); }
function outer(a, def) { return middle(a, def); }
function middle(a, def) { return inner2(a, def); }
function inner2(a, def) { return probeInner(a) + def.deep_field; }
function probeInner({ zap_len, opts: o, ...rest }) { return zap_len + o.opt_len + rest.rest_len; }
function readModelFile(e, n) { return JSON.parse(fs.readFileSync(path.join(e.home, 'models', `${n}.json`), 'utf8')); }

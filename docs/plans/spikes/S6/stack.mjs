// Print the stack of the RangeError that AO texture bake / lifted unwrap hit on big meshes.
// usage: node stack.mjs <family> <units> ao|unwrap
import { buildModel } from '../../../../src/model3d.js';
import { bakeAO } from '../../../../src/bake.js';
import { facetsOf, layoutOf, normUnwrap, UNWRAP_LIMITS } from '../../../../src/uvunwrap.js';
import { makeDef, makeCtx } from './models.mjs';

const [family, units, what] = process.argv.slice(2);
const { def, getModel } = makeDef(family, Number(units));
const b = buildModel(def, makeCtx(getModel));
try {
  if (what === 'ao') bakeAO([{ meshes: [b.mesh] }], { mode: 'texture' });
  else {
    UNWRAP_LIMITS.facets = 1e9; UNWRAP_LIMITS.islands = 1e9;
    const o = { ...normUnwrap({}), texel: 6, max_size: 2048 };
    const topo = facetsOf(b.mesh, [16, 0, 16]);
    layoutOf(b.mesh, o, { anchor: [16, 0, 16], topo });
  }
  console.log('no error');
} catch (e) { console.log(e.message); console.log(e.stack.split('\n').slice(0, 6).join('\n')); }

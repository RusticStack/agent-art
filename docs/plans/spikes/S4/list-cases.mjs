// Lists every case with triangle count and size (sanity check of the mesh builders).
import { buildCase, CASES } from './lib/meshes.mjs';
for (const n of process.argv[2] ? [process.argv[2]] : Object.keys(CASES)) {
  try {
    const c = buildCase(n), b = c.mesh.bounds();
    console.log(n.padEnd(14), 'tris', c.triangles, 'size', b.max.map((v, i) => (v - b.min[i]).toFixed(0)).join('x'), 'ms', c.buildMs.toFixed(0));
  } catch (e) { console.log(n, 'ERR', e.message.slice(0, 300)); }
}

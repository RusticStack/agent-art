// Can one watlas Atlas hold both a normal mesh (xatlas makes its charts) and a UV mesh (charts supplied)?
// That would let hard-surface parts keep rigid in-house charts while curved parts get xatlas charts, all in one pack.
//   node probe-mixed-atlas.mjs
import * as watlas from 'watlas';
await watlas.Initialize();
const P = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1].map((v) => v * 10));
const I = new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5]);
const uvQuad = { vertexUvData: new Float32Array([0, 0, 10, 0, 10, 10, 0, 10]), vertexCount: 4, vertexStride: 8, indexData: new Uint32Array([0, 1, 2, 0, 2, 3]), indexCount: 6 };
const mesh = { vertexPositionData: P, vertexCount: 8, vertexPositionStride: 12, indexData: I, indexCount: I.length };
const attempt = (label, fn) => { const a = new watlas.Atlas(); try { fn(a); console.log(label, 'OK', a.width, 'x', a.height, 'meshes', a.meshCount, 'charts', a.chartCount); } catch (e) { console.log(label, 'FAILED:', String(e.message ?? e).slice(0, 200)); } finally { a.delete(); } };
attempt('addMesh then addUvMesh', (a) => { a.addMesh(mesh); a.addUvMesh(uvQuad); a.computeCharts({}); a.packCharts({ padding: 1, texelsPerUnit: 1 }); });
attempt('addUvMesh then addMesh', (a) => { a.addUvMesh(uvQuad); a.addMesh(mesh); a.computeCharts({}); a.packCharts({ padding: 1, texelsPerUnit: 1 }); });
attempt('two addUvMesh', (a) => { a.addUvMesh(uvQuad); a.addUvMesh(uvQuad); a.computeCharts({}); a.packCharts({ padding: 1, texelsPerUnit: 1 }); });
attempt('addMesh with maxChartSize 8', (a) => { a.addMesh(mesh); a.computeCharts({}); a.packCharts({ padding: 1, texelsPerUnit: 1, maxChartSize: 8 }); });
attempt('addMesh, pack twice (texel scale change)', (a) => { a.addMesh(mesh); a.computeCharts({}); a.packCharts({ padding: 1, texelsPerUnit: 1 }); const w1 = a.width; a.packCharts({ padding: 1, texelsPerUnit: 4 }); console.log('  repack: ', w1, '->', a.width); });

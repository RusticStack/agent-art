// Joint positions (metres, same frame as P0.9's extract) of the left hand, from the source skeleton:
// each joint is the mean of its vertex list on the female base with the same targets as the extract.
// Usage: node joints.mjs <data folder> <out json>
import fs from 'node:fs';
import path from 'node:path';
import * as L from '../P0.9/lib.mjs';

const [dataDir, out] = process.argv.slice(2);
const T = (p) => path.join(dataDir, 'targets', p);
const obj = L.readObj(path.join(dataDir, '3dobjs', 'base.obj'));
const list = [[T('macrodetails/universal-female-young-averagemuscle-averageweight.target'), 1],
  ...['african', 'asian', 'caucasian'].map((r) => [T(`macrodetails/${r}-female-young.target`), 1 / 3])];
const v = L.applyTargets(obj.v, list).map((p) => L.scl(p, 0.1));
const body = obj.faces.filter((f) => f.g === 'body');
const minY = Math.min(...body.flatMap((f) => f.v).map((i) => v[i][1]));
v.forEach((p) => (p[1] -= minY));
const skel = JSON.parse(fs.readFileSync(path.join(dataDir, 'rigs', 'default.mhskel'), 'utf8'));
const res = {};
for (const [name, ids] of Object.entries(skel.joints)) {
  if (!/\.L/.test(name) || !/finger|wrist|metacarpal/.test(name)) continue;
  res[name.replace('____', ' ')] = L.mean(ids.map((i) => v[i])).map((x) => +x.toFixed(5));
}
fs.writeFileSync(out, JSON.stringify(res, null, 1));
console.log(Object.keys(res).length, 'joints');

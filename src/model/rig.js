// Rigs: named parts become nodes (joint = pivot) with parent links (moved from model3d.js).
import { matMul, mRX, mRY, mRZ, applyP, vec3 } from './math.js';
import { rotPivot, partMatrix } from './placement.js';
import { isScene } from '../scene/expand.js';

// ---------- rigs: named parts = nodes (joint = pivot), parent links ----------
const NODE_RE = /^[A-Za-z0-9_.-]{1,64}$/;
/**
 * Node layout of a model: null unless a part has a name (or rig:{merge:false}). nodes = [{name,
 * i (part index), parent (node name | null = model root)}]; nodeOf[i] = node that part i's faces
 * go to (its own name, its named parent for unnamed parts, null = the model root mesh).
 */
export function rigLayout(def) {
  if (isScene(def)) return null; // scene placements are named for edits, not rig nodes (src/scene)
  const parts = def.parts || [];
  const merge = def.rig?.merge !== false;
  if (merge && !parts.some((p) => p && p.name !== undefined && p.name !== null)) return null;
  const nodes = [], byName = new Map();
  parts.forEach((p, i) => {
    if (!p) return;
    let n = p.name;
    if (n !== undefined && n !== null) {
      if (typeof n !== 'string' || !NODE_RE.test(n)) throw new Error(`part ${i}: name must be 1-64 chars of letters, digits, _ - . (got ${JSON.stringify(n)})`);
      if (byName.has(n)) throw new Error(`part ${i}: name "${n}" is used twice (part ${byName.get(n).i})`);
      if (n === def.name) throw new Error(`part ${i}: name "${n}" is the model's own name (the root node)`);
    } else if (!merge) {
      n = `${p.type || 'part'}_${i}`;
      while (byName.has(n)) n += '_';
    } else return;
    const node = { name: n, i, parent: p.parent ?? null };
    byName.set(n, node);
    nodes.push(node);
  });
  const known = () => [...byName.keys()].join(', ');
  for (const nd of nodes) {
    if (nd.parent === null) continue;
    if (!byName.has(nd.parent)) throw new Error(`part ${nd.i} (${nd.name}): parent "${nd.parent}" is not a named part (names: ${known()})`);
    for (let k = 0, q = nd; q.parent !== null; k++) {
      q = byName.get(q.parent);
      if (q === nd || k > nodes.length) throw new Error(`part ${nd.i} (${nd.name}): parent chain loops back to itself`);
    }
  }
  const own = new Map(nodes.map((nd) => [nd.i, nd.name]));
  const nodeOf = parts.map((p, i) => {
    if (!p) return null;
    if (own.has(i)) return own.get(i);
    if (p.parent === undefined || p.parent === null) return null;
    if (!byName.has(p.parent)) throw new Error(`part ${i} (${p.type}): parent "${p.parent}" is not a named part (names: ${known()})`);
    return p.parent;
  });
  return { nodes, byName, nodeOf, merge };
}

/** Rotation-only matrix of a part (rotate X, Y, Z then turn), no scale or translation. */
export function partRotation(p) {
  const t = p.transform || {};
  const rot = vec3(t.rotate ?? p.rotate), turn = Number(t.turn ?? p.turn ?? 0);
  let R = matMul(mRZ(rot[2]), matMul(mRY(rot[1]), mRX(rot[0])));
  if (turn) R = matMul(mRY(turn * 90), R);
  return R;
}
/**
 * Rest-pose joints of a rig (model px, origin shift applied): name -> {joint:[x,y,z] = the part's
 * pivot (local [0,0,0] without one) after placement, R: 3x4 rotation of the part}.
 */
export function rigJoints(def, layout, shift = [0, 0, 0]) {
  const grid = Number(def.grid ?? 32), out = new Map();
  for (const nd of layout.nodes) {
    const p = def.parts[nd.i];
    const pv = rotPivot(p) || [0, 0, 0];
    const J = applyP(partMatrix(p, grid), pv);
    out.set(nd.name, { joint: [J[0] + shift[0], J[1] + shift[1], J[2] + shift[2]], R: partRotation(p) });
  }
  return out;
}

// art_model figure (O1): build a character / creature from the turnaround sheet in its blueprint (blueprint.figure):
// one "figure" part per piece (masses, limbs, hands, feet, shells, worn plates), the skeleton from the joint markers
// (bones = joints, IK per limb chain) and the skin (heat weights on the body, rigid on worn / shell parts).
// Also: pose from a drawn key-pose sheet (joint markers solved to bone rotations, IK targets, hands gripping a bar)
// with a compare of the posed model against the drawing, and the joint / bone overlay of the turnaround sheet.
import { modelDefs } from './modelstore.js'; // not from modelops.js: that import made a cycle (X5)
import { normFigure, figureSkeleton, figureSummary, markerPos, FIGURE_K, lameFrame, wornLog, figureViewLoops } from './model/figure.js';
import { setFigureLoops } from './model/compare.js';
setFigureLoops(figureViewLoops);
import { resolveSkeleton, poseState, solvePoseState, qFromTo, qConj, qRot, eulerOfQuat } from './skeleton3d.js';
import { qMul, quatOfMat } from './modelrig.js';
import { trsMatrix } from './glb.js';
import { isSmooth, skeletonLengths } from './model/style.js';
import { projectMesh, compareView, row } from './model/compare.js';
import { encodePNG } from './png.js';
import { skinnedOf, skinCtx, skinPosed } from './skinops.js';
import { figureFp, viewFrame, handInFrame } from './figurefp.js';
import { shapeHand } from './figurehands.js';
import { faceShapes } from './figureface.js';

const K = FIGURE_K;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const nrm = (a) => { const l = len(a); return l > 1e-12 ? mul(a, 1 / l) : [0, 0, 0]; };
const qN = (q) => { const l = Math.hypot(...q) || 1; return q.map((v) => v / l); };
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const FIG = 'fig:';
const isFig = (p) => p && typeof p.id === 'string' && p.id.startsWith(FIG);
const RIGID_KINDS = new Set(['worn', 'shell', 'lame', 'attach']);

function storedFigure(engine, name) {
  const def = modelDefs(engine).get(name);
  if (!def) throw new Error(`no model "${name}": blueprint {name, blueprint:{units:"m", views:{..}, figure:{joints, limbs, masses}}} creates it`);
  if (!def.blueprint || !def.blueprint.figure) throw new Error(`model "${name}" has no blueprint.figure (the turnaround sheet: joints, limbs, masses, hands, feet; art_help {topic:"3d", section:"figures"})`);
  return def;
}

// ---------- quaternion helpers ----------
const qAxisAngle = (ax, rad) => { const a = nrm(ax), s = Math.sin(rad / 2); return [a[0] * s, a[1] * s, a[2] * s, Math.cos(rad / 2)]; };
/** Quaternion of the rotation taking the orthonormal frame (a0, a1, a2) onto (b0, b1, b2). */
function qFrames(A, B) {
  const M = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) { let s = 0; for (let k = 0; k < 3; k++) s += B[k][r] * A[k][c]; M[r * 4 + c] = s; }
  return quatOfMat(M);
}
/** Horn's best-fit rotation of direction pairs [[a, b, weight]]: largest eigenvector by power iteration. */
function hornFit(pairs) {
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const [a, b, w] of pairs) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) S[i][j] += w * a[i] * b[j];
  const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = S;
  const N = [[xx + yy + zz, yz - zy, zx - xz, xy - yx], [yz - zy, xx - yy - zz, xy + yx, zx + xz], [zx - xz, xy + yx, -xx + yy - zz, yz + zy], [xy - yx, zx + xz, yz + zy, -xx - yy + zz]];
  const c = N.flat().reduce((s, v) => s + Math.abs(v), 0) + 1e-9;
  let v = [1, 0.01, 0.02, 0.03];
  for (let it = 0; it < 200; it++) {
    const nv = N.map((rw, i) => rw.reduce((s, x, j) => s + x * v[j], 0) + c * v[i]);
    const l = Math.hypot(...nv) || 1;
    v = nv.map((x) => x / l);
  }
  return qN([v[1], v[2], v[3], v[0]]);
}

// ---------- world transforms of a local pose ----------
function worldOf(S, local) {
  const W = new Map();
  for (const b of S.bones) { const L = local.get(b.name), M = trsMatrix(L.t, L.q, L.s); W.set(b.name, b.parent ? mat(W.get(b.parent), M) : M); }
  return W;
}
const mat = (A, B) => { const o = new Array(12); for (let r = 0; r < 3; r++) { for (let c = 0; c < 4; c++) o[r * 4 + c] = A[r * 4] * B[c] + A[r * 4 + 1] * B[4 + c] + A[r * 4 + 2] * B[8 + c] + (c === 3 ? A[r * 4 + 3] : 0); } return o; };
const posOf = (M) => [M[3], M[7], M[11]];
const rotQ = (M) => { const sx = Math.hypot(M[0], M[4], M[8]) || 1, sy = Math.hypot(M[1], M[5], M[9]) || 1, sz = Math.hypot(M[2], M[6], M[10]) || 1; return quatOfMat([M[0] / sx, M[1] / sy, M[2] / sz, 0, M[4] / sx, M[5] / sy, M[6] / sz, 0, M[8] / sx, M[9] / sy, M[10] / sz, 0]); };
/** Set bone n's world rotation to wq (keeps its children attached). */
function setWorldQ(S, local, W, n, wq) {
  const b = S.byName.get(n), pq = b.parent ? rotQ(W.get(b.parent)) : [0, 0, 0, 1];
  local.set(n, { ...local.get(n), q: qN(qMul(qConj(pq), wq)) });
}

/**
 * Fit the bones to drawn joint positions (internal units), parents first: the root moves to its marker, each bone
 * turns so its drawn children (or the nearest drawn descendant of each child branch) line up (Horn fit for several).
 */
export function fitDrawn(S, local, T) {
  let W = worldOf(S, local);
  for (const b of S.bones) {
    if (!b.parent && T.has(b.name)) { local.set(b.name, { ...local.get(b.name), t: T.get(b.name).slice() }); W = worldOf(S, local); }
    const pairs = [];
    const H = posOf(W.get(b.name));
    // drawn children pull the bone round; undrawn children stay where they are (implicit targets), so a chest
    // with drawn elbows but undrawn shoulders keeps still and the shoulders turn instead
    let drawn = 0;
    for (const c of b.children) {
      const cur = sub(posOf(W.get(c)), H), want = T.has(c) ? sub(T.get(c), H) : cur;
      if (T.has(c)) drawn++;
      if (len(cur) < 1e-6 || len(want) < 1e-6) continue;
      pairs.push([nrm(cur), nrm(want), len(cur)]);
    }
    if (!drawn || !pairs.length) continue;
    const delta = pairs.length === 1 ? qFromTo(pairs[0][0], pairs[0][1]) : hornFit(pairs);
    setWorldQ(S, local, W, b.name, qN(qMul(delta, rotQ(W.get(b.name)))));
    W = worldOf(S, local);
  }
  return local;
}

/** Hand frame + finger chains of a figure hand in internal units (rest pose). */
function handOf(F, id, k) {
  const pc = F.pieces.get(id);
  if (!pc || pc.kind !== 'hand') throw new Error(`grip hand "${id}" is not a figure hand (hands: ${[...F.pieces.values()].filter((p) => p.kind === 'hand').map((p) => p.id).join(', ') || 'none'})`);
  return pc.spec;
}

/**
 * Close a hand around a bar: the arm's IK puts the palm on the bar (at, axis, radius r), the hand turns so the fingers
 * wrap around the axis with the thumb side along +axis, the finger joints curl to the bar's radius.
 */
function applyGrip(S, F, local, g, k, chainFor) {
  const where = `grip ${g.hand}`;
  const h = handInFrame(handOf(F, g.hand, k), F.frame);
  const at = markerPos(g.at, `${where}.at`).slice(0, 3).map((v) => v * k);
  if (!Array.isArray(g.axis) || g.axis.length !== 3) throw new Error(`${where}: axis:[x,y,z] = the bar's direction (the thumb side of the hand points along it)`);
  const ax = nrm(g.axis);
  const r = Number(g.r ?? 0.016) * k, curl = Number(g.curl ?? 1);
  if (!(r > 0)) throw new Error(`${where}: r (bar radius, metres) must be > 0`);
  const chain = g.chain ?? chainFor(h.joint);
  if (!chain || !S.ik[chain]) throw new Error(`${where}: no IK chain ends at ${h.joint} (chains: ${Object.keys(S.ik).join(', ') || 'none'}); give chain:"<ik chain>"`);
  let W = worldOf(S, local);
  const shoulder = posOf(W.get(S.ik[chain].bones[0]));
  let p2 = g.palm ? nrm(g.palm) : nrm(sub(at, shoulder));
  p2 = nrm(sub(p2, mul(ax, dot(p2, ax))));
  if (!len(p2)) p2 = nrm(cross(ax, [0, 1, 0]));
  const rd2 = ax;
  const sgn = Math.sign(dot(cross(h.p, h.rd), h.f)) || 1;
  const f2 = mul(nrm(cross(p2, rd2)), sgn);
  const b = S.byName.get(h.joint);
  const restQ = b.restQ || [0, 0, 0, 1];
  const qHand = qFrames([h.f, h.p, h.rd], [f2, p2, rd2]);
  const wrist = mul(h.wrist, k), palmC = add(add(wrist, mul(h.f, 0.26 * h.L * k)), mul(h.p, 0.5 * h.T * k));
  const off = qRot(qHand, sub(palmC, wrist));
  const target = sub(sub(at, mul(p2, r)), off);
  const state = { local, morphs: {}, ik: { [chain]: { p: target, weight: 1 } }, targets: {} };
  const solved = solvePoseState(S, state);
  for (const [n, L] of solved.local) local.set(n, L);
  W = worldOf(S, local);
  setWorldQ(S, local, W, h.joint, qN(qMul(qHand, restQ)));
  // finger curls about cross(f, p) in the hand's rest frame (flexion toward the palm)
  const flex = nrm(cross(h.f, h.p));
  const wrap = (fg, scale) => {
    const R = r + fg.rd * k;
    const pts = [...fg.joints.map((n) => S.byName.get(n).head), mul(fg.tip, k)];
    fg.joints.forEach((n, i) => {
      const l = len(sub(pts[i + 1], pts[i]));
      let th = 2 * Math.asin(Math.min(1, l / (2 * R)));
      if (i === 0) th = th / 2 + Math.asin(Math.min(1, (0.22 * h.L * k) / R)) * 0.6;
      th = Math.min(th, (110 * Math.PI) / 180) * curl * scale;
      const bb = S.byName.get(n);
      const axL = qRot(qConj(bb.restQ || [0, 0, 0, 1]), fg === h.thumb ? nrm(cross(nrm(sub(pts[1], pts[0])), h.p)) : flex);
      const L = local.get(n);
      local.set(n, { ...L, q: qN(qMul(bb.q, qAxisAngle(axL, th))) });
    });
  };
  for (const fg of h.fingers) wrap(fg, 1);
  wrap(h.thumb, 0.55);
  W = worldOf(S, local);
  return { hand: g.hand, chain, wrist_miss_m: r4(len(sub(posOf(W.get(h.joint)), target)) / k) };
}

/** Raster helpers for the pose overlay: filled triangles (grey), lines and dots. */
function overlayView(view, tris, sticks, dots, size = 360) {
  const pts = [...tris.flat(), ...sticks.flat(), ...dots.map((d) => d.p)];
  const u = pts.map((p) => p[0]), v = pts.map((p) => p[1]);
  const u0 = Math.min(...u), u1 = Math.max(...u), v0 = Math.min(...v), v1 = Math.max(...v);
  const pad = 0.06 * Math.max(u1 - u0, v1 - v0, 1e-3), s = Math.max(u1 - u0 + 2 * pad, v1 - v0 + 2 * pad) / size;
  const W = Math.max(16, Math.ceil((u1 - u0 + 2 * pad) / s)), H = Math.max(16, Math.ceil((v1 - v0 + 2 * pad) / s));
  const img = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  for (let i = 0; i < W * H; i++) img.data.set([24, 26, 31, 255], i * 4);
  const tx = ([a, b]) => [(a - u0 + pad) / s, H - (b - v0 + pad) / s];
  const put = (x, y, c) => { x |= 0; y |= 0; if (x >= 0 && y >= 0 && x < W && y < H) img.data.set([...c, 255], (y * W + x) * 4); };
  for (const t of tris) {
    const p = t.map(tx);
    const d = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
    if (Math.abs(d) < 1e-9) continue;
    const x0 = Math.max(0, Math.floor(Math.min(p[0][0], p[1][0], p[2][0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(p[0][0], p[1][0], p[2][0])));
    const y0 = Math.max(0, Math.floor(Math.min(p[0][1], p[1][1], p[2][1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(p[0][1], p[1][1], p[2][1])));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const w0 = ((p[1][0] - x - 0.5) * (p[2][1] - y - 0.5) - (p[2][0] - x - 0.5) * (p[1][1] - y - 0.5)) / d, w1 = ((p[2][0] - x - 0.5) * (p[0][1] - y - 0.5) - (p[0][0] - x - 0.5) * (p[2][1] - y - 0.5)) / d;
      if (w0 >= 0 && w1 >= 0 && 1 - w0 - w1 >= 0) put(x, y, [120, 126, 136]);
    }
  }
  const line = (a, b, c) => { const [x0, y0] = tx(a), [x1, y1] = tx(b), n = Math.ceil(Math.hypot(x1 - x0, y1 - y0)) + 1; for (let i = 0; i <= n; i++) { const t = i / n; for (const o of [[0, 0], [1, 0], [0, 1]]) put(x0 + (x1 - x0) * t + o[0], y0 + (y1 - y0) * t + o[1], c); } };
  for (const [a, b] of sticks) line(a, b, [70, 160, 240]);
  for (const d of dots) { const [x, y] = tx(d.p); for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (dx * dx + dy * dy <= 5) put(x + dx, y + dy, d.c); }
  return img;
}
const VIEW2 = { front: (p) => [p[0], p[1]], side: (p) => [p[2], p[1]], top: (p) => [p[2], p[0]], back: (p) => [-p[0], p[1]] }; // K3: back = seen from behind

/**
 * pose on a figure / skeleton model from a drawing: sheet:{joints:{<joint>:{front?, side?} | [x,y,z]}, outline?:{front?:
 * {paths}, side?:{paths}}}, ik?:{<chain>:[x,y,z] | {target, pole?}}, grip?:[{hand, at, axis, r?, palm?, chain?, curl?}],
 * base?. Stores bone rotations as a named pose; replies with the joint distances and an overlay image.
 */
export function figurePose(engine, ctx, def, a, source) {
  if (!/^[\w.-]{1,64}$/.test(a.pose || '')) throw new Error('pose needs a "pose" name (e.g. "crouch")');
  const smooth = isSmooth(def), k = smooth ? K : 1;
  const skeleton = { ...def.skeleton, poses: { ...(def.skeleton.poses || {}) } };
  const S = resolveSkeleton(smooth ? skeletonLengths(skeleton, K) : skeleton);
  const base = a.base !== undefined && a.base !== 'rest' ? a.base : undefined;
  if (base !== undefined && !S.poses[base]) throw new Error(`base: unknown pose "${base}" (poses: ${Object.keys(S.poses).join(', ') || 'none'})`);
  const st = poseState(S, { pose: base });
  const local = st.local;
  const F = def.blueprint?.figure ? normFigure(def.blueprint) : null;
  if (F) F.frame = viewFrame(def.blueprint); // O2: fp arms carry their figure in eye space
  const report = {};
  // 1. drawn joints
  const T = new Map();
  if (a.sheet !== undefined) {
    const J = a.sheet?.joints;
    if (!J || typeof J !== 'object' || Array.isArray(J)) throw new Error('sheet needs joints:{<joint>:{front:[x,y], side:[z,y]} | [x,y,z]} (metres; a joint drawn in one view keeps its rest depth unless you give x / z)');
    const W0 = worldOf(S, local);
    for (const [n, j] of Object.entries(J)) {
      if (!S.byName.has(n)) throw new Error(`sheet.joints: "${n}" is not a bone (bones: ${S.bones.map((b) => b.name).join(', ')})`);
      const p = markerPos(j, `sheet.joints.${n}`, posOf(W0.get(n)).map((v) => v / k));
      T.set(n, [p[0] * k, p[1] * k, p[2] * k]);
    }
    fitDrawn(S, local, T);
  }
  // 2. IK targets
  if (a.ik !== undefined) {
    if (!a.ik || typeof a.ik !== 'object') throw new Error('ik must be {<chain>: [x,y,z] | {target:[x,y,z], pole?}} (metres)');
    const goals = {};
    for (const [c, g] of Object.entries(a.ik)) {
      if (!S.ik[c]) throw new Error(`ik: "${c}" is not an IK chain (chains: ${Object.keys(S.ik).join(', ') || 'none'})`);
      const tg = Array.isArray(g) ? g : g?.target;
      if (!Array.isArray(tg) || tg.length !== 3) throw new Error(`ik.${c} needs a target [x,y,z] (metres)`);
      goals[c] = { p: tg.map((v) => Number(v) * k), weight: 1, ...(g.pole ? { pole: g.pole } : {}) };
    }
    const solved = solvePoseState(S, { local, morphs: {}, ik: goals, targets: {} });
    for (const [n, L] of solved.local) local.set(n, L);
    report.ik_miss_m = Object.fromEntries(Object.entries(solved.ik).map(([c, v]) => [c, r4(v / k)]));
  }
  // 3. grips
  if (a.grip !== undefined) {
    if (!F) throw new Error('grip needs a figure hand (blueprint.figure.hands); this model has no figure');
    const grips = Array.isArray(a.grip) ? a.grip : [a.grip];
    const chainFor = (joint) => Object.keys(S.ik).find((c) => S.ik[c].bones[S.ik[c].bones.length - 1] === joint) ?? null;
    report.grips = grips.map((g) => applyGrip(S, F, local, g, k, chainFor));
  }
  // 4. hand shapes (O2): hands:{<hand>: "fist"|"open"|"point"|"trigger"|"relaxed"|{grip:r}|{index, rest, thumb}}
  if (a.hands !== undefined) {
    if (!F) throw new Error('hands needs a figure (blueprint.figure.hands)');
    if (!a.hands || typeof a.hands !== 'object' || Array.isArray(a.hands)) throw new Error('hands must be {<hand id>: "fist" | "open" | "point" | "trigger" | "relaxed" | {grip:<bar radius m>}}');
    report.hands = Object.entries(a.hands).map(([h, shp]) => shapeHand(S, F, local, h, shp, k));
  }
  if (a.sheet === undefined && a.ik === undefined && a.grip === undefined && a.hands === undefined) throw new Error('pose from a drawing needs sheet, ik, grip or hands');
  // local -> stored offsets (rot deg in the bone's rest frame; at in the parent frame, model units)
  const bones = {};
  for (const b of S.bones) {
    const L = local.get(b.name);
    const rot = eulerOfQuat(qMul(qConj(b.q), L.q)).map((v) => +v.toFixed(3));
    const at = sub(L.t, b.t).map((v) => +(v / k).toFixed(5));
    const o = {};
    if (rot.some((v) => Math.abs(v) > 1e-3)) o.rot = rot;
    if (at.some((v) => Math.abs(v) > 1e-6)) o.at = at;
    if (Object.keys(o).length) bones[b.name] = o;
  }
  skeleton.poses[a.pose] = { bones };
  ctx.saveModel(engine, { ...def, skeleton }, source, `skeleton pose ${a.pose} (drawn)`);
  // compare: the stored pose solved again, joints against the drawing, silhouettes against outlines
  const S2 = resolveSkeleton(smooth ? skeletonLengths(skeleton, K) : skeleton);
  const solved = solvePoseState(S2, poseState(S2, { pose: a.pose }));
  const out = { model: def.name, pose: a.pose, bones_moved: Object.keys(bones).length, ...report };
  if (T.size) {
    const d = [...T].map(([n, p]) => [n, len(sub(posOf(solved.world.get(n)), p)) / k]);
    const worst = d.slice().sort((x, y) => y[1] - x[1]).slice(0, 5).filter((x) => x[1] > 0.005).map(([n, v]) => `${n} ${r4(v)} m`);
    out.joints = { drawn: T.size, mean_m: r4(d.reduce((s, x) => s + x[1], 0) / d.length), max_m: r4(Math.max(...d.map((x) => x[1]))), ...(worst.length ? { off: worst } : {}) };
    if (worst.length) out.joints.why = 'a drawn bone longer or shorter than the rig bone cannot match both ends: redraw that joint at the rig length, or change the rig';
  }
  let mesh = null;
  try {
    if (def.skin) { const next = { ...def, skeleton }, built = ctx.build(engine, next), { S: Sk, sk } = skinnedOf(skinCtx(ctx, engine, built), next, built); mesh = skinPosed(Sk, sk, poseState(Sk, { pose: a.pose })).mesh; }
  } catch (e) { out.preview_note = `no posed mesh for the overlay: ${e.message}`; }
  const views = (a.views ?? ['front', 'side']).filter((v) => VIEW2[v]);
  const imgs = [], ious = {};
  for (const v of views) {
    const tris = mesh ? projectMesh(mesh, v, k) : [];
    const sticks = [], dots = [];
    for (const b of S2.bones) if (b.parent && T.has(b.name) && T.has(b.parent)) sticks.push([VIEW2[v](T.get(b.parent).map((x) => x / k)), VIEW2[v](T.get(b.name).map((x) => x / k))]);
    for (const [n, p] of T) { dots.push({ p: VIEW2[v](p.map((x) => x / k)), c: [70, 160, 240] }); dots.push({ p: VIEW2[v](posOf(solved.world.get(n)).map((x) => x / k)), c: [232, 84, 60] }); }
    if (!tris.length && !sticks.length && !dots.length) continue;
    const outline = a.sheet?.outline?.[v];
    if (outline && mesh && v !== 'top') { const c = compareView(v, tris, { bp: { views: { [v]: outline } } }); if (c.iou !== undefined) ious[v] = c.iou; }
    imgs.push(overlayView(v, tris, sticks, dots, a.size ?? 320));
  }
  if (Object.keys(ious).length) out.silhouette_iou = ious;
  if (imgs.length) { const im = row(imgs); out.image = encodePNG(im.width, im.height, im.data); out.legend = `${views.join(' | ')}: grey = posed model, blue = drawn joints and bones, red = the model's joints`; }
  out.next = `art_model preview {name:"${def.name}", pose:"${a.pose}"}; animate {name, clip, keys:[{t:0, pose:"rest"}, {t:0.5, pose:"${a.pose}", ease:"smooth"}]}`;
  return out;
}

// ---------- the turnaround sheet overlay (blueprint action) ----------
/** Joint markers, bones and limb chains drawn over a view raster made by sheetImage (same mapping). */
export function drawFigureOverlay(img, bp, view) {
  let F;
  try { F = normFigure(bp); } catch { return img; }
  const to2 = VIEW2[view];
  if (!to2 || !img.scale_px_per_m) return img;
  const s = img.scale_px_per_m, [u0, v0] = img.origin, pad = 16;
  const tx = (p) => { const [u, v] = to2(p); return [pad + (u - u0) * s, img.height - pad - (v - v0) * s]; };
  const put = (x, y, c) => { x = Math.round(x); y = Math.round(y); if (x >= 0 && y >= 0 && x < img.width && y < img.height) img.data.set([...c, 255], (y * img.width + x) * 4); };
  const line = (a, b, c) => { const [x0, y0] = tx(a), [x1, y1] = tx(b), n = Math.ceil(Math.hypot(x1 - x0, y1 - y0)) + 1; for (let i = 0; i <= n; i++) { const t = i / n; put(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, c); put(x0 + (x1 - x0) * t + 1, y0 + (y1 - y0) * t, c); } };
  for (const j of F.joints.values()) if (j.parent) line(F.joints.get(j.parent).pos, j.pos, j.from === 'drawn' ? [255, 214, 90] : [180, 150, 70]);
  for (const j of F.joints.values()) { const [x, y] = tx(j.pos), r = j.from === 'drawn' ? 3 : 1.5; for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) if (dx * dx + dy * dy <= r * r) put(x + dx, y + dy, j.from === 'drawn' ? [255, 90, 60] : [255, 160, 120]); }
  return img;
}
/** Points the overlay needs inside the raster (joint markers) for a view, metres. */
export function figureViewPoints(bp, view) {
  try { const F = normFigure(bp); return [...F.joints.values()].map((j) => VIEW2[view](j.pos)); } catch { return []; }
}

/**
 * O2: pose-driven volume keeping. A limb with keep_volume:true|amount (0.25) gets, per inner joint, a skin shape that
 * swells the joint (a soft sphere of 2.4 radii, inflated by amount x radius) driven by that joint's bend
 * (0 deg = none, 100 deg = full), so elbows and knees do not pinch flat when they bend.
 */
function keepVolume(engine, def, F) {
  const out = {};
  const sk = modelDefs(engine).get(def.name).skeleton;
  if (!sk) return out;
  const S = resolveSkeleton(skeletonLengths(sk, K));
  for (const l of F.limbs) {
    if (!l.keep_volume) continue;
    const amt = l.keep_volume === true ? 0.25 : Number(l.keep_volume);
    if (!(amt > 0 && amt <= 1)) throw new Error(`limb ${l.id}: keep_volume must be true or 0..1 (how much the joint swells when bent, x its radius)`);
    for (let i = 1; i + 1 < l.chain.length; i++) {
      const j = l.chain[i], fr = lameFrame(def.blueprint, F, { id: l.id, joint: j });
      const axW = nrm(cross(fr.b, mul(fr.face, -1)));
      const b = S.byName.get(j);
      if (!b || !len(axW)) continue;
      const axL = qRot(qConj(b.restQ || [0, 0, 0, 1]), axW);
      const c = [0, 1, 2].reduce((m, q) => (Math.abs(axL[q]) > Math.abs(axL[m]) ? q : m), 0);
      out[`${l.id}_${j}_volume`] = { sculpt: [{ sphere: [...fr.J.map(r4), r4(fr.r * 2.4)], inflate: r4(fr.r * amt) }], driver: { bone: j, axis: 'xyz'[c], from: 0, to: Math.sign(axL[c]) * 100 } };
    }
  }
  return out;
}
/** {bone, weight, region:{near:"<bone>", falloff:0.08}} -> soft spheres along that bone (head to tail), metres. */
function nearRegion(p, F) {
  const near = p?.region?.near;
  if (near === undefined) return [p];
  const j = F.joints.get(near);
  if (!j) throw new Error(`skin paint region near: "${near}" is not a joint / bone`);
  const fo = Number(p.region.falloff ?? 0.08);
  if (!(fo > 0)) throw new Error('skin paint region falloff must be > 0 (metres from the bone)');
  const kid = [...F.joints.values()].find((c) => c.parent === near);
  const tail = j.tail ?? kid?.pos ?? j.pos;
  const L = len(sub(tail, j.pos)), n = Math.max(1, Math.ceil(L / fo));
  return Array.from({ length: n + 1 }, (_, q) => { const t = q / n, c = add(j.pos, mul(sub(tail, j.pos), t)); return { ...p, region: { sphere: [...c.map(r4), r4(fo)] } }; });
}

export const FIGURE_OPS = {
  /**
   * figure {name, pieces?:[ids], skeleton?:false, skin?:false|{..overrides}}: the model's blueprint.figure -> one
   * "figure" part per piece (earlier figure parts replaced, others kept), skeleton from the joints, heat skin.
   */
  model_figure(a) {
    if (!a.name) throw new Error('figure needs name (a model whose blueprint has a figure: blueprint {name, blueprint:{units:"m", views, figure}} first)');
    if (a.fp !== undefined && a.fp !== false) return figureFp(this, a); // O2: first-person arms from the same rig
    const def = storedFigure(this, a.name);
    if (def.style !== 'smooth') throw new Error(`model "${a.name}" is in the pixel style; a figure is built in metres: blueprint {name:"<new>", ..} makes a smooth model`);
    const F = normFigure(def.blueprint);
    const only = a.pieces === undefined ? null : new Set([].concat(a.pieces));
    if (only) for (const id of only) if (!F.pieces.has(id)) throw new Error(`pieces: "${id}" is not a figure piece (pieces: ${[...F.pieces.keys()].join(', ')})`);
    const list = [...F.pieces.values()].filter((p) => !only || only.has(p.id));
    const made = list.map((p) => ({ type: 'figure_piece', piece: p.id, id: `${FIG}${p.id}`, ...(RIGID_KINDS.has(p.kind) || p.spec.rigid ? { bone: p.bone } : {}), ...(p.spec.glassOf ? { glass: true, opacity: 0.45 } : {}) }));
    if (def.skin) this.run('model_skin', { name: a.name, skin: null });
    const parts = [...def.parts.filter((p) => !isFig(p) && !(p && p.id === 'bp:placeholder')), ...made];
    wornLog.clear();
    const up = this.run('model_update', { name: a.name, parts, ...(def.class === 'fp_weapon' && a.class === undefined ? { class: 'character' } : a.class !== undefined ? { class: a.class } : {}) });
    const out = { model: a.name, ...figureSummary(F), parts: made.length, triangles: up.triangles, ...(F.problems.length ? { problems: F.problems.slice(0, 10) } : {}) };
    // Z2 (C10): plates that left the body say so here (built standing off, or left out), not only in the mesh notes
    if (wornLog.size) { const all = [...wornLog.values()].flat(), off = all.filter((n) => /standing off/.test(n)); out.plates = a.reply === 'full' ? all : [...(off.length ? [`${off.length} plate(s) stand off the body where their outline leaves it (${off.slice(0, 6).map((n) => n.split(':')[0]).join(', ')}); reply:"full" lists them`] : []), ...all.filter((n) => !/standing off/.test(n)).slice(0, 4)]; }
    if (a.skeleton !== false) {
      const sk = figureSkeleton(F);
      const r = this.run('model_skeleton', { name: a.name, skeleton: { ...sk, ...(sk.sockets || def.skeleton?.sockets ? { sockets: { ...(sk.sockets || {}), ...(def.skeleton?.sockets || {}) } } : {}) } });
      out.skeleton = { bones: r.skeleton.bones, ik: r.skeleton.ik };
      if (a.skin !== false) {
        const deform = made.filter((p) => p.bone === undefined).map((p) => p.id);
        const spec = { method: 'heat', smooth: 2, parts: deform, ...(a.skin && typeof a.skin === 'object' ? a.skin : {}) };
        const kv = keepVolume(this, def, F);
        const fx = faceShapes(def.blueprint, F); // K3 (C8): facial expressions as skin shapes
        if (Object.keys(kv).length || fx.names.length) spec.shapes = { ...kv, ...fx.shapes, ...(spec.shapes || {}) };
        if (fx.names.length) out.expressions = fx.names;
        if (fx.notes.length) out.expression_notes = fx.notes;
        // O2: paint regions "near a bone with a falloff" ({near:"<bone>", falloff:m}) -> spheres along the bone
        if (Array.isArray(spec.paint)) spec.paint = spec.paint.flatMap((p) => nearRegion(p, F));
        const s = this.run('model_skin', { name: a.name, skin: spec });
        out.skin = { method: spec.method, rigid_parts: made.length - deform.length, unweighted: s.weights.unweighted, max_influences: s.weights.max_influences, ms: s.ms };
      }
    }
    out.next = `preview {name:"${a.name}", views:["front","side"]}; pose {name, pose:"<name>", sheet:{joints:{..}}} | grip:[..]; weights {name, bone}; export {name}`;
    return out;
  },
};

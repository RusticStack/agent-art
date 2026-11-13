// Figures (O1): characters and creatures from a turnaround sheet. blueprint.figure holds JOINT MARKERS drawn in the
// front (x, y) and side (z, y) views, limbs as joint chains, body masses drawn as paths in the views, hands, feet and
// worn shells; worn plates are ordinary view paths with on:"<piece>". Everything is metres (the blueprint's units).
// This module normalises the figure (3D joints, left/right mirroring, generated finger and toe joints), builds each
// piece's mesh (internal units) for the "figure" part type, and makes the skeleton (bones = joints) and skin spec.
//
// Axes as every blueprint: forward +Z (the figure faces +Z), up +Y, its left = +X. front view = (x right, y up),
// side view = (z right, y up), top view = (z right, x up). Mirroring: a name ending _l (on +x) gets a twin _r on -x.
import { Mesh } from './mesh.js';
import { uvFace } from './faces.js';
import { triangulate } from '../poly2d.js';
import { loadBlueprint, loopPoints, VIEW_AXES } from './bpread.js';
import { projectLayers } from './hulllayers.js';
import { UNITS_PER_METRE } from './style.js';
import { MATERIALS as BP_MATERIALS } from './blueprint.js';
import { wornPlate, isBevelPlate, lameMeshes } from './armor.js';
import { applySkinDetail } from './skindetail.js';
import { pathDepth } from './bpread.js';
import { foldBack, backMarker } from './backview.js';
import { clipKeep, outlinePieces, splitByOutline, fan, weld } from './shellclip.js';
import { blockHand } from './handform.js';

const K = UNITS_PER_METRE;
const NAME_RE = /^[a-z][a-z0-9_]*$/;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const nrm = (a) => { const l = len(a); return l > 1e-12 ? mul(a, 1 / l) : [0, 0, 0]; };
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const r4 = (v) => Math.round(v * 1e4) / 1e4;
export const twinName = (n) => (n.endsWith('_l') ? `${n.slice(0, -2)}_r` : n.endsWith('_r') ? `${n.slice(0, -2)}_l` : null);
const mirX = (p) => [-p[0], p[1], p[2]];

/** Default colours of the figure material roles (blueprint.materials and the blueprint roles override / extend them). */
export const FIGURE_MATERIALS = { suit: '#4b525c', skin: '#c89f84', armor: '#d6d8d4', glove: '#2a2e35', strap: '#1c1f24', boot: '#24282e', visor: '#20262c', eye: '#dcdcd4', cavity: '#3a2e2a' };
export const HAND_STYLES = ['mitten', 'three', 'five'];
const SHADES = ['flat', 'smooth'];
const CAPS = ['round', 'flat', 'none'];

const vec2 = (v, where) => {
  if (!Array.isArray(v) || v.length !== 2 || !fin(v[0]) || !fin(v[1])) throw new Error(`${where} must be [u, v] in metres (front [x, y], side [z, y], top [z, x])`);
  return v;
};
const vec3 = (v, where) => {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(fin)) throw new Error(`${where} must be [x, y, z] (metres or a direction)`);
  return v;
};
/** 3D position of a joint marker: x from front (or top), y from front (or side), z from side (or top). */
export function markerPos(j, where, fallback = null) {
  if (Array.isArray(j)) return vec3(j, where);
  j = backMarker(j); // K3 (C8): back:[u, y] seen from behind
  if (!j || typeof j !== 'object') throw new Error(`${where} must be {front?:[x,y], side?:[z,y], top?:[z,x]} or [x,y,z]`);
  const f = j.front !== undefined ? vec2(j.front, `${where}.front`) : null, s = j.side !== undefined ? vec2(j.side, `${where}.side`) : null, t = j.top !== undefined ? vec2(j.top, `${where}.top`) : null;
  if (!f && !s && !t && !fallback) throw new Error(`${where} needs front:[x,y] and/or side:[z,y] (top:[z,x]): where the joint is drawn`);
  const fb = fallback || [0, 0, 0];
  const x = f ? f[0] : t ? t[1] : fin(j.x) ? j.x : fb[0];
  const y = f ? f[1] : s ? s[1] : fin(j.y) ? j.y : fb[1];
  const z = s ? s[0] : t ? t[0] : fin(j.z) ? j.z : fb[2];
  const mismatch = f && s ? Math.abs(f[1] - s[1]) : 0;
  return Object.assign([x, y, z], { mismatch });
}

/**
 * Normalise blueprint.figure (metres) -> {joints: Map name -> {name, parent, pos, tail?, from}, limbs, masses, hands,
 * feet, shells, pieces: Map id -> {kind, spec, bone, mirrorOf?}, problems, ground}. Throws on a broken structure
 * (with the fix); soft issues go to problems.
 */
export function normFigure(bp) {
  bp = foldBack(bp).bp; // K3 (C8): worn / carved paths drawn in views.back land on the back of the piece
  const F = bp && bp.figure;
  if (!F || typeof F !== 'object') throw new Error('blueprint has no figure: add figure:{joints:{<name>:{parent?, front:[x,y], side:[z,y]}}, limbs:[{id, chain:[joints]}], masses:[{id, bone}], hands?, feet?} (art_help {topic:"3d", section:"figures"})');
  const mirror = F.mirror !== false, problems = [];
  const raw = F.joints;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Object.keys(raw).length) throw new Error('figure.joints must be {<name>:{parent?, front:[x,y], side:[z,y]}} (one marker per joint, metres)');
  const joints = new Map();
  for (const [n, j] of Object.entries(raw)) {
    if (!NAME_RE.test(n)) throw new Error(`figure.joints: name "${n}" must be snake_case (a-z, 0-9, _; starts with a letter)`);
    const pos = markerPos(j, `figure.joints.${n}`);
    if (pos.mismatch > 0.01) problems.push(`joint ${n}: y is ${r4(j.front[1])} in the front view but ${r4(j.side[1])} in the side view (${r4(pos.mismatch)} m apart); draw it at the same height in both`);
    const parent = j.parent ?? null;
    if (parent !== null && typeof parent !== 'string') throw new Error(`figure.joints.${n}.parent must be a joint name`);
    joints.set(n, { name: n, parent, pos: [pos[0], pos[1], pos[2]], from: 'drawn', ...(j.limits ? { limits: j.limits } : {}), ...(j.tail ? { tail: markerPos(j.tail, `figure.joints.${n}.tail`).slice(0, 3) } : {}), ...(j.pole ? { pole: vec3(j.pole, `figure.joints.${n}.pole`) } : {}) });
  }
  if (mirror) for (const [n, j] of [...joints]) {
    const t = twinName(n);
    if (!t || joints.has(t)) continue;
    if (Math.abs(j.pos[0]) < 1e-6) problems.push(`joint ${n} is on the centre line (x = 0): its mirrored twin ${t} lands on the same point; draw it at its x (left side = +x)`);
    const p = j.parent && twinName(j.parent) && joints.has(j.parent) ? twinName(j.parent) : j.parent;
    joints.set(t, { ...j, name: t, parent: p, pos: mirX(j.pos), ...(j.tail ? { tail: mirX(j.tail) } : {}), ...(j.pole ? { pole: mirX(j.pole) } : {}), from: `mirror of ${n}` });
  }
  const known = () => [...joints.keys()].join(', ');
  for (const j of joints.values()) if (j.parent !== null && !joints.has(j.parent)) throw new Error(`figure.joints.${j.name}: parent "${j.parent}" is not a joint (joints: ${known()})`);
  for (const j of joints.values()) for (let q = j, g = 0; q.parent !== null; g++) { q = joints.get(q.parent); if (q === j || g > joints.size) throw new Error(`figure.joints.${j.name}: the parent chain loops back to itself`); }
  const roots = [...joints.values()].filter((j) => j.parent === null);
  if (roots.length > 1) problems.push(`${roots.length} root joints (${roots.map((j) => j.name).join(', ')}): give all but one a parent so the skeleton is one tree`);
  const ground = fin(F.ground) ? F.ground : Math.min(...[...joints.values()].map((j) => j.pos[1]), 0);
  const pieces = new Map();
  const addPiece = (id, kind, spec, bone, mirrorOf = null) => {
    if (!NAME_RE.test(id)) throw new Error(`figure ${kind} id "${id}" must be snake_case`);
    if (pieces.has(id)) throw new Error(`figure: piece id "${id}" is used twice (masses, limbs, hands, feet and shells share one id space)`);
    pieces.set(id, { id, kind, spec, bone, ...(mirrorOf ? { mirrorOf } : {}) });
  };
  const needJoint = (n, where) => { if (!joints.has(n)) throw new Error(`${where}: "${n}" is not a joint (joints: ${known()})`); return n; };
  const list = (v, what) => { if (v === undefined) return []; if (!Array.isArray(v)) throw new Error(`figure.${what} must be a list`); return v; };
  const common = (s, where) => {
    if (s.shade !== undefined && !SHADES.includes(s.shade)) throw new Error(`${where}: shade must be "flat" (faceted, the default) or "smooth"`);
    if (s.sides !== undefined && !(Number.isInteger(s.sides) && s.sides >= 3 && s.sides <= 64)) throw new Error(`${where}: sides must be a whole number 3..64`);
    if (s.exp !== undefined && !(fin(s.exp) && s.exp >= 1 && s.exp <= 12)) throw new Error(`${where}: exp must be 1..12 (2 = ellipse, 4 = rounded box, 1 = diamond)`);
  };
  // limbs
  const limbs = [];
  for (const [i, l0] of list(F.limbs, 'limbs').entries()) {
    const where = `figure.limbs[${i}]`;
    if (!l0 || typeof l0.id !== 'string' || !Array.isArray(l0.chain) || l0.chain.length < 2) throw new Error(`${where} must be {id, chain:[joint, joint, ..] (2 or more, root first), r?|w?+d?, sides?, shade?}`);
    l0.chain.forEach((n) => needJoint(n, `${where}.chain`));
    for (let k = 1; k < l0.chain.length; k++) if (joints.get(l0.chain[k]).parent !== l0.chain[k - 1]) problems.push(`${l0.id}: joint ${l0.chain[k]} is not a child of ${l0.chain[k - 1]} (a limb runs down one parent chain)`);
    if (l0.cap !== undefined && !CAPS.includes(l0.cap)) throw new Error(`${where}.cap must be ${CAPS.join(' | ')}`);
    common(l0, where);
    for (const f of ['r', 'w', 'd']) if (l0[f] !== undefined && !(fin(l0[f]) || (Array.isArray(l0[f]) && l0[f].length === l0.chain.length && l0[f].every(fin)))) throw new Error(`${where}.${f} must be one number (metres) or one per chain joint (${l0.chain.length})`);
    const l = { ...l0 };
    limbs.push(l); addPiece(l.id, 'limb', l, l.chain[0]);
    const t = twinName(l.id);
    if (mirror && t && !list(F.limbs, 'limbs').some((x) => x && x.id === t)) {
      const chain = l.chain.map((n) => (twinName(n) && joints.has(twinName(n)) ? twinName(n) : n));
      const m = { ...l, id: t, chain, mirrored: l.id };
      limbs.push(m); addPiece(t, 'limb', m, chain[0], l.id);
    }
  }
  // masses (paths with this id in the views)
  const masses = [];
  for (const [i, s] of list(F.masses, 'masses').entries()) {
    const where = `figure.masses[${i}]`;
    if (!s || typeof s.id !== 'string') throw new Error(`${where} must be {id (drawn with this id in the front + side views), bone?, axis?:"y"|"z", sides?, exp?, shade?}`);
    if (s.axis !== undefined && !['y', 'z'].includes(s.axis)) throw new Error(`${where}.axis must be "y" (an upright mass: front + side views) or "z" (a horizontal body: top + side views)`);
    common(s, where);
    const views = (s.axis ?? 'y') === 'y' ? ['front', 'side'] : ['top', 'side'];
    for (const v of views) if (!(bp.views?.[v]?.paths || []).some((p) => p && p.id === s.id)) problems.push(`mass ${s.id}: no path with this id in the ${v} view (draw its outline there)`);
    const bone = s.bone !== undefined ? needJoint(s.bone, `${where}.bone`) : null;
    masses.push(s); addPiece(s.id, 'mass', s, bone);
    const t = twinName(s.id);
    if (mirror && t && !list(F.masses, 'masses').some((x) => x && x.id === t)) addPiece(t, 'mass', { ...s, id: t }, bone && twinName(bone) && joints.has(twinName(bone)) ? twinName(bone) : bone, s.id);
  }
  // hands: palm + generated finger joints
  const hands = [];
  for (const [i, h0] of list(F.hands, 'hands').entries()) {
    const where = `figure.hands[${i}]`;
    if (!h0 || typeof h0.id !== 'string' || typeof h0.joint !== 'string') throw new Error(`${where} must be {id, joint:"<wrist joint>", style?:"mitten"|"three"|"five", length?, width?, thick?, dir?, palm?}`);
    if (h0.style !== undefined && !HAND_STYLES.includes(h0.style)) throw new Error(`${where}.style must be ${HAND_STYLES.join(' | ')}`);
    needJoint(h0.joint, `${where}.joint`);
    const make = (h, mirrorOf = null) => { const H = handJoints(h, joints); hands.push(H); addPiece(h.id, 'hand', H, h.joint, mirrorOf); };
    make(h0);
    const t = twinName(h0.id);
    if (mirror && t && twinName(h0.joint) && joints.has(twinName(h0.joint)) && !list(F.hands, 'hands').some((x) => x && x.id === t)) make({ ...h0, id: t, joint: twinName(h0.joint), ...(h0.dir ? { dir: mirX(h0.dir) } : {}), ...(h0.palm ? { palm: mirX(h0.palm) } : {}), ...(h0.thumb ? { thumb: mirX(h0.thumb) } : {}) }, h0.id);
  }
  // feet
  const feet = [];
  for (const [i, f0] of list(F.feet, 'feet').entries()) {
    const where = `figure.feet[${i}]`;
    if (!f0 || typeof f0.id !== 'string' || typeof f0.joint !== 'string') throw new Error(`${where} must be {id, joint:"<ankle joint>", length?, width?, toe?:true, dir?}`);
    needJoint(f0.joint, `${where}.joint`);
    const make = (f, mirrorOf = null) => { const Ft = footJoints(f, joints, ground); feet.push(Ft); addPiece(f.id, 'foot', Ft, f.joint, mirrorOf); };
    make(f0);
    const t = twinName(f0.id);
    if (mirror && t && twinName(f0.joint) && joints.has(twinName(f0.joint)) && !list(F.feet, 'feet').some((x) => x && x.id === t)) make({ ...f0, id: t, joint: twinName(f0.joint), ...(f0.dir ? { dir: mirX(f0.dir) } : {}) }, f0.id);
  }
  // shells (clothing / helmet / armour shells offset from body pieces)
  const shells = [];
  for (const [i, s] of list(F.shells, 'shells').entries()) {
    const where = `figure.shells[${i}]`;
    if (!s || typeof s.id !== 'string' || !(typeof s.on === 'string' || Array.isArray(s.on))) throw new Error(`${where} must be {id, on:"<piece>"|[pieces], gap?:0.006, t?:0.01, keep?:{above?, below?, box?:[[x0,y0,z0],[x1,y1,z1]]}, bone?, shade?, material?}`);
    common(s, where);
    if (s.form !== undefined) {
      if (typeof s.form !== 'string') throw new Error(`${where}.form must be a path id: the shell's own form, drawn with that id in the front and side views (and the top view for an angular section)`);
      for (const v of ['front', 'side']) if (!(bp.views?.[v]?.paths || []).some((p) => p && p.id === s.form)) problems.push(`shell ${s.id}: form "${s.form}" has no path with this id in the ${v} view (draw the shell's own outline there)`);
    }
    shells.push(s);
  }
  // O2: segmented joint armour (lames) and straps round a joint; hard attachments on bones (pouches, boxes, models)
  const lames = [];
  for (const [i, L0] of list(F.lames, 'lames').entries()) {
    const where = `figure.lames[${i}]`;
    if (!L0 || typeof L0.id !== 'string' || typeof L0.joint !== 'string') throw new Error(`${where} must be {id, joint:"<elbow|knee|shoulder..>", n?:3, len?:0.05, overlap?:0.3, t?:0.006, arc?:220, gap?:0.004, offset?, face?:[x,y,z], r?, material?}`);
    const make = (L, mirrorOf = null) => {
      const G = lameFrame(bp, { joints, limbs }, L);
      lames.push(G);
      const n = Math.max(1, Math.round(Number(L.n ?? 3)));
      for (let q = 0; q < n; q++) addPiece(n === 1 ? L.id : `${L.id}_${q}`, 'lame', { ...L, G, q, rigid: true }, null, mirrorOf);
    };
    needJoint(L0.joint, `${where}.joint`);
    make(L0);
    const t = twinName(L0.id);
    if (mirror && t && twinName(L0.joint) && joints.has(twinName(L0.joint)) && !list(F.lames, 'lames').some((x) => x && x.id === t)) make({ ...L0, id: t, joint: twinName(L0.joint), ...(L0.face ? { face: mirX(L0.face) } : {}) }, L0.id);
  }
  for (const pc of pieces.values()) if (pc.kind === 'lame') { const n = Math.max(1, Math.round(Number(pc.spec.n ?? 3))), mid = (n - 1) / 2, s = (pc.spec.q - mid) * Number(pc.spec.len ?? 0.05) * (1 - Math.max(0, Math.min(0.9, Number(pc.spec.overlap ?? 0.3)))) + Number(pc.spec.offset ?? 0); pc.bone = s < 0 ? pc.spec.G.parentBone : pc.spec.G.childBone; }
  for (const [i, A0] of list(F.attach, 'attach').entries()) {
    const where = `figure.attach[${i}]`;
    if (!A0 || typeof A0.id !== 'string' || typeof A0.bone !== 'string' || A0.at === undefined) throw new Error(`${where} must be {id, bone:"<joint>", at:[x,y,z] | {front, side} (metres), size?:[w,h,d], bevel?, rot?:[x,y,z] deg, model?:"<model>", material?}`);
    needJoint(A0.bone, `${where}.bone`);
    const at = markerPos(A0.at, `${where}.at`).slice(0, 3);
    if (A0.size !== undefined && !(Array.isArray(A0.size) && A0.size.length === 3 && A0.size.every((v) => fin(v) && v > 0))) throw new Error(`${where}.size must be [w, h, d] metres (> 0)`);
    addPiece(A0.id, 'attach', { ...A0, at, rigid: true }, A0.bone);
    const t = twinName(A0.id);
    if (mirror && t && !list(F.attach, 'attach').some((x) => x && x.id === t)) addPiece(t, 'attach', { ...A0, id: t, at: mirX(at), bone: twinName(A0.bone) && joints.has(twinName(A0.bone)) ? twinName(A0.bone) : A0.bone, ...(A0.rot ? { rot: [A0.rot[0], -A0.rot[1], -A0.rot[2]] } : {}), rigid: true }, twinName(A0.bone) && joints.has(twinName(A0.bone)) ? twinName(A0.bone) : A0.bone, A0.id);
  }
  // worn plates: view paths with on:"<piece>"
  const worn = new Map();
  const carves = new Map(); // O2: carve:true paths cut / groove / raise the piece itself (eye sockets, mouth line, brow)
  for (const v of ['front', 'side', 'top']) for (const p of bp.views?.[v]?.paths || []) if (p && typeof p.on === 'string' && p.carve === true) { const c = carves.get(p.on) || []; c.push({ view: v, path: p }); carves.set(p.on, c); }
  for (const v of ['front', 'side', 'top']) for (const p of bp.views?.[v]?.paths || []) if (p && typeof p.on === 'string' && p.carve !== true) {
    const w = worn.get(p.id) || { id: p.id, paths: [], on: p.on, bone: p.bone ?? null };
    w.paths.push({ view: v, path: p }); worn.set(p.id, w);
  }
  // pieces that are only now known (shells / worn refer to them)
  for (const s of shells) {
    for (const o of [].concat(s.on)) if (!pieces.has(o)) throw new Error(`shell ${s.id}: on "${o}" is not a piece (pieces: ${[...pieces.keys()].join(', ')})`);
    addPiece(s.id, 'shell', s, s.bone ? needJoint(s.bone, `shell ${s.id}.bone`) : pieces.get([].concat(s.on)[0]).bone);
    if (s.visor && s.visor.glass !== false) { if (!Array.isArray(s.visor.pts)) throw new Error(`shell ${s.id}: visor must be {pts:[[x,y],..] (front view outline of the opening), glass?:true, t?:0.003}`); addPiece(`${s.id}_glass`, 'shell', { ...s, id: `${s.id}_glass`, glassOf: s.id, rigid: true }, pieces.get(s.id).bone); }
    const t = twinName(s.id);
    if (mirror && t && !shells.some((x) => x.id === t) && [].concat(s.on).every((o) => pieces.has(twinName(o) ?? o))) {
      const on = [].concat(s.on).map((o) => twinName(o) ?? o);
      addPiece(t, 'shell', { ...s, id: t, on, mirrored: s.id }, s.bone && twinName(s.bone) && joints.has(twinName(s.bone)) ? twinName(s.bone) : pieces.get(on[0]).bone, s.id);
    }
  }
  // K3: a worn path whose id ends _l gets its _r twin on the mirrored piece (x mirrored), like the other figure items
  if (mirror) for (const w of [...worn.values()]) {
    const t = twinName(w.id);
    if (!t || worn.has(t) || !twinName(w.on)) continue;
    const flip = (view, L) => (view === 'side' ? L : L.map((q) => (Array.isArray(q) ? (view === 'front' ? [-q[0], q[1]] : [q[0], -q[1]]) : q)).reverse());
    worn.set(t, { ...w, id: t, on: twinName(w.on), bone: w.bone && twinName(w.bone) ? twinName(w.bone) : w.bone, mirrorOf: w.id, paths: w.paths.map(({ view, path }) => ({ view, path: { ...path, id: t, on: twinName(w.on), pts: flip(view, path.pts), ...(view === 'side' && Array.isArray(path.depth) ? { depth: [-Number(path.depth[1]), -Number(path.depth[0])] } : {}), ...(Array.isArray(path.holes) ? { holes: path.holes.map((h) => flip(view, h)) } : {}) } })) });
  }
  for (const w of worn.values()) {
    if (!pieces.has(w.on)) { problems.push(`path ${w.id}: on "${w.on}" is not a figure piece (pieces: ${[...pieces.keys()].join(', ')})`); continue; }
    if (pieces.has(w.id)) throw new Error(`path ${w.id}: its id is also a figure piece; give the worn path its own id`);
    addPiece(w.id, 'worn', w, w.bone ? needJoint(w.bone, `path ${w.id}.bone`) : pieces.get(w.on).bone);
  }
  // masses without a bone: the joint nearest to their drawn centre
  for (const pc of pieces.values()) if (pc.kind === 'mass' && !pc.bone) pc.bone = nearestJoint(joints, massCentre(bp, pc.mirrorOf ? pieces.get(pc.mirrorOf).spec : pc.spec, !!pc.mirrorOf));
  for (const [on, list] of carves) if (!pieces.has(on)) problems.push(`carve ${list[0].path.id}: on "${on}" is not a figure piece`);
  // O2: eyes (separate faceted parts on a bone)
  for (const [i, E0] of list(F.eyes, 'eyes').entries()) {
    const where = `figure.eyes[${i}]`;
    if (!E0 || typeof E0.id !== 'string' || typeof E0.bone !== 'string' || E0.at === undefined) throw new Error(`${where} must be {id, bone:"<head joint>", at:[x,y,z] | {front, side}, r?:0.012, sides?:8, material?}`);
    needJoint(E0.bone, `${where}.bone`);
    const at = markerPos(E0.at, `${where}.at`).slice(0, 3);
    addPiece(E0.id, 'eye', { ...E0, at, rigid: true }, E0.bone);
    const t = twinName(E0.id);
    if (mirror && t && !list(F.eyes, 'eyes').some((x) => x && x.id === t)) { const b = twinName(E0.bone) && joints.has(twinName(E0.bone)) ? twinName(E0.bone) : E0.bone; addPiece(t, 'eye', { ...E0, id: t, at: mirX(at), bone: b, rigid: true }, b, E0.id); }
  }
  return { joints, limbs, masses, hands, feet, shells, worn, carves, pieces, problems, ground, mirror };
}
/** Where a lame set sits (metres): the joint, the parent / child bone directions, the limb radius, the face direction. */
export function lameFrame(bp, F, L) {
  const j = F.joints.get(L.joint);
  const limb = F.limbs.find((l) => l.chain.includes(L.joint));
  const idx = limb ? limb.chain.indexOf(L.joint) : -1;
  const childName = limb && idx + 1 < limb.chain.length ? limb.chain[idx + 1] : [...F.joints.values()].find((c) => c.parent === L.joint)?.name;
  const J = j.pos, P = j.parent ? F.joints.get(j.parent).pos : null, C = childName ? F.joints.get(childName).pos : j.tail ?? null;
  if (!P && !C) throw new Error(`lames ${L.id}: joint ${L.joint} has no parent and no child (lames sit on a bend between two bones)`);
  const a = P ? nrm(sub(J, P)) : nrm(sub(C, J)), b = C ? nrm(sub(C, J)) : a;
  let r = L.r;
  if (r === undefined) {
    if (!limb) throw new Error(`lames ${L.id}: joint ${L.joint} is on no limb; give r (metres: the radius of what they wrap)`);
    const R = limbRadii(bp, F, limb); r = (R.W[idx] + R.D[idx]) / 2;
  }
  if (!(fin(Number(r)) && r > 0)) throw new Error(`lames ${L.id}: r must be > 0 (metres)`);
  let face = L.face ? nrm(vec3(L.face, `lames ${L.id}.face`)) : null;
  if (!face && P && C) { const ax = nrm(sub(C, P)), d = sub(J, P), perp = sub(d, mul(ax, dot(d, ax))); if (len(perp) > 1e-3) face = nrm(perp); }
  if (!face) {
    const ys = [...F.joints.values()].filter((q) => q.from === 'drawn').map((q) => q.pos[1]);
    face = j.pole ? nrm(j.pole) : J[1] < (Math.min(...ys) + Math.max(...ys)) / 2 ? [0, 0, 1] : [0, 0, -1];
  }
  return { J, a, b, r: Number(r), face, parentBone: j.parent ?? L.joint, childBone: L.joint };
}
function nearestJoint(joints, c) {
  let best = null, bd = Infinity;
  for (const j of joints.values()) { const d = len(sub(j.pos, c)); if (d < bd - 1e-12) { bd = d; best = j.name; } }
  return best;
}
function massCentre(bp, s, mirrored) {
  const ax = s.axis ?? 'y';
  const pa = viewLoop(bp, ax === 'y' ? 'front' : 'top', s.id), pb = viewLoop(bp, 'side', s.id);
  if (!pa || !pb) return [0, 0, 0];
  const ca = centroid(pa), cb = centroid(pb);
  const c = ax === 'y' ? [ca[0], (ca[1] + cb[1]) / 2, cb[0]] : [ca[1], cb[1], (ca[0] + cb[0]) / 2];
  return mirrored ? mirX(c) : c;
}
const centroid = (P) => P.reduce((s, p) => [s[0] + p[0] / P.length, s[1] + p[1] / P.length], [0, 0]);
function viewLoop(bp, view, id) {
  const p = (bp.views?.[view]?.paths || []).find((q) => q && q.id === id);
  return p ? loopPoints(p.pts, `${view} ${id}`) : null;
}

/** Hand frame + generated finger joints (metres). f = along the hand, p = palm normal, rd = thumb side. */
function handJoints(h, joints) {
  const W = joints.get(h.joint).pos, par = joints.get(h.joint).parent;
  const E = par ? joints.get(par).pos : add(W, [0, 0.25, 0]);
  const style = h.style ?? 'five';
  const L = Number(h.length ?? 0.19), Wd = Number(h.width ?? 0.09), T = Number(h.thick ?? 0.03);
  if (!(L > 0 && Wd > 0 && T > 0)) throw new Error(`hand ${h.id}: length, width and thick must be > 0 (metres)`);
  let f = h.dir ? nrm(vec3(h.dir, `hand ${h.id}.dir`)) : nrm(sub(W, E));
  if (!len(f)) f = [0, -1, 0];
  const s = W[0] >= 0 ? 1 : -1;
  let p = h.palm ? vec3(h.palm, `hand ${h.id}.palm`) : [-s, 0, 0];
  p = nrm(sub(p, mul(f, dot(p, f))));
  if (!len(p)) p = nrm(cross(f, [0, 0, 1]));
  let rd = h.thumb ? nrm(vec3(h.thumb, `hand ${h.id}.thumb`)) : mul(nrm(cross(f, p)), -s);
  rd = nrm(sub(rd, mul(f, dot(rd, f))));
  const palmLen = 0.48 * L, fingLen = L - palmLen;
  const K0 = add(W, mul(f, palmLen));
  const defs = style === 'five'
    ? [['index', 0.375, 0.92, 3], ['middle', 0.125, 1, 3], ['ring', -0.125, 0.94, 3], ['pinky', -0.375, 0.74, 3]].map(([n, o, l, seg]) => ({ n, o, l, seg, r: Wd / 8.4 }))
    : style === 'three' ? [['index', 0.24, 0.95, 3], ['outer', -0.24, 0.9, 3]].map(([n, o, l, seg]) => ({ n, o, l, seg, r: Wd / 4.6 }))
      : [{ n: 'fingers', o: 0, l: 0.95, seg: 2, r: Wd / 2, flat: true }];
  const fingers = [];
  const put = (name, pos, parent, tail = null) => joints.set(name, { name, parent, pos, ...(tail ? { tail } : {}), from: `hand ${h.id}` });
  // O2: per-finger proportions and spread: fingers:{<name>:{len?:x (of the default), segs?:[fractions], spread?:deg, r?}}, spread:deg (fan)
  const FG = h.fingers && typeof h.fingers === 'object' && !Array.isArray(h.fingers) ? h.fingers : {};
  for (const n of Object.keys(FG)) if (n !== 'thumb' && !defs.some((d) => d.n === n)) throw new Error(`hand ${h.id}.fingers: "${n}" is not a finger of the ${style} hand (${defs.map((d) => d.n).join(', ')}, thumb)`);
  const maxO = Math.max(...defs.map((d) => Math.abs(d.o))) || 1, spread = Number(h.spread ?? 0);
  const fracs = (fo, n, where) => {
    if (fo.segs === undefined) return Array.from({ length: n + 1 }, (_, k) => k / n);
    if (!Array.isArray(fo.segs) || fo.segs.length !== n || !fo.segs.every((v) => fin(v) && v > 0)) throw new Error(`${where}.segs must be ${n} positive numbers (segment lengths, any scale: [0.45, 0.3, 0.25])`);
    const tot = fo.segs.reduce((x, y) => x + y, 0), out = [0];
    for (const v of fo.segs) out.push(out[out.length - 1] + v / tot);
    return out;
  };
  // K3 (C9): a finger drawn point by point in the hand sheet (the hand laid flat, metres from the wrist joint:
  // u across the palm toward the thumb, v along the hand, optional w out of the palm): pts = joints + tip
  const handPt = (q) => add(add(W, mul(rd, Number(q[0]))), add(mul(f, Number(q[1])), mul(p, Number(q[2] ?? 0))));
  const drawn = (fo, n, where) => {
    if (fo.pts === undefined) return null;
    if (!Array.isArray(fo.pts) || fo.pts.length !== n + 1 || !fo.pts.every((q) => Array.isArray(q) && (q.length === 2 || q.length === 3) && q.every(fin))) throw new Error(`${where}.pts must be ${n + 1} points [u, v] (or [u, v, w]) in the hand sheet: the ${n} joints from the knuckle out, then the tip (metres from the wrist; u toward the thumb, v along the hand)`);
    const P = fo.pts.map(handPt);
    for (let k = 1; k < P.length; k++) if (len(sub(P[k], P[k - 1])) < 1e-3) throw new Error(`${where}.pts: points ${k - 1} and ${k} are the same; each finger segment needs a length`);
    return P;
  };
  // K3: finger_r = one radius for every finger (gloved, chunky hands); a finger's own r still wins
  if (h.finger_r !== undefined) { const fr = Number(h.finger_r); if (!(fr > 0)) throw new Error(`hand ${h.id}.finger_r must be > 0 (metres)`); for (const d of defs) if (!d.flat) d.r = fr; }
  for (const d of defs) {
    const fo = FG[d.n] || {};
    const P = drawn(fo, d.seg, `hand ${h.id}.fingers.${d.n}`);
    if (P) {
      if (fo.r !== undefined) d.r = Number(fo.r);
      const names = [];
      for (let k = 0; k < d.seg; k++) { const nm = `${h.id}_${d.n}${k}`; names.push(nm); put(nm, P[k], k ? names[k - 1] : h.joint); }
      joints.get(names[names.length - 1]).tail = P[d.seg];
      fingers.push({ name: d.n, joints: names, tip: P[d.seg], r: d.r, rd: d.flat ? T / 2.2 : d.r * 0.9, flat: !!d.flat, drawn: true });
      continue;
    }
    const ang = ((spread * (d.o / maxO) + Number(fo.spread ?? 0)) * Math.PI) / 180;
    const dirF = nrm(add(mul(f, Math.cos(ang)), mul(rd, Math.sin(ang))));
    const cum = fracs(fo, d.seg, `hand ${h.id}.fingers.${d.n}`);
    if (fo.r !== undefined) d.r = Number(fo.r);
    const base = add(K0, mul(rd, d.o * Wd)), Lf = fingLen * d.l * Number(fo.len ?? 1), names = [];
    for (let k = 0; k < d.seg; k++) { const nm = `${h.id}_${d.n}${k}`; names.push(nm); put(nm, add(base, mul(dirF, Lf * cum[k])), k ? names[k - 1] : h.joint); }
    const tip = add(base, mul(dirF, Lf));
    joints.get(names[names.length - 1]).tail = tip;
    fingers.push({ name: d.n, joints: names, tip, r: d.r, rd: d.flat ? T / 2.2 : d.r * 0.9, flat: !!d.flat });
  }
  // thumb: from the heel of the palm on the thumb side, angled out
  const tb = add(add(W, mul(f, 0.14 * L)), add(mul(rd, 0.32 * Wd), mul(p, 0.25 * T)));
  const td = nrm(add(mul(f, 0.62), mul(rd, 0.78))), tl = 0.42 * L * Number(FG.thumb?.len ?? 1), tn = [];
  const TP = drawn(FG.thumb || {}, 2, `hand ${h.id}.fingers.thumb`);
  for (let k = 0; k < 2; k++) { const nm = `${h.id}_thumb${k}`; tn.push(nm); put(nm, TP ? TP[k] : add(tb, mul(td, (tl * k) / 2)), k ? tn[0] : h.joint); }
  const ttip = TP ? TP[2] : add(tb, mul(td, tl));
  joints.get(tn[1]).tail = ttip;
  const thumb = { name: 'thumb', joints: tn, tip: ttip, r: Wd / (style === 'five' ? 7.5 : 6), rd: Wd / (style === 'five' ? 8.5 : 7) };
  joints.get(h.joint).tail = K0;
  return { ...h, style, L, W: Wd, T, f, p, rd, wrist: W, knuckle: K0, fingers, thumb, side: s };
}

/** Foot frame (metres): heel, ball, toe tip on the ground under the ankle; a toe joint unless toe:false. */
function footJoints(ft, joints, ground) {
  const A = joints.get(ft.joint).pos;
  const L = Number(ft.length ?? 0.26), Wd = Number(ft.width ?? 0.1);
  if (!(L > 0 && Wd > 0)) throw new Error(`foot ${ft.id}: length and width must be > 0 (metres)`);
  let d = ft.dir ? vec3(ft.dir, `foot ${ft.id}.dir`) : [0, 0, 1];
  d = nrm([d[0], 0, d[2]]);
  if (!len(d)) d = [0, 0, 1];
  const g = fin(ft.ground) ? ft.ground : ground;
  const H = Math.max(0.03, A[1] - g);
  const at = (s) => add([A[0], g, A[2]], mul(d, s * L));
  const ball = at(0.55), tip = at(0.8);
  const toeName = `${ft.id}_toe`;
  if (ft.toe !== false) { joints.set(toeName, { name: toeName, parent: ft.joint, pos: add(ball, [0, 0.3 * H, 0]), tail: add(tip, [0, 0.3 * H, 0]), from: `foot ${ft.id}` }); joints.get(ft.joint).tail = add(ball, [0, 0.3 * H, 0]); }
  else joints.get(ft.joint).tail = add(tip, [0, 0.3 * H, 0]);
  return { ...ft, L, W: Wd, H, d, ankle: A, ground: g, heel: at(-0.22), ball, tip, toe: ft.toe !== false ? toeName : null };
}

// ---------- geometry (internal units) ----------
/** A superellipse ring (unit coords) of n points: exp 2 = ellipse, 4 = rounded box, 1 = diamond. */
function unitRing(n, exp = 2) {
  const e = 2 / exp, out = [];
  for (let j = 0; j < n; j++) { const a = (2 * Math.PI * (j + 0.5)) / n, c = Math.cos(a), s = Math.sin(a); out.push([Math.sign(c) * Math.abs(c) ** e, Math.sign(s) * Math.abs(s) ** e]); }
  return out;
}
/**
 * Skin a list of rings (each n points, 3D, internal units) into quads; centres orient the normals outward. shade flat =
 * hard faceted quads, smooth = per-vertex normals from the grid (custom normals). caps: [start, end] each "flat" | "point".
 */
function skinRings(m, tex, rings, centres, { shade = 'flat', caps = ['flat', 'flat'], axis = null } = {}) {
  const R = rings.length, n = rings[0].length;
  const vn = rings.map((ring, i) => ring.map((P, j) => {
    const ta = sub(ring[(j + 1) % n], ring[(j + n - 1) % n]);
    const tb = sub(rings[Math.min(R - 1, i + 1)][j], rings[Math.max(0, i - 1)][j]);
    let v = nrm(cross(ta, tb));
    const out = sub(P, centres[i]);
    if (!len(v) || len(out) < 1e-9) v = axis ? (i === 0 ? mul(axis[0], -1) : axis[1]) : nrm(out);
    return dot(v, out) < 0 ? mul(v, -1) : v;
  }));
  for (let i = 0; i + 1 < R; i++) for (let j = 0; j < n; j++) {
    const j2 = (j + 1) % n;
    const Q = [rings[i][j], rings[i][j2], rings[i + 1][j2], rings[i + 1][j]];
    const c = mul(add(add(Q[0], Q[1]), add(Q[2], Q[3])), 0.25), cc = mul(add(centres[i], centres[i + 1]), 0.5);
    let nom = nrm(cross(sub(Q[2], Q[0]), sub(Q[3], Q[1])));
    if (!len(nom)) nom = nrm(sub(c, cc));
    if (dot(nom, sub(c, cc)) < 0) nom = mul(nom, -1);
    if (shade === 'smooth') {
      const NN = [vn[i][j], vn[i][j2], vn[i + 1][j2], vn[i + 1][j]];
      const f = m.face(tex, Q, NN, uvFace(Q, nom, tex, true), nom, 1);
      f.nm = 'source';
    } else {
      const f = m.face(tex, Q, nom, uvFace(Q, nom, tex, true), nom, 1);
      f.hard = true;
    }
  }
  for (const [i, dir] of [[0, -1], [R - 1, 1]]) {
    const kind = caps[i === 0 ? 0 : 1];
    if (kind !== 'flat') continue;
    const ring = rings[i], c = centres[i];
    let nn = axis ? mul(axis[i === 0 ? 0 : 1], dir < 0 ? -1 : 1) : nrm(sub(c, centres[i === 0 ? 1 : R - 2]));
    if (!len(nn)) continue;
    const P = [...ring, c], tris = ring.map((_, j) => [n, j, (j + 1) % n]);
    const f = m.polygon(tex, P, nn, uvFace(P, nn, tex, true), tris, 1);
    f.hard = true;
  }
  return m;
}

/** The w (front-lateral) axis of a section with tangent t: the front-plane direction across the bone. */
function frontW(t) {
  let w = [-t[1], t[0], 0];
  if (len(w) < 0.2) w = [1, 0, 0];
  return nrm(sub(w, mul(t, dot(w, t))));
}
/**
 * Sweep along a centre line (internal units): RW / RD half widths per point, sections square to the line, w axis from
 * the front view (or ref), round caps as half-ellipsoids. -> Mesh
 */
export function sweepTube(m, tex, C, RW, RD, o = {}) {
  const n = o.sides ?? 8, exp = o.exp ?? 2, ring = unitRing(n, exp), N = C.length;
  const T = C.map((_, i) => nrm(sub(C[Math.min(N - 1, i + 1)], C[Math.max(0, i - 1)])));
  let prevW = null;
  const Wd = T.map((t) => {
    let w = o.ref ? nrm(sub(o.ref, mul(t, dot(o.ref, t)))) : frontW(t);
    if (!len(w)) w = prevW || frontW(t);
    if (prevW && dot(w, prevW) < 0) w = mul(w, -1);
    prevW = w;
    return w;
  });
  const D = T.map((t, i) => cross(t, Wd[i]));
  const ringAt = (c, w, d, rw, rd) => ring.map(([u, v]) => add(c, add(mul(w, rw * u), mul(d, rd * v))));
  let rings = C.map((c, i) => ringAt(c, Wd[i], D[i], RW[i], RD[i])), centres = C.slice();
  const caps = [o.caps?.[0] ?? 'round', o.caps?.[1] ?? 'round'];
  const Q = Math.max(2, Math.round(n / 4));
  const capRings = (i, sgn) => {
    const rr = [], cc = [], r = (RW[i] + RD[i]) / 2 * (o.cap_scale ?? 1);
    for (let q = 1; q <= Q; q++) {
      const ph = (q / Q) * (Math.PI / 2), k = q === Q ? 0 : Math.cos(ph);
      const c = add(C[i], mul(T[i], sgn * r * Math.sin(ph)));
      rr.push(ringAt(c, Wd[i], D[i], RW[i] * k, RD[i] * k)); cc.push(c);
    }
    return { rr, cc };
  };
  if (caps[0] === 'round') { const { rr, cc } = capRings(0, -1); rings = [...rr.reverse(), ...rings]; centres = [...cc.reverse(), ...centres]; }
  if (caps[1] === 'round') { const { rr, cc } = capRings(N - 1, 1); rings = [...rings, ...rr]; centres = [...centres, ...cc]; }
  return skinRings(m, tex, rings, centres, { shade: o.shade, caps: caps.map((c) => (c === 'flat' ? 'flat' : 'point')), axis: [T[0], T[N - 1]] });
}

/** A limb's centre line through its joints with rounded (blended) corners; radii follow along. Metres in, internal out. */
function limbLine(P, RW, RD, blend, segs) {
  const C = [], W = [], D = [];
  const push = (p, rw, rd) => { C.push(mul(p, K)); W.push(rw * K); D.push(rd * K); };
  const N = P.length;
  // corner cut lengths
  const cut = P.map((p, i) => {
    if (i === 0 || i === N - 1) return 0;
    const a = len(sub(p, P[i - 1])), b = len(sub(P[i + 1], p));
    const ang = Math.acos(Math.max(-1, Math.min(1, dot(nrm(sub(p, P[i - 1])), nrm(sub(P[i + 1], p))))));
    return ang < 0.05 ? 0 : Math.min(0.45 * Math.min(a, b), blend * Math.max(RW[i], RD[i]));
  });
  for (let i = 0; i + 1 < N; i++) {
    const A = P[i], B = P[i + 1], L = len(sub(B, A)), dir = nrm(sub(B, A));
    const s0 = cut[i], s1 = L - cut[i + 1];
    if (i === 0) push(A, RW[0], RD[0]);
    const n = Math.max(1, segs);
    for (let q = 1; q <= n; q++) {
      const s = s0 + ((s1 - s0) * q) / n;
      if (q === n && i + 1 === N - 1) break;
      const t = s / L;
      push(add(A, mul(dir, s)), RW[i] + (RW[i + 1] - RW[i]) * t, RD[i] + (RD[i + 1] - RD[i]) * t);
    }
    if (i + 1 === N - 1) { push(B, RW[N - 1], RD[N - 1]); break; }
    // rounded corner at B: quadratic Bezier from the cut on this segment to the cut on the next, control at B
    if (cut[i + 1] > 0) {
      const a0 = add(B, mul(dir, -cut[i + 1])), a1 = add(B, mul(nrm(sub(P[i + 2], B)), cut[i + 1]));
      const steps = 4;
      for (let q = 1; q < steps; q++) {
        const t = q / steps, p = add(add(mul(a0, (1 - t) ** 2), mul(B, 2 * t * (1 - t))), mul(a1, t * t));
        push(p, RW[i + 1], RD[i + 1]);
      }
      push(a1, RW[i + 1], RD[i + 1]);
    }
  }
  return { C, W, D };
}

/** Half width of the drawn path across a bone at a point (front / side view), or null. pt, dir: 2D in that view. */
function chordHalf(P, pt, dir) {
  const nd = [-dir[1], dir[0]], l = Math.hypot(nd[0], nd[1]);
  if (l < 1e-9) return null;
  const n = [nd[0] / l, nd[1] / l];
  let lo = -Infinity, hi = Infinity;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const a = P[j], b = P[i], e = [b[0] - a[0], b[1] - a[1]];
    const den = n[0] * e[1] - n[1] * e[0];
    if (Math.abs(den) < 1e-12) continue;
    const w = [a[0] - pt[0], a[1] - pt[1]];
    const t = (w[0] * e[1] - w[1] * e[0]) / den, u = (w[0] * n[1] - w[1] * n[0]) / den;
    if (u < 0 || u > 1) continue;
    if (t >= 0 && t < hi) hi = t;
    if (t <= 0 && t > lo) lo = t;
  }
  return Number.isFinite(lo) && Number.isFinite(hi) ? (hi - lo) / 2 : null;
}

/** Radii of a limb per chain joint: explicit r / w + d, else measured from same-id paths (front = w, side = d), else marker r. */
function limbRadii(bp, F, l) {
  const P = l.chain.map((n) => F.joints.get(n).pos), N = P.length;
  const arr = (v) => (v === undefined ? null : Array.isArray(v) ? v.map(Number) : P.map(() => Number(v)));
  let W = arr(l.w ?? l.r), D = arr(l.d ?? l.r);
  const src = l.mirrored ?? l.id, mir = !!l.mirrored;
  const notes = [];
  for (const [view, which] of [['front', 'w'], ['side', 'd']]) {
    if ((which === 'w' ? W : D)) continue;
    const loop = viewLoop(bp, view, src);
    if (!loop) continue;
    const ax = VIEW_AXES[view];
    const vals = P.map((p0, i) => {
      const p = mir ? mirX(p0) : p0;
      const a = P[Math.max(0, i - 1)], b = P[Math.min(N - 1, i + 1)];
      const d3 = mir ? mirX(sub(b, a)) : sub(b, a);
      const h = chordHalf(loop, [p[ax.u], p[ax.v]], [d3[ax.u], d3[ax.v]]);
      return h;
    });
    if (vals.every((v) => v !== null)) { if (which === 'w') W = vals; else D = vals; notes.push(`${which} from the ${view} path`); }
    else notes.push(`${view} path ${src} does not cross every joint of the chain (${vals.filter((v) => v === null).length} missed)`);
  }
  if (!W && D) W = D.slice();
  if (!D && W) D = W.slice();
  if (!W) { W = P.map(() => 0.05); D = W.slice(); notes.push('no r, w / d or drawn path: 0.05 m radius'); }
  return { W, D, notes };
}

/** O2: bulk:[[t, scale] | [t, scale_w, scale_d], ..] along the limb (t 0..1 of its length): muscle / padding profile. */
function bulkProfile(line, l) {
  const B = l.bulk;
  if (!Array.isArray(B) || !B.length || !B.every((q) => Array.isArray(q) && (q.length === 2 || q.length === 3) && q.every(fin))) throw new Error(`limb ${l.id}: bulk must be [[t, scale], ..] or [[t, scale_w, scale_d], ..] (t 0..1 along the limb, scale 1 = as drawn)`);
  const pts = B.slice().sort((a, b) => a[0] - b[0]);
  const at = (t, c) => { if (t <= pts[0][0]) return pts[0][c] ?? pts[0][1]; for (let i = 1; i < pts.length; i++) if (t <= pts[i][0]) { const a = pts[i - 1], b = pts[i], u = (t - a[0]) / (b[0] - a[0] || 1); return (a[c] ?? a[1]) + ((b[c] ?? b[1]) - (a[c] ?? a[1])) * u; } const z = pts[pts.length - 1]; return z[c] ?? z[1]; };
  const S = [0];
  for (let i = 1; i < line.C.length; i++) S.push(S[i - 1] + len(sub(line.C[i], line.C[i - 1])));
  const L = S[S.length - 1] || 1;
  for (let i = 0; i < line.C.length; i++) { const t = S[i] / L; line.W[i] *= at(t, 1); line.D[i] *= at(t, 2); }
}
/** Upright (axis y) or horizontal (axis z) loft of a mass drawn in two views, sections fitted into both outlines. */
function massMesh(bp, s, tex, o) {
  const axis = s.axis ?? 'y';
  const va = axis === 'y' ? 'front' : 'top';
  const A = viewLoop(bp, va, s.id), B = viewLoop(bp, 'side', s.id);
  if (!A || !B) throw new Error(`mass ${s.id}: draw it in the ${va} and side views (paths with id "${s.id}")`);
  // spans: across-axis interval of a loop at an axis value. front (x,y): axis y = v; top (z,x): axis z = u; side (z,y): y = v, z = u
  const spanV = (P, y) => { let lo = Infinity, hi = -Infinity; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const a = P[j], b = P[i]; if ((a[1] - y) * (b[1] - y) > 0) continue; if (Math.abs(b[1] - a[1]) < 1e-12) { lo = Math.min(lo, a[0], b[0]); hi = Math.max(hi, a[0], b[0]); continue; } const x = a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]); lo = Math.min(lo, x); hi = Math.max(hi, x); } return lo <= hi ? [lo, hi] : null; };
  const spanU = (P, u) => { const r = spanV(P.map(([x, y]) => [y, x]), u); return r; };
  const along = axis === 'y' ? [A.map((p) => p[1]), B.map((p) => p[1])] : [A.map((p) => p[0]), B.map((p) => p[0])];
  const lo = Math.max(Math.min(...along[0]), Math.min(...along[1])), hi = Math.min(Math.max(...along[0]), Math.max(...along[1]));
  if (!(hi > lo)) throw new Error(`mass ${s.id}: its ${va} and side outlines do not overlap along ${axis} (${va} spans ${r4(Math.min(...along[0]))}..${r4(Math.max(...along[0]))}, side ${r4(Math.min(...along[1]))}..${r4(Math.max(...along[1]))} m)`);
  const eps = (hi - lo) * 1e-4;
  const stations = new Set([lo + eps, hi - eps]);
  for (const v of [...along[0], ...along[1]]) if (v > lo + eps && v < hi - eps) stations.add(v);
  const nst = Math.max(2, Math.round(s.stations ?? 10));
  for (let q = 1; q < nst; q++) stations.add(lo + ((hi - lo) * q) / nst);
  const zs = [...stations].sort((a, b) => a - b).filter((v, i, arr) => i === 0 || v - arr[i - 1] > (hi - lo) * 2e-3);
  let n = s.sides ?? 12, ring = unitRing(n, s.exp ?? 2.4), drawnSection = false;
  // Z2 (C12): an upright mass also drawn in the top view takes that outline as its section (its own corners and flats,
  // scaled into the front and side outlines at every height) instead of the rounded ring: an angular form
  const sec = axis === 'y' && s.section !== false ? viewLoop(bp, 'top', s.id) : null;
  if (sec && sec.length >= 3) {
    const zs0 = sec.map((p) => p[0]), xs0 = sec.map((p) => p[1]);
    const cz = (Math.min(...zs0) + Math.max(...zs0)) / 2, hz = (Math.max(...zs0) - Math.min(...zs0)) / 2, cx0 = (Math.min(...xs0) + Math.max(...xs0)) / 2, hx0 = (Math.max(...xs0) - Math.min(...xs0)) / 2;
    if (hz > 1e-6 && hx0 > 1e-6) { ring = sec.map(([z, x]) => [(x - cx0) / hx0, (z - cz) / hz]); n = ring.length; drawnSection = true; }
  }
  const rings = [], centres = [];
  for (const v of zs) {
    const sa = axis === 'y' ? spanV(A, v) : spanU(A, v), sb = axis === 'y' ? spanV(B, v) : spanU(B, v);
    if (!sa || !sb) continue;
    const cx = (sa[0] + sa[1]) / 2, hx = (sa[1] - sa[0]) / 2, cb = (sb[0] + sb[1]) / 2, hb = (sb[1] - sb[0]) / 2;
    // axis y: u -> x (front), v -> z (side); axis z: u -> x (top), v -> y (side)
    const c = axis === 'y' ? [cx, v, cb] : [cx, cb, v];
    centres.push(mul(c, K));
    rings.push(ring.map(([u, w]) => mul(axis === 'y' ? [cx + u * hx, v, cb + w * hb] : [cx + u * hx, cb + w * hb, v], K)));
  }
  if (rings.length < 2) throw new Error(`mass ${s.id}: fewer than two sections where the outlines overlap; check the drawing`);
  const size = (r, c) => Math.max(...r.map((p) => len(sub(p, c))));
  const caps = [0, rings.length - 1].map((i) => (size(rings[i], centres[i]) < 0.004 * K ? 'point' : 'flat'));
  for (const [ci, i] of [[0, 0], [1, rings.length - 1]]) if (caps[ci] === 'point') rings[i] = rings[i].map(() => centres[i].slice());
  const ax = axis === 'y' ? [0, 1, 0] : [0, 0, 1];
  const m = skinRings(new Mesh(), tex, rings, centres, { shade: s.shade ?? o.shade ?? 'flat', caps, axis: [ax, ax] });
  m.notes = [`mass ${s.id}: ${rings.length} sections x ${n} along ${axis}${drawnSection ? ' (section from its top view outline; section:false = the rounded ring)' : ''}`];
  return m;
}

function limbMesh(bp, F, l, tex) {
  const P = l.chain.map((n) => F.joints.get(n).pos);
  const { W, D, notes } = limbRadii(bp, F, l);
  const line = limbLine(P, W, D, Number(l.blend ?? 1), Math.max(1, Math.round(l.segments ?? 2)));
  if (l.bulk !== undefined) bulkProfile(line, l);
  const cap = l.cap ?? 'round';
  const m = sweepTube(new Mesh(), tex, line.C, line.W, line.D, { sides: l.sides ?? 8, exp: l.exp ?? 2, shade: l.shade ?? 'flat', caps: [cap, cap] });
  m.notes = [`limb ${l.id}: ${l.chain.length} joints, ${line.C.length} sections${notes.length ? ` (${notes.join('; ')})` : ''}`];
  return m;
}

function handMesh(h, tex, o) {
  if ((h.form ?? 'block') !== 'tube') return blockHand(h, tex, o, sweepTube, K); // Z2 (C12)
  const m = new Mesh();
  const sh = h.shade ?? o.shade ?? 'flat';
  // palm: a rounded block from the wrist to the knuckles (w across the thumb side, d through the palm)
  const C = [h.wrist, lerp(h.wrist, h.knuckle, 0.5), h.knuckle].map((p) => mul(p, K));
  sweepTube(m, tex, C, [0.42 * h.W * K, 0.5 * h.W * K, 0.5 * h.W * K], [0.45 * h.T * K, 0.5 * h.T * K, 0.45 * h.T * K], { sides: 8, exp: 3.2, shade: sh, caps: ['flat', 'flat'], ref: h.rd });
  for (const fg of [...h.fingers, h.thumb]) {
    const pts = [...fg.joints.map((n) => o.joints.get(n).pos), fg.tip].map((p) => mul(p, K));
    const rw = pts.map((_, i) => fg.r * K * (1 - 0.15 * (i / (pts.length - 1)))), rdd = pts.map((_, i) => fg.rd * K * (1 - 0.15 * (i / (pts.length - 1))));
    sweepTube(m, tex, pts, rw, rdd, { sides: fg.flat ? 8 : 6, exp: fg.flat ? 3 : 2, shade: sh, caps: ['round', 'round'], ref: h.rd });
  }
  m.notes = [`hand ${h.id}: ${h.style}, ${h.fingers.length} finger${h.fingers.length > 1 ? 's' : ''} + thumb, ${r4(h.L)} m long`];
  return m;
}

function footMesh(ft, tex, o) {
  const lat = nrm(cross([0, 1, 0], ft.d));
  const g = ft.ground, H = ft.H;
  const stn = [[-0.22, 0.75, 0.7], [0, 1, 0.85], [0.3, 0.7, 0.95], [0.55, 0.42, 1], [0.8, 0.28, 0.8]];
  const C = [], RW = [], RD = [];
  for (const [s, hk, wk] of stn) {
    const base = add([ft.ankle[0], g, ft.ankle[2]], mul(ft.d, s * ft.L));
    C.push(mul(add(base, [0, (hk * H) / 2, 0]), K)); RW.push((wk * ft.W * K) / 2); RD.push((hk * H * K) / 2);
  }
  const m = sweepTube(new Mesh(), tex, C, RW, RD, { sides: 8, exp: 3.5, shade: ft.shade ?? o.shade ?? 'flat', caps: ['flat', 'flat'], ref: lat });
  m.notes = [`foot ${ft.id}: ${r4(ft.L)} m long, sole at y ${r4(g)}`];
  return m;
}

/**
 * Offset shell over host meshes: outer at gap + t, inner at gap, rims on open borders; keep clips faces by region.
 * O2: bevel = the outer rim chamfered (the outer border pulled in along the surface, a 45-degree face down to the
 * wall); visor:{pts (front view [x, y] outline)} = front-facing faces inside it are cut out (the rims close the
 * opening); the glass twin (glassOf) keeps only those faces, thin, just inside the opening.
 */
function shellMesh(hosts, s, tex, rimTex = tex) {
  const glass = !!s.glassOf;
  // Z2: a shell with a form of its own: the drawn form is its outside (the wall goes inward), gap moves it out
  const g0 = typeof s.form === 'string' ? Number(s.gap ?? 0) - Number(s.t ?? 0.01) : Number(s.gap ?? 0.006);
  const gap = Number(glass ? g0 + 0.35 * (s.t ?? 0.01) : g0) * K, t = Number(glass ? s.visor?.t ?? 0.003 : s.t ?? 0.01) * K;
  const bev = glass ? 0 : Math.max(0, Math.min(Number(s.bevel ?? 0) * K, t * 0.8));
  const keep = s.keep || null;
  const box = keep?.box ? keep.box.map((p) => mul(p, K)) : null;
  const visor = s.visor?.pts ? loopPoints(s.visor.pts, `shell ${s.id} visor`) : null;
  const inVisor = (c, fn) => visor && fn[2] > 0.25 * len(fn) && insidePoly([c[0] / K, c[1] / K], visor);
  const inKeep = (c) => {
    if (!keep) return true;
    if (fin(keep.above) && c[1] < keep.above * K) return false;
    if (fin(keep.below) && c[1] > keep.below * K) return false;
    if (box && !c.every((v, k) => v >= Math.min(box[0][k], box[1][k]) && v <= Math.max(box[0][k], box[1][k]))) return false;
    return true;
  };
  const key = (p) => p.map((v) => Math.round(v * 1e3)).join(',');
  const acc = new Map();
  let tris = [];
  // Z2: exact cuts (clip:false = the older whole-face choice by face centre: a rim that follows the host facets)
  const exact = s.clip !== false && !!(keep || visor);
  const planes = [];
  if (exact && keep) {
    if (fin(keep.above)) planes.push((p) => p[1] - keep.above * K);
    if (fin(keep.below)) planes.push((p) => keep.below * K - p[1]);
    if (box) for (let k = 0; k < 3; k++) { const lo = Math.min(box[0][k], box[1][k]), hi = Math.max(box[0][k], box[1][k]); planes.push((p) => p[k] - lo, (p) => hi - p[k]); }
  }
  const src = [];
  for (const h of hosts) for (const g of h.groups.values()) {
    if (g.overlay) continue;
    for (let i = 0; i < g.idx.length; i += 3) {
      const P = [0, 1, 2].map((q) => [g.pos[g.idx[i + q] * 3], g.pos[g.idx[i + q] * 3 + 1], g.pos[g.idx[i + q] * 3 + 2]]);
      const fn = cross(sub(P[1], P[0]), sub(P[2], P[0]));
      if (len(fn) < 1e-12) continue;
      const c = mul(add(add(P[0], P[1]), P[2]), 1 / 3);
      if (exact) {
        if (planes.length && !clipKeep(P, planes)) continue;
        for (const p of P) { const k = key(p); acc.set(k, add(acc.get(k) || [0, 0, 0], fn)); }
        src.push({ P, fn });
        continue;
      }
      if (!inKeep(c)) continue;
      for (const p of P) { const k = key(p); acc.set(k, add(acc.get(k) || [0, 0, 0], fn)); }
      if (visor && inVisor(c, fn) !== glass) continue;
      if (glass && !visor) continue;
      tris.push(P);
    }
  }
  if (exact) {
    const pieces = visor ? outlinePieces(visor, (p) => [p[0] / K, p[1] / K]) : null;
    for (const { P, fn } of src) {
      for (const p of P) p.n = nrm(acc.get(key(p)));
      const kept = planes.length ? clipKeep(P, planes) : P;
      if (!kept) continue;
      const front = pieces && fn[2] > 0.25 * len(fn);
      if (!front) { if (!glass) fan(kept, tris); continue; }
      for (const T of fan(kept, [])) { const sp = splitByOutline(T, pieces); for (const poly of glass ? sp.inside : sp.outside) fan(poly, tris); }
    }
    tris = weld(tris);
  }
  if (!tris.length) throw new Error(`shell ${s.id}: ${glass ? 'the visor outline covers no front-facing face of the shell (draw visor.pts in the front view over the face)' : 'keep leaves no surface'} of ${[].concat(s.on).join(', ')} (check keep above / below / box, visor, metres)`);
  const vn = (p) => p.n ?? nrm(acc.get(key(p)));
  const off = (p, d) => add(p, mul(vn(p), d));
  // open border edges (and, for the bevel, each border point's inward direction along the surface)
  const edges = new Map();
  for (const P of tris) for (let q = 0; q < 3; q++) {
    const a = key(P[q]), b = key(P[(q + 1) % 3]), ek = a < b ? `${a}|${b}` : `${b}|${a}`;
    const e = edges.get(ek); if (e) e.n++; else edges.set(ek, { n: 1, a: P[q], b: P[(q + 1) % 3], out: rimOut(P, q, exact) });
  }
  const inward = new Map();
  if (bev > 0) for (const e of edges.values()) if (e.n === 1) for (const p of [e.a, e.b]) { const k = key(p); inward.set(k, add(inward.get(k) || [0, 0, 0], mul(e.out, -1))); }
  const outer = (p) => { const w = inward.get(key(p)); if (!w) return off(p, gap + t); const n = vn(p), tw = nrm(sub(w, mul(n, dot(w, n)))); return add(off(p, gap + t), mul(tw, bev)); };
  const m = new Mesh();
  const sh = s.shade ?? 'flat';
  for (const P of tris) {
    const O = P.map(outer), I = P.map((p) => off(p, gap));
    let no = nrm(cross(sub(O[1], O[0]), sub(O[2], O[0])));
    if (!len(no)) no = vn(P[0]);
    if (sh === 'smooth') { const f = m.face(tex, O, O.map((_, q) => vn(P[q])), uvFace(O, no, tex, true), no, 1); f.nm = 'source'; }
    else { const f = m.face(tex, O, no, uvFace(O, no, tex, true), no, 1); f.hard = true; }
    const ni = mul(no, -1);
    const fi = m.face(tex, I, ni, uvFace(I, ni, tex, true), ni, 1); fi.hard = true;
  }
  let rims = 0;
  for (const e of edges.values()) if (e.n === 1) {
    const top = bev > 0 ? gap + t - bev : gap + t;
    const Q = [off(e.a, gap), off(e.b, gap), off(e.b, top), off(e.a, top)];
    const f = m.face(rimTex, Q, e.out, uvFace(Q, e.out, rimTex, true), e.out, 1); f.hard = true; rims++;
    if (bev > 0) {
      const C = [off(e.a, top), off(e.b, top), outer(e.b), outer(e.a)];
      const cn = nrm(add(e.out, vn(e.a)));
      const fc = m.face(rimTex, C, cn, uvFace(C, cn, rimTex, true), cn, 1); fc.hard = true;
    }
  }
  m.notes = [`shell ${s.id}: ${tris.length} faces over ${[].concat(s.on).join(', ')}, ${r4(t / K)} m thick, ${r4(gap / K)} m gap, ${rims} rim edges${bev ? `, ${r4(bev / K)} m bevel` : ''}`];
  return m;
}
/** Outward direction of a triangle's edge q in the triangle's plane: square to the edge (exact) or toward its middle. */
function rimOut(P, q, square) {
  const a = P[q], b = P[(q + 1) % 3], c = mul(add(add(P[0], P[1]), P[2]), 1 / 3), toMid = sub(mul(add(a, b), 0.5), c);
  if (!square) return nrm(toMid);
  const e = nrm(sub(b, a)), o = sub(toMid, mul(e, dot(toMid, e)));
  return len(o) > 1e-9 ? nrm(o) : nrm(toMid);
}
function insidePoly(pt, P) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const a = P[i], b = P[j]; if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c; }
  return c;
}
/** A hard attachment (pouch, box, mag pouch): a chamfered box size [w, h, d] at a point, turned by rot (deg XYZ). */
function attachMesh(A, tex) {
  const [w, h, d] = (A.size ?? [0.08, 0.1, 0.04]).map((v) => (v * K) / 2);
  const b = Math.min(Number(A.bevel ?? 0.004) * K, w * 0.6, h * 0.6, d * 0.6);
  // a box with chamfered vertical edges as a swept octagon (bottom -> top), caps flat
  const ring = [[w - b, -d], [w, -d + b], [w, d - b], [w - b, d], [-w + b, d], [-w, d - b], [-w, -d + b], [-w + b, -d]];
  const rings = [[-h, 0], [-h + b, 1], [h - b, 1], [h, 0]].map(([y, full]) => ring.map(([x, z]) => { const sx = full ? 1 : (w - b) / w, sz = full ? 1 : (d - b) / d; return [x * sx, y, z * sz]; }));
  const R = rotXYZ(A.rot ?? [0, 0, 0]), at = mul(A.at, K);
  const tr = (p) => add(mvR(R, p), at);
  const m = skinRings(new Mesh(), tex, rings.map((r) => r.map(tr)), rings.map((r) => tr([0, r[0][1], 0])), { shade: 'flat', caps: ['flat', 'flat'], axis: [mvR(R, [0, 1, 0]), mvR(R, [0, 1, 0])] });
  m.notes = [`attach ${A.id}: ${(A.size ?? [0.08, 0.1, 0.04]).join(' x ')} m on ${A.bone}`];
  return m;
}
const rotXYZ = ([x, y, z]) => {
  const r = (d) => (d * Math.PI) / 180, [cx, sx, cy, sy, cz, sz] = [Math.cos(r(x)), Math.sin(r(x)), Math.cos(r(y)), Math.sin(r(y)), Math.cos(r(z)), Math.sin(r(z))];
  // R = Rz Ry Rx
  return [[cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx], [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx], [-sy, cy * sx, cy * cx]];
};
const mvR = (R, p) => [dot(R[0], p), dot(R[1], p), dot(R[2], p)];

// ---------- the part type ----------
const figCache = new WeakMap();
const DEFAULT_FIGURE = { units: 'm', views: {}, figure: { joints: { a: { front: [0, 0.5] }, b: { parent: 'a', front: [0, 0] } }, limbs: [{ id: 'limb', chain: ['a', 'b'], r: 0.05 }] } };
/** Normalised figure of a blueprint object (cached per object). */
export function figureOf(bp) {
  let F = figCache.get(bp);
  if (!F) { F = normFigure(bp); figCache.set(bp, F); }
  return F;
}
function matRef(bp, role, fallback) {
  const mats = { ...Object.fromEntries(Object.entries(BP_MATERIALS).map(([k, v]) => [k, typeof v === 'string' ? v : v.color])), ...FIGURE_MATERIALS, ...Object.fromEntries(Object.entries(bp.materials || {}).map(([k, v]) => [k, typeof v === 'string' ? v : v && v.color])) };
  const r = role ?? fallback;
  return mats[r] ?? (typeof r === 'string' && /^#[0-9a-f]{6}$/i.test(r) ? r : mats[fallback]);
}
/** Z2: what the last build said about each worn plate (left out, or built standing off): model_figure reads it for its reply. */
export const wornLog = new Map();
/** Build one piece (internal units, model space). */
export function pieceMesh(bp, F, id, ctx, memo = new Map()) {
  if (memo.has(id)) return memo.get(id);
  const pc = F.pieces.get(id);
  if (!pc) throw new Error(`figure piece "${id}" is not in the figure (pieces: ${[...F.pieces.keys()].join(', ')})`);
  const tex = (role, fb) => ctx.tex(matRef(bp, role, fb));
  const o = { joints: F.joints, shade: bp.figure.shade };
  let m;
  if (pc.kind === 'mass' && pc.mirrorOf) m = mirrored(pieceMesh(bp, F, pc.mirrorOf, ctx, memo), `mass ${id}`);
  else if (pc.kind === 'mass') m = massMesh(bp, pc.spec, tex(pc.spec.material, 'suit'), o);
  else if (pc.kind === 'limb') m = limbMesh(bp, F, { shade: o.shade, ...pc.spec }, tex(pc.spec.material, 'suit'));
  else if (pc.kind === 'hand') m = handMesh(pc.spec, tex(pc.spec.material, 'glove'), o);
  else if (pc.kind === 'foot') m = footMesh(pc.spec, tex(pc.spec.material, 'boot'), o);
  else if (pc.kind === 'shell') m = shellMesh(typeof pc.spec.form === 'string' ? [shellForm(bp, pc.spec, tex(pc.spec.material, 'armor'), o)] : [].concat(pc.spec.on).map((h) => pieceMesh(bp, F, h, ctx, memo)), pc.spec, tex(pc.spec.glassOf ? pc.spec.visor?.material ?? 'visor' : pc.spec.material, 'armor'), tex(pc.spec.rim_material ?? pc.spec.material, 'armor'));
  else if (pc.kind === 'lame') { const all = lameMeshes({ ...pc.spec, ...pc.spec.G }, K, tex(pc.spec.material, 'armor')); m = all[pc.spec.q].mesh; m.notes = [`lame ${id}: ${all.length} bands at ${pc.spec.joint}, bound to ${pc.bone}`]; }
  else if (pc.kind === 'attach') m = attachMesh(pc.spec, tex(pc.spec.material, 'strap'));
  else if (pc.kind === 'eye') { const r = Number(pc.spec.r ?? 0.012) * K, c = mul(pc.spec.at, K); m = sweepTube(new Mesh(), tex(pc.spec.material, 'eye'), [add(c, [0, 0, -r * 0.02]), add(c, [0, 0, r * 0.02])], [r, r], [r, r], { sides: pc.spec.sides ?? 8, shade: 'flat', caps: ['round', 'round'], ref: [1, 0, 0] }); m.notes = [`eye ${id}: r ${r4(r / K)} m on ${pc.bone}`]; }
  else {
    const host = pieceMesh(bp, F, pc.spec.on, ctx, memo), out = new Mesh(), notes = [];
    for (const { view, path } of pc.spec.paths) {
      if (isBevelPlate(path)) { const r = wornPlate(host, view, path, { k: K, step: Number(bp.figure.step ?? 0.02), tex: (mat) => tex(mat, 'armor') }); out.add(r.mesh); notes.push(...r.missed); continue; }
      const r = projectLayers(host, view, [{ ...path, op: path.op ?? 'add' }], { k: K, t: 0.012, lift: 0.002, step: Number(bp.figure.step ?? 0.02), tex: (p, role) => tex(role === 'rim' ? 'strap' : p.material, role === 'cut' ? 'strap' : 'armor') });
      out.add(r.mesh); notes.push(...r.missed);
    }
    out.notes = [`worn ${id} on ${pc.spec.on}${notes.length ? `: ${notes.join('; ')}` : ''}`];
    if (notes.length) wornLog.set(id, notes); else wornLog.delete(id);
    m = out;
  }
  const cv = F.carves?.get(id);
  if (cv && !pc.mirrorOf) {
    const notes = [];
    for (const v of ['front', 'side', 'top']) {
      const paths = cv.filter((c) => c.view === v).map((c) => ({ ...c.path, op: c.path.op ?? 'cut' }));
      if (!paths.length) continue;
      const r = applySkinDetail(m, v, paths, { k: K, step: Number(bp.figure.step ?? 0.02), t: 0.004, depthOf: (p) => pathDepth(p) ?? [0, 1], tex: (p, role) => tex(['add', 'slat', 'frame'].includes(role) ? p.material : p.material ?? 'cavity', ['add', 'slat', 'frame'].includes(role) ? 'skin' : 'cavity') });
      const notes0 = m.notes;
      m = r.mesh; m.notes = [...(notes0 || []), ...(r.note ? [r.note] : [])];
      notes.push(...r.missed);
      if (r.placed < paths.length) notes.push(`${paths.length - r.placed} carve path(s) not placed on ${id}`);
    }
    if (notes.length) m.notes = [...(m.notes || []), `carve: ${notes.join('; ')}`];
  }
  memo.set(id, m);
  return m;
}
/**
 * Z2 (C12): the form of a shell that has its own drawing (shells[].form:"<path id>": that id drawn in the front and
 * side views, and in the top view for an angular section): a helmet is then its own shape, not the head's dome.
 */
function shellForm(bp, s, tex, o) {
  const m = massMesh(bp, { id: s.form, sides: s.sides, exp: s.exp, stations: s.stations, section: s.section, shade: 'flat' }, tex, o);
  return s.mirrored ? mirrored(m, `form ${s.form}`) : m;
}
function mirrored(src, what) {
  const m = src.clone().transform([-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
  m.notes = [`${what}: mirror of ${src.notes?.[0] ?? 'its twin'}`];
  return m;
}
/** figure_piece part: {type:"figure_piece", piece:"<id>", blueprint?} (the model's own blueprint when left out). */
export function figure(a, ctx) {
  // with no options: a small default (one 0.5 m limb) so the part type builds like every other
  const bp = a.blueprint === undefined ? DEFAULT_FIGURE : loadBlueprint(a.blueprint, null, ctx.getModel);
  const F = figureOf(bp);
  if (a.piece === undefined && a.blueprint === undefined) a = { ...a, piece: 'limb' };
  if (typeof a.piece !== 'string') throw new Error(`figure part needs piece:"<id>" (pieces: ${[...F.pieces.keys()].join(', ')})`);
  return pieceMesh(bp, F, a.piece, ctx).clone();
}

// ---------- skeleton ----------
/** Skeleton spec (metres) from the joints: one bone per joint (head = the joint), IK per limb chain. */
export function figureSkeleton(F) {
  const bones = {};
  for (const j of F.joints.values()) {
    bones[j.name] = { parent: j.parent, head: j.pos.map(r4) };
    if (j.tail) bones[j.name].tail = j.tail.map(r4);
    if (j.limits) bones[j.name].limits = j.limits;
  }
  // leaves without a tail: continue the parent direction by a tenth of a metre
  for (const j of F.joints.values()) {
    const kids = [...F.joints.values()].filter((c) => c.parent === j.name);
    if (kids.length || j.tail) continue;
    const p = j.parent ? F.joints.get(j.parent).pos : add(j.pos, [0, -0.1, 0]);
    const d = nrm(sub(j.pos, p));
    bones[j.name].tail = add(j.pos, mul(len(d) ? d : [0, 1, 0], 0.1)).map(r4);
  }
  const ik = {};
  const ys = [...F.joints.values()].filter((j) => j.from === 'drawn').map((j) => j.pos[1]);
  const midY = (Math.min(...ys) + Math.max(...ys)) / 2;
  for (const l of F.limbs) {
    if (l.ik === false || l.chain.length < 3) continue;
    let ok = true;
    for (let k = 1; k < l.chain.length; k++) if (F.joints.get(l.chain[k]).parent !== l.chain[k - 1]) ok = false;
    if (!ok) continue;
    const P = l.chain.map((n) => F.joints.get(n).pos);
    const a = P[0], c = P[P.length - 1], mid = P[Math.floor(P.length / 2)];
    const dir = nrm(sub(c, a));
    let pole = sub(sub(mid, a), mul(dir, dot(sub(mid, a), dir)));
    // a straight chain: the middle joint's pole, else knees forward for chains starting low, elbows back for high ones
    pole = len(pole) > 1e-4 ? nrm(pole) : F.joints.get(l.chain[1]).pole ?? (P[0][1] < midY ? [0, 0, 1] : [0, 0, -1]);
    ik[l.id] = { bones: l.chain.slice(), pole: pole.map(r4) };
  }
  // O2: hard attachments are sockets too (a game mounts its own item there)
  const sockets = {};
  for (const pc of F.pieces.values()) if (pc.kind === 'attach') sockets[pc.id] = { bone: pc.bone, at: pc.spec.at.map(r4) };
  return { bones, ik, ...(Object.keys(sockets).length ? { sockets } : {}) };
}

/**
 * Z2 (C6): what a figure's drawing says beyond its view paths, as outlines in one view (metres): the limbs (joint
 * chains with their radii and bulk), hands, feet, lames, attachments, and the mirrored twins of _l paths. compare
 * adds them to the drawing's silhouette, so a figure is scored against its whole drawing and not only its masses.
 */
export function figureViewLoops(bp, view) {
  if (!bp || !bp.figure || !VIEW_AXES[view]) return [];
  const F = normFigure(bp), ax = VIEW_AXES[view], out = [];
  const pr = (p) => [p[ax.u], p[ax.v]];
  const blob = (c, ru, rv = ru) => { if (ru > 1e-5 && rv > 1e-5) out.push({ P: Array.from({ length: 12 }, (_, i) => [c[0] + ru * Math.cos((i * Math.PI) / 6), c[1] + rv * Math.sin((i * Math.PI) / 6)]), H: [] }); };
  const seg = (a, ra, b, rb) => {
    const d = [b[0] - a[0], b[1] - a[1]], l = Math.hypot(d[0], d[1]);
    if (l < 1e-6) return;
    const n = [-d[1] / l, d[0] / l];
    out.push({ P: [[a[0] + n[0] * ra, a[1] + n[1] * ra], [a[0] - n[0] * ra, a[1] - n[1] * ra], [b[0] - n[0] * rb, b[1] - n[1] * rb], [b[0] + n[0] * rb, b[1] + n[1] * rb]], H: [] });
  };
  const chain = (C, R) => { for (let i = 0; i < C.length; i++) { blob(C[i], R[i]); if (i) seg(C[i - 1], R[i - 1], C[i], R[i]); } };
  for (const l of F.limbs) {
    const P = l.chain.map((n) => F.joints.get(n).pos), { W, D } = limbRadii(bp, F, l);
    const line = limbLine(P, W, D, Number(l.blend ?? 1), Math.max(1, Math.round(l.segments ?? 2)));
    if (l.bulk !== undefined) bulkProfile(line, l);
    const R = view === 'front' ? line.W : view === 'side' ? line.D : line.W.map((w, i) => Math.max(w, line.D[i]));
    chain(line.C.map((c) => pr(mul(c, 1 / K))), R.map((r) => r / K));
  }
  for (const h of F.hands) {
    const a = pr(h.wrist), b = pr(add(h.wrist, mul(h.f, h.L))), d = [b[0] - a[0], b[1] - a[1]], l = Math.hypot(d[0], d[1]);
    const n = l > 1e-6 ? [-d[1] / l, d[0] / l] : [1, 0], rd2 = pr(h.rd), p2 = pr(h.p);
    const half = Math.max(0.5 * h.W * Math.abs(rd2[0] * n[0] + rd2[1] * n[1]) + 0.5 * h.T * Math.abs(p2[0] * n[0] + p2[1] * n[1]), 0.4 * h.T);
    if (l > 1e-6) { seg(a, half, b, half * 0.8); blob(a, half); } else blob(a, 0.5 * h.W, 0.5 * h.T);
  }
  for (const ft of F.feet) {
    const lat = nrm(cross([0, 1, 0], ft.d));
    const C = [-0.22, 0.3, 0.8].map((s, i) => add(add([ft.ankle[0], ft.ground, ft.ankle[2]], mul(ft.d, s * ft.L)), [0, ([0.75, 0.7, 0.28][i] * ft.H) / 2, 0]));
    const hk = [0.75, 0.7, 0.28], wk = [0.7, 0.95, 0.8];
    const latU = Math.abs(pr(lat)[0]);
    C.forEach((c, i) => blob(pr(c), Math.max((wk[i] * ft.W) / 2 * latU, 0.02), (hk[i] * ft.H) / 2));
    for (let i = 1; i < C.length; i++) seg(pr(C[i - 1]), (hk[i - 1] * ft.H) / 2, pr(C[i]), (hk[i] * ft.H) / 2);
  }
  for (const pc of F.pieces.values()) {
    if (pc.kind === 'attach') { const s = pc.spec.size ?? [0.08, 0.1, 0.04], c = pr(pc.spec.at), hu = s[ax.u] / 2, hv = s[ax.v] / 2; out.push({ P: [[c[0] - hu, c[1] - hv], [c[0] + hu, c[1] - hv], [c[0] + hu, c[1] + hv], [c[0] - hu, c[1] + hv]], H: [] }); }
    else if (pc.kind === 'lame' && pc.spec.q === 0) { const G = pc.spec.G; blob(pr(G.J), G.r + Number(pc.spec.gap ?? 0.004) + Number(pc.spec.t ?? 0.006) + Number(pc.spec.grow ?? 0)); }
    else if (pc.kind === 'worn' && pc.spec.mirrorOf) { for (const { view: v, path } of pc.spec.paths) if (v === view) out.push({ P: loopPoints(path.pts, path.id), H: [] }); }
    else if (pc.kind === 'mass' && pc.mirrorOf && view !== 'side') { const L = viewLoop(bp, view, pc.mirrorOf); if (L) out.push({ P: L.map((q) => (view === 'front' ? [-q[0], q[1]] : [q[0], -q[1]])), H: [] }); }
  }
  // a worn path with mirror:true is on both faces: nothing to add in its own view
  return out;
}

/** Joints (and pieces) of a figure for a reply: counts and generated names. */
export function figureSummary(F) {
  const kinds = {};
  for (const p of F.pieces.values()) kinds[p.kind] = (kinds[p.kind] || 0) + 1;
  return { joints: F.joints.size, drawn: [...F.joints.values()].filter((j) => j.from === 'drawn').length, pieces: kinds };
}
export { K as FIGURE_K };

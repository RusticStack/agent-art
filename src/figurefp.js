// First-person arms from a figure (O2): figure {name, fp:{out, weapon?, ..}} copies the arm pieces of a built figure
// (the IK chains that end at its hands, the hand and finger joints, the joints up to the chains' common root, and the
// worn parts on them) into a new model in the art_fp eye space: eye at the origin, -Z forward, +Y up, +X right,
// metres. The pieces stay figure_piece parts (same drawing, same look), turned 180 degrees about Y and moved so the
// eye lands on the origin; the skeleton is the same bones in that space. With a weapon, the weapon is placed like
// art_fp places a gun (its grip at a handling station: hip / ads-like / low ..., eye-space cm table), and both hands
// close on its grip and support sockets with the arm IK (pose "hold").
import { modelDefs } from './modelstore.js'; // not from modelops.js: that import made a cycle (X5)
import { normFigure, figureSkeleton } from './model/figure.js';
import { isSmooth, unitsPerMetre } from './model/style.js';
import { STATIONS } from './fpclips.js';
import { ypr, mm, mv } from './fp.js';

const r4 = (v) => Math.round(v * 1e4) / 1e4;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const nrm = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const vec3 = (v, where) => { if (!Array.isArray(v) || v.length !== 3 || !v.map(Number).every(fin)) throw new Error(`${where} must be [x, y, z]`); return v.map(Number); };
const FIG = 'fig:';
const RIGID = new Set(['worn', 'shell', 'attach', 'lame', 'eye']);
/** Figure space -> eye space: a half turn about Y (the figure faces +Z, the view looks down -Z). */
const turn = (v) => [-v[0], v[1], -v[2]];

/** Frame stored on the copied blueprint (figure.view_frame) so poses and grips map hand frames into eye space. */
export function viewFrame(bp) {
  const f = bp?.figure?.view_frame;
  if (!f || !Array.isArray(f.eye)) return null;
  const E = f.eye;
  return { E, pos: (p) => turn(sub(p, E)), dir: (v) => turn(v) };
}
/** A hand spec (figure space) carried into the view frame. */
export function handInFrame(h, fr) {
  if (!fr) return h;
  const P = fr.pos, D = fr.dir;
  const fg = (g) => ({ ...g, tip: P(g.tip) });
  return { ...h, wrist: P(h.wrist), knuckle: P(h.knuckle), f: D(h.f), p: D(h.p), rd: D(h.rd), fingers: h.fingers.map(fg), thumb: fg(h.thumb) };
}

/** The eye point of a figure (metres, figure space): fp.eye joint | [x,y,z]; default joint "eye", else ahead of "head". */
function eyeOf(F, eye) {
  if (Array.isArray(eye)) return vec3(eye, 'fp.eye');
  if (typeof eye === 'string') { if (!F.joints.has(eye)) throw new Error(`fp.eye: "${eye}" is not a joint (give a joint or [x,y,z] metres)`); return F.joints.get(eye).pos; }
  if (F.joints.has('eye')) return F.joints.get('eye').pos;
  const h = F.joints.get('head');
  if (h) { const top = h.tail ?? add(h.pos, [0, 0.16, 0]); return [h.pos[0], h.pos[1] + 0.45 * (top[1] - h.pos[1]), h.pos[2] + 0.08]; }
  const top = [...F.joints.values()].filter((j) => j.from === 'drawn').sort((a, b) => b.pos[1] - a.pos[1])[0];
  return add(top.pos, [0, 0, 0.08]);
}

/** Joints to keep: each hand's arm chain + finger joints + the path from the chain roots up to their common root. */
function armJoints(F, hands) {
  const keep = new Set(), roots = [], chains = [];
  for (const h of hands) {
    const limb = F.limbs.find((l) => l.chain[l.chain.length - 1] === h.joint);
    if (!limb) throw new Error(`fp: no limb chain ends at the wrist ${h.joint} of ${h.id} (a limb {chain:[shoulder, elbow, ${h.joint}]})`);
    chains.push(limb.id);
    limb.chain.forEach((n) => keep.add(n));
    roots.push(limb.chain[0]);
    for (const j of F.joints.values()) if (j.from === `hand ${h.id}`) keep.add(j.name);
  }
  const up = (n) => { const out = []; for (let q = n; q; q = F.joints.get(q).parent) out.push(q); return out; };
  const paths = roots.map(up);
  // the common root: the first ancestor of the first chain root that every other root also has
  let root = roots[0];
  if (roots.length > 1) root = paths[0].find((n) => paths.every((p) => p.includes(n))) ?? roots[0];
  for (const p of paths) for (const n of p) { keep.add(n); if (n === root) break; }
  return { keep, root, chains };
}

/** Sockets of the weapon (model space, metres) and where its grip goes. */
function weaponSockets(def) {
  const s = def.sockets || def.skeleton?.sockets || {};
  return Object.fromEntries(Object.entries(s).filter(([, v]) => v && Array.isArray(v.at ?? v)).map(([k, v]) => [k, (v.at ?? v).map(Number)]));
}
const pick = (S, names) => names.find((n) => S[n]);
/** Rotation matrix (rows) -> part rotate [x,y,z] degrees about the fixed axes X, then Y, then Z (R = Rz Ry Rx). */
function eulerXYZ(M) {
  const b = Math.asin(Math.max(-1, Math.min(1, -M[2][0])));
  const a = Math.atan2(M[2][1], M[2][2]), c = Math.atan2(M[1][0], M[0][0]);
  return [a, b, c].map((x) => r4((x * 180) / Math.PI));
}

/**
 * figure {name, fp:{out, weapon?, station?:"hip", at?:[x,y,z] (grip point, eye space m), rot?:[yaw,pitch,roll] deg,
 * forward?:"+z"|"-z", hands?:{trigger, support}, grips?:{trigger?:{socket, axis?, palm?, r?}, support?:{..}},
 * eye?, pieces?, pose?:"hold", weapon_part?:true}}
 */
export function figureFp(engine, a) {
  const o = a.fp === true ? {} : a.fp;
  if (!o || typeof o !== 'object') throw new Error('fp must be {out:"<new model>", weapon?:"<model>", station?:"hip"}');
  const out = o.out ?? `${a.name}_fp`;
  if (!/^[\w.-]{1,64}$/.test(out)) throw new Error('fp.out must be a model name (letters, digits, _ . -)');
  if (out === a.name) throw new Error('fp.out must differ from the figure model (the arms are a new model)');
  const defs = modelDefs(engine), src = defs.get(a.name);
  if (!src?.blueprint?.figure) throw new Error(`model "${a.name}" has no blueprint.figure (draw the turnaround sheet first)`);
  if (!src.skeleton) throw new Error(`model "${a.name}" is not built yet: figure {name:"${a.name}"} first, then figure {name, fp:{..}}`);
  const bp = JSON.parse(JSON.stringify(src.blueprint));
  delete bp.figure.view_frame;
  const F = normFigure(bp);
  const handsAll = [...F.pieces.values()].filter((p) => p.kind === 'hand').map((p) => p.spec);
  if (!handsAll.length) throw new Error('fp: the figure has no hands (figure.hands:[{id, joint:"<wrist>"}])');
  const E = eyeOf(F, o.eye);
  // trigger hand = the one that ends up on the right of the view (+x after the turn = -x on the figure)
  const byX = handsAll.slice().sort((p, q) => p.wrist[0] - q.wrist[0]);
  const trigger = o.hands?.trigger ?? byX[0].id, support = o.hands?.support ?? (byX.length > 1 ? byX[byX.length - 1].id : null);
  for (const h of [trigger, support]) if (h && !handsAll.some((x) => x.id === h)) throw new Error(`fp.hands: "${h}" is not a figure hand (${handsAll.map((x) => x.id).join(', ')})`);
  const hands = handsAll.filter((h) => h.id === trigger || h.id === support);
  const { keep, root, chains } = armJoints(F, hands);
  // pieces: limbs inside the kept joints, the hands, worn / shell / attachments bound to kept joints (not the root)
  let ids;
  if (o.pieces !== undefined) {
    ids = [].concat(o.pieces);
    for (const id of ids) if (!F.pieces.has(id)) throw new Error(`fp.pieces: "${id}" is not a figure piece`);
  } else {
    ids = [];
    const kept = new Set();
    for (const pc of F.pieces.values()) {
      const ok = pc.kind === 'limb' ? pc.spec.chain.every((n) => keep.has(n))
        : pc.kind === 'hand' ? hands.some((h) => h.id === pc.id)
          : pc.kind === 'mass' || pc.kind === 'foot' ? false
            : pc.bone && keep.has(pc.bone) && pc.bone !== root;
      if (ok) { ids.push(pc.id); kept.add(pc.id); }
    }
    // worn and shells only when what they lie on is kept too
    ids = ids.filter((id) => { const pc = F.pieces.get(id); const on = pc.kind === 'worn' ? [pc.spec.on] : pc.kind === 'shell' ? [].concat(pc.spec.on) : []; return on.every((x) => kept.has(x)); });
  }
  const at0 = turn(E).map((v) => -v); // R(p - E) = R p - R E
  const parts = ids.map((id) => { const pc = F.pieces.get(id); return { type: 'figure_piece', piece: id, id: `${FIG}${id}`, rotate: [0, 180, 0], at: at0.map(r4), ...(RIGID.has(pc.kind) || pc.spec.rigid ? { bone: keep.has(pc.bone) ? pc.bone : root } : {}) }; });
  // skeleton: the kept bones in eye space
  const sk = figureSkeleton(F);
  const bones = {};
  for (const [n, b] of Object.entries(sk.bones)) if (keep.has(n)) bones[n] = { ...b, parent: n === root ? null : b.parent, head: turn(sub(b.head, E)).map(r4), ...(b.tail ? { tail: turn(sub(b.tail, E)).map(r4) } : {}) };
  const ik = Object.fromEntries(Object.entries(sk.ik).filter(([c, v]) => v.bones.every((n) => keep.has(n))).map(([c, v]) => [c, { ...v, pole: turn(v.pole).map(r4) }]));
  // Z2 (C7): elbows hang down and out when the hands come up to a weapon (the rest pose's bend direction lifted an
  // elbow into the view). fp.elbows:"rest" keeps the drawn bend; [x,y,z] sets the direction (eye space, mirrored in x).
  const elbows = o.elbows ?? 'down';
  if (elbows !== 'rest') {
    const dir = Array.isArray(elbows) ? vec3(elbows, 'fp.elbows') : elbows === 'down' ? [0.55, -1, 0.15] : null;
    if (!dir) throw new Error('fp.elbows must be "down" (the default), "rest" (the drawn bend) or [x, y, z] (eye space; x is mirrored for the left arm)');
    for (const c of chains) if (ik[c]) { const side = (bones[ik[c].bones[0]]?.head[0] ?? 0) < 0 ? -1 : 1; ik[c] = { ...ik[c], pole: nrm([Math.abs(dir[0]) * side, dir[1], dir[2]]).map(r4) }; }
  }
  // the weapon: placed like art_fp places a gun (grip at a station), hands on its sockets
  const report = { model: out, from: a.name, eye_m: E.map(r4), root, chains, pieces: ids };
  const grips = [];
  let weaponPart = null;
  if (o.weapon !== undefined) {
    const wdef = defs.get(o.weapon);
    if (!wdef) throw new Error(`fp.weapon: no model "${o.weapon}"`);
    // Z2 (C7): a pixel-style weapon (an art_fp kit gun in centimetres, any faceted pixel model) is held too: its
    // sockets are read through its own scale into metres, and the model part nests through metres the same way
    const wk = isSmooth(wdef) ? 1 : 1 / unitsPerMetre(wdef);
    const S = Object.fromEntries(Object.entries(weaponSockets(wdef)).map(([n, p]) => [n, p.map((v) => v * wk)]));
    if (wk !== 1) report.weapon_units = `${o.weapon} is a pixel-style model (${unitsPerMetre(wdef)} units per metre): sockets and size read through that scale`;
    const gTrig = o.grips?.trigger ?? {}, gSup = o.grips?.support ?? {};
    const sT = gTrig.socket ?? pick(S, ['grip_r', 'grip', 'trigger', 'grip_main']);
    const sS = gSup.socket ?? pick(S, ['grip_l', 'support', 'foregrip', 'grip_support', 'handguard']);
    if (!sT || !S[sT]) throw new Error(`fp.weapon "${o.weapon}" has no trigger grip socket (sockets: ${Object.keys(S).join(', ') || 'none'}); add sockets:{grip:{at:[x,y,z]}} or give fp.grips.trigger.socket`);
    const fwd = o.forward ?? (wdef.blueprint ? '+z' : '-z');
    if (!['+z', '-z'].includes(fwd)) throw new Error('fp.forward must be "+z" (blueprint weapons: the muzzle toward +z) or "-z" (art_fp gun space)');
    const toGun = (p) => (fwd === '+z' ? turn(sub(p, S[sT])) : sub(p, S[sT])); // gun space: grip at 0, muzzle -z, metres
    const cls = wdef.fp?.class;
    const kind = o.kind ?? (cls === 'pistol' ? 'pistol' : 'long');
    if (!STATIONS[kind]) throw new Error('fp.kind must be "long" or "pistol"');
    const st = o.station ?? 'hip';
    if (o.at === undefined && !STATIONS[kind][st]) throw new Error(`fp.station must be one of ${Object.keys(STATIONS[kind]).join(', ')} (or give at:[x,y,z] metres + rot:[yaw,pitch,roll])`);
    const P = o.at !== undefined ? vec3(o.at, 'fp.at') : STATIONS[kind][st].P.map((v) => v / 100);
    const rot = o.rot !== undefined ? vec3(o.rot, 'fp.rot') : STATIONS[kind][st].r;
    const Mg = ypr(rot[0], rot[1], rot[2]);
    const view = (g) => add(mv(Mg, g), P), vdir = (d) => nrm(mv(Mg, d));
    // the weapon model part: model -> gun (turn when +z, minus grip) -> view
    const T = fwd === '+z' ? [[-1, 0, 0], [0, 1, 0], [0, 0, -1]] : [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const M = mm(Mg, T);
    const wAt = sub(P, mv(M, S[sT]));
    if (o.weapon_part !== false) { weaponPart = { type: 'model', model: o.weapon, id: 'fp:weapon', rotate: eulerXYZ(M), at: wAt.map(r4), bone: root }; parts.push(weaponPart); }
    // grip bars (gun space): trigger grip raked up and forward, thumb up; support bar along the barrel, thumb forward
    const gTrigAxis = gTrig.axis ? vec3(gTrig.axis, 'fp.grips.trigger.axis') : [0, 1, -0.3];
    const gTrigPalm = gTrig.palm ? vec3(gTrig.palm, 'fp.grips.trigger.palm') : [-1, 0, 0];
    grips.push({ hand: trigger, at: view(toGun(S[sT])).map(r4), axis: vdir(gTrigAxis).map(r4), palm: vdir(gTrigPalm).map(r4), r: gTrig.r ?? 0.016, curl: gTrig.curl ?? 1 });
    if (support && sS && S[sS]) {
      const sAxis = gSup.axis ? vec3(gSup.axis, 'fp.grips.support.axis') : [0, 0, -1];
      const sPalm = gSup.palm ? vec3(gSup.palm, 'fp.grips.support.palm') : [0.45, 1, 0];
      grips.push({ hand: support, at: view(toGun(S[sS])).map(r4), axis: vdir(sAxis).map(r4), palm: vdir(sPalm).map(r4), r: gSup.r ?? 0.022, curl: gSup.curl ?? 0.9 });
    } else if (support) report.support_note = `no support socket on ${o.weapon} (grip_l / support / foregrip): the ${support} hand stays at rest`;
    report.weapon = { model: o.weapon, forward: fwd, station: o.at !== undefined ? 'custom' : `${kind}.${st}`, grip_at_m: P.map(r4), rot_deg: rot, sockets: { trigger: sT, ...(sS && S[sS] ? { support: sS } : {}) } };
  }
  // write the arms model (the copied blueprint carries the eye frame for later poses and grips)
  bp.figure.view_frame = { eye: E.map(r4), turn: 180 };
  const existed = defs.get(out);
  if (existed && !existed.blueprint?.figure?.view_frame && o.overwrite !== true) throw new Error(`model "${out}" exists and is not fp arms; pick another fp.out or overwrite:true`);
  if (existed) engine.run('model_delete', { name: out });
  engine.run('model_create', { name: out, style: 'smooth', class: 'character', normals: 'flat', unwrap: false, parts, blueprint: bp });
  const skr = engine.run('model_skeleton', { name: out, skeleton: { bones, ik, sockets: { eye: { bone: root, at: [0, 0, 0] } } } });
  const deform = parts.filter((p) => p.bone === undefined).map((p) => p.id);
  const sr = engine.run('model_skin', { name: out, skin: { method: 'heat', smooth: 2, parts: deform } });
  report.bones = skr.skeleton.bones;
  report.ik = Object.keys(ik);
  report.skin = { unweighted: sr.weights.unweighted, rigid_parts: parts.length - deform.length };
  if (grips.length) {
    const pose = o.pose ?? 'hold';
    const pr = engine.run('model_pose', { name: out, pose, grip: grips, views: ['front', 'side'] });
    report.pose = pose;
    report.grips = pr.grips;
    report.image = pr.image;
    const far = pr.grips.filter((g) => g.wrist_miss_m > 0.02);
    if (far.length) report.reach_note = `${far.map((g) => `${g.hand} ${g.wrist_miss_m} m short`).join(', ')}: the arm cannot reach that socket; move the weapon (fp.at / station) or lengthen the arm`;
  }
  report.info = engine.run('model_info', { name: out }).size_m;
  report.next = `preview {name:"${out}", pose:"${report.pose ?? 'rest'}"}; export {name:"${out}"} (eye space, metres: the same frame as art_fp); animate {name:"${out}", clip, keys, lock:[{hand, t:[t0,t1]}]}`;
  return report;
}

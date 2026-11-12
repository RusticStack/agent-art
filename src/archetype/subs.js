// Sub-assemblies (A1): an archetype used as the option of a slot of another (a power cell in a handheld,
// a magazine in a weapon). The slot option says {sub:{archetype, socket, drive(P, X) -> sub params}};
// the host's layout returns sockets {<name>: {at, look, up, accepts}}, the sub archetype a plug {type,
// anchor, look, up}. The plug's type must be what the socket accepts. The sub is placed so its plug sits
// on the socket: its look turned to face into the host (against the socket's look) and its up along the
// socket's up (look and up are unit vectors at right angles).
//
// After placement the sub's boxes and anchors join the host layout as "<slot>.<name>" in the host frame,
// so the host's constraints can measure across the boundary (the fingers clear the real cell body; the
// magazine fits its well). The design pipeline (design.js) solves the host with the sub's numbers fixed
// to what its own seed drew and the host drives, then solves the sub's own constraints.
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const neg = (a) => a.map((v) => -v);
const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };

/** 3x3 rotation taking the plug frame (look, up) onto the socket frame (-look, up). */
export function plugFrame(plug, socket) {
  const ls = unit(plug.look), us = unit(plug.up), lp = neg(unit(socket.look)), up = unit(socket.up);
  const Fs = [ls, us, cross(ls, us)], Fp = [lp, up, cross(lp, up)];
  // R = Fp * Fs^T (columns of Fs map to columns of Fp)
  const R = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) R[r][c] += Fp[k][r] * Fs[k][c];
  return R;
}
const apply = (M, p) => [0, 1, 2].map((r) => M[r][0] * p[0] + M[r][1] * p[1] + M[r][2] * p[2]);
const boxOf = (R, at, B) => {
  const xs = [B.min[0], B.max[0]], ys = [B.min[1], B.max[1]], zs = [B.min[2], B.max[2]];
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const x of xs) for (const y of ys) for (const z of zs) { const p = apply(R, [x, y, z]); for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k] + at[k]); max[k] = Math.max(max[k], p[k] + at[k]); } }
  return { min, max };
};

/** The active sub slots of resolved choices: [{slot, option, spec}] (spec = the option's sub). */
export function subSlots(A, ch) {
  const out = [];
  for (const [s, S] of Object.entries(A.slots)) {
    const o = ch[s];
    if (typeof o === 'string' && S.options[o]?.sub) out.push({ slot: s, option: o, spec: S.options[o].sub });
  }
  return out;
}

/**
 * Place the subs on a host layout X (mutates and returns X): state = {<slot>: {A, ch, P}} (the sub's
 * resolved choices and numbers; the driven numbers are filled in here from the host).
 */
export function placeSubs(A, P, ch, X, state, getArchetype) {
  X.subs = {};
  for (const { slot, spec } of subSlots(A, ch)) {
    const st = state?.[slot];
    if (!st) continue;
    const B = st.A ?? getArchetype(spec.archetype);
    const socket = X.sockets?.[spec.socket];
    if (!socket) throw new Error(`archetype ${A.id}: slot ${slot} option "${ch[slot]}" plugs into socket "${spec.socket}", which the layout does not return (layout sockets: ${Object.keys(X.sockets || {}).join(', ') || 'none'})`);
    if (socket.accepts !== B.plug.type) throw new Error(`archetype ${A.id}: socket "${spec.socket}" accepts "${socket.accepts}", but ${B.id}'s plug is of type "${B.plug.type}"`);
    const driven = spec.drive ? spec.drive(P, X) : {};
    const SP = { ...st.P };
    for (const [k, v] of Object.entries(driven)) { const r = B.params[k]; if (r) SP[k] = Math.max(r.min, Math.min(r.max, v)); }
    const SL = B.layout(SP, st.ch);
    SL.plugged = true;
    const plugAt = SL.anchors?.[B.plug.anchor];
    if (!plugAt) throw new Error(`archetype ${B.id}: plug anchor "${B.plug.anchor}" is not in its layout`);
    const R = plugFrame(B.plug, socket), rp = apply(R, plugAt), at = [0, 1, 2].map((k) => socket.at[k] - rp[k]);
    X.boxes = X.boxes || {}; X.anchors = X.anchors || {};
    for (const [k, b] of Object.entries(SL.boxes || {})) X.boxes[`${slot}.${k}`] = boxOf(R, at, b);
    for (const [k, p] of Object.entries(SL.anchors || {})) X.anchors[`${slot}.${k}`] = apply(R, p).map((v, i) => v + at[i]);
    X.subs[slot] = { A: B, ch: st.ch, P: SP, L: SL, at, R, socket, box: Object.values(SL.boxes || {}).map((b) => boxOf(R, at, b)).reduce((u, b) => (u ? { min: u.min.map((v, k) => Math.min(v, b.min[k])), max: u.max.map((v, k) => Math.max(v, b.max[k])) } : b), null), driven: Object.keys(driven).filter((k) => B.params[k]) };
  }
  return X;
}

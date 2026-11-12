// @ts-check
// Faceted 3D effects at runtime (package F1): smoke, dust and explosion puffs made of chunky low-poly polyhedra,
// glowing exhaust cones, engine trail streaks, a star-burst muzzle flash, sparks, tracers, shield ripples, debris and
// embers. One InstancedMesh per effect (two for an effect with a hot core: a glowing and a lit one), positions from
// the shared simulation ('./fxsim.js', the same numbers as Agent Art's `fx` model part), no allocation per frame.
//
// Optional and separate: import it from '@rusticstack/agent-art-three/fx'.
//   const smoke = createFX(scene, { kind: 'smoke', path: [[0, 0, 0], [0, 4, 30]] });   // metres, seconds
//   const ship = attachFX(asset.scene, { engine: { kind: 'exhaust' }, muzzle: { kind: 'flash', loop: true } });   // by socket name
//   const fromFile = createFXFromModel(asset.scene);       // the fx parts the model was exported with
//   each frame: smoke.update(clock.getElapsedTime()); ship.update(t);
//   smoke.dispose();
import { AdditiveBlending, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, InstancedMesh, Matrix4, MeshBasicMaterial, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { findSockets } from './sockets.js';
import { FX_STRIDE, fxInstances, fxShapeTriangles, resolveFX } from './fxsim.js';

export { FX_KINDS, FX_KIND_NAMES, resolveFX, fxInstances } from './fxsim.js';

/**
 * @typedef {object} FXControl
 * @property {(seconds: number) => number} update Set the effect's clock (seconds since it started); returns the live pieces.
 * @property {(seconds?: number) => void} restart A one-shot effect (flash, sparks, explosion) starts again at this clock time (default: the last update's).
 * @property {Group} group Holds the meshes (added to the parent).
 * @property {InstancedMesh} mesh The lit (or additive) pieces.
 * @property {InstancedMesh | null} glow The glowing hot pieces of a solid effect with hot colours (explosion, smoke).
 * @property {import('./fxsim.js').FxResolved} spec The resolved parameters.
 * @property {() => void} dispose Remove and free it.
 */
/**
 * @typedef {object} FXSet
 * @property {FXControl[]} effects
 * @property {string[]} missing Socket names that were not found.
 * @property {(seconds: number) => void} update
 * @property {() => void} dispose
 */

/** A BufferGeometry of an fx shape (flat normals). @param {import('./fxsim.js').FxShape} shape @param {number} seed */
export function fxGeometry(shape, seed = 1) {
  const t = fxShapeTriangles(shape, seed), g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(t.positions, 3));
  g.setAttribute('normal', new Float32BufferAttribute(t.normals, 3));
  return g;
}

/**
 * One effect under parent (its `at` and `dir` are in the parent's space).
 * @param {import('three').Object3D} parent
 * @param {import('./fxsim.js').FxSpec} spec
 * @param {{ intensity?: number, unit?: number }} [opts] intensity scales the glow of additive and hot pieces (default 1.6, so bloom catches them); unit = parent units per metre (default 1).
 * @returns {FXControl}
 */
export function createFX(parent, spec, opts = {}) {
  const fx = resolveFX(spec, opts.unit ?? 1);
  const add = fx.blend === 'additive', hotSplit = !add && fx.hot > 0, gain = opts.intensity ?? 1.6;
  const soft = add ? 0 : Math.max(0, Math.min(1, Number(/** @type {any} */ (spec).soft === true ? 0.6 : /** @type {any} */ (spec).soft) || 0));
  const geo = fxGeometry(fx.shape, fx.seed);
  const mat = add
    ? new MeshBasicMaterial({ blending: AdditiveBlending, transparent: true, depthWrite: false, side: DoubleSide, toneMapped: false })
    : new MeshStandardMaterial({ flatShading: true, roughness: 0.92, metalness: 0, ...(soft > 0 ? { transparent: true, opacity: 1 - 0.35 * soft, depthWrite: false } : {}) });
  const mesh = new InstancedMesh(geo, mat, fx.count);
  // soft:0..1 (solid pieces): a faded core plus a fainter, larger shell per piece, so the edge of a puff is soft
  const shellMat = soft > 0 ? new MeshStandardMaterial({ flatShading: true, roughness: 0.95, metalness: 0, transparent: true, opacity: 0.3 * soft, depthWrite: false }) : null;
  const shell = shellMat ? new InstancedMesh(geo, shellMat, fx.count) : null;
  if (shell) { shell.name = `fx_${fx.kind}_soft`; shell.frustumCulled = false; }
  mesh.name = `fx_${fx.kind}`;
  mesh.frustumCulled = false;
  const glowMat = hotSplit ? new MeshBasicMaterial({ toneMapped: false }) : null;
  const glow = glowMat ? new InstancedMesh(geo, glowMat, fx.count) : null;
  if (glow) { glow.name = `fx_${fx.kind}_hot`; glow.frustumCulled = false; }
  const group = new Group();
  group.name = `fx_${fx.kind}`;
  group.userData.aaFX = true;
  group.add(mesh);
  if (glow) group.add(glow);
  if (shell) group.add(shell);
  parent.add(group);
  // per-frame scratch, made once
  const buf = new Float32Array(fx.count * FX_STRIDE), m4 = new Matrix4(), p = new Vector3(), s = new Vector3(), q = new Quaternion(), c = new Color();
  for (let i = 0; i < fx.count; i++) { mesh.setColorAt(i, c.setRGB(0, 0, 0)); glow?.setColorAt(i, c); shell?.setColorAt(i, c); }
  let start = 0, last = 0;
  /** @param {number} t */
  const update = (t) => {
    if (!Number.isFinite(t)) return mesh.count + (glow ? glow.count : 0);
    last = t;
    fxInstances(fx, Math.max(0, t - start), buf);
    let a = 0, b = 0, d = 0;
    for (let i = 0; i < fx.count; i++) {
      const o = i * FX_STRIDE, al = buf[o + 13];
      if (!(buf[o + 3] > 0 && buf[o + 5] > 0) || al < 0.02) continue;
      m4.compose(p.set(buf[o], buf[o + 1], buf[o + 2]), q.set(buf[o + 6], buf[o + 7], buf[o + 8], buf[o + 9]), s.set(buf[o + 3], buf[o + 4], buf[o + 5]));
      // a hot piece glows: the first half of the ramp while the life is inside `hot`
      const isHot = hotSplit && glow && (t - start) >= 0 && fxHotAt(buf, o, fx);
      const k = add ? al * gain : isHot ? gain : 1;
      c.setRGB(buf[o + 10] * k, buf[o + 11] * k, buf[o + 12] * k);
      if (isHot && glow) { glow.setMatrixAt(b, m4); glow.setColorAt(b, c); b++; } else {
        mesh.setMatrixAt(a, m4); mesh.setColorAt(a, c); a++;
        if (shell) { m4.compose(p, q, s.multiplyScalar(1 + 0.35 * soft)); shell.setMatrixAt(d, m4); shell.setColorAt(d, c); d++; }
      }
    }
    mesh.count = a; mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    if (glow) { glow.count = b; glow.instanceMatrix.needsUpdate = true; if (glow.instanceColor) glow.instanceColor.needsUpdate = true; }
    if (shell) { shell.count = d; shell.instanceMatrix.needsUpdate = true; if (shell.instanceColor) shell.instanceColor.needsUpdate = true; }
    return a + b;
  };
  update(fx.t);
  return {
    update, group, mesh, glow, spec: fx,
    restart(seconds) { start = seconds ?? last; update(start); },
    dispose() { group.removeFromParent(); geo.dispose(); mat.dispose(); glowMat?.dispose(); shellMat?.dispose(); mesh.dispose(); glow?.dispose(); shell?.dispose(); },
  };
}

/** Is the piece at o still in the hot part of its life: its colour is nearer the hot half of the ramp. */
function fxHotAt(/** @type {Float32Array} */ buf, /** @type {number} */ o, /** @type {import('./fxsim.js').FxResolved} */ fx) {
  let best = Infinity, stop = 0;
  for (let k = 0; k < fx.ramp.length; k++) { const r = fx.ramp[k], d = (r[0] - buf[o + 10]) ** 2 + (r[1] - buf[o + 11]) ** 2 + (r[2] - buf[o + 12]) ** 2; if (d < best) { best = d; stop = k; } }
  return stop < fx.ramp.length / 2;
}

/** A child of node that cancels the node's world scale, so the effect is in metres there. @param {import('three').Object3D} node */
function metricMount(node) {
  node.updateWorldMatrix(true, false);
  const ws = node.getWorldScale(new Vector3()), mount = new Group();
  mount.name = 'fx_mount';
  mount.scale.set(1 / (ws.x || 1), 1 / (ws.y || 1), 1 / (ws.z || 1));
  node.add(mount);
  return mount;
}

/** @param {FXControl[]} effects @param {string[]} missing @param {Group[]} mounts @returns {FXSet} */
const fxSet = (effects, missing, mounts) => ({
  effects, missing,
  update(t) { for (const e of effects) e.update(t); },
  dispose() { for (const e of effects) e.dispose(); for (const m of mounts) m.removeFromParent(); },
});

/**
 * Effects on a model's sockets by name: { engine: {kind:'exhaust'}, muzzle: {kind:'flash'} }. A socket group name
 * (engine for engine_l and engine_r) gives every socket of the group its own copy. `dir` and `at` are in the socket's
 * frame (exhaust defaults to -z, flash and tracers to +z); lengths are metres whatever the model's scale.
 * @param {import('three').Object3D} root
 * @param {Record<string, import('./fxsim.js').FxSpec>} bySocket
 * @param {{ intensity?: number }} [opts]
 * @returns {FXSet}
 */
export function attachFX(root, bySocket, opts = {}) {
  /** @type {FXControl[]} */ const effects = [];
  /** @type {string[]} */ const missing = [];
  /** @type {Group[]} */ const mounts = [];
  for (const [name, spec] of Object.entries(bySocket)) {
    const nodes = findSockets(root, name);
    if (!nodes.length) { missing.push(name); continue; }
    for (const n of nodes) { const m = metricMount(n); mounts.push(m); effects.push(createFX(m, spec, opts)); }
  }
  return fxSet(effects, missing, mounts);
}

/**
 * The effects a model was exported with: every `fx` part left a node with extras {marker:"fx", fx:{..}, dir} at its
 * place; each becomes a live effect there.
 * @param {import('three').Object3D} root
 * @param {{ intensity?: number }} [opts]
 * @returns {FXSet}
 */
export function createFXFromModel(root, opts = {}) {
  /** @type {import('three').Object3D[]} */ const found = [];
  root.traverse((o) => { if (o.userData?.marker === 'fx' && o.userData.fx && !o.userData.aaFX) found.push(o); });
  /** @type {FXControl[]} */ const effects = [];
  /** @type {Group[]} */ const mounts = [];
  for (const n of found) {
    const ud = n.userData;
    // an fx part bound to a socket by name plays on that socket (and follows it when the socket moves)
    const sock = typeof ud.fx.socket === 'string' ? findSockets(root, ud.fx.socket)[0] : null;
    const m = metricMount(sock ?? n);
    mounts.push(m);
    effects.push(createFX(m, { ...ud.fx, at: [0, 0, 0], ...(Array.isArray(ud.dir) && !sock ? { dir: ud.dir } : {}) }, opts));
  }
  return fxSet(effects, [], mounts);
}

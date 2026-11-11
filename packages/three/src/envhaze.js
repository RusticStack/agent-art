// @ts-check
// The environment's haze for node materials (TSL), the runtime's material path (S2 decision C: node materials on
// WebGLRenderer through WebGLNodesHandler). Built-in materials get the haze from environment.js (an onBeforeCompile patch);
// a node material gets the same maths from here, so a node-material box and a standard box at the same distance show the
// same haze. Its own module because it imports three/tsl (loaded only by apps that use node materials).
//
//   import { mountNodeHaze } from '@rusticstack/agent-art-three/envhaze';
//   const renderer = await createRenderer({ nodes: true });
//   env.apply(scene, renderer, camera);
//   mountNodeHaze(env, renderer);          // every node material drawn under env.fog gets the haze
import { abs, cameraPosition, clamp, dot, exp, float, fog, max, min, mix, pow, positionWorld, reference, select } from 'three/tsl';
import { peekState } from './registry.js';

/**
 * The haze of an environment as TSL: { color, factor } nodes (factor 0..1 = how much of the haze colour), the same maths
 * as the GLSL patch (start distance, height falloff integrated along the view ray, sun glow). Values are read by
 * reference every frame, so env.set() changes show at once.
 * @param {import('./environment.js').Environment} env
 */
export function hazeColorFactor(env) {
  const t = env.hazeTerms, f = env.fog;
  const density = reference('density', 'float', f), color = reference('color', 'color', f);
  const start = reference('start', 'float', t), base = reference('base', 'float', t), k = reference('falloff', 'float', t);
  const scatter = reference('scatter', 'float', t), sunDir = reference('sunDir', 'vec3', t), sunColor = reference('sunColor', 'color', t);
  const rel = positionWorld.sub(cameraPosition);
  const len = rel.length();
  const dist = max(len.sub(start), 0);
  const hzA = select(k.greaterThan(0), min(exp(k.negate().mul(cameraPosition.y.sub(base))), 4), float(1));
  const kd = k.mul(rel.y);
  const avg = select(abs(kd).greaterThan(1e-3), hzA.mul(float(1).sub(exp(kd.negate()))).div(kd), hzA);
  const factor = clamp(float(1).sub(exp(density.negate().mul(dist).mul(avg))), 0, 1);
  const glow = clamp(scatter.mul(pow(max(dot(rel.div(max(len, 1e-4)), sunDir), 0), 8)), 0, 1);
  return { color: mix(color, sunColor, glow), factor };
}

/** The haze as a fog node: fog(color, factor). @param {import('./environment.js').Environment} env */
export function hazeFogNode(env) {
  const h = hazeColorFactor(env);
  return fog(h.color, h.factor);
}

/**
 * Make the renderer's node-material layer use the environment's haze whenever scene.fog is env.fog (other fogs keep
 * three's own). The renderer must come from createRenderer({ nodes: true }) (or mountNodes). Hooks the handler's
 * per-scene context (WebGLNodesHandler keeps one per scene and asks it for the fog node); scenes drawn before the call are
 * picked up when you pass them, and their node materials are rebuilt (node programs do not follow a fog change by themselves).
 * Mount it before the first draw, or pass the scenes. Returns an undo function.
 * @param {import('./environment.js').Environment} env @param {import('three').WebGLRenderer} renderer
 * @param {import('three').Scene[]} [scenes] scenes already drawn with this renderer (default: none; new ones are hooked as they come)
 * @returns {() => void}
 */
export function mountNodeHaze(env, renderer, scenes = []) {
  const handler = /** @type {any} */ (peekState(renderer)?.nodesHandler);
  if (!handler?.sceneContexts) throw new Error('mountNodeHaze: the renderer has no node-material layer (createRenderer({ nodes: true }) or mountNodes)');
  const node = hazeFogNode(env), map = handler.sceneContexts;
  /** @type {any[]} */ const patchedCtx = [];
  /** @param {any} ctx */
  const patch = (ctx) => {
    if (!ctx || ctx.__aaHaze) return;
    const prev = ctx.getFogNode;
    ctx.getFogNode = function () { return this.scene?.fog === env.fog ? node : prev.call(this); };
    ctx.__aaHaze = prev; ctx.prevFog = undefined;   // pick the fog up again on the next draw
    patchedCtx.push(ctx);
  };
  const ownSet = Object.prototype.hasOwnProperty.call(map, 'set'), set = map.set;
  map.set = function (/** @type {any} */ k, /** @type {any} */ ctx) { patch(ctx); return set.call(this, k, ctx); };
  // node programs are built once (the handler: fog does not update by itself): rebuild the node materials of these scenes
  const rebuild = () => { for (const s of scenes) s.traverse((o) => { for (const m of /** @type {any[]} */ ([]).concat(/** @type {any} */ (o).material ?? [])) if (m.isNodeMaterial) m.needsUpdate = true; }); };
  for (const s of scenes) patch(map.get(s));
  rebuild();
  return () => {
    if (ownSet) map.set = set; else delete map.set;
    for (const ctx of patchedCtx) { delete ctx.getFogNode; delete ctx.__aaHaze; ctx.prevFog = undefined; }
    rebuild();
  };
}
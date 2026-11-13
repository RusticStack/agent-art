// X5 item 7: the looks light the shadow side with a neutral fill by default (the rim, the hemisphere sky and the stage's
// kicker / bounce lights used to be sky blue: shadowed faces read strongly blue and a dark glossy metal reflected a blue
// slab). env:{tint:"cool"} brings the old cool colours back; the call's own colours always win. Node side only.
export const COOL = {
  studio: { rim: '#dfe9ff', sky: '#d3dbe6' },
  hangar: { rim: '#a9c8ff', sky: '#c3cfdf' },
  showroom: { rim: '#cfdcff', sky: '#b9c6d8', kicker: '#9fb6e0' },   // the neutral defaults keep each colour's luminance
  bay: { rim: '#9fc0ff', sky: '#a9bad3', bounce: '#6f7f99' },
};
/** env.tint -> "neutral" | "cool" (checked). */
export function tintOf(env) {
  const t = env && typeof env === 'object' && !Array.isArray(env) ? env.tint : undefined;
  if (t === undefined || t === null) return 'neutral';
  if (t !== 'neutral' && t !== 'cool') throw new Error(`env.tint must be "neutral" (default: grey shadow fill) or "cool" (the sky-blue rim and fill), got ${JSON.stringify(t)}`);
  return t;
}
/** The env overrides of a look with env.tint (tint removed; cool = the old rim / sky colours under the call's own). */
export function applyTint(look, env) {
  if (!env || typeof env !== 'object' || Array.isArray(env) || env.tint === undefined) return env;
  const t = tintOf(env), { tint: _t, ...rest } = env, c = COOL[look];
  if (t !== 'cool' || !c) return rest;
  return { ...rest, rim: { color: c.rim, ...(rest.rim || {}) }, ambient: { sky: c.sky, ...(rest.ambient || {}) } };
}
/** Directional lights over this intensity are capped (peak:false keeps them): a pale glossy face at a grazing angle clips to white. */
export const DIR_PEAK = 6;

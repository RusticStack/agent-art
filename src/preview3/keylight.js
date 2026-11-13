// X9: one key, one shadow. A preview whose light rig has a shadow-casting directional light used to keep the look's own
// sun (its own direction and shadow) as well: two half-strength shadows that each fill the other, so a cast shadow read
// as a faint smudge at every size. The first such light now takes the sun's direction (the env sun and the key cast the
// same shadow); light sun:false or an env that sets sun.azimuth / sun.elevation itself keeps them apart (the old render).
// Pure; runs after withLook (env is then {preset, ...overrides}).

/**
 * Y4: a spot / point / pool light with key:true is the key: the look's sun goes off (env sun.intensity of the caller's
 * keeps it), so one near light gives the falloff across the ground and the dark cast shadows. And the first shadow tint
 * a light gives becomes the render's (env shadow.tint of the caller's wins): one tint per render.
 */
function withLocalKey(a, lights) {
  if (a.env === undefined || a.env === null || Array.isArray(a.env)) return a;
  let env = typeof a.env === 'string' ? { preset: a.env } : a.env;
  if (!env || typeof env !== 'object') return a;
  let out = a;
  const tinted = lights.find((l) => l && l.shadow && l.tint), sh = env.shadow && typeof env.shadow === 'object' ? env.shadow : {};
  if (tinted && sh.tint === undefined) { env = { ...env, shadow: { ...sh, tint: tinted.tint } }; out = { ...out, env }; }
  const key = lights.find((l) => l && l.key && l.kind !== 'directional'), sun = env.sun && typeof env.sun === 'object' ? env.sun : {};
  if (key && sun.intensity === undefined) {
    env = { ...env, sun: { ...sun, intensity: 0 } };
    out = { ...out, env, key_sun: `the look's sun is off: ${key.name} (${key.kind}) is the key and casts the shadow (env:{sun:{intensity}} keeps the sun)` };
  }
  return out;
}

/**
 * @param {Record<string, any>} a preview args after withStage + withLook
 * @returns {Record<string, any>} the args with env.sun aimed along the key, and key_sun (the reply line) when it did
 */
export function withKeyLight(a = {}) {
  const lights = Array.isArray(a.light) ? a.light : [];
  const local = withLocalKey(a, lights);
  if (local.key_sun) return local;
  a = local;
  const key = lights.find((l) => l && l.kind === 'directional' && l.shadow && l.sun !== false);
  if (!key || a.env === undefined || a.env === null || Array.isArray(a.env)) return a;
  const env = typeof a.env === 'string' ? { preset: a.env } : a.env;
  if (!env || typeof env !== 'object') return a;
  const sun = env.sun && typeof env.sun === 'object' ? env.sun : {};
  if (sun.azimuth !== undefined || sun.elevation !== undefined) return a;   // the caller placed the sun: leave both
  // the key's shadow strength is the sun's too: they cast one shadow (an env shadow.strength of the caller's wins)
  const sh = env.shadow && typeof env.shadow === 'object' ? env.shadow : {};
  const shadow = key.strength !== undefined && sh.strength === undefined ? { shadow: { ...sh, strength: key.strength } } : {};
  return {
    ...a,
    env: { ...env, sun: { ...sun, azimuth: key.azimuth, elevation: Math.max(5, key.elevation) }, ...shadow },
    key_sun: `the look's sun follows ${key.name} (az ${key.azimuth} el ${key.elevation}): one shadow direction (light sun:false keeps two)`,
  };
}

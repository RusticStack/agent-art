// Place critique (package Z3): what the plan of a place says its built parts are. build_place names every part
// "pl:<zone or point id>..", so the far blocks of a skyline zone ("pl:<id>_<n>_..") are a backdrop and the placeholder
// figures of a crowd zone ("pl:<id>_<n>_legs|body|head") are people. Without this the critique read far roofs as floor
// (the floor area grew by half), far towers as the landmarks and a crowd as clutter of props.

/** def (a stored model with blueprint.plan) -> (part) => 'backdrop' | 'figure' | null, or null when the plan has neither. */
export function planRoles(def) {
  const zones = def?.blueprint?.plan?.zones;
  if (!Array.isArray(zones)) return null;
  const pre = [];
  for (const z of zones) if (z && (z.kind === 'skyline' || z.kind === 'crowd') && z.id !== undefined) pre.push([`pl:${z.id}_`, z.kind === 'skyline' ? 'backdrop' : 'figure']);
  if (!pre.length) return null;
  return (p) => {
    const id = typeof p.id === 'string' ? p.id : '';
    for (const [s, role] of pre) if (id.startsWith(s) && /^\d/.test(id.slice(s.length))) return role;
    return null;
  };
}

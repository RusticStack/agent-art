// Y5 both sides by default: a NEW weapon-class blueprint mirrors every part drawn on one side of the centre to the
// other side (sides:"both"), so a weapon is not blank from its far side. The rule is written into the blueprint when
// it is first stored. A blueprint with a part that carries an explicit x span on one side only (x:[0.02, 0.03]) is
// taken as drawn side by side on purpose and is built as drawn; the reply names the call that mirrors it. A blueprint that is already stored keeps the rule it has (none = as drawn), so nothing that was
// built before changes.
const BOTH_CLASSES = new Set(['fp_weapon']);

const sidePaths = (bp) => { const s = bp?.views?.side; return (Array.isArray(s) ? s : s?.paths) ?? []; };
/** Paths drawn on one side of the centre only (an x span or depth pair that does not cross 0, or side left / right). */
export function oneSided(bp) {
  return sidePaths(bp).filter((p) => {
    if (!p || typeof p !== 'object' || p.mirror === true || p.on !== undefined || p.through_to !== undefined) return false;
    const span = Array.isArray(p.x) ? p.x : Array.isArray(p.depth) ? p.depth : null;
    if (span && span.length === 2 && span.every((v) => Number.isFinite(Number(v)))) return (span[0] > 1e-9 && span[1] > 1e-9) || (span[0] < -1e-9 && span[1] < -1e-9);
    return ['left', 'right', '+', '-'].includes(p.side);
  }).length;
}

/**
 * The side rule of a blueprint call. stored = the model's stored definition (or undefined), cls = the class the model
 * has or will get. -> {blueprint (with sides written when the default applies), rule?: text for the reply}
 */
export function sidesDefault(bp, stored, cls) {
  if (!bp || typeof bp !== 'object' || Array.isArray(bp)) return { blueprint: bp };
  const n = oneSided(bp);
  const how = 'sides:"near" on the blueprint builds one side as drawn, side:"near" on a path keeps that path on its side';
  if (bp.sides === 'both') return { blueprint: bp, ...(n ? { rule: `both (asked): ${n} one-sided parts are mirrored to the other side; ${how}` } : {}) };
  if (bp.sides !== undefined) return { blueprint: bp, ...(n ? { rule: `near (asked): ${n} one-sided parts stay on the side they are drawn; sides:"both" mirrors them` } : {}) };
  const isNew = !stored || stored.blueprint === undefined || stored.blueprint === null;
  const nx = sidePaths(bp).filter((p) => p && typeof p === 'object' && Array.isArray(p.x) && p.x.length === 2 && ((p.x[0] > 1e-9 && p.x[1] > 1e-9) || (p.x[0] < -1e-9 && p.x[1] < -1e-9))).length;
  if (isNew && BOTH_CLASSES.has(cls) && nx) return { blueprint: bp, rule: `near (${nx} parts carry an x span on one side only, so the blueprint is built as drawn): blueprint {name, patch:{put:{sides:"both"}}} mirrors every one-sided part to the other side (side:"near" on a path keeps that path on its side)` };
  if (isNew && BOTH_CLASSES.has(cls)) return { blueprint: { ...bp, sides: 'both' }, rule: `both (default for a new ${cls} blueprint, stored as sides:"both"): ${n} one-sided parts are mirrored to the other side; ${how}` };
  if (!n) return { blueprint: bp };
  return { blueprint: bp, rule: `near (${isNew ? `class ${cls}` : 'the stored blueprint has no sides rule and keeps building as before'}): ${n} one-sided parts stay on the side they are drawn; blueprint {name, patch:{put:{sides:"both"}}} mirrors them` };
}

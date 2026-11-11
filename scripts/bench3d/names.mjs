// Name matching for named-part requirements. Names are split into whole tokens (on _ - . space,
// digits and camelCase) and compared as tokens, never as substrings: `solid_base` is not a `lid`,
// `block` is not a `lock`, `carryover` is not a `carry`, `bevelled` is not `led`.
// Where the brief dictates an exact name (magazine, optic, muzzle ...) the requirement lists it under
// `names` and only that whole name (case-insensitive, `_`/`-`/space equivalent) matches.

/** Lower-case tokens of a node name: "Latch_2" -> [latch]; "handleLeft" -> [handle, left]; "key07" -> [key]. */
export function tokens(name) {
  return String(name ?? '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
}

const canon = (s) => String(s ?? '').toLowerCase().replace(/[\s\-.]+/g, '_');

/** A requirement's matcher: {names?: exact names, tokens?: synonym tokens}. -> (nodeName) => boolean */
export function matcher(spec) {
  const names = new Set((spec.names || []).map(canon));
  const syn = new Set((spec.tokens || []).map((t) => String(t).toLowerCase()));
  return (nodeName) => {
    const n = String(nodeName ?? '').replace(/^socket_/, '');
    if (names.has(canon(n))) return true;
    if (!syn.size) return false;
    return tokens(n).some((t) => syn.has(t) || (t.endsWith('s') && syn.has(t.slice(0, -1))));
  };
}

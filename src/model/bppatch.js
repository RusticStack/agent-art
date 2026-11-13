// Blueprint patches (DS1): change a stored blueprint by id without sending it again.
// patch = {add?:{<list>: [items]}, set?:{"<list>:<id>": {fields}}, remove?:["<list>:<id>"], put?:{"<dotted.key>": value|null},
// replace?:{<list>: [whole items]}}. X2: applied in the order remove, put, set, replace, add (so a remove and an add of
// the same id in one patch replace that item).
// Lists: side | top | front (view paths), sheet:<view> (that view's paint), plan (plan zones), elevation:<wall id> (its
// paths), room:<id> (its items). Items are found by their id (paint commands, paths, zones and items carry one).

const clone = (x) => JSON.parse(JSON.stringify(x));
const NAMED = ['side', 'top', 'front'];

/** The array a list name points at (created when create is true), or null. */
function listOf(bp, name, create) {
  const [kind, id] = name.split(':');
  const mk = (obj, key, init) => { if (obj[key] === undefined && create) obj[key] = init; return obj[key]; };
  if (NAMED.includes(kind) && id === undefined) { const v = mk(mk(bp, 'views', {}), kind, { paths: [] }); if (Array.isArray(v)) return v; if (v) return mk(v, 'paths', []); return null; }
  if (kind === 'sheet' && id) { const views = mk(mk(bp, 'sheet', {}), 'views', {}); const v = views && mk(views, id, {}); return v ? mk(v, 'paint', []) : null; }
  if (kind === 'plan' && id === undefined) { const p = mk(bp, 'plan', {}); return p ? mk(p, 'zones', []) : null; }
  if (kind === 'elevation' && id) { const e = mk(bp, 'elevations', {}); const w = e && mk(e, id, {}); return w ? mk(w, 'paths', []) : null; }
  if (kind === 'room' && id) { const r = bp.rooms?.[id]; if (!r) return null; return mk(r, 'items', []); }
  throw new Error(`patch list "${name}": use side, top, front, sheet:<view id>, plan, elevation:<wall id> or room:<room id>`);
}
const split = (key) => { const parts = key.split(':'); const n = ['sheet', 'elevation', 'room'].includes(parts[0]) ? 2 : 1; return [parts.slice(0, n).join(':'), parts.slice(n).join(':')]; };
const idOf = (x) => (x && typeof x === 'object' ? x.id ?? x.id_prefix : undefined);

/** Apply a patch to a blueprint (a copy): remove, put, set, replace, then add. -> {bp, changed:{added, set, removed, put, replaced}} */
export function patchBlueprint(base, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('patch must be {add?:{side:[paths], "sheet:q3":[paint]}, set?:{"side:hull":{pts}}, remove?:["side:vent2"], put?:{"sheet.light":[x,y,z]}, replace?:{side:[whole paths]}}');
  const known = ['add', 'set', 'remove', 'put', 'replace'], bad = Object.keys(patch).filter((k) => !known.includes(k));
  if (bad.length) throw new Error(`patch: unknown key(s) ${bad.join(', ')}: use add, set, remove, put, replace`);
  const bp = clone(base ?? { units: 'm', views: {} }), changed = { added: 0, set: 0, removed: 0, put: 0 };
  for (const key of patch.remove ?? []) {
    const [name, id] = split(String(key));
    const L = id ? listOf(bp, name, false) : null, i = L ? L.findIndex((x) => idOf(x) === id) : -1;
    if (i < 0) throw new Error(`patch.remove: no "${id}" in ${name || key} (give "<list>:<id>")`);
    L.splice(i, 1); changed.removed++;
  }
  for (const [path, value] of Object.entries(patch.put ?? {})) {
    const keys = path.split('.');
    if (keys.some((k) => !k || k === '__proto__' || k === 'constructor' || k === 'prototype')) throw new Error(`patch.put key "${path}" is not a plain dotted key`);
    let o = bp;
    for (const k of keys.slice(0, -1)) { if (o[k] === undefined || o[k] === null || typeof o[k] !== 'object') o[k] = {}; o = o[k]; }
    const last = keys[keys.length - 1];
    if (value === null) delete o[last]; else o[last] = clone(value);
    changed.put++;
  }
  for (const [key, fields] of Object.entries(patch.set ?? {})) {
    const [name, id] = split(key);
    if (!id) throw new Error(`patch.set key "${key}" must be "<list>:<id>" (side:hull, sheet:q3:shade1)`);
    const L = listOf(bp, name, false), i = L ? L.findIndex((x) => idOf(x) === id) : -1;
    if (i < 0) throw new Error(`patch.set: no "${id}" in ${name}${L ? ` (ids: ${L.map(idOf).filter(Boolean).slice(0, 12).join(', ')})` : ''}`);
    if (!fields || typeof fields !== 'object') throw new Error(`patch.set["${key}"] must be the fields to change`);
    for (const [k, v] of Object.entries(fields)) { if (v === null) delete L[i][k]; else L[i][k] = clone(v); }
    changed.set++;
  }
  // X2: replace:{"<list>": [whole items]} swaps each item for the stored one with the same id, in place (layer order kept)
  for (const [name, items] of Object.entries(patch.replace ?? {})) {
    if (!Array.isArray(items)) throw new Error(`patch.replace["${name}"] must be a list of whole items with ids`);
    const L = listOf(bp, name, false);
    for (const it of items) {
      const id = idOf(it), i = L && id !== undefined ? L.findIndex((x) => idOf(x) === id) : -1;
      if (i < 0) throw new Error(`patch.replace["${name}"]: no "${id}" to replace${L ? ` (ids: ${L.map(idOf).filter(Boolean).slice(0, 12).join(', ')})` : ''}; use add for a new item`);
      L[i] = clone(it); changed.replaced = (changed.replaced ?? 0) + 1;
    }
  }
  for (const [name, items] of Object.entries(patch.add ?? {})) {
    if (!Array.isArray(items)) throw new Error(`patch.add["${name}"] must be a list`);
    const L = listOf(bp, name, true);
    if (!L) throw new Error(`patch.add["${name}"]: no such list (a room must exist before items are added)`);
    for (const it of items) { const id = idOf(it); if (id !== undefined && L.some((x) => idOf(x) === id)) throw new Error(`patch.add["${name}"]: id "${id}" is already there; use replace:{"${name}":[{id:"${id}", ..}]} or set:{"${name}:${id}": {..}} to change it`); L.push(clone(it)); changed.added++; }
  }
  return { bp, changed };
}

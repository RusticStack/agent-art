// Ship archetype families (V2): light fighter, heavy fighter, courier, hauler, explorer, dropship and snub,
// one archetype per role over the shared ship core (src/archetype/ships/core.js: one fused hull v2 body
// with branches, ship_canopy, ship_wing, ship_engine nozzles, gear_set, guns, a ramp on cabin roles).
//
// The hull layout is the REQUIRED design decision (with the language): left out, the seed picks it and the
// reply says STARTING POINT. Everything else is free: the seed spreads it, the agent may set any of it.
// A manufacturer line (maker, ships/lines.js) restricts the seed's picks to the line's signature options.
import { ROLES, OPTION_ABOUT } from '../ships/roles.js';
import { LINES } from '../ships/lines.js';
import { shipLayout, shipBuild } from '../ships/core.js';
import { boxGap } from '../solver.js';

const SLOT_ORDER = ['hull', 'engines', 'wings', 'cockpit', 'engine_mount', 'fins', 'nose', 'intakes', 'weapons', 'gear', 'cargo'];
const SLOT_ABOUT = {
  hull: 'the hull layout (the silhouette family)', cockpit: 'cockpit glazing', engines: 'engine count', engine_mount: 'where the engines sit',
  wings: 'wing planform', fins: 'tail fins', nose: 'nose shape', intakes: 'air intakes', gear: 'landing gear layout', weapons: 'weapon hardpoints', cargo: 'cargo',
};
/** Options that do not go together (kept to what the build cannot draw well). */
const RULES = {
  hull: {
    flying_wing: { excludes: { wings: ['swept', 'delta', 'forward', 'straight', 'stub'] } }, // (the body is the wing)
    twin_boom: { needs: { engine_mount: ['nacelles'], engines: ['twin', 'triple', 'quad'] } },
    bulk: { excludes: { wings: ['delta', 'forward'] } },
  },
  weapons: { wing: { excludes: { wings: ['none'], cargo: ['pods'] } } },
  engine_mount: { pods: { excludes: { engines: ['single', 'quad'] } } },
  // (an upright canopy off the centre line needs a level shelf beside it: a crowned bulk top or a narrow twin-boom
  // pod has none, so its sill would sink on the high side)
  cockpit: { offset: { excludes: { hull: ['bulk', 'twin_boom'] } } },
};

function slotsFor(role) {
  const R = ROLES[role];
  const slots = {};
  for (const s of SLOT_ORDER) {
    const opts = R.options[s];
    const options = {};
    for (const o of opts) {
      let rule = RULES[s]?.[o];
      // (a walkable bay: no engine on the centre line over the tail opening)
      if (R.cabin && s === 'engine_mount' && o === 'nacelles') rule = { ...(rule || {}), excludes: { ...(rule?.excludes || {}), engines: ['single', 'triple'] } };
      // (a cabin ship's wide flight deck glazing finds no level shelf off a wedge's centre line either)
      if (R.cabin && s === 'cockpit' && o === 'offset') rule = { excludes: { hull: [...rule.excludes.hull, 'wedge'] } };
      const rel = {};
      for (const k of ['needs', 'excludes']) if (rule?.[k]) {
        const m = Object.fromEntries(Object.entries(rule[k]).map(([t, l]) => [t, l.filter((x) => R.options[t].includes(x))]).filter(([, l]) => l.length));
        // a needs list that names none of this role's options cannot be met: the option is left out
        if (k === 'needs' && Object.entries(rule.needs).some(([t, l]) => !l.some((x) => R.options[t].includes(x)))) { rel.skip = true; continue; }
        if (Object.keys(m).length) rel[k] = m;
      }
      if (rel.skip) continue;
      // excludes that cover every option of the other slot: leave this option out too
      if (rel.excludes && Object.entries(rel.excludes).some(([t, l]) => R.options[t].every((x) => l.includes(x)))) continue;
      options[o] = { about: OPTION_ABOUT[s][o], ...rel };
    }
    // a slot with one option in this role is no choice: the layout reads it as fixed (fixedFor)
    if (Object.keys(options).length >= 2) slots[s] = { decide: s === 'hull' ? 'required' : 'free', about: SLOT_ABOUT[s], options };
  }
  // the manufacturer line: optional; its signature options restrict the other slots' picks
  const makers = {};
  for (const [id, line] of Object.entries(LINES)) {
    const needs = {};
    for (const [t, l] of Object.entries(line.traits)) { const ok = l.filter((x) => slots[t]?.options[x]); if (ok.length) needs[t] = ok; }
    makers[id] = { about: line.about, needs };
  }
  slots.maker = { decide: 'free', optional: true, about: 'manufacturer line (signature nose, canopy framing, fins, engine mounting, nozzles, panel rhythm, livery layout)', options: makers };
  return slots;
}

function paramsFor(role) {
  const R = ROLES[role];
  return {
    length: { min: R.length[0], max: R.length[1], unit: 'm', about: 'overall length nose to nozzles' },
    beam: { min: R.beam[0], max: R.beam[1], unit: 'x length', about: 'body width (a flying wing body is 2.4x wider: it is the wing)' },
    depth: { min: R.depth[0], max: R.depth[1], unit: 'x length', about: 'body height' },
    span: { min: R.span[0], max: R.span[1], unit: 'x length', about: 'wing span tip to tip (stub wings use less of it)' },
    sweep: { min: 15, max: 45, unit: 'deg', about: 'leading-edge sweep (delta adds 14, forward sweeps the other way)' },
    dihedral: { min: -10, max: 10, unit: 'deg', about: 'wing dihedral (negative = anhedral)' },
    cockpit_at: { min: 0.58, max: 0.86, unit: 'ratio', about: 'cockpit station from the tail (0) to the nose (1)' },
    engine: { min: 0.035, max: 0.065, unit: 'x length', about: 'engine nozzle radius' },
  };
}

const value = (id, about, fn, extra) => ({ id, kind: 'value', about, value: (X) => fn(X), ...extra });
const minGap = (X, a, list) => Math.min(Infinity, ...list.map((b) => boxGap(X.boxes[a], X.boxes[b])));

function constraintsFor(role) {
  const R = ROLES[role];
  const out = [
    value('pilot_fit', 'a seated pilot fits: body depth at the cockpit plus the canopy height', (X) => X.pilotRoom, { min: role === 'snub' ? 1.2 : 1.3, unit: 'm', free: ['depth', 'cockpit_at'], slots: ['hull', 'nose', 'cockpit'] }),
    value('canopy_room', 'the glazing fits between the cockpit station and the start of the nose curve', (X) => X.canopyRoom, { min: 2, unit: 'm', free: ['cockpit_at', 'length'], slots: ['hull', 'nose', 'cockpit'] }),
    value('canopy_seat', 'the glazing sits on the hull: the top under it stays within 2.5 cm of a smooth seat across its width and along its length', (X) => Math.max(X.canopyDev, X.canopySag + 0.01), { max: 0.025, unit: 'm', free: ['cockpit_at', 'beam', 'depth'], slots: ['hull', 'nose', 'cockpit'] }),
    value('sight_line', 'the pilot sees over the nose: the lowest look-down angle from the eye past the nose', (X) => X.sightDeg, { min: 3, unit: 'deg', free: ['cockpit_at', 'depth'], slots: ['nose', 'hull'] }),
    value('thrust_line', 'the thrust line passes near the centre of mass (height offset / body depth)', (X) => Math.abs(X.thrustY - X.com[1]) / X.D, { max: 0.5, unit: 'ratio', free: ['engine', 'depth'], slots: ['engine_mount', 'engines'] }),
    { id: 'gear_support', kind: 'support', about: 'the gear footprint carries the centre of mass (margin / com height)', min: 0.1, free: ['beam', 'engine'], slots: ['gear', 'hull', 'engine_mount'] },
    value('ground_clearance', 'nothing but the gear comes near the ground (lowest point of belly, nacelles, fins, wing tips, turret)', (X) => X.lowest, { min: 0.25, unit: 'm', free: ['dihedral', 'engine', 'depth'], slots: ['fins', 'engine_mount', 'weapons', 'wings'] }),
    value('hardpoints_clear', 'weapons clear the gear legs and the canopy', (X) => { const hps = Object.keys(X.boxes).filter((k) => /^hp_\d+$/.test(k)), legs = Object.keys(X.boxes).filter((k) => /^leg_\d+$/.test(k)); return Math.min(Infinity, ...hps.map((h) => Math.min(minGap(X, h, legs), boxGapSafe(X, h, 'canopy')))); }, { min: 0.1, unit: 'm', free: ['span', 'cockpit_at', 'beam'], slots: ['weapons', 'gear', 'cockpit'], when: (ch) => ch.weapons !== 'none' }),
    value('wing_clear_cockpit', 'the wing root passes clear of the cockpit tub inside the body', (X) => boxGapSafe(X, 'wing_root', 'tub'), { min: 0.1, unit: 'm', free: ['cockpit_at', 'sweep'], slots: ['wings', 'cockpit', 'hull'], when: (ch) => ch.wings !== 'none' }),
    value('wing_root', 'the wing root chord lies inside the body length (front and back margin)', (X) => X.wingMargin, { min: 0, unit: 'm', free: ['span', 'sweep'], slots: ['wings', 'hull'], when: (ch) => ch.wings !== 'none' }),
  ];
  if (R.cabin) {
    out.push({ id: 'ramp_door', kind: 'fit_size', about: 'a 1.8 m figure walks through the ramp door (width and height)', a: 'figure', b: 'door', axes: [0, 1], min: 0.05, free: ['depth', 'beam'], slots: ['hull', 'cargo'] });
    out.push(value('bay_length', 'the bay deck between the ramp hinge and the cockpit is at least 2 m long', (X) => (X.bay ? X.bay.z1 - X.bay.zH : 3), { min: 2, unit: 'm', free: ['length', 'cockpit_at', 'depth'], slots: ['hull', 'cargo'] }));
    out.push(value('bay_headroom', 'the bay is tall enough to walk in (2.1 m)', (X) => X.bay ? X.bay.headroom : 3, { min: 2.1, unit: 'm', free: ['depth', 'length'], slots: ['hull', 'cargo'] }));
  }
  return out;
}
const boxGapSafe = (X, a, b) => (X.boxes[a] && X.boxes[b] ? boxGap(X.boxes[a], X.boxes[b]) : Infinity);

const EXAMPLES = {
  light_fighter: { language: 'angular', hull: 'wedge', engines: 'twin', engine_mount: 'integrated', wings: 'swept', cockpit: 'bubble', fins: 'canted', nose: 'pointed', weapons: 'wing' },
  heavy_fighter: { language: 'industrial', hull: 'bulk', engines: 'quad', engine_mount: 'integrated', wings: 'stub', cockpit: 'tandem', fins: 'twin', nose: 'chisel', weapons: 'chin_turret', gear: 'tricycle' },
  courier: { language: 'sleek', hull: 'wedge', engines: 'single', engine_mount: 'integrated', wings: 'forward', cockpit: 'flush', fins: 'single', nose: 'chisel', weapons: 'nose' },
  hauler: { language: 'industrial', hull: 'bulk', engines: 'quad', engine_mount: 'nacelles', wings: 'stub', cockpit: 'flush', fins: 'twin', nose: 'blunt', weapons: 'none', cargo: 'bay' },
  explorer: { language: 'rounded', hull: 'needle', engines: 'twin', engine_mount: 'nacelles', wings: 'swept', cockpit: 'bubble', fins: 'single', nose: 'droop', weapons: 'none', cargo: 'bay' },
  dropship: { language: 'angular', hull: 'bulk', engines: 'twin', engine_mount: 'pods', wings: 'stub', cockpit: 'flush', fins: 'canted', nose: 'chisel', weapons: 'chin_turret', cargo: 'bay' },
  snub: { language: 'rounded', hull: 'wedge', engines: 'twin', engine_mount: 'integrated', wings: 'stub', cockpit: 'bubble', fins: 'single', nose: 'chisel', weapons: 'nose', gear: 'skids' },
};

function family(role) {
  const R = ROLES[role];
  const fixed = Object.fromEntries(SLOT_ORDER.filter((s) => R.options[s].length === 1).map((s) => [s, R.options[s][0]]));
  const slots = slotsFor(role);
  // (a constraint, a rule or the example may name a slot that is fixed in this role: it is no choice here)
  const constraints = constraintsFor(role).map((c) => ({ ...c, ...(c.slots ? { slots: c.slots.filter((s) => slots[s]) } : {}) }));
  for (const S of Object.values(slots)) for (const o of Object.values(S.options)) for (const k of ['needs', 'excludes']) if (o[k]) { for (const t of Object.keys(o[k])) if (!slots[t]) delete o[k][t]; if (!Object.keys(o[k]).length) delete o[k]; }
  const example = Object.fromEntries(Object.entries(EXAMPLES[role]).filter(([k]) => k === 'language' || slots[k]));
  return {
    id: role,
    version: 1,
    about: `${R.about} (ship, ${R.length[0]}-${R.length[1]} m)`,
    class: R.cls,
    drive: 'length',
    slots,
    params: paramsFor(role),
    constraints,
    example,
    layout: (P, ch) => shipLayout(role, P, { ...fixed, ...ch }),
    build: (F, P, ch, X) => shipBuild(F, P, { ...fixed, ...ch }, X),
  };
}

export const SHIP_FAMILIES = ['light_fighter', 'heavy_fighter', 'courier', 'hauler', 'explorer', 'dropship', 'snub'].map(family);

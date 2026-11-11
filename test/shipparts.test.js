// V1 + V3 ship parts: airfoil wings with volume, oleo gear that reaches the ground (level stance),
// engines on mounts that clear the hull, framed canopies, anchors, livery roles and the value /
// contrast rules, the clean surface. Fixtures are small hand-written ships (px; smooth where noted).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { expandDef } from '../src/kitparts.js';
import { wingPlan, sectionY, stations, airfoil, MIN_TC, AIRFOILS } from '../src/shipwing.js';
import { liveryOf, liveryCheck, lightness, SCHEMES, BACKDROP_L, VALUE_RULES, shipNeeds } from '../src/shipkit.js';
import { helpText } from '../src/docs.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-shipparts-'));
const engine = () => new Engine({ home: tmp() });
const texCtx = () => {
  const cache = new Map();
  const tex = (ref) => { const k = typeof ref === 'string' ? ref : JSON.stringify(ref); if (!cache.has(k)) cache.set(k, { key: k, name: k, width: 8, height: 8, data: new Uint8ClampedArray(256).fill(160) }); return cache.get(k); };
  return { tex, getModel: () => { throw new Error('no models'); } };
};
const build = (parts, extra = {}) => buildModel({ name: 't', parts, ...extra }, texCtx());
/** Every vertex of a built mesh as [x,y,z] (model px). */
const verts = (mesh) => { const out = []; for (const g of mesh.groups.values()) for (let i = 0; i < g.pos.length; i += 3) out.push([g.pos[i], g.pos[i + 1], g.pos[i + 2]]); return out; };
const POD = { type: 'hull', id: 'pod', name: 'pod', length: 200, at: [0, 50, 0], plan: [[0, 10], [0.2, 26], [0.6, 28], [0.85, 18], [1, 4]], profile: [[0, 30, 14], [0.25, 48, 0], [0.6, 52, 0], [0.9, 30, 10], [1, 20, 16]], section: 'soft_box', color: '@base' };

// ---------- wings ----------
test('airfoil: the section is never thinner than the minimum (every section, tip shape and window), and too thin is refused with the fix', () => {
  for (const section of AIRFOILS) for (const tip_shape of ['square', 'rounded', 'raked']) {
    const P = wingPlan({ span: 100, root: 60, tip: 20, section, tip_shape });
    for (const st of stations(P)) {
      let t = 0;
      for (let i = 0; i <= 40; i++) { const [u, l] = sectionY(P, i / 40, st.tc); t = Math.max(t, u - l); }
      assert.ok(t >= MIN_TC * 0.999, `${section}/${tip_shape}: thickness ${t} of the chord at x ${st.x}`);
    }
  }
  assert.throws(() => wingPlan({ thickness: 0.03 }), /under 0\.04.*Use 0\.08-0\.14/);
  assert.throws(() => wingPlan({ tip_thickness: 0.02 }), /tip_thickness/);
  assert.throws(() => wingPlan({ chord: 40 }), /knot list/);
  // defaults: 11 % at the root, a real volume in the mesh (front view: the root is a slab, not a line)
  const m = airfoil({ span: 100, root: 60, tip: 24 }, texCtx());
  const root = verts(m).filter((v) => Math.abs(v[0]) < 1e-6);
  const thick = Math.max(...root.map((v) => v[1])) - Math.min(...root.map((v) => v[1]));
  assert.ok(Math.abs(thick - 0.11 * 60) < 0.2, `root thickness ${thick} = 11 % of 60`);
});

test('ship_wing: both sides mirror exactly, dihedral lifts the tip, control surfaces are named parts with hinge pivots and a clip', () => {
  const def = { parts: [{ type: 'ship_wing', name: 'wing', at: [0, 40, 0], root_x: 20, span: 120, root: 80, tip: 30, sweep: 30, dihedral: 6, surfaces: { flap: [0.1, 0.45], aileron: [0.55, 0.88] } }] };
  const x = expandDef(def);
  const names = x.parts.map((p) => p.name).filter(Boolean);
  for (const n of ['wing.l', 'wing.r', 'wing.l.flap', 'wing.l.aileron', 'wing.r.flap', 'wing.r.aileron']) assert.ok(names.includes(n), `node ${n}`);
  for (const n of ['wing.l.flap', 'wing.r.aileron']) assert.ok(Array.isArray(x.parts.find((p) => p.name === n).pivot), `${n} hinges on a pivot`);
  assert.ok(x.clips.control_check, 'control surface clip');
  const A = x._expanded.ship.anchors;
  assert.deepEqual(A['wing_r.tip'], [-A['wing_l.tip'][0], A['wing_l.tip'][1], A['wing_l.tip'][2]], 'tips mirror about x = 0');
  assert.ok(A['wing_l.tip'][1] > A['wing_l.root'][1] + 120 * Math.sin(6 * Math.PI / 180) * 0.9, 'dihedral raises the tip');
  // the built mesh is symmetric: the right flap lands mirrored (pivot-scale), not mirrored about its hinge
  const b = build(def.parts);
  const V = verts(b.mesh), maxX = Math.max(...V.map((v) => v[0])), minX = Math.min(...V.map((v) => v[0]));
  assert.ok(Math.abs(maxX + minX) < 0.05, `symmetric span ${minX}..${maxX}`);
  assert.throws(() => expandDef({ parts: [{ type: 'ship_wing', surfaces: { flap: [0.2, 0.5], aileron: [0.4, 0.9] } }] }), /overlap/);
});

test('ship_fin and tip shapes: a vertical fin, a winglet with its anchor, rounded and raked tips reach past the span', () => {
  const x = expandDef({ parts: [{ type: 'ship_fin', id: 'fin', at: [0, 60, -50] }, { type: 'ship_wing', id: 'w', span: 80, root: 50, tip_shape: 'winglet', at: [0, 30, 0] }] });
  const A = x._expanded.ship.anchors;
  assert.ok(A['fin.tip'][1] - A['fin.root'][1] > 35, 'the fin stands up (dihedral 90)');
  assert.ok(Math.abs(A['fin.tip'][0]) < 1e-6);
  assert.ok(A['w_l.winglet_tip'][1] > A['w_l.tip'][1] + 10, 'the winglet turns up at the tip');
  for (const tip_shape of ['rounded', 'raked']) {
    const V = verts(build([{ type: 'ship_wing', side: 'left', span: 80, root: 50, tip: 24, tip_shape, sweep: 20 }]).mesh);
    assert.ok(Math.max(...V.map((v) => v[0])) > 81, `${tip_shape} tip extends past the span`);
  }
});

// ---------- gear ----------
test('gear_set: every foot reaches the ground and the ship stands level (tricycle, quad, tail; wheel, twin_wheel, pad, skid)', () => {
  for (const [layout, foot] of [['tricycle', 'wheel'], ['quad', 'pad'], ['tail', 'twin_wheel'], ['tricycle', 'skid']]) {
    const parts = [POD, { type: 'gear_set', name: 'gear', hull: 'pod', layout, foot }];
    const b = build(parts), V = verts(b.mesh);
    const minY = Math.min(...V.map((v) => v[1]));
    assert.ok(Math.abs(minY) < 1e-6, `${layout}/${foot}: lowest point ${minY} on the ground`);
    const x = expandDef({ parts });
    const rep = x._expanded.ship.reports[0];
    assert.ok(rep.points.length === (layout === 'quad' ? 4 : 3));
    for (const q of rep.points) {
      assert.equal(q[1], 0);
      // a foot touches the ground at every contact point (a vertex at y 0 within a foot's reach)
      assert.ok(V.some((v) => Math.abs(v[1]) < 1e-4 && Math.hypot(v[0] - q[0], v[2] - q[2]) < 25), `${layout}/${foot}: foot at ${q}`);
    }
    for (let i = 1; i <= rep.points.length; i++) assert.equal(x._expanded.ship.anchors[`gear_${i}.contact`][1], 0, 'contact anchors on the ground');
  }
  const e = engine();
  const r = e.run('model_create', { name: 's', unwrap: false, parts: [POD, { type: 'gear_set', name: 'gear', hull: 'pod' }] });
  assert.match(r.ship.stance_gear, /^3 legs \(tricycle\): every foot at y 0 px \(level\); wheelbase [\d.]+ px, track [\d.]+ px; struts [\d.]+ px-[\d.]+ px long, [\d.]+ px thick; centre z 0 px inside the stance$/);
});

test('ship_gear: sized from the ship (struts about 2.4 % of its length, heavier for heavy ships), named for a retract clip; legs off the hull are refused with the fix', () => {
  const x = expandDef({ parts: [POD, { type: 'gear_set', name: 'gear', hull: 'pod', mass: 'heavy' }, { type: 'gear_set', id: 'g2', hull: 'pod', mass: 'light', ground: -40 }] });
  const legs = x.parts.filter((p) => p.type === 'cylinder' && p.name && /^gear_\d$/.test(p.name));
  assert.equal(legs.length, 3);
  for (const l of legs.slice(1)) assert.ok(Math.abs(l.r * 2 - 200 * 0.024 * 1.35) < 0.01, `main strut ${l.r * 2} px across on a 200 px heavy ship`);
  for (const n of ['gear_1.piston', 'gear_1.foot', 'gear_1.door_l']) assert.ok(x.parts.some((p) => p.name === n), n);
  for (const c of ['gear_retract', 'gear_deploy']) assert.ok(x.clips[c], c);
  assert.ok(x._expanded.ship.anchors['g2_1.contact'][1] === -40, 'ground option');
  assert.throws(() => expandDef({ parts: [POD, { type: 'gear_set', hull: 'pod', legs: [[0, 80], [90, -40], [-90, -40]] }] }), /not under the hull.*\[x, y, z\]/);
  assert.throws(() => expandDef({ parts: [POD, { type: 'gear_set', hull: 'pod', legs: [[0, 80], [10, -40]] }] }), /3 or more legs/);
  // one leg by itself: the strut reaches the ground from where the part lands
  const one = build([{ type: 'ship_gear', at: [30, 44, 0], foot: 'pad' }]);
  assert.ok(Math.abs(Math.min(...verts(one.mesh).map((v) => v[1]))) < 1e-6, 'a single leg reaches y 0');
});

// ---------- engines ----------
test('ship_engine: the nacelle clears the hull beyond its mount (pylon, podded, blended, below), anchors at mount and nozzle', () => {
  for (const mount of ['pylon', 'podded', 'blended']) for (const below of [false, true]) {
    const at = below ? { anchor: 'pod.bottom' } : { anchor: 'pod.top' };
    const x = expandDef({ parts: [POD, { type: 'ship_engine', id: 'e', at, mount, below, r: 12, len: 50 }] });
    const A = x._expanded.ship.anchors, m = A['e.mount'], c = A['e.center'];
    const nac = x.parts.find((p) => p.type === 'hull' && p !== x.parts[0] && Math.abs(p.length - 50) < 1e-6);
    const bottom = below ? nac.at[1] + 12 : nac.at[1] - 12; // the nacelle's side facing the hull
    if (below) assert.ok(bottom <= m[1] + 1e-6, `${mount} below: nacelle top ${bottom} under the mount ${m[1]}`);
    else assert.ok(bottom >= m[1] - 1e-6, `${mount}: nacelle bottom ${bottom} above the mount ${m[1]}`);
    assert.ok(Math.abs(c[1] - nac.at[1]) < 1e-6);
    const hullTop = 52 + 50, hullBottom = 50;
    if (!below) assert.ok(bottom >= hullTop - 1e-6, `${mount}: the nacelle sits on, not in, the hull (bottom ${bottom}, hull top ${hullTop})`);
    else assert.ok(bottom <= hullBottom + 1e-6);
    assert.ok(A['e.nozzle'][2] < A['e.intake'][2], 'nozzle aft, intake forward');
  }
  for (const [o, re] of [[{ nacelle: 'oval' }, /nacelle must be/], [{ mount: 'glued' }, /mount must be/], [{ nozzle: 'x' }, /nozzle must be/]]) assert.throws(() => expandDef({ parts: [{ type: 'ship_engine', ...o }] }), re);
  const x = expandDef({ parts: [{ type: 'ship_engine', name: 'eng', nozzle: 'petals' }] });
  assert.ok(x.clips.eng_vector && x.sockets.eng_plume, 'vectoring clip + plume socket');
});

// ---------- canopy ----------
test('ship_canopy: frame bars scale with the canopy (and frame overrides), glass is transparent, tub + seat + lit console inside, hinge clip', () => {
  const bars = (o) => expandDef({ parts: [{ type: 'ship_canopy', ...o }] }).parts.filter((p) => p.type === 'tube');
  const a = bars({ len: 40, w: 20, h: 12 }), b = bars({ len: 80, w: 40, h: 24 });
  assert.ok(a.length >= 4 && a.length === b.length);
  assert.ok(Math.abs(b[0].r / a[0].r - 2) < 1e-6, `bars double with the canopy (${a[0].r} -> ${b[0].r})`);
  assert.ok(Math.abs(a[0].r - (0.06 * 12 + 0.012 * 40)) < 1e-9);
  assert.equal(bars({ frame: 3 })[0].r, 3);
  const x = expandDef({ parts: [{ type: 'ship_canopy', name: 'canopy', bars: 2 }] });
  const glass = x.parts.find((p) => p.name === 'canopy');
  assert.ok(glass.glass && glass.glass.opacity < 0.5 && glass.double_sided, 'see-through shell');
  assert.ok(x.parts.some((p) => p.material?.preset === 'emissive_panel'), 'lit console');
  assert.ok(x.clips.canopy_open && x.sockets.canopy_seat);
  assert.equal(bars({ bars: 2 }).length, 5, 'two ribs + the windscreen bow + two sill rails');
  const A = x._expanded.ship.anchors;
  assert.ok(A['canopy.top'][1] > A['canopy.eye'][1] && A['canopy.eye'][1] > A['canopy.seat'][1]);
});

// ---------- anchors ----------
test('anchors: reported in the reply (names) and info (positions, metres in smooth), usable with at:{anchor, offset}, mirror:"x" swaps sides', () => {
  const parts = [POD, { type: 'ship_wing', name: 'wing', at: [0, 50, 0], root_x: 26, span: 100, root: 70, tip: 28 },
    { type: 'ship_engine', name: 'engine', at: { anchor: 'wing_l.top', offset: [0, 0, -10] }, mirror: 'x', r: 10, len: 44 },
    { type: 'box', id: 'cap', w: 4, h: 4, d: 4, at: { anchor: 'wing_l.tip' }, color: '@accent' }];
  const x = expandDef({ parts });
  const A = x._expanded.ship.anchors;
  const cap = x.parts.find((p) => p.id === 'cap');
  assert.deepEqual(cap.at, A['wing_l.tip'], 'a plain part lands on the anchor');
  assert.equal(cap.color, SCHEMES.ivory.accent, 'roles resolve on any part');
  assert.deepEqual(A['engine_r.mount'], [-A['engine_l.mount'][0], A['engine_l.mount'][1], A['engine_l.mount'][2]], 'mirror:"x" puts engine_r on wing_r');
  assert.ok(Math.abs(A['engine_l.mount'][2] - (A['wing_l.top'][2] - 10)) < 1e-6, 'offset applied');
  assert.throws(() => expandDef({ parts: [POD, { type: 'box', at: { anchor: 'pod.tipp' } }] }), /pod has nose, tail, top/);
  assert.throws(() => expandDef({ parts: [{ type: 'box', at: { anchor: 'wing_l.tip' } }, { type: 'ship_wing', name: 'wing' }] }), /list the part it refers to first/);
  // replies: names in create, positions in info; smooth = metres
  const e = engine();
  const r = e.run('model_create', { name: 'px', unwrap: false, parts });
  assert.equal(r.ship.anchors.wing_l, 'root root_le root_te tip tip_le tip_te top mid hp_1');
  assert.match(r.ship.anchor_use, /at:\{anchor:/);
  const i = e.run('model_info', { name: 'px' });
  assert.deepEqual(i.ship.anchors['wing_l.tip'], A['wing_l.tip']);
  const M = (v) => v / 32;
  const sp = [{ ...POD, length: M(200), at: [0, M(50), 0], plan: POD.plan.map(([t, w]) => [t, M(w)]), profile: POD.profile.map(([t, a, b]) => [t, M(a), M(b)]) }, { type: 'ship_wing', name: 'wing', at: { anchor: 'pod.bottom', offset: [0, 0, 0] }, root_x: M(26), span: M(100), root: M(70), tip: M(28) }];
  e.run('model_create', { name: 'sm', style: 'smooth', class: 'vehicle_small', unwrap: false, parts: sp });
  const si = e.run('model_info', { name: 'sm' });
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(si.ship.anchors['wing_l.tip'][k] - M(A['wing_l.tip'][k])) < 0.011, `smooth anchor in metres (${si.ship.anchors['wing_l.tip']})`);
});

// ---------- livery and the value rules ----------
test('livery: every named scheme passes the value rules on the mid-grey backdrop; roles and regions resolve', () => {
  for (const [n, roles] of Object.entries(SCHEMES)) assert.deepEqual(liveryCheck(roles).map((w) => w.text), [], `scheme ${n}`);
  const L = liveryOf({ scheme: 'sand', accent: '#ff0000', bands: [0.5], spine: 'secondary' });
  assert.equal(L.roles.accent, '#ff0000');
  assert.equal(L.roles.base, SCHEMES.sand.base);
  assert.throws(() => liveryOf({ scheme: 'pink' }), /unknown: ivory\|sand/);
  assert.throws(() => liveryOf({ base: 'white' }), /#rrggbb/);
  assert.throws(() => liveryOf({ nose: 'gold' }), /must be a role/);
  // regions: nose band, a band and a spine stripe on the longest base hull
  const x = expandDef({ livery: { scheme: 'sand', bands: [0.5], spine: 'secondary' }, parts: [POD] });
  const plates = x.parts[0].plates;
  assert.equal(plates.length, 3);
  assert.deepEqual(plates.map((p) => p.texture), [SCHEMES.sand.accent, SCHEMES.sand.accent, SCHEMES.sand.secondary]);
  assert.equal(x.parts[0].color, SCHEMES.sand.base);
  assert.equal(expandDef({ livery: { nose: false }, parts: [POD] }).parts[0].plates, undefined, 'nose:false = no band');
});

test('value rules: a warning fires with the rule and the fix, and the fix clears it (base, secondary, accent, marking, emissive)', () => {
  const cases = [{ base: '#808080' }, { base: '#7a7a7a', secondary: '#7c7c7c' }, { secondary: '#d0ccc0' }, { accent: '#d8d4c8' }, { marking: '#c8c4b8' }, { emissive: '#305060' }];
  for (const c of cases) {
    const roles = { ...SCHEMES.ivory, ...c };
    let w = liveryCheck(roles);
    assert.ok(w.length >= 1, `fires for ${JSON.stringify(c)}`);
    for (let round = 0; round < 3 && w.length; round++) { Object.assign(roles, ...w.map((x) => x.fix)); w = liveryCheck(roles); }
    assert.deepEqual(w.map((x) => x.text), [], `the fixes clear ${JSON.stringify(c)}`);
  }
  // the warning text states the rule and the fix
  const w = liveryCheck({ ...SCHEMES.ivory, base: '#808080' })[0];
  assert.match(w.text, /^livery base #808080 \(L\* 54\): only 4 from the mid-grey backdrop \(L\* 50\); .* at least 25 L\* .* Fix: livery:\{base:"#[0-9a-f]{6}"\} \(L\* \d+\)$/);
  assert.ok(Math.abs(lightness(w.fix.base) - BACKDROP_L) >= VALUE_RULES.base_from_backdrop);
  // and through the tool: the create reply carries it in warnings, the fix applied by update clears it
  const e = engine();
  const r = e.run('model_create', { name: 'v', unwrap: false, livery: { base: '#808080' }, parts: [POD] });
  const msg = r.warnings.find((t) => t.startsWith('livery base'));
  assert.ok(msg, JSON.stringify(r.warnings));
  const fix = JSON.parse(msg.match(/Fix: livery:(\{.*?\})/)[1].replace(/(\w+):/, '"$1":'));
  const u = e.run('model_update', { name: 'v', livery: { base: '#808080', ...fix } });
  assert.ok(!(u.warnings || []).some((t) => t.startsWith('livery')), JSON.stringify(u.warnings));
});

// ---------- clean surface ----------
test('clean surface: smooth vehicles and surface:"clean" turn kit panels into livery colours; pixel models and surface:"kit" keep the kit', () => {
  const old = [{ type: 'engine', r: 10, len: 40 }, { type: 'landing_gear', h: 24, at: [40, 30, 0] }];
  const kitMats = (def) => { const t = new Set(); for (const p of expandDef(def).parts) for (const k of ['texture', 'color']) if (typeof p[k] === 'string') t.add(p[k]); return [...t]; };
  assert.ok(kitMats({ parts: old }).some((t) => t.startsWith('kit_')), 'pixel: kit textures as before');
  assert.ok(!kitMats({ surface: 'clean', parts: old }).some((t) => t.startsWith('kit_')), 'surface clean: no kit panels');
  assert.ok(kitMats({ surface: 'clean', parts: old }).includes(SCHEMES.ivory.secondary));
  const sm = { style: 'smooth', class: 'vehicle_small', parts: [{ type: 'engine', r: 0.3, len: 1.2 }] };
  assert.ok(!kitMats(sm).some((t) => t.startsWith('kit_')), 'smooth vehicle: clean by default');
  assert.ok(kitMats({ ...sm, surface: 'kit' }).some((t) => t.startsWith('kit_')), 'surface:"kit" keeps the panels');
  assert.ok(!expandDef({ surface: 'clean', parts: [{ type: 'engine' }] }).parts.some((p) => p.type === 'hull' && p.panel_lines), 'no grooves on clean kit hulls');
  // definitions that use none of it are untouched
  const plain = { parts: [{ type: 'box', w: 8, h: 8, d: 8 }] };
  assert.equal(shipNeeds(plain), false);
  assert.equal(expandDef(plain), plain);
  assert.equal(expandDef({ parts: old })._expanded.ship, undefined);
});

test('help: ship-parts section documents the parts, anchors, livery roles, schemes and the value rule', () => {
  const t = helpText({ topic: '3d', section: 'ship-parts' });
  for (const s of ['ship_wing', 'ship_fin', 'gear_set', 'ship_gear', 'ship_engine', 'ship_canopy', 'at:{anchor', 'livery', 'surface:"clean"', 'L* 50', '25', ...Object.keys(SCHEMES)]) assert.ok(t.includes(s), `help mentions ${s}`);
});

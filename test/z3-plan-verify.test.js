// Z3: the "tool added, to verify" limits of the places list, each proven on a neutral made-up case
// (test/fixtures/z3-places.js; the smoke renders are in docs/plans/evidence/Z3):
//   P3  layout from a drawn plan gives a filled place, not empty paving
//   P7  buildings with storeys, facades, roofs, balconies and glazing from a drawing
//   P8  skyline, crowds and holograms driven by the plan
//   X3  drawing-driven interiors: a cockpit from a drawing (seat, consoles, canopy frame)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { normArch, planZones } from '../src/arch/ops.js';
import { buildTier, cockpitPlan, richPlan, TOWER } from './fixtures/z3-places.js';

const engine = () => new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'aa-z3v-')) });
let T = null;
function place() {
  if (T) return T;
  const e = engine();
  const bare = buildTier(e, 0), rich = buildTier(e, 2);
  return (T = { e, bare, rich });
}
const idsOf = (def) => def.parts.map((p) => String(p.id ?? ''));
const count = (def, re) => idsOf(def).filter((id) => re.test(id)).length;
function boundsOf(e, name) { const i = e.run('model_info', { name }); return i.size_m ?? i.size; }

test('Z3 P3: a drawn plan builds a filled place: every zone and point is there, the plan compare matches, the floor is used', () => {
  const { e, rich } = place();
  const plan = richPlan().plan, b = rich.build.built;
  // every zone kind and every point of the drawing was built (counts from the build reply)
  const want = {};
  for (const z of plan.zones) want[z.kind] = (want[z.kind] ?? 0) + 1;
  for (const k of ['level', 'ramp', 'stairs', 'railing', 'planter', 'water', 'walk', 'marking', 'wall', 'fill', 'building']) assert.equal(b[k], want[k], `${k}: ${b[k]} of ${want[k]}`);
  for (const k of ['tree', 'grass', 'rock', 'light', 'holo']) assert.equal(b[k], plan.points.filter((p) => p.kind === k).length, k);
  // the built top surface against the drawn heights, zone by zone
  const c = e.run('model_compare', { name: 'z3_tier2', views: ['plan'] });
  const v = c.views[0];
  assert.ok(v.score >= 0.9, `plan compare ${v.score}`);
  assert.deepEqual(c.points?.missing ?? [], [], 'no plan point without something built there');
  for (const f of c.footprints) assert.ok(f.found !== false && Math.hypot(...f.offset_m) <= 0.6, `footprint ${JSON.stringify(f)}`);
  for (const id of ['terminal', 'tower', 'pad', 'terrace', 'apron']) assert.ok(v.zones.find((z) => z.id === id).match >= 0.85, `zone ${id}: ${JSON.stringify(v.zones)}`);
  // filled, not empty paving: most of the floor is within 1.5 m of something; the same outline as bare boxes is not
  const m2 = e.run('asset_critique', { name: 'z3_tier2' }).measures, m0 = e.run('asset_critique', { name: 'z3_tier0' }).measures;
  assert.ok(m2.used >= 0.65 && m0.used <= 0.15, `used ${m2.used} vs bare ${m0.used}`);
  assert.ok(m2.floor_m2 > 1700 && m2.floor_m2 < 2100, `the floor is the apron (52 x 36 m less the buildings and beds), not the skyline roofs: ${m2.floor_m2} m2`);
  assert.ok(m2.kinds >= 12 && m2.levels >= 3, `kinds ${m2.kinds}, levels ${m2.levels}`);
  assert.ok(!e.run('asset_critique', { name: 'z3_tier2' }).findings.some((f) => /mostly empty|bare test deck/.test(f.message)));
});

test('Z3 P7: buildings from a drawing have storeys, facades with glazing, a balcony and a canopy, roofs with a parapet and a kit', () => {
  const { e, rich, bare } = place();
  const b = rich.build.built, def = rich.def;
  assert.deepEqual(b['building terminal'], { tiers: 2, facades: 3, holes: 12, kit: 3 });
  assert.deepEqual(b['building tower'], { tiers: 2, facades: 2, holes: 5, kit: 2 });
  // glazing: every window cut through the wall has a pane; the balcony and the canopy slabs are there; the roof kit too
  assert.ok(count(def, /^pl:(terminal|tower)_.*_glass/) >= 17, `${count(def, /^pl:(terminal|tower)_.*_glass/)} glass panes for 17 window cuts`);
  assert.ok(count(def, /^pl:terminal_band_/) >= 2, 'the canopy and the balcony band');
  for (const k of ['hvac', 'antenna', 'solar']) assert.ok(count(def, new RegExp(`^pl:terminal_t1_kit_${k}`)) >= 1, `roof kit ${k}`);
  assert.ok(count(def, /^pl:terminal_.*parapet/) >= 4, 'parapets');
  assert.ok(count(def, /^pl:tower_t1_roof/) >= 1, 'the hip roof of the tower');
  // Z3 fix: a building with its own tiers and no `at` stands on the plan zone that names it (it was built at the
  // plan origin, on top of the pad); at:[0,0] keeps the drawn coordinates
  assert.ok(rich.build.notes.some((n) => /building tower: placed on its plan zone \(at:\[16,-15\]\)/.test(n)), JSON.stringify(rich.build.notes));
  const bpAt = (tower) => normArch({ ...richPlan(), buildings: { tower } }, planZones(richPlan())).B[0].at;
  assert.deepEqual(bpAt(TOWER), [16, -15]);
  assert.deepEqual(bpAt({ ...TOWER, at: [0, 0] }), [0, 0]);
  assert.deepEqual(bpAt({ ...TOWER, at: [3, 4] }), [3, 4]);
  // storeys: the drawn heights (3 x 3.4 m and 5 x 3.2 m plus roofs), against the plain volumes of the same plan zones
  const ids = (re) => def.parts.filter((p) => re.test(String(p.id ?? ''))).length;
  assert.ok(ids(/^pl:terminal_/) >= 60 && ids(/^pl:tower_/) >= 25, `parts ${ids(/^pl:terminal_/)} / ${ids(/^pl:tower_/)}`);
  assert.equal(bare.def.parts.filter((p) => /^pl:(terminal|tower)/.test(String(p.id ?? ''))).length, 2, 'the placeholder volumes are one part each');
  // each facade square on against its drawing
  const c = e.run('model_compare', { name: 'z3_tier2', views: ['buildings'] });
  assert.ok(c.views >= 20 && c.score >= 0.9, `${c.views} views, score ${c.score}`);
  for (const r of c.results) assert.ok(r.plan_iou >= 0.7, `${r.building} from above ${r.plan_iou}`);
});

test('Z3 P8: the plan drives the skyline (far blocks behind the place), the crowd (figures on their level) and the holograms', () => {
  const { e, rich } = place();
  const b = rich.build.built, def = rich.def;
  assert.equal(b.skyline, 9);
  assert.equal(b.crowd, 9);
  assert.equal(b.holo, 2);
  // the skyline stands where the plan drew it: far behind the apron (z about -70 to -85), tall
  assert.equal(count(def, /^pl:far_\d+_t0_mass$/), 9, 'nine far blocks');
  const size = boundsOf(e, 'z3_tier2');
  assert.ok(size[1] >= 24 && size[2] >= 90, `place bounds ${size} m reach the skyline`);
  // nine figures of three parts, standing on the apron (y = legs centre above 0) inside the drawn area
  const legs = def.parts.filter((p) => /^pl:queue_\d+_legs$/.test(String(p.id ?? '')));
  assert.equal(legs.length, 9);
  for (const p of legs) assert.ok(p.at[0] >= -12 && p.at[0] <= -5 && p.at[2] >= 6 && p.at[2] <= 9.5 && p.at[1] > 0.3 && p.at[1] < 0.6, `figure at ${p.at}`);
  // the holograms carry the runtime marker with their content
  const holo = def.parts.filter((p) => p.material?.emissive?.holo).map((p) => p.material.emissive.holo.content).sort();
  assert.deepEqual(holo, ['arrow', 'map']);
  // and the critique counts them as what they are
  const r = e.run('asset_critique', { name: 'z3_tier2' });
  assert.match(r.measures.richness, /layers 1 .*life 1 /);
});

test('Z3 X3: a cockpit from a drawing has its seat, stick, throttle, pedals, consoles with screens, a framed and glazed canopy, and the seat eye camera', () => {
  const e = engine();
  const bp = e.run('model_blueprint', { name: 'cp', blueprint: cockpitPlan() });
  assert.equal(bp.ok, true, JSON.stringify(bp.problems));
  assert.deepEqual(bp.counts['room cockpit'], { walls: 4, openings: 3, items: 8 });
  const r = e.run('model_build_place', { name: 'cp' });
  assert.deepEqual(r.built['room cockpit'], { walls: 4, openings: 3, ribs: 12, lights: 2, items: 8 });
  const def = e.models.get('cp');
  for (const it of ['seat', 'stick', 'throttle', 'pedals', 'dash', 'side_l', 'side_r', 'overhead']) assert.ok(count(def, new RegExp(`^pl:cockpit_it_${it}_`)) >= 1, `item ${it}`);
  assert.ok(count(def, /^pl:cockpit_it_seat_/) >= 12, 'the pilot seat is cushions, bolsters, a headrest and a pedestal, not a box');
  assert.equal(count(def, /^pl:cockpit_frame\d/), 3, 'a frame round each canopy pane');
  assert.equal(count(def, /^pl:cockpit_glass\d/), 3, 'a glass pane in each');
  assert.equal(count(def, /^pl:cockpit_rib/), 12);
  // the seat eye: inside the room, at sitting eye height, looking forward (+z) at the dash and the windscreen
  const cam = r.cameras[0];
  assert.equal(cam.label, 'eye seat');
  assert.ok(Math.abs(cam.pos[0]) < 0.05 && cam.pos[1] > 1.0 && cam.pos[1] < 1.4 && cam.pos[2] > -1.5 && cam.pos[2] < 0.2, JSON.stringify(cam.pos));
  assert.ok(cam.look[2] > cam.pos[2] + 2, 'looks along +z');
  assert.ok(r.triangles >= 8000, `${r.triangles} triangles`);
  // the room compared with its drawing
  const c = e.run('model_compare', { name: 'cp', views: ['rooms'] });
  const worst = Math.min(...c.results.flatMap((x) => x.worst.map((v) => v.iou)));
  assert.ok(c.score >= 0.9 && c.results[0].plan_iou >= 0.95 && worst >= 0.8, `room compare ${c.score}, worst wall ${worst}`);
});

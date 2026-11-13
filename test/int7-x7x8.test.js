// INT7: package X7 (skin detail on form faces, trench rails, turntable orbit inside set walls) working with package X8
// (cue fit cameras, trace, visible, sculpt) on neutral made-up shapes. Smoke renders: INT7_EVIDENCE=docs/plans/evidence/INT7.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG, encodePNG } from '../src/png.js';
import { camOf } from '../src/model/formcam.js';
import { buildForm } from '../src/model/form.js';
import { modelDefs } from '../src/modelops.js';
import { RenderService, PreviewError, setPreviewService, closePreview } from '../src/preview3/service.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-int7-'));
const EV = process.env.INT7_EVIDENCE || null;
const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
const storedForm = (e, name) => JSON.parse(JSON.stringify(modelDefs(e).get(name).blueprint.form));
const blank = (dir, W, H, v = 90) => { const f = path.join(dir, `blank${W}x${H}.png`); fs.writeFileSync(f, encodePNG(W, H, new Uint8ClampedArray(W * H * 4).fill(v))); return f; };

// a closed block 2 x 1 x 4 m (top and sides in 4 bays along z), seen by a known camera from +x +y +z
const TCAM = { pos: [3.2, 3, 5], look: [0, 0.4, 0], fov: 40, size: [800, 600] };
function block() {
  const points = {}, faces = [], zs = [-2, -1, 0, 1, 2];
  zs.forEach((z, k) => { points[`a${k}`] = [-1, 0, z]; points[`b${k}`] = [1, 0, z]; points[`c${k}`] = [1, 1, z]; points[`d${k}`] = [-1, 1, z]; });
  for (let k = 0; k < 4; k++) {
    const j = k + 1;
    faces.push([`d${k}`, `c${k}`, `c${j}`, `d${j}`], [`b${k}`, `a${k}`, `a${j}`, `b${j}`], [`c${k}`, `b${k}`, `b${j}`, `c${j}`], [`a${k}`, `d${k}`, `d${j}`, `a${j}`]);
  }
  faces.push(['a0', 'b0', 'c0', 'd0'], ['d4', 'c4', 'b4', 'a4']);
  return { mirror: false, points, masses: [{ id: 'body', faces, material: { color: '#9aa0a6' } }], cameras: { ref: { ...TCAM } } };
}
const tpx = (X) => camOf(TCAM).project(X).slice(0, 2).map((v) => Math.round(v * 100) / 100);
// drawn on the reference: a deck on the top, two panels on the +x flank (each crosses bay edges, so faces merge)
const DECK = [[-0.7, 1, -1.7], [0.7, 1, -1.7], [0.7, 1, 0.3], [-0.7, 1, 0.3]];
const FLANK = [[1, 0.15, -1.7], [1, 0.85, -1.7], [1, 0.85, -0.5], [1, 0.15, -0.5]];
const PORT = [[1, 0.15, 0.1], [1, 0.85, 0.1], [1, 0.85, 1.7], [1, 0.15, 1.7]];
const traceArgs = () => ({ cam: 'ref', mass: 'body', polys: [{ id: 'deck', pts: DECK.map(tpx), tone: 0.1 }, { id: 'flank', pts: FLANK.map(tpx) }, { id: 'port', pts: PORT.map(tpx) }] });
const GRILLE = (face) => ({ skin: face, op: 'cut', inset: 0.12, slats: { n: 6 }, frame: 0.04, sink: 0.1 });
const VIEW = { pos: [3.4, 3.2, 3.6], look: [0, 0.5, -0.3], fov: 40 };
const soft = (e, name, size = 256) => decodePNG(Buffer.from(e.run('model_preview', { name, renderer: 'software', views: [VIEW], size }).image));
const inPoly = (q, L) => { let s = false; for (let i = 0, j = L.length - 1; i < L.length; j = i++) if ((L[i][1] > q[1]) !== (L[j][1] > q[1]) && q[0] < ((L[j][0] - L[i][0]) * (q[1] - L[i][1])) / (L[j][1] - L[i][1]) + L[i][0]) s = !s; return s; };
/** Share of the pixels inside a polygon (pixels) darker than lo. */
function darkShare(img, L, lo) {
  let n = 0, d = 0;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) { if (!inPoly([x + 0.5, y + 0.5], L)) continue; n++; if (lum(img.data, (y * img.width + x) * 4) < lo) d++; }
  return d / Math.max(1, n);
}
// the grille's slatted area on the deck (inside its 0.12 m inset), as seen by the preview camera
const SLOTS = [[-0.56, 1, -1.56], [0.56, 1, -1.56], [0.56, 1, 0.16], [-0.56, 1, 0.16]];
const slotPoly = (size) => { const c = camOf({ ...VIEW, size: [size, size] }); return SLOTS.map((X) => c.project(X).slice(0, 2)); };

// ---- 1. X7 skin detail on facets an X8 trace made --------------------------------------------------------------
test('1: trace reports its facet ids; a framed slatted grille by that id, a camera-drawn skin cut inside a traced facet and decal marks on another build and render', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_form', { name: 'plain', form: block() });
  const tr = e.run('model_form', { name: 'plain', trace: traceArgs() });
  assert.deepEqual(tr.trace.ids, ['body.deck', 'body.flank', 'body.port'], JSON.stringify(tr.trace));
  assert.equal(tr.trace.not_projected, undefined);
  e.run('model_form', { name: 'tg', form: block() });
  e.run('model_form', { name: 'tg', trace: traceArgs() });
  // a region drawn through the fitted camera inside the traced port facet (pixels), stored as its plane
  const port = [[1, 0.3, 0.4], [1, 0.7, 0.4], [1, 0.7, 1.4], [1, 0.3, 1.4]].map(tpx);
  const [deck, flank] = tr.trace.ids;
  const r = e.run('model_form', { name: 'tg', patch: { masses: { body: {
    detail: [GRILLE(deck), { skin: { cam: 'ref', pts: port }, op: 'cut', slats: { n: 5, dir: 'v' }, sink: 0.05 }],
    decals: [{ face: flank, marks: [{ frame: [-0.4, -0.2, 0.4, 0.2], w: 0.03 }, { text: 'A7', at: [0, 0], h: 0.2, font: 'block' }] }],
  } } } });
  const m = r.masses.find((x) => x.mass === 'body');
  assert.deepEqual(m.skin, ['body.deck: cut placed 1 of 1', 'ref: cut placed 1 of 1'], JSON.stringify(m));
  assert.equal(m.skin_warnings, undefined, JSON.stringify(m.skin_warnings));
  assert.equal(m.closed, true);
  assert.equal(m.traced.facets, 3, JSON.stringify(m.traced));
  const st = storedForm(e, 'tg').masses[0].detail[1].skin;
  assert.ok(Math.abs(st.plane.n[0] - 1) < 1e-6 && Math.abs(st.plane.at[0] - 1) < 1e-6, `resolved onto the traced port facet's plane: ${JSON.stringify(st.plane)}`);
  assert.ok(st.uv.every((q) => Math.abs(Math.abs(q[0]) - 0.5) < 0.01 && Math.abs(Math.abs(q[1]) - 0.2) < 0.01), `outline in metres: ${JSON.stringify(st.uv)}`);
  // the traced facets keep their ids through the build that carries the detail
  const b = buildForm(storedForm(e, 'tg'));
  assert.ok(['body.deck', 'body.flank', 'body.port'].every((id) => b.masses[0].polys.some((p) => p.id === id)));
  // a wrong id names the closest traced one, for skin detail and for decals
  assert.throws(() => e.run('model_form', { name: 'tg', patch: { masses: { body: { detail: [GRILLE('body.dekc')] } } } }), /no face "body\.dekc".*did you mean "body\.deck"/);
  assert.throws(() => e.run('model_form', { name: 'tg', patch: { masses: { body: { detail: [], decals: [{ face: 'body.flnak', text: 'X' }] } } } }), /no face "body\.flnak".*did you mean "body\.flank"/);
  // render: the deck gets dark slots between lit slats; the traced deck alone is one tone
  if (EV) { fs.mkdirSync(EV, { recursive: true }); fs.writeFileSync(path.join(EV, 'check1-trace-skin.png'), Buffer.from(e.run('model_preview', { name: 'tg', renderer: 'software', views: [VIEW, { yaw: 60, pitch: 20 }], size: 512 }).image)); }
  const size = 256, L = slotPoly(size), a = soft(e, 'plain', size), g = soft(e, 'tg', size);
  const da = darkShare(a, L, 45), dg = darkShare(g, L, 45);
  console.log(`INT7 check 1: slot area ${JSON.stringify(L.map((q) => q.map(Math.round)))}, dark share traced only ${da.toFixed(3)}, with grille ${dg.toFixed(3)}`);
  assert.ok(dg > da + 0.05, `the grille shows dark slots on the traced deck: ${da} -> ${dg}`);
  // the traced facet's tone step survives the skin detail's cut (the boolean used to drop it with facet_tone)
  const t2 = traceArgs(); t2.polys[0].tone = 0.4;
  e.run('model_form', { name: 'tl', form: block() });
  e.run('model_form', { name: 'tl', trace: t2 });
  e.run('model_form', { name: 'tl', patch: { masses: { body: { detail: [{ ...GRILLE('body.deck'), inset: 0.35 }] } } } });
  e.run('model_form', { name: 'tk', form: block() });
  e.run('model_form', { name: 'tk', trace: traceArgs() });
  e.run('model_form', { name: 'tk', patch: { masses: { body: { detail: [{ ...GRILLE('body.deck'), inset: 0.35 }] } } } });
  // the deck surface left round the grille: inside the deck, outside the cut and its frame ring (0.35 - 0.04 m in)
  const cv = camOf({ ...VIEW, size: [size, size] }), pj = (Q) => Q.map((X) => cv.project(X).slice(0, 2));
  const outer = pj([[-0.69, 1, -1.69], [0.69, 1, -1.69], [0.69, 1, 0.29], [-0.69, 1, 0.29]]), inner = pj([[-0.45, 1, -1.45], [0.45, 1, -1.45], [0.45, 1, 0.05], [-0.45, 1, 0.05]]);
  const mean = (im) => { let s = 0, n = 0; for (let y = 0; y < im.height; y++) for (let x = 0; x < im.width; x++) { const q = [x + 0.5, y + 0.5]; if (inPoly(q, outer) && !inPoly(q, inner)) { s += lum(im.data, (y * im.width + x) * 4); n++; } } return s / n; };
  const ml = mean(soft(e, 'tl', size)), mk = mean(soft(e, 'tk', size));
  console.log(`INT7 check 1: deck surface round the grille, tone 0.4 ${ml.toFixed(1)} vs 0.1 ${mk.toFixed(1)}`);
  assert.ok(ml > mk + 10, `the deck's tone step survives the grille cut: ${ml} vs ${mk}`);
});

// ---- 2. X8 visible with X7 skin detail and trench rails --------------------------------------------------------
test('2: visible: a recessed grille on a traced facet and a railed trench are not reported as hidden by their own mass; shares match the plain masses', () => {
  const e = new Engine({ home: tmp() });
  const pod = { id: 'pod', box: { at: [0, 0.3, 2.9], size: [0.8, 0.6, 1.2] }, material: { color: '#b8bcc0' } };
  const plainF = block(); plainF.masses.push({ ...pod });
  e.run('model_form', { name: 'vp', form: plainF });
  e.run('model_form', { name: 'vp', trace: traceArgs() });
  const v0 = e.run('model_form', { name: 'vp', visible: { cam: 'ref' } }).visible;
  const detF = block(); detF.masses.push({ ...pod, detail: [{ trench: ['pod.box0_right'], d: 0.12, w: 0.05, rails: 2, plates: 1 }] });
  e.run('model_form', { name: 'vd', form: detF });
  e.run('model_form', { name: 'vd', trace: traceArgs() });
  e.run('model_form', { name: 'vd', patch: { masses: { body: { detail: [GRILLE('body.deck'), { skin: 'body.port', op: 'cut', inset: 0.1, sink: 0.2 }] } } } });
  const r = e.run('model_form', { name: 'vd', visible: { cam: 'ref' }, reply: 'full' });   // INT8: X10 lists only changed masses unless reply:"full"
  const row = (v, id) => v.masses.find((x) => x.mass === id);
  console.log(`INT7 check 2: plain ${JSON.stringify(v0.masses)}; detailed ${JSON.stringify(r.visible.masses)}`);
  assert.equal(r.visible.warnings, undefined, JSON.stringify(r.visible));
  for (const id of ['body', 'pod']) {
    assert.ok(row(r.visible, id).visible > 0.9, `${id} is seen: ${JSON.stringify(row(r.visible, id))}`);
    assert.ok(Math.abs(row(r.visible, id).visible - row(v0, id).visible) < 0.02, `${id}: detail on its own faces does not change what covers it`);
    assert.ok(!(row(r.visible, id).covered_by || []).some((c) => c.mass === id), 'a mass never covers itself');
  }
  const m = r.masses.find((x) => x.mass === 'body');
  assert.deepEqual(m.skin, ['body.deck: cut placed 1 of 1', 'body.port: cut placed 1 of 1']);
  // overlay: one occlusion line
  const file = blank(tmp(), 800, 600);
  const o = e.run('model_form', { name: 'vd', merge: { cameras: { ref: { ...TCAM, image: file } } }, overlay: { cam: 'ref' } });
  assert.equal(o.occlusion, 'from ref every mass is mostly seen');
});

// ---- 3. X8 sculpt mass with X7 skin detail, wear, facet_tone and an edge highlight ------------------------------
const HANDLE = [[0, 0], [0.35, 0.04], [0.5, -0.6], [0.42, -1.2], [0.12, -1.25], [-0.04, -0.6]];   // a made-up handle side outline [z, y] m
test('3: a sculpted mass takes wear (wear_drawn), facet_tone, skin detail on its flat side and an edge highlight on its chamfer band', () => {
  const e = new Engine({ home: tmp() });
  const mass = (extra = {}) => ({ id: 'handle', material: '#5a6068', sculpt: { outline: HANDLE, width: 0.3, crown: 0.45, facets: 2, ...extra.sculpt }, ...extra.mass });
  e.run('model_form', { name: 'sp', form: { mirror: false, masses: [mass()] } });
  const r = e.run('model_form', { name: 'sc', form: { mirror: false, masses: [mass({
    sculpt: { edge_highlight: 0.5 },
    mass: { wear: { amount: 0.6, edges: 0.8 }, facet_tone: 0.3, detail: [{ skin: 'handle.sc_side_r', op: 'cut', pts: [[-0.12, -0.3], [0.12, -0.3], [0.12, 0.3], [-0.12, 0.3]], slats: { n: 5 }, frame: 0.02, sink: 0.04 }] },
  })] } });
  const m = r.masses[0];
  console.log(`INT7 check 3: ${JSON.stringify({ sculpted: m.sculpted, wear_drawn: m.wear_drawn, skin: m.skin, surface_warnings: m.surface_warnings })}`);
  assert.ok(m.closed && !m.self_intersections, JSON.stringify(m));
  assert.deepEqual(m.skin, ['handle.sc_side_r: cut placed 1 of 1']);
  assert.equal(m.skin_warnings, undefined, JSON.stringify(m.skin_warnings));
  assert.match(m.sculpted.edge_highlight, /^30 chamfer faces in #[0-9a-f]{6}$/);
  // wear: edges come from the sculpt's own creases (the crown steps meet at 45 deg)
  const we = /edges 0\.8 on (\d+) faces/.exec(String(m.wear_drawn));
  assert.ok(we && Number(we[1]) > 0 && /wear 0\.6 on \d+ faces/.test(m.wear_drawn), `wear_drawn: ${m.wear_drawn}`);
  assert.equal(m.surface_warnings, undefined, JSON.stringify(m.surface_warnings));
  // the chamfer faces carry the brighter colour, the flat sides the mass colour
  const b = buildForm(storedForm(e, 'sc')), P = b.masses[0].polys;
  const hl = P.filter((p) => /\.sc_(rim|[rl]\d)/.test(p.id)), side = P.find((p) => p.id === 'handle.sc_side_l');
  assert.ok(hl.length === 30 && hl.every((p) => p.mat !== '#5a6068' && /^#/.test(p.mat)) && side.mat === '#5a6068', `${hl.length} ${hl[0]?.mat} ${side?.mat}`);
  // a library material: a tone step up instead of a colour
  const lib = e.run('model_form', { name: 'sl', form: { mirror: false, masses: [{ id: 'handle', material: 'gunmetal', sculpt: { outline: HANDLE, width: 0.3, edge_highlight: 0.3 } }] } });
  assert.match(lib.masses[0].sculpted.edge_highlight, /one tone step up \(\+0\.3;/);
  // render: the chamfer band reads brighter than on the plain sculpt (software, same view)
  const view = { pos: [1.6, -0.2, 1.2], look: [0, -0.6, 0.2], fov: 40 };
  const img = (n) => decodePNG(Buffer.from(e.run('model_preview', { name: n, renderer: 'software', views: [view], size: 192 }).image));
  const mean = (im) => { let s = 0, k = 0; for (let i = 0; i < im.data.length; i += 4) { const l = lum(im.data, i); if (l > 8) { s += l; k++; } } return s / Math.max(1, k); };
  const p0 = img('sp'), p1 = img('sc');
  console.log(`INT7 check 3: mean lit luminance plain ${mean(p0).toFixed(1)}, highlighted + worn ${mean(p1).toFixed(1)}`);
  assert.ok(mean(p1) > mean(p0) + 2, 'the highlighted chamfer band lifts the lit mean');
  // facet_tone reaches the sculpted faces: the same mass without it renders differently
  const det = storedForm(e, 'sc').masses[0], { facet_tone: _ft, ...noTone } = det; // eslint-disable-line no-unused-vars
  e.run('model_form', { name: 'sn', form: { mirror: false, masses: [noTone] } });
  const p2 = img('sn');
  let diff = 0; for (let i = 0; i < p1.data.length; i += 4) if (Math.abs(lum(p1.data, i) - lum(p2.data, i)) > 3) diff++;
  assert.ok(diff > 200, `facet_tone changes the sculpted faces: ${diff} px differ`);
  if (EV) { fs.mkdirSync(EV, { recursive: true }); fs.writeFileSync(path.join(EV, 'check3-sculpt-skin-wear.png'), Buffer.from(e.run('model_preview', { name: 'sc', renderer: 'software', views: [view, { yaw: 300, pitch: 20 }], size: 512 }).image)); }
  // to_form keeps a blueprint side path's edge_highlight
  e.run('model_blueprint', { name: 'gp', blueprint: { units: 'm', views: { side: { paths: [{ id: 'grip', pts: HANDLE, depth: [-0.15, 0.15], bevel: 0.02, edge_highlight: 0.4, material: '#5a6068' }] } } } });
  const tf = e.run('model_form', { name: 'gp', to_form: { part: 'grip', style: 'sculpt', facets: 2, material: '#5a6068' } });
  assert.match(tf.masses.find((x) => x.mass === 'grip_sculpt').sculpted.edge_highlight, /chamfer faces in #/);
});

// ---- 4. an X8 cue fit camera in X7's turntable and in overlay ----------------------------------------------------
const LEVEL = { pos: [0, 1.6, 6], look: [0.4, 1.6, 0], fov: 42, size: [1200, 800] };
function levelCues() {
  const c = camOf(LEVEL), pr = (X) => c.project(X).slice(0, 2).map((v) => Math.round(v * 100) / 100), seg = ([a, b]) => [pr(a), pr(b)];
  return { ground: { a: [seg([[-2, 0, -1], [-2, 0, 3]]), seg([[2, 0, -1], [2, 0, 3]])] }, vertical: [seg([[-2, 0, -1], [-2, 1.2, -1]]), seg([[2, 0, 0], [2, 1, 0]]), seg([[1, 0, -2], [1, 2, -2]])], right_angle: [[pr([-1, 0, 2.5]), pr([-1, 0, 0]), pr([1.5, 0, 0])]], length: { a: pr([-2, 0, 3]), b: pr([2, 0, 3]), metres: 4 } };
}
const cueForm = (image) => ({ mirror: false, masses: [{ id: 'b', box: { at: [1.6, 0.5, 0], size: [1, 1, 1.6] }, material: { color: '#c8ccd0' } }], cameras: { ref: { size: LEVEL.size, ...(image ? { image } : {}), fit: { from: levelCues() } } } });
test('4: a cue fit camera id drives the turntable (orbit about the model centre, not its look point) and the overlay', () => {
  const home = tmp(), e = new Engine({ home });
  e.run('model_form', { name: 'cf', form: cueForm(blank(home, 1200, 800)) });
  const r = e.run('model_preview', { name: 'cf', renderer: 'software', views: 'turntable:4', view: { fit: 'ref' }, size: 96 });
  const px = r.views.map((v) => v.pixels);
  console.log(`INT7 check 4: turntable pixels ${px}`);
  assert.ok(Math.min(...px) > 150, JSON.stringify(r.views));
  for (const [i, j] of [[0, 2], [1, 3]]) assert.ok(Math.abs(px[i] - px[j]) <= 0.1 * Math.max(px[i], px[j]), `cells ${i} and ${j} see the model the same size: ${px}`);
  const o = e.run('model_form', { name: 'cf', overlay: { cam: 'ref', size: 400 } });
  assert.ok(fs.existsSync(o.overlay), JSON.stringify(Object.keys(o)));
  assert.equal(o.occlusion, 'from ref every mass is mostly seen');
});

const REQUIRE = /^(1|true|yes)$/i.test(process.env.AGENT_ART_PREVIEW_REQUIRE || '');
let skipB = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (err) { if (err instanceof PreviewError && err.unavailable && !REQUIRE) skipB = `no browser for the three.js preview: ${err.message}`; else throw err; }
  await s.close();
}
after(() => closePreview());
test('4: a cue fit turntable cell whose camera stands behind a set wall hides that wall (three.js)', { skip: skipB || false, timeout: 300_000 }, async () => {
  const s = new RenderService(), old = setPreviewService(s);
  try {
    const home = tmp(), e = new Engine({ home });
    e.run('model_form', { name: 'cw', form: cueForm(null) });
    // the fitted camera stands at z ~6; turned 180 deg about the model centre it stands at z ~ -6, behind the back wall at -2.5
    const r = await e.run('model_preview', { name: 'cw', renderer: 'three', views: 'turntable:4', view: { fit: 'ref' }, look: 'bay', set: { kind: 'hangar_floor', walls: { sides: ['back'], distance: 2.5 } }, size: 128 });
    const img = decodePNG(Buffer.from(r.image));
    console.log(`INT7 check 4 (three): sheet ${img.width}x${img.height}, views ${JSON.stringify(r.views)}`);
    if (EV) { fs.mkdirSync(EV, { recursive: true }); fs.writeFileSync(path.join(EV, 'check4-cuefit-turntable-wall.png'), Buffer.from(r.image)); }
    const cells = (r.views || []).map((v) => v.pixels).filter((x) => typeof x === 'number');
    if (cells.length === 4) assert.ok(cells[2] > 0.5 * cells[0], `the model shows from behind the wall: ${cells}`);
    else assert.ok(r.image, 'a sheet');
  } finally { setPreviewService(old); await s.close(); }
});

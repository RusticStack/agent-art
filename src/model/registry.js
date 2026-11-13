// Part type registry: BUILDERS, the baked part, one-line usage signatures (PART_DOCS / PART_COMMON)
// and the generated-texture types (moved from model3d.js).
//
// sweep / greeble / hull / structures import the Mesh helpers back through model3d.js. Their
// builders are function declarations (hoisted), so BUILDERS can list them whichever module loads
// first, exactly as before the split.
import { Mesh as JoinMesh } from './mesh.js';
import { limb } from './limb.js';
import { housing } from './housing.js';
import { sweep } from '../sweep.js';
import { greeble } from '../greeble.js';
import { hull } from '../hull.js';
import { truss, beam, revolve, dome, rock, wingPanel, catwalk, landingPad, neon, signBox, holo, fogCard, light, marker, container, decal } from '../structures.js';
import { block, wedge, plane } from './box.js';
import { cylinder, lathe } from './round.js';
import { extrude, shape } from './outline.js';
import { arch, vault, stairs, roof, corner, pillar, balustrade, rubble } from './architecture.js';
import { airfoil } from '../shipwing.js';
import { loft2, ribbon } from './loft2.js';
import { facet, plate } from './facet.js';
import { sculpt } from './sculpt.js';
import { build_hull } from './buildhull.js';
import { formPart } from './form.js';
import { cloth } from './cloth.js';
import { figure } from './figure.js';
import { shell, facetPlus } from './shell.js';
import { layerPlates, roundedPlate } from './layers.js';
import { bpDecal, applyWear } from './bpdecal.js';
import { bpShape } from './bpshapemesh.js';
import { bpLoft } from './bploftmesh.js';
import { formWear } from './wearform.js';
import { unknownMessage, knownOptions, splitKeys, ignoredNotes, anyTypeOption } from './options.js';
import { platform, arc_beam, colonnade, canopy_roof, curved_wall, glass_tower, railing, kerb, ramp_path, stair_path } from '../arch/parts.js';
import { ARCH_DOCS } from '../arch/docs.js';
import { tree, shrub, hedge, flower_bed, grass, potted_plant } from '../plants/plants.js';
import { paving, deck, planter_bed, pool, channel, fountain } from '../ground/parts.js';
import { GROUND_DOCS } from '../ground/docs.js';
import { fxPart } from '../fx3d/part.js';
import { scatterPart } from '../fx3d/scatter.js';
import { terrace, fence } from '../place/parts.js';
import { relief, marking } from '../place/relief.js';
import { branching, foliage, drawn_tree, rock_stack, tufts } from '../place/vegetation.js';
import { PLACE_DOCS } from '../place/docs.js';
import { T1_BUILDERS, T1_DOCS } from '../arch/t1parts.js';

/**
 * Keys the sweep builder (src/sweep.js) reads that no table names: the aliases of r / r_end / sides and the rounding
 * options of a custom profile. Everything else it reads is in PART_DOCS.tube, LENGTHS.sweep or NOT_LENGTH.sweep.
 */
// X10: edge_highlight is read by the part pipeline (build.js) on any part; on a round rod it finds no bevel faces
const SWEEP_READS = new Set(['radius', 'radius_end', 'segments_around', 'smooth_profile', 'corner_radius', 'spline', 'tolerance', 'arc_segments', 'edge_highlight']);
/** X10: the store-time check of a sweep / tube part (the same rule checkedSweep applies at build). -> message or null */
export function sweepOptionProblem(a) {
  const docs = { PART_DOCS, PART_COMMON }, what = a.type === 'sweep' ? 'sweep' : 'tube';
  const known = new Set([...knownOptions(what, docs), ...SWEEP_READS]);
  const { typo } = splitKeys(a, known, (k) => anyTypeOption(k, docs));
  return typo.length ? unknownMessage(typo, what) : null;
}
/** Sweeps and tubes: a key no part type knows is an error naming the nearest option; one another type uses is a note. */
function checkedSweep(a, ctx) {
  const docs = { PART_DOCS, PART_COMMON }, what = a.type === 'sweep' ? 'sweep' : 'tube';
  const known = new Set([...knownOptions(what, docs), ...SWEEP_READS]);
  const { typo, other } = splitKeys(a, known, (k) => anyTypeOption(k, docs));
  if (typo.length) throw new Error(`${unknownMessage(typo, what)}. Options: art_help {topic:"3d"} (tube)`);
  const m = sweep(a, ctx);
  if (other.length) m.notes = [...ignoredNotes(other, what), ...(m.notes || [])];
  return m;
}
export const BUILDERS = {
  platform, arc_beam, colonnade, canopy_roof, curved_wall, glass_tower, railing, kerb, ramp_path, stair_path, // E2 curved architecture (src/arch)
  paving, deck, planter_bed, pool, channel, fountain, // E3 ground and water (src/ground)
  extrude, lathe, plane, cylinder, arch, vault, stairs, roof, corner, rubble, shape, balustrade, wedge,
  box: block({ fromTexture: true }),
  inset: block({ fromTexture: true }),
  wall: block({ w: 32, h: 64, d: 8, color: '#9a948a' }),
  floor: block({ w: 32, h: 4, d: 32, color: '#6e6a62', topAtZero: true }),
  slab: block({ w: 32, h: 4, d: 32, color: '#6e6a62' }),
  ledge: block({ w: 32, h: 4, d: 12, color: '#a8a296' }),
  pillar: pillar(false),
  column: pillar(true),
  sweep: checkedSweep, tube: checkedSweep, greeble,
  hull, truss, beam, revolve, dome, rock, wing_panel: wingPanel, catwalk, landing_pad: landingPad, neon, sign: signBox, holo, fog_card: fogCard, light, marker, container, decal,
  // E4 vegetation (src/plants): one call per plant kind
  tree, shrub, hedge, flower_bed, grass, potted_plant,
  facet, plate, // V3 faceted hard surface (src/model/facet.js)
  sculpt, build_hull, // V3b sculpted surfaces and blueprint hulls (src/model/sculpt.js, buildhull.js)
  form: formPart, // FM1 surfaces stated directly: named points, faces, ridges (src/model/form.js)
  cloth, // X4 faceted ground sheet: folds, fold lines, curled edges, tone, marks (src/model/cloth.js)
  shell, // W3 shell panels over a station body (src/model/shell.js)
  figure_piece: figure, // O1 characters / creatures from a turnaround sheet (src/model/figure.js)
  fx: fxPart, // F1 faceted 3D effects frozen at time t (src/fx3d/part.js)
  rock_scatter: scatterPart, // T2 (F1): rocks / asteroids / debris scattered (src/fx3d/scatter.js)
  terrace, fence, relief, marking, branching, foliage, drawn_tree, rock_stack, tufts, // P1 place parts (src/place)
  ...T1_BUILDERS, // T1 interiors and places (src/arch/t1parts.js)
};
// W3: plate layers:[..] = stepped layers from the plate's own outline (src/model/layers.js)
BUILDERS.plate = (a0, ctx) => {
  const a = roundedPlate(a0); // W3: round / round_holes
  let m;
  if (a.layers === undefined || a.layers === null) m = plate(a, ctx);
  else { const [first, ...rest] = layerPlates(a); m = plate(first, ctx); for (const L of rest) m.add(plate(L, ctx)); }
  // W3c: wear {amount, seed} = smudged faces and worn bevels (painted metal); the plate normal tells faces from bevels
  if (a.wear) m = applyWear(m, a.wear, { xz: [0, 1, 0], xy: [0, 0, 1], zy: [1, 0, 0] }[a.plane ?? 'xz'] ?? [0, 1, 0]);
  if (a.wear && typeof a.wear === 'object') m = formWear(m, a.wear); // W3d: edges / cavity / streaks by form
  return m;
};
BUILDERS.limb = limb; // Y1: a body drawn as centrelines with a section that changes along them (src/model/limb.js)
BUILDERS.housing = housing; // Y5: stacked boxes and tubes as one body with windows and ribs (src/model/housing.js)
BUILDERS.web = () => new JoinMesh(); // Y5: a web between two parts: empty here, built once both are placed (build.js)
BUILDERS.body = () => new JoinMesh(); // Y1: a joined body: empty here, filled from its parts after they are placed (build.js joinBody)
BUILDERS.bp_decal = bpDecal; // W3c: blueprint decals (src/model/bpdecal.js)
BUILDERS.wrap_decal = () => new JoinMesh(); // Z1 (L11): a decal laid on the finished parts: empty here, built after cuts and joins (build.js, src/model/decalwrap.js)
// W3d: shaped blueprint volumes (profile stations, taper, intersect with other views; src/model/bpshape.js)
BUILDERS.bp_loft = (a, ctx) => { const m = bpLoft(a, ctx); return a.wear ? formWear(applyWear(m, a.wear, { side: [1, 0, 0], top: [0, 1, 0], front: [0, 0, 1] }[a.view ?? 'side'] ?? [1, 0, 0]), typeof a.wear === 'object' ? a.wear : {}) : m; }; // HS1
BUILDERS.bp_shape = (a, ctx) => { const m = bpShape(a, ctx); return a.wear ? formWear(applyWear(m, a.wear, { side: [1, 0, 0], top: [0, 1, 0], front: [0, 0, 1] }[a.view ?? 'side'] ?? [1, 0, 0]), typeof a.wear === 'object' ? a.wear : {}) : m; };
// W3d: a revolved part takes wear {edges, cavity, streaks} too (blueprint revolve paths)
BUILDERS.revolve = (a, ctx) => { const m = revolve(a, ctx); return a.wear && typeof a.wear === 'object' ? formWear(m, a.wear) : m; };
// W3: facet shells:[..] = shell panels over the facet's own stations, built with the body (one part); smooth / sharp
BUILDERS.facet = (a, ctx) => facetPlus(a, ctx, facet);
BUILDERS.god_ray = (a, ctx) => fogCard({ falloff: 'beam', w: 32, h: 128, opacity: 0.3, ...a }, ctx);
BUILDERS.prism = (a, ctx) => cylinder({ segments: 6, flat: true, ...a }, ctx);
BUILDERS.cone = (a, ctx) => cylinder({ r_top: 0, ...a }, ctx);
BUILDERS.airfoil = airfoil;
// loft v2 (P1.4) when the part has sections, a spine or a named section shape; the old two-section loft otherwise
BUILDERS.loft = (a, ctx) => {
  if (a.sections !== undefined || a.spine !== undefined || a.shape !== undefined) return loft2(a, ctx);
  // the old loft: a misspelt loft v2 option (sectons, spne) would silently build the old loft instead
  const docs = { PART_DOCS, PART_COMMON };
  const { typo, other } = splitKeys(a, knownOptions('loft', docs), (k) => anyTypeOption(k, docs));
  if (typo.length) throw new Error(`${unknownMessage(typo, 'loft')}. The two-section loft takes points, d, scale_end, shift_end, about, plane; sections / spine / shape start loft v2: art_help {topic:"3d", section:"curved-bodies"}`);
  const m = shape({ scale_end: 0.5, ...a }, ctx);
  const v2 = OLD_LOFT_IGNORES.filter((k) => a[k] !== undefined).map((k) => ({ key: k, near: null }));
  const notes = [...ignoredNotes(other, 'loft'), ...v2.map((x) => `option "${x.key}" belongs to loft v2 (give sections, spine or shape) and does nothing on the two-section loft (points + d)`)];
  if (notes.length) m.notes = [...notes, ...(m.notes || [])];
  return m;
};
const OLD_LOFT_IGNORES = ['scale_along', 'twist', 'around', 'rings', 'cap_length', 'resample'];
BUILDERS.ribbon = ribbon;
// baked: a processed mesh stored by art_model boolean / remesh / decimate (<models>/<mesh>.mesh.bin).
// Not in BUILDERS: it needs the model store (ctx.baked), like type "model".
const bakedPart = (a, ctx) => {
  if (!ctx.baked) throw new Error('baked parts need the model store (art_model)');
  return ctx.baked(a.mesh).clone();
};

/** One-line signatures (art_help topic 3d + error hints). px units; ? = optional. */
export const PART_DOCS = {
  floor: 'w?:32,d?:32,h?:4 (top at y=0), texture|top|side|faces, broken? (eroded edges), holes?',
  wall: 'w?:32,h?:64,d?:8 (thickness), texture|faces{front,back,left,right,top}|side|top, broken?:{amount,step,seed}, holes?:<mask canvas>, res?:1 (outline sampling px), style?:"voxel" (blocky ruins)',
  corner: 'w?:32,h?:64,d?:8: L-shaped wall on the back+left cell edges',
  pillar: 'w?:12,h?:64,base?:4,capital?:4,flare?:2 (square)',
  column: 'same as pillar, round shaft (segments?:8)',
  arch: 'span?:16,spring?,point?:1 (1 gothic, 0.5 round),border?,w?,h?,d?:8,style?:frame|solid|ring,segments? (auto from size), broken?, holes?, voxel?',
  vault: 'span?:64,border?:8 (thickness),d?:32 (length),spring?:0,point?:1',
  stairs: 'steps?:4,rise?:8,run?:8,w?:32, tread?|riser?|side?|texture',
  ledge: 'w?:32,h?:4,d?:12 (box)',
  balustrade: 'w?:32,h?:16,d?:6,rail?:3,count?,baluster?:<profile canvas for lathe>',
  roof: 'w?:32 (ridge length),d?:32 (span),h?:16 (rise),style?:gable|shed, texture (slopes),side (gables)',
  rubble: 'w?:32,d?:32,count?:8,size?:[3,8],seed?,flatness?,tilt?',
  box: 'w,h,d (default texture size), texture|faces|top|side, tile?:true, broken?, holes?, taper?:s|[sx,sy] (front +z face scaled about its centre: noses), bevel?:px | {width, segments} | "auto" (rounded edges+corners; art_help 3d section normals), insets?:[{face,rect,depth,texture?,side?,chamfer?}] (taper or insets, not both; chamfer: a 45 deg rim on a recess)',
  wedge: 'w?:32,h?:16,d?:32, top_w?:w, top_d?:0 (0 = ridge), shift?:[x,z] (top centre; default flush with the back face = ramp sloping down to the front), texture|faces',
  inset: 'box (w,h,d,texture|faces) with one panel: face?:front|back|left|right|top|bottom, rect:[u,v,w,h] px from the face top-left as seen from outside, depth?:2 (> 0 recess, < 0 raised), panel?:<texture> (panel floor, fitted once), inset_side? (panel walls); more panels: insets:[{face,rect,depth,texture,side}]',
  cylinder: 'r?,h?,r_top?,r_bottom? (frustum; 0 = cone point),segments?:12,flat?,texture|side,cap|top|bottom, tile?:true, wrap?:once|repeat (once = one copy round, centred on +z; repeat = repeat?:n copies, seamless), u_offset?:0 (turns, + = toward +x), bevel?:{width, segments}|"auto" (rims)',
  cone: 'cylinder with r_top:0 (r = base radius)',
  prism: 'cylinder with segments:6 flat',
  plane: 'texture,w?,h? (texture size), facing?:front|up, double_sided?, tile?',
  shape: 'points:[[x,y,r?],...] (r = corner radius; [x,y,{r,n,chamfer,bezier,spline}], n = arc segments of that corner),corner_radius?,spline?:true|[i..],tolerance?,d?:8,plane?:xy (outline x,y; depth z centred)|xz (outline x,z; height y from 0)|zy (side profile [z,y]; thickness x centred), scale_end?:[sx,sy] + shift_end?:[x,y] + about?:[x,y] (loft: far cross-section scaled; xy far = +z front, xz = top, zy = -x), texture|faces, bevel?:{width, segments}|"auto" (cap rims)',
  loft: 'shape with scale_end (default 0.5): points (rounded corners as in shape),d,plane?,scale_end?:[sx,sy],shift_end?,about? (default bbox centre); e.g. a hull narrowing toward the nose. Loft v2 (any section count, bent spine): spine?:[[x,y,z],..]|{points,curve?,tangents?,closed?}, sections:[{at?:0..1, points|shape:circle|ellipse|rect|superellipse|airfoil|teardrop, w?, h?, r?, scale?, twist?, offset?:[x,y]}], scale_along?|twist? (number, [start, end, ..] evenly spaced, or [[t,v],..]; plain scale = placement), caps?:flat|round|point|open|{start,end}, up?:auto|world|[x,y,z], around?, resample?:false (sections matched point for point, no arc-length resampling), rings?, length? (no spine): art_help 3d section curved-bodies. bevel?:{width, segments}|"auto" on the two-section loft only (cap rims)',
  ribbon: 'path:[[x,y,z],..] (or spine), width?:48|[w0, w1, ..]|[[t,w],..], thickness?:6|[t0, t1, ..]|[[t,th],..], corner_radius? (edge round, default thickness/2), up?:world, bank?:deg|[[t,deg],..], end?:round|taper|cut, taper?:0.15: roofs, canopies, bands',
  extrude: 'canvas,frame?,layer?,region?,depth?:4,center?:true, depth_map?:<canvas> (luminance = thickness, voxel relief), levels?, invert?, min_depth?:1, mode?:voxel',
  lathe: 'canvas (right-half profile),axis?:0,segments?:12,smooth?,simplify?:0.75 px (0 = exact pixel steps),texture?,wrap?,cap?',
  tube: 'path:[[x,y,z],..] | from+to (+sag px = hanging cable), curve?:linear|catmull|bezier, segments?:6, r?:2, r_end? (taper), sides?:8, profile?:[[x,y,r?],..] (custom section, x side, y up; r / corner_radius / spline round it as in shape; spline = the PROFILE, not the path: path smoothing = curve), twist? deg, caps?:true|start|end|false, closed?, up?:[x,y,z]|"auto"|"world" (which way the profile y faces at the start; default world up, and for a path that starts straight up the direction of its first bend, round tubes -Z; auto: a path that starts vertical keeps the profile level once it levels out), texture (u around x wrap?, v world px along) | trim:"sheet:strip", bevel? (capped ends)',
  sweep: 'same as tube (profile sweeps: conduits, railings, rails, hoses; spline = the profile, not the path: path smoothing = curve)',
  greeble: 'w?:64,d?:64 region on y=0 facing +y, seed?, density?:0.45 (0..1 covered), size?:[3,12] px, height?:[1,4], kinds?:[panel vent pipe conduit antenna bolts hatch heatsink nozzle dome cables tank block | "model:<name>"] or {kind:weight}, grid? px (snap), align?:grid|free, gap?:1, margin?:1, avoid?:<mask canvas>|[[u,v,w,h]], texture|color, dark?, accent?, textures?:{<kind>|main|dark|accent}, drop_lod?:auto (<= 2 px tall at LOD 1, else 2), instanced? (GPU instancing). On box/wall/floor/slab/ledge: greeble:{face, ...} | greebles:[..]',
  hull: 'length?:320,width?:96,height?:48, plan?:[[t,half_w],..] (t 0 tail .. 1 nose), profile?:[[t,top,bottom],..], sections?:[[t,section],..]|section? (exponent 2 ellipse..8 boxy | round|pill|soft_box|diamond|box|hex|wedge|keel|flat_bottom | {points:[[x,y],..] unit, chamfer?, n?, n_bottom?}), rings?, segments?:16, crease?:40 deg, interp?:smooth|linear, panel_lines?:{rings:[t..], every?:px, seams:[u..], width:1.5, depth:1, from?, to?}, plates?:[{t:[a,b], u:[a,b], lift:1.5, texture?, mirror?:true}], carve?:{mask, depth, texture?}, texture|color, groove?, plate_texture?, cap?, uv?:tile|fit (livery canvas once over the hull), caps?:true|false|nose|tail. v2: profile?:teardrop|pod|bullet|cylinder|wedge|box_soft|lifting_body (+ nose, tail, max_at, belly), camber?|spine?, plan_left?, branches?:[{..hull, at, rotate, mirror}] (art_help 3d section curved-bodies)',
  truss: 'from+to | length,axis?:x|y|z, w?:12,h?, section?:box|tri|flat, style?:warren|pratt|x|k|none, bay?, chord?, brace?, frames?, texture|brace_texture',
  beam: 'from,to,s?:3 (thickness),sides?:4,caps?:true',
  revolve: 'profile:[[r,y,radius?],..] px (radius fillets that corner; corner_radius?, spline?, tolerance? as in shape: art_help 3d section rounded-2d), segments?:16, arc?:360, smooth?:true, wrap?, inside?:true|"only"',
  dome: 'r,h?:r,sphere?,rings?:4,segments?:12',
  rock: 'w?:64,h?:40,d?,seed?,detail?:1..3,rough?:0.25,flat_top?:0.15 (faceted boulder / outcrop for anchors)',
  wing_panel: 'span?:48,root?:40,tip?,sweep?,thick?:4,tip_thick?,dihedral?:0 (90 = fin),section?:hex|diamond|flat, bevel? (edges)',
  airfoil: 'one lofted wing panel with a real section (ship_wing builds these): span,root,tip | chord:[[s,len]],sweep?:25 deg | le:[[s,z]],thickness?:0.11 (t/c, min 0.04),tip_thickness?,section?:symmetric|cambered|flat_bottom|lens|wedge|hex,dihedral?,twist?,tip_shape?:square|rounded|raked,tip_size?,s?:[s0,s1],c?:[c0,c1] (span / chord window)',
  catwalk: 'len?:96 (along z),w?:40,deck?:2,texture? (default see-through grate),rails?:both|left|right|none,rail_h?:34,post_every?:32,kick?:true',
  landing_pad: 'w?:192,h?:4,round?,mark?:"H"|"07",lights?:8,color?,line?,hazard?,light_color?',
  decal: 'kind?:text|logo|arrow|chevrons|stripes, text?, font?:3x5|5x7|7x9, px?:0.5 (model px per decal pixel), color?, color2? (stripes / second colour), bg?, dir?:left|right|up|down (arrow), count?:3 (chevrons), len? (stripes), stencil? (stencil bridges), glow? (emissive): one alpha-cut quad facing +z, place it 0.2 px off a surface',
  neon: 'text+font?:5x7|3x5|7x9 | canvas (1 px strokes) | strokes:[[[x,y],..]], px?:4 (model px per glyph pixel), r?:0.9, sides?:6, color, backing?:true (emissive tubes + a light marker)',
  sign: 'text,h?:24,w?,d?:4,color?,bg?,font?,frame?,double? (lit sign box: emissive text face)',
  holo: 'w?:32,h?:24,text?,color?,opacity?:0.7 (additive hologram card, double-sided)',
  fx: 'kind?:smoke|dust|explosion|exhaust|trail|flash|sparks|tracer|ripple|debris|embers, t?:0 (s; preview fx_time sets every fx), dir?, path?:[[x,y,z],..] (smoke trail), count?, life?, size?|[birth,death], length?, radius?, speed?, spread?:0..1, gravity?, drag?, spin?, hot?, ramp?:[colours, hot first], blend?:solid|additive, shape?:puff|rock|cone|spike|shard|streak|tile, seed?, soft?:0..1 (faded core + soft shell), socket?:<model socket> (chunky faceted pieces + an fx marker for the runtime: art_help 3d section fx3d)',
  rock_scatter: 'layout?:ground|field|ring, count?:24, size?:[min,max] m, r?:4 m | [r0,r1] (ring), box?:[w,(h,)d], h? (ring thickness), kind?:mix|boulder|rock|slab|shard|pebble|potato|binary|cratered, variants?:6, spacing?:true, colors?:[..], detail?:0..2, seed? (faceted rocks, asteroids, debris)',
  fog_card: 'w?:48,h?:96 (hangs down from y=0),cross?:2,falloff?:radial|vertical|beam,color?,opacity?:0.35,steps?:5,dir? (additive fake volumetric)',
  god_ray: 'fog_card with falloff:"beam" (light shaft)',
  marker: 'kind:"spawn"|"door"|"nav"|...,data?:{},dir? (empty node + extras.marker)',
  container: 'w?:40,h?:40,d?:96,color? (corrugated cargo container)',
  model: 'model:"<other model>" = place another model (layouts / dioramas)',
  baked: 'mesh:"<name>" = a processed mesh saved by art_model boolean / remesh / decimate (stored beside the model as <name>.mesh.bin)',
  tree: 'kind?:blossom|broadleaf|conifer|cypress|palm, h|height? (default 5.5 m blossom, 7 broadleaf, 9 conifer, 7 cypress, 8 palm), w|width? (crown width), r? (trunk radius), lean? deg, branches? (limbs; tiers of a conifer or cypress; palm fronds), fullness?:1 (0.2..1.6), age?:1 (0.2..1), blossom?:0..1 (flower specks on a leafy crown), detail?:low|medium|high, seed?, variants?:1..12 (names <model>.v2 .. to scatter), palette?:orison|temperate|autumn|tropical, colors?:{trunk|bark, leaf|foliage, leaf_alt|foliage_alt, blossom, accent}, color? (canopy), shading?:faceted|soft. art_help 3d section plants',
  shrub: 'h|height?:0.9, w|width? (default 1.45 h), fullness?, blossom?:0..1 (flower specks), detail?, seed?, variants?, palette?, colors?, color?, shading?',
  hedge: 'path?:[[x,z],..] | [[x,y,z],..] (ground line; default 3 m along x), h|height?:1.1, w|width?:0.7 (thickness), style?:clipped|rounded, smooth? (curved path), blossom?, fullness?, detail?, seed?, palette?, colors?, color?, shading?',
  flower_bed: 'outline?:[[x,z],..] | w?:2 + d?:1 | r? (round), h|height?:0.3 (flower height), fullness?:1 (0.2..2), kerb?:true|{h:0.45, w:0.18, color, bevel?:0 (top chamfer, e.g. 0.02 m: passes the sharp-edges check; 0 = square)} (planter rim), detail?, seed?, palette?, colors?, shading?',
  grass: 'h|height?:0.35, w|width?:0.25 (spread), blades? (count), fullness?, detail?, seed?, palette?, colors?, color?, shading? (one tuft; scatter it)',
  potted_plant: 'plant?:shrub|grass|flowers|blossom|broadleaf|conifer|cypress|palm, h|height? (total; 1.1 m, trees 2.6), pot?:{h, r, color, shape:round|square}, fullness?, detail?, seed?, palette?, colors?, color?, shading?',
  light: 'light for baked lighting and the game (no geometry unless bulb): kind?:point|area|spot, color?:"#ffffff", intensity?:1, range?:128 px, size?:[w,h] (area), dir?:[0,-1,0] (area / spot facing), cone?|angle?:45 deg (spot), bulb?:false|true|px (tiny emissive box), shadow?; placed like any part (at, array, mirror); also exported as node light_<n> with extras.light',
  facet: 'stations:[{z, points:[[x,y],..], color?}, ..] (body outlines along z: the +x half from the top centre round to the bottom centre, same point count on every station; flat faces between them), half?:true (false = points go all the way round), caps?:true, cap? (end texture), top|bottom|side|faces (by facing), panels?:[{span:[k0,k1], strip:[j0,j1], color}] (paint between stations k0..k1, outline points j0..j1), plates?:[{span, strip, inset?, t?, chamfer?, color}] (raised plates on those faces, gaps on the creases), frame?:<bar size>|{w, stations?, lines?, color?} (bars on the edges instead of the solid: canopy frames), hard?:true',
  sculpt: 'shapes:[{kind:body|hull|prism|ellipsoid|capsule|box|cylinder|half, .., op?:add|cut|intersect, blend?:0 (fillet radius of the join), color?, at?, rotate?, mirror?:"x"}, ..], facet?:m (big flat facets), shade?:flat|smooth|auto, crease?:20 (one continuous skin: smooth unions and cuts, crisp creases where blend is 0; custom normals), body {stations:[{z, w, top, bottom?, x?, y?, power?:2, power_bottom?}], lens?}, hull {path, blueprint?, round?}, prism {pts:[[u,v],..], plane:side|top|front, depth?}, ellipsoid {r}, capsule {from, to, r, r_end?}, box {size, radius?}, cylinder {r, h, r_end?}, half {normal}; voxel? (grid step, default size/160), max_error?, triangles?, feature_angle?:30, crease?:20, blueprint? (art_help 3d section hulls)',
  form: 'form:{mirror?:"x", points:{id:[x,y,z]}, masses:[{id, faces, ridges?, loft?, fan?, strip?, grid?, ops?, shade?, thickness?, wire?, boolean?}]} (metres; default: the form of the model blueprint), mass?:id|[ids], materials?, checks?:false (art_help 3d section form)',
  build_hull: 'blueprint (object or .json path), path:"<id>"|[ids or {id, blend?, round?}] (drawn in the top + side [+ front] views; blueprint.sections shape it), mode?:faceted|smooth|facets, facet?:1 (m, facets mode), form?:views (+ soften),  shade?:flat|smooth|auto, crease?:20, cuts?:true|[ids], cut_blend?, round?:1 (0 boxy .. 1 ellipse, when no sections and no front), section?:"round" (ignore the front outline), blend?, around?:48, layers?:true|{views, step, t, lift}, materials?:{shell, core, accent, glass, emissive}, samples?:64, voxel?, max_error?, triangles? (art_help 3d section hulls)',
  plate: 'points:[[x,y,z],..] (outline in space) | [[u,v],..] + plane?:xz|xy|zy, t?:0.05 m (thickness; or one per point), chamfer?:<w>|{w, h} (inset top rim), grow?:out|in|center, toward?:[x,y,z] (which side out faces), holes?:[[..pts..],..] (cut through), top|side|bottom (colours), bottom?:false (no underside), hard?:true',
  housing: 'stack:[{shape?:box|octagon|hex|round, len, w, h, chamfer?, offset?:[dx,dy], color?, id?}] along axis?:"z"|"x"|"y" from the part\'s at: ONE closed body with step faces between the segments (shared walls), chamfer? / fillet? on the whole body, windows?:[{seg, side:"+x"|"-x"|"+y"|"-y", at?:0.5, len, h, depth, inner?:"tube"|"block"|false, inner_color?}] (cut-outs that show an inner part), ribs?:[{seg, side, count, depth, w?, rake?:deg, span?:[0.1,0.9]}] (grooves cut in the body: ribs and raked grips), features?:[..] (art_help 3d section bodies), color',
  web: 'from:"<part id>", to:"<part id>", w, h, chamfer?, shape?:rect|octagon|hex|round, from_at?, to_at? ([x,y,z]; default: the middles of both parts): a web between two parts; list it in a body with both for one solid',
  limb: 'path:[[u,v],..] | paths:[[..],[..]] (centrelines in plane?:zy (side, [z,y]) | xy | xz; several paths branch or close a loop; an end lying on another path grows out of it), w (width across the drawing), h (thickness in the drawing), chamfer? (the section\'s four corners), shape?:rect|octagon, section_at?:[{t:0..1 along the length, w?, h?, chamfer?, shape?}] (linear in between: a bar that thickens into a block), closed?, blend?:"facet" (default: one facet r wide in every inner corner) | "sharp", r?, corner?:w (chamfers the outer corners of bends and ends), color: ONE closed solid, bends mitred',
  body: 'of:[part ids / names / blueprint path ids] (closed parts, earlier in the list): they become ONE closed solid (union: touching, overlapping and coplanar parts, no inner faces), chamfer?:w (every outer edge of the joined solid, so it runs across the joins; the parts lose their own bevel / chamfer), fillet?:r (one facet in every inner corner), angle?:30 (deg: the least fold that is chamfered), color? | material? (default: the first part\'s; materials:"keep" = every face keeps its part\'s), edge_highlight?, wear?. Source ids stay regions (decals, detail, hide). The reply gives triangles, closed, self_intersections',
  cloth: 'size?:[w,d] | points?:[[u,v],..], plane?:xz|xy|zy, facet?:0.12, fold?:0.015, seed?, lines?:[{from, to, h?, w?}] (fold lines), curl?:{h, w, edges?}, t?:0.003, color, tone?:{from, to, amount?}, marks?:[..] (art_help 3d section blueprint: CLOTH, MARKS), mark_style?:stepped, mark_cell?, ground?:true',
  facet: 'stations:[{z, points:[[x,y],..], color?}, ..] (body outlines along z: the +x half from the top centre round to the bottom centre, same point count on every station; flat faces between them), half?:true (false = points go all the way round), caps?:true, cap? (end texture), top|bottom|side|faces (by facing), panels?:[{span:[k0,k1], strip:[j0,j1], color}] (paint between stations k0..k1, outline points j0..j1), plates?:[{span, strip, inset?, t?, chamfer?, color}] (raised plates on those faces, gaps on the creases), frame?:<bar size>|{w, stations?, lines?, color?} (bars on the edges instead of the solid: canopy frames), hard?:true, shells?:[..shell panels..] (cover plates over this body), smooth?:n|{along, around} (curves through the stations: n new stations / points per gap; hard:false + normals smooth for sculpted forms), sharp?:[j..] (points that stay feature lines; a station sharp:true stays a step)',
  shell: 'stations (as facet), panels:[{z?:[z0,z1], strip?:[j0,j1], gap?, t?, inset?, chamfer?, color?, side?}] (cover plates lifted off the body: gap = lift, t = thickness, inset = seam to the next panel, chamfer = rim bevel; defaults scale with the body), rake?:[a, b] per panel (ends lean along z from top to bottom), smooth?, sharp?, hard?, half?:true',
  plate: 'points:[[x,y,z],..] (outline in space) | [[u,v],..] + plane?:xz|xy|zy, t?:0.05 m (thickness; or one per point), chamfer?:<w>|{w, h} (inset top rim), grow?:out|in|center, toward?:[x,y,z] (which side out faces), holes?:[[..pts..],..] (cut through), top|side|bottom (colours), bottom?:false (no underside), hard?:true, layers?:[{inset, rise?, color?, side?, chamfer?}] (stepped layers: each the outline below pulled in by inset, raised by rise), round?:r|[r per point] (rounded corners; holes too, or round_holes?:r), rim_segments?:1 (n > 1 = a rounded rim profile), wear?:{amount 0..1, seed} (painted-metal smudges, worn bevels)',
  bp_loft: 'view:side|top|front, rings:[[u, x0, y0, x1, y1, ..]..] (cross-section loops along u, same point count), soft?:[0|1 per point], fit?:[{view, points, holes?, depth}] (intersected), wear? (no rings: points = one section, length?:8): a lofted part (written by blueprint build_layers: sections / wrap)',
  bp_shape: 'fit_method?:"boolean" (the trim by fit as a robust mesh boolean; default: plane clips with caps, exact and about 100x faster, used when the fit outline is straight through its depth), view:side|top|front, points:[[u,v]..], holes?, depth:[d0,d1], stations?:[[x, top, bottom, front, back]..] (edge insets at depth x), taper?:[s0,s1], fit?:[{view, points, holes?, depth, stations?, taper?}] (intersected), wear?: a shaped volume (written by blueprint build_layers: profile / taper / intersect)',
  wrap_decal: 'at:[x,y,z] (its centre, on or near the face), read_from:[x,y,z] (the side it is read from), up?:[x,y,z], size:[w,h], on?:[part ids / names / blueprint path ids] (default every solid part; a part inside a body = the body), wrap?:"up"|"right" (it bends round that axis of its own and keeps its true width past the silhouette and round the back; not given = projected straight along read_from), depth? (from at to the bend axis; default the middle of the parts), angle? (faces steeper than this to the projection are left bare: 80 projected, 89 wrapped), reach? (how far under the outer surface it still lands: recess floors; default 0.15 x the short side), lift?, px:[W,H], shapes, text, screen, glow (as bp_decal). It follows the built faces after cuts and joins: chamfers, round faces, several parts under one decal. Reply: parts[i].wrap {triangles, covered (share of the decal that landed), hosts, girth_m, ms}',
  bp_decal: 'plane:zy|xz|xy, size:[w,h], px:[W,H] (texture pixels), flip? (faces the negative axis), shapes:[{pts (0..1), holes?, color, pattern?:hazard, color2?}], text:[{s, box:[u0,v0,u1,v1] (0..1), color, align?, rot?, flip?}], glow?, relief?:{n:[nu,nv], h:[..]} (a grid following a curved face) | atlas:{px, shapes, text, glow?} + quads:[{plane, size, at, flip?, uv, relief?}] (decals sharing one texture): a crisp vector decal (written by blueprint linework)',
  figure_piece: 'piece:"<id>" (a mass, limb, hand, foot, shell or worn path of blueprint.figure), blueprint? (default: the model blueprint; art_model figure writes these parts): art_help 3d section figures',
  ...ARCH_DOCS,
  ...GROUND_DOCS,
  ...PLACE_DOCS,
  ...T1_DOCS,
};
export const PART_TYPES = [...Object.keys(BUILDERS), 'model', 'baked']; // light is a builder (structures.js)
/** Builders that make their own (generated) textures. */
const GEN_TYPES = new Set(['bp_decal', 'wrap_decal', 'catwalk', 'landing_pad', 'neon', 'sign', 'holo', 'fog_card', 'god_ray', 'light', 'container', 'wing_panel', 'decal', 'tree', 'shrub', 'hedge', 'flower_bed', 'grass', 'potted_plant', 'planter_bed', 'drawn_tree', 'foliage', 'tufts', 'branching']);
export const PART_COMMON = 'at?:[x,y,z]|cell?:[gx,gy,gz]|turn?|rotate?:[x,y,z] (deg, X then Y then Z about the part origin)|pivot?:[x,y,z] (rotate/scale about this local point)|scale?|mirror?:x|y|z|[..] (adds copies mirrored across the model x / y / z = 0 plane; a named assembly also gets a second one called <name>_r / _l at the mirrored position)|array?:{count,step|cell_step,rotate?,turn?,about?:[x,y,z]}|opacity?:0..1|glass?|double_sided?|overlays?:[{texture,where,map,scale,falloff,amount}]|ctm_tag?|material?:preset|{metal,rough}|bump?|trim?:"sheet:strip"|boolean?:subtract|union|intersect + target? + boolean_method?:auto|bsp|robust|id?|cast_shadow?|receive_shadow?|paint?:"#rrggbb[aa]" + wetness?:0..1 (vertex colour sets)|displace?:true|{scale,bias,max_triangles,tolerance,seams}|paint_zones?:[{y_below?, y_above?, x_*?, z_*?, color}] (recolour faces by region, part coordinates)|arc_wrap?:{c:[x,z], from:[x,z], dir:[dx,dz], step?} (bend the placed part onto an arc: curved facades)|ground?:true (a mat / floor under the object: the preview frames the rest)';

export { bakedPart, GEN_TYPES };

// Help section "fx3d" of the 3d topic (art_help {topic:"3d", section:"fx3d"}): faceted 3D effects, sky, camera look (F1).
export const FX3D_SECTION = `FX AND ATMOSPHERE (3D, faceted low-poly look)
3D effects are a part type, so they sit in a model like any part and render in previews; the same numbers play live in three.js. art_fx makes 2D flipbook sprites instead.
Part {type:"fx", kind, t?:0, ...} (metres and seconds in style "smooth"):
  smoke     chunky grey puffs rising, hot core first. path:[[x,y,z],..] = a trail left behind (oldest at the first point): a missile's smoke.
  dust      low beige puffs. explosion: a burst of puffs, glowing core turning to dark smoke (life 1.6 s).
  exhaust   glowing cone + bright core along dir (default -z): engines. length 1.6, radius 0.25.
  trail     bundle of long glowing streaks along dir (default -z): engine streaks. length 6, spread 0.2 (bundle radius).
  flash     muzzle star burst along dir (default +z): spikes + core, life 0.09 s: use t 0.02-0.05.
  sparks    glowing shards flying out and falling (gravity 9.8). debris: tumbling rocks. embers: rising glowing bits.
  tracer    bolts flying along dir (+z) at speed 120 m/s, length 3, range 120. ripple: shield hit, hex tiles spreading over a sphere of radius 1.5 around the hit point (dir = surface normal).
Common options: count, life (s), loop, size or [at birth, at death], length, radius, speed, spread 0..1 (cone around dir), gravity, drag, spin, hot 0..1 (share of life in the hot colours), ramp:["#fff1c0","#ff9a48","#6a625c"] (hot first), blend solid|additive, shape puff|rock|cone|spike|shard|streak|tile, seed. Placement (at, rotate) as on any part.
  e.g. art_model update {name:"ship", add:[{type:"fx", kind:"exhaust", at:[0,0.4,-3.1], length:2.5}]}
       {type:"fx", kind:"smoke", path:[[0,0,0],[2,3,-25]], size:[0.4,1.8], t:0.5}
soft:0..1 (or true = 0.6) on solid effects (smoke, dust, explosion): each puff is a faded core plus a fainter larger shell, so its edge reads soft while the pieces stay faceted; the runtime plays it the same way.
socket:"muzzle" binds the part to a model socket by name: it is built at the socket (its at, and its dir unless given), and the runtime mounts the live effect on that socket node (it follows the socket).
Rocks, asteroids, debris: part {type:"rock_scatter", layout?:"ground"|"field"|"ring", count?:24, size?:[min,max] m, r?:4 (disc / sphere radius) | [r0,r1] (ring), box?:[w,(h,)d], h? (ring thickness), kind?:"mix"|boulder|rock|slab|shard|pebble|potato|binary|cratered, variants?:6, spacing?:true, colors?, detail?:0..2, seed?}: the planet tool's faceted rock shapes, many small and few large, ground rocks half sunk and turned, field / ring rocks tumbled. The notes say how many fitted.
Still frame for evidence: art_model preview {name, fx_time:0.03} sets t of every fx part (the stored model keeps its own t).
The glb gets a node per fx part with extras {marker:"fx", fx:{..metres}, dir}: createFXFromModel(asset.scene) plays them.

Faceted sky: preview {facet_sky:"dusk"|"golden"|"day"|"night"|"storm"} (or {preset, clouds:{count, layers, color, shade, band:[deg,deg], size}, zenith, horizon, sun:{glow, size}, haze:{bands, color}, stars}). Low-poly gradient dome, flat angular cloud shapes in layers lit from the sun side, sun disc + glow, stars, haze bands. Without env it brings its own (dusk = pink_dusk, golden = golden_hour, day = noon, night, storm = overcast); with env the disc sits where that env's sun is.
Camera look: preview {post:{grade:"warm"|"dusk"|"cool"|"teal_orange"|"night"|"bleach"|{preset, saturation, contrast, temperature, lift, gamma, gain}, vignette:0..1, dof:{focus:metres, aperture?:0.002, max_blur?:0.01}, shafts:0..2 (light shafts from the env sun), streaks:0..1 (speed lines)}}. Off unless asked; three.js preview only. Fog and haze colour: env:{haze:{color, density, height, falloff}}. Bloom: env:{bloom:{strength, radius, threshold}}.
  e.g. preview {name:"ship", facet_sky:"dusk", post:{grade:"dusk", vignette:0.4, dof:{focus:12}, shafts:0.5}, fx_time:0.4}

three.js runtime ('@rusticstack/agent-art-three/...', metres, seconds; each is a separate import):
  /fx         createFX(parent, {kind, ...}) -> {update(t), restart(t), dispose}; attachFX(asset.scene, {engine:{kind:"exhaust"}, muzzle:{kind:"flash"}}) by socket name (a group like engine gives engine_l and engine_r a copy); createFXFromModel(asset.scene). One InstancedMesh per effect, no allocation per frame.
  /particles  createParticles(parent, {kind:"embers"|"sparks"|"dust"|"snow"|"rain"|"petals"|"leaves", volume:{min,max}|{center,size}, direction, wind, density, color}): GPU-moved, wraps inside the volume; parent = a socket or the scene.
  /leaves     createLeaves(root, {volume:{min,max}}) also works with no tree crowns.
  /skyfacets  createFacetSky("dusk", {environment}) -> group; update(camera) each frame.
  /grade      attachGrade(postfx, {grade, vignette, dof, shafts, streaks}, {scene, camera, sunDir}) -> {update(camera), set, setFocus, detach}; after a context restore it puts its passes on the new composer itself.
  /fxsim      the shared maths (resolveFX, fxInstances, facetSkyData, resolvePost) for your own renderer.
Not yet: volumetric (raymarched) fog, true motion blur, GPU collisions for sparks.`;

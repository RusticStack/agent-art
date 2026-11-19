// Studio page: runs in headless Chromium, loaded by src/core3d/backends/renderer.ts.
// One neutral studio. In orthographic views the camera and the lights never move; the model turns.
// In perspective views the model stays in its own (world) place and the lights turn with the camera,
// so the light falls the same way on the picture in both kinds.
// Axes: right-handed, Y up, metres. The asset faces +Z; its left side is +X.
// A view is (azimuth, elevation) in degrees of the camera direction seen from the model:
// azimuth 0 = front (+Z), 90 = left side (+X); elevation 90 = top (+Y).
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

// Studio constants. Changing any of these changes every picture.
const DARK_SURROUND = "#14171b"; // the dark surround: near black, a hint of blue
const BACKDROP = "#4d6a86"; // muted blue: differs from white, grey and near-black clay by hue or value
const BAND = "#1c2127"; // label band and sheet background
const LABEL = "#e8edf2";
const CLAY = "#b4b4b4";
const EDGE = "#15181c";
const HARD = "#f2b134"; // hard edges, when asked for
const SEAM = "#0b0d10"; // lines drawn on the panels (seams), not built
const EDGE_ANGLE = 20; // degrees
const MARGIN = 0.06; // fraction of the tile left empty on each side of the model's longer extent
const KEY = [-0.55, 0.75, 0.65]; // upper front left, camera space
const KEY_STRENGTH = 1.9;
const FILL_STRENGTH = 0.55;
const BOUNCE_STRENGTH = 0.35; // weak light from below so undersides never go near black
const MARK_FILL = "#ffffff";
const MARK_TEXT = "#111111";
const FAULT = "#ff2a2a";
const OVERLAY_MODEL = "#ff8c1a";
const OVERLAY_EDGE = "#ffd84a";
const GLASS = "#9fd3f0"; // see-through tint for regions whose material is glass
// Textured mode only: a small studio environment of our own (a dome bright overhead, a grey horizon,
// a dark floor, two soft boxes), so metal and gloss have something to reflect. Clay and colours
// sheets never see it.
const ENV_INTENSITY = 0.9;

let envTexture = null;
function studioEnvironment(r) {
  if (envTexture) return envTexture;
  const env = new THREE.Scene();
  const dome = new THREE.SphereGeometry(10, 48, 24);
  const col = [];
  const p = dome.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) / 10; // -1 floor .. 1 overhead
    const v = y > 0 ? 0.32 + 0.55 * Math.pow(y, 0.7) : 0.32 + 0.24 * y; // 0.08 at the floor
    col.push(v, v, v * 1.02);
  }
  dome.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  env.add(
    new THREE.Mesh(
      dome,
      new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide }),
    ),
  );
  // soft boxes: a large one upper front left (where the default key is), a strip behind right
  const box = (w, h, at, v) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(v, v, v),
        side: THREE.DoubleSide,
      }),
    );
    m.position.set(at[0], at[1], at[2]);
    m.lookAt(0, 0, 0);
    env.add(m);
  };
  box(5, 3.5, [-4.5, 6, 5.5], 4.0);
  box(1.2, 7, [6, 3, -5], 2.2);
  const pm = new THREE.PMREMGenerator(r);
  envTexture = pm.fromScene(env, 0.02).texture;
  pm.dispose();
  return envTexture;
}

// Materials only (asked for by `materials` on the sheet): a generated studio to reflect, so gloss,
// clear coat and bare metal read by their reflections. A dark floor, a bright horizon band (what a
// bare metal bevel catches as a bright edge), a dim sky, a large soft box over the default key
// (upper front left), a strip behind on the right and a soft box overhead. No file.
let reflectTexture = null;
function reflectEnvironment(r) {
  if (reflectTexture) return reflectTexture;
  const env = new THREE.Scene();
  const dome = new THREE.SphereGeometry(10, 64, 48);
  const col = [];
  const p = dome.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) / 10; // -1 floor .. 1 overhead
    const band = Math.exp(-((y - 0.02) ** 2) / (2 * 0.03 ** 2)); // the horizon band
    // the floor a lit grey mat, darker far down; the sky a little lighter overhead
    const v =
      (y < 0 ? 0.1 + 0.12 * (1 + y) : 0.2 + 0.2 * Math.pow(y, 0.8)) +
      1.2 * band;
    col.push(v, v, v * 1.03);
  }
  dome.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  env.add(
    new THREE.Mesh(
      dome,
      new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide }),
    ),
  );
  const box = (w, h, at, v) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(v, v, v),
        side: THREE.DoubleSide,
      }),
    );
    m.position.set(at[0], at[1], at[2]);
    m.lookAt(0, 0, 0);
    env.add(m);
  };
  box(4.5, 3.2, [-4.5, 6, 5.5], 5.0);
  box(1.0, 6.5, [6, 2.5, -5], 3.0);
  box(3.5, 3.5, [0, 9.2, 0], 1.6);
  const pm = new THREE.PMREMGenerator(r);
  reflectTexture = pm.fromScene(env, 0.01).texture;
  pm.dispose();
  return reflectTexture;
}

// A stated surround (the sheet's `environment`, look/environment.ts): soft boxes over a floor, a
// sky and a horizon band, drawn into an equirectangular picture and prefiltered, so roughness
// picks a sharp or a blurred reflection. Directions in the environment's own space; `q` turns that
// space into world axes for the view at hand. Keep envRadiance the same as environmentRadiance.
const ENV_W = 1024;
const ENV_H = 512;
const smooth01 = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
function envRadiance(w, x, y, z, out) {
  const t = smooth01((y + 0.035) / 0.07);
  const up = Math.sqrt(Math.max(0, y));
  const hz = w.horizon ? w.horizon.rgb : w.sky;
  for (let c = 0; c < 3; c++) {
    const skyC = hz[c] + (w.sky[c] - hz[c]) * up;
    out[c] = w.floor[c] * (1 - t) + (w.horizon ? skyC : w.sky[c]) * t;
  }
  if (w.horizon) {
    const a = Math.asin(Math.max(-1, Math.min(1, y)));
    const sg = w.horizon.width / 2.355;
    const g = Math.exp(-(a * a) / (2 * sg * sg));
    for (let c = 0; c < 3; c++) out[c] += w.horizon.rgb[c] * g;
  }
  for (const b of w.boxes) {
    const f = b.f;
    const d = x * f[0] + y * f[1] + z * f[2];
    if (d <= 0) continue;
    const au = Math.abs(Math.atan2(x * b.u[0] + y * b.u[1] + z * b.u[2], d));
    const av = Math.abs(Math.atan2(x * b.v[0] + y * b.v[1] + z * b.v[2], d));
    const s =
      smooth01((b.hu - au) / b.eu + 0.5) * smooth01((b.hv - av) / b.ev + 0.5);
    if (s > 0) for (let c = 0; c < 3; c++) out[c] += b.rgb[c] * s;
  }
}
let statedEnv = null; // { spec, key, rt }
function statedEnvironment(spec, q) {
  const key = q
    .toArray()
    .map((v) => v.toFixed(5))
    .join(",");
  if (statedEnv && statedEnv.spec === spec && statedEnv.key === key)
    return statedEnv.rt.texture;
  const inv = q.clone().invert();
  const data = new Uint16Array(ENV_W * ENV_H * 4);
  const v = new THREE.Vector3();
  const out = [0, 0, 0];
  const half = THREE.DataUtils.toHalfFloat;
  for (let j = 0; j < ENV_H; j++) {
    const th = ((j + 0.5) / ENV_H - 0.5) * Math.PI;
    const sy = Math.sin(th),
      cy = Math.cos(th);
    for (let i = 0; i < ENV_W; i++) {
      const ph = ((i + 0.5) / ENV_W - 0.5) * 2 * Math.PI;
      // three's equirectangular convention: u from atan(z, x), v from asin(y), row 0 at the bottom
      v.set(cy * Math.cos(ph), sy, cy * Math.sin(ph)).applyQuaternion(inv);
      envRadiance(spec, v.x, v.y, v.z, out);
      const k = (j * ENV_W + i) * 4;
      data[k] = half(out[0]);
      data[k + 1] = half(out[1]);
      data[k + 2] = half(out[2]);
      data[k + 3] = half(1);
    }
  }
  const tex = new THREE.DataTexture(
    data,
    ENV_W,
    ENV_H,
    THREE.RGBAFormat,
    THREE.HalfFloatType,
  );
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  const pm = new THREE.PMREMGenerator(renderer());
  const rt = pm.fromEquirectangular(tex);
  pm.dispose();
  tex.dispose();
  if (statedEnv) statedEnv.rt.dispose();
  statedEnv = { spec, key, rt };
  return rt.texture;
}
// Every lit material of the model reflects the stated surround, turned for this view: in camera
// space it stays with the camera (orthographic views turn the model, so no turn; a perspective
// camera turns it by its own turn), in model space with the model.
function applyStatedEnvironment(req, model, view, cam, scene) {
  const spec = req.environment;
  const q = new THREE.Quaternion();
  if (spec.space === "camera") {
    if (view.camera) q.copy(cam.quaternion);
  } else if (!view.camera) q.copy(model.mesh.quaternion);
  const tex = statedEnvironment(spec, q);
  // a stated backdrop "surround": the surround itself behind the model, blurred, turned as the
  // reflections are
  if (spec.backdrop && spec.backdrop.blur !== undefined) {
    scene.background = tex;
    scene.backgroundBlurriness = spec.backdrop.blur;
  }
  model.mesh.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m.isMeshStandardMaterial) continue;
      if (!m.envMap) m.needsUpdate = true;
      m.envMap = tex;
    }
  });
}
// The roll-off (sheet `tone`): linear up to the knee, then knee + s t / (1 + t) with
// t = (x - knee) / s, s = 1 - knee: slope 1 at the knee, never reaching white. The knee rides in
// toneMappingExposure (CustomToneMapping is only ours).
THREE.ShaderChunk.tonemapping_pars_fragment =
  THREE.ShaderChunk.tonemapping_pars_fragment.replace(
    /vec3 CustomToneMapping\( vec3 color \) \{[^}]*\}/,
    `vec3 CustomToneMapping( vec3 color ) {
	float k = toneMappingExposure;
	float s = 1.0 - k;
	vec3 t = max( color - vec3( k ), vec3( 0.0 ) ) / s;
	return min( color, vec3( k ) ) + s * t / ( 1.0 + t );
}`,
  );

// One mesh's material from a sheet material (sRGB colours, linear numbers): physical, so a clear
// coat and transmission draw; it reflects the generated studio at the sheet's strength.
function physicalOf(w, smooth, reflect) {
  const c = (v) =>
    new THREE.Color().setRGB(v[0], v[1], v[2], THREE.SRGBColorSpace);
  const glass = w.transmission > 0;
  // glass: no diffuse of its own (that veils what is behind in sRGB); the light through it is
  // its tint (or colour) times the transmission
  const tint = glass
    ? c(w.tint || w.colour).multiplyScalar(w.transmission)
    : c(w.colour);
  const m = new THREE.MeshPhysicalMaterial({
    color: tint,
    roughness: w.roughness,
    metalness: w.metallic,
    clearcoat: w.clearcoat,
    clearcoatRoughness: w.clearcoatRoughness,
    transmission: glass ? 1 : 0,
    ior: w.ior,
    thickness: w.thickness,
    envMap: reflectEnvironment(renderer()),
    // glass reflects the studio more faintly, so what is behind it still reads
    envMapIntensity: glass ? reflect * 0.5 : reflect,
    flatShading: !smooth,
    side: THREE.DoubleSide,
  });
  if (w.emissive) {
    m.emissive = c(w.emissive);
    m.emissiveIntensity = w.emissiveStrength;
  }
  m.polygonOffset = true;
  m.polygonOffsetFactor = 1;
  m.polygonOffsetUnits = 1;
  return m;
}

// A material takes the surface's normal map (glTF tangent space, Y up the image: normalScale y -1
// with flipY off) and the occlusion in the metallic-roughness map's R at the stated strength.
function withDetail(m, d, ownTangents) {
  m.normalMap = d.maps.normal || null;
  // with the bake's own tangents (a tangent attribute) Y is already up the image
  m.normalScale = new THREE.Vector2(1, ownTangents ? 1 : -1);
  if (d.maps.metallicRoughness && d.occlusion > 0) {
    m.aoMap = d.maps.metallicRoughness;
    m.aoMapIntensity = d.occlusion;
  }
  m.needsUpdate = true;
}

// The triangles of a non-indexed geometry for which keep(t) holds, every attribute kept.
function pickTris(geo, tri, keep) {
  const g = new THREE.BufferGeometry();
  for (const name of Object.keys(geo.attributes)) {
    const a = geo.attributes[name];
    const out = [];
    const w = a.itemSize * 3;
    for (let t = 0; t < tri; t++)
      if (keep(t)) for (let k = 0; k < w; k++) out.push(a.array[t * w + k]);
    g.setAttribute(
      name,
      new THREE.BufferAttribute(new Float32Array(out), a.itemSize),
    );
  }
  return g;
}

// Transport: binary fields arrive as Uint8Array (fetched from the route, see unwire) or, from older
// callers, as base64 text; both read the same bytes.
function b64ToBytes(b64) {
  if (b64 instanceof Uint8Array) return b64;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const f32 = (b64) => {
  const b = b64ToBytes(b64);
  return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
};
const u32 = (b64) => {
  const b = b64ToBytes(b64);
  return new Uint32Array(b.buffer, b.byteOffset, b.byteLength / 4);
};

let gl = null;
function renderer() {
  if (gl) return gl;
  gl = new THREE.WebGLRenderer({
    antialias: true,
    preserveDrawingBuffer: true,
    alpha: false,
  });
  gl.setPixelRatio(1);
  gl.outputColorSpace = THREE.SRGBColorSpace;
  gl.toneMapping = THREE.NoToneMapping;
  return gl;
}

function studioScene(light) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BACKDROP);
  // Lights live in a group that turns with the camera (identity for orthographic views).
  const rig = new THREE.Group();
  const k = light && light.key ? light.key : KEY;
  const kl = Math.hypot(k[0], k[1], k[2]) || 1;
  const key = new THREE.DirectionalLight(0xffffff, KEY_STRENGTH);
  key.position.set(k[0] / kl, k[1] / kl, k[2] / kl);
  rig.add(key);
  rig.userData.key = key;
  // a key fixed in world axes is turned into each view's camera space per view
  rig.userData.keyWorld =
    light && light.world
      ? new THREE.Vector3(k[0] / kl, k[1] / kl, k[2] / kl)
      : null;
  const fillStrength =
    light && light.ratio ? KEY_STRENGTH / light.ratio : FILL_STRENGTH;
  // a ratio scales every light but the key (fill, rim, bounce, ambient) against the key
  const rest = light && light.ratio ? FILL_STRENGTH / fillStrength : 1;
  const fill = new THREE.DirectionalLight(0xffffff, FILL_STRENGTH / rest);
  // fill comes from the other side, level, in front
  fill.position.set(k[0] <= 0 ? 0.8 : -0.8, -0.1, 0.45);
  rig.add(fill);
  const rim = new THREE.DirectionalLight(0xffffff, 0.35 / rest);
  rim.position.set(0.2, 0.5, -0.8); // behind, so back-facing planes still separate
  rig.add(rim);
  const bounce = new THREE.DirectionalLight(0xffffff, BOUNCE_STRENGTH / rest);
  // from below the model (its own -Y): set per view, so it never lights vertical sides
  bounce.position.set(0, -1, 0);
  scene.add(bounce);
  scene.add(rig);
  rig.userData.bounce = bounce;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa0a8, 0.55 / rest));
  return { scene, rig };
}

// The look's light (asked for by `look`, never in clay sheets by default): the key casts shadows
// (a shadow map), a light from straight above the model (its own +Y) lights top faces and casts a
// soft shadow onto a plain ground mat under the model (the contact shadow), ambient comes from
// above (sky white, ground dark) so top faces read lighter than sides and undersides, and the
// fill and bounce are low. Lights and mat follow the model's own axes in every view.
function setupLook(scene, rig, model, L) {
  // the mat lies under the model along `up` (model axes, default +y): every part of the look is
  // worked out in a frame where up is +y, then turned back
  const upM = new THREE.Vector3(...(L.up || [0, 1, 0])).normalize();
  const qUp = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    upM,
  );
  const qInv = qUp.clone().invert();
  const p0 = model.pts;
  const p = new Float32Array(p0.length);
  const v = new THREE.Vector3();
  for (let i = 0; i < p0.length; i += 3) {
    v.set(p0[i], p0[i + 1], p0[i + 2]).applyQuaternion(qInv);
    p[i] = v.x;
    p[i + 1] = v.y;
    p[i + 2] = v.z;
  }
  let R = 0,
    minY = Infinity;
  for (let i = 0; i < p.length; i += 3) {
    R = Math.max(R, Math.hypot(p[i], p[i + 1], p[i + 2]));
    minY = Math.min(minY, p[i + 1]);
  }
  R = Math.max(R, 1e-3);
  // shadow softness, metres: the shadow map's texel is a third of it (PCF over about three texels)
  const soft = Math.max(1e-4, (L.soft_mm ?? 2.5) / 1000);
  const mapSize = Math.min(
    4096,
    Math.max(512, 2 ** Math.round(Math.log2((3.2 * R) / (soft / 3)))),
  );
  const rot = new THREE.Matrix4().makeRotationFromQuaternion(qUp);
  // the key stays with the model, as in a photo: a world key when the sheet states one, else the look's own
  const kd = rig.userData.keyWorld
    ? rig.userData.keyWorld.clone()
    : new THREE.Vector3(...(L.dir || [-0.45, 0.8, 0.45]));
  const look = { R, minY, L, keyModel: kd.normalize(), upM };
  const key = rig.userData.key;
  const keyStrength = L.key ?? key.intensity;
  key.intensity = 0; // the shadow key below takes its place, in its direction
  const sk = new THREE.DirectionalLight(L.key_colour ?? 0xffffff, keyStrength);
  if (L.shadows !== false) {
    sk.castShadow = true;
    sk.shadow.mapSize.set(mapSize, mapSize);
    const c = sk.shadow.camera;
    c.left = -R * 1.6;
    c.right = R * 1.6;
    c.top = R * 1.6;
    c.bottom = -R * 1.6;
    c.near = R * 0.2;
    c.far = R * 8;
    sk.shadow.bias = -0.0003;
    sk.shadow.normalBias = ((3.2 * R) / mapSize) * 1.5;
    // PCF over about three texels; when the map is at its largest and its texel is coarser than a
    // third of the softness (a hard key), the filter shrinks to the softness (at least one texel)
    const texel = (3.2 * R) / mapSize;
    sk.shadow.radius =
      mapSize >= 4096 && texel > soft / 3
        ? Math.max(1, Math.min(3, soft / texel))
        : 3;
  }
  look.soft = soft;
  look.mapSize = mapSize;
  scene.add(sk, sk.target);
  look.key = sk;
  if (L.top > 0) {
    const top = new THREE.DirectionalLight(0xffffff, L.top);
    top.castShadow = false; // the contact shadow is drawn on the mat below (a shadow map from straight above bands)
    top.shadow.mapSize.set(512, 512);
    const c = top.shadow.camera;
    c.left = -R * 1.6;
    c.right = R * 1.6;
    c.top = R * 1.6;
    c.bottom = -R * 1.6;
    c.near = R * 0.2;
    c.far = R * 8;
    top.shadow.bias = -0.0005;
    top.shadow.normalBias = ((3.2 * R) / 512) * 1.5;
    top.shadow.radius = 10; // soft, about R / 16 wide: a contact shadow, not a second hard outline
    scene.add(top, top.target);
    look.top = top;
  }
  for (const o of scene.children)
    if (o.isHemisphereLight) {
      o.intensity = L.ambient ?? 0.55;
      o.color.set(L.sky ?? "#ffffff");
      o.groundColor.set(L.underside ?? "#2a2e34");
      look.hemi = o;
    }
  // fill (rig's second light), rim and bounce turned down: planes read by their direction to the key and the sky
  const [, fill, rim] = rig.children;
  if (fill) fill.intensity = L.fill ?? 0.25;
  if (rim) rim.intensity = L.rim ?? 0.2;
  rig.userData.bounce.intensity = 0;
  if (L.environment !== undefined) scene.environmentIntensity = L.environment;
  // the exposure: every light part times it (no tone curve: a face over white clips)
  const ex = L.exposure ?? 1;
  if (ex !== 1) {
    sk.intensity *= ex;
    if (look.top) look.top.intensity *= ex;
    if (look.hemi) look.hemi.intensity *= ex;
    if (fill) fill.intensity *= ex;
    if (rim) rim.intensity *= ex;
    scene.environmentIntensity = (scene.environmentIntensity ?? 1) * ex;
  }
  model.mesh.traverse((o) => {
    if (!o.isMesh) return;
    // a see-through material (glass) lets the light through: it casts no shadow
    o.castShadow = !o.userData.seeThrough;
    o.receiveShadow = true;
    if (o.material) o.material.shadowSide = THREE.BackSide;
    // a cut-out (stated alpha test): the shadow is cut out the same way
    if (o.material && o.material.alphaTest > 0 && o.material.map) {
      o.customDepthMaterial = new THREE.MeshDepthMaterial({
        depthPacking: THREE.RGBADepthPacking,
        map: o.material.map,
        alphaTest: o.material.alphaTest,
        side: THREE.DoubleSide,
      });
      o.material.shadowSide = THREE.DoubleSide;
    }
  });
  // every tile on the same studio: the backdrop is the mat's own colour, and the mat draws only
  // the shadows on it (a shadow catcher), so a mat seen edge-on or from below leaves the same
  // plain studio and no line where it ends
  scene.background = new THREE.Color(L.backdrop || L.ground || "#8d9196");
  if (L.ground) {
    const g = new THREE.Mesh(
      new THREE.PlaneGeometry(R * 40, R * 40),
      new THREE.ShadowMaterial({ color: 0x000000, opacity: L.shadow ?? 0.35 }),
    );
    g.receiveShadow = true;
    g.matrixAutoUpdate = false;
    look.groundLocal = rot
      .clone()
      .multiply(new THREE.Matrix4().makeTranslation(0, minY - R * 0.006, 0))
      .multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
    scene.add(g);
    look.ground = g;
    if (L.shadows !== false) {
      // the key's shadow on the mat: the model's outline cast along the key onto the mat, blurred
      // to the stated softness and laid on it as a texture (bilinear), so its edge is smooth at
      // every tile size; the mat no longer takes the shadow map (its texels made stair steps)
      g.receiveShadow = false;
      let d = kd.clone().applyQuaternion(qInv);
      if (L.shadow_length !== undefined) {
        // a stated length per unit of height: the key's side kept, its elevation for the mat only
        const h = new THREE.Vector3(d.x, 0, d.z);
        if (h.lengthSq() < 1e-9) h.set(1, 0, 0);
        h.normalize();
        const el = Math.atan2(1, Math.max(1e-3, L.shadow_length));
        d = h
          .multiplyScalar(Math.cos(el))
          .add(new THREE.Vector3(0, Math.sin(el), 0));
      }
      if (d.y > 0.02) {
        look.matShadow = matShadow(
          p,
          R,
          minY,
          d.normalize(),
          L.shadow ?? 0.35,
          soft,
          model.cut,
        );
        look.matShadow.local.premultiply(rot);
        scene.add(look.matShadow.mesh);
        // the frame holds the shadow: its corners count in the fit of views from above
        const fp = look.matShadow.corners;
        const v3 = new THREE.Vector3();
        look.framePts = new Float32Array(fp.length);
        for (let i = 0; i < fp.length; i += 3) {
          v3.set(fp[i], fp[i + 1], fp[i + 2]).applyMatrix4(rot);
          look.framePts[i] = v3.x;
          look.framePts[i + 1] = v3.y;
          look.framePts[i + 2] = v3.z;
        }
      }
    }
    if (L.shadows !== false && (L.contact ?? 0.6) > 0) {
      look.contact = contactShadow(
        p,
        R,
        minY,
        L.contact ?? 0.6,
        soft,
        L.contact_mm,
      );
      look.contact.local.premultiply(rot);
      scene.add(look.contact.mesh);
    }
  }
  return look;
}

// The contact shadow: the model seen from below, each point weighted by how close it is to the
// mat (full at the mat, none from R / 4 up), blurred, drawn as a dark see-through sheet just over
// the mat. Model coordinates (centred); the sheet follows the model like the mat.
function contactShadow(pts, R, minY, strength, soft, contactMm) {
  const S = 3.2 * R;
  const N = Math.min(1024, Math.max(256, Math.ceil(S / (soft / 2))));
  const cell = S / N;
  const near = new Float32Array(N * N);
  // only what touches the mat: within contact_mm of it (default 3 mm, at most R / 4)
  const reach = Math.min(R * 0.25, (contactMm ?? 3) / 1000);
  const close = (y) => Math.max(0, 1 - (y - minY) / reach);
  for (let t = 0; t < pts.length; t += 9) {
    const ys = [pts[t + 1], pts[t + 4], pts[t + 7]];
    if (Math.min(...ys) - minY > reach) continue;
    // grid: column from x, row from z (row 0 at +z, as the sheet's texture lies)
    const P = [0, 1, 2].map((k) => [
      (pts[t + k * 3] + S / 2) / cell,
      (S / 2 - pts[t + k * 3 + 2]) / cell,
      close(ys[k]),
    ]);
    const x0 = Math.max(0, Math.floor(Math.min(P[0][0], P[1][0], P[2][0]))),
      x1 = Math.min(N - 1, Math.ceil(Math.max(P[0][0], P[1][0], P[2][0])));
    const y0 = Math.max(0, Math.floor(Math.min(P[0][1], P[1][1], P[2][1]))),
      y1 = Math.min(N - 1, Math.ceil(Math.max(P[0][1], P[1][1], P[2][1])));
    const det =
      (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) -
      (P[2][0] - P[0][0]) * (P[1][1] - P[0][1]);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        let v;
        if (Math.abs(det) < 1e-9) v = Math.max(P[0][2], P[1][2], P[2][2]);
        else {
          const px = x + 0.5,
            py = y + 0.5;
          const a =
            ((P[1][0] - px) * (P[2][1] - py) -
              (P[2][0] - px) * (P[1][1] - py)) /
            det;
          const b =
            ((P[2][0] - px) * (P[0][1] - py) -
              (P[0][0] - px) * (P[2][1] - py)) /
            det;
          const c = 1 - a - b;
          if (a < -0.05 || b < -0.05 || c < -0.05) continue;
          v = a * P[0][2] + b * P[1][2] + c * P[2][2];
        }
        if (v > near[y * N + x]) near[y * N + x] = v;
      }
  }
  // three box blurs (about a gaussian), radius 5 cells: R / 16
  const blur = (a, r) => {
    const out = new Float32Array(N * N);
    for (let pass = 0; pass < 2; pass++) {
      const src = pass ? out.slice() : a;
      for (let y = 0; y < N; y++) {
        let s = 0;
        for (let k = -r; k <= r; k++) {
          const i = pass
            ? Math.min(N - 1, Math.max(0, k)) * N + y
            : y * N + Math.min(N - 1, Math.max(0, k));
          s += src[i];
        }
        for (let x = 0; x < N; x++) {
          const at = pass ? x * N + y : y * N + x;
          out[at] = s / (2 * r + 1);
          const add = Math.min(N - 1, x + r + 1),
            sub = Math.max(0, x - r);
          s += pass
            ? src[add * N + y] - src[sub * N + y]
            : src[y * N + add] - src[y * N + sub];
        }
      }
    }
    return out;
  };
  let b = near;
  // three box blurs (about a gaussian) whose spread is the stated softness
  const br = Math.max(1, Math.round(soft / cell / 2));
  for (let k = 0; k < 3; k++) b = blur(b, br);
  const rgba = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++)
    rgba[i * 4 + 3] = Math.round(255 * Math.min(1, b[i] * 1.6) * strength);
  const tex = new THREE.DataTexture(rgba, N, N, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(S, S),
    new THREE.MeshBasicMaterial({
      color: 0x000000,
      map: tex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = 1;
  const local = new THREE.Matrix4()
    .makeTranslation(0, minY - R * 0.003, 0)
    .multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
  return { mesh, local };
}

// The key's cast shadow on the mat (model coordinates in the mat's frame, up +y): every triangle
// cast along the key direction d onto the mat's plane and filled on a grid of half the softness
// (a quarter of the softness, at most 2048 cells a side), three box blurs of the softness (a gaussian of\n// half the softness), drawn as a dark
// see-through sheet just over the mat with bilinear filtering. Returns the mesh, its local
// placement and the sheet's four corners (for framing).
function matShadow(pts, R, minY, d, strength, soft, cut = null) {
  const n = pts.length / 3;
  // a cut-out's alpha, read once (wrapped like the texture), tested where each sample falls
  let alphaAt = null;
  if (cut && cut.img) {
    const cv = document.createElement("canvas");
    cv.width = cut.img.width;
    cv.height = cut.img.height;
    const cx = cv.getContext("2d", { willReadFrequently: true });
    cx.drawImage(cut.img, 0, 0);
    const a = cx.getImageData(0, 0, cv.width, cv.height).data;
    const W = cv.width,
      H = cv.height,
      lim = cut.test * 255;
    alphaAt = (u, v) => {
      const x = ((Math.floor(u * W) % W) + W) % W,
        y = ((Math.floor(v * H) % H) + H) % H;
      return a[(y * W + x) * 4 + 3] >= lim;
    };
  }
  const px = new Float32Array(n),
    pz = new Float32Array(n);
  let x0 = Infinity,
    x1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const t = (pts[i * 3 + 1] - minY) / d.y;
    px[i] = pts[i * 3] - d.x * t;
    pz[i] = pts[i * 3 + 2] - d.z * t;
    x0 = Math.min(x0, px[i], pts[i * 3]);
    x1 = Math.max(x1, px[i], pts[i * 3]);
    z0 = Math.min(z0, pz[i], pts[i * 3 + 2]);
    z1 = Math.max(z1, pz[i], pts[i * 3 + 2]);
  }
  const m = soft * 4;
  x0 -= m;
  x1 += m;
  z0 -= m;
  z1 += m;
  const cell = Math.max(soft / 4, Math.max(x1 - x0, z1 - z0) / 2048);
  const NX = Math.max(8, Math.ceil((x1 - x0) / cell)),
    NZ = Math.max(8, Math.ceil((z1 - z0) / cell));
  x1 = x0 + NX * cell;
  z1 = z0 + NZ * cell;
  const cov = new Float32Array(NX * NZ);
  // fill: column from x, row from z (row 0 at +z, as the sheet's texture lies); 2 x 2 samples a cell
  for (let t = 0; t < n; t += 3) {
    const P = [0, 1, 2].map((k) => [
      (px[t + k] - x0) / cell,
      (z1 - pz[t + k]) / cell,
    ]);
    const det =
      (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) -
      (P[2][0] - P[0][0]) * (P[1][1] - P[0][1]);
    if (Math.abs(det) < 1e-12) continue;
    const cx0 = Math.max(0, Math.floor(Math.min(P[0][0], P[1][0], P[2][0]))),
      cx1 = Math.min(NX - 1, Math.ceil(Math.max(P[0][0], P[1][0], P[2][0])));
    const cy0 = Math.max(0, Math.floor(Math.min(P[0][1], P[1][1], P[2][1]))),
      cy1 = Math.min(NZ - 1, Math.ceil(Math.max(P[0][1], P[1][1], P[2][1])));
    for (let y = cy0; y <= cy1; y++)
      for (let x = cx0; x <= cx1; x++) {
        let c = 0;
        for (const [ox, oy] of [
          [0.25, 0.25],
          [0.75, 0.25],
          [0.25, 0.75],
          [0.75, 0.75],
        ]) {
          const qx = x + ox,
            qy = y + oy;
          const a =
            ((P[1][0] - qx) * (P[2][1] - qy) -
              (P[2][0] - qx) * (P[1][1] - qy)) /
            det;
          const b =
            ((P[2][0] - qx) * (P[0][1] - qy) -
              (P[0][0] - qx) * (P[2][1] - qy)) /
            det;
          if (a >= 0 && b >= 0 && a + b <= 1) {
            if (alphaAt) {
              // a, b and 1 - a - b weigh the triangle's first, second and third corners
              const uv = cut.uv,
                k0 = t * 2,
                k1 = (t + 1) * 2,
                k2 = (t + 2) * 2;
              const cc = 1 - a - b;
              const u = a * uv[k0] + b * uv[k1] + cc * uv[k2],
                v = a * uv[k0 + 1] + b * uv[k1 + 1] + cc * uv[k2 + 1];
              if (!alphaAt(u, v)) continue;
            }
            c += 0.25;
          }
        }
        if (c > cov[y * NX + x]) cov[y * NX + x] = c;
      }
  }
  // three box blurs, each over the softness (about a gaussian of that spread)
  const r = Math.max(1, Math.round(soft / cell / 2));
  let a = cov;
  // (three passes of a box as wide as the softness: about a gaussian of half of it)
  for (let k = 0; k < 3; k++) {
    const h = new Float32Array(NX * NZ);
    for (let y = 0; y < NZ; y++) {
      let s = 0;
      for (let x = -r; x <= r; x++)
        s += a[y * NX + Math.min(NX - 1, Math.max(0, x))];
      for (let x = 0; x < NX; x++) {
        h[y * NX + x] = s / (2 * r + 1);
        s +=
          a[y * NX + Math.min(NX - 1, x + r + 1)] -
          a[y * NX + Math.max(0, x - r)];
      }
    }
    const v = new Float32Array(NX * NZ);
    for (let x = 0; x < NX; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++)
        s += h[Math.min(NZ - 1, Math.max(0, y)) * NX + x];
      for (let y = 0; y < NZ; y++) {
        v[y * NX + x] = s / (2 * r + 1);
        s +=
          h[Math.min(NZ - 1, y + r + 1) * NX + x] -
          h[Math.max(0, y - r) * NX + x];
      }
    }
    a = v;
  }
  const rgba = new Uint8Array(NX * NZ * 4);
  for (let i = 0; i < NX * NZ; i++)
    rgba[i * 4 + 3] = Math.round(255 * Math.min(1, a[i]) * strength);
  const tex = new THREE.DataTexture(rgba, NX, NZ, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(x1 - x0, z1 - z0),
    new THREE.MeshBasicMaterial({
      color: 0x000000,
      map: tex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = 1;
  const y = minY - R * 0.0045;
  const local = new THREE.Matrix4()
    .makeTranslation((x0 + x1) / 2, y, (z0 + z1) / 2)
    .multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
  const corners = new Float32Array([
    x0,
    y,
    z0,
    x1,
    y,
    z0,
    x0,
    y,
    z1,
    x1,
    y,
    z1,
  ]);
  return { mesh, local, corners, cell, size: [NX, NZ] };
}

// The value each plane direction takes in the look's light: a small square of each colour facing
// up (the mat's up), toward the key's side, away from it and down, rendered alone under the same
// lights (model, mat and shadows hidden) and read back as sRGB luminance 0..255.
function valueProbe(scene, rig, model, colours) {
  const look = model.look;
  const r = renderer();
  const hidden = [
    model.mesh,
    look.ground,
    look.contact && look.contact.mesh,
    look.matShadow && look.matShadow.mesh,
  ].filter(Boolean);
  const was = hidden.map((o) => o.visible);
  hidden.forEach((o) => (o.visible = false));
  model.mesh.quaternion.identity();
  model.mesh.position.set(0, 0, 0);
  model.mesh.updateMatrixWorld(true);
  rig.quaternion.identity();
  rig.updateMatrixWorld(true);
  syncLook(look, rig, model);
  const up = look.upM.clone();
  const side = look.keyModel
    .clone()
    .addScaledVector(up, -look.keyModel.dot(up));
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0).addScaledVector(up, -up.x);
  side.normalize();
  const dirs = {
    top: up,
    lit: side,
    far: side.clone().negate(),
    under: up.clone().negate(),
  };
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(0.01, 0.01));
  scene.add(plane);
  const cam = new THREE.OrthographicCamera(
    -0.002,
    0.002,
    0.002,
    -0.002,
    0.001,
    1,
  );
  const tmp = new OffscreenCanvas(4, 4);
  const tctx = tmp.getContext("2d", { willReadFrequently: true });
  r.setSize(4, 4, false);
  const out = [];
  for (const c of colours) {
    plane.material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(c),
      roughness: 0.7,
      metalness: 0,
      envMapIntensity: ENV_INTENSITY,
      flatShading: true,
    });
    const row = { colour: c };
    for (const [k, n] of Object.entries(dirs)) {
      plane.position.set(0, 0, 0);
      plane.lookAt(n);
      plane.updateMatrixWorld(true);
      cam.position.copy(n).multiplyScalar(0.1);
      cam.up.copy(
        Math.abs(n.y) > 0.9
          ? new THREE.Vector3(0, 0, -1)
          : new THREE.Vector3(0, 1, 0),
      );
      cam.lookAt(0, 0, 0);
      cam.updateMatrixWorld(true);
      r.render(scene, cam);
      tctx.clearRect(0, 0, 4, 4);
      tctx.drawImage(r.domElement, 0, 0, 4, 4, 0, 0, 4, 4);
      const d = tctx.getImageData(1, 1, 1, 1).data;
      row[k] = Math.round(0.2126 * d[0] + 0.7152 * d[1] + 0.0722 * d[2]);
    }
    plane.material.dispose();
    out.push(row);
  }
  scene.remove(plane);
  plane.geometry.dispose();
  hidden.forEach((o, i) => (o.visible = was[i]));
  return out;
}

// The look's light measured: a small square of one material facing each stated normal (model
// axes), seen square on, rendered alone under the same lights as the value probe and read back as
// sRGB 0..255 per channel. The surface layer's light model is checked against it.
function lightProbe(scene, rig, model, probe) {
  const look = model.look;
  const r = renderer();
  const hidden = [
    model.mesh,
    look.ground,
    look.contact && look.contact.mesh,
    look.matShadow && look.matShadow.mesh,
  ].filter(Boolean);
  const was = hidden.map((o) => o.visible);
  hidden.forEach((o) => (o.visible = false));
  model.mesh.quaternion.identity();
  model.mesh.position.set(0, 0, 0);
  model.mesh.updateMatrixWorld(true);
  rig.quaternion.identity();
  rig.updateMatrixWorld(true);
  syncLook(look, rig, model);
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(0.01, 0.01));
  plane.material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(probe.colour || "#ffffff"),
    roughness: probe.roughness ?? 1,
    metalness: probe.metalness ?? 0,
    flatShading: true,
  });
  scene.add(plane);
  const cam = new THREE.OrthographicCamera(
    -0.002,
    0.002,
    0.002,
    -0.002,
    0.001,
    1,
  );
  const tmp = new OffscreenCanvas(4, 4);
  const tctx = tmp.getContext("2d", { willReadFrequently: true });
  r.setSize(4, 4, false);
  const out = [];
  for (const v of probe.normals) {
    const n = new THREE.Vector3(v[0], v[1], v[2]).normalize();
    plane.position.set(0, 0, 0);
    plane.lookAt(n);
    plane.updateMatrixWorld(true);
    cam.position.copy(n).multiplyScalar(0.1);
    cam.up.copy(
      Math.abs(n.y) > 0.9
        ? new THREE.Vector3(0, 0, -1)
        : new THREE.Vector3(0, 1, 0),
    );
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld(true);
    r.render(scene, cam);
    tctx.clearRect(0, 0, 4, 4);
    tctx.drawImage(r.domElement, 0, 0, 4, 4, 0, 0, 4, 4);
    const d = tctx.getImageData(1, 1, 1, 1).data;
    out.push([d[0], d[1], d[2]]);
  }
  plane.material.dispose();
  scene.remove(plane);
  plane.geometry.dispose();
  hidden.forEach((o, i) => (o.visible = was[i]));
  return out;
}

// Places the look's lights and mat for the view just set up (the model's turn and the rig's).
function syncLook(look, rig, model) {
  const at = model.mesh.position.clone();
  const dir = look.keyModel.clone().applyQuaternion(model.mesh.quaternion);
  look.key.position.copy(at).addScaledVector(dir, look.R * 4);
  look.key.target.position.copy(at);
  look.key.updateMatrixWorld(true);
  look.key.target.updateMatrixWorld(true);
  const up = look.upM.clone().applyQuaternion(model.mesh.quaternion);
  if (look.top) {
    look.top.position.copy(at).addScaledVector(up, look.R * 4);
    look.top.target.position.copy(at);
    look.top.updateMatrixWorld(true);
    look.top.target.updateMatrixWorld(true);
  }
  if (look.hemi) {
    look.hemi.position.copy(up);
    look.hemi.updateMatrixWorld(true);
  }
  if (look.ground) {
    look.ground.matrix.multiplyMatrices(
      model.mesh.matrixWorld,
      look.groundLocal,
    );
    look.ground.matrixWorld.copy(look.ground.matrix);
  }
  if (look.contact) {
    const m = look.contact.mesh;
    m.matrix.multiplyMatrices(model.mesh.matrixWorld, look.contact.local);
    m.matrixWorld.copy(m.matrix);
  }
  if (look.matShadow) {
    const m = look.matShadow.mesh;
    m.matrix.multiplyMatrices(model.mesh.matrixWorld, look.matShadow.local);
    m.matrixWorld.copy(m.matrix);
  }
}

function flatPositions(pos, idx) {
  const tri = idx.length / 3;
  const flat = new Float32Array(tri * 9);
  for (let t = 0; t < tri; t++) {
    for (let k = 0; k < 3; k++) {
      const v = idx[t * 3 + k];
      flat[t * 9 + k * 3] = pos[v * 3];
      flat[t * 9 + k * 3 + 1] = pos[v * 3 + 1];
      flat[t * 9 + k * 3 + 2] = pos[v * 3 + 2];
    }
  }
  return flat;
}

function lineMaterial(color, opacity) {
  return new THREE.LineBasicMaterial({
    color,
    transparent: opacity < 1,
    opacity,
  });
}

// The model: a group (turned for orthographic views) holding the clay mesh, lines and fault marks.
// Geometry is moved so the bounding-box centre is at the origin; `center` gives it back.
function buildMesh(req) {
  const pos = f32(req.positions);
  const idx = u32(req.indices);
  const tri = idx.length / 3;
  const flat = flatPositions(pos, idx);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(flat, 3));
  geo.computeBoundingBox();
  const center = geo.boundingBox.getCenter(new THREE.Vector3());
  geo.translate(-center.x, -center.y, -center.z);
  // corner normals given (an exact solid's own): smooth inside each face, sharp across borders;
  // otherwise one normal per facet, never smoothed
  const smooth = !!req.normals;
  if (smooth)
    geo.setAttribute(
      "normal",
      new THREE.BufferAttribute(new Float32Array(f32(req.normals)), 3),
    );
  else geo.computeVertexNormals(); // non-indexed: one normal per facet
  // stated shading: the bake's tangents per corner (x, y, z, w), so the normal map reads as the
  // export writes it (three's tangent path: bitangent cross(normal, tangent) x w, up the image)
  const ownTangents = !!(smooth && req.tangents);
  if (ownTangents)
    geo.setAttribute(
      "tangent",
      new THREE.BufferAttribute(new Float32Array(f32(req.tangents)), 4),
    );
  let material;
  const useColors = req.useColors && req.faceColors;
  if (req.texture && req.texture.maps) {
    // the surface layer's maps: base colour, metallic-roughness (G, B), emissive; UVs per corner
    geo.setAttribute(
      "uv",
      new THREE.BufferAttribute(new Float32Array(f32(req.texture.uv)), 2),
    );
    const t = req.texture.maps;
    // the studio environment gives metal its reflections, so the map's metal is drawn as metal;
    // occlusion (the map's R) darkens the indirect light at the stated strength
    const ao = req.texture.occlusion || 0;
    material = new THREE.MeshStandardMaterial({
      map: t.baseColor,
      roughnessMap: t.metallicRoughness || null,
      metalnessMap: t.metallicRoughness || null,
      roughness: 1,
      metalness: t.metallicRoughness ? 1 : 0,
      aoMap: ao > 0 && t.metallicRoughness ? t.metallicRoughness : null,
      aoMapIntensity: ao,
      emissiveMap: t.emissive || null,
      emissive: new THREE.Color(t.emissive ? "#ffffff" : "#000000"),
      envMapIntensity: ENV_INTENSITY,
      flatShading: !smooth,
      // relief (raised and engraved lettering, ribs, weave, knurl): the normal map at its real
      // slope (glTF tangent space, Y up the image, hence normalScale y -1 with flipY off); without
      // one, a bump over the height map's range
      normalMap: t.normal || null,
      normalScale: new THREE.Vector2(1, ownTangents ? 1 : -1),
      bumpMap: t.normal ? null : t.height || null,
      bumpScale: t.height ? 1.5 : 1,
    });
    // a stated cut-out (card leaves): alpha test on the base colour's alpha, both sides drawn
    if (req.texture.alphaTest !== undefined) {
      material.alphaTest = req.texture.alphaTest;
      material.side = THREE.DoubleSide;
    }
  } else if (useColors) {
    const fc = f32(req.faceColors);
    const col = new Float32Array(tri * 9);
    const c = new THREE.Color();
    for (let t = 0; t < tri; t++) {
      c.setRGB(fc[t * 3], fc[t * 3 + 1], fc[t * 3 + 2], THREE.SRGBColorSpace); // colours are given as sRGB
      for (let k = 0; k < 3; k++) {
        col[t * 9 + k * 3] = c.r;
        col[t * 9 + k * 3 + 1] = c.g;
        col[t * 9 + k * 3 + 2] = c.b;
      }
    }
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: !smooth,
      roughness: 0.85,
      metalness: 0,
    });
  } else {
    material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(req.clay || CLAY),
      flatShading: !smooth,
      roughness: 0.85,
      metalness: 0,
    });
  }
  // the surface's normal map (and its occlusion) in a clay, colours or materials sheet
  const dm = req.detail && req.detail.maps ? req.detail : null;
  if (dm) {
    if (!geo.attributes.uv)
      geo.setAttribute(
        "uv",
        new THREE.BufferAttribute(new Float32Array(f32(dm.uv)), 2),
      );
    withDetail(material, dm, ownTangents);
  }
  material.side = THREE.DoubleSide;
  material.polygonOffset = true;
  material.polygonOffsetFactor = 1;
  material.polygonOffsetUnits = 1;
  const group = new THREE.Group();
  if (req.materials) {
    // materials that read: one mesh per material; triangles without one keep the material above
    const of = u32(req.materials.of);
    const rest = pickTris(geo, tri, (t) => of[t] === 0);
    if (rest.attributes.position.count)
      group.add(new THREE.Mesh(rest, material));
    req.materials.list.forEach((w, i) => {
      const g = pickTris(geo, tri, (t) => of[t] === i + 1);
      if (!g.attributes.position.count) return;
      if (g.attributes.color) g.deleteAttribute("color");
      const mesh = new THREE.Mesh(
        g,
        physicalOf(w, smooth, req.materials.reflect),
      );
      if (dm) withDetail(mesh.material, dm, ownTangents);
      // see-through after the solid parts, so what is behind shows through
      if (w.transmission > 0) {
        mesh.renderOrder = 2;
        mesh.userData.seeThrough = true;
      }
      group.add(mesh);
    });
  } else if (req.glass) {
    // glass regions: tinted and see-through, drawn after the solid parts so what is behind shows
    const gl = new Set(u32(req.glass));
    const pick = (keep) => {
      const g = new THREE.BufferGeometry();
      for (const name of Object.keys(geo.attributes)) {
        const a = geo.attributes[name];
        const out = [];
        const w = a.itemSize * 3; // per triangle: 9 for positions and normals, 6 for UVs
        for (let t = 0; t < tri; t++)
          if (gl.has(t) === keep)
            for (let k = 0; k < w; k++) out.push(a.array[t * w + k]);
        g.setAttribute(
          name,
          new THREE.BufferAttribute(new Float32Array(out), a.itemSize),
        );
      }
      return g;
    };
    group.add(new THREE.Mesh(pick(false), material));
    const textured = !!(req.texture && req.texture.maps);
    const glass = new THREE.Mesh(
      pick(true),
      new THREE.MeshStandardMaterial({
        // textured: the glass's own tint from the base colour, reflecting the studio
        map: textured ? req.texture.maps.baseColor : null,
        envMapIntensity: ENV_INTENSITY * 1.5,
        // in colours the glass is drawn in its own colour (a material's tint), else the studio tint
        vertexColors: !textured && !!useColors,
        color: new THREE.Color(textured || useColors ? "#ffffff" : GLASS),
        transparent: true,
        // in its own colour the pane is thinner, so what is behind still reads through a deep tint
        opacity: useColors && !textured ? 0.22 : 0.28,
        depthWrite: false,
        roughness: 0.15,
        metalness: 0,
        side: THREE.DoubleSide,
        flatShading: !smooth,
      }),
    );
    glass.renderOrder = 2;
    group.add(glass);
  } else group.add(new THREE.Mesh(geo, material));
  const edges = req.edges || "feature";
  if (edges === "feature" || edges === "both") {
    // Feature edges (facets meeting at more than EDGE_ANGLE) as thin dark lines, so coplanar
    // steps (a slot floor seen from straight above) still read.
    group.add(
      new THREE.LineSegments(
        new THREE.EdgesGeometry(geo, EDGE_ANGLE),
        lineMaterial(EDGE, 0.55),
      ),
    );
  }
  if ((edges === "hard" || edges === "both") && req.hardEdges) {
    const he = u32(req.hardEdges);
    const lp = new Float32Array(he.length * 3);
    for (let i = 0; i < he.length; i++) {
      lp[i * 3] = pos[he[i] * 3] - center.x;
      lp[i * 3 + 1] = pos[he[i] * 3 + 1] - center.y;
      lp[i * 3 + 2] = pos[he[i] * 3 + 2] - center.z;
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.BufferAttribute(lp, 3));
    group.add(new THREE.LineSegments(lg, lineMaterial(HARD, 1)));
  }
  // Seams: lines drawn on the panels (not built), thin and dark, hidden behind the model.
  if (req.seams) {
    const sp = f32(req.seams);
    const lp = new Float32Array(sp.length);
    for (let i = 0; i < sp.length; i += 3) {
      lp[i] = sp[i] - center.x;
      lp[i + 1] = sp[i + 1] - center.y;
      lp[i + 2] = sp[i + 2] - center.z;
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.BufferAttribute(lp, 3));
    const sm = lineMaterial(SEAM, 0.95);
    // (on the facets themselves: drawn over the face they lie on, still hidden by nearer faces)
    sm.depthFunc = THREE.LessEqualDepth;
    sm.polygonOffset = true;
    sm.polygonOffsetFactor = -2;
    sm.polygonOffsetUnits = -2;
    group.add(new THREE.LineSegments(lg, sm));
  }
  // Fault triangles: drawn red over the clay, seen through the model.
  const faults = req.faults || [];
  const faultCentres = [];
  if (faults.length) {
    const ft = [];
    for (const f of faults) {
      const c = new THREE.Vector3();
      for (const t of f.tris) {
        ft.push(t);
        for (let k = 0; k < 3; k++)
          c.add(
            new THREE.Vector3(
              flat[t * 9 + k * 3],
              flat[t * 9 + k * 3 + 1],
              flat[t * 9 + k * 3 + 2],
            ),
          );
      }
      c.multiplyScalar(1 / Math.max(1, f.tris.length * 3));
      faultCentres.push({ n: f.n, at: c });
    }
    const fp = new Float32Array(ft.length * 9);
    ft.forEach((t, i) => fp.set(flat.subarray(t * 9, t * 9 + 9), i * 9));
    const fg = new THREE.BufferGeometry();
    fg.setAttribute("position", new THREE.BufferAttribute(fp, 3));
    group.add(
      new THREE.Mesh(
        fg,
        new THREE.MeshBasicMaterial({
          color: FAULT,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.75,
          depthTest: false,
        }),
      ),
    );
    const fe = new THREE.LineSegments(
      new THREE.EdgesGeometry(fg, 0),
      new THREE.LineBasicMaterial({ color: FAULT, depthTest: false }),
    );
    group.add(fe);
  }
  // Region id per triangle, for marks.
  let regionGeo = null;
  if (req.regions) {
    const reg = u32(req.regions);
    const col = new Float32Array(tri * 9);
    for (let t = 0; t < tri; t++) {
      const id = reg[t] + 1;
      for (let k = 0; k < 3; k++) {
        col[t * 9 + k * 3] = (id & 255) / 255;
        col[t * 9 + k * 3 + 1] = ((id >> 8) & 255) / 255;
        col[t * 9 + k * 3 + 2] = 0;
      }
    }
    regionGeo = geo.clone();
    regionGeo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  }
  // a stated cut-out: its UVs and the base colour's alpha, so the mat shadow is cut out the same way
  const cut =
    req.texture &&
    req.texture.alphaTest !== undefined &&
    req.texture.maps &&
    req.texture.maps.baseColor &&
    geo.attributes.uv
      ? {
          uv: geo.attributes.uv.array,
          img: req.texture.maps.baseColor.image,
          test: req.texture.alphaTest,
        }
      : null;
  return {
    mesh: group,
    pts: geo.attributes.position.array,
    center,
    regionGeo,
    faultCentres,
    cut,
  };
}

// The surface maps of a texture request (PNG, base64) as textures in glTF orientation.
async function loadMaps(tex) {
  const out = {};
  for (const key of [
    "baseColor",
    "metallicRoughness",
    "emissive",
    "height",
    "normal",
  ]) {
    if (!tex[key]) continue;
    const img = new Image();
    const v = tex[key];
    const blobUrl =
      v instanceof Uint8Array
        ? URL.createObjectURL(new Blob([v], { type: "image/png" }))
        : null;
    img.src = blobUrl ?? `data:image/png;base64,${v}`;
    await img.decode();
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    const t = new THREE.Texture(img);
    t.flipY = false;
    t.colorSpace =
      key === "metallicRoughness" || key === "height" || key === "normal"
        ? THREE.NoColorSpace
        : THREE.SRGBColorSpace;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.anisotropy = 8;
    if (tex.repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.needsUpdate = true;
    out[key] = t;
  }
  return out;
}

// The textured model from a glTF binary, centred like the clay mesh.
async function buildTextured(req) {
  const bytes = b64ToBytes(req.glb);
  const gltf = await new GLTFLoader().parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    "",
  );
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const center = box.getCenter(new THREE.Vector3());
  const pts = [];
  const v = new THREE.Vector3();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const p = o.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).sub(center);
      pts.push(v.x, v.y, v.z);
    }
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) if (m) m.side = THREE.DoubleSide;
  });
  const inner = new THREE.Group();
  inner.position.set(-center.x, -center.y, -center.z);
  inner.add(root);
  const group = new THREE.Group();
  group.add(inner);
  return {
    mesh: group,
    pts: new Float32Array(pts),
    center,
    regionGeo: null,
    faultCentres: [],
  };
}

function orient(az, el) {
  const qy = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    (-az * Math.PI) / 180,
  );
  const qx = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    (el * Math.PI) / 180,
  );
  return qx.multiply(qy);
}

// Bounds of the turned model (or of the close-up box) in camera space.
function turnedBounds(model, q, focus) {
  const v = new THREE.Vector3();
  const b = {
    x0: Infinity,
    x1: -Infinity,
    y0: Infinity,
    y1: -Infinity,
    z0: Infinity,
    z1: -Infinity,
  };
  const p = model.pts;
  for (let i = 0; i < p.length; i += 3) {
    v.set(p[i], p[i + 1], p[i + 2]).applyQuaternion(q);
    if (v.z < b.z0) b.z0 = v.z;
    if (v.z > b.z1) b.z1 = v.z;
    if (!focus) {
      if (v.x < b.x0) b.x0 = v.x;
      if (v.x > b.x1) b.x1 = v.x;
      if (v.y < b.y0) b.y0 = v.y;
      if (v.y > b.y1) b.y1 = v.y;
    }
  }
  // the look's cast shadow on the mat is framed too in views from above (more than 10 degrees)
  const look = model.look;
  if (
    !focus &&
    look &&
    look.framePts &&
    look.upM.clone().applyQuaternion(q).z > 0.17
  ) {
    const f = look.framePts;
    for (let i = 0; i < f.length; i += 3) {
      v.set(f[i], f[i + 1], f[i + 2]).applyQuaternion(q);
      if (v.x < b.x0) b.x0 = v.x;
      if (v.x > b.x1) b.x1 = v.x;
      if (v.y < b.y0) b.y0 = v.y;
      if (v.y > b.y1) b.y1 = v.y;
    }
  }
  if (focus) {
    const c = model.center;
    for (let i = 0; i < 8; i++) {
      v.set(
        (i & 1 ? focus.max[0] : focus.min[0]) - c.x,
        (i & 2 ? focus.max[1] : focus.min[1]) - c.y,
        (i & 4 ? focus.max[2] : focus.min[2]) - c.z,
      ).applyQuaternion(q);
      if (v.x < b.x0) b.x0 = v.x;
      if (v.x > b.x1) b.x1 = v.x;
      if (v.y < b.y0) b.y0 = v.y;
      if (v.y > b.y1) b.y1 = v.y;
    }
  }
  return b;
}

/** Metres per pixel that fits this view in a w x h tile. */
function fitMpp(model, view, w, h, focus) {
  const b = turnedBounds(model, orient(view.az, view.el), focus);
  const ew = Math.max(b.x1 - b.x0, 1e-6),
    eh = Math.max(b.y1 - b.y0, 1e-6);
  // a close-up box fills the tile but for its stated margin (a share of the tile, both sides)
  const m = focus && focus.margin !== undefined ? focus.margin / 2 : MARGIN;
  return Math.max(eh / h, ew / w) / (1 - 2 * m);
}

// Places the model and returns a camera for one view. `mpp` fixes the scale (orthographic);
// `shift` moves the model centre by (dx, dy) pixels in the tile.
function placeCamera(model, rig, view, w, h, opt) {
  const cam3 = view.camera;
  if (cam3) {
    model.mesh.quaternion.identity();
    model.mesh.position.copy(model.center);
    model.mesh.updateMatrixWorld(true);
    const c = model.center;
    let cam;
    if (cam3.matrix) {
      cam = new THREE.PerspectiveCamera(cam3.fov || 40, w / h, 0.001, 1000);
      cam.matrixAutoUpdate = false;
      cam.matrix.fromArray(cam3.matrix);
      cam.matrix.decompose(cam.position, cam.quaternion, cam.scale);
      cam.matrixWorld.copy(cam.matrix);
      cam.matrixWorldInverse.copy(cam.matrix).invert();
    } else {
      const target = cam3.target
        ? new THREE.Vector3(...cam3.target)
        : c.clone();
      let position;
      if (cam3.position) position = new THREE.Vector3(...cam3.position);
      else {
        const az = ((cam3.az || 0) * Math.PI) / 180,
          el = ((cam3.el || 0) * Math.PI) / 180;
        position = target
          .clone()
          .add(
            new THREE.Vector3(
              Math.sin(az) * Math.cos(el),
              Math.sin(el),
              Math.cos(az) * Math.cos(el),
            ).multiplyScalar(cam3.distance),
          );
      }
      cam = new THREE.PerspectiveCamera(cam3.fov, w / h, 0.001, 1000);
      cam.position.copy(position);
      cam.up.set(0, 1, 0);
      if (Math.abs(position.clone().sub(target).normalize().y) > 0.999)
        cam.up.set(0, 0, -1);
      cam.lookAt(target);
      // roll: the camera turns about its view axis; the picture turns the other way
      if (cam3.roll) cam.rotateZ((cam3.roll * Math.PI) / 180);
      cam.updateMatrixWorld(true);
    }
    // near and far from the model's reach
    let far = 0;
    const p = model.pts;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.length; i += 3) {
      v.set(p[i] + c.x, p[i + 1] + c.y, p[i + 2] + c.z);
      far = Math.max(far, v.distanceTo(cam.position));
    }
    cam.far = far * 1.5 + 0.01;
    cam.near = Math.max(cam.far / 20000, 1e-4);
    if (cam3.projection) {
      cam.projectionMatrix.fromArray(cam3.projection);
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    } else cam.updateProjectionMatrix();
    rig.quaternion.copy(cam.quaternion);
    if (rig.userData.keyWorld)
      rig.userData.key.position.copy(
        rig.userData.keyWorld
          .clone()
          .applyQuaternion(cam.quaternion.clone().invert()),
      );
    rig.updateMatrixWorld(true);
    rig.userData.bounce.position.set(0, -1, 0);
    rig.userData.bounce.updateMatrixWorld(true);
    return { cam, mpp: null };
  }
  const q = orient(view.az, view.el);
  model.mesh.position.set(0, 0, 0);
  model.mesh.quaternion.copy(q);
  model.mesh.updateMatrixWorld(true);
  rig.quaternion.identity();
  if (rig.userData.keyWorld)
    rig.userData.key.position.copy(
      rig.userData.keyWorld.clone().applyQuaternion(q),
    );
  rig.updateMatrixWorld(true);
  rig.userData.bounce.position.copy(
    new THREE.Vector3(0, -1, 0).applyQuaternion(q),
  );
  rig.userData.bounce.updateMatrixWorld(true);
  const b = turnedBounds(model, q, opt.focus);
  const mpp = opt.mpp || fitMpp(model, view, w, h, opt.focus);
  const halfW = (mpp * w) / 2,
    halfH = (mpp * h) / 2;
  const sx = opt.shift ? opt.shift[0] : 0,
    sy = opt.shift ? opt.shift[1] : 0;
  const cx = (b.x0 + b.x1) / 2 - sx * mpp,
    cy = (b.y0 + b.y1) / 2 + sy * mpp;
  const depth = Math.max(b.z1 - b.z0, 1e-3);
  const cam = new THREE.OrthographicCamera(
    cx - halfW,
    cx + halfW,
    cy + halfH,
    cy - halfH,
    0.01,
    depth * 4 + 1,
  );
  cam.position.set(0, 0, b.z1 + depth + 0.5);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld(true);
  return { cam, mpp };
}

// Pixel position (tile space) of a point given in the model's own coordinates.
function project(model, cam, w, h, p) {
  const v = new THREE.Vector3(
    p[0] - model.center.x,
    p[1] - model.center.y,
    p[2] - model.center.z,
  ).applyMatrix4(model.mesh.matrixWorld);
  v.project(cam);
  return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h, v.z];
}

// Renders an id picture of the regions (exact colours, no antialias blending is relied on).
function idPass(model, cam, w, h) {
  const r = renderer();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0, 0, 0);
  const m = new THREE.Mesh(
    model.regionGeo,
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
  );
  m.matrixAutoUpdate = false;
  m.matrix.copy(model.mesh.matrixWorld);
  m.matrixWorld.copy(model.mesh.matrixWorld);
  scene.add(m);
  // a render target has no multisampling, so no blended ids at region borders
  const target = new THREE.WebGLRenderTarget(w, h, { samples: 0 });
  r.setRenderTarget(target);
  r.render(scene, cam);
  const px = new Uint8Array(w * h * 4);
  r.readRenderTargetPixels(target, 0, 0, w, h, px);
  r.setRenderTarget(null);
  target.dispose();
  m.material.dispose();
  // flip rows: WebGL reads bottom-up
  const ids = new Uint32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = ((h - 1 - y) * w + x) * 4;
      ids[y * w + x] = px[i] | (px[i + 1] << 8);
    }
  return ids;
}

// A silhouette mask of the model for one camera (any covered pixel).
function maskPass(model, cam, w, h) {
  const r = renderer();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0, 0, 0);
  const mat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    side: THREE.DoubleSide,
  });
  model.mesh.traverse((o) => {
    if (!o.isMesh || o.material.depthTest === false) return;
    const m = new THREE.Mesh(o.geometry, mat);
    m.matrixAutoUpdate = false;
    m.matrix.copy(o.matrixWorld);
    m.matrixWorld.copy(o.matrixWorld);
    scene.add(m);
  });
  r.setSize(w, h, false);
  r.render(scene, cam);
  const ctx = r.getContext();
  const px = new Uint8Array(w * h * 4);
  ctx.readPixels(0, 0, w, h, ctx.RGBA, ctx.UNSIGNED_BYTE, px);
  mat.dispose();
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      mask[y * w + x] = px[((h - 1 - y) * w + x) * 4] > 127 ? 1 : 0;
  return mask;
}

function outlineOf(mask, w, h) {
  const o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      if (
        x === 0 ||
        y === 0 ||
        x === w - 1 ||
        y === h - 1 ||
        !mask[i - 1] ||
        !mask[i + 1] ||
        !mask[i - w] ||
        !mask[i + w]
      )
        o[i] = 1;
    }
  return o;
}

// Exact Euclidean distance transform (squared), Felzenszwalb and Huttenlocher.
function edt(feature, w, h) {
  const INF = 1e20;
  const d = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = feature[i] ? 0 : INF;
  const n = Math.max(w, h);
  const f = new Float64Array(n),
    out = new Float64Array(n),
    v = new Int32Array(n),
    z = new Float64Array(n + 1);
  const pass = (len) => {
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++;
      out[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
    }
  };
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = d[y * w + x];
    pass(h);
    for (let y = 0; y < h; y++) d[y * w + x] = out[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = d[y * w + x];
    pass(w);
    for (let x = 0; x < w; x++) d[y * w + x] = out[x];
  }
  return d;
}

/** Largest distance from any outline pixel of one mask to the other's outline, both ways. */
function largestGap(a, b, w, h) {
  const oa = outlineOf(a, w, h),
    ob = outlineOf(b, w, h);
  const da = edt(oa, w, h),
    db = edt(ob, w, h);
  let best = { px: 0, at: [0, 0], side: "model" };
  let anyA = false,
    anyB = false;
  for (let i = 0; i < w * h; i++) {
    if (oa[i]) {
      anyA = true;
      if (db[i] > best.px * best.px)
        best = {
          px: Math.sqrt(db[i]),
          at: [i % w, (i / w) | 0],
          side: "model",
        };
    }
    if (ob[i]) {
      anyB = true;
      if (da[i] > best.px * best.px)
        best = {
          px: Math.sqrt(da[i]),
          at: [i % w, (i / w) | 0],
          side: "reference",
        };
    }
  }
  if (!anyA || !anyB) return null;
  return { ...best, outline: oa };
}

// ---- the CPU renderer's passes (req.measure "cpu"): the same pictures as idPass and maskPass and
// the same numbers as outlineOf and largestGap, computed in Node by native/render through the
// function the renderer backend exposes (window.__agentArtRaster). Geometry goes over once per
// sheet; each pass sends matrices only.
let cpuSent = new Set();
// req.measure "compare" (perf scripts only): the browser's passes are used, and each is also run
// on the CPU renderer; the differences are listed in the sheet's measureCompare.
let measureCompare = [];

/** Differences of two id (or mask) pictures: pixels, covered pixels, largest border shift. */
function compareIds(view, pass, a, b, w, h) {
  let ids = 0,
    cover = 0;
  const ma = new Uint8Array(w * h),
    mb = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (a[i] !== b[i]) ids++;
    ma[i] = a[i] ? 1 : 0;
    mb[i] = b[i] ? 1 : 0;
    if (ma[i] !== mb[i]) cover++;
  }
  const g = largestGap(ma, mb, w, h);
  measureCompare.push({
    view,
    pass,
    pixels: w * h,
    idsDiffer: ids,
    coverDiffer: cover,
    borderShiftPx: g ? g.px : null,
  });
}

function bytesToB64(u8) {
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000)
    s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
const b64Of = (a) =>
  bytesToB64(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));

function cpuDraw(geo, matrix, ids) {
  const key = geo.uuid;
  const d = { key, matrix: Array.from(matrix.elements) };
  if (!cpuSent.has(key)) {
    cpuSent.add(key);
    d.pos = b64Of(Float64Array.from(geo.attributes.position.array));
    if (geo.index) d.tri = b64Of(Uint32Array.from(geo.index.array));
    if (ids) d.ids = b64Of(ids);
  }
  return d;
}

const viewProjOf = (cam) =>
  Array.from(
    new THREE.Matrix4().multiplyMatrices(
      cam.projectionMatrix,
      cam.matrixWorldInverse,
    ).elements,
  );

async function cpuIds(model, cam, w, h) {
  const geo = model.regionGeo;
  // the region id per triangle, as idPass encodes it in the colour (r | g << 8)
  const col = geo.attributes.color.array;
  const n = col.length / 9;
  const ids = new Uint32Array(n);
  for (let t = 0; t < n; t++)
    ids[t] =
      Math.round(col[t * 9] * 255) | (Math.round(col[t * 9 + 1] * 255) << 8);
  const r = await window.__agentArtRaster("ids", {
    draws: [cpuDraw(geo, model.mesh.matrixWorld, ids)],
    viewProj: viewProjOf(cam),
    w,
    h,
  });
  const b = b64ToBytes(r);
  return new Uint32Array(b.buffer, b.byteOffset, w * h);
}

async function cpuMask(model, cam, w, h) {
  const draws = [];
  model.mesh.traverse((o) => {
    if (!o.isMesh || o.material.depthTest === false) return;
    draws.push(cpuDraw(o.geometry, o.matrixWorld, null));
  });
  const r = await window.__agentArtRaster("mask", {
    draws,
    viewProj: viewProjOf(cam),
    w,
    h,
  });
  return b64ToBytes(r);
}

async function cpuGap(a, b, w, h) {
  const r = await window.__agentArtRaster("gap", {
    a: bytesToB64(a),
    b: bytesToB64(b),
    w,
    h,
  });
  if (!r) return null;
  return {
    px: r.px,
    at: r.at,
    side: r.side,
    outline: b64ToBytes(r.outline),
  };
}

async function cpuOutline(mask, w, h) {
  const r = await window.__agentArtRaster("outline", {
    a: bytesToB64(mask),
    w,
    h,
  });
  return b64ToBytes(r);
}

// Reference mask: pixels that differ from the crop's border colour (median of the border).
function referenceMask(ctx, x, y, w, h) {
  const d = ctx.getImageData(x, y, w, h).data;
  const border = [[], [], []];
  for (let i = 0; i < w; i++)
    for (const j of [0, h - 1]) {
      const k = (j * w + i) * 4;
      for (let c = 0; c < 3; c++) border[c].push(d[k + c]);
    }
  for (let j = 0; j < h; j++)
    for (const i of [0, w - 1]) {
      const k = (j * w + i) * 4;
      for (let c = 0; c < 3; c++) border[c].push(d[k + c]);
    }
  const med = border.map((a) => a.sort((p, q) => p - q)[a.length >> 1]);
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const s =
      Math.abs(d[i * 4] - med[0]) +
      Math.abs(d[i * 4 + 1] - med[1]) +
      Math.abs(d[i * 4 + 2] - med[2]);
    mask[i] = s > 60 ? 1 : 0;
  }
  return mask;
}

function niceLength(maxMetres) {
  const p = Math.pow(10, Math.floor(Math.log10(maxMetres)));
  for (const k of [5, 2, 1]) if (k * p <= maxMetres) return k * p;
  return p;
}
function metresText(m) {
  if (m >= 1) return `${+m.toPrecision(3)} m`;
  if (m >= 0.01) return `${+(m * 100).toPrecision(3)} cm`;
  return `${+(m * 1000).toPrecision(3)} mm`;
}
function mppText(mpp) {
  return mpp >= 0.001
    ? `${+(mpp * 1000).toPrecision(3)} mm/px`
    : `${+(mpp * 1e6).toPrecision(3)} µm/px`;
}

function label(ctx, text, x, y, w, band, mpp) {
  ctx.fillStyle = BAND;
  ctx.fillRect(x, y, w, band);
  ctx.fillStyle = LABEL;
  ctx.font = `${Math.round(band * 0.5)}px sans-serif`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(text, x + 10, y + band / 2);
  if (mpp) {
    // scale bar at the right of the band: a round length no longer than a quarter of the tile
    const len = niceLength(mpp * w * 0.25);
    const px = Math.round(len / mpp);
    const right = x + w - 12;
    const yb = y + band / 2;
    ctx.textAlign = "right";
    const txt = `${metresText(len)}  (${mppText(mpp)})`;
    ctx.fillText(txt, right - px - 10, yb);
    ctx.fillRect(right - px, yb - 2, px, 4);
    ctx.fillRect(right - px, yb - 9, 2, 18);
    ctx.fillRect(right - 2, yb - 9, 2, 18);
    ctx.textAlign = "left";
  }
}

function markDisc(ctx, x, y, n, colour) {
  const r = 14;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = colour || MARK_FILL;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = MARK_TEXT;
  ctx.stroke();
  ctx.fillStyle = colour === FAULT ? "#ffffff" : MARK_TEXT;
  ctx.font = "bold 16px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(n), x, y + 1);
  ctx.textAlign = "left";
}

// Draws one view at (x, y, w, h) and its marks. Returns facts about the tile.
async function renderView(scene, rig, model, view, ctx, x, y, w, h, req, opt) {
  const r = renderer();
  r.setSize(w, h, false);
  const { cam, mpp } = placeCamera(model, rig, view, w, h, opt);
  if (model.look) syncLook(model.look, rig, model);
  if (req.environment) applyStatedEnvironment(req, model, view, cam, scene);
  r.render(scene, cam);
  ctx.drawImage(r.domElement, 0, 0, w, h, x, y, w, h);
  const placed = [];
  const clip = (px, py) => px >= 0 && py >= 0 && px < w && py < h;
  const marks = req.marks || {};
  let idsOnce = null;
  // the id pass on the page (WebGL) or in the CPU renderer (req.measure "cpu", in Node)
  const idsOf = async () => {
    if (req.measure === "cpu") return await cpuIds(model, cam, w, h);
    const a = idPass(model, cam, w, h);
    if (req.measure === "compare") {
      const b = await cpuIds(model, cam, w, h);
      compareIds(view.name, "ids", a, b, w, h);
      if (req.fit)
        measureCompare.push({
          view: view.name,
          pass: "fit",
          browser: fitStats(a, ctx.getImageData(x, y, w, h).data, w, h, req.fit),
          cpu: fitStats(b, ctx.getImageData(x, y, w, h).data, w, h, req.fit),
        });
    }
    return a;
  };
  const fit =
    req.fit && model.regionGeo
      ? fitStats(
          (idsOnce = await idsOf()),
          ctx.getImageData(x, y, w, h).data,
          w,
          h,
          req.fit,
        )
      : null;
  // regions: one disc per visible region, on its visible pixel nearest the visible centre
  if (model.regionGeo && marks.regions && marks.regions.length) {
    const ids = idsOnce || (await idsOf());
    const want = new Map(marks.regions.map((m) => [m.region + 1, m.n]));
    const acc = new Map();
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      if (!want.has(id)) continue;
      let a = acc.get(id);
      if (!a) acc.set(id, (a = { n: 0, sx: 0, sy: 0 }));
      a.n++;
      a.sx += i % w;
      a.sy += (i / w) | 0;
    }
    // nearest pixel of each region to its centre, preferring pixels well inside (one pass)
    for (const a of acc.values()) {
      a.mx = a.sx / a.n;
      a.my = a.sy / a.n;
      a.best = -1;
      a.bd = Infinity;
    }
    for (let i = 0; i < ids.length; i++) {
      const a = acc.get(ids[i]);
      if (!a || a.n < 30) continue;
      const id = ids[i];
      const px = i % w,
        py = (i / w) | 0;
      const inside =
        ids[i - 6] === id &&
        ids[i + 6] === id &&
        ids[i - 6 * w] === id &&
        ids[i + 6 * w] === id;
      const d = (px - a.mx) ** 2 + (py - a.my) ** 2 + (inside ? 0 : 1e6);
      if (d < a.bd) {
        a.bd = d;
        a.best = i;
      }
    }
    for (const [id, a] of acc) {
      if (a.n < 30) continue;
      const best = a.best;
      const px = best % w,
        py = (best / w) | 0;
      markDisc(ctx, x + px, y + py, want.get(id));
      placed.push({ n: want.get(id), x: px, y: py });
    }
    r.setSize(w, h, false);
  }
  // named edges: polylines in the model's coordinates
  for (const e of marks.edges || []) {
    const pts = e.points.map((p) => project(model, cam, w, h, p));
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.strokeStyle = "#ff4fd8";
    ctx.lineWidth = 3;
    ctx.beginPath();
    pts.forEach((p, i) =>
      i ? ctx.lineTo(x + p[0], y + p[1]) : ctx.moveTo(x + p[0], y + p[1]),
    );
    ctx.stroke();
    ctx.restore();
    const mid = pts[Math.floor((pts.length - 1) / 2)];
    const nxt =
      pts[Math.min(pts.length - 1, Math.floor((pts.length - 1) / 2) + 1)];
    const mx = (mid[0] + nxt[0]) / 2,
      my = (mid[1] + nxt[1]) / 2;
    if (clip(mx, my)) {
      markDisc(ctx, x + mx, y + my - 18, e.n);
      placed.push({ n: e.n, x: mx, y: my });
    }
  }
  // landmarks: a cross and a disc
  for (const l of marks.landmarks || []) {
    const [px, py] = project(model, cam, w, h, l.at);
    if (!clip(px, py)) continue;
    ctx.strokeStyle = "#ff4fd8";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + px - 7, y + py);
    ctx.lineTo(x + px + 7, y + py);
    ctx.moveTo(x + px, y + py - 7);
    ctx.lineTo(x + px, y + py + 7);
    ctx.stroke();
    markDisc(ctx, x + px + 16, y + py - 16, l.n);
    placed.push({ n: l.n, x: px, y: py });
  }
  // faults: numbered red discs beside the red triangles
  for (const f of model.faultCentres) {
    const [px, py] = project(model, cam, w, h, [
      f.at.x + model.center.x,
      f.at.y + model.center.y,
      f.at.z + model.center.z,
    ]);
    if (!clip(px, py)) continue;
    markDisc(ctx, x + px + 18, y + py - 18, f.n, FAULT);
    placed.push({ n: f.n, x: px, y: py });
  }
  return fit ? { cam, mpp, placed, fit } : { cam, mpp, placed };
}

// Colour numbers of the drawn pixels of stated regions (sRGB 0..255): pixels inside the region
// whose four neighbours are in it too (no blended border), mean colour, luminance mean, spread
// (standard deviation) and percentiles.
function fitStats(ids, px, w, h, entries) {
  return entries.map((e) => {
    const want = new Set(e.ids.map((r) => r + 1));
    const hist = new Uint32Array(256);
    let n = 0,
      sr = 0,
      sg = 0,
      sb = 0,
      sl = 0,
      sl2 = 0;
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (
          !want.has(ids[i]) ||
          !want.has(ids[i - 1]) ||
          !want.has(ids[i + 1]) ||
          !want.has(ids[i - w]) ||
          !want.has(ids[i + w])
        )
          continue;
        const r = px[i * 4],
          g = px[i * 4 + 1],
          b = px[i * 4 + 2];
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        n++;
        sr += r;
        sg += g;
        sb += b;
        sl += l;
        sl2 += l * l;
        hist[Math.min(255, Math.round(l))]++;
      }
    const pc = (f) => {
      let acc = 0;
      const at = f * (n - 1);
      for (let k = 0; k < 256; k++) {
        acc += hist[k];
        if (acc > at) return k;
      }
      return 255;
    };
    const mean = n ? sl / n : 0;
    return {
      n,
      rgb: n ? [sr / n, sg / n, sb / n] : [0, 0, 0],
      mean,
      sd: n ? Math.sqrt(Math.max(0, sl2 / n - mean * mean)) : 0,
      p10: n ? pc(0.1) : 0,
      p50: n ? pc(0.5) : 0,
      p90: n ? pc(0.9) : 0,
    };
  });
}

async function loadPicture(b64, mime) {
  const blob = new Blob([b64ToBytes(b64)], { type: mime });
  return await createImageBitmap(blob);
}

function viewText(v) {
  if (v.camera) {
    const c = v.camera;
    return `${v.name}  (perspective ${c.fov || 40}°)`;
  }
  return `${v.name}  (az ${v.az}, el ${v.el})`;
}

function insidePoly(p, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i],
      b = poly[j];
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      c = !c;
  }
  return c;
}

// Given outlines (picture pixels, relative to the crop) over one tile of the reference row.
// Labels sit inside their outline when it has room, else beside it with a leader line; a label
// that would cover another is moved, and dropped to the key under the row (by number) when no
// place is free. `dropped` collects the key (same on every tile: the placement is deterministic).
function drawOutlines(ctx, ox, oy, W, H, outlines, s, flip, dropped) {
  const tx = (p) => [ox + (flip ? W - p[0] * s : p[0] * s), oy + p[1] * s];
  const font = 14;
  const placed = [];
  const free = (r) =>
    r[0] >= ox + 2 &&
    r[1] >= oy + 2 &&
    r[2] <= ox + W - 2 &&
    r[3] <= oy + H - 2 &&
    !placed.some(
      (q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1],
    );
  ctx.save();
  ctx.beginPath();
  ctx.rect(ox, oy, W, H);
  ctx.clip();
  const polys = outlines.map((o) => o.points.map(tx));
  // lines first, so no line is drawn over a label
  outlines.forEach((o, i) => {
    const pts = polys[i];
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = 4;
    ctx.setLineDash(o.dashed ? [9, 6] : []);
    const path = () => {
      ctx.beginPath();
      pts.forEach((p, k) =>
        k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]),
      );
      if (o.closed) ctx.closePath();
    };
    path();
    ctx.globalAlpha = 0.5;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = o.colour;
    ctx.lineWidth = 2;
    path();
    ctx.stroke();
  });
  ctx.setLineDash([]);
  ctx.font = `bold ${font}px sans-serif`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  // small outlines first: they have the fewest places
  const order = outlines
    .map((o, i) => {
      const xs = polys[i].map((p) => p[0]),
        ys = polys[i].map((p) => p[1]);
      const b = [
        Math.min(...xs),
        Math.min(...ys),
        Math.max(...xs),
        Math.max(...ys),
      ];
      return { o, i, b, area: (b[2] - b[0]) * (b[3] - b[1]) };
    })
    .filter((e) => e.o.label !== "")
    .sort((a, b) => a.area - b.area || a.i - b.i);
  // numbers count labelled outlines only, in the given order
  const numOf = new Map();
  outlines.forEach((o, i) => {
    if (o.label !== "") numOf.set(i, numOf.size + 1);
  });
  for (const { o, i, b } of order) {
    const num = numOf.get(i);
    const text = `${num} ${o.label}`;
    const tw = ctx.measureText(text).width + 8,
      th = font + 6;
    const cx = (b[0] + b[2]) / 2,
      cy = (b[1] + b[3]) / 2;
    let rect = null,
      leader = null;
    if (
      o.closed &&
      b[2] - b[0] >= tw + 6 &&
      b[3] - b[1] >= th + 4 &&
      insidePoly([cx, cy], polys[i])
    ) {
      const r = [cx - tw / 2, cy - th / 2, cx + tw / 2, cy + th / 2];
      if (free(r)) rect = r;
    }
    if (!rect)
      for (const d of [12, 40, 80])
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, -1],
          [0, 1],
          [1, -1],
          [-1, -1],
          [1, 1],
          [-1, 1],
        ]) {
          if (rect) break;
          const x = dx > 0 ? b[2] + d : dx < 0 ? b[0] - d - tw : cx - tw / 2;
          const y = dy > 0 ? b[3] + d : dy < 0 ? b[1] - d - th : cy - th / 2;
          const r = [x, y, x + tw, y + th];
          if (free(r)) {
            rect = r;
            // leader from the label's nearest corner or side to the outline's box
            const lx = Math.max(r[0], Math.min(cx, r[2])),
              ly = Math.max(r[1], Math.min(cy, r[3]));
            leader = [
              lx,
              ly,
              Math.max(b[0], Math.min(lx, b[2])),
              Math.max(b[1], Math.min(ly, b[3])),
            ];
          }
        }
    if (!rect) {
      // no room: the number alone at the outline's centre, the name in the key under the row
      dropped.set(num, o.label);
      const t = String(num);
      const w = ctx.measureText(t).width + 8;
      ctx.fillStyle = "rgba(0,0,0,0.7)";
      ctx.fillRect(cx - w / 2, cy - th / 2, w, th);
      ctx.fillStyle = o.colour;
      ctx.fillText(t, cx - w / 2 + 4, cy + 1);
      continue;
    }
    placed.push(rect);
    if (leader) {
      ctx.strokeStyle = o.colour;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(leader[0], leader[1]);
      ctx.lineTo(leader[2], leader[3]);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(0,0,0,0.7)";
    ctx.fillRect(rect[0], rect[1], tw, th);
    ctx.fillStyle = o.colour;
    ctx.fillText(text, rect[0] + 4, (rect[1] + rect[3]) / 2 + 1);
  }
  ctx.restore();
}

async function sheet(req) {
  cpuSent = new Set();
  measureCompare = [];
  const tile = req.tile,
    band = req.band,
    gap = req.gap,
    cols = req.columns;
  const { scene, rig } = studioScene(req.light);
  if (req.texture) req.texture.maps = await loadMaps(req.texture);
  // a clay, colours or materials sheet that draws the surface's normal map (and its occlusion)
  if (req.detail) req.detail.maps = await loadMaps(req.detail);
  // a stated surround replaces the textured mode's own small studio (set per view on each material)
  if (
    req.textured &&
    !req.environment &&
    (!req.texture || req.texture.environment !== false)
  )
    scene.environment = studioEnvironment(renderer());
  // the tone curve: none (default, as before) or the roll-off above a knee
  renderer().toneMapping =
    req.tone != null ? THREE.CustomToneMapping : THREE.NoToneMapping;
  renderer().toneMappingExposure = req.tone != null ? req.tone : 1;
  const model =
    req.glb && req.textured ? await buildTextured(req) : buildMesh(req);
  scene.add(model.mesh);
  // shadows only for a sheet that asks for the look's light
  renderer().shadowMap.enabled = !!req.look;
  renderer().shadowMap.type = THREE.PCFShadowMap;
  model.look = req.look ? setupLook(scene, rig, model, req.look) : null;
  // a stated surround is the soft light: only the key stays (a fill, rim, bounce or light from
  // above would put its own mirror highlight on every bevel at its half angle)
  if (req.environment && req.environment.lights === "key") {
    const keep = model.look ? model.look.key : rig.userData.key;
    scene.traverse((o) => {
      if (o.isLight && o !== keep) o.intensity = 0;
    });
  }
  // the sheet's exposure: every light and every reflection times it (default 1: as before)
  const ex = req.exposure ?? 1;
  // under a stated surround the look's exposure reaches the reflections too: each material holds
  // the surround, so the scene's environment strength the look sets is not read (without a
  // surround the look acts as before; its lights already carry its exposure)
  const reflectEx =
    ex * (req.environment && req.look ? (req.look.exposure ?? 1) : 1);
  if (ex !== 1)
    scene.traverse((o) => {
      if (o.isLight) o.intensity *= ex;
    });
  if (reflectEx !== 1)
    model.mesh.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material])
        if (m.envMapIntensity !== undefined) m.envMapIntensity *= reflectEx;
    });
  // a dark surround: light parts and highlights read against it
  if (req.surround === "dark")
    scene.background = new THREE.Color(DARK_SURROUND);
  // a stated backdrop colour (the surround itself is set per view); none stated: as before
  if (
    req.environment &&
    req.environment.backdrop &&
    req.environment.backdrop.colour
  )
    scene.background = new THREE.Color(req.environment.backdrop.colour);
  const views = req.views;
  const rows = Math.ceil(views.length / cols);
  const focus = req.focus || null;
  // one scale for every tile, when asked: the largest that fits each view
  let shared = null;
  if (req.scale && req.scale.mode === "fixed") shared = req.scale.mpp;
  else if (req.scale && req.scale.mode === "shared") {
    shared = 0;
    for (const v of views)
      if (!v.camera)
        shared = Math.max(shared, fitMpp(model, v, tile, tile, focus));
    if (!shared) shared = null;
  }
  let refRow = null;
  if (req.reference) {
    const ref = req.reference;
    const extra = req.referenceExtra || null;
    const img = await loadPicture(ref.data, ref.mime);
    let [cx, cy, cw, ch] = ref.crop || [0, 0, img.width, img.height];
    cx = Math.max(0, Math.min(img.width - 1, cx));
    cy = Math.max(0, Math.min(img.height - 1, cy));
    cw = Math.max(1, Math.min(img.width - cx, cw));
    ch = Math.max(1, Math.min(img.height - cy, ch));
    const H = ref.height || tile;
    const free = Math.min(Math.max((H * cw) / ch, H * 0.5), H * 2.5);
    // at a known scale the crop keeps its own aspect, so pixels map to metres exactly
    const W = Math.round(ref.mpp || ref.view.camera ? (H * cw) / ch : free);
    refRow = {
      img,
      crop: [cx, cy, cw, ch],
      H,
      W,
      view: ref.view,
      flip: !!ref.flip,
      mpp: ref.mpp || null,
      at: ref.at || null,
      overlay:
        !!(ref.mpp || ref.view.camera) && !(extra && extra.overlay === false),
      gap: !(extra && extra.gap === false),
      // far-side edges in the overlay: "faint" (default), "off" or "full"
      hidden: (extra && extra.hidden) || "faint",
      // our render over the picture at this opacity (with our outline) instead of edges over a dimmed picture
      opacity:
        extra && typeof extra.opacity === "number" ? extra.opacity : null,
      outlines: (extra && extra.outlines) || [],
    };
  }
  // a strip under the reference row for outline labels that found no room beside their outline
  const keyH = refRow && refRow.outlines.length ? band : 0;
  const gridW = cols * tile + (cols - 1) * gap;
  const refW = refRow
    ? refRow.W * (refRow.overlay ? 3 : 2) + gap * (refRow.overlay ? 2 : 1)
    : 0;
  const width = Math.max(gridW, refW);
  const refH = refRow ? refRow.H + band + gap + keyH : 0;
  const height = refH + rows * (tile + band) + (rows - 1) * gap;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = BAND;
  ctx.fillRect(0, 0, width, height);
  const tiles = [];
  let overlay = null;
  let outlineKey = [];
  if (refRow) {
    const { img, crop, H, W, view, flip } = refRow;
    const s = H / crop[3]; // sheet pixels per crop pixel
    const mppD = refRow.mpp ? refRow.mpp / s : null;
    label(
      ctx,
      flip ? "reference (mirrored)" : "reference",
      0,
      0,
      W,
      band,
      mppD,
    );
    const drawCrop = (ox) => {
      ctx.save();
      if (flip) {
        ctx.translate(ox + W, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(img, crop[0], crop[1], crop[2], crop[3], 0, band, W, H);
      } else
        ctx.drawImage(img, crop[0], crop[1], crop[2], crop[3], ox, band, W, H);
      ctx.restore();
    };
    ctx.imageSmoothingQuality = "high";
    drawCrop(0);
    tiles.push({ name: "reference", x: 0, y: band, w: W, h: H, mpp: mppD });
    // model at the reference's scale, its centre where the reference says (default: crop centre)
    // a mirrored crop is drawn right to left, so the picture pixel is mirrored too
    const shift = refRow.at
      ? [
          (flip ? W - refRow.at[0] * s : refRow.at[0] * s) - W / 2,
          refRow.at[1] * s - H / 2,
        ]
      : null;
    const vopt = { focus, mpp: mppD, shift };
    const t = await renderView(
      scene,
      rig,
      model,
      view,
      ctx,
      W + gap,
      band,
      W,
      H,
      req,
      vopt,
    );
    label(ctx, viewText(view), W + gap, 0, W, band, t.mpp);
    tiles.push({
      name: view.name,
      az: view.az,
      el: view.el,
      x: W + gap,
      y: band,
      w: W,
      h: H,
      mpp: t.mpp,
      marks: t.placed,
      ...(t.fit ? { fit: t.fit } : {}),
    });
    if (refRow.overlay) {
      // overlay: the reference crop, dimmed, with the model's outline and edges drawn over it
      const ox = 2 * (W + gap);
      drawCrop(ox);
      const over = refRow.opacity;
      if (over === null) {
        ctx.fillStyle = "rgba(0,0,0,0.35)";
        ctx.fillRect(ox, band, W, H);
      }
      const cpu = req.measure === "cpu";
      const modelMask = cpu
        ? await cpuMask(model, t.cam, W, H)
        : maskPass(model, t.cam, W, H);
      // the gap is measured against the picture only when asked (default); a caller that draws
      // its own outlines turns it off, since lines and labels on the picture would be measured
      const refMask = refRow.gap ? referenceMask(ctx, 0, band, W, H) : null;
      const g = !refMask
        ? null
        : cpu
          ? await cpuGap(modelMask, refMask, W, H)
          : largestGap(modelMask, refMask, W, H);
      if (req.measure === "compare") {
        const m2 = await cpuMask(model, t.cam, W, H);
        compareIds(view.name, "mask", modelMask, m2, W, H);
        if (refMask) {
          const g2 = largestGap(m2, refMask, W, H);
          measureCompare.push({
            view: view.name,
            pass: "gap",
            browser: g ? { px: g.px, at: g.at, side: g.side } : null,
            cpu: g2 ? { px: g2.px, at: g2.at, side: g2.side } : null,
          });
        }
      }
      const modelOutline = g
        ? g.outline
        : refRow.gap
          ? null
          : cpu
            ? await cpuOutline(modelMask, W, H)
            : outlineOf(modelMask, W, H);
      // feature edges of the model in the overlay
      const r = renderer();
      const lineScene = new THREE.Scene();
      model.mesh.traverse((o) => {
        if (!o.isLineSegments) return;
        const l = new THREE.LineSegments(
          o.geometry,
          lineMaterial(OVERLAY_EDGE, 1),
        );
        l.matrixAutoUpdate = false;
        l.matrix.copy(o.matrixWorld);
        l.matrixWorld.copy(o.matrixWorld);
        lineScene.add(l);
      });
      r.setSize(W, H, false);
      r.setClearColor(0x000000, 0);
      lineScene.background = null;
      r.setClearAlpha(0);
      r.render(lineScene, t.cam);
      const lines = r.domElement;
      // the canvas has no alpha: draw lines where they are bright
      const tmp = new OffscreenCanvas(W, H);
      const tctx = tmp.getContext("2d");
      tctx.drawImage(lines, 0, 0, W, H, 0, 0, W, H);
      const lp = tctx.getImageData(0, 0, W, H);
      // the near edges alone: the model's surfaces fill the depth first (drawing nothing), so an
      // edge behind a surface (a far side seen through the body) fails the depth test
      const hidden = refRow.hidden;
      let vis = null;
      if (hidden !== "full") {
        const hideMat = new THREE.MeshBasicMaterial({
          colorWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 1,
        });
        model.mesh.traverse((o) => {
          if (!o.isMesh) return;
          const m = new THREE.Mesh(o.geometry, hideMat);
          m.matrixAutoUpdate = false;
          m.matrix.copy(o.matrixWorld);
          m.matrixWorld.copy(o.matrixWorld);
          m.renderOrder = -1;
          lineScene.add(m);
        });
        r.render(lineScene, t.cam);
        tctx.clearRect(0, 0, W, H);
        tctx.drawImage(r.domElement, 0, 0, W, H, 0, 0, W, H);
        vis = tctx.getImageData(0, 0, W, H);
      }
      const od = ctx.getImageData(ox, band, W, H);
      if (over !== null) {
        // our render (the tile beside) over the picture where the model is
        const ours = ctx.getImageData(W + gap, band, W, H);
        for (let i = 0; i < W * H; i++)
          if (modelMask[i])
            for (let c = 0; c < 3; c++)
              od.data[i * 4 + c] =
                od.data[i * 4 + c] * (1 - over) + ours.data[i * 4 + c] * over;
      }
      const lit = (d, i) => d.data[i * 4] > 120 && d.data[i * 4 + 1] > 100;
      for (let i = 0; i < W * H && over === null; i++) {
        if (!lit(lp, i)) continue;
        const near = !vis || lit(vis, i);
        if (!near && hidden === "off") continue;
        // far side: faint (a third of the line colour over the picture)
        const k = near ? 1 : 0.3;
        od.data[i * 4] = od.data[i * 4] * (1 - k) + 255 * k;
        od.data[i * 4 + 1] = od.data[i * 4 + 1] * (1 - k) + 216 * k;
        od.data[i * 4 + 2] = od.data[i * 4 + 2] * (1 - k) + 74 * k;
      }
      if (modelOutline) {
        const oc = modelOutline;
        for (let i = 0; i < W * H; i++)
          if (oc[i]) {
            od.data[i * 4] = 255;
            od.data[i * 4 + 1] = 140;
            od.data[i * 4 + 2] = 26;
          }
      }
      ctx.putImageData(od, ox, band);
      if (g) {
        ctx.strokeStyle = "#ff2a2a";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(ox + g.at[0], band + g.at[1], 16, 0, Math.PI * 2);
        ctx.stroke();
        overlay = {
          gapPx: g.px / s,
          at: [
            crop[0] + (flip ? W - g.at[0] : g.at[0]) / s,
            crop[1] + g.at[1] / s,
          ],
          on: g.side,
        };
      }
      label(
        ctx,
        g
          ? `overlay${over !== null ? ` (ours at ${Math.round(over * 100)} %)` : ""}: largest gap ${(g.px / s).toFixed(1)} px`
          : refRow.gap
            ? "overlay: no outline found"
            : "overlay: model outline (orange) over the picture",
        ox,
        0,
        W,
        band,
        mppD,
      );
      tiles.push({ name: "overlay", x: ox, y: band, w: W, h: H, mpp: mppD });
      r.setClearAlpha(1);
    }
    if (refRow.outlines.length) {
      const n = refRow.overlay ? 3 : 2;
      const dropped = new Map();
      for (let i = 0; i < n; i++)
        drawOutlines(
          ctx,
          i * (W + gap),
          band,
          W,
          H,
          refRow.outlines,
          s,
          flip,
          dropped,
        );
      outlineKey = [...dropped].map(([k, v]) => `${k} ${v}`);
      if (outlineKey.length) {
        ctx.fillStyle = LABEL;
        ctx.font = `${Math.round(band * 0.42)}px sans-serif`;
        ctx.textBaseline = "middle";
        ctx.textAlign = "left";
        let text = `labels: ${outlineKey.join(",  ")}`;
        const maxW = n * W + (n - 1) * gap - 20;
        while (text.length > 10 && ctx.measureText(text).width > maxW)
          text = `${text.slice(0, -4)}...`;
        ctx.fillText(text, 10, band + H + keyH / 2);
      }
    }
  }
  for (const [i, view] of views.entries()) {
    const c = i % cols,
      rr = Math.floor(i / cols);
    const x = c * (tile + gap),
      y = refH + rr * (tile + band + gap);
    // a picture camera keeps the picture's shape, centred in its tile
    const asp = view.camera && view.camera.aspect > 0 ? view.camera.aspect : 1;
    const tw = asp >= 1 ? tile : Math.round(tile * asp);
    const th = asp >= 1 ? Math.round(tile / asp) : tile;
    const tx = x + (tile - tw) / 2,
      ty = y + band + (tile - th) / 2;
    if (asp !== 1) {
      ctx.fillStyle = BAND;
      ctx.fillRect(x, y + band, tile, tile);
    }
    const t = await renderView(
      scene,
      rig,
      model,
      view,
      ctx,
      tx,
      ty,
      tw,
      th,
      req,
      {
        focus,
        mpp: view.camera ? null : shared,
      },
    );
    label(ctx, viewText(view), x, y, tile, band, t.mpp);
    tiles.push({
      name: view.name,
      az: view.az,
      el: view.el,
      x: tx,
      y: ty,
      w: tw,
      h: th,
      mpp: t.mpp,
      marks: t.placed,
      ...(t.fit ? { fit: t.fit } : {}),
    });
  }
  model.mesh.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of ms) {
        if (m.map) m.map.dispose();
        m.dispose();
      }
    }
  });
  if (model.regionGeo) model.regionGeo.dispose();
  const stated = req.environment && req.environment.backdrop;
  const backdrop =
    stated && stated.blur !== undefined
      ? `the surround, blurred ${stated.blur}`
      : model.look || req.surround === "dark" || stated
        ? `#${scene.background.getHexString()}`
        : BACKDROP;
  const values =
    model.look && req.look.check && req.look.check.length
      ? valueProbe(scene, rig, model, req.look.check)
      : null;
  const probe =
    model.look && req.look.probe && req.look.probe.normals
      ? lightProbe(scene, rig, model, req.look.probe)
      : null;
  return {
    png: await pngBytes(canvas),
    width,
    height,
    tiles,
    backdrop,
    values,
    probe,
    overlay,
    outlineKey,
    ...(req.measure === "compare" ? { measureCompare } : {}),
  };
}

async function loadGlb(b64) {
  const bytes = b64ToBytes(b64);
  const gltf = await new GLTFLoader().parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    "",
  );
  gltf.scene.updateMatrixWorld(true);
  const pos = [],
    idx = [],
    cols = [];
  let hasColor = false;
  let hasTexture = false;
  gltf.scene.traverse((o) => {
    if (!o.isMesh || !o.geometry.attributes.position) return;
    const g = o.geometry;
    const p = g.attributes.position;
    const base = pos.length / 3;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
      pos.push(v.x, v.y, v.z);
    }
    const ind = g.index
      ? g.index.array
      : Array.from({ length: p.count }, (_, i) => i);
    const mat = Array.isArray(o.material) ? o.material[0] : o.material;
    if (mat && mat.map) hasTexture = true;
    const mc =
      mat && mat.color ? mat.color.clone().convertLinearToSRGB() : null;
    const vc = g.attributes.color;
    for (let t = 0; t + 2 < ind.length; t += 3) {
      idx.push(base + ind[t], base + ind[t + 1], base + ind[t + 2]);
      if (vc) {
        hasColor = true;
        cols.push(vc.getX(ind[t]), vc.getY(ind[t]), vc.getZ(ind[t]));
      } else if (mc) {
        cols.push(mc.r, mc.g, mc.b);
        if (mc.r < 0.99 || mc.g < 0.99 || mc.b < 0.99) hasColor = true;
      } else cols.push(1, 1, 1);
    }
  });
  return {
    positions: new Uint8Array(new Float32Array(pos).buffer),
    indices: new Uint8Array(new Uint32Array(idx).buffer),
    faceColors: hasColor ? new Uint8Array(new Float32Array(cols).buffer) : null,
    textured: hasTexture,
  };
}

async function decode(b64, mime) {
  const img = await loadPicture(b64, mime || "image/png");
  const c = new OffscreenCanvas(img.width, img.height);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, img.width, img.height, {
    colorSpace: "srgb",
  });
  return {
    width: img.width,
    height: img.height,
    rgba: new Uint8Array(d.data.buffer),
  };
}

async function encode(width, height, rgbaB64) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const ctx = c.getContext("2d");
  const data = new ImageData(
    new Uint8ClampedArray(b64ToBytes(rgbaB64)),
    width,
    height,
  );
  ctx.putImageData(data, 0, 0);
  return await pngBytes(c);
}

// The canvas as PNG bytes (the same encoder as toDataURL, without the base64 text).
function pngBytes(canvas) {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => {
      if (!b) reject(new Error("studio: the canvas gave no PNG"));
      else b.arrayBuffer().then((a) => resolve(new Uint8Array(a)), reject);
    }, "image/png"),
  );
}

// Every { $blob: url } in a request becomes the bytes the route serves at that url (fetched in parallel).
async function unwire(v) {
  const jobs = [];
  const walk = (o) => {
    if (!o || typeof o !== "object") return;
    for (const k of Object.keys(o)) {
      const x = o[k];
      if (x && typeof x === "object" && typeof x.$blob === "string")
        jobs.push(
          fetch(x.$blob)
            .then((r) => {
              if (!r.ok) throw new Error(`studio: ${x.$blob} answered ${r.status}`);
              return r.arrayBuffer();
            })
            .then((a) => {
              o[k] = new Uint8Array(a);
            }),
        );
      else walk(x);
    }
  };
  walk(v);
  await Promise.all(jobs);
  return v;
}

// One call from the renderer backend: the arguments' binary fields fetched, then the function run.
async function call(name, args) {
  const fn = { sheet, loadGlb, decode, encode }[name];
  if (!fn) throw new Error(`studio: no function ${name}`);
  return await fn(...(await unwire(args)));
}

window.studio = { sheet, loadGlb, decode, encode, call, ready: true };

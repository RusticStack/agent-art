// Studio page: runs in headless Chromium, loaded by src/core3d/backends/renderer.ts.
// One neutral studio. The camera and the lights never move; the model turns.
// Axes: right-handed, Y up, metres. The asset faces +Z; its left side is +X.
// A view is (azimuth, elevation) in degrees of the camera direction seen from the model:
// azimuth 0 = front (+Z), 90 = left side (+X); elevation 90 = top (+Y).
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

// Studio constants. Changing any of these changes every phase 0 picture.
const BACKDROP = "#4d6a86"; // muted blue: differs from white, grey and near-black clay by hue or value
const BAND = "#1c2127"; // label band and sheet background
const LABEL = "#e8edf2";
const CLAY = "#b4b4b4";
const EDGE = "#15181c";
const EDGE_ANGLE = 20; // degrees
const MARGIN = 0.06; // fraction of the tile left empty on each side of the model's longer extent

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64(bytes) {
  let s = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step)
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  return btoa(s);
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

function studioScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BACKDROP);
  // Fixed lights, in world space (camera space: the camera looks down -Z from +Z).
  const key = new THREE.DirectionalLight(0xffffff, 1.9);
  key.position.set(-0.55, 0.75, 0.65); // upper left, in front
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xffffff, 0.55);
  fill.position.set(0.8, -0.1, 0.45); // right, level
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xffffff, 0.35);
  rim.position.set(0.2, 0.5, -0.8); // behind, so back-facing planes still separate
  scene.add(rim);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa0a8, 0.55));
  return scene;
}

function buildMesh(req) {
  const pos = f32(req.positions);
  const idx = u32(req.indices);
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
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(flat, 3));
  geo.computeBoundingBox();
  const center = geo.boundingBox.getCenter(new THREE.Vector3());
  geo.translate(-center.x, -center.y, -center.z);
  geo.computeVertexNormals(); // non-indexed: one normal per facet
  let material;
  const useColors = req.useColors && req.faceColors;
  if (useColors) {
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
      flatShading: true,
      roughness: 0.85,
      metalness: 0,
    });
  } else {
    material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(req.clay || CLAY),
      flatShading: true,
      roughness: 0.85,
      metalness: 0,
    });
  }
  material.side = THREE.DoubleSide;
  material.polygonOffset = true;
  material.polygonOffsetFactor = 1;
  material.polygonOffsetUnits = 1;
  const mesh = new THREE.Mesh(geo, material);
  if (req.edges !== false) {
    // Feature edges (facets meeting at more than EDGE_ANGLE) as thin dark lines, so coplanar
    // steps (a slot floor seen from straight above) still read. They turn with the model.
    const eg = new THREE.EdgesGeometry(geo, EDGE_ANGLE);
    mesh.add(
      new THREE.LineSegments(
        eg,
        new THREE.LineBasicMaterial({
          color: EDGE,
          transparent: true,
          opacity: 0.55,
        }),
      ),
    );
  }
  return { mesh, pts: flat };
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

// Render one view into ctx at (x, y, w, h). Returns the fitted extent in metres.
function renderView(scene, model, view, ctx, x, y, w, h) {
  const r = renderer();
  r.setSize(w, h, false);
  const q = orient(view.az, view.el);
  model.mesh.quaternion.copy(q);
  model.mesh.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity;
  const p = model.pts;
  for (let i = 0; i < p.length; i += 3) {
    v.set(p[i], p[i + 1], p[i + 2]).applyQuaternion(q);
    if (v.x < x0) x0 = v.x;
    if (v.x > x1) x1 = v.x;
    if (v.y < y0) y0 = v.y;
    if (v.y > y1) y1 = v.y;
    if (v.z < z0) z0 = v.z;
    if (v.z > z1) z1 = v.z;
  }
  const cx = (x0 + x1) / 2,
    cy = (y0 + y1) / 2;
  const ew = Math.max(x1 - x0, 1e-6),
    eh = Math.max(y1 - y0, 1e-6);
  const aspect = w / h;
  let halfH = Math.max(eh / 2, ew / 2 / aspect) / (1 - 2 * MARGIN);
  const halfW = halfH * aspect;
  const depth = Math.max(z1 - z0, 1e-3);
  const cam = new THREE.OrthographicCamera(
    cx - halfW,
    cx + halfW,
    cy + halfH,
    cy - halfH,
    0.01,
    depth * 4 + 1,
  );
  cam.position.set(0, 0, z1 + depth + 0.5);
  cam.lookAt(0, 0, z1 - 1);
  cam.position.set(0, 0, z1 + depth + 0.5);
  // keep the frustum offsets in world units around (cx, cy)
  cam.left = cx - halfW;
  cam.right = cx + halfW;
  cam.top = cy + halfH;
  cam.bottom = cy - halfH;
  cam.updateProjectionMatrix();
  r.render(scene, cam);
  ctx.drawImage(r.domElement, 0, 0, w, h, x, y, w, h);
}

function label(ctx, text, x, y, w, band) {
  ctx.fillStyle = BAND;
  ctx.fillRect(x, y, w, band);
  ctx.fillStyle = LABEL;
  ctx.font = `${Math.round(band * 0.6)}px sans-serif`;
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + 10, y + band / 2);
}

async function loadPicture(b64, mime) {
  const blob = new Blob([b64ToBytes(b64)], { type: mime });
  return await createImageBitmap(blob);
}

function viewText(v) {
  return `${v.name}  (az ${v.az}, el ${v.el})`;
}

async function sheet(req) {
  const tile = req.tile,
    band = req.band,
    gap = req.gap,
    cols = req.columns;
  const scene = studioScene();
  const model = buildMesh(req);
  scene.add(model.mesh);
  const views = req.views;
  const rows = Math.ceil(views.length / cols);
  let refRow = null;
  if (req.reference) {
    const ref = req.reference;
    const img = await loadPicture(ref.data, ref.mime);
    let [cx, cy, cw, ch] = ref.crop || [0, 0, img.width, img.height];
    cx = Math.max(0, Math.min(img.width - 1, cx));
    cy = Math.max(0, Math.min(img.height - 1, cy));
    cw = Math.max(1, Math.min(img.width - cx, cw));
    ch = Math.max(1, Math.min(img.height - cy, ch));
    const H = ref.height || tile;
    const W = Math.round(Math.min(Math.max((H * cw) / ch, H * 0.5), H * 2.5));
    refRow = {
      img,
      crop: [cx, cy, cw, ch],
      H,
      W,
      view: ref.view,
      flip: !!ref.flip,
    };
  }
  const gridW = cols * tile + (cols - 1) * gap;
  const refW = refRow ? refRow.W * 2 + gap : 0;
  const width = Math.max(gridW, refW);
  const refH = refRow ? refRow.H + band + gap : 0;
  const height = refH + rows * (tile + band) + (rows - 1) * gap;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = BAND;
  ctx.fillRect(0, 0, width, height);
  const tiles = [];
  if (refRow) {
    const { img, crop, H, W, view, flip } = refRow;
    label(ctx, flip ? "reference (mirrored)" : "reference", 0, 0, W, band);
    ctx.save();
    if (flip) {
      ctx.translate(W, 0);
      ctx.scale(-1, 1);
    }
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, crop[0], crop[1], crop[2], crop[3], 0, band, W, H);
    ctx.restore();
    tiles.push({ name: "reference", x: 0, y: band, w: W, h: H });
    label(ctx, viewText(view), W + gap, 0, W, band);
    renderView(scene, model, view, ctx, W + gap, band, W, H);
    tiles.push({
      name: view.name,
      az: view.az,
      el: view.el,
      x: W + gap,
      y: band,
      w: W,
      h: H,
    });
  }
  views.forEach((view, i) => {
    const c = i % cols,
      r = Math.floor(i / cols);
    const x = c * (tile + gap),
      y = refH + r * (tile + band + gap);
    label(ctx, viewText(view), x, y, tile, band);
    renderView(scene, model, view, ctx, x, y + band, tile, tile);
    tiles.push({
      name: view.name,
      az: view.az,
      el: view.el,
      x,
      y: y + band,
      w: tile,
      h: tile,
    });
  });
  model.mesh.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) o.material.dispose();
  });
  const url = canvas.toDataURL("image/png");
  return {
    png: url.slice(url.indexOf(",") + 1),
    width,
    height,
    tiles,
    backdrop: BACKDROP,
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
    positions: bytesToB64(new Uint8Array(new Float32Array(pos).buffer)),
    indices: bytesToB64(new Uint8Array(new Uint32Array(idx).buffer)),
    faceColors: hasColor
      ? bytesToB64(new Uint8Array(new Float32Array(cols).buffer))
      : null,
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
    rgba: bytesToB64(new Uint8Array(d.data.buffer)),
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
  const url = c.toDataURL("image/png");
  return url.slice(url.indexOf(",") + 1);
}

window.studio = { sheet, loadGlb, decode, encode, ready: true };

// Stands in for three/addons/tsl/WebGLNodesHandler.js in the headless preview bundle (vite.preview.config.js).
// packages/three mounts that handler through a dynamic import (createRenderer({ nodes: true }) / mountNodes), and a
// bundler turns a dynamic import into a chunk of its own even when nothing calls it: about 330 kB of three's node
// build that the preview page never runs (it renders glb meshes with three's own materials, never node materials).
// Importing it from the bundle is an error that says so.
export class WebGLNodesHandler {
  constructor() {
    throw new Error('node materials (createRenderer({ nodes: true })) are not part of the headless preview bundle');
  }
}

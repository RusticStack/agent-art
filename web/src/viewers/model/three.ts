// three.js loader: the only module that imports three at runtime. Vite puts every specifier below in
// the lazy `three` chunk (vite.config.js codeSplitting.groups), fetched when the 3D viewer first opens.
// Everything else imports three as `import type` only. The specifiers stay literal (test/ui.test.js reads them).
// The rendering core (renderer, glb loader, lighting rigs, post-processing with the AO pass, room environment) is the
// runtime package packages/three (@rusticstack/agent-art-three, consumed from source); it is one module here, `rt`, and
// lands in the three chunk with everything it imports. The viewer-only addons (orbit controls, normals helper,
// probe helper, axis gizmo) are loaded here too, so they are only reachable through this lazy loader.
// check-ui-build.js asserts that only the three chunk contains the two addon class names of the AO pass
// and the room environment.
import type * as ThreeNS from 'three';
import type * as Runtime from '@rusticstack/agent-art-three';
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { VertexNormalsHelper } from 'three/addons/helpers/VertexNormalsHelper.js';
import type { LightProbeHelper } from 'three/addons/helpers/LightProbeHelper.js';
import type { ViewHelper } from 'three/addons/helpers/ViewHelper.js';

export interface ThreeBundle {
  THREE: typeof ThreeNS;
  /** The runtime package: createRenderer, loadAsset, createLightingRig, createPostFX, context and idle helpers. */
  rt: typeof Runtime;
  OrbitControls: typeof OrbitControls;
  VertexNormalsHelper: typeof VertexNormalsHelper;
  LightProbeHelper: typeof LightProbeHelper;
  ViewHelper: typeof ViewHelper;
}

let threeP: Promise<ThreeBundle> | null = null;

/** Load three + the runtime package + the addons once; a failed load is not cached (see resetThree, used by Retry). */
export function loadThree(): Promise<ThreeBundle> {
  threeP ||= Promise.all([
    import('three'),
    import('@rusticstack/agent-art-three'),
    import('three/addons/controls/OrbitControls.js'),
    import('three/addons/helpers/VertexNormalsHelper.js'),
    import('three/addons/helpers/LightProbeHelper.js'),
    import('three/addons/helpers/ViewHelper.js'),
  ]).then(([THREE, rt, oc, vn, lp, vh]) => ({
    THREE, rt, OrbitControls: oc.OrbitControls, VertexNormalsHelper: vn.VertexNormalsHelper, LightProbeHelper: lp.LightProbeHelper, ViewHelper: vh.ViewHelper,
  }));
  const p = threeP;
  p.catch(() => { if (threeP === p) threeP = null; });
  return p;
}

/** Forget the cached promise (Retry after a chunk load failure). */
export function resetThree(): void { threeP = null; }

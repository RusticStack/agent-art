// Test-only: the bundle the viewer tests hand to the viewer in place of the lazy three chunk. The GPU parts are fake
// because the test file mocks `three` and the addons the runtime package imports (see the vi.mock block in
// ModelViewer.three.test.ts); everything else is real: the three scene graph, the orbit controls and the runtime package
// itself (packages/three). Never imported by app code.
import * as THREE from 'three';
import * as rt from '@rusticstack/agent-art-three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { VertexNormalsHelper } from 'three/addons/helpers/VertexNormalsHelper.js';
import { LightProbeHelper } from 'three/addons/helpers/LightProbeHelper.js';
import type { ThreeBundle } from './three';
import { FakeViewHelper } from './gpuFakes';

export { FakeRenderer, made, gltfHooks } from './gpuFakes';

/** The mocked three namespace, the real runtime package on top of it and the fake view helper. */
export function fakeBundle(extra: Partial<ThreeBundle> = {}): ThreeBundle {
  return { THREE, rt, OrbitControls, VertexNormalsHelper, LightProbeHelper, ViewHelper: FakeViewHelper, ...extra } as unknown as ThreeBundle;
}

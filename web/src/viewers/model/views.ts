// View presets for the 3D viewer (plan 5.7b, View select + numpad keys). The pure spherical maths (presets, angles,
// framing distance, interpolation) lives in the runtime package (packages/three/src/views.js) so frameObject() and the
// viewer share it; this module keeps what is the viewer's own: labels, numpad keys, the select's items.
import type { ViewPreset } from '@rusticstack/agent-art-three/views';

export {
  POLE, VIEW_PRESETS, easeInOut, frameDistance, fromSpherical, isPreset, lerpSpherical, opposite, presetAngles, toSpherical, wrapPi,
} from '@rusticstack/agent-art-three/views';
export type { Spherical, Vec3, ViewPreset } from '@rusticstack/agent-art-three/views';

export const VIEW_LABELS: Record<ViewPreset | 'frame', string> = { front: 'Front', back: 'Back', right: 'Right', left: 'Left', top: 'Top', bottom: 'Bottom', frame: 'Frame model' };

/** Numpad view keys by e.code (never the digit keys, which select shading modes). */
export function viewKey(code: string, key: string): ViewPreset | 'opposite' | 'frame' | null {
  switch (code) {
    case 'Numpad1': return 'front';
    case 'Numpad3': return 'right';
    case 'Numpad7': return 'top';
    case 'Numpad9': return 'opposite';
    case 'NumpadDecimal': return 'frame';
    default: return key === 'Home' ? 'frame' : null;
  }
}

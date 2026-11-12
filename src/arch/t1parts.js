// T1 part types (interiors and places), registered in src/model/registry.js through one spread so later packages
// touch the shared registry as little as possible.
import { liner } from './liner.js';

export const T1_BUILDERS = { liner };
export const T1_DOCS = {
  liner: 'stations:[{z, points:[[x,y],..]}, ..] (inner outline per cross-section, same point count), t?:0.04 m (thickness, pushed out), solid?:false (true = the outer volume only: a cavity cutter). build_place makes it for rooms with inside_of',
};

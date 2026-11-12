// Vector helpers and units of the plant geometry (a leaf module: modules in an import cycle with plants/geom.js can
// read them while that module is still loading: limit X5).

export const U = 32; // internal units per metre (both styles: pixel defaults to 32 px per metre)
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a, d = [0, 1, 0]) => { const l = len(a); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : d; };
export const lerp = (a, b, t) => a + (b - a) * t;
export const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
export const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const v3 = { add, sub, mul, dot, cross, len, norm, mix3 };


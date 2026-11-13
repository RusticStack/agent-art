// A made-up carbine drawn in the side view (neutral): muzzle toward +z, metres. Grip under the receiver at z -0.02.
const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
export function carbine() {
  return {
    units: 'm',
    materials: { body: '#c9ccd0', dark: '#2b2e33', accent: '#c8452c' },
    views: {
      side: { paths: [
        { id: 'receiver', pts: [[-0.16, -0.01], [0.2, -0.01], [0.24, 0.02], [0.24, 0.06], [0.16, 0.085], [-0.1, 0.085], [-0.16, 0.06]], depth: 0.05, material: 'body', bevel: 0.006 },
        { id: 'handguard', pts: [[0.1, -0.035], [0.3, -0.035], [0.34, -0.01], [0.34, 0.05], [0.1, 0.05]], depth: 0.058, material: 'dark', bevel: 0.005 },
        { id: 'barrel', pts: box(0.34, 0.012, 0.48, 0.04), depth: 0.028, material: 'dark', bevel: 0.004 },
        { id: 'grip', pts: [[-0.045, -0.01], [0.005, -0.01], [-0.012, -0.13], [-0.062, -0.13]], depth: 0.036, material: 'dark', bevel: 0.005 },
        { id: 'mag', pts: [[0.05, -0.01], [0.095, -0.01], [0.105, -0.15], [0.06, -0.15]], depth: 0.03, material: 'body', bevel: 0.004 },
        { id: 'stock', pts: [[-0.36, -0.05], [-0.3, -0.06], [-0.16, 0.0], [-0.16, 0.06], [-0.34, 0.07], [-0.36, 0.05]], depth: 0.04, material: 'dark', bevel: 0.006 },
        { id: 'rail', pts: box(-0.08, 0.085, 0.3, 0.1), depth: 0.022, material: 'dark', bevel: 0.002 },
        { id: 'stripe', pts: box(-0.02, 0.03, 0.12, 0.045), depth: 0.054, material: 'accent' },
      ] },
    },
  };
}

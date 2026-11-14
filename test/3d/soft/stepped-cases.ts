// Generated stepped hull for tests and sheets: lines along z and a stepped rear.
type V3 = [number, number, number];

/** A hull along z from the nose (0) to the rear (8): a spine on top, a chine at the side. */
export const hullLines: Record<string, V3[]> = {
  spine: [
    [0, 0.6, 0],
    [0, 1.2, 3],
    [0, 1.2, 8],
  ],
  chine: [
    [0.4, 0.3, 0],
    [1.1, 0.5, 3],
    [1.1, 0.5, 8],
  ],
};

/** Its rear: a raised block from z 5.5, then a step down to a small engine end from z 7. */
export const rearSteps = [
  {
    at: 5.5,
    corners: [
      [0, 1.5],
      [0.6, 1.5],
      [0.75, 0.1],
      [0, 0.1],
    ] as [number, number][],
    name: "block",
  },
  {
    at: 7,
    corners: [
      [0, 0.9],
      [0.45, 0.9],
      [0.45, 0.3],
      [0, 0.3],
    ] as [number, number][],
    name: "engine",
  },
];

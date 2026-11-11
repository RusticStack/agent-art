/**
 * Sun for a time of day (6.0-18.0 h) and an extra rotation in degrees. Elevation 5..75 degrees (5 at 6 and
 * 18 h), azimuth sweeps east (90) -> south (0, in front of the default camera) -> west (270) plus the
 * rotation, wrapped to [0, 360). Colour warms below 15 degrees elevation; intensity 1.2..3.0.
 * @param {number} timeOfDay @param {number} rotateDeg
 * @returns {{ azimuth: number, elevation: number, color: number, intensity: number }}
 */
export function sunDirection(timeOfDay: number, rotateDeg: number): {
    azimuth: number;
    elevation: number;
    color: number;
    intensity: number;
};
/**
 * Unit vector towards the sun (y up; azimuth from +Z towards +X, like the orbit maths).
 * @param {number} azimuthDeg @param {number} elevationDeg
 * @returns {{ x: number, y: number, z: number }}
 */
export function sunVector(azimuthDeg: number, elevationDeg: number): {
    x: number;
    y: number;
    z: number;
};

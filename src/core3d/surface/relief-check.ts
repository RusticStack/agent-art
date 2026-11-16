// What a normal map can carry: a pattern's relief deeper than 10 mm is checked against the texel
// size and the wall it lies on, instead of a fixed cap. Up to 10 mm nothing changes (old documents
// bake exactly as before). Deeper relief needs (1) a pitch of at least 4 texels, so each furrow has
// texels for its two slopes, (2) a depth of at most the pitch (steeper than about 63 degrees reads
// as noise in a normal map), and (3) a wall at least twice the depth thick under at least 75 % of
// the sampled texels (relief that deep on a thin wall should be geometry: `displace`).
import type { Bake } from "./bake.ts";
import type { Bvh } from "./bvh.ts";

export function reliefFits(
  what: string,
  depth: number,
  pitch: number,
  texel: number,
  b: Bake,
  height: Float32Array | null,
  bvh: () => Bvh,
): void {
  const mm = (v: number) => Math.round(v * 10000) / 10;
  if (pitch < 4 * texel)
    throw new Error(
      `${what}: relief ${mm(depth)} mm at a pitch of ${mm(pitch)} mm has under 4 texels a furrow (a texel is ${mm(texel)} mm): raise scale_mm to ${mm(4 * texel)} or more, raise the unwrap's density, or make the relief geometry with displace`,
    );
  if (depth > pitch)
    throw new Error(
      `${what}: relief ${mm(depth)} mm is deeper than its pitch ${mm(pitch)} mm; a normal map cannot carry walls that steep: keep depth_mm at most ${mm(pitch)}, or make it geometry with displace { kind: "furrows", depth: ${depth}, wavelength: ${pitch} }`,
    );
  // the wall under the relief: a ray inward from a sample of texels, 2 depths long
  const N = b.size * b.size;
  const step = Math.max(1, Math.floor(N / 4000));
  const tree = bvh();
  let n = 0,
    thin = 0;
  for (let i = 0; i < N; i += step) {
    if (b.face[i] < 0 || !height || !(height[i] > 0)) continue;
    n++;
    const nx = b.normal[i * 3],
      ny = b.normal[i * 3 + 1],
      nz = b.normal[i * 3 + 2];
    const e = texel * 0.75;
    if (
      tree.anyHit(
        b.position[i * 3] - nx * e,
        b.position[i * 3 + 1] - ny * e,
        b.position[i * 3 + 2] - nz * e,
        -nx,
        -ny,
        -nz,
        2 * depth,
      )
    )
      thin++;
  }
  if (n && thin / n > 0.25)
    throw new Error(
      `${what}: relief ${mm(depth)} mm lies on a wall thinner than ${mm(2 * depth)} mm under ${Math.round((100 * thin) / n)} % of it: lower depth_mm, or make it geometry with displace`,
    );
}

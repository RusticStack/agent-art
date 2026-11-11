#!/bin/sh
# S6: reference run on the gunship template alone (37.8k triangles, today's biggest model) + a 3M crash probe.
# usage: sh probe2.sh <outdir>
OUT=${1:?outdir}
HERE=$(dirname "$0")
node "$HERE/run.mjs" --out "$OUT/runG" --reps 3 --sizes 38k --families gunship --only build,weld,glb,tangents,bvh,preview512,preview1024,lod50,lod20,ao_vertex,ao_texture,unwrap,unwrap_lifted
echo "== 3M triangles, lod50, default heap"
node "$HERE/run.mjs" --out "$OUT/run3M" --reps 1 --sizes 3M --families mixed --only build,lod50 --timeout 600

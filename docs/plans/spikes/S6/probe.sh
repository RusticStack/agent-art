#!/bin/sh
# S6: extra probes. usage: sh probe.sh <outdir>
OUT=${1:?outdir}
HERE=$(dirname "$0")
echo "== boolean BSP (method bsp) on 2 hulls, 62k triangles"
timeout 600 node --expose-gc "$HERE/child.mjs" hull 2 boolean_bsp | cut -c1-400
echo "== 2M triangles, default heap (4 GB)"
node "$HERE/run.mjs" --out "$OUT/run2M" --reps 1 --sizes 2M --families mixed --only build,glb,weld,preview512,lod50,ao_vertex --timeout 600
echo "== 2M triangles, heap raised to 12 GB"
node "$HERE/run.mjs" --out "$OUT/run2Mh" --reps 1 --sizes 2M --families mixed --only lod50,build,glb --heap 12288 --timeout 600

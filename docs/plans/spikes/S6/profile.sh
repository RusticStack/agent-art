#!/bin/sh
# S6: CPU profiles of the slowest stages at about 500k triangles. usage: sh profile.sh <outdir>
# Each profile includes the model build that the child does first; profsum.mjs prints inclusive times per function.
OUT=${1:?outdir}
HERE=$(dirname "$0")
mkdir -p "$OUT"
run() { # name stage family units [extra node flags]
  name=$1; stage=$2; fam=$3; units=$4; shift 4
  timeout 900 node --expose-gc "$@" --cpu-prof --cpu-prof-dir="$OUT" --cpu-prof-name="$name.cpuprofile" "$HERE/child.mjs" "$fam" "$units" "$stage" | cut -c1-400
}
run build_mixed500k build mixed 5
run glb_mixed500k glb mixed 5
run ao_vertex_mixed500k ao_vertex mixed 5
run ao_texture_mixed500k ao_texture mixed 5 --stack-size=7000
run lod20_mixed500k lod20 mixed 5
run lod50_small500k lod50 small 5000
run unwrap_lifted_mixed500k unwrap_lifted mixed 5
run boolean_500k boolean mixed 16
run bvh_mixed500k bvh mixed 5

#!/bin/sh
# 4096 textures through the official libktx WASM (the npm ktx2-encoder wasm refuses > 12 Mpix)
# usage: sh run4k.sh "base etc1s" "normal uastc" ...
D=C:/dev-overflow/claude-tmp/s7/ktxweb/x
for spec in "$@"; do
  set -- $spec
  timeout 1500 node libktx.mjs $D 4k $1 $2 mips 2>&1 | grep '^{'
done

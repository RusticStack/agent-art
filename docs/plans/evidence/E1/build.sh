#!/usr/bin/env bash
# E1 evidence: the spike SE plaza re-expressed as a scene document, through the agent-art CLI.
# The component models are the spike's own definitions (docs/plans/spikes/SE/defs), except the planter
# without its per-copy flower greeble (defs/planter_bed.json): the flowers are one scatter in the scene.
#
#   bash docs/plans/evidence/E1/build.sh [HOME_DIR]
#
# HOME_DIR must be empty or absent (a clean AGENT_ART_HOME). Replies go to replies.txt, images to sheets/.
set -u
E1="$(cd "$(dirname "$0")" && pwd)"
SE="$(cd "$E1/../../spikes/SE" && pwd)"
REPO="$(cd "$E1/../../../.." && pwd)"
export AGENT_ART_HOME="${1:-C:\\dev-overflow\\claude-tmp\\E1\\home\\build}"
if [ -d "$AGENT_ART_HOME" ] && [ -n "$(ls -A "$AGENT_ART_HOME" 2>/dev/null)" ]; then echo "AGENT_ART_HOME $AGENT_ART_HOME is not empty: pass a fresh directory" >&2; exit 2; fi
LOG="$E1/replies.txt"
cd "$REPO"
: > "$LOG"
echo "# E1 build $(git --no-pager rev-parse --short HEAD)" >> "$LOG"
CALLS=0
call() { # call <def file> [out.png]
  local def="$1" out="${2:-}" t0 t1
  CALLS=$((CALLS + 1))
  t0=$(date +%s%N)
  echo "\$ art_model @$(basename "$def")${out:+ --out $out}" >> "$LOG"
  if [ -n "$out" ]; then timeout 600 node bin/agent-art.js tool art_model "@$def" --out "$E1/sheets/$out" 2>&1 | grep -v '^note:' | cut -c1-30000 >> "$LOG"
  else timeout 600 node bin/agent-art.js tool art_model "@$def" 2>&1 | grep -v '^note:' | cut -c1-30000 >> "$LOG"; fi
  t1=$(date +%s%N)
  echo "# $(basename "$def"): $(( (t1 - t0) / 1000000 )) ms" >> "$LOG"
}
# components: the spike's (unchanged) + the planter without flowers
for d in platform canopy shelter tower terrace flower tree_blossom tree_cypress tree_round \
         bench lamp info sign glowrock landing farplat ship; do call "$SE/defs/$d.json"; done
call "$SE/defs/ship_livery.json"
call "$E1/defs/planter_bed.json"
echo "# components: $CALLS calls" >> "$LOG"
# the place: create, check, two rounds of fixes taken from the replies, a final check, export, three previews
P0=$CALLS
call "$E1/defs/scene.json"
call "$E1/defs/check.json"
call "$E1/defs/plaza_fix.json"
call "$E1/defs/plaza_fix2.json"
call "$E1/defs/check.json"
call "$E1/defs/export.json"
# sheets (the spike's cameras in metres)
call "$E1/defs/view_aerial.json" sheet_aerial.png
call "$E1/defs/view_plan.json" sheet_plan.png
call "$E1/defs/view_eye.json" sheet_eye.png
echo "# place calls: $((CALLS - P0)); total $CALLS" >> "$LOG"
# planted faults: an overlap, a floating bench, an empty quadrant
call "$E1/defs/faults.json"
call "$E1/defs/faults_check.json"
call "$E1/defs/view_faults.json" sheet_faults_before.png
call "$E1/defs/faults_fix.json"
call "$E1/defs/faults_check.json"
call "$E1/defs/view_faults.json" sheet_faults_after.png
echo "# done: $CALLS calls" >> "$LOG"

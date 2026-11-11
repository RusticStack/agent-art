#!/usr/bin/env bash
# Spike SE: rebuild the Orison-style plaza from scratch through the agent-art CLI, exactly as an agent
# without MCP would (agent-art tool art_model @file.json). Every call the plaza needs is listed here in
# order; the replies go to build.log next to this file, the images to sheets/.
#
#   bash docs/plans/spikes/SE/build.sh [HOME_DIR]
#
# HOME_DIR defaults to C:\dev-overflow\claude-tmp\se-spike\home\run1 and must be empty or absent (a clean
# AGENT_ART_HOME; ~/.agent-art is never touched). Run from anywhere; paths resolve from this file.
set -u
SE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$SE/../../../.." && pwd)"
export AGENT_ART_HOME="${1:-C:\\dev-overflow\\claude-tmp\\se-spike\\home\\run1}"
if [ -d "$AGENT_ART_HOME" ] && [ -n "$(ls -A "$AGENT_ART_HOME" 2>/dev/null)" ]; then echo "AGENT_ART_HOME $AGENT_ART_HOME is not empty: pass a fresh directory" >&2; exit 2; fi
LOG="$SE/build.log"
cd "$REPO"
: > "$LOG"
echo "# SE build $(git --no-pager rev-parse --short HEAD) AGENT_ART_HOME=$AGENT_ART_HOME" >> "$LOG"

call() { # call <def> [out.png]
  local def="$1" out="${2:-}" t0 t1
  t0=$(date +%s%N)
  if [ -n "$out" ]; then
    echo "\$ node bin/agent-art.js tool art_model @docs/plans/spikes/SE/defs/$def.json --out docs/plans/spikes/SE/sheets/$out" >> "$LOG"
    timeout 300 node bin/agent-art.js tool art_model "@$SE/defs/$def.json" --out "$SE/sheets/$out" 2>&1 | grep -v '^note:' | cut -c1-1200 >> "$LOG"
  else
    echo "\$ node bin/agent-art.js tool art_model @docs/plans/spikes/SE/defs/$def.json" >> "$LOG"
    timeout 300 node bin/agent-art.js tool art_model "@$SE/defs/$def.json" 2>&1 | grep -v '^note:' | cut -c1-1200 >> "$LOG"
  fi
  t1=$(date +%s%N)
  echo "# ${def}: $(( (t1 - t0) / 1000000 )) ms" >> "$LOG"
}

# components (order matters: se_flower before se_planter, every component before the layouts)
for d in platform canopy shelter tower terrace flower planter tree_blossom tree_cypress tree_round \
         bench lamp info sign glowrock landing farplat ship; do call "$d"; done
call ship_livery
# layouts: the plaza, the plaza plus vista, a kit line-up for the component sheet
call plaza
call scene
call kit
# checks and export
call budget_plaza
call walk_plaza
call export_plaza
# sheets
call view_aerial sheet_aerial.png
call view_plan sheet_plan.png
call view_eye sheet_eye.png
call view_close sheet_close.png
call view_kit sheet_kit.png
echo "# done" >> "$LOG"

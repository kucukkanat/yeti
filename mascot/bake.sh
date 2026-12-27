#!/bin/sh
# Bakes every clip to transparent frames: ./bake.sh <python with bpy> <output folder>. Finished frames are kept, so it can be resumed.
P=$1; O=$2; cd "$(dirname "$0")"
for c in ${CLIPS:-idle celebrate thumbsup startled puzzled sleep book read found toss chest bury quiz right wrong dig treasure plane crash cable power paint night carpet eat push babyidle babyup babysteps}; do CLIP=$c OUT=$O/$c SIZE=${SIZE:-440} SPP=${SPP:-14} "$P" rig.py 2>&1 | grep -E 'rendered|Error' | tail -2; done

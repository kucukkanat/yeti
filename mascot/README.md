# Yeti mascot sources

The character is built in code with Blender 5.3 used as a Python module, so every change is reviewable and every image can be reproduced.

    python3.13 -m venv .venv && .venv/bin/pip install bpy==5.3.1 pillow scikit-image

| File | What it does |
| --- | --- |
| `yeti.py` | The model: body, face, scarf, hair and fur grooming, light, camera. `OUT=yeti.png .venv/bin/python yeti.py` |
| `clay.py` | Hands and feet, sculpted as solid forms with carved creases |
| `lib.py` | Materials, sculpting, grooming and render helpers |
| `rig.py` | Skeleton, animation clips, fur and scarf physics, frame baking |
| `props.py` | His book and glasses, and the clips of pull to refresh: book, read, found, toss |
| `bake.sh` | Bakes every clip: `./bake.sh .venv/bin/python out` (resumes if stopped) |
| `pack.py` | Packs frames for the app: `python pack.py out ..` writes `public/mascot/*.avif` and `src/ui/mascot-clips.ts`. Clips that are not in `out` stay as they are, so new ones can be baked alone: `CLIPS="book read" ./bake.sh ...` |
| `flock.py` | The 24 default avatars in `public/flock` |
| `blend/yeti.blend` | The skinned character with its armature and the thumbs-up animation, for posing by hand in Blender |

**In the .blend** the skin, scarf and face follow the armature and the fur follows its main bone. The spring physics of the fur and scarf run in `rig.py` when frames are baked. Other clips: `CLIP=celebrate SAVE=file.blend .venv/bin/python rig.py`.

**Clips** (24 frames a second): idle (loop), celebrate, thumbsup, startled, puzzled, sleep (loop), and four for pull to refresh: book, which the app scrubs with a finger, read (loop), found and toss. One-off clips begin and end in the resting pose, so any clip can follow any other; found and toss begin in the reading pose, between two pages.

**How he moves:** poses are eased keyframe tracks in `clips()`. Every action has anticipation, squash and stretch that keeps his volume, arcs, overlap and a settle. Jumps are ballistic: height and airtime always agree with gravity. Fur locks are damped springs tuned by length; the scarf end is a chain that rests on his belly.

**Options** are environment variables: `SIZE` (pixels), `SPP` (samples), `N` (hair density), `THREADS`, `YAW` (degrees), `FACE` (`base`, `blink`, `glance`, `wide`), `TURN=first,last,total` for a turntable, `FRAMES=1,2,3` for single frames of a clip.

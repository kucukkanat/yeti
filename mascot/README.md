# Yeti mascot sources

The character is built entirely in code with Blender 5.3 used as a Python module, so every change is reviewable and every image can be reproduced.

    python3.13 -m venv .venv && .venv/bin/pip install bpy==5.3.1 pillow
    OUT=yeti.png .venv/bin/python yeti.py

- `yeti.py`: the model, fur groom, scarf, face, lighting and camera
- `lib.py`: sculpting, material, hair grooming and render helpers

Options are environment variables: `OUT`, `SIZE` (pixels), `SPP` (samples), `N` (hair density), `THREADS`, `YAW` (degrees), `FACE` (`base`, `blink`, `glance`, `wide`) and `TURN=first,last,total` for turntable frames in `turn/`.

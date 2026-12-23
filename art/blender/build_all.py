"""Master orchestrator for Rudolf's Alpine 3D Blender 5.2.1 asset pipeline.

Run with:
  /opt/homebrew/bin/blender --background --factory-startup --python-exit-code 1 --python art/blender/build_all.py
"""

import os
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from build_rudolf import build_rudolf
from build_chalet import build_chalet
from build_spruce import build_spruce
from build_props import build_props


def main():
    assets_dir = os.path.join(PROJECT_ROOT, "public", "assets")
    os.makedirs(assets_dir, exist_ok=True)

    targets = [
        ("rudolf.glb", build_rudolf),
        ("chalet.glb", build_chalet),
        ("spruce.glb", build_spruce),
        ("props.glb", build_props),
    ]

    print(f"=== Rudolf's Alpine 3D Asset Build -> {assets_dir} ===")
    for filename, builder in targets:
        out_path = os.path.join(assets_dir, filename)
        print(f"\n--- Building {filename} ---")
        builder(out_path)

    print("\n=== All 4 GLB assets built successfully! ===")


if __name__ == "__main__":
    main()

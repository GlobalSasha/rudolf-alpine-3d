"""Bake physically-based Cycles GI lightmap for Rudolf's Chalet ground floor.

Usage:
  /opt/homebrew/bin/blender --background --factory-startup --python-exit-code 1 \
    --python art/blender/bake_chalet_gi.py -- /tmp/rudolf_glb_backup/chalet.glb \
    public/assets/textures/chalet_gi_lightmap.png
"""

import math
import os
import sys
import bpy
from mathutils import Vector


def main():
    argv = sys.argv
    args = argv[argv.index("--") + 1 :] if "--" in argv else []
    if len(args) < 2:
        raise SystemExit("Usage: bake_chalet_gi.py -- <input.glb> <output.png>")
    glb_path = os.path.abspath(args[0])
    out_path = os.path.abspath(args[1])

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=glb_path)

    # Configure Cycles (fast, clean GI bake)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 48
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.03
    scene.cycles.max_bounces = 4
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 1
    scene.cycles.use_denoising = False  # Keep predictable headless build on all Blender builds

    # Inspect imported chalet floor/fireplace world bounds (Blender Z-up)
    all_meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    print(f"Imported {len(all_meshes)} meshes from {glb_path}")
    fp_obj = bpy.data.objects.get("Fireplace")
    ch_obj = bpy.data.objects.get("Chandelier")
    print("Fireplace:", fp_obj.matrix_world.translation if fp_obj else None)
    print("Chandelier:", ch_obj.matrix_world.translation if ch_obj else None)

    # In glTF->Blender: glTF (x, y, z) -> Blender (x, -z, y)
    # Underlay floor: X in [-7.6, 7.6], Y in [-6.6, 6.6], floor top near Z=0.025
    def add_light(name, ltype, loc, energy, color, size=1.0, rot=(0, 0, 0), radius=0.3):
        ldata = bpy.data.lights.new(name=name, type=ltype)
        ldata.energy = energy
        ldata.color = color
        if ltype == "AREA":
            ldata.size = size
        elif ltype == "POINT":
            ldata.shadow_soft_size = radius
        lobj = bpy.data.objects.new(name=name, object_data=ldata)
        lobj.location = loc
        lobj.rotation_euler = rot
        bpy.context.collection.objects.link(lobj)
        return lobj

    # Subtle cool winter ambient world entering through the panoramic window
    world = bpy.data.worlds.new("ChaletBakeWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.38, 0.50, 0.72, 1.0)
        bg.inputs["Strength"].default_value = 0.55

    # Hide glass panes so daylight enters cleanly without casting opaque black shadow
    for obj in all_meshes:
        if "Glass" in obj.name or "glass" in obj.name:
            obj.hide_render = True

    # 1. Fireplace warm bounce (glTF (-2.85, 0.9, 1.15) -> Blender (-2.85, -1.15, 0.9))
    fp_pos = fp_obj.matrix_world.translation if fp_obj else Vector((-2.85, -1.15, 0.0))
    add_light("FP_Core", "POINT", (fp_pos.x, fp_pos.y, fp_pos.z + 0.78), 320.0, (1.0, 0.50, 0.16), radius=0.35)
    add_light("FP_Bounce", "POINT", (fp_pos.x + 0.75, fp_pos.y - 0.1, fp_pos.z + 0.65), 110.0, (1.0, 0.58, 0.24), radius=0.65)

    # 2. Dining Chandelier warm glow
    ch_pos = ch_obj.matrix_world.translation if ch_obj else Vector((4.2, 1.4, 2.6))
    add_light("Chandelier_Light", "POINT", (ch_pos.x, ch_pos.y, min(ch_pos.z, 2.85)), 260.0, (1.0, 0.74, 0.42), radius=0.55)

    # 3. Cozy warm wall sconces / seating fill
    add_light("Sconce_West", "POINT", (-6.2, -0.5, 2.1), 160.0, (1.0, 0.70, 0.36), radius=0.5)
    add_light("Stairs_Warm", "POINT", (3.8, -4.4, 2.8), 110.0, (1.0, 0.76, 0.48), radius=0.6)

    # 4. Crisp cool Alpine sky entering the panoramic north window (glTF z=+6.5 -> Blender y=-6.5)
    add_light("Panoramic_Window", "AREA", (0.0, -7.8, 3.2), 1400.0, (0.68, 0.84, 1.0), size=9.5, rot=(math.radians(78), 0, 0))
    # Subtle soft floor bounce under ceiling so far corners aren't crushed black
    add_light("Room_Fill", "AREA", (0.0, 0.0, 3.35), 90.0, (0.95, 0.86, 0.76), size=7.0, rot=(0, 0, 0))

    # Build a clean baking receiver plane covering exact chalet floor (15.2 x 13.2m) slightly above floorboards
    bpy.ops.mesh.primitive_plane_add(size=1.0, location=(0.0, 0.0, 0.045))
    plane = bpy.context.active_object
    plane.name = "GI_Bake_Receiver"
    plane.scale = (15.2, 13.2, 1.0)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

    # Assign image target material for baking
    img_size = 512
    img = bpy.data.images.new("chalet_gi_bake", width=img_size, height=img_size, alpha=False, float_buffer=False)
    mat = bpy.data.materials.new("GI_Bake_Mat")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (1.0, 1.0, 1.0, 1.0)
        bsdf.inputs["Roughness"].default_value = 1.0
    tex_node = nt.nodes.new("ShaderNodeTexImage")
    tex_node.image = img
    nt.nodes.active = tex_node
    plane.data.materials.append(mat)

    # Select only bake plane
    bpy.ops.object.select_all(action="DESELECT")
    plane.select_set(True)
    bpy.context.view_layer.objects.active = plane

    # Bake pure irradiance (DIRECT + INDIRECT, no COLOR)
    scene.render.bake.use_pass_direct = True
    scene.render.bake.use_pass_indirect = True
    scene.render.bake.use_pass_color = False
    scene.render.bake.margin = 8
    print("Baking Chalet GI lightmap (512x512, 48 samples, Cycles)...")
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"})

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    img.filepath_raw = out_path
    img.file_format = "PNG"
    img.save()
    print(f"Saved Chalet GI lightmap to {out_path}")


if __name__ == "__main__":
    main()

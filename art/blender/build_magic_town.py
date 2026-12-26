"""Sculpt high-detail, smooth, fairytale medieval Alpine town architecture,
festive market stalls with Pixar-style vendors, horse-drawn winter carriages,
ornate streetlamps, smooth villagers, and a lush multi-bough 30m Christmas Tree!

Exports: public/assets/magic_town.glb
All assets authored in Three.js Y-up space via gltf_pos(x, y, z) with:
  - Houses, Stalls, Vendors, Villagers facing +Z (toward street / viewer)
  - Horse_Carriage facing +X (trotting along cross-street)
  - Meshes merged by material per asset so MagicTownWorld can GPU-instance
    120+ rich medieval buildings in ~35 draw calls at 60-120 FPS!
  - Tintable plaster walls use material name 'WallTint' (and villager coats
    use 'CoatTint') with near-white base color so Three.js InstancedMesh.setColorAt()
    gives every building/villager distinct palette hues while preserving timber,
    stone, copper, glowing glass, and snow PBR materials!
"""

import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy
import bmesh
from mathutils import Vector, Euler, Matrix

from common import (
    clear_scene,
    ensure_dir,
    gltf_pos,
    make_material,
    make_empty,
    create_ellipsoid,
    create_rounded_box,
    create_tapered_cylinder,
    create_tapered_curve_tube,
    set_smooth,
    assign_material,
    link_obj,
    export_glb,
)

PI = math.pi
TAU = math.tau


def srgb(r: float, g: float, b: float) -> tuple[float, float, float]:
    """Convert sRGB (0..1) to Blender linear RGB for rich, non-washed-out Three.js PBR colors."""
    def _lin(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (_lin(r), _lin(g), _lin(b))


def b_rot(rx: float = 0.0, ry: float = 0.0, rz: float = 0.0) -> tuple[float, float, float]:
    """Convert Three.js Y-up Euler (rx, ry, rz) to Blender Z-up Euler cleanly."""
    # In Blender Z-up: X->X, Y->-Z, Z->Y.
    return (rx, -rz, ry)


def add_box(parent, name, pos, size, mat, bevel=0.04, rot=(0, 0, 0), smooth=False):
    x, y, z = size
    return create_rounded_box(
        name,
        (x, z, y),
        gltf_pos(*pos),
        b_rot(*rot),
        bevel=bevel,
        segments=1,
        mat=mat,
        parent=parent,
        smooth=smooth,
        subsurf=0,
    )


def add_oval(parent, name, pos, radii, mat, rot=(0, 0, 0), segs=14, rings=8):
    x, y, z = radii
    return create_ellipsoid(
        name,
        (x, z, y),
        gltf_pos(*pos),
        b_rot(*rot),
        mat=mat,
        parent=parent,
        segments=segs,
        rings=rings,
        subsurf=0,
    )


def add_cyl(parent, name, pos, r_bot, r_top, h, mat, rot=(0, 0, 0), segs=16, smooth=True):
    return create_tapered_cylinder(
        name,
        r_bottom=r_bot,
        r_top=r_top,
        height=h,
        location=gltf_pos(*pos),
        rotation=b_rot(*rot),
        segments=segs,
        mat=mat,
        parent=parent,
        smooth=smooth,
    )


def add_curve(parent, name, pts_yup_r, mat, bevel_res=3, curve_res=4):
    """pts_yup_r: list of (x, y, z, radius) in Three.js Y-up space."""
    pts_b = [(x, -z, y, r) for (x, y, z, r) in pts_yup_r]
    return create_tapered_curve_tube(
        name,
        pts_b,
        mat=mat,
        parent=parent,
        bevel_res=bevel_res,
        curve_res=curve_res,
    )


def add_lathe(parent, name, profile_ry, mat, segs=16, offset=(0.0, 0.0, 0.0)):
    """Lathe a smooth vertical Y-up surface from (radius, y) pairs."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    ox, oy, oz = offset
    rings = []
    for r, y in profile_ry:
        ring = []
        for i in range(segs):
            a = TAU * i / segs
            px, py, pz = ox + r * math.cos(a), oy + y, oz + r * math.sin(a)
            ring.append(bm.verts.new(gltf_pos(px, py, pz)))
        rings.append(ring)
    for j in range(len(rings) - 1):
        for i in range(segs):
            inext = (i + 1) % segs
            bm.faces.new((rings[j][i], rings[j][inext], rings[j + 1][inext], rings[j + 1][i]))
    # Cap bottom & top
    bot_c = bm.verts.new(gltf_pos(ox, oy + profile_ry[0][1], oz))
    top_c = bm.verts.new(gltf_pos(ox, oy + profile_ry[-1][1], oz))
    for i in range(segs):
        inext = (i + 1) % segs
        bm.faces.new((rings[0][inext], rings[0][i], bot_c))
        bm.faces.new((rings[-1][i], rings[-1][inext], top_c))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, parent)
    set_smooth(obj, True)
    assign_material(obj, mat)
    return obj


def pane_uvs(mesh):
    """Fit the painted interior to each pane before the panes are batched."""
    coords = [v.co for v in mesh.vertices]
    lo = [min(v[i] for v in coords) for i in range(3)]
    span = [max(v[i] for v in coords) - lo[i] for i in range(3)]
    horizontal = 0 if span[0] >= span[1] else 1
    layer = mesh.uv_layers.active or mesh.uv_layers.new()
    for loop in mesh.loops:
        v = coords[loop.vertex_index]
        u = (v[horizontal] - lo[horizontal]) / max(span[horizontal], 0.001)
        height = (v.z - lo[2]) / max(span[2], 0.001)
        # GLTF flips V on export, Three CanvasTexture flips it again at upload.
        layer.data[loop.index].uv = (u, 1 - height)


def chimney_pots(root, x, y, z, stone, iron, clay):
    """Two battered clay flues with rolled rims and rain hats above the snow cap."""
    add_box(root, "DripCourse", (x, y - 0.16, z), (1.51, 0.21, 1.48), stone, bevel=0.025)
    for side in (-1, 1):
        h = 0.96 + side * 0.12
        px = x + side * 0.31
        add_cyl(root, "Pot", (px, y + h / 2, z), 0.235, 0.17, h, clay,
                rot=(0, 0, -side * 0.115), segs=8)
        px += side * 0.055
        add_cyl(root, "PotLip", (px, y + h, z), 0.22, 0.23, 0.14, clay, segs=8)
        add_cyl(root, "CowlVent", (px, y + h + 0.13, z), 0.135, 0.13, 0.16, iron, segs=6)
        add_cyl(root, "Cowl", (px, y + h + 0.25, z), 0.27, 0.05, 0.15, iron, segs=8)


def add_curved_gable_roof(parent, name, w, d, base_y, ridge_h, roof_mat, snow_mat,
                          z_center=0.0, x_center=0.0):
    """Keep the rake, fascia and snow on the same slightly wind-bent profile."""
    small = w < 4 and d < 4
    cant = 0 if small else 0.17 * math.sin(base_y * 3 + w)
    lip = 0.28 if small else 0.85

    def profile(u):
        return base_y + ridge_h * (1 - abs(u)) ** 1.17

    def _build_sheet(suffix, mat, y_off, thick, w_pad, d_pad):
        mesh = bpy.data.meshes.new(f"{name}_{suffix}")
        bm = bmesh.new()
        steps = 8  # across slope from -X eave -> ridge -> +X eave
        half_w = w * 0.5 + w_pad
        half_d = d * 0.5 + d_pad
        front_top, back_top, front_bot, back_bot = [], [], [], []
        for i in range(steps + 1):
            u = (i / steps) * 2.0 - 1.0  # -1..1
            au = abs(u)
            x = x_center + u * half_w + cant * (1 - au)
            # Graceful concave medieval storybook flare near eaves!
            y = profile(u) + y_off
            front_top.append(bm.verts.new(gltf_pos(x, y + thick, z_center + half_d)))
            back_top.append(bm.verts.new(gltf_pos(x, y + thick, z_center - half_d)))
            front_bot.append(bm.verts.new(gltf_pos(x, y, z_center + half_d)))
            back_bot.append(bm.verts.new(gltf_pos(x, y, z_center - half_d)))
        for i in range(steps):
            bm.faces.new((front_top[i], front_top[i + 1], back_top[i + 1], back_top[i]))
            bm.faces.new((back_bot[i], back_bot[i + 1], front_bot[i + 1], front_bot[i]))
            bm.faces.new((front_bot[i], front_bot[i + 1], front_top[i + 1], front_top[i]))
            bm.faces.new((back_top[i], back_top[i + 1], back_bot[i + 1], back_bot[i]))
        # Side eave end caps
        bm.faces.new((back_bot[0], front_bot[0], front_top[0], back_top[0]))
        bm.faces.new((front_bot[-1], back_bot[-1], back_top[-1], front_top[-1]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()
        obj = bpy.data.objects.new(f"{name}_{suffix}", mesh)
        link_obj(obj, parent)
        set_smooth(obj, True)
        assign_material(obj, mat)
        return obj

    _build_sheet("Roof", roof_mat, 0.0, 0.34, lip, 0.55)
    depth = 0.41 if small else 0.64
    _build_sheet("Snow", snow_mat, 0.31, depth, lip + 0.13, 0.68)
    hw, hd = w / 2 + lip, d / 2 + 0.68
    # Soft rolls along ridge and verges. Vary the scallop without random state.
    add_oval(parent, "WindCap", (x_center + cant, base_y + ridge_h + depth + 0.18, z_center),
             (0.48, 0.32, hd + 0.12), snow_mat, segs=10, rings=5)
    for sign in (-1, 1):
        for j in range(3):
            add_oval(parent, "Cornice", (x_center + sign * (hw + 0.04), base_y + 0.48,
                     z_center + hd * (j - 1) * 0.64),
                     (0.27, 0.36 + 0.075 * math.sin(j * 4 + w + sign), hd * 0.41),
                     snow_mat, segs=8, rings=4)
        for k in range(4 if small else 9):
            length = 0.22 + 0.54 * math.sin(k * 4.7 + sign + w) ** 2
            z = z_center + hd * (0.9 - k * (0.54 if small else 0.22))
            add_cyl(parent, "Ice", (x_center + sign * (hw + 0.09), base_y + 0.24 - length / 2, z),
                    0.008, 0.064, length, snow_mat, segs=5, smooth=False)
        for u in (-0.82, -0.41, 0, 0.41, 0.82):
            x = x_center + u * hw + cant * (1 - abs(u))
            add_box(parent, "Rafter", (x, profile(u) - 0.09, z_center + sign * (hd - 0.19)),
                    (0.21, 0.26, 0.65), roof_mat, bevel=0.015)


def add_gable_triangle(parent, name, w, base_y, ridge_h, z_front, z_back, mat, x_center=0.0):
    """Fill the triangular gable wall cleanly underneath a curved roof."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    hw = w * 0.5
    pts = [(-hw, base_y), (hw, base_y), (0.0, base_y + ridge_h)]
    vf = [bm.verts.new(gltf_pos(x + x_center, y, z_front)) for x, y in pts]
    vb = [bm.verts.new(gltf_pos(x + x_center, y, z_back)) for x, y in pts]
    bm.faces.new((vf[0], vf[1], vf[2]))
    bm.faces.new((vb[2], vb[1], vb[0]))
    for i in range(3):
        inext = (i + 1) % 3
        bm.faces.new((vf[i], vb[i], vb[inext], vf[inext]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, parent)
    assign_material(obj, mat)
    return obj


def add_arched_window(parent, prefix, x, y, z, w, h, frame_mat, glow_mat, shutter_mat, snow_mat, facing_z=1.0):
    """Sculpt a charming arched European mullioned window with keystone, shutters, flowerbox & snow sill."""
    fz = facing_z
    # Outer beveled timber frame & curved arch top + projecting carved keystone at arch apex
    add_box(parent, f"{prefix}_Fr", (x, y, z), (w + 0.28, h + 0.22, 0.26), frame_mat, bevel=0.03)
    add_cyl(parent, f"{prefix}_Ar", (x, y + h * 0.5, z), w * 0.5 + 0.14, w * 0.5 + 0.14, 0.26, frame_mat, rot=(PI * 0.5, 0, 0), segs=12)
    add_box(parent, f"{prefix}_Key", (x, y + h * 0.5 + w * 0.5 + 0.12, z + fz * 0.12), (0.32, 0.34, 0.30), frame_mat, bevel=0.03)
    # Single uninterrupted glazing surface. Overlapping disc and box caps flicker at distance.
    glass = bpy.data.meshes.new(f"{prefix}_Glass")
    bm = bmesh.new()
    outline = [(-w / 2, -h / 2), (w / 2, -h / 2)]
    outline += [(w / 2 * math.cos(i * PI / 8), h / 2 + w / 2 * math.sin(i * PI / 8))
                for i in range(9)]
    verts = [bm.verts.new(gltf_pos(x + dx, y + dy, z + fz * 0.163)) for dx, dy in outline]
    bm.faces.new(verts if fz > 0 else verts[::-1])
    bm.to_mesh(glass)
    bm.free()
    pane = bpy.data.objects.new(f"{prefix}_Glass", glass)
    link_obj(pane, parent)
    assign_material(pane, glow_mat)
    # Mullion crossbars
    add_box(parent, f"{prefix}_Mv", (x, y + h * 0.08, z + fz * 0.16), (0.09, h + w * 0.45, 0.08), frame_mat, bevel=0)
    add_box(parent, f"{prefix}_Mh", (x, y + h * 0.05, z + fz * 0.16), (w + 0.04, 0.09, 0.08), frame_mat, bevel=0)
    # Painted wooden shutters flanking the window
    for s in (-1, 1):
        add_box(parent, f"{prefix}_Sh{s}", (x + s * (w * 0.5 + 0.34), y, z + fz * 0.10), (0.44, h + 0.06, 0.10), shutter_mat, bevel=0.02)
    # Snow-topped projecting sill, carved flowerbox with pine sprigs & twin corbel brackets
    sill_y = y - h * 0.5 - 0.14
    add_box(parent, f"{prefix}_Sill", (x, sill_y, z + fz * 0.18), (w + 0.46, 0.20, 0.38), frame_mat, bevel=0.03)
    for s in (-1, 1):
        add_box(parent, f"{prefix}_Br{s}", (x + s * (w * 0.36), sill_y - 0.22, z + fz * 0.14), (0.18, 0.26, 0.28), frame_mat, bevel=0)
    add_box(parent, f"{prefix}_FBox", (x, sill_y + 0.14, z + fz * 0.28), (w + 0.08, 0.26, 0.26), frame_mat, bevel=0.02)
    add_oval(parent, f"{prefix}_FPn", (x, sill_y + 0.29, z + fz * 0.28), (w * 0.46 + 0.04, 0.14, 0.16), shutter_mat, segs=7, rings=4)
    add_oval(parent, f"{prefix}_Sn", (x, sill_y + 0.36, z + fz * 0.28), (w * 0.50 + 0.10, 0.11, 0.18), snow_mat, segs=8, rings=5)


def merge_children_by_material(root_empty: bpy.types.Object) -> None:
    """Bake all child meshes under root_empty into 1 clean mesh per material (blazing GPU InstancedMesh speed!)."""
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    inv_root = root_empty.matrix_world.inverted()

    # Collect all mesh descendants recursively
    mesh_objs = []
    def _collect(obj):
        for ch in list(obj.children):
            if ch.type in ('MESH', 'CURVE'):
                mesh_objs.append(ch)
            _collect(ch)
    _collect(root_empty)

    by_mat: dict[bpy.types.Material, list[bpy.types.Object]] = {}
    for obj in mesh_objs:
        mat = obj.data.materials[0] if obj.data and obj.data.materials else None
        if mat is None:
            continue
        by_mat.setdefault(mat, []).append(obj)

    for mat, objs in by_mat.items():
        bm = bmesh.new()
        for obj in objs:
            ev = obj.evaluated_get(deps)
            tmp_mesh = ev.to_mesh()
            if tmp_mesh is None:
                continue
            rel_mat = inv_root @ obj.matrix_world
            tmp_mesh.transform(rel_mat)
            if mat.name in ('WindowGold', 'WindowIvory'):
                pane_uvs(tmp_mesh)
            bm.from_mesh(tmp_mesh)
            ev.to_mesh_clear()

        if len(bm.verts) == 0:
            bm.free()
            continue

        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        merged_name = f"{root_empty.name}__{mat.name}"
        merged_data = bpy.data.meshes.new(merged_name)
        bm.to_mesh(merged_data)
        bm.free()
        merged_data.materials.append(mat)
        # Preserve smooth normals on curves/organic parts; auto-smooth look via smooth polygons where appropriate
        smooth_mat = mat.name not in ('StoneBase', 'Cobble')
        merged_data.polygons.foreach_set("use_smooth", [smooth_mat] * len(merged_data.polygons))
        merged_data.update()

        merged_obj = bpy.data.objects.new(merged_name, merged_data)
        link_obj(merged_obj, root_empty)

    # Remove original unmerged child objects
    for obj in mesh_objs:
        if obj.name in bpy.data.objects:
            bpy.data.objects.remove(obj, do_unlink=True)


def make_materials():
    return {
        # Tintable bright plaster wall (Three.js InstancedMesh.setColorAt multiplies this cleanly!)
        'wall_tint': make_material("WallTint", srgb(0.95, 0.93, 0.90), roughness=0.78),
        'coat_tint': make_material("CoatTint", srgb(0.94, 0.94, 0.94), roughness=0.68),
        'stone_base': make_material("StoneBase", srgb(0.46, 0.45, 0.50), roughness=0.88),
        'stone_dark': make_material("StoneDark", srgb(0.28, 0.30, 0.38), roughness=0.90),
        'timber': make_material("Timber", srgb(0.30, 0.18, 0.12), roughness=0.76),
        'timber_dark': make_material("TimberDark", srgb(0.22, 0.13, 0.09), roughness=0.78),
        'roof_slate': make_material("RoofSlate", srgb(0.22, 0.27, 0.28), roughness=0.62, coat=0.12),
        'roof_red': make_material("RoofRed", srgb(0.43, 0.195, 0.22), roughness=0.58, coat=0.15),
        'roof_plum': make_material("RoofPlum", srgb(0.29, 0.23, 0.30), roughness=0.58, coat=0.15),
        'clay': make_material("PotClay", srgb(0.52, 0.255, 0.16), roughness=0.85),
        'copper': make_material("Copper", srgb(0.16, 0.37, 0.33), roughness=0.38, metallic=0.55),
        'iron': make_material("Iron", srgb(0.14, 0.16, 0.22), roughness=0.35, metallic=0.75),
        'snow': make_material("Snow", srgb(0.93, 0.96, 1.00), roughness=0.68, coat=0.15),
        'shutter_pine': make_material("ShutterPine", srgb(0.12, 0.42, 0.30), roughness=0.62),
        'shutter_red': make_material("ShutterRed", srgb(0.68, 0.16, 0.24), roughness=0.62),
        'awning_red': make_material("AwningRed", srgb(0.56, 0.17, 0.21), roughness=0.66),
        'awning_pine': make_material("AwningPine", srgb(0.13, 0.32, 0.26), roughness=0.66),
        'awning_cream': make_material("AwningCream", srgb(0.96, 0.93, 0.86), roughness=0.70),
        'window_gold': make_material("WindowGold", srgb(1.00, 0.82, 0.42), roughness=0.18, emission=srgb(1.00, 0.76, 0.32), emission_strength=1.55),
        'window_ivory': make_material("WindowIvory", srgb(1.00, 0.93, 0.72), roughness=0.18, emission=srgb(1.00, 0.88, 0.58), emission_strength=1.45),
        'gold_metal': make_material("GoldMetal", srgb(0.96, 0.76, 0.26), roughness=0.22, metallic=0.82, emission=srgb(0.96, 0.72, 0.20), emission_strength=0.45),
        'star_glow': make_material("StarGlow", srgb(1.00, 0.88, 0.38), roughness=0.12, emission=srgb(1.00, 0.84, 0.28), emission_strength=2.6),
        'pine_leaf': make_material("PineLeaf", srgb(0.09, 0.38, 0.26), roughness=0.72),
        'pretzel': make_material("Pretzel", srgb(0.82, 0.48, 0.16), roughness=0.45, coat=0.35),
        'kettle_copper': make_material("KettleCopper", srgb(0.84, 0.42, 0.20), roughness=0.24, metallic=0.82),
        'skin': make_material("Skin", srgb(0.98, 0.82, 0.70), roughness=0.58),
        'cheek': make_material("Cheek", srgb(0.95, 0.48, 0.54), roughness=0.65),
        'eye': make_material("Eye", srgb(0.05, 0.06, 0.10), roughness=0.08, coat=0.8),
        'horse_bay': make_material("HorseBay", srgb(0.42, 0.22, 0.13), roughness=0.52, coat=0.18),
        'horse_white': make_material("HorseWhite", srgb(0.92, 0.90, 0.86), roughness=0.52, coat=0.18),
        'bulb_rose': make_material("BulbRose", srgb(1.00, 0.35, 0.54), roughness=0.15, emission=srgb(1.00, 0.32, 0.50), emission_strength=1.8),
        'bulb_mint': make_material("BulbMint", srgb(0.28, 0.96, 0.88), roughness=0.15, emission=srgb(0.24, 0.94, 0.84), emission_strength=1.8),
        'bulb_gold': make_material("BulbGold", srgb(1.00, 0.82, 0.30), roughness=0.15, emission=srgb(1.00, 0.78, 0.24), emission_strength=2.0),
    }


# ---------------------------------------------------------------------------
# 1. House_Fachwerk: Tall Medieval Half-Timbered Alpine Guildhouse (+Z front)
# ---------------------------------------------------------------------------
def build_house_fachwerk(M):
    root = make_empty("House_00")
    w, d = 9.0, 8.4
    # Deep mountain plinth + rusticated ground floor stone arcade (y = 0..3.6)
    add_box(root, "Plinth", (0, -6.5, 0), (w + 0.8, 13.4, d + 0.8), M['stone_dark'], bevel=0.06)
    add_box(root, "Ground", (0, 1.85, 0), (w, 3.7, d), M['stone_base'], bevel=0.06)
    # Arched stone storefront display & cozy doorway on +Z
    add_arched_window(root, "ShopW", -1.8, 1.85, d * 0.5, 2.8, 2.2, M['timber_dark'], M['window_gold'], M['shutter_pine'], M['snow'])
    add_box(root, "DoorFr", (2.2, 1.5, d * 0.5 + 0.05), (1.75, 2.8, 0.28), M['timber_dark'], bevel=0.04)
    add_box(root, "DoorPan", (2.2, 1.45, d * 0.5 + 0.14), (1.35, 2.5, 0.16), M['timber'], bevel=0.03)
    add_oval(root, "DoorKnob", (1.7, 1.35, d * 0.5 + 0.26), (0.10, 0.10, 0.10), M['gold_metal'])
    # Festive pine wreath on door
    add_curve(root, "DoorWreath", [
        (2.2 + 0.38 * math.cos(a), 1.95 + 0.38 * math.sin(a), d * 0.5 + 0.26, 0.10)
        for a in [TAU * i / 10 for i in range(11)]
    ], M['pine_leaf'], bevel_res=2, curve_res=2)

    # Stone cornice + carved timber corbel brackets holding overhanging upper floors!
    add_box(root, "Belt", (0, 3.75, 0.2), (w + 0.5, 0.35, d + 0.9), M['stone_dark'], bevel=0.04)
    for bx in (-3.6, -1.2, 1.2, 3.6):
        add_box(root, f"Corb_{bx}", (bx, 3.38, d * 0.5 + 0.34), (0.34, 0.65, 0.72), M['timber_dark'], bevel=0.03, rot=(-0.38, 0, 0))

    # Overhanging upper timbered plaster floors (y = 3.8..10.6, shifted slightly toward street +Z)
    uw, ud = w + 0.6, d + 0.8
    zf = ud * 0.5 + 0.2
    add_box(root, "UpperWall", (0, 7.2, 0.2), (uw, 6.8, ud), M['wall_tint'], bevel=0.05)
    add_gable_triangle(root, "GableTri", uw, 10.6, 4.6, zf, 0.2 - ud * 0.5, M['wall_tint'])

    # Crisp half-timber Fachwerk beam grid + diagonal X-braces!
    for tx in (-uw * 0.49, -1.65, 1.65, uw * 0.49):
        add_box(root, f"Post_{tx}", (tx, 7.2, zf + 0.04), (0.28, 6.8, 0.24), M['timber'], bevel=0.02)
    for ty in (3.9, 7.2, 10.5):
        add_box(root, f"Beam_{ty}", (0, ty, zf + 0.04), (uw + 0.16, 0.30, 0.26), M['timber'], bevel=0.02)
    # Diagonal braces on front & gable
    add_curve(root, "DiagL", [(-4.4, 4.0, zf + 0.06, 0.12), (-1.7, 7.1, zf + 0.06, 0.12)], M['timber'], 2, 2)
    add_curve(root, "DiagR", [(4.4, 4.0, zf + 0.06, 0.12), (1.7, 7.1, zf + 0.06, 0.12)], M['timber'], 2, 2)

    # Arched mullioned windows on 2nd, 3rd floor, gable attic & side walls!
    for wy, glow in ((5.5, M['window_gold']), (8.85, M['window_ivory'])):
        for wx in (-2.9, 0.0, 2.9):
            add_arched_window(root, f"W_{wy}_{wx}", wx, wy, zf, 1.35, 1.55, M['timber_dark'], glow, M['shutter_pine'], M['snow'])
    add_arched_window(root, "W_Attic", 0.0, 12.1, zf, 1.3, 1.45, M['timber_dark'], M['window_gold'], M['shutter_red'], M['snow'])
    # Side windows so approaching corners glow warmly too
    for s in (-1, 1):
        for wz in (-1.8, 2.0):
            add_box(root, f"SW_{s}_{wz}", (s * (uw * 0.5 + 0.05), 6.2, wz), (0.14, 1.8, 1.35), M['window_gold'], bevel=0.02)
            add_box(root, f"SW2_{s}_{wz}", (s * (uw * 0.5 + 0.05), 9.0, wz), (0.14, 1.6, 1.3), M['window_ivory'], bevel=0.02)

    # Carved wooden balcony on 2nd floor with turned balusters & festive pine garland!
    add_box(root, "BalcFloor", (0, 6.9, zf + 0.85), (4.8, 0.24, 1.55), M['timber'], bevel=0.03)
    add_box(root, "BalcRail", (0, 7.85, zf + 1.55), (4.8, 0.18, 0.18), M['timber_dark'], bevel=0.02)
    for bx in (-2.2, -1.3, -0.4, 0.4, 1.3, 2.2):
        add_cyl(root, f"Bal_{bx}", (bx, 7.38, zf + 1.55), 0.07, 0.09, 0.92, M['timber_dark'], segs=8)
    add_curve(root, "BalGarl", [(-2.3, 7.75, zf + 1.66, 0.14), (0.0, 7.45, zf + 1.68, 0.14), (2.3, 7.75, zf + 1.66, 0.14)], M['pine_leaf'], 2, 4)
    for bx, col in ((-1.8, M['bulb_gold']), (-0.9, M['bulb_rose']), (0.0, M['bulb_mint']), (0.9, M['bulb_gold']), (1.8, M['bulb_rose'])):
        add_oval(root, f"BalB_{bx}", (bx, 7.52, zf + 1.78), (0.12, 0.14, 0.12), col, segs=8, rings=6)

    # Ornate wrought-iron hanging tavern sign jutting out on left front corner
    add_curve(root, "SignArm", [(-4.4, 4.5, zf + 0.1, 0.06), (-4.4, 4.65, zf + 1.4, 0.05)], M['iron'], 2, 3)
    add_oval(root, "SignPlaq", (-4.4, 4.05, zf + 1.15), (0.10, 0.48, 0.58), M['gold_metal'], segs=10, rings=6)

    # Graceful concave storybook gable roof with pillowy snow blanket + tapered stone chimney!
    add_curved_gable_roof(root, "FachRoof", uw, ud, 10.6, 4.6, M['roof_red'], M['snow'], z_center=0.2)
    add_box(root, "Chimney", (2.6, 14.2, -1.6), (1.35, 3.8, 1.35), M['stone_base'], bevel=0.05)
    add_oval(root, "ChimSnow", (2.6, 16.2, -1.6), (0.88, 0.34, 0.88), M['snow'], segs=12, rings=6)

    chimney_pots(root, 2.6, 16.2, -1.6, M['stone_dark'], M['iron'], M['clay'])
    merge_children_by_material(root)
    return root


# ---------------------------------------------------------------------------
# 2. House_TurretManor: Fairytale Townhouse with Smooth Cylindrical Spire Tower
# ---------------------------------------------------------------------------
def build_house_turret_manor(M):
    root = make_empty("House_01")
    w, d = 9.2, 8.6
    zf = d * 0.5
    add_box(root, "Plinth", (0, -6.5, 0), (w + 0.8, 13.4, d + 0.8), M['stone_dark'], bevel=0.06)
    add_box(root, "Ground", (0, 1.9, 0), (w, 3.8, d), M['stone_base'], bevel=0.06)
    add_box(root, "Main", (0, 7.6, 0), (w, 7.6, d), M['wall_tint'], bevel=0.05)
    add_box(root, "Cornice", (0, 11.45, 0), (w + 0.5, 0.42, d + 0.5), M['stone_dark'], bevel=0.04)

    # Curved slate mansard/hipped roof with thick pillowy snow crest
    add_curved_gable_roof(root, "ManRoof", w, d, 11.5, 4.2, M['roof_slate'], M['snow'])
    add_gable_triangle(root, "ManGable", w, 11.5, 4.2, zf, -zf, M['wall_tint'])

    # TRUE 16-SIDED SMOOTH CYLINDRICAL CORNER TURRET on front-left (-3.8, +3.6)!!
    tx, tz = -3.9, 3.6
    add_cyl(root, "TurBase", (tx, 2.2, tz), 2.15, 2.0, 5.2, M['stone_base'], segs=16)
    add_cyl(root, "TurShaft", (tx, 8.6, tz), 2.05, 2.15, 7.8, M['wall_tint'], segs=16)
    add_cyl(root, "TurCrown", (tx, 12.7, tz), 2.35, 2.45, 0.72, M['stone_dark'], segs=16)
    # Gracefully flared concave copper-patina witch-hat spire + snow blanket + golden finial!
    add_lathe(root, "TurSpire", [
        (2.75, 13.0), (2.20, 14.3), (1.45, 16.2), (0.72, 18.2), (0.14, 20.2), (0.04, 20.5)
    ], M['copper'], segs=16, offset=(tx, 0.0, tz))
    add_lathe(root, "TurSnow", [
        (2.42, 14.1), (1.75, 15.6), (1.02, 17.5), (0.36, 19.3), (0.08, 20.1)
    ], M['snow'], segs=16, offset=(tx, 0.0, tz))
    add_oval(root, "TurFin", (tx, 20.85, tz), (0.36, 0.42, 0.36), M['gold_metal'], segs=10, rings=6)

    # Glowing lancet windows wrapping smoothly around the turret!
    for ang in (-0.3, 0.5, 1.3, 2.1):
        wx, wz = tx + 2.06 * math.sin(ang), tz + 2.06 * math.cos(ang)
        add_box(root, f"TW_{ang:.1f}", (wx, 10.0, wz), (0.85, 1.9, 0.25), M['window_gold'], bevel=0.02, rot=(0, ang, 0))
        add_box(root, f"TW2_{ang:.1f}", (wx, 6.4, wz), (0.85, 1.75, 0.25), M['window_ivory'], bevel=0.02, rot=(0, ang, 0))

    # Arched main facade windows & glowing shopfront
    add_arched_window(root, "MShop", 1.5, 1.9, zf, 3.2, 2.2, M['timber_dark'], M['window_gold'], M['shutter_red'], M['snow'])
    for wy in (5.8, 9.4):
        for wx in (0.4, 2.9):
            add_arched_window(root, f"MW_{wy}_{wx}", wx, wy, zf, 1.35, 1.65, M['timber_dark'], M['window_ivory'], M['shutter_red'], M['snow'])
    for wz in (-1.8, 1.8):
        add_box(root, f"MSW_{wz}", (w * 0.5 + 0.05, 6.2, wz), (0.14, 1.8, 1.4), M['window_gold'], bevel=0.02)
        add_box(root, f"MSW2_{wz}", (w * 0.5 + 0.05, 9.4, wz), (0.14, 1.7, 1.35), M['window_ivory'], bevel=0.02)

    merge_children_by_material(root)
    return root


# ---------------------------------------------------------------------------
# 3. House_SteppedGable: Bavarian Crow-Stepped Gable Bakery / Clockshop
# ---------------------------------------------------------------------------
def build_house_stepped_gable(M):
    root = make_empty("House_02")
    w, d = 8.8, 8.4
    zf = d * 0.5
    add_box(root, "Plinth", (0, -6.5, 0), (w + 0.8, 13.4, d + 0.8), M['stone_dark'], bevel=0.06)
    add_box(root, "Ground", (0, 1.85, 0), (w, 3.7, d), M['stone_base'], bevel=0.06)
    add_box(root, "Upper", (0, 6.8, 0), (w, 6.4, d), M['wall_tint'], bevel=0.05)

    # Corner stone quoins for authentic European masonry texture!
    for s in (-1, 1):
        for qy in (4.3, 5.4, 6.5, 7.6, 8.7, 9.8):
            add_box(root, f"Quoin_{s}_{qy}", (s * (w * 0.5 + 0.04), qy, zf + 0.04), (0.48, 0.55, 0.42), M['stone_base'], bevel=0.03)

    # Iconic Crow-Stepped Gable (5 beveled tiers with thick rounded snow pillows!)
    for st in range(5):
        sw = w * (1.0 - st * 0.175)
        sy = 10.6 + st * 1.15
        add_box(root, f"Step_{st}", (0, sy, zf - 0.15), (sw, 1.25, 0.72), M['wall_tint'], bevel=0.04)
        add_oval(root, f"StepSn_{st}", (0, sy + 0.72, zf - 0.15), (sw * 0.52, 0.28, 0.46), M['snow'], segs=12, rings=6)
    add_oval(root, "TopStar", (0, 16.55, zf - 0.15), (0.34, 0.38, 0.34), M['gold_metal'], segs=10, rings=6)

    # Curved pitched roof behind stepped gable
    add_curved_gable_roof(root, "StepRoof", w - 0.2, d - 0.5, 10.0, 5.1, M['roof_plum'], M['snow'], z_center=-0.25)

    # Curved scalloped red-and-cream striped bakery shop awning on ground floor!
    for k in range(-3, 4):
        mat = M['awning_red'] if k % 2 == 0 else M['awning_cream']
        add_box(root, f"Awn_{k}", (k * 1.12, 3.35, zf + 0.92), (1.10, 0.20, 2.05), mat, bevel=0.04, rot=(0.28, 0, 0), smooth=True)
        add_oval(root, f"AwnSc_{k}", (k * 1.12, 2.98, zf + 1.88), (0.55, 0.18, 0.16), mat, segs=8, rings=6)
    add_oval(root, "AwnSnow", (0, 3.55, zf + 0.85), (4.0, 0.22, 0.95), M['snow'], segs=12, rings=6)
    add_box(root, "ShopGlass", (0, 1.75, zf + 0.08), (6.4, 2.25, 0.18), M['window_gold'], bevel=0.02)
    for mx in (-1.6, 0.0, 1.6):
        add_box(root, f"ShopMul_{mx}", (mx, 1.75, zf + 0.18), (0.14, 2.25, 0.10), M['timber_dark'])

    # Arched upper windows + glowing attic round oculus window
    for wy in (5.6, 8.6):
        for wx in (-2.4, 0.0, 2.4):
            add_arched_window(root, f"SGW_{wy}_{wx}", wx, wy, zf, 1.25, 1.5, M['timber_dark'], M['window_ivory'], M['shutter_pine'], M['snow'])
    add_cyl(root, "OculusFr", (0, 12.2, zf + 0.22), 0.95, 0.95, 0.24, M['timber_dark'], rot=(PI * 0.5, 0, 0), segs=14)
    add_cyl(root, "OculusGl", (0, 12.2, zf + 0.28), 0.78, 0.78, 0.14, M['window_gold'], rot=(PI * 0.5, 0, 0), segs=14)
    for s in (-1, 1):
        for wz in (-1.8, 1.8):
            add_box(root, f"SGSW_{s}_{wz}", (s * (w * 0.5 + 0.05), 6.5, wz), (0.14, 1.8, 1.35), M['window_gold'], bevel=0.02)

    merge_children_by_material(root)
    return root


# ---------------------------------------------------------------------------
# 4. House_BayMansard: Baroque Mansard House with Hexagonal Protruding Erker
# ---------------------------------------------------------------------------
def build_house_bay_mansard(M):
    root = make_empty("House_03")
    w, d = 9.4, 8.6
    zf = d * 0.5
    add_box(root, "Plinth", (0, -6.5, 0), (w + 0.8, 13.4, d + 0.8), M['stone_dark'], bevel=0.06)
    add_box(root, "Ground", (0, 1.9, 0), (w, 3.8, d), M['stone_base'], bevel=0.06)
    add_box(root, "Body", (0, 6.9, 0), (w, 6.4, d), M['wall_tint'], bevel=0.05)

    # Graceful sloped mansard roof + curved snow cap + glowing oval dormer windows!
    add_lathe(root, "Mansard", [(6.8, 10.0), (5.5, 12.8), (4.2, 13.8), (0.6, 14.5)], M['roof_slate'], segs=4, offset=(0, 0, 0))
    # Rotate square mansard 45 deg so flats align with X/Z
    bpy.data.objects["Mansard"].rotation_euler = (0, 0, PI * 0.25)
    add_lathe(root, "MansardDrift", [(6.33, 11.6), (5.82, 12.95), (4.42, 14.06), (0.65, 14.72)],
              M['snow'], segs=4)
    bpy.data.objects["MansardDrift"].rotation_euler = (0, 0, PI * 0.25)
    add_oval(root, "ManSnow", (0, 14.2, 0), (4.6, 0.75, 4.3), M['snow'], segs=14, rings=8)
    for dx in (-2.2, 2.2):
        add_cyl(root, f"Dorm_{dx}", (dx, 11.4, zf - 0.1), 0.95, 0.95, 1.5, M['timber_dark'], rot=(PI * 0.5, 0, 0), segs=12)
        add_cyl(root, f"DormGl_{dx}", (dx, 11.4, zf + 0.65), 0.74, 0.74, 0.14, M['window_gold'], rot=(PI * 0.5, 0, 0), segs=12)
        add_oval(root, f"DormSn_{dx}", (dx, 12.35, zf + 0.15), (1.05, 0.26, 0.88), M['snow'], segs=10, rings=6)

    # SCULPTED HEXAGONAL PROTRUDING BAY WINDOW (ЭРКЕР) centered on street facade!
    ez = zf + 1.05
    add_cyl(root, "ErkCorb", (0, 4.15, ez), 0.95, 2.05, 1.25, M['stone_dark'], segs=6)
    add_cyl(root, "ErkBody", (0, 6.9, ez), 2.1, 2.1, 4.3, M['wall_tint'], segs=6)
    # Curved bell-shaped copper-patina bay rooflet + golden finial!
    add_lathe(root, "ErkRoof", [(2.45, 9.0), (1.85, 9.9), (1.05, 11.1), (0.18, 12.4)], M['copper'], segs=12, offset=(0, 0, ez))
    add_lathe(root, "ErkSnow", [(2.15, 9.6), (1.42, 10.6), (0.58, 11.7), (0.10, 12.2)], M['snow'], segs=12, offset=(0, 0, ez))
    add_oval(root, "ErkFin", (0, 12.65, ez), (0.28, 0.34, 0.28), M['gold_metal'], segs=8, rings=6)
    for ang in (-0.6, 0.0, 0.6):
        ex, ezz = 1.98 * math.sin(ang), ez + 1.98 * math.cos(ang)
        add_box(root, f"EW_{ang:.1f}", (ex, 7.0, ezz), (1.15, 2.15, 0.22), M['window_gold'], bevel=0.02, rot=(0, ang, 0))

    # Ground-floor arched shopfront & flanking upper windows
    add_arched_window(root, "BShopL", -2.5, 1.9, zf, 2.4, 2.2, M['timber_dark'], M['window_gold'], M['shutter_red'], M['snow'])
    add_arched_window(root, "BShopR", 2.5, 1.9, zf, 2.4, 2.2, M['timber_dark'], M['window_ivory'], M['shutter_red'], M['snow'])
    for wx in (-3.2, 3.2):
        add_arched_window(root, f"BW_{wx}", wx, 6.8, zf, 1.25, 1.65, M['timber_dark'], M['window_ivory'], M['shutter_pine'], M['snow'])
    for s in (-1, 1):
        for wz in (-1.8, 1.8):
            add_box(root, f"BSW_{s}_{wz}", (s * (w * 0.5 + 0.05), 6.8, wz), (0.14, 1.8, 1.4), M['window_gold'], bevel=0.02)

    merge_children_by_material(root)
    return root


# ---------------------------------------------------------------------------
# 5. Castle_Tower: Smooth 16-Sided Cylindrical Fairytale Gothic Castle Spire
# ---------------------------------------------------------------------------
def build_castle_tower(M):
    root = make_empty("Castle_Tower")
    # Deep cylindrical stone foundation + main stone drum + flared machicolation crown
    add_cyl(root, "TFound", (0, -6.0, 0), 3.7, 3.5, 13.0, M['stone_dark'], segs=16)
    add_cyl(root, "TDrum", (0, 9.5, 0), 3.35, 3.2, 19.0, M['stone_base'], segs=16)
    # 4 tapered stone buttresses anchoring the lower tower drum
    for i in range(4):
        a = i * PI * 0.5 + PI * 0.25
        add_box(root, f"TBut_{i}", (3.5 * math.sin(a), 3.6, 3.5 * math.cos(a)), (1.15, 7.2, 1.35), M['stone_dark'], bevel=0.05, rot=(0, a, 0))
        add_oval(root, f"TButSn_{i}", (3.55 * math.sin(a), 7.28, 3.55 * math.cos(a)), (0.64, 0.24, 0.72), M['snow'], segs=8, rings=5)
    # A stepped string course ties the projecting parapet supports into the drum.
    add_cyl(root, "CorbelBand", (0, 18.26, 0), 3.19, 3.49, 0.32, M['stone_dark'], segs=16)
    # 12 projecting stone machicolation corbels beneath the parapet crown
    for i in range(12):
        a = TAU * i / 12
        add_box(root, "CorbelHead", (3.49 * math.sin(a), 19.04, 3.49 * math.cos(a)),
                (0.71, 0.32, 0.86), M['stone_base'], bevel=0.035, rot=(0, a, 0))
        add_box(root, f"TCorb_{i}", (3.35 * math.sin(a), 18.6, 3.35 * math.cos(a)), (0.48, 0.95, 0.72), M['stone_dark'], bevel=0.03, rot=(0, a, 0))
    add_cyl(root, "TCrown", (0, 19.6, 0), 3.3, 3.85, 1.6, M['stone_dark'], segs=16)
    add_oval(root, "TSnowLedge", (0, 20.5, 0), (3.9, 0.35, 3.9), M['snow'], segs=16, rings=6)
    # 8 crenellation merlons with pillowy snow caps around the circular parapet
    for i in range(8):
        a = TAU * i / 8
        add_box(root, f"Merl_{i}", (3.45 * math.sin(a), 21.1, 3.45 * math.cos(a)), (1.15, 1.2, 0.72), M['stone_base'], bevel=0.04, rot=(0, a, 0))
        add_oval(root, f"MerlSn_{i}", (3.45 * math.sin(a), 21.78, 3.45 * math.cos(a)), (0.64, 0.20, 0.42), M['snow'], segs=8, rings=5)
    # Hanging crimson & gold heraldic pennant banner on the front face
    add_box(root, "TBanRod", (0, 16.0, 3.52), (2.2, 0.14, 0.14), M['iron'], bevel=0.02)
    add_box(root, "TBanCloth", (0, 13.7, 3.52), (1.7, 4.4, 0.10), M['awning_red'], bevel=0.02)
    add_box(root, "TBanTrim", (0, 13.7, 3.59), (0.28, 4.2, 0.06), M['gold_metal'], bevel=0.01)
    add_oval(root, "TBanOrb", (0, 14.3, 3.60), (0.42, 0.42, 0.08), M['gold_metal'], segs=8, rings=5)
    # Tall gracefully flared conical gothic spire + snow blanket + golden finial!
    add_lathe(root, "Spire", [
        (4.1, 20.4), (3.1, 23.0), (1.9, 27.2), (0.85, 31.4), (0.14, 34.8)
    ], M['roof_slate'], segs=16)
    add_lathe(root, "SpireSnow", [
        (3.55, 22.2), (2.4, 25.8), (1.25, 29.8), (0.35, 33.4), (0.08, 34.4)
    ], M['snow'], segs=16)
    add_cyl(root, "FinPole", (0, 35.8, 0), 0.14, 0.08, 2.4, M['gold_metal'], segs=8)
    add_oval(root, "FinOrb", (0, 37.1, 0), (0.52, 0.56, 0.52), M['star_glow'], segs=10, rings=6)
    # Slender bartizans rise out of the parapet on alternating corbels.
    for i in range(4):
        a = (i + 0.5) * PI / 2
        x, z = 3.34 * math.sin(a), 3.34 * math.cos(a)
        add_cyl(root, "Bartizan", (x, 20.25, z), 0.39, 0.91, 4.2, M['stone_base'], segs=8)
        add_cyl(root, "BartizanBand", (x, 22.25, z), 0.92, 1.09, 0.36, M['stone_dark'], segs=8)
        add_lathe(root, "Pinnacle", [(1.26, 22.4), (0.76, 23.6), (0.11, 27.1)],
                  M['roof_slate'], segs=8, offset=(x, 0, z))
        add_oval(root, "CorniceSnow", (x, 22.48, z), (1.27, 0.19, 1.27), M['snow'], segs=8, rings=4)
        add_lathe(root, "Fleuron", [(0.08, 26.9), (0.22, 27.24), (0.04, 28.1)],
                  M['copper'], segs=8, offset=(x, 0, z))
    # Framed glowing arched lancet windows with stone surrounds, sills & cross mullions
    for wy in (6.5, 12.2, 16.6):
        for i in range(4):
            a = i * PI * 0.5 + (0.4 if wy > 10 else 0.0)
            wx, wz = 3.26 * math.sin(a), 3.26 * math.cos(a)
            add_box(root, f"TLF_{wy}_{i}", (wx, wy, wz), (1.42, 2.95, 0.34), M['stone_dark'], bevel=0.03, rot=(0, a, 0))
            add_box(root, f"TL_{wy}_{i}", (3.35 * math.sin(a), wy, 3.35 * math.cos(a)), (1.06, 2.52, 0.22), M['window_gold'], bevel=0.02, rot=(0, a, 0))
            add_box(root, f"TLMv_{wy}_{i}", (3.48 * math.sin(a), wy, 3.48 * math.cos(a)), (0.10, 2.52, 0.08), M['iron'], rot=(0, a, 0))
            add_box(root, f"TLMh_{wy}_{i}", (3.48 * math.sin(a), wy + 0.1, 3.48 * math.cos(a)), (1.06, 0.10, 0.08), M['iron'], rot=(0, a, 0))
            add_box(root, f"TLS_{wy}_{i}", (3.42 * math.sin(a), wy - 1.48, 3.42 * math.cos(a)), (1.62, 0.24, 0.48), M['stone_base'], bevel=0.02, rot=(0, a, 0))

            # Pointed tracery framed in dark stone, with an inset amber tympanum.
            for radius, size, material in ((3.28, 1.00, 'stone_dark'), (3.40, 0.73, 'window_gold')):
                add_box(root, "Lancet", (radius * math.sin(a), wy + 1.25, radius * math.cos(a)),
                        (size, size, 0.19), M[material], bevel=0.01, rot=(0, a, PI / 4))
            add_oval(root, "SillDrift", (3.53 * math.sin(a), wy - 1.33, 3.53 * math.cos(a)),
                     (0.83, 0.125, 0.25), M['snow'], rot=(0, a, 0), segs=8, rings=4)

    merge_children_by_material(root)
    return root


# ---------------------------------------------------------------------------
# 6. Market_Pretzel & Market_Gluhwein + Smooth Animated Vendors!
# ---------------------------------------------------------------------------
def build_market_stall(name: str, M, sells_pretzels: bool):
    root = make_empty(name)
    w, d = 7.6, 4.0
    awning_col = M['awning_red'] if sells_pretzels else M['awning_pine']

    # Cozy rustic log-cabin counter + back wall + snow-dusted floor plinth
    add_box(root, "Floor", (0, -0.35, 0), (w + 0.5, 0.9, d + 0.5), M['stone_dark'], bevel=0.05)
    add_box(root, "BackWall", (0, 2.2, -1.75), (w, 4.3, 0.34), M['timber'], bevel=0.04)
    add_box(root, "Counter", (0, 0.95, 0.95), (w - 0.1, 1.85, 1.35), M['timber'], bevel=0.05)
    add_box(root, "CounterTop", (0, 1.94, 1.05), (w + 0.25, 0.22, 1.65), M['timber_dark'], bevel=0.04)
    # Turned wooden corner awning posts
    for px in (-w * 0.47, w * 0.47):
        add_cyl(root, f"PostF_{px}", (px, 2.85, 1.55), 0.15, 0.13, 3.4, M['timber_dark'], segs=10)
        add_cyl(root, f"PostB_{px}", (px, 2.55, -1.75), 0.16, 0.14, 4.4, M['timber_dark'], segs=10)

    # Curved scalloped striped fabric canopy + pillowy snow blanket + glowing string bulbs!
    for k in range(-3, 4):
        mat = awning_col if k % 2 == 0 else M['awning_cream']
        add_box(root, f"Roof_{k}", (k * 1.12, 4.65, 0.15), (1.10, 0.24, 4.7), mat, bevel=0.04, rot=(0.18, 0, 0), smooth=True)
        add_oval(root, f"Scall_{k}", (k * 1.12, 4.18, 2.45), (0.55, 0.22, 0.16), mat, segs=8, rings=6)
        add_oval(root, f"Bulb_{k}", (k * 1.12, 3.85, 2.22), (0.14, 0.16, 0.14), M['bulb_gold'] if k % 2 == 0 else M['bulb_rose'], segs=8, rings=6)
    add_oval(root, "RoofSnow", (0, 4.95, -0.1), (4.1, 0.34, 2.15), M['snow'], segs=14, rings=8)

    # Ornate carved wooden signboard + glowing framing lantern
    add_box(root, "Sign", (0, 3.68, 1.95), (3.6, 0.72, 0.18), M['gold_metal'], bevel=0.04)
    add_oval(root, "Lamp", (0, 3.15, 1.4), (0.28, 0.36, 0.28), M['window_gold'], segs=10, rings=6)

    if sells_pretzels:
        # Hanging 3D twisted golden pretzels & warm wicker pastry baskets on counter!
        for px in (-2.5, -1.45, 1.45, 2.5):
            add_cyl(root, f"Peg_{px}", (px, 2.55, 1.35), 0.06, 0.05, 1.15, M['timber_dark'], segs=8)
            # Sculpted pretzel loop (torus curve!)
            add_curve(root, f"Pretz_{px}", [
                (px + 0.28 * math.cos(a), 2.82 + 0.22 * math.sin(a), 1.42 + 0.04 * math.sin(2 * a), 0.065)
                for a in [TAU * i / 10 for i in range(11)]
            ], M['pretzel'], bevel_res=2, curve_res=2)
            add_curve(root, f"Pretz2_{px}", [
                (px + 0.24 * math.cos(a), 2.38 + 0.19 * math.sin(a), 1.42, 0.055)
                for a in [TAU * i / 10 for i in range(11)]
            ], M['pretzel'], bevel_res=2, curve_res=2)
        add_oval(root, "Basket", (0, 2.22, 1.2), (0.75, 0.28, 0.55), M['timber'], segs=12, rings=6)
        for bx in (-0.32, 0.0, 0.32):
            add_oval(root, f"Bun_{bx}", (bx, 2.46, 1.2), (0.22, 0.16, 0.20), M['pretzel'], segs=8, rings=6)
    else:
        # Gleaming lathe-turned copper Glühwein cauldron + glowing wine surface + ceramic mugs!
        add_lathe(root, "Kettle", [
            (0.45, 2.02), (0.72, 2.32), (0.76, 2.68), (0.58, 2.98), (0.64, 3.06)
        ], M['kettle_copper'], segs=16, offset=(-1.85, 0.0, 1.1))
        add_cyl(root, "WineGlow", (-1.85, 2.96, 1.1), 0.54, 0.54, 0.08, M['window_gold'], segs=14)
        for mx in (1.0, 1.65, 2.3):
            add_cyl(root, f"Mug_{mx}", (mx, 2.24, 1.25), 0.16, 0.18, 0.36, M['shutter_red'], segs=12)
            add_oval(root, f"Foam_{mx}", (mx, 2.44, 1.25), (0.14, 0.08, 0.14), M['window_ivory'], segs=8, rings=6)

    merge_children_by_material(root)
    return root


def build_smooth_character(name: str, M, mode: str):
    """Build a smooth Pixar-proportion villager or market vendor facing +Z."""
    root = make_empty(name)
    coat_m = M['coat_tint'] if mode == 'villager' else (M['awning_red'] if mode == 'vendor_pretzel' else M['awning_pine'])
    hat_m = M['awning_red'] if mode != 'vendor_pretzel' else M['awning_pine']

    # Boots (for standing villagers)
    if mode == 'villager':
        for s in (-1, 1):
            add_oval(root, f"Boot_{s}", (s * 0.17, 0.14, 0.06), (0.12, 0.14, 0.20), M['timber_dark'], segs=10, rings=6)

    # Smooth lathe bell-shaped winter coat + fluffy white fur hem & collar!
    add_lathe(root, "Coat", [
        (0.44, 0.28), (0.48, 0.52), (0.42, 0.92), (0.32, 1.28), (0.22, 1.42)
    ], coat_m, segs=16)
    add_curve(root, "FurHem", [
        (0.46 * math.cos(a), 0.32, 0.46 * math.sin(a), 0.09)
        for a in [TAU * i / 12 for i in range(13)]
    ], M['snow'], bevel_res=2, curve_res=2)

    # White baker/merchant apron for market vendors!
    if mode != 'villager':
        add_oval(root, "Apron", (0, 0.85, 0.32), (0.34, 0.48, 0.18), M['snow'], segs=12, rings=8)

    # Cozy knitted scarf around neck
    add_curve(root, "Scarf", [
        (0.25 * math.cos(a), 1.42, 0.25 * math.sin(a), 0.08)
        for a in [TAU * i / 12 for i in range(13)]
    ], M['gold_metal'] if mode == 'vendor_pretzel' else M['awning_red'], bevel_res=2, curve_res=2)

    # Smooth Pixar head with glossy eyes & rosy cheeks!
    add_oval(root, "Head", (0, 1.70, 0), (0.27, 0.28, 0.26), M['skin'], segs=16, rings=10)
    for s in (-1, 1):
        add_oval(root, f"Eye_{s}", (s * 0.09, 1.74, 0.23), (0.038, 0.046, 0.028), M['eye'], segs=8, rings=6)
        add_oval(root, f"Chk_{s}", (s * 0.16, 1.66, 0.21), (0.055, 0.036, 0.030), M['cheek'], segs=8, rings=6)

    # Curved slouchy winter pom-pom beanie
    add_curve(root, "HatCuff", [
        (0.27 * math.cos(a), 1.88, 0.27 * math.sin(a), 0.065)
        for a in [TAU * i / 12 for i in range(13)]
    ], M['snow'], bevel_res=2, curve_res=2)
    add_curve(root, "HatBody", [
        (0.0, 1.92, -0.02, 0.24),
        (0.0, 2.12, -0.08, 0.18),
        (0.0, 2.28, -0.22, 0.08),
    ], hat_m, bevel_res=3, curve_res=4)
    add_oval(root, "Pom", (0.0, 2.30, -0.28), (0.10, 0.10, 0.10), M['snow'], segs=10, rings=6)

    # Organic curved arms + mittens
    if mode == 'villager':
        for s in (-1, 1):
            add_curve(root, f"Arm_{s}", [
                (s * 0.30, 1.28, 0.0, 0.09),
                (s * 0.46, 1.48, 0.08, 0.08),
                (s * 0.56, 1.72, 0.12, 0.065),
            ], coat_m, bevel_res=2, curve_res=3)
            add_oval(root, f"Mit_{s}", (s * 0.59, 1.78, 0.14), (0.09, 0.10, 0.09), M['snow'], segs=8, rings=6)
    else:
        # Left arm resting warmly toward counter; right arm raised holding a golden pretzel or Glühwein mug!
        add_curve(root, "ArmL", [(-0.32, 1.28, 0.0, 0.095), (-0.48, 1.05, 0.22, 0.08)], coat_m, 2, 3)
        add_oval(root, "MitL", (-0.50, 1.00, 0.26), (0.09, 0.09, 0.09), M['snow'], segs=8, rings=6)
        add_curve(root, "ArmR", [(0.32, 1.28, 0.0, 0.095), (0.50, 1.54, 0.16, 0.085), (0.58, 1.82, 0.24, 0.07)], coat_m, 2, 3)
        add_oval(root, "MitR", (0.60, 1.88, 0.26), (0.09, 0.09, 0.09), M['snow'], segs=8, rings=6)
        if mode == 'vendor_pretzel':
            add_curve(root, "HeldPretz", [
                (0.62 + 0.22 * math.cos(a), 2.12 + 0.18 * math.sin(a), 0.30, 0.055)
                for a in [TAU * i / 10 for i in range(11)]
            ], M['pretzel'], 2, 2)
        else:
            add_cyl(root, "HeldMug", (0.62, 2.08, 0.28), 0.13, 0.15, 0.30, M['shutter_red'], segs=10)
            add_oval(root, "HeldFoam", (0.62, 2.24, 0.28), (0.12, 0.07, 0.12), M['window_ivory'], segs=8, rings=6)

    merge_children_by_material(root)
    return root


# ---------------------------------------------------------------------------
# 7. Horse_Carriage: Sculpted Victorian Winter Coach + 2 Organic Horses (+X)
# ---------------------------------------------------------------------------
def build_horse_carriage(M):
    root = make_empty("Horse_Carriage")
    # 1. Twin organic sculpted horses trotting side by side facing +X!
    for idx, (hz, hmat) in enumerate(((-0.78, M['horse_bay']), (0.78, M['horse_white']))):
        # Smooth organic barrel body, muscular chest & haunches
        add_oval(root, f"HBody_{idx}", (3.15, 1.42, hz), (1.02, 0.50, 0.42), hmat, segs=16, rings=10)
        add_oval(root, f"HChest_{idx}", (3.92, 1.48, hz), (0.48, 0.46, 0.38), hmat, segs=12, rings=8)
        # Graceful arched curved neck & sculpted tapered muzzle + ears!
        add_curve(root, f"HNeck_{idx}", [
            (3.75, 1.56, hz, 0.34),
            (4.12, 1.98, hz, 0.26),
            (4.32, 2.28, hz, 0.20),
        ], hmat, bevel_res=3, curve_res=4)
        add_curve(root, f"HHead_{idx}", [
            (4.24, 2.30, hz, 0.22),
            (4.62, 2.16, hz, 0.17),
            (4.92, 2.04, hz, 0.12),
        ], hmat, bevel_res=3, curve_res=3)
        for es in (-1, 1):
            add_cyl(root, f"HEar_{idx}_{es}", (4.22, 2.52, hz + es * 0.12), 0.06, 0.01, 0.24, hmat, rot=(0, 0, -0.2), segs=6)
        # Flowing curved mane & swooping horse tail
        add_curve(root, f"HMane_{idx}", [
            (3.62, 1.82, hz, 0.10), (3.94, 2.18, hz, 0.11), (4.18, 2.42, hz, 0.08)
        ], M['timber_dark'], 2, 3)
        add_curve(root, f"HTail_{idx}", [
            (2.22, 1.54, hz, 0.12), (1.92, 1.25, hz, 0.14), (1.76, 0.80, hz, 0.07)
        ], M['timber_dark'], 2, 3)
        # Festive crimson saddle blanket & golden sleigh-bell collar!
        add_oval(root, f"HBlank_{idx}", (3.12, 1.62, hz), (0.64, 0.34, 0.44), M['awning_red'], segs=12, rings=6)
        add_curve(root, f"HCollar_{idx}", [
            (3.85, 1.52 + 0.44 * math.cos(a), hz + 0.36 * math.sin(a), 0.075)
            for a in [TAU * i / 10 for i in range(11)]
        ], M['gold_metal'], 2, 2)
        # 4 organic tapered trotting legs with dark hooves!
        legs = [
            (3.75, hz - 0.18, 0.28), (3.75, hz + 0.18, -0.22),
            (2.48, hz - 0.18, -0.24), (2.48, hz + 0.18, 0.26),
        ]
        for li, (lx, lz, tilt) in enumerate(legs):
            add_curve(root, f"HLeg_{idx}_{li}", [
                (lx, 1.22, lz, 0.13),
                (lx + math.sin(tilt) * 0.45, 0.68, lz, 0.095),
                (lx + math.sin(tilt) * 0.85, 0.16, lz, 0.075),
            ], hmat, bevel_res=2, curve_res=3)
            add_cyl(root, f"Hoof_{idx}_{li}", (lx + math.sin(tilt) * 0.90, 0.09, lz), 0.09, 0.08, 0.15, M['timber_dark'], segs=8)
        # Tapered timber harness shafts
        add_curve(root, f"Shaft_{idx}", [(0.3, 1.05, hz, 0.06), (3.5, 1.28, hz, 0.05)], M['timber'], 2, 2)

    # 2. Sculpted Victorian Alpine Winter Coach (curved gilded cabin + arched windows + spoked wheels + runners!)
    add_box(root, "CoachBase", (-1.15, 0.72, 0), (4.1, 0.42, 2.35), M['timber_dark'], bevel=0.06)
    add_box(root, "CoachCabin", (-1.25, 1.85, 0), (3.65, 2.05, 2.22), M['awning_red'], bevel=0.14, smooth=True)
    # Domed curved winter coach roof with pillowy snow cap & golden gallery trim
    add_oval(root, "CoachRoof", (-1.25, 2.92, 0), (2.05, 0.42, 1.28), M['timber_dark'], segs=16, rings=8)
    add_oval(root, "CoachSnow", (-1.25, 3.16, 0), (1.92, 0.26, 1.16), M['snow'], segs=14, rings=6)
    add_box(root, "GoldTrim", (-1.25, 2.75, 0), (3.85, 0.16, 2.34), M['gold_metal'], bevel=0.03)
    # Arched glowing cabin windows & brass coach lanterns
    for sz in (-1.14, 1.14):
        for wx in (-1.95, -0.55):
            add_box(root, f"CW_{sz}_{wx}", (wx, 1.98, sz), (1.02, 0.96, 0.12), M['window_gold'], bevel=0.02)
            add_box(root, f"CWF_{sz}_{wx}", (wx, 1.98, sz), (0.08, 0.96, 0.16), M['gold_metal'])
        add_oval(root, f"CLamp_{sz}", (0.72, 2.32, sz * 0.95), (0.20, 0.26, 0.20), M['star_glow'], segs=10, rings=6)
        # Gleaming curved golden sleigh runners
        add_curve(root, f"Runner_{sz}", [
            (-3.3, 0.16, sz * 0.98, 0.085),
            (-1.0, 0.12, sz * 0.98, 0.09),
            (1.2, 0.14, sz * 0.98, 0.085),
            (1.95, 0.56, sz * 0.98, 0.075),
        ], M['gold_metal'], bevel_res=3, curve_res=4)
        # Real spoked Victorian coach wheels!
        for wx, wr in ((-2.45, 0.68), (0.15, 0.56)):
            wz = sz * 1.06
            add_curve(root, f"WhRim_{sz}_{wx}", [
                (wx + wr * math.cos(a), wr + 0.08 + wr * math.sin(a), wz, 0.07)
                for a in [TAU * i / 12 for i in range(13)]
            ], M['timber'], 2, 2)
            for sp in range(4):
                a = sp * PI * 0.25
                add_curve(root, f"Sp_{sz}_{wx}_{sp}", [
                    (wx - wr * math.cos(a), wr + 0.08 - wr * math.sin(a), wz, 0.03),
                    (wx + wr * math.cos(a), wr + 0.08 + wr * math.sin(a), wz, 0.03),
                ], M['gold_metal'], 2, 2)

    # Smooth sculpted coachman seated up front!
    add_lathe(root, "Driver", [(0.34, 1.55), (0.30, 2.20), (0.20, 2.38)], M['timber_dark'], segs=12, offset=(0.88, 0, 0))
    add_oval(root, "DHead", (0.88, 2.62, 0), (0.22, 0.23, 0.22), M['skin'], segs=12, rings=8)
    add_cyl(root, "DHat", (0.88, 2.95, 0), 0.26, 0.20, 0.36, M['awning_red'], segs=12)
    add_oval(root, "DPom", (0.88, 3.16, 0), (0.09, 0.09, 0.09), M['snow'], segs=8, rings=6)

    merge_children_by_material(root)
    return root


# ---------------------------------------------------------------------------
# 8. Grand_ChristmasTree: Lush 30m Multi-Bough Organic Christmas Tree!
# ---------------------------------------------------------------------------
def build_grand_christmas_tree(M):
    root = make_empty("Grand_ChristmasTree")
    # Sturdy tapered bark trunk
    add_cyl(root, "Trunk", (0, 3.5, 0), 1.85, 1.05, 8.0, M['timber_dark'], segs=14)

    # 8 rich organic tiers built from 10..16 individual drooping snow-laden boughs per tier (ZERO boxy cones!)
    bulb_mats = [M['bulb_gold'], M['bulb_rose'], M['bulb_mint'], M['window_ivory']]
    for tier in range(8):
        tier_y = 4.6 + tier * 2.95
        outer_r = 9.4 - tier * 1.04
        bough_count = max(8, 16 - tier)
        for b in range(bough_count):
            a = TAU * (b / bough_count) + tier * 0.41
            ca, sa = math.cos(a), math.sin(a)
            # Graceful drooping curved spruce bough tapering to upturned snowy tip!
            r1, r2, r3 = outer_r * 0.14, outer_r * 0.56, outer_r
            thick = max(0.32, 1.02 - tier * 0.08)
            add_curve(root, f"Bough_{tier}_{b}", [
                (ca * r1, tier_y + 1.15, sa * r1, thick * 0.85),
                (ca * r2, tier_y + 0.15, sa * r2, thick),
                (ca * r3, tier_y - 0.55, sa * r3, thick * 0.42),
                (ca * (r3 + 0.45), tier_y - 0.28, sa * (r3 + 0.45), thick * 0.14),
            ], M['pine_leaf'], bevel_res=2, curve_res=3)
            # Pillowy snow cushion resting organically on top of each bough!
            add_oval(
                root,
                f"BSnow_{tier}_{b}",
                (ca * (outer_r * 0.62), tier_y + 0.36, sa * (outer_r * 0.62)),
                (outer_r * 0.34, thick * 0.52, thick * 0.92),
                M['snow'],
                rot=(0, -a, 0),
                segs=10,
                rings=6,
            )
            # Glossy glowing holiday bauble hanging cleanly beneath every bough tip!
            add_oval(
                root,
                f"Orb_{tier}_{b}",
                (ca * (outer_r * 0.90), tier_y - 0.72, sa * (outer_r * 0.90)),
                (0.42, 0.46, 0.42),
                bulb_mats[(b + tier) % len(bulb_mats)],
                segs=10,
                rings=6,
            )

    # Lush sculpted treetop crown + spiraling golden garland ribbon wrapping the entire tree!
    add_lathe(root, "TopCrown", [(1.45, 26.8), (0.95, 28.4), (0.35, 29.8), (0.05, 30.5)], M['pine_leaf'], segs=12)
    garland_pts = []
    for i in range(44):
        u = i / 43.0
        ang = u * TAU * 4.5
        r = (9.2 - u * 7.8) * 0.94
        y = 5.2 + u * 23.0 + math.sin(ang * 3.0) * 0.25
        garland_pts.append((r * math.cos(ang), y, r * math.sin(ang), 0.18))
    add_curve(root, "GoldGarland", garland_pts, M['gold_metal'], bevel_res=2, curve_res=2)

    # Radiant sculpted 3D faceted 5-pointed Golden Star crowning the 31m summit!
    star_y = 31.6
    for i in range(5):
        a = TAU * i / 5.0
        add_cyl(
            root,
            f"StarArm_{i}",
            (1.1 * math.sin(a), star_y + 1.1 * math.cos(a), 0),
            0.55,
            0.06,
            2.3,
            M['star_glow'],
            rot=(0, 0, -a),
            segs=6,
            smooth=False,
        )
    add_oval(root, "StarCore", (0, star_y, 0), (0.85, 0.85, 0.55), M['star_glow'], segs=12, rings=8)

    merge_children_by_material(root)
    return root


# ---------------------------------------------------------------------------
# 9. Street_Lamp: Ornate Curved Wrought-Iron Gooseneck Alpine Lantern
# ---------------------------------------------------------------------------
def build_street_lamp(M):
    root = make_empty("Street_Lamp")
    add_lathe(root, "LampBase", [(0.42, 0.0), (0.36, 0.45), (0.20, 1.0), (0.14, 1.2)], M['iron'], segs=12)
    add_curve(root, "LampNeck", [
        (0.0, 1.1, 0.0, 0.12),
        (0.0, 4.4, 0.0, 0.095),
        (0.0, 5.45, 0.32, 0.08),
        (0.0, 5.55, 0.95, 0.07),
        (0.0, 5.25, 1.18, 0.06),
    ], M['iron'], bevel_res=3, curve_res=4)
    # Hexagonal glowing lantern body + curved bronze cap + snow tuft
    add_cyl(root, "LanternGlow", (0, 4.72, 1.18), 0.24, 0.36, 0.72, M['window_gold'], segs=6, smooth=False)
    add_cyl(root, "LanternCap", (0, 5.20, 1.18), 0.48, 0.10, 0.32, M['iron'], segs=6, smooth=False)
    add_oval(root, "LanternSnow", (0, 5.36, 1.18), (0.38, 0.14, 0.38), M['snow'], segs=10, rings=6)
    # Festive pine wreath & red bow tied around the lamppost!
    add_curve(root, "LampWreath", [
        (0.24 * math.cos(a), 3.15 + 0.04 * math.sin(a), 0.24 * math.sin(a), 0.085)
        for a in [TAU * i / 10 for i in range(11)]
    ], M['pine_leaf'], 2, 2)
    add_oval(root, "LampBow", (0, 3.15, 0.30), (0.14, 0.12, 0.08), M['awning_red'], segs=8, rings=6)

    merge_children_by_material(root)
    return root


def main():
    from magic_town_houses24 import build_extra_20_houses

    clear_scene()
    M = make_materials()

    # 24 genuinely distinct medieval Alpine & fairytale house styles (House_00 .. House_23)
    build_house_fachwerk(M)
    build_house_turret_manor(M)
    build_house_stepped_gable(M)
    build_house_bay_mansard(M)
    build_extra_20_houses(M, {
        'make_empty': make_empty,
        'add_box': add_box,
        'add_oval': add_oval,
        'add_cyl': add_cyl,
        'add_curve': add_curve,
        'add_lathe': add_lathe,
        'add_curved_gable_roof': add_curved_gable_roof,
        'add_gable_triangle': add_gable_triangle,
        'add_arched_window': add_arched_window,
        'merge': merge_children_by_material,
        'chimney_pots': chimney_pots,
    })

    build_castle_tower(M)
    build_market_stall("Market_Pretzel", M, sells_pretzels=True)
    build_market_stall("Market_Gluhwein", M, sells_pretzels=False)
    build_smooth_character("Vendor_Pretzel", M, mode='vendor_pretzel')
    build_smooth_character("Vendor_Gluhwein", M, mode='vendor_gluhwein')
    build_smooth_character("Villager_Cheer", M, mode='villager')
    build_horse_carriage(M)
    build_grand_christmas_tree(M)
    build_street_lamp(M)

    out_path = os.path.abspath(
        os.path.join(os.path.dirname(__file__), "..", "..", "public", "assets", "magic_town.glb")
    )
    ensure_dir(out_path)
    export_glb(out_path)


if __name__ == "__main__":
    main()

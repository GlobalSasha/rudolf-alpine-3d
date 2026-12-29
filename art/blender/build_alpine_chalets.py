"""Sculpt 4 bespoke high-detail Alpine chalet styles matching the user's reference photos
plus a grand Village_BellTower centerpiece for Golden Valley and every mountain slope!

Exports: public/assets/alpine_chalets.glb
All assets authored in Three.js Y-up space via gltf_pos(x, y, z) facing +Z,
with deep hillside foundation plinths (y = -3.6..0.0) so they sit solidly on steep terrain.
"""

import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy
import bmesh

from build_magic_town import chimney_pots, pane_uvs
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
    def _lin(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (_lin(r), _lin(g), _lin(b))


def b_rot(rx: float = 0.0, ry: float = 0.0, rz: float = 0.0) -> tuple[float, float, float]:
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


def add_cyl(parent, name, pos, r_bot, r_top, h, mat, rot=(0, 0, 0), segs=14, smooth=True):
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
    pts_b = [(x, -z, y, r) for (x, y, z, r) in pts_yup_r]
    return create_tapered_curve_tube(
        name,
        pts_b,
        mat=mat,
        parent=parent,
        bevel_res=bevel_res,
        curve_res=curve_res,
    )


def add_lathe(parent, name, profile_ry, mat, segs=14, offset=(0.0, 0.0, 0.0)):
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


def add_gable_triangle(parent, name, w, base_y, ridge_h, z_front, z_back, mat):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    hw = w * 0.5
    pts = [(-hw, base_y), (hw, base_y), (0.0, base_y + ridge_h)]
    vf = [bm.verts.new(gltf_pos(x, y, z_front)) for x, y in pts]
    vb = [bm.verts.new(gltf_pos(x, y, z_back)) for x, y in pts]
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


def add_pillowy_snow_roof(parent, name, w, d, base_y, ridge_h, roof_mat, snow_mat,
                          x_center=0.0, z_center=0.0, snow_thick=0.95, flare=1.08,
                          icicle_mat=None, rafter_mat=None, slope_axis='x'):
    """Sculpt an alpine pitched roof slab with thick pillowy overhanging rounded snowdrifts."""
    hw = w * 0.5 + 0.85
    hd = d * 0.5 + 0.85
    steps = 8

    # Roof deck shell
    mesh = bpy.data.meshes.new(f"{name}_Deck")
    bm = bmesh.new()
    ft, bt, fb, bb = [], [], [], []
    for i in range(steps + 1):
        u = (i / steps) * 2.0 - 1.0
        y = base_y + ridge_h * ((1.0 - abs(u)) ** flare)
        if slope_axis == 'x':
            x = x_center + u * hw
            ft.append(bm.verts.new(gltf_pos(x, y + 0.30, z_center + hd)))
            bt.append(bm.verts.new(gltf_pos(x, y + 0.30, z_center - hd)))
            fb.append(bm.verts.new(gltf_pos(x, y, z_center + hd)))
            bb.append(bm.verts.new(gltf_pos(x, y, z_center - hd)))
        else:
            z = z_center + u * hd
            ft.append(bm.verts.new(gltf_pos(x_center + hw, y + 0.30, z)))
            bt.append(bm.verts.new(gltf_pos(x_center - hw, y + 0.30, z)))
            fb.append(bm.verts.new(gltf_pos(x_center + hw, y, z)))
            bb.append(bm.verts.new(gltf_pos(x_center - hw, y, z)))
    for i in range(steps):
        bm.faces.new((ft[i], ft[i + 1], bt[i + 1], bt[i]))
        bm.faces.new((bb[i], bb[i + 1], fb[i + 1], fb[i]))
        bm.faces.new((fb[i], fb[i + 1], ft[i + 1], ft[i]))
        bm.faces.new((bt[i], bt[i + 1], bb[i + 1], bb[i]))
    bm.faces.new((bb[0], fb[0], ft[0], bt[0]))
    bm.faces.new((fb[-1], bb[-1], bt[-1], ft[-1]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    deck = bpy.data.objects.new(f"{name}_Deck", mesh)
    link_obj(deck, parent)
    set_smooth(deck, True)
    assign_material(deck, roof_mat)

    # Thick sculpted multi-lobe pillowy snowdrift blanket blanketing the roof!
    if snow_thick > 0.05:
        s_mesh = bpy.data.meshes.new(f"{name}_Snow")
        sbm = bmesh.new()
        seg_u = 10
        seg_v = 7
        top_grid, bot_grid = [], []
        for iv in range(seg_v + 1):
            vf = iv / seg_v  # 0..1 along ridge length
            v_pos = (vf - 0.5) * 2.0
            row_t, row_b = [], []
            for iu in range(seg_u + 1):
                uf = iu / seg_u
                u = uf * 2.0 - 1.0  # -1..1 across slope
                edge_bulge = math.sin(vf * PI)
                slope_bulge = math.sin(uf * PI)
                drift = snow_thick * (0.64 + 0.46 * slope_bulge) * (0.72 + 0.28 * edge_bulge)
                drift += 0.14 * math.sin(vf * PI * 3.0 + iu * 0.7) * slope_bulge
                y_base = base_y + ridge_h * ((1.0 - abs(u)) ** flare) + 0.24
                over = 0.22 * (1.0 - abs(u) * 0.2)
                if slope_axis == 'x':
                    x = x_center + u * (hw + over)
                    z = z_center + v_pos * (hd + 0.22)
                else:
                    x = x_center + v_pos * (hw + 0.22)
                    z = z_center + u * (hd + over)
                row_b.append(sbm.verts.new(gltf_pos(x, y_base - 0.08, z)))
                row_t.append(sbm.verts.new(gltf_pos(x, y_base + drift, z)))
            top_grid.append(row_t)
            bot_grid.append(row_b)
        for iv in range(seg_v):
            for iu in range(seg_u):
                sbm.faces.new((top_grid[iv][iu], top_grid[iv][iu + 1], top_grid[iv + 1][iu + 1], top_grid[iv + 1][iu]))
                sbm.faces.new((bot_grid[iv + 1][iu], bot_grid[iv + 1][iu + 1], bot_grid[iv][iu + 1], bot_grid[iv][iu]))
        for iu in range(seg_u):
            sbm.faces.new((bot_grid[0][iu], bot_grid[0][iu + 1], top_grid[0][iu + 1], top_grid[0][iu]))
            sbm.faces.new((top_grid[seg_v][iu], top_grid[seg_v][iu + 1], bot_grid[seg_v][iu + 1], bot_grid[seg_v][iu]))
        for iv in range(seg_v):
            sbm.faces.new((bot_grid[iv + 1][0], bot_grid[iv][0], top_grid[iv][0], top_grid[iv + 1][0]))
            sbm.faces.new((top_grid[iv + 1][seg_u], top_grid[iv][seg_u], bot_grid[iv][seg_u], bot_grid[iv + 1][seg_u]))
        bmesh.ops.recalc_face_normals(sbm, faces=sbm.faces)
        sbm.to_mesh(s_mesh)
        sbm.free()
        sobj = bpy.data.objects.new(f"{name}_Snow", s_mesh)
        link_obj(sobj, parent)
        set_smooth(sobj, True)
        assign_material(sobj, snow_mat)

        cap = (0.45, 0.31, hd + 0.24) if slope_axis == 'x' else (hw + 0.24, 0.31, 0.45)
        add_oval(parent, "PowderRidge", (x_center, base_y + ridge_h + snow_thick + 0.13, z_center),
                 cap, snow_mat, segs=12, rings=5)

    # Exposed dark purlin/rafter tails projecting under gable eaves
    if rafter_mat is not None and slope_axis == 'x':
        for k in range(5):
            u = -0.82 + (k / 4.0) * 1.64
            rx = x_center + u * (w * 0.5 + 0.35)
            ry = base_y + ridge_h * ((1.0 - abs(u)) ** flare) - 0.16
            for zd in (-1.0, 1.0):
                add_box(parent, f"{name}_Raf_{k}_{int(zd)}", (rx, ry, z_center + zd * (hd - 0.15)), (0.24, 0.28, 0.85), rafter_mat, bevel=0.02)

    # Crystalline icicles clinging along lower eaves
    if icicle_mat is not None:
        if slope_axis == 'x':
            for side in (-1.0, 1.0):
                for k in range(6):
                    vz = z_center - hd * 0.82 + (k / 5.0) * hd * 1.64
                    ilen = 0.38 + (k % 3) * 0.18
                    add_cyl(parent, f"{name}_Ic_{int(side)}_{k}", (x_center + side * hw, base_y - ilen * 0.45, vz), 0.015, 0.068, ilen, icicle_mat, segs=5, smooth=False)
        else:
            for side in (-1.0, 1.0):
                for k in range(6):
                    vx = x_center - hw * 0.82 + (k / 5.0) * hw * 1.64
                    ilen = 0.38 + (k % 3) * 0.18
                    add_cyl(parent, f"{name}_Ic_{int(side)}_{k}", (vx, base_y - ilen * 0.45, z_center + side * hd), 0.015, 0.068, ilen, icicle_mat, segs=5, smooth=False)


def add_framed_window(parent, prefix, pos, w, h, frame_mat, glow_mat, axis='z', facing=1.0, snow_mat=None):
    x, y, z = pos
    if axis == 'z':
        for sign in (-1, 1):
            sx = x + sign * (w / 2 + 0.34)
            add_box(parent, "Shutter", (sx, y, z + facing * 0.09), (0.38, h, 0.11),
                    frame_mat, bevel=0, rot=(0, sign * facing * 0.24, 0))
            for level in (-0.32, 0.32):
                add_box(parent, "Strap", (sx, y + h * level, z + facing * 0.16),
                        (0.39, 0.078, 0.055), frame_mat, bevel=0)
        add_box(parent, f"{prefix}_Fr", (x, y, z), (w + 0.28, h + 0.26, 0.24), frame_mat, bevel=0.02)
        add_box(parent, f"{prefix}_Gl", (x, y, z + facing * 0.07), (w, h, 0.12), glow_mat, bevel=0)
        add_box(parent, f"{prefix}_Mv", (x, y, z + facing * 0.14), (0.09, h, 0.08), frame_mat, bevel=0)
        add_box(parent, f"{prefix}_Mh", (x, y + h * 0.06, z + facing * 0.14), (w, 0.09, 0.08), frame_mat, bevel=0)
        add_box(parent, f"{prefix}_Sill", (x, y - h * 0.5 - 0.14, z + facing * 0.16), (w + 0.42, 0.18, 0.34), frame_mat, bevel=0.02)
        if snow_mat is not None:
            add_oval(parent, f"{prefix}_Sn", (x, y - h * 0.5 + 0.02, z + facing * 0.20), (w * 0.52 + 0.12, 0.11, 0.16), snow_mat, segs=8, rings=5)
    else:
        add_box(parent, f"{prefix}_Fr", (x, y, z), (0.24, h + 0.26, w + 0.28), frame_mat, bevel=0.02)
        add_box(parent, f"{prefix}_Gl", (x + facing * 0.07, y, z), (0.12, h, w), glow_mat, bevel=0)
        add_box(parent, f"{prefix}_Mv", (x + facing * 0.14, y, z), (0.08, h, 0.09), frame_mat, bevel=0)
        add_box(parent, f"{prefix}_Mh", (x + facing * 0.14, y + h * 0.06, z), (0.08, 0.09, w), frame_mat, bevel=0)
        add_box(parent, f"{prefix}_Sill", (x + facing * 0.16, y - h * 0.5 - 0.14, z), (0.34, 0.18, w + 0.42), frame_mat, bevel=0.02)
        if snow_mat is not None:
            add_oval(parent, f"{prefix}_Sn", (x + facing * 0.20, y - h * 0.5 + 0.02, z), (0.16, 0.11, w * 0.52 + 0.12), snow_mat, segs=8, rings=5)


def add_carved_balcony(parent, prefix, x, y, z, w, d, rail_mat, corbel_mat,
                       garland_mat=None, bulb_mat=None, snow_mat=None, wrap_right=False):
    """Authentic Alpine fretwork pierced wooden balcony cantilevered on corbel beams."""
    add_box(parent, f"{prefix}_Deck", (x, y, z), (w, 0.24, d), rail_mat, bevel=0.02)
    # Corbel support beams underneath
    n_corb = max(3, int(w / 2.2))
    for i in range(n_corb + 1):
        cx = x - w * 0.46 + (w * 0.92) * (i / n_corb)
        add_box(parent, f"{prefix}_Cb_{i}", (cx, y - 0.34, z - 0.12), (0.24, 0.44, d + 0.36), corbel_mat, bevel=0.02)

    zf = z + d * 0.5 - 0.08
    # Front pierced slat & top handrail
    add_box(parent, f"{prefix}_Top", (x, y + 1.04, zf), (w + 0.14, 0.16, 0.22), rail_mat, bevel=0.02)
    add_box(parent, f"{prefix}_Bot", (x, y + 0.24, zf), (w, 0.14, 0.14), rail_mat, bevel=0.01)
    n_slat = max(6, int(w / 0.56))
    for i in range(n_slat + 1):
        sx = x - w * 0.48 + (w * 0.96) * (i / n_slat)
        add_lathe(parent, "Spindle", [(0.088, 0.27), (0.047, 0.44), (0.13, 0.61),
                  (0.056, 0.78), (0.086, 1.0)], rail_mat, segs=5, offset=(sx, y, zf))
    add_box(parent, f"{prefix}_Mid", (x, y + 0.64, zf), (w, 0.10, 0.08), rail_mat)

    # Left & right side return rails
    for s in (-1.0, 1.0):
        sx = x + s * (w * 0.5 - 0.08)
        add_box(parent, f"{prefix}_ST_{int(s)}", (sx, y + 1.04, z), (0.18, 0.16, d), rail_mat, bevel=0.02)
        add_box(parent, f"{prefix}_SB_{int(s)}", (sx, y + 0.60, z), (0.10, 0.58, d - 0.16), rail_mat, bevel=0.01)

    if garland_mat is not None:
        add_curve(parent, f"{prefix}_Garl", [
            (x - w * 0.48, y + 0.96, zf + 0.14, 0.17),
            (x - w * 0.18, y + 0.80, zf + 0.17, 0.18),
            (x + w * 0.18, y + 0.82, zf + 0.17, 0.18),
            (x + w * 0.48, y + 0.96, zf + 0.14, 0.17),
        ], garland_mat, bevel_res=2, curve_res=4)
        if bulb_mat is not None:
            for k in range(7):
                u = k / 6.0
                bx = x - w * 0.44 + u * w * 0.88
                by = y + 0.88 - math.sin(u * PI) * 0.10
                add_oval(parent, f"{prefix}_Blb_{k}", (bx, by, zf + 0.28), (0.09, 0.10, 0.09), bulb_mat, segs=8, rings=5)
        if snow_mat is not None:
            add_oval(parent, f"{prefix}_Sn", (x, y + 1.13, zf), (w * 0.48, 0.10, 0.16), snow_mat, segs=10, rings=5)


def merge_children_by_material(root_empty: bpy.types.Object) -> None:
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    inv_root = root_empty.matrix_world.inverted()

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
            if mat.name == 'WindowWarm':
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
        smooth_mat = mat.name not in ('StoneBase', 'StoneSlate', 'StoneDark', 'RoofSlate', 'IronDark')
        merged_data.polygons.foreach_set("use_smooth", [smooth_mat] * len(merged_data.polygons))
        merged_data.update()

        merged_obj = bpy.data.objects.new(merged_name, merged_data)
        link_obj(merged_obj, root_empty)

    for obj in mesh_objs:
        if obj.name in bpy.data.objects:
            bpy.data.objects.remove(obj, do_unlink=True)


def make_materials():
    return {
        'clay': make_material("PotClay", srgb(0.52, 0.255, 0.16), roughness=0.85),
        'stone_slate': make_material("StoneSlate", srgb(0.62, 0.63, 0.61), roughness=0.88),
        'stone_base': make_material("StoneBase", srgb(0.54, 0.51, 0.49), roughness=0.88),
        'stone_dark': make_material("StoneDark", srgb(0.32, 0.34, 0.38), roughness=0.86),
        'wood_timber': make_material("WoodTimber", srgb(0.45, 0.30, 0.19), roughness=0.78),
        'timber_dark': make_material("TimberDark", srgb(0.24, 0.16, 0.12), roughness=0.76),
        'balcony_wood': make_material("BalconyWood", srgb(0.30, 0.19, 0.135), roughness=0.72),
        'stucco_cream': make_material("StuccoCream", srgb(0.92, 0.87, 0.78), roughness=0.86),
        'roof_slate': make_material("RoofSlate", srgb(0.22, 0.25, 0.31), roughness=0.68, coat=0.08),
        'copper_metal': make_material("CopperMetal", srgb(0.64, 0.34, 0.22), roughness=0.34, metallic=0.72),
        'iron_dark': make_material("IronDark", srgb(0.14, 0.16, 0.20), roughness=0.36, metallic=0.78),
        'snow_drift': make_material("SnowDrift", srgb(0.95, 0.97, 1.00), roughness=0.70, coat=0.12),
        'icicle': make_material("Icicle", srgb(0.76, 0.91, 1.00), roughness=0.14, metallic=0.08, emission=srgb(0.45, 0.72, 0.92), emission_strength=0.25),
        'pine_garland': make_material("PineGarland", srgb(0.10, 0.38, 0.25), roughness=0.78),
        'window_warm': make_material("WindowWarm", srgb(1.00, 0.86, 0.48), roughness=0.18, emission=srgb(1.00, 0.78, 0.34), emission_strength=1.55),
        'glass_panoramic': make_material("GlassPanoramic", srgb(0.78, 0.88, 0.98), roughness=0.08, metallic=0.25),
        'interior_warm': make_material("InteriorWarm", srgb(0.86, 0.62, 0.36), roughness=0.72, emission=srgb(0.98, 0.66, 0.28), emission_strength=0.65),
        'sconce_glow': make_material("SconceGlow", srgb(1.00, 0.88, 0.56), roughness=0.18, emission=srgb(1.00, 0.76, 0.30), emission_strength=2.2),
        'lamp_glow': make_material("LampGlow", srgb(1.00, 0.95, 0.80), roughness=0.12, emission=srgb(1.00, 0.90, 0.64), emission_strength=2.6),
        'bulb_gold': make_material("BulbGold", srgb(1.00, 0.84, 0.34), roughness=0.15, emission=srgb(1.00, 0.80, 0.26), emission_strength=2.1),
        'bulb_red': make_material("BulbRed", srgb(1.00, 0.24, 0.26), roughness=0.15, emission=srgb(1.00, 0.20, 0.22), emission_strength=2.0),
        'bulb_green': make_material("BulbGreen", srgb(0.24, 0.95, 0.44), roughness=0.15, emission=srgb(0.20, 0.92, 0.40), emission_strength=2.0),
    }


# ---------------------------------------------------------------------------
# 1. Chalet_Courchevel (Photo 1: weathered wood, slate stone plinth, fretwork
#    balconies, copper gutters/downspouts, massive sculpted roof snowdrifts!)
# ---------------------------------------------------------------------------
def finish_lodge(root, M, crown, center, half_width, front):
    chimney_pots(root, *crown, M['stone_dark'], M['iron_dark'], M['clay'])
    for side in (-1, 1):
        x = center + side * half_width
        add_box(root, "Footing", (x, -1.1, front + 0.15), (0.86, 4.22, 0.94), M['stone_dark'])
        add_box(root, "Weathering", (x, 1.07, front + 0.15), (0.9, 0.25, 1.04), M['stone_base'])
        add_oval(root, "ButtressSnow", (x, 1.23, front + 0.22), (0.51, 0.17, 0.5),
                 M['snow_drift'], segs=8, rings=4)


def build_chalet_courchevel(M):
    r = make_empty("Chalet_Courchevel")
    # Deep alpine slate stone ground story + foundation plinth
    add_box(r, "StoneBase", (-0.8, -0.3, 0.0), (8.2, 6.6, 7.6), M['stone_slate'], bevel=0.05)
    # Stone corner quoins
    for sx in (-1.0, 1.0):
        for qy in (0.6, 1.45, 2.3):
            add_box(r, f"Quoin_{sx}_{qy}", (-0.8 + sx * 4.05, qy, 3.76), (0.52, 0.46, 0.42), M['stone_dark'], bevel=0.02)

    # Weathered horizontal timber main upper story
    add_box(r, "UpperWood", (-0.8, 4.7, 0.0), (8.4, 3.6, 7.8), M['wood_timber'], bevel=0.05)
    add_gable_triangle(r, "Gable", 8.4, 6.5, 2.4, 3.9, -3.9, M['wood_timber'])
    for tx in (-4.85, -0.8, 3.25):
        add_box(r, f"Post_{tx}", (tx, 4.7, 3.92), (0.34, 3.6, 0.28), M['timber_dark'], bevel=0.02)

    # Lower right timber wing (+X)
    add_box(r, "Wing", (4.5, 1.1, -0.2), (3.6, 4.6, 6.2), M['wood_timber'], bevel=0.04)
    add_box(r, "WingStone", (4.5, -1.6, -0.2), (3.8, 3.8, 6.4), M['stone_slate'], bevel=0.04)
    for tx in (3.0, 6.1):
        add_box(r, f"WPost_{tx}", (tx, 1.8, 2.92), (0.28, 3.6, 0.24), M['timber_dark'])

    # Carved dark-wood fretwork balcony wrapping front & side corner!
    add_carved_balcony(r, "BalcMain", -0.8, 3.05, 4.65, 8.6, 1.65, M['balcony_wood'], M['timber_dark'], snow_mat=M['snow_drift'])
    add_carved_balcony(r, "BalcWing", 4.6, 2.3, 3.3, 3.2, 1.2, M['balcony_wood'], M['timber_dark'], snow_mat=M['snow_drift'])

    # Massive sculpted overhanging pillowy snowdrifts on main roof + side wing roof!
    add_pillowy_snow_roof(r, "MainRoof", 8.4, 7.8, 6.4, 2.5, M['roof_slate'], M['snow_drift'],
                          x_center=-0.8, snow_thick=1.35, flare=1.06, icicle_mat=M['icicle'], rafter_mat=M['timber_dark'])
    add_pillowy_snow_roof(r, "WingRoof", 3.6, 6.2, 3.5, 1.2, M['roof_slate'], M['snow_drift'],
                          x_center=4.5, z_center=-0.2, snow_thick=1.1, flare=1.05, icicle_mat=M['icicle'])

    # Copper gutters & vertical downspouts along eaves (signature Courchevel detail!)
    for sx in (-5.8, 4.2):
        add_cyl(r, f"Gutter_{sx}", (sx, 6.38, 0.0), 0.11, 0.11, 9.2, M['copper_metal'], rot=(PI * 0.5, 0, 0), segs=10)
        add_cyl(r, f"Spout_{sx}", (sx, 3.2, 4.45), 0.075, 0.075, 6.4, M['copper_metal'], segs=8)

    # Tall vertical & wide timber-framed windows + warm sconces
    add_framed_window(r, "W_Top1", (-3.1, 4.75, 3.92), 1.9, 2.2, M['timber_dark'], M['window_warm'], 'z', 1.0)
    add_framed_window(r, "W_Top2", (0.7, 4.85, 3.92), 1.25, 2.45, M['timber_dark'], M['window_warm'], 'z', 1.0)
    add_framed_window(r, "W_Gr1", (-2.6, 1.45, 3.82), 1.65, 1.6, M['timber_dark'], M['window_warm'], 'z', 1.0, M['snow_drift'])
    add_framed_window(r, "W_Side1", (-5.02, 4.75, 1.4), 1.8, 2.0, M['timber_dark'], M['window_warm'], 'x', -1.0)
    add_framed_window(r, "W_Side2", (-5.02, 4.75, -1.6), 1.6, 2.0, M['timber_dark'], M['window_warm'], 'x', -1.0)
    add_box(r, "Door", (1.2, 1.35, 3.85), (1.35, 2.55, 0.22), M['timber_dark'], bevel=0.03)
    for sx in (-0.3, 2.1):
        add_oval(r, f"Sconce_{sx}", (sx, 4.9, 4.02), (0.14, 0.22, 0.14), M['sconce_glow'], segs=8, rings=5)

    # Stone chimney stack
    add_box(r, "Chimney", (-2.2, 8.2, -1.4), (1.15, 3.2, 1.15), M['stone_dark'], bevel=0.04)
    add_oval(r, "ChimSnow", (-2.2, 9.9, -1.4), (0.78, 0.30, 0.78), M['snow_drift'], segs=10, rings=5)

    finish_lodge(r, M, (-2.2, 9.9, -1.4), -0.8, 3.8, 3.8)
    merge_children_by_material(r)
    return r


# ---------------------------------------------------------------------------
# 2. Chalet_Fachwerk (Photo 2: cream stucco, dark timber X-braces, steep gable
#    with multicolored Christmas lights, twin-globe lamp & rustic log fence!)
# ---------------------------------------------------------------------------
def build_chalet_fachwerk(M):
    r = make_empty("Chalet_Fachwerk")
    w, d = 8.4, 7.6
    zf = d * 0.5
    # Low stone brick foundation plinth
    add_box(r, "Plinth", (0, -1.45, 0), (w + 0.4, 4.1, d + 0.4), M['stone_base'], bevel=0.05)
    # Warm cream stucco body & tall steep gable triangle
    add_box(r, "Walls", (0, 2.6, 0), (w, 4.2, d), M['stucco_cream'], bevel=0.04)
    add_gable_triangle(r, "GableTri", w, 4.7, 5.2, zf, -zf, M['stucco_cream'])

    # Full crisp dark-timber Fachwerk beam skeleton (posts, girders & diagonal X-braces!)
    for tx in (-w * 0.49, -2.0, 2.0, w * 0.49):
        add_box(r, f"FPost_{tx}", (tx, 2.6, zf + 0.04), (0.24, 4.2, 0.22), M['timber_dark'])
    for ty in (0.65, 2.65, 4.68, 6.75):
        span_w = w + 0.16 if ty <= 4.7 else w * 0.62
        add_box(r, f"FGird_{ty}", (0, ty, zf + 0.04), (span_w, 0.24, 0.22), M['timber_dark'])
    # Diagonal St. Andrew's X-braces on front corner bays & side walls
    for bx in (-3.1, 3.1):
        add_curve(r, f"X1_{bx}", [(bx - 0.95, 0.72, zf + 0.06, 0.10), (bx + 0.95, 2.58, zf + 0.06, 0.10)], M['timber_dark'], 2, 2)
        add_curve(r, f"X2_{bx}", [(bx + 0.95, 0.72, zf + 0.06, 0.10), (bx - 0.95, 2.58, zf + 0.06, 0.10)], M['timber_dark'], 2, 2)
    for sx in (-1.0, 1.0):
        px = sx * (w * 0.5 + 0.04)
        for tz in (-3.6, 0.0, 3.6):
            add_box(r, f"SP_{sx}_{tz}", (px, 2.6, tz), (0.22, 4.2, 0.24), M['timber_dark'])
        add_box(r, f"SG_{sx}", (px, 2.65, 0), (0.22, 0.24, d + 0.12), M['timber_dark'])
        add_curve(r, f"SX_{sx}", [(px, 0.75, -3.5, 0.10), (px, 2.55, -0.1, 0.10)], M['timber_dark'], 2, 2)

    # Steep dramatic Alpine A-gable roof + snow blanket + vibrant multicolored Christmas lights!
    add_pillowy_snow_roof(r, "SteepRoof", w, d, 4.5, 5.5, M['roof_slate'], M['snow_drift'],
                          snow_thick=0.82, flare=1.0, rafter_mat=M['timber_dark'])
    bulb_cycle = [M['bulb_red'], M['bulb_gold'], M['bulb_green']]
    for side in (-1.0, 1.0):
        for k in range(8):
            u = k / 7.0
            bx = side * (w * 0.5 + 0.72) * (1.0 - u)
            by = 4.48 + 5.52 * u
            add_oval(r, f"Xmas_{int(side)}_{k}", (bx, by, zf + 0.88), (0.12, 0.13, 0.12), bulb_cycle[k % 3], segs=8, rings=5)

    # Cozy peaked wooden front door porch canopy + warm lantern globe
    add_box(r, "Door", (0.0, 1.65, zf + 0.08), (1.35, 2.5, 0.20), M['timber_dark'], bevel=0.02)
    add_pillowy_snow_roof(r, "PorchRoof", 2.2, 1.6, 2.95, 0.72, M['roof_slate'], M['snow_drift'],
                          x_center=0.0, z_center=zf + 0.78, snow_thick=0.32, flare=1.0)
    add_oval(r, "PorchLamp", (1.15, 2.45, zf + 0.32), (0.18, 0.20, 0.18), M['lamp_glow'], segs=10, rings=6)

    # Recessed 2-story + attic mullioned glowing windows
    for wx in (-2.9, 2.9):
        add_framed_window(r, f"WF_Gr_{wx}", (wx, 1.75, zf + 0.04), 1.35, 1.5, M['timber_dark'], M['window_warm'], 'z', 1.0, M['snow_drift'])
    for wx in (-1.05, 1.05):
        add_framed_window(r, f"WF_Up_{wx}", (wx, 5.7, zf + 0.04), 1.25, 1.45, M['timber_dark'], M['window_warm'], 'z', 1.0, M['snow_drift'])
    add_framed_window(r, "WF_At", (0.0, 8.05, zf + 0.04), 1.15, 1.35, M['timber_dark'], M['window_warm'], 'z', 1.0)
    for sx in (-1.0, 1.0):
        add_framed_window(r, f"WF_Sd_{sx}", (sx * (w * 0.5 + 0.04), 1.85, 1.8), 1.3, 1.4, M['timber_dark'], M['window_warm'], 'x', sx, M['snow_drift'])

    # Signature Photo 2 Props: Twin-globe Victorian wrought-iron lamppost + rustic horizontal log fence!
    lx, lz = -3.85, zf + 2.15
    add_cyl(r, "LampPost", (lx, 2.1, lz), 0.16, 0.09, 4.3, M['iron_dark'], segs=10)
    add_box(r, "LampCross", (lx, 3.85, lz), (1.05, 0.10, 0.10), M['iron_dark'])
    for ls in (-0.48, 0.48):
        add_cyl(r, f"LBase_{ls}", (lx + ls, 4.02, lz), 0.12, 0.08, 0.28, M['iron_dark'], segs=8)
        add_oval(r, f"LGlobe_{ls}", (lx + ls, 4.35, lz), (0.24, 0.28, 0.24), M['lamp_glow'], segs=10, rings=6)
        add_cyl(r, f"LCap_{ls}", (lx + ls, 4.65, lz), 0.22, 0.04, 0.16, M['iron_dark'], segs=8)

    # Rustic wooden horizontal-rail fence framing front-left edge
    for fpx in (-4.8, -2.5, -0.2):
        add_cyl(r, f"FP_{fpx}", (fpx, 0.72, zf + 2.85), 0.13, 0.12, 1.5, M['wood_timber'], segs=8)
    for ry in (0.55, 1.15):
        add_box(r, f"FR_{ry}", (-2.5, ry, zf + 2.85), (4.9, 0.16, 0.14), M['wood_timber'], bevel=0.02)

    # Brick chimney
    add_box(r, "Chimney", (2.1, 8.8, -1.5), (1.15, 3.6, 1.15), M['stone_base'], bevel=0.04)
    add_oval(r, "ChimSn", (2.1, 10.7, -1.5), (0.76, 0.28, 0.76), M['snow_drift'], segs=10, rings=5)

    finish_lodge(r, M, (2.1, 10.7, -1.5), 0, 4.0, 3.8)
    merge_children_by_material(r)
    return r


# ---------------------------------------------------------------------------
# 3. Chalet_Panoramic (Photo 3: modern cliffside glass chalet, 3 cantilevered
#    terraces with transparent glass rails, warm lit visible interior!)
# ---------------------------------------------------------------------------
def build_chalet_panoramic(M):
    r = make_empty("Chalet_Panoramic")
    # Stepped dark architectural slate/concrete terraced foundation plunging into hillside
    add_box(r, "FoundBase", (0.0, -1.8, -0.4), (11.4, 4.6, 8.2), M['stone_dark'], bevel=0.05)

    # 3 cantilevered horizontal terrace slabs with sleek glass balustrades & warm cove LED strips
    tiers = [
        (0.4, 11.4, 8.8, 0.2),
        (3.8, 10.8, 8.0, -0.3),
        (7.1, 9.6, 6.8, -0.6),
    ]
    for ti, (ty, tw, td, tz) in enumerate(tiers):
        add_box(r, f"Slab_{ti}", (0.0, ty, tz), (tw, 0.36, td), M['stone_dark'], bevel=0.03)
        add_box(r, f"Soffit_{ti}", (0.0, ty - 0.19, tz), (tw - 0.12, 0.08, td - 0.12), M['wood_timber'])
        # Warm under-terrace LED cove strip
        add_box(r, f"Led_{ti}", (0.0, ty - 0.22, tz + td * 0.45), (tw - 0.8, 0.07, 0.12), M['sconce_glow'])
        if ti < 2:
            # Sleek transparent glass terrace balustrade + brushed steel handrail
            rz = tz + td * 0.5 - 0.12
            add_box(r, f"GlassRail_{ti}", (0.0, ty + 0.72, rz), (tw - 0.3, 1.05, 0.08), M['glass_panoramic'])
            add_box(r, f"TopRail_{ti}", (0.0, ty + 1.26, rz), (tw - 0.2, 0.08, 0.12), M['iron_dark'])
            for sx in (-1.0, 1.0):
                add_box(r, f"GRailS_{ti}_{sx}", (sx * (tw * 0.5 - 0.12), ty + 0.72, tz), (0.08, 1.05, td - 0.2), M['glass_panoramic'])
                add_box(r, f"TRailS_{ti}_{sx}", (sx * (tw * 0.5 - 0.12), ty + 1.26, tz), (0.12, 0.08, td - 0.1), M['iron_dark'])

    # Warm glowing modeled interiors right behind the huge panoramic glass walls!
    for li, (ly, lw, ld, lz) in enumerate(((2.1, 8.8, 5.4, -1.2), (5.45, 8.2, 4.8, -1.5))):
        # Back & side warm lit cedar interior walls + floor glow
        add_box(r, f"IntBack_{li}", (0.0, ly, lz - ld * 0.5), (lw, 3.1, 0.32), M['interior_warm'])
        add_box(r, f"IntLeft_{li}", (-lw * 0.5, ly, lz), (0.32, 3.1, ld), M['interior_warm'])
        add_box(r, f"IntRight_{li}", (lw * 0.5, ly, lz), (0.32, 3.1, ld), M['interior_warm'])
        add_box(r, f"IntFloor_{li}", (0.0, ly - 1.48, lz), (lw, 0.14, ld), M['wood_timber'])
        # Warm glowing fireplace hearth feature + modern lounge sofa silhouette
        add_box(r, f"Hearth_{li}", (-2.2, ly - 0.7, lz - ld * 0.42), (1.8, 1.1, 0.45), M['sconce_glow'])
        add_box(r, f"Sofa_{li}", (1.6, ly - 1.05, lz + 0.4), (3.1, 0.75, 1.15), M['balcony_wood'], bevel=0.06)
        add_box(r, f"SofaB_{li}", (1.6, ly - 0.65, lz - 0.05), (3.1, 0.55, 0.28), M['balcony_wood'], bevel=0.04)

        # Floor-to-ceiling black steel-framed panoramic glass wall!
        gz = lz + ld * 0.5
        add_box(r, f"PanGlass_{li}", (0.0, ly, gz), (lw - 0.2, 3.0, 0.10), M['glass_panoramic'])
        for mx in (-lw * 0.48, -lw * 0.18, lw * 0.18, lw * 0.48):
            add_box(r, f"PanMul_{li}_{mx:.1f}", (mx, ly, gz), (0.16, 3.15, 0.22), M['iron_dark'])
        # Side panoramic glass panels
        for sx in (-1.0, 1.0):
            add_box(r, f"PanSide_{li}_{sx}", (sx * (lw * 0.5 + 0.02), ly, lz + 1.2), (0.10, 3.0, ld * 0.55), M['glass_panoramic'])

    # Sweeping modern low-pitch cantilevered timber-soffit roof + thick snug sculpted snow cap!
    add_box(r, "ModernRoofDeck", (0.0, 7.65, -0.5), (10.8, 0.42, 7.8), M['roof_slate'], bevel=0.04, rot=(0.0, 0.0, -0.09))
    add_box(r, "ModernSoffit", (0.0, 7.36, -0.5), (10.6, 0.14, 7.6), M['wood_timber'], rot=(0.0, 0.0, -0.09))
    add_box(r, "ModernSnow", (0.0, 8.05, -0.5), (10.6, 0.56, 7.6), M['snow_drift'], bevel=0.22, rot=(0.0, 0.0, -0.09), smooth=True)

    # Sleek modern dark-metal chimney flue
    add_box(r, "Chimney", (-3.2, 9.1, -2.0), (1.05, 3.0, 1.05), M['stone_dark'], bevel=0.03)
    add_box(r, "ChimCap", (-3.2, 10.65, -2.0), (1.05, 0.16, 1.05), M['iron_dark'])

    finish_lodge(r, M, (-3.2, 10.8, -2.0), 0, 5.3, 3.7)
    merge_children_by_material(r)
    return r


# ---------------------------------------------------------------------------
# 4. Chalet_Savoyard (Photo 4: twilight multi-gable Savoyard chalet, huge
#    overhanging snowdrift blankets, evergreen garlands + golden lights!)
# ---------------------------------------------------------------------------
def build_chalet_savoyard(M):
    r = make_empty("Chalet_Savoyard")
    # Heavy stone ground floor & deep foundation plinth
    add_box(r, "StoneBase", (0.0, -0.4, 0.0), (10.6, 6.2, 7.8), M['stone_slate'], bevel=0.05)
    # Warm honey weathered timber upper floor + projecting left gable wing
    add_box(r, "MainWood", (0.2, 4.4, -0.1), (10.4, 3.8, 7.6), M['wood_timber'], bevel=0.05)
    add_box(r, "LeftWing", (-2.6, 4.2, 1.1), (4.6, 3.6, 4.4), M['wood_timber'], bevel=0.04)
    add_gable_triangle(r, "MainGab", 10.4, 6.3, 2.7, 3.7, -3.9, M['wood_timber'])
    add_gable_triangle(r, "LeftGab", 4.6, 6.0, 1.85, 3.3, -1.1, M['wood_timber'])

    # Cozy projecting covered entry porch gable on front-left ground level with arched timber door & warm sconce!
    add_box(r, "EntryBase", (-3.2, 1.2, 4.4), (2.9, 2.6, 2.2), M['stone_slate'], bevel=0.04)
    add_box(r, "EntryDoorFr", (-3.2, 1.15, 5.52), (1.55, 2.2, 0.22), M['timber_dark'], bevel=0.03)
    add_box(r, "EntryDoorGl", (-3.2, 1.48, 5.60), (0.85, 0.95, 0.12), M['window_warm'], bevel=0.01)
    add_oval(r, "EntrySconce", (-2.15, 1.85, 5.60), (0.14, 0.20, 0.14), M['sconce_glow'], segs=8, rings=5)
    add_pillowy_snow_roof(r, "EntryRoof", 3.0, 2.2, 2.55, 1.15, M['roof_slate'], M['snow_drift'],
                          x_center=-3.2, z_center=4.4, snow_thick=0.68, flare=1.05, icicle_mat=M['icicle'])

    # Huge rounded overhanging pillowy snowdrifts blanketing BOTH upper roof tiers!
    add_pillowy_snow_roof(r, "MainRoof", 10.4, 7.8, 6.2, 2.8, M['roof_slate'], M['snow_drift'],
                          x_center=0.2, z_center=-0.1, snow_thick=1.65, flare=1.06, icicle_mat=M['icicle'], rafter_mat=M['timber_dark'])

    # Carved wooden balconies on TWO stepped levels draped with snow-dusted evergreen garlands & warm golden fairy bulbs!
    add_carved_balcony(r, "BalcLow", 1.8, 2.75, 4.45, 6.6, 1.45, M['wood_timber'], M['timber_dark'],
                       garland_mat=M['pine_garland'], bulb_mat=M['bulb_gold'], snow_mat=M['snow_drift'])
    add_carved_balcony(r, "BalcHigh", -2.6, 3.65, 3.85, 4.8, 1.25, M['wood_timber'], M['timber_dark'],
                       garland_mat=M['pine_garland'], bulb_mat=M['bulb_gold'], snow_mat=M['snow_drift'])

    # Wide multi-pane warm glowing windows tucked under deep snowy eaves
    for wx in (-2.6, 0.8, 3.4):
        add_framed_window(r, f"WS_U_{wx}", (wx, 4.55, 3.72 if wx > -1.0 else 3.32), 1.85, 1.9, M['timber_dark'], M['window_warm'], 'z', 1.0)
    add_framed_window(r, "WS_Gr1", (0.8, 1.5, 3.92), 2.1, 1.6, M['timber_dark'], M['window_warm'], 'z', 1.0)
    add_framed_window(r, "WS_Gr2", (3.6, 1.5, 3.92), 1.6, 1.6, M['timber_dark'], M['window_warm'], 'z', 1.0)
    for sx in (-1.0, 1.0):
        add_framed_window(r, f"WS_Sd_{sx}", (sx * 5.42, 4.55, 0.2), 1.8, 1.9, M['timber_dark'], M['window_warm'], 'x', sx)
    for sx in (-1.1, 2.2, 4.6):
        add_oval(r, f"SwSconce_{sx}", (sx, 4.9, 3.92), (0.14, 0.22, 0.14), M['sconce_glow'], segs=8, rings=5)

    # Heavy alpine stone chimney
    add_box(r, "Chimney", (1.2, 8.8, -1.6), (1.35, 3.6, 1.35), M['stone_dark'], bevel=0.05)
    add_oval(r, "ChimSnow", (1.2, 10.7, -1.6), (0.88, 0.32, 0.88), M['snow_drift'], segs=10, rings=5)

    finish_lodge(r, M, (1.2, 10.7, -1.6), 0, 4.97, 3.9)
    merge_children_by_material(r)
    return r


# ---------------------------------------------------------------------------
# 5. Village_BellTower (Golden Valley centerpiece with bronze bell, 4 clock
#    dials, corner stone quoins & flared shingled spire!)
# ---------------------------------------------------------------------------
def build_village_bell_tower(M):
    r = make_empty("Village_BellTower")
    # Tall ashlar-stone shaft with deep hillside foundation
    add_box(r, "Shaft", (0.0, 6.2, 0.0), (5.0, 19.6, 5.0), M['stone_base'], bevel=0.06)
    for q in range(8):
        qy = 0.8 + q * 2.0
        for sx in (-1.0, 1.0):
            for sz in (-1.0, 1.0):
                add_box(r, f"Q_{q}_{sx}_{sz}", (sx * 2.52, qy, sz * 2.52), (0.58, 0.65, 0.58), M['stone_dark'], bevel=0.03)
    for cy in (4.5, 10.5, 15.6):
        add_box(r, f"Belt_{cy}", (0.0, cy, 0.0), (5.55, 0.45, 5.55), M['stone_dark'], bevel=0.03)
        add_box(r, f"BeltSn_{cy}", (0.0, cy + 0.30, 0.0), (5.6, 0.16, 5.6), M['snow_drift'], bevel=0.02)

    # 4 glowing gold-rimmed clock dials with forged hands
    for ang in (0.0, PI * 0.5, PI, -PI * 0.5):
        cx, cz = 2.56 * math.sin(ang), 2.56 * math.cos(ang)
        add_cyl(r, f"ClkRim_{ang:.1f}", (cx, 12.2, cz), 1.32, 1.32, 0.28, M['copper_metal'], rot=(PI * 0.5, ang, 0), segs=16)
        add_cyl(r, f"ClkFace_{ang:.1f}", (2.64 * math.sin(ang), 12.2, 2.64 * math.cos(ang)), 1.08, 1.08, 0.18, M['window_warm'], rot=(PI * 0.5, ang, 0), segs=16)
        hx, hz = 2.75 * math.sin(ang), 2.75 * math.cos(ang)
        add_box(r, f"ClkH1_{ang:.1f}", (hx, 12.52, hz), (0.11, 0.78, 0.08), M['iron_dark'], rot=(0, ang, 0))
        add_box(r, f"ClkH2_{ang:.1f}", (hx + 0.28 * math.cos(ang), 12.2, hz - 0.28 * math.sin(ang)), (0.62, 0.11, 0.08), M['iron_dark'], rot=(0, ang, 0))

        for hour in range(12):
            theta = TAU * hour / 12
            dx = math.sin(theta) * 0.91
            add_oval(r, "HourStud", (hx + dx * math.cos(ang), 12.2 + math.cos(theta) * 0.91,
                     hz - dx * math.sin(ang)), (0.065, 0.072, 0.065), M['iron_dark'], segs=5, rings=3)
        for side in (-1, 1):
            add_curve(r, "BelfryArch", [
                (dx * side * math.cos(ang) + 1.86 * math.sin(ang), height,
                 1.86 * math.cos(ang) - dx * side * math.sin(ang), 0.16)
                for dx, height in ((1.63, 17.12), (1.39, 18.21), (0, 19.35))
            ], M['stone_dark'], bevel_res=1, curve_res=2)

    # Open belfry lantern stage housing a sculpted 3D bronze bell!
    for sx in (-1.85, 1.85):
        for sz in (-1.85, 1.85):
            add_box(r, f"BP_{sx}_{sz}", (sx, 17.6, sz), (0.72, 3.6, 0.72), M['stone_dark'], bevel=0.03)
    add_lathe(r, "BronzeBell", [(0.82, 16.5), (0.64, 17.1), (0.48, 17.85), (0.28, 18.25)], M['copper_metal'], segs=12)
    add_box(r, "BelfryCrown", (0.0, 19.6, 0.0), (5.4, 0.65, 5.4), M['stone_dark'], bevel=0.04)

    # Flared octagonal shingled steeple + snow ridges + golden finial!
    add_lathe(r, "Spire", [(3.5, 19.8), (2.5, 22.0), (1.45, 25.0), (0.62, 27.6), (0.10, 29.4)], M['roof_slate'], segs=8)
    add_lathe(r, "SpireSnow", [(3.05, 21.1), (1.95, 23.8), (0.95, 26.6), (0.22, 28.8)], M['snow_drift'], segs=8)
    add_cyl(r, "FinPole", (0.0, 30.2, 0.0), 0.10, 0.06, 1.8, M['copper_metal'], segs=8)
    add_oval(r, "FinOrb", (0.0, 31.2, 0.0), (0.38, 0.42, 0.38), M['bulb_gold'], segs=10, rings=6)

    merge_children_by_material(r)
    return r


def _fill_color_attr(mesh, rgba=(1.0, 1.0, 1.0, 1.0)):
    attr = mesh.color_attributes.get("Color")
    if attr is None:
        attr = mesh.color_attributes.new(name="Color", type='BYTE_COLOR', domain='CORNER')
    mesh.color_attributes.active_color = attr
    mesh.color_attributes.active_color_index = list(mesh.color_attributes).index(attr)
    attr.data.foreach_set("color", list(rgba) * len(attr.data))
    return attr


def bake_chalets_vertex_ao():
    """Bake raytraced Cycles Ambient Occlusion into vertex Color attribute per chalet."""
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 16
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.04
    scene.cycles.max_bounces = 1
    scene.cycles.use_denoising = False
    scene.render.bake.target = 'VERTEX_COLORS'
    scene.render.bake.use_clear = True

    ao_mat = bpy.data.materials.new(name="__TempChaletAOBake__")
    ao_mat.use_nodes = True
    nt = ao_mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    emit = nt.nodes.new("ShaderNodeEmission")
    ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
    ao.samples = 16
    ao.inputs["Distance"].default_value = 2.4
    nt.links.new(ao.outputs["AO"], emit.inputs["Color"])
    nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])

    skip_tokens = ("windowwarm", "glass", "glow", "bulb")
    all_meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    orig_mats = {}
    hidden = []
    targets = []

    for obj in all_meshes:
        name_low = obj.name.lower()
        mat_names = " ".join((m.name.lower() for m in obj.data.materials if m))
        _fill_color_attr(obj.data, (1.0, 1.0, 1.0, 1.0))
        if any(tok in name_low or tok in mat_names for tok in skip_tokens):
            hidden.append((obj, obj.hide_render))
            obj.hide_render = True
            continue
        orig_mats[obj] = list(obj.data.materials)
        obj.data.materials.clear()
        obj.data.materials.append(ao_mat)
        targets.append(obj)

    # Bake each chalet root separately so neighboring templates at origin never occlude each other
    roots = [o for o in bpy.data.objects if o.parent is None and o.type == 'EMPTY']
    for r in roots:
        bpy.ops.object.select_all(action='DESELECT')
        r_meshes = [o for o in targets if o.parent == r or o.parent in r.children_recursive]
        if not r_meshes:
            continue
        # Temporarily hide other chalet templates at origin
        temp_hidden = []
        for other in targets:
            if other not in r_meshes:
                temp_hidden.append((other, other.hide_render))
                other.hide_render = True
        for o in r_meshes:
            o.select_set(True)
        bpy.context.view_layer.objects.active = r_meshes[0]
        bpy.ops.object.bake(type='EMIT', target='VERTEX_COLORS')
        for other, prev in temp_hidden:
            other.hide_render = prev

        # Remap baked linear AO into warm architectural bounce [0.50..1.00]
        for o in r_meshes:
            attr = o.data.color_attributes.get("Color")
            if attr is None:
                continue
            buf = [0.0] * (len(attr.data) * 4)
            attr.data.foreach_get("color", buf)
            for i in range(0, len(buf), 4):
                v = max(0.0, min(1.0, buf[i]))
                buf[i] = 0.50 + 0.50 * v
                buf[i + 1] = 0.48 + 0.52 * v
                buf[i + 2] = 0.46 + 0.54 * v
                buf[i + 3] = 1.0
            attr.data.foreach_set("color", buf)

    # Restore original materials & visibility cleanly
    for obj, mats in orig_mats.items():
        obj.data.materials.clear()
        for m in mats:
            obj.data.materials.append(m)
    for obj, prev in hidden:
        obj.hide_render = prev
    bpy.data.materials.remove(ao_mat, do_unlink=True)
    bpy.ops.object.select_all(action='DESELECT')
    print(f"[AO BAKE] Baked warm Cycles vertex AO on {len(targets)} chalet meshes ({len(roots)} templates)")


def main():
    clear_scene()
    M = make_materials()

    build_chalet_courchevel(M)
    build_chalet_fachwerk(M)
    build_chalet_panoramic(M)
    build_chalet_savoyard(M)
    build_village_bell_tower(M)

    bake_chalets_vertex_ao()

    out_path = os.path.abspath(
        os.path.join(os.path.dirname(__file__), "..", "..", "public", "assets", "alpine_chalets.glb")
    )
    ensure_dir(out_path)
    export_glb(out_path, export_vertex_color='ACTIVE')


if __name__ == "__main__":
    main()

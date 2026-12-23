"""Build 6 charming stylized Alpine wildlife animals (public/assets/wildlife.glb).

Coordinate convention:
- Ground-aligned at Z=0 in Blender (= Y=0 in glTF).
- Forward axis: facing Blender -Y (= glTF +Z), matching rudolf.glb and Three.js Object3D.lookAt().

Named roots inside public/assets/wildlife.glb:
1. Spectator_Deer      (~1.45m tall) — Friendly wild Alpine deer with branched antlers, winter scarf, and separate Deer_Head empty for head-tracking animation
2. Spectator_Squirrel  (~0.52m tall) — Plump russet-orange red squirrel on a snow-dusted pine stump clutching a pinecone, huge fluffy S-curved tail
3. Spectator_Fox       (~0.72m tall) — Charming sitting Alpine red fox with white chest/cheeks, dark socks/ear tips, and big white-tipped bushy tail
4. Spectator_Hare      (~0.55m tall) — Fluffy snow-white Alpine mountain hare perched upright with dark-tipped long ears, pink nose, and round cotton tail
5. Courtyard_Sheep     (~0.88m tall) — Plump fairytale winter sheep with fluffy cloud cream wool, dark-chocolate face, rosy cheeks, festive red-white elf hat, and Sheep_Head empty
6. Courtyard_Deer      (~1.48m tall) — Fairytale snowy-alpine reindeer with warm fawn coat, snowy white chest & tail tuft, golden neck bell + crimson ribbon, red-green-white New Year elf hat between antlers, and Deer_Head empty
"""

import json
import math
import struct
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler

from common import (
    clear_scene,
    make_material,
    make_empty,
    create_ellipsoid,
    create_tapered_cylinder,
    create_capsule,
    create_tapered_curve_tube,
    set_smooth,
    assign_material,
    link_obj,
    export_glb,
)


def _bake_and_merge_children_by_material(parent_obj: bpy.types.Object) -> None:
    """Apply modifiers and join direct MESH children of `parent_obj` sharing the same material.

    Non-mesh children (like `Deer_Head`) are preserved intact; call this on them separately
    if you also want their internal parts merged by material.
    """
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()

    groups: dict[str, list[bpy.types.Object]] = {}
    for child in list(parent_obj.children):
        if child.type != "MESH" or not child.data or not child.data.materials:
            continue
        # Bake modifiers into a clean static mesh while preserving local transform & parent
        if child.modifiers:
            eval_obj = child.evaluated_get(depsgraph)
            baked_mesh = bpy.data.meshes.new_from_object(eval_obj)
            old_mesh = child.data
            child.modifiers.clear()
            child.data = baked_mesh
            if old_mesh.users == 0:
                bpy.data.meshes.remove(old_mesh)
        mat_name = child.data.materials[0].name
        groups.setdefault(mat_name, []).append(child)

    for mat_name, objs in groups.items():
        if len(objs) == 1:
            objs[0].name = f"{parent_obj.name}_{mat_name}"
            continue
        bpy.ops.object.select_all(action="DESELECT")
        for o in objs:
            o.select_set(True)
        bpy.context.view_layer.objects.active = objs[0]
        bpy.ops.object.join()
        joined = bpy.context.view_layer.objects.active
        joined.name = f"{parent_obj.name}_{mat_name}"


def _create_limb_segment(
    name: str,
    p0: tuple[float, float, float],
    r0: float,
    p1: tuple[float, float, float],
    r1: float,
    mat: bpy.types.Material,
    parent: bpy.types.Object,
    segments: int = 12,
    rings: int = 6,
) -> bpy.types.Object:
    """Create a smooth tapered capsule connecting p0 to p1 in parent-local space."""
    v0 = Vector(p0)
    v1 = Vector(p1)
    diff = v1 - v0
    length = max(1e-4, diff.length)
    mid = (v0 + v1) * 0.5
    quat = Vector((0.0, 0.0, 1.0)).rotation_difference(diff.normalized())
    return create_capsule(
        name,
        radius_bottom=r0,
        radius_top=r1,
        length=length,
        location=(mid.x, mid.y, mid.z),
        rotation=tuple(quat.to_euler()),
        mat=mat,
        parent=parent,
        segments=segments,
        rings=rings,
    )


def _create_pointed_ear(
    name: str,
    width: float,
    thickness: float,
    height: float,
    location: tuple[float, float, float],
    rotation: tuple[float, float, float],
    mat: bpy.types.Material,
    parent: bpy.types.Object,
    cup_forward: float = 0.015,
    tip_sharpness: float = 0.14,
    z_start_frac: float = 0.0,
    z_end_frac: float = 1.0,
    radius_inflate: float = 1.0,
) -> bpy.types.Object:
    """Create a stylized organic animal ear (or partial upper-tip sleeve) extending along +Z with cupped front (-Y)."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()

    seg_u = 14
    rings_v = 7
    grid = []
    for iv in range(rings_v):
        frac = iv / (rings_v - 1)
        t = z_start_frac + frac * (z_end_frac - z_start_frac)
        # Leaf / triangular-rounded ear profile
        w_prof = math.sin(t * math.pi * 0.86 + 0.18) * ((1.0 - t) ** 0.35)
        w = width * max(tip_sharpness, w_prof) * radius_inflate
        th = thickness * max(0.22, (1.0 - t * 0.72)) * radius_inflate
        z = t * height
        ring = []
        for iu in range(seg_u):
            ang = math.tau * iu / seg_u
            cx = math.cos(ang)
            sy = math.sin(ang)
            x = cx * w
            # Cup slightly backward on front face (sy < 0 -> -Y is front)
            cup = cup_forward * (1.0 - abs(cx)) * math.sin(t * math.pi) if sy < 0 else 0.0
            y = sy * th + cup
            ring.append(bm.verts.new((x, y, z)))
        grid.append(ring)

    for iv in range(rings_v - 1):
        for iu in range(seg_u):
            iu_next = (iu + 1) % seg_u
            bm.faces.new((grid[iv][iu], grid[iv][iu_next], grid[iv + 1][iu_next], grid[iv + 1][iu]))

    bot_c = bm.verts.new((0.0, 0.0, z_start_frac * height - 0.002))
    top_c = bm.verts.new((0.0, 0.0, z_end_frac * height + (0.005 if z_end_frac >= 0.99 else 0.0)))
    for iu in range(seg_u):
        iu_next = (iu + 1) % seg_u
        bm.faces.new((grid[0][iu_next], grid[0][iu], bot_c))
        bm.faces.new((grid[-1][iu], grid[-1][iu_next], top_c))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    obj.rotation_euler = rotation
    link_obj(obj, parent)
    set_smooth(obj, True)
    assign_material(obj, mat)
    return obj


def _add_expressive_eye(
    prefix: str,
    pos: tuple[float, float, float],
    radius: float,
    look_dir: tuple[float, float, float],
    mat_eye: bpy.types.Material,
    mat_shine: bpy.types.Material,
    parent: bpy.types.Object,
) -> None:
    """Add a glossy dark eye with a crisp storybook specular catchlight dot."""
    v_pos = Vector(pos)
    v_dir = Vector(look_dir).normalized()
    up = Vector((0.0, 0.0, 1.0))
    right = v_dir.cross(up)
    if right.length < 1e-4:
        right = Vector((1.0, 0.0, 0.0))
    else:
        right.normalize()
    up_ortho = right.cross(v_dir).normalized()

    create_ellipsoid(
        f"{prefix}_Ball",
        radii=(radius, radius, radius * 1.06),
        location=(v_pos.x, v_pos.y, v_pos.z),
        mat=mat_eye,
        parent=parent,
        segments=14,
        rings=10,
        subsurf=0,
    )
    # Catchlight perched cleanly on upper-front-outer surface of the eye
    shine_pos = v_pos + v_dir * (radius * 0.88) + up_ortho * (radius * 0.34) + right * (radius * 0.20)
    create_ellipsoid(
        f"{prefix}_Shine",
        radii=(radius * 0.28, radius * 0.28, radius * 0.28),
        location=(shine_pos.x, shine_pos.y, shine_pos.z),
        mat=mat_shine,
        parent=parent,
        segments=8,
        rings=6,
        subsurf=0,
    )


def _ground_root_to_zero(root: bpy.types.Object) -> float:
    """Shift all direct children of `root` in Z so lowest vertex sits cleanly at Z=0.0."""
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    min_z = float("inf")

    def visit(obj: bpy.types.Object):
        nonlocal min_z
        if obj.type == "MESH" and obj.data:
            eval_obj = obj.evaluated_get(depsgraph)
            mesh = eval_obj.to_mesh()
            mw = eval_obj.matrix_world
            for v in mesh.vertices:
                wz = (mw @ v.co).z
                if wz < min_z:
                    min_z = wz
            eval_obj.to_mesh_clear()
        for ch in obj.children:
            visit(ch)

    visit(root)
    if math.isfinite(min_z) and abs(min_z) > 1e-4:
        for ch in root.children:
            ch.location.z -= min_z
    return min_z


# ---------------------------------------------------------------------------
# 1. Spectator_Deer (~1.45m tall)
# ---------------------------------------------------------------------------

def _build_spectator_deer(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    root = make_empty("Spectator_Deer", (0.0, 0.0, 0.0))

    mat_coat = mats["deer_coat"]
    mat_cream = mats["cream"]
    mat_hoof = mats["hoof"]
    mat_antler = mats["antler"]
    mat_eye = mats["eye"]
    mat_shine = mats["eye_shine"]
    mat_nose = mats["nose"]
    mat_ear_in = mats["ear_inner"]
    mat_scarf_red = mats["scarf_red"]
    mat_scarf_green = mats["scarf_green"]
    mat_scarf_cream = mats["scarf_cream"]

    # --- Torso (seamless sculpted storybook Alpine deer body) ---
    body_pts = [
        (0.0, -0.30, 0.755, 0.120),
        (0.0, -0.18, 0.735, 0.172),
        (0.0, 0.02, 0.715, 0.176),
        (0.0, 0.22, 0.732, 0.174),
        (0.0, 0.35, 0.745, 0.125),
    ]
    torso_obj = create_tapered_curve_tube(
        "Deer_TorsoMain", body_pts, mat=mat_coat, parent=root, bevel_res=8, curve_res=12
    )
    # Softly cap front & back smoothly with rounded chest & rump
    create_ellipsoid(
        "Deer_Chest",
        radii=(0.155, 0.155, 0.168),
        location=(0.0, -0.23, 0.750),
        mat=mat_coat,
        parent=root,
        segments=16,
        rings=12,
        subsurf=0,
    )
    create_ellipsoid(
        "Deer_Rump",
        radii=(0.160, 0.160, 0.166),
        location=(0.0, 0.27, 0.738),
        mat=mat_coat,
        parent=root,
        segments=16,
        rings=12,
        subsurf=0,
    )
    # Cream chest bib & warm cream belly sweep
    create_ellipsoid(
        "Deer_CreamChest",
        radii=(0.122, 0.135, 0.152),
        location=(0.0, -0.265, 0.728),
        rotation=(math.radians(14.0), 0.0, 0.0),
        mat=mat_cream,
        parent=root,
        segments=14,
        rings=10,
        subsurf=0,
    )
    create_ellipsoid(
        "Deer_CreamBelly",
        radii=(0.130, 0.26, 0.108),
        location=(0.0, 0.02, 0.622),
        mat=mat_cream,
        parent=root,
        segments=14,
        rings=10,
        subsurf=0,
    )

    # Perky little deer tail (chestnut top + fluffy cream underside)
    create_ellipsoid(
        "Deer_TailTop",
        radii=(0.044, 0.088, 0.048),
        location=(0.0, 0.415, 0.815),
        rotation=(math.radians(38.0), 0.0, 0.0),
        mat=mat_coat,
        parent=root,
        segments=12,
        rings=8,
        subsurf=0,
    )
    create_ellipsoid(
        "Deer_TailCream",
        radii=(0.046, 0.075, 0.048),
        location=(0.0, 0.405, 0.785),
        rotation=(math.radians(38.0), 0.0, 0.0),
        mat=mat_cream,
        parent=root,
        segments=12,
        rings=8,
        subsurf=0,
    )

    # --- Four slender legs with seamless joints & crisp hooves grounded at Z=0 ---
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        # Front leg (continuous organic tapered curve from shoulder to hoof!)
        fx = side * 0.105
        fy_top = -0.21
        fy_knee = -0.222 + (0.012 if side > 0 else -0.012)
        fy_ankle = -0.218 + (0.014 if side > 0 else -0.014)

        fl_pts = [
            (fx * 1.02, fy_top, 0.72, 0.062),
            (fx * 0.99, (fy_top + fy_knee) * 0.5, 0.54, 0.044),
            (fx * 0.96, fy_knee, 0.37, 0.034),
            (fx * 0.95, fy_ankle, 0.20, 0.028),
            (fx * 0.94, fy_ankle, 0.055, 0.025),
        ]
        create_tapered_curve_tube(
            f"Deer_FL_{tag}", fl_pts, mat=mat_coat, parent=root, bevel_res=5, curve_res=8
        )
        create_tapered_cylinder(
            f"Deer_FL_Hoof_{tag}",
            r_bottom=0.033,
            r_top=0.026,
            height=0.062,
            location=(fx * 0.94, fy_ankle - 0.005, 0.031),
            segments=12,
            bevel=0.004,
            mat=mat_hoof,
            parent=root,
        )

        # Hind leg (continuous organic tapered curve from hip through hock to hoof!)
        hx = side * 0.112
        hy_hip = 0.235
        hy_hock = 0.312 + (-0.012 if side > 0 else 0.012)
        hy_ankle = 0.285 + (-0.014 if side > 0 else 0.014)

        hl_pts = [
            (hx * 1.02, hy_hip, 0.72, 0.072),
            (hx * 1.00, 0.285, 0.55, 0.052),
            (hx * 0.98, hy_hock, 0.39, 0.036),
            (hx * 0.96, 0.296, 0.22, 0.029),
            (hx * 0.95, hy_ankle, 0.055, 0.026),
        ]
        create_tapered_curve_tube(
            f"Deer_HL_{tag}", hl_pts, mat=mat_coat, parent=root, bevel_res=5, curve_res=8
        )
        create_tapered_cylinder(
            f"Deer_HL_Hoof_{tag}",
            r_bottom=0.034,
            r_top=0.027,
            height=0.062,
            location=(hx * 0.95, hy_ankle - 0.005, 0.031),
            segments=12,
            bevel=0.004,
            mat=mat_hoof,
            parent=root,
        )

    # --- Graceful curved neck ---
    neck_pts = [
        (0.0, -0.22, 0.76, 0.115),
        (0.0, -0.275, 0.89, 0.088),
        (0.0, -0.315, 1.01, 0.072),
    ]
    create_tapered_curve_tube("Deer_Neck", neck_pts, mat=mat_coat, parent=root, bevel_res=6, curve_res=8)
    # Soft cream throat patch on front of neck
    create_ellipsoid(
        "Deer_NeckCream",
        radii=(0.062, 0.055, 0.11),
        location=(0.0, -0.315, 0.90),
        rotation=(math.radians(16.0), 0.0, 0.0),
        mat=mat_cream,
        parent=root,
        segments=12,
        rings=8,
        subsurf=0,
    )

    # --- Tiny festive Alpine winter scarf around neck (blends with Rudolf's world!) ---
    scarf_rings = [
        (0.845, 0.104, 0.032, mat_scarf_red),
        (0.875, 0.098, 0.030, mat_scarf_green),
        (0.903, 0.093, 0.028, mat_scarf_red),
    ]
    for si, (sz, srad, sthick, smat) in enumerate(scarf_rings):
        pts = []
        n_seg = 16
        for k in range(n_seg + 1):
            ang = math.tau * k / n_seg
            wob = 1.0 + 0.04 * math.sin(ang * 3.0 + si)
            px = math.cos(ang) * srad * wob
            py = -0.268 + math.sin(ang) * srad * 1.06 * wob
            pz = sz + 0.012 * math.sin(ang)
            pts.append((px, py, pz, sthick))
        create_tapered_curve_tube(f"Deer_ScarfWrap_{si}", pts, mat=smat, parent=root, bevel_res=4, curve_res=4, fill_caps=False)

    # Cozy fluttering scarf tail draped down left-front shoulder
    tail_pts = [
        (0.078, -0.315, 0.865, 0.030),
        (0.115, -0.350, 0.785, 0.032),
        (0.130, -0.365, 0.695, 0.033),
        (0.138, -0.355, 0.615, 0.030),
    ]
    tail_obj = create_tapered_curve_tube("Deer_ScarfTail", tail_pts, mat=mat_scarf_red, parent=root, bevel_res=4, curve_res=8)
    for v in tail_obj.data.vertices:
        v.co.y = -0.345 + (v.co.y + 0.345) * 0.55
    tail_obj.data.update()
    # Green accent stripe & cream fringe on scarf tail
    create_ellipsoid(
        "Deer_ScarfStripe",
        radii=(0.033, 0.022, 0.024),
        location=(0.131, -0.358, 0.675),
        rotation=(0.0, math.radians(-10.0), math.radians(15.0)),
        mat=mat_scarf_green,
        parent=root,
        segments=10,
        rings=6,
        subsurf=0,
    )
    for fi in range(3):
        create_capsule(
            f"Deer_ScarfFringe_{fi}",
            radius_bottom=0.006,
            radius_top=0.007,
            length=0.042,
            location=(0.125 + fi * 0.014, -0.352, 0.585),
            mat=mat_scarf_cream,
            parent=root,
            segments=6,
            rings=4,
        )

    # --- Deer_Head (separate named group so Three.js can nod/turn it toward Rudolf!) ---
    deer_head = make_empty("Deer_Head", (0.0, -0.315, 1.015), parent=root)

    # Cranium
    create_ellipsoid(
        "Deer_Cranium",
        radii=(0.098, 0.118, 0.098),
        location=(0.0, -0.01, 0.068),
        mat=mat_coat,
        parent=deer_head,
        segments=18,
        rings=12,
        subsurf=0,
    )
    # Warm tapered snout facing -Y
    create_ellipsoid(
        "Deer_Snout",
        radii=(0.066, 0.118, 0.062),
        location=(0.0, -0.118, 0.035),
        rotation=(math.radians(8.0), 0.0, 0.0),
        mat=mat_coat,
        parent=deer_head,
        segments=16,
        rings=10,
        subsurf=0,
    )
    # Soft cream lower muzzle & chin
    create_ellipsoid(
        "Deer_MuzzleCream",
        radii=(0.056, 0.088, 0.044),
        location=(0.0, -0.125, 0.006),
        rotation=(math.radians(8.0), 0.0, 0.0),
        mat=mat_cream,
        parent=deer_head,
        segments=14,
        rings=8,
        subsurf=0,
    )
    # Cute glossy dark button nose
    create_ellipsoid(
        "Deer_Nose",
        radii=(0.034, 0.026, 0.025),
        location=(0.0, -0.228, 0.048),
        mat=mat_nose,
        parent=deer_head,
        segments=12,
        rings=8,
        subsurf=0,
    )

    # Bright expressive eyes with storybook catchlights
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        _add_expressive_eye(
            f"Deer_Eye_{tag}",
            pos=(side * 0.076, -0.076, 0.082),
            radius=0.025,
            look_dir=(side * 0.45, -0.88, 0.12),
            mat_eye=mat_eye,
            mat_shine=mat_shine,
            parent=deer_head,
        )

    # Alert Alpine deer ears flaring gracefully outward (positive Y rot tilts +Z toward +X!)
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        ear_rot = (math.radians(-10.0), side * math.radians(58.0), side * math.radians(16.0))
        _create_pointed_ear(
            f"Deer_Ear_{tag}",
            width=0.048,
            thickness=0.022,
            height=0.145,
            location=(side * 0.082, 0.022, 0.115),
            rotation=ear_rot,
            mat=mat_coat,
            parent=deer_head,
            cup_forward=0.012,
            tip_sharpness=0.18,
        )
        _create_pointed_ear(
            f"Deer_EarIn_{tag}",
            width=0.028,
            thickness=0.012,
            height=0.105,
            location=(side * 0.085, 0.010, 0.116),
            rotation=ear_rot,
            mat=mat_ear_in,
            parent=deer_head,
            cup_forward=0.005,
            tip_sharpness=0.18,
        )

    # Graceful curved branched dark-brown antlers (reaching ~1.45m world Z!)
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        # Main sweeping curved antler beam (up, out, then forward-inward)
        beam_pts = [
            (side * 0.042, 0.015, 0.145, 0.019),
            (side * 0.105, 0.045, 0.235, 0.017),
            (side * 0.185, 0.035, 0.335, 0.014),
            (side * 0.215, -0.025, 0.405, 0.011),
            (side * 0.180, -0.080, 0.440, 0.007),
        ]
        create_tapered_curve_tube(
            f"Deer_AntlerBeam_{tag}", beam_pts, mat=mat_antler, parent=deer_head, bevel_res=4, curve_res=8
        )
        # Forward brow tine
        brow_pts = [
            (side * 0.080, 0.032, 0.195, 0.013),
            (side * 0.105, -0.035, 0.245, 0.010),
            (side * 0.095, -0.095, 0.280, 0.006),
        ]
        create_tapered_curve_tube(
            f"Deer_AntlerBrow_{tag}", brow_pts, mat=mat_antler, parent=deer_head, bevel_res=3, curve_res=6
        )
        # Upper inner fork tine
        tine2_pts = [
            (side * 0.165, 0.038, 0.312, 0.012),
            (side * 0.140, 0.022, 0.380, 0.009),
            (side * 0.115, -0.015, 0.425, 0.006),
        ]
        create_tapered_curve_tube(
            f"Deer_AntlerFork_{tag}", tine2_pts, mat=mat_antler, parent=deer_head, bevel_res=3, curve_res=6
        )
        # Rear crown prong
        tine3_pts = [
            (side * 0.200, 0.012, 0.368, 0.010),
            (side * 0.248, 0.042, 0.415, 0.007),
            (side * 0.268, 0.055, 0.445, 0.005),
        ]
        create_tapered_curve_tube(
            f"Deer_AntlerRear_{tag}", tine3_pts, mat=mat_antler, parent=deer_head, bevel_res=3, curve_res=6
        )

    _bake_and_merge_children_by_material(deer_head)
    _bake_and_merge_children_by_material(root)
    _ground_root_to_zero(root)
    return root


# ---------------------------------------------------------------------------
# 2. Spectator_Squirrel (~0.52m tall on a snow-dusted pine stump)
# ---------------------------------------------------------------------------

def _build_spectator_squirrel(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    root = make_empty("Spectator_Squirrel", (0.0, 0.0, 0.0))

    mat_fur = mats["squirrel_fur"]
    mat_cream = mats["cream"]
    mat_eye = mats["eye"]
    mat_shine = mats["eye_shine"]
    mat_nose = mats["nose"]
    mat_stump_bark = mats["stump_bark"]
    mat_stump_wood = mats["stump_wood"]
    mat_snow = mats["snow"]
    mat_cone = mats["pinecone"]

    # --- Snow-dusted Alpine pine stump (Z = 0.0 to 0.19) ---
    stump_h = 0.19
    create_tapered_cylinder(
        "Sq_StumpBody",
        r_bottom=0.165,
        r_top=0.128,
        height=stump_h,
        location=(0.0, 0.01, stump_h * 0.5),
        segments=14,
        bevel=0.008,
        mat=mat_stump_bark,
        parent=root,
    )
    # Pale cut-wood top face
    create_tapered_cylinder(
        "Sq_StumpTopWood",
        r_bottom=0.112,
        r_top=0.110,
        height=0.012,
        location=(0.0, 0.01, stump_h - 0.002),
        segments=14,
        mat=mat_stump_wood,
        parent=root,
    )
    # 4 little gnarled roots hugging the snow
    for ri in range(4):
        ang = ri * (math.tau / 4.0) + 0.45
        dx, dy = math.cos(ang), math.sin(ang)
        r_pts = [
            (dx * 0.11, 0.01 + dy * 0.11, 0.085, 0.044),
            (dx * 0.17, 0.01 + dy * 0.17, 0.036, 0.034),
            (dx * 0.22, 0.01 + dy * 0.22, 0.018, 0.018),
        ]
        create_tapered_curve_tube(f"Sq_Root_{ri}", r_pts, mat=mat_stump_bark, parent=root, bevel_res=3, curve_res=5)

    # Soft snow collar around stump base & frosty snow cap on stump edge
    for si, (sx, sy, sz, rx, ry, rz) in enumerate([
        (-0.14, -0.06, 0.035, 0.095, 0.080, 0.042),
        (0.14, 0.08, 0.035, 0.090, 0.085, 0.040),
        (0.02, -0.15, 0.030, 0.105, 0.072, 0.035),
        (-0.08, 0.13, 0.034, 0.088, 0.082, 0.040),
        # Snow cushion on top-side edge of stump
        (0.085, 0.065, stump_h + 0.010, 0.056, 0.048, 0.024),
        (-0.085, 0.040, stump_h + 0.008, 0.046, 0.042, 0.020),
    ]):
        create_ellipsoid(
            f"Sq_Snow_{si}",
            radii=(rx, ry, rz),
            location=(sx, sy, sz),
            mat=mat_snow,
            parent=root,
            segments=12,
            rings=8,
            subsurf=0,
        )

    # --- Plump Red Squirrel sitting upright on stump (base z = 0.19) ---
    base_z = stump_h
    # Pear-shaped plump body
    create_ellipsoid(
        "Sq_Body",
        radii=(0.076, 0.084, 0.105),
        location=(0.0, 0.005, base_z + 0.102),
        rotation=(math.radians(-12.0), 0.0, 0.0),
        mat=mat_fur,
        parent=root,
        segments=16,
        rings=12,
        subsurf=0,
    )
    # Creamy-white fluffy belly & chest
    create_ellipsoid(
        "Sq_Belly",
        radii=(0.056, 0.058, 0.084),
        location=(0.0, -0.038, base_z + 0.098),
        rotation=(math.radians(-12.0), 0.0, 0.0),
        mat=mat_cream,
        parent=root,
        segments=14,
        rings=10,
        subsurf=0,
    )

    # Plump hind haunches & paws planted on stump top
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        create_ellipsoid(
            f"Sq_Haunch_{tag}",
            radii=(0.044, 0.055, 0.052),
            location=(side * 0.052, 0.015, base_z + 0.052),
            mat=mat_fur,
            parent=root,
            segments=12,
            rings=8,
            subsurf=0,
        )
        create_ellipsoid(
            f"Sq_HindFoot_{tag}",
            radii=(0.024, 0.048, 0.015),
            location=(side * 0.048, -0.038, base_z + 0.014),
            rotation=(0.0, 0.0, side * math.radians(-14.0)),
            mat=mat_fur,
            parent=root,
            segments=10,
            rings=6,
            subsurf=0,
        )

    # Cute rounded squirrel head
    head_z = base_z + 0.228
    head_y = -0.032
    create_ellipsoid(
        "Sq_Head",
        radii=(0.064, 0.068, 0.058),
        location=(0.0, head_y, head_z),
        mat=mat_fur,
        parent=root,
        segments=16,
        rings=12,
        subsurf=0,
    )
    # Chubby cheeks + neat little muzzle
    create_ellipsoid(
        "Sq_Snout",
        radii=(0.036, 0.048, 0.032),
        location=(0.0, head_y - 0.055, head_z - 0.010),
        rotation=(math.radians(8.0), 0.0, 0.0),
        mat=mat_fur,
        parent=root,
        segments=12,
        rings=8,
        subsurf=0,
    )
    create_ellipsoid(
        "Sq_ChinCream",
        radii=(0.032, 0.038, 0.022),
        location=(0.0, head_y - 0.044, head_z - 0.028),
        mat=mat_cream,
        parent=root,
        segments=10,
        rings=6,
        subsurf=0,
    )
    # Cute tiny glossy dark nose
    create_ellipsoid(
        "Sq_Nose",
        radii=(0.014, 0.013, 0.011),
        location=(0.0, head_y - 0.098, head_z - 0.006),
        mat=mat_nose,
        parent=root,
        segments=10,
        rings=6,
        subsurf=0,
    )

    # Bright sparkling dark eyes
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        _add_expressive_eye(
            f"Sq_Eye_{tag}",
            pos=(side * 0.048, head_y - 0.036, head_z + 0.012),
            radius=0.016,
            look_dir=(side * 0.55, -0.82, 0.14),
            mat_eye=mat_eye,
            mat_shine=mat_shine,
            parent=root,
        )

    # Tufted red-squirrel ears flaring charmingly outward (up to ~0.52m!)
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        ear_loc = (side * 0.036, head_y + 0.012, head_z + 0.038)
        ear_rot = (math.radians(-6.0), side * math.radians(18.0), side * math.radians(10.0))
        _create_pointed_ear(
            f"Sq_Ear_{tag}",
            width=0.022,
            thickness=0.012,
            height=0.062,
            location=ear_loc,
            rotation=ear_rot,
            mat=mat_fur,
            parent=root,
            cup_forward=0.005,
            tip_sharpness=0.14,
        )
        # Signature pointed fur tuft rooted seamlessly into the exact rotated ear tip!
        tip_world = Vector(ear_loc) + Euler(ear_rot).to_matrix() @ Vector((0.0, 0.0, 0.064))
        create_tapered_cylinder(
            f"Sq_EarTuft_{tag}",
            r_bottom=0.010,
            r_top=0.002,
            height=0.028,
            location=(tip_world.x, tip_world.y, tip_world.z),
            rotation=ear_rot,
            segments=8,
            mat=mat_fur,
            parent=root,
        )

    # Front paws clutching a charming little Alpine pinecone
    cone_center = (0.0, -0.105, base_z + 0.132)
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        _create_limb_segment(
            f"Sq_Arm_{tag}",
            (side * 0.056, -0.020, base_z + 0.155), 0.020,
            (side * 0.040, -0.095, base_z + 0.132), 0.015,
            mat=mat_fur, parent=root, segments=10, rings=5,
        )

    # Sculpted pinecone (stacked overlapping scale-beaded rings so it reads unmistakably!)
    cone_layers = [
        (-0.028, 0.018, 0.016),
        (-0.012, 0.030, 0.018),
        (0.006, 0.034, 0.019),
        (0.022, 0.027, 0.017),
        (0.036, 0.016, 0.014),
    ]
    for ci, (dz, cr, ch) in enumerate(cone_layers):
        create_ellipsoid(
            f"Sq_Pinecone_{ci}",
            radii=(cr, cr, ch),
            location=(cone_center[0], cone_center[1], cone_center[2] + dz),
            mat=mat_cone,
            parent=root,
            segments=10,
            rings=6,
            subsurf=0,
        )

    # HUGE fluffy S-curved squirrel tail rising dramatically behind its back!
    tail_spine = [
        (0.0, 0.065, base_z + 0.055, 0.042),
        (0.0, 0.125, base_z + 0.110, 0.062),
        (0.0, 0.145, base_z + 0.195, 0.074),
        (0.0, 0.108, base_z + 0.275, 0.076),
        (0.0, 0.142, base_z + 0.335, 0.064),
        (0.0, 0.195, base_z + 0.340, 0.042),
    ]
    create_tapered_curve_tube("Sq_TailMain", tail_spine, mat=mat_fur, parent=root, bevel_res=6, curve_res=10)
    # Extra fluffy layered fur puffs along the S-curve silhouette for plush volume
    for ti, (ty, tz, rx, ry, rz) in enumerate([
        (0.135, base_z + 0.135, 0.064, 0.068, 0.062),
        (0.142, base_z + 0.210, 0.072, 0.076, 0.068),
        (0.115, base_z + 0.285, 0.072, 0.074, 0.064),
        (0.165, base_z + 0.335, 0.058, 0.068, 0.054),
    ]):
        create_ellipsoid(
            f"Sq_TailFluff_{ti}",
            radii=(rx, ry, rz),
            location=(0.0, ty, tz),
            mat=mat_fur,
            parent=root,
            segments=12,
            rings=8,
            subsurf=0,
        )

    _bake_and_merge_children_by_material(root)
    _ground_root_to_zero(root)
    return root


# ---------------------------------------------------------------------------
# 3. Spectator_Fox (~0.72m tall, sitting gracefully in the snow)
# ---------------------------------------------------------------------------

def _build_spectator_fox(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    root = make_empty("Spectator_Fox", (0.0, 0.0, 0.0))

    mat_orange = mats["fox_orange"]
    mat_white = mats["white"]
    mat_dark = mats["dark_fur"]
    mat_eye = mats["eye"]
    mat_shine = mats["eye_shine"]
    mat_nose = mats["nose"]
    mat_ear_in = mats["ear_inner"]

    # --- Graceful sitting fox torso ---
    # Lower seated hips/rump resting in snow
    create_ellipsoid(
        "Fox_Rump",
        radii=(0.142, 0.155, 0.138),
        location=(0.0, 0.055, 0.135),
        mat=mat_orange,
        parent=root,
        segments=18,
        rings=12,
        subsurf=0,
    )
    # Upright chest/back angling gently forward
    torso_pts = [
        (0.0, 0.055, 0.145, 0.138),
        (0.0, 0.015, 0.275, 0.128),
        (0.0, -0.032, 0.395, 0.105),
        (0.0, -0.055, 0.485, 0.078),
    ]
    create_tapered_curve_tube("Fox_Torso", torso_pts, mat=mat_orange, parent=root, bevel_res=6, curve_res=8)

    # Crisp snow-white fluffy chest ruff & belly
    create_ellipsoid(
        "Fox_WhiteChest",
        radii=(0.102, 0.095, 0.155),
        location=(0.0, -0.078, 0.335),
        rotation=(math.radians(16.0), 0.0, 0.0),
        mat=mat_white,
        parent=root,
        segments=16,
        rings=10,
        subsurf=0,
    )
    create_ellipsoid(
        "Fox_WhiteBelly",
        radii=(0.088, 0.092, 0.098),
        location=(0.0, -0.042, 0.190),
        mat=mat_white,
        parent=root,
        segments=14,
        rings=8,
        subsurf=0,
    )

    # --- Front legs with crisp dark socks & neat paws grounded at Z=0 ---
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        fx = side * 0.068
        # Upper orange forearm
        _create_limb_segment(
            f"Fox_FrontLegUp_{tag}",
            (fx * 1.15, -0.070, 0.355), 0.040,
            (fx, -0.118, 0.175), 0.030,
            mat=mat_orange, parent=root, segments=12, rings=6,
        )
        # Dark lower sock
        _create_limb_segment(
            f"Fox_FrontSock_{tag}",
            (fx, -0.118, 0.175), 0.029,
            (fx * 0.96, -0.132, 0.032), 0.025,
            mat=mat_dark, parent=root, segments=12, rings=6,
        )
        # Neat dark paw
        create_ellipsoid(
            f"Fox_FrontPaw_{tag}",
            radii=(0.029, 0.044, 0.022),
            location=(fx * 0.96, -0.150, 0.022),
            mat=mat_dark,
            parent=root,
            segments=10,
            rings=6,
            subsurf=0,
        )

        # Folded seated hind thighs + tucked dark hind paws
        create_ellipsoid(
            f"Fox_HindThigh_{tag}",
            radii=(0.064, 0.095, 0.088),
            location=(side * 0.112, 0.032, 0.112),
            rotation=(math.radians(18.0), 0.0, side * math.radians(-12.0)),
            mat=mat_orange,
            parent=root,
            segments=12,
            rings=8,
            subsurf=0,
        )
        create_ellipsoid(
            f"Fox_HindPaw_{tag}",
            radii=(0.030, 0.056, 0.024),
            location=(side * 0.115, -0.055, 0.024),
            rotation=(0.0, 0.0, side * math.radians(-18.0)),
            mat=mat_dark,
            parent=root,
            segments=10,
            rings=6,
            subsurf=0,
        )

    # --- Iconic triangular fox head with fluffy white cheeks & sleek snout ---
    hx, hy, hz = 0.0, -0.068, 0.535
    create_ellipsoid(
        "Fox_Cranium",
        radii=(0.095, 0.102, 0.082),
        location=(hx, hy, hz),
        mat=mat_orange,
        parent=root,
        segments=18,
        rings=12,
        subsurf=0,
    )
    # Fluffy white cheek ruffs swept cleanly into the triangular fox face
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        create_ellipsoid(
            f"Fox_CheekRuff_{tag}",
            radii=(0.048, 0.064, 0.038),
            location=(side * 0.056, hy - 0.022, hz - 0.024),
            rotation=(math.radians(6.0), side * math.radians(-10.0), side * math.radians(22.0)),
            mat=mat_white,
            parent=root,
            segments=12,
            rings=8,
            subsurf=0,
        )

    # Sleek pointed orange upper snout + crisp white lower jaw/muzzle
    snout_pts = [
        (0.0, hy - 0.055, hz - 0.008, 0.056),
        (0.0, hy - 0.135, hz - 0.020, 0.038),
        (0.0, hy - 0.195, hz - 0.028, 0.020),
    ]
    create_tapered_curve_tube("Fox_SnoutTop", snout_pts, mat=mat_orange, parent=root, bevel_res=5, curve_res=6)
    create_ellipsoid(
        "Fox_SnoutWhite",
        radii=(0.046, 0.088, 0.032),
        location=(0.0, hy - 0.105, hz - 0.042),
        rotation=(math.radians(8.0), 0.0, 0.0),
        mat=mat_white,
        parent=root,
        segments=12,
        rings=8,
        subsurf=0,
    )
    # Glossy black button nose at tip
    create_ellipsoid(
        "Fox_Nose",
        radii=(0.020, 0.017, 0.016),
        location=(0.0, hy - 0.205, hz - 0.025),
        mat=mat_nose,
        parent=root,
        segments=12,
        rings=8,
        subsurf=0,
    )

    # Bright expressive eyes
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        _add_expressive_eye(
            f"Fox_Eye_{tag}",
            pos=(side * 0.056, hy - 0.072, hz + 0.016),
            radius=0.019,
            look_dir=(side * 0.38, -0.92, 0.10),
            mat_eye=mat_eye,
            mat_shine=mat_shine,
            parent=root,
        )

    # Large alert triangular fox ears flaring gracefully outward with seamless dark tips (reaching ~0.72m!)
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        ear_loc = (side * 0.058, hy + 0.010, hz + 0.052)
        ear_rot = (math.radians(-4.0), side * math.radians(18.0), side * math.radians(14.0))
        _create_pointed_ear(
            f"Fox_EarBase_{tag}",
            width=0.048,
            thickness=0.022,
            height=0.148,
            location=ear_loc,
            rotation=ear_rot,
            mat=mat_orange,
            parent=root,
            cup_forward=0.010,
            tip_sharpness=0.12,
            z_start_frac=0.0,
            z_end_frac=0.68,
        )
        # Seamless dark charcoal upper ear tips matching the exact same ear profile!
        _create_pointed_ear(
            f"Fox_EarTip_{tag}",
            width=0.048,
            thickness=0.022,
            height=0.148,
            location=ear_loc,
            rotation=ear_rot,
            mat=mat_dark,
            parent=root,
            cup_forward=0.010,
            tip_sharpness=0.10,
            z_start_frac=0.64,
            z_end_frac=1.0,
            radius_inflate=1.03,
        )
        # Cream inner ear hollow
        _create_pointed_ear(
            f"Fox_EarIn_{tag}",
            width=0.026,
            thickness=0.010,
            height=0.098,
            location=(ear_loc[0], ear_loc[1] - 0.011, ear_loc[2] + 0.008),
            rotation=ear_rot,
            mat=mat_ear_in,
            parent=root,
            cup_forward=0.004,
            tip_sharpness=0.18,
        )

    # --- Big lush bushy tail wrapped gracefully around right side with fluffy white tip! ---
    tail_orange_pts = [
        (0.02, 0.165, 0.105, 0.055),
        (0.155, 0.185, 0.098, 0.088),
        (0.245, 0.095, 0.094, 0.096),
        (0.245, -0.035, 0.086, 0.088),
        (0.185, -0.135, 0.075, 0.068),
    ]
    create_tapered_curve_tube("Fox_TailOrange", tail_orange_pts, mat=mat_orange, parent=root, bevel_res=6, curve_res=10)
    # Fluffy white tail tip slightly overlapping orange fur for a clean crisp fur collar
    tail_white_pts = [
        (0.194, -0.118, 0.077, 0.076),
        (0.132, -0.196, 0.064, 0.068),
        (0.065, -0.225, 0.050, 0.036),
        (0.036, -0.228, 0.042, 0.014),
    ]
    create_tapered_curve_tube("Fox_TailWhiteTip", tail_white_pts, mat=mat_white, parent=root, bevel_res=6, curve_res=8)

    _bake_and_merge_children_by_material(root)
    _ground_root_to_zero(root)
    return root


# ---------------------------------------------------------------------------
# 4. Spectator_Hare (~0.55m tall, fluffy winter-white Alpine mountain hare)
# ---------------------------------------------------------------------------

def _build_spectator_hare(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    root = make_empty("Spectator_Hare", (0.0, 0.0, 0.0))

    mat_white = mats["hare_white"]
    mat_cream = mats["hare_cream"]
    mat_dark = mats["dark_fur"]
    mat_eye = mats["eye"]
    mat_shine = mats["eye_shine"]
    mat_pink_nose = mats["pink_nose"]
    mat_pink_ear = mats["pink_ear"]

    # --- Fluffy upright pear-shaped body ---
    create_ellipsoid(
        "Hare_Body",
        radii=(0.118, 0.138, 0.148),
        location=(0.0, 0.012, 0.165),
        rotation=(math.radians(-12.0), 0.0, 0.0),
        mat=mat_white,
        parent=root,
        segments=18,
        rings=12,
        subsurf=0,
    )
    # Soft warm-cream fluffy chest puff
    create_ellipsoid(
        "Hare_Chest",
        radii=(0.088, 0.086, 0.105),
        location=(0.0, -0.065, 0.195),
        mat=mat_cream,
        parent=root,
        segments=14,
        rings=10,
        subsurf=0,
    )

    # Rounded haunches + big Alpine snowshoe hind feet grounded at Z=0
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        create_ellipsoid(
            f"Hare_Haunch_{tag}",
            radii=(0.064, 0.085, 0.082),
            location=(side * 0.082, 0.032, 0.095),
            mat=mat_white,
            parent=root,
            segments=12,
            rings=8,
            subsurf=0,
        )
        create_ellipsoid(
            f"Hare_SnowshoeFoot_{tag}",
            radii=(0.038, 0.088, 0.024),
            location=(side * 0.072, -0.036, 0.024),
            rotation=(0.0, 0.0, side * math.radians(-16.0)),
            mat=mat_white,
            parent=root,
            segments=12,
            rings=8,
            subsurf=0,
        )
        # Cute front paws tucked curiously against chest
        _create_limb_segment(
            f"Hare_FrontArm_{tag}",
            (side * 0.064, -0.055, 0.245), 0.028,
            (side * 0.044, -0.125, 0.212), 0.022,
            mat=mat_white, parent=root, segments=10, rings=5,
        )

    # Round fluffy cotton tail popped out behind
    for ti, (tx, ty, tz, tr) in enumerate([
        (0.0, 0.165, 0.098, 0.052),
        (0.022, 0.185, 0.112, 0.034),
        (-0.022, 0.185, 0.110, 0.034),
        (0.0, 0.195, 0.092, 0.036),
    ]):
        create_ellipsoid(
            f"Hare_CottonTail_{ti}",
            radii=(tr, tr, tr),
            location=(tx, ty, tz),
            mat=mat_white,
            parent=root,
            segments=10,
            rings=8,
            subsurf=0,
        )

    # --- Cute curious rounded head ---
    hy, hz = -0.058, 0.342
    create_ellipsoid(
        "Hare_Head",
        radii=(0.082, 0.092, 0.078),
        location=(0.0, hy, hz),
        mat=mat_white,
        parent=root,
        segments=18,
        rings=12,
        subsurf=0,
    )
    # Puffy bunny cheeks
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        create_ellipsoid(
            f"Hare_Cheek_{tag}",
            radii=(0.046, 0.048, 0.038),
            location=(side * 0.048, hy - 0.048, hz - 0.022),
            mat=mat_white,
            parent=root,
            segments=12,
            rings=8,
            subsurf=0,
        )
    # Cute pink bunny nose
    create_ellipsoid(
        "Hare_PinkNose",
        radii=(0.018, 0.014, 0.013),
        location=(0.0, hy - 0.095, hz - 0.008),
        mat=mat_pink_nose,
        parent=root,
        segments=10,
        rings=6,
        subsurf=0,
    )

    # Large bright dark curious eyes
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        _add_expressive_eye(
            f"Hare_Eye_{tag}",
            pos=(side * 0.056, hy - 0.048, hz + 0.014),
            radius=0.020,
            look_dir=(side * 0.52, -0.84, 0.14),
            mat_eye=mat_eye,
            mat_shine=mat_shine,
            parent=root,
        )

    # Long expressive mountain-hare ears fanning outward in a cute V with seamless charcoal-black tips (up to ~0.55m!)
    ear_specs = [
        # (side, tag, tilt_out_deg, tilt_back_deg)
        (-1, "L", 12.0, -8.0),
        (1, "R", 26.0, -4.0),  # playful slight asymmetry for charm!
    ]
    for side, tag, tilt_out, tilt_back in ear_specs:
        ear_loc = (side * 0.034, hy + 0.014, hz + 0.052)
        ear_rot = (math.radians(tilt_back), side * math.radians(tilt_out), side * math.radians(10.0))
        _create_pointed_ear(
            f"Hare_EarMain_{tag}",
            width=0.033,
            thickness=0.016,
            height=0.175,
            location=ear_loc,
            rotation=ear_rot,
            mat=mat_white,
            parent=root,
            cup_forward=0.009,
            tip_sharpness=0.22,
            z_start_frac=0.0,
            z_end_frac=0.78,
        )
        # Unmistakable Alpine mountain hare dark ear tips seamlessly matching the upper 24% of the ear!
        _create_pointed_ear(
            f"Hare_EarTip_{tag}",
            width=0.033,
            thickness=0.016,
            height=0.175,
            location=ear_loc,
            rotation=ear_rot,
            mat=mat_dark,
            parent=root,
            cup_forward=0.009,
            tip_sharpness=0.20,
            z_start_frac=0.75,
            z_end_frac=1.0,
            radius_inflate=1.03,
        )
        # Soft blush-pink inner ear groove
        _create_pointed_ear(
            f"Hare_EarInner_{tag}",
            width=0.018,
            thickness=0.009,
            height=0.125,
            location=(ear_loc[0], ear_loc[1] - 0.009, ear_loc[2] + 0.010),
            rotation=ear_rot,
            mat=mat_pink_ear,
            parent=root,
            cup_forward=0.003,
            tip_sharpness=0.22,
        )

    _bake_and_merge_children_by_material(root)
    _ground_root_to_zero(root)
    return root


# ---------------------------------------------------------------------------
# Festive New Year / Santa Elf Hat helper (shared by Courtyard_Sheep & Courtyard_Deer)
# ---------------------------------------------------------------------------

def _create_festive_elf_hat(
    prefix: str,
    base_pos: tuple[float, float, float],
    base_rot: tuple[float, float, float],
    brim_radius: float,
    stripe_pts: list[tuple[tuple[float, float, float], float]],
    stripe_mats: list[bpy.types.Material],
    mat_white: bpy.types.Material,
    pom_radius: float,
    parent: bpy.types.Object,
    brim_puffs: int = 10,
) -> None:
    """Build a jaunty curved knitted New Year / Santa elf hat with fluffy white brim & pom-pom."""
    rot_m = Euler(base_rot).to_matrix()
    origin = Vector(base_pos)

    def to_parent(pt: tuple[float, float, float]) -> Vector:
        return origin + rot_m @ Vector(pt)

    # Fluffy white fur/wool brim ring
    puff_r = brim_radius * 0.34
    for i in range(brim_puffs):
        ang = math.tau * i / brim_puffs
        wob = 1.0 + 0.06 * math.sin(i * 2.3)
        local_p = (
            math.cos(ang) * brim_radius * wob,
            math.sin(ang) * brim_radius * 0.96 * wob,
            0.008 + 0.005 * math.cos(i * 3.1),
        )
        wp = to_parent(local_p)
        r = puff_r * (0.92 + 0.14 * math.sin(i * 1.7 + 0.4))
        create_ellipsoid(
            f"{prefix}_Brim_{i}",
            radii=(r * 1.08, r * 1.04, r * 0.88),
            location=(wp.x, wp.y, wp.z),
            mat=mat_white,
            parent=parent,
            segments=10,
            rings=6,
            subsurf=0,
        )

    # Smooth curved striped knitted cone segments
    for si in range(len(stripe_pts) - 1):
        p0_local, r0 = stripe_pts[si]
        p1_local, r1 = stripe_pts[si + 1]
        v0 = to_parent(p0_local)
        v1 = to_parent(p1_local)
        diff = v1 - v0
        seg_len = max(1e-4, diff.length)
        mid = (v0 + v1) * 0.5
        quat = Vector((0.0, 0.0, 1.0)).rotation_difference(diff.normalized())
        create_tapered_cylinder(
            f"{prefix}_Stripe_{si}",
            r_bottom=r0,
            r_top=r1,
            height=seg_len * 1.12,  # small overlap prevents hairline seams on curves
            location=(mid.x, mid.y, mid.z),
            rotation=tuple(quat.to_euler()),
            segments=14,
            mat=stripe_mats[si % len(stripe_mats)],
            parent=parent,
        )

    # Fluffy white pom-pom at the drooping tip
    tip_local = stripe_pts[-1][0]
    prev_local = stripe_pts[-2][0]
    tip_dir = (Vector(tip_local) - Vector(prev_local)).normalized()
    pom_p = to_parent(tuple(Vector(tip_local) + tip_dir * (pom_radius * 0.65)))
    create_ellipsoid(
        f"{prefix}_PomPom",
        radii=(pom_radius, pom_radius, pom_radius),
        location=(pom_p.x, pom_p.y, pom_p.z),
        mat=mat_white,
        parent=parent,
        segments=12,
        rings=8,
        subsurf=0,
    )


# ---------------------------------------------------------------------------
# 5. Courtyard_Sheep (~0.88m tall) — Plump fairytale sheep in jaunty red-white elf hat
# ---------------------------------------------------------------------------

def _build_courtyard_sheep(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    root = make_empty("Courtyard_Sheep", (0.0, 0.0, 0.0))

    mat_wool = mats["sheep_wool"]
    mat_face = mats["sheep_face"]
    mat_hoof = mats["hoof"]
    mat_eye_w = mats["eye_white"]
    mat_eye = mats["eye"]
    mat_shine = mats["eye_shine"]
    mat_nose = mats["nose"]
    mat_cheek = mats["cheek_rosy"]
    mat_ear_in = mats["ear_inner"]
    mat_hat_red = mats["hat_red"]
    mat_hat_white = mats["hat_white"]

    # --- Fluffy Cloud-Like Cream Wool Fleece Body (overlapping puffed wool spheres!) ---
    # Solid inner wool core so there are never any gaps between cloud puffs
    create_ellipsoid(
        "Sheep_WoolCore",
        radii=(0.205, 0.285, 0.195),
        location=(0.0, 0.02, 0.445),
        mat=mat_wool,
        parent=root,
        segments=16,
        rings=10,
        subsurf=0,
    )

    # Artfully arranged overlapping smooth puffed wool spheres for iconic fairytale cloud silhouette
    wool_puffs = [
        # Top spine ridge puffs (extra plush & seamless along the upper back!)
        (0.00, -0.18, 0.590, 0.132),
        (0.00, -0.04, 0.618, 0.148),
        (0.00,  0.10, 0.612, 0.145),
        (0.00,  0.24, 0.555, 0.125),
        (-0.08, 0.04, 0.595, 0.122),
        ( 0.08, 0.04, 0.595, 0.122),
        # Chest & front collar ruff puffs
        (0.00, -0.26, 0.475, 0.125),
        (-0.10, -0.23, 0.505, 0.105),
        ( 0.10, -0.23, 0.505, 0.105),
        (-0.09, -0.24, 0.395, 0.105),
        ( 0.09, -0.24, 0.395, 0.105),
        # Rear rump puffs
        (-0.10,  0.26, 0.485, 0.115),
        ( 0.10,  0.26, 0.485, 0.115),
        ( 0.00,  0.30, 0.435, 0.115),
        (-0.10,  0.24, 0.380, 0.105),
        ( 0.10,  0.24, 0.380, 0.105),
        # Lower plump belly wool
        ( 0.00, -0.10, 0.315, 0.125),
        ( 0.00,  0.08, 0.310, 0.130),
        ( 0.00,  0.20, 0.330, 0.112),
    ]
    # Symmetrical upper & lower flank cloud puffs on left/right (±X)
    for side in (-1, 1):
        wool_puffs.extend([
            (side * 0.155, -0.13, 0.525, 0.118),
            (side * 0.175,  0.03, 0.535, 0.128),
            (side * 0.165,  0.17, 0.520, 0.120),
            (side * 0.178, -0.12, 0.405, 0.116),
            (side * 0.192,  0.04, 0.400, 0.126),
            (side * 0.175,  0.17, 0.405, 0.115),
            (side * 0.125, -0.04, 0.325, 0.105),
            (side * 0.125,  0.12, 0.325, 0.105),
        ])

    for pi, (px, py, pz, pr) in enumerate(wool_puffs):
        wob_x = 1.0 + 0.06 * math.sin(pi * 2.1)
        wob_y = 1.0 + 0.06 * math.cos(pi * 1.7)
        wob_z = 0.94 + 0.06 * math.sin(pi * 3.3)
        create_ellipsoid(
            f"Sheep_WoolPuff_{pi}",
            radii=(pr * wob_x, pr * wob_y, pr * wob_z),
            location=(px, py, pz),
            mat=mat_wool,
            parent=root,
            segments=11,
            rings=7,
            subsurf=0,
        )

    # Stubby fluffy puff tail bobbing out behind
    for ti, (tx, ty, tz, tr) in enumerate([
        (0.0, 0.365, 0.485, 0.066),
        (0.025, 0.395, 0.468, 0.045),
        (-0.025, 0.395, 0.468, 0.045),
        (0.0, 0.405, 0.445, 0.048),
    ]):
        create_ellipsoid(
            f"Sheep_Tail_{ti}",
            radii=(tr, tr * 1.05, tr * 0.95),
            location=(tx, ty, tz),
            mat=mat_wool,
            parent=root,
            segments=10,
            rings=6,
            subsurf=0,
        )

    # --- 4 Articulated 2-Bone Dark-Chocolate Legs (Hip + Bending Knee + Hoof Grounded at Z=0) ---
    leg_specs = [
        ("FL", -0.108, -0.165),
        ("FR",  0.108, -0.165),
        ("BL", -0.112,  0.170),
        ("BR",  0.112,  0.170),
    ]
    for ltag, lx, ly in leg_specs:
        # Cozy wool thigh cuff attached to torso where leg emerges
        create_ellipsoid(
            f"Sheep_LegWool_{ltag}",
            radii=(0.056, 0.058, 0.055),
            location=(lx, ly, 0.315),
            mat=mat_wool,
            parent=root,
            segments=10,
            rings=6,
            subsurf=0,
        )
        # Upper thigh pivot at hip/shoulder (Z = 0.315)
        hip_piv = make_empty(f"Sheep_Leg_{ltag}", (lx, ly, 0.315), parent=root)
        _create_limb_segment(
            f"Sheep_Thigh_{ltag}",
            (0.0, 0.0, 0.0), 0.032,
            (0.0, 0.0, -0.140), 0.027,
            mat=mat_face, parent=hip_piv, segments=10, rings=4,
        )
        create_ellipsoid(
            f"Sheep_KneeCap_{ltag}",
            radii=(0.028, 0.028, 0.028),
            location=(0.0, 0.0, -0.140),
            mat=mat_face, parent=hip_piv, segments=8, rings=6, subsurf=0,
        )
        # Lower shin + hoof pivot at knee (local Z = -0.140 -> world Z = 0.175)
        shin_piv = make_empty(f"Sheep_Shin_{ltag}", (0.0, 0.0, -0.140), parent=hip_piv)
        _create_limb_segment(
            f"Sheep_LowerLeg_{ltag}",
            (0.0, 0.0, 0.0), 0.026,
            (0.0, 0.0, -0.130), 0.023,
            mat=mat_face, parent=shin_piv, segments=10, rings=4,
        )
        # Crisp hoof resting solidly at world Z = 0.000 (local Z = -0.175 + 0.024 = -0.151)
        create_tapered_cylinder(
            f"Sheep_Hoof_{ltag}",
            r_bottom=0.030,
            r_top=0.024,
            height=0.048,
            location=(0.0, -0.004, -0.151),
            segments=12,
            bevel=0.004,
            mat=mat_hoof,
            parent=shin_piv,
        )
        _bake_and_merge_children_by_material(shin_piv)
        _bake_and_merge_children_by_material(hip_piv)

    # --- Sheep_Head (separate child empty for grazing/nodding animation!) ---
    sheep_head = make_empty("Sheep_Head", (0.0, -0.275, 0.545), parent=root)

    # Adorable rounded dark-chocolate head & plump sheep snout facing -Y
    create_ellipsoid(
        "Sheep_Cranium",
        radii=(0.105, 0.115, 0.098),
        location=(0.0, -0.035, 0.025),
        mat=mat_face,
        parent=sheep_head,
        segments=16,
        rings=12,
        subsurf=0,
    )
    create_ellipsoid(
        "Sheep_Muzzle",
        radii=(0.078, 0.098, 0.074),
        location=(0.0, -0.125, -0.012),
        rotation=(math.radians(10.0), 0.0, 0.0),
        mat=mat_face,
        parent=sheep_head,
        segments=16,
        rings=10,
        subsurf=0,
    )
    # Cute glossy little button nose at tip of muzzle
    create_ellipsoid(
        "Sheep_Nose",
        radii=(0.026, 0.018, 0.019),
        location=(0.0, -0.218, -0.002),
        mat=mat_nose,
        parent=sheep_head,
        segments=12,
        rings=8,
        subsurf=0,
    )

    # Fluffy cream wool forelock tufts sitting cutely on the forehead under the hat brim!
    for fi, (fx, fy, fz, fr) in enumerate([
        ( 0.000, -0.088, 0.098, 0.046),
        (-0.045, -0.075, 0.094, 0.040),
        ( 0.045, -0.075, 0.094, 0.040),
        ( 0.000, -0.042, 0.112, 0.052),
    ]):
        create_ellipsoid(
            f"Sheep_Forelock_{fi}",
            radii=(fr * 1.05, fr * 0.95, fr * 0.85),
            location=(fx, fy, fz),
            mat=mat_wool,
            parent=sheep_head,
            segments=10,
            rings=6,
            subsurf=0,
        )

    # Expressive storybook WHITE eyes with glossy black pupils & catchlights + rosy cheeks!
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        ex = side * 0.062
        ey = -0.108
        ez = 0.036
        # Bright round white sclera
        create_ellipsoid(
            f"Sheep_EyeWhite_{tag}",
            radii=(0.027, 0.024, 0.030),
            location=(ex, ey, ez),
            rotation=(0.0, 0.0, side * math.radians(18.0)),
            mat=mat_eye_w,
            parent=sheep_head,
            segments=12,
            rings=8,
            subsurf=0,
        )
        # Glossy black pupil slightly forward-facing
        create_ellipsoid(
            f"Sheep_EyePupil_{tag}",
            radii=(0.014, 0.013, 0.016),
            location=(ex + side * 0.008, ey - 0.018, ez - 0.001),
            mat=mat_eye,
            parent=sheep_head,
            segments=10,
            rings=8,
            subsurf=0,
        )
        # Crisp white specular catchlight
        create_ellipsoid(
            f"Sheep_EyeShine_{tag}",
            radii=(0.0055, 0.0055, 0.0055),
            location=(ex + side * 0.012, ey - 0.027, ez + 0.007),
            mat=mat_shine,
            parent=sheep_head,
            segments=8,
            rings=6,
            subsurf=0,
        )
        # Rosy storybook blush cheek right below the eye!
        create_ellipsoid(
            f"Sheep_RosyCheek_{tag}",
            radii=(0.024, 0.020, 0.016),
            location=(side * 0.072, -0.125, -0.008),
            rotation=(0.0, 0.0, side * math.radians(24.0)),
            mat=mat_cheek,
            parent=sheep_head,
            segments=10,
            rings=6,
            subsurf=0,
        )

    # Charming floppy dark-chocolate sheep ears drooping softly out to the sides (±X)!
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        ear_rot = (math.radians(8.0), side * math.radians(118.0), side * math.radians(16.0))
        _create_pointed_ear(
            f"Sheep_Ear_{tag}",
            width=0.044,
            thickness=0.020,
            height=0.135,
            location=(side * 0.088, -0.028, 0.048),
            rotation=ear_rot,
            mat=mat_face,
            parent=sheep_head,
            cup_forward=0.010,
            tip_sharpness=0.32,
        )
        _create_pointed_ear(
            f"Sheep_EarIn_{tag}",
            width=0.024,
            thickness=0.010,
            height=0.095,
            location=(side * 0.090, -0.040, 0.044),
            rotation=ear_rot,
            mat=mat_ear_in,
            parent=sheep_head,
            cup_forward=0.004,
            tip_sharpness=0.30,
        )

    # --- Festive Floppy Red-and-White Santa / Striped New Year Elf Hat perched jauntily! ---
    # Reaches world Z ≈ 0.88m with a playful side flop & big fluffy white pom-pom!
    sheep_hat_pts = [
        ((0.000, 0.000, 0.012), 0.094),
        ((0.018, 0.010, 0.082), 0.082),
        ((0.052, 0.024, 0.148), 0.068),
        ((0.102, 0.036, 0.195), 0.052),
        ((0.158, 0.042, 0.205), 0.036),
        ((0.208, 0.044, 0.176), 0.022),
        ((0.242, 0.045, 0.132), 0.013),
    ]
    _create_festive_elf_hat(
        prefix="Sheep_ElfHat",
        base_pos=(0.010, -0.020, 0.108),
        base_rot=(math.radians(-10.0), math.radians(10.0), 0.0),
        brim_radius=0.096,
        stripe_pts=sheep_hat_pts,
        stripe_mats=[mat_hat_red, mat_hat_white, mat_hat_red, mat_hat_white, mat_hat_red, mat_hat_white],
        mat_white=mat_hat_white,
        pom_radius=0.042,
        parent=sheep_head,
        brim_puffs=10,
    )

    _bake_and_merge_children_by_material(sheep_head)
    _bake_and_merge_children_by_material(root)
    _ground_root_to_zero(root)
    return root


# ---------------------------------------------------------------------------
# 6. Courtyard_Deer (~1.48m tall) — Snowy-alpine reindeer in festive elf hat + golden neck bell
# ---------------------------------------------------------------------------

def _build_courtyard_deer(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    root = make_empty("Courtyard_Deer", (0.0, 0.0, 0.0))

    mat_fawn = mats["courtyard_fawn"]
    mat_snow_fur = mats["snow_white_fur"]
    mat_hoof = mats["hoof"]
    mat_antler = mats["antler"]
    mat_eye = mats["eye"]
    mat_shine = mats["eye_shine"]
    mat_nose = mats["nose"]
    mat_ear_in = mats["ear_inner"]
    mat_ribbon = mats["ribbon_red"]
    mat_bell = mats["bell_brass"]
    mat_hat_red = mats["hat_red"]
    mat_hat_green = mats["hat_green"]
    mat_hat_white = mats["hat_white"]

    # --- Sculpted Warm Fawn-Brown Strolling Reindeer Torso ---
    body_pts = [
        (0.0, -0.31, 0.765, 0.122),
        (0.0, -0.18, 0.745, 0.175),
        (0.0,  0.02, 0.725, 0.178),
        (0.0,  0.22, 0.742, 0.176),
        (0.0,  0.35, 0.755, 0.128),
    ]
    create_tapered_curve_tube(
        "CDeer_TorsoMain", body_pts, mat=mat_fawn, parent=root, bevel_res=7, curve_res=10
    )
    create_ellipsoid(
        "CDeer_Chest",
        radii=(0.158, 0.158, 0.170),
        location=(0.0, -0.23, 0.760),
        mat=mat_fawn,
        parent=root,
        segments=16,
        rings=10,
        subsurf=0,
    )
    create_ellipsoid(
        "CDeer_Rump",
        radii=(0.162, 0.162, 0.168),
        location=(0.0, 0.27, 0.748),
        mat=mat_fawn,
        parent=root,
        segments=16,
        rings=10,
        subsurf=0,
    )

    # --- Lush Snowy-White Winter Chest Ruff, Belly & Fluffy Tail Tuft ---
    create_ellipsoid(
        "CDeer_SnowChestMain",
        radii=(0.132, 0.145, 0.165),
        location=(0.0, -0.275, 0.735),
        rotation=(math.radians(15.0), 0.0, 0.0),
        mat=mat_snow_fur,
        parent=root,
        segments=14,
        rings=10,
        subsurf=0,
    )
    # Fluffy winter chest mane puffs along front brisket
    for ci, (cx, cy, cz, cr) in enumerate([
        ( 0.000, -0.355, 0.765, 0.068),
        (-0.068, -0.325, 0.745, 0.058),
        ( 0.068, -0.325, 0.745, 0.058),
        ( 0.000, -0.340, 0.665, 0.062),
    ]):
        create_ellipsoid(
            f"CDeer_ChestFluff_{ci}",
            radii=(cr * 1.05, cr * 0.90, cr * 1.08),
            location=(cx, cy, cz),
            mat=mat_snow_fur,
            parent=root,
            segments=10,
            rings=6,
            subsurf=0,
        )
    create_ellipsoid(
        "CDeer_SnowBelly",
        radii=(0.132, 0.265, 0.106),
        location=(0.0, 0.02, 0.630),
        mat=mat_snow_fur,
        parent=root,
        segments=14,
        rings=8,
        subsurf=0,
    )
    # Perky reindeer tail with bright snowy-white fluffy tuft!
    create_ellipsoid(
        "CDeer_TailTop",
        radii=(0.044, 0.088, 0.046),
        location=(0.0, 0.415, 0.828),
        rotation=(math.radians(40.0), 0.0, 0.0),
        mat=mat_fawn,
        parent=root,
        segments=12,
        rings=8,
        subsurf=0,
    )
    for ti, (tx, ty, tz, tr) in enumerate([
        ( 0.000, 0.415, 0.790, 0.056),
        ( 0.024, 0.445, 0.805, 0.038),
        (-0.024, 0.445, 0.805, 0.038),
        ( 0.000, 0.455, 0.775, 0.042),
    ]):
        create_ellipsoid(
            f"CDeer_TailWhiteTuft_{ti}",
            radii=(tr, tr * 1.10, tr),
            location=(tx, ty, tz),
            mat=mat_snow_fur,
            parent=root,
            segments=10,
            rings=6,
            subsurf=0,
        )

    # --- Four Articulated 2-Bone Strolling Legs (Hip + Bending Knee/Hock + Hoof at Z=0) ---
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"

        # Front leg (shoulder pivot at Z = 0.680, knee pivot at Z = 0.370)
        fx = side * 0.102
        fy_top = -0.205
        create_ellipsoid(
            f"CDeer_ShoulderBlend_{tag}",
            radii=(0.068, 0.088, 0.095),
            location=(fx * 0.92, fy_top + 0.01, 0.685),
            mat=mat_fawn,
            parent=root,
            segments=12,
            rings=8,
            subsurf=0,
        )
        fl_hip = make_empty(f"CDeer_Leg_F{tag}", (fx, fy_top, 0.680), parent=root)
        _create_limb_segment(
            f"CDeer_Upper_F{tag}",
            (0.0, 0.0, 0.02), 0.056,
            (0.0, -0.008, -0.310), 0.035,
            mat=mat_fawn, parent=fl_hip, segments=10, rings=5,
        )
        create_ellipsoid(
            f"CDeer_KneeCap_F{tag}",
            radii=(0.037, 0.037, 0.037),
            location=(0.0, -0.008, -0.310),
            mat=mat_fawn, parent=fl_hip, segments=9, rings=6, subsurf=0,
        )
        fl_shin = make_empty(f"CDeer_Shin_F{tag}", (0.0, -0.008, -0.310), parent=fl_hip)
        _create_limb_segment(
            f"CDeer_Lower_F{tag}",
            (0.0, 0.0, 0.0), 0.034,
            (0.0, 0.0, -0.315), 0.026,
            mat=mat_fawn, parent=fl_shin, segments=10, rings=5,
        )
        create_tapered_cylinder(
            f"CDeer_Hoof_F{tag}",
            r_bottom=0.034,
            r_top=0.027,
            height=0.062,
            location=(0.0, -0.005, -0.339),
            segments=12,
            bevel=0.004,
            mat=mat_hoof,
            parent=fl_shin,
        )
        _bake_and_merge_children_by_material(fl_shin)
        _bake_and_merge_children_by_material(fl_hip)

        # Hind leg (hip pivot at Z = 0.680, hock pivot at Z = 0.390)
        hx = side * 0.110
        hy_hip = 0.232
        create_ellipsoid(
            f"CDeer_HipBlend_{tag}",
            radii=(0.074, 0.096, 0.105),
            location=(hx * 0.94, hy_hip + 0.015, 0.685),
            mat=mat_fawn,
            parent=root,
            segments=12,
            rings=8,
            subsurf=0,
        )
        bl_hip = make_empty(f"CDeer_Leg_B{tag}", (hx, hy_hip, 0.680), parent=root)
        _create_limb_segment(
            f"CDeer_Upper_B{tag}",
            (0.0, 0.0, 0.02), 0.064,
            (0.0, 0.048, -0.290), 0.037,
            mat=mat_fawn, parent=bl_hip, segments=10, rings=5,
        )
        create_ellipsoid(
            f"CDeer_HockCap_B{tag}",
            radii=(0.039, 0.040, 0.039),
            location=(0.0, 0.048, -0.290),
            mat=mat_fawn, parent=bl_hip, segments=9, rings=6, subsurf=0,
        )
        bl_shin = make_empty(f"CDeer_Shin_B{tag}", (0.0, 0.048, -0.290), parent=bl_hip)
        _create_limb_segment(
            f"CDeer_Lower_B{tag}",
            (0.0, 0.0, 0.0), 0.035,
            (0.0, -0.022, -0.335), 0.027,
            mat=mat_fawn, parent=bl_shin, segments=10, rings=5,
        )
        create_tapered_cylinder(
            f"CDeer_Hoof_B{tag}",
            r_bottom=0.035,
            r_top=0.028,
            height=0.062,
            location=(0.0, -0.026, -0.359),
            segments=12,
            bevel=0.004,
            mat=mat_hoof,
            parent=bl_shin,
        )
        _bake_and_merge_children_by_material(bl_shin)
        _bake_and_merge_children_by_material(bl_hip)

    # --- Graceful Curved Neck + Snowy White Throat ---
    neck_pts = [
        (0.0, -0.22, 0.77, 0.118),
        (0.0, -0.275, 0.90, 0.090),
        (0.0, -0.315, 1.02, 0.074),
    ]
    create_tapered_curve_tube("CDeer_Neck", neck_pts, mat=mat_fawn, parent=root, bevel_res=6, curve_res=8)
    create_ellipsoid(
        "CDeer_NeckWhite",
        radii=(0.068, 0.058, 0.118),
        location=(0.0, -0.320, 0.905),
        rotation=(math.radians(16.0), 0.0, 0.0),
        mat=mat_snow_fur,
        parent=root,
        segments=12,
        rings=8,
        subsurf=0,
    )

    # --- Festive Crimson Satin Neck Ribbon + Bow + Gleaming Golden Jingle Bell! ---
    rib_pts = []
    n_rib = 20
    for k in range(n_rib + 1):
        ang = math.tau * k / n_rib
        px = math.cos(ang) * 0.098
        py = -0.272 + math.sin(ang) * 0.106
        pz = 0.875 + 0.018 * math.sin(ang)  # dips gently forward where the golden bell hangs!
        rib_pts.append((px, py, pz, 0.020))
    rib_collar = create_tapered_curve_tube(
        "CDeer_RibbonCollar", rib_pts, mat=mat_ribbon, parent=root, bevel_res=4, curve_res=4, fill_caps=False
    )
    # Flatten ribbon slightly vertically into a crisp satin band
    for v in rib_collar.data.vertices:
        v.co.z = 0.875 + (v.co.z - 0.875) * 1.15
    rib_collar.data.update()

    # Festive ribbon bow loops & fluttering ribbon tails at back-side of neck
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        create_ellipsoid(
            f"CDeer_BowLoop_{tag}",
            radii=(0.048, 0.022, 0.028),
            location=(side * 0.042, -0.158, 0.895),
            rotation=(math.radians(-12.0), side * math.radians(-22.0), side * math.radians(-25.0)),
            mat=mat_ribbon,
            parent=root,
            segments=10,
            rings=6,
            subsurf=0,
        )
        tail_r_pts = [
            (side * 0.012, -0.162, 0.888, 0.014),
            (side * 0.045, -0.145, 0.825, 0.016),
            (side * 0.068, -0.132, 0.755, 0.015),
        ]
        create_tapered_curve_tube(
            f"CDeer_BowTail_{tag}", tail_r_pts, mat=mat_ribbon, parent=root, bevel_res=3, curve_res=5
        )
    create_ellipsoid(
        "CDeer_BowKnot",
        radii=(0.020, 0.018, 0.020),
        location=(0.0, -0.165, 0.892),
        mat=mat_ribbon,
        parent=root,
        segments=10,
        rings=6,
        subsurf=0,
    )

    # Gleaming Golden Neck Jingle Bell suspended at front of crimson ribbon!
    bell_pos = (0.0, -0.398, 0.818)
    # Brass hanging ring
    create_tapered_cylinder(
        "CDeer_BellLoop",
        r_bottom=0.014,
        r_top=0.014,
        height=0.028,
        location=(0.0, -0.388, 0.858),
        segments=10,
        mat=mat_bell,
        parent=root,
    )
    # Plump festive jingle bell sphere + raised equator rim
    create_ellipsoid(
        "CDeer_BellBody",
        radii=(0.044, 0.044, 0.046),
        location=bell_pos,
        mat=mat_bell,
        parent=root,
        segments=16,
        rings=12,
        subsurf=0,
    )
    create_tapered_cylinder(
        "CDeer_BellRim",
        r_bottom=0.047,
        r_top=0.047,
        height=0.010,
        location=bell_pos,
        segments=16,
        mat=mat_bell,
        parent=root,
    )
    # Dark sleigh-bell acoustic slot accent on front-lower bell
    create_ellipsoid(
        "CDeer_BellSlot",
        radii=(0.012, 0.010, 0.012),
        location=(0.0, -0.438, 0.802),
        mat=mat_hoof,
        parent=root,
        segments=8,
        rings=6,
        subsurf=0,
    )

    # --- Deer_Head (separate child empty for grazing/nodding animation!) ---
    # Temporarily aliased in Blender to avoid collision with Spectator_Deer's Deer_Head,
    # then patched cleanly to exact "Deer_Head" in the exported GLB JSON!
    deer_head = make_empty("Courtyard_Deer_Head__ALIAS", (0.0, -0.315, 1.025), parent=root)

    # Warm fawn cranium & graceful snout facing -Y
    create_ellipsoid(
        "CDeer_Cranium",
        radii=(0.100, 0.120, 0.100),
        location=(0.0, -0.01, 0.068),
        mat=mat_fawn,
        parent=deer_head,
        segments=16,
        rings=12,
        subsurf=0,
    )
    create_ellipsoid(
        "CDeer_Snout",
        radii=(0.068, 0.120, 0.064),
        location=(0.0, -0.120, 0.034),
        rotation=(math.radians(8.0), 0.0, 0.0),
        mat=mat_fawn,
        parent=deer_head,
        segments=14,
        rings=10,
        subsurf=0,
    )
    # Snowy-white lower muzzle & chin
    create_ellipsoid(
        "CDeer_MuzzleWhite",
        radii=(0.058, 0.090, 0.045),
        location=(0.0, -0.128, 0.005),
        rotation=(math.radians(8.0), 0.0, 0.0),
        mat=mat_snow_fur,
        parent=deer_head,
        segments=12,
        rings=8,
        subsurf=0,
    )
    # Glossy button nose
    create_ellipsoid(
        "CDeer_Nose",
        radii=(0.034, 0.026, 0.025),
        location=(0.0, -0.232, 0.046),
        mat=mat_nose,
        parent=deer_head,
        segments=12,
        rings=8,
        subsurf=0,
    )

    # Bright expressive eyes with storybook catchlights
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        _add_expressive_eye(
            f"CDeer_Eye_{tag}",
            pos=(side * 0.078, -0.078, 0.082),
            radius=0.025,
            look_dir=(side * 0.45, -0.88, 0.12),
            mat_eye=mat_eye,
            mat_shine=mat_shine,
            parent=deer_head,
        )

    # Alert reindeer ears flaring gracefully outward
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        ear_rot = (math.radians(-10.0), side * math.radians(62.0), side * math.radians(16.0))
        _create_pointed_ear(
            f"CDeer_Ear_{tag}",
            width=0.048,
            thickness=0.022,
            height=0.145,
            location=(side * 0.084, 0.022, 0.114),
            rotation=ear_rot,
            mat=mat_fawn,
            parent=deer_head,
            cup_forward=0.012,
            tip_sharpness=0.18,
        )
        _create_pointed_ear(
            f"CDeer_EarIn_{tag}",
            width=0.028,
            thickness=0.012,
            height=0.105,
            location=(side * 0.087, 0.010, 0.115),
            rotation=ear_rot,
            mat=mat_ear_in,
            parent=deer_head,
            cup_forward=0.005,
            tip_sharpness=0.18,
        )

    # --- Graceful Wide-Swept Branched Reindeer Antlers (reaching ~1.48m world Z, framing the elf hat!) ---
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        # Sweeping wide enough at base (±0.068 -> ±0.24) so the festive elf hat nestles cleanly between them!
        beam_pts = [
            (side * 0.062,  0.012, 0.145, 0.018),
            (side * 0.140,  0.042, 0.240, 0.016),
            (side * 0.215,  0.032, 0.345, 0.013),
            (side * 0.242, -0.025, 0.420, 0.010),
            (side * 0.205, -0.082, 0.455, 0.007),
        ]
        create_tapered_curve_tube(
            f"CDeer_AntlerBeam_{tag}", beam_pts, mat=mat_antler, parent=deer_head, bevel_res=4, curve_res=7
        )
        brow_pts = [
            (side * 0.110,  0.030, 0.200, 0.012),
            (side * 0.135, -0.038, 0.252, 0.009),
            (side * 0.122, -0.098, 0.288, 0.006),
        ]
        create_tapered_curve_tube(
            f"CDeer_AntlerBrow_{tag}", brow_pts, mat=mat_antler, parent=deer_head, bevel_res=3, curve_res=5
        )
        tine2_pts = [
            (side * 0.195,  0.035, 0.322, 0.011),
            (side * 0.172,  0.018, 0.390, 0.008),
            (side * 0.148, -0.020, 0.435, 0.006),
        ]
        create_tapered_curve_tube(
            f"CDeer_AntlerFork_{tag}", tine2_pts, mat=mat_antler, parent=deer_head, bevel_res=3, curve_res=5
        )
        tine3_pts = [
            (side * 0.228,  0.010, 0.382, 0.009),
            (side * 0.272,  0.042, 0.428, 0.007),
            (side * 0.288,  0.055, 0.455, 0.005),
        ]
        create_tapered_curve_tube(
            f"CDeer_AntlerRear_{tag}", tine3_pts, mat=mat_antler, parent=deer_head, bevel_res=3, curve_res=5
        )

    # --- Cute Red-Green-White Striped New Year Elf Hat Nestled Between the Antlers! ---
    deer_hat_pts = [
        (( 0.000, 0.000, 0.010), 0.068),
        ((-0.010, 0.010, 0.072), 0.060),
        ((-0.024, 0.026, 0.132), 0.050),
        ((-0.042, 0.048, 0.186), 0.040),
        ((-0.064, 0.080, 0.226), 0.030),
        ((-0.084, 0.118, 0.242), 0.020),
        ((-0.098, 0.155, 0.224), 0.012),
    ]
    _create_festive_elf_hat(
        prefix="CDeer_ElfHat",
        base_pos=(0.0, 0.004, 0.150),
        base_rot=(math.radians(-8.0), math.radians(-5.0), 0.0),
        brim_radius=0.070,
        stripe_pts=deer_hat_pts,
        stripe_mats=[mat_hat_red, mat_hat_green, mat_hat_white, mat_hat_red, mat_hat_green, mat_hat_white],
        mat_white=mat_hat_white,
        pom_radius=0.034,
        parent=deer_head,
        brim_puffs=9,
    )

    _bake_and_merge_children_by_material(deer_head)
    _bake_and_merge_children_by_material(root)
    _ground_root_to_zero(root)
    return root


def _patch_glb_node_names(glb_path: str, rename_map: dict[str, str]) -> None:
    """Safely rename specific glTF node names inside an exported GLB binary JSON chunk.

    Allows multiple sibling root hierarchies (Spectator_Deer & Courtyard_Deer) to each
    expose an exact 'Deer_Head' child node name without Blender's global '.001' suffix.
    """
    with open(glb_path, "rb") as f:
        data = f.read()

    magic, version, _total_len = struct.unpack_from("<4sII", data, 0)
    if magic != b"glTF" or version != 2:
        raise ValueError(f"Not a valid GLB 2.0 file: {glb_path}")

    json_len, json_type = struct.unpack_from("<I4s", data, 12)
    if json_type != b"JSON":
        raise ValueError("Missing JSON chunk in GLB")

    json_start = 20
    json_end = json_start + json_len
    rest = data[json_end:]

    gltf = json.loads(data[json_start:json_end].decode("utf-8"))
    renamed = 0
    for node in gltf.get("nodes", []):
        old = node.get("name")
        if old in rename_map:
            node["name"] = rename_map[old]
            renamed += 1

    if renamed == 0:
        return

    new_json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    pad = (4 - (len(new_json_bytes) % 4)) % 4
    new_json_bytes += b" " * pad

    new_total_len = 12 + 8 + len(new_json_bytes) + len(rest)
    out = bytearray()
    out += struct.pack("<4sII", b"glTF", 2, new_total_len)
    out += struct.pack("<I4s", len(new_json_bytes), b"JSON")
    out += new_json_bytes
    out += rest

    with open(glb_path, "wb") as f:
        f.write(out)
    print(f"[GLB PATCH] Renamed {renamed} node(s) in {glb_path}: {rename_map}")


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

def build_wildlife(output_path: str):
    clear_scene()

    # Rich, crisp storybook PBR materials (linear RGB)
    # Material names follow PBRTextures.ts conventions:
    # - Wildlife_Fur_* -> soft fur relief while preserving rich base colors
    # - Wildlife_Wool_*, Wildlife_Hat_*, Wildlife_Scarf* -> knitted wool relief
    # - Wildlife_Eye*, Wildlife_Nose*, Wildlife_Hoof, Wildlife_Snow, Wildlife_Bell_Brass, Wildlife_Ribbon_* -> glossy/crisp
    # - Wildlife_StumpBark -> natural bark relief
    mats = {
        "deer_coat": make_material("Wildlife_Fur_DeerChestnut", (0.34, 0.20, 0.12), roughness=0.85),
        "cream": make_material("Wildlife_Fur_Cream", (0.86, 0.80, 0.70), roughness=0.88),
        "squirrel_fur": make_material("Wildlife_Fur_SquirrelRed", (0.56, 0.17, 0.05), roughness=0.84),
        "fox_orange": make_material("Wildlife_Fur_FoxOrange", (0.64, 0.19, 0.045), roughness=0.85),
        "white": make_material("Wildlife_Fur_White", (0.94, 0.94, 0.95), roughness=0.88),
        "hare_white": make_material("Wildlife_Fur_HareWhite", (0.93, 0.94, 0.97), roughness=0.89),
        "hare_cream": make_material("Wildlife_Fur_HareCream", (0.88, 0.86, 0.84), roughness=0.90),
        "dark_fur": make_material("Wildlife_Fur_Dark", (0.042, 0.036, 0.036), roughness=0.82),
        "ear_inner": make_material("Wildlife_EarInner", (0.68, 0.44, 0.36), roughness=0.82),
        "pink_ear": make_material("Wildlife_PinkEar", (0.82, 0.48, 0.50), roughness=0.80),
        "antler": make_material("Wildlife_Antler", (0.14, 0.085, 0.052), roughness=0.62),
        "hoof": make_material("Wildlife_Hoof", (0.04, 0.035, 0.035), roughness=0.40),
        "nose": make_material("Wildlife_Nose", (0.025, 0.022, 0.022), roughness=0.18, coat=0.85, coat_roughness=0.08),
        "pink_nose": make_material("Wildlife_Nose_Pink", (0.78, 0.32, 0.38), roughness=0.30, coat=0.45, coat_roughness=0.12),
        "eye": make_material("Wildlife_Eye", (0.015, 0.015, 0.02), roughness=0.10, coat=1.0, coat_roughness=0.04),
        "eye_white": make_material("Wildlife_EyeWhite", (0.97, 0.97, 0.98), roughness=0.16),
        "eye_shine": make_material("Wildlife_EyeShine", (0.98, 0.98, 1.0), roughness=0.12),
        "scarf_red": make_material("Wildlife_Scarf_Red", (0.70, 0.06, 0.08), roughness=0.88),
        "scarf_green": make_material("Wildlife_Scarf_Green", (0.09, 0.30, 0.14), roughness=0.88),
        "scarf_cream": make_material("Wildlife_Scarf_Cream", (0.90, 0.87, 0.80), roughness=0.88),
        "stump_bark": make_material("Wildlife_StumpBark", (0.20, 0.12, 0.07), roughness=0.92),
        "stump_wood": make_material("Wildlife_StumpWood", (0.58, 0.42, 0.25), roughness=0.82),
        "snow": make_material("Wildlife_Snow", (0.94, 0.97, 1.0), roughness=0.90),
        "pinecone": make_material("Wildlife_Pinecone", (0.24, 0.13, 0.06), roughness=0.78),
        # Courtyard Sheep & Courtyard Deer festive materials (rich saturated linear RGB!)
        "sheep_wool": make_material("Wildlife_Wool_SheepCream", (0.90, 0.86, 0.76), roughness=0.92),
        "sheep_face": make_material("Wildlife_Fur_SheepFace", (0.085, 0.052, 0.038), roughness=0.82),
        "cheek_rosy": make_material("Wildlife_Cheek_Rosy", (0.76, 0.18, 0.22), roughness=0.72),
        "courtyard_fawn": make_material("Wildlife_Fur_CourtyardFawn", (0.36, 0.18, 0.072), roughness=0.85),
        "snow_white_fur": make_material("Wildlife_Fur_SnowWhite", (0.95, 0.96, 0.98), roughness=0.89),
        "hat_red": make_material("Wildlife_Hat_Red", (0.56, 0.012, 0.018), roughness=0.86),
        "hat_green": make_material("Wildlife_Hat_Green", (0.020, 0.18, 0.045), roughness=0.86),
        "hat_white": make_material("Wildlife_Hat_White", (0.96, 0.96, 0.98), roughness=0.91),
        "ribbon_red": make_material("Wildlife_Ribbon_Red", (0.58, 0.012, 0.018), roughness=0.32, coat=0.45),
        "bell_brass": make_material("Wildlife_Bell_Brass", (0.90, 0.58, 0.08), roughness=0.20, metallic=0.90, coat=0.35),
    }

    _build_spectator_deer(mats)
    _build_spectator_squirrel(mats)
    _build_spectator_fox(mats)
    _build_spectator_hare(mats)
    _build_courtyard_sheep(mats)
    _build_courtyard_deer(mats)

    export_glb(output_path)
    _patch_glb_node_names(output_path, {"Courtyard_Deer_Head__ALIAS": "Deer_Head"})


if __name__ == "__main__":
    build_wildlife("public/assets/wildlife.glb")

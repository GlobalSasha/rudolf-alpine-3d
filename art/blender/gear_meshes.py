"""Shared high-craft Blender mesh builders for:
1. Burton After School Special Snowboard (exact topsheet + turquoise BURTON base textures packed into GLB)
2. Elan ACE Carving Skis (exact lime-teal-cobalt gradient + elan/ACE graphics + toe/heel bindings)
3. Wooden Alpine Davos Toboggan Sled (oak runners, steel runner strips, slatted deck, crimson cushion, steering rope)
4. Festive Alpine Snow Saucer (glossy crimson bowl, gold rim & embossed snowflake star, black-and-gold grip handles)

Used identically across build_rudolf.py and build_props.py so gear in the game looks 100% consistent!
"""

import math
import os
import bpy
import bmesh
from mathutils import Vector

from common import (
    make_material,
    make_empty,
    create_ellipsoid,
    create_rounded_box,
    create_tapered_cylinder,
    create_capsule,
    create_tapered_curve_tube,
    set_smooth,
    assign_material,
    link_obj,
)

_TEX_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "public", "assets", "textures")
)


def _make_textured_material(
    name: str,
    image_filename: str,
    roughness: float = 0.22,
    coat: float = 0.85,
    fallback_rgb=(0.2, 0.7, 0.8),
) -> bpy.types.Material:
    mat = bpy.data.materials.get(name)
    if mat is not None:
        return mat

    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = 0.08

    img_path = os.path.join(_TEX_DIR, image_filename)
    if os.path.exists(img_path):
        img = bpy.data.images.load(img_path, check_existing=True)
        try:
            img.pack()
        except Exception:
            pass
        tex_node = nt.nodes.new("ShaderNodeTexImage")
        tex_node.image = img
        tex_node.extension = "EXTEND"
        nt.links.new(tex_node.outputs["Color"], bsdf.inputs["Base Color"])
    else:
        bsdf.inputs["Base Color"].default_value = (*fallback_rgb, 1.0)
    return mat


def _build_curved_deck_mesh(
    name: str,
    length: float,
    width_tip: float,
    width_waist: float,
    thickness: float,
    nose_lift: float,
    tail_lift: float,
    nose_len: float,
    tail_len: float,
    mat_top: bpy.types.Material,
    mat_base: bpy.types.Material,
    mat_edge: bpy.types.Material,
    parent: bpy.types.Object,
    is_ski: bool = False,
) -> bpy.types.Object:
    """Build a sculpted curved twin-tip snowboard or carving ski deck along Blender Y.
    -Y = nose/tip (glTF +Z downhill!), +Y = tail (glTF -Z), +Z = up (glTF +Y).
    UV convention (Blender): v=1 at nose (-Y, top of image), v=0 at tail (+Y, bottom of image).
    """
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()

    half_l = length * 0.5
    n_len = 40
    # Cross-section stations across width (-1 .. +1) for rounded bevel look
    u_fracs = (-1.0, -0.5, 0.0, 0.5, 1.0)

    top_grid = []
    bot_grid = []

    for iy in range(n_len + 1):
        s = iy / n_len  # 0 = nose (-half_l), 1 = tail (+half_l)
        y = -half_l + s * length

        # Exact snowboard / ski silhouette width curve
        dist_nose = y + half_l  # 0 at nose
        dist_tail = half_l - y  # 0 at tail

        if dist_nose < nose_len:
            tn = max(0.0, min(1.0, dist_nose / nose_len))
            # Smooth rounded tip (elliptical curve)
            hw = (width_tip * 0.5) * math.sqrt(max(0.002, 1.0 - (1.0 - tn) ** 2))
            z_curve = nose_lift * ((1.0 - tn) ** 2.05)
        elif dist_tail < tail_len:
            tt = max(0.0, min(1.0, dist_tail / tail_len))
            if is_ski:
                # Slightly squared carving ski tail
                hw = (width_tip * 0.45) * (0.62 + 0.38 * math.sqrt(max(0.002, 1.0 - (1.0 - tt) ** 2)))
            else:
                # True twin-tip rounded snowboard tail
                hw = (width_tip * 0.5) * math.sqrt(max(0.002, 1.0 - (1.0 - tt) ** 2))
            z_curve = tail_lift * ((1.0 - tt) ** 2.05)
        else:
            # Smooth hourglass sidecut waist
            mid_span = max(0.01, length - nose_len - tail_len)
            tm = (dist_nose - nose_len) / mid_span  # 0..1
            waist_t = math.sin(tm * math.pi)
            hw = (width_tip * 0.5) * (1.0 - waist_t) + (width_waist * 0.5) * waist_t
            # Subtle camber arch in center
            z_curve = 0.004 * waist_t

        # Slightly thinner at extreme tips
        tip_thin = 1.0 - 0.35 * max(
            0.0,
            1.0 - dist_nose / max(0.05, nose_len),
            1.0 - dist_tail / max(0.05, tail_len),
        )
        t_local = thickness * tip_thin

        row_top = []
        row_bot = []
        for uf in u_fracs:
            x = uf * hw
            # Subtle convex crown on topsheet
            crown = 0.0025 * (1.0 - uf * uf)
            v_top = bm.verts.new((x, y, z_curve + t_local + crown))
            v_bot = bm.verts.new((x, y, z_curve))
            row_top.append(v_top)
            row_bot.append(v_bot)
        top_grid.append(row_top)
        bot_grid.append(row_bot)

    def map_uv(x: float, y: float, mirror_u: bool = False):
        # Map x across full max board width so circular nose/tail graphics never pinch!
        u = 0.5 + x / max(0.001, width_tip)
        if mirror_u:
            u = 1.0 - u
        # v = 1 at nose (-half_l -> top of PNG), v = 0 at tail (+half_l -> bottom of PNG)
        v = 1.0 - (y + half_l) / length
        return (max(0.004, min(0.996, u)), max(0.004, min(0.996, v)))

    # Slot 0: Topsheet faces (+Z normal)
    for iy in range(n_len):
        for ix in range(len(u_fracs) - 1):
            v00 = top_grid[iy][ix]
            v10 = top_grid[iy][ix + 1]
            v11 = top_grid[iy + 1][ix + 1]
            v01 = top_grid[iy + 1][ix]
            f = bm.faces.new((v00, v01, v11, v10))
            f.material_index = 0
            for loop in f.loops:
                loop[uv_layer].uv = map_uv(loop.vert.co.x, loop.vert.co.y, mirror_u=False)

    # Slot 1: Base / underside faces (-Z normal)
    for iy in range(n_len):
        for ix in range(len(u_fracs) - 1):
            v00 = bot_grid[iy][ix]
            v10 = bot_grid[iy][ix + 1]
            v11 = bot_grid[iy + 1][ix + 1]
            v01 = bot_grid[iy + 1][ix]
            f = bm.faces.new((v00, v10, v11, v01))
            f.material_index = 1
            for loop in f.loops:
                loop[uv_layer].uv = map_uv(loop.vert.co.x, loop.vert.co.y, mirror_u=is_ski)

    # Slot 2: Left & Right sidewalls + Nose & Tail tip caps
    last_ix = len(u_fracs) - 1
    for iy in range(n_len):
        # Left edge
        f_l = bm.faces.new((bot_grid[iy][0], bot_grid[iy + 1][0], top_grid[iy + 1][0], top_grid[iy][0]))
        f_l.material_index = 2
        # Right edge
        f_r = bm.faces.new(
            (bot_grid[iy][last_ix], top_grid[iy][last_ix], top_grid[iy + 1][last_ix], bot_grid[iy + 1][last_ix])
        )
        f_r.material_index = 2

    # Nose & tail edge closures
    for ix in range(last_ix):
        fn = bm.faces.new((bot_grid[0][ix], top_grid[0][ix], top_grid[0][ix + 1], bot_grid[0][ix + 1]))
        fn.material_index = 2
        ft = bm.faces.new(
            (bot_grid[n_len][ix], bot_grid[n_len][ix + 1], top_grid[n_len][ix + 1], top_grid[n_len][ix])
        )
        ft.material_index = 2

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    mesh.materials.append(mat_top)
    mesh.materials.append(mat_base)
    mesh.materials.append(mat_edge)

    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, parent)
    set_smooth(obj, True)
    return obj


def create_burton_snowboard(
    name: str,
    parent: bpy.types.Object,
    length: float = 1.48,
    width: float = 0.295,
    with_bindings: bool = True,
) -> bpy.types.Object:
    """Burton After School Special twin-tip snowboard along Blender Y (-Y nose = glTF +Z)."""
    mat_top = _make_textured_material(
        "Snowboard_BurtonTop", "snowboard_top.png", roughness=0.22, coat=0.9, fallback_rgb=(0.72, 0.86, 0.84)
    )
    mat_base = _make_textured_material(
        "Snowboard_BurtonBase", "snowboard_base.png", roughness=0.16, coat=0.95, fallback_rgb=(0.24, 0.77, 0.84)
    )
    mat_edge = make_material("Snowboard_Sidewall", (0.08, 0.10, 0.12), roughness=0.35, metallic=0.45)

    deck = _build_curved_deck_mesh(
        name=f"{name}_Deck",
        length=length,
        width_tip=width,
        width_waist=width * 0.86,
        thickness=0.019,
        nose_lift=0.068,
        tail_lift=0.068,
        nose_len=0.24,
        tail_len=0.24,
        mat_top=mat_top,
        mat_base=mat_base,
        mat_edge=mat_edge,
        parent=parent,
        is_ski=False,
    )

    if with_bindings:
        mat_bind = make_material("Snowboard_BindingBlack", (0.08, 0.09, 0.11), roughness=0.42, metallic=0.15)
        mat_coral = make_material("Snowboard_BindingCoral", (0.94, 0.36, 0.30), roughness=0.32, coat=0.6)

        # Regular duck-stance bindings at Y = -0.24 (glTF +Z front) and Y = +0.24 (glTF -Z back)
        for b_tag, y_pos, duck_deg in [("Front", -0.24, 15.0), ("Back", 0.24, -12.0)]:
            yaw_rad = math.radians(90.0 + duck_deg)
            create_rounded_box(
                f"{name}_BindingBase_{b_tag}",
                size=(0.138, 0.235, 0.032),
                location=(0.0, y_pos, 0.032),
                rotation=(0.0, 0.0, yaw_rad),
                bevel=0.007,
                mat=mat_bind,
                parent=parent,
            )
            # Sleek curved black highback on +X heel side with coral-red accent bar
            create_rounded_box(
                f"{name}_Highback_{b_tag}",
                size=(0.026, 0.122, 0.145),
                location=(0.102, y_pos, 0.098),
                rotation=(0.0, math.radians(-12.0), math.radians(duck_deg)),
                bevel=0.007,
                mat=mat_bind,
                parent=parent,
            )
            create_rounded_box(
                f"{name}_Strap_{b_tag}",
                size=(0.125, 0.042, 0.022),
                location=(-0.015, y_pos, 0.068),
                rotation=(0.0, 0.0, math.radians(duck_deg)),
                bevel=0.006,
                mat=mat_coral,
                parent=parent,
            )

    return deck


def create_elan_ski(
    name: str,
    parent: bpy.types.Object,
    length: float = 1.62,
    width: float = 0.108,
    with_binding: bool = True,
) -> bpy.types.Object:
    """Elan ACE carving ski along Blender Y (-Y tip = glTF +Z) with lime-teal-cobalt graphics."""
    mat_top = _make_textured_material(
        "Ski_ElanTop", "ski_elan_top.png", roughness=0.20, coat=0.92, fallback_rgb=(0.45, 0.82, 0.28)
    )
    mat_base = _make_textured_material(
        "Ski_ElanBase", "ski_elan_base.png", roughness=0.16, coat=0.90, fallback_rgb=(0.10, 0.13, 0.18)
    )
    mat_edge = make_material("Ski_Sidewall", (0.10, 0.28, 0.62), roughness=0.28, metallic=0.35)

    deck = _build_curved_deck_mesh(
        name=f"{name}_Deck",
        length=length,
        width_tip=width,
        width_waist=width * 0.78,
        thickness=0.016,
        nose_lift=0.088,
        tail_lift=0.016,
        nose_len=0.22,
        tail_len=0.10,
        mat_top=mat_top,
        mat_base=mat_base,
        mat_edge=mat_edge,
        parent=parent,
        is_ski=True,
    )

    if with_binding:
        mat_bind = make_material("Ski_BindingBlack", (0.09, 0.10, 0.12), roughness=0.38, metallic=0.22)
        mat_silver = make_material("Ski_BindingSilver", (0.76, 0.80, 0.85), roughness=0.25, metallic=0.82)

        # Low-profile rail plate
        create_rounded_box(
            f"{name}_BindRail",
            size=(0.068, 0.34, 0.016),
            location=(0.0, 0.02, 0.024),
            bevel=0.004,
            mat=mat_bind,
            parent=parent,
        )
        # Sculpted front toe piece (Elan E4.5 style)
        create_rounded_box(
            f"{name}_BindToe",
            size=(0.078, 0.115, 0.052),
            location=(0.0, -0.11, 0.046),
            rotation=(math.radians(8.0), 0.0, 0.0),
            bevel=0.010,
            mat=mat_bind,
            parent=parent,
        )
        create_rounded_box(
            f"{name}_BindToeClip",
            size=(0.054, 0.042, 0.012),
            location=(0.0, -0.12, 0.072),
            bevel=0.003,
            mat=mat_silver,
            parent=parent,
        )
        # Elevated angled heel piece
        create_rounded_box(
            f"{name}_BindHeel",
            size=(0.072, 0.125, 0.078),
            location=(0.0, 0.15, 0.058),
            rotation=(math.radians(-16.0), 0.0, 0.0),
            bevel=0.010,
            mat=mat_bind,
            parent=parent,
        )
        create_rounded_box(
            f"{name}_BindHeelArm",
            size=(0.044, 0.058, 0.018),
            location=(0.0, 0.18, 0.096),
            rotation=(math.radians(-22.0), 0.0, 0.0),
            bevel=0.004,
            mat=mat_silver,
            parent=parent,
        )

    return deck


# ---------------------------------------------------------------------------
# 3. Classic Swiss / Davos Wooden Alpine Toboggan Sled
# ---------------------------------------------------------------------------

def _sweep_beveled_rect_along_yz(
    name: str,
    x_center: float,
    curve_yz: list[tuple[float, float]],
    half_w: float,
    n_lo: float,
    n_hi: float,
    bevel_frac: float,
    mat: bpy.types.Material,
    parent: bpy.types.Object,
) -> bpy.types.Object:
    """Sweep a beveled rectangular cross-section along a 2D curve in the YZ plane.

    The inward normal at each point is computed as (+tz, -ty) where (ty, tz) is the
    unit tangent along the curve (so along -Y, inward normal points +Z).
    Offset along inward normal spans [n_lo, n_hi]; width along X spans [-half_w, +half_w].
    """
    bm = bmesh.new()
    n_pts = len(curve_yz)

    # 8-point chamfered/beveled rectangle profile in (dx, dn)
    h = n_hi - n_lo
    bx = min(half_w * 0.45, half_w * bevel_frac)
    bn = min(h * 0.45, h * bevel_frac)
    profile = [
        (-half_w + bx, n_lo),
        (half_w - bx, n_lo),
        (half_w, n_lo + bn),
        (half_w, n_hi - bn),
        (half_w - bx, n_hi),
        (-half_w + bx, n_hi),
        (-half_w, n_hi - bn),
        (-half_w, n_lo + bn),
    ]
    n_prof = len(profile)

    rings = []
    for i in range(n_pts):
        y, z = curve_yz[i]
        if i == 0:
            dy = curve_yz[1][0] - y
            dz = curve_yz[1][1] - z
        elif i == n_pts - 1:
            dy = y - curve_yz[i - 1][0]
            dz = z - curve_yz[i - 1][1]
        else:
            dy = curve_yz[i + 1][0] - curve_yz[i - 1][0]
            dz = curve_yz[i + 1][1] - curve_yz[i - 1][1]
        t_len = max(1e-6, math.hypot(dy, dz))
        ty, tz = dy / t_len, dz / t_len
        # Inward normal: for tangent (-1, 0), (+tz, -ty) = (0, +1) (+Z upward!)
        ny, nz = tz, -ty

        ring = []
        for dx, dn in profile:
            ring.append(bm.verts.new((x_center + dx, y + ny * dn, z + nz * dn)))
        rings.append(ring)

    for i in range(n_pts - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for j in range(n_prof):
            jn = (j + 1) % n_prof
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))

    # Cap start and end cleanly
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, parent)
    set_smooth(obj, True)
    assign_material(obj, mat)
    return obj


def _create_quilted_cushion(
    name: str,
    width: float,
    length: float,
    thickness: float,
    location: tuple[float, float, float],
    mat: bpy.types.Material,
    parent: bpy.types.Object,
) -> bpy.types.Object:
    """Create a cozy plump quilted alpine sled seat cushion resting cleanly on the wood slats."""
    bm = bmesh.new()
    nx, ny = 18, 26
    half_w = width * 0.5
    half_l = length * 0.5

    top_grid = []
    bot_grid = []
    for iy in range(ny + 1):
        v = (iy / ny) * 2.0 - 1.0  # -1..+1
        y = v * half_l
        # Gentle 4-channel quilting bolster waves along length
        quilt = 0.0045 * (0.5 + 0.5 * math.cos((iy / ny) * math.tau * 4.0))
        row_t = []
        row_b = []
        for ix in range(nx + 1):
            u = (ix / nx) * 2.0 - 1.0  # -1..+1
            # Soft superellipse corner rounding
            r4 = u ** 4 + v ** 4
            corner_scale = 1.0 / (max(1.0, r4) ** 0.25)
            u_c = u * corner_scale
            v_c = v * corner_scale
            x = u_c * half_w
            yc = v_c * half_l

            edge_dist = max(0.0, 1.0 - min(1.0, math.hypot(u_c ** 2, v_c ** 2)))
            dome = math.sqrt(max(0.02, 1.0 - 0.82 * (u_c ** 2 + v_c ** 2) * 0.5))
            # Soft tufted cushion profile: flat stable base + plump rounded crown + quilt ridges
            z_bot = 0.004 * (1.0 - edge_dist)
            z_top = thickness * (0.28 + 0.72 * dome) + quilt * edge_dist
            row_t.append(bm.verts.new((x, yc, z_top)))
            row_b.append(bm.verts.new((x, yc, z_bot)))
        top_grid.append(row_t)
        bot_grid.append(row_b)

    for iy in range(ny):
        for ix in range(nx):
            bm.faces.new((top_grid[iy][ix], top_grid[iy + 1][ix], top_grid[iy + 1][ix + 1], top_grid[iy][ix + 1]))
            bm.faces.new((bot_grid[iy][ix], bot_grid[iy][ix + 1], bot_grid[iy + 1][ix + 1], bot_grid[iy + 1][ix]))

    # Side perimeter stitching seams
    for ix in range(nx):
        bm.faces.new((bot_grid[0][ix], top_grid[0][ix], top_grid[0][ix + 1], bot_grid[0][ix + 1]))
        bm.faces.new((bot_grid[ny][ix], bot_grid[ny][ix + 1], top_grid[ny][ix + 1], top_grid[ny][ix]))
    for iy in range(ny):
        bm.faces.new((bot_grid[iy][0], bot_grid[iy + 1][0], top_grid[iy + 1][0], top_grid[iy][0]))
        bm.faces.new((bot_grid[iy][nx], top_grid[iy][nx], top_grid[iy + 1][nx], bot_grid[iy + 1][nx]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    link_obj(obj, parent)
    set_smooth(obj, True)
    assign_material(obj, mat)
    return obj


def _create_torus_mesh(
    name: str,
    major_r: float,
    minor_r: float,
    location: tuple[float, float, float],
    mat: bpy.types.Material,
    parent: bpy.types.Object,
    major_seg: int = 48,
    minor_seg: int = 12,
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> bpy.types.Object:
    """Create a smooth closed torus ring."""
    bm = bmesh.new()
    rings = []
    for i in range(major_seg):
        au = math.tau * i / major_seg
        cu, su = math.cos(au), math.sin(au)
        ring = []
        for j in range(minor_seg):
            av = math.tau * j / minor_seg
            r = major_r + minor_r * math.cos(av)
            z = minor_r * math.sin(av)
            ring.append(bm.verts.new((r * cu, r * su, z)))
        rings.append(ring)

    for i in range(major_seg):
        inext = (i + 1) % major_seg
        for j in range(minor_seg):
            jnext = (j + 1) % minor_seg
            bm.faces.new((rings[i][j], rings[inext][j], rings[inext][jnext], rings[i][jnext]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    obj.rotation_euler = rotation
    link_obj(obj, parent)
    set_smooth(obj, True)
    assign_material(obj, mat)
    return obj


def create_alpine_sled(
    name: str = "Rudolf_Sled",
    parent: bpy.types.Object | None = None,
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> bpy.types.Object:
    """Build a classic Swiss Davos wooden Alpine toboggan sled grounded strictly at Z=0.

    Orientation: -Y forward (glTF +Z downhill), +Y rear, +Z up.
    Dimensions: length ≈ 1.25m, width ≈ 0.56m, seat/cushion height ≈ 0.28m.
    Materials: Sled_Wood, Sled_Steel, Sled_CushionRed, Sled_Rope.
    """
    sled_root = make_empty(name, location, parent=parent)

    mat_wood = make_material("Sled_Wood", (0.30, 0.13, 0.038), roughness=0.46, coat=0.28)
    mat_steel = make_material("Sled_Steel", (0.76, 0.80, 0.86), roughness=0.22, metallic=0.85)
    mat_cushion = make_material("Sled_CushionRed", (0.52, 0.014, 0.020), roughness=0.82)
    mat_rope = make_material("Sled_Rope", (0.64, 0.48, 0.26), roughness=0.88)

    # --- 1. Curved Oak Runners + Shiny Steel Underside Strips (bottom strictly at Z=0.000) ---
    # Sampled curve in YZ plane from rear (+Y) forward (-Y) and curving smoothly up into Davos horns
    curve_yz: list[tuple[float, float]] = [
        (0.56, 0.014),
        (0.535, 0.004),
        (0.50, 0.000),
        (0.32, 0.000),
        (0.12, 0.000),
        (-0.08, 0.000),
        (-0.28, 0.000),
    ]
    # Smooth C1 elliptical front upturn arc: center (-0.28, 0.18), Ry=0.38, Rz=0.18
    # theta = -90° starts at (-0.28, 0.000) tangent purely along -Y!
    y_c, z_c = -0.28, 0.18
    r_y, r_z = 0.38, 0.18
    n_arc = 18
    for k in range(1, n_arc + 1):
        theta = math.radians(-90.0 + (142.0 * k / n_arc))  # -90° -> +52° classic curled horn
        py = y_c - r_y * math.cos(theta)
        pz = z_c + r_z * math.sin(theta)
        curve_yz.append((py, pz))

    # Steel runner runs along the full gliding underside up past the front nose bend
    steel_yz = curve_yz[:-3]

    runner_x = 0.236
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        sx = side * runner_x
        # Oak curved runner sitting cleanly on top of the 6mm steel shoe (z = 0.006 .. 0.042)
        _sweep_beveled_rect_along_yz(
            f"{name}_RunnerWood_{tag}",
            x_center=sx,
            curve_yz=curve_yz,
            half_w=0.017,
            n_lo=0.006,
            n_hi=0.042,
            bevel_frac=0.22,
            mat=mat_wood,
            parent=sled_root,
        )
        # Shiny metallic steel runner strip underneath (strictly Z=0.000 along flat section!)
        _sweep_beveled_rect_along_yz(
            f"{name}_RunnerSteel_{tag}",
            x_center=sx,
            curve_yz=steel_yz,
            half_w=0.014,
            n_lo=0.000,
            n_hi=0.007,
            bevel_frac=0.18,
            mat=mat_steel,
            parent=sled_root,
        )

    # Sturdy rounded front horn crossbar joining the curled runner tips (width = 0.56m!)
    create_tapered_cylinder(
        f"{name}_FrontHornBar",
        r_bottom=0.017,
        r_top=0.017,
        height=0.56,
        location=(0.0, -0.585, 0.292),
        rotation=(0.0, math.radians(90.0), 0.0),
        segments=16,
        bevel=0.004,
        mat=mat_wood,
        parent=sled_root,
    )
    # Gleaming steel end-caps on the front horn crossbar
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        create_tapered_cylinder(
            f"{name}_HornCap_{tag}",
            r_bottom=0.0185,
            r_top=0.0185,
            height=0.018,
            location=(side * 0.278, -0.585, 0.292),
            rotation=(0.0, math.radians(90.0), 0.0),
            segments=16,
            bevel=0.003,
            mat=mat_steel,
            parent=sled_root,
        )

    # --- 2. Three Pairs of Vertical Wooden Stanchions + Crossbeams (Classic Davos Bridges) ---
    bridge_ys = (-0.24, 0.11, 0.45)
    for bi, by in enumerate(bridge_ys):
        # Transverse wooden crossbeam supporting the slats
        create_rounded_box(
            f"{name}_Crossbeam_{bi}",
            size=(0.51, 0.036, 0.030),
            location=(0.0, by, 0.214),
            bevel=0.005,
            segments=2,
            mat=mat_wood,
            parent=sled_root,
        )
        for side in (-1, 1):
            tag = "L" if side < 0 else "R"
            # Slightly inward-angled vertical stanchion leg from runner to crossbeam
            create_rounded_box(
                f"{name}_Stanchion_{bi}_{tag}",
                size=(0.030, 0.036, 0.190),
                location=(side * 0.228, by, 0.125),
                rotation=(0.0, side * math.radians(-5.5), 0.0),
                bevel=0.005,
                segments=2,
                mat=mat_wood,
                parent=sled_root,
            )
            # Corner gusset brace under crossbeam for real alpine joinery silhouette
            create_rounded_box(
                f"{name}_Gusset_{bi}_{tag}",
                size=(0.048, 0.026, 0.030),
                location=(side * 0.195, by, 0.190),
                rotation=(0.0, side * math.radians(35.0), 0.0),
                bevel=0.004,
                segments=2,
                mat=mat_wood,
                parent=sled_root,
            )
            # Steel reinforcement strap & bolt at stanchion-runner joint
            create_rounded_box(
                f"{name}_Bracket_{bi}_{tag}",
                size=(0.036, 0.024, 0.026),
                location=(side * 0.236, by, 0.038),
                bevel=0.003,
                segments=2,
                mat=mat_steel,
                parent=sled_root,
            )

    # Longitudinal outer curved side rails linking the seat bridges smoothly into the front horns
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        rail_pts = [
            (side * 0.232, 0.515, 0.236, 0.015),
            (side * 0.232, 0.18, 0.236, 0.015),
            (side * 0.232, -0.24, 0.236, 0.015),
            (side * 0.234, -0.40, 0.254, 0.015),
            (side * 0.236, -0.52, 0.285, 0.015),
            (side * 0.236, -0.585, 0.292, 0.015),
        ]
        create_tapered_curve_tube(
            f"{name}_SideRail_{tag}", rail_pts, mat=mat_wood, parent=sled_root, bevel_res=5, curve_res=10
        )

    # --- 3. Slatted Honey-Oak Seat Deck (5 Rounded Wood Slats) ---
    slat_xs = (-0.174, -0.087, 0.0, 0.087, 0.174)
    for si, sx in enumerate(slat_xs):
        create_rounded_box(
            f"{name}_SeatSlat_{si}",
            size=(0.064, 0.84, 0.017),
            location=(sx, 0.105, 0.237),
            bevel=0.0045,
            segments=2,
            mat=mat_wood,
            parent=sled_root,
        )
        # Small gleaming steel rivets anchoring each slat to the 3 crossbeams
        for bi, by in enumerate(bridge_ys):
            create_tapered_cylinder(
                f"{name}_Rivet_{si}_{bi}",
                r_bottom=0.006,
                r_top=0.005,
                height=0.005,
                location=(sx, by, 0.246),
                segments=8,
                mat=mat_steel,
                parent=sled_root,
            )

    # Neat front cross-slat trim cap framing the slatted deck
    create_rounded_box(
        f"{name}_FrontDeckTrim",
        size=(0.45, 0.032, 0.018),
        location=(0.0, -0.305, 0.237),
        bevel=0.0045,
        segments=2,
        mat=mat_wood,
        parent=sled_root,
    )

    # --- 4. Cozy Padded Quilted Crimson-Red Seat Cushion ---
    _create_quilted_cushion(
        f"{name}_Cushion",
        width=0.41,
        length=0.62,
        thickness=0.044,
        location=(0.0, 0.145, 0.243),
        mat=mat_cushion,
        parent=sled_root,
    )
    # Four tidy crimson fabric tie-straps securing cushion to outer slats
    for sy_tag, sy in [("Front", -0.04), ("Back", 0.33)]:
        for side in (-1, 1):
            tag = "L" if side < 0 else "R"
            create_rounded_box(
                f"{name}_CushionTie_{sy_tag}_{tag}",
                size=(0.042, 0.022, 0.030),
                location=(side * 0.205, sy, 0.246),
                rotation=(0.0, side * math.radians(18.0), 0.0),
                bevel=0.004,
                segments=2,
                mat=mat_cushion,
                parent=sled_root,
            )

    # --- 5. Festive Braided Front Steering Rope Loop + Wooden Pull Handle ---
    # Rope-wrap coils around both front horn attachments
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        for wi in range(3):
            _create_torus_mesh(
                f"{name}_RopeKnot_{tag}_{wi}",
                major_r=0.021,
                minor_r=0.0065,
                location=(side * (0.205 + wi * 0.011), -0.585, 0.292),
                rotation=(0.0, math.radians(90.0), 0.0),
                mat=mat_rope,
                parent=sled_root,
                major_seg=16,
                minor_seg=8,
            )

    # Dual-strand helical braided steering rope arching gracefully from left horn -> front pull -> right horn
    n_rope = 34
    strand_a = []
    strand_b = []
    for k in range(n_rope + 1):
        t = k / n_rope  # 0 (left horn) -> 0.5 (front center pull) -> 1 (right horn)
        ang = t * math.pi  # 0..pi
        # Base curve sweeping cleanly forward and slightly downward (minimum Z ≈ 0.21m, never touches snow!)
        bx = -0.215 * math.cos(ang)
        by = -0.585 - 0.215 * math.sin(ang)
        bz = 0.292 - 0.072 * (math.sin(ang) ** 1.35)
        # Subtle helical twist for authentic braided hemp rope texture!
        twist = t * math.tau * 7.0
        off_r = 0.0055
        strand_a.append((bx, by + off_r * math.cos(twist), bz + off_r * math.sin(twist), 0.0072))
        strand_b.append((bx, by - off_r * math.cos(twist), bz - off_r * math.sin(twist), 0.0072))

    create_tapered_curve_tube(
        f"{name}_RopeStrandA", strand_a, mat=mat_rope, parent=sled_root, bevel_res=4, curve_res=4
    )
    create_tapered_curve_tube(
        f"{name}_RopeStrandB", strand_b, mat=mat_rope, parent=sled_root, bevel_res=4, curve_res=4
    )
    # Turned honey-oak wooden pull-toggle grip at center of steering rope
    create_capsule(
        f"{name}_RopeHandle",
        radius_bottom=0.017,
        radius_top=0.017,
        length=0.088,
        location=(0.0, -0.800, 0.220),
        rotation=(0.0, math.radians(90.0), 0.0),
        mat=mat_wood,
        parent=sled_root,
        segments=14,
        rings=6,
    )

    return sled_root


# ---------------------------------------------------------------------------
# 4. Classic Round Curved Festive Alpine Snow Saucer Disc
# ---------------------------------------------------------------------------

def _saucer_outer_z(r: float, r_rim: float, rim_h: float) -> float:
    """Smooth parabolic alpine snow saucer outer profile with bottom strictly at Z=0."""
    u = max(0.0, min(1.0, r / r_rim))
    return (rim_h - 0.008) * (u ** 2.30)


def create_snow_saucer(
    name: str = "Rudolf_Saucer",
    parent: bpy.types.Object | None = None,
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    diameter: float = 0.92,
    rim_height: float = 0.13,
) -> bpy.types.Object:
    """Build a glossy crimson festive Alpine snow saucer grounded strictly at Z=0.

    Dimensions: diameter ≈ 0.92m, rim height ≈ 0.13m, bottom strictly at Z=0.
    Features: glossy red bowl (Saucer_Red), gleaming gold outer rim & embossed golden
    snowflake/star center motif (Saucer_Gold), two molded black-and-gold side grip
    handles at ±X (Saucer_Handle).
    """
    saucer_root = make_empty(name, location, parent=parent)

    mat_red = make_material("Saucer_Red", (0.60, 0.012, 0.018), roughness=0.24, coat=0.75, coat_roughness=0.07)
    mat_gold = make_material("Saucer_Gold", (0.88, 0.56, 0.08), roughness=0.22, metallic=0.88, coat=0.35)
    mat_handle = make_material("Saucer_Handle", (0.04, 0.045, 0.055), roughness=0.34, metallic=0.20, coat=0.28)

    r_outer = diameter * 0.5  # 0.46m
    r_rim = r_outer - 0.006   # 0.454m
    wall_t = 0.011

    # --- 1. Sculpted Double-Walled Glossy Crimson Bowl (Lathe Mesh, strictly Z >= 0.000) ---
    bm = bmesh.new()
    seg_u = 48

    # Build closed cross-section profile from outer center -> outer wall -> rolled lip -> inner wall -> inner center
    profile_rz: list[tuple[float, float]] = []
    n_rad = 18
    # Outer surface: center (small ring) to rim
    for i in range(1, n_rad + 1):
        r = r_rim * (i / n_rad)
        z = _saucer_outer_z(r, r_rim, rim_height)
        profile_rz.append((r, z))

    # Rolled smooth lip around the outer rim peaking at z = rim_height (0.13m)
    z_edge = _saucer_outer_z(r_rim, r_rim, rim_height)
    profile_rz.append((r_outer, z_edge + 0.004))
    profile_rz.append((r_outer - 0.002, rim_height))
    profile_rz.append((r_rim - 0.008, rim_height - 0.001))

    # Inner surface: rim back down to center with subtle ergonomic concentric seat ribs
    for i in range(n_rad - 1, 0, -1):
        r = (r_rim - 0.010) * (i / n_rad)
        z_base = _saucer_outer_z(r, r_rim, rim_height) + wall_t
        # Subtle raised molded grip rings at r ≈ 0.25 and r ≈ 0.31
        rib1 = 0.0022 * math.exp(-((r - 0.255) / 0.014) ** 2)
        rib2 = 0.0022 * math.exp(-((r - 0.315) / 0.014) ** 2)
        profile_rz.append((r, z_base + rib1 + rib2))

    rings = []
    for r, z in profile_rz:
        ring = []
        for iu in range(seg_u):
            ang = math.tau * iu / seg_u
            ring.append(bm.verts.new((r * math.cos(ang), r * math.sin(ang), z)))
        rings.append(ring)

    for ip in range(len(rings) - 1):
        r0 = rings[ip]
        r1 = rings[ip + 1]
        for iu in range(seg_u):
            iun = (iu + 1) % seg_u
            bm.faces.new((r0[iu], r0[iun], r1[iun], r1[iu]))

    # Close outer bottom center strictly at Z = 0.000 and inner center at Z = wall_t
    bot_center = bm.verts.new((0.0, 0.0, 0.0))
    top_center = bm.verts.new((0.0, 0.0, wall_t))
    for iu in range(seg_u):
        iun = (iu + 1) % seg_u
        bm.faces.new((rings[0][iun], rings[0][iu], bot_center))
        bm.faces.new((rings[-1][iu], rings[-1][iun], top_center))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bowl_mesh = bpy.data.meshes.new(f"{name}_Bowl")
    bm.to_mesh(bowl_mesh)
    bm.free()

    bowl_obj = bpy.data.objects.new(f"{name}_Bowl", bowl_mesh)
    link_obj(bowl_obj, saucer_root)
    set_smooth(bowl_obj, True)
    assign_material(bowl_obj, mat_red)

    # --- 2. Gleaming Gold Outer Rim Ring & Inner Festive Accent Ring ---
    _create_torus_mesh(
        f"{name}_GoldRim",
        major_r=r_outer - 0.003,
        minor_r=0.0105,
        location=(0.0, 0.0, rim_height - 0.003),
        mat=mat_gold,
        parent=saucer_root,
        major_seg=48,
        minor_seg=12,
    )
    inner_ring_r = 0.355
    inner_ring_z = _saucer_outer_z(inner_ring_r, r_rim, rim_height) + wall_t + 0.002
    _create_torus_mesh(
        f"{name}_GoldInnerRing",
        major_r=inner_ring_r,
        minor_r=0.0042,
        location=(0.0, 0.0, inner_ring_z),
        mat=mat_gold,
        parent=saucer_root,
        major_seg=48,
        minor_seg=8,
    )

    # --- 3. Embossed Golden Snowflake / Star Center Motif (conforming smoothly to bowl floor) ---
    def _add_snowflake_bar(
        bar_name: str,
        p0_xy: tuple[float, float],
        p1_xy: tuple[float, float],
        width: float,
        height: float = 0.0055,
    ) -> None:
        v0 = Vector((p0_xy[0], p0_xy[1], 0.0))
        v1 = Vector((p1_xy[0], p1_xy[1], 0.0))
        diff = v1 - v0
        length = diff.length
        if length < 1e-4:
            return
        steps = 5
        pts = []
        for s in range(steps + 1):
            t = s / steps
            px = p0_xy[0] + (p1_xy[0] - p0_xy[0]) * t
            py = p0_xy[1] + (p1_xy[1] - p0_xy[1]) * t
            rr = math.hypot(px, py)
            pz = _saucer_outer_z(rr, r_rim, rim_height) + wall_t + height * 0.55
            rad = width * (0.95 - 0.25 * abs(t - 0.5) * 2.0)
            pts.append((px, py, pz, rad))
        bar = create_tapered_curve_tube(
            bar_name, pts, mat=mat_gold, parent=saucer_root, bevel_res=3, curve_res=4
        )
        # Flatten gently along Z so it reads as crisp embossed gold relief
        for v in bar.data.vertices:
            rr = math.hypot(v.co.x, v.co.y)
            z_floor = _saucer_outer_z(rr, r_rim, rim_height) + wall_t
            v.co.z = z_floor + (v.co.z - z_floor) * 0.55
        bar.data.update()

    # Central 6-pointed raised golden star medallion
    star_bm = bmesh.new()
    n_pts_star = 12  # alternating outer (6) & inner (6) vertices
    r_star_out = 0.072
    r_star_in = 0.034
    z_center_base = wall_t
    v_top_c = star_bm.verts.new((0.0, 0.0, z_center_base + 0.0085))
    v_bot_c = star_bm.verts.new((0.0, 0.0, z_center_base - 0.002))
    ring_top = []
    ring_bot = []
    for k in range(n_pts_star):
        ang = math.tau * k / n_pts_star + math.radians(30.0)
        rr = r_star_out if (k % 2 == 0) else r_star_in
        px, py = rr * math.cos(ang), rr * math.sin(ang)
        zf = _saucer_outer_z(rr, r_rim, rim_height) + wall_t
        ring_top.append(star_bm.verts.new((px, py, zf + 0.0042)))
        ring_bot.append(star_bm.verts.new((px, py, zf - 0.002)))
    for k in range(n_pts_star):
        kn = (k + 1) % n_pts_star
        star_bm.faces.new((ring_top[k], ring_top[kn], v_top_c))
        star_bm.faces.new((ring_bot[kn], ring_bot[k], v_bot_c))
        star_bm.faces.new((ring_bot[k], ring_bot[kn], ring_top[kn], ring_top[k]))
    bmesh.ops.recalc_face_normals(star_bm, faces=star_bm.faces)
    star_mesh = bpy.data.meshes.new(f"{name}_GoldStarCenter")
    star_bm.to_mesh(star_mesh)
    star_bm.free()
    star_obj = bpy.data.objects.new(f"{name}_GoldStarCenter", star_mesh)
    link_obj(star_obj, saucer_root)
    set_smooth(star_obj, False)  # crisp faceted gold star catchlights!
    assign_material(star_obj, mat_gold)

    # 6 radial golden snowflake arms + chevron crystal branches + diamond end-pearls
    for arm_i in range(6):
        ang = math.tau * arm_i / 6.0 + math.radians(30.0)
        ca, sa = math.cos(ang), math.sin(ang)
        _add_snowflake_bar(
            f"{name}_SnowflakeArm_{arm_i}",
            (ca * 0.045, sa * 0.045),
            (ca * 0.215, sa * 0.215),
            width=0.0095,
        )
        # Inner and outer chevron V-branches on each arm
        for b_idx, (r_root, b_len, b_w) in enumerate([(0.115, 0.056, 0.0072), (0.165, 0.042, 0.0062)]):
            rx, ry = ca * r_root, sa * r_root
            for b_side in (-1, 1):
                b_ang = ang + b_side * math.radians(48.0)
                ex = rx + math.cos(b_ang) * b_len
                ey = ry + math.sin(b_ang) * b_len
                _add_snowflake_bar(
                    f"{name}_SnowflakeBranch_{arm_i}_{b_idx}_{'L' if b_side < 0 else 'R'}",
                    (rx, ry),
                    (ex, ey),
                    width=b_w,
                )
        # Sparkling golden tip dot at the outer end of each snowflake arm
        tx, ty = ca * 0.222, sa * 0.222
        tz = _saucer_outer_z(0.222, r_rim, rim_height) + wall_t + 0.0025
        create_ellipsoid(
            f"{name}_SnowflakeTip_{arm_i}",
            radii=(0.011, 0.011, 0.005),
            location=(tx, ty, tz),
            mat=mat_gold,
            parent=saucer_root,
            segments=10,
            rings=6,
            subsurf=0,
        )

    # --- 4. Two Molded Sturdy Black-and-Gold Side Grip Handles on Left & Right (±X) ---
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        # Mounted slightly inside the outer rim so paws grip naturally while riding
        hx_base = side * 0.392
        hx_grip = side * 0.412
        z_mount = _saucer_outer_z(abs(hx_base), r_rim, rim_height) + wall_t

        # Sculpted arched ergonomic grip handle curving up from front & rear mounts
        handle_pts = [
            (hx_base, -0.118, z_mount - 0.004, 0.018),
            (hx_base + side * 0.010, -0.105, z_mount + 0.042, 0.016),
            (hx_grip, -0.068, z_mount + 0.064, 0.0165),
            (hx_grip, 0.000, z_mount + 0.068, 0.0175),
            (hx_grip, 0.068, z_mount + 0.064, 0.0165),
            (hx_base + side * 0.010, 0.105, z_mount + 0.042, 0.016),
            (hx_base, 0.118, z_mount - 0.004, 0.018),
        ]
        create_tapered_curve_tube(
            f"{name}_HandleBar_{tag}",
            handle_pts,
            mat=mat_handle,
            parent=saucer_root,
            bevel_res=6,
            curve_res=10,
        )

        # Molded black mounting footplates + gleaming gold trim collars & bolts
        for m_tag, my in [("Front", -0.118), ("Back", 0.118)]:
            # Tilt footplate to follow saucer rim slope cleanly
            slope_rad = side * math.radians(-26.0)
            create_rounded_box(
                f"{name}_HandleMount_{tag}_{m_tag}",
                size=(0.046, 0.048, 0.022),
                location=(hx_base, my, z_mount + 0.005),
                rotation=(0.0, slope_rad, 0.0),
                bevel=0.006,
                segments=2,
                mat=mat_handle,
                parent=saucer_root,
            )
            # Gleaming golden mounting flange & bolt cap
            create_tapered_cylinder(
                f"{name}_HandleGoldCollar_{tag}_{m_tag}",
                r_bottom=0.021,
                r_top=0.019,
                height=0.012,
                location=(hx_base + side * 0.003, my, z_mount + 0.018),
                rotation=(0.0, slope_rad * 0.6, 0.0),
                segments=14,
                mat=mat_gold,
                parent=saucer_root,
            )

        # Three tactile finger-grip gold accent rings along the arched handle bar
        for ri, ry in enumerate((-0.042, 0.0, 0.042)):
            _create_torus_mesh(
                f"{name}_HandleGoldRing_{tag}_{ri}",
                major_r=0.0175,
                minor_r=0.0036,
                location=(hx_grip, ry, z_mount + 0.067 - 0.002 * abs(ri - 1)),
                rotation=(math.radians(90.0), 0.0, 0.0),
                mat=mat_gold,
                parent=saucer_root,
                major_seg=16,
                minor_seg=8,
            )

    return saucer_root

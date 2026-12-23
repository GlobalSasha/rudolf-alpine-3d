"""Build the real plush Rudolf reindeer GLB (public/assets/rudolf.glb) faithful to the reference photos!

Visual design matching the reference photos:
- Flared bright red knitted Christmas coat/tunic with thick fluffy white faux-fur hem
- Big plump warm caramel-tan plush moose/reindeer snout with embroidered red star (*) nose & mouth stitch
- Two cute close-set round white eyes with glossy black pupils & fluffy white fur tufts behind them
- Wide, soft dark charcoal-grey felt paddle antlers (3 rounded cozy lobes per side)
- Long curved pointed knitted hat with red/forest-green/white Nordic stripes, white fur brim, and big fluffy white pom-pom (Hat -> HatTip for lively bounce/wind animation!)
- Matching red/green/white striped knitted scarf with white yarn tassels (Scarf -> ScarfTail)
- Red knitted sleeves with white fur wrist cuffs & caramel plush paws
- Slender caramel legs with articulated knees/ankles (LeftLeg->LeftKnee->LeftFoot, RightLeg->RightKnee->RightFoot), fluffy white fur ankle cuffs, and chunky black felt boots at Y=0
- Alpine Skis (SkiLeft/SkiRight grounded at Y=0) + hand-held ski poles
- Properly oriented LONGITUDINAL Snowboard (length along glTF +Z downhill, twin-tip upturned nose & tail, duck-stance Regular bindings at Z=+0.24 and Z=-0.24!)
"""

import math
import os
import bpy
import bmesh
from mathutils import Vector

from common import (
    clear_scene,
    ensure_dir,
    gltf_pos,
    make_material,
    make_empty,
    create_ellipsoid,
    create_rounded_box,
    create_tapered_cylinder,
    create_capsule,
    create_tapered_curve_tube,
    add_subsurf,
    set_smooth,
    assign_material,
    link_obj,
    export_glb,
)
from gear_meshes import (
    create_burton_snowboard,
    create_elan_ski,
    create_alpine_sled,
    create_snow_saucer,
)


def _create_fluffy_fur_ring(
    prefix: str,
    radius_x: float,
    radius_y: float,
    z_height: float,
    puff_count: int,
    puff_radius: float,
    mat: bpy.types.Material,
    parent: bpy.types.Object,
) -> None:
    """Create a genuinely fluffy ring of overlapping rounded fur puffs."""
    for i in range(puff_count):
        ang = (math.tau * i) / puff_count
        wobble = 1.0 + 0.08 * math.sin(i * 2.7)
        x = radius_x * math.cos(ang) * wobble
        y = radius_y * math.sin(ang) * wobble
        r = puff_radius * (0.90 + 0.18 * math.sin(i * 1.9 + 0.5))
        create_ellipsoid(
            f"{prefix}_{i}",
            radii=(r * 1.08, r * 1.05, r * 0.92),
            location=(x, y, z_height + 0.012 * math.cos(i * 3.1)),
            rotation=(0.12 * math.sin(ang), 0.12 * math.cos(ang), ang),
            mat=mat,
            parent=parent,
            subsurf=1,
            segments=10,
            rings=7,
        )


def _create_flared_coat(
    name: str,
    r_top: float,
    r_bottom: float,
    height: float,
    z_bottom: float,
    mat: bpy.types.Material,
    parent: bpy.types.Object,
) -> bpy.types.Object:
    """Create the iconic bell-shaped flared red knitted Christmas coat/tunic."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()

    seg_u = 28
    rings_v = 8
    grid = []
    for iv in range(rings_v):
        t = iv / (rings_v - 1)  # 0 = bottom hem, 1 = shoulder/neck
        # Bell flare profile: wide cozy hem tapering smoothly to shoulders
        flare = (1.0 - t) ** 1.35
        rx = r_top + (r_bottom - r_top) * flare
        ry = rx * 0.90
        # Slight cozy fabric drape ripples near bottom hem
        z = z_bottom + t * height
        ring = []
        for iu in range(seg_u):
            ang = math.tau * iu / seg_u
            ripple = 1.0 + 0.035 * (1.0 - t) * math.sin(5.0 * ang + 0.4)
            ring.append(bm.verts.new((rx * math.cos(ang) * ripple, ry * math.sin(ang) * ripple, z)))
        grid.append(ring)

    for iv in range(rings_v - 1):
        for iu in range(seg_u):
            iu_next = (iu + 1) % seg_u
            bm.faces.new((grid[iv][iu], grid[iv][iu_next], grid[iv + 1][iu_next], grid[iv + 1][iu]))

    # Close top shoulder cap & recessed underside
    top_c = bm.verts.new((0.0, 0.0, z_bottom + height + 0.02))
    bot_c = bm.verts.new((0.0, 0.0, z_bottom + 0.08))
    for iu in range(seg_u):
        iu_next = (iu + 1) % seg_u
        bm.faces.new((grid[-1][iu], grid[-1][iu_next], top_c))
        bm.faces.new((grid[0][iu_next], grid[0][iu], bot_c))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, parent)
    set_smooth(obj, True)
    add_subsurf(obj, 1)
    assign_material(obj, mat)
    return obj


def _create_striped_hat_segment(
    name: str,
    p0: tuple[float, float, float],
    r0: float,
    p1: tuple[float, float, float],
    r1: float,
    mat: bpy.types.Material,
    parent: bpy.types.Object,
) -> bpy.types.Object:
    """Create one smooth knitted band segment along the curved pointed hat."""
    v0 = Vector(p0)
    v1 = Vector(p1)
    diff = v1 - v0
    length = max(1e-4, diff.length)
    mid = (v0 + v1) * 0.5
    quat = Vector((0.0, 0.0, 1.0)).rotation_difference(diff.normalized())

    obj = create_tapered_cylinder(
        name,
        r_bottom=r0,
        r_top=r1,
        height=length * 1.08,  # tiny overlap prevents hairline gaps on curves
        location=(mid.x, mid.y, mid.z),
        rotation=tuple(quat.to_euler()),
        segments=20,
        mat=mat,
        parent=parent,
    )
    return obj


def build_rudolf(output_path: str):
    clear_scene()

    # --- Materials matching the real plush Rudolf reference photos ---
    mat_snout_tan = make_material("Rudolf_SnoutFur", (0.58, 0.37, 0.22), roughness=0.86)
    mat_leg_tan = make_material("Rudolf_LegFur", (0.52, 0.32, 0.18), roughness=0.84)
    mat_ear_inner = make_material("Rudolf_EarInner", (0.68, 0.46, 0.32), roughness=0.82)

    # Bright cozy knitted Christmas red coat + Nordic red/green/cream stripes
    mat_coat_red = make_material("Rudolf_CoatRed_Knit", (0.72, 0.06, 0.08), roughness=0.90)
    mat_knit_green = make_material("Rudolf_NordicGreen_Knit", (0.10, 0.32, 0.14), roughness=0.88)
    mat_knit_cream = make_material("Rudolf_NordicCream_Knit", (0.90, 0.88, 0.82), roughness=0.88)

    # Thick fluffy snow-white faux fur trim, pom-pom, ankle/wrist cuffs & eye tufts
    mat_white_fur = make_material("Rudolf_WhiteFur", (0.95, 0.96, 0.98), roughness=0.92)

    # Soft dark charcoal-grey felt paddle antlers (signature look from photos!)
    mat_antler_felt = make_material("Rudolf_AntlerCharcoal", (0.12, 0.12, 0.13), roughness=0.94)

    # Chunky black plush felt boots
    mat_boot_black = make_material("Rudolf_BootBlack", (0.05, 0.05, 0.06), roughness=0.82)

    # Glossy cute eyes + embroidered crimson star (*) nose stitch with subtle magical warmth
    mat_eye_white = make_material("Rudolf_EyeWhite", (0.97, 0.97, 0.98), roughness=0.18)
    mat_eye_pupil = make_material("Rudolf_EyePupil", (0.02, 0.02, 0.02), roughness=0.06, coat=1.0, coat_roughness=0.04)
    mat_nose_stitch = make_material(
        "Rudolf_NoseStitch",
        (0.86, 0.08, 0.08),
        roughness=0.35,
        emission=(0.95, 0.12, 0.08),
        emission_strength=1.15,
    )

    # Alpine gear (skis & longitudinal twin-tip snowboard)
    mat_ski_red = make_material("Ski_Red", (0.82, 0.09, 0.10), roughness=0.20, coat=0.9)
    mat_ski_white = make_material("Ski_White", (0.95, 0.96, 0.98), roughness=0.22, coat=0.8)
    mat_ski_gold = make_material("Ski_Gold", (0.92, 0.72, 0.20), roughness=0.25, metallic=0.85)
    mat_binding = make_material("Binding_Dark", (0.10, 0.11, 0.13), roughness=0.38, metallic=0.4)
    mat_pole = make_material("Ski_Pole", (0.78, 0.80, 0.84), roughness=0.25, metallic=0.85)
    mat_board_teal = make_material("Board_Teal", (0.07, 0.44, 0.54), roughness=0.18, coat=0.95)
    mat_board_accent = make_material("Board_Accent", (0.92, 0.52, 0.12), roughness=0.22, coat=0.85)

    # --- Root ---
    root = make_empty("RudolfRoot", (0.0, 0.0, 0.0))

    # --- Torso (pivot at Y=0.72 in glTF -> Z=0.72 in Blender) ---
    torso = make_empty("Torso", gltf_pos(0.0, 0.72, 0.0), parent=root)

    # Inner body core so legs attach solidly with no gap under flared skirt
    create_ellipsoid(
        "Torso_Core",
        radii=(0.20, 0.18, 0.22),
        location=(0.0, 0.0, 0.14),
        mat=mat_coat_red,
        parent=torso,
        subsurf=1,
    )

    # Iconic flared red knitted Christmas coat/tunic (bell silhouette!)
    _create_flared_coat(
        "Torso_CoatRed",
        r_top=0.17,
        r_bottom=0.34,
        height=0.58,
        z_bottom=-0.06,
        mat=mat_coat_red,
        parent=torso,
    )

    # Thick, genuinely fluffy white faux-fur trim around the flared bottom hem
    _create_fluffy_fur_ring(
        "Torso_FurHem",
        radius_x=0.335,
        radius_y=0.305,
        z_height=-0.05,
        puff_count=18,
        puff_radius=0.072,
        mat=mat_white_fur,
        parent=torso,
    )

    # Short neck connecting into head
    create_capsule(
        "Torso_Neck",
        radius_bottom=0.10,
        radius_top=0.09,
        length=0.11,
        location=(0.0, -0.01, 0.50),
        mat=mat_coat_red,
        parent=torso,
    )

    # --- Head (pivot at neck top: glTF Y=1.28 -> local Z=0.56 from Torso) ---
    head = make_empty("Head", (0.0, -0.01, 0.56), parent=torso)

    # Compact upper cranium tucked cleanly behind the big plump snout & under the hat
    create_ellipsoid(
        "Head_Cranium",
        radii=(0.155, 0.155, 0.155),
        location=(0.0, 0.02, 0.15),
        mat=mat_snout_tan,
        parent=head,
        subsurf=2,
    )

    # SIGNATURE BIG PLUMP ROUNDED CARAMEL-TAN PLUSH SNOUT (just like both photos!)
    create_ellipsoid(
        "Head_Snout",
        radii=(0.175, 0.195, 0.148),
        location=(0.0, -0.155, 0.105),
        rotation=(math.radians(6.0), 0.0, 0.0),
        mat=mat_snout_tan,
        parent=head,
        subsurf=2,
    )

    # Cute small rounded tan plush ears peeking neatly under the dark antlers
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        create_ellipsoid(
            f"Head_Ear_{tag}",
            radii=(0.055, 0.032, 0.075),
            location=(side * 0.175, -0.03, 0.125),
            rotation=(math.radians(10.0), side * math.radians(-58.0), side * math.radians(15.0)),
            mat=mat_snout_tan,
            parent=head,
            subsurf=1,
        )
        create_ellipsoid(
            f"Head_EarInner_{tag}",
            radii=(0.035, 0.020, 0.048),
            location=(side * 0.175, -0.048, 0.120),
            rotation=(math.radians(10.0), side * math.radians(-58.0), side * math.radians(15.0)),
            mat=mat_ear_inner,
            parent=head,
            subsurf=1,
        )

    # Fluffy white fur tuft right behind/around the eyes (signature detail from photo 2!)
    for idx, (fx, fy, fz, fr) in enumerate([
        (-0.085, -0.095, 0.245, 0.052),
        (0.085, -0.095, 0.245, 0.052),
        (0.0, -0.085, 0.270, 0.058),
        (-0.055, -0.075, 0.272, 0.048),
        (0.055, -0.075, 0.272, 0.048),
    ]):
        create_ellipsoid(
            f"Head_EyeFur_{idx}",
            radii=(fr, fr * 0.85, fr * 0.90),
            location=(fx, fy, fz),
            mat=mat_white_fur,
            parent=head,
            subsurf=1,
            segments=10,
            rings=7,
        )

    # TWO CUTE CLOSE-SET ROUND WHITE EYES sitting right on top of the big snout!
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        ex = side * 0.044
        ey = -0.145
        ez = 0.238
        create_ellipsoid(
            f"Head_EyeWhite_{tag}",
            radii=(0.044, 0.038, 0.048),
            location=(ex, ey, ez),
            mat=mat_eye_white,
            parent=head,
            subsurf=1,
        )
        create_ellipsoid(
            f"Head_EyePupil_{tag}",
            radii=(0.019, 0.016, 0.021),
            location=(ex * 0.96, ey - 0.032, ez - 0.004),
            mat=mat_eye_pupil,
            parent=head,
            subsurf=1,
        )

    # --- Nose: Embroidered bright red star/asterisk (*) stitch right on top-front of the snout! ---
    nose = make_empty("Nose", (0.0, -0.318, 0.165), parent=head)
    # 3 crossed crimson embroidery stitches forming the exact '*' nose from photo 2!
    for idx, angle_deg in enumerate([0.0, 60.0, -60.0]):
        create_capsule(
            f"Nose_StarStitch_{idx}",
            radius_bottom=0.0085,
            radius_top=0.0085,
            length=0.068,
            location=(0.0, -0.012, 0.0),
            rotation=(math.radians(24.0), math.radians(angle_deg), 0.0),
            mat=mat_nose_stitch,
            parent=nose,
            segments=8,
            rings=4,
        )
    # Subtle vertical red mouth seam descending from the nose stitch
    create_capsule(
        "Head_MouthStitch",
        radius_bottom=0.0055,
        radius_top=0.0055,
        length=0.095,
        location=(0.0, -0.348, 0.090),
        rotation=(math.radians(-8.0), 0.0, 0.0),
        mat=mat_nose_stitch,
        parent=head,
        segments=8,
        rings=4,
    )

    # --- SIGNATURE DARK CHARCOAL PLUSH FELT PADDLE ANTLERS (wide 3-lobe moose/reindeer style!) ---
    antlers = make_empty("Antlers", (0.0, -0.01, 0.25), parent=head)
    for side in (-1, 1):
        tag = "L" if side < 0 else "R"
        # Thick sweeping curved palmate main antler paddle
        paddle_pts = [
            (side * 0.085, 0.00, 0.00, 0.038),
            (side * 0.195, -0.01, 0.055, 0.052),
            (side * 0.295, -0.02, 0.145, 0.056),
            (side * 0.345, -0.01, 0.265, 0.048),
            (side * 0.310, 0.00, 0.365, 0.036),
        ]
        paddle = create_tapered_curve_tube(
            f"Antler_Paddle_{tag}", paddle_pts, mat=mat_antler_felt, parent=antlers, bevel_res=6, curve_res=10
        )
        # Flatten slightly front-to-back for authentic plush felt cutout look
        for v in paddle.data.vertices:
            v.co.y *= 0.58
        paddle.data.update()

        # Inner rounded lobe 1 (lower-inner finger)
        lobe1_pts = [
            (side * 0.185, -0.01, 0.065, 0.042),
            (side * 0.165, -0.015, 0.145, 0.036),
            (side * 0.155, -0.015, 0.195, 0.026),
        ]
        l1 = create_tapered_curve_tube(
            f"Antler_Lobe1_{tag}", lobe1_pts, mat=mat_antler_felt, parent=antlers, bevel_res=5, curve_res=8
        )
        for v in l1.data.vertices:
            v.co.y *= 0.58
        l1.data.update()

        # Middle rounded lobe 2
        lobe2_pts = [
            (side * 0.265, -0.015, 0.140, 0.044),
            (side * 0.225, -0.015, 0.225, 0.038),
            (side * 0.205, -0.015, 0.285, 0.028),
        ]
        l2 = create_tapered_curve_tube(
            f"Antler_Lobe2_{tag}", lobe2_pts, mat=mat_antler_felt, parent=antlers, bevel_res=5, curve_res=8
        )
        for v in l2.data.vertices:
            v.co.y *= 0.58
        l2.data.update()

        # Upper crown hook lobe 3 (curving slightly inward at top just like photo 2!)
        lobe3_pts = [
            (side * 0.325, -0.01, 0.310, 0.042),
            (side * 0.285, -0.01, 0.385, 0.036),
            (side * 0.235, -0.01, 0.395, 0.028),
        ]
        l3 = create_tapered_curve_tube(
            f"Antler_Lobe3_{tag}", lobe3_pts, mat=mat_antler_felt, parent=antlers, bevel_res=5, curve_res=8
        )
        for v in l3.data.vertices:
            v.co.y *= 0.58
        l3.data.update()

    # --- SIGNATURE LONG CURVED RED-GREEN-WHITE STRIPED KNITTED HAT + WHITE POM-POM! ---
    hat = make_empty("Hat", (0.0, 0.01, 0.255), parent=head)
    # Fluffy white fur hat brim sitting right between the antlers
    _create_fluffy_fur_ring(
        "Hat_FurBrim",
        radius_x=0.118,
        radius_y=0.112,
        z_height=0.01,
        puff_count=10,
        puff_radius=0.038,
        mat=mat_white_fur,
        parent=hat,
    )

    # Lower upright hat base (alternating red / green / cream Nordic stripes)
    hat_base_pts = [
        ((0.0, 0.0, 0.02), 0.112),
        ((0.015, 0.02, 0.10), 0.104),
        ((0.045, 0.05, 0.18), 0.094),
        ((0.095, 0.09, 0.26), 0.082),
        ((0.160, 0.13, 0.32), 0.070),
    ]
    stripe_mats = [mat_coat_red, mat_knit_green, mat_knit_cream, mat_coat_red, mat_knit_green, mat_knit_cream]
    for si in range(len(hat_base_pts) - 1):
        p0, r0 = hat_base_pts[si]
        p1, r1 = hat_base_pts[si + 1]
        _create_striped_hat_segment(f"Hat_BaseStripe_{si}", p0, r0, p1, r1, stripe_mats[si % len(stripe_mats)], hat)

    # HatTip child pivot (for bouncy wind & jump animation in TypeScript!)
    hat_tip = make_empty("HatTip", (0.160, 0.13, 0.32), parent=hat)
    tip_pts = [
        ((0.0, 0.0, 0.0), 0.070),
        ((0.085, 0.05, 0.035), 0.056),
        ((0.175, 0.09, 0.042), 0.044),
        ((0.265, 0.12, 0.020), 0.033),
        ((0.350, 0.14, -0.020), 0.022),
        ((0.425, 0.15, -0.065), 0.016),
    ]
    for si in range(len(tip_pts) - 1):
        p0, r0 = tip_pts[si]
        p1, r1 = tip_pts[si + 1]
        _create_striped_hat_segment(
            f"HatTip_Stripe_{si}", p0, r0, p1, r1, stripe_mats[(si + 4) % len(stripe_mats)], hat_tip
        )

    # BIG FLUFFY ROUND WHITE POM-POM at the tip of the hat!
    create_ellipsoid(
        "HatTip_PomPom",
        radii=(0.068, 0.068, 0.068),
        location=(0.455, 0.155, -0.078),
        mat=mat_white_fur,
        parent=hat_tip,
        subsurf=2,
    )

    # --- MATCHING RED-GREEN-WHITE STRIPED KNITTED SCARF WITH WHITE TASSELS! ---
    scarf = make_empty("Scarf", (0.0, -0.005, 0.495), parent=torso)

    # Cozy striped knitted collar ring around neck
    for idx, (z_off, r_maj, r_min, mat_ring) in enumerate([
        (-0.025, 0.158, 0.042, mat_coat_red),
        (0.005, 0.162, 0.030, mat_knit_green),
        (0.022, 0.152, 0.022, mat_knit_cream),
    ]):
        mesh = bpy.data.meshes.new(f"Scarf_Collar_{idx}")
        bm = bmesh.new()
        seg_u, seg_v = 24, 10
        verts_grid = []
        for u in range(seg_u):
            au = math.tau * u / seg_u
            ring = []
            for v in range(seg_v):
                av = math.tau * v / seg_v
                rr = r_maj + r_min * math.cos(av)
                ring.append(bm.verts.new((rr * math.cos(au), rr * math.sin(au) * 0.94, z_off + r_min * math.sin(av))))
            verts_grid.append(ring)
        for u in range(seg_u):
            u_next = (u + 1) % seg_u
            for v in range(seg_v):
                v_next = (v + 1) % seg_v
                bm.faces.new((verts_grid[u][v], verts_grid[u_next][v], verts_grid[u_next][v_next], verts_grid[u][v_next]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()
        obj = bpy.data.objects.new(f"Scarf_Collar_{idx}", mesh)
        link_obj(obj, scarf)
        set_smooth(obj, True)
        assign_material(obj, mat_ring)

    # Front draped striped scarf end hanging down over the red coat + white yarn tassels
    for si, (z_s, m_s) in enumerate([
        (-0.09, mat_coat_red),
        (-0.17, mat_knit_green),
        (-0.23, mat_knit_cream),
        (-0.30, mat_coat_red),
        (-0.38, mat_knit_green),
    ]):
        create_rounded_box(
            f"Scarf_FrontBand_{si}",
            size=(0.095, 0.032, 0.088),
            location=(-0.095, -0.19 - si * 0.022, z_s),
            rotation=(math.radians(16.0), math.radians(-8.0), 0.0),
            bevel=0.008,
            mat=m_s,
            parent=scarf,
        )
    for fi in range(-2, 3):
        create_capsule(
            f"Scarf_FrontTassel_{fi+2}",
            radius_bottom=0.008,
            radius_top=0.007,
            length=0.075,
            location=(-0.105 + fi * 0.019, -0.30, -0.455),
            rotation=(math.radians(14.0), 0.0, 0.0),
            mat=mat_white_fur,
            parent=scarf,
            segments=8,
            rings=4,
        )

    # ScarfTail (trailing behind in the wind, matching red-green-white stripes + white tassels!)
    scarf_tail = make_empty("ScarfTail", (0.10, 0.13, -0.01), parent=scarf)
    for si, (dy, dz, m_s) in enumerate([
        (0.06, -0.04, mat_coat_red),
        (0.15, -0.09, mat_knit_green),
        (0.22, -0.12, mat_knit_cream),
        (0.30, -0.15, mat_coat_red),
        (0.39, -0.18, mat_knit_green),
    ]):
        create_rounded_box(
            f"ScarfTail_Band_{si}",
            size=(0.095, 0.105, 0.028),
            location=(0.04 + si * 0.008, dy, dz),
            rotation=(math.radians(-22.0), 0.0, math.radians(-10.0)),
            bevel=0.008,
            mat=m_s,
            parent=scarf_tail,
        )
    for fi in range(-2, 3):
        create_capsule(
            f"ScarfTail_Tassel_{fi+2}",
            radius_bottom=0.008,
            radius_top=0.007,
            length=0.085,
            location=(0.07 + fi * 0.019, 0.47, -0.21),
            rotation=(math.radians(68.0), 0.0, math.radians(-10.0)),
            mat=mat_white_fur,
            parent=scarf_tail,
            segments=8,
            rings=4,
        )

    # --- Arms (red knitted coat sleeves + fluffy white fur wrist cuffs + caramel plush paws!) ---
    for side in (-1, 1):
        name = "LeftArm" if side < 0 else "RightArm"
        arm = make_empty(name, (side * 0.215, 0.0, 0.41), parent=torso)

        # Red knitted sleeve
        create_capsule(
            f"{name}_Sleeve",
            radius_bottom=0.070,
            radius_top=0.078,
            length=0.33,
            location=(0.0, 0.0, -0.01),
            rotation=(0.0, side * math.radians(-14.0), 0.0),
            mat=mat_coat_red,
            parent=arm,
            pivot_top=True,
        )
        # Fluffy white fur wrist cuff
        create_ellipsoid(
            f"{name}_FurCuff",
            radii=(0.082, 0.080, 0.052),
            location=(side * 0.080, -0.01, -0.35),
            mat=mat_white_fur,
            parent=arm,
            subsurf=1,
        )
        # Warm caramel-tan plush paw-hand (just like photo 1!)
        create_ellipsoid(
            f"{name}_Paw",
            radii=(0.062, 0.058, 0.072),
            location=(side * 0.092, -0.02, -0.43),
            mat=mat_snout_tan,
            parent=arm,
            subsurf=2,
        )

        # Ski pole held in Rudolf's paw (shown only in ski mode)
        pole_tag = "L" if side < 0 else "R"
        pole_root = make_empty(
            f"SkiPole{'Left' if side < 0 else 'Right'}",
            (side * 0.092, -0.035, -0.44),
            parent=arm,
        )
        create_capsule(
            f"Ski_PoleGrip_{pole_tag}",
            radius_bottom=0.017,
            radius_top=0.019,
            length=0.11,
            location=(0.0, 0.0, 0.0),
            rotation=(math.radians(52.0), side * math.radians(-8.0), 0.0),
            mat=mat_binding,
            parent=pole_root,
        )
        create_tapered_cylinder(
            f"Ski_PoleShaft_{pole_tag}",
            r_bottom=0.009,
            r_top=0.012,
            height=0.92,
            location=(side * 0.055, 0.36, -0.28),
            rotation=(math.radians(52.0), side * math.radians(-8.0), 0.0),
            mat=mat_pole,
            parent=pole_root,
            segments=12,
        )
        create_tapered_cylinder(
            f"Ski_PoleBasket_{pole_tag}",
            r_bottom=0.042,
            r_top=0.038,
            height=0.012,
            location=(side * 0.11, 0.69, -0.54),
            rotation=(math.radians(52.0), side * math.radians(-8.0), 0.0),
            mat=mat_binding,
            parent=pole_root,
            segments=16,
        )

    # --- Articulated Legs: Hip (LeftLeg/RightLeg) -> Knee (LeftKnee/RightKnee) -> Foot (LeftFoot/RightFoot) ---
    # Exact IK geometry preserved: Hip at local Z=-0.04 (world 0.68), Knee at -0.30 (world 0.38), Ankle at -0.28 (world 0.10), sole at 0.0
    for side in (-1, 1):
        side_name = "Left" if side < 0 else "Right"
        name = f"{side_name}Leg"
        leg = make_empty(name, (side * 0.145, 0.0, -0.04), parent=torso)

        # Slender caramel plush upper thigh
        create_capsule(
            f"{name}_Thigh",
            radius_bottom=0.058,
            radius_top=0.072,
            length=0.28,
            location=(0.0, 0.0, 0.0),
            mat=mat_leg_tan,
            parent=leg,
            pivot_top=True,
        )
        # Rounded plush knee joint
        create_ellipsoid(
            f"{name}_KneeCap",
            radii=(0.058, 0.058, 0.058),
            location=(0.0, 0.0, -0.30),
            mat=mat_leg_tan,
            parent=leg,
            subsurf=1,
        )

        # Knee joint child -> Shin + Fluffy white fur ankle cuff!
        knee = make_empty(f"{side_name}Knee", (0.0, 0.0, -0.30), parent=leg)
        create_capsule(
            f"{name}_Shin",
            radius_bottom=0.048,
            radius_top=0.056,
            length=0.26,
            location=(0.0, 0.0, 0.0),
            mat=mat_leg_tan,
            parent=knee,
            pivot_top=True,
        )
        # Signature fluffy white faux-fur boot cuff (just like photo 1!)
        _create_fluffy_fur_ring(
            f"{name}_AnkleFur",
            radius_x=0.068,
            radius_y=0.068,
            z_height=-0.24,
            puff_count=8,
            puff_radius=0.042,
            mat=mat_white_fur,
            parent=knee,
        )

        # Foot/Ankle joint child -> Chunky black plush felt boot resting cleanly at world Z = 0.0!
        foot = make_empty(f"{side_name}Foot", (0.0, 0.0, -0.28), parent=knee)
        create_rounded_box(
            f"{name}_BootBlack",
            size=(0.135, 0.235, 0.108),
            location=(0.0, -0.042, -0.046),
            bevel=0.032,
            segments=3,
            mat=mat_boot_black,
            parent=foot,
            subsurf=1,
        )

    # --- Cute small dark fluffy tail peeking out from under the red coat ---
    tail = make_empty("Tail", (0.0, 0.28, 0.02), parent=torso)
    create_ellipsoid(
        "Tail_Fluff",
        radii=(0.055, 0.085, 0.055),
        location=(0.0, 0.05, 0.00),
        rotation=(math.radians(15.0), 0.0, 0.0),
        mat=mat_antler_felt,
        parent=tail,
        subsurf=1,
    )

    # --- SkisGroup (child of RudolfRoot, at Y=0) with independent Elan ACE SkiLeft & SkiRight ---
    skis_group = make_empty("SkisGroup", (0.0, 0.0, 0.0), parent=root)
    for side in (-1, 1):
        side_name = "Left" if side < 0 else "Right"
        tag = "L" if side < 0 else "R"
        sx = side * 0.145
        ski_node = make_empty(f"Ski{side_name}", (sx, 0.0, 0.0), parent=skis_group)
        create_elan_ski(f"Ski_{tag}", parent=ski_node, length=1.62, width=0.106, with_binding=True)

    # --- Burton After School Special SnowboardGroup (length along Blender Y = glTF +Z DOWNHILL!!) ---
    board_group = make_empty("SnowboardGroup", (0.0, 0.0, 0.0), parent=root)
    create_burton_snowboard("Snowboard", parent=board_group, length=1.48, width=0.295, with_bindings=True)

    # --- Classic Davos Wooden Alpine Sled (grounded at Z=0, facing -Y = glTF +Z downhill!) ---
    create_alpine_sled("Rudolf_Sled", parent=root, location=(0.0, 0.0, 0.0))

    # --- Glossy Crimson Festive Snow Saucer (grounded at Z=0, facing -Y = glTF +Z downhill!) ---
    create_snow_saucer("Rudolf_Saucer", parent=root, location=(0.0, 0.0, 0.0))

    export_glb(output_path)


def _render_single_gear_thumbnail(
    builder_fn,
    output_png: str,
    cam_loc: tuple[float, float, float],
    target: tuple[float, float, float],
    lens_mm: float = 48.0,
    resolution: int = 512,
) -> None:
    """Render a crisp 512x512 transparent-background studio thumbnail PNG via Blender EEVEE."""
    clear_scene()
    builder_fn()

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = resolution
    scene.render.resolution_y = resolution
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"

    # Rich, punchy color management (AgX or Standard) with crisp highlights
    try:
        scene.view_settings.view_transform = "AgX"
        scene.view_settings.look = "AgX - Punchy"
    except Exception:
        try:
            scene.view_settings.look = "None"
        except Exception:
            pass
    scene.view_settings.exposure = 0.05

    # Clean alpine studio world reflection so metallic steel & gold rims gleam with deep crimson contrast
    world = bpy.data.worlds.new("GearStudioWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.36, 0.46, 0.62, 1.0)
        bg.inputs["Strength"].default_value = 0.52

    def _add_area_light(lname: str, loc: tuple[float, float, float], energy: float, color, size: float):
        ldata = bpy.data.lights.new(lname, type="AREA")
        ldata.energy = energy
        ldata.color = color
        ldata.size = size
        lobj = bpy.data.objects.new(lname, ldata)
        scene.collection.objects.link(lobj)
        lobj.location = loc
        direction = Vector(target) - Vector(loc)
        lobj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        return lobj

    # 3-point alpine studio lighting: warm golden key, cool crisp fill, bright specular rim
    _add_area_light("Studio_Key", (1.6, -2.0, 2.2), 210.0, (1.0, 0.94, 0.86), 1.5)
    _add_area_light("Studio_Fill", (-2.0, -1.2, 1.4), 72.0, (0.74, 0.88, 1.0), 2.0)
    _add_area_light("Studio_Rim", (-0.6, 2.2, 1.8), 165.0, (1.0, 0.97, 0.90), 1.3)
    _add_area_light("Studio_TopBounce", (0.2, -0.3, 2.5), 42.0, (1.0, 0.98, 0.95), 1.6)

    cam_data = bpy.data.cameras.new("StudioCam")
    cam_data.lens = lens_mm
    cam_obj = bpy.data.objects.new("StudioCam", cam_data)
    scene.collection.objects.link(cam_obj)
    cam_obj.location = cam_loc
    direction = Vector(target) - Vector(cam_loc)
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_obj

    abs_out = os.path.abspath(output_png)
    ensure_dir(abs_out)
    scene.render.filepath = abs_out
    bpy.ops.render.render(write_still=True)
    size_kb = os.path.getsize(abs_out) / 1024.0
    print(f"[PREVIEW] {output_png} ({size_kb:.1f} KB)")


def render_gear_previews(tex_dir: str = "public/assets/textures") -> None:
    """Render 512x512 Gear Select studio thumbnails for Rudolf_Sled and Rudolf_Saucer."""
    _render_single_gear_thumbnail(
        builder_fn=lambda: create_alpine_sled("Rudolf_Sled", parent=None, location=(0.0, 0.0, 0.0)),
        output_png=os.path.join(tex_dir, "sled_preview.png"),
        cam_loc=(1.32, -1.52, 0.92),
        target=(0.0, -0.10, 0.16),
        lens_mm=52.0,
        resolution=512,
    )
    _render_single_gear_thumbnail(
        builder_fn=lambda: create_snow_saucer("Rudolf_Saucer", parent=None, location=(0.0, 0.0, 0.0)),
        output_png=os.path.join(tex_dir, "saucer_preview.png"),
        cam_loc=(0.76, -1.04, 0.90),
        target=(0.0, 0.0, 0.07),
        lens_mm=52.0,
        resolution=512,
    )


if __name__ == "__main__":
    build_rudolf("public/assets/rudolf.glb")
    render_gear_previews("public/assets/textures")

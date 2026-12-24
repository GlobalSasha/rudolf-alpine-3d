"""Build sleek, lively, Pixar-stylized 3D skiing/snowboarding penguins & 4-seat retro alpine bobsled!

Exports: public/assets/penguins.glb
Root nodes (Three.js Y-up after glTF export, facing +Z downhill):
  - Penguin_0  (Pro Snowboarder: slouchy red beanie, curved wraparound shades, red-gold scarf, tangerine board)
  - Penguin_1  (Street Snowboarder: emerald-cream ribbed beanie, teal-ivory scarf, magenta-obsidian board)
  - Penguin_2  (Freeride Skier: curved glacier goggles, swept golden crest, coral scarf, cobalt skis + poles)
  - Penguin_3  (Alpine Skier: glossy navy ski helmet + goggles, amber scarf, mint-white skis + poles)
  - PenguinBobsled (Streamlined lofted 4-seat alpine bobsled with chrome headlights, curved runners & 4 riders!)

Each Penguin_* node contains animated child pivots:
  BodyPivot -> LeftFlipper, RightFlipper, ScarfTail
PenguinBobsled contains:
  HullPivot -> Rider_0..Rider_3 (each with LeftFlipper, RightFlipper, ScarfTail)
"""

import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy
import bmesh
from mathutils import Vector

from common import (
    clear_scene,
    ensure_dir,
    make_material,
    make_empty,
    create_ellipsoid,
    create_rounded_box,
    create_tapered_cylinder,
    create_tapered_curve_tube,
    add_subsurf,
    set_smooth,
    assign_material,
    link_obj,
    export_glb,
)


def srgb(r: float, g: float, b: float) -> tuple[float, float, float]:
    """Convert sRGB (0..1) to Blender linear RGB so Three.js renders rich, saturated colors instead of washed-out pastels."""
    def _lin(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (_lin(r), _lin(g), _lin(b))


def _create_lathe_body(
    name: str,
    profile: list[tuple[float, float, float]],
    mat: bpy.types.Material,
    parent: bpy.types.Object,
    segments: int = 24,
) -> bpy.types.Object:
    """Create a seamless organic lathe mesh from (rx, ry, z) rings."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    rings = []
    for rx, ry, z in profile:
        ring = []
        for i in range(segments):
            a = math.tau * i / segments
            # Subtle plumpness in front belly (-Y in Blender = +Z in glTF forward!)
            y_val = ry * math.sin(a)
            if y_val < 0:
                y_val *= 1.08
            ring.append(bm.verts.new((rx * math.cos(a), y_val, z)))
        rings.append(ring)

    for r in range(len(rings) - 1):
        for i in range(segments):
            inext = (i + 1) % segments
            bm.faces.new((rings[r][i], rings[r][inext], rings[r + 1][inext], rings[r + 1][i]))

    bot_c = bm.verts.new((0.0, 0.0, profile[0][2] - 0.015))
    top_c = bm.verts.new((0.0, 0.0, profile[-1][2] + 0.015))
    for i in range(segments):
        inext = (i + 1) % segments
        bm.faces.new((rings[0][inext], rings[0][i], bot_c))
        bm.faces.new((rings[-1][i], rings[-1][inext], top_c))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, parent)
    set_smooth(obj, True)
    add_subsurf(obj, 1)
    assign_material(obj, mat)
    return obj


def _create_curved_snowboard(
    name: str,
    deck_mat: bpy.types.Material,
    stripe_mat: bpy.types.Material,
    edge_mat: bpy.types.Material,
    parent: bpy.types.Object,
) -> None:
    """Sculpted twin-tip snowboard along Blender -Y/+Y (glTF +Z/-Z) with upturned rocker tips."""
    mesh = bpy.data.meshes.new(f"{name}_Deck")
    bm = bmesh.new()
    length = 1.48
    stations = 18
    top_l, top_r, bot_l, bot_r = [], [], [], []
    for i in range(stations + 1):
        u = (i / stations) * 2.0 - 1.0  # -1..1 along board length
        y = u * (length * 0.5)
        abs_u = abs(u)
        # Tapered waist + rounded twin tips
        if abs_u > 0.72:
            tip_t = (abs_u - 0.72) / 0.28
            half_w = 0.215 * math.sqrt(max(0.06, 1.0 - tip_t * tip_t * 0.92))
            rocker = 0.095 * (tip_t ** 2.1)
        else:
            # Subtle hourglass carving sidecut
            half_w = 0.185 + 0.03 * (abs_u / 0.72) ** 2
            rocker = 0.0
        thick = 0.040 * (1.0 - 0.30 * max(0.0, abs_u - 0.75) / 0.25)
        z_bot = 0.030 + rocker
        z_top = z_bot + thick
        top_l.append(bm.verts.new((-half_w, y, z_top)))
        top_r.append(bm.verts.new((half_w, y, z_top)))
        bot_l.append(bm.verts.new((-half_w * 0.94, y, z_bot)))
        bot_r.append(bm.verts.new((half_w * 0.94, y, z_bot)))

    for i in range(stations):
        bm.faces.new((top_l[i], top_r[i], top_r[i + 1], top_l[i + 1]))
        bm.faces.new((bot_r[i], bot_l[i], bot_l[i + 1], bot_r[i + 1]))
        bm.faces.new((bot_l[i], top_l[i], top_l[i + 1], bot_l[i + 1]))
        bm.faces.new((top_r[i], bot_r[i], bot_r[i + 1], top_r[i + 1]))
    bm.faces.new((bot_l[0], bot_r[0], top_r[0], top_l[0]))
    bm.faces.new((top_l[-1], top_r[-1], bot_r[-1], bot_l[-1]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(f"{name}_Deck", mesh)
    link_obj(obj, parent)
    set_smooth(obj, True)
    add_subsurf(obj, 1)
    assign_material(obj, deck_mat)

    # Clean diagonal racing graphic stripe on top deck
    create_rounded_box(
        f"{name}_Graphic",
        size=(0.11, 0.96, 0.012),
        location=(0.0, 0.0, 0.048),
        rotation=(0.0, 0.0, 0.14),
        bevel=0.004,
        segments=2,
        mat=stripe_mat,
        parent=parent,
    )
    # Minimalist sculpted binding straps
    for by in (-0.28, 0.28):
        create_rounded_box(
            f"{name}_BindBase_{by:+.2f}",
            size=(0.24, 0.16, 0.025),
            location=(0.0, by, 0.056),
            rotation=(0.0, 0.0, 0.22),
            bevel=0.008,
            segments=2,
            mat=edge_mat,
            parent=parent,
        )


def _create_carving_skis(
    name: str,
    ski_mat: bpy.types.Material,
    tip_mat: bpy.types.Material,
    bind_mat: bpy.types.Material,
    parent: bpy.types.Object,
) -> None:
    """Pair of sleek sculpted twin-tip skis with curved upturned tips."""
    for side in (-1, 1):
        sx = side * 0.175
        pts = [
            (sx, 0.72, 0.042, 0.026),
            (sx, 0.52, 0.022, 0.032),
            (sx, 0.0, 0.022, 0.030),
            (sx, -0.58, 0.024, 0.034),
            (sx, -0.82, 0.125, 0.024),
        ]
        # Flattened smooth ski plank using curve tube scaled in Z
        ski = create_tapered_curve_tube(
            f"{name}_Ski_{'L' if side < 0 else 'R'}",
            pts,
            mat=ski_mat,
            parent=parent,
            bevel_res=4,
            curve_res=10,
        )
        ski.scale = (2.1, 1.0, 0.42)
        # Apply scale nicely by keeping clean location
        ski.location = (sx * (1.0 - 2.1), 0.0, 0.012)

        # Contrasting nose tip accent & sleek binding
        create_ellipsoid(
            f"{name}_Tip_{'L' if side < 0 else 'R'}",
            radii=(0.058, 0.09, 0.016),
            location=(sx, -0.74, 0.068),
            rotation=(0.48, 0.0, 0.0),
            mat=tip_mat,
            parent=parent,
            segments=12,
            rings=8,
            subsurf=0,
        )
        create_rounded_box(
            f"{name}_Bind_{'L' if side < 0 else 'R'}",
            size=(0.095, 0.24, 0.036),
            location=(sx, 0.02, 0.036),
            bevel=0.008,
            segments=2,
            mat=bind_mat,
            parent=parent,
        )


def _build_stylized_penguin(
    name: str,
    parent: bpy.types.Object | None,
    feather_color: tuple[float, float, float],
    scarf_main: tuple[float, float, float],
    scarf_accent: tuple[float, float, float],
    gear: str,  # 'snowboard' | 'ski' | 'seated'
    board_color: tuple[float, float, float],
    board_accent: tuple[float, float, float],
    hat_style: str,  # 'slouch_red' | 'striped_beanie' | 'blonde_tuft' | 'helmet'
    hat_color: tuple[float, float, float],
    eyewear: str,  # 'shades' | 'goggles' | 'none'
    vest_color: tuple[float, float, float] | None = None,
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    scale: float = 1.0,
) -> bpy.types.Object:
    """Sculpt a smooth, expressive, Pixar-like alpine penguin with animated pivots."""
    root = make_empty(name, location=location, parent=parent)
    body_pivot = make_empty(f"{name}_BodyPivot", location=(0.0, 0.0, 0.0), parent=root)
    body_pivot.scale = (scale, scale, scale)

    feather_mat = make_material(f"{name}_Feather", srgb(*feather_color), roughness=0.40, coat=0.22, coat_roughness=0.25)
    belly_mat = make_material("Penguin_Belly", srgb(0.96, 0.97, 0.99), roughness=0.55)
    beak_mat = make_material("Penguin_Beak", srgb(0.99, 0.58, 0.06), roughness=0.32, coat=0.28)
    foot_mat = make_material("Penguin_Foot", srgb(0.96, 0.52, 0.06), roughness=0.42)
    eye_white = make_material("Penguin_EyeWhite", srgb(0.99, 0.99, 1.0), roughness=0.16)
    eye_pupil = make_material("Penguin_EyePupil", srgb(0.04, 0.05, 0.08), roughness=0.05, coat=0.70)
    cheek_mat = make_material("Penguin_Cheek", srgb(0.96, 0.48, 0.55), roughness=0.70)
    scarf_m = make_material(f"{name}_ScarfMain", srgb(*scarf_main), roughness=0.78)
    scarf_a = make_material(f"{name}_ScarfAcc", srgb(*scarf_accent), roughness=0.78)
    hat_m = make_material(f"{name}_Hat", srgb(*hat_color), roughness=0.72)
    board_m = make_material(f"{name}_Board", srgb(*board_color), roughness=0.20, metallic=0.12, coat=0.60)
    board_a = make_material(f"{name}_BoardAcc", srgb(*board_accent), roughness=0.26, metallic=0.10)
    dark_trim = make_material("Penguin_DarkTrim", srgb(0.09, 0.11, 0.16), roughness=0.30, metallic=0.35)
    shades_m = make_material("Penguin_Shades", srgb(0.05, 0.07, 0.12), roughness=0.08, metallic=0.80, coat=0.85)
    goggle_lens = make_material(
        "Penguin_GoggleLens",
        srgb(0.14, 0.78, 0.98),
        roughness=0.08,
        metallic=0.72,
        coat=0.85,
        emission=srgb(0.08, 0.48, 0.65),
        emission_strength=0.40,
    )
    pole_m = make_material("Penguin_Pole", srgb(0.84, 0.88, 0.94), roughness=0.26, metallic=0.68)

    # Stand group rotates sideways for snowboarders while keeping board pointing downhill (-Y)!
    stand_grp = make_empty(f"{name}_Stance", location=(0.0, 0.0, 0.0), parent=body_pivot)
    if gear == 'snowboard':
        _create_curved_snowboard(name, board_m, board_a, dark_trim, body_pivot)
        stand_grp.rotation_euler = (0.0, 0.0, -0.82)
        for by in (-0.28, 0.28):
            create_ellipsoid(
                f"{name}_Foot_{by:+.2f}",
                radii=(0.11, 0.15, 0.048),
                location=(0.02, by, 0.085),
                rotation=(0.0, 0.0, 1.32),
                mat=foot_mat,
                parent=body_pivot,
                segments=14,
                rings=8,
                subsurf=0,
            )
    elif gear == 'ski':
        _create_carving_skis(name, board_m, board_a, dark_trim, body_pivot)
        for side in (-1, 1):
            create_ellipsoid(
                f"{name}_Foot_{side}",
                radii=(0.095, 0.145, 0.048),
                location=(side * 0.175, -0.02, 0.075),
                mat=foot_mat,
                parent=body_pivot,
                segments=14,
                rings=8,
                subsurf=0,
            )
    else:
        # Seated in bobsled: cute rounded orange feet kicked forward (-Y)!
        for side in (-1, 1):
            create_ellipsoid(
                f"{name}_Foot_{side}",
                radii=(0.095, 0.14, 0.052),
                location=(side * 0.16, -0.34, 0.18),
                rotation=(0.75, 0.0, side * 0.15),
                mat=foot_mat,
                parent=stand_grp,
                segments=14,
                rings=8,
                subsurf=0,
            )

    # Seamless organic pear-drop penguin body (from cozy bottom up through neck into head!)
    body_profile = [
        (0.18, 0.17, 0.12),
        (0.34, 0.32, 0.22),
        (0.41, 0.38, 0.42),
        (0.39, 0.36, 0.64),
        (0.31, 0.29, 0.84),
        (0.24, 0.23, 0.95),  # cozy neck
        (0.28, 0.27, 1.12),  # cheeks
        (0.27, 0.26, 1.26),  # brow
        (0.20, 0.19, 1.37),  # crown
        (0.08, 0.08, 1.42),
    ]
    _create_lathe_body(f"{name}_Body", body_profile, feather_mat, stand_grp, segments=22)

    # Smooth white belly patch sculpted seamlessly onto front chest (-Y) when not wearing a full jacket/vest
    if vest_color is None:
        create_ellipsoid(
            f"{name}_Belly",
            radii=(0.285, 0.22, 0.36),
            location=(0.0, -0.205, 0.51),
            rotation=(0.08, 0.0, 0.0),
            mat=belly_mat,
            parent=stand_grp,
            segments=18,
            rings=12,
            subsurf=1,
        )
    # Cute little upturned tail feather stub at rear (+Y)
    create_ellipsoid(
        f"{name}_Tail",
        radii=(0.09, 0.14, 0.07),
        location=(0.0, 0.35, 0.24),
        rotation=(0.45, 0.0, 0.0),
        mat=feather_mat,
        parent=stand_grp,
        segments=10,
        rings=8,
        subsurf=0,
    )

    # Optional sleek tailored winter vest/hoodie (sculpted organic collar & contour — zero clipping!)
    if vest_color is not None:
        vest_m = make_material(f"{name}_Vest", srgb(*vest_color), roughness=0.66)
        vest_profile = [
            (0.39, 0.37, 0.24),
            (0.455, 0.435, 0.44),
            (0.435, 0.415, 0.66),
            (0.355, 0.335, 0.85),
            (0.275, 0.265, 0.93),
        ]
        _create_lathe_body(f"{name}_VestMesh", vest_profile, vest_m, stand_grp, segments=22)
        # Clean minimalist zipper seam cleanly proud of the vest surface
        create_tapered_curve_tube(
            f"{name}_Zip",
            [
                (0.0, -0.405, 0.27, 0.015),
                (0.0, -0.475, 0.46, 0.016),
                (0.0, -0.445, 0.68, 0.016),
                (0.0, -0.340, 0.87, 0.014),
            ],
            mat=dark_trim,
            parent=stand_grp,
            bevel_res=3,
            curve_res=4,
        )

    # Soft sculpted smiling orange beak (upper curved bill + cheerful lower bill!)
    create_ellipsoid(
        f"{name}_BeakUpper",
        radii=(0.125, 0.165, 0.068),
        location=(0.0, -0.295, 1.135),
        rotation=(-0.12, 0.0, 0.0),
        mat=beak_mat,
        parent=stand_grp,
        segments=16,
        rings=10,
        subsurf=1,
    )
    create_ellipsoid(
        f"{name}_BeakLower",
        radii=(0.098, 0.125, 0.048),
        location=(0.0, -0.275, 1.088),
        rotation=(0.14, 0.0, 0.0),
        mat=beak_mat,
        parent=stand_grp,
        segments=14,
        rings=8,
        subsurf=0,
    )

    # Expressive glossy eyes with white highlights & soft rosy cheeks
    for side in (-1, 1):
        create_ellipsoid(
            f"{name}_EyeW_{side}",
            radii=(0.068, 0.048, 0.082),
            location=(side * 0.082, -0.245, 1.225),
            rotation=(0.0, 0.0, side * 0.16),
            mat=eye_white,
            parent=stand_grp,
            segments=12,
            rings=8,
            subsurf=0,
        )
        create_ellipsoid(
            f"{name}_EyeP_{side}",
            radii=(0.036, 0.028, 0.046),
            location=(side * 0.084, -0.282, 1.228),
            mat=eye_pupil,
            parent=stand_grp,
            segments=10,
            rings=8,
            subsurf=0,
        )
        # Tiny sparkling eye catchlight makes characters come alive instantly!
        create_ellipsoid(
            f"{name}_Spark_{side}",
            radii=(0.013, 0.012, 0.015),
            location=(side * 0.096, -0.304, 1.246),
            mat=eye_white,
            parent=stand_grp,
            segments=8,
            rings=6,
            subsurf=0,
        )
        create_ellipsoid(
            f"{name}_Cheek_{side}",
            radii=(0.052, 0.032, 0.038),
            location=(side * 0.165, -0.215, 1.135),
            rotation=(0.0, 0.0, side * 0.45),
            mat=cheek_mat,
            parent=stand_grp,
            segments=10,
            rings=6,
            subsurf=0,
        )

    # Smooth contoured eyewear (curved along face arc — zero flat sticking boxes!)
    if eyewear == 'shades':
        for side in (-1, 1):
            create_ellipsoid(
                f"{name}_ShadeLens_{side}",
                radii=(0.095, 0.045, 0.065),
                location=(side * 0.095, -0.272, 1.225),
                rotation=(0.06, -side * 0.12, side * 0.22),
                mat=shades_m,
                parent=stand_grp,
                segments=14,
                rings=8,
                subsurf=0,
            )
        create_tapered_curve_tube(
            f"{name}_ShadeBridge",
            [
                (-0.22, -0.14, 1.225, 0.018),
                (-0.15, -0.26, 1.228, 0.022),
                (0.0, -0.295, 1.235, 0.022),
                (0.15, -0.26, 1.228, 0.022),
                (0.22, -0.14, 1.225, 0.018),
            ],
            mat=shades_m,
            parent=stand_grp,
            bevel_res=3,
            curve_res=4,
        )
    elif eyewear == 'goggles':
        # Curved wraparound glacier ski goggles!
        create_tapered_curve_tube(
            f"{name}_GoggleFrame",
            [
                (-0.17, -0.21, 1.23, 0.068),
                (-0.08, -0.285, 1.235, 0.074),
                (0.0, -0.295, 1.232, 0.066),
                (0.08, -0.285, 1.235, 0.074),
                (0.17, -0.21, 1.23, 0.068),
            ],
            mat=dark_trim,
            parent=stand_grp,
            bevel_res=4,
            curve_res=4,
        )
        create_tapered_curve_tube(
            f"{name}_GoggleGlass",
            [
                (-0.15, -0.228, 1.23, 0.052),
                (-0.075, -0.302, 1.235, 0.058),
                (0.0, -0.312, 1.232, 0.052),
                (0.075, -0.302, 1.235, 0.058),
                (0.15, -0.228, 1.23, 0.052),
            ],
            mat=goggle_lens,
            parent=stand_grp,
            bevel_res=4,
            curve_res=4,
        )
        # Elastic goggle strap wrapping smoothly around head
        strap_pts = []
        for i in range(9):
            a = math.pi * 0.15 + (math.pi * 0.7) * (i / 8.0)  # back half (+Y)
            strap_pts.append((0.282 * math.cos(a), 0.275 * math.sin(a), 1.225, 0.026))
        create_tapered_curve_tube(f"{name}_GoggleStrap", strap_pts, mat=dark_trim, parent=stand_grp, bevel_res=3, curve_res=3)

    # Cozy sculpted knitted scarf around neck + flowing animated ScarfTail!
    ring_pts = []
    for i in range(13):
        a = math.tau * i / 12.0
        ring_pts.append((0.268 * math.cos(a), 0.258 * math.sin(a), 0.945 + 0.015 * math.sin(a * 2.0), 0.062))
    create_tapered_curve_tube(f"{name}_ScarfNeck", ring_pts, mat=scarf_m, parent=stand_grp, bevel_res=3, curve_res=3)
    ring_pts2 = []
    for i in range(13):
        a = math.tau * i / 12.0
        ring_pts2.append((0.272 * math.cos(a), 0.262 * math.sin(a), 0.985, 0.036))
    create_tapered_curve_tube(f"{name}_ScarfStripe", ring_pts2, mat=scarf_a, parent=stand_grp, bevel_res=3, curve_res=3)

    scarf_tail_pivot = make_empty(f"{name}_ScarfTail", location=(0.14, 0.21, 0.93), parent=stand_grp)
    tail_len = 0.24 if gear == 'seated' else 0.34
    create_tapered_curve_tube(
        f"{name}_ScarfTailMesh",
        [
            (0.0, 0.0, 0.0, 0.052),
            (0.04, tail_len * 0.40, -0.04, 0.050),
            (0.02, tail_len * 0.75, -0.10, 0.044),
            (0.05, tail_len, -0.13, 0.030),
        ],
        mat=scarf_m,
        parent=scarf_tail_pivot,
        bevel_res=3,
        curve_res=4,
    )

    # Sculpted headwear (organic curves, soft knitted cuffs, zero geometric stiffness!)
    if hat_style == 'slouch_red':
        # Cozy slouchy red beanie sweeping gracefully back with pom-pom
        cuff_pts = [(0.265 * math.cos(math.tau * i / 12), 0.255 * math.sin(math.tau * i / 12), 1.32, 0.052) for i in range(13)]
        create_tapered_curve_tube(f"{name}_HatCuff", cuff_pts, mat=hat_m, parent=stand_grp, bevel_res=3, curve_res=3)
        create_tapered_curve_tube(
            f"{name}_HatSlouch",
            [
                (0.0, -0.04, 1.34, 0.25),
                (0.0, 0.05, 1.47, 0.23),
                (0.0, 0.20, 1.54, 0.15),
                (0.0, 0.32, 1.49, 0.07),
            ],
            mat=hat_m,
            parent=stand_grp,
            bevel_res=5,
            curve_res=5,
        )
        create_ellipsoid(f"{name}_Pom", (0.085, 0.085, 0.085), (0.0, 0.36, 1.47), mat=hat_m, parent=stand_grp, segments=12, rings=8, subsurf=0)
    elif hat_style == 'striped_beanie':
        cuff_pts = [(0.268 * math.cos(math.tau * i / 12), 0.258 * math.sin(math.tau * i / 12), 1.315, 0.055) for i in range(13)]
        create_tapered_curve_tube(f"{name}_BeanieCuff", cuff_pts, mat=dark_trim, parent=stand_grp, bevel_res=3, curve_res=3)
        stripe_pts = [(0.242 * math.cos(math.tau * i / 12), 0.232 * math.sin(math.tau * i / 12), 1.40, 0.048) for i in range(13)]
        create_tapered_curve_tube(f"{name}_BeanieStripe", stripe_pts, mat=belly_mat, parent=stand_grp, bevel_res=3, curve_res=3)
        create_ellipsoid(f"{name}_BeanieDome", (0.245, 0.235, 0.20), (0.0, 0.0, 1.41), mat=hat_m, parent=stand_grp, segments=16, rings=10, subsurf=0)
        create_ellipsoid(f"{name}_Pom", (0.095, 0.095, 0.095), (0.0, 0.02, 1.64), mat=dark_trim, parent=stand_grp, segments=12, rings=8, subsurf=0)
    elif hat_style == 'helmet':
        # Glossy streamlined ski helmet
        helm_m = make_material(f"{name}_Helmet", srgb(*hat_color), roughness=0.20, coat=0.78)
        create_ellipsoid(f"{name}_HelmetShell", (0.295, 0.295, 0.245), (0.0, 0.02, 1.32), mat=helm_m, parent=stand_grp, segments=18, rings=10, subsurf=0)
        create_tapered_curve_tube(
            f"{name}_HelmStripe",
            [
                (0.0, -0.24, 1.38, 0.032),
                (0.0, -0.05, 1.56, 0.036),
                (0.0, 0.22, 1.46, 0.030),
            ],
            mat=scarf_a,
            parent=stand_grp,
            bevel_res=3,
            curve_res=5,
        )
    else:
        # Swept organic golden hair locks (tapered curves, zero spiky cones!)
        for idx, (x0, x1, y1, z1) in enumerate([
            (-0.10, -0.22, -0.10, 1.46),
            (-0.02, -0.08, -0.22, 1.42),
            (0.05, 0.14, -0.18, 1.45),
            (0.08, 0.20, 0.06, 1.48),
        ]):
            create_tapered_curve_tube(
                f"{name}_Hair_{idx}",
                [
                    (x0, 0.04, 1.42, 0.068),
                    ((x0 + x1) * 0.55, y1 * 0.55, z1 + 0.05, 0.052),
                    (x1, y1, z1 - 0.04, 0.012),
                ],
                mat=hat_m,
                parent=stand_grp,
                bevel_res=3,
                curve_res=4,
            )

    # Sleek tapered organic curved penguin flippers (LeftFlipper / RightFlipper pivots)
    for side in (-1, 1):
        fname = "LeftFlipper" if side < 0 else "RightFlipper"
        fpivot = make_empty(f"{name}_{fname}", location=(side * 0.35, 0.0, 0.80), parent=stand_grp)
        flipper_pts = [
            (0.0, 0.0, 0.0, 0.065),
            (side * 0.11, 0.02, -0.16, 0.072),
            (side * 0.16, 0.05, -0.34, 0.058),
            (side * 0.14, 0.08, -0.46, 0.022),
        ]
        flip = create_tapered_curve_tube(f"{name}_{fname}_Mesh", flipper_pts, mat=feather_mat, parent=fpivot, bevel_res=4, curve_res=4)
        flip.scale = (1.0, 0.58, 1.0)

        if gear == 'ski':
            create_tapered_cylinder(
                f"{name}_Pole_{side}",
                r_bottom=0.011,
                r_top=0.014,
                height=0.82,
                location=(side * 0.15, 0.15, -0.62),
                rotation=(0.45, 0.0, 0.0),
                segments=8,
                mat=pole_m,
                parent=fpivot,
            )
            create_ellipsoid(
                f"{name}_PoleGrip_{side}",
                (0.022, 0.022, 0.055),
                (side * 0.15, 0.04, -0.40),
                rotation=(0.45, 0.0, 0.0),
                mat=dark_trim,
                parent=fpivot,
                segments=8,
                rings=6,
                subsurf=0,
            )
            create_ellipsoid(
                f"{name}_PoleBasket_{side}",
                (0.048, 0.048, 0.010),
                (side * 0.15, 0.30, -0.92),
                rotation=(0.45, 0.0, 0.0),
                mat=dark_trim,
                parent=fpivot,
                segments=10,
                rings=6,
                subsurf=0,
            )

    return root


def _build_bobsled() -> bpy.types.Object:
    """Sculpt a sleek, laconic, streamlined 4-seater retro alpine bobsled with 4 cheering penguins."""
    root = make_empty("PenguinBobsled", location=(0.0, 0.0, 0.0))
    hull_pivot = make_empty("HullPivot", location=(0.0, 0.0, 0.0), parent=root)

    hull_mat = make_material("Bobsled_Hull", srgb(0.80, 0.16, 0.18), roughness=0.22, metallic=0.16, coat=0.72)
    cream_trim = make_material("Bobsled_Cream", srgb(0.96, 0.92, 0.82), roughness=0.32, coat=0.35)
    brass_mat = make_material("Bobsled_Brass", srgb(0.88, 0.68, 0.24), roughness=0.22, metallic=0.82)
    chrome_mat = make_material("Bobsled_Chrome", srgb(0.86, 0.90, 0.95), roughness=0.16, metallic=0.90)
    runner_mat = make_material("Bobsled_Runner", srgb(0.10, 0.84, 0.56), roughness=0.22, metallic=0.45, coat=0.55)
    dark_seat = make_material("Bobsled_Cockpit", srgb(0.14, 0.16, 0.22), roughness=0.72)
    lamp_mat = make_material(
        "Bobsled_Lamp",
        srgb(1.0, 0.96, 0.78),
        roughness=0.12,
        emission=srgb(1.0, 0.86, 0.45),
        emission_strength=2.2,
    )

    # Streamlined lofted bobsled canoe-tub hull (Blender -Y = forward downhill, +Y = rear)
    mesh = bpy.data.meshes.new("Bobsled_HullMesh")
    bm = bmesh.new()
    # (y, half_width, bottom_z, rail_z) from tapered nose to rounded tail
    stations = [
        (-2.35, 0.14, 0.34, 0.58),
        (-2.05, 0.46, 0.22, 0.78),
        (-1.55, 0.62, 0.18, 0.92),
        (-0.85, 0.66, 0.18, 0.84),
        (0.0, 0.66, 0.18, 0.82),
        (0.95, 0.64, 0.19, 0.84),
        (1.75, 0.56, 0.24, 0.92),
        (2.15, 0.36, 0.36, 0.88),
    ]
    cross_steps = 12
    rings = []
    for y, hw, bz, rz in stations:
        ring = []
        for k in range(cross_steps):
            # U-shaped smooth hull bottom curving up to sleek cockpit walls
            t = k / (cross_steps - 1)  # 0 (left top rail) -> 0.5 (keel) -> 1 (right top rail)
            ang = math.pi * (1.0 - t)  # pi..0
            x = -hw * math.cos(ang)
            z = rz - (rz - bz) * math.sin(ang) ** 0.82
            ring.append(bm.verts.new((x, y, z)))
        # Inner floor vertices so cockpit looks cleanly hollowed!
        ring.append(bm.verts.new((hw * 0.78, y, bz + 0.16)))
        ring.append(bm.verts.new((-hw * 0.78, y, bz + 0.16)))
        rings.append(ring)

    n = len(rings[0])
    for i in range(len(rings) - 1):
        for k in range(n):
            kn = (k + 1) % n
            bm.faces.new((rings[i][k], rings[i][kn], rings[i + 1][kn], rings[i + 1][k]))

    # Cap front nose & rear tail cleanly
    nose_c = bm.verts.new((0.0, -2.52, 0.48))
    tail_c = bm.verts.new((0.0, 2.28, 0.68))
    for k in range(n):
        kn = (k + 1) % n
        bm.faces.new((rings[0][kn], rings[0][k], nose_c))
        bm.faces.new((rings[-1][k], rings[-1][kn], tail_c))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    hull_obj = bpy.data.objects.new("Bobsled_Hull", mesh)
    link_obj(hull_obj, hull_pivot)
    set_smooth(hull_obj, True)
    add_subsurf(hull_obj, 1)
    assign_material(hull_obj, hull_mat)

    # Streamlined tapered front cowling hood & sleek flush chrome nose emblem (seamless monocoque contour)
    create_ellipsoid("Bobsled_Hood", (0.52, 0.72, 0.24), (0.0, -1.66, 0.64), (-0.16, 0.0, 0.0), hull_mat, hull_pivot, segments=20, rings=12, subsurf=0)
    create_ellipsoid("Bobsled_ChromeNose", (0.20, 0.14, 0.16), (0.0, -2.41, 0.50), mat=chrome_mat, parent=hull_pivot, segments=16, rings=10, subsurf=0)
    # Sleek center racing stripe down the cowling hood
    create_tapered_curve_tube(
        "Bobsled_HoodStripe",
        [
            (0.0, -2.26, 0.60, 0.032),
            (0.0, -1.78, 0.84, 0.036),
            (0.0, -1.30, 0.88, 0.032),
        ],
        mat=cream_trim,
        parent=hull_pivot,
        bevel_res=3,
        curve_res=5,
    )

    # Cream racing side stripe & brass cockpit trim rails
    for s in (-1, 1):
        create_tapered_curve_tube(
            f"Bobsled_Rail_{s}",
            [
                (s * 0.44, -1.85, 0.82, 0.042),
                (s * 0.65, -0.95, 0.85, 0.044),
                (s * 0.65, 0.65, 0.84, 0.044),
                (s * 0.52, 1.85, 0.91, 0.042),
            ],
            mat=brass_mat,
            parent=hull_pivot,
            bevel_res=4,
            curve_res=6,
        )
        create_tapered_curve_tube(
            f"Bobsled_Stripe_{s}",
            [
                (s * 0.54, -1.7, 0.55, 0.042),
                (s * 0.67, -0.4, 0.52, 0.046),
                (s * 0.63, 1.3, 0.55, 0.042),
            ],
            mat=cream_trim,
            parent=hull_pivot,
            bevel_res=3,
            curve_res=6,
        )

        # Twin streamlined vintage chrome headlights with glowing lenses
        create_tapered_cylinder(
            f"Bobsled_LampBody_{s}",
            r_bottom=0.14,
            r_top=0.11,
            height=0.28,
            location=(s * 0.42, -1.76, 1.02),
            rotation=(math.pi * 0.5, 0.0, 0.0),
            segments=14,
            mat=chrome_mat,
            parent=hull_pivot,
        )
        create_ellipsoid(
            f"Bobsled_LampLens_{s}",
            (0.12, 0.06, 0.12),
            (s * 0.42, -1.90, 1.02),
            mat=lamp_mat,
            parent=hull_pivot,
            segments=12,
            rings=8,
            subsurf=0,
        )

        # Gleaming curved neon-mint bobsled runners + smooth angled struts
        create_tapered_curve_tube(
            f"Bobsled_Runner_{s}",
            [
                (s * 0.56, 2.25, 0.06, 0.048),
                (s * 0.56, 0.8, 0.05, 0.050),
                (s * 0.56, -1.65, 0.05, 0.050),
                (s * 0.56, -2.55, 0.14, 0.046),
                (s * 0.56, -2.92, 0.34, 0.036),
            ],
            mat=runner_mat,
            parent=hull_pivot,
            bevel_res=4,
            curve_res=6,
        )
        for sy in (-1.35, 0.0, 1.35):
            create_tapered_curve_tube(
                f"Bobsled_Strut_{s}_{sy:+.1f}",
                [
                    (s * 0.56, sy, 0.07, 0.038),
                    (s * 0.46, sy, 0.28, 0.042),
                ],
                mat=chrome_mat,
                parent=hull_pivot,
                bevel_res=3,
                curve_res=3,
            )

    # Cozy dark padded cockpit bench inside hull
    create_rounded_box("Bobsled_SeatPad", (0.86, 3.05, 0.16), (0.0, 0.12, 0.34), bevel=0.04, segments=2, mat=dark_seat, parent=hull_pivot)

    # 4 lively colorful penguins sitting single-file one behind another!
    crew_specs = [
        ((0.82, 0.16, 0.22), (0.95, 0.80, 0.24), (0.98, 0.96, 0.90), 'slouch_red', (0.88, 0.14, 0.22), 'shades', -1.02, 0.26),
        ((0.14, 0.52, 0.88), (0.16, 0.78, 0.52), (0.96, 0.98, 1.0), 'striped_beanie', (0.12, 0.56, 0.38), 'none', -0.22, 0.32),
        ((0.94, 0.72, 0.16), (0.86, 0.18, 0.46), (0.12, 0.14, 0.20), 'blonde_tuft', (0.96, 0.82, 0.38), 'goggles', 0.58, 0.38),
        ((0.12, 0.64, 0.38), (0.98, 0.58, 0.12), (0.98, 0.95, 0.86), 'helmet', (0.15, 0.42, 0.84), 'goggles', 1.34, 0.44),
    ]
    for idx, (fcol, sm, sa, hstyle, hcol, eye, sy, sz) in enumerate(crew_specs):
        _build_stylized_penguin(
            name=f"Rider_{idx}",
            parent=hull_pivot,
            feather_color=fcol,
            scarf_main=sm,
            scarf_accent=sa,
            gear='seated',
            board_color=sm,
            board_accent=sa,
            hat_style=hstyle,
            hat_color=hcol,
            eyewear=eye,
            vest_color=None,
            location=(0.0, sy, sz),
            scale=0.86,
        )

    return root


def main():
    clear_scene()

    # 4 distinct, lively freestyle penguins (2 snowboarders + 2 skiers)
    _build_stylized_penguin(
        name="Penguin_0",
        parent=None,
        feather_color=(0.10, 0.13, 0.20),
        scarf_main=(0.88, 0.18, 0.24),
        scarf_accent=(0.98, 0.82, 0.36),
        gear='snowboard',
        board_color=(0.98, 0.46, 0.08),
        board_accent=(0.99, 0.95, 0.78),
        hat_style='slouch_red',
        hat_color=(0.86, 0.14, 0.22),
        eyewear='shades',
        vest_color=None,
        scale=1.06,
    )
    _build_stylized_penguin(
        name="Penguin_1",
        parent=None,
        feather_color=(0.13, 0.18, 0.28),
        scarf_main=(0.12, 0.74, 0.46),
        scarf_accent=(0.96, 0.98, 1.0),
        gear='snowboard',
        board_color=(0.86, 0.12, 0.52),
        board_accent=(0.12, 0.14, 0.20),
        hat_style='striped_beanie',
        hat_color=(0.10, 0.56, 0.34),
        eyewear='none',
        vest_color=(0.11, 0.54, 0.36),
        scale=1.02,
    )
    _build_stylized_penguin(
        name="Penguin_2",
        parent=None,
        feather_color=(0.12, 0.17, 0.26),
        scarf_main=(0.88, 0.14, 0.46),
        scarf_accent=(0.12, 0.14, 0.20),
        gear='ski',
        board_color=(0.16, 0.54, 0.92),
        board_accent=(0.98, 0.86, 0.32),
        hat_style='blonde_tuft',
        hat_color=(0.96, 0.82, 0.38),
        eyewear='goggles',
        vest_color=(0.84, 0.87, 0.92),
        scale=1.04,
    )
    _build_stylized_penguin(
        name="Penguin_3",
        parent=None,
        feather_color=(0.10, 0.14, 0.22),
        scarf_main=(0.98, 0.58, 0.10),
        scarf_accent=(0.98, 0.95, 0.84),
        gear='ski',
        board_color=(0.12, 0.80, 0.64),
        board_accent=(0.98, 0.99, 1.0),
        hat_style='helmet',
        hat_color=(0.15, 0.40, 0.82),
        eyewear='goggles',
        vest_color=(0.16, 0.38, 0.78),
        scale=0.98,
    )

    # Streamlined 4-seat bobsled with 4 cheering penguins
    _build_bobsled()

    out_path = os.path.abspath(
        os.path.join(os.path.dirname(__file__), "..", "..", "public", "assets", "penguins.glb")
    )
    ensure_dir(out_path)
    export_glb(out_path)


if __name__ == "__main__":
    main()

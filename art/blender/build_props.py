"""Build Alpine Props GLB (public/assets/props.glb).

Named root objects (all cleanly grounded at Y=0, centered at origin):
- Gift_Red: 0.75m festive red wrapped box with golden crossed ribbons & 3D sculpted bow
- Gift_Gold: 0.90m metallic gold gift box with crimson satin bow & glowing star topper
- SkiRack: rustic alpine wooden A-frame rack holding colorful skis & snowboards + trailhead signpost
- Rock_0, Rock_1: faceted alpine granite boulders with sculpted white snow caps on top
- SlalomGate: red/blue alpine racing gate poles with taut banner flag
- WoodenLantern: carved wooden post with warm emissive glass lantern
- FinishArch: festive alpine wooden finish arch with red/gold banner and glowing fairy lights
"""

import math
import os
import random
import bpy
import bmesh
from mathutils import Vector

from common import (
    clear_scene,
    gltf_pos,
    make_material,
    make_empty,
    create_ellipsoid,
    create_rounded_box,
    create_tapered_cylinder,
    create_capsule,
    create_tapered_curve_tube,
    set_smooth,
    add_bevel,
    add_subsurf,
    assign_material,
    link_obj,
    export_glb,
)
from gear_meshes import create_burton_snowboard, create_elan_ski

_TEX_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "public", "assets", "textures")
)


def _make_packed_sign_material(
    name: str,
    image_filename: str,
    fallback_rgb: tuple[float, float, float],
    roughness: float = 0.56,
    coat: float = 0.16,
) -> bpy.types.Material:
    """Create a painted wooden trailhead sign material with packed PIL PNG texture."""
    existing = bpy.data.materials.get(name)
    if existing is not None:
        return existing

    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = 0.25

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


def _create_trailhead_arrow_sign(
    name: str,
    length: float,
    thickness: float,
    height: float,
    tip_dir: int,
    location: tuple[float, float, float],
    rotation: tuple[float, float, float],
    mat_wood_frame: bpy.types.Material,
    mat_sign_face: bpy.types.Material,
    mat_iron: bpy.types.Material,
    parent: bpy.types.Object,
) -> bpy.types.Object:
    """Build a shaped 5-sided bevelled wooden alpine trailhead arrow plank.

    - Slot 0 (`mat_wood_frame`): weathered dark wood bevelled border, side rails, and back face
    - Slot 1 (`mat_sign_face`): flush painted front face (-Y facing Rudolf) with crisp [0..1] UVs
    """
    hx = length * 0.5
    hy = thickness * 0.5
    hz = height * 0.5
    # Exact arrow shoulder matching the 1024x256 PIL textures (865/1024 = 0.8447)
    tip_len = length * (1.0 - 865.0 / 1024.0)

    if tip_dir >= 0:
        # Right-pointing arrow (+X nose)
        outline_2d = [
            (-hx, -hz),
            (hx - tip_len, -hz),
            (hx, 0.0),
            (hx - tip_len, hz),
            (-hx, hz),
        ]
    else:
        # Left-pointing arrow (-X nose)
        outline_2d = [
            (-hx + tip_len, -hz),
            (hx, -hz),
            (hx, hz),
            (-hx + tip_len, hz),
            (-hx, 0.0),
        ]

    # Build bevelled dark-wood outer plank shell + crisp recessed/flush painted front face
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()

    # Inset bevel ring on front & back so edges look hand-chamfered without distorting face UVs
    chamfer_y = thickness * 0.16
    inset_s = 0.945

    def ring_pts(y_val: float, shrink: float):
        pts = []
        for x, z in outline_2d:
            pts.append(bm.verts.new((x * shrink, y_val, z * shrink)))
        return pts

    r_front_inner = ring_pts(-hy, inset_s)
    r_front_outer = ring_pts(-hy + chamfer_y, 1.0)
    r_back_outer = ring_pts(hy - chamfer_y, 1.0)
    r_back_inner = ring_pts(hy, inset_s)

    n = len(outline_2d)

    def map_plank_uv(co: Vector) -> tuple[float, float]:
        # Front (-Y) viewed from -Y looking +Y: left = -X (u=0), right = +X (u=1), bottom = -Z (v=0), top = +Z (v=1)
        u = (co.x + hx) / max(1e-4, length)
        v = (co.z + hz) / max(1e-4, height)
        return (max(0.002, min(0.998, u)), max(0.002, min(0.998, v)))

    # Slot 1: Painted front face (-Y outward normal)
    f_front = bm.faces.new(tuple(r_front_inner))
    f_front.material_index = 1
    for loop in f_front.loops:
        # Map inner face full [0..1] onto the PIL texture so painted border aligns cleanly inside dark wood rim
        co = loop.vert.co
        u = (co.x / inset_s + hx) / max(1e-4, length)
        v = (co.z / inset_s + hz) / max(1e-4, height)
        loop[uv_layer].uv = (max(0.002, min(0.998, u)), max(0.002, min(0.998, v)))

    # Slot 0: Dark wood back face (+Y outward normal)
    f_back = bm.faces.new(tuple(reversed(r_back_inner)))
    f_back.material_index = 0
    for loop in f_back.loops:
        loop[uv_layer].uv = map_plank_uv(loop.vert.co)

    # Slot 0: Front chamfer, side rim, and back chamfer strips
    for i in range(n):
        j = (i + 1) % n
        quads = [
            (r_front_outer[i], r_front_outer[j], r_front_inner[j], r_front_inner[i]),
            (r_back_outer[i], r_back_outer[j], r_front_outer[j], r_front_outer[i]),
            (r_back_inner[i], r_back_inner[j], r_back_outer[j], r_back_outer[i]),
        ]
        for q in quads:
            fq = bm.faces.new(q)
            fq.material_index = 0
            for loop in fq.loops:
                loop[uv_layer].uv = map_plank_uv(loop.vert.co)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    mesh.materials.append(mat_wood_frame)
    mesh.materials.append(mat_sign_face)

    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    obj.rotation_euler = rotation
    link_obj(obj, parent)
    set_smooth(obj, False)

    # Rear wrought-iron mounting bracket clamping the plank to Sign_Post (+Y back, never obscuring lettering)
    bolt_x = -0.22 if tip_dir >= 0 else 0.22
    create_rounded_box(
        f"{name}_Bracket",
        size=(0.07, 0.045, height * 0.76),
        location=(bolt_x, hy + 0.018, 0.0),
        bevel=0.006,
        segments=2,
        mat=mat_iron,
        parent=obj,
    )
    # Two small decorative rivets tucked cleanly into the dark wood outer border
    for bz in (-height * 0.44, height * 0.44):
        create_tapered_cylinder(
            f"{name}_Rivet_{bz:+.2f}",
            r_bottom=0.007,
            r_top=0.006,
            height=0.008,
            location=(bolt_x, -hy - 0.002, bz),
            rotation=(math.radians(90.0), 0.0, 0.0),
            segments=8,
            mat=mat_iron,
            parent=obj,
        )

    return obj


def _add_bow(parent, z_top: float, scale: float, mat):
    """Build a sculpted 3D multi-loop gift bow on top of a gift box."""
    # Center knot (low-poly clean rounded knot, << 10k tris)
    create_ellipsoid(
        f"{parent.name}_BowKnot",
        radii=(0.075 * scale, 0.075 * scale, 0.055 * scale),
        location=(0.0, 0.0, z_top + 0.04 * scale),
        mat=mat,
        parent=parent,
        segments=10,
        rings=8,
        subsurf=0,
    )
    # 4 sculpted ribbon loops
    for i in range(4):
        ang = i * (math.pi / 2.0) + math.radians(45.0)
        dx = math.cos(ang) * 0.14 * scale
        dy = math.sin(ang) * 0.14 * scale
        pts = [
            (0.0, 0.0, z_top + 0.03 * scale, 0.025 * scale),
            (dx * 0.9, dy * 0.9, z_top + 0.18 * scale, 0.042 * scale),
            (dx * 1.45, dy * 1.45, z_top + 0.08 * scale, 0.038 * scale),
            (dx * 0.35, dy * 0.35, z_top + 0.02 * scale, 0.024 * scale),
        ]
        create_tapered_curve_tube(f"{parent.name}_BowLoop_{i}", pts, mat=mat, parent=parent, bevel_res=2, curve_res=4)


def _build_granite_crag_piece(
    name: str,
    radius: float,
    seed: int,
    mat_rock,
    mat_snow,
    parent: bpy.types.Object,
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    yaw: float = 0.0,
    snow_lobes: int = 3,
):
    """Build a subdivision-3 geological alpine granite crag with strata ledges,
    faceted cleave planes, crevices, and a surface-conforming wind-drifted snow cap."""
    rng = random.Random(seed)
    piece_root = make_empty(f"{name}_Root", location, parent=parent)
    piece_root.rotation_euler = (0.0, 0.0, yaw)

    mesh = bpy.data.meshes.new(f"{name}_RockMesh")
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=radius)

    # 1. Macro rock proportions & tilted geological bedding strata axis
    sx = rng.uniform(1.06, 1.24)
    sy = rng.uniform(0.84, 1.04)
    sz = rng.uniform(0.74, 0.90)
    strata_axis = Vector((rng.uniform(-0.35, 0.35), rng.uniform(-0.35, 0.35), 1.0)).normalized()
    strata_freq = rng.uniform(4.2, 5.8) / max(0.3, radius)
    strata_phase = rng.uniform(0.0, math.tau)

    # 2. Faceted granite cleave / fracture planes (planar slicing gives crisp alpine rock faces)
    cleave_planes = []
    for _ in range(7):
        n = Vector((rng.uniform(-1.0, 1.0), rng.uniform(-1.0, 1.0), rng.uniform(-0.35, 0.95))).normalized()
        plane_d = radius * rng.uniform(0.62, 0.86)
        cleave_planes.append((n, plane_d))

    # 3. Multi-frequency geological ridge / crevice directions
    fissures = []
    for _ in range(4):
        fn = Vector((rng.uniform(-1.0, 1.0), rng.uniform(-1.0, 1.0), rng.uniform(-0.7, 0.7))).normalized()
        fissures.append((fn, rng.uniform(3.2, 6.0) / max(0.3, radius), rng.uniform(0.0, math.tau)))

    for v in bm.verts:
        p = v.co.copy()

        # Non-spherical macro ridge shaping
        p.x *= sx
        p.y *= sy
        p.z *= sz
        # Broaden base slightly like a settled mountain outcrop
        if p.z < 0.0:
            flare = 1.0 + 0.16 * min(1.0, abs(p.z) / max(0.1, radius * sz))
            p.x *= flare
            p.y *= flare

        # Stratified rock ledges (terraced step harmonic along tilted bedding plane)
        h_strata = p.dot(strata_axis) * strata_freq + strata_phase
        terrace = math.sin(h_strata) + 0.42 * math.sin(2.0 * h_strata + 0.4)
        p += Vector((p.x, p.y, 0.0)).normalized() * (0.068 * radius * terrace) if (p.x * p.x + p.y * p.y) > 1e-6 else Vector()
        p.z += 0.032 * radius * math.cos(h_strata)

        # Sharp faceted cleave planes: compress vertices past each plane tightly onto it
        for n, d_plane in cleave_planes:
            proj = p.dot(n)
            if proj > d_plane:
                excess = proj - d_plane
                p -= n * (excess * 0.78)

        # Crisp V-shaped weathered crevices & angular micro-facets
        crevice_delta = 0.0
        for fn, ffreq, fph in fissures:
            s = abs(math.sin(p.dot(fn) * ffreq + fph))
            # Sharp inward groove when s is near 0
            crevice_delta -= 0.055 * radius * ((1.0 - s) ** 3.0)
        if p.length > 1e-5:
            p += p.normalized() * crevice_delta

        v.co = p

    # Ground firmly on Z = 0 with a planted underside
    min_z = min(v.co.z for v in bm.verts)
    clip_z = min_z + radius * 0.24
    for v in bm.verts:
        if v.co.z < clip_z:
            v.co.z = clip_z
        v.co.z -= clip_z

    # Collect sculpted granite vertex coordinates before freeing bmesh so snow cap conforms tightly
    rock_pts = [v.co.copy() for v in bm.verts]
    max_z = max(p.z for p in rock_pts)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    rock_obj = bpy.data.objects.new(f"{name}_Granite", mesh)
    link_obj(rock_obj, piece_root)
    mod_bev = add_bevel(rock_obj, width=max(0.012, 0.017 * radius), segments=2)
    mod_bev.angle_limit = math.radians(28.0)
    set_smooth(rock_obj, False)
    assign_material(rock_obj, mat_rock)

    # Organic multi-lobe fluffy wind-drifted snow cap clinging asymmetrically to upper rock faces
    def sample_rock_top_z(qx: float, qy: float, search_r: float) -> float:
        best_z = -1e9
        r2 = search_r * search_r
        for rp in rock_pts:
            dx = rp.x - qx
            dy = rp.y - qy
            if dx * dx + dy * dy <= r2 and rp.z > best_z:
                best_z = rp.z
        return best_z if best_z > -1e8 else max_z * 0.72

    snow_bm = bmesh.new()
    wind_ang = rng.uniform(0.0, math.tau)
    wx_dir, wy_dir = math.cos(wind_ang), math.sin(wind_ang)

    lobe_specs = [
        # Main summit wind-drifted pillow (shifted slightly leeward so steep windward granite face stays bare!)
        (wx_dir * radius * 0.14, wy_dir * radius * 0.14, radius * 0.66, radius * 0.58, radius * 0.19),
    ]
    if snow_lobes >= 2:
        lobe_specs.append(
            (-wy_dir * radius * 0.34 + wx_dir * radius * 0.18, wx_dir * radius * 0.34 + wy_dir * radius * 0.18, radius * 0.45, radius * 0.39, radius * 0.15)
        )
    if snow_lobes >= 3:
        lobe_specs.append(
            (wy_dir * radius * 0.30 - wx_dir * radius * 0.12, -wx_dir * radius * 0.30 - wy_dir * radius * 0.12, radius * 0.39, radius * 0.34, radius * 0.13)
        )
    if snow_lobes >= 4:
        lobe_specs.append(
            (wx_dir * radius * 0.44, wy_dir * radius * 0.44, radius * 0.33, radius * 0.29, radius * 0.12)
        )

    for li, (cx, cy, lrx, lry, lrz) in enumerate(lobe_specs):
        base_z = sample_rock_top_z(cx, cy, max(lrx * 0.55, 0.18))
        res = bmesh.ops.create_icosphere(snow_bm, subdivisions=2, radius=1.0)
        p1 = rng.uniform(0.0, math.tau)
        p2 = rng.uniform(0.0, math.tau)
        for v in res["verts"]:
            ux, uy, uz = v.co.x, v.co.y, v.co.z
            puff = (
                1.0
                + 0.15 * math.sin(ux * 3.1 + p1) * math.cos(uy * 2.8 + p2)
                + 0.10 * math.cos(uy * 4.2 - uz * 2.1 + p1)
            )
            px = cx + ux * lrx * puff
            py = cy + uy * lry * puff
            local_rock_z = sample_rock_top_z(px, py, max(lrx * 0.42, 0.16))
            # Conform underside cleanly into the granite shelf, puff top softly like wind-drifted powder
            if uz < 0.0:
                pz = min(base_z, local_rock_z) + uz * lrz * 0.42 - 0.025 * radius
            else:
                drift_shelf = 0.62 * local_rock_z + 0.38 * base_z
                pz = drift_shelf + uz * lrz * (1.12 * puff)
            v.co = Vector((px, py, max(0.04, pz)))

    bmesh.ops.recalc_face_normals(snow_bm, faces=snow_bm.faces)
    snow_mesh = bpy.data.meshes.new(f"{name}_SnowMesh")
    snow_bm.to_mesh(snow_mesh)
    snow_bm.free()

    snow_obj = bpy.data.objects.new(f"{name}_SnowCap", snow_mesh)
    link_obj(snow_obj, piece_root)
    set_smooth(snow_obj, True)
    assign_material(snow_obj, mat_snow)
    return piece_root


def _create_boulder(
    name: str,
    radius: float,
    seed: int,
    mat_rock,
    mat_snow,
    with_companion: bool = False,
):
    """Create a sculpted geological alpine granite boulder (optionally with companion frost rock)."""
    root = make_empty(name, (0.0, 0.0, 0.0))
    _build_granite_crag_piece(
        name=name,
        radius=radius,
        seed=seed,
        mat_rock=mat_rock,
        mat_snow=mat_snow,
        parent=root,
        location=(0.0, 0.0, 0.0),
        yaw=0.0,
        snow_lobes=4 if with_companion else 3,
    )
    if with_companion:
        _build_granite_crag_piece(
            name=f"{name}_Companion",
            radius=radius * 0.42,
            seed=seed + 91,
            mat_rock=mat_rock,
            mat_snow=mat_snow,
            parent=root,
            location=(radius * 0.78, -radius * 0.54, 0.0),
            yaw=math.radians(38.0),
            snow_lobes=2,
        )
    return root


def build_props(output_path: str):
    clear_scene()

    # --- Materials ---
    mat_gift_red = make_material("Gift_RedWrap", (0.84, 0.08, 0.10), roughness=0.20, coat=0.95)
    mat_gift_gold = make_material("Gift_GoldWrap", (0.94, 0.74, 0.22), roughness=0.18, metallic=0.88, coat=0.6)
    mat_ribbon_gold = make_material("Ribbon_Gold", (0.96, 0.78, 0.24), roughness=0.22, metallic=0.82)
    mat_ribbon_crimson = make_material("Ribbon_Crimson", (0.76, 0.06, 0.10), roughness=0.25, coat=0.8)
    mat_star_glow = make_material(
        "Gift_StarGlow",
        (1.0, 0.92, 0.55),
        roughness=0.12,
        metallic=0.4,
        emission=(1.0, 0.84, 0.35),
        emission_strength=4.5,
    )

    mat_wood = make_material("Prop_Wood", (0.38, 0.22, 0.11), roughness=0.72)
    mat_wood_dark = make_material("Prop_WoodDark", (0.24, 0.13, 0.07), roughness=0.76)
    mat_snow = make_material("Prop_Snow", (0.95, 0.97, 1.0), roughness=0.58)
    mat_boulder_snow = make_material("Prop_BoulderSnow", (0.95, 0.97, 1.0), roughness=0.90)
    mat_rock_a = make_material("Prop_GraniteA", (0.42, 0.43, 0.46), roughness=0.88)
    mat_rock_b = make_material("Prop_GraniteB", (0.35, 0.37, 0.40), roughness=0.90)

    mat_ski_red = make_material("Rack_SkiRed", (0.85, 0.10, 0.12), roughness=0.22, coat=0.9)
    mat_ski_blue = make_material("Rack_SkiBlue", (0.10, 0.38, 0.82), roughness=0.22, coat=0.9)
    mat_ski_teal = make_material("Rack_SkiTeal", (0.08, 0.56, 0.58), roughness=0.20, coat=0.9)
    mat_ski_orange = make_material("Rack_SkiOrange", (0.94, 0.48, 0.10), roughness=0.22, coat=0.9)
    # Material names start with Ski_ so PBRTextures.ts SKIP_NAME_RE preserves our packed PIL sign faces & UVs!
    mat_sign_sunnegga = _make_packed_sign_material(
        "Ski_SignFace_Sunnegga", "sign_sunnegga.png", fallback_rgb=(0.95, 0.81, 0.33)
    )
    mat_sign_streif = _make_packed_sign_material(
        "Ski_SignFace_Streif", "sign_streif.png", fallback_rgb=(0.71, 0.13, 0.13)
    )

    mat_gate_red = make_material("Gate_Red", (0.88, 0.10, 0.10), roughness=0.30)
    mat_gate_blue = make_material("Gate_Blue", (0.10, 0.34, 0.85), roughness=0.30)
    mat_gate_flag = make_material("Gate_Flag", (0.94, 0.16, 0.14), roughness=0.65)
    mat_iron = make_material("Prop_Iron", (0.14, 0.14, 0.16), roughness=0.42, metallic=0.82)
    mat_lantern_glow = make_material(
        "Lantern_WarmGlow",
        (1.0, 0.86, 0.48),
        roughness=0.18,
        emission=(1.0, 0.78, 0.32),
        emission_strength=6.5,
    )
    mat_banner_red = make_material("Finish_BannerRed", (0.78, 0.08, 0.10), roughness=0.62)

    # =========================================================================
    # 1. Gift_Red (0.75m festive red box + golden crossed ribbons + 3D bow)
    # =========================================================================
    gift_red = make_empty("Gift_Red", (0.0, 0.0, 0.0))
    create_rounded_box(
        "GiftRed_Box",
        size=(0.75, 0.75, 0.68),
        location=(0.0, 0.0, 0.34),
        bevel=0.035,
        segments=3,
        mat=mat_gift_red,
        parent=gift_red,
    )
    create_rounded_box(
        "GiftRed_Lid",
        size=(0.79, 0.79, 0.11),
        location=(0.0, 0.0, 0.70),
        bevel=0.025,
        segments=3,
        mat=mat_gift_red,
        parent=gift_red,
    )
    create_rounded_box(
        "GiftRed_RibbonX",
        size=(0.81, 0.13, 0.77),
        location=(0.0, 0.0, 0.385),
        bevel=0.012,
        mat=mat_ribbon_gold,
        parent=gift_red,
    )
    create_rounded_box(
        "GiftRed_RibbonY",
        size=(0.13, 0.81, 0.77),
        location=(0.0, 0.0, 0.385),
        bevel=0.012,
        mat=mat_ribbon_gold,
        parent=gift_red,
    )
    _add_bow(gift_red, z_top=0.76, scale=1.0, mat=mat_ribbon_gold)

    # =========================================================================
    # 2. Gift_Gold (0.90m metallic gold box + crimson bow + glowing star topper)
    # =========================================================================
    gift_gold = make_empty("Gift_Gold", (0.0, 0.0, 0.0))
    create_rounded_box(
        "GiftGold_Box",
        size=(0.90, 0.90, 0.82),
        location=(0.0, 0.0, 0.41),
        bevel=0.04,
        segments=3,
        mat=mat_gift_gold,
        parent=gift_gold,
    )
    create_rounded_box(
        "GiftGold_Lid",
        size=(0.95, 0.95, 0.13),
        location=(0.0, 0.0, 0.84),
        bevel=0.03,
        segments=3,
        mat=mat_gift_gold,
        parent=gift_gold,
    )
    create_rounded_box(
        "GiftGold_RibbonX",
        size=(0.97, 0.15, 0.92),
        location=(0.0, 0.0, 0.46),
        bevel=0.015,
        mat=mat_ribbon_crimson,
        parent=gift_gold,
    )
    create_rounded_box(
        "GiftGold_RibbonY",
        size=(0.15, 0.97, 0.92),
        location=(0.0, 0.0, 0.46),
        bevel=0.015,
        mat=mat_ribbon_crimson,
        parent=gift_gold,
    )
    _add_bow(gift_gold, z_top=0.91, scale=1.15, mat=mat_ribbon_crimson)
    # Glowing star topper
    create_ellipsoid(
        "GiftGold_StarTopper",
        radii=(0.16, 0.06, 0.16),
        location=(0.0, 0.0, 1.24),
        mat=mat_star_glow,
        parent=gift_gold,
        subsurf=1,
    )
    create_ellipsoid(
        "GiftGold_StarCross",
        radii=(0.06, 0.16, 0.16),
        location=(0.0, 0.0, 1.24),
        mat=mat_star_glow,
        parent=gift_gold,
        subsurf=1,
    )

    # =========================================================================
    # 3. SkiRack (rustic A-frame rack with skis & snowboards + trailhead signpost)
    # =========================================================================
    rack = make_empty("SkiRack", (0.0, 0.0, 0.0))
    # Two A-frame end supports at X = -1.1 and +1.1
    for side in (-1, 1):
        rx = side * 1.10
        tag = "L" if side < 0 else "R"
        for leg_y, tilt in ((-0.32, 16.0), (0.32, -16.0)):
            create_rounded_box(
                f"Rack_Leg_{tag}_{leg_y:.1f}",
                size=(0.11, 0.11, 1.55),
                location=(rx, leg_y, 0.74),
                rotation=(math.radians(tilt), 0.0, 0.0),
                bevel=0.018,
                mat=mat_wood,
                parent=rack,
            )
    # Horizontal crossbars
    create_rounded_box("Rack_TopBar", size=(2.55, 0.12, 0.12), location=(0.0, 0.0, 1.42), bevel=0.02, mat=mat_wood_dark, parent=rack)
    create_rounded_box("Rack_MidBar", size=(2.45, 0.10, 0.10), location=(0.0, -0.22, 0.72), bevel=0.015, mat=mat_wood, parent=rack)
    create_rounded_box("Rack_BaseBar", size=(2.45, 0.12, 0.10), location=(0.0, -0.45, 0.06), bevel=0.015, mat=mat_wood_dark, parent=rack)
    # Snow cap on top bar
    create_rounded_box("Rack_SnowTop", size=(2.50, 0.14, 0.07), location=(0.0, 0.0, 1.50), bevel=0.03, mat=mat_snow, parent=rack)

    # 3 pairs of Elan ACE carving skis leaning upright in the rack
    # XYZ Euler (-79°, 0, 180°): tip (-Y) -> UP (+Z) leaning back (+Y), topsheet (+Z) -> facing Rudolf (-Y = glTF +Z)!
    for idx, sx in enumerate((-0.78, -0.38, 0.02)):
        for sub in (-0.062, 0.062):
            ski_holder = make_empty(f"Rack_SkiHolder_{idx}_{sub:.2f}", (sx + sub, -0.22, 0.84), parent=rack)
            ski_holder.rotation_euler = (math.radians(-79.0), 0.0, math.radians(180.0))
            create_elan_ski(
                f"Rack_ElanSki_{idx}_{sub:.2f}",
                parent=ski_holder,
                length=1.62,
                width=0.104,
                with_binding=True,
            )

    # 2 Burton After School Special snowboards leaning on right side:
    # Board 0: sticker topsheet facing Rudolf (-79°, 0, 180°)
    # Board 1: turquoise BURTON + peace-hand base facing Rudolf (-101°, 0, 0°), nose UP!
    board_specs = [
        (0.48, (math.radians(-79.0), 0.0, math.radians(182.0)), True),
        (0.86, (math.radians(-101.0), 0.0, math.radians(-2.0)), False),
    ]
    for idx, (bx, rot, with_bind) in enumerate(board_specs):
        board_holder = make_empty(f"Rack_BoardHolder_{idx}", (bx, -0.22, 0.78), parent=rack)
        board_holder.rotation_euler = rot
        create_burton_snowboard(
            f"Rack_BurtonBoard_{idx}",
            parent=board_holder,
            length=1.48,
            width=0.29,
            with_bindings=with_bind,
        )

    # Rustic painted alpine trailhead signpost beside the rack (X = 1.65)
    create_tapered_cylinder("Sign_Post", 0.082, 0.068, 2.38, location=(1.65, 0.0, 1.19), mat=mat_wood_dark, parent=rack, segments=12)
    # Carved wooden post cap + soft snow puff on top of the trailhead post
    create_tapered_cylinder("Sign_PostCap", 0.098, 0.045, 0.08, location=(1.65, 0.0, 2.41), mat=mat_wood, parent=rack, segments=8)
    create_ellipsoid("Sign_PostSnow", radii=(0.095, 0.095, 0.055), location=(1.65, 0.0, 2.455), mat=mat_boulder_snow, parent=rack, segments=12, rings=8, subsurf=0)

    _create_trailhead_arrow_sign(
        "Sign_Arrow1",
        length=1.02,
        thickness=0.048,
        height=0.255,
        tip_dir=+1,
        location=(1.88, -0.098, 2.00),
        rotation=(0.0, 0.0, math.radians(-5.0)),
        mat_wood_frame=mat_wood_dark,
        mat_sign_face=mat_sign_sunnegga,
        mat_iron=mat_iron,
        parent=rack,
    )
    _create_trailhead_arrow_sign(
        "Sign_Arrow2",
        length=0.94,
        thickness=0.048,
        height=0.235,
        tip_dir=-1,
        location=(1.42, -0.118, 1.66),
        rotation=(0.0, 0.0, math.radians(6.0)),
        mat_wood_frame=mat_wood_dark,
        mat_sign_face=mat_sign_streif,
        mat_iron=mat_iron,
        parent=rack,
    )

    # =========================================================================
    # 4. Rock_0 & Rock_1 (sculpted geological alpine granite crags + snow caps)
    # =========================================================================
    _create_boulder("Rock_0", radius=1.15, seed=701, mat_rock=mat_rock_a, mat_snow=mat_boulder_snow, with_companion=False)
    _create_boulder("Rock_1", radius=1.55, seed=808, mat_rock=mat_rock_b, mat_snow=mat_boulder_snow, with_companion=True)

    # =========================================================================
    # 5. SlalomGate (red/blue alpine racing gate poles with banner flag)
    # =========================================================================
    gate = make_empty("SlalomGate", (0.0, 0.0, 0.0))
    create_tapered_cylinder("Slalom_PoleL", 0.032, 0.028, 2.15, location=(-0.55, 0.0, 1.075), mat=mat_gate_red, parent=gate, segments=14)
    create_tapered_cylinder("Slalom_PoleR", 0.032, 0.028, 2.15, location=(0.55, 0.0, 1.075), mat=mat_gate_blue, parent=gate, segments=14)
    # Base snow boots
    for sx in (-0.55, 0.55):
        create_tapered_cylinder(f"Slalom_Base_{sx:.1f}", 0.06, 0.045, 0.14, location=(sx, 0.0, 0.07), mat=mat_iron, parent=gate, segments=12)
    # Taut alpine racing banner flag between poles
    create_rounded_box("Slalom_Flag", size=(1.06, 0.025, 0.58), location=(0.0, 0.0, 1.72), bevel=0.006, mat=mat_gate_flag, parent=gate)
    create_rounded_box("Slalom_FlagStripe", size=(1.07, 0.030, 0.14), location=(0.0, 0.0, 1.72), bevel=0.004, mat=mat_snow, parent=gate)

    # =========================================================================
    # 6. WoodenLantern (carved wooden post with warm emissive glass lantern)
    # =========================================================================
    lantern = make_empty("WoodenLantern", (0.0, 0.0, 0.0))
    create_rounded_box("Lantern_Base", size=(0.30, 0.30, 0.24), location=(0.0, 0.0, 0.12), bevel=0.03, mat=mat_wood_dark, parent=lantern)
    create_rounded_box("Lantern_Post", size=(0.15, 0.15, 2.45), location=(0.0, 0.0, 1.35), bevel=0.02, mat=mat_wood, parent=lantern)
    # Curved bracket arm
    create_rounded_box("Lantern_Arm", size=(0.62, 0.10, 0.10), location=(0.24, 0.0, 2.46), bevel=0.015, mat=mat_wood_dark, parent=lantern)
    create_rounded_box("Lantern_Brace", size=(0.42, 0.08, 0.08), location=(0.18, 0.0, 2.28), rotation=(0.0, math.radians(-42.0), 0.0), bevel=0.012, mat=mat_wood_dark, parent=lantern)
    # Hanging iron lantern housing + warm glowing glass core
    create_tapered_cylinder("Lantern_CapTop", 0.18, 0.04, 0.14, location=(0.48, 0.0, 2.30), mat=mat_iron, parent=lantern, segments=6)
    create_tapered_cylinder("Lantern_GlassCore", 0.11, 0.13, 0.26, location=(0.48, 0.0, 2.11), mat=mat_lantern_glow, parent=lantern, segments=6)
    create_tapered_cylinder("Lantern_CapBottom", 0.09, 0.14, 0.08, location=(0.48, 0.0, 1.95), mat=mat_iron, parent=lantern, segments=6)

    # =========================================================================
    # 7. FinishArch (festive alpine wooden finish arch + banner + fairy lights)
    # =========================================================================
    arch = make_empty("FinishArch", (0.0, 0.0, 0.0))
    # Heavy bevelled timber posts at X = ±3.1m
    for side in (-1, 1):
        ax = side * 3.10
        tag = "L" if side < 0 else "R"
        create_rounded_box(f"Arch_StoneFoot_{tag}", size=(0.68, 0.68, 0.45), location=(ax, 0.0, 0.225), bevel=0.05, mat=mat_rock_a, parent=arch)
        create_tapered_cylinder(f"Arch_Post_{tag}", 0.20, 0.17, 4.15, location=(ax, 0.0, 2.30), mat=mat_wood, parent=arch, segments=14)
        # Diagonal knee brace
        create_rounded_box(
            f"Arch_Brace_{tag}",
            size=(0.95, 0.16, 0.16),
            location=(ax - side * 0.42, 0.0, 3.62),
            rotation=(0.0, side * math.radians(42.0), 0.0),
            bevel=0.02,
            mat=mat_wood_dark,
            parent=arch,
        )
    # Crossbeam & pitched snow-capped gable roof
    create_rounded_box("Arch_CrossBeam", size=(7.10, 0.34, 0.30), location=(0.0, 0.0, 4.18), bevel=0.03, mat=mat_wood_dark, parent=arch)
    for side in (-1, 1):
        create_rounded_box(
            f"Arch_Roof_{'L' if side < 0 else 'R'}",
            size=(3.85, 0.95, 0.16),
            location=(side * 1.78, 0.0, 4.68),
            rotation=(0.0, side * math.radians(14.0), 0.0),
            bevel=0.02,
            mat=mat_wood,
            parent=arch,
        )
        create_rounded_box(
            f"Arch_Snow_{'L' if side < 0 else 'R'}",
            size=(3.92, 1.02, 0.18),
            location=(side * 1.78, 0.0, 4.82),
            rotation=(0.0, side * math.radians(14.0), 0.0),
            bevel=0.06,
            mat=mat_snow,
            parent=arch,
        )
    # Festive crimson & gold finish banner
    create_rounded_box("Arch_Banner", size=(5.20, 0.08, 0.72), location=(0.0, 0.0, 3.62), bevel=0.02, mat=mat_banner_red, parent=arch)
    create_rounded_box("Arch_BannerTrimTop", size=(5.26, 0.10, 0.09), location=(0.0, 0.0, 3.96), bevel=0.015, mat=mat_ribbon_gold, parent=arch)
    create_rounded_box("Arch_BannerTrimBot", size=(5.26, 0.10, 0.09), location=(0.0, 0.0, 3.28), bevel=0.015, mat=mat_ribbon_gold, parent=arch)

    # Glowing fairy lights across the arch
    for bi in range(13):
        t = bi / 12.0
        bx = -2.85 + t * 5.70
        sag = 0.20 * math.sin(math.pi * t)
        create_ellipsoid(
            f"Arch_Light_{bi}",
            radii=(0.055, 0.055, 0.065),
            location=(bx, -0.18, 3.22 - sag),
            mat=mat_lantern_glow,
            parent=arch,
            subsurf=1,
        )

    export_glb(output_path)


if __name__ == "__main__":
    build_props("public/assets/props.glb")

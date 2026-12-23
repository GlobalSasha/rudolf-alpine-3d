"""Build 9 genuinely distinct snow-laden Alpine tree species (public/assets/spruce.glb).

Named roots (each grounded at Z=0 -> glTF Y=0):
1. Spruce_Tall   (~11.2m) — Slender spire mountain spruce, deep pine green, heavy drooping boughs
2. Spruce_Wide   (~8.4m)  — Classic wide lush alpine spruce, emerald green, full scalloped skirts
3. Fir_Silver    (~10.0m) — Alpine Silver Fir (Abies alba), horizontal tiered shelves, silvery sage needles
4. Pine_Swiss    (~7.8m)  — Gnarled Swiss Stone Pine (Pinus cembra), curved branches + rounded snow canopy clouds
5. Larch_Winter  (~8.8m)  — Frosted Alpine Winter Larch, graceful bare frosted branches & delicate twigs
6. Mugo_Bush     (~2.5m)  — Low snow-laden alpine dwarf pine / shrub cluster for natural understory variety
7. Rowan_Winter  (~4.8m)  — Multi-stemmed Alpine mountain ash with snow-capped forks & vivid crimson rowan berry clusters
8. Birch_Frost   (~6.5m)  — Slender twin-trunk Alpine silver birch with chalk-white bark, dark lenticel bands & weeping frosted twigs
9. Cedar_Twisted (~5.6m)  — Ancient wind-sculpted Alpine stone cedar / Krummholz pine with gnarled trunk, flat cloud-pads & snow cushions
"""

import math
import random
import bpy
import bmesh
from mathutils import Vector

from common import (
    clear_scene,
    make_material,
    make_empty,
    create_tapered_cylinder,
    create_ellipsoid,
    create_tapered_curve_tube,
    set_smooth,
    assign_material,
    link_obj,
    export_glb,
)


def create_scalloped_bough_tier(
    name: str,
    radius_bottom: float,
    radius_top: float,
    height: float,
    lobes: int,
    lobe_depth: float,
    droop: float,
    z_base: float,
    tilt_x: float,
    tilt_y: float,
    rng: random.Random,
    mat: bpy.types.Material,
    parent: bpy.types.Object,
    is_snow_cap: bool = False,
    flatness: float = 0.85,
) -> bpy.types.Object:
    """Create an organic multi-lobe scalloped conifer bough tier or snow cushion."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()

    seg_u = lobes * 4
    rings_v = 4
    grid = []

    phase = rng.uniform(0.0, math.tau)
    for iv in range(rings_v):
        t = iv / (rings_v - 1)  # 0 = outer rim, 1 = apex
        ring = []
        for iu in range(seg_u):
            ang = math.tau * iu / seg_u
            lobe_wave = 0.5 + 0.5 * math.cos(lobes * ang + phase)
            jitter = (
                1.0
                + 0.13 * math.sin(3.0 * ang + phase * 1.7)
                + 0.06 * math.cos(5.0 * ang - phase * 0.8)
            )
            r_scale = (1.0 - lobe_depth) + lobe_depth * (lobe_wave ** 1.38)
            r = (radius_bottom * (1.0 - t) + radius_top * t) * (1.0 - (1.0 - r_scale) * (1.0 - t * 0.68)) * jitter

            z_local = (
                height * (t ** flatness)
                - droop * ((1.0 - t) ** 1.5) * (0.50 + 0.50 * lobe_wave)
                + 0.05 * height * (1.0 - t) * math.sin(lobes * ang + phase + 0.7)
            )
            if is_snow_cap:
                z_local += 0.13 * (1.0 - t * 0.35) + 0.08 * lobe_wave
                r *= 0.94

            x = r * math.cos(ang)
            y = r * math.sin(ang)
            z = z_base + z_local + x * tilt_x + y * tilt_y
            ring.append(bm.verts.new((x, y, z)))
        grid.append(ring)

    for iv in range(rings_v - 1):
        for iu in range(seg_u):
            iu_next = (iu + 1) % seg_u
            bm.faces.new((grid[iv][iu], grid[iv][iu_next], grid[iv + 1][iu_next], grid[iv + 1][iu]))

    bottom_center = bm.verts.new((0.0, 0.0, z_base + (0.04 if is_snow_cap else 0.15)))
    for iu in range(seg_u):
        iu_next = (iu + 1) % seg_u
        bm.faces.new((grid[0][iu_next], grid[0][iu], bottom_center))

    top_center = bm.verts.new((0.0, 0.0, z_base + height + (0.14 if is_snow_cap else 0.02)))
    for iu in range(seg_u):
        iu_next = (iu + 1) % seg_u
        bm.faces.new((grid[-1][iu], grid[-1][iu_next], top_center))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, parent)
    set_smooth(obj, True)
    assign_material(obj, mat)
    return obj


def _append_curved_frond_card(
    bm: bmesh.types.BMesh,
    uv_layer,
    origin: tuple[float, float, float],
    yaw: float,
    pitch: float,
    roll: float,
    length: float,
    width: float,
    tip_droop: float = 0.22,
    arch_lift: float = 0.08,
    cup_depth: float = 0.09,
) -> None:
    """Append a curved 2x2-quad 3D pine-needle frond card with clean [0..1] UVs.

    Blender UV convention: v=0 at stem base (origin), v=1 at outer needle tip.
    glTF export flips v -> 1-v, matching CanvasTexture(flipY=false) in PBRTextures.ts.
    """
    cos_y = math.cos(yaw)
    sin_y = math.sin(yaw)
    cos_p = math.cos(pitch)
    sin_p = math.sin(pitch)

    # Local orthonormal basis: fwd (along frond length), right (across width), up (card normal)
    fwd = Vector((cos_y * cos_p, sin_y * cos_p, sin_p)).normalized()
    world_up = Vector((0.0, 0.0, 1.0))
    right0 = fwd.cross(world_up)
    if right0.length < 1e-4:
        right0 = Vector((1.0, 0.0, 0.0))
    else:
        right0.normalize()
    up0 = right0.cross(fwd).normalized()

    # Apply subtle organic roll around frond axis so cards catch multi-angle light
    cos_r = math.cos(roll)
    sin_r = math.sin(roll)
    right = (right0 * cos_r + up0 * sin_r).normalized()
    up = (up0 * cos_r - right0 * sin_r).normalized()

    orig = Vector(origin)
    u_stops = (0.0, 0.5, 1.0)
    v_stops = (0.0, 0.5, 1.0)
    width_profile = (0.78, 1.04, 0.90)

    grid_verts = []
    for iv, v in enumerate(v_stops):
        row = []
        w_scale = width_profile[iv]
        z_curve = arch_lift * math.sin(v * math.pi) - tip_droop * (v ** 1.65)
        for iu, u in enumerate(u_stops):
            side_off = (u - 0.5) * width * w_scale
            # V-cupped midrib along u=0.5 prevents flat card look at grazing angles
            cup = cup_depth * (1.0 - abs(2.0 * u - 1.0)) * math.sin(v * math.pi * 0.85 + 0.15)
            pos = orig + fwd * (v * length) + right * side_off + up * (z_curve + cup)
            row.append(bm.verts.new((pos.x, pos.y, pos.z)))
        grid_verts.append(row)

    for iv in range(2):
        for iu in range(2):
            v00 = grid_verts[iv][iu]
            v10 = grid_verts[iv][iu + 1]
            v11 = grid_verts[iv + 1][iu + 1]
            v01 = grid_verts[iv + 1][iu]
            face = bm.faces.new((v00, v10, v11, v01))
            uvs = (
                (u_stops[iu], v_stops[iv]),
                (u_stops[iu + 1], v_stops[iv]),
                (u_stops[iu + 1], v_stops[iv + 1]),
                (u_stops[iu], v_stops[iv + 1]),
            )
            for loop, uv in zip(face.loops, uvs):
                loop[uv_layer].uv = uv


def _append_fluffy_snow_pillow(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    rx: float,
    ry: float,
    rz: float,
    yaw: float,
    droop_pitch: float,
    rng: random.Random,
    subdivisions: int = 2,
) -> None:
    """Append a soft, puffy, cloud-like snow cushion sitting organically on top of a spruce bough."""
    res = bmesh.ops.create_icosphere(bm, subdivisions=subdivisions, radius=1.0)
    verts = res["verts"]
    cx, cy, cz = center
    cos_y = math.cos(yaw)
    sin_y = math.sin(yaw)
    cos_p = math.cos(droop_pitch)
    sin_p = math.sin(droop_pitch)
    p1 = rng.uniform(0.0, math.tau)
    p2 = rng.uniform(0.0, math.tau)
    p3 = rng.uniform(0.0, math.tau)

    for v in verts:
        lx, ly, lz = v.co.x, v.co.y, v.co.z
        # Organic multi-lobe puffy snow-pillow displacement (fluffy undulating drift, flat bottom tuck)
        bump = (
            1.0
            + 0.16 * math.sin(lx * 3.1 + p1) * math.cos(ly * 2.7 + p2)
            + 0.11 * math.sin(ly * 4.4 - lz * 2.3 + p3)
            + 0.08 * math.cos(lx * 5.2 + ly * 3.8 + p1)
        )
        # Flatten the underside softly so snow nests into the needles while top puffs up roundly
        z_shape = lz * (0.48 if lz < 0.0 else 1.18)
        sx = lx * rx * bump
        sy = ly * ry * bump
        sz = z_shape * rz * bump

        # Pitch downward along bough droop (local +X is outward along branch)
        px = sx * cos_p + sz * sin_p
        py = sy
        pz = -sx * sin_p + sz * cos_p

        # Rotate by branch yaw around Z
        wx = cx + px * cos_y - py * sin_y
        wy = cy + px * sin_y + py * cos_y
        wz = cz + pz
        v.co = Vector((wx, wy, wz))


def _finalize_snow_mesh(
    name: str,
    bm: bmesh.types.BMesh,
    mat: bpy.types.Material,
    parent: bpy.types.Object,
) -> bpy.types.Object:
    """Convert accumulated fluffy snow pillows bmesh into a smooth-shaded mesh object."""
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, parent)
    set_smooth(obj, True)
    assign_material(obj, mat)
    return obj


def _finalize_frond_mesh(
    name: str,
    bm: bmesh.types.BMesh,
    mat: bpy.types.Material,
    parent: bpy.types.Object,
) -> bpy.types.Object:
    """Convert accumulated frond bmesh into a single smooth-shaded mesh object."""
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, parent)
    set_smooth(obj, True)
    assign_material(obj, mat)
    return obj


def _add_gnarled_branch_limbs(
    name: str,
    total_height: float,
    base_radius: float,
    start_z: float,
    span_z: float,
    num_tiers: int,
    droop_strength: float,
    is_silver_fir: bool,
    rng: random.Random,
    mat_bark: bpy.types.Material,
    parent: bpy.types.Object,
) -> None:
    """Add visible gnarled drooping woody branch limbs radiating from the lower & mid trunk.

    All limbs use `mat_bark` so `_merge_species_by_material()` joins them seamlessly
    into the single trunk/bark mesh with zero extra draw calls!
    """
    limb_idx = 0

    # 1. Lower exposed gnarly alpine deadwood/under-skirt limbs below the lowest bough
    n_stubs = 4
    for si in range(n_stubs):
        z0 = start_z * rng.uniform(0.56, 0.92)
        ang = si * (math.tau / n_stubs) + rng.uniform(-0.35, 0.35)
        reach = base_radius * rng.uniform(0.28, 0.48)
        dx, dy = math.cos(ang), math.sin(ang)
        perp_x, perp_y = -dy, dx
        bend = rng.uniform(-0.14, 0.14) * reach
        r0 = base_radius * rng.uniform(0.036, 0.048)
        pts = [
            (dx * 0.04, dy * 0.04, z0, r0),
            (dx * reach * 0.52 + perp_x * bend, dy * reach * 0.52 + perp_y * bend, z0 - 0.12 * reach, r0 * 0.62),
            (dx * reach + perp_x * bend * 0.6, dy * reach + perp_y * bend * 0.6, z0 - 0.24 * reach, 0.014),
        ]
        create_tapered_curve_tube(
            f"{name}_DeadLimb_{limb_idx}",
            pts,
            mat=mat_bark,
            parent=parent,
            bevel_res=2,
            curve_res=4,
        )
        limb_idx += 1

    # 2. Structural gnarled woody limbs supporting the lower & mid bough tiers underneath
    for ti in range(num_tiers):
        frac = ti / max(1, num_tiers - 1)
        if frac > 0.72:
            continue
        z_tier = start_z + span_z * (frac ** 0.94)
        rad = base_radius * (1.0 - frac * 0.84)
        n_limbs = max(3, int(round(lerp_val(5, 3, frac / 0.72))))
        yaw_base = ti * 1.618 * math.pi + rng.uniform(0.0, 0.5)

        for li in range(n_limbs):
            ang = yaw_base + (math.tau * li / n_limbs) + rng.uniform(-0.24, 0.24)
            dx, dy = math.cos(ang), math.sin(ang)
            perp_x, perp_y = -dy, dx

            reach = rad * rng.uniform(0.74, 0.92)
            # Attach just below the bough skirt so limbs are visibly exposed from eye level
            z0 = z_tier + rng.uniform(-0.08, 0.14)
            r0 = max(0.026, base_radius * 0.048 * (1.0 - frac * 0.55) * rng.uniform(0.85, 1.15))
            gnarl_side = rng.uniform(-0.18, 0.18) * reach

            if is_silver_fir:
                # Silver fir holds sweeping horizontal bough arms with graceful slight upturned tips
                z_mid = z0 - 0.08 * reach + rng.uniform(-0.04, 0.05)
                z_tip = z0 - 0.04 * reach + rng.uniform(0.02, 0.10)
            else:
                # Mountain spruce limbs arch downward under winter snow weight, then curl gently at tips
                droop_amt = droop_strength * (1.0 - frac * 0.45)
                z_mid = z0 - droop_amt * rng.uniform(0.55, 0.85) - 0.12 * reach
                z_tip = z0 - droop_amt * rng.uniform(0.78, 1.12) - 0.18 * reach

            pts = [
                (dx * 0.05, dy * 0.05, z0, r0),
                (dx * reach * 0.36 + perp_x * gnarl_side * 0.5, dy * reach * 0.36 + perp_y * gnarl_side * 0.5, (z0 + z_mid) * 0.52, r0 * 0.74),
                (dx * reach * 0.70 + perp_x * gnarl_side, dy * reach * 0.70 + perp_y * gnarl_side, z_mid, r0 * 0.46),
                (dx * reach + perp_x * gnarl_side * 0.7, dy * reach + perp_y * gnarl_side * 0.7, z_tip, max(0.014, r0 * 0.22)),
            ]
            create_tapered_curve_tube(
                f"{name}_Limb_{limb_idx}",
                pts,
                mat=mat_bark,
                parent=parent,
                bevel_res=2,
                curve_res=4,
            )
            limb_idx += 1


def _build_spruce_variant(
    name: str,
    total_height: float,
    base_radius: float,
    num_tiers: int,
    seed: int,
    droop_strength: float,
    flatness: float,
    lobe_depth: float,
    snow_coverage: float,
    mat_bark,
    mat_foliage,
    mat_snow,
    mat_frond,
):
    rng = random.Random(seed)
    root = make_empty(name, (0.0, 0.0, 0.0))

    trunk_h = total_height * 0.90
    create_tapered_cylinder(
        f"{name}_Trunk",
        r_bottom=base_radius * 0.145,
        r_top=base_radius * 0.025,
        height=trunk_h,
        location=(0.0, 0.0, trunk_h * 0.5),
        segments=10,
        mat=mat_bark,
        parent=root,
    )

    frond_bm = bmesh.new()
    frond_uv = frond_bm.loops.layers.uv.verify()
    snow_bm = bmesh.new()

    start_z = total_height * 0.13
    span_z = total_height * 0.84
    is_silver_fir = flatness < 0.7

    # Gnarled drooping woody branch limbs radiating under lower & mid tiers (merged into mat_bark)
    _add_gnarled_branch_limbs(
        name=name,
        total_height=total_height,
        base_radius=base_radius,
        start_z=start_z,
        span_z=span_z,
        num_tiers=num_tiers,
        droop_strength=droop_strength,
        is_silver_fir=is_silver_fir,
        rng=rng,
        mat_bark=mat_bark,
        parent=root,
    )

    for ti in range(num_tiers):
        frac = ti / max(1, num_tiers - 1)
        z_base = start_z + span_z * (frac ** 0.94)
        rad = base_radius * (1.0 - frac * 0.84) * rng.uniform(0.90, 1.10)
        # Tighter inner solid core (0.78x) so outer 25-30% of silhouette is feathered 3D frond cards!
        core_rad = rad * 0.78
        tier_h = (span_z / num_tiers) * (1.52 if flatness > 0.7 else 1.18) * (1.0 - frac * 0.22)
        lobes = max(5, 8 - ti // 2)
        tilt_x = rng.uniform(-0.08, 0.08)
        tilt_y = rng.uniform(-0.08, 0.08)

        create_scalloped_bough_tier(
            f"{name}_Bough_{ti}",
            radius_bottom=core_rad,
            radius_top=core_rad * 0.14,
            height=tier_h,
            lobes=lobes,
            lobe_depth=lobe_depth,
            droop=droop_strength * (1.0 - frac * 0.5),
            z_base=z_base,
            tilt_x=tilt_x,
            tilt_y=tilt_y,
            rng=rng,
            mat=mat_foliage,
            parent=root,
            is_snow_cap=False,
            flatness=flatness,
        )

        # Fluffy, natural pillowed snow clumps resting irregularly on individual bough lobes
        # with organic gaps so dark-green feathery needles peek out around fluffy snow drifts
        if rng.random() < snow_coverage or ti >= num_tiers - 2:
            tier_droop = droop_strength * (1.0 - frac * 0.5)
            snow_phase = rng.uniform(0.0, math.tau)
            n_clumps = max(4, lobes)
            for si in range(n_clumps):
                # Leave natural random gaps on lower shaded tiers so green boughs & fronds breathe
                if frac < 0.58 and rng.random() > (0.64 + frac * 0.36):
                    continue
                ang = snow_phase + (math.tau * si / n_clumps) + rng.uniform(-0.24, 0.24)
                # Two soft staggered pillows per snowy branch: mid-bough cushion + outer-frond puff
                radial_stops = (0.44, 0.73) if rad > 0.9 else (0.48,)
                for ri, r_frac in enumerate(radial_stops):
                    t_cone = max(0.08, 1.0 - r_frac / 0.88)
                    rr = rad * r_frac * rng.uniform(0.90, 1.06)
                    px = rr * math.cos(ang)
                    py = rr * math.sin(ang)
                    z_surf = (
                        z_base
                        + tier_h * (t_cone ** flatness)
                        - tier_droop * ((1.0 - t_cone) ** 1.45) * 0.82
                        + px * tilt_x
                        + py * tilt_y
                    )
                    puff_rx = max(0.14, rad * (0.28 if ri == 0 else 0.21) * rng.uniform(0.82, 1.18))
                    puff_ry = puff_rx * rng.uniform(0.72, 1.04)
                    puff_rz = max(0.09, puff_rx * rng.uniform(0.42, 0.58))
                    _append_fluffy_snow_pillow(
                        snow_bm,
                        center=(px, py, z_surf + puff_rz * 0.34),
                        rx=puff_rx,
                        ry=puff_ry,
                        rz=puff_rz,
                        yaw=ang,
                        droop_pitch=math.radians(15.0 + 12.0 * (1.0 - frac) + ri * 8.0),
                        rng=rng,
                    )

            # Top snowy crown puff on uppermost tier
            if ti == num_tiers - 1:
                _append_fluffy_snow_pillow(
                    snow_bm,
                    center=(0.0, 0.0, z_base + tier_h * 0.84),
                    rx=max(0.14, rad * 0.44),
                    ry=max(0.14, rad * 0.44),
                    rz=max(0.10, tier_h * 0.21),
                    yaw=rng.uniform(0.0, math.tau),
                    droop_pitch=0.0,
                    rng=rng,
                )

        # Rich multi-angle overlapping 3D pine-needle frond cards (~1.65x richer, 2 natural layers per tier)
        # Layer 1: Drooping lower outer skirt fronds forming the outer 25-30% feathered silhouette
        n_lower = max(5, int(round(lerp_val(11, 5, frac))))
        yaw_offset = ti * 1.17 + rng.uniform(0.0, 0.6)
        len_scale = 0.88 if (frac < 0.25 and rad > 2.2) else 1.0
        for fi in range(n_lower):
            ang = yaw_offset + (math.tau * fi / n_lower) + rng.uniform(-0.20, 0.20)
            attach_r = rad * rng.uniform(0.40, 0.56)
            ox = attach_r * math.cos(ang)
            oy = attach_r * math.sin(ang)
            sub_lift = tier_h * rng.uniform(0.08, 0.24)
            oz = z_base + sub_lift + ox * tilt_x + oy * tilt_y - droop_strength * 0.28 * (1.0 - frac * 0.5)

            card_len = rad * rng.uniform(0.60, 0.82) * len_scale
            card_w = card_len * rng.uniform(0.78, 0.98)
            if is_silver_fir:
                # Silver fir holds flatter horizontal shelves with graceful upturned tips
                pitch = rng.uniform(-0.10, 0.14)
                card_droop = rng.uniform(-0.09, 0.05)
                card_arch = rng.uniform(0.05, 0.13)
            else:
                # Mountain spruce boughs sweep outward and droop naturally under winter snow
                pitch = rng.uniform(-0.34, -0.08) + frac * 0.20
                card_droop = droop_strength * rng.uniform(0.48, 0.82) * (1.0 - frac * 0.38)
                card_arch = rng.uniform(0.04, 0.11)

            roll = rng.uniform(-0.56, 0.56)
            _append_curved_frond_card(
                frond_bm,
                frond_uv,
                origin=(ox, oy, oz),
                yaw=ang,
                pitch=pitch,
                roll=roll,
                length=card_len,
                width=card_w,
                tip_droop=card_droop,
                arch_lift=card_arch,
                cup_depth=card_w * 0.11,
            )

        # Layer 2: Staggered upper / mid-tier catch-light fronds adding lush 3D crown volume & depth
        n_upper = max(3, int(round(lerp_val(6, 3, frac))))
        yaw_upper = yaw_offset + (math.pi / n_lower) + rng.uniform(-0.2, 0.2)
        for fi in range(n_upper):
            ang = yaw_upper + (math.tau * fi / n_upper) + rng.uniform(-0.24, 0.24)
            attach_r = rad * rng.uniform(0.24, 0.44)
            ox = attach_r * math.cos(ang)
            oy = attach_r * math.sin(ang)
            sub_lift = tier_h * rng.uniform(0.36, 0.62)
            oz = z_base + sub_lift + ox * tilt_x + oy * tilt_y - droop_strength * 0.14 * (1.0 - frac * 0.5)

            card_len = rad * rng.uniform(0.54, 0.76)
            card_w = card_len * rng.uniform(0.76, 0.96)
            if is_silver_fir:
                pitch = rng.uniform(0.02, 0.24)
                card_droop = rng.uniform(-0.06, 0.04)
                card_arch = rng.uniform(0.05, 0.12)
            else:
                pitch = rng.uniform(-0.14, 0.14) + frac * 0.18
                card_droop = droop_strength * rng.uniform(0.26, 0.52) * (1.0 - frac * 0.42)
                card_arch = rng.uniform(0.05, 0.12)

            # Stronger varied roll catches grazing alpine sunlight and prevents flat silhouettes
            roll = rng.uniform(-0.72, 0.72)
            _append_curved_frond_card(
                frond_bm,
                frond_uv,
                origin=(ox, oy, oz),
                yaw=ang,
                pitch=pitch,
                roll=roll,
                length=card_len,
                width=card_w,
                tip_droop=card_droop,
                arch_lift=card_arch,
                cup_depth=card_w * 0.12,
            )

    # Feathery multi-level spire tip fronds crowning the apex organically
    apex_z = start_z + span_z * 0.93
    for ai in range(6):
        ang = ai * (math.tau / 6.0) + rng.uniform(-0.22, 0.22)
        z_off = 0.0 if ai < 4 else base_radius * 0.14
        _append_curved_frond_card(
            frond_bm,
            frond_uv,
            origin=(0.05 * math.cos(ang), 0.05 * math.sin(ang), apex_z + z_off),
            yaw=ang,
            pitch=rng.uniform(0.55, 0.95) if ai < 4 else rng.uniform(0.95, 1.18),
            roll=rng.uniform(-0.35, 0.35),
            length=base_radius * (0.38 if ai < 4 else 0.30),
            width=base_radius * (0.30 if ai < 4 else 0.24),
            tip_droop=0.04,
            arch_lift=0.03,
            cup_depth=0.04,
        )

    _finalize_frond_mesh(f"{name}_Frond", frond_bm, mat_frond, root)
    if len(snow_bm.verts) > 0:
        _finalize_snow_mesh(f"{name}_SnowPillows", snow_bm, mat_snow, root)
    else:
        snow_bm.free()
    return root


def lerp_val(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def _build_swiss_stone_pine(name: str, seed: int, mat_bark, mat_pine, mat_snow, mat_frond):
    """Gnarled Swiss Stone Pine (Pinus cembra / Arve) with curved limbs and cloud-like snow crowns."""
    rng = random.Random(seed)
    root = make_empty(name, (0.0, 0.0, 0.0))

    # Gnarled curved main trunk using tapered Bezier tube
    trunk_pts = [
        (0.0, 0.0, 0.0, 0.34),
        (0.18, -0.10, 1.8, 0.28),
        (-0.14, 0.16, 3.8, 0.21),
        (0.12, 0.08, 5.6, 0.13),
        (0.05, -0.06, 6.8, 0.06),
    ]
    create_tapered_curve_tube(f"{name}_Trunk", trunk_pts, mat=mat_bark, parent=root, bevel_res=4, curve_res=10)

    frond_bm = bmesh.new()
    frond_uv = frond_bm.loops.layers.uv.verify()

    # Organic branching arms supporting rounded needle clouds + snow pillows
    crown_specs = [
        # (attach_xyz, tip_xyz, crown_rx, crown_ry, crown_rz)
        ((0.02, 0.04, 3.2), (1.75, 0.55, 4.1), 1.35, 1.15, 0.62),
        ((-0.10, 0.12, 3.7), (-1.85, -0.45, 4.4), 1.40, 1.20, 0.65),
        ((0.06, 0.10, 4.3), (-0.45, 1.75, 5.1), 1.25, 1.18, 0.58),
        ((0.08, 0.02, 4.7), (0.65, -1.65, 5.4), 1.22, 1.10, 0.56),
        ((0.10, 0.05, 5.4), (1.35, -0.35, 6.3), 1.12, 1.05, 0.52),
        ((0.04, 0.02, 5.7), (-1.15, 0.45, 6.5), 1.10, 1.02, 0.52),
        ((0.05, -0.05, 6.5), (0.08, -0.04, 7.2), 1.38, 1.28, 0.68),  # Summit canopy
    ]

    for idx, (p0, p1, rx, ry, rz) in enumerate(crown_specs):
        mid = (
            (p0[0] + p1[0]) * 0.5 + rng.uniform(-0.18, 0.18),
            (p0[1] + p1[1]) * 0.5 + rng.uniform(-0.18, 0.18),
            (p0[2] + p1[2]) * 0.5 + 0.15,
        )
        branch_pts = [
            (p0[0], p0[1], p0[2], 0.12),
            (mid[0], mid[1], mid[2], 0.08),
            (p1[0], p1[1], p1[2], 0.045),
        ]
        create_tapered_curve_tube(f"{name}_Branch_{idx}", branch_pts, mat=mat_bark, parent=root, bevel_res=3, curve_res=6)

        # Layered organic needle pad (two overlapping offset ellipsoids, slightly tightened for frond halo)
        create_ellipsoid(
            f"{name}_CanopyA_{idx}",
            radii=(rx * 0.88, ry * 0.88, rz * 0.92),
            location=p1,
            rotation=(rng.uniform(-0.15, 0.15), rng.uniform(-0.15, 0.15), rng.uniform(0, math.tau)),
            mat=mat_pine,
            parent=root,
            subsurf=0,
            segments=12,
            rings=8,
        )
        create_ellipsoid(
            f"{name}_CanopyB_{idx}",
            radii=(rx * 0.66, ry * 0.70, rz * 0.76),
            location=(p1[0] + rng.uniform(-0.35, 0.35), p1[1] + rng.uniform(-0.35, 0.35), p1[2] + rz * 0.22),
            mat=mat_pine,
            parent=root,
            subsurf=0,
            segments=10,
            rings=7,
        )
        # Thick puffy snow blanket resting on top of the needle cloud
        create_ellipsoid(
            f"{name}_Snow_{idx}",
            radii=(rx * 0.82, ry * 0.80, rz * 0.54),
            location=(p1[0], p1[1], p1[2] + rz * 0.50),
            mat=mat_snow,
            parent=root,
            subsurf=0,
            segments=12,
            rings=7,
        )

        # Radiating tufted Swiss pine needle fronds breaking up each canopy cloud silhouette
        n_fronds = 10
        avg_r = (rx + ry) * 0.5
        for fi in range(n_fronds):
            ang = idx * 0.9 + (math.tau * fi / n_fronds) + rng.uniform(-0.24, 0.24)
            ox = p1[0] + rx * 0.38 * math.cos(ang)
            oy = p1[1] + ry * 0.38 * math.sin(ang)
            oz = p1[2] + rng.uniform(-rz * 0.30, rz * 0.22)
            card_len = avg_r * rng.uniform(0.76, 1.04)
            card_w = card_len * rng.uniform(0.78, 0.96)
            _append_curved_frond_card(
                frond_bm,
                frond_uv,
                origin=(ox, oy, oz),
                yaw=ang,
                pitch=rng.uniform(-0.18, 0.28),
                roll=rng.uniform(-0.62, 0.62),
                length=card_len,
                width=card_w,
                tip_droop=rng.uniform(0.05, 0.16),
                arch_lift=rng.uniform(0.06, 0.14),
                cup_depth=card_w * 0.11,
            )

    _finalize_frond_mesh(f"{name}_Frond", frond_bm, mat_frond, root)
    return root


def _build_winter_larch(name: str, seed: int, mat_bark, mat_frost, mat_ochre):
    """Graceful frosted Alpine Winter Larch / Silver Birch with bare snowy branches and warm winter cones."""
    rng = random.Random(seed)
    root = make_empty(name, (0.0, 0.0, 0.0))

    trunk_pts = [
        (0.0, 0.0, 0.0, 0.24),
        (-0.10, 0.08, 2.2, 0.19),
        (0.12, -0.06, 4.6, 0.13),
        (-0.06, 0.05, 6.8, 0.08),
        (0.04, 0.0, 8.6, 0.03),
    ]
    create_tapered_curve_tube(f"{name}_Trunk", trunk_pts, mat=mat_bark, parent=root, bevel_res=4, curve_res=10)

    # Graceful arching frosted limbs radiating up the trunk
    num_branches = 11
    for bi in range(num_branches):
        frac = bi / (num_branches - 1)
        z0 = 2.0 + frac * 5.8
        ang = bi * 2.39996 + rng.uniform(-0.25, 0.25)  # golden angle phyllotaxis
        reach = (2.35 - frac * 1.45) * rng.uniform(0.85, 1.15)
        rise = 0.85 + frac * 0.55
        dx = math.cos(ang)
        dy = math.sin(ang)

        p_mid = (dx * reach * 0.52, dy * reach * 0.52, z0 + rise * 0.58)
        p_tip = (dx * reach, dy * reach, z0 + rise * 0.38)  # subtle snow-weighted tip arch

        limb_pts = [
            (dx * 0.08, dy * 0.08, z0, 0.085 * (1.0 - frac * 0.45)),
            (p_mid[0], p_mid[1], p_mid[2], 0.052 * (1.0 - frac * 0.4)),
            (p_tip[0], p_tip[1], p_tip[2], 0.020),
        ]
        create_tapered_curve_tube(f"{name}_Limb_{bi}", limb_pts, mat=mat_bark, parent=root, bevel_res=3, curve_res=6)

        # Delicate frosted snow plume clinging to branch tip
        create_ellipsoid(
            f"{name}_FrostCluster_{bi}",
            radii=(0.58 * (1.0 - frac * 0.3), 0.48 * (1.0 - frac * 0.3), 0.26),
            location=(p_tip[0] * 0.88, p_tip[1] * 0.88, p_tip[2] + 0.12),
            rotation=(rng.uniform(-0.2, 0.2), rng.uniform(-0.2, 0.2), ang),
            mat=mat_frost,
            parent=root,
            subsurf=0,
            segments=10,
            rings=6,
        )
        # Subtle warm golden-brown dried larch needles / cones accent on inner bough
        if bi % 2 == 0:
            create_ellipsoid(
                f"{name}_WarmAccent_{bi}",
                radii=(0.38, 0.32, 0.22),
                location=(p_mid[0] * 1.05, p_mid[1] * 1.05, p_mid[2] - 0.04),
                mat=mat_ochre,
                parent=root,
                subsurf=0,
                segments=8,
                rings=6,
            )

    # Crown frost tuft at apex
    create_ellipsoid(
        f"{name}_ApexFrost",
        radii=(0.55, 0.52, 0.35),
        location=(0.04, 0.0, 8.55),
        mat=mat_frost,
        parent=root,
        subsurf=0,
        segments=10,
        rings=6,
    )
    return root


def _build_mugo_bush(name: str, seed: int, mat_pine, mat_snow, mat_frond):
    """Low Alpine Dwarf Mugo Pine / Snowy Shrub cluster for forest-floor & edge variety."""
    rng = random.Random(seed)
    root = make_empty(name, (0.0, 0.0, 0.0))

    frond_bm = bmesh.new()
    frond_uv = frond_bm.loops.layers.uv.verify()

    clumps = [
        (0.0, 0.0, 0.85, 1.35, 1.25, 0.92),
        (0.95, 0.45, 0.62, 1.05, 0.95, 0.72),
        (-0.88, 0.52, 0.58, 1.00, 0.92, 0.68),
        (0.25, -0.92, 0.55, 0.95, 0.88, 0.64),
        (-0.65, -0.72, 0.50, 0.88, 0.82, 0.58),
    ]
    for idx, (cx, cy, cz, rx, ry, rz) in enumerate(clumps):
        create_ellipsoid(
            f"{name}_Foliage_{idx}",
            radii=(rx, ry, rz),
            location=(cx, cy, cz),
            rotation=(rng.uniform(-0.12, 0.12), rng.uniform(-0.12, 0.12), rng.uniform(0, math.tau)),
            mat=mat_pine,
            parent=root,
            subsurf=0,
            segments=12,
            rings=8,
        )
        create_ellipsoid(
            f"{name}_Snow_{idx}",
            radii=(rx * 0.86, ry * 0.84, rz * 0.56),
            location=(cx, cy, cz + rz * 0.46),
            mat=mat_snow,
            parent=root,
            subsurf=0,
            segments=12,
            rings=7,
        )
        # Dwarf pine needle sprays fanning out around the snowy shrub silhouette
        for fi in range(7):
            ang = idx * 1.1 + (math.tau * fi / 7.0) + rng.uniform(-0.26, 0.26)
            ox = cx + rx * 0.36 * math.cos(ang)
            oy = cy + ry * 0.36 * math.sin(ang)
            oz = cz + rng.uniform(-rz * 0.22, rz * 0.26)
            card_len = rx * rng.uniform(0.74, 0.98)
            card_w = card_len * rng.uniform(0.76, 0.96)
            _append_curved_frond_card(
                frond_bm,
                frond_uv,
                origin=(ox, oy, oz),
                yaw=ang,
                pitch=rng.uniform(-0.10, 0.38),
                roll=rng.uniform(-0.52, 0.52),
                length=card_len,
                width=card_w,
                tip_droop=rng.uniform(0.06, 0.15),
                arch_lift=rng.uniform(0.05, 0.12),
                cup_depth=card_w * 0.10,
            )

    _finalize_frond_mesh(f"{name}_Frond", frond_bm, mat_frond, root)
    return root


def _sample_polyline_with_radius(
    pts: list[tuple[float, float, float, float]],
    t: float,
) -> tuple[Vector, Vector, float]:
    """Sample position, tangent, and radius along a 3D control-point polyline at t in [0, 1]."""
    n = len(pts) - 1
    u = max(0.0, min(1.0, t)) * n
    i = min(n - 1, int(u))
    f = u - i
    p0 = Vector(pts[i][:3])
    p1 = Vector(pts[i + 1][:3])
    pos = p0.lerp(p1, f)
    tan = (p1 - p0)
    if tan.length < 1e-5:
        tan = Vector((0.0, 0.0, 1.0))
    else:
        tan.normalize()
    rad = pts[i][3] * (1.0 - f) + pts[i + 1][3] * f
    return pos, tan, rad


def _append_berry_cluster(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    cluster_radius: float,
    berry_count: int,
    rng: random.Random,
) -> None:
    """Append a lush hanging corymb cluster of smooth, round glossy winter rowan berries."""
    cx, cy, cz = center
    for bi in range(berry_count):
        # Dome / grape-bunch distribution hanging slightly below the branch tip
        phi = bi * 2.39996 + rng.uniform(-0.3, 0.3)
        ring_r = cluster_radius * (0.24 + 0.72 * math.sqrt((bi + 0.5) / berry_count))
        drop_z = -cluster_radius * rng.uniform(0.05, 0.82) * (0.55 + 0.45 * (1.0 - ring_r / max(1e-4, cluster_radius)))
        bx = cx + ring_r * math.cos(phi)
        by = cy + ring_r * math.sin(phi)
        bz = cz + drop_z
        br = cluster_radius * rng.uniform(0.19, 0.26)

        res = bmesh.ops.create_uvsphere(bm, u_segments=14, v_segments=10, radius=br)
        offset = Vector((bx, by, bz))
        for v in res["verts"]:
            v.co += offset


def _build_rowan_winter(
    name: str,
    seed: int,
    mat_bark,
    mat_berry,
    mat_snow,
    mat_frost,
):
    """Multi-stemmed Alpine mountain ash (рябина в снегу, ~4.8m tall) with crimson berry clusters & snow forks."""
    rng = random.Random(seed)
    root = make_empty(name, (0.0, 0.0, 0.0))

    berry_bm = bmesh.new()
    snow_bm = bmesh.new()
    frost_bm = bmesh.new()

    # Shared gnarled root collar grounded at Z=0
    create_tapered_cylinder(
        f"{name}_RootCollar",
        r_bottom=0.28,
        r_top=0.20,
        height=0.38,
        location=(0.0, 0.0, 0.19),
        segments=10,
        mat=mat_bark,
        parent=root,
    )

    # 3 graceful diverging arching main stems forming an airy vase silhouette (~4.8m tall)
    stems = [
        # Main tall central-right arching stem
        [
            (0.04, 0.02, 0.0, 0.145),
            (0.18, 0.08, 1.35, 0.105),
            (0.42, 0.15, 2.75, 0.072),
            (0.68, 0.10, 3.95, 0.042),
            (0.92, -0.05, 4.65, 0.018),
        ],
        # Left sweeping sister stem
        [
            (-0.05, 0.04, 0.0, 0.130),
            (-0.28, 0.14, 1.25, 0.092),
            (-0.62, 0.22, 2.55, 0.062),
            (-0.98, 0.18, 3.65, 0.036),
            (-1.25, 0.05, 4.25, 0.016),
        ],
        # Back-side balancing stem
        [
            (0.00, -0.06, 0.0, 0.118),
            (-0.08, -0.32, 1.15, 0.082),
            (-0.18, -0.72, 2.35, 0.054),
            (-0.22, -1.05, 3.40, 0.030),
            (-0.14, -1.28, 3.95, 0.015),
        ],
    ]

    # Snow tucked right into the main lower triple-stem crotch
    _append_fluffy_snow_pillow(
        snow_bm,
        center=(0.0, 0.02, 0.48),
        rx=0.28,
        ry=0.26,
        rz=0.14,
        yaw=0.4,
        droop_pitch=0.0,
        rng=rng,
    )

    limb_idx = 0
    for si, stem_pts in enumerate(stems):
        create_tapered_curve_tube(
            f"{name}_Stem_{si}",
            stem_pts,
            mat=mat_bark,
            parent=root,
            bevel_res=4,
            curve_res=9,
        )

        # Arching secondary limbs + berry clusters + snow fork cushions along each stem
        branch_stops = [0.36, 0.56, 0.74, 0.88]
        for bi, t_stop in enumerate(branch_stops):
            attach, _, r_stem = _sample_polyline_with_radius(stem_pts, t_stop)
            # Fan limbs outward around the vase crown
            n_sub = 2 if bi < 3 else 1
            for sub in range(n_sub):
                base_ang = si * (math.tau / 3.0) + bi * 1.15 + sub * 2.1 + rng.uniform(-0.32, 0.32)
                dx, dy = math.cos(base_ang), math.sin(base_ang)
                reach = (1.18 - bi * 0.16) * rng.uniform(0.86, 1.12)
                rise = 0.48 + rng.uniform(-0.08, 0.20)
                droop = 0.24 + rng.uniform(0.0, 0.14)

                p_mid = Vector((
                    attach.x + dx * reach * 0.54,
                    attach.y + dy * reach * 0.54,
                    attach.z + rise,
                ))
                p_tip = Vector((
                    attach.x + dx * reach,
                    attach.y + dy * reach,
                    attach.z + rise - droop,
                ))

                b_pts = [
                    (attach.x, attach.y, attach.z, max(0.028, r_stem * 0.68)),
                    (p_mid.x, p_mid.y, p_mid.z, max(0.019, r_stem * 0.44)),
                    (p_tip.x, p_tip.y, p_tip.z, 0.011),
                ]
                create_tapered_curve_tube(
                    f"{name}_Limb_{limb_idx}",
                    b_pts,
                    mat=mat_bark,
                    parent=root,
                    bevel_res=2,
                    curve_res=5,
                )
                limb_idx += 1

                # Frosty snow cushion perched right on the branch fork & mid arch
                _append_fluffy_snow_pillow(
                    snow_bm,
                    center=(p_mid.x, p_mid.y, p_mid.z + 0.08),
                    rx=rng.uniform(0.24, 0.34),
                    ry=rng.uniform(0.18, 0.26),
                    rz=rng.uniform(0.10, 0.15),
                    yaw=base_ang,
                    droop_pitch=math.radians(10.0),
                    rng=rng,
                    subdivisions=3,
                )

                # Vivid crimson rowan berry cluster hanging richly near the arched limb tip!
                cluster_r = rng.uniform(0.18, 0.24)
                berry_center = (p_tip.x, p_tip.y, p_tip.z - 0.04)
                _append_berry_cluster(
                    berry_bm,
                    center=berry_center,
                    cluster_radius=cluster_r,
                    berry_count=15,
                    rng=rng,
                )
                # Cute little white snow cap perched right on top of the crimson berry bunch!
                _append_fluffy_snow_pillow(
                    snow_bm,
                    center=(p_tip.x, p_tip.y, p_tip.z + 0.06),
                    rx=cluster_r * 0.92,
                    ry=cluster_r * 0.85,
                    rz=cluster_r * 0.44,
                    yaw=base_ang,
                    droop_pitch=math.radians(8.0),
                    rng=rng,
                    subdivisions=3,
                )

                # Delicate airy hoarfrost twig puff near upper forks
                if bi >= 1:
                    _append_fluffy_snow_pillow(
                        frost_bm,
                        center=(
                            (attach.x + p_mid.x) * 0.5,
                            (attach.y + p_mid.y) * 0.5,
                            (attach.z + p_mid.z) * 0.5 + 0.14,
                        ),
                        rx=0.22,
                        ry=0.18,
                        rz=0.11,
                        yaw=base_ang + 0.5,
                        droop_pitch=0.0,
                        rng=rng,
                    )

        # Crown tip berry cluster & frost puff at the apex of each stem
        top_pt = stem_pts[-1]
        _append_berry_cluster(
            berry_bm,
            center=(top_pt[0], top_pt[1], top_pt[2] - 0.05),
            cluster_radius=0.21,
            berry_count=11,
            rng=rng,
        )
        _append_fluffy_snow_pillow(
            frost_bm,
            center=(top_pt[0], top_pt[1], top_pt[2] + 0.10),
            rx=0.30,
            ry=0.26,
            rz=0.16,
            yaw=si * 1.4,
            droop_pitch=0.0,
            rng=rng,
        )

    _finalize_snow_mesh(f"{name}_Berries", berry_bm, mat_berry, root)
    _finalize_snow_mesh(f"{name}_Snow", snow_bm, mat_snow, root)
    _finalize_snow_mesh(f"{name}_Frost", frost_bm, mat_frost, root)
    return root


def _append_birch_lenticel_band(
    bm: bmesh.types.BMesh,
    center: Vector,
    tangent: Vector,
    radius: float,
    height: float,
    arc_start: float,
    arc_span: float,
    segments: int = 10,
) -> None:
    """Append a dark horizontal charcoal lenticel strip hugging a white birch trunk."""
    up = tangent.normalized()
    ref = Vector((1.0, 0.0, 0.0)) if abs(up.x) < 0.85 else Vector((0.0, 1.0, 0.0))
    u_ax = up.cross(ref).normalized()
    v_ax = up.cross(u_ax).normalized()

    r_outer = radius + 0.0065
    r_inner = max(0.005, radius - 0.004)
    half_h = height * 0.5
    full_ring = arc_span >= math.tau - 0.05

    n_pts = segments if full_ring else segments + 1
    bot_out, top_out = [], []
    bot_in, top_in = [], []

    for i in range(n_pts):
        frac = i / segments
        ang = arc_start + frac * arc_span
        radial = u_ax * math.cos(ang) + v_ax * math.sin(ang)
        # Taper ends smoothly on partial horizontal birch lenticel dashes
        taper = 1.0 if full_ring else (0.35 + 0.65 * math.sin(frac * math.pi))
        hh = half_h * taper
        bot_out.append(bm.verts.new(center + radial * r_outer - up * hh))
        top_out.append(bm.verts.new(center + radial * r_outer + up * hh))
        bot_in.append(bm.verts.new(center + radial * r_inner - up * hh))
        top_in.append(bm.verts.new(center + radial * r_inner + up * hh))

    limit = segments if full_ring else segments
    for i in range(limit):
        i_next = (i + 1) % n_pts
        bm.faces.new((bot_out[i], bot_out[i_next], top_out[i_next], top_out[i]))
        bm.faces.new((top_out[i], top_out[i_next], top_in[i_next], top_in[i]))
        bm.faces.new((bot_in[i], bot_in[i_next], bot_out[i_next], bot_out[i]))

    if not full_ring:
        bm.faces.new((bot_in[0], bot_out[0], top_out[0], top_in[0]))
        bm.faces.new((bot_out[-1], bot_in[-1], top_in[-1], top_out[-1]))


def _build_birch_frost(
    name: str,
    seed: int,
    mat_birch_white,
    mat_birch_band,
    mat_snow,
    mat_frost,
):
    """Slender twin-trunk Alpine silver birch (~6.5m tall) with chalk-white bark, dark lenticels & weeping frosted twigs."""
    rng = random.Random(seed)
    root = make_empty(name, (0.0, 0.0, 0.0))

    band_bm = bmesh.new()
    snow_bm = bmesh.new()
    frost_bm = bmesh.new()

    # Elegant twin white trunks diverging softly from a shared base at Z=0
    trunks = [
        # Tall slender primary trunk (~6.45m)
        [
            (0.05, 0.02, 0.0, 0.145),
            (0.18, 0.04, 1.55, 0.118),
            (0.28, -0.04, 3.25, 0.092),
            (0.20, -0.08, 4.95, 0.058),
            (0.12, -0.02, 6.40, 0.020),
        ],
        # Graceful slightly shorter companion trunk (~5.55m)
        [
            (-0.08, -0.03, 0.0, 0.125),
            (-0.28, -0.08, 1.35, 0.098),
            (-0.48, -0.02, 2.85, 0.074),
            (-0.56, 0.08, 4.35, 0.046),
            (-0.52, 0.12, 5.55, 0.018),
        ],
    ]

    twig_idx = 0
    for ti, t_pts in enumerate(trunks):
        create_tapered_curve_tube(
            f"{name}_WhiteTrunk_{ti}",
            t_pts,
            mat=mat_birch_white,
            parent=root,
            bevel_res=5,
            curve_res=10,
        )

        # Natural ragged dark base bark patches fading upward into the chalk-white birch trunk
        p_base, tan_base, r_base = _sample_polyline_with_radius(t_pts, 0.025)
        _append_birch_lenticel_band(
            band_bm,
            center=p_base,
            tangent=tan_base,
            radius=r_base,
            height=0.22,
            arc_start=0.0,
            arc_span=math.tau,
            segments=12,
        )
        for base_i, (b_frac, b_h, b_span) in enumerate([
            (0.055, 0.14, math.pi * 1.15),
            (0.075, 0.10, math.pi * 0.85),
        ]):
            pb, tb, rb = _sample_polyline_with_radius(t_pts, b_frac)
            _append_birch_lenticel_band(
                band_bm,
                center=pb,
                tangent=tb,
                radius=rb,
                height=b_h,
                arc_start=ti * 1.8 + base_i * 2.4,
                arc_span=b_span,
                segments=10,
            )

        # Signature horizontal dark charcoal lenticel bands scattered up the chalk-white trunk
        n_bands = 16 if ti == 0 else 13
        for bi in range(n_bands):
            frac = 0.10 + (bi / max(1, n_bands - 1)) * 0.78 + rng.uniform(-0.015, 0.015)
            pos, tan, rad = _sample_polyline_with_radius(t_pts, frac)
            # Alternate between dramatic dark ring knots and horizontal dash marks
            is_wide = (bi % 3 == 0)
            arc_span = rng.uniform(math.pi * 0.85, math.pi * 1.45) if is_wide else rng.uniform(math.pi * 0.45, math.pi * 0.90)
            band_h = rng.uniform(0.055, 0.095) if is_wide else rng.uniform(0.030, 0.055)
            _append_birch_lenticel_band(
                band_bm,
                center=pos,
                tangent=tan,
                radius=rad,
                height=band_h,
                arc_start=rng.uniform(0.0, math.tau),
                arc_span=arc_span,
                segments=10 if is_wide else 7,
            )

        # Graceful weeping frosted upper boughs & cascading dark twigs
        n_boughs = 8 if ti == 0 else 7
        for bi in range(n_boughs):
            frac = 0.34 + (bi / max(1, n_boughs - 1)) * 0.60
            attach, _, r_tr = _sample_polyline_with_radius(t_pts, frac)
            # Bias boughs slightly outward away from twin trunk for open graceful crown
            outward_bias = 0.0 if ti == 0 else math.pi
            ang = outward_bias + bi * 2.39996 + rng.uniform(-0.30, 0.30)
            dx, dy = math.cos(ang), math.sin(ang)

            reach = (1.55 - (frac - 0.34) * 1.15) * rng.uniform(0.85, 1.18)
            rise = (0.68 - (frac - 0.34) * 0.25) * rng.uniform(0.85, 1.15)
            weep_drop = rng.uniform(0.45, 0.82) * (1.12 - frac * 0.42)

            p_arch = Vector((
                attach.x + dx * reach * 0.55,
                attach.y + dy * reach * 0.55,
                attach.z + rise,
            ))
            p_weep = Vector((
                attach.x + dx * reach,
                attach.y + dy * reach,
                attach.z + rise - weep_drop,
            ))

            # Main delicate dark upper branch (arching up then weeping down!)
            limb_pts = [
                (attach.x, attach.y, attach.z, max(0.018, r_tr * 0.44)),
                (p_arch.x, p_arch.y, p_arch.z, max(0.013, r_tr * 0.28)),
                (p_weep.x, p_weep.y, p_weep.z, 0.008),
            ]
            create_tapered_curve_tube(
                f"{name}_WeepLimb_{twig_idx}",
                limb_pts,
                mat=mat_birch_band,
                parent=root,
                bevel_res=2,
                curve_res=6,
            )
            twig_idx += 1

            # Secondary gracefully curved weeping frost-twig streamer (hanging softly downward)
            hang_mid = Vector((
                p_arch.x + dx * reach * 0.22,
                p_arch.y + dy * reach * 0.22,
                p_arch.z - weep_drop * 0.35,
            ))
            hang_tip = Vector((
                p_arch.x + dx * reach * 0.28 + rng.uniform(-0.08, 0.08),
                p_arch.y + dy * reach * 0.28 + rng.uniform(-0.08, 0.08),
                p_arch.z - weep_drop * 1.12,
            ))
            twig_pts = [
                (p_arch.x, p_arch.y, p_arch.z, 0.011),
                (hang_mid.x, hang_mid.y, hang_mid.z, 0.008),
                (hang_tip.x, hang_tip.y, hang_tip.z, 0.005),
            ]
            create_tapered_curve_tube(
                f"{name}_WeepTwig_{twig_idx}",
                twig_pts,
                mat=mat_birch_band,
                parent=root,
                bevel_res=2,
                curve_res=5,
            )
            twig_idx += 1

            # Slender, airy cascading hoarfrost-lace plumes hugging the weeping twigs
            plume_scale = 1.0 - (frac - 0.34) * 0.32
            for pi_sub, (p_c, r_xy, r_z) in enumerate([
                (p_weep, 0.19 * plume_scale, 0.28 * plume_scale),
                (
                    Vector((
                        (p_arch.x + p_weep.x) * 0.5,
                        (p_arch.y + p_weep.y) * 0.5,
                        (p_arch.z + p_weep.z) * 0.5 + 0.05,
                    )),
                    0.22 * plume_scale,
                    0.16 * plume_scale,
                ),
                (
                    Vector((hang_tip.x, hang_tip.y, hang_tip.z + 0.16)),
                    0.15 * plume_scale,
                    0.26 * plume_scale,
                ),
            ]):
                _append_fluffy_snow_pillow(
                    frost_bm,
                    center=(p_c.x, p_c.y, p_c.z),
                    rx=r_xy * rng.uniform(0.88, 1.12),
                    ry=r_xy * rng.uniform(0.84, 1.08),
                    rz=r_z * rng.uniform(0.88, 1.12),
                    yaw=ang + pi_sub * 0.7,
                    droop_pitch=math.radians(14.0),
                    rng=rng,
                )

            # Soft slender snow dusting resting cleanly along the upper arch of the branch
            _append_fluffy_snow_pillow(
                snow_bm,
                center=(p_arch.x, p_arch.y, p_arch.z + 0.06),
                rx=0.28 * plume_scale,
                ry=0.14 * plume_scale,
                rz=0.075,
                yaw=ang,
                droop_pitch=math.radians(5.0),
                rng=rng,
            )

        # Airy slender frosted crown plume at trunk apex
        apex = t_pts[-1]
        _append_fluffy_snow_pillow(
            frost_bm,
            center=(apex[0], apex[1], apex[2] + 0.06),
            rx=0.26,
            ry=0.24,
            rz=0.34,
            yaw=ti * 1.2,
            droop_pitch=0.0,
            rng=rng,
        )

    _finalize_snow_mesh(f"{name}_Lenticels", band_bm, mat_birch_band, root)
    _finalize_snow_mesh(f"{name}_Snow", snow_bm, mat_snow, root)
    _finalize_snow_mesh(f"{name}_Frost", frost_bm, mat_frost, root)
    return root


def _build_cedar_twisted(
    name: str,
    seed: int,
    mat_bark,
    mat_foliage,
    mat_snow,
    mat_frond,
):
    """Ancient wind-sculpted Alpine stone cedar / Krummholz pine (~5.6m tall) with gnarled trunk & layered cloud-pads."""
    rng = random.Random(seed)
    root = make_empty(name, (0.0, 0.0, 0.0))

    frond_bm = bmesh.new()
    frond_uv = frond_bm.loops.layers.uv.verify()
    snow_bm = bmesh.new()

    # Dramatic wind-sculpted S-curved gnarled trunk leaning heroically with the alpine gale (+X)
    trunk_pts = [
        (0.0, 0.0, 0.0, 0.38),
        (-0.34, 0.14, 1.15, 0.30),
        (-0.18, -0.16, 2.35, 0.24),
        (0.36, -0.06, 3.65, 0.17),
        (0.76, 0.12, 4.65, 0.11),
        (1.02, 0.08, 5.25, 0.055),
    ]
    create_tapered_curve_tube(f"{name}_Trunk", trunk_pts, mat=mat_bark, parent=root, bevel_res=5, curve_res=12)

    # Exposed curved gnarled krummholz roots gripping the snow slope cleanly at Z=0
    for ri in range(4):
        ang = ri * (math.tau / 4.0) + 0.42
        dx, dy = math.cos(ang), math.sin(ang)
        perp_x, perp_y = -dy, dx
        curve_sway = (0.14 if ri % 2 == 0 else -0.14)
        r_len = 0.72 + (0.20 if dx < 0 else 0.0)  # stronger anchor roots on windward side
        root_pts = [
            (dx * 0.16, dy * 0.16, 0.38, 0.16),
            (dx * r_len * 0.50 + perp_x * curve_sway, dy * r_len * 0.50 + perp_y * curve_sway, 0.18, 0.11),
            (dx * r_len * 0.85 + perp_x * curve_sway * 0.6, dy * r_len * 0.85 + perp_y * curve_sway * 0.6, 0.075, 0.068),
            (dx * r_len, dy * r_len, 0.032, 0.032),
        ]
        create_tapered_curve_tube(f"{name}_Root_{ri}", root_pts, mat=mat_bark, parent=root, bevel_res=3, curve_res=6)

    # Sweeping asymmetric horizontal limbs carrying flat sculptural cloud-pads + snow cushions
    # Notice strong wind-swept asymmetry toward +X (krummholz silhouette!)
    pad_specs = [
        # (t_trunk, tip_xyz, pad_rx, pad_ry, pad_rz)
        (0.38, (1.85, 0.62, 2.25), 1.42, 1.08, 0.36),   # Long sweeping low windward-to-leeward limb
        (0.46, (-1.45, -0.68, 2.55), 1.15, 0.96, 0.34), # Shorter sturdy counter-balance limb
        (0.58, (0.55, -1.55, 3.15), 1.24, 1.02, 0.35),  # Sweeping side pad
        (0.64, (2.15, -0.35, 3.55), 1.38, 1.05, 0.36),  # Dramatic extended horizontal leeward shelf
        (0.74, (-0.82, 1.22, 4.05), 1.12, 0.94, 0.34),  # Upper back-left cloud pad
        (0.84, (1.68, 0.88, 4.55), 1.18, 0.96, 0.34),   # Upper leeward cloud pad
        (0.98, (1.06, 0.12, 5.25), 1.48, 1.18, 0.40),   # Broad flat windswept summit crown pad
    ]

    for idx, (t_tr, tip, rx, ry, rz) in enumerate(pad_specs):
        p0, _, r_tr = _sample_polyline_with_radius(trunk_pts, t_tr)
        p1 = Vector(tip)
        mid = p0.lerp(p1, 0.52) + Vector((rng.uniform(-0.14, 0.14), rng.uniform(-0.14, 0.14), -0.18))
        limb_pts = [
            (p0.x, p0.y, p0.z, max(0.055, r_tr * 0.62)),
            (mid.x, mid.y, mid.z, max(0.038, r_tr * 0.42)),
            (p1.x, p1.y, p1.z - 0.10, 0.026),
        ]
        create_tapered_curve_tube(f"{name}_Limb_{idx}", limb_pts, mat=mat_bark, parent=root, bevel_res=3, curve_res=6)

        # Layered flat sculpted bonsai/cedar cloud-pad (2 overlapping flat pillows)
        create_ellipsoid(
            f"{name}_PadA_{idx}",
            radii=(rx * 0.86, ry * 0.86, rz),
            location=(p1.x, p1.y, p1.z),
            rotation=(rng.uniform(-0.06, 0.06), rng.uniform(-0.08, 0.08), rng.uniform(0.0, math.tau)),
            mat=mat_foliage,
            parent=root,
            subsurf=0,
            segments=14,
            rings=8,
        )
        create_ellipsoid(
            f"{name}_PadB_{idx}",
            radii=(rx * 0.64, ry * 0.66, rz * 0.85),
            location=(p1.x + rng.uniform(-0.28, 0.34), p1.y + rng.uniform(-0.25, 0.25), p1.z + rz * 0.26),
            mat=mat_foliage,
            parent=root,
            subsurf=0,
            segments=12,
            rings=7,
        )

        # Thick fluffy snow cushion blanketing the flat cedar cloud-pad
        _append_fluffy_snow_pillow(
            snow_bm,
            center=(p1.x, p1.y, p1.z + rz * 0.72),
            rx=rx * 0.84,
            ry=ry * 0.82,
            rz=rz * 0.76,
            yaw=rng.uniform(0.0, math.tau),
            droop_pitch=math.radians(4.0),
            rng=rng,
        )

        # Feathered 3D cedar needle fronds fanning horizontally around each cloud-pad rim!
        n_fronds = 10
        avg_r = (rx + ry) * 0.5
        for fi in range(n_fronds):
            ang = idx * 0.75 + (math.tau * fi / n_fronds) + rng.uniform(-0.20, 0.20)
            ox = p1.x + rx * 0.38 * math.cos(ang)
            oy = p1.y + ry * 0.38 * math.sin(ang)
            oz = p1.z + rng.uniform(-rz * 0.35, rz * 0.18)
            card_len = avg_r * rng.uniform(0.68, 0.92)
            card_w = card_len * rng.uniform(0.76, 0.94)
            _append_curved_frond_card(
                frond_bm,
                frond_uv,
                origin=(ox, oy, oz),
                yaw=ang,
                pitch=rng.uniform(-0.14, 0.12),
                roll=rng.uniform(-0.48, 0.48),
                length=card_len,
                width=card_w,
                tip_droop=rng.uniform(0.05, 0.15),
                arch_lift=rng.uniform(0.04, 0.10),
                cup_depth=card_w * 0.10,
            )

    _finalize_frond_mesh(f"{name}_Frond", frond_bm, mat_frond, root)
    _finalize_snow_mesh(f"{name}_Snow", snow_bm, mat_snow, root)
    return root


def _merge_species_by_material(species_root: bpy.types.Object) -> None:
    """Join sibling meshes inside a tree species that share the same material.
    Reduces 114 sub-meshes to ~18 (6x fewer Three.js InstancedMesh draw calls!) with zero visual change."""
    groups: dict[str, list[bpy.types.Object]] = {}
    for child in list(species_root.children):
        if child.type != 'MESH' or not child.data.materials:
            continue
        mat_name = child.data.materials[0].name
        groups.setdefault(mat_name, []).append(child)

    for mat_name, objs in groups.items():
        if len(objs) <= 1:
            continue
        bpy.ops.object.select_all(action='DESELECT')
        for o in objs:
            o.select_set(True)
        bpy.context.view_layer.objects.active = objs[0]
        bpy.ops.object.join()
        joined = bpy.context.view_layer.objects.active
        joined.name = f"{species_root.name}_{mat_name}"


def build_spruce(output_path: str):
    clear_scene()

    # Rich Alpine palette: distinct barks, spruce greens, silver-fir sage, Swiss pine olive, frosted birch/larch
    mat_bark_dark = make_material("Bark_Spruce", (0.22, 0.13, 0.08), roughness=0.90)
    mat_bark_silver = make_material("Bark_SilverFir", (0.36, 0.32, 0.28), roughness=0.88)
    mat_bark_pine = make_material("Bark_SwissPine", (0.28, 0.16, 0.10), roughness=0.92)
    mat_bark_birch = make_material("Bark_WinterLarch", (0.58, 0.55, 0.52), roughness=0.84)

    mat_spruce_deep = make_material("Foliage_SpruceDeep", (0.05, 0.20, 0.11), roughness=0.82)
    mat_spruce_lush = make_material("Foliage_SpruceLush", (0.08, 0.28, 0.13), roughness=0.80)
    mat_fir_silver = make_material("Foliage_FirSilver", (0.11, 0.27, 0.23), roughness=0.78)
    mat_pine_cembra = make_material("Foliage_SwissPine", (0.09, 0.24, 0.11), roughness=0.84)
    mat_mugo_green = make_material("Foliage_MugoBush", (0.10, 0.26, 0.15), roughness=0.82)
    mat_larch_ochre = make_material("Foliage_LarchOchre", (0.48, 0.30, 0.12), roughness=0.86)

    # Dedicated alpha-frond materials (matched by *Frond* in PBRTextures.ts for 512px alpha-cutout needles)
    mat_frond_spruce_deep = make_material("Frond_SpruceDeep", (0.28, 0.54, 0.36), roughness=0.78)
    mat_frond_spruce_lush = make_material("Frond_SpruceLush", (0.34, 0.62, 0.38), roughness=0.76)
    mat_frond_fir_silver = make_material("Frond_FirSilver", (0.38, 0.62, 0.56), roughness=0.75)
    mat_frond_pine_cembra = make_material("Frond_SwissPine", (0.35, 0.58, 0.34), roughness=0.80)
    mat_frond_mugo = make_material("Frond_MugoBush", (0.36, 0.60, 0.40), roughness=0.78)

    mat_snow = make_material("Tree_Snow", (0.94, 0.97, 1.0), roughness=0.92)
    mat_frost = make_material("Tree_Hoarfrost", (0.86, 0.93, 1.0), roughness=0.78)

    # New species materials:
    # - Rowan_Winter: dark silver-gray bark + vivid glossy crimson winter berries (#d9282f -> linear r=0.76 >= 0.75 so PBRTextures preserves glossy red!)
    # - Birch_Frost: crisp chalk-white birch bark (#eceae4) + charcoal horizontal lenticel bands (#2b2725)
    # - Cedar_Twisted: ancient gnarled reddish-brown cedar bark + deep blue-emerald cedar pads & feathered fronds
    mat_bark_rowan = make_material("Bark_Rowan", (0.15, 0.14, 0.145), roughness=0.84)
    mat_berry_rowan = make_material(
        "Berry_Rowan",
        (0.76, 0.024, 0.032),
        roughness=0.28,
        coat=0.65,
        coat_roughness=0.12,
    )
    mat_bark_birch_white = make_material("Bark_BirchWhite", (0.84, 0.82, 0.78), roughness=0.78)
    mat_bark_birch_band = make_material("Bark_BirchBand", (0.025, 0.021, 0.019), roughness=0.86)
    mat_bark_cedar = make_material("Bark_Cedar", (0.26, 0.13, 0.075), roughness=0.90)
    mat_foliage_cedar = make_material("Foliage_Cedar", (0.06, 0.21, 0.14), roughness=0.80)
    mat_frond_cedar = make_material("Frond_Cedar", (0.30, 0.56, 0.42), roughness=0.76)

    species_roots = [
        _build_spruce_variant(
            "Spruce_Tall",
            total_height=11.4,
            base_radius=2.15,
            num_tiers=8,
            seed=101,
            droop_strength=0.42,
            flatness=0.88,
            lobe_depth=0.38,
            snow_coverage=0.95,
            mat_bark=mat_bark_dark,
            mat_foliage=mat_spruce_deep,
            mat_snow=mat_snow,
            mat_frond=mat_frond_spruce_deep,
        ),
        _build_spruce_variant(
            "Spruce_Wide",
            total_height=8.4,
            base_radius=2.90,
            num_tiers=6,
            seed=202,
            droop_strength=0.36,
            flatness=0.84,
            lobe_depth=0.41,
            snow_coverage=0.85,
            mat_bark=mat_bark_dark,
            mat_foliage=mat_spruce_lush,
            mat_snow=mat_snow,
            mat_frond=mat_frond_spruce_lush,
        ),
        _build_spruce_variant(
            "Fir_Silver",
            total_height=10.0,
            base_radius=2.65,
            num_tiers=7,
            seed=303,
            droop_strength=0.14,
            flatness=0.58,
            lobe_depth=0.48,
            snow_coverage=0.90,
            mat_bark=mat_bark_silver,
            mat_foliage=mat_fir_silver,
            mat_snow=mat_snow,
            mat_frond=mat_frond_fir_silver,
        ),
        _build_swiss_stone_pine(
            "Pine_Swiss",
            seed=404,
            mat_bark=mat_bark_pine,
            mat_pine=mat_pine_cembra,
            mat_snow=mat_snow,
            mat_frond=mat_frond_pine_cembra,
        ),
        _build_winter_larch("Larch_Winter", seed=505, mat_bark=mat_bark_birch, mat_frost=mat_frost, mat_ochre=mat_larch_ochre),
        _build_mugo_bush(
            "Mugo_Bush",
            seed=606,
            mat_pine=mat_mugo_green,
            mat_snow=mat_snow,
            mat_frond=mat_frond_mugo,
        ),
        _build_rowan_winter(
            "Rowan_Winter",
            seed=707,
            mat_bark=mat_bark_rowan,
            mat_berry=mat_berry_rowan,
            mat_snow=mat_snow,
            mat_frost=mat_frost,
        ),
        _build_birch_frost(
            "Birch_Frost",
            seed=808,
            mat_birch_white=mat_bark_birch_white,
            mat_birch_band=mat_bark_birch_band,
            mat_snow=mat_snow,
            mat_frost=mat_frost,
        ),
        _build_cedar_twisted(
            "Cedar_Twisted",
            seed=909,
            mat_bark=mat_bark_cedar,
            mat_foliage=mat_foliage_cedar,
            mat_snow=mat_snow,
            mat_frond=mat_frond_cedar,
        ),
    ]

    for sr in species_roots:
        _merge_species_by_material(sr)

    export_glb(output_path)


if __name__ == "__main__":
    build_spruce("public/assets/spruce.glb")

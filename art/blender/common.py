"""Shared utilities for Rudolf's Alpine 3D Blender 5.2.1 asset pipeline."""

import math
import os
import bpy
import bmesh
from mathutils import Vector, Euler, Matrix


def gltf_pos(x: float, y: float, z: float) -> tuple[float, float, float]:
    """Convert Three.js / glTF Y-up coordinates (x, y, z) to Blender Z-up (x, -z, y)."""
    return (x, -z, y)


def gltf_vec(x: float, y: float, z: float) -> Vector:
    return Vector((x, -z, y))


def clear_scene():
    """Completely reset the Blender scene to an empty state."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    # Ensure a default scene & collection exist
    if not bpy.context.scene:
        bpy.data.scenes.new("Scene")


def ensure_dir(path: str):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)


def set_smooth(obj: bpy.types.Object, smooth: bool = True):
    """Apply smooth or flat shading to all polygons without relying on operator context."""
    if obj.type != 'MESH' or not obj.data:
        return
    mesh = obj.data
    mesh.polygons.foreach_set("use_smooth", [smooth] * len(mesh.polygons))
    mesh.update()


def add_subsurf(obj: bpy.types.Object, levels: int = 2):
    mod = obj.modifiers.new(name="Subsurf", type='SUBSURF')
    mod.levels = levels
    mod.render_levels = levels
    return mod


def add_bevel(obj: bpy.types.Object, width: float = 0.02, segments: int = 2, harden_normals: bool = True):
    mod = obj.modifiers.new(name="Bevel", type='BEVEL')
    mod.width = width
    mod.segments = segments
    mod.limit_method = 'ANGLE'
    mod.angle_limit = math.radians(30.0)
    mod.harden_normals = harden_normals
    return mod


def add_weighted_normal(obj: bpy.types.Object, keep_sharp: bool = True):
    mod = obj.modifiers.new(name="WeightedNormal", type='WEIGHTED_NORMAL')
    mod.keep_sharp = keep_sharp
    return mod


def make_material(
    name: str,
    color: tuple[float, float, float],
    roughness: float = 0.55,
    metallic: float = 0.0,
    coat: float = 0.0,
    coat_roughness: float = 0.1,
    emission: tuple[float, float, float] | None = None,
    emission_strength: float = 0.0,
    alpha: float = 1.0,
    transmission: float = 0.0,
) -> bpy.types.Material:
    """Create or reuse a clean Principled BSDF PBR material compatible with Blender 5.x & glTF."""
    if name in bpy.data.materials:
        return bpy.data.materials[name]

    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")

    bsdf.inputs["Base Color"].default_value = (color[0], color[1], color[2], 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic

    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness

    if emission is not None and emission_strength > 0.0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (
                emission[0],
                emission[1],
                emission[2],
                1.0,
            )
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = emission_strength

    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        if hasattr(mat, "blend_method"):
            mat.blend_method = 'BLEND'
    if transmission > 0.0 and "Transmission Weight" in bsdf.inputs:
        bsdf.inputs["Transmission Weight"].default_value = transmission

    return mat


def assign_material(obj: bpy.types.Object, mat: bpy.types.Material):
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)


def make_empty(
    name: str,
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    parent: bpy.types.Object | None = None,
) -> bpy.types.Object:
    empty = bpy.data.objects.new(name, None)
    empty.empty_display_type = 'PLAIN_AXES'
    empty.empty_display_size = 0.2
    bpy.context.scene.collection.objects.link(empty)
    empty.location = location
    if parent is not None:
        empty.parent = parent
    return empty


def link_obj(obj: bpy.types.Object, parent: bpy.types.Object | None = None):
    if obj.name not in bpy.context.scene.collection.objects:
        bpy.context.scene.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def create_ellipsoid(
    name: str,
    radii: tuple[float, float, float],
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
    mat: bpy.types.Material | None = None,
    parent: bpy.types.Object | None = None,
    segments: int = 24,
    rings: int = 16,
    subsurf: int = 1,
) -> bpy.types.Object:
    """Create a smooth organic ellipsoid with baked radii (scale = 1,1,1)."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=rings, radius=1.0)
    for v in bm.verts:
        v.co.x *= radii[0]
        v.co.y *= radii[1]
        v.co.z *= radii[2]
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    obj.rotation_euler = rotation
    link_obj(obj, parent)
    set_smooth(obj, True)
    if subsurf > 0:
        add_subsurf(obj, subsurf)
    if mat:
        assign_material(obj, mat)
    return obj


def create_rounded_box(
    name: str,
    size: tuple[float, float, float],
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
    bevel: float = 0.02,
    segments: int = 3,
    mat: bpy.types.Material | None = None,
    parent: bpy.types.Object | None = None,
    smooth: bool = True,
    subsurf: int = 0,
) -> bpy.types.Object:
    """Create a bevelled box with exact dimensions (scale = 1,1,1)."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= size[0]
        v.co.y *= size[1]
        v.co.z *= size[2]
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    obj.rotation_euler = rotation
    link_obj(obj, parent)
    if bevel > 0.0:
        add_bevel(obj, width=bevel, segments=segments)
    if subsurf > 0:
        add_subsurf(obj, subsurf)
    set_smooth(obj, smooth)
    if mat:
        assign_material(obj, mat)
    return obj


def create_tapered_cylinder(
    name: str,
    r_bottom: float,
    r_top: float,
    height: float,
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
    segments: int = 20,
    cap_ends: bool = True,
    bevel: float = 0.0,
    mat: bpy.types.Material | None = None,
    parent: bpy.types.Object | None = None,
    smooth: bool = True,
    center_z: bool = True,
) -> bpy.types.Object:
    """Create a tapered cylinder along local Z."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=cap_ends,
        cap_tris=False,
        segments=segments,
        radius1=r_bottom,
        radius2=r_top,
        depth=height,
    )
    if not center_z:
        for v in bm.verts:
            v.co.z += height * 0.5
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    obj.rotation_euler = rotation
    link_obj(obj, parent)
    if bevel > 0.0:
        add_bevel(obj, width=bevel, segments=2)
    set_smooth(obj, smooth)
    if mat:
        assign_material(obj, mat)
    return obj


def create_capsule(
    name: str,
    radius_bottom: float,
    radius_top: float,
    length: float,
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
    mat: bpy.types.Material | None = None,
    parent: bpy.types.Object | None = None,
    segments: int = 18,
    rings: int = 8,
    pivot_top: bool = False,
) -> bpy.types.Object:
    """Create a smooth organic tapered capsule along Z (from 0 to -length if pivot_top else centered)."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()

    # Build lathe profile from bottom cap to top cap
    profile = []
    # Bottom hemisphere
    for i in range(rings // 2 + 1):
        a = -math.pi / 2 + (math.pi / 2) * (i / (rings // 2))
        r = max(1e-4, radius_bottom * math.cos(a))
        z = -length * 0.5 + radius_bottom * math.sin(a)
        profile.append((r, z))
    # Middle rings for smooth taper
    for j in range(1, 4):
        t = j / 4.0
        r = radius_bottom * (1 - t) + radius_top * t
        z = -length * 0.5 + length * t
        profile.append((r, z))
    # Top hemisphere
    for i in range(rings // 2 + 1):
        a = (math.pi / 2) * (i / (rings // 2))
        r = max(1e-4, radius_top * math.cos(a))
        z = length * 0.5 + radius_top * math.sin(a)
        profile.append((r, z))

    if pivot_top:
        shift = -(length * 0.5 + radius_top * 0.25)
        profile = [(r, z + shift) for r, z in profile]

    ring_verts = []
    for r, z in profile:
        rv = []
        for s in range(segments):
            ang = 2.0 * math.pi * s / segments
            rv.append(bm.verts.new((r * math.cos(ang), r * math.sin(ang), z)))
        ring_verts.append(rv)

    for i in range(len(ring_verts) - 1):
        r0 = ring_verts[i]
        r1 = ring_verts[i + 1]
        for s in range(segments):
            s_next = (s + 1) % segments
            bm.faces.new((r0[s], r0[s_next], r1[s_next], r1[s]))

    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    obj.rotation_euler = rotation
    link_obj(obj, parent)
    set_smooth(obj, True)
    add_subsurf(obj, 1)
    if mat:
        assign_material(obj, mat)
    return obj


def create_tapered_curve_tube(
    name: str,
    points: list[tuple[float, float, float, float]],
    mat: bpy.types.Material | None = None,
    parent: bpy.types.Object | None = None,
    bevel_res: int = 8,
    curve_res: int = 12,
    fill_caps: bool = True,
) -> bpy.types.Object:
    """
    Create a smooth tapered organic tube from 3D control points with per-point radius.
    points: list of (x, y, z, radius) in Blender local coordinates.
    """
    curve_data = bpy.data.curves.new(name=f"{name}_Curve", type='CURVE')
    curve_data.dimensions = '3D'
    curve_data.resolution_u = curve_res
    curve_data.bevel_depth = 1.0
    curve_data.bevel_resolution = bevel_res
    curve_data.use_fill_caps = fill_caps

    spline = curve_data.splines.new(type='NURBS')
    spline.points.add(len(points) - 1)
    for idx, (x, y, z, r) in enumerate(points):
        spline.points[idx].co = (x, y, z, 1.0)
        spline.points[idx].radius = r
    spline.use_endpoint_u = True
    spline.order_u = min(4, len(points))

    curve_obj = bpy.data.objects.new(name, curve_data)
    link_obj(curve_obj, parent)

    # Convert to mesh cleanly using depsgraph so modifiers/export always work identically
    depsgraph = bpy.context.evaluated_depsgraph_get()
    eval_obj = curve_obj.evaluated_get(depsgraph)
    mesh = bpy.data.meshes.new_from_object(eval_obj)
    mesh.name = name

    # Replace curve object with mesh object
    bpy.data.objects.remove(curve_obj, do_unlink=True)
    bpy.data.curves.remove(curve_data)

    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, parent)
    set_smooth(obj, True)
    if mat:
        assign_material(obj, mat)
    return obj


def export_glb(filepath: str, export_vertex_color: str = 'MATERIAL'):
    """Export current scene to Y-up GLB with applied modifiers and PBR materials."""
    ensure_dir(filepath)
    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format='GLB',
        export_yup=True,
        export_apply=True,
        export_materials='EXPORT',
        export_texcoords=True,
        export_normals=True,
        export_vertex_color=export_vertex_color,
    )
    size_kb = os.path.getsize(filepath) / 1024.0
    print(f"[EXPORT] {filepath} ({size_kb:.1f} KB)")

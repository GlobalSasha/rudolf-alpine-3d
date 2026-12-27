"""Build the real plush Rudolf reindeer GLB (public/assets/rudolf.glb) faithful to the reference photos!

Visual design matching the reference photos:
- Flared bright red knitted Christmas coat with soft folds, Nordic bands, a leather belt and a thick fluffy white faux-fur hem
- Big plump warm caramel-tan plush moose/reindeer snout with a cocoa nose pad, embroidered red star (*) & stitched smile
- Two cute close-set round white eyes with glossy amber irises, warm eyelids & fluffy white fur tufts behind them
- Leaf-shaped ears lined with pink plush
- Wide, soft dark charcoal-grey felt paddle antlers (3 rounded cozy lobes per side)
- Long curved pointed knitted hat with red/forest-green/white Nordic stripes, ribbed brim, and big fluffy white pom-pom (Hat -> HatTip for lively bounce/wind animation!)
- Matching red/green/white ribbed knitted scarf with white yarn tassels (Scarf -> ScarfTail)
- Red knitted sleeves with white fur wrist cuffs & caramel plush paws
- Caramel legs with articulated knees/ankles (LeftLeg->LeftKnee->LeftFoot, RightLeg->RightKnee->RightFoot), fluffy white fur ankle cuffs, and plump ROUND black felt boots at Y=0
- Alpine Skis (SkiLeft/SkiRight grounded at Y=0) + hand-held ski poles
- Properly oriented LONGITUDINAL Snowboard (length along glTF +Z downhill, twin-tip upturned nose & tail, duck-stance Regular bindings at Z=+0.24 and Z=-0.24!)

How the body is made:
- Fur, felt and plush are distance fields skinned into one seamless mesh, so joints, lobes and toes melt into each other
- Knitted cloth is a grid with UVs along the yarn, so the wool texture follows the sleeves, scarf and hat
- Every rig node carries one mesh per material: a puff of fur is not a draw call of its own
"""

import functools
import math
import os
import random
import bpy
import bmesh
import numpy as np
from mathutils import Euler, Vector

from common import (
    clear_scene,
    ensure_dir,
    gltf_pos,
    make_material,
    make_empty,
    create_tapered_cylinder,
    create_capsule,
    set_smooth,
    link_obj,
    export_glb,
)
from gear_meshes import (
    create_burton_snowboard,
    create_elan_ski,
    create_alpine_sled,
    create_snow_saucer,
)

# Repeats of the wool texture per metre: the density the game itself projects (PBRTextures knittedWool uvScale)
KNIT = 4.2
# Material slots of a striped piece, and the Nordic stripes row by row along it
RED, GREEN, CREAM = 0, 1, 2
STRIPES = (RED, RED, RED, RED, CREAM, GREEN, GREEN, CREAM)

# Half-width, half-depth and forward shift of the coat, every 6 cm from the hem up into the neck
COAT_HEM = -0.055
COAT_STEP = 0.06
COAT = (
    (0.318, 0.290, 0.000),
    (0.296, 0.270, -0.002),
    (0.270, 0.247, -0.005),
    (0.244, 0.225, -0.007),
    (0.228, 0.210, -0.008),
    (0.230, 0.208, -0.007),
    (0.226, 0.200, -0.005),
    (0.215, 0.186, -0.003),
    (0.190, 0.162, 0.000),
    (0.138, 0.124, 0.000),
    (0.088, 0.084, 0.000),
    (0.070, 0.068, 0.000),
)
COAT_HEIGHT = COAT_STEP * (len(COAT) - 1)

# Right antler as beams of (x, y, z, radius): the sweeping main paddle and its three rounded lobes
ANTLER = (
    (
        (0.070, 0.000, -0.015, 0.036), (0.130, -0.004, 0.020, 0.042), (0.200, -0.010, 0.058, 0.048), (0.275, -0.016, 0.120, 0.050),
        (0.325, -0.014, 0.195, 0.047), (0.342, -0.008, 0.275, 0.042), (0.316, 0.000, 0.355, 0.034),
    ),
    ((0.178, -0.010, 0.060, 0.040), (0.166, -0.014, 0.125, 0.037), (0.157, -0.016, 0.188, 0.031)),
    ((0.258, -0.014, 0.125, 0.043), (0.230, -0.016, 0.200, 0.039), (0.212, -0.016, 0.272, 0.032)),
    ((0.328, -0.006, 0.300, 0.040), (0.292, -0.004, 0.374, 0.036), (0.242, -0.004, 0.396, 0.030)),
)


# ---------------------------------------------------------------------------
# Plush: distance fields (negative inside) skinned into one seamless mesh
# ---------------------------------------------------------------------------

def _axes(turn):
    """Rotation matrix of XYZ Euler angles: its columns are the turned axes."""
    return np.array([list(row) for row in Euler(turn).to_matrix()])


def _ball(p, center, radius):
    return np.linalg.norm(p - np.asarray(center), axis=-1) - radius


def _oval(p, center, radii, turn=None):
    """Ellipsoid, optionally turned by XYZ Euler angles."""
    radii = np.asarray(radii)
    q = p - np.asarray(center)
    if turn is not None:
        q = q @ _axes(turn)
    k = np.linalg.norm(q / radii, axis=-1)
    slope = np.maximum(np.linalg.norm(q / radii**2, axis=-1), 1e-9)
    return (k - 1.0) * np.where(k > 1e-6, k / slope, radii.min())


def _beam(p, path):
    """Rounded tapered limb along (x, y, z, radius) points."""
    bones = []
    for start, end in zip(path, path[1:]):
        a, b = np.array(start[:3]), np.array(end[:3])
        t = np.clip((p - a) @ (b - a) / ((b - a) @ (b - a)), 0.0, 1.0)
        bones.append(np.linalg.norm(p - a - t[..., None] * (b - a), axis=-1) - (start[3] + (end[3] - start[3]) * t))
    return functools.reduce(np.minimum, bones)


def _melt(k, *fields):
    """Union of fields with soft fillets about k wide."""
    def pair(a, b):
        h = np.maximum(k - np.abs(a - b), 0.0) / k
        return np.minimum(a, b) - h * h * k * 0.25
    return functools.reduce(pair, fields)


def _carve(k, body, tool):
    """Body with a tool pressed into it, the rim rounded about k wide."""
    return -_melt(k, -body, tool)


def _mirror(p):
    """Both sides of the body share one half."""
    return np.concatenate((np.abs(p[..., :1]), p[..., 1:]), axis=-1)


def _puffs(centers, radius, seed, small, k):
    """Fluffy faux fur: big soft lumps at the centers and a scatter of small ones over them."""
    rng = random.Random(seed)
    big = [(center, radius * rng.uniform(0.88, 1.12)) for center in centers]
    lumps = list(big)
    for _ in range(small):
        center, r = rng.choice(big)
        away = Vector((rng.gauss(0.0, 1.0), rng.gauss(0.0, 1.0), rng.gauss(0.0, 1.0))).normalized()
        lumps.append((center + away * (r * 0.95), radius * rng.uniform(0.34, 0.48)))
    return lambda p: _melt(k, *(_ball(p, center, r) for center, r in lumps))


def _skin(field, voxel):
    """Even quad mesh over a field: surface nets, relaxed and settled onto the exact surface."""
    # Find the body on a coarse grid first, so no part needs a hand-measured box
    rough = np.stack(np.meshgrid(*[np.arange(-0.6, 0.61, 0.04)] * 3, indexing="ij"), axis=-1)
    near = rough[field(rough) < 0.07]
    axes = [np.arange(lo, hi, voxel) for lo, hi in zip(near.min(axis=0) - 0.07, near.max(axis=0) + 0.07)]
    value = field(np.stack(np.meshgrid(*axes, indexing="ij"), axis=-1))
    inside = value < 0.0
    cells = tuple(n - 1 for n in value.shape)

    # One vertex in every cell the surface passes through: the mean of its edge crossings
    total = np.zeros(cells + (3,))
    count = np.zeros(cells)
    for axis in range(3):
        u, v = (axis + 1) % 3, (axis + 2) % 3
        for a in (0, 1):
            for b in (0, 1):
                start = [0, 0, 0]
                start[u], start[v] = a, b
                end = list(start)
                end[axis] = 1
                v0, v1 = (value[tuple(slice(o, o + n) for o, n in zip(corner, cells))] for corner in (start, end))
                cross = (v0 < 0.0) != (v1 < 0.0)
                count += cross
                total[..., axis] += np.where(cross, v0 / np.where(cross, v0 - v1, 1.0), 0.0)
                total[..., u] += cross * a
                total[..., v] += cross * b
    active = count > 0.0
    index = np.full(cells, -1)
    index[active] = np.arange(np.count_nonzero(active))
    origin = np.array([axis[0] for axis in axes])
    verts = origin + voxel * (np.argwhere(active) + total[active] / count[active][:, None])

    # One quad across every grid edge that crosses the surface, joining the four cells round it
    quads = []
    for axis in range(3):
        near_end, far_end = [slice(None)] * 3, [slice(None)] * 3
        near_end[axis], far_end[axis] = slice(0, -1), slice(1, None)
        a, b = inside[tuple(near_end)], inside[tuple(far_end)]
        du, dv = np.eye(3, dtype=int)[[(axis + 1) % 3, (axis + 2) % 3]]
        for edges, order in ((a & ~b, (0, 1, 2, 3)), (b & ~a, (3, 2, 1, 0))):
            at = np.argwhere(edges)
            ring = (at, at - du, at - du - dv, at - dv)
            quads.append(np.stack([index[tuple(ring[i].T)] for i in order], axis=1))
    quads = np.concatenate(quads)

    def settle(p):
        e = 1e-3
        slope = np.stack([(field(p + d) - field(p - d)) / (2.0 * e) for d in np.eye(3) * e], axis=-1)
        step = field(p) / np.maximum((slope**2).sum(axis=-1), 0.25)
        return p - np.clip(step, -voxel, voxel)[:, None] * slope

    for _ in range(4):
        total = np.zeros_like(verts)
        count = np.zeros(len(verts))
        for i in range(4):
            a, b = quads[:, i], quads[:, i - 1]
            for here, there in ((a, b), (b, a)):
                np.add.at(total, here, verts[there])
                np.add.at(count, here, 1.0)
        verts = settle(0.5 * verts + 0.5 * total / count[:, None])
    return verts, quads


def _cast(field, origin, direction):
    """Point where a ray from inside a body leaves it."""
    origin, direction = np.asarray(origin, dtype=float), np.asarray(direction, dtype=float)
    reach = np.linspace(0.0, 0.5, 251)
    depth = field(origin + reach[:, None] * direction)
    i = np.flatnonzero(depth < 0.0)[-1]
    out = reach[i] + (reach[i + 1] - reach[i]) * depth[i] / (depth[i] - depth[i + 1])
    return Vector(origin + out * direction)


def _place(name, mesh, mats, parent, location):
    for mat in mats:
        mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    set_smooth(obj, True)
    return link_obj(obj, parent)


def _sculpt(name, mat, parent, *lumps, location=(0.0, 0.0, 0.0)):
    """One object from any number of (field, voxel) lumps, tuned for <=35K hero budget."""
    verts, faces = [], []
    voxel_scale = 2.05 if name in ("Head_SnoutFur", "Antlers_Felt", "Torso_Hips") else 1.88
    for field, voxel in lumps:
        points, quads = _skin(field, voxel * voxel_scale)
        faces += (quads + len(verts)).tolist()
        verts += points.tolist()
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    return _place(name, mesh, [mat], parent, location)


# ---------------------------------------------------------------------------
# Cloth, thread and other smooth sheets
# ---------------------------------------------------------------------------

def _spline(rows, t, loop=False):
    """Catmull-Rom through rows of numbers: t = 0..1 from the first to the last, or once round a loop."""
    n = len(rows)
    spans = n if loop else n - 1
    f = (t % 1.0 if loop else min(max(t, 0.0), 1.0)) * spans
    i = min(int(f), spans - 1)
    w = f - i

    def row(j):
        if loop:
            return rows[j % n]
        if j < 0:
            return [2.0 * a - b for a, b in zip(rows[0], rows[1])]
        if j >= n:
            return [2.0 * a - b for a, b in zip(rows[-1], rows[-2])]
        return rows[j]

    return [
        b + 0.5 * w * (c - a + w * (2.0 * a - 5.0 * b + 4.0 * c - d + w * (3.0 * (b - c) + d - a)))
        for a, b, c, d in zip(row(i - 1), row(i), row(i + 1), row(i + 2))
    ]


def _sheet(at, cols, rows, loop=False, stripes=None):
    """Grid over at(u, v) -> point, closed round u, and round v as well when it loops.

    Returns vertices, faces, the UVs of every face corner in repeats of wool, and a material slot per face.
    """
    height = rows if loop else rows + 1
    points = [[Vector(at(i / cols, j / rows)) for i in range(cols)] for j in range(height)]
    verts, ids = [], []
    for line in points:
        # A row drawn together into a point is one shared vertex
        pole = all((p - line[0]).length < 1e-6 for p in line)
        ids.append([len(verts)] * cols if pole else list(range(len(verts), len(verts) + cols)))
        verts += line[:1] if pole else line

    # Whole numbers of repeats wherever the cloth meets itself
    middle = points[height // 2]
    around = max(1, round(KNIT * sum((middle[(i + 1) % cols] - middle[i]).length for i in range(cols))))
    along = KNIT * sum((points[(j + 1) % height][0] - points[j][0]).length for j in range(rows))
    if loop:
        along = max(1, round(along))

    faces, uvs, slots = [], [], []
    for j in range(rows):
        for i in range(cols):
            k, m = (i + 1) % cols, (j + 1) % height
            corners = [(ids[j][i], i, j), (ids[j][k], i + 1, j), (ids[m][k], i + 1, j + 1), (ids[m][i], i, j + 1)]
            corners = [corner for n, corner in enumerate(corners) if corner[0] != corners[n - 1][0]]
            faces.append([corner[0] for corner in corners])
            uvs.append([(corner[1] / cols * around, corner[2] / rows * along) for corner in corners])
            slots.append(stripes[j % len(stripes)] if stripes else 0)
    return verts, faces, uvs, slots


def _sew(name, mats, parent, *sheets, knit=False):
    """One object from sheets. Knitted cloth keeps its UVs; everything else is projected by the game."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify() if knit else None
    for verts, faces, uvs, slots in sheets:
        made = [bm.verts.new(v) for v in verts]
        for face, corners, slot in zip(faces, uvs, slots):
            f = bm.faces.new([made[i] for i in face])
            f.material_index = slot
            if uv_layer is not None:
                for loop, uv in zip(f.loops, corners):
                    loop[uv_layer].uv = uv
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    return _place(name, mesh, mats, parent, (0.0, 0.0, 0.0))


def _tube(knots, cols, rows, up=(0.0, 0.0, 1.0), loop=False, caps=False, shape=None, stripes=None):
    """Sheet round a path of (x, y, z, radius) knots.

    `up` must not run along the path. `caps` closes the ends flat. `shape(column, v)` replaces the round
    cross-section with a point in radii, first across `up`, then along it.
    """
    up = Vector(up)

    def at(u, v):
        t, open_ = v, 1.0
        if caps:
            t = min(max((v * rows - 1.0) / (rows - 2.0), 0.0), 1.0)
            open_ = 0.0 if v in (0.0, 1.0) else 1.0
        x, y, z, r = _spline(knots, t, loop)
        lo, hi = (t - 1e-3, t + 1e-3) if loop else (max(0.0, t - 1e-3), min(1.0, t + 1e-3))
        ahead = Vector(_spline(knots, hi, loop)[:3]) - Vector(_spline(knots, lo, loop)[:3])
        side = ahead.cross(up).normalized()
        rise = side.cross(ahead).normalized()
        a = math.tau * u
        across, along = shape(round(u * cols), v) if shape else (math.cos(a), math.sin(a))
        return Vector((x, y, z)) + (side * across + rise * along) * (max(0.0, r) * open_)

    return _sheet(at, cols, rows, loop=loop, stripes=stripes)


def _ribbed_round(cols, depth):
    """Round cross-section with every other column of stitches raised."""
    def shape(column, _v):
        a = math.tau * column / cols
        r = 1.0 if column % 2 == 0 else 1.0 - depth
        return r * math.cos(a), r * math.sin(a)
    return shape


def _ribbed_strip(column, _v):
    """Flat scarf cross-section, 96 x 26 mm: 20 points with raised ribs on both faces."""
    face = [(0.048 * (0.25 * i - 1.0), 0.013 if i % 2 == 0 else 0.008) for i in range(9)]
    outline = face + [(0.051, 0.0)] + [(-x, -y) for x, y in face] + [(-0.051, 0.0)]
    return outline[column % 20]


def _elbow_folds(column, v):
    """Round 24-column sleeve with two soft folds on the inside of the elbow."""
    a = math.tau * column / 24
    fold = math.exp(-(((v - 0.58) / 0.035) ** 2)) + math.exp(-(((v - 0.70) / 0.035) ** 2))
    r = 1.0 - 0.06 * fold * (0.5 - 0.5 * math.sin(a))
    return r * math.cos(a), r * math.sin(a)


def _thread(a, b, c, radius, up):
    """One embroidery stitch bent over three points and sunk into the cloth at both ends."""
    knots = [(a, 0.0), (a.lerp(b, 0.35), radius), (b, radius), (b.lerp(c, 0.65), radius), (c, 0.0)]
    return _tube([(*p, r) for p, r in knots], 5, 4, up)


def _tassels(end, across, along):
    """Six soft strands of yarn hanging from the end of a scarf."""
    end, across, along = Vector(end), Vector(across), Vector(along).normalized()
    strands = []
    for i in range(6):
        x = 0.040 * (i / 2.5 - 1.0)
        start = end + across * x
        tip = start + along * (0.066 + 0.010 * (i % 2)) + across * (x * 0.2)
        knots = [(start - along * 0.010, 0.0), (start, 0.0062), (start.lerp(tip, 0.5), 0.0085), (start.lerp(tip, 0.88), 0.0098), (tip, 0.0)]
        strands.append(_tube([(*p, r) for p, r in knots], 6, 4, across))
    return strands


def _egg(center, radii, turn=(0.0, 0.0, 0.0), cols=16, rows=10, taper=0.0, bend=0.0):
    """Smooth ellipsoid with its poles front and back.

    A taper widens the top against the bottom. A bend wraps the edges backwards round the body underneath.
    """
    center, turn = Vector(center), Euler(turn).to_matrix()

    def at(u, v):
        a, b = math.tau * u, math.pi * v
        z = math.sin(b) * math.sin(a)
        x, z = radii[0] * math.sin(b) * math.cos(a) * (1.0 + taper * z), radii[2] * z
        return center + turn @ Vector((x, bend * (x * x + z * z) - radii[1] * math.cos(b), z))

    return _sheet(at, cols, rows)


def _dome(center, axis, radius, reach, cols=20, rows=4):
    """Cap of a ball looking along an axis, `reach` degrees from its middle to its rim."""
    turn = Vector((0.0, 0.0, 1.0)).rotation_difference(axis)

    def at(u, v):
        a, b = math.tau * u, math.radians(reach) * v
        return center + (turn @ Vector((math.sin(b) * math.cos(a), math.sin(b) * math.sin(a), math.cos(b)))) * radius

    return _sheet(at, cols, rows)


def _eyelid(center, opening, lower):
    """Plush shell hugging an eyeball, its front rim lifted by `opening` degrees, or lowered for the lower lid."""
    # Degrees from the crown of the lid and radius: the last two rows roll the rim in onto the eye
    profile = ((0.0, 0.0605), (28.0, 0.0605), (56.0, 0.0605), (80.0, 0.0605), (87.0, 0.0635), (94.0, 0.0565))
    flip = -1.0 if lower else 1.0
    tilt = Euler((math.radians(-opening) * flip, 0.0, 0.0)).to_matrix()

    def at(u, v):
        degrees, r = profile[round(v * 5)]
        a, b = math.tau * u, math.radians(degrees)
        return center + tilt @ Vector((r * math.sin(b) * math.sin(a), -r * math.sin(b) * math.cos(a), flip * r * math.cos(b)))

    return _sheet(at, 20, 5)


def _button(center):
    """Domed brass button with a raised rim, facing forward."""
    profile = ((0.0, 0.0085), (0.40, 0.0080), (0.66, 0.0060), (0.80, 0.0095), (1.00, 0.0050), (1.04, -0.0050))

    def at(u, v):
        r, lift = profile[round(v * 5)]
        a = math.tau * u
        return center + Vector((0.019 * r * math.cos(a), -lift, 0.019 * r * math.sin(a)))

    return _sheet(at, 14, 5)


# ---------------------------------------------------------------------------
# Rudolf's own shapes, each in the frame of its rig node
# ---------------------------------------------------------------------------

def _coat_point(a, z, lift=0.0):
    """Point on the coat at angle a from the front. Soft folds open up from the belt down to the hem."""
    rx, ry, shift = _spline(COAT, (z - COAT_HEM) / COAT_HEIGHT)
    loose = max(0.0, 1.0 - (z - COAT_HEM) / 0.20) ** 1.3
    fold = 1.0 + loose * (0.045 * math.cos(8.0 * a) + 0.018 * math.cos(3.0 * a + 1.0))
    return Vector(((rx * fold + lift) * math.sin(a), shift - (ry * fold + lift) * math.cos(a), z))


def _coat_ring(low, high, lift, bulge, rows):
    """Band round the coat between two heights, rounded outward in the middle."""
    return _sheet(
        lambda u, v: _coat_point(math.tau * u, low + (high - low) * v, lift + bulge * math.sin(math.pi * v)), 56, rows
    )


def _hips(p):
    """Plump seat with the roots of both thighs already in it."""
    p = _mirror(p)
    return _melt(0.05, _oval(p, (0.0, 0.0, 0.0), (0.205, 0.185, 0.108)), _ball(p, (0.135, 0.0, -0.035), 0.086))


def _head(p):
    """Cranium, forehead, big plump snout, cheeks and lower lip in one piece, hollowed for the eyes."""
    p = _mirror(p)
    body = _melt(
        0.06,
        _oval(p, (0.0, 0.030, 0.155), (0.160, 0.158, 0.160)),
        _oval(p, (0.0, -0.040, 0.245), (0.128, 0.092, 0.080)),
        _oval(p, (0.0, -0.160, 0.090), (0.162, 0.190, 0.122)),
        _ball(p, (0.0, -0.268, 0.140), 0.078),
        _oval(p, (0.092, -0.120, 0.070), (0.094, 0.110, 0.088)),
    )
    body = _melt(0.035, body, _oval(p, (0.0, -0.180, 0.008), (0.092, 0.105, 0.050)))
    return _carve(0.025, body, _ball(p, (0.061, -0.176, 0.270), 0.078))


def _ear(side):
    """Leaf-shaped ear hollowed in front, and the plush pad that lines the hollow."""
    center = np.array((side * 0.222, 0.012, 0.172))
    turn = (-0.15, side * -0.16, side * 0.30)
    axes = _axes(turn)

    def at(outward, back, up):
        return center + axes @ np.array((side * outward, back, up))

    def field(p):
        leaf = _melt(
            0.02,
            _oval(p, center, (0.092, 0.030, 0.050), turn),
            _oval(p, at(0.052, 0.0, 0.002), (0.062, 0.022, 0.034), turn),
        )
        return _carve(0.012, leaf, _oval(p, at(0.006, -0.030, 0.0), (0.072, 0.028, 0.034), turn))

    return field, _egg(at(0.008, -0.006, 0.0), (0.064, 0.010, 0.029), turn)


def _antlers(p):
    """Both felt paddles, flattened front to back, with soft webs where the lobes branch off."""
    p = _mirror(p) / np.array((1.0, 0.60, 1.0))
    return _melt(0.030, *(_beam(p, path) for path in ANTLER))


def _paw(side):
    """Mitten paw: palm, a thumb towards the body and three soft finger lobes."""
    inner = -side

    def field(p):
        fingers = (
            _beam(p, ((x, -0.003, -0.028, 0.022), (1.25 * x, -0.012, -0.064, 0.0185))) for x in (-0.027, 0.0, 0.027)
        )
        thumb = _beam(p, ((inner * 0.028, -0.016, 0.018, 0.023), (inner * 0.050, -0.042, -0.014, 0.019)))
        return _melt(0.014, _oval(p, (0.0, 0.0, 0.006), (0.052, 0.047, 0.062)), thumb, *fingers)

    return field


def _thigh(p):
    return _beam(p, ((0.0, 0.0, 0.0, 0.084), (0.0, -0.004, -0.15, 0.071), (0.0, 0.0, -0.30, 0.060)))


def _shin(p):
    # Starts as the same ball the thigh ends in, so the knee stays closed however far it bends
    return _beam(p, ((0.0, 0.0, 0.0, 0.060), (0.0, 0.006, -0.11, 0.061), (0.0, 0.0, -0.25, 0.047)))


def _boot(p):
    """Plump round boot: a big toe dome and a round heel melted into the ankle, resting flat on its sole."""
    body = _melt(
        0.045,
        _oval(p, (0.0, -0.076, -0.042), (0.074, 0.086, 0.064)),
        _oval(p, (0.0, 0.020, -0.046), (0.063, 0.062, 0.058)),
        _beam(p, ((0.0, 0.006, -0.015, 0.060), (0.0, 0.004, 0.045, 0.054))),
    )
    return _carve(0.014, body, p[..., 2] + 0.090)


def _boot_outline(a, z, lift):
    """Point on the boot at height z, at angle a from the toe round the middle of the foot."""
    away = Vector((math.sin(a), -math.cos(a), 0.0))
    return _cast(_boot, (0.0, -0.030, z), away) + away * lift


def _boot_sole(u, v):
    """Lugged sole that follows the round outline of the boot and stands exactly on the ground (Z = -0.10)."""
    ring = round(v * 4)
    if ring == 4:
        return 0.0, -0.030, -0.097
    groove = round(u * 36) % 3 == 2
    z, lift = (
        (-0.080, -0.006),
        (-0.083, 0.004),
        (-0.091, 0.005),
        (-0.0935, -0.004) if groove else (-0.100, 0.001),
    )[ring]
    outline = _boot_outline(math.tau * u, -0.078, lift)
    return outline.x, outline.y, z


def build_rudolf(output_path: str):
    clear_scene()

    # --- Materials matching the real plush Rudolf reference photos ---
    mat_snout_tan = make_material("Rudolf_SnoutFur", (0.58, 0.37, 0.22), roughness=0.86)
    mat_leg_tan = make_material("Rudolf_LegFur", (0.52, 0.32, 0.18), roughness=0.84)
    mat_ear_inner = make_material("Rudolf_EarInner", (0.82, 0.46, 0.42), roughness=0.82)

    # Bright cozy knitted Christmas red coat + Nordic red/green/cream stripes
    mat_coat_red = make_material("Rudolf_CoatRed_Knit", (0.72, 0.06, 0.08), roughness=0.90)
    mat_knit_green = make_material("Rudolf_NordicGreen_Knit", (0.10, 0.32, 0.14), roughness=0.88)
    mat_knit_cream = make_material("Rudolf_NordicCream_Knit", (0.90, 0.88, 0.82), roughness=0.88)
    nordic = [mat_coat_red, mat_knit_green, mat_knit_cream]

    # Thick fluffy snow-white faux fur trim, pom-pom, ankle/wrist cuffs & eye tufts
    mat_white_fur = make_material("Rudolf_WhiteFur", (0.95, 0.96, 0.98), roughness=0.92)

    # Soft dark charcoal-grey felt paddle antlers (signature look from photos!)
    mat_antler_felt = make_material("Rudolf_AntlerCharcoal", (0.12, 0.12, 0.13), roughness=0.94)

    # Plump black plush felt boots, a shade lighter than pure black so their round shape catches the light
    mat_boot_black = make_material("Rudolf_BootBlack", (0.085, 0.080, 0.085), roughness=0.78)

    # The game leaves hoof, brass, eye and nose materials alone: no fur or wool texture on them
    mat_leather = make_material("Rudolf_HoofLeather", (0.075, 0.038, 0.022), roughness=0.42, coat=0.35)
    mat_brass = make_material("Rudolf_Brass", (0.90, 0.62, 0.20), roughness=0.28, metallic=0.90)

    # Glossy cute eyes + embroidered crimson star (*) nose stitch with subtle magical warmth
    mat_eye_white = make_material("Rudolf_EyeWhite", (0.97, 0.97, 0.98), roughness=0.18)
    mat_eye_iris = make_material("Rudolf_EyeIris", (0.36, 0.15, 0.04), roughness=0.12, coat=1.0, coat_roughness=0.04)
    mat_eye_pupil = make_material("Rudolf_EyePupil", (0.02, 0.02, 0.02), roughness=0.06, coat=1.0, coat_roughness=0.04)
    mat_eye_glint = make_material(
        "Rudolf_EyeGlint", (1.0, 1.0, 1.0), roughness=0.30, emission=(1.0, 1.0, 1.0), emission_strength=1.0
    )
    mat_nose_pad = make_material("Rudolf_NosePad", (0.15, 0.062, 0.042), roughness=0.62)
    mat_nose_thread = make_material("Rudolf_NoseThread", (0.42, 0.05, 0.045), roughness=0.70)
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

    # Plush hips under the skirt: the thighs grow out of them, so no gap opens in any pose
    _sculpt("Torso_Hips", mat_leg_tan, torso, (_hips, 0.016))

    # Iconic flared red knitted Christmas coat (bell silhouette!) with Nordic bands above the hem
    _sew(
        "Torso_CoatRed", [mat_coat_red], torso,
        _sheet(lambda u, v: _coat_point(math.tau * u, COAT_HEM + COAT_HEIGHT * v), 56, 22),
        knit=True,
    )
    _sew("Torso_BandCream", [mat_knit_cream], torso, _coat_ring(0.010, 0.036, 0.002, 0.005, 2), knit=True)
    _sew("Torso_BandGreen", [mat_knit_green], torso, _coat_ring(0.044, 0.062, 0.002, 0.005, 2), knit=True)

    # Leather belt, brass buckle and coat buttons
    _sew("Torso_BeltLeather", [mat_leather], torso, _coat_ring(0.148, 0.196, 0.003, 0.011, 4))
    front = _coat_point(0.0, 0.172, 0.019)
    frame = ((0.044, 0.024), (0.029, 0.037), (-0.029, 0.037), (-0.044, 0.024), (-0.044, -0.024), (-0.029, -0.037), (0.029, -0.037), (0.044, -0.024))
    _sew(
        "Torso_Brass", [mat_brass], torso,
        _tube([(x, front.y, front.z + z, 0.0068) for x, z in frame], 6, 24, up=(0.0, 1.0, 0.0), loop=True),
        *(_button(_coat_point(0.0, z, 0.002)) for z in (0.255, 0.325, 0.395)),
    )

    # Thick, genuinely fluffy white faux fur round the flared hem and under the scarf
    hem = [_coat_point(math.tau * i / 30, COAT_HEM) for i in range(30)]
    collar = [Vector((0.168 * math.sin(math.tau * i / 18), -0.148 * math.cos(math.tau * i / 18), 0.452)) for i in range(18)]
    _sculpt(
        "Torso_WhiteFur", mat_white_fur, torso,
        (_puffs(hem, 0.046, seed=1, small=56, k=0.020), 0.016),
        (_puffs(collar, 0.036, seed=2, small=26, k=0.014), 0.014),
    )

    # --- Head (pivot at neck top: glTF Y=1.28 -> local Z=0.56 from Torso) ---
    head = make_empty("Head", (0.0, -0.01, 0.56), parent=torso)

    # SIGNATURE BIG PLUMP ROUNDED CARAMEL-TAN PLUSH SNOUT flowing into cheeks and forehead, with pink-lined ears
    ears = [_ear(side) for side in (-1, 1)]
    _sculpt("Head_SnoutFur", mat_snout_tan, head, (_head, 0.0125), *((field, 0.0115) for field, _ in ears))
    _sew("Head_EarInner", [mat_ear_inner], head, *(lining for _, lining in ears))

    # TWO CUTE CLOSE-SET ROUND EYES right on top of the big snout: white, dark rim, amber iris, pupil and catchlights
    whites, darks, irises, glints, lids, tufts = [], [], [], [], [], []
    for side in (-1, 1):
        center = Vector((side * 0.060, -0.116, 0.256))
        gaze = Vector((side * -0.035, -1.0, 0.0)).normalized()
        whites.append(_dome(center, gaze, 0.0560, 115.0, rows=8))
        darks += [_dome(center, gaze, 0.0568, 40.0), _dome(center, gaze, 0.0588, 21.0)]
        irises.append(_dome(center, gaze, 0.0578, 36.0))
        for dx, dz, reach in ((-0.30, 0.34, 7.5), (0.26, -0.24, 4.0)):
            glints.append(_dome(center, (gaze + Vector((dx, 0.0, dz))).normalized(), 0.0598, reach, cols=10, rows=2))
        lids += [_eyelid(center, 44.0, lower=False), _eyelid(center, 46.0, lower=True)]
        # Fluffy white fur tuft round the outer side of the eye (signature detail from photo 2!)
        for degrees in (60.0, 25.0, -10.0, -45.0):
            b = math.radians(degrees)
            tufts.append(Vector((side * (0.060 + 0.070 * math.cos(b)), -0.085, 0.256 + 0.070 * math.sin(b))))
    _sew("Head_EyeWhite", [mat_eye_white], head, *whites)
    _sew("Head_EyePupil", [mat_eye_pupil], head, *darks)
    _sew("Head_EyeIris", [mat_eye_iris], head, *irises)
    _sew("Head_EyeGlint", [mat_eye_glint], head, *glints)
    _sew("Head_Eyelids", [mat_snout_tan], head, *lids)
    _sculpt("Head_EyeFur", mat_white_fur, head, (_puffs(tufts, 0.027, seed=3, small=24, k=0.012), 0.011))

    # --- Nose: plush cocoa pad with the embroidered bright red star/asterisk (*) right on the front of the snout! ---
    nose = make_empty("Nose", (0.0, -0.318, 0.165), parent=head)
    pad_center, pad_radii, pad_turn = Vector((0.0, -0.343, 0.168)), (0.050, 0.020, 0.036), (-0.37, 0.0, 0.0)
    pad_bend = 6.4  # 1 / (2 * 0.078 m), the roundness of the snout under it
    pad = _egg(pad_center, pad_radii, pad_turn, cols=20, rows=12, taper=0.22, bend=pad_bend)
    _sew("Head_NosePad", [mat_nose_pad], head, pad)
    # 3 crossed crimson stitches bent over the pad. The game makes the first mesh under Nose glow, so only they live there.
    lean = Euler(pad_turn).to_matrix()
    star = []
    for degrees, half in ((0.0, 0.030), (60.0, 0.027), (-60.0, 0.027)):
        knots = []
        for s, r in ((-1.0, 0.0), (-0.72, 0.0078), (0.0, 0.0085), (0.72, 0.0078), (1.0, 0.0)):
            x, z = s * half * math.cos(math.radians(degrees)), s * half * math.sin(math.radians(degrees))
            bulge = pad_radii[1] * math.sqrt(1.0 - (x / pad_radii[0]) ** 2 - (z / pad_radii[2]) ** 2)
            p = pad_center + lean @ Vector((x, pad_bend * (x * x + z * z) - bulge - 0.0015, z)) - nose.location
            knots.append((*p, r))
        star.append(_tube(knots, 7, 8, lean @ Vector((0.0, -1.0, 0.0))))
    _sew("Nose_StarStitch", [mat_nose_stitch], nose, *star)

    # Subtle stitched smile: a seam down from the nose, a dashed grin along the snout and a dimple at each end
    def on_snout(x, z):
        return _cast(_head, (x, -0.10, z), (0.0, -1.0, 0.0)) + Vector((0.0, -0.0022, 0.0))

    dashes = [[(0.0, 0.128 - 0.082 * (n + part) / 3.0) for part in (0.15, 0.5, 0.85)] for n in range(3)]
    for n in range(9):
        xs = [0.2 * (n + part) / 9.0 - 0.1 for part in (0.18, 0.5, 0.82)]
        dashes.append([(x, 0.040 + 0.052 * (x / 0.1) ** 2) for x in xs])
    dashes += [[(side * 0.093, 0.101), (side * 0.100, 0.092), (side * 0.107, 0.083)] for side in (-1, 1)]
    _sew(
        "Head_SmileStitch", [mat_nose_thread], head,
        *(_thread(*(on_snout(x, z) for x, z in dash), 0.0038, (0.0, -1.0, 0.0)) for dash in dashes),
    )

    # --- SIGNATURE DARK CHARCOAL PLUSH FELT PADDLE ANTLERS (wide 3-lobe moose/reindeer style!) ---
    antlers = make_empty("Antlers", (0.0, -0.01, 0.25), parent=head)
    _sculpt("Antlers_Felt", mat_antler_felt, antlers, (_antlers, 0.0125))

    # --- SIGNATURE LONG CURVED RED-GREEN-WHITE STRIPED KNITTED HAT + WHITE POM-POM! ---
    hat = make_empty("Hat", (0.0, 0.01, 0.255), parent=head)

    # Thick ribbed brim, higher over the eyes than at the back of the head
    def brim(u, v):
        a, b = math.tau * v, math.tau * u
        out, up = math.cos(b), math.sin(b)
        rib = 0.80 if out > 0.0 and round(v * 72) % 2 else 1.0
        depth = 0.024 * math.copysign(abs(out) ** 0.7, out) * rib
        height = 0.037 * math.copysign(abs(up) ** 0.8, up)
        return (0.137 + depth) * math.sin(a), 0.0355 - (0.1355 + depth) * math.cos(a), 0.018 + 0.045 * math.cos(a) + height

    _sew("Hat_Brim", [mat_knit_cream], hat, _sheet(brim, 10, 72, loop=True), knit=True)

    # The base leans back and over, and ends in a ball on the HatTip pivot
    hat_base = [
        (0.000, 0.0355, 0.018, 0.130), (0.006, 0.058, 0.085, 0.118), (0.032, 0.078, 0.160, 0.101), (0.078, 0.100, 0.232, 0.086),
        (0.125, 0.119, 0.287, 0.076), (0.160, 0.130, 0.320, 0.070), (0.192, 0.142, 0.340, 0.048), (0.208, 0.148, 0.348, 0.000),
    ]
    ribs = _ribbed_round(28, 0.035)
    _sew("Hat_Stripes", nordic, hat, _tube(hat_base, 28, 24, up=(0.0, 1.0, 0.0), shape=ribs, stripes=STRIPES), knit=True)

    # HatTip child pivot (for bouncy wind & jump animation in TypeScript!): starts in the same ball
    hat_tip = make_empty("HatTip", (0.160, 0.13, 0.32), parent=hat)
    tail_knots = [
        (-0.050, -0.028, -0.022, 0.000), (-0.034, -0.019, -0.014, 0.050), (0.000, 0.000, 0.000, 0.070), (0.085, 0.050, 0.035, 0.056),
        (0.175, 0.090, 0.042, 0.044), (0.265, 0.120, 0.020, 0.033), (0.350, 0.140, -0.020, 0.023), (0.425, 0.150, -0.065, 0.016),
    ]
    _sew("HatTip_Stripes", nordic, hat_tip, _tube(tail_knots, 28, 24, up=(0.0, 1.0, 0.0), shape=ribs, stripes=STRIPES), knit=True)

    # BIG FLUFFY ROUND WHITE POM-POM at the tip of the hat!
    pom = Vector((0.455, 0.155, -0.078))
    golden = math.pi * (3.0 - math.sqrt(5.0))
    tuft_dirs = []
    for i in range(22):
        z = 1.0 - 2.0 * (i + 0.5) / 22
        tuft_dirs.append(Vector((math.sqrt(1.0 - z * z) * math.cos(golden * i), math.sqrt(1.0 - z * z) * math.sin(golden * i), z)))
    pom_fluff = _puffs([pom + d * 0.042 for d in tuft_dirs], 0.030, seed=4, small=34, k=0.012)
    _sculpt("HatTip_PomPom", mat_white_fur, hat_tip, (lambda p: _melt(0.012, _ball(p, pom, 0.048), pom_fluff(p)), 0.0105))

    # --- MATCHING RED-GREEN-WHITE STRIPED KNITTED SCARF WITH WHITE TASSELS! ---
    scarf = make_empty("Scarf", (0.0, -0.005, 0.495), parent=torso)

    # Wound twice round the neck: ribs follow the scarf, and a groove runs between the two turns
    def wrap(u, v):
        a, b = math.tau * v, math.tau * u
        out, up = math.cos(b), math.sin(b)
        rib = 1.0 if round(u * 20) % 2 == 0 else 0.90
        groove = 1.0 - 0.30 * math.exp(-((up / 0.25) ** 2)) * max(0.0, out)
        depth = 0.036 * math.copysign(abs(out) ** 0.8, out) * rib * groove
        height = 0.052 * math.copysign(abs(up) ** 0.9, up) * rib
        return (0.158 + depth) * math.sin(a), -(0.148 + depth) * math.cos(a), height - 0.002 + 0.006 * math.cos(2.0 * a)

    # Knot at the throat and the front end draped over the coat down to the belt
    drape = [
        (-0.078, -0.178, -0.030, 1.0), (-0.086, -0.189, -0.085, 1.0), (-0.093, -0.195, -0.145, 1.0), (-0.098, -0.201, -0.205, 1.0),
        (-0.102, -0.208, -0.265, 1.0), (-0.106, -0.224, -0.325, 1.0),
    ]
    _sew(
        "Scarf_Knit", nordic, scarf,
        _sheet(wrap, 20, 48, loop=True, stripes=STRIPES),
        _egg((-0.078, -0.176, -0.022), (0.050, 0.030, 0.044), cols=20, rows=12),
        _tube(drape, 20, 26, up=(0.0, 1.0, 0.0), caps=True, shape=_ribbed_strip, stripes=STRIPES),
        knit=True,
    )
    _sew("Scarf_Tassels", [mat_white_fur], scarf, *_tassels((-0.106, -0.224, -0.325), (1.0, 0.0, 0.0), (-0.004, -0.010, -0.060)))

    # ScarfTail (trailing behind in the wind, matching red-green-white stripes + white tassels!)
    scarf_tail = make_empty("ScarfTail", (0.10, 0.13, -0.01), parent=scarf)
    trail = [
        (0.000, -0.020, 0.010, 1.0), (0.022, 0.040, -0.018, 1.0), (0.042, 0.110, -0.066, 1.0), (0.052, 0.190, -0.104, 1.0),
        (0.060, 0.270, -0.140, 1.0), (0.070, 0.350, -0.162, 1.0), (0.078, 0.425, -0.190, 1.0),
    ]
    _sew("ScarfTail_Knit", nordic, scarf_tail, _tube(trail, 20, 34, caps=True, shape=_ribbed_strip, stripes=STRIPES), knit=True)
    _sew("ScarfTail_Tassels", [mat_white_fur], scarf_tail, *_tassels((0.078, 0.425, -0.190), (1.0, 0.0, 0.0), (0.008, 0.075, -0.028)))

    # --- Arms (red knitted coat sleeves + fluffy white fur wrist cuffs + caramel plush paws!) ---
    for side in (-1, 1):
        name = "LeftArm" if side < 0 else "RightArm"
        arm = make_empty(name, (side * 0.215, 0.0, 0.41), parent=torso)

        # Red knitted sleeve: its shoulder is a ball round the pivot, so it never opens up when the arm swings
        sleeve = [
            (side * x, y, z, r)
            for x, y, z, r in (
                (-0.012, 0.000, 0.086, 0.000), (-0.010, 0.000, 0.066, 0.052), (-0.004, 0.000, 0.028, 0.081),
                (0.000, 0.000, -0.020, 0.088), (0.020, -0.001, -0.090, 0.081), (0.042, -0.004, -0.170, 0.072),
                (0.061, -0.008, -0.240, 0.070), (0.075, -0.010, -0.305, 0.076), (0.083, -0.011, -0.350, 0.074),
            )
        ]
        _sew(f"{name}_Sleeve", [mat_coat_red], arm, _tube(sleeve, 24, 24, up=(0.0, 1.0, 0.0), shape=_elbow_folds), knit=True)

        # Fluffy white fur wrist cuff
        wrist = [
            Vector((side * 0.084 + 0.054 * math.cos(math.tau * i / 12), -0.011 + 0.054 * math.sin(math.tau * i / 12), -0.356))
            for i in range(12)
        ]
        _sculpt(f"{name}_FurCuff", mat_white_fur, arm, (_puffs(wrist, 0.034, seed=5, small=18, k=0.012), 0.0125))
        # Warm caramel-tan plush paw-hand (just like photo 1!). Name and place are fixed: the game puts props into it.
        _sculpt(f"{name}_Paw", mat_snout_tan, arm, (_paw(side), 0.0105), location=(side * 0.092, -0.02, -0.43))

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
    boot_stitches = [
        _thread(*(_boot_outline(math.tau * (n + part) / 16.0, -0.062, 0.0012) for part in (0.22, 0.5, 0.78)), 0.0042, (0.0, 0.0, 1.0))
        for n in range(16)
    ]
    for side in (-1, 1):
        side_name = "Left" if side < 0 else "Right"
        name = f"{side_name}Leg"
        leg = make_empty(name, (side * 0.145, 0.0, -0.04), parent=torso)
        _sculpt(f"{name}_Thigh", mat_leg_tan, leg, (_thigh, 0.014))

        # Knee joint child -> Shin + Fluffy white fur ankle cuff!
        knee = make_empty(f"{side_name}Knee", (0.0, 0.0, -0.30), parent=leg)
        _sculpt(f"{name}_Shin", mat_leg_tan, knee, (_shin, 0.014))
        # Signature fluffy white faux-fur boot cuff (just like photo 1!)
        ankle = [Vector((0.060 * math.cos(math.tau * i / 12), 0.060 * math.sin(math.tau * i / 12), -0.222)) for i in range(12)]
        _sculpt(f"{name}_AnkleFur", mat_white_fur, knee, (_puffs(ankle, 0.035, seed=6, small=20, k=0.012), 0.0125))

        # Foot/Ankle joint child -> plump round felt boot resting cleanly at world Z = 0.0!
        foot = make_empty(f"{side_name}Foot", (0.0, 0.0, -0.28), parent=knee)
        _sculpt(f"{name}_BootBlack", mat_boot_black, foot, (_boot, 0.0115))
        _sew(f"{name}_BootSole", [mat_leather], foot, _sheet(_boot_sole, 36, 4))
        _sew(f"{name}_BootStitch", [mat_knit_cream], foot, *boot_stitches)

    # --- Cute small dark fluffy tail peeking out from under the red coat ---
    tail = make_empty("Tail", (0.0, 0.28, 0.02), parent=torso)
    tail_puffs = [Vector((0.0, 0.012, 0.000)), Vector((0.0, 0.046, 0.008)), Vector((0.0, 0.080, 0.022))]
    _sculpt("Tail_Fluff", mat_antler_felt, tail, (_puffs(tail_puffs, 0.046, seed=7, small=18, k=0.016), 0.012))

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

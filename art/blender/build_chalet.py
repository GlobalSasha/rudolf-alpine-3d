"""The Alpine lounge. All layout dimensions are in metres, in the game's Y-up space."""

import math
import random

import bpy
import bmesh
from mathutils import Vector

from common import (
    clear_scene, gltf_pos, make_material, make_empty, create_ellipsoid,
    create_rounded_box, create_tapered_cylinder, export_glb,
)

PI = math.pi
TAU = math.tau


def group(name, parent, pos=(0, 0, 0)):
    return make_empty(name, gltf_pos(*pos), parent=parent)


def box(parent, name, pos, size, mat, bevel=.012, rot=(0, 0, 0), soft=False):
    x, y, z = size
    return create_rounded_box(name, (x, z, y), gltf_pos(*pos), rot, bevel,
                              4 if soft else 2, mat, parent, smooth=soft, subsurf=int(soft))


def oval(parent, name, pos, radii, mat, rot=(0, 0, 0), n=16):
    x, y, z = radii
    return create_ellipsoid(name, (x, z, y), gltf_pos(*pos), rot, mat, parent, n, n // 2, 0)


def cylinder(parent, name, pos, r, h, mat, rot=(0, 0, 0), bevel=0, n=24):
    return create_tapered_cylinder(name, r, r, h, gltf_pos(*pos), rot, segments=n,
                                   bevel=bevel, mat=mat, parent=parent, smooth=False)


def rod(parent, name, a, b, r, mat, n=10):
    v = Vector(gltf_pos(*b)) - Vector(gltf_pos(*a))
    rot = Vector((0, 0, 1)).rotation_difference(v.normalized()).to_euler()
    return cylinder(parent, name, (Vector(a) + Vector(b)) / 2, r, v.length, mat, rot, n=n)


def surface(parent, name, verts, faces, mat, smooth=False):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([gltf_pos(*v) for v in verts], [], faces)
    mesh.update()
    mesh.materials.append(mat)
    if smooth:
        mesh.polygons.foreach_set('use_smooth', [True] * len(faces))
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = parent
    return obj


def lathe(parent, name, profile, mat, n=48):
    """Turn a radial section, including the lip and inside of hollow ceramics."""
    verts = [(r * math.cos(i * TAU / n), y, r * math.sin(i * TAU / n))
             for r, y in profile for i in range(n)]
    faces = []
    for j in range(len(profile) - 1):
        for i in range(n):
            a, b = j * n + i, j * n + (i + 1) % n
            faces.append((a, a + n, b + n, b))
    return surface(parent, name, verts, faces, mat, True)


def batch(parent, prefix):
    """Bake repeated static details by material, keeping gameplay nodes independent."""
    deps = bpy.context.evaluated_depsgraph_get()
    batches = {}
    for child in parent.children:
        if child.type == 'MESH' and child.name.startswith(prefix):
            batches.setdefault(child.data.materials[0], []).append(child)
    for mat, parts in batches.items():
        bm = bmesh.new()
        for obj in parts:
            part = obj.evaluated_get(deps)
            mesh = part.to_mesh()
            mesh.transform(obj.matrix_local)
            bm.from_mesh(mesh)
            part.to_mesh_clear()
        data = bpy.data.meshes.new(prefix + mat.name)
        bm.to_mesh(data)
        bm.free()
        data.materials.append(mat)
        merged = bpy.data.objects.new(data.name, data)
        bpy.context.scene.collection.objects.link(merged)
        merged.parent = parent
        for obj in parts:
            bpy.data.objects.remove(obj, do_unlink=True)


def architecture(root, oak, timber, iron, glow, rng):
    room = group("OakShell", root)
    floor = group("ChaletFloor", root)
    ash = [make_material(f"Smoked_Oak_{i}", (v, v * .94, v * .96), .54)
           for i, v in enumerate([.088, .108, .125, .096])]
    box(floor, "Underlay", (0, -.085, 0), (15.2, .09, 13.2), iron, 0)
    for i in range(52):
        offset = (i * 1.21) % 3
        cuts = [-7.5, -6.5 + offset, -2.6 + offset, 1.3 + offset, 7.5]
        for a, b in zip(cuts, cuts[1:]):
            box(floor, "Board", ((a+b)/2, -.021, i*.25-6.375),
                (b-a-.003, .042, .247), rng.choice(ash), .003)
    batch(floor, "Board")

    logs = [oak, timber, make_material("Timber_Honey", (.39, .212, .106), .76)]
    # Front facade window openings at x = ±4.6 (|x| in [3.84, 5.36]), y in [1.28, 2.56]
    win_in_x, win_out_x = 3.84, 5.36
    win_y0, win_y1 = 1.28, 2.56
    for i in range(22):
        h = 5.4/22
        y = (i+.5)*h
        in_win_y = (y + h * 0.5 > win_y0 + 0.01) and (y - h * 0.5 < win_y1 - 0.01)
        for side in (-1, 1):
            box(room, "Cladding", (side*7.5,y,0), (.24,h,13.2), rng.choice(logs), .018)
            if in_win_y:
                # Split front cladding log cleanly around the see-through window opening
                inner_w = win_in_x - 0.93
                outer_w = 7.50 - win_out_x
                box(room, "Cladding", (side*(0.93 + inner_w*0.5), y, -6.5), (inner_w, h, .24), rng.choice(logs), .017)
                box(room, "Cladding", (side*(win_out_x + outer_w*0.5), y, -6.5), (outer_w, h, .24), rng.choice(logs), .017)
            else:
                box(room, "Cladding", (side*4.215,y,-6.5), (6.57,h,.24), rng.choice(logs), .017)
            box(room, "Cladding", (side*6.95,y,6.5), (1.1,h,.24), rng.choice(logs), .017)
        if i >= 10:
            box(room, "Cladding", (0,y,-6.5), (1.86,h,.24), oak, .012)
    batch(room, "Cladding")

    # Recessed dark-timber casings & sills for the two real see-through front facade windows
    win_cx, win_cy = 4.6, 1.92
    win_w, win_h = win_out_x - win_in_x, win_y1 - win_y0
    for side in (-1, 1):
        wx = side * win_cx
        box(room, "FrontWindow_Sill", (wx, win_y0 - 0.04, -6.52), (win_w + 0.26, 0.10, 0.42), timber, .014)
        box(room, "FrontWindow_Head", (wx, win_y1 + 0.05, -6.50), (win_w + 0.24, 0.11, 0.34), timber, .014)
        box(room, "FrontWindow_JambL", (wx - win_w*0.5 - 0.05, win_cy, -6.50), (0.11, win_h + 0.14, 0.34), timber, .014)
        box(room, "FrontWindow_JambR", (wx + win_w*0.5 + 0.05, win_cy, -6.50), (0.11, win_h + 0.14, 0.34), timber, .014)
        box(room, "FrontWindow_MulV", (wx, win_cy, -6.50), (0.055, win_h, 0.12), timber, .008)
        box(room, "FrontWindow_MulH", (wx, win_cy, -6.50), (win_w, 0.055, 0.12), timber, .008)

    # Closed gables supporting a 2.4 m rise over each 7.5 m half-span.
    def gable(name, points, z):
        vs = [(x,y,z+d) for d in (-.12,.12) for x,y in points]
        surface(room, name, vs, [(2,1,0),(3,4,5),(0,1,4,3),(1,2,5,4),(2,0,3,5)], timber)

    gable("FrontGable", [(-7.5,5.4),(7.5,5.4),(0,7.8)], -6.5)
    gable("WestReturn", [(-7.5,5.4),(-6.4,5.4),(-6.4,5.752)], 6.5)
    gable("EastReturn", [(6.4,5.4),(7.5,5.4),(6.4,5.752)], 6.5)
    snow = make_material("Roof_Snow", (.91,.954,1), .83)
    pitch = math.atan(.32)
    box(room, "Timber_Ridge", (0,7.59,0), (.36,.42,14.8), timber, .027)
    for s in (-1,1):
        rot = (0,s*pitch,0)
        box(room, "Roof_Deck", (s*4.1,6.586,0), (8.64,.18,14.8), timber, .01, rot)
        box(room, "SnowCap", (s*4.13,6.81,0), (8.79,.29,14.96), snow, .105, rot)
        box(room, "Eave_Timber", (s*7.36,5.28,0), (.26,.34,14.74), timber, .025)
        for i in range(32):
            x = (i+.5)*.255
            box(room, "Decking", (s*x,7.78-.32*x,0), (.266,.064,14.76), rng.choice(logs), .005, rot)
        for i in range(-7,8):
            z = i*1.01
            box(room, f"Rafter_{s}_{i}", (s*4.06,6.30,z), (8.53,.28,.195), oak, .018, rot)
            if i%2:
                for x in (1.48,4.62):
                    y = 7.444-.32*x
                    cylinder(room, "Spot", (s*x,y,z), .072,.032,iron,rot)
                    cylinder(room, "Spot", (s*(x-.007),y-.02,z), .045,.012,glow,rot)
    for prefix in ("Decking","Spot","Rafter_"):
        batch(room, prefix)

    glass = make_material("Window_Glass", (.78,.9,1), .13, alpha=.08)
    box(room, "Window_Sill", (0,.09,6.5), (12.9,.18,.32), timber, .018)
    box(room, "Window_Header", (0,3.55,6.5), (12.9,.095,.16), timber)
    for i in range(-4,5):
        h = 7.8-.32*abs(i*1.6)
        box(room, "Window_Mullion", (i*1.6,h/2,6.5), (.08 if abs(i)<4 else .18,h,.19), timber)
    surface(room, "Window_Glass", [(-6.4,.18,6.5),(-6.4,5.752,6.5),(0,7.8,6.5),
                                    (6.4,5.752,6.5),(6.4,.18,6.5)], [(0,1,2,3,4)], glass)
    linen = make_material("Linen_Curtain", (.51,.413,.334), .93)
    for s in (-1,1):
        rod(room, "CurtainRail", (s*5.42,5.29,6.18), (s*6.95,5.29,6.18), .026, iron)
        verts, faces = [], []
        for j in range(19):
            v = j/18
            for i in range(97):
                u = i/96
                wave = 14*PI*u + .13*math.sin(v*6+u*8)
                verts.append((s*(6.91-u*(1.41-.19*v+.045*math.cos(5*v))),
                              .024+5.25*v+.017*math.cos(wave)*(1-v)**8,
                              6.18+.104*math.sin(wave)+.025*math.cos(2*wave)))
                if i and j:
                    k = j*97+i
                    faces.append((k-98,k-97,k,k-1))
        surface(room, "Linen_Drape", verts, faces, linen, True)

    porch = group("Porch", root)
    box(porch, "PorchDeck", (0,-.093,-7.68), (5,.18,2.26), timber)
    for i in range(12):
        box(porch, "PorchBoard", (0,-.012,-6.635-i*.187), (5,.024,.183), oak, .004)
    for s in (-1,1):
        box(porch, "PorchPost", (s*2.23,1.43,-8.44), (.21,2.86,.21), timber)
        box(porch, "PorchBeam", (s*2.23,2.88,-7.62), (.23,.23,2.36), oak)
    box(porch, "PorchLintel", (0,2.86,-8.45), (5.24,.24,.22), timber)
    for name,y,mat in [("Canopy",3.17,timber),("Canopy_Snow",3.34,snow)]:
        box(porch, name, (0,y,-7.79), (5.53,.19,2.65), mat, .054, (-.16,0,0))


def gallery(root, oak, timber, iron, glow, rng):
    deck = group("SecondFloor", root, (0,3.55,0))
    glass = make_material("MezzanineGlass", (.72,.88,.94), .09, alpha=.14)
    # The rear strip is the landing. No slab, beam or guard crosses the stairwell.
    for x0,x1,z0,z1 in [(-7.3,7.3,-6.3,-4.6), (-7.3,5.35,-4.6,-2.5),
                        (6.85,7.3,-4.6,-2.5), (-7.3,-4.1,-2.5,3.6)]:
        box(deck, "OakDeck", ((x0+x1)/2,-.12,(z0+z1)/2), (x1-x0,.24,z1-z0), oak, .008)
    for i,(x,z) in enumerate([(-4.23,-2.65), (3.98,-2.65), (-4.23,3.39), (-7.15,3.39)]):
        box(deck, f"GalleryPost_{i}", (x,-1.89,z), (.24,3.32,.24), timber, .016)
    box(deck, "Crossbeam", (-.975,-.385,-2.65), (12.65,.31,.29), timber)
    box(deck, "WingBeam", (-4.24,-.385,.55), (.28,.31,6.1), timber)
    box(deck, "EndBeam", (-5.7,-.385,3.44), (3.2,.31,.28), timber)
    box(deck, "LandingBeam", (6.1,-.38,-4.75), (2.4,.28,.26), timber)

    rail = group("MezzanineGlass", deck)
    for x,z,dx,dz in [(-4.1,-2.5,9.45,0), (-4.1,-2.5,0,6.1), (-7.3,3.6,3.2,0),
                      (5.35,-4.6,0,2.1), (6.85,-4.6,0,2.1), (6.85,-2.5,.45,0)]:
        count = math.ceil((dx+dz)/1.44)
        for i in range(count+1):
            box(rail, "RailPost", (x+dx*i/count,.515,z+dz*i/count), (.033,1.03,.033), iron, .004)
            if i<count:
                box(rail, "RailPane", (x+dx*(i+.5)/count,.53,z+dz*(i+.5)/count),
                    (dx/count-.034 if dx else .016,.94,dz/count-.034 if dz else .016), glass, .003)
        box(rail, "OakCap", (x+dx/2,1.055,z+dz/2), (dx+.075,.065,dz+.075), oak, .018)
        box(rail, "GlowStrip", (x+dx/2,-.048,z+dz/2), (dx+.036,.018,dz+.036), glow, .004)
    for prefix in ("RailPost","RailPane","OakCap","GlowStrip"):
        batch(rail, prefix)

    # ChaletWorld.STAIRS: X 5.35..6.85, (Z,Y) = (-0.8,0) -> (-4.6,3.55).
    stairs = group("ChaletStairs", root, (6.1,0,-.8))
    rise, run = 3.55/16, 3.8/16
    for i in range(16):
        box(stairs, f"OakTread_{i:02}", (0,(i+1)*rise-.059,-(i+.5)*run),
            (1.5,.118,run+.026), oak, .018)
    angle = math.atan2(3.55,3.8)
    length = math.hypot(3.55,3.8)
    for s in (-1,1):
        x = s*.75
        box(stairs, "Stringer", (s*.52,1.68,-1.9), (.09,.16,length), iron, .01, (angle,0,0))
        box(stairs, "StairHandrail", (x,2.83,-1.9), (.078,.07,length), oak, .019, (angle,0,0))
        for i in range(5):
            y,z = i*rise*4,-i*run*4
            box(stairs, "StairPost", (x,y+.52,z), (.036,1.04,.036), iron, .004)
            if i<4:
                # A parallelogram keeps the ends vertical against the steel posts.
                surface(stairs, "StairGlass", [(x,y+h+rise*t,z-run*t) for t,h in
                        [(0,.18),(4,.18),(4,1.015),(0,1.015)]], [(0,1,2,3)], glass)

    chair = group("ReadingChair", deck, (-5.77,0,1.96))
    chair.rotation_euler.z = -.48
    armchair(chair, timber, make_material("Fabric_Cognac", (.47,.196,.075), .88))
    lamp = group("ReadingLamp", deck, (-6.62,0,2.49))
    cylinder(lamp, "LampFoot", (0,.025,0), .22,.05,iron)
    cylinder(lamp, "LampStem", (0,.72,0), .017,1.44,iron)
    create_tapered_cylinder("LampShade", .28,.18,.34,gltf_pos(0,1.48,0),mat=glow,parent=lamp)
    shelf = group("Bookshelf", deck, (-7.05,0,-.68))
    bindings = [timber,iron,make_material("Book_Sage", (.12,.22,.17)),
                make_material("Book_Clay", (.43,.13,.06)),make_material("Book_Sand", (.68,.55,.37))]
    for s in (-1,1):
        box(shelf, "OakUpright", (0,.815,s*1.05), (.41,1.63,.068), timber)
    for j in range(5):
        box(shelf, "OakShelf", (0,.04+j*.39,0), (.405,.058,2.1), oak)
        if j<4:
            for i in range(23):
                if (i+j*5)%13>9:
                    continue
                h = rng.uniform(.21,.335)
                box(shelf, "Volume", (.04,.069+j*.39+h/2,-.95+i*.085), (.253,h,.078), rng.choice(bindings), .004)
    batch(shelf, "Volume")


def armchair(chair, timber, fabric):
    cylinder(chair, "Swivel", (0,.11,0), .35,.22,timber)
    box(chair, "Seat", (0,.33,0), (.95,.28,.9), fabric,.12,soft=True)
    box(chair, "Back", (0,.59,.35), (.96,.69,.24), fabric,.115,(-.14,0,0),True)
    for s in (-1,1):
        box(chair, "Arm", (s*.417,.485,0), (.177,.38,.84), fabric,.085,soft=True)


def fireplace(root, iron, rng):
    fp = group("Fireplace", root, (-2.85, 0, 1.15))
    slate = make_material("Slate_Monolith", (.051, .043, .042), .54, .12)
    stone = make_material("Granite_Bench", (.091, .086, .09), .43, .14)
    glass = make_material("Firebox_Glass", (1, .93, .8), .08, alpha=.085)
    coal = make_material("Glowing_Ember", (.6,.048,.002), .8, emission=(1,.086,.004), emission_strength=3)
    box(fp, "Recess", (0,.055,0), (1.09,.11,3.37), iron)
    box(fp, "GraniteBench", (0,.225,0), (1.25,.27,3.6), stone, .014)
    # Tiny contrasting mineral inclusions on the polished top and cut edges.
    for i, tint in enumerate([(.24,.22,.21), (.032,.03,.032), (.43,.4,.36)]):
        verts, faces = [], []
        for j in range(1250):
            x, z = rng.uniform(-.605,.605), rng.uniform(-1.78,1.78)
            y = rng.uniform(.09,.32)
            r = rng.uniform(.001,.006)
            k = len(verts)
            for a,b in [(-r,0), (r,.5*r), (.25*r,-1.3*r)]:
                if j < 800:
                    verts.append((x+a,.3603,z+b))
                elif j < 1130:
                    verts.append((.6253,y+b,z+a))
                else:
                    verts.append((x+a,y+b,-1.8003))
            faces.append((k,k+1,k+2))
        surface(fp, f"Fleck_{i}", verts, faces, make_material(f"Mica_{i}", tint, .38))

    # The upper edge follows the underside of the roof.
    verts = [(x, y, z) for x in (-.575,.575) for z in (-.775,.775)
             for y in (1.62, 7.84-.32*(2.85-x))]
    hood = surface(fp, "Suspended_Hood", verts,
                   [(0,4,6,2),(1,3,7,5),(0,2,3,1),(4,5,7,6),(0,1,5,4),(2,6,7,3)], slate)
    bevel = hood.modifiers.new("Soft edge", 'BEVEL')
    bevel.width, bevel.segments = .012, 3
    box(fp, "Flue_Lip", (0,1.632,0), (1.16,.035,1.56), iron, .004)
    box(fp, "Fireback", (-.542,1,0), (.052,1.24,1.49), iron)
    box(fp, "Iron_Tray", (0,.37,0), (1.14,.02,1.54), iron)
    for s in (-1,1):
        box(fp, "Firebox_Glass_End", (0,1,s*.747), (1.1,1.24,.005), glass, 0)
        box(fp, "Iron_Corner", (.55,1,s*.747), (.016,1.24,.016), iron, .002)
    box(fp, "Firebox_Glass_Front", (.55,1,0), (.005,1.24,1.494), glass, 0)
    embers = group("FireplaceEmbers", fp, (0,.398,0))
    bark = make_material("Charred", (.047,.018,.009), .92)
    for i in range(66):
        oval(embers, "Coals", (rng.uniform(-.28,.28), rng.uniform(-.005,.018), rng.uniform(-.52,.52)),
             (.054,.029,.045), coal if i%3 else bark, n=8)
    for j in range(5):
        x = (j%3-1)*.178 + (.085 if j>2 else 0)
        y = .09 + .135*(j//3)
        rod(embers, "Log", (x-.052,y,-.44+j*.021), (x+.052,y+.025,.41-j*.017), .085, bark)
    batch(embers, "Coals")


def wall_art(root, iron):
    art = group("BrassWallArt", root)
    plaster = make_material("Plaster_Wall", (.48,.355,.258), .95)
    brass = make_material("Brass_Disc", (.62,.323,.119), .38, .72)
    halo = make_material("Glow_Halo", (1,.74,.43), .8, emission=(1,.64,.31), emission_strength=3.1)
    box(art, "Plaster", (7.365,2.7,0), (.09,5.4,12.88), plaster)
    box(art, "Skirting", (7.295,.06,0), (.05,.12,12.88), iron)
    # Staggered columns swell and taper into a wave. The runtime softens the light at the rim.
    counts = [1,2,3,4,4,3,2,3,4,5,5,4,4,3,1]
    for i, count in enumerate(counts):
        z = 1.65+(i-7)*.418
        r = .133 + .046*(.5+.5*math.sin(1.37*i)) + .007*(i%2)
        for j in range(count):
            y = 2.45+.127*math.sin(1.11*i+.2)+(j-(count-1)/2)*.416
            radius = min(.181, r+.009*math.cos(j*2.7+i))
            cylinder(art, f"Disc_{i}_{j}", (7.25-.012*(j%3),y,z), radius, .033,
                     brass, (0,PI/2,0), .006, 40)
            cylinder(art, f"Halo_{i}_{j}", (7.303,y,z), radius*1.14, .008,
                     halo, (0,PI/2,0), n=40)
    batch(art, "Disc_")


def pillow(sofa, z, side, offset, tilt, turn, mat):
    """Two puffed fabric panels that taper to a common, gently rippled seam."""
    verts, faces = [], []
    n = 16
    for face in (-1, 1):
        for i in range(n+1):
            u = 2*i/n-1
            for j in range(n+1):
                v = 2*j/n-1
                bulge = ((1-u*u)*(1-v*v))**.45
                crease = .014 * math.sin(9*u+3*v) * (1-bulge)
                x = face*.141*bulge + crease
                y = .5*side*u*(.944+.056*v*v)
                depth = .5*side*v*(.945+.055*u*u)
                y, depth = y*math.cos(tilt)-depth*math.sin(tilt), y*math.sin(tilt)+depth*math.cos(tilt)
                x, y = x*math.cos(.31)+y*math.sin(.31), y*math.cos(.31)-x*math.sin(.31)
                verts.append((offset+x*math.cos(turn)+depth*math.sin(turn), .786+y,
                              z+depth*math.cos(turn)-x*math.sin(turn)))
                if i and j:
                    k = len(verts)-1
                    quad = (k-n-2, k-1, k, k-n-1)
                    faces.append(quad if face>0 else quad[::-1])
    surface(sofa, "ThrowPillow", verts, faces, mat, True)


def textiles(root, timber, rng):
    rug = group("WovenRug", root, (1.065,0,1.81))
    rug.scale = (1.29,1.19,1)
    cream = make_material("Rug_Ecru", (.84,.735,.585), .98)
    taupe = make_material("Rug_Taupe", (.42,.322,.24), .98)
    box(rug, "Rug_Pile", (0,.017,0), (4.55,.034,4.14), cream, .015)
    for s in (-1,1):
        for d, w in [(.09,.025),(.15,.013),(.23,.044)]:
            box(rug, "Weft", (s*(2.275-d),.034,0), (w,.002,4.14-2*d), taupe, 0)
            box(rug, "Weft", (0,.034,s*(2.07-d)), (4.55-2*d,.002,w), taupe, 0)
        for i in range(124):
            box(rug, "Weft", (i*.036-2.214,.014,s*2.108), (.015,.012,rng.uniform(.09,.15)), cream, 0)
    for i in range(-4,5):
        for j in range(-3,4):
            for s in (-1,1):
                for t in (-1,1):
                    box(rug, "Weft", (i*.438+s*.092,.0344,j*.489+t*.104),
                        (.26,.001,.012 if i%2 else .022), taupe, 0, (0,0,-s*t*.84))
    batch(rug, "Weft")

    sofas = group("AlpineSofa", root)
    fabric = make_material("Fabric_Sofa", (.405,.322,.292), .92)
    piping = make_material("Fabric_Welt", (.24,.178,.15), .97)
    pillows = [make_material("Fabric_Ivory", (.86,.77,.624), .97),
               make_material("Fabric_Charcoal", (.108,.078,.073), .94),
               make_material("Fabric_Mink", (.32,.244,.212), .98)]
    for name, pos, width, depth in [("SofaMain",(4.25,0,2.2),4.8,1.7),
                                     ("SofaAccent",(1.4,0,-1.2),4.4,1.4)]:
        seats = 4
        sofa = group(name, sofas, pos)
        sofa.scale = (depth/1.30,1,1)
        if name == "SofaAccent":
            sofa.rotation_euler.z = PI/2
        box(sofa, "RecessedBase", (0,.113,0), (1.05,.17,width-.16), timber)
        box(sofa, "Upholstery", (0,.254,0), (1.29,.21,width), fabric, .065, soft=True)
        box(sofa, "Back", (.505,.597,0), (.272,.727,width-.035), fabric, .079, soft=True)
        for s in (-1,1):
            box(sofa, "Bolster", (-.02,.479,s*(width/2-.104)), (1.24,.496,.213),
                fabric, .065, soft=True)
        span = (width-.39)/seats
        for i in range(seats):
            z = (i+.5-seats*.5)*span
            box(sofa, "Seat", (-.141,.435,z), (1.022,.225,span-.007), fabric, .071, soft=True)
            box(sofa, "Welt", (-.648,.443,z), (.012,.014,span-.096), piping, .005)
            box(sofa, "BackCushion", (.266,.805,z), (.303,.676,span+.007),
                fabric, .11, (0,.167,0), True)
        for i, z in enumerate([-1.78,-1.43,.11,.54,1.33,1.74]):
            side = .476 if i%2 else .537
            tilt = rng.uniform(-.26,.26)
            pillow(sofa, z, side, -.12 if i%2 else .016, tilt, rng.uniform(-.22,.22), pillows[i%3])
        batch(sofa, "ThrowPillow")
    for i,(x,turn) in enumerate([(-1.48,-.38),(2.39,.38)]):
        chair = group(f"SwivelChair_{i}", root, (x,0,4.51))
        chair.rotation_euler.z = turn
        armchair(chair, timber, pillows[2])


def coffee_table(root, oak, timber, iron, brass, glow):
    table = group("CoffeeTable", root, (1.05, 0, 1.75))
    box(table, "Oak_Plinth", (0,.188,0), (1.06,.31,2.35), timber)
    box(table, "Oak_Slab", (0,.39,0), (1.35,.10,2.7), oak, .018)
    ceramic = make_material("Ceramic_Onyx", (.039,.046,.048), .22, coat=.36)
    porcelain = make_material("Cocoa_Ceramic", (.77,.655,.48), .24, coat=.26)
    mug = group("CocoaMug", table, (0,.44,-.90))
    lathe(mug, "Ceramic_Cup", [(.001,0),(.066,0),(.08,.02),(.087,.15),(.084,.157),
                               (.078,.157),(.074,.141),(.061,.01),(.001,.01)], porcelain)
    def handle(t):
        return (.078+.062*math.sin(PI*t),.082+.052*math.cos(PI*t),0)

    for i in range(14):
        rod(mug, "Cocoa_Handle", handle(i/14), handle((i+1)/14), .012, porcelain)
    batch(mug, "Cocoa_Handle")
    cylinder(mug, "Cocoa", (0,.14,0), .075,.006, make_material("Cocoa_Dark", (.135,.046,.012), .19))
    for x,z in [(-.03,.024),(.014,.02),(.025,-.03)]:
        cylinder(mug, "Marshmallow", (x,.147,z), .019,.026, porcelain, (.15,.19,0), .005)

    stripe = make_material("Candy_Red", (.82,.016,.018), .28)
    def straw(t):
        return (-.018-.067*t,.118+.26*t,-.029-.017*t)

    for i in range(16):
        rod(mug, "StrawStripe", straw(i/16), straw((i+1)/16), .009, stripe if i%2 else porcelain, 12)
    batch(mug, "StrawStripe")
    bowl = group("TangerineBowl", table, (0,.44,.7))
    lathe(bowl, "Ceramic_Bowl", [(.001,0),(.105,0),(.12,.014),(.165,.038),(.209,.077),
                                 (.23,.122),(.228,.133),(.218,.134),(.197,.092),(.159,.056),
                                 (.104,.031),(.001,.031)], ceramic)
    lathe(bowl, "Brass_Rim", [(.229,.12),(.231,.127),(.229,.132)], brass)
    orange = make_material("Tangerine_Orange", (1,.184,.004), .32, coat=.21,
                           emission=(1,.15,.001), emission_strength=.105)
    leaf = make_material("Tangerine_Leaf", (.068,.385,.026), .47)
    stem = make_material("Dimple", (.087,.045,.009), .8)
    for i in range(10):
        angle = TAU*i/6 if i<6 else TAU*(i-7)/3+PI/6
        radius, height = (.129,.124) if i<6 else ((0,.104) if i==6 else (.072,.205))
        fruit = oval(bowl, f"Tangerine_{i}", (radius*math.cos(angle),height,radius*math.sin(angle)),
                     (.062,.054,.062), orange, (.18*math.cos(angle),.19*math.sin(angle),angle), 24)
        oval(fruit, "Stem", (0,.052,0), (.009,.004,.009), stem, n=10)
        if i in (0,2,4,7,9):
            oval(fruit, "Leaf", (.029,.061,.003), (.035,.005,.014), leaf, (.28,-.25,.25))

    pages = make_material("Pages", (.8,.716,.579), .9)
    for i, binding in enumerate([iron,make_material("Binding_Oxblood", (.215,.035,.021), .65)]):
        book = group("ArtBook", table, (.173,.44+i*.043,-.102))
        book.rotation_euler.z = -.095 + i*.27
        box(book, "Pages", (0,.021,0), (.286,.032,.346), pages, .002)
        for h in (.003,.04):
            box(book, "Binding", (0,h,0), (.3,.006,.36), binding, .002)
        box(book, "Spine", (.147,.021,0), (.008,.04,.36), binding, .003)
        box(book, "Foil", (0,.044,-.035), (.14,.001,.04), brass, 0)
    votive = make_material("Votive_Glass", (1,.76,.44), .16, alpha=.26)
    for i in range(2):
        candle = group("Votive", table, (-.264+i*.134,.44,.037+i*.113))
        h = .109 + .034*i
        cylinder(candle, "Glass", (0,h/2,0), .061,h,votive)
        cylinder(candle, "Wax", (0,.033,0), .053,.066,porcelain)
        oval(candle, "Glow", (0,.094,0), (.013,.028,.013), glow)


def dining(root, oak, timber, iron, brass, glow, rng):
    nook = group("DiningNook", root, (-5.6,0,.4))
    table = group("DiningTable", nook)
    box(table, "DiningTop", (0,.75,0), (1.04,.086,3.04), oak, .021)
    for s in (-1,1):
        box(table, "Leg", (0,.355,s*1.07), (.75,.71,.12), timber)
        for i,z in enumerate([-.97,0,.97]):
            chair = group(f"DiningChair_{s}_{i}", nook, (s*.79,0,z))
            for x in (-.188,.188):
                for d in (-.19,.19):
                    box(chair, "Leg", (x,.22,d), (.044,.44,.044), iron)
            box(chair, "Seat", (0,.467,0), (.499,.105,.48), timber, .039, soft=True)
            box(chair, "Back", (s*.204,.692,0), (.096,.525,.49), timber, .038, (0,s*.11,0), True)
            cylinder(table, "Ceramic_Plate", (s*.309,.805,z), .166,.025,iron,bevel=.009)
    lamp = group("Chandelier", nook)
    crystal = make_material("Crystal_Glass", (1,.94,.82), .08, .08, alpha=.52)
    box(lamp, "Brass_Rail", (0,2.63,0), (.105,.039,2.48), brass)
    for z in (-1.09,1.09):
        rod(lamp, "Pendant", (0,2.63,z), (0,3.31,z), .012,iron)
    for i in range(35):
        z, x, h = -1.16+i*.068, rng.uniform(-.165,.165), rng.uniform(2.02,2.39)
        rod(lamp, "Pendant", (0,2.63,z), (x,h+.094,z), .006, brass)
        cylinder(lamp, "Pendant", (x,h+.088,z), .025,.102,brass)
        oval(lamp, "Pendant", (x,h,z), (.032,.081,.032), glow)
        cylinder(lamp, "Pendant", (x,h-.02,z), .064,.24,crystal,n=6)
    batch(lamp, "Pendant")


def christmas_tree(root, timber, pine, red, brass, glow, rng):
    tree = group("ChristmasTree", root, (-5.6,0,4.8))
    tree.scale = (1.30,1.30,4.6/3.128)
    cylinder(tree, "Trunk", (0,1.4,0), .092,2.8,timber)
    for j in range(8):
        y, radius = .32+.305*j, .82-.082*j
        # Irregular scalloped boughs, with darker undersides and glints between the tips.
        verts, faces = [], []
        for k, scale in enumerate((.05,1,.75,.49,.09)):
            for i in range(64):
                a = i*TAU/64+j*.41
                r = radius*scale*(1+.085*math.cos(16*a)+rng.uniform(-.046,.046))
                h = y+(.14,0,.197,.32,.53)[k]+.038*math.sin(16*a)+rng.uniform(-.026,.026)
                verts.append((r*math.cos(a),h,r*math.sin(a)))
                if k:
                    p, q = k*64+i, k*64+(i+1)%64
                    faces.append((p-64,p,q,q-64))
        surface(tree, "Foliage", verts, faces, pine, True)
        for i in range(24-j*2):
            a = i*TAU/(24-j*2)+j*.34
            r = radius*.924
            mat = glow if i%2 else (red if i%4 else brass)
            b = .022 if i%2 else .049
            oval(tree, "Bauble", (r*math.cos(a),y+.092+.045*math.sin(a*3),r*math.sin(a)), (b,b,b), mat, n=12)
    batch(tree, "Foliage")
    batch(tree, "Bauble")
    verts = [(0,2.97,0)]
    for i in range(10):
        r = .158 if i%2==0 else .069
        verts.append((r*math.sin(i*PI/5),2.97+r*math.cos(i*PI/5),0))
    surface(tree, "Star_Glow", verts, [(0,1+i,1+(i+1)%10) for i in range(10)], glow)


def build_chalet(output_path: str):
    clear_scene()
    rng = random.Random(42)
    root = group("ChaletRoot", None)
    oak = make_material("Oak_Timber", (.46,.252,.118), .69)
    timber = make_material("Dark_Timber", (.22,.103,.047), .74)
    iron = make_material("Iron_Black", (.023,.019,.016), .51, .42)
    brass = make_material("Brass", (.69,.361,.114), .31, .68)
    glow = make_material("Glow_Fairy", (1,.8,.41), .42, emission=(1,.59,.22), emission_strength=4)
    pine = make_material("Pine", (.032,.163,.085), .91)
    red = make_material("Ornament_Ruby", (.57,.017,.007), .26, .21)
    architecture(root, oak, timber, iron, glow, rng)
    gallery(root, oak, timber, iron, glow, rng)
    fireplace(root, iron, rng)
    wall_art(root, iron)
    textiles(root, timber, rng)
    coffee_table(root, oak, timber, iron, brass, glow)
    dining(root, oak, timber, iron, brass, glow, rng)
    christmas_tree(root, timber, pine, red, brass, glow, rng)

    # Only DoorFrame_* stays fixed when ChaletWorld creates the hinge.
    door_grp = make_empty("FrontExitDoor", gltf_pos(0.0, 0.0, -6.5), parent=root)
    # Door frame posts + header
    for side in (-1, 1):
        create_rounded_box(
            f"DoorFrame_Post_{'L' if side < 0 else 'R'}",
            size=(0.16, 0.36, 2.42),
            location=(side * 0.90, 0.0, 1.21),
            bevel=0.02,
            mat=timber,
            parent=door_grp,
        )
    create_rounded_box(
        "DoorFrame_Header",
        size=(2.05, 0.38, 0.18),
        location=(0.0, 0.0, 2.42),
        bevel=0.02,
        mat=timber,
        parent=door_grp,
    )
    # Wooden door leaf with recessed panels & brass handle
    create_rounded_box(
        "Door_Leaf",
        size=(1.64, 0.10, 2.30),
        location=(0.0, 0.0, 1.15),
        bevel=0.015,
        mat=oak,
        parent=door_grp,
    )
    for pz in (0.65, 1.65):
        create_rounded_box(
            f"Door_Panel_{pz:.1f}",
            size=(1.15, 0.13, 0.72),
            location=(0.0, 0.0, pz),
            bevel=0.015,
            mat=timber,
            parent=door_grp,
        )
    # Brass handle (both sides)
    for sy in (-0.09, 0.09):
        create_ellipsoid(
            f"Door_Handle_{'In' if sy < 0 else 'Out'}",
            radii=(0.045, 0.045, 0.045),
            location=(0.64, sy, 1.05),
            mat=brass,
            parent=door_grp,
            subsurf=0, segments=12, rings=8,
        )
    # Festive pine wreath on interior of door
    for wi in range(12):
        ang = 2.0 * math.pi * wi / 12
        create_ellipsoid(
            f"DoorWreath_{wi}",
            radii=(0.07, 0.05, 0.07),
            location=(0.24 * math.cos(ang), -0.08, 1.72 + 0.24 * math.sin(ang)),
            mat=pine,
            parent=door_grp,
            subsurf=0, segments=12, rings=8,
        )
    create_ellipsoid(
        "DoorWreath_Bow",
        radii=(0.09, 0.04, 0.06),
        location=(0.0, -0.10, 1.48),
        mat=red,
        parent=door_grp,
        subsurf=0, segments=12, rings=8,
    )
    batch(door_grp, "DoorWreath_")
    export_glb(output_path)


if __name__ == "__main__":
    build_chalet("public/assets/chalet.glb")

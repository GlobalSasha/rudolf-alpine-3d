"""20 additional genuinely distinct medieval Alpine & European fairytale house styles
(House_04 .. House_23) to join House_00..House_03 for 24 unique architectural styles!

Every style has a distinct roofline, silhouette, ground-floor arcade/shopfront,
and bespoke fairytale details (onion domes, twin gables, clock faces, double
wrap balconies, catslide roofs, Dutch scroll gables, twin turrets, glass
conservatories, hoists, round stone mills, crooked spires, and a Rathaus cupola).
"""

import math
import bpy

PI = math.pi
TAU = math.tau


def build_extra_20_houses(M, H):
    """Build House_04 .. House_23 using helper functions dict H from build_magic_town."""
    make_empty = H['make_empty']
    add_box = H['add_box']
    add_oval = H['add_oval']
    add_cyl = H['add_cyl']
    add_curve = H['add_curve']
    add_lathe = H['add_lathe']
    add_curved_gable_roof = H['add_curved_gable_roof']
    add_gable_triangle = H['add_gable_triangle']
    add_arched_window = H['add_arched_window']
    merge = H['merge']

    def base_shell(root, w, d, ground_h, upper_h, stone_ground=True):
        add_box(root, "Plinth", (0, -6.5, 0), (w + 0.8, 13.4, d + 0.8), M['stone_dark'], bevel=0.05)
        if stone_ground:
            add_box(root, "Ground", (0, ground_h * 0.5, 0), (w, ground_h, d), M['stone_base'], bevel=0.05)
        else:
            add_box(root, "Ground", (0, ground_h * 0.5, 0), (w, ground_h, d), M['wall_tint'], bevel=0.05)
        add_box(root, "Upper", (0, ground_h + upper_h * 0.5, 0), (w, upper_h, d), M['wall_tint'], bevel=0.05)
        # Stepped stone water-table belt-course molding with snow trim between ground & upper floors
        add_box(root, "BeltMld", (0, ground_h + 0.08, 0), (w + 0.42, 0.34, d + 0.46), M['stone_dark'], bevel=0.03)
        add_box(root, "BeltSn", (0, ground_h + 0.30, d * 0.5 + 0.22), (w + 0.44, 0.14, 0.24), M['snow'], bevel=0.02)
        # Alternating corner stone quoins framing front corners of ground floor
        for s in (-1, 1):
            for qy_i in range(4):
                qw = 0.58 if qy_i % 2 == 0 else 0.40
                qy = 0.55 + qy_i * (ground_h - 0.8) / 3.0
                add_box(root, f"Quoin_{s}_{qy_i}", (s * (w * 0.5 + 0.02), qy, d * 0.5 + 0.03), (qw, 0.48, 0.36), M['stone_base'], bevel=0.02)
        # Half-timber Fachwerk corner posts & horizontal beam bands on upper story
        for s in (-1, 1):
            add_box(root, f"UPost_{s}", (s * (w * 0.49), ground_h + upper_h * 0.5, d * 0.5 + 0.03), (0.24, upper_h, 0.22), M['timber'], bevel=0.02)
        add_box(root, "UTopBeam", (0, ground_h + upper_h - 0.14, d * 0.5 + 0.04), (w + 0.16, 0.26, 0.24), M['timber'], bevel=0.02)
        # Projecting oak knees carry the jetty and a suspended street lantern.
        front = d / 2
        for sign in (-1, 1):
            x = sign * (w / 2 - 0.41)
            add_box(root, "Jetty", (x, ground_h, front + 0.43), (0.32, 0.32, 1.18), M['timber_dark'], bevel=0.02)
            add_box(root, "Knee", (x, ground_h - 0.52, front + 0.34), (0.22, 1.20, 0.21),
                    M['timber'], bevel=0.025, rot=(0.76, 0, 0))
        left = -w / 2 + 0.41
        add_box(root, "Crook", (left, ground_h - 0.1, front + 0.94), (0.09, 0.11, 1.12), M['iron'], bevel=0)
        add_cyl(root, "Drop", (left, ground_h - 0.32, front + 1.4), 0.035, 0.035, 0.48, M['iron'], segs=5)
        add_cyl(root, "LampHood", (left, ground_h - 0.56, front + 1.4), 0.32, 0.09, 0.2, M['iron'], segs=6)
        add_cyl(root, "Lamp", (left, ground_h - 0.86, front + 1.4), 0.17, 0.25, 0.45, M['window_gold'], segs=6)
        add_cyl(root, "LampFoot", (left, ground_h - 1.13, front + 1.4), 0.09, 0.23, 0.12, M['iron'], segs=6)
        # Framed mullioned side windows so approaching street corners show rich architectural depth
        for s in (-1, 1):
            sx = s * (w * 0.5 + 0.04)
            for wz in (-d * 0.22, d * 0.22):
                wy1 = ground_h + upper_h * 0.42
                add_box(root, f"SWF_{s}_{wz:.1f}", (sx, wy1, wz), (0.22, 1.98, 1.54), M['timber_dark'], bevel=0.02)
                add_box(root, f"SW_{s}_{wz:.1f}", (sx + s * 0.06, wy1, wz), (0.14, 1.72, 1.28), M['window_gold'], bevel=0.01)
                add_box(root, f"SWMv_{s}_{wz:.1f}", (sx + s * 0.14, wy1, wz), (0.06, 1.72, 0.09), M['timber_dark'])
                add_box(root, f"SWMh_{s}_{wz:.1f}", (sx + s * 0.14, wy1, wz), (0.06, 0.09, 1.28), M['timber_dark'])
                add_box(root, f"SWS_{s}_{wz:.1f}", (sx + s * 0.12, wy1 - 1.04, wz), (0.26, 0.16, 1.66), M['stone_base'], bevel=0.02)
                if upper_h > 6.0:
                    wy2 = ground_h + upper_h * 0.78
                    add_box(root, f"SW2F_{s}_{wz:.1f}", (sx, wy2, wz), (0.22, 1.78, 1.48), M['timber_dark'], bevel=0.02)
                    add_box(root, f"SW2_{s}_{wz:.1f}", (sx + s * 0.06, wy2, wz), (0.14, 1.52, 1.22), M['window_ivory'], bevel=0.01)
                    add_box(root, f"SW2Mv_{s}_{wz:.1f}", (sx + s * 0.14, wy2, wz), (0.06, 1.52, 0.09), M['timber_dark'])
                    add_box(root, f"SW2Mh_{s}_{wz:.1f}", (sx + s * 0.14, wy2, wz), (0.06, 0.09, 1.22), M['timber_dark'])

    def add_balcony(root, prefix, y, zf, bw, garland=True):
        add_box(root, f"{prefix}_Fl", (0, y, zf + 0.85), (bw, 0.24, 1.55), M['timber'], bevel=0.03)
        add_box(root, f"{prefix}_Rl", (0, y + 0.92, zf + 1.54), (bw, 0.16, 0.16), M['timber_dark'], bevel=0.02)
        n = max(4, int(bw / 0.95))
        for i in range(n + 1):
            bx = -bw * 0.47 + (bw * 0.94) * (i / n)
            add_cyl(root, f"{prefix}_P{i}", (bx, y + 0.46, zf + 1.54), 0.06, 0.08, 0.88, M['timber_dark'], segs=8)
        if garland:
            add_curve(root, f"{prefix}_G", [(-bw * 0.48, y + 0.82, zf + 1.66, 0.13), (0, y + 0.56, zf + 1.68, 0.13), (bw * 0.48, y + 0.82, zf + 1.66, 0.13)], M['pine_leaf'], 2, 4)
            for k, col in ((-0.36, M['bulb_gold']), (-0.12, M['bulb_rose']), (0.12, M['bulb_mint']), (0.36, M['bulb_gold'])):
                add_oval(root, f"{prefix}_B{k}", (bw * k, y + 0.65, zf + 1.78), (0.12, 0.14, 0.12), col, segs=8, rings=5)

    def add_awning(root, prefix, y, zf, aw, col_a, col_b):
        count = max(4, int(aw / 1.15))
        step = aw / count
        for i in range(count):
            ax = -aw * 0.5 + (i + 0.5) * step
            mat = col_a if i % 2 == 0 else col_b
            add_box(root, f"{prefix}_A{i}", (ax, y, zf + 0.9), (step - 0.02, 0.18, 1.95), mat, bevel=0.03, rot=(0.28, 0, 0), smooth=True)
            add_oval(root, f"{prefix}_S{i}", (ax, y - 0.34, zf + 1.82), (step * 0.48, 0.16, 0.14), mat, segs=8, rings=5)
        add_oval(root, f"{prefix}_Sn", (0, y + 0.2, zf + 0.85), (aw * 0.52, 0.2, 0.9), M['snow'], segs=10, rings=5)

    def shopfront(root, x, y, zf, width, material):
        # Keep each painted interior close to its original aspect ratio.
        count = round(width / 1.85)
        step = width / count
        for i in range(count):
            dx = x - width / 2 + step * (i + 0.5)
            add_box(root, "Display", (dx, y, zf + 0.08), (step, 2.2, 0.16), material, bevel=0)
        for i in range(count + 1):
            add_box(root, "Jamb", (x - width / 2 + i * step, y, zf + 0.17),
                    (0.13, 2.38, 0.21), M['timber_dark'], bevel=0)
        add_box(root, "DisplaySill", (x, y - 1.16, zf + 0.26), (width + 0.28, 0.19, 0.58), M['timber'])
        add_oval(root, "SillSnow", (x, y - 1.03, zf + 0.39), (width / 2, 0.16, 0.26),
                 M['snow'], segs=10, rings=4)

    def add_chimney(root, x, y, z, h=3.4):
        add_box(root, "Chim", (x, y, z), (1.25, h, 1.25), M['stone_base'], bevel=0.04)
        add_oval(root, "ChimSn", (x, y + h * 0.52, z), (0.82, 0.32, 0.82), M['snow'], segs=10, rings=5)
        H['chimney_pots'](root, x, y + h * 0.52, z, M['stone_dark'], M['iron'], M['clay'])

    # ------------------------------------------------------------------
    # House_04: Tyrolean Chalet with Double Full-Width Wrap Balconies
    # ------------------------------------------------------------------
    r = make_empty("House_04")
    w, d = 10.2, 8.6
    zf = d * 0.5
    base_shell(r, w, d, 3.4, 6.8, stone_ground=True)
    add_box(r, "TimberTop", (0, 8.4, 0), (w + 0.2, 3.6, d + 0.2), M['timber'], bevel=0.05)
    add_gable_triangle(r, "TGab", w + 0.2, 10.2, 3.3, zf + 0.1, -zf - 0.1, M['timber'])
    add_curved_gable_roof(r, "TRoof", w + 1.4, d + 1.2, 10.2, 3.4, M['timber_dark'], M['snow'])
    add_balcony(r, "B1", 3.6, zf, w - 0.4, garland=True)
    add_balcony(r, "B2", 6.9, zf, w - 0.8, garland=True)
    add_arched_window(r, "TW0", -2.5, 1.75, zf, 2.2, 2.0, M['timber_dark'], M['window_gold'], M['shutter_red'], M['snow'])
    add_arched_window(r, "TW1", 2.5, 1.75, zf, 2.2, 2.0, M['timber_dark'], M['window_ivory'], M['shutter_red'], M['snow'])
    for wy in (5.2, 8.4):
        for wx in (-3.2, 0.0, 3.2):
            add_arched_window(r, f"TW_{wy}_{wx}", wx, wy, zf + 0.1, 1.25, 1.45, M['timber_dark'], M['window_gold'], M['shutter_pine'], M['snow'])
    add_chimney(r, 3.0, 12.8, -1.6)
    merge(r)

    # ------------------------------------------------------------------
    # House_05: Twin-Gable Merchant Rowhouse (Distinctive M-Roof!)
    # ------------------------------------------------------------------
    r = make_empty("House_05")
    w, d = 10.4, 8.2
    zf = d * 0.5
    base_shell(r, w, d, 3.6, 6.8, stone_ground=True)
    for idx, sx in enumerate((-2.6, 2.6)):
        hw = 5.15
        add_gable_triangle(r, f"MGab_{idx}", hw, 10.4, 4.4, zf, -zf, M['wall_tint'], x_center=sx)
        add_curved_gable_roof(r, f"Twin_{idx}", hw - 1.49, d, 10.4, 4.4,
                              M['roof_red'] if idx == 0 else M['roof_slate'], M['snow'], x_center=sx)
        add_arched_window(r, f"MAt_{idx}", sx, 11.9, zf, 1.15, 1.35, M['timber_dark'], M['window_gold'], M['shutter_pine'], M['snow'])
        for wy in (5.4, 8.6):
            add_arched_window(r, f"MW_{idx}_{wy}", sx - 1.15, wy, zf, 1.05, 1.45, M['timber_dark'], M['window_ivory'], M['shutter_red'], M['snow'])
            add_arched_window(r, f"MW2_{idx}_{wy}", sx + 1.15, wy, zf, 1.05, 1.45, M['timber_dark'], M['window_gold'], M['shutter_red'], M['snow'])
    # Twin contrasting shopfront awnings side-by-side!
    add_box(r, "MidDiv", (0, 5.2, zf + 0.08), (0.36, 10.4, 0.24), M['timber_dark'])
    shopfront(r, -2.6, 1.8, zf, 3.8, M['window_gold'])
    shopfront(r, 2.6, 1.8, zf, 3.8, M['window_ivory'])
    for ax, col in ((-2.6, M['awning_red']), (2.6, M['awning_pine'])):
        add_oval(r, "AwningDrift", (ax, 3.49, zf + 0.85), (1.96, 0.23, 1.0), M['snow'],
                 rot=(0.28, 0, 0), segs=10, rings=5)
        for k in (-1, 0, 1):
            add_box(r, f"TAw_{ax}_{k}", (ax + k * 1.25, 3.3, zf + 0.85), (1.22, 0.18, 1.85), col if k % 2 == 0 else M['awning_cream'], bevel=0.03, rot=(0.28, 0, 0))
    merge(r)

    # ------------------------------------------------------------------
    # House_06: Fairytale Onion-Dome Spire House (Baroque Copper Bulb!)
    # ------------------------------------------------------------------
    r = make_empty("House_06")
    w, d = 8.4, 8.2
    zf = d * 0.5
    base_shell(r, w, d, 3.6, 7.6, stone_ground=True)
    add_curved_gable_roof(r, "ORoof", w, d, 11.2, 4.65, M['roof_plum'], M['snow'])
    add_gable_triangle(r, "OGab", w, 11.2, 4.65, zf, -zf, M['wall_tint'])
    # Bulbous Baroque Copper Onion Dome rising dramatically from the roof ridge!
    add_cyl(r, "ONeck", (0, 15.6, 0.8), 1.85, 1.75, 2.6, M['wall_tint'], segs=12)
    add_lathe(r, "OnionDome", [
        (1.65, 16.8), (2.45, 17.8), (2.52, 18.8), (1.85, 19.9), (0.85, 21.0), (0.22, 22.4), (0.05, 23.2)
    ], M['copper'], segs=14, offset=(0, 0, 0.8))
    add_oval(r, "OnionSn", (0, 19.5, 0.8), (2.25, 0.65, 2.25), M['snow'], segs=12, rings=6)
    add_oval(r, "OnionFin", (0, 23.5, 0.8), (0.36, 0.42, 0.36), M['star_glow'], segs=10, rings=6)
    add_arched_window(r, "OShop", 0, 1.85, zf, 3.6, 2.2, M['timber_dark'], M['window_gold'], M['shutter_red'], M['snow'])
    for wy in (5.6, 9.0):
        for wx in (-2.2, 2.2):
            add_arched_window(r, f"OW_{wy}_{wx}", wx, wy, zf, 1.35, 1.65, M['timber_dark'], M['window_ivory'], M['shutter_pine'], M['snow'])
    # Wrought-iron Juliet balcony in center
    add_box(r, "JulFl", (0, 7.2, zf + 0.55), (2.6, 0.2, 1.0), M['iron'], bevel=0.02)
    add_box(r, "JulRl", (0, 8.05, zf + 1.0), (2.6, 0.14, 0.14), M['iron'])
    add_arched_window(r, "JulW", 0, 8.6, zf, 1.5, 2.1, M['timber_dark'], M['window_gold'], M['shutter_red'], M['snow'])
    add_chimney(r, -2.5, 14.4, -1.6, h=4.2)
    merge(r)

    # ------------------------------------------------------------------
    # House_07: Medieval Triple-Arch Stone Arcade House
    # ------------------------------------------------------------------
    r = make_empty("House_07")
    w, d = 10.0, 8.4
    zf = d * 0.5
    add_box(r, "Plinth", (0, -6.5, 0), (w + 0.8, 13.4, d + 0.8), M['stone_dark'], bevel=0.05)
    # Recessed glowing ground floor behind 4 heavy stone arcade piers + 3 arches!
    add_box(r, "BackGr", (0, 2.1, -0.7), (w - 0.2, 4.2, d - 1.6), M['stone_dark'], bevel=0.04)
    add_box(r, "ArcadeGlow", (0, 2.0, zf - 1.3), (w - 1.6, 2.6, 0.18), M['window_gold'])
    for px in (-4.3, -1.45, 1.45, 4.3):
        add_box(r, f"Pier_{px}", (px, 2.1, zf - 0.25), (1.05, 4.2, 1.15), M['stone_base'], bevel=0.05)
    add_box(r, "ArchLint", (0, 4.1, zf - 0.1), (w + 0.3, 0.9, 1.3), M['stone_base'], bevel=0.05)
    add_oval(r, "ArchSn", (0, 4.62, zf + 0.42), (w * 0.5, 0.18, 0.35), M['snow'], segs=10, rings=5)
    # Tall timbered upper floor + hipped slate roof
    add_box(r, "ArcUp", (0, 7.6, 0), (w, 6.8, d), M['wall_tint'], bevel=0.05)
    for tx in (-4.9, -1.6, 1.6, 4.9):
        add_box(r, f"APst_{tx}", (tx, 7.6, zf + 0.04), (0.28, 6.8, 0.22), M['timber'])
    add_curved_gable_roof(r, "ARoof", w, d, 11.0, 4.0, M['roof_slate'], M['snow'])
    add_gable_triangle(r, "AGab", w, 11.0, 4.0, zf, -zf, M['wall_tint'])
    for wy in (6.2, 9.2):
        for wx in (-3.2, 0.0, 3.2):
            add_arched_window(r, f"AW_{wy}_{wx}", wx, wy, zf, 1.35, 1.55, M['timber_dark'], M['window_ivory'], M['shutter_red'], M['snow'])
    for s in (-1, 1):
        add_box(r, f"ASW_{s}", (s * (w * 0.5 + 0.05), 7.5, 0), (0.14, 2.0, 2.4), M['window_gold'])
    merge(r)

    # ------------------------------------------------------------------
    # House_08: Slender 4-Story Watchmaker's Clockhouse (Tall & Narrow!)
    # ------------------------------------------------------------------
    r = make_empty("House_08")
    w, d = 7.0, 8.2
    zf = d * 0.5
    base_shell(r, w, d, 3.6, 10.2, stone_ground=True)
    add_gable_triangle(r, "CGab", w, 13.8, 4.6, zf, -zf, M['wall_tint'])
    add_curved_gable_roof(r, "CRoof", w + 0.4, d, 13.8, 4.6, M['copper'], M['snow'])
    # Big glowing golden street clock mounted on the 4th floor!
    add_cyl(r, "ClkRim", (0, 14.5, zf + 0.16), 1.55, 1.55, 0.34, M['gold_metal'], rot=(PI * 0.5, 0, 0), segs=16)
    add_cyl(r, "ClkFace", (0, 14.5, zf + 0.28), 1.32, 1.32, 0.16, M['window_ivory'], rot=(PI * 0.5, 0, 0), segs=16)
    add_box(r, "ClkH1", (0, 14.95, zf + 0.38), (0.12, 0.95, 0.08), M['iron'])
    add_box(r, "ClkH2", (0.38, 14.5, zf + 0.38), (0.78, 0.12, 0.08), M['iron'])
    add_arched_window(r, "CShop", 0, 1.85, zf, 3.2, 2.3, M['timber_dark'], M['window_gold'], M['shutter_pine'], M['snow'])
    for wy in (5.6, 8.8, 11.8):
        for wx in (-1.55, 1.55):
            add_arched_window(r, f"CW_{wy}_{wx}", wx, wy, zf, 1.15, 1.55, M['timber_dark'], M['window_gold'], M['shutter_pine'], M['snow'])
    add_oval(r, "CFin", (0, 18.85, zf), (0.34, 0.42, 0.34), M['star_glow'], segs=10, rings=6)
    add_chimney(r, 2.4, 16.9, -1.6, h=4.2)
    merge(r)

    # ------------------------------------------------------------------
    # House_09: Dutch/Alpine Gambrel-Roof Tavern with Barrels & Hanging Sign
    # ------------------------------------------------------------------
    r = make_empty("House_09")
    w, d = 9.4, 8.6
    zf = d * 0.5
    base_shell(r, w, d, 3.6, 5.4, stone_ground=True)
    # Distinctive broken-slope Gambrel barn roof!
    add_box(r, "GamLower", (0, 10.6, 0), (w - 0.6, 3.2, d), M['wall_tint'], bevel=0.04)
    add_gable_triangle(r, "GamTop", w - 3.0, 12.2, 2.4, zf, -zf, M['wall_tint'])
    for s in (-1, 1):
        # Steep lower gambrel pitch
        add_box(r, f"GmL_{s}", (s * 4.35, 10.6, 0), (3.4, 0.36, d + 1.1), M['roof_red'], bevel=0.03, rot=(0, 0, -s * 1.18), smooth=True)
        add_box(r, f"GmLSn_{s}", (s * 4.55, 10.75, 0), (3.45, 0.36, d + 1.25), M['snow'], bevel=0.04, rot=(0, 0, -s * 1.18), smooth=True)
        # Gentle upper gambrel pitch
        add_box(r, f"GmU_{s}", (s * 1.9, 13.3, 0), (4.2, 0.36, d + 1.1), M['roof_red'], bevel=0.03, rot=(0, 0, -s * 0.52), smooth=True)
        add_box(r, f"GmUSn_{s}", (s * 1.9, 13.68, 0), (4.35, 0.44, d + 1.25), M['snow'], bevel=0.05, rot=(0, 0, -s * 0.52), smooth=True)
    # Stacked oak tavern barrels & glowing sign beside door
    for bx, by in ((-3.5, 0.65), (-2.6, 0.65), (-3.05, 1.55)):
        add_cyl(r, f"Bar_{bx}_{by}", (bx, by, zf + 0.65), 0.42, 0.42, 0.95, M['timber'], rot=(PI * 0.5, 0, 0), segs=10)
    add_curve(r, "TavSignArm", [(3.8, 4.4, zf, 0.08), (3.8, 4.5, zf + 1.7, 0.07)], M['iron'], 2, 2)
    add_box(r, "TavSign", (3.8, 3.85, zf + 1.25), (0.14, 0.85, 1.1), M['gold_metal'], bevel=0.03)
    add_arched_window(r, "TavW1", 1.2, 1.9, zf, 2.8, 2.1, M['timber_dark'], M['window_gold'], M['shutter_red'], M['snow'])
    for wx in (-2.6, 0.0, 2.6):
        add_arched_window(r, f"TavU_{wx}", wx, 6.2, zf, 1.3, 1.6, M['timber_dark'], M['window_ivory'], M['shutter_pine'], M['snow'])
    add_arched_window(r, "TavAt", 0, 10.6, zf, 1.6, 1.6, M['timber_dark'], M['window_gold'], M['shutter_red'], M['snow'])
    add_chimney(r, -2.6, 14.5, -1.8)
    merge(r)

    # ------------------------------------------------------------------
    # House_10: Central Roof-Ridge Octagonal Glowing Belfry House
    # ------------------------------------------------------------------
    r = make_empty("House_10")
    w, d = 9.2, 8.4
    zf = d * 0.5
    base_shell(r, w, d, 3.6, 6.8, stone_ground=True)
    add_curved_gable_roof(r, "BfRoof", w, d, 10.4, 4.0, M['roof_slate'], M['snow'])
    add_gable_triangle(r, "BfGab", w, 10.4, 4.0, zf, -zf, M['wall_tint'])
    # Glowing octagonal bell-lantern belfry perched right on the roof ridge!
    add_cyl(r, "BfBase", (0, 14.4, 0), 1.85, 1.75, 2.2, M['stone_base'], segs=8)
    add_cyl(r, "BfGlow", (0, 16.4, 0), 1.35, 1.35, 2.2, M['window_gold'], segs=8)
    for i in range(4):
        a = i * PI * 0.5 + PI * 0.25
        add_cyl(r, f"BfCol_{i}", (1.52 * math.cos(a), 16.4, 1.52 * math.sin(a)), 0.14, 0.14, 2.3, M['timber_dark'], segs=6)
    add_lathe(r, "BfSpire", [(2.1, 17.5), (1.3, 19.2), (0.45, 21.0), (0.06, 22.2)], M['copper'], segs=8)
    add_lathe(r, "BellDrift", [(1.73, 18.72), (0.76, 20.86), (0.09, 22.25)], M['snow'], segs=8)
    add_oval(r, "BfFin", (0, 22.45, 0), (0.34, 0.38, 0.34), M['star_glow'], segs=8, rings=6)
    add_awning(r, "BfAw", 3.35, zf, 7.4, M['awning_pine'], M['awning_cream'])
    shopfront(r, 0, 1.8, zf, 5.8, M['window_gold'])
    for wy in (5.6, 8.6):
        for wx in (-2.7, 0.0, 2.7):
            add_arched_window(r, f"BfW_{wy}_{wx}", wx, wy, zf, 1.25, 1.55, M['timber_dark'], M['window_ivory'], M['shutter_pine'], M['snow'])
    add_chimney(r, -2.8, 13.4, -1.6, h=4.2)
    merge(r)

    # ------------------------------------------------------------------
    # House_11: Asymmetric Catslide Roof Storybook Cottage
    # ------------------------------------------------------------------
    r = make_empty("House_11")
    w, d = 9.6, 8.4
    zf = d * 0.5
    add_box(r, "Plinth", (0, -6.5, 0), (w + 0.8, 13.4, d + 0.8), M['stone_dark'], bevel=0.05)
    add_box(r, "MainL", (-1.4, 5.2, 0), (6.6, 10.4, d), M['wall_tint'], bevel=0.05)
    add_box(r, "WingR", (3.2, 2.6, 0), (3.4, 5.2, d - 0.4), M['stone_base'], bevel=0.05)
    # Both pitches meet at the off-centre ridge and extend past the wing walls.
    for ex, ey in ((-5.56, 9.84), (5.56, 5.02)):
        dx, dy = ex + 1.4, ey - 13.72
        pitch = math.atan(dy / dx)
        length = math.hypot(dx, dy)
        for layer, offset, thick, mat in (("Deck", 0, 0.36, 'roof_red'), ("Drift", 0.48, 0.66, 'snow')):
            add_box(r, layer, (-1.4 + dx / 2, 13.72 + dy / 2 + offset, 0),
                    (length + 0.32, thick, d + 1.35 + offset * 0.5), M[mat],
                    bevel=0.09, rot=(0, 0, pitch), smooth=True)
    add_oval(r, "CatCrest", (-1.4, 14.34, 0), (0.54, 0.42, d / 2 + 0.81), M['snow'], segs=10, rings=5)
    add_gable_triangle(r, "CatGab", 6.6, 10.4, 3.32, zf, -zf, M['wall_tint'], x_center=-1.4)
    # Glowing protruding dormer right in the long sweeping roof!
    add_box(r, "CatDorm", (2.4, 8.4, zf - 0.18), (2.4, 2.4, 2.56), M['wall_tint'], bevel=0.04)
    add_arched_window(r, "CatDW", 2.4, 8.4, zf + 1.10, 1.3, 1.3, M['timber_dark'], M['window_gold'], M['shutter_pine'], M['snow'])
    add_curved_gable_roof(r, "CatDR", 2.6, 2.6, 9.6, 1.3, M['roof_red'], M['snow'], z_center=zf - 0.08, x_center=2.4)
    add_arched_window(r, "CatW1", -2.4, 2.2, zf, 2.2, 2.1, M['timber_dark'], M['window_gold'], M['shutter_red'], M['snow'])
    add_arched_window(r, "CatW2", 2.6, 2.2, zf - 0.2, 1.8, 2.0, M['timber_dark'], M['window_ivory'], M['shutter_pine'], M['snow'])
    for wx in (-3.2, -0.6):
        add_arched_window(r, f"CatU_{wx}", wx, 6.8, zf, 1.35, 1.65, M['timber_dark'], M['window_ivory'], M['shutter_red'], M['snow'])
    add_chimney(r, -2.8, 13.8, -1.6)
    merge(r)

    # ------------------------------------------------------------------
    # House_12: Triple-Stepped Cantilevered Medieval Jetty House
    # ------------------------------------------------------------------
    r = make_empty("House_12")
    w, d = 8.4, 8.0
    add_box(r, "Plinth", (0, -6.5, 0), (w + 0.8, 13.4, d + 0.8), M['stone_dark'], bevel=0.05)
    # 3 dramatic cantilevered floors stepping further toward the street (+Z)!
    add_box(r, "J1", (0, 1.8, 0.0), (w, 3.6, d), M['stone_base'], bevel=0.05)
    add_box(r, "J2", (0, 5.4, 0.45), (w + 0.7, 3.6, d + 0.9), M['wall_tint'], bevel=0.05)
    add_box(r, "J3", (0, 9.1, 0.95), (w + 1.4, 3.8, d + 1.8), M['wall_tint'], bevel=0.05)
    zf3 = 0.95 + (d + 1.8) * 0.5
    add_gable_triangle(r, "JGab", w + 1.4, 11.0, 4.8, zf3, 0.95 - (d + 1.8) * 0.5, M['wall_tint'])
    add_curved_gable_roof(r, "JRoof", w + 1.6, d + 1.9, 11.0, 4.8, M['roof_slate'], M['snow'], z_center=0.95)
    # Carved dark timber corbels under BOTH jetties!
    for jy, jz in ((3.4, d * 0.5 + 0.35), (7.0, 0.45 + (d + 0.9) * 0.5 + 0.35)):
        for bx in (-3.4, -1.1, 1.1, 3.4):
            add_box(r, f"JCr_{jy}_{bx}", (bx, jy, jz), (0.34, 0.65, 0.72), M['timber_dark'], bevel=0.02, rot=(-0.4, 0, 0))
    # Diamond Fachwerk bracing on top overhanging story
    for tx in (-4.8, -1.6, 1.6, 4.8):
        add_box(r, f"JP_{tx}", (tx, 9.1, zf3 + 0.04), (0.28, 3.8, 0.22), M['timber'])
    add_arched_window(r, "JW1", 0, 1.8, d * 0.5, 3.2, 2.2, M['timber_dark'], M['window_gold'], M['shutter_red'], M['snow'])
    for wx in (-2.4, 0.0, 2.4):
        add_arched_window(r, f"JW2_{wx}", wx, 5.5, 0.45 + (d + 0.9) * 0.5, 1.25, 1.5, M['timber_dark'], M['window_ivory'], M['shutter_pine'], M['snow'])
        add_arched_window(r, f"JW3_{wx}", wx, 9.1, zf3, 1.35, 1.55, M['timber_dark'], M['window_gold'], M['shutter_red'], M['snow'])
    merge(r)

    # ------------------------------------------------------------------
    # House_13: Swiss Clipped-Gable (Krüppelwalm) Holiday Toyshop
    # ------------------------------------------------------------------
    r = make_empty("House_13")
    w, d = 9.4, 8.6
    zf = d * 0.5
    base_shell(r, w, d, 3.6, 6.8, stone_ground=False)
    add_curved_gable_roof(r, "SwRoof", w + 0.8, d + 0.6, 10.4, 4.2, M['roof_red'], M['snow'])
    add_gable_triangle(r, "SwGab", w, 10.4, 4.2, zf, -zf, M['wall_tint'])
    # Iconic Swiss clipped-gable hipped brow overhanging the top triangle!
    add_box(r, "SwHip", (0, 13.6, zf + 0.35), (5.2, 0.42, 2.6), M['roof_red'], bevel=0.04, rot=(0.68, 0, 0), smooth=True)
    add_box(r, "SwHipSn", (0, 13.98, zf + 0.42), (5.4, 0.44, 2.75), M['snow'], bevel=0.05, rot=(0.68, 0, 0), smooth=True)
    # Twin protruding red-trimmed glowing toyshop bay windows!
    for sx in (-2.5, 2.5):
        add_box(r, f"ToyB_{sx}", (sx, 1.9, zf + 0.55), (3.4, 2.5, 1.1), M['awning_red'], bevel=0.04)
        add_box(r, f"ToyG_{sx}", (sx, 1.9, zf + 1.08), (2.9, 1.95, 0.14), M['window_gold'])
        add_oval(r, f"ToySn_{sx}", (sx, 3.25, zf + 0.6), (1.8, 0.22, 0.65), M['snow'], segs=10, rings=5)
    add_balcony(r, "SwB", 6.6, zf, 7.6, garland=True)
    for wy in (5.2, 8.4):
        for wx in (-2.8, 0.0, 2.8):
            add_arched_window(r, f"SwW_{wy}_{wx}", wx, wy, zf, 1.25, 1.45, M['timber_dark'], M['window_ivory'], M['shutter_red'], M['snow'])
    add_chimney(r, 2.3, 13.6, -1.6, h=4.2)
    merge(r)

    # ------------------------------------------------------------------
    # House_14: Twin-Turret Mini Fairytale Chateau
    # ------------------------------------------------------------------
    r = make_empty("House_14")
    w, d = 10.0, 8.4
    zf = d * 0.5
    base_shell(r, w, d, 3.8, 7.0, stone_ground=True)
    add_curved_gable_roof(r, "ChRoof", w - 0.6, d, 10.8, 5.24, M['roof_slate'], M['snow'])
    add_gable_triangle(r, "ChGab", w - 0.6, 10.8, 5.24, zf, -zf, M['wall_tint'])
    # Symmetrical flanking slender pepper-pot turrets on BOTH front corners!
    for s in (-1, 1):
        tx, tz = s * 4.7, zf - 0.2
        add_cyl(r, f"PT_{s}", (tx, 6.2, tz), 1.48, 1.52, 12.6, M['stone_base'], segs=12)
        add_lathe(r, f"PTSp_{s}", [(1.92, 12.4), (1.28, 14.4), (0.55, 16.6), (0.08, 18.2)], M['copper'], segs=12, offset=(tx, 0, tz))
        add_lathe(r, f"PTSn_{s}", [(1.68, 13.3), (0.95, 15.5), (0.25, 17.5), (0.05, 18.0)], M['snow'], segs=12, offset=(tx, 0, tz))
        add_oval(r, f"PTF_{s}", (tx, 18.45, tz), (0.28, 0.34, 0.28), M['gold_metal'], segs=8, rings=5)
        add_box(r, f"PTW_{s}", (tx, 9.6, tz + 1.48), (0.72, 1.85, 0.18), M['window_gold'])
    add_arched_window(r, "ChDoor", 0, 2.0, zf, 2.8, 2.6, M['timber_dark'], M['window_gold'], M['shutter_red'], M['snow'])
    add_arched_window(r, "ChHall", 0, 7.6, zf, 3.2, 3.4, M['timber_dark'], M['window_ivory'], M['shutter_pine'], M['snow'])
    add_chimney(r, -2.4, 14.3, -1.6, h=4.2)
    merge(r)

    # ------------------------------------------------------------------
    # House_15: Ornate Dutch / Baroque Curved Scroll-Gable Guildhouse
    # ------------------------------------------------------------------
    r = make_empty("House_15")
    w, d = 8.6, 8.4
    zf = d * 0.5
    base_shell(r, w, d, 3.6, 6.8, stone_ground=True)
    add_curved_gable_roof(r, "DRoof", w - 0.4, d - 0.5, 10.4, 4.6, M['roof_plum'], M['snow'], z_center=-0.25)
    # Sculpted curved Baroque volute scrolls flanking the ornate front gable!
    add_box(r, "DGabMid", (0, 12.4, zf - 0.1), (4.6, 4.2, 0.72), M['wall_tint'], bevel=0.04)
    add_cyl(r, "DCrest", (0, 14.8, zf - 0.1), 1.65, 1.65, 0.74, M['wall_tint'], rot=(PI * 0.5, 0, 0), segs=14)
    add_oval(r, "DCrestSn", (0, 16.4, zf - 0.1), (1.7, 0.34, 0.55), M['snow'], segs=10, rings=5)
    for s in (-1, 1):
        add_curve(r, f"DScroll_{s}", [
            (s * 4.4, 10.5, zf - 0.05, 0.42),
            (s * 3.4, 11.9, zf - 0.05, 0.48),
            (s * 2.5, 13.5, zf - 0.05, 0.44),
            (s * 1.4, 15.0, zf - 0.05, 0.36),
        ], M['stone_base'], bevel_res=3, curve_res=4)
        add_oval(r, f"DVol_{s}", (s * 4.2, 11.1, zf + 0.05), (0.62, 0.62, 0.46), M['gold_metal'], segs=10, rings=6)
    add_arched_window(r, "DGabW", 0, 12.8, zf + 0.18, 1.5, 1.85, M['timber_dark'], M['window_gold'], M['shutter_red'], M['snow'])
    add_arched_window(r, "DShop", 0, 1.9, zf, 3.8, 2.3, M['timber_dark'], M['window_gold'], M['shutter_red'], M['snow'])
    for wy in (5.6, 8.6):
        for wx in (-2.5, 0.0, 2.5):
            add_arched_window(r, f"DW_{wy}_{wx}", wx, wy, zf, 1.2, 1.55, M['timber_dark'], M['window_ivory'], M['shutter_red'], M['snow'])
    merge(r)

    # ------------------------------------------------------------------
    # House_16: Alpine Apothecary with Glowing Glass Conservatory & Corner Bay
    # ------------------------------------------------------------------
    r = make_empty("House_16")
    w, d = 9.4, 8.4
    zf = d * 0.5
    base_shell(r, w, d, 3.6, 6.8, stone_ground=True)
    add_curved_gable_roof(r, "ApRoof", w, d, 10.4, 4.72, M['roof_plum'], M['snow'])
    add_gable_triangle(r, "ApGab", w, 10.4, 4.72, zf, -zf, M['wall_tint'])
    # Glowing glass-roofed ground-floor winter conservatory jutting out on the right!
    add_box(r, "ConsBase", (2.3, 0.55, zf + 1.15), (4.2, 1.1, 2.2), M['stone_base'], bevel=0.04)
    add_box(r, "ConsGlass", (2.3, 2.2, zf + 1.15), (3.8, 2.2, 2.0), M['window_gold'], bevel=0.02)
    add_box(r, "ConsRoof", (2.3, 3.55, zf + 1.15), (4.2, 0.22, 2.5), M['copper'], bevel=0.03, rot=(0.24, 0, 0))
    add_oval(r, "ConsSn", (2.3, 3.78, zf + 1.1), (2.15, 0.22, 1.15), M['snow'], segs=10, rings=5)
    for side in (-1, 1):
        add_box(r, "OrielKnee", (-3.2 + side * 1.12, 4.32, zf + 0.75),
                (0.26, 2.12, 0.32), M['timber_dark'], rot=(0.83, 0, 0))
    add_box(r, "OrielSill", (-3.2, 6.08, zf + 1.85), (3.4, 0.22, 0.52), M['timber_dark'])
    add_oval(r, "OrielSnow", (-3.2, 6.21, zf + 1.94), (1.72, 0.18, 0.33), M['snow'], segs=10, rings=5)
    # Overhanging timbered upper corner bay on the left!
    add_box(r, "ApBay", (-3.2, 7.2, zf + 0.85), (3.2, 4.4, 1.8), M['timber'], bevel=0.05)
    add_box(r, "ApBayG", (-3.2, 7.3, zf + 1.76), (2.5, 2.2, 0.14), M['window_ivory'])
    add_curved_gable_roof(r, "ApBayR", 3.5, 2.2, 9.4, 1.6, M['copper'], M['snow'], z_center=zf + 0.85, x_center=-3.2)
    add_arched_window(r, "ApW1", -2.5, 1.85, zf, 2.0, 2.1, M['timber_dark'], M['window_ivory'], M['shutter_pine'], M['snow'])
    for wy in (5.8, 8.8):
        add_arched_window(r, f"ApWR_{wy}", 2.2, wy, zf, 1.5, 1.6, M['timber_dark'], M['window_gold'], M['shutter_pine'], M['snow'])
    add_chimney(r, 2.4, 13.8, -1.6, h=4.2)
    merge(r)

    # ------------------------------------------------------------------
    # House_17: High-Gable Alpine Storehouse (Speicher) with Hoist Pulley Beam!
    # ------------------------------------------------------------------
    r = make_empty("House_17")
    w, d = 8.6, 8.8
    zf = d * 0.5
    base_shell(r, w, d, 3.8, 7.4, stone_ground=True)
    add_gable_triangle(r, "SpGab", w, 11.2, 6.06, zf, -zf, M['wall_tint'])
    add_curved_gable_roof(r, "SpRoof", w + 0.6, d + 0.4, 11.2, 6.06, M['roof_red'], M['snow'])
    # Prominent wooden hoist beam jutting out of the top gable with hanging golden lantern!
    add_box(r, "HoistBeam", (0, 15.2, zf + 1.25), (0.34, 0.34, 2.8), M['timber_dark'], bevel=0.03)
    add_cyl(r, "HoistRope", (0, 13.8, zf + 2.35), 0.05, 0.05, 2.6, M['iron'], segs=6)
    add_oval(r, "HoistLamp", (0, 12.3, zf + 2.35), (0.34, 0.44, 0.34), M['star_glow'], segs=10, rings=6)
    # Stacked wooden loading-loft double doors down the center!
    for ly in (5.6, 9.2, 12.6):
        add_box(r, f"LoftD_{ly}", (0, ly, zf + 0.08), (1.9, 2.3, 0.18), M['timber'], bevel=0.03)
        add_box(r, f"LoftB_{ly}", (0, ly, zf + 0.18), (0.12, 2.3, 0.08), M['timber_dark'])
        for sx in (-2.7, 2.7):
            if ly < 11.5:
                add_arched_window(r, f"SpW_{ly}_{sx}", sx, ly, zf, 1.15, 1.5, M['timber_dark'], M['window_gold'], M['shutter_pine'], M['snow'])
    add_arched_window(r, "SpGr", 0, 1.9, zf, 3.4, 2.4, M['timber_dark'], M['window_gold'], M['shutter_red'], M['snow'])
    add_chimney(r, -2.5, 15.2, -1.6, h=4.2)
    merge(r)

    # ------------------------------------------------------------------
    # House_18: Wide Bohemian Triple-Dormer Mountain Inn
    # ------------------------------------------------------------------
    r = make_empty("House_18")
    w, d = 10.8, 8.6
    zf = d * 0.5
    base_shell(r, w, d, 3.6, 5.6, stone_ground=True)
    # Side-to-side hipped/gable alpine roof running parallel to the street (ridge along X!)
    add_box(r, "InnRfF", (0, 11.4, 2.2), (w + 1.2, 0.38, 5.6), M['roof_red'], bevel=0.04, rot=(0.76, 0, 0), smooth=True)
    add_box(r, "InnSnF", (0, 11.78, 2.2), (w + 1.4, 0.46, 5.75), M['snow'], bevel=0.05, rot=(0.76, 0, 0), smooth=True)
    add_box(r, "InnRfB", (0, 11.4, -2.2), (w + 1.2, 0.38, 5.6), M['roof_red'], bevel=0.04, rot=(-0.76, 0, 0), smooth=True)
    add_box(r, "InnSnB", (0, 11.78, -2.2), (w + 1.4, 0.46, 5.75), M['snow'], bevel=0.05, rot=(-0.76, 0, 0), smooth=True)
    # 3 charming matching snow-capped peaked dormers in a row!
    for dx in (-3.2, 0.0, 3.2):
        add_box(r, f"InD_{dx}", (dx, 10.9, zf - 0.7), (2.1, 2.2, 2.4), M['wall_tint'], bevel=0.04)
        add_arched_window(r, f"InDW_{dx}", dx, 10.9, zf + 0.5, 1.1, 1.25, M['timber_dark'], M['window_gold'], M['shutter_pine'], M['snow'])
        add_curved_gable_roof(r, f"InDR_{dx}", 2.3, 2.6, 12.0, 1.35, M['roof_slate'], M['snow'], z_center=zf - 0.6, x_center=dx)
    add_awning(r, "InnAw", 3.4, zf, 9.2, M['awning_pine'], M['awning_cream'])
    shopfront(r, 0, 1.85, zf, 7.6, M['window_gold'])
    for wx in (-3.6, -1.2, 1.2, 3.6):
        add_arched_window(r, f"InW_{wx}", wx, 6.4, zf, 1.25, 1.6, M['timber_dark'], M['window_ivory'], M['shutter_red'], M['snow'])
    add_chimney(r, 3.8, 13.8, -0.6)
    merge(r)

    # ------------------------------------------------------------------
    # House_19: Gothic Lancet-Arch Chapel-House with Stone Buttresses
    # ------------------------------------------------------------------
    r = make_empty("House_19")
    w, d = 8.6, 8.8
    zf = d * 0.5
    base_shell(r, w, d, 4.0, 7.6, stone_ground=True)
    add_gable_triangle(r, "GoGab", w, 11.6, 5.2, zf, -zf, M['stone_base'])
    add_curved_gable_roof(r, "GoRoof", w + 0.5, d + 0.4, 11.6, 5.2, M['roof_slate'], M['snow'])
    # Tapered gothic stone buttresses framing the facade
    for sx in (-4.25, -2.0, 2.0, 4.25):
        add_box(r, f"But_{sx}", (sx, 5.2, zf + 0.35), (0.68, 10.4, 0.85), M['stone_dark'], bevel=0.04)
        add_cyl(r, f"ButCap_{sx}", (sx, 11.2, zf + 0.35), 0.52, 0.06, 1.8, M['stone_base'], segs=6)
    # Towering 2-story central stained-glass lancet window + rose oculus above!
    add_arched_window(r, "GoMain", 0, 6.4, zf, 2.5, 4.8, M['stone_dark'], M['window_gold'], M['shutter_red'], M['snow'])
    add_cyl(r, "GoRose", (0, 13.2, zf + 0.18), 1.15, 1.15, 0.22, M['window_ivory'], rot=(PI * 0.5, 0, 0), segs=14)
    add_arched_window(r, "GoDoor", 0, 1.9, zf, 2.2, 2.4, M['timber_dark'], M['window_ivory'], M['shutter_pine'], M['snow'])
    add_oval(r, "GoStar", (0, 17.3, zf), (0.38, 0.44, 0.38), M['star_glow'], segs=10, rings=6)
    add_chimney(r, 2.6, 15.4, -1.6, h=4.2)
    merge(r)

    # ------------------------------------------------------------------
    # House_20: Round Stone Mill / Granary Rotunda Wing-House
    # ------------------------------------------------------------------
    r = make_empty("House_20")
    w, d = 9.2, 8.4
    zf = d * 0.5
    add_box(r, "Plinth", (0, -6.5, 0), (w + 1.2, 13.4, d + 1.2), M['stone_dark'], bevel=0.05)
    # Wide circular stone rotunda tower on right (+2.4, 0.4) fused to cozy gabled house on left!
    add_box(r, "MillHouse", (-2.2, 5.0, 0), (5.4, 10.0, d), M['wall_tint'], bevel=0.05)
    add_curved_gable_roof(r, "MillHR", 5.8, d + 0.4, 10.0, 3.6, M['roof_red'], M['snow'], z_center=0, x_center=-2.2)
    add_gable_triangle(r, "MillHG", 5.4, 10.0, 3.6, zf, -zf, M['wall_tint'], x_center=-2.2)
    rx, rz = 2.4, 0.6
    add_cyl(r, "RotBase", (rx, 3.2, rz), 3.35, 3.2, 6.8, M['stone_base'], segs=16)
    add_cyl(r, "RotUp", (rx, 9.2, rz), 3.2, 3.25, 5.4, M['wall_tint'], segs=16)
    add_lathe(r, "RotSpire", [(3.85, 11.8), (2.75, 13.8), (1.45, 16.2), (0.18, 18.4)], M['roof_slate'], segs=16, offset=(rx, 0, rz))
    add_lathe(r, "RotSn", [(3.4, 12.8), (2.15, 15.0), (0.75, 17.3), (0.08, 18.2)], M['snow'], segs=16, offset=(rx, 0, rz))
    add_oval(r, "RotFin", (rx, 18.7, rz), (0.34, 0.38, 0.34), M['gold_metal'], segs=8, rings=5)
    for ang in (-0.35, 0.4, 1.15):
        add_box(r, f"RW_{ang:.1f}", (rx + 3.22 * math.sin(ang), 9.2, rz + 3.22 * math.cos(ang)), (1.1, 1.9, 0.22), M['window_gold'], rot=(0, ang, 0))
        add_box(r, f"RW2_{ang:.1f}", (rx + 3.28 * math.sin(ang), 4.6, rz + 3.28 * math.cos(ang)), (1.1, 1.8, 0.22), M['window_ivory'], rot=(0, ang, 0))
    add_arched_window(r, "MW1", -2.2, 2.0, zf, 2.4, 2.2, M['timber_dark'], M['window_gold'], M['shutter_pine'], M['snow'])
    add_arched_window(r, "MW2", -2.2, 6.8, zf, 1.6, 1.8, M['timber_dark'], M['window_ivory'], M['shutter_red'], M['snow'])
    merge(r)

    # ------------------------------------------------------------------
    # House_21: Salzburg Covered Snow-Veranda & Copper-Trimmed Mansard
    # ------------------------------------------------------------------
    r = make_empty("House_21")
    w, d = 9.6, 8.4
    zf = d * 0.5
    base_shell(r, w, d, 3.6, 6.8, stone_ground=False)
    # Ground-floor covered wooden veranda porch with turned columns & snow canopy!
    add_box(r, "VerDeck", (0, 0.25, zf + 1.1), (w + 0.2, 0.5, 2.3), M['stone_dark'], bevel=0.04)
    add_box(r, "VerRoof", (0, 3.85, zf + 1.15), (w + 0.6, 0.26, 2.6), M['copper'], bevel=0.04, rot=(0.22, 0, 0), smooth=True)
    add_oval(r, "VerSn", (0, 4.12, zf + 1.1), (w * 0.52, 0.24, 1.25), M['snow'], segs=12, rings=6)
    for vx in (-4.3, -1.45, 1.45, 4.3):
        add_cyl(r, f"VCol_{vx}", (vx, 2.05, zf + 2.05), 0.14, 0.12, 3.3, M['timber'], segs=10)
        add_oval(r, f"VLmp_{vx}", (vx, 3.35, zf + 2.15), (0.16, 0.22, 0.16), M['bulb_gold'], segs=8, rings=5)
    # Copper-trimmed double-pitched Mansard roof
    add_lathe(r, "SalMan", [(7.0, 10.3), (5.8, 13.0), (4.4, 14.0), (0.6, 14.8)], M['copper'], segs=4)
    bpy.data.objects["SalMan"].rotation_euler = (0, 0, PI * 0.25)
    add_lathe(r, "SalDrift", [(6.66, 11.65), (6.12, 13.16), (4.66, 14.15), (0.66, 15.0)],
              M['snow'], segs=4)
    bpy.data.objects["SalDrift"].rotation_euler = (0, 0, PI * 0.25)
    add_oval(r, "SalSn", (0, 14.5, 0), (4.8, 0.72, 4.4), M['snow'], segs=12, rings=6)
    for wy in (5.8, 8.8):
        for wx in (-2.9, 0.0, 2.9):
            add_arched_window(r, f"SalW_{wy}_{wx}", wx, wy, zf, 1.3, 1.55, M['timber_dark'], M['window_ivory'], M['shutter_pine'], M['snow'])
    shopfront(r, 0, 1.9, zf, 6.4, M['window_gold'])
    merge(r)

    # ------------------------------------------------------------------
    # House_22: Storybook Crooked-Spire Alchemist House (Whimsical!)
    # ------------------------------------------------------------------
    r = make_empty("House_22")
    w, d = 8.6, 8.2
    zf = d * 0.5
    base_shell(r, w, d, 3.6, 6.8, stone_ground=True)
    add_curved_gable_roof(r, "AlRoof", w, d, 10.4, 4.68, M['roof_plum'], M['snow'])
    add_gable_triangle(r, "AlGab", w, 10.4, 4.68, zf, -zf, M['wall_tint'])
    # Playfully curved & tilted fairytale alchemist turret spire rising on the right!
    add_curve(r, "AlSpire", [
        (2.6, 12.2, 1.8, 1.85),
        (2.8, 14.8, 1.9, 1.35),
        (3.4, 17.5, 2.1, 0.75),
        (4.3, 19.6, 2.3, 0.16),
    ], M['roof_plum'], bevel_res=4, curve_res=5)
    add_curve(r, "AlSpireSnow", [(2.95, 15.4, 1.94, 1.31), (3.45, 17.58, 2.12, 0.83),
              (4.31, 19.67, 2.31, 0.19)], M['snow'], bevel_res=2, curve_res=4)
    add_oval(r, "AlStar", (4.5, 19.95, 2.35), (0.42, 0.42, 0.42), M['star_glow'], segs=10, rings=6)
    # Carved apothecary entrance and a suspended gilt-edged trade board.
    for width, depth, material in ((1.85, 0.18, 'timber_dark'), (1.45, 0.29, 'timber')):
        add_box(r, "Door", (0, 1.08, zf + depth), (width, 2.16, 0.16), M[material])
        add_cyl(r, "Arch", (0, 2.16, zf + depth), width / 2, width / 2, 0.16,
                M[material], rot=(PI / 2, 0, 0), segs=12)
    add_oval(r, "Latch", (0.51, 1.11, zf + 0.41), (0.095, 0.095, 0.09), M['gold_metal'], segs=8, rings=4)
    add_box(r, "TradeArm", (3.5, 4.58, zf + 0.91), (0.10, 0.12, 2.0), M['iron'])
    for dz in (0.74, 1.57):
        add_cyl(r, "Chain", (3.5, 4.29, zf + dz), 0.034, 0.034, 0.53, M['iron'], segs=5)
    add_box(r, "Board", (3.5, 3.75, zf + 1.15), (0.17, 0.83, 1.38), M['timber_dark'])
    add_oval(r, "Medallion", (3.5, 3.75, zf + 1.15), (0.11, 0.34, 0.39), M['gold_metal'], segs=8, rings=5)
    # Round glowing porthole attic window + glowing mint apothecary orb sign!
    add_cyl(r, "PortFr", (-0.6, 12.1, zf + 0.12), 1.05, 1.05, 0.24, M['gold_metal'], rot=(PI * 0.5, 0, 0), segs=14)
    add_cyl(r, "PortGl", (-0.6, 12.1, zf + 0.22), 0.85, 0.85, 0.12, M['bulb_mint'], rot=(PI * 0.5, 0, 0), segs=14)
    add_curve(r, "AlArm", [(-4.2, 4.5, zf, 0.06), (-4.2, 4.7, zf + 1.5, 0.05)], M['iron'], 2, 2)
    add_oval(r, "AlOrb", (-4.2, 4.1, zf + 1.4), (0.38, 0.38, 0.38), M['bulb_mint'], segs=10, rings=6)
    for x in (-2.51, 2.51):
        add_arched_window(r, "AlShop", x, 1.76, zf, 1.56, 1.72, M['timber_dark'], M['window_gold'], M['shutter_red'], M['snow'])
    for wy in (5.6, 8.6):
        for wx in (-2.2, 1.8):
            add_arched_window(r, f"AlW_{wy}_{wx}", wx, wy, zf, 1.3, 1.55, M['timber_dark'], M['window_ivory'], M['shutter_pine'], M['snow'])
    add_chimney(r, -2.4, 14.1, -1.6, h=4.2)
    merge(r)

    # ------------------------------------------------------------------
    # House_23: Grand Alpine Rathaus (Stately Mini Town Hall with Cupola!)
    # ------------------------------------------------------------------
    r = make_empty("House_23")
    w, d = 10.8, 8.8
    zf = d * 0.5
    base_shell(r, w, d, 3.8, 7.6, stone_ground=True)
    # Arched stone ceremonial entrance porch + grand central balcony!
    add_box(r, "RatPorch", (0, 2.0, zf + 0.9), (4.2, 4.0, 1.9), M['stone_base'], bevel=0.05)
    add_box(r, "RatDoor", (0, 1.8, zf + 1.86), (2.2, 2.8, 0.16), M['window_gold'])
    add_balcony(r, "RatBal", 4.1, zf + 0.55, 5.2, garland=True)
    # Grand pitched roof + tall central copper clock cupola spirelet!
    add_curved_gable_roof(r, "RatRoof", w + 0.8, d + 0.6, 11.4, 5.28, M['roof_red'], M['snow'])
    add_gable_triangle(r, "RatGab", w, 11.4, 5.28, zf, -zf, M['wall_tint'])
    add_cyl(r, "CupDrum", (0, 16.4, 0.6), 1.65, 1.65, 3.2, M['wall_tint'], segs=12)
    add_cyl(r, "CupClk", (0, 16.8, 2.26), 0.92, 0.92, 0.16, M['window_ivory'], rot=(PI * 0.5, 0, 0), segs=12)
    add_lathe(r, "CupDome", [(2.05, 17.9), (1.75, 19.2), (0.85, 20.8), (0.12, 22.8)], M['copper'], segs=12, offset=(0, 0, 0.6))
    add_oval(r, "CupFin", (0, 23.1, 0.6), (0.38, 0.44, 0.38), M['star_glow'], segs=10, rings=6)
    for wy in (6.4, 9.6):
        for wx in (-3.6, -1.2, 1.2, 3.6):
            add_arched_window(r, f"RatW_{wy}_{wx}", wx, wy, zf, 1.25, 1.65, M['timber_dark'], M['window_ivory'], M['shutter_red'], M['snow'])
    for wx in (-3.6, 3.6):
        add_arched_window(r, f"RatGr_{wx}", wx, 1.9, zf, 1.6, 2.1, M['timber_dark'], M['window_gold'], M['shutter_pine'], M['snow'])
    add_chimney(r, 2.6, 15.0, -1.6, h=4.2)
    merge(r)

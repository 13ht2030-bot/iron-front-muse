"""
Blender 4.x Tactical Low-Poly 3D Asset Generator for IRON FRONT: STACKED COMMAND
Generates crisp BattleBit / Advance Wars 3D-style .glb models in assets/models/
Coordinate convention:
  - Vehicles face +X in Blender (which maps to +X in Three.js glTF; rotation.y = -angle aligns with world (cos, sin))
  - Z is UP in Blender (maps to +Y UP in Three.js glTF)
  - Base sits at Z = 0
Run: blender --background --python tools/build_3d_assets.py
"""
import os
import math
import bpy
import bmesh
from mathutils import Vector, Matrix

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets", "models")
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, rgba, roughness=0.65, metallic=0.1, emission=None, emission_strength=1.5):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission is not None:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = emission
            bsdf.inputs["Emission Strength"].default_value = emission_strength
        elif "Emission" in bsdf.inputs:
            bsdf.inputs["Emission"].default_value = emission
    return mat


def add_box(name, size, loc=(0, 0, 0), rot=(0, 0, 0), mat=None, parent=None, bevel=0.0):
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    if bevel > 0.0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=1, affect='EDGES', clamp_overlap=True)
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = False
    obj.location = loc
    obj.rotation_euler = rot
    if mat:
        obj.data.materials.append(mat)
    if parent:
        obj.parent = parent
    return obj


def add_cyl(name, radius, depth, segs=12, loc=(0, 0, 0), rot=(0, 0, 0), mat=None, parent=None):
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=radius, radius2=radius, depth=depth)
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = False
    obj.location = loc
    obj.rotation_euler = rot
    if mat:
        obj.data.materials.append(mat)
    if parent:
        obj.parent = parent
    return obj


def add_prism(name, top_scale_x, top_scale_y, size, loc=(0, 0, 0), rot=(0, 0, 0), mat=None, parent=None):
    """Tapered armored wedge / sloped turret block."""
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        if v.co.z > 0:
            v.co.x *= top_scale_x
            v.co.y *= top_scale_y
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = False
    obj.location = loc
    obj.rotation_euler = rot
    if mat:
        obj.data.materials.append(mat)
    if parent:
        obj.parent = parent
    return obj


def add_empty(name, loc=(0, 0, 0), parent=None):
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    if parent:
        obj.parent = parent
    return obj


def export_glb(filename):
    path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format='GLB',
        export_materials='EXPORT',
        export_yup=True,
        export_apply=False,
    )
    print(f"[GLB] Exported {filename} ({os.path.getsize(path) // 1024} KB)")


def palette_for(faction):
    if faction == "player":
        return {
            "primary": make_mat("P_Main", (0.20, 0.56, 0.30, 1.0), roughness=0.52, metallic=0.18),
            "secondary": make_mat("P_Dark", (0.12, 0.34, 0.19, 1.0), roughness=0.62, metallic=0.15),
            "accent": make_mat("P_Gold", (0.98, 0.80, 0.14, 1.0), roughness=0.35, metallic=0.45, emission=(0.98, 0.80, 0.14, 1.0), emission_strength=0.45),
        }
    elif faction == "blue":
        return {
            "primary": make_mat("B_Main", (0.12, 0.52, 0.88, 1.0), roughness=0.48, metallic=0.18),
            "secondary": make_mat("B_Dark", (0.07, 0.28, 0.52, 1.0), roughness=0.60, metallic=0.15),
            "accent": make_mat("B_Glow", (0.35, 0.85, 1.0, 1.0), roughness=0.30, metallic=0.3, emission=(0.25, 0.82, 1.0, 1.0), emission_strength=1.2),
        }
    else:
        return {
            "primary": make_mat("R_Main", (0.86, 0.20, 0.22, 1.0), roughness=0.48, metallic=0.18),
            "secondary": make_mat("R_Dark", (0.46, 0.10, 0.12, 1.0), roughness=0.60, metallic=0.15),
            "accent": make_mat("R_Glow", (1.0, 0.55, 0.18, 1.0), roughness=0.30, metallic=0.3, emission=(1.0, 0.45, 0.15, 1.0), emission_strength=1.2),
        }


def common_mats():
    return {
        "track": make_mat("Track", (0.11, 0.12, 0.14, 1.0), roughness=0.88, metallic=0.1),
        "metal": make_mat("GunMetal", (0.24, 0.27, 0.31, 1.0), roughness=0.38, metallic=0.72),
        "wheel": make_mat("Wheel", (0.17, 0.19, 0.21, 1.0), roughness=0.75, metallic=0.25),
        "glass": make_mat("Glass", (0.45, 0.80, 0.98, 1.0), roughness=0.15, metallic=0.65),
        "white": make_mat("White", (0.94, 0.96, 0.98, 1.0), roughness=0.5, metallic=0.05),
        "gold": make_mat("Gold", (0.98, 0.80, 0.12, 1.0), roughness=0.32, metallic=0.55, emission=(0.98, 0.78, 0.1, 1.0), emission_strength=0.9),
        "green": make_mat("MedGreen", (0.16, 0.82, 0.40, 1.0), roughness=0.42, metallic=0.1, emission=(0.15, 0.8, 0.35, 1.0), emission_strength=0.6),
        "headlight": make_mat("Headlight", (1.0, 0.97, 0.78, 1.0), roughness=0.2, metallic=0.1, emission=(1.0, 0.96, 0.72, 1.0), emission_strength=1.8),
    }


def build_mbt(faction, variant="assault", filename="tank_assault_blue.glb"):
    """Builds Assault MBT, Command Tank, or Overwatch Sniper Tank with independent Turret node."""
    clear_scene()
    p = palette_for(faction)
    c = common_mats()

    root = add_empty("Root")
    hull = add_empty("Hull", parent=root)

    # Tracks (left & right)
    for sy in (-1, 1):
        add_box(f"Track_{sy}", (34, 6.2, 7.2), (0, sy * 11.2, 3.6), mat=c["track"], parent=hull, bevel=0.8)
        for wx in (-12, -6, 0, 6, 12):
            add_cyl(f"Wheel_{sy}_{wx}", 2.7, 6.6, segs=10, loc=(wx, sy * 11.2, 3.0), rot=(math.pi / 2, 0, 0), mat=c["wheel"], parent=hull)
        # Side reactive armor skirt
        add_box(f"Skirt_{sy}", (31, 1.4, 5.2), (0, sy * 14.3, 5.8), mat=p["secondary"], parent=hull, bevel=0.3)

    # Lower & Sloped Upper Hull
    add_box("HullBase", (32, 18, 6.2), (0, 0, 5.4), mat=p["secondary"], parent=hull, bevel=0.6)
    add_prism("HullTop", 0.84, 0.88, (34, 18.8, 5.2), (0.8, 0, 10.2), mat=p["primary"], parent=hull)
    # Rear Engine Deck & Grills
    add_box("EngineDeck", (10, 15, 2.2), (-10.5, 0, 12.6), mat=p["secondary"], parent=hull, bevel=0.3)
    add_box("Exhaust", (2.4, 12, 2.0), (-15.8, 0, 9.2), mat=c["metal"], parent=hull)
    # Headlights
    for sy in (-1, 1):
        add_box(f"Light_{sy}", (1.2, 2.6, 1.8), (16.4, sy * 6.8, 9.4), mat=c["headlight"], parent=hull)
    # Team Stripe
    add_box("HullStripe", (5.5, 19.2, 1.4), (8.5, 0, 11.6), mat=p["accent"], parent=hull)

    # Independent Turret Node (pivots around Z in Blender -> Y in Three.js)
    turret = add_empty("Turret", loc=(0.5, 0, 12.6), parent=root)

    if variant == "cmd":
        # Command Tank: wider turret + radar dish + dual whip antennas + gold beacon
        add_prism("TurretBody", 0.78, 0.82, (20, 16.5, 7.2), (-0.5, 0, 3.6), mat=p["primary"], parent=turret)
        add_box("TurretBustle", (7.5, 13.5, 5.0), (-10.5, 0, 4.2), mat=p["secondary"], parent=turret, bevel=0.4)
        add_cyl("Barrel", 1.25, 22, segs=10, loc=(17.0, 0, 3.8), rot=(0, math.pi / 2, 0), mat=c["metal"], parent=turret)
        add_box("Muzzle", (3.2, 3.2, 3.2), (28.0, 0, 3.8), mat=c["metal"], parent=turret)
        # Command Radar & Tall Antennas
        add_cyl("RadarMast", 1.1, 7.0, segs=8, loc=(-5.0, -3.5, 10.2), mat=c["metal"], parent=turret)
        add_box("RadarDish", (1.6, 10.5, 5.2), (-5.0, -3.5, 14.5), rot=(0, -0.25, 0), mat=c["gold"], parent=turret)
        add_cyl("Beacon", 2.2, 2.8, segs=10, loc=(1.5, 3.8, 8.6), mat=c["gold"], parent=turret)
        for sy in (-1, 1):
            add_cyl(f"Ant_{sy}", 0.35, 18.0, segs=6, loc=(-11.5, sy * 5.6, 15.0), mat=c["white"], parent=turret)
    elif variant == "sniper":
        # Overwatch Sniper Tank: low-profile angular turret + extra-long rail cannon + optics pod
        add_prism("TurretBody", 0.72, 0.76, (21, 13.5, 6.2), (-1.5, 0, 3.1), mat=p["primary"], parent=turret)
        add_box("OpticsPod", (4.5, 4.2, 3.8), (3.5, 5.5, 6.6), mat=c["glass"], parent=turret, bevel=0.3)
        add_box("RailShroud", (18, 3.4, 3.2), (14.0, 0, 3.6), mat=p["secondary"], parent=turret, bevel=0.3)
        add_cyl("LongBarrel", 1.05, 34, segs=10, loc=(25.0, 0, 3.6), rot=(0, math.pi / 2, 0), mat=c["metal"], parent=turret)
        add_box("RailAccent", (14, 3.8, 0.9), (15.0, 0, 5.2), mat=p["accent"], parent=turret)
    else:
        # Assault / Player MBT: aggressive sloped turret + twin-cheek armor + heavy rifled cannon
        add_prism("TurretBody", 0.78, 0.80, (19, 15.2, 6.8), (-0.5, 0, 3.4), mat=p["primary"], parent=turret)
        add_box("TurretBustle", (6.8, 12.2, 4.6), (-10.2, 0, 4.0), mat=p["secondary"], parent=turret, bevel=0.4)
        add_cyl("Cupola", 2.8, 2.2, segs=10, loc=(-2.2, 3.5, 7.6), mat=p["secondary"], parent=turret)
        add_box("Mantlet", (3.6, 6.4, 4.2), (9.2, 0, 3.6), mat=p["secondary"], parent=turret, bevel=0.3)
        add_cyl("Barrel", 1.35, 25, segs=10, loc=(20.5, 0, 3.6), rot=(0, math.pi / 2, 0), mat=c["metal"], parent=turret)
        add_box("MuzzleBrake", (3.6, 3.4, 3.0), (33.0, 0, 3.6), mat=c["metal"], parent=turret, bevel=0.3)
        add_box("TurretStripe", (4.2, 15.6, 1.2), (2.5, 0, 5.6), mat=p["accent"], parent=turret)

    export_glb(filename)


def build_scout(faction, filename):
    """Fast 4x4 Recon Armored Car with sloped nose & rapid autocannon turret."""
    clear_scene()
    p = palette_for(faction)
    c = common_mats()

    root = add_empty("Root")
    hull = add_empty("Hull", parent=root)

    # 4 rugged off-road wheels
    for sx in (-9.5, 9.5):
        for sy in (-1, 1):
            add_cyl(f"Tire_{sx}_{sy}", 4.6, 4.4, segs=12, loc=(sx, sy * 10.6, 4.6), rot=(math.pi / 2, 0, 0), mat=c["track"], parent=hull)
            add_cyl(f"Rim_{sx}_{sy}", 2.2, 4.8, segs=8, loc=(sx, sy * 10.6, 4.6), rot=(math.pi / 2, 0, 0), mat=c["wheel"], parent=hull)

    # Sleek armored car chassis
    add_prism("Chassis", 0.80, 0.84, (28, 16.5, 7.0), (0, 0, 7.6), mat=p["primary"], parent=hull)
    add_box("Windshield", (3.2, 12.0, 3.4), (8.2, 0, 11.2), rot=(0, -0.45, 0), mat=c["glass"], parent=hull)
    add_box("Bumper", (2.4, 17.5, 2.6), (14.4, 0, 5.6), mat=c["metal"], parent=hull)
    add_box("ScoutStripe", (12.0, 16.9, 1.4), (-2.0, 0, 8.8), mat=p["accent"], parent=hull)

    turret = add_empty("Turret", loc=(-1.5, 0, 11.4), parent=root)
    add_prism("ReconTurret", 0.74, 0.78, (11.5, 10.5, 4.8), (0, 0, 2.4), mat=p["secondary"], parent=turret)
    add_cyl("Autocannon", 0.8, 17.0, segs=8, loc=(11.5, 0, 2.6), rot=(0, math.pi / 2, 0), mat=c["metal"], parent=turret)
    add_box("ReconSensor", (2.6, 5.6, 2.4), (-3.0, 0, 6.0), mat=p["accent"], parent=turret)

    export_glb(filename)


def build_supply_truck(faction, filename):
    """6x6 Armored Logistics Truck with cab, ammo/repair cargo bay & cross emblem."""
    clear_scene()
    p = palette_for(faction)
    c = common_mats()

    root = add_empty("Root")
    hull = add_empty("Hull", parent=root)

    # 6 heavy truck tires
    for sx in (-12.0, -3.0, 10.5):
        for sy in (-1, 1):
            add_cyl(f"Tire_{sx}_{sy}", 4.5, 4.2, segs=12, loc=(sx, sy * 10.8, 4.5), rot=(math.pi / 2, 0, 0), mat=c["track"], parent=hull)
            add_cyl(f"Rim_{sx}_{sy}", 2.0, 4.6, segs=8, loc=(sx, sy * 10.8, 4.5), rot=(math.pi / 2, 0, 0), mat=c["wheel"], parent=hull)

    # Frame & Armored Cab
    add_box("Frame", (34, 16, 3.2), (0, 0, 5.8), mat=c["metal"], parent=hull)
    add_box("Cab", (11.5, 17.5, 11.2), (10.5, 0, 12.6), mat=p["primary"], parent=hull, bevel=0.6)
    add_box("Windshield", (1.6, 14.5, 4.6), (16.0, 0, 14.6), mat=c["glass"], parent=hull)
    for sy in (-1, 1):
        add_box(f"Headlight_{sy}", (1.0, 2.4, 1.8), (16.4, sy * 6.2, 9.0), mat=c["headlight"], parent=hull)

    # Cargo Container Bay with Bright Supply Cross
    add_box("CargoBox", (21.0, 18.8, 13.0), (-6.2, 0, 14.0), mat=p["secondary"], parent=hull, bevel=0.5)
    add_box("CargoRoof", (21.6, 19.2, 1.6), (-6.2, 0, 21.0), mat=c["white"], parent=hull, bevel=0.3)
    # Cross emblem on roof & both sides
    add_box("CrossTop1", (9.0, 2.6, 0.8), (-6.2, 0, 22.0), mat=c["green"], parent=hull)
    add_box("CrossTop2", (2.6, 9.0, 0.8), (-6.2, 0, 22.0), mat=c["green"], parent=hull)
    for sy in (-1, 1):
        add_box(f"CrossSide1_{sy}", (7.2, 0.8, 2.2), (-6.2, sy * 9.6, 14.2), mat=c["green"], parent=hull)
        add_box(f"CrossSide2_{sy}", (2.2, 0.8, 7.2), (-6.2, sy * 9.6, 14.2), mat=c["green"], parent=hull)

    export_glb(filename)


def build_building(style, filename):
    """Multi-story tactical urban/desert buildings with windows, parapets, and rooftop details."""
    clear_scene()
    c = common_mats()

    concrete = make_mat("Concrete", (0.76, 0.78, 0.81, 1.0), roughness=0.82, metallic=0.05)
    concrete_dark = make_mat("ConcreteDark", (0.42, 0.46, 0.52, 1.0), roughness=0.86, metallic=0.08)
    brick = make_mat("Brick", (0.76, 0.56, 0.44, 1.0), roughness=0.84, metallic=0.04)
    sand = make_mat("SandWall", (0.85, 0.73, 0.54, 1.0), roughness=0.88, metallic=0.02)
    sand_dark = make_mat("SandDark", (0.64, 0.52, 0.36, 1.0), roughness=0.90, metallic=0.02)
    roof_pad = make_mat("RoofPad", (0.28, 0.33, 0.39, 1.0), roughness=0.85, metallic=0.1)
    win_glass = make_mat("WinGlass", (0.24, 0.58, 0.82, 1.0), roughness=0.18, metallic=0.65)
    steel_blue = make_mat("SteelBlue", (0.34, 0.45, 0.56, 1.0), roughness=0.55, metallic=0.4)

    root = add_empty("Root")

    if style == "bldg_office":
        W, D, H = 104, 104, 86
        add_box("Body", (W, D, H), (0, 0, H / 2), mat=concrete, parent=root, bevel=1.2)
        add_box("Plinth", (W + 4, D + 4, 12), (0, 0, 6), mat=concrete_dark, parent=root)
        # 4 horizontal reflective glass window bands wrapping the tower
        for floor_z in (24, 40, 56, 72):
            add_box(f"WinBand_{floor_z}", (W + 1.4, D + 1.4, 7.5), (0, 0, floor_z), mat=win_glass, parent=root)
        # Corner vertical concrete pillars
        for sx in (-1, 1):
            for sy in (-1, 1):
                add_box(f"Pillar_{sx}_{sy}", (12, 12, H + 1), (sx * (W / 2 - 4), sy * (D / 2 - 4), H / 2), mat=concrete_dark, parent=root)
        # Rooftop sniper deck + parapet walls + HVAC + helipad marking
        add_box("RoofDeck", (W - 4, D - 4, 2.0), (0, 0, H + 0.6), mat=roof_pad, parent=root)
        for sy in (-1, 1):
            add_box(f"ParapetX_{sy}", (W, 4, 5.5), (0, sy * (D / 2 - 2), H + 2.8), mat=concrete_dark, parent=root)
        for sx in (-1, 1):
            add_box(f"ParapetY_{sx}", (4, D, 5.5), (sx * (W / 2 - 2), 0, H + 2.8), mat=concrete_dark, parent=root)
        add_box("HVAC", (24, 16, 10), (-26, 26, H + 5), mat=steel_blue, parent=root, bevel=0.5)
        add_box("HeliStripe1", (36, 4, 0.8), (10, -8, H + 1.8), mat=c["gold"], parent=root)
        add_box("HeliStripe2", (4, 36, 0.8), (10, -8, H + 1.8), mat=c["gold"], parent=root)

    elif style == "bldg_apt":
        W, D, H = 94, 94, 68
        add_box("Body", (W, D, H), (0, 0, H / 2), mat=brick, parent=root, bevel=1.0)
        add_box("Base", (W + 3, D + 3, 10), (0, 0, 5), mat=concrete_dark, parent=root)
        for floor_z in (20, 36, 52):
            add_box(f"Win_{floor_z}", (W + 1.2, D + 1.2, 6.5), (0, 0, floor_z), mat=win_glass, parent=root)
            add_box(f"Ledge_{floor_z}", (W + 4.5, D + 4.5, 2.0), (0, 0, floor_z - 4.2), mat=concrete, parent=root)
        add_box("RoofDeck", (W - 4, D - 4, 2.0), (0, 0, H + 0.5), mat=roof_pad, parent=root)
        for sy in (-1, 1):
            add_box(f"ParX_{sy}", (W, 4, 5.0), (0, sy * (D / 2 - 2), H + 2.5), mat=concrete, parent=root)
        for sx in (-1, 1):
            add_box(f"ParY_{sx}", (4, D, 5.0), (sx * (W / 2 - 2), 0, H + 2.5), mat=concrete, parent=root)
        add_cyl("WaterTank", 9.0, 14.0, segs=12, loc=(-24, -22, H + 9), mat=steel_blue, parent=root)

    elif style == "bldg_depot":
        W, D, H = 86, 72, 38
        add_box("Body", (W, D, H), (0, 0, H / 2), mat=steel_blue, parent=root, bevel=0.8)
        add_prism("Roof", 0.65, 0.96, (W + 4, D + 4, 12), (0, 0, H + 6), mat=concrete_dark, parent=root)
        for sy in (-1, 1):
            add_box(f"Door_{sy}", (26, 2.0, 20), (0, sy * (D / 2 + 0.5), 10), mat=concrete_dark, parent=root)
        add_box("Stripe", (W + 1.2, D + 1.2, 3.2), (0, 0, H - 6), mat=c["gold"], parent=root)

    elif style == "bldg_desert_tower":
        W, D, H = 78, 78, 70
        add_box("Body", (W, D, H), (0, 0, H / 2), mat=sand, parent=root, bevel=1.2)
        for floor_z in (22, 44):
            add_box(f"Slit_{floor_z}", (W + 1.2, D + 1.2, 5.5), (0, 0, floor_z), mat=sand_dark, parent=root)
        add_box("RoofDeck", (W + 4, D + 4, 4), (0, 0, H + 1), mat=sand_dark, parent=root)
        for sy in (-1, 1):
            add_box(f"WallX_{sy}", (W + 4, 4, 6), (0, sy * (D / 2), H + 4), mat=sand, parent=root)
        for sx in (-1, 1):
            add_box(f"WallY_{sx}", (4, D + 4, 6), (sx * (W / 2), 0, H + 4), mat=sand, parent=root)

    else:  # bldg_desert_house
        W, D, H = 74, 68, 36
        add_box("Body", (W, D, H), (0, 0, H / 2), mat=sand, parent=root, bevel=1.0)
        add_box("Door", (14, 2, 18), (0, D / 2 + 0.5, 9), mat=sand_dark, parent=root)
        add_box("RoofTrim", (W + 3, D + 3, 4), (0, 0, H + 1), mat=sand_dark, parent=root)

    export_glb(filename)


def build_hq(faction, filename):
    clear_scene()
    p = palette_for(faction)
    c = common_mats()
    concrete = make_mat("HQConc", (0.36, 0.40, 0.46, 1.0), roughness=0.78, metallic=0.12)

    root = add_empty("Root")
    add_prism("Bunker", 0.78, 0.78, (96, 96, 36), (0, 0, 18), mat=concrete, parent=root)
    add_box("TeamBand", (88, 88, 6.0), (0, 0, 26), mat=p["primary"], parent=root)
    add_box("GlowTrim", (76, 76, 3.0), (0, 0, 36.5), mat=p["accent"], parent=root)
    add_cyl("RadarBase", 12, 10, segs=12, loc=(0, 0, 41), mat=p["secondary"], parent=root)
    add_box("RadarArray", (5, 36, 14), (0, 0, 52), rot=(0, -0.2, 0), mat=c["white"], parent=root)
    export_glb(filename)


def build_barricade(filename):
    clear_scene()
    c = common_mats()
    conc = make_mat("BarConc", (0.58, 0.60, 0.63, 1.0), roughness=0.86, metallic=0.05)
    black = make_mat("BarBlk", (0.12, 0.13, 0.15, 1.0), roughness=0.8, metallic=0.1)
    root = add_empty("Root")
    add_prism("Wall", 0.96, 0.48, (46, 16, 17), (0, 0, 8.5), mat=conc, parent=root)
    for i, sx in enumerate((-15, -5, 5, 15)):
        add_box(f"Haz_{i}", (7.5, 11.2, 3.4), (sx, 0, 14.2), mat=(c["gold"] if i % 2 == 0 else black), parent=root)
    export_glb(filename)


def build_rock(filename):
    clear_scene()
    rock_mat = make_mat("Rock", (0.48, 0.45, 0.41, 1.0), roughness=0.92, metallic=0.02)
    root = add_empty("Root")
    mesh = bpy.data.meshes.new("RockMesh")
    obj = bpy.data.objects.new("RockObj", mesh)
    bpy.context.collection.objects.link(obj)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=22.0)
    for i, v in enumerate(bm.verts):
        v.co.z = max(0.0, v.co.z * 0.72 + 8.0)
        n = 0.84 + ((i * 37) % 10) * 0.035
        v.co.x *= n
        v.co.y *= (1.12 - ((i * 19) % 10) * 0.025)
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = False
    obj.data.materials.append(rock_mat)
    obj.parent = root
    export_glb(filename)


def main():
    # Vehicles (5 roles x 2 teams + Player hero MBT)
    build_mbt("player", "assault", "tank_player.glb")
    build_mbt("blue", "assault", "tank_assault_blue.glb")
    build_mbt("red", "assault", "tank_assault_red.glb")
    build_mbt("blue", "cmd", "tank_cmd_blue.glb")
    build_mbt("red", "cmd", "tank_cmd_red.glb")
    build_mbt("blue", "sniper", "tank_sniper_blue.glb")
    build_mbt("red", "sniper", "tank_sniper_red.glb")
    build_scout("blue", "scout_blue.glb")
    build_scout("red", "scout_red.glb")
    build_supply_truck("blue", "supply_blue.glb")
    build_supply_truck("red", "supply_red.glb")

    # Buildings & Props
    build_building("bldg_office", "bldg_office.glb")
    build_building("bldg_apt", "bldg_apt.glb")
    build_building("bldg_depot", "bldg_depot.glb")
    build_building("bldg_desert_tower", "bldg_desert_tower.glb")
    build_building("bldg_desert_house", "bldg_desert_house.glb")
    build_hq("blue", "hq_blue.glb")
    build_hq("red", "hq_red.glb")
    build_barricade("obs_barricade.glb")
    build_rock("obs_rock.glb")
    print("ALL 20 BLENDER 3D GLB ASSETS GENERATED SUCCESSFULLY!")


if __name__ == "__main__":
    main()

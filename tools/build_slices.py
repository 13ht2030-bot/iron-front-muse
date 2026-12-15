#!/usr/bin/env python3
"""
High-craft Sprite-Stacking Asset Builder for IRON FRONT: STACKED COMMAND
Uses danielwh2/sprite-stacking's views_to_slices.py (MIT) for crisp 24-28 slice
beveled carving of Nano Banana 4-view sheets, plus hi-bit 3-tone hue-shifted
voxel buildings, HQ bunkers, supply trucks, and infantry.
"""
import json
import os
import sys
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import daniel_views_to_slices as dvs


def carve_with_daniel(raw_path, slices=28, bevel=1, shade=0.18, colours=32, top_nose="down"):
    sheet = np.array(Image.open(raw_path).convert("RGBA"))
    vol, _views = dvs.views_to_slices(
        sheet,
        top_nose=top_nose,
        side_nose="left",
        colours=colours,
        shade=shade,
        slices=slices,
        order="auto",
        bg_tol=32,
        dark_thresh=70,
        bevel=bevel,
    )
    # Trim empty bottom/top slices
    non_empty = [z for z in range(len(vol)) if vol[z, :, :, 3].any()]
    if non_empty:
        vol = vol[non_empty[0]:non_empty[-1] + 1]
    return vol


def recolor_volume_crisp(vol, mode):
    """Hue-shifted, contrast-preserving recolor that keeps dark treads, bright highlights, and glass intact."""
    out = vol.copy()
    mask = out[:, :, :, 3] > 0
    rgb = out[:, :, :, :3].astype(float)
    r, g, b = rgb[:, :, :, 0], rgb[:, :, :, 1], rgb[:, :, :, 2]
    lum = 0.299 * r + 0.587 * g + 0.114 * b

    # Preserve glass (orange/cyan) and very dark treads/outlines
    is_glass = ((r > 165) & (g > 95) & (b < 95)) | ((b > 145) & (g > 145) & (r < 115))
    is_dark = lum < 52
    armor = mask & ~is_glass & ~is_dark

    if mode == "player_olive":
        # Keep rich sunlit Nano Banana olive-green with slight crisp vibrancy boost!
        out[armor, 0] = np.clip(r[armor] * 1.04 + 4, 0, 255).astype(np.uint8)
        out[armor, 1] = np.clip(g[armor] * 1.10 + 8, 0, 255).astype(np.uint8)
        out[armor, 2] = np.clip(b[armor] * 0.98 + 4, 0, 255).astype(np.uint8)
        # Add bright cyan-white tactical stripe on turret top slices
        top_z = len(out) - 1
        ys, xs = np.nonzero(out[top_z, :, :, 3] > 0)
        if len(ys) > 0:
            cy, cx = int(ys.mean()), int(xs.mean())
            for z in range(max(0, len(out) - 3), len(out)):
                for y in range(max(0, cy - 2), min(out.shape[1], cy + 3)):
                    for x in range(max(0, cx - 2), min(out.shape[2], cx + 3)):
                        if out[z, y, x, 3] > 0:
                            out[z, y, x, :3] = (56, 224, 255)
    elif mode == "ally_blue":
        # Crisp bright Advance-Wars style cobalt/sky-blue with strong highlight contrast
        norm = np.clip((lum - 45) / 165.0, 0.0, 1.25)
        nr = np.clip(28 + norm * 88, 0, 255)
        ng = np.clip(82 + norm * 138, 0, 255)
        nb = np.clip(145 + norm * 115, 0, 255)
        out[armor, 0] = nr[armor].astype(np.uint8)
        out[armor, 1] = ng[armor].astype(np.uint8)
        out[armor, 2] = nb[armor].astype(np.uint8)
    elif mode == "enemy_red":
        # Crisp bright crimson-scarlet with warm orange-red highlights
        norm = np.clip((lum - 45) / 165.0, 0.0, 1.25)
        nr = np.clip(142 + norm * 118, 0, 255)
        ng = np.clip(32 + norm * 72, 0, 255)
        nb = np.clip(36 + norm * 58, 0, 255)
        out[armor, 0] = nr[armor].astype(np.uint8)
        out[armor, 1] = ng[armor].astype(np.uint8)
        out[armor, 2] = nb[armor].astype(np.uint8)
    return out


def add_command_antenna(vol, gold_color=(250, 214, 36)):
    """Add crisp gold command cupola trim & tall glowing antenna mast."""
    H, L, W, _ = vol.shape
    extra = np.zeros((7, L, W, 4), dtype=np.uint8)
    top_slice = vol[-1]
    ys, xs = np.nonzero(top_slice[:, :, 3] > 0)
    cy, cx = (int(ys.mean()), int(xs.mean())) if len(ys) > 0 else (L // 2, W // 2)
    for y, x in zip(ys, xs):
        if abs(y - cy) <= 3 and abs(x - cx) <= 3:
            vol[-1, y, x, :3] = gold_color
    ax = min(W - 3, cx + 3)
    ay = max(2, cy - 3)
    for z in range(7):
        if z < 5:
            extra[z, ay:ay + 2, ax:ax + 2] = (230, 238, 248, 255)
        if z >= 4:
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    if abs(dy) + abs(dx) <= 1:
                        extra[z, np.clip(ay + dy, 0, L - 1), np.clip(ax + dx, 0, W - 1)] = (*gold_color, 255)
    return np.concatenate([vol, extra], axis=0)


def make_building_volume(W, L, H, wall_col, trim_col, roof_col, win_col, win_hi):
    """Hi-bit 3-tone hue-shifted voxel building with sunlit parapet, glowing specular windows & HVAC."""
    vol = np.zeros((H, L, W, 4), dtype=np.uint8)
    for z in range(H):
        t = z / max(1, H - 1)
        # Hue-shifted vertical shading: cooler deeper base -> warmer bright top
        wc = (
            int(np.clip(wall_col[0] * (0.76 + 0.28 * t), 0, 255)),
            int(np.clip(wall_col[1] * (0.77 + 0.26 * t), 0, 255)),
            int(np.clip(wall_col[2] * (0.82 + 0.20 * t), 0, 255)),
        )
        tc = (
            int(np.clip(trim_col[0] * (0.78 + 0.24 * t), 0, 255)),
            int(np.clip(trim_col[1] * (0.78 + 0.24 * t), 0, 255)),
            int(np.clip(trim_col[2] * (0.82 + 0.20 * t), 0, 255)),
        )
        core = (int(wall_col[0] * 0.58), int(wall_col[1] * 0.55), int(wall_col[2] * 0.52), 255)
        vol[z, 1:L - 1, 1:W - 1] = core

        if z < H - 3:
            vol[z, 0, :] = (*wc, 255)
            vol[z, L - 1, :] = (*wc, 255)
            vol[z, :, 0] = (*wc, 255)
            vol[z, :, W - 1] = (*wc, 255)
            # Crisp floor cornice ledges every 5 slices
            if z % 5 == 0:
                vol[z, 0, :] = (*tc, 255)
                vol[z, L - 1, :] = (*tc, 255)
                vol[z, :, 0] = (*tc, 255)
                vol[z, :, W - 1] = (*tc, 255)
            elif z % 5 in (2, 3) and z > 1:
                wcol = win_hi if z % 5 == 3 else win_col
                for x in range(3, W - 3, 5):
                    vol[z, 0, x:x + 3] = (*wcol, 255)
                    vol[z, L - 1, x:x + 3] = (*wcol, 255)
                for y in range(3, L - 3, 5):
                    vol[z, y:y + 3, 0] = (*wcol, 255)
                    vol[z, y:y + 3, W - 1] = (*wcol, 255)
        elif z == H - 3:
            vol[z, :, :] = (*roof_col, 255)
            vol[z, 0, :] = (*tc, 255)
            vol[z, L - 1, :] = (*tc, 255)
            vol[z, :, 0] = (*tc, 255)
            vol[z, :, W - 1] = (*tc, 255)
        else:
            # Raised parapet + rooftop HVAC & skylight
            vol[z, 0, :] = (*tc, 255)
            vol[z, L - 1, :] = (*tc, 255)
            vol[z, :, 0] = (*tc, 255)
            vol[z, :, W - 1] = (*tc, 255)
            ac_x, ac_y = W // 3, L // 3
            vol[z, ac_y:ac_y + 5, ac_x:ac_x + 6] = (182, 194, 208, 255)
    return vol


def make_hq_volume(faction="ally"):
    W, L, H = 40, 40, 26
    if faction == "ally":
        wall = (78, 138, 188)
        trim = (56, 208, 255)
        roof = (58, 92, 122)
    else:
        wall = (184, 68, 68)
        trim = (255, 132, 118)
        roof = (112, 46, 48)
    vol = np.zeros((H, L, W, 4), dtype=np.uint8)
    for z in range(H):
        inset = 0 if z < 13 else (3 if z < 20 else 7)
        shade = 0.76 + 0.24 * (z / (H - 1))
        wc = tuple(int(c * shade) for c in wall)
        rc = tuple(int(c * shade) for c in roof)
        if z < 20:
            vol[z, inset:L - inset, inset:W - inset] = (*rc, 255)
            vol[z, inset, inset:W - inset] = (*wc, 255)
            vol[z, L - 1 - inset, inset:W - inset] = (*wc, 255)
            vol[z, inset:L - inset, inset] = (*wc, 255)
            vol[z, inset:L - inset, W - 1 - inset] = (*wc, 255)
            if z in (11, 12, 18, 19):
                vol[z, inset, inset + 2:W - inset - 2] = (*trim, 255)
                vol[z, L - 1 - inset, inset + 2:W - inset - 2] = (*trim, 255)
                vol[z, inset + 2:L - inset - 2, inset] = (*trim, 255)
                vol[z, inset + 2:L - inset - 2, W - 1 - inset] = (*trim, 255)
        else:
            r_rad = 7 - (z - 20)
            cy, cx = L // 2, W // 2
            for y in range(L):
                for x in range(W):
                    if (y - cy) ** 2 + (x - cx) ** 2 <= r_rad ** 2:
                        vol[z, y, x] = (*trim, 255) if z >= 23 else (*wc, 255)
    return vol


def make_infantry_volume(faction="ally"):
    W, L, H = 12, 12, 15
    vol = np.zeros((H, L, W, 4), dtype=np.uint8)
    if faction == "ally":
        body = (58, 152, 224)
        helmet = (118, 212, 255)
        pants = (46, 78, 108)
    else:
        body = (218, 66, 66)
        helmet = (255, 118, 98)
        pants = (88, 42, 46)
    skin = (242, 202, 162)
    gun = (38, 42, 48)
    for z in range(0, 5):
        vol[z, 5:7, 3:5] = (*pants, 255)
        vol[z, 5:7, 7:9] = (*pants, 255)
    for z in range(5, 10):
        vol[z, 3:8, 3:9] = (*body, 255)
        vol[z, 2:4, 4:8] = (int(body[0] * 0.72), int(body[1] * 0.72), int(body[2] * 0.72), 255)
        if z in (7, 8):
            vol[z, 7:12, 7:9] = (*gun, 255)
    for z in range(10, 12):
        vol[z, 4:8, 4:8] = (*skin, 255)
    for z in range(12, 14):
        vol[z, 3:9, 3:9] = (*helmet, 255)
    vol[14, 4:8, 4:8] = (*helmet, 255)
    return vol


def make_supply_truck_volume(faction="ally"):
    W, L, H = 24, 38, 18
    vol = np.zeros((H, L, W, 4), dtype=np.uint8)
    if faction == "ally":
        cab = (54, 152, 224)
        tarp = (138, 184, 162)
        tarp_hi = (168, 212, 188)
        stripe = (74, 240, 138)
    else:
        cab = (210, 64, 64)
        tarp = (182, 138, 104)
        tarp_hi = (212, 168, 128)
        stripe = (255, 216, 48)
    tire = (34, 38, 44)
    hub = (112, 120, 132)
    glass = (148, 228, 255)
    chassis = (56, 64, 74)

    for z in range(0, 5):
        vol[z, 3:35, 4:20] = (*chassis, 255)
        for wy in (5, 15, 28):
            vol[z, wy:wy + 5, 1:5] = (*tire, 255)
            vol[z, wy:wy + 5, 19:23] = (*tire, 255)
            if z == 2:
                vol[z, wy + 1:wy + 4, 1] = (*hub, 255)
                vol[z, wy + 1:wy + 4, 22] = (*hub, 255)
    for z in range(5, 13):
        shade = 0.82 + 0.22 * ((z - 5) / 7)
        cc = tuple(int(np.clip(c * shade, 0, 255)) for c in cab)
        tc = tuple(int(np.clip(c * shade, 0, 255)) for c in tarp)
        vol[z, 24:36, 3:21] = (*cc, 255)
        if z in (8, 9, 10):
            vol[z, 32:36, 5:19] = (*glass, 255)
        vol[z, 2:23, 2:22] = (*tc, 255)
        if z in (8, 9):
            vol[z, 3:22, 2] = (*stripe, 255)
            vol[z, 3:22, 21] = (*stripe, 255)
    for z in range(13, 18):
        ins = max(0, z - 13)
        col = tarp_hi if z >= 16 else tarp
        vol[z, 3:22, 2 + ins:22 - ins] = (*col, 255)
    vol[17, 9:16, 11:13] = (*stripe, 255)
    vol[17, 11:14, 9:15] = (*stripe, 255)
    return vol


def make_barricade_volume():
    """Concrete anti-tank barrier with yellow/black hazard stripes & sandbags (28x14x11)."""
    W, L, H = 28, 14, 11
    vol = np.zeros((H, L, W, 4), dtype=np.uint8)
    for z in range(H):
        ins_y = 0 if z < 4 else (2 if z < 8 else 4)
        shade = 0.78 + 0.22 * (z / (H - 1))
        conc = (int(188 * shade), int(192 * shade), int(196 * shade), 255)
        vol[z, ins_y:L - ins_y, 1:W - 1] = conc
        # High-visibility yellow/black hazard stripes on mid slices
        if z in (4, 5, 6):
            for x in range(2, W - 2):
                stripe = (245, 198, 28, 255) if ((x // 4) % 2 == 0) else (36, 40, 46, 255)
                vol[z, ins_y, x] = stripe
                vol[z, L - 1 - ins_y, x] = stripe
    return vol


def make_rock_volume():
    """Chunky sunlit sandstone rock boulder for desert/urban cover (24x22x16)."""
    W, L, H = 24, 22, 16
    vol = np.zeros((H, L, W, 4), dtype=np.uint8)
    cy, cx = L / 2.0, W / 2.0
    for z in range(H):
        t = z / (H - 1)
        r_scale = 1.0 - 0.55 * (t ** 1.4)
        col = (
            int(np.clip(176 + 48 * t, 0, 255)),
            int(np.clip(142 + 42 * t, 0, 255)),
            int(np.clip(104 + 32 * t, 0, 255)),
            255,
        )
        for y in range(L):
            for x in range(W):
                nx = (x - cx) / (W * 0.46 * r_scale)
                ny = (y - cy) / (L * 0.46 * r_scale)
                # Slightly craggy diamond/ellipse rock
                if nx * nx + ny * ny + 0.14 * np.sin(x * 0.8 + z * 0.5) <= 1.0:
                    vol[z, y, x] = col
    return vol


def save_slice_strip(vol, out_path):
    strip = np.concatenate(list(vol), axis=1)
    Image.fromarray(strip, "RGBA").save(out_path)
    return {
        "file": os.path.basename(out_path),
        "sliceWidth": int(vol.shape[2]),
        "sliceHeight": int(vol.shape[1]),
        "sliceCount": int(vol.shape[0]),
    }


def main():
    root = "/home/antigravity/iron-front"
    raw_dir = os.path.join(root, "assets/raw")
    out_dir = os.path.join(root, "assets/slices")
    os.makedirs(out_dir, exist_ok=True)

    manifest = {}

    print("Carving hi-bit 28-slice Tank via danielwh2/sprite-stacking...")
    tank_vol = carve_with_daniel(os.path.join(raw_dir, "tank_4view.jpg"), slices=28, bevel=1, shade=0.18, colours=32)
    split_z = int(tank_vol.shape[0] * 0.56)
    hull_base = tank_vol[:split_z]
    turret_base = tank_vol[split_z:]

    for name, vol in [
        ("tank_player_hull", recolor_volume_crisp(hull_base, "player_olive")),
        ("tank_player_turret", recolor_volume_crisp(turret_base, "player_olive")),
        ("tank_ally", recolor_volume_crisp(tank_vol, "ally_blue")),
        ("tank_enemy", recolor_volume_crisp(tank_vol, "enemy_red")),
        ("cmd_ally", add_command_antenna(recolor_volume_crisp(tank_vol, "ally_blue"), (56, 224, 255))),
        ("cmd_enemy", add_command_antenna(recolor_volume_crisp(tank_vol, "enemy_red"), (250, 214, 36))),
    ]:
        manifest[name] = save_slice_strip(vol, os.path.join(out_dir, f"{name}_slices.png"))

    print("Carving hi-bit 22-slice Helicopter via danielwh2/sprite-stacking...")
    heli_vol = carve_with_daniel(os.path.join(raw_dir, "heli_4view.jpg"), slices=22, bevel=1, shade=0.18, colours=32)
    for name, vol in [
        ("heli_ally", recolor_volume_crisp(heli_vol, "ally_blue")),
        ("heli_enemy", recolor_volume_crisp(heli_vol, "enemy_red")),
    ]:
        manifest[name] = save_slice_strip(vol, os.path.join(out_dir, f"{name}_slices.png"))

    print("Carving hi-bit 18-slice Fighter Jet via danielwh2/sprite-stacking...")
    jet_vol = carve_with_daniel(os.path.join(raw_dir, "jet_4view.jpg"), slices=18, bevel=1, shade=0.16, colours=28)
    for name, vol in [
        ("jet_ally", recolor_volume_crisp(jet_vol, "ally_blue")),
        ("jet_enemy", recolor_volume_crisp(jet_vol, "enemy_red")),
    ]:
        manifest[name] = save_slice_strip(vol, os.path.join(out_dir, f"{name}_slices.png"))

    print("Generating hi-bit sunlit buildings, HQ, supply trucks & infantry...")
    bldg_specs = [
        ("bldg_apt", 30, 30, 26, (224, 212, 192), (174, 164, 148), (138, 142, 148), (64, 108, 148), (132, 198, 242)),
        ("bldg_office", 28, 28, 34, (176, 196, 214), (128, 152, 174), (112, 128, 146), (82, 156, 212), (168, 228, 255)),
        ("bldg_depot", 36, 28, 18, (206, 174, 146), (156, 128, 106), (128, 120, 114), (66, 82, 96), (122, 154, 178)),
        ("bldg_desert_house", 30, 28, 19, (238, 206, 156), (196, 162, 114), (214, 182, 134), (82, 62, 48), (124, 96, 74)),
        ("bldg_desert_tower", 26, 26, 28, (228, 190, 136), (184, 146, 98), (198, 162, 114), (74, 56, 44), (118, 92, 72)),
    ]
    for name, w, l, h, wc, tc, rc, winc, winh in bldg_specs:
        vol = make_building_volume(w, l, h, wc, tc, rc, winc, winh)
        manifest[name] = save_slice_strip(vol, os.path.join(out_dir, f"{name}_slices.png"))

    for faction in ("ally", "enemy"):
        manifest[f"hq_{faction}"] = save_slice_strip(make_hq_volume(faction), os.path.join(out_dir, f"hq_{faction}_slices.png"))
        manifest[f"supply_{faction}"] = save_slice_strip(make_supply_truck_volume(faction), os.path.join(out_dir, f"supply_{faction}_slices.png"))
        manifest[f"inf_{faction}"] = save_slice_strip(make_infantry_volume(faction), os.path.join(out_dir, f"inf_{faction}_slices.png"))

    manifest["obs_barricade"] = save_slice_strip(make_barricade_volume(), os.path.join(out_dir, "obs_barricade_slices.png"))
    manifest["obs_rock"] = save_slice_strip(make_rock_volume(), os.path.join(out_dir, "obs_rock_slices.png"))

    with open(os.path.join(out_dir, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=2)
    print(f"Done! Built {len(manifest)} hi-bit slice sheets -> {out_dir}")


if __name__ == "__main__":
    main()

/**
 * SpriteStackEngine (Step 2 Optimized)
 * - Loads horizontal voxel slice strips carved from 4-view orthographic sheets
 * - Pre-bakes 48-angle stacked sprite atlases with crisp 1px outer outline
 * - Pre-bakes 4 damage stages (100%, 70%, 40%, 15%) for destructible buildings
 *   so crumbling urban & desert skylines stay locked at 60fps even in 230-unit brawls!
 */

export class SpriteStackEngine {
  constructor() {
    this.assets = {};
    this.anglesCount = 48; // 7.5 deg step
    this.squash = 0.50;    // Solid 3D TPS pitch without flattening roofs
    this.spacing = 0.92;   // <= 1.0 eliminates horizontal Venetian-blind gaps!
    this.bldgDamageStages = [1.0, 0.7, 0.4, 0.16];
  }

  async loadAll(basePath = 'assets/slices') {
    const res = await fetch(`${basePath}/manifest.json`);
    const manifest = await res.json();
    const entries = Object.entries(manifest);
    await Promise.all(entries.map(([key, meta]) => this._loadOne(key, `${basePath}/${meta.file}`, meta)));
    this._bakeCaches();
  }

  _loadOne(key, url, meta) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        this.assets[key] = {
          img,
          w: meta.sliceWidth,
          h: meta.sliceHeight,
          count: meta.sliceCount,
          cache: null,
          damageCaches: null,
          cellW: 0,
          cellH: 0,
          anchorY: 0,
        };
        resolve();
      };
      img.onerror = reject;
      img.src = url;
    });
  }

  _bakeSingleSheet(key, asset, maxSlices) {
    const maxDim = Math.ceil(Math.hypot(asset.w, asset.h)) + 6;
    const stackLift = Math.ceil(asset.count * this.spacing) + 6;
    const cellW = maxDim;
    const cellH = Math.ceil(maxDim * this.squash) + stackLift + 4;
    const anchorY = cellH - Math.ceil(maxDim * this.squash * 0.5) - 3;

    const sheet = document.createElement('canvas');
    sheet.width = cellW * this.anglesCount;
    sheet.height = cellH;
    const sctx = sheet.getContext('2d', { willReadFrequently: true });
    sctx.imageSmoothingEnabled = false;

    const tmp = document.createElement('canvas');
    tmp.width = cellW;
    tmp.height = cellH;
    const tctx = tmp.getContext('2d', { willReadFrequently: true });
    tctx.imageSmoothingEnabled = false;

    for (let i = 0; i < this.anglesCount; i++) {
      const angle = (i / this.anglesCount) * Math.PI * 2;
      tctx.clearRect(0, 0, cellW, cellH);
      this.drawStackLive(tctx, key, cellW / 2, anchorY, angle, 1.0, maxSlices);
      this._applyOuterOutline(tctx, cellW, cellH);
      sctx.drawImage(tmp, i * cellW, 0);
    }

    return { sheet, cellW, cellH, anchorY };
  }

  _bakeCaches() {
    for (const [key, asset] of Object.entries(this.assets)) {
      if (key.startsWith('tank_player_')) continue;
      const full = this._bakeSingleSheet(key, asset, asset.count);
      asset.cache = full.sheet;
      asset.cellW = full.cellW;
      asset.cellH = full.cellH;
      asset.anchorY = full.anchorY;

      // Pre-bake 4 damage stages for destructible buildings -> 1 drawImage per damaged building!
      if (key.startsWith('bldg_')) {
        asset.damageCaches = [full.sheet];
        for (let s = 1; s < this.bldgDamageStages.length; s++) {
          const vis = Math.max(2, Math.ceil(asset.count * this.bldgDamageStages[s]));
          asset.damageCaches.push(this._bakeSingleSheet(key, asset, vis).sheet);
        }
      }
    }
  }

  _applyOuterOutline(ctx, w, h) {
    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    const out = new Uint8ClampedArray(d);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = (y * w + x) * 4;
        if (d[idx + 3] > 0) continue;
        if (
          d[((y - 1) * w + x) * 4 + 3] > 128 ||
          d[((y + 1) * w + x) * 4 + 3] > 128 ||
          d[(y * w + x - 1) * 4 + 3] > 128 ||
          d[(y * w + x + 1) * 4 + 3] > 128
        ) {
          out[idx] = 18;
          out[idx + 1] = 22;
          out[idx + 2] = 28;
          out[idx + 3] = 215;
        }
      }
    }
    imgData.data.set(out);
    ctx.putImageData(imgData, 0, 0);
  }

  drawStackLive(ctx, key, sx, sy, turn, scale = 1.0, maxSlices = null, baseLiftPx = 0) {
    const asset = this.assets[key];
    if (!asset) return;
    const count = maxSlices == null ? asset.count : Math.max(1, Math.min(asset.count, maxSlices));
    const { img, w, h } = asset;
    const hw = -Math.floor(w / 2);
    const hh = -Math.floor(h / 2);
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    const sq = this.squash;
    const step = this.spacing * scale;

    ctx.save();
    for (let z = 0; z < count; z++) {
      const liftY = sy - Math.round(z * step + baseLiftPx);
      ctx.setTransform(
        cos * scale,
        sin * scale * sq,
        -sin * scale,
        cos * scale * sq,
        Math.round(sx),
        Math.round(liftY)
      );
      ctx.drawImage(img, z * w, 0, w, h, hw, hh, w, h);
    }
    ctx.restore();
  }

  drawStackCached(ctx, key, sx, sy, turn, scale = 1.0, hpRatio = 1.0) {
    const asset = this.assets[key];
    if (!asset || !asset.cache) {
      this.drawStackLive(ctx, key, sx, sy, turn, scale);
      return;
    }
    let sheet = asset.cache;
    if (asset.damageCaches && hpRatio < 0.99) {
      const stage = hpRatio > 0.72 ? 0 : hpRatio > 0.45 ? 1 : hpRatio > 0.22 ? 2 : 3;
      sheet = asset.damageCaches[stage];
    }
    let norm = turn % (Math.PI * 2);
    if (norm < 0) norm += Math.PI * 2;
    const idx = Math.round((norm / (Math.PI * 2)) * this.anglesCount) % this.anglesCount;
    const dw = Math.round(asset.cellW * scale);
    const dh = Math.round(asset.cellH * scale);
    const dx = Math.round(sx - dw / 2);
    const dy = Math.round(sy - asset.anchorY * scale);
    ctx.drawImage(
      sheet,
      idx * asset.cellW, 0, asset.cellW, asset.cellH,
      dx, dy, dw, dh
    );
  }
}

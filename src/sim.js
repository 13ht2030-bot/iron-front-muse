/**
 * Core Simulation Engine (Step 2 Full Edition)
 * - 220+ active AI units: Infantry, Tanks, Command Tanks, Supply Trucks, Attack Helis, Fighter Jets
 * - Core Systems:
 *   1) Command Network & Morale Cascade (Radio Links + Decapitation Rout + Player Iron Rally)
 *   2) Supply Lines x Destructible Terrain (Supply Trucks, Ammo/Fuel depletion, Rubble Slowdown, Cook-Offs)
 *   3) Combined Arms + Dynamic Weather (Clear / Rain / Night / Sandstorm)
 * - Meta-Progression: 4 Chassis, 4 Permanent Doctrines, Threat Levels 1-5
 */

import { WORLD_SIZE } from './mapGen.js';
import { getSelectedChassis, getThreatConfig } from './meta.js';

export const UPGRADES = [
  {
    id: 'ap_pierce',
    cat: '主砲 / MAIN GUN',
    name: '徹甲貫通弾 (AP SABOT)',
    desc: '主砲が敵や建物を貫通し、対指揮戦車ダメージ+40%。',
    syn: 'シナジー: 偵察ドローンと併用で指揮戦車への貫通火力+70%',
  },
  {
    id: 'he_demo',
    cat: '主砲 / MAIN GUN',
    name: '榴弾デモリション (HE SHELL)',
    desc: '着弾時に広範囲爆風。歩兵掃討と建物破壊力が大幅UP。',
    syn: 'シナジー: 瓦礫ショックと併用で建物破壊時に敵大軍を即潰走',
  },
  {
    id: 'twin_cannon',
    cat: '主砲 / MAIN GUN',
    name: '二連装自動装填 (TWIN AUTO)',
    desc: '主砲が2連射になり、リロード速度+22%。',
    syn: 'シナジー: 旗艦アンテナと併用で味方撃破ごとに連射加速',
  },
  {
    id: 'auto_aa',
    cat: '副武装 / SECONDARY',
    name: '自動対空機銃 (AUTO FLAK)',
    desc: '頭上の敵ヘリ・戦闘機を自動でロックオン迎撃する。',
    syn: 'シナジー: 航空機撃墜ごとに味方全体の士気+18%',
  },
  {
    id: 'coax_mg',
    cat: '副武装 / SECONDARY',
    name: '同軸機関銃 (COAXIAL MG)',
    desc: '射程内の敵歩兵へ高速で機関銃を自動掃射する。',
    syn: 'シナジー: 歩兵への制圧効果で敵士気を高速低下',
  },
  {
    id: 'flagship',
    cat: '指揮 / COMMAND',
    name: '旗艦無線アンテナ (FLAGSHIP)',
    desc: 'プレイヤーの鉄の楔オーラ範囲+55%＆味方火力バフ強化。',
    syn: 'シナジー: 鉄の楔内の味方が敵を倒すと自車XP+50%',
  },
  {
    id: 'recon_drone',
    cat: '指揮 / COMMAND',
    name: '戦術偵察ドローン (RECON)',
    desc: '全敵指揮戦車＆敵補給トラックにマーカー表示＆与ダメ+35%。',
    syn: 'シナジー: AP貫通弾と併用で遠距離からの指揮車・補給車暗殺',
  },
  {
    id: 'rubble_shock',
    cat: '地形 / TERRAIN',
    name: '瓦礫ショック波 (RUBBLE SHOCK)',
    desc: '建物を崩壊させると周囲230mの敵へ大ダメージ＆士気-60。',
    syn: 'シナジー: HE榴弾と併用で市街・集落の制圧力が劇的向上',
  },
  {
    id: 'dozer_ram',
    cat: '車体 / CHASSIS',
    name: 'ドーザーブレード (DOZER)',
    desc: '体当たりで敵歩兵を蹴散らし、ブースト速度+30%＆被ダメ-20%。',
    syn: 'シナジー: 突撃時に周囲の味方士気を一気に回復',
  },
  {
    id: 'repair_aura',
    cat: '車体 / CHASSIS',
    name: '野戦修理オーラ (FIELD REPAIR)',
    desc: '自車と周囲の味方戦車を毎秒自動修復＆弾薬微補給。最大HP+35%。',
    syn: 'シナジー: 旗艦アンテナと併用で不沈の移動要塞化',
  },
];

class SpatialGrid {
  constructor(cellSize = 140) {
    this.cellSize = cellSize;
    this.map = new Map();
  }
  clear() {
    this.map.clear();
  }
  _key(cx, cy) {
    return (cx + 100) * 1000 + (cy + 100);
  }
  insert(u) {
    const cx = Math.floor(u.x / this.cellSize);
    const cy = Math.floor(u.y / this.cellSize);
    const k = this._key(cx, cy);
    let arr = this.map.get(k);
    if (!arr) {
      arr = [];
      this.map.set(k, arr);
    }
    arr.push(u);
  }
  query(x, y, radius, out = []) {
    out.length = 0;
    const r = Math.ceil(radius / this.cellSize);
    const cx0 = Math.floor(x / this.cellSize);
    const cy0 = Math.floor(y / this.cellSize);
    const r2 = radius * radius;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const arr = this.map.get(this._key(cx0 + dx, cy0 + dy));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const u = arr[i];
          const ddx = u.x - x;
          const ddy = u.y - y;
          if (ddx * ddx + ddy * ddy <= r2) out.push(u);
        }
      }
    }
    return out;
  }
}

export class GameSim {
  constructor(operation, meta, callbacks) {
    this.op = operation;
    this.meta = meta;
    this.chassis = getSelectedChassis(meta);
    this.threat = getThreatConfig(meta.selectedThreat);
    this.cb = callbacks;

    this.grid = new SpatialGrid(140);
    this.queryBuf = [];
    this.units = [];
    this.bullets = [];
    this.particles = [];
    this.radioLinks = [];
    this.supplyLinks = [];
    this.nextUnitId = 1;

    this.time = 0;
    this.allyTickets = 900;
    this.enemyTickets = Math.round(900 * (0.92 + this.threat.lv * 0.08));
    this.maxAllyTickets = 900;
    this.maxEnemyTickets = this.enemyTickets;
    this.ended = false;
    this.winner = null;

    this.hitstop = 0;
    this.sandstormPulse = 0; // Desert dynamic sandstorm waves

    // Capture The Flag (CTF) mode state
    this.flagScore = { ally: 0, enemy: 0 };
    this.flagWinTarget = 3;
    this.flags = {
      ally: { x: operation.allyHQ.x, y: operation.allyHQ.y - 68, homeX: operation.allyHQ.x, homeY: operation.allyHQ.y - 68, state: 'HOME', carrier: null },
      enemy: { x: operation.enemyHQ.x, y: operation.enemyHQ.y + 68, homeX: operation.enemyHQ.x, homeY: operation.enemyHQ.y + 68, state: 'HOME', carrier: null },
    };

    this.stats = {
      kills: 0,
      cmdKills: 0,
      supplyKills: 0,
      buildingsDestroyed: 0,
      rallies: 0,
      maxRoutedAtOnce: 0,
      routedNow: 0,
      lowAmmoEnemy: 0,
    };

    const armorMult = 1 + (meta.doctrines.armor || 0) * 0.15;
    const signalMult = 1 + (meta.doctrines.signal || 0) * 0.15;
    const maxHp = Math.round(this.chassis.hp * armorMult);

    this.player = {
      x: operation.allyHQ.x,
      y: operation.allyHQ.y - 110,
      vx: 0,
      vy: 0,
      hullAngle: -Math.PI / 2,
      turretAngle: -Math.PI / 2,
      hp: maxHp,
      maxHp,
      baseSpeed: this.chassis.speed,
      turnRate: this.chassis.turnRate,
      cannonDmg: this.chassis.cannonDmg,
      baseReload: this.chassis.reload,
      baseBoostCd: this.chassis.boostCd,
      radius: 22,
      reload: 0,
      aaReload: 0,
      mgReload: 0,
      boostCd: 0,
      boostTime: 0,
      alive: true,
      respawnTimer: 0,
      level: 1,
      xp: (meta.doctrines.drop_pod || 0) * 40,
      nextXp: 85,
      xpMult: signalMult,
      mods: new Set(this.chassis.startMods),
      rallyRadius: Math.round(230 * signalMult),
      rallyCount: 0,
    };

    this.waveTimer = 3.5;
    this.airTimer = 6.0;
    this.screenShake = 0;

    this._spawnInitialArmies();
  }

  _spawnInitialArmies() {
    const logiLv = this.meta.doctrines.logistics || 0;
    for (const faction of ['ally', 'enemy']) {
      const isAlly = faction === 'ally';
      const baseY = isAlly ? WORLD_SIZE - 420 : 420;
      const midY = isAlly ? WORLD_SIZE * 0.68 : WORLD_SIZE * 0.32;

      // 5 Command Tanks per side
      for (let i = 0; i < 5; i++) {
        const laneX = 420 + (i / 4) * (WORLD_SIZE - 840);
        this.spawnUnit('cmd', faction, laneX, baseY + (Math.random() - 0.5) * 140);
      }
      // 4 Supply Trucks per side (+ logistics doctrine for ally)
      const supplyCount = isAlly ? 4 + logiLv : 4;
      for (let i = 0; i < supplyCount; i++) {
        const rx = this.op.vRoads[i % this.op.vRoads.length];
        this.spawnUnit('supply', faction, rx + (Math.random() - 0.5) * 40, baseY + (isAlly ? 60 : -60));
      }
      // 22 Main Battle Tanks per side
      const tankCount = isAlly ? 22 : Math.round(22 * (0.9 + this.threat.lv * 0.1));
      for (let i = 0; i < tankCount; i++) {
        const x = 280 + Math.random() * (WORLD_SIZE - 560);
        const y = midY + (Math.random() - 0.5) * 320;
        this.spawnUnit('tank', faction, x, y);
      }
      // 76 Infantry per side
      for (let i = 0; i < 76; i++) {
        const x = 240 + Math.random() * (WORLD_SIZE - 480);
        const y = midY + (Math.random() - 0.5) * 460;
        this.spawnUnit('inf', faction, x, y);
      }
      // Helicopters & Fighter Jets
      const heliCount = !isAlly && this.op.directive.airMult > 1.2 ? 6 : 4;
      for (let i = 0; i < heliCount; i++) {
        this.spawnUnit('heli', faction, 360 + Math.random() * (WORLD_SIZE - 720), baseY);
      }
      const jetCount = !isAlly && this.op.directive.airMult > 1.2 ? 3 : 2;
      for (let i = 0; i < jetCount; i++) {
        this.spawnUnit('jet', faction, 300 + Math.random() * (WORLD_SIZE - 600), isAlly ? WORLD_SIZE - 120 : 120);
      }
    }
  }

  spawnUnit(type, faction, x, y) {
    const dir = this.op.directive;
    const isAlly = faction === 'ally';
    const eMult = isAlly ? 1.0 : this.threat.enemyMult;
    const logiSpd = isAlly ? 1 + (this.meta.doctrines.logistics || 0) * 0.2 : 1.0;

    let hp = 46, speed = 48, range = 190, fireCd = 1.05, dmg = 5, radius = 8, alt = 0, scale = 1.75;

    if (type === 'inf') {
      hp = Math.round(46 * eMult); speed = 48; range = 190; fireCd = 1.05; dmg = 5; radius = 8; scale = 1.75;
    } else if (type === 'tank') {
      hp = Math.round(170 * eMult); speed = 64; range = 290; fireCd = 1.95; dmg = 22; radius = 18; scale = 1.85;
    } else if (type === 'cmd') {
      hp = Math.round(280 * (isAlly ? 1.0 : dir.cmdHpMult * eMult));
      speed = 54; range = 300; fireCd = 1.85; dmg = 18; radius = 21; scale = 2.05;
    } else if (type === 'supply') {
      hp = 125; speed = 78 * logiSpd; range = 0; fireCd = 99; dmg = 0; radius = 17; scale = 1.85;
    } else if (type === 'heli') {
      hp = Math.round(135 * eMult); speed = 115; range = 310; fireCd = 1.1; dmg = 14; radius = 19; alt = 42; scale = 1.85;
    } else if (type === 'jet') {
      hp = Math.round(110 * eMult); speed = 260; range = 360; fireCd = 1.5; dmg = 28; radius = 20; alt = 76; scale = 1.9;
    }

    const cmdNamesAlly = ['Muse-Alpha', 'Muse-Logi', 'Muse-Echo', 'Muse-Viper', 'Muse-Nova'];
    const cmdNamesEnemy = ['Muse-Bastion', 'Muse-Zero', 'Muse-Sniper', 'Muse-Flak', 'Muse-Omega'];
    const callsign = type === 'cmd'
      ? (isAlly ? cmdNamesAlly[this.nextUnitId % cmdNamesAlly.length] : cmdNamesEnemy[this.nextUnitId % cmdNamesEnemy.length])
      : '';

    const u = {
      id: this.nextUnitId++,
      type,
      faction,
      callsign,
      x: Math.max(80, Math.min(WORLD_SIZE - 80, x)),
      y: Math.max(80, Math.min(WORLD_SIZE - 80, y)),
      vx: 0,
      vy: 0,
      angle: isAlly ? -Math.PI / 2 : Math.PI / 2,
      hp,
      maxHp: hp,
      speed,
      range,
      fireCd,
      reload: Math.random() * Math.min(2, fireCd),
      dmg,
      radius,
      alt,
      scale,
      morale: 100,
      supply: 100, // Ammo & Fuel (0..100)
      cargo: type === 'supply' ? 100 : 0, // Supply truck payload
      returning: false,
      state: 'ADVANCE',
      cmdLinked: false,
      ralliedTimer: 0,
      targetSector: Math.floor(Math.random() * 3),
      dead: false,
      rotorPhase: Math.random() * Math.PI * 2,
      hitFlash: 0,
    };
    this.units.push(u);
    return u;
  }

  applyUpgrade(id) {
    const p = this.player;
    p.mods.add(id);
    if (id === 'flagship') p.rallyRadius = Math.round(p.rallyRadius * 1.5);
    if (id === 'repair_aura') {
      p.maxHp = Math.round(p.maxHp * 1.35);
      p.hp = Math.min(p.maxHp, p.hp + 130);
    }
    this.cb.onEvent(`モジュール装備: ${UPGRADES.find((u) => u.id === id)?.name || id}`, 'ally');
  }

  getUpgradeChoices() {
    const pool = UPGRADES.filter((u) => !this.player.mods.has(u.id));
    const src = pool.length >= 3 ? pool : UPGRADES;
    return [...src].sort(() => Math.random() - 0.5).slice(0, 3);
  }

  grantXp(amount) {
    const p = this.player;
    p.xp += amount * p.xpMult;
    if (p.xp >= p.nextXp) {
      p.xp -= p.nextXp;
      p.level++;
      p.nextXp = Math.round(p.nextXp * 1.35 + 30);
      p.hp = Math.min(p.maxHp, p.hp + 65);
      this.cb.onSfx('levelup');
      this.cb.onLevelUp(p.level, this.getUpgradeChoices());
    }
  }

  step(dt, input) {
    if (this.ended) return;

    // Brief arcade hitstop on high-impact kills (Command Tank / Supply Truck cook-off)
    if (this.hitstop > 0) {
      this.hitstop = Math.max(0, this.hitstop - dt);
      this.screenShake = Math.max(0, this.screenShake - dt * 18);
      return;
    }

    this.time += dt;
    this.screenShake = Math.max(0, this.screenShake - dt * 28);

    // Desert dynamic sandstorm gusting intensity
    if (this.op.weather.id === 'SANDSTORM') {
      this.sandstormPulse = 0.65 + 0.35 * Math.sin(this.time * 0.45);
    } else if (this.op.mapType === 'DESERT') {
      // Occasional mild dust gusts even on clear desert maps
      this.sandstormPulse = Math.max(0, Math.sin(this.time * 0.12 - 1.2) * 0.6);
    } else {
      this.sandstormPulse = 0;
    }

    // 1. Rebuild spatial hash
    this.grid.clear();
    for (let i = 0; i < this.units.length; i++) {
      if (!this.units[i].dead) this.grid.insert(this.units[i]);
    }

    // 2. Update Player
    this._updatePlayer(dt, input);

    // 3. Command Network & Supply Line Tether pass
    this._updateCommandAndSupply(dt);

    // 4. Update AI Units
    this._updateUnits(dt);

    // 5. Update Bullets & Collisions
    this._updateBullets(dt);

    // 6. Update Sectors, CTF Flags & Reinforcements
    this._updateSectorsAndWaves(dt);
    if (this.op.gameMode === 'CTF') this._updateCTF(dt);

    // 7. Update Particles
    this._updateParticles(dt);

    // 8. Prune dead units
    if (this.units.length > 0) {
      let w = 0;
      for (let i = 0; i < this.units.length; i++) {
        if (!this.units[i].dead) this.units[w++] = this.units[i];
      }
      this.units.length = w;
    }

    // 9. Win/Loss checks (CTF: first to 3 flag captures OR HQ/tickets)
    if (this.op.gameMode === 'CTF') {
      if (this.flagScore.ally >= this.flagWinTarget || this.enemyTickets <= 0) {
        this.ended = true;
        this.winner = 'ally';
        this.cb.onEnd('ally', this.stats, this.time);
      } else if (this.flagScore.enemy >= this.flagWinTarget || this.allyTickets <= 0) {
        this.ended = true;
        this.winner = 'enemy';
        this.cb.onEnd('enemy', this.stats, this.time);
      }
    } else if (this.op.enemyHQ.hp <= 0 || this.enemyTickets <= 0) {
      this.ended = true;
      this.winner = 'ally';
      this.cb.onEnd('ally', this.stats, this.time);
    } else if (this.op.allyHQ.hp <= 0 || this.allyTickets <= 0) {
      this.ended = true;
      this.winner = 'enemy';
      this.cb.onEnd('enemy', this.stats, this.time);
    }
  }

  _updatePlayer(dt, input) {
    const p = this.player;
    if (!p.alive) {
      p.respawnTimer -= dt;
      if (p.respawnTimer <= 0) {
        p.alive = true;
        p.hp = p.maxHp;
        p.x = this.op.allyHQ.x;
        p.y = this.op.allyHQ.y - 100;
        p.hullAngle = -Math.PI / 2;
        this.cb.onEvent('プレイヤー戦車、前線へ緊急再出撃！', 'ally');
      }
      return;
    }

    if (p.mods.has('repair_aura')) {
      p.hp = Math.min(p.maxHp, p.hp + 13 * dt);
    }

    p.boostCd = Math.max(0, p.boostCd - dt);
    if (input.boost && p.boostCd <= 0) {
      p.boostTime = 0.85;
      p.boostCd = p.baseBoostCd;
      this.screenShake = Math.max(this.screenShake, 4);
      this.cb.onSfx('pop', 260);
      this.cb.onRumble(0.35, 120);
      if (p.mods.has('dozer_ram')) {
        const near = this.grid.query(p.x, p.y, p.rallyRadius, this.queryBuf);
        for (const u of near) {
          if (u.faction === 'ally') {
            u.morale = Math.min(100, u.morale + 35);
            u.ralliedTimer = 4.0;
          }
        }
      }
    }
    p.boostTime = Math.max(0, p.boostTime - dt);

    p.hullAngle += input.turn * p.turnRate * dt;
    const baseSpeed = p.mods.has('dozer_ram') ? p.baseSpeed * 1.16 : p.baseSpeed;
    const spd = p.boostTime > 0 ? baseSpeed * 1.65 : baseSpeed;
    p.vx = Math.cos(p.hullAngle) * input.throttle * spd;
    p.vy = Math.sin(p.hullAngle) * input.throttle * spd;

    p.x = Math.max(60, Math.min(WORLD_SIZE - 60, p.x + p.vx * dt));
    p.y = Math.max(60, Math.min(WORLD_SIZE - 60, p.y + p.vy * dt));

    for (const b of this.op.buildings) {
      if (b.destroyed) continue;
      const dx = p.x - b.x;
      const dy = p.y - b.y;
      const minD = p.radius + b.radius;
      const d2 = dx * dx + dy * dy;
      if (d2 < minD * minD && d2 > 0.01) {
        const d = Math.sqrt(d2);
        p.x = b.x + (dx / d) * minD;
        p.y = b.y + (dy / d) * minD;
        if (p.boostTime > 0 && p.mods.has('dozer_ram')) {
          this.damageBuilding(b, 55 * dt * 10, true);
        }
      }
    }

    if (Math.hypot(p.vx, p.vy) > 60) {
      const near = this.grid.query(p.x, p.y, p.radius + 14, this.queryBuf);
      for (const u of near) {
        if (u.faction === 'enemy' && u.type === 'inf' && u.alt === 0) {
          this.damageUnit(u, p.mods.has('dozer_ram') ? 80 : 28, true);
        }
      }
    }

    p.turretAngle = input.turretAngle;

    p.reload = Math.max(0, p.reload - dt);
    if (input.fire && p.reload <= 0) {
      const twin = p.mods.has('twin_cannon');
      p.reload = twin ? p.baseReload * 0.78 : p.baseReload;
      this.screenShake = Math.max(this.screenShake, 5);
      this.cb.onSfx('cannon', p.cannonDmg >= 80);
      this.cb.onRumble(0.25, 70);
      const shots = twin ? [-7, 7] : [0];
      for (const off of shots) {
        const perp = p.turretAngle + Math.PI / 2;
        const bx = p.x + Math.cos(p.turretAngle) * 26 + Math.cos(perp) * off;
        const by = p.y + Math.sin(p.turretAngle) * 26 + Math.sin(perp) * off;
        this.bullets.push({
          x: bx,
          y: by,
          vx: Math.cos(p.turretAngle) * 580,
          vy: Math.sin(p.turretAngle) * 580,
          faction: 'ally',
          fromPlayer: true,
          dmg: p.mods.has('ap_pierce') ? Math.round(p.cannonDmg * 1.2) : p.cannonDmg,
          splash: p.mods.has('he_demo') ? 74 : 26,
          pierce: p.mods.has('ap_pierce') ? 2 : 0,
          antiAir: false,
          life: 1.05,
          color: p.mods.has('ap_pierce') ? '#38bdf8' : '#fde047',
          size: 4.5,
        });
        this.spawnParticle(bx, by, '#fef08a', 0.16, 12, 0);
      }
    }

    // Auto-AA Flak
    p.aaReload = Math.max(0, p.aaReload - dt);
    if (p.mods.has('auto_aa') && p.aaReload <= 0) {
      const near = this.grid.query(p.x, p.y, 460, this.queryBuf);
      let bestAir = null, bestD = 999999;
      for (const u of near) {
        if (u.faction === 'enemy' && u.alt > 0) {
          const d = Math.hypot(u.x - p.x, u.y - p.y);
          if (d < bestD) { bestD = d; bestAir = u; }
        }
      }
      if (bestAir) {
        p.aaReload = 0.22;
        this.cb.onSfx('pop', 820);
        const leadT = bestD / 660;
        const ang = Math.atan2(bestAir.y + bestAir.vy * leadT - p.y, bestAir.x + bestAir.vx * leadT - p.x);
        this.bullets.push({
          x: p.x, y: p.y,
          vx: Math.cos(ang) * 660, vy: Math.sin(ang) * 660,
          faction: 'ally', fromPlayer: true,
          dmg: 34, splash: 22, pierce: 0, antiAir: true,
          life: 0.78, color: '#67e8f9', size: 3.5,
        });
      }
    }

    // Coaxial MG
    p.mgReload = Math.max(0, p.mgReload - dt);
    if (p.mods.has('coax_mg') && p.mgReload <= 0) {
      const near = this.grid.query(p.x, p.y, 260, this.queryBuf);
      let bestInf = null, bestD = 999999;
      for (const u of near) {
        if (u.faction === 'enemy' && u.type === 'inf') {
          const d = Math.hypot(u.x - p.x, u.y - p.y);
          if (d < bestD) { bestD = d; bestInf = u; }
        }
      }
      if (bestInf) {
        p.mgReload = 0.14;
        const ang = Math.atan2(bestInf.y - p.y, bestInf.x - p.x) + (Math.random() - 0.5) * 0.08;
        this.bullets.push({
          x: p.x, y: p.y,
          vx: Math.cos(ang) * 540, vy: Math.sin(ang) * 540,
          faction: 'ally', fromPlayer: true,
          dmg: 14, splash: 0, pierce: 0, antiAir: false,
          life: 0.55, color: '#fbbf24', size: 2.2,
        });
      }
    }
  }

  _updateCommandAndSupply(dt) {
    this.radioLinks.length = 0;
    this.supplyLinks.length = 0;
    const p = this.player;
    const dir = this.op.directive;
    const cmdRangeBase = dir.id === 'IRON_DISCIPLINE' ? 340 : 275;

    for (let i = 0; i < this.units.length; i++) {
      this.units[i].cmdLinked = false;
    }

    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (u.dead) continue;

      if (u.type === 'cmd') {
        const rad = u.faction === 'enemy' ? cmdRangeBase : 275;
        const near = this.grid.query(u.x, u.y, rad, this.queryBuf);
        let linked = 0;
        for (let j = 0; j < near.length; j++) {
          const ally = near[j];
          if (ally === u || ally.faction !== u.faction || ally.alt > 0) continue;
          ally.cmdLinked = true;
          ally.morale = Math.min(100, ally.morale + 14 * dt);
          if (linked < 10) {
            this.radioLinks.push({ x1: u.x, y1: u.y, x2: ally.x, y2: ally.y, faction: u.faction, isPlayer: false });
            linked++;
          }
        }
      } else if (u.type === 'supply' && u.cargo > 5) {
        // Resupply nearby friendly combat units!
        const near = this.grid.query(u.x, u.y, 175, this.queryBuf);
        let fed = 0;
        for (let j = 0; j < near.length; j++) {
          const ally = near[j];
          if (ally === u || ally.faction !== u.faction || ally.alt > 0 || ally.type === 'supply') continue;
          if (ally.supply < 92) {
            const transfer = Math.min(u.cargo, 42 * dt);
            ally.supply = Math.min(100, ally.supply + transfer * 1.4);
            ally.hp = Math.min(ally.maxHp, ally.hp + 4 * dt);
            u.cargo = Math.max(0, u.cargo - transfer * 0.35);
            if (fed < 6) {
              this.supplyLinks.push({ x1: u.x, y1: u.y, x2: ally.x, y2: ally.y, faction: u.faction });
              fed++;
            }
          }
        }
        if (u.cargo <= 8) u.returning = true;
      }
    }

    // Player "Iron Wedge" Rally Aura
    p.rallyCount = 0;
    if (p.alive) {
      const near = this.grid.query(p.x, p.y, p.rallyRadius, this.queryBuf);
      for (let j = 0; j < near.length; j++) {
        const u = near[j];
        if (u.faction !== 'ally' || u.alt > 0) continue;
        const wasBroken = u.morale < 38;
        u.cmdLinked = true;
        u.morale = Math.min(100, u.morale + 28 * dt);
        u.ralliedTimer = Math.max(u.ralliedTimer, 1.5);
        if (p.mods.has('repair_aura') && u.type !== 'inf') {
          u.hp = Math.min(u.maxHp, u.hp + 9 * dt);
          u.supply = Math.min(100, u.supply + 15 * dt);
        }
        if (wasBroken && u.morale >= 38) {
          this.stats.rallies++;
          this.grantXp(8);
        }
        if (p.rallyCount < 14) {
          this.radioLinks.push({ x1: p.x, y1: p.y, x2: u.x, y2: u.y, faction: 'ally', isPlayer: true });
        }
        p.rallyCount++;
      }
    }
  }

  _isInRubble(x, y) {
    const zones = this.op.rubbleZones;
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      const dx = x - z.x;
      const dy = y - z.y;
      if (dx * dx + dy * dy < z.radius * z.radius) return true;
    }
    return false;
  }

  _updateUnits(dt) {
    const sightMult = this.op.weather.sightMult * (1 - this.sandstormPulse * 0.25);
    const drainMult = this.op.directive.supplyDrainMult || 1.0;
    let routedCount = 0;
    let lowAmmoEnemy = 0;

    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (u.dead) continue;
      u.hitFlash = Math.max(0, u.hitFlash - dt * 5);
      u.reload = Math.max(0, u.reload - dt);
      u.ralliedTimer = Math.max(0, u.ralliedTimer - dt);
      if (u.type === 'heli') u.rotorPhase += dt * 26;

      const isAlly = u.faction === 'ally';
      const homeHQ = isAlly ? this.op.allyHQ : this.op.enemyHQ;
      const targetHQ = isAlly ? this.op.enemyHQ : this.op.allyHQ;

      // === SUPPLY TRUCK AI ===
      if (u.type === 'supply') {
        let gx = homeHQ.x;
        let gy = homeHQ.y;
        if (u.returning) {
          if (Math.hypot(u.x - homeHQ.x, u.y - homeHQ.y) < 130) {
            u.cargo = 100;
            u.returning = false;
          }
        } else {
          // Drive toward the sector / frontline with lowest-supply friendlies
          const sec = this.op.sectors[u.targetSector];
          gx = sec ? sec.x : WORLD_SIZE * 0.5;
          gy = sec ? sec.y + (isAlly ? 95 : -95) : WORLD_SIZE * 0.5;
        }
        // Rubble slowdown! Collapsing buildings onto roads jams enemy supply convoys!
        const inRubble = this._isInRubble(u.x, u.y);
        const rubbleMult = inRubble ? 0.34 : 1.0;
        const desired = Math.atan2(gy - u.y, gx - u.x);
        u.angle = this._turnToward(u.angle, desired, 3.0 * dt);
        u.vx = Math.cos(u.angle) * u.speed * rubbleMult;
        u.vy = Math.sin(u.angle) * u.speed * rubbleMult;
        u.x = Math.max(70, Math.min(WORLD_SIZE - 70, u.x + u.vx * dt));
        u.y = Math.max(70, Math.min(WORLD_SIZE - 70, u.y + u.vy * dt));
        this._resolveBuildingCollision(u);
        continue;
      }

      // Passive fuel/ammo drain for ground combat units
      if (u.alt === 0) {
        u.supply = Math.max(0, u.supply - 1.35 * drainMult * dt);
        if (!isAlly && u.supply < 25) lowAmmoEnemy++;
      }

      // Morale state
      if (!u.cmdLinked && u.hp < u.maxHp * 0.65) {
        u.morale = Math.max(0, u.morale - 2.6 * this.op.directive.moraleMult * dt);
      } else if (u.morale < 30) {
        u.morale = Math.min(100, u.morale + 8.5 * dt);
      }

      if (u.morale < 24 && u.alt === 0 && u.type !== 'cmd') {
        u.state = 'ROUT';
        routedCount++;
      } else if (u.morale < 42 && u.alt === 0) {
        u.state = 'SHAKEN';
      } else if (u.ralliedTimer > 0) {
        u.state = 'RALLIED';
      } else {
        u.state = 'ADVANCE';
      }

      // Fighter Jets (slowed slightly during heavy sandstorm)
      if (u.type === 'jet') {
        const stormAirMult = this.op.weather.id === 'SANDSTORM' ? 0.72 : 1.0;
        const goalX = targetHQ.x + Math.sin(this.time * 0.4 + u.id) * 750;
        const goalY = u.y < 200 ? WORLD_SIZE - 150 : u.y > WORLD_SIZE - 200 ? 150 : (isAlly ? 120 : WORLD_SIZE - 120);
        const desired = Math.atan2(goalY - u.y, goalX - u.x);
        u.angle = this._turnToward(u.angle, desired, 1.35 * dt);
        u.vx = Math.cos(u.angle) * u.speed * stormAirMult;
        u.vy = Math.sin(u.angle) * u.speed * stormAirMult;
        u.x += u.vx * dt;
        u.y += u.vy * dt;
        if (u.x < 60 || u.x > WORLD_SIZE - 60 || u.y < 60 || u.y > WORLD_SIZE - 60) {
          u.angle = Math.atan2(WORLD_SIZE * 0.5 - u.y, WORLD_SIZE * 0.5 - u.x);
        }
        if (u.reload <= 0 && this.sandstormPulse < 0.88) {
          const near = this.grid.query(u.x, u.y, 330 * sightMult, this.queryBuf);
          for (let j = 0; j < near.length; j++) {
            const e = near[j];
            if (e.faction !== u.faction) {
              u.reload = u.fireCd;
              const ang = Math.atan2(e.y - u.y, e.x - u.x);
              this.bullets.push({
                x: u.x, y: u.y,
                vx: Math.cos(ang) * 460, vy: Math.sin(ang) * 460,
                faction: u.faction, fromPlayer: false,
                dmg: u.dmg, splash: 54, pierce: 0, antiAir: e.alt > 0,
                life: 0.9, color: isAlly ? '#7dd3fc' : '#fb7185', size: 4,
              });
              break;
            }
          }
        }
        continue;
      }

      // Routing units flee toward home HQ
      if (u.state === 'ROUT') {
        const fleeAng = Math.atan2(homeHQ.y - u.y, homeHQ.x - u.x) + Math.sin(this.time * 5 + u.id) * 0.35;
        u.angle = this._turnToward(u.angle, fleeAng, 5 * dt);
        const spd = u.speed * 1.25;
        u.vx = Math.cos(u.angle) * spd;
        u.vy = Math.sin(u.angle) * spd;
        u.x = Math.max(70, Math.min(WORLD_SIZE - 70, u.x + u.vx * dt));
        u.y = Math.max(70, Math.min(WORLD_SIZE - 70, u.y + u.vy * dt));
        this._resolveBuildingCollision(u);
        continue;
      }

      // Acquire nearest enemy
      const searchR = u.range * 1.25 * sightMult;
      const near = this.grid.query(u.x, u.y, searchR, this.queryBuf);
      let target = null;
      let bestDist = 999999;
      for (let j = 0; j < near.length; j++) {
        const e = near[j];
        if (e.faction === u.faction || e.dead) continue;
        if (u.type === 'inf' && e.alt > 50) continue;
        const d = Math.hypot(e.x - u.x, e.y - u.y);
        if (d < bestDist) { bestDist = d; target = e; }
      }
      if (!isAlly && this.player.alive) {
        const dp = Math.hypot(this.player.x - u.x, this.player.y - u.y);
        if (dp < searchR && dp < bestDist * 1.1) { bestDist = dp; target = this.player; }
      }
      const dHQ = Math.hypot(targetHQ.x - u.x, targetHQ.y - u.y);
      if (dHQ < u.range * 1.1 && dHQ < bestDist) { target = targetHQ; bestDist = dHQ; }

      const sec = this.op.sectors[u.targetSector];
      let goalX = targetHQ.x;
      let goalY = targetHQ.y;
      if (this.op.gameMode === 'CTF') {
        const enemyFlag = isAlly ? this.flags.enemy : this.flags.ally;
        const ownFlag = isAlly ? this.flags.ally : this.flags.enemy;
        if (enemyFlag.carrier === u) {
          // Sprint straight back to home HQ with the stolen flag!
          goalX = homeHQ.x;
          goalY = homeHQ.y;
        } else if (ownFlag.state !== 'HOME' && u.id % 2 === 0) {
          // Intercept enemy flag carrier or recover dropped own flag
          goalX = ownFlag.x;
          goalY = ownFlag.y;
        } else if (enemyFlag.state !== 'CARRIED') {
          // Push to steal the enemy flag!
          goalX = enemyFlag.x;
          goalY = enemyFlag.y;
        }
      } else {
        if (sec && sec.owner !== u.faction) { goalX = sec.x; goalY = sec.y; }
        if (u.type === 'cmd') goalY += isAlly ? 110 : -110;
      }

      let desiredAng = Math.atan2(goalY - u.y, goalX - u.x);
      let moveFactor = 1.0;
      if (target) {
        const tAng = Math.atan2(target.y - u.y, target.x - u.x);
        desiredAng = tAng;
        moveFactor = bestDist <= u.range * 0.85 ? (u.type === 'heli' ? 0.55 : 0.15) : 0.85;
      }

      // Crowd separation
      if (u.alt === 0) {
        let sepX = 0, sepY = 0;
        const close = this.grid.query(u.x, u.y, u.radius * 2.4, this.queryBuf);
        for (let j = 0; j < close.length && j < 8; j++) {
          const o = close[j];
          if (o === u || o.alt > 0) continue;
          const dx = u.x - o.x;
          const dy = u.y - o.y;
          const d2 = dx * dx + dy * dy;
          const minD = u.radius + o.radius;
          if (d2 > 0.1 && d2 < minD * minD) {
            const d = Math.sqrt(d2);
            sepX += (dx / d) * 35;
            sepY += (dy / d) * 35;
          }
        }
        u.x += sepX * dt;
        u.y += sepY * dt;
      }

      const lowSupply = u.alt === 0 && u.supply < 25;
      const spdMult = (u.state === 'RALLIED' ? 1.25 : u.state === 'SHAKEN' ? 0.65 : 1.0) * (lowSupply ? 0.72 : 1.0);
      u.angle = this._turnToward(u.angle, desiredAng, (u.type === 'inf' ? 7 : 3.2) * dt);
      u.vx = Math.cos(u.angle) * u.speed * moveFactor * spdMult;
      u.vy = Math.sin(u.angle) * u.speed * moveFactor * spdMult;
      u.x = Math.max(65, Math.min(WORLD_SIZE - 65, u.x + u.vx * dt));
      u.y = Math.max(65, Math.min(WORLD_SIZE - 65, u.y + u.vy * dt));
      if (u.alt === 0) this._resolveBuildingCollision(u);

      // Fire at target
      if (target && bestDist <= u.range * sightMult && u.reload <= 0) {
        const supplyRof = lowSupply ? 2.0 : 1.0;
        const rofMult = (u.state === 'RALLIED' ? 0.72 : u.cmdLinked ? 0.8 : u.state === 'SHAKEN' ? 1.5 : 1.0) * supplyRof;
        u.reload = u.fireCd * rofMult * (0.85 + Math.random() * 0.3);
        if (u.alt === 0) u.supply = Math.max(0, u.supply - (u.type === 'inf' ? 3.5 : 7.5) * drainMult);

        const ang = Math.atan2(target.y - u.y, target.x - u.x) + (Math.random() - 0.5) * (u.state === 'SHAKEN' ? 0.25 : 0.08);
        const bSpd = u.type === 'inf' ? 370 : 480;
        this.bullets.push({
          x: u.x + Math.cos(ang) * (u.radius + 4),
          y: u.y + Math.sin(ang) * (u.radius + 4),
          vx: Math.cos(ang) * bSpd,
          vy: Math.sin(ang) * bSpd,
          faction: u.faction,
          fromPlayer: false,
          dmg: u.dmg,
          splash: u.type === 'tank' || u.type === 'heli' ? 22 : 0,
          pierce: 0,
          antiAir: target.alt > 0,
          life: (u.range / bSpd) * 1.15,
          color: isAlly ? '#60a5fa' : '#f87171',
          size: u.type === 'inf' ? 2.0 : 3.2,
        });
      }
    }

    this.stats.routedNow = routedCount;
    this.stats.lowAmmoEnemy = lowAmmoEnemy;
    if (routedCount > this.stats.maxRoutedAtOnce) this.stats.maxRoutedAtOnce = routedCount;
  }

  _resolveBuildingCollision(u) {
    const ux = u.x;
    const uy = u.y;
    const ur = u.radius;
    const bldgs = this.op.buildings;
    for (let i = 0; i < bldgs.length; i++) {
      const b = bldgs[i];
      if (b.destroyed) continue;
      const minD = ur + b.radius;
      const dx = ux - b.x;
      if (dx > minD || dx < -minD) continue;
      const dy = uy - b.y;
      if (dy > minD || dy < -minD) continue;
      const d2 = dx * dx + dy * dy;
      if (d2 < minD * minD && d2 > 0.01) {
        const d = Math.sqrt(d2);
        u.x = b.x + (dx / d) * minD;
        u.y = b.y + (dy / d) * minD;
      }
    }
    const obs = this.op.obstacles;
    if (obs) {
      for (let i = 0; i < obs.length; i++) {
        const o = obs[i];
        if (o.destroyed) continue;
        const minD = ur + o.radius;
        const dx = u.x - o.x;
        if (dx > minD || dx < -minD) continue;
        const dy = u.y - o.y;
        if (dy > minD || dy < -minD) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 < minD * minD && d2 > 0.01) {
          const d = Math.sqrt(d2);
          u.x = o.x + (dx / d) * minD;
          u.y = o.y + (dy / d) * minD;
        }
      }
    }
  }

  _updateCTF(dt) {
    // Sync carried flag position & handle pickup / drop / return / capture!
    for (const flagSide of ['ally', 'enemy']) {
      const f = this.flags[flagSide];
      const enemySide = flagSide === 'ally' ? 'enemy' : 'ally';
      const enemyHQ = enemySide === 'ally' ? this.op.allyHQ : this.op.enemyHQ;

      if (f.state === 'CARRIED') {
        const c = f.carrier;
        const alive = c === this.player ? c.alive : (c && !c.dead);
        if (!alive) {
          f.state = 'DROPPED';
          f.carrier = null;
          this.cb.onEvent(`🚩 ${flagSide === 'ally' ? 'BLUE' : 'RED'}フラッグが戦場に落下！`, enemySide === 'ally' ? 'enemy' : 'ally');
        } else {
          f.x = c.x;
          f.y = c.y;
          // Check capture at carrier's home base!
          if (Math.hypot(f.x - enemyHQ.x, f.y - enemyHQ.y) < 120) {
            this.flagScore[enemySide]++;
            f.state = 'HOME';
            f.carrier = null;
            f.x = f.homeX;
            f.y = f.homeY;
            this.cb.onSfx('levelup');
            const carrierName = c === this.player ? 'プレイヤー' : (c.callsign || `${enemySide.toUpperCase()}戦車`);
            if (c === this.player) this.grantXp(120);
            this.cb.onEvent(
              `🚩 フラッグ奪還成功！！ ${carrierName} が敵フラッグを持ち帰った！（BLUE ${this.flagScore.ally} - ${this.flagScore.enemy} RED）`,
              enemySide === 'ally' ? 'ally' : 'enemy'
            );
          }
        }
      } else {
        // HOME or DROPPED: check if enemy picks it up, or friendly returns a dropped flag
        if (flagSide === 'enemy' && this.player.alive && Math.hypot(this.player.x - f.x, this.player.y - f.y) < 46) {
          f.state = 'CARRIED';
          f.carrier = this.player;
          this.cb.onEvent('🚩 敵REDフラッグを奪取！自陣BLUE HQへ持ち帰れ！', 'ally');
          continue;
        }
        if (flagSide === 'ally' && f.state === 'DROPPED' && this.player.alive && Math.hypot(this.player.x - f.x, this.player.y - f.y) < 46) {
          f.state = 'HOME';
          f.x = f.homeX;
          f.y = f.homeY;
          this.grantXp(40);
          this.cb.onEvent('🛡 味方BLUEフラッグを自陣へ回収！', 'ally');
          continue;
        }
        const near = this.grid.query(f.x, f.y, 44, this.queryBuf);
        for (const u of near) {
          if (u.dead || u.alt > 0 || u.type === 'supply' || u.state === 'ROUT') continue;
          if (u.faction === enemySide && (u.type === 'tank' || u.type === 'cmd')) {
            f.state = 'CARRIED';
            f.carrier = u;
            const label = u.callsign || (enemySide === 'ally' ? 'BLUE戦車' : 'RED戦車');
            this.cb.onEvent(`🚩 ${label} が${flagSide === 'ally' ? '味方BLUE' : '敵RED'}フラッグを奪取！`, enemySide === 'ally' ? 'ally' : 'enemy');
            break;
          } else if (u.faction === flagSide && f.state === 'DROPPED') {
            f.state = 'HOME';
            f.x = f.homeX;
            f.y = f.homeY;
            this.cb.onEvent(`🛡 ${flagSide === 'ally' ? 'BLUE' : 'RED'}フラッグが自陣へ帰還！`, flagSide === 'ally' ? 'ally' : 'enemy');
            break;
          }
        }
      }
    }
  }

  _updateBullets(dt) {
    let w = 0;
    for (let i = 0; i < this.bullets.length; i++) {
      const b = this.bullets[i];
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
      if (b.life <= 0 || b.x < 0 || b.x > WORLD_SIZE || b.y < 0 || b.y > WORLD_SIZE) continue;

      let hit = false;

      if (!b.antiAir) {
        for (let j = 0; j < this.op.buildings.length; j++) {
          const bldg = this.op.buildings[j];
          if (bldg.destroyed) continue;
          const dx = b.x - bldg.x;
          const dy = b.y - bldg.y;
          if (dx * dx + dy * dy < bldg.radius * bldg.radius) {
            const bDmg = b.fromPlayer && this.player.mods.has('he_demo') ? b.dmg * 1.85 : b.dmg * 0.85;
            this.damageBuilding(bldg, bDmg, b.fromPlayer);
            if (b.pierce > 0) b.pierce--;
            else hit = true;
            break;
          }
        }
        if (!hit && this.op.obstacles) {
          for (let j = 0; j < this.op.obstacles.length; j++) {
            const o = this.op.obstacles[j];
            if (o.destroyed) continue;
            const dx = b.x - o.x;
            const dy = b.y - o.y;
            if (dx * dx + dy * dy < o.radius * o.radius) {
              if (o.destructible) {
                o.hp -= b.dmg;
                this.spawnParticle(b.x, b.y, '#e2e8f0', 0.3, 6, 1);
                if (o.hp <= 0) {
                  o.destroyed = true;
                  this.op.stampCrater(o.x, o.y, o.radius * 1.1, false);
                  this.spawnExplosion(o.x, o.y, 32, '#f97316');
                }
              } else {
                this.spawnParticle(b.x, b.y, '#d6b88e', 0.25, 5, 1);
              }
              hit = true;
              break;
            }
          }
        }
      }

      if (!hit) {
        const enemyHQ = b.faction === 'ally' ? this.op.enemyHQ : this.op.allyHQ;
        if (Math.hypot(b.x - enemyHQ.x, b.y - enemyHQ.y) < enemyHQ.radius) {
          enemyHQ.hp = Math.max(0, enemyHQ.hp - b.dmg);
          this.spawnExplosion(b.x, b.y, 18, '#fb923c');
          hit = true;
        }
      }

      if (!hit && b.faction === 'enemy' && this.player.alive) {
        if (Math.hypot(b.x - this.player.x, b.y - this.player.y) < this.player.radius + 4) {
          const taken = this.player.mods.has('dozer_ram') ? b.dmg * 0.8 : b.dmg;
          this.player.hp -= taken;
          this.screenShake = Math.max(this.screenShake, 3);
          this.spawnParticle(b.x, b.y, '#f87171', 0.25, 8, 1);
          if (this.player.hp <= 0) {
            this.player.alive = false;
            this.player.respawnTimer = 4.5;
            this.allyTickets = Math.max(0, this.allyTickets - 25);
            this.spawnExplosion(this.player.x, this.player.y, 46, '#f97316');
            this.screenShake = 14;
            this.cb.onSfx('explosion', 1.4);
            this.cb.onRumble(0.85, 280);
            this.cb.onEvent('自車撃破！緊急再出撃まで 4.5秒（自軍チケット -25）', 'enemy');
          }
          hit = true;
        }
      }

      if (!hit) {
        const near = this.grid.query(b.x, b.y, 28, this.queryBuf);
        for (let j = 0; j < near.length; j++) {
          const u = near[j];
          if (u.dead || u.faction === b.faction) continue;
          if (b.antiAir && u.alt === 0) continue;
          if (!b.antiAir && u.alt > 20 && !b.fromPlayer) continue;
          if (Math.hypot(b.x - u.x, b.y - u.y) < u.radius + b.size + 4) {
            let dmg = b.dmg;
            if (b.fromPlayer && (u.type === 'cmd' || u.type === 'supply')) {
              if (this.player.mods.has('ap_pierce')) dmg *= 1.4;
              if (this.player.mods.has('recon_drone')) dmg *= 1.35;
            }
            this.damageUnit(u, dmg, b.fromPlayer);
            if (b.splash > 0) this._applySplash(b.x, b.y, b.splash, b.dmg * 0.65, b.faction, b.fromPlayer);
            if (b.pierce > 0) b.pierce--;
            else { hit = true; break; }
          }
        }
      }

      if (!hit) this.bullets[w++] = b;
    }
    this.bullets.length = w;
  }

  _applySplash(x, y, radius, dmg, faction, fromPlayer) {
    this.spawnExplosion(x, y, radius * 0.55, '#fb923c');
    if (radius > 45) this.op.stampCrater(x, y, radius * 0.35, false);
    const near = this.grid.query(x, y, radius, this.queryBuf);
    for (let i = 0; i < near.length; i++) {
      const u = near[i];
      if (u.dead || u.faction === faction || u.alt > 20) continue;
      this.damageUnit(u, dmg, fromPlayer);
      u.morale = Math.max(0, u.morale - 12 * this.op.directive.moraleMult);
    }
  }

  damageBuilding(bldg, dmg, fromPlayer) {
    if (bldg.destroyed) return;
    bldg.hp -= dmg;
    this.spawnParticle(
      bldg.x + (Math.random() - 0.5) * 30,
      bldg.y + (Math.random() - 0.5) * 30,
      '#cbd5e1', 0.45, 9, 1
    );
    if (bldg.hp <= 0) {
      bldg.destroyed = true;
      bldg.hp = 0;
      this.stats.buildingsDestroyed++;
      this.op.stampCrater(bldg.x, bldg.y, bldg.radius * 1.15, true);
      this.spawnExplosion(bldg.x, bldg.y, 64, '#f97316');
      if (fromPlayer) {
        this.screenShake = Math.max(this.screenShake, 10);
        this.cb.onSfx('explosion', 1.3);
        this.cb.onRumble(0.55, 160);
        this.grantXp(16);
      }
      const shockR = fromPlayer && this.player.mods.has('rubble_shock') ? 230 : 110;
      const shockMorale = fromPlayer && this.player.mods.has('rubble_shock') ? 60 : 20;
      const near = this.grid.query(bldg.x, bldg.y, shockR, this.queryBuf);
      for (const u of near) {
        if (u.alt > 0) continue;
        if (fromPlayer && u.faction === 'enemy') {
          u.morale = Math.max(0, u.morale - shockMorale * this.op.directive.moraleMult);
          if (this.player.mods.has('rubble_shock')) this.damageUnit(u, 45, true);
        }
      }
      if (fromPlayer && this.player.mods.has('rubble_shock')) {
        this.cb.onEvent('建物崩壊ショック波！瓦礫で補給路を塞ぎ敵部隊が混乱！', 'ally');
      }
    }
  }

  damageUnit(u, dmg, fromPlayer) {
    if (u.dead) return;
    u.hp -= dmg;
    u.hitFlash = 1.0;
    u.morale = Math.max(0, u.morale - 6 * this.op.directive.moraleMult);

    if (u.hp <= 0) {
      u.dead = true;
      const isAlly = u.faction === 'ally';
      const ticketCost = u.type === 'cmd' ? 14 : u.type === 'supply' ? 10 : u.type === 'inf' ? 1 : 4;
      if (isAlly) this.allyTickets = Math.max(0, this.allyTickets - ticketCost);
      else this.enemyTickets = Math.max(0, this.enemyTickets - ticketCost);

      this.spawnExplosion(u.x, u.y, u.type === 'inf' ? 14 : u.type === 'cmd' || u.type === 'supply' ? 58 : 32, isAlly ? '#38bdf8' : '#fb923c');

      if (!isAlly) {
        if (fromPlayer) {
          this.stats.kills++;
          this.grantXp(u.type === 'cmd' ? 65 : u.type === 'supply' ? 50 : u.type === 'inf' ? 8 : 24);
          if (u.alt > 0 && this.player.mods.has('auto_aa')) {
            for (const a of this.units) if (a.faction === 'ally') a.morale = Math.min(100, a.morale + 18);
            this.cb.onEvent('敵航空機を撃墜！制空リンクで味方全軍の士気上昇！', 'ally');
          }
        } else if (this.player.alive && Math.hypot(u.x - this.player.x, u.y - this.player.y) < this.player.rallyRadius) {
          this.grantXp(this.player.mods.has('flagship') ? 10 : 4);
        }
      }

      // === EMERGENT EVENT 1: SUPPLY TRUCK COOK-OFF EXPLOSION ===
      if (u.type === 'supply') {
        if (!isAlly && fromPlayer) this.stats.supplyKills++;
        this.spawnExplosion(u.x, u.y, 92, '#facc15');
        const near = this.grid.query(u.x, u.y, 180, this.queryBuf);
        for (const o of near) {
          if (o.dead || o.alt > 0) continue;
          if (o.faction === u.faction) {
            o.morale = Math.max(0, o.morale - 35 * this.op.directive.moraleMult);
            o.supply = Math.max(0, o.supply - 30);
            o.hp -= 38;
          }
        }
        if (fromPlayer) {
          this.hitstop = 0.042;
          this.screenShake = Math.max(this.screenShake, 12);
          this.cb.onSfx('explosion', 1.6);
          this.cb.onRumble(0.7, 200);
        }
        if (!isAlly) this.cb.onEvent('🔥 敵補給トラック爆破！弾薬誘爆＆敵前線の補給が遅延！', 'ally');
        else this.cb.onEvent('⚠ 味方補給トラックが撃破された！前線の弾薬不足に警戒！', 'enemy');
      }

      // === EMERGENT EVENT 2: COMMAND TANK DESTROYED -> MORALE CASCADE ===
      if (u.type === 'cmd') {
        if (!isAlly && fromPlayer) this.stats.cmdKills++;
        const near = this.grid.query(u.x, u.y, 285, this.queryBuf);
        let panicked = 0;
        for (const ally of near) {
          if (ally.faction === u.faction && !ally.dead && ally.alt === 0) {
            ally.morale = Math.max(0, ally.morale - 48 * this.op.directive.moraleMult);
            panicked++;
          }
        }
        if (fromPlayer) {
          this.hitstop = 0.052;
          this.cb.onSfx('cmdbreak');
          this.cb.onRumble(0.9, 260);
        }
        this.screenShake = Math.max(this.screenShake, 13);
        if (!isAlly) this.cb.onEvent(`⚡ 敵指揮戦車を撃破！無線断線で敵 ${panicked} 部隊が潰走！今だ前線を押し上げろ！`, 'ally');
        else this.cb.onEvent(`⚠ 味方指揮戦車が喪失（${panicked}部隊が動揺）→ 近づいて【鉄の楔オーラ】で立て直せ！`, 'enemy');
      }
    }
  }

  _updateSectorsAndWaves(dt) {
    for (const s of this.op.sectors) {
      const near = this.grid.query(s.x, s.y, s.radius, this.queryBuf);
      let aCnt = 0, eCnt = 0;
      for (const u of near) {
        if (u.alt > 0 || u.state === 'ROUT' || u.type === 'supply') continue;
        if (u.faction === 'ally') aCnt++;
        else eCnt++;
      }
      if (this.player.alive && Math.hypot(this.player.x - s.x, this.player.y - s.y) < s.radius) aCnt += 6;

      const diff = aCnt - eCnt;
      if (diff !== 0) {
        s.progress = Math.max(-100, Math.min(100, s.progress + Math.sign(diff) * Math.min(18, Math.abs(diff) * 2.2) * dt));
        const prev = s.owner;
        if (s.progress >= 100) s.owner = 'ally';
        else if (s.progress <= -100) s.owner = 'enemy';
        if (prev !== s.owner && s.owner !== 'neutral') {
          if (s.owner === 'ally') {
            this.grantXp(45);
            this.cb.onEvent(`拠点 ${s.id} を制圧！味方の増援前線が前進！`, 'ally');
          } else {
            this.cb.onEvent(`拠点 ${s.id} が敵に奪取された！`, 'enemy');
          }
        }
      }
      if (s.owner === 'ally') this.enemyTickets = Math.max(0, this.enemyTickets - 0.35 * dt);
      if (s.owner === 'enemy') this.allyTickets = Math.max(0, this.allyTickets - 0.35 * dt);
    }

    this.waveTimer -= dt;
    if (this.waveTimer <= 0) {
      this.waveTimer = 3.5;
      let aCount = 0, eCount = 0, aCmd = 0, eCmd = 0, aSup = 0, eSup = 0;
      for (const u of this.units) {
        if (u.faction === 'ally') {
          aCount++;
          if (u.type === 'cmd') aCmd++;
          if (u.type === 'supply') aSup++;
        } else {
          eCount++;
          if (u.type === 'cmd') eCmd++;
          if (u.type === 'supply') eSup++;
        }
      }

      if (aCount < 118) {
        const spawnPts = [{ x: this.op.allyHQ.x, y: this.op.allyHQ.y - 80 }];
        for (const s of this.op.sectors) if (s.owner === 'ally') spawnPts.push({ x: s.x, y: s.y + 60 });
        const pt = spawnPts[Math.floor(Math.random() * spawnPts.length)];
        for (let i = 0; i < 12; i++) this.spawnUnit('inf', 'ally', pt.x + (Math.random() - 0.5) * 180, pt.y + (Math.random() - 0.5) * 90);
        for (let i = 0; i < 3; i++) this.spawnUnit('tank', 'ally', pt.x + (Math.random() - 0.5) * 200, pt.y);
        if (aCmd < 5) this.spawnUnit('cmd', 'ally', this.op.allyHQ.x + (Math.random() - 0.5) * 260, this.op.allyHQ.y - 120);
        if (aSup < 4 + (this.meta.doctrines.logistics || 0)) {
          const rx = this.op.vRoads[Math.floor(Math.random() * this.op.vRoads.length)];
          this.spawnUnit('supply', 'ally', rx, this.op.allyHQ.y - 40);
        }
      }

      const enemyCap = Math.min(140, 118 + (this.threat.lv - 1) * 5);
      if (eCount < enemyCap) {
        const spawnPts = [{ x: this.op.enemyHQ.x, y: this.op.enemyHQ.y + 80 }];
        for (const s of this.op.sectors) if (s.owner === 'enemy') spawnPts.push({ x: s.x, y: s.y - 60 });
        const pt = spawnPts[Math.floor(Math.random() * spawnPts.length)];
        for (let i = 0; i < 12; i++) this.spawnUnit('inf', 'enemy', pt.x + (Math.random() - 0.5) * 180, pt.y + (Math.random() - 0.5) * 90);
        for (let i = 0; i < 3; i++) this.spawnUnit('tank', 'enemy', pt.x + (Math.random() - 0.5) * 200, pt.y);
        if (eCmd < 5) this.spawnUnit('cmd', 'enemy', this.op.enemyHQ.x + (Math.random() - 0.5) * 260, this.op.enemyHQ.y + 120);
        if (eSup < 4) {
          const rx = this.op.vRoads[Math.floor(Math.random() * this.op.vRoads.length)];
          this.spawnUnit('supply', 'enemy', rx, this.op.enemyHQ.y + 40);
        }
      }
    }

    this.airTimer -= dt;
    if (this.airTimer <= 0) {
      this.airTimer = 11.0 * this.op.weather.airIntervalMult;
      let aAir = 0, eAir = 0;
      for (const u of this.units) if (u.alt > 0) { if (u.faction === 'ally') aAir++; else eAir++; }
      if (aAir < 6) {
        this.spawnUnit(Math.random() < 0.65 ? 'heli' : 'jet', 'ally', 300 + Math.random() * (WORLD_SIZE - 600), WORLD_SIZE - 100);
      }
      const maxEAir = Math.round(6 * this.op.directive.airMult);
      if (eAir < maxEAir) {
        this.spawnUnit(Math.random() < 0.65 ? 'heli' : 'jet', 'enemy', 300 + Math.random() * (WORLD_SIZE - 600), 100);
      }
    }
  }

  spawnExplosion(x, y, radius, color) {
    this.particles.push({ x, y, vx: 0, vy: 0, life: 0.38, maxLife: 0.38, size: radius, color, ring: true });
    const count = Math.min(8, Math.ceil(radius / 9));
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 30 + Math.random() * 90;
      this.particles.push({
        x, y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd,
        life: 0.35 + Math.random() * 0.35, maxLife: 0.7,
        size: 4 + Math.random() * 6, color: i % 2 === 0 ? color : '#475569', ring: false,
      });
    }
  }

  spawnParticle(x, y, color, life, size, speedScale = 1) {
    if (this.particles.length > 260) return;
    const a = Math.random() * Math.PI * 2;
    const spd = (15 + Math.random() * 55) * speedScale;
    this.particles.push({ x, y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd, life, maxLife: life, size, color, ring: false });
  }

  _updateParticles(dt) {
    let w = 0;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life > 0) this.particles[w++] = p;
    }
    this.particles.length = w;
  }

  _turnToward(cur, target, maxDelta) {
    let diff = target - cur;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    if (Math.abs(diff) <= maxDelta) return target;
    return cur + Math.sign(diff) * maxDelta;
  }
}

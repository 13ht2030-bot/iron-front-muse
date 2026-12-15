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

export const MUSE_ROLES = {
  COMMAND:   { id: 'COMMAND',   label: '指揮', icon: '★', sprite: 'cmd',    hp: 360, speed: 78,  range: 340, fireCd: 1.55, dmg: 24, radius: 22, scale: 2.15 },
  SUPPLY:    { id: 'SUPPLY',    label: '補給', icon: '✚', sprite: 'supply', hp: 260, speed: 94,  range: 240, fireCd: 1.35, dmg: 14, radius: 19, scale: 1.95 },
  SCOUT:     { id: 'SCOUT',     label: '斥候', icon: '⚡', sprite: 'tank',   hp: 230, speed: 128, range: 330, fireCd: 1.15, dmg: 20, radius: 17, scale: 1.78 },
  ASSAULT:   { id: 'ASSAULT',   label: '突撃', icon: '🛡', sprite: 'tank',   hp: 390, speed: 84,  range: 330, fireCd: 1.55, dmg: 34, radius: 21, scale: 2.08 },
  OVERWATCH: { id: 'OVERWATCH', label: '高所', icon: '🎯', sprite: 'tank',   hp: 250, speed: 88,  range: 460, fireCd: 1.75, dmg: 32, radius: 18, scale: 1.90 },
};

const ALLY_ROSTER = [
  { name: 'Muse-Marshal', role: 'COMMAND',   lane: 0.50 },
  { name: 'Muse-Logi',    role: 'SUPPLY',    lane: 0.34 },
  { name: 'Muse-Viper',   role: 'SCOUT',     lane: 0.18 },
  { name: 'Muse-Hawk',    role: 'OVERWATCH', lane: 0.82 },
];

const ENEMY_ROSTER = [
  { name: 'Red-Kaiser',   role: 'COMMAND',   lane: 0.50 },
  { name: 'Red-Convoy',   role: 'SUPPLY',    lane: 0.66 },
  { name: 'Red-Shadow',   role: 'SCOUT',     lane: 0.82 },
  { name: 'Red-Breaker',  role: 'ASSAULT',   lane: 0.34 },
  { name: 'Red-Eagle',    role: 'OVERWATCH', lane: 0.18 },
];

export class GameSim {
  constructor(operation, meta, callbacks) {
    this.op = operation;
    this.meta = meta;
    this.chassis = getSelectedChassis(meta);
    this.threat = getThreatConfig(meta.selectedThreat);
    this.cb = callbacks;

    this.grid = new SpatialGrid(160);
    this.queryBuf = [];
    this.units = [];
    this.respawnQueue = [];
    this.bullets = [];
    this.particles = [];
    this.damageNumbers = [];
    this.damageIndicators = [];
    this.hitMarkerTimer = 0;
    this.hitMarkerKill = false;
    this.radioLinks = [];
    this.supplyLinks = [];
    this.nextUnitId = 1;

    this.time = 0;
    const baseTickets = operation.gameMode === 'CTF' ? 600 : 500;
    this.allyTickets = baseTickets;
    this.enemyTickets = Math.round(baseTickets * (0.95 + this.threat.lv * 0.05));
    this.maxAllyTickets = baseTickets;
    this.maxEnemyTickets = this.enemyTickets;
    this.ended = false;
    this.winner = null;

    this.hitstop = 0;
    this.sandstormPulse = 0;

    // Capture The Flag (CTF) mode state — forward courtyards (~1040m apart for fast action!)
    this.flagScore = { ally: 0, enemy: 0 };
    this.flagWinTarget = 3;
    this.flags = {
      ally:  { x: operation.allyHQ.x,  y: operation.allyHQ.y - 140,  homeX: operation.allyHQ.x,  homeY: operation.allyHQ.y - 140,  state: 'HOME', carrier: null, dropTimer: 0 },
      enemy: { x: operation.enemyHQ.x, y: operation.enemyHQ.y + 140, homeX: operation.enemyHQ.x, homeY: operation.enemyHQ.y + 140, state: 'HOME', carrier: null, dropTimer: 0 },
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
      flagCaptures: 0,
      flagReturns: 0,
      rooftopKills: 0,
      damageDealt: 0,
      teamKills: 0,
    };

    const armorMult = 1 + (meta.doctrines.armor || 0) * 0.15;
    const signalMult = 1 + (meta.doctrines.signal || 0) * 0.15;
    const maxHp = Math.round(this.chassis.hp * armorMult);

    this.player = {
      name: 'YOU (突撃指揮)',
      role: 'ASSAULT',
      x: operation.allyHQ.x,
      y: operation.allyHQ.y - 95,
      vx: 0,
      vy: 0,
      alt: 0,
      roofBuilding: null,
      roofCd: 0,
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
      lastKiller: '',
      level: 1,
      xp: (meta.doctrines.drop_pod || 0) * 40,
      nextXp: 85,
      xpMult: signalMult,
      mods: new Set(this.chassis.startMods),
      rallyRadius: Math.round(280 * signalMult),
      rallyCount: 0,
      supply: 100,
    };

    this.screenShake = 0;
    this._spawnInitialArmies();
  }

  getPlayerRange() {
    const lifeMult = this.player.alt > 20 ? 1.35 : 1.0;
    return Math.round(610 * 1.05 * lifeMult);
  }

  getNearbyRoofBuilding() {
    if (!this.player.alive || this.player.roofBuilding) return null;
    let bestB = null, bestD = 128;
    for (const b of this.op.buildings) {
      if (b.destroyed || !b.hasRooftop) continue;
      const d = Math.hypot(this.player.x - b.rampX, this.player.y - b.rampY);
      if (d < bestD) { bestD = d; bestB = b; }
    }
    return bestB;
  }

  _spawnInitialArmies() {
    // Strictly symmetric mirror deployment for both teams!
    for (const slot of ALLY_ROSTER) {
      const x = 220 + slot.lane * (WORLD_SIZE - 440);
      const y = WORLD_SIZE - 260;
      this.spawnMuse(slot.role, 'ally', x, y, slot.name);
    }
    for (const slot of ENEMY_ROSTER) {
      const x = 220 + slot.lane * (WORLD_SIZE - 440);
      const y = 260;
      this.spawnMuse(slot.role, 'enemy', x, y, slot.name);
    }
  }

  spawnMuse(roleId, faction, x, y, name) {
    const r = MUSE_ROLES[roleId] || MUSE_ROLES.ASSAULT;
    const dir = this.op.directive;
    const isAlly = faction === 'ally';
    const eMult = isAlly ? 1.0 : this.threat.enemyMult;
    const logiSpd = isAlly && roleId === 'SUPPLY' ? 1 + (this.meta.doctrines.logistics || 0) * 0.15 : 1.0;

    const hp = Math.round(r.hp * (roleId === 'COMMAND' && !isAlly ? dir.cmdHpMult * eMult : eMult));
    const u = {
      id: this.nextUnitId++,
      type: r.sprite,
      role: roleId,
      roleLabel: r.label,
      roleIcon: r.icon,
      faction,
      callsign: name,
      x: Math.max(90, Math.min(WORLD_SIZE - 90, x)),
      y: Math.max(90, Math.min(WORLD_SIZE - 90, y)),
      vx: 0,
      vy: 0,
      angle: isAlly ? -Math.PI / 2 : Math.PI / 2,
      hp,
      maxHp: hp,
      speed: r.speed * logiSpd,
      range: r.range,
      fireCd: r.fireCd,
      reload: Math.random() * 0.6,
      dmg: Math.round(r.dmg * (isAlly ? 1.0 : 0.92 + this.threat.lv * 0.06)),
      radius: r.radius,
      alt: 0,
      roofBuilding: null,
      scale: r.scale,
      morale: 100,
      supply: 100,
      cargo: roleId === 'SUPPLY' ? 100 : 0,
      returning: false,
      state: 'ADVANCE',
      cmdLinked: false,
      ralliedTimer: 0,
      spottedTimer: 0,
      targetSector: Math.floor(Math.random() * 3),
      dead: false,
      hitFlash: 0,
      kills: 0,
    };
    this.units.push(u);
    return u;
  }

  /** True 2.5D Line-of-Sight check through intact urban buildings! */
  hasLineOfSight(x1, y1, z1, x2, y2, z2) {
    const elevMax = Math.max(z1 || 0, z2 || 0);
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    if (len2 < 1) return true;
    const bldgs = this.op.buildings;
    for (let i = 0; i < bldgs.length; i++) {
      const b = bldgs[i];
      if (b.destroyed) continue;
      // High ground (>= roofAlt) can shoot over buildings of equal or lower height
      if (elevMax >= (b.roofAlt || 36) + 2) continue;
      // Skip if shooter or target is standing right on/against this building
      const t = Math.max(0, Math.min(1, ((b.x - x1) * dx + (b.y - y1) * dy) / len2));
      if (t <= 0.05 || t >= 0.95) continue;
      const cx = x1 + dx * t;
      const cy = y1 + dy * t;
      const ddx = b.x - cx;
      const ddy = b.y - cy;
      const effR = b.radius * 0.86;
      if (ddx * ddx + ddy * ddy < effR * effR) return false;
    }
    return true;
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
    this.hitMarkerTimer = Math.max(0, this.hitMarkerTimer - dt);
    for (let i = this.damageNumbers.length - 1; i >= 0; i--) {
      const dn = this.damageNumbers[i];
      dn.life -= dt;
      dn.z += 28 * dt;
      if (dn.life <= 0) this.damageNumbers.splice(i, 1);
    }
    for (let i = this.damageIndicators.length - 1; i >= 0; i--) {
      this.damageIndicators[i].life -= dt;
      if (this.damageIndicators[i].life <= 0) this.damageIndicators.splice(i, 1);
    }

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
    p.roofCd = Math.max(0, p.roofCd - dt);
    if (!p.alive) {
      p.respawnTimer -= dt;
      if (p.respawnTimer <= 0) {
        p.alive = true;
        p.hp = p.maxHp;
        p.alt = 0;
        p.roofBuilding = null;
        p.x = this.op.allyHQ.x;
        p.y = this.op.allyHQ.y - 110;
        p.hullAngle = -Math.PI / 2;
        this.cb.onEvent('プレイヤー戦車、前線へ再出撃！', 'ally', 1);
      }
      return;
    }

    if (p.mods.has('repair_aura')) {
      p.hp = Math.min(p.maxHp, p.hp + 13 * dt);
    }

    // Rooftop High-Ground Mount / Dismount (key E or Touch button near ramp)
    if (p.roofBuilding && p.roofBuilding.destroyed) {
      p.roofBuilding = null;
      p.alt = 0;
    }
    if (input.toggleRoof && p.roofCd <= 0) {
      if (p.roofBuilding) {
        const b = p.roofBuilding;
        p.x = b.rampX;
        p.y = b.rampY;
        p.alt = 0;
        p.roofBuilding = null;
        p.roofCd = 0.5;
        this.cb.onEvent('▼ 屋上から地上へ降下', 'ally', 1);
      } else {
        const bestB = this.getNearbyRoofBuilding();
        if (bestB) {
          p.roofBuilding = bestB;
          p.x = bestB.x;
          p.y = bestB.y;
          p.alt = bestB.roofAlt;
          p.roofCd = 0.5;
          this.cb.onSfx('pop', 540);
          this.cb.onEvent('▲ ビル屋上へ展開！（射程+35%・火力+25%・遮蔽越し射撃）', 'ally', 2);
        } else {
          p.roofCd = 0.4;
          this.cb.onEvent('ℹ 屋上展開はビル脇の青いリング（▲屋上）の近くで E を押してください', 'ally', 1);
        }
      }
    }

    p.boostCd = Math.max(0, p.boostCd - dt);
    if (input.boost && p.boostCd <= 0) {
      p.boostTime = 0.85;
      p.boostCd = p.baseBoostCd;
      this.screenShake = Math.max(this.screenShake, 4);
      this.cb.onSfx('pop', 260);
      this.cb.onRumble(0.35, 120);
      if (p.mods.has('dozer_ram')) {
        for (const u of this.units) {
          if (u.faction === 'ally' && !u.dead && Math.hypot(u.x - p.x, u.y - p.y) < p.rallyRadius) {
            u.morale = Math.min(100, u.morale + 35);
            u.ralliedTimer = 4.0;
          }
        }
      }
    }
    p.boostTime = Math.max(0, p.boostTime - dt);

    p.hullAngle += input.turn * p.turnRate * dt;
    const baseSpeed = p.mods.has('dozer_ram') ? p.baseSpeed * 1.16 : p.baseSpeed;
    const inRubble = p.alt === 0 && this._isInRubble(p.x, p.y);
    const spd = (p.boostTime > 0 ? baseSpeed * 1.65 : baseSpeed) * (inRubble ? 0.58 : 1.0);
    p.vx = Math.cos(p.hullAngle) * input.throttle * spd;
    p.vy = Math.sin(p.hullAngle) * input.throttle * spd;

    p.x = Math.max(60, Math.min(WORLD_SIZE - 60, p.x + p.vx * dt));
    p.y = Math.max(60, Math.min(WORLD_SIZE - 60, p.y + p.vy * dt));

    if (p.roofBuilding) {
      // Constrain tank to rooftop deck; driving far off edge drops back to street
      const b = p.roofBuilding;
      const dist = Math.hypot(p.x - b.x, p.y - b.y);
      if (dist > b.radius * 0.82) {
        if (Math.abs(input.throttle) > 0.5 && dist > b.radius * 1.05) {
          p.alt = 0;
          p.roofBuilding = null;
          this.cb.onEvent('▼ 屋上から地上へ降下', 'ally', 1);
        } else {
          const ang = Math.atan2(p.y - b.y, p.x - b.x);
          p.x = b.x + Math.cos(ang) * (b.radius * 0.82);
          p.y = b.y + Math.sin(ang) * (b.radius * 0.82);
        }
      }
    } else {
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
      if (this.op.obstacles) {
        for (const o of this.op.obstacles) {
          if (o.destroyed) continue;
          const dx = p.x - o.x;
          const dy = p.y - o.y;
          const minD = p.radius + o.radius;
          const d2 = dx * dx + dy * dy;
          if (d2 < minD * minD && d2 > 0.01) {
            const d = Math.sqrt(d2);
            p.x = o.x + (dx / d) * minD;
            p.y = o.y + (dy / d) * minD;
          }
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
      const highGroundMult = p.alt > 20 ? 1.25 : 1.0;
      const lifeMult = p.alt > 20 ? 1.35 : 1.0;
      const shots = twin ? [-7, 7] : [0];
      for (const off of shots) {
        const perp = p.turretAngle + Math.PI / 2;
        const bx = p.x + Math.cos(p.turretAngle) * 26 + Math.cos(perp) * off;
        const by = p.y + Math.sin(p.turretAngle) * 26 + Math.sin(perp) * off;
        this.bullets.push({
          x: bx,
          y: by,
          z: p.alt + 12,
          vx: Math.cos(p.turretAngle) * 610,
          vy: Math.sin(p.turretAngle) * 610,
          faction: 'ally',
          fromPlayer: true,
          shooterName: p.name,
          fromRoof: p.alt > 20,
          dmg: Math.round((p.mods.has('ap_pierce') ? p.cannonDmg * 1.2 : p.cannonDmg) * highGroundMult),
          splash: p.mods.has('he_demo') ? 74 : 26,
          pierce: p.mods.has('ap_pierce') ? 2 : 0,
          antiAir: false,
          life: 1.05 * lifeMult,
          color: p.alt > 20 ? '#38bdf8' : (p.mods.has('ap_pierce') ? '#38bdf8' : '#fde047'),
          size: 4.8,
        });
        this.spawnParticle(bx, by, '#fef08a', 0.16, 12, 0);
      }
    }
  }

  _updateCommandAndSupply(dt) {
    this.radioLinks.length = 0;
    this.supplyLinks.length = 0;
    const p = this.player;
    const dir = this.op.directive;
    const cmdRangeBase = dir.id === 'IRON_DISCIPLINE' ? 430 : 370;

    for (let i = 0; i < this.units.length; i++) {
      this.units[i].cmdLinked = false;
      this.units[i].spottedTimer = Math.max(0, this.units[i].spottedTimer - dt);
    }

    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (u.dead) continue;

      if (u.role === 'COMMAND') {
        const rad = u.faction === 'enemy' ? cmdRangeBase : 370;
        for (let j = 0; j < this.units.length; j++) {
          const ally = this.units[j];
          if (ally === u || ally.dead || ally.faction !== u.faction) continue;
          if (Math.hypot(ally.x - u.x, ally.y - u.y) <= rad) {
            ally.cmdLinked = true;
            ally.morale = Math.min(100, ally.morale + 16 * dt);
            this.radioLinks.push({ x1: u.x, y1: u.y, x2: ally.x, y2: ally.y, faction: u.faction, isPlayer: false });
          }
        }
        if (u.faction === 'ally' && p.alive && Math.hypot(p.x - u.x, p.y - u.y) <= rad) {
          this.radioLinks.push({ x1: u.x, y1: u.y, x2: p.x, y2: p.y, faction: 'ally', isPlayer: false });
        }
      } else if (u.role === 'SUPPLY' && u.cargo > 5) {
        const rad = 210;
        for (let j = 0; j < this.units.length; j++) {
          const ally = this.units[j];
          if (ally === u || ally.dead || ally.faction !== u.faction) continue;
          if (Math.hypot(ally.x - u.x, ally.y - u.y) <= rad && (ally.supply < 92 || ally.hp < ally.maxHp)) {
            const transfer = Math.min(u.cargo, 48 * dt);
            ally.supply = Math.min(100, ally.supply + transfer * 1.6);
            ally.hp = Math.min(ally.maxHp, ally.hp + 18 * dt);
            u.cargo = Math.max(0, u.cargo - transfer * 0.28);
            this.supplyLinks.push({ x1: u.x, y1: u.y, x2: ally.x, y2: ally.y, faction: u.faction });
          }
        }
        if (u.faction === 'ally' && p.alive && Math.hypot(p.x - u.x, p.y - u.y) <= rad && p.hp < p.maxHp) {
          p.hp = Math.min(p.maxHp, p.hp + 20 * dt);
          this.supplyLinks.push({ x1: u.x, y1: u.y, x2: p.x, y2: p.y, faction: 'ally' });
        }
        if (u.cargo <= 8) u.returning = true;
      } else if (u.role === 'SCOUT') {
        // Scout recon radar spots enemies even around urban corners!
        const reconR = 520 * this.op.weather.sightMult;
        for (let j = 0; j < this.units.length; j++) {
          const e = this.units[j];
          if (e.dead || e.faction === u.faction) continue;
          if (Math.hypot(e.x - u.x, e.y - u.y) <= reconR) {
            e.spottedTimer = Math.max(e.spottedTimer, 3.5);
          }
        }
      }
    }

    // Player "Iron Wedge" Rally Aura
    p.rallyCount = 0;
    if (p.alive) {
      for (let j = 0; j < this.units.length; j++) {
        const u = this.units[j];
        if (u.dead || u.faction !== 'ally') continue;
        if (Math.hypot(u.x - p.x, u.y - p.y) > p.rallyRadius) continue;
        const wasBroken = u.morale < 38;
        u.cmdLinked = true;
        u.morale = Math.min(100, u.morale + 30 * dt);
        u.ralliedTimer = Math.max(u.ralliedTimer, 1.8);
        if (p.mods.has('repair_aura')) {
          u.hp = Math.min(u.maxHp, u.hp + 12 * dt);
          u.supply = Math.min(100, u.supply + 18 * dt);
        }
        if (wasBroken && u.morale >= 38) {
          this.stats.rallies++;
          this.grantXp(16);
          this.cb.onEvent(`★ ${u.callsign} の士気を立て直した！`, 'ally', 1);
        }
        this.radioLinks.push({ x1: p.x, y1: p.y, x2: u.x, y2: u.y, faction: 'ally', isPlayer: true });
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

      if (u.roofBuilding && u.roofBuilding.destroyed) {
        u.roofBuilding = null;
        u.alt = 0;
      }

      const isAlly = u.faction === 'ally';
      const homeHQ = isAlly ? this.op.allyHQ : this.op.enemyHQ;
      const targetHQ = isAlly ? this.op.enemyHQ : this.op.allyHQ;
      const enemyFlag = isAlly ? this.flags.enemy : this.flags.ally;
      const ownFlag = isAlly ? this.flags.ally : this.flags.enemy;
      const isCarryingFlag = this.op.gameMode === 'CTF' && enemyFlag.carrier === u;

      // Passive fuel/ammo drain
      if (u.role !== 'SUPPLY') {
        u.supply = Math.max(0, u.supply - 1.5 * drainMult * dt);
        if (!isAlly && u.supply < 25) lowAmmoEnemy++;
      }

      // Morale state
      if (!u.cmdLinked && u.hp < u.maxHp * 0.65) {
        u.morale = Math.max(0, u.morale - 3.2 * this.op.directive.moraleMult * dt);
      } else if (u.morale < 32) {
        u.morale = Math.min(100, u.morale + 6.5 * dt);
      }

      if (u.morale < 28 && u.role !== 'COMMAND') {
        u.state = 'ROUT';
        routedCount++;
      } else if (u.morale < 48) {
        u.state = 'SHAKEN';
      } else if (u.ralliedTimer > 0) {
        u.state = 'RALLIED';
      } else {
        u.state = 'ADVANCE';
      }

      // Routing Muses retreat toward Home HQ (and dismount rooftops)
      if (u.state === 'ROUT') {
        if (u.roofBuilding) { u.roofBuilding = null; u.alt = 0; }
        const fleeAng = Math.atan2(homeHQ.y - u.y, homeHQ.x - u.x) + Math.sin(this.time * 4 + u.id) * 0.25;
        u.angle = this._turnToward(u.angle, fleeAng, 4.5 * dt);
        const spd = u.speed * 1.18;
        u.vx = Math.cos(u.angle) * spd;
        u.vy = Math.sin(u.angle) * spd;
        u.x = Math.max(70, Math.min(WORLD_SIZE - 70, u.x + u.vx * dt));
        u.y = Math.max(70, Math.min(WORLD_SIZE - 70, u.y + u.vy * dt));
        this._resolveBuildingCollision(u);
        continue;
      }

      // Acquire nearest visible enemy (respects 2.5D building LOS unless Scout-spotted!)
      const effRange = u.range * (u.alt > 20 ? 1.35 : 1.0);
      const searchR = effRange * 1.35 * sightMult;
      let target = null;
      let bestDist = 999999;
      for (let j = 0; j < this.units.length; j++) {
        const e = this.units[j];
        if (e.dead || e.faction === u.faction) continue;
        const d = Math.hypot(e.x - u.x, e.y - u.y);
        if (d > searchR) continue;
        const hasLos = this.hasLineOfSight(u.x, u.y, u.alt, e.x, e.y, e.alt);
        if (!hasLos && e.spottedTimer <= 0) continue;
        if (d < bestDist) { bestDist = d; target = e; }
      }
      if (!isAlly && this.player.alive) {
        const dp = Math.hypot(this.player.x - u.x, this.player.y - u.y);
        if (dp < searchR && dp < bestDist * 1.05 && this.hasLineOfSight(u.x, u.y, u.alt, this.player.x, this.player.y, this.player.alt)) {
          bestDist = dp;
          target = this.player;
        }
      }
      if (this.op.gameMode !== 'CTF') {
        const dHQ = Math.hypot(targetHQ.x - u.x, targetHQ.y - u.y);
        if (dHQ < effRange * 1.1 && dHQ < bestDist) { target = targetHQ; bestDist = dHQ; }
      }

      // Role-specific Tactical Goal Selection
      let goalX = targetHQ.x;
      let goalY = targetHQ.y;
      let wantHold = false;

      if (isCarryingFlag) {
        // Sprint straight back to Home HQ with the enemy flag!
        if (u.roofBuilding) { u.roofBuilding = null; u.alt = 0; }
        goalX = homeHQ.x;
        goalY = homeHQ.y;
      } else if (u.role === 'SUPPLY') {
        if (u.returning) {
          goalX = homeHQ.x;
          goalY = homeHQ.y;
          if (Math.hypot(u.x - homeHQ.x, u.y - homeHQ.y) < 140) {
            u.cargo = 100;
            u.returning = false;
          }
        } else {
          // Seek lowest HP/supply teammate (or allied flag carrier)
          let neediest = null, needScore = -1;
          for (const a of this.units) {
            if (a === u || a.dead || a.faction !== u.faction) continue;
            const sc = (1 - a.hp / a.maxHp) * 100 + (100 - a.supply) * 0.7 + (enemyFlag.carrier === a ? 80 : 0);
            if (sc > needScore) { needScore = sc; neediest = a; }
          }
          if (isAlly && this.player.alive && (1 - this.player.hp / this.player.maxHp) * 110 > needScore) {
            neediest = this.player;
          }
          if (neediest) {
            goalX = neediest.x;
            goalY = neediest.y + (isAlly ? 70 : -70);
          } else {
            goalX = WORLD_SIZE * 0.5;
            goalY = isAlly ? WORLD_SIZE * 0.62 : WORLD_SIZE * 0.38;
          }
        }
      } else if (u.role === 'OVERWATCH') {
        // In CTF: dedicated Flag Defender! Guards own flag & intercepts enemy carrier immediately
        if (this.op.gameMode === 'CTF' && ownFlag.state !== 'HOME') {
          if (u.roofBuilding) { u.roofBuilding = null; u.alt = 0; }
          goalX = ownFlag.x;
          goalY = ownFlag.y;
        } else if (u.roofBuilding && !u.roofBuilding.destroyed) {
          goalX = u.roofBuilding.x;
          goalY = u.roofBuilding.y;
          wantHold = true;
        } else {
          // Pick an intact tall rooftop near OWN flag / defensive half!
          const defY = isAlly ? WORLD_SIZE * 0.68 : WORLD_SIZE * 0.32;
          let bestB = null, bestScore = 999999;
          for (const b of this.op.buildings) {
            if (b.destroyed || !b.hasRooftop) continue;
            const dDef = Math.abs(b.y - defY) * 1.2 + Math.hypot(b.x - u.x, b.y - u.y) * 0.6;
            if (dDef < bestScore) { bestScore = dDef; bestB = b; }
          }
          if (bestB) {
            goalX = bestB.rampX;
            goalY = bestB.rampY;
            if (Math.hypot(u.x - bestB.rampX, u.y - bestB.rampY) < 46) {
              u.roofBuilding = bestB;
              u.x = bestB.x;
              u.y = bestB.y;
              u.alt = bestB.roofAlt;
              this.cb.onEvent(`🎯 ${u.callsign} が自陣防衛のためビル屋上へ展開！`, isAlly ? 'ally' : 'enemy', 1);
            }
          } else {
            goalX = ownFlag.homeX;
            goalY = ownFlag.homeY + (isAlly ? -80 : 80);
          }
        }
      } else if (this.op.gameMode === 'CTF') {
        if (u.role === 'SCOUT') {
          // Dedicated Flag Runner: beelines enemy flag (or escorts allied carrier), never stops to duel!
          if (enemyFlag.state !== 'CARRIED') {
            goalX = enemyFlag.x; goalY = enemyFlag.y;
          } else {
            goalX = enemyFlag.x; goalY = enemyFlag.y;
          }
        } else if (u.role === 'COMMAND') {
          // Commander escorts flag carrier or holds midfield to buff squad
          if (enemyFlag.state === 'CARRIED' && enemyFlag.carrier) {
            goalX = enemyFlag.carrier.x;
            goalY = enemyFlag.carrier.y + (isAlly ? 65 : -65);
          } else if (ownFlag.state !== 'HOME') {
            goalX = ownFlag.x; goalY = ownFlag.y;
          } else {
            goalX = WORLD_SIZE * 0.5;
            goalY = isAlly ? WORLD_SIZE * 0.54 : WORLD_SIZE * 0.46;
          }
        } else {
          // Assault fights midfield / breaches enemy flag defense / intercepts enemy carrier
          if (ownFlag.state !== 'HOME') {
            goalX = ownFlag.x; goalY = ownFlag.y;
          } else if (enemyFlag.state === 'CARRIED' && enemyFlag.carrier) {
            goalX = enemyFlag.carrier.x; goalY = enemyFlag.carrier.y;
          } else {
            goalX = enemyFlag.x; goalY = enemyFlag.y;
          }
        }
      } else {
        // Conquest mode
        const sec = this.op.sectors[u.targetSector];
        if (sec && sec.owner !== u.faction) { goalX = sec.x; goalY = sec.y; }
        if (u.role === 'COMMAND') goalY += isAlly ? 95 : -95;
      }

      let desiredAng = Math.atan2(goalY - u.y, goalX - u.x);
      let moveFactor = wantHold ? 0.0 : 1.0;
      // Flag Runner (SCOUT) & Flag Carrier never stop to duel — keep sprinting toward objective!
      const isFlagRunner = this.op.gameMode === 'CTF' && u.role === 'SCOUT';
      if (target && !isCarryingFlag && !isFlagRunner && !wantHold && u.role !== 'SUPPLY') {
        const tAng = Math.atan2(target.y - u.y, target.x - u.x);
        if (bestDist <= effRange * 0.85 && this.hasLineOfSight(u.x, u.y, u.alt, target.x, target.y, target.alt || 0)) {
          desiredAng = tAng;
          moveFactor = 0.35;
        }
      } else if (wantHold && target) {
        desiredAng = Math.atan2(target.y - u.y, target.x - u.x);
      }

      // Rubble roadblock slowdown! (Severely slows Supply Muses!)
      const inRubble = u.alt === 0 && this._isInRubble(u.x, u.y);
      const rubbleMult = inRubble ? (u.role === 'SUPPLY' ? 0.28 : 0.55) : 1.0;
      const lowSupply = u.role !== 'SUPPLY' && u.supply < 25;
      const carrierSpd = isCarryingFlag ? (u.cmdLinked ? 1.24 : 1.12) : 1.0;
      const spdMult = (u.state === 'RALLIED' ? 1.2 : u.state === 'SHAKEN' ? 0.68 : 1.0) * (lowSupply ? 0.72 : 1.0) * rubbleMult * carrierSpd;

      u.angle = this._turnToward(u.angle, desiredAng, 3.8 * dt);
      if (!wantHold) {
        u.vx = Math.cos(u.angle) * u.speed * moveFactor * spdMult;
        u.vy = Math.sin(u.angle) * u.speed * moveFactor * spdMult;
        u.x = Math.max(70, Math.min(WORLD_SIZE - 70, u.x + u.vx * dt));
        u.y = Math.max(70, Math.min(WORLD_SIZE - 70, u.y + u.vy * dt));
        if (u.alt === 0) this._resolveBuildingCollision(u);
      }

      // Fire at target ONLY if Line of Sight is clear (or Assault demolishing blocking building!)
      if (target && bestDist <= effRange * sightMult && u.reload <= 0) {
        const hasLos = this.hasLineOfSight(u.x, u.y, u.alt, target.x, target.y, target.alt || 0);
        if (hasLos || u.role === 'ASSAULT') {
          const supplyRof = lowSupply ? 1.9 : 1.0;
          const rofMult = (u.state === 'RALLIED' ? 0.75 : u.cmdLinked ? 0.82 : u.state === 'SHAKEN' ? 1.45 : 1.0) * supplyRof;
          u.reload = u.fireCd * rofMult * (0.9 + Math.random() * 0.2);
          if (u.role !== 'SUPPLY') u.supply = Math.max(0, u.supply - 6.5 * drainMult);

          const ang = Math.atan2(target.y - u.y, target.x - u.x) + (Math.random() - 0.5) * (u.state === 'SHAKEN' ? 0.22 : 0.06);
          const bSpd = u.role === 'OVERWATCH' ? 620 : 510;
          const highGroundMult = u.alt > 20 ? 1.25 : 1.0;
          const spotMult = target.spottedTimer > 0 ? 1.2 : 1.0;
          this.bullets.push({
            x: u.x + Math.cos(ang) * (u.radius + 5),
            y: u.y + Math.sin(ang) * (u.radius + 5),
            z: u.alt + 12,
            vx: Math.cos(ang) * bSpd,
            vy: Math.sin(ang) * bSpd,
            faction: u.faction,
            fromPlayer: false,
            shooterName: u.callsign,
            shooterRef: u,
            fromRoof: u.alt > 20,
            bldgDmgMult: u.role === 'ASSAULT' ? 1.7 : 1.0,
            dmg: Math.round(u.dmg * highGroundMult * spotMult),
            splash: u.role === 'ASSAULT' ? 32 : 16,
            pierce: 0,
            antiAir: false,
            life: (effRange / bSpd) * 1.15,
            color: u.alt > 20 ? '#fde047' : (isAlly ? '#60a5fa' : '#f87171'),
            size: u.role === 'ASSAULT' ? 4.2 : 3.4,
          });
        }
      }
    }

    this.stats.routedNow = routedCount;
    this.stats.lowAmmoEnemy = lowAmmoEnemy;
    if (routedCount > this.stats.maxRoutedAtOnce) this.stats.maxRoutedAtOnce = routedCount;
  }

  _resolveBuildingCollision(u) {
    const ur = u.radius;
    const bldgs = this.op.buildings;
    for (let i = 0; i < bldgs.length; i++) {
      const b = bldgs[i];
      if (b.destroyed) continue;
      const minD = ur + b.radius;
      const dx = u.x - b.x;
      if (dx > minD || dx < -minD) continue;
      const dy = u.y - b.y;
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
    for (const flagSide of ['ally', 'enemy']) {
      const f = this.flags[flagSide];
      const enemySide = flagSide === 'ally' ? 'enemy' : 'ally';
      const enemyHQ = enemySide === 'ally' ? this.op.allyHQ : this.op.enemyHQ;

      if (f.state === 'CARRIED') {
        f.dropTimer = 0;
        const c = f.carrier;
        const alive = c === this.player ? c.alive : (c && !c.dead);
        if (!alive) {
          f.state = 'DROPPED';
          f.carrier = null;
          f.dropTimer = 18.0;
          this.cb.onEvent(`🚩 ${flagSide === 'ally' ? '自陣BLUE' : '敵陣RED'}フラッグが落下！（18秒で自動帰還）`, enemySide === 'ally' ? 'enemy' : 'ally', 3);
        } else {
          f.x = c.x;
          f.y = c.y;
          // Check capture at carrier's home base!
          if (Math.hypot(f.x - enemyHQ.x, f.y - enemyHQ.y) < 135) {
            this.flagScore[enemySide]++;
            f.state = 'HOME';
            f.carrier = null;
            f.x = f.homeX;
            f.y = f.homeY;
            this.cb.onSfx('levelup');
            // Huge ticket & morale swing on Flag Capture!
            if (enemySide === 'ally') {
              this.allyTickets = Math.min(this.maxAllyTickets, this.allyTickets + 120);
              this.enemyTickets = Math.max(0, this.enemyTickets - 120);
            } else {
              this.enemyTickets = Math.min(this.maxEnemyTickets, this.enemyTickets + 120);
              this.allyTickets = Math.max(0, this.allyTickets - 120);
            }
            for (const u of this.units) {
              if (u.dead) continue;
              if (u.faction === enemySide) u.morale = Math.min(100, u.morale + 40);
              else u.morale = Math.max(0, u.morale - 30);
            }
            const carrierName = c === this.player ? this.player.name : (c.callsign || 'Muse');
            if (c === this.player) {
              this.stats.flagCaptures++;
              this.grantXp(150);
            } else if (enemySide === 'ally') {
              this.grantXp(60);
            }
            this.cb.onEvent(
              `🚩 フラッグ奪還！！ ${carrierName} が持ち帰った！（BLUE ${this.flagScore.ally} - ${this.flagScore.enemy} RED / チケット+120）`,
              enemySide === 'ally' ? 'ally' : 'enemy',
              3
            );
          }
        }
      } else {
        if (f.state === 'DROPPED') {
          f.dropTimer -= dt;
          if (f.dropTimer <= 0) {
            f.state = 'HOME';
            f.x = f.homeX;
            f.y = f.homeY;
            this.cb.onEvent(`🛡 ${flagSide === 'ally' ? '自陣BLUE' : '敵陣RED'}フラッグが自陣へ自動帰還`, flagSide === 'ally' ? 'ally' : 'enemy', 2);
            continue;
          }
        }
        // Player pickup / return
        if (flagSide === 'enemy' && this.player.alive && this.player.alt === 0 && Math.hypot(this.player.x - f.x, this.player.y - f.y) < 52) {
          f.state = 'CARRIED';
          f.carrier = this.player;
          this.cb.onEvent('🚩 敵REDフラッグを奪取！自陣BLUE HQへ持ち帰れ！', 'ally', 3);
          continue;
        }
        if (flagSide === 'ally' && f.state === 'DROPPED' && this.player.alive && this.player.alt === 0 && Math.hypot(this.player.x - f.x, this.player.y - f.y) < 52) {
          f.state = 'HOME';
          f.x = f.homeX;
          f.y = f.homeY;
          this.stats.flagReturns++;
          this.grantXp(45);
          this.cb.onEvent('🛡 味方BLUEフラッグを自陣へ回収！', 'ally', 2);
          continue;
        }
        for (const u of this.units) {
          if (u.dead || u.alt > 0 || u.role === 'SUPPLY' || u.state === 'ROUT') continue;
          if (Math.hypot(u.x - f.x, u.y - f.y) > 48) continue;
          if (u.faction === enemySide) {
            f.state = 'CARRIED';
            f.carrier = u;
            this.cb.onEvent(`🚩 ${u.callsign} [${u.roleLabel}] が${flagSide === 'ally' ? '味方BLUE' : '敵RED'}フラッグを奪取！`, enemySide === 'ally' ? 'ally' : 'enemy', 3);
            break;
          } else if (u.faction === flagSide && f.state === 'DROPPED') {
            f.state = 'HOME';
            f.x = f.homeX;
            f.y = f.homeY;
            this.cb.onEvent(`🛡 ${u.callsign} が${flagSide === 'ally' ? 'BLUE' : 'RED'}フラッグを回収！`, flagSide === 'ally' ? 'ally' : 'enemy', 2);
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
      const bz = b.z || 12;

      if (!b.antiAir) {
        for (let j = 0; j < this.op.buildings.length; j++) {
          const bldg = this.op.buildings[j];
          if (bldg.destroyed) continue;
          // High-ground shots fly OVER lower buildings & roofs they originated from!
          if (bz > (bldg.roofAlt || 34) + 6) continue;
          const dx = b.x - bldg.x;
          const dy = b.y - bldg.y;
          if (dx * dx + dy * dy < bldg.radius * bldg.radius) {
            const bDmg = (b.fromPlayer && this.player.mods.has('he_demo') ? b.dmg * 1.9 : b.dmg * 0.95) * (b.bldgDmgMult || 1.0);
            this.damageBuilding(bldg, bDmg, b.fromPlayer, b.shooterName);
            if (b.pierce > 0) b.pierce--;
            else hit = true;
            break;
          }
        }
        if (!hit && bz < 26 && this.op.obstacles) {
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

      if (!hit && this.op.gameMode !== 'CTF') {
        const enemyHQ = b.faction === 'ally' ? this.op.enemyHQ : this.op.allyHQ;
        if (Math.hypot(b.x - enemyHQ.x, b.y - enemyHQ.y) < enemyHQ.radius) {
          enemyHQ.hp = Math.max(0, enemyHQ.hp - b.dmg);
          this.spawnExplosion(b.x, b.y, 18, '#fb923c');
          hit = true;
        }
      }

      if (!hit && b.faction === 'enemy' && this.player.alive) {
        if (Math.hypot(b.x - this.player.x, b.y - this.player.y) < this.player.radius + 4) {
          const roofCover = this.player.alt > 20 && !b.fromRoof ? 0.75 : 1.0;
          const taken = (this.player.mods.has('dozer_ram') ? b.dmg * 0.8 : b.dmg) * roofCover;
          this.player.hp -= taken;
          this.screenShake = Math.max(this.screenShake, 4.5);
          // Push large screen-edge directional damage indicator!
          const srcX = b.shooterRef ? b.shooterRef.x : (b.x - b.vx * 0.2);
          const srcY = b.shooterRef ? b.shooterRef.y : (b.y - b.vy * 0.2);
          this.damageIndicators.push({
            angle: Math.atan2(srcY - this.player.y, srcX - this.player.x),
            life: 0.9,
            maxLife: 0.9,
          });
          this.spawnParticle(b.x, b.y, '#f87171', 0.28, 10, 1);
          if (this.player.hp <= 0) {
            this.player.alive = false;
            this.player.alt = 0;
            this.player.roofBuilding = null;
            this.player.respawnTimer = 6.0;
            this.player.lastKiller = b.shooterName || '敵Muse';
            this.allyTickets = Math.max(0, this.allyTickets - 20);
            this.spawnExplosion(this.player.x, this.player.y, 48, '#f97316');
            this.screenShake = 14;
            this.cb.onSfx('explosion', 1.4);
            this.cb.onRumble(0.85, 280);
            this.cb.onEvent(`💀 ${this.player.lastKiller} に撃破された！6秒後に再出撃（チケット -20）`, 'enemy', 3);
          }
          hit = true;
        }
      }

      if (!hit) {
        for (let j = 0; j < this.units.length; j++) {
          const u = this.units[j];
          if (u.dead || u.faction === b.faction) continue;
          if (Math.hypot(b.x - u.x, b.y - u.y) < u.radius + b.size + 4) {
            let dmg = b.dmg;
            if (u.alt > 20 && !b.fromRoof) dmg *= 0.75;
            if (b.fromPlayer && (u.role === 'COMMAND' || u.role === 'SUPPLY')) {
              if (this.player.mods.has('ap_pierce')) dmg *= 1.4;
              if (this.player.mods.has('recon_drone')) dmg *= 1.35;
            }
            const roundedDmg = Math.round(dmg);
            if (b.fromPlayer) {
              this.stats.damageDealt += roundedDmg;
              this.hitMarkerTimer = 0.25;
              this.hitMarkerKill = u.hp - dmg <= 0;
              this.cb.onSfx('pop', this.hitMarkerKill ? 980 : 620);
              this.damageNumbers.push({
                x: u.x + (Math.random() - 0.5) * 14,
                y: u.y + (Math.random() - 0.5) * 14,
                z: (u.alt || 0) + 32,
                val: roundedDmg,
                crit: this.hitMarkerKill || b.fromRoof || u.role === 'COMMAND',
                life: 0.95,
                maxLife: 0.95,
              });
              this.spawnExplosion(b.x, b.y, 22, '#fef08a');
            }
            this.damageUnit(u, dmg, b.fromPlayer, b.shooterName, b.shooterRef, b.fromRoof);
            if (b.splash > 0) this._applySplash(b.x, b.y, b.splash, b.dmg * 0.55, b.faction, b.fromPlayer, b.shooterName, b.shooterRef);
            if (b.pierce > 0) b.pierce--;
            else { hit = true; break; }
          }
        }
      }

      if (!hit) this.bullets[w++] = b;
    }
    this.bullets.length = w;
  }

  _applySplash(x, y, radius, dmg, faction, fromPlayer, shooterName, shooterRef) {
    this.spawnExplosion(x, y, radius * 0.55, '#fb923c');
    if (radius > 45) this.op.stampCrater(x, y, radius * 0.35, false);
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (u.dead || u.faction === faction) continue;
      if (Math.hypot(u.x - x, u.y - y) <= radius) {
        this.damageUnit(u, dmg, fromPlayer, shooterName, shooterRef, false);
        u.morale = Math.max(0, u.morale - 10 * this.op.directive.moraleMult);
      }
    }
  }

  damageBuilding(bldg, dmg, fromPlayer, shooterName = '') {
    if (bldg.destroyed) return;
    bldg.hp -= dmg;
    this.spawnParticle(
      bldg.x + (Math.random() - 0.5) * 40,
      bldg.y + (Math.random() - 0.5) * 40,
      '#cbd5e1', 0.45, 9, 1
    );
    if (bldg.hp <= 0) {
      bldg.destroyed = true;
      bldg.hp = 0;
      this.stats.buildingsDestroyed++;
      this.op.stampCrater(bldg.x, bldg.y, bldg.radius * 1.15, true);
      this.spawnExplosion(bldg.x, bldg.y, 78, '#f97316');
      if (fromPlayer) {
        this.screenShake = Math.max(this.screenShake, 11);
        this.cb.onSfx('explosion', 1.35);
        this.cb.onRumble(0.55, 160);
        this.grantXp(22);
      }
      // Drop & damage anyone standing on this building's rooftop!
      if (this.player.alive && this.player.roofBuilding === bldg) {
        this.player.roofBuilding = null;
        this.player.alt = 0;
        this.player.hp = Math.max(10, this.player.hp - 75);
        this.cb.onEvent('⚠ ビル崩壊！屋上から転落し大ダメージ！', 'enemy', 2);
      }
      for (const u of this.units) {
        if (u.dead) continue;
        if (u.roofBuilding === bldg) {
          u.roofBuilding = null;
          u.alt = 0;
          u.morale = Math.max(0, u.morale - 50);
          this.damageUnit(u, 90, fromPlayer, shooterName || 'ビル崩壊');
          this.cb.onEvent(`💥 ビル崩壊！屋上の ${u.callsign} が転落＆大ダメージ！`, u.faction === 'enemy' ? 'ally' : 'enemy', 2);
        } else if (fromPlayer && u.faction === 'enemy' && Math.hypot(u.x - bldg.x, u.y - bldg.y) < (this.player.mods.has('rubble_shock') ? 240 : 120)) {
          u.morale = Math.max(0, u.morale - (this.player.mods.has('rubble_shock') ? 55 : 22) * this.op.directive.moraleMult);
          if (this.player.mods.has('rubble_shock')) this.damageUnit(u, 45, true, this.player.name);
        }
      }
      if (fromPlayer) {
        this.cb.onEvent('🏚 大型ビル崩壊！瓦礫が通りを塞ぎ補給路を遮断！', 'ally', 2);
      }
    }
  }

  damageUnit(u, dmg, fromPlayer, shooterName = '', shooterRef = null, fromRoof = false) {
    if (u.dead) return;
    u.hp -= dmg;
    u.hitFlash = 1.0;
    u.morale = Math.max(0, u.morale - 7 * this.op.directive.moraleMult);

    if (u.hp <= 0) {
      u.dead = true;
      u.roofBuilding = null;
      u.alt = 0;
      const isAlly = u.faction === 'ally';
      const ticketCost = u.role === 'COMMAND' ? 25 : u.role === 'SUPPLY' ? 18 : 15;
      if (isAlly) this.allyTickets = Math.max(0, this.allyTickets - ticketCost);
      else this.enemyTickets = Math.max(0, this.enemyTickets - ticketCost);

      // Schedule Muse respawn after 11s so every kill creates a real 5v4 power play!
      this.respawnQueue.push({
        role: u.role,
        faction: u.faction,
        name: u.callsign,
        timer: 11.0,
      });

      if (shooterRef) shooterRef.kills = (shooterRef.kills || 0) + 1;

      this.spawnExplosion(u.x, u.y, u.role === 'COMMAND' || u.role === 'SUPPLY' ? 62 : 38, isAlly ? '#38bdf8' : '#fb923c');

      if (!isAlly) {
        this.stats.teamKills++;
        if (fromPlayer) {
          this.stats.kills++;
          if (fromRoof) this.stats.rooftopKills++;
          this.grantXp(u.role === 'COMMAND' ? 75 : u.role === 'SUPPLY' ? 60 : 42);
        } else if (this.player.alive && Math.hypot(u.x - this.player.x, u.y - this.player.y) < this.player.rallyRadius) {
          this.grantXp(this.player.mods.has('flagship') ? 22 : 12);
        }
      }

      const killerLabel = fromPlayer ? this.player.name : (shooterName || (isAlly ? '敵Muse' : '味方Muse'));

      // === EMERGENT EVENT 1: SUPPLY MUSE COOK-OFF ===
      if (u.role === 'SUPPLY') {
        if (!isAlly && fromPlayer) this.stats.supplyKills++;
        this.spawnExplosion(u.x, u.y, 92, '#facc15');
        for (const o of this.units) {
          if (o.dead || o.faction !== u.faction) continue;
          if (Math.hypot(o.x - u.x, o.y - u.y) < 220) {
            o.morale = Math.max(0, o.morale - 35 * this.op.directive.moraleMult);
            o.supply = Math.max(0, o.supply - 40);
            o.hp -= 35;
          }
        }
        if (fromPlayer) {
          this.hitstop = 0.042;
          this.screenShake = Math.max(this.screenShake, 12);
          this.cb.onSfx('explosion', 1.5);
          this.cb.onRumble(0.7, 200);
        }
        this.cb.onEvent(`🔥 ${killerLabel} が補給機 ${u.callsign} を撃破！弾薬誘爆＆補給網が途絶！`, isAlly ? 'enemy' : 'ally', 2);
      } else if (u.role === 'COMMAND') {
        // === EMERGENT EVENT 2: COMMAND MUSE LOST -> SQUAD-WIDE MORALE CASCADE ===
        if (!isAlly && fromPlayer) this.stats.cmdKills++;
        let panicked = 0;
        for (const ally of this.units) {
          if (ally.faction === u.faction && !ally.dead) {
            ally.morale = Math.max(0, ally.morale - 55 * this.op.directive.moraleMult);
            panicked++;
          }
        }
        if (fromPlayer) {
          this.hitstop = 0.052;
          this.cb.onSfx('cmdbreak');
          this.cb.onRumble(0.9, 260);
        }
        this.screenShake = Math.max(this.screenShake, 13);
        if (!isAlly) this.cb.onEvent(`⚡ ${killerLabel} が敵指揮官 ${u.callsign} を撃破！敵 ${panicked} 機が一斉動揺・潰走！`, 'ally', 3);
        else this.cb.onEvent(`⚠ 指揮官 ${u.callsign} が撃破された！（味方 ${panicked} 機が動揺）→ 近づいて立て直せ！`, 'enemy', 3);
      } else {
        this.cb.onEvent(`💥 ${killerLabel} が ${u.callsign} [${u.roleLabel}] を撃破！`, isAlly ? 'enemy' : 'ally', 1);
      }
    }
  }

  _updateSectorsAndWaves(dt) {
    // Process Muse Respawn Queue (keeps 5v5 roster alive after 11s penalty window)
    for (let i = this.respawnQueue.length - 1; i >= 0; i--) {
      const rq = this.respawnQueue[i];
      rq.timer -= dt;
      if (rq.timer <= 0) {
        const hq = rq.faction === 'ally' ? this.op.allyHQ : this.op.enemyHQ;
        this.spawnMuse(rq.role, rq.faction, hq.x + (Math.random() - 0.5) * 180, hq.y + (rq.faction === 'ally' ? -90 : 90), rq.name);
        this.respawnQueue.splice(i, 1);
      }
    }

    // Conquest sectors (no passive ticket drain in CTF mode so Flag Captures decide the match!)
    if (this.op.gameMode !== 'CTF') {
      for (const s of this.op.sectors) {
        let aCnt = 0, eCnt = 0;
        for (const u of this.units) {
          if (u.dead || u.state === 'ROUT') continue;
          if (Math.hypot(u.x - s.x, u.y - s.y) < s.radius) {
            if (u.faction === 'ally') aCnt++;
            else eCnt++;
          }
        }
        if (this.player.alive && Math.hypot(this.player.x - s.x, this.player.y - s.y) < s.radius) aCnt += 2;

        const diff = aCnt - eCnt;
        if (diff !== 0) {
          s.progress = Math.max(-100, Math.min(100, s.progress + Math.sign(diff) * Math.min(20, Math.abs(diff) * 6.5) * dt));
          const prev = s.owner;
          if (s.progress >= 100) s.owner = 'ally';
          else if (s.progress <= -100) s.owner = 'enemy';
          if (prev !== s.owner && s.owner !== 'neutral') {
            if (s.owner === 'ally') {
              this.grantXp(45);
              this.cb.onEvent(`拠点 ${s.id} を制圧！`, 'ally', 2);
            } else {
              this.cb.onEvent(`拠点 ${s.id} が敵に奪取された！`, 'enemy', 2);
            }
          }
        }
        if (s.owner === 'ally') this.enemyTickets = Math.max(0, this.enemyTickets - 0.85 * dt);
        if (s.owner === 'enemy') this.allyTickets = Math.max(0, this.allyTickets - 0.85 * dt);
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

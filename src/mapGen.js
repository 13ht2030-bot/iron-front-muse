/**
 * Seeded procedural Battlefield generator (Step 2: URBAN + DESERT maps)
 * + Weather (CLEAR, RAIN, NIGHT, SANDSTORM) + Directives + Rubble Zones for Supply Truck interaction
 */

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const WEATHERS = [
  {
    id: 'CLEAR',
    name: '晴天 (CLEAR)',
    desc: '視界良好。両軍の攻撃ヘリ・戦闘機が活発に出撃する。',
    airIntervalMult: 1.0,
    sightMult: 1.0,
  },
  {
    id: 'RAIN',
    name: '豪雨 (HEAVY RAIN)',
    desc: '雨脚が強く航空支援が遅延(+45%)。地上戦車と歩兵の市街戦が主軸。',
    airIntervalMult: 1.45,
    sightMult: 0.92,
  },
  {
    id: 'NIGHT',
    name: '夜間戦闘 (NIGHT OPS)',
    desc: '暗い戦場に曳光弾・無線リンク・補給ラインが映える。索敵距離が縮み奇襲が刺さる。',
    airIntervalMult: 1.15,
    sightMult: 0.78,
  },
  {
    id: 'SANDSTORM',
    name: '砂嵐 (SANDSTORM)',
    desc: '視界大幅低下＆航空機が低速・遅延。近距離戦車戦と補給路確保が勝敗を分ける。',
    airIntervalMult: 2.1,
    sightMult: 0.62,
  },
];

export const DIRECTIVES = [
  {
    id: 'STANDARD',
    name: '標準作戦 (STANDARD)',
    desc: '均衡の取れた大規模戦。敵指揮戦車と補給トラックを叩いて戦線を崩せ。',
    cmdHpMult: 1.0,
    moraleMult: 1.0,
    airMult: 1.0,
    bldgHpMult: 1.0,
    supplyDrainMult: 1.0,
  },
  {
    id: 'GLASS_MORALE',
    name: '脆い戦線 (GLASS MORALE)',
    desc: '双方の士気変動が2倍！指揮車1両の喪失が大崩壊を招く超速攻戦。',
    cmdHpMult: 0.9,
    moraleMult: 2.0,
    airMult: 1.0,
    bldgHpMult: 1.0,
    supplyDrainMult: 1.0,
  },
  {
    id: 'SUPPLY_CRISIS',
    name: '兵站逼迫 (SUPPLY CRISIS)',
    desc: '全地上部隊の弾薬消費が2倍！敵補給トラック襲撃＆味方補給路の護衛が最重要。',
    cmdHpMult: 1.0,
    moraleMult: 1.1,
    airMult: 1.0,
    bldgHpMult: 1.0,
    supplyDrainMult: 2.0,
  },
  {
    id: 'IRON_DISCIPLINE',
    name: '鉄の規律 (IRON DISCIPLINE)',
    desc: '敵指揮戦車の装甲+60%＆無線範囲拡大。徹甲弾や裏取りで狙い撃て。',
    cmdHpMult: 1.6,
    moraleMult: 0.85,
    airMult: 1.0,
    bldgHpMult: 1.15,
    supplyDrainMult: 1.0,
  },
  {
    id: 'HOSTILE_SKIES',
    name: '敵制空優勢 (HOSTILE SKIES)',
    desc: '敵ヘリ・戦闘機の展開が1.8倍。自動対空機銃ビルドが輝く。',
    cmdHpMult: 1.0,
    moraleMult: 1.0,
    airMult: 1.8,
    bldgHpMult: 1.0,
    supplyDrainMult: 1.0,
  },
  {
    id: 'URBAN_RUBBLE',
    name: '焦土戦術 (SCORCHED EARTH)',
    desc: '建物耐久が半分で崩れやすい。瓦礫で敵補給路を塞ぎ、遮蔽物を吹き飛ばせ。',
    cmdHpMult: 1.0,
    moraleMult: 1.2,
    airMult: 1.1,
    bldgHpMult: 0.52,
    supplyDrainMult: 1.15,
  },
];

export const WORLD_SIZE = 2600;

export function generateOperation(seed = Math.floor(Math.random() * 90000) + 10000, mapChoice = 'RANDOM', forceClear = false, gameMode = 'CONQUEST') {
  const rng = mulberry32(seed);
  const mapType = mapChoice === 'RANDOM' ? (rng() < 0.5 ? 'URBAN' : 'DESERT') : mapChoice;
  const isDesert = mapType === 'DESERT';

  // Favor vivid blue sky (CLEAR); force CLEAR on initial launch for maximum clarity & blue-sky impact
  const weatherPool = isDesert
    ? [WEATHERS[0], WEATHERS[0], WEATHERS[0], WEATHERS[3], WEATHERS[2]]
    : [WEATHERS[0], WEATHERS[0], WEATHERS[0], WEATHERS[1], WEATHERS[2]];
  const weather = forceClear ? WEATHERS[0] : weatherPool[Math.floor(rng() * weatherPool.length)];
  const directive = DIRECTIVES[Math.floor(rng() * DIRECTIVES.length)];

  const jitter = () => (rng() - 0.5) * 180;
  const sectors = [
    { id: 'A', x: 560 + jitter(), y: WORLD_SIZE * 0.5 + jitter(), owner: 'neutral', progress: 0, radius: 138 },
    { id: 'B', x: WORLD_SIZE * 0.5 + jitter() * 0.5, y: WORLD_SIZE * 0.5 + jitter() * 0.6, owner: 'neutral', progress: 0, radius: 148 },
    { id: 'C', x: WORLD_SIZE - 560 + jitter(), y: WORLD_SIZE * 0.5 + jitter(), owner: 'neutral', progress: 0, radius: 138 },
  ];

  const allyHQ = { x: WORLD_SIZE * 0.5, y: WORLD_SIZE - 250, hp: 2800, maxHp: 2800, radius: 52, faction: 'ally' };
  const enemyHQ = { x: WORLD_SIZE * 0.5, y: 250, hp: 2800, maxHp: 2800, radius: 52, faction: 'enemy' };

  const vRoads = [560, WORLD_SIZE * 0.5, WORLD_SIZE - 560];
  const hRoads = [680, WORLD_SIZE * 0.5, WORLD_SIZE - 680];

  const buildings = [];
  const obstacles = []; // Anti-tank barricades (destructible) & rock boulders (solid cover)
  const rubbleZones = []; // Populated when buildings collapse -> slows Supply Trucks!

  const styles = isDesert
    ? [
        { key: 'bldg_desert_house', hp: 210, radius: 44, scale: 2.85, roofAlt: 0, hasRooftop: false },
        { key: 'bldg_desert_tower', hp: 310, radius: 48, scale: 3.35, roofAlt: 42, hasRooftop: true },
        { key: 'bldg_depot', hp: 240, radius: 46, scale: 2.8, roofAlt: 0, hasRooftop: false },
      ]
    : [
        { key: 'bldg_office', hp: 380, radius: 62, scale: 3.85, roofAlt: 52, hasRooftop: true },
        { key: 'bldg_apt', hp: 320, radius: 56, scale: 3.45, roofAlt: 42, hasRooftop: true },
        { key: 'bldg_depot', hp: 230, radius: 48, scale: 2.85, roofAlt: 0, hasRooftop: false },
      ];

  const isBlocked = (x, y, pad = 115) => {
    if (x < 210 || x > WORLD_SIZE - 210 || y < 250 || y > WORLD_SIZE - 250) return true;
    if (Math.hypot(x - allyHQ.x, y - allyHQ.y) < 300) return true;
    if (Math.hypot(x - enemyHQ.x, y - enemyHQ.y) < 300) return true;
    for (const s of sectors) {
      if (Math.hypot(x - s.x, y - s.y) < s.radius + 55) return true;
    }
    for (const rx of vRoads) if (Math.abs(x - rx) < 102) return true;
    for (const ry of hRoads) if (Math.abs(y - ry) < 102) return true;
    for (const b of buildings) {
      if (Math.hypot(x - b.x, y - b.y) < b.radius + pad) return true;
    }
    return false;
  };

  // Place large city-block buildings along intersections so corners create true CQB encounters & LOS breaks
  const step = isDesert ? 235 : 210;
  const skipProb = isDesert ? 0.38 : 0.16;
  for (let gy = 360; gy <= WORLD_SIZE - 360; gy += step) {
    for (let gx = 260; gx <= WORLD_SIZE - 260; gx += step) {
      if (rng() < skipProb) continue;
      const x = gx + (rng() - 0.5) * 44;
      const y = gy + (rng() - 0.5) * 44;
      if (isBlocked(x, y, 68)) continue;
      const st = styles[Math.floor(rng() * styles.length)];
      const maxHp = Math.round(st.hp * directive.bldgHpMult);
      const angle = (Math.floor(rng() * 4) * Math.PI) / 2;
      const rampAngle = angle + Math.PI / 2;
      buildings.push({
        id: buildings.length,
        x, y, key: st.key, radius: st.radius, scale: st.scale,
        angle,
        hp: maxHp, maxHp, destroyed: false,
        hasRooftop: st.hasRooftop,
        roofAlt: st.roofAlt,
        rampX: x + Math.cos(rampAngle) * (st.radius + 26),
        rampY: y + Math.sin(rampAngle) * (st.radius + 26),
      });
    }
  }

  // Place tactical obstacles (concrete roadblock barricades + solid rock cover)
  const addObs = (x, y, key, angle, destructible) => {
    if (Math.hypot(x - allyHQ.x, y - allyHQ.y) < 165 || Math.hypot(x - enemyHQ.x, y - enemyHQ.y) < 165) return;
    for (const b of buildings) if (Math.hypot(x - b.x, y - b.y) < b.radius + 42) return;
    for (const o of obstacles) if (Math.hypot(x - o.x, y - o.y) < 68) return;
    obstacles.push({
      id: obstacles.length,
      x, y, key, angle,
      radius: key === 'obs_barricade' ? 25 : 23,
      scale: key === 'obs_barricade' ? 2.15 : 2.3,
      hp: destructible ? 140 : 999999,
      maxHp: destructible ? 140 : 999999,
      destructible,
      destroyed: false,
    });
  };

  // Roadblock barricades (offset to one lane so tanks must weave or blast through!)
  for (const rx of vRoads) {
    for (const yPos of [620, 1000, 1600, 1980]) {
      const side = rng() < 0.5 ? -28 : 28;
      addObs(rx + side, yPos + (rng() - 0.5) * 50, 'obs_barricade', 0, true);
    }
  }
  // Defensive barricades guarding Flag / HQ approaches
  for (const baseY of [430, WORLD_SIZE - 430]) {
    addObs(WORLD_SIZE * 0.5 - 130, baseY, 'obs_barricade', 0.25, true);
    addObs(WORLD_SIZE * 0.5 + 130, baseY, 'obs_barricade', -0.25, true);
  }
  // Rock boulders (indestructible hull-down cover across desert dunes & urban plazas)
  const rockCount = isDesert ? 22 : 10;
  for (let i = 0; i < rockCount; i++) {
    const x = 230 + rng() * (WORLD_SIZE - 460);
    const y = 380 + rng() * (WORLD_SIZE - 760);
    let nearRoad = false;
    for (const rx of vRoads) if (Math.abs(x - rx) < 76) nearRoad = true;
    for (const ry of hRoads) if (Math.abs(y - ry) < 76) nearRoad = true;
    if (nearRoad) continue;
    addObs(x, y, 'obs_rock', rng() * Math.PI * 2, false);
  }

  // Bake ground canvas (1300x1300 representing 2600x2600)
  const gScale = 0.5;
  const gw = WORLD_SIZE * gScale;
  const ground = document.createElement('canvas');
  ground.width = gw;
  ground.height = gw;
  const ctx = ground.getContext('2d');

  if (isDesert) {
    ctx.fillStyle = weather.id === 'NIGHT' ? '#3a3022' : '#c9a66b';
    ctx.fillRect(0, 0, gw, gw);
    // Layered sand dunes
    for (let i = 0; i < 42; i++) {
      const dx = rng() * gw;
      const dy = rng() * gw;
      const rx = 70 + rng() * 140;
      const ry = 28 + rng() * 60;
      ctx.fillStyle = i % 2 === 0
        ? (weather.id === 'NIGHT' ? 'rgba(85,68,45,0.45)' : 'rgba(244,218,166,0.42)')
        : (weather.id === 'NIGHT' ? 'rgba(35,28,18,0.4)' : 'rgba(170,130,78,0.28)');
      ctx.beginPath();
      ctx.ellipse(dx, dy, rx, ry, (rng() - 0.5) * 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
    // Oasis water & scrub around sectors
    for (const s of sectors) {
      ctx.fillStyle = weather.id === 'NIGHT' ? '#244034' : '#65944f';
      ctx.beginPath();
      ctx.arc(s.x * gScale, s.y * gScale, s.radius * gScale, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = weather.id === 'NIGHT' ? '#17384d' : '#26a5d9';
      ctx.beginPath();
      ctx.arc(s.x * gScale + 18, s.y * gScale - 12, 24, 0, Math.PI * 2);
      ctx.fill();
    }
    // Desert convoy dirt highways
    ctx.fillStyle = weather.id === 'NIGHT' ? '#2a2218' : '#94744c';
    const roadW = 104 * gScale;
    for (const rx of vRoads) ctx.fillRect(rx * gScale - roadW / 2, 0, roadW, gw);
    for (const ry of hRoads) ctx.fillRect(0, ry * gScale - roadW / 2, gw, roadW);
    ctx.strokeStyle = 'rgba(255, 240, 200, 0.45)';
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 14]);
    for (const rx of vRoads) { ctx.beginPath(); ctx.moveTo(rx * gScale, 0); ctx.lineTo(rx * gScale, gw); ctx.stroke(); }
    for (const ry of hRoads) { ctx.beginPath(); ctx.moveTo(0, ry * gScale); ctx.lineTo(gw, ry * gScale); ctx.stroke(); }
    ctx.setLineDash([]);
  } else {
    ctx.fillStyle = weather.id === 'NIGHT' ? '#1c242e' : weather.id === 'RAIN' ? '#36414c' : '#64727d';
    ctx.fillRect(0, 0, gw, gw);
    ctx.fillStyle = weather.id === 'NIGHT' ? '#232d38' : weather.id === 'RAIN' ? '#404c58' : '#748490';
    for (let y = 0; y < gw; y += 64) {
      for (let x = 0; x < gw; x += 64) {
        if ((Math.floor(x / 64) + Math.floor(y / 64)) % 2 === 0) ctx.fillRect(x + 2, y + 2, 60, 60);
      }
    }
    for (const s of sectors) {
      ctx.fillStyle = weather.id === 'NIGHT' ? '#293544' : '#8596a3';
      ctx.beginPath();
      ctx.arc(s.x * gScale, s.y * gScale, s.radius * gScale, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = weather.id === 'NIGHT' ? '#141920' : '#353e47';
    const roadW = 110 * gScale;
    for (const rx of vRoads) ctx.fillRect(rx * gScale - roadW / 2, 0, roadW, gw);
    for (const ry of hRoads) ctx.fillRect(0, ry * gScale - roadW / 2, gw, roadW);
    ctx.strokeStyle = weather.id === 'NIGHT' ? 'rgba(200,190,120,0.3)' : 'rgba(255,232,140,0.68)';
    ctx.lineWidth = 2;
    ctx.setLineDash([12, 12]);
    for (const rx of vRoads) { ctx.beginPath(); ctx.moveTo(rx * gScale, 0); ctx.lineTo(rx * gScale, gw); ctx.stroke(); }
    for (const ry of hRoads) { ctx.beginPath(); ctx.moveTo(0, ry * gScale); ctx.lineTo(gw, ry * gScale); ctx.stroke(); }
    ctx.setLineDash([]);
  }

  // HQ pads
  for (const hq of [allyHQ, enemyHQ]) {
    ctx.fillStyle = hq.faction === 'ally' ? 'rgba(14,165,233,0.28)' : 'rgba(239,68,68,0.28)';
    ctx.beginPath();
    ctx.arc(hq.x * gScale, hq.y * gScale, 90 * gScale, 0, Math.PI * 2);
    ctx.fill();
  }

  // Extract fast Uint32Array pixel buffer for 60fps Mode-7 TPS perspective ground renderer
  let groundImgData = ctx.getImageData(0, 0, gw, gw);
  let groundPixels = new Uint32Array(groundImgData.data.buffer);

  return {
    seed,
    mapType,
    gameMode,
    weather,
    directive,
    sectors,
    allyHQ,
    enemyHQ,
    buildings,
    obstacles,
    rubbleZones,
    vRoads,
    hRoads,
    ground,
    gw,
    gScale,
    getGroundPixels() {
      return groundPixels;
    },
    stampCrater(wx, wy, radius, isRubble = false) {
      const gx = wx * gScale;
      const gy = wy * gScale;
      const gr = radius * gScale;
      ctx.save();
      ctx.fillStyle = isRubble ? 'rgba(58, 52, 46, 0.85)' : 'rgba(15, 18, 22, 0.6)';
      ctx.beginPath();
      ctx.arc(gx, gy, gr, 0, Math.PI * 2);
      ctx.fill();
      if (isRubble) {
        rubbleZones.push({ x: wx, y: wy, radius: radius * 1.45 });
        // Spawn physical rubble blockers spilling toward nearest street to force detours!
        for (let k = 0; k < 2; k++) {
          const ang = (k === 0 ? 0 : Math.PI) + (wx % 3.14);
          obstacles.push({
            id: obstacles.length,
            x: wx + Math.cos(ang) * (radius * 0.65),
            y: wy + Math.sin(ang) * (radius * 0.65),
            key: 'obs_rock',
            angle: ang,
            radius: 26,
            scale: 2.35,
            hp: 160,
            maxHp: 160,
            destructible: true,
            destroyed: false,
            isRubblePile: true,
          });
        }
        ctx.fillStyle = isDesert ? 'rgba(186, 152, 108, 0.85)' : 'rgba(130, 122, 112, 0.85)';
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2 + (wx % 1);
          const d = gr * (0.28 + ((i * 37) % 10) / 14);
          ctx.fillRect(gx + Math.cos(a) * d - 4, gy + Math.sin(a) * d - 4, 8, 8);
        }
      }
      ctx.restore();
      // Sync only the stamped bounding box into groundPixels (fast!)
      const x0 = Math.max(0, Math.floor(gx - gr - 4));
      const y0 = Math.max(0, Math.floor(gy - gr - 4));
      const x1 = Math.min(gw, Math.ceil(gx + gr + 4));
      const y1 = Math.min(gw, Math.ceil(gy + gr + 4));
      const bw = x1 - x0;
      const bh = y1 - y0;
      if (bw > 0 && bh > 0) {
        const patch = new Uint32Array(ctx.getImageData(x0, y0, bw, bh).data.buffer);
        for (let row = 0; row < bh; row++) {
          const dst = (y0 + row) * gw + x0;
          const src = row * bw;
          groundPixels.set(patch.subarray(src, src + bw), dst);
        }
      }
    },
  };
}

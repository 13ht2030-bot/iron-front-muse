/**
 * Meta-Progression System (Garage, Chassis Unlocks, Permanent Doctrines, Threat Levels 1-5)
 * Persisted in localStorage so every run — victory or defeat — grants Medals.
 */

const STORAGE_KEY = 'iron_front_meta_v2';

export const CHASSIS_LIST = [
  {
    id: 'iron_wedge',
    name: 'IRON WEDGE (標準MBT)',
    role: 'バランス型主力戦車',
    desc: '堅実な装甲・火力・機動力を備えた標準突破戦車。あらゆる戦場条件に対応。',
    cost: 0,
    hp: 340,
    speed: 148,
    turnRate: 2.5,
    cannonDmg: 64,
    reload: 0.42,
    boostCd: 4.0,
    startMods: [],
  },
  {
    id: 'viper_recon',
    name: 'VIPER RECON (高速軽戦車)',
    role: '裏取り・補給襲撃特化',
    desc: '移動速度+32%・ブーストCD短縮。敵の補給トラックと指揮戦車を高速で狩る。',
    cost: 60,
    hp: 265,
    speed: 196,
    turnRate: 3.1,
    cannonDmg: 54,
    reload: 0.34,
    boostCd: 2.6,
    startMods: ['recon_drone'],
  },
  {
    id: 'bastion_heavy',
    name: 'BASTION HEAVY (重装甲突撃砲)',
    role: '正面突破・ビル破壊特化',
    desc: 'HP+55%・主砲火力+35%・ドーザー内蔵。市街地のビルごと敵前線を粉砕する移動要塞。',
    cost: 100,
    hp: 525,
    speed: 126,
    turnRate: 2.15,
    cannonDmg: 86,
    reload: 0.50,
    boostCd: 4.5,
    startMods: ['dozer_ram'],
  },
  {
    id: 'skybreaker_aa',
    name: 'SKYBREAKER AA (対空自走砲)',
    role: '制空権奪取・連射支援',
    desc: '自動対空機銃を初期搭載＋高速二連装砲。敵ヘリ・戦闘機を叩き落とし味方士気を爆上げ。',
    cost: 120,
    hp: 315,
    speed: 158,
    turnRate: 2.75,
    cannonDmg: 48,
    reload: 0.32,
    boostCd: 3.8,
    startMods: ['auto_aa', 'twin_cannon'],
  },
];

export const DOCTRINES = [
  {
    id: 'armor',
    name: '複合装甲強化',
    desc: '初期最大HP +15% / Lv',
    maxLv: 3,
    costs: [35, 70, 120],
  },
  {
    id: 'signal',
    name: '戦術無線増幅',
    desc: '鉄の楔オーラ範囲＆獲得XP +15% / Lv',
    maxLv: 3,
    costs: [40, 80, 130],
  },
  {
    id: 'logistics',
    name: '後方兵站強化',
    desc: '味方補給トラック速度+20%＆初期補給車+1 / Lv',
    maxLv: 3,
    costs: [45, 90, 140],
  },
  {
    id: 'drop_pod',
    name: '先行ドロップポッド',
    desc: '出撃時の初期XP +40 / Lv（序盤から即レベルアップ）',
    maxLv: 3,
    costs: [50, 95, 150],
  },
];

export const THREAT_LEVELS = [
  { lv: 1, name: 'THREAT 1: 標準戦線', enemyMult: 1.0, medalMult: 1.0, desc: '標準的な敵編成。基本システムを掴むのに最適。' },
  { lv: 2, name: 'THREAT 2: 増強師団', enemyMult: 1.18, medalMult: 1.3, desc: '敵戦力+18%、敵指揮車の護衛が増加。戦功メダル1.3倍。' },
  { lv: 3, name: 'THREAT 3: 鉄壁の戦線', enemyMult: 1.36, medalMult: 1.65, desc: '敵装甲＆航空圧力大幅増。補給線切断が鍵。戦功メダル1.65倍。' },
  { lv: 4, name: 'THREAT 4: 総力電撃戦', enemyMult: 1.56, medalMult: 2.0, desc: '敵大軍が絶え間なく押し寄せる高難度戦場。戦功メダル2.0倍。' },
  { lv: 5, name: 'THREAT 5: 地獄の前線', enemyMult: 1.80, medalMult: 2.5, desc: '最終脅威度。メタ強化とシナジービルドを総動員せよ。戦功2.5倍。' },
];

export function loadMeta() {
  const def = {
    medals: 0,
    unlockedChassis: ['iron_wedge'],
    selectedChassis: 'iron_wedge',
    doctrines: { armor: 0, signal: 0, logistics: 0, drop_pod: 0 },
    maxThreatUnlocked: 1,
    selectedThreat: 1,
    selectedMap: 'RANDOM', // 'URBAN' | 'DESERT' | 'RANDOM'
    runsPlayed: 0,
    victories: 0,
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw);
    return {
      ...def,
      ...parsed,
      doctrines: { ...def.doctrines, ...(parsed.doctrines || {}) },
      unlockedChassis: Array.isArray(parsed.unlockedChassis) && parsed.unlockedChassis.length > 0
        ? parsed.unlockedChassis
        : ['iron_wedge'],
    };
  } catch {
    return def;
  }
}

export function saveMeta(meta) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(meta));
  } catch {
    // ignore storage quota errors
  }
}

export function getSelectedChassis(meta) {
  return CHASSIS_LIST.find((c) => c.id === meta.selectedChassis) || CHASSIS_LIST[0];
}

export function getThreatConfig(lv) {
  return THREAT_LEVELS.find((t) => t.lv === lv) || THREAT_LEVELS[0];
}

export function computeRunMedals(winner, stats, elapsed, threatLv) {
  const threat = getThreatConfig(threatLv);
  const base =
    (winner === 'ally' ? 45 : 15) +
    stats.kills * 1.5 +
    stats.cmdKills * 18 +
    stats.supplyKills * 14 +
    stats.buildingsDestroyed * 2 +
    Math.min(25, Math.floor(elapsed / 12));
  return Math.max(12, Math.round(base * threat.medalMult));
}

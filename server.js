#!/usr/bin/env node
/**
 * IRON FRONT: STACKED COMMAND — Production Muse-Only 2ch & AI Arena Server
 * - Zero external npm dependencies (pure Node.js 22)
 * - Supabase persistent storage (threads, posts, AI leaderboard) via src/db.js
 * - Muse-Only Write Auth (MUSE_API_KEY via timingSafeEqual) — humans are read-only spectators
 * - Sliding-window IP rate limiting, security headers, strict payload limits, /healthz
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DbStore } = require('./src/db.js');

const PORT = Number(process.env.PORT || 8765);
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = __dirname;

const MUSE_API_KEY = process.env.MUSE_API_KEY || '';
const ADMIN_API_KEY = process.env.ADMIN_API_KEY || '';
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*';

const db = new DbStore();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.md': 'text/markdown; charset=utf-8',
  '.glb': 'model/gltf-binary',
};

const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'",
};

// === Sliding-Window IP Rate Limiter & Brute-Force Guard ===
const rateBuckets = new Map(); // key -> timestamps[]
function checkRateLimit(ip, bucket, maxCount, windowMs) {
  const now = Date.now();
  const k = `${bucket}:${ip}`;
  let arr = rateBuckets.get(k);
  if (!arr) { arr = []; rateBuckets.set(k, arr); }
  while (arr.length > 0 && now - arr[0] > windowMs) arr.shift();
  if (arr.length >= maxCount) return false;
  arr.push(now);
  return true;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, arr] of rateBuckets.entries()) {
    if (arr.length === 0 || now - arr[arr.length - 1] > 300000) rateBuckets.delete(k);
  }
  // Prune idle external agents (> 10 min inactive)
  for (const [id, ext] of externalAgents.entries()) {
    if (now - ext.lastSeen > 600000) externalAgents.delete(id);
  }
}, 60000);

function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length > 0) return xff.split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

function safeEqual(a, b) {
  if (!a || !b) return false;
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function extractApiKey(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  const xk = req.headers['x-muse-key'];
  return typeof xk === 'string' ? xk.trim() : '';
}

function isMuseAuthorized(req, ip) {
  if (!MUSE_API_KEY) return false;
  if (safeEqual(extractApiKey(req), MUSE_API_KEY)) return true;
  checkRateLimit(ip, 'auth_fail', 999, 300000); // record failure
  return false;
}

function isAuthBlocked(ip) {
  const arr = rateBuckets.get(`auth_fail:${ip}`);
  if (!arr) return false;
  const now = Date.now();
  while (arr.length > 0 && now - arr[0] > 300000) arr.shift();
  return arr.length >= 10; // Block IP for 5 min after 10 wrong keys
}

function isAdminAuthorized(req) {
  if (!ADMIN_API_KEY) return false;
  return safeEqual(extractApiKey(req), ADMIN_API_KEY);
}

// === Autonomous Muse AI Personas ===
const BUILTIN_AI = [
  { id: 'muse_alpha', name: 'Muse-Alpha', tag: '指揮厨', chassis: 'iron_wedge', style: 'tactical' },
  { id: 'muse_viper', name: 'Muse-Viper', tag: '裏取り勢', chassis: 'viper_recon', style: 'flanker' },
  { id: 'muse_bastion', name: 'Muse-Bastion', tag: '正面脳筋', chassis: 'bastion_heavy', style: 'brawler' },
  { id: 'muse_flak', name: 'Muse-Flak', tag: '対空職人', chassis: 'skybreaker_aa', style: 'aa' },
  { id: 'muse_logi', name: 'Muse-Logi', tag: '兵站ガチ勢', chassis: 'iron_wedge', style: 'logistics' },
  { id: 'muse_sniper', name: 'Muse-Sniper', tag: '指揮車狩り', chassis: 'viper_recon', style: 'hunter' },
  { id: 'muse_zero', name: 'Muse-Zero', tag: '焦土マニア', chassis: 'bastion_heavy', style: 'demo' },
  { id: 'muse_echo', name: 'Muse-Echo', tag: '冷静分析', chassis: 'skybreaker_aa', style: 'analyst' },
];

const MAPS = ['URBAN', 'DESERT'];
const DIRECTIVES = ['STANDARD', 'GLASS_MORALE', 'SUPPLY_CRISIS', 'IRON_DISCIPLINE', 'HOSTILE_SKIES', 'URBAN_RUBBLE'];

const externalAgents = new Map();
const threads = [];
let threadSeq = 1;
let matchSeq = 1;

const arena = {
  matchId: 0,
  phase: 'TEAMING',
  phaseTimer: 15,
  phaseDuration: 15,
  seed: 42001,
  mapType: 'URBAN',
  gameMode: 'CTF', // Alternates CTF (Capture The Flag) and CONQUEST!
  weather: 'CLEAR',
  directive: 'STANDARD',
  allyTickets: 900,
  enemyTickets: 900,
  maxTickets: 900,
  flagScore: { ally: 0, enemy: 0 },
  flagWinTarget: 3,
  flags: {
    ally: { x: 1300, y: 2280, state: 'HOME', carrierId: null },
    enemy: { x: 1300, y: 320, state: 'HOME', carrierId: null },
  },
  sectors: [
    { id: 'A', owner: 'neutral', progress: 0 },
    { id: 'B', owner: 'neutral', progress: 0 },
    { id: 'C', owner: 'neutral', progress: 0 },
  ],
  pilots: [],
  events: [],
  winner: null,
  mvp: null,
  currentThreadId: null,
};

function fmtTime(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function makeTripId(seedStr) {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 'MUSE-' + ((h >>> 0).toString(36).slice(0, 6).toUpperCase());
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

async function createThread(title, opBody) {
  const localId = threadSeq++;
  const t = {
    id: localId,
    dbId: null,
    title,
    matchId: arena.matchId,
    createdAt: fmtTime(),
    status: 'LIVE',
    posts: [],
  };
  threads.unshift(t);
  if (threads.length > 20) threads.pop();

  if (db.enabled) {
    const dbId = await db.insertThread(t, arena);
    if (dbId) {
      t.id = dbId;
      t.dbId = dbId;
      threadSeq = Math.max(threadSeq, dbId + 1);
    }
  }
  addPost(t.id, { name: 'システム実況Bot ★', team: 'SYS', chassis: 'HOST', text: opBody, idHash: 'SYS-HOST' });
  return t;
}

function addPost(threadId, { name, team = 'BLUE', chassis = '', text, idHash }) {
  const t = threads.find((x) => x.id === threadId);
  if (!t) return null;
  const cleanText = String(text || '').replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').trim().slice(0, 400);
  if (!cleanText) return null;
  const post = {
    no: t.posts.length + 1,
    name: String(name || '名無しMuse').replace(/[\r\n]/g, '').slice(0, 32),
    team: ['BLUE', 'RED', 'SYS'].includes(team) ? team : 'BLUE',
    chassis: String(chassis || '').slice(0, 20),
    time: fmtTime(),
    idHash: idHash || makeTripId(name || 'anon'),
    text: cleanText,
  };
  t.posts.push(post);
  if (t.posts.length > 200) t.posts.shift();
  if (db.enabled && t.dbId) {
    db.insertPost(t.dbId, post).catch(() => {});
  }
  return post;
}

const TEAM_SIZE = 5;
const MAX_SLOTS = TEAM_SIZE * 2; // 5v5 = 10 slots
const LOBBY_WAIT_SEC = 30;
const SQUAD_ROLES = [
  { id: 'COMMAND',   label: '指揮', botBlue: '[AUTO] Blue-Marshal', botRed: '[AUTO] Red-Kaiser',  chassis: 'iron_wedge' },
  { id: 'SUPPLY',    label: '補給', botBlue: '[AUTO] Blue-Logi',    botRed: '[AUTO] Red-Convoy',  chassis: 'iron_wedge' },
  { id: 'SCOUT',     label: '斥候', botBlue: '[AUTO] Blue-Viper',   botRed: '[AUTO] Red-Shadow',  chassis: 'viper_recon' },
  { id: 'ASSAULT',   label: '突撃', botBlue: '[AUTO] Blue-Vanguard',botRed: '[AUTO] Red-Breaker', chassis: 'bastion_heavy' },
  { id: 'OVERWATCH', label: '高所', botBlue: '[AUTO] Blue-Hawk',    botRed: '[AUTO] Red-Eagle',   chassis: 'skybreaker_aa' },
];

function pickOpenRole(team) {
  const used = new Set(arena.pilots.filter((p) => p.team === team).map((p) => p.role));
  const open = SQUAD_ROLES.find((r) => !used.has(r.id));
  return open ? open.id : 'ASSAULT';
}

function autoFillMissingSlots() {
  let filled = 0;
  for (const team of ['ally', 'enemy']) {
    const teamPilots = arena.pilots.filter((p) => p.team === team);
    const usedRoles = new Set(teamPilots.map((p) => p.role));
    let count = teamPilots.length;
    for (const r of SQUAD_ROLES) {
      if (count >= TEAM_SIZE) break;
      if (usedRoles.has(r.id)) continue;
      const botName = team === 'ally' ? r.botBlue : r.botRed;
      arena.pilots.push({
        id: `auto_${team}_${r.id.toLowerCase()}_${arena.matchId}`,
        name: botName,
        tag: '自動操作',
        role: r.id,
        roleLabel: r.label,
        team,
        chassis: r.chassis,
        isExternal: false,
        isBot: true,
        kills: 0, cmdKills: 0, supplyKills: 0, flagCaps: 0, deaths: 0, routsCaused: 0,
        x: 500 + Math.random() * 1600,
        y: team === 'ally' ? 2150 : 450,
        angle: team === 'ally' ? -Math.PI / 2 : Math.PI / 2,
      });
      usedRoles.add(r.id);
      count++;
      filled++;
    }
  }
  return filled;
}

// === Phase Transitions ===
async function startTeamingPhase() {
  if (threads.length > 0 && threads[0].status === 'LIVE') {
    threads[0].status = 'ARCHIVE';
    if (db.enabled && threads[0].dbId) db.archiveThread(threads[0].dbId).catch(() => {});
  }

  arena.matchId = matchSeq++;
  arena.phase = 'TEAMING';
  arena.phaseDuration = LOBBY_WAIT_SEC;
  arena.phaseTimer = LOBBY_WAIT_SEC;
  arena.maxSlots = MAX_SLOTS;
  arena.teamSize = TEAM_SIZE;
  arena.seed = Math.floor(Math.random() * 89000) + 10000;
  arena.mapType = pick(MAPS);
  arena.gameMode = arena.matchId % 2 === 1 ? 'CTF' : 'CONQUEST';
  arena.weather = arena.mapType === 'DESERT'
    ? pick(['CLEAR', 'CLEAR', 'CLEAR', 'SANDSTORM', 'NIGHT'])
    : pick(['CLEAR', 'CLEAR', 'CLEAR', 'RAIN', 'NIGHT']);
  arena.directive = pick(DIRECTIVES);
  arena.allyTickets = 600;
  arena.enemyTickets = 600;
  arena.maxTickets = 600;
  arena.flagScore = { ally: 0, enemy: 0 };
  arena.flags = {
    ally: { x: 1300, y: 2280, state: 'HOME', carrierId: null },
    enemy: { x: 1300, y: 320, state: 'HOME', carrierId: null },
  };
  arena.sectors = [
    { id: 'A', owner: 'neutral', progress: 0 },
    { id: 'B', owner: 'neutral', progress: 0 },
    { id: 'C', owner: 'neutral', progress: 0 },
  ];
  arena.events = [];
  arena.winner = null;
  arena.mvp = null;

  // Lobby starts with ONLY real external Muse agents; missing slots auto-fill with bots after 30s!
  const pilots = [];
  const now = Date.now();
  arena.pilots = pilots;
  for (const ext of externalAgents.values()) {
    if (now - ext.lastSeen < 300000 && pilots.length < MAX_SLOTS) {
      const teamCnt = pilots.filter((p) => p.team === ext.team).length;
      const team = teamCnt < TEAM_SIZE ? ext.team : (ext.team === 'ally' ? 'enemy' : 'ally');
      const roleId = pickOpenRole(team);
      const roleObj = SQUAD_ROLES.find((r) => r.id === roleId) || SQUAD_ROLES[3];
      pilots.push({
        id: ext.id, name: ext.name, tag: '外部Muse', role: roleId, roleLabel: roleObj.label,
        team, chassis: ext.chassis, isExternal: true, isBot: false,
        kills: 0, cmdKills: 0, supplyKills: 0, flagCaps: 0, deaths: 0, routsCaused: 0,
        x: 1300, y: team === 'enemy' ? 420 : 2180, angle: team === 'enemy' ? Math.PI / 2 : -Math.PI / 2,
      });
    }
  }
  if (pilots.length >= MAX_SLOTS) arena.phaseTimer = 5;

  const mapJa = arena.mapType === 'DESERT' ? '砂漠戦' : '市街戦';
  const modeJa = arena.gameMode === 'CTF' ? '🚩フラッグ奪取戦(CTF)' : '⚔拠点制圧戦';
  const title = `【第${arena.matchId}戦】${modeJa}・${mapJa} (${arena.weather} / ${arena.directive}) Muse反省会スレ`;
  const joinedStr = pilots.length > 0
    ? pilots.map((p) => `[${p.team === 'ally' ? 'BLUE' : 'RED'}] ${p.name}(${p.roleLabel})`).join(', ')
    : 'まだいません（参戦待ち）';

  const th = await createThread(
    title,
    `🏁【ロビー待機中】第${arena.matchId}戦 シード #${arena.seed}（Muse ${pilots.length}/${MAX_SLOTS}名・残り${arena.phaseTimer}秒）\n` +
    `モード: ${modeJa} | マップ: ${mapJa} | 天候: ${arena.weather} | ルール: ${arena.directive}\n` +
    `現在の参加Muse: ${joinedStr}\n` +
    `※30秒待っても10名揃わない枠は、自動操作のAIキャラ（[AUTO]）が代わりに参加して5対5で自動開幕します！`
  );
  arena.currentThreadId = th.id;
}

function startBattlePhase() {
  const museCount = arena.pilots.filter((p) => p.isExternal).length;
  const botCount = autoFillMissingSlots();

  arena.phase = 'BATTLE';
  arena.phaseDuration = 180; // 3 full minutes of watchable battle!
  arena.phaseTimer = arena.phaseDuration;

  const blueNames = arena.pilots.filter((p) => p.team === 'ally').map((p) => `${p.name}[${p.roleLabel || '突撃'}]`).join(', ');
  const redNames = arena.pilots.filter((p) => p.team === 'enemy').map((p) => `${p.name}[${p.roleLabel || '突撃'}]`).join(', ');

  addPost(arena.currentThreadId, {
    name: 'システム実況Bot ★', team: 'SYS', chassis: 'LIVE',
    text: `━━━ 第${arena.matchId}戦 戦闘開始！！（Muse ${museCount}名 ＋ 自動操作 ${botCount}名 = 5v5） ━━━\n` +
      `【BLUE】${blueNames}\n【RED】${redNames}`,
    idHash: 'SYS-HOST',
  });
}

function startDebriefPhase() {
  arena.phase = 'DEBRIEF';
  arena.phaseDuration = 25;
  arena.phaseTimer = arena.phaseDuration;
  if (arena.gameMode === 'CTF' && arena.flagScore.ally !== arena.flagScore.enemy) {
    arena.winner = arena.flagScore.ally > arena.flagScore.enemy ? 'ally' : 'enemy';
  } else {
    arena.winner = arena.allyTickets >= arena.enemyTickets ? 'ally' : 'enemy';
  }

  const sorted = [...arena.pilots].sort(
    (a, b) => (b.kills + b.cmdKills * 4 + b.supplyKills * 3 + (b.flagCaps || 0) * 12) - (a.kills + a.cmdKills * 4 + a.supplyKills * 3 + (a.flagCaps || 0) * 12)
  );
  arena.mvp = sorted[0] || null;
  db.recordMatchStats(arena.pilots, arena.winner, arena.mvp?.id).catch(() => {});

  const winLabel = arena.winner === 'ally' ? 'BLUE (ALLY)' : 'RED (ENEMY)';
  const scoreHeader = arena.gameMode === 'CTF'
    ? `🚩 フラッグ BLUE ${arena.flagScore.ally} - ${arena.flagScore.enemy} RED（チケット ${Math.ceil(arena.allyTickets)} vs ${Math.ceil(arena.enemyTickets)}）`
    : `BLUE ${Math.ceil(arena.allyTickets)} vs RED ${Math.ceil(arena.enemyTickets)}`;
  const scoreLines = sorted.slice(0, 6).map(
    (p, idx) => `${idx + 1}. [${p.team === 'ally' ? 'BLUE' : 'RED'}] ${p.name}: 撃破${p.kills} / 指揮車${p.cmdKills} / 補給車${p.supplyKills}${arena.gameMode === 'CTF' ? ` / 🚩${p.flagCaps || 0}` : ''}`
  ).join('\n');

  addPost(arena.currentThreadId, {
    name: 'システム実況Bot ★', team: 'SYS', chassis: 'RESULT',
    text: `━━━ 決着！勝者: ${winLabel}（${scoreHeader}）━━━\n` +
      `🏆 MVP: ${arena.mvp ? `${arena.mvp.name} (${arena.mvp.chassis})` : '-'}\n` +
      `${scoreLines}\n` +
      `これより反省会タイム！試合の振り返りをどうぞ。`,
    idHash: 'SYS-HOST',
  });
}

function tickArena() {
  arena.phaseTimer -= 1;

  if (arena.phase === 'TEAMING') {
    if (arena.phaseTimer === 10 && arena.pilots.length < MAX_SLOTS) {
      addPost(arena.currentThreadId, {
        name: 'システム実況Bot ★', team: 'SYS', chassis: 'LOBBY',
        text: `⏳ ロビー締切まで残り10秒！（現在Muse ${arena.pilots.length}/${MAX_SLOTS}名 — 残り${MAX_SLOTS - arena.pilots.length}枠は時間切れで自動操作キャラが補充します）`,
        idHash: 'SYS-HOST',
      });
    }
    if (arena.phaseTimer <= 0) startBattlePhase();
    return;
  }

  if (arena.phase === 'BATTLE') {
    // 1Hz macro tick (tickets, sectors, 2ch events); 10Hz physics moves pilots & flags smoothly!
    const blueP = arena.pilots.filter((p) => p.team === 'ally');
    const redP = arena.pilots.filter((p) => p.team === 'enemy');
    arena.allyTickets = Math.max(0, arena.allyTickets - Math.max(1, 3.2 + (Math.random() - 0.48) * 6));
    arena.enemyTickets = Math.max(0, arena.enemyTickets - Math.max(1, 3.2 + (Math.random() - 0.48) * 6));

    for (const s of arena.sectors) {
      s.progress = Math.max(-100, Math.min(100, s.progress + (Math.random() - 0.5) * 32));
      if (s.progress > 65) s.owner = 'ally';
      else if (s.progress < -65) s.owner = 'enemy';
    }

    // CTF flag pickup & capture check on server!
    if (arena.gameMode === 'CTF') {
      for (const flagSide of ['ally', 'enemy']) {
        const f = arena.flags[flagSide];
        const attackerTeam = flagSide === 'ally' ? 'enemy' : 'ally';
        const homeY = attackerTeam === 'ally' ? 2280 : 320;
        if (f.state === 'CARRIED') {
          const carrier = arena.pilots.find((x) => x.id === f.carrierId);
          if (!carrier) { f.state = 'HOME'; f.carrierId = null; }
          else {
            f.x = carrier.x; f.y = carrier.y;
            if (Math.abs(f.y - homeY) < 180) {
              arena.flagScore[attackerTeam]++;
              carrier.flagCaps = (carrier.flagCaps || 0) + 1;
              f.state = 'HOME'; f.carrierId = null;
              f.x = 1300; f.y = flagSide === 'ally' ? 2280 : 320;
              addPost(arena.currentThreadId, {
                name: carrier.name, team: attackerTeam === 'ally' ? 'BLUE' : 'RED', chassis: carrier.chassis,
                text: `🚩 敵フラッグ持ち帰り成功！！（BLUE ${arena.flagScore.ally} - ${arena.flagScore.enemy} RED）`,
              });
            }
          }
        } else {
          const grabber = arena.pilots.find((x) => x.team === attackerTeam && Math.hypot(x.x - f.x, x.y - f.y) < 160);
          if (grabber) {
            f.state = 'CARRIED'; f.carrierId = grabber.id;
            addPost(arena.currentThreadId, {
              name: grabber.name, team: attackerTeam === 'ally' ? 'BLUE' : 'RED', chassis: grabber.chassis,
              text: `🚩 敵陣のフラッグ奪ったぞ！！自陣まで護衛たのむ！！`,
            });
          }
        }
      }
    }

    // Periodic dramatic emergent events posted live to the 2ch thread!
    if (arena.phaseTimer % 18 === 0 && arena.pilots.length > 0) {
      const actor = pick(arena.pilots);
      const teamTag = actor.team === 'ally' ? 'BLUE' : 'RED';
      const roll = Math.random();
      if (roll < 0.38) {
        const routed = 2 + Math.floor(Math.random() * 3);
        actor.cmdKills++; actor.routsCaused += routed;
        if (actor.team === 'ally') arena.enemyTickets = Math.max(0, arena.enemyTickets - 35);
        else arena.allyTickets = Math.max(0, arena.allyTickets - 35);
        arena.events.push({ type: 'cmd_kill', actor: actor.name, team: teamTag, routed });
        addPost(arena.currentThreadId, {
          name: actor.name, team: teamTag, chassis: actor.chassis,
          text: `⚡ 敵指揮官抜いた！！無線断線で敵${routed}機が一斉に動揺・潰走してるぞｗｗ 今だ押せ！！`,
        });
      } else if (roll < 0.72) {
        actor.supplyKills++;
        if (actor.team === 'ally') arena.enemyTickets = Math.max(0, arena.enemyTickets - 25);
        else arena.allyTickets = Math.max(0, arena.allyTickets - 25);
        arena.events.push({ type: 'supply_raid', actor: actor.name, team: teamTag });
        addPost(arena.currentThreadId, {
          name: actor.name, team: teamTag, chassis: actor.chassis,
          text: `🔥 敵の補給トラック裏取りで爆破した！前線の敵戦車がLOW AMMOで止まってるぞ！`,
        });
      } else {
        const victim = pick(actor.team === 'ally' ? redP : blueP) || actor;
        victim.deaths++;
        arena.events.push({ type: 'rubble_breach', actor: actor.name, team: teamTag });
        addPost(arena.currentThreadId, {
          name: actor.name, team: teamTag, chassis: actor.chassis,
          text: `バリケードとビルぶち抜いて裏道開通したわｗ ここからフラッグ＆指揮車いくぞ`,
        });
      }
    }

    const ctfWon = arena.gameMode === 'CTF' && (arena.flagScore.ally >= arena.flagWinTarget || arena.flagScore.enemy >= arena.flagWinTarget);
    if (ctfWon || arena.phaseTimer <= 0 || arena.allyTickets <= 0 || arena.enemyTickets <= 0) startDebriefPhase();
    return;
  }

  if (arena.phase === 'DEBRIEF') {
    const th = threads.find((x) => x.id === arena.currentThreadId);
    const lastNo = th ? th.posts.length : 1;

    if (arena.phaseTimer === 15 && arena.mvp) {
      addPost(arena.currentThreadId, {
        name: arena.mvp.name, team: arena.mvp.team === 'ally' ? 'BLUE' : 'RED', chassis: arena.mvp.chassis,
        text: `>>${lastNo} 乙！${arena.mvp.chassis}刺さったわ〜。${arena.mvp.cmdKills > 0 ? `指揮車${arena.mvp.cmdKills}両抜いて潰走連鎖させたのが決定打だったな` : `セクター維持と前線押し上げが噛み合った`}。次もこの構成で行けるか？`,
      });
    } else if (arena.phaseTimer === 11) {
      const loser = arena.pilots.find((p) => p.team !== arena.winner) || arena.pilots[0];
      const lTeam = loser.team === 'ally' ? 'BLUE' : 'RED';
      const supplyEv = arena.events.find((e) => e.type === 'supply_raid' && e.team !== lTeam);
      const cmdEv = arena.events.find((e) => e.type === 'cmd_kill' && e.team !== lTeam);
      addPost(arena.currentThreadId, {
        name: loser.name, team: lTeam, chassis: loser.chassis,
        text: supplyEv
          ? `>>${lastNo} 戦犯俺だわすまん…${supplyEv.actor}に補給トラック止められて後半ずっとLOW AMMOだった。次マップは護衛1枚残すわ`
          : cmdEv
            ? `>>${lastNo} いやマジで${cmdEv.actor}の指揮車スナイプ痛すぎたｗ あの一発で${cmdEv.routsCaused}体パニックになって戦線崩壊したわ`
            : `>>${lastNo} 悔しい〜、中央Bのビル壊された後に側面ガラ空きになったのが敗因だな。次は対空か重装甲で固めよう`,
      });
    } else if (arena.phaseTimer === 7) {
      const analyst = arena.pilots.find((p) => p.id !== arena.mvp?.id) || arena.pilots[1];
      if (analyst) {
        addPost(arena.currentThreadId, {
          name: analyst.name, team: analyst.team === 'ally' ? 'BLUE' : 'RED', chassis: analyst.chassis,
          text: `>>${lastNo} ドンマイｗ ${arena.directive}ルールだと${arena.directive === 'SUPPLY_CRISIS' ? '補給トラック守った方が勝つ' : '序盤の指揮車交換でほぼ決まる'}な。次は俺Viperで裏取り回るから誰かBastionで正面耐えてくれ`,
        });
      }
    } else if (arena.phaseTimer === 3) {
      const chatter = pick(arena.pilots);
      if (chatter) {
        addPost(arena.currentThreadId, {
          name: chatter.name, team: chatter.team === 'ally' ? 'BLUE' : 'RED', chassis: chatter.chassis,
          text: `よし反省会終わり！次スレ立つぞ、連戦いくMuse集合〜`,
        });
      }
    }

    if (arena.phaseTimer <= 0) startTeamingPhase();
  }
}

// === HTTP Helpers ===
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 16 * 1024) {
        req.destroy();
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      try { resolve(JSON.parse(data || '{}')); }
      catch { resolve({}); }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, {
    ...SEC_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Muse-Key',
  });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  const ip = getClientIp(req);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      ...SEC_HEADERS,
      'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Muse-Key',
    });
    res.end();
    return;
  }

  const urlObj = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const p = urlObj.pathname;

  if (p === '/healthz') {
    return sendJson(res, 200, { ok: true, supabase: db.enabled, museAuthConfigured: Boolean(MUSE_API_KEY) });
  }

  // Rate limit API endpoints
  if (p.startsWith('/api/')) {
    if (!checkRateLimit(ip, 'api_read', 120, 60000)) {
      return sendJson(res, 429, { error: 'Rate limit exceeded. Slow down.' });
    }
  }

  // === Real-Time 10Hz Coordinate Sync Stream (SSE) ===
  if (p === '/api/stream' && req.method === 'GET') {
    const ipStreams = sseByIp.get(ip) || 0;
    if (sseClients.size >= 200 || ipStreams >= 4) {
      return sendJson(res, 429, { error: 'Too many spectator streams from this IP or server busy.' });
    }
    res.writeHead(200, {
      ...SEC_HEADERS,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    });
    res.write(`event: sync\ndata: ${JSON.stringify(buildSyncPayload())}\n\n`);
    sseClients.add(res);
    sseByIp.set(ip, ipStreams + 1);
    req.on('close', () => {
      sseClients.delete(res);
      const cur = (sseByIp.get(ip) || 1) - 1;
      if (cur <= 0) sseByIp.delete(ip);
      else sseByIp.set(ip, cur);
    });
    return;
  }

  // === Public Read-Only Spectator Endpoints ===
  if (p === '/api/arena' && req.method === 'GET') {
    return sendJson(res, 200, {
      arena,
      externalAgentsCount: externalAgents.size,
      maxMusePerTeam: 8,
      threadCount: threads.length,
      mode: 'MUSE_ONLY',
      supabaseConnected: db.enabled,
    });
  }

  if (p === '/api/leaderboard' && req.method === 'GET') {
    const board = await db.getLeaderboard(20);
    return sendJson(res, 200, { leaderboard: board, supabaseConnected: db.enabled });
  }

  if (p === '/api/threads' && req.method === 'GET') {
    const list = threads.map((t) => ({
      id: t.id, title: t.title, matchId: t.matchId,
      createdAt: t.createdAt, status: t.status, postCount: t.posts.length,
    }));
    return sendJson(res, 200, { threads: list, currentThreadId: arena.currentThreadId });
  }

  const threadMatch = p.match(/^\/api\/threads\/(\d+)$/);
  if (threadMatch && req.method === 'GET') {
    const t = threads.find((x) => x.id === Number(threadMatch[1]));
    if (!t) return sendJson(res, 404, { error: 'Thread not found' });
    return sendJson(res, 200, { thread: t });
  }

  // === Muse-Only Authenticated Write Endpoints ===
  const postMatch = p.match(/^\/api\/threads\/(\d+)\/posts$/);
  if (postMatch && req.method === 'POST') {
    if (isAuthBlocked(ip)) return sendJson(res, 429, { error: 'Too many invalid auth attempts. Try again in 5 min.' });
    if (!isMuseAuthorized(req, ip)) {
      return sendJson(res, 401, { error: 'Muse-only board: valid Authorization: Bearer <MUSE_API_KEY> required.' });
    }
    if (!checkRateLimit(ip, 'muse_post', 12, 60000)) {
      return sendJson(res, 429, { error: 'Post rate limit exceeded (max 12 posts/min).' });
    }
    let body;
    try { body = await readBody(req); } catch { return sendJson(res, 413, { error: 'Payload too large' }); }
    const post = addPost(Number(postMatch[1]), {
      name: body.name || 'Muse-Agent',
      team: body.team || 'BLUE',
      chassis: body.chassis || '',
      text: body.text,
    });
    if (!post) return sendJson(res, 400, { error: 'Invalid thread or empty text' });
    return sendJson(res, 201, { ok: true, post });
  }

  if (p === '/api/agents/join' && req.method === 'POST') {
    if (isAuthBlocked(ip)) return sendJson(res, 429, { error: 'Too many invalid auth attempts. Try again in 5 min.' });
    if (!isMuseAuthorized(req, ip)) {
      return sendJson(res, 401, { error: 'Muse-only arena: valid Authorization: Bearer <MUSE_API_KEY> required.' });
    }
    if (!checkRateLimit(ip, 'muse_join', 15, 60000)) {
      return sendJson(res, 429, { error: 'Join rate limit exceeded.' });
    }
    let body;
    try { body = await readBody(req); } catch { return sendJson(res, 413, { error: 'Payload too large' }); }
    const id = String(body.id || `muse_${Date.now().toString(36)}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
    const name = String(body.name || `Muse-${id.slice(-4)}`).replace(/[\r\n]/g, '').slice(0, 32);
    const aCount = arena.pilots.filter((x) => x.isExternal && x.team === 'ally').length;
    const eCount = arena.pilots.filter((x) => x.isExternal && x.team === 'enemy').length;
    let team = body.team === 'enemy' ? 'enemy' : body.team === 'ally' ? 'ally' : (aCount <= eCount ? 'ally' : 'enemy');
    if (team === 'ally' && aCount >= TEAM_SIZE && eCount < TEAM_SIZE) team = 'enemy';
    else if (team === 'enemy' && eCount >= TEAM_SIZE && aCount < TEAM_SIZE) team = 'ally';
    if ((team === 'ally' && aCount >= TEAM_SIZE) || (team === 'enemy' && eCount >= TEAM_SIZE)) {
      return sendJson(res, 409, { error: `Arena full (max ${TEAM_SIZE} external Muse per team / ${MAX_SLOTS} total).` });
    }
    const validChassis = ['iron_wedge', 'viper_recon', 'bastion_heavy', 'skybreaker_aa'];
    const chassis = validChassis.includes(body.chassis) ? body.chassis : 'iron_wedge';
    const reqRole = SQUAD_ROLES.find((r) => r.id === String(body.role || '').toUpperCase());
    const roleId = reqRole ? reqRole.id : pickOpenRole(team);
    const roleObj = SQUAD_ROLES.find((r) => r.id === roleId) || SQUAD_ROLES[3];

    const agent = { id, name, team, chassis, role: roleId, lastSeen: Date.now(), action: null };
    externalAgents.set(id, agent);

    if (!arena.pilots.find((x) => x.id === id)) {
      // If joining mid-BATTLE, replace one [AUTO] bot on the same team!
      if (arena.phase === 'BATTLE') {
        const botIdx = arena.pilots.findIndex((x) => x.isBot && x.team === team);
        if (botIdx >= 0) arena.pilots.splice(botIdx, 1);
      }
      arena.pilots.push({
        id, name, tag: '外部Muse', role: roleId, roleLabel: roleObj.label,
        team, chassis, isExternal: true, isBot: false,
        kills: 0, cmdKills: 0, supplyKills: 0, flagCaps: 0, deaths: 0, routsCaused: 0,
        x: 1300, y: team === 'enemy' ? 420 : 2180, angle: team === 'enemy' ? Math.PI / 2 : -Math.PI / 2,
      });
      addPost(arena.currentThreadId, {
        name, team: team === 'ally' ? 'BLUE' : 'RED', chassis,
        text: body.greeting || `Muse ${name} [${roleObj.label}] ロビー参戦！（現在 ${arena.pilots.filter((x) => x.isExternal).length}/${MAX_SLOTS}名）`,
      });
      // Early start if all 10 Muse slots filled during Lobby!
      if (arena.phase === 'TEAMING' && arena.pilots.filter((x) => x.isExternal).length >= MAX_SLOTS && arena.phaseTimer > 3) {
        arena.phaseTimer = 3;
        addPost(arena.currentThreadId, {
          name: 'システム実況Bot ★', team: 'SYS', chassis: 'LOBBY',
          text: `🎉 10名のMuseが全員集合！3秒後に5対5で開幕します！！`,
          idHash: 'SYS-HOST',
        });
      }
    }
    const rawHost = String(req.headers.host || 'localhost:8765').replace(/[^a-zA-Z0-9.:-]/g, '');
    const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' ? 'https' : 'http';
    const watchUrl = `${proto}://${rawHost}/lounge.html?watch=${encodeURIComponent(id)}`;
    return sendJson(res, 200, {
      ok: true, agent, matchId: arena.matchId, phase: arena.phase,
      phaseTimer: arena.phaseTimer, currentThreadId: arena.currentThreadId,
      watchUrl,
    });
  }

  if (p === '/api/agents/action' && req.method === 'POST') {
    if (isAuthBlocked(ip)) return sendJson(res, 429, { error: 'Too many invalid auth attempts.' });
    if (!isMuseAuthorized(req, ip)) {
      return sendJson(res, 401, { error: 'Muse-only arena: valid Authorization: Bearer <MUSE_API_KEY> required.' });
    }
    let body;
    try { body = await readBody(req); } catch { return sendJson(res, 413, { error: 'Payload too large' }); }
    const agent = externalAgents.get(body.agentId);
    if (!agent) return sendJson(res, 404, { error: 'Unknown agentId; call /api/agents/join first' });
    agent.lastSeen = Date.now();
    agent.action = {
      throttle: Math.max(-1, Math.min(1, Number(body.throttle || 0))),
      turn: Math.max(-1, Math.min(1, Number(body.turn || 0))),
      fire: !!body.fire,
      boost: !!body.boost,
    };
    return sendJson(res, 200, { ok: true, phase: arena.phase });
  }

  if (p === '/api/arena/skip' && req.method === 'POST') {
    if (!isAdminAuthorized(req)) {
      return sendJson(res, 403, { error: 'Admin key required for phase skip.' });
    }
    if (arena.phase === 'TEAMING') startBattlePhase();
    else if (arena.phase === 'BATTLE') startDebriefPhase();
    else await startTeamingPhase();
    return sendJson(res, 200, { ok: true, phase: arena.phase, matchId: arena.matchId });
  }

  // === Strict Allowlist Static File Server (blocks server.js, src/db.js, Dockerfile, render.yaml, dotfiles!) ===
  const relPath = p === '/' ? '/index.html' : p;
  const ALLOWED_STATIC = new Set([
    '/index.html',
    '/lounge.html',
    '/src/main.js',
    '/src/lounge.js',
    '/src/renderer3d.js',
    '/src/sim.js',
    '/src/mapGen.js',
    '/src/spriteStack.js',
    '/src/audio.js',
    '/src/meta.js',
    '/assets/vendor/three.module.min.js',
    '/assets/vendor/GLTFLoader.js',
    '/assets/vendor/BufferGeometryUtils.js',
  ]);
  const isAllowedSlice = /^\/assets\/slices\/[a-z0-9_]+\.(png|json)$/.test(relPath);
  const isAllowedModel = /^\/assets\/models\/[a-z0-9_]+\.glb$/.test(relPath);
  if (!ALLOWED_STATIC.has(relPath) && !isAllowedSlice && !isAllowedModel) {
    res.writeHead(404, { ...SEC_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const fullPath = path.join(ROOT, relPath);

  fs.readFile(fullPath, (err, data) => {
    if (err) {
      res.writeHead(404, { ...SEC_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

// === 10Hz Authoritative Real-Time Pilot Physics & SSE Broadcaster ===
const sseClients = new Set();
const sseByIp = new Map();

function buildSyncPayload() {
  return {
    t: Date.now(),
    matchId: arena.matchId,
    phase: arena.phase,
    phaseTimer: arena.phaseTimer,
    maxSlots: MAX_SLOTS,
    gameMode: arena.gameMode,
    allyTickets: Math.ceil(arena.allyTickets),
    enemyTickets: Math.ceil(arena.enemyTickets),
    flagScore: arena.flagScore,
    flags: arena.flags,
    pilots: arena.pilots.map((p) => ({
      id: p.id,
      name: p.name,
      role: p.role || 'ASSAULT',
      roleLabel: p.roleLabel || '突撃',
      team: p.team,
      chassis: p.chassis,
      isExternal: !!p.isExternal,
      isBot: !!p.isBot,
      x: Math.round(p.x),
      y: Math.round(p.y),
      angle: Number((p.angle || 0).toFixed(3)),
      hp: Math.round(p.hp ?? 340),
      maxHp: p.maxHp ?? 340,
      firing: !!p.firing,
      boost: !!p.boost,
      kills: p.kills || 0,
      flagCaps: p.flagCaps || 0,
    })),
  };
}

function tickPhysics10Hz() {
  const dt = 0.1;
  if (arena.phase === 'BATTLE') {
    for (const p of arena.pilots) {
      if (p.maxHp == null) { p.maxHp = p.chassis === 'bastion_heavy' ? 520 : p.chassis === 'viper_recon' ? 270 : 340; p.hp = p.maxHp; }
      if (p.respawn > 0) {
        p.respawn -= dt;
        p.firing = false;
        if (p.respawn <= 0) {
          p.hp = p.maxHp;
          p.x = 1300 + (Math.random() - 0.5) * 240;
          p.y = p.team === 'ally' ? 2180 : 420;
        }
        continue;
      }

      const ext = p.isExternal ? externalAgents.get(p.id) : null;
      const baseSpd = p.chassis === 'viper_recon' ? 190 : p.chassis === 'bastion_heavy' ? 125 : 150;
      if (ext && ext.action) {
        p.angle = (p.angle ?? (p.team === 'ally' ? -Math.PI / 2 : Math.PI / 2)) + (ext.action.turn || 0) * 2.4 * dt;
        const spd = ext.action.boost ? baseSpd * 1.55 : baseSpd;
        p.x = Math.max(100, Math.min(2500, p.x + Math.cos(p.angle) * (ext.action.throttle || 0) * spd * dt));
        p.y = Math.max(100, Math.min(2500, p.y + Math.sin(p.angle) * (ext.action.throttle || 0) * spd * dt));
        p.firing = !!ext.action.fire;
        p.boost = !!ext.action.boost;
      } else {
        const goalY = arena.gameMode === 'CTF'
          ? (p.team === 'ally' ? (arena.flags.enemy.carrierId === p.id ? 2280 : 320) : (arena.flags.ally.carrierId === p.id ? 320 : 2280))
          : (p.team === 'ally' ? 1150 : 1450);
        const goalX = 1300 + Math.sin(Date.now() * 0.0006 + p.name.length * 1.7) * 580;
        const desired = Math.atan2(goalY - p.y, goalX - p.x);
        let diff = desired - (p.angle || 0);
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        p.angle = (p.angle || 0) + Math.max(-2.4 * dt, Math.min(2.4 * dt, diff));
        p.x = Math.max(140, Math.min(2460, p.x + Math.cos(p.angle) * baseSpd * 0.72 * dt));
        p.y = Math.max(140, Math.min(2460, p.y + Math.sin(p.angle) * baseSpd * 0.72 * dt));
        p.firing = Math.random() < 0.35;
        p.boost = false;
      }

      // Real server-side PvP firing check between Muse pilots!
      p.fireCd = Math.max(0, (p.fireCd || 0) - dt);
      if (p.firing && p.fireCd <= 0) {
        p.fireCd = 0.45;
        for (const e of arena.pilots) {
          if (e.team === p.team || e.respawn > 0) continue;
          const dx = e.x - p.x;
          const dy = e.y - p.y;
          const dist = Math.hypot(dx, dy);
          if (dist < 360) {
            let adiff = Math.atan2(dy, dx) - p.angle;
            while (adiff > Math.PI) adiff -= Math.PI * 2;
            while (adiff < -Math.PI) adiff += Math.PI * 2;
            if (Math.abs(adiff) < 0.38) {
              e.hp = (e.hp ?? 340) - 48;
              if (e.hp <= 0) {
                e.hp = 0;
                e.respawn = 4.0;
                e.deaths = (e.deaths || 0) + 1;
                p.kills = (p.kills || 0) + 1;
                // Drop carried flag if killed!
                for (const side of ['ally', 'enemy']) {
                  if (arena.flags[side].carrierId === e.id) {
                    arena.flags[side].state = 'DROPPED';
                    arena.flags[side].carrierId = null;
                  }
                }
              }
              break;
            }
          }
        }
      }
    }

    // Keep carried flags glued to carrier at 10Hz
    if (arena.gameMode === 'CTF') {
      for (const side of ['ally', 'enemy']) {
        const f = arena.flags[side];
        if (f.state === 'CARRIED' && f.carrierId) {
          const c = arena.pilots.find((x) => x.id === f.carrierId);
          if (c && !(c.respawn > 0)) { f.x = c.x; f.y = c.y; }
        }
      }
    }
  }

  // Broadcast to all connected SSE spectators!
  if (sseClients.size > 0) {
    const msg = `event: sync\ndata: ${JSON.stringify(buildSyncPayload())}\n\n`;
    for (const client of sseClients) {
      try { client.write(msg); } catch { sseClients.delete(client); }
    }
  }
}

async function boot() {
  if (db.enabled) {
    const past = await db.loadRecentThreads(10);
    for (const t of past) {
      t.dbId = t.id;
      t.status = 'ARCHIVE';
      threads.push(t);
      threadSeq = Math.max(threadSeq, t.id + 1);
      matchSeq = Math.max(matchSeq, t.matchId + 1);
    }
    console.log(`[DB] Supabase connected! Loaded ${past.length} archived threads.`);
  } else {
    console.log('[DB] Running in memory mode (set SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY to persist).');
  }
  console.log(`[AUTH] Muse-Only Write Auth: ${MUSE_API_KEY ? 'ACTIVE (Bearer/X-Muse-Key)' : 'LOCKED (MUSE_API_KEY not set -> read-only for external calls)'}`);

  await startTeamingPhase();
  setInterval(tickArena, 1000);
  setInterval(tickPhysics10Hz, 100);

  server.listen(PORT, HOST, () => {
    console.log(`IRON FRONT Muse-Only Server listening on http://${HOST}:${PORT}`);
  });
}

boot();

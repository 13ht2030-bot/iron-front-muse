/**
 * IRON FRONT: STACKED COMMAND (Step 2 Full Edition)
 * - Rotating TPS Sprite-Stacking Renderer (60fps 4-stage cached buildings + live player tank)
 * - Full Input Support: PC (Keyboard+Mouse) + Mobile Touch (Dual Sticks + Fire/Boost) + Gamepad API (Xbox/PS/Switch + Rumble)
 * - Supply Tethers, Low-Ammo badges, Sandstorm weather, Garage Meta-Progression, Web Audio SFX
 */

import { Renderer3D, getRoofTopY } from './renderer3d.js';
import { generateOperation, WORLD_SIZE } from './mapGen.js';
import { GameSim, UPGRADES } from './sim.js';
import { SoundEngine } from './audio.js';
import {
  loadMeta, saveMeta, CHASSIS_LIST, DOCTRINES, THREAT_LEVELS,
  getSelectedChassis, computeRunMedals,
} from './meta.js';

const canvas = document.getElementById('gameCanvas');
const labelCanvas = document.getElementById('labelCanvas');
const miniCanvas = document.getElementById('minimapCanvas');
const mctx = miniCanvas.getContext('2d');

const renderer3d = new Renderer3D(canvas, labelCanvas);
const sound = new SoundEngine();
const meta = loadMeta();

let op = null;
let sim = null;
let paused = true;
let liveSliceMode = false;
let mobileMode = ('ontouchstart' in window) || navigator.maxTouchPoints > 0 || window.innerWidth <= 900;

const cam = {
  x: WORLD_SIZE * 0.5,
  y: WORLD_SIZE - 360,
  angle: -Math.PI / 2,
  zoom: 1.0,
  squash: 0.72,
};

// Input state (PC + Touch + Gamepad)
const keys = {};
const mouse = { x: 0, y: 0, down: false, active: false };
const aimWorld = { x: 0, y: 0, valid: false };
let currentAimInfo = null;
const touchInput = { throttle: 0, turn: 0, aimX: 0, aimY: 0, aimActive: false, fireBtn: false, boost: false };
const padState = {
  connected: false,
  prevButtons: [],
  aimAngle: null,
};

// FPS tracking
let fpsFrames = 0;
let fpsAccum = 0;
let currentFps = 60;

// UI refs
const el = {
  briefingModal: document.getElementById('briefingModal'),
  garageModal: document.getElementById('garageModal'),
  upgradeModal: document.getElementById('upgradeModal'),
  resultModal: document.getElementById('resultModal'),
  briefMedalsBadge: document.getElementById('briefMedalsBadge'),
  garageMedalsBadge: document.getElementById('garageMedalsBadge'),
  briefSeed: document.getElementById('briefSeed'),
  briefChassisDesc: document.getElementById('briefChassisDesc'),
  briefWeather: document.getElementById('briefWeather'),
  briefWeatherDesc: document.getElementById('briefWeatherDesc'),
  briefDirective: document.getElementById('briefDirective'),
  briefDirectiveDesc: document.getElementById('briefDirectiveDesc'),
  mapPills: document.getElementById('mapPills'),
  threatPills: document.getElementById('threatPills'),
  chassisGrid: document.getElementById('chassisGrid'),
  doctrineGrid: document.getElementById('doctrineGrid'),
  upgradeLvBadge: document.getElementById('upgradeLvBadge'),
  upgradeGrid: document.getElementById('upgradeGrid'),
  resultTitle: document.getElementById('resultTitle'),
  resultSub: document.getElementById('resultSub'),
  resultStats: document.getElementById('resultStats'),
  allyTicketBar: document.getElementById('allyTicketBar'),
  enemyTicketBar: document.getElementById('enemyTicketBar'),
  allyTicketNum: document.getElementById('allyTicketNum'),
  enemyTicketNum: document.getElementById('enemyTicketNum'),
  timerBox: document.getElementById('timerBox'),
  fpsNum: document.getElementById('fpsNum'),
  unitNum: document.getElementById('unitNum'),
  allyCount: document.getElementById('allyCount'),
  enemyCount: document.getElementById('enemyCount'),
  allyCmdCount: document.getElementById('allyCmdCount'),
  enemyCmdCount: document.getElementById('enemyCmdCount'),
  supCount: document.getElementById('supCount'),
  routCount: document.getElementById('routCount'),
  envStatus: document.getElementById('envStatus'),
  playerStatusText: document.getElementById('playerStatusText'),
  rangeStatusText: document.getElementById('rangeStatusText'),
  boostStatusText: document.getElementById('boostStatusText'),
  playerHpBar: document.getElementById('playerHpBar'),
  playerXpBar: document.getElementById('playerXpBar'),
  modulesRow: document.getElementById('modulesRow'),
  eventFeed: document.getElementById('eventFeed'),
  touchControls: document.getElementById('touchControls'),
  touchToggleBtn: document.getElementById('touchToggleBtn'),
  muteToggleBtn: document.getElementById('muteToggleBtn'),
  controlsPanel: document.getElementById('controlsPanel'),
  controlsToggleBtn: document.getElementById('controlsToggleBtn'),
  roofPrompt: document.getElementById('roofPrompt'),
  deathOverlay: document.getElementById('deathOverlay'),
  deathOverlaySub: document.getElementById('deathOverlaySub'),
  padBadge: document.getElementById('padBadge'),
  el_unused: null,
};

// Extra refs for Flag HUD & Mode Rules
const flagEl = {
  bar: document.getElementById('flagHudBar'),
  sectorsWrap: document.getElementById('sectorsWrap'),
  blue: document.getElementById('blueFlagStatus'),
  red: document.getElementById('redFlagStatus'),
  score: document.getElementById('flagScoreBox'),
  guide: document.getElementById('flagGuideText'),
  modeRuleBox: document.getElementById('modeRuleBox'),
};

function resize() {
  renderer3d.resize(window.innerWidth, window.innerHeight);
  cam.zoom = Math.max(0.72, Math.min(1.15, Math.min(window.innerWidth / 1200, window.innerHeight / 720) * 1.05));
}
window.addEventListener('resize', resize);
resize();

// Unlock Web Audio on any first interaction
const unlockAudioOnce = () => sound.unlock();
window.addEventListener('pointerdown', unlockAudioOnce, { once: true });
window.addEventListener('keydown', unlockAudioOnce, { once: true });

function setTouchMode(on) {
  mobileMode = on;
  el.touchControls.classList.toggle('active', mobileMode);
  el.touchToggleBtn.classList.toggle('on', mobileMode);
}
el.touchToggleBtn.addEventListener('click', () => setTouchMode(!mobileMode));

function toggleControlsPanel() {
  if (!el.controlsPanel) return;
  const collapsed = el.controlsPanel.classList.toggle('collapsed');
  el.controlsToggleBtn?.classList.toggle('on', !collapsed);
}
el.controlsToggleBtn?.addEventListener('click', toggleControlsPanel);

el.muteToggleBtn.addEventListener('click', () => {
  sound.unlock();
  const muted = sound.toggleMute();
  el.muteToggleBtn.textContent = muted ? '🔇 MUTE' : '🔊 SFX';
  el.muteToggleBtn.classList.toggle('on', !muted);
});

// Keyboard
let roofPressedOnce = false;
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyE' && !keys.KeyE) roofPressedOnce = true;
  if ((e.code === 'KeyH' || e.key === 'h' || e.key === 'H') && !e.repeat) toggleControlsPanel();
  keys[e.code] = true;
  if (e.code === 'KeyV') {
    liveSliceMode = !liveSliceMode;
    pushEvent(`描画モード: ${liveSliceMode ? '全ユニット LIVE SLICE' : '段階キャッシュ+自車LIVE (60fps)'}`, 'ally', 1);
  }
  if (e.code === 'KeyM') setTouchMode(!mobileMode);
  if (!el.upgradeModal.classList.contains('hidden')) {
    const idx = e.code === 'Digit1' ? 0 : e.code === 'Digit2' ? 1 : e.code === 'Digit3' ? 2 : -1;
    if (idx >= 0) el.upgradeGrid.children[idx]?.click();
  }
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });

// Mouse (Item 5 & 13: ignore while paused; store aim in world coordinates so A/D turning never wobbles aim!)
canvas.addEventListener('mousemove', (e) => {
  if (paused || !sim) return;
  mouse.x = e.clientX;
  mouse.y = e.clientY;
  mouse.active = true;
  const wpos = screenToWorldTPS(e.clientX, e.clientY);
  aimWorld.x = wpos.wx;
  aimWorld.y = wpos.wy;
  aimWorld.valid = true;
});
const safeUnlock = () => { try { sound.unlock(); } catch (_) { /* audio optional */ } };
const isGameSurface = (t) => t === canvas || t === labelCanvas || t === document.body || t === document.documentElement || t?.id === 'hud';
const onFireDown = (e) => {
  if (e.button !== 0 || paused || !isGameSurface(e.target)) return;
  mouse.down = true;
  safeUnlock();
};
window.addEventListener('pointerdown', onFireDown);
window.addEventListener('mousedown', onFireDown);
window.addEventListener('pointerup', () => { mouse.down = false; });
window.addEventListener('mouseup', () => { mouse.down = false; });

// Touch dual sticks + fire/boost/roof buttons
function setupStick(zoneId, onUpdate, onEnd) {
  const zone = document.getElementById(zoneId);
  const knob = zone.querySelector('.stick-knob');
  let activeId = null;
  const maxR = 44;
  const update = (clientX, clientY) => {
    const rect = zone.getBoundingClientRect();
    let dx = clientX - (rect.left + rect.width / 2);
    let dy = clientY - (rect.top + rect.height / 2);
    const d = Math.hypot(dx, dy);
    if (d > maxR) { dx = (dx / d) * maxR; dy = (dy / d) * maxR; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    onUpdate(dx / maxR, dy / maxR);
  };
  zone.addEventListener('touchstart', (e) => {
    e.preventDefault();
    sound.unlock();
    const t = e.changedTouches[0];
    activeId = t.identifier;
    update(t.clientX, t.clientY);
  }, { passive: false });
  zone.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) if (t.identifier === activeId) update(t.clientX, t.clientY);
  }, { passive: false });
  const end = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === activeId) {
        activeId = null;
        knob.style.transform = 'translate(0, 0)';
        onEnd();
      }
    }
  };
  zone.addEventListener('touchend', end);
  zone.addEventListener('touchcancel', end);
}

setupStick('moveStick', (nx, ny) => {
  touchInput.turn = nx;
  touchInput.throttle = -ny;
}, () => { touchInput.turn = 0; touchInput.throttle = 0; });

setupStick('aimStick', (nx, ny) => {
  touchInput.aimX = nx;
  touchInput.aimY = ny;
  touchInput.aimActive = Math.hypot(nx, ny) > 0.22;
}, () => { touchInput.aimActive = false; });

const bindTouchBtn = (id, key) => {
  const b = document.getElementById(id);
  if (!b) return;
  b.addEventListener('touchstart', (e) => { e.preventDefault(); sound.unlock(); touchInput[key] = true; }, { passive: false });
  b.addEventListener('touchend', () => { touchInput[key] = false; });
  b.addEventListener('touchcancel', () => { touchInput[key] = false; });
};
bindTouchBtn('boostTouchBtn', 'boost');
bindTouchBtn('fireTouchBtn', 'fireBtn');
document.getElementById('roofTouchBtn')?.addEventListener('touchstart', (e) => {
  e.preventDefault(); sound.unlock(); roofPressedOnce = true;
}, { passive: false });

// === Web Gamepad API Support ===
window.addEventListener('gamepadconnected', () => {
  padState.connected = true;
  el.padBadge.style.display = 'inline-block';
  el.padBadge.classList.add('pad');
  pushEvent('🎮 コントローラー接続完了（左移動 / 右照準 / RT射撃 / LTブースト / Y屋上）', 'ally', 1);
});
window.addEventListener('gamepaddisconnected', () => {
  padState.connected = false;
  el.padBadge.style.display = 'none';
});

function rumblePad(strength = 0.4, durationMs = 100) {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (const gp of pads) {
    if (gp && gp.vibrationActuator && gp.vibrationActuator.playEffect) {
      gp.vibrationActuator.playEffect('dual-rumble', {
        startDelay: 0,
        duration: durationMs,
        weakMagnitude: strength * 0.6,
        strongMagnitude: strength,
      }).catch(() => {});
      break;
    }
  }
}

function pollGamepad() {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  let gp = null;
  for (const p of pads) { if (p && p.connected) { gp = p; break; } }
  if (!gp) return null;

  if (!padState.connected) {
    padState.connected = true;
    el.padBadge.style.display = 'inline-block';
    el.padBadge.classList.add('pad');
  }

  const dz = (v) => (Math.abs(v) < 0.16 ? 0 : v);
  const lx = dz(gp.axes[0] || 0);
  const ly = dz(gp.axes[1] || 0);
  const rx = dz(gp.axes[2] || 0);
  const ry = dz(gp.axes[3] || 0);

  const btn = (i) => !!(gp.buttons[i] && gp.buttons[i].pressed);
  const justPressed = (i) => btn(i) && !padState.prevButtons[i];

  // Handle modal navigation via Gamepad!
  if (!el.briefingModal.classList.contains('hidden')) {
    if (justPressed(0) || justPressed(9)) document.getElementById('deployBtn').click();
    else if (justPressed(2)) document.getElementById('rerollBtn').click();
    else if (justPressed(3)) document.getElementById('openGarageBtn').click();
  } else if (!el.upgradeModal.classList.contains('hidden')) {
    if (justPressed(2)) el.upgradeGrid.children[0]?.click();
    else if (justPressed(3)) el.upgradeGrid.children[1]?.click();
    else if (justPressed(1)) el.upgradeGrid.children[2]?.click();
    else if (justPressed(0)) el.upgradeGrid.children[0]?.click();
  } else if (!el.resultModal.classList.contains('hidden')) {
    if (justPressed(0) || justPressed(9)) document.getElementById('replayBtn').click();
    else if (justPressed(3)) document.getElementById('resultGarageBtn').click();
  } else if (!el.garageModal.classList.contains('hidden')) {
    if (justPressed(1)) document.getElementById('closeGarageBtn').click();
  } else if (justPressed(3)) {
    roofPressedOnce = true; // Y button toggles rooftop in-game
  }

  padState.prevButtons = gp.buttons.map((b) => !!b.pressed);

  return {
    turn: lx,
    throttle: -ly,
    rx,
    ry,
    fire: btn(7) || btn(5) || btn(0) || Math.hypot(rx, ry) > 0.38,
    boost: btn(6) || btn(4) || btn(1),
  };
}

// === Single Prioritized Alert Banner (never stacks or hides top HUD!) ===
let activeAlertPriority = 0;
let activeAlertTimeout = null;
function pushEvent(text, style = 'ally', priority = 1) {
  if (priority < activeAlertPriority && el.eventFeed.children.length > 0) return;
  activeAlertPriority = priority;
  if (activeAlertTimeout) clearTimeout(activeAlertTimeout);
  el.eventFeed.innerHTML = '';
  const div = document.createElement('div');
  div.className = `event-banner ${style} ${priority >= 3 ? 'crit' : ''}`;
  div.textContent = text;
  el.eventFeed.appendChild(div);
  const duration = priority >= 3 ? 4200 : priority === 2 ? 3200 : 2400;
  activeAlertTimeout = setTimeout(() => {
    el.eventFeed.innerHTML = '';
    activeAlertPriority = 0;
    activeAlertTimeout = null;
  }, duration);
}

// === Briefing & Garage Modals ===
function updateModeRuleBox() {
  if (!flagEl.modeRuleBox) return;
  if (selectedMode === 'CTF') {
    flagEl.modeRuleBox.innerHTML = '<b>🚩 フラッグ戦 (CTF) ルール：</b>敵陣の赤い旗を奪って自陣HQへ持ち帰ると<b>1点＋チケット120回復＋味方士気大幅UP</b>！先に<b>3本奪取</b>（または相手チケット0）で勝利。旗運搬機を護衛・妨害するのが鍵です。';
  } else {
    flagEl.modeRuleBox.innerHTML = '<b>⚔ 制圧戦 (CONQUEST) ルール：</b>中央の拠点 A・B・C を過半数制圧して敵チケットを削り切るか、敵HQを直接破壊すれば勝利！指揮官・補給機を守りつつ拠点を押し上げましょう。';
  }
}

function renderBriefingSelectors() {
  el.briefMedalsBadge.textContent = `🏅 ${meta.medals} MEDALS`;
  el.garageMedalsBadge.textContent = `🏅 ${meta.medals} MEDALS`;

  el.mapPills.querySelectorAll('.sel-pill').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.map === meta.selectedMap);
  });

  el.threatPills.innerHTML = '';
  for (const t of THREAT_LEVELS) {
    const b = document.createElement('button');
    b.className = `sel-pill ${meta.selectedThreat === t.lv ? 'active' : ''}`;
    b.textContent = `T${t.lv}`;
    b.title = t.desc;
    b.disabled = t.lv > meta.maxThreatUnlocked;
    b.addEventListener('click', () => {
      meta.selectedThreat = t.lv;
      saveMeta(meta);
      prepareBriefing(op.seed);
    });
    el.threatPills.appendChild(b);
  }
  updateModeRuleBox();
}

el.mapPills.querySelectorAll('.sel-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    meta.selectedMap = btn.dataset.map;
    saveMeta(meta);
    prepareBriefing(undefined, true);
  });
});

let selectedMode = 'CTF';
document.getElementById('modePills')?.querySelectorAll('.sel-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    selectedMode = btn.dataset.mode;
    document.querySelectorAll('#modePills .sel-pill').forEach((b) => b.classList.toggle('active', b === btn));
    prepareBriefing(undefined, true);
  });
});

function renderGarage() {
  el.garageMedalsBadge.textContent = `🏅 ${meta.medals} MEDALS`;
  el.chassisGrid.innerHTML = '';
  for (const c of CHASSIS_LIST) {
    const unlocked = meta.unlockedChassis.includes(c.id);
    const selected = meta.selectedChassis === c.id;
    const card = document.createElement('button');
    card.className = `upgrade-card ${selected ? 'selected' : ''}`;
    card.innerHTML = `
      <div class="upgrade-cat">${c.role}</div>
      <div class="upgrade-name">${c.name}</div>
      <div class="upgrade-desc">${c.desc}</div>
      <div class="upgrade-syn">${selected ? '✔ 出撃設定中' : unlocked ? 'クリックで換装' : `🏅 ${c.cost} MEDALS でアンロック`}</div>
    `;
    card.addEventListener('click', () => {
      if (unlocked) {
        meta.selectedChassis = c.id;
        saveMeta(meta);
        renderGarage();
      } else if (meta.medals >= c.cost) {
        meta.medals -= c.cost;
        meta.unlockedChassis.push(c.id);
        meta.selectedChassis = c.id;
        saveMeta(meta);
        sound.playLevelUp();
        renderGarage();
      }
    });
    el.chassisGrid.appendChild(card);
  }

  el.doctrineGrid.innerHTML = '';
  for (const d of DOCTRINES) {
    const lv = meta.doctrines[d.id] || 0;
    const maxed = lv >= d.maxLv;
    const cost = maxed ? 0 : d.costs[lv];
    const card = document.createElement('button');
    card.className = 'upgrade-card';
    card.innerHTML = `
      <div class="upgrade-cat">LV.${lv} / ${d.maxLv}</div>
      <div class="upgrade-name">${d.name}</div>
      <div class="upgrade-desc">${d.desc}</div>
      <div class="upgrade-syn">${maxed ? '★ MAX LEVEL' : `🏅 ${cost} MEDALS で強化`}</div>
    `;
    card.addEventListener('click', () => {
      if (!maxed && meta.medals >= cost) {
        meta.medals -= cost;
        meta.doctrines[d.id] = lv + 1;
        saveMeta(meta);
        sound.playLevelUp();
        renderGarage();
      }
    });
    el.doctrineGrid.appendChild(card);
  }
}

document.getElementById('openGarageBtn').addEventListener('click', () => {
  el.briefingModal.classList.add('hidden');
  renderGarage();
  el.garageModal.classList.remove('hidden');
});
document.getElementById('closeGarageBtn').addEventListener('click', () => {
  el.garageModal.classList.add('hidden');
  prepareBriefing(op.seed);
});
document.getElementById('resultGarageBtn').addEventListener('click', () => {
  el.resultModal.classList.add('hidden');
  renderGarage();
  el.garageModal.classList.remove('hidden');
});

function prepareBriefing(seed, forceClear = false) {
  op = generateOperation(seed, meta.selectedMap, forceClear, selectedMode);
  const ch = getSelectedChassis(meta);
  el.briefSeed.textContent = `#${op.seed} (${op.mapType === 'DESERT' ? '砂漠戦' : '市街戦'} / ${op.gameMode === 'CTF' ? '🚩CTF' : '⚔制圧戦'})`;
  el.briefChassisDesc.textContent = `車体: ${ch.name} | THREAT ${meta.selectedThreat}`;
  el.briefWeather.textContent = op.weather.name;
  el.briefWeatherDesc.textContent = op.weather.desc;
  el.briefDirective.textContent = op.directive.name;
  el.briefDirectiveDesc.textContent = op.directive.desc;
  renderBriefingSelectors();

  el.briefingModal.classList.remove('hidden');
  el.resultModal.classList.add('hidden');
  el.upgradeModal.classList.add('hidden');
  el.garageModal.classList.add('hidden');
  paused = true;

  sim = new GameSim(op, meta, {
    onEvent: pushEvent,
    onLevelUp: showUpgradeModal,
    onEnd: showResultModal,
    onSfx: (kind, val) => {
      if (kind === 'cannon') sound.playCannon(!!val);
      else if (kind === 'pop') sound.playPop(val || 680);
      else if (kind === 'explosion') sound.playExplosion(val || 1.0);
      else if (kind === 'cmdbreak') sound.playCommandBreak();
      else if (kind === 'levelup') sound.playLevelUp();
    },
    onRumble: rumblePad,
  });

  renderer3d.setupOperation(op);
  cam.x = sim.player.x;
  cam.y = sim.player.y;
  cam.angle = sim.player.hullAngle;
  updateModulesHUD();
}

function showUpgradeModal(lv, choices) {
  paused = true;
  el.upgradeLvBadge.textContent = `LV.${lv}`;
  el.upgradeGrid.innerHTML = '';
  const padKeys = ['X', 'Y', 'B'];
  choices.forEach((u, idx) => {
    const card = document.createElement('button');
    card.className = 'upgrade-card';
    card.innerHTML = `
      <div class="upgrade-cat">[${idx + 1} / PAD ${padKeys[idx]}] ${u.cat}</div>
      <div class="upgrade-name">${u.name}</div>
      <div class="upgrade-desc">${u.desc}</div>
      <div class="upgrade-syn">${u.syn}</div>
    `;
    card.addEventListener('click', () => {
      sim.applyUpgrade(u.id);
      updateModulesHUD();
      el.upgradeModal.classList.add('hidden');
      paused = false;
    });
    el.upgradeGrid.appendChild(card);
  });
  el.upgradeModal.classList.remove('hidden');
}

function showResultModal(winner, stats, elapsed) {
  paused = true;
  const win = winner === 'ally';
  const earned = computeRunMedals(winner, stats, elapsed, meta.selectedThreat);
  meta.medals += earned;
  meta.runsPlayed++;
  if (win) {
    meta.victories++;
    if (meta.selectedThreat >= meta.maxThreatUnlocked && meta.maxThreatUnlocked < 5) {
      meta.maxThreatUnlocked++;
    }
  }
  saveMeta(meta);

  el.resultTitle.textContent = win ? 'VICTORY — 勝利！' : 'DEFEAT — 敗北';
  el.resultTitle.style.color = win ? '#38bdf8' : '#f87171';
  const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const ss = String(Math.floor(elapsed % 60)).padStart(2, '0');
  const killShare = stats.teamKills > 0 ? Math.round((stats.kills / stats.teamKills) * 100) : 0;
  const scoreLine = op.gameMode === 'CTF' ? ` | 🚩 ${sim.flagScore.ally} - ${sim.flagScore.enemy}` : '';
  el.resultSub.textContent = `獲得戦功: 🏅 +${earned} MEDALS（累計 ${meta.medals}）| シード #${op.seed} (${op.mapType})${scoreLine} | 試合時間 ${mm}:${ss}`;
  el.resultStats.innerHTML = `
    <div class="brief-box"><div class="brief-label">自機撃破 / 寄与率</div><div class="brief-val">${stats.kills} 機 (${killShare}%)</div><div class="brief-desc">総与ダメ: ${stats.damageDealt} / 高所撃破: ${stats.rooftopKills}</div></div>
    <div class="brief-box"><div class="brief-label">旗奪還 / 旗回収</div><div class="brief-val">🚩 ${stats.flagCaptures} / 🛡 ${stats.flagReturns}</div><div class="brief-desc">指揮官撃破: ${stats.cmdKills} / 補給撃破: ${stats.supplyKills}</div></div>
    <div class="brief-box"><div class="brief-label">ビル破壊 / 士気立て直し</div><div class="brief-val">🏚 ${stats.buildingsDestroyed} / ★ ${stats.rallies}</div><div class="brief-desc">最大同時潰走: ${stats.maxRoutedAtOnce} 機</div></div>
  `;
  el.resultModal.classList.remove('hidden');
}

function updateModulesHUD() {
  el.modulesRow.innerHTML = '';
  if (!sim) return;
  for (const id of sim.player.mods) {
    const info = UPGRADES.find((u) => u.id === id);
    const chip = document.createElement('span');
    chip.className = 'mod-chip';
    chip.textContent = info ? info.name.split(' ')[0] : id;
    el.modulesRow.appendChild(chip);
  }
  const m = sim.player.mods;
  if (m.has('he_demo') && m.has('rubble_shock')) addSynChip('★焦土連鎖');
  if (m.has('ap_pierce') && m.has('recon_drone')) addSynChip('★指揮車暗殺');
  if (m.has('flagship') && m.has('repair_aura')) addSynChip('★移動要塞');
}
function addSynChip(label) {
  const chip = document.createElement('span');
  chip.className = 'mod-chip syn';
  chip.textContent = label;
  el.modulesRow.appendChild(chip);
}

function startSortie() {
  sound.unlock();
  el.briefingModal.classList.add('hidden');
  // Item 5: Deploy click must not leave a stale left-side aim point
  mouse.active = false;
  mouse.down = false;
  aimWorld.valid = false;
  if (sim) sim.player.turretAngle = sim.player.hullAngle;
  paused = false;
  const msg = op.gameMode === 'CTF'
    ? `🚩 フラッグ戦開始！敵陣の赤い旗を3本持ち帰れ！（Eキーでビル屋上へ展開可）`
    : `⚔ 制圧戦開始！拠点A/B/Cを制圧し、敵指揮官＆補給機を叩け！`;
  pushEvent(msg, 'ally', 2);
}

document.getElementById('rerollBtn').addEventListener('click', () => prepareBriefing());
document.getElementById('deployBtn').addEventListener('click', startSortie);
document.getElementById('deployBtnTop')?.addEventListener('click', startSortie);
document.getElementById('replayBtn').addEventListener('click', () => prepareBriefing());

// === True 3D WebGL2 TPS Renderer (Three.js + Blender .glb Models) ===
function screenToWorldTPS(sx, sy) {
  const planeY = sim && sim.player.roofBuilding ? getRoofTopY(sim.player.roofBuilding) + 12 : 12;
  return renderer3d.screenToWorld(sx, sy, planeY);
}

function computeAimInfo() {
  const p = sim.player;
  if (!p.alive) return null;
  const maxRange = typeof sim.getPlayerRange === 'function' ? Math.round(sim.getPlayerRange()) : 640;
  let ax, ay;
  if (mouse.active && aimWorld.valid) { ax = aimWorld.x; ay = aimWorld.y; }
  else { ax = p.x + Math.cos(p.turretAngle) * 340; ay = p.y + Math.sin(p.turretAngle) * 340; }
  let dist = Math.hypot(ax - p.x, ay - p.y);
  // Snap to an enemy near the aim line so "aiming at an out-of-range enemy" is detected
  const ang = p.turretAngle;
  let best = null;
  for (const u of sim.units) {
    if (u.dead || u.faction !== 'enemy') continue;
    const dx = u.x - p.x, dy = u.y - p.y;
    const d = Math.hypot(dx, dy);
    let da = Math.atan2(dy, dx) - ang;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    const lateral = Math.abs(Math.sin(da) * d);
    if (Math.abs(da) < Math.PI / 2 && lateral < 40 && (!best || d < best.d)) best = { u, d };
  }
  if (best && Math.abs(best.d - dist) < 260) { ax = best.u.x; ay = best.u.y; dist = best.d; }
  return { x: ax, y: ay, dist, maxRange, outOfRange: dist > maxRange, target: best ? best.u : null };
}

function render() {
  if (!sim || !op) return;
  currentAimInfo = (!paused && sim.player.alive) ? computeAimInfo() : null;
  renderer3d.renderFrame(op, sim, cam, { isSpectator: false, paused, aimInfo: currentAimInfo });
  renderMinimap();
}

function renderMinimap() {
  const mw = miniCanvas.width;
  const mh = miniCanvas.height;
  const s = mw / WORLD_SIZE;
  mctx.fillStyle = op.mapType === 'DESERT' ? '#2c2418' : '#0c131d';
  mctx.fillRect(0, 0, mw, mh);

  mctx.fillStyle = op.mapType === 'DESERT' ? '#786144' : '#334155';
  for (const b of op.buildings) if (!b.destroyed) mctx.fillRect(b.x * s - 1.5, b.y * s - 1.5, 3, 3);

  for (const sec of op.sectors) {
    mctx.strokeStyle = sec.owner === 'ally' ? '#38bdf8' : sec.owner === 'enemy' ? '#f87171' : '#facc15';
    mctx.lineWidth = 1.5;
    mctx.beginPath();
    mctx.arc(sec.x * s, sec.y * s, 6, 0, Math.PI * 2);
    mctx.stroke();
  }

  for (let i = 0; i < sim.units.length; i++) {
    const u = sim.units[i];
    if (u.dead) continue;
    if (u.role === 'COMMAND') {
      mctx.fillStyle = u.faction === 'ally' ? '#7dd3fc' : '#facc15';
      mctx.fillRect(u.x * s - 3, u.y * s - 3, 6, 6);
    } else if (u.role === 'SUPPLY') {
      mctx.fillStyle = u.faction === 'ally' ? '#4ade80' : '#fb923c';
      mctx.fillRect(u.x * s - 2.5, u.y * s - 2.5, 5, 5);
    } else {
      mctx.fillStyle = u.faction === 'ally' ? '#38bdf8' : '#f87171';
      mctx.fillRect(u.x * s - 2, u.y * s - 2, 4, 4);
    }
  }

  mctx.fillStyle = '#0ea5e9'; mctx.fillRect(op.allyHQ.x * s - 4, op.allyHQ.y * s - 4, 8, 8);
  mctx.fillStyle = '#ef4444'; mctx.fillRect(op.enemyHQ.x * s - 4, op.enemyHQ.y * s - 4, 8, 8);

  if (op.gameMode === 'CTF') {
    for (const side of ['ally', 'enemy']) {
      const f = sim.flags[side];
      mctx.strokeStyle = '#facc15';
      mctx.lineWidth = 1.5;
      mctx.fillStyle = side === 'ally' ? '#38bdf8' : '#ef4444';
      mctx.beginPath();
      mctx.arc(f.x * s, f.y * s, 4.5, 0, Math.PI * 2);
      mctx.fill();
      mctx.stroke();
    }
  }

  if (sim.player.alive) {
    mctx.fillStyle = '#ffffff';
    mctx.beginPath();
    mctx.arc(sim.player.x * s, sim.player.y * s, 3.8, 0, Math.PI * 2);
    mctx.fill();
  }
}

function getRelativeArrow(fromX, fromY, fromAngle, toX, toY) {
  let rel = Math.atan2(toY - fromY, toX - fromX) - fromAngle;
  while (rel > Math.PI) rel -= Math.PI * 2;
  while (rel < -Math.PI) rel += Math.PI * 2;
  const arrows = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'];
  const idx = (Math.round((rel / (Math.PI * 2)) * 8) + 8) % 8;
  return arrows[idx];
}

function formatFlagState(f) {
  if (f.state === 'HOME') return '自陣';
  if (f.state === 'DROPPED') return `落下(${Math.ceil(f.dropTimer || 0)}s)`;
  const cName = f.carrier ? (f.carrier === sim.player ? '自機' : (f.carrier.callsign || 'Muse')) : '運搬中';
  return `奪取中:${cName}`;
}

function updateHUD() {
  if (!sim || !op) return;
  el.allyTicketNum.textContent = Math.ceil(sim.allyTickets);
  el.enemyTicketNum.textContent = Math.ceil(sim.enemyTickets);
  el.allyTicketBar.style.width = `${(sim.allyTickets / sim.maxAllyTickets) * 100}%`;
  el.enemyTicketBar.style.width = `${(sim.enemyTickets / sim.maxEnemyTickets) * 100}%`;

  const mm = String(Math.floor(sim.time / 60)).padStart(2, '0');
  const ss = String(Math.floor(sim.time % 60)).padStart(2, '0');
  el.timerBox.textContent = `${mm}:${ss}`;

  const isCTF = op.gameMode === 'CTF';
  if (flagEl.bar) flagEl.bar.classList.toggle('hidden', !isCTF);
  if (flagEl.sectorsWrap) flagEl.sectorsWrap.style.display = isCTF ? 'none' : 'flex';

  if (isCTF && flagEl.bar) {
    flagEl.blue.textContent = `🔵自陣旗: ${formatFlagState(sim.flags.ally)}`;
    flagEl.red.textContent = `🔴敵陣旗: ${formatFlagState(sim.flags.enemy)}`;
    flagEl.score.textContent = `🚩 ${sim.flagScore.ally} - ${sim.flagScore.enemy} (${sim.flagWinTarget}先取)`;

    const p = sim.player;
    if (sim.flags.enemy.carrier === p) {
      const d = Math.round(Math.hypot(op.allyHQ.x - p.x, op.allyHQ.y - p.y));
      const arr = getRelativeArrow(p.x, p.y, cam.angle, op.allyHQ.x, op.allyHQ.y);
      flagEl.guide.textContent = `🚩 自陣HQへ持ち帰れ！ ${d}m ${arr}`;
    } else if (sim.flags.ally.state !== 'HOME') {
      const f = sim.flags.ally;
      const d = Math.round(Math.hypot(f.x - p.x, f.y - p.y));
      const arr = getRelativeArrow(p.x, p.y, cam.angle, f.x, f.y);
      flagEl.guide.textContent = `⚠ 自陣旗を追え！ ${d}m ${arr}`;
    } else {
      const f = sim.flags.enemy;
      const d = Math.round(Math.hypot(f.x - p.x, f.y - p.y));
      const arr = getRelativeArrow(p.x, p.y, cam.angle, f.x, f.y);
      flagEl.guide.textContent = `▶ 敵旗まで ${d}m ${arr}`;
    }
  } else {
    op.sectors.forEach((sec, i) => {
      const pill = document.getElementById(`sec${i}`);
      pill.className = `sector-pill ${sec.owner === 'ally' ? 'ally' : sec.owner === 'enemy' ? 'enemy' : ''}`;
    });
  }

  let aCnt = 0, eCnt = 0, aCmd = 0, eCmd = 0, supCnt = 0;
  for (let i = 0; i < sim.units.length; i++) {
    const u = sim.units[i];
    if (u.faction === 'ally') { aCnt++; if (u.role === 'COMMAND') aCmd++; }
    else { eCnt++; if (u.role === 'COMMAND') eCmd++; }
    if (u.role === 'SUPPLY') supCnt++;
  }
  el.fpsNum.textContent = currentFps;
  el.unitNum.textContent = sim.units.length + (sim.player.alive ? 1 : 0);
  el.allyCount.textContent = aCnt + (sim.player.alive ? 1 : 0);
  el.enemyCount.textContent = eCnt;
  el.allyCmdCount.textContent = aCmd;
  el.enemyCmdCount.textContent = eCmd;
  el.supCount.textContent = supCnt;
  el.routCount.textContent = sim.stats.routedNow;
  el.envStatus.textContent = `${op.mapType} | ${op.weather.id} | ${isCTF ? 'CTF' : 'CONQUEST'} | K:${sim.stats.kills}`;

  const p = sim.player;
  if (p.alive) {
    const roofTag = p.alt > 20 ? ' | ▲高所(+25%)' : '';
    el.playerStatusText.textContent = `${sim.chassis.name.split(' ')[0]} LV.${p.level} — HP ${Math.ceil(p.hp)}/${p.maxHp}${roofTag}`;
    el.playerHpBar.style.width = `${Math.max(0, (p.hp / p.maxHp) * 100)}%`;
  } else {
    el.playerStatusText.textContent = `RESPAWNING IN ${p.respawnTimer.toFixed(1)}s...`;
    el.playerHpBar.style.width = '0%';
  }
  el.playerXpBar.style.width = `${Math.min(100, (p.xp / p.nextXp) * 100)}%`;
  el.boostStatusText.textContent = p.boostCd <= 0 ? 'BOOST READY [Space]' : `BOOST ${p.boostCd.toFixed(1)}s`;

  // Item 2: numeric range readout
  if (el.rangeStatusText) {
    const rng = Math.round(sim.getPlayerRange());
    const out = currentAimInfo && currentAimInfo.outOfRange;
    el.rangeStatusText.textContent = out ? `射程外！ 射程 ${rng}m` : `射程 ${rng}m`;
    el.rangeStatusText.style.color = out ? '#f87171' : '#7dd3fc';
  }

  // Item 6: rooftop proximity prompt
  if (el.roofPrompt) {
    const nearB = !paused && p.alive ? sim.getNearbyRoofBuilding() : null;
    if (p.alive && p.roofBuilding && !paused) {
      el.roofPrompt.textContent = '🏢 屋上展開中（射程+35%・火力+25%） — [E] で降下';
      el.roofPrompt.classList.remove('hidden');
    } else if (nearB) {
      el.roofPrompt.textContent = '🏢 [E] キーでビル屋上へ展開！（射程+35%・火力+25%）';
      el.roofPrompt.classList.remove('hidden');
    } else {
      el.roofPrompt.classList.add('hidden');
    }
  }

  // Item 4: clear death notification
  if (el.deathOverlay) {
    const dead = !p.alive && !paused;
    el.deathOverlay.classList.toggle('hidden', !dead);
    if (dead) {
      el.deathOverlaySub.textContent = `撃破者: ${p.lastKiller || '敵Muse'} ／ リスポーンまで ${Math.max(0, p.respawnTimer).toFixed(1)} 秒...`;
    }
  }
}

// === Main Loop ===
let lastTs = performance.now();
function loop(ts) {
  const dt = Math.min(0.05, (ts - lastTs) / 1000);
  lastTs = ts;

  fpsFrames++;
  fpsAccum += dt;
  if (fpsAccum >= 0.4) {
    currentFps = Math.round(fpsFrames / fpsAccum);
    fpsFrames = 0;
    fpsAccum = 0;
  }

  const gp = pollGamepad();

  if (sim && !paused) {
    let throttle = 0;
    let turn = 0;
    if (keys.KeyW || keys.ArrowUp) throttle += 1;
    if (keys.KeyS || keys.ArrowDown) throttle -= 0.7;
    if (keys.KeyA || keys.ArrowLeft) turn -= 1;
    if (keys.KeyD || keys.ArrowRight) turn += 1;
    if (Math.abs(touchInput.throttle) > 0.05) throttle = touchInput.throttle;
    if (Math.abs(touchInput.turn) > 0.05) turn = touchInput.turn;
    if (gp && (Math.abs(gp.throttle) > 0.05 || Math.abs(gp.turn) > 0.05)) {
      throttle = gp.throttle;
      turn = gp.turn;
    }

    const rot = -cam.angle - Math.PI / 2;
    let turretAngle = sim.player.turretAngle;
    if (gp && Math.hypot(gp.rx, gp.ry) > 0.2) {
      turretAngle = Math.atan2(gp.ry, gp.rx) - rot;
      padState.aimAngle = turretAngle;
    } else if (touchInput.aimActive) {
      turretAngle = Math.atan2(touchInput.aimY, touchInput.aimX) - rot;
    } else if (mouse.active && aimWorld.valid) {
      // Item 13: aim point held in world space (no re-raycast while hull/camera turns)
      turretAngle = Math.atan2(aimWorld.y - sim.player.y, aimWorld.x - sim.player.x);
    } else {
      turretAngle = sim.player.hullAngle;
    }

    const doRoof = roofPressedOnce;
    roofPressedOnce = false;

    const prevX = sim.player.x;
    const prevY = sim.player.y;
    sim.step(dt, {
      throttle,
      turn,
      turretAngle,
      fire: mouse.down || keys.KeyJ || touchInput.aimActive || touchInput.fireBtn || (gp ? gp.fire : false),
      boost: keys.Space || touchInput.boost || (gp ? gp.boost : false),
      toggleRoof: doRoof,
    });
    // Carry the aim point along with the tank so driving doesn't drag the turret around
    if (aimWorld.valid && sim.player.alive) {
      aimWorld.x += sim.player.x - prevX;
      aimWorld.y += sim.player.y - prevY;
    }

    const followRate = 1 - Math.exp(-7.5 * dt);
    cam.x += (sim.player.x - cam.x) * followRate;
    cam.y += (sim.player.y - cam.y) * followRate;
    let diff = sim.player.hullAngle - cam.angle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    cam.angle += diff * (1 - Math.exp(-5.0 * dt));
  }

  if (sim) {
    render();
    updateHUD();
  }
  requestAnimationFrame(loop);
}

async function boot() {
  if (meta.selectedMap === 'RANDOM') meta.selectedMap = 'URBAN';
  await renderer3d.loadAllModels();
  setTouchMode(mobileMode);
  prepareBriefing(undefined, true);
  requestAnimationFrame(loop);
}

boot();

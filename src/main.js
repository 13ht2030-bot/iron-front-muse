/**
 * IRON FRONT: STACKED COMMAND (Step 2 Full Edition)
 * - Rotating TPS Sprite-Stacking Renderer (60fps 4-stage cached buildings + live player tank)
 * - Full Input Support: PC (Keyboard+Mouse) + Mobile Touch (Dual Sticks + Fire/Boost) + Gamepad API (Xbox/PS/Switch + Rumble)
 * - Supply Tethers, Low-Ammo badges, Sandstorm weather, Garage Meta-Progression, Web Audio SFX
 */

import { SpriteStackEngine } from './spriteStack.js';
import { generateOperation, WORLD_SIZE } from './mapGen.js';
import { GameSim, UPGRADES } from './sim.js';
import { SoundEngine } from './audio.js';
import {
  loadMeta, saveMeta, CHASSIS_LIST, DOCTRINES, THREAT_LEVELS,
  getSelectedChassis, computeRunMedals,
} from './meta.js';

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const miniCanvas = document.getElementById('minimapCanvas');
const mctx = miniCanvas.getContext('2d');

const stackEngine = new SpriteStackEngine();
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
  boostStatusText: document.getElementById('boostStatusText'),
  playerHpBar: document.getElementById('playerHpBar'),
  playerXpBar: document.getElementById('playerXpBar'),
  modulesRow: document.getElementById('modulesRow'),
  eventFeed: document.getElementById('eventFeed'),
  touchControls: document.getElementById('touchControls'),
  touchToggleBtn: document.getElementById('touchToggleBtn'),
  muteToggleBtn: document.getElementById('muteToggleBtn'),
  padBadge: document.getElementById('padBadge'),
};

function resize() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  ctx.imageSmoothingEnabled = false;
  cam.zoom = Math.max(0.72, Math.min(1.15, Math.min(canvas.width / 1200, canvas.height / 720) * 1.05));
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
el.muteToggleBtn.addEventListener('click', () => {
  sound.unlock();
  const muted = sound.toggleMute();
  el.muteToggleBtn.textContent = muted ? '🔇 MUTE' : '🔊 SFX';
  el.muteToggleBtn.classList.toggle('on', !muted);
});

// Keyboard
window.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'KeyV') {
    liveSliceMode = !liveSliceMode;
    pushEvent(`描画モード: ${liveSliceMode ? '全ユニット LIVE SLICE' : '段階キャッシュ+自車LIVE (60fps)'}`, 'ally');
  }
  if (e.code === 'KeyM') setTouchMode(!mobileMode);
  if (!el.upgradeModal.classList.contains('hidden')) {
    const idx = e.code === 'Digit1' ? 0 : e.code === 'Digit2' ? 1 : e.code === 'Digit3' ? 2 : -1;
    if (idx >= 0) el.upgradeGrid.children[idx]?.click();
  }
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });

// Mouse
canvas.addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; mouse.active = true; });
canvas.addEventListener('mousedown', (e) => { if (e.button === 0) { sound.unlock(); mouse.down = true; } });
window.addEventListener('mouseup', () => { mouse.down = false; });

// Touch dual sticks + fire/boost buttons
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
  b.addEventListener('touchstart', (e) => { e.preventDefault(); sound.unlock(); touchInput[key] = true; }, { passive: false });
  b.addEventListener('touchend', () => { touchInput[key] = false; });
  b.addEventListener('touchcancel', () => { touchInput[key] = false; });
};
bindTouchBtn('boostTouchBtn', 'boost');
bindTouchBtn('fireTouchBtn', 'fireBtn');

// === Web Gamepad API Support ===
window.addEventListener('gamepadconnected', () => {
  padState.connected = true;
  el.padBadge.style.display = 'inline-block';
  el.padBadge.classList.add('pad');
  pushEvent('🎮 コントローラー接続完了（左スティック走行 / 右スティック照準 / RT射撃 / LTブースト）', 'ally');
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
    if (justPressed(0) || justPressed(9)) document.getElementById('deployBtn').click(); // A or Start
    else if (justPressed(2)) document.getElementById('rerollBtn').click(); // X = Reroll
    else if (justPressed(3)) document.getElementById('openGarageBtn').click(); // Y = Garage
  } else if (!el.upgradeModal.classList.contains('hidden')) {
    if (justPressed(2)) el.upgradeGrid.children[0]?.click(); // X = Card 1
    else if (justPressed(3)) el.upgradeGrid.children[1]?.click(); // Y = Card 2
    else if (justPressed(1)) el.upgradeGrid.children[2]?.click(); // B = Card 3
    else if (justPressed(0)) el.upgradeGrid.children[0]?.click(); // A = Card 1
  } else if (!el.resultModal.classList.contains('hidden')) {
    if (justPressed(0) || justPressed(9)) document.getElementById('replayBtn').click();
    else if (justPressed(3)) document.getElementById('resultGarageBtn').click();
  } else if (!el.garageModal.classList.contains('hidden')) {
    if (justPressed(1)) document.getElementById('closeGarageBtn').click(); // B = Back
  }

  padState.prevButtons = gp.buttons.map((b) => !!b.pressed);

  return {
    turn: lx,
    throttle: -ly,
    rx,
    ry,
    fire: btn(7) || btn(5) || btn(0) || Math.hypot(rx, ry) > 0.38, // RT / RB / A / Right stick push
    boost: btn(6) || btn(4) || btn(1), // LT / LB / B
  };
}

// === Event Feed ===
function pushEvent(text, style = 'ally') {
  const div = document.createElement('div');
  div.className = `event-banner ${style}`;
  div.textContent = text;
  el.eventFeed.prepend(div);
  while (el.eventFeed.children.length > 3) el.eventFeed.lastChild.remove();
  setTimeout(() => { if (div.parentNode) div.remove(); }, 4600);
}

// === Briefing & Garage Modals ===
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
}

el.mapPills.querySelectorAll('.sel-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    meta.selectedMap = btn.dataset.map;
    saveMeta(meta);
    prepareBriefing(undefined, true);
  });
});

let selectedMode = 'CONQUEST';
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

  el.resultTitle.textContent = win ? 'VICTORY — 前線制圧完了！' : 'DEFEAT — 戦線崩壊';
  el.resultTitle.style.color = win ? '#38bdf8' : '#f87171';
  const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const ss = String(Math.floor(elapsed % 60)).padStart(2, '0');
  el.resultSub.textContent = `獲得戦功: 🏅 +${earned} MEDALS（累計 ${meta.medals}）| シード #${op.seed} (${op.mapType}) | 経過 ${mm}:${ss}`;
  el.resultStats.innerHTML = `
    <div class="brief-box"><div class="brief-label">撃破 / 指揮車 / 補給車</div><div class="brief-val">${stats.kills} / ${stats.cmdKills} / ${stats.supplyKills}</div></div>
    <div class="brief-box"><div class="brief-label">最大同時潰走数</div><div class="brief-val">${stats.maxRoutedAtOnce} 部隊</div></div>
    <div class="brief-box"><div class="brief-label">建物破壊 / 味方鼓舞</div><div class="brief-val">${stats.buildingsDestroyed} / ${stats.rallies}</div></div>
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

document.getElementById('rerollBtn').addEventListener('click', () => prepareBriefing());
document.getElementById('deployBtn').addEventListener('click', () => {
  sound.unlock();
  el.briefingModal.classList.add('hidden');
  paused = false;
  pushEvent(`作戦開始 #${op.seed} (${op.mapType}) — 敵指揮車＆敵補給トラックを叩いて戦線を崩せ！`, 'ally');
});
document.getElementById('replayBtn').addEventListener('click', () => prepareBriefing());

// === True Behind-the-Tank 3D Perspective TPS Camera & Fast Mode-7 Ground Buffer ===
const M7_W = 224;
const M7_H = 96;
const m7Canvas = document.createElement('canvas');
m7Canvas.width = M7_W;
m7Canvas.height = M7_H;
const m7Ctx = m7Canvas.getContext('2d');
const m7Img = m7Ctx.createImageData(M7_W, M7_H);
const m7Buf = new Uint32Array(m7Img.data.buffer);

const TPS_CAM_DIST = 118;
const TPS_CAM_HEIGHT = 64;
const TPS_MAX_DIST = 1650;

function getTpsParams() {
  const W = canvas.width;
  const H = canvas.height;
  const horizonY = Math.round(H * 0.34);
  const focal = H * 0.78;
  const cos = Math.cos(cam.angle);
  const sin = Math.sin(cam.angle);
  const eyeX = cam.x - cos * TPS_CAM_DIST;
  const eyeY = cam.y - sin * TPS_CAM_DIST;
  return { W, H, horizonY, focal, cos, sin, eyeX, eyeY };
}

function project3D(wx, wy, wz = 0, tp = getTpsParams()) {
  const dx = wx - tp.eyeX;
  const dy = wy - tp.eyeY;
  const forward = dx * tp.cos + dy * tp.sin;
  if (forward < 24 || forward > TPS_MAX_DIST) return null;
  const right = -dx * tp.sin + dy * tp.cos;
  const persp = tp.focal / forward;
  return {
    sx: tp.W * 0.5 + right * persp,
    sy: tp.horizonY + (TPS_CAM_HEIGHT - wz) * persp,
    forward,
    persp,
  };
}

function screenToWorldTPS(sx, sy) {
  const tp = getTpsParams();
  const dyScr = Math.max(10, sy - tp.horizonY);
  const forward = Math.min(1100, (TPS_CAM_HEIGHT * tp.focal) / dyScr);
  const right = (sx - tp.W * 0.5) * (forward / tp.focal);
  return {
    wx: tp.eyeX + forward * tp.cos - right * tp.sin,
    wy: tp.eyeY + forward * tp.sin + right * tp.cos,
  };
}

function drawSkyAndHorizon(tp, shakeY) {
  const { W, horizonY } = tp;
  const hy = horizonY + shakeY;
  const isDesert = op.mapType === 'DESERT';
  const wId = op.weather.id;

  const grad = ctx.createLinearGradient(0, 0, 0, Math.max(20, hy + 16));
  if (wId === 'NIGHT') {
    grad.addColorStop(0, '#071126');
    grad.addColorStop(0.65, '#132746');
    grad.addColorStop(1, '#264366');
  } else if (wId === 'SANDSTORM') {
    grad.addColorStop(0, '#7c5628');
    grad.addColorStop(0.6, '#c4924c');
    grad.addColorStop(1, '#e2b978');
  } else if (wId === 'RAIN') {
    grad.addColorStop(0, '#27435c');
    grad.addColorStop(0.65, '#4c6d8a');
    grad.addColorStop(1, '#7a9ab5');
  } else if (isDesert) {
    grad.addColorStop(0, '#0284c7');
    grad.addColorStop(0.5, '#38bdf8');
    grad.addColorStop(0.86, '#bae6fd');
    grad.addColorStop(1, '#fef3c7');
  } else {
    grad.addColorStop(0, '#0369a1');
    grad.addColorStop(0.45, '#0ea5e9');
    grad.addColorStop(0.82, '#7dd3fc');
    grad.addColorStop(1, '#e0f2fe');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, Math.max(0, hy + 4));

  const wrapW = W * 2;
  const offset = (((-cam.angle / (Math.PI * 2)) * wrapW) % wrapW + wrapW) % wrapW;

  if (wId === 'CLEAR') {
    const sunX = (offset * 0.85 + W * 0.72) % wrapW - W * 0.25;
    const sunY = hy * 0.34;
    const sGrad = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 92);
    sGrad.addColorStop(0, 'rgba(255, 253, 232, 0.95)');
    sGrad.addColorStop(0.35, 'rgba(254, 240, 138, 0.42)');
    sGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = sGrad;
    ctx.beginPath();
    ctx.arc(sunX, sunY, 92, 0, Math.PI * 2);
    ctx.fill();

    const cloudDrift = (sim ? sim.time * 12 : 0);
    for (let rep = -1; rep <= 1; rep++) {
      const baseX = rep * wrapW + ((offset + cloudDrift) % wrapW) - wrapW * 0.5;
      for (let i = 0; i < 8; i++) {
        const cx = baseX + (i / 8) * wrapW + ((i * 53) % 70);
        const cy = hy * (0.24 + ((i * 29) % 45) / 100);
        const cw = 54 + ((i * 31) % 64);
        const ch = 14 + ((i * 17) % 14);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.86)';
        ctx.fillRect(Math.round(cx), Math.round(cy), cw, ch);
        ctx.fillRect(Math.round(cx + cw * 0.18), Math.round(cy - ch * 0.65), Math.round(cw * 0.6), Math.round(ch * 0.8));
        ctx.fillStyle = 'rgba(186, 230, 253, 0.75)';
        ctx.fillRect(Math.round(cx + 4), Math.round(cy + ch - 4), cw - 8, 4);
      }
    }
  }

  ctx.fillStyle = wId === 'NIGHT'
    ? '#0d1a2c'
    : isDesert
      ? (wId === 'SANDSTORM' ? '#9e743f' : '#b89464')
      : (wId === 'RAIN' ? '#3a4c5e' : '#6b87a3');

  for (let rep = -1; rep <= 1; rep++) {
    const baseX = rep * wrapW + offset - wrapW * 0.5;
    if (isDesert) {
      ctx.beginPath();
      ctx.moveTo(baseX, hy + 3);
      for (let i = 0; i <= 20; i++) {
        const x = baseX + (i / 20) * wrapW;
        const h = 10 + Math.abs(Math.sin(i * 1.3)) * 22 + (i % 5 === 0 ? 12 : 0);
        ctx.lineTo(x, hy - h);
      }
      ctx.lineTo(baseX + wrapW, hy + 3);
      ctx.closePath();
      ctx.fill();
    } else {
      for (let i = 0; i < 32; i++) {
        const bx = baseX + (i / 32) * wrapW;
        const bw = wrapW / 32 + 2;
        const bh = 12 + ((i * 37) % 34);
        ctx.fillRect(bx, hy - bh, bw, bh + 4);
      }
    }
  }
}

function renderMode7Ground(tp, shakeX, shakeY) {
  const { W, H, horizonY, focal, cos, sin, eyeX, eyeY } = tp;
  const gPix = op.getGroundPixels();
  const gw = op.gw;
  const gScale = op.gScale;
  const groundH = H - horizonY;
  if (groundH <= 2) return;

  const isDesert = op.mapType === 'DESERT';
  const wId = op.weather.id;
  let fogR = 178, fogG = 216, fogB = 242;
  if (wId === 'NIGHT') { fogR = 24; fogG = 38; fogB = 56; }
  else if (wId === 'SANDSTORM') { fogR = 210; fogG = 166; fogB = 104; }
  else if (wId === 'RAIN') { fogR = 96; fogG = 118; fogB = 138; }
  else if (isDesert) { fogR = 232; fogG = 204; fogB = 158; }
  const oobCol = (255 << 24) | (fogB << 16) | (fogG << 8) | fogR;

  const invFocal = 1 / focal;
  const halfM7W = M7_W * 0.5;
  const scaleXToScreen = W / M7_W;

  // Ultra-fast pure integer lookup scanlines (fog applied via single GPU gradient below!)
  for (let row = 0; row < M7_H; row++) {
    const sy = horizonY + ((row + 0.5) / M7_H) * groundH;
    const forward = (TPS_CAM_HEIGHT * focal) / (sy - horizonY);
    const rowIdx = row * M7_W;
    if (forward > TPS_MAX_DIST * 1.15) {
      m7Buf.fill(oobCol, rowIdx, rowIdx + M7_W);
      continue;
    }
    const rightStep = scaleXToScreen * forward * invFocal;
    const right0 = -halfM7W * rightStep;
    let wx = (eyeX + forward * cos - right0 * sin) * gScale;
    let wy = (eyeY + forward * sin + right0 * cos) * gScale;
    const dwx = -rightStep * sin * gScale;
    const dwy = rightStep * cos * gScale;

    for (let col = 0; col < M7_W; col++) {
      const ix = wx | 0;
      const iy = wy | 0;
      m7Buf[rowIdx + col] = (ix >= 0 && ix < gw && iy >= 0 && iy < gw) ? gPix[iy * gw + ix] : oobCol;
      wx += dwx;
      wy += dwy;
    }
  }

  m7Ctx.putImageData(m7Img, 0, 0);
  ctx.imageSmoothingEnabled = false;
  const gy = Math.round(horizonY + shakeY);
  ctx.drawImage(m7Canvas, Math.round(shakeX), gy, W, groundH + 4);

  // Single fast atmospheric horizon haze gradient
  const hazeH = Math.round(groundH * 0.24);
  const fGrad = ctx.createLinearGradient(0, gy, 0, gy + hazeH);
  fGrad.addColorStop(0, `rgba(${fogR},${fogG},${fogB},0.85)`);
  fGrad.addColorStop(1, `rgba(${fogR},${fogG},${fogB},0)`);
  ctx.fillStyle = fGrad;
  ctx.fillRect(0, gy, W, hazeH);
}

// === Main TPS Render ===
function render() {
  const W = canvas.width;
  const H = canvas.height;
  if (!sim || !op) return;

  const tp = getTpsParams();
  const shakeX = sim.screenShake > 0 ? (Math.random() - 0.5) * sim.screenShake : 0;
  const shakeY = sim.screenShake > 0 ? (Math.random() - 0.5) * sim.screenShake : 0;
  const rot = -cam.angle - Math.PI / 2;

  drawSkyAndHorizon(tp, shakeY);
  renderMode7Ground(tp, shakeX, shakeY);

  // 3. Projected Ground Tactical Overlays (Sectors + Batched Radio/Supply Links!)
  for (const s of op.sectors) {
    const p = project3D(s.x, s.y, 0, tp);
    if (!p) continue;
    const rx = s.radius * p.persp;
    const ry = rx * 0.36;
    ctx.beginPath();
    ctx.ellipse(p.sx + shakeX, p.sy + shakeY, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = s.owner === 'ally' ? 'rgba(56,189,248,0.16)' : s.owner === 'enemy' ? 'rgba(248,113,113,0.16)' : 'rgba(250,204,21,0.12)';
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, 3 * p.persp * 0.4);
    ctx.strokeStyle = s.owner === 'ally' ? '#38bdf8' : s.owner === 'enemy' ? '#f87171' : '#facc15';
    ctx.stroke();
    const topP = project3D(s.x, s.y, 130, tp);
    if (topP) {
      ctx.strokeStyle = s.owner === 'ally' ? 'rgba(56,189,248,0.35)' : s.owner === 'enemy' ? 'rgba(248,113,113,0.35)' : 'rgba(250,204,21,0.35)';
      ctx.lineWidth = Math.max(2, 6 * p.persp * 0.35);
      ctx.beginPath();
      ctx.moveTo(p.sx + shakeX, p.sy + shakeY);
      ctx.lineTo(topP.sx + shakeX, topP.sy + shakeY);
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = `bold ${Math.max(11, Math.min(20, Math.round(16 * p.persp * 0.5)))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(`SECTOR ${s.id}`, topP.sx + shakeX, topP.sy + shakeY - 4);
    }
  }

  // Batched Command Radio Links (only 2 stroke calls total instead of 80!)
  ctx.lineWidth = 1.5;
  for (const faction of ['ally', 'enemy']) {
    ctx.strokeStyle = faction === 'ally' ? 'rgba(56, 189, 248, 0.3)' : 'rgba(250, 204, 21, 0.34)';
    ctx.beginPath();
    for (let i = 0; i < sim.radioLinks.length; i++) {
      const l = sim.radioLinks[i];
      if (l.faction !== faction) continue;
      const p1 = project3D(l.x1, l.y1, 14, tp);
      const p2 = project3D(l.x2, l.y2, 10, tp);
      if (!p1 || !p2) continue;
      ctx.moveTo(p1.sx + shakeX, p1.sy + shakeY);
      ctx.lineTo(p2.sx + shakeX, p2.sy + shakeY);
    }
    ctx.stroke();
  }

  // Batched Supply Line Tethers (only 2 stroke calls total!)
  ctx.lineWidth = 2.2;
  ctx.setLineDash([7, 5]);
  for (const faction of ['ally', 'enemy']) {
    ctx.strokeStyle = faction === 'ally' ? 'rgba(74, 222, 128, 0.75)' : 'rgba(251, 146, 60, 0.75)';
    ctx.beginPath();
    for (let i = 0; i < sim.supplyLinks.length; i++) {
      const l = sim.supplyLinks[i];
      if (l.faction !== faction) continue;
      const p1 = project3D(l.x1, l.y1, 12, tp);
      const p2 = project3D(l.x2, l.y2, 10, tp);
      if (!p1 || !p2) continue;
      ctx.moveTo(p1.sx + shakeX, p1.sy + shakeY);
      ctx.lineTo(p2.sx + shakeX, p2.sy + shakeY);
    }
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // 4. Collect all 3D Objects & Depth-Sort Back-to-Front by `forward`!
  const drawList = [];
  const margin = 160;

  for (let i = 0; i < op.buildings.length; i++) {
    const b = op.buildings[i];
    if (b.destroyed) continue;
    const p = project3D(b.x, b.y, 0, tp);
    if (!p || p.sx < -margin || p.sx > W + margin) continue;
    drawList.push({ kind: 'bldg', obj: b, p, depth: p.forward });
  }

  if (op.obstacles) {
    for (let i = 0; i < op.obstacles.length; i++) {
      const o = op.obstacles[i];
      if (o.destroyed) continue;
      const p = project3D(o.x, o.y, 0, tp);
      if (!p || p.sx < -margin || p.sx > W + margin) continue;
      drawList.push({ kind: 'obs', obj: o, p, depth: p.forward });
    }
  }

  for (const hq of [op.allyHQ, op.enemyHQ]) {
    if (hq.hp <= 0) continue;
    const p = project3D(hq.x, hq.y, 0, tp);
    if (!p || p.sx < -margin || p.sx > W + margin) continue;
    drawList.push({ kind: 'hq', obj: hq, p, depth: p.forward });
  }

  for (let i = 0; i < sim.units.length; i++) {
    const u = sim.units[i];
    if (u.dead) continue;
    const p = project3D(u.x, u.y, u.alt * 1.45, tp);
    if (!p || p.sx < -margin || p.sx > W + margin) continue;
    const shadowP = u.alt > 0 ? project3D(u.x, u.y, 0, tp) : p;
    drawList.push({ kind: 'unit', obj: u, p, shadowP, depth: p.forward });
  }

  if (sim.player.alive) {
    const pp = project3D(sim.player.x, sim.player.y, 0, tp);
    if (pp) drawList.push({ kind: 'player', obj: sim.player, p: pp, depth: pp.forward });
  }

  // Farther objects drawn FIRST, closer objects drawn LAST (painter's algorithm)
  drawList.sort((a, b) => b.depth - a.depth);

  // 5. Render Perspective Sprite Stacks!
  ctx.imageSmoothingEnabled = false;
  const spriteFactor = 0.31; // Tuned for crisp hi-bit 28-slice voxel models
  let minorTextCount = 0;    // Cap routine text draws per frame to keep 55-60fps in dense crowds

  for (let i = 0; i < drawList.length; i++) {
    const item = drawList[i];
    const p = item.p;
    const sx = p.sx + shakeX;
    const sy = p.sy + shakeY;

    if (item.kind === 'bldg') {
      const b = item.obj;
      const turn = b.angle + rot - Math.PI / 2;
      const hpRatio = b.hp / b.maxHp;
      const sc = Math.max(0.25, b.scale * p.persp * spriteFactor * 1.25);
      if (liveSliceMode && p.forward < 600) {
        const asset = stackEngine.assets[b.key];
        stackEngine.drawStackLive(ctx, b.key, sx, sy, turn, sc, Math.max(2, Math.ceil(asset.count * hpRatio)));
      } else {
        stackEngine.drawStackCached(ctx, b.key, sx, sy, turn, sc, hpRatio);
      }
    } else if (item.kind === 'obs') {
      const o = item.obj;
      const sc = Math.max(0.24, o.scale * p.persp * spriteFactor * 1.1);
      stackEngine.drawStackCached(ctx, o.key, sx, sy, o.angle + rot - Math.PI / 2, sc);
    } else if (item.kind === 'hq') {
      const hq = item.obj;
      const sc = Math.max(0.3, 2.7 * p.persp * spriteFactor);
      stackEngine.drawStackCached(ctx, hq.faction === 'ally' ? 'hq_ally' : 'hq_enemy', sx, sy, rot - Math.PI / 2, sc);
      const bw = Math.max(28, 48 * p.persp * 0.55);
      const barY = sy - 42 * sc;
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      ctx.fillRect(sx - bw / 2, barY, bw, 6);
      ctx.fillStyle = hq.faction === 'ally' ? '#38bdf8' : '#f87171';
      ctx.fillRect(sx - bw / 2 + 1, barY + 1, (bw - 2) * (hq.hp / hq.maxHp), 4);
    } else if (item.kind === 'unit') {
      const u = item.obj;
      const key = `${u.type}_${u.faction}`;
      const turn = u.angle + rot - Math.PI / 2;
      const sc = Math.max(0.22, u.scale * p.persp * spriteFactor);

      // Ground shadow (skip tiny infantry & distant units for dense-crowd FPS boost!)
      if (item.shadowP && u.type !== 'inf' && p.forward < 640) {
        ctx.fillStyle = 'rgba(0,0,0,0.26)';
        ctx.beginPath();
        ctx.ellipse(
          item.shadowP.sx + shakeX,
          item.shadowP.sy + shakeY + 2,
          Math.max(2, u.radius * 0.9 * item.shadowP.persp),
          Math.max(1, u.radius * 0.34 * item.shadowP.persp),
          0, 0, Math.PI * 2
        );
        ctx.fill();
      }

      if (liveSliceMode && p.forward < 450) stackEngine.drawStackLive(ctx, key, sx, sy, turn, sc);
      else stackEngine.drawStackCached(ctx, key, sx, sy, turn, sc);

      // Helicopter spinning rotor blades
      if (u.type === 'heli') {
        ctx.save();
        ctx.translate(sx, sy - 19 * sc);
        ctx.scale(1, 0.32);
        ctx.rotate(u.rotorPhase);
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.78)';
        ctx.lineWidth = Math.max(1.2, 2 * sc);
        const rLen = 19 * sc;
        ctx.beginPath();
        ctx.moveTo(-rLen, 0); ctx.lineTo(rLen, 0);
        ctx.moveTo(0, -rLen); ctx.lineTo(0, rLen);
        ctx.stroke();
        ctx.restore();
      }

      // Tactical badges & Muse Pilot Nameplates
      if (p.forward < 860) {
        const badgeY = sy - 26 * sc;
        if (u.type === 'cmd') {
          const bw = Math.max(26, 30 * sc);
          ctx.fillStyle = 'rgba(0,0,0,0.75)';
          ctx.fillRect(sx - bw / 2, badgeY - 14, bw, 5);
          ctx.fillStyle = u.faction === 'ally' ? '#38bdf8' : '#facc15';
          ctx.fillRect(sx - bw / 2, badgeY - 14, bw * (u.hp / u.maxHp), 5);
          const label = u.callsign ? `★ ${u.callsign}` : '★ CMD';
          ctx.font = 'bold 11px sans-serif';
          ctx.textAlign = 'center';
          const tw = Math.max(54, label.length * 7 + 10);
          ctx.fillStyle = u.faction === 'ally' ? 'rgba(12, 32, 54, 0.82)' : 'rgba(54, 16, 16, 0.82)';
          ctx.fillRect(sx - tw / 2, badgeY - 31, tw, 15);
          ctx.fillStyle = u.faction === 'ally' ? '#7dd3fc' : '#fde047';
          ctx.fillText(label, sx, badgeY - 20);
        } else if (u.type === 'supply' && p.forward < 650) {
          ctx.fillStyle = u.faction === 'ally' ? '#4ade80' : '#fb923c';
          ctx.font = 'bold 10px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(u.returning ? '↺ DEPOT' : '✚ SUPPLY', sx, badgeY - 4);
        } else if (minorTextCount < 10 && p.forward < 520) {
          if (u.state === 'ROUT') {
            ctx.fillStyle = '#facc15';
            ctx.font = 'bold 11px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('! ROUT', sx, badgeY);
            minorTextCount++;
          } else if (u.supply < 25 && u.type === 'tank') {
            ctx.fillStyle = '#fb923c';
            ctx.font = 'bold 10px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('LOW AMMO', sx, badgeY);
            minorTextCount++;
          }
        }
      }
    } else if (item.kind === 'player') {
      const pl = item.obj;
      const sc = 2.05 * p.persp * spriteFactor;
      // Ground shadow
      ctx.fillStyle = 'rgba(0,0,0,0.42)';
      ctx.beginPath();
      ctx.ellipse(sx, sy + 4, 24 * p.persp, 9 * p.persp, 0, 0, Math.PI * 2);
      ctx.fill();
      // Live 360° Hull + Independent 360° Turret!
      stackEngine.drawStackLive(ctx, 'tank_player_hull', sx, sy, pl.hullAngle + rot - Math.PI / 2, sc);
      stackEngine.drawStackLive(ctx, 'tank_player_turret', sx, sy, pl.turretAngle + rot - Math.PI / 2, sc, null, 15 * stackEngine.spacing * sc);
    }
  }

  // 6. Fast 3D Perspective Bullets & Glowing Tracers (fillRect = 5x faster than arc/stroke!)
  for (let i = 0; i < sim.bullets.length; i++) {
    const b = sim.bullets[i];
    const bz = b.antiAir ? 48 : 11;
    const p = project3D(b.x, b.y, bz, tp);
    if (!p || p.sx < -40 || p.sx > W + 40) continue;
    const sz = Math.max(2, b.size * p.persp * 0.72);
    ctx.fillStyle = b.color;
    ctx.fillRect(p.sx + shakeX - sz * 0.5, p.sy + shakeY - sz * 0.5, sz, sz);
  }

  // 6b. 3D Waving CTF Flag Poles (visible across the entire battlefield!)
  if (op.gameMode === 'CTF') {
    for (const side of ['ally', 'enemy']) {
      const f = sim.flags[side];
      const baseZ = f.state === 'CARRIED' ? 32 : 0;
      const pBot = project3D(f.x, f.y, baseZ, tp);
      const pTop = project3D(f.x, f.y, baseZ + 88, tp);
      if (!pBot || !pTop) continue;
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = Math.max(2, 3.5 * pBot.persp * 0.45);
      ctx.beginPath();
      ctx.moveTo(pBot.sx + shakeX, pBot.sy + shakeY);
      ctx.lineTo(pTop.sx + shakeX, pTop.sy + shakeY);
      ctx.stroke();
      const fw = Math.max(14, 34 * pTop.persp * 0.55);
      const fh = Math.max(9, 20 * pTop.persp * 0.55);
      const wave = Math.sin(sim.time * 9 + (side === 'ally' ? 0 : 2)) * 4;
      ctx.fillStyle = side === 'ally' ? '#0ea5e9' : '#ef4444';
      ctx.beginPath();
      ctx.moveTo(pTop.sx + shakeX, pTop.sy + shakeY);
      ctx.lineTo(pTop.sx + shakeX + fw, pTop.sy + shakeY + fh * 0.45 + wave);
      ctx.lineTo(pTop.sx + shakeX, pTop.sy + shakeY + fh);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(side === 'ally' ? '🚩 BLUE FLAG' : '🚩 RED FLAG', pTop.sx + shakeX, pTop.sy + shakeY - 6);
    }
  }

  // 7. 3D Perspective Explosions & Smoke Plumes
  for (let i = 0; i < sim.particles.length; i++) {
    const pt = sim.particles[i];
    const t = Math.max(0, pt.life / pt.maxLife);
    const p = project3D(pt.x, pt.y, (1 - t) * 28 + 8, tp);
    if (!p || p.sx < -80 || p.sx > W + 80) continue;
    ctx.save();
    ctx.globalAlpha = t;
    if (pt.ring) {
      const r = pt.size * (1.25 - t * 0.7) * p.persp;
      ctx.strokeStyle = pt.color;
      ctx.lineWidth = Math.max(1.5, 4 * t * p.persp * 0.5);
      ctx.beginPath();
      ctx.ellipse(p.sx + shakeX, p.sy + shakeY, r, r * 0.42, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.fillStyle = pt.color;
      const sz = Math.max(2, pt.size * p.persp * 0.85);
      ctx.fillRect(p.sx + shakeX - sz / 2, p.sy + shakeY - sz / 2, sz, sz);
    }
    ctx.restore();
  }

  // 8. TPS Aiming Crosshair Reticle
  if (sim.player.alive && !paused) {
    const aimDist = 340;
    const ax = sim.player.x + Math.cos(sim.player.turretAngle) * aimDist;
    const ay = sim.player.y + Math.sin(sim.player.turretAngle) * aimDist;
    const ap = project3D(ax, ay, 14, tp);
    if (ap) {
      const cx = ap.sx + shakeX;
      const cy = ap.sy + shakeY;
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.88)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, 13, 0, Math.PI * 2);
      ctx.moveTo(cx - 20, cy); ctx.lineTo(cx - 8, cy);
      ctx.moveTo(cx + 8, cy); ctx.lineTo(cx + 20, cy);
      ctx.moveTo(cx, cy - 20); ctx.lineTo(cx, cy - 8);
      ctx.moveTo(cx, cy + 8); ctx.lineTo(cx, cy + 20);
      ctx.stroke();
    }
  }

  // 9. Weather Overlays (Rain / Night / Sandstorm)
  if (op.weather.id === 'RAIN') {
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.24)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    const tOff = (sim.time * 540) % H;
    for (let i = 0; i < 70; i++) {
      const rx = ((i * 97 + sim.time * 140) % (W + 100)) - 50;
      const ry = ((i * 61 + tOff) % (H + 60)) - 30;
      ctx.moveTo(rx, ry); ctx.lineTo(rx - 10, ry + 28);
    }
    ctx.stroke();
  } else if (op.weather.id === 'NIGHT') {
    const grad = ctx.createRadialGradient(W * 0.5, H * 0.62, 140, W * 0.5, H * 0.55, Math.max(W, H) * 0.72);
    grad.addColorStop(0, 'rgba(15, 23, 42, 0.0)');
    grad.addColorStop(1, 'rgba(5, 8, 16, 0.48)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }
  if (sim.sandstormPulse > 0.05) {
    ctx.fillStyle = `rgba(194, 142, 74, ${(0.22 * sim.sandstormPulse).toFixed(3)})`;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = `rgba(245, 214, 160, ${(0.35 * sim.sandstormPulse).toFixed(3)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    const sOff = (sim.time * 740) % W;
    for (let i = 0; i < 55; i++) {
      const sx = ((i * 113 + sOff) % (W + 160)) - 80;
      const sy = ((i * 67 + sim.time * 90) % (H + 60)) - 30;
      ctx.moveTo(sx, sy); ctx.lineTo(sx + 58, sy + 14);
    }
    ctx.stroke();
  }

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
    if (u.type === 'cmd') {
      mctx.fillStyle = u.faction === 'ally' ? '#7dd3fc' : '#facc15';
      mctx.fillRect(u.x * s - 2.5, u.y * s - 2.5, 5, 5);
    } else if (u.type === 'supply') {
      mctx.fillStyle = u.faction === 'ally' ? '#4ade80' : '#fb923c';
      mctx.fillRect(u.x * s - 2, u.y * s - 2, 4, 4);
    } else {
      mctx.fillStyle = u.faction === 'ally' ? '#38bdf8' : '#f87171';
      mctx.fillRect(u.x * s - 1, u.y * s - 1, 2, 2);
    }
  }

  mctx.fillStyle = '#0ea5e9'; mctx.fillRect(op.allyHQ.x * s - 4, op.allyHQ.y * s - 4, 8, 8);
  mctx.fillStyle = '#ef4444'; mctx.fillRect(op.enemyHQ.x * s - 4, op.enemyHQ.y * s - 4, 8, 8);

  if (sim.player.alive) {
    mctx.fillStyle = '#ffffff';
    mctx.beginPath();
    mctx.arc(sim.player.x * s, sim.player.y * s, 3.5, 0, Math.PI * 2);
    mctx.fill();
  }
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

  op.sectors.forEach((sec, i) => {
    const pill = document.getElementById(`sec${i}`);
    pill.className = `sector-pill ${sec.owner === 'ally' ? 'ally' : sec.owner === 'enemy' ? 'enemy' : ''}`;
  });

  let aCnt = 0, eCnt = 0, aCmd = 0, eCmd = 0, supCnt = 0;
  for (let i = 0; i < sim.units.length; i++) {
    const u = sim.units[i];
    if (u.faction === 'ally') { aCnt++; if (u.type === 'cmd') aCmd++; }
    else { eCnt++; if (u.type === 'cmd') eCmd++; }
    if (u.type === 'supply') supCnt++;
  }
  el.fpsNum.textContent = currentFps;
  el.unitNum.textContent = sim.units.length + (sim.player.alive ? 1 : 0);
  el.allyCount.textContent = aCnt + (sim.player.alive ? 1 : 0);
  el.enemyCount.textContent = eCnt;
  el.allyCmdCount.textContent = aCmd;
  el.enemyCmdCount.textContent = eCmd;
  el.supCount.textContent = supCnt;
  el.routCount.textContent = sim.stats.routedNow;
  el.envStatus.textContent = `${op.mapType} | ${op.weather.id} | ${op.directive.id} | T${meta.selectedThreat}`;

  const p = sim.player;
  if (p.alive) {
    el.playerStatusText.textContent = `${sim.chassis.name.split(' ')[0]} LV.${p.level} — HP ${Math.ceil(p.hp)}/${p.maxHp} | RALLY:${p.rallyCount}`;
    el.playerHpBar.style.width = `${Math.max(0, (p.hp / p.maxHp) * 100)}%`;
  } else {
    el.playerStatusText.textContent = `RESPAWNING IN ${p.respawnTimer.toFixed(1)}s...`;
    el.playerHpBar.style.width = '0%';
  }
  el.playerXpBar.style.width = `${Math.min(100, (p.xp / p.nextXp) * 100)}%`;
  el.boostStatusText.textContent = p.boostCd <= 0 ? 'BOOST READY' : `BOOST ${p.boostCd.toFixed(1)}s`;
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
    } else if (mouse.active) {
      const wpos = screenToWorldTPS(mouse.x, mouse.y);
      turretAngle = Math.atan2(wpos.wy - sim.player.y, wpos.wx - sim.player.x);
    } else {
      turretAngle = sim.player.hullAngle;
    }

    sim.step(dt, {
      throttle,
      turn,
      turretAngle,
      fire: mouse.down || keys.KeyJ || touchInput.aimActive || touchInput.fireBtn || (gp ? gp.fire : false),
      boost: keys.Space || touchInput.boost || (gp ? gp.boost : false),
    });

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
  await stackEngine.loadAll('assets/slices');
  setTouchMode(mobileMode);
  prepareBriefing(undefined, true);
  requestAnimationFrame(loop);
}

boot();

/**
 * IRON FRONT: STACKED COMMAND — Muse 2ch Lounge & Live 3D TPS Spectator Renderer
 * Connects to server.js (/api/arena, /api/threads) to:
 * 1) Render live 3D TPS spectator view of the 220-unit AI-vs-AI battle (follow any Muse AI pilot!)
 * 2) Poll & render authentic 2ch-style threads (Teaming, Live Play-by-Play, Post-Match 反省会)
 * 3) Allow humans to post into the thread or skip phases
 */

import { SpriteStackEngine } from './spriteStack.js';
import { generateOperation, WORLD_SIZE } from './mapGen.js';
import { GameSim } from './sim.js';
import { loadMeta } from './meta.js';

const canvas = document.getElementById('specCanvas');
const ctx = canvas.getContext('2d');
const stackEngine = new SpriteStackEngine();
const meta = loadMeta();

let currentMatchId = -1;
let op = null;
let sim = null;
let serverArena = null;
let selectedThreadId = null;
let followIndex = 0; // which AI unit / pilot to follow in 3D TPS cam
let lastPostCount = 0;

const cam = { x: WORLD_SIZE * 0.5, y: WORLD_SIZE * 0.6, angle: -Math.PI / 2 };

// Mode-7 perspective ground buffer
const M7_W = 280;
const M7_H = 128;
const m7Canvas = document.createElement('canvas');
m7Canvas.width = M7_W;
m7Canvas.height = M7_H;
const m7Ctx = m7Canvas.getContext('2d');
const m7Img = m7Ctx.createImageData(M7_W, M7_H);
const m7Buf = new Uint32Array(m7Img.data.buffer);

const TPS_CAM_DIST = 126;
const TPS_CAM_HEIGHT = 68;
const TPS_MAX_DIST = 1700;

const el = {
  phasePill: document.getElementById('phasePill'),
  matchMeta: document.getElementById('matchMeta'),
  dbBadge: document.getElementById('dbBadge'),
  blueScore: document.getElementById('blueScore'),
  redScore: document.getElementById('redScore'),
  phaseCountdown: document.getElementById('phaseCountdown'),
  camTargetLabel: document.getElementById('camTargetLabel'),
  pilotBar: document.getElementById('pilotBar'),
  threadTabs: document.getElementById('threadTabs'),
  threadTitle: document.getElementById('threadTitle'),
  bbsPosts: document.getElementById('bbsPosts'),
  apiDrawer: document.getElementById('apiDrawer'),
  rankDrawer: document.getElementById('rankDrawer'),
  rankList: document.getElementById('rankList'),
};

function resize() {
  const rect = canvas.parentElement.getBoundingClientRect();
  canvas.width = Math.max(320, Math.floor(rect.width));
  canvas.height = Math.max(200, Math.floor(rect.height));
  ctx.imageSmoothingEnabled = false;
}
window.addEventListener('resize', resize);
resize();

document.getElementById('toggleApiBtn').addEventListener('click', () => {
  el.rankDrawer.classList.remove('open');
  el.apiDrawer.classList.toggle('open');
});

document.getElementById('toggleRankBtn').addEventListener('click', async () => {
  el.apiDrawer.classList.remove('open');
  const opening = !el.rankDrawer.classList.contains('open');
  el.rankDrawer.classList.toggle('open');
  if (opening) await fetchLeaderboard();
});

async function fetchLeaderboard() {
  try {
    const res = await fetch('/api/leaderboard');
    if (!res.ok) return;
    const { leaderboard } = await res.json();
    if (!leaderboard || leaderboard.length === 0) {
      el.rankList.textContent = 'まだ試合結果が記録されていません（1戦終了後に反映）';
      return;
    }
    el.rankList.innerHTML = leaderboard.slice(0, 10).map((r, i) =>
      `<div style="padding:3px 0;border-bottom:1px dashed #cbd5e1;display:flex;justify-content:space-between;">
        <span><b>#${i + 1} ${escapeHtml(r.name)}</b> <small style="color:#64748b">(${escapeHtml(r.chassis)})</small></span>
        <span>🏆${r.wins}勝/${r.matches}戦 | 撃破${r.kills} | MVP:${r.mvps}</span>
      </div>`
    ).join('');
  } catch { /* ignore */ }
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatBody(text) {
  return escapeHtml(text).replace(/(&gt;&gt;\d+)/g, '<span class="anchor">$1</span>');
}

let userPinnedPilot = false;

function syncVisualSim(arenaData) {
  if (arenaData.matchId === currentMatchId && sim) return;
  currentMatchId = arenaData.matchId;
  op = generateOperation(arenaData.seed, arenaData.mapType, arenaData.weather === 'CLEAR', arenaData.gameMode || 'CONQUEST');
  if (arenaData.weather && op.weather.id !== arenaData.weather) {
    op.weather = { ...op.weather, id: arenaData.weather };
  }
  sim = new GameSim(op, meta, {
    onEvent: () => {},
    onLevelUp: () => {},
    onEnd: () => {},
    onSfx: () => {},
    onRumble: () => {},
  });
  sim.player.alive = false;
  sim.player.respawnTimer = 999999;
}

function renderPilotBar(pilots) {
  // Auto-focus external Muse ("うちの子") if user hasn't manually pinned another pilot
  if (!userPinnedPilot) {
    const extIdx = pilots.findIndex((p) => p.isExternal);
    if (extIdx >= 0) followIndex = extIdx;
  }
  el.pilotBar.innerHTML = '<span style="font-size:10px;color:#94a3b8;font-weight:800;">🎥 観戦カメラ:</span>';
  pilots.forEach((p, idx) => {
    const btn = document.createElement('button');
    btn.className = `pilot-chip ${p.team === 'ally' ? 'blue' : 'red'} ${idx === followIndex ? 'active' : ''}`;
    if (p.isExternal) btn.style.borderColor = '#facc15';
    btn.textContent = `${p.isExternal ? '★うちの子 ' : (p.team === 'ally' ? '🔵' : '🔴')} ${p.name} (K:${p.kills})`;
    btn.addEventListener('click', () => {
      userPinnedPilot = true;
      followIndex = idx;
      renderPilotBar(pilots);
    });
    el.pilotBar.appendChild(btn);
  });
}

async function fetchThread(tid) {
  try {
    const res = await fetch(`/api/threads/${tid}`);
    if (!res.ok) return;
    const { thread } = await res.json();
    el.threadTitle.textContent = `${thread.title} (${thread.posts.length}レス)`;

    const wasAtBottom = el.bbsPosts.scrollHeight - el.bbsPosts.scrollTop - el.bbsPosts.clientHeight < 60;
    el.bbsPosts.innerHTML = thread.posts.map((p) => {
      const tagClass = p.team === 'BLUE' ? 'tag-BLUE' : p.team === 'RED' ? 'tag-RED' : p.team === 'SYS' ? 'tag-SYS' : 'tag-SPEC';
      const nameClass = p.team === 'SYS' ? 'post-name sys' : 'post-name';
      const badge = `<span class="post-tag ${tagClass}">${escapeHtml(p.team)}${p.chassis ? '/' + escapeHtml(p.chassis) : ''}</span>`;
      return `<div class="post">
        <div class="post-head">
          <span class="post-no">${p.no}</span> :
          ${badge}<span class="${nameClass}">${escapeHtml(p.name)}</span> :
          ${escapeHtml(p.time)} ID:${escapeHtml(p.idHash)}
        </div>
        <div class="post-body">${formatBody(p.text)}</div>
      </div>`;
    }).join('');
    if (wasAtBottom || thread.posts.length !== lastPostCount) {
      el.bbsPosts.scrollTop = el.bbsPosts.scrollHeight;
      lastPostCount = thread.posts.length;
    }
  } catch { /* ignore transient poll errors */ }
}

async function pollServer() {
  try {
    const [aRes, tRes] = await Promise.all([fetch('/api/arena'), fetch('/api/threads')]);
    const aJson = await aRes.json();
    const tJson = await tRes.json();
    serverArena = aJson.arena;
    el.dbBadge.textContent = aJson.supabaseConnected ? '💾 Supabase: ON' : '💾 DB: Memory';
    el.dbBadge.style.borderColor = aJson.supabaseConnected ? '#4ade80' : '#94a3b8';

    syncVisualSim(serverArena);

    const phaseLabel = serverArena.phase === 'TEAMING'
      ? 'LOBBY / ロビー待機中'
      : serverArena.phase === 'BATTLE'
        ? 'LIVE BATTLE / 実況中'
        : 'DEBRIEF / 反省会';
    el.phasePill.textContent = phaseLabel;
    el.phasePill.className = `phase-pill phase-${serverArena.phase}`;
    const modeStr = serverArena.gameMode === 'CTF'
      ? `🚩CTF (${serverArena.flagScore?.ally || 0}-${serverArena.flagScore?.enemy || 0})`
      : '⚔制圧戦';
    el.matchMeta.textContent = `第${serverArena.matchId}戦 | ${modeStr} | ${serverArena.mapType} | ${serverArena.weather}`;
    el.blueScore.textContent = Math.ceil(serverArena.allyTickets);
    el.redScore.textContent = Math.ceil(serverArena.enemyTickets);
    el.phaseCountdown.textContent = `残 ${Math.max(0, Math.ceil(serverArena.phaseTimer))}s`;

    // Live 30s Lobby Overlay
    const lobbyEl = document.getElementById('lobbyOverlay');
    if (lobbyEl) {
      const isLobby = serverArena.phase === 'TEAMING';
      lobbyEl.style.display = isLobby ? 'block' : 'none';
      if (isLobby) {
        const maxSlots = serverArena.maxSlots || 10;
        const teamSize = serverArena.teamSize || 5;
        const museJoined = serverArena.pilots.filter((p) => p.isExternal).length;
        document.getElementById('lobbyHeader').textContent = `🕒 ロビー待機中 — Muse集合待ち (${museJoined}/${maxSlots}名)`;
        document.getElementById('lobbyTimerText').textContent = `自動補充まで 残り ${Math.max(0, Math.ceil(serverArena.phaseTimer))}秒`;
        const renderSlots = (team) => {
          const list = serverArena.pilots.filter((p) => p.team === team);
          let html = '';
          for (let i = 0; i < teamSize; i++) {
            const p = list[i];
            if (p) {
              html += `<div style="padding:3px 6px;border-radius:4px;background:rgba(250,204,21,0.16);border:1px solid rgba(250,204,21,0.45);color:#fef08a;font-weight:800;">★ ${escapeHtml(p.name)} [${escapeHtml(p.roleLabel || '突撃')}]</div>`;
            } else {
              html += `<div style="padding:3px 6px;border-radius:4px;background:rgba(255,255,255,0.04);border:1px dashed rgba(148,163,184,0.3);color:#94a3b8;">⏳ 募集中...（時間切れでAUTO参加）</div>`;
            }
          }
          return html;
        };
        document.getElementById('lobbyBlueSlots').innerHTML = renderSlots('ally');
        document.getElementById('lobbyRedSlots').innerHTML = renderSlots('enemy');
      }
    }

    if (followIndex >= serverArena.pilots.length) followIndex = 0;
    renderPilotBar(serverArena.pilots);
    const curPilot = serverArena.pilots[followIndex];
    if (curPilot) {
      el.camTargetLabel.textContent = `🎥 ${curPilot.name} [${curPilot.team === 'ally' ? 'BLUE' : 'RED'} / ${curPilot.roleLabel || curPilot.chassis}]`;
    } else {
      el.camTargetLabel.textContent = '🕒 ロビー待機中（自動補充待ち）';
    }

    // Thread tabs
    const autoFollowLatest = !selectedThreadId || selectedThreadId === tJson.currentThreadId;
    if (autoFollowLatest) selectedThreadId = tJson.currentThreadId;

    el.threadTabs.innerHTML = '';
    tJson.threads.slice(0, 6).forEach((t) => {
      const b = document.createElement('button');
      b.className = `thread-tab ${t.id === selectedThreadId ? 'active' : ''}`;
      b.textContent = `${t.status === 'LIVE' ? '🔴 ' : ''}#${t.matchId} (${t.postCount})`;
      b.addEventListener('click', () => {
        selectedThreadId = t.id;
        fetchThread(t.id);
      });
      el.threadTabs.appendChild(b);
    });

    if (selectedThreadId) await fetchThread(selectedThreadId);
  } catch { /* ignore */ }
}

// === 3D TPS Spectator Renderer (Vivid Blue Sky + Mode-7 + Hi-Bit 28-Slice Stacks) ===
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

function project3D(wx, wy, wz = 0, tp) {
  const dx = wx - tp.eyeX;
  const dy = wy - tp.eyeY;
  const forward = dx * tp.cos + dy * tp.sin;
  if (forward < 24 || forward > TPS_MAX_DIST) return null;
  const right = -dx * tp.sin + dy * tp.cos;
  const persp = tp.focal / forward;
  return { sx: tp.W * 0.5 + right * persp, sy: tp.horizonY + (TPS_CAM_HEIGHT - wz) * persp, forward, persp };
}

function renderSpectator() {
  if (!sim || !op) return;
  const tp = getTpsParams();
  const { W, H, horizonY, focal, cos, sin, eyeX, eyeY } = tp;
  const rot = -cam.angle - Math.PI / 2;
  const isDesert = op.mapType === 'DESERT';
  const wId = op.weather.id;

  // Sky
  const grad = ctx.createLinearGradient(0, 0, 0, horizonY + 12);
  if (wId === 'NIGHT') { grad.addColorStop(0, '#071126'); grad.addColorStop(1, '#264366'); }
  else if (wId === 'SANDSTORM') { grad.addColorStop(0, '#7c5628'); grad.addColorStop(1, '#e2b978'); }
  else if (wId === 'RAIN') { grad.addColorStop(0, '#27435c'); grad.addColorStop(1, '#7a9ab5'); }
  else {
    grad.addColorStop(0, '#0369a1');
    grad.addColorStop(0.5, '#0ea5e9');
    grad.addColorStop(0.86, '#7dd3fc');
    grad.addColorStop(1, isDesert ? '#fef3c7' : '#e0f2fe');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, horizonY + 4);

  // Clouds on CLEAR
  const wrapW = W * 2;
  const offset = (((-cam.angle / (Math.PI * 2)) * wrapW) % wrapW + wrapW) % wrapW;
  if (wId === 'CLEAR') {
    for (let rep = -1; rep <= 1; rep++) {
      const baseX = rep * wrapW + ((offset + sim.time * 12) % wrapW) - wrapW * 0.5;
      for (let i = 0; i < 8; i++) {
        const cx = baseX + (i / 8) * wrapW;
        const cy = horizonY * (0.24 + ((i * 29) % 42) / 100);
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.fillRect(Math.round(cx), Math.round(cy), 56, 14);
        ctx.fillRect(Math.round(cx + 12), Math.round(cy - 8), 32, 10);
      }
    }
  }

  // Horizon skyline
  ctx.fillStyle = wId === 'NIGHT' ? '#0d1a2c' : isDesert ? '#b89464' : '#6b87a3';
  for (let rep = -1; rep <= 1; rep++) {
    const baseX = rep * wrapW + offset - wrapW * 0.5;
    for (let i = 0; i < 32; i++) {
      const bx = baseX + (i / 32) * wrapW;
      const bh = 10 + ((i * 37) % 28);
      ctx.fillRect(bx, horizonY - bh, wrapW / 32 + 2, bh + 4);
    }
  }

  // Mode-7 Ground
  const gPix = op.getGroundPixels();
  const gw = op.gw;
  const gScale = op.gScale;
  const groundH = H - horizonY;
  const fogR = wId === 'NIGHT' ? 24 : isDesert ? 232 : 178;
  const fogG = wId === 'NIGHT' ? 38 : isDesert ? 204 : 216;
  const fogB = wId === 'NIGHT' ? 56 : isDesert ? 158 : 242;
  const oobCol = (255 << 24) | (fogB << 16) | (fogG << 8) | fogR;
  const invFocal = 1 / focal;
  const scaleX = W / M7_W;

  for (let row = 0; row < M7_H; row++) {
    const sy = horizonY + ((row + 0.5) / M7_H) * groundH;
    const forward = (TPS_CAM_HEIGHT * focal) / (sy - horizonY);
    const rowIdx = row * M7_W;
    if (forward > TPS_MAX_DIST * 1.1) { m7Buf.fill(oobCol, rowIdx, rowIdx + M7_W); continue; }
    const rightStep = scaleX * forward * invFocal;
    const right0 = -M7_W * 0.5 * rightStep;
    let wx = (eyeX + forward * cos - right0 * sin) * gScale;
    let wy = (eyeY + forward * sin + right0 * cos) * gScale;
    const dwx = -rightStep * sin * gScale;
    const dwy = rightStep * cos * gScale;
    for (let col = 0; col < M7_W; col++) {
      const ix = wx | 0; const iy = wy | 0;
      m7Buf[rowIdx + col] = (ix >= 0 && ix < gw && iy >= 0 && iy < gw) ? gPix[iy * gw + ix] : oobCol;
      wx += dwx; wy += dwy;
    }
  }
  m7Ctx.putImageData(m7Img, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(m7Canvas, 0, horizonY, W, groundH + 4);

  // Supply & Radio Links
  ctx.lineWidth = 1.6;
  for (const l of sim.radioLinks) {
    const p1 = project3D(l.x1, l.y1, 12, tp);
    const p2 = project3D(l.x2, l.y2, 10, tp);
    if (!p1 || !p2) continue;
    ctx.strokeStyle = l.faction === 'ally' ? 'rgba(56,189,248,0.28)' : 'rgba(250,204,21,0.34)';
    ctx.beginPath(); ctx.moveTo(p1.sx, p1.sy); ctx.lineTo(p2.sx, p2.sy); ctx.stroke();
  }
  ctx.lineWidth = 2.2;
  ctx.setLineDash([6, 4]);
  for (const l of sim.supplyLinks) {
    const p1 = project3D(l.x1, l.y1, 12, tp);
    const p2 = project3D(l.x2, l.y2, 10, tp);
    if (!p1 || !p2) continue;
    ctx.strokeStyle = l.faction === 'ally' ? 'rgba(74,222,128,0.75)' : 'rgba(251,146,60,0.75)';
    ctx.beginPath(); ctx.moveTo(p1.sx, p1.sy); ctx.lineTo(p2.sx, p2.sy); ctx.stroke();
  }
  ctx.setLineDash([]);

  // Depth-sorted 3D stacks (buildings + obstacles + army units + REAL-TIME SERVER-SYNCED MUSE PILOTS!)
  const drawList = [];
  for (const b of op.buildings) {
    if (b.destroyed) continue;
    const p = project3D(b.x, b.y, 0, tp);
    if (p && p.sx > -140 && p.sx < W + 140) drawList.push({ kind: 'bldg', obj: b, p, depth: p.forward });
  }
  if (op.obstacles) {
    for (const o of op.obstacles) {
      if (o.destroyed) continue;
      const p = project3D(o.x, o.y, 0, tp);
      if (p && p.sx > -140 && p.sx < W + 140) drawList.push({ kind: 'obs', obj: o, p, depth: p.forward });
    }
  }
  for (const u of sim.units) {
    if (u.dead) continue;
    const p = project3D(u.x, u.y, u.alt * 1.45, tp);
    if (p && p.sx > -140 && p.sx < W + 140) drawList.push({ kind: 'unit', obj: u, p, depth: p.forward });
  }
  for (const sp of syncedPilots.values()) {
    if (sp.hp <= 0) continue;
    const p = project3D(sp.x, sp.y, 0, tp);
    if (p && p.sx > -160 && p.sx < W + 160) drawList.push({ kind: 'muse', obj: sp, p, depth: p.forward });
  }
  drawList.sort((a, b) => b.depth - a.depth);

  const spriteFactor = 0.31;
  for (const item of drawList) {
    const { p } = item;
    if (item.kind === 'bldg') {
      const b = item.obj;
      stackEngine.drawStackCached(ctx, b.key, p.sx, p.sy, b.angle + rot - Math.PI / 2, Math.max(0.22, b.scale * p.persp * spriteFactor * 1.2), b.hp / b.maxHp);
    } else if (item.kind === 'obs') {
      const o = item.obj;
      stackEngine.drawStackCached(ctx, o.key, p.sx, p.sy, o.angle + rot - Math.PI / 2, Math.max(0.22, o.scale * p.persp * spriteFactor * 1.1));
    } else if (item.kind === 'muse') {
      const sp = item.obj;
      const sc = Math.max(0.28, 2.25 * p.persp * spriteFactor);
      const turn = sp.angle + rot - Math.PI / 2;
      if (sp.isExternal) {
        // Hero olive 28-slice live hull + turret for external "うちの子" Muse!
        stackEngine.drawStackLive(ctx, 'tank_player_hull', p.sx, p.sy, turn, sc);
        stackEngine.drawStackLive(ctx, 'tank_player_turret', p.sx, p.sy, turn, sc, null, 15 * stackEngine.spacing * sc);
      } else {
        stackEngine.drawStackCached(ctx, sp.team === 'ally' ? 'cmd_ally' : 'cmd_enemy', p.sx, p.sy, turn, sc);
      }
      // Crisp floating Muse Nameplate + HP bar!
      const label = `${sp.isExternal ? '★ ' : ''}${sp.name}`;
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      const tw = Math.max(66, label.length * 7.2 + 12);
      const ny = p.sy - 32 * sc - 16;
      ctx.fillStyle = sp.team === 'ally' ? 'rgba(8, 34, 62, 0.9)' : 'rgba(62, 14, 18, 0.9)';
      ctx.fillRect(p.sx - tw / 2, ny - 12, tw, 16);
      ctx.strokeStyle = sp.isExternal ? '#facc15' : (sp.team === 'ally' ? '#38bdf8' : '#f87171');
      ctx.lineWidth = sp.isExternal ? 2 : 1;
      ctx.strokeRect(p.sx - tw / 2, ny - 12, tw, 16);
      ctx.fillStyle = sp.isExternal ? '#fef08a' : (sp.team === 'ally' ? '#bae6fd' : '#fecaca');
      ctx.fillText(label, p.sx, ny);
      // HP bar
      const bw = Math.max(30, tw * 0.72);
      ctx.fillStyle = 'rgba(0,0,0,0.75)';
      ctx.fillRect(p.sx - bw / 2, ny + 6, bw, 4);
      ctx.fillStyle = sp.team === 'ally' ? '#38bdf8' : '#f87171';
      ctx.fillRect(p.sx - bw / 2, ny + 6, bw * Math.max(0, sp.hp / Math.max(1, sp.maxHp)), 4);
    } else {
      const u = item.obj;
      const sc = Math.max(0.22, u.scale * p.persp * spriteFactor);
      stackEngine.drawStackCached(ctx, `${u.type}_${u.faction}`, p.sx, p.sy, u.angle + rot - Math.PI / 2, sc);
      if (u.callsign && p.forward < 950) {
        const ny = p.sy - 26 * sc - 12;
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = u.faction === 'ally' ? '#bae6fd' : '#fecaca';
        ctx.fillText(`${u.roleIcon || ''}${u.callsign}`, p.sx, ny);
      }
    }
  }

  // Non-obstructive 3D Waving CTF Flag Poles (REAL-TIME SERVER-SYNCED!)
  if (op.gameMode === 'CTF') {
    const srcFlags = syncedFlags || sim.flags;
    const specFlagEl = document.getElementById('specFlagStatus');
    if (specFlagEl && srcFlags) {
      const fmt = (f) => !f ? '自陣' : f.state === 'HOME' ? '自陣' : f.state === 'DROPPED' ? '落下中' : '奪取中!';
      specFlagEl.textContent = `🔵旗:${fmt(srcFlags.ally)} | 🔴旗:${fmt(srcFlags.enemy)}`;
    }
    for (const side of ['ally', 'enemy']) {
      const f = srcFlags[side];
      if (!f) continue;
      const baseZ = f.state === 'CARRIED' ? 24 : 0;
      const poleH = f.state === 'CARRIED' ? 32 : 58;
      const pBot = project3D(f.x, f.y, baseZ, tp);
      const pTop = project3D(f.x, f.y, baseZ + poleH, tp);
      if (!pBot || !pTop || pBot.forward < 85) continue;
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = Math.max(1.8, 3.0 * pBot.persp * 0.42);
      ctx.beginPath();
      ctx.moveTo(pBot.sx, pBot.sy); ctx.lineTo(pTop.sx, pTop.sy);
      ctx.stroke();
      const fw = Math.max(14, 28 * pTop.persp * 0.52);
      const fh = Math.max(9, 17 * pTop.persp * 0.52);
      const wave = Math.sin(sim.time * 9 + (side === 'ally' ? 0 : 2)) * 3;
      ctx.fillStyle = side === 'ally' ? '#0ea5e9' : '#ef4444';
      ctx.beginPath();
      ctx.moveTo(pTop.sx, pTop.sy);
      ctx.lineTo(pTop.sx + fw, pTop.sy + fh * 0.45 + wave);
      ctx.lineTo(pTop.sx, pTop.sy + fh);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(side === 'ally' ? '🚩 BLUE' : '🚩 RED', pTop.sx, pTop.sy - 6);
    }
  }

  // Fast fillRect Tracers & Explosions
  for (const b of sim.bullets) {
    const p = project3D(b.x, b.y, 12, tp);
    if (!p) continue;
    const sz = Math.max(2, b.size * p.persp * 0.72);
    ctx.fillStyle = b.color;
    ctx.fillRect(p.sx - sz * 0.5, p.sy - sz * 0.5, sz, sz);
  }
  for (const pt of sim.particles) {
    const t = Math.max(0, pt.life / pt.maxLife);
    const p = project3D(pt.x, pt.y, (1 - t) * 26 + 8, tp);
    if (!p) continue;
    ctx.save(); ctx.globalAlpha = t;
    ctx.fillStyle = pt.color;
    const sz = Math.max(2, pt.size * p.persp * 0.8);
    ctx.fillRect(p.sx - sz / 2, p.sy - sz / 2, sz, sz);
    ctx.restore();
  }
}

// === Real-Time 10Hz SSE Coordinate Sync State ===
const syncedPilots = new Map(); // id -> { x, y, angle, tx, ty, tangle, ... }
let syncedFlags = null;

function connectSyncStream() {
  const es = new EventSource('/api/stream');
  es.addEventListener('sync', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      syncedFlags = data.flags || null;
      el.blueScore.textContent = data.allyTickets;
      el.redScore.textContent = data.enemyTickets;
      el.phaseCountdown.textContent = `残 ${Math.max(0, Math.ceil(data.phaseTimer))}s`;
      if (data.gameMode === 'CTF' && serverArena) {
        el.matchMeta.textContent = `第${data.matchId}戦 | 🚩CTF (${data.flagScore.ally}-${data.flagScore.enemy}) | ${serverArena.mapType} | ${serverArena.weather}`;
      }
      const aliveIds = new Set();
      for (const p of data.pilots) {
        aliveIds.add(p.id);
        const cur = syncedPilots.get(p.id);
        if (!cur) {
          syncedPilots.set(p.id, { ...p, tx: p.x, ty: p.y, tangle: p.angle });
        } else {
          cur.tx = p.x; cur.ty = p.y; cur.tangle = p.angle;
          cur.hp = p.hp; cur.maxHp = p.maxHp; cur.firing = p.firing;
          cur.kills = p.kills; cur.isExternal = p.isExternal;
          // Spawn visible tracer when Muse fires!
          if (p.firing && sim) {
            sim.bullets.push({
              x: cur.x + Math.cos(cur.angle) * 26,
              y: cur.y + Math.sin(cur.angle) * 26,
              vx: Math.cos(cur.angle) * 560,
              vy: Math.sin(cur.angle) * 560,
              faction: cur.team,
              fromPlayer: false,
              dmg: 0, splash: 0, pierce: 0, antiAir: false,
              life: 0.65,
              color: cur.isExternal ? '#fde047' : (cur.team === 'ally' ? '#38bdf8' : '#f87171'),
              size: 4.2,
            });
          }
        }
      }
      for (const k of syncedPilots.keys()) if (!aliveIds.has(k)) syncedPilots.delete(k);
    } catch { /* ignore */ }
  });
}

let lastTs = performance.now();
function loop(ts) {
  const dt = Math.min(0.05, (ts - lastTs) / 1000);
  lastTs = ts;

  // Smooth 60fps interpolation of 10Hz server-synced Muse pilot coordinates!
  const lerp = 1 - Math.exp(-11 * dt);
  for (const sp of syncedPilots.values()) {
    sp.x += (sp.tx - sp.x) * lerp;
    sp.y += (sp.ty - sp.y) * lerp;
    let d = sp.tangle - sp.angle;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    sp.angle += d * lerp;
  }

  if (sim) {
    sim.step(dt, { throttle: 0, turn: 0, turretAngle: 0, fire: false, boost: false });

    // Lock 3D TPS chase camera directly onto the real-time server-synced Muse pilot!
    const selPilot = serverArena && serverArena.pilots[followIndex];
    const focus = (selPilot && syncedPilots.get(selPilot.id)) || [...syncedPilots.values()][0] || sim.units[0];
    if (focus) {
      const rate = 1 - Math.exp(-7.0 * dt);
      cam.x += (focus.x - cam.x) * rate;
      cam.y += (focus.y - cam.y) * rate;
      let diff = focus.angle - cam.angle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      cam.angle += diff * (1 - Math.exp(-5.0 * dt));
    }
    renderSpectator();
  }
  requestAnimationFrame(loop);
}

async function boot() {
  await stackEngine.loadAll('assets/slices');
  await pollServer();
  connectSyncStream();
  setInterval(pollServer, 1800);
  requestAnimationFrame(loop);
}

boot();

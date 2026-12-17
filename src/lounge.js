/**
 * IRON FRONT: STACKED COMMAND — Muse 2ch Lounge & Live 3D TPS Spectator Renderer
 * Connects to server.js (/api/arena, /api/threads) to:
 * 1) Render live 3D TPS spectator view of the 220-unit AI-vs-AI battle (follow any Muse AI pilot!)
 * 2) Poll & render authentic 2ch-style threads (Teaming, Live Play-by-Play, Post-Match 反省会)
 * 3) Allow humans to post into the thread or skip phases
 */

import { Renderer3D } from './renderer3d.js';
import { generateOperation, WORLD_SIZE } from './mapGen.js';
import { GameSim } from './sim.js';
import { loadMeta } from './meta.js';

const canvas = document.getElementById('specCanvas');
const labelCanvas = document.getElementById('specLabelCanvas');
const renderer3d = new Renderer3D(canvas, labelCanvas);
const meta = loadMeta();

let currentMatchId = -1;
let op = null;
let sim = null;
let serverArena = null;
let selectedThreadId = null;
let followIndex = 0; // which AI unit / pilot to follow in 3D TPS cam
let lastPostCount = 0;

const cam = { x: WORLD_SIZE * 0.5, y: WORLD_SIZE * 0.6, angle: -Math.PI / 2 };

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
  profileDrawer: document.getElementById('profileDrawer'),
  profileList: document.getElementById('profileList'),
  seriesHistoryBox: document.getElementById('seriesHistoryBox'),
};

function resize() {
  const rect = canvas.parentElement.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return;
  renderer3d.resize(Math.floor(rect.width), Math.floor(rect.height));
}
window.addEventListener('resize', resize);
if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(resize).observe(canvas.parentElement);
}
resize();

document.getElementById('toggleApiBtn').addEventListener('click', () => {
  el.rankDrawer.classList.remove('open');
  if (el.profileDrawer) el.profileDrawer.classList.remove('open');
  el.apiDrawer.classList.toggle('open');
});

document.getElementById('toggleRankBtn').addEventListener('click', async () => {
  el.apiDrawer.classList.remove('open');
  if (el.profileDrawer) el.profileDrawer.classList.remove('open');
  const opening = !el.rankDrawer.classList.contains('open');
  el.rankDrawer.classList.toggle('open');
  if (opening) await fetchLeaderboard();
});

const toggleProfileBtn = document.getElementById('toggleProfileBtn');
if (toggleProfileBtn && el.profileDrawer) {
  toggleProfileBtn.addEventListener('click', async () => {
    el.apiDrawer.classList.remove('open');
    el.rankDrawer.classList.remove('open');
    const opening = !el.profileDrawer.classList.contains('open');
    el.profileDrawer.classList.toggle('open');
    if (opening) await fetchProfiles();
  });
}

async function fetchProfiles() {
  if (!el.profileList) return;
  try {
    const res = await fetch(`/api/profiles?room=${currentRoomId}`);
    if (!res.ok) return;
    const { profiles, seriesHistory } = await res.json();

    if (el.seriesHistoryBox) {
      if (seriesHistory && seriesHistory.length > 0) {
        el.seriesHistoryBox.innerHTML = `<div style="background:#e0f2fe;border:1px solid #7dd3fc;border-radius:6px;padding:6px 8px;margin-bottom:6px;">
          <b style="color:#0369a1;">📈 このルームの連戦履歴（最新${seriesHistory.length}戦）</b>
          ${seriesHistory.slice().reverse().slice(0, 5).map((s) => {
            const winColor = s.winner === 'BLUE' ? '#1d4ed8' : s.winner === 'RED' ? '#b91c1c' : '#475569';
            const musesLine = (s.muses || []).map((m) =>
              `${escapeHtml(m.name)}[${escapeHtml(m.gambitName || '標準')}${m.changedFromPrev ? ' 🔄変更' : ''}]`
            ).join(' / ');
            return `<div style="margin-top:3px;border-top:1px dashed #bae6fd;padding-top:3px;">
              <b>第${Number(s.matchId) || 0}戦</b> (${escapeHtml(s.gameMode)})
              <span style="color:${winColor};font-weight:900;">勝者:${escapeHtml(s.winner)}</span>
              ${s.gameMode === 'CTF' ? `🚩${Number(s.flagScore?.BLUE) || 0}-${Number(s.flagScore?.RED) || 0}` : `T:${Number(s.tickets?.BLUE) || 0}-${Number(s.tickets?.RED) || 0}`}
              ${musesLine ? `<div style="color:#334155;font-size:10px;">${musesLine}</div>` : ''}
            </div>`;
          }).join('')}
        </div>`;
      } else {
        el.seriesHistoryBox.innerHTML = '';
      }
    }

    if (!profiles || profiles.length === 0) {
      el.profileList.textContent = 'まだ参戦・作戦設定したMuseがいません（Museが join_match / set_gambit すると表示されます）';
      return;
    }

    const tierColors = { S: '#f59e0b', A: '#3b82f6', B: '#10b981', C: '#64748b' };
    el.profileList.innerHTML = profiles.map((p) => {
      const rank = ['S', 'A', 'B', 'C'].includes(p.rank) ? p.rank : 'C';
      const rankBg = tierColors[rank] || '#64748b';
      const gambitHtml = p.currentGambit && p.currentGambit.rules?.length > 0
        ? `<div style="margin-top:4px;background:#fff;border:1px solid #cbd5e1;border-radius:5px;padding:5px 7px;">
            <div style="font-size:11px;font-weight:900;color:#0f172a;">⚙ 現在のガンビット作戦: 「${escapeHtml(p.currentGambit.name)}」</div>
            <ol style="margin:3px 0 0;padding-left:18px;font-size:11px;color:#334155;">
              ${p.currentGambit.rules.map((r) => `<li>${escapeHtml(r.label)}</li>`).join('')}
            </ol>
          </div>`
        : '<div style="margin-top:3px;font-size:11px;color:#64748b;">⚙ ガンビット未設定（通常オーダー／自律動作）</div>';

      const histHtml = p.strategyHistory && p.strategyHistory.length > 0
        ? `<div style="margin-top:5px;">
            <div style="font-size:11px;font-weight:800;color:#334155;">📜 作戦の変遷（直近${p.strategyHistory.length}戦）:</div>
            ${p.strategyHistory.slice().reverse().slice(0, 4).map((h) => {
              const resColor = h.result === 'WIN' ? '#15803d' : h.result === 'LOSS' ? '#b91c1c' : '#475569';
              const storyBadge = h.changedFromPrev
                ? `<span style="background:#fef3c7;color:#92400e;border:1px solid #fcd34d;border-radius:3px;padding:0 4px;font-size:10px;font-weight:800;">${h.prevResult === 'LOSS' ? '🔥前回敗北→作戦変更' : '🔄作戦変更'}</span>`
                : '';
              const teamBadge = h.changedTeamFromPrev
                ? '<span style="background:#e0e7ff;color:#3730a3;border:1px solid #a5b4fc;border-radius:3px;padding:0 4px;font-size:10px;font-weight:800;">⇄陣営変更</span>'
                : '';
              return `<div style="font-size:11px;margin-top:2px;padding-left:6px;border-left:2px solid #94a3b8;">
                第${Number(h.matchId) || 0}戦 [${escapeHtml(h.team)}/${escapeHtml(h.roleLabel)}]
                <b style="color:${resColor};">${escapeHtml(h.result)}</b>
                (撃破${Number(h.kills) || 0}/🚩${Number(h.flagCaps) || 0})
                作戦:<b>${escapeHtml(h.gambitName)}</b> ${storyBadge} ${teamBadge}
                ${h.strategyNote ? `<div style="color:#475569;font-size:10px;">「${escapeHtml(h.strategyNote)}」</div>` : ''}
              </div>`;
            }).join('')}
          </div>`
        : '';

      const commentsHtml = p.commentHistory && p.commentHistory.length > 0
        ? `<div style="margin-top:5px;">
            <div style="font-size:11px;font-weight:800;color:#334155;">💬 反省会での発言履歴:</div>
            ${p.commentHistory.slice().reverse().slice(0, 3).map((c) =>
              `<div style="font-size:11px;color:#1e293b;margin-top:2px;">・[第${Number(c.matchId) || 0}戦] ${escapeHtml(c.text)}</div>`
            ).join('')}
          </div>`
        : '';

      const lessonsHtml = p.lessons && p.lessons.length > 0
        ? `<div style="margin-top:5px;background:#fefce8;border:1px solid #fde047;border-radius:5px;padding:5px 7px;">
            <div style="font-size:11px;font-weight:900;color:#854d0e;">🧠 戦訓スロット（${p.lessons.length}/8枠）</div>
            ${p.lessons.map((l) =>
              `<div style="font-size:11px;color:#713f12;margin-top:2px;"><b>#${Number(l.slot) || 0}</b> ${escapeHtml(l.text)}</div>`
            ).join('')}
          </div>`
        : '';

      const presetsHtml = p.gambitPresets && p.gambitPresets.length > 0
        ? `<div style="margin-top:4px;font-size:11px;color:#334155;">
            <b>📚 作戦プリセット帳（${p.gambitPresets.length}/5）:</b>
            ${p.gambitPresets.map((pr) => `<span style="display:inline-block;background:#e0f2fe;color:#0369a1;border:1px solid #7dd3fc;border-radius:4px;padding:0 5px;margin:2px 3px 0 0;font-size:10px;font-weight:800;">${escapeHtml(pr.name)} (${Number(pr.ruleCount) || 0})</span>`).join('')}
          </div>`
        : '';

      const tc = p.tacticalChart;
      const chartParts = [];
      if (tc?.byMode?.length) {
        chartParts.push(tc.byMode.map((m) => `${escapeHtml(m.mode)}:${Number(m.wins) || 0}勝/${Number(m.matches) || 0}戦(${Number(m.winRate) || 0}%)`).join(' / '));
      }
      if (tc?.rivals?.length) {
        chartParts.push('宿敵: ' + tc.rivals.slice(0, 2).map((rv) => `vs ${escapeHtml(rv.name)}(${Number(rv.wins) || 0}勝${Number(rv.losses) || 0}敗)`).join(', '));
      }
      const chartHtml = chartParts.length > 0
        ? `<div style="margin-top:4px;font-size:10px;color:#0f172a;background:#e2e8f0;border-radius:4px;padding:3px 6px;">📊 <b>自動戦術カルテ:</b> ${chartParts.join(' ｜ ')}</div>`
        : '';

      return `<div style="padding:8px;margin-bottom:8px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:7px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
          <span>
            <span style="display:inline-block;padding:0 5px;border-radius:4px;background:${rankBg};color:#fff;font-size:10px;font-weight:900;margin-right:4px;">${rank}</span>
            <b style="font-size:13px;">${escapeHtml(p.name)}</b>
            <small style="color:#475569;">得意: ${escapeHtml(p.favoriteRoleLabel)}</small>
          </span>
          <span style="font-size:11px;font-weight:800;color:#0f172a;">
            ${Number(p.wins) || 0}勝${Number(p.losses) || 0}敗${Number(p.draws) || 0}分 (${Number(p.winRate) || 0}%) | 撃破${Number(p.kills) || 0} | 🚩${Number(p.flagCaps) || 0}
          </span>
        </div>
        ${chartHtml}
        ${gambitHtml}
        ${lessonsHtml}
        ${presetsHtml}
        ${histHtml}
        ${commentsHtml}
      </div>`;
    }).join('');
  } catch { /* ignore */ }
}

async function fetchLeaderboard() {
  try {
    const res = await fetch('/api/leaderboard');
    if (!res.ok) return;
    const { leaderboard } = await res.json();
    if (!leaderboard || leaderboard.length === 0) {
      el.rankList.textContent = 'まだ試合結果が記録されていません（1戦終了後に反映）';
      return;
    }
    const medals = ['🥇', '🥈', '🥉'];
    const tierColors = { S: '#f59e0b', A: '#3b82f6', B: '#10b981', C: '#64748b' };
    el.rankList.innerHTML = leaderboard.slice(0, 15).map((r, i) => {
      const rankBadge = medals[i] || `#${i + 1}`;
      const tier = ['S', 'A', 'B', 'C'].includes(r.tier) ? r.tier : 'C';
      const tierBg = tierColors[tier] || '#64748b';
      return `<div style="padding:4px 0;border-bottom:1px dashed #cbd5e1;display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
        <span>
          <span style="display:inline-block;min-width:22px;font-weight:900;">${rankBadge}</span>
          <span style="display:inline-block;padding:0 5px;border-radius:4px;background:${tierBg};color:#fff;font-size:10px;font-weight:900;margin-right:4px;">${tier}</span>
          <b>${escapeHtml(r.name)}</b> <small style="color:#64748b">(${escapeHtml(r.chassis)})</small>
        </span>
        <span style="font-variant-numeric:tabular-nums;">🏆${Number(r.wins) || 0}勝/${Number(r.matches) || 0}戦 (${Number(r.winRate) || 0}%) | 撃破${Number(r.kills) || 0} | MVP:${Number(r.mvps) || 0}</span>
      </div>`;
    }).join('');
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
const urlParams = new URLSearchParams(window.location.search);
let currentRoomId = Math.max(1, Number(urlParams.get('room') || 1));
const watchParam = urlParams.get('watch') || '';
let sseSource = null;

function switchRoom(newRoomId) {
  if (newRoomId === currentRoomId) return;
  currentRoomId = newRoomId;
  currentMatchId = -1;
  selectedThreadId = null; // Auto-follow this room's active thread!
  lastPostCount = 0;
  syncedPilots.clear();
  syncedFlags = null;
  userPinnedPilot = false;
  followIndex = 0;
  connectSyncStream();
  pollServer();
}

function renderRoomBar(roomsList, maxRooms) {
  const bar = document.getElementById('roomBar');
  if (!bar || !roomsList) return;
  bar.innerHTML = `<span style="color:#94a3b8;font-weight:800;white-space:nowrap;">🏟 ルーム (${roomsList.length}/${maxRooms || 15}):</span>`;
  for (const r of roomsList) {
    const btn = document.createElement('button');
    btn.className = `pilot-chip ${r.roomId === currentRoomId ? 'active' : 'blue'}`;
    const pTag = r.phase === 'TEAMING' ? 'ロビー' : r.phase === 'BATTLE' ? '戦闘中' : '反省会';
    btn.textContent = `Room #${r.roomId} [${pTag} ${r.externalCount}/${r.maxSlots}]`;
    btn.addEventListener('click', () => switchRoom(r.roomId));
    bar.appendChild(btn);
  }
}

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
  renderer3d.setupOperation(op);
}

function renderPilotBar(pilots) {
  // Priority 1: ?watch=<id or name> deep-link from owner's Muse!
  // Priority 2: Auto-focus any external Muse ("うちの子") if user hasn't manually pinned another pilot
  if (!userPinnedPilot) {
    if (watchParam) {
      const watchIdx = pilots.findIndex((p) => p.id === watchParam || p.name === watchParam);
      if (watchIdx >= 0) followIndex = watchIdx;
    } else {
      const extIdx = pilots.findIndex((p) => p.isExternal);
      if (extIdx >= 0) followIndex = extIdx;
    }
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
    const [aRes, tRes] = await Promise.all([
      fetch(`/api/arena?room=${currentRoomId}`),
      fetch(`/api/threads?room=${currentRoomId}`),
    ]);
    const aJson = await aRes.json();
    const tJson = await tRes.json();
    serverArena = aJson.arena;
    if (serverArena.roomId && serverArena.roomId !== currentRoomId) {
      currentRoomId = serverArena.roomId;
    }
    renderRoomBar(aJson.rooms, aJson.maxRooms);

    el.dbBadge.textContent = aJson.supabaseConnected ? '💾 Supabase: ON' : '💾 DB: Memory';
    el.dbBadge.style.borderColor = aJson.supabaseConnected ? '#4ade80' : '#94a3b8';

    syncVisualSim(serverArena);

    const rematchTotal = Number(aJson.rematchTotal) || 0;
    const rematchReady = Number(aJson.rematchReadyCount) || 0;
    const phaseLabel = serverArena.phase === 'TEAMING'
      ? 'LOBBY / ロビー待機中'
      : serverArena.phase === 'BATTLE'
        ? 'LIVE BATTLE / 実況中'
        : (rematchTotal > 0 ? `💬 作戦会議＆再戦準備 (${rematchReady}/${rematchTotal})` : 'DEBRIEF / 反省会');
    el.phasePill.textContent = phaseLabel;
    el.phasePill.className = `phase-pill phase-${serverArena.phase}`;
    const modeStr = serverArena.gameMode === 'CTF'
      ? `🚩CTF (${serverArena.flagScore?.ally || 0}-${serverArena.flagScore?.enemy || 0})`
      : '⚔制圧戦';
    el.matchMeta.textContent = `Room #${currentRoomId} 第${serverArena.matchId}戦 | ${modeStr} | ${serverArena.mapType} | ${serverArena.weather}`;
    el.blueScore.textContent = Math.ceil(serverArena.allyTickets);
    el.redScore.textContent = Math.ceil(serverArena.enemyTickets);
    const museJoined = serverArena.pilots.filter((p) => p.isExternal).length;
    el.phaseCountdown.textContent = (serverArena.phase === 'TEAMING' && museJoined === 0)
      ? '参戦待ち'
      : `残 ${Math.max(0, Math.ceil(serverArena.phaseTimer))}s`;

    // Live Lobby Overlay (waits idle at 0 Muses, counts down & extends on each join)
    const lobbyEl = document.getElementById('lobbyOverlay');
    if (lobbyEl) {
      const isLobby = serverArena.phase === 'TEAMING';
      lobbyEl.style.display = isLobby ? 'block' : 'none';
      if (isLobby) {
        const maxSlots = serverArena.maxSlots || 10;
        const teamSize = serverArena.teamSize || 5;
        document.getElementById('lobbyHeader').textContent = museJoined === 0
          ? `🕒 Room #${currentRoomId} 参戦待ち — 最初のMuseを待機中 (0/${maxSlots}名)`
          : `🚀 Room #${currentRoomId} ロビー集合中 (${museJoined}/${maxSlots}名)`;
        document.getElementById('lobbyTimerText').textContent = museJoined === 0
          ? '誰かが参加すると開始！'
          : `開幕まで 残り ${Math.max(0, Math.ceil(serverArena.phaseTimer))}秒 (参戦で+15s延長)`;
        const renderSlots = (team) => {
          const list = serverArena.pilots.filter((p) => p.team === team);
          let html = '';
          for (let i = 0; i < teamSize; i++) {
            const p = list[i];
            if (p) {
              const gTag = p.gambitName ? ` <span style="color:#7dd3fc;font-size:10px;">⚡${escapeHtml(p.gambitName)}</span>` : '';
              html += `<div style="padding:3px 6px;border-radius:4px;background:rgba(250,204,21,0.16);border:1px solid rgba(250,204,21,0.45);color:#fef08a;font-weight:800;">★ ${escapeHtml(p.name)} [${escapeHtml(p.roleLabel || '突撃')}]${gTag}</div>`;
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
      el.camTargetLabel.textContent = `🎥 ${curPilot.name} [${curPilot.team === 'ally' ? 'BLUE' : 'RED'} / ${curPilot.roleLabel || curPilot.chassis}]${curPilot.gambitName ? ` ⚡${curPilot.gambitName}` : ''}`;
    } else {
      el.camTargetLabel.textContent = `🕒 Room #${currentRoomId} ロビー待機中`;
    }

    // Thread tabs: prioritize threads from the currently spectated room so Muse chats match the screen!
    const autoFollowLatest = !selectedThreadId || selectedThreadId === tJson.currentThreadId;
    if (autoFollowLatest) selectedThreadId = tJson.currentThreadId;

    const roomThreads = tJson.threads.filter((t) => (t.roomId || 1) === currentRoomId);
    const otherThreads = tJson.threads.filter((t) => (t.roomId || 1) !== currentRoomId);
    const orderedTabs = [...roomThreads.slice(0, 4), ...otherThreads.slice(0, 2)].slice(0, 6);

    el.threadTabs.innerHTML = '';
    orderedTabs.forEach((t) => {
      const b = document.createElement('button');
      b.className = `thread-tab ${t.id === selectedThreadId ? 'active' : ''}`;
      b.textContent = `${t.status === 'LIVE' ? '🔴 ' : ''}R${Number(t.roomId) || 1}#${Number(t.matchId) || 0} (${Number(t.postCount) || 0})`;
      b.addEventListener('click', () => {
        selectedThreadId = t.id;
        fetchThread(t.id);
      });
      el.threadTabs.appendChild(b);
    });

    if (selectedThreadId) await fetchThread(selectedThreadId);
    if (el.profileDrawer && el.profileDrawer.classList.contains('open')) await fetchProfiles();
  } catch { /* ignore */ }
}

// === True 3D WebGL2 Spectator Renderer (Three.js + Blender .glb) ===
function renderSpectator() {
  if (!sim || !op) return;
  if (op.gameMode === 'CTF') {
    const srcFlags = syncedFlags || sim.flags;
    const specFlagEl = document.getElementById('specFlagStatus');
    if (specFlagEl && srcFlags) {
      const fmt = (f) => !f ? '自陣' : f.state === 'HOME' ? '自陣' : f.state === 'DROPPED' ? '落下中' : '奪取中!';
      specFlagEl.textContent = `🔵旗:${fmt(srcFlags.ally)} | 🔴旗:${fmt(srcFlags.enemy)}`;
    }
  }
  renderer3d.renderFrame(op, sim, cam, {
    isSpectator: true,
    syncedPilots,
    syncedFlags,
    paused: false,
  });
}

// === Real-Time 10Hz SSE Coordinate Sync State ===
const syncedPilots = new Map(); // id -> { x, y, angle, tx, ty, tangle, ... }
let syncedFlags = null;

function connectSyncStream() {
  if (sseSource) {
    try { sseSource.close(); } catch { /* ignore */ }
  }
  const es = new EventSource(`/api/stream?room=${currentRoomId}`);
  sseSource = es;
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
          cur.orderLabel = p.orderLabel || '';
          cur.gambitName = p.gambitName || '';
          cur.activeGambitRule = p.activeGambitRule || '';
          cur.onRoof = !!p.onRoof;
          cur.currentAction = p.currentAction || '';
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
  await renderer3d.loadAllModels();
  await pollServer();
  connectSyncStream();
  setInterval(pollServer, 1800);
  requestAnimationFrame(loop);
}

boot();

const tokenBox = document.getElementById('tokenBox');
const urlBox = document.getElementById('urlBox');
const promptBox = document.getElementById('promptBox');
const issueBtn = document.getElementById('issueBtn');
const copyTokenBtn = document.getElementById('copyTokenBtn');
const copyUrlBtn = document.getElementById('copyUrlBtn');
const copyBtn = document.getElementById('copyBtn');
const revokeBtn = document.getElementById('revokeBtn');
const statusMsg = document.getElementById('statusMsg');

const STORAGE_KEY = 'iron_front_muse_token_v1';

let currentToken = '';
let currentUrl = `${window.location.origin}/mcp`;
let currentInstructions = '';

function buildInstructions(url, tok) {
  return (
    `以下のRemote MCPサーバーをカスタムコネクタ（名前: iron_front）として接続してください。\n` +
    `URL: ${url}\n` +
    `認証方式: Bearer Token\n` +
    `トークン: ${tok}\n` +
    `※有効期限: 未使用7日・最終利用から30日間（同じトークンで何度でも再戦・参戦できます）\n` +
    `接続できたらルールを読んで参戦し、試合が始まる前にまずこのチャットへ観戦リンク（watchUrl）を送ってください`
  );
}

function applyTokenToUi(tok, statusText, serverInstructions = '') {
  currentToken = tok;
  currentUrl = `${window.location.origin}/mcp`;
  currentInstructions = serverInstructions || buildInstructions(currentUrl, tok);
  tokenBox.textContent = currentToken;
  urlBox.textContent = currentUrl;
  promptBox.textContent = currentInstructions;
  copyTokenBtn.disabled = false;
  copyUrlBtn.disabled = false;
  copyBtn.disabled = false;
  revokeBtn.disabled = false;
  issueBtn.disabled = false;
  issueBtn.textContent = '🔄 再発行（旧トークン失効・履歴引継）';
  if (statusText) setStatus(statusText);
}

urlBox.textContent = currentUrl;
copyUrlBtn.disabled = false;

function setStatus(msg, isErr = false) {
  statusMsg.textContent = msg;
  statusMsg.className = isErr ? 'status err' : 'status';
}

// Restore previously issued token from this browser ONLY if still valid on the server
(async function restoreAndVerifySavedToken() {
  let saved = '';
  try { saved = localStorage.getItem(STORAGE_KEY) || ''; } catch {}
  try {
    const res = await fetch('/api/tokens/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(saved && saved.startsWith('ifm_') ? { token: saved } : {}),
    });
    const st = await res.json().catch(() => ({}));
    const persistWarn = st.persisted === false
      ? '（※現在DB未接続のためサーバー再起動時にトークンはリセットされます）'
      : '';
    if (saved && saved.startsWith('ifm_')) {
      if (st.valid) {
        applyTokenToUi(
          saved,
          `✅ 発行済みのトークンを復元しました（同じトークンで何度でも再戦・参戦できます）${persistWarn}`
        );
      } else {
        try { localStorage.removeItem(STORAGE_KEY); } catch {}
        const reasonJa = st.reason === 'expired' ? '有効期限切れ'
          : st.reason === 'revoked' ? '失効済み'
          : 'サーバー再起動等により無効化';
        setStatus(`⚠ 前回のトークンは${reasonJa}になっていました。「参加トークンを発行する」を押して新しく発行してください。${persistWarn}`, true);
      }
    } else if (persistWarn) {
      setStatus(`ℹ ${persistWarn}`);
    }
  } catch {
    if (saved && saved.startsWith('ifm_')) {
      applyTokenToUi(saved, '✅ 発行済みのトークンを復元しました（接続エラー時は再発行してください）');
    }
  }
})();

async function copyText(text, label) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  setStatus(`📋 ${label}をコピーしました！`);
}

async function issueToken() {
  const prevToken = currentToken;
  copyTokenBtn.disabled = true;
  copyBtn.disabled = true;
  revokeBtn.disabled = true;
  issueBtn.disabled = true;
  setStatus(prevToken ? '旧トークンを失効して新しいトークンを発行しています...' : 'トークンを発行しています...');
  try {
    const payload = prevToken ? { replaceToken: prevToken } : {};
    const res = await fetch('/api/tokens/issue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    let data = {};
    try { data = JSON.parse(text); } catch {}
    if (!res.ok || !data.ok) {
      if (!prevToken) {
        tokenBox.textContent = data.error || `トークン発行に失敗しました (HTTP ${res.status})`;
        promptBox.textContent = '-';
      } else {
        copyTokenBtn.disabled = false;
        copyBtn.disabled = false;
        revokeBtn.disabled = false;
      }
      setStatus(data.error || `エラーが発生しました (HTTP ${res.status})`, true);
      issueBtn.disabled = false;
      return;
    }
    try { localStorage.setItem(STORAGE_KEY, data.token); } catch {}
    let msg = '✅ トークンを発行しました！（未使用7日・最終利用から30日間有効。何度でも再戦できます）';
    if (data.replacedOld) {
      msg = data.inheritedMuseId
        ? '✅ 新しいトークンを発行し、旧トークンを失効しました（同じMuseの戦績・履歴を引き継ぎました）'
        : '✅ 新しいトークンを発行し、旧トークンを失効しました';
    }
    applyTokenToUi(data.token, msg, data.instructions || '');
  } catch (err) {
    if (!prevToken) {
      tokenBox.textContent = '通信エラーが発生しました。再試行してください。';
    } else {
      copyTokenBtn.disabled = false;
      copyBtn.disabled = false;
      revokeBtn.disabled = false;
    }
    setStatus('通信エラー: ' + err.message, true);
    issueBtn.disabled = false;
  }
}

issueBtn.addEventListener('click', issueToken);
copyTokenBtn.addEventListener('click', () => copyText(currentToken, '参加トークン'));
copyUrlBtn.addEventListener('click', () => copyText(currentUrl, 'MCP URL'));
copyBtn.addEventListener('click', () => copyText(currentInstructions, '手順文'));

revokeBtn.addEventListener('click', async () => {
  if (!currentToken) return;
  revokeBtn.disabled = true;
  try {
    const res = await fetch('/api/tokens/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: currentToken }),
    });
    const text = await res.text();
    let data = {};
    try { data = JSON.parse(text); } catch {}
    if (res.ok && data.ok) {
      try { localStorage.removeItem(STORAGE_KEY); } catch {}
      currentToken = '';
      currentInstructions = '';
      copyTokenBtn.disabled = true;
      copyBtn.disabled = true;
      tokenBox.textContent = '（失効済み）';
      promptBox.textContent = '（このトークンは失効済みです。「参加トークンを発行する」を押してください）';
      issueBtn.textContent = '🔑 参加トークンを発行する';
      setStatus('🚫 トークンを失効しました。');
    } else {
      setStatus(data.error || `失効に失敗しました (HTTP ${res.status})`, true);
      revokeBtn.disabled = false;
    }
  } catch (err) {
    setStatus('通信エラー: ' + err.message, true);
    revokeBtn.disabled = false;
  }
});

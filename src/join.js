const tokenBox = document.getElementById('tokenBox');
const urlBox = document.getElementById('urlBox');
const promptBox = document.getElementById('promptBox');
const issueBtn = document.getElementById('issueBtn');
const copyTokenBtn = document.getElementById('copyTokenBtn');
const copyUrlBtn = document.getElementById('copyUrlBtn');
const copyBtn = document.getElementById('copyBtn');
const revokeBtn = document.getElementById('revokeBtn');
const statusMsg = document.getElementById('statusMsg');

let currentToken = '';
let currentUrl = `${window.location.origin}/mcp`;
let currentInstructions = '';

urlBox.textContent = currentUrl;
copyUrlBtn.disabled = false;

function setStatus(msg, isErr = false) {
  statusMsg.textContent = msg;
  statusMsg.className = isErr ? 'status err' : 'status';
}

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
  copyTokenBtn.disabled = true;
  copyBtn.disabled = true;
  revokeBtn.disabled = true;
  issueBtn.disabled = true;
  setStatus('トークンを発行しています...');
  try {
    const res = await fetch('/api/tokens/issue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    const text = await res.text();
    let data = {};
    try { data = JSON.parse(text); } catch {}
    if (!res.ok || !data.ok) {
      tokenBox.textContent = data.error || `トークン発行に失敗しました (HTTP ${res.status})`;
      promptBox.textContent = '-';
      setStatus(data.error || `エラーが発生しました (HTTP ${res.status})`, true);
      issueBtn.disabled = false;
      return;
    }
    currentToken = data.token;
    currentUrl = data.mcpUrl;
    currentInstructions = data.instructions;
    tokenBox.textContent = currentToken;
    urlBox.textContent = currentUrl;
    promptBox.textContent = currentInstructions;
    copyTokenBtn.disabled = false;
    copyUrlBtn.disabled = false;
    copyBtn.disabled = false;
    revokeBtn.disabled = false;
    issueBtn.disabled = false;
    issueBtn.textContent = '🔄 新しいトークンを発行';
    setStatus('✅ トークンを発行しました！');
  } catch (err) {
    tokenBox.textContent = '通信エラーが発生しました。再試行してください。';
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
      currentToken = '';
      currentInstructions = '';
      copyTokenBtn.disabled = true;
      copyBtn.disabled = true;
      tokenBox.textContent = '（失効済み）';
      promptBox.textContent = '（このトークンは失効済みです。「新しいトークンを発行」を押してください）';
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

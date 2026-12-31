const $ = (id) => document.getElementById(id);

const els = {
  serverUrlInput: $('serverUrlInput'),
  inviteCodeInput: $('inviteCodeInput'),
  inviteForm: $('inviteForm'),
  activateBtn: $('activateBtn'),
  activateMessage: $('activateMessage'),
  statusCard: $('statusCard'),
  statusLabel: $('statusLabel'),
  statusModels: $('statusModels'),
  statusExpiry: $('statusExpiry'),
  statusCodeExpiry: $('statusCodeExpiry'),
  statusUsage: $('statusUsage'),
  statusLimits: $('statusLimits'),
  statusServer: $('statusServer'),
  statusMessage: $('statusMessage'),
  refreshStatusBtn: $('refreshStatusBtn'),
  logoutBtn: $('logoutBtn'),
  toast: $('toast'),
};

let managed = null;
let toastTimer = 0;

function showToast(text, duration = 1800) {
  clearTimeout(toastTimer);
  els.toast.textContent = text;
  els.toast.hidden = false;
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, duration);
}

function showMessage(el, kind, text) {
  el.className = `test-result${kind ? ` ${kind}` : ''}`;
  el.textContent = text;
  el.hidden = !text;
}

function formatDate(ms) {
  if (!ms) return '永不过期';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString();
  }
}

const numberFormat = new Intl.NumberFormat('zh-CN');
function formatNumber(value) {
  return numberFormat.format(Number(value) || 0);
}

function setManaged(next) {
  managed = next || null;
  const hasManaged = Boolean(managed);
  els.statusCard.hidden = !hasManaged;
  if (!hasManaged) return;
  els.serverUrlInput.value = managed.baseUrl || '';
  els.statusLabel.textContent = managed.codeLabel || '（无标签）';
  const models = Array.isArray(managed.models) ? managed.models : [];
  els.statusModels.textContent = models.length
    ? models
        .map((model) => `${model.name}${model.vision ? '（视觉）' : ''}`)
        .join(' · ')
    : '服务端暂未提供模型';
  els.statusExpiry.textContent = formatDate(managed.expiresAt);
  els.statusCodeExpiry.textContent = formatDate(managed.codeExpiresAt);
  els.statusServer.textContent = managed.baseUrl || '—';
  const limits = managed.limits || {};
  els.statusLimits.textContent =
    limits.dailyRequests || limits.dailyTokens
      ? `${formatNumber(limits.dailyRequests)} 次/天 · ${formatNumber(limits.dailyTokens)} tokens/天`
      : '由服务端决定';
  if (els.statusUsage.textContent === '—') els.statusUsage.textContent = '点击「刷新用量」';
}

async function loadInitial() {
  const response = await chrome.runtime.sendMessage({ type: 'KG_GET_MANAGED_STATUS' });
  setManaged(response?.ok ? response.managed : null);
  if (managed) refreshUsage();
}

async function refreshUsage() {
  if (!managed) return;
  els.refreshStatusBtn.disabled = true;
  showMessage(els.statusMessage, '', '正在获取服务端状态…');
  try {
    const response = await chrome.runtime.sendMessage({ type: 'KG_MANAGED_ME' });
    if (!response?.ok) {
      showMessage(els.statusMessage, 'error', response?.error || '无法连接邀请码服务。');
      return;
    }
    setManaged(response.managed);
    const usage = response.usage || {};
    const limits = response.limits || {};
    els.statusUsage.textContent = `今日 ${formatNumber(usage.requests)} / ${formatNumber(
      limits.dailyRequests,
    )} 次 · ${formatNumber((usage.inputTokens || 0) + (usage.outputTokens || 0))} / ${formatNumber(
      limits.dailyTokens,
    )} tokens`;
    showMessage(els.statusMessage, 'success', '状态和用量已更新。');
  } catch (error) {
    showMessage(els.statusMessage, 'error', String(error?.message || error));
  } finally {
    els.refreshStatusBtn.disabled = false;
  }
}

els.inviteForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const baseUrl = els.serverUrlInput.value.trim();
  const code = els.inviteCodeInput.value.trim();
  if (!baseUrl) {
    showMessage(els.activateMessage, 'error', '请填写服务地址。');
    els.serverUrlInput.focus();
    return;
  }
  if (!code) {
    showMessage(els.activateMessage, 'error', '请填写邀请码。');
    els.inviteCodeInput.focus();
    return;
  }

  els.activateBtn.disabled = true;
  const originalText = els.activateBtn.textContent;
  els.activateBtn.textContent = '正在激活…';
  showMessage(els.activateMessage, '', '正在连接邀请码服务…');
  try {
    const response = await chrome.runtime.sendMessage({
      type: 'KG_MANAGED_ACTIVATE',
      baseUrl,
      code,
    });
    if (!response?.ok) {
      showMessage(els.activateMessage, 'error', response?.error || '邀请码激活失败。');
      return;
    }
    setManaged(response.managed);
    els.inviteCodeInput.value = '';
    showMessage(
      els.activateMessage,
      'success',
      '邀请码激活成功。回到侧边栏，在顶部选择模型后点「解析当前题」即可。',
    );
    showToast('邀请码已激活');
    await refreshUsage();
  } catch (error) {
    showMessage(els.activateMessage, 'error', String(error?.message || error));
  } finally {
    els.activateBtn.disabled = false;
    els.activateBtn.textContent = originalText;
  }
});

els.refreshStatusBtn.addEventListener('click', () => refreshUsage());

els.logoutBtn.addEventListener('click', async () => {
  if (!window.confirm('退出后，侧边栏会停止使用这个邀请码服务。确定退出吗？')) return;
  const response = await chrome.runtime.sendMessage({ type: 'KG_MANAGED_LOGOUT' });
  if (!response?.ok) {
    showMessage(els.statusMessage, 'error', response?.error || '退出失败。');
    return;
  }
  setManaged(null);
  els.statusUsage.textContent = '—';
  showMessage(
    els.activateMessage,
    'success',
    '已退出邀请码服务。请重新激活一个邀请码后继续使用。',
  );
  showToast('已退出邀请码服务');
});

loadInitial().catch((error) => {
  showMessage(els.activateMessage, 'error', String(error?.message || error));
});

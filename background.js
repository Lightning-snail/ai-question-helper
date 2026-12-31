import {
  INSTALL_ID_KEY,
  MANAGED_KEY,
  PENDING_PREFIX,
  SSEParser,
  errorMessageFromResponse,
} from './shared/providers.js';

const CHAT_PORT = 'kg-chat';
const PENDING_MAX_AGE_MS = 30_000;
const SCREENSHOT_MAX_SIDE = 2000;

// Toolbar-clicking the extension opens the side panel.  The injected pill uses
// chrome.sidePanel.open directly from a user gesture; this behavior covers
// the normal "click the extension icon" entry point.
try {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
} catch {
  // Older Chrome builds can reject this before the UI is ready; harmless.
}
chrome.runtime.onInstalled?.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

function postToPort(port, payload) {
  try {
    port.postMessage(payload);
    return true;
  } catch {
    return false;
  }
}

function friendlyFetchError(error) {
  const msg = String(error?.message || error || '未知错误');
  if (/AbortError|aborted/i.test(msg)) return '请求已停止';
  return msg;
}

async function loadManaged() {
  const raw = (await chrome.storage.local.get(MANAGED_KEY))[MANAGED_KEY];
  if (!raw || typeof raw !== 'object' || !raw.token || !raw.baseUrl) return null;
  return raw;
}

function managedModels(raw) {
  if (!Array.isArray(raw)) return [];
  const models = [];
  const seen = new Set();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    models.push({
      id: id.slice(0, 100),
      name: String(item.name || item.model || id).slice(0, 100),
      model: String(item.model || '').slice(0, 200),
      vision: Boolean(item.vision),
      maxTokens: Number(item.maxTokens) || 4096,
    });
  }
  return models;
}

function pickSelectedModelId(models, preferred, fallback) {
  if (models.some((model) => model.id === preferred)) return preferred;
  if (models.some((model) => model.id === fallback)) return fallback;
  return models[0]?.id || '';
}

function managedLimits(raw) {
  return {
    dailyRequests: Number(raw?.dailyRequests) || 0,
    dailyTokens: Number(raw?.dailyTokens) || 0,
  };
}

function publicManaged(managed) {
  if (!managed) return null;
  const models = managedModels(managed.models);
  const selectedModelId = pickSelectedModelId(
    models,
    managed.selectedModelId,
    managed.defaultModelId,
  );
  return {
    baseUrl: managed.baseUrl,
    codeLabel: managed.codeLabel || '',
    activatedAt: managed.activatedAt || null,
    expiresAt: managed.expiresAt || null,
    codeExpiresAt: managed.codeExpiresAt || null,
    models,
    defaultModelId: models.some((model) => model.id === managed.defaultModelId)
      ? managed.defaultModelId
      : models[0]?.id || '',
    selectedModelId,
    limits: managedLimits(managed.limits),
  };
}

function normalizeServerBase(input) {
  let value = String(input || '').trim();
  if (!value) throw new Error('请填写邀请码服务地址。');
  if (!/^https?:\/\//i.test(value)) value = `http://${value}`;
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('邀请码服务地址格式不正确。');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('邀请码服务地址只支持 http 或 https。');
  }
  if (url.username || url.password) {
    throw new Error('邀请码服务地址不能包含用户名或密码。');
  }
  let pathname = url.pathname.replace(/\/+$/, '');
  if (pathname.endsWith('/api')) pathname = pathname.slice(0, -4);
  return `${url.origin}${pathname}`;
}

async function getInstallId() {
  const current = (await chrome.storage.local.get(INSTALL_ID_KEY))[INSTALL_ID_KEY];
  if (typeof current === 'string' && current.length >= 8) return current;
  const id = crypto.randomUUID();
  await chrome.storage.local.set({ [INSTALL_ID_KEY]: id });
  return id;
}

function friendlyManagedFetchError(error) {
  const msg = String(error?.message || error || '未知错误');
  if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) {
    return '无法连接到邀请码服务：请确认本地服务已启动、服务地址和端口正确，手机与电脑在同一网络。';
  }
  if (/AbortError|aborted|timeout/i.test(msg)) return '邀请码服务响应超时，请稍后重试。';
  return msg;
}

async function fetchManagedJson(url, options = {}, timeoutMs = 15_000) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const raw = await response.text();
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {
    // handled below with the raw text
  }
  if (!response.ok || !data?.ok) {
    const reason =
      data?.error?.message ||
      data?.error ||
      errorMessageFromResponse(raw) ||
      `HTTP ${response.status}`;
    const error = new Error(String(reason));
    error.status = response.status;
    throw error;
  }
  return data;
}

async function activateManaged(baseUrlInput, codeInput) {
  const baseUrl = normalizeServerBase(baseUrlInput);
  const code = String(codeInput || '').trim();
  if (!code) throw new Error('请填写邀请码。');
  const installId = await getInstallId();
  const previous = await loadManaged();
  let data;
  try {
    data = await fetchManagedJson(
      `${baseUrl}/api/activate`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, installId }),
      },
      20_000,
    );
  } catch (error) {
    throw new Error(friendlyManagedFetchError(error));
  }
  const models = managedModels(data.models);
  if (models.length === 0) {
    throw new Error('邀请码服务没有返回可用模型，请检查服务端 models 配置。');
  }
  const defaultModelId = models.some((model) => model.id === data.defaultModelId)
    ? String(data.defaultModelId)
    : models[0].id;
  const managed = {
    enabled: true,
    baseUrl,
    token: String(data.token),
    installId,
    activatedAt: Date.now(),
    expiresAt: Number(data.expiresAt) || null,
    codeExpiresAt: data.codeExpiresAt ? Number(data.codeExpiresAt) : null,
    codeLabel: String(data.codeLabel || ''),
    models,
    defaultModelId,
    selectedModelId: pickSelectedModelId(
      models,
      previous?.selectedModelId,
      defaultModelId,
    ),
    limits: managedLimits(data.limits),
  };
  await chrome.storage.local.set({ [MANAGED_KEY]: managed });
  return publicManaged(managed);
}

async function getManagedMe() {
  const managed = await loadManaged();
  if (!managed) throw new Error('还没有激活邀请码服务。');
  let data;
  try {
    data = await fetchManagedJson(
      `${managed.baseUrl}/api/me`,
      { headers: { authorization: `Bearer ${managed.token}` } },
      15_000,
    );
  } catch (error) {
    throw new Error(friendlyManagedFetchError(error));
  }
  const models = managedModels(data.models || managed.models);
  const defaultModelId = models.some((model) => model.id === data.defaultModelId)
    ? String(data.defaultModelId)
    : models.some((model) => model.id === managed.defaultModelId)
      ? managed.defaultModelId
      : models[0]?.id || '';
  const next = {
    ...managed,
    expiresAt: Number(data.expiresAt) || managed.expiresAt || null,
    codeExpiresAt: data.codeExpiresAt ? Number(data.codeExpiresAt) : managed.codeExpiresAt || null,
    codeLabel: String(data.codeLabel || managed.codeLabel || ''),
    models,
    defaultModelId,
    selectedModelId: pickSelectedModelId(models, managed.selectedModelId, defaultModelId),
    limits: managedLimits(data.limits || managed.limits),
  };
  await chrome.storage.local.set({ [MANAGED_KEY]: next });
  return { ...data, managed: publicManaged(next) };
}

async function setManagedModel(modelId) {
  const managed = await loadManaged();
  if (!managed) throw new Error('还没有激活邀请码服务。');
  const models = managedModels(managed.models);
  if (!models.some((model) => model.id === modelId)) {
    throw new Error('这个模型已不在服务端提供的列表中，请刷新模型列表。');
  }
  const next = { ...managed, models, selectedModelId: modelId };
  await chrome.storage.local.set({ [MANAGED_KEY]: next });
  return publicManaged(next);
}

async function handlePageButton(sender) {
  const tab = sender?.tab;
  if (!tab || typeof tab.id !== 'number') return;

  // These first calls intentionally happen before any await so Chrome still
  // sees the page-button click as the user gesture that opens the side panel.
  chrome.storage.session
    .set({ [PENDING_PREFIX + tab.id]: Date.now() })
    .catch(() => {});
  const openPromise = chrome.sidePanel.open({ windowId: tab.windowId });
  if (openPromise?.catch) openPromise.catch(() => {});

  // If the panel is already open, it receives this message and starts right
  // away.  If it is still loading, its pending-check picks up the same intent.
  chrome.runtime
    .sendMessage({ type: 'KG_TRIGGER_CAPTURE', tabId: tab.id, source: 'page-button' })
    .catch(() => {});
}

async function consumePending(tabId) {
  const key = PENDING_PREFIX + tabId;
  const value = (await chrome.storage.session.get(key))[key];
  if (!value) return false;
  await chrome.storage.session.remove(key).catch(() => {});
  return Date.now() - Number(value) < PENDING_MAX_AGE_MS;
}

async function shrinkScreenshot(dataUrl) {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return dataUrl;
  try {
    if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') {
      return dataUrl;
    }
    const blob = await (await fetch(dataUrl)).blob();
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, SCREENSHOT_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    if (scale >= 0.999) {
      bitmap.close?.();
      return dataUrl;
    }
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    const out = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
    const buffer = await out.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return `data:${out.type};base64,${btoa(binary)}`;
  } catch {
    return dataUrl;
  }
}

function isWebUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url);
}

async function captureTab(tabId, options) {
  let tab;
  try {
    tab = await chrome.tabs.get(Number(tabId));
  } catch {
    return { ok: false, error: '找不到要解析的标签页。' };
  }

  if (!tab || !isWebUrl(tab.url)) {
    return { ok: false, error: '当前页面不是普通网页（Chrome 内置页、扩展页等无法读取）。' };
  }

  const active = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  if (!active[0] || active[0].id !== tab.id) {
    return {
      ok: false,
      error: '要解析的标签页当前不在前台。请先切回该答题页面，再点一次“解析”。',
    };
  }

  let prepared = false;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'KG_PREPARE_CAPTURE' });
    prepared = true;
    const response = await chrome.tabs.sendMessage(tab.id, { type: 'KG_EXTRACT' });
    if (!response?.ok || !response.data) {
      throw new Error('页面内容读取失败');
    }
    const data = response.data;

    let image = null;
    let screenshotError = null;
    if (options?.screenshot !== false) {
      try {
        const raw = await chrome.tabs.captureVisibleTab(tab.windowId, {
          format: 'jpeg',
          quality: 80,
        });
        image = await shrinkScreenshot(raw);
      } catch (error) {
        screenshotError = friendlyFetchError(error);
      }
    }

    return {
      ok: true,
      capture: {
        ...data,
        image,
        screenshotError,
        captureId: crypto.randomUUID(),
        capturedAt: Date.now(),
      },
    };
  } catch (error) {
    const message = String(error?.message || error || '读取失败');
    if (/Receiving end does not exist|Could not establish connection/i.test(message)) {
      return {
        ok: false,
        error: '这个标签页还没有载入刷题助手。请刷新页面后再试；Chrome 内置页、扩展商店等特殊页面无法读取。',
      };
    }
    return { ok: false, error: `读取当前页面失败：${message}` };
  } finally {
    if (prepared) {
      await chrome.tabs.sendMessage(tab.id, { type: 'KG_RESTORE_UI' }).catch(() => {});
    }
  }
}

function addUsage(total, usage) {
  if (!usage) return total;
  return {
    inputTokens: (total.inputTokens || 0) + (Number(usage.inputTokens) || 0),
    outputTokens: (total.outputTokens || 0) + (Number(usage.outputTokens) || 0),
  };
}

async function readManagedEventStream(response, onEvent) {
  const parser = new SSEParser();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let sawDone = false;
  let sawError = false;

  const consume = (events) => {
    for (const envelope of events) {
      const data = String(envelope.data || '').trim();
      if (!data) continue;
      if (data === '[DONE]') {
        sawDone = true;
        continue;
      }
      let payload;
      try {
        payload = JSON.parse(data);
      } catch {
        continue;
      }
      if (!payload || typeof payload !== 'object') continue;
      if (payload.type === 'error') sawError = true;
      onEvent(payload);
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    consume(parser.feed(decoder.decode(value, { stream: true })));
    if (sawError) break;
  }
  consume(parser.feed(decoder.decode()));
  consume(parser.flush());
  return { sawDone, sawError };
}

async function runManagedChatPort(port, startMessage, requestId) {
  const controller = new AbortController();
  port.__kgAbort = () => controller.abort();
  const signal = controller.signal;

  try {
    const managed = await loadManaged();
    if (!managed) {
      throw new Error('还没有激活邀请码服务，请先点「使用邀请码」完成激活。');
    }

    const models = managedModels(managed.models);
    const selected =
      models.find((model) => model.id === managed.selectedModelId) ||
      models.find((model) => model.id === managed.defaultModelId) ||
      models[0];
    if (!selected) {
      throw new Error('服务端没有可用模型，请打开邀请码页刷新模型列表。');
    }
    const vision = Boolean(selected.vision);
    const messages = (startMessage.messages || []).map((message) => ({
      role: message.role === 'assistant' ? 'assistant' : 'user',
      text: message.text || '',
      images: vision && Array.isArray(message.images) ? message.images : [],
    }));

    if (signal.aborted) {
      postToPort(port, { type: 'event', requestId, event: { type: 'aborted' } });
      return;
    }
    postToPort(port, { type: 'state', requestId, state: 'connecting' });

    const response = await fetch(`${managed.baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${managed.token}`,
      },
      body: JSON.stringify({
        system: startMessage.system || '',
        messages,
        modelId: selected.id,
      }),
      signal,
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`请求失败（HTTP ${response.status}）：${errorMessageFromResponse(text)}`);
    }
    if (!response.body) throw new Error('邀请码服务没有返回内容。');

    postToPort(port, { type: 'state', requestId, state: 'streaming' });
    let usage = { inputTokens: 0, outputTokens: 0 };
    let failed = false;
    const onEvent = (event) => {
      if (event.type === 'usage') usage = addUsage(usage, event.usage);
      if (event.type === 'error') failed = true;
      postToPort(port, { type: 'event', requestId, event });
    };

    const result = await readManagedEventStream(response, onEvent);
    if (result.sawError) failed = true;
    if (signal.aborted) {
      postToPort(port, { type: 'event', requestId, event: { type: 'aborted' } });
    } else {
      postToPort(port, { type: 'done', requestId, usage, failed });
    }
  } catch (error) {
    if (signal.aborted || error?.name === 'AbortError') {
      postToPort(port, { type: 'event', requestId, event: { type: 'aborted' } });
      postToPort(port, { type: 'done', requestId, aborted: true });
    } else {
      postToPort(port, {
        type: 'error',
        requestId,
        message: friendlyManagedFetchError(error),
      });
      postToPort(port, { type: 'done', requestId, failed: true });
    }
  } finally {
    port.__kgAbort = null;
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;

  if (message.type === 'KG_OPEN_AND_ANALYZE') {
    handlePageButton(sender);
    return false;
  }

  if (message.type === 'KG_CHECK_PENDING') {
    consumePending(Number(message.tabId))
      .then((pending) => sendResponse({ pending }))
      .catch(() => sendResponse({ pending: false }));
    return true;
  }

  if (message.type === 'KG_GET_MANAGED_STATUS') {
    loadManaged()
      .then((managed) => sendResponse({ ok: true, managed: publicManaged(managed) }))
      .catch((error) => sendResponse({ ok: false, error: friendlyManagedFetchError(error) }));
    return true;
  }

  if (message.type === 'KG_MANAGED_ACTIVATE') {
    activateManaged(message.baseUrl, message.code)
      .then((managed) => sendResponse({ ok: true, managed }))
      .catch((error) => sendResponse({ ok: false, error: friendlyManagedFetchError(error) }));
    return true;
  }

  if (message.type === 'KG_MANAGED_ME') {
    getManagedMe()
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => sendResponse({ ok: false, error: friendlyManagedFetchError(error) }));
    return true;
  }

  if (message.type === 'KG_SET_MANAGED_MODEL') {
    setManagedModel(String(message.modelId || ''))
      .then((managed) => sendResponse({ ok: true, managed }))
      .catch((error) => sendResponse({ ok: false, error: friendlyManagedFetchError(error) }));
    return true;
  }

  if (message.type === 'KG_MANAGED_LOGOUT') {
    chrome.storage.local
      .remove(MANAGED_KEY)
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: friendlyManagedFetchError(error) }));
    return true;
  }

  if (message.type === 'KG_CAPTURE_TAB') {
    captureTab(message.tabId, { screenshot: message.screenshot !== false })
      .then(sendResponse)
      .catch((error) => sendResponse({ ok: false, error: friendlyFetchError(error) }));
    return true;
  }

  return false;
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== CHAT_PORT) return;
  port.onMessage.addListener((message) => {
    if (!message || message.type !== 'start') return;
    runManagedChatPort(port, message, message.requestId);
  });
  port.onDisconnect.addListener(() => {
    try {
      port.__kgAbort?.();
    } catch {
      // already aborted
    }
  });
});

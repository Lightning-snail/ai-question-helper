import {
  MANAGED_KEY,
  SETTINGS_KEY,
  THREAD_PREFIX,
  normalizeSettings,
  publicSettings,
} from './shared/providers.js';
import {
  FOLLOW_UP_HINT,
  buildInitialUserMessage,
  buildSystemPrompt,
} from './shared/prompts.js';
import { renderMarkdown } from './shared/markdown.js';

const $ = (id) => document.getElementById(id);

const els = {
  topbar: document.querySelector('.topbar'),
  modelSelect: $('modelSelect'),
  manageModelsBtn: $('manageModelsBtn'),
  noModelBanner: $('noModelBanner'),
  configureBtn: $('configureBtn'),
  useInviteBtn: $('useInviteBtn'),
  progressLine: $('progressLine'),
  progressText: $('progressText'),
  globalNotice: $('globalNotice'),
  globalNoticeText: $('globalNoticeText'),
  noticeCloseBtn: $('noticeCloseBtn'),
  main: $('main'),
  welcome: $('welcome'),
  thread: $('thread'),
  analyzeWelcomeBtn: $('analyzeWelcomeBtn'),
  reanalyzeBtn: $('reanalyzeBtn'),
  contextCard: $('contextCard'),
  contextTitle: $('contextTitle'),
  contextMeta: $('contextMeta'),
  contextPreview: $('contextPreview'),
  messages: $('messages'),
  composer: $('composer'),
  questionInput: $('questionInput'),
  sendBtn: $('sendBtn'),
  stopBtn: $('stopBtn'),
  usageText: $('usageText'),
  newChatBtn: $('newChatBtn'),
  settingsBtn: $('settingsBtn'),
  toast: $('toast'),
};

const fixedTabId = (() => {
  const raw = new URLSearchParams(location.search).get('tabId');
  const id = raw ? Number(raw) : null;
  return Number.isFinite(id) ? id : null;
})();

const state = {
  settings: { profiles: [], activeId: null },
  managed: null,
  tabId: fixedTabId,
  thread: null,
  stream: null,
  busyCapture: false,
  pendingRenderIds: new Set(),
  renderFrame: 0,
  toastTimer: 0,
  modelSignature: '',
};

const nf = new Intl.NumberFormat('zh-CN');

function randomId() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

function getActiveProfile() {
  return (
    state.settings.profiles.find((p) => p.id === state.settings.activeId) ||
    state.settings.profiles[0] ||
    null
  );
}

function isManagedMode() {
  return Boolean(state.managed?.baseUrl && state.managed?.upstream);
}

function currentModelLabel() {
  if (isManagedMode()) return state.managed.upstream?.name || '托管模型';
  return getActiveProfile()?.name || '';
}

function isVisionActive() {
  if (isManagedMode()) return Boolean(state.managed.upstream?.vision);
  return Boolean(getActiveProfile()?.vision);
}

function showToast(message, duration = 1800) {
  clearTimeout(state.toastTimer);
  els.toast.textContent = message;
  els.toast.hidden = false;
  state.toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, duration);
}

function showNotice(message) {
  els.globalNoticeText.textContent = String(message || '');
  els.globalNotice.hidden = false;
}

function hideNotice() {
  els.globalNotice.hidden = true;
}

function showProgress(visible, text = '正在读取当前页面…') {
  els.progressText.textContent = text;
  els.progressLine.hidden = !visible;
}

function openOptions() {
  chrome.runtime.openOptionsPage().catch(() => {});
}

function openInvite() {
  chrome.tabs.create({ url: chrome.runtime.getURL('invite.html') }).catch(() => {});
}

async function getActiveTabId() {
  if (fixedTabId) return fixedTabId;
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs[0]?.id) return tabs[0].id;
  } catch {
    // fall through
  }
  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return tabs[0]?.id ?? null;
  } catch {
    return null;
  }
}

function rebuildModelOptions() {
  const managed = isManagedMode();
  const signature = JSON.stringify({
    managed: managed
      ? [
          state.managed.upstream?.name,
          state.managed.upstream?.model,
          state.managed.upstream?.vision,
        ]
      : null,
    profiles: state.settings.profiles.map((p) => [p.id, p.name, p.model, p.vision]),
  });
  const activeId = state.settings.activeId || '';
  if (signature === state.modelSignature) {
    const expected = managed ? 'managed' : activeId;
    if (els.modelSelect.value !== expected) els.modelSelect.value = expected;
    return;
  }
  state.modelSignature = signature;
  els.modelSelect.replaceChildren();
  if (managed) {
    const option = document.createElement('option');
    option.value = 'managed';
    option.textContent = `邀请码服务 · ${state.managed.upstream?.name || '托管模型'}${
      state.managed.upstream?.vision ? ' · 视觉' : ''
    }`;
    els.modelSelect.appendChild(option);
    els.modelSelect.value = 'managed';
    return;
  }
  if (state.settings.profiles.length === 0) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = '尚未配置模型';
    els.modelSelect.appendChild(option);
  } else {
    for (const profile of state.settings.profiles) {
      const option = document.createElement('option');
      option.value = profile.id;
      const model = profile.model || '未填写模型';
      option.textContent = `${profile.name} · ${model}${profile.vision ? ' · 视觉' : ''}`;
      els.modelSelect.appendChild(option);
    }
    els.modelSelect.value = activeId;
  }
}

function updateModelUI() {
  rebuildModelOptions();
  const managed = isManagedMode();
  const hasProfiles = state.settings.profiles.length > 0;
  const hasAccess = managed || hasProfiles;
  els.modelSelect.disabled = managed ? true : !hasProfiles;
  els.noModelBanner.hidden = hasAccess;
  els.manageModelsBtn.textContent = managed ? '邀请码' : '管理模型';
  if (hasAccess && els.globalNoticeText.textContent.startsWith('还没有')) hideNotice();
  updateAnalyzeButtons();
  updateComposerState();
  if (state.thread) renderCaptureCard();
}

function updateAnalyzeButtons() {
  const disabled = state.busyCapture || !(isManagedMode() || getActiveProfile());
  els.analyzeWelcomeBtn.disabled = disabled;
  els.reanalyzeBtn.disabled = disabled;
}

async function reloadSettings() {
  const response = await chrome.runtime.sendMessage({ type: 'KG_GET_PUBLIC_SETTINGS' });
  if (response?.ok) {
    state.settings = response.settings;
  }
  updateModelUI();
}

async function reloadManagedStatus() {
  const response = await chrome.runtime.sendMessage({ type: 'KG_GET_MANAGED_STATUS' });
  state.managed = response?.ok ? response.managed : null;
  updateModelUI();
}

function applySettingsFromStorage(value) {
  state.settings = publicSettings(normalizeSettings(value));
  updateModelUI();
}

function getThreadMessagesForApi(excludedId) {
  if (!state.thread) return [];
  const messages = [];
  for (const msg of state.thread.messages) {
    if (msg.id === excludedId) continue;
    if (msg.role === 'assistant') {
      if (!msg.text || msg.failed) continue;
      messages.push({ role: 'assistant', text: msg.text });
    } else {
      messages.push({
        role: 'user',
        text: msg.text,
        images: Array.isArray(msg.images) ? msg.images : [],
      });
    }
  }
  return messages;
}

function makeAssistantMessage(modelLabel) {
  return {
    id: randomId(),
    role: 'assistant',
    text: '',
    reasoning: '',
    streaming: false,
    failed: false,
    aborted: false,
    error: '',
    modelLabel: modelLabel || '',
  };
}

function newThread(capture) {
  const userMessage = {
    id: randomId(),
    role: 'user',
    text: buildInitialUserMessage(capture),
    displayText: '请解析当前题目',
    images: capture.image ? [capture.image] : [],
  };
  const assistant = makeAssistantMessage(currentModelLabel());
  return {
    tabId: state.tabId,
    capture,
    createdAt: Date.now(),
    messages: [userMessage, assistant],
  };
}

function cleanLoadedThread(thread) {
  if (!thread || !Array.isArray(thread.messages)) return null;
  for (const msg of thread.messages) {
    msg.streaming = false;
    if (!msg.id) msg.id = randomId();
  }
  // A panel closed mid-stream may leave an empty assistant placeholder behind.
  const last = thread.messages[thread.messages.length - 1];
  if (last && last.role === 'assistant' && !last.text && !last.error && !last.reasoning) {
    thread.messages.pop();
  }
  return thread;
}

async function loadThreadForTab(tabId) {
  if (!tabId) {
    state.thread = null;
    return;
  }
  try {
    const key = THREAD_PREFIX + tabId;
    const value = (await chrome.storage.session.get(key))[key];
    state.thread = cleanLoadedThread(value);
  } catch {
    state.thread = null;
  }
}

async function saveThread() {
  if (!state.thread || state.thread.tabId !== state.tabId) return;
  try {
    const key = THREAD_PREFIX + state.tabId;
    const snapshot = {
      ...state.thread,
      messages: state.thread.messages.map((msg) => ({ ...msg, streaming: false })),
    };
    await chrome.storage.session.set({ [key]: snapshot });
  } catch {
    // storage.session has a modest quota; losing reload persistence is harmless.
  }
}

async function deleteSavedThread(tabId) {
  if (!tabId) return;
  try {
    await chrome.storage.session.remove(THREAD_PREFIX + tabId);
  } catch {
    // ignore
  }
}

function renderCaptureCard() {
  const thread = state.thread;
  if (!thread?.capture) return;
  const { capture } = thread;
  els.contextTitle.textContent = capture.title || '当前页面';
  els.contextTitle.title = capture.title || '';

  const meta = [];
  const chip = (text, tone = '') => {
    const span = document.createElement('span');
    span.className = tone ? `chip ${tone}` : 'chip';
    span.textContent = text;
    return span;
  };
  try {
    meta.push(chip(new URL(capture.url).hostname));
  } catch {
    // no hostname chip
  }
  meta.push(chip(`已读取 ${nf.format(capture.text?.length || 0)} 字`));
  const visionActive = isVisionActive();
  if (capture.image) {
    if (visionActive) meta.push(chip('含当前画面截图', 'accent'));
    else meta.push(chip('当前模型不发送截图', 'warn'));
  } else if (capture.screenshotError) {
    meta.push(chip('画面截取失败', 'warn'));
  }
  if (capture.selection) {
    meta.push(chip(`已采用选中文字 ${nf.format(capture.selection.length)} 字`, 'accent'));
  }
  if (capture.truncated) meta.push(chip('文字过长已截断'));
  els.contextMeta.replaceChildren(...meta);

  let preview = '';
  if (capture.selection) preview = `已选：${capture.selection}`;
  else if (capture.text) preview = capture.text;
  else preview = visionActive ? '没有提取到文字，本次将使用当前画面截图。' : '没有提取到文字。';
  if (preview.length > 240) preview = `${preview.slice(0, 240)}…`;
  els.contextPreview.textContent = preview;
  els.contextPreview.title = preview;
}

function appendInlineReasoning(details, msg) {
  const pre = document.createElement('pre');
  pre.textContent = msg.reasoning;
  details.appendChild(pre);
}

function fillAssistantBody(body, msg) {
  const previous = body.querySelector('details.reasoning');
  const wasOpen = previous ? previous.open : false;
  body.replaceChildren();

  if (msg.reasoning) {
    const details = document.createElement('details');
    details.className = 'reasoning';
    details.open = wasOpen || (msg.streaming && !msg.text);
    const summary = document.createElement('summary');
    summary.textContent = msg.streaming && !msg.text ? '正在思考…' : '思考过程';
    details.appendChild(summary);
    appendInlineReasoning(details, msg);
    body.appendChild(details);
  }

  if (msg.text) {
    const md = document.createElement('div');
    md.className = 'md';
    md.appendChild(renderMarkdown(msg.text));
    if (msg.streaming) {
      const cursor = document.createElement('span');
      cursor.className = 'stream-cursor';
      cursor.textContent = '▍';
      md.appendChild(cursor);
    }
    body.appendChild(md);
  } else if (msg.streaming) {
    const typing = document.createElement('div');
    typing.className = 'typing';
    typing.innerHTML = '<span>正在思考</span><span class="typing-dots"><i></i><i></i><i></i></span>';
    body.appendChild(typing);
  }

  if (!msg.text && !msg.streaming && !msg.error && msg.aborted) {
    const md = document.createElement('div');
    md.className = 'md';
    md.textContent = '已停止生成。';
    body.appendChild(md);
  }

  if (msg.error) {
    const error = document.createElement('div');
    error.className = 'error-box';
    error.textContent = msg.error;
    body.appendChild(error);
  }
}

function buildAssistantElement(msg) {
  const article = document.createElement('article');
  article.className = 'msg assistant';
  article.dataset.msgId = msg.id;

  const head = document.createElement('div');
  head.className = 'msg-head';
  const label = document.createElement('span');
  label.className = 'msg-label';
  label.textContent = 'AI 解析';
  if (msg.modelLabel) {
    const model = document.createElement('span');
    model.className = 'msg-model';
    model.textContent = msg.modelLabel;
    label.appendChild(model);
  }
  const actions = document.createElement('span');
  actions.className = 'msg-actions';
  const copy = document.createElement('button');
  copy.className = 'mini-btn';
  copy.type = 'button';
  copy.dataset.action = 'copy';
  copy.textContent = '复制';
  const retry = document.createElement('button');
  retry.className = 'mini-btn';
  retry.type = 'button';
  retry.dataset.action = 'retry';
  retry.textContent = '重试';
  actions.append(copy, retry);
  head.append(label, actions);

  const body = document.createElement('div');
  body.className = 'msg-body';
  fillAssistantBody(body, msg);
  article.append(head, body);
  syncAssistantExtras(article, msg);
  return article;
}

function syncAssistantExtras(node, msg) {
  const copy = node.querySelector('[data-action="copy"]');
  const retry = node.querySelector('[data-action="retry"]');
  const messages = state.thread?.messages || [];
  const isLast = messages[messages.length - 1]?.id === msg.id;
  copy.hidden = !(msg.text && !msg.streaming);
  retry.hidden = msg.streaming || !(msg.failed || msg.aborted) || !isLast;
}

function refreshAssistantNode(msg) {
  if (!state.thread) return;
  const node = els.messages.querySelector(`[data-msg-id="${CSS.escape(msg.id)}"]`);
  if (!node) return;
  const body = node.querySelector('.msg-body');
  if (body) fillAssistantBody(body, msg);
  syncAssistantExtras(node, msg);
}

function buildMessageElement(msg) {
  if (msg.role === 'user') {
    const bubble = document.createElement('div');
    bubble.className = 'msg user';
    bubble.dataset.msgId = msg.id;
    bubble.textContent = msg.displayText ?? msg.text;
    return bubble;
  }
  return buildAssistantElement(msg);
}

function renderMessages() {
  if (!state.thread) {
    els.messages.replaceChildren();
    return;
  }
  const fragment = document.createDocumentFragment();
  for (const msg of state.thread.messages) fragment.appendChild(buildMessageElement(msg));
  els.messages.replaceChildren(fragment);
  updateComposerState();
}

function isNearBottom() {
  const el = els.main;
  return el.scrollHeight - el.scrollTop - el.clientHeight < 180;
}

function scrollToBottom(force = false) {
  if (!force && !isNearBottom()) return;
  requestAnimationFrame(() => {
    els.main.scrollTop = els.main.scrollHeight;
  });
}

function renderThreadState() {
  const hasThread = Boolean(state.thread);
  els.welcome.hidden = hasThread;
  els.thread.hidden = !hasThread;
  els.composer.hidden = !hasThread;
  els.newChatBtn.hidden = !hasThread;
  if (hasThread) {
    renderCaptureCard();
    renderMessages();
  } else {
    els.messages.replaceChildren();
    els.usageText.textContent = '';
  }
  updateAnalyzeButtons();
  updateComposerState();
}

function updateComposerState() {
  const streaming = Boolean(state.stream);
  els.stopBtn.hidden = !streaming;
  els.sendBtn.hidden = streaming;
  els.questionInput.disabled = streaming;
  if (!streaming) {
    els.sendBtn.disabled = !els.questionInput.value.trim() || !state.thread;
  }
  els.composer.hidden = !state.thread;
  updateAnalyzeButtons();
}

function autosizeInput() {
  const el = els.questionInput;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
}

function scheduleMessageRefresh(msg) {
  state.pendingRenderIds.add(msg.id);
  if (state.renderFrame) return;
  state.renderFrame = requestAnimationFrame(() => {
    state.renderFrame = 0;
    const ids = state.pendingRenderIds;
    state.pendingRenderIds = new Set();
    if (!state.thread) return;
    for (const id of ids) {
      const msg = state.thread.messages.find((m) => m.id === id);
      if (msg) refreshAssistantNode(msg);
    }
    scrollToBottom(false);
  });
}

function setStreamingUI(streaming) {
  updateComposerState();
}

function finishStream(stream, message) {
  if (stream.finished) return;
  stream.finished = true;
  const msg = stream.assistantMsg;
  msg.streaming = false;
  if (message?.failed) msg.failed = true;
  if (!msg.text && !msg.error) {
    if (message?.aborted || msg.aborted) {
      msg.aborted = true;
    } else {
      msg.error = '模型没有返回内容。可以点“重试”，或换一个模型后再试。';
      msg.failed = true;
    }
  }
  if (state.stream === stream) state.stream = null;
  try {
    stream.port.disconnect();
  } catch {
    // already gone
  }
  if (message?.usage) {
    const usage = message.usage;
    if (usage.outputTokens || usage.inputTokens) {
      els.usageText.textContent = `本轮输出 ${nf.format(usage.outputTokens || 0)} tokens`;
    }
  }
  refreshAssistantNode(msg);
  setStreamingUI(false);
  saveThread();
  scrollToBottom(false);
}

function handleStreamMessage(stream, message) {
  if (!message) return;
  if (message.type === 'event') {
    const event = message.event;
    if (!event) return;
    if (event.type === 'text' && event.text) {
      stream.assistantMsg.text += event.text;
      scheduleMessageRefresh(stream.assistantMsg);
    } else if (event.type === 'reasoning' && event.text) {
      stream.assistantMsg.reasoning += event.text;
      scheduleMessageRefresh(stream.assistantMsg);
    } else if (event.type === 'error') {
      stream.assistantMsg.error = event.message || '模型服务返回了错误';
      stream.assistantMsg.failed = true;
      scheduleMessageRefresh(stream.assistantMsg);
    } else if (event.type === 'aborted') {
      stream.assistantMsg.aborted = true;
    }
  } else if (message.type === 'error') {
    stream.assistantMsg.error = message.message || '请求失败';
    stream.assistantMsg.failed = true;
    scheduleMessageRefresh(stream.assistantMsg);
  } else if (message.type === 'done') {
    finishStream(stream, message);
  }
}

async function requestAssistantResponse(assistantMsg) {
  const managed = isManagedMode();
  const profile = getActiveProfile();
  if (!managed && !profile) {
    assistantMsg.error =
      '还没有可用的模型。请先使用邀请码，或到“管理模型”里配置自己的模型。';
    assistantMsg.failed = true;
    assistantMsg.streaming = false;
    refreshAssistantNode(assistantMsg);
    return;
  }

  let apiMessages = getThreadMessagesForApi(assistantMsg.id);
  if (managed && !state.managed.upstream?.vision) {
    apiMessages = apiMessages.map((message) => ({ ...message, images: [] }));
  }
  const requestId = randomId();
  const port = chrome.runtime.connect({ name: 'kg-chat' });
  const stream = {
    port,
    requestId,
    assistantMsg,
    finished: false,
  };

  assistantMsg.streaming = true;
  assistantMsg.error = '';
  assistantMsg.aborted = false;
  assistantMsg.failed = false;
  assistantMsg.modelLabel = currentModelLabel();
  state.stream = stream;
  updateComposerState();
  refreshAssistantNode(assistantMsg);
  scrollToBottom(true);

  port.onMessage.addListener((message) => {
    if (!message || message.requestId !== requestId) return;
    handleStreamMessage(stream, message);
  });

  port.onDisconnect.addListener(() => {
    if (stream.finished || state.stream !== stream) return;
    stream.finished = true;
    const msg = stream.assistantMsg;
    msg.streaming = false;
    if (!msg.text) {
      msg.error = '连接意外中断，请点“重试”。';
      msg.failed = true;
    } else {
      msg.error = '连接中断，上面的回答可能不完整。';
      msg.failed = true;
    }
    state.stream = null;
    refreshAssistantNode(msg);
    updateComposerState();
    saveThread();
  });

  port.postMessage(
    managed
      ? {
          type: 'start',
          requestId,
          mode: 'managed',
          system: buildSystemPrompt(''),
          messages: apiMessages,
        }
      : {
          type: 'start',
          requestId,
          profileId: profile.id,
          system: buildSystemPrompt(profile.extraInstructions),
          messages: apiMessages,
        },
  );
}

function stopStreaming() {
  const stream = state.stream;
  if (!stream) return;
  stream.finished = true;
  state.stream = null;
  try {
    stream.port.disconnect();
  } catch {
    // ignore
  }
  const msg = stream.assistantMsg;
  msg.streaming = false;
  msg.aborted = true;
  refreshAssistantNode(msg);
  updateComposerState();
  saveThread();
}

function sendFollowUp() {
  if (state.stream || !state.thread) return;
  const text = els.questionInput.value.trim();
  if (!text) return;
  if (!isManagedMode() && !getActiveProfile()) {
    showNotice('还没有可用的模型。请先使用邀请码，或配置自己的模型。');
    return;
  }
  const user = {
    id: randomId(),
    role: 'user',
    text,
    displayText: text,
  };
  const assistant = makeAssistantMessage(currentModelLabel());
  state.thread.messages.push(user, assistant);
  els.questionInput.value = '';
  autosizeInput();
  renderMessages();
  scrollToBottom(true);
  requestAssistantResponse(assistant);
}

function retryAssistant(msgId) {
  if (state.stream || !state.thread) return;
  const index = state.thread.messages.findIndex((m) => m.id === msgId);
  if (index === -1) return;
  const msg = state.thread.messages[index];
  if (msg.role !== 'assistant' || !(msg.failed || msg.aborted)) return;
  if (index !== state.thread.messages.length - 1) return;
  state.thread.messages.splice(index, 1);
  const assistant = makeAssistantMessage(currentModelLabel());
  state.thread.messages.push(assistant);
  renderMessages();
  requestAssistantResponse(assistant);
}

async function startCaptureAndAnalyze({ onlyIfPending = false } = {}) {
  if (state.busyCapture) return;
  state.busyCapture = true;
  updateAnalyzeButtons();
  let started = false;
  try {
    const tabId = await getActiveTabId();
    if (!tabId) {
      showNotice('找不到当前标签页，请刷新后再试。');
      return;
    }
    state.tabId = tabId;

    const pendingResponse = await chrome.runtime.sendMessage({
      type: 'KG_CHECK_PENDING',
      tabId,
    });
    if (onlyIfPending && !pendingResponse?.pending) return;

    const profile = getActiveProfile();
    if (!isManagedMode() && !profile) {
      showNotice('还没有可用的模型。请先点“使用邀请码”，或配置自己的模型。');
      return;
    }

    hideNotice();
    showProgress(true, '正在读取当前页面文字和画面…');
    if (state.stream) stopStreaming();

    const response = await chrome.runtime.sendMessage({ type: 'KG_CAPTURE_TAB', tabId });
    if (!response?.ok) {
      showNotice(response?.error || '读取当前页面失败。');
      return;
    }

    const capture = response.capture;
    if (capture.screenshotError && !capture.image && !capture.text) {
      showNotice(`读取当前页面失败：${capture.screenshotError}`);
      return;
    }
    if (!capture.text && !capture.image) {
      showNotice('这个页面没有读取到文字或画面。请把题目滚动到屏幕中再试。');
      return;
    }
    if (!capture.text && !isVisionActive()) {
      showNotice('没有提取到可见文字，而当前模型是纯文字模型。请换用支持图片的视觉模型，或把题目滚动到屏幕中再试。');
      return;
    }
    if (capture.screenshotError) {
      // Text is still usable; keep going, but do not hide the limitation.
      showToast('未能截取画面，本次仅用页面文字解析。', 2600);
    }

    state.thread = newThread(capture);
    started = true;
    renderThreadState();
    const assistant = state.thread.messages[state.thread.messages.length - 1];
    await requestAssistantResponse(assistant);
    saveThread();
  } catch (error) {
    const message = String(error?.message || error || '读取失败');
    if (/Receiving end does not exist|Could not establish connection/i.test(message)) {
      showNotice('扩展后台暂不可用，请刷新页面或重新打开侧边栏后再试。');
    } else {
      showNotice(message);
    }
  } finally {
    state.busyCapture = false;
    showProgress(false);
    updateAnalyzeButtons();
  }

  if (started) scrollToBottom(true);
}

function newChat() {
  if (!state.thread && !state.stream) return;
  if (state.stream) stopStreaming();
  state.thread = null;
  els.usageText.textContent = '';
  renderThreadState();
  deleteSavedThread(state.tabId);
  showToast('已开始新对话');
}

async function switchTab(tabId) {
  if (state.tabId === tabId) return;
  if (state.stream) stopStreaming();
  await saveThread();
  state.tabId = tabId;
  await loadThreadForTab(tabId);
  renderThreadState();
}

function addCommonListeners() {
  els.settingsBtn.addEventListener('click', () => {
    if (isManagedMode()) openInvite();
    else openOptions();
  });
  els.manageModelsBtn.addEventListener('click', () => {
    if (isManagedMode()) openInvite();
    else openOptions();
  });
  els.configureBtn.addEventListener('click', openOptions);
  els.useInviteBtn.addEventListener('click', openInvite);
  els.noticeCloseBtn.addEventListener('click', hideNotice);
  els.analyzeWelcomeBtn.addEventListener('click', () => startCaptureAndAnalyze());
  els.reanalyzeBtn.addEventListener('click', () => startCaptureAndAnalyze());
  els.newChatBtn.addEventListener('click', newChat);
  els.sendBtn.addEventListener('click', sendFollowUp);
  els.stopBtn.addEventListener('click', stopStreaming);

  els.modelSelect.addEventListener('change', async () => {
    const id = els.modelSelect.value;
    if (!id || id === 'managed') return;
    const response = await chrome.runtime.sendMessage({ type: 'KG_SET_ACTIVE', profileId: id });
    if (response?.ok) {
      state.settings = response.settings;
      updateModelUI();
      const p = getActiveProfile();
      if (p) showToast(`已切换到 ${p.name}`);
    } else if (response?.error) {
      showNotice(response.error);
    }
  });

  els.questionInput.addEventListener('input', () => {
    autosizeInput();
    updateComposerState();
  });
  els.questionInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      sendFollowUp();
    }
  });

  els.messages.addEventListener('click', async (event) => {
    const button = event.target.closest?.('button[data-action]');
    if (!button || !state.thread) return;
    const msgId = button.closest('[data-msg-id]')?.dataset.msgId;
    const msg = state.thread.messages.find((m) => m.id === msgId);
    if (!msg) return;
    if (button.dataset.action === 'copy') {
      try {
        await navigator.clipboard.writeText(msg.text);
        showToast('已复制解析内容');
      } catch {
        showToast('复制失败，请手动选择文本');
      }
    } else if (button.dataset.action === 'retry') {
      retryAssistant(msgId);
    }
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes[SETTINGS_KEY]) {
      applySettingsFromStorage(changes[SETTINGS_KEY].newValue);
    }
    if (areaName === 'local' && changes[MANAGED_KEY]) {
      reloadManagedStatus().catch(() => {});
    }
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || message.type !== 'KG_TRIGGER_CAPTURE') return false;
    const tabId = Number(message.tabId) || null;
    (async () => {
      if (!fixedTabId && tabId && state.tabId !== tabId) {
        await switchTab(tabId);
      }
      await startCaptureAndAnalyze({ onlyIfPending: true });
    })();
    return false;
  });

  if (!fixedTabId) {
    chrome.tabs.onActivated.addListener(({ tabId }) => {
      switchTab(tabId).catch(() => {});
    });
  }
}

async function init() {
  els.questionInput.placeholder = FOLLOW_UP_HINT;
  addCommonListeners();
  await reloadSettings();
  await reloadManagedStatus();
  state.tabId = await getActiveTabId();
  await loadThreadForTab(state.tabId);
  renderThreadState();
  autosizeInput();
  // A click on the floating page pill sets this pending flag before opening
  // the side panel.  On a cold panel load, this is what kicks off analysis.
  await startCaptureAndAnalyze({ onlyIfPending: true });
}

init().catch((error) => {
  showNotice(String(error?.message || error || '初始化失败'));
});

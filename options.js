import {
  PROVIDER_PRESETS,
  SETTINGS_KEY,
  makeProfileFromPreset,
  normalizeProfile,
  normalizeSettings,
  presetById,
  stripTrailingSlash,
} from './shared/providers.js';

const $ = (id) => document.getElementById(id);
const els = {
  profileList: $('profileList'),
  emptyProfiles: $('emptyProfiles'),
  emptyAddBtn: $('emptyAddBtn'),
  addProfileBtn: $('addProfileBtn'),
  noEditor: $('noEditor'),
  profileForm: $('profileForm'),
  formEyebrow: $('formEyebrow'),
  formTitle: $('formTitle'),
  activeBadge: $('activeBadge'),
  presetSelect: $('presetSelect'),
  presetHint: $('presetHint'),
  nameInput: $('nameInput'),
  protocolSelect: $('protocolSelect'),
  modelInput: $('modelInput'),
  baseUrlInput: $('baseUrlInput'),
  endpointHint: $('endpointHint'),
  apiKeyInput: $('apiKeyInput'),
  toggleKeyBtn: $('toggleKeyBtn'),
  visionInput: $('visionInput'),
  maxTokensInput: $('maxTokensInput'),
  extraInstructionsInput: $('extraInstructionsInput'),
  saveBtn: $('saveBtn'),
  testBtn: $('testBtn'),
  activateBtn: $('activateBtn'),
  deleteBtn: $('deleteBtn'),
  testResult: $('testResult'),
  toast: $('toast'),
};

let settings = normalizeSettings(undefined);
let editingId = null;
let editingIsNew = true;
let toastTimer = 0;

function randomId() {
  return crypto.randomUUID ? crypto.randomUUID() : `profile-${Date.now()}-${Math.random()}`;
}

function showToast(text, duration = 2000) {
  clearTimeout(toastTimer);
  els.toast.textContent = text;
  els.toast.hidden = false;
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, duration);
}

function currentProfile() {
  return settings.profiles.find((p) => p.id === editingId) || null;
}

function clearTestResult() {
  els.testResult.hidden = true;
  els.testResult.className = 'test-result';
  els.testResult.textContent = '';
}

function setTestResult(kind, text) {
  els.testResult.className = `test-result ${kind}`;
  els.testResult.textContent = text;
  els.testResult.hidden = false;
}

function updateEndpointHint() {
  const protocol = els.protocolSelect.value;
  const base = stripTrailingSlash(els.baseUrlInput.value);
  const suffix = protocol === 'anthropic' ? '/messages' : '/chat/completions';
  if (!base) {
    els.endpointHint.textContent =
      protocol === 'anthropic'
        ? '将请求：{Base URL}/messages（Anthropic Messages 格式）'
        : '将请求：{Base URL}/chat/completions（OpenAI 兼容格式）';
    return;
  }
  try {
    new URL(base);
    const path = new URL(base).pathname;
    els.endpointHint.textContent = path.endsWith(suffix)
      ? `将请求：${base}`
      : `将请求：${base}${suffix}`;
  } catch {
    els.endpointHint.textContent = '请输入完整的 http:// 或 https:// 地址';
  }
}

function fillForm(profile) {
  els.nameInput.value = profile.name || '';
  els.protocolSelect.value = profile.protocol === 'anthropic' ? 'anthropic' : 'openai';
  els.modelInput.value = profile.model || '';
  els.baseUrlInput.value = profile.baseUrl || '';
  els.apiKeyInput.value = profile.apiKey || '';
  els.apiKeyInput.type = 'password';
  els.toggleKeyBtn.textContent = '显示';
  els.visionInput.checked = Boolean(profile.vision);
  els.maxTokensInput.value = String(profile.maxTokens || 4096);
  els.extraInstructionsInput.value = profile.extraInstructions || '';
  updateEndpointHint();
}

function readForm() {
  const existing = currentProfile();
  return normalizeProfile(
    {
      id: existing?.id || editingId || randomId(),
      name: els.nameInput.value,
      protocol: els.protocolSelect.value,
      baseUrl: els.baseUrlInput.value,
      model: els.modelInput.value,
      apiKey: els.apiKeyInput.value,
      vision: els.visionInput.checked,
      maxTokens: els.maxTokensInput.value,
      extraInstructions: els.extraInstructionsInput.value,
      createdAt: existing?.createdAt,
    },
    existing?.id,
  );
}

function validateForm() {
  const draft = readForm();
  if (!draft.name) {
    showToast('请填写配置名称');
    els.nameInput.focus();
    return null;
  }
  if (!draft.baseUrl) {
    showToast('请填写 Base URL');
    els.baseUrlInput.focus();
    return null;
  }
  try {
    const parsed = new URL(draft.baseUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('protocol');
  } catch {
    showToast('Base URL 需要是完整的 http(s) 地址');
    els.baseUrlInput.focus();
    return null;
  }
  if (!draft.model) {
    showToast('请填写模型 ID');
    els.modelInput.focus();
    return null;
  }
  return draft;
}

function renderProfileList() {
  const hasProfiles = settings.profiles.length > 0;
  els.emptyProfiles.hidden = hasProfiles;
  els.profileList.hidden = !hasProfiles;
  els.profileList.replaceChildren();
  if (!hasProfiles) return;

  for (const profile of settings.profiles) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'profile-item';
    if (profile.id === editingId) item.classList.add('selected');
    item.title = profile.name;

    const main = document.createElement('span');
    main.className = 'profile-main';
    const name = document.createElement('span');
    name.className = 'profile-name';
    if (settings.activeId === profile.id) {
      const dot = document.createElement('span');
      dot.className = 'active-dot';
      dot.title = '当前使用';
      name.appendChild(dot);
    }
    const nameText = document.createElement('span');
    nameText.className = 'name-text';
    nameText.textContent = profile.name;
    name.appendChild(nameText);
    const model = document.createElement('span');
    model.className = 'profile-model';
    model.textContent = profile.model || '未填写模型';
    main.append(name, model);

    const tag = document.createElement('span');
    tag.className = 'profile-tag';
    tag.textContent = profile.protocol === 'anthropic' ? 'Anthropic' : 'OpenAI 兼容';
    item.append(main, tag);
    item.addEventListener('click', () => openProfile(profile.id));
    els.profileList.appendChild(item);
  }
}

function openProfile(id) {
  const profile = settings.profiles.find((p) => p.id === id);
  if (!profile) return;
  editingId = id;
  editingIsNew = false;
  els.noEditor.hidden = true;
  els.profileForm.hidden = false;
  els.formEyebrow.textContent = '编辑配置';
  els.formTitle.textContent = '编辑模型';
  els.presetSelect.value = '';
  els.presetHint.textContent = '需要换服务商时，可在上方选择预设重新填入地址。';
  fillForm(profile);
  els.activeBadge.hidden = settings.activeId !== id;
  els.activateBtn.hidden = settings.activeId === id;
  els.activateBtn.textContent = '设为当前使用';
  els.deleteBtn.hidden = false;
  clearTestResult();
  renderProfileList();
}

function startNewProfile(presetId = 'custom-openai') {
  const preset = presetById(presetId) || presetById('custom-openai');
  const draft = makeProfileFromPreset(preset.id);
  editingId = null;
  editingIsNew = true;
  els.noEditor.hidden = true;
  els.profileForm.hidden = false;
  els.formEyebrow.textContent = '新增配置';
  els.formTitle.textContent = '新增模型';
  fillForm(draft);
  els.activeBadge.hidden = true;
  els.activateBtn.hidden = false;
  els.activateBtn.textContent = '保存并设为当前';
  els.deleteBtn.hidden = true;
  els.presetSelect.value = preset.id;
  applyPresetHint(preset.id);
  clearTestResult();
  renderProfileList();
}

function applyPresetHint(presetId) {
  const preset = presetById(presetId);
  els.presetHint.textContent = preset?.hint || '选择后会自动填入接口类型、Base URL 和建议的模型 ID。';
}

function applyPreset(presetId) {
  const preset = presetById(presetId);
  if (!preset) {
    applyPresetHint('');
    return;
  }
  if (editingIsNew || !els.nameInput.value.trim()) els.nameInput.value = preset.name;
  els.protocolSelect.value = preset.protocol;
  els.baseUrlInput.value = preset.baseUrl;
  els.modelInput.value = preset.model;
  els.visionInput.checked = Boolean(preset.vision);
  applyPresetHint(presetId);
  updateEndpointHint();
  clearTestResult();
}

async function saveProfile({ activate = false } = {}) {
  const draft = validateForm();
  if (!draft) return null;

  let id = editingId;
  if (!id) {
    id = draft.id;
    draft.id = id;
  }
  const index = settings.profiles.findIndex((p) => p.id === id);
  if (index === -1) {
    draft.createdAt = Date.now();
    settings.profiles.push(draft);
  } else {
    settings.profiles[index] = draft;
  }
  if (activate || !settings.activeId) settings.activeId = id;
  settings = normalizeSettings(settings);
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
  editingId = id;
  editingIsNew = false;
  openProfile(id);
  showToast('配置已保存');
  return id;
}

async function handleActivate() {
  const saved = await saveProfile({ activate: true });
  if (saved) showToast('已设为当前使用');
}

async function handleDelete() {
  if (!editingId) return;
  const profile = currentProfile();
  if (!profile) return;
  const message =
    settings.activeId === profile.id
      ? `确定删除“${profile.name}”吗？它是当前正在使用的模型，删除后需要选择其他模型。`
      : `确定删除“${profile.name}”吗？`;
  if (!window.confirm(message)) return;

  settings.profiles = settings.profiles.filter((p) => p.id !== editingId);
  if (settings.activeId === editingId) {
    settings.activeId = settings.profiles[0]?.id || null;
  }
  settings = normalizeSettings(settings);
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
  editingId = null;
  if (settings.profiles.length > 0) {
    openProfile(settings.activeId || settings.profiles[0].id);
  } else {
    renderProfileList();
    startNewProfile('deepseek');
  }
  showToast('配置已删除');
}

async function handleTest() {
  const draft = validateForm();
  if (!draft) return;
  clearTestResult();
  els.testBtn.disabled = true;
  const original = els.testBtn.textContent;
  els.testBtn.textContent = '正在测试…';
  setTestResult('', '正在连接模型服务，请稍候…');
  try {
    const response = await chrome.runtime.sendMessage({
      type: 'KG_TEST_PROFILE',
      profile: draft,
    });
    if (response?.ok) {
      setTestResult('success', `连接成功。模型回复：${response.reply || '（无文本）'}`);
    } else {
      setTestResult('error', `连接失败：${response?.error || '未知错误'}`);
    }
  } catch (error) {
    setTestResult('error', `连接失败：${String(error?.message || error)}`);
  } finally {
    els.testBtn.disabled = false;
    els.testBtn.textContent = original;
  }
}

function populatePresets() {
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = '选择预设，快速填入（可选）';
  els.presetSelect.appendChild(placeholder);
  for (const preset of PROVIDER_PRESETS) {
    const option = document.createElement('option');
    option.value = preset.id;
    option.textContent = preset.name;
    els.presetSelect.appendChild(option);
  }
}

function addListeners() {
  els.addProfileBtn.addEventListener('click', () => startNewProfile('custom-openai'));
  els.emptyAddBtn.addEventListener('click', () => startNewProfile('deepseek'));
  els.presetSelect.addEventListener('change', () => applyPreset(els.presetSelect.value));
  els.protocolSelect.addEventListener('change', updateEndpointHint);
  els.baseUrlInput.addEventListener('input', () => {
    clearTestResult();
    updateEndpointHint();
  });
  els.modelInput.addEventListener('input', clearTestResult);
  els.apiKeyInput.addEventListener('input', clearTestResult);
  els.toggleKeyBtn.addEventListener('click', () => {
    const showing = els.apiKeyInput.type === 'text';
    els.apiKeyInput.type = showing ? 'password' : 'text';
    els.toggleKeyBtn.textContent = showing ? '显示' : '隐藏';
  });

  els.profileForm.addEventListener('submit', (event) => {
    event.preventDefault();
    saveProfile({ activate: false }).catch((error) => showToast(String(error?.message || error)));
  });
  els.testBtn.addEventListener('click', handleTest);
  els.activateBtn.addEventListener('click', () => {
    handleActivate().catch((error) => showToast(String(error?.message || error)));
  });
  els.deleteBtn.addEventListener('click', () => {
    handleDelete().catch((error) => showToast(String(error?.message || error)));
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes[SETTINGS_KEY]) return;
    settings = normalizeSettings(changes[SETTINGS_KEY].newValue);
    if (editingId) {
      els.activeBadge.hidden = settings.activeId !== editingId;
      els.activateBtn.hidden = settings.activeId === editingId;
    }
    renderProfileList();
  });
}

async function init() {
  populatePresets();
  addListeners();
  const result = await chrome.storage.local.get(SETTINGS_KEY);
  settings = normalizeSettings(result[SETTINGS_KEY]);
  renderProfileList();
  if (settings.profiles.length > 0) {
    openProfile(settings.activeId || settings.profiles[0].id);
  } else {
    startNewProfile('deepseek');
  }
}

init().catch((error) => showToast(String(error?.message || error || '加载设置失败')));

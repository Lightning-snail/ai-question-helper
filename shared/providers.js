/**
 * Provider definitions, request building and response parsing shared by the
 * service worker, options page and side panel.
 *
 * The extension deliberately speaks the two most common wire protocols:
 *   - OpenAI-compatible: POST {baseUrl}/chat/completions
 *   - Anthropic Messages: POST {baseUrl}/messages
 */

export const SETTINGS_KEY = 'kg_settings_v1';
export const MANAGED_KEY = 'kg_managed_v1';
export const INSTALL_ID_KEY = 'kg_install_id';
export const PENDING_PREFIX = 'kg_pending_';
export const THREAD_PREFIX = 'kg_thread_';

export const PROVIDER_PRESETS = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    vision: false,
    hint: '官方开放平台。需要视觉能力时可改用支持图片的模型，并勾选“支持图片”。',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    vision: true,
    hint: '也可填写任意 OpenAI 兼容网关的地址。',
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-sonnet-4-5',
    vision: true,
    hint: '走 Anthropic Messages 接口（不是 OpenAI 兼容格式）。',
  },
  {
    id: 'ark',
    name: '火山方舟',
    protocol: 'openai',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    model: '',
    vision: false,
    hint: '模型 ID 填控制台里的推理接入点 ID 或当前可用的模型名；使用视觉模型时请勾选“支持图片”。',
  },
  {
    id: 'qwen',
    name: '通义千问',
    protocol: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
    vision: false,
    hint: '使用 qwen-vl 等视觉模型时请勾选“支持图片”。',
  },
  {
    id: 'kimi',
    name: 'Kimi',
    protocol: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
    model: 'moonshot-v1-8k',
    vision: false,
    hint: '模型名以 Moonshot 开放平台当前可用的模型列表为准。',
  },
  {
    id: 'zhipu',
    name: '智谱',
    protocol: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4-plus',
    vision: false,
    hint: '模型名以智谱开放平台当前可用的模型列表为准。',
  },
  {
    id: 'siliconflow',
    name: 'SiliconFlow',
    protocol: 'openai',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: '',
    vision: false,
    hint: '模型 ID 通常形如“组织名/模型名”，例如 deepseek-ai/DeepSeek-V3。',
  },
  {
    id: 'ollama',
    name: '本地 Ollama',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: '',
    vision: false,
    hint: '本机运行，API Key 可留空；模型名与 ollama list 中显示的一致。',
  },
  {
    id: 'custom-openai',
    name: '自定义：OpenAI 兼容',
    protocol: 'openai',
    baseUrl: '',
    model: '',
    vision: false,
    hint: '适用于任何提供 /chat/completions 并且兼容 OpenAI 消息格式的服务。',
  },
  {
    id: 'custom-anthropic',
    name: '自定义：Anthropic Messages',
    protocol: 'anthropic',
    baseUrl: '',
    model: '',
    vision: true,
    hint: '适用于任何提供 /messages 并且兼容 Anthropic 消息格式的服务。',
  },
];

export const PROTOCOL_LABELS = {
  openai: 'OpenAI 兼容',
  anthropic: 'Anthropic Messages',
};

export function safeProfileId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `profile-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function defaultSettings() {
  return { profiles: [], activeId: null };
}

export function stripTrailingSlash(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

export function normalizeProfile(raw, fallbackId) {
  const id = String(raw?.id || fallbackId || safeProfileId());
  const protocol = raw?.protocol === 'anthropic' ? 'anthropic' : 'openai';
  const maxTokens = Number.parseInt(raw?.maxTokens, 10);
  return {
    id,
    name: String(raw?.name || '未命名模型').trim().slice(0, 80),
    protocol,
    baseUrl: stripTrailingSlash(raw?.baseUrl),
    model: String(raw?.model || '').trim(),
    apiKey: String(raw?.apiKey || '').trim(),
    vision: Boolean(raw?.vision),
    maxTokens: Number.isFinite(maxTokens) ? Math.min(16384, Math.max(64, maxTokens)) : 4096,
    extraInstructions: String(raw?.extraInstructions || '').trim().slice(0, 4000),
    createdAt: Number(raw?.createdAt) || Date.now(),
  };
}

export function normalizeSettings(raw) {
  const profiles = Array.isArray(raw?.profiles)
    ? raw.profiles.filter(Boolean).map((p) => normalizeProfile(p))
    : [];
  let activeId = raw?.activeId ? String(raw.activeId) : null;
  if (!profiles.some((p) => p.id === activeId)) activeId = profiles[0]?.id || null;
  return { profiles, activeId };
}

/** Settings safe to hand to UI code: never carry API keys. */
export function publicProfile(profile) {
  return {
    id: profile.id,
    name: profile.name,
    protocol: profile.protocol,
    baseUrl: profile.baseUrl,
    model: profile.model,
    vision: profile.vision,
    hasKey: Boolean(profile.apiKey),
    maxTokens: profile.maxTokens,
    extraInstructions: profile.extraInstructions,
    createdAt: profile.createdAt,
  };
}

export function publicSettings(settings) {
  return {
    profiles: settings.profiles.map(publicProfile),
    activeId: settings.activeId,
  };
}

export function presetById(id) {
  return PROVIDER_PRESETS.find((p) => p.id === id) || null;
}

export function makeProfileFromPreset(presetId, id) {
  const preset = presetById(presetId) || PROVIDER_PRESETS[0];
  return normalizeProfile(
    {
      id,
      name: preset.name,
      protocol: preset.protocol,
      baseUrl: preset.baseUrl,
      model: preset.model,
      apiKey: '',
      vision: preset.vision,
      maxTokens: 4096,
      extraInstructions: '',
    },
    id,
  );
}

function endpointUrl(baseUrl, suffix) {
  const base = stripTrailingSlash(baseUrl);
  if (!base) throw new Error('缺少 Base URL');
  if (new URL(base).pathname.endsWith(suffix)) return base;
  return `${base}${suffix}`;
}

function textOfPart(part) {
  if (typeof part === 'string') return part;
  if (Array.isArray(part)) return part.map(textOfPart).filter(Boolean).join('');
  if (part && typeof part === 'object') {
    if (typeof part.text === 'string') return part.text;
    if (typeof part.content === 'string') return part.content;
  }
  return '';
}

function normalizeMessageText(message) {
  return typeof message?.text === 'string' ? message.text : textOfPart(message?.content);
}

function cleanMessages(messages) {
  const out = [];
  for (const raw of messages || []) {
    const role = raw?.role === 'assistant' ? 'assistant' : 'user';
    const text = normalizeMessageText(raw);
    if (!text && !(raw?.images && raw.images.length)) continue;
    out.push({
      role,
      text,
      images: Array.isArray(raw?.images) ? raw.images.filter((x) => typeof x === 'string') : [],
    });
  }
  return out;
}

/** Merge back-to-back messages with the same role (required by Anthropic). */
function mergeSameRole(messages) {
  const out = [];
  for (const msg of messages) {
    const prev = out[out.length - 1];
    if (prev && prev.role === msg.role) {
      prev.text = [prev.text, msg.text].filter(Boolean).join('\n\n');
      prev.images = [...prev.images, ...msg.images];
    } else {
      out.push({ role: msg.role, text: msg.text, images: [...msg.images] });
    }
  }
  return out;
}

/**
 * Build a request object for either provider protocol.
 * @param {object} profile
 * @param {{system?: string, messages: Array<{role:string,text:string,images?:string[]}>, stream?: boolean, maxTokens?: number}} options
 */
export function buildChatRequest(profile, options) {
  const p = normalizeProfile(profile);
  if (!p.baseUrl) throw new Error('缺少 Base URL');
  if (!p.model) throw new Error('缺少模型 ID');

  const messages = mergeSameRole(cleanMessages(options?.messages));
  const stream = options?.stream !== false;
  const maxTokens = Number(options?.maxTokens) || p.maxTokens || 4096;
  const system = String(options?.system || '').trim();

  if (p.protocol === 'anthropic') {
    const url = endpointUrl(p.baseUrl, '/messages');
    const wireMessages = messages.map((m) => {
      const content = [];
      if (p.vision) {
        for (const image of m.images) {
          const match = /^data:([^;,]+);base64,(.*)$/s.exec(image);
          if (!match) continue;
          content.push({
            type: 'image',
            source: { type: 'base64', media_type: match[1], data: match[2] },
          });
        }
      }
      if (m.text) content.push({ type: 'text', text: m.text });
      if (content.length === 0) content.push({ type: 'text', text: '（空）' });
      return { role: m.role, content };
    });
    return {
      protocol: 'anthropic',
      url,
      headers: {
        'content-type': 'application/json',
        'x-api-key': p.apiKey || '',
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: {
        model: p.model,
        max_tokens: maxTokens,
        system,
        messages: wireMessages,
        stream,
      },
    };
  }

  const url = endpointUrl(p.baseUrl, '/chat/completions');
  const wireMessages = [];
  if (system) wireMessages.push({ role: 'system', content: system });
  for (const m of messages) {
    if (p.vision && m.images.length) {
      const content = [];
      if (m.text) content.push({ type: 'text', text: m.text });
      for (const image of m.images) {
        content.push({ type: 'image_url', image_url: { url: image } });
      }
      wireMessages.push({ role: m.role, content });
    } else {
      wireMessages.push({ role: m.role, content: m.text });
    }
  }
  const headers = { 'content-type': 'application/json' };
  if (p.apiKey) headers.authorization = `Bearer ${p.apiKey}`;
  return {
    protocol: 'openai',
    url,
    headers,
    body: {
      model: p.model,
      messages: wireMessages,
      stream,
      max_tokens: maxTokens,
    },
  };
}

/** Incremental Server-Sent Events parser. */
export class SSEParser {
  constructor() {
    this.buffer = '';
    this.eventName = '';
    this.dataLines = [];
  }

  feed(chunk) {
    this.buffer += String(chunk || '');
    return this.#drain(false);
  }

  flush() {
    return this.#drain(true);
  }

  #drain(final) {
    const events = [];
    let index;
    while ((index = this.buffer.indexOf('\n')) !== -1) {
      let line = this.buffer.slice(0, index);
      this.buffer = this.buffer.slice(index + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      this.#line(line, events);
    }
    if (final && this.buffer) {
      let line = this.buffer;
      this.buffer = '';
      if (line.endsWith('\r')) line = line.slice(0, -1);
      this.#line(line, events);
    }
    if (final) {
      this.#line('', events);
    }
    return events;
  }

  #line(line, events) {
    if (line === '') {
      if (this.dataLines.length || this.eventName) {
        events.push({ event: this.eventName || 'message', data: this.dataLines.join('\n') });
      }
      this.eventName = '';
      this.dataLines = [];
      return;
    }
    if (line.startsWith(':')) return;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') this.eventName = value;
    else if (field === 'data') this.dataLines.push(value);
  }
}

function messageFromError(error) {
  if (!error) return '请求失败';
  if (typeof error === 'string') return error;
  if (typeof error.message === 'string') return error.message;
  if (typeof error.error === 'string') return error.error;
  if (error.error && typeof error.error.message === 'string') return error.error.message;
  try {
    return JSON.stringify(error).slice(0, 800);
  } catch {
    return '请求失败';
  }
}

export function errorMessageFromResponse(text) {
  const raw = String(text || '').trim();
  if (!raw) return '服务端返回了空响应';
  try {
    const json = JSON.parse(raw);
    return messageFromError(json?.error || json?.message || json);
  } catch {
    return raw.slice(0, 800);
  }
}

/**
 * Turn one decoded provider JSON payload into normalized stream events:
 * text / reasoning / usage / finish / error.
 */
export function parseStreamPayload(protocol, payload) {
  const out = [];
  if (!payload || typeof payload !== 'object') return out;

  if (protocol === 'anthropic') {
    if (payload.type === 'error') {
      out.push({ type: 'error', message: messageFromError(payload.error || payload) });
    } else if (payload.type === 'message_start') {
      const usage = payload.message?.usage;
      if (usage) {
        out.push({
          type: 'usage',
          usage: {
            inputTokens: Number(usage.input_tokens) || 0,
            outputTokens: Number(usage.output_tokens) || 0,
          },
        });
      }
    } else if (payload.type === 'content_block_start') {
      const block = payload.content_block;
      if (block?.type === 'text' && block.text) out.push({ type: 'text', text: block.text });
    } else if (payload.type === 'content_block_delta') {
      const delta = payload.delta || {};
      if (delta.type === 'text_delta' && delta.text) out.push({ type: 'text', text: delta.text });
      else if (delta.type === 'thinking_delta' && delta.thinking) {
        out.push({ type: 'reasoning', text: delta.thinking });
      }
    } else if (payload.type === 'message_delta') {
      if (payload.delta?.stop_reason) {
        out.push({ type: 'finish', reason: String(payload.delta.stop_reason) });
      }
      if (payload.usage) {
        out.push({
          type: 'usage',
          usage: {
            inputTokens: Number(payload.usage.input_tokens) || 0,
            outputTokens: Number(payload.usage.output_tokens) || 0,
          },
        });
      }
    }
    return out;
  }

  if (payload.error) {
    out.push({ type: 'error', message: messageFromError(payload.error) });
    return out;
  }
  if (payload.usage) {
    out.push({
      type: 'usage',
      usage: {
        inputTokens: Number(payload.usage.prompt_tokens ?? payload.usage.input_tokens) || 0,
        outputTokens: Number(payload.usage.completion_tokens ?? payload.usage.output_tokens) || 0,
      },
    });
  }
  const choice = payload.choices?.[0];
  if (choice) {
    const delta = choice.delta || choice.message || {};
    const text = textOfPart(delta.content);
    if (text) out.push({ type: 'text', text });
    const reasoning = textOfPart(
      delta.reasoning_content ?? delta.reasoning ?? delta.reasoning_text ?? '',
    );
    if (reasoning) out.push({ type: 'reasoning', text: reasoning });
    if (choice.finish_reason) out.push({ type: 'finish', reason: String(choice.finish_reason) });
  }
  return out;
}

/** Extract plain text from a non-streaming provider response. */
export function textFromJsonResponse(protocol, payload) {
  if (protocol === 'anthropic') {
    const blocks = Array.isArray(payload?.content) ? payload.content : [];
    return blocks
      .filter((b) => b?.type === 'text')
      .map((b) => b.text || '')
      .join('');
  }
  return textOfPart(payload?.choices?.[0]?.message?.content ?? payload?.choices?.[0]?.text ?? '');
}

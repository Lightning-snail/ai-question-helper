/**
 * HTTP application for the invite-code model proxy.
 *
 * Endpoints:
 *   GET  /api/health
 *   POST /api/activate   { code, installId } -> device token
 *   GET  /api/me         Authorization: Bearer <device token>
 *   POST /api/chat       Authorization: Bearer <device token>
 *
 * The upstream model API key stays in this process. The extension only ever
 * receives a device token and a normalized SSE stream.
 */
import http from 'node:http';
import {
  SSEParser,
  buildChatRequest,
  errorMessageFromResponse,
  parseStreamPayload,
  textFromJsonResponse,
} from '../shared/providers.js';
import { dayKey, hashCode, hashToken, normalizeInviteCode } from './store.mjs';

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function setCors(res) {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
  res.setHeader('access-control-allow-headers', 'authorization, content-type');
  res.setHeader('access-control-max-age', '600');
}

function sendJson(res, status, payload) {
  if (res.headersSent) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendError(res, error) {
  if (res.headersSent) return;
  const status = error instanceof HttpError ? error.status : 500;
  const code = error instanceof HttpError ? error.code : 'INTERNAL_ERROR';
  const message =
    error instanceof HttpError ? error.message : '服务端内部错误，请查看服务端日志。';
  sendJson(res, status, { ok: false, error: { code, message } });
}

function readJsonBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new HttpError(413, 'BODY_TOO_LARGE', '请求体太大。'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'INVALID_JSON', '请求体不是合法 JSON。'));
      }
    });
    req.on('error', (error) => reject(error));
  });
}

function bearerToken(req) {
  const header = String(req.headers.authorization || '');
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : '';
}

function publicModels(config) {
  return config.models.map((model) => ({
    id: model.id,
    name: model.name,
    model: model.model,
    vision: Boolean(model.vision),
    maxTokens: Number(model.maxTokens) || 4096,
  }));
}

function findModel(config, modelId) {
  return config.models.find((model) => model.id === modelId) || null;
}

function publicLimits(config) {
  return {
    dailyRequests: config.limits.dailyRequests,
    dailyTokens: config.limits.dailyTokens,
  };
}

function usageFor(db, deviceId, day) {
  const row = db
    .prepare(
      'SELECT requests, input_tokens, output_tokens FROM usage_daily WHERE device_id = ? AND day = ?',
    )
    .get(deviceId, day);
  return {
    day,
    requests: Number(row?.requests || 0),
    inputTokens: Number(row?.input_tokens || 0),
    outputTokens: Number(row?.output_tokens || 0),
  };
}

function sanitizeMessages(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new HttpError(400, 'INVALID_MESSAGES', 'messages 必须是非空数组。');
  }
  if (raw.length > 200) {
    throw new HttpError(400, 'INVALID_MESSAGES', '对话轮次太多，请开启新对话。');
  }
  const messages = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const role = item.role === 'assistant' ? 'assistant' : 'user';
    const text = typeof item.text === 'string' ? item.text.slice(0, 60_000) : '';
    const images = Array.isArray(item.images)
      ? item.images
          .filter(
            (image) =>
              typeof image === 'string' &&
              /^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(image) &&
              image.length <= 8_000_000,
          )
          .slice(0, 2)
      : [];
    if (!text && images.length === 0) continue;
    messages.push({ role, text, images });
  }
  if (messages.length === 0) {
    throw new HttpError(400, 'INVALID_MESSAGES', '没有可发送的消息。');
  }
  return messages;
}

function addUsage(total, usage) {
  return {
    inputTokens: total.inputTokens + (Number(usage?.inputTokens) || 0),
    outputTokens: total.outputTokens + (Number(usage?.outputTokens) || 0),
  };
}

function normalizeUpstreamEvent(event) {
  if (!event || typeof event !== 'object') return null;
  if (event.type === 'text' && event.text) return { type: 'text', text: String(event.text) };
  if (event.type === 'reasoning' && event.text) {
    return { type: 'reasoning', text: String(event.text) };
  }
  if (event.type === 'usage') {
    return {
      type: 'usage',
      usage: {
        inputTokens: Number(event.usage?.inputTokens) || 0,
        outputTokens: Number(event.usage?.outputTokens) || 0,
      },
    };
  }
  if (event.type === 'finish') return { type: 'finish', reason: String(event.reason || 'stop') };
  if (event.type === 'error') {
    return { type: 'error', message: String(event.message || '上游模型返回错误') };
  }
  return null;
}

/**
 * Build the HTTP server around an already-open SQLite store. Keeping this
 * function separate makes it easy to test with a temporary database and a
 * local mock upstream server.
 */
export function createApp({ config, db }) {
  const activationFailures = new Map();
  const FAILURE_WINDOW_MS = 10 * 60 * 1000;
  const MAX_ACTIVATION_FAILURES = 20;

  function clientIp(req) {
    return req.socket?.remoteAddress || 'unknown';
  }

  function isActivationBlocked(ip) {
    const bucket = activationFailures.get(ip);
    if (!bucket) return false;
    if (bucket.resetAt <= Date.now()) {
      activationFailures.delete(ip);
      return false;
    }
    return bucket.count >= MAX_ACTIVATION_FAILURES;
  }

  function noteActivationFailure(ip) {
    const now = Date.now();
    const bucket = activationFailures.get(ip);
    if (!bucket || bucket.resetAt <= now) {
      activationFailures.set(ip, { count: 1, resetAt: now + FAILURE_WINDOW_MS });
      return;
    }
    bucket.count += 1;
  }

  function authenticate(req) {
    const token = bearerToken(req);
    if (!token) {
      throw new HttpError(401, 'UNAUTHORIZED', '缺少设备凭证，请先输入邀请码激活。');
    }
    const row = db
      .prepare(
        `SELECT d.*, c.active AS code_active, c.expires_at AS code_expires_at,
                c.label AS code_label, c.id AS code_id
         FROM devices d
         JOIN invite_codes c ON c.id = d.code_id
         WHERE d.token_hash = ?`,
      )
      .get(hashToken(token));
    if (!row) {
      throw new HttpError(401, 'INVALID_DEVICE_TOKEN', '设备凭证无效，请重新输入邀请码激活。');
    }
    if (!row.code_active) {
      throw new HttpError(403, 'INVITE_REVOKED', '邀请码已停用，请联系邀请人。');
    }
    if (row.code_expires_at && Number(row.code_expires_at) <= Date.now()) {
      throw new HttpError(403, 'INVITE_EXPIRED', '邀请码已过期，请联系邀请人。');
    }
    if (!row.active) {
      throw new HttpError(403, 'DEVICE_DISABLED', '该设备已被停用，请联系邀请人。');
    }
    if (Number(row.token_expires_at) <= Date.now()) {
      throw new HttpError(401, 'TOKEN_EXPIRED', '设备凭证已过期，请重新输入邀请码激活。');
    }
    db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(Date.now(), row.id);
    return row;
  }

  async function activate(req, res) {
    const ip = clientIp(req);
    if (isActivationBlocked(ip)) {
      throw new HttpError(429, 'ACTIVATION_RATE_LIMITED', '邀请码尝试次数过多，请稍后再试。');
    }
    const body = await readJsonBody(req, 64 * 1024);
    const code = normalizeInviteCode(body.code);
    const installId = String(body.installId || '').trim();
    if (code.length < 8) {
      noteActivationFailure(ip);
      throw new HttpError(400, 'INVALID_INVITE', '邀请码格式不正确。');
    }
    if (installId.length < 8 || installId.length > 128) {
      throw new HttpError(400, 'INVALID_INSTALL_ID', '缺少有效的设备标识。');
    }

    const invite = db
      .prepare('SELECT * FROM invite_codes WHERE code_hash = ?')
      .get(hashCode(code));
    if (!invite) {
      noteActivationFailure(ip);
      throw new HttpError(401, 'INVITE_INVALID', '邀请码无效，请检查后重试。');
    }
    if (!invite.active) {
      throw new HttpError(403, 'INVITE_REVOKED', '邀请码已停用，请联系邀请人。');
    }
    if (invite.expires_at && Number(invite.expires_at) <= Date.now()) {
      throw new HttpError(403, 'INVITE_EXPIRED', '邀请码已过期，请联系邀请人。');
    }

    const now = Date.now();
    const token = `${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')}`;
    const tokenExpiresAt = now + config.limits.tokenTtlDays * 86_400_000;
    let deviceId;

    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = db
        .prepare('SELECT * FROM devices WHERE code_id = ? AND install_id = ?')
        .get(invite.id, installId);
      if (existing) {
        deviceId = existing.id;
        db.prepare(
          `UPDATE devices
           SET token_hash = ?, token_expires_at = ?, last_seen_at = ?, active = 1
           WHERE id = ?`,
        ).run(hashToken(token), tokenExpiresAt, now, deviceId);
      } else {
        const activeCount = Number(
          db
            .prepare(
              'SELECT COUNT(*) AS n FROM devices WHERE code_id = ? AND active = 1',
            )
            .get(invite.id).n,
        );
        if (activeCount >= Number(invite.max_activations)) {
          throw new HttpError(
            403,
            'INVITE_FULL',
            '这个邀请码的激活名额已用完，请联系邀请人。',
          );
        }
        deviceId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO devices
            (id, code_id, install_id, token_hash, token_expires_at, created_at, last_seen_at, active)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
        ).run(
          deviceId,
          invite.id,
          installId,
          hashToken(token),
          tokenExpiresAt,
          now,
          now,
        );
      }
      db.exec('COMMIT');
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw error;
    }

    activationFailures.delete(ip);
    sendJson(res, 200, {
      ok: true,
      token,
      expiresAt: tokenExpiresAt,
      codeLabel: invite.label || '',
      codeExpiresAt: invite.expires_at || null,
      models: publicModels(config),
      defaultModelId: config.defaultModelId,
      limits: publicLimits(config),
    });
  }

  function me(req, res) {
    const device = authenticate(req);
    const day = dayKey(config.timezone);
    sendJson(res, 200, {
      ok: true,
      codeLabel: device.code_label || '',
      expiresAt: device.token_expires_at,
      codeExpiresAt: device.code_expires_at || null,
      models: publicModels(config),
      defaultModelId: config.defaultModelId,
      usage: usageFor(db, device.id, day),
      limits: publicLimits(config),
    });
  }

  async function chat(req, res) {
    const device = authenticate(req);
    const body = await readJsonBody(req, config.limits.maxBodyBytes);
    const system = typeof body.system === 'string' ? body.system.slice(0, 20_000) : '';
    const messages = sanitizeMessages(body.messages);
    const requestedModelId = String(body.modelId || '').trim();
    const selectedModel = requestedModelId
      ? findModel(config, requestedModelId)
      : findModel(config, config.defaultModelId);
    if (!selectedModel) {
      throw new HttpError(
        400,
        'MODEL_NOT_FOUND',
        '服务端没有这个模型，请刷新模型列表后重试。',
      );
    }
    const day = dayKey(config.timezone);
    const usage = usageFor(db, device.id, day);

    if (usage.requests >= config.limits.dailyRequests) {
      throw new HttpError(
        429,
        'DAILY_REQUEST_LIMIT',
        `今日请求次数已达上限（${config.limits.dailyRequests} 次），请明天再试。`,
      );
    }
    if (usage.inputTokens + usage.outputTokens >= config.limits.dailyTokens) {
      throw new HttpError(
        429,
        'DAILY_TOKEN_LIMIT',
        `今日 token 额度已用完（上限 ${config.limits.dailyTokens}），请明天再试。`,
      );
    }

    db.prepare(
      `INSERT INTO usage_daily (device_id, day, requests)
       VALUES (?, ?, 1)
       ON CONFLICT(device_id, day) DO UPDATE SET requests = requests + 1`,
    ).run(device.id, day);

    const request = buildChatRequest(
      {
        id: selectedModel.id,
        name: selectedModel.name,
        protocol: selectedModel.protocol,
        baseUrl: selectedModel.baseUrl,
        model: selectedModel.model,
        apiKey: selectedModel.apiKey,
        vision: selectedModel.vision,
        maxTokens: selectedModel.maxTokens,
        extraInstructions: '',
      },
      {
        system,
        messages,
        stream: true,
        maxTokens: selectedModel.maxTokens,
      },
    );

    const controller = new AbortController();
    let clientClosed = false;
    let timeout = null;
    const onClose = () => {
      if (!res.writableEnded) {
        clientClosed = true;
        controller.abort();
      }
    };
    res.on('close', onClose);
    timeout = setTimeout(() => controller.abort(), config.limits.upstreamTimeoutMs);

    let headersStarted = false;
    let recordedUsage = { inputTokens: 0, outputTokens: 0 };
    try {
      let upstreamResponse;
      try {
        upstreamResponse = await fetch(request.url, {
          method: 'POST',
          headers: request.headers,
          body: JSON.stringify(request.body),
          signal: controller.signal,
        });
      } catch (error) {
        if (clientClosed) return;
        if (error?.name === 'AbortError') {
          throw new HttpError(504, 'UPSTREAM_TIMEOUT', '上游模型响应超时。');
        }
        throw new HttpError(
          502,
          'UPSTREAM_NETWORK',
          '无法连接到上游模型服务，请检查服务端配置与网络。',
        );
      }

      if (!upstreamResponse.ok) {
        const text = await upstreamResponse.text().catch(() => '');
        throw new HttpError(
          502,
          'UPSTREAM_ERROR',
          `上游模型请求失败（HTTP ${upstreamResponse.status}）：${errorMessageFromResponse(text)}`,
        );
      }
      if (!upstreamResponse.body) {
        throw new HttpError(502, 'UPSTREAM_EMPTY', '上游模型没有返回内容。');
      }

      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      res.flushHeaders?.();
      headersStarted = true;

      let failed = false;
      const sendEvent = (event) => {
        if (clientClosed || res.writableEnded) return;
        const normalized = normalizeUpstreamEvent(event);
        if (!normalized) return;
        if (normalized.type === 'error') failed = true;
        if (normalized.type === 'usage') {
          recordedUsage = addUsage(recordedUsage, normalized.usage);
        }
        res.write(`data: ${JSON.stringify(normalized)}\n\n`);
      };

      const contentType = String(upstreamResponse.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/event-stream')) {
        const parser = new SSEParser();
        const reader = upstreamResponse.body.getReader();
        const decoder = new TextDecoder();
        const consume = (events) => {
          for (const envelope of events) {
            const data = String(envelope.data || '').trim();
            if (!data) continue;
            if (data === '[DONE]') continue;
            let payload;
            try {
              payload = JSON.parse(data);
            } catch {
              continue;
            }
            for (const event of parseStreamPayload(selectedModel.protocol, payload)) {
              sendEvent(event);
            }
          }
        };

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          consume(parser.feed(decoder.decode(value, { stream: true })));
          if (failed) break;
        }
        consume(parser.feed(decoder.decode()));
        consume(parser.flush());
      } else {
        // Some compatible gateways ignore stream:true and return plain JSON.
        const raw = await upstreamResponse.text();
        let payload;
        try {
          payload = JSON.parse(raw);
        } catch {
          sendEvent({ type: 'error', message: '上游模型返回了无法解析的内容。' });
          payload = null;
        }
        if (payload) {
          if (payload?.error) {
            sendEvent({ type: 'error', message: errorMessageFromResponse(raw) });
          } else if (selectedModel.protocol === 'anthropic') {
            const text = textFromJsonResponse('anthropic', payload);
            if (text) sendEvent({ type: 'text', text });
            if (payload.usage) {
              sendEvent({
                type: 'usage',
                usage: {
                  inputTokens: Number(payload.usage.input_tokens) || 0,
                  outputTokens: Number(payload.usage.output_tokens) || 0,
                },
              });
            }
          } else {
            for (const event of parseStreamPayload('openai', payload)) sendEvent(event);
          }
        }
      }

      if (!clientClosed) {
        res.write('data: [DONE]\n\n');
        res.end();
      }
    } catch (error) {
      if (clientClosed) return;
      if (headersStarted) {
        if (!res.writableEnded) {
          res.write(
            `data: ${JSON.stringify({
              type: 'error',
              message: error?.message || '服务端内部错误',
            })}\n\n`,
          );
          res.end();
        }
      } else {
        throw error;
      }
    } finally {
      clearTimeout(timeout);
      res.off('close', onClose);
      try {
        db.prepare(
          `UPDATE usage_daily
           SET input_tokens = input_tokens + ?, output_tokens = output_tokens + ?
           WHERE device_id = ? AND day = ?`,
        ).run(recordedUsage.inputTokens, recordedUsage.outputTokens, device.id, day);
      } catch {
        // The request already counted; a usage write failure must not crash the server.
      }
    }
  }

  const server = http.createServer(async (req, res) => {
    setCors(res);
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          name: 'AI 刷题助手邀请码服务',
          version: 1,
          time: Date.now(),
        });
        return;
      }
      if (url.pathname === '/api/activate') {
        if (req.method !== 'POST') {
          throw new HttpError(405, 'METHOD_NOT_ALLOWED', '只支持 POST。');
        }
        await activate(req, res);
        return;
      }
      if (url.pathname === '/api/me') {
        if (req.method !== 'GET') {
          throw new HttpError(405, 'METHOD_NOT_ALLOWED', '只支持 GET。');
        }
        me(req, res);
        return;
      }
      if (url.pathname === '/api/chat') {
        if (req.method !== 'POST') {
          throw new HttpError(405, 'METHOD_NOT_ALLOWED', '只支持 POST。');
        }
        await chat(req, res);
        return;
      }
      throw new HttpError(404, 'NOT_FOUND', '接口不存在。');
    } catch (error) {
      if (res.headersSent) {
        try {
          res.end();
        } catch {
          // ignore
        }
        return;
      }
      if (!(error instanceof HttpError)) {
        console.error('[server] unexpected error:', error?.stack || error);
      }
      sendError(res, error);
    }
  });

  return server;
}

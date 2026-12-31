import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../server/app.mjs';
import {
  createInvite,
  listInvites,
  openStore,
  revokeInvite,
} from '../server/store.mjs';

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server.address().port;
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

function dataLines(text) {
  return text
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data: '))
    .map((line) => line.slice(6).trim())
    .filter((line) => line && line !== '[DONE]')
    .map((line) => JSON.parse(line));
}

test('invite service: activation, device seats, model proxy, quotas and revoke', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aiq-server-test-'));
  const upstreamRequests = [];
  const upstream = http.createServer(async (req, res) => {
    const raw = await readBody(req);
    const body = JSON.parse(raw);
    upstreamRequests.push({ url: req.url, authorization: req.headers.authorization, body });
    if (req.url !== '/v1/chat/completions') {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
    });
    res.write(
      `data: ${JSON.stringify({
        choices: [{ delta: { content: 'mock-answer' }, finish_reason: null }],
      })}\n\n`,
    );
    res.write(
      `data: ${JSON.stringify({
        choices: [{ delta: {}, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      })}\n\n`,
    );
    res.end('data: [DONE]\n\n');
  });
  const upstreamPort = await listen(upstream);

  const db = openStore(path.join(tmpDir, 'invite.sqlite'));
  const config = {
    timezone: 'UTC',
    defaultModelId: 'mock-default',
    models: [
      {
        id: 'mock-default',
        name: 'Mock 默认',
        protocol: 'openai',
        baseUrl: `http://127.0.0.1:${upstreamPort}/v1`,
        model: 'mock-model',
        apiKey: 'upstream-secret-key',
        vision: false,
        maxTokens: 512,
      },
      {
        id: 'mock-vision',
        name: 'Mock 视觉',
        protocol: 'openai',
        baseUrl: `http://127.0.0.1:${upstreamPort}/v1`,
        model: 'mock-vision-model',
        apiKey: 'upstream-vision-key',
        vision: true,
        maxTokens: 1024,
      },
    ],
    limits: {
      dailyRequests: 2,
      dailyTokens: 100_000,
      tokenTtlDays: 30,
      inviteDefaultDays: 30,
      inviteDefaultMaxUses: 1,
      maxBodyBytes: 2 * 1024 * 1024,
      upstreamTimeoutMs: 10_000,
    },
  };
  const app = createApp({ config, db });
  const appPort = await listen(app);
  const base = `http://127.0.0.1:${appPort}`;

  t.after(async () => {
    await new Promise((resolve) => app.close(resolve));
    await new Promise((resolve) => upstream.close(resolve));
    db.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  async function postJson(pathname, body, token) {
    const headers = { 'content-type': 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    return fetch(`${base}${pathname}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
  }

  // ---- health --------------------------------------------------------------
  const health = await (await fetch(`${base}/api/health`)).json();
  assert.equal(health.ok, true);
  assert.equal(health.version, 1);

  // ---- activation & device seats ------------------------------------------
  const invite = createInvite(db, { label: '测试用户', days: 30, maxUses: 1 });
  const first = await postJson('/api/activate', {
    code: invite.code,
    installId: 'install-00000001',
  });
  assert.equal(first.status, 200);
  const firstData = await first.json();
  assert.equal(firstData.ok, true);
  assert.ok(firstData.token.length > 30);
  assert.equal(firstData.defaultModelId, 'mock-default');
  assert.equal(firstData.models.length, 2);
  assert.equal(firstData.models[0].id, 'mock-default');
  assert.equal(firstData.models[0].vision, false);
  assert.equal(firstData.models[1].id, 'mock-vision');
  assert.equal(firstData.models[1].vision, true);
  assert.equal(firstData.limits.dailyRequests, 2);
  assert.equal(JSON.stringify(firstData).includes('upstream-secret-key'), false);
  assert.equal(JSON.stringify(firstData).includes('upstream-vision-key'), false);

  const sameDevice = await postJson('/api/activate', {
    code: invite.code,
    installId: 'install-00000001',
  });
  assert.equal(sameDevice.status, 200);
  assert.equal(listInvites(db).find((row) => row.id === invite.id).used, 1);
  const token = (await sameDevice.json()).token;

  const secondDevice = await postJson('/api/activate', {
    code: invite.code,
    installId: 'install-00000002',
  });
  assert.equal(secondDevice.status, 403);
  assert.equal((await secondDevice.json()).error.code, 'INVITE_FULL');

  const badCode = await postJson('/api/activate', {
    code: 'AAAA-BBBB-CCCC-DDDD',
    installId: 'install-00000003',
  });
  assert.equal(badCode.status, 401);
  assert.equal((await badCode.json()).error.code, 'INVITE_INVALID');

  // ---- /api/me and authorization ------------------------------------------
  const noToken = await fetch(`${base}/api/me`);
  assert.equal(noToken.status, 401);
  const me = await (await fetch(`${base}/api/me`, {
    headers: { authorization: `Bearer ${token}` },
  })).json();
  assert.equal(me.ok, true);
  assert.equal(me.codeLabel, '测试用户');
  assert.equal(me.usage.requests, 0);
  assert.equal(me.models.length, 2);
  assert.equal(me.defaultModelId, 'mock-default');

  // ---- model proxy ---------------------------------------------------------
  const chatBody = {
    modelId: 'mock-default',
    system: 'system prompt',
    messages: [
      {
        role: 'user',
        text: 'visible question text',
        images: ['data:image/jpeg;base64,AAAA'],
      },
    ],
  };
  const chat = await postJson('/api/chat', chatBody, token);
  assert.equal(chat.status, 200);
  assert.match(chat.headers.get('content-type'), /text\/event-stream/);
  const events = dataLines(await chat.text());
  assert.equal(events.some((e) => e.type === 'text' && e.text === 'mock-answer'), true);
  assert.equal(events.some((e) => e.type === 'usage' && e.usage.outputTokens === 5), true);
  assert.equal(events.some((e) => e.type === 'finish'), true);

  assert.equal(upstreamRequests.length, 1);
  assert.equal(upstreamRequests[0].authorization, 'Bearer upstream-secret-key');
  assert.equal(upstreamRequests[0].body.model, 'mock-model');
  assert.equal(upstreamRequests[0].body.messages[0].content, 'system prompt');
  assert.equal(upstreamRequests[0].body.messages[1].content, 'visible question text');
  assert.equal(JSON.stringify(upstreamRequests[0].body).includes('image_url'), false);

  const meAfter = await (await fetch(`${base}/api/me`, {
    headers: { authorization: `Bearer ${token}` },
  })).json();
  assert.equal(meAfter.usage.requests, 1);
  assert.equal(meAfter.usage.inputTokens, 10);
  assert.equal(meAfter.usage.outputTokens, 5);

  // ---- daily request quota -------------------------------------------------
  const visionChat = await postJson(
    '/api/chat',
    {
      ...chatBody,
      modelId: 'mock-vision',
    },
    token,
  );
  assert.equal(visionChat.status, 200);
  await visionChat.text();
  assert.equal(upstreamRequests.length, 2);
  assert.equal(upstreamRequests[1].authorization, 'Bearer upstream-vision-key');
  assert.equal(upstreamRequests[1].body.model, 'mock-vision-model');
  assert.equal(JSON.stringify(upstreamRequests[1].body).includes('image_url'), true);

  const unknownModel = await postJson(
    '/api/chat',
    { ...chatBody, modelId: 'no-such-model' },
    token,
  );
  assert.equal(unknownModel.status, 400);
  assert.equal((await unknownModel.json()).error.code, 'MODEL_NOT_FOUND');

  const overQuota = await postJson('/api/chat', chatBody, token);
  assert.equal(overQuota.status, 429);
  assert.equal((await overQuota.json()).error.code, 'DAILY_REQUEST_LIMIT');
  assert.equal(upstreamRequests.length, 2);

  // ---- revoke --------------------------------------------------------------
  revokeInvite(db, invite.id);
  const revoked = await fetch(`${base}/api/me`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(revoked.status, 403);
  assert.equal((await revoked.json()).error.code, 'INVITE_REVOKED');
});

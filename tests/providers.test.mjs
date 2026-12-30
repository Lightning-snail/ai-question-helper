import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SSEParser,
  buildChatRequest,
  errorMessageFromResponse,
  normalizeProfile,
  normalizeSettings,
  parseStreamPayload,
  publicSettings,
  textFromJsonResponse,
} from '../shared/providers.js';

const sampleProfile = {
  id: 'p1',
  name: '测试模型',
  protocol: 'openai',
  baseUrl: 'https://api.example.com/v1/',
  model: 'test-model',
  apiKey: 'sk-test',
  vision: true,
  maxTokens: 2048,
  extraInstructions: '',
};

test('normalizeSettings repairs an orphan activeId and publicSettings hides keys', () => {
  const settings = normalizeSettings({
    activeId: 'missing',
    profiles: [{ ...sampleProfile, apiKey: 'secret' }],
  });
  assert.equal(settings.activeId, 'p1');
  const pub = publicSettings(settings);
  assert.equal(pub.profiles[0].hasKey, true);
  assert.equal('apiKey' in pub.profiles[0], false);
  assert.equal(JSON.stringify(pub).includes('secret'), false);
});

test('normalizeProfile clamps max tokens and defaults', () => {
  const p = normalizeProfile({ name: 'x', maxTokens: 999999 });
  assert.equal(p.maxTokens, 16384);
  assert.equal(p.protocol, 'openai');
  assert.equal(p.vision, false);
  assert.equal(normalizeProfile({ maxTokens: 1 }).maxTokens, 64);
});

test('OpenAI-compatible request uses chat/completions and images only when vision is on', () => {
  const request = buildChatRequest(sampleProfile, {
    system: '系统提示',
    messages: [
      { role: 'user', text: '题目', images: ['data:image/jpeg;base64,AAAA'] },
    ],
  });
  assert.equal(request.url, 'https://api.example.com/v1/chat/completions');
  assert.equal(request.headers.authorization, 'Bearer sk-test');
  assert.equal(request.body.model, 'test-model');
  const user = request.body.messages[1];
  assert.ok(Array.isArray(user.content));
  assert.equal(user.content[1].type, 'image_url');
  assert.equal(user.content[1].image_url.url, 'data:image/jpeg;base64,AAAA');

  const textOnly = buildChatRequest({ ...sampleProfile, vision: false }, {
    messages: [{ role: 'user', text: '题目', images: ['data:image/jpeg;base64,AAAA'] }],
  });
  assert.equal(typeof textOnly.body.messages[0].content, 'string');
  assert.equal(JSON.stringify(textOnly.body).includes('image_url'), false);
});

test('endpoint suffix is not duplicated when user pastes a full endpoint', () => {
  const request = buildChatRequest(
    { ...sampleProfile, baseUrl: 'https://api.example.com/v1/chat/completions' },
    { messages: [{ role: 'user', text: 'hi' }] },
  );
  assert.equal(request.url, 'https://api.example.com/v1/chat/completions');
});

test('Anthropic request uses messages endpoint with x-api-key and base64 image blocks', () => {
  const request = buildChatRequest(
    { ...sampleProfile, protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' },
    {
      system: 'system',
      messages: [
        { role: 'user', text: '题目', images: ['data:image/jpeg;base64,AAAA'] },
      ],
    },
  );
  assert.equal(request.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(request.headers['x-api-key'], 'sk-test');
  assert.equal(request.headers['anthropic-version'], '2023-06-01');
  assert.equal(request.body.system, 'system');
  const content = request.body.messages[0].content;
  assert.equal(content[0].type, 'image');
  assert.equal(content[0].source.media_type, 'image/jpeg');
  assert.equal(content[0].source.data, 'AAAA');
  assert.equal(content[1].type, 'text');
});

test('consecutive same-role messages are merged', () => {
  const request = buildChatRequest(sampleProfile, {
    messages: [
      { role: 'user', text: 'a' },
      { role: 'user', text: 'b' },
      { role: 'assistant', text: 'c' },
    ],
  });
  assert.equal(request.body.messages.length, 2);
  assert.equal(request.body.messages[0].content, 'a\n\nb');
});

test('SSE parser handles split chunks, CRLF, comments and multi-line data', () => {
  const parser = new SSEParser();
  let events = parser.feed(': ping\r\nevent: message\r\ndata: {"a":');
  assert.deepEqual(events, []);
  events = parser.feed('1}\r\n\r\ndata: [DONE]\n\n');
  assert.equal(events.length, 2);
  assert.equal(events[0].data, '{"a":1}');
  assert.equal(events[1].data, '[DONE]');
  events = parser.flush();
  assert.deepEqual(events, []);
});

test('OpenAI payload parser handles content, reasoning, usage and errors', () => {
  const textEvents = parseStreamPayload('openai', {
    choices: [{ delta: { content: '答案' }, finish_reason: null }],
  });
  assert.deepEqual(textEvents, [{ type: 'text', text: '答案' }]);

  const reasoning = parseStreamPayload('openai', {
    choices: [{ delta: { reasoning_content: '先想' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 12, completion_tokens: 3 },
  });
  assert.equal(reasoning.some((e) => e.type === 'reasoning' && e.text === '先想'), true);
  assert.equal(reasoning.some((e) => e.type === 'finish'), true);
  assert.deepEqual(
    reasoning.find((e) => e.type === 'usage').usage,
    { inputTokens: 12, outputTokens: 3 },
  );

  const error = parseStreamPayload('openai', { error: { message: '余额不足' } });
  assert.deepEqual(error, [{ type: 'error', message: '余额不足' }]);
});

test('Anthropic payload parser handles text delta, thinking delta and message stop', () => {
  assert.deepEqual(
    parseStreamPayload('anthropic', {
      type: 'content_block_delta',
      delta: { type: 'text_delta', text: '结论' },
    }),
    [{ type: 'text', text: '结论' }],
  );
  assert.deepEqual(
    parseStreamPayload('anthropic', {
      type: 'content_block_delta',
      delta: { type: 'thinking_delta', thinking: '思考' },
    }),
    [{ type: 'reasoning', text: '思考' }],
  );
  assert.deepEqual(
    parseStreamPayload('anthropic', {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn' },
    }),
    [{ type: 'finish', reason: 'end_turn' }],
  );
});

test('non-streaming JSON text extraction', () => {
  assert.equal(
    textFromJsonResponse('openai', { choices: [{ message: { content: 'OK' } }] }),
    'OK',
  );
  assert.equal(
    textFromJsonResponse('anthropic', {
      content: [
        { type: 'thinking', thinking: '...' },
        { type: 'text', text: '连接成功' },
      ],
    }),
    '连接成功',
  );
});

test('errorMessageFromResponse reads provider JSON errors', () => {
  assert.equal(
    errorMessageFromResponse('{"error":{"message":"invalid api key"}}'),
    'invalid api key',
  );
  assert.ok(errorMessageFromResponse('oops').includes('oops'));
});

/**
 * End-to-end verification of the invite-code managed mode.
 *
 * Starts a local invite server + mock upstream model, loads the real extension
 * in a temporary Chromium profile, activates an invite code through invite.html,
 * then reads a quiz page through the side panel using the managed proxy.
 *
 * Run (with PLAYWRIGHT_CORE / KG_CHROMIUM_PATH if needed):
 *   npm run test:e2e
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createApp } from '../server/app.mjs';
import { createInvite, openStore } from '../server/store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const extDir = path.resolve(here, '..');
const artifactDir = process.env.KG_E2E_ARTIFACTS || path.join(os.tmpdir(), 'aiq-managed-e2e-artifacts');

async function loadPlaywright() {
  const candidates = ['playwright-core', process.env.PLAYWRIGHT_CORE].filter(Boolean);
  for (const candidate of candidates) {
    try {
      return await import(candidate);
    } catch {
      // try next
    }
  }
  throw new Error('找不到 playwright-core。请设置 PLAYWRIGHT_CORE 或先 npm install。');
}

const { chromium } = await loadPlaywright();

async function chromiumPath() {
  if (process.env.KG_CHROMIUM_PATH) return process.env.KG_CHROMIUM_PATH;
  const candidate = chromium.executablePath();
  await fs.access(candidate);
  return candidate;
}

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

function messageText(message) {
  if (typeof message?.content === 'string') return message.content;
  if (Array.isArray(message?.content)) {
    return message.content
      .filter((part) => part.type === 'text')
      .map((part) => part.text || '')
      .join('\n');
  }
  return '';
}

function quizHtml() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>通用能力练习 · 在线答题</title>
<style>
  body { margin: 0; padding: 32px 50px; font: 17px/1.8 -apple-system, "PingFang SC", sans-serif; background: #f5f5f2; color: #222; }
  .card { max-width: 900px; padding: 24px; background: #fff; border-radius: 12px; box-shadow: 0 10px 30px rgba(0,0,0,.08); }
  .option { padding: 8px 12px; margin: 4px 0; border-radius: 6px; }
  .option.selected { background: #e4eefc; }
</style></head><body>
<header>2026 通用能力练习 · 在线答题　10:52　交卷</header>
<main class="card">
  <p><b>6. 单选题</b> 下列哪一项最恰当（ ）。</p>
  <p>草原生态脆弱，游客却漫天撒纸屑。这是一种对自然的____。人们还是应该____把风险降到最低。</p>
  <p>依次填入画横线部分最恰当的一项是（ ）。</p>
  <div class="option selected"><label><input type="radio" name="q6" checked> A. 信仰 力争</label></div>
  <div class="option"><label><input type="radio" name="q6"> B. 敬畏 主动</label></div>
  <div class="option"><label><input type="radio" name="q6"> C. 尊重 率先</label></div>
  <div class="option"><label><input type="radio" name="q6"> D. 庇护 自觉</label></div>
  <p>单选题　答题　下一题　交卷</p>
</main>
<script>window.__quizReady = true;</script>
</body></html>`;
}

const DEFAULT_ANSWER = String.raw`**答案：B**

**解题思路**

甲是乙的 \(\frac{2}{3}\)。

\[
\text{甲}:\text{乙}=2:3
\]

托管模型回答：这是通过邀请码服务代理返回的解析。`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeout = 15000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = await predicate();
    if (value) return value;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

let context;
let app;
let upstream;
let pages;
let db;
let tempDir;
let userDataDir;

try {
  await fs.mkdir(artifactDir, { recursive: true });
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aiq-managed-e2e-'));
  userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aiq-managed-profile-'));

  const upstreamRequests = [];
  upstream = http.createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    const body = await readBody(req);
    upstreamRequests.push({ headers: req.headers, body });
    const text =
      body.model === 'mock-alt-model'
        ? '备用模型回答：C 的“率先”缺少比较对象，这里应选主动降低风险。'
        : DEFAULT_ANSWER;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
    });
    res.write(
      `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] })}\n\n`,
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

  db = openStore(path.join(tempDir, 'invite.sqlite'));
  const config = {
    timezone: 'Asia/Shanghai',
    defaultModelId: 'mock-managed',
    models: [
      {
        id: 'mock-managed',
        name: 'Mock 托管模型',
        protocol: 'openai',
        baseUrl: `http://127.0.0.1:${upstreamPort}/v1`,
        model: 'mock-managed',
        apiKey: 'upstream-test-key',
        vision: true,
        maxTokens: 512,
      },
      {
        id: 'mock-alt',
        name: 'Mock 备用模型',
        protocol: 'openai',
        baseUrl: `http://127.0.0.1:${upstreamPort}/v1`,
        model: 'mock-alt-model',
        apiKey: 'upstream-alt-key',
        vision: false,
        maxTokens: 1024,
      },
    ],
    limits: {
      dailyRequests: 2,
      dailyTokens: 100_000,
      tokenTtlDays: 30,
      inviteDefaultDays: 30,
      inviteDefaultMaxUses: 1,
      maxBodyBytes: 8 * 1024 * 1024,
      upstreamTimeoutMs: 10_000,
    },
  };
  app = createApp({ config, db });
  const appPort = await listen(app);
  const invite = createInvite(db, { label: '端到端测试', days: 30, maxUses: 1 });

  pages = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(quizHtml());
  });
  const pagesPort = await listen(pages);

  context = await chromium.launchPersistentContext(userDataDir, {
    headless: true,
    executablePath: await chromiumPath(),
    viewport: { width: 1300, height: 850 },
    args: [
      `--disable-extensions-except=${extDir}`,
      `--load-extension=${extDir}`,
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });
  let workers = context.serviceWorkers();
  if (!workers.length) workers = [await context.waitForEvent('serviceworker', { timeout: 15000 })];
  const sw = workers[0];
  const extId = new URL(sw.url()).host;
  console.log('PASS  extension loaded');

  // ---- activate via the real invite page ----------------------------------
  const invitePage = await context.newPage();
  await invitePage.goto(`chrome-extension://${extId}/invite.html`);
  await invitePage.fill('#serverUrlInput', `http://127.0.0.1:${appPort}`);
  await invitePage.fill('#inviteCodeInput', invite.code);
  await invitePage.click('#activateBtn');
  await invitePage.waitForSelector('#statusCard:not([hidden])', { timeout: 15000 });
  await invitePage.waitForFunction(
    () => document.querySelector('#statusUsage').textContent.includes('今日'),
    null,
    { timeout: 15000 },
  );
  const statusModels = await invitePage.textContent('#statusModels');
  assert.match(statusModels, /Mock 托管模型/);
  assert.match(statusModels, /Mock 备用模型/);
  const managedStored = await sw.evaluate(async () => {
    const all = await chrome.storage.local.get('kg_managed_v1');
    return all.kg_managed_v1;
  });
  assert.equal(managedStored.codeLabel, '端到端测试');
  assert.equal(managedStored.models.length, 2);
  assert.equal(managedStored.models[0].name, 'Mock 托管模型');
  assert.equal(managedStored.models[0].vision, true);
  assert.equal(managedStored.defaultModelId, 'mock-managed');
  assert.equal(managedStored.selectedModelId, 'mock-managed');
  assert.ok(managedStored.token.length > 30);
  assert.equal(JSON.stringify(await invitePage.evaluate(() => document.body.innerText)).includes('upstream-test-key'), false);
  await sleep(200);
  await invitePage.screenshot({ path: path.join(artifactDir, 'invite-activated.png'), fullPage: true });
  console.log('PASS  invite page activates a code and stores a device token');

  // ---- side panel sees managed mode without any local profile --------------
  const quizPage = await context.newPage();
  await quizPage.goto(`http://127.0.0.1:${pagesPort}/quiz`);
  await quizPage.waitForFunction(
    () => document.querySelector('#ai-question-helper-root')?.style.display === 'block',
    null,
    { timeout: 10000 },
  );
  const tabId = await sw.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    return tabs.find((tab) => tab.url?.endsWith('/quiz'))?.id ?? null;
  });
  assert.equal(typeof tabId, 'number');

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/sidepanel.html?tabId=${tabId}`);
  await panel.waitForSelector('#welcome:not([hidden])');
  await panel.waitForFunction(
    () => document.querySelector('#modelSelect')?.value === 'mock-managed',
    null,
    { timeout: 8000 },
  );
  const selectText = await panel.textContent('#modelSelect');
  assert.match(selectText, /Mock 托管模型/);
  assert.match(selectText, /Mock 备用模型/);
  assert.equal(await panel.locator('#modelSelect option').count(), 2);
  assert.equal(await panel.locator('#configureBtn').count(), 0);
  assert.equal(await panel.isHidden('#noModelBanner'), true);
  assert.equal(await panel.isVisible('#useInviteBtn'), false);
  const publicManaged = await panel.evaluate(() =>
    chrome.runtime.sendMessage({ type: 'KG_GET_MANAGED_STATUS' }),
  );
  assert.equal(publicManaged.ok, true);
  assert.equal('token' in publicManaged.managed, false);
  assert.equal(publicManaged.managed.models.length, 2);
  console.log('PASS  side panel uses managed mode and only receives public status');

  // ---- read a question through the managed proxy ---------------------------
  await quizPage.bringToFront();
  await panel.evaluate(() => document.getElementById('analyzeWelcomeBtn').click());
  await panel.waitForSelector('#thread:not([hidden])', { timeout: 20000 });
  await panel.bringToFront();
  await panel.waitForFunction(
    () =>
      document.querySelector('#stopBtn').hidden &&
      [...document.querySelectorAll('.msg.assistant .md')].some((node) =>
        node.textContent.includes('托管模型回答'),
      ),
    null,
    { timeout: 20000 },
  );
  await panel.waitForFunction(
    () => document.querySelectorAll('.msg.assistant .math-block .katex').length >= 1,
    null,
    { timeout: 8000 },
  );
  assert.equal(await panel.locator('.msg.assistant p.answer-line').count(), 1);
  assert.match(await panel.textContent('#contextMeta'), /含当前画面截图/);
  assert.equal(upstreamRequests.length, 1);
  assert.equal(upstreamRequests[0].headers.authorization, 'Bearer upstream-test-key');
  assert.equal(upstreamRequests[0].body.model, 'mock-managed');
  const firstUser = upstreamRequests[0].body.messages.find((message) => message.role === 'user');
  assert.match(messageText(firstUser), /草原生态脆弱/);
  assert.ok(Array.isArray(firstUser.content));
  assert.equal(firstUser.content.some((part) => part.type === 'image_url'), true);
  const usageAfterFirst = db
    .prepare('SELECT requests, input_tokens, output_tokens FROM usage_daily')
    .get();
  assert.equal(Number(usageAfterFirst.requests), 1);
  assert.equal(Number(usageAfterFirst.input_tokens), 10);
  assert.equal(Number(usageAfterFirst.output_tokens), 5);
  await sleep(250);
  await panel.setViewportSize({ width: 390, height: 960 });
  await sleep(200);
  await panel.screenshot({ path: path.join(artifactDir, 'managed-panel.png') });
  console.log('PASS  managed proxy streams an answer; upstream key stays server-side');

  // ---- choose another server-side model; follow-up keeps the context ------
  await panel.selectOption('#modelSelect', 'mock-alt');
  await panel.waitForFunction(
    () =>
      document.querySelector('#modelSelect').value === 'mock-alt' &&
      [...document.querySelectorAll('#modelSelect option')].length === 2,
    null,
    { timeout: 5000 },
  );
  await waitFor(
    async () =>
      (await sw.evaluate(async () => {
        const all = await chrome.storage.local.get('kg_managed_v1');
        return all.kg_managed_v1?.selectedModelId;
      })) === 'mock-alt',
    5000,
    'model selection persisted',
  );
  await panel.fill('#questionInput', '为什么不是 C？');
  await panel.press('#questionInput', 'Enter');
  await panel.waitForFunction(
    () => [...document.querySelectorAll('.msg.assistant .md')].some((node) =>
      node.textContent.includes('备用模型回答'),
    ),
    null,
    { timeout: 20000 },
  );
  assert.equal(upstreamRequests.length, 2);
  assert.equal(upstreamRequests[1].headers.authorization, 'Bearer upstream-alt-key');
  assert.equal(upstreamRequests[1].body.model, 'mock-alt-model');
  const second = upstreamRequests[1].body.messages;
  assert.ok(second.some((message) => message.role === 'assistant' && messageText(message).includes('托管模型回答')));
  assert.equal(messageText(second[second.length - 1]), '为什么不是 C？');
  console.log('PASS  model selection is server-driven; follow-up uses the selected model and keeps context');

  // ---- daily request limit ------------------------------------------------
  await panel.fill('#questionInput', '再来一句');
  await panel.press('#questionInput', 'Enter');
  await panel.waitForFunction(
    () => document.body.innerText.includes('今日请求次数已达上限'),
    null,
    { timeout: 15000 },
  );
  assert.equal(upstreamRequests.length, 2);
  assert.match(await panel.innerText('.msg.assistant:last-child'), /今日请求次数已达上限/);
  console.log('PASS  server-side daily request quota is enforced');

  // ---- refresh status in invite page shows usage ---------------------------
  await invitePage.bringToFront();
  await invitePage.click('#refreshStatusBtn');
  await invitePage.waitForFunction(
    () => document.querySelector('#statusUsage').textContent.includes('2 / 2'),
    null,
    { timeout: 10000 },
  );
  console.log('PASS  invite page reports current usage from /api/me');

  console.log(`\nALL MANAGED E2E CHECKS PASSED\nArtifacts: ${artifactDir}`);
} finally {
  if (context) await context.close().catch(() => {});
  if (app) await new Promise((resolve) => app.close(resolve));
  if (upstream) await new Promise((resolve) => upstream.close(resolve));
  if (pages) await new Promise((resolve) => pages.close(resolve));
  if (db) db.close();
  if (tempDir) await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  if (userDataDir) await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
}

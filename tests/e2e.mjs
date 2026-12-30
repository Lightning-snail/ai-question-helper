/**
 * Optional end-to-end verification against the real Chrome extension runtime.
 *
 * Uses playwright-core + the locally cached Chrome for Testing if available.
 * Run:  node tests/e2e.mjs
 *
 * It starts a local fixture site and a mock OpenAI-compatible/Anthropic server,
 * loads the extension in a temporary Chromium profile, and never touches the
 * user's normal browser profile or real API keys.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const extDir = path.resolve(here, '..');
const artifactDir = process.env.KG_E2E_ARTIFACTS || path.join(os.tmpdir(), 'kg-e2e-artifacts');

async function loadPlaywright() {
  const candidates = ['playwright-core', process.env.PLAYWRIGHT_CORE].filter(Boolean);
  for (const candidate of candidates) {
    try {
      return await import(candidate);
    } catch {
      // try next
    }
  }
  throw new Error('找不到 playwright-core。请设置 PLAYWRIGHT_CORE 或 npm i -D playwright-core。');
}

async function loadChromiumPath() {
  const fromEnv = process.env.KG_CHROMIUM_PATH;
  if (fromEnv) {
    await fs.access(fromEnv);
    return fromEnv;
  }
  const cached = chromium.executablePath();
  try {
    await fs.access(cached);
    return cached;
  } catch {
    throw new Error('找不到可用的 Chromium。请设置 KG_CHROMIUM_PATH，或安装 Playwright 的 Chrome for Testing。');
  }
}

const { chromium } = await loadPlaywright();
const chromePath = await loadChromiumPath();
await fs.mkdir(artifactDir, { recursive: true });

const requests = [];
let serverPort = 0;

function quizHtml() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>2026年河南省公务员录用考试《行测》题（网友回忆版）</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #141414; color: #e8e8e8; font: 17px/1.7 -apple-system, "PingFang SC", sans-serif; }
  .exam-head { display: flex; gap: 22px; align-items: center; padding: 13px 42px; border-bottom: 1px solid #333; color: #a9a9a9; font-size: 14px; }
  .exam-head .title { flex: 1; }
  .paper { width: 75%; margin: 22px auto 0; }
  .question { padding: 20px 26px; background: #202020; border-radius: 8px; }
  .q-head { margin-bottom: 12px; color: #c7c7c7; }
  .qno { margin-right: 8px; font-weight: 700; }
  .type { padding: 2px 8px; border-radius: 3px; background: #4a4a4a; font-size: 12px; }
  .stem { margin: 0 0 10px; }
  .options { display: grid; gap: 5px; margin-top: 18px; }
  .option { display: flex; gap: 10px; align-items: center; padding: 7px 12px; border-radius: 6px; }
  .option b { width: 25px; height: 25px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; border: 1px solid #888; font-size: 13px; }
  .option.selected { background: #263c62; }
  .option.selected b { background: #3577ef; border-color: #3577ef; color: white; }
  .diagram { margin-top: 12px; display: flex; gap: 16px; align-items: end; height: 70px; padding: 0 10px; border-bottom: 1px solid #777; }
  .diagram i { display: block; background: #67b69a; }
  .answer-card { position: fixed; left: 18px; top: 100px; width: 95px; padding: 9px; border: 1px solid #333; border-radius: 8px; color: #999; font-size: 11px; line-height: 1.7; }
  .next { margin-top: 16px; opacity: .92; }
  #distant { margin-top: 1850px; }
</style></head><body>
<header class="exam-head"><div class="title">2026年河南省公务员录用考试《行测》题（网友回忆版）</div><div>10:52</div><div>交卷</div></header>
<aside class="answer-card">答题卡<br>1 2 3 4 5 <b>6</b> 7 8 9<br>已答 4 / 120</aside>
<main class="paper">
  <section class="question current" id="current-q">
    <div class="q-head"><span class="qno">6.</span><span class="type">单选题</span></div>
    <p class="stem" id="select-target">草原生态脆弱，游客却漫天撒纸屑，无论是纸片可降解，抑或是其他“无害声明”，都不该成为“放肆”的理由。户外运动中有“无痕山林七原则”，其中之一是“勿留下任何人类的影响”。这是一种对自然的____。人们既然无法完全预知自身行为对环境的影响，那么还是“少做为妙”，____将相关风险降到最低。</p>
    <p class="stem">依次填入画横线部分最恰当的一项是（ ）。</p>
    <div class="options" role="radiogroup" aria-label="选项">
      <div class="option"><b>A</b><span>信仰 力争</span></div>
      <div class="option selected" role="radio" aria-checked="true"><b>B</b><span>敬畏 主动</span></div>
      <div class="option" role="radio" aria-checked="false"><b>C</b><span>尊重 率先</span></div>
      <div class="option" role="radio" aria-checked="false"><b>D</b><span>庇护 自觉</span></div>
    </div>
    <div class="diagram" aria-label="某地月降水量柱状示意图"><i style="width:14px;height:20px"></i><i style="width:14px;height:44px"></i><i style="width:14px;height:32px"></i><i style="width:14px;height:58px"></i><i style="width:14px;height:38px"></i><span style="font-size:11px;color:#999">某地月降水量示意图（本图仅用于端到端测试）</span></div>
  </section>
  <section class="question next"><div class="q-head"><span class="qno">7.</span><span class="type">单选题</span></div><p class="stem">火灾救援本就该____，耽误时间损失的不仅是财产，也可能会是生命。</p></section>
</main>
<div id="distant"><p>这道题在屏幕外，不应被读取：REMOTE_ONLY_MARKER。</p></div>
<div style="display:none">隐藏文字：HIDDEN_ONLY_MARKER。</div>
<div style="visibility:hidden">不可见文字：VISIBILITY_ONLY_MARKER。</div>
<script>window.__fixtureReady = true;</script>
</body></html>`;
}

function articleHtml() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>山间随笔</title>
<style>body{margin:0;background:#f7f2e7;color:#2c2a25;font:18px/1.9 Georgia,"Songti SC",serif}article{width:min(720px,84%);margin:80px auto}h1{font-size:34px;margin-bottom:30px}p{margin:0 0 18px}</style></head>
<body><article><h1>山间随笔</h1><p id="a1">清晨的雾还没有散尽，山谷里的树叶已经悄悄换了颜色。我们沿着石阶慢慢往上走，听见泉水在岩石间转弯。</p>
<p>午后风起，松针落在肩上，像一封没有署名的短信。回头看时，来时的路被树影遮住了一大半，却也觉得格外安静。</p></article></body></html>`;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw));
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
      .map((part) => (part.type === 'text' ? part.text || '' : ''))
      .join('\n');
  }
  return '';
}

function lastUserText(body) {
  const list = Array.isArray(body.messages) ? body.messages : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i].role === 'user') return messageText(list[i]);
  }
  return '';
}

function isFirstRound(body) {
  return lastUserText(body).includes('请解析当前页面上的题目');
}

function isAnthropicFollowup(body) {
  return lastUserText(body).includes('换 Anthropic 模型继续');
}

const FIRST_ROUND_TEXT = String.raw`**答案：B（175）**

**解题思路**

题干中的两个比例是：
- 甲是乙的 \(\frac{2}{3}\)，即甲:乙 = 2:3；
- 乙是丙的 \(\frac{4}{5}\)，即乙:丙 = 4:5。

先把三个团队的比例统一。以乙为中间量：

\[
\begin{aligned}
\text{甲}:\text{乙}&=2:3=8:12\\
\text{乙}:\text{丙}&=4:5=12:15
\end{aligned}
\]

所以原来人数比为：

\[
\text{甲}:\text{乙}:\text{丙}=8:12:15
\]

设原来一份为 \(k\)，则原来人数分别为：

\[
8k,\quad 12k,\quad 15k
\]

招聘后人数比为 \(3:4:6\)。` +
  '\n\n最后比较选项，答案选 B。';

function streamOpenAI(res, body) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  });
  const text = isFirstRound(body)
    ? FIRST_ROUND_TEXT
    : lastUserText(body).includes('为什么不是 C')
      ? '第二轮回答：C 的“率先”缺少比较对象；这里强调游客自觉降低风险，动作主体并不是排队领先。'
      : 'OpenAI 兼容模型追问回答：在同一组上下文里继续解释。';
  const parts = [];
  for (let i = 0; i < text.length; i += 16) parts.push(text.slice(i, i + 16));
  let i = 0;
  const timer = setInterval(() => {
    if (i < parts.length) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: parts[i] }, finish_reason: null }] })}\n\n`);
      i += 1;
    } else {
      clearInterval(timer);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 123, completion_tokens: 45 } })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    }
  }, 8);
}

function streamAnthropic(res, body) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  });
  res.write('event: message_start\ndata: ' + JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 90, output_tokens: 0 } } }) + '\n\n');
  const text = 'Anthropic 追问回答：换模型后仍然保留同一道题和此前的解析上下文。';
  res.write('event: content_block_delta\ndata: ' + JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }) + '\n\n');
  res.write('event: message_delta\ndata: ' + JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 28 } }) + '\n\n');
  res.write('event: message_stop\ndata: {"type":"message_stop"}\n\n');
  res.end();
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/quiz') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(quizHtml());
      return;
    }
    if (req.method === 'GET' && req.url === '/article') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(articleHtml());
      return;
    }
    if (req.method === 'POST' && (req.url === '/v1/chat/completions' || req.url === '/v1/messages')) {
      const body = await readBody(req);
      const kind = req.url.endsWith('/chat/completions') ? 'openai' : 'anthropic';
      requests.push({ kind, body });
      if (kind === 'openai') {
        if (body.stream === false) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { content: '连接成功' } }] }));
        } else {
          streamOpenAI(res, body);
        }
      } else if (body.stream === false) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ content: [{ type: 'text', text: '连接成功' }] }));
      } else {
        streamAnthropic(res, body);
      }
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  } catch (error) {
    res.writeHead(500, { 'content-type': 'text/plain' });
    res.end(String(error));
  }
});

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

function jpegSize(dataUrl) {
  const buffer = Buffer.from(dataUrl.split(',')[1], 'base64');
  let i = 2;
  while (i < buffer.length) {
    if (buffer[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = buffer[i + 1];
    const length = buffer.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { width: buffer.readUInt16BE(i + 7), height: buffer.readUInt16BE(i + 5) };
    }
    i += 2 + length;
  }
  return null;
}

let context;
let userDataDir;
let debugPort = null;
let passCount = 0;
function pass(label) {
  passCount += 1;
  console.log(`PASS  ${label}`);
}

async function getFreePort() {
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let seq = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        const entry = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) entry.reject(new Error(JSON.stringify(message.error)));
        else entry.resolve(message.result);
      }
    };
    ws.onerror = (event) => reject(new Error(`CDP socket error: ${event.message || event.type}`));
    ws.onopen = () => {
      resolve({
        send(method, params = {}) {
          return new Promise((ok, fail) => {
            const id = ++seq;
            pending.set(id, { resolve: ok, reject: fail });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        close() {
          ws.close();
        },
      });
    };
  });
}

try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  serverPort = server.address().port;
  const baseUrl = `http://127.0.0.1:${serverPort}`;
  userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kg-e2e-profile-'));
  debugPort = await getFreePort();
  context = await chromium.launchPersistentContext(userDataDir, {
    headless: true,
    executablePath: chromePath,
    viewport: { width: 1600, height: 1000 },
    deviceScaleFactor: 2,
    args: [
      `--disable-extensions-except=${extDir}`,
      `--load-extension=${extDir}`,
      `--remote-debugging-port=${debugPort}`,
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });

  let workers = context.serviceWorkers();
  if (!workers.length) {
    workers = [await context.waitForEvent('serviceworker', { timeout: 15000 })];
  }
  const sw = workers[0];
  const extId = new URL(sw.url()).host;
  assert.ok(extId, 'extension id');
  pass('extension loaded in a temporary Chromium profile');

  // ---- 1. Configure through the real options page -------------------------
  const options = await context.newPage();
  const optionErrors = [];
  options.on('pageerror', (error) => optionErrors.push(String(error)));
  await options.goto(`chrome-extension://${extId}/options.html`);
  await options.waitForSelector('#profileForm:not([hidden])');
  await options.selectOption('#presetSelect', 'custom-openai');
  await options.fill('#nameInput', 'Mock 视觉模型');
  await options.fill('#baseUrlInput', `${baseUrl}/v1`);
  await options.fill('#modelInput', 'mock-vision');
  await options.fill('#apiKeyInput', 'test-key-openai');
  await options.check('#visionInput');
  await options.click('details.advanced summary');
  await options.fill('#maxTokensInput', '1024');
  await options.click('#saveBtn');
  await options.waitForSelector('#profileList .profile-item');
  const savedSettings = await sw.evaluate(async () => {
    const all = await chrome.storage.local.get('kg_settings_v1');
    return all.kg_settings_v1;
  });
  assert.equal(savedSettings.profiles.length, 1);
  assert.equal(savedSettings.profiles[0].name, 'Mock 视觉模型');
  assert.equal(savedSettings.profiles[0].vision, true);
  assert.equal(savedSettings.profiles[0].maxTokens, 1024);
  assert.equal(savedSettings.activeId, savedSettings.profiles[0].id);
  pass('options page creates and saves a vision-capable OpenAI-compatible model');

  await options.click('#testBtn');
  await options.waitForSelector('#testResult.success', { timeout: 15000 });
  const testText = await options.textContent('#testResult');
  assert.match(testText, /连接成功/);
  const testRequest = requests[requests.length - 1];
  assert.equal(testRequest.kind, 'openai');
  assert.equal(testRequest.body.stream, false);
  assert.equal(testRequest.body.model, 'mock-vision');
  assert.equal(testRequest.body.messages[0].role, 'system');
  pass('options page "test connection" reaches the mock model');
  await options.setViewportSize({ width: 1240, height: 900 });
  await options.screenshot({ path: path.join(artifactDir, 'options.png'), fullPage: true });
  assert.deepEqual(optionErrors, []);
  await options.close();

  // ---- 2. Generic page extraction & floating pill -------------------------
  const quiz = await context.newPage();
  const quizErrors = [];
  quiz.on('pageerror', (error) => quizErrors.push(String(error)));
  await quiz.goto(`${baseUrl}/quiz`);
  await quiz.waitForFunction(() => {
    const host = document.querySelector('#kaogong-ai-extension-root');
    return host && host.style.display === 'block';
  }, null, { timeout: 10000 });
  await quiz.screenshot({ path: path.join(artifactDir, 'quiz-page-with-pill.png') });
  pass('floating "AI 解析" pill appears on a generic quiz page');

  const article = await context.newPage();
  await article.goto(`${baseUrl}/article`);
  await article.waitForFunction(() => Boolean(document.querySelector('#kaogong-ai-extension-root')));
  const hiddenOnArticle = await article.evaluate(
    () => document.querySelector('#kaogong-ai-extension-root').style.display,
  );
  assert.equal(hiddenOnArticle, 'none');
  await article.evaluate(() => {
    const target = document.getElementById('a1');
    const range = document.createRange();
    range.selectNodeContents(target);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await article.waitForFunction(
    () => document.querySelector('#kaogong-ai-extension-root')?.style.display === 'block',
    null,
    { timeout: 3000 },
  );
  pass('pill stays hidden off-topic and appears when the user selects text');
  await article.close();

  const tabId = await sw.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => t.url && t.url.endsWith('/quiz'));
    return tab?.id ?? null;
  });
  assert.equal(typeof tabId, 'number');
  pass('service worker located the quiz tab');

  // ---- 3. Side panel in a test page (explicit tabId) ----------------------
  const panel = await context.newPage();
  const panelErrors = [];
  panel.on('pageerror', (error) => panelErrors.push(String(error)));
  panel.on('console', (msg) => {
    if (msg.type() === 'error') console.log('[panel console error]', msg.text());
  });
  await panel.goto(`chrome-extension://${extId}/sidepanel.html?tabId=${tabId}`);
  await panel.waitForSelector('#welcome:not([hidden])');
  await panel.waitForFunction(() => document.querySelector('#modelSelect')?.value !== '');
  assert.match(await panel.textContent('#modelSelect'), /Mock 视觉模型/);
  pass('side panel restores the saved model selection');

  await quiz.bringToFront();
  await panel.evaluate(() => document.getElementById('analyzeWelcomeBtn').click());
  await panel.waitForSelector('#thread:not([hidden])', { timeout: 20000 });
  await panel.bringToFront();
  await panel.waitForFunction(
    () =>
      !document.querySelector('#stopBtn').hidden === false &&
      document.querySelector('#questionInput').disabled === false &&
      [...document.querySelectorAll('.msg.assistant .md')].some((n) => n.textContent.includes('答案：B')),
    null,
    { timeout: 20000 },
  );
  pass('one click captures the page, opens a thread, and streams a Markdown answer');

  await panel.waitForFunction(
    () =>
      document.querySelectorAll('.msg.assistant .math-block .katex').length >= 2 &&
      document.querySelectorAll('.msg.assistant .math-inline:not(.math-display) .katex').length >= 2,
    null,
    { timeout: 10000 },
  );
  const mathReport = await panel.evaluate(() => {
    const answer = document.querySelector('.msg.assistant');
    const md = answer.querySelector('.md');
    return {
      katexCount: answer.querySelectorAll('.katex').length,
      blocks: answer.querySelectorAll('.math-block').length,
      inline: answer.querySelectorAll('.math-inline:not(.math-display)').length,
      answerLine: Boolean(answer.querySelector('p.answer-line')),
      sectionHeading: Boolean(answer.querySelector('h3.section-heading')),
      visibleText: md.innerText,
    };
  });
  assert.ok(mathReport.katexCount >= 6, 'KaTeX rendered formulas');
  assert.ok(mathReport.blocks >= 3, 'display math became blocks');
  assert.ok(mathReport.inline >= 3, 'inline math was rendered inline');
  assert.equal(mathReport.answerLine, true, 'answer callout is styled');
  assert.equal(mathReport.sectionHeading, true, 'bold section title is styled as heading');
  assert.equal(mathReport.visibleText.includes('\\frac'), false, 'no raw TeX fractions visible');
  assert.equal(mathReport.visibleText.includes('\\['), false, 'no raw display delimiters visible');
  const mathVariants = await panel.evaluate(async () => {
    const { renderMarkdown } = await import('./shared/markdown.js');
    const host = document.createElement('div');
    host.appendChild(
      renderMarkdown('```latex\n\\frac{1}{2}\n```\n\n行内 $x^2$ 与 $$y = 2x$$。'),
    );
    return {
      katex: host.querySelectorAll('.katex').length,
      blocks: host.querySelectorAll('.math-block').length,
      pre: host.querySelectorAll('pre').length,
      rawDollar: host.innerText.includes('$'),
    };
  });
  assert.ok(mathVariants.katex >= 3, '$...$ / $$...$$ / latex fence variants render');
  assert.equal(mathVariants.blocks, 1, 'latex code fence becomes a display block');
  assert.equal(mathVariants.pre, 0, 'latex fence is not shown as code');
  assert.equal(mathVariants.rawDollar, false, 'no raw dollar delimiters visible');
  pass('LaTeX fractions and display equations render with KaTeX; answer/section styling applied');

  const firstRound = requests.find(
    (r) => r.kind === 'openai' && r.body.stream !== false && isFirstRound(r.body),
  );
  assert.ok(firstRound, 'first-round model request captured');
  const body0 = firstRound.body;
  assert.equal(body0.messages[0].role, 'system');
  assert.match(body0.messages[0].content, /考试辅导老师/);
  const firstUser = body0.messages.find((m) => m.role === 'user');
  const requestText = messageText(firstUser);
  assert.match(requestText, /草原生态脆弱/);
  assert.match(requestText, /敬畏 主动/);
  assert.match(requestText, /当前屏幕可见文字/);
  assert.equal(requestText.includes('REMOTE_ONLY_MARKER'), false);
  assert.equal(requestText.includes('HIDDEN_ONLY_MARKER'), false);
  assert.equal(requestText.includes('VISIBILITY_ONLY_MARKER'), false);
  assert.ok(Array.isArray(firstUser.content), 'vision request uses multi-part content');
  const imagePart = firstUser.content.find((part) => part.type === 'image_url');
  assert.ok(imagePart, 'screenshot is attached when vision is on');
  assert.match(imagePart.image_url.url, /^data:image\/jpeg;base64,/);
  const dims = jpegSize(imagePart.image_url.url);
  assert.ok(dims && Math.max(dims.width, dims.height) <= 2000, 'screenshot was downsized');
  assert.ok(dims.width > 1000, 'screenshot remains legible after downsizing');
  pass('extraction is viewport-scoped; screenshot is attached and resized for tokens');

  const contextMeta = await panel.textContent('#contextMeta');
  assert.match(contextMeta, /含当前画面截图/);
  assert.match(contextMeta, /已读取/);
  await panel.setViewportSize({ width: 390, height: 960 });
  await sleep(300);
  await panel.screenshot({ path: path.join(artifactDir, 'panel-answer.png') });
  await panel.emulateMedia({ colorScheme: 'dark' });
  await sleep(250);
  const darkMath = await panel.evaluate(() => ({
    katexCount: document.querySelectorAll('.msg.assistant .katex').length,
    overflow: document.querySelector('#main').scrollWidth > document.querySelector('#main').clientWidth,
  }));
  assert.ok(darkMath.katexCount >= 6);
  assert.equal(darkMath.overflow, false, 'math blocks do not cause horizontal page overflow');
  await panel.screenshot({ path: path.join(artifactDir, 'panel-answer-dark.png') });
  await panel.emulateMedia({ colorScheme: 'light' });
  pass('panel screenshot saved');

  // ---- 4. Follow-up retains question context and chat history -------------
  const beforeFollowup = requests.length;
  await panel.fill('#questionInput', '为什么不是 C？');
  await panel.press('#questionInput', 'Enter');
  await panel.waitForFunction(
    () => [...document.querySelectorAll('.msg.assistant .md')].some((n) => n.textContent.includes('第二轮回答')),
    null,
    { timeout: 20000 },
  );
  await waitFor(() => requests.length > beforeFollowup, 5000, 'follow-up request');
  const followRequest = requests[requests.length - 1];
  assert.equal(followRequest.kind, 'openai');
  const roles = followRequest.body.messages.map((m) => m.role);
  assert.deepEqual(roles, ['system', 'user', 'assistant', 'user']);
  assert.match(messageText(followRequest.body.messages[1]), /草原生态脆弱/);
  assert.match(followRequest.body.messages[2].content, /答案：B/);
  assert.equal(messageText(followRequest.body.messages[3]), '为什么不是 C？');
  await sleep(300);
  await panel.screenshot({ path: path.join(artifactDir, 'panel-followup.png') });
  pass('follow-up asks the same model with the question and prior answer retained');

  // ---- 5. Switch to an Anthropic profile at runtime -----------------------
  const anthropicProfile = {
    id: 'mock-anthropic-profile',
    name: 'Mock Claude',
    protocol: 'anthropic',
    baseUrl: `${baseUrl}/v1`,
    model: 'mock-claude',
    apiKey: 'test-key-anthropic',
    vision: true,
    maxTokens: 1024,
    extraInstructions: '',
    createdAt: Date.now(),
  };
  await sw.evaluate(async (profile) => {
    const all = await chrome.storage.local.get('kg_settings_v1');
    const current = all.kg_settings_v1;
    current.profiles.push(profile);
    await chrome.storage.local.set({ kg_settings_v1: current });
  }, anthropicProfile);
  await panel.waitForFunction(
    () => [...document.querySelectorAll('#modelSelect option')].some((o) => o.value === 'mock-anthropic-profile'),
    null,
    { timeout: 5000 },
  );
  await panel.selectOption('#modelSelect', 'mock-anthropic-profile');
  await panel.waitForFunction(
    () => document.querySelector('#modelSelect').value === 'mock-anthropic-profile',
    null,
    { timeout: 5000 },
  );
  const beforeAnthropic = requests.length;
  await panel.fill('#questionInput', '换 Anthropic 模型继续');
  await panel.click('#sendBtn');
  await panel.waitForFunction(
    () => [...document.querySelectorAll('.msg.assistant .md')].some((n) => n.textContent.includes('Anthropic 追问回答')),
    null,
    { timeout: 20000 },
  );
  await waitFor(() => requests.length > beforeAnthropic, 5000, 'Anthropic follow-up request');
  const anthropicRequest = requests[requests.length - 1];
  assert.equal(anthropicRequest.kind, 'anthropic');
  assert.equal(anthropicRequest.body.model, 'mock-claude');
  assert.equal(anthropicRequest.body.stream, true);
  assert.equal(anthropicRequest.body.max_tokens, 1024);
  assert.ok(Array.isArray(anthropicRequest.body.messages), 'Anthropic messages array');
  assert.equal(anthropicRequest.body.messages[0].role, 'user');
  assert.ok(
    anthropicRequest.body.messages[0].content.some((part) => part.type === 'image'),
    'Anthropic image block retained',
  );
  const anthropicText = lastUserText(anthropicRequest.body);
  assert.equal(anthropicText, '换 Anthropic 模型继续');
  pass('runtime model switch uses Anthropic Messages API and keeps the thread');

  // ---- 5b. Text highlighted by the user takes priority ---------------------
  await quiz.bringToFront();
  await quiz.evaluate(() => {
    const target = document.getElementById('select-target');
    const range = document.createRange();
    range.selectNodeContents(target);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await quiz.waitForFunction(
    () => document.querySelector('#kaogong-ai-extension-root')?.style.display === 'block',
  );
  const beforeSelectionCapture = requests.length;
  await panel.evaluate(() => document.getElementById('reanalyzeBtn').click());
  await waitFor(() => requests.length > beforeSelectionCapture, 10000, 'selection capture request');
  const selectionRequest = requests[requests.length - 1];
  const selectionContextText = selectionRequest.body.messages
    .filter((m) => m.role === 'user')
    .map((m) => messageText(m))
    .join('\n');
  assert.match(selectionContextText, /用户选中的文字/);
  assert.match(selectionContextText, /草原生态脆弱，游客却漫天撒纸屑/);
  await panel.bringToFront();
  await panel.waitForFunction(
    () => document.querySelector('#contextPreview')?.textContent.startsWith('已选：'),
    null,
    { timeout: 10000 },
  );
  await panel.waitForFunction(
    () =>
      document.querySelector('#stopBtn').hidden &&
      [...document.querySelectorAll('.msg.assistant .md')].some((n) => n.textContent.includes('Anthropic 追问回答')),
    null,
    { timeout: 20000 },
  );
  await sleep(250);
  await panel.screenshot({ path: path.join(artifactDir, 'panel-selection.png') });
  pass('highlighted question text is captured with priority and shown in the context card');

  assert.deepEqual(panelErrors, []);
  assert.deepEqual(quizErrors, []);
  await sleep(300);
  await panel.screenshot({ path: path.join(artifactDir, 'panel-anthropic.png') });
  await panel.emulateMedia({ colorScheme: 'dark' });
  await sleep(200);
  await panel.screenshot({ path: path.join(artifactDir, 'panel-dark.png') });

  // ---- 6. Click the in-page pill: real side panel + auto analysis ----------
  // Playwright does not expose Chrome's side panel as a normal tab, so close
  // the fixed-tab test page first and inspect the side panel WebContents via CDP.
  await panel.close();
  await quiz.bringToFront();
  const beforeRealPanel = requests.length;
  await quiz.locator('#kaogong-ai-extension-root button.kg-btn').click();

  async function listTargets() {
    return (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json());
  }

  const sideTarget = await waitFor(async () => {
    const targets = await listTargets();
    return targets.find(
      (t) =>
        t.type === 'page' &&
        t.url === `chrome-extension://${extId}/sidepanel.html`,
    );
  }, 10000, 'real side panel target');
  const sideCdp = await connectCdp(sideTarget.webSocketDebuggerUrl);
  await sideCdp.send('Runtime.enable');
  await sideCdp.send('Page.enable');
  const evalInSidePanel = async (expression) => {
    const result = await sideCdp.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || 'side panel evaluation failed');
    }
    return result.result.value;
  };
  await waitFor(
    async () => {
      try {
        return await evalInSidePanel(`(() => {
          const thread = document.querySelector('#thread');
          if (!thread || thread.hidden) return false;
          const stop = document.querySelector('#stopBtn');
          const input = document.querySelector('#questionInput');
          const md = [...document.querySelectorAll('.msg.assistant .md')].map((n) => n.textContent).join('\\n');
          return stop && stop.hidden && input && !input.disabled && md.includes('Anthropic 追问回答');
        })()`);
      } catch {
        return false;
      }
    },
    20000,
    'real side panel automatic analysis',
  );
  assert.equal(await evalInSidePanel(`document.querySelector('#thread').hidden`), false);
  assert.equal(
    await evalInSidePanel(`document.querySelector('#modelSelect').value`),
    'mock-anthropic-profile',
  );
  await waitFor(() => requests.length > beforeRealPanel, 5000, 'real panel capture request');
  const realPanelRequest = requests[requests.length - 1];
  assert.equal(realPanelRequest.kind, 'anthropic');
  assert.match(lastUserText(realPanelRequest.body), /草原生态脆弱/);
  assert.match(lastUserText(realPanelRequest.body), /请解析当前页面上的题目/);
  assert.match(lastUserText(realPanelRequest.body), /用户选中的文字/);
  assert.equal(JSON.stringify(realPanelRequest.body).includes('REMOTE_ONLY_MARKER'), false);
  const sideShot = await sideCdp.send('Page.captureScreenshot', { format: 'png' });
  await fs.writeFile(
    path.join(artifactDir, 'real-sidepanel.png'),
    Buffer.from(sideShot.data, 'base64'),
  );
  sideCdp.close();
  pass('clicking the page pill opens Chrome\'s real side panel and auto-captures the question');

  console.log(`\nALL ${passCount} E2E CHECKS PASSED`);
  console.log(`Artifacts: ${artifactDir}`);
} finally {
  if (context) await context.close().catch(() => {});
  server.close();
  if (userDataDir) await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
}

# 技术架构

## 1. 总览

AI 刷题助手是一个无构建步骤的 Chrome Manifest V3 扩展，使用原生 ES Modules、CSS 和扩展 API。它由扩展侧和可选的邀请码服务端组成：

```text
┌────────────────────┐     消息      ┌─────────────────────────┐
│ 页面 (内容脚本)     │ ───────────▶ │ Service Worker          │
│ extractor + content │              │ 读页协调 / 截图 / 流式   │
└────────────────────┘              │ 模型请求 / 配置 / 测试   │
        ▲                           └──────────┬──────────────┘
        │ 读取视口、隐藏悬浮按钮                  │ Port 流式事件
        │                                       ▼
┌────────────────────┐              ┌─────────────────────────┐
│ 答题网页             │              │ 侧边栏 sidepanel.html    │
└────────────────────┘              │ 解析 / 追问 / 渲染 / 会话 │
                                    └──────────┬──────────────┘
                                               │ 打开 / 编辑
                                    ┌──────────▼──────────────┐
                                    │ options.html 模型设置页  │
                                    └─────────────────────────┘

邀请码模式（可选）：
侧边栏 ──设备 token──▶ server/（Node + SQLite 邀请码服务） ──上游 Key──▶ 模型服务
```

## 2. 组件

### 2.1 内容脚本

#### `content/extractor.js`

- `looksLikeQuiz()`：根据选项标记、题型词、表单控件和网址／标题判断是否像答题页面，用于决定是否显示页面悬浮按钮。
- `extractVisibleText()`：遍历文本节点，计算 `Range.getClientRects()`，只收集当前视口内可见文字；按最近块级容器分组，形成阅读顺序。
- `extractPageData()`：返回标题、URL、可见文字、是否截断、选中文字、视口尺寸、页面判断结果和提取时间。
- 选中文字少于 8 个字符时不会作为「当前题目优先内容」。

#### `content/content.js`

- 创建封闭样式的悬浮按钮（Shadow DOM），只在「像答题页」或存在足够选区的页面显示。
- 用户点击时保存选区，发送 `KG_OPEN_AND_ANALYZE`。
- 处理 `KG_PREPARE_CAPTURE` / `KG_EXTRACT` / `KG_RESTORE_UI` 消息：截图前暂时隐藏按钮，避免自家 UI 入镜。

内容脚本在 `document_idle` 注入所有 `http://*/*` 与 `https://*/*` 页面，不对 Chrome 内置页面、扩展商店等特殊页面生效。

### 2.2 Service Worker `background.js`

- 配置 `chrome.sidePanel`：工具栏点击直接打开侧边栏；页面按钮点击时，在用户手势内调用 `chrome.sidePanel.open`。
- 页面按钮入口写入短时会话标记，并通知已打开的侧边栏。侧边栏冷启动时检查该标记，自动开始读题。
- 响应 `KG_CAPTURE_TAB`，通过内容脚本读取文字，并调用 `chrome.tabs.captureVisibleTab` 获取可见画面。
- 使用 `OffscreenCanvas` 把截图最长边压缩到 2000 px 以内，JPEG 质量 0.82。
- 通过 `chrome.runtime.onConnect` 的 `kg-chat` 端口流式转发模型事件。
- 在 Worker 中加载完整配置（含 API Key）并发出 `fetch`，内容脚本和页面 DOM 接触不到 Key。
- 提供 `KG_TEST_PROFILE` 最小连接测试。

### 2.3 侧边栏 `sidepanel.*`

- 页面状态：当前模型公开配置、当前标签页、当前会话、当前流式连接。
- 主操作：
  - `KG_CHECK_PENDING` → 读取待解析标记；
  - `KG_CAPTURE_TAB` → 获取捕获结果；
  - 打开 `kg-chat` 端口 → 发送模型请求、接收增量；
  - `KG_SET_ACTIVE` → 切换当前使用模型。
- 会话以标签页 ID 为键保存在 `chrome.storage.session`，`chrome.tabs.onActivated` 时加载对应标签页的会话。
- 追问时将历史会话重新打包发送：system、当前题目的用户消息（含图片）、先前回答、当前追问。
- Markdown 由 `shared/markdown.js` 渲染成 DOM；不使用模型输出的 `innerHTML`。
- 支持停止、重试、复制、错误展示、自动滚动、浅色／深色主题和 `prefers-reduced-motion`。

### 2.4 设置页 `options.*`

- 管理 `profiles` 数组：每项包含名称、协议、Base URL、模型 ID、API Key、视觉开关、最大输出 tokens、补充偏好。
- 支持服务商预设、快速填入、显示／隐藏 Key、保存、设为当前、测试连接、删除。
- 保存写入 `chrome.storage.local` 的 `kg_settings_v1`，所有扩展上下文通过 `storage.onChanged` 或消息更新。

### 2.5 邀请码页 `invite.*`

- 输入「服务地址 + 邀请码」，通过 Worker 的 `KG_MANAGED_ACTIVATE` 请求服务端 `/api/activate`；
- 展示托管模型、设备凭证有效期、邀请码有效期、今日用量和每日额度；
- 支持刷新 `/api/me`、退出邀请码服务（只移除本地凭证，不删除服务端记录）；
- 不接触模型 API Key，只显示服务端返回的公开状态。

### 2.6 邀请码服务端 `server/`

- 无外部运行依赖：`node:http` + Node 24 内置 `node:sqlite`。
- `store.mjs`：配置加载、SQLite schema、邀请码哈希、设备、额度表、管理辅助函数。
- `app.mjs`：HTTP 路由、设备鉴权、激活/额度/模型代理；`index.mjs` 启动；`admin.mjs` 本地 CLI。
- 上游配置保存在 `server/config.json`（已 `.gitignore`），包含模型 API Key，绝不进入扩展。
- 管理接口不暴露 HTTP，仅通过本机 CLI 操作 SQLite。

### 2.7 共享模块

| 文件 | 职责 |
|---|---|
| `shared/providers.js` | 内置预设、配置规范化、公开配置脱敏、请求构造、SSE 解析、错误消息处理 |
| `shared/prompts.js` | 系统提示、题目上下文组装、首轮提问与追问占位文案 |
| `shared/markdown.js` | 安全 Markdown → DOM、LaTeX 占位保护、KaTeX 渲染、公式缓存 |
| `vendor/katex/` | 本地 KaTeX 0.19.5 与字体，无远程脚本 |

## 3. 请求格式

### 3.1 OpenAI 兼容

```http
POST {baseUrl}/chat/completions
Authorization: Bearer {apiKey}
Content-Type: application/json

{
  "model": "...",
  "messages": [
    { "role": "system", "content": "..." },
    { "role": "user", "content": [
        { "type": "text", "text": "..." },
        { "type": "image_url", "image_url": { "url": "data:image/jpeg;base64,..." } }
    ]}
  ],
  "stream": true,
  "max_tokens": 4096
}
```

当配置关闭「支持图片」时，`content` 退化为纯文本字符串，不发送 `image_url`。

### 3.2 Anthropic Messages

```http
POST {baseUrl}/messages
x-api-key: {apiKey}
anthropic-version: 2023-06-01
anthropic-dangerous-direct-browser-access: true
Content-Type: application/json

{
  "model": "...",
  "max_tokens": 4096,
  "system": "...",
  "messages": [
    { "role": "user", "content": [
        { "type": "image", "source": { "type": "base64", "media_type": "image/jpeg", "data": "..." } },
        { "type": "text", "text": "..." }
    ]}
  ],
  "stream": true
}
```

连续同角色消息会合并在同一个请求块中；图片只附在初始用户消息。

### 3.3 流式解析与错误

- OpenAI：解析 `data:` 行中的 `choices[0].delta.content`、`reasoning_content`、`finish_reason`、`usage` 和 `[DONE]`。
- Anthropic：解析 `message_start`、`content_block_delta`（text_delta／thinking_delta）、`message_delta`、`message_stop`。
- 流内错误 `error` 事件转为可见错误信息。
- 返回不是 `text/event-stream` 时，兼容按 JSON 文本或 `data:` 行解析的网关。
- 401/404/400 等非 2xx 响应读取并截断错误正文，显示在侧边栏。

## 4. 数据流

### 4.1 点击页面悬浮按钮

1. 内容脚本记录选区，向 Worker 发送 `KG_OPEN_AND_ANALYZE`。
2. Worker 写 `kg_pending_<tabId>` 时间戳，在用户手势内 `chrome.sidePanel.open({ windowId })`，再广播 `KG_TRIGGER_CAPTURE`。
3. 侧边栏已打开则收到消息；没打开则加载后通过 `KG_CHECK_PENDING` 消费待解析标记并自动读题。
4. 侧边栏调用 `KG_CAPTURE_TAB`：
   - 后台校验目标标签页是否前台；
   - 内容脚本 `KG_PREPARE_CAPTURE` 隐藏悬浮按钮并等待合成器绘制；
   - `KG_EXTRACT` 返回文字等数据；
   - `captureVisibleTab` 捕获 JPEG 并压缩；
   - `KG_RESTORE_UI` 恢复按钮。
5. 侧边栏新建会话，构造第一轮消息，打开 `kg-chat` 端口并发送 `start`。
6. 后台按选定模型配置构造请求、解析 SSE，把 `text`、`reasoning`、`usage`、`error` 事件发回侧边栏。
7. 侧边栏累计文本、更新 Markdown／KaTeX、结束写入会话存储。

### 4.2 追问

1. 侧边栏追加 user 文本，追加 assistant 占位。
2. 组装时排除当前 assistant 占位；包含初始题目、图片（仅视觉模型）、先前 assistant 完整回答、追问。
3. 走新的 `kg-chat` 端口；后台使用当前选择的模型配置发送。
4. 切换模型不会清空会话；只影响下一次请求。

### 4.3 截图与窗口状态

- `chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 80 })` 只能捕获当前窗口的活动标签页。
- 后台校验 `active[0].id === tabId`，避免给未在前台的页面附上错误截图；不满足时返回可读错误，让用户切回页面。
- 截图缩放到最长边 2000 px 以控制视觉 token 消耗，同时保留中文可读性。
- 悬浮按钮在截图前临时 `display:none`，防止自家 UI 进入截图。

### 4.4 邀请码托管模式

1. 管理员运行 `npm run server`，通过 `npm run invite -- create` 生成邀请码。
2. 用户在邀请码页提交服务地址和邀请码；Worker 调 `/api/activate`，传入本机随机 `installId`。
3. 服务端校验邀请码有效期、激活名额；按 `(code, installId)` 绑定设备，返回随机设备 token；数据库只存 token 的 SHA-256。
4. Worker 把 `{ baseUrl, token, installId, 公开 upstream/limits }` 存到 `chrome.storage.local` 的 `kg_managed_v1`。
5. 侧边栏检测到 `kg_managed_v1` 后进入托管模式：模型选择器变为不可切换的「邀请码服务 · 模型名」，隐藏本地模型设置入口。
6. 解析/追问时，侧边栏经 `kg-chat` 端口发 `mode: 'managed'`；Worker 向 `${baseUrl}/api/chat` 发送 `Authorization: Bearer <token>` 和标准化消息。
7. 服务端校验设备、邀请码状态、每日请求和 token 额度，用服务端配置的上游 Key 构造请求；把上游 SSE 归一化为 `text` / `reasoning` / `usage` / `finish` / `error` 事件，再流回 Worker。
8. 侧边栏照常渲染 Markdown + KaTeX、累计 usage；退出邀请码服务时移除 `kg_managed_v1`，回到本地模型模式。

托管模式只发送标准化 `{ system, messages }`，不暴露上游 Base URL 或 Key。当前服务端一个实例对应一个上游模型；更换模型需要改配置并重启。

## 5. 存储

| 键 | 区域 | 内容 |
|---|---|---|
| `kg_settings_v1` | `chrome.storage.local` | `{ profiles: [...], activeId }`，包括各模型 Base URL、模型、Key、视觉开关、maxTokens、补充偏好 |
| `kg_managed_v1` | `chrome.storage.local` | 邀请码服务地址、设备 token、installId、公开 upstream 信息、limits、有效期 |
| `kg_install_id` | `chrome.storage.local` | 扩展本机随机安装标识，用于设备绑定 |
| `kg_pending_<tabId>` | `chrome.storage.session` | 页面按钮触发的时间戳，30 秒内有效，侧边栏消费后删除 |
| `kg_thread_<tabId>` | `chrome.storage.session` | 当前标签页的捕获信息与会话消息；关闭浏览器清空 |

`publicSettings` 会从模型配置中去除 `apiKey`，只给侧边栏等 UI 使用；完整配置只在背景 Worker 与设置页内读取。

## 6. 文字提取算法

- 使用 `TreeWalker(NodeFilter.SHOW_TEXT)` 遍历文本节点；
- 跳过 `script/style/noscript/template/option/title`、`contenteditable` 和扩展自己的 UI；
- 用 `Range.getClientRects()` 判断节点是否有矩形区域与当前视口相交；
- 按「最近的块级祖先」分组，中文片段直接连接，英文／数字边界补空格；
- 去掉相邻完全重复行；
- 最多保留 20000 字符，并标记 `truncated`；
- 选中文字独立存储，最多 8000 字符。

页面判断 `looksLikeQuiz()` 使用保守启发式：A-F 选项行、题型词、radio/checkbox、URL/标题中的 quiz/exam 词汇等；它只决定是否显示页面按钮，不影响侧边栏的「解析当前题」兜底。

## 7. Markdown 与公式渲染

`shared/markdown.js` 的流程：

1. `protectInline` 先把行内代码和公式替换为私有区占位符，避免 `_`、`*` 被 Markdown 强调规则误解析；
2. 行内解析 `**粗体**`、`__粗体__`、`*斜体*`、链接、行内代码；
3. 块级解析代码围栏、`\[...\]`、`$$...$$`、`\begin{env}...\end{env}`、标题、独立粗体小节、答案框、列表、表格、引用和段落；
4. 公式用内置 `katex.render()` 生成本地 DOM；`throwOnError` + 失败降级为原始 TeX；
5. 用小型 LRU 缓存（最多 256 条）复用已渲染的公式节点，减少流式刷新时的重复解析；
6. 所有模型文本均通过 `textContent` 或 DOM 文本节点，不把模型输出拼入 `innerHTML`。

排版 CSS 位于 `sidepanel.css`：答案高亮框、带色条的小节标题、列表 marker、表格横向滚动、独立公式卡片、深色主题适配。

## 8. 安全设计

- API Key 只存在 `chrome.storage.local` 并只在 Worker 的 `fetch` 中使用；
- 内容脚本不读取配置，用户页面 DOM 也接触不到 Key；
- 模型输出按纯文本处理；只对本地生成的静态 HTML（例如 loading 小点）使用 `innerHTML`；
- 不加载远程脚本，不执行模型给出的代码；
- KaTeX 以本地文件打包，`trust: false`；
- 不做跨站数据汇总，不调用分析服务。
- 邀请码模式：上游 Key 只在 `server/config.json`/服务端进程；邀请码只存 SHA-256；设备 token 只存 SHA-256；`/api/activate`、`/api/me`、`/api/chat` 不返回上游 Key 或 Base URL；服务端没有 HTTP 管理接口。

## 9. 测试与验证

- `npm test`：Node 内置测试运行器（12 项），覆盖配置归一化、脱敏、请求构造、图片开关、SSE 分块、OpenAI/Anthropic 流事件、非流式 JSON、错误解析，以及邀请码服务的激活/设备名额/代理/额度/撤销集成测试。
- `npm run test:e2e`：Playwright 驱动真实 Chrome 扩展运行时：
  - 临时 Chromium 配置，不碰用户日常 profile；
  - 本地假题库页面 + 假模型 HTTP 服务；
  - 设置页保存/测试连接；
  - 页面悬浮按钮、普通页面选词显示按钮；
  - 窗口文字提取、屏幕外／隐藏文字排除、截图压缩尺寸；
  - LaTeX（`\frac`、`\[...\]`、`$...$`、`$$...$$`、`latex` 围栏）；
  - 追问上下文、切换 Anthropic 模型；
  - 选中文字优先；
  - 点击悬浮按钮打开 Chrome **真实侧边栏**并自动解析。

端到端测试不调用任何真实模型或 API Key。

- `npm run test:e2e:managed`：邀请码托管模式端到端测试（7 项）：
  - 通过真实邀请码页激活邀请码；
  - 侧边栏无本地模型也进入托管模式，只拿到公开状态；
  - 通过服务端代理完成解析与追问，验证上游 Key 未进入扩展；
  - 验证每日请求额度在服务端生效，并验证邀请码页刷新用量。

## 10. 兼容性与限制

- 支持 Chrome 116+ 的 Side Panel API；不支持 Firefox 的 `sidePanel`。
- 不支持 Chrome 内置页、Chrome Web Store、新标签页等受保护页面。
- 内容脚本默认在顶层框架运行，跨域 iframe 文字无法保证提取；截图可被视觉模型看到。
- 当前只做视口截图，不做整页滚动截图。
- 模型协议只覆盖 Chat Completions 与 Anthropic Messages；其他自有协议需要适配 `shared/providers.js` 或使用网关转换。
- 未做代理认证、自定义 HTTP 头、私有 CA 等企业网络特殊配置。
- 邀请码服务需要 Node 24+；当前单实例单上游模型，未实现多租户/计费/管理后台；公网部署需自行加 HTTPS 反代和限流。

## 11. 第三方组件

KaTeX 0.19.5，MIT License；源码与许可文本在 `vendor/katex/`。

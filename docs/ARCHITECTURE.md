# 技术架构

## 1. 总览

AI 刷题助手由 Chrome Manifest V3 扩展和可选的邀请码服务端组成。v2.0.0 起，扩展只使用邀请码服务端：模型配置、模型 Key 和上游请求全部在服务端。

```text
┌────────────────────┐     消息      ┌─────────────────────────┐
│ 页面 (内容脚本)     │ ───────────▶ │ Service Worker          │
│ extractor + content │              │ 读页协调 / 截图 / 流式   │
└────────────────────┘              │ 邀请码请求 / 会话存储     │
        ▲                           └──────────┬──────────────┘
        │ 读取视口、隐藏悬浮按钮                  │ Port 流式事件
        │                                       ▼
┌────────────────────┐              ┌─────────────────────────┐
│ 答题网页             │              │ 侧边栏 sidepanel.html    │
└────────────────────┘              │ 解析 / 追问 / 服务端选模型 │
                                    └──────────┬──────────────┘
                                               │
                                    ┌──────────▼──────────────┐
                                    │ invite.html 邀请码服务页  │
                                    └──────────┬──────────────┘
                                               │ 设备 token
                                    ┌──────────▼──────────────┐
                                    │ server/ Node + SQLite    │
                                    │ 邀请码 / 设备 / 额度      │
                                    │ models[] + 上游 Key       │
                                    └──────────┬──────────────┘
                                               │ 按 modelId 选择上游
                                               ▼
                                       模型服务 (OpenAI / Anthropic…)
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
- 响应 `KG_CAPTURE_TAB`：通过内容脚本读取文字，调用 `chrome.tabs.captureVisibleTab` 获取可见画面，并压缩到最长边 2000 px。
- 邀请码相关消息：
  - `KG_MANAGED_ACTIVATE`：调用 `/api/activate`，保存设备 token、模型列表、默认模型；
  - `KG_GET_MANAGED_STATUS`：返回本地缓存的公开状态；
  - `KG_MANAGED_ME`：调用 `/api/me`，刷新模型列表、有效期和用量；
  - `KG_SET_MANAGED_MODEL`：校验并保存当前选择的 `modelId`；
  - `KG_MANAGED_LOGOUT`：移除本机设备配置。
- 通过 `kg-chat` 端口把解析/追问转发给 `${baseUrl}/api/chat`，请求体带 `modelId`，Authorization 使用设备 token。
- 接收服务端标准化 SSE（`text` / `reasoning` / `usage` / `finish` / `error`），转发给侧边栏。
- 模型 API Key 和上游 Base URL 不进入 Worker；Worker 只保存设备 token。

### 2.3 侧边栏 `sidepanel.*`

- 页面状态：邀请码服务公开信息（`models`、`defaultModelId`、`selectedModelId`）、当前标签页、当前会话、当前流式连接。
- 顶部模型下拉框**只渲染服务端返回的 `models`**；选择后调用 `KG_SET_MANAGED_MODEL`。
- 「刷新模型」调用 `KG_MANAGED_ME` 获取服务端最新模型列表；「邀请码」/齿轮打开 `invite.html`。
- 没有本地模型配置、没有 API Key 设置、没有连接测试。
- 会话以标签页 ID 为键保存在 `chrome.storage.session`，`chrome.tabs.onActivated` 时加载对应标签页的会话。
- 追问时将历史会话重新打包发送：system、当前题目的用户消息（含图片）、先前回答、当前追问；若所选模型 `vision=false`，不发送图片。
- Markdown 由 `shared/markdown.js` 渲染成 DOM；不使用模型输出的 `innerHTML`。
- 支持停止、重试、复制、错误展示、自动滚动、浅色／深色主题和 `prefers-reduced-motion`。

### 2.4 邀请码页 `invite.*`

- 输入「服务地址 + 邀请码」，通过 Worker 的 `KG_MANAGED_ACTIVATE` 请求 `/api/activate`。
- 展示邀请码标签、服务端模型列表、设备凭证有效期、邀请码有效期、今日用量和每日额度。
- 支持刷新 `/api/me`、退出邀请码服务（只移除本机设备凭证，不删除服务端记录）。
- 不接触模型 API Key，只显示服务端返回的公开状态。

### 2.5 邀请码服务端 `server/`

- 无外部运行依赖：`node:http` + Node 24 内置 `node:sqlite`。
- `store.mjs`：配置加载、SQLite schema、邀请码哈希、设备、额度表、管理辅助函数。
- `app.mjs`：HTTP 路由、设备鉴权、激活/额度/多模型代理；`index.mjs` 启动；`admin.mjs` 本地 CLI。
- `config.json` 的 `models` 数组保存所有上游模型配置（`id`、`name`、`protocol`、`baseUrl`、`model`、`apiKey`、`vision`、`maxTokens`）。
- 服务端只向扩展返回公开模型字段：`id`、`name`、`model`、`vision`、`maxTokens`。
- 管理接口不暴露 HTTP，仅通过本机 CLI 操作 SQLite。

### 2.6 共享模块

| 文件 | 职责 |
|---|---|
| `shared/providers.js` | 请求构造、SSE 解析、错误消息处理；服务端复用 `buildChatRequest` / `parseStreamPayload` |
| `shared/prompts.js` | 系统提示、题目上下文组装、首轮提问与追问占位文案 |
| `shared/markdown.js` | 安全 Markdown → DOM、LaTeX 占位保护、KaTeX 渲染、公式缓存 |
| `vendor/katex/` | 本地 KaTeX 0.19.5 与字体，无远程脚本 |

## 3. 请求与协议

### 3.1 扩展 → 邀请码服务

```http
POST /api/activate
Content-Type: application/json

{ "code": "XXXX-XXXX-XXXX-XXXX", "installId": "uuid" }
```

返回 `token`、`expiresAt`、`codeLabel`、`models`、`defaultModelId`、`limits`。

```http
POST /api/chat
Authorization: Bearer <device token>
Content-Type: application/json

{
  "modelId": "deepseek-chat",
  "system": "...",
  "messages": [
    { "role": "user", "text": "...", "images": ["data:image/jpeg;base64,..."] },
    { "role": "assistant", "text": "..." },
    { "role": "user", "text": "..." }
  ]
}
```

服务端返回标准化 SSE：

```text
data: {"type":"text","text":"..."}
data: {"type":"reasoning","text":"..."}
data: {"type":"usage","usage":{"inputTokens":10,"outputTokens":5}}
data: {"type":"finish","reason":"stop"}
data: [DONE]
```

`GET /api/me` 返回最新的 `models`、`defaultModelId`、有效期和用量；`GET /api/health` 用于健康检查。

### 3.2 服务端 → 上游模型

服务端按 `modelId` 找到 `config.models` 中对应模型，复用 `shared/providers.js` 的 `buildChatRequest()`：

- OpenAI 兼容：`POST {baseUrl}/chat/completions`，`Authorization: Bearer {apiKey}`；
- Anthropic Messages：`POST {baseUrl}/messages`，`x-api-key` + `anthropic-version`；
- `vision` 控制是否保留 `image_url` / image 内容；
- 上游 SSE 事件经 `parseStreamPayload()` 归一化为扩展可读的 SSE；也兼容非流式 JSON 响应；
- `usage` 累加后写入 `usage_daily`，用于每日 token 额度。

## 4. 数据流

### 4.1 邀请码激活与模型列表

1. 管理员运行 `npm run server`，通过 `npm run invite -- create` 生成邀请码。
2. 用户在邀请码页提交服务地址和邀请码；Worker 调 `/api/activate`，传入本机随机 `installId`。
3. 服务端校验邀请码有效期、激活名额；按 `(code, installId)` 绑定设备，返回随机设备 token 和公开模型列表。
4. Worker 把 `{ baseUrl, token, installId, models, defaultModelId, selectedModelId, limits }` 存到 `chrome.storage.local` 的 `kg_managed_v1`。
5. 侧边栏顶部下拉框渲染 `models`；用户选择后，Worker 更新 `selectedModelId`。
6. 管理员修改服务端 `models` 并重启后，侧边栏点「刷新模型」调用 `/api/me`，更新本地模型列表；已选模型仍存在时保留选择，否则回退到 `defaultModelId` / 第一项。

### 4.2 点击页面悬浮按钮

1. 内容脚本记录选区，向 Worker 发送 `KG_OPEN_AND_ANALYZE`。
2. Worker 写 `kg_pending_<tabId>` 时间戳，在用户手势内打开侧边栏，并广播 `KG_TRIGGER_CAPTURE`。
3. 侧边栏检查 pending 标记后调用 `KG_CAPTURE_TAB`：
   - 后台校验目标标签页是否前台；
   - 内容脚本 `KG_PREPARE_CAPTURE` 隐藏悬浮按钮并等待合成器绘制；
   - `KG_EXTRACT` 返回文字等数据；
   - `captureVisibleTab` 捕获 JPEG 并压缩；
   - `KG_RESTORE_UI` 恢复按钮。
4. 侧边栏新建会话，经 `kg-chat` 端口发送 system、消息、当前 `modelId`。
5. Worker 向 `/api/chat` 发请求并读取标准化 SSE，把事件转发给侧边栏。
6. 侧边栏累计文本、更新 Markdown／KaTeX、结束写入会话存储。

### 4.3 追问

1. 侧边栏追加 user 文本和 assistant 占位。
2. 组装时排除当前 assistant 占位；包含初始题目、图片（仅当前模型 `vision=true`）、先前 assistant 完整回答、追问。
3. 走新的 `kg-chat` 端口；Worker 使用当前 `selectedModelId` 发 `/api/chat`。
4. 切换模型不会清空会话；只影响下一次请求。

### 4.4 截图与窗口状态

- `chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 80 })` 只能捕获当前窗口的活动标签页。
- 后台校验 `active[0].id === tabId`，避免给未在前台的页面附上错误截图。
- 截图缩放到最长边 2000 px 以控制视觉 token 消耗，同时保留中文可读性。
- 悬浮按钮在截图前临时 `display:none`，防止自家 UI 进入截图。

## 5. 存储

| 键 | 区域 | 内容 |
|---|---|---|
| `kg_managed_v1` | `chrome.storage.local` | 服务地址、设备 token、installId、公开 `models`、`defaultModelId`、`selectedModelId`、limits、有效期 |
| `kg_install_id` | `chrome.storage.local` | 扩展本机随机安装标识，用于设备绑定 |
| `kg_pending_<tabId>` | `chrome.storage.session` | 页面按钮触发的时间戳，30 秒内有效，侧边栏消费后删除 |
| `kg_thread_<tabId>` | `chrome.storage.session` | 当前标签页的捕获信息与会话消息；关闭浏览器清空 |

服务端 SQLite 保存邀请码哈希、设备绑定、每日用量；`server/config.json` 保存模型配置和 API Key（已 `.gitignore`）。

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

## 8. 安全设计

- 扩展只保存设备 token 和公开模型信息；模型 API Key 只在服务端 `server/config.json`/环境变量；
- 服务端邀请码只存 SHA-256 哈希，设备 token 只存 SHA-256 哈希；
- `/api/activate`、`/api/me` 不返回上游 Base URL 或 Key；
- 服务端没有 HTTP 管理接口，管理通过本机 CLI；
- 模型输出按纯文本处理；只对本地生成的静态 HTML 使用 `innerHTML`；
- 不加载远程脚本，不执行模型给出的代码；
- KaTeX 以本地文件打包，`trust: false`；
- 截图是否发送由当前所选服务端模型的 `vision` 字段决定。

## 9. 测试与验证

- `npm test`（12 项）：Node 内置测试，覆盖请求构造、图片开关、SSE 分块、OpenAI/Anthropic 流事件、非流式 JSON、错误解析，以及邀请码服务的激活、设备名额、多模型代理、额度、撤销。
- `npm run test:e2e`（7 项）：Playwright 驱动真实 Chrome 扩展运行时：
  - 临时 Chromium 配置，不碰用户日常 profile；
  - 本地邀请码服务 + mock 多模型上游 + 假题库；
  - 邀请码激活、模型列表展示、默认模型选择；
  - 切换服务端模型后，代理请求使用对应上游 Key 和 model；
  - 解析、LaTeX 渲染、追问上下文；
  - 每日请求额度；
  - 邀请码页刷新用量。

端到端测试不调用任何真实模型或 API Key。

## 10. 兼容性与限制

- 支持 Chrome 116+ 的 Side Panel API；不支持 Firefox 的 `sidePanel`。
- 不支持 Chrome 内置页、Chrome Web Store、新标签页等受保护页面。
- 内容脚本默认在顶层框架运行，跨域 iframe 文字无法保证提取；截图可被视觉模型看到。
- 当前只做视口截图，不做整页滚动截图。
- 上游模型协议只覆盖 Chat Completions 与 Anthropic Messages。
- 邀请码服务需要 Node 24+；当前单实例、每个请求单模型；未实现多租户、计费、管理后台、自动模型路由；公网部署需自行加 HTTPS 反代和限流。

## 11. 第三方组件

KaTeX 0.19.5，MIT License；源码与许可文本在 `vendor/katex/`。

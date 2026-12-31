# AI 刷题助手

**面向普通答题网页的 AI 读题、解析与追问 Chrome 扩展。**

不手动截图，不复制粘贴，不绑定某个题库，也不绑定某个模型。

`v1.2.0` · Chrome 116+ · Manifest V3 · MIT License

**[⬇️ 下载 v1.2.0 ZIP 包](https://github.com/Lightning-snail/ai-question-helper/archive/refs/tags/v1.2.0.zip)**（约 2.5 MB，无需构建，解压即用）

[产品说明](docs/PRODUCT.md) · [安装说明](docs/INSTALL.md) · [使用说明](docs/USAGE.md) · [本地自建服务](docs/SELF_HOSTING.md) · [技术架构](docs/ARCHITECTURE.md) · [隐私说明](docs/PRIVACY.md) · [更新日志](CHANGELOG.md)

![侧边栏解析效果](docs/screenshots/sidepanel-answer.png)

> 截图中的模型是本地 mock 模型，仅用于展示界面。

## 它解决什么问题

刷题时，题目在屏幕里，AI 在另一个窗口里。每道题都截图、上传、描述问题，流程又慢又容易打断思路。

AI 刷题助手把这个流程压缩成一次点击：

1. 读取当前屏幕里看得见的题目文字和画面；
2. 打开 Chrome 侧边栏，流式生成答案解析；
3. 保留当前题目上下文，继续追问；
4. 模型不适配或想比较效果时，随时换一个。

它不依赖某个题库的 DOM 结构，粉笔、华图、中公、在线考试系统、课程作业页，只要题目能在浏览器里看到，都可以使用。

## 核心能力

- **一键读当前题**：自动提取视口内可见文字，并附带当前屏幕截图（视觉模型）。
- **通用网页**：题目页自动出现「AI 解析」悬浮按钮；普通页面选中题目文字也会出现；浏览器工具栏图标始终是兜底入口。
- **选中文字优先**：选中题干后解析，会把选中内容作为当前题目优先参考。
- **流式解析 + 连续追问**：答案、解题思路、逐项排除一次生成，追问会保留题目和之前的回答。
- **多模型配置**：支持 OpenAI 兼容接口、Anthropic Messages、本地 Ollama 和任意自定义 Base URL。
- **邀请码模式**：管理员在本地或服务器上运行 Node 服务；用户只填服务地址和邀请码，模型 Key 留在服务端，支持设备绑定、每日请求/token 额度、邀请码撤销。
- **公式与排版**：内置 KaTeX 本地渲染 LaTeX 公式；答案高亮框、小节标题、列表、表格、代码块都做了适配。
- **隐私优先**：没有官方服务器、没有统计上报；普通模式直连你的模型，邀请码模式只经过管理员自建的服务。

## 下载即用（ZIP）

1. 点击 **[下载 v1.2.0 ZIP 包](https://github.com/Lightning-snail/ai-question-helper/archive/refs/tags/v1.2.0.zip)** 并解压。
2. 打开 `chrome://extensions/`，开启右上角「开发者模式」。
3. 点「加载已解压的扩展程序」，选择解压后**包含 `manifest.json`** 的文件夹（例如 `ai-question-helper-1.2.0`）。
4. 刷新已打开的答题页面，点右下角「AI 解析」即可开始。

安装后有两种用法：**有邀请码**就直接在侧边栏点「使用邀请码」；**没有邀请码**就在「管理模型」里填自己的模型 API Key。

详细步骤、更新和排错见 [安装说明](docs/INSTALL.md)。

## 第一次配置

### 方式 A：用邀请码（管理员先自建服务）

1. 管理员按 [本地自建邀请码服务](docs/SELF_HOSTING.md) 启动 Node 服务，生成邀请码；
2. 用户在侧边栏点「使用邀请码」（已配置过自有模型时，入口在「管理模型」页顶部）；
3. 填服务地址和邀请码 →「激活并开始使用」；
4. 激活后侧边栏顶部会显示「邀请码服务 · 模型名」，直接点「解析当前题」即可。

邀请码模式由服务端统一管理模型 Key、设备绑定、每日请求/token 额度和撤销；扩展里不保存模型 Key。

### 方式 B：自己的模型 API

配置入口：在侧边栏点齿轮或「管理模型」→ 选择服务商预设 → 填模型 ID 和 API Key → 如果模型支持图片，勾选「支持图片」→ 点「测试连接」→ 保存。

支持 DeepSeek、OpenAI、Anthropic Claude、火山方舟、通义千问、Kimi、智谱、SiliconFlow、Ollama，以及任何 OpenAI 兼容 / Anthropic Messages 接口。预设中的模型 ID 只是示例，请以你账号实际可用的模型列表为准。

## 使用

**方式一：** 把题目滚到屏幕里，点页面右下角「AI 解析」。

**方式二：** 在任意页面用鼠标选中题目文字，再点出现的「AI 解析」。

**方式三：** 点浏览器工具栏的扩展图标，打开侧边栏，再点「解析当前题」。

解析完成后在输入框继续追问。`Enter` 发送，`Shift+Enter` 换行。完整说明见 [使用说明](docs/USAGE.md)。

![题目页上的悬浮按钮](docs/screenshots/floating-pill.png)

## 模型配置

![模型设置页](docs/screenshots/options.png)

| 服务 | 接口格式 | Base URL 示例 |
|---|---|---|
| DeepSeek | OpenAI 兼容 | `https://api.deepseek.com/v1` |
| OpenAI | OpenAI 兼容 | `https://api.openai.com/v1` |
| Anthropic Claude | Anthropic Messages | `https://api.anthropic.com/v1` |
| 火山方舟 | OpenAI 兼容 | `https://ark.cn-beijing.volces.com/api/v3` |
| 通义千问 | OpenAI 兼容 | `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| Kimi | OpenAI 兼容 | `https://api.moonshot.cn/v1` |
| 智谱 | OpenAI 兼容 | `https://open.bigmodel.cn/api/paas/v4` |
| SiliconFlow | OpenAI 兼容 | `https://api.siliconflow.cn/v1` |
| 本地 Ollama | OpenAI 兼容 | `http://127.0.0.1:11434/v1` |
| 自定义 | 两种接口 | 自行填写 |

> 也可以填任何提供 `/chat/completions`（OpenAI 消息格式）或 `/messages`（Anthropic Messages 格式）的服务。模型服务产生的费用由你与服务商结算。

## 它如何读题

扩展不抓取站点接口，也不注入题库站点的私有逻辑，只处理**当前视口**：

1. 提取视口内可见文字节点，保留页面阅读顺序和行内／独立块关系；
2. 如果用户选中了至少 8 个字符，额外标记「用户选中的文字」并要求模型优先参考；
3. 截取当前标签页可见画面，最长边自动压缩到 2000 像素以内；
4. 把标题、网址、选中文字、可见文字和截图（视觉模型开启时）交给模型。

已知边界和最佳实践见 [使用说明](docs/USAGE.md#7-已知边界)。

## 项目结构

```text
manifest.json           Chrome MV3 清单
background.js           Service Worker：读页、截图、流式模型请求、配置读写
content/extractor.js    通用可见文字提取与页面题型判断
content/content.js      页面悬浮按钮、选中文字、消息桥接
sidepanel.html/css/js   刷题侧边栏：解析、追问、模型切换、会话保存
options.html/css/js     模型配置页
invite.html/css/js      邀请码激活与托管服务状态页
server/                 邀请码 + 模型代理服务（Node + SQLite，自建）
shared/providers.js     模型协议、请求构造、SSE 解析
shared/prompts.js       解析与追问提示词
shared/markdown.js      Markdown + LaTeX 渲染
vendor/katex/           本地 KaTeX 0.19.5（MIT）及字体
tests/                  单元测试与可选端到端测试
docs/                   产品、安装、使用、架构、隐私文档与截图
```

## 开发与测试

普通使用不需要构建，也不需要安装依赖。

```bash
# Node 24+（邀请码服务使用内置 node:sqlite）
npm test                 # 12 项：协议/SSE 单元测试 + 邀请码服务集成测试

# 可选：端到端测试，使用本地假题库和假模型，不消耗真实额度
npm install
npx playwright-core install chromium
npm run test:e2e          # 普通模型模式（15 项）
npm run test:e2e:managed  # 邀请码托管模式（7 项）
```

端到端测试会在临时 Chromium 配置里加载扩展，验证普通模型和邀请码托管两条链路：页面读题、截图压缩、LaTeX 渲染、流式解析、追问、模型切换，以及从页面悬浮按钮打开真实 Chrome 侧边栏。它不会触碰你的日常 Chrome 配置或真实 API Key。

更详细的开发说明见 [CONTRIBUTING.md](CONTRIBUTING.md)，架构说明见 [技术架构](docs/ARCHITECTURE.md)。

## 隐私与安全

- 没有官方服务器、没有遥测。普通模式把页面文字、截图和追问直接发送到你配置的模型接口；邀请码模式发送到你或邀请人自建的服务端，再由该服务转发给上游模型。
- 普通模式的 API Key 存在 `chrome.storage.local`；邀请码模式由服务端保存模型 Key，扩展只保存设备凭证，不会接触模型 Key。
- 扩展需要「读取和更改所有网站上的数据」权限，用于通用读题和请求自定义模型接口；代码全部开源可审查。

完整说明见 [隐私说明](docs/PRIVACY.md) 和 [安全策略](SECURITY.md)。

## 文档

- [产品说明](docs/PRODUCT.md)：背景、定位、功能范围、用户流程与边界
- [安装说明](docs/INSTALL.md)：安装、更新、模型配置、权限与排错
- [使用说明](docs/USAGE.md)：三种入口、追问、切换模型、读题规则和已知边界
- [本地自建邀请码服务](docs/SELF_HOSTING.md)：部署、生成/撤销邀请码、额度、局域网和公网使用
- [技术架构](docs/ARCHITECTURE.md)：组件、数据流、协议、存储与测试
- [隐私说明](docs/PRIVACY.md)：数据流向、存储位置和用户控制
- [贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md) · [更新日志](CHANGELOG.md)

## License

[MIT](LICENSE) © 2026 Lightning-snail

第三方依赖：**KaTeX** 0.19.5（MIT），许可文本见 [vendor/katex/LICENSE](vendor/katex/LICENSE)。

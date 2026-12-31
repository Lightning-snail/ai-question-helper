# AI 刷题助手

**通过邀请码接入自建模型服务的通用答题网页 AI 助手。**

不手动截图，不复制粘贴，不绑定某个题库；模型配置统一在服务端，扩展只负责读题、展示和选择模型。

`v2.0.0` · Chrome 116+ · Manifest V3 · MIT License

**[⬇️ 下载 v2.0.0 ZIP 包](https://github.com/Lightning-snail/ai-question-helper/archive/refs/tags/v2.0.0.zip)**（约 2.5 MB，无需构建，解压即用）

[产品说明](docs/PRODUCT.md) · [安装说明](docs/INSTALL.md) · [使用说明](docs/USAGE.md) · [本地自建服务](docs/SELF_HOSTING.md) · [技术架构](docs/ARCHITECTURE.md) · [隐私说明](docs/PRIVACY.md) · [更新日志](CHANGELOG.md)

![侧边栏解析效果](docs/screenshots/managed-panel.png)

> 截图使用本地 mock 模型，仅用于展示界面。

## 它解决什么问题

刷题时，题目在屏幕里，AI 在另一个窗口里。每道题都截图、上传、描述问题，流程又慢又容易打断思路。

AI 刷题助手把流程压缩成一次点击：

1. 读取当前屏幕里看得见的题目文字和画面；
2. 打开 Chrome 侧边栏，流式生成答案解析；
3. 保留当前题目上下文，继续追问；
4. 在服务端提供的模型列表里随时切换。

它不依赖某个题库的 DOM 结构。粉笔、华图、中公、在线考试系统、课程作业页，只要题目能在浏览器里看到，都可以使用。

## 核心能力

- **一键读当前题**：自动提取视口内可见文字，并附带当前屏幕截图（视觉模型）。
- **通用网页**：题目页自动出现「AI 解析」悬浮按钮；普通页面选中题目文字也会出现；浏览器工具栏图标始终是兜底入口。
- **选中文字优先**：选中题干后解析，会把选中内容作为当前题目优先参考。
- **流式解析 + 连续追问**：答案、解题思路、逐项排除一次生成，追问会保留题目和之前的回答。
- **邀请码接入**：用户只需要填服务地址和邀请码；扩展内没有模型配置页，也没有模型 API Key 设置。
- **服务端模型列表**：管理员在服务端配置多个模型，激活后扩展只显示服务端返回的模型供选择；扩展不保存任何模型 Key 或上游地址。
- **服务端治理**：设备绑定、每日请求/token 额度、邀请码有效期、最大激活设备数、撤销全部由服务端控制。
- **公式与排版**：内置 KaTeX 本地渲染 LaTeX 公式；答案高亮框、小节标题、列表、表格、代码块都已适配。
- **没有官方服务器**：邀请码服务由管理员自建，可以是本机、局域网或自己的公网服务器。

## 下载即用（ZIP）

1. 点击 **[下载 v2.0.0 ZIP 包](https://github.com/Lightning-snail/ai-question-helper/archive/refs/tags/v2.0.0.zip)** 并解压。
2. 打开 `chrome://extensions/`，开启右上角「开发者模式」。
3. 点「加载已解压的扩展程序」，选择解压后**包含 `manifest.json`** 的文件夹（例如 `ai-question-helper-2.0.0`）。
4. 刷新已打开的答题页面，在侧边栏点「使用邀请码」激活后即可使用。

详细步骤见 [安装说明](docs/INSTALL.md)。

## 工作方式

```text
管理员：配置服务端模型 → npm run server → 生成邀请码
用户：侧边栏输入服务地址 + 邀请码 → 选择服务端模型 → 解析 / 追问
扩展：只保存设备凭证；模型 Key、模型地址和额度都在服务端
```

### 管理员：本地启动服务

需要 Node.js 24+：

```bash
cp server/config.example.json server/config.json
# 编辑 server/config.json 里的 models，填模型地址、模型 ID、API Key
npm run server

# 另开一个终端
npm run invite -- create --label "朋友A" --days 30 --uses 1
```

服务默认监听 `http://127.0.0.1:8787`。`models` 是数组，可以配置多个模型；每个模型有 `id`、`name`、`protocol`、`baseUrl`、`model`、`apiKey`、`vision`、`maxTokens`。`defaultModelId` 指定默认选择。

完整部署、局域网、公网 HTTPS、额度和管理命令见 [本地自建邀请码服务](docs/SELF_HOSTING.md)。

### 用户：激活与使用

1. 在侧边栏点「使用邀请码」；
2. 填管理员提供的服务地址和邀请码，点「激活并开始使用」；
3. 侧边栏顶部会列出**服务端配置的全部模型**，选择要用的模型；
4. 点页面上的「AI 解析」或侧边栏「解析当前题」；
5. 在输入框继续追问；需要换模型时直接在顶部下拉框切换。

点侧边栏的「刷新模型」或邀请码页的「刷新用量」，会从服务端获取最新模型列表和用量。管理员改了 `models` 并重启服务后，扩展刷新一下就能看到新列表，不需要改扩展。

![题目页上的悬浮按钮](docs/screenshots/floating-pill.png)

## 项目结构

```text
manifest.json           Chrome MV3 清单
background.js           Service Worker：读页、截图、邀请码代理、流式请求
content/extractor.js    通用可见文字提取与页面题型判断
content/content.js      页面悬浮按钮、选中文字、消息桥接
sidepanel.html/css/js   刷题侧边栏：解析、追问、服务端模型选择
invite.html/css/js      邀请码激活与托管服务状态页
server/                 邀请码 + 多模型代理服务（Node 24 + SQLite）
shared/providers.js     模型协议、请求构造、SSE 解析
shared/prompts.js       解析与追问提示词
shared/markdown.js      Markdown + LaTeX 渲染
vendor/katex/           本地 KaTeX 0.19.5（MIT）及字体
tests/                  单元/服务端测试与端到端测试
docs/                   产品、安装、使用、自建服务、架构、隐私文档
```

## 开发与测试

```bash
# Node 24+（服务端使用内置 node:sqlite）
npm test                 # 12 项：协议/SSE 单元测试 + 邀请码服务集成测试

# 可选：端到端测试，使用本地假题库、假模型和真实邀请码服务
npm install
npx playwright-core install chromium
npm run test:e2e         # 7 项：邀请码激活、模型选择、代理、追问、额度
```

端到端测试会在临时 Chromium 配置里加载真实扩展，启动本地邀请码服务和 mock 上游；不消耗真实模型额度，也不读取日常 Chrome 配置。

更详细的开发说明见 [CONTRIBUTING.md](CONTRIBUTING.md)，架构见 [技术架构](docs/ARCHITECTURE.md)。

## 隐私与安全

- 没有官方服务器、没有遥测。页面文字、截图和追问会发送到管理员自建的邀请码服务，由该服务转发给上游模型。
- 模型 API Key 只在服务端配置中；扩展只保存设备 token，不会接触模型 Key 或上游地址。
- 邀请码服务保存邀请码哈希、设备绑定和每日用量；不保存模型对话正文。
- 扩展需要「读取和更改所有网站上的数据」权限，用于通用读题和连接自定义服务地址；代码全部开源可审查。

完整说明见 [隐私说明](docs/PRIVACY.md) 和 [安全策略](SECURITY.md)。

## 文档

- [产品说明](docs/PRODUCT.md)：背景、定位、功能范围、用户流程与边界
- [安装说明](docs/INSTALL.md)：安装、更新、邀请码激活、排错
- [使用说明](docs/USAGE.md)：入口、模型选择、追问、读题规则和已知边界
- [本地自建邀请码服务](docs/SELF_HOSTING.md)：多模型配置、部署、邀请码、额度、局域网和公网
- [技术架构](docs/ARCHITECTURE.md)：组件、数据流、协议、存储与测试
- [隐私说明](docs/PRIVACY.md)：数据流向、存储位置和用户控制
- [贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md) · [更新日志](CHANGELOG.md)

## License

[MIT](LICENSE) © 2026 Lightning-snail

第三方依赖：**KaTeX** 0.19.5（MIT），许可文本见 [vendor/katex/LICENSE](vendor/katex/LICENSE)。

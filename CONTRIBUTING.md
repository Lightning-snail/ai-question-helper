# 贡献指南

感谢愿意改进 AI 刷题助手。这里没有构建步骤：所有代码在 `manifest.json` 指向的位置直接运行，尽量保持简单、可审查。

## 开发环境

- Chrome 116+
- Node.js 24+（邀请码服务、测试与语法检查）

加载开发版本：

1. 打开 `chrome://extensions/`，启用「开发者模式」；
2. 点「加载已解压的扩展程序」，选择仓库根目录；
3. 修改文件后，在扩展卡片点刷新，并刷新题目页。

## 运行检查

```bash
# 12 项测试：协议/SSE、配置归一化、脱敏、邀请码服务激活/代理/额度
npm test

# 语法检查
for f in background.js sidepanel.js options.js invite.js shared/*.js content/*.js server/*.mjs; do
  node --check "$f" || exit 1
done
```

可选端到端测试（需要 Playwright Chromium；不会调用真实模型或 API Key）：

```bash
npm install
npx playwright-core install chromium
npm run test:e2e
npm run test:e2e:managed
```

如果已经单独安装了 `playwright-core`，也可以用环境变量指定：

```bash
PLAYWRIGHT_CORE=/path/to/playwright-core/index.mjs npm run test:e2e
```

端到端测试使用临时 Chromium 配置、本地假题库和本地 HTTP mock 模型；它不读取你的 Chrome 配置。`test:e2e:managed` 还会启动本地邀请码服务和 mock 上游，验证邀请码激活、服务端代理、每日额度和追问上下文。

## 代码约定

- 使用原生 ES Modules 与 Manifest V3，不引入打包器；保持 `chrome://extensions/` 直接可加载。
- 不加载远程脚本、远程 CSS 或远程字体。第三方前端库必须放到 `vendor/` 并在 README 列出许可证。
- 模型输出按**不可信文本**处理：不要将模型内容或网页内容拼进 `innerHTML`。
- API Key 只在 Worker 与设置页读取，不发给内容脚本或页面 DOM。
- 邀请码模式的模型 Key 只放服务端 `server/config.json` 或环境变量；不要提交 `server/config.json`、`server/data/`。
- 新权限必须有明确用途，并同步更新安装说明、隐私说明和 README。
- 改动分享行为或模型协议时，更新 `shared/providers.js`、测试和 `CHANGELOG.md`。
- 用户可见的文案保持简体中文，代码注释使用中文或英文均可。

## 新模型 / 新协议

1. 在 `shared/providers.js` 增加预设或协议处理；
2. 确认 `buildChatRequest`、`parseStreamPayload`、`textFromJsonResponse` 的测试覆盖；
3. 如果支持新协议，更新 `docs/ARCHITECTURE.md` 的请求格式；
4. 在设置页测试连接，并用 E2E 或手工验证至少一轮解析与追问。

## 提交 Pull Request

- 从 `main` 切分支；
- 一个 PR 聚焦一个功能或问题；
- 附上验证方式（命令或步骤），UI 变化附截图；
- 不在 issue / PR 中粘贴真实 API Key、个人 Cookie 或含个人信息的页面内容。

提交信息建议使用 Conventional Commits，例如：

- `feat: add provider preset`
- `fix: handle split SSE frames`
- `docs: clarify install steps`

## 安全与隐私

报告安全问题请按 [SECURITY.md](SECURITY.md) 私下反馈，不要先开公开 issue。

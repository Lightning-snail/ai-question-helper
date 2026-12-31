# 邀请码模式：本地自建服务

> 适用版本：v1.2.0 及以上

这一版把「邀请码 + 服务端模型代理」做成了本地可运行的服务。服务端负责：

- 保存邀请码（只存哈希）、设备绑定和设备凭证；
- 保存模型 API Key，**Key 不进入扩展**；
- 校验邀请码有效期、激活名额、设备凭证；
- 按设备限制每日请求次数和 token 额度；
- 代理模型请求，并把上游 SSE 转成扩展可读的流。

扩展端只需要填「服务地址 + 邀请码」。如果服务跑在本机，地址就是 `http://127.0.0.1:8787`；给别人用时，把服务地址换成局域网或公网地址即可。

![邀请码激活页](screenshots/invite-activated.png)

> 截图使用本地 mock 上游；真实模型名称由 `server/config.json` 的 `upstream.name` 决定。

## 1. 环境要求

- Node.js 24 或更新版本（使用 Node 内置的 `node:sqlite`）。
- Chrome 116+，扩展 v1.2.0+。
- 一个可用的上游模型服务（OpenAI 兼容 Chat Completions 或 Anthropic Messages）。

扩展本身不需要构建；只有邀请码服务需要 Node。

## 2. 五分钟快速开始

在仓库根目录执行。

### 2.1 复制并编辑服务端配置

```bash
cp server/config.example.json server/config.json
```

编辑 `server/config.json`，至少填写 `upstream`：

```json
{
  "host": "127.0.0.1",
  "port": 8787,
  "upstream": {
    "name": "DeepSeek",
    "protocol": "openai",
    "baseUrl": "https://api.deepseek.com/v1",
    "model": "deepseek-chat",
    "apiKey": "sk-你的模型Key",
    "vision": false,
    "maxTokens": 4096
  }
}
```

`server/config.json` 已加入 `.gitignore`，不要提交到 Git。

### 2.2 启动服务

```bash
npm run server
```

终端会显示：

```text
本机地址：http://127.0.0.1:8787
上游模型：DeepSeek · deepseek-chat
数据库：.../server/data/invite.sqlite
```

如果 `upstream.apiKey` 为空，只适合本地免鉴权模型（例如 Ollama）。上游不是免鉴权服务时请填上 Key。

### 2.3 生成邀请码

另开一个终端，仍在仓库根目录：

```bash
npm run invite -- create --label "朋友A" --days 30 --uses 1
```

输出示例：

```text
邀请码已创建（只显示这一次，请立即复制）：

  XXXX-XXXX-XXXX-XXXX

  编号：xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
  标签：朋友A
  有效期至：...
  最多激活设备：1
```

邀请码只显示这一次；数据库只保存 SHA-256 哈希，丢失后请重新生成。

### 2.4 在扩展里激活

1. 刷新扩展：`chrome://extensions/` 中找到「AI 刷题助手」，点「重新加载」；
2. 打开侧边栏；如果没有任何模型，会看到「使用邀请码」按钮（已经配置过自有模型的，可以打开「管理模型」页顶部的「用邀请码接入托管模型」）；
3. 服务地址填 `http://127.0.0.1:8787`，粘贴邀请码，点「激活并开始使用」；
4. 激活页会显示当前托管模型、凭证有效期和今日用量；
5. 回到答题页，点「AI 解析」或「解析当前题」即可。

扩展里只保存一个设备凭证。邀请码和上游 API Key 都不在扩展中。

## 3. 配置项说明

`server/config.json` 示例：

```json
{
  "host": "127.0.0.1",
  "port": 8787,
  "dbFile": "server/data/invite.sqlite",
  "timezone": "Asia/Shanghai",
  "upstream": {
    "name": "DeepSeek",
    "protocol": "openai",
    "baseUrl": "https://api.deepseek.com/v1",
    "model": "deepseek-chat",
    "apiKey": "sk-...",
    "vision": false,
    "maxTokens": 4096
  },
  "limits": {
    "dailyRequests": 80,
    "dailyTokens": 200000,
    "tokenTtlDays": 30,
    "inviteDefaultDays": 30,
    "inviteDefaultMaxUses": 1,
    "maxBodyBytes": 12582912,
    "upstreamTimeoutMs": 300000
  }
}
```

| 配置 | 说明 |
|---|---|
| `host` | `127.0.0.1` 仅本机可访问；`0.0.0.0` 允许局域网访问 |
| `port` | 监听端口，默认 `8787` |
| `dbFile` | SQLite 数据库路径，相对仓库根目录 |
| `timezone` | 每日额度按哪个时区重置，默认 `Asia/Shanghai` |
| `upstream.name` | 扩展里显示的模型名称 |
| `upstream.protocol` | `openai`（Chat Completions）或 `anthropic`（Messages） |
| `upstream.baseUrl` | 上游 Base URL；不要填 `/chat/completions` 或 `/messages` 也可以，会自动补 |
| `upstream.model` | 上游模型 ID |
| `upstream.apiKey` | 上游模型 Key；只存在服务端 |
| `upstream.vision` | 上游是否支持图片；决定是否把扩展截图发给模型 |
| `upstream.maxTokens` | 每次请求的最大输出 token 数，由服务端强制使用 |
| `limits.dailyRequests` | 每台激活设备每日请求次数上限 |
| `limits.dailyTokens` | 每台设备每日 input + output token 上限 |
| `limits.tokenTtlDays` | 设备凭证有效期（天） |
| `limits.inviteDefaultDays` | 生成邀请码时默认有效期（天）；`0` 表示永不过期 |
| `limits.inviteDefaultMaxUses` | 生成邀请码时默认最多激活设备数 |
| `limits.maxBodyBytes` | 请求体上限（含截图 base64），默认 12 MB |
| `limits.upstreamTimeoutMs` | 上游请求超时，默认 5 分钟 |

### 3.1 环境变量覆盖

不想把 Key 写进文件时，可以用环境变量（示例）：

```bash
AIQH_UPSTREAM_API_KEY=sk-... npm run server
```

支持的主要变量：`AIQH_CONFIG`、`AIQH_HOST`、`AIQH_PORT`、`AIQH_DB_FILE`、`AIQH_TIMEZONE`、`AIQH_UPSTREAM_NAME`、`AIQH_UPSTREAM_PROTOCOL`、`AIQH_UPSTREAM_BASE_URL`、`AIQH_UPSTREAM_MODEL`、`AIQH_UPSTREAM_API_KEY`、`AIQH_UPSTREAM_VISION`、`AIQH_UPSTREAM_MAX_TOKENS`、`AIQH_DAILY_REQUESTS`、`AIQH_DAILY_TOKENS`、`AIQH_TOKEN_TTL_DAYS`、`AIQH_INVITE_DEFAULT_DAYS`、`AIQH_INVITE_DEFAULT_MAX_USES`、`AIQH_MAX_BODY_BYTES`、`AIQH_UPSTREAM_TIMEOUT_MS`。

## 4. 邀请码管理

所有管理操作都通过本机命令行完成；服务端没有暴露管理 HTTP 接口。

```bash
# 生成：--days 0 表示永不过期；--uses 表示最多激活设备数
npm run invite -- create --label "朋友A" --days 30 --uses 1 --note "内测"

# 列表（编号、标签、已激活/上限、状态、有效期）
npm run invite -- list

# 用量统计（今日和累计请求、token）
npm run invite -- stats

# 停用：可用编号前缀、完整编号或邀请码本身
npm run invite -- revoke 15819c2d
```

规则：

- 一个邀请码最多可激活 `max_activations` 台**不同设备**；
- 同一设备（同一 `installId`）重复激活不会多占名额，只会换发新的设备凭证；
- `revoke` 会同时停用该邀请码下所有设备；
- 邀请码默认有效期、默认设备数来自配置，也可以在 `create` 时用 `--days` / `--uses` 覆盖；
- 数据库只保存邀请码哈希，**生成时显示的明文无法找回**；
- 修改邀请码状态或额度后立即生效，无需重启服务。

## 5. 额度与设备规则

- **设备标识**：扩展首次激活时生成一个随机 `installId` 存在本机；服务端用 `(邀请码, installId)` 唯一绑定设备。
- **设备凭证**：激活成功返回随机 token，数据库只保存 token 的 SHA-256；扩展把 token 存在 `chrome.storage.local`。
- **每日额度**：按 `device_id + 本地日期` 统计请求数、input tokens、output tokens；超过 `dailyRequests` 或 `dailyTokens` 返回 HTTP 429，第二天自动重置。
- **请求计数时机**：请求到达 `/api/chat` 并在上游请求前就计入一次请求，因此用户中途断开也消耗一次次数。
- **token 统计来源**：使用上游返回的 `usage` 字段；如果某个兼容网关不返回 usage，则请求次数限制仍然有效，但 token 限制可能不准确。
- **上游 Key 隔离**：Key 只存在服务端配置中，`/api/activate`、`/api/me`、`/api/chat` 的响应不会返回 Key 或上游 Base URL。

## 6. 给别人使用：局域网与公网

### 6.1 同一局域网

1. 把 `server/config.json` 的 `host` 改为 `0.0.0.0`；
2. 重启 `npm run server`，终端会打印局域网地址，例如 `http://192.168.1.20:8787`；
3. 确认系统防火墙允许该端口；
4. 其他人在扩展的邀请码页填这个局域网地址和邀请码。

### 6.2 公网使用

这个 Node 服务只提供 HTTP，默认只应监听本机或局域网。放到公网时，建议：

- 用 Caddy / Nginx 做 HTTPS 反向代理，或 cloudflared / frp 之类的隧道；
- 只暴露 HTTPS 入口，不要直接暴露 SQLite 文件、管理命令行或调试端口；
- 把扩展里的服务地址改成你的 HTTPS 地址；
- 定期备份 `server/data/invite.sqlite`；
- 保护好 `server/config.json` 和 `server/data/`，它们包含上游 Key 和邀请码哈希。

服务端已经做了基础的邀请码失败尝试限流（同一来源 10 分钟内最多 20 次失败），但公网部署仍建议在反向代理层再加限流和访问控制。

## 7. 接口（便于自查或接入反向代理）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 健康检查，无鉴权 |
| POST | `/api/activate` | `{ code, installId }` → 设备 token、托管模型信息、额度 |
| GET | `/api/me` | `Authorization: Bearer <token>`；查询标签、有效期、今日用量 |
| POST | `/api/chat` | `Authorization: Bearer <token>`；`{ system, messages }`，返回标准化 SSE 事件 |

`/api/chat` 返回的事件是简单的 `data: {...}` 行，类型包括 `text`、`reasoning`、`usage`、`finish`、`error`，最后以 `data: [DONE]` 结束。扩展端不直接访问上游模型。

## 8. 更新与迁移

- 只改邀请码/设备/额度逻辑时，直接修改配置或使用 CLI 即可，不需要重装扩展。
- 换上游模型：改 `server/config.json` 的 `upstream` 并重启服务，扩展不需要重新激活。
- 搬到云服务器：复制 `server/config.json` 和 `server/data/`，设置新的 `host`/`port`，用 HTTPS 反代；扩展邀请码页把服务地址改成新地址后重新激活即可（设备名额仍按 `installId` 计算）。
- 升级扩展：到 `chrome://extensions/` 重新加载；已经激活的邀请码服务仍可用。

## 9. 常见问题

**`npm run server` 提示找不到配置**  
先执行 `cp server/config.example.json server/config.json` 并填 `upstream`。

**提示端口被占用**  
修改 `server/config.json` 的 `port`，扩展里的服务地址也要同步改。

**邀请码无效 / 已用完 / 已过期 / 已停用**  
分别对应 `INVITE_INVALID`、`INVITE_FULL`、`INVITE_EXPIRED`、`INVITE_REVOKED`。用 `npm run invite -- list` 查看状态，必要时生成新邀请码或增加 `--uses`。

**侧边栏提示设备凭证过期 / 无效**  
在邀请码页重新输入邀请码激活；`tokenTtlDays` 默认 30 天。

**请求返回「今日请求次数已达上限」**  
每台设备每天的次数或 token 额度用完了；在 `server/config.json` 调高 `limits` 或等次日重置（按 `timezone`）。

**上游报 401/404/400**  
这通常不是邀请码的问题，而是 `upstream.apiKey`、`upstream.baseUrl`、`upstream.model` 或模型参数不匹配；先确认服务端配置和上游账号。

**终端出现 SQLite ExperimentalWarning**  
这是 Node 24 内置 SQLite 的提示，不影响使用；`npm run server` / `npm run invite` 已加参数抑制该提示。

## 10. 测试

```bash
# 12 项单元/服务端集成测试（含邀请码、模型代理、额度、撤销）
npm test

# 可选：真实扩展 + 临时 Chromium 的邀请码端到端测试
npm run test:e2e:managed
```

端到端测试使用本地 mock 上游，不会消耗真实模型额度。

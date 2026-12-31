# 安装说明

## 1. 系统要求

- Chrome 116 或更新版本（Manifest V3 与 Side Panel API 所需）。
- 普通 HTTP(S) 网页；Chrome 内置页、扩展商店页等特殊页面不支持。
- 一个可用的模型服务（例如 DeepSeek、OpenAI、Anthropic、火山方舟、通义千问等），或本地 Ollama。

使用扩展本身不需要 Node.js、不需要构建、不需要 `npm install`。本地邀请码服务需要 Node.js 24+；Node.js 也用于运行测试。

## 2. 下载 ZIP 安装（推荐）

[⬇️ 下载 v1.2.0 ZIP 包](https://github.com/Lightning-snail/ai-question-helper/archive/refs/tags/v1.2.0.zip)（约 2.5 MB）

1. 下载 ZIP 并解压到任意目录。
2. 打开 `chrome://extensions/`，开启右上角「开发者模式」。
3. 点击「加载已解压的扩展程序」。
4. 选择解压后**直接包含 `manifest.json`** 的那一层文件夹（例如 `ai-question-helper-1.2.0`）。
5. 如果多套了一层目录，请选择里面那层包含 `manifest.json` 的文件夹。
6. 刷新已打开的答题页面。

> 该 ZIP 是 GitHub 从 v1.2.0 标签生成的源码包，免构建；里面包含完整文档、测试和图标。

## 3. 从源码安装

### 3.1 获取代码

用 Git：

```bash
git clone https://github.com/Lightning-snail/ai-question-helper.git
```

或下载仓库源码压缩包并解压。

### 3.2 加载到 Chrome

1. 打开地址 `chrome://extensions/`。
2. 打开右上角的「开发者模式」。
3. 点击「加载已解压的扩展程序」。
4. 选择仓库根目录（包含 `manifest.json` 的那一层目录）。
5. 建议把「AI 刷题助手」固定到工具栏。

安装后，**已打开的网页需要刷新一次**，内容脚本才会注入；之后新打开的网页自动生效。

## 4. 配置模型

打开侧边栏右上角的齿轮，或点「管理模型」：

1. 从「服务商预设」选择一项。
2. 填写**模型 ID**与**API Key**。
3. 模型能看图时，勾选「支持图片（视觉模型）」；纯文字模型请关闭，避免把 `image_url` / image content 发给不支持的接口。
4. 点「测试连接」。
5. 成功后保存；需要立刻使用时点「设为当前使用」，或在侧边栏顶部「当前模型」中切换。

### 4.1 内置预设

| 预设 | 接口 | Base URL |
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
| 自定义 | 两种接口 | 自己填写 |

预设中的模型 ID 是示例，不代表服务商现在仍提供该模型；请以你账号的可用模型列表为准。

### 4.2 自定义接口

扩展支持两种消息协议：

- **OpenAI 兼容**：向 `{Base URL}/chat/completions` 发送 OpenAI Chat Completions 格式的请求；
- **Anthropic Messages**：向 `{Base URL}/messages` 发送 Anthropic Messages 格式的请求。

如果 Base URL 已经包含完整的 `/chat/completions` 或 `/messages` 路径，扩展不会再重复拼接。

### 4.3 邀请码模式

如果管理员给了你邀请码，不需要填写 API Key：

1. 在侧边栏点「使用邀请码」（已有自有模型时，入口在「管理模型」页顶部）；
2. 填管理员提供的服务地址和邀请码；
3. 激活后，侧边栏顶部会显示「邀请码服务 · 模型名」。

管理员自建服务、生成邀请码和额度控制的方法见 [本地自建邀请码服务](SELF_HOSTING.md)。

## 5. 更新

如果从 Git 仓库加载：

```bash
git pull
```

然后在 `chrome://extensions/` 找到「AI 刷题助手」，点击卡片上的刷新图标，再刷新题目页。

更新后：

- 设置与模型配置保留；
- 正在进行的会话是扩展会话级存储，重新加载扩展后可能被清空，需要重新点一次「AI 解析」。

## 6. 卸载

在 `chrome://extensions/` 的「AI 刷题助手」卡片上点击「移除」。其在本机 Chrome 中的配置与会话数据会随扩展移除。

## 7. 权限说明

| 权限 | 用途 |
|---|---|
| `storage` | 保存模型配置、当前模型选择、当前标签页的会话 |
| `sidePanel` | 在 Chrome 侧边栏展示刷题助手 |
| `host_permissions: <all_urls>` 与内容脚本匹配 `http://*/*`、`https://*/*` | 在任意答题网页读取当前视口文字、显示页面悬浮按钮、调用你自定义的模型接口 |

安装时 Chrome 会显示「读取和更改所有网站上的数据」。这是通用网页能力的代价，不表示扩展会上传这些数据。项目没有官方服务器和统计上报；邀请码模式连接的是管理员自建的服务端。

## 8. 常见问题

### 页面右下角没有「AI 解析」

1. 刷新页面；
2. 尝试用鼠标选中题目文字，选中后按钮会出现；
3. 点击工具栏扩展图标，在侧边栏点「解析当前题」；
4. Chrome 内置页、扩展商店页、新标签页不支持读取。

如果提示「这个标签页还没有载入刷题助手」，说明该页面是在安装扩展前打开的，刷新即可。

### 点按钮没有反应 / 没打开侧边栏

- 确认使用的是受支持的 Chrome 版本；
- 在 `chrome://extensions/` 中重新加载扩展；
- 重新打开侧边栏后再点一次。

### 测试连接失败

- `HTTP 401`：API Key 无效或过期；
- `HTTP 404`：Base URL 或模型 ID 不对，注意不要写错 `/v1` 与接口类型；
- `Failed to fetch`：网络无法访问该接口，检查 Base URL 和网络；
- `HTTP 400` 涉及 `image_url`：模型不支持图片，请取消「支持图片」；
- 某些网关不接受 `max_tokens`：换用兼容 OpenAI Chat Completions 的服务，或调低最大输出 tokens。

### 模型回复了，但公式仍然难读

v1.1.0 起已内置 KaTeX 本地渲染，支持 `\(...\)`、`\[...\]`、`$...$`、`$$...$$`、`aligned` 和 `latex` 代码块。如果原样显示，请确认浏览器已加载新版扩展（`chrome://extensions/` 中重新加载），再重新发起一次解析。

### 图形题看不懂

确认当前模型支持图片并已勾选「支持图片」。纯文字模型只能看到可见文字，无法读取图形、柱状图、PDF 页面。

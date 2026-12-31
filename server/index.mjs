#!/usr/bin/env node
/**
 * Start the local invite-code model proxy.
 *
 *   cp server/config.example.json server/config.json   # once, fill upstream
 *   npm run server
 *
 * Default: http://127.0.0.1:8787
 */
import os from 'node:os';
import { createApp } from './app.mjs';
import { loadConfig, openStore } from './store.mjs';

let config;
try {
  config = loadConfig();
} catch (error) {
  console.error(`\n无法启动邀请码服务：\n${error.message}\n`);
  process.exit(1);
}

const db = openStore(config.dbFile);
const server = createApp({ config, db });

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`端口 ${config.port} 已被占用，请修改 server/config.json 的 port。`);
  } else {
    console.error('邀请码服务启动失败：', error.message);
  }
  try {
    db.close();
  } catch {
    // ignore
  }
  process.exit(1);
});

server.listen(config.port, config.host, () => {
  console.log('\nAI 刷题助手 · 邀请码模型代理已启动');
  console.log(`  本机地址：http://127.0.0.1:${config.port}`);
  if (config.host === '0.0.0.0' || config.host === '::') {
    for (const entries of Object.values(os.networkInterfaces())) {
      for (const entry of entries || []) {
        if (entry.family === 'IPv4' && !entry.internal) {
          console.log(`  局域网地址：http://${entry.address}:${config.port}`);
        }
      }
    }
  } else if (!['127.0.0.1', 'localhost', '::1'].includes(config.host)) {
    console.log(`  监听地址：http://${config.host}:${config.port}`);
  }
  console.log(`  可用模型：${config.models.map((model) => model.name).join(' / ')}`);
  console.log(`  默认模型：${config.defaultModelId}`);
  console.log(`  数据库：${config.dbFile}`);
  if (config.models.some((model) => !model.apiKey)) {
    console.log('  提示：有模型未填写 apiKey；若上游不是本地免鉴权服务，请填写。');
  }
  console.log('\n生成邀请码（另开终端）：');
  console.log('  npm run invite -- create --label "朋友" --days 30 --uses 1\n');
});

function shutdown(signal) {
  console.log(`\n收到 ${signal}，正在停止…`);
  server.close(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

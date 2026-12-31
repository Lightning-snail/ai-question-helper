#!/usr/bin/env node
/**
 * Invite-code administration CLI. It operates on the same SQLite file as the
 * local server; no HTTP admin endpoint is exposed.
 *
 *   npm run invite -- create --label "朋友" --days 30 --uses 1
 *   npm run invite -- list
 *   npm run invite -- stats
 *   npm run invite -- revoke <编号前缀或邀请码>
 */
import { parseArgs } from 'node:util';
import {
  createInvite,
  dayKey,
  findInvite,
  formatTime,
  listInvites,
  loadConfig,
  openStore,
  revokeInvite,
} from './store.mjs';

function help() {
  console.log(`
AI 刷题助手 · 邀请码管理

用法：
  npm run invite -- create --label "张三" [--days 30] [--uses 1] [--note "备注"]
  npm run invite -- list
  npm run invite -- stats
  npm run invite -- revoke <编号前缀或邀请码>

说明：
  - create 输出的邀请码只显示这一次；数据库只保存 SHA-256，丢失后请重新生成。
  - days=0 表示永不过期；uses 表示这个邀请码最多激活多少台设备。
  - revoke 会同时停用该邀请码下所有设备。
`);
}

function formatStatus(status) {
  return (
    {
      active: '可用',
      revoked: '已停用',
      expired: '已过期',
      full: '已用完',
    }[status] || status
  );
}

function printList(rows, timezone) {
  if (rows.length === 0) {
    console.log('还没有邀请码。用 npm run invite -- create --label "朋友" 生成一个。');
    return;
  }
  const table = rows.map((row) => ({
    编号: row.id.slice(0, 8),
    标签: row.label || '-',
    已激活: `${row.used}/${row.max_activations}`,
    状态: formatStatus(row.status),
    有效期至: formatTime(row.expires_at, timezone),
    创建时间: formatTime(row.created_at, timezone),
  }));
  console.table(table);
}

let config;
try {
  config = loadConfig();
} catch (error) {
  console.error(`\n${error.message}\n`);
  process.exit(1);
}

const db = openStore(config.dbFile);
const argv = process.argv.slice(2);
const command = argv[0] || 'help';

try {
  if (command === 'help' || command === '--help' || command === '-h') {
    help();
  } else if (command === 'create') {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: {
        label: { type: 'string' },
        note: { type: 'string' },
        days: { type: 'string' },
        uses: { type: 'string' },
      },
      allowPositionals: false,
    });
    const days =
      values.days === undefined ? config.limits.inviteDefaultDays : Number(values.days);
    const uses =
      values.uses === undefined ? config.limits.inviteDefaultMaxUses : Number(values.uses);
    if (!Number.isFinite(days) || days < 0) {
      throw new Error('--days 必须是大于或等于 0 的数字（0 表示永不过期）。');
    }
    if (!Number.isFinite(uses) || uses < 1) {
      throw new Error('--uses 必须是大于或等于 1 的整数。');
    }
    const invite = createInvite(db, {
      label: values.label || '',
      note: values.note || '',
      days,
      maxUses: Math.trunc(uses),
    });
    console.log('\n邀请码已创建（只显示这一次，请立即复制）：\n');
    console.log(`  ${invite.code}\n`);
    console.log(`  编号：${invite.id}`);
    console.log(`  标签：${invite.label || '-'}`);
    console.log(`  有效期至：${formatTime(invite.expiresAt, config.timezone)}`);
    console.log(`  最多激活设备：${invite.maxActivations}`);
    console.log('\n在扩展里打开「使用邀请码」，填写服务地址和上面的邀请码。\n');
  } else if (command === 'list') {
    printList(listInvites(db), config.timezone);
  } else if (command === 'stats') {
    const day = dayKey(config.timezone);
    const rows = db
      .prepare(
        `SELECT c.id, c.code_prefix, c.label, c.active, c.expires_at, c.max_activations, c.created_at,
          (SELECT COUNT(*) FROM devices d WHERE d.code_id = c.id AND d.active = 1) AS used,
          (SELECT COALESCE(SUM(u.requests), 0) FROM usage_daily u JOIN devices d ON d.id = u.device_id WHERE d.code_id = c.id) AS total_requests,
          (SELECT COALESCE(SUM(u.input_tokens + u.output_tokens), 0) FROM usage_daily u JOIN devices d ON d.id = u.device_id WHERE d.code_id = c.id) AS total_tokens,
          (SELECT COALESCE(SUM(u.requests), 0) FROM usage_daily u JOIN devices d ON d.id = u.device_id WHERE d.code_id = c.id AND u.day = ?) AS today_requests,
          (SELECT COALESCE(SUM(u.input_tokens + u.output_tokens), 0) FROM usage_daily u JOIN devices d ON d.id = u.device_id WHERE d.code_id = c.id AND u.day = ?) AS today_tokens
         FROM invite_codes c
         ORDER BY c.created_at DESC`,
      )
      .all(day, day);
    console.table(
      rows.map((row) => ({
        编号: row.id.slice(0, 8),
        标签: row.label || '-',
        设备: `${row.used}/${row.max_activations}`,
        今日请求: row.today_requests,
        今日token: row.today_tokens,
        累计请求: row.total_requests,
        累计token: row.total_tokens,
      })),
    );
    console.log(`统计日期：${day}（${config.timezone}）`);
  } else if (command === 'revoke') {
    const ref = argv[1];
    if (!ref) throw new Error('请提供邀请码编号前缀或邀请码本身。');
    const invite = findInvite(db, ref);
    if (!invite) throw new Error('找不到对应的邀请码。');
    if (!invite.active) {
      console.log('该邀请码已经停用。');
    } else {
      revokeInvite(db, invite.id);
      console.log(`已停用邀请码 ${invite.id.slice(0, 8)}（${invite.label || '无标签'}），其下所有设备已失效。`);
    }
  } else {
    console.error(`未知命令：${command}`);
    help();
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n操作失败：${error.message}\n`);
  process.exitCode = 1;
} finally {
  try {
    db.close();
  } catch {
    // ignore
  }
}

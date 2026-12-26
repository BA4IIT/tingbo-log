import { createServer } from 'node:http';
import os from 'node:os';
import { createApp } from './app.js';

const created = createApp();
const { ctx, config, bootstrap } = created;
const server = createServer(created.app);
created.attachServer(server);

function localAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push(ni.address);
    }
  }
  return out;
}

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[听波日志] 端口 ${config.port} 已被占用。请设置 PORT 环境变量或停止占用该端口的程序。`);
  } else {
    console.error('[听波日志] 服务启动失败：', err.message);
  }
  process.exitCode = 1;
});

server.listen(config.port, config.host, () => {
  const base = config.publicUrl || `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`;
  console.log('');
  console.log('  ┌──────────────────────────────────────────────────────┐');
  console.log('  │              听波日志 TingboLog 服务端               │');
  console.log('  └──────────────────────────────────────────────────────┘');
  console.log(`  API / 客户端 : ${base}/api/health`);
  console.log(`  客户端网页版 : ${base}/app/`);
  console.log(`  管理后台     : ${base}/admin/`);
  console.log(`  数据目录     : ${config.dataDir}`);
  if (config.host === '127.0.0.1') {
    const lan = localAddresses();
    if (lan.length) console.log(`  局域网地址   : ${lan.map((ip) => `http://${ip}:${config.port}`).join(' , ')}（HOST=0.0.0.0 时可从局域网访问）`);
  }
  if (bootstrap.created) {
    console.log('');
    console.log('  ★ 已生成随机初始管理后台账户（仅本次启动显示，凭据同时写入文件）：');
    console.log(`    账户: ${bootstrap.username}`);
    console.log(`    密码: ${bootstrap.password}`);
    console.log(`    文件: ${bootstrap.credentialsFile}`);
    console.log('    请登录后台后立即修改密码，并妥善保管/删除该文件。');
  }
  console.log('');
  if (!ctx.config.isProduction) {
    console.log('  [提示] 当前不是 NODE_ENV=production；生产部署请设置 NODE_ENV=production 并通过 HTTPS 反向代理访问。');
    console.log('');
  }
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[听波日志] 收到 ${signal}，正在关闭服务…`);
  created.ctx.hub.close();
  server.close(() => {
    created.close();
    process.exit(0);
  });
  setTimeout(() => {
    try { created.close(); } catch { /* ignore */ }
    process.exit(0);
  }, 5000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

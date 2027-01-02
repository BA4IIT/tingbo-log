import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import type { Server as HttpServer } from 'node:http';
import { APP_NAME, APP_VERSION } from '@tingbo/core';
import { loadConfig, publicBaseUrl, type ServerConfig } from './config.js';
import { CaptchaService } from './captcha.js';
import {
  LoginLimiter, USER_SESSION_TTL_MS, type AppContext, type AppOptions, type VersionRow,
} from './context.js';
import { cleanupExpiredSessions, initDatabase, type BootstrapInfo } from './db.js';
import { RealtimeHub } from './realtime.js';
import { loadOrCreateSecret } from './security.js';
import { AccountSecurity } from './account-security.js';
import { createAuthRouter, createCaptchaRouter } from './routes/auth.js';
import { createPublicRouter } from './routes/public.js';
import { createUserRouter } from './routes/user.js';
import { createAdminRouter } from './routes/admin.js';
import { createVersionsRouter } from './routes/versions.js';
import { createIntegrationsRouter } from './routes/integrations.js';
import { createWorkspaceRouter } from './routes/workspace.js';
import { createNetRouter } from './routes/net.js';
import { createSystemMessagesRouter } from './routes/system-messages.js';
import { createSecurityCenterRouter } from './routes/security-center.js';
import { createForumRouter } from './routes/forum.js';
import { createNetShowcasesRouter } from './routes/net-showcases.js';
import { createNetShowcasePagesRouter } from './routes/net-showcase-pages.js';
import { getPublishedVersions, pickLatest, PLATFORM_LABELS, PLATFORMS, resolveDownloadUrl } from './version-utils.js';

export interface CreatedApp {
  ctx: AppContext;
  app: express.Express;
  bootstrap: BootstrapInfo;
  config: ServerConfig;
  attachServer: (server: HttpServer) => void;
  close: () => void;
}

function escapeHtml(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function renderLanding(config: ServerConfig, rows: VersionRow[], req: Request): string {
  const cards = PLATFORMS.map((platform) => {
    const row = pickLatest(rows.filter((r) => r.platform === platform));
    const label = PLATFORM_LABELS[platform] || platform;
    if (!row) {
      return `<div class="card"><div class="platform">${escapeHtml(label)}</div><div class="ver muted">暂未发布</div><div class="notes muted">管理员发布版本后会显示在这里。</div></div>`;
    }
    const url = resolveDownloadUrl(row, req, config) || '#';
    const date = row.published_at ? row.published_at.slice(0, 10) : '';
    return `<div class="card">
      <div class="platform">${escapeHtml(label)}</div>
      <div class="ver">v${escapeHtml(row.version)}</div>
      <div class="notes">${escapeHtml(row.release_notes || '暂无更新说明').slice(0, 220)}</div>
      <a class="btn" href="${escapeHtml(url)}">下载 ${escapeHtml(row.file_name || '安装包')}</a>
      <div class="meta">${escapeHtml(date)}${row.sha256 ? ` · SHA-256 ${escapeHtml(row.sha256.slice(0, 16))}…` : ''}</div>
    </div>`;
  }).join('');
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${APP_NAME} · 业余无线电通联日志</title>
<style>
:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;font-family:"Segoe UI","Microsoft YaHei",system-ui,sans-serif;background:#06121b;color:#e7f4f7;line-height:1.65}
body:before{content:"";position:fixed;inset:0;background:radial-gradient(900px 500px at 15% -10%,rgba(53,208,186,.24),transparent 60%),radial-gradient(700px 500px at 100% 15%,rgba(88,150,255,.18),transparent 55%);pointer-events:none}
.wrap{position:relative;max-width:1080px;margin:0 auto;padding:56px 22px 72px}
.brand{display:flex;align-items:center;gap:14px;font-weight:800;letter-spacing:.06em}
.logo{width:46px;height:46px;border-radius:14px;background:linear-gradient(145deg,#35d0ba,#1d7f9c);display:grid;place-items:center;box-shadow:0 10px 30px rgba(53,208,186,.28)}
h1{font-size:clamp(34px,6vw,62px);line-height:1.12;margin:46px 0 14px;letter-spacing:-.02em}h1 span{color:#35d0ba}
.lead{font-size:clamp(16px,2.2vw,20px);color:#a9c5cd;max-width:780px}
.pills{display:flex;flex-wrap:wrap;gap:10px;margin:26px 0 40px}.pill{border:1px solid rgba(111,214,210,.25);background:rgba(10,38,51,.66);padding:7px 12px;border-radius:999px;font-size:13px;color:#bfe7e3}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:16px;margin:22px 0 40px}
.card{background:linear-gradient(180deg,rgba(12,37,50,.93),rgba(8,26,36,.93));border:1px solid rgba(110,200,205,.17);border-radius:18px;padding:20px;display:flex;flex-direction:column;gap:10px;min-height:220px}
.platform{font-size:13px;color:#7fc7c7;letter-spacing:.08em;text-transform:uppercase}.ver{font-size:26px;font-weight:800}.notes{font-size:13px;color:#b6ccd3;flex:1;white-space:pre-wrap}.muted{color:#6f8a94}.meta{font-size:11px;color:#64808a;word-break:break-all}
.btn{display:inline-block;text-align:center;background:linear-gradient(135deg,#35d0ba,#54a7f0);color:#03151b;text-decoration:none;font-weight:800;border-radius:11px;padding:11px 16px}
.foot{display:flex;flex-wrap:wrap;gap:18px;align-items:center;color:#88a3ac;font-size:13px;border-top:1px solid rgba(110,200,205,.14);padding-top:22px}.foot a{color:#9fe4dd}
.section-title{font-size:20px;margin-top:46px}
</style></head>
<body><div class="wrap">
  <div class="brand"><div class="logo"><svg width="27" height="27" viewBox="0 0 48 48" fill="none"><path d="M8 27c4-9 9-9 13 0s9 9 13 0 8-8 10-3" stroke="#04202a" stroke-width="4" stroke-linecap="round"/><circle cx="9" cy="14" r="3" fill="#04202a"/><path d="M17 12c2-4 5-6 9-6" stroke="#04202a" stroke-width="3" stroke-linecap="round"/></svg></div>${APP_NAME} · TINGBOLOG</div>
  <h1>把每一次<span>电波相遇</span>，认真记下来。</h1>
  <p class="lead">${APP_NAME} 是一套为业余无线电爱好者设计的跨平台通联日志：QSO 录入与 ADIF 交换、曾通联提示、QSL 与六大奖项追踪，并内置 FT8/FT4、CW 与 SSTV 工具。Android、iOS 与桌面端数据本机优先并同步到服务器，离线可用；还提供台网点名、台网公开展示与通联证书、好友聊天、火腿论坛及账户安全管理。</p>
  <div class="pills"><span class="pill">Android / iOS / Windows / macOS / Linux / Web</span><span class="pill">ADIF 3.1.4 完整字段保真</span><span class="pill">DXCC · WAS · WAZ · WPX · VUCC · IOTA</span><span class="pill">LoTW · eQSL · QRZ · Club Log</span><span class="pill">台网点名 · 通联证书</span><span class="pill">注册申请审核</span></div>
  <h2 class="section-title">下载最新版本</h2>
  <div class="grid">${cards}</div>
  <div class="foot"><span>${APP_NAME} v${APP_VERSION}</span><a href="/app/">打开网页版 / PWA</a><a href="/app/?mode=register">申请注册</a><a href="/app/?mode=appeal">封号申诉</a><a href="/app/?mode=banned">小黑屋</a><a href="/admin/">管理后台</a><span>注册申请经管理员审核后开通</span></div>
</div></body></html>`;
}

export function createApp(options: AppOptions = {}): CreatedApp {
  const config = loadConfig({
    dataDir: options.dataDir,
    dbPath: options.dbPath,
    uploadDir: options.uploadDir,
    adminDist: options.adminDist,
    clientDist: options.clientDist,
    publicUrl: options.publicUrl,
    trustProxy: options.trustProxy,
    adminUser: options.adminUser,
    adminPassword: options.adminPassword,
    maxUploadBytes: options.maxUploadBytes,
  });
  const { db, bootstrap } = initDatabase(config, { adminUser: options.adminUser, adminPassword: options.adminPassword });
  cleanupExpiredSessions(db);
  const secretKey = options.secretKey ?? loadOrCreateSecret(config.dataDir, process.env.TB_SECRET_KEY);
  const captchaService = options.captchaService ?? new CaptchaService();
  const hub = new RealtimeHub();
  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as typeof fetch).bind(globalThis);
  const ipIntelEnabled = options.ipIntel ?? (process.env.VITEST ? false : process.env.TB_IP_INTEL !== '0');
  const security = new AccountSecurity({
    db, hub, fetchImpl, ipIntelEnabled,
    ipIntelBaseUrl: options.ipIntelBaseUrl,
  });
  const ctx: AppContext = {
    config,
    db,
    secretKey,
    captchaService,
    hub,
    fetchImpl,
    options,
    limiter: new LoginLimiter(),
    security,
    deps: {
      fetchImpl,
      appVersion: config.version,
      sleep: options.sleep,
      clublogPollMs: options.clublogPollMs ?? 5000,
    },
  };

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy ? 1 : false);

  // -------------------------------------------------------------------------
  // Global headers / CORS / body parsing
  // -------------------------------------------------------------------------
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '86400');
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: '30mb' }));
  app.use(express.urlencoded({ extended: false, limit: '2mb' }));

  // -------------------------------------------------------------------------
  // API routers
  // -------------------------------------------------------------------------
  app.use('/api', createPublicRouter(ctx));
  app.use('/api', createCaptchaRouter(ctx));
  app.use('/api', createAuthRouter(ctx));
  app.use('/api', createUserRouter(ctx));
  app.use('/api', createSecurityCenterRouter(ctx));
  app.use('/api', createForumRouter(ctx));
  app.use('/api', createNetShowcasesRouter(ctx));
  app.use('/api', createAdminRouter(ctx));
  app.use('/api', createNetRouter(ctx));
  app.use('/api', createSystemMessagesRouter(ctx));
  app.use('/api', createVersionsRouter(ctx));
  app.use('/api', createWorkspaceRouter(ctx));
  app.use('/api', createIntegrationsRouter(ctx));
  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'not_found', message: '接口不存在' });
  });

  // -------------------------------------------------------------------------
  // Public net showcase pages (shareable links)
  // -------------------------------------------------------------------------
  app.use('/n', createNetShowcasePagesRouter(ctx));

  // -------------------------------------------------------------------------
  // Public downloads
  // -------------------------------------------------------------------------
  app.get('/download/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM versions WHERE id = ?').get(String(req.params.id || '')) as unknown as VersionRow | undefined;
    if (!row || !row.published) {
      res.status(404).type('text/plain; charset=utf-8').send('安装包不存在或尚未发布');
      return;
    }
    if (row.file_stored) {
      const filePath = path.join(config.uploadDir, 'releases', path.basename(row.file_stored));
      if (!fs.existsSync(filePath)) {
        res.status(404).type('text/plain; charset=utf-8').send('安装包文件已丢失，请联系管理员重新发布');
        return;
      }
      res.download(filePath, row.file_name || path.basename(row.file_stored), (err) => {
        if (err && !res.headersSent) res.status(500).type('text/plain; charset=utf-8').send('下载失败');
      });
      return;
    }
    if (row.download_url && /^https?:\/\//i.test(row.download_url)) {
      res.redirect(302, row.download_url);
      return;
    }
    res.status(404).type('text/plain; charset=utf-8').send('该版本没有可下载的文件');
  });

  // -------------------------------------------------------------------------
  // Static files: uploads, admin SPA, client PWA, landing page
  // -------------------------------------------------------------------------
  app.use('/uploads/releases', express.static(path.join(config.uploadDir, 'releases'), {
    index: false,
    fallthrough: true,
    maxAge: '1h',
    setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff'),
  }));

  const safeStatic = (prefix: string, dir: string, title: string) => {
    const indexFile = path.join(dir, 'index.html');
    const exists = fs.existsSync(indexFile);
    // Express route matching is non-strict by default, so app.get('/admin') would also
    // match '/admin/' and redirect forever.  Compare the raw path instead.
    app.use((req, res, next) => {
      if ((req.method === 'GET' || req.method === 'HEAD') && req.path === prefix) {
        res.redirect(302, `${prefix}/`);
        return;
      }
      next();
    });
    if (exists) {
      app.use(prefix, express.static(dir, { index: false, maxAge: '1h' }));
      app.get(`${prefix}/*`, (req, res) => {
        // Only HTML navigation falls back to index; missing assets return 404 so a
        // stale bundle never gets served as JavaScript.
        if (path.extname(req.path)) {
          res.status(404).type('text/plain; charset=utf-8').send('资源不存在');
          return;
        }
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexFile);
      });
      app.get(`${prefix}/`, (req, res) => {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexFile);
      });
    } else {
      app.use(prefix, (req, res) => {
        res.status(503).type('text/html; charset=utf-8').send(`<!doctype html><meta charset="utf-8"><title>${escapeHtml(title)}</title><body style="font-family:system-ui;background:#07131c;color:#e7f4f7;padding:40px"><h1>${escapeHtml(title)}</h1><p>前端资源尚未构建。请在项目根目录运行 <code>npm run build</code> 后重启服务；开发模式可使用对应的 Vite 开发服务器。</p></body>`);
      });
    }
  };
  // Handle exact "/admin/" and "/app/" via static after redirect:
  safeStatic('/admin', config.adminDist, `${APP_NAME} 管理后台`);
  safeStatic('/app', config.clientDist, `${APP_NAME} 客户端`);

  app.get('/', (req, res) => {
    const rows = getPublishedVersions(db);
    const base = publicBaseUrl(req, config);
    void base;
    res.setHeader('Cache-Control', 'no-cache');
    res.type('html').send(renderLanding(config, rows, req));
  });

  // -------------------------------------------------------------------------
  // Error handling
  // -------------------------------------------------------------------------
  app.use((err: any, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) { next(err); return; }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'file_too_large', message: `文件超过大小限制（${Math.round(config.maxUploadBytes / 1024 / 1024)} MB）` });
        return;
      }
      res.status(400).json({ error: 'upload_error', message: `上传失败：${err.message}` });
      return;
    }
    if (err?.type === 'entity.too.large') {
      res.status(413).json({ error: 'payload_too_large', message: '请求内容过大' });
      return;
    }
    if (err?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'invalid_json', message: '请求体不是有效的 JSON' });
      return;
    }
    if (err?.status === 400 || /^不支持/.test(String(err?.message || ''))) {
      res.status(400).json({ error: 'bad_request', message: String(err.message || '请求无效') });
      return;
    }
    if (!options.quiet) {
      console.error('[tingbo] unhandled error:', err?.message || err);
      if (err?.stack) console.error(err.stack.split('\n').slice(0, 4).join('\n'));
    }
    res.status(500).json({ error: 'server_error', message: '服务器内部错误，请稍后再试' });
  });

  const attachServer = (server: HttpServer): void => {
    hub.attach(server, db);
  };
  const close = (): void => {
    hub.close();
    try { db.close(); } catch { /* already closed */ }
  };

  return { ctx, app, bootstrap, config, attachServer, close };
}

export { USER_SESSION_TTL_MS };

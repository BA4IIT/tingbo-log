import fs from 'node:fs';
import { Router, type Request, type Response } from 'express';
import type { AppContext } from '../context.js';
import { audit } from '../db.js';
import { getClientIp } from '../context.js';
import {
  buildCertificateSvg, controlOpsOf, createCertificateRequest, formatBeijingTime, loadSession,
  loadShowcaseBundleByToken, loadShowcaseByToken, loadTemplate, resolveShowcaseTemplate, showcaseDefaultTitle,
  templateFilePath, type CertificateRequestRow, type ShowcaseBundle,
} from '../net-showcase-utils.js';

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function pageShell(title: string, body: string, options: { noIndex?: boolean } = {}): string {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${options.noIndex ? '<meta name="robots" content="noindex,nofollow">' : ''}
<title>${escapeHtml(title)} · 听波日志</title>
<style>
:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;font-family:"Segoe UI","Microsoft YaHei",system-ui,sans-serif;background:#06131d;color:#e7f4f7;line-height:1.65}
body:before{content:"";position:fixed;inset:0;background:radial-gradient(900px 500px at 10% -10%,rgba(53,208,186,.20),transparent 60%),radial-gradient(700px 500px at 100% 0%,rgba(88,150,255,.13),transparent 55%);pointer-events:none}
a{color:#7fe4d8;text-decoration:none}a:hover{text-decoration:underline}
.wrap{position:relative;max-width:1120px;margin:0 auto;padding:34px 18px 60px}
.brand{display:flex;align-items:center;gap:11px;font-weight:800;letter-spacing:.04em}.logo{width:38px;height:38px;border-radius:12px;background:linear-gradient(145deg,#35d0ba,#1d7f9c);display:grid;place-items:center}
.hero{margin:38px 0 22px}.eyebrow{font-size:12px;letter-spacing:.18em;color:#77bcb8;text-transform:uppercase}
h1{font-size:clamp(30px,5vw,54px);line-height:1.18;margin:9px 0 13px;letter-spacing:-.02em;overflow-wrap:anywhere}
.lead{color:#b7d2d8;max-width:860px}.muted{color:#7c99a2}.small{font-size:13px}.mono{font-family:Consolas,"Courier New",monospace}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0 22px}.chip{border:1px solid rgba(111,214,210,.24);background:rgba(10,38,51,.66);padding:5px 10px;border-radius:999px;font-size:13px;color:#c3eae6}
.card{background:linear-gradient(180deg,rgba(12,37,50,.92),rgba(8,26,36,.92));border:1px solid rgba(110,200,205,.16);border-radius:17px;padding:21px;margin:16px 0}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}.kv{border:1px solid rgba(110,200,205,.12);border-radius:11px;padding:11px 13px;background:rgba(4,19,27,.4)}.kv .k{font-size:12px;color:#76959e}.kv .v{font-weight:700;margin-top:3px;overflow-wrap:anywhere}
.form-row{display:flex;flex-wrap:wrap;gap:9px;align-items:center}.input{background:#071c28;color:#e7f4f7;border:1px solid rgba(110,200,205,.28);border-radius:10px;padding:10px 12px;min-width:0;font:inherit}.input:focus{outline:2px solid rgba(53,208,186,.35);border-color:#35d0ba}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;border:0;border-radius:10px;padding:10px 15px;background:linear-gradient(135deg,#35d0ba,#54a7f0);color:#03151b;font-weight:800;cursor:pointer;font:inherit}.btn.ghost{background:transparent;border:1px solid rgba(110,200,205,.3);color:#d7f3f0}
.btn:hover{filter:brightness(1.06)}.alert{border:1px solid rgba(255,118,118,.36);background:rgba(88,20,20,.32);color:#ffd1d1;border-radius:11px;padding:12px 14px;margin:12px 0}.notice{border:1px solid rgba(98,215,168,.34);background:rgba(15,65,52,.32);color:#d5ffe8;border-radius:11px;padding:12px 14px;margin:12px 0}
.table-wrap{overflow-x:auto;border:1px solid rgba(110,200,205,.14);border-radius:13px;margin-top:12px}table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:10px 12px;border-bottom:1px solid rgba(110,200,205,.12);white-space:nowrap}th{color:#93b7be;font-weight:600;background:rgba(2,18,27,.35)}tr:last-child td{border-bottom:0}
.two-col{display:grid;grid-template-columns:1.15fr .85fr;gap:16px}.certificate{margin:18px 0;padding:12px;border:1px solid rgba(110,200,205,.2);border-radius:15px;background:#102a33;overflow:auto}.certificate svg{display:block;width:100%;height:auto;border-radius:8px}.footer{margin-top:30px;border-top:1px solid rgba(110,200,205,.15);padding-top:18px;color:#7c99a2;font-size:13px;display:flex;flex-wrap:wrap;gap:15px}
@media(max-width:760px){.two-col{grid-template-columns:1fr}.wrap{padding:22px 13px 42px}.card{padding:15px}}
@media print{body{background:#fff;color:#111}body:before{display:none}.wrap{padding:0}.no-print{display:none!important}.card,.certificate{background:#fff;border:0;padding:0;margin:0}.certificate svg{width:100%}.footer{display:none}body{color-scheme:light}}
</style></head><body><div class="wrap">
  <div class="brand"><div class="logo"><svg width="22" height="22" viewBox="0 0 48 48" fill="none"><path d="M8 27c4-9 9-9 13 0s9 9 13 0 8-8 10-3" stroke="#04202a" stroke-width="4" stroke-linecap="round"/><circle cx="9" cy="14" r="3" fill="#04202a"/><path d="M17 12c2-4 5-6 9-6" stroke="#04202a" stroke-width="3" stroke-linecap="round"/></svg></div>听波日志 · 台网点名展示</div>
  ${body}
  <div class="footer"><span>听波日志 TingboLog</span><a href="/">返回首页</a><a href="/app/">打开网页版</a><span>台网点名信息由中继台专用账户发布</span></div>
</div></body></html>`;
}

function notFoundPage(message = '展示不存在或尚未发布'): string {
  return pageShell('页面不存在', `<div class="hero"><div class="eyebrow">NET SHOWCASE</div><h1>页面不存在</h1><p class="lead">${escapeHtml(message)}</p></div><div class="card"><a class="btn ghost" href="/">返回首页</a></div>`, { noIndex: true });
}

function entryRows(entries: ShowcaseBundle['entries']): string {
  if (!entries.length) return '<div class="empty muted">没有找到匹配的登记台站。</div>';
  return `<div class="table-wrap"><table><thead><tr><th>#</th><th>呼号</th><th>QTH</th><th>信号报告</th><th>设备</th><th>天馈</th><th>功率</th><th>登记时间</th></tr></thead><tbody>
    ${entries.map((entry, idx) => `<tr><td class="muted">${idx + 1}</td><td class="mono"><strong>${escapeHtml(entry.callsign)}</strong></td><td>${escapeHtml(entry.qth || '—')}</td><td>${escapeHtml(entry.signal_report || '—')}</td><td>${escapeHtml(entry.equipment || '—')}</td><td>${escapeHtml(entry.antenna || '—')}</td><td>${escapeHtml(entry.power || '—')}</td><td class="muted small">${escapeHtml(formatBeijingTime(entry.logged_at))}</td></tr>`).join('')}
  </tbody></table></div>`;
}

function renderShowcasePage(
  ctx: AppContext,
  req: Request,
  token: string,
  bundle: ShowcaseBundle,
  query: { q?: string; cert?: string; error?: string; notice?: string },
): string {
  const title = bundle.showcase.title || showcaseDefaultTitle(bundle.session);
  const controls = controlOpsOf(bundle.session).join('、') || '—';
  const q = String(query.q || '').trim();
  const certQuery = String(query.cert || '').trim();
  const notices = [
    query.error ? `<div class="alert">${escapeHtml(query.error)}</div>` : '',
    query.notice ? `<div class="notice">${escapeHtml(query.notice)}</div>` : '',
  ].join('');
  let certLookup = '';
  if (certQuery) {
    const found = ctx.db.prepare('SELECT * FROM certificate_requests WHERE showcase_id = ? AND serial = ? COLLATE NOCASE').get(bundle.showcase.id, certQuery) as unknown as CertificateRequestRow | undefined;
    certLookup = found
      ? `<div class="notice">已找到证书：<strong class="mono">${escapeHtml(found.serial)}</strong>（${escapeHtml(found.callsign)}）· <a href="/n/${encodeURIComponent(token)}/certificate/${encodeURIComponent(found.serial)}">查看 / 下载通联证书</a></div>`
      : `<div class="alert">没有找到证书编号 ${escapeHtml(certQuery)}，请检查编号是否完整。</div>`;
  }
  return `${notices}
  <div class="hero">
    <div class="eyebrow">AMATEUR RADIO NET SHOWCASE</div>
    <h1>${escapeHtml(title)}</h1>
    <p class="lead">${escapeHtml(bundle.showcase.description || '本页面展示本场台网点名的登记信息，并可根据登记呼号自动生成通联证书。')}</p>
    <div class="chips">
      <span class="chip">中继台 ${escapeHtml(bundle.session.relay_callsign)}</span>
      <span class="chip">登记 ${bundle.entries.length} 台</span>
      <span class="chip">${escapeHtml(formatBeijingTime(bundle.session.start_time))} 开始</span>
    </div>
  </div>
  <div class="card">
    <div class="grid">
      <div class="kv"><div class="k">本场点名名称</div><div class="v">${escapeHtml(title)}</div></div>
      <div class="kv"><div class="k">中继台</div><div class="v mono">${escapeHtml(bundle.session.relay_callsign)}</div></div>
      <div class="kv"><div class="k">主控台</div><div class="v">${escapeHtml(controls)}</div></div>
      <div class="kv"><div class="k">开始时间（北京时间）</div><div class="v">${escapeHtml(formatBeijingTime(bundle.session.start_time))}</div></div>
      <div class="kv"><div class="k">结束时间（北京时间）</div><div class="v">${escapeHtml(formatBeijingTime(bundle.session.end_time))}</div></div>
      <div class="kv"><div class="k">中继参数</div><div class="v">${escapeHtml(bundle.session.relay_params || '—')}</div></div>
    </div>
  </div>
  <div class="two-col">
    <div class="card">
      <h2 style="margin-top:0;font-size:20px">点名登记信息查询</h2>
      <form method="get" action="/n/${encodeURIComponent(token)}" class="form-row">
        <input class="input" name="q" value="${escapeHtml(q)}" placeholder="输入呼号、QTH、信号报告、设备等">
        <button class="btn" type="submit">查询</button>
        ${q ? `<a class="btn ghost" href="/n/${encodeURIComponent(token)}">清空</a>` : ''}
      </form>
      <div class="muted small" style="margin-top:9px">${q ? `查询“${escapeHtml(q)}”的结果 · ` : ''}共 ${bundle.entries.length} 条登记记录</div>
      ${entryRows(bundle.entries)}
    </div>
    <div class="card">
      <h2 style="margin-top:0;font-size:20px">申请通联证书</h2>
      <p class="small muted">输入你参加本场点名时登记的呼号，系统会根据点名登记信息自动生成通联证书。每份证书都有独立编号。</p>
      <form method="post" action="/n/${encodeURIComponent(token)}/certificate" class="form-row" style="margin-top:12px">
        <input class="input" name="callsign" required placeholder="例如 BA4IIT" autocomplete="off" autocapitalize="characters">
        <button class="btn" type="submit">申请证书</button>
      </form>
      <div class="small muted" style="margin-top:10px">只允许本场点名中已登记的呼号申请；如果查询不到你的呼号，请先在登记信息中核对。</div>
      <hr style="border:0;border-top:1px solid rgba(110,200,205,.13);margin:20px 0">
      <h3 style="margin:0 0 8px;font-size:16px">证书编号查询</h3>
      <form method="get" action="/n/${encodeURIComponent(token)}" class="form-row">
        <input class="input" name="cert" value="${escapeHtml(certQuery)}" placeholder="输入证书编号 TB-...">
        <button class="btn ghost" type="submit">查询证书</button>
      </form>
      ${certLookup}
    </div>
  </div>`;
}

function renderCertificatePage(title: string, svg: string, request: CertificateRequestRow, token: string): string {
  const downloadUrl = `/n/${encodeURIComponent(token)}/certificate/${encodeURIComponent(request.serial)}.svg`;
  return pageShell(title, `<div class="hero">
    <div class="eyebrow">QSL CERTIFICATE · ${escapeHtml(request.serial)}</div>
    <h1>通联证书</h1>
    <p class="lead">${escapeHtml(request.callsign)} 的通联证书已由听波日志根据本次点名登记信息自动生成。</p>
    <div class="chips"><span class="chip">证书编号 ${escapeHtml(request.serial)}</span><span class="chip">呼号 ${escapeHtml(request.callsign)}</span><span class="chip">签发 ${escapeHtml(formatBeijingTime(request.issued_at))}</span></div>
  </div>
  <div class="certificate">${svg}</div>
  <div class="form-row no-print">
    <a class="btn" href="${downloadUrl}">下载证书 SVG</a>
    <button class="btn ghost" type="button" onclick="window.print()">打印 / 保存为 PDF</button>
    <a class="btn ghost" href="/n/${encodeURIComponent(token)}">返回点名展示页</a>
  </div>`, { noIndex: true });
}

export function createNetShowcasePagesRouter(ctx: AppContext): Router {
  const router = Router();
  const limitMap = new Map<string, { count: number; resetAt: number }>();
  const allow = (key: string): boolean => {
    const now = Date.now();
    const item = limitMap.get(key);
    if (!item || item.resetAt <= now) { limitMap.set(key, { count: 1, resetAt: now + 3600 * 1000 }); return true; }
    item.count++;
    return item.count <= 30;
  };

  router.get('/:token', (req, res) => {
    const token = String(req.params.token || '');
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const bundle = loadShowcaseBundleByToken(ctx, token, { publishedOnly: true, q });
    if (!bundle) { res.status(404).type('html').send(notFoundPage()); return; }
    const query = {
      q,
      cert: typeof req.query.cert === 'string' ? req.query.cert : '',
      error: typeof req.query.error === 'string' ? req.query.error : '',
      notice: typeof req.query.notice === 'string' ? req.query.notice : '',
    };
    const title = bundle.showcase.title || showcaseDefaultTitle(bundle.session);
    res.setHeader('Cache-Control', 'no-cache');
    res.type('html').send(pageShell(title, renderShowcasePage(ctx, req, token, bundle, query)));
  });

  router.post('/:token/certificate', (req, res) => {
    const token = String(req.params.token || '');
    const ip = getClientIp(req);
    if (!allow(`${ip}:${token}`)) {
      res.redirect(303, `/n/${encodeURIComponent(token)}?error=${encodeURIComponent('申请过于频繁，请稍后再试')}`);
      return;
    }
    const callsign = String(req.body?.callsign || '').trim().replace(/\s+/g, '').toUpperCase().slice(0, 24);
    if (!callsign) {
      res.redirect(303, `/n/${encodeURIComponent(token)}?error=${encodeURIComponent('请输入呼号')}`);
      return;
    }
    const showcase = loadShowcaseByToken(ctx, token, true);
    if (!showcase) { res.status(404).type('html').send(notFoundPage()); return; }
    const session = loadSession(ctx, showcase.session_id);
    if (!session) { res.status(404).type('html').send(notFoundPage()); return; }
    const entry = ctx.db.prepare('SELECT * FROM net_entries WHERE session_id = ? AND callsign = ? COLLATE NOCASE ORDER BY id DESC LIMIT 1').get(session.id, callsign) as unknown as any;
    if (!entry) {
      res.redirect(303, `/n/${encodeURIComponent(token)}?error=${encodeURIComponent('本次点名登记中没有找到这个呼号，请核对后再申请')}`);
      return;
    }
    const template = resolveShowcaseTemplate(ctx, showcase);
    const request = createCertificateRequest(ctx, { showcase, session }, entry, template);
    audit(ctx.db, 'system', 'certificate', 'certificate.issue', { showcaseId: showcase.id, callsign, serial: request.serial }, ip);
    res.redirect(303, `/n/${encodeURIComponent(token)}/certificate/${encodeURIComponent(request.serial)}`);
  });

  router.get('/:token/certificate/:serial', (req, res) => {
    const token = String(req.params.token || '');
    const rawSerial = String(req.params.serial || '');
    const wantsDownload = rawSerial.toLowerCase().endsWith('.svg');
    const serial = wantsDownload ? rawSerial.slice(0, -4) : rawSerial;
    const showcase = loadShowcaseByToken(ctx, token, true);
    if (!showcase) { res.status(404).type('html').send(notFoundPage()); return; }
    const request = ctx.db.prepare('SELECT * FROM certificate_requests WHERE showcase_id = ? AND serial = ? COLLATE NOCASE').get(showcase.id, serial) as unknown as CertificateRequestRow | undefined;
    if (!request) { res.status(404).type('html').send(notFoundPage('证书不存在或尚未签发')); return; }
    const session = loadSession(ctx, showcase.session_id);
    if (!session) { res.status(404).type('html').send(notFoundPage()); return; }
    const owner = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(showcase.owner_id) as unknown as any;
    const svg = buildCertificateSvg(ctx, { showcase, session, owner }, request);
    if (wantsDownload) {
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="TingboLog-QSL-${request.serial}.svg"`);
      res.send(svg);
      return;
    }
    const title = showcase.title || showcaseDefaultTitle(session);
    res.setHeader('Cache-Control', 'no-cache');
    res.type('html').send(renderCertificatePage(title, svg, request, token));
  });

  return router;
}

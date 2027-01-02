import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import {
  asyncHandler, getClientIp, makeAdminAuth, makeUserAuth, nowIso, parseBoolean, readString, requireAdmin, requireUser,
  type AppContext,
} from '../context.js';
import { audit } from '../db.js';
import {
  CERT_TEMPLATE_EXTENSIONS, CERT_TEMPLATE_MAX_BYTES, controlOpsOf, createCertificateRequest, loadEntries,
  loadOwner, loadSession, loadShowcase, loadShowcaseBundleByToken, loadShowcaseByToken, loadTemplates,
  resolveShowcaseTemplate, showcaseDefaultTitle, showcaseUrl, showcaseView, templateFilePath, templateView,
} from '../net-showcase-utils.js';

interface CertificateRequestListRow {
  id: string; showcase_id: string; session_id: string; entry_id: number; callsign: string; serial: string;
  qth: string; signal_report: string; equipment: string; antenna: string; power: string; logged_at: string;
  template_id: string | null; created_at: string; issued_at: string;
}

function certRequestView(row: CertificateRequestListRow): Record<string, unknown> {
  return {
    id: row.id, showcaseId: row.showcase_id, sessionId: row.session_id, entryId: row.entry_id,
    callsign: row.callsign, serial: row.serial, qth: row.qth, signalReport: row.signal_report,
    equipment: row.equipment, antenna: row.antenna, power: row.power, loggedAt: row.logged_at,
    templateId: row.template_id, createdAt: row.created_at, issuedAt: row.issued_at,
  };
}

export function createNetShowcasesRouter(ctx: AppContext): Router {
  const router = Router();
  const userAuth = makeUserAuth(ctx);
  const adminAuth = makeAdminAuth(ctx);
  const templateDir = path.join(ctx.config.uploadDir, 'cert-templates');
  fs.mkdirSync(templateDir, { recursive: true });

  const certifyLimit = new Map<string, { count: number; resetAt: number }>();
  const allowCertificateRequest = (key: string): boolean => {
    const now = Date.now();
    const item = certifyLimit.get(key);
    if (!item || item.resetAt <= now) {
      certifyLimit.set(key, { count: 1, resetAt: now + 3600 * 1000 });
      return true;
    }
    item.count++;
    return item.count <= 30;
  };

  const requireRelayUser = (req: Request, res: Response, next: NextFunction): void => {
    const me = requireUser(res);
    if (me.role !== 'relay') {
      res.status(403).json({ error: 'relay_only', message: '只有中继台专用账户可以发布台网展示' });
      return;
    }
    next();
  };

  const requireAdminOrRelay = (req: Request, res: Response, next: NextFunction): void => {
    const me = requireUser(res);
    if (me.role !== 'relay' && me.role !== 'admin') {
      res.status(403).json({ error: 'forbidden', message: '只有管理员或中继台专用账户可以管理证书模板' });
      return;
    }
    next();
  };

  const upload = multer({
    storage: multer.diskStorage({
      destination: templateDir,
      filename: (req, file, cb) => {
        const rawExt = path.extname(file.originalname || '').toLowerCase();
        const ext = CERT_TEMPLATE_EXTENSIONS[rawExt] ? rawExt : '.bin';
        cb(null, `cert_${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`);
      },
    }),
    limits: { fileSize: CERT_TEMPLATE_MAX_BYTES, files: 1, fields: 10 },
  });

  const cleanupUpload = (file: Express.Multer.File | undefined): void => {
    if (!file) return;
    try { fs.unlinkSync(file.path); } catch { /* ignore */ }
  };

  function validateTemplateFile(file: Express.Multer.File | undefined): string | null {
    if (!file) return '请选择证书模板图片（PNG / JPG / WebP）';
    const ext = path.extname(file.originalname || '').toLowerCase();
    const expected = CERT_TEMPLATE_EXTENSIONS[ext];
    if (!expected) return '证书模板仅支持 PNG、JPG、JPEG、WebP 图片';
    const extMime = expected;
    if (file.mimetype && file.mimetype !== 'application/octet-stream' && file.mimetype !== extMime &&
      !(extMime === 'image/jpeg' && file.mimetype === 'image/jpg')) {
      return '证书模板文件类型与扩展名不匹配';
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // Relay account: showcase management
  // -------------------------------------------------------------------------
  router.get('/net-showcases', userAuth, requireRelayUser, (req, res) => {
    const me = requireUser(res);
    const rows = ctx.db.prepare('SELECT * FROM net_showcases WHERE owner_id = ? ORDER BY created_at DESC').all(me.id) as unknown as any[];
    res.json({
      showcases: rows.map((row) => {
        const session = loadSession(ctx, row.session_id);
        return session ? showcaseView(ctx, req, row, session, me) : null;
      }).filter(Boolean),
    });
  });

  router.post('/net-showcases', userAuth, requireRelayUser, (req, res) => {
    const me = requireUser(res);
    const sessionId = readString(req.body?.sessionId, 64);
    const session = loadSession(ctx, sessionId);
    if (!session || session.owner_id !== me.id) {
      res.status(404).json({ error: 'not_found', message: '点名场次不存在或不属于当前账户' });
      return;
    }
    if (session.status !== 'completed') {
      res.status(409).json({ error: 'session_not_completed', message: '只有已完成的点名场次可以发布展示' });
      return;
    }
    if (ctx.db.prepare('SELECT 1 AS ok FROM net_showcases WHERE session_id = ?').get(session.id)) {
      res.status(409).json({ error: 'showcase_exists', message: '该场点名已经创建了展示，可直接编辑现有展示' });
      return;
    }
    const title = readString(req.body?.title, 120) || showcaseDefaultTitle(session);
    const description = readString(req.body?.description, 2000);
    const templateId = req.body?.templateId ? readString(req.body.templateId, 80) : null;
    if (templateId) {
      const template = ctx.db.prepare('SELECT * FROM certificate_templates WHERE id = ?').get(templateId) as unknown as any;
      if (!template || (template.owner_id && template.owner_id !== me.id)) {
        res.status(400).json({ error: 'invalid_template', message: '证书模板不存在或不属于当前账户' });
        return;
      }
    }
    const published = parseBoolean(req.body?.published, true);
    const now = nowIso();
    const id = `sht_${crypto.randomBytes(10).toString('hex')}`;
    let token = crypto.randomBytes(12).toString('hex');
    for (let i = 0; i < 4; i++) {
      if (!ctx.db.prepare('SELECT 1 AS ok FROM net_showcases WHERE token = ?').get(token)) break;
      token = crypto.randomBytes(12).toString('hex');
    }
    ctx.db.prepare(`
      INSERT INTO net_showcases(id, session_id, owner_id, token, title, description, template_id, published, created_at, updated_at, published_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, session.id, me.id, token, title, description, templateId, published ? 1 : 0, now, now, published ? now : null);
    const row = loadShowcase(ctx, id)!;
    audit(ctx.db, 'user', me.id, 'user.net_showcase.publish', { id, sessionId: session.id, title, published }, getClientIp(req));
    res.status(201).json({ showcase: showcaseView(ctx, req, row, session, me) });
  });

  router.patch('/net-showcases/:id', userAuth, requireRelayUser, (req, res) => {
    const me = requireUser(res);
    const row = loadShowcase(ctx, String(req.params.id || ''));
    if (!row || row.owner_id !== me.id) {
      res.status(404).json({ error: 'not_found', message: '展示不存在' });
      return;
    }
    const body = req.body || {};
    const updates: string[] = [];
    const params: any[] = [];
    if (body.title !== undefined) {
      const title = readString(body.title, 120);
      updates.push('title = ?'); params.push(title || showcaseDefaultTitle(loadSession(ctx, row.session_id) || {} as any));
    }
    if (body.description !== undefined) {
      updates.push('description = ?'); params.push(readString(body.description, 2000));
    }
    if (body.templateId !== undefined) {
      const templateId = body.templateId ? readString(body.templateId, 80) : null;
      if (templateId) {
        const template = ctx.db.prepare('SELECT * FROM certificate_templates WHERE id = ?').get(templateId) as unknown as any;
        if (!template || (template.owner_id && template.owner_id !== me.id)) {
          res.status(400).json({ error: 'invalid_template', message: '证书模板不存在或不属于当前账户' });
          return;
        }
      }
      updates.push('template_id = ?'); params.push(templateId);
    }
    if (body.published !== undefined) {
      const published = parseBoolean(body.published, Boolean(row.published));
      updates.push('published = ?'); params.push(published ? 1 : 0);
      if (published && !row.published) { updates.push('published_at = ?'); params.push(nowIso()); }
    }
    if (!updates.length) { res.status(400).json({ error: 'no_changes', message: '没有可保存的修改' }); return; }
    updates.push('updated_at = ?'); params.push(nowIso());
    ctx.db.prepare(`UPDATE net_showcases SET ${updates.join(', ')} WHERE id = ?`).run(...params, row.id);
    const updated = loadShowcase(ctx, row.id)!;
    const session = loadSession(ctx, updated.session_id);
    audit(ctx.db, 'user', me.id, 'user.net_showcase.update', { id: row.id, title: updated.title, published: updated.published, templateId: updated.template_id }, getClientIp(req));
    res.json({ showcase: session ? showcaseView(ctx, req, updated, session, me) : null });
  });

  router.get('/net-showcases/:id/certificate-requests', userAuth, requireRelayUser, (req, res) => {
    const me = requireUser(res);
    const row = loadShowcase(ctx, String(req.params.id || ''));
    if (!row || row.owner_id !== me.id) { res.status(404).json({ error: 'not_found', message: '展示不存在' }); return; }
    const rows = ctx.db.prepare('SELECT * FROM certificate_requests WHERE showcase_id = ? ORDER BY id DESC LIMIT 500').all(row.id) as unknown as CertificateRequestListRow[];
    res.json({ requests: rows.map(certRequestView) });
  });

  // -------------------------------------------------------------------------
  // Relay account: certificate templates
  // -------------------------------------------------------------------------
  router.get('/certificate-templates', userAuth, requireAdminOrRelay, (req, res) => {
    const me = requireUser(res);
    res.json({ templates: loadTemplates(ctx, me.id).map(templateView) });
  });

  router.post('/certificate-templates', userAuth, requireAdminOrRelay, upload.single('file'), (req, res) => {
    const me = requireUser(res);
    const file = req.file;
    const invalid = validateTemplateFile(file);
    if (invalid) {
      cleanupUpload(file);
      res.status(400).json({ error: 'invalid_template', message: invalid });
      return;
    }
    const name = readString(req.body?.name, 80) || path.basename(file!.originalname || '证书模板');
    const now = nowIso();
    const id = `tpl_${crypto.randomBytes(9).toString('hex')}`;
    try {
      ctx.db.prepare(`
        INSERT INTO certificate_templates(id, name, owner_id, owner_name, file_name, stored_name, mime, size, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, name, me.id, me.display_name || me.username, path.basename(file!.originalname), path.basename(file!.filename), file!.mimetype || 'application/octet-stream', file!.size, me.username, now, now);
      const row = ctx.db.prepare('SELECT * FROM certificate_templates WHERE id = ?').get(id) as unknown as any;
      audit(ctx.db, 'user', me.id, 'user.certificate_template.upload', { id, name, size: file!.size }, getClientIp(req));
      res.status(201).json({ template: templateView(row) });
    } catch (err) {
      cleanupUpload(file);
      throw err;
    }
  });

  router.delete('/certificate-templates/:id', userAuth, requireAdminOrRelay, (req, res) => {
    const me = requireUser(res);
    const row = ctx.db.prepare('SELECT * FROM certificate_templates WHERE id = ?').get(String(req.params.id || '')) as unknown as any;
    if (!row) { res.status(404).json({ error: 'not_found', message: '模板不存在' }); return; }
    if (row.owner_id && row.owner_id !== me.id) {
      res.status(403).json({ error: 'forbidden', message: '只能删除自己上传的证书模板' });
      return;
    }
    ctx.db.prepare('DELETE FROM certificate_templates WHERE id = ?').run(row.id);
    ctx.db.prepare('UPDATE net_showcases SET template_id = NULL WHERE template_id = ?').run(row.id);
    try { fs.unlinkSync(path.join(templateDir, path.basename(row.stored_name))); } catch { /* ignore */ }
    audit(ctx.db, 'user', me.id, 'user.certificate_template.delete', { id: row.id, name: row.name }, getClientIp(req));
    res.json({ ok: true });
  });

  router.get('/certificate-templates/:id/file', userAuth, requireAdminOrRelay, (req, res) => {
    const me = requireUser(res);
    const row = ctx.db.prepare('SELECT * FROM certificate_templates WHERE id = ?').get(String(req.params.id || '')) as unknown as any;
    if (!row || (row.owner_id && row.owner_id !== me.id)) { res.status(404).type('text/plain').send('模板不存在'); return; }
    const file = templateFilePath(ctx, row);
    if (!fs.existsSync(file)) { res.status(404).type('text/plain').send('模板文件已丢失'); return; }
    res.type(row.mime || 'application/octet-stream').sendFile(file);
  });

  // -------------------------------------------------------------------------
  // Admin: templates, showcases, certificate requests
  // -------------------------------------------------------------------------
  router.get('/admin/certificate-templates', adminAuth, (req, res) => {
    res.json({ templates: loadTemplates(ctx, null).map(templateView) });
  });

  router.post('/admin/certificate-templates', adminAuth, upload.single('file'), (req, res) => {
    const file = req.file;
    const invalid = validateTemplateFile(file);
    if (invalid) {
      cleanupUpload(file);
      res.status(400).json({ error: 'invalid_template', message: invalid });
      return;
    }
    const actor = requireAdmin(res);
    const name = readString(req.body?.name, 80) || path.basename(file!.originalname || '证书模板');
    const now = nowIso();
    const id = `tpl_${crypto.randomBytes(9).toString('hex')}`;
    try {
      ctx.db.prepare(`
        INSERT INTO certificate_templates(id, name, owner_id, owner_name, file_name, stored_name, mime, size, created_by, created_at, updated_at)
        VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, name, '全局模板', path.basename(file!.originalname), path.basename(file!.filename), file!.mimetype || 'application/octet-stream', file!.size, actor.username, now, now);
      const row = ctx.db.prepare('SELECT * FROM certificate_templates WHERE id = ?').get(id) as unknown as any;
      audit(ctx.db, 'admin', actor.username, 'admin.certificate_template.upload', { id, name, size: file!.size }, getClientIp(req));
      res.status(201).json({ template: templateView(row) });
    } catch (err) {
      cleanupUpload(file);
      throw err;
    }
  });

  router.delete('/admin/certificate-templates/:id', adminAuth, (req, res) => {
    const row = ctx.db.prepare('SELECT * FROM certificate_templates WHERE id = ?').get(String(req.params.id || '')) as unknown as any;
    if (!row) { res.status(404).json({ error: 'not_found', message: '模板不存在' }); return; }
    const actor = requireAdmin(res);
    ctx.db.prepare('DELETE FROM certificate_templates WHERE id = ?').run(row.id);
    ctx.db.prepare('UPDATE net_showcases SET template_id = NULL WHERE template_id = ?').run(row.id);
    try { fs.unlinkSync(path.join(templateDir, path.basename(row.stored_name))); } catch { /* ignore */ }
    audit(ctx.db, 'admin', actor.username, 'admin.certificate_template.delete', { id: row.id, name: row.name, ownerId: row.owner_id }, getClientIp(req));
    res.json({ ok: true });
  });

  router.get('/admin/net-showcases', adminAuth, (req, res) => {
    const rows = ctx.db.prepare('SELECT * FROM net_showcases ORDER BY created_at DESC').all() as unknown as any[];
    res.json({
      showcases: rows.map((row) => {
        const session = loadSession(ctx, row.session_id);
        if (!session) return null;
        return showcaseView(ctx, req, row, session, loadOwner(ctx, row.owner_id));
      }).filter(Boolean),
    });
  });

  router.patch('/admin/net-showcases/:id', adminAuth, (req, res) => {
    const row = loadShowcase(ctx, String(req.params.id || ''));
    if (!row) { res.status(404).json({ error: 'not_found', message: '展示不存在' }); return; }
    const body = req.body || {};
    const updates: string[] = [];
    const params: any[] = [];
    if (body.title !== undefined) { updates.push('title = ?'); params.push(readString(body.title, 120) || showcaseDefaultTitle(loadSession(ctx, row.session_id) || {} as any)); }
    if (body.description !== undefined) { updates.push('description = ?'); params.push(readString(body.description, 2000)); }
    if (body.templateId !== undefined) {
      const templateId = body.templateId ? readString(body.templateId, 80) : null;
      if (templateId && !ctx.db.prepare('SELECT 1 AS ok FROM certificate_templates WHERE id = ?').get(templateId)) {
        res.status(400).json({ error: 'invalid_template', message: '证书模板不存在' });
        return;
      }
      updates.push('template_id = ?'); params.push(templateId);
    }
    if (body.published !== undefined) {
      const published = parseBoolean(body.published, Boolean(row.published));
      updates.push('published = ?'); params.push(published ? 1 : 0);
      if (published && !row.published) { updates.push('published_at = ?'); params.push(nowIso()); }
    }
    if (!updates.length) { res.status(400).json({ error: 'no_changes', message: '没有可保存的修改' }); return; }
    updates.push('updated_at = ?'); params.push(nowIso());
    ctx.db.prepare(`UPDATE net_showcases SET ${updates.join(', ')} WHERE id = ?`).run(...params, row.id);
    const updated = loadShowcase(ctx, row.id)!;
    const session = loadSession(ctx, updated.session_id);
    audit(ctx.db, 'admin', requireAdmin(res).username, 'admin.net_showcase.update', { id: row.id, title: updated.title, published: updated.published, templateId: updated.template_id }, getClientIp(req));
    res.json({ showcase: session ? showcaseView(ctx, req, updated, session, loadOwner(ctx, updated.owner_id)) : null });
  });

  router.get('/admin/net-showcases/:id/certificate-requests', adminAuth, (req, res) => {
    const row = loadShowcase(ctx, String(req.params.id || ''));
    if (!row) { res.status(404).json({ error: 'not_found', message: '展示不存在' }); return; }
    const rows = ctx.db.prepare('SELECT * FROM certificate_requests WHERE showcase_id = ? ORDER BY id DESC LIMIT 500').all(row.id) as unknown as CertificateRequestListRow[];
    res.json({ requests: rows.map(certRequestView) });
  });

  router.get('/admin/certificate-requests', adminAuth, (req, res) => {
    const limitRaw = Number(req.query.limit || 200);
    const limit = Math.max(1, Math.min(500, Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 200));
    const rows = ctx.db.prepare('SELECT * FROM certificate_requests ORDER BY created_at DESC LIMIT ?').all(limit) as unknown as CertificateRequestListRow[];
    res.json({ requests: rows.map(certRequestView) });
  });

  // -------------------------------------------------------------------------
  // Public API (the server-rendered public page uses the same rule set)
  // -------------------------------------------------------------------------
  router.get('/public/net-showcases/:token', (req, res) => {
    const bundle = loadShowcaseBundleByToken(ctx, String(req.params.token || ''), { publishedOnly: true });
    if (!bundle) { res.status(404).json({ error: 'not_found', message: '展示不存在或尚未发布' }); return; }
    res.json({
      showcase: {
        title: bundle.showcase.title || showcaseDefaultTitle(bundle.session),
        description: bundle.showcase.description || '',
        relayCallsign: bundle.session.relay_callsign,
        controlOps: controlOpsOf(bundle.session),
        relayParams: bundle.session.relay_params,
        startTime: bundle.session.start_time,
        endTime: bundle.session.end_time,
        publicUrl: showcaseUrl(ctx, req, bundle.showcase.token),
      },
      entries: bundle.entries.map((entry) => ({
        id: entry.id, callsign: entry.callsign, qth: entry.qth, signalReport: entry.signal_report,
        equipment: entry.equipment, antenna: entry.antenna, power: entry.power, loggedAt: entry.logged_at,
      })),
    });
  });

  router.post('/public/net-showcases/:token/certificate-requests', (req, res) => {
    const token = String(req.params.token || '');
    const ip = getClientIp(req);
    if (!allowCertificateRequest(`${ip}:${token}`)) {
      res.status(429).json({ error: 'too_many_requests', message: '证书申请过于频繁，请稍后再试' });
      return;
    }
    const callsign = readString(req.body?.callsign, 24).replace(/\s+/g, '').toUpperCase();
    if (!callsign) { res.status(400).json({ error: 'invalid_callsign', message: '请输入申请证书的呼号' }); return; }
    const showcase = loadShowcaseByToken(ctx, token, true);
    if (!showcase) { res.status(404).json({ error: 'not_found', message: '展示不存在或尚未发布' }); return; }
    const session = loadSession(ctx, showcase.session_id);
    if (!session) { res.status(404).json({ error: 'not_found', message: '点名场次不存在' }); return; }
    const entry = ctx.db.prepare('SELECT * FROM net_entries WHERE session_id = ? AND callsign = ? COLLATE NOCASE ORDER BY id DESC LIMIT 1').get(session.id, callsign) as unknown as any;
    if (!entry) {
      res.status(404).json({ error: 'entry_not_found', message: '本次点名登记中没有找到该呼号，无法申请通联证书' });
      return;
    }
    const template = resolveShowcaseTemplate(ctx, showcase);
    const request = createCertificateRequest(ctx, { showcase, session }, entry, template);
    audit(ctx.db, 'system', 'certificate', 'certificate.issue', { showcaseId: showcase.id, callsign, serial: request.serial }, ip);
    const base = showcaseUrl(ctx, req, token).replace(/\/n\/[^/]+$/, '');
    res.status(201).json({
      ok: true,
      certificate: {
        id: request.id, serial: request.serial, callsign: request.callsign,
        url: `${base}/n/${encodeURIComponent(token)}/certificate/${encodeURIComponent(request.serial)}`,
        downloadUrl: `${base}/n/${encodeURIComponent(token)}/certificate/${encodeURIComponent(request.serial)}.svg`,
      },
    });
  });

  return router;
}

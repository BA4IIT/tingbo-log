import { Router } from 'express';
import {
  asyncHandler, getClientIp, makeAdminAuth, makeUserAuth, nowIso, readString, requireAdmin, requireUser,
  type AppContext, type UserRow,
} from '../context.js';
import { audit } from '../db.js';
import { generateUserId, hashPassword, isStrongEnoughPassword, isValidUsername } from '../security.js';

interface AppealRow {
  id: number;
  user_id: string;
  username: string;
  callsign: string;
  reason: string;
  status: string;
  admin_reply: string;
  reviewed_by: string;
  reviewed_at: string | null;
  created_at: string;
}

interface RegistrationApplicationRow {
  id: number;
  username: string;
  callsign: string;
  license_level: string;
  license_number: string;
  callsign_number: string;
  password_hash: string;
  status: string;
  admin_note: string;
  reviewed_by: string;
  reviewed_at: string | null;
  user_id: string | null;
  created_at: string;
}

function parseLimit(value: unknown, fallback = 200, max = 500): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(1, Math.min(max, Math.floor(n))) : fallback;
}

function normalizeCallsign(value: unknown): string {
  return readString(value, 20).replace(/\s+/g, '').toUpperCase();
}

function publicApplicationView(row: RegistrationApplicationRow): Record<string, unknown> {
  return {
    id: row.id, username: row.username, callsign: row.callsign, licenseLevel: row.license_level,
    licenseNumber: row.license_number, callsignNumber: row.callsign_number, status: row.status,
    adminNote: row.admin_note, reviewedBy: row.reviewed_by, reviewedAt: row.reviewed_at,
    userId: row.user_id, createdAt: row.created_at,
  };
}

export function createSecurityCenterRouter(ctx: AppContext): Router {
  const router = Router();
  const userAuth = makeUserAuth(ctx);
  const adminAuth = makeAdminAuth(ctx);
  const limitMap = new Map<string, { count: number; resetAt: number }>();
  const consume = (key: string, max = 10, windowMs = 3600 * 1000): boolean => {
    const now = Date.now();
    const item = limitMap.get(key);
    if (!item || item.resetAt <= now) {
      limitMap.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    item.count++;
    return item.count <= max;
  };

  // -------------------------------------------------------------------------
  // Public registration / appeal / black-room APIs
  // -------------------------------------------------------------------------
  router.post('/public/registration-applications', asyncHandler(async (req, res) => {
    const ip = getClientIp(req);
    if (!consume(`register:${ip}`, 12, 3600 * 1000)) {
      res.status(429).json({ error: 'too_many_requests', message: '申请提交过于频繁，请稍后再试' });
      return;
    }
    const body = req.body || {};
    const username = readString(body.username, 24);
    const callsign = normalizeCallsign(body.callsign);
    const licenseLevel = readString(body.licenseLevel, 20);
    const licenseNumber = readString(body.licenseNumber, 60);
    const callsignNumber = readString(body.callsignNumber, 60);
    const password = typeof body.password === 'string' ? body.password : '';
    const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';
    if (!isValidUsername(username)) {
      res.status(400).json({ error: 'invalid_username', message: '账户名称需以字母开头，仅包含字母/数字/下划线，长度 3–24 位' });
      return;
    }
    if (!callsign || callsign.length > 20) {
      res.status(400).json({ error: 'invalid_callsign', message: '请输入有效的呼号' });
      return;
    }
    if (!licenseLevel) {
      res.status(400).json({ error: 'invalid_license', message: '请选择操作证等级' });
      return;
    }
    if (!licenseNumber || !callsignNumber) {
      res.status(400).json({ error: 'invalid_license_number', message: '请填写操作证编号和呼号编号' });
      return;
    }
    if (!isStrongEnoughPassword(password)) {
      res.status(400).json({ error: 'weak_password', message: '密码长度需为 8–128 位' });
      return;
    }
    if (confirmPassword !== password) {
      res.status(400).json({ error: 'password_mismatch', message: '两次输入的密码不一致' });
      return;
    }
    if (ctx.db.prepare('SELECT 1 AS ok FROM users WHERE username = ? COLLATE NOCASE').get(username)) {
      res.status(409).json({ error: 'username_exists', message: '该账户名称已存在，请换一个账户名称或直接联系管理员' });
      return;
    }
    if (ctx.db.prepare("SELECT 1 AS ok FROM registration_applications WHERE username = ? COLLATE NOCASE AND status = 'pending'").get(username)) {
      res.status(409).json({ error: 'application_exists', message: '该账户名称已有待审核的注册申请，请等待管理员处理' });
      return;
    }
    const now = nowIso();
    try {
      const info = ctx.db.prepare(`
        INSERT INTO registration_applications(username, callsign, license_level, license_number, callsign_number, password_hash, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
      `).run(username, callsign, licenseLevel, licenseNumber, callsignNumber, hashPassword(password), now);
      res.status(201).json({
        ok: true,
        application: {
          id: Number(info.lastInsertRowid), username, callsign, status: 'pending', createdAt: now,
        },
        message: '注册申请已提交，等待管理员审核；审核通过后即可使用所填写的账户名称和密码登录。',
      });
    } catch {
      res.status(409).json({ error: 'application_exists', message: '注册申请提交失败：账户名称可能已被占用或已有待审核申请' });
    }
  }));

  router.post('/public/appeals', (req, res) => {
    const ip = getClientIp(req);
    if (!consume(`appeal:${ip}`, 12, 3600 * 1000)) {
      res.status(429).json({ error: 'too_many_requests', message: '申诉提交过于频繁，请稍后再试' });
      return;
    }
    const body = req.body || {};
    const username = readString(body.username, 64);
    const callsign = normalizeCallsign(body.callsign);
    const reason = readString(body.reason, 2000);
    if (!username) {
      res.status(400).json({ error: 'invalid_username', message: '请输入被封禁账户的账户名称' });
      return;
    }
    if (reason.length < 6) {
      res.status(400).json({ error: 'invalid_reason', message: '请填写至少 6 个字符的申诉理由' });
      return;
    }
    const user = ctx.db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(username) as unknown as UserRow | undefined;
    if (!user) {
      res.status(404).json({ error: 'not_found', message: '未找到该账户，请检查账户名称' });
      return;
    }
    if (user.status !== 'banned') {
      res.status(400).json({ error: 'not_banned', message: '该账户当前没有被封禁，无需提交申诉' });
      return;
    }
    if (callsign && (user.callsign || '').toUpperCase() !== callsign) {
      res.status(400).json({ error: 'callsign_mismatch', message: '呼号与该账户不匹配' });
      return;
    }
    const pending = ctx.db.prepare("SELECT 1 AS ok FROM appeals WHERE user_id = ? AND status = 'pending'").get(user.id);
    if (pending) {
      res.status(409).json({ error: 'appeal_pending', message: '该账户已有待审核的申诉，请等待管理员处理' });
      return;
    }
    const now = nowIso();
    const info = ctx.db.prepare(`
      INSERT INTO appeals(user_id, username, callsign, reason, status, created_at)
      VALUES (?, ?, ?, ?, 'pending', ?)
    `).run(user.id, user.username, callsign || (user.callsign || '').toUpperCase(), reason, now);
    audit(ctx.db, 'user', user.id, 'user.ban_appeal.submit', { appealId: Number(info.lastInsertRowid) }, ip);
    res.status(201).json({
      ok: true,
      appeal: { id: Number(info.lastInsertRowid), username: user.username, status: 'pending', createdAt: now },
      message: '申诉已提交，等待管理员审核。',
    });
  });

  router.get('/public/banned-users', (req, res) => {
    const rows = ctx.db.prepare(`
      SELECT username, display_name, callsign, banned_at, banned_reason
      FROM users WHERE status = 'banned'
      ORDER BY banned_at DESC, id DESC LIMIT 500
    `).all() as unknown as Array<{ username: string; display_name: string; callsign: string; banned_at: string | null; banned_reason: string | null }>;
    res.json({
      banned: rows.map((row) => ({
        username: row.username,
        displayName: row.display_name || row.username,
        callsign: row.callsign || '',
        bannedAt: row.banned_at,
        reason: row.banned_reason || '违反平台使用规定',
      })),
    });
  });

  // -------------------------------------------------------------------------
  // Authenticated client visit counter
  // -------------------------------------------------------------------------
  router.post('/security/visit', userAuth, (req, res) => {
    const me = requireUser(res);
    const accessCount = ctx.security.recordVisit(me.id, getClientIp(req), String(req.headers['user-agent'] || ''));
    res.json({ ok: true, accessCount });
  });

  // -------------------------------------------------------------------------
  // Admin security overview / login records / events
  // -------------------------------------------------------------------------
  router.get('/admin/security/summary', adminAuth, (req, res) => {
    const count = (sql: string, ...params: any[]): number => Number((ctx.db.prepare(sql).get(...params) as unknown as { n: number }).n);
    const topUsers = ctx.db.prepare(`
      SELECT id, username, display_name, callsign, role, status, access_count, login_count,
        last_login_ip, last_login_at, last_seen_at
      FROM users ORDER BY access_count DESC, login_count DESC, last_login_at DESC LIMIT 50
    `).all() as unknown as Array<any>;
    res.json({
      counts: {
        openWarnings: count("SELECT COUNT(*) AS n FROM security_events WHERE level = 2 AND status = 'open'"),
        openBans: count("SELECT COUNT(*) AS n FROM security_events WHERE level = 3 AND status = 'open'"),
        openEvents: count("SELECT COUNT(*) AS n FROM security_events WHERE status = 'open' AND level >= 2"),
        pendingAppeals: count("SELECT COUNT(*) AS n FROM appeals WHERE status = 'pending'"),
        pendingRegistrations: count("SELECT COUNT(*) AS n FROM registration_applications WHERE status = 'pending'"),
        bannedUsers: count("SELECT COUNT(*) AS n FROM users WHERE status = 'banned'"),
        keywords: count('SELECT COUNT(*) AS n FROM keywords'),
        loginEvents: count('SELECT COUNT(*) AS n FROM login_events'),
      },
      topUsers: topUsers.map((u) => ({
        id: u.id, username: u.username, displayName: u.display_name || u.username, callsign: u.callsign || '',
        role: u.role || 'member', status: u.status, accessCount: Number(u.access_count || 0),
        loginCount: Number(u.login_count || 0), lastLoginIp: u.last_login_ip || '', lastLoginAt: u.last_login_at,
        lastSeenAt: u.last_seen_at,
      })),
      serverTime: nowIso(),
    });
  });

  router.get('/admin/security/events', adminAuth, (req, res) => {
    const status = readString(req.query.status, 20);
    const type = readString(req.query.type, 40);
    const userId = readString(req.query.userId, 64);
    const level = Number(req.query.level);
    const limit = parseLimit(req.query.limit, 300, 600);
    const where: string[] = [];
    const params: any[] = [];
    if (status === 'open' || status === 'resolved') { where.push('status = ?'); params.push(status); }
    if (type) { where.push('type = ?'); params.push(type); }
    if (userId) { where.push('user_id = ?'); params.push(userId); }
    if (Number.isInteger(level) && [1, 2, 3].includes(level)) { where.push('level = ?'); params.push(level); }
    const rows = ctx.db.prepare(`
      SELECT * FROM security_events ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY id DESC LIMIT ?
    `).all(...params, limit) as unknown as Array<any>;
    res.json({
      events: rows.map((row) => ({
        id: row.id, userId: row.user_id, username: row.username, callsign: row.callsign,
        type: row.type, level: row.level, title: row.title, detail: row.detail, ip: row.ip,
        userAgent: row.user_agent, source: row.source, contentExcerpt: row.content_excerpt,
        status: row.status, resolvedBy: row.resolved_by, resolvedAt: row.resolved_at, createdAt: row.created_at,
      })),
    });
  });

  router.patch('/admin/security/events/:id', adminAuth, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) { res.status(400).json({ error: 'invalid_id', message: '事件 ID 无效' }); return; }
    const row = ctx.db.prepare('SELECT * FROM security_events WHERE id = ?').get(id) as unknown as any;
    if (!row) { res.status(404).json({ error: 'not_found', message: '安全事件不存在' }); return; }
    const status = req.body?.status === 'open' ? 'open' : 'resolved';
    const actor = requireAdmin(res);
    ctx.db.prepare('UPDATE security_events SET status = ?, resolved_by = ?, resolved_at = ? WHERE id = ?')
      .run(status, status === 'resolved' ? actor.username : null, status === 'resolved' ? nowIso() : null, id);
    audit(ctx.db, 'admin', actor.username, 'admin.security_event.update', { id, status }, getClientIp(req));
    res.json({ ok: true, id, status });
  });

  router.get('/admin/security/logins', adminAuth, (req, res) => {
    const limit = parseLimit(req.query.limit, 300, 500);
    const userId = readString(req.query.userId, 64);
    const params: any[] = [];
    const where = userId ? 'WHERE user_id = ?' : '';
    if (userId) params.push(userId);
    const rows = ctx.db.prepare(`
      SELECT * FROM login_events ${where} ORDER BY id DESC LIMIT ?
    `).all(...params, limit) as unknown as Array<any>;
    res.json({
      logins: rows.map((row) => ({
        id: row.id, userId: row.user_id, username: row.username, callsign: row.callsign, ip: row.ip,
        userAgent: row.user_agent, country: row.country, countryCode: row.country_code, region: row.region,
        city: row.city, isp: row.isp, org: row.org, asn: row.asn,
        isVpn: Boolean(row.is_vpn), isProxy: Boolean(row.is_proxy), isHosting: Boolean(row.is_hosting),
        isMobile: Boolean(row.is_mobile), botFlags: row.bot_flags || '', riskLevel: Number(row.risk_level || 0),
        createdAt: row.created_at,
      })),
    });
  });

  router.get('/admin/security/users', adminAuth, (req, res) => {
    const q = readString(req.query.query, 80);
    const limit = parseLimit(req.query.limit, 300, 500);
    const params: any[] = [];
    const where = q ? "WHERE username LIKE ? ESCAPE '\\' OR callsign LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\'" : '';
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      params.push(like, like, like);
    }
    const rows = ctx.db.prepare(`
      SELECT id, username, display_name, callsign, role, status, access_count, login_count,
        last_login_ip, last_login_at, last_seen_at, banned_reason
      FROM users ${where} ORDER BY access_count DESC, login_count DESC, last_login_at DESC LIMIT ?
    `).all(...params, limit) as unknown as Array<any>;
    res.json({
      users: rows.map((u) => ({
        id: u.id, username: u.username, displayName: u.display_name || u.username, callsign: u.callsign || '',
        role: u.role || 'member', status: u.status, accessCount: Number(u.access_count || 0),
        loginCount: Number(u.login_count || 0), lastLoginIp: u.last_login_ip || '', lastLoginAt: u.last_login_at,
        lastSeenAt: u.last_seen_at, bannedReason: u.banned_reason || '',
      })),
    });
  });

  // -------------------------------------------------------------------------
  // Admin keywords
  // -------------------------------------------------------------------------
  router.get('/admin/keywords', adminAuth, (req, res) => {
    const rows = ctx.db.prepare('SELECT * FROM keywords ORDER BY id DESC').all() as unknown as Array<any>;
    res.json({
      keywords: rows.map((row) => ({
        id: row.id, word: row.word, action: row.action, note: row.note || '',
        createdBy: row.created_by || '', createdAt: row.created_at, updatedAt: row.updated_at,
      })),
    });
  });

  router.post('/admin/keywords', adminAuth, (req, res) => {
    const word = readString(req.body?.word, 80);
    const action = String(req.body?.action || '') === 'ban' ? 'ban' : String(req.body?.action || '') === 'warn' ? 'warn' : '';
    const note = readString(req.body?.note, 300);
    if (!word) { res.status(400).json({ error: 'invalid_word', message: '关键词不能为空' }); return; }
    if (!action) { res.status(400).json({ error: 'invalid_action', message: '请选择预警方式' }); return; }
    const now = nowIso();
    const actor = requireAdmin(res);
    try {
      const info = ctx.db.prepare('INSERT INTO keywords(word, action, note, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(word, action, note, actor.username, now, now);
      audit(ctx.db, 'admin', actor.username, 'admin.keyword.create', { id: Number(info.lastInsertRowid), word, action }, getClientIp(req));
      const row = ctx.db.prepare('SELECT * FROM keywords WHERE id = ?').get(Number(info.lastInsertRowid)) as unknown as any;
      res.status(201).json({
        keyword: { id: row.id, word: row.word, action: row.action, note: row.note, createdBy: row.created_by, createdAt: row.created_at, updatedAt: row.updated_at },
      });
    } catch {
      res.status(409).json({ error: 'keyword_exists', message: '该关键词已存在' });
    }
  });

  router.patch('/admin/keywords/:id', adminAuth, (req, res) => {
    const id = Number(req.params.id);
    const row = ctx.db.prepare('SELECT * FROM keywords WHERE id = ?').get(id) as unknown as any;
    if (!row) { res.status(404).json({ error: 'not_found', message: '关键词不存在' }); return; }
    const word = req.body?.word !== undefined ? readString(req.body.word, 80) : row.word;
    const action = req.body?.action !== undefined ? String(req.body.action) : row.action;
    const note = req.body?.note !== undefined ? readString(req.body.note, 300) : (row.note || '');
    if (!word) { res.status(400).json({ error: 'invalid_word', message: '关键词不能为空' }); return; }
    if (action !== 'warn' && action !== 'ban') { res.status(400).json({ error: 'invalid_action', message: '请选择预警方式' }); return; }
    const actor = requireAdmin(res);
    try {
      ctx.db.prepare('UPDATE keywords SET word = ?, action = ?, note = ?, updated_at = ? WHERE id = ?')
        .run(word, action, note, nowIso(), id);
      audit(ctx.db, 'admin', actor.username, 'admin.keyword.update', { id, word, action }, getClientIp(req));
      res.json({
        keyword: {
          id, word, action, note, createdBy: row.created_by || '', createdAt: row.created_at, updatedAt: nowIso(),
        },
      });
    } catch {
      res.status(409).json({ error: 'keyword_exists', message: '该关键词已存在' });
    }
  });

  router.delete('/admin/keywords/:id', adminAuth, (req, res) => {
    const id = Number(req.params.id);
    const row = ctx.db.prepare('SELECT * FROM keywords WHERE id = ?').get(id) as unknown as any;
    if (!row) { res.status(404).json({ error: 'not_found', message: '关键词不存在' }); return; }
    ctx.db.prepare('DELETE FROM keywords WHERE id = ?').run(id);
    audit(ctx.db, 'admin', requireAdmin(res).username, 'admin.keyword.delete', { id, word: row.word }, getClientIp(req));
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Admin ban appeals
  // -------------------------------------------------------------------------
  router.get('/admin/appeals', adminAuth, (req, res) => {
    const status = readString(req.query.status, 20);
    const where = status === 'pending' || status === 'approved' || status === 'rejected' ? 'WHERE a.status = ?' : '';
    const params: any[] = where ? [status] : [];
    const rows = ctx.db.prepare(`
      SELECT a.*, u.status AS user_status, u.banned_reason AS user_banned_reason,
        u.display_name AS user_display_name, u.callsign AS user_callsign, u.role AS user_role
      FROM appeals a LEFT JOIN users u ON u.id = a.user_id ${where}
      ORDER BY CASE a.status WHEN 'pending' THEN 0 ELSE 1 END, a.id DESC LIMIT 500
    `).all(...params) as unknown as Array<AppealRow & {
      user_status: string | null; user_banned_reason: string | null; user_display_name: string | null;
      user_callsign: string | null; user_role: string | null;
    }>;
    res.json({
      appeals: rows.map((row) => ({
        id: row.id, userId: row.user_id, username: row.username, callsign: row.callsign,
        reason: row.reason, status: row.status, adminReply: row.admin_reply, reviewedBy: row.reviewed_by,
        reviewedAt: row.reviewed_at, createdAt: row.created_at,
        userStatus: row.user_status, userBannedReason: row.user_banned_reason,
        userDisplayName: row.user_display_name || row.username, userCallsign: row.user_callsign || row.callsign,
        userRole: row.user_role || 'member',
      })),
    });
  });

  router.patch('/admin/appeals/:id', adminAuth, (req, res) => {
    const id = Number(req.params.id);
    const row = ctx.db.prepare('SELECT * FROM appeals WHERE id = ?').get(id) as unknown as AppealRow | undefined;
    if (!row) { res.status(404).json({ error: 'not_found', message: '申诉不存在' }); return; }
    if (row.status !== 'pending') { res.status(409).json({ error: 'already_reviewed', message: '该申诉已审核过' }); return; }
    const action = String(req.body?.action || '');
    if (action !== 'approve' && action !== 'reject') { res.status(400).json({ error: 'invalid_action', message: '请选择通过或拒绝' }); return; }
    const reply = readString(req.body?.reply, 1000);
    const actor = requireAdmin(res);
    const now = nowIso();
    const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id) as unknown as UserRow | undefined;
    if (action === 'approve' && !user) { res.status(404).json({ error: 'not_found', message: '申诉对应的账户不存在' }); return; }
    const status = action === 'approve' ? 'approved' : 'rejected';
    ctx.db.exec('BEGIN');
    try {
      if (action === 'approve') {
        ctx.db.prepare("UPDATE users SET status = 'active', banned_at = NULL, banned_reason = NULL, updated_at = ? WHERE id = ?").run(now, row.user_id);
      }
      ctx.db.prepare('UPDATE appeals SET status = ?, admin_reply = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?')
        .run(status, reply, actor.username, now, id);
      ctx.db.exec('COMMIT');
    } catch (err) {
      try { ctx.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
    audit(ctx.db, 'admin', actor.username, action === 'approve' ? 'admin.appeal.approve' : 'admin.appeal.reject', { id, userId: row.user_id, reply }, getClientIp(req));
    if (action === 'approve') {
      ctx.hub.notifyUser(row.user_id, { type: 'account', action: 'unbanned' });
    }
    res.json({ ok: true, id, status });
  });

  // -------------------------------------------------------------------------
  // Admin registration applications
  // -------------------------------------------------------------------------
  router.get('/admin/registration-applications', adminAuth, (req, res) => {
    const status = readString(req.query.status, 20);
    const where = status === 'pending' || status === 'approved' || status === 'rejected' ? 'WHERE a.status = ?' : '';
    const params: any[] = where ? [status] : [];
    const rows = ctx.db.prepare(`
      SELECT a.*, u.status AS existing_user_status
      FROM registration_applications a LEFT JOIN users u ON u.username = a.username COLLATE NOCASE
      ${where} ORDER BY CASE a.status WHEN 'pending' THEN 0 ELSE 1 END, a.id DESC LIMIT 500
    `).all(...params) as unknown as Array<RegistrationApplicationRow & { existing_user_status: string | null }>;
    res.json({
      applications: rows.map((row) => ({
        ...publicApplicationView(row),
        existingUserStatus: row.existing_user_status,
      })),
    });
  });

  router.patch('/admin/registration-applications/:id', adminAuth, (req, res) => {
    const id = Number(req.params.id);
    const row = ctx.db.prepare('SELECT * FROM registration_applications WHERE id = ?').get(id) as unknown as RegistrationApplicationRow | undefined;
    if (!row) { res.status(404).json({ error: 'not_found', message: '注册申请不存在' }); return; }
    if (row.status !== 'pending') { res.status(409).json({ error: 'already_reviewed', message: '该申请已审核过' }); return; }
    const action = String(req.body?.action || '');
    if (action !== 'approve' && action !== 'reject') { res.status(400).json({ error: 'invalid_action', message: '请选择通过注册或拒绝' }); return; }
    const note = readString(req.body?.note, 1000);
    const actor = requireAdmin(res);
    const now = nowIso();

    if (action === 'reject') {
      ctx.db.prepare('UPDATE registration_applications SET status = ?, admin_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?')
        .run('rejected', note, actor.username, now, id);
      audit(ctx.db, 'admin', actor.username, 'admin.registration.reject', { id, username: row.username }, getClientIp(req));
      res.json({ ok: true, id, status: 'rejected' });
      return;
    }

    if (ctx.db.prepare('SELECT 1 AS ok FROM users WHERE username = ? COLLATE NOCASE').get(row.username)) {
      res.status(409).json({ error: 'username_exists', message: '该账户名称已经被其他用户使用，无法通过注册；请拒绝该申请并让申请人更换名称重试' });
      return;
    }
    try {
      const userId = generateUserId((candidate) => Boolean(ctx.db.prepare('SELECT 1 AS ok FROM users WHERE id = ?').get(candidate)));
      ctx.db.exec('BEGIN');
      ctx.db.prepare(`
        INSERT INTO users(id, username, password_hash, display_name, callsign, status, role, note,
          license_level, license_number, callsign_number, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'active', 'member', ?, ?, ?, ?, ?, ?)
      `).run(
        userId, row.username, row.password_hash, row.callsign || row.username, row.callsign, '注册申请审核通过',
        row.license_level, row.license_number, row.callsign_number, now, now,
      );
      ctx.db.prepare('UPDATE registration_applications SET status = ?, admin_note = ?, reviewed_by = ?, reviewed_at = ?, user_id = ? WHERE id = ?')
        .run('approved', note, actor.username, now, userId, id);
      ctx.db.exec('COMMIT');
      audit(ctx.db, 'admin', actor.username, 'admin.registration.approve', { id, username: row.username, userId, callsign: row.callsign }, getClientIp(req));
      res.json({ ok: true, id, status: 'approved', userId });
    } catch (err) {
      try { ctx.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  });

  return router;
}

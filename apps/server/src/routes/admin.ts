import crypto from 'node:crypto';
import { Router } from 'express';
import { isUserRole } from '@tingbo/core';
import {
  adminUserView, asyncHandler, getClientIp, makeAdminAuth, normalizePair, nowIso, parseBoolean, readString,
  requireAdmin, superAdminOnly, type AppContext, type UserRow,
} from '../context.js';
import { audit, DEFAULT_FEATURES, getSettings, setSetting, type FeatureKey } from '../db.js';
import { generatePassword, generateUserId, hashPassword, isStrongEnoughPassword, isValidUsername, verifyPassword } from '../security.js';

interface MessageRow {
  id: number;
  from_id: string;
  to_id: string;
  body: string;
  client_id: string | null;
  attachment_json: string | null;
  created_at: string;
  read_at: string | null;
}

function parseMessageAttachment(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function adminConversationUser(row: UserRow | undefined, id: string, online: Set<string>): Record<string, unknown> {
  if (!row) return { id, username: '', displayName: `已删除账户 ${id}`, callsign: '', status: 'deleted', online: false };
  return { ...adminUserView(row), online: online.has(id) };
}

function summarizeAudit(row: any): Record<string, unknown> {
  let parsed: unknown = null;
  if (row.detail) {
    try { parsed = JSON.parse(row.detail); } catch { parsed = row.detail; }
  }
  return { ...row, detail: parsed };
}

function generateUsername(db: any): string {
  for (let i = 0; i < 100; i++) {
    const name = `tb${crypto.randomInt(100000, 999999)}`;
    const exists = db.prepare('SELECT 1 AS ok FROM users WHERE username = ? COLLATE NOCASE').get(name);
    if (!exists) return name;
  }
  throw new Error('无法生成唯一用户名');
}

export function createAdminRouter(ctx: AppContext): Router {
  const router = Router();
  const adminAuth = makeAdminAuth(ctx);
  router.use('/admin', adminAuth);

  // -------------------------------------------------------------------------
  // Overview
  // -------------------------------------------------------------------------
  router.get('/admin/overview', superAdminOnly, (req, res) => {
    const db = ctx.db;
    const count = (sql: string, ...params: any[]): number => Number((db.prepare(sql).get(...params) as unknown as { n: number }).n);
    const online = ctx.hub.onlineUserIds();
    const recentAudit = (db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 12').all() as unknown as any[]).map(summarizeAudit);
    res.json({
      counts: {
        users: count('SELECT COUNT(*) AS n FROM users'),
        activeUsers: count("SELECT COUNT(*) AS n FROM users WHERE status = 'active'"),
        bannedUsers: count("SELECT COUNT(*) AS n FROM users WHERE status = 'banned'"),
        onlineUsers: online.size,
        messages: count('SELECT COUNT(*) AS n FROM messages'),
        conversations: count('SELECT COUNT(*) AS n FROM (SELECT DISTINCT CASE WHEN from_id < to_id THEN from_id ELSE to_id END AS a, CASE WHEN from_id < to_id THEN to_id ELSE from_id END AS b FROM messages)'),
        pendingFriendRequests: count("SELECT COUNT(*) AS n FROM friend_requests WHERE status = 'pending'"),
        friendships: count('SELECT COUNT(*) AS n FROM friendships'),
        versions: count('SELECT COUNT(*) AS n FROM versions'),
        publishedVersions: count('SELECT COUNT(*) AS n FROM versions WHERE published = 1'),
        activeNetSessions: count("SELECT COUNT(*) AS n FROM net_sessions WHERE status = 'active'"),
        systemMessages: count('SELECT COUNT(*) AS n FROM system_messages'),
        openSecurityEvents: count("SELECT COUNT(*) AS n FROM security_events WHERE status = 'open' AND level >= 2"),
        pendingAppeals: count("SELECT COUNT(*) AS n FROM appeals WHERE status = 'pending'"),
        pendingRegistrations: count("SELECT COUNT(*) AS n FROM registration_applications WHERE status = 'pending'"),
        activeShowcases: count('SELECT COUNT(*) AS n FROM net_showcases WHERE published = 1'),
        certificateRequests: count('SELECT COUNT(*) AS n FROM certificate_requests'),
        forumThreads: count('SELECT COUNT(*) AS n FROM forum_threads'),
      },
      settings: getSettings(db),
      recentAudit,
      serverTime: nowIso(),
    });
  });

  // -------------------------------------------------------------------------
  // Users
  // -------------------------------------------------------------------------
  router.get('/admin/users', (req, res) => {
    const q = readString(req.query.query, 100);
    const status = String(req.query.status || '').trim();
    const role = String(req.query.role || '').trim();
    const where: string[] = [];
    const params: any[] = [];
    if (status === 'active' || status === 'banned') {
      where.push('status = ?');
      params.push(status);
    }
    if (isUserRole(role)) {
      where.push('role = ?');
      params.push(role);
    }
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      where.push("(id LIKE ? ESCAPE '\\' OR username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' OR callsign LIKE ? ESCAPE '\\')");
      params.push(like, like, like, like);
    }
    const sql = `SELECT * FROM users ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT 500`;
    const rows = ctx.db.prepare(sql).all(...params) as unknown as UserRow[];
    const online = ctx.hub.onlineUserIds();
    res.json({
      users: rows.map((u) => ({ ...adminUserView(u), online: online.has(u.id) })),
      total: rows.length,
      online: online.size,
    });
  });

  router.post('/admin/users', (req, res) => {
    const body = req.body || {};
    let username = readString(body.username, 24);
    const usernameGenerated = !username;
    if (!username) username = generateUsername(ctx.db);
    if (!isValidUsername(username)) {
      res.status(400).json({ error: 'invalid_username', message: '登录名需以字母开头，仅包含字母/数字/下划线，长度 3–24 位' });
      return;
    }
    const providedPassword = typeof body.password === 'string' ? body.password : '';
    if (providedPassword && !isStrongEnoughPassword(providedPassword)) {
      res.status(400).json({ error: 'weak_password', message: '密码长度需为 8–128 位' });
      return;
    }
    const password = providedPassword || generatePassword(14);
    const passwordGenerated = !providedPassword;
    const displayName = readString(body.displayName, 40) || username;
    const callsign = readString(body.callsign, 20).toUpperCase();
    const note = readString(body.note, 200);
    const licenseLevel = readString(body.licenseLevel, 20);
    const licenseNumber = readString(body.licenseNumber, 60);
    const callsignNumber = readString(body.callsignNumber, 60);
    const actor = requireAdmin(res);
    let role: 'member' | 'relay' | 'admin' = 'member';
    if (body.role !== undefined) {
      if (!isUserRole(body.role)) {
        res.status(400).json({ error: 'invalid_role', message: '账户标签无效' });
        return;
      }
      if (body.role === 'admin' && actor.role !== 'super') {
        res.status(403).json({ error: 'forbidden', message: '只有超级管理员可以创建普通管理员账户' });
        return;
      }
      role = body.role;
    }
    const exists = ctx.db.prepare('SELECT 1 AS ok FROM users WHERE username = ? COLLATE NOCASE').get(username);
    if (exists) {
      res.status(409).json({ error: 'username_exists', message: '登录名已存在' });
      return;
    }
    const id = generateUserId((candidate) => Boolean(ctx.db.prepare('SELECT 1 AS ok FROM users WHERE id = ?').get(candidate)));
    const now = nowIso();
    ctx.db.prepare(`
      INSERT INTO users(id, username, password_hash, display_name, callsign, status, role, note,
        license_level, license_number, callsign_number, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, username, hashPassword(password), displayName, callsign, 'active', role, note,
      licenseLevel, licenseNumber, callsignNumber, now, now,
    );
    const row = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as UserRow;
    audit(ctx.db, 'admin', requireAdmin(res).username, 'admin.user.create', { id, username, callsign, role }, getClientIp(req));
    res.status(201).json({
      user: adminUserView(row),
      generatedPassword: passwordGenerated ? password : null,
      generatedUsername: usernameGenerated ? username : null,
    });
  });

  router.patch('/admin/users/:id', (req, res) => {
    const targetId = String(req.params.id || '');
    const target = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as unknown as UserRow | undefined;
    if (!target) {
      res.status(404).json({ error: 'not_found', message: '账户不存在' });
      return;
    }
    const actor = requireAdmin(res);
    if (target.role === 'admin' && actor.role !== 'super') {
      res.status(403).json({ error: 'forbidden', message: '普通管理员不能修改其他管理员账户' });
      return;
    }
    const body = req.body || {};
    const updates: string[] = [];
    const params: any[] = [];
    const changed: string[] = [];
    let revokeSessions = false;
    let revokeConsoleSessions = false;
    let closeSockets = false;
    let banReason: string | null = null;
    const now = nowIso();

    if (body.displayName !== undefined) {
      const value = readString(body.displayName, 40);
      if (!value) { res.status(400).json({ error: 'invalid_display_name', message: '显示名称不能为空' }); return; }
      updates.push('display_name = ?'); params.push(value); changed.push('displayName');
    }
    if (body.callsign !== undefined) {
      updates.push('callsign = ?'); params.push(readString(body.callsign, 20).toUpperCase()); changed.push('callsign');
    }
    if (body.note !== undefined) {
      updates.push('note = ?'); params.push(readString(body.note, 200)); changed.push('note');
    }
    if (body.licenseLevel !== undefined) {
      updates.push('license_level = ?'); params.push(readString(body.licenseLevel, 20)); changed.push('licenseLevel');
    }
    if (body.licenseNumber !== undefined) {
      updates.push('license_number = ?'); params.push(readString(body.licenseNumber, 60)); changed.push('licenseNumber');
    }
    if (body.callsignNumber !== undefined) {
      updates.push('callsign_number = ?'); params.push(readString(body.callsignNumber, 60)); changed.push('callsignNumber');
    }
    if (body.role !== undefined) {
      if (!isUserRole(body.role)) {
        res.status(400).json({ error: 'invalid_role', message: '账户标签无效' });
        return;
      }
      if (body.role === 'admin' && actor.role !== 'super') {
        res.status(403).json({ error: 'forbidden', message: '只有超级管理员可以设置普通管理员' });
        return;
      }
      if (target.role === 'admin' && body.role !== 'admin') {
        revokeConsoleSessions = true;
        closeSockets = true;
      }
      updates.push('role = ?'); params.push(body.role); changed.push(`role:${body.role}`);
    }
    if (body.status !== undefined) {
      if (body.status !== 'active' && body.status !== 'banned') {
        res.status(400).json({ error: 'invalid_status', message: '状态只能是 active 或 banned' });
        return;
      }
      if (body.status === 'banned') {
        banReason = readString(body.bannedReason ?? body.reason, 200) || '违反平台使用规定';
        updates.push('status = ?', 'banned_at = ?', 'banned_reason = ?');
        params.push('banned', now, banReason);
        revokeSessions = true;
        revokeConsoleSessions = true;
        closeSockets = true;
        changed.push('status:banned');
      } else {
        updates.push('status = ?', 'banned_at = NULL', 'banned_reason = NULL');
        params.push('active');
        changed.push('status:active');
      }
    }
    const newPassword = typeof body.password === 'string' && body.password ? body.password : '';
    if (newPassword) {
      if (!isStrongEnoughPassword(newPassword)) {
        res.status(400).json({ error: 'weak_password', message: '密码长度需为 8–128 位' });
        return;
      }
      updates.push('password_hash = ?'); params.push(hashPassword(newPassword));
      revokeSessions = true;
      revokeConsoleSessions = true;
      closeSockets = true;
      changed.push('password');
    }
    if (updates.length === 0) {
      res.status(400).json({ error: 'no_changes', message: '没有提供可修改的字段' });
      return;
    }
    updates.push('updated_at = ?'); params.push(now);
    ctx.db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params, target.id);
    if (revokeSessions) ctx.db.prepare('DELETE FROM sessions WHERE kind = ? AND subject_id = ?').run('user', target.id);
    if (revokeConsoleSessions) ctx.db.prepare('DELETE FROM sessions WHERE kind = ? AND subject_id = ?').run('subadmin', target.id);
    if (closeSockets) {
      // Give a pending WS frame a chance to go out, then sever the connection.
      ctx.hub.notifyUser(target.id, { type: 'account', action: body.status === 'banned' ? 'banned' : 'session_revoked' });
      setTimeout(() => ctx.hub.closeUser(target.id, 4001, 'account changed'), 100).unref?.();
    }
    if (target.id === target.id && body.status === 'banned' && target.status !== 'banned') {
      // nothing else to do
    }
    audit(ctx.db, 'admin', requireAdmin(res).username, 'admin.user.update', { id: target.id, changed, ...(banReason ? { bannedReason: banReason } : {}) }, getClientIp(req));
    const updated = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(target.id) as unknown as UserRow;
    res.json({ user: { ...adminUserView(updated), online: ctx.hub.isUserOnline(updated.id) } });
  });

  // -------------------------------------------------------------------------
  // Chat audit
  // -------------------------------------------------------------------------
  router.get('/admin/conversations', superAdminOnly, (req, res) => {
    const q = readString(req.query.query, 100).toLowerCase();
    const online = ctx.hub.onlineUserIds();
    const all = ctx.db.prepare(`
      SELECT CASE WHEN from_id < to_id THEN from_id ELSE to_id END AS a,
             CASE WHEN from_id < to_id THEN to_id ELSE from_id END AS b,
             COUNT(*) AS cnt, MAX(id) AS last_id
      FROM messages GROUP BY a, b ORDER BY last_id DESC LIMIT 1000
    `).all() as unknown as Array<{ a: string; b: string; cnt: number; last_id: number }>;

    let pairs = all;
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      const userMatches = ctx.db.prepare("SELECT id FROM users WHERE id LIKE ? ESCAPE '\\' OR username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' OR callsign LIKE ? ESCAPE '\\'").all(like, like, like, like) as unknown as Array<{ id: string }>;
      const ids = new Set(userMatches.map((u) => u.id));
      const bodyPairs = ctx.db.prepare(`
        SELECT DISTINCT CASE WHEN from_id < to_id THEN from_id ELSE to_id END AS a,
               CASE WHEN from_id < to_id THEN to_id ELSE from_id END AS b
        FROM messages WHERE body LIKE ? ESCAPE '\\' OR attachment_json LIKE ? ESCAPE '\\'
      `).all(like, like) as unknown as Array<{ a: string; b: string }>;
      const keySet = new Set<string>();
      for (const id of ids) {
        for (const p of all) if (p.a === id || p.b === id) keySet.add(`${p.a}:${p.b}`);
      }
      for (const p of bodyPairs) keySet.add(`${p.a}:${p.b}`);
      pairs = all.filter((p) => keySet.has(`${p.a}:${p.b}`));
    }

    const conversations = pairs.map((p) => {
      const ua = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(p.a) as unknown as UserRow | undefined;
      const ub = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(p.b) as unknown as UserRow | undefined;
      const last = ctx.db.prepare('SELECT * FROM messages WHERE id = ?').get(p.last_id) as unknown as MessageRow | undefined;
      return {
        id: `${p.a}:${p.b}`,
        userA: adminConversationUser(ua, p.a, online),
        userB: adminConversationUser(ub, p.b, online),
        messageCount: Number(p.cnt),
        lastMessage: last ? {
          id: last.id, fromId: last.from_id, toId: last.to_id, body: last.body,
          attachment: parseMessageAttachment(last.attachment_json), createdAt: last.created_at,
        } : null,
      };
    });
    res.json({ conversations, total: conversations.length });
  });

  router.get('/admin/conversations/:a/:b/messages', superAdminOnly, (req, res) => {
    const a = String(req.params.a || '');
    const b = String(req.params.b || '');
    if (!a || !b) {
      res.status(400).json({ error: 'invalid_request', message: '缺少用户 ID' });
      return;
    }
    const limitRaw = Number(req.query.limit || 500);
    const limit = Math.max(1, Math.min(1000, Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 500));
    const rows = (ctx.db.prepare('SELECT * FROM messages WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?) ORDER BY id DESC LIMIT ?').all(a, b, b, a, limit) as unknown as MessageRow[]).reverse();
    const userA = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(a) as unknown as UserRow | undefined;
    const userB = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(b) as unknown as UserRow | undefined;
    const online = ctx.hub.onlineUserIds();
    res.json({
      userA: adminConversationUser(userA, a, online),
      userB: adminConversationUser(userB, b, online),
      messages: rows.map((m) => ({
        id: m.id, fromId: m.from_id, toId: m.to_id, body: m.body,
        attachment: parseMessageAttachment(m.attachment_json), createdAt: m.created_at, readAt: m.read_at,
      })),
    });
  });

  // -------------------------------------------------------------------------
  // Feature settings
  // -------------------------------------------------------------------------
  router.get('/admin/settings', superAdminOnly, (req, res) => {
    res.json(getSettings(ctx.db));
  });

  router.put('/admin/settings', superAdminOnly, (req, res) => {
    const body = req.body || {};
    const current = getSettings(ctx.db);
    const nextFeatures: Record<FeatureKey, boolean> = { ...current.features };
    if (body.features !== undefined) {
      if (!body.features || typeof body.features !== 'object' || Array.isArray(body.features)) {
        res.status(400).json({ error: 'invalid_features', message: 'features 必须是对象' });
        return;
      }
      for (const key of Object.keys(DEFAULT_FEATURES) as FeatureKey[]) {
        if (key in body.features) {
          if (typeof body.features[key] !== 'boolean') {
            res.status(400).json({ error: 'invalid_features', message: `功能开关 ${key} 必须是布尔值` });
            return;
          }
          nextFeatures[key] = body.features[key];
        }
      }
    }
    const announcement = body.announcement !== undefined ? readString(body.announcement, 1000) : current.announcement;
    const maintenance = body.maintenance !== undefined ? parseBoolean(body.maintenance, current.maintenance) : current.maintenance;
    if (body.announcement !== undefined && typeof body.announcement !== 'string') {
      res.status(400).json({ error: 'invalid_announcement', message: '公告必须是文本' });
      return;
    }
    setSetting(ctx.db, 'features', nextFeatures);
    setSetting(ctx.db, 'announcement', announcement);
    setSetting(ctx.db, 'maintenance', maintenance);
    audit(ctx.db, 'admin', requireAdmin(res).username, 'admin.settings.update', { features: nextFeatures, maintenance, announcement }, getClientIp(req));
    res.json(getSettings(ctx.db));
  });

  router.get('/admin/audit', superAdminOnly, (req, res) => {
    const limitRaw = Number(req.query.limit || 100);
    const limit = Math.max(1, Math.min(300, Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 100));
    const rows = ctx.db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?').all(limit) as unknown as any[];
    res.json({ logs: rows.map(summarizeAudit) });
  });

  return router;
}

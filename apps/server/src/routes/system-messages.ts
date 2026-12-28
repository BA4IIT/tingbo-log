import { Router } from 'express';
import {
  asyncHandler, getClientIp, makeAdminAuth, makeUserAuth, nowIso, readString, requireAdmin, requireUser,
  type AppContext,
} from '../context.js';
import { audit } from '../db.js';

interface SystemMessageRow {
  id: number;
  sender_name: string;
  sender_id: string;
  title: string;
  body: string;
  target_type: string;
  created_at: string;
}

function messageView(row: SystemMessageRow, readAt?: string | null): Record<string, unknown> {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    senderName: row.sender_name,
    senderId: row.sender_id,
    targetType: row.target_type,
    createdAt: row.created_at,
    readAt: readAt ?? null,
  };
}

export function createSystemMessagesRouter(ctx: AppContext): Router {
  const router = Router();
  const userAuth = makeUserAuth(ctx);
  const adminAuth = makeAdminAuth(ctx);

  // -------------------------------------------------------------------------
  // User inbox
  // -------------------------------------------------------------------------
  router.get('/system-messages', userAuth, (req, res) => {
    const me = requireUser(res);
    const rawLimit = Number(req.query.limit || 100);
    const limit = Math.max(1, Math.min(200, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 100));
    const rows = ctx.db.prepare(`
      SELECT sm.*, mr.read_at
      FROM system_message_recipients mr
      JOIN system_messages sm ON sm.id = mr.message_id
      WHERE mr.user_id = ?
      ORDER BY sm.id DESC
      LIMIT ?
    `).all(me.id, limit) as unknown as Array<SystemMessageRow & { read_at: string | null }>;
    const unread = Number((ctx.db.prepare(
      'SELECT COUNT(*) AS n FROM system_message_recipients WHERE user_id = ? AND read_at IS NULL',
    ).get(me.id) as unknown as { n: number }).n);
    res.json({ messages: rows.map((row) => messageView(row, row.read_at)), unread });
  });

  router.post('/system-messages/:id/read', userAuth, (req, res) => {
    const me = requireUser(res);
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'invalid_id', message: '消息 ID 无效' });
      return;
    }
    const exists = ctx.db.prepare('SELECT 1 AS ok FROM system_message_recipients WHERE message_id = ? AND user_id = ?').get(id, me.id);
    if (!exists) {
      res.status(404).json({ error: 'not_found', message: '系统消息不存在' });
      return;
    }
    ctx.db.prepare('UPDATE system_message_recipients SET read_at = COALESCE(read_at, ?) WHERE message_id = ? AND user_id = ?')
      .run(nowIso(), id, me.id);
    res.json({ ok: true });
  });

  router.post('/system-messages/read-all', userAuth, (req, res) => {
    const me = requireUser(res);
    const info = ctx.db.prepare('UPDATE system_message_recipients SET read_at = ? WHERE user_id = ? AND read_at IS NULL')
      .run(nowIso(), me.id);
    res.json({ ok: true, marked: Number(info.changes || 0) });
  });

  // -------------------------------------------------------------------------
  // Admin send / history
  // -------------------------------------------------------------------------
  router.get('/admin/system-messages', adminAuth, (req, res) => {
    const rows = ctx.db.prepare(`
      SELECT sm.*,
        (SELECT COUNT(*) FROM system_message_recipients mr WHERE mr.message_id = sm.id) AS recipient_count,
        (SELECT COUNT(*) FROM system_message_recipients mr WHERE mr.message_id = sm.id AND mr.read_at IS NOT NULL) AS read_count
      FROM system_messages sm
      ORDER BY sm.id DESC
      LIMIT 200
    `).all() as unknown as Array<SystemMessageRow & { recipient_count: number; read_count: number }>;
    res.json({
      messages: rows.map((row) => ({
        ...messageView(row),
        recipientCount: Number(row.recipient_count || 0),
        readCount: Number(row.read_count || 0),
      })),
    });
  });

  router.post('/admin/system-messages', adminAuth, asyncHandler(async (req, res) => {
    const me = requireAdmin(res);
    const body = req.body || {};
    const target = readString(body.target ?? body.targetType, 16).toLowerCase() || 'all';
    if (target !== 'all' && target !== 'users') {
      res.status(400).json({ error: 'invalid_target', message: '发送对象只能是全体成员或指定成员' });
      return;
    }
    const title = readString(body.title, 100) || '系统消息';
    const content = readString(body.body, 4000);
    if (!content) {
      res.status(400).json({ error: 'empty_body', message: '消息内容不能为空' });
      return;
    }

    let recipients: Array<{ id: string }>;
    if (target === 'all') {
      recipients = ctx.db.prepare("SELECT id FROM users WHERE status = 'active' ORDER BY created_at").all() as unknown as Array<{ id: string }>;
    } else {
      const rawIds = Array.isArray(body.userIds) ? body.userIds : [];
      const ids: string[] = [...new Set<string>(rawIds.map((v: unknown) => readString(v, 16)).filter(Boolean))];
      if (ids.length === 0) {
        res.status(400).json({ error: 'no_recipients', message: '请至少选择一个接收成员' });
        return;
      }
      const placeholders = ids.map(() => '?').join(',');
      const found = ctx.db.prepare(`SELECT id FROM users WHERE id IN (${placeholders}) AND status = 'active'`).all(...ids) as unknown as Array<{ id: string }>;
      if (found.length !== ids.length) {
        res.status(400).json({ error: 'invalid_recipient', message: '指定的成员不存在或已被封禁' });
        return;
      }
      recipients = found;
    }

    const now = nowIso();
    let messageId = 0;
    try {
      ctx.db.exec('BEGIN');
      const info = ctx.db.prepare(
        'INSERT INTO system_messages(sender_name, sender_id, title, body, target_type, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(me.username, me.id, title, content, target, now);
      messageId = Number(info.lastInsertRowid);
      const insertRecipient = ctx.db.prepare('INSERT INTO system_message_recipients(message_id, user_id, read_at) VALUES (?, ?, NULL)');
      for (const recipient of recipients) insertRecipient.run(messageId, recipient.id);
      ctx.db.exec('COMMIT');
    } catch (err) {
      try { ctx.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }

    const row = ctx.db.prepare('SELECT * FROM system_messages WHERE id = ?').get(messageId) as unknown as SystemMessageRow;
    const view = { ...messageView(row), recipientCount: recipients.length, readCount: 0 };
    for (const recipient of recipients) {
      ctx.hub.notifyUser(recipient.id, { type: 'system.message', message: view });
    }
    audit(ctx.db, 'admin', me.username, 'admin.system_message.send', {
      id: messageId, targetType: target, recipientCount: recipients.length, title,
    }, getClientIp(req));
    res.status(201).json({ message: view });
  }));

  return router;
}

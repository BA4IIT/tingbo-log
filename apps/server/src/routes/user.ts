import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { CHAT_STICKER_IDS, findSticker } from '@tingbo/core';
import {
  getClientIp, isFriends, makeUserAuth, normalizePair, nowIso, publicUser, readString,
  requireUser, type AppContext, type UserRow,
} from '../context.js';

interface FriendRequestRow {
  id: number;
  from_id: string;
  to_id: string;
  status: string;
  created_at: string;
  responded_at: string | null;
}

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

interface ChatAttachmentRow {
  id: string;
  owner_id: string;
  message_id: number | null;
  kind: 'file' | 'image';
  file_name: string;
  mime: string;
  size: number;
  stored_name: string;
  created_at: string;
}

function parseAttachment(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function attachmentSummary(attachment: Record<string, unknown> | null): string {
  if (!attachment) return '';
  if (attachment.kind === 'sticker') return `[表情] ${String(attachment.label || attachment.stickerId || '')}`.trim();
  if (attachment.kind === 'image') return '[图片]';
  return `[文件] ${String(attachment.name || '')}`.trim();
}

function messageView(row: MessageRow): Record<string, unknown> {
  return {
    id: row.id,
    clientId: row.client_id,
    fromId: row.from_id,
    toId: row.to_id,
    body: row.body,
    attachment: parseAttachment(row.attachment_json),
    createdAt: row.created_at,
    readAt: row.read_at,
  };
}

function lookupUser(ctx: AppContext, id: string): UserRow | undefined {
  return ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as UserRow | undefined;
}

function friendIds(ctx: AppContext, userId: string): string[] {
  const rows = ctx.db.prepare('SELECT user_a, user_b FROM friendships WHERE user_a = ? OR user_b = ?').all(userId, userId) as unknown as Array<{ user_a: string; user_b: string }>;
  return rows.map((r) => (r.user_a === userId ? r.user_b : r.user_a));
}

function pendingBetween(ctx: AppContext, me: string, other: string): FriendRequestRow | undefined {
  return ctx.db.prepare("SELECT * FROM friend_requests WHERE status = 'pending' AND ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)) ORDER BY id DESC LIMIT 1")
    .get(me, other, other, me) as unknown as FriendRequestRow | undefined;
}

function lastMessageBetween(ctx: AppContext, a: string, b: string): MessageRow | undefined {
  return ctx.db.prepare('SELECT * FROM messages WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?) ORDER BY id DESC LIMIT 1')
    .get(a, b, b, a) as unknown as MessageRow | undefined;
}

function unreadFrom(ctx: AppContext, me: string, friendId: string): number {
  const row = ctx.db.prepare('SELECT COUNT(*) AS n FROM messages WHERE to_id = ? AND from_id = ? AND read_at IS NULL').get(me, friendId) as unknown as { n: number };
  return Number(row.n);
}

function buildFriendsPayload(ctx: AppContext, me: UserRow): Record<string, unknown> {
  const ids = friendIds(ctx, me.id);
  const online = ctx.hub.onlineUserIds();
  const friends = ids
    .map((id) => lookupUser(ctx, id))
    .filter((u): u is UserRow => Boolean(u))
    .map((u) => {
      const last = lastMessageBetween(ctx, me.id, u.id);
      const lastAttachment = last ? parseAttachment(last.attachment_json) : null;
      const lastBody = last ? (last.body || attachmentSummary(lastAttachment)) : '';
      return {
        ...publicUser(u, online.has(u.id)),
        lastMessage: last ? {
          id: last.id, body: lastBody.slice(0, 120), createdAt: last.created_at, fromId: last.from_id,
          attachment: lastAttachment,
        } : null,
        lastMessageAt: last?.created_at || null,
        unread: unreadFrom(ctx, me.id, u.id),
      };
    })
    .sort((a, b) => String(b.lastMessageAt || '').localeCompare(String(a.lastMessageAt || '')) || String((a as any).displayName || '').localeCompare(String((b as any).displayName || '')));

  const incoming = (ctx.db.prepare("SELECT r.id AS request_id, r.created_at AS request_created_at, u.* FROM friend_requests r JOIN users u ON u.id = r.from_id WHERE r.to_id = ? AND r.status = 'pending' ORDER BY r.id DESC").all(me.id) as unknown as Array<any>).map((u) => ({
    requestId: Number(u.request_id),
    createdAt: u.request_created_at,
    user: publicUser(u as UserRow, online.has(u.id)),
  }));
  const outgoing = (ctx.db.prepare("SELECT r.id AS request_id, r.created_at AS request_created_at, u.* FROM friend_requests r JOIN users u ON u.id = r.to_id WHERE r.from_id = ? AND r.status = 'pending' ORDER BY r.id DESC").all(me.id) as unknown as Array<any>).map((u) => ({
    requestId: Number(u.request_id),
    createdAt: u.request_created_at,
    user: publicUser(u as UserRow, online.has(u.id)),
  }));
  return { friends, incoming, outgoing };
}

export function createUserRouter(ctx: AppContext): Router {
  const router = Router();
  const userAuth = makeUserAuth(ctx);
  const chatDir = path.join(ctx.config.uploadDir, 'chat');
  fs.mkdirSync(chatDir, { recursive: true });
  const IMAGE_MIME_BY_EXT = new Map<string, string>([
    ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.png', 'image/png'],
    ['.gif', 'image/gif'], ['.webp', 'image/webp'], ['.bmp', 'image/bmp'],
  ]);
  const chatUpload = multer({
    storage: multer.diskStorage({
      destination: chatDir,
      filename: (req, file, cb) => {
        const rawExt = path.extname(file.originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
        const ext = rawExt.length > 1 && rawExt.length <= 12 ? rawExt : '.bin';
        cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ext}`);
      },
    }),
    limits: { fileSize: 20 * 1024 * 1024, files: 1, fields: 20 },
  });
  const uploadChatFile = (req: Request, res: Response, next: NextFunction): void => {
    chatUpload.single('file')(req, res, (err: any) => {
      if (!err) { next(); return; }
      if (err?.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'file_too_large', message: '聊天文件不能超过 20 MB' });
        return;
      }
      res.status(400).json({ error: 'upload_failed', message: '文件上传失败，请重试' });
    });
  };
  const removeUpload = (filePath: string | undefined): void => {
    if (!filePath) return;
    try { fs.unlinkSync(filePath); } catch { /* already gone */ }
  };
  const cleanFileName = (raw: string): string => {
    const base = path.basename(raw || '').replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').trim();
    return (base || 'file').slice(0, 160);
  };

  // Guard only the user-facing prefixes so this router can be mounted at /api without
  // intercepting unrelated routes that are handled later.
  router.use(['/users', '/friends', '/chat'], userAuth);

  // -------------------------------------------------------------------------
  // Lookup by account ID (the only way to add friends)
  // -------------------------------------------------------------------------
  router.get('/users/lookup', (req, res) => {
    const me = requireUser(res);
    const id = String(req.query.id || '').trim();
    if (!/^\d{6,12}$/.test(id)) {
      res.status(400).json({ error: 'invalid_id', message: '请输入正确的账户 ID（数字）' });
      return;
    }
    if (id === me.id) {
      res.json({ user: { ...publicUser(me, true) }, isSelf: true, relationship: 'self' });
      return;
    }
    const user = lookupUser(ctx, id);
    if (!user) {
      res.status(404).json({ error: 'not_found', message: '未找到该 ID 对应的账户' });
      return;
    }
    const online = ctx.hub.isUserOnline(user.id);
    const [a, b] = normalizePair(me.id, user.id);
    const friend = Boolean(ctx.db.prepare('SELECT 1 AS ok FROM friendships WHERE user_a = ? AND user_b = ?').get(a, b));
    let relationship: 'friends' | 'incoming' | 'outgoing' | 'none' = 'none';
    let request: Record<string, unknown> | null = null;
    if (friend) relationship = 'friends';
    else {
      const pending = pendingBetween(ctx, me.id, user.id);
      if (pending) {
        relationship = pending.from_id === me.id ? 'outgoing' : 'incoming';
        request = { id: pending.id, createdAt: pending.created_at, fromId: pending.from_id, toId: pending.to_id, status: pending.status };
      }
    }
    res.json({
      user: {
        id: user.id,
        displayName: user.display_name || user.username,
        callsign: user.callsign || '',
        online,
        ...(user.status === 'banned' ? { unavailable: true } : {}),
      },
      isSelf: false,
      relationship,
      request,
    });
  });

  // -------------------------------------------------------------------------
  // Friends
  // -------------------------------------------------------------------------
  router.get('/friends', (req, res) => {
    res.json(buildFriendsPayload(ctx, requireUser(res)));
  });

  router.get('/chat/conversations', (req, res) => {
    res.json(buildFriendsPayload(ctx, requireUser(res)));
  });

  router.post('/friends/request', (req, res) => {
    const me = requireUser(res);
    const userId = readString(req.body?.userId, 16);
    if (!/^\d{6,12}$/.test(userId)) {
      res.status(400).json({ error: 'invalid_id', message: '请通过账户 ID 添加好友' });
      return;
    }
    if (userId === me.id) {
      res.status(400).json({ error: 'self', message: '不能添加自己为好友' });
      return;
    }
    const target = lookupUser(ctx, userId);
    if (!target) {
      res.status(404).json({ error: 'not_found', message: '未找到该 ID 对应的账户' });
      return;
    }
    if (target.status !== 'active') {
      res.status(400).json({ error: 'target_banned', message: '对方账户已被封禁，无法添加好友' });
      return;
    }
    if (isFriends(ctx, me.id, target.id)) {
      res.status(409).json({ error: 'already_friends', message: '你们已经是好友了' });
      return;
    }
    const pending = pendingBetween(ctx, me.id, target.id);
    if (pending) {
      if (pending.from_id === me.id) {
        res.json({ ok: true, alreadyPending: true, request: { id: pending.id, status: pending.status, toId: pending.to_id } });
        return;
      }
      res.status(409).json({ error: 'incoming_request_exists', message: '对方已经向你发送了好友请求，请到“新的请求”中接受' });
      return;
    }
    // Reuse an old declined request row? Simply insert a new one; the partial unique
    // index only applies to pending requests.
    const info = ctx.db.prepare('INSERT INTO friend_requests(from_id, to_id, status, created_at) VALUES (?, ?, ?, ?)').run(me.id, target.id, 'pending', nowIso());
    const requestId = Number(info.lastInsertRowid);
    ctx.hub.notifyUser(target.id, {
      type: 'friend.request',
      request: { id: requestId, createdAt: nowIso(), fromId: me.id, toId: target.id, user: publicUser(me, true) },
    });
    res.json({ ok: true, alreadyPending: false, request: { id: requestId, status: 'pending', toId: target.id } });
  });

  router.post('/friends/requests/:id/respond', (req, res) => {
    const me = requireUser(res);
    const requestId = Number(req.params.id);
    const action = String(req.body?.action || '').toLowerCase();
    if (!Number.isInteger(requestId) || !['accept', 'decline'].includes(action)) {
      res.status(400).json({ error: 'invalid_request', message: '参数无效' });
      return;
    }
    const request = ctx.db.prepare('SELECT * FROM friend_requests WHERE id = ?').get(requestId) as unknown as FriendRequestRow | undefined;
    if (!request || request.to_id !== me.id) {
      res.status(404).json({ error: 'not_found', message: '好友请求不存在' });
      return;
    }
    if (request.status !== 'pending') {
      res.status(409).json({ error: 'not_pending', message: '该请求已处理' });
      return;
    }
    const requester = lookupUser(ctx, request.from_id);
    if (!requester) {
      res.status(404).json({ error: 'not_found', message: '发起请求的账户不存在' });
      return;
    }
    if (action === 'decline') {
      ctx.db.prepare("UPDATE friend_requests SET status = 'declined', responded_at = ? WHERE id = ?").run(nowIso(), requestId);
      ctx.hub.notifyUser(requester.id, { type: 'friend.declined', userId: me.id });
      res.json({ ok: true, status: 'declined' });
      return;
    }
    if (requester.status !== 'active') {
      res.status(400).json({ error: 'target_banned', message: '发起请求的账户已被封禁' });
      return;
    }
    if (isFriends(ctx, me.id, requester.id)) {
      ctx.db.prepare("UPDATE friend_requests SET status = 'accepted', responded_at = ? WHERE id = ?").run(nowIso(), requestId);
      res.json({ ok: true, status: 'accepted', alreadyFriends: true });
      return;
    }
    const [a, b] = normalizePair(me.id, requester.id);
    ctx.db.prepare('INSERT OR IGNORE INTO friendships(user_a, user_b, created_at) VALUES (?, ?, ?)').run(a, b, nowIso());
    ctx.db.prepare("UPDATE friend_requests SET status = 'accepted', responded_at = ? WHERE id = ?").run(nowIso(), requestId);
    ctx.hub.notifyUser(requester.id, { type: 'friend.accepted', friend: { ...publicUser(me, true) } });
    ctx.hub.notifyUser(me.id, { type: 'friend.accepted', friend: { ...publicUser(requester, true) } });
    res.json({ ok: true, status: 'accepted', friend: { ...publicUser(requester, true) } });
  });

  router.delete('/friends/:userId', (req, res) => {
    const me = requireUser(res);
    const otherId = String(req.params.userId || '');
    if (!isFriends(ctx, me.id, otherId)) {
      res.status(404).json({ error: 'not_friends', message: '对方不是你的好友' });
      return;
    }
    const [a, b] = normalizePair(me.id, otherId);
    ctx.db.prepare('DELETE FROM friendships WHERE user_a = ? AND user_b = ?').run(a, b);
    ctx.hub.notifyUser(otherId, { type: 'friend.removed', userId: me.id });
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Chat (friends only)
  // -------------------------------------------------------------------------
  router.get('/chat/messages', (req, res) => {
    const me = requireUser(res);
    const friendId = String(req.query.friendId || '').trim();
    if (!friendId) {
      res.status(400).json({ error: 'invalid_request', message: '缺少 friendId' });
      return;
    }
    if (!isFriends(ctx, me.id, friendId)) {
      res.status(403).json({ error: 'not_friends', message: '只能与好友聊天' });
      return;
    }
    const friend = lookupUser(ctx, friendId);
    if (!friend) {
      res.status(404).json({ error: 'not_found', message: '好友账户不存在' });
      return;
    }
    const limitRaw = Number(req.query.limit || 100);
    const limit = Math.max(1, Math.min(300, Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 100));
    const before = Number(req.query.before || 0);
    // Opening the conversation marks all incoming messages from this friend as read.
    ctx.db.prepare('UPDATE messages SET read_at = ? WHERE to_id = ? AND from_id = ? AND read_at IS NULL').run(nowIso(), me.id, friendId);
    const rows = (Number.isFinite(before) && before > 0
      ? ctx.db.prepare('SELECT * FROM messages WHERE ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)) AND id < ? ORDER BY id DESC LIMIT ?').all(me.id, friendId, friendId, me.id, before, limit)
      : ctx.db.prepare('SELECT * FROM messages WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?) ORDER BY id DESC LIMIT ?').all(me.id, friendId, friendId, me.id, limit)) as unknown as MessageRow[];
    rows.reverse();
    res.json({
      messages: rows.map(messageView),
      friend: { ...publicUser(friend, ctx.hub.isUserOnline(friend.id)) },
    });
  });

  router.post('/chat/messages', (req, res) => {
    const me = requireUser(res);
    const toId = readString(req.body?.toId, 16);
    const rawBody = typeof req.body?.body === 'string' ? req.body.body.replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim() : '';
    const clientId = readString(req.body?.clientId, 80) || null;
    const stickerId = readString(req.body?.stickerId, 40);
    const sticker = stickerId ? findSticker(stickerId) : undefined;
    if (stickerId && (!sticker || !CHAT_STICKER_IDS.includes(sticker.id))) {
      res.status(400).json({ error: 'invalid_sticker', message: '表情包不存在' });
      return;
    }
    if (!toId) {
      res.status(400).json({ error: 'invalid_request', message: '缺少接收方' });
      return;
    }
    if (!rawBody && !sticker) {
      res.status(400).json({ error: 'empty_message', message: '消息不能为空' });
      return;
    }
    if (rawBody.length > 2000) {
      res.status(400).json({ error: 'message_too_long', message: '消息不能超过 2000 个字符' });
      return;
    }
    if (!isFriends(ctx, me.id, toId)) {
      res.status(403).json({ error: 'not_friends', message: '只能给好友发送消息' });
      return;
    }
    const target = lookupUser(ctx, toId);
    if (!target) {
      res.status(404).json({ error: 'not_found', message: '接收方不存在' });
      return;
    }
    if (target.status !== 'active') {
      res.status(400).json({ error: 'target_banned', message: '对方账户已被封禁，无法发送消息' });
      return;
    }
    if (clientId) {
      const existing = ctx.db.prepare('SELECT * FROM messages WHERE from_id = ? AND client_id = ?').get(me.id, clientId) as unknown as MessageRow | undefined;
      if (existing) {
        res.json({ ok: true, duplicate: true, message: messageView(existing) });
        return;
      }
    }
    if (rawBody) {
      const scan = ctx.security.scanText(
        { id: me.id, username: me.username, callsign: me.callsign }, rawBody, 'chat',
        { ip: getClientIp(req), userAgent: String(req.headers['user-agent'] || '') },
      );
      if (scan.blocked || scan.banned) {
        res.status(403).json({ error: 'account_banned', message: scan.message || '消息触发违规关键词，账户已被封禁', banned: true });
        return;
      }
    }
    const attachmentJson = sticker
      ? JSON.stringify({ kind: 'sticker', id: sticker.id, stickerId: sticker.id, label: sticker.label, name: sticker.label })
      : null;
    const info = ctx.db.prepare('INSERT INTO messages(from_id, to_id, body, client_id, attachment_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(me.id, toId, rawBody, clientId, attachmentJson, nowIso());
    const row = ctx.db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(info.lastInsertRowid)) as unknown as MessageRow;
    const view = messageView(row);
    ctx.hub.notifyUser(toId, { type: 'message', message: view });
    ctx.hub.notifyUser(me.id, { type: 'message', message: view });
    ctx.hub.notifyAdmins({
      type: 'chat.message',
      message: view,
      fromUser: { ...publicUser(me, true) },
      toUser: { ...publicUser(target, ctx.hub.isUserOnline(target.id)) },
    });
    res.json({ ok: true, message: view });
    return;
  });

  // Multipart file/image message. The 20 MB upload is stored under uploads/chat and
  // access to the download endpoint is limited to the sender and the recipient.
  router.post('/chat/messages/attachment', uploadChatFile, (req, res) => {
    const me = requireUser(res);
    const uploaded = req.file;
    const cleanup = () => removeUpload(uploaded?.path);
    if (!uploaded) {
      res.status(400).json({ error: 'missing_file', message: '请选择要发送的文件或图片' });
      return;
    }
    const toId = readString(req.body?.toId, 16);
    const clientId = readString(req.body?.clientId, 80) || null;
    const rawBody = typeof req.body?.body === 'string' ? req.body.body.replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim() : '';
    if (rawBody.length > 2000) {
      cleanup();
      res.status(400).json({ error: 'message_too_long', message: '附言不能超过 2000 个字符' });
      return;
    }
    if (!toId) {
      cleanup();
      res.status(400).json({ error: 'invalid_request', message: '缺少接收方' });
      return;
    }
    if (!isFriends(ctx, me.id, toId)) {
      cleanup();
      res.status(403).json({ error: 'not_friends', message: '只能给好友发送文件或图片' });
      return;
    }
    const target = lookupUser(ctx, toId);
    if (!target) {
      cleanup();
      res.status(404).json({ error: 'not_found', message: '接收方不存在' });
      return;
    }
    if (target.status !== 'active') {
      cleanup();
      res.status(400).json({ error: 'target_banned', message: '对方账户已被封禁，无法发送消息' });
      return;
    }
    if (clientId) {
      const existing = ctx.db.prepare('SELECT * FROM messages WHERE from_id = ? AND client_id = ?').get(me.id, clientId) as unknown as MessageRow | undefined;
      if (existing) {
        cleanup();
        res.json({ ok: true, duplicate: true, message: messageView(existing) });
        return;
      }
    }

    const requestedKind = readString(req.body?.kind, 12).toLowerCase();
    const ext = path.extname(uploaded.originalname || '').toLowerCase();
    const expectedImageMime = IMAGE_MIME_BY_EXT.get(ext);
    const acceptedImage = Boolean(expectedImageMime) && (
      !uploaded.mimetype || uploaded.mimetype === expectedImageMime ||
      (expectedImageMime === 'image/jpeg' && uploaded.mimetype === 'image/jpg')
    );
    let kind: 'file' | 'image';
    if (requestedKind === 'image') {
      if (!acceptedImage) {
        cleanup();
        res.status(400).json({ error: 'unsupported_image', message: '图片仅支持 JPG、PNG、GIF、WebP、BMP' });
        return;
      }
      kind = 'image';
    } else if (requestedKind === 'file') {
      kind = 'file';
    } else {
      kind = acceptedImage ? 'image' : 'file';
    }
    if (kind === 'file' && !uploaded.size) {
      cleanup();
      res.status(400).json({ error: 'empty_file', message: '不能发送空文件' });
      return;
    }
    const attachmentId = `att_${crypto.randomBytes(12).toString('hex')}`;
    const fileName = cleanFileName(uploaded.originalname || 'file');
    const scanValue = [rawBody, fileName].filter(Boolean).join('\n');
    if (scanValue) {
      const scan = ctx.security.scanText(
        { id: me.id, username: me.username, callsign: me.callsign }, scanValue, 'chat_attachment',
        { ip: getClientIp(req), userAgent: String(req.headers['user-agent'] || '') },
      );
      if (scan.blocked || scan.banned) {
        cleanup();
        res.status(403).json({ error: 'account_banned', message: scan.message || '附件内容触发违规关键词，账户已被封禁', banned: true });
        return;
      }
    }
    const mime = kind === 'image' ? expectedImageMime! : (uploaded.mimetype || 'application/octet-stream');
    const attachment = { kind, id: attachmentId, name: fileName, size: uploaded.size, mime };
    const attachmentJson = JSON.stringify(attachment);
    const now = nowIso();
    let messageId = 0;
    try {
      ctx.db.exec('BEGIN');
      const info = ctx.db.prepare('INSERT INTO messages(from_id, to_id, body, client_id, attachment_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(me.id, toId, rawBody, clientId, attachmentJson, now);
      messageId = Number(info.lastInsertRowid);
      ctx.db.prepare(`
        INSERT INTO chat_attachments(id, owner_id, message_id, kind, file_name, mime, size, stored_name, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(attachmentId, me.id, messageId, kind, fileName, mime, uploaded.size, path.basename(uploaded.filename), now);
      ctx.db.exec('COMMIT');
    } catch (err) {
      try { ctx.db.exec('ROLLBACK'); } catch { /* ignore */ }
      cleanup();
      throw err;
    }
    const row = ctx.db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId) as unknown as MessageRow;
    const view = messageView(row);
    ctx.hub.notifyUser(toId, { type: 'message', message: view });
    ctx.hub.notifyUser(me.id, { type: 'message', message: view });
    ctx.hub.notifyAdmins({
      type: 'chat.message',
      message: view,
      fromUser: { ...publicUser(me, true) },
      toUser: { ...publicUser(target, ctx.hub.isUserOnline(target.id)) },
    });
    res.status(201).json({ ok: true, message: view });
  });

  router.get('/chat/attachments/:id', (req, res) => {
    const me = requireUser(res);
    const id = String(req.params.id || '');
    const attachment = ctx.db.prepare('SELECT * FROM chat_attachments WHERE id = ?').get(id) as unknown as ChatAttachmentRow | undefined;
    if (!attachment || !attachment.message_id) {
      res.status(404).json({ error: 'not_found', message: '文件不存在' });
      return;
    }
    const message = ctx.db.prepare('SELECT * FROM messages WHERE id = ?').get(attachment.message_id) as unknown as MessageRow | undefined;
    if (!message) {
      res.status(404).json({ error: 'not_found', message: '文件不存在' });
      return;
    }
    if (message.from_id !== me.id && message.to_id !== me.id) {
      res.status(403).json({ error: 'forbidden', message: '无权访问该文件' });
      return;
    }
    const filePath = path.join(chatDir, path.basename(attachment.stored_name));
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'not_found', message: '文件已被清理' });
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (attachment.kind === 'image') {
      res.setHeader('Content-Type', attachment.mime);
      res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(attachment.file_name)}`);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.sendFile(filePath);
    } else {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.download(filePath, attachment.file_name);
    }
  });

  router.post('/chat/read', (req, res) => {
    const me = requireUser(res);
    const friendId = readString(req.body?.friendId, 16);
    if (!friendId || !isFriends(ctx, me.id, friendId)) {
      res.status(403).json({ error: 'not_friends', message: '只能与好友聊天' });
      return;
    }
    const info = ctx.db.prepare('UPDATE messages SET read_at = ? WHERE to_id = ? AND from_id = ? AND read_at IS NULL').run(nowIso(), me.id, friendId);
    res.json({ ok: true, marked: Number(info.changes || 0) });
  });

  return router;
}

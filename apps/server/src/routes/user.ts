import { Router } from 'express';
import {
  isFriends, makeUserAuth, normalizePair, nowIso, publicUser, readString,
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
  created_at: string;
  read_at: string | null;
}

function messageView(row: MessageRow): Record<string, unknown> {
  return {
    id: row.id,
    clientId: row.client_id,
    fromId: row.from_id,
    toId: row.to_id,
    body: row.body,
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
      return {
        ...publicUser(u, online.has(u.id)),
        lastMessage: last ? { id: last.id, body: last.body.slice(0, 120), createdAt: last.created_at, fromId: last.from_id } : null,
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
    if (!toId) {
      res.status(400).json({ error: 'invalid_request', message: '缺少接收方' });
      return;
    }
    if (!rawBody) {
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
    const info = ctx.db.prepare('INSERT INTO messages(from_id, to_id, body, client_id, created_at) VALUES (?, ?, ?, ?, ?)').run(me.id, toId, rawBody, clientId, nowIso());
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

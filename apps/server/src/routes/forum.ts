import { Router } from 'express';
import {
  getClientIp, makeAdminAuth, makeUserAuth, nowIso, readString, requireAdmin, requireUser,
  type AppContext, type UserRow,
} from '../context.js';
import { audit } from '../db.js';

interface ForumThreadRow {
  id: number;
  author_id: string;
  title: string;
  body: string;
  created_at: string;
  updated_at: string;
  reply_count: number;
  last_reply_at: string | null;
}

interface ForumPostRow {
  id: number;
  thread_id: number;
  author_id: string;
  body: string;
  created_at: string;
  updated_at: string;
}

interface ForumAuthor {
  id: string;
  username: string;
  displayName: string;
  callsign: string;
  role: string;
}

function authorView(row: any): ForumAuthor {
  return {
    id: row.id,
    username: row.username || '',
    displayName: row.display_name || row.username || '已删除账户',
    callsign: row.callsign || '',
    role: row.role || 'member',
  };
}

function loadAuthor(ctx: AppContext, id: string): ForumAuthor {
  const row = ctx.db.prepare('SELECT id, username, display_name, callsign, role FROM users WHERE id = ?').get(id) as unknown as any;
  if (!row) return { id, username: '', displayName: '已删除账户', callsign: '', role: 'member' };
  return authorView(row);
}

function loadThread(ctx: AppContext, id: number): (ForumThreadRow & { author: ForumAuthor }) | null {
  const row = ctx.db.prepare('SELECT * FROM forum_threads WHERE id = ?').get(id) as unknown as ForumThreadRow | undefined;
  if (!row) return null;
  return { ...row, author: loadAuthor(ctx, row.author_id) };
}

function threadView(ctx: AppContext, row: ForumThreadRow & { author?: ForumAuthor }): Record<string, unknown> {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    author: row.author || loadAuthor(ctx, row.author_id),
    replyCount: Number(row.reply_count || 0),
    lastReplyAt: row.last_reply_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function postView(ctx: AppContext, row: ForumPostRow): Record<string, unknown> {
  return {
    id: row.id,
    threadId: row.thread_id,
    body: row.body,
    author: loadAuthor(ctx, row.author_id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function scanContent(
  ctx: AppContext,
  me: UserRow,
  req: any,
  text: string,
  source: 'forum',
): { blocked: boolean; banned: boolean; message: string } {
  const scan = ctx.security.scanText(
    { id: me.id, username: me.username, callsign: me.callsign }, text, source,
    { ip: getClientIp(req), userAgent: String(req.headers['user-agent'] || '') },
  );
  return { blocked: scan.blocked || scan.banned, banned: scan.banned, message: scan.message };
}

export function createForumRouter(ctx: AppContext): Router {
  const router = Router();
  const userAuth = makeUserAuth(ctx);
  const adminAuth = makeAdminAuth(ctx);
  router.use('/forum', userAuth);

  router.get('/forum/threads', (req, res) => {
    const limitRaw = Number(req.query.limit || 100);
    const limit = Math.max(1, Math.min(200, Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 100));
    const rows = ctx.db.prepare(`
      SELECT t.*, u.username AS author_username, u.display_name AS author_display_name,
        u.callsign AS author_callsign, u.role AS author_role
      FROM forum_threads t
      LEFT JOIN users u ON u.id = t.author_id
      ORDER BY COALESCE(t.last_reply_at, t.created_at) DESC, t.id DESC
      LIMIT ?
    `).all(limit) as unknown as Array<any>;
    res.json({
      threads: rows.map((row) => ({
        id: row.id, title: row.title, body: row.body,
        author: {
          id: row.author_id, username: row.author_username || '', displayName: row.author_display_name || row.author_username || '已删除账户',
          callsign: row.author_callsign || '', role: row.author_role || 'member',
        },
        replyCount: Number(row.reply_count || 0), lastReplyAt: row.last_reply_at,
        createdAt: row.created_at, updatedAt: row.updated_at,
      })),
    });
  });

  router.post('/forum/threads', (req, res) => {
    const me = requireUser(res);
    const title = readString(req.body?.title, 120).replace(/\s+/g, ' ');
    const body = typeof req.body?.body === 'string' ? req.body.body.replace(/\r\n/g, '\n').trim() : '';
    if (title.length < 2) { res.status(400).json({ error: 'invalid_title', message: '帖子标题至少 2 个字符' }); return; }
    if (!body) { res.status(400).json({ error: 'empty_body', message: '帖子内容不能为空' }); return; }
    if (body.length > 10000) { res.status(400).json({ error: 'body_too_long', message: '帖子内容不能超过 10000 个字符' }); return; }
    const scan = scanContent(ctx, me, req, `${title}\n${body}`, 'forum');
    if (scan.blocked) {
      res.status(403).json({ error: 'account_banned', message: scan.message || '内容触发违规关键词，账户已被封禁', banned: true });
      return;
    }
    const now = nowIso();
    const info = ctx.db.prepare('INSERT INTO forum_threads(author_id, title, body, created_at, updated_at, reply_count, last_reply_at) VALUES (?, ?, ?, ?, ?, 0, NULL)')
      .run(me.id, title, body, now, now);
    const id = Number(info.lastInsertRowid);
    const row = loadThread(ctx, id);
    audit(ctx.db, 'user', me.id, 'user.forum.thread.create', { id, title }, getClientIp(req));
    res.status(201).json({ thread: row ? threadView(ctx, row) : null });
  });

  router.get('/forum/threads/:id', (req, res) => {
    const id = Number(req.params.id);
    const thread = loadThread(ctx, id);
    if (!thread) { res.status(404).json({ error: 'not_found', message: '帖子不存在' }); return; }
    const posts = ctx.db.prepare('SELECT * FROM forum_posts WHERE thread_id = ? ORDER BY id ASC').all(id) as unknown as ForumPostRow[];
    res.json({ thread: threadView(ctx, thread), posts: posts.map((p) => postView(ctx, p)) });
  });

  router.post('/forum/threads/:id/replies', (req, res) => {
    const me = requireUser(res);
    const thread = loadThread(ctx, Number(req.params.id));
    if (!thread) { res.status(404).json({ error: 'not_found', message: '帖子不存在' }); return; }
    const body = typeof req.body?.body === 'string' ? req.body.body.replace(/\r\n/g, '\n').trim() : '';
    if (!body) { res.status(400).json({ error: 'empty_body', message: '回复内容不能为空' }); return; }
    if (body.length > 5000) { res.status(400).json({ error: 'body_too_long', message: '回复不能超过 5000 个字符' }); return; }
    const scan = scanContent(ctx, me, req, body, 'forum');
    if (scan.blocked) {
      res.status(403).json({ error: 'account_banned', message: scan.message || '内容触发违规关键词，账户已被封禁', banned: true });
      return;
    }
    const now = nowIso();
    const info = ctx.db.prepare('INSERT INTO forum_posts(thread_id, author_id, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(thread.id, me.id, body, now, now);
    ctx.db.prepare('UPDATE forum_threads SET reply_count = reply_count + 1, last_reply_at = ?, updated_at = ? WHERE id = ?').run(now, now, thread.id);
    const post = ctx.db.prepare('SELECT * FROM forum_posts WHERE id = ?').get(Number(info.lastInsertRowid)) as unknown as ForumPostRow;
    audit(ctx.db, 'user', me.id, 'user.forum.reply.create', { threadId: thread.id, postId: post.id }, getClientIp(req));
    res.status(201).json({ post: postView(ctx, post) });
  });

  router.delete('/forum/threads/:id', (req, res) => {
    const me = requireUser(res);
    const thread = loadThread(ctx, Number(req.params.id));
    if (!thread) { res.status(404).json({ error: 'not_found', message: '帖子不存在' }); return; }
    if (thread.author_id !== me.id && me.role !== 'admin') {
      res.status(403).json({ error: 'forbidden', message: '只能删除自己发布的帖子' });
      return;
    }
    ctx.db.prepare('DELETE FROM forum_posts WHERE thread_id = ?').run(thread.id);
    ctx.db.prepare('DELETE FROM forum_threads WHERE id = ?').run(thread.id);
    audit(ctx.db, 'user', me.id, 'user.forum.thread.delete', { id: thread.id, title: thread.title }, getClientIp(req));
    res.json({ ok: true });
  });

  router.delete('/forum/posts/:id', (req, res) => {
    const me = requireUser(res);
    const post = ctx.db.prepare('SELECT * FROM forum_posts WHERE id = ?').get(Number(req.params.id)) as unknown as ForumPostRow | undefined;
    if (!post) { res.status(404).json({ error: 'not_found', message: '回复不存在' }); return; }
    const thread = loadThread(ctx, post.thread_id);
    if (post.author_id !== me.id && me.role !== 'admin' && thread?.author_id !== me.id) {
      res.status(403).json({ error: 'forbidden', message: '只能删除自己的回复' });
      return;
    }
    ctx.db.prepare('DELETE FROM forum_posts WHERE id = ?').run(post.id);
    ctx.db.prepare('UPDATE forum_threads SET reply_count = CASE WHEN reply_count > 0 THEN reply_count - 1 ELSE 0 END, updated_at = ? WHERE id = ?').run(nowIso(), post.thread_id);
    audit(ctx.db, 'user', me.id, 'user.forum.reply.delete', { id: post.id, threadId: post.thread_id }, getClientIp(req));
    res.json({ ok: true });
  });

  // Lightweight moderation endpoints for the admin console (used by its security centre).
  router.get('/admin/forum/threads', adminAuth, (req, res) => {
    const rows = ctx.db.prepare(`
      SELECT t.*, u.username AS author_username, u.display_name AS author_display_name,
        u.callsign AS author_callsign, u.role AS author_role
      FROM forum_threads t LEFT JOIN users u ON u.id = t.author_id
      ORDER BY t.id DESC LIMIT 500
    `).all() as unknown as Array<any>;
    res.json({
      threads: rows.map((row) => ({
        id: row.id, title: row.title,
        author: { id: row.author_id, username: row.author_username || '', displayName: row.author_display_name || row.author_username || '已删除账户', callsign: row.author_callsign || '', role: row.author_role || 'member' },
        replyCount: Number(row.reply_count || 0), createdAt: row.created_at, lastReplyAt: row.last_reply_at,
      })),
    });
  });

  router.delete('/admin/forum/threads/:id', adminAuth, (req, res) => {
    const id = Number(req.params.id);
    const row = ctx.db.prepare('SELECT * FROM forum_threads WHERE id = ?').get(id) as unknown as ForumThreadRow | undefined;
    if (!row) { res.status(404).json({ error: 'not_found', message: '帖子不存在' }); return; }
    ctx.db.prepare('DELETE FROM forum_posts WHERE thread_id = ?').run(id);
    ctx.db.prepare('DELETE FROM forum_threads WHERE id = ?').run(id);
    audit(ctx.db, 'admin', requireAdmin(res).username, 'admin.forum.thread.delete', { id, title: row.title }, getClientIp(req));
    res.json({ ok: true });
  });

  router.delete('/admin/forum/posts/:id', adminAuth, (req, res) => {
    const id = Number(req.params.id);
    const row = ctx.db.prepare('SELECT * FROM forum_posts WHERE id = ?').get(id) as unknown as ForumPostRow | undefined;
    if (!row) { res.status(404).json({ error: 'not_found', message: '回复不存在' }); return; }
    ctx.db.prepare('DELETE FROM forum_posts WHERE id = ?').run(id);
    ctx.db.prepare('UPDATE forum_threads SET reply_count = CASE WHEN reply_count > 0 THEN reply_count - 1 ELSE 0 END, updated_at = ? WHERE id = ?').run(nowIso(), row.thread_id);
    audit(ctx.db, 'admin', requireAdmin(res).username, 'admin.forum.reply.delete', { id, threadId: row.thread_id }, getClientIp(req));
    res.json({ ok: true });
  });

  return router;
}

import { Router } from 'express';
import {
  ADMIN_SESSION_TTL_MS, USER_SESSION_TTL_MS, asyncHandler, createSession, deleteSessionByToken, getClientIp,
  makeAdminAuth, makeUserAuth, parseBearer, publicUser, readString, requireAdmin, requireUser, type AdminRow,
  type AppContext, type UserRow,
} from '../context.js';
import { audit, getSettings } from '../db.js';
import { hashPassword, isStrongEnoughPassword, verifyPassword } from '../security.js';

export function createAuthRouter(ctx: AppContext): Router {
  const router = Router();
  const userAuth = makeUserAuth(ctx);
  const adminAuth = makeAdminAuth(ctx);

  // -------------------------------------------------------------------------
  // User login
  // -------------------------------------------------------------------------
  router.post('/auth/login', asyncHandler(async (req, res) => {
    const body = req.body || {};
    const username = readString(body.username, 64);
    const password = typeof body.password === 'string' ? body.password : '';
    const ip = getClientIp(req);
    const limiterKey = `user:${ip}:${username.toLowerCase()}`;
    const retry = ctx.limiter.check(limiterKey);
    if (retry > 0) {
      res.setHeader('Retry-After', String(retry));
      res.status(429).json({ error: 'too_many_attempts', message: `尝试次数过多，请在 ${Math.ceil(retry / 60)} 分钟后重试` });
      return;
    }
    if (!ctx.captchaService.verify(String(body.captchaId || ''), String(body.captchaAnswer || ''))) {
      ctx.limiter.fail(limiterKey);
      res.status(400).json({ error: 'captcha_invalid', message: '验证码错误或已过期，请刷新验证码' });
      return;
    }
    if (!username || !password) {
      ctx.limiter.fail(limiterKey);
      res.status(400).json({ error: 'invalid_request', message: '请输入用户名和密码' });
      return;
    }
    if (getSettings(ctx.db).maintenance) {
      res.status(503).json({ error: 'maintenance', message: '系统正在维护，暂时无法登录，请稍后再试' });
      return;
    }
    const user = ctx.db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(username) as unknown as UserRow | undefined;
    const ok = user ? verifyPassword(password, user.password_hash) : false;
    if (!user || !ok) {
      ctx.limiter.fail(limiterKey);
      res.status(401).json({ error: 'invalid_credentials', message: '用户名或密码错误' });
      return;
    }
    ctx.limiter.reset(limiterKey);
    if (user.status !== 'active') {
      res.status(403).json({ error: 'account_banned', message: user.banned_reason ? `账户已被封禁：${user.banned_reason}` : '账户已被封禁，请联系管理员', appeal: true });
      return;
    }
    const securityResult = await ctx.security.evaluateLogin(
      { id: user.id, username: user.username, callsign: user.callsign },
      ip,
      String(req.headers['user-agent'] || ''),
    );
    if (securityResult.banned) {
      res.status(403).json({ error: 'account_banned', message: securityResult.message || '账户已被安全系统封禁', appeal: true });
      return;
    }
    const session = createSession(ctx, 'user', user.id, USER_SESSION_TTL_MS, req);
    const now = new Date().toISOString();
    ctx.db.prepare('UPDATE users SET last_login_at = ?, last_login_ip = ?, login_count = login_count + 1 WHERE id = ?').run(now, ip, user.id);
    const settings = getSettings(ctx.db);
    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: publicUser({ ...user, last_login_at: now }),
      features: settings.features,
      announcement: settings.announcement,
      maintenance: settings.maintenance,
    });
  }));

  router.post('/auth/logout', (req, res) => {
    const token = parseBearer(req);
    if (token) deleteSessionByToken(ctx, token);
    res.json({ ok: true });
  });

  router.get('/me', userAuth, (req, res) => {
    const user = requireUser(res);
    const settings = getSettings(ctx.db);
    res.json({ user: publicUser(user), features: settings.features, announcement: settings.announcement, maintenance: settings.maintenance });
  });

  router.get('/features', userAuth, (req, res) => {
    res.json(getSettings(ctx.db));
  });

  router.post('/me/password', userAuth, (req, res) => {
    const user = requireUser(res);
    const current = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const next = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    if (!verifyPassword(current, user.password_hash)) {
      res.status(400).json({ error: 'invalid_password', message: '当前密码不正确' });
      return;
    }
    if (!isStrongEnoughPassword(next)) {
      res.status(400).json({ error: 'weak_password', message: '新密码长度需为 8–128 位' });
      return;
    }
    ctx.db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(hashPassword(next), new Date().toISOString(), user.id);
    // Keep the current session, revoke all other sessions including any normal-admin console sessions.
    const currentHash = res.locals.session.token_hash;
    ctx.db.prepare("DELETE FROM sessions WHERE kind IN ('user', 'subadmin') AND subject_id = ? AND token_hash != ?").run(user.id, currentHash);
    audit(ctx.db, 'user', user.id, 'user.password.change', null, getClientIp(req));
    res.json({ ok: true, message: '密码已修改，其他设备上的登录已失效' });
  });

  // -------------------------------------------------------------------------
  // Admin login
  // -------------------------------------------------------------------------
  router.post('/admin/auth/login', asyncHandler(async (req, res) => {
    const body = req.body || {};
    const username = readString(body.username, 64);
    const password = typeof body.password === 'string' ? body.password : '';
    const ip = getClientIp(req);
    const limiterKey = `admin:${ip}:${username.toLowerCase()}`;
    const retry = ctx.limiter.check(limiterKey);
    if (retry > 0) {
      res.setHeader('Retry-After', String(retry));
      res.status(429).json({ error: 'too_many_attempts', message: `尝试次数过多，请在 ${Math.ceil(retry / 60)} 分钟后重试` });
      return;
    }
    if (!ctx.captchaService.verify(String(body.captchaId || ''), String(body.captchaAnswer || ''))) {
      ctx.limiter.fail(limiterKey);
      res.status(400).json({ error: 'captcha_invalid', message: '验证码错误或已过期，请刷新验证码' });
      return;
    }
    if (!username || !password) {
      ctx.limiter.fail(limiterKey);
      res.status(400).json({ error: 'invalid_request', message: '请输入管理员账户和密码' });
      return;
    }
    const admin = ctx.db.prepare('SELECT * FROM admins WHERE id = 1').get() as unknown as AdminRow | undefined;
    const adminOk = admin && admin.username.toLowerCase() === username.toLowerCase() && verifyPassword(password, admin.password_hash);
    if (admin && adminOk) {
      ctx.limiter.reset(limiterKey);
      const session = createSession(ctx, 'admin', String(admin.id), ADMIN_SESSION_TTL_MS, req);
      audit(ctx.db, 'admin', admin.username, 'admin.login', { role: 'super' }, ip);
      res.json({
        token: session.token,
        expiresAt: session.expiresAt,
        admin: { id: String(admin.id), username: admin.username, role: 'super' },
      });
      return;
    }

    // User accounts promoted to 普通管理员 can also log into the admin console.
    const subadmin = ctx.db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE AND role = ?').get(username, 'admin') as unknown as UserRow | undefined;
    const subadminOk = subadmin && verifyPassword(password, subadmin.password_hash);
    if (!subadmin || !subadminOk) {
      ctx.limiter.fail(limiterKey);
      res.status(401).json({ error: 'invalid_credentials', message: '管理员账户或密码错误' });
      return;
    }
    if (subadmin.status !== 'active') {
      ctx.limiter.fail(limiterKey);
      res.status(403).json({ error: 'account_banned', message: subadmin.banned_reason ? `账户已被封禁：${subadmin.banned_reason}` : '账户已被封禁' });
      return;
    }
    const securityResult = await ctx.security.evaluateLogin(
      { id: subadmin.id, username: subadmin.username, callsign: subadmin.callsign },
      ip,
      String(req.headers['user-agent'] || ''),
    );
    if (securityResult.banned) {
      res.status(403).json({ error: 'account_banned', message: securityResult.message || '账户已被安全系统封禁', appeal: true });
      return;
    }
    ctx.limiter.reset(limiterKey);
    const now = new Date().toISOString();
    ctx.db.prepare('UPDATE users SET last_login_at = ?, last_login_ip = ?, login_count = login_count + 1 WHERE id = ?').run(now, ip, subadmin.id);
    const session = createSession(ctx, 'subadmin', subadmin.id, ADMIN_SESSION_TTL_MS, req);
    audit(ctx.db, 'admin', subadmin.username, 'admin.login', { role: 'admin' }, ip);
    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      admin: { id: subadmin.id, username: subadmin.username, role: 'admin', displayName: subadmin.display_name || subadmin.username },
    });
  }));

  router.post('/admin/auth/logout', (req, res) => {
    const token = parseBearer(req);
    if (token) deleteSessionByToken(ctx, token);
    res.json({ ok: true });
  });

  router.get('/admin/me', adminAuth, (req, res) => {
    const admin = requireAdmin(res);
    res.json({ admin: { id: String(admin.id), username: admin.username, role: admin.role, displayName: admin.display_name || admin.username } });
  });

  router.post('/admin/me/password', adminAuth, (req, res) => {
    const admin = requireAdmin(res);
    const current = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const next = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    if (!verifyPassword(current, admin.password_hash)) {
      res.status(400).json({ error: 'invalid_password', message: '当前密码不正确' });
      return;
    }
    if (!isStrongEnoughPassword(next)) {
      res.status(400).json({ error: 'weak_password', message: '新密码长度需为 8–128 位' });
      return;
    }
    const currentHash = res.locals.session.token_hash;
    if (admin.role === 'super') {
      ctx.db.prepare('UPDATE admins SET password_hash = ?, updated_at = ? WHERE id = 1').run(hashPassword(next), new Date().toISOString());
      ctx.db.prepare('DELETE FROM sessions WHERE kind = ? AND subject_id = ? AND token_hash != ?').run('admin', String(admin.id), currentHash);
    } else {
      ctx.db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(hashPassword(next), new Date().toISOString(), admin.id);
      // A normal admin's client and console sessions are both tied to this password.
      ctx.db.prepare("DELETE FROM sessions WHERE kind IN ('user', 'subadmin') AND subject_id = ? AND token_hash != ?").run(admin.id, currentHash);
    }
    audit(ctx.db, 'admin', admin.username, 'admin.password.change', { role: admin.role }, getClientIp(req));
    res.json({ ok: true, message: '管理员密码已修改' });
  });

  return router;
}

export function createCaptchaRouter(ctx: AppContext): Router {
  const router = Router();
  const handler = (req: express.Request, res: express.Response) => {
    const challenge = ctx.captchaService.create();
    res.setHeader('Cache-Control', 'no-store');
    res.json({ captchaId: challenge.id, id: challenge.id, image: challenge.image, expiresIn: challenge.expiresIn });
  };
  router.get('/auth/captcha', handler);
  router.get('/admin/auth/captcha', handler);
  return router;
}

// Imported here only for type usage in the captcha handler signature.
import type express from 'express';

export { asyncHandler };

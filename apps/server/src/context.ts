import type { NextFunction, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { ServerConfig } from './config.js';
import type { CaptchaService } from './captcha.js';
import type { RealtimeHub } from './realtime.js';
import type { ProviderDeps } from './providers.js';
import type { AccountSecurity } from './account-security.js';
import { hashToken, randomToken } from './security.js';

export interface UserRow {
  id: string;
  username: string;
  password_hash: string;
  display_name: string;
  callsign: string;
  status: 'active' | 'banned';
  role: 'member' | 'relay' | 'admin';
  note: string;
  license_level: string;
  license_number: string;
  callsign_number: string;
  login_count: number;
  access_count: number;
  last_seen_at: string | null;
  created_at: string;
  updated_at: string;
  banned_at: string | null;
  banned_reason: string | null;
  last_login_at: string | null;
  last_login_ip: string | null;
}

export interface AdminRow {
  id: number;
  username: string;
  password_hash: string;
  created_at: string;
  updated_at: string;
}

/** Authenticated actor in the admin console: the built-in super admin or a user with role=admin. */
export interface AdminActor {
  id: string;
  username: string;
  role: 'super' | 'admin';
  password_hash: string;
  display_name?: string;
}

export interface SessionRow {
  token_hash: string;
  kind: 'user' | 'admin' | 'subadmin';
  subject_id: string;
  created_at: string;
  expires_at: string;
  ip: string | null;
  user_agent: string | null;
}

export interface VersionRow {
  id: string;
  platform: string;
  version: string;
  release_notes: string;
  file_name: string | null;
  file_stored: string | null;
  file_size: number | null;
  download_url: string | null;
  sha256: string | null;
  force_update: number;
  published: number;
  created_at: string;
  published_at: string | null;
  created_by: string | null;
}

export interface AppContext {
  config: ServerConfig;
  db: DatabaseSync;
  secretKey: Buffer;
  captchaService: CaptchaService;
  hub: RealtimeHub;
  fetchImpl: typeof fetch;
  deps: ProviderDeps;
  options: AppOptions;
  limiter: LoginLimiter;
  security: AccountSecurity;
}

export interface AppOptions {
  dataDir?: string;
  dbPath?: string;
  uploadDir?: string;
  adminDist?: string;
  clientDist?: string;
  publicUrl?: string;
  trustProxy?: boolean;
  adminUser?: string;
  adminPassword?: string;
  maxUploadBytes?: number;
  secretKey?: Buffer;
  captchaService?: CaptchaService;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  clublogPollMs?: number;
  /** Enable optional IP intelligence lookups (VPN / datacenter detection). */
  ipIntel?: boolean;
  /** Base URL of the IP intelligence JSON endpoint. */
  ipIntelBaseUrl?: string;
  /** Disable file logging/noise in tests. */
  quiet?: boolean;
}

export const USER_SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
export const ADMIN_SESSION_TTL_MS = 12 * 3600 * 1000;

export function nowIso(): string {
  return new Date().toISOString();
}

export function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function parseBearer(req: Request): string | null {
  const header = req.headers.authorization || '';
  const m = /^Bearer\s+(.+)$/i.exec(header);
  return m ? m[1].trim() : null;
}

export function createSession(
  ctx: AppContext,
  kind: 'user' | 'admin' | 'subadmin',
  subjectId: string,
  ttlMs: number,
  req: Request,
): { token: string; expiresAt: string } {
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  ctx.db.prepare('INSERT INTO sessions(token_hash, kind, subject_id, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(hashToken(token), kind, subjectId, nowIso(), expiresAt, getClientIp(req), String(req.headers['user-agent'] || '').slice(0, 300));
  return { token, expiresAt };
}

export function findSession(ctx: AppContext, token: string): SessionRow | undefined {
  return ctx.db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(hashToken(token)) as unknown as SessionRow | undefined;
}

export function deleteSessionByToken(ctx: AppContext, token: string): void {
  ctx.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

export function publicUser(row: UserRow, online?: boolean): Record<string, unknown> {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name || row.username,
    callsign: row.callsign || '',
    status: row.status,
    role: row.role || 'member',
    createdAt: row.created_at,
    ...(online !== undefined ? { online } : {}),
  };
}

export function adminUserView(row: UserRow): Record<string, unknown> {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name || row.username,
    callsign: row.callsign || '',
    status: row.status,
    role: row.role || 'member',
    note: row.note || '',
    licenseLevel: row.license_level || '',
    licenseNumber: row.license_number || '',
    callsignNumber: row.callsign_number || '',
    loginCount: Number(row.login_count || 0),
    accessCount: Number(row.access_count || 0),
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    bannedAt: row.banned_at,
    bannedReason: row.banned_reason,
    lastLoginAt: row.last_login_at,
    lastLoginIp: row.last_login_ip,
  };
}

export function adminView(row: AdminRow): Record<string, unknown> {
  return { id: String(row.id), username: row.username, role: 'super' };
}

export function makeUserAuth(ctx: AppContext) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const token = parseBearer(req);
    if (!token) {
      res.status(401).json({ error: 'unauthorized', message: '请先登录' });
      return;
    }
    const session = findSession(ctx, token);
    if (!session || session.kind !== 'user' || new Date(session.expires_at).getTime() < Date.now()) {
      res.status(401).json({ error: 'unauthorized', message: '登录已过期，请重新登录' });
      return;
    }
    const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(session.subject_id) as unknown as UserRow | undefined;
    if (!user) {
      res.status(401).json({ error: 'unauthorized', message: '账户不存在' });
      return;
    }
    if (user.status !== 'active') {
      res.status(403).json({ error: 'account_banned', message: user.banned_reason ? `账户已被封禁：${user.banned_reason}` : '账户已被封禁' });
      return;
    }
    const check = ctx.security.onAuthenticatedRequest(
      { id: user.id, username: user.username, callsign: user.callsign },
      getClientIp(req),
      String(req.headers['user-agent'] || ''),
    );
    if (check.banned) {
      res.status(403).json({ error: 'account_banned', message: check.message || '账户已被安全系统封禁，可在登录页提交申诉' });
      return;
    }
    res.locals.user = user;
    res.locals.session = session;
    res.locals.token = token;
    next();
  };
}

export function makeAdminAuth(ctx: AppContext) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const token = parseBearer(req);
    if (!token) {
      res.status(401).json({ error: 'unauthorized', message: '请先登录管理后台' });
      return;
    }
    const session = findSession(ctx, token);
    if (!session || (session.kind !== 'admin' && session.kind !== 'subadmin') || new Date(session.expires_at).getTime() < Date.now()) {
      res.status(401).json({ error: 'unauthorized', message: '管理员登录已过期，请重新登录' });
      return;
    }
    let actor: AdminActor | null = null;
    if (session.kind === 'admin') {
      const admin = ctx.db.prepare('SELECT * FROM admins WHERE id = 1').get() as unknown as AdminRow | undefined;
      if (!admin) {
        res.status(401).json({ error: 'unauthorized', message: '管理员不存在' });
        return;
      }
      if (session.subject_id !== String(admin.id)) {
        res.status(401).json({ error: 'unauthorized', message: '管理员会话无效' });
        return;
      }
      actor = { id: String(admin.id), username: admin.username, role: 'super', password_hash: admin.password_hash };
    } else {
      const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(session.subject_id) as unknown as UserRow | undefined;
      if (!user || user.role !== 'admin' || user.status !== 'active') {
        res.status(401).json({ error: 'unauthorized', message: '普通管理员会话已失效' });
        return;
      }
      actor = {
        id: user.id,
        username: user.username,
        role: 'admin',
        password_hash: user.password_hash,
        display_name: user.display_name,
      };
    }
    res.locals.admin = actor;
    res.locals.session = session;
    res.locals.token = token;
    next();
  };
}

/** Middleware for admin routes that only the built-in super admin may use. */
export function superAdminOnly(req: Request, res: Response, next: NextFunction): void {
  const actor = res.locals.admin as AdminActor | undefined;
  if (!actor || actor.role !== 'super') {
    res.status(403).json({ error: 'forbidden', message: '此操作只有超级管理员可以进行' });
    return;
  }
  next();
}

export function requireUser(res: Response): UserRow {
  return res.locals.user as UserRow;
}

export function requireAdmin(res: Response): AdminActor {
  return res.locals.admin as AdminActor;
}

/** Rate limiter for login attempts (in-memory, per server process). */
export class LoginLimiter {
  private attempts = new Map<string, { count: number; firstAt: number; blockedUntil: number }>();
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly blockMs: number;

  constructor(options: { maxAttempts?: number; windowMs?: number; blockMs?: number } = {}) {
    this.maxAttempts = options.maxAttempts ?? 8;
    this.windowMs = options.windowMs ?? 15 * 60 * 1000;
    this.blockMs = options.blockMs ?? 15 * 60 * 1000;
  }

  /** Returns seconds until retry is allowed, or 0 when not blocked. */
  check(key: string): number {
    const a = this.attempts.get(key);
    if (!a) return 0;
    const now = Date.now();
    if (a.blockedUntil > now) return Math.ceil((a.blockedUntil - now) / 1000);
    if (now - a.firstAt > this.windowMs) this.attempts.delete(key);
    return 0;
  }

  fail(key: string): void {
    const now = Date.now();
    let a = this.attempts.get(key);
    if (!a || now - a.firstAt > this.windowMs) {
      a = { count: 0, firstAt: now, blockedUntil: 0 };
      this.attempts.set(key, a);
    }
    a.count++;
    if (a.count >= this.maxAttempts) a.blockedUntil = now + this.blockMs;
    // Keep the map from growing without bound.
    if (this.attempts.size > 5000) {
      const firstKey = this.attempts.keys().next().value;
      if (firstKey) this.attempts.delete(firstKey);
    }
  }

  reset(key: string): void {
    this.attempts.delete(key);
  }
}

export function normalizePair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

export function isFriends(ctx: AppContext, a: string, b: string): boolean {
  const [x, y] = normalizePair(a, b);
  const row = ctx.db.prepare('SELECT 1 AS ok FROM friendships WHERE user_a = ? AND user_b = ?').get(x, y) as unknown as { ok: number } | undefined;
  return Boolean(row);
}

export function asyncHandler(fn: (req: Request, res: Response, next: NextFunction) => unknown | Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function readString(value: unknown, maxLength = 500): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

export function parseBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    if (/^(true|1|yes|on)$/i.test(value.trim())) return true;
    if (/^(false|0|no|off)$/i.test(value.trim())) return false;
  }
  return fallback;
}

export function parseSemver(version: string): number[] {
  const core = String(version || '').trim().replace(/^v/i, '').split('-')[0];
  return core.split('.').map((p) => Number(p) || 0).slice(0, 4).concat([0, 0, 0, 0]).slice(0, 4);
}

export function compareVersions(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 4; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

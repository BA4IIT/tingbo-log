import type { AppVersionInfo, FeatureFlags, UserPublic, WorkspaceData } from '@tingbo/core';
import { DEFAULT_SERVER_URL } from '@tingbo/core';

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 0, code = '') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function normalizeServerUrl(input: string): string {
  let v = (input || '').trim().replace(/\/+$/, '');
  if (!v) return '';
  if (!/^https?:\/\//i.test(v)) {
    v = /^(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(v) || /^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[01])\./.test(v) ? `http://${v}` : `https://${v}`;
  }
  return v.replace(/\/+$/, '');
}

export interface ServerFeatures {
  features: Record<string, boolean>;
  announcement: string;
  maintenance: boolean;
}

export interface LoginResponse {
  token: string;
  expiresAt: string;
  user: UserPublic;
  features: Record<string, boolean>;
  announcement: string;
  maintenance: boolean;
}

export interface ServerWorkspace {
  data: WorkspaceData;
  revision: number;
  qsoCount: number;
  updatedAt: string;
  syncedAt: string;
}

export interface ChatAttachment {
  kind: 'file' | 'image' | 'sticker';
  id?: string;
  name?: string;
  size?: number;
  mime?: string;
  stickerId?: string;
  label?: string;
}

export interface SystemMessage {
  id: number;
  title: string;
  body: string;
  senderName: string;
  senderId: string;
  targetType: string;
  createdAt: string;
  readAt?: string | null;
  recipientCount?: number;
  readCount?: number;
}

export interface NetEntry {
  id: number;
  sessionId: string;
  callsign: string;
  qth: string;
  signalReport: string;
  equipment: string;
  antenna: string;
  power: string;
  loggedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface NetSession {
  id: string;
  relayCallsign: string;
  controlOps: string[];
  relayParams: string;
  startTime: string;
  status: 'active' | 'completed';
  endTime?: string | null;
  entryCount?: number;
  lastEntryAt?: string | null;
  createdAt: string;
  updatedAt: string;
  owner?: { id: string; username: string; displayName: string; callsign: string; role?: string };
  entries?: NetEntry[];
}

export interface CertificateTemplate {
  id: string; name: string; ownerId?: string | null; ownerName: string; fileName: string; mime: string;
  size: number; createdBy: string; isGlobal: boolean; createdAt: string; updatedAt: string;
}

export interface NetShowcase {
  id: string; sessionId: string; ownerId: string; token: string; title: string; description: string;
  templateId: string | null; templateName: string; published: boolean; publicUrl: string;
  certificateRequestCount: number; session: Pick<NetSession, 'id' | 'relayCallsign' | 'controlOps' | 'relayParams' | 'startTime' | 'endTime' | 'status'>;
  owner?: { id: string; username: string; displayName: string; callsign: string; role?: string };
  createdAt: string; updatedAt: string; publishedAt?: string | null;
}

export interface CertificateRequest {
  id: string; showcaseId: string; sessionId: string; entryId: number; callsign: string; serial: string;
  qth: string; signalReport: string; equipment: string; antenna: string; power: string;
  loggedAt: string; templateId?: string | null; createdAt: string; issuedAt: string;
}

export interface BannedUserPublic {
  username: string; displayName: string; callsign: string; bannedAt?: string | null; reason: string;
}

export interface ForumAuthor {
  id: string; username: string; displayName: string; callsign: string; role: string;
}

export interface ForumThread {
  id: number; title: string; body: string; author: ForumAuthor; replyCount: number;
  lastReplyAt?: string | null; createdAt: string; updatedAt: string;
}

export interface ForumPost {
  id: number; threadId: number; body: string; author: ForumAuthor; createdAt: string; updatedAt: string;
}

async function parseResponse<T>(res: Response, path: string): Promise<T> {
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : {}; } catch { /* non-JSON */ }
  if (!res.ok) {
    throw new ApiError(json?.message || `请求失败（HTTP ${res.status}）`, res.status, json?.error || '');
  }
  return json as T;
}

async function rawFetch(url: string, init: RequestInit, timeoutMs = 30_000): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err: any) {
    if (err?.name === 'AbortError') throw new ApiError('请求超时，请检查网络后重试', 0, 'timeout');
    throw new ApiError('无法连接服务器，请检查网络或服务器地址', 0, 'network_error');
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchCaptcha(serverUrl: string): Promise<{ captchaId: string; image: string; expiresIn: number }> {
  const res = await rawFetch(`${serverUrl}/api/auth/captcha`, { headers: { Accept: 'application/json' } });
  const data = await parseResponse<any>(res, '/api/auth/captcha');
  return { captchaId: data.captchaId || data.id, image: data.image, expiresIn: data.expiresIn };
}

export async function loginRequest(
  serverUrl: string,
  payload: { username: string; password: string; captchaId: string; captchaAnswer: string },
): Promise<LoginResponse> {
  const res = await rawFetch(`${serverUrl}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(payload),
  }, 20_000);
  return parseResponse<LoginResponse>(res, '/api/auth/login');
}

export async function submitRegistrationApplication(
  serverUrl: string,
  payload: {
    username: string; callsign: string; licenseLevel: string; licenseNumber: string; callsignNumber: string;
    password: string; confirmPassword: string;
  },
): Promise<{ ok: boolean; message: string; application?: { id: number; username: string; callsign: string; status: string } }> {
  const normalized = normalizeServerUrl(serverUrl);
  if (!normalized) throw new ApiError('请输入服务器地址', 0, 'invalid_server');
  const res = await rawFetch(`${normalized}/api/public/registration-applications`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(payload),
  }, 20_000);
  return parseResponse(res, '/api/public/registration-applications');
}

export async function submitBanAppeal(
  serverUrl: string,
  payload: { username: string; callsign?: string; reason: string },
): Promise<{ ok: boolean; message: string }> {
  const normalized = normalizeServerUrl(serverUrl);
  if (!normalized) throw new ApiError('请输入服务器地址', 0, 'invalid_server');
  const res = await rawFetch(`${normalized}/api/public/appeals`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(payload),
  }, 20_000);
  return parseResponse(res, '/api/public/appeals');
}

export async function fetchBannedUsers(serverUrl: string): Promise<{ banned: BannedUserPublic[] }> {
  const normalized = normalizeServerUrl(serverUrl);
  if (!normalized) throw new ApiError('请输入服务器地址', 0, 'invalid_server');
  const res = await rawFetch(`${normalized}/api/public/banned-users`, { headers: { Accept: 'application/json' } }, 15_000);
  return parseResponse(res, '/api/public/banned-users');
}

export async function logoutRequest(serverUrl: string, token: string): Promise<void> {
  try {
    await rawFetch(`${serverUrl}/api/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }, 8000);
  } catch { /* offline logout still clears local session */ }
}

export async function fetchLatestVersion(serverUrl: string, platform: string): Promise<AppVersionInfo | null> {
  const res = await rawFetch(`${serverUrl}/api/app/latest?platform=${encodeURIComponent(platform)}`, { headers: { Accept: 'application/json' } }, 12_000);
  const data = await parseResponse<{ latest: AppVersionInfo | null }>(res, '/api/app/latest');
  return data.latest;
}

export async function checkHealth(serverUrl: string): Promise<{ ok: boolean; name?: string; version?: string; time?: string }> {
  const res = await rawFetch(`${serverUrl}/api/health`, { headers: { Accept: 'application/json' } }, 8000);
  return parseResponse(res, '/api/health');
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  formData?: FormData;
  timeoutMs?: number;
}

export class ApiClient {
  readonly serverUrl: string;
  readonly token: string;
  private onUnauthorized?: () => void;

  constructor(serverUrl: string, token: string, onUnauthorized?: () => void) {
    this.serverUrl = normalizeServerUrl(serverUrl);
    this.token = token;
    this.onUnauthorized = onUnauthorized;
  }

  async request<T = any>(path: string, options: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${this.token}` };
    let body: BodyInit | undefined;
    if (options.formData) body = options.formData;
    else if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.body);
    }
    let res: Response;
    try {
      res = await rawFetch(`${this.serverUrl}${path}`, { method: options.method || (body ? 'POST' : 'GET'), headers, body }, options.timeoutMs ?? 40_000);
    } catch (err) {
      throw err;
    }
    if (res.status === 401) {
      // Let the caller show the server's message but also notify AuthProvider.
      const text = await res.text();
      let json: any = null;
      try { json = text ? JSON.parse(text) : {}; } catch { /* ignore */ }
      this.onUnauthorized?.();
      throw new ApiError(json?.message || '登录已过期，请重新登录', 401, json?.error || 'unauthorized');
    }
    if (res.status === 403) {
      // A security auto-ban returns 403 with account_banned. Read a clone so
      // ordinary 403 responses still go through the normal parser below.
      const clone = res.clone();
      const text = await res.text();
      let json: any = null;
      try { json = text ? JSON.parse(text) : {}; } catch { /* ignore */ }
      if (json?.error === 'account_banned') {
        this.onUnauthorized?.();
        throw new ApiError(json.message || '账户已被封禁，可在登录页提交申诉', 403, 'account_banned');
      }
      return parseResponse<T>(clone, path);
    }
    return parseResponse<T>(res, path);
  }

  get<T = any>(path: string, timeoutMs?: number): Promise<T> {
    return this.request<T>(path, { method: 'GET', timeoutMs });
  }

  /** Authenticated binary fetch for chat attachments (images are rendered from object URLs). */
  async getBlob(path: string, timeoutMs = 60_000): Promise<Blob> {
    const res = await rawFetch(`${this.serverUrl}${path}`, { method: 'GET', headers: { Authorization: `Bearer ${this.token}` } }, timeoutMs);
    if (res.status === 401) {
      this.onUnauthorized?.();
    }
    if (!res.ok) {
      let message = `文件请求失败（HTTP ${res.status}）`;
      try {
        const text = await res.text();
        const json = JSON.parse(text);
        if (json?.message) message = json.message;
      } catch { /* ignore */ }
      throw new ApiError(message, res.status, 'blob_request_failed');
    }
    return res.blob();
  }
  post<T = any>(path: string, body?: unknown, timeoutMs?: number): Promise<T> {
    return this.request<T>(path, { method: 'POST', body, timeoutMs });
  }
  put<T = any>(path: string, body?: unknown, timeoutMs?: number): Promise<T> {
    return this.request<T>(path, { method: 'PUT', body, timeoutMs });
  }
  patch<T = any>(path: string, body?: unknown, timeoutMs?: number): Promise<T> {
    return this.request<T>(path, { method: 'PATCH', body, timeoutMs });
  }
  delete<T = any>(path: string, timeoutMs?: number): Promise<T> {
    return this.request<T>(path, { method: 'DELETE', timeoutMs });
  }

  get me() { return this.get<{ user: UserPublic; features: Record<string, boolean>; announcement: string; maintenance: boolean }>('/api/me'); }
  logout() { return logoutRequest(this.serverUrl, this.token); }

  async getWorkspace(): Promise<ServerWorkspace | null> {
    const res = await this.get<{ workspace: ServerWorkspace | null }>('/api/workspace', 30_000);
    return res.workspace ?? null;
  }

  async putWorkspace(data: WorkspaceData, baseRevision: number | null): Promise<ServerWorkspace> {
    const res = await this.put<{ workspace: ServerWorkspace }>('/api/workspace', { data, baseRevision }, 60_000);
    if (!res.workspace) throw new ApiError('服务器未返回保存后的日志数据', 500, 'invalid_response');
    return res.workspace;
  }
}

export function wsUrl(serverUrl: string, token: string): string {
  const u = normalizeServerUrl(serverUrl);
  return `${u.replace(/^http/i, 'ws')}/ws?token=${encodeURIComponent(token)}`;
}

export const DEFAULT_FEATURE_FLAGS: FeatureFlags = {
  ft8: true, cw: true, sstv: true, chat: true, forum: true, qsl: true, awards: true, cloudSync: true, adif: true,
};

export function featureEnabled(features: Record<string, boolean> | FeatureFlags | undefined, key: keyof FeatureFlags): boolean {
  if (!features) return true;
  return features[key] !== false;
}

export function errorText(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return '操作失败，请重试';
}

export { DEFAULT_SERVER_URL };

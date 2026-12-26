export const API_BASE = (import.meta.env.VITE_API_BASE || '').replace(/\/+$/, '');
const TOKEN_KEY = 'tingbo_admin_token_v1';

export function getToken(): string {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}
export function setToken(token: string): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* ignore */ }
}

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code = '') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export interface ApiOptions {
  method?: string;
  body?: unknown;
  formData?: FormData;
  timeoutMs?: number;
  noAuthRedirect?: boolean;
}

export async function api<T = any>(path: string, options: ApiOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let body: BodyInit | undefined;
  if (options.formData) body = options.formData;
  else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 45_000);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { method: options.method || (body ? 'POST' : 'GET'), headers, body, signal: controller.signal });
  } catch (err: any) {
    clearTimeout(timeout);
    throw new ApiError(err?.name === 'AbortError' ? '请求超时，请稍后重试' : '无法连接服务器，请检查网络或服务状态', 0, 'network_error');
  }
  clearTimeout(timeout);
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : {}; } catch { /* non-JSON */ }
  if (res.status === 401 && !options.noAuthRedirect) {
    setToken('');
    window.dispatchEvent(new CustomEvent('tb-admin-unauthorized'));
  }
  if (!res.ok) {
    throw new ApiError(json?.message || json?.error || `请求失败（HTTP ${res.status}）`, res.status, json?.error || '');
  }
  return json as T;
}

export async function fetchCaptcha(): Promise<{ captchaId: string; image: string; expiresIn: number }> {
  const res = await api<any>('/api/admin/auth/captcha', { noAuthRedirect: true });
  return { captchaId: res.captchaId || res.id, image: res.image, expiresIn: res.expiresIn };
}

export type ToastKind = 'ok' | 'err' | 'info';
export function toast(message: string, kind: ToastKind = 'ok'): void {
  window.dispatchEvent(new CustomEvent('tb-admin-toast', { detail: { message, kind } }));
}

export function errMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return '操作失败，请重试';
}

export function formatTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function formatSize(bytes?: number | null): string {
  if (!bytes && bytes !== 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall back */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function randomPassword(length = 14): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = new Uint8Array(length * 2);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) {
    if (out.length >= length) break;
    if (b < 240) out += alphabet[b % alphabet.length];
  }
  while (!/[A-Z]/.test(out) || !/[a-z]/.test(out) || !/[0-9]/.test(out)) {
    return randomPassword(length);
  }
  return out;
}

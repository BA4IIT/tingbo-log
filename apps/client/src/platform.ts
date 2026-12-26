import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Browser } from '@capacitor/browser';
import { bytesToBase64 } from '@tingbo/core';

export interface DesktopSaveResult { ok: boolean; canceled?: boolean; path?: string; message?: string; }
export interface DesktopBridge {
  isDesktop: true;
  platform: string;
  version: string;
  storageGet(key: string): Promise<string | null>;
  storageSet(key: string, value: string): Promise<void>;
  storageRemove(key: string): Promise<void>;
  saveFile(name: string, data: { base64?: string; text?: string }): Promise<DesktopSaveResult>;
  openExternal(url: string): Promise<void>;
  runTqslUpload?(args: { adif: string; stationLocation: string; password?: string; tqslPath?: string }): Promise<{ ok: boolean; message: string; exitCode?: number; stderrTail?: string }>;
}

declare global {
  interface Window { tingboDesktop?: DesktopBridge; }
}

export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && Boolean(window.tingboDesktop?.isDesktop);
}

export function isNativeMobile(): boolean {
  try {
    const platform = Capacitor.getPlatform();
    return Capacitor.isNativePlatform() && (platform === 'android' || platform === 'ios');
  } catch { return false; }
}

export function isNativeIOS(): boolean {
  try { return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios'; } catch { return false; }
}

export function isNativeApp(): boolean {
  return isDesktopApp() || isNativeMobile();
}

/** Platform value expected by /api/app/latest. */
export function currentUpdatePlatform(): 'android' | 'ios' | 'windows' | 'macos' | 'linux' | null {
  if (isDesktopApp()) {
    const p = window.tingboDesktop?.platform || '';
    if (p === 'win32' || p === 'windows') return 'windows';
    if (p === 'darwin' || p === 'macos') return 'macos';
    if (p === 'linux') return 'linux';
    return 'windows';
  }
  if (isNativeMobile()) {
    try { return Capacitor.getPlatform() === 'ios' ? 'ios' : 'android'; } catch { /* ignore */ }
  }
  const ua = (typeof navigator !== 'undefined' ? navigator.userAgent : '').toLowerCase();
  if (ua.includes('android')) return 'android';
  if (ua.includes('iphone') || ua.includes('ipad') || ua.includes('ipod')) return 'ios';
  if (ua.includes('windows')) return 'windows';
  if (ua.includes('mac os') || ua.includes('macintosh')) return 'macos';
  if (ua.includes('linux')) return 'linux';
  return null;
}

export function defaultServerUrl(): string {
  try {
    const env = (import.meta as any).env?.VITE_DEFAULT_SERVER_URL as string | undefined;
    if (env) return env.replace(/\/+$/, '');
  } catch { /* ignore */ }
  if (typeof window === 'undefined') return '';
  if (isDesktopApp() || isNativeMobile()) return '';
  if (/^https?:$/.test(window.location.protocol)) return window.location.origin;
  return 'http://127.0.0.1:8787';
}

async function contentToBytes(content: string | Uint8Array | Blob): Promise<Uint8Array> {
  if (typeof content === 'string') return new TextEncoder().encode(content);
  if (content instanceof Uint8Array) return content;
  return new Uint8Array(await content.arrayBuffer());
}

export interface SaveFileResult { ok: boolean; canceled?: boolean; path?: string; message?: string; }

/**
 * Save/export a file on every platform:
 *  - Electron: native save dialog and arbitrary file path
 *  - Android / iOS: write to app cache and open the system share sheet
 *  - Browser/PWA: normal download
 */
export async function saveFile(filename: string, content: string | Uint8Array | Blob, mime = 'application/octet-stream'): Promise<SaveFileResult> {
  const bytes = await contentToBytes(content);
  if (isDesktopApp()) {
    try {
      const result = await window.tingboDesktop!.saveFile(filename, { base64: bytesToBase64(bytes) });
      return { ok: result.ok, canceled: result.canceled, path: result.path, message: result.message };
    } catch (err: any) {
      return { ok: false, message: err?.message || '保存失败' };
    }
  }
  if (isNativeMobile()) {
    try {
      const base64 = bytesToBase64(bytes);
      const written = await Filesystem.writeFile({ path: filename, data: base64, directory: Directory.Cache, recursive: true });
      await Share.share({ title: filename, text: `听波日志导出：${filename}`, files: [written.uri], dialogTitle: '保存或分享文件' });
      return { ok: true, path: written.uri, message: '文件已生成，可在系统分享面板中保存到“文件”或发送给其他应用' };
    } catch (err: any) {
      return { ok: false, message: err?.message || '移动端保存失败' };
    }
  }
  try {
    const blob = content instanceof Blob ? content : new Blob([bytes as BlobPart], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    return { ok: true, message: '已开始下载' };
  } catch (err: any) {
    return { ok: false, message: err?.message || '浏览器下载失败' };
  }
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!url) return;
  try {
    if (isDesktopApp() && window.tingboDesktop?.openExternal) {
      await window.tingboDesktop.openExternal(url);
      return;
    }
    if (isNativeMobile()) {
      await Browser.open({ url });
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  } catch {
    try { window.open(url, '_blank', 'noopener,noreferrer'); } catch { /* ignore */ }
  }
}

export function pickFile(accept: string, multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    input.onchange = () => {
      const files = input.files ? Array.from(input.files) : [];
      input.remove();
      resolve(files);
    };
    document.body.appendChild(input);
    input.click();
  });
}

export function downloadFilename(prefix: string, ext: string, date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}`;
  return `${prefix}-${stamp}.${ext}`;
}

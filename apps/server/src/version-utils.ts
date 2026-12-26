import type { Request } from 'express';
import { compareVersions, type VersionRow } from './context.js';
import { publicBaseUrl, type ServerConfig } from './config.js';

export const PLATFORMS = ['android', 'ios', 'windows', 'macos', 'linux'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const PLATFORM_LABELS: Record<string, string> = {
  android: 'Android 手机端',
  ios: 'iOS 手机端',
  windows: 'Windows 桌面端',
  macos: 'macOS 桌面端',
  linux: 'Linux 桌面端',
};

export function resolveDownloadUrl(row: VersionRow, req: Request, config: ServerConfig, forAdmin = false): string | null {
  const base = publicBaseUrl(req, config);
  // Public downloads go through /download/:id so the original file name is preserved.
  // Admin previews of unpublished builds can use the direct static path.
  if (row.file_stored) {
    // Published builds can always be fetched through the pretty /download/:id URL.
    // Only unpublished admin previews need the direct static path.
    return forAdmin && !row.published
      ? `${base}/uploads/releases/${encodeURIComponent(row.file_stored)}`
      : `${base}/download/${encodeURIComponent(row.id)}`;
  }
  const url = row.download_url || null;
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  return `${base}${url.startsWith('/') ? '' : '/'}${url}`;
}

export function versionView(row: VersionRow, req: Request, config: ServerConfig, forAdmin = false): Record<string, unknown> {
  return {
    id: row.id,
    platform: row.platform,
    version: row.version,
    releaseNotes: row.release_notes || '',
    downloadUrl: resolveDownloadUrl(row, req, config, forAdmin),
    sha256: row.sha256 || null,
    fileSize: row.file_size ?? null,
    fileName: row.file_name || null,
    forceUpdate: Boolean(row.force_update),
    published: Boolean(row.published),
    ...(forAdmin ? { createdAt: row.created_at, createdBy: row.created_by || '' } : {}),
    publishedAt: row.published_at,
  };
}

/** Highest semantic version among published rows (tie-break: latest publishedAt). */
export function pickLatest(rows: VersionRow[]): VersionRow | undefined {
  return [...rows].sort((a, b) => {
    const cmp = compareVersions(b.version, a.version);
    if (cmp !== 0) return cmp;
    return String(b.published_at || b.created_at).localeCompare(String(a.published_at || a.created_at));
  })[0];
}

export function isValidVersion(version: string): boolean {
  return /^v?\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version.trim());
}

export function getPublishedVersions(db: any, platform?: string): VersionRow[] {
  const rows = platform
    ? (db.prepare('SELECT * FROM versions WHERE published = 1 AND platform = ? ORDER BY created_at DESC').all(platform) as unknown as VersionRow[])
    : (db.prepare('SELECT * FROM versions WHERE published = 1 ORDER BY created_at DESC').all() as unknown as VersionRow[]);
  return rows.sort((a, b) => {
    const cmp = compareVersions(b.version, a.version);
    if (cmp !== 0) return cmp;
    return String(b.published_at || b.created_at).localeCompare(String(a.published_at || a.created_at));
  });
}

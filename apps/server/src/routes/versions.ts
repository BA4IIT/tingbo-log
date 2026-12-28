import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import {
  asyncHandler, getClientIp, makeAdminAuth, parseBoolean, readString, requireAdmin, superAdminOnly, type AppContext, type VersionRow,
} from '../context.js';
import { audit } from '../db.js';
import { isValidVersion, PLATFORMS, versionView } from '../version-utils.js';

const ALLOWED_EXTENSIONS = new Set(['.apk', '.ipa', '.exe', '.msi', '.zip', '.dmg', '.pkg', '.appimage', '.deb', '.rpm', '.gz', '.tgz']);

function hashFile(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function removeQuietly(filePath: string | undefined | null): void {
  if (!filePath) return;
  try { fs.unlinkSync(filePath); } catch { /* already gone */ }
}

export function createVersionsRouter(ctx: AppContext): Router {
  const router = Router();
  const adminAuth = makeAdminAuth(ctx);
  const releasesDir = path.join(ctx.config.uploadDir, 'releases');
  fs.mkdirSync(releasesDir, { recursive: true });

  const upload = multer({
    storage: multer.diskStorage({
      destination: releasesDir,
      filename: (req, file, cb) => {
        const ext = path.extname(file.originalname || '').toLowerCase() || '.bin';
        cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`);
      },
    }),
    limits: { fileSize: ctx.config.maxUploadBytes, files: 1, fields: 20 },
    fileFilter: (req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      if (!ALLOWED_EXTENSIONS.has(ext)) {
        cb(new Error('不支持的发布文件类型（支持 .apk .ipa .exe .msi .zip .dmg .pkg .AppImage .deb .rpm .tar.gz）'));
        return;
      }
      cb(null, true);
    },
  });

  router.get('/admin/versions', adminAuth, superAdminOnly, (req, res) => {
    const rows = ctx.db.prepare('SELECT * FROM versions ORDER BY created_at DESC').all() as unknown as VersionRow[];
    res.json({ versions: rows.map((row) => versionView(row, req, ctx.config, true)) });
  });

  router.post('/admin/versions', adminAuth, superAdminOnly, upload.single('file'), asyncHandler(async (req, res) => {
    let uploadedPath: string | undefined = req.file?.path;
    let persisted = false;
    const cleanup = () => { if (!persisted) removeQuietly(uploadedPath); };
    try {
      const body = req.body || {};
      const platform = readString(body.platform, 20).toLowerCase();
      if (!PLATFORMS.includes(platform as any)) {
        cleanup();
        res.status(400).json({ error: 'invalid_platform', message: `平台必须是 ${PLATFORMS.join(' / ')}` });
        return;
      }
      const version = readString(body.version, 40).replace(/^v/i, '');
      if (!isValidVersion(version)) {
        cleanup();
        res.status(400).json({ error: 'invalid_version', message: '版本号格式应为 1.0.0 或 1.0.0-beta.1' });
        return;
      }
      const duplicate = ctx.db.prepare('SELECT id FROM versions WHERE platform = ? AND version = ?').get(platform, version);
      if (duplicate) {
        cleanup();
        res.status(409).json({ error: 'version_exists', message: '该平台已存在相同版本号，请更换版本号或删除旧版本' });
        return;
      }
      const releaseNotes = readString(body.releaseNotes, 20000);
      const forceUpdate = parseBoolean(body.forceUpdate, false);
      const published = parseBoolean(body.published, false);
      let downloadUrl = readString(body.downloadUrl, 1000);
      let fileStored: string | null = null;
      let fileName: string | null = null;
      let fileSize: number | null = null;
      let sha256: string | null = null;
      if (req.file) {
        fileStored = req.file.filename;
        fileName = req.file.originalname;
        fileSize = req.file.size;
        sha256 = await hashFile(req.file.path);
        downloadUrl = '';
      } else {
        if (!downloadUrl) {
          cleanup();
          res.status(400).json({ error: 'missing_file', message: '请上传安装包文件或填写外部下载链接' });
          return;
        }
        if (!/^https?:\/\//i.test(downloadUrl)) {
          cleanup();
          res.status(400).json({ error: 'invalid_download_url', message: '外部下载链接必须以 http:// 或 https:// 开头' });
          return;
        }
      }
      const id = `ver_${crypto.randomBytes(8).toString('hex')}`;
      const now = new Date().toISOString();
      ctx.db.prepare(`
        INSERT INTO versions(id, platform, version, release_notes, file_name, file_stored, file_size, download_url, sha256, force_update, published, created_at, published_at, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, platform, version, releaseNotes, fileName, fileStored, fileSize, downloadUrl || null, sha256,
        forceUpdate ? 1 : 0, published ? 1 : 0, now, published ? now : null, requireAdmin(res).username,
      );
      persisted = true;
      audit(ctx.db, 'admin', requireAdmin(res).username, 'admin.version.create', { id, platform, version, published, file: fileName || downloadUrl }, getClientIp(req));
      const row = ctx.db.prepare('SELECT * FROM versions WHERE id = ?').get(id) as unknown as VersionRow;
      res.status(201).json({ version: versionView(row, req, ctx.config, true) });
    } catch (err) {
      cleanup();
      throw err;
    }
  }));

  router.patch('/admin/versions/:id', adminAuth, superAdminOnly, (req, res) => {
    const row = ctx.db.prepare('SELECT * FROM versions WHERE id = ?').get(String(req.params.id || '')) as unknown as VersionRow | undefined;
    if (!row) {
      res.status(404).json({ error: 'not_found', message: '版本不存在' });
      return;
    }
    const body = req.body || {};
    const updates: string[] = [];
    const params: any[] = [];
    const changed: string[] = [];
    const now = new Date().toISOString();

    if (body.published !== undefined) {
      const published = parseBoolean(body.published, Boolean(row.published));
      updates.push('published = ?'); params.push(published ? 1 : 0);
      if (published && !row.published) { updates.push('published_at = ?'); params.push(now); }
      if (!published) { updates.push('published_at = NULL'); }
      changed.push(published ? 'published' : 'unpublished');
    }
    if (body.releaseNotes !== undefined) {
      updates.push('release_notes = ?'); params.push(readString(body.releaseNotes, 20000)); changed.push('releaseNotes');
    }
    if (body.forceUpdate !== undefined) {
      updates.push('force_update = ?'); params.push(parseBoolean(body.forceUpdate, Boolean(row.force_update)) ? 1 : 0); changed.push('forceUpdate');
    }
    if (body.downloadUrl !== undefined) {
      const value = readString(body.downloadUrl, 1000);
      if (row.file_stored) {
        res.status(400).json({ error: 'file_managed', message: '已上传文件的版本不能改为外部链接，请删除后重新发布' });
        return;
      }
      if (!value || !/^https?:\/\//i.test(value)) {
        res.status(400).json({ error: 'invalid_download_url', message: '外部下载链接必须以 http:// 或 https:// 开头' });
        return;
      }
      updates.push('download_url = ?'); params.push(value); changed.push('downloadUrl');
    }
    if (updates.length === 0) {
      res.status(400).json({ error: 'no_changes', message: '没有提供可修改的字段' });
      return;
    }
    ctx.db.prepare(`UPDATE versions SET ${updates.join(', ')} WHERE id = ?`).run(...params, row.id);
    audit(ctx.db, 'admin', requireAdmin(res).username, 'admin.version.update', { id: row.id, changed }, getClientIp(req));
    const updated = ctx.db.prepare('SELECT * FROM versions WHERE id = ?').get(row.id) as unknown as VersionRow;
    res.json({ version: versionView(updated, req, ctx.config, true) });
  });

  router.delete('/admin/versions/:id', adminAuth, superAdminOnly, (req, res) => {
    const row = ctx.db.prepare('SELECT * FROM versions WHERE id = ?').get(String(req.params.id || '')) as unknown as VersionRow | undefined;
    if (!row) {
      res.status(404).json({ error: 'not_found', message: '版本不存在' });
      return;
    }
    ctx.db.prepare('DELETE FROM versions WHERE id = ?').run(row.id);
    if (row.file_stored) {
      // Only ever delete a basename inside the releases directory.
      const safeName = path.basename(row.file_stored);
      removeQuietly(path.join(releasesDir, safeName));
    }
    audit(ctx.db, 'admin', requireAdmin(res).username, 'admin.version.delete', { id: row.id, platform: row.platform, version: row.version }, getClientIp(req));
    res.json({ ok: true });
  });

  return router;
}

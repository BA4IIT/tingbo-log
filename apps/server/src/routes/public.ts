import { Router } from 'express';
import { APP_NAME, APP_VERSION } from '@tingbo/core';
import type { AppContext } from '../context.js';
import { getPublishedVersions, pickLatest, PLATFORMS, versionView } from '../version-utils.js';

export function createPublicRouter(ctx: AppContext): Router {
  const router = Router();

  router.get('/health', (req, res) => {
    res.json({ ok: true, name: APP_NAME, version: APP_VERSION, time: new Date().toISOString() });
  });

  router.get('/app/latest', (req, res) => {
    const platform = String(req.query.platform || '').toLowerCase();
    if (!PLATFORMS.includes(platform as any)) {
      res.status(400).json({ error: 'invalid_platform', message: `platform 必须是 ${PLATFORMS.join(' / ')}` });
      return;
    }
    const rows = getPublishedVersions(ctx.db, platform);
    const latest = pickLatest(rows);
    res.json({ latest: latest ? versionView(latest, req, ctx.config) : null });
  });

  router.get('/app/versions', (req, res) => {
    const platform = req.query.platform ? String(req.query.platform).toLowerCase() : '';
    if (platform && !PLATFORMS.includes(platform as any)) {
      res.status(400).json({ error: 'invalid_platform', message: '未知平台' });
      return;
    }
    const rows = getPublishedVersions(ctx.db, platform || undefined);
    res.json({ versions: rows.map((row) => versionView(row, req, ctx.config)) });
  });

  return router;
}

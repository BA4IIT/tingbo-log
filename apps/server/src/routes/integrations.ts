import { Router } from 'express';
import {
  asyncHandler, getClientIp, makeUserAuth, nowIso, readString, requireUser, type AppContext,
} from '../context.js';
import { audit } from '../db.js';
import { decryptJson, encryptJson } from '../security.js';
import {
  fetchProvider, mergeIntegrationConfig, PROVIDER_NAMES, redactConfig, testProvider, uploadProvider, validateIntegrationConfig,
  type IntegrationConfig, type ProviderName,
} from '../providers.js';

interface IntegrationRow {
  user_id: string;
  provider: string;
  config_enc: string;
  status: string;
  last_sync_at: string | null;
  last_error: string | null;
  updated_at: string;
}

function aadFor(userId: string, provider: ProviderName): string {
  return `integration:${userId}:${provider}`;
}

function providerFromParam(value: string): ProviderName | null {
  return (PROVIDER_NAMES as string[]).includes(value) ? (value as ProviderName) : null;
}

function loadRow(ctx: AppContext, userId: string, provider: ProviderName): IntegrationRow | undefined {
  return ctx.db.prepare('SELECT * FROM integrations WHERE user_id = ? AND provider = ?').get(userId, provider) as unknown as IntegrationRow | undefined;
}

function loadConfig(ctx: AppContext, userId: string, provider: ProviderName, row?: IntegrationRow): IntegrationConfig | undefined {
  const r = row ?? loadRow(ctx, userId, provider);
  if (!r) return undefined;
  try {
    return decryptJson<IntegrationConfig>(r.config_enc, ctx.secretKey, aadFor(userId, provider));
  } catch {
    return undefined;
  }
}

function publicFields(provider: ProviderName, config: IntegrationConfig): Record<string, unknown> {
  if (provider === 'cloud') {
    return {
      kind: config.kind || '',
      baseUrl: config.baseUrl || '',
      stationProfileId: config.stationProfileId || '',
      apiPath: config.apiPath || '',
    };
  }
  if (provider === 'qrz' || provider === 'clublog') return { callsign: config.callsign || '' };
  return { username: config.username || '', callsign: config.callsign || '' };
}

function integrationView(ctx: AppContext, userId: string, provider: ProviderName, row?: IntegrationRow): Record<string, unknown> {
  const r = row ?? loadRow(ctx, userId, provider);
  if (!r) {
    return {
      provider, configured: false, status: 'unconfigured', fields: {}, has: {}, lastSyncAt: null, lastError: null, updatedAt: null,
    };
  }
  const config = loadConfig(ctx, userId, provider, r);
  const has = config ? {
    password: Boolean(config.password), apiKey: Boolean(config.apiKey), apiToken: Boolean(config.apiToken),
  } : {};
  return {
    provider,
    configured: Boolean(config && !validateIntegrationConfig(provider, config)),
    status: r.status,
    fields: config ? publicFields(provider, config) : {},
    has,
    lastSyncAt: r.last_sync_at,
    lastError: r.last_error,
    updatedAt: r.updated_at,
  };
}

function setIntegrationState(ctx: AppContext, userId: string, provider: ProviderName, state: { status: string; lastError?: string | null; touchSync?: boolean }): void {
  const now = nowIso();
  if (state.touchSync) {
    ctx.db.prepare('UPDATE integrations SET status = ?, last_error = ?, last_sync_at = ?, updated_at = ? WHERE user_id = ? AND provider = ?')
      .run(state.status, state.lastError ?? null, now, now, userId, provider);
  } else {
    ctx.db.prepare('UPDATE integrations SET status = ?, last_error = ?, updated_at = ? WHERE user_id = ? AND provider = ?')
      .run(state.status, state.lastError ?? null, now, userId, provider);
  }
}

export function createIntegrationsRouter(ctx: AppContext): Router {
  const router = Router();
  const userAuth = makeUserAuth(ctx);
  router.use('/integrations', userAuth);

  router.get('/integrations', (req, res) => {
    const me = requireUser(res);
    res.json({ integrations: PROVIDER_NAMES.map((provider) => integrationView(ctx, me.id, provider)) });
  });

  router.get('/integrations/:provider', (req, res) => {
    const me = requireUser(res);
    const provider = providerFromParam(String(req.params.provider || ''));
    if (!provider) { res.status(404).json({ error: 'unknown_provider', message: '未知的平台' }); return; }
    res.json({ integration: integrationView(ctx, me.id, provider) });
  });

  router.put('/integrations/:provider', (req, res) => {
    const me = requireUser(res);
    const provider = providerFromParam(String(req.params.provider || ''));
    if (!provider) { res.status(404).json({ error: 'unknown_provider', message: '未知的平台' }); return; }
    const existing = loadConfig(ctx, me.id, provider);
    const merged = mergeIntegrationConfig(provider, existing, req.body || {});
    const problem = validateIntegrationConfig(provider, merged);
    if (problem) {
      res.status(400).json({ error: 'invalid_config', message: problem });
      return;
    }
    const now = nowIso();
    const enc = encryptJson(redactSecretsForStorage(merged), ctx.secretKey, aadFor(me.id, provider));
    ctx.db.prepare(`
      INSERT INTO integrations(user_id, provider, config_enc, status, updated_at) VALUES (?, ?, ?, 'configured', ?)
      ON CONFLICT(user_id, provider) DO UPDATE SET config_enc = excluded.config_enc, status = 'configured', last_error = NULL, updated_at = excluded.updated_at
    `).run(me.id, provider, enc, now);
    audit(ctx.db, 'user', me.id, 'integration.configure', { provider, fields: Object.keys(req.body || {}).filter((k) => !/password|apiKey|apiToken/i.test(k)) }, getClientIp(req));
    res.json({ ok: true, integration: integrationView(ctx, me.id, provider) });
  });

  router.delete('/integrations/:provider', (req, res) => {
    const me = requireUser(res);
    const provider = providerFromParam(String(req.params.provider || ''));
    if (!provider) { res.status(404).json({ error: 'unknown_provider', message: '未知的平台' }); return; }
    ctx.db.prepare('DELETE FROM integrations WHERE user_id = ? AND provider = ?').run(me.id, provider);
    audit(ctx.db, 'user', me.id, 'integration.delete', { provider }, getClientIp(req));
    res.json({ ok: true, integration: integrationView(ctx, me.id, provider) });
  });

  router.post('/integrations/:provider/test', asyncHandler(async (req, res) => {
    const me = requireUser(res);
    const provider = providerFromParam(String(req.params.provider || ''));
    if (!provider) { res.status(404).json({ error: 'unknown_provider', message: '未知的平台' }); return; }
    const row = loadRow(ctx, me.id, provider);
    const config = loadConfig(ctx, me.id, provider, row);
    if (!row || !config) { res.status(404).json({ error: 'not_configured', message: '请先保存平台配置' }); return; }
    const problem = validateIntegrationConfig(provider, config);
    if (problem) { res.status(400).json({ error: 'invalid_config', message: problem }); return; }
    const result = await testProvider(provider, config, ctx.deps);
    setIntegrationState(ctx, me.id, provider, { status: result.ok ? 'ok' : 'error', lastError: result.ok ? null : result.message });
    res.json({ ...result, integration: integrationView(ctx, me.id, provider) });
  }));

  router.post('/integrations/:provider/upload', asyncHandler(async (req, res) => {
    const me = requireUser(res);
    const provider = providerFromParam(String(req.params.provider || ''));
    if (!provider) { res.status(404).json({ error: 'unknown_provider', message: '未知的平台' }); return; }
    const config = loadConfig(ctx, me.id, provider);
    if (!config) { res.status(404).json({ error: 'not_configured', message: '请先保存平台配置' }); return; }
    const problem = validateIntegrationConfig(provider, config);
    if (problem) { res.status(400).json({ error: 'invalid_config', message: problem }); return; }
    const adif = typeof req.body?.adif === 'string' ? req.body.adif : '';
    const records = Array.isArray(req.body?.records) ? req.body.records.filter((x: unknown) => typeof x === 'string').slice(0, 30) as string[] : [];
    if (!adif && records.length === 0) {
      res.status(400).json({ error: 'empty_payload', message: '没有可上传的日志' });
      return;
    }
    const result = await uploadProvider(provider, config, { adif, records }, ctx.deps);
    setIntegrationState(ctx, me.id, provider, {
      status: result.ok ? 'ok' : 'error',
      lastError: result.ok ? null : result.message,
      touchSync: result.ok,
    });
    res.json({ ...result, integration: integrationView(ctx, me.id, provider) });
  }));

  router.post('/integrations/:provider/fetch', asyncHandler(async (req, res) => {
    const me = requireUser(res);
    const provider = providerFromParam(String(req.params.provider || ''));
    if (!provider) { res.status(404).json({ error: 'unknown_provider', message: '未知的平台' }); return; }
    const config = loadConfig(ctx, me.id, provider);
    if (!config) { res.status(404).json({ error: 'not_configured', message: '请先保存平台配置' }); return; }
    const problem = validateIntegrationConfig(provider, config);
    if (problem) { res.status(400).json({ error: 'invalid_config', message: problem }); return; }
    const since = typeof req.body?.since === 'string' ? req.body.since : undefined;
    const result = await fetchProvider(provider, config, { since }, ctx.deps);
    setIntegrationState(ctx, me.id, provider, {
      status: result.ok ? 'ok' : 'error',
      lastError: result.ok ? null : result.message,
      touchSync: result.ok,
    });
    res.json({ ...result, integration: integrationView(ctx, me.id, provider) });
  }));

  return router;
}

/** Deep copy of config with secrets intact; the name guards against accidental inclusion. */
function redactSecretsForStorage(config: IntegrationConfig): IntegrationConfig {
  return { ...config };
}

export { readString };

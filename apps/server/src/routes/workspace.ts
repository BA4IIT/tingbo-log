import { Router } from 'express';
import type { WorkspaceData } from '@tingbo/core';
import {
  makeUserAuth, nowIso, requireUser, type AppContext,
} from '../context.js';

interface WorkspaceRow {
  user_id: string;
  data_json: string;
  revision: number;
  qso_count: number;
  updated_at: string;
  synced_at: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function workspaceView(row: WorkspaceRow): Record<string, unknown> {
  return {
    data: JSON.parse(row.data_json),
    revision: Number(row.revision),
    qsoCount: Number(row.qso_count),
    updatedAt: row.updated_at,
    syncedAt: row.synced_at,
  };
}

/**
 * Validate and strip a workspace submitted by a user. QSO/log data is user
 * content, so it is kept verbatim; only the local Wavelog/Cloudlog key is
 * deliberately excluded from server storage.
 */
function normalizeWorkspacePayload(input: unknown): { data: WorkspaceData; qsoCount: number } | string {
  if (!isRecord(input)) return '缺少日志数据';
  if (!Array.isArray(input.qsos)) return '日志数据缺少 QSO 列表';
  if (!Array.isArray(input.logbooks) || input.logbooks.length === 0) return '日志数据至少需要一个日志本';
  if (!isRecord(input.profile)) return '日志数据缺少站台资料';
  if (!isRecord(input.preferences)) return '日志数据缺少偏好设置';
  if (input.awardApplications !== undefined && !isRecord(input.awardApplications)) return '奖项申请数据格式无效';
  if (input.cloudSync !== undefined && !isRecord(input.cloudSync)) return '云端同步状态格式无效';
  if (!input.qsos.every(isRecord)) return 'QSO 列表格式无效';
  if (!input.logbooks.every(isRecord)) return '日志本列表格式无效';
  const qsos = input.qsos as Array<Record<string, unknown>>;
  const logbooks = input.logbooks as Array<Record<string, unknown>>;
  if (!qsos.every((q) => typeof q.id === 'string' && q.id)) return 'QSO 缺少 id';
  if (!logbooks.every((lb) => typeof lb.id === 'string' && lb.id)) return '日志本缺少 id';

  const data: any = {
    ...input,
    schemaVersion: 1,
    profile: { ...(input.profile as Record<string, unknown>) },
    logbooks,
    qsos,
    awardApplications: isRecord(input.awardApplications) ? input.awardApplications : {},
    preferences: { ...(input.preferences as Record<string, unknown>) },
    ...(isRecord(input.cloudSync) ? { cloudSync: input.cloudSync } : {}),
    updatedAt: typeof input.updatedAt === 'string' && input.updatedAt ? input.updatedAt : nowIso(),
  };
  // Never store local-only secrets, even if a non-UI client forgot to strip them.
  delete data.cloud;

  return { data: data as WorkspaceData, qsoCount: qsos.length };
}

function parseBaseRevision(value: unknown): number | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return undefined;
}

function readWorkspace(ctx: AppContext, userId: string): WorkspaceRow | undefined {
  return ctx.db.prepare('SELECT * FROM user_workspaces WHERE user_id = ?').get(userId) as unknown as WorkspaceRow | undefined;
}

export function createWorkspaceRouter(ctx: AppContext): Router {
  const router = Router();
  const userAuth = makeUserAuth(ctx);

  router.get('/workspace', userAuth, (req, res) => {
    const me = requireUser(res);
    const row = readWorkspace(ctx, me.id);
    res.json({ workspace: row ? workspaceView(row) : null });
  });

  router.put('/workspace', userAuth, (req, res) => {
    const me = requireUser(res);
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body as Record<string, unknown> : null;
    if (!body) {
      res.status(400).json({ error: 'invalid_request', message: '请求体格式无效' });
      return;
    }
    const normalized = normalizeWorkspacePayload(body.data);
    if (typeof normalized === 'string') {
      res.status(400).json({ error: 'invalid_workspace', message: normalized });
      return;
    }
    const baseRevision = parseBaseRevision(body.baseRevision);
    if (baseRevision === undefined) {
      res.status(400).json({ error: 'invalid_request', message: 'baseRevision 必须是非负整数' });
      return;
    }

    const current = readWorkspace(ctx, me.id);
    if (current && (baseRevision === null || baseRevision !== Number(current.revision))) {
      res.status(409).json({
        error: 'workspace_conflict',
        message: '服务器上的日志已被其他设备更新，请合并后再保存',
      });
      return;
    }

    const revision = (current ? Number(current.revision) : 0) + 1;
    const now = nowIso();
    const dataJson = JSON.stringify(normalized.data);
    ctx.db.prepare(`
      INSERT INTO user_workspaces(user_id, data_json, revision, qso_count, updated_at, synced_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        data_json = excluded.data_json,
        revision = excluded.revision,
        qso_count = excluded.qso_count,
        updated_at = excluded.updated_at,
        synced_at = excluded.synced_at
    `).run(me.id, dataJson, revision, normalized.qsoCount, normalized.data.updatedAt, now);

    const saved = readWorkspace(ctx, me.id);
    res.json({ workspace: saved ? workspaceView(saved) : null });
  });

  return router;
}

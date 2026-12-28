import crypto from 'node:crypto';
import { Router } from 'express';
import {
  asyncHandler, getClientIp, makeAdminAuth, makeUserAuth, nowIso, readString, requireAdmin, requireUser,
  type AppContext, type UserRow,
} from '../context.js';
import { audit } from '../db.js';

interface NetSessionRow {
  id: string;
  owner_id: string;
  relay_callsign: string;
  control_ops_json: string;
  relay_params: string;
  start_time: string;
  status: 'active' | 'completed';
  end_time: string | null;
  created_at: string;
  updated_at: string;
}

interface NetEntryRow {
  id: number;
  session_id: string;
  callsign: string;
  qth: string;
  signal_report: string;
  equipment: string;
  antenna: string;
  power: string;
  logged_at: string;
  created_at: string;
  updated_at: string;
}

interface AdminNetSessionRow extends NetSessionRow {
  owner_username: string;
  owner_display_name: string;
  owner_callsign: string;
  owner_role: string;
  entry_count: number;
  last_entry_at: string | null;
}

function parseControlOps(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((v) => String(v)) : [];
  } catch {
    return [];
  }
}

function entryView(row: NetEntryRow): Record<string, unknown> {
  return {
    id: row.id,
    sessionId: row.session_id,
    callsign: row.callsign,
    qth: row.qth,
    signalReport: row.signal_report,
    equipment: row.equipment,
    antenna: row.antenna,
    power: row.power,
    loggedAt: row.logged_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function sessionView(row: NetSessionRow, entryCount?: number, lastEntryAt?: string | null): Record<string, unknown> {
  return {
    id: row.id,
    relayCallsign: row.relay_callsign,
    controlOps: parseControlOps(row.control_ops_json),
    relayParams: row.relay_params,
    startTime: row.start_time,
    status: row.status,
    endTime: row.end_time,
    entryCount: entryCount ?? undefined,
    lastEntryAt: lastEntryAt ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function ownerView(row: UserRow): Record<string, unknown> {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name || row.username,
    callsign: row.callsign || '',
    role: row.role || 'member',
  };
}

function parseControlOpsInput(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\n,，、;；]+/) : [];
  return [...new Set(raw.map((v) => readString(v, 24).toUpperCase()).filter(Boolean))];
}

function netOwnerGuard(ctx: AppContext, userId: string, sessionId: string): NetSessionRow | null {
  const row = ctx.db.prepare('SELECT * FROM net_sessions WHERE id = ? AND owner_id = ?').get(sessionId, userId) as unknown as NetSessionRow | undefined;
  return row || null;
}

export function createNetRouter(ctx: AppContext): Router {
  const router = Router();
  const userAuth = makeUserAuth(ctx);
  const adminAuth = makeAdminAuth(ctx);

  const requireRelay = (res: any): boolean => {
    const user = requireUser(res);
    if ((user.role || 'member') !== 'relay') {
      res.status(403).json({ error: 'relay_only', message: '只有中继台专用账户可以开启和使用台网点名登记' });
      return false;
    }
    return true;
  };

  // -------------------------------------------------------------------------
  // Relay-account net sessions
  // -------------------------------------------------------------------------
  router.get('/net-sessions', userAuth, (req, res) => {
    const me = requireUser(res);
    if (!requireRelay(res)) return;
    const status = readString(req.query.status, 16).toLowerCase();
    const where = status === 'active' || status === 'completed' ? 'AND s.status = ?' : '';
    const params: any[] = [me.id];
    if (where) params.push(status);
    const rows = ctx.db.prepare(`
      SELECT s.*,
        (SELECT COUNT(*) FROM net_entries e WHERE e.session_id = s.id) AS entry_count,
        (SELECT MAX(e.logged_at) FROM net_entries e WHERE e.session_id = s.id) AS last_entry_at
      FROM net_sessions s
      WHERE s.owner_id = ? ${where}
      ORDER BY CASE s.status WHEN 'active' THEN 0 ELSE 1 END, s.start_time DESC, s.created_at DESC
      LIMIT 200
    `).all(...params) as unknown as Array<NetSessionRow & { entry_count: number; last_entry_at: string | null }>;
    res.json({
      sessions: rows.map((row) => sessionView(row, Number(row.entry_count || 0), row.last_entry_at || null)),
    });
  });

  router.post('/net-sessions', userAuth, (req, res) => {
    const me = requireUser(res);
    if (!requireRelay(res)) return;
    const body = req.body || {};
    const relayCallsign = readString(body.relayCallsign, 30).toUpperCase();
    const controlOps = parseControlOpsInput(body.controlOps ?? body.controlOpsText);
    const relayParams = readString(body.relayParams, 1200);
    const startTimeRaw = readString(body.startTime, 40);
    if (!relayCallsign) {
      res.status(400).json({ error: 'invalid_relay_callsign', message: '请输入中继呼号' });
      return;
    }
    if (controlOps.length === 0) {
      res.status(400).json({ error: 'missing_control_ops', message: '请至少输入一个主控台呼号' });
      return;
    }
    if (controlOps.length > 12) {
      res.status(400).json({ error: 'too_many_control_ops', message: '主控台呼号最多 12 个' });
      return;
    }
    if (!relayParams) {
      res.status(400).json({ error: 'missing_relay_params', message: '请输入中继参数' });
      return;
    }
    const startDate = new Date(startTimeRaw);
    if (!startTimeRaw || Number.isNaN(startDate.getTime())) {
      res.status(400).json({ error: 'invalid_start_time', message: '点名开始时间格式无效' });
      return;
    }
    const id = `net_${crypto.randomBytes(10).toString('hex')}`;
    const now = nowIso();
    ctx.db.prepare(`
      INSERT INTO net_sessions(id, owner_id, relay_callsign, control_ops_json, relay_params, start_time, status, end_time, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?)
    `).run(id, me.id, relayCallsign, JSON.stringify(controlOps), relayParams, startDate.toISOString(), now, now);
    const row = ctx.db.prepare('SELECT * FROM net_sessions WHERE id = ?').get(id) as unknown as NetSessionRow;
    const view = sessionView(row, 0, null);
    const full = { ...view, owner: ownerView(me) };
    ctx.hub.notifyAdmins({ type: 'net.session', action: 'created', session: full });
    audit(ctx.db, 'user', me.id, 'user.net_session.create', { id, relayCallsign, controlOps, startTime: startDate.toISOString() }, getClientIp(req));
    res.status(201).json({ session: full });
  });

  router.get('/net-sessions/:id', userAuth, (req, res) => {
    const me = requireUser(res);
    if (!requireRelay(res)) return;
    const row = netOwnerGuard(ctx, me.id, String(req.params.id));
    if (!row) {
      res.status(404).json({ error: 'not_found', message: '点名场次不存在' });
      return;
    }
    const entries = ctx.db.prepare('SELECT * FROM net_entries WHERE session_id = ? ORDER BY id ASC').all(row.id) as unknown as NetEntryRow[];
    res.json({ session: { ...sessionView(row, entries.length, entries.length ? entries[entries.length - 1].logged_at : null), entries: entries.map(entryView) } });
  });

  router.post('/net-sessions/:id/complete', userAuth, (req, res) => {
    const me = requireUser(res);
    if (!requireRelay(res)) return;
    const row = netOwnerGuard(ctx, me.id, String(req.params.id));
    if (!row) {
      res.status(404).json({ error: 'not_found', message: '点名场次不存在' });
      return;
    }
    let updated = row;
    if (row.status !== 'completed') {
      const now = nowIso();
      ctx.db.prepare("UPDATE net_sessions SET status = 'completed', end_time = ?, updated_at = ? WHERE id = ?").run(now, now, row.id);
      updated = ctx.db.prepare('SELECT * FROM net_sessions WHERE id = ?').get(row.id) as unknown as NetSessionRow;
      audit(ctx.db, 'user', me.id, 'user.net_session.complete', { id: row.id, relayCallsign: row.relay_callsign }, getClientIp(req));
      ctx.hub.notifyAdmins({ type: 'net.session', action: 'completed', session: { ...sessionView(updated), owner: ownerView(me) } });
    }
    const entryCount = Number((ctx.db.prepare('SELECT COUNT(*) AS n FROM net_entries WHERE session_id = ?').get(updated.id) as unknown as { n: number }).n);
    res.json({ session: { ...sessionView(updated, entryCount, null), owner: ownerView(me) } });
  });

  router.post('/net-sessions/:id/entries', userAuth, (req, res) => {
    const me = requireUser(res);
    if (!requireRelay(res)) return;
    const row = netOwnerGuard(ctx, me.id, String(req.params.id));
    if (!row) {
      res.status(404).json({ error: 'not_found', message: '点名场次不存在' });
      return;
    }
    if (row.status !== 'active') {
      res.status(409).json({ error: 'session_completed', message: '该场点名已完成，不能再添加登记记录' });
      return;
    }
    const body = req.body || {};
    const callsign = readString(body.callsign, 24).toUpperCase();
    if (!callsign) {
      res.status(400).json({ error: 'invalid_callsign', message: '请输入呼号' });
      return;
    }
    const now = nowIso();
    const info = ctx.db.prepare(`
      INSERT INTO net_entries(session_id, callsign, qth, signal_report, equipment, antenna, power, logged_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      row.id, callsign, readString(body.qth, 80), readString(body.signalReport ?? body.signal, 40),
      readString(body.equipment, 100), readString(body.antenna, 100), readString(body.power, 40),
      now, now, now,
    );
    const entry = ctx.db.prepare('SELECT * FROM net_entries WHERE id = ?').get(Number(info.lastInsertRowid)) as unknown as NetEntryRow;
    const view = entryView(entry);
    ctx.db.prepare('UPDATE net_sessions SET updated_at = ? WHERE id = ?').run(now, row.id);
    ctx.hub.notifyAdmins({
      type: 'net.entry', action: 'created', sessionId: row.id, entry: view,
      session: { ...sessionView(row), owner: ownerView(me) },
    });
    res.status(201).json({ entry: view });
  });

  const updateEntry = (req: any, res: any) => {
    const me = requireUser(res);
    if (!requireRelay(res)) return;
    const row = netOwnerGuard(ctx, me.id, String(req.params.id));
    if (!row) {
      res.status(404).json({ error: 'not_found', message: '点名场次不存在' });
      return;
    }
    const entryId = Number(req.params.entryId);
    const entry = ctx.db.prepare('SELECT * FROM net_entries WHERE id = ? AND session_id = ?').get(entryId, row.id) as unknown as NetEntryRow | undefined;
    if (!entry) {
      res.status(404).json({ error: 'not_found', message: '登记记录不存在' });
      return;
    }
    const body = req.body || {};
    const updates: string[] = [];
    const params: any[] = [];
    if (body.callsign !== undefined) {
      const callsign = readString(body.callsign, 24).toUpperCase();
      if (!callsign) {
        res.status(400).json({ error: 'invalid_callsign', message: '呼号不能为空' });
        return;
      }
      updates.push('callsign = ?'); params.push(callsign);
    }
    if (body.qth !== undefined) { updates.push('qth = ?'); params.push(readString(body.qth, 80)); }
    if (body.signalReport !== undefined || body.signal !== undefined) {
      updates.push('signal_report = ?'); params.push(readString(body.signalReport ?? body.signal, 40));
    }
    if (body.equipment !== undefined) { updates.push('equipment = ?'); params.push(readString(body.equipment, 100)); }
    if (body.antenna !== undefined) { updates.push('antenna = ?'); params.push(readString(body.antenna, 100)); }
    if (body.power !== undefined) { updates.push('power = ?'); params.push(readString(body.power, 40)); }
    if (!updates.length) {
      res.status(400).json({ error: 'no_changes', message: '没有提供可修改的字段' });
      return;
    }
    updates.push('updated_at = ?'); params.push(nowIso());
    ctx.db.prepare(`UPDATE net_entries SET ${updates.join(', ')} WHERE id = ?`).run(...params, entry.id);
    const updated = ctx.db.prepare('SELECT * FROM net_entries WHERE id = ?').get(entry.id) as unknown as NetEntryRow;
    ctx.db.prepare('UPDATE net_sessions SET updated_at = ? WHERE id = ?').run(nowIso(), row.id);
    const view = entryView(updated);
    ctx.hub.notifyAdmins({
      type: 'net.entry', action: 'updated', sessionId: row.id, entry: view,
      session: { ...sessionView(row), owner: ownerView(me) },
    });
    res.json({ entry: view });
  };
  router.patch('/net-sessions/:id/entries/:entryId', userAuth, updateEntry);

  // -------------------------------------------------------------------------
  // Admin monitoring
  // -------------------------------------------------------------------------
  router.get('/admin/net-sessions', adminAuth, (req, res) => {
    const admin = requireAdmin(res);
    if (admin.role !== 'super' && admin.role !== 'admin') {
      res.status(403).json({ error: 'forbidden', message: '无权限' });
      return;
    }
    const status = readString(req.query.status, 16).toLowerCase();
    const where = status === 'active' || status === 'completed' ? 'WHERE s.status = ?' : '';
    const params: any[] = status === 'active' || status === 'completed' ? [status] : [];
    const rows = ctx.db.prepare(`
      SELECT s.*, u.username AS owner_username, u.display_name AS owner_display_name,
        u.callsign AS owner_callsign, u.role AS owner_role,
        (SELECT COUNT(*) FROM net_entries e WHERE e.session_id = s.id) AS entry_count,
        (SELECT MAX(e.logged_at) FROM net_entries e WHERE e.session_id = s.id) AS last_entry_at
      FROM net_sessions s
      JOIN users u ON u.id = s.owner_id
      ${where}
      ORDER BY CASE s.status WHEN 'active' THEN 0 ELSE 1 END, s.start_time DESC, s.created_at DESC
      LIMIT 200
    `).all(...params) as unknown as AdminNetSessionRow[];
    const activeCount = Number((ctx.db.prepare("SELECT COUNT(*) AS n FROM net_sessions WHERE status = 'active'").get() as unknown as { n: number }).n);
    res.json({
      sessions: rows.map((row) => ({
        ...sessionView(row, Number(row.entry_count || 0), row.last_entry_at),
        owner: {
          id: row.owner_id,
          username: row.owner_username,
          displayName: row.owner_display_name || row.owner_username,
          callsign: row.owner_callsign || '',
          role: row.owner_role || 'member',
        },
      })),
      activeCount,
    });
  });

  router.get('/admin/net-sessions/:id', adminAuth, (req, res) => {
    const id = String(req.params.id);
    const row = ctx.db.prepare(`
      SELECT s.*, u.username AS owner_username, u.display_name AS owner_display_name,
        u.callsign AS owner_callsign, u.role AS owner_role
      FROM net_sessions s
      JOIN users u ON u.id = s.owner_id
      WHERE s.id = ?
    `).get(id) as unknown as AdminNetSessionRow | undefined;
    if (!row) {
      res.status(404).json({ error: 'not_found', message: '点名场次不存在' });
      return;
    }
    const entries = ctx.db.prepare('SELECT * FROM net_entries WHERE session_id = ? ORDER BY id ASC').all(id) as unknown as NetEntryRow[];
    res.json({
      session: {
        ...sessionView(row, entries.length, entries[entries.length - 1]?.logged_at || null),
        owner: {
          id: row.owner_id,
          username: row.owner_username,
          displayName: row.owner_display_name || row.owner_username,
          callsign: row.owner_callsign || '',
          role: row.owner_role || 'member',
        },
        entries: entries.map(entryView),
      },
    });
  });

  return router;
}

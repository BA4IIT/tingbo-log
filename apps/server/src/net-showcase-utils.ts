import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AppContext, UserRow } from './context.js';
import { publicBaseUrl } from './config.js';

export interface NetSessionRow {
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

export interface NetEntryRow {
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

export interface NetShowcaseRow {
  id: string;
  session_id: string;
  owner_id: string;
  token: string;
  title: string;
  description: string;
  template_id: string | null;
  published: number;
  created_at: string;
  updated_at: string;
  published_at: string | null;
}

export interface CertificateTemplateRow {
  id: string;
  name: string;
  owner_id: string | null;
  owner_name: string;
  file_name: string;
  stored_name: string;
  mime: string;
  size: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface CertificateRequestRow {
  id: string;
  showcase_id: string;
  session_id: string;
  entry_id: number;
  callsign: string;
  qth: string;
  signal_report: string;
  equipment: string;
  antenna: string;
  power: string;
  logged_at: string;
  serial: string;
  template_id: string | null;
  created_at: string;
  issued_at: string;
}

export interface ShowcaseBundle {
  showcase: NetShowcaseRow;
  session: NetSessionRow;
  owner: UserRow | undefined;
  entries: NetEntryRow[];
}

export const CERT_TEMPLATE_MAX_BYTES = 8 * 1024 * 1024;
export const CERT_TEMPLATE_EXTENSIONS: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

export function controlOpsOf(session: Pick<NetSessionRow, 'control_ops_json'>): string[] {
  try {
    const parsed = JSON.parse(session.control_ops_json);
    return Array.isArray(parsed) ? parsed.map((v) => String(v)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function showcaseDefaultTitle(session: Pick<NetSessionRow, 'relay_callsign' | 'start_time'>): string {
  return `${session.relay_callsign} 业余中继台点名活动`;
}

export function formatBeijingTime(value: string | Date | null | undefined, withSeconds = false): string {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  const base = `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
  return withSeconds ? `${base}:${get('second')}` : base;
}

export function showcaseUrl(ctx: AppContext, req: Parameters<typeof publicBaseUrl>[0], token: string): string {
  return `${publicBaseUrl(req, ctx.config)}/n/${encodeURIComponent(token)}`;
}

export function showcaseView(ctx: AppContext, req: Parameters<typeof publicBaseUrl>[0], row: NetShowcaseRow, session: NetSessionRow, owner?: UserRow): Record<string, unknown> {
  const counts = ctx.db.prepare('SELECT COUNT(*) AS n FROM certificate_requests WHERE showcase_id = ?').get(row.id) as unknown as { n: number };
  const template = row.template_id
    ? ctx.db.prepare('SELECT id, name FROM certificate_templates WHERE id = ?').get(row.template_id) as unknown as { id: string; name: string } | undefined
    : undefined;
  return {
    id: row.id,
    sessionId: row.session_id,
    ownerId: row.owner_id,
    token: row.token,
    title: row.title || showcaseDefaultTitle(session),
    description: row.description || '',
    templateId: row.template_id,
    templateName: template?.name || '',
    published: Boolean(row.published),
    publicUrl: showcaseUrl(ctx, req, row.token),
    certificateRequestCount: Number(counts?.n || 0),
    session: {
      id: session.id,
      relayCallsign: session.relay_callsign,
      controlOps: controlOpsOf(session),
      relayParams: session.relay_params,
      startTime: session.start_time,
      endTime: session.end_time,
      status: session.status,
    },
    owner: owner ? {
      id: owner.id, username: owner.username, displayName: owner.display_name || owner.username,
      callsign: owner.callsign || '', role: owner.role || 'member',
    } : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at,
  };
}

export function loadSession(ctx: AppContext, sessionId: string): NetSessionRow | undefined {
  return ctx.db.prepare('SELECT * FROM net_sessions WHERE id = ?').get(sessionId) as unknown as NetSessionRow | undefined;
}

export function loadShowcase(ctx: AppContext, id: string): NetShowcaseRow | undefined {
  return ctx.db.prepare('SELECT * FROM net_showcases WHERE id = ?').get(id) as unknown as NetShowcaseRow | undefined;
}

export function loadShowcaseByToken(ctx: AppContext, token: string, publishedOnly = true): NetShowcaseRow | undefined {
  return ctx.db.prepare(`SELECT * FROM net_showcases WHERE token = ? ${publishedOnly ? 'AND published = 1' : ''}`).get(token) as unknown as NetShowcaseRow | undefined;
}

export function loadOwner(ctx: AppContext, id: string): UserRow | undefined {
  return ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as UserRow | undefined;
}

export function loadShowcaseBundleByToken(ctx: AppContext, token: string, options: { publishedOnly?: boolean; q?: string } = {}): ShowcaseBundle | null {
  const showcase = loadShowcaseByToken(ctx, token, options.publishedOnly !== false);
  if (!showcase) return null;
  const session = loadSession(ctx, showcase.session_id);
  if (!session) return null;
  const owner = loadOwner(ctx, showcase.owner_id);
  const q = String(options.q || '').trim();
  const params: any[] = [session.id];
  let where = 'WHERE session_id = ?';
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    where += " AND (callsign LIKE ? ESCAPE '\\' OR qth LIKE ? ESCAPE '\\' OR signal_report LIKE ? ESCAPE '\\' OR equipment LIKE ? ESCAPE '\\' OR antenna LIKE ? ESCAPE '\\' OR power LIKE ? ESCAPE '\\')";
    params.push(like, like, like, like, like, like);
  }
  const entries = ctx.db.prepare(`SELECT * FROM net_entries ${where} ORDER BY id ASC LIMIT 1000`).all(...params) as unknown as NetEntryRow[];
  return { showcase, session, owner, entries };
}

export function loadShowcaseBundle(ctx: AppContext, showcase: NetShowcaseRow): ShowcaseBundle | null {
  const session = loadSession(ctx, showcase.session_id);
  if (!session) return null;
  return { showcase, session, owner: loadOwner(ctx, showcase.owner_id), entries: loadEntries(ctx, session.id) };
}

export function loadEntries(ctx: AppContext, sessionId: string): NetEntryRow[] {
  return ctx.db.prepare('SELECT * FROM net_entries WHERE session_id = ? ORDER BY id ASC').all(sessionId) as unknown as NetEntryRow[];
}

export function loadAllShowcases(ctx: AppContext): NetShowcaseRow[] {
  return ctx.db.prepare('SELECT * FROM net_showcases ORDER BY created_at DESC').all() as unknown as NetShowcaseRow[];
}

export function loadTemplates(ctx: AppContext, ownerId?: string | null): CertificateTemplateRow[] {
  if (ownerId === null) return ctx.db.prepare('SELECT * FROM certificate_templates ORDER BY created_at DESC').all() as unknown as CertificateTemplateRow[];
  if (ownerId === undefined) return ctx.db.prepare('SELECT * FROM certificate_templates WHERE owner_id IS NULL ORDER BY created_at DESC').all() as unknown as CertificateTemplateRow[];
  return ctx.db.prepare('SELECT * FROM certificate_templates WHERE owner_id IS NULL OR owner_id = ? ORDER BY CASE WHEN owner_id IS NULL THEN 0 ELSE 1 END, created_at DESC')
    .all(ownerId) as unknown as CertificateTemplateRow[];
}

export function loadTemplate(ctx: AppContext, id: string | null | undefined): CertificateTemplateRow | undefined {
  if (!id) return undefined;
  return ctx.db.prepare('SELECT * FROM certificate_templates WHERE id = ?').get(id) as unknown as CertificateTemplateRow | undefined;
}

export function resolveShowcaseTemplate(ctx: AppContext, showcase: NetShowcaseRow): CertificateTemplateRow | undefined {
  if (showcase.template_id) {
    const t = loadTemplate(ctx, showcase.template_id);
    if (t) return t;
  }
  const global = ctx.db.prepare('SELECT * FROM certificate_templates WHERE owner_id IS NULL ORDER BY created_at DESC LIMIT 1').get() as unknown as CertificateTemplateRow | undefined;
  if (global) return global;
  return ctx.db.prepare('SELECT * FROM certificate_templates WHERE owner_id = ? ORDER BY created_at DESC LIMIT 1').get(showcase.owner_id) as unknown as CertificateTemplateRow | undefined;
}

export function templateFilePath(ctx: AppContext, template: CertificateTemplateRow): string {
  return path.join(ctx.config.uploadDir, 'cert-templates', path.basename(template.stored_name));
}

export function templateView(row: CertificateTemplateRow): Record<string, unknown> {
  return {
    id: row.id, name: row.name, ownerId: row.owner_id, ownerName: row.owner_name || '',
    fileName: row.file_name, mime: row.mime, size: Number(row.size || 0), createdBy: row.created_by || '',
    isGlobal: !row.owner_id, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

export function makeSerial(date = new Date()): string {
  const ymd = date.toISOString().slice(0, 10).replace(/-/g, '');
  return `TB-${ymd}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export function createCertificateRequest(
  ctx: AppContext,
  bundle: { showcase: NetShowcaseRow; session: NetSessionRow },
  entry: NetEntryRow,
  template: CertificateTemplateRow | undefined,
): CertificateRequestRow {
  const now = new Date().toISOString();
  let serial = makeSerial();
  for (let i = 0; i < 5; i++) {
    const exists = ctx.db.prepare('SELECT 1 AS ok FROM certificate_requests WHERE serial = ?').get(serial);
    if (!exists) break;
    serial = makeSerial();
  }
  const id = `crt_${crypto.randomBytes(10).toString('hex')}`;
  ctx.db.prepare(`
    INSERT INTO certificate_requests(id, showcase_id, session_id, entry_id, callsign, qth, signal_report, equipment, antenna, power, logged_at, serial, template_id, created_at, issued_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, bundle.showcase.id, bundle.session.id, entry.id, entry.callsign, entry.qth || '', entry.signal_report || '',
    entry.equipment || '', entry.antenna || '', entry.power || '', entry.logged_at, serial, template?.id || null, now, now,
  );
  return ctx.db.prepare('SELECT * FROM certificate_requests WHERE id = ?').get(id) as unknown as CertificateRequestRow;
}

// ---------------------------------------------------------------------------
// Certificate SVG
// ---------------------------------------------------------------------------

function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function visualLength(value: string): number {
  let n = 0;
  for (const ch of value) n += /[\u0000-\u00ff]/.test(ch) ? 1 : 2;
  return n;
}

function wrapVisual(text: string, maxUnits: number, maxLines = 2): string[] {
  const src = String(text || '').trim();
  if (!src) return [''];
  const lines: string[] = [];
  let current = '';
  let currentLen = 0;
  for (const ch of src) {
    const w = /[\u0000-\u00ff]/.test(ch) ? 1 : 2;
    if (current && currentLen + w > maxUnits) {
      lines.push(current);
      if (lines.length >= maxLines) break;
      current = ch;
      currentLen = w;
    } else {
      current += ch;
      currentLen += w;
    }
  }
  if (lines.length < maxLines) lines.push(current);
  else if (current && lines.length === maxLines) {
    const last = lines[maxLines - 1];
    if (visualLength(last + current) > maxUnits) lines[maxLines - 1] = `${last.slice(0, Math.max(0, last.length - 1))}…`;
  }
  return lines.slice(0, maxLines);
}

function fitOne(value: string, maxUnits: number): string {
  const src = String(value || '').trim();
  if (visualLength(src) <= maxUnits) return src;
  let out = '';
  let n = 0;
  for (const ch of src) {
    const w = /[\u0000-\u00ff]/.test(ch) ? 1 : 2;
    if (n + w > maxUnits - 1) break;
    out += ch;
    n += w;
  }
  return `${out}…`;
}

export function buildCertificateSvg(
  ctx: AppContext,
  bundle: { showcase: NetShowcaseRow; session: NetSessionRow; owner?: UserRow },
  request: CertificateRequestRow,
): string {
  const template = (request.template_id ? loadTemplate(ctx, request.template_id) : undefined) || resolveShowcaseTemplate(ctx, bundle.showcase);
  let bgData = '';
  let bgMime = '';
  if (template) {
    const file = templateFilePath(ctx, template);
    try {
      if (fs.existsSync(file)) {
        bgData = fs.readFileSync(file).toString('base64');
        bgMime = template.mime || 'image/png';
      }
    } catch { /* fall back to the built-in design */ }
  }
  const title = bundle.showcase.title || showcaseDefaultTitle(bundle.session);
  const controls = controlOpsOf(bundle.session).join('、') || '—';
  const callsign = request.callsign || '';
  const netLines = wrapVisual(title, 40, 2);
  const issued = formatBeijingTime(request.issued_at, false);
  const bg = bgData
    ? `<image href="data:${escapeXml(bgMime)};base64,${bgData}" x="0" y="0" width="1600" height="1131" preserveAspectRatio="xMidYMid slice"/>`
    : `<defs>
        <linearGradient id="outer" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#062330"/><stop offset="0.5" stop-color="#0b3d4a"/><stop offset="1" stop-color="#071a26"/>
        </linearGradient>
        <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#f3d99a"/><stop offset="0.5" stop-color="#c59a55"/><stop offset="1" stop-color="#f2e3b6"/>
        </linearGradient>
        <pattern id="waves" width="180" height="72" patternUnits="userSpaceOnUse">
          <path d="M0 42 C30 12, 60 72, 90 42 S150 12, 180 42" fill="none" stroke="#2a7e86" stroke-opacity="0.16" stroke-width="2"/>
        </pattern>
      </defs>
      <rect width="1600" height="1131" fill="url(#outer)"/>
      <rect width="1600" height="1131" fill="url(#waves)"/>
      <rect x="52" y="52" width="1496" height="1027" rx="30" fill="none" stroke="#c59a55" stroke-width="3"/>
      <rect x="72" y="72" width="1456" height="987" rx="22" fill="none" stroke="#f3d99a" stroke-opacity="0.44" stroke-width="1.5"/>`;
  const textLines = (lines: string[], x: number, y: number, lineHeight: number, attrs: string): string => lines.map((line, idx) => `<text x="${x}" y="${y + idx * lineHeight}" ${attrs}>${escapeXml(line)}</text>`).join('');
  const label = (x: number, y: number, text: string): string => `<text x="${x}" y="${y}" font-size="20" fill="#63717a" font-family="Microsoft YaHei, Noto Sans SC, sans-serif">${escapeXml(text)}</text>`;
  const value = (x: number, y: number, text: string, max = 26): string => `<text x="${x}" y="${y}" font-size="24" font-weight="700" fill="#0b3443" font-family="Microsoft YaHei, Noto Sans SC, sans-serif">${escapeXml(fitOne(text, max))}</text>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1131" viewBox="0 0 1600 1131" role="img" aria-label="通联证书 ${escapeXml(callsign)}">
  ${bg}
  <rect x="145" y="155" width="1310" height="820" rx="28" fill="#fffdf6" fill-opacity="0.93" stroke="#c7a363" stroke-width="2"/>
  <text x="800" y="226" text-anchor="middle" font-size="21" letter-spacing="4" fill="#9b7a3f" font-family="Microsoft YaHei, Noto Sans SC, sans-serif">听波日志 · TINGBOLOG · AMATEUR RADIO NET</text>
  <text x="800" y="306" text-anchor="middle" font-size="64" font-weight="800" fill="#082b3b" font-family="Microsoft YaHei, Noto Sans SC, serif">通联证书</text>
  <text x="800" y="343" text-anchor="middle" font-size="19" letter-spacing="6" fill="#8a6a39" font-family="Georgia, serif">CERTIFICATE OF PARTICIPATION</text>
  <text x="800" y="411" text-anchor="middle" font-size="29" fill="#3b4a52" font-family="Microsoft YaHei, Noto Sans SC, sans-serif">兹 证 明</text>
  <text x="800" y="505" text-anchor="middle" font-size="88" font-weight="800" fill="#0a4152" font-family="Consolas, 'Courier New', monospace" letter-spacing="4">${escapeXml(callsign)}</text>
  ${netLines.length > 1
    ? `<text x="800" y="567" text-anchor="middle" font-size="25" fill="#37444b" font-family="Microsoft YaHei, Noto Sans SC, sans-serif">参加了《${escapeXml(netLines[0])}</text><text x="800" y="602" text-anchor="middle" font-size="25" fill="#37444b" font-family="Microsoft YaHei, Noto Sans SC, sans-serif">${escapeXml(netLines[1])}》台网点名活动</text>`
    : `<text x="800" y="580" text-anchor="middle" font-size="25" fill="#37444b" font-family="Microsoft YaHei, Noto Sans SC, sans-serif">参加了《${escapeXml(netLines[0])}》台网点名活动</text>`}
  <line x1="280" y1="629" x2="1320" y2="629" stroke="#d6c6a7" stroke-width="1.2"/>
  ${label(285, 676, '中继台')}${value(390, 676, bundle.session.relay_callsign || '—', 18)}
  ${label(760, 676, '主控台')}${value(865, 676, controls, 29)}
  ${label(285, 724, 'QTH')}${value(390, 724, request.qth || '—', 18)}
  ${label(760, 724, '信号报告')}${value(865, 724, request.signal_report || '—', 18)}
  ${label(285, 772, '设备')}${value(390, 772, request.equipment || '—', 18)}
  ${label(760, 772, '天馈')}${value(865, 772, request.antenna || '—', 18)}
  ${label(285, 820, '功率')}${value(390, 820, request.power || '—', 18)}
  ${label(760, 820, '登记时间')}${value(865, 820, `${formatBeijingTime(request.logged_at, false)} UTC+8`, 30)}
  ${label(285, 912, '证书编号')}${value(390, 912, request.serial, 24)}
  ${label(760, 912, '签发日期')}${value(865, 912, issued, 20)}
  <circle cx="1408" cy="820" r="62" fill="none" stroke="#b54c40" stroke-opacity="0.64" stroke-width="3"/>
  <circle cx="1408" cy="820" r="52" fill="none" stroke="#b54c40" stroke-opacity="0.36" stroke-width="1.5"/>
  <text x="1408" y="810" text-anchor="middle" font-size="20" fill="#b54c40" font-family="Microsoft YaHei, Noto Sans SC, sans-serif">听波日志</text>
  <text x="1408" y="838" text-anchor="middle" font-size="14" fill="#b54c40" font-family="Microsoft YaHei, Noto Sans SC, sans-serif">通联纪念</text>
  <text x="800" y="1001" text-anchor="middle" font-size="16" fill="#58656b" font-family="Microsoft YaHei, Noto Sans SC, sans-serif">本证书由听波日志台网点名登记信息自动生成 · ${escapeXml(`${bundle.session.relay_callsign || ''} 中继台`)}</text>
</svg>`;
}

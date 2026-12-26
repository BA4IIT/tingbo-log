import {
  adifDateToIso, bandFromFrequency, normalizeBand, normalizeCall, normalizeTime, parseAdif, utcDate,
  type ProviderConfirmation, type ProviderConfirmation as Confirmation, type QslProvider,
} from '@tingbo/core';

export type ProviderName = 'lotw' | 'eqsl' | 'qrz' | 'clublog' | 'cloud';

export interface IntegrationConfig {
  username?: string;
  password?: string;
  callsign?: string;
  apiKey?: string;
  apiToken?: string;
  kind?: 'wavelog' | 'cloudlog';
  baseUrl?: string;
  stationProfileId?: string;
  apiPath?: string;
}

export interface ProviderDeps {
  fetchImpl: typeof fetch;
  appVersion: string;
  sleep?: (ms: number) => Promise<void>;
  /** Club Log polling interval (docs require >= 5 s). */
  clublogPollMs?: number;
  timeoutMs?: number;
}

export interface TestResult { ok: boolean; message: string }
export interface UploadResult {
  ok: boolean;
  message: string;
  successCount?: number;
  failCount?: number;
  added?: number;
  total?: number;
  warnings?: string[];
  errors?: string[];
  items?: Array<{ ok: boolean; message: string }>;
  uploadId?: string | null;
  queued?: boolean;
  testMode?: boolean;
}
export interface FetchResult {
  ok: boolean;
  message: string;
  confirmations: ProviderConfirmation[];
  rawCount?: number;
}

const QRZ_API = 'https://logbook.qrz.com/api';
const LOTW_REPORT = 'https://lotw.arrl.org/lotwuser/lotwreport.adi';
const EQSL_UPLOAD = 'https://www.eqsl.cc/qslcard/ImportADIF.cfm';
const EQSL_INBOX = 'https://www.eqsl.cc/qslcard/DownloadInBox.cfm';
const CLUBLOG_API = 'https://clublog.org/api/v1';

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function userAgent(callsign: string | undefined, appVersion: string): string {
  const call = (callsign || '').trim().toUpperCase();
  return `TingboLog/${appVersion}${call ? ` (${call})` : ''}`;
}

async function fetchWithTimeout(fetchImpl: typeof fetch, url: string, init: RequestInit, timeoutMs = 30_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function stripHtml(input: string): string {
  return (input || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

function snippet(input: string, max = 240): string {
  const s = stripHtml(input);
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function parseJsonSafe(text: string): any {
  try { return JSON.parse(text); } catch { return null; }
}

function isoFromDateValue(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'number') {
    const d = new Date(value > 1e12 ? value : value * 1000);
    return Number.isNaN(d.getTime()) ? undefined : utcDate(d);
  }
  const s = String(value).trim();
  if (/^\d{8}$/.test(s)) return adifDateToIso(s);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? undefined : utcDate(d);
}

function isoDateTimeFromValue(value: unknown): { date: string; time: string } | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const s = String(value).trim();
  // "YYYY-MM-DD HH:MM:SS" or ISO 8601
  const isoish = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?/.test(s) ? s.replace(' ', 'T') + (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? '' : 'Z') : s;
  const d = new Date(isoish);
  if (Number.isNaN(d.getTime())) return undefined;
  return { date: utcDate(d), time: normalizeTime(`${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}${String(d.getUTCSeconds()).padStart(2, '0')}`) };
}

function safeDecodeURIComponent(value: string): string {
  try { return decodeURIComponent(value); } catch { return value; }
}

// ---------------------------------------------------------------------------
// ADIF -> confirmations
// ---------------------------------------------------------------------------

/** Convert an ADIF confirmation report into provider confirmation records. */
export function adifTextToConfirmations(
  adifText: string,
  source: Exclude<QslProvider, 'paper'>,
  options: { requireQslFlag?: boolean } = {},
): { confirmations: ProviderConfirmation[]; rawCount: number; warnings: string[] } {
  const parsed = parseAdif(adifText);
  const confirmations: ProviderConfirmation[] = [];
  for (const rec of parsed.records) {
    const f = rec.fields;
    const call = normalizeCall(f.CALL);
    const date = adifDateToIso(f.QSO_DATE || '');
    if (!call || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (options.requireQslFlag) {
      const flag = (f.QSL_RCVD || f.LOTW_QSL_RCVD || f.EQSL_QSL_RCVD || '').toUpperCase();
      if (flag !== 'Y') continue;
    }
    const freq = Number(f.FREQ);
    const band = normalizeBand(f.BAND || bandFromFrequency(Number.isFinite(freq) ? freq : undefined));
    const mode = (f.MODE || f.APP_LoTW_MODE || '').toUpperCase();
    const qslDateRaw = f.QSLRDATE || f.LOTW_QSLRDATE || f.EQSL_QSLRDATE || f.APP_QRZLOG_QSL_DATE || '';
    const qslDate = adifDateToIso(qslDateRaw || '') || undefined;
    confirmations.push({
      source,
      call,
      qsoDate: date,
      ...(f.TIME_ON ? { timeOn: normalizeTime(f.TIME_ON) } : {}),
      ...(band ? { band } : {}),
      ...(mode ? { mode } : {}),
      ...(qslDate ? { qslDate: /^\d{4}-\d{2}-\d{2}$/.test(qslDate) ? qslDate : undefined } : {}),
    });
  }
  return { confirmations, rawCount: parsed.records.length, warnings: [...parsed.warnings, ...parsed.errors] };
}

// ---------------------------------------------------------------------------
// LoTW
// ---------------------------------------------------------------------------

function lotwSinceParam(since?: string): string {
  if (!since) return '';
  const d = new Date(since);
  if (Number.isNaN(d.getTime())) return '';
  return `${utcDate(d)} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')}`;
}

async function fetchLotw(config: IntegrationConfig, deps: ProviderDeps, since?: string): Promise<FetchResult> {
  if (!config.username || !config.password) return { ok: false, message: '请先配置 LoTW 用户名和密码', confirmations: [] };
  const params = new URLSearchParams({
    login: config.username,
    password: config.password,
    qso_query: '1',
    qso_qsl: 'yes',
    qso_qsldetail: 'yes',
    qso_withown: 'yes',
  });
  const sinceParam = lotwSinceParam(since);
  if (sinceParam) params.set('qso_qslsince', sinceParam);
  let res: Response;
  try {
    res = await fetchWithTimeout(deps.fetchImpl, `${LOTW_REPORT}?${params.toString()}`, {
      method: 'GET',
      headers: { 'User-Agent': userAgent(config.callsign, deps.appVersion), Accept: 'text/plain, text/html' },
    }, deps.timeoutMs ?? 45_000);
  } catch (err: any) {
    return { ok: false, message: `连接 LoTW 失败：${err?.name === 'AbortError' ? '请求超时' : '网络错误'}`, confirmations: [] };
  }
  const text = await res.text();
  if (res.status !== 200) {
    return { ok: false, message: `LoTW 返回 HTTP ${res.status}，请检查账号或稍后重试`, confirmations: [] };
  }
  if (!/<EOH>/i.test(text)) {
    const plain = stripHtml(text);
    const hint = /password|login|invalid|error|denied/i.test(plain) ? '用户名或密码可能有误' : '返回内容不是 ADIF（可能是维护页面或登录失败）';
    return { ok: false, message: `LoTW 查询失败：${hint}`, confirmations: [] };
  }
  const { confirmations, rawCount, warnings } = adifTextToConfirmations(text, 'lotw', { requireQslFlag: true });
  const unknown = warnings.filter((w) => /HTML|无效/.test(w));
  return {
    ok: true,
    message: rawCount === 0 ? 'LoTW 没有新的确认记录' : `从 LoTW 获取 ${confirmations.length} 条确认`,
    confirmations,
    rawCount,
  };
}

// ---------------------------------------------------------------------------
// eQSL
// ---------------------------------------------------------------------------

export interface EqslImportResult {
  ok: boolean;
  added: number;
  total: number;
  messages: string[];
  errors: string[];
  warnings: string[];
}

export function parseEqslImportResult(html: string): EqslImportResult {
  const text = stripHtml(html);
  const addedMatch = /Result:\s*(\d+)\s*out of\s*(\d+)\s*records added/i.exec(text);
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const errors: string[] = [];
  const warnings: string[] = [];
  const messages: string[] = [];
  for (const line of lines) {
    if (/^Error:/i.test(line)) errors.push(line);
    else if (/^Warning:/i.test(line)) warnings.push(line);
    else if (/^(Caution|Information):/i.test(line)) messages.push(line);
  }
  if (!addedMatch) {
    return { ok: false, added: 0, total: 0, messages, errors: errors.length ? errors : ['eQSL 返回页面中没有导入结果'], warnings };
  }
  const added = Number(addedMatch[1]);
  const total = Number(addedMatch[2]);
  const fatal = errors.length > 0;
  return { ok: !fatal && added > 0, added, total, messages, errors, warnings };
}

async function uploadEqsl(config: IntegrationConfig, adif: string, deps: ProviderDeps): Promise<UploadResult> {
  if (!config.username || !config.password) return { ok: false, message: '请先配置 eQSL 用户名和密码' };
  if (!/<EOR>/i.test(adif)) return { ok: false, message: 'eQSL 要求上传的 ADIF 包含完整记录（缺少 <EOR>）' };
  const form = new URLSearchParams();
  form.set('EQSL_USER', config.username);
  form.set('EQSL_PSWD', config.password);
  form.set('ADIFData', adif);
  let res: Response;
  try {
    res = await fetchWithTimeout(deps.fetchImpl, EQSL_UPLOAD, {
      method: 'POST',
      headers: {
        'User-Agent': userAgent(config.callsign, deps.appVersion),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    }, deps.timeoutMs ?? 60_000);
  } catch (err: any) {
    return { ok: false, message: `连接 eQSL 失败：${err?.name === 'AbortError' ? '请求超时' : '网络错误'}` };
  }
  const html = await res.text();
  if (res.status !== 200) return { ok: false, message: `eQSL 返回 HTTP ${res.status}` };
  const parsed = parseEqslImportResult(html);
  const detail = [...parsed.errors, ...parsed.warnings].slice(0, 4).join('；');
  return {
    ok: parsed.ok,
    message: parsed.total > 0
      ? `eQSL 接收 ${parsed.added}/${parsed.total} 条${parsed.errors.length ? `（${detail}）` : parsed.warnings.length ? `（${detail}）` : ''}`
      : parsed.errors[0] || 'eQSL 返回异常，未解析到导入结果',
    added: parsed.added,
    total: parsed.total,
    warnings: [...parsed.warnings, ...parsed.messages],
    errors: parsed.errors,
  };
}

export function findEqslAdifLinks(html: string): string[] {
  const links: string[] = [];
  const re = /href\s*=\s*["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const href = m[1].replace(/&amp;/g, '&');
    if (/\.(adi|txt)(\?|#|$)/i.test(href)) links.push(href);
  }
  return links;
}

async function fetchEqsl(config: IntegrationConfig, deps: ProviderDeps, since?: string): Promise<FetchResult> {
  if (!config.username || !config.password) return { ok: false, message: '请先配置 eQSL 用户名和密码', confirmations: [] };
  const params = new URLSearchParams({ UserName: config.username, Password: config.password });
  if (since) {
    const d = new Date(since);
    if (!Number.isNaN(d.getTime())) {
      const pad = (n: number, w = 2) => String(n).padStart(w, '0');
      params.set('RcvdSince', `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`);
    }
  }
  let pageRes: Response;
  try {
    pageRes = await fetchWithTimeout(deps.fetchImpl, `${EQSL_INBOX}?${params.toString()}`, {
      method: 'GET',
      headers: { 'User-Agent': userAgent(config.callsign, deps.appVersion), Accept: 'text/html,text/plain' },
    }, deps.timeoutMs ?? 45_000);
  } catch (err: any) {
    return { ok: false, message: `连接 eQSL 失败：${err?.name === 'AbortError' ? '请求超时' : '网络错误'}`, confirmations: [] };
  }
  const html = await pageRes.text();
  if (pageRes.status !== 200) return { ok: false, message: `eQSL 返回 HTTP ${pageRes.status}`, confirmations: [] };
  if (!/Your ADIF log file has been built/i.test(html) && !findEqslAdifLinks(html).length) {
    const plain = stripHtml(html);
    const hint = /password|login|invalid|error|denied|no match/i.test(plain) ? '用户名或密码可能有误，或暂时没有可下载的 InBox 记录' : '未生成 ADIF 下载链接';
    return { ok: false, message: `eQSL InBox 下载失败：${hint}`, confirmations: [] };
  }
  const links = findEqslAdifLinks(html);
  const adiLink = links.find((l) => /\.adi(\?|#|$)/i.test(l)) || links[0];
  if (!adiLink) return { ok: false, message: 'eQSL 页面中没有 ADIF 下载链接', confirmations: [] };
  let fileUrl: string;
  try {
    fileUrl = new URL(adiLink, EQSL_INBOX).toString();
  } catch {
    return { ok: false, message: 'eQSL ADIF 下载链接格式无效', confirmations: [] };
  }
  let adifRes: Response;
  try {
    adifRes = await fetchWithTimeout(deps.fetchImpl, fileUrl, {
      method: 'GET',
      headers: { 'User-Agent': userAgent(config.callsign, deps.appVersion) },
    }, deps.timeoutMs ?? 45_000);
  } catch {
    return { ok: false, message: '下载 eQSL ADIF 失败（网络错误）', confirmations: [] };
  }
  const adif = await adifRes.text();
  if (!/<EOH>/i.test(adif)) return { ok: false, message: 'eQSL 返回的下载文件不是有效 ADIF', confirmations: [] };
  const { confirmations: raw, rawCount } = adifTextToConfirmations(adif, 'eqsl');
  // InBox records are incoming eQSLs.  Matching client QSOs are confirmed even if a
  // record lacks the EQSL_QSL_RCVD flag.
  const confirmations = raw.map((c) => ({ ...c, qslDate: c.qslDate || utcDate() }));
  return {
    ok: true,
    message: rawCount === 0 ? 'eQSL InBox 没有记录' : `从 eQSL InBox 获取 ${rawCount} 条记录`,
    confirmations,
    rawCount,
  };
}

// ---------------------------------------------------------------------------
// QRZ Logbook
// ---------------------------------------------------------------------------

export interface QrzParsedResponse {
  result?: string;
  reason?: string;
  count?: number;
  logid?: string;
  logids?: string;
  data?: string;
  adif?: string;
  fields: Record<string, string>;
}

export function parseQrzResponse(text: string): QrzParsedResponse {
  const src = (text || '').trim();
  const fields: Record<string, string> = {};
  const out: QrzParsedResponse = { fields };
  const adifIdx = src.search(/(?:^|&)ADIF=/);
  const head = adifIdx >= 0 ? src.slice(0, adifIdx) : src;
  for (const part of head.split('&')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).toUpperCase();
    const value = safeDecodeURIComponent(part.slice(eq + 1));
    fields[key] = value;
  }
  if (adifIdx >= 0) {
    const raw = src.slice(adifIdx + (src[adifIdx] === '&' ? 1 : 0) + 5);
    const decodedA = safeDecodeURIComponent(raw);
    const decodedB = safeDecodeURIComponent(raw.replace(/\+/g, ' '));
    const aParsed = parseAdif(decodedA);
    const bParsed = parseAdif(decodedB);
    out.adif = bParsed.records.length > aParsed.records.length ? decodedB : decodedA;
  }
  out.result = fields.RESULT;
  out.reason = fields.REASON;
  out.count = fields.COUNT !== undefined ? Number(fields.COUNT) : undefined;
  out.logid = fields.LOGID;
  out.logids = fields.LOGIDS;
  out.data = fields.DATA;
  return out;
}

async function uploadQrz(config: IntegrationConfig, records: string[], deps: ProviderDeps): Promise<UploadResult> {
  if (!config.apiKey) return { ok: false, message: '请先配置 QRZ Logbook API Key' };
  if (!Array.isArray(records) || records.length === 0) return { ok: false, message: '没有可上传的记录（QRZ 每次仅支持单条 ADIF）' };
  const batch = records.slice(0, 30);
  const items: Array<{ ok: boolean; message: string }> = [];
  let successCount = 0;
  let failCount = 0;
  for (const record of batch) {
    const form = new URLSearchParams({ KEY: config.apiKey, ACTION: 'INSERT', ADIF: record });
    try {
      const res = await fetchWithTimeout(deps.fetchImpl, QRZ_API, {
        method: 'POST',
        headers: {
          'User-Agent': userAgent(config.callsign, deps.appVersion),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      }, deps.timeoutMs ?? 30_000);
      const text = await res.text();
      const parsed = parseQrzResponse(text);
      const ok = res.status === 200 && (parsed.result === 'OK' || parsed.result === 'REPLACE');
      if (ok) successCount++;
      else failCount++;
      items.push({
        ok,
        message: ok ? '已写入 QRZ Logbook' : parsed.reason || parsed.result || `HTTP ${res.status}`,
      });
    } catch (err: any) {
      failCount++;
      items.push({ ok: false, message: err?.name === 'AbortError' ? '请求超时' : '网络错误' });
    }
  }
  const firstError = items.find((i) => !i.ok)?.message;
  return {
    ok: successCount > 0,
    successCount,
    failCount,
    items,
    message: successCount > 0
      ? `QRZ 写入成功 ${successCount} 条${failCount ? `，失败 ${failCount} 条（${firstError || '未知原因'}）` : ''}`
      : `QRZ 写入失败：${firstError || '未知错误'}（QRZ Logbook API 需要订阅；单条 INSERT 也不支持批量）`,
  };
}

async function fetchQrz(config: IntegrationConfig, deps: ProviderDeps, since?: string): Promise<FetchResult> {
  if (!config.apiKey) return { ok: false, message: '请先配置 QRZ Logbook API Key', confirmations: [] };
  const option = since
    ? `STATUS:CONFIRMED,MODSINCE:${isoFromDateValue(since) || utcDate()},MAX:1000`
    : 'STATUS:CONFIRMED,MAX:1000';
  const form = new URLSearchParams({ KEY: config.apiKey, ACTION: 'FETCH', OPTION: option });
  let res: Response;
  try {
    res = await fetchWithTimeout(deps.fetchImpl, QRZ_API, {
      method: 'POST',
      headers: {
        'User-Agent': userAgent(config.callsign, deps.appVersion),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    }, deps.timeoutMs ?? 60_000);
  } catch (err: any) {
    return { ok: false, message: `连接 QRZ 失败：${err?.name === 'AbortError' ? '请求超时' : '网络错误'}`, confirmations: [] };
  }
  const text = await res.text();
  if (res.status !== 200) return { ok: false, message: `QRZ 返回 HTTP ${res.status}`, confirmations: [] };
  const parsed = parseQrzResponse(text);
  if (parsed.result && parsed.result !== 'OK') {
    if (parsed.count === 0 || /no (records|qsos)|not found/i.test(parsed.reason || '')) {
      return { ok: true, message: 'QRZ 没有新的确认记录', confirmations: [], rawCount: 0 };
    }
    return { ok: false, message: `QRZ 查询失败：${parsed.reason || parsed.result}`, confirmations: [] };
  }
  let adif = parsed.adif || '';
  if (!adif) {
    if (parsed.result === 'OK' && (parsed.count === 0 || parsed.count === undefined)) {
      return { ok: true, message: 'QRZ 没有新的确认记录', confirmations: [], rawCount: 0 };
    }
    return { ok: false, message: 'QRZ 返回中没有 ADIF 数据', confirmations: [] };
  }
  const { confirmations, rawCount } = adifTextToConfirmations(adif, 'qrz');
  return {
    ok: true,
    message: rawCount === 0 ? 'QRZ 没有新的确认记录' : `从 QRZ 获取 ${confirmations.length} 条确认`,
    confirmations,
    rawCount,
  };
}

// ---------------------------------------------------------------------------
// Club Log (REST API v1, personal token, User-Agent must contain callsign)
// ---------------------------------------------------------------------------

function clublogCallPath(callsign: string): string {
  return callsign.trim().toUpperCase().split('/').map((part) => encodeURIComponent(part)).join('/');
}

export function normalizeClublogBand(value: unknown): string {
  if (value === undefined || value === null || value === '') return '';
  const s = String(value).trim().toLowerCase();
  if (/^\d+(\.\d+)?$/.test(s)) {
    const cm = ['13', '9', '6', '3', '1.25', '0.9', '0.33', '0.23'];
    if (['70', '33', '23', '13', '9', '6', '3'].includes(s) && Number(s) >= 3) {
      // Ambiguity: "6" means 6m in HF context; Club Log uses centimetres only for
      // 70/23/13 explicitly.  Keep 70/23/13 as cm, everything else as metres.
      return ['70', '23', '13'].includes(s) ? `${s}cm` : `${s}m`;
    }
    void cm;
    return `${s}m`;
  }
  return normalizeBand(s);
}

export function parseClublogMatches(body: any): { confirmations: ProviderConfirmation[]; nextCursor?: string; rawCount: number } {
  const arr: any[] = Array.isArray(body) ? body : Array.isArray(body?.matches) ? body.matches : Array.isArray(body?.data) ? body.data : Array.isArray(body?.qsos) ? body.qsos : [];
  const out: ProviderConfirmation[] = [];
  for (const m of arr) {
    if (!m || typeof m !== 'object') continue;
    const call = normalizeCall(m.dxcall || m.dx_call || m.other_call || m.other_callsign || m.worked_call || m.call || m.callsign || '');
    if (!call) continue;
    const dt = isoDateTimeFromValue(m.datetime || m.qso_datetime || m.qso_time || m.time || m.qso_date);
    if (!dt) continue;
    const band = normalizeClublogBand(m.band);
    const mode = String(m.mode || '').toUpperCase();
    const qslDate = isoFromDateValue(m.matched_at || m.match_datetime || m.match_time || m.created_at || m.qsl_date) || utcDate();
    out.push({
      source: 'clublog',
      call,
      qsoDate: dt.date,
      timeOn: dt.time,
      ...(band ? { band } : {}),
      ...(mode ? { mode } : {}),
      qslDate,
    });
  }
  const nextCursor = body && typeof body === 'object' && body.next_cursor ? String(body.next_cursor) : undefined;
  return { confirmations: out, nextCursor, rawCount: arr.length };
}

function clublogError(status: number, bodyText: string, retryAfter?: string | null): string {
  const body = parseJsonSafe(bodyText);
  const msg = body?.error?.message || body?.message || body?.error || snippet(bodyText, 160);
  if (status === 401) return 'Club Log 令牌无效或已被撤销';
  if (status === 403) return `Club Log 拒绝访问：${msg || '该呼号不属于此令牌账户'}`;
  if (status === 404) return 'Club Log 未找到该呼号或路由';
  if (status === 409) return 'Club Log 判定这是重复上传（3 天内相同的 ADIF）';
  if (status === 422) return `Club Log 拒绝请求：${msg || '参数无效'}`;
  if (status === 429) return `Club Log 触发限流，请在 ${retryAfter || body?.error?.details?.retry_after || '稍后'} 后重试`;
  return `Club Log 返回 HTTP ${status}${msg ? `：${msg}` : ''}`;
}

async function uploadClublog(config: IntegrationConfig, adif: string, deps: ProviderDeps): Promise<UploadResult> {
  if (!config.apiToken || !config.callsign) return { ok: false, message: '请先配置 Club Log 呼号与 API 令牌' };
  const call = config.callsign.trim().toUpperCase();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.apiToken}`,
    'User-Agent': userAgent(config.callsign, deps.appVersion),
  };
  const form = new FormData();
  form.append('file', new Blob([adif], { type: 'text/plain' }), `tingbo-log-${Date.now()}.adi`);
  let res: Response;
  try {
    res = await fetchWithTimeout(deps.fetchImpl, `${CLUBLOG_API}/logs/${clublogCallPath(call)}/uploads`, {
      method: 'POST',
      headers,
      body: form,
    }, deps.timeoutMs ?? 90_000);
  } catch (err: any) {
    return { ok: false, message: `连接 Club Log 失败：${err?.name === 'AbortError' ? '请求超时' : '网络错误'}` };
  }
  const text = await res.text();
  const body = parseJsonSafe(text);
  if (res.status === 202) {
    const uploadId = body?.upload_id ? String(body.upload_id) : '';
    if (!uploadId) {
      if (body?.status === 'test') return { ok: true, testMode: true, uploadId: null, message: 'Club Log 测试令牌验证成功（未保存数据）' };
      return { ok: false, message: 'Club Log 已接受上传，但没有返回 upload_id' };
    }
    // Poll according to the docs: at most once every 5 seconds, stop at "finished".
    const sleep = deps.sleep ?? defaultSleep;
    const pollMs = Math.max(5000, deps.clublogPollMs ?? 5000);
    let lastStatus = String(body?.status || 'queued');
    let lastBody: any = body;
    for (let i = 0; i < 4 && lastStatus !== 'finished'; i++) {
      await sleep(pollMs);
      let pollRes: Response;
      try {
        pollRes = await fetchWithTimeout(deps.fetchImpl, `${CLUBLOG_API}/logs/${clublogCallPath(call)}/uploads/${encodeURIComponent(uploadId)}`, {
          method: 'GET',
          headers,
        }, deps.timeoutMs ?? 30_000);
      } catch {
        return { ok: true, queued: true, uploadId, message: '上传已排队，但状态查询网络失败；请稍后重新同步确认' };
      }
      const pollText = await pollRes.text();
      if (pollRes.status === 429) return { ok: false, uploadId, message: clublogError(429, pollText, pollRes.headers.get('retry-after')) };
      if (pollRes.status !== 200) return { ok: false, uploadId, message: clublogError(pollRes.status, pollText, pollRes.headers.get('retry-after')) };
      lastBody = parseJsonSafe(pollText);
      lastStatus = String(lastBody?.status || 'unknown');
      if (lastStatus === 'finished') {
        const accepted = Number(lastBody?.accepted || 0);
        const duplicates = Number(lastBody?.duplicates || 0);
        const faults = Number(lastBody?.faults || 0);
        return {
          ok: true, uploadId, successCount: accepted, failCount: faults, queued: false,
          message: `Club Log 导入完成：新增 ${accepted}，重复 ${duplicates}，错误 ${faults}`,
        };
      }
    }
    return {
      ok: true, queued: true, uploadId,
      message: `Club Log 已排队处理（upload_id: ${uploadId}，当前状态 ${lastStatus}）；稍后可在确认同步中查看结果`,
    };
  }
  return { ok: false, message: clublogError(res.status, text, res.headers.get('retry-after')) };
}

async function fetchClublog(config: IntegrationConfig, deps: ProviderDeps, since?: string): Promise<FetchResult> {
  if (!config.apiToken || !config.callsign) return { ok: false, message: '请先配置 Club Log 呼号与 API 令牌', confirmations: [] };
  const call = config.callsign.trim().toUpperCase();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.apiToken}`,
    'User-Agent': userAgent(config.callsign, deps.appVersion),
  };
  const sinceValue = since ? new Date(since) : new Date(Date.now() - 365 * 24 * 3600 * 1000);
  if (Number.isNaN(sinceValue.getTime())) return { ok: false, message: 'since 时间格式无效', confirmations: [] };
  let cursor: string | undefined;
  let confirmations: ProviderConfirmation[] = [];
  let rawCount = 0;
  for (let page = 0; page < 3; page++) {
    const params = new URLSearchParams({ since: sinceValue.toISOString(), limit: '1000' });
    if (cursor) params.set('cursor', cursor);
    let res: Response;
    try {
      res = await fetchWithTimeout(deps.fetchImpl, `${CLUBLOG_API}/logs/${clublogCallPath(call)}/matches?${params.toString()}`, {
        method: 'GET', headers,
      }, deps.timeoutMs ?? 45_000);
    } catch (err: any) {
      return { ok: false, message: `连接 Club Log 失败：${err?.name === 'AbortError' ? '请求超时' : '网络错误'}`, confirmations: [] };
    }
    const text = await res.text();
    if (res.status !== 200) return { ok: false, message: clublogError(res.status, text, res.headers.get('retry-after')), confirmations: [] };
    const body = parseJsonSafe(text);
    if (body === null) return { ok: false, message: 'Club Log 返回了非 JSON 内容', confirmations: [] };
    const parsed = parseClublogMatches(body);
    confirmations = confirmations.concat(parsed.confirmations);
    rawCount += parsed.rawCount;
    cursor = parsed.nextCursor;
    if (!cursor) break;
  }
  return {
    ok: true,
    message: rawCount === 0 ? 'Club Log 没有新的日志匹配' : `从 Club Log 获取 ${confirmations.length} 条匹配确认`,
    confirmations,
    rawCount,
  };
}

// ---------------------------------------------------------------------------
// Cloudlog / Wavelog
// ---------------------------------------------------------------------------

function cloudQsoUrl(config: IntegrationConfig): string | null {
  if (!config.baseUrl) return null;
  try {
    const base = new URL(config.baseUrl);
    if (!/^https?:$/.test(base.protocol)) return null;
    const path = (config.apiPath || '/index.php/api/qso').startsWith('/') ? (config.apiPath || '/index.php/api/qso') : `/${config.apiPath}`;
    return new URL(path, base.origin + (base.pathname.replace(/\/+$/, '') || '')).toString().replace(/([^:])\/{2,}/g, '$1/');
  } catch {
    return null;
  }
}

async function uploadCloud(config: IntegrationConfig, records: string[], deps: ProviderDeps): Promise<UploadResult> {
  if (!config.baseUrl || !config.apiKey || !config.stationProfileId) return { ok: false, message: '请先完成 Wavelog / Cloudlog 配置' };
  const url = cloudQsoUrl(config);
  if (!url) return { ok: false, message: '实例地址格式无效（需要 http:// 或 https:// 开头的完整地址）' };
  if (!Array.isArray(records) || records.length === 0) return { ok: false, message: '没有可同步的记录' };
  const batch = records.slice(0, 30);
  const items: Array<{ ok: boolean; message: string }> = [];
  let successCount = 0;
  let failCount = 0;
  for (const record of batch) {
    try {
      const res = await fetchWithTimeout(deps.fetchImpl, url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': userAgent(config.callsign, deps.appVersion) },
        body: JSON.stringify({ key: config.apiKey, station_profile_id: config.stationProfileId, type: 'adif', string: record }),
      }, deps.timeoutMs ?? 30_000);
      const text = await res.text();
      const body = parseJsonSafe(text);
      const ok = (res.status === 200 || res.status === 201) && !(body && body.status === 'failed' && !body.imported_count);
      if (ok) successCount++; else failCount++;
      items.push({ ok, message: ok ? '已同步' : (body?.reason || body?.message || `HTTP ${res.status}：${snippet(text, 120)}`) });
    } catch (err: any) {
      failCount++;
      items.push({ ok: false, message: err?.name === 'AbortError' ? '请求超时' : '网络错误' });
    }
  }
  const firstError = items.find((i) => !i.ok)?.message;
  return {
    ok: successCount > 0,
    successCount, failCount, items,
    message: successCount > 0
      ? `云端同步成功 ${successCount} 条${failCount ? `，失败 ${failCount} 条（${firstError || '未知原因'}）` : ''}`
      : `云端同步失败：${firstError || '未知错误'}`,
  };
}

// ---------------------------------------------------------------------------
// Tests and dispatch
// ---------------------------------------------------------------------------

async function testLotw(config: IntegrationConfig, deps: ProviderDeps): Promise<TestResult> {
  const since = new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString();
  const r = await fetchLotw(config, deps, since);
  return { ok: r.ok, message: r.ok ? 'LoTW 登录成功，可以拉取确认' : r.message };
}

async function testEqsl(config: IntegrationConfig, deps: ProviderDeps): Promise<TestResult> {
  const since = new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString();
  const r = await fetchEqsl(config, deps, since);
  return { ok: r.ok, message: r.ok ? 'eQSL 登录成功，可以下载 InBox 确认' : r.message };
}

async function testQrz(config: IntegrationConfig, deps: ProviderDeps): Promise<TestResult> {
  if (!config.apiKey) return { ok: false, message: '缺少 QRZ API Key' };
  const form = new URLSearchParams({ KEY: config.apiKey, ACTION: 'STATUS' });
  try {
    const res = await fetchWithTimeout(deps.fetchImpl, QRZ_API, {
      method: 'POST',
      headers: { 'User-Agent': userAgent(config.callsign, deps.appVersion), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    }, deps.timeoutMs ?? 30_000);
    const parsed = parseQrzResponse(await res.text());
    if (res.status === 200 && parsed.result === 'OK') return { ok: true, message: 'QRZ Logbook API Key 有效' };
    return { ok: false, message: `QRZ 验证失败：${parsed.reason || parsed.result || `HTTP ${res.status}`}` };
  } catch (err: any) {
    return { ok: false, message: `连接 QRZ 失败：${err?.name === 'AbortError' ? '请求超时' : '网络错误'}` };
  }
}

async function testClublog(config: IntegrationConfig, deps: ProviderDeps): Promise<TestResult> {
  if (!config.apiToken || !config.callsign) return { ok: false, message: '缺少 Club Log 令牌或呼号' };
  try {
    const res = await fetchWithTimeout(deps.fetchImpl, `${CLUBLOG_API}/me/usage?days=1`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${config.apiToken}`, 'User-Agent': userAgent(config.callsign, deps.appVersion) },
    }, deps.timeoutMs ?? 30_000);
    const text = await res.text();
    if (res.status === 200) return { ok: true, message: 'Club Log 令牌有效（注意每日/每分钟限额）' };
    return { ok: false, message: clublogError(res.status, text, res.headers.get('retry-after')) };
  } catch (err: any) {
    return { ok: false, message: `连接 Club Log 失败：${err?.name === 'AbortError' ? '请求超时' : '网络错误'}` };
  }
}

async function testCloud(config: IntegrationConfig, deps: ProviderDeps): Promise<TestResult> {
  if (!config.baseUrl || !config.apiKey) return { ok: false, message: '缺少实例地址或 API Key' };
  let base: URL;
  try {
    base = new URL(config.baseUrl);
    if (!/^https?:$/.test(base.protocol)) throw new Error('bad protocol');
  } catch {
    return { ok: false, message: '实例地址格式无效' };
  }
  const keyPart = encodeURIComponent(config.apiKey);
  const candidates = [`${base.origin}${base.pathname.replace(/\/+$/, '')}/index.php/api/station_info/${keyPart}`, `${base.origin}${base.pathname.replace(/\/+$/, '')}/api/station_info/${keyPart}`];
  let lastMessage = '';
  for (const url of candidates) {
    try {
      const res = await fetchWithTimeout(deps.fetchImpl, url, {
        method: 'GET',
        headers: { Accept: 'application/json', 'User-Agent': userAgent(config.callsign, deps.appVersion) },
      }, deps.timeoutMs ?? 20_000);
      const text = await res.text();
      if (res.status === 200) {
        const body = parseJsonSafe(text);
        if (Array.isArray(body) || (body && typeof body === 'object')) {
          return { ok: true, message: '实例可访问，API Key 有效。写入权限需要读写（rw）API Key。' };
        }
      }
      if (res.status === 401) return { ok: false, message: '实例返回 401：API Key 无效或权限不足' };
      if (res.status === 404) { lastMessage = '实例未找到 station_info 接口'; continue; }
      return { ok: false, message: `实例返回 HTTP ${res.status}${text ? `：${snippet(text, 120)}` : ''}` };
    } catch (err: any) {
      lastMessage = err?.name === 'AbortError' ? '请求超时' : '网络错误';
    }
  }
  return { ok: false, message: `无法验证实例：${lastMessage || '未知错误'}` };
}

export async function testProvider(provider: ProviderName, config: IntegrationConfig, deps: ProviderDeps): Promise<TestResult> {
  switch (provider) {
    case 'lotw': return testLotw(config, deps);
    case 'eqsl': return testEqsl(config, deps);
    case 'qrz': return testQrz(config, deps);
    case 'clublog': return testClublog(config, deps);
    case 'cloud': return testCloud(config, deps);
    default: return { ok: false, message: '未知的平台' };
  }
}

export async function uploadProvider(
  provider: ProviderName,
  config: IntegrationConfig,
  payload: { adif?: string; records?: string[] },
  deps: ProviderDeps,
): Promise<UploadResult> {
  switch (provider) {
    case 'lotw':
      return {
        ok: false,
        message: 'LoTW 上传必须先由 ARRL TQSL 使用你的呼号证书签名。桌面端可在“QSL 中心”调用本机 TQSL 一键签名上传；手机端请导出 ADIF，经 TQSL 签名后上传。',
      };
    case 'eqsl':
      return uploadEqsl(config, String(payload.adif || ''), deps);
    case 'qrz':
      return uploadQrz(config, payload.records || [], deps);
    case 'clublog':
      return uploadClublog(config, String(payload.adif || ''), deps);
    case 'cloud':
      return uploadCloud(config, payload.records || [], deps);
    default:
      return { ok: false, message: '未知的平台' };
  }
}

export async function fetchProvider(
  provider: ProviderName,
  config: IntegrationConfig,
  payload: { since?: string },
  deps: ProviderDeps,
): Promise<FetchResult> {
  switch (provider) {
    case 'lotw': return fetchLotw(config, deps, payload.since);
    case 'eqsl': return fetchEqsl(config, deps, payload.since);
    case 'qrz': return fetchQrz(config, deps, payload.since);
    case 'clublog': return fetchClublog(config, deps, payload.since);
    case 'cloud':
      return { ok: false, message: 'Wavelog / Cloudlog 目前支持上传同步；确认状态请在对应实例中查看', confirmations: [] };
    default: return { ok: false, message: '未知的平台', confirmations: [] };
  }
}

/** Register-inquiry safety: never echo secrets. */
export function redactConfig(config: IntegrationConfig): Record<string, unknown> {
  const { password, apiKey, apiToken, ...rest } = config;
  return {
    ...rest,
    hasPassword: Boolean(password),
    hasApiKey: Boolean(apiKey),
    hasApiToken: Boolean(apiToken),
  };
}

/** Validate and normalise a config supplied by the client, preserving secrets when blank. */
export function mergeIntegrationConfig(provider: ProviderName, existing: IntegrationConfig | undefined, input: Record<string, unknown>): IntegrationConfig {
  const prev = existing || {};
  const getStr = (key: keyof IntegrationConfig) => (typeof input[key] === 'string' ? String(input[key]).trim() : undefined);
  const keepSecret = (key: 'password' | 'apiKey' | 'apiToken') => {
    const incoming = typeof input[key] === 'string' ? String(input[key]).trim() : '';
    return incoming || prev[key] || '';
  };
  const base: IntegrationConfig = {
    username: getStr('username') ?? prev.username ?? '',
    callsign: (getStr('callsign') ?? prev.callsign ?? '').toUpperCase(),
    kind: (getStr('kind') as IntegrationConfig['kind']) ?? prev.kind,
    baseUrl: getStr('baseUrl') ?? prev.baseUrl ?? '',
    stationProfileId: getStr('stationProfileId') ?? prev.stationProfileId ?? '',
    apiPath: getStr('apiPath') ?? prev.apiPath ?? '',
  };
  if (provider === 'lotw' || provider === 'eqsl') {
    base.username = (base.username || '').trim();
    base.password = keepSecret('password');
  } else if (provider === 'qrz') {
    base.apiKey = keepSecret('apiKey');
  } else if (provider === 'clublog') {
    base.apiToken = keepSecret('apiToken');
  } else if (provider === 'cloud') {
    base.apiKey = keepSecret('apiKey');
  }
  return base;
}

/** Returns a human-readable validation error, or null when the config is complete. */
export function validateIntegrationConfig(provider: ProviderName, config: IntegrationConfig): string | null {
  const nonEmpty = (v: string | undefined) => Boolean(v && v.trim());
  if (provider === 'lotw' || provider === 'eqsl') {
    if (!nonEmpty(config.username) || !nonEmpty(config.password) || !nonEmpty(config.callsign)) return '请填写用户名、密码和呼号';
    return null;
  }
  if (provider === 'qrz') {
    if (!nonEmpty(config.apiKey) || !nonEmpty(config.callsign)) return '请填写 QRZ Logbook API Key 和呼号';
    return null;
  }
  if (provider === 'clublog') {
    if (!nonEmpty(config.callsign)) return '请填写 Club Log 呼号';
    if (!nonEmpty(config.apiToken)) return '请填写 Club Log 个人 API 令牌';
    if (!/^cl_/.test(config.apiToken || '')) return 'Club Log 令牌应以 cl_ 开头（在 Club Log → Settings → API 创建）';
    return null;
  }
  if (provider === 'cloud') {
    if (config.kind !== 'wavelog' && config.kind !== 'cloudlog') return '请选择实例类型：Wavelog 或 Cloudlog';
    if (!nonEmpty(config.baseUrl)) return '请填写实例地址';
    try {
      const u = new URL(config.baseUrl || '');
      if (!/^https?:$/.test(u.protocol)) return '实例地址必须以 http:// 或 https:// 开头';
    } catch { return '实例地址格式无效'; }
    if (!nonEmpty(config.apiKey)) return '请填写 API Key';
    if (!nonEmpty(config.stationProfileId)) return '请填写 Station Profile ID';
    return null;
  }
  return '未知的平台';
}

export const PROVIDER_NAMES: ProviderName[] = ['lotw', 'eqsl', 'qrz', 'clublog', 'cloud'];

export { isoFromDateValue, snippet };

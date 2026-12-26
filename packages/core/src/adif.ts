import { ADIF_VERSION, APP_VERSION, PROGRAM_ID } from './constants.js';
import { bandFromFrequency, normalizeBand } from './bands.js';
import { lookupCallsign } from './callsign.js';
import { normalizeCall, adifDateToIso, isoDateToAdif, normalizeTime, parseNumber, utcDate, utcTime, pad2, bytesToBase64 } from './util.js';
import type { Qso, QslProvider, QslStatus, QslStatusValue } from './types.js';

export interface AdifRecord {
  fields: Record<string, string>;
  types?: Record<string, string>;
}

export interface AdifParseResult {
  header: Record<string, string>;
  headerTypes?: Record<string, string>;
  records: AdifRecord[];
  warnings: string[];
  errors: string[];
  /** True when an <EOH> tag was present. */
  hasHeader: boolean;
}

/** ADIF field names we map to structured QSO fields.  Everything else is preserved in `extra`. */
const KNOWN_QSO_FIELDS = new Set([
  'CALL', 'QSO_DATE', 'TIME_ON', 'TIME_OFF', 'BAND', 'FREQ', 'MODE', 'SUBMODE',
  'RST_SENT', 'RST_RCVD', 'SAT_NAME', 'SAT_MODE', 'PROP_MODE', 'GRIDSQUARE', 'VUCC_GRIDS',
  'MY_GRIDSQUARE', 'DXCC', 'COUNTRY', 'CQZ', 'ITUZ', 'CONT', 'PFX', 'STATE', 'IOTA',
  'NAME', 'QTH', 'NOTES', 'COMMENT', 'TX_PWR', 'STATION_CALLSIGN', 'OPERATOR', 'QSL_VIA',
  'QSL_SENT', 'QSL_SENT_VIA', 'QSLSDATE', 'QSL_RCVD', 'QSL_RCVD_VIA', 'QSLRDATE',
  'LOTW_QSL_SENT', 'LOTW_QSLSDATE', 'LOTW_QSL_RCVD', 'LOTW_QSLRDATE',
  'EQSL_QSL_SENT', 'EQSL_QSLSDATE', 'EQSL_QSL_RCVD', 'EQSL_QSLRDATE',
  'APP_TB_QRZ_QSL', 'APP_TB_QRZ_DATE', 'APP_TB_CL_QSL', 'APP_TB_CL_DATE',
]);

export const APP_FIELD = {
  qrzStatus: 'APP_TB_QRZ_QSL',
  qrzDate: 'APP_TB_QRZ_DATE',
  clublogStatus: 'APP_TB_CL_QSL',
  clublogDate: 'APP_TB_CL_DATE',
} as const;

/** Number of Unicode code points. ADIF length counts characters, not bytes. */
export function adifCharLength(value: string): number {
  let n = 0;
  for (const _ of value) n++;
  return n;
}

/** Advance a UTF-16 index by `count` code points. */
function advanceCodePoints(text: string, index: number, count: number): { end: number; ok: boolean } {
  let i = index;
  let n = 0;
  while (n < count && i < text.length) {
    const cp = text.codePointAt(i)!;
    i += cp > 0xffff ? 2 : 1;
    n++;
  }
  return { end: i, ok: n === count };
}

/** Slice by code points. */
export function adifSliceChars(text: string, start: number, count: number): string {
  const { end } = advanceCodePoints(text, start, count);
  return text.slice(start, end);
}

/**
 * Parse ADIF (2.x/3.x) text.  The parser understands both length-delimited and
 * delimiter-only fields, optional header-less files and repeated EOH/EOR tags.
 * It preserves unknown fields and their type indicators for lossless round trips.
 */
export function parseAdif(input: string | Uint8Array): AdifParseResult {
  let text: string;
  if (typeof input === 'string') {
    text = input;
  } else {
    text = new TextDecoder('utf-8').decode(input);
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  // Downloaded provider error pages are HTML; fail with a clear message instead of
  // producing a bogus empty log.
  if (/^\s*(<!doctype\s+html|<html[\s>])/i.test(text.slice(0, 600))) {
    return {
      header: {}, records: [], warnings: [],
      errors: ['输入看起来是 HTML 页面而不是 ADIF 文件（常见于平台认证失败或下载链接失效）'],
      hasHeader: false,
    };
  }

  const warnings: string[] = [];
  const errors: string[] = [];
  const header: Record<string, string> = {};
  const headerTypes: Record<string, string> = {};
  const records: AdifRecord[] = [];
  let hasHeader = false;
  let inHeader = true;
  let current: Record<string, string> = {};
  let currentTypes: Record<string, string> = {};
  let i = 0;
  let lastWasEor = false;

  const pushRecord = (missingEor: boolean) => {
    if (Object.keys(current).length === 0) return;
    records.push({ fields: current, ...(Object.keys(currentTypes).length ? { types: currentTypes } : {}) });
    if (missingEor) warnings.push(`记录 #${records.length} 缺少 <EOR>，已按记录结束处理`);
    current = {};
    currentTypes = {};
  };

  while (i < text.length) {
    const lt = text.indexOf('<', i);
    if (lt < 0) {
      const tail = text.slice(i).trim();
      if (tail && records.length === 0 && !hasHeader) {
        // Preamble text is allowed in ADIF only outside tags; keep quiet unless it looks like HTML.
        if (/<html|<!doctype/i.test(tail)) errors.push('输入看起来是 HTML 页面而不是 ADIF 文件');
      }
      break;
    }
    if (lt > i) {
      const between = text.slice(i, lt);
      if (between.trim() && records.length === 0 && !hasHeader && i === 0) {
        // Leading human-readable preamble (common in eQSL downloads) is legal.
      } else if (between.trim()) {
        warnings.push('ADIF 标签之间存在无法解析的文本，已忽略');
      }
    }
    const gt = text.indexOf('>', lt + 1);
    if (gt < 0) {
      errors.push('发现未闭合的 "<" 标签');
      break;
    }
    const spec = text.slice(lt + 1, gt);
    const parts = spec.split(':');
    const tag = (parts[0] || '').trim().toUpperCase();
    if (!tag) {
      warnings.push('空的 ADIF 标签，已跳过');
      i = gt + 1;
      continue;
    }
    if (tag === 'EOH') {
      hasHeader = true;
      inHeader = false;
      i = gt + 1;
      lastWasEor = false;
      continue;
    }
    if (tag === 'EOR') {
      if (inHeader && !hasHeader) {
        // Malformed header-less file: fields read before the first EOR are actually
        // QSO fields, not header fields.
        warnings.push('文件缺少 <EOH>，已按无文件头 ADIF 处理');
        current = { ...header };
        currentTypes = { ...headerTypes };
        for (const k of Object.keys(header)) delete header[k];
        for (const k of Object.keys(headerTypes)) delete headerTypes[k];
        inHeader = false;
        hasHeader = true;
      }
      pushRecord(false);
      lastWasEor = true;
      i = gt + 1;
      continue;
    }
    const lengthPart = parts[1] !== undefined ? parts[1].trim() : '';
    const typePart = parts[2] !== undefined ? parts[2].trim().toUpperCase() : '';
    if (!/^[A-Z0-9_]+$/.test(tag)) {
      warnings.push(`非法 ADIF 字段名 "${tag}"，已跳过`);
      i = gt + 1;
      continue;
    }
    let value = '';
    let next = gt + 1;
    if (lengthPart !== '') {
      const count = Number(lengthPart);
      if (!Number.isInteger(count) || count < 0) {
        errors.push(`字段 <${tag}> 的长度 "${lengthPart}" 无效`);
        i = gt + 1;
        continue;
      }
      const advanced = advanceCodePoints(text, next, count);
      if (!advanced.ok) {
        errors.push(`字段 <${tag}> 声明长度 ${count}，但数据提前结束`);
        value = text.slice(next);
        next = text.length;
      } else {
        value = text.slice(next, advanced.end);
        next = advanced.end;
      }
      // Between the field data and the next tag only whitespace is tolerated.
      while (next < text.length && /[\s]/.test(text[next])) next++;
      if (next < text.length && text[next] !== '<') {
        warnings.push(`字段 <${tag}> 声明长度后仍有额外字符，已忽略至下一个标签`);
        const nlt = text.indexOf('<', next);
        next = nlt < 0 ? text.length : nlt;
      }
    } else {
      const nlt = text.indexOf('<', next);
      const end = nlt < 0 ? text.length : nlt;
      value = text.slice(next, end).replace(/[\r\n]+$/, '');
      next = end;
    }
    if (inHeader) {
      header[tag] = value;
      if (typePart) headerTypes[tag] = typePart;
    } else {
      current[tag] = value;
      if (typePart) currentTypes[tag] = typePart;
    }
    lastWasEor = false;
    i = next;
  }
  if (inHeader && !hasHeader && Object.keys(header).length > 0) {
    // A file with neither <EOH> nor <EOR>: treat whatever fields exist as one record.
    current = { ...header };
    currentTypes = { ...headerTypes };
    for (const k of Object.keys(header)) delete header[k];
    for (const k of Object.keys(headerTypes)) delete headerTypes[k];
    inHeader = false;
    warnings.push('文件既没有 <EOH> 也没有 <EOR>，已按无文件头 ADIF 处理');
  }
  if (Object.keys(current).length > 0) {
    pushRecord(true);
  }
  if (records.length === 0 && errors.length === 0) {
    warnings.push('未发现任何 QSO 记录');
  }
  if (lastWasEor) {
    // all good
  }
  return { header, headerTypes, records, warnings, errors, hasHeader };
}

function formatField(tag: string, value: string, type?: string): string {
  const len = adifCharLength(value);
  return type ? `<${tag}:${len}:${type}>${value}` : `<${tag}:${len}>${value}`;
}

function qslAdifStatus(value: QslStatusValue, kind: 'sent' | 'rcvd'): 'Y' | 'R' | 'N' {
  if (value === 'confirmed') return kind === 'rcvd' ? 'Y' : 'Y';
  if (value === 'sent') return 'Y';
  if (value === 'requested') return 'R';
  return 'N';
}

/** Convert one QSO to an ADIF field map (without EOR). */
export function qsoToAdifFields(qso: Qso): { fields: Record<string, string>; types: Record<string, string> } {
  const f: Record<string, string> = {};
  const t: Record<string, string> = {};
  f.CALL = normalizeCall(qso.call);
  f.QSO_DATE = isoDateToAdif(qso.qsoDate);
  f.TIME_ON = normalizeTime(qso.timeOn) || '000000';
  if (qso.timeOff) f.TIME_OFF = normalizeTime(qso.timeOff);
  if (qso.band) f.BAND = qso.band;
  if (qso.freq !== undefined && qso.freq !== null && Number.isFinite(qso.freq)) f.FREQ = String(qso.freq);
  if (qso.mode) f.MODE = qso.mode;
  if (qso.submode) f.SUBMODE = qso.submode;
  if (qso.rstSent) f.RST_SENT = qso.rstSent;
  if (qso.rstRcvd) f.RST_RCVD = qso.rstRcvd;
  if (qso.satellite) f.SAT_NAME = qso.satellite;
  if (qso.satMode) f.SAT_MODE = qso.satMode;
  if (qso.propMode || qso.satellite) f.PROP_MODE = qso.propMode || 'SAT';
  if (qso.grid) f.GRIDSQUARE = qso.grid;
  if (qso.vuccGrids) f.VUCC_GRIDS = qso.vuccGrids;
  if (qso.myGrid) f.MY_GRIDSQUARE = qso.myGrid;
  if (qso.dxcc !== undefined && qso.dxcc !== null) f.DXCC = String(qso.dxcc);
  if (qso.country) f.COUNTRY = qso.country;
  if (qso.cqZone !== undefined && qso.cqZone !== null) f.CQZ = String(qso.cqZone);
  if (qso.ituZone !== undefined && qso.ituZone !== null) f.ITUZ = String(qso.ituZone);
  if (qso.continent) f.CONT = qso.continent;
  if (qso.prefix) f.PFX = qso.prefix;
  if (qso.state) f.STATE = qso.state;
  if (qso.iota) f.IOTA = qso.iota;
  if (qso.name) f.NAME = qso.name;
  if (qso.qth) f.QTH = qso.qth;
  if (qso.notes) f.NOTES = qso.notes;
  if (qso.comment) f.COMMENT = qso.comment;
  if (qso.txPower) f.TX_PWR = qso.txPower;
  if (qso.stationCallsign) f.STATION_CALLSIGN = qso.stationCallsign;
  if (qso.operator) f.OPERATOR = qso.operator;
  if (qso.qslVia) f.QSL_VIA = qso.qslVia;

  const c = qso.confirmations || {};
  // Paper card
  const paper = c.paper;
  if (paper && paper.status !== 'none') {
    if (paper.status === 'confirmed') {
      f.QSL_RCVD = 'Y';
      if (paper.date) f.QSLRDATE = isoDateToAdif(paper.date);
      if (!f.QSL_SENT) f.QSL_SENT = 'Y';
      if (!f.QSLSDATE) f.QSLSDATE = isoDateToAdif(qso.qsoDate);
    } else if (paper.status === 'sent') {
      f.QSL_SENT = 'Y';
      if (paper.date) f.QSLSDATE = isoDateToAdif(paper.date);
    } else if (paper.status === 'requested') {
      f.QSL_SENT = 'R';
      if (paper.date) f.QSLSDATE = isoDateToAdif(paper.date);
    }
  }
  // LoTW
  const lotw = c.lotw;
  if (lotw && lotw.status !== 'none') {
    f.LOTW_QSL_SENT = qslAdifStatus(lotw.status, 'sent');
    if (lotw.date && (lotw.status === 'sent')) f.LOTW_QSLSDATE = isoDateToAdif(lotw.date);
    if (lotw.status === 'confirmed') {
      f.LOTW_QSL_RCVD = 'Y';
      if (lotw.date) f.LOTW_QSLRDATE = isoDateToAdif(lotw.date);
    } else if (lotw.status === 'sent') {
      f.LOTW_QSL_RCVD = 'N';
    } else if (lotw.status === 'requested') {
      f.LOTW_QSL_RCVD = 'N';
    }
  }
  // eQSL
  const eqsl = c.eqsl;
  if (eqsl && eqsl.status !== 'none') {
    f.EQSL_QSL_SENT = qslAdifStatus(eqsl.status, 'sent');
    if (eqsl.status === 'confirmed') {
      f.EQSL_QSL_RCVD = 'Y';
      if (eqsl.date) f.EQSL_QSLRDATE = isoDateToAdif(eqsl.date);
    } else if (eqsl.status === 'sent' || eqsl.status === 'requested') {
      f.EQSL_QSL_RCVD = 'N';
    }
  }
  // QRZ / Club Log use application-defined fields (recognised on re-import).
  const qrz = c.qrz;
  if (qrz && qrz.status !== 'none') {
    f[APP_FIELD.qrzStatus] = qrz.status;
    if (qrz.date) f[APP_FIELD.qrzDate] = isoDateToAdif(qrz.date);
  }
  const cl = c.clublog;
  if (cl && cl.status !== 'none') {
    f[APP_FIELD.clublogStatus] = cl.status;
    if (cl.date) f[APP_FIELD.clublogDate] = isoDateToAdif(cl.date);
  }

  // Unknown / extra fields. Never overwrite mapped standard fields with stale extras.
  for (const [key, value] of Object.entries(qso.extra || {})) {
    const upper = key.toUpperCase();
    if (KNOWN_QSO_FIELDS.has(upper)) continue;
    f[upper] = value;
    const type = qso.extraTypes?.[upper] ?? qso.extraTypes?.[key];
    if (type) t[upper] = type;
  }
  for (const [key, type] of Object.entries(qso.extraTypes || {})) {
    const upper = key.toUpperCase();
    if (f[upper] !== undefined) t[upper] = type;
  }
  return { fields: f, types: t };
}

export interface AdifExportOptions {
  /** Include ADIF header. Default true. */
  includeHeader?: boolean;
  /** Override created timestamp for deterministic exports/tests. */
  createdAt?: Date;
  /** Add an X-APP comment? (not used) */
  programId?: string;
  programVersion?: string;
}

/** Build an ADIF document from one or more QSOs. */
export function exportAdif(qsos: Qso[], options: AdifExportOptions = {}): string {
  const {
    includeHeader = true,
    createdAt = new Date(),
    programId = PROGRAM_ID,
    programVersion = APP_VERSION,
  } = options;
  const headerLines: string[] = [];
  if (includeHeader) {
    const stamp = `${utcDate(createdAt).replace(/-/g, '')} ${pad2(createdAt.getUTCHours())}${pad2(createdAt.getUTCMinutes())}${pad2(createdAt.getUTCSeconds())}`;
    headerLines.push(formatField('ADIF_VER', ADIF_VERSION));
    headerLines.push(formatField('PROGRAMID', programId));
    headerLines.push(formatField('PROGRAMVERSION', programVersion));
    headerLines.push(formatField('CREATED_TIMESTAMP', stamp));
    headerLines.push('<EOH>');
  }
  const body = qsos.map((qso) => {
    const { fields, types } = qsoToAdifFields(qso);
    const parts = Object.entries(fields).map(([tag, value]) => formatField(tag, value, types[tag]));
    return `${parts.join(' ')} <EOR>`;
  });
  const head = headerLines.length ? `${headerLines.join('\r\n')}\r\n` : '';
  return `${head}${body.join('\r\n')}${body.length ? '\r\n' : ''}`;
}

/** A single ADIF record (with optional header) for APIs such as QRZ/eQSL/Cloudlog. */
export function exportAdifRecord(qso: Qso, options: AdifExportOptions = {}): string {
  return exportAdif([qso], options);
}

/** Convert a provider ADIF record into a confirmation candidate without creating a QSO. */
export function adifRecordToLoose(record: AdifRecord): {
  call: string; qsoDate: string; timeOn?: string; band?: string; mode?: string; qslDate?: string;
} {
  const f = record.fields;
  return {
    call: normalizeCall(f.CALL),
    qsoDate: adifDateToIso(f.QSO_DATE),
    timeOn: f.TIME_ON ? normalizeTime(f.TIME_ON) : undefined,
    band: f.BAND ? normalizeBand(f.BAND) : undefined,
    mode: f.MODE ? f.MODE.toUpperCase() : undefined,
    qslDate: f.QSLRDATE || f.LOTW_QSLRDATE || f.EQSL_QSLRDATE || f.APP_LoTW_QSLRDATE || undefined,
  };
}

const ADIF_DATE_RE = /^\d{8}$/;
function adifStatusFrom(
  raw: string | undefined,
  date: string | undefined,
  source: QslStatus['source'],
): QslStatus | undefined {
  const v = (raw || '').trim().toUpperCase();
  if (!v) return undefined;
  if (v === 'Y' || v === 'V') return { status: 'confirmed', ...(date ? { date: adifDateToIso(date) } : {}), source };
  if (v === 'R' || v === 'Q') return { status: 'requested', ...(date ? { date: adifDateToIso(date) } : {}), source };
  return undefined;
}

function sentStatusFrom(
  raw: string | undefined,
  date: string | undefined,
  source: QslStatus['source'],
): QslStatus | undefined {
  const v = (raw || '').trim().toUpperCase();
  if (!v) return undefined;
  if (v === 'Y') return { status: 'sent', ...(date ? { date: adifDateToIso(date) } : {}), source };
  if (v === 'R' || v === 'Q') return { status: 'requested', ...(date ? { date: adifDateToIso(date) } : {}), source };
  return undefined;
}

const STATUS_FROM_APP: Record<string, QslStatusValue> = {
  CONFIRMED: 'confirmed', SENT: 'sent', REQUESTED: 'requested', NONE: 'none',
};

export interface ImportAdifOptions {
  logbookId: string;
  /** Program that produced the file, used to disambiguate QSL_RCVD. */
  sourceHint?: 'generic' | 'lotw' | 'eqsl' | 'qrz' | 'clublog';
  now?: Date;
  /** Deterministic id generator for tests. */
  idFactory?: () => string;
}

export interface ImportAdifResult {
  qsos: Qso[];
  skipped: Array<{ index: number; reason: string; fields?: Record<string, string> }>;
  warnings: string[];
  errors: string[];
  header: Record<string, string>;
  parsed: AdifParseResult;
}

function detectSource(parsed: AdifParseResult, explicit?: ImportAdifOptions['sourceHint']): ImportAdifOptions['sourceHint'] {
  if (explicit && explicit !== 'generic') return explicit;
  const program = (parsed.header.PROGRAMID || '').toUpperCase();
  if (program.includes('LOTW')) return 'lotw';
  if (program.includes('EQSL')) return 'eqsl';
  if (program.includes('QRZ')) return 'qrz';
  if (program.includes('CLUBLOG') || program.includes('CLUB LOG')) return 'clublog';
  return 'generic';
}

/**
 * Convert parsed ADIF records to QSO objects.  Unknown fields are preserved, QSL
 * statuses are interpreted from standard fields plus TingboLog's APP_ fields.
 */
export function importAdifToQsos(parsed: AdifParseResult, options: ImportAdifOptions): ImportAdifResult {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const qsos: Qso[] = [];
  const skipped: ImportAdifResult['skipped'] = [];
  const warnings = [...parsed.warnings];
  const errors = [...parsed.errors];
  const source = detectSource(parsed, options.sourceHint);

  parsed.records.forEach((rec, index) => {
    const f = rec.fields;
    const call = normalizeCall(f.CALL);
    if (!call) {
      skipped.push({ index: index + 1, reason: '缺少 CALL 字段', fields: f });
      return;
    }
    let datePart = (f.QSO_DATE || '').trim();
    if (!ADIF_DATE_RE.test(datePart) && datePart.includes('-')) datePart = datePart.replace(/-/g, '');
    if (!ADIF_DATE_RE.test(datePart)) {
      skipped.push({ index: index + 1, reason: `QSO_DATE "${f.QSO_DATE || ''}" 无效`, fields: f });
      return;
    }
    const qsoDate = adifDateToIso(datePart);
    let timeOn = normalizeTime(f.TIME_ON);
    if (!timeOn) timeOn = '000000';
    if (timeOn.length !== 6) timeOn = timeOn.padEnd(6, '0');
    const freq = parseNumber(f.FREQ);
    const band = normalizeBand(f.BAND || bandFromFrequency(freq));
    const mode = (f.MODE || '').trim().toUpperCase();
    if (!mode) warnings.push(`记录 #${index + 1} (${call}) 缺少 MODE 字段`);
    const lookup = lookupCallsign(call);
    const confirmations: Qso['confirmations'] = {};
    const pushStatus = (provider: QslProvider, status: QslStatus | undefined) => {
      if (status && status.status !== 'none') confirmations[provider] = status;
    };
    const qslVia = (f.QSL_RCVD_VIA || '').toUpperCase();

    // Paper and electronic QSLs.  Generic files use QSL_RCVD for paper cards; files
    // downloaded from LoTW/eQSL/QRZ are interpreted in the context of their source.
    if (source === 'lotw') {
      if ((f.QSL_RCVD || '').toUpperCase() === 'Y') {
        pushStatus('lotw', { status: 'confirmed', date: adifDateToIso(f.QSLRDATE || f.APP_LoTW_QSLRDATE || ''), source: 'lotw' });
      } else if (f.APP_LoTW_RXQSO) {
        // Accepted upload, not yet confirmed.
        if (!confirmations.lotw) pushStatus('lotw', { status: 'sent', source: 'lotw' });
      }
      if ((f.LOTW_QSL_RCVD || '').toUpperCase() === 'Y') {
        pushStatus('lotw', { status: 'confirmed', date: adifDateToIso(f.LOTW_QSLRDATE || ''), source: 'adif' });
      }
    } else if (source === 'eqsl') {
      if ((f.EQSL_QSL_RCVD || f.QSL_RCVD || '').toUpperCase() === 'Y') {
        pushStatus('eqsl', { status: 'confirmed', date: adifDateToIso(f.EQSL_QSLRDATE || f.QSLRDATE || ''), source: 'eqsl' });
      } else if ((f.QSL_RCVD || '').toUpperCase() === 'R') {
        pushStatus('eqsl', { status: 'requested', source: 'eqsl' });
      }
      if (!confirmations.eqsl) {
        pushStatus('eqsl', sentStatusFrom(f.EQSL_QSL_SENT || f.QSL_SENT, f.EQSL_QSLSDATE || f.QSLSDATE, 'eqsl'));
      }
    } else if (source === 'qrz') {
      if ((f.QSL_RCVD || '').toUpperCase() === 'Y') pushStatus('qrz', { status: 'confirmed', source: 'qrz' });
      else pushStatus('qrz', sentStatusFrom(f.QSL_SENT, f.QSLSDATE, 'qrz'));
    } else {
      // Generic ADIF: QSL_RCVD/QSL_SENT describe paper cards unless QSL_RCVD_VIA=E.
      if (qslVia.startsWith('E')) {
        const st = adifStatusFrom(f.QSL_RCVD, f.QSLRDATE, 'adif');
        if (st) pushStatus('eqsl', st);
      } else {
        const rcvd = adifStatusFrom(f.QSL_RCVD, f.QSLRDATE, 'adif');
        if (rcvd) pushStatus('paper', rcvd);
      }
      if (!confirmations.paper) {
        const sent = sentStatusFrom(f.QSL_SENT, f.QSLSDATE, 'adif');
        if (sent) pushStatus('paper', sent);
      }
    }
    // Always honour explicit per-provider ADIF fields regardless of source.
    if (!confirmations.lotw) {
      const rcvd = adifStatusFrom(f.LOTW_QSL_RCVD, f.LOTW_QSLRDATE, 'adif');
      const sent = sentStatusFrom(f.LOTW_QSL_SENT, f.LOTW_QSLSDATE, 'adif');
      pushStatus('lotw', rcvd || sent);
    } else if (!confirmations.lotw.date && f.LOTW_QSLRDATE) {
      confirmations.lotw.date = adifDateToIso(f.LOTW_QSLRDATE);
    }
    if (!confirmations.eqsl) {
      const rcvd = adifStatusFrom(f.EQSL_QSL_RCVD, f.EQSL_QSLRDATE, 'adif');
      const sent = sentStatusFrom(f.EQSL_QSL_SENT, f.EQSL_QSLSDATE, 'adif');
      pushStatus('eqsl', rcvd || sent);
    } else if (!confirmations.eqsl.date && f.EQSL_QSLRDATE) {
      confirmations.eqsl.date = adifDateToIso(f.EQSL_QSLRDATE);
    }
    const qrzApp = STATUS_FROM_APP[(f[APP_FIELD.qrzStatus] || '').toUpperCase()];
    if (qrzApp && qrzApp !== 'none') {
      confirmations.qrz = { status: qrzApp, date: f[APP_FIELD.qrzDate] ? adifDateToIso(f[APP_FIELD.qrzDate]) : undefined, source: 'adif' };
    }
    const clApp = STATUS_FROM_APP[(f[APP_FIELD.clublogStatus] || '').toUpperCase()];
    if (clApp && clApp !== 'none') {
      confirmations.clublog = { status: clApp, date: f[APP_FIELD.clublogDate] ? adifDateToIso(f[APP_FIELD.clublogDate]) : undefined, source: 'adif' };
    }

    const extra: Record<string, string> = {};
    const extraTypes: Record<string, string> = {};
    for (const [key, value] of Object.entries(f)) {
      const k = key.toUpperCase();
      if (KNOWN_QSO_FIELDS.has(k)) continue;
      extra[k] = value;
      if (rec.types?.[key]) extraTypes[k] = rec.types[key];
    }
    // Re-exporting generated QSL app fields is handled by confirmations; no extras needed.

    const qso: Qso = {
      id: options.idFactory ? options.idFactory() : `${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 10)}`,
      logbookId: options.logbookId,
      call,
      qsoDate,
      timeOn,
      ...(f.TIME_OFF ? { timeOff: normalizeTime(f.TIME_OFF) } : {}),
      band,
      ...(freq !== undefined ? { freq } : {}),
      mode: mode || 'OTHER',
      ...(f.SUBMODE ? { submode: f.SUBMODE.toUpperCase() } : {}),
      rstSent: (f.RST_SENT || '').trim(),
      rstRcvd: (f.RST_RCVD || '').trim(),
      ...(f.SAT_NAME ? { satellite: f.SAT_NAME.trim() } : {}),
      ...(f.SAT_MODE ? { satMode: f.SAT_MODE.trim() } : {}),
      ...(f.PROP_MODE ? { propMode: f.PROP_MODE.trim().toUpperCase() } : f.SAT_NAME ? { propMode: 'SAT' } : {}),
      ...(f.GRIDSQUARE ? { grid: f.GRIDSQUARE.trim().toUpperCase() } : {}),
      ...(f.VUCC_GRIDS ? { vuccGrids: f.VUCC_GRIDS.trim().toUpperCase() } : {}),
      ...(f.MY_GRIDSQUARE ? { myGrid: f.MY_GRIDSQUARE.trim().toUpperCase() } : {}),
      ...(f.DXCC && Number.isFinite(Number(f.DXCC)) ? { dxcc: Number(f.DXCC) } : lookup.dxccCode !== undefined ? { dxcc: lookup.dxccCode } : {}),
      ...(f.COUNTRY ? { country: f.COUNTRY.trim() } : lookup.country ? { country: lookup.country } : {}),
      ...(f.CQZ && Number.isFinite(Number(f.CQZ)) ? { cqZone: Number(f.CQZ) } : lookup.cqZone !== undefined ? { cqZone: lookup.cqZone } : {}),
      ...(f.ITUZ && Number.isFinite(Number(f.ITUZ)) ? { ituZone: Number(f.ITUZ) } : lookup.ituZone !== undefined ? { ituZone: lookup.ituZone } : {}),
      ...(f.CONT ? { continent: f.CONT.trim().toUpperCase() } : lookup.continent ? { continent: lookup.continent } : {}),
      ...(f.PFX ? { prefix: f.PFX.trim().toUpperCase() } : lookup.wpxPrefix ? { prefix: lookup.wpxPrefix } : {}),
      ...(f.STATE ? { state: f.STATE.trim().toUpperCase() } : {}),
      ...(f.IOTA ? { iota: f.IOTA.trim().toUpperCase() } : {}),
      ...(f.NAME ? { name: f.NAME.trim() } : {}),
      ...(f.QTH ? { qth: f.QTH.trim() } : {}),
      ...(f.NOTES ? { notes: f.NOTES.trim() } : {}),
      ...(f.COMMENT ? { comment: f.COMMENT.trim() } : {}),
      ...(f.TX_PWR ? { txPower: f.TX_PWR.trim() } : {}),
      ...(f.STATION_CALLSIGN ? { stationCallsign: f.STATION_CALLSIGN.trim().toUpperCase() } : {}),
      ...(f.OPERATOR ? { operator: f.OPERATOR.trim().toUpperCase() } : {}),
      ...(f.QSL_VIA ? { qslVia: f.QSL_VIA.trim() } : {}),
      confirmations,
      extra,
      ...(Object.keys(extraTypes).length ? { extraTypes } : {}),
      createdAt: nowIso,
      updatedAt: nowIso,
      source: 'adif',
    };
    qsos.push(qso);
  });

  return { qsos, skipped, warnings, errors, header: parsed.header, parsed };
}

/** Base64 helper for uploads via JSON APIs. */
export function adifToBase64(adif: string): string {
  return bytesToBase64(new TextEncoder().encode(adif));
}

export { utcDate, utcTime };

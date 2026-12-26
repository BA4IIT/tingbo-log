import type { Logbook, Qso, WorkspaceData } from './types.js';
import { ADIF_VERSION, APP_NAME, APP_VERSION } from './constants.js';
import { adifDateToIso, escapeCsvCell, isoDateToAdif, isoNow, normalizeTime } from './util.js';
import { qsoToAdifFields } from './adif.js';
import { createDefaultLogbook } from './qso.js';

export interface BackupEnvelope {
  app: string;
  appVersion: string;
  exportedAt: string;
  schemaVersion: 1;
  /** Never includes Cloud API key. */
  data: WorkspaceData;
}

/** JSON backup.  Secrets (e.g. Wavelog/Cloudlog API key) are intentionally stripped. */
export function exportBackupJson(data: WorkspaceData): string {
  const safe: WorkspaceData = {
    ...data,
    cloud: data.cloud ? { ...data.cloud, apiKey: '' } : undefined,
    preferences: { ...data.preferences },
    updatedAt: data.updatedAt || isoNow(),
  };
  const envelope: BackupEnvelope = {
    app: APP_NAME,
    appVersion: APP_VERSION,
    exportedAt: isoNow(),
    schemaVersion: 1,
    data: safe,
  };
  return JSON.stringify(envelope, null, 2);
}

export function parseBackupJson(text: string): WorkspaceData {
  let obj: any;
  try {
    obj = JSON.parse(text);
  } catch {
    throw new Error('备份文件不是有效的 JSON');
  }
  const data: any = obj?.data ?? obj;
  if (!data || typeof data !== 'object') throw new Error('备份文件结构无效');
  if (!Array.isArray(data.qsos)) throw new Error('备份文件缺少 QSO 列表');
  if (!Array.isArray(data.logbooks) || data.logbooks.length === 0) {
    data.logbooks = [createDefaultLogbook('主日志')];
  }
  const logbooks: Logbook[] = data.logbooks.map((lb: any, index: number) => ({
    id: String(lb.id || `log_restored_${index}`),
    name: String(lb.name || `日志 ${index + 1}`),
    description: lb.description ? String(lb.description) : '',
    createdAt: lb.createdAt || isoNow(),
    updatedAt: lb.updatedAt || isoNow(),
    ...(lb.color ? { color: String(lb.color) } : {}),
  }));
  const logbookIds = new Set(logbooks.map((lb) => lb.id));
  const fallbackLogbook = logbooks[0].id;
  const qsos: Qso[] = data.qsos
    .filter((q: any) => q && typeof q === 'object')
    .map((q: any, index: number) => normalizeRestoredQso(q, index, logbookIds, fallbackLogbook));
  return {
    schemaVersion: 1,
    profile: {
      callsign: String(data.profile?.callsign || ''),
      grid: String(data.profile?.grid || ''),
      name: data.profile?.name ? String(data.profile.name) : '',
      qth: data.profile?.qth ? String(data.profile.qth) : '',
      cqZone: data.profile?.cqZone,
      ituZone: data.profile?.ituZone,
      dxcc: data.profile?.dxcc,
      state: data.profile?.state,
      iota: data.profile?.iota,
    },
    logbooks,
    qsos,
    awardApplications: normalizeApplications(data.awardApplications),
    ...(data.cloud ? { cloud: { ...data.cloud, apiKey: String(data.cloud.apiKey || '') } } : {}),
    ...(data.cloudSync ? { cloudSync: data.cloudSync } : {}),
    preferences: data.preferences && typeof data.preferences === 'object' ? data.preferences : {},
    updatedAt: data.updatedAt || isoNow(),
  };
}

function normalizeRestoredQso(q: any, index: number, logbookIds: Set<string>, fallbackLogbook: string): Qso {
  const now = isoNow();
  const call = String(q.call || '').trim().toUpperCase();
  const confirmations = q.confirmations && typeof q.confirmations === 'object' ? { ...q.confirmations } : {};
  return {
    id: String(q.id || `qso_restored_${Date.now()}_${index}`),
    logbookId: logbookIds.has(q.logbookId) ? q.logbookId : fallbackLogbook,
    call,
    qsoDate: String(q.qsoDate || '').slice(0, 10),
    timeOn: normalizeTime(String(q.timeOn || '000000')),
    ...(q.timeOff ? { timeOff: normalizeTime(String(q.timeOff)) } : {}),
    band: String(q.band || ''),
    ...(q.freq !== undefined && q.freq !== null && Number.isFinite(Number(q.freq)) ? { freq: Number(q.freq) } : {}),
    mode: String(q.mode || '').toUpperCase(),
    ...(q.submode ? { submode: String(q.submode).toUpperCase() } : {}),
    rstSent: String(q.rstSent || ''),
    rstRcvd: String(q.rstRcvd || ''),
    ...(q.satellite ? { satellite: String(q.satellite) } : {}),
    ...(q.satMode ? { satMode: String(q.satMode) } : {}),
    ...(q.propMode ? { propMode: String(q.propMode) } : {}),
    ...(q.grid ? { grid: String(q.grid) } : {}),
    ...(q.vuccGrids ? { vuccGrids: String(q.vuccGrids) } : {}),
    ...(q.myGrid ? { myGrid: String(q.myGrid) } : {}),
    ...(q.dxcc !== undefined && q.dxcc !== null ? { dxcc: Number(q.dxcc) } : {}),
    ...(q.country ? { country: String(q.country) } : {}),
    ...(q.cqZone !== undefined && q.cqZone !== null ? { cqZone: Number(q.cqZone) } : {}),
    ...(q.ituZone !== undefined && q.ituZone !== null ? { ituZone: Number(q.ituZone) } : {}),
    ...(q.continent ? { continent: String(q.continent) } : {}),
    ...(q.prefix ? { prefix: String(q.prefix) } : {}),
    ...(q.state ? { state: String(q.state) } : {}),
    ...(q.iota ? { iota: String(q.iota) } : {}),
    ...(q.name ? { name: String(q.name) } : {}),
    ...(q.qth ? { qth: String(q.qth) } : {}),
    ...(q.notes ? { notes: String(q.notes) } : {}),
    ...(q.comment ? { comment: String(q.comment) } : {}),
    ...(q.txPower ? { txPower: String(q.txPower) } : {}),
    ...(q.stationCallsign ? { stationCallsign: String(q.stationCallsign) } : {}),
    ...(q.operator ? { operator: String(q.operator) } : {}),
    ...(q.qslVia ? { qslVia: String(q.qslVia) } : {}),
    confirmations,
    extra: q.extra && typeof q.extra === 'object' ? { ...q.extra } : {},
    ...(q.extraTypes && typeof q.extraTypes === 'object' ? { extraTypes: { ...q.extraTypes } } : {}),
    createdAt: q.createdAt || now,
    updatedAt: q.updatedAt || now,
    ...(q.source ? { source: q.source } : {}),
  };
}

function normalizeApplications(value: any): WorkspaceData['awardApplications'] {
  if (!value || typeof value !== 'object') return {};
  const out: WorkspaceData['awardApplications'] = {};
  for (const [k, v] of Object.entries(value)) {
    if (Array.isArray(v)) out[k] = v.map(String);
  }
  return out;
}

/** Merge a backup into existing data (keeps existing log/QSO ids, avoids duplicate QSOs). */
export function mergeWorkspaceData(existing: WorkspaceData, incoming: WorkspaceData): WorkspaceData {
  const logbooks = [...existing.logbooks];
  const mapLogbookId = new Map<string, string>();
  for (const lb of incoming.logbooks) {
    const same = existing.logbooks.find((x) => x.id === lb.id) || existing.logbooks.find((x) => x.name === lb.name);
    if (same) mapLogbookId.set(lb.id, same.id);
    else {
      logbooks.push(lb);
      mapLogbookId.set(lb.id, lb.id);
    }
  }
  const existingKeys = new Set(
    existing.qsos.map((q) => [q.call, q.qsoDate, q.timeOn.slice(0, 4), q.band, q.mode].join('|')),
  );
  const existingIds = new Set(existing.qsos.map((q) => q.id));
  const qsos = [...existing.qsos];
  for (const q of incoming.qsos) {
    const key = [q.call, q.qsoDate, q.timeOn.slice(0, 4), q.band, q.mode].join('|');
    if (existingKeys.has(key)) continue;
    let id = q.id;
    if (existingIds.has(id)) id = `${q.id}_${Math.random().toString(36).slice(2, 7)}`;
    existingKeys.add(key);
    existingIds.add(id);
    qsos.push({ ...q, id, logbookId: mapLogbookId.get(q.logbookId) || logbooks[0].id });
  }
  const applications: WorkspaceData['awardApplications'] = { ...existing.awardApplications };
  for (const [award, keys] of Object.entries(incoming.awardApplications)) {
    applications[award] = Array.from(new Set([...(applications[award] || []), ...keys]));
  }
  return {
    ...existing,
    logbooks,
    qsos,
    awardApplications: applications,
    updatedAt: isoNow(),
  };
}

const CSV_COLUMNS = [
  'LOGBOOK', 'CALL', 'QSO_DATE', 'TIME_ON', 'TIME_OFF', 'BAND', 'FREQ', 'MODE', 'SUBMODE',
  'RST_SENT', 'RST_RCVD', 'SAT_NAME', 'SAT_MODE', 'PROP_MODE', 'GRIDSQUARE', 'VUCC_GRIDS',
  'MY_GRIDSQUARE', 'DXCC', 'COUNTRY', 'CQZ', 'ITUZ', 'CONT', 'PFX', 'STATE', 'IOTA', 'NAME',
  'QTH', 'TX_PWR', 'STATION_CALLSIGN', 'OPERATOR', 'QSL_VIA',
  'QSL_SENT', 'QSL_RCVD', 'QSLRDATE', 'LOTW_QSL_SENT', 'LOTW_QSL_RCVD', 'LOTW_QSLRDATE',
  'EQSL_QSL_SENT', 'EQSL_QSL_RCVD', 'EQSL_QSLRDATE', 'QRZ_QSL', 'QRZ_QSL_DATE',
  'CLUBLOG_QSL', 'CLUBLOG_QSL_DATE', 'NOTES', 'COMMENT', 'EXTRA_JSON',
];

/** CSV export with a UTF-8 BOM so Excel opens Chinese text correctly. */
export function exportCsv(qsos: Qso[], logbooks: Logbook[] = []): string {
  const logbookNames = new Map(logbooks.map((lb) => [lb.id, lb.name]));
  const lines: string[] = [CSV_COLUMNS.join(',')];
  for (const qso of qsos) {
    const { fields } = qsoToAdifFields(qso);
    const row: Record<string, unknown> = {
      ...fields,
      LOGBOOK: logbookNames.get(qso.logbookId) || '',
      QRZ_QSL: qso.confirmations?.qrz?.status || '',
      QRZ_QSL_DATE: qso.confirmations?.qrz?.date || '',
      CLUBLOG_QSL: qso.confirmations?.clublog?.status || '',
      CLUBLOG_QSL_DATE: qso.confirmations?.clublog?.date || '',
      EXTRA_JSON: Object.keys(qso.extra || {}).length ? JSON.stringify(qso.extra) : '',
    };
    lines.push(CSV_COLUMNS.map((col) => escapeCsvCell(row[col] ?? '')).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** Simple, robust CSV QSO export for spreadsheet use (English headers documented in README). */
export const CSV_EXPORT_COLUMNS = CSV_COLUMNS;

export { ADIF_VERSION, isoDateToAdif, adifDateToIso };

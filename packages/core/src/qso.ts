import type { Logbook, ProviderConfirmation, QslProvider, Qso, QslStatus, StationProfile, WorkspaceData } from './types.js';
import { normalizeCall, normalizeTime, timeToSeconds, adifDateToIso, utcDate, utcTime, isoNow, uniq } from './util.js';
import { normalizeBand } from './bands.js';
import { lookupCallsign } from './callsign.js';
import { defaultRstForMode, parseSnrReport, formatSnrReport } from './modes.js';

export function createDefaultLogbook(name = '主日志', now = new Date()): Logbook {
  return {
    id: `log_${now.getTime().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    name,
    description: '',
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    color: '#35d0ba',
  };
}

export function createEmptyWorkspaceData(profile?: Partial<StationProfile>, now = new Date()): WorkspaceData {
  const logbook = createDefaultLogbook('主日志', now);
  return {
    schemaVersion: 1,
    profile: {
      callsign: profile?.callsign || '',
      grid: profile?.grid || '',
      name: profile?.name || '',
      qth: profile?.qth || '',
      cqZone: profile?.cqZone,
      ituZone: profile?.ituZone,
      dxcc: profile?.dxcc,
      state: profile?.state,
      iota: profile?.iota,
    },
    logbooks: [logbook],
    qsos: [],
    awardApplications: {},
    preferences: {},
    updatedAt: now.toISOString(),
  };
}

export interface NewQsoInput {
  logbookId: string;
  profile?: Partial<StationProfile>;
  now?: Date;
}

/** A blank QSO seeded with current UTC date/time and station defaults. */
export function createEmptyQso(input: NewQsoInput): Qso {
  const now = input.now ?? new Date();
  const stamp = now.toISOString();
  return {
    id: '',
    logbookId: input.logbookId,
    call: '',
    qsoDate: utcDate(now),
    timeOn: utcTime(now),
    band: '20m',
    mode: 'SSB',
    rstSent: '59',
    rstRcvd: '59',
    myGrid: input.profile?.grid || '',
    stationCallsign: input.profile?.callsign || '',
    operator: input.profile?.callsign || '',
    confirmations: {},
    extra: {},
    createdAt: stamp,
    updatedAt: stamp,
    source: 'manual',
  };
}

const CALL_RE = /^[A-Z0-9][A-Z0-9/\\-]{2,24}$/;

export function isValidCallsign(call: string): boolean {
  return CALL_RE.test(normalizeCall(call));
}

export function validateQso(qso: Qso): string[] {
  const errors: string[] = [];
  if (!qso.call.trim()) errors.push('请填写对方呼号');
  else if (!isValidCallsign(qso.call)) errors.push('呼号格式不正确（仅允许字母、数字、斜杠与连字符）');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(qso.qsoDate)) errors.push('UTC 日期格式应为 YYYY-MM-DD');
  if (!/^\d{6}$/.test(qso.timeOn)) errors.push('UTC 时间格式应为 HHMMSS');
  if (!qso.band.trim()) errors.push('请选择波段');
  if (!qso.mode.trim()) errors.push('请选择模式');
  if (!qso.rstSent.trim()) errors.push('请填写己方信号报告 (RST Sent)');
  if (!qso.rstRcvd.trim()) errors.push('请填写对方信号报告 (RST Rcvd)');
  return errors;
}

/** Normalise user-entered QSO fields and fill derived DXCC / CQ zone / prefix data. */
export function normalizeQso(qso: Qso, now = new Date()): Qso {
  const call = normalizeCall(qso.call);
  const lookup = call ? lookupCallsign(call) : undefined;
  const band = normalizeBand(qso.band);
  const outgoing: Qso = {
    ...qso,
    call,
    band,
    qsoDate: qso.qsoDate,
    timeOn: normalizeTime(qso.timeOn),
    ...(qso.timeOff ? { timeOff: normalizeTime(qso.timeOff) } : {}),
    mode: (qso.mode || '').trim().toUpperCase(),
    submode: qso.submode?.trim() ? qso.submode.trim().toUpperCase() : undefined,
    rstSent: (qso.rstSent || '').trim(),
    rstRcvd: (qso.rstRcvd || '').trim(),
    grid: qso.grid?.trim().toUpperCase() || undefined,
    vuccGrids: qso.vuccGrids?.trim().toUpperCase() || undefined,
    myGrid: qso.myGrid?.trim().toUpperCase() || undefined,
    state: qso.state?.trim().toUpperCase() || undefined,
    iota: qso.iota?.trim().toUpperCase() || undefined,
    satellite: qso.satellite?.trim() || undefined,
    satMode: qso.satMode?.trim().toUpperCase() || undefined,
    propMode: qso.satellite ? (qso.propMode?.trim().toUpperCase() || 'SAT') : qso.propMode?.trim().toUpperCase() || undefined,
    dxcc: qso.dxcc ?? lookup?.dxccCode,
    country: qso.country?.trim() || lookup?.country,
    cqZone: qso.cqZone ?? lookup?.cqZone,
    ituZone: qso.ituZone ?? lookup?.ituZone,
    continent: qso.continent?.trim().toUpperCase() || lookup?.continent,
    prefix: qso.prefix?.trim().toUpperCase() || lookup?.wpxPrefix,
    extra: { ...(qso.extra || {}) },
    confirmations: { ...(qso.confirmations || {}) },
    updatedAt: now.toISOString(),
  };
  // Remove undefined keys that are optional to keep JSON tidy
  for (const key of ['timeOff', 'submode', 'satellite', 'satMode', 'propMode', 'grid', 'vuccGrids', 'state', 'iota', 'country', 'continent', 'prefix'] as const) {
    if ((outgoing as any)[key] === undefined) delete (outgoing as any)[key];
  }
  return outgoing;
}

/** Refresh derived country fields from a callsign while keeping user overrides. */
export function enrichQsoFromCall(call: string): Partial<Qso> {
  const lookup = lookupCallsign(call);
  return {
    dxcc: lookup.dxccCode,
    country: lookup.country,
    cqZone: lookup.cqZone,
    ituZone: lookup.ituZone,
    continent: lookup.continent,
    prefix: lookup.wpxPrefix,
  };
}

export function suggestRst(mode: string): string {
  return defaultRstForMode(mode);
}

export function confirmationIsConfirmed(qso: Qso, provider: QslProvider): boolean {
  return qso.confirmations?.[provider]?.status === 'confirmed';
}

export function confirmedProviders(qso: Qso): QslProvider[] {
  const providers: QslProvider[] = ['paper', 'lotw', 'eqsl', 'qrz', 'clublog'];
  return providers.filter((p) => confirmationIsConfirmed(qso, p));
}

export function isConfirmedAny(qso: Qso): boolean {
  return confirmedProviders(qso).length > 0;
}

/** Award credit uses QSL card or LoTW; optional eQSL if the user explicitly relaxes the rule. */
export function isConfirmedForAward(qso: Qso, acceptEqsl = false): boolean {
  if (confirmationIsConfirmed(qso, 'paper') || confirmationIsConfirmed(qso, 'lotw')) return true;
  return acceptEqsl && confirmationIsConfirmed(qso, 'eqsl');
}

export function qslStatusFromDate(date?: string): QslStatus {
  return { status: 'confirmed', date, source: 'manual' };
}

/** Find previous QSOs with the same callsign (all logbooks). Sorted newest first. */
export function findWorkedBefore(qsos: Qso[], call: string, excludeId?: string): Qso[] {
  const target = normalizeCall(call);
  if (!target) return [];
  return qsos
    .filter((q) => q.id !== excludeId && normalizeCall(q.call) === target)
    .sort((a, b) => (b.qsoDate + b.timeOn).localeCompare(a.qsoDate + a.timeOn));
}

/** Map callsign -> number of QSOs, used for "曾通联" badges. */
export function countByCall(qsos: Qso[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const q of qsos) {
    const call = normalizeCall(q.call);
    if (!call) continue;
    map.set(call, (map.get(call) || 0) + 1);
  }
  return map;
}

export function duplicateKey(q: Pick<Qso, 'call' | 'qsoDate' | 'timeOn' | 'band' | 'mode'>): string {
  return [normalizeCall(q.call), q.qsoDate, `t${(q.timeOn || '').slice(0, 4)}`, normalizeBand(q.band).toLowerCase(), (q.mode || '').toUpperCase()].join('|');
}

/** Find QSOs already present in the target list that duplicate imported records. */
export function findDuplicateQsoIds(existing: Qso[], incoming: Qso[]): Set<string> {
  const existingKeys = new Set(existing.map((q) => duplicateKey(q)));
  const result = new Set<string>();
  for (const q of incoming) {
    if (existingKeys.has(duplicateKey(q))) result.add(q.id);
  }
  return result;
}

export function compareQsoChronological(a: Qso, b: Qso): number {
  return (b.qsoDate + b.timeOn).localeCompare(a.qsoDate + a.timeOn);
}

/** Worked-before summary for UI hints. */
export interface WorkedBeforeSummary {
  count: number;
  last?: Qso;
  bands: string[];
  modes: string[];
  satellites: string[];
  confirmed: boolean;
  confirmedSources: QslProvider[];
}

export function summarizeWorkedBefore(qsos: Qso[]): WorkedBeforeSummary {
  const sorted = [...qsos].sort(compareQsoChronological);
  return {
    count: qsos.length,
    last: sorted[0],
    bands: uniq(qsos.map((q) => q.band).filter(Boolean)),
    modes: uniq(qsos.map((q) => q.mode).filter(Boolean)),
    satellites: uniq(qsos.map((q) => q.satellite || '').filter(Boolean)),
    confirmed: qsos.some((q) => isConfirmedAny(q)),
    confirmedSources: uniq(qsos.flatMap((q) => confirmedProviders(q))),
  };
}

function normalizeProviderDate(value?: string): string {
  if (!value) return utcDate();
  if (/^\d{8}$/.test(value)) return adifDateToIso(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? utcDate() : utcDate(d);
}

export interface ApplyConfirmationsResult {
  qsos: Qso[];
  matched: number;
  unmatched: ProviderConfirmation[];
  updatedQsoIds: string[];
  alreadyConfirmed: number;
}

/**
 * Apply confirmations retrieved from LoTW/eQSL/QRZ/Club Log to local QSOs.
 * Matching is by callsign + QSO date + (band/mode when present) + closest UTC time.
 */
export function applyProviderConfirmations(
  qsos: Qso[],
  confirmations: ProviderConfirmation[],
  source: Exclude<QslProvider, 'paper'>,
  options: { acceptEqsl?: boolean } = {},
): ApplyConfirmationsResult {
  const index = new Map<string, Qso[]>();
  for (const q of qsos) {
    const key = `${normalizeCall(q.call)}|${q.qsoDate}`;
    const arr = index.get(key);
    if (arr) arr.push(q);
    else index.set(key, [q]);
  }
  const updated = new Map<string, Qso>();
  const unmatched: ProviderConfirmation[] = [];
  const updatedIds: string[] = [];
  let matched = 0;
  let alreadyConfirmed = 0;
  const today = utcDate();

  for (const confirmation of confirmations) {
    const call = normalizeCall(confirmation.call);
    const date = normalizeProviderDate(confirmation.qsoDate);
    const cands = index.get(`${call}|${date}`);
    if (!cands || cands.length === 0) {
      unmatched.push(confirmation);
      continue;
    }
    const band = confirmation.band ? normalizeBand(confirmation.band) : '';
    const mode = (confirmation.mode || '').toUpperCase();
    const time = normalizeTime(confirmation.timeOn);
    let filtered = cands.filter((q) => (!band || normalizeBand(q.band) === band));
    if (mode) {
      const byMode = filtered.filter((q) => q.mode.toUpperCase() === mode || (q.submode || '').toUpperCase() === mode);
      if (byMode.length) filtered = byMode;
      else if (filtered.length === 0) filtered = cands.filter((q) => (!band || normalizeBand(q.band) === band));
    }
    if (filtered.length === 0) {
      unmatched.push(confirmation);
      continue;
    }
    let chosen: Qso;
    if (time) {
      const t = timeToSeconds(time);
      chosen = [...filtered].sort(
        (a, b) => Math.abs(timeToSeconds(a.timeOn) - t) - Math.abs(timeToSeconds(b.timeOn) - t),
      )[0];
      // LoTW confirmations should be nearly exact; eQSL may arrive with a slightly different clock.
      const tolerance = source === 'lotw' || source === 'qrz' ? 5 * 60 : 30 * 60;
      if (Math.abs(timeToSeconds(chosen.timeOn) - t) > tolerance) {
        // Accept if the date/band/mode group has exactly one candidate (common for eQSL)
        if (filtered.length !== 1) {
          unmatched.push(confirmation);
          continue;
        }
      }
    } else {
      chosen = filtered[0];
    }
    const existing = updated.get(chosen.id) || chosen;
    const prev = existing.confirmations?.[source];
    if (prev?.status === 'confirmed') {
      alreadyConfirmed++;
      continue; // keep existing confirmed date/source
    }
    matched++;
    const nextConfirmation: QslStatus = {
      status: 'confirmed',
      date: normalizeProviderDate(confirmation.qslDate || today),
      source,
    };
    const merged: Qso = {
      ...existing,
      confirmations: { ...(existing.confirmations || {}), [source]: nextConfirmation },
      updatedAt: isoNow(),
    };
    updated.set(chosen.id, merged);
    if (!updatedIds.includes(chosen.id)) updatedIds.push(chosen.id);
  }

  const nextQsos = qsos.map((q) => updated.get(q.id) || q);
  return { qsos: nextQsos, matched, unmatched, updatedQsoIds: updatedIds, alreadyConfirmed };
}

/** Format an SNR report from an FT8/FT4 decoder into RST text. */
export function reportFromSnr(snr: number): string {
  return formatSnrReport(snr);
}

export function snrValue(rst: string): number | undefined {
  return parseSnrReport(rst);
}

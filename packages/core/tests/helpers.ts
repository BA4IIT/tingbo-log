import type { Qso, QslProvider, QslStatusValue } from '../src/types.js';
import { createDefaultLogbook } from '../src/qso.js';

export function mkQso(partial: Partial<Qso> = {}): Qso {
  const now = '2026-12-26T00:00:00.000Z';
  return {
    id: partial.id || `q_${Math.random().toString(36).slice(2, 10)}`,
    logbookId: partial.logbookId || 'main',
    call: partial.call || 'BA4IIT',
    qsoDate: partial.qsoDate || '2026-12-26',
    timeOn: partial.timeOn || '120000',
    band: partial.band || '20m',
    mode: partial.mode || 'FT8',
    rstSent: partial.rstSent ?? '-10',
    rstRcvd: partial.rstRcvd ?? '-12',
    confirmations: partial.confirmations || {},
    extra: partial.extra || {},
    createdAt: partial.createdAt || now,
    updatedAt: partial.updatedAt || now,
    ...partial,
  };
}

export function confirmedBy(providers: QslProvider[], status: QslStatusValue = 'confirmed'): Qso['confirmations'] {
  const out: Qso['confirmations'] = {};
  for (const p of providers) out[p] = { status, date: '2026-12-20', source: 'manual' };
  return out;
}

export const MAIN_LOGBOOK = createDefaultLogbook('主日志', new Date('2026-01-01T00:00:00Z'));

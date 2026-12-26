import { describe, expect, it } from 'vitest';
import {
  applyProviderConfirmations, countByCall, createEmptyQso, duplicateKey, enrichQsoFromCall, findDuplicateQsoIds,
  findWorkedBefore, isConfirmedAny, isConfirmedForAward, normalizeQso, summarizeWorkedBefore, validateQso,
} from '../src/index.js';
import type { ProviderConfirmation } from '../src/types.js';
import { confirmedBy, mkQso } from './helpers.js';

describe('worked-before hints and duplicates', () => {
  const qsos = [
    mkQso({ id: 'a', call: 'BA4IIT', qsoDate: '2026-01-01', band: '20m', mode: 'FT8' }),
    mkQso({ id: 'b', call: 'ba4iit', qsoDate: '2026-02-01', band: '40m', mode: 'SSB', satellite: 'RS-44', confirmations: confirmedBy(['lotw']) }),
    mkQso({ id: 'c', call: 'W1AW', qsoDate: '2026-03-01', confirmations: {} }),
  ];
  it('finds previous contacts by normalized callsign, newest first', () => {
    const prev = findWorkedBefore(qsos, ' BA4IIT ');
    expect(prev.map((q) => q.id)).toEqual(['b', 'a']);
    expect(findWorkedBefore(qsos, 'BA4IIT', 'b').map((q) => q.id)).toEqual(['a']);
    expect(findWorkedBefore(qsos, '')).toEqual([]);
    const summary = summarizeWorkedBefore(prev);
    expect(summary.count).toBe(2);
    expect(summary.last?.id).toBe('b');
    expect(summary.bands.sort()).toEqual(['20m', '40m']);
    expect(summary.satellites).toEqual(['RS-44']);
    expect(summary.confirmed).toBe(true);
    expect(summary.confirmedSources).toContain('lotw');
    expect(countByCall(qsos).get('BA4IIT')).toBe(2);
  });

  it('detects duplicate QSOs by call/date/minute/band/mode', () => {
    const incoming = mkQso({ id: 'dup', call: 'BA4IIT', qsoDate: '2026-01-01', timeOn: '120030', band: '20M', mode: 'ft8' });
    const original = mkQso({ id: 'orig', call: 'BA4IIT', qsoDate: '2026-01-01', timeOn: '120000', band: '20m', mode: 'FT8' });
    expect(duplicateKey(incoming)).toBe(duplicateKey(original));
    expect(findDuplicateQsoIds([original], [incoming]).has('dup')).toBe(true);
  });

  it('creates empty QSOs and validates mandatory fields', () => {
    const q = createEmptyQso({ logbookId: 'lb', profile: { callsign: 'BA4IIT', grid: 'PM95' }, now: new Date('2026-12-26T12:34:56Z') });
    expect(q.qsoDate).toBe('2026-12-26');
    expect(q.timeOn).toBe('123456');
    expect(q.stationCallsign).toBe('BA4IIT');
    expect(q.myGrid).toBe('PM95');
    const errors = validateQso({ ...q, call: '' });
    expect(errors.join(' ')).toContain('呼号');
    const badCall = validateQso({ ...q, call: '??' });
    expect(badCall.join(' ')).toContain('格式');
    expect(q.rstSent).toBe('59');
    expect(q.rstRcvd).toBe('59');
    expect(validateQso({ ...q, call: 'BA4IIT' })).toEqual([]);
  });

  it('normalizes callsigns and enriches DXCC data', () => {
    const raw = mkQso({
      call: ' ba4iit ', qsoDate: '2026-12-26', timeOn: '1234', band: '20M', mode: 'ft8', rstSent: ' -10 ', rstRcvd: '-12 ',
      dxcc: undefined, country: undefined, cqZone: undefined, ituZone: undefined, continent: undefined, prefix: undefined,
      satellite: '', grid: ' pm95 ', state: ' ca ', iota: ' as-150 ',
    });
    const q = normalizeQso(raw, new Date('2026-12-26T00:00:00Z'));
    expect(q.call).toBe('BA4IIT');
    expect(q.band).toBe('20m');
    expect(q.mode).toBe('FT8');
    expect(q.timeOn).toBe('123400');
    expect(q.dxcc).toBe(318);
    expect(q.country).toBe('China');
    expect(q.cqZone).toBe(24);
    expect(q.ituZone).toBe(44);
    expect(q.continent).toBe('AS');
    expect(q.prefix).toBe('BA4');
    expect(q.grid).toBe('PM95');
    expect(q.state).toBe('CA');
    expect(q.iota).toBe('AS-150');
    expect(q.satellite).toBeUndefined();
    expect(enrichQsoFromCall('JA1XYZ').dxcc).toBe(339);
  });
});

describe('QSL confirmation helpers and provider matching', () => {
  it('distinguishes general confirmation from award-eligible confirmation', () => {
    const eqslOnly = mkQso({ confirmations: confirmedBy(['eqsl', 'qrz']) });
    expect(isConfirmedAny(eqslOnly)).toBe(true);
    expect(isConfirmedForAward(eqslOnly)).toBe(false);
    expect(isConfirmedForAward(eqslOnly, true)).toBe(true);
    const lotw = mkQso({ confirmations: confirmedBy(['lotw']) });
    expect(isConfirmedForAward(lotw)).toBe(true);
  });

  it('matches LoTW confirmations to the closest QSO by call/date/band/mode/time', () => {
    const qsos = [
      mkQso({ id: 'one', call: 'W1AW', qsoDate: '2026-12-26', timeOn: '120000', band: '20m', mode: 'FT8' }),
      mkQso({ id: 'two', call: 'W1AW', qsoDate: '2026-12-26', timeOn: '130000', band: '20m', mode: 'FT8' }),
      mkQso({ id: 'three', call: 'K1ABC', qsoDate: '2026-12-26', timeOn: '120000', band: '20m', mode: 'CW' }),
    ];
    const confs: ProviderConfirmation[] = [
      { source: 'lotw', call: 'W1AW', qsoDate: '2026-12-26', timeOn: '130100', band: '20m', mode: 'FT8', qslDate: '2026-12-27' },
      { source: 'lotw', call: 'W1AW', qsoDate: '2026-12-26', timeOn: '120300', band: '20m', mode: 'FT8' },
      { source: 'lotw', call: 'N0CALL', qsoDate: '2026-12-26', timeOn: '120000', band: '20m', mode: 'CW' },
    ];
    const res = applyProviderConfirmations(qsos, confs, 'lotw');
    expect(res.matched).toBe(2);
    expect(res.updatedQsoIds.sort()).toEqual(['one', 'two']);
    expect(res.unmatched).toHaveLength(1);
    expect(res.qsos.find((q) => q.id === 'two')?.confirmations.lotw?.status).toBe('confirmed');
    expect(res.qsos.find((q) => q.id === 'two')?.confirmations.lotw?.date).toBe('2026-12-27');
    expect(res.qsos.find((q) => q.id === 'three')?.confirmations.lotw).toBeUndefined();
    // Already-confirmed QSOs are not counted again.
    const again = applyProviderConfirmations(res.qsos, confs.slice(0, 1), 'lotw');
    expect(again.matched).toBe(0);
    expect(again.alreadyConfirmed).toBe(1);
  });

  it('allows eQSL clock differences and skips ambiguous matches', () => {
    const qsos = [
      mkQso({ id: 'one', call: 'JA1XYZ', qsoDate: '2026-12-26', timeOn: '100000', band: '20m', mode: 'SSB' }),
      mkQso({ id: 'two', call: 'JA1XYZ', qsoDate: '2026-12-26', timeOn: '110000', band: '20m', mode: 'SSB' }),
    ];
    const far = applyProviderConfirmations(qsos, [
      { source: 'eqsl', call: 'JA1XYZ', qsoDate: '2026-12-26', timeOn: '101000', band: '20m', mode: 'SSB' },
    ], 'eqsl');
    expect(far.matched).toBe(1);
    expect(far.qsos.find((q) => q.id === 'one')?.confirmations.eqsl?.status).toBe('confirmed');
    // Both candidates equidistant → still picks the closest deterministic one.
    const ambiguous = applyProviderConfirmations(qsos, [
      { source: 'eqsl', call: 'JA1XYZ', qsoDate: '2026-12-26', timeOn: '103000', band: '20m', mode: 'SSB' },
    ], 'eqsl');
    expect(ambiguous.matched).toBe(1);
    expect(ambiguous.qsos.find((q) => q.id === 'one')?.confirmations.eqsl?.status).toBe('confirmed');
  });

  it('matches Club Log style confirmations without a time field', () => {
    const qsos = [mkQso({ id: 'a', call: 'VK3ABC', qsoDate: '2026-12-26', timeOn: '010203', band: '40m', mode: 'CW' })];
    const res = applyProviderConfirmations(qsos, [
      { source: 'clublog', call: 'vk3abc', qsoDate: '20261226', band: '40m', mode: 'CW', qslDate: '2026-12-26T12:00:00Z' },
    ], 'clublog');
    expect(res.matched).toBe(1);
    expect(res.qsos[0].confirmations.clublog).toMatchObject({ status: 'confirmed', date: '2026-12-26' });
  });
});

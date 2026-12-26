import { describe, expect, it } from 'vitest';
import {
  computeAwards, toggleAwardApplication, missingRequiredAwardKeys, awardSummaryLine, AWARD_META, AWARD_ORDER,
} from '../src/awards.js';
import { confirmedBy, mkQso } from './helpers.js';

describe('award engine', () => {
  it('has all six requested awards and targets', () => {
    expect(AWARD_ORDER).toEqual(['DXCC', 'WAS', 'WAZ', 'WPX', 'VUCC', 'IOTA']);
    expect(AWARD_META.DXCC.target).toBe(100);
    expect(AWARD_META.WAS.target).toBe(50);
    expect(AWARD_META.WAZ.target).toBe(40);
    expect(AWARD_META.WPX.target).toBe(400);
    expect(AWARD_META.VUCC.target).toBe(100);
    expect(AWARD_META.IOTA.target).toBe(100);
  });

  it('computes DXCC confirmed/applied/pending states and ignores deleted entities', () => {
    const qsos = [
      mkQso({ id: 'cn', call: 'BA4IIT', dxcc: 318, country: 'China', confirmations: confirmedBy(['paper']) }),
      mkQso({ id: 'us', call: 'W1AW', dxcc: 291, country: 'United States', confirmations: confirmedBy(['lotw']) }),
      mkQso({ id: 'jp', call: 'JA1XYZ', dxcc: 339, country: 'Japan', confirmations: confirmedBy(['eqsl']) }),
      mkQso({ id: 'de', call: 'DL1ABC', dxcc: 230, country: 'Germany', qsoDate: '2026-12-02' }),
      mkQso({ id: 'fr', call: 'F1ABC', dxcc: 227, country: 'France', qsoDate: '2026-12-03' }),
      mkQso({ id: 'deleted', call: 'X1XX', dxcc: 999, country: 'Nowhere' }),
    ];
    const awards = computeAwards(qsos, { DXCC: ['230'] });
    expect(awards.DXCC.counts).toMatchObject({ confirmed: 2, applied: 1, pending: 2, worked: 5 });
    expect(awards.DXCC.target).toBe(100);
    expect(awards.DXCC.achieved).toBe(2);
    expect(awards.DXCC.complete).toBe(false);
    expect(awards.DXCC.items.find((i) => i.key === '318')?.status).toBe('confirmed');
    expect(awards.DXCC.items.find((i) => i.key === '339')?.status).toBe('pending'); // eQSL not counted by default
    expect(awards.DXCC.items.find((i) => i.key === '230')?.status).toBe('applied');
    expect(awards.DXCC.items.find((i) => i.key === '227')?.status).toBe('pending');
    expect(awards.DXCC.items.find((i) => i.key === '999')).toBeUndefined();
    expect(awards.DXCC.notes).toContain('还差 98');
    // Relaxing to eQSL counts Japan.
    const relaxed = computeAwards(qsos, { DXCC: ['230'] }, { acceptEqsl: true });
    expect(relaxed.DXCC.counts.confirmed).toBe(3);
  });

  it('tracks WAS states excluding DC', () => {
    const qsos = [
      mkQso({ id: 'ca', call: 'W6ABC', state: 'CA', confirmations: confirmedBy(['paper']) }),
      mkQso({ id: 'tx', call: 'N5ABC', state: 'TX', confirmations: {} }),
      mkQso({ id: 'ny', call: 'K2ABC', state: 'NY', confirmations: {} }),
      mkQso({ id: 'dc', call: 'W3ABC', state: 'DC', confirmations: confirmedBy(['paper']) }),
    ];
    const awards = computeAwards(qsos, { WAS: ['NY'] });
    expect(awards.WAS.counts).toMatchObject({ confirmed: 1, applied: 1, pending: 1, worked: 3 });
    expect(awards.WAS.items.map((i) => i.key).sort()).toEqual(['CA', 'NY', 'TX']);
    const missing = missingRequiredAwardKeys(awards.WAS);
    expect(missing).toHaveLength(47);
    expect(missing).not.toContain('CA');
    expect(missing).not.toContain('DC');
  });

  it('tracks WAZ zones 1-40 using CQZ or callsign inference', () => {
    const qsos = [
      mkQso({ id: 'z5', call: 'W1AW', cqZone: 5, confirmations: confirmedBy(['lotw']) }),
      mkQso({ id: 'z24', call: 'BA4IIT', confirmations: confirmedBy(['paper']) }), // inferred CQ 24
      mkQso({ id: 'z14', call: 'DL1ABC', cqZone: 14, confirmations: {} }),
      mkQso({ id: 'z8', call: 'VP2E', cqZone: 8, confirmations: {} }),
      mkQso({ id: 'z99', call: 'TEST', cqZone: 99, confirmations: confirmedBy(['paper']) }),
    ];
    const awards = computeAwards(qsos, { WAZ: ['8'] });
    expect(awards.WAZ.counts).toMatchObject({ confirmed: 2, applied: 1, pending: 1, worked: 4 });
    expect(awards.WAZ.items.map((i) => i.key).sort()).toEqual(['14', '24', '5', '8']);
    expect(missingRequiredAwardKeys(awards.WAZ)).toHaveLength(36);
  });

  it('tracks WPX prefixes from the PFX field or callsign rules', () => {
    const qsos = [
      mkQso({ id: 'p1', call: 'BA4IIT', prefix: 'BA4', confirmations: confirmedBy(['paper']) }),
      mkQso({ id: 'p2', call: 'W1AW', prefix: 'W1', confirmations: confirmedBy(['lotw']) }),
      mkQso({ id: 'p3', call: 'JA1XYZ', prefix: 'JA1', confirmations: {} }),
      mkQso({ id: 'p4', call: 'VP2E', prefix: 'VP2E', confirmations: {} }),
    ];
    const awards = computeAwards(qsos, { WPX: ['VP2E'] });
    expect(awards.WPX.counts).toMatchObject({ confirmed: 2, applied: 1, pending: 1, worked: 4 });
    expect(awards.WPX.items.map((i) => i.key).sort()).toEqual(['BA4', 'JA1', 'VP2E', 'W1']);
    expect(awards.WPX.target).toBe(400);
  });

  it('tracks IOTA references and invalid formats', () => {
    const qsos = [
      mkQso({ id: 'i1', call: 'BA4IIT', iota: 'AS-150', confirmations: confirmedBy(['paper']) }),
      mkQso({ id: 'i2', call: 'DL1ABC', iota: 'EU-005', confirmations: {} }),
      mkQso({ id: 'i3', call: 'F1ABC', iota: 'EU-064', confirmations: {} }),
      mkQso({ id: 'i4', call: 'W1AW', iota: 'not-iota', confirmations: confirmedBy(['paper']) }),
    ];
    const awards = computeAwards(qsos, { IOTA: ['EU-005'] });
    expect(awards.IOTA.counts).toMatchObject({ confirmed: 1, applied: 1, pending: 1, worked: 3 });
    expect(awards.IOTA.items.map((i) => i.key).sort()).toEqual(['AS-150', 'EU-005', 'EU-064']);
  });

  it('tracks VUCC per band with 4-character grids and selects the best band', () => {
    const qsos = [
      mkQso({ id: 'v1', call: 'W1AW', band: '2m', grid: 'FN31pr', confirmations: confirmedBy(['paper']) }),
      mkQso({ id: 'v2', call: 'W2ABC', band: '2m', grid: 'FN32', confirmations: confirmedBy(['lotw']) }),
      mkQso({ id: 'v3', call: 'W3ABC', band: '2m', grid: 'FM19', confirmations: {} }),
      mkQso({ id: 'v4', call: 'W4ABC', band: '2m', grid: 'FM29', confirmations: {} }),
      mkQso({ id: 'v5', call: 'W5ABC', band: '70cm', grid: 'EM12', confirmations: confirmedBy(['paper']) }),
      mkQso({ id: 'v6', call: 'W6ABC', band: '20m', grid: 'CM87', confirmations: confirmedBy(['paper']) }), // not VHF
      mkQso({ id: 'v7', call: 'W7ABC', band: '2m', grid: 'FN31aa', confirmations: confirmedBy(['paper']) }), // duplicate grid
    ];
    const awards = computeAwards(qsos, { VUCC: ['2m:FM19'] });
    expect(awards.VUCC.primaryGroup).toBe('2m');
    expect(awards.VUCC.counts).toMatchObject({ confirmed: 2, applied: 1, pending: 1, worked: 4 });
    expect(awards.VUCC.groups?.map((g) => g.key)).toEqual(['2m', '70cm']);
    expect(awards.VUCC.groups?.find((g) => g.key === '70cm')?.counts.confirmed).toBe(1);
    expect(awards.VUCC.target).toBe(100);
    // 6-character mode creates distinct grids from the same 4-character fields.
    const awards6 = computeAwards(qsos, {}, { vuccGridChars: 6 });
    // FN31pr and FN31aa have no 6th pair? They do: first 6 chars FN31PR/FN31AA.
    expect(awards6.VUCC.groups?.find((g) => g.key === '2m')?.items.map((i) => i.key).sort()).toEqual([
      '2m:FM19', '2m:FM29', '2m:FN31AA', '2m:FN31PR', '2m:FN32',
    ]);
  });

  it('supports toggling applied marks and summary output', () => {
    let apps = toggleAwardApplication({}, 'DXCC', '318');
    expect(apps.DXCC).toEqual(['318']);
    apps = toggleAwardApplication(apps, 'DXCC', '318');
    expect(apps.DXCC).toEqual([]);
    const awards = computeAwards([mkQso({ dxcc: 318, confirmations: confirmedBy(['paper']) })]);
    expect(awardSummaryLine(awards.DXCC)).toContain('已确认 1');
    expect(awards.DXCC.complete).toBe(false);
    expect(awards.DXCC.items[0].label).toBe('China');
  });
});

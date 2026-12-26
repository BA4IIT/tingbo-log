import { describe, expect, it } from 'vitest';
import {
  DXCC_BY_CODE, US_STATE_CODES, US_STATES, lookupCallsign, wpxPrefixForCall, dxccEntity, normalizeBand,
  bandFromFrequency, defaultFrequencyForBand, parseFt8Message, normalizeCall,
} from '../src/index.js';

describe('callsign lookup', () => {
  it('resolves common Chinese, US, Japanese and special callsigns', () => {
    const ba = lookupCallsign('BA4IIT');
    expect(ba.dxccCode).toBe(318);
    expect(ba.country).toBe('China');
    expect(ba.cqZone).toBe(24);
    expect(ba.ituZone).toBe(44);
    expect(ba.continent).toBe('AS');
    expect(ba.wpxPrefix).toBe('BA4');

    const w = lookupCallsign('W1AW');
    expect(w.dxccCode).toBe(291);
    expect(w.country).toBe('United States');
    expect(w.cqZone).toBe(5);
    expect(w.continent).toBe('NA');
    expect(w.wpxPrefix).toBe('W1');

    const ja = lookupCallsign('JA1XYZ');
    expect(ja.dxccCode).toBe(339);
    expect(ja.cqZone).toBe(25);
    expect(ja.wpxPrefix).toBe('JA1');
  });

  it('handles portable prefixes and suffix-letter WPX prefixes', () => {
    const kh6 = lookupCallsign('KH6/W1AW');
    expect(kh6.dxccCode).toBe(110);
    expect(kh6.country).toBe('Hawaii');
    expect(kh6.wpxPrefix).toBe('KH6');
    const vp2e = lookupCallsign('VP2E');
    expect(vp2e.dxccCode).toBe(12);
    expect(vp2e.country).toBe('Anguilla');
    expect(vp2e.wpxPrefix).toBe('VP2E');
    expect(wpxPrefixForCall('W1AW', 'KH6')).toBe('KH6');
    expect(lookupCallsign('').wpxPrefix).toBe('');
    expect(normalizeCall('  ba4iit  ')).toBe('BA4IIT');
  });

  it('has a complete current DXCC and 50 US states dataset', () => {
    const current = Object.values(DXCC_BY_CODE).filter((e) => !e.deleted);
    expect(current.length).toBeGreaterThanOrEqual(340);
    expect(DXCC_BY_CODE[318]?.name).toBe('China');
    expect(dxccEntity(291)?.name).toBe('United States');
    expect(US_STATES.filter((s) => s.code !== 'DC')).toHaveLength(50);
    expect(US_STATE_CODES).toContain('HI');
    expect(US_STATE_CODES).toContain('DC');
  });
});

describe('bands and helpers', () => {
  it('normalizes bands and infers them from frequency', () => {
    expect(normalizeBand('20M')).toBe('20m');
    expect(normalizeBand('70cm')).toBe('70cm');
    expect(normalizeBand('custom-band')).toBe('custom-band');
    expect(bandFromFrequency(14.074)).toBe('20m');
    expect(bandFromFrequency(432.2)).toBe('70cm');
    expect(bandFromFrequency(144.174)).toBe('2m');
    expect(bandFromFrequency(0)).toBe('');
    expect(defaultFrequencyForBand('20m', 'FT8')).toBe(14.074);
    expect(defaultFrequencyForBand('2m', 'FM')).toBe(145.5);
  });
});

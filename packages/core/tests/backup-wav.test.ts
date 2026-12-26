import { describe, expect, it } from 'vitest';
import {
  exportBackupJson, exportCsv, mergeWorkspaceData, parseBackupJson, createEmptyWorkspaceData, createEmptyQso,
  encodeWav, decodeWav, resampleLinear, peakNormalize, buildCloudQsoPayload, normalizeBaseUrl, resolveCloudQsoUrl,
} from '../src/index.js';
import { mkQso } from './helpers.js';

describe('backup, CSV and cloud helpers', () => {
  const logbook = { id: 'main', name: '主日志', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
  const data = {
    ...createEmptyWorkspaceData({ callsign: 'BA4IIT', grid: 'PM95' }),
    logbooks: [logbook],
    qsos: [
      mkQso({ id: 'q1', logbookId: 'main', call: 'W1AW', notes: '包含,逗号与"引号"', name: '张三', extra: { X_KEEP: 'yes' } }),
      mkQso({ id: 'q2', logbookId: 'main', call: 'K1ABC', qsoDate: '2026-12-25' }),
    ],
    cloud: { kind: 'wavelog' as const, baseUrl: 'https://log.example.com', apiKey: 'secret-api-key', stationProfileId: '1' },
    awardApplications: { DXCC: ['291'] },
    preferences: { ft8Depth: 2 as const },
  };

  it('exports JSON backups without API keys and restores all log data', () => {
    const json = exportBackupJson(data);
    const obj = JSON.parse(json);
    expect(obj.app).toBe('听波日志');
    expect(obj.data.cloud.apiKey).toBe('');
    expect(json).not.toContain('secret-api-key');
    expect(json).toContain('DXCC');
    const restored = parseBackupJson(json);
    expect(restored.profile.callsign).toBe('BA4IIT');
    expect(restored.qsos).toHaveLength(2);
    expect(restored.qsos[0].extra.X_KEEP).toBe('yes');
    expect(restored.qsos[0].notes).toBe('包含,逗号与"引号"');
    expect(restored.awardApplications.DXCC).toEqual(['291']);
    expect(restored.cloud?.baseUrl).toBe('https://log.example.com');
    expect(restored.preferences.ft8Depth).toBe(2);
  });

  it('rejects invalid backup files', () => {
    expect(() => parseBackupJson('not json')).toThrow();
    expect(() => parseBackupJson('{"data":{}}')).toThrow();
    expect(() => parseBackupJson('{"foo":1}')).toThrow();
  });

  it('merges backups by logbook name / QSO key without duplicating', () => {
    const incoming = {
      ...data,
      qsos: [
        mkQso({ id: 'q1copy', logbookId: 'main', call: 'W1AW', qsoDate: '2026-12-26', timeOn: '120000', band: '20m', mode: 'FT8' }),
        mkQso({ id: 'q3', logbookId: 'main', call: 'JA1XYZ', qsoDate: '2026-12-24' }),
      ],
    };
    const merged = mergeWorkspaceData(data, incoming);
    expect(merged.qsos.map((q) => q.call).sort()).toEqual(['JA1XYZ', 'K1ABC', 'W1AW']);
    expect(merged.awardApplications.DXCC).toEqual(['291']);
  });

  it('exports CSV with BOM, headers and escaped cells', () => {
    const csv = exportCsv(data.qsos, data.logbooks);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('CALL,');
    expect(csv).toContain('"包含,逗号与""引号"""');
    expect(csv).toContain('主日志');
    expect(csv).toContain('W1AW');
  });

  it('builds Cloudlog payloads and URLs', () => {
    const q = mkQso({ call: 'W1AW', extra: { X_EXTRA: 'v' } });
    const payload = buildCloudQsoPayload(q);
    expect(payload).toContain('<CALL:4>W1AW');
    expect(payload).toContain('<X_EXTRA:1>v');
    expect(payload).toContain('<EOR>');
    expect(payload).not.toContain('<EOH>');
    expect(normalizeBaseUrl('log.example.com/')).toBe('https://log.example.com');
    expect(normalizeBaseUrl('https://log.example.com/index.php')).toBe('https://log.example.com');
    expect(resolveCloudQsoUrl({ kind: 'wavelog', baseUrl: 'https://log.example.com', apiPath: '' })).toBe('https://log.example.com/index.php/api/qso');
    expect(resolveCloudQsoUrl({ kind: 'cloudlog', baseUrl: 'https://log.example.com/', apiPath: 'api/qso' })).toBe('https://log.example.com/api/qso');
  });
});

describe('WAV encoding and decoding', () => {
  it('round-trips mono 16-bit PCM', () => {
    const sr = 16000;
    const samples = new Float32Array(sr);
    for (let i = 0; i < sr; i++) samples[i] = 0.6 * Math.sin((2 * Math.PI * 440 * i) / sr);
    const wav = encodeWav(samples, sr);
    expect(wav.byteLength).toBe(44 + samples.length * 2);
    const decoded = decodeWav(wav);
    expect(decoded.sampleRate).toBe(sr);
    expect(decoded.channels).toBe(1);
    expect(decoded.bitsPerSample).toBe(16);
    expect(decoded.samples.length).toBe(samples.length);
    let err = 0;
    for (let i = 0; i < samples.length; i++) err += Math.abs(samples[i] - decoded.samples[i]);
    expect(err / samples.length).toBeLessThan(0.0001);
  });

  it('decodes 24-bit and stereo WAV data', () => {
    // Build an 8 kHz, 24-bit, stereo WAV manually with two samples:
    // L = 0x400000 (+0.5), R = 0xC00000 (-0.5) → mono 0; then L=0x200000 (0.25), R=0x200000 (0.25).
    const dataSize = 2 * 2 * 3; // 2 frames * stereo * 3 bytes
    const buf = new ArrayBuffer(44 + dataSize);
    const v = new DataView(buf);
    const ws = (off: number, s: string) => [...s].forEach((c, i) => v.setUint8(off + i, c.charCodeAt(0)));
    ws(0, 'RIFF'); v.setUint32(4, 36 + dataSize, true); ws(8, 'WAVE'); ws(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 8000 * 6, true); v.setUint16(32, 6, true); v.setUint16(34, 24, true);
    ws(36, 'data'); v.setUint32(40, dataSize, true);
    const int24 = (off: number, n: number) => { v.setUint8(off, n & 0xff); v.setUint8(off + 1, (n >> 8) & 0xff); v.setUint8(off + 2, (n >> 16) & 0xff); };
    int24(44, 0x400000); int24(47, 0xc00000);
    int24(50, 0x200000); int24(53, 0x200000);
    const dec = decodeWav(new Uint8Array(buf));
    expect(dec.sampleRate).toBe(8000);
    expect(dec.channels).toBe(2);
    expect(dec.bitsPerSample).toBe(24);
    expect(dec.samples[0]).toBeCloseTo(0, 5);
    expect(dec.samples[1]).toBeCloseTo(0.25, 5);
  });

  it('rejects non-WAV input', () => {
    expect(() => decodeWav(new Uint8Array(10))).toThrow();
    expect(() => decodeWav(new TextEncoder().encode('this is not a wav file at all, just padding padding padding'))).toThrow();
  });

  it('resamples and peak-normalizes', () => {
    const src = new Float32Array([0, 1, 0, -1, 0]);
    const out = resampleLinear(src, 4, 8);
    expect(out.length).toBe(10);
    expect(out[2]).toBeCloseTo(1, 3);
    expect(peakNormalize(new Float32Array([0.1, -0.2, 0.05]), 1)[1]).toBeCloseTo(-1, 5);
  });
});

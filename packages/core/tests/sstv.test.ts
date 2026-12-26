import { describe, expect, it } from 'vitest';
import {
  SSTV_HEADER_SECONDS, SSTV_MODE_IDS, SSTV_MODES, decodeSstv, decodeSstvWav, encodeSstv, encodeSstvWav,
  fitImageForSstv, makeSstvTestImage, sstvModeInfo, type RgbaImage, type SstvModeId,
} from '../src/sstv.js';

function rmse(a: RgbaImage, b: RgbaImage): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const d = a.data[i + c] - b.data[i + c];
      sum += d * d;
      n++;
    }
  }
  return Math.sqrt(sum / n);
}

const THRESHOLDS: Record<SstvModeId, number> = {
  martin1: 15, martin2: 25, scottie1: 15, scottie2: 25, scottieDX: 12, robot36: 45, robot72: 35,
};

describe('SSTV codec (all modes)', () => {
  const image = makeSstvTestImage(320, 240);

  for (const modeId of SSTV_MODE_IDS) {
    it(`round-trips ${SSTV_MODES[modeId].name} with correct VIS and image`, () => {
      const result = encodeSstv(image, modeId, { sampleRate: 16000 });
      const mode = SSTV_MODES[modeId];
      expect(result.sampleRate).toBe(16000);
      expect(result.visCode).toBe(mode.visCode);
      expect(result.samples.length / 16000).toBeCloseTo(mode.totalSeconds, 1);
      const decoded = decodeSstv(result.samples, 16000);
      expect(decoded.mode.id).toBe(modeId);
      expect(decoded.mode.name).toBe(mode.name);
      expect(decoded.image.width).toBe(320);
      expect(decoded.image.height).toBe(mode.height);
      expect(decoded.linesDecoded).toBe(mode.height);
      const expected = fitImageForSstv(image, modeId);
      const error = rmse(decoded.image, expected);
      expect(error).toBeLessThan(THRESHOLDS[modeId]);
      // Alpha channel must be opaque.
      expect(decoded.image.data[3]).toBe(255);
      // Header must be found near the beginning.
      expect(decoded.headerStart).toBeGreaterThanOrEqual(0);
      expect(decoded.headerStart).toBeLessThan(0.05);
    }, 60_000);
  }

  it('decodes all 7 VIS codes explicitly', () => {
    expect(SSTV_MODE_IDS).toHaveLength(7);
    expect(Object.values(SSTV_MODES).map((m) => m.visCode).sort((a, b) => a - b)).toEqual([8, 12, 40, 44, 56, 60, 76]);
    expect(SSTV_HEADER_SECONDS).toBeCloseTo(0.91, 5);
    expect(SSTV_MODES.robot36.height).toBe(240);
    expect(SSTV_MODES.martin1.height).toBe(256);
  });

  it('encodes and decodes 16-bit WAV SSTV files', () => {
    const wav = encodeSstvWav(image, 'martin2', { sampleRate: 16000 });
    expect(wav.wav.byteLength).toBeGreaterThan(1_000_000);
    const { result, wav: parsedWav } = decodeSstvWav(wav.wav);
    expect(parsedWav.sampleRate).toBe(16000);
    expect(result.mode.id).toBe('martin2');
    expect(result.image.height).toBe(256);
  });

  it('finds a header that does not start at sample zero', () => {
    const result = encodeSstv(image, 'scottie2', { sampleRate: 16000 });
    const padded = new Float32Array(result.samples.length + 16000);
    padded.set(result.samples, 8000); // 0.5 s of silence before the VIS
    const decoded = decodeSstv(padded, 16000);
    expect(decoded.mode.id).toBe('scottie2');
    expect(decoded.headerStart).toBeGreaterThan(0.45);
    expect(decoded.headerStart).toBeLessThan(0.55);
  });

  it('rejects audio without a valid SSTV VIS', () => {
    const silence = new Float32Array(16000 * 3);
    expect(() => decodeSstv(silence, 16000)).toThrow(/VIS/);
    expect(() => decodeSstv(new Float32Array(100), 16000)).toThrow();
  });

  it('fits arbitrary aspect ratios without throwing and returns mode info', () => {
    const wide = makeSstvTestImage(800, 200);
    const fitted = fitImageForSstv(wide, 'martin1');
    expect(fitted.width).toBe(320);
    expect(fitted.height).toBe(256);
    expect(fitted.data[3]).toBe(255);
    expect(sstvModeInfo('robot36').width).toBe(320);
    expect(sstvModeInfo('robot36').seconds).toBeGreaterThanOrEqual(36);
  });
});

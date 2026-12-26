/**
 * SSTV codec (Martin 1/2, Scottie 1/2/DX, Robot 36/72).
 *
 * The encoder writes a standard 300/10/300 ms leader, 30 ms VIS start, 8 VIS bits
 * (7 data + even parity, LSB first) and 30 ms stop, followed by FM-modulated scan lines
 * (1500 Hz = black, 2300 Hz = white, 1200 Hz = sync, 1500 Hz = porch/separator).
 *
 * The decoder demodulates the FM audio with an I/Q low-pass discriminator, finds the VIS
 * header, re-locks on each line sync pulse, averages the instantaneous frequency over the
 * centre of every pixel, then reconstructs RGB (Martin/Scottie) or YUV (Robot).
 *
 * Everything here works on typed arrays and has no DOM or Node dependencies.
 */

import { encodeWav, resampleLinear, decodeWav, type WavFile } from './wav.js';
import { clamp, uniq } from './util.js';

export type SstvModeId = 'martin1' | 'martin2' | 'scottie1' | 'scottie2' | 'scottieDX' | 'robot36' | 'robot72';

export interface SstvModeSpec {
  id: SstvModeId;
  name: string;
  visCode: number;
  color: 'GBR' | 'RGB' | 'YUV';
  width: number;
  height: number;
  scanTime: number;
  /** Robot modes use a half-length second chroma scan. */
  halfScanTime?: number;
  syncPulse: number;
  syncPorch: number;
  sepPulse: number;
  sepPorch: number;
  /** Total time of one scanned line (Robot 36/72 already account for one full line/pair element). */
  lineTime: number;
  totalSeconds: number;
  description: string;
}

export const SSTV_MODES: Record<SstvModeId, SstvModeSpec> = {
  martin1: {
    id: 'martin1', name: 'Martin 1', visCode: 44, color: 'GBR', width: 320, height: 256,
    scanTime: 0.146432, syncPulse: 0.004862, syncPorch: 0.000572, sepPulse: 0.000572, sepPorch: 0,
    lineTime: 0.004862 + 0.000572 + 3 * (0.000572 + 0.146432),
    totalSeconds: 0, description: 'Martin 1 · 约 114 秒 · 320×256 · G-B-R',
  },
  martin2: {
    id: 'martin2', name: 'Martin 2', visCode: 40, color: 'GBR', width: 320, height: 256,
    scanTime: 0.073216, syncPulse: 0.004862, syncPorch: 0.000572, sepPulse: 0.000572, sepPorch: 0,
    lineTime: 0.004862 + 0.000572 + 3 * (0.000572 + 0.073216),
    totalSeconds: 0, description: 'Martin 2 · 约 58 秒 · 320×256 · G-B-R',
  },
  scottie1: {
    id: 'scottie1', name: 'Scottie 1', visCode: 60, color: 'RGB', width: 320, height: 256,
    scanTime: 0.138240, syncPulse: 0.009, syncPorch: 0.0015, sepPulse: 0.0015, sepPorch: 0,
    lineTime: 0.009 + 3 * (0.0015 + 0.13824),
    totalSeconds: 0, description: 'Scottie 1 · 约 110 秒 · 320×256 · R-G-B',
  },
  scottie2: {
    id: 'scottie2', name: 'Scottie 2', visCode: 56, color: 'RGB', width: 320, height: 256,
    scanTime: 0.088064, syncPulse: 0.009, syncPorch: 0.0015, sepPulse: 0.0015, sepPorch: 0,
    lineTime: 0.009 + 3 * (0.0015 + 0.088064),
    totalSeconds: 0, description: 'Scottie 2 · 约 71 秒 · 320×256 · R-G-B',
  },
  scottieDX: {
    id: 'scottieDX', name: 'Scottie DX', visCode: 76, color: 'RGB', width: 320, height: 256,
    scanTime: 0.3456, syncPulse: 0.009, syncPorch: 0.0015, sepPulse: 0.0015, sepPorch: 0,
    lineTime: 0.009 + 3 * (0.0015 + 0.3456),
    totalSeconds: 0, description: 'Scottie DX · 约 270 秒 · 320×256 · R-G-B',
  },
  robot36: {
    id: 'robot36', name: 'Robot 36', visCode: 8, color: 'YUV', width: 320, height: 240,
    scanTime: 0.088, halfScanTime: 0.044, syncPulse: 0.009, syncPorch: 0.003, sepPulse: 0.0045, sepPorch: 0.0015,
    lineTime: 0.009 + 0.003 + 0.088 + 0.0045 + 0.0015 + 0.044,
    totalSeconds: 0, description: 'Robot 36 · 约 36 秒 · 320×240 · Y + 交替 R-Y/B-Y',
  },
  robot72: {
    id: 'robot72', name: 'Robot 72', visCode: 12, color: 'YUV', width: 320, height: 240,
    scanTime: 0.138, halfScanTime: 0.069, syncPulse: 0.009, syncPorch: 0.003, sepPulse: 0.0045, sepPorch: 0.0015,
    lineTime: 0.009 + 0.003 + 0.138 + 0.0045 + 0.0015 + 0.069 + 0.0045 + 0.0015 + 0.069,
    totalSeconds: 0, description: 'Robot 72 · 约 72 秒 · 320×240 · Y + R-Y + B-Y',
  },
};

export const SSTV_HEADER_SECONDS = 0.3 + 0.01 + 0.3 + 0.03 + 8 * 0.03 + 0.03; // 0.910 s
export const SSTV_MODE_IDS: SstvModeId[] = ['martin1', 'martin2', 'scottie1', 'scottie2', 'scottieDX', 'robot36', 'robot72'];
export const SSTV_VIS_MAP: Record<number, SstvModeId> = {
  8: 'robot36', 12: 'robot72', 40: 'martin2', 44: 'martin1', 56: 'scottie2', 60: 'scottie1', 76: 'scottieDX',
};

for (const mode of Object.values(SSTV_MODES)) {
  mode.totalSeconds = SSTV_HEADER_SECONDS + mode.height * mode.lineTime;
}

export interface RgbaImage {
  width: number;
  height: number;
  /** RGBA, row-major, 4 bytes per pixel. */
  data: Uint8ClampedArray;
}

/** Nearest/bilinear center-cover resize to 320 × mode.height for encoding. */
export function fitImageForSstv(image: RgbaImage, modeId: SstvModeId): RgbaImage {
  const mode = SSTV_MODES[modeId];
  const tw = mode.width;
  const th = mode.height;
  const sw = image.width;
  const sh = image.height;
  if (sw === tw && sh === th) return image;
  // Center crop to target aspect ratio, then bilinear interpolate.
  const targetAspect = tw / th;
  const srcAspect = sw / sh;
  let cropW = sw;
  let cropH = sh;
  let cropX = 0;
  let cropY = 0;
  if (srcAspect > targetAspect) {
    cropW = sh * targetAspect;
    cropX = (sw - cropW) / 2;
  } else {
    cropH = sw / targetAspect;
    cropY = (sh - cropH) / 2;
  }
  const out = new Uint8ClampedArray(tw * th * 4);
  for (let y = 0; y < th; y++) {
    const sy = cropY + ((y + 0.5) / th) * cropH - 0.5;
    const y0 = clamp(Math.floor(sy), 0, sh - 1);
    const y1 = clamp(y0 + 1, 0, sh - 1);
    const fy = clamp(sy - y0, 0, 1);
    for (let x = 0; x < tw; x++) {
      const sx = cropX + ((x + 0.5) / tw) * cropW - 0.5;
      const x0 = clamp(Math.floor(sx), 0, sw - 1);
      const x1 = clamp(x0 + 1, 0, sw - 1);
      const fx = clamp(sx - x0, 0, 1);
      const idx = (y * tw + x) * 4;
      for (let c = 0; c < 4; c++) {
        const p00 = image.data[(y0 * sw + x0) * 4 + c];
        const p10 = image.data[(y0 * sw + x1) * 4 + c];
        const p01 = image.data[(y1 * sw + x0) * 4 + c];
        const p11 = image.data[(y1 * sw + x1) * 4 + c];
        const top = p00 + (p10 - p00) * fx;
        const bottom = p01 + (p11 - p01) * fx;
        out[idx + c] = c === 3 ? 255 : Math.round(top + (bottom - top) * fy);
      }
    }
  }
  return { width: tw, height: th, data: out };
}

function rgbToYuv(r: number, g: number, b: number): [number, number, number] {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const u = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const v = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return [clamp(Math.round(y), 0, 255), clamp(Math.round(u), 0, 255), clamp(Math.round(v), 0, 255)];
}

function yuvToRgb(y: number, u: number, v: number): [number, number, number] {
  const r = y + 1.402 * (v - 128);
  const g = y - 0.344136 * (u - 128) - 0.714136 * (v - 128);
  const b = y + 1.772 * (u - 128);
  return [clamp(Math.round(r), 0, 255), clamp(Math.round(g), 0, 255), clamp(Math.round(b), 0, 255)];
}

interface Encoder {
  sampleRate: number;
  out: Float32Array;
  pos: number;
  phase: number;
}

function makeEncoder(totalSeconds: number, sampleRate: number): Encoder {
  const total = Math.ceil(totalSeconds * sampleRate) + 2;
  return { sampleRate, out: new Float32Array(total), pos: 0, phase: 0 };
}

function tone(enc: Encoder, freq: number, seconds: number): void {
  const n = Math.round(seconds * enc.sampleRate);
  const step = (2 * Math.PI * freq) / enc.sampleRate;
  let phase = enc.phase;
  const out = enc.out;
  for (let i = 0; i < n && enc.pos < out.length; i++) {
    out[enc.pos++] = 0.5 * Math.sin(phase);
    phase += step;
    if (phase > 2 * Math.PI) phase -= 2 * Math.PI;
  }
  enc.phase = phase;
}

/** Encode one channel of pixels (0..255) as 1500..2300 Hz FM over `seconds`. */
function scan(enc: Encoder, values: ArrayLike<number>, seconds: number): void {
  const n = Math.round(seconds * enc.sampleRate);
  const count = values.length;
  const samplesPerPixel = n / count;
  const out = enc.out;
  let phase = enc.phase;
  const twoPi = 2 * Math.PI;
  for (let i = 0; i < n && enc.pos < out.length; i++) {
    const pixel = Math.min(count - 1, Math.floor(i / samplesPerPixel));
    const value = values[pixel];
    const freq = 1500 + (value * 800) / 255;
    out[enc.pos++] = 0.5 * Math.sin(phase);
    phase += (twoPi * freq) / enc.sampleRate;
    if (phase > twoPi) phase -= twoPi;
  }
  enc.phase = phase;
}

function writeVis(enc: Encoder, visCode: number): void {
  tone(enc, 1900, 0.3);
  tone(enc, 1200, 0.01);
  tone(enc, 1900, 0.3);
  tone(enc, 1200, 0.03); // VIS start bit
  const bits: number[] = [];
  let ones = 0;
  for (let i = 0; i < 7; i++) {
    const bit = (visCode >> i) & 1;
    bits.push(bit);
    ones += bit;
  }
  bits.push(ones % 2 === 0 ? 0 : 1);
  for (const bit of bits) tone(enc, bit ? 1100 : 1300, 0.03);
  tone(enc, 1200, 0.03); // VIS stop bit
}

function fillChannel(image: RgbaImage, channel: 0 | 1 | 2 | 3, y: number): Uint8Array {
  const arr = new Uint8Array(image.width);
  for (let x = 0; x < image.width; x++) arr[x] = image.data[(y * image.width + x) * 4 + channel];
  return arr;
}

/** Encode an image into SSTV audio.  The image is center-cropped/resized to mode size. */
export function encodeSstv(
  image: RgbaImage,
  modeId: SstvModeId,
  options: { sampleRate?: number } = {},
): { samples: Float32Array; sampleRate: number; mode: SstvModeSpec; visCode: number } {
  const mode = SSTV_MODES[modeId];
  if (!mode) throw new Error(`未知的 SSTV 模式：${String(modeId)}`);
  const sampleRate = options.sampleRate ?? 48000;
  const fitted = fitImageForSstv(image, modeId);
  const enc = makeEncoder(mode.totalSeconds + 0.01, sampleRate);
  writeVis(enc, mode.visCode);

  for (let y = 0; y < mode.height; y++) {
    const r = fillChannel(fitted, 0, y);
    const g = fillChannel(fitted, 1, y);
    const b = fillChannel(fitted, 2, y);
    tone(enc, 1200, mode.syncPulse);
    tone(enc, 1500, mode.syncPorch);
    if (mode.id === 'martin1' || mode.id === 'martin2') {
      // G-B-R, each followed by a separator.
      scan(enc, g, mode.scanTime);
      tone(enc, 1500, mode.sepPulse);
      scan(enc, b, mode.scanTime);
      tone(enc, 1500, mode.sepPulse);
      scan(enc, r, mode.scanTime);
      tone(enc, 1500, mode.sepPulse);
    } else if (mode.id === 'scottie1' || mode.id === 'scottie2' || mode.id === 'scottieDX') {
      // R-G-B with separators between channels (none after B).
      scan(enc, r, mode.scanTime);
      tone(enc, 1500, mode.sepPulse);
      scan(enc, g, mode.scanTime);
      tone(enc, 1500, mode.sepPulse);
      scan(enc, b, mode.scanTime);
    } else {
      // Robot YUV modes.
      const yArr = new Uint8Array(mode.width);
      const vArr = new Uint8Array(mode.width);
      const uArr = new Uint8Array(mode.width);
      for (let x = 0; x < mode.width; x++) {
        const [yy, uu, vv] = rgbToYuv(r[x], g[x], b[x]);
        yArr[x] = yy;
        uArr[x] = uu;
        vArr[x] = vv;
      }
      const half = mode.halfScanTime ?? mode.scanTime / 2;
      scan(enc, yArr, mode.scanTime);
      tone(enc, 1500, mode.sepPulse);
      tone(enc, 1500, mode.sepPorch);
      if (mode.id === 'robot36') {
        // Even lines transmit V (R-Y), odd lines transmit U (B-Y).
        scan(enc, y % 2 === 0 ? vArr : uArr, half);
      } else {
        scan(enc, vArr, half);
        tone(enc, 1500, mode.sepPulse);
        tone(enc, 1500, mode.sepPorch);
        scan(enc, uArr, half);
      }
    }
  }
  return { samples: enc.out.subarray(0, enc.pos), sampleRate, mode, visCode: mode.visCode };
}

export function encodeSstvWav(
  image: RgbaImage,
  modeId: SstvModeId,
  options: { sampleRate?: number } = {},
): { wav: Uint8Array; mode: SstvModeSpec; sampleRate: number; visCode: number; duration: number } {
  const result = encodeSstv(image, modeId, options);
  const wav = encodeWav(result.samples, result.sampleRate);
  return {
    wav,
    mode: result.mode,
    sampleRate: result.sampleRate,
    visCode: result.visCode,
    duration: result.samples.length / result.sampleRate,
  };
}

// ---------------------------------------------------------------------------
// Decoder
// ---------------------------------------------------------------------------

interface BiquadState { z1: number; z2: number }
interface BiquadCoeffs { b0: number; b1: number; b2: number; a1: number; a2: number }

function lowpassCoeffs(sampleRate: number, cutoff: number, q: number): BiquadCoeffs {
  const w0 = (2 * Math.PI * Math.min(cutoff, sampleRate * 0.45)) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: ((1 - cos) / 2) / a0,
    b1: (1 - cos) / a0,
    b2: ((1 - cos) / 2) / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

function biquadStep(x: number, c: BiquadCoeffs, s: BiquadState): number {
  const y = c.b0 * x + s.z1;
  s.z1 = c.b1 * x - c.a1 * y + s.z2;
  s.z2 = c.b2 * x - c.a2 * y;
  return y;
}

/** Demodulate audio into an instantaneous-frequency track (Hz). */
function demodulateFm(samples: Float32Array, sampleRate: number): Float32Array {
  const n = samples.length;
  const inst = new Float32Array(n);
  const f0 = 1700;
  const cutoff = Math.min(1550, sampleRate * 0.24);
  const c1 = lowpassCoeffs(sampleRate, cutoff, 0.5411961);
  const c2 = lowpassCoeffs(sampleRate, cutoff, 1.306563);
  const i1: BiquadState = { z1: 0, z2: 0 };
  const i2: BiquadState = { z1: 0, z2: 0 };
  const q1: BiquadState = { z1: 0, z2: 0 };
  const q2: BiquadState = { z1: 0, z2: 0 };
  const w = (2 * Math.PI * f0) / sampleRate;
  let cosW = Math.cos(w);
  let sinW = Math.sin(w);
  let ph = 0;
  let prevI = 0;
  let prevQ = 0;
  let havePrev = false;
  const scale = sampleRate / (2 * Math.PI);
  for (let k = 0; k < n; k++) {
    const x = samples[k];
    // Local oscillator e^{-j w k}, with renormalisation to prevent drift.
    const c = Math.cos(ph);
    const s = Math.sin(ph);
    const mixedI = x * c;
    const mixedQ = -x * s;
    ph += w;
    if (ph > 2 * Math.PI) ph -= 2 * Math.PI;
    const fi1 = biquadStep(mixedI, c1, i1);
    const fi = biquadStep(fi1, c2, i2);
    const fq1 = biquadStep(mixedQ, c1, q1);
    const fq = biquadStep(fq1, c2, q2);
    if (havePrev) {
      const cross = fq * prevI - fi * prevQ;
      const dot = fi * prevI + fq * prevQ;
      const dphi = Math.atan2(cross, dot);
      inst[k] = f0 + dphi * scale;
    } else {
      inst[k] = f0;
      havePrev = true;
    }
    prevI = fi;
    prevQ = fq;
  }
  void cosW;
  void sinW;
  return inst;
}

function meanInst(inst: Float32Array, sampleRate: number, startSec: number, endSec: number): number {
  const n = inst.length;
  let a = Math.max(0, Math.round(startSec * sampleRate));
  let b = Math.min(n, Math.round(endSec * sampleRate));
  if (b <= a) {
    a = clamp(a, 0, n - 1);
    return inst[a] ?? 0;
  }
  let sum = 0;
  for (let i = a; i < b; i++) sum += inst[i];
  return sum / (b - a);
}

interface VisCandidate { start: number; mode: SstvModeSpec; score: number }

function findVisHeader(inst: Float32Array, sampleRate: number): VisCandidate | null {
  const n = inst.length;
  const dur = n / sampleRate;
  if (dur < SSTV_HEADER_SECONDS + 0.2) return null;
  const blockSize = Math.max(1, Math.round(0.002 * sampleRate));
  const blockCount = Math.floor(n / blockSize);
  if (blockCount < 20) return null;
  const prefix = new Float64Array(blockCount + 1);
  for (let b = 0; b < blockCount; b++) {
    let sum = 0;
    const start = b * blockSize;
    for (let i = 0; i < blockSize; i++) sum += inst[start + i];
    prefix[b + 1] = prefix[b] + sum / blockSize;
  }
  const bm = (startSec: number, endSec: number): number => {
    const b0 = clamp(Math.floor(startSec / (blockSize / sampleRate)), 0, blockCount);
    const b1 = clamp(Math.ceil(endSec / (blockSize / sampleRate)), b0 + 1, blockCount);
    return (prefix[b1] - prefix[b0]) / Math.max(1, b1 - b0);
  };
  const maxStart = dur - (SSTV_HEADER_SECONDS + 0.02);
  let best: { start: number; score: number } | null = null;
  for (let t = 0; t <= maxStart; t += blockSize / sampleRate) {
    const l1 = bm(t + 0.07, t + 0.25);
    const br = bm(t + 0.300, t + 0.310);
    const l2 = bm(t + 0.35, t + 0.57);
    const vs = bm(t + 0.610, t + 0.640);
    const d1 = Math.abs(l1 - 1900);
    const d2 = Math.abs(br - 1200);
    const d3 = Math.abs(l2 - 1900);
    const d4 = Math.abs(vs - 1200);
    if (d1 > 260 || d2 > 170 || d3 > 260 || d4 > 170) continue;
    const score = d1 + d2 * 1.5 + d3 + d4 * 1.5;
    if (!best || score < best.score) best = { start: t, score };
  }
  if (!best) return null;
  // Fine refinement using direct frequency means.
  let refined = best.start;
  let refinedScore = Number.POSITIVE_INFINITY;
  const fineScore = (t: number): number => {
    const d1 = Math.abs(meanInst(inst, sampleRate, t + 0.08, t + 0.24) - 1900);
    const d2 = Math.abs(meanInst(inst, sampleRate, t + 0.3005, t + 0.3095) - 1200);
    const d3 = Math.abs(meanInst(inst, sampleRate, t + 0.36, t + 0.56) - 1900);
    const d4 = Math.abs(meanInst(inst, sampleRate, t + 0.612, t + 0.638) - 1200);
    return d1 + d2 * 1.5 + d3 + d4 * 1.5;
  };
  for (let t = Math.max(0, best.start - 0.01); t <= Math.min(maxStart, best.start + 0.01); t += 0.00025) {
    const s = fineScore(t);
    if (s < refinedScore) {
      refinedScore = s;
      refined = t;
    }
  }
  // Read the 8 VIS bits.
  const bits: number[] = [];
  for (let b = 0; b < 8; b++) {
    const f = meanInst(inst, sampleRate, refined + 0.64 + b * 0.03 + 0.008, refined + 0.64 + b * 0.03 + 0.022);
    bits.push(f < 1200 ? 1 : 0);
  }
  const ones = bits.reduce((a, b) => a + b, 0);
  if (ones % 2 !== 0) return null;
  let code = 0;
  for (let b = 0; b < 7; b++) if (bits[b]) code |= 1 << b;
  const modeId = SSTV_VIS_MAP[code];
  if (!modeId) return null;
  return { start: refined, mode: SSTV_MODES[modeId], score: refinedScore };
}

interface SyncPoint {
  line: number;
  time: number;
  score: number;
}

/**
 * Locate the 1200 Hz line-sync pulse near the expected position.  The score uses the
 * inner part of the sync pulse plus the 1500 Hz porch after it, which pins the falling
 * edge of the pulse precisely.  Prefix sums make each candidate O(1).
 */
function locateSync(
  inst: Float32Array,
  sampleRate: number,
  expected: number,
  mode: SstvModeSpec,
  halfWindow = 0.03,
): SyncPoint | null {
  const n = inst.length;
  const startSec = Math.max(0, expected - halfWindow);
  const endSec = Math.min(n / sampleRate, expected + halfWindow + mode.syncPulse + mode.syncPorch);
  const i0 = Math.floor(startSec * sampleRate);
  const i1 = Math.min(n, Math.ceil(endSec * sampleRate));
  if (i1 - i0 < 16) return null;
  const prefix = new Float64Array(i1 - i0 + 1);
  for (let i = i0; i < i1; i++) prefix[i - i0 + 1] = prefix[i - i0] + inst[i];
  const mean = (aSec: number, bSec: number): number => {
    const a = clamp(Math.round(aSec * sampleRate) - i0, 0, i1 - i0);
    const b = clamp(Math.round(bSec * sampleRate) - i0, 0, i1 - i0);
    if (b <= a) return 0;
    return (prefix[b] - prefix[a]) / (b - a);
  };
  const sync = mode.syncPulse;
  const porch = mode.syncPorch;
  const step = 0.00005;
  const tMin = Math.max(0, expected - halfWindow);
  const tMax = Math.min(n / sampleRate - sync - porch, expected + halfWindow);
  let best: SyncPoint | null = null;
  for (let t = tMin; t <= tMax; t += step) {
    const syncMean = mean(t + sync * 0.16, t + sync * 0.84);
    const porchMean = mean(t + sync + 0.0001, t + sync + porch);
    const score = Math.abs(syncMean - 1200) + Math.abs(porchMean - 1500) * 0.45;
    if (!best || score < best.score) best = { line: 0, time: t, score };
  }
  return best;
}

/** Robust affine fit t(y) = a + b*y for detected sync pulses. */
function fitSyncLine(points: SyncPoint[], fallbackA: number, fallbackB: number): { a: number; b: number } {
  if (points.length < 3) return { a: fallbackA, b: fallbackB };
  let pts = [...points];
  let a = fallbackA;
  let b = fallbackB;
  for (let pass = 0; pass < 3; pass++) {
    const n = pts.length;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const p of pts) {
      sx += p.line; sy += p.time; sxx += p.line * p.line; sxy += p.line * p.time;
    }
    const den = n * sxx - sx * sx;
    if (Math.abs(den) < 1e-9) break;
    b = (n * sxy - sx * sy) / den;
    a = (sy - b * sx) / n;
    const residuals = pts.map((p) => p.time - (a + b * p.line));
    const rms = Math.sqrt(residuals.reduce((s, r) => s + r * r, 0) / n);
    if (rms < 0.00035) break;
    const kept = pts.filter((_, i) => Math.abs(residuals[i]) <= Math.max(0.0008, rms * 2.5));
    if (kept.length < 3 || kept.length === pts.length) break;
    pts = kept;
  }
  return { a, b };
}

function meanWindow(inst: Float32Array, sampleRate: number, startSec: number, endSec: number): number {
  return meanInst(inst, sampleRate, startSec, endSec);
}

function pixelLum(inst: Float32Array, sampleRate: number, centerSec: number, pixelTime: number): number {
  const half = pixelTime * 0.28;
  const f = meanWindow(inst, sampleRate, centerSec - half, centerSec + half);
  return clamp(((f - 1500) / 800) * 255, 0, 255);
}

function decodeScan(
  inst: Float32Array,
  sampleRate: number,
  lineStart: number,
  scanStartOffset: number,
  pixelTime: number,
  width: number,
): Float32Array {
  const out = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const center = lineStart + scanStartOffset + (x + 0.5) * pixelTime;
    out[x] = pixelLum(inst, sampleRate, center, pixelTime);
  }
  return out;
}

export interface SstvDecodeResult {
  image: RgbaImage;
  mode: SstvModeSpec;
  visCode: number;
  headerStart: number;
  duration: number;
  linesDecoded: number;
  sampleRate: number;
}

/** Decode SSTV audio (mono Float32) and return a 320×height RGBA image. */
export function decodeSstv(samples: Float32Array, sampleRate: number): SstvDecodeResult {
  if (!samples || samples.length < sampleRate * 0.95) throw new Error('音频太短，至少需要约 1 秒的 SSTV 信号');
  let sr = sampleRate;
  let audio = samples;
  // High sample rates are decimated to 48 kHz to keep memory bounded.
  if (sr > 52000) {
    audio = resampleLinear(samples, sr, 48000);
    sr = 48000;
  }
  const inst = demodulateFm(audio, sr);
  // Skip the initial transient of the discriminator.
  const header = findVisHeader(inst, sr);
  if (!header) throw new Error('未找到有效的 SSTV VIS 信号（请确认音频为 SSTV、音量适中且起始时间正确）');
  const { mode } = header;
  // VIS end occurs at header.start + 0.910 s.  Line 0's sync starts immediately there.
  // The VIS timing gives an absolute reference; per-line sync re-locking is applied
  // later as a smooth affine correction so small clock differences do not cause jitter.
  const nominalLine0 = header.start + SSTV_HEADER_SECONDS;
  const duration = audio.length / sr;
  const lineStarts: number[] = new Array(mode.height).fill(0);
  for (let y = 0; y < mode.height; y++) lineStarts[y] = nominalLine0 + y * mode.lineTime;

  // Re-lock on sync pulses, then fit a smooth affine timing model.  Transmitter
  // sample-rounding and sound-card clock differences accumulate linearly; a per-line
  // jittery correction would make vertical edges wobble, so the fit is preferred.
  const syncPoints: SyncPoint[] = [];
  for (let y = 0; y < mode.height; y++) {
    const expected = nominalLine0 + y * mode.lineTime;
    if (expected - 0.03 + mode.syncPulse + mode.syncPorch > duration) break;
    const p = locateSync(inst, sr, expected, mode);
    if (p && p.score < 220) {
      p.line = y;
      syncPoints.push(p);
    }
  }
  if (syncPoints.length >= 3) {
    const fit = fitSyncLine(syncPoints, syncPoints[0].line === 0 ? syncPoints[0].time : nominalLine0, mode.lineTime);
    // Sanity check: line spacing must be within 5% of the nominal mode timing.
    const ratio = fit.b / mode.lineTime;
    if (ratio > 0.95 && ratio < 1.05) {
      for (let y = 0; y < mode.height; y++) lineStarts[y] = fit.a + fit.b * y;
    }
  }
  let linesDecoded = 0;

  const width = mode.width;
  const height = mode.height;
  const image = new Uint8ClampedArray(width * height * 4);
  // Default alpha = 255; missing lines stay black.
  for (let i = 3; i < image.length; i += 4) image[i] = 255;

  if (mode.color === 'GBR' || mode.color === 'RGB') {
    const isScottie = mode.color === 'RGB';
    const pixelTime = mode.scanTime / width;
    // Channel order offsets:
    //  Martin: G, B, R each preceded by sep (after sync+porch); offsets = sync+porch + i*(scan+sep)
    //  Scottie: R, G, B; first at sync+porch, next +scan+sep.
    const base = mode.syncPulse + mode.syncPorch;
    const step = mode.scanTime + mode.sepPulse;
    for (let y = 0; y < height; y++) {
      const t0 = lineStarts[y];
      if (t0 + base + step * 2 + mode.scanTime > duration + 0.01) break;
      if (isScottie) {
        const r = decodeScan(inst, sr, t0, base, pixelTime, width);
        const g = decodeScan(inst, sr, t0, base + step, pixelTime, width);
        const b = decodeScan(inst, sr, t0, base + 2 * step, pixelTime, width);
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          image[i] = r[x];
          image[i + 1] = g[x];
          image[i + 2] = b[x];
        }
      } else {
        const g = decodeScan(inst, sr, t0, base, pixelTime, width);
        const b = decodeScan(inst, sr, t0, base + step, pixelTime, width);
        const r = decodeScan(inst, sr, t0, base + 2 * step, pixelTime, width);
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          image[i] = r[x];
          image[i + 1] = g[x];
          image[i + 2] = b[x];
        }
      }
      linesDecoded = Math.max(linesDecoded, y + 1);
    }
  } else {
    // Robot YUV modes.
    const yPixelTime = mode.scanTime / width;
    const half = mode.halfScanTime ?? mode.scanTime / 2;
    const chromaPixelTime = half / width;
    const base = mode.syncPulse + mode.syncPorch;
    const chromaBase = base + mode.scanTime + mode.sepPulse + mode.sepPorch;
    const Y: Float32Array[] = [];
    const C: Float32Array[] = [];
    for (let y = 0; y < height; y++) {
      const t0 = lineStarts[y];
      if (t0 + mode.lineTime > duration + 0.02) break;
      Y.push(decodeScan(inst, sr, t0, base, yPixelTime, width));
      if (mode.id === 'robot36') {
        C.push(decodeScan(inst, sr, t0, chromaBase, chromaPixelTime, width));
      } else {
        // V then U on every line.
        const v = decodeScan(inst, sr, t0, chromaBase, chromaPixelTime, width);
        const uStart = chromaBase + half + mode.sepPulse + mode.sepPorch;
        const u = decodeScan(inst, sr, t0, uStart, chromaPixelTime, width);
        // Store as a half-resolution pair by interleaving U/V in two arrays.
        C.push(v);
        C.push(u);
      }
      linesDecoded = Math.max(linesDecoded, y + 1);
    }
    const decodedLines = Y.length;
    if (mode.id === 'robot36') {
      for (let y = 0; y < decodedLines; y++) {
        const Yv = Y[y];
        // Even lines carry V (R-Y); odd lines carry U (B-Y).
        const V = y % 2 === 0 ? C[y] : y > 0 ? C[y - 1] : null;
        const U = y % 2 === 0 ? (y + 1 < decodedLines ? C[y + 1] : null) : C[y];
        for (let x = 0; x < width; x++) {
          const [r, g, b] = yuvToRgb(Yv[x], U ? U[x] : 128, V ? V[x] : 128);
          const i = (y * width + x) * 4;
          image[i] = r;
          image[i + 1] = g;
          image[i + 2] = b;
        }
      }
    } else {
      for (let y = 0; y < decodedLines; y++) {
        const Yv = Y[y];
        const V = C[y * 2];
        const U = C[y * 2 + 1];
        for (let x = 0; x < width; x++) {
          const [r, g, b] = yuvToRgb(Yv[x], U[x], V[x]);
          const i = (y * width + x) * 4;
          image[i] = r;
          image[i + 1] = g;
          image[i + 2] = b;
        }
      }
    }
  }
  return {
    image: { width, height, data: image },
    mode,
    visCode: mode.visCode,
    headerStart: header.start,
    duration,
    linesDecoded,
    sampleRate: sr,
  };
}

export function decodeSstvWav(wavBytes: Uint8Array | ArrayBuffer): { result: SstvDecodeResult; wav: WavFile } {
  const wav = decodeWav(wavBytes);
  return { result: decodeSstv(wav.samples, wav.sampleRate), wav };
}

/** Approximate duration and image size for display. */
export function sstvModeInfo(modeId: SstvModeId): { name: string; width: number; height: number; seconds: number; description: string } {
  const m = SSTV_MODES[modeId];
  return { name: m.name, width: m.width, height: m.height, seconds: Math.round(m.totalSeconds), description: m.description };
}

/** Render a small diagnostic image (colour bars) as RGBA; handy for tests and UI previews. */
export function makeSstvTestImage(width = 320, height = 240): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  const bars: Array<[number, number, number]> = [
    [255, 255, 255], [255, 255, 0], [0, 255, 255], [0, 255, 0],
    [255, 0, 255], [255, 0, 0], [0, 0, 255], [0, 0, 0],
  ];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (y < height * 0.72) {
        const bar = bars[Math.min(bars.length - 1, Math.floor((x / width) * bars.length))];
        data[i] = bar[0]; data[i + 1] = bar[1]; data[i + 2] = bar[2];
      } else {
        // Gradient strip + circle.
        const g = Math.round((x / width) * 255);
        data[i] = g; data[i + 1] = g; data[i + 2] = 255 - g;
        const cx = width / 2;
        const cy = height * 0.86;
        const rad = Math.min(width, height) * 0.1;
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy < rad * rad) { data[i] = 255; data[i + 1] = 120; data[i + 2] = 20; }
      }
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

export { uniqueSstvModes };

function uniqueSstvModes(): string[] {
  return uniq(Object.values(SSTV_MODES).map((m) => m.name));
}

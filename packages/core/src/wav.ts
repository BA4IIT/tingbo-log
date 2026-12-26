export interface WavFile {
  /** Mono-mixed samples in [-1, 1]. */
  samples: Float32Array;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  duration: number;
}

function fourCC(view: DataView, offset: number): string {
  return String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
}

/** Decode PCM (8/16/24/32-bit integer) and 32/64-bit float WAV files. */
export function decodeWav(input: ArrayBuffer | Uint8Array): WavFile {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 44) throw new Error('WAV 文件过短');
  if (fourCC(view, 0) !== 'RIFF' || fourCC(view, 8) !== 'WAVE') throw new Error('不是有效的 WAV 文件（缺少 RIFF/WAVE）');
  let offset = 12;
  let fmtFound = false;
  let audioFormat = 1;
  let channels = 1;
  let sampleRate = 48000;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= bytes.byteLength) {
    const id = fourCC(view, offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ') {
      if (size < 16) throw new Error('WAV fmt 块损坏');
      audioFormat = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bitsPerSample = view.getUint16(body + 14, true);
      if (audioFormat === 0xfffe && size >= 26) {
        // WAVE_FORMAT_EXTENSIBLE: the actual format is in the first two bytes of the GUID.
        audioFormat = view.getUint16(body + 24, true);
      }
      fmtFound = true;
    } else if (id === 'data') {
      dataOffset = body;
      dataSize = Math.min(size, bytes.byteLength - body);
      break;
    }
    offset = body + size + (size % 2);
  }
  if (!fmtFound) throw new Error('WAV 缺少 fmt 块');
  if (dataOffset < 0) throw new Error('WAV 缺少 data 块');
  const bytesPerSample = bitsPerSample / 8;
  if (!Number.isFinite(bytesPerSample) || bytesPerSample <= 0) throw new Error('不支持的 WAV 位深');
  const frameSize = channels * bytesPerSample;
  const frames = Math.floor(dataSize / frameSize);
  const samples = new Float32Array(frames);
  const isFloat = audioFormat === 3;
  const isPcm = audioFormat === 1;
  if (!isFloat && !isPcm) throw new Error(`不支持的 WAV 编码格式 (${audioFormat})`);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) {
      const pos = dataOffset + i * frameSize + c * bytesPerSample;
      let v = 0;
      if (isFloat) {
        if (bitsPerSample === 32) v = view.getFloat32(pos, true);
        else if (bitsPerSample === 64) v = view.getFloat64(pos, true);
        else throw new Error('仅支持 32/64 位浮点 WAV');
      } else if (bitsPerSample === 8) {
        v = (view.getUint8(pos) - 128) / 128;
      } else if (bitsPerSample === 16) {
        v = view.getInt16(pos, true) / 32768;
      } else if (bitsPerSample === 24) {
        const b0 = view.getUint8(pos);
        const b1 = view.getUint8(pos + 1);
        const b2 = view.getUint8(pos + 2);
        let n = b0 | (b1 << 8) | (b2 << 16);
        if (n & 0x800000) n |= ~0xffffff;
        v = n / 8388608;
      } else if (bitsPerSample === 32) {
        v = view.getInt32(pos, true) / 2147483648;
      } else {
        throw new Error(`不支持的 PCM 位深 ${bitsPerSample}`);
      }
      sum += v;
    }
    samples[i] = sum / channels;
  }
  return { samples, sampleRate, channels, bitsPerSample, duration: frames / sampleRate };
}

/** Encode mono 16-bit PCM WAV. */
export function encodeWav(samples: Float32Array, sampleRate = 48000): Uint8Array {
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeString = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
  }
  return new Uint8Array(buffer);
}

/** Resample by linear interpolation (adequate for decoded audio/voice-band signals). */
export function resampleLinear(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return samples;
  const ratio = toRate / fromRate;
  const outLen = Math.max(1, Math.round(samples.length * ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i / ratio;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    const a = samples[Math.min(i0, samples.length - 1)] ?? 0;
    const b = samples[Math.min(i0 + 1, samples.length - 1)] ?? 0;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

export function peakNormalize(samples: Float32Array, target = 0.9): Float32Array {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
  }
  if (peak <= 1e-9) return samples;
  const gain = target / peak;
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = samples[i] * gain;
  return out;
}

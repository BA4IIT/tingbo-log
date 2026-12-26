/**
 * CW / Morse utilities: text <-> Morse, sidetone synthesis, adaptive audio decoding.
 * No Web Audio APIs are used here so the module can be unit tested in Node and reused
 * from browsers and workers.
 */

export const MORSE_TABLE: Record<string, string> = {
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', J: '.---',
  K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-',
  U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..',
  '0': '-----', '1': '.----', '2': '..---', '3': '...--', '4': '....-', '5': '.....',
  '6': '-....', '7': '--...', '8': '---..', '9': '----.',
  '.': '.-.-.-', ',': '--..--', '?': '..--..', "'": '.----.', '!': '-.-.--', '/': '-..-.',
  '(': '-.--.', ')': '-.--.-', '&': '.-...', ':': '---...', ';': '-.-.-.', '=': '-...-',
  '+': '.-.-.', '-': '-....-', '_': '..--.-', '"': '.-..-.', '$': '...-..-', '@': '.--.-.',
};

/** Morse sequences with non-letter meanings. */
export const MORSE_PROSIGNS: Record<string, string> = {
  '.-.-.': '+', // AR / end of message (same pattern as +)
  '-...-': '=', // BT / new paragraph (same pattern as =)
  '...-.-': '<SK>', // end of contact
  '-.-.-': '<KA>', // invitation to transmit
  '.-...': '<AS>', // wait
  '...-.-.': '<VE>',
  '-...-...-': '<BK>',
};

const REVERSE_MORSE: Record<string, string> = {};
for (const [ch, code] of Object.entries(MORSE_TABLE)) {
  if (!(code in REVERSE_MORSE)) REVERSE_MORSE[code] = ch;
}

export function textToMorse(text: string): string {
  const upper = (text || '').toUpperCase();
  const words = upper.split(/\s+/).filter(Boolean);
  return words
    .map((word) =>
      Array.from(word)
        .map((ch) => MORSE_TABLE[ch] ?? '')
        .filter(Boolean)
        .join(' '),
    )
    .filter(Boolean)
    .join(' / ');
}

export function morseToText(morse: string): string {
  const src = (morse || '').trim();
  if (!src) return '';
  const words = src.split(/\s*\/\s*/);
  return words
    .map((word) =>
      word
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((code) => REVERSE_MORSE[code] ?? MORSE_PROSIGNS[code] ?? '?')
        .join(''),
    )
    .join(' ');
}

export interface MorseTimingOptions {
  /** Character speed in WPM (PARIS standard). */
  wpm?: number;
  /** Effective speed when using Farnsworth spacing; defaults to wpm. */
  effectiveWpm?: number;
}

export interface MorseToken {
  type: 'tone' | 'silence';
  /** Duration in milliseconds. */
  ms: number;
  /** Optional label for visualisation. */
  element?: '.' | '-' | 'intra' | 'letter' | 'word';
}

/** Build a sequential on/off timeline for the given text (PARIS timing). */
export function buildMorseTiming(text: string, options: MorseTimingOptions = {}): MorseToken[] {
  const wpm = Math.max(5, Math.min(60, options.wpm ?? 20));
  const effective = Math.max(3, Math.min(wpm, options.effectiveWpm ?? wpm));
  const unit = 1200 / wpm;
  // Farnsworth: stretch inter-character and word gaps while keeping mark timing at wpm.
  const extraUnit = effective < wpm ? Math.max(0, 1200 / effective - unit) : 0;
  const letterGap = 3 * unit + extraUnit;
  const wordGap = 7 * unit + extraUnit * 2;
  const tokens: MorseToken[] = [];
  const words = (text || '').toUpperCase().split(/\s+/).filter(Boolean);
  const push = (type: MorseToken['type'], ms: number, element?: MorseToken['element']) => {
    if (ms <= 0) return;
    const last = tokens[tokens.length - 1];
    if (last && last.type === type) last.ms += ms;
    else tokens.push({ type, ms, ...(element ? { element } : {}) });
  };
  words.forEach((word, wordIndex) => {
    const chars = Array.from(word).filter((ch) => MORSE_TABLE[ch]);
    chars.forEach((ch, charIndex) => {
      const code = MORSE_TABLE[ch];
      for (let i = 0; i < code.length; i++) {
        push('tone', code[i] === '.' ? unit : unit * 3, code[i] as '.' | '-');
        if (i < code.length - 1) push('silence', unit, 'intra');
      }
      if (charIndex < chars.length - 1) push('silence', letterGap, 'letter');
    });
    if (wordIndex < words.length - 1) push('silence', wordGap, 'word');
  });
  return tokens;
}

export interface MorseAudioOptions extends MorseTimingOptions {
  sampleRate?: number;
  toneHz?: number;
  /** Peak amplitude, 0..1. */
  amplitude?: number;
  /** Raised-cosine edge time in ms. */
  edgeMs?: number;
}

/** Synthesize CW sidetone audio as Float32Array. */
export function encodeMorseAudio(text: string, options: MorseAudioOptions = {}): Float32Array {
  const sampleRate = options.sampleRate ?? 16000;
  const toneHz = options.toneHz ?? 700;
  const amplitude = options.amplitude ?? 0.5;
  const edgeMs = options.edgeMs ?? 5;
  const tokens = buildMorseTiming(text, options);
  const totalMs = tokens.reduce((a, t) => a + t.ms, 0);
  const totalSamples = Math.round((totalMs / 1000) * sampleRate);
  const out = new Float32Array(totalSamples);
  const edgeSamples = Math.max(1, Math.round((edgeMs / 1000) * sampleRate));
  let pos = 0;
  let phase = 0;
  const twoPi = Math.PI * 2;
  for (const token of tokens) {
    const n = Math.round((token.ms / 1000) * sampleRate);
    if (token.type === 'tone') {
      for (let i = 0; i < n && pos + i < totalSamples; i++) {
        let env = 1;
        if (i < edgeSamples) env = 0.5 - 0.5 * Math.cos((Math.PI * i) / edgeSamples);
        else if (i > n - edgeSamples) env = 0.5 - 0.5 * Math.cos((Math.PI * (n - i)) / edgeSamples);
        out[pos + i] = amplitude * env * Math.sin(phase);
        phase += (twoPi * toneHz) / sampleRate;
        if (phase > twoPi) phase -= twoPi;
      }
    }
    pos += n;
  }
  return out;
}

export interface MorsePresenceOptions {
  windowMs?: number;
  hopMs?: number;
  highRatio?: number;
  lowRatio?: number;
}

export interface MorseRun {
  on: boolean;
  startMs: number;
  endMs: number;
  ms: number;
}

/** Goertzel tone amplitude over one block, normalised so a full-scale sine gives ~1. */
function goertzelAmplitude(samples: Float32Array, start: number, length: number, toneHz: number, sampleRate: number): number {
  if (length <= 0) return 0;
  const k = (2 * Math.PI * toneHz) / sampleRate;
  const coeff = 2 * Math.cos(k);
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  const end = Math.min(samples.length, start + length);
  let count = 0;
  const mean =
    // Remove DC per block to avoid false detection from bias.
    (() => {
      let sum = 0;
      for (let i = start; i < end; i++) sum += samples[i];
      return end > start ? sum / (end - start) : 0;
    })();
  for (let i = start; i < end; i++) {
    const x = samples[i] - mean;
    s0 = x + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
    count++;
  }
  if (count === 0) return 0;
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  return Math.max(0, (2 * Math.sqrt(Math.max(0, power))) / count);
}

/**
 * Convert audio into on/off runs using tone-selective detection with hysteresis.
 * Offline helper; exported for tests and for visualization.
 */
export function detectMorseRuns(
  samples: Float32Array,
  sampleRate: number,
  toneHz = 700,
  options: MorsePresenceOptions = {},
): { runs: MorseRun[]; amplitudes: Float32Array; hopMs: number } {
  const windowMs = options.windowMs ?? 5;
  const hopMs = options.hopMs ?? 1;
  const win = Math.max(8, Math.round((windowMs / 1000) * sampleRate));
  const hop = Math.max(1, Math.round((hopMs / 1000) * sampleRate));
  const frames: number[] = [];
  for (let start = 0; start + win <= samples.length; start += hop) {
    frames.push(goertzelAmplitude(samples, start, win, toneHz, sampleRate));
  }
  const amplitudes = Float32Array.from(frames);
  if (frames.length === 0) return { runs: [], amplitudes, hopMs };
  const sorted = [...frames].sort((a, b) => a - b);
  const noise = sorted[Math.floor(sorted.length * 0.12)] ?? 0;
  // Use the actual peak so sparse callsigns (one short mark) are not missed.
  const peak = sorted[sorted.length - 1] ?? 0;
  const highRatio = options.highRatio ?? 0.35;
  const lowRatio = options.lowRatio ?? 0.18;
  const high = noise + Math.max(peak - noise, 1e-4) * highRatio;
  const low = noise + Math.max(peak - noise, 1e-4) * lowRatio;
  if (peak < 0.002) return { runs: [], amplitudes, hopMs };

  const runs: MorseRun[] = [];
  let state = false;
  let startFrame = 0;
  for (let f = 0; f < frames.length; f++) {
    const a = frames[f];
    if (!state && a > high) {
      state = true;
      startFrame = f;
    } else if (state && a < low) {
      state = false;
      const startMs = (startFrame * hop) / sampleRate * 1000 + (windowMs / 2);
      const endMs = (f * hop) / sampleRate * 1000 + (windowMs / 2);
      runs.push({ on: true, startMs, endMs, ms: endMs - startMs });
    }
  }
  if (state) {
    const startMs = (startFrame * hop) / sampleRate * 1000 + (windowMs / 2);
    const endMs = ((frames.length - 1) * hop) / sampleRate * 1000 + (windowMs / 2);
    runs.push({ on: true, startMs, endMs, ms: Math.max(0, endMs - startMs) });
  }
  // Build alternating runs including leading/trailing silence.
  const all: MorseRun[] = [];
  let cursor = 0;
  for (const r of runs) {
    if (all.length === 0 && r.startMs > 0.5) all.push({ on: false, startMs: 0, endMs: r.startMs, ms: r.startMs });
    else if (all.length > 0 && r.startMs > all[all.length - 1].endMs + 1) {
      const prev = all[all.length - 1];
      all.push({ on: false, startMs: prev.endMs, endMs: r.startMs, ms: r.startMs - prev.endMs });
    }
    all.push(r);
    cursor = r.endMs;
  }
  if (runs.length > 0 && frames.length * hopMs > cursor + 0.5) {
    const totalMs = ((frames.length - 1) * hop) / sampleRate * 1000 + (windowMs / 2);
    all.push({ on: false, startMs: cursor, endMs: totalMs, ms: totalMs - cursor });
  }
  // Remove noise spikes: merge tiny gaps inside a mark and drop marks that are too short.
  const merged: MorseRun[] = [];
  for (const r of all) {
    const last = merged[merged.length - 1];
    if (!r.on && r.ms < 6 && last?.on) {
      // Drop tiny off-glitch; the next on-run will be merged when added.
      continue;
    }
    if (r.on && last?.on) {
      // Merge adjacent on runs that were split by a dropped off-glitch.
      last.endMs = r.endMs;
      last.ms = last.endMs - last.startMs;
      continue;
    }
    merged.push({ ...r });
  }
  const filtered = merged.filter((r) => (r.on ? r.ms >= 6 : r.ms > 0));
  return { runs: filtered, amplitudes, hopMs };
}

export interface MorseDecodeResult {
  text: string;
  morse: string;
  wpm: number;
  dotMs: number;
  runs: MorseRun[];
  confidence: number;
}

const CANDIDATE_DOT_MIN = 12; // ~100 WPM
const CANDIDATE_DOT_MAX = 300; // ~4 WPM

/**
 * Decode CW audio.  Auto-detects speed (WPM) by fitting the detected mark/gap runs
 * to PARIS timing (1/3 unit marks; 1/3/7 unit gaps).
 */
export function decodeMorseFromAudio(
  samples: Float32Array,
  sampleRate: number,
  toneHz = 700,
  options: MorsePresenceOptions = {},
): MorseDecodeResult {
  const { runs } = detectMorseRuns(samples, sampleRate, toneHz, options);
  return decodeMorseRuns(runs);
}

export function decodeMorseRuns(runs: MorseRun[]): MorseDecodeResult {
  const onRuns = runs.filter((r) => r.on && r.ms >= 6);
  if (onRuns.length === 0) return { text: '', morse: '', wpm: 0, dotMs: 0, runs, confidence: 0 };

  // Search for the best dot length. Score marks against 1/3 units and gaps against 1/3/7.
  let bestDot = 60;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let dot = CANDIDATE_DOT_MIN; dot <= CANDIDATE_DOT_MAX; dot += 1) {
    const score = scoreDot(runs, dot);
    if (score < bestScore) {
      bestScore = score;
      bestDot = dot;
    }
  }
  // Local refine around the best candidate.
  for (let dot = Math.max(CANDIDATE_DOT_MIN, bestDot - 2); dot <= Math.min(CANDIDATE_DOT_MAX, bestDot + 2); dot += 0.25) {
    const score = scoreDot(runs, dot);
    if (score < bestScore) {
      bestScore = score;
      bestDot = dot;
    }
  }

  const unit = bestDot;
  const letterParts: string[] = [];
  let morse = '';
  let text = '';
  let current = '';
  let pendingWordSpace = false;
  let validMarks = 0;
  let totalMarks = 0;

  const flushChar = () => {
    if (!current) return;
    const decoded = REVERSE_MORSE[current] ?? MORSE_PROSIGNS[current];
    morse += (morse ? ' ' : '') + current;
    if (pendingWordSpace && text && !text.endsWith(' ')) text += ' ';
    pendingWordSpace = false;
    text += decoded ?? '?';
    current = '';
  };

  for (const run of runs) {
    if (run.on) {
      totalMarks++;
      const ratio = run.ms / unit;
      if (ratio > 0.5 && ratio < 2.1) {
        current += '.';
        validMarks++;
      } else if (ratio >= 2.1 && ratio < 4.5) {
        current += '-';
        validMarks++;
      } else {
        current += '?';
      }
    } else {
      const ratio = run.ms / unit;
      if (ratio >= 2.0 && ratio < 5.0) {
        if (current) {
          flushChar();
          letterParts.push('');
        }
      } else if (ratio >= 5.0) {
        if (current) flushChar();
        pendingWordSpace = true;
      }
      // < 2 units: intra-character gap
    }
  }
  if (current) flushChar();
  // Trim leading space.
  text = text.replace(/^\s+/, '').replace(/\s+$/, '');
  const confidence = totalMarks > 0 ? validMarks / totalMarks : 0;
  return {
    text,
    morse: morse.trim(),
    wpm: Math.round((1200 / unit) * 10) / 10,
    dotMs: Math.round(unit * 10) / 10,
    runs,
    confidence,
  };
}

function nearestError(ratio: number, targets: number[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (const t of targets) {
    const err = Math.abs(ratio - t) / t;
    if (err < best) best = err;
  }
  return best;
}

function scoreDot(runs: MorseRun[], dot: number): number {
  let score = 0;
  let marks = 0;
  let gaps = 0;
  // Leading and trailing silence are not part of the timing score.
  let firstOn = -1;
  let lastOn = -1;
  for (let i = 0; i < runs.length; i++) {
    if (runs[i].on) {
      if (firstOn < 0) firstOn = i;
      lastOn = i;
    }
  }
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    if (run.on) {
      if (run.ms < 6) continue;
      marks++;
      const ratio = run.ms / dot;
      const err = nearestError(ratio, [1, 3]);
      score += Math.min(4, err * err) + 0.02 * err;
      if (ratio < 0.55 || ratio > 4.6) score += 0.5 + 0.2 * Math.min(4, Math.abs(ratio - 2.5));
    } else {
      if (i < firstOn || i > lastOn) continue;
      gaps++;
      const ratio = run.ms / dot;
      if (ratio < 0.45) score += Math.min(4, (ratio - 1) ** 2);
      else if (ratio < 4.8) {
        const err = nearestError(ratio, [1, 3]);
        score += Math.min(4, err * err);
      } else {
        const target = Math.max(7, Math.round(ratio / 2) * 2);
        const err = Math.abs(ratio - target) / Math.max(7, ratio);
        score += Math.min(4, err * err);
      }
    }
  }
  const count = Math.max(1, marks + gaps);
  // Prefer standard 20 WPM (dot 60ms) very slightly when scores tie.
  return score / count + Math.abs(dot - 60) * 1e-5;
}

/** Random practice material for the CW trainer. */
export function generateMorsePractice(kind: 'letters' | 'callsigns' | 'qso' | 'numbers', count = 10): string[] {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const digits = '0123456789';
  const rand = (n: number) => Math.floor(Math.random() * n);
  const out: string[] = [];
  if (kind === 'letters') {
    const pool = 'ETAOINSHRDLUCMFWYPVBGKQJXZ'.split('');
    for (let i = 0; i < count; i++) {
      const len = 3 + rand(3);
      out.push(Array.from({ length: len }, () => pool[rand(pool.length)]).join(''));
    }
  } else if (kind === 'numbers') {
    for (let i = 0; i < count; i++) out.push(String(100 + rand(900)) + ' ' + String(1000 + rand(9000)));
  } else if (kind === 'callsigns') {
    const prefixes = ['BA', 'BG', 'BD', 'BI', 'BY', 'K', 'W', 'N', 'JA', 'JH', 'VK', 'DL', 'F', 'G', 'I', 'UA', 'PY', 'VE'];
    for (let i = 0; i < count; i++) {
      const p = prefixes[rand(prefixes.length)];
      const digit = p.length === 1 ? String(1 + rand(9)) : String(rand(10));
      const suffixLen = 2 + rand(2);
      const suffix = Array.from({ length: suffixLen }, () => letters[rand(26)]).join('');
      out.push(`${p}${digit}${suffix}`);
    }
  } else {
    const templates = [
      'CQ CQ DE {call} {call} K',
      '{call} DE {call2} UR RST 599 599 BK',
      'TNX QSO 73 ES GL',
      'QTH BEIJING NAME LI QSL VIA BURO',
      'RIG IC-7300 ANT DIPOLE PWR 100W',
      'WX SUNNY TEMP 20C',
      'CQ DX DE {call} {call} PSE K',
      'UR 5NN 5NN TU 73',
    ];
    for (let i = 0; i < count; i++) {
      const myCall = 'BA4IIT';
      const other = generateMorsePractice('callsigns', 1)[0];
      out.push(templates[rand(templates.length)].replaceAll('{call}', myCall).replaceAll('{call2}', other));
    }
  }
  return out;
}

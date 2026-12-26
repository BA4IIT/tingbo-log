import { describe, expect, it } from 'vitest';
import {
  buildMorseTiming, decodeMorseFromAudio, decodeMorseRuns, detectMorseRuns, encodeMorseAudio, generateMorsePractice,
  morseToText, textToMorse,
} from '../src/morse.js';

describe('Morse text and timing', () => {
  it('encodes and decodes text, callsigns and punctuation', () => {
    expect(textToMorse('SOS')).toBe('... --- ...');
    expect(textToMorse('CQ DE BA4IIT K')).toBe('-.-. --.- / -.. . / -... .- ....- .. .. - / -.-');
    expect(morseToText('-.-. --.- / -.. . / -... .- ....- .. .. - / -.-')).toBe('CQ DE BA4IIT K');
    expect(morseToText('.-.-.- --..-- ..--..')).toBe('.,?');
    expect(morseToText('...-.-')).toBe('<SK>');
    expect(morseToText('... --- ...')).toBe('SOS');
    expect(textToMorse('')).toBe('');
    expect(morseToText('')).toBe('');
  });

  it('builds PARIS timing tokens', () => {
    const tokens = buildMorseTiming('E T', { wpm: 20 });
    // E = dot (60ms), word gap 420ms (7 units), T = dash (180ms)
    expect(tokens).toHaveLength(3);
    expect(tokens[0]).toMatchObject({ type: 'tone', ms: 60 });
    expect(tokens[1]).toMatchObject({ type: 'silence', ms: 420 });
    expect(tokens[2]).toMatchObject({ type: 'tone', ms: 180 });
    expect(tokens.reduce((a, t) => a + t.ms, 0)).toBe(60 + 420 + 180);
    const intra = buildMorseTiming('AR', { wpm: 20 });
    expect(intra[1]).toMatchObject({ type: 'silence', ms: 60 }); // intra-character gap
    expect(intra[3]).toMatchObject({ type: 'silence', ms: 180 }); // letter gap
  });

  it('honours Farnsworth spacing', () => {
    const normal = buildMorseTiming('EE', { wpm: 20, effectiveWpm: 20 });
    const farnsworth = buildMorseTiming('EE', { wpm: 20, effectiveWpm: 10 });
    const total = (t: ReturnType<typeof buildMorseTiming>) => t.reduce((a, x) => a + x.ms, 0);
    expect(total(farnsworth)).toBeGreaterThan(total(normal));
    expect(farnsworth[0].ms).toBe(60); // mark speed unchanged
  });

  it('synthesizes sidetone audio with the right duration and amplitude', () => {
    const audio = encodeMorseAudio('E', { sampleRate: 16000, wpm: 20, toneHz: 700, amplitude: 0.5 });
    expect(audio.length).toBe(960); // 60ms at 16 kHz
    let peak = 0;
    for (const s of audio) peak = Math.max(peak, Math.abs(s));
    expect(peak).toBeGreaterThan(0.3);
    expect(peak).toBeLessThanOrEqual(0.51);
  });

  it('produces practice material', () => {
    const letters = generateMorsePractice('letters', 5);
    expect(letters).toHaveLength(5);
    expect(letters.join('')).toMatch(/^[A-Z]+$/);
    const calls = generateMorsePractice('callsigns', 10);
    expect(calls).toHaveLength(10);
    for (const c of calls) expect(c).toMatch(/^[A-Z0-9]+\d[A-Z0-9]+$/);
    const qso = generateMorsePractice('qso', 5);
    expect(qso).toHaveLength(5);
    expect(qso.join(' ')).toMatch(/[A-Z]{3,}/);
    expect(generateMorsePractice('numbers', 3)).toHaveLength(3);
  });
});

describe('CW audio decoder', () => {
  for (const wpm of [10, 18, 25, 35]) {
    it(`decodes clean synthetic CW at ${wpm} WPM`, () => {
      const text = 'CQ DE BA4IIT K';
      const audio = encodeMorseAudio(text, { sampleRate: 16000, wpm, toneHz: 700, amplitude: 0.5 });
      const result = decodeMorseFromAudio(audio, 16000, 700);
      expect(result.text).toBe(text);
      expect(Math.abs(result.wpm - wpm)).toBeLessThanOrEqual(Math.max(1, wpm * 0.08));
      expect(result.confidence).toBe(1);
    });
  }

  it('decodes numbers, punctuation and prosigns', () => {
    const text = 'QTH 73! RST 599?';
    const audio = encodeMorseAudio(text, { sampleRate: 16000, wpm: 22, toneHz: 650 });
    const result = decodeMorseFromAudio(audio, 16000, 650);
    expect(result.text).toBe(text);
  });

  it('survives moderate broadband noise', () => {
    const text = 'TEST 123';
    const audio = encodeMorseAudio(text, { sampleRate: 16000, wpm: 20, toneHz: 700, amplitude: 0.5 });
    let seed = 12345;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff;
    };
    for (let i = 0; i < audio.length; i++) audio[i] += (rand() - 0.5) * 0.04;
    const result = decodeMorseFromAudio(audio, 16000, 700);
    expect(result.text.replace(/\s+/g, ' ').trim()).toBe(text);
    expect(result.confidence).toBeGreaterThan(0.9);
  });

  it('detects runs and tolerates leading/trailing silence', () => {
    const audio = encodeMorseAudio('SOS', { sampleRate: 16000, wpm: 20 });
    const padded = new Float32Array(audio.length + 16000);
    padded.set(audio, 8000);
    const result = decodeMorseFromAudio(padded, 16000, 700);
    expect(result.text).toBe('SOS');
    const runs = detectMorseRuns(padded, 16000, 700).runs;
    expect(runs[0].on).toBe(false);
    expect(runs.filter((r) => r.on).length).toBe(9);
    expect(decodeMorseRuns([]).text).toBe('');
  });

  it('returns empty text for silence', () => {
    const silence = new Float32Array(16000);
    const result = decodeMorseFromAudio(silence, 16000, 700);
    expect(result.text).toBe('');
    expect(result.confidence).toBe(0);
  });
});

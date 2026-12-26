import { describe, expect, it } from 'vitest';
import {
  Ft8AutoSequencer, buildCqMessage, buildFinalMessage, buildGridMessage, buildReportMessage, feedAutoSequencer,
  isFt8CallToken, parseFt8Message, validateFt8TransmitMessage,
} from '../src/ft8.js';
import { encodeFT8, decodeFT8, encodeFT4, decodeFT4, HashCallBook } from '@e04/ft8ts';

describe('FT8 message parser', () => {
  it('parses CQ messages with and without modifiers', () => {
    expect(parseFt8Message('CQ BA4IIT PM95')).toMatchObject({ kind: 'cq', isCq: true, call: 'BA4IIT', grid: 'PM95' });
    expect(parseFt8Message('CQ DX BA4IIT PM95')).toMatchObject({ kind: 'cq', call: 'BA4IIT', cqModifier: 'DX', grid: 'PM95' });
    expect(parseFt8Message('CQ TEST K1ABC FN42')).toMatchObject({ kind: 'cq', call: 'K1ABC', cqModifier: 'TEST', grid: 'FN42' });
    expect(parseFt8Message('CQ NA K1ABC')).toMatchObject({ kind: 'cq', call: 'K1ABC', cqModifier: 'NA' });
  });

  it('parses directed messages with the TO FROM convention', () => {
    expect(parseFt8Message('K1ABC W9XYZ EN37')).toMatchObject({ kind: 'grid', to: 'K1ABC', from: 'W9XYZ', grid: 'EN37' });
    expect(parseFt8Message('W9XYZ K1ABC -08')).toMatchObject({ kind: 'report', to: 'W9XYZ', from: 'K1ABC', report: -8 });
    expect(parseFt8Message('K1ABC W9XYZ R-06')).toMatchObject({ kind: 'rreport', to: 'K1ABC', from: 'W9XYZ', report: -6, roger: true });
    expect(parseFt8Message('K1ABC W9XYZ RR73')).toMatchObject({ kind: 'rr73', to: 'K1ABC', from: 'W9XYZ' });
    expect(parseFt8Message('K1ABC W9XYZ RRR')).toMatchObject({ kind: 'rrr' });
    expect(parseFt8Message('K1ABC W9XYZ 73')).toMatchObject({ kind: '73' });
    expect(parseFt8Message('K1ABC W9XYZ +05')).toMatchObject({ kind: 'report', report: 5 });
  });

  it('treats free text and malformed lines as non-standard', () => {
    expect(parseFt8Message('HELLO WORLD')).toMatchObject({ kind: 'unknown', isCq: false });
    expect(parseFt8Message('BA4IIT BG7XXX HELLO')).toMatchObject({ kind: 'unknown' });
    expect(parseFt8Message('')).toMatchObject({ kind: 'unknown' });
    expect(isFt8CallToken('BA4IIT')).toBe(true);
    expect(isFt8CallToken('W1AW/KH6')).toBe(true);
    expect(isFt8CallToken('PM95')).toBe(false);
    expect(isFt8CallToken('HELLO')).toBe(false);
  });

  it('builds standard message strings', () => {
    expect(buildCqMessage('ba4iit', 'pm95')).toBe('CQ BA4IIT PM95');
    expect(buildCqMessage('BA4IIT', 'PM95', 'DX')).toBe('CQ DX BA4IIT PM95');
    expect(buildGridMessage('k1abc', 'w9xyz', 'en37')).toBe('K1ABC W9XYZ EN37');
    expect(buildReportMessage('k1abc', 'w9xyz', -6, true)).toBe('K1ABC W9XYZ R-06');
    expect(buildReportMessage('k1abc', 'w9xyz', 5, false)).toBe('K1ABC W9XYZ +05');
    expect(buildFinalMessage('k1abc', 'w9xyz', 'RR73')).toBe('K1ABC W9XYZ RR73');
    expect(validateFt8TransmitMessage('', 'BA4IIT')).toContain('请输入');
    expect(validateFt8TransmitMessage('K1ABC W9XYZ R-06', 'BA4IIT')).toContain('发送方');
    expect(validateFt8TransmitMessage('K1ABC W9XYZ R-06', 'W9XYZ')).toBeNull();
    expect(validateFt8TransmitMessage('CQ BA4IIT PM95', 'BA4IIT')).toBeNull();
    expect(validateFt8TransmitMessage('CQ K1ABC FN42', 'BA4IIT')).toContain('本站呼号');
  });
});

describe('FT8/FT4 auto-answer sequencer', () => {
  it('walks through the five-transmission hunter QSO sequence and logs once', () => {
    const seq = new Ft8AutoSequencer({ myCall: 'W9XYZ', myGrid: 'EN37', myReport: -6 });
    const first = seq.start('K1ABC');
    expect(first).toBe('K1ABC W9XYZ EN37');
    expect(seq.nextTxForSlot()).toBe('K1ABC W9XYZ EN37');
    // Wrong target / wrong message must be ignored.
    expect(seq.onDecode('W9XYZ K9ABC RR73').tx).toBe('K1ABC W9XYZ EN37');
    expect(seq.onDecode('K1ABC W9XYZ RRR').log).toBeUndefined(); // addressed to K1ABC, not us
    const step = seq.onDecode('W9XYZ K1ABC -08');
    expect(step.state).toBe('waiting_rr73');
    expect(step.tx).toBe('K1ABC W9XYZ R-06');
    expect(step.log).toBeUndefined();
    seq.setMyReport(-7);
    expect(seq.nextTxForSlot()).toBe('K1ABC W9XYZ R-07');
    const rr73 = seq.onDecode('W9XYZ K1ABC RR73');
    expect(rr73.state).toBe('done');
    expect(rr73.tx).toBe('K1ABC W9XYZ 73');
    expect(rr73.log).toMatchObject({ call: 'K1ABC', rstSent: '-07', rstRcvd: '-08' });
    expect(seq.nextTxForSlot()).toBe('K1ABC W9XYZ 73');
    expect(seq.nextTxForSlot()).toBeUndefined();
    // No duplicate logs after completion.
    expect(seq.onDecode('W9XYZ K1ABC 73').log).toBeUndefined();
    expect(seq.nextTxForSlot()).toBeUndefined();
  });

  it('handles receiving R-report and finishing with RR73 + 73', () => {
    const seq = new Ft8AutoSequencer({ myCall: 'W9XYZ', myGrid: 'EN37', myReport: -10 });
    seq.start('K1ABC');
    seq.onDecode('W9XYZ K1ABC -08');
    const rreport = seq.onDecode('W9XYZ K1ABC R-09');
    expect(rreport.state).toBe('waiting_73');
    expect(rreport.tx).toBe('K1ABC W9XYZ RR73');
    expect(rreport.log).toMatchObject({ call: 'K1ABC', rstRcvd: '-09', rstSent: '-10' });
    expect(seq.nextTxForSlot()).toBe('K1ABC W9XYZ RR73');
    expect(seq.state).toBe('done');
    expect(seq.nextTxForSlot()).toBeUndefined();
  });

  it('logs when target sends a final 73 first', () => {
    const seq = new Ft8AutoSequencer({ myCall: 'W9XYZ', myGrid: 'EN37', myReport: -10 });
    seq.start('K1ABC');
    seq.onDecode('W9XYZ K1ABC -08');
    const final = seq.onDecode('W9XYZ K1ABC 73');
    expect(final.log).toMatchObject({ call: 'K1ABC', rstRcvd: '-08' });
    expect(final.tx).toBeUndefined();
    expect(final.state).toBe('done');
  });

  it('keeps resending R+report when a plain report repeats', () => {
    const seq = new Ft8AutoSequencer({ myCall: 'W9XYZ', myGrid: 'EN37', myReport: -10 });
    seq.start('K1ABC');
    seq.onDecode('W9XYZ K1ABC -08');
    const again = seq.onDecode('W9XYZ K1ABC -09');
    expect(again.state).toBe('waiting_rr73');
    expect(again.tx).toBe('K1ABC W9XYZ R-10');
    expect(again.log).toBeUndefined();
  });

  it('stops after maxTx transmissions', () => {
    const seq = new Ft8AutoSequencer({ myCall: 'W9XYZ', myGrid: 'EN37', maxTx: 2 });
    seq.start('K1ABC');
    expect(seq.nextTxForSlot()).toBeTruthy();
    expect(seq.nextTxForSlot()).toBeTruthy();
    expect(seq.nextTxForSlot()).toBeUndefined();
    expect(seq.state).toBe('idle');
    seq.start('K1ABC');
    seq.abort();
    expect(seq.active).toBe(false);
    expect(seq.nextTxForSlot()).toBeUndefined();
  });

  it('aggregates messages in one slot', () => {
    const seq = new Ft8AutoSequencer({ myCall: 'W9XYZ', myGrid: 'EN37' });
    seq.start('K1ABC');
    const res = feedAutoSequencer(seq, ['CQ K1ABC FN42', 'W9XYZ K1ABC -08', 'W9XYZ K1ABC -08']);
    expect(res.state).toBe('waiting_rr73');
    expect(res.tx).toBe('K1ABC W9XYZ R-10');
  });
});

describe('FT8/FT4 codec integration (@e04/ft8ts)', () => {
  it('encodes and decodes standard FT8 messages', () => {
    const messages = ['CQ BA4IIT PM95', 'BA4IIT BG7XXX -10', 'BG7XXX BA4IIT R-08', 'BG7XXX BA4IIT RR73'];
    for (const msg of messages) {
      const samples = encodeFT8(msg, { sampleRate: 12000, baseFrequency: 1000 });
      const decoded = decodeFT8(samples, { sampleRate: 12000, depth: 1, hashCallBook: new HashCallBook() });
      expect(decoded.map((d) => d.msg)).toContain(msg);
    }
  });

  it('encodes and decodes FT4 messages', () => {
    const samples = encodeFT4('CQ BA4IIT PM95', { sampleRate: 12000, baseFrequency: 900 });
    const decoded = decodeFT4(samples, { sampleRate: 12000, depth: 1 });
    expect(decoded.map((d) => d.msg)).toContain('CQ BA4IIT PM95');
  });
});

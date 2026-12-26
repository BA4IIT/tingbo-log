/// <reference lib="webworker" />
import { FT8History, HashCallBook, decodeFT4, decodeFT8 } from '@e04/ft8ts';

interface DecodeRequest {
  type: 'decode';
  id: number;
  mode: 'FT8' | 'FT4';
  samples: Float32Array;
  depth: 1 | 2 | 3;
  slotStart?: number;
}

interface ResetRequest { type: 'reset' }

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const books = { FT8: new HashCallBook(), FT4: new HashCallBook() };
const histories = { FT8: new FT8History(), FT4: new FT8History() };

ctx.onmessage = (event: MessageEvent<DecodeRequest | ResetRequest>) => {
  const msg = event.data;
  if (!msg) return;
  if (msg.type === 'reset') {
    books.FT8.clear();
    books.FT4.clear();
    histories.FT8.clear();
    histories.FT4.clear();
    return;
  }
  if (msg.type !== 'decode') return;
  try {
    const depth = msg.depth || 2;
    let decoded: any[];
    if (msg.mode === 'FT4') {
      decoded = decodeFT4(msg.samples, {
        sampleRate: 12000,
        freqLow: 200,
        freqHigh: 3000,
        depth,
        maxCandidates: 300,
        hashCallBook: books.FT4,
      });
    } else {
      decoded = decodeFT8(msg.samples, {
        sampleRate: 12000,
        freqLow: 200,
        freqHigh: 3000,
        depth,
        hashCallBook: books.FT8,
        history: histories.FT8,
        slotStart: msg.slotStart ?? Date.now(),
      });
    }
    ctx.postMessage({ type: 'decoded', id: msg.id, mode: msg.mode, decoded });
  } catch (err: any) {
    ctx.postMessage({ type: 'error', id: msg.id, mode: msg.mode, message: String(err?.message || err || 'decode failed') });
  }
};

export {};

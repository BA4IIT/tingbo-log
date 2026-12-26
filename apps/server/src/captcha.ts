import crypto from 'node:crypto';
import { generateCaptchaCode } from './security.js';

export interface CaptchaChallenge {
  id: string;
  image: string;
  expiresIn: number;
}

interface Entry {
  answer: string;
  expiresAt: number;
}

/**
 * In-memory one-time SVG captcha service.  Captchas are intentionally tied to a
 * single server process; a Baota deployment runs one Node instance.
 */
export class CaptchaService {
  private entries = new Map<string, Entry>();
  private readonly ttlMs: number;
  private readonly factory: () => string;

  constructor(options: { ttlMs?: number; factory?: () => string } = {}) {
    this.ttlMs = options.ttlMs ?? 5 * 60 * 1000;
    this.factory = options.factory ?? (() => generateCaptchaCode(4));
  }

  create(): CaptchaChallenge {
    this.cleanup();
    const id = crypto.randomBytes(12).toString('hex');
    const answer = this.factory().toUpperCase();
    const expiresAt = Date.now() + this.ttlMs;
    this.entries.set(id, { answer, expiresAt });
    return { id, image: renderCaptchaSvg(answer), expiresIn: Math.floor(this.ttlMs / 1000) };
  }

  /** Verify and consume a challenge.  Always removes the challenge after an attempt. */
  verify(id: string, answer: string): boolean {
    if (!id || typeof answer !== 'string') return false;
    const entry = this.entries.get(id);
    this.entries.delete(id);
    if (!entry) return false;
    if (entry.expiresAt < Date.now()) return false;
    return entry.answer === answer.trim().toUpperCase();
  }

  /** Test helper only; never exposed through HTTP. */
  _peek(id: string): string | undefined {
    return this.entries.get(id)?.answer;
  }

  cleanup(): void {
    const now = Date.now();
    for (const [id, entry] of this.entries) {
      if (entry.expiresAt < now) this.entries.delete(id);
    }
  }
}

/** Render a distorted, noisy SVG captcha with per-character transforms. */
export function renderCaptchaSvg(code: string): string {
  const width = 168;
  const height = 54;
  const colors = ['#7ff3e1', '#ffd166', '#9ad7ff', '#f7a072', '#c7b8ff'];
  let seed = parseInt(crypto.createHash('sha256').update(code + crypto.randomBytes(4).toString('hex')).digest('hex').slice(0, 8), 16) >>> 0;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  parts.push('<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0b2231"/><stop offset="1" stop-color="#123849"/></linearGradient></defs>');
  parts.push(`<rect width="${width}" height="${height}" rx="10" fill="url(#g)"/>`);
  // Curved interference lines.
  for (let i = 0; i < 5; i++) {
    const x1 = rand() * width;
    const y1 = rand() * height;
    const x2 = rand() * width;
    const y2 = rand() * height;
    const cx = rand() * width;
    const cy = rand() * height;
    parts.push(`<path d="M${x1.toFixed(1)} ${y1.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}" fill="none" stroke="${colors[Math.floor(rand() * colors.length)]}" stroke-opacity="0.35" stroke-width="${(1 + rand() * 1.4).toFixed(1)}"/>`);
  }
  for (let i = 0; i < 34; i++) {
    parts.push(`<circle cx="${(rand() * width).toFixed(1)}" cy="${(rand() * height).toFixed(1)}" r="${(0.5 + rand() * 1.4).toFixed(1)}" fill="#ffffff" fill-opacity="${(0.1 + rand() * 0.25).toFixed(2)}"/>`);
  }
  const charWidth = (width - 28) / code.length;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    const x = 16 + i * charWidth + charWidth * 0.5 + (rand() - 0.5) * 4;
    const y = 37 + (rand() - 0.5) * 8;
    const rot = (rand() - 0.5) * 32;
    const color = colors[Math.floor(rand() * colors.length)];
    parts.push(`<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" transform="rotate(${rot.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)})" font-family="Consolas, 'Courier New', monospace" font-size="${(27 + rand() * 5).toFixed(1)}" font-weight="800" fill="${color}" text-anchor="middle" dominant-baseline="middle">${ch}</text>`);
  }
  parts.push('</svg>');
  return `data:image/svg+xml;base64,${Buffer.from(parts.join(''), 'utf8').toString('base64')}`;
}

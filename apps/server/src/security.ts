import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function hashToken(token: string): string {
  return sha256Hex(token);
}

/** scrypt password hash: scrypt$N$r$p$saltHex$hashHex */
export function hashPassword(password: string): string {
  const N = 16384;
  const r = 8;
  const p = 1;
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N, r, p });
  return `scrypt$${N}$${r}$${p}$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const parts = stored.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = Buffer.from(parts[4], 'hex');
    const expected = Buffer.from(parts[5], 'hex');
    const actual = crypto.scryptSync(password, salt, expected.length, { N, r, p });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomFromAlphabet(alphabet: string, length: number): string {
  let out = '';
  const max = 256 - (256 % alphabet.length);
  while (out.length < length) {
    const bytes = crypto.randomBytes(length * 2);
    for (const b of bytes) {
      if (b < max && out.length < length) out += alphabet[b % alphabet.length];
    }
  }
  return out;
}

/** Strong readable password (uppercase, lowercase, digits). */
export function generatePassword(length = 16): string {
  let pw = '';
  do {
    pw = randomFromAlphabet(PASSWORD_ALPHABET, length);
  } while (!/[A-Z]/.test(pw) || !/[a-z]/.test(pw) || !/[0-9]/.test(pw));
  return pw;
}

export function generateUserId(existing: (id: string) => boolean): string {
  for (let i = 0; i < 200; i++) {
    const id = String(crypto.randomInt(10000000, 99999999));
    if (!existing(id)) return id;
  }
  throw new Error('无法生成唯一用户 ID');
}

export function generateAdminUsername(): string {
  return `tbadmin_${crypto.randomInt(1000, 9999)}`;
}

export function generateAdminPassword(): string {
  return generatePassword(18);
}

export function generateCaptchaCode(length = 4): string {
  return randomFromAlphabet(TOKEN_ALPHABET, length);
}

/** AES-256-GCM JSON encryption with an associated-data binding (e.g. user id). */
export function encryptJson(value: unknown, key: Buffer, aad = ''): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  if (aad) cipher.setAAD(Buffer.from(aad, 'utf8'));
  const plaintext = Buffer.from(JSON.stringify(value), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${ciphertext.toString('base64')}`;
}

export function decryptJson<T>(payload: string, key: Buffer, aad = ''): T {
  const parts = (payload || '').split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('加密配置格式无效');
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  if (aad) decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(plaintext.toString('utf8')) as T;
}

/** Load (or generate) the server's secret key. Keep this file private. */
export function loadOrCreateSecret(dataDir: string, envValue?: string): Buffer {
  if (envValue && envValue.trim()) {
    const raw = envValue.trim();
    if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
    const buf = Buffer.from(raw, 'base64');
    if (buf.length === 32) return buf;
    // Derive a stable 32-byte key from a passphrase-like env value.
    return crypto.createHash('sha256').update(raw, 'utf8').digest();
  }
  const keyPath = path.join(dataDir, 'secret.key');
  try {
    const existing = fs.readFileSync(keyPath, 'utf8').trim();
    const buf = Buffer.from(existing, 'base64');
    if (buf.length === 32) return buf;
  } catch {
    // create below
  }
  fs.mkdirSync(dataDir, { recursive: true });
  const key = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, key.toString('base64'), { encoding: 'utf8', mode: 0o600 });
  return key;
}

export function safeStringEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a || '', 'utf8');
  const bb = Buffer.from(b || '', 'utf8');
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

export function isStrongEnoughPassword(password: string): boolean {
  return typeof password === 'string' && password.length >= 8 && password.length <= 128;
}

export function isValidUsername(username: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_]{2,23}$/.test(username || '');
}

export function isBcryptHash(value: string): boolean {
  return value.startsWith('$2');
}

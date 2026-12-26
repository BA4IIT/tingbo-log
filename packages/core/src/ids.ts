let fallbackCounter = 0;

/** RFC4122-ish id that also works in older Android WebViews without crypto.randomUUID. */
export function newId(prefix = ''): string {
  const c = globalThis.crypto as Crypto | undefined;
  let id: string;
  if (c && typeof c.randomUUID === 'function') {
    id = c.randomUUID();
  } else if (c && typeof c.getRandomValues === 'function') {
    const b = new Uint8Array(16);
    c.getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  } else {
    fallbackCounter += 1;
    id = `${Date.now().toString(36)}-${fallbackCounter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
  return prefix ? `${prefix}_${id}` : id;
}

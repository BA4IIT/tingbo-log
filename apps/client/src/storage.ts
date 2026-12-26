const DB_NAME = 'tingbo-log';
const DB_VERSION = 1;
const STORE = 'kv';

function hasDesktopBridge(): boolean {
  return typeof window !== 'undefined' && Boolean((window as any).tingboDesktop?.isDesktop);
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
    });
  }
  return dbPromise;
}

async function idbGet(key: string): Promise<string | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result === undefined ? null : String(req.result));
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key: string, value: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

async function idbRemove(key: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Key/value storage shared by the web app, Android/iOS WebView (IndexedDB) and
 * Electron (preload bridge writes an on-disk JSON state file).
 */
export async function storageGet(key: string): Promise<string | null> {
  try {
    if (hasDesktopBridge()) {
      const value = await (window as any).tingboDesktop.storageGet(key);
      return value === undefined || value === null ? null : String(value);
    }
    try {
      const v = await idbGet(key);
      if (v !== null) return v;
    } catch {
      // fall back to localStorage
    }
    return localStorage.getItem(key);
  } catch {
    try { return localStorage.getItem(key); } catch { return null; }
  }
}

export async function storageSet(key: string, value: string): Promise<void> {
  if (hasDesktopBridge()) {
    await (window as any).tingboDesktop.storageSet(key, value);
    return;
  }
  try {
    await idbSet(key, value);
    return;
  } catch {
    // fall through to localStorage
  }
  try { localStorage.setItem(key, value); } catch { /* storage full or unavailable */ }
}

export async function storageRemove(key: string): Promise<void> {
  if (hasDesktopBridge()) {
    await (window as any).tingboDesktop.storageRemove(key);
    return;
  }
  try { await idbRemove(key); } catch { /* ignore */ }
  try { localStorage.removeItem(key); } catch { /* ignore */ }
}

export async function getJson<T>(key: string, fallback: T): Promise<T> {
  const raw = await storageGet(key);
  if (!raw) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

export async function setJson(key: string, value: unknown): Promise<void> {
  await storageSet(key, JSON.stringify(value));
}

export async function removeKey(key: string): Promise<void> {
  await storageRemove(key);
}

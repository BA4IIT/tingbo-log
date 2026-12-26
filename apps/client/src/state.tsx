import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  createDefaultLogbook, createEmptyWorkspaceData, isoNow, newId, type Logbook, type Qso, type StationProfile,
  type UserPublic, type WorkspaceData,
} from '@tingbo/core';
import {
  ApiClient, ApiError, DEFAULT_FEATURE_FLAGS, DEFAULT_SERVER_URL, loginRequest, logoutRequest,
  normalizeServerUrl, type LoginResponse,
} from './api';
import { defaultServerUrl as platformDefaultServerUrl } from './platform';
import { getJson, removeKey, setJson } from './storage';

export interface Session {
  serverUrl: string;
  token: string;
  expiresAt: string;
  user: UserPublic;
  features: Record<string, boolean>;
  announcement: string;
  maintenance: boolean;
  /** UI-only hint: this session was restored without reaching the server. */
  offlineSession?: boolean;
}

const SESSION_KEY = 'tingbo.session.v2';
const LAST_SERVER_KEY = 'tingbo.lastServerUrl.v1';

interface AuthContextValue {
  session: Session | null;
  api: ApiClient | null;
  initializing: boolean;
  online: boolean;
  notice: string;
  setNotice: (value: string) => void;
  lastServerUrl: string;
  signIn: (serverUrl: string, username: string, password: string, captchaId: string, captchaAnswer: string) => Promise<Session>;
  signOut: () => Promise<void>;
  refreshSession: () => Promise<void>;
  clearNotice: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSessionState] = useState<Session | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const [notice, setNoticeState] = useState('');
  const [lastServerUrl, setLastServerUrl] = useState(() => platformDefaultServerUrl() || DEFAULT_SERVER_URL);
  const sessionRef = useRef<Session | null>(null);
  const authNoticeRef = useRef('');
  const setSession = useCallback((next: Session | null) => {
    sessionRef.current = next;
    setSessionState(next);
  }, []);
  const setNotice = useCallback((value: string) => {
    authNoticeRef.current = value;
    setNoticeState(value);
  }, []);
  const clearNotice = useCallback(() => setNotice(''), [setNotice]);

  const handleUnauthorized = useCallback(() => {
    if (!sessionRef.current) return;
    setSession(null);
    setNotice('登录已失效，请重新登录');
    void removeKey(SESSION_KEY);
  }, [setNotice, setSession]);

  // Restore the previous session on boot. When the server is unreachable but the
  // session has not expired, the app stays usable offline (field operation).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const storedLast = await getJson<string>(LAST_SERVER_KEY, '').catch(() => '');
      if (storedLast) setLastServerUrl(storedLast);
      const stored = await getJson<Session | null>(SESSION_KEY, null).catch(() => null);
      if (!stored || !stored.token || !stored.serverUrl) {
        if (!cancelled) setInitializing(false);
        return;
      }
      const client = new ApiClient(normalizeServerUrl(stored.serverUrl), stored.token);
      try {
        const me = (await client.get('/api/me', 8000)) as { user: UserPublic; features: Record<string, boolean>; announcement: string; maintenance: boolean };
        const updated: Session = {
          ...stored, serverUrl: client.serverUrl, user: me.user, features: me.features || DEFAULT_FEATURE_FLAGS,
          announcement: me.announcement || '', maintenance: Boolean(me.maintenance), offlineSession: false,
        };
        await setJson(SESSION_KEY, updated);
        if (!cancelled) setSession(updated);
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          await removeKey(SESSION_KEY);
          if (!cancelled) setNotice('登录已失效或账户已被封禁，请重新登录');
        } else if (new Date(stored.expiresAt).getTime() > Date.now()) {
          // Server unreachable, token still valid locally.
          if (!cancelled) setSession({ ...stored, offlineSession: true });
        } else {
          await removeKey(SESSION_KEY);
          if (!cancelled) setNotice('登录已过期，请联网后重新登录');
        }
      } finally {
        if (!cancelled) setInitializing(false);
      }
    })();
    return () => { cancelled = true; };
  }, [setNotice, setSession]);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const api = useMemo(() => {
    if (!session) return null;
    return new ApiClient(session.serverUrl, session.token, handleUnauthorized);
    // The client identity only changes when the server or token changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.serverUrl, session?.token, handleUnauthorized]);

  const refreshSession = useCallback(async () => {
    const current = sessionRef.current;
    if (!current) return;
    try {
      const client = new ApiClient(current.serverUrl, current.token);
      const me = (await client.get('/api/me', 10000)) as { user: UserPublic; features: Record<string, boolean>; announcement: string; maintenance: boolean };
      if (sessionRef.current?.token !== current.token) return;
      const updated: Session = {
        ...current, user: me.user, features: me.features || DEFAULT_FEATURE_FLAGS, announcement: me.announcement || '',
        maintenance: Boolean(me.maintenance), offlineSession: false,
      };
      setSession(updated);
      await setJson(SESSION_KEY, updated);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) handleUnauthorized();
    }
  }, [handleUnauthorized, setSession]);

  // Periodically refresh features/announcement while online.
  useEffect(() => {
    if (!session || !online) return;
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refreshSession(); }, 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [session?.token, session?.serverUrl, online, refreshSession]);

  const signIn = useCallback(async (serverUrlInput: string, username: string, password: string, captchaId: string, captchaAnswer: string): Promise<Session> => {
    const normalized = normalizeServerUrl(serverUrlInput);
    if (!normalized) throw new ApiError('请输入服务器地址', 0, 'invalid_server');
    const res: LoginResponse = await loginRequest(normalized, { username: username.trim(), password, captchaId, captchaAnswer: captchaAnswer.trim() });
    const next: Session = {
      serverUrl: normalized, token: res.token, expiresAt: res.expiresAt, user: res.user,
      features: res.features || DEFAULT_FEATURE_FLAGS, announcement: res.announcement || '', maintenance: Boolean(res.maintenance),
      offlineSession: false,
    };
    await setJson(SESSION_KEY, next);
    await setJson(LAST_SERVER_KEY, normalized);
    setLastServerUrl(normalized);
    setNotice('');
    setSession(next);
    return next;
  }, [setNotice, setSession]);

  const signOut = useCallback(async () => {
    const current = sessionRef.current;
    setSession(null);
    setNotice('');
    await removeKey(SESSION_KEY);
    if (current) await logoutRequest(current.serverUrl, current.token);
  }, [setNotice, setSession]);

  const value: AuthContextValue = {
    session, api, initializing, online, notice, setNotice, lastServerUrl, signIn, signOut, refreshSession, clearNotice,
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/* ------------------------------------------------------------------ */
/* Workspace                                                           */
/* ------------------------------------------------------------------ */

interface WorkspaceContextValue {
  data: WorkspaceData;
  loaded: boolean;
  saving: boolean;
  storageError: string;
  update: (updater: (prev: WorkspaceData) => WorkspaceData) => void;
  replaceData: (next: WorkspaceData) => void;
  addQso: (qso: Qso) => Qso;
  updateQso: (qso: Qso) => Qso;
  deleteQso: (id: string) => void;
  addLogbook: (name: string, description?: string) => Logbook;
  updateLogbook: (id: string, patch: Partial<Pick<Logbook, 'name' | 'description' | 'color'>>) => void;
  deleteLogbook: (id: string) => boolean;
  setProfile: (patch: Partial<StationProfile>) => void;
  setPreference: <K extends keyof WorkspaceData['preferences']>(key: K, value: WorkspaceData['preferences'][K]) => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return ctx;
}

function workspaceStorageKey(session: Session): string {
  return `workspace.v1:${encodeURIComponent(session.serverUrl)}:${session.user.id}`;
}

function hydrateWorkspace(raw: any, session: Session): WorkspaceData {
  const base = createEmptyWorkspaceData({ callsign: session.user.callsign || '', name: session.user.displayName || '' });
  if (!raw || typeof raw !== 'object') return base;
  const logbooks: Logbook[] = Array.isArray(raw.logbooks) && raw.logbooks.length > 0 ? raw.logbooks : base.logbooks;
  const firstLogbook = logbooks[0].id;
  const qsos: Qso[] = Array.isArray(raw.qsos)
    ? raw.qsos.filter((q: any) => q && typeof q === 'object').map((q: any) => ({ ...q, logbookId: q.logbookId || firstLogbook }))
    : [];
  return {
    schemaVersion: 1,
    profile: {
      ...base.profile, ...(raw.profile && typeof raw.profile === 'object' ? raw.profile : {}),
      callsign: raw.profile?.callsign || session.user.callsign || '',
    },
    logbooks,
    qsos,
    awardApplications: raw.awardApplications && typeof raw.awardApplications === 'object' ? raw.awardApplications : {},
    ...(raw.cloud ? { cloud: raw.cloud } : {}),
    ...(raw.cloudSync ? { cloudSync: raw.cloudSync } : {}),
    preferences: raw.preferences && typeof raw.preferences === 'object' ? raw.preferences : {},
    updatedAt: raw.updatedAt || base.updatedAt,
  };
}

export function WorkspaceProvider({ session, children }: { session: Session; children: ReactNode }) {
  const storageKey = useMemo(() => workspaceStorageKey(session), [session.serverUrl, session.user.id]);
  const [data, setData] = useState<WorkspaceData>(() => createEmptyWorkspaceData({ callsign: session.user.callsign || '', name: session.user.displayName || '' }));
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [storageError, setStorageError] = useState('');
  const loadedKeyRef = useRef('');
  const dataRef = useRef(data);
  dataRef.current = data;

  useEffect(() => {
    let cancelled = false;
    loadedKeyRef.current = '';
    setLoaded(false);
    setStorageError('');
    void (async () => {
      const raw = await getJson<any>(storageKey, null).catch(() => null);
      if (cancelled) return;
      const hydrated = hydrateWorkspace(raw, session);
      setData(hydrated);
      dataRef.current = hydrated;
      loadedKeyRef.current = storageKey;
      setLoaded(true);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  useEffect(() => {
    if (!loaded || loadedKeyRef.current !== storageKey) return;
    setSaving(true);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          await setJson(storageKey, data);
          if (loadedKeyRef.current === storageKey) setSaving(false);
          setStorageError('');
        } catch (err: any) {
          setSaving(false);
          setStorageError(err?.message || '本地存储写入失败');
        }
      })();
    }, 380);
    return () => window.clearTimeout(timer);
  }, [data, loaded, storageKey]);

  useEffect(() => {
    const flush = () => {
      if (loadedKeyRef.current === storageKey) void setJson(storageKey, dataRef.current);
    };
    const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [storageKey]);

  const update = useCallback((updater: (prev: WorkspaceData) => WorkspaceData) => {
    setData((prev) => {
      const next = updater(prev);
      return { ...next, schemaVersion: 1, updatedAt: next.updatedAt || isoNow() };
    });
  }, []);

  const replaceData = useCallback((next: WorkspaceData) => {
    setData({ ...next, schemaVersion: 1, updatedAt: isoNow() });
  }, []);

  const addQso = useCallback((input: Qso): Qso => {
    const now = isoNow();
    const qso: Qso = { ...input, id: input.id || newId('qso'), updatedAt: now, createdAt: input.createdAt || now };
    setData((prev) => {
      const logbookId = prev.logbooks.some((lb) => lb.id === qso.logbookId) ? qso.logbookId : prev.logbooks[0]?.id || 'main';
      return { ...prev, qsos: [...prev.qsos, { ...qso, logbookId }], updatedAt: now };
    });
    return qso;
  }, []);

  const updateQso = useCallback((qso: Qso): Qso => {
    const now = isoNow();
    const next = { ...qso, updatedAt: now };
    setData((prev) => ({ ...prev, qsos: prev.qsos.map((q) => (q.id === next.id ? next : q)), updatedAt: now }));
    return next;
  }, []);

  const deleteQso = useCallback((id: string) => {
    setData((prev) => {
      const { [id]: _removed, ...restSync } = prev.cloudSync || {};
      return { ...prev, qsos: prev.qsos.filter((q) => q.id !== id), ...(prev.cloudSync ? { cloudSync: restSync } : {}), updatedAt: isoNow() };
    });
  }, []);

  const addLogbook = useCallback((name: string, description = ''): Logbook => {
    const now = new Date();
    const logbook: Logbook = {
      ...createDefaultLogbook(name.trim() || '新日志', now),
      description,
    };
    logbook.updatedAt = now.toISOString();
    setData((prev) => ({ ...prev, logbooks: [...prev.logbooks, logbook], updatedAt: isoNow() }));
    return logbook;
  }, []);

  const updateLogbook = useCallback((id: string, patch: Partial<Pick<Logbook, 'name' | 'description' | 'color'>>) => {
    setData((prev) => ({
      ...prev,
      logbooks: prev.logbooks.map((lb) => (lb.id === id ? { ...lb, ...patch, updatedAt: isoNow() } : lb)),
      updatedAt: isoNow(),
    }));
  }, []);

  const deleteLogbook = useCallback((id: string): boolean => {
    let ok = false;
    setData((prev) => {
      if (prev.logbooks.length <= 1) return prev;
      const remaining = prev.logbooks.filter((lb) => lb.id !== id);
      if (remaining.length === prev.logbooks.length) return prev;
      ok = true;
      const fallback = remaining[0].id;
      return {
        ...prev,
        logbooks: remaining,
        qsos: prev.qsos.map((q) => (q.logbookId === id ? { ...q, logbookId: fallback, updatedAt: isoNow() } : q)),
        updatedAt: isoNow(),
      };
    });
    return ok;
  }, []);

  const setProfile = useCallback((patch: Partial<StationProfile>) => {
    setData((prev) => ({ ...prev, profile: { ...prev.profile, ...patch }, updatedAt: isoNow() }));
  }, []);

  const setPreference = useCallback(<K extends keyof WorkspaceData['preferences']>(key: K, value: WorkspaceData['preferences'][K]) => {
    setData((prev) => ({ ...prev, preferences: { ...prev.preferences, [key]: value }, updatedAt: isoNow() }));
  }, []);

  const value: WorkspaceContextValue = {
    data, loaded, saving, storageError, update, replaceData, addQso, updateQso, deleteQso,
    addLogbook, updateLogbook, deleteLogbook, setProfile, setPreference,
  };
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

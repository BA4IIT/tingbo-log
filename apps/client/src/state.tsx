import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  createDefaultLogbook, createEmptyWorkspaceData, isoNow, mergeWorkspaceDataForSync, newId, workspaceForServer,
  workspaceSyncContentEquals, type Logbook, type Qso, type StationProfile, type UserPublic, type WorkspaceData,
} from '@tingbo/core';
import {
  ApiClient, ApiError, DEFAULT_FEATURE_FLAGS, DEFAULT_SERVER_URL, errorText, loginRequest, logoutRequest,
  normalizeServerUrl, type LoginResponse, type ServerWorkspace,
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

  // One visit counter increment per app launch / browser reload. This deliberately
  // does not run for the periodic session refresh calls.
  const visitedTokenRef = useRef('');
  useEffect(() => {
    if (!session || !online) return;
    if (visitedTokenRef.current === session.token) return;
    visitedTokenRef.current = session.token;
    const client = api || new ApiClient(session.serverUrl, session.token);
    void client.post('/api/security/visit', {}, 8000).catch(() => { /* visit counters are best-effort */ });
  }, [session?.token, session?.serverUrl, online, api]);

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

  // Periodically refresh features/announcement/role while online, and when returning to the app.
  useEffect(() => {
    if (!session || !online) return;
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refreshSession(); }, 5 * 60 * 1000);
    const onVisible = () => { if (document.visibilityState === 'visible') void refreshSession(); };
    const onFocus = () => { void refreshSession(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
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

export type ServerSyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

export interface ServerSyncState {
  status: ServerSyncStatus;
  error: string;
  lastSyncedAt: string;
  revision: number | null;
}

const IDLE_SERVER_SYNC: ServerSyncState = { status: 'idle', error: '', lastSyncedAt: '', revision: null };

interface WorkspaceCheckpoint {
  revision: number;
  syncedAt: string;
  base: WorkspaceData;
}

interface WorkspaceContextValue {
  data: WorkspaceData;
  loaded: boolean;
  saving: boolean;
  storageError: string;
  serverSync: ServerSyncState;
  syncNow: () => Promise<void>;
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

function workspaceSyncStorageKey(session: Session): string {
  return `workspace.sync.v1:${encodeURIComponent(session.serverUrl)}:${session.user.id}`;
}

function looksLikeEmptyWorkspace(data: WorkspaceData, session: Session): boolean {
  if (data.qsos.length) return false;
  if (Object.keys(data.awardApplications || {}).length) return false;
  if (Object.keys(data.cloudSync || {}).length) return false;
  if (Object.keys(data.preferences || {}).length) return false;
  if (data.logbooks.length !== 1) return false;
  const logbook = data.logbooks[0];
  if (logbook.name !== '主日志' || logbook.description) return false;
  const profile = data.profile;
  if ([profile.grid, profile.qth, profile.cqZone, profile.ituZone, profile.dxcc, profile.state, profile.iota].some((v) => v !== undefined && v !== '')) return false;
  if (profile.callsign && profile.callsign !== (session.user.callsign || '')) return false;
  if (profile.name && profile.name !== (session.user.displayName || session.user.username || '')) return false;
  return true;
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
  const auth = useAuth();
  const storageKey = useMemo(() => workspaceStorageKey(session), [session.serverUrl, session.user.id]);
  const syncStorageKey = useMemo(() => workspaceSyncStorageKey(session), [session.serverUrl, session.user.id]);
  const [data, setData] = useState<WorkspaceData>(() => createEmptyWorkspaceData({ callsign: session.user.callsign || '', name: session.user.displayName || '' }));
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [storageError, setStorageError] = useState('');
  const [serverSync, setServerSync] = useState<ServerSyncState>(IDLE_SERVER_SYNC);
  const loadedKeyRef = useRef('');
  const dataRef = useRef(data);
  dataRef.current = data;
  const loadedRef = useRef(loaded);
  loadedRef.current = loaded;
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const activeKeyRef = useRef(storageKey);
  activeKeyRef.current = storageKey;
  const syncKeyRef = useRef(syncStorageKey);
  syncKeyRef.current = syncStorageKey;
  const apiRef = useRef<ApiClient | null>(auth.api);
  apiRef.current = auth.api;
  const onlineRef = useRef(auth.online);
  onlineRef.current = auth.online;
  const checkpointRef = useRef<WorkspaceCheckpoint | null>(null);
  const syncReadyRef = useRef(false);
  const syncOnceRef = useRef<(pullRequested: boolean) => Promise<void>>(async () => {});
  const runningRef = useRef<Promise<void> | null>(null);
  const queuedRef = useRef(false);
  const queuedPullRef = useRef(false);

  function hydrateServerWorkspace(serverWorkspace: ServerWorkspace, localSource: WorkspaceData): WorkspaceData {
    const serverRaw = { ...(serverWorkspace.data as any), cloud: undefined };
    const hydrated = hydrateWorkspace(serverRaw, sessionRef.current);
    return localSource.cloud ? { ...hydrated, cloud: localSource.cloud } : hydrated;
  }

  function applyLocalData(next: WorkspaceData, key: string): void {
    if (activeKeyRef.current !== key) return;
    dataRef.current = next;
    setData(next);
  }

  async function storeCheckpoint(checkpoint: WorkspaceCheckpoint, key: string): Promise<void> {
    if (activeKeyRef.current !== key) return;
    checkpointRef.current = checkpoint;
    try {
      await setJson(syncKeyRef.current, checkpoint);
    } catch (err) {
      console.warn('[tingbo] 无法保存日志同步位置', err);
    }
  }

  function markSynced(serverWorkspace: ServerWorkspace, key: string): void {
    if (activeKeyRef.current !== key) return;
    setServerSync({
      status: 'synced',
      error: '',
      lastSyncedAt: serverWorkspace.syncedAt,
      revision: serverWorkspace.revision,
    });
  }

  function markSyncing(key: string): void {
    if (activeKeyRef.current !== key) return;
    setServerSync((prev) => ({ ...prev, status: 'syncing', error: '' }));
  }

  function markReady(key: string): void {
    if (activeKeyRef.current === key) syncReadyRef.current = true;
  }

  async function acceptSaved(serverWorkspace: ServerWorkspace, key: string): Promise<void> {
    if (activeKeyRef.current !== key) return;
    const savedData = hydrateWorkspace({ ...(serverWorkspace.data as any), cloud: undefined }, sessionRef.current);
    const base = workspaceForServer(savedData);
    await storeCheckpoint({ revision: serverWorkspace.revision, syncedAt: serverWorkspace.syncedAt, base }, key);
    if (activeKeyRef.current !== key) return;
    markSynced(serverWorkspace, key);
    if (!workspaceSyncContentEquals(dataRef.current, base)) {
      // Local edits arrived while the upload was in flight; let the runner schedule one more round.
      queuedRef.current = true;
    }
  }

  async function adoptServer(
    serverData: WorkspaceData,
    serverWorkspace: ServerWorkspace,
    key: string,
  ): Promise<void> {
    if (activeKeyRef.current !== key) return;
    dataRef.current = serverData;
    setData(serverData);
    await storeCheckpoint({
      revision: serverWorkspace.revision,
      syncedAt: serverWorkspace.syncedAt,
      base: workspaceForServer(serverData),
    }, key);
    markSynced(serverWorkspace, key);
  }

  async function pushSnapshot(
    initialSnapshot: WorkspaceData,
    initialBaseRevision: number | null,
    key: string,
    api: ApiClient,
  ): Promise<void> {
    let snapshot = initialSnapshot;
    let baseRevision = initialBaseRevision;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const saved = await api.putWorkspace(workspaceForServer(snapshot), baseRevision);
        if (activeKeyRef.current !== key) return;
        await acceptSaved(saved, key);
        return;
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 409) throw err;
        // Another device changed the server log while we were uploading. Merge the
        // latest server copy with our current local copy, then retry with its revision.
        const latest = await api.getWorkspace();
        if (activeKeyRef.current !== key) return;
        if (!latest) {
          snapshot = dataRef.current;
          baseRevision = null;
          continue;
        }
        const latestServerData = hydrateServerWorkspace(latest, dataRef.current);
        const merged = mergeWorkspaceDataForSync(checkpointRef.current?.base ?? null, dataRef.current, latestServerData);
        if (workspaceSyncContentEquals(merged, latestServerData)) {
          await adoptServer(latestServerData, latest, key);
          return;
        }
        applyLocalData(merged, key);
        snapshot = merged;
        baseRevision = latest.revision;
      }
    }
    throw new ApiError('服务器日志多次发生冲突，请稍后重试', 409, 'workspace_conflict');
  }

  function markSyncError(err: unknown, key: string): void {
    if (activeKeyRef.current !== key) return;
    let message = errorText(err);
    if (!navigator.onLine) message = '当前离线，日志已保存在本机，联网后会自动同步';
    else if (err instanceof ApiError) {
      if (err.status === 401) message = '登录状态已失效，请重新登录后再同步';
      else if (err.status === 404) message = '当前服务器不支持日志同步，请更新服务端版本';
      else if (err.status === 409) message = '服务器日志发生冲突，稍后会自动重试';
      else if (err.code === 'network_error' || err.code === 'timeout') message = '无法连接服务器，日志已保存在本机，联网后会自动同步';
      else if (err.status === 413) message = '日志数据体积超过服务器限制，请先导出备份并清理设备上的历史数据';
    }
    setServerSync((prev) => ({ ...prev, status: 'error', error: message }));
  }

  async function syncOnce(pullRequested: boolean): Promise<void> {
    const key = storageKey;
    const api = apiRef.current;
    if (!api || !loadedRef.current || loadedKeyRef.current !== key) return;
    if (!onlineRef.current) {
      if (activeKeyRef.current === key) {
        setServerSync((prev) => ({ ...prev, status: 'error', error: '当前离线，日志已保存在本机，联网后会自动同步' }));
      }
      return;
    }

    try {
      if (!syncReadyRef.current || !checkpointRef.current) {
        markSyncing(key);
        const server = await api.getWorkspace();
        if (activeKeyRef.current !== key) return;
        if (!server) {
          // No server copy yet: create it from the local log (first run for this account).
          await pushSnapshot(dataRef.current, null, key, api);
          markReady(key);
          return;
        }

        const local = dataRef.current;
        const serverData = hydrateServerWorkspace(server, local);
        const checkpoint = checkpointRef.current;

        if (checkpoint && server.revision === checkpoint.revision) {
          if (workspaceSyncContentEquals(local, checkpoint.base)) {
            markReady(key);
            markSynced(server, key);
          } else {
            await pushSnapshot(local, checkpoint.revision, key, api);
            markReady(key);
          }
          return;
        }

        if (checkpoint && workspaceSyncContentEquals(local, checkpoint.base)) {
          await adoptServer(serverData, server, key);
          markReady(key);
          return;
        }

        if (!checkpoint && looksLikeEmptyWorkspace(local, sessionRef.current)) {
          await adoptServer(serverData, server, key);
          markReady(key);
          return;
        }

        const merged = mergeWorkspaceDataForSync(checkpoint?.base ?? null, local, serverData);
        if (workspaceSyncContentEquals(merged, serverData)) {
          await adoptServer(serverData, server, key);
          markReady(key);
          return;
        }
        applyLocalData(merged, key);
        await pushSnapshot(merged, server.revision, key, api);
        markReady(key);
        return;
      }

      const checkpoint = checkpointRef.current;
      const local = dataRef.current;
      const dirty = !workspaceSyncContentEquals(local, checkpoint.base);

      if (pullRequested) {
        markSyncing(key);
        const server = await api.getWorkspace();
        if (activeKeyRef.current !== key) return;
        // Re-read local state after the request: edits may have been made while
        // the (potentially large) workspace was downloading.
        const currentLocal = dataRef.current;
        const currentDirty = !workspaceSyncContentEquals(currentLocal, checkpoint.base);
        if (!server) {
          // The server row disappeared (e.g. DB restore); recreate it from local.
          await pushSnapshot(currentLocal, null, key, api);
          return;
        }
        const serverData = hydrateServerWorkspace(server, currentLocal);
        if (server.revision === checkpoint.revision) {
          if (currentDirty) await pushSnapshot(currentLocal, checkpoint.revision, key, api);
          else markSynced(server, key);
          return;
        }
        if (!currentDirty) {
          await adoptServer(serverData, server, key);
          return;
        }
        const merged = mergeWorkspaceDataForSync(checkpoint.base, currentLocal, serverData);
        if (workspaceSyncContentEquals(merged, serverData)) {
          await adoptServer(serverData, server, key);
          return;
        }
        applyLocalData(merged, key);
        await pushSnapshot(merged, server.revision, key, api);
        return;
      }

      if (dirty) {
        markSyncing(key);
        await pushSnapshot(local, checkpoint.revision, key, api);
      }
    } catch (err) {
      markSyncError(err, key);
    }
  }
  syncOnceRef.current = syncOnce;

  const scheduleSync = useCallback((pull = false): Promise<void> => {
    if (pull) queuedPullRef.current = true;
    queuedRef.current = true;
    if (runningRef.current) return runningRef.current;
    const run = (async () => {
      try {
        while (queuedRef.current) {
          queuedRef.current = false;
          const wantPull = queuedPullRef.current;
          queuedPullRef.current = false;
          await syncOnceRef.current(wantPull);
        }
      } finally {
        runningRef.current = null;
        if (queuedRef.current || queuedPullRef.current) {
          void scheduleSync(queuedPullRef.current);
        }
      }
    })();
    runningRef.current = run;
    return run;
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadedKeyRef.current = '';
    setLoaded(false);
    setStorageError('');
    syncReadyRef.current = false;
    checkpointRef.current = null;
    setServerSync(IDLE_SERVER_SYNC);
    void (async () => {
      const [raw, syncRaw] = await Promise.all([
        getJson<any>(storageKey, null).catch(() => null),
        getJson<any>(syncStorageKey, null).catch(() => null),
      ]);
      if (cancelled) return;
      const hydrated = hydrateWorkspace(raw, session);
      let checkpoint: WorkspaceCheckpoint | null = null;
      if (syncRaw && typeof syncRaw === 'object' && Array.isArray(syncRaw.base?.qsos) && Number.isInteger(syncRaw.revision)) {
        const base = hydrateWorkspace(syncRaw.base, session);
        checkpoint = {
          revision: Number(syncRaw.revision),
          syncedAt: String(syncRaw.syncedAt || ''),
          base: workspaceForServer(base),
        };
      }
      checkpointRef.current = checkpoint;
      if (checkpoint) {
        setServerSync({ status: 'idle', error: '', lastSyncedAt: checkpoint.syncedAt, revision: checkpoint.revision });
      }
      setData(hydrated);
      dataRef.current = hydrated;
      loadedKeyRef.current = storageKey;
      setLoaded(true);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey, syncStorageKey]);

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

  // Pull from the server on login/load and whenever connectivity comes back.
  useEffect(() => {
    if (!loaded || loadedKeyRef.current !== storageKey) return;
    if (!auth.api || !auth.online) return;
    void scheduleSync(true);
  }, [loaded, storageKey, auth.api, auth.online, scheduleSync]);

  // Push local edits (debounced). Initial reconciliation (if still pending) takes
  // precedence inside syncOnce, so early edits cannot overwrite a newer server copy.
  useEffect(() => {
    if (!loaded || loadedKeyRef.current !== storageKey) return;
    const timer = window.setTimeout(() => { void scheduleSync(false); }, 1200);
    return () => window.clearTimeout(timer);
  }, [data, loaded, storageKey, scheduleSync]);

  // Check for changes from other devices while the app stays open, and pull when
  // the tab/app becomes visible again.
  useEffect(() => {
    if (!loaded || loadedKeyRef.current !== storageKey) return;
    const poll = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) void scheduleSync(true);
    };
    const interval = window.setInterval(poll, 60_000);
    window.addEventListener('focus', poll);
    document.addEventListener('visibilitychange', poll);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', poll);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [loaded, storageKey, scheduleSync]);

  const syncNow = useCallback(() => scheduleSync(true), [scheduleSync]);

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
    data, loaded, saving, storageError, serverSync, syncNow, update, replaceData, addQso, updateQso, deleteQso,
    addLogbook, updateLogbook, deleteLogbook, setProfile, setPreference,
  };
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

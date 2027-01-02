import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  APP_VERSION, compareVersions, utcDate, utcTime, type AppVersionInfo, type Qso,
} from '@tingbo/core';
import {
  AlertTriangle, Bell, BookOpen, Cloud, Download, Info, LayoutDashboard, Link2, LogOut, MessagesSquare, Radio, RadioTower, RefreshCw, Settings,
  ShieldCheck, Trophy, Wifi, WifiOff, X,
} from 'lucide-react';
import { AuthProvider, WorkspaceProvider, useAuth, useWorkspace } from './state';
import { DEFAULT_FEATURE_FLAGS, errorText, featureEnabled, fetchLatestVersion, type SystemMessage } from './api';
import { PAGE_LABELS, type PageKey } from './nav';
import { BrandMark, Spinner, ToastHost, notify, useNow } from './ui';
import { currentUpdatePlatform, openExternalUrl } from './platform';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { LogPage } from './pages/LogPage';
import { AwardsPage } from './pages/AwardsPage';
import { QslPage } from './pages/QslPage';
import { ChatPage } from './pages/ChatPage';
import { CloudPage } from './pages/CloudPage';
import { SettingsPage } from './pages/SettingsPage';
import { ModesPage } from './pages/ModesPage';
import { QsoFormModal } from './pages/QsoForm';
import { NetRollCallPage } from './pages/NetRollCallPage';
import { SystemMessagesPage } from './pages/SystemMessagesPage';
import { ForumPage } from './pages/ForumPage';
import { NetShowcasePage } from './pages/NetShowcasePage';

const NAV_ITEMS: Array<{ key: PageKey; icon: any; feature?: 'awards' | 'qsl' | 'chat' | 'forum' | 'cloudSync'; relayOnly?: boolean }> = [
  { key: 'dashboard', icon: LayoutDashboard },
  { key: 'net', icon: RadioTower, relayOnly: true },
  { key: 'netShowcase', icon: Link2, relayOnly: true },
  { key: 'log', icon: BookOpen },
  { key: 'awards', icon: Trophy, feature: 'awards' },
  { key: 'qsl', icon: ShieldCheck, feature: 'qsl' },
  { key: 'modes', icon: Radio },
  { key: 'chat', icon: MessagesSquare, feature: 'chat' },
  { key: 'forum', icon: MessagesSquare, feature: 'forum' },
  { key: 'messages', icon: Bell },
  { key: 'cloud', icon: Cloud, feature: 'cloudSync' },
  { key: 'settings', icon: Settings },
];

function BootSplash({ label = '正在启动听波日志…' }: { label?: string }) {
  return (
    <div className="boot-splash">
      <div className="boot-logo"><BrandMark size={34} /></div>
      <div className="boot-title">听波日志</div>
      <div className="boot-sub">TINGBOLOG · AMATEUR RADIO LOG</div>
      <Spinner label={label} />
    </div>
  );
}

function AppShell() {
  const auth = useAuth();
  const { session } = auth;
  const { data, saving, storageError, serverSync, syncNow } = useWorkspace();
  const now = useNow(1000);
  const [page, setPage] = useState<PageKey>('dashboard');
  const [logQuery, setLogQuery] = useState('');
  const [editor, setEditor] = useState<{ qso: Qso | null; defaultLogbookId?: string; key: number } | null>(null);
  const [latest, setLatest] = useState<AppVersionInfo | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [systemMessages, setSystemMessages] = useState<SystemMessage[]>([]);
  const [systemUnread, setSystemUnread] = useState(0);
  const [systemLoading, setSystemLoading] = useState(false);
  const [systemError, setSystemError] = useState('');

  const features = session?.features || DEFAULT_FEATURE_FLAGS;
  const role = session?.user.role || 'member';
  const navItems = useMemo(() => NAV_ITEMS.filter((item) => {
    if (item.relayOnly && role !== 'relay') return false;
    if (item.feature) return featureEnabled(features, item.feature);
    if (item.key === 'modes') return featureEnabled(features, 'ft8') || featureEnabled(features, 'cw') || featureEnabled(features, 'sstv');
    return true;
  }), [features, role]);
  const pageAllowed = navItems.some((n) => n.key === page);
  useEffect(() => {
    if (!pageAllowed) setPage('dashboard');
  }, [pageAllowed]);

  const loadSystemMessages = useCallback(async (silent = true) => {
    if (!auth.api || !auth.online) return;
    if (!silent) setSystemLoading(true);
    try {
      const res = await auth.api.get<{ messages: SystemMessage[]; unread: number }>('/api/system-messages?limit=100', 30000);
      setSystemMessages(res.messages || []);
      setSystemUnread(Number(res.unread || 0));
      setSystemError('');
    } catch (err) {
      if (!silent) setSystemError(errorText(err));
    } finally {
      if (!silent) setSystemLoading(false);
    }
  }, [auth.api, auth.online]);

  useEffect(() => {
    if (!auth.api || !auth.online || !session) return;
    void loadSystemMessages(true);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadSystemMessages(true);
    }, 60000);
    const onFocus = () => { if (document.visibilityState === 'visible') void loadSystemMessages(true); };
    window.addEventListener('focus', onFocus);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, [auth.api, auth.online, session?.user.id, loadSystemMessages]);

  useEffect(() => {
    if (page === 'messages' && auth.online) void loadSystemMessages(false);
  }, [page, auth.online, loadSystemMessages]);

  // Check for client updates from the configured server.
  useEffect(() => {
    if (!session || !auth.online) return;
    const platform = currentUpdatePlatform();
    if (!platform) return;
    let cancelled = false;
    fetchLatestVersion(session.serverUrl, platform)
      .then((info) => { if (!cancelled) setLatest(info); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [session?.serverUrl, auth.online]);

  const navigate = (next: PageKey) => {
    if (next === 'log') setLogQuery('');
    setPage(next);
  };
  const searchCallInLog = (call: string) => {
    setLogQuery(call);
    setPage('log');
  };
  const openNewQso = (defaultLogbookId?: string) => setEditor({ qso: null, defaultLogbookId, key: Date.now() });
  const openEditQso = (qso: Qso) => setEditor({ qso, key: Date.now() });

  const updateAvailable = Boolean(latest && compareVersions(latest.version, APP_VERSION) > 0);
  const displayName = data.profile.name || session?.user.displayName || session?.user.username || '火腿';
  const initial = (displayName || '听').trim().slice(0, 1).toUpperCase();
  const utcText = `${utcDate(now)} ${utcTime(now).slice(0, 2)}:${utcTime(now).slice(2, 4)}:${utcTime(now).slice(4, 6)} UTC`;
  const offline = !auth.online || Boolean(session?.offlineSession);

  const renderPage = () => {
    switch (page) {
      case 'dashboard':
        return <DashboardPage onNavigate={navigate} onNewQso={() => openNewQso()} onSearchCall={searchCallInLog} />;
      case 'net':
        return <NetRollCallPage />;
      case 'netShowcase':
        return <NetShowcasePage />;
      case 'log':
        return <LogPage onNewQso={openNewQso} onEditQso={openEditQso} initialQuery={logQuery} adifEnabled={featureEnabled(features, 'adif')} />;
      case 'awards':
        return <AwardsPage />;
      case 'qsl':
        return <QslPage />;
      case 'modes':
        return <ModesPage onOpenSettings={() => navigate('settings')} />;
      case 'chat':
        return <ChatPage />;
      case 'forum':
        return <ForumPage />;
      case 'messages':
        return (
          <SystemMessagesPage
            messages={systemMessages}
            unread={systemUnread}
            loading={systemLoading}
            error={systemError}
            onRefresh={() => loadSystemMessages(false)}
          />
        );
      case 'cloud':
        return <CloudPage />;
      case 'settings':
        return <SettingsPage />;
      default:
        return null;
    }
  };

  return (
    <div className="app-shell">
      <aside className="app-side">
        <div className="side-brand-row">
          <button className="side-brand" onClick={() => navigate('dashboard')} title="听波日志 · 概览">
            <div className="logo-tile"><BrandMark size={23} /></div>
            <div className="brand-text"><strong>听波日志</strong><small>TINGBOLOG</small></div>
          </button>
          <div className="side-utc mono" title="当前 UTC 时间">{utcText.slice(5, 16)}<span>UTC</span></div>
        </div>
        <nav className="app-nav" aria-label="主导航">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button key={item.key} className={`app-nav-item ${page === item.key ? 'active' : ''}`} onClick={() => navigate(item.key)}>
                <Icon size={17} /><span>{PAGE_LABELS[item.key]}</span>
                {item.key === 'log' && data.qsos.length > 0 && <em className="nav-count">{data.qsos.length}</em>}
                {item.key === 'messages' && systemUnread > 0 && <em className="nav-count unread">{systemUnread}</em>}
              </button>
            );
          })}
        </nav>
        <div className="side-foot">
          <button className="side-profile" onClick={() => navigate('settings')} title="账户与站台设置">
            <div className="avatar">{initial}</div>
            <div className="side-profile-text">
              <strong>{displayName}</strong>
              <small>{data.profile.callsign || '未设置本站呼号'}</small>
            </div>
            <Settings size={15} className="faint" />
          </button>
          <div className="side-status-row">
            <span className={`side-status ${offline ? 'offline' : 'online'}`}>{offline ? <WifiOff size={12} /> : <Wifi size={12} />}{offline ? '离线可用' : '在线'}</span>
            <span
              className={`side-save ${saving || serverSync.status === 'syncing' ? 'saving' : ''} ${serverSync.status === 'error' ? 'error' : ''}`}
              title={serverSync.status === 'error' ? serverSync.error : undefined}
            >
              {saving ? '正在保存本机…'
                : storageError ? '本机保存失败'
                  : serverSync.status === 'syncing' ? '正在同步服务器…'
                    : serverSync.status === 'error' ? '本机已存 · 服务器未同步'
                      : serverSync.status === 'synced' ? '本机 + 服务器已同步'
                        : '已保存到本机'}
            </span>
            <button className="icon-btn sm" title="退出登录" onClick={() => void auth.signOut()}><LogOut size={14} /></button>
          </div>
        </div>
      </aside>

      <main className="app-main">
        {session?.maintenance && <div className="app-banner red"><AlertTriangle size={16} /><span>系统维护中：新用户登录暂时不可用；你当前已登录，可继续使用已缓存的功能。</span></div>}
        {updateAvailable && latest && !(updateDismissed && !latest.forceUpdate) && (
          <div className={`app-banner update ${latest.forceUpdate ? 'force' : ''}`}>
            <Download size={16} />
            <div className="banner-text"><strong>{latest.forceUpdate ? '重要更新' : '发现新版本'} v{latest.version}（当前 v{APP_VERSION}）</strong>{latest.releaseNotes && <span>{latest.releaseNotes.slice(0, 220)}</span>}</div>
            {latest.downloadUrl ? <button className="btn sm primary" onClick={() => void openExternalUrl(latest.downloadUrl!)}><Download size={13} />下载更新</button> : <span className="faint small">管理员尚未提供下载地址</span>}
            {!latest.forceUpdate && <button className="icon-btn sm" title="暂不更新" onClick={() => setUpdateDismissed(true)}><X size={14} /></button>}
          </div>
        )}
        {session?.announcement && <div className="app-banner info"><Info size={16} /><div className="banner-text"><strong>公告</strong><span>{session.announcement}</span></div></div>}
        {systemUnread > 0 && page !== 'messages' && (
          <div className="app-banner info">
            <Bell size={16} />
            <div className="banner-text"><strong>系统消息</strong><span>你有 {systemUnread} 条未读系统消息。</span></div>
            <button className="btn sm" onClick={() => navigate('messages')}>查看</button>
          </div>
        )}
        {storageError && <div className="app-banner red"><AlertTriangle size={16} /><span>本地保存出现问题：{storageError}。请导出备份并检查浏览器/设备存储空间。</span></div>}
        {serverSync.status === 'error' && (
          <div className="app-banner red">
            <AlertTriangle size={16} />
            <span>服务器日志同步未完成：{serverSync.error}</span>
            <button className="btn sm" onClick={() => void syncNow()}><RefreshCw size={13} />立即重试</button>
          </div>
        )}
        <div className="page-container" key={page}>{renderPage()}</div>
      </main>

      {editor && (
        <QsoFormModal key={editor.key} qso={editor.qso} defaultLogbookId={editor.defaultLogbookId} onClose={() => setEditor(null)} />
      )}
    </div>
  );
}

function WorkspaceGate() {
  const { loaded } = useWorkspace();
  if (!loaded) return <BootSplash label="正在读取日志…" />;
  return <AppShell />;
}

function Root() {
  const auth = useAuth();
  if (auth.initializing) return <BootSplash label="正在验证登录状态…" />;
  if (!auth.session) return <LoginPage />;
  return (
    <WorkspaceProvider session={auth.session}>
      <WorkspaceGate />
    </WorkspaceProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ToastHost />
      <Root />
    </AuthProvider>
  );
}

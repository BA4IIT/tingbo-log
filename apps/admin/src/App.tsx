import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Activity, AlertTriangle, Ban, Bell, Check, CheckCircle2, Clock, Copy, Download, ExternalLink, FileText, Globe,
  KeyRound, LayoutDashboard, Link2, Lock, LogOut, MessagesSquare, Pencil, Plus, Radio, RadioTower, RefreshCw, Rocket, Save,
  Search, Send, Settings, ShieldCheck, SlidersHorizontal, Trash2, Upload, UserPlus, Users, Wifi, X,
} from 'lucide-react';
import {
  api, copyText, errMessage, fetchCaptcha, formatSize, formatTime, getToken, randomPassword, setToken, toast, type ToastKind,
} from './api';
import { NetMonitorPage } from './pages/NetMonitorPage';
import { SystemMessagesPage } from './pages/SystemMessagesPage';
import { SecurityCenterPage } from './pages/SecurityCenterPage';
import { NetShowcaseAdminPage } from './pages/NetShowcaseAdminPage';

type AdminRole = 'super' | 'admin';
interface AdminInfo { id: string; username: string; role?: AdminRole; displayName?: string; }

type PageKey = 'overview' | 'users' | 'security' | 'net' | 'netShowcase' | 'messages' | 'versions' | 'features' | 'chat' | 'audit' | 'settings';

type AdminNavItem = { key: PageKey; label: string; title: string; subtitle: string; icon: any; roles: AdminRole[] };

const NAV: AdminNavItem[] = [
  { key: 'overview', label: '概览', title: '运行概览', subtitle: '账户、对话、版本与系统状态一览', icon: LayoutDashboard, roles: ['super'] },
  { key: 'users', label: '账户管理', title: '账户管理', subtitle: '新增账户、设置账号标签、封禁/解封、重置密码；账户 ID 用于添加好友', icon: Users, roles: ['super', 'admin'] },
  { key: 'security', label: '安全管理', title: '安全管理', subtitle: '登录安全、关键词、封号申诉、注册申请与小黑屋', icon: ShieldCheck, roles: ['super', 'admin'] },
  { key: 'net', label: '台网点名', title: '台网点名监控', subtitle: '查看中继台专用账户的点名场次和登记情况', icon: RadioTower, roles: ['super', 'admin'] },
  { key: 'netShowcase', label: '台网展示', title: '台网展示', subtitle: '查看公开台网展示、证书模板和通联证书申请', icon: Link2, roles: ['super', 'admin'] },
  { key: 'messages', label: '系统消息', title: '系统消息', subtitle: '向全体成员或指定成员发送系统通知', icon: Bell, roles: ['super', 'admin'] },
  { key: 'versions', label: '版本发布', title: '版本发布', subtitle: '发布 Android / iOS / 桌面端版本，客户端会自动检查最新版本', icon: Rocket, roles: ['super'] },
  { key: 'features', label: '功能管理', title: '功能管理', subtitle: '控制客户端模块开关、维护模式与全站公告', icon: SlidersHorizontal, roles: ['super'] },
  { key: 'chat', label: '聊天审计', title: '聊天审计', subtitle: '仅超级管理员可见：查看用户之间的聊天记录（内容留存在服务器）', icon: MessagesSquare, roles: ['super'] },
  { key: 'audit', label: '操作日志', title: '操作日志', subtitle: '管理员与用户的关键操作审计记录', icon: FileText, roles: ['super'] },
  { key: 'settings', label: '系统设置', title: '系统设置', subtitle: '管理员密码与部署信息', icon: Settings, roles: ['super'] },
];

const ROLE_LABELS: Record<string, string> = {
  super: '超级管理员', admin: '普通管理员', relay: '中继台专用账户', member: '普通成员',
};

function defaultPageFor(role: AdminRole | undefined): PageKey {
  return role === 'admin' ? 'users' : 'overview';
}

function attachmentSummary(attachment: any): string {
  if (!attachment) return '';
  if (attachment.kind === 'sticker') return `[表情] ${attachment.label || attachment.stickerId || ''}`;
  if (attachment.kind === 'image') return `[图片] ${attachment.name || ''}`;
  if (attachment.kind === 'file') return `[文件] ${attachment.name || ''}`;
  return '[附件]';
}

const PLATFORM_LABELS: Record<string, string> = {
  android: 'Android', ios: 'iOS', windows: 'Windows', macos: 'macOS', linux: 'Linux',
};
const PLATFORM_OPTIONS = ['android', 'ios', 'windows', 'macos', 'linux'];

const ACTION_LABELS: Record<string, string> = {
  'admin.login': '管理员登录',
  'admin.password.change': '修改管理员密码',
  'admin.user.create': '新增账户',
  'admin.user.update': '修改账户',
  'admin.version.create': '创建版本',
  'admin.version.update': '更新版本',
  'admin.version.delete': '删除版本',
  'admin.settings.update': '更新功能设置',
  'admin.settings': '更新功能设置',
  'admin.system_message.send': '发送系统消息',
  'user.net_session.create': '新建点名场次',
  'user.net_session.complete': '完成点名场次',
  'user.password.change': '用户修改密码',
  'integration.configure': '配置平台集成',
  'integration.delete': '删除平台集成',
  'user.ban_appeal.submit': '提交封号申诉',
  'admin.appeal.approve': '通过封号申诉',
  'admin.appeal.reject': '拒绝封号申诉',
  'admin.registration.approve': '通过注册申请',
  'admin.registration.reject': '拒绝注册申请',
  'admin.keyword.create': '新增安全关键词',
  'admin.keyword.update': '修改安全关键词',
  'admin.keyword.delete': '删除安全关键词',
  'admin.security_event.update': '处理安全事件',
  'user.net_showcase.publish': '发布台网展示',
  'user.net_showcase.update': '更新台网展示',
  'user.certificate_template.upload': '上传证书模板',
  'user.certificate_template.delete': '删除证书模板',
  'admin.certificate_template.upload': '上传全局证书模板',
  'admin.certificate_template.delete': '删除证书模板',
  'admin.net_showcase.update': '更新台网展示',
  'certificate.issue': '签发通联证书',
  'user.forum.thread.create': '发布论坛帖子',
  'user.forum.reply.create': '发表论坛回复',
  'user.forum.thread.delete': '删除论坛帖子',
  'user.forum.reply.delete': '删除论坛回复',
  'security.auto_ban.login': 'IP 异常自动封号',
  'security.auto_ban.bot_rate': '机器人高频请求自动封号',
  'security.auto_ban.keyword': '命中封号关键词自动封号',
  'admin.forum.thread.delete': '管理员删除论坛帖子',
  'admin.forum.reply.delete': '管理员删除论坛回复',
};

const FEATURE_META: Array<{ key: string; label: string; desc: string }> = [
  { key: 'ft8', label: 'FT8 / FT4 数字模式', desc: '控制客户端内置的 FT8/FT4 编解码、时隙与自动应答界面' },
  { key: 'cw', label: 'CW 莫尔斯电码', desc: '控制电码练习、侧音与音频实时解码' },
  { key: 'sstv', label: 'SSTV 慢扫描电视', desc: '控制图片编码发射与音频解码接收（Martin / Scottie / Robot）' },
  { key: 'chat', label: '好友与聊天', desc: '关闭后客户端隐藏好友与聊天入口（聊天审计仍保留历史记录）' },
  { key: 'forum', label: '火腿论坛', desc: '控制论坛入口和发帖功能；服务器端的关键词检测仍会在聊天和论坛中生效' },
  { key: 'qsl', label: 'QSL 确认与平台集成', desc: '控制 QSL 中心以及 LoTW / eQSL / QRZ / Club Log 配置入口' },
  { key: 'awards', label: '奖项追踪', desc: '控制 DXCC、WAS、WAZ、WPX、VUCC、IOTA 奖项进度页面' },
  { key: 'cloudSync', label: '云端同步', desc: '控制 Wavelog / Cloudlog 同步与 CSV/JSON 备份入口' },
  { key: 'adif', label: 'ADIF 导入导出', desc: '控制 ADIF 文件导入导出入口（仍建议保持开启）' },
];

/* ------------------------------------------------------------------ */
/* Reusable UI                                                         */
/* ------------------------------------------------------------------ */

function BrandMark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <path d="M8 27c4-9 9-9 13 0s9 9 13 0 8-8 10-3" stroke="#04202a" strokeWidth="4" strokeLinecap="round" />
      <circle cx="9" cy="14" r="3" fill="#04202a" />
      <path d="M17 12c2-4 5-6 9-6" stroke="#04202a" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

function Spinner({ label = '加载中…' }: { label?: string }) {
  return <div className="loading-line"><span className="spinner" />{label}</div>;
}

function Modal({ title, subtitle, onClose, children, footer, wide = false }: {
  title: string; subtitle?: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <div><h3>{title}</h3>{subtitle && <p>{subtitle}</p>}</div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭"><X size={17} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

function FakeQr({ image, onRefresh }: { image: string; onRefresh: () => void }) {
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <img className="captcha-img" src={image} alt="验证码" title="点击刷新验证码" onClick={onRefresh} />
        <div style={{ display: 'grid', gap: 6 }}>
          <button type="button" className="icon-btn" onClick={onRefresh} title="刷新验证码"><RefreshCw size={16} /></button>
          <span className="faint small">点击刷新</span>
        </div>
      </div>
    </div>
  );
}

function ToastHost() {
  const [items, setItems] = useState<Array<{ id: number; message: string; kind: ToastKind }>>([]);
  useEffect(() => {
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      const id = Date.now() + Math.random();
      setItems((prev) => [...prev.slice(-3), { id, message: String(detail.message || ''), kind: (detail.kind || 'info') as ToastKind }]);
      window.setTimeout(() => setItems((prev) => prev.filter((x) => x.id !== id)), 4200);
    };
    window.addEventListener('tb-admin-toast', onToast);
    return () => window.removeEventListener('tb-admin-toast', onToast);
  }, []);
  return (
    <div className="toast-wrap">
      {items.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.kind === 'ok' ? <CheckCircle2 size={16} color="#75e0a7" /> : t.kind === 'err' ? <AlertTriangle size={16} color="#ff7d7d" /> : <Activity size={16} color="#62aaf5" />}
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  );
}

function LoginPage({ onLogin }: { onLogin: (admin: AdminInfo) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [captchaAnswer, setCaptchaAnswer] = useState('');
  const [captchaId, setCaptchaId] = useState('');
  const [captchaImage, setCaptchaImage] = useState('');
  const [captchaError, setCaptchaError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const loadCaptcha = useCallback(async () => {
    setCaptchaError('');
    try {
      const c = await fetchCaptcha();
      setCaptchaId(c.captchaId);
      setCaptchaImage(c.image);
      setCaptchaAnswer('');
    } catch (err) {
      setCaptchaId('');
      setCaptchaError(errMessage(err));
    }
  }, []);

  useEffect(() => { void loadCaptcha(); }, [loadCaptcha]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password) { setError('请输入管理员账户和密码'); return; }
    if (!captchaId || !captchaAnswer.trim()) { setError('请输入验证码'); return; }
    setBusy(true);
    try {
      const res = await api('/api/admin/auth/login', {
        method: 'POST', noAuthRedirect: true,
        body: { username: username.trim(), password, captchaId, captchaAnswer: captchaAnswer.trim() },
      });
      setToken(res.token);
      toast('登录成功', 'ok');
      onLogin(res.admin);
    } catch (err) {
      setError(errMessage(err));
      await loadCaptcha();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <section className="login-art">
        <div className="login-brand"><div className="logo-tile"><BrandMark /></div>听波日志 · TINGBOLOG</div>
        <div>
          <h1>管理每一次<span>电波相遇</span>。</h1>
          <p style={{ marginTop: 16 }}>听波日志管理后台：注册审核、安全管理、台网点名与展示、版本发布、功能开关与聊天审计，都在这里完成。</p>
        </div>
        <div className="art-points">
          <div className="art-point"><b>01</b><span>账户可通过注册申请审核开通，也可由后台直接新增；每个账户分配唯一数字 ID，用于添加好友。</span></div>
          <div className="art-point"><b>02</b><span>安全管理支持登录 IP、访问次数、VPN / IP 跳动 / 机器人检测、关键词、申诉和小黑屋。</span></div>
          <div className="art-point"><b>03</b><span>版本发布支持 APK / IPA / Windows / macOS / Linux 安装包和外部下载链接；台网展示与证书由中继账户和证书模板协同管理。</span></div>
          <div className="art-point"><b>04</b><span>用户之间的聊天在服务器留存，可在“聊天审计”中查看；论坛和聊天均会进行关键词检测。</span></div>
        </div>
        <div className="faint small">© 2026 TingboLog Contributors · GPL-3.0-or-later 开源软件</div>
      </section>
      <section className="login-panel">
        <form className="login-card" onSubmit={submit}>
          <h2>管理员登录</h2>
          <p className="sub">请输入服务器生成的超级管理员账户，或已被设为“普通管理员”的账户密码。</p>
          {error && <div className="form-error">{error}</div>}
          <div className="field">
            <label htmlFor="admin-user">管理员账户</label>
            <input id="admin-user" className="input" autoComplete="username" placeholder="例如 tbadmin_4821" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus />
          </div>
          <div className="field">
            <label htmlFor="admin-pass">密码</label>
            <div style={{ position: 'relative' }}>
              <input id="admin-pass" className="input" type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="管理员密码" value={password} onChange={(e) => setPassword(e.target.value)} style={{ paddingRight: 44 }} />
              <button type="button" className="icon-btn" onClick={() => setShowPassword((v) => !v)} style={{ position: 'absolute', right: 5, top: 4 }} aria-label="显示或隐藏密码"><Lock size={15} /></button>
            </div>
          </div>
          <div className="field">
            <label htmlFor="admin-captcha">图形验证码</label>
            {captchaImage ? (
              <div className="captcha-row">
                <input id="admin-captcha" className="input" placeholder="输入图中字符（不区分大小写）" autoComplete="off" value={captchaAnswer} onChange={(e) => setCaptchaAnswer(e.target.value)} maxLength={8} />
                <FakeQr image={captchaImage} onRefresh={() => void loadCaptcha()} />
              </div>
            ) : (
              <div className="form-error">{captchaError || '正在加载验证码…'} <button type="button" className="btn small" onClick={() => void loadCaptcha()}>重试</button></div>
            )}
          </div>
          <button type="submit" className="btn primary" disabled={busy} style={{ width: '100%', padding: '12px 16px', marginTop: 6 }}>
            {busy ? '正在验证…' : '登录管理后台'}
          </button>
          <div className="login-foot">
            初始管理员账户与随机密码保存在服务器 <span className="mono">data/INITIAL_ADMIN.txt</span>，并在首次启动时打印到服务日志。请在首次登录后立即修改密码，并删除该文件。
          </div>
        </form>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Overview                                                            */
/* ------------------------------------------------------------------ */

function OverviewPage({ admin, onNavigate }: { admin: AdminInfo; onNavigate: (p: PageKey) => void }) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError('');
    try {
      const res = await api('/api/admin/overview');
      setData(res);
    } catch (err) { setError(errMessage(err)); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const stats = data ? [
    { label: '账户总数', value: data.counts.users, icon: Users, sub: `在线 ${data.counts.onlineUsers} 人`, cls: '' },
    { label: '正常账户', value: data.counts.activeUsers, icon: CheckCircle2, sub: `好友关系 ${data.counts.friendships} 对`, cls: 'good' },
    { label: '已封禁', value: data.counts.bannedUsers, icon: Ban, sub: '封禁会立即吊销会话', cls: data.counts.bannedUsers ? 'danger' : '' },
    { label: '聊天消息', value: data.counts.messages, icon: MessagesSquare, sub: `对话 ${data.counts.conversations} 组`, cls: '' },
    { label: '待处理好友请求', value: data.counts.pendingFriendRequests, icon: UserPlus, sub: '由用户自行接受/拒绝', cls: data.counts.pendingFriendRequests ? 'warn' : '' },
    { label: '进行中台网点名', value: data.counts.activeNetSessions, icon: RadioTower, sub: '管理员可在后台查看登记', cls: data.counts.activeNetSessions ? 'warn' : '' },
    { label: '系统消息', value: data.counts.systemMessages, icon: Bell, sub: '已发送消息条数', cls: '' },
    { label: '安全警报', value: data.counts.openSecurityEvents, icon: ShieldCheck, sub: `待审核申诉 ${data.counts.pendingAppeals} · 待审核注册 ${data.counts.pendingRegistrations}`, cls: data.counts.openSecurityEvents ? 'warn' : '' },
    { label: '台网展示', value: data.counts.activeShowcases, icon: RadioTower, sub: `证书申请 ${data.counts.certificateRequests} 份`, cls: '' },
    { label: '论坛主题', value: data.counts.forumThreads, icon: MessagesSquare, sub: '关键词安全检测已开启', cls: '' },
    { label: '已发布版本', value: data.counts.publishedVersions, icon: Rocket, sub: `共 ${data.counts.versions} 个版本记录`, cls: '' },
  ] : [];

  return (
    <>
      <div className="topbar">
        <div><h1>运行概览</h1><p>你好，{admin.username}。这里是听波日志服务端的实时状态。</p></div>
        <div className="top-actions"><button className="btn" onClick={() => void load()}><RefreshCw size={14} />刷新</button></div>
      </div>
      {error && <div className="form-error">{error}</div>}
      {loading && !data ? <Spinner /> : data && (
        <>
          <div className="grid-stats">
            {stats.map((s) => (
              <div key={s.label} className={`stat ${s.cls}`}>
                <div className="label"><s.icon size={14} />{s.label}</div>
                <div className="value">{s.value}</div>
                <div className="sub">{s.sub}</div>
              </div>
            ))}
          </div>
          <div className="two-col">
            <div className="card">
              <div className="card-title"><h3>最近操作</h3><button className="btn ghost small" onClick={() => onNavigate('audit')}>查看全部 <ExternalLink size={12} /></button></div>
              {data.recentAudit.length === 0 ? <div className="empty"><strong>还没有操作记录</strong><small>管理员登录、新增账户等动作会记录在这里。</small></div> : (
                <div className="overview-list">
                  {data.recentAudit.map((log: any) => (
                    <div className="overview-row" key={log.id}>
                      <div className="left">
                        <div className="avatar" style={{ width: 28, height: 28, borderRadius: 9, fontSize: 11 }}>{log.actor_type === 'admin' ? '管' : '用'}</div>
                        <div><strong>{ACTION_LABELS[log.action] || log.action}</strong><small>{log.actor_type === 'admin' ? `管理员 ${log.actor_id}` : `用户 ${log.actor_id}`} · {log.ip || '—'}</small></div>
                      </div>
                      <span className="faint small" style={{ whiteSpace: 'nowrap' }}>{formatTime(log.created_at)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="stack">
              <div className="card">
                <div className="card-title"><h3>功能开关</h3><button className="btn ghost small" onClick={() => onNavigate('features')}>管理 <ExternalLink size={12} /></button></div>
                <div className="btn-row">
                  {FEATURE_META.map((f) => (
                    <span key={f.key} className={`badge ${data.settings.features[f.key] ? 'green' : 'red'}`}><span className="dot" />{f.label}<span style={{ opacity: 0.7 }}>{data.settings.features[f.key] ? '开' : '关'}</span></span>
                  ))}
                </div>
                <div className="small muted" style={{ marginTop: 13 }}>
                  {data.settings.maintenance ? '维护模式已开启：新登录会被拒绝，管理员仍可访问后台。' : '维护模式未开启。可随时在“功能管理”中发布全站公告。'}
                </div>
              </div>
              <div className="card">
                <div className="card-title"><h3>快捷入口</h3></div>
                <div className="overview-list">
                  <button className="nav-item" onClick={() => onNavigate('users')} style={{ border: '1px solid var(--line)', borderRadius: 11 }}><UserPlus size={15} />新增账户 <span className="nav-count">→</span></button>
                  <button className="nav-item" onClick={() => onNavigate('security')} style={{ border: '1px solid var(--line)', borderRadius: 11 }}><ShieldCheck size={15} />安全管理 <span className="nav-count">→</span></button>
                  <button className="nav-item" onClick={() => onNavigate('net')} style={{ border: '1px solid var(--line)', borderRadius: 11 }}><RadioTower size={15} />查看台网点名 <span className="nav-count">→</span></button>
                  <button className="nav-item" onClick={() => onNavigate('messages')} style={{ border: '1px solid var(--line)', borderRadius: 11 }}><Bell size={15} />发送系统消息 <span className="nav-count">→</span></button>
                  <button className="nav-item" onClick={() => onNavigate('versions')} style={{ border: '1px solid var(--line)', borderRadius: 11 }}><Rocket size={15} />发布新版本 <span className="nav-count">→</span></button>
                  <button className="nav-item" onClick={() => onNavigate('chat')} style={{ border: '1px solid var(--line)', borderRadius: 11 }}><MessagesSquare size={15} />查看聊天记录 <span className="nav-count">→</span></button>
                </div>
              </div>
              <div className="card pad-sm">
                <div className="small faint" style={{ lineHeight: 1.75 }}>
                  <ShieldCheck size={14} style={{ verticalAlign: -2, marginRight: 5, color: 'var(--teal)' }} />
                  聊天记录仅管理员可见，并保存在服务器数据库中。用户端会在聊天界面提示消息将被平台留存用于安全审计。
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Users                                                               */
/* ------------------------------------------------------------------ */

interface AdminUser {
  id: string; username: string; displayName: string; callsign: string; status: 'active' | 'banned';
  role: 'member' | 'relay' | 'admin';
  note: string; createdAt: string; bannedAt?: string | null; bannedReason?: string | null;
  lastLoginAt?: string | null; lastLoginIp?: string | null; lastSeenAt?: string | null;
  loginCount?: number; accessCount?: number; licenseLevel?: string; licenseNumber?: string; callsignNumber?: string;
  online?: boolean;
}

type UserModal =
  | { type: 'create' }
  | { type: 'edit'; user: AdminUser }
  | { type: 'reset'; user: AdminUser; password: string }
  | { type: 'ban'; user: AdminUser; reason: string }
  | { type: 'created'; user: AdminUser; password: string; username: string };

function UsersPage({ admin }: { admin: AdminInfo }) {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [online, setOnline] = useState(0);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modal, setModal] = useState<UserModal | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [form, setForm] = useState({ username: '', displayName: '', callsign: '', note: '', password: '', role: 'member' as 'member' | 'relay' | 'admin', licenseLevel: '', licenseNumber: '', callsignNumber: '' });

  const assignableRoles: Array<'member' | 'relay' | 'admin'> = admin.role === 'super' ? ['member', 'relay', 'admin'] : ['member', 'relay'];

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('query', query.trim());
      if (status) params.set('status', status);
      if (roleFilter) params.set('role', roleFilter);
      const res = await api(`/api/admin/users${params.toString() ? `?${params.toString()}` : ''}`);
      setUsers(res.users);
      setOnline(res.online);
    } catch (err) { setError(errMessage(err)); }
    finally { setLoading(false); }
  }, [query, status, roleFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, query ? 280 : 0);
    return () => window.clearTimeout(timer);
  }, [load, query]);

  const openCreate = () => { setForm({ username: '', displayName: '', callsign: '', note: '', password: '', role: 'member', licenseLevel: '', licenseNumber: '', callsignNumber: '' }); setFormError(''); setModal({ type: 'create' }); };
  const openEdit = (user: AdminUser) => { setForm({ username: user.username, displayName: user.displayName, callsign: user.callsign, note: user.note, password: '', role: user.role || 'member', licenseLevel: user.licenseLevel || '', licenseNumber: user.licenseNumber || '', callsignNumber: user.callsignNumber || '' }); setFormError(''); setModal({ type: 'edit', user }); };
  const openBan = (user: AdminUser) => { setFormError(''); setModal({ type: 'ban', user, reason: '违反平台使用规定' }); };
  const openReset = (user: AdminUser) => { setFormError(''); setModal({ type: 'reset', user, password: randomPassword(14) }); };

  const submitCreate = async () => {
    if (form.password && form.password.length < 8) { setFormError('密码长度至少 8 位（留空将由服务器生成随机密码）'); return; }
    setBusy(true); setFormError('');
    try {
      const res = await api('/api/admin/users', { method: 'POST', body: { username: form.username.trim() || undefined, displayName: form.displayName.trim() || undefined, callsign: form.callsign.trim() || undefined, note: form.note.trim() || undefined, password: form.password || undefined, role: form.role } });
      const username = res.user.username;
      const password = res.generatedPassword || form.password;
      setModal({ type: 'created', user: res.user, password, username });
      toast('账户已创建', 'ok');
      void load(true);
    } catch (err) { setFormError(errMessage(err)); }
    finally { setBusy(false); }
  };

  const submitEdit = async () => {
    if (!modal || modal.type !== 'edit') return;
    if (!form.displayName.trim()) { setFormError('显示名称不能为空'); return; }
    setBusy(true); setFormError('');
    try {
      await api(`/api/admin/users/${modal.user.id}`, { method: 'PATCH', body: { displayName: form.displayName.trim(), callsign: form.callsign.trim(), note: form.note.trim(), role: form.role, licenseLevel: form.licenseLevel.trim(), licenseNumber: form.licenseNumber.trim(), callsignNumber: form.callsignNumber.trim() } });
      toast('账户资料已更新', 'ok');
      setModal(null);
      void load(true);
    } catch (err) { setFormError(errMessage(err)); }
    finally { setBusy(false); }
  };

  const submitBan = async () => {
    if (!modal || modal.type !== 'ban') return;
    setBusy(true); setFormError('');
    try {
      await api(`/api/admin/users/${modal.user.id}`, { method: 'PATCH', body: { status: 'banned', bannedReason: modal.reason.trim() || '违反平台使用规定' } });
      toast('账户已封禁，现有登录已失效', 'ok');
      setModal(null);
      void load(true);
    } catch (err) { setFormError(errMessage(err)); }
    finally { setBusy(false); }
  };

  const unban = async (user: AdminUser) => {
    try {
      await api(`/api/admin/users/${user.id}`, { method: 'PATCH', body: { status: 'active' } });
      toast('账户已解封', 'ok');
      void load(true);
    } catch (err) { toast(errMessage(err), 'err'); }
  };

  const submitReset = async () => {
    if (!modal || modal.type !== 'reset') return;
    if (modal.password.length < 8) { setFormError('新密码长度至少 8 位'); return; }
    setBusy(true); setFormError('');
    try {
      await api(`/api/admin/users/${modal.user.id}`, { method: 'PATCH', body: { password: modal.password } });
      const user = modal.user;
      const password = modal.password;
      setModal({ type: 'created', user, password, username: user.username });
      toast('密码已重置，旧登录已失效', 'ok');
      void load(true);
    } catch (err) { setFormError(errMessage(err)); }
    finally { setBusy(false); }
  };

  const copyAll = async (user: AdminUser, username: string, password: string) => {
    const text = `听波日志\n登录名: ${username}\n密码: ${password}\n账户ID: ${user.id}\n提示: 首次登录后请尽快修改密码。`;
    if (await copyText(text)) toast('账户信息已复制', 'ok'); else toast('复制失败，请手动选择文本', 'err');
  };

  const createModal = modal?.type === 'create' && (
    <Modal title="新增账户" subtitle="听波日志不开放注册，所有账户由管理员在这里创建" onClose={() => setModal(null)}
      footer={<><button className="btn" onClick={() => setModal(null)}>取消</button><button className="btn primary" disabled={busy} onClick={() => void submitCreate()}><UserPlus size={14} />{busy ? '创建中…' : '创建账户'}</button></>}>
      {formError && <div className="form-error">{formError}</div>}
      <div className="field"><label>登录名 <span className="hint-line">留空则自动生成（字母开头，3–24 位）</span></label><input className="input" placeholder="例如 alice（可留空）" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></div>
      <div className="field"><label>显示名称 <span className="hint-line">留空时默认使用登录名</span></label><input className="input" placeholder="例如 张三 / BA4IIT" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></div>
      <div className="field"><label>呼号 <span className="hint-line">可选，用于展示</span></label><input className="input" placeholder="例如 BA4IIT" value={form.callsign} onChange={(e) => setForm({ ...form, callsign: e.target.value.replace(/\s+/g, '').toUpperCase() })} /></div>
      <div className="field">
        <label>账号标签 <span className="hint-line">只有“中继台专用账户”可以使用台网点名登记</span></label>
        <select className="select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as 'member' | 'relay' | 'admin' })}>
          {assignableRoles.map((role) => <option key={role} value={role}>{ROLE_LABELS[role]}</option>)}
        </select>
      </div>
      <div className="field"><label>初始密码 <span className="hint-line">留空则由服务器生成 14 位随机密码</span></label><input className="input" type="text" placeholder="至少 8 位（推荐留空自动生成）" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" /></div>
      <div className="field"><label>备注 <span className="hint-line">仅后台可见</span></label><input className="input" placeholder="例如 2026 年新会员 / 已缴费" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></div>
      <div className="warn-box"><AlertTriangle size={15} /><span>新增后会分配一个唯一的 8 位账户 ID；用户只能通过这个 ID 添加好友。请把登录名、密码和账户 ID 安全地交给用户。</span></div>
    </Modal>
  );

  const editModal = modal?.type === 'edit' && (
    <Modal title="编辑账户" subtitle={`账户 ID ${modal.user.id} · 登录名 ${modal.user.username}`} onClose={() => setModal(null)}
      footer={<><button className="btn" onClick={() => setModal(null)}>取消</button><button className="btn primary" disabled={busy} onClick={() => void submitEdit()}><Save size={14} />{busy ? '保存中…' : '保存修改'}</button></>}>
      {formError && <div className="form-error">{formError}</div>}
      <div className="field"><label>显示名称</label><input className="input" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></div>
      <div className="field"><label>呼号</label><input className="input" value={form.callsign} onChange={(e) => setForm({ ...form, callsign: e.target.value.replace(/\s+/g, '').toUpperCase() })} /></div>
      <div className="field"><label>操作证等级</label><select className="select" value={form.licenseLevel} onChange={(e) => setForm({ ...form, licenseLevel: e.target.value })}><option value="">未填写</option><option value="A类">A类</option><option value="B类">B类</option><option value="C类">C类</option><option value="其他">其他</option></select></div>
      <div className="field"><label>操作证编号</label><input className="input" value={form.licenseNumber} onChange={(e) => setForm({ ...form, licenseNumber: e.target.value })} /></div>
      <div className="field"><label>呼号编号</label><input className="input" value={form.callsignNumber} onChange={(e) => setForm({ ...form, callsignNumber: e.target.value })} /></div>
      <div className="field">
        <label>账号标签 <span className="hint-line">普通管理员可设置成员/中继账户；普通管理员账户只能由超级管理员设置</span></label>
        <select className="select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as 'member' | 'relay' | 'admin' })}>
          {Array.from(new Set([...assignableRoles, form.role])).map((role) => <option key={role} value={role}>{ROLE_LABELS[role]}</option>)}
        </select>
      </div>
      <div className="field"><label>备注</label><textarea className="textarea" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></div>
    </Modal>
  );

  const banModal = modal?.type === 'ban' && (
    <Modal title="封禁账户" subtitle={`${modal.user.displayName}（ID ${modal.user.id}）`} onClose={() => setModal(null)}
      footer={<><button className="btn" onClick={() => setModal(null)}>取消</button><button className="btn danger" disabled={busy} onClick={() => void submitBan()}><Ban size={14} />{busy ? '处理中…' : '确认封禁'}</button></>}>
      {formError && <div className="form-error">{formError}</div>}
      <div className="warn-box"><AlertTriangle size={15} /><span>封禁后，该账户的所有登录会话会立即失效，客户端被踢下线；封禁期间无法登录，也无法接收新的好友消息。历史聊天记录仍保留。</span></div>
      <div className="field"><label>封禁原因 <span className="hint-line">会展示给被冻结的用户</span></label><input className="input" value={modal.reason} onChange={(e) => setModal({ ...modal, reason: e.target.value })} /></div>
    </Modal>
  );

  const resetModal = modal?.type === 'reset' && (
    <Modal title="重置密码" subtitle={`${modal.user.displayName}（ID ${modal.user.id}）`} onClose={() => setModal(null)}
      footer={<><button className="btn" onClick={() => setModal(null)}>取消</button><button className="btn primary" disabled={busy} onClick={() => void submitReset()}><KeyRound size={14} />{busy ? '重置中…' : '重置密码'}</button></>}>
      {formError && <div className="form-error">{formError}</div>}
      <div className="warn-box"><AlertTriangle size={15} /><span>重置密码会立即吊销该用户的所有登录会话。请复制新密码并安全地交给用户。</span></div>
      <div className="field"><label>新密码 <span className="hint-line">已生成随机密码，可自行修改</span></label>
        <div style={{ display: 'flex', gap: 8 }}>
          <input className="input mono" value={modal.password} onChange={(e) => setModal({ ...modal, password: e.target.value })} />
          <button className="icon-btn" title="重新生成随机密码" onClick={() => setModal({ ...modal, password: randomPassword(14) })}><RefreshCw size={15} /></button>
        </div>
      </div>
    </Modal>
  );

  const createdModal = modal?.type === 'created' && (
    <Modal title="账户凭据" subtitle="请立即复制并安全地发送给用户；关闭后本页不再显示密码" onClose={() => setModal(null)}
      footer={<><button className="btn" onClick={() => void copyAll(modal.user, modal.username, modal.password)}><Copy size={14} />复制全部</button><button className="btn primary" onClick={() => setModal(null)}>我已保存</button></>}>
      <div className="credential-box">
        <div className="credential-row"><div><div className="k">登录名</div><div className="v">{modal.username}</div></div><button className="icon-btn" title="复制登录名" onClick={() => void copyText(modal.username).then(() => toast('已复制登录名', 'ok'))}><Copy size={14} /></button></div>
        <div className="credential-row"><div><div className="k">密码</div><div className="v">{modal.password}</div></div><button className="icon-btn" title="复制密码" onClick={() => void copyText(modal.password).then(() => toast('已复制密码', 'ok'))}><Copy size={14} /></button></div>
        <div className="credential-row"><div><div className="k">账户 ID（加好友用）</div><div className="v">{modal.user.id}</div></div><button className="icon-btn" title="复制账户 ID" onClick={() => void copyText(modal.user.id).then(() => toast('已复制账户 ID', 'ok'))}><Copy size={14} /></button></div>
      </div>
      <div className="form-note">用户首次登录后可在客户端“设置”中修改密码。请勿通过公开群聊发送密码；建议单独私聊或当面告知。</div>
    </Modal>
  );

  return (
    <>
      <div className="topbar">
        <div><h1>账户管理</h1><p>共 {users.length} 个账户匹配当前筛选 · {online} 人在线。账户 ID 是唯一的，用户只能通过 ID 添加好友。最近登录 IP 与访问次数也会显示在这里；普通管理员不能管理其他管理员账户。</p></div>
        <div className="top-actions"><button className="btn" onClick={() => void load(true)}><RefreshCw size={14} />刷新</button><button className="btn primary" onClick={openCreate}><Plus size={15} />新增账户</button></div>
      </div>
      {error && <div className="form-error">{error}</div>}
      <div className="toolbar">
        <div className="search"><Search size={15} /><input className="input" placeholder="搜索 ID / 登录名 / 显示名 / 呼号" value={query} onChange={(e) => setQuery(e.target.value)} /></div>
        <select className="select" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">全部状态</option><option value="active">正常</option><option value="banned">已封禁</option>
        </select>
        <select className="select" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
          <option value="">全部标签</option>
          <option value="member">普通成员</option>
          <option value="relay">中继台专用账户</option>
          <option value="admin">普通管理员</option>
        </select>
      </div>
      <div className="table-wrap">
        {loading && users.length === 0 ? <Spinner /> : users.length === 0 ? (
          <div className="empty"><strong>没有找到账户</strong><small>调整搜索条件，或点击右上角“新增账户”。</small></div>
        ) : (
          <table className="table">
            <thead><tr><th>账户 ID</th><th>用户</th><th>呼号 / 证照</th><th>账号标签</th><th>状态</th><th>最近登录 / IP</th><th>访问次数</th><th>创建时间</th><th>操作</th></tr></thead>
            <tbody>
              {users.map((u) => {
                const canManage = admin.role === 'super' || u.role !== 'admin';
                return (
                <tr key={u.id}>
                  <td><div className="btn-row" style={{ gap: 4 }}><span className="id-cell">{u.id}</span><button className="icon-btn" style={{ width: 26, height: 26 }} title="复制账户 ID" onClick={() => void copyText(u.id).then(() => toast('已复制账户 ID', 'ok'))}><Copy size={12} /></button></div></td>
                  <td><strong style={{ fontWeight: 600 }}>{u.displayName}</strong><div className="faint small">@{u.username}{u.note ? ` · ${u.note}` : ''}</div></td>
                  <td><span className="mono">{u.callsign || '—'}</span>{u.licenseLevel && <div className="faint small">{u.licenseLevel}{u.licenseNumber ? ` · ${u.licenseNumber}` : ''}</div>}</td>
                  <td><span className={`badge role-badge ${u.role === 'admin' ? 'amber' : u.role === 'relay' ? 'blue' : 'green'}`}>{ROLE_LABELS[u.role || 'member'] || '普通成员'}</span></td>
                  <td>
                    <div className="btn-row" style={{ gap: 5 }}>
                      {u.status === 'active' ? <span className="badge green"><span className="dot" />正常</span> : <span className="badge red"><span className="dot" />已封禁</span>}
                      {u.online && <span className="badge blue"><span className="dot" />在线</span>}
                    </div>
                    {u.status === 'banned' && u.bannedReason && <div className="faint small" style={{ marginTop: 4, maxWidth: 180 }}>原因：{u.bannedReason}</div>}
                  </td>
                  <td className="faint small">{formatTime(u.lastLoginAt)}{u.lastLoginIp && <div className="mono small">{u.lastLoginIp}</div>}</td>
                  <td><strong>{u.accessCount ?? 0}</strong><div className="faint small">登录 {u.loginCount ?? 0} 次</div></td>
                  <td className="faint small">{formatTime(u.createdAt)}</td>
                  <td>
                    {canManage ? (
                      <div className="actions">
                        <button className="btn small" title="编辑资料" onClick={() => openEdit(u)}><Pencil size={12} />编辑</button>
                        <button className="btn small" title="重置密码" onClick={() => openReset(u)}><KeyRound size={12} />重置密码</button>
                        {u.status === 'active'
                          ? <button className="btn small danger" title="封禁账户" onClick={() => openBan(u)}><Ban size={12} />封禁</button>
                          : <button className="btn small" title="解除封禁" onClick={() => void unban(u)}><Check size={12} />解封</button>}
                      </div>
                    ) : <span className="faint small">仅超级管理员可管理</span>}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {createModal}{editModal}{banModal}{resetModal}{createdModal}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Versions                                                            */
/* ------------------------------------------------------------------ */

interface VersionItem {
  id: string; platform: string; version: string; releaseNotes: string; downloadUrl: string | null; sha256: string | null;
  fileSize: number | null; fileName: string | null; forceUpdate: boolean; published: boolean; createdAt: string; createdBy: string; publishedAt: string | null;
}

function VersionsPage() {
  const [versions, setVersions] = useState<VersionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [mode, setMode] = useState<'file' | 'link'>('file');
  const [form, setForm] = useState({ platform: 'android', version: '', releaseNotes: '', forceUpdate: false, published: true, downloadUrl: '' });
  const [file, setFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError('');
    try {
      const res = await api('/api/admin/versions');
      setVersions(res.versions);
    } catch (err) { setError(errMessage(err)); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const openNew = () => {
    setForm({ platform: 'android', version: '', releaseNotes: '', forceUpdate: false, published: true, downloadUrl: '' });
    setFile(null); setMode('file'); setFormError(''); setShowNew(true);
  };

  const submitNew = async () => {
    setFormError('');
    if (!/^v?\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(form.version.trim())) { setFormError('版本号格式应为 1.0.0 或 1.0.0-beta.1'); return; }
    if (mode === 'file' && !file) { setFormError('请选择安装包文件（APK / IPA / EXE / MSI / ZIP / DMG / AppImage 等）'); return; }
    if (mode === 'link' && !/^https?:\/\//i.test(form.downloadUrl.trim())) { setFormError('外部下载链接必须以 http:// 或 https:// 开头'); return; }
    setBusy(true);
    try {
      if (mode === 'file' && file) {
        const fd = new FormData();
        fd.append('platform', form.platform);
        fd.append('version', form.version.trim());
        fd.append('releaseNotes', form.releaseNotes);
        fd.append('forceUpdate', String(form.forceUpdate));
        fd.append('published', String(form.published));
        fd.append('file', file);
        await api('/api/admin/versions', { method: 'POST', formData: fd, timeoutMs: 15 * 60 * 1000 });
      } else {
        await api('/api/admin/versions', {
          method: 'POST',
          body: { platform: form.platform, version: form.version.trim(), releaseNotes: form.releaseNotes, forceUpdate: form.forceUpdate, published: form.published, downloadUrl: form.downloadUrl.trim() },
        });
      }
      toast('新版本已保存', 'ok');
      setShowNew(false);
      void load(true);
    } catch (err) { setFormError(errMessage(err)); }
    finally { setBusy(false); }
  };

  const togglePublish = async (v: VersionItem) => {
    try {
      await api(`/api/admin/versions/${v.id}`, { method: 'PATCH', body: { published: !v.published } });
      toast(v.published ? '版本已下线' : '版本已发布', 'ok');
      void load(true);
    } catch (err) { toast(errMessage(err), 'err'); }
  };

  const removeVersion = async (v: VersionItem) => {
    if (!window.confirm(`确定删除 ${PLATFORM_LABELS[v.platform] || v.platform} v${v.version} 吗？\n${v.fileName ? '安装包文件会一并删除，且不可恢复。' : '删除后客户端将无法再获取该版本。'}`)) return;
    try {
      await api(`/api/admin/versions/${v.id}`, { method: 'DELETE' });
      toast('版本已删除', 'ok');
      void load(true);
    } catch (err) { toast(errMessage(err), 'err'); }
  };

  return (
    <>
      <div className="topbar">
        <div><h1>版本发布</h1><p>客户端启动时会调用公开接口查询各平台最新已发布版本；更高版本号会提示用户更新。</p></div>
        <div className="top-actions"><button className="btn" onClick={() => void load(true)}><RefreshCw size={14} />刷新</button><button className="btn primary" onClick={openNew}><Upload size={15} />发布新版本</button></div>
      </div>
      {error && <div className="form-error">{error}</div>}
      <div className="table-wrap">
        {loading && versions.length === 0 ? <Spinner /> : versions.length === 0 ? (
          <div className="empty"><strong>还没有发布任何版本</strong><small>点击“发布新版本”，上传 APK / IPA / 桌面安装包或填写外部下载链接。</small></div>
        ) : (
          <table className="table" style={{ minWidth: 980 }}>
            <thead><tr><th>平台</th><th>版本</th><th>安装包 / 下载</th><th>状态</th><th>发布时间</th><th>操作</th></tr></thead>
            <tbody>
              {versions.map((v) => (
                <tr key={v.id}>
                  <td><span className="badge blue">{PLATFORM_LABELS[v.platform] || v.platform}</span></td>
                  <td><strong className="mono">v{v.version}</strong>{v.forceUpdate && <span className="badge amber" style={{ marginLeft: 6 }}>强制更新</span>}<div className="faint small" style={{ marginTop: 4, maxWidth: 260, whiteSpace: 'pre-wrap' }}>{v.releaseNotes || '（无更新说明）'}</div></td>
                  <td>
                    {v.downloadUrl ? <a href={v.downloadUrl} target="_blank" rel="noreferrer" className="btn-row" style={{ textDecoration: 'none', gap: 5 }}><Link2 size={13} />{v.fileName || v.downloadUrl.replace(/^https?:\/\//, '').slice(0, 42)}</a> : <span className="faint">—</span>}
                    <div className="faint small" style={{ marginTop: 4 }}>{v.fileName ? `${formatSize(v.fileSize)} · SHA-256 ${v.sha256?.slice(0, 16) || '—'}…` : '外部链接'}</div>
                  </td>
                  <td>{v.published ? <span className="badge green"><span className="dot" />已发布</span> : <span className="badge">草稿</span>}</td>
                  <td className="faint small">{v.published ? formatTime(v.publishedAt) : formatTime(v.createdAt)}<div>{v.createdBy ? `by ${v.createdBy}` : ''}</div></td>
                  <td>
                    <div className="actions">
                      <button className="btn small" onClick={() => void togglePublish(v)}>{v.published ? '下线' : '发布'}</button>
                      <button className="btn small danger" onClick={() => void removeVersion(v)}><Trash2 size={12} />删除</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {showNew && (
        <Modal title="发布新版本" subtitle="上传安装包或使用外部直链；同一平台版本号不可重复" onClose={() => { if (!busy) setShowNew(false); }} wide
          footer={<><button className="btn" disabled={busy} onClick={() => setShowNew(false)}>取消</button><button className="btn primary" disabled={busy} onClick={() => void submitNew()}><Upload size={14} />{busy ? (mode === 'file' ? '上传中，请勿关闭…' : '保存中…') : '保存版本'}</button></>}>
          {formError && <div className="form-error">{formError}</div>}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="field"><label>平台</label><select className="select" value={form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value })}>{PLATFORM_OPTIONS.map((p) => <option key={p} value={p}>{PLATFORM_LABELS[p]}（{p}）</option>)}</select></div>
            <div className="field"><label>版本号 <span className="hint-line">语义化版本，如 1.0.0</span></label><input className="input mono" placeholder="1.0.0" value={form.version} onChange={(e) => setForm({ ...form, version: e.target.value })} /></div>
          </div>
          <div className="field"><label>安装包来源</label>
            <div className="btn-row">
              <button type="button" className={`btn small ${mode === 'file' ? 'primary' : ''}`} onClick={() => setMode('file')}><Upload size={12} />上传文件</button>
              <button type="button" className={`btn small ${mode === 'link' ? 'primary' : ''}`} onClick={() => setMode('link')}><Globe size={12} />外部下载链接</button>
            </div>
          </div>
          {mode === 'file' ? (
            <div className="field"><label>安装包文件 <span className="hint-line">支持 .apk .ipa .exe .msi .zip .dmg .pkg .AppImage .deb .rpm .tar.gz</span></label>
              <input ref={fileRef} className="input" type="file" accept=".apk,.ipa,.exe,.msi,.zip,.dmg,.pkg,.AppImage,.deb,.rpm,.gz,.tgz" onChange={(e) => setFile(e.target.files?.[0] || null)} />
              {file && <div className="faint small">{file.name} · {formatSize(file.size)}</div>}
              <div className="form-note">文件会保存到服务器 <span className="mono">data/uploads/releases/</span>；客户端通过 /download/&lt;版本ID&gt; 下载并保留原始文件名。大小上限约 500 MB（可由 TB_MAX_UPLOAD_BYTES 调整，并注意宝塔/Nginx 的 client_max_body_size）。</div>
            </div>
          ) : (
            <div className="field"><label>外部下载链接</label><input className="input" placeholder="https://example.com/TingboLog-1.0.0.apk" value={form.downloadUrl} onChange={(e) => setForm({ ...form, downloadUrl: e.target.value })} /></div>
          )}
          <div className="field"><label>更新说明（发布后展示在客户端更新提示与下载页）</label><textarea className="textarea" placeholder="例如：新增 IOTA 奖项、修复 ADIF 导入..." value={form.releaseNotes} onChange={(e) => setForm({ ...form, releaseNotes: e.target.value })} /></div>
          <div className="inline-control"><div><strong>立即发布</strong><small>取消勾选则保存为草稿，不对外可见，之后可在列表中点击“发布”。</small></div><label className="switch"><input type="checkbox" checked={form.published} onChange={(e) => setForm({ ...form, published: e.target.checked })} /><span /></label></div>
          <div className="inline-control"><div><strong>强制更新</strong><small>客户端检测到该版本后会提示必须更新（实验性提示，建议仅在重大安全更新时使用）。</small></div><label className="switch"><input type="checkbox" checked={form.forceUpdate} onChange={(e) => setForm({ ...form, forceUpdate: e.target.checked })} /><span /></label></div>
        </Modal>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Features                                                            */
/* ------------------------------------------------------------------ */

function FeaturesPage() {
  const [settings, setSettings] = useState<any>(null);
  const [announcement, setAnnouncement] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const res = await api('/api/admin/settings');
      setSettings(res); setAnnouncement(res.announcement || '');
    } catch (err) { setError(errMessage(err)); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!settings) return;
    setSaving(true); setError('');
    try {
      const res = await api('/api/admin/settings', { method: 'PUT', body: { features: settings.features, announcement, maintenance: settings.maintenance } });
      setSettings(res); setAnnouncement(res.announcement || '');
      toast('功能设置已保存，客户端下次启动或刷新后生效', 'ok');
    } catch (err) { setError(errMessage(err)); }
    finally { setSaving(false); }
  };

  const toggle = (key: string) => {
    if (!settings) return;
    setSettings({ ...settings, features: { ...settings.features, [key]: !settings.features[key] } });
  };

  return (
    <>
      <div className="topbar">
        <div><h1>功能管理</h1><p>模块开关、维护模式与全站公告保存在服务端，客户端登录后读取。</p></div>
        <div className="top-actions"><button className="btn" onClick={() => void load()}><RefreshCw size={14} />重新读取</button><button className="btn primary" disabled={saving || !settings} onClick={() => void save()}><Save size={14} />{saving ? '保存中…' : '保存设置'}</button></div>
      </div>
      {error && <div className="form-error">{error}</div>}
      {loading && !settings ? <Spinner /> : settings && (
        <div className="two-col">
          <div className="stack">
            <div className="card">
              <div className="card-title"><h3>客户端模块开关</h3><span className="hint">关闭后只隐藏对应入口；不会删除任何日志数据</span></div>
              {FEATURE_META.map((f) => (
                <div className="inline-control" key={f.key}>
                  <div><strong>{f.label}</strong><small>{f.desc}</small></div>
                  <label className="switch"><input type="checkbox" checked={Boolean(settings.features[f.key])} onChange={() => toggle(f.key)} /><span /></label>
                </div>
              ))}
            </div>
            <div className="card">
              <div className="card-title"><h3>全站公告</h3><span className="hint">显示在客户端顶部，可留空</span></div>
              <textarea className="textarea" rows={4} maxLength={1000} placeholder="例如：本周日 20:00 UTC 将进行服务器维护，预计 30 分钟。" value={announcement} onChange={(e) => setAnnouncement(e.target.value)} />
              <div className="form-note" style={{ marginTop: 8 }}>公告保存后不会立即推送到在线客户端，用户下次登录或刷新页面时可见。</div>
            </div>
          </div>
          <div className="stack">
            <div className="card">
              <div className="card-title"><h3>维护模式</h3></div>
              <div className="inline-control">
                <div><strong>{settings.maintenance ? '维护模式已开启' : '维护模式已关闭'}</strong><small>{settings.maintenance ? '新用户登录会被拒绝，管理员后台不受影响。' : '开启后新用户登录返回“系统正在维护”。'}</small></div>
                <label className="switch"><input type="checkbox" checked={Boolean(settings.maintenance)} onChange={(e) => setSettings({ ...settings, maintenance: e.target.checked })} /><span /></label>
              </div>
              <div className="warn-box" style={{ marginTop: 14 }}><AlertTriangle size={15} /><span>不要忘记点击右上角“保存设置”。维护模式开启后，请确认管理员仍能正常登录；已有用户会话不会被强制失效。</span></div>
            </div>
            <div className="card pad-sm">
              <div className="form-note">
                <strong style={{ color: 'var(--text)' }}>权限与数据说明</strong><br />
                功能开关只影响客户端界面入口。聊天记录的后台可见性不受“好友与聊天”开关影响。关闭云同步或 QSL 入口不会删除用户本地日志与集成配置（集成密钥保存在服务端并加密）。
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Chat audit                                                          */
/* ------------------------------------------------------------------ */

function ChatAuditPage() {
  const [conversations, setConversations] = useState<any[]>([]);
  const [selected, setSelected] = useState<any | null>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [msgLoading, setMsgLoading] = useState(false);
  const [error, setError] = useState('');
  const selectedRef = useRef<any | null>(null);
  selectedRef.current = selected;
  const messagesBoxRef = useRef<HTMLDivElement | null>(null);

  const loadConversations = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('query', query.trim());
      const res = await api(`/api/admin/conversations${params.toString() ? `?${params.toString()}` : ''}`);
      setConversations(res.conversations);
      const current = selectedRef.current;
      if (current) {
        const updated = res.conversations.find((c: any) => c.id === current.id);
        if (updated) setSelected(updated);
        else selectedRef.current = null;
      }
    } catch (err) { setError(errMessage(err)); }
    finally { setLoading(false); }
  }, [query]);

  const loadMessages = useCallback(async (conv: any, quiet = false) => {
    if (!quiet) setMsgLoading(true);
    try {
      const res = await api(`/api/admin/conversations/${conv.userA.id}/${conv.userB.id}/messages?limit=500`);
      setMessages(res.messages);
      setSelected((prev: any) => prev && prev.id === conv.id ? { ...prev, userA: res.userA, userB: res.userB } : prev);
    } catch (err) { if (!quiet) setError(errMessage(err)); }
    finally { if (!quiet) setMsgLoading(false); }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadConversations(); }, query ? 280 : 0);
    return () => window.clearTimeout(timer);
  }, [loadConversations, query]);

  useEffect(() => {
    if (!selected) { setMessages([]); return; }
    void loadMessages(selected);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void loadConversations(true);
      const cur = selectedRef.current;
      if (cur) void loadMessages(cur, true);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [loadConversations, loadMessages]);

  useEffect(() => {
    const el = messagesBoxRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const selectConversation = (c: any) => {
    setSelected(c);
    setMessages([]);
  };

  return (
    <>
      <div className="topbar">
        <div><h1>聊天审计</h1><p>仅管理员可见。用户对话内容保存在服务端数据库中；此页面每 5 秒自动刷新。</p></div>
        <div className="top-actions"><button className="btn" onClick={() => { void loadConversations(true); if (selected) void loadMessages(selected, true); }}><RefreshCw size={14} />刷新</button></div>
      </div>
      {error && <div className="form-error">{error}</div>}
      <div className="chat-layout">
        <div className="card chat-list">
          <div className="search" style={{ position: 'relative' }}>
            <Search size={15} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--faint)' }} />
            <input className="input" style={{ paddingLeft: 34 }} placeholder="搜索用户 ID / 登录名 / 消息内容" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <div className="items">
            {loading && conversations.length === 0 ? <Spinner /> : conversations.length === 0 ? (
              <div className="empty"><strong>没有对话</strong><small>{query ? '没有匹配的聊天记录。' : '用户成为好友并开始聊天后，会话会出现在这里。'}</small></div>
            ) : conversations.map((c) => (
              <button key={c.id} className={`chat-item ${selected?.id === c.id ? 'active' : ''}`} onClick={() => selectConversation(c)}>
                <div className="top"><span className="names">{c.userA.displayName} ↔ {c.userB.displayName}</span><span className="time">{formatTime(c.lastMessage?.createdAt)}</span></div>
                <div className="preview">{c.lastMessage ? `${c.lastMessage.fromId === c.userA.id ? c.userA.displayName : c.userB.displayName}: ${c.lastMessage.body || attachmentSummary(c.lastMessage.attachment)}` : '（无消息）'}</div>
                <div className="faint small" style={{ marginTop: 4 }}>{c.userA.id} · {c.userB.id} · {c.messageCount} 条</div>
              </button>
            ))}
          </div>
        </div>
        <div className="chat-panel">
          {!selected ? (
            <div className="chat-empty"><div><MessagesSquare size={34} style={{ opacity: 0.45, marginBottom: 8 }} /><div>从左侧选择一个对话，查看完整聊天记录</div><div className="faint small" style={{ marginTop: 6 }}>管理员可查看所有好友之间的消息</div></div></div>
          ) : (
            <>
              <div className="chat-panel-head">
                <div><strong>{selected.userA.displayName} ↔ {selected.userB.displayName}</strong><small>ID {selected.userA.id} · 呼号 {selected.userA.callsign || '未填写'} ／ ID {selected.userB.id} · 呼号 {selected.userB.callsign || '未填写'}</small></div>
                <span className="badge amber"><Lock size={11} />仅管理员可见 · 共 {selected.messageCount} 条</span>
              </div>
              <div className="chat-messages" ref={messagesBoxRef}>
                {msgLoading && messages.length === 0 ? <Spinner /> : messages.length === 0 ? <div className="empty"><strong>没有消息</strong><small>可能已被清理或尚未同步。</small></div> : messages.map((m) => {
                  const fromA = m.fromId === selected.userA.id;
                  const sender = fromA ? selected.userA : selected.userB;
                  return (
                    <div key={m.id} className={`msg-row ${fromA ? '' : 'right'}`}>
                      <div className="msg-meta">{sender.displayName}（ID {sender.id}） · {formatTime(m.createdAt)}{m.readAt ? ' · 已读' : ' · 未读'}</div>
                      <div className="msg-bubble">{m.body || attachmentSummary(m.attachment)}</div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Audit log                                                           */
/* ------------------------------------------------------------------ */

function AuditPage() {
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { const res = await api('/api/admin/audit?limit=200'); setLogs(res.logs); }
    catch (err) { setError(errMessage(err)); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return (
    <>
      <div className="topbar">
        <div><h1>操作日志</h1><p>记录管理员登录、账户变更、版本发布、功能设置和用户的关键动作；不记录密码明文。</p></div>
        <div className="top-actions"><button className="btn" onClick={() => void load()}><RefreshCw size={14} />刷新</button></div>
      </div>
      {error && <div className="form-error">{error}</div>}
      <div className="table-wrap">
        {loading && logs.length === 0 ? <Spinner /> : logs.length === 0 ? <div className="empty"><strong>暂无日志</strong><small>管理员登录后就会产生第一条记录。</small></div> : (
          <table className="table" style={{ minWidth: 880 }}>
            <thead><tr><th>时间</th><th>操作者</th><th>动作</th><th>详情</th><th>IP</th></tr></thead>
            <tbody>
              {logs.map((log) => (
                <tr key={log.id}>
                  <td className="faint small" style={{ whiteSpace: 'nowrap' }}>{formatTime(log.created_at)}</td>
                  <td><span className={`badge ${log.actor_type === 'admin' ? 'blue' : log.actor_type === 'user' ? '' : 'amber'}`}>{log.actor_type === 'admin' ? '管理员' : log.actor_type === 'user' ? '用户' : '系统'}</span><div className="mono small" style={{ marginTop: 4 }}>{log.actor_id}</div></td>
                  <td><span className="audit-action">{ACTION_LABELS[log.action] || log.action}</span><div className="faint small">{log.action}</div></td>
                  <td><div className="audit-detail">{log.detail === null || log.detail === undefined || log.detail === '' ? '—' : typeof log.detail === 'string' ? log.detail : JSON.stringify(log.detail, null, 2)}</div></td>
                  <td className="faint small mono">{log.ip || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

function SettingsPage({ admin }: { admin: AdminInfo }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (!currentPassword) { setError('请输入当前密码'); return; }
    if (newPassword.length < 8) { setError('新密码长度至少 8 位'); return; }
    if (newPassword !== confirm) { setError('两次输入的新密码不一致'); return; }
    setBusy(true);
    try {
      await api('/api/admin/me/password', { method: 'POST', body: { currentPassword, newPassword } });
      toast('管理员密码已修改，其他后台会话已失效', 'ok');
      setCurrentPassword(''); setNewPassword(''); setConfirm('');
    } catch (err) { setError(errMessage(err)); }
    finally { setBusy(false); }
  };

  return (
    <>
      <div className="topbar">
        <div><h1>系统设置</h1><p>管理员账户与部署相关信息。</p></div>
      </div>
      <div className="two-col">
        <div className="card">
          <div className="card-title"><h3>修改管理员密码</h3></div>
          {error && <div className="form-error">{error}</div>}
          <form onSubmit={submit}>
            <div className="field"><label>当前密码</label><input className="input" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} /></div>
            <div className="field"><label>新密码 <span className="hint-line">至少 8 位，建议 16 位以上</span></label><input className="input" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} /></div>
            <div className="field"><label>确认新密码</label><input className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></div>
            <button className="btn primary" type="submit" disabled={busy}><KeyRound size={14} />{busy ? '保存中…' : '修改密码'}</button>
            <div className="form-note" style={{ marginTop: 10 }}>修改后，当前登录保持有效，其他已登录的管理员会话会立即失效。忘记密码时可在服务器执行 <span className="mono">npm run admin:reset -w @tingbo/server</span> 重新生成。</div>
          </form>
        </div>
        <div className="stack">
          <div className="card">
            <div className="card-title"><h3>当前管理员</h3></div>
            <div className="admin-chip" style={{ marginBottom: 14 }}><div className="avatar">管</div><div className="who"><strong>{admin.username}</strong><small>管理员账户（唯一）</small></div></div>
            <div className="form-note">
              管理员账户由服务器首次启动时随机生成，凭据保存在 <span className="mono">data/INITIAL_ADMIN.txt</span>。如果文件丢失或遗忘密码，请登录服务器执行重置命令。重置会使所有管理员会话失效。
            </div>
          </div>
          <div className="card">
            <div className="card-title"><h3>公开入口</h3></div>
            <div className="overview-list">
              <a className="overview-row" href="/app/" target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}><span className="left"><Globe size={14} />客户端网页版 / PWA <small>登录账户后使用</small></span><ExternalLink size={13} /></a>
              <a className="overview-row" href="/" target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}><span className="left"><Download size={14} />下载首页 <small>公开显示各平台已发布版本</small></span><ExternalLink size={13} /></a>
              <a className="overview-row" href="/api/health" target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}><span className="left"><Wifi size={14} />服务健康检查 <small>/api/health</small></span><ExternalLink size={13} /></a>
            </div>
            <div className="form-note" style={{ marginTop: 12 }}>管理后台与 API 由同一个 Node 服务提供。生产部署请使用 HTTPS 反向代理，并将 Node 监听地址设为 127.0.0.1。</div>
          </div>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* App shell                                                           */
/* ------------------------------------------------------------------ */

function App() {
  const [admin, setAdmin] = useState<AdminInfo | null>(null);
  const [checking, setChecking] = useState(true);
  const [page, setPage] = useState<PageKey>('overview');
  const [loggingOut, setLoggingOut] = useState(false);
  const [securityAlertCount, setSecurityAlertCount] = useState(0);

  useEffect(() => {
    if (!getToken()) { setChecking(false); return; }
    api('/api/admin/me')
      .then((res) => setAdmin(res.admin))
      .catch(() => { setToken(''); setAdmin(null); })
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    if (!admin) { setSecurityAlertCount(0); return; }
    let stopped = false;
    const loadAlerts = async () => {
      try {
        const res = await api('/api/admin/security/summary');
        if (!stopped) setSecurityAlertCount(Number(res?.counts?.openEvents || 0) + Number(res?.counts?.pendingAppeals || 0) + Number(res?.counts?.pendingRegistrations || 0));
      } catch { /* badge is best-effort */ }
    };
    void loadAlerts();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void loadAlerts(); }, 30000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [admin]);

  useEffect(() => {
    const onUnauthorized = () => { setAdmin(null); toast('管理员登录已过期，请重新登录', 'err'); };
    window.addEventListener('tb-admin-unauthorized', onUnauthorized);
    return () => window.removeEventListener('tb-admin-unauthorized', onUnauthorized);
  }, []);

  const logout = async () => {
    setLoggingOut(true);
    try { await api('/api/admin/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
    setToken(''); setAdmin(null); setPage('overview'); setLoggingOut(false);
    toast('已退出管理后台', 'info');
  };

  if (checking) {
    return <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}><Spinner label="正在验证管理员会话…" /></div>;
  }
  if (!admin) {
    return (<><LoginPage onLogin={(a) => { setAdmin(a); setPage(defaultPageFor(a.role)); }} /><ToastHost /></>);
  }
  const allowedNav = NAV.filter((item) => item.roles.includes(admin.role || 'super'));
  const currentPage = allowedNav.some((n) => n.key === page) ? page : defaultPageFor(admin.role);
  return (
    <>
      <div className="shell">
        <aside className="sidebar">
          <div className="brand-row">
            <div className="logo-tile" style={{ width: 38, height: 38, borderRadius: 11 }}><BrandMark size={22} /></div>
            <div className="brand-text"><strong>听波日志</strong><small>Admin Console</small></div>
          </div>
          <nav className="nav">
            <div className="nav-label">管理</div>
            {allowedNav.map((item) => (
              <button key={item.key} className={`nav-item ${currentPage === item.key ? 'active' : ''}`} onClick={() => setPage(item.key)}>
                <item.icon size={16} /><span>{item.label}</span>
                {item.key === 'security' && securityAlertCount > 0 && <span className="nav-count">{securityAlertCount}</span>}
              </button>
            ))}
          </nav>
          <div className="sidebar-bottom">
            <a className="side-link" href="/app/" target="_blank" rel="noreferrer"><Globe size={14} />客户端网页版 <ExternalLink size={12} style={{ marginLeft: 'auto' }} /></a>
            <a className="side-link" href="/" target="_blank" rel="noreferrer"><Download size={14} />下载首页 <ExternalLink size={12} style={{ marginLeft: 'auto' }} /></a>
            <div className="admin-chip">
              <div className="avatar">管</div>
              <div className="who" style={{ flex: 1 }}><strong>{admin.username}</strong><small>{ROLE_LABELS[admin.role || 'super']}</small></div>
              <button className="icon-btn" title="退出登录" onClick={() => void logout()} disabled={loggingOut}><LogOut size={15} /></button>
            </div>
          </div>
        </aside>
        <main className="main">
          {currentPage === 'overview' && <OverviewPage admin={admin} onNavigate={setPage} />}
          {currentPage === 'users' && <UsersPage admin={admin} />}
          {currentPage === 'security' && <SecurityCenterPage />}
          {currentPage === 'net' && <NetMonitorPage />}
          {currentPage === 'netShowcase' && <NetShowcaseAdminPage />}
          {currentPage === 'messages' && <SystemMessagesPage />}
          {currentPage === 'versions' && <VersionsPage />}
          {currentPage === 'features' && <FeaturesPage />}
          {currentPage === 'chat' && <ChatAuditPage />}
          {currentPage === 'audit' && <AuditPage />}
          {currentPage === 'settings' && <SettingsPage admin={admin} />}
        </main>
      </div>
      <ToastHost />
    </>
  );
}

export default App;

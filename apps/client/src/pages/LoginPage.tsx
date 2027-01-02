import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Eye, EyeOff, LogIn, Radio, RefreshCw, ShieldCheck, Wifi } from 'lucide-react';
import { useAuth } from '../state';
import { ApiError, errorText, fetchCaptcha, normalizeServerUrl } from '../api';
import { BrandMark } from '../ui';
import { isNativeApp } from '../platform';
import { PublicAccessModal, type PublicAccessMode } from './PublicAccessModal';

export function LoginPage() {
  const auth = useAuth();
  const initialServer = auth.lastServerUrl || 'http://127.0.0.1:8787';
  const [serverUrl, setServerUrl] = useState(initialServer);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [captcha, setCaptcha] = useState<{ captchaId: string; image: string } | null>(null);
  const [captchaAnswer, setCaptchaAnswer] = useState('');
  const [captchaLoading, setCaptchaLoading] = useState(false);
  const [captchaError, setCaptchaError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [checkingServer, setCheckingServer] = useState(false);
  const [accountBanned, setAccountBanned] = useState(false);
  const [accessModal, setAccessModal] = useState<{ mode: PublicAccessMode; username?: string } | null>(null);
  const captchaServerRef = useRef('');

  useEffect(() => {
    const mode = new URLSearchParams(window.location.search).get('mode');
    if (mode === 'register' || mode === 'appeal' || mode === 'banned') {
      setAccessModal({ mode });
      const url = new URL(window.location.href);
      url.searchParams.delete('mode');
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
  }, []);

  const loadCaptcha = useCallback(async (url: string, silent = false) => {
    const normalized = normalizeServerUrl(url);
    if (!normalized) { setCaptcha(null); setCaptchaError('请先填写服务器地址'); return; }
    setCaptchaLoading(true);
    if (!silent) setCaptchaError('');
    try {
      const c = await fetchCaptcha(normalized);
      setCaptcha({ captchaId: c.captchaId, image: c.image });
      setCaptchaAnswer('');
      captchaServerRef.current = normalized;
      setCaptchaError('');
    } catch (err) {
      setCaptcha(null);
      setCaptchaError(errorText(err));
      captchaServerRef.current = '';
    } finally {
      setCaptchaLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCaptcha(initialServer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refreshCaptcha = () => { void loadCaptcha(serverUrl); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setAccountBanned(false);
    auth.clearNotice();
    const normalized = normalizeServerUrl(serverUrl);
    if (!normalized) { setError('请输入服务器地址'); return; }
    if (!username.trim() || !password) { setError('请输入账户和密码'); return; }
    if (normalized !== captchaServerRef.current || !captcha) {
      await loadCaptcha(serverUrl);
      setError('服务器地址已变更，请使用新验证码重新提交');
      return;
    }
    if (!captchaAnswer.trim()) { setError('请输入图形验证码'); return; }
    setBusy(true);
    try {
      await auth.signIn(normalized, username, password, captcha?.captchaId || '', captchaAnswer);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'captcha_invalid') setError('验证码错误或已过期，已为你刷新验证码');
        else if (err.code === 'maintenance') setError('系统正在维护，暂时无法登录，请稍后再试');
        else setError(err.message);
        if (err.code === 'account_banned') setAccountBanned(true);
      } else {
        setError(errorText(err));
      }
      await loadCaptcha(serverUrl, true);
    } finally {
      setBusy(false);
    }
  };

  const normalizedServer = normalizeServerUrl(serverUrl);
  const insecureServer = /^http:\/\//i.test(normalizedServer)
    && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(normalizedServer);

  const checkServer = async () => {
    const normalized = normalizeServerUrl(serverUrl);
    if (!normalized) { setError('请输入服务器地址'); return; }
    setCheckingServer(true);
    setError('');
    try {
      const res = await fetch(`${normalized}/api/health`).then((r) => r.json());
      if (res?.ok) {
        setError('');
        await loadCaptcha(normalized, true);
        auth.setNotice(`已连接 ${res.name || '听波日志'} 服务（v${res.version || '?'}）`);
      } else {
        setError('服务器返回了异常响应');
      }
    } catch {
      setError('无法连接该服务器，请检查地址、端口和网络');
    } finally {
      setCheckingServer(false);
    }
  };

  return (
    <div className="login-page">
      <section className="login-art">
        <div className="login-brand"><div className="logo-tile"><BrandMark size={26} /></div><div><strong>听波日志</strong><small>TINGBOLOG · AMATEUR RADIO LOG</small></div></div>
        <div className="login-hero">
          <h1>把每一次<span>电波相遇</span>，<br />认真记下来。</h1>
          <p>QSO 录入与检索、ADIF 交换、曾通联提示、QSL 确认与六大奖项追踪；内置 FT8/FT4、CW 与 SSTV 工具。日志同时保存在本机与服务器，登录后可与好友交流。</p>
        </div>
        <div className="login-points">
          <div><Radio size={16} /><span><b>双存储</b> · 日志同时保存到本机和服务器，无网络时也能继续使用已登录的账户</span></div>
          <div><ShieldCheck size={16} /><span><b>审核制</b> · 可提交注册申请，由管理员审核开通；账户安全（VPN / IP 异常 / 机器人）由后台统一监测</span></div>
          <div><Wifi size={16} /><span><b>跨平台</b> · Android、iOS、Windows、macOS、Linux 与网页版</span></div>
        </div>
        <div className="login-copyright">© 2026 TingboLog Contributors · GPL-3.0-or-later</div>
      </section>
      <section className="login-panel">
        <form className="login-card" onSubmit={submit}>
          <div className="login-card-head">
            <h2>登录听波日志</h2>
            <p>使用管理员审核通过的账户登录。</p>
          </div>
          {auth.notice && !error && <div className="form-note-box">{auth.notice}</div>}
          {error && <div className="form-error"><span>{error}</span></div>}
          {accountBanned && (
            <button type="button" className="btn ghost sm" style={{ width: '100%', marginBottom: 12 }} onClick={() => setAccessModal({ mode: 'appeal', username: username.trim() })}>
              提交封号申诉
            </button>
          )}
          <div className="field">
            <label htmlFor="login-server">服务器地址</label>
            <input id="login-server" className="input" placeholder="https://log.example.com" value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} onBlur={() => { const n = normalizeServerUrl(serverUrl); if (n && n !== captchaServerRef.current) void loadCaptcha(n, true); }} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
            <div className="field-hint">填写管理员部署的听波日志服务端地址（通常以 https:// 开头）。</div>
            {insecureServer && <div className="warn-box" style={{ marginTop: 4, marginBottom: 0 }}><AlertTriangle size={15} /><span>当前使用未加密的 HTTP 连接。账户密码、验证码与聊天内容会以明文经过网络传输；正式使用请务必为服务端启用 HTTPS（例如通过宝塔面板申请 Let's Encrypt 证书）。仅建议在受信任的局域网或本机调试时使用 HTTP。</span></div>}
          </div>
          <div className="field">
            <label htmlFor="login-user">登录名</label>
            <input id="login-user" className="input" autoComplete="username" placeholder="管理员提供的登录名" value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
          </div>
          <div className="field">
            <label htmlFor="login-pass">密码</label>
            <div className="input-with-btn">
              <input id="login-pass" className="input" type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="密码" value={password} onChange={(e) => setPassword(e.target.value)} />
              <button type="button" className="icon-btn input-btn" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? '隐藏密码' : '显示密码'}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button>
            </div>
          </div>
          <div className="field">
            <label htmlFor="login-captcha">图形验证码</label>
            <div className="captcha-row">
              <input id="login-captcha" className="input" placeholder="输入图中字符（不区分大小写）" autoComplete="off" value={captchaAnswer} onChange={(e) => setCaptchaAnswer(e.target.value)} maxLength={8} />
              <button type="button" className="captcha-box" onClick={refreshCaptcha} title="点击刷新验证码" aria-label="刷新验证码">
                {captcha ? <img src={captcha.image} alt="验证码" /> : <span className="captcha-placeholder">{captchaLoading ? '加载中…' : '点击重试'}</span>}
                <span className="captcha-refresh"><RefreshCw size={12} className={captchaLoading ? 'spin' : ''} /></span>
              </button>
            </div>
            {captchaError && <div className="field-error">无法获取验证码：{captchaError}。请检查服务器地址后重试。</div>}
            {!captcha && !captchaError && <div className="field-hint">正在获取验证码…</div>}
          </div>
          <button type="submit" className="btn primary block lg" disabled={busy}>{busy ? '正在登录…' : <><LogIn size={17} />登录</>}</button>
          <div className="login-actions">
            <button type="button" className="btn ghost sm" onClick={() => void checkServer()} disabled={checkingServer}>{checkingServer ? '正在检查…' : '检查服务器连接'}</button>
            <button type="button" className="btn ghost sm" onClick={refreshCaptcha} disabled={captchaLoading}><RefreshCw size={13} />刷新验证码</button>
          </div>
          <div className="login-actions public-login-links">
            <button type="button" className="btn ghost sm" onClick={() => setAccessModal({ mode: 'register' })}>申请注册</button>
            <button type="button" className="btn ghost sm" onClick={() => setAccessModal({ mode: 'appeal', username: username.trim() })}>封号申诉</button>
            <button type="button" className="btn ghost sm" onClick={() => setAccessModal({ mode: 'banned' })}>小黑屋</button>
          </div>
          <div className="login-foot">
            可在线提交注册申请，由管理员审核后开通账户。忘记密码请联系管理员重置；每个账户都有一个唯一的数字 ID，用于添加好友。
          </div>
        </form>
      </section>
      {accessModal && (
        <PublicAccessModal
          initialMode={accessModal.mode}
          initialServerUrl={serverUrl}
          initialUsername={accessModal.username}
          onClose={() => setAccessModal(null)}
        />
      )}
    </div>
  );
}

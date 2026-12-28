import { useCallback, useState } from 'react';
import { APP_VERSION, compareVersions, userRoleLabel, type AppVersionInfo } from '@tingbo/core';
import {
  CheckCircle2, Copy, Download, ExternalLink, Globe, Info, Lock, LogOut, MapPin, Radio, RefreshCw, Save, Server, ShieldCheck, User,
} from 'lucide-react';
import { useAuth, useWorkspace } from '../state';
import { errorText, fetchLatestVersion } from '../api';
import { copyText, notify } from '../ui';
import { currentUpdatePlatform, openExternalUrl } from '../platform';

const PLATFORM_LABEL: Record<string, string> = { android: 'Android', ios: 'iOS', windows: 'Windows', macos: 'macOS', linux: 'Linux' };
const APP_REPO_URL = 'https://github.com/BA4IIT/tingbo-log';

export function SettingsPage() {
  const auth = useAuth();
  const { session, api } = auth;
  const { data, setProfile, setPreference, serverSync, syncNow } = useWorkspace();
  const [myCall, setMyCall] = useState(data.profile.callsign || '');
  const [myGrid, setMyGrid] = useState(data.profile.grid || '');
  const [myName, setMyName] = useState(data.profile.name || '');
  const [myQth, setMyQth] = useState(data.profile.qth || '');
  const [profileError, setProfileError] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateError, setUpdateError] = useState('');
  const [updateResult, setUpdateResult] = useState<{ checked: boolean; latest: AppVersionInfo | null; newer: boolean } | null>(null);

  if (!session) return null;
  const user = session.user;

  const saveProfile = () => {
    setProfileError('');
    const call = myCall.trim().toUpperCase().replace(/\s+/g, '');
    const grid = myGrid.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (call && !/^[A-Z0-9][A-Z0-9/\\-]{2,19}$/.test(call)) { setProfileError('本站呼号格式不正确，请只填写字母、数字、斜杠与连字符'); return; }
    if (grid && !/^[A-R]{2}[0-9]{2}([A-X]{2}([0-9]{2})?)?$/.test(grid)) { setProfileError('网格格式应为 4 位（如 PM95）或 6 位（如 PM95ab）Maidenhead 网格'); return; }
    if (call && call !== myCall.trim().toUpperCase()) { setMyCall(call); }
    if (grid && grid !== myGrid.trim().toUpperCase()) { setMyGrid(grid); }
    setProfile({ callsign: call, grid, name: myName.trim() || user.displayName || '', qth: myQth.trim() });
    notify('站台设置已保存，将在新增 QSO 与 FT8/FT4 中自动带入', 'ok');
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api) return;
    setPasswordError('');
    if (!currentPassword) { setPasswordError('请输入当前密码'); return; }
    if (newPassword.length < 8) { setPasswordError('新密码长度至少 8 位'); return; }
    if (newPassword !== confirmPassword) { setPasswordError('两次输入的新密码不一致'); return; }
    setPasswordBusy(true);
    try {
      await api.post('/api/me/password', { currentPassword, newPassword }, 20000);
      notify('密码已修改；其他设备上的登录已失效', 'ok');
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
    } catch (err) {
      setPasswordError(errorText(err));
    } finally {
      setPasswordBusy(false);
    }
  };

  const checkUpdate = useCallback(async () => {
    if (!session) return;
    setUpdateBusy(true); setUpdateError('');
    const platform = currentUpdatePlatform();
    if (!platform) {
      setUpdateError('当前浏览器环境无法识别平台，请直接向管理员获取最新安装包。');
      setUpdateBusy(false);
      return;
    }
    try {
      const latest = await fetchLatestVersion(session.serverUrl, platform);
      const newer = Boolean(latest && compareVersions(latest.version, APP_VERSION) > 0);
      setUpdateResult({ checked: true, latest, newer });
    } catch (err) {
      setUpdateError(errorText(err));
      setUpdateResult(null);
    } finally {
      setUpdateBusy(false);
    }
  }, [session]);

  const logout = async () => {
    await auth.signOut();
  };

  const copy = async (text: string, label: string) => {
    const ok = await copyText(text);
    notify(ok ? `已复制${label}` : '复制失败，请手动选择文本', ok ? 'ok' : 'err');
  };

  const updatePlatform = currentUpdatePlatform();

  return (
    <>
      <div className="topbar">
        <div><h1>设置</h1><p>站台信息、账户安全、奖项统计口径与客户端更新。</p></div>
      </div>

      <div className="settings-grid">
        <div className="stack">
          <div className="card settings-card">
            <div className="card-title"><h3><User size={16} />账户信息</h3><span className={`pill ${session.offlineSession ? 'amber' : 'green'}`}>{session.offlineSession ? '离线会话' : '已登录'}</span></div>
            <div className="account-banner">
              <div className="avatar lg">{user.displayName?.slice(0, 1).toUpperCase() || user.username.slice(0, 1).toUpperCase()}</div>
              <div><strong>{user.displayName || user.username}</strong><span className="faint small">@{user.username}{user.callsign ? ` · ${user.callsign}` : ''}</span></div>
            </div>
            <div className="account-rows">
              <div><span>账户 ID（加好友用）</span><strong className="mono">{user.id}</strong><button className="icon-btn sm" title="复制账户 ID" onClick={() => void copy(user.id, '账户 ID')}><Copy size={13} /></button></div>
              <div><span>登录名</span><strong className="mono">{user.username}</strong><button className="icon-btn sm" title="复制登录名" onClick={() => void copy(user.username, '登录名')}><Copy size={13} /></button></div>
              <div><span>账号标签</span><strong>{userRoleLabel(user.role)}</strong></div>
              <div><span>服务器</span><strong className="mono" style={{ wordBreak: 'break-all' }}>{session.serverUrl}</strong></div>
              <div><span>登录有效期至</span><strong>{new Date(session.expiresAt).toLocaleString('zh-CN', { hour12: false })}</strong></div>
            </div>
            <div className="btn-row">
              <button className="btn danger" onClick={() => void logout()}><LogOut size={15} />退出登录</button>
              <span className="faint small">退出后本地日志仍保留在设备中，重新登录同一账户即可继续使用。</span>
            </div>
            <div className="form-hint-box">听波日志不开放公开注册。需要新账户或重置密码，请联系管理员在管理后台操作。账户 ID 是好友系统唯一可查找的标识。</div>
          </div>

          <div className="card settings-card">
            <div className="card-title"><h3><Radio size={16} />站台设置</h3><span className="hint">用于新增 QSO 与数字模式</span></div>
            <div className="form-grid cols-2">
              <div className="field"><label htmlFor="set-call">本站呼号</label><input id="set-call" className="input mono" placeholder="例如 BA4IIT" value={myCall} onChange={(e) => setMyCall(e.target.value.toUpperCase().replace(/\s+/g, ''))} autoCapitalize="characters" spellCheck={false} /></div>
              <div className="field"><label htmlFor="set-grid">本站网格（Maidenhead）</label><input id="set-grid" className="input mono" placeholder="例如 PM95 或 PM95ab" value={myGrid} onChange={(e) => setMyGrid(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8))} autoCapitalize="characters" spellCheck={false} /></div>
              <div className="field"><label htmlFor="set-name">姓名 / 昵称</label><input id="set-name" className="input" placeholder="显示在概览与 FT8 CQ 中可选" value={myName} onChange={(e) => setMyName(e.target.value)} /></div>
              <div className="field"><label htmlFor="set-qth">QTH（所在地）</label><input id="set-qth" className="input" placeholder="例如 Beijing" value={myQth} onChange={(e) => setMyQth(e.target.value)} /></div>
            </div>
            {profileError && <div className="form-error">{profileError}</div>}
            <div className="btn-row"><button className="btn primary" onClick={saveProfile}><Save size={14} />保存站台设置</button><span className="faint small">本站呼号与网格会保存到本机并同步到服务器，不会修改管理员账户资料。</span></div>
            <div className="form-hint-box"><MapPin size={13} style={{ verticalAlign: -2, marginRight: 4 }} />FT8/FT4 使用 4 位网格（如 PM95）；完整 6 位网格可用于 VUCC 与 QSL 信息。呼号与网格是 FT8/FT4 发射的必要条件。</div>
          </div>

          <div className="card settings-card">
            <div className="card-title"><h3><Lock size={16} />修改密码</h3></div>
            {passwordError && <div className="form-error">{passwordError}</div>}
            <form onSubmit={changePassword}>
              <div className="form-grid cols-3">
                <div className="field"><label htmlFor="pw-current">当前密码</label><input id="pw-current" className="input" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} /></div>
                <div className="field"><label htmlFor="pw-new">新密码（至少 8 位）</label><input id="pw-new" className="input" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} /></div>
                <div className="field"><label htmlFor="pw-confirm">确认新密码</label><input id="pw-confirm" className="input" type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} /></div>
              </div>
              <button className="btn primary" type="submit" disabled={passwordBusy}><Lock size={14} />{passwordBusy ? '保存中…' : '修改密码'}</button>
              <div className="form-hint-box">修改成功后，当前设备的登录保持有效，其他设备上的该账户会话会立即失效。如果忘记当前密码，请联系管理员在后台重置。</div>
            </form>
          </div>
        </div>

        <div className="stack">
          <div className="card settings-card">
            <div className="card-title">
              <h3><Server size={16} />日志服务器存储</h3>
              <span className={`pill ${serverSync.status === 'error' ? 'red' : serverSync.status === 'syncing' ? 'amber' : serverSync.status === 'synced' ? 'green' : 'neutral'}`}>
                {serverSync.status === 'syncing' ? '同步中' : serverSync.status === 'error' ? '同步异常' : serverSync.status === 'synced' ? '已同步' : '待同步'}
              </span>
            </div>
            <div className="pref-row">
              <div><strong>本机 + 服务器双存</strong><small>日志同时自动保存在本机和部署的服务器中；离线时继续写本机，恢复网络后自动补传并合并其他设备的修改。</small></div>
              <button className="btn primary" onClick={() => void syncNow()} disabled={serverSync.status === 'syncing'}><RefreshCw size={14} className={serverSync.status === 'syncing' ? 'spin' : ''} />立即同步</button>
            </div>
            <div className="about-meta">
              <div><span>服务器地址</span><strong style={{ wordBreak: 'break-all' }}>{session.serverUrl}</strong></div>
              <div><span>最近同步</span><strong>{serverSync.lastSyncedAt ? new Date(serverSync.lastSyncedAt).toLocaleString('zh-CN', { hour12: false }) : '尚未同步'}</strong></div>
              <div><span>服务器版本</span><strong>{serverSync.revision ? `#${serverSync.revision}` : '—'}</strong></div>
            </div>
            {serverSync.error && <div className="form-error" style={{ marginTop: 10 }}>{serverSync.error}</div>}
            <div className="form-hint-box">QSO、日志本、站台资料、偏好与奖项标记会同步到当前账户的服务器存储。Wavelog / Cloudlog 的 API Key 只保存在本机，不会上传。服务器日志位于部署的 SQLite 数据库中。</div>
          </div>

          <div className="card settings-card">
            <div className="card-title"><h3><ShieldCheck size={16} />奖项与数字模式</h3></div>
            <div className="pref-row">
              <div><strong>eQSL 确认计入奖项进度</strong><small>默认关闭：DXCC、WAS、VUCC 等 ARRL 奖项通常只采信纸质卡片与 LoTW；打开后会在本地统计中额外纳入 eQSL 确认，仅用于个人追踪参考。</small></div>
              <label className="switch"><input type="checkbox" checked={Boolean(data.preferences.awardAcceptEqsl)} onChange={(e) => { setPreference('awardAcceptEqsl', e.target.checked); notify(e.target.checked ? '奖项统计已额外计入 eQSL 确认' : '奖项统计已恢复为纸质卡片 / LoTW 口径', 'info'); }} /><span /></label>
            </div>
            <div className="pref-row">
              <div><strong>VUCC 网格精度</strong><small>VUCC 按单一波段统计网格数量。4 位网格（默认）把 6 位网格的前 4 位视为同一格；6 位模式更精细，但与 ARRL 基础 VUCC 口径可能不同。</small>
                <div className="segmented small" style={{ marginTop: 8 }}>
                  <button className={((data.preferences.vuccGridChars || 4) === 4) ? 'active' : ''} onClick={() => setPreference('vuccGridChars', 4)}>4 位网格</button>
                  <button className={(data.preferences.vuccGridChars === 6) ? 'active' : ''} onClick={() => setPreference('vuccGridChars', 6)}>6 位网格</button>
                </div>
              </div>
            </div>
            <div className="pref-row">
              <div><strong>FT8 / FT4 解码深度</strong><small>深度越高越能抄收弱信号，但解码耗时更长。标准（2）适合大多数电脑与手机；深度（3）在手机上可能接近占满一个 7.5 秒 FT4 时隙。</small>
                <select className="select" style={{ marginTop: 8, maxWidth: 220 }} value={data.preferences.ft8Depth || 2} onChange={(e) => setPreference('ft8Depth', Number(e.target.value) as 1 | 2 | 3)}>
                  <option value={1}>1 · 快速（BP）</option><option value={2}>2 · 标准（BP + OSD）</option><option value={3}>3 · 深度（A7 / AP）</option>
                </select>
              </div>
            </div>
            {session.features && Object.values(session.features).some((v) => v === false) && (
              <div className="form-hint-box"><Info size={13} style={{ verticalAlign: -2, marginRight: 4 }} />部分功能已被管理员关闭：{Object.entries(session.features).filter(([, v]) => v === false).map(([k]) => ({ ft8: 'FT8/FT4', cw: 'CW', sstv: 'SSTV', chat: '聊天', qsl: 'QSL', awards: '奖项', cloudSync: '云同步', adif: 'ADIF' } as Record<string, string>)[k] || k).join('、')}。</div>
            )}
          </div>

          <div className="card settings-card">
            <div className="card-title"><h3><Download size={16} />软件更新</h3><span className="pill neutral">当前版本 v{APP_VERSION}</span></div>
            <div className="update-row">
              <div><span className="faint small">运行平台</span><strong>{updatePlatform ? PLATFORM_LABEL[updatePlatform] || updatePlatform : '网页 / 未知平台'}</strong></div>
              <button className="btn primary" onClick={() => void checkUpdate()} disabled={updateBusy}><RefreshCw size={14} className={updateBusy ? 'spin' : ''} />{updateBusy ? '检查中…' : '检查更新'}</button>
            </div>
            {updateError && <div className="form-error" style={{ marginTop: 10 }}>{updateError}</div>}
            {updateResult?.checked && (
              <div className={`update-result ${updateResult.newer ? 'has-update' : ''}`}>
                {updateResult.latest ? (
                  <>
                    <div className="update-result-head"><strong>{updateResult.newer ? `发现新版本 v${updateResult.latest.version}` : `已是最新版本（v${updateResult.latest.version}）`}</strong>{updateResult.latest.forceUpdate && updateResult.newer && <span className="pill red">强制更新</span>}</div>
                    {updateResult.latest.releaseNotes && <p className="update-notes">{updateResult.latest.releaseNotes}</p>}
                    {updateResult.newer && updateResult.latest.downloadUrl && (
                      <button className="btn primary" onClick={() => void openExternalUrl(updateResult.latest!.downloadUrl!)}><Download size={15} />下载 v{updateResult.latest.version}（{PLATFORM_LABEL[updateResult.latest.platform] || updateResult.latest.platform}）</button>
                    )}
                    {updateResult.newer && !updateResult.latest.downloadUrl && <div className="form-hint-box">管理员尚未为该版本设置下载地址，请联系管理员。</div>}
                    {updateResult.latest.publishedAt && <div className="faint small" style={{ marginTop: 8 }}>发布时间：{new Date(updateResult.latest.publishedAt).toLocaleString('zh-CN', { hour12: false })}</div>}
                  </>
                ) : (
                  <div><CheckCircle2 size={15} style={{ verticalAlign: -3, marginRight: 6, color: 'var(--green)' }} />服务端还没有发布适用于 {updatePlatform ? PLATFORM_LABEL[updatePlatform] : '当前平台'} 的安装包。当前安装包可继续使用。</div>
                )}
              </div>
            )}
            <div className="form-hint-box">更新由听波日志服务端发布。桌面端点击下载会用系统浏览器打开；Android 端会打开浏览器下载 APK 并交由系统安装；iOS 端会打开管理员提供的 App Store / TestFlight / 安装包链接。管理员可在后台“版本发布”中发布新版本、填写更新说明与强制更新标记。Web/PWA 版会随服务器更新自动生效。</div>
          </div>

          <div className="card settings-card about-card">
            <div className="card-title"><h3><Globe size={16} />关于听波日志</h3><span className="pill green">v{APP_VERSION}</span></div>
            <div className="about-brand"><div className="logo-tile"><ShieldCheck size={22} color="#04202a" /></div><div><strong>听波日志 · TingboLog</strong><span className="faint small">业余无线电通联日志 · Android / iOS / Windows / macOS / Linux / Web</span></div></div>
            <p className="about-desc">为业余无线电爱好者设计的本地优先、支持服务器双存的日志软件：QSO 录入与编辑、ADIF 3.1.4 完整字段保真、日志检索与“曾通联”提示、纸质卡片与电子 QSL 管理、DXCC / WAS / WAZ / WPX / VUCC / IOTA 奖项追踪，以及内置的 FT8/FT4、CW 与 SSTV 工具。</p>
            <div className="about-links">
              <button className="btn" onClick={() => void openExternalUrl(APP_REPO_URL)}><ExternalLink size={14} />GitHub 仓库</button>
              <button className="btn" onClick={() => void openExternalUrl(`${APP_REPO_URL}/blob/main/LICENSE`)}><ShieldCheck size={14} />开源许可证</button>
              <button className="btn" onClick={() => void copy(`${APP_REPO_URL}`, '仓库地址')}><Copy size={14} />复制仓库地址</button>
            </div>
            <div className="about-meta">
              <div><span>开源许可证</span><strong>GNU GPL-3.0-or-later</strong></div>
              <div><span>数据存储</span><strong>本机 + 服务器双存（按账户隔离）</strong></div>
              <div><span>服务端</span><strong>{session.serverUrl}</strong></div>
              <div><span>构建版本</span><strong className="mono">{APP_VERSION}</strong></div>
            </div>
            <div className="form-hint-box">本软件按 GPL-3.0-or-later 发布，不含任何担保。内置的 FT8/FT4 编解码使用 GPL-3.0 的 @e04/ft8ts（WSJT-X 算法的 TypeScript 移植）；呼号识别使用 MIT 许可的 @ham2k 数据集；详见仓库 NOTICE 与 THIRD_PARTY 文件。</div>
          </div>
        </div>
      </div>
    </>
  );
}

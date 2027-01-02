import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Ban, CheckCircle2, RefreshCw, Send, UserPlus } from 'lucide-react';
import { LICENSE_LEVEL_OPTIONS } from '@tingbo/core';
import {
  errorText, fetchBannedUsers, normalizeServerUrl, submitBanAppeal, submitRegistrationApplication, type BannedUserPublic,
} from '../api';
import { Modal, Spinner, formatLocalTime, notify } from '../ui';

export type PublicAccessMode = 'register' | 'appeal' | 'banned';

export function PublicAccessModal({
  initialMode, initialServerUrl, initialUsername, onClose,
}: {
  initialMode: PublicAccessMode;
  initialServerUrl: string;
  initialUsername?: string;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<PublicAccessMode>(initialMode);
  const [serverUrl, setServerUrl] = useState(initialServerUrl || 'http://127.0.0.1:8787');
  const [banned, setBanned] = useState<BannedUserPublic[]>([]);
  const [bannedLoading, setBannedLoading] = useState(false);
  const [bannedError, setBannedError] = useState('');
  const [bannedChanged, setBannedChanged] = useState(0);

  const [reg, setReg] = useState({
    username: '', callsign: '', licenseLevel: 'A类', licenseNumber: '', callsignNumber: '', password: '', confirmPassword: '',
  });
  const [regBusy, setRegBusy] = useState(false);
  const [regError, setRegError] = useState('');
  const [regSuccess, setRegSuccess] = useState('');

  const [appealUser, setAppealUser] = useState(initialUsername || '');
  const [appealCallsign, setAppealCallsign] = useState('');
  const [appealReason, setAppealReason] = useState('');
  const [appealBusy, setAppealBusy] = useState(false);
  const [appealError, setAppealError] = useState('');
  const [appealSuccess, setAppealSuccess] = useState('');

  const loadBanned = useCallback(async () => {
    setBannedLoading(true);
    setBannedError('');
    try {
      const res = await fetchBannedUsers(serverUrl);
      setBanned(res.banned || []);
    } catch (err) {
      setBannedError(errorText(err));
    } finally {
      setBannedLoading(false);
    }
  }, [serverUrl]);

  useEffect(() => {
    if (mode === 'banned') void loadBanned();
  }, [mode, bannedChanged, loadBanned]);

  const changeMode = (next: PublicAccessMode) => {
    setMode(next);
    setRegError(''); setRegSuccess('');
    setAppealError(''); setAppealSuccess('');
    setBannedError('');
  };

  const submitRegistration = async (e: FormEvent) => {
    e.preventDefault();
    if (regBusy) return;
    setRegError('');
    setRegSuccess('');
    if (!reg.username.trim()) { setRegError('请输入账户名称'); return; }
    if (!reg.callsign.trim()) { setRegError('请输入呼号'); return; }
    if (!reg.licenseNumber.trim() || !reg.callsignNumber.trim()) { setRegError('请填写操作证编号和呼号编号'); return; }
    if (reg.password.length < 8) { setRegError('密码长度至少 8 位'); return; }
    if (reg.password !== reg.confirmPassword) { setRegError('两次输入的密码不一致'); return; }
    setRegBusy(true);
    try {
      const res = await submitRegistrationApplication(serverUrl, {
        username: reg.username.trim(), callsign: reg.callsign.trim().toUpperCase(),
        licenseLevel: reg.licenseLevel, licenseNumber: reg.licenseNumber.trim(),
        callsignNumber: reg.callsignNumber.trim(), password: reg.password, confirmPassword: reg.confirmPassword,
      });
      const msg = res.message || '注册申请已提交，等待管理员审核。';
      setRegSuccess(msg);
      notify(msg, 'ok');
      setReg({ username: '', callsign: '', licenseLevel: 'A类', licenseNumber: '', callsignNumber: '', password: '', confirmPassword: '' });
    } catch (err) {
      setRegError(errorText(err));
    } finally {
      setRegBusy(false);
    }
  };

  const submitAppeal = async (e: FormEvent) => {
    e.preventDefault();
    if (appealBusy) return;
    setAppealError('');
    setAppealSuccess('');
    if (!appealUser.trim()) { setAppealError('请输入被封禁账户的账户名称'); return; }
    if (appealReason.trim().length < 6) { setAppealError('请填写至少 6 个字符的申诉理由'); return; }
    setAppealBusy(true);
    try {
      const res = await submitBanAppeal(serverUrl, {
        username: appealUser.trim(), callsign: appealCallsign.trim().toUpperCase() || undefined, reason: appealReason.trim(),
      });
      const msg = res.message || '申诉已提交，等待管理员审核。';
      setAppealSuccess(msg);
      notify(msg, 'ok');
      setAppealReason('');
    } catch (err) {
      setAppealError(errorText(err));
    } finally {
      setAppealBusy(false);
    }
  };

  const serverValid = Boolean(normalizeServerUrl(serverUrl));

  return (
    <Modal
      title="账户服务"
      subtitle="申请注册、提交封号申诉或查看小黑屋；这些页面不需要登录。"
      onClose={onClose}
      size="lg"
    >
      <div className="public-access-tabs" role="tablist" aria-label="账户服务">
        <button type="button" role="tab" aria-selected={mode === 'register'} className={`public-access-tab ${mode === 'register' ? 'active' : ''}`} onClick={() => changeMode('register')}>申请注册</button>
        <button type="button" role="tab" aria-selected={mode === 'appeal'} className={`public-access-tab ${mode === 'appeal' ? 'active' : ''}`} onClick={() => changeMode('appeal')}>封号申诉</button>
        <button type="button" role="tab" aria-selected={mode === 'banned'} className={`public-access-tab ${mode === 'banned' ? 'active' : ''}`} onClick={() => changeMode('banned')}>小黑屋</button>
      </div>

      <div className="field" style={{ marginBottom: 14 }}>
        <label htmlFor="public-server">服务器地址</label>
        <input id="public-server" className="input" value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} placeholder="http://服务器IP" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
        <div className="field-hint">填写管理员提供的听波日志服务器地址。提交注册申请、申诉和查看小黑屋都使用该地址。</div>
      </div>

      {mode === 'register' && (
        <form onSubmit={submitRegistration}>
          <h3 className="public-form-title">提交注册申请</h3>
          <p className="field-hint" style={{ marginTop: 0 }}>提交后由后台管理员审核并开通账户；请填写真实信息，账户名称通过审核后将作为登录名。</p>
          {regError && <div className="form-error">{regError}</div>}
          {regSuccess && <div className="form-note-box public-success"><CheckCircle2 size={15} />{regSuccess}</div>}
          <div className="form-grid cols-2">
            <div className="field"><label>账户名称 <strong>*</strong></label><input className="input" autoCapitalize="none" autoCorrect="off" value={reg.username} onChange={(e) => setReg({ ...reg, username: e.target.value })} placeholder="字母开头，3–24 位" disabled={regBusy} /></div>
            <div className="field"><label>呼号 <strong>*</strong></label><input className="input" value={reg.callsign} onChange={(e) => setReg({ ...reg, callsign: e.target.value.toUpperCase() })} placeholder="例如 BA4IIT" disabled={regBusy} /></div>
            <div className="field"><label>操作证等级 <strong>*</strong></label><select className="select" value={reg.licenseLevel} onChange={(e) => setReg({ ...reg, licenseLevel: e.target.value })} disabled={regBusy}>{LICENSE_LEVEL_OPTIONS.map((v) => <option key={v} value={v}>{v}</option>)}</select></div>
            <div className="field"><label>操作证编号 <strong>*</strong></label><input className="input" value={reg.licenseNumber} onChange={(e) => setReg({ ...reg, licenseNumber: e.target.value })} placeholder="填写操作证编号" disabled={regBusy} /></div>
            <div className="field"><label>呼号编号 <strong>*</strong></label><input className="input" value={reg.callsignNumber} onChange={(e) => setReg({ ...reg, callsignNumber: e.target.value })} placeholder="填写呼号编号" disabled={regBusy} /></div>
            <div className="field"><label>密码 <strong>*</strong></label><input className="input" type="password" autoComplete="new-password" value={reg.password} onChange={(e) => setReg({ ...reg, password: e.target.value })} placeholder="至少 8 位" disabled={regBusy} /></div>
            <div className="field"><label>确认密码 <strong>*</strong></label><input className="input" type="password" autoComplete="new-password" value={reg.confirmPassword} onChange={(e) => setReg({ ...reg, confirmPassword: e.target.value })} placeholder="再次输入密码" disabled={regBusy} /></div>
          </div>
          <div className="btn-row" style={{ marginTop: 14 }}>
            <button className="btn primary" type="submit" disabled={!serverValid || regBusy}><UserPlus size={15} />{regBusy ? '提交中…' : '提交注册申请'}</button>
          </div>
        </form>
      )}

      {mode === 'appeal' && (
        <form onSubmit={submitAppeal}>
          <h3 className="public-form-title">提交封号申诉</h3>
          <p className="field-hint" style={{ marginTop: 0 }}>如果你认为账户被误封，请填写账户名称和申诉理由；管理员审核通过后会解除封禁。</p>
          {appealError && <div className="form-error">{appealError}</div>}
          {appealSuccess && <div className="form-note-box public-success"><CheckCircle2 size={15} />{appealSuccess}</div>}
          <div className="form-grid cols-2">
            <div className="field"><label>账户名称 <strong>*</strong></label><input className="input" autoCapitalize="none" autoCorrect="off" value={appealUser} onChange={(e) => setAppealUser(e.target.value)} placeholder="被封禁账户的登录名" disabled={appealBusy} /></div>
            <div className="field"><label>呼号 <span className="field-hint">可选，用于核对身份</span></label><input className="input" value={appealCallsign} onChange={(e) => setAppealCallsign(e.target.value.toUpperCase())} placeholder="例如 BA4IIT" disabled={appealBusy} /></div>
          </div>
          <div className="field"><label>申诉理由 <strong>*</strong></label><textarea className="textarea" rows={5} maxLength={2000} value={appealReason} onChange={(e) => setAppealReason(e.target.value)} placeholder="请说明你认为被误封的原因，以及账号使用情况。" disabled={appealBusy} /></div>
          <div className="btn-row" style={{ marginTop: 10 }}>
            <button className="btn primary" type="submit" disabled={!serverValid || appealBusy}><Send size={15} />{appealBusy ? '提交中…' : '提交申诉'}</button>
          </div>
        </form>
      )}

      {mode === 'banned' && (
        <div>
          <div className="card-title" style={{ marginTop: 0 }}><h3><Ban size={16} />小黑屋</h3><button className="btn sm" onClick={() => setBannedChanged((n) => n + 1)} disabled={bannedLoading}><RefreshCw size={14} />刷新</button></div>
          <p className="field-hint">这里展示当前被封禁的账户和封禁理由。封禁账户可在“封号申诉”中提交申诉。</p>
          {bannedError && <div className="form-error">{bannedError}</div>}
          {bannedLoading ? <Spinner label="正在读取小黑屋…" /> : banned.length === 0 ? (
            <div className="empty-inline faint small">小黑屋里目前没有账户。请继续保持良好的通联礼仪。</div>
          ) : (
            <div className="blackroom-list">
              {banned.map((item) => (
                <div className="blackroom-item" key={`${item.username}:${item.bannedAt || ''}`}>
                  <div className="blackroom-mark"><Ban size={17} /></div>
                  <div className="blackroom-info">
                    <strong>{item.callsign || item.displayName || item.username}<span className="faint small">　@{item.username}</span></strong>
                    <span>{item.reason}</span>
                    {item.bannedAt && <em className="faint tiny">封禁时间：{formatLocalTime(item.bannedAt)}</em>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

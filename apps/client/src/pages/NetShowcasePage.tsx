import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  CalendarClock, CheckCircle2, Copy, ExternalLink, FileText, Link2, Pencil, Plus, RadioTower, RefreshCw, Trash2, Upload, Users,
} from 'lucide-react';
import {
  errorText, type CertificateRequest, type CertificateTemplate, type NetSession, type NetShowcase,
} from '../api';
import { useAuth } from '../state';
import { ConfirmModal, EmptyState, Modal, Spinner, copyText, formatLocalTime, notify } from '../ui';
import { openExternalUrl } from '../platform';

function defaultTitle(session: NetSession): string {
  return `${session.relayCallsign} 业余中继台点名活动`;
}

function formatSize(bytes?: number): string {
  if (!bytes && bytes !== 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

interface ShowcaseForm {
  title: string;
  description: string;
  templateId: string;
  published: boolean;
}

export function NetShowcasePage() {
  const { api, session, online } = useAuth();
  const [sessions, setSessions] = useState<NetSession[]>([]);
  const [showcases, setShowcases] = useState<NetShowcase[]>([]);
  const [templates, setTemplates] = useState<CertificateTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modal, setModal] = useState<{ session: NetSession; showcase?: NetShowcase } | null>(null);
  const [form, setForm] = useState<ShowcaseForm>({ title: '', description: '', templateId: '', published: true });
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [templateFile, setTemplateFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [deleteTemplate, setDeleteTemplate] = useState<CertificateTemplate | null>(null);
  const [deletingTemplate, setDeletingTemplate] = useState(false);
  const [requestsFor, setRequestsFor] = useState<NetShowcase | null>(null);
  const [requests, setRequests] = useState<CertificateRequest[]>([]);
  const [requestsLoading, setRequestsLoading] = useState(false);
  const [requestsError, setRequestsError] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const role = session?.user.role || 'member';
  const canUse = role === 'relay';
  const showcaseBySession = useMemo(() => {
    const map = new Map<string, NetShowcase>();
    for (const s of showcases) map.set(s.sessionId, s);
    return map;
  }, [showcases]);

  const load = useCallback(async (silent = false) => {
    if (!api || !canUse) { setLoading(false); return; }
    if (!silent) setLoading(true);
    try {
      const [sessionRes, showcaseRes, templateRes] = await Promise.all([
        api.get<{ sessions: NetSession[] }>('/api/net-sessions?status=completed', 30000),
        api.get<{ showcases: NetShowcase[] }>('/api/net-showcases', 30000),
        api.get<{ templates: CertificateTemplate[] }>('/api/certificate-templates', 30000),
      ]);
      setSessions(sessionRes.sessions || []);
      setShowcases(showcaseRes.showcases || []);
      setTemplates(templateRes.templates || []);
      setError('');
    } catch (err) {
      if (!silent) setError(errorText(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [api, canUse]);

  useEffect(() => { void load(); }, [load]);

  const openShowcase = (session: NetSession, existing?: NetShowcase) => {
    setForm({
      title: existing?.title || defaultTitle(session),
      description: existing?.description || '',
      templateId: existing?.templateId || '',
      published: existing?.published ?? true,
    });
    setFormError('');
    setModal({ session, showcase: existing });
  };

  const saveShowcase = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!api || !modal || saving) return;
    setFormError('');
    if (!form.title.trim()) { setFormError('请输入展示名称'); return; }
    setSaving(true);
    try {
      if (modal.showcase) {
        await api.patch(`/api/net-showcases/${encodeURIComponent(modal.showcase.id)}`, {
          title: form.title.trim(),
          description: form.description.trim(),
          templateId: form.templateId || null,
          published: form.published,
        }, 30000);
      } else {
        await api.post('/api/net-showcases', {
          sessionId: modal.session.id,
          title: form.title.trim(),
          description: form.description.trim(),
          templateId: form.templateId || null,
          published: form.published,
        }, 30000);
      }
      setModal(null);
      await load(true);
      notify(modal.showcase ? '展示已更新' : '台网展示已发布，公网链接已生成', 'ok');
    } catch (err) {
      setFormError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const togglePublished = async (showcase: NetShowcase) => {
    if (!api || togglingId) return;
    setTogglingId(showcase.id);
    try {
      await api.patch(`/api/net-showcases/${encodeURIComponent(showcase.id)}`, { published: !showcase.published }, 30000);
      await load(true);
      notify(showcase.published ? '展示已隐藏，公开链接暂停访问' : '展示已重新发布', 'ok');
    } catch (err) {
      notify(errorText(err), 'err');
    } finally {
      setTogglingId('');
    }
  };

  const uploadTemplate = async (e: FormEvent) => {
    e.preventDefault();
    if (!api || uploading) return;
    setUploadError('');
    if (!templateFile) { setUploadError('请选择证书模板图片（PNG / JPG / WebP）'); return; }
    if (templateFile.size > 8 * 1024 * 1024) { setUploadError('模板图片不能超过 8 MB'); return; }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('name', templateName.trim() || templateFile.name.replace(/\.[^.]+$/, ''));
      fd.append('file', templateFile);
      await api.request('/api/certificate-templates', { method: 'POST', formData: fd, timeoutMs: 60000 });
      setTemplateName('');
      setTemplateFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await load(true);
      notify('证书模板已上传', 'ok');
    } catch (err) {
      setUploadError(errorText(err));
    } finally {
      setUploading(false);
    }
  };

  const removeTemplate = async () => {
    if (!api || !deleteTemplate || deletingTemplate) return;
    setDeletingTemplate(true);
    try {
      await api.delete(`/api/certificate-templates/${encodeURIComponent(deleteTemplate.id)}`);
      setDeleteTemplate(null);
      await load(true);
      notify('证书模板已删除', 'ok');
    } catch (err) {
      notify(errorText(err), 'err');
    } finally {
      setDeletingTemplate(false);
    }
  };

  const openRequests = async (showcase: NetShowcase) => {
    if (!api) return;
    setRequestsFor(showcase);
    setRequests([]);
    setRequestsError('');
    setRequestsLoading(true);
    try {
      const res = await api.get<{ requests: CertificateRequest[] }>(`/api/net-showcases/${encodeURIComponent(showcase.id)}/certificate-requests`, 30000);
      setRequests(res.requests || []);
    } catch (err) {
      setRequestsError(errorText(err));
    } finally {
      setRequestsLoading(false);
    }
  };

  const copyLink = async (url: string) => {
    const ok = await copyText(url);
    notify(ok ? '展示链接已复制' : '复制失败，请手动复制链接', ok ? 'ok' : 'err');
  };

  if (!canUse) {
    return (
      <>
        <div className="topbar"><div><h1>台网展示</h1><p>从已完成的点名活动中选择展示，并生成可分享的台网点名网页链接。</p></div></div>
        <div className="card"><EmptyState icon={<RadioTower size={28} />} title="当前账户不能发布台网展示" text="只有中继台专用账户可以从自己完成的中继台点名活动中选择展示。" /></div>
      </>
    );
  }

  return (
    <>
      <div className="topbar">
        <div>
          <h1>台网展示</h1>
          <p>从已完成的点名活动中选择一场展示，生成公开链接；参与者可以在展示页查询点名登记信息并自动申请通联证书。管理员或中继台专用账户可以上传证书模板。</p>
        </div>
        <div className="btn-row">
          <button className="btn sm" onClick={() => void load()} disabled={!online || loading}><RefreshCw size={14} />刷新</button>
        </div>
      </div>
      {error && <div className="app-banner red"><span>{error}</span></div>}
      {!online && <div className="soft-banner amber"><span>当前离线，发布展示和上传模板需要连接服务器。</span></div>}

      <div className="card">
        <div className="card-title"><h3><RadioTower size={16} />已完成的点名活动</h3><span className="hint">选择一场生成公开台网展示</span></div>
        {loading && sessions.length === 0 ? <Spinner label="正在读取已完成点名…" /> : sessions.length === 0 ? (
          <EmptyState icon={<RadioTower size={26} />} title="还没有已完成的点名活动" text="结束一场台网点名后，才能在这里选择并发布展示。" />
        ) : (
          <div className="net-showcase-session-list">
            {sessions.map((session) => {
              const showcase = showcaseBySession.get(session.id);
              return (
                <article key={session.id} className="net-showcase-session">
                  <div className="net-showcase-session-main">
                    <div className="net-showcase-session-title">
                      <strong>{showcase?.title || defaultTitle(session)}</strong>
                      {showcase ? <span className={`pill ${showcase.published ? 'green' : 'amber'}`}>{showcase.published ? '展示中' : '已隐藏'}</span> : <span className="pill blue">未生成展示</span>}
                    </div>
                    <div className="faint small"><CalendarClock size={12} /> 开始 {formatLocalTime(session.startTime)} · 登记 {session.entryCount ?? 0} 台 · 主控 {session.controlOps.join('、')}</div>
                    {showcase && (
                      <div className="net-showcase-link">
                        <Link2 size={13} /><a href={showcase.publicUrl} onClick={(e) => { e.preventDefault(); void openExternalUrl(showcase.publicUrl); }}>{showcase.publicUrl}</a>
                      </div>
                    )}
                    {showcase && <div className="faint small">证书模板：{showcase.templateName || '系统内置 / 默认模板'} · 证书申请 {showcase.certificateRequestCount} 份</div>}
                  </div>
                  <div className="net-showcase-session-actions">
                    {!showcase && <button className="btn primary sm" onClick={() => openShowcase(session)} disabled={!online}><Plus size={14} />生成展示</button>}
                    {showcase && (
                      <>
                        <button className="btn sm" onClick={() => void copyLink(showcase.publicUrl)}><Copy size={13} />复制链接</button>
                        <button className="btn sm ghost" onClick={() => void openExternalUrl(showcase.publicUrl)}><ExternalLink size={13} />打开页面</button>
                        <button className="btn sm ghost" onClick={() => openShowcase(session, showcase)} disabled={!online}><Pencil size={13} />编辑</button>
                        <button className="btn sm ghost" onClick={() => void openRequests(showcase)}><FileText size={13} />证书申请 {showcase.certificateRequestCount}</button>
                        <button className="btn sm ghost" onClick={() => void togglePublished(showcase)} disabled={!online || togglingId === showcase.id}>{showcase.published ? '隐藏展示' : '重新发布'}</button>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-title"><h3><FileText size={16} />证书模板</h3><span className="hint">管理员上传的是全局模板；中继账户上传的是专属模板</span></div>
        <div className="net-template-upload">
          <form onSubmit={uploadTemplate} className="net-template-form">
            {uploadError && <div className="form-error">{uploadError}</div>}
            <div className="form-grid cols-2">
              <div className="field"><label>模板名称</label><input className="input" value={templateName} onChange={(e) => setTemplateName(e.target.value)} placeholder="例如 2027 台网纪念证书" disabled={uploading} /></div>
              <div className="field"><label>模板图片 <span className="field-hint">PNG / JPG / WebP，不超过 8 MB</span></label><input ref={fileInputRef} className="input" type="file" accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp" onChange={(e) => setTemplateFile(e.target.files?.[0] || null)} disabled={uploading} /></div>
            </div>
            <div className="btn-row"><button className="btn primary sm" type="submit" disabled={!online || uploading || !templateFile}><Upload size={14} />{uploading ? '上传中…' : '上传证书模板'}</button><span className="faint small">建议横版 1600×1131，中央留出浅色空白区域；证书内容会自动叠加。</span></div>
          </form>
        </div>
        {loading && templates.length === 0 ? <Spinner label="正在读取模板…" /> : templates.length === 0 ? (
          <div className="empty-inline faint small">目前没有上传的证书模板，证书会使用系统内置版式。</div>
        ) : (
          <div className="net-template-list">
            {templates.map((template) => (
              <div key={template.id} className="net-template-item">
                <div className="net-template-icon"><FileText size={20} /></div>
                <div className="net-template-info">
                  <strong>{template.name}</strong>
                  <span className="faint small">{template.isGlobal ? '全局模板' : '我的模板'} · {template.createdBy || template.ownerName || '—'} · {formatSize(template.size)}</span>
                </div>
                {!template.isGlobal && <button className="icon-btn sm" title="删除模板" onClick={() => setDeleteTemplate(template)} disabled={!online}><Trash2 size={14} /></button>}
              </div>
            ))}
          </div>
        )}
      </div>

      {modal && (
        <Modal title={modal.showcase ? '编辑台网展示' : '生成台网展示'} subtitle={`${modal.session.relayCallsign} · ${formatLocalTime(modal.session.startTime)}`} onClose={() => { if (!saving) setModal(null); }} size="md"
          footer={<><button className="btn ghost" onClick={() => setModal(null)} disabled={saving}>取消</button><button className="btn primary" onClick={() => void saveShowcase()} disabled={!online || saving}>{saving ? '保存中…' : modal.showcase ? '保存展示' : '生成展示'}</button></>}>
          {formError && <div className="form-error">{formError}</div>}
          <form onSubmit={saveShowcase}>
            <div className="field"><label>本场点名名称 <strong>*</strong></label><input className="input" maxLength={120} value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} placeholder="公开展示页显示的标题" disabled={saving} /></div>
            <div className="field"><label>展示说明 <span className="field-hint">可选</span></label><textarea className="textarea" rows={3} maxLength={2000} value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} placeholder="介绍本场点名活动、通联主题或补充说明" disabled={saving} /></div>
            <div className="field">
              <label>证书模板</label>
              <select className="select" value={form.templateId} onChange={(e) => setForm((p) => ({ ...p, templateId: e.target.value }))} disabled={saving}>
                <option value="">系统内置 / 默认模板</option>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name}{t.isGlobal ? '（全局）' : '（我的）'}</option>)}
              </select>
              <div className="field-hint">申请通联证书时使用所选模板背景，证书内容由本次点名登记信息自动生成。</div>
            </div>
            <label className="net-checkbox-row"><input type="checkbox" checked={form.published} onChange={(e) => setForm((p) => ({ ...p, published: e.target.checked }))} disabled={saving} /><span>生成后立即公开显示</span></label>
          </form>
        </Modal>
      )}

      {requestsFor && (
        <Modal title="通联证书申请" subtitle={requestsFor.title} onClose={() => setRequestsFor(null)} size="lg">
          {requestsLoading ? <Spinner label="正在读取证书申请…" /> : requestsError ? <div className="form-error">{requestsError}</div> : requests.length === 0 ? (
            <EmptyState icon={<FileText size={26} />} title="还没有通联证书申请" text="参与者打开台网展示页后可以按登记呼号自动申请证书。" />
          ) : (
            <div className="table-wrap"><table className="table"><thead><tr><th>证书编号</th><th>呼号</th><th>登记时间</th><th>签发时间</th></tr></thead><tbody>
              {requests.map((r) => <tr key={r.id}><td className="mono">{r.serial}</td><td><strong>{r.callsign}</strong></td><td className="faint small">{formatLocalTime(r.loggedAt)}</td><td className="faint small">{formatLocalTime(r.issuedAt)}</td></tr>)}
            </tbody></table></div>
          )}
        </Modal>
      )}

      {deleteTemplate && (
        <ConfirmModal title="删除证书模板？" danger confirmLabel="删除模板" busy={deletingTemplate}
          message={<><p>将删除模板文件，并取消使用该模板的展示关联；已生成的证书会回退到系统内置/默认模板。</p><p><strong>{deleteTemplate.name}</strong></p></>}
          onCancel={() => { if (!deletingTemplate) setDeleteTemplate(null); }} onConfirm={() => void removeTemplate()} />
      )}
    </>
  );
}

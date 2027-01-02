import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Copy, ExternalLink, FileText, Globe, RefreshCw, Trash2, Upload, X } from 'lucide-react';
import { api, copyText, errMessage, formatSize, formatTime, toast } from '../api';

type Tab = 'showcases' | 'templates' | 'requests';
function Modal({ title, subtitle, onClose, children, footer }: {
  title: string; subtitle?: string; onClose: () => void; children: ReactNode; footer?: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true">
        <div className="modal-head"><div><h3>{title}</h3>{subtitle && <p>{subtitle}</p>}</div><button className="icon-btn" onClick={onClose} aria-label="关闭"><X size={17} /></button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function NetShowcaseAdminPage() {
  const [tab, setTab] = useState<Tab>('showcases');
  const [showcases, setShowcases] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [templateModal, setTemplateModal] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [templateFile, setTemplateFile] = useState<File | null>(null);
  const [uploadError, setUploadError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [deleteTemplate, setDeleteTemplate] = useState<any>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError('');
    try {
      const [s, t, r] = await Promise.all([
        api('/api/admin/net-showcases'), api('/api/admin/certificate-templates'), api('/api/admin/certificate-requests?limit=300'),
      ]);
      setShowcases(s.showcases || []);
      setTemplates(t.templates || []);
      setRequests(r.requests || []);
    } catch (err) { setError(errMessage(err)); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const openTemplateModal = () => { setTemplateName(''); setTemplateFile(null); setUploadError(''); setTemplateModal(true); };
  const uploadTemplate = async (e: FormEvent) => {
    e.preventDefault();
    if (uploading) return;
    setUploadError('');
    if (!templateFile) { setUploadError('请选择模板图片'); return; }
    if (templateFile.size > 8 * 1024 * 1024) { setUploadError('模板图片不能超过 8 MB'); return; }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('name', templateName.trim() || templateFile.name.replace(/\.[^.]+$/, ''));
      fd.append('file', templateFile);
      await api('/api/admin/certificate-templates', { method: 'POST', formData: fd, timeoutMs: 60000 });
      toast('全局证书模板已上传', 'ok');
      setTemplateModal(false);
      await load(true);
    } catch (err) { setUploadError(errMessage(err)); }
    finally { setUploading(false); }
  };
  const deleteTemplateNow = async () => {
    if (!deleteTemplate || deleting) return;
    setDeleting(true);
    try {
      await api(`/api/admin/certificate-templates/${deleteTemplate.id}`, { method: 'DELETE' });
      toast('证书模板已删除', 'ok');
      setDeleteTemplate(null);
      await load(true);
    } catch (err) { toast(errMessage(err), 'err'); }
    finally { setDeleting(false); }
  };
  const togglePublished = async (showcase: any) => {
    try {
      await api(`/api/admin/net-showcases/${showcase.id}`, { method: 'PATCH', body: { published: !showcase.published } });
      toast(showcase.published ? '展示已隐藏' : '展示已重新发布', 'ok');
      await load(true);
    } catch (err) { toast(errMessage(err), 'err'); }
  };
  const copyUrl = async (url: string) => {
    const ok = await copyText(url);
    toast(ok ? '链接已复制' : '复制失败，请手动复制', ok ? 'ok' : 'err');
  };

  const counts = useMemo(() => ({
    showcases: showcases.length,
    published: showcases.filter((s) => s.published).length,
    templates: templates.length,
    requests: requests.length,
  }), [showcases, templates, requests]);

  return (
    <>
      <div className="topbar">
        <div><h1>台网展示</h1><p>查看中继账户发布的台网点名展示、管理证书模板与通联证书申请。管理员上传的模板为全局模板，中继账户也可以上传自己的专属模板。</p></div>
        <div className="top-actions"><button className="btn" onClick={() => void load()}><RefreshCw size={14} />刷新</button><button className="btn primary" onClick={openTemplateModal}><Upload size={14} />上传全局模板</button></div>
      </div>
      {error && <div className="form-error">{error}</div>}
      <div className="grid-stats">
        <div className="stat"><div className="label"><Globe size={14} />展示总数</div><div className="value">{counts.showcases}</div><div className="sub">共 {counts.published} 个公开展示</div></div>
        <div className="stat"><div className="label"><FileText size={14} />证书模板</div><div className="value">{counts.templates}</div><div className="sub">全局 + 中继账户上传</div></div>
        <div className="stat"><div className="label"><FileText size={14} />证书申请</div><div className="value">{counts.requests}</div><div className="sub">已自动签发</div></div>
      </div>
      <div className="toolbar">
        <button className={`btn small ${tab === 'showcases' ? 'primary' : 'ghost'}`} onClick={() => setTab('showcases')}>展示活动</button>
        <button className={`btn small ${tab === 'templates' ? 'primary' : 'ghost'}`} onClick={() => setTab('templates')}>证书模板</button>
        <button className={`btn small ${tab === 'requests' ? 'primary' : 'ghost'}`} onClick={() => setTab('requests')}>证书申请</button>
      </div>

      {tab === 'showcases' && (
        <div className="card">
          {loading && showcases.length === 0 ? <div className="empty">正在读取…</div> : showcases.length === 0 ? <div className="empty"><strong>还没有台网展示</strong><small>中继台专用账户完成点名后，可以在客户端“台网展示”中发布。</small></div> : (
            <div className="table-wrap"><table className="table"><thead><tr><th>展示名称</th><th>中继账户</th><th>点名信息</th><th>模板</th><th>状态</th><th>公开链接</th><th>证书</th><th>操作</th></tr></thead><tbody>
              {showcases.map((s) => <tr key={s.id}>
                <td><strong>{s.title}</strong><div className="faint small">{formatTime(s.createdAt)}</div></td>
                <td><strong>{s.owner?.displayName || s.owner?.username || '—'}</strong><div className="faint small">{s.owner?.callsign || '—'}</div></td>
                <td><div className="small">中继 {s.session?.relayCallsign || '—'}</div><div className="faint small">主控 {s.session?.controlOps?.join('、') || '—'}</div><div className="faint small">{formatTime(s.session?.startTime)} 开始</div></td>
                <td>{s.templateName || <span className="faint small">系统内置</span>}</td>
                <td>{s.published ? <span className="badge green">展示中</span> : <span className="badge amber">已隐藏</span>}</td>
                <td><button className="btn small" onClick={() => void copyUrl(s.publicUrl)}><Copy size={12} />复制</button><a className="btn small ghost" href={s.publicUrl} target="_blank" rel="noreferrer"><ExternalLink size={12} />打开</a></td>
                <td>{s.certificateRequestCount}</td>
                <td><button className="btn small" onClick={() => void togglePublished(s)}>{s.published ? '隐藏' : '发布'}</button></td>
              </tr>)}
            </tbody></table></div>
          )}
        </div>
      )}

      {tab === 'templates' && (
        <div className="card">
          {templates.length === 0 ? <div className="empty"><strong>还没有证书模板</strong><small>点击右上角“上传全局模板”，或让中继账户在客户端上传专属模板。</small></div> : (
            <div className="table-wrap"><table className="table"><thead><tr><th>模板名称</th><th>范围</th><th>上传人</th><th>文件</th><th>大小</th><th>上传时间</th><th>操作</th></tr></thead><tbody>
              {templates.map((t) => <tr key={t.id}>
                <td><strong>{t.name}</strong></td>
                <td>{t.isGlobal ? <span className="badge green">全局</span> : <span className="badge blue">中继专属</span>}</td>
                <td>{t.createdBy || t.ownerName || '—'}</td>
                <td className="faint small">{t.fileName}</td>
                <td>{formatSize(t.size)}</td>
                <td className="faint small">{formatTime(t.createdAt)}</td>
                <td><button className="btn small danger" onClick={() => setDeleteTemplate(t)}><Trash2 size={12} />删除</button></td>
              </tr>)}
            </tbody></table></div>
          )}
        </div>
      )}

      {tab === 'requests' && (
        <div className="card">
          {requests.length === 0 ? <div className="empty"><strong>还没有通联证书申请</strong><small>参与者在台网展示页输入登记呼号后会自动签发。</small></div> : (
            <div className="table-wrap"><table className="table"><thead><tr><th>证书编号</th><th>呼号</th><th>QTH</th><th>展示 ID</th><th>登记时间</th><th>签发时间</th></tr></thead><tbody>
              {requests.map((r) => <tr key={r.id}><td className="mono">{r.serial}</td><td><strong>{r.callsign}</strong></td><td>{r.qth || '—'}</td><td className="faint small mono">{r.showcaseId}</td><td className="faint small">{formatTime(r.loggedAt)}</td><td className="faint small">{formatTime(r.issuedAt)}</td></tr>)}
            </tbody></table></div>
          )}
        </div>
      )}

      {templateModal && (
        <Modal title="上传全局证书模板" subtitle="全局模板可供所有中继账户在发布台网展示时选择" onClose={() => { if (!uploading) setTemplateModal(false); }}
          footer={<><button className="btn" onClick={() => setTemplateModal(false)} disabled={uploading}>取消</button><button className="btn primary" onClick={() => void uploadTemplate({ preventDefault() {} } as any)} disabled={uploading}>{uploading ? '上传中…' : '上传模板'}</button></>}>
          {uploadError && <div className="form-error">{uploadError}</div>}
          <form onSubmit={uploadTemplate}>
            <div className="field"><label>模板名称</label><input className="input" value={templateName} onChange={(e) => setTemplateName(e.target.value)} placeholder="例如 2027 台网点名纪念证书" /></div>
            <div className="field"><label>模板图片 <span className="hint-line">PNG / JPG / WebP，不超过 8 MB</span></label><input className="input" type="file" accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp" onChange={(e) => setTemplateFile(e.target.files?.[0] || null)} /></div>
            <div className="warn-box"><span>建议上传横版 1600×1131 的证书背景，中央留出较浅的空白区域。系统会在模板上叠加点名名称、呼号、呼号证书信息和证书编号等自动生成内容。</span></div>
          </form>
        </Modal>
      )}

      {deleteTemplate && (
        <Modal title="删除证书模板" subtitle={deleteTemplate.name} onClose={() => { if (!deleting) setDeleteTemplate(null); }}
          footer={<><button className="btn" onClick={() => setDeleteTemplate(null)} disabled={deleting}>取消</button><button className="btn danger" onClick={() => void deleteTemplateNow()} disabled={deleting}>{deleting ? '删除中…' : '删除模板'}</button></>}>
          <div className="warn-box">删除后，正在使用该模板的台网展示会回退到系统内置或默认模板；已签发的证书也会重新按默认模板生成。</div>
        </Modal>
      )}
    </>
  );
}

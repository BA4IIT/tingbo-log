import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, MessageCircle, MessagesSquare, Plus, RefreshCw, Send, Trash2 } from 'lucide-react';
import { errorText, featureEnabled, type ForumPost, type ForumThread } from '../api';
import { useAuth } from '../state';
import { ConfirmModal, EmptyState, Modal, Spinner, formatLocalTime, notify } from '../ui';

function authorLine(author: { displayName: string; callsign?: string; role?: string }): string {
  return `${author.displayName}${author.callsign ? ` · ${author.callsign}` : ''}${author.role && author.role !== 'member' ? ` · ${author.role === 'relay' ? '中继台账户' : '管理员'}` : ''}`;
}

export function ForumPage() {
  const { api, session, online } = useAuth();
  const [threads, setThreads] = useState<ForumThread[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selected, setSelected] = useState<ForumThread | null>(null);
  const [posts, setPosts] = useState<ForumPost[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [createTitle, setCreateTitle] = useState('');
  const [createBody, setCreateBody] = useState('');
  const [createError, setCreateError] = useState('');
  const [creating, setCreating] = useState(false);
  const [reply, setReply] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);
  const [replyError, setReplyError] = useState('');
  const [deleteThread, setDeleteThread] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const forumEnabled = featureEnabled(session?.features, 'forum');
  const me = session?.user;

  const loadThreads = useCallback(async (silent = false) => {
    if (!api) return;
    if (!silent) setLoading(true);
    try {
      const res = await api.get<{ threads: ForumThread[] }>('/api/forum/threads?limit=100', 30000);
      setThreads(res.threads || []);
      setError('');
    } catch (err) {
      if (!silent) setError(errorText(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [api]);

  const loadDetail = useCallback(async (id: number) => {
    if (!api) return;
    setDetailLoading(true);
    setDetailError('');
    try {
      const res = await api.get<{ thread: ForumThread; posts: ForumPost[] }>(`/api/forum/threads/${id}`, 30000);
      setSelected(res.thread);
      setPosts(res.posts || []);
    } catch (err) {
      setDetailError(errorText(err));
    } finally {
      setDetailLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (!forumEnabled) { setLoading(false); return; }
    void loadThreads();
  }, [forumEnabled, loadThreads]);

  useEffect(() => {
    if (selectedId === null) { setSelected(null); setPosts([]); return; }
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  const openCreate = () => {
    setCreateTitle('');
    setCreateBody('');
    setCreateError('');
    setCreateOpen(true);
  };

  const submitCreate = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!api || creating) return;
    setCreateError('');
    if (createTitle.trim().length < 2) { setCreateError('标题至少需要 2 个字符'); return; }
    if (!createBody.trim()) { setCreateError('内容不能为空'); return; }
    setCreating(true);
    try {
      const res = await api.post<{ thread: ForumThread }>('/api/forum/threads', { title: createTitle.trim(), body: createBody.trim() }, 30000);
      setCreateOpen(false);
      await loadThreads(true);
      if (res.thread) { setSelected(res.thread); setSelectedId(res.thread.id); setPosts([]); }
      notify('帖子已发布', 'ok');
    } catch (err) {
      setCreateError(errorText(err));
      notify(errorText(err), 'err');
    } finally {
      setCreating(false);
    }
  };

  const submitReply = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!api || !selected || replyBusy) return;
    const body = reply.trim();
    if (!body) { setReplyError('回复内容不能为空'); return; }
    setReplyError('');
    setReplyBusy(true);
    try {
      const res = await api.post<{ post: ForumPost }>(`/api/forum/threads/${selected.id}/replies`, { body }, 30000);
      setPosts((prev) => [...prev, res.post]);
      setSelected((prev) => prev ? { ...prev, replyCount: (prev.replyCount || 0) + 1 } : prev);
      setReply('');
      notify('回复已发布', 'ok');
      void loadThreads(true);
    } catch (err) {
      setReplyError(errorText(err));
      notify(errorText(err), 'err');
    } finally {
      setReplyBusy(false);
    }
  };

  const removeThread = async () => {
    if (!api || !selected || deleting) return;
    setDeleting(true);
    try {
      await api.delete(`/api/forum/threads/${selected.id}`);
      setDeleteThread(false);
      setSelectedId(null);
      setSelected(null);
      setPosts([]);
      notify('帖子已删除', 'ok');
      void loadThreads(true);
    } catch (err) {
      setDeleteThread(false);
      notify(errorText(err), 'err');
    } finally {
      setDeleting(false);
    }
  };

  if (!forumEnabled) {
    return (
      <>
        <div className="topbar"><div><h1>火腿论坛</h1><p>管理员已在功能管理中关闭论坛。</p></div></div>
        <div className="card"><EmptyState icon={<MessagesSquare size={30} />} title="论坛功能已关闭" text="仍可使用日志、聊天和其他功能。需要时请联系管理员开启。" /></div>
      </>
    );
  }

  const canDeleteThread = Boolean(selected && me && (selected.author.id === me.id || me.role === 'admin'));

  return (
    <>
      <div className="topbar">
        <div>
          <h1>火腿论坛</h1>
          <p>发布通联心得、活动通知和器材交流。论坛和聊天内容会经过关键词安全检测；后台预警类关键词会记录在安全事件中，直接封号类关键词会在服务端阻止内容发布。</p>
        </div>
        <div className="top-actions">
          <button className="btn sm" onClick={() => void loadThreads()} disabled={!online || loading}><RefreshCw size={14} />刷新</button>
          <button className="btn primary" onClick={openCreate} disabled={!online}><Plus size={15} />发布新帖</button>
        </div>
      </div>

      {error && <div className="form-error">{error}</div>}
      {!online && <div className="soft-banner amber"><span>当前离线，浏览和发帖需要连接服务器。</span></div>}

      {selected ? (
        <div className="forum-detail">
          <div className="btn-row" style={{ marginBottom: 12 }}>
            <button className="btn ghost sm" onClick={() => setSelectedId(null)}><ArrowLeft size={14} />返回帖子列表</button>
            <button className="btn sm" onClick={() => void loadDetail(selected.id)} disabled={detailLoading || !online}><RefreshCw size={14} />刷新</button>
            {canDeleteThread && <button className="btn sm danger" onClick={() => setDeleteThread(true)}><Trash2 size={14} />删除帖子</button>}
          </div>
          {detailError && <div className="app-banner red">{detailError}</div>}
          <article className="card forum-thread-card">
            <div className="forum-thread-head">
              <div>
                <h2>{selected.title}</h2>
                <div className="faint small">{authorLine(selected.author)} · {formatLocalTime(selected.createdAt)} · {selected.replyCount} 条回复</div>
              </div>
            </div>
            <div className="forum-body">{selected.body}</div>
          </article>
          <div className="card forum-replies-card">
            <div className="card-title"><h3><MessageCircle size={16} />回复</h3><span className="hint">{posts.length} 条回复</span></div>
            {detailLoading && posts.length === 0 ? <Spinner label="正在读取回复…" /> : posts.length === 0 ? (
              <div className="forum-empty-replies faint small">还没有回复，来说点什么吧。</div>
            ) : (
              <div className="forum-replies">
                {posts.map((post) => (
                  <div className="forum-reply" key={post.id}>
                    <div className="forum-reply-meta"><strong>{authorLine(post.author)}</strong><span>{formatLocalTime(post.createdAt)}</span></div>
                    <div className="forum-body">{post.body}</div>
                  </div>
                ))}
              </div>
            )}
            <form className="forum-reply-form" onSubmit={submitReply}>
              {replyError && <div className="form-error">{replyError}</div>}
              <textarea className="textarea" rows={3} value={reply} maxLength={5000} onChange={(e) => setReply(e.target.value)} placeholder={online ? '写下你的回复…' : '离线状态，无法回复'} disabled={!online || replyBusy} />
              <div className="forum-reply-actions">
                <span className="faint tiny">内容会经过安全关键词检测</span>
                <button className="btn primary sm" type="submit" disabled={!online || replyBusy || !reply.trim()}><Send size={14} />{replyBusy ? '发送中…' : '发表回复'}</button>
              </div>
            </form>
          </div>
        </div>
      ) : (
        <div className="card forum-list-card">
          <div className="card-title"><h3><MessagesSquare size={16} />最新帖子</h3><span className="hint">{threads.length} 个主题</span></div>
          {loading && threads.length === 0 ? <Spinner label="正在读取论坛…" /> : threads.length === 0 ? (
            <EmptyState icon={<MessagesSquare size={28} />} title="论坛还没有帖子" text="发布第一个主题，和火腿们交流通联、设备、活动和通联技巧。" action={<button className="btn primary" onClick={openCreate}><Plus size={15} />发布新帖</button>} />
          ) : (
            <div className="forum-thread-list">
              {threads.map((thread) => (
                <button key={thread.id} className="forum-thread-row" onClick={() => setSelectedId(thread.id)}>
                  <div className="forum-thread-main">
                    <strong>{thread.title}</strong>
                    <span className="faint small">{authorLine(thread.author)} · {formatLocalTime(thread.createdAt)}</span>
                  </div>
                  <div className="forum-thread-side">
                    <span className="pill blue">{thread.replyCount} 回复</span>
                    <span className="faint tiny">{thread.lastReplyAt ? `最后回复 ${formatLocalTime(thread.lastReplyAt)}` : '尚无回复'}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {createOpen && (
        <Modal title="发布新帖" subtitle="帖子会显示在论坛中；标题和正文都会进行关键词安全检测。" onClose={() => { if (!creating) setCreateOpen(false); }} size="md"
          footer={<><button className="btn ghost" onClick={() => setCreateOpen(false)} disabled={creating}>取消</button><button className="btn primary" onClick={() => void submitCreate()} disabled={creating || !online}>{creating ? '发布中…' : '发布帖子'}</button></>}>
          {createError && <div className="form-error">{createError}</div>}
          <form onSubmit={submitCreate}>
            <div className="field"><label>标题 <strong>*</strong></label><input className="input" maxLength={120} value={createTitle} onChange={(e) => setCreateTitle(e.target.value)} placeholder="例如 周末 439.xxx 中继点名通知" disabled={creating} /></div>
            <div className="field"><label>正文 <strong>*</strong></label><textarea className="textarea" rows={7} maxLength={10000} value={createBody} onChange={(e) => setCreateBody(e.target.value)} placeholder="写下你的内容…" disabled={creating} /></div>
          </form>
        </Modal>
      )}

      {deleteThread && selected && (
        <ConfirmModal title="删除这篇帖子？" danger confirmLabel="删除帖子" busy={deleting}
          message={<><p>将同时删除该帖子下的所有回复，且不可恢复。</p><p><strong>{selected.title}</strong></p></>}
          onCancel={() => { if (!deleting) setDeleteThread(false); }} onConfirm={() => void removeThread()} />
      )}
    </>
  );
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, CheckCircle2, RefreshCw, Send, Users } from 'lucide-react';
import { api, errMessage, formatTime, toast } from '../api';

interface AdminUserLite {
  id: string;
  username: string;
  displayName: string;
  callsign?: string;
  role?: string;
  status: string;
}

interface AdminSystemMessage {
  id: number;
  title: string;
  body: string;
  senderName: string;
  senderId: string;
  targetType: string;
  createdAt: string;
  recipientCount?: number;
  readCount?: number;
}

const ROLE_LABELS: Record<string, string> = {
  member: '普通成员', relay: '中继台专用账户', admin: '普通管理员', super: '超级管理员',
};

export function SystemMessagesPage() {
  const [messages, setMessages] = useState<AdminSystemMessage[]>([]);
  const [users, setUsers] = useState<AdminUserLite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [target, setTarget] = useState<'all' | 'users'>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [userQuery, setUserQuery] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError('');
    try {
      const [messagesRes, usersRes] = await Promise.all([
        api<{ messages: AdminSystemMessage[] }>('/api/admin/system-messages'),
        api<{ users: AdminUserLite[] }>('/api/admin/users').catch(() => ({ users: [] })),
      ]);
      setMessages(messagesRes.messages || []);
      setUsers((usersRes.users || []).filter((u) => u.status === 'active'));
    } catch (err) {
      setError(errMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const filteredUsers = useMemo(() => {
    const q = userQuery.trim().toLowerCase();
    if (!q) return users;
    return users.filter((u) => `${u.id} ${u.username} ${u.displayName || ''} ${u.callsign || ''}`.toLowerCase().includes(q));
  }, [users, userQuery]);

  const toggleUser = (id: string) => {
    setSelectedIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);
  };

  const submit = async () => {
    setSendError('');
    if (!body.trim()) { setSendError('请输入消息内容'); return; }
    if (target === 'users' && selectedIds.length === 0) { setSendError('请至少选择一个接收成员'); return; }
    setSending(true);
    try {
      await api('/api/admin/system-messages', {
        method: 'POST',
        body: { title: title.trim() || undefined, body: body.trim(), target, userIds: target === 'users' ? selectedIds : undefined },
      });
      toast('系统消息已发送', 'ok');
      setTitle('');
      setBody('');
      setSelectedIds([]);
      await load(true);
    } catch (err) {
      setSendError(errMessage(err));
    } finally {
      setSending(false);
    }
  };

  const activeCount = users.length;

  return (
    <>
      <div className="topbar">
        <div>
          <h1>系统消息</h1>
          <p>向全体成员或指定成员发送系统通知。消息保存在服务器，成员登录客户端后在“系统消息”中查看并标为已读。</p>
        </div>
        <div className="top-actions">
          <button className="btn" onClick={() => void load()} disabled={loading}><RefreshCw size={14} />刷新</button>
        </div>
      </div>

      {error && <div className="form-error">{error}</div>}

      <div className="sysmsg-admin-layout">
        <div className="card">
          <div className="card-title"><h3><Send size={15} />发送系统消息</h3><span className="hint">目标为发送时正常状态的账户</span></div>
          {sendError && <div className="form-error">{sendError}</div>}
          <div className="field">
            <label>发送对象</label>
            <select className="select" value={target} onChange={(e) => setTarget(e.target.value as 'all' | 'users')} disabled={sending}>
              <option value="all">全体成员（{activeCount} 人）</option>
              <option value="users">指定成员</option>
            </select>
          </div>
          {target === 'users' && (
            <div className="field">
              <label>选择成员 <span className="hint-line">已选 {selectedIds.length} 人</span></label>
              <input className="input" placeholder="搜索账户 ID / 登录名 / 昵称 / 呼号" value={userQuery} onChange={(e) => setUserQuery(e.target.value)} />
              <div className="msg-user-picker">
                {filteredUsers.length === 0 ? <div className="faint small" style={{ padding: 12 }}>没有匹配的账户</div> : filteredUsers.map((u) => (
                  <label key={u.id} className={`msg-user-row ${selectedIds.includes(u.id) ? 'selected' : ''}`}>
                    <input type="checkbox" checked={selectedIds.includes(u.id)} onChange={() => toggleUser(u.id)} />
                    <span className="msg-user-main"><strong>{u.displayName || u.username}</strong><small>@{u.username} · ID {u.id}{u.callsign ? ` · ${u.callsign}` : ''}</small></span>
                    <span className="badge">{ROLE_LABELS[u.role || 'member'] || '普通成员'}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
          <div className="field">
            <label>标题 <span className="hint-line">留空默认为“系统消息”</span></label>
            <input className="input" maxLength={100} placeholder="例如 系统维护通知" value={title} onChange={(e) => setTitle(e.target.value)} disabled={sending} />
          </div>
          <div className="field">
            <label>消息内容 <span className="hint-line">{body.length}/4000</span></label>
            <textarea className="textarea" rows={7} maxLength={4000} placeholder="输入要发送的系统消息内容…" value={body} onChange={(e) => setBody(e.target.value)} disabled={sending} />
          </div>
          <div className="btn-row">
            <button className="btn primary" disabled={sending || !body.trim()} onClick={() => void submit()}><Send size={14} />{sending ? '发送中…' : '发送系统消息'}</button>
            <span className="faint small">普通管理员也可以发送系统消息。</span>
          </div>
        </div>

        <div className="card">
          <div className="card-title"><h3><Bell size={15} />发送记录</h3><span className="hint">{messages.length} 条</span></div>
          {loading && messages.length === 0 ? <div className="loading-line"><span className="spinner" />正在读取…</div> : messages.length === 0 ? (
            <div className="empty"><strong>还没有系统消息</strong><small>发送后会显示在这里。</small></div>
          ) : (
            <div className="sysmsg-history">
              {messages.map((msg) => (
                <article key={msg.id} className="sysmsg-history-item">
                  <div className="sysmsg-history-head">
                    <strong>{msg.title || '系统消息'}</strong>
                    <span className="badge blue">{msg.targetType === 'all' ? '全体成员' : '指定成员'}</span>
                  </div>
                  <div className="sysmsg-history-meta">
                    <span>{msg.senderName || '管理员'} · {formatTime(msg.createdAt)}</span>
                    <span><Users size={12} /> {msg.recipientCount || 0} 人接收 · <CheckCircle2 size={12} /> {msg.readCount || 0} 人已读</span>
                  </div>
                  <div className="sysmsg-history-body">{msg.body}</div>
                </article>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

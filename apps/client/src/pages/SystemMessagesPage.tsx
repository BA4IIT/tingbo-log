import { useState } from 'react';
import { Bell, Check, CheckCheck, RefreshCw } from 'lucide-react';
import { errorText, type SystemMessage } from '../api';
import { useAuth } from '../state';
import { EmptyState, Spinner, formatLocalTime, notify } from '../ui';

interface Props {
  messages: SystemMessage[];
  unread: number;
  loading: boolean;
  error: string;
  onRefresh: () => void | Promise<void>;
}

export function SystemMessagesPage({ messages, unread, loading, error, onRefresh }: Props) {
  const { api, online } = useAuth();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [busyAll, setBusyAll] = useState(false);

  const markRead = async (id: number) => {
    if (!api || busyId !== null) return;
    setBusyId(id);
    try {
      await api.post(`/api/system-messages/${id}/read`, {}, 15000);
      await onRefresh();
    } catch (err) {
      notify(errorText(err), 'err');
    } finally {
      setBusyId(null);
    }
  };

  const markAllRead = async () => {
    if (!api || busyAll) return;
    setBusyAll(true);
    try {
      await api.post('/api/system-messages/read-all', {}, 15000);
      await onRefresh();
      notify('系统消息已全部标为已读', 'ok');
    } catch (err) {
      notify(errorText(err), 'err');
    } finally {
      setBusyAll(false);
    }
  };

  return (
    <>
      <div className="topbar">
        <div>
          <h1>系统消息</h1>
          <p>管理员发送给全体成员或指定成员的通知；消息保存在服务器。</p>
        </div>
        <div className="btn-row">
          <button className="btn sm" onClick={() => void onRefresh()} disabled={!online || loading}><RefreshCw size={14} />刷新</button>
          <button className="btn sm" onClick={() => void markAllRead()} disabled={!online || unread === 0 || busyAll}><CheckCheck size={14} />全部标为已读</button>
        </div>
      </div>

      {error && <div className="app-banner red"><Bell size={16} /><span>读取系统消息失败：{error}</span></div>}
      {loading && messages.length === 0 && <div className="card"><Spinner label="正在读取系统消息…" /></div>}
      {!loading && messages.length === 0 && !error && (
        <div className="card">
          <EmptyState icon={<Bell size={28} />} title="还没有系统消息" text="管理员在后台发送系统消息后，会显示在这里。" />
        </div>
      )}

      <div className="sysmsg-list">
        {messages.map((msg) => {
          const unreadMsg = !msg.readAt;
          return (
            <article key={msg.id} className={`card sysmsg-card ${unreadMsg ? 'unread' : ''}`}>
              <div className="sysmsg-head">
                <div className="sysmsg-title-row">
                  <h3>{msg.title || '系统消息'}</h3>
                  {unreadMsg && <span className="pill amber">未读</span>}
                  {msg.targetType === 'all' && <span className="chip">全体成员</span>}
                </div>
                <div className="sysmsg-meta">
                  <span>{msg.senderName ? `管理员 ${msg.senderName}` : '系统管理员'}</span>
                  <span>·</span>
                  <span>{formatLocalTime(msg.createdAt)}</span>
                </div>
              </div>
              <div className="sysmsg-body">{msg.body}</div>
              <div className="sysmsg-foot">
                <span className="faint small">{msg.readAt ? `已读于 ${formatLocalTime(msg.readAt)}` : '尚未阅读'}</span>
                {unreadMsg && (
                  <button className="btn sm" disabled={!online || busyId !== null} onClick={() => void markRead(msg.id)}>
                    <Check size={14} />{busyId === msg.id ? '处理中…' : '标为已读'}
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { CHAT_STICKERS, findSticker, newId } from '@tingbo/core';
import {
  AlertTriangle, ArrowLeft, Check, Copy, Download, FileText, Image as ImageIcon, MessageCircle, MessagesSquare, Paperclip, RefreshCw, Search, Send, Sticker, UserMinus, UserPlus, Wifi, WifiOff, X,
} from 'lucide-react';
import { featureEnabled, errorText, wsUrl, type ChatAttachment } from '../api';
import { useAuth } from '../state';
import { saveFile } from '../platform';
import { ConfirmModal, EmptyState, Spinner, copyText, formatLocalTime, notify } from '../ui';

interface FriendUser {
  id: string; username?: string; displayName: string; callsign?: string; status?: string; online?: boolean;
  lastMessage?: { id: number; body: string; createdAt: string; fromId: string; attachment?: ChatAttachment | null } | null;
  lastMessageAt?: string | null; unread?: number;
}

interface FriendRequest {
  requestId: number; createdAt: string; user: FriendUser;
}

interface ChatMessage {
  id: number; clientId?: string | null; fromId: string; toId: string; body: string;
  attachment?: ChatAttachment | null; createdAt: string; readAt?: string | null;
}

interface FriendsPayload { friends: FriendUser[]; incoming: FriendRequest[]; outgoing: FriendRequest[]; }

interface LookupResult {
  user: FriendUser; isSelf: boolean; relationship: 'self' | 'friends' | 'incoming' | 'outgoing' | 'none';
  request?: { id: number; status: string; fromId: string; toId: string } | null;
}

function appendUnique(list: ChatMessage[], msg: ChatMessage): ChatMessage[] {
  if (list.some((m) => m.id === msg.id)) return list;
  return [...list, msg].sort((a, b) => a.id - b.id);
}

function formatBytes(bytes?: number): string {
  if (!bytes && bytes !== 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function MessageAttachment({ attachment }: { attachment: ChatAttachment }) {
  const { api } = useAuth();
  const [imageUrl, setImageUrl] = useState('');
  const [loadError, setLoadError] = useState('');
  const [downloadBusy, setDownloadBusy] = useState(false);

  useEffect(() => {
    if (attachment.kind !== 'image' || !attachment.id || !api) return;
    let objectUrl = '';
    let cancelled = false;
    setLoadError('');
    setImageUrl('');
    api.getBlob(`/api/chat/attachments/${encodeURIComponent(attachment.id)}`)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setImageUrl(objectUrl);
      })
      .catch((err) => { if (!cancelled) setLoadError(errorText(err)); });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attachment.kind, attachment.id, api]);

  const download = async () => {
    if (!api || !attachment.id || downloadBusy) return;
    setDownloadBusy(true);
    try {
      const blob = await api.getBlob(`/api/chat/attachments/${encodeURIComponent(attachment.id)}`);
      const result = await saveFile(attachment.name || 'chat-file', blob, attachment.mime || 'application/octet-stream');
      if (result.ok) notify(result.message || '文件已保存', 'ok');
      else if (!result.canceled) notify(result.message || '保存失败', 'err');
    } catch (err) {
      notify(errorText(err), 'err');
    } finally {
      setDownloadBusy(false);
    }
  };

  if (attachment.kind === 'sticker') {
    const definition = findSticker(attachment.stickerId);
    return (
      <div className="chat-sticker">
        {definition ? <img src={definition.file} alt={definition.label} loading="lazy" /> : <span className="faint small">[表情] {attachment.label || attachment.stickerId}</span>}
      </div>
    );
  }

  if (attachment.kind === 'image') {
    return (
      <div className="chat-image-wrap">
        {imageUrl ? (
          <img className="chat-image" src={imageUrl} alt={attachment.name || '图片'} loading="lazy" />
        ) : (
          <div className="chat-image-placeholder">{loadError ? '图片加载失败' : '正在加载图片…'}</div>
        )}
        <div className="chat-attachment-actions">
          <span className="faint tiny">{attachment.name || '图片'}{attachment.size ? ` · ${formatBytes(attachment.size)}` : ''}</span>
          <button className="icon-btn sm" title="下载图片" disabled={downloadBusy} onClick={() => void download()}><Download size={14} /></button>
        </div>
      </div>
    );
  }

  return (
    <div className="chat-file-card">
      <div className="chat-file-icon"><FileText size={22} /></div>
      <div className="chat-file-info">
        <strong title={attachment.name}>{attachment.name || '文件'}</strong>
        <span className="faint small">{formatBytes(attachment.size) || '文件'}</span>
      </div>
      <button className="btn sm" disabled={downloadBusy} onClick={() => void download()}><Download size={14} />{downloadBusy ? '准备中…' : '下载'}</button>
    </div>
  );
}

export function ChatPage() {
  const { api, session, online } = useAuth();
  const [friendsData, setFriendsData] = useState<FriendsPayload>({ friends: [], incoming: [], outgoing: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedFriend, setSelectedFriend] = useState<FriendUser | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [lookupId, setLookupId] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [lookupResult, setLookupResult] = useState<LookupResult | null>(null);
  const [requestBusy, setRequestBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadLabel, setUploadLabel] = useState('');
  const [sendingSticker, setSendingSticker] = useState<string | null>(null);
  const [stickerOpen, setStickerOpen] = useState(false);

  const selectedRef = useRef<FriendUser | null>(null);
  selectedRef.current = selectedFriend;
  const messagesRef = useRef<ChatMessage[]>([]);
  messagesRef.current = messages;
  const wsConnectedRef = useRef(false);
  wsConnectedRef.current = wsConnected;
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const draftInputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const chatEnabled = featureEnabled(session?.features, 'chat');

  const refreshFriends = useCallback(async (silent = false) => {
    if (!api) return;
    if (!silent) setRefreshing(true);
    try {
      const res = await api.get<FriendsPayload>('/api/friends');
      setFriendsData({ friends: res.friends || [], incoming: res.incoming || [], outgoing: res.outgoing || [] });
      setError('');
      setSelectedFriend((prev) => {
        if (!prev) return prev;
        const found = (res.friends || []).find((f) => f.id === prev.id);
        if (!found) return null;
        return { ...prev, ...found };
      });
    } catch (err) {
      if (!silent) setError(errorText(err));
    } finally {
      if (!silent) { setLoading(false); setRefreshing(false); }
    }
  }, [api]);

  const loadMessages = useCallback(async (friendId: string, silent = false) => {
    if (!api) return;
    if (!silent) setMessagesLoading(true);
    try {
      const res = await api.get<{ messages: ChatMessage[]; friend: FriendUser }>(`/api/chat/messages?friendId=${encodeURIComponent(friendId)}&limit=120`);
      if (selectedRef.current?.id !== friendId) return;
      setMessages((prev) => {
        // Keep any optimistic/in-flight messages that arrived via WebSocket after the request started.
        const fetched = res.messages || [];
        const newest = fetched[fetched.length - 1]?.id || 0;
        const extra = prev.filter((m) => m.id > newest);
        return [...fetched, ...extra];
      });
      setFriendsData((prev) => ({ ...prev, friends: prev.friends.map((f) => (f.id === friendId ? { ...f, unread: 0, ...(res.friend ? { online: res.friend.online } : {}) } : f)) }));
    } catch (err) {
      if (!silent) notify(errorText(err), 'err');
    } finally {
      if (!silent) setMessagesLoading(false);
    }
  }, [api]);

  const selectFriend = (friend: FriendUser) => {
    // Set the ref immediately: loadMessages guards on the selected friend ID and
    // the state update may not have rendered by the time the response arrives.
    selectedRef.current = friend;
    setSelectedFriend(friend);
    setMessages([]);
    setDraft('');
    setStickerOpen(false);
    setFriendsData((prev) => ({ ...prev, friends: prev.friends.map((f) => (f.id === friend.id ? { ...f, unread: 0 } : f)) }));
    void loadMessages(friend.id);
  };

  useEffect(() => {
    if (!chatEnabled) { setLoading(false); return; }
    void refreshFriends();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refreshFriends(true); }, 8000);
    return () => window.clearInterval(timer);
  }, [chatEnabled, refreshFriends]);

  // WebSocket for real-time messages and friend events.
  useEffect(() => {
    if (!chatEnabled || !session || !online) { setWsConnected(false); return; }
    let stopped = false;
    let ws: WebSocket | null = null;
    let retryTimer = 0;
    let attempts = 0;
    const scheduleReconnect = () => {
      if (stopped) return;
      const delay = Math.min(15000, 1500 + attempts * 1800 + Math.random() * 800);
      attempts++;
      retryTimer = window.setTimeout(connect, delay);
    };
    const handleMessage = (event: MessageEvent) => {
      let msg: any;
      try { msg = JSON.parse(String(event.data)); } catch { return; }
      if (!msg || !msg.type) return;
      if (msg.type === 'message' && msg.message) {
        const incoming = msg.message as ChatMessage;
        const sel = selectedRef.current;
        if (sel && (incoming.fromId === sel.id || incoming.toId === sel.id)) {
          setMessages((prev) => appendUnique(prev, incoming));
          if (incoming.fromId === sel.id) {
            void api?.post('/api/chat/read', { friendId: sel.id }, 10000).catch(() => undefined);
            setFriendsData((prev) => ({ ...prev, friends: prev.friends.map((f) => (f.id === sel.id ? { ...f, unread: 0 } : f)) }));
          }
        }
        void refreshFriends(true);
      } else if (msg.type === 'friend.request') {
        void refreshFriends(true);
        if (msg.request?.fromId && selectedRef.current?.id !== msg.request.fromId) notify('收到新的好友请求', 'info');
      } else if (msg.type === 'friend.accepted') {
        void refreshFriends(true);
        notify('好友请求已通过，现在可以开始聊天了', 'ok');
      } else if (msg.type === 'friend.declined' || msg.type === 'friend.removed') {
        void refreshFriends(true);
      } else if (msg.type === 'account') {
        notify('账户状态已变更，请重新登录', 'err');
      }
    };
    const connect = () => {
      if (stopped) return;
      try {
        ws = new WebSocket(wsUrl(session.serverUrl, session.token));
        ws.onopen = () => { attempts = 0; setWsConnected(true); };
        ws.onmessage = handleMessage;
        ws.onerror = () => { try { ws?.close(); } catch { /* ignore */ } };
        ws.onclose = (ev) => {
          setWsConnected(false);
          if (stopped) return;
          if (ev.code === 4001) { notify('会话已失效，请重新登录', 'err'); return; }
          scheduleReconnect();
        };
      } catch {
        setWsConnected(false);
        scheduleReconnect();
      }
    };
    connect();
    return () => {
      stopped = true;
      window.clearTimeout(retryTimer);
      try { ws?.close(); } catch { /* ignore */ }
    };
  }, [chatEnabled, session, online, api, refreshFriends]);

  // Fallback polling while the WebSocket is not connected.
  useEffect(() => {
    if (!selectedFriend || wsConnected) return;
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible' && selectedRef.current) void loadMessages(selectedRef.current.id, true); }, 5000);
    return () => window.clearInterval(timer);
  }, [selectedFriend?.id, wsConnected, loadMessages]);

  useEffect(() => {
    const el = messagesEndRef.current;
    if (el) el.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [messages, selectedFriend?.id]);

  const sendMessage = async () => {
    if (!api || !selectedFriend) return;
    const body = draft.trim();
    if (!body || sending) return;
    if (body.length > 2000) { notify('消息不能超过 2000 个字符', 'err'); return; }
    const targetId = selectedFriend.id;
    setSending(true);
    try {
      const clientId = newId('msg');
      const res = await api.post<{ message: ChatMessage }>('/api/chat/messages', { toId: targetId, body, clientId });
      if (selectedRef.current?.id === targetId) setMessages((prev) => appendUnique(prev, res.message));
      setDraft('');
      void refreshFriends(true);
      draftInputRef.current?.focus();
    } catch (err) {
      notify(errorText(err), 'err');
    } finally {
      setSending(false);
    }
  };

  const sendSticker = async (stickerId: string) => {
    if (!api || !selectedFriend || !online || sendingSticker) return;
    const targetId = selectedFriend.id;
    setSendingSticker(stickerId);
    try {
      const res = await api.post<{ message: ChatMessage }>('/api/chat/messages', { toId: targetId, stickerId, clientId: newId('msg') });
      if (selectedRef.current?.id === targetId) setMessages((prev) => appendUnique(prev, res.message));
      setStickerOpen(false);
      void refreshFriends(true);
    } catch (err) {
      notify(errorText(err), 'err');
    } finally {
      setSendingSticker(null);
    }
  };

  const uploadAttachment = async (file: File, kind: 'file' | 'image') => {
    if (!api || !selectedFriend || !online || uploading) return;
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      notify('文件不能超过 20 MB', 'err');
      return;
    }
    const targetId = selectedFriend.id;
    setUploading(true);
    setUploadLabel(file.name);
    setStickerOpen(false);
    try {
      const formData = new FormData();
      formData.append('toId', targetId);
      formData.append('kind', kind);
      formData.append('clientId', newId('msg'));
      formData.append('file', file);
      const res = await api.request<{ message: ChatMessage }>('/api/chat/messages/attachment', {
        method: 'POST', formData, timeoutMs: 120000,
      });
      if (selectedRef.current?.id === targetId) setMessages((prev) => appendUnique(prev, res.message));
      void refreshFriends(true);
    } catch (err) {
      notify(errorText(err), 'err');
    } finally {
      setUploading(false);
      setUploadLabel('');
    }
  };

  const pickFile = (e: ChangeEvent<HTMLInputElement>, kind: 'file' | 'image') => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void uploadAttachment(file, kind);
  };

  const doLookup = async () => {
    if (!api) return;
    const id = lookupId.trim();
    setLookupError('');
    setLookupResult(null);
    if (!/^\d{3,12}$/.test(id)) { setLookupError('请输入账户 ID（数字），例如 12345678'); return; }
    setLookupBusy(true);
    try {
      const res = await api.get<LookupResult>(`/api/users/lookup?id=${encodeURIComponent(id)}`);
      setLookupResult(res);
    } catch (err) {
      setLookupError(errorText(err));
    } finally {
      setLookupBusy(false);
    }
  };

  const sendFriendRequest = async (userId: string) => {
    if (!api) return;
    setRequestBusy(true);
    try {
      await api.post('/api/friends/request', { userId });
      notify('好友请求已发送，等待对方接受', 'ok');
      if (lookupResult) setLookupResult({ ...lookupResult, relationship: 'outgoing' });
      void refreshFriends(true);
    } catch (err) {
      notify(errorText(err), 'err');
      void refreshFriends(true);
    } finally {
      setRequestBusy(false);
    }
  };

  const respondRequest = async (requestId: number, action: 'accept' | 'decline') => {
    if (!api) return;
    try {
      await api.post(`/api/friends/requests/${requestId}/respond`, { action });
      notify(action === 'accept' ? '已接受好友请求' : '已拒绝好友请求', 'ok');
      if (lookupResult) setLookupResult({ ...lookupResult, relationship: action === 'accept' ? 'friends' : 'none', request: null });
      void refreshFriends(true);
    } catch (err) { notify(errorText(err), 'err'); }
  };

  const removeFriend = async () => {
    if (!api || !selectedFriend) return;
    try {
      await api.delete(`/api/friends/${encodeURIComponent(selectedFriend.id)}`);
      notify('已解除好友关系；历史消息仍保留在服务器审计记录中', 'ok');
      setConfirmRemove(false);
      setSelectedFriend(null);
      setMessages([]);
      void refreshFriends(true);
    } catch (err) {
      setConfirmRemove(false);
      notify(errorText(err), 'err');
    }
  };

  const acceptFromLookup = async () => {
    if (!lookupResult?.request?.id) return;
    await respondRequest(lookupResult.request.id, 'accept');
  };

  const totalUnread = useMemo(() => friendsData.friends.reduce((sum, f) => sum + (f.unread || 0), 0), [friendsData.friends]);

  if (!chatEnabled) {
    return (
      <>
        <div className="topbar"><div><h1>好友与聊天</h1><p>管理员已在功能管理中关闭好友与聊天。</p></div></div>
        <div className="card"><EmptyState icon={<MessagesSquare size={32} />} title="聊天功能已关闭" text="你仍然可以正常使用日志、奖项与数字模式。需要时请联系管理员开启。" /></div>
      </>
    );
  }

  return (
    <>
      <div className="topbar">
        <div><h1>好友与聊天</h1><p>只能通过账户 ID 添加好友。聊天内容保存在平台服务器，管理员可查看用于安全审计。</p></div>
        <div className="top-actions">
          <span className={`ws-badge ${wsConnected ? 'online' : 'offline'}`}>{online ? (wsConnected ? <><Wifi size={13} />实时连接</> : <><WifiOff size={13} />正在重连…</>) : <><WifiOff size={13} />当前离线</>}</span>
          <button className="btn" onClick={() => void refreshFriends()} disabled={refreshing}><RefreshCw size={14} className={refreshing ? 'spin' : ''} />刷新</button>
        </div>
      </div>
      {!online && <div className="soft-banner amber"><WifiOff size={16} /><span>当前处于离线状态。恢复网络后聊天会自动重连；离线期间无法发送或接收消息。</span></div>}
      {error && <div className="form-error">{error} <button className="btn sm" onClick={() => void refreshFriends()}>重试</button></div>}

      <div className={`chat-page ${selectedFriend ? 'chat-open' : ''}`}>
        <aside className="chat-side">
          <div className="card chat-add-card">
            <div className="card-title"><h3><UserPlus size={15} />通过 ID 添加好友</h3></div>
            <div className="toolbar" style={{ marginBottom: 8 }}>
              <div className="search"><Search size={15} /><input className="input" placeholder="输入对方的账户 ID" value={lookupId} onChange={(e) => { setLookupId(e.target.value.replace(/\D/g, '').slice(0, 12)); setLookupError(''); }} onKeyDown={(e) => { if (e.key === 'Enter') void doLookup(); }} inputMode="numeric" /></div>
              <button className="btn primary" onClick={() => void doLookup()} disabled={lookupBusy}>{lookupBusy ? '查找中…' : '查找'}</button>
            </div>
            {lookupError && <div className="form-error">{lookupError}</div>}
            {lookupResult && (
              <div className="lookup-card">
                <div className="lookup-user">
                  <div className="avatar">{lookupResult.user.displayName.slice(0, 1).toUpperCase()}</div>
                  <div><strong>{lookupResult.user.displayName}</strong><span className="faint small">ID {lookupResult.user.id}{lookupResult.user.callsign ? ` · ${lookupResult.user.callsign}` : ''}{lookupResult.user.online ? ' · 在线' : ''}</span></div>
                </div>
                <div className="lookup-action">
                  {lookupResult.isSelf ? <span className="faint small">这是你自己</span>
                    : lookupResult.relationship === 'friends' ? <span className="pill green"><Check size={12} />已是好友</span>
                      : lookupResult.relationship === 'outgoing' ? <span className="pill amber">请求已发送，等待接受</span>
                        : lookupResult.relationship === 'incoming' ? <button className="btn sm primary" onClick={() => void acceptFromLookup()}>接受对方的好友请求</button>
                          : <button className="btn sm primary" disabled={requestBusy} onClick={() => void sendFriendRequest(lookupResult.user.id)}><UserPlus size={13} />添加好友</button>}
                </div>
              </div>
            )}
            <div className="form-hint-box small">只能通过管理员分配的账户 ID 查找。昵称和呼号可能重复，但 ID 唯一。好友请求需对方接受后才能聊天。</div>
          </div>

          {friendsData.incoming.length > 0 && (
            <div className="card request-card">
              <div className="card-title"><h3>新的好友请求</h3><span className="pill amber">{friendsData.incoming.length}</span></div>
              {friendsData.incoming.map((r) => (
                <div className="request-row" key={r.requestId}>
                  <div className="avatar">{r.user.displayName.slice(0, 1).toUpperCase()}</div>
                  <div className="request-info"><strong>{r.user.displayName}</strong><span className="faint small">ID {r.user.id}{r.user.callsign ? ` · ${r.user.callsign}` : ''}</span></div>
                  <div className="request-actions"><button className="btn sm primary" onClick={() => void respondRequest(r.requestId, 'accept')}><Check size={13} />接受</button><button className="icon-btn sm" title="拒绝" onClick={() => void respondRequest(r.requestId, 'decline')}><X size={14} /></button></div>
                </div>
              ))}
            </div>
          )}
          {friendsData.outgoing.length > 0 && (
            <div className="card request-card outgoing-card">
              <div className="card-title"><h3>已发送的请求</h3><span className="faint small">等待对方接受</span></div>
              {friendsData.outgoing.map((r) => (
                <div className="request-row" key={r.requestId}>
                  <div className="avatar">{r.user.displayName.slice(0, 1).toUpperCase()}</div>
                  <div className="request-info"><strong>{r.user.displayName}</strong><span className="faint small">ID {r.user.id}</span></div>
                  <span className="pill amber">等待中</span>
                </div>
              ))}
            </div>
          )}

          <div className="card friends-card">
            <div className="card-title"><h3>我的好友</h3><span className="faint small">{friendsData.friends.length} 位{totalUnread > 0 ? ` · ${totalUnread} 条未读` : ''}</span></div>
            {loading ? <Spinner label="正在读取好友…" /> : friendsData.friends.length === 0 ? (
              <EmptyState icon={<MessageCircle size={26} />} title="还没有好友" text="向对方索取账户 ID，在上方输入并发送好友请求。成为好友后即可开始聊天。" />
            ) : (
              <div className="friend-list">
                {friendsData.friends.map((f) => (
                  <button key={f.id} className={`friend-row ${selectedFriend?.id === f.id ? 'active' : ''}`} onClick={() => selectFriend(f)}>
                    <div className="avatar">{f.displayName.slice(0, 1).toUpperCase()}<i className={`online-dot ${f.online ? 'on' : ''}`} /></div>
                    <div className="friend-main"><div className="friend-name"><strong>{f.displayName}</strong>{f.callsign && <span className="faint small">{f.callsign}</span>}</div><div className="friend-preview">{f.lastMessage ? `${f.lastMessage.fromId === f.id ? '' : '我：'}${f.lastMessage.body}` : `ID ${f.id}`}</div></div>
                    <div className="friend-side"><span className="faint tiny">{f.lastMessageAt ? formatLocalTime(f.lastMessageAt).slice(5, 16) : ''}</span>{(f.unread || 0) > 0 && <span className="unread-badge">{f.unread}</span>}</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </aside>

        <section className="chat-main card">
          {!selectedFriend ? (
            <div className="chat-empty-panel">
              <div className="chat-empty-art"><MessagesSquare size={36} /></div>
              <h3>选择和好友开始聊天</h3>
              <p>在左侧选择一位好友，或通过账户 ID 添加新好友。<br />对话会被平台留存用于安全审计，请注意保护个人敏感信息。</p>
            </div>
          ) : (
            <>
              <div className="chat-header">
                <button className="icon-btn chat-back" onClick={() => setSelectedFriend(null)} aria-label="返回好友列表"><ArrowLeft size={17} /></button>
                <div className="avatar">{selectedFriend.displayName.slice(0, 1).toUpperCase()}<i className={`online-dot ${selectedFriend.online ? 'on' : ''}`} /></div>
                <div className="chat-header-info"><strong>{selectedFriend.displayName}{selectedFriend.callsign ? ` · ${selectedFriend.callsign}` : ''}</strong><span className="faint small">ID {selectedFriend.id} · {selectedFriend.online ? '在线' : '离线'}</span></div>
                <button className="btn sm ghost" onClick={() => { void copyText(selectedFriend.id).then((ok) => notify(ok ? '已复制好友 ID' : '复制失败', ok ? 'ok' : 'err')); }}><Copy size={13} />复制 ID</button>
                <button className="btn sm danger" onClick={() => setConfirmRemove(true)}><UserMinus size={13} />解除好友</button>
              </div>
              <div className="chat-audit-note"><AlertTriangle size={13} /><span>对话内容会保存在平台服务器，管理员可查看，用于安全审计与违规处理。</span></div>
              <div className="chat-messages-area">
                {messagesLoading && messages.length === 0 ? <Spinner label="正在加载消息…" /> : messages.length === 0 ? (
                  <div className="chat-empty-panel"><div className="chat-empty-art"><MessageCircle size={30} /></div><h3>还没有消息</h3><p>向 {selectedFriend.displayName} 打个招呼吧。第一条消息会出现在这里。</p></div>
                ) : messages.map((m) => {
                  const mine = m.fromId !== selectedFriend.id;
                  return (
                    <div className={`chat-msg ${mine ? 'mine' : 'theirs'}`} key={m.id}>
                      <div className={`chat-bubble ${m.attachment ? 'has-attachment' : ''} ${m.attachment?.kind === 'sticker' ? 'sticker-bubble' : ''}`}>
                        {m.attachment && <MessageAttachment attachment={m.attachment} />}
                        {m.body && <div className={m.attachment ? 'chat-caption' : undefined}>{m.body}</div>}
                      </div>
                      <div className="chat-msg-meta">{mine ? '我' : selectedFriend.displayName} · {formatLocalTime(m.createdAt)}{mine && m.readAt ? ' · 已读' : ''}</div>
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>
              <div className="chat-composer">
                {stickerOpen && (
                  <div className="sticker-picker" role="dialog" aria-label="选择表情包">
                    <div className="sticker-picker-head"><strong>表情包</strong><button className="icon-btn sm" title="关闭表情包" onClick={() => setStickerOpen(false)}><X size={14} /></button></div>
                    <div className="sticker-grid">
                      {CHAT_STICKERS.map((sticker) => (
                        <button type="button" key={sticker.id} className="sticker-option" title={sticker.label} disabled={!online || Boolean(sendingSticker)} onClick={() => void sendSticker(sticker.id)}>
                          <img src={sticker.file} alt={sticker.label} loading="lazy" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="chat-tools">
                  <button type="button" className="icon-btn sm" title="发送文件（最大 20 MB）" aria-label="发送文件" disabled={!online || uploading || !selectedFriend} onClick={() => fileInputRef.current?.click()}><Paperclip size={17} /></button>
                  <button type="button" className="icon-btn sm" title="发送图片（JPG/PNG/GIF/WebP/BMP）" aria-label="发送图片" disabled={!online || uploading || !selectedFriend} onClick={() => imageInputRef.current?.click()}><ImageIcon size={17} /></button>
                  <button type="button" className={`icon-btn sm ${stickerOpen ? 'active' : ''}`} title="发送表情包" aria-label="发送表情包" disabled={!online || !selectedFriend} onClick={() => setStickerOpen((v) => !v)}><Sticker size={17} /></button>
                  <input ref={fileInputRef} type="file" hidden onChange={(e) => pickFile(e, 'file')} />
                  <input ref={imageInputRef} type="file" hidden accept="image/jpeg,image/png,image/gif,image/webp,image/bmp" onChange={(e) => pickFile(e, 'image')} />
                  {uploading ? <span className="net-uploading"><span className="spinner" />正在上传 {uploadLabel || '文件'}…</span> : <span className="faint tiny">可发送文件、图片和表情包</span>}
                </div>
                <div className="chat-compose-row">
                  <textarea ref={draftInputRef} className="textarea" rows={2} placeholder={online ? `发送给 ${selectedFriend.displayName}…（Enter 发送，Shift+Enter 换行）` : '当前离线，恢复网络后可发送'} value={draft} maxLength={2000} disabled={!online} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !(e.nativeEvent as any).isComposing) { e.preventDefault(); void sendMessage(); } }} />
                  <div className="chat-composer-side">
                    <button className="btn primary" disabled={!online || sending || !draft.trim()} onClick={() => void sendMessage()}><Send size={15} />{sending ? '发送中…' : '发送'}</button>
                    <span className={`faint tiny ${draft.length > 1900 ? 'over-limit' : ''}`}>{draft.length}/2000</span>
                  </div>
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      {confirmRemove && selectedFriend && (
        <ConfirmModal title={`解除与 ${selectedFriend.displayName} 的好友关系？`} danger confirmLabel="解除好友" message="解除后双方不能再互发消息，好友列表也会移除对方。历史消息仍保存在服务器审计记录中；下次重新成为好友后可以继续查看。" onCancel={() => setConfirmRemove(false)} onConfirm={() => void removeFriend()} />
      )}
    </>
  );
}

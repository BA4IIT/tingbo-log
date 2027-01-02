export type PageKey = 'dashboard' | 'net' | 'netShowcase' | 'log' | 'awards' | 'qsl' | 'modes' | 'chat' | 'forum' | 'messages' | 'cloud' | 'settings';

export const PAGE_LABELS: Record<PageKey, string> = {
  dashboard: '概览',
  net: '台网点名',
  netShowcase: '台网展示',
  log: '通联日志',
  awards: '奖项追踪',
  qsl: 'QSL 确认',
  modes: '数字模式',
  chat: '好友与聊天',
  forum: '火腿论坛',
  messages: '系统消息',
  cloud: '云端与备份',
  settings: '设置',
};

export type ModesTab = 'ft8' | 'cw' | 'sstv';

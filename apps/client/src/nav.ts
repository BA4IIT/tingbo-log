export type PageKey = 'dashboard' | 'log' | 'awards' | 'qsl' | 'modes' | 'chat' | 'cloud' | 'settings';

export const PAGE_LABELS: Record<PageKey, string> = {
  dashboard: '概览',
  log: '通联日志',
  awards: '奖项追踪',
  qsl: 'QSL 确认',
  modes: '数字模式',
  chat: '好友与聊天',
  cloud: '云端与备份',
  settings: '设置',
};

export type ModesTab = 'ft8' | 'cw' | 'sstv';

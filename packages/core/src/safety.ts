/** Shared labels for the account-safety domain. Keep server/client/admin in sync. */

export type SecurityLevel = 1 | 2 | 3;
export type KeywordAction = 'warn' | 'ban';
export type SecurityEventType = 'vpn' | 'ip_jump' | 'bot' | 'keyword' | 'manual' | 'other';

export const SECURITY_LEVEL_LABELS: Record<SecurityLevel, string> = {
  1: '一级 · 安全记录',
  2: '二级 · 后台预警',
  3: '三级 · 自动封号',
};

export const SECURITY_EVENT_TYPE_LABELS: Record<SecurityEventType, string> = {
  vpn: 'VPN / 代理网络',
  ip_jump: 'IP 异常跳动',
  bot: '机器人 / 自动化行为',
  keyword: '关键词命中',
  manual: '人工处置',
  other: '其他安全事件',
};

export const KEYWORD_ACTION_LABELS: Record<KeywordAction, string> = {
  warn: '后台预警',
  ban: '直接封号',
};

export const LICENSE_LEVEL_OPTIONS = ['A类', 'B类', 'C类', '其他'] as const;

export function isSecurityLevel(value: unknown): value is SecurityLevel {
  return value === 1 || value === 2 || value === 3;
}

export function isKeywordAction(value: unknown): value is KeywordAction {
  return value === 'warn' || value === 'ban';
}

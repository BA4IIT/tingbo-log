export const APP_NAME = '听波日志';
export const APP_NAME_EN = 'TingboLog';
export const APP_VERSION = '1.2.1';
export const PROGRAM_ID = 'TINGBOLOG';
export const ADIF_VERSION = '3.1.4';
export const DEFAULT_SERVER_URL = 'http://127.0.0.1:8787';

export const QSL_PROVIDERS: Array<{
  id: import('./types.js').QslProvider;
  name: string;
  short: string;
  description: string;
  color: string;
}> = [
  { id: 'paper', name: '纸质 QSL 卡片', short: '卡片', description: '实体卡片寄出 / 收到（适用 DXCC、WAS、VUCC 等）', color: '#f0b35b' },
  { id: 'lotw', name: 'ARRL LoTW', short: 'LoTW', description: 'Logbook of The World 电子确认', color: '#53c7f0' },
  { id: 'eqsl', name: 'eQSL.cc', short: 'eQSL', description: 'eQSL.cc 电子卡片确认', color: '#7dd3a8' },
  { id: 'qrz', name: 'QRZ Logbook', short: 'QRZ', description: 'QRZ Logbook 日志本确认', color: '#e07a5f' },
  { id: 'clublog', name: 'Club Log', short: 'Club Log', description: 'Club Log 日志匹配', color: '#9b8cff' },
];

export const QSL_STATUS_LABELS: Record<import('./types.js').QslStatusValue, string> = {
  none: '未记录',
  requested: '已申请',
  sent: '已发出 / 已上传',
  confirmed: '已确认',
};

export const INTEGRATION_META: Record<
  import('./types.js').IntegrationProvider,
  { name: string; fields: string[]; secretFields: string[]; blurb: string }
> = {
  lotw: {
    name: 'ARRL LoTW',
    fields: ['username', 'callsign'],
    secretFields: ['password'],
    blurb: '拉取 LoTW 确认；桌面端可调用本机 TQSL 命令行自动签名并上传。',
  },
  eqsl: {
    name: 'eQSL.cc',
    fields: ['username', 'callsign'],
    secretFields: ['password'],
    blurb: '通过 eQSL ADIF 接口上传日志并下载 InBox 确认。',
  },
  qrz: {
    name: 'QRZ Logbook',
    fields: ['callsign'],
    secretFields: ['apiKey'],
    blurb: '使用 QRZ Logbook API Key 上传单条日志并拉取已确认记录（需要 QRZ 订阅）。',
  },
  clublog: {
    name: 'Club Log',
    fields: ['callsign'],
    secretFields: ['apiToken'],
    blurb: '使用 Club Log REST API v1 个人令牌上传 ADIF 并读取日志匹配结果。',
  },
  cloud: {
    name: 'Wavelog / Cloudlog',
    fields: ['kind', 'baseUrl', 'stationProfileId', 'apiPath'],
    secretFields: ['apiKey'],
    blurb: '安全同步到自建 Wavelog 或 Cloudlog 实例。',
  },
};

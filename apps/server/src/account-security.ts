import type { DatabaseSync } from 'node:sqlite';
import type { RealtimeHub } from './realtime.js';
import { audit } from './db.js';
import type { SecurityEventType, SecurityLevel } from '@tingbo/core';

export interface SecurityUser {
  id: string;
  username: string;
  callsign?: string;
}

interface LoginEventRow {
  id: number;
  user_id: string;
  ip: string;
  country_code: string;
  is_vpn: number;
  lat: number | null;
  lon: number | null;
  created_at: string;
}

interface IpIntel {
  ip: string;
  country: string;
  countryCode: string;
  region: string;
  city: string;
  isp: string;
  org: string;
  asn: string;
  lat: number | null;
  lon: number | null;
  proxy: boolean;
  hosting: boolean;
  mobile: boolean;
}

interface SecurityEventDraft {
  type: SecurityEventType;
  level: SecurityLevel;
  title: string;
  detail: string;
  source: string;
  contentExcerpt?: string;
}

export interface SecurityOptions {
  db: DatabaseSync;
  hub: RealtimeHub;
  fetchImpl: typeof fetch;
  ipIntelEnabled?: boolean;
  ipIntelBaseUrl?: string;
  ipIntelTimeoutMs?: number;
}

export interface LoginSecurityResult {
  banned: boolean;
  reason: string;
  message: string;
  events: number;
}

export interface KeywordScanResult {
  blocked: boolean;
  banned: boolean;
  warned: boolean;
  action: 'warn' | 'ban' | null;
  matched: string[];
  message: string;
  level: SecurityLevel | null;
  eventId: number | null;
}

interface BotSignals {
  suspicious: boolean;
  flags: string[];
}

const BOT_UA_PATTERNS: Array<[RegExp, string]> = [
  [/headlesschrome|headless/i, 'Headless Chrome'],
  [/phantomjs/i, 'PhantomJS'],
  [/puppeteer|playwright|selenium|webdriver/i, '浏览器自动化框架'],
  [/curl\//i, 'curl'],
  [/wget\//i, 'wget'],
  [/python-requests|python-urllib|aiohttp/i, 'Python 自动化请求'],
  [/go-http-client/i, 'Go HTTP 客户端'],
  [/libwww-perl|mechanize/i, 'Perl 自动化请求'],
  [/node-fetch|undici|axios\//i, 'Node 自动化请求'],
  [/java\/|okhttp.*bot/i, 'Java 自动化请求'],
  [/scrapy|httpx|postmanruntime/i, '爬虫 / 接口工具'],
];

const IP_INTEL_FIELDS = [
  'status', 'message', 'query', 'country', 'countryCode', 'region', 'regionName', 'city',
  'isp', 'org', 'as', 'asname', 'lat', 'lon', 'proxy', 'hosting', 'mobile',
].join(',');

function normalizeIp(value: string): string {
  let v = String(value || '').trim();
  if (v.startsWith('::ffff:')) v = v.slice(7);
  // Express may append an IPv6 zone identifier; it is not useful for lookups.
  const zone = v.indexOf('%');
  if (zone >= 0) v = v.slice(0, zone);
  return v || 'unknown';
}

function isPrivateIp(ip: string): boolean {
  if (!ip || ip === 'unknown' || ip === '::1') return true;
  if (ip.startsWith('127.') || ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return true;
  if (/^(fc|fd|fe8|fe9|fea|feb)/i.test(ip)) return true;
  if (ip.startsWith('100.')) {
    const second = Number(ip.split('.')[1] || 0);
    if (second >= 64 && second <= 127) return true;
  }
  return false;
}

function detectBotUa(userAgent: string): BotSignals {
  const ua = String(userAgent || '').trim();
  if (!ua) return { suspicious: true, flags: ['缺少 User-Agent'] };
  const flags = BOT_UA_PATTERNS.filter(([pattern]) => pattern.test(ua)).map(([, label]) => label);
  return { suspicious: flags.length > 0, flags };
}

function haversineKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLon = (bLon - aLon) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

function truncate(text: string, max: number): string {
  const s = String(text || '');
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

export class AccountSecurity {
  private readonly db: DatabaseSync;
  private readonly hub: RealtimeHub;
  private readonly fetchImpl: typeof fetch;
  private readonly ipIntelEnabled: boolean;
  private readonly ipIntelBaseUrl: string;
  private readonly ipIntelTimeoutMs: number;
  private readonly ipCache = new Map<string, { at: number; intel: IpIntel | null }>();
  private readonly rateBuckets = new Map<string, number[]>();
  private readonly eventThrottle = new Map<string, number>();

  constructor(options: SecurityOptions) {
    this.db = options.db;
    this.hub = options.hub;
    this.fetchImpl = options.fetchImpl;
    this.ipIntelEnabled = options.ipIntelEnabled !== false;
    this.ipIntelBaseUrl = (options.ipIntelBaseUrl || process.env.TB_IP_INTEL_URL || 'https://proxycheck.io/v2').replace(/\/+$/, '');
    this.ipIntelTimeoutMs = Math.max(500, Number(options.ipIntelTimeoutMs || process.env.TB_IP_INTEL_TIMEOUT_MS || 2500));
  }

  // -------------------------------------------------------------------------
  // IP intelligence
  // -------------------------------------------------------------------------

  async lookupIp(rawIp: string): Promise<IpIntel | null> {
    const ip = normalizeIp(rawIp);
    if (!this.ipIntelEnabled || isPrivateIp(ip)) return null;
    const cached = this.ipCache.get(ip);
    if (cached) {
      // Successful lookups stay cached for a week; failures are retried sooner
      // so a short outage of the intelligence provider does not silently disable
      // VPN detection for an IP for days.
      const ttlMs = cached.intel ? 7 * 24 * 3600 * 1000 : 10 * 60 * 1000;
      if (Date.now() - cached.at < ttlMs) return cached.intel;
    }

    let intel: IpIntel | null = null;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.ipIntelTimeoutMs);
      try {
        // The default provider is proxycheck.io (HTTPS, reachable from mainland
        // China networks). The same request parameters and response parser also
        // accept an ip-api.com-compatible endpoint configured via TB_IP_INTEL_URL.
        const params = new URLSearchParams({ vpn: '1', asn: '1', fields: IP_INTEL_FIELDS });
        const proxyCheckKey = String(process.env.TB_PROXYCHECK_KEY || '').trim();
        if (proxyCheckKey) params.set('key', proxyCheckKey);
        const res = await this.fetchImpl(`${this.ipIntelBaseUrl}/${encodeURIComponent(ip)}?${params.toString()}`, {
          headers: { Accept: 'application/json', 'User-Agent': 'TingboLog/1.2.1 security-check' },
          signal: controller.signal,
        });
        if (res.ok) {
          const data: any = await res.json();
          if (data && data.status === 'success') {
            intel = {
              ip: String(data.query || ip),
              country: String(data.country || ''),
              countryCode: String(data.countryCode || '').toUpperCase(),
              region: String(data.regionName || data.region || ''),
              city: String(data.city || ''),
              isp: String(data.isp || ''),
              org: String(data.org || ''),
              asn: String(data.as || data.asname || ''),
              lat: Number.isFinite(Number(data.lat)) ? Number(data.lat) : null,
              lon: Number.isFinite(Number(data.lon)) ? Number(data.lon) : null,
              proxy: Boolean(data.proxy),
              hosting: Boolean(data.hosting),
              mobile: Boolean(data.mobile),
            };
          } else if (data && data.status === 'ok') {
            const entry = data[ip] || data[String(data.query || '')] || data[data.ip || ''];
            if (entry && typeof entry === 'object') {
              const type = String(entry.type || '');
              const proxyFlag = entry.proxy === true || String(entry.proxy || '').toLowerCase() === 'yes' || /vpn|tor|proxy|socks/i.test(type);
              intel = {
                ip: String(entry.ip || ip),
                country: String(entry.country || ''),
                countryCode: String(entry.isocode || entry.country_code || '').toUpperCase(),
                region: String(entry.region || ''),
                city: String(entry.city || ''),
                isp: String(entry.provider || entry.isp || ''),
                org: String(entry.organisation || entry.organization || entry.org || ''),
                asn: String(entry.asn || ''),
                lat: Number.isFinite(Number(entry.latitude)) ? Number(entry.latitude) : null,
                lon: Number.isFinite(Number(entry.longitude)) ? Number(entry.longitude) : null,
                proxy: proxyFlag,
                hosting: entry.hosting === true || /hosting|datacenter|data center|cloud/i.test(type),
                mobile: Boolean(entry.mobile),
              };
            }
          }
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      intel = null;
    }
    this.ipCache.set(ip, { at: Date.now(), intel });
    if (this.ipCache.size > 600) {
      const oldest = this.ipCache.keys().next().value;
      if (oldest) this.ipCache.delete(oldest);
    }
    return intel;
  }

  // -------------------------------------------------------------------------
  // Shared event helpers
  // -------------------------------------------------------------------------

  private userFields(user: SecurityUser): { username: string; callsign: string } {
    return { username: user.username || '', callsign: (user.callsign || '').toUpperCase() };
  }

  private shouldThrottle(userId: string, type: string, level: number, dedupeMs: number): boolean {
    if (dedupeMs <= 0) return false;
    const key = `${userId}:${type}:${level}`;
    const now = Date.now();
    const last = this.eventThrottle.get(key);
    if (last !== undefined && now - last < dedupeMs) return true;
    this.eventThrottle.set(key, now);
    return false;
  }

  private createEvent(
    user: SecurityUser,
    draft: SecurityEventDraft,
    meta: { ip: string; userAgent: string; dedupeMs?: number },
  ): number | null {
    if (this.shouldThrottle(user.id, draft.type, draft.level, meta.dedupeMs ?? 0)) return null;
    const { username, callsign } = this.userFields(user);
    const now = new Date().toISOString();
    const info = this.db.prepare(`
      INSERT INTO security_events(user_id, username, callsign, type, level, title, detail, ip, user_agent, source, content_excerpt, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)
    `).run(
      user.id, username, callsign, draft.type, draft.level, draft.title, draft.detail, normalizeIp(meta.ip),
      String(meta.userAgent || '').slice(0, 400), draft.source, truncate(draft.contentExcerpt || '', 1200), now,
    );
    const id = Number(info.lastInsertRowid);
    this.hub.notifyAdmins({
      type: 'security.event',
      event: {
        id, userId: user.id, username, callsign, type: draft.type, level: draft.level, title: draft.title,
        detail: draft.detail, source: draft.source, createdAt: now,
      },
    });
    return id;
  }

  private banUserInternal(
    user: SecurityUser,
    reason: string,
    meta: { ip: string; userAgent: string; action: string; detail?: string },
  ): void {
    const now = new Date().toISOString();
    this.db.prepare('UPDATE users SET status = ?, banned_at = ?, banned_reason = ?, updated_at = ? WHERE id = ?')
      .run('banned', now, truncate(reason, 200), now, user.id);
    this.db.prepare("DELETE FROM sessions WHERE kind IN ('user', 'subadmin') AND subject_id = ?").run(user.id);
    this.hub.notifyUser(user.id, { type: 'account', action: 'banned', message: reason });
    setTimeout(() => this.hub.closeUser(user.id, 4001, 'security auto ban'), 100).unref?.();
    audit(this.db, 'system', 'account-security', meta.action, { userId: user.id, username: user.username, reason, ...(meta.detail ? { detail: meta.detail } : {}) }, normalizeIp(meta.ip));
  }

  // -------------------------------------------------------------------------
  // Login analysis
  // -------------------------------------------------------------------------

  async evaluateLogin(user: SecurityUser, rawIp: string, rawUa: string): Promise<LoginSecurityResult> {
    const ip = normalizeIp(rawIp);
    const ua = String(rawUa || '').slice(0, 400);
    const ai = await this.lookupIp(ip);
    const now = new Date();
    const nowIso = now.toISOString();
    const cutoff24 = new Date(now.getTime() - 24 * 3600 * 1000).toISOString();
    const cutoff1h = new Date(now.getTime() - 3600 * 1000).toISOString();
    const previous = this.db.prepare(
      'SELECT id, user_id, ip, country_code, is_vpn, lat, lon, created_at FROM login_events WHERE user_id = ? AND created_at >= ? ORDER BY id DESC LIMIT 200',
    ).all(user.id, cutoff24) as unknown as LoginEventRow[];

    const currentCountry = ai?.countryCode || '';
    const prevIps = previous.map((p) => normalizeIp(p.ip)).filter((v) => v && v !== 'unknown');
    const distinctIps24 = new Set([...prevIps, ip].filter((v) => v && v !== 'unknown'));
    const distinctIps1h = new Set([
      ...previous.filter((p) => String(p.created_at) >= cutoff1h).map((p) => normalizeIp(p.ip)),
      ip,
    ].filter((v) => v && v !== 'unknown'));
    const distinctCountries = new Set([
      ...previous.map((p) => String(p.country_code || '').toUpperCase()).filter(Boolean),
      currentCountry,
    ].filter(Boolean));

    let ipJumpLevel: SecurityLevel | null = null;
    let ipJumpDetail = '';
    if (previous.length > 0) {
      if (distinctCountries.size >= 4 || distinctIps1h.size >= 6) {
        ipJumpLevel = 3;
      } else if (distinctCountries.size >= 2 || distinctIps24.size >= 4 || distinctIps1h.size >= 3) {
        ipJumpLevel = 2;
      } else {
        // A normal network change is still a useful level-1 observation.
        const lastIp = normalizeIp(previous[0].ip);
        if (lastIp !== ip) ipJumpLevel = 1;
      }
      const lastGeo = previous.find((p) => Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lon)));
      if (lastGeo && ai && Number.isFinite(ai.lat) && Number.isFinite(ai.lon) && ai.lat !== null && ai.lon !== null) {
        const elapsedHours = Math.max(0.01, (now.getTime() - new Date(lastGeo.created_at).getTime()) / 3600000);
        const distance = haversineKm(Number(lastGeo.lat), Number(lastGeo.lon), ai.lat, ai.lon);
        if (distance >= 500 && distance / elapsedHours > 1200) {
          // Impossible travel is at least a warning; very extreme jumps escalate.
          if (distance / elapsedHours > 2200 || distance > 5000) ipJumpLevel = 3;
          else if (!ipJumpLevel || ipJumpLevel < 2) ipJumpLevel = 2;
        }
      }
      if (ipJumpLevel) {
        ipJumpDetail = `近 24 小时 ${distinctIps24.size} 个登录 IP、${distinctCountries.size || '未知'} 个国家/地区；近 1 小时 ${distinctIps1h.size} 个 IP。` +
          (lastGeo && ai && ai.lat !== null && ai.lon !== null && Number.isFinite(Number(lastGeo.lat))
            ? ` 与上一次登录位置直线距离约 ${Math.round(haversineKm(Number(lastGeo.lat), Number(lastGeo.lon), ai.lat, ai.lon))} km。`
            : '');
      }
    }

    const hasVpn = Boolean(ai && (ai.proxy || ai.hosting));
    const priorVpn = previous.filter((p) => Number(p.is_vpn) === 1).length;
    let vpnLevel: SecurityLevel | null = hasVpn ? (priorVpn >= 3 ? 2 : 1) : null;
    const vpnDetail = hasVpn && ai
      ? `IP ${ip} 指向 ${[ai.city, ai.region, ai.country].filter(Boolean).join(' / ') || '未知地区'}；${[ai.isp, ai.org].filter(Boolean).join(' / ') || '未知运营商'}${ai.proxy ? '；检测为代理/VPN' : ''}${ai.hosting ? '；检测为数据中心/托管网络' : ''}。`
      : '';

    const bot = detectBotUa(ua);
    let botLevel: SecurityLevel | null = bot.suspicious ? 2 : null;
    const botFlags = bot.flags.join('、');
    const botDetail = bot.suspicious ? `UA：${truncate(ua || '（空）', 240)}；命中：${botFlags}` : '';

    const events: SecurityEventDraft[] = [];
    if (vpnLevel) {
      events.push({
        type: 'vpn',
        level: vpnLevel,
        title: vpnLevel === 2 ? '连续多次使用 VPN / 代理网络' : '检测到 VPN / 代理或数据中心网络',
        detail: vpnDetail,
        source: 'login',
      });
    }
    if (ipJumpLevel) {
      events.push({
        type: 'ip_jump',
        level: ipJumpLevel,
        title: '检测到登录 IP 异常跳变',
        detail: ipJumpDetail,
        source: 'login',
      });
    }
    if (botLevel) {
      events.push({
        type: 'bot',
        level: botLevel,
        title: '疑似机器人 / 自动化客户端登录',
        detail: botDetail,
        source: 'login',
      });
    }

    const maxLevel = Math.max(0, ...events.map((e) => e.level)) as 0 | 1 | 2 | 3;
    const riskLevel = Math.max(maxLevel, hasVpn ? 1 : 0);
    const { username, callsign } = this.userFields(user);
    this.db.prepare(`
      INSERT INTO login_events(user_id, username, callsign, ip, user_agent, country, country_code, region, city, isp, org, asn, lat, lon, is_vpn, is_proxy, is_hosting, is_mobile, bot_flags, risk_level, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      user.id, username, callsign, ip, ua, ai?.country || '', currentCountry, ai?.region || '', ai?.city || '',
      ai?.isp || '', ai?.org || '', ai?.asn || '', ai?.lat ?? null, ai?.lon ?? null,
      hasVpn ? 1 : 0, ai?.proxy ? 1 : 0, ai?.hosting ? 1 : 0, ai?.mobile ? 1 : 0, botFlags, riskLevel, nowIso,
    );

    let created = 0;
    let banReason = '';
    for (const event of events) {
      const id = this.createEvent(user, event, {
        ip, userAgent: ua,
        dedupeMs: event.level === 3 ? 0 : event.level === 2 ? 3600 * 1000 : 12 * 3600 * 1000,
      });
      if (id) created++;
      if (event.level === 3 && !banReason) {
        banReason = `安全检测：${event.title}。${ipJumpDetail}`;
      }
    }

    if (maxLevel >= 3) {
      const reason = truncate(banReason || '触发三级安全策略', 200);
      this.banUserInternal(user, reason, { ip, userAgent: ua, action: 'security.auto_ban.login', detail: ipJumpDetail });
      return { banned: true, reason, message: `账户已被安全系统封禁：${reason}`, events: created + events.length };
    }
    return { banned: false, reason: '', message: '', events: created };
  }

  // -------------------------------------------------------------------------
  // Request rate / automation detection
  // -------------------------------------------------------------------------

  private bumpRate(userId: string): number {
    const now = Date.now();
    const bucket = this.rateBuckets.get(userId) || [];
    const cutoff = now - 60_000;
    const next = bucket.filter((ts) => ts >= cutoff);
    next.push(now);
    this.rateBuckets.set(userId, next);
    if (this.rateBuckets.size > 3000) {
      const oldest = this.rateBuckets.keys().next().value;
      if (oldest) this.rateBuckets.delete(oldest);
    }
    return next.length;
  }

  onAuthenticatedRequest(user: SecurityUser, rawIp: string, rawUa: string): { banned: boolean; message: string } {
    const ip = normalizeIp(rawIp);
    const ua = String(rawUa || '').slice(0, 400);
    const rate = this.bumpRate(user.id);
    const key = `${user.id}:bot:rate`;
    const now = Date.now();
    const last = this.eventThrottle.get(key) || 0;
    let level: SecurityLevel | null = null;
    if (rate >= 1200) level = 3;
    else if (rate >= 600) level = 2;
    if (!level || now - last < 5 * 60 * 1000) return { banned: false, message: '' };
    this.eventThrottle.set(key, now);
    const detail = `同一账户在 60 秒内发起了 ${rate} 次已认证 API 请求。`;
    const id = this.createEvent(user, {
      type: 'bot',
      level,
      title: level === 3 ? '机器人高频访问触发三级策略' : '疑似机器人高频访问',
      detail,
      source: 'request',
    }, { ip, userAgent: ua, dedupeMs: 0 });
    if (id && level === 3) {
      const reason = `安全检测：同一账户 60 秒内发起 ${rate} 次请求，疑似机器人或凭证泄露。`;
      this.banUserInternal(user, reason, { ip, userAgent: ua, action: 'security.auto_ban.bot_rate', detail });
      return { banned: true, message: `账户已被安全系统封禁：${reason}` };
    }
    return { banned: false, message: '' };
  }

  // -------------------------------------------------------------------------
  // Keyword filtering
  // -------------------------------------------------------------------------

  scanText(
    user: SecurityUser,
    text: string,
    source: 'chat' | 'forum' | 'chat_attachment',
    meta: { ip?: string; userAgent?: string } = {},
  ): KeywordScanResult {
    const content = String(text || '');
    const ip = normalizeIp(meta.ip || '');
    const userAgent = String(meta.userAgent || '').slice(0, 400);
    if (!content.trim()) return { blocked: false, banned: false, warned: false, action: null, matched: [], message: '', level: null, eventId: null };
    const rows = this.db.prepare('SELECT word, action FROM keywords ORDER BY id ASC').all() as unknown as Array<{ word: string; action: 'warn' | 'ban' }>;
    if (rows.length === 0) return { blocked: false, banned: false, warned: false, action: null, matched: [], message: '', level: null, eventId: null };
    const haystack = content.toLowerCase();
    const matched = rows.filter((r) => String(r.word || '').trim() && haystack.includes(String(r.word).trim().toLowerCase())).map((r) => r.word);
    if (matched.length === 0) return { blocked: false, banned: false, warned: false, action: null, matched: [], message: '', level: null, eventId: null };
    const actions = rows.filter((r) => matched.includes(r.word)).map((r) => r.action);
    const action: 'warn' | 'ban' = actions.includes('ban') ? 'ban' : 'warn';
    const level: SecurityLevel = action === 'ban' ? 3 : 2;
    const wordList = [...new Set(matched)].slice(0, 12);
    const sourceLabel = source === 'chat' ? '聊天' : source === 'forum' ? '论坛' : '聊天附件';
    const title = action === 'ban' ? '聊天/论坛内容命中封号关键词' : '聊天/论坛内容命中预警关键词';
    const eventId = this.createEvent(user, {
      type: 'keyword',
      level,
      title,
      detail: `来源：${sourceLabel}；匹配关键词：${wordList.join('、')}`,
      source,
      contentExcerpt: content,
    }, { ip, userAgent, dedupeMs: 0 });
    if (action === 'ban') {
      const reason = `触发违规关键词：${wordList.slice(0, 4).join('、')}`;
      this.banUserInternal(user, reason, { ip, userAgent, action: 'security.auto_ban.keyword', detail: `关键词：${wordList.join('、')}` });
      return {
        blocked: true,
        banned: true,
        warned: false,
        action,
        matched: wordList,
        message: `内容触发违规关键词，账户已被封禁，可在登录页提交申诉。`,
        level,
        eventId,
      };
    }
    return {
      blocked: false,
      banned: false,
      warned: true,
      action,
      matched: wordList,
      message: '内容命中预警关键词，已记录安全预警。',
      level,
      eventId,
    };
  }

  // -------------------------------------------------------------------------
  // Visit counters
  // -------------------------------------------------------------------------

  recordVisit(userId: string, rawIp: string, rawUa: string): number {
    const now = new Date().toISOString();
    this.db.prepare('UPDATE users SET access_count = access_count + 1, last_seen_at = ?, last_login_ip = COALESCE(last_login_ip, ?) WHERE id = ?')
      .run(now, normalizeIp(rawIp), userId);
    // Keep the in-memory UA/rate limiter warm for this client.
    this.bumpRate(userId);
    void rawUa;
    const row = this.db.prepare('SELECT access_count FROM users WHERE id = ?').get(userId) as unknown as { access_count: number } | undefined;
    return Number(row?.access_count || 0);
  }
}

export { normalizeIp, isPrivateIp, detectBotUa };

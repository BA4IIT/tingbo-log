import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ServerConfig } from './config.js';
import { generateAdminPassword, generateAdminUsername, hashPassword } from './security.js';

export const DEFAULT_FEATURES = {
  ft8: true,
  cw: true,
  sstv: true,
  chat: true,
  forum: true,
  qsl: true,
  awards: true,
  cloudSync: true,
  adif: true,
} as const;

export type FeatureKey = keyof typeof DEFAULT_FEATURES;
export interface ServerSettings {
  features: Record<FeatureKey, boolean>;
  announcement: string;
  maintenance: boolean;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  callsign TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  role TEXT NOT NULL DEFAULT 'member',
  note TEXT NOT NULL DEFAULT '',
  license_level TEXT NOT NULL DEFAULT '',
  license_number TEXT NOT NULL DEFAULT '',
  callsign_number TEXT NOT NULL DEFAULT '',
  login_count INTEGER NOT NULL DEFAULT 0,
  access_count INTEGER NOT NULL DEFAULT 0,
  last_seen_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  banned_at TEXT,
  banned_reason TEXT,
  last_login_at TEXT,
  last_login_ip TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_subject ON sessions(kind, subject_id);

CREATE TABLE IF NOT EXISTS friend_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  responded_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_friend_requests_pending ON friend_requests(from_id, to_id) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS friendships (
  user_a TEXT NOT NULL,
  user_b TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_a, user_b)
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  body TEXT NOT NULL,
  client_id TEXT,
  attachment_json TEXT,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_client ON messages(from_id, client_id) WHERE client_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(from_id, to_id, id);
CREATE INDEX IF NOT EXISTS idx_messages_to_read ON messages(to_id, read_at);

CREATE TABLE IF NOT EXISTS chat_attachments (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  message_id INTEGER,
  kind TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  stored_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_attachments_owner ON chat_attachments(owner_id);
CREATE INDEX IF NOT EXISTS idx_chat_attachments_message ON chat_attachments(message_id);

CREATE TABLE IF NOT EXISTS net_sessions (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  relay_callsign TEXT NOT NULL,
  control_ops_json TEXT NOT NULL DEFAULT '[]',
  relay_params TEXT NOT NULL DEFAULT '',
  start_time TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  end_time TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_net_sessions_owner ON net_sessions(owner_id, status, start_time);
CREATE INDEX IF NOT EXISTS idx_net_sessions_status ON net_sessions(status, start_time);

CREATE TABLE IF NOT EXISTS net_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  callsign TEXT NOT NULL,
  qth TEXT NOT NULL DEFAULT '',
  signal_report TEXT NOT NULL DEFAULT '',
  equipment TEXT NOT NULL DEFAULT '',
  antenna TEXT NOT NULL DEFAULT '',
  power TEXT NOT NULL DEFAULT '',
  logged_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_net_entries_session ON net_entries(session_id, id);

CREATE TABLE IF NOT EXISTS system_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender_name TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT 'all',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS system_message_recipients (
  message_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  read_at TEXT,
  PRIMARY KEY (message_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_system_message_recipients_user ON system_message_recipients(user_id, read_at);

CREATE TABLE IF NOT EXISTS login_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  callsign TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  country_code TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  isp TEXT NOT NULL DEFAULT '',
  org TEXT NOT NULL DEFAULT '',
  asn TEXT NOT NULL DEFAULT '',
  lat REAL,
  lon REAL,
  is_vpn INTEGER NOT NULL DEFAULT 0,
  is_proxy INTEGER NOT NULL DEFAULT 0,
  is_hosting INTEGER NOT NULL DEFAULT 0,
  is_mobile INTEGER NOT NULL DEFAULT 0,
  bot_flags TEXT NOT NULL DEFAULT '',
  risk_level INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_events_user ON login_events(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_login_events_created ON login_events(created_at);

CREATE TABLE IF NOT EXISTS security_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT,
  username TEXT NOT NULL DEFAULT '',
  callsign TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL,
  level INTEGER NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  content_excerpt TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  resolved_by TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_security_events_user ON security_events(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_security_events_status ON security_events(status, level, created_at);

CREATE TABLE IF NOT EXISTS keywords (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  word TEXT NOT NULL UNIQUE COLLATE NOCASE,
  action TEXT NOT NULL CHECK (action IN ('warn', 'ban')),
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS appeals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  callsign TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  admin_reply TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT NOT NULL DEFAULT '',
  reviewed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_appeals_status ON appeals(status, created_at);
CREATE INDEX IF NOT EXISTS idx_appeals_user ON appeals(user_id, status);

CREATE TABLE IF NOT EXISTS registration_applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL COLLATE NOCASE,
  callsign TEXT NOT NULL,
  license_level TEXT NOT NULL,
  license_number TEXT NOT NULL,
  callsign_number TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  admin_note TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT NOT NULL DEFAULT '',
  reviewed_at TEXT,
  user_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_registration_applications_status ON registration_applications(status, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_registration_pending_username
  ON registration_applications(username) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS forum_threads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  author_id TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  reply_count INTEGER NOT NULL DEFAULT 0,
  last_reply_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_forum_threads_updated ON forum_threads(last_reply_at, created_at);

CREATE TABLE IF NOT EXISTS forum_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL,
  author_id TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_forum_posts_thread ON forum_posts(thread_id, id);

CREATE TABLE IF NOT EXISTS net_showcases (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL UNIQUE,
  owner_id TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  template_id TEXT,
  published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_net_showcases_owner ON net_showcases(owner_id, created_at);
CREATE INDEX IF NOT EXISTS idx_net_showcases_token ON net_showcases(token);

CREATE TABLE IF NOT EXISTS certificate_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id TEXT,
  owner_name TEXT NOT NULL DEFAULT '',
  file_name TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_certificate_templates_owner ON certificate_templates(owner_id);

CREATE TABLE IF NOT EXISTS certificate_requests (
  id TEXT PRIMARY KEY,
  showcase_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  entry_id INTEGER NOT NULL,
  callsign TEXT NOT NULL,
  qth TEXT NOT NULL DEFAULT '',
  signal_report TEXT NOT NULL DEFAULT '',
  equipment TEXT NOT NULL DEFAULT '',
  antenna TEXT NOT NULL DEFAULT '',
  power TEXT NOT NULL DEFAULT '',
  logged_at TEXT NOT NULL,
  serial TEXT NOT NULL UNIQUE,
  template_id TEXT,
  created_at TEXT NOT NULL,
  issued_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_certificate_requests_showcase ON certificate_requests(showcase_id, created_at);
CREATE INDEX IF NOT EXISTS idx_certificate_requests_serial ON certificate_requests(serial);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS versions (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  version TEXT NOT NULL,
  release_notes TEXT NOT NULL DEFAULT '',
  file_name TEXT,
  file_stored TEXT,
  file_size INTEGER,
  download_url TEXT,
  sha256 TEXT,
  force_update INTEGER NOT NULL DEFAULT 0,
  published INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  published_at TEXT,
  created_by TEXT
);

CREATE TABLE IF NOT EXISTS integrations (
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  config_enc TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unconfigured',
  last_sync_at TEXT,
  last_error TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, provider)
);

CREATE TABLE IF NOT EXISTS user_workspaces (
  user_id TEXT PRIMARY KEY,
  data_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  qso_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  synced_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT,
  ip TEXT,
  created_at TEXT NOT NULL
);
`;

export interface BootstrapInfo {
  created: boolean;
  username?: string;
  password?: string;
  credentialsFile?: string;
}

export interface DbInitResult {
  db: DatabaseSync;
  bootstrap: BootstrapInfo;
}

export function writeInitialAdminFile(config: ServerConfig, username: string, password: string): string {
  const base = config.publicUrl || `http://${config.host === '127.0.0.1' || config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`;
  const file = path.join(config.dataDir, 'INITIAL_ADMIN.txt');
  const content = [
    '听波日志 · 初始管理后台账户',
    '================================',
    `后台地址: ${base}/admin/`,
    `账户: ${username}`,
    `密码: ${password}`,
    `生成时间: ${new Date().toISOString()}`,
    '',
    '首次登录后请立即在后台修改密码，并删除本文件。',
    '如果遗忘密码，可在服务器上运行 npm run admin:reset -w @tingbo/server 重新生成。',
    '',
  ].join('\r\n');
  fs.writeFileSync(file, content, { encoding: 'utf8', mode: 0o600 });
  return file;
}

/** Open the SQLite database, create tables and bootstrap the first random admin. */
export function initDatabase(config: ServerConfig, options: { adminUser?: string; adminPassword?: string } = {}): DbInitResult {
  fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
  const db = new DatabaseSync(config.dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  try { db.exec('PRAGMA journal_mode = WAL;'); } catch { /* in-memory DBs ignore WAL */ }
  db.exec(SCHEMA);

  // Lightweight migrations for databases created before these columns existed.
  const ensureColumn = (table: string, column: string, definition: string): void => {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as unknown as Array<{ name: string }>;
    if (!columns.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };
  ensureColumn('users', 'role', "TEXT NOT NULL DEFAULT 'member'");
  ensureColumn('users', 'license_level', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('users', 'license_number', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('users', 'callsign_number', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('users', 'login_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('users', 'access_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('users', 'last_seen_at', 'TEXT');
  ensureColumn('messages', 'attachment_json', 'TEXT');

  const now = new Date().toISOString();
  // Default settings (INSERT OR IGNORE so admin changes survive restarts).
  db.prepare('INSERT OR IGNORE INTO settings(key, value, updated_at) VALUES (?, ?, ?)').run('features', JSON.stringify(DEFAULT_FEATURES), now);
  db.prepare('INSERT OR IGNORE INTO settings(key, value, updated_at) VALUES (?, ?, ?)').run('announcement', JSON.stringify(''), now);
  db.prepare('INSERT OR IGNORE INTO settings(key, value, updated_at) VALUES (?, ?, ?)').run('maintenance', JSON.stringify(false), now);

  const admin = db.prepare('SELECT id FROM admins WHERE id = 1').get() as unknown as { id: number } | undefined;
  if (!admin) {
    const username = (options.adminUser || config.adminUser || generateAdminUsername()).trim();
    const password = options.adminPassword || config.adminPassword || generateAdminPassword();
    db.prepare('INSERT INTO admins(id, username, password_hash, created_at, updated_at) VALUES (1, ?, ?, ?, ?)').run(
      username, hashPassword(password), now, now,
    );
    const credentialsFile = writeInitialAdminFile(config, username, password);
    return { db, bootstrap: { created: true, username, password, credentialsFile } };
  }
  return { db, bootstrap: { created: false } };
}

export function getSettings(db: DatabaseSync): ServerSettings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as unknown as Array<{ key: string; value: string }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const parse = <T>(key: string, fallback: T): T => {
    try {
      const v = map.get(key);
      return v === undefined ? fallback : (JSON.parse(v) as T);
    } catch {
      return fallback;
    }
  };
  const storedFeatures = parse<Record<string, boolean>>('features', { ...DEFAULT_FEATURES });
  const features = { ...DEFAULT_FEATURES } as Record<FeatureKey, boolean>;
  for (const key of Object.keys(DEFAULT_FEATURES) as FeatureKey[]) {
    if (typeof storedFeatures[key] === 'boolean') features[key] = storedFeatures[key];
  }
  return {
    features,
    announcement: String(parse<string>('announcement', '') || ''),
    maintenance: Boolean(parse<boolean>('maintenance', false)),
  };
}

export function setSetting(db: DatabaseSync, key: 'features' | 'announcement' | 'maintenance', value: unknown): void {
  db.prepare('INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .run(key, JSON.stringify(value), new Date().toISOString());
}

export function audit(
  db: DatabaseSync,
  actorType: 'admin' | 'user' | 'system',
  actorId: string,
  action: string,
  detail?: unknown,
  ip?: string,
): void {
  let detailText = '';
  if (detail !== undefined) {
    try { detailText = typeof detail === 'string' ? detail : JSON.stringify(detail); } catch { detailText = String(detail); }
  }
  if (detailText.length > 4000) detailText = `${detailText.slice(0, 4000)}…`;
  db.prepare('INSERT INTO audit_logs(actor_type, actor_id, action, detail, ip, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    actorType, actorId, action, detailText, ip || null, new Date().toISOString(),
  );
}

export function cleanupExpiredSessions(db: DatabaseSync): void {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString());
}

export { generateAdminUsername, generateAdminPassword, hashPassword };

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { initDatabase } from '../src/db.js';

describe('legacy database migrations', () => {
  it('adds account roles and message attachment storage to a 1.0.0 database', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tingbo-migration-test-'));
    try {
      const dbPath = path.join(dataDir, 'tingbo.sqlite');
      const legacy = new DatabaseSync(dbPath);
      legacy.exec(`
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          username TEXT NOT NULL UNIQUE COLLATE NOCASE,
          password_hash TEXT NOT NULL,
          display_name TEXT NOT NULL DEFAULT '',
          callsign TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'active',
          note TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          banned_at TEXT,
          banned_reason TEXT,
          last_login_at TEXT,
          last_login_ip TEXT
        );
        CREATE TABLE messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          from_id TEXT NOT NULL,
          to_id TEXT NOT NULL,
          body TEXT NOT NULL,
          client_id TEXT,
          created_at TEXT NOT NULL,
          read_at TEXT
        );
        INSERT INTO users(id, username, password_hash, display_name, callsign, status, note, created_at, updated_at)
        VALUES ('12345678', 'legacy', 'hash', 'Legacy User', 'BA4LEG', 'active', '', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
        INSERT INTO messages(from_id, to_id, body, created_at) VALUES ('12345678', '87654321', 'old message', '2026-01-01T00:00:00.000Z');
      `);
      legacy.close();

      const config = loadConfig({ dataDir, adminUser: 'migrationadmin', adminPassword: 'MigrationAdminPass123' });
      const { db } = initDatabase(config, { adminUser: 'migrationadmin', adminPassword: 'MigrationAdminPass123' });
      try {
        const userColumns = db.prepare('PRAGMA table_info(users)').all() as unknown as Array<{ name: string }>;
        const messageColumns = db.prepare('PRAGMA table_info(messages)').all() as unknown as Array<{ name: string }>;
        expect(userColumns.some((c) => c.name === 'role')).toBe(true);
        expect(messageColumns.some((c) => c.name === 'attachment_json')).toBe(true);
        for (const column of ['license_level', 'license_number', 'callsign_number', 'login_count', 'access_count', 'last_seen_at']) {
          expect(userColumns.some((c) => c.name === column)).toBe(true);
        }
        const user = db.prepare('SELECT role, license_level, access_count FROM users WHERE id = ?').get('12345678') as any;
        expect(user.role).toBe('member');
        expect(user.license_level).toBe('');
        expect(Number(user.access_count)).toBe(0);
        const message = db.prepare('SELECT attachment_json FROM messages WHERE body = ?').get('old message') as any;
        expect(message.attachment_json).toBeNull();
        for (const table of [
          'net_sessions', 'system_messages', 'chat_attachments', 'login_events', 'security_events', 'keywords',
          'appeals', 'registration_applications', 'forum_threads', 'forum_posts', 'net_showcases',
          'certificate_templates', 'certificate_requests',
        ]) {
          expect(db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)).toBeTruthy();
        }
      } finally {
        db.close();
      }
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});

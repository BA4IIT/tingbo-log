/**
 * Reset the admin account and print/write a fresh random credential set.
 * Usage: npm run admin:reset -w @tingbo/server
 * Optional env: TB_ADMIN_USER, TB_ADMIN_PASSWORD, TB_DATA_DIR.
 */
import { loadConfig } from '../config.js';
import { initDatabase, writeInitialAdminFile } from '../db.js';
import { generateAdminPassword, generateAdminUsername, hashPassword } from '../security.js';

const config = loadConfig();
const { db } = initDatabase(config);
const username = (process.env.TB_ADMIN_USER || generateAdminUsername()).trim();
const password = process.env.TB_ADMIN_PASSWORD || generateAdminPassword();
const now = new Date().toISOString();
db.prepare('UPDATE admins SET username = ?, password_hash = ?, updated_at = ? WHERE id = 1').run(username, hashPassword(password), now);
db.prepare('DELETE FROM sessions WHERE kind = ?').run('admin');
const file = writeInitialAdminFile(config, username, password);
db.close();

console.log('');
console.log('听波日志 · 管理后台账户已重置');
console.log(`账户: ${username}`);
console.log(`密码: ${password}`);
console.log(`凭据文件: ${file}`);
console.log('旧的管理员会话已全部失效。请登录后立即修改密码。');
console.log('');

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_VERSION } from '@tingbo/core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface ServerConfig {
  port: number;
  host: string;
  dataDir: string;
  dbPath: string;
  uploadDir: string;
  adminDist: string;
  clientDist: string;
  publicUrl: string;
  trustProxy: boolean;
  adminUser?: string;
  adminPassword?: string;
  maxUploadBytes: number;
  version: string;
  isProduction: boolean;
}

export interface ConfigOverrides {
  port?: number;
  host?: string;
  dataDir?: string;
  dbPath?: string;
  uploadDir?: string;
  adminDist?: string;
  clientDist?: string;
  publicUrl?: string;
  trustProxy?: boolean;
  adminUser?: string;
  adminPassword?: string;
  maxUploadBytes?: number;
}

export function loadConfig(overrides: ConfigOverrides = {}): ServerConfig {
  const isProduction = process.env.NODE_ENV === 'production';
  const dataDir = path.resolve(overrides.dataDir || process.env.TB_DATA_DIR || path.resolve(__dirname, '..', 'data'));
  const uploadDir = path.resolve(overrides.uploadDir || process.env.TB_UPLOAD_DIR || path.join(dataDir, 'uploads'));
  fs.mkdirSync(path.join(uploadDir, 'releases'), { recursive: true });
  return {
    port: overrides.port ?? Number(process.env.PORT || 8787),
    host: overrides.host ?? process.env.HOST ?? '127.0.0.1',
    dataDir,
    dbPath: overrides.dbPath || process.env.TB_DB_PATH || path.join(dataDir, 'tingbo.sqlite'),
    uploadDir,
    adminDist: overrides.adminDist || process.env.TB_ADMIN_DIST || path.resolve(__dirname, '..', '..', 'admin', 'dist'),
    clientDist: overrides.clientDist || process.env.TB_CLIENT_DIST || path.resolve(__dirname, '..', '..', 'client', 'dist'),
    publicUrl: (overrides.publicUrl ?? process.env.TB_PUBLIC_URL ?? '').replace(/\/+$/, ''),
    trustProxy: overrides.trustProxy ?? (process.env.TB_TRUST_PROXY !== '0'),
    adminUser: overrides.adminUser ?? process.env.TB_ADMIN_USER,
    adminPassword: overrides.adminPassword ?? process.env.TB_ADMIN_PASSWORD,
    maxUploadBytes: overrides.maxUploadBytes ?? Number(process.env.TB_MAX_UPLOAD_BYTES || 500 * 1024 * 1024),
    version: APP_VERSION,
    isProduction,
  };
}

export function publicBaseUrl(req: { protocol: string; get(name: string): string | undefined }, config: ServerConfig): string {
  if (config.publicUrl) return config.publicUrl;
  return `${req.protocol}://${req.get('host') || `localhost:${config.port}`}`;
}

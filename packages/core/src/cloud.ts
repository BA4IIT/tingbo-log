import type { CloudConfig } from './types.js';
import type { Qso } from './types.js';
import { qsoToAdifFields } from './adif.js';

/** Build an ADIF record string for Cloudlog/Wavelog's api/qso endpoint (no header). */
export function buildCloudQsoPayload(qso: Qso): string {
  const { fields } = qsoToAdifFields(qso);
  const parts = Object.entries(fields).map(([tag, value]) => {
    let chars = 0;
    for (const _ of value) chars++;
    return `<${tag}:${chars}>${value}`;
  });
  return `${parts.join(' ')} <EOR>`;
}

/** Normalise a user-entered instance URL (strip trailing slash / accidental endpoint). */
export function normalizeBaseUrl(url: string): string {
  let u = (url || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
  u = u.replace(/\/+$/, '');
  u = u.replace(/\/index\.php$/i, '');
  return u;
}

export function resolveCloudQsoUrl(config: Pick<CloudConfig, 'kind' | 'baseUrl' | 'apiPath'>): string {
  const base = normalizeBaseUrl(config.baseUrl);
  let path = (config.apiPath || '').trim();
  if (!path) path = config.kind === 'wavelog' ? '/index.php/api/qso' : '/index.php/api/qso';
  if (!path.startsWith('/')) path = `/${path}`;
  return `${base}${path}`;
}

/** Wavelog delta-export endpoint for confirmations; returns null when not applicable. */
export function resolveCloudPullUrl(config: Pick<CloudConfig, 'kind' | 'baseUrl'>): string | null {
  if (config.kind !== 'wavelog') return null;
  return `${normalizeBaseUrl(config.baseUrl)}/index.php/api/get_contacts_adif`;
}

export function cloudConfigComplete(config: Partial<CloudConfig> | undefined): config is CloudConfig {
  return Boolean(config && config.baseUrl && config.apiKey && config.stationProfileId);
}

export function maskSecret(value: string | undefined | null, visible = 3): string {
  if (!value) return '';
  if (value.length <= visible) return '••••';
  return `${'•'.repeat(Math.min(8, value.length - visible))}${value.slice(-visible)}`;
}

export const mobilePlatforms = ['ios', 'android'] as const;
export const mobileChannels = ['store', 'preview'] as const;
export const mobileInstallationHeader = 'X-Gridex-App';

export type MobilePlatform = typeof mobilePlatforms[number];
export type MobileChannel = typeof mobileChannels[number];
export type MobileVersion = { version: string; build: string };
export type MobileInstallation = MobileVersion & { platform: MobilePlatform; channel: MobileChannel; applicationId: string; os: string };
export type MobileVersionPolicy = { platform: MobilePlatform; channel: MobileChannel; minimum: MobileVersion | null; recommended: MobileVersion | null };
export type MobileUpdate = { status: 'required' | 'recommended'; target: MobileVersion; storeUrl: string; expiresAt: string };

const component = '(?:0|[1-9][0-9]{0,9})';
const numberParts = new RegExp(`^${component}(?:\\.${component}){0,2}$`);
const applicationId = /^[a-zA-Z0-9][a-zA-Z0-9_-]*(?:\.[a-zA-Z0-9][a-zA-Z0-9_-]*)+$/;
const parts = (value: string) => value.split('.').map(Number);

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function compareVersionParts(left: string, right: string): number {
  const a = parts(left), b = parts(right);
  return (a[0] - b[0]) || ((a[1] ?? 0) - (b[1] ?? 0)) || ((a[2] ?? 0) - (b[2] ?? 0));
}

export function compareMobileVersions(left: MobileVersion, right: MobileVersion): number {
  return compareVersionParts(left.version, right.version) || compareVersionParts(left.build, right.build);
}

export function validMobileOs(value: unknown, platform: MobilePlatform): value is string {
  return typeof value === 'string' && numberParts.test(value) && Number(parts(value)[0]) > 0 && (platform === 'ios' || !value.includes('.'));
}

export function parseMobileVersion(value: unknown, platform: MobilePlatform): MobileVersion | null {
  const row = record(value);
  const version = row?.version;
  const build = row?.build;
  if (typeof version !== 'string' || !numberParts.test(version) || parts(version).length !== 3 ||
    !validMobileOs(build, platform) || (platform === 'android' && Number(build) > 2_100_000_000)) return null;
  return { version, build };
}

export function parseMobileInstallation(header: string | null): MobileInstallation | null {
  if (!header || header.length > 200) return null;
  const [platform, channel, id, version, build, os, ...extra] = header.split('/');
  if (extra.length || (platform !== 'ios' && platform !== 'android') || (channel !== 'store' && channel !== 'preview') ||
    !id || !applicationId.test(id) || !validMobileOs(os, platform)) return null;
  const release = parseMobileVersion({ version, build }, platform);
  return release && { platform, channel, applicationId: id, ...release, os };
}

export function parseMobileVersionPolicies(value: unknown): MobileVersionPolicy[] | null {
  if (!Array.isArray(value) || value.length > mobilePlatforms.length * mobileChannels.length) return null;
  const policies: MobileVersionPolicy[] = [];
  for (const entry of value) {
    const row = record(entry);
    const platform = row?.platform, channel = row?.channel;
    if ((platform !== 'ios' && platform !== 'android') || (channel !== 'store' && channel !== 'preview') ||
      policies.some(policy => policy.platform === platform && policy.channel === channel)) return null;
    const minimum = parseMobileVersion(row?.minimum, platform), recommended = parseMobileVersion(row?.recommended, platform);
    if ((!minimum && row?.minimum !== null) || (!recommended && row?.recommended !== null) ||
      (!minimum && !recommended) || (minimum && recommended && compareMobileVersions(minimum, recommended) > 0)) return null;
    policies.push({ platform, channel, minimum, recommended });
  }
  return policies;
}

export function mobileStoreUrl(value: unknown, platform: MobilePlatform, channel: MobileChannel, id: string): string | null {
  if (typeof value !== 'string' || value.length > 250) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) return null;
    if (platform === 'ios') {
      if (url.search) return null;
      if (channel === 'store' && url.hostname === 'apps.apple.com' && /^\/app\/id[0-9]{5,15}$/.test(url.pathname)) return url.href;
      if (channel === 'preview' && url.hostname === 'testflight.apple.com' && /^\/join\/[a-zA-Z0-9]{8}$/.test(url.pathname)) return url.href;
    } else if (url.hostname === 'play.google.com') {
      if (channel === 'store' && url.pathname === '/store/apps/details' && url.search === `?id=${id}`) return url.href;
      if (channel === 'preview' && url.pathname === `/apps/testing/${id}` && !url.search) return url.href;
    }
  } catch { return null; }
  return null;
}

export function parseMobileUpdate(value: unknown, installation: MobileInstallation | null, now: number): MobileUpdate | null {
  const row = record(value);
  if (!row || !installation || (row.status !== 'required' && row.status !== 'recommended') ||
    typeof row.expiresAt !== 'string' || !Number.isFinite(Date.parse(row.expiresAt)) || Date.parse(row.expiresAt) <= now) return null;
  const target = parseMobileVersion(row.target, installation.platform);
  const storeUrl = mobileStoreUrl(row.storeUrl, installation.platform, installation.channel, installation.applicationId);
  if (!target || !storeUrl || compareMobileVersions(target, installation) <= 0) return null;
  return { status: row.status, target, storeUrl, expiresAt: row.expiresAt };
}

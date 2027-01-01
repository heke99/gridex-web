import { parseMobileVersionPolicies, type MobileVersionPolicy } from './mobileVersion';

export const mobileFeatures = ['contracts', 'sites', 'consumption', 'invoices', 'support', 'inbox', 'documents', 'profile'] as const;
export type MobileFeature = typeof mobileFeatures[number];
export const mobileFeatureModes = ['available', 'maintenance', 'disabled'] as const;
export type MobileFeatureMode = typeof mobileFeatureModes[number];

export type MobileConfig = {
  schemaVersion: 1;
  revision: number;
  effectiveAt: string;
  expiresAt: string | null;
  features: Record<MobileFeature, MobileFeatureMode>;
  banner: { message: string; expiresAt: string | null; link: 'support' | 'portal' | null } | null;
  chargingPaused?: boolean;
  charging?: 'available';
  chargingModules?: ChargingModules;
  versionPolicies?: MobileVersionPolicy[];
};

export const defaultMobileConfig: MobileConfig = {
  schemaVersion: 1, revision: 0, effectiveAt: '1970-01-01T00:00:00.000Z', expiresAt: null,
  features: { contracts: 'available', sites: 'available', consumption: 'available', invoices: 'available',
    support: 'available', inbox: 'available', documents: 'available', profile: 'available' },
  banner: null,
};

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function timestamp(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
}

export function parseMobileConfig(value: unknown): MobileConfig | null {
  const row = object(value);
  const features = object(row?.features);
  if (!row || row.schemaVersion !== 1 || typeof row.revision !== 'number' || !Number.isSafeInteger(row.revision) || row.revision < 0 ||
    !timestamp(row.effectiveAt) || (row.expiresAt !== null && (!timestamp(row.expiresAt) || Date.parse(row.expiresAt) <= Date.parse(row.effectiveAt))) || !features) return null;
  const modes = { ...defaultMobileConfig.features };
  for (const feature of mobileFeatures) {
    const mode = mobileFeatureModes.find(item => item === features[feature]);
    if (!mode) return null;
    modes[feature] = mode;
  }
  let banner: MobileConfig['banner'] = null;
  if (row.banner !== null) {
    const candidate = object(row.banner);
    if (!candidate || typeof candidate.message !== 'string' || !candidate.message.trim() || candidate.message.length > 300 ||
      (candidate.link !== null && candidate.link !== 'support' && candidate.link !== 'portal') ||
      (candidate.expiresAt !== null && (!timestamp(candidate.expiresAt) || Date.parse(candidate.expiresAt) <= Date.parse(row.effectiveAt)))) return null;
    banner = { message: candidate.message.trim(), expiresAt: candidate.expiresAt, link: candidate.link };
  }
  const versionPolicies = row.versionPolicies === undefined ? undefined : parseMobileVersionPolicies(row.versionPolicies);
  if (versionPolicies === null) return null;
  return { schemaVersion: 1, revision: row.revision, effectiveAt: row.effectiveAt, expiresAt: row.expiresAt, features: modes, banner,
    ...(row.chargingPaused !== undefined && row.chargingPaused !== false ? { chargingPaused: true } : {}),
    ...((row.chargingPaused === undefined || row.chargingPaused === false) && row.charging === 'available' ? { charging: 'available' as const, chargingModules: parseChargingModules(row.chargingModules, Date.now()) } : {}),
    ...(versionPolicies === undefined ? {} : { versionPolicies }) };
}

export function mobileConfigIsActive(config: MobileConfig, now: number): boolean {
  return Date.parse(config.effectiveAt) <= now && (config.expiresAt === null || Date.parse(config.expiresAt) > now);
}

export function mobileFeatureForResource(resource: string): MobileFeature | undefined {
  switch (resource) {
    case 'invoiceDetail': case 'invoiceDocument': return 'invoices';
    case 'supportDetail': return 'support';
    case 'notifications': return 'inbox';
    case 'powers': case 'archive': case 'acceptances': case 'customerDocument': return 'documents';
    default: return mobileFeatures.find(feature => feature === resource);
  }
}

export type ChargingModules = {
  planning: boolean; family: boolean; battery: boolean; independent: boolean;
  product?: { name: string; monthlyOre: number; terms: string; termsText: string; expiresAt: string };
};

export function parseChargingModules(value: unknown, now: number): ChargingModules {
  const row = object(value);
  const supported = row?.version === 1;
  const planning = supported && row?.planning === true;
  const modules: ChargingModules = {
    planning, family: planning && row?.family === true,
    battery: supported && row?.battery === true, independent: supported && row?.independent === true,
  };
  const offer = object(row?.product);
  if (supported && offer && typeof offer.name === 'string' && /^[\p{L}\p{N} .-]{2,64}$/u.test(offer.name) &&
    typeof offer.monthlyOre === 'number' && Number.isSafeInteger(offer.monthlyOre) && offer.monthlyOre > 0 &&
    offer.monthlyOre <= 9999999 && typeof offer.terms === 'string' && /^privat-v[1-9]\d{0,3}$/.test(offer.terms) &&
    typeof offer.termsText === 'string' && offer.termsText.trim().length > 0 && offer.termsText.length <= 64000 &&
    !/[\u202a-\u202e\u2066-\u2069]/u.test(offer.termsText) &&
    timestamp(offer.expiresAt) && Date.parse(offer.expiresAt) > now) {
    modules.product = { name: offer.name, monthlyOre: offer.monthlyOre, terms: offer.terms, termsText: offer.termsText, expiresAt: offer.expiresAt };
  }
  return modules;
}

export function offlineConfig(config: MobileConfig): MobileConfig {
  const local = { ...config };
  delete local.charging;
  delete local.chargingModules;
  return local;
}

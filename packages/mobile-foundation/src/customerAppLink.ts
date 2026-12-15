export const customerAppLinkPrefix = '/app-lank';
export const customerAppLinkSections = ['faktura', 'avtal', 'support'] as const;
export const chargingAppLinkSections = ['laddsession', 'laddorder'] as const;
export type ElectricityAppTarget = { section: typeof customerAppLinkSections[number]; reference: string } | { section: 'inkorg' };
export type ChargingAppTarget = { section: typeof chargingAppLinkSections[number]; reference: string };
export type CustomerAppTarget = ElectricityAppTarget | ChargingAppTarget;

export function isChargingAppTarget(target: CustomerAppTarget): target is ChargingAppTarget {
  return target.section === 'laddsession' || target.section === 'laddorder';
}
export type PendingCustomerAppLink = { sequence: number; target: CustomerAppTarget; expiresAt: number; account: string | null };
export type CustomerAppLinkState = {
  pending: PendingCustomerAppLink | null;
  open: (target: CustomerAppTarget, account: string) => void;
  bind: (sequence: number, account: string) => void;
  resolve: (sequence: number) => void;
  isCurrent: (sequence: number) => boolean;
};

export function customerAppLinkOrigin(value: string | undefined): string | null {
  try {
    const url = new URL(value ?? '');
    if (url.protocol === 'https:' && url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password) return url.origin;
  } catch { return null; }
  return null;
}

export function chargingAppLinkOrigin(value: string | undefined, electricityOrigin: string | null): string | null {
  const origin = customerAppLinkOrigin(value);
  return origin && new URL(origin).host !== (electricityOrigin && new URL(electricityOrigin).host) ? origin : null;
}

export function customerAppTarget(section: string, reference?: string): CustomerAppTarget | null {
  if (section === 'inkorg' && reference === undefined) return { section };
  if (section === 'laddsession' || section === 'laddorder') {
    return reference && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(reference) ? { section, reference } : null;
  }
  const found = customerAppLinkSections.find(item => item === section);
  return found && reference && /^[A-Za-z0-9_-]{1,240}$/.test(reference) ? { section: found, reference } : null;
}

export function notificationAppTarget(entityType: unknown, reference: unknown): CustomerAppTarget | null {
  if (typeof reference !== 'string') return null;
  switch (entityType) {
    case 'invoice': return customerAppTarget('faktura', reference);
    case 'contract': return customerAppTarget('avtal', reference);
    case 'support_case': return customerAppTarget('support', reference);
    default: return null;
  }
}

export const customerAppTargetLabels: Record<CustomerAppTarget['section'], string> = {
  faktura: 'Visa fakturan', avtal: 'Visa avtalet', support: 'Öppna supportärendet', inkorg: 'Öppna inkorgen',
  laddsession: 'Visa laddningen', laddorder: 'Visa laddordern',
};

export function customerAppLinkPath(target: CustomerAppTarget): string {
  return target.section === 'inkorg' ? `${customerAppLinkPrefix}/inkorg` : `${customerAppLinkPrefix}/${target.section}/${target.reference}`;
}

export function parseCustomerAppLink(value: string, origin: string | null, chargingOrigin: string | null = null): CustomerAppTarget | null {
  if ((!origin && !chargingOrigin) || value.length > 700) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash) return null;
    const [, prefix, section, reference] = url.pathname.split('/');
    if (`/${prefix}` !== customerAppLinkPrefix) return null;
    const target = customerAppTarget(section, reference);
    if (!target) return null;
    const expectedOrigin = isChargingAppTarget(target) ? chargingAppLinkOrigin(chargingOrigin ?? undefined, origin) : origin;
    return expectedOrigin && value === `${expectedOrigin}${customerAppLinkPath(target)}` ? target : null;
  } catch { return null; }
}

export function customerAppWebPath(target: CustomerAppTarget): string {
  switch (target.section) {
    case 'faktura': return `/dashboard/invoices/${target.reference}`;
    case 'avtal': return `/dashboard/contracts?contract=${target.reference}`;
    case 'support': return `/dashboard/support?case=${target.reference}`;
    case 'inkorg': return '/dashboard/notifications';
    case 'laddsession': return `/mina-sidor/laddning/sessioner/${target.reference}`;
    case 'laddorder': return `/mina-sidor/laddning/ordrar/${target.reference}`;
  }
}

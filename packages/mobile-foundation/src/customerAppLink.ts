export const customerAppLinkPrefix = '/app-lank';
export const customerAppLinkSections = ['faktura', 'avtal', 'support'] as const;
export type CustomerAppTarget = { section: typeof customerAppLinkSections[number]; reference: string } | { section: 'inkorg' };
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

export function customerAppTarget(section: string, reference?: string): CustomerAppTarget | null {
  if (section === 'inkorg' && reference === undefined) return { section };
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
};

export function customerAppLinkPath(target: CustomerAppTarget): string {
  return target.section === 'inkorg' ? `${customerAppLinkPrefix}/inkorg` : `${customerAppLinkPrefix}/${target.section}/${target.reference}`;
}

export function parseCustomerAppLink(value: string, origin: string | null): CustomerAppTarget | null {
  if (!origin || value.length > 700) return null;
  try {
    const url = new URL(value);
    if (url.origin !== origin || url.username || url.password || url.search || url.hash) return null;
    const [, prefix, section, reference] = url.pathname.split('/');
    if (`/${prefix}` !== customerAppLinkPrefix) return null;
    const target = customerAppTarget(section, reference);
    return target && value === `${origin}${customerAppLinkPath(target)}` ? target : null;
  } catch { return null; }
}

export function customerAppWebPath(target: CustomerAppTarget): string {
  switch (target.section) {
    case 'faktura': return `/dashboard/invoices/${target.reference}`;
    case 'avtal': return `/dashboard/contracts?contract=${target.reference}`;
    case 'support': return `/dashboard/support?case=${target.reference}`;
    case 'inkorg': return '/dashboard/notifications';
  }
}
